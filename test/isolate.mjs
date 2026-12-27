// Set paths before the provider module loads, including in Node test workers.
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const dir = mkdtempSync(join(tmpdir(), "ade-unit-"));
process.on("exit", () => rmSync(dir, { recursive: true, force: true }));
process.env.DSH_ADE_CONFIG_DIR = dir;
process.env.DSH_ADE_PROVIDERS = join(dir, "providers.json");
process.env.DSH_ADE_CATALOG = join(dir, "catalog.json");
writeFileSync(process.env.DSH_ADE_PROVIDERS, "{}");
