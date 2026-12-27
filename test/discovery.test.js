import { test } from "node:test";
import assert from "node:assert/strict";
import { homedir } from "node:os";
import { candidate, enumerate } from "../discovery.js";
const row = { sessionId: "thread", cwd: homedir(), title: "Existing thread" };
test("discovery skips unusable metadata and extracts only link fields", () => {
  for (const changes of [
    { title: "" },
    { title: "Untitled" },
    { cwd: "relative" },
    { archived: true },
    { parentSessionId: "p" },
    { sessionId: "" },
  ])
    assert.equal(candidate({ ...row, ...changes }), undefined);
  assert.deepEqual(
    candidate({ ...row, title: '{"title":"Meeting"}', messages: ["private"] }),
    { id: "thread", cwd: homedir(), title: "Meeting", updatedAt: 0 },
  );
});
test("discovery preserves descriptive titles regardless of their first word", () => {
  for (const title of [
    "Fixture design",
    "Probe calibration",
    "Reply with citations",
  ])
    assert.equal(candidate({ ...row, title }).title, title);
});
test("global discovery follows cursors, deduplicates and never opens a conversation", async () => {
  const calls = [];
  const peer = {
    cap: { loadSession: true, sessionCapabilities: { list: {} } },
    rpc: {
      listSessions: async (req) => {
        calls.push(req);
        return { sessions: [row], nextCursor: "page" };
      },
    },
  };
  assert.deepEqual(await enumerate(peer), [candidate(row)]);
  assert.deepEqual(calls, [{ cursor: undefined }, { cursor: "page" }]);
  peer.cap.loadSession = false;
  assert.deepEqual(await enumerate(peer), []);
});

import { discoveryQueue, sessionStore } from "../discovery.js";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as wait } from "node:timers/promises";

test("session roots respect overrides and custom adapters", () => {
  const root = homedir();
  assert.equal(
    sessionStore("ade-claude", { env: { CLAUDE_CONFIG_DIR: root } }),
    join(root, "projects"),
  );
  assert.equal(
    sessionStore("ade-codex", { sessionDirectory: false }),
    undefined,
  );
  assert.equal(sessionStore("ade-custom", { sessionDirectory: root }), root);
  assert.equal(sessionStore("ade-custom", {}), undefined);
});

test("file changes wake just the affected adapter, coalesce, and stop on disposal", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "ade-watch-"));
  const folder = join(dir, "nested");
  mkdirSync(folder);
  const calls = [],
    warnings = [];
  const q = discoveryQueue(
    async (batch) => calls.push(batch),
    (msg) => warnings.push(msg),
    { settle: 70, cooldown: 350 },
  );
  t.after(() => {
    q.stop();
    rmSync(dir, { recursive: true, force: true });
  });
  q.add("local", dir, 30000);
  q.add("other", undefined, 30000);
  writeFileSync(join(folder, "store.db-shm"), "");
  await wait(200);
  assert.deepEqual(calls, []);
  for (let i = 0; i < 8; i++)
    writeFileSync(join(folder, "history.jsonl"), String(i));
  for (let i = 0; i < 60 && !calls.length; i++) await wait(50);
  assert.deepEqual(warnings, []);
  assert.deepEqual(calls, [["local"]]);
  q.stop();
  writeFileSync(join(folder, "meta.json"), "{}");
  await wait(450);
  assert.equal(calls.length, 1);
});

test("unsupported watches retry and remain serialized", async (t) => {
  const calls = [];
  let active = 0,
    max = 0;
  const q = discoveryQueue(
    async (batch) => {
      calls.push(batch);
      max = Math.max(max, ++active);
      await wait(60);
      active--;
    },
    () => {},
    { cooldown: 5, fallback: 80 },
  );
  t.after(() => q.stop());
  q.add("absent", join(tmpdir(), "missing-ade-" + process.pid), 5);
  q.add("unknown", undefined, 15);
  await wait(350);
  assert.equal(max, 1);
  for (const id of ["absent", "unknown"])
    assert.ok(calls.flat().filter((v) => v === id).length >= 2);
});

import { linkedTitle, refreshTitle } from "../discovery.js";
import { bindingType } from "../records.js";
function discovered({ legacy = false } = {}) {
  const provider = "ade-codex",
    owner = "session-a",
    cwd = homedir();
  const events = [];
  const append = (type, data) =>
    events.push({ type, data, seq: events.length + 1 });
  const rename = (_, title) => {
    append("session/title", { title, source: { kind: "user" } });
    return { eventSeq: events.at(-1).seq };
  };
  append("turn/start", { turn: 1 });
  append(bindingType, { provider, owner, id: "native-id", cwd, linked: true });
  if (!legacy) rename(null, "Original");
  append("turn/end", { turn: 1 });
  if (legacy) rename(null, "Original");
  const session = {
    id: owner,
    header: { cwd, agentPreset: provider },
    snapshotEvents: () => events,
  };
  let loads = 0,
    writes = 0;
  const ctx = {
    sessions: { get: () => undefined, flush: assert.fail },
    sessionTitle: { rename },
    workspaceRegistry: { archivedSessionIds: [] },
    sessionController: {
      resolveAgent: async () => {
        loads++;
        return { agent: { session } };
      },
    },
    get: (key) =>
      key === "sessionProjectionCache"
        ? {
            write: async (s) => {
              assert.equal(s, session);
              writes++;
            },
          }
        : undefined,
  };
  const read = () => linkedTitle(owner, events);
  return {
    events,
    ctx,
    read,
    session,
    append,
    userTitle: (title) => rename(null, title),
    stats: () => [loads, writes],
    sync: (title, link = read()) =>
      refreshTitle(
        ctx,
        (_, type, data) => append(type, data),
        link,
        title,
        () => true,
      ),
  };
}
test("discovered titles follow repeated renames, including the older post-turn link format", async () => {
  for (const legacy of [false, true]) {
    const f = discovered({ legacy });
    await f.sync("Original");
    assert.deepEqual(f.stats(), [0, 0]);
    await f.sync("Design review");
    assert.equal(f.read().title, "Design review");
    await f.sync("Design review");
    assert.deepEqual(f.stats(), [1, 1]);
    await f.sync("Design review II");
    assert.equal(f.read().title, "Design review II");
    assert.deepEqual(f.stats(), [2, 2]);
    assert.equal(f.events.filter((e) => e.type === "turn/start").length, 1);
    const cached = f.read();
    f.userTitle("My title");
    assert.equal(f.read(), undefined);
    await f.sync("Ignore this", cached);
    assert.equal(f.events.at(-1).data.title, "My title");
    assert.deepEqual(f.stats(), [3, 2]);
  }
});
test("local edits win while opening a cold session, and archives and wrong workspaces stay untouched", async () => {
  const f = discovered(),
    before = f.read();
  const running = f.sync("External title");
  f.userTitle("Local preference");
  await running;
  assert.equal(f.events.at(-1).data.title, "Local preference");
  assert.equal(f.read(), undefined);
  const archived = discovered();
  archived.ctx.workspaceRegistry.archivedSessionIds.push(before.owner);
  await archived.sync("New title");
  assert.deepEqual(archived.stats(), [0, 0]);
  const moved = discovered();
  moved.session.header.cwd = join(homedir(), "changed");
  await moved.sync("New title");
  assert.deepEqual(moved.stats(), [1, 0]);
  const local = discovered();
  local.events[1].data.linked = false;
  assert.equal(local.read(), undefined);
  assert.equal(linkedTitle("other", f.events), undefined);
});
