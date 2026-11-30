import { createServer } from "node:http";
import { createRequire } from "node:module";
import { WebSocket, WebSocketServer } from "ws";

const require = createRequire(import.meta.url);
const webpush = require("web-push");
const { loadEnvConfig } = require("@next/env");
loadEnvConfig(process.cwd());

const port = Number(process.env.SIGNAL_PORT || 8787);
const peers = new Map();
const subscriptions = new Map();
const rateLimits = new Map();

function checkRateLimit(ip, maxRequests = 30, windowMs = 60_000) {
  const now = Date.now();
  const record = rateLimits.get(ip) || { count: 0, reset: now + windowMs };
  if (now > record.reset) {
    record.count = 1;
    record.reset = now + windowMs;
  } else {
    record.count += 1;
  }
  rateLimits.set(ip, record);
  return record.count <= maxRequests;
}
const vapidPublicKey = process.env.VAPID_PUBLIC_KEY;
const vapidPrivateKey = process.env.VAPID_PRIVATE_KEY;
const vapidSubject = process.env.VAPID_SUBJECT || "mailto:admin@localhost";

if (vapidPublicKey && vapidPrivateKey) {
  webpush.setVapidDetails(vapidSubject, vapidPublicKey, vapidPrivateKey);
}

function sendJson(response, status, value) {
  response.writeHead(status, {
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type",
    "Content-Type": "application/json",
  });
  response.end(JSON.stringify(value));
}

async function readJson(request) {
  const chunks = [];
  let size = 0;

  for await (const chunk of request) {
    size += chunk.length;
    if (size > 16_384) {
      throw new Error("Request body too large");
    }
    chunks.push(chunk);
  }

  return JSON.parse(Buffer.concat(chunks).toString("utf8"));
}

async function notifyOfflineDevice(deviceId, fromDeviceId) {
  const subscription = subscriptions.get(deviceId);
  if (!subscription || !vapidPublicKey || !vapidPrivateKey) {
    return false;
  }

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
    if (error?.statusCode === 404 || error?.statusCode === 410) {
      subscriptions.delete(deviceId);
    }
    return false;
  }
}

const server = createServer(async (request, response) => {
  if (request.method === "OPTIONS") {
    sendJson(response, 204, {});
    return;
  }

  if (request.method === "GET" && request.url === "/health") {
    sendJson(response, 200, { ok: true, connectedDevices: peers.size });
    return;
  }

  if (request.method === "GET" && request.url === "/push/public-key") {
    sendJson(response, vapidPublicKey ? 200 : 503, {
      publicKey: vapidPublicKey || null,
    });
    return;
  }

  if (request.method === "POST" && request.url === "/push/subscribe") {
    if (!vapidPublicKey || !vapidPrivateKey) {
      sendJson(response, 503, { error: "Push no está configurado en este servidor." });
      return;
    }

    try {
      const { deviceId, subscription } = await readJson(request);
      if (!/^[a-zA-Z0-9_-]{6,64}$/.test(deviceId) || !subscription?.endpoint || !subscription?.keys) {
        sendJson(response, 400, { error: "Suscripción inválida." });
        return;
      }
      subscriptions.set(deviceId, subscription);
      sendJson(response, 201, { ok: true });
    } catch {
      sendJson(response, 400, { error: "No se pudo leer la suscripción." });
    }
    return;
  }

  if (request.method === "POST" && request.url === "/push/unsubscribe") {
    try {
      const { deviceId } = await readJson(request);
      subscriptions.delete(deviceId);
      sendJson(response, 200, { ok: true });
    } catch {
      sendJson(response, 400, { error: "Solicitud inválida." });
    }
    return;
  }

  sendJson(response, 404, { error: "Not found" });
});

const wss = new WebSocketServer({ server, maxPayload: 65_536 });

wss.on("connection", (socket) => {
  let deviceId;

  socket.on("message", async (raw) => {
    let message;
    try {
      message = JSON.parse(raw.toString());
    } catch {
      socket.close(1003, "Invalid JSON");
      return;
    }

    if (message.type === "register") {
      if (!/^[a-zA-Z0-9_-]{6,64}$/.test(message.deviceId)) {
        socket.close(1008, "Invalid device ID");
        return;
      }

      deviceId = message.deviceId;
      const existing = peers.get(deviceId);
      if (existing && existing !== socket) {
        existing.close(4001, "Device connected elsewhere");
      }
      peers.set(deviceId, socket);
      socket.send(JSON.stringify({ type: "registered", deviceId }));
      return;
    }

    if (message.type === "presence-check") {
      const targetId = message.targetId;
      const online = peers.has(targetId) && peers.get(targetId).readyState === WebSocket.OPEN;
      socket.send(JSON.stringify({ type: "presence-result", targetId, online }));
      return;
    }

    if (
      message.type !== "signal" ||
      !deviceId ||
      !/^[a-zA-Z0-9_-]{6,64}$/.test(message.to) ||
      !["offer", "answer", "candidate"].includes(message.payload?.kind)
    ) {
      return;
    }

    const recipient = peers.get(message.to);
    if (recipient?.readyState === WebSocket.OPEN) {
      recipient.send(JSON.stringify({
        type: "signal",
        from: deviceId,
        payload: message.payload,
      }));
      socket.send(JSON.stringify({ type: "delivery", to: message.to, status: "online" }));
      return;
    }

    const notified = message.payload?.kind === "offer"
      ? await notifyOfflineDevice(message.to, deviceId)
      : false;
    socket.send(JSON.stringify({
      type: "delivery",
      to: message.to,
      status: notified ? "notified" : "offline",
    }));
  });

  socket.on("close", () => {
    if (deviceId && peers.get(deviceId) === socket) {
      peers.delete(deviceId);
    }
  });
});

server.listen(port, "0.0.0.0", () => {
  console.log(`SendIt! signaling server listening on :${port}`);
  if (!vapidPublicKey || !vapidPrivateKey) {
    console.log("Web Push is disabled; set VAPID_PUBLIC_KEY and VAPID_PRIVATE_KEY to enable it.");
  }
});
