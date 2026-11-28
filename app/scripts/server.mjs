import { createServer } from "node:http";
import { createHmac, randomUUID } from "node:crypto";
import { createRequire } from "node:module";
import nextEnv from "@next/env";
import next from "next";
import { WebSocket, WebSocketServer } from "ws";

const { loadEnvConfig } = nextEnv;
loadEnvConfig(process.cwd());

const require = createRequire(import.meta.url);
const webPush = require("web-push");
if (!process.env.VAPID_PUBLIC_KEY || !process.env.VAPID_PRIVATE_KEY) {
  const keys = webPush.generateVAPIDKeys();
  process.env.VAPID_PUBLIC_KEY = keys.publicKey;
  process.env.VAPID_PRIVATE_KEY = keys.privateKey;
}
const vapidPublicKey = process.env.VAPID_PUBLIC_KEY;
const vapidPrivateKey = process.env.VAPID_PRIVATE_KEY;
const vapidSubject = process.env.VAPID_SUBJECT || "mailto:admin@example.com";
webPush.setVapidDetails(vapidSubject, vapidPublicKey, vapidPrivateKey);

const args = process.argv.slice(2);
const dev = args.includes("--dev") || (!args.includes("--production") && process.env.NODE_ENV !== "production");
if (!dev) process.env.NODE_ENV = "production";
const hostnameIndex = args.indexOf("--hostname");
const hostname = process.env.HOST || (hostnameIndex >= 0 ? args[hostnameIndex + 1] : "0.0.0.0");
const port = Number(process.env.PORT || 3000);

const peers = new Map();
const subscriptions = new Map();
const offlineQueue = new Map();
const aliasClaims = new Map();
const deviceSecrets = new Map();
const maxOfflinePackages = 20;
const offlineTtlMs = 24 * 60 * 60 * 1000;
const maxPayloadBytes = 30 * 1024 * 1024;
const deviceIdPattern = /^[a-zA-Z0-9_-]{6,64}$/;

function sendJson(response, status, value) {
  response.writeHead(status, { "Cache-Control": "no-store", "Content-Type": "application/json; charset=utf-8", "X-Content-Type-Options": "nosniff" });
  response.end(JSON.stringify(value));
}

function originMatchesHost(request) {
  const origin = request.headers.origin;
  if (!origin) return true;
  try {
    const originUrl = new URL(origin);
    const forwardedHost = request.headers["x-forwarded-host"];
    const requestHost = Array.isArray(forwardedHost) ? forwardedHost[0] : forwardedHost || request.headers.host;
    return originUrl.host === requestHost;
  } catch {
    return false;
  }
}

function currentIceServers() {
  const stunUrls = [
    "stun:stun.l.google.com:19302",
    "stun:stun1.l.google.com:19302",
    "stun:global.stun.twilio.com:3478",
  ];
  const iceServers = [{ urls: stunUrls }];
  const turnUrls = (process.env.TURN_URL || "").split(",").map((url) => url.trim()).filter(Boolean);
  if (turnUrls.length && process.env.TURN_SHARED_SECRET) {
    const ttl = Math.max(300, Number(process.env.TURN_CREDENTIAL_TTL || 3600));
    const username = `${Math.floor(Date.now() / 1000) + ttl}:${randomUUID()}`;
    const credential = createHmac("sha1", process.env.TURN_SHARED_SECRET).update(username).digest("base64");
    iceServers.push({ urls: turnUrls, username, credential });
  }
  return iceServers;
}

async function sendPush(targetId, body) {
  const subscription = subscriptions.get(targetId);
  if (!subscription) return false;
  try {
    await webPush.sendNotification(subscription, JSON.stringify({ title: "SendIt!", body, targetId }), { TTL: 300 });
    return true;
  } catch (error) {
    if (error?.statusCode === 404 || error?.statusCode === 410) subscriptions.delete(targetId);
    return false;
  }
}

function enqueueOffline(targetId, packageData) {
  const now = Date.now();
  const queue = (offlineQueue.get(targetId) || []).filter((item) => now - item.createdAt < offlineTtlMs);
  queue.push({ id: randomUUID(), createdAt: now, package: packageData });
  while (queue.length > maxOfflinePackages) queue.shift();
  offlineQueue.set(targetId, queue);
}

function deliverOffline(targetId, socket) {
  const queue = offlineQueue.get(targetId) || [];
  const now = Date.now();
  const active = queue.filter((item) => now - item.createdAt < offlineTtlMs);
  if (!active.length) {
    offlineQueue.delete(targetId);
    return;
  }
  socket.send(JSON.stringify({ type: "offline-deliver", targetId, packages: active }));
}

let handleNextRequest;
const server = createServer(async (request, response) => {
  try {
    const pathname = new URL(request.url || "/", "http://localhost").pathname;
    if (pathname === "/api/ice-config" && request.method === "GET") {
      sendJson(response, 200, { iceServers: currentIceServers() });
      return;
    }
    if (pathname === "/ice-servers" && request.method === "GET") {
      sendJson(response, 200, { iceServers: currentIceServers() });
      return;
    }
    if (pathname === "/health" && request.method === "GET") {
      sendJson(response, 200, { ok: true, connectedDevices: peers.size });
      return;
    }
    if (pathname === "/push/public-key" && request.method === "GET") {
      sendJson(response, 200, { publicKey: vapidPublicKey });
      return;
    }
    if (pathname === "/push/subscribe" && request.method === "POST") {
      let body = "";
      for await (const chunk of request) body += chunk;
      const payload = JSON.parse(body);
      subscriptions.set(payload.deviceId, payload.subscription);
      sendJson(response, 201, { ok: true });
      return;
    }
    if (pathname === "/push/unsubscribe" && request.method === "POST") {
      let body = "";
      for await (const chunk of request) body += chunk;
      const payload = JSON.parse(body);
      subscriptions.delete(payload.deviceId);
      sendJson(response, 200, { ok: true });
      return;
    }
    await handleNextRequest(request, response);
  } catch (error) {
    console.error("Request failed", error);
    if (!response.headersSent) response.writeHead(500);
    response.end("Internal Server Error");
  }
});

const wss = new WebSocketServer({ noServer: true, maxPayload: maxPayloadBytes });
server.on("upgrade", (request, socket, head) => {
  const pathname = new URL(request.url || "/", "http://localhost").pathname;
  if (pathname !== "/signal") return;
  if (!originMatchesHost(request)) {
    socket.write("HTTP/1.1 403 Forbidden\\r\\nConnection: close\\r\\n\\r\\n");
    socket.destroy();
    return;
  }
  wss.handleUpgrade(request, socket, head, (client) => wss.emit("connection", client, request));
});

wss.on("connection", (socket) => {
  let deviceId = "";
  socket.on("error", () => undefined);

  socket.on("message", async (raw) => {
    let message;
    try {
      message = JSON.parse(raw.toString());
    } catch {
      socket.close(1003, "JSON inválido");
      return;
    }

    if (message.type === "register") {
      const requestedId = message.deviceId;
      if (!deviceIdPattern.test(requestedId)) {
        socket.send(JSON.stringify({ type: "error", message: "El ID del dispositivo no es válido." }));
        socket.close(1008, "Invalid device ID");
        return;
      }
      if (!message.deviceSecret || typeof message.deviceSecret !== "string") {
        socket.send(JSON.stringify({ type: "error", message: "Falta la clave secreta del dispositivo." }));
        socket.close(1008, "Missing device secret");
        return;
      }
      const claimedSecret = deviceSecrets.get(requestedId);
      if (claimedSecret && claimedSecret !== message.deviceSecret) {
        socket.send(JSON.stringify({ type: "error", message: "La clave secreta no coincide con este ID fijo." }));
        socket.close(4003, "Device secret mismatch");
        return;
      }
      deviceSecrets.set(requestedId, message.deviceSecret);

      if (message.alias && message.pin) {
        if (!/^.{2,32}$/.test(message.alias) || /^\d{4}$/.test(message.pin) === false) {
          socket.send(JSON.stringify({ type: "error", message: "Alias o PIN inválido." }));
          socket.close(1008, "Invalid alias or PIN");
          return;
        }
        const claimed = aliasClaims.get(message.alias);
        if (claimed && (claimed.deviceId !== requestedId || claimed.deviceSecret !== message.deviceSecret || claimed.pin !== message.pin)) {
          socket.send(JSON.stringify({ type: "error", message: "Este alias ya está reclamado. Usa el PIN correcto o otro alias." }));
          socket.close(4002, "Alias already claimed");
          return;
        }
        aliasClaims.set(message.alias, { deviceId: requestedId, deviceSecret: message.deviceSecret, pin: message.pin });
      }

      if (message.deviceSecret) {
        const claimedBySecret = [...aliasClaims.values()].find((claim) => claim.deviceSecret === message.deviceSecret && claim.deviceId === requestedId);
        if (!claimedBySecret && message.alias) {
          aliasClaims.set(message.alias, { deviceId: requestedId, deviceSecret: message.deviceSecret, pin: message.pin });
        }
      }

      deviceId = requestedId;
      const existing = peers.get(deviceId);
      if (existing && existing !== socket) existing.close(4001, "Device connected elsewhere");
      peers.set(deviceId, socket);
      socket.send(JSON.stringify({ type: "registered", deviceId }));
      deliverOffline(deviceId, socket);
      return;
    }

    if (message.type === "offline-enqueue") {
      if (!deviceId || !deviceIdPattern.test(message.targetId)) return;
      if (!message.package || JSON.stringify(message.package).length > maxPayloadBytes) {
        socket.send(JSON.stringify({ type: "delivery", status: "too-large", targetId: message.targetId }));
        return;
      }
      if (peers.has(message.targetId)) {
        socket.send(JSON.stringify({ type: "delivery", status: "online", targetId: message.targetId }));
        return;
      }
      enqueueOffline(message.targetId, message.package);
      await sendPush(message.targetId, "Tienes un nuevo envío guardado en el buzón offline.");
      socket.send(JSON.stringify({ type: "delivery", status: "offline", targetId: message.targetId, confirmation: "Guardado en buzón offline" }));
      return;
    }

    if (message.type === "offline-ack") {
      if (!deviceId) return;
      const queue = offlineQueue.get(deviceId) || [];
      const remaining = queue.filter((item) => item.id !== message.packageId);
      if (remaining.length) offlineQueue.set(deviceId, remaining);
      else offlineQueue.delete(deviceId);
      return;
    }

    if (message.type === "relay-payload") {
      if (!deviceId || !deviceIdPattern.test(message.targetId)) return;
      const recipient = peers.get(message.targetId);
      if (recipient?.readyState === WebSocket.OPEN) {
        recipient.send(JSON.stringify({ type: "relay-payload", from: deviceId, payload: message.payload }));
        socket.send(JSON.stringify({ type: "relay-delivery", status: "delivered", targetId: message.targetId }));
        void sendPush(message.targetId, "Has recibido un envío directo por relay.");
      } else {
        socket.send(JSON.stringify({ type: "relay-delivery", status: "offline", targetId: message.targetId }));
      }
      return;
    }

    if (message.type === "signal") {
      if (!deviceId || !deviceIdPattern.test(message.to) || !["offer", "answer", "candidate"].includes(message.payload?.kind)) return;
      const recipient = peers.get(message.to);
      if (recipient?.readyState === WebSocket.OPEN) {
        recipient.send(JSON.stringify({ type: "signal", from: deviceId, payload: message.payload }));
        socket.send(JSON.stringify({ type: "delivery", to: message.to, status: "online" }));
        if (message.payload.kind === "offer") void sendPush(message.to, "Has recibido una nueva solicitud de envío SendIt!.");
      } else {
        socket.send(JSON.stringify({ type: "delivery", to: message.to, status: "offline" }));
      }
    }
  });

  socket.on("close", () => {
    if (deviceId && peers.get(deviceId) === socket) peers.delete(deviceId);
  });
});

const heartbeat = setInterval(() => {
  for (const socket of wss.clients) {
    if (socket.isAlive === false) { socket.terminate(); continue; }
    socket.isAlive = false;
    socket.ping();
  }
}, 30000);
heartbeat.unref();

wss.on("connection", (socket) => {
  socket.isAlive = true;
  socket.on("pong", () => { socket.isAlive = true; });
});

const app = next({ dev, dir: process.cwd(), hostname, port, httpServer: server });
handleNextRequest = app.getRequestHandler();

await app.prepare();
server.listen(port, hostname, () => {
  console.log(`SendIt! listening on http://${hostname}:${port} (${dev ? "development" : "production"})`);
});

let shuttingDown = false;
async function shutdown() {
  if (shuttingDown) return;
  shuttingDown = true;
  clearInterval(heartbeat);
  for (const socket of wss.clients) socket.terminate();
  wss.close();
  server.close(async () => {
    await app.close();
    process.exit(0);
  });
}

process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
