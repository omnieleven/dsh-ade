// ACP launches this stdio transport. It has no access to the host session API.
import { createConnection } from "node:net";
const socket = createConnection(process.env.ADE_PIPE);
socket.on("error", () => process.exit(1));
socket.on("close", () => process.stdin.destroy());
socket.write(process.env.ADE_KEY + "\n");
process.stdin.pipe(socket).pipe(process.stdout);
