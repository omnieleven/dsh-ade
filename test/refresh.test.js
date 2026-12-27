import { test } from "node:test";
import assert from "node:assert/strict";
import {
  checkpointFor,
  unseen,
  installRefresh,
  completed,
  replayRanges,
} from "../refresh.js";
import { position, replaySession } from "../timeline.js";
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
test("linked activity is a view-only summary and leaves answer positions unchanged", async () => {
  const peer = {
    async open() {
      const send = (sessionUpdate, text, messageId) =>
        this.onUpdate({
          sessionUpdate,
          messageId,
          content: { type: "text", text },
        });
      send("user_message_chunk", "Hello");
      send("agent_thought_chunk", "Inspect the package.\n\n");
      send("agent_message_chunk", "Checking now", "progress");
      this.onUpdate({
        sessionUpdate: "tool_call",
        toolCallId: "private-id",
        status: "pending",
        title: "Read manifest",
        rawInput: { key: "private-argument" },
      });
      this.onUpdate({
        sessionUpdate: "tool_call_update",
        toolCallId: "private-id",
        status: "completed",
        content: [
          {
            type: "content",
            content: { type: "text", text: "private-result" },
          },
        ],
      });
      send("agent_message_chunk", "Hi there", "final");
      send("user_message_chunk", "Follow up");
      send("agent_message_chunk", "Done");
    },
  };
  const normal = await replaySession(peer, "linked");
  const shown = await replaySession(peer, "linked", { presentation: true });
  assert.deepEqual(shown.map(position), normal.map(position));
  assert.equal(shown[0].assistant, "Hi there");
  assert.match(
    shown[0].reasoning,
    /Inspect the package.*Checking now.*Read manifest.*completed/s,
  );
  assert.equal(shown[1].reasoning, undefined);
  assert.doesNotMatch(JSON.stringify(shown), /private-/);
  assert.doesNotMatch(
    JSON.stringify(normal),
    /Inspect the package|Checking now|Read manifest/,
  );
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

test("history is visible before slow ACP close and briefly survives disposal without writing text", async (t) => {
  const original = providers[binding.provider];
  providers[binding.provider] = {
    command: resolve("test/fake.mjs"),
    env: { ADE_TEST_SLOW_CLOSE: "1" },
  };
  t.after(() => {
    providers[binding.provider] = original;
  });
  const events = [
    { type: "plugin:dsh-ade/bound", data: { ...binding, linked: true } },
  ];
  const agent = {
    status: "idle",
    id: binding.owner,
    model: { current: () => binding },
    session: { header: { cwd: binding.cwd }, snapshotEvents: () => events },
  };
  let handler,
    projection,
    dispose,
    stopSessions,
    enabled = true;
  const stop = await installRefresh(
    {
      commands: { register: (def) => (handler = def.handler) },
      sessionProjections: { register: (def) => (projection = def) },
      agents: { get: () => agent },
      on: (name, fn) => {
        if (name === "agent/disposed") dispose = fn;
        if (name === "workspace/session-stop") stopSessions = fn;
      },
      effect: (fn) => t.after(fn()),
    },
    {
      pool: new PeerPool(),
      active: new Set(),
      delegated: new Set(),
      isAde: () => enabled,
      record: (_, type, data) => events.push({ type, data }),
    },
  );
  const view = () =>
    projection.wire.view(
      events.reduce(projection.apply, projection.init({ id: agent.id })),
    );
  const commandId = "first";
  const start = performance.now();
  await handler({ agent, commandId, signal: AbortSignal.timeout(4000) });
  assert(performance.now() - start < 1400, "session/close blocked the view");
  assert.equal(view().history.first[0].assistant, "Hi there");
  dispose({ agent });
  assert.equal(view().history.first[0].assistant, "Hi there");
  assert.doesNotMatch(JSON.stringify(events), /Hi there/);
  enabled = false;
  assert.equal(view().history, undefined);
  enabled = true;
  await stopSessions({ sessionId: "other" });
  assert.equal(view().history.first[0].assistant, "Hi there");
  await stopSessions({ sessionIds: ["parent", agent.id] });
  assert.equal(view().history, undefined);
  await stop(JSON.stringify([binding.provider, binding.id]));
});

test("linked history ignores the synthetic load turn and rehydrates only verified ranges", async () => {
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

test("native context and cancelled requests do not hide later replies", () => {
  const gap = { user: "context", assistant: "" };
  const end = { user: "second", assistant: "reply" };
  const rows = [gap, row, gap, end, { user: "in progress" }];
  assert.deepEqual(completed(rows), [row, end]);
  assert.deepEqual(unseen(rows, position(row)), [end]);
  const data = { ...binding, range: true, commandId: "page", ...position(end) };
  assert.deepEqual(
    replayRanges([{ type: "plugin:dsh-ade/position", data }], binding, rows)
      .page,
    [row, end],
  );
});
