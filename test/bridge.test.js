import { test } from "node:test";
import assert from "node:assert/strict";
import { modeMenu, transcript } from "../bridge.js";
import { nativeMenu } from "../records.js";
test("legacy reasoning modes do not appear as permissions", () =>
  assert.equal(
    nativeMenu(
      modeMenu({
        modes: { currentModeId: "high", availableModes: [{ id: "high" }] },
      }),
    ),
    null,
  ));
test("commentary, thoughts, tools and answer are separate even without phase metadata", () => {
  const blocks = { reasoning: "", text: "" };
  const t = transcript((text, type = "text") => (blocks[type] += text));
  const chunk = (text, sessionUpdate = "agent_message_chunk") =>
    t.update({ sessionUpdate, content: { type: "text", text } });
  chunk("planning", "agent_thought_chunk");
  chunk("checking");
  t.update({ sessionUpdate: "tool_call", toolCallId: "a", title: "Read" });
  t.update({
    sessionUpdate: "tool_call_update",
    toolCallId: "a",
    status: "completed",
  });
  chunk("all");
  chunk(" done");
  t.end();
  assert.match(blocks.reasoning, /planning.*checking.*Read.*completed/s);
  assert.equal(blocks.text, "all done");
});

test("forked conversations do not reuse a parent's mode override", async () => {
  const { selectedMode } = await import("../records.js");
  const provider = "ade-test";
  const session = {
    snapshotEvents: () => [
      {
        type: "plugin:dsh-ade/choice",
        data: { provider, owner: "a", value: "fullAccess" },
      },
    ],
  };
  assert.equal(selectedMode({ id: "a", session }, provider), "fullAccess");
  assert.equal(selectedMode({ id: "b", session }, provider), undefined);
});

test("a locked Codex thread never falls back to creating a replacement", async () => {
  const { Peer } = await import("../acp.js");
  const fake = {
    cap: { loadSession: true },
    rpc: {
      loadSession: async () => {
        throw { data: { reason: "thread_active_writer" } };
      },
      newSession: assert.fail,
    },
  };
  await assert.rejects(
    Peer.prototype.open.call(fake, "existing"),
    /another client/,
  );
});

test("tool previews require opt-in and context usage stays in progress", () => {
  for (const enabled of [false, true]) {
    let process = "",
      answer = "";
    const stream = transcript((t, k) => {
      if (k === "reasoning") process += t;
      else answer += t;
    }, enabled);
    stream.update({
      sessionUpdate: "tool_call_update",
      toolCallId: "tool",
      status: "completed",
      content: [
        { type: "diff", path: "sample", oldText: "abc", newText: "edited" },
      ],
    });
    stream.update({ sessionUpdate: "usage_update", used: 17, size: 100 });
    stream.update({
      sessionUpdate: "agent_message_chunk",
      content: { type: "text", text: "done" },
    });
    stream.end();
    assert.equal(process.includes("edited"), enabled);
    assert.match(process, /17 \/ 100/);
    assert.equal(answer, "done");
  }
});

test("interleaved ACP progress updates retain titles and only opt-in excerpts", () => {
  for (const details of [false, true]) {
    let log = "",
      answer = "";
    const stream = transcript((s, type) => {
      if (type === "reasoning") log += s;
      else answer += s;
    }, details);
    const tool = (toolCallId, status, title, output) =>
      stream.update({
        sessionUpdate: title ? "tool_call" : "tool_call_update",
        toolCallId,
        title,
        status,
        rawInput: { data: "private args" },
        content: output
          ? [{ type: "content", content: { type: "text", text: output } }]
          : [],
      });
    tool("key-a", "pending", "Read");
    tool("key-b", "in_progress", "Edit");
    tool("key-b", "in_progress");
    tool("key-a", "completed", undefined, "sample");
    tool("key-a", "completed", undefined, "sample");
    tool("key-b", "failed");
    stream.update({
      sessionUpdate: "agent_message_chunk",
      content: { type: "text", text: "done" },
    });
    stream.end();
    assert.equal(answer, "done");
    assert.doesNotMatch(log, /private args|key-a|key-b/);
    assert.equal(log.match(/in_progress/g)?.length, 1);
    assert.match(log, /Read. completed · ACP #1/);
    assert.match(log, /Edit. failed · ACP #2/);
    assert.equal(log.split("sample").length, details ? 2 : 1);
  }
});
