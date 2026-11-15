import { createServer } from "node:http";
import nextEnv from "@next/env";
import next from "next";
import { createSignalingService } from "./signaling.mjs";

const { loadEnvConfig } = nextEnv;
loadEnvConfig(process.cwd());

const args = process.argv.slice(2);
const dev = args.includes("--dev") || (!args.includes("--production") && process.env.NODE_ENV !== "production");
if (!dev) process.env.NODE_ENV = "production";
const hostnameIndex = args.indexOf("--hostname");
const hostname = process.env.HOST || (hostnameIndex >= 0 ? args[hostnameIndex + 1] : "0.0.0.0");
const port = Number(process.env.PORT || 3000);
const signaling = createSignalingService();
let handleNextRequest;

const server = createServer(async (request, response) => {
  try {
    if (await signaling.handleRequest(request, response)) return;
    await handleNextRequest(request, response);
  } catch (error) {
    console.error("Request failed", error);
    if (!response.headersSent) response.writeHead(500);
    response.end("Internal Server Error");
  }
});

const app = next({ dev, dir: process.cwd(), hostname, port, httpServer: server });
handleNextRequest = app.getRequestHandler();
const closeSignaling = signaling.attach(server);

await app.prepare();
server.listen(port, hostname, () => {
  console.log(`SendIt! listening on http://${hostname}:${port} (${dev ? "development" : "production"})`);
});

let shuttingDown = false;
async function shutdown() {
  if (shuttingDown) return;
  shuttingDown = true;
  closeSignaling();
  server.close(async () => {
    await app.close();
    process.exit(0);
  });
}

process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
