import { mkdirSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { providers, withPeer } from "../acp.js";
import { catalogFile } from "../providers.js";
import { snapshot } from "../catalog.js";

const models = {};
for (const [id, p] of Object.entries(providers)) {
  try {
    await withPeer(
      p,
      process.cwd(),
      AbortSignal.timeout(45000),
      async (peer) => {
        await peer.open();
        models[id] = snapshot(peer);
        console.log(p.name, models[id].items.length, "models");
      },
    );
  } catch (err) {
    console.error(id, err.message);
    process.exitCode = 1;
  }
}
if (!Object.keys(providers).length)
  throw Error("Configure a provider or add an ACP executable to PATH.");
if (!process.exitCode) {
  mkdirSync(dirname(catalogFile), { recursive: true, mode: 0o700 });
  const temp = catalogFile + "." + process.pid + ".tmp";
  writeFileSync(temp, JSON.stringify(models), { mode: 0o600, flag: "wx" });
  renameSync(temp, catalogFile);
}
