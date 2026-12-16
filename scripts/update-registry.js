// Maintainer-only. Review the resulting data diff before publishing a package.
import { writeFile } from "node:fs/promises";
import assert from "node:assert/strict";

const source =
  "https://cdn.agentclientprotocol.com/registry/v1/latest/registry.json";
async function read(url) {
  const response = await fetch(url, { signal: AbortSignal.timeout(15000) });
  if (!response.ok) throw Error(url + " returned " + response.status);
  return response.json();
}
// Preserve existing session keys and preferred labels.
const aliases = {
  "claude-acp": ["claude", "Claude Code"],
  "codex-acp": ["codex"],
  "pi-acp": ["pi", "Pi"],
  "codebuddy-code": ["codebuddy", "CodeBuddy Code"],
  "github-copilot-cli": ["copilot"],
  "grok-build": ["grok"],
};
async function npmBin(entry, id) {
  const spec = entry.package;
  const i = spec.lastIndexOf("@");
  assert(i > 0 && /^\d/.test(spec.slice(i + 1)));
  const meta = await read(
    "https://registry.npmjs.org/" +
      spec.slice(0, i).replace("/", "%2f") +
      "/" +
      encodeURIComponent(spec.slice(i + 1)),
  );
  const bins = Object.keys(meta.bin ?? {});
  return bins.length === 1 ? bins[0] : bins.find((bin) => bin === id);
}
function portable(binary) {
  const builds = Object.entries(binary ?? {}).filter(([key]) =>
    /^(darwin|linux)-/.test(key),
  );
  const commands = builds.map(([, b]) => ({
    bin: b.cmd.split("/").at(-1),
    args: b.args ?? [],
    env: b.env ?? {},
  }));
  if (new Set(commands.map((c) => JSON.stringify(c))).size === 1)
    return commands[0];
}
const { agents, version } = await read(source);
assert(version.startsWith("1."));
const entries = await Promise.all(
  agents.map(async ({ id, name, distribution }) => {
    if (["cursor", "opencode-v2", "kimi"].includes(id)) return;
    const [key, label = name] = aliases[id] ?? [id];
    const spec = distribution.npx ?? portable(distribution.binary);
    if (!spec) return;
    const bin = distribution.npx ? await npmBin(spec, key) : spec.bin;
    if (!bin) return;
    const args = spec.args ?? [],
      env = spec.env ?? {};
    assert(
      /^[a-z0-9-]+$/.test(key) &&
        /^[\w.-]+$/.test(bin) &&
        Array.isArray(args) &&
        args.every((arg) => typeof arg === "string"),
    );
    if (key === "grok") args.unshift("--no-auto-update");
    return [
      key,
      label,
      bin,
      ...(args.length || Object.keys(env).length ? [args] : []),
      ...(Object.keys(env).length ? [env] : []),
    ];
  }),
);
const rows = entries.filter(Boolean);
assert(rows.length && new Set(rows.map((r) => r[2])).size === rows.length);
await writeFile(
  new URL("../registry.json", import.meta.url),
  JSON.stringify({ source, rows }, null, 2) + "\n",
);
console.log("Generated", rows.length, "local command definitions");
