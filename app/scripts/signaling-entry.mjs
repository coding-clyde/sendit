import { createServer } from "node:http";
import nextEnv from "@next/env";
import { createSignalingService } from "./signaling.mjs";

const { loadEnvConfig } = nextEnv;
loadEnvConfig(process.cwd());

const port = Number(process.env.SIGNAL_PORT || 8787);
const signaling = createSignalingService();
const server = createServer(async (request, response) => {
  if (await signaling.handleRequest(request, response)) return;
  response.writeHead(404, { "Content-Type": "application/json" });
  response.end(JSON.stringify({ error: "Not found" }));
});
const closeSignaling = signaling.attach(server);

server.listen(port, "0.0.0.0", () => {
  console.log(`SendIt! signaling server listening on :${port}`);
});

function shutdown() {
  closeSignaling();
  server.close();
}

process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
