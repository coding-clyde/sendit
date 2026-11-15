import { createHmac, randomUUID } from "node:crypto";
import { createRequire } from "node:module";
import { WebSocket, WebSocketServer } from "ws";

const require = createRequire(import.meta.url);
const webpush = require("web-push");

const deviceIdPattern = /^[a-zA-Z0-9_-]{6,64}$/;
const maxJsonBodyBytes = 16_384;

export function createSignalingService() {
  const peers = new Map();
  const subscriptions = new Map();
  const vapidPublicKey = process.env.VAPID_PUBLIC_KEY;
  const vapidPrivateKey = process.env.VAPID_PRIVATE_KEY;
  const vapidSubject = process.env.VAPID_SUBJECT || "mailto:admin@example.com";
  const turnUrls = (process.env.TURN_URL || "").split(",").map((url) => url.trim()).filter(Boolean);
  const turnSharedSecret = process.env.TURN_SHARED_SECRET;
  const turnCredentialTtl = Math.max(300, Number(process.env.TURN_CREDENTIAL_TTL || 3600));
  const stunUrls = (process.env.STUN_URL || "stun:stun.l.google.com:19302")
    .split(",")
    .map((url) => url.trim())
    .filter(Boolean);

  if (vapidPublicKey && vapidPrivateKey) {
    webpush.setVapidDetails(vapidSubject, vapidPublicKey, vapidPrivateKey);
  }

  function sendJson(response, status, value) {
    response.writeHead(status, {
      "Cache-Control": "no-store",
      "Content-Type": "application/json; charset=utf-8",
      "X-Content-Type-Options": "nosniff",
    });
    response.end(JSON.stringify(value));
  }

  async function readJson(request) {
    const chunks = [];
    let size = 0;

    for await (const chunk of request) {
      size += chunk.length;
      if (size > maxJsonBodyBytes) throw new Error("Request body too large");
      chunks.push(chunk);
    }

    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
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

  async function notifyOfflineDevice(deviceId, fromDeviceId) {
    const subscription = subscriptions.get(deviceId);
    if (!subscription || !vapidPublicKey || !vapidPrivateKey) return false;

    try {
      await webpush.sendNotification(
        subscription,
        JSON.stringify({
          title: "SendIt!",
          body: "Un dispositivo quiere enviarte algo. Abre SendIt! para recibirlo.",
          fromDeviceId,
        }),
        { TTL: 60 }
      );
      return true;
    } catch (error) {
      if (error?.statusCode === 404 || error?.statusCode === 410) subscriptions.delete(deviceId);
      return false;
    }
  }

  async function handleRequest(request, response) {
    const { pathname } = new URL(request.url || "/", "http://localhost");
    const isSignalingRoute = pathname === "/health"
      || pathname === "/ice-servers"
      || pathname.startsWith("/push/");
    if (!isSignalingRoute) return false;

    if (!originMatchesHost(request)) {
      sendJson(response, 403, { error: "Origin not allowed" });
      return true;
    }

    if (request.method === "GET" && pathname === "/health") {
      sendJson(response, 200, { ok: true, connectedDevices: peers.size });
      return true;
    }

    if (request.method === "GET" && pathname === "/ice-servers") {
      const iceServers = [];
      if (stunUrls.length) iceServers.push({ urls: stunUrls });

      if (turnUrls.length && turnSharedSecret) {
        const username = `${Math.floor(Date.now() / 1000) + turnCredentialTtl}:${randomUUID()}`;
        const credential = createHmac("sha1", turnSharedSecret).update(username).digest("base64");
        iceServers.push({ urls: turnUrls, username, credential });
      }

      sendJson(response, 200, { iceServers });
      return true;
    }

    if (request.method === "OPTIONS") {
      response.writeHead(204, { "Cache-Control": "no-store" });
      response.end();
      return true;
    }

    if (request.method === "GET" && pathname === "/push/public-key") {
      sendJson(response, vapidPublicKey ? 200 : 503, { publicKey: vapidPublicKey || null });
      return true;
    }

    if (request.method === "POST" && pathname === "/push/subscribe") {
      if (!vapidPublicKey || !vapidPrivateKey) {
        sendJson(response, 503, { error: "Push no está configurado en este servidor." });
        return true;
      }

      try {
        const { deviceId, subscription } = await readJson(request);
        if (!deviceIdPattern.test(deviceId) || !subscription?.endpoint || !subscription?.keys) {
          sendJson(response, 400, { error: "Suscripción inválida." });
          return true;
        }
        subscriptions.set(deviceId, subscription);
        sendJson(response, 201, { ok: true });
      } catch {
        sendJson(response, 400, { error: "No se pudo leer la suscripción." });
      }
      return true;
    }

    if (request.method === "POST" && pathname === "/push/unsubscribe") {
      try {
        const { deviceId } = await readJson(request);
        if (!deviceIdPattern.test(deviceId)) {
          sendJson(response, 400, { error: "Solicitud inválida." });
          return true;
        }
        subscriptions.delete(deviceId);
        sendJson(response, 200, { ok: true });
      } catch {
        sendJson(response, 400, { error: "Solicitud inválida." });
      }
      return true;
    }

    sendJson(response, 404, { error: "Not found" });
    return true;
  }

  function attach(server) {
    const wss = new WebSocketServer({ noServer: true, maxPayload: 65_536 });

    server.on("upgrade", (request, socket, head) => {
      const { pathname } = new URL(request.url || "/", "http://localhost");
      if (pathname !== "/signal") return;
      if (!originMatchesHost(request)) {
        socket.write("HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n");
        socket.destroy();
        return;
      }
      wss.handleUpgrade(request, socket, head, (client) => wss.emit("connection", client, request));
    });

    wss.on("connection", (socket) => {
      let deviceId;
      socket.on("error", () => undefined);

      socket.on("message", async (raw) => {
        let message;
        try {
          message = JSON.parse(raw.toString());
        } catch {
          socket.close(1003, "Invalid JSON");
          return;
        }

        if (message.type === "register") {
          if (!deviceIdPattern.test(message.deviceId)) {
            socket.close(1008, "Invalid device ID");
            return;
          }
          deviceId = message.deviceId;
          const existing = peers.get(deviceId);
          if (existing && existing !== socket) existing.close(4001, "Device connected elsewhere");
          peers.set(deviceId, socket);
          socket.send(JSON.stringify({ type: "registered", deviceId }));
          return;
        }

        if (
          message.type !== "signal" ||
          !deviceId ||
          !deviceIdPattern.test(message.to) ||
          !["offer", "answer", "candidate"].includes(message.payload?.kind)
        ) return;

        const recipient = peers.get(message.to);
        if (recipient?.readyState === WebSocket.OPEN) {
          recipient.send(JSON.stringify({ type: "signal", from: deviceId, payload: message.payload }));
          socket.send(JSON.stringify({ type: "delivery", to: message.to, status: "online" }));
          return;
        }

        const notified = message.payload.kind === "offer"
          ? await notifyOfflineDevice(message.to, deviceId)
          : false;
        socket.send(JSON.stringify({ type: "delivery", to: message.to, status: notified ? "notified" : "offline" }));
      });

      socket.on("close", () => {
        if (deviceId && peers.get(deviceId) === socket) peers.delete(deviceId);
      });
    });

    const heartbeat = setInterval(() => {
      for (const socket of wss.clients) {
        if (socket.isAlive === false) {
          socket.terminate();
          continue;
        }
        socket.isAlive = false;
        socket.ping();
      }
    }, 30_000);
    heartbeat.unref();

    wss.on("connection", (socket) => {
      socket.isAlive = true;
      socket.on("pong", () => { socket.isAlive = true; });
    });

    return () => {
      clearInterval(heartbeat);
      for (const socket of wss.clients) socket.terminate();
      wss.close();
    };
  }

  return { handleRequest, attach };
}
