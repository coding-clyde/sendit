import { createServer } from "node:http";
import { createHmac, randomBytes, randomUUID, scryptSync, timingSafeEqual } from "node:crypto";
import { createRequire } from "node:module";
import { mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import nextEnv from "@next/env";
import next from "next";
import { WebSocket, WebSocketServer } from "ws";

const { loadEnvConfig } = nextEnv;
loadEnvConfig(process.cwd());

const require = createRequire(import.meta.url);
const webPush = require("web-push");
const dataDirectory = join(process.cwd(), "data");
const vapidFile = join(dataDirectory, "vapid.json");
let savedVapidKeys;
try {
  savedVapidKeys = JSON.parse(readFileSync(vapidFile, "utf8"));
} catch {
  savedVapidKeys = null;
}
if (!process.env.VAPID_PUBLIC_KEY || !process.env.VAPID_PRIVATE_KEY) {
  const keys = savedVapidKeys?.publicKey && savedVapidKeys?.privateKey
    ? savedVapidKeys
    : webPush.generateVAPIDKeys();
  process.env.VAPID_PUBLIC_KEY = keys.publicKey;
  process.env.VAPID_PRIVATE_KEY = keys.privateKey;
  try {
    mkdirSync(dataDirectory, { recursive: true });
    writeFileSync(vapidFile, JSON.stringify({ publicKey: process.env.VAPID_PUBLIC_KEY, privateKey: process.env.VAPID_PRIVATE_KEY }), { mode: 0o600 });
  } catch (error) {
    console.warn("VAPID keys will only persist for this process:", error.message);
  }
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
const users = new Map();
const maxOfflinePackages = 20;
const offlineTtlMs = 24 * 60 * 60 * 1000;
const maxPayloadBytes = 30 * 1024 * 1024;
const deviceIdPattern = /^[a-z0-9_-]{2,32}$/;
const usersFile = join(dataDirectory, "users.json");
const offlineQueueFile = join(dataDirectory, "offline-queue.json");
const subscriptionsFile = join(dataDirectory, "push-subscriptions.json");

try {
  const storedSubscriptions = JSON.parse(readFileSync(subscriptionsFile, "utf8"));
  for (const [user, subscription] of Object.entries(storedSubscriptions)) subscriptions.set(user, subscription);
} catch {
  // Clients will register existing browser subscriptions after reconnecting.
}

function persistSubscriptions() {
  const temporaryFile = `${subscriptionsFile}.tmp`;
  try {
    mkdirSync(dataDirectory, { recursive: true });
    writeFileSync(temporaryFile, JSON.stringify(Object.fromEntries(subscriptions)), { mode: 0o600 });
    renameSync(temporaryFile, subscriptionsFile);
  } catch (error) {
    try { unlinkSync(temporaryFile); } catch { /* No temporary file to remove. */ }
    console.error("Could not persist push subscriptions:", error.message);
  }
}

try {
  const storedQueue = JSON.parse(readFileSync(offlineQueueFile, "utf8"));
  for (const [targetId, packages] of Object.entries(storedQueue)) {
    const active = packages.filter((item) => Date.now() - item.createdAt < offlineTtlMs).slice(-maxOfflinePackages);
    if (deviceIdPattern.test(targetId) && active.length) offlineQueue.set(targetId, active);
  }
} catch {
  // A new installation starts with an empty offline mailbox.
}

function persistOfflineQueue() {
  const temporaryFile = `${offlineQueueFile}.tmp`;
  try {
    mkdirSync(dataDirectory, { recursive: true });
    writeFileSync(temporaryFile, JSON.stringify(Object.fromEntries(offlineQueue)), { mode: 0o600 });
    renameSync(temporaryFile, offlineQueueFile);
  } catch (error) {
    try { unlinkSync(temporaryFile); } catch { /* No temporary file to remove. */ }
    console.error("Could not persist offline mailbox:", error.message);
  }
}

try {
  const storedUsers = JSON.parse(readFileSync(usersFile, "utf8"));
  for (const [alias, account] of Object.entries(storedUsers)) users.set(alias, account);
} catch {
  // A new installation starts with no registered usernames.
}

function saveUsers() {
  mkdirSync(dataDirectory, { recursive: true });
  writeFileSync(usersFile, JSON.stringify(Object.fromEntries(users)), { mode: 0o600 });
}

function authenticateUser(alias, pin) {
  const account = users.get(alias);
  if (!account) {
    const salt = randomBytes(16).toString("hex");
    const pinHash = scryptSync(pin, salt, 64).toString("hex");
    users.set(alias, { salt, pinHash });
    try {
      saveUsers();
    } catch (error) {
      users.delete(alias);
      throw error;
    }
    return true;
  }

  const expected = Buffer.from(account.pinHash, "hex");
  const actual = scryptSync(pin, account.salt, 64);
  return expected.length === actual.length && timingSafeEqual(expected, actual);
}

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
    if (error?.statusCode === 404 || error?.statusCode === 410) {
      subscriptions.delete(targetId);
      persistSubscriptions();
    }
    return false;
  }
}

function enqueueOffline(targetId, packageData) {
  const now = Date.now();
  const queue = (offlineQueue.get(targetId) || []).filter((item) => now - item.createdAt < offlineTtlMs);
  if (packageData.transferId && queue.some((item) => item.package.transferId === packageData.transferId)) return;
  queue.push({ id: randomUUID(), createdAt: now, package: packageData });
  while (queue.length > maxOfflinePackages) queue.shift();
  offlineQueue.set(targetId, queue);
  persistOfflineQueue();
}

function deliverOffline(targetId, socket) {
  const queue = offlineQueue.get(targetId) || [];
  const now = Date.now();
  const active = queue.filter((item) => now - item.createdAt < offlineTtlMs);
  if (!active.length) {
    offlineQueue.delete(targetId);
    persistOfflineQueue();
    return;
  }
  if (active.length !== queue.length) {
    offlineQueue.set(targetId, active);
    persistOfflineQueue();
  }
  socket.send(JSON.stringify({ type: "offline-deliver", targetId, packages: [active[0]] }));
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
      persistSubscriptions();
      sendJson(response, 201, { ok: true });
      return;
    }
    if (pathname === "/push/unsubscribe" && request.method === "POST") {
      let body = "";
      for await (const chunk of request) body += chunk;
      const payload = JSON.parse(body);
      subscriptions.delete(payload.deviceId);
      persistSubscriptions();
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
    socket.write("HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n");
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
      const alias = typeof message.alias === "string" ? message.alias.trim().toLowerCase() : "";
      if (!deviceIdPattern.test(alias) || !/^\d{4}$/.test(message.pin || "")) {
        socket.send(JSON.stringify({ type: "error", message: "Indica un usuario válido y un PIN de 4 dígitos." }));
        socket.close(1008, "Invalid username or PIN");
        return;
      }
      let authenticated = false;
      try {
        authenticated = authenticateUser(alias, message.pin);
      } catch {
        socket.send(JSON.stringify({ type: "error", message: "No se pudo guardar la cuenta. Comprueba los permisos del servidor." }));
        socket.close(1011, "Account storage unavailable");
        return;
      }
      if (!authenticated) {
        socket.send(JSON.stringify({ type: "error", message: "Ese nombre de usuario ya existe; el PIN no coincide." }));
        socket.close(4002, "Invalid PIN");
        return;
      }

      deviceId = alias;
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
      enqueueOffline(message.targetId, message.package);
      await sendPush(message.targetId, "Tienes un nuevo envío guardado en el buzón offline.");
      const recipient = peers.get(message.targetId);
      if (recipient?.readyState === WebSocket.OPEN) deliverOffline(message.targetId, recipient);
      socket.send(JSON.stringify({ type: "delivery", status: "offline", targetId: message.targetId, confirmation: "Guardado en buzón offline" }));
      return;
    }

    if (message.type === "offline-ack") {
      if (!deviceId) return;
      const queue = offlineQueue.get(deviceId) || [];
      const acknowledged = queue.find((item) => item.id === message.packageId);
      const remaining = queue.filter((item) => item.id !== message.packageId);
      if (remaining.length) offlineQueue.set(deviceId, remaining);
      else offlineQueue.delete(deviceId);
      persistOfflineQueue();
      const senderId = acknowledged?.package?.from;
      const sender = senderId ? peers.get(senderId) : null;
      if (sender?.readyState === WebSocket.OPEN && acknowledged?.package?.transferId) {
        sender.send(JSON.stringify({ type: "relay-ack", from: deviceId, transferId: acknowledged.package.transferId }));
      }
      const currentSocket = peers.get(deviceId);
      if (currentSocket?.readyState === WebSocket.OPEN) deliverOffline(deviceId, currentSocket);
      return;
    }

    if (message.type === "relay-payload") {
      if (!deviceId || !deviceIdPattern.test(message.targetId)) return;
      const packageData = message.payload?.package;
      if (!packageData || JSON.stringify(packageData).length > maxPayloadBytes) {
        socket.send(JSON.stringify({ type: "relay-delivery", status: "too-large", targetId: message.targetId }));
        return;
      }
      const recipient = peers.get(message.targetId);
      if (recipient?.readyState === WebSocket.OPEN) {
        recipient.send(JSON.stringify({ type: "relay-payload", from: deviceId, payload: message.payload }));
        void sendPush(message.targetId, "Has recibido un envío directo por relay.");
      } else {
        enqueueOffline(message.targetId, packageData);
        void sendPush(message.targetId, "Tienes un nuevo envío guardado en el buzón offline.");
        socket.send(JSON.stringify({ type: "relay-delivery", status: "queued", targetId: message.targetId }));
      }
      return;
    }

    if (message.type === "relay-ack") {
      if (!deviceId || !deviceIdPattern.test(message.to)) return;
      const sender = peers.get(message.to);
      if (sender?.readyState === WebSocket.OPEN) {
        sender.send(JSON.stringify({ type: "relay-ack", from: deviceId, transferId: message.transferId }));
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
