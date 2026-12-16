import { providerFile, providers, executable as find } from "../providers.js";
import { dirname } from "node:path";
import { mkdirSync, readFileSync, writeFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { homedir } from "node:os";
const source = JSON.parse(
  readFileSync(join(homedir(), ".paseo/config.json"), "utf8"),
).agents.providers;
const rows = {};
const add = (id, name, command, args = [], env = {}) => {
  if (!command || !existsSync(command)) return;
  const key = "ade-" + id;
  // Keep local launch options on re-import. Never transfer approval flags
  // to another executable or infer them from a different Paseo provider.
  const previous = providers[key];
  if (previous?.command === command && previous.args) args = previous.args;
  rows[key] = { name, command, args, env };
};
if (
  source.claude?.enabled &&
  source.claude.command?.[0] === "tclaude" &&
  find("tclaude") &&
  providers["ade-claude"]
)
  add("tclaude", "TClaude", providers["ade-claude"].command, [], {
    CLAUDE_CODE_EXECUTABLE: find("tclaude"),
  });
if (source.pi?.enabled && find("pi")) add("pi", "Pi", find("pi-acp"));
for (const [key, id, name, args] of [
  ["grok-build", "grok", "Grok Build", ["--no-auto-update", "agent", "stdio"]],
  ["codebuddy-code", "codebuddy", "CodeBuddy Code", ["--acp"]],
]) {
  const row = source[key];
  if (row?.enabled && row.extends === "acp" && Array.isArray(row.command))
    add(
      id,
      name,
      row.command[0],
      args,
      id === "grok" ? { GROK_HOME: row.env?.GROK_HOME } : {},
    );
}
for (const [id, cmd, args, name] of [
  ["opencode", "opencode", ["acp"], "OpenCode"],
  ["copilot", "copilot", ["--acp"], "GitHub Copilot"],
]) {
  if (source[id]?.enabled) add(id, name, find(cmd), args);
}
const file = providerFile;
mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
const existing = existsSync(file)
  ? JSON.parse(readFileSync(file, "utf8"))
  : providers;
writeFileSync(file, JSON.stringify({ ...existing, ...rows }, null, 2), {
  mode: 0o600,
});
console.log("Imported:", Object.keys(rows).join(", "));
