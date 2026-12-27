import { test } from "node:test";
import assert from "node:assert/strict";
import { resolve } from "node:path";
import {
  modelMenu,
  permission,
  PeerPool,
  providers,
  withPeer,
} from "../acp.js";
import { delegation } from "../delegate.js";
import { input, runTurn } from "../index.js";

const user = (text, kind = "user") => ({
  type: "user/message",
  data: { source: { kind }, content: [{ type: "text", text }] },
});
const start = { type: "step/start" };
test("only this step’s human text reaches the external agent", () => {
  assert.equal(
    input([
      user("old"),
      start,
      user("one"),
      user("secret", "runtime-context"),
      user("two"),
    ]),
    "one\ntwo",
  );
  assert.throws(() => input([start, user("old"), { type: "step/end" }]));
  assert.throws(() => input([start, user("attachment", "system")]));
});
test("model discovery supports groups and legacy models", () => {
  const m = modelMenu({
    configOptions: [
      {
        id: "m",
        category: "model",
        type: "select",
        currentValue: "A",
        options: [{ options: [{ value: "A", name: "Agent" }] }],
      },
    ],
  });
  assert.equal(m.items[0].id, "A");
  assert.equal(
    modelMenu({
      models: { availableModels: [{ modelId: "old", name: "Old" }] },
    }).items[0].id,
    "old",
  );
});
test("no permission grants that last beyond one call", async () => {
  const choices = {
    options: [
      { kind: "allow_always", optionId: "forever" },
      { kind: "reject_once", optionId: "no" },
    ],
  };
  assert.equal((await permission(choices, () => true)).outcome.optionId, "no");
  choices.options.push({ kind: "allow_once", optionId: "yes" });
  assert.equal((await permission(choices, () => true)).outcome.optionId, "yes");
  assert.equal((await permission(choices, () => false)).outcome.optionId, "no");
  assert.equal(
    (await permission({ options: [] }, () => true)).outcome.outcome,
    "cancelled",
  );
});
const fake = { command: resolve("test/fake.mjs") };
providers["ade-codex"] = fake;
providers["ade-claude"] = fake;
function setup(t) {
  const events = [],
    pool = new PeerPool();
  t.after(() => pool.close());
  const agent = {
    id: "here",
    session: {
      snapshotEvents: () => events,
      header: { cwd: process.cwd() },
      append: (type, data) => events.push({ type, data }),
    },
  };
  async function run(
    text,
    model = "auto",
    provider = "ade-codex",
    reasoningEffort,
  ) {
    events.push(start, user(text));
    let output = "";
    await runTurn({
      agent,
      provider,
      reasoningEffort,
      pool,
      signal: AbortSignal.timeout(3000),
      model,
      record: (s, t, d) => s.append(t, d),
      publish: () => {},
      write: (t, type) => {
        if (type !== "reasoning") output += t;
      },
      catalog: () => {},
      approve: async () => false,
    });
    return output;
  }
  return { run, events, pool, agent };
}
test("discovery is unbound, import and cold resume preserve the same id", async (t) => {
  const { run, events, pool } = setup(t);
  assert.match(await run("ade models"), /Alpha/);
  assert.match(await run("ade history"), /past/);
  assert.equal(
    events.find((e) => e.type === "plugin:dsh-ade/bound"),
    undefined,
  );
  await assert.rejects(run("ade load outside"), /not found/);
  await run("ade load past");
  assert.match(await run("test", "beta"), /past beta test/);
  assert.match(await run("ask"), /decision no/);
  pool.close();
  assert.match(await run("again"), /past alpha again/);
  await assert.rejects(run("ade load past"), /new session/);
});
test("forked sessions cannot impersonate a binding", async (t) => {
  const { run, agent, pool } = setup(t);
  await run("first");
  agent.id = "fork";
  pool.close();
  await run("second");
  assert.equal(
    agent.session
      .snapshotEvents()
      .filter((e) => e.type === "plugin:dsh-ade/bound").length,
    2,
  );
});
test("unknown model does not silently downgrade", async (t) => {
  const { run, events } = setup(t);
  await assert.rejects(run("hi", "bogus"), /unavailable/);
  assert(!events.some((e) => e.type === "plugin:dsh-ade/bound"));
});
test("adapter launch failure is surfaced", async () => {
  await assert.rejects(
    withPeer(
      { command: "/missing/ade-test-bin" },
      process.cwd(),
      AbortSignal.timeout(1800),
      () => {},
    ),
    /ENOENT|connection closed/,
  );
});
test("delegation is scoped to saved parent links and requires approval", async (t) => {
  const { agent } = setup(t);
  const tool = delegation(
    {
      agentPresets: { composedPreset: () => "standard" },
      approval: { request: async () => "rejected" },
    },
    (s, t, d) => s.append(t, d),
  );
  const exec = { agent, signal: new AbortController().signal };
  await assert.rejects(
    tool.execute({ action: "read", sessionId: "unknown" }, exec),
    /unlinked/,
  );
  await assert.rejects(
    tool.execute(
      { action: "start", provider: "ade-codex", prompt: "example" },
      exec,
    ),
    /not approved/,
  );
});
test("workspace changes while approving a delegation require a new decision", async (t) => {
  const { agent } = setup(t);
  const folders = [agent.session.header.cwd, "/extra"];
  const registry = {
    resolveBySession: () => ({ id: "project", defaultEnvironmentId: "env" }),
    environments: {
      mainDirectory: () => folders[0],
      get: () => ({
        resources: folders.map((path) => ({ kind: "dir", path })),
      }),
    },
  };
  const tool = delegation(
    {
      agentPresets: { composedPreset: () => "standard" },
      get: () => registry,
      sessionController: { create: assert.fail },
      approval: {
        request: async ({ reason }) => {
          assert.match(reason, /extra/);
          folders.push("/changed");
          return "allowed-once";
        },
      },
    },
    assert.fail,
  );
  await assert.rejects(
    tool.execute(
      { action: "start", provider: "ade-codex", prompt: "test" },
      { agent, signal: AbortSignal.timeout(1000) },
    ),
    /changed during approval/,
  );
});
test("delegated prompts use the child's own environment after a move and recheck new tasks", async (t) => {
  const { agent } = setup(t);
  const cwd = agent.session.header.cwd;
  const target = {
    model: { current: () => ({ provider: "ade-codex" }) },
    session: {
      header: { cwd },
      snapshotEvents: () => [
        { type: "environment/change", data: { id: "original" } },
      ],
    },
    status: "idle",
    followup: (m) => sent.push(m.content[0].text),
  };
  const registry = {
    resolveBySession: () => ({
      id: "project",
      defaultEnvironmentId: "new-default",
    }),
    environments: {
      mainDirectory: () => cwd,
      get: (id) => ({ resources: [{ kind: "dir", path: "/" + id }] }),
    },
  };
  const sent = [],
    reasons = [];
  const tool = delegation(
    {
      agentPresets: { composedPreset: () => "standard" },
      get: () => registry,
      sandboxPolicy: { resolve: () => ({ mode: "workspace-write" }) },
      sessionController: {
        create: async () => ({ sessionId: "linked" }),
        resolveAgent: async () => ({ agent: target }),
      },
      approval: {
        request: async ({ reason }) => {
          reasons.push(reason);
          return "allowed-once";
        },
      },
    },
    (s, type, data) => s.append(type, data),
  );
  const exec = { agent, signal: AbortSignal.timeout(1000) };
  await assert.rejects(
    tool.execute(
      { action: "start", provider: "ade-codex", prompt: "first" },
      exec,
    ),
    /changed during creation/,
  );
  assert.match(reasons[0], /new-default/);
  assert.deepEqual(sent, []);
  await tool.execute(
    { action: "send", sessionId: "linked", prompt: "next" },
    exec,
  );
  assert.match(reasons[1], /original/);
  assert.doesNotMatch(reasons[1], /new-default/);
  assert.deepEqual(sent, ["next"]);
});
test("new delegations prefer Grok Build while existing Cursor links remain readable", async (t) => {
  const { agent } = setup(t);
  const ids = ["ade-cursor", "ade-grok"];
  const tool = delegation(
    {
      agentPresets: { composedPreset: () => "standard" },
      sessionController: {
        resolveAgent: async () => ({
          agent: {
            status: "idle",
            model: { current: () => ({ provider: "ade-cursor" }) },
            session: { header: agent.session.header, snapshotEvents: () => [] },
          },
        }),
      },
    },
    () => {},
    ids,
  );
  const exec = { agent, signal: new AbortController().signal };
  const options = tool.parameters.properties.provider;
  assert.deepEqual(options.enum, ["ade-grok"]);
  await assert.rejects(
    tool.execute(
      { action: "start", provider: "ade-cursor", prompt: "task" },
      exec,
    ),
    /Unknown agent/,
  );
  agent.session.append("plugin:dsh-ade/link", {
    parent: agent.id,
    sessionId: "old",
    provider: "ade-cursor",
  });
  await tool.execute({ action: "read", sessionId: "old" }, exec);
  ids.pop();
  assert.deepEqual(options.enum, ["ade-cursor"]);
});
test("a linked task accepts a follow-up and returns its latest text", async (t) => {
  const { agent } = setup(t);
  const sent = [];
  const target = {
    ctx: {},
    status: "idle",
    session: {
      header: agent.session.header,
      snapshotEvents: () => [
        {
          type: "assistant/message",
          data: { message: { content: [{ type: "text", text: "done" }] } },
        },
      ],
    },
    followup: (m) => sent.push(m.content[0].text),
  };
  const tool = delegation(
    {
      agentPresets: {
        composedPreset: (ctx) =>
          ctx === target.ctx ? "ade-codex" : "standard",
      },
      sandboxPolicy: { resolve: () => ({ mode: "workspace-write" }) },
      approval: { request: async () => "allowed-once" },
      sessionController: {
        create: async (options) => {
          assert.equal(options.agentPreset, "ade-codex");
          return { sessionId: "child" };
        },
        resolveAgent: async () => ({ agent: target }),
      },
    },
    (s, t, d) => s.append(t, d),
  );
  const exec = { agent, signal: new AbortController().signal };
  await tool.execute(
    { action: "start", provider: "ade-codex", prompt: "first" },
    exec,
  );
  await tool.execute(
    { action: "send", sessionId: "child", prompt: "second" },
    exec,
  );
  assert.deepEqual(sent, ["first", "second"]);
  assert.equal(
    JSON.parse(await tool.execute({ action: "read", sessionId: "child" }, exec))
      .reply,
    "done",
  );
});
test("unsupported explicit effort is rejected before a prompt is bound", async (t) => {
  const { run, events } = setup(t);
  await assert.rejects(
    run("a", "beta", "ade-codex", "ultra"),
    /Unsupported reasoning effort/,
  );
  assert.equal(
    events.some((e) => e.type === "plugin:dsh-ade/bound"),
    false,
  );
});
test("model query reports the selected model and effort without binding", async (t) => {
  const { run, events } = setup(t);
  assert.match(
    await run("ade models", "beta", "ade-codex", "high"),
    /beta · high/,
  );
  assert(!events.some((e) => e.type === "plugin:dsh-ade/bound"));
});

test("reasoning metadata is scoped to the exact selected model", async (t) => {
  const { createCatalog } = await import("../catalog.js");
  const { mkdtempSync, rmSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const dir = mkdtempSync(resolve(tmpdir(), "ade-catalog-"));
  t.after(() => rmSync(dir, { force: true, recursive: true }));
  const file = resolve(dir, "catalog.json");
  const c = createCatalog(() => {}, file);
  t.after(() => c.close());
  await c.discover("ade-codex", "alpha", process.cwd());
  const levels = c.rows["ade-codex"].reasoning;
  assert.deepEqual(
    levels.alpha.map((x) => x.id),
    ["low", "medium"],
  );
  assert.equal(levels.beta, undefined);
  await c.discover("ade-codex", "beta", process.cwd());
  assert.deepEqual(
    c.rows["ade-codex"].reasoning.beta.map((x) => x.id),
    ["low", "high"],
  );
  assert.equal(c.rows["ade-codex"].reasoning.alpha[1].id, "medium");
  const restored = createCatalog(assert.fail, file);
  assert.deepEqual(restored.rows, c.rows);
  restored.close();
});
test("a permission request without a title uses the matching update and records a refusal", async (t) => {
  const { run, agent } = setup(t);
  const calls = [];
  agent.cancel = (cause, options) => calls.push([cause, options]);
  const reply = await run("deny");
  assert.equal(reply, "");
  assert.deepEqual(calls, [
    [
      { kind: "hook", reason: "Tool permission was not granted." },
      { keepInbox: true },
    ],
  ]);
});
test("explicit Retry may recover a failed step only within its original provider", () => {
  const events = [
    start,
    user("task"),
    {
      type: "request/header",
      data: { header: { config: { provider: "ade-sample" } } },
    },
    { type: "step/end" },
    { type: "turn/end", data: { reason: { kind: "error" } } },
    start,
    user("", "retry"),
  ];
  assert.equal(input(events, "ade-sample"), "task");
  assert.throws(() => input(events, "ade-other"));
  events[4].data.reason.kind = "completed";
  assert.throws(() => input(events, "ade-sample"));
});

test("a fork transfers inherited dialogue only once, excluding internal blocks", async (t) => {
  const { run, events, agent } = setup(t);
  events.push(
    { type: "turn/start" },
    user("earlier question"),
    user("system secret", "runtime-context"),
    {
      type: "assistant/message",
      data: {
        message: {
          content: [
            { type: "reasoning", text: "private thought" },
            { type: "text", text: "earlier answer" },
          ],
        },
      },
    },
    { type: "turn/end", data: { reason: { kind: "completed" } } },
  );
  agent.session.header.isSeeded = true;
  agent.session.inheritedEventCount = events.length;
  events.push(user("after branch point"));
  const first = await run("next");
  assert.match(first, /earlier question.*earlier answer/s);
  assert.doesNotMatch(
    first,
    /system secret|private thought|after branch point/,
  );
  assert.doesNotMatch(await run("continue"), /earlier question/);
});
test("load saves the binding without saving replay text", async (t) => {
  const { run, events, pool } = setup(t);
  await assert.rejects(run("ade sync"), /existing/);
  const out = await run("ade load live");
  assert.match(out, /Resumed/);
  assert.equal(
    events.find((e) => e.type === "plugin:dsh-ade/bound").data.linked,
    true,
  );
  assert.doesNotMatch(
    JSON.stringify([events, out, await run("ade sync")]),
    /Hello|Hi there/,
  );
  assert.equal(pool.peers.size, 0);
});
