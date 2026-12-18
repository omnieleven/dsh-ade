import { test } from "node:test";
import assert from "node:assert/strict";
import { checkpointFor, unseen, installRefresh } from "../refresh.js";
import { position } from "../timeline.js";
import { PeerPool, providers } from "../acp.js";
import { resolve } from "node:path";
const row = { user: "Hello", assistant: "Hi there" };
const binding = {
  provider: "ade-codex",
  owner: "owner",
  id: "live",
  cwd: process.cwd(),
};
test("automatic replay excludes old, incomplete and ambiguous content", () => {
  const next = { user: "next", assistant: "done" };
  assert.deepEqual(unseen([row, next, { user: "waiting" }], position(row)), [
    next,
  ]);
  assert.deepEqual(unseen([row, row, next], position(row)), []);
  assert.deepEqual(unseen([next], position(row)), []);
});
test("old bindings can match the last completed text exchange", () => {
  const events = [
    { type: "turn/start" },
    {
      type: "user/message",
      data: {
        source: { kind: "user" },
        content: [{ type: "text", text: row.user }],
      },
    },
    {
      type: "assistant/message",
      data: {
        message: {
          source: { provider: binding.provider },
          content: [{ type: "text", text: row.assistant }],
        },
      },
    },
    { type: "turn/end", data: { reason: { kind: "completed" } } },
  ];
  assert.deepEqual(checkpointFor(events, binding), position(row));
  assert.equal(
    checkpointFor(events, { ...binding, provider: "ade-claude" }),
    undefined,
  );
});
test("busy agents skip refresh and foreground prompts preempt background reads", async (t) => {
  providers[binding.provider] = { command: resolve("test/fake.mjs") };
  const events = [
    { type: "plugin:dsh-ade/bound", data: binding },
    { type: "plugin:dsh-ade/position", data: { ...binding, ...position(row) } },
  ];
  const agent = {
    status: "busy",
    id: binding.owner,
    model: { current: () => binding },
    session: { header: { cwd: binding.cwd }, snapshotEvents: () => events },
  };
  let handler;
  const pool = new PeerPool();
  const stop = await installRefresh(
    {
      commands: { register: (def) => (handler = def.handler) },
      sessionProjections: { register: () => {} },
      agents: { get: () => agent },
      effect: (fn) => t.after(fn()),
    },
    {
      pool,
      active: new Set(),
      delegated: new Set(),
      isAde: () => true,
      record: assert.fail,
    },
  );
  const run = () => handler({ agent, signal: AbortSignal.timeout(3000) });
  assert.deepEqual(await run(), { kind: "success" });
  agent.status = "idle";
  const task = run();
  await stop(JSON.stringify([binding.provider, binding.id]));
  assert.deepEqual(await task, { kind: "success" });
  assert.equal(pool.peers.size, 0);
});

test("linked history ignores the synthetic load turn and rehydrates only verified ranges", async () => {
  const { replayRanges } = await import("../refresh.js");
  const linked = { ...binding, linked: true };
  const events = [
    { type: "turn/start" },
    {
      type: "user/message",
      data: {
        source: { kind: "user" },
        content: [{ type: "text", text: "ade load live" }],
      },
    },
    {
      type: "assistant/message",
      data: {
        message: {
          source: { provider: binding.provider },
          content: [{ type: "text", text: "Resumed" }],
        },
      },
    },
    { type: "turn/end", data: { reason: { kind: "completed" } } },
  ];
  assert.equal(checkpointFor(events, linked), undefined);
  const next = { user: "new message", assistant: "external reply" };
  const later = { user: "after fork", assistant: "not inherited" };
  const mark = (commandId, turn, after) => ({
    type: "plugin:dsh-ade/position",
    data: { ...linked, range: true, commandId, ...position(turn), after },
  });
  events.push(mark("first", row), mark("second", next, position(row)));
  const restored = replayRanges(events, linked, [row, next, later]);
  assert.deepEqual(restored.first, [row]);
  assert.deepEqual(restored.second, [next]);
  assert.deepEqual(
    Object.keys(replayRanges(events, linked, [next, later])),
    [],
  );
  assert.deepEqual(
    Object.keys(
      replayRanges(events, { ...linked, owner: "other" }, [row, next]),
    ),
    [],
  );
  assert.doesNotMatch(JSON.stringify(events), /external reply|new message/);
});
