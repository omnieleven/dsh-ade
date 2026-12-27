import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
  chmodSync,
  copyFileSync,
  mkdirSync,
  realpathSync,
  symlinkSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
  readFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { resolve, join } from "node:path";
import { createCatalog } from "../catalog.js";
import { providers, selectedWorkspace } from "../providers.js";
import { runTurn } from "../index.js";
import { PeerPool, sessionParams } from "../acp.js";
import {
  delegationLocation,
  discoveryWorkspace,
  sessionDirectories,
} from "../workspace.js";

test(
  "the Web development launcher isolates both profiles and rejects aliases of the live home",
  {
    skip: process.platform === "win32",
  },
  (t) => {
    const base = mkdtempSync(join(tmpdir(), "ade-development-"));
    t.after(() => rmSync(base, { recursive: true, force: true }));
    const home = realpathSync(base);
    const script = join(home, "scripts/web.sh");
    mkdirSync(join(home, "scripts"));
    copyFileSync("scripts/web.sh", script);
    writeFileSync(
      join(home, "dsh"),
      `#!/bin/sh
if [ "$2" = "--dump-config" ]; then
  mkdir -p "$DSH_HOME/profiles/web"
  echo '{"dependencies":{},"dsh":{"profile":{"bundles":[]}}}' > "$DSH_HOME/profiles/web/package.json"
else
  echo "$DSH_ADE_CONFIG_DIR"
fi
`,
      { mode: 0o700 },
    );
    const run = (options = {}) =>
      execFileSync("sh", [script], {
        env: { HOME: home, PATH: home + ":" + process.env.PATH, ...options },
        encoding: "utf8",
        stdio: "pipe",
      }).trim();
    assert.equal(run(), join(home, ".lab/ade"));
    assert.equal(
      run({ DSH_ADE_HOME: join(home, "other") }),
      join(home, "other/ade"),
    );
    mkdirSync(join(home, ".dsh"));
    symlinkSync(join(home, ".dsh"), join(home, "alias"));
    assert.throws(
      () => run({ DSH_ADE_HOME: join(home, "alias") }),
      /separate DSH_ADE_HOME/,
    );
  },
);

test("a delegation follows its owner even when two workspaces share a directory", () => {
  const cwd = process.cwd();
  const owner = { id: "second", defaultEnvironmentId: "env" };
  const registry = {
    resolveBySession: (id) => (id === "parent" ? owner : undefined),
    environments: {
      mainDirectory: (id) => (id === "env" ? cwd : undefined),
      get: () => ({
        resources: [cwd, "/other"].map((path) => ({ kind: "dir", path })),
      }),
    },
  };
  const location = (r) => delegationLocation(r, "parent", cwd);
  assert.deepEqual(location(registry), {
    request: { workspaceId: "second" },
    folders: [cwd, "/other"],
  });
  registry.environments.mainDirectory = () => join(cwd, "moved");
  assert.deepEqual(location(registry).request, { cwd });
  assert.deepEqual(location(undefined).request, { cwd });
  const old = {
    list: () => [{ id: "old", path: cwd, sessionIds: ["parent"] }],
  };
  assert.deepEqual(location(old).request, { workspaceId: "old" });
});

test("discovery leaves ambiguous paths ungrouped without creating another workspace", async () => {
  const cwd = process.cwd();
  const entries = [{ id: "one" }, { id: "two" }];
  const registry = {
    findByMainDirectory: async () => entries,
    create: assert.fail,
  };
  assert.equal(await discoveryWorkspace(registry, cwd), undefined);
  entries.pop();
  assert.equal(await discoveryWorkspace(registry, cwd), entries[0]);
  registry.create = async (path) => ({ path });
  entries.pop();
  assert.deepEqual(await discoveryWorkspace(registry, cwd), { path: cwd });
  delete registry.findByMainDirectory;
  assert.deepEqual(await discoveryWorkspace(registry, cwd), { path: cwd });
});

test("only usable roots in the recorded environment reach a capable ACP agent", () => {
  const cwd = process.cwd();
  const session = { header: { cwd } };
  const resources = [cwd, "/two", "/missing", "/one", "/two"].map((path) => ({
    kind: "dir",
    path,
  }));
  const ctx = {
    get: () => ({
      environments: {
        get: (id) => (id === "current" ? { resources } : undefined),
      },
    }),
    sandboxPolicy: {
      resolve: () => ({
        additionalWritableRoots: ["/global", "/one", cwd, "/two"],
      }),
    },
  };
  const events = ["old", "current"].map((id) => ({
    type: "environment/change",
    data: { id },
  }));
  const roots = sessionDirectories(ctx, session, events);
  assert.deepEqual(roots, ["/two", "/one"]);
  assert.deepEqual(sessionDirectories(ctx, session, events.slice(0, 1)), []);
  assert.deepEqual(sessionDirectories(ctx, session, []), []);
  const peer = { cap: {}, cwd, additionalDirectories: roots };
  assert.deepEqual(sessionParams(peer), { cwd, mcpServers: [] });
  peer.cap.sessionCapabilities = { additionalDirectories: {} };
  assert.deepEqual(sessionParams(peer), {
    cwd,
    mcpServers: [],
    additionalDirectories: roots,
  });
});

test("folder changes reopen resumable ACP sessions and never reuse stale roots", () => {
  const pool = new PeerPool();
  let closed = 0;
  const peer = {
    id: "live",
    cap: { sessionCapabilities: { additionalDirectories: {} } },
    additionalDirectories: ["/other"],
    close: () => {
      closed++;
    },
  };
  pool.peers.set("key", peer);
  pool.checkDirectories("key", ["/other"]);
  assert.throws(() => pool.checkDirectories("key", []), /new session/);
  assert.equal(closed, 0);
  peer.cap.loadSession = true;
  peer.busy = true;
  assert.throws(() => pool.checkDirectories("key", []), /busy/);
  peer.busy = false;
  pool.checkDirectories("key", []);
  assert.equal(closed, 1);
  assert.equal(pool.peers.size, 0);
});

test("workspace trust is explicit, per adapter and never force or yolo", () => {
  const cli = { command: "cursor-agent", args: ["acp"] };
  assert.equal(selectedWorkspace(cli), cli);
  for (const row of [
    { command: "grok", args: ["agent", "stdio"] },
    { command: "other", args: ["acp"] },
    { command: "cursor-agent", args: [] },
  ]) {
    const p = { ...row, trustSelectedWorkspace: true };
    assert.equal(selectedWorkspace(p), p);
  }
  const launch = selectedWorkspace({ ...cli, trustSelectedWorkspace: true });
  assert.deepEqual(launch.args, ["--trust", "acp"]);
  assert.equal(selectedWorkspace(launch), launch);
  assert.deepEqual(cli.args, ["acp"]);
});

test(
  "Cursor draft and direct turn in a fresh directory work without trusting background reads or changing models during discovery",
  { skip: process.platform === "win32" },
  async (t) => {
    const dir = mkdtempSync(join(tmpdir(), "ade workspace "));
    const command = join(dir, "cursor-agent"),
      id = "ade-cursor-fixture";
    const fake = readFileSync(resolve("test/fake.mjs"), "utf8")
      .replace(
        'case "session/new":',
        `case "session/new":
 if(!process.argv.includes("--trust")){
 send({id,error:{code:-32600,message:"Workspace Trust Required: test",data:{workspacePath:p.cwd}}});
 break;
 }`,
      )
      .replace(
        'case "session/set_config_option":',
        `case "session/set_config_option":
 if(process.env.CATALOG_ONLY)throw Error("Unexpected change of persistent model");`,
      );
    writeFileSync(command, fake);
    chmodSync(command, 0o700);
    providers[id] = {
      name: "Cursor",
      command,
      args: ["acp"],
      trustSelectedWorkspace: true,
      env: { CATALOG_ONLY: "1" },
    };
    const catalog = createCatalog(() => {}, join(dir, "catalog.json"));
    t.after(() => {
      catalog.close();
      delete providers[id];
      rmSync(dir, { recursive: true, force: true });
    });
    const menu = await catalog.discover(id, "beta", dir, true);
    assert(menu.items.some((i) => i.id === "read-only"));
    await assert.rejects(catalog.discover(id, "beta", dir), /workspace trust/);
    delete providers[id].env;
    const events = [
      { type: "step/start" },
      {
        type: "user/message",
        data: {
          source: { kind: "user" },
          content: [{ type: "text", text: "hello" }],
        },
      },
    ];
    let response = "";
    const run = (relay) =>
      runTurn({
        agent: {
          id: "fixture",
          session: { header: { cwd: dir }, snapshotEvents: () => events },
        },
        model: "beta",
        provider: id,
        relay,
        signal: AbortSignal.timeout(5000),
        record() {},
        publish() {},
        catalog() {},
        write: (v, role) => {
          if (!role) response += v;
        },
      });
    await assert.rejects(run(true), /workspace trust/);
    await run(false);
    assert.match(response, /beta hello/);
    assert.deepEqual(providers[id].args, ["acp"]);
  },
);

test("obsolete provider selections refresh the available model list without sending a prompt", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "ade-stale-"));
  const id = "ade-stale";
  providers[id] = { name: "Example", command: resolve("test/fake.mjs") };
  const catalog = createCatalog(() => {}, join(dir, "catalog.json"));
  t.after(() => {
    catalog.close();
    delete providers[id];
    rmSync(dir, { recursive: true, force: true });
  });
  await assert.rejects(catalog.discover(id, "retired", dir), /refreshed list/);
  assert.deepEqual(
    catalog.rows[id].items.map((m) => m.id),
    ["alpha", "beta"],
  );
});
