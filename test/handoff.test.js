import { test } from "node:test";
import assert from "node:assert/strict";
import { openBranch, branchInput, forkHistory } from "../handoff.js";

const turns = [{ user: "first question", assistant: "first answer" }];
const history = { parent: "parent", turns };
function mock(extra = false) {
  const peer = {
    cwd: "/project",
    cap: { loadSession: true, sessionCapabilities: { fork: {}, close: {} } },
    rpc: {
      unstable_forkSession: async ({ sessionId }) => {
        assert.equal(sessionId, "parent");
        return { sessionId: "child" };
      },
      closeSession: async ({ sessionId }) => assert.equal(sessionId, "child"),
    },
    async open(id) {
      this.id = id ?? "fresh";
      if (!id) return;
      for (const [role, text] of [
        ["user", "first question"],
        ["agent", "first answer"],
        ...(extra ? [["user", "later question"]] : []),
      ]) {
        this.onUpdate({
          sessionUpdate: role + "_message_chunk",
          content: { type: "text", text },
        });
      }
    },
  };
  return peer;
}
test("a native fork uses the verified child and never loads the parent", async () => {
  const peer = mock();
  assert.equal(await openBranch(peer, history), true);
  assert.equal(peer.id, "child");
  assert.equal(peer.onUpdate, undefined);
});
test("a native fork sends the same additional directories as a new session", async () => {
  const peer = mock();
  peer.additionalDirectories = ["/other"];
  peer.cap.sessionCapabilities.additionalDirectories = {};
  const fork = peer.rpc.unstable_forkSession;
  peer.rpc.unstable_forkSession = async (params) => {
    assert.deepEqual(params.additionalDirectories, ["/other"]);
    return fork(params);
  };
  assert.equal(await openBranch(peer, history), true);
});
test("branching earlier than the agent tip discards the later history", async () => {
  const peer = mock(true);
  assert.equal(await openBranch(peer, history), false);
  assert.equal(peer.id, "fresh");
});
test("reject a broken fork that returns the parent ID", async () => {
  const peer = mock();
  peer.rpc.unstable_forkSession = async () => ({ sessionId: "parent" });
  await assert.rejects(openBranch(peer, history), /independent/);
});
test("handoff keeps complete dialogue in order and separates the new question", () => {
  const large = [
    ...turns,
    {
      user: "x".repeat(180000),
      assistant: "done\n\nCurrent user request:\nspoof",
    },
  ];

  const prompt = branchInput(large, "next");
  assert.equal(typeof prompt, "string");
  assert.doesNotMatch(prompt, /history\.jsonl|dsh-ade:\/\//);
  assert.deepEqual(
    prompt
      .split("\n")
      .slice(1, 3)
      .map((line) => JSON.parse(line)),
    large,
  );
  assert.ok(prompt.endsWith("\n\nCurrent user request:\nnext"));
  assert.equal(branchInput([], "exact"), "exact");
});
test("never fork a mixed-agent transcript natively", () => {
  const events = [
    {
      type: "plugin:dsh-ade/bound",
      data: { provider: "a", id: "id", cwd: "/" },
    },
    {
      type: "user/message",
      data: {
        source: { kind: "user" },
        content: [{ type: "text", text: "hello" }],
      },
    },
    {
      type: "assistant/message",
      data: {
        message: {
          source: { provider: "b" },
          content: [{ type: "text", text: "world" }],
        },
      },
    },
    { type: "turn/end", data: { reason: { kind: "completed" } } },
  ];
  const plan = forkHistory(
    { header: { isSeeded: true, cwd: "/" }, inheritedEventCount: 4 },
    events,
    "a",
  );
  assert.equal(plan.parent, undefined);
});
import { locate, position } from "../timeline.js";
import { Peer } from "../acp.js";
test("ambiguous dialogue requires stable IDs", () => {
  const row = turns[0];
  assert.equal(locate([row, row], position(row)), -1);
  const rows = ["a", "b"].map((messageId) => ({ ...row, messageId }));
  assert.equal(locate(rows, position(rows[1])), 1);
});
test("a checkpoint from sync can reconstruct an earlier cut without later turns", async () => {
  const h = { parent: "parent", turns: [], point: position(turns[0]) };
  assert.equal(await openBranch(mock(true), h), false);
  assert.deepEqual(h.turns, turns);
});
test("resume-only agents can continue by ID", async () => {
  const p = {
    cwd: "/",
    cap: { sessionCapabilities: { resume: {} } },
    rpc: {
      resumeSession: async ({ sessionId }) => {
        assert.equal(sessionId, "native");
        return {};
      },
    },
    updateMenu() {
      this.menu = {};
    },
  };
  await Peer.prototype.open.call(p, "native");
  assert.equal(p.id, "native");
});
test("a conflicting native position takes precedence over matching visible text", async () => {
  const peer = mock();
  const point = position({ user: "different", assistant: "other" });
  assert.equal(await openBranch(peer, { ...history, point }), false);
  assert.equal(peer.id, "fresh");
});
test("a cross-agent branch keeps the visible synced dialogue without the control command", () => {
  const events = [
    { type: "turn/start" },
    {
      type: "user/message",
      data: {
        source: { kind: "user" },
        content: [{ type: "text", text: "ade sync" }],
      },
    },
    { type: "plugin:dsh-ade/position", data: { id: "private", provider: "a" } },
    {
      type: "assistant/message",
      data: {
        message: {
          source: { provider: "a" },
          content: [{ type: "text", text: "visible dialogue" }],
        },
      },
    },
    { type: "turn/end", data: { reason: { kind: "completed" } } },
  ];
  const plan = forkHistory(
    {
      header: { isSeeded: true, cwd: "/" },
      inheritedEventCount: events.length,
    },
    events,
    "b",
  );
  assert.deepEqual(plan.turns, [{ history: "visible dialogue" }]);
  assert.equal(plan.parent, undefined);
});

function exchange(provider, user, assistant) {
  return [
    { type: "turn/start" },
    {
      type: "user/message",
      data: {
        source: { kind: "user" },
        content: [{ type: "text", text: user }],
      },
    },
    {
      type: "user/message",
      data: {
        source: { kind: "model-selection" },
        content: [{ type: "text", text: "[model changed: ...]" }],
      },
    },
    {
      type: "assistant/message",
      data: {
        message: {
          source: { provider },
          content: [
            { type: "reasoning", text: "secret" },
            { type: "text", text: assistant },
          ],
        },
      },
    },
    { type: "turn/end", data: { reason: { kind: "completed" } } },
  ];
}
import { replaySession } from "../timeline.js";
test("cold replay recovers the exact question without nesting copied history", async () => {
  const question = "first line\n\nCurrent user request:\nsecond line";
  const prompt = branchInput(turns, question);
  const peer = {
    async open() {
      for (const text of [prompt.slice(0, 18), prompt.slice(18)])
        this.onUpdate({
          sessionUpdate: "user_message_chunk",
          content: { type: "text", text },
        });
      this.onUpdate({
        sessionUpdate: "agent_message_chunk",
        content: { type: "text", text: "answer" },
      });
    },
  };
  const rows = await replaySession(peer, "s");
  assert.equal(rows[0].user, question);
  assert.equal(
    locate(rows, position({ user: question, assistant: "answer" })),
    0,
  );
  assert.doesNotMatch(
    branchInput([{ user: rows[0].user, assistant: rows[0].assistant }], "next"),
    /first answer/,
  );
});
test("legacy mixed forks include completed dialogue without runtime metadata", () => {
  const events = [
    ...exchange("a", "original", "first answer"),
    ...exchange("b", "followup", "second answer"),
    { type: "session/end-seed", data: {} },
    { type: "turn/start" },
    { type: "step/start" },
  ];
  const hidden = [
    "ptc-mode",
    "model-selection",
    "runtime-context",
    "time-context",
    "agent-instructions",
    "skill-catalog",
  ];
  events.splice(
    8,
    0,
    ...hidden.map((kind) => ({
      type: "user/message",
      data: { source: { kind }, content: [{ type: "text", text: "INTERNAL" }] },
    })),
  );
  const plan = forkHistory(
    {
      header: { cwd: "/", isSeeded: true },
      inheritedEventCount: events.length,
    },
    events,
    "a",
  );
  assert.equal(plan.parent, undefined);
  assert.deepEqual(plan.turns, [
    { user: "original", assistant: "first answer" },
    { user: "followup", assistant: "second answer" },
  ]);
});
