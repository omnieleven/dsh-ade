import { test } from "node:test";
import assert from "node:assert/strict";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { discoverProviders, loadProviders, providers } from "../providers.js";
import { promptBlocks, runTurn } from "../index.js";
import { matchesDispatch, outputFor, installIM } from "../im.js";
import { inheritedFullAccess, installUsage } from "../records.js";

test("discovery only inspects adapter files and respects explicit and disabled entries", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "ade-scan-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  for (const bin of [
    "codex-acp",
    "claude-agent-acp",
    "grok",
    "gemini",
    "codebuddy",
    "copilot",
    "pi-acp",
    "opencode",
    "unknown-acp",
  ])
    writeFileSync(join(dir, bin), "never execute", { mode: 0o700 });
  const file = join(dir, "providers.json");
  const detect = () => discoverProviders([dir], {}, []);
  const found = loadProviders(file, detect);
  assert.equal(Object.keys(found).length, 8);
  assert.deepEqual(found["ade-grok"].args, [
    "--no-auto-update",
    "agent",
    "stdio",
  ]);
  const custom = {
    "ade-grok": { command: "custom", name: "My Agent" },
    "ade-codex": { enabled: false },
  };
  writeFileSync(file, JSON.stringify(custom));
  assert.deepEqual(Object.keys(loadProviders(file, detect)), ["ade-grok"]);
  writeFileSync(file, JSON.stringify({ $discover: true, ...custom }));
  const merged = loadProviders(file, detect);
  assert.equal(merged["ade-grok"].command, "custom");
  assert.equal(merged["ade-codex"], undefined);
  assert(merged["ade-claude"]);
});
test("mixed prompts preserve order and normalize image bytes without reading arbitrary text paths", async () => {
  const image = { type: "image", attachment: { mediaType: "image/png" } };
  const file = { type: "file", attachment: { name: '"notes.txt' } };
  const store = {
    readImage: async (ref) => ({ data: Uint8Array.of(1, 2, 3) }),
    fileHostPath: () => "/tmp/upload",
  };
  const signal = new AbortController().signal;
  const result = await promptBlocks(
    [image, { type: "text", text: "caption" }, file],
    store,
    { promptCapabilities: { image: true } },
    signal,
  );
  assert.deepEqual(result[0], {
    type: "image",
    mimeType: "image/png",
    data: "AQID",
  });
  assert.equal(result[1].text, "caption");
  assert.match(result[2].text, /upload/);
  await assert.rejects(
    promptBlocks([image], store, {}, signal),
    /does not accept images/,
  );
  await assert.rejects(
    promptBlocks([file], { fileHostPath: () => undefined }, {}, signal),
    /unavailable/,
  );
});
test("context projection clears samples across forks and new turns", async () => {
  const p = await installUsage({ sessionProjections: { register: (d) => d } });
  const sample = { provider: "ade-a", model: "default", used: 24, size: 100 };
  const state = p.apply(null, { type: "plugin:dsh-ade/usage", data: sample });
  assert.deepEqual(state, sample);
  assert.equal(p.apply(state, { type: "turn/start" }), null);
  assert.equal(
    p.apply(state, { type: "session/end-seed", data: { inherited: true } }),
    null,
  );
});
const provider = "ade-test";
const session = {
  composition: { agentPreset: provider, provider },
  bindings: [{ chat: "one", writable: true }],
  output: "dsh-ade",
};
test("official IM sends only the completed answer to the writable triggering chat", async () => {
  const imOutput = outputFor();
  const sent = [];
  const turn = {
    session,
    trigger: { chat: { key: "one" } },
    status: "done",
    segments: [
      { kind: "reasoning", text: "internal" },
      { kind: "tool", result: "private" },
      { kind: "text", text: "answer" },
    ],
  };
  for (const chat of ["one", "other"]) {
    const output = imOutput.begin(turn, { chat, send: (t) => sent.push(t) });
    await output.end({ ...turn, status: "cancelled" });
    await output.end(turn);
  }
  assert.deepEqual(sent, ["answer"]);
  assert(
    !matchesDispatch(
      { ...session, bindings: [...session.bindings, ...session.bindings] },
      provider,
    ),
  );
  assert(!matchesDispatch({ ...session, output: "none" }, provider));
  assert(
    !matchesDispatch(
      { ...session, bindings: [{ chat: "one", writable: false }] },
      provider,
    ),
  );
  assert(!matchesDispatch(session, "ade-other"));
});
test("0.4 IM checks the live source before delivery, before ACP and again before output", async () => {
  const chat = {
    key: "bot|room",
    source: "direct",
    bot: "bot",
    ref: { id: "room" },
  };
  const source = {
    writable: true,
    bot: "bot",
    chats: ["room"],
    dispatch: { ...session.composition, output: "dsh-ade" },
  };
  const next = () => ({ kind: "handled" });
  const current = {
    key: "im:dispatcher:direct",
    owner: "dispatcher",
    chat: chat.key,
    composition: session.composition,
    output: "dsh-ade",
  };
  let incoming,
    renderer,
    trigger = { chat },
    resolved = chat;
  const im = {
    sessions: {
      get: (id) => (id === "hosted" ? current : undefined),
      trigger: () => trigger,
    },
    outputs: {
      register: (r) => {
        renderer = r;
        return () => {};
      },
    },
    sources: { get: (id) => (id === chat.source ? source : undefined) },
    resolveChat: async (args) => {
      assert.equal(args.kind, "output");
      assert.equal(args.purpose, "output");
      return resolved;
    },
  };
  const routing = installIM({
    inject: (_, run) =>
      run({
        im,
        effect: (fn) => fn(),
        on: (key, fn) => {
          assert.equal(key, "im/message");
          incoming = fn;
        },
      }),
  });
  assert.equal(await routing.relay("local", provider), false);
  assert.equal(await routing.relay("hosted", provider), true);
  assert.equal(
    (await incoming({ source, message: trigger }, next)).kind,
    "handled",
  );
  const turn = {
    session: current,
    trigger,
    status: "done",
    segments: [
      { kind: "reasoning", text: "internal" },
      { kind: "text", text: "answer" },
    ],
  };
  const sent = [];
  const reply = () =>
    renderer
      .begin(turn, { chat: chat.key, send: (text) => sent.push(text) })
      .end(turn);
  await reply();
  for (const change of [
    { writable: false },
    { bot: "*" },
    { chats: [] },
    { chats: ["room", "group"] },
  ]) {
    const rule = { ...source, ...change };
    assert.equal(
      (await incoming({ source: rule, message: trigger }, next)).kind,
      "ignored",
    );
  }
  trigger = {
    chat: {
      ...chat,
      key: "bot|thread",
      ref: { type: "thread", id: "thread", parent: { id: "room" } },
    },
  };
  assert.equal(
    (await incoming({ source, message: trigger }, next)).kind,
    "ignored",
  );
  await assert.rejects(routing.relay("hosted", provider), /dedicated/);
  trigger = turn.trigger;
  resolved = { key: "bot|other" };
  await assert.rejects(routing.relay("hosted", provider), /dedicated/);
  await reply();
  resolved = chat;
  source.writable = false;
  await assert.rejects(routing.relay("hosted", provider), /dedicated/);
  await reply();
  assert.deepEqual(sent, ["answer"]);
});

test("official IM relay requires opt-in and cannot execute local ADE commands", async () => {
  providers[provider] = { command: resolve("test/fake.mjs"), name: "Fake" };
  const events = [
    { type: "step/start" },
    ...["runtime-context", "im"].map((kind) => ({
      type: "user/message",
      data: {
        source: { kind, form: "relay" },
        content: [
          { type: "text", text: kind === "im" ? "ade history" : "secret" },
        ],
      },
    })),
  ];
  const agent = {
    id: "im-test",
    session: { snapshotEvents: () => events, header: { cwd: process.cwd() } },
  };
  let result = "";
  const args = {
    agent,
    model: "auto",
    provider,
    record() {},
    catalog() {},
    publish() {},
    signal: AbortSignal.timeout(5000),
    write: (text, type) => {
      if (type !== "reasoning") result += text;
    },
  };
  await assert.rejects(runTurn(args), /No user input/);
  await runTurn({ ...args, relay: true });
  assert.match(result, /alpha ade history low/);
  assert.doesNotMatch(result, /secret/);
});

test("image-only replay separates adjacent answers without persisting media", async () => {
  const { replaySession, displayRows } = await import("../timeline.js");
  const rows = await replaySession(
    {
      async open() {
        for (const [role, content] of [
          ["user", "first"],
          ["agent", "one"],
          ["user", { type: "image", data: "private-media" }],
          ["agent", "two"],
        ])
          this.onUpdate({
            sessionUpdate: role + "_message_chunk",
            content:
              typeof content === "string"
                ? { type: "text", text: content }
                : content,
          });
      },
    },
    "example",
  );
  assert.deepEqual(
    rows.map((r) => r.assistant),
    ["one", "two"],
  );
  assert.match(displayRows(rows), /\[Image\]/);
  assert.doesNotMatch(JSON.stringify(rows), /private-media/);
});

test("registry discovery preserves native commands and omits duplicate and deprecated routes", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "ade-registry-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  for (const bin of [
    "qwen",
    "goose",
    "auggie",
    "kimi",
    "opencode",
    "cursor-agent",
    "npx",
    "uvx",
    "claude",
    "codex",
  ])
    writeFileSync(join(dir, bin), "never execute", { mode: 0o700 });
  const found = discoverProviders([dir], {}, []);
  assert.deepEqual(Object.keys(found).sort(), [
    "ade-auggie",
    "ade-goose",
    "ade-kimi-code",
    "ade-opencode",
    "ade-qwen-code",
  ]);
  assert.equal(found["ade-auggie"].env.AUGMENT_DISABLE_AUTO_UPDATE, "1");
  assert.deepEqual(found["ade-goose"].args, ["acp"]);
  assert.equal(found["ade-qwen-code"].command, join(dir, "qwen"));
});

test("only adapt the initial Full access no-prompt policy, including on resumed sessions", () => {
  const preset = (preset) => ({ type: "permission/preset", data: { preset } });
  const policy = (policy) => ({ type: "approval/policy", data: { policy } });
  const start = { type: "turn/start" };
  const full = [preset("danger-full-access"), policy("never"), start];
  assert(inheritedFullAccess(full));
  assert(
    inheritedFullAccess([
      ...full,
      { type: "turn/end" },
      { type: "session/end-seed" },
      start,
    ]),
  );
  assert(!inheritedFullAccess([preset("auto"), policy("never"), start]));
  assert(!inheritedFullAccess([preset("read-only"), policy("never"), start]));
  assert(!inheritedFullAccess([policy("never"), start]));
  assert(!inheritedFullAccess([...full, policy("ask")]));
  assert(!inheritedFullAccess([...full, policy("ask"), policy("never")]));
  assert(!inheritedFullAccess([...full, preset("auto")]));
});
