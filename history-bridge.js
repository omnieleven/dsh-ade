import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { createServer } from "node:net";
import { createInterface } from "node:readline";
import { mkdtempSync, rmdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { executable } from "./providers.js";
import { historyTool } from "./references.js";

// Each ACP peer gets its own short-lived local pipe. It can use history
// only while the host is actually awaiting that peer's prompt response.
export async function historyBridge(peer) {
  const command = process.versions.electron
    ? executable("node")
    : process.execPath;
  if (!command) throw Error("Node is required for the history tool.");
  const key = randomUUID();
  const dir =
    process.platform === "win32" ? null : mkdtempSync(join(tmpdir(), "ade-"));
  const path = dir ? join(dir, "h") : "\\\\.\\pipe\\ade-" + randomUUID();
  const sockets = new Set();
  const server = createServer((socket) => {
    sockets.add(socket);
    socket.on("error", () => socket.destroy());
    socket.on("close", () => sockets.delete(socket));
    const lines = createInterface({ input: socket });
    lines.on("error", () => socket.destroy());
    let verified = false;
    lines.on("line", async (line) => {
      if (!verified) {
        if (line !== key) return socket.destroy();
        verified = true;
        return;
      }
      let request;
      try {
        request = JSON.parse(line);
      } catch {
        return socket.destroy();
      }
      if (!request || request.id == null) return;
      const reply = (body) => {
        if (!socket.destroyed)
          socket.write(
            JSON.stringify({ jsonrpc: "2.0", id: request.id, ...body }) + "\n",
          );
      };
      const { method, params } = request;
      if (method === "initialize")
        return reply({
          result: {
            protocolVersion: params?.protocolVersion ?? "2025-06-18",
            capabilities: { tools: {} },
            serverInfo: { name: "dsh-ade", version: "1.0.0" },
          },
        });
      if (method === "ping") return reply({ result: {} });
      if (method === "tools/list")
        return reply({
          result: {
            tools: [
              {
                name: historyTool.name,
                description: historyTool.description,
                inputSchema: historyTool.parameters,
                annotations: { readOnlyHint: true },
              },
            ],
          },
        });
      if (method !== "tools/call" || params?.name !== historyTool.name)
        return reply({
          error: { code: -32601, message: "Unknown method or tool" },
        });
      const execute = peer.historyRequest;
      try {
        if (!execute) throw Error("No active DSH request.");
        const text = await execute(params.arguments);
        if (peer.historyRequest !== execute) throw Error("Turn ended.");
        reply({ result: { content: [{ type: "text", text }] } });
      } catch (e) {
        reply({
          result: {
            isError: true,
            content: [{ type: "text", text: e.message }],
          },
        });
      }
    });
  });
  const close = () => {
    for (const s of sockets) s.destroy();
    server.close();
    if (dir)
      try {
        rmdirSync(dir);
      } catch {}
  };
  try {
    server.listen(path);
    await once(server, "listening");
    server.unref();
    server.on("error", close);
    peer.rpc.closed.then(close, close);
  } catch (e) {
    close();
    throw e;
  }
  return {
    name: "dsh-ade",
    command,
    args: [fileURLToPath(new URL("./history-stdio.mjs", import.meta.url))],
    env: [
      { name: "ADE_PIPE", value: path },
      { name: "ADE_KEY", value: key },
    ],
  };
}
