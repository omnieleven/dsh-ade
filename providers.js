import registry from "./registry.json" with { type: "json" };
import {
  readFileSync,
  existsSync,
  accessSync,
  constants,
  statSync,
  readdirSync,
} from "node:fs";
import { basename, delimiter, isAbsolute, join } from "node:path";
import { homedir } from "node:os";

export const configDir =
  process.env.DSH_ADE_CONFIG_DIR ||
  join(process.env.XDG_CONFIG_HOME || join(homedir(), ".config"), "dsh-ade");
export const providerFile =
  process.env.DSH_ADE_PROVIDERS || join(configDir, "providers.json");
export const catalogFile =
  process.env.DSH_ADE_CATALOG || join(configDir, "catalog.json");

function locations() {
  const home = homedir();
  const dirs = [
    ...(process.env.PATH ?? "").split(delimiter),
    join(home, ".local/bin"),
    join(home, ".npm-global/bin"),
    join(home, ".bun/bin"),
    join(home, ".opencode/bin"),
    join(home, ".local/share/pnpm"),
  ];
  if (process.platform === "darwin")
    dirs.push("/opt/homebrew/bin", "/usr/local/bin");
  return [...new Set(dirs.filter(isAbsolute))];
}
export function executable(cmd, dirs = locations()) {
  for (const dir of dirs) {
    if (!isAbsolute(dir)) continue;
    const path = join(dir, process.platform === "win32" ? cmd + ".exe" : cmd);
    try {
      accessSync(path, constants.X_OK);
      if (statSync(path).isFile()) return path;
    } catch {}
  }
}
function grokDirs() {
  const root = join(homedir(), ".local/opt/grok-build");
  try {
    return readdirSync(root)
      .filter((s) => /^\d+\.\d+\.\d+$/.test(s))
      .sort((a, b) => b.localeCompare(a, "en", { numeric: true }))
      .map((v) => join(root, v));
  } catch {
    return [];
  }
}
// Probe only known executable names. Never launch, install or authenticate
// an adapter just to populate the mode list.
export function discoverProviders(
  dirs = locations(),
  env = process.env,
  extraGrok = grokDirs(),
) {
  const rows = {};
  for (const [id, name, bin, args, settings] of registry.rows) {
    const command =
      env["DSH_ADE_" + id.toUpperCase()] ||
      executable(bin, dirs) ||
      (id === "grok" && executable(bin, extraGrok));
    if (command)
      rows["ade-" + id] = {
        name,
        command,
        ...(args ? { args: [...args] } : {}),
        ...(settings ? { env: { ...settings } } : {}),
      };
  }
  return rows;
}
// Only the Cursor ACP CLI supports this opt-in. Leave discovery, passive
// history readers and other adapters on the unmodified launch configuration.
export function cursorCLI(row) {
  return (
    /^(cursor-agent|agent)(\.exe)?$/i.test(basename(row.command)) &&
    row.args?.includes("acp")
  );
}
export function selectedWorkspace(row) {
  if (
    !row?.trustSelectedWorkspace ||
    !cursorCLI(row) ||
    row.args.includes("--trust")
  )
    return row;
  return { ...row, args: ["--trust", ...row.args] };
}
export function loadProviders(file = providerFile, detect = discoverProviders) {
  const configured = existsSync(file);
  const config = configured ? JSON.parse(readFileSync(file, "utf8")) : {};
  if (!config || Array.isArray(config) || typeof config !== "object")
    throw Error("Expected a map of ACP providers in " + file);
  const { $discover = !configured, ...custom } = config;
  if (typeof $discover !== "boolean")
    throw Error("$discover must be a boolean");
  const rows = { ...custom };
  if ($discover) {
    for (const [id, detected] of Object.entries(detect())) {
      if (!Object.hasOwn(rows, id)) rows[id] = detected;
    }
  }
  for (const [id, row] of Object.entries(rows)) {
    if (row?.enabled === false) {
      delete rows[id];
      continue;
    }
    if (
      (row?.enabled !== undefined && typeof row.enabled !== "boolean") ||
      (row?.trustSelectedWorkspace !== undefined &&
        typeof row.trustSelectedWorkspace !== "boolean") ||
      !/^ade-[a-z0-9-]+$/.test(id) ||
      !row ||
      typeof row.name !== "string" ||
      !row.name.trim() ||
      typeof row.command !== "string" ||
      !row.command ||
      (!isAbsolute(row.command) && /[\\/]/.test(row.command)) ||
      (row.env !== undefined &&
        (!row.env ||
          typeof row.env !== "object" ||
          Array.isArray(row.env) ||
          !Object.values(row.env).every((v) => typeof v === "string"))) ||
      (row.sessionDirectory !== undefined &&
        row.sessionDirectory !== false &&
        (typeof row.sessionDirectory !== "string" ||
          !isAbsolute(row.sessionDirectory))) ||
      !Array.isArray(row.excludeSessionIds ?? []) ||
      !(row.excludeSessionIds ?? []).every((id) => typeof id === "string") ||
      !Array.isArray(row.args ?? []) ||
      !(row.args ?? []).every((x) => typeof x === "string")
    )
      throw Error("Invalid ACP provider: " + id);
  }
  return rows;
}
export const providers = loadProviders();
