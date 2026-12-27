import { test } from "node:test";
import assert from "node:assert/strict";
import { bindingType } from "../records.js";
import { pointerSurface, historyRequest } from "../references.js";
import {
  referenceInput,
  replaySession,
  turnInput,
  originalQuestion,
} from "../timeline.js";

const binding = {
  owner: "one",
  provider: "ade-demo",
  cwd: "project",
  id: "external",
  linked: true,
};
const ask = { action: "read", sessionId: "one" };
const pair = [
  { type: "user/message", data: { source: { kind: "user" } } },
  {
    type: "user/message",
    data: {
      source: {
        kind: "session-reference",
        form: "recall",
        references: [{ sessionId: "one" }],
      },
    },
  },
];
function fixture({
  cwd = "project",
  events = [],
  inheritedEventCount = 0,
  source = binding,
} = {}) {
  const header = { id: "one", cwd: "project" };
  const agent = {
    id: "caller",
    session: {
      header: { cwd },
      snapshotEvents: () => events,
      inheritedEventCount,
    },
  };
  const calls = [];
  const sessionQuery = {
    filterSessions: async () => [{ header }],
    readSession: async () => {
      calls.push("log");
      return { session: header, events: [{ type: bindingType, data: source }] };
    },
    readSurface: async () => ({
      session: header,
      events: [
        {
          type: "assistant/message",
          data: { message: { content: [{ type: "text", text: "native" }] } },
        },
      ],
    }),
  };
  const ctx = {
    sessionQuery,
    sessionReferenceResolver: {
      listCandidates: async () => [
        { sessionId: "one", displayTitle: "Demo", cwd: "project" },
        { sessionId: "two", cwd: "other" },
      ],
    },
  };
  const load = async (b) => {
    calls.push(b.id);
    return [
      { user: "first", assistant: "done" },
      { user: "cancelled", assistant: "" },
      { user: "second", assistant: "x".repeat(2999) + "😀!" },
    ];
  };
  return {
    calls,
    sessionQuery,
    run: (args, policy) =>
      historyRequest(
        ctx,
        agent,
        args,
        new AbortController().signal,
        load,
        policy,
      ),
  };
}
test("pointers and lists use metadata alone, respecting exact workspace", async () => {
  const { calls, sessionQuery, run } = fixture();
  assert.deepEqual((await pointerSurface(sessionQuery, "one")).events, []);
  assert.deepEqual((await run({ action: "list" })).items, []);
  assert.deepEqual((await run({ action: "list" }, "workspace")).items, [
    {
      sessionId: "one",
      title: "Demo",
      cwd: "project",
      createdAt: undefined,
    },
  ]);
  await assert.rejects(run(ask), /explicitly/);
  await assert.rejects(
    fixture({ cwd: "other" }).run(ask, "workspace"),
    /explicitly/,
  );
  assert.deepEqual(calls, []);
});
test("only direct mentions grant cross-project access within this turn", async () => {
  for (const opts of [
    { events: [...pair, { type: "turn/start" }] },
    { events: pair, inheritedEventCount: 2 },
    { events: pair.slice(1) },
  ]) {
    const { run, calls } = fixture({ ...opts, cwd: "other" });
    await assert.rejects(run(ask, "workspace"), /explicitly/);
    assert.deepEqual(calls, []);
  }
  const { run, calls } = fixture({ events: pair, cwd: "other" });
  assert.deepEqual((await run({ ...ask, query: "done" })).items, [
    { role: "assistant", text: "done" },
  ]);
  assert.deepEqual(calls, ["log", "external"]);
});
test("workspace reads page completed exchanges, keeping unicode intact", async () => {
  const { run } = fixture();
  const page = await run(ask, "workspace");
  assert.equal(page.nextOffset, 4);
  assert.equal(page.items[1].text, "😀!");
  assert.deepEqual((await run({ ...ask, offset: 4 }, "workspace")).items, [
    { role: "user", text: "first" },
  ]);
  await assert.rejects(run({ ...ask, offset: -1 }, "workspace"));
});
test("native surfaces and inherited bindings never replay the parent's source", async () => {
  for (const source of [
    { ...binding, owner: "parent" },
    { ...binding, linked: false },
  ]) {
    const { run, calls } = fixture({ source });
    assert.equal((await run(ask, "workspace")).items[0].text, "native");
    assert.deepEqual(calls, ["log"]);
  }
  await assert.rejects(
    fixture({ source: { ...binding, cwd: "other" } }).run(ask, "workspace"),
    /workspace/,
  );
});
test("replay keeps the explicit question without recursively quoting the reference", async () => {
  const body =
    "## Referenced sessions\n<referenced-sessions>quoted</referenced-sessions>\n## Reference omissions\nlocator";
  const peer = {
    async open() {
      this.onUpdate({
        sessionUpdate: "user_message_chunk",
        content: {
          type: "text",
          text: referenceInput(body, "compare @source"),
        },
      });
      this.onUpdate({
        sessionUpdate: "agent_message_chunk",
        content: { type: "text", text: "done" },
      });
    },
  };
  const [row] = await replaySession(peer, "external");
  assert.equal(row.user, "compare @source");
});

test("image prompts keep fork and mention metadata out of replay", () => {
  const image = { type: "image", data: "fixture" };
  const caption = { type: "text", text: "compare this" };
  const refs =
    "## Referenced sessions\n<referenced-sessions>other</referenced-sessions>";
  for (const turns of [[], [{ user: "prior", assistant: "answer" }]]) {
    for (const context of ["", refs]) {
      for (const media of [[image], [caption, image], [image, caption]]) {
        const expected = media.includes(caption) ? caption.text : "";
        const blocks = turnInput(turns, context, expected, media);
        assert.deepEqual(blocks.slice(-media.length), media);
        const wire = blocks.map((b) => b.text ?? "").join("");
        if (context) assert(wire.includes(context));
        if (turns.length) assert(wire.includes("prior"));
        assert.equal(originalQuestion(wire.trim()), expected);
      }
    }
  }
});

test("all sessions can cross directories, and cwd is only an optional list filter", async () => {
  const { run, calls } = fixture({ cwd: "other" });
  const listed = await run({ action: "list", cwd: "project" }, "all");
  assert.deepEqual(
    listed.items.map((i) => i.sessionId),
    ["one"],
  );
  assert.deepEqual(calls, []);
  assert.equal((await run(ask, "all")).nextOffset, 4);
  assert.deepEqual(calls, ["log", "external"]);
  await assert.rejects(run({ ...ask, cwd: "project" }, "all"), /Invalid/);
});

test("history requests stay on DSH session IDs", async () => {
  const { run, calls } = fixture();
  await assert.rejects(run({ action: "search", query: "  " }, "all"));
  await assert.rejects(run({ action: "list", source: "other" }, "all"));
  await assert.rejects(run({ action: "read", sessionId: "other:one" }, "all"));
  assert.deepEqual(calls, []);
});

test("keyword search scopes both readers before access and never loads an agent", async () => {
  const rows = ["one", "two", "three", "caller", "hidden"].map(
    (sessionId, i) => ({
      sessionId,
      cwd: i < 2 ? "project" : "other",
      displayTitle: "A title",
      createdAt: 123,
    }),
  );
  const requests = [];
  const hit = (sessionId) => ({
    sessionId,
    match: { snippet: "Earlier reply" },
  });
  const native = {
    capabilities: () => ({ enabled: true, maxLimit: 20 }),
    search: async (q) => {
      requests.push(q);
      return { items: [hit("one"), hit("hidden")] };
    },
  };
  const ctx = {
    get: (name) =>
      name === "sessionSearch" ? native : { archivedSessionIds: ["hidden"] },
    sessionReferenceResolver: {
      listCandidates: async (_agent, q) => {
        assert.equal(q, "");
        return rows;
      },
    },
  };
  const external = async (q) => {
    requests.push(q);
    return ["one", "two", "three", "caller", "hidden"].map(hit);
  };
  const run = (access, events = [], cwd) =>
    historyRequest(
      ctx,
      {
        id: "caller",
        session: { header: { cwd: "project" }, snapshotEvents: () => events },
      },
      { action: "search", query: "  Earlier ", cwd },
      AbortSignal.timeout(2000),
      assert.fail,
      access,
      external,
    );
  assert.deepEqual((await run("mentions")).items, []);
  assert.equal(requests.length, 0);
  assert.deepEqual(
    (await run("mentions", pair)).items.map((t) => t.sessionId),
    ["one"],
  );
  assert.deepEqual(requests[0].includeSessionIds, ["one"]);
  assert.deepEqual(
    (await run("workspace")).items.map((t) => t.sessionId),
    ["one", "two"],
  );
  assert.deepEqual(requests.at(-1).includeSessionIds, ["one", "two"]);
  assert.deepEqual(requests.at(-1).excludeSessionIds, ["one"]);
  assert.deepEqual(
    (await run("all", [], "other")).items.map((t) => t.sessionId),
    ["three"],
  );
  assert.deepEqual(
    (await run("all")).items.map((t) => t.sessionId),
    ["one", "two", "three"],
  );
});

test("native cursors and external matches share a stable page of permitted DSH IDs", async () => {
  const rows = Array.from({ length: 27 }, (_, index) => ({
    sessionId: "item" + index,
    cwd: "project",
    createdAt: 20,
    displayTitle: "Notes",
  }));
  const session = { header: { cwd: "project" }, snapshotEvents: () => [] };
  const hit = ({ sessionId }) => ({
    header: { id: sessionId },
    bestMatch: { sessionId, snippet: "Useful notes" },
  });
  const ctx = {
    sessionReferenceResolver: { listCandidates: async () => rows },
    sessionQuery: {
      searchSessions: async (q) => {
        assert.equal(q.limit, 20);
        assert.deepEqual(
          q.sessionFilters[0].values,
          rows.map((r) => r.sessionId),
        );
        return q.cursor
          ? { items: rows.slice(20, 22).map(hit) }
          : { items: rows.slice(0, 20).map(hit), nextCursor: "page2" };
      },
    },
  };
  const run = (offset) =>
    historyRequest(
      ctx,
      { id: "caller", session },
      { action: "search", query: "notes", offset },
      AbortSignal.timeout(1000),
      assert.fail,
      "workspace",
      async (q) => {
        assert.equal(q.excludeSessionIds.length, 22);
        return rows.slice(21).map(({ sessionId }) => ({
          sessionId,
          match: { snippet: "More notes" },
        }));
      },
    );
  const first = await run(0);
  assert.equal(first.items.length, 20);
  const next = await run(first.nextOffset);
  assert.deepEqual(
    [...first.items, ...next.items].map((x) => x.sessionId),
    rows.map((r) => r.sessionId),
  );
  assert.equal(next.nextOffset, undefined);
  ctx.sessionQuery.searchSessions = async () => {
    throw Object.assign(Error("permission denied"), { code: "denied" });
  };
  await assert.rejects(run(0), /permission denied/);
});
