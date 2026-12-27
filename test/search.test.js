import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { zstdCompressSync } from "node:zlib";
import {
  mkdtempSync,
  mkdirSync,
  writeFileSync,
  readFileSync,
  readdirSync,
  unlinkSync,
  rmSync,
  symlinkSync,
  statSync,
} from "node:fs";
import { join, basename } from "node:path";
import { tmpdir } from "node:os";
import { setTimeout as wait } from "node:timers/promises";
import { branchInput, referenceInput, turnInput } from "../timeline.js";
import { providers } from "../providers.js";
import { bindingType } from "../records.js";
import {
  searchCatalog,
  searchReader,
  mergeStream,
  installSearch,
} from "../search.js";
import { createIndex } from "../search-worker.js";

const signal = new AbortController().signal;
const id = randomUUID();
function fixture(t, budget) {
  const root = mkdtempSync(join(tmpdir(), "ade-test-source-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const link = { id, root, cwd: join(root, "work"), sessionId: "host-1" };
  const index = createIndex(budget);
  const search = (query, opts = {}, source = index) =>
    source.search({ links: [link], query, ...opts }, signal);
  return { root, link, index, search };
}
const jsonl = (records) =>
  records.map((r) => JSON.stringify(r)).join("\n") + "\n";
const meta = (link) => ({
  type: "session_meta",
  payload: { id: link.id, cwd: link.cwd },
});
const message = (role, text, extra = {}) => ({
  type: "response_item",
  payload: {
    type: "message",
    role,
    content: [{ type: role === "user" ? "input_text" : "output_text", text }],
    ...extra,
  },
});
const question = (text) => message("user", text);
const answer = (text) => message("assistant", text);
const clean = (items) => items.map((s) => s.snippet);
for (const compressed of [false, true]) {
  test(
    "Codex " +
      (compressed ? "compressed" : "plain") +
      " logs keep only current prompts and replies",
    async (t) => {
      const { root, link, index, search } = fixture(t);
      const path = join(root, "2026", "11", "29");
      mkdirSync(path, { recursive: true });
      const file = join(
        path,
        "rollout-test-" + id + ".jsonl" + (compressed ? ".zst" : ""),
      );
      const write = (rows) =>
        writeFileSync(
          file,
          compressed
            ? Buffer.concat(rows.map((r) => zstdCompressSync(jsonl([r]))))
            : jsonl(rows),
        );
      const text = "İstanbul 霜梅🍑 RedisPack";
      const prompt = branchInput(
        [{ user: "discard-handoff", assistant: "discard-old" }],
        referenceInput(
          "## Referenced sessions\n<referenced-sessions>discard-context</referenced-sessions>",
          "ask about WAL",
        ),
      );
      const image = turnInput(
        [],
        "## Referenced sessions\n<referenced-sessions>discard-label</referenced-sessions>",
        "",
        [{ type: "image", data: "discard-image" }],
      );
      write([
        meta(link),
        question("# AGENTS.md instructions\ndiscard-agents"),
        question("<environment_context>discard-env"),
        {
          type: "response_item",
          payload: { type: "message", role: "user", content: image },
        },
        question(prompt),
        message("assistant", "discard-progress", { phase: "commentary" }),
        answer(text),
        {
          type: "response_item",
          payload: { type: "function_call_output", output: "discard-tools" },
        },
        question("discard-question"),
        answer("discard-rolled-back"),
        {
          type: "event_msg",
          payload: { type: "thread_rolled_back", num_turns: 1 },
        },
        question("actual choice"),
        answer("selected"),
      ]);
      assert.deepEqual(await search("discard"), []);
      assert.deepEqual(clean(await search("WAL")), ["ask about WAL"]);
      assert.deepEqual(await search("ask", { fields: ["response"] }), []);
      assert.deepEqual(await search("霜梅", { fields: ["prompt"] }), []);
      for (const q of ["霜", "梅🍑", "redisPACK"]) {
        const [hit] = await search(q);
        assert.equal(hit.sessionId, link.sessionId);
        assert.equal(hit.field, "response");
        assert.equal(hit.snippet, text);
        const [{ start, end }] = hit.highlights;
        assert.equal(text.slice(start, end).toLowerCase(), q.toLowerCase());
      }
      const saved = index.snapshot();
      for (const secret of [
        text,
        prompt,
        link.cwd,
        id,
        link.sessionId,
        "selected",
      ])
        assert.equal(saved.includes(secret), false);
      const restored = createIndex(undefined, saved);
      assert.deepEqual(clean(await search("selected", {}, restored)), [
        "selected",
      ]);
      assert.deepEqual(await search("discard", {}, restored), []);
      write([meta(link), answer("new result")]);
      assert.deepEqual(await search("selected", {}, restored), []);
      assert.deepEqual(clean(await search("new result", {}, restored)), [
        "new result",
      ]);
      write([meta({ ...link, cwd: root }), answer("wrong-project")]);
      assert.deepEqual(await search("wrong-project"), []);
      write([meta({ ...link, id: "different" }), answer("wrong-agent")]);
      assert.deepEqual(await search("wrong-agent"), []);
      unlinkSync(file);
      assert.deepEqual(await search("selected"), []);
    },
  );
}

test("Claude Code and CodeBuddy records respect identity, side chains and large lines", async (t) => {
  const { root, search, link } = fixture(t);
  const dir = join(root, "project");
  mkdirSync(dir);
  const file = join(dir, id + ".jsonl");
  const entry = { cwd: link.cwd, sessionId: id };
  const claude = {
    ...entry,
    message: {
      content: [{ type: "text", text: "x".repeat(3200) + " Longtail" }],
      role: "assistant",
    },
    type: "assistant",
  };
  const buddy = {
    ...entry,
    type: "message",
    role: "user",
    content: "plan for release",
  };
  const ignored = { ...buddy, content: "private" };
  writeFileSync(
    file,
    "broken json\n" +
      jsonl([
        { ...ignored, isMeta: true },
        { ...ignored, isSidechain: true },
        { ...ignored, isCompactSummary: true },
        { ...ignored, cwd: root },
        { ...ignored, sessionId: "different" },
        {
          ...claude,
          message: {
            role: "assistant",
            content: [{ type: "thinking", thinking: "private" }],
          },
        },
        {
          ...claude,
          message: {
            role: "assistant",
            content: [{ type: "text", text: "private" }, { type: "tool_use" }],
          },
        },
        { ...buddy, content: "private" + "x".repeat(4194304) },
        {
          content: "a".repeat(3000) + " late-field",
          ...entry,
          role: "user",
          type: "message",
        },
        claude,
        buddy,
      ]).trimEnd(),
  );
  assert.equal(
    (await search("longtail"))[0].snippet.endsWith("Longtail"),
    true,
  );
  assert.deepEqual(clean(await search("release")), ["plan for release"]);
  assert.equal((await search("late-field"))[0].field, "prompt");
  assert.deepEqual(await search("private"), []);
  assert.deepEqual(clean(await search("release plan")), ["plan for release"]);
  assert.deepEqual(await search('"plan release"'), []);
  const copy = join(root, id + ".jsonl");
  writeFileSync(copy, jsonl([buddy]));
  assert.deepEqual(await search("release"), [], "ambiguous source");
  writeFileSync(copy, jsonl([{ type: "session-meta", sessionId: id }]));
  assert.deepEqual(clean(await search("release")), ["plan for release"]);
  writeFileSync(copy, jsonl([{ type: "session-meta", sessionId: "another" }]));
  assert.deepEqual(await search("release"), []);
  unlinkSync(copy);
  const foreign = join(root, "foreign");
  writeFileSync(foreign, jsonl([buddy]));
  unlinkSync(file);
  symlinkSync(foreign, file);
  assert.deepEqual(await search("release"), [], "symlink not followed");
});

test("an overflowing filter does not hide results, abort and revision checks still apply", async (t) => {
  const { root, link, search, index } = fixture(t, 3);
  const file = join(root, id + ".jsonl");
  writeFileSync(file, jsonl([meta(link), question("visible")]));
  assert.deepEqual(clean(await search("visible")), ["visible"]);
  assert.equal(index.bytes(), 0);
  await assert.rejects(
    index.search({ links: [link], query: "visible" }, AbortSignal.abort()),
    { name: "AbortError" },
  );
  writeFileSync(file, jsonl([meta(link), question("changed")]));
  assert.deepEqual(await search("visible"), []);
});

for (const grok of [false, true]) {
  test(
    (grok ? "Grok Build" : "Cursor") +
      " reads only the active branch and its earlier checkpoints",
    async (t) => {
      const { root, search } = fixture(t);
      mkdirSync(join(root, id));
      const file = join(root, id, grok ? "session.sqlite" : "store.db");
      const db = new DatabaseSync(file);
      t.after(() => {
        if (db.isOpen) db.close();
      });
      db.exec("PRAGMA journal_mode=WAL");
      const key = (n) => Buffer.alloc(32, n);
      const ref = (tag, data) =>
        Buffer.concat([Buffer.from([tag * 8 + 2, data.length]), data]);
      const pointer = (tag, n) => ref(tag, key(n));
      if (grok)
        db.exec(
          "CREATE TABLE ItemTable(key TEXT PRIMARY KEY,value TEXT);CREATE TABLE cursorDiskKV(key TEXT PRIMARY KEY,value BLOB);",
        );
      else
        db.exec(
          "CREATE TABLE meta(key TEXT PRIMARY KEY,value TEXT);CREATE TABLE blobs(id TEXT PRIMARY KEY,data BLOB);",
        );
      function manifest(n, sessionId = id) {
        const hex = key(n).toString("hex");
        if (grok)
          db.prepare(
            "INSERT OR REPLACE INTO ItemTable VALUES ('agentHost:sessionManifest',?)",
          ).run(JSON.stringify({ sessionId, latestRootBlobIdHex: hex }));
        else
          db.prepare("INSERT OR REPLACE INTO meta VALUES ('0',?)").run(
            Buffer.from(
              JSON.stringify({ agentId: sessionId, latestRootBlobId: hex }),
            ).toString("hex"),
          );
      }
      function save(n, data) {
        const put = db.prepare(
          grok
            ? "INSERT INTO cursorDiskKV VALUES ('agentKv:blob:'||?,?)"
            : "INSERT INTO blobs VALUES (?,?)",
        );
        put.run(
          key(n).toString("hex"),
          Buffer.isBuffer(data) ? data : Buffer.from(JSON.stringify(data)),
        );
      }
      manifest(1);
      save(
        1,
        Buffer.concat([
          pointer(1, 2),
          pointer(1, 3),
          pointer(1, 4),
          pointer(1, 5),
          pointer(8, 6),
        ]),
      );
      save(2, {
        role: "user",
        content: "hidden setup\n<user_query>View my recipe</user_query>",
      });
      save(3, {
        role: "assistant",
        content: [{ type: "text", text: "use fresh thyme" }],
      });
      save(4, { role: "user", content: "hidden memory" });
      save(5, { role: "tool", content: "hidden logs" });
      save(6, ref(1, pointer(1, 7)));
      save(7, pointer(10, 8));
      save(8, pointer(1, 9));
      save(9, { role: "assistant", content: "a prior step" });
      save(10, pointer(1, 11));
      save(11, { role: "assistant", content: "hidden branch" });
      const before = statSync(file + "-wal").size;
      assert.deepEqual(await search("hidden"), []);
      assert.deepEqual(clean(await search("thyme")), ["use fresh thyme"]);
      assert.deepEqual(clean(await search("recipe")), ["View my recipe"]);
      assert.deepEqual(clean(await search("prior")), ["a prior step"]);
      assert.equal(statSync(file + "-wal").size, before);
      manifest(10);
      assert.deepEqual(await search("thyme"), []);
      assert.deepEqual(clean(await search("hidden")), ["hidden branch"]);
      manifest(10, "someone-else");
      assert.deepEqual(await search("hidden"), []);
      // SQLite can create sidecars even during a read-only open of an
      // offline WAL database. A first search must find it without doing so.
      manifest(1);
      db.close();
      const directory = join(root, id);
      const original = readdirSync(directory);
      assert.deepEqual(clean(await search("thyme")), ["use fresh thyme"]);
      assert.deepEqual(readdirSync(directory), original);
    },
  );
}

test("only current, owner-matched and enabled bindings inside the DSH query reach the reader", async (t) => {
  const { root, link } = fixture(t);
  const provider = "ade-search-fixture";
  providers[provider] = { sessionDirectory: root };
  t.after(() => delete providers[provider]);
  const header = {
    id: link.sessionId,
    cwd: link.cwd,
    agentPreset: provider,
    createdAt: 25,
  };
  const binding = {
    type: bindingType,
    data: { id, owner: header.id, cwd: header.cwd, provider },
  };
  const entries = [
    header,
    { ...header, id: "fork", parentSession: header.id },
    { ...header, id: "other-project", cwd: root },
    { ...header, id: "child", origin: "subagent" },
    { ...header, id: "unlinked", agentPreset: "dsh" },
    { ...header, id: "outside", createdAt: 12 },
    { ...header, id: "seen" },
  ];
  const stored = {
    listSessions: async () => entries.map((header) => ({ header })),
    readSession: async (key) => ({
      session: entries.find((e) => e.id === key),
      events: [binding],
    }),
  };
  const sent = [];
  let enabled = true,
    on = false,
    after;
  const reader = {
    async search(args) {
      sent.push(args);
      after?.();
      return [
        { sessionId: header.id, snippet: "A" },
        { sessionId: "unapproved", snippet: "B" },
      ];
    },
  };
  const catalog = searchCatalog(
    { get: () => stored },
    { searchLinked: { get: () => on } },
    (id) => enabled && id === provider,
    reader,
  );
  for (const h of entries.slice(2))
    catalog.remember(h, {
      type: bindingType,
      data: { id, provider, cwd: h.cwd, owner: h.id },
    });
  const q = {
    query: " A ",
    scope: { kind: "workspace", paths: [header.cwd] },
    fields: ["response", "title"],
    origins: [null],
    createdAt: { from: 25, to: 25 },
    excludeSessionIds: ["seen"],
    limit: 10,
  };
  assert.deepEqual(await catalog.search(q, signal), []);
  on = true;
  for (const filter of [
    { fields: ["thinking"] },
    { scope: { kind: "unknown" } },
    { eventTime: { from: 10 } },
    { eventSeq: { to: 20 } },
    { authorize: () => false },
    { includeSessionIds: [] },
    { parentSessions: ["other"] },
  ])
    assert.deepEqual(await catalog.search({ ...q, ...filter }, signal), []);
  assert.equal(sent.length, 0);
  const hits = await catalog.search(q, signal);
  assert.deepEqual(sent[0], {
    query: "A",
    limit: 10,
    fields: ["response"],
    links: [{ ...link, createdAt: 25 }],
  });
  assert.deepEqual(
    hits.map((h) => h.sessionId),
    [header.id],
  );
  assert.equal(hits[0].match.seq, null);
  providers[provider].excludeSessionIds = [id];
  assert.deepEqual(await catalog.search(q, signal), []);
  providers[provider].excludeSessionIds = [];
  providers[provider].sessionDirectory = false;
  assert.deepEqual(await catalog.search(q, signal), []);
  providers[provider].sessionDirectory = root;
  assert.equal(sent.length, 1);
  after = () => {
    enabled = false;
  };
  assert.deepEqual(await catalog.search(q, signal), []);
  enabled = true;
  after = () => catalog.forget(header.id);
  assert.deepEqual(await catalog.search(q, signal), []);
});

test("DSH 0.4 preserves native ranking and visibility, de-duplicates and fills pages", async () => {
  const first = { type: "matches", items: [{ sessionId: "native" }] };
  const done = {
    type: "done",
    complete: false,
    progress: { state: "indexing" },
    hasMore: false,
  };
  async function* original() {
    yield first;
    yield done;
  }
  const extra = [{ sessionId: "external" }, { sessionId: "next" }];
  const calls = [];
  let access = "mentions",
    after;
  const stream = mergeStream(
    original,
    async (q) => {
      calls.push(q);
      after?.();
      return extra.slice(0, q.limit);
    },
    () => access,
  );
  const q = { query: "abc", limit: 2, excludeSessionIds: ["skip"] };
  const workspace = { ...q, scope: { kind: "workspace", paths: ["fixture"] } };
  const sidebar = { ...q, requireCwd: true, origins: [null, "rewind"] };
  const opts = { preferContentExcerpt: true, signal };
  for (const input of [q, workspace, sidebar])
    assert.deepEqual(await Array.fromAsync(stream(input, { signal })), [
      first,
      done,
    ]);
  assert.equal(calls.length, 0);
  const page = [
    first,
    { type: "matches", items: extra.slice(0, 1) },
    { ...done, hasMore: true },
  ];
  assert.deepEqual(await Array.fromAsync(stream(sidebar, opts)), page);
  assert.deepEqual(calls[0].excludeSessionIds, ["skip", "native"]);
  access = "workspace";
  assert.deepEqual(await Array.fromAsync(stream(workspace, { signal })), page);
  assert.deepEqual(
    await Array.fromAsync(stream({ ...workspace, limit: 1 }, { signal })),
    [first, { ...done, hasMore: true }],
  );
  after = () => {
    access = "mentions";
  };
  assert.deepEqual(await Array.fromAsync(stream(workspace, { signal })), [
    first,
    done,
  ]);
});

test("DSH 0.3 tolerates only a disabled native index, restores its original endpoint on unload", async () => {
  let cause,
    on = false;
  class Controller {
    async search() {
      throw cause;
    }
  }
  const api = new Controller();
  const disposals = [];
  const ctx = {
    sessionController: api,
    remoteAccess: { allows: () => false },
    on() {},
    inject(deps, fn) {
      if (deps.includes("sessionController")) fn(this);
    },
    effect(fn) {
      disposals.push(fn());
    },
  };
  installSearch(ctx, { searchLinked: { get: () => on } }, () => false);
  const search = () => api.search({ query: "test" }, signal);
  cause = Object.assign(new Error("session search is disabled: no index"), {
    code: "gateway/internal",
  });
  await assert.rejects(search(), cause);
  on = true;
  assert.deepEqual(await search(), { items: [], hasMore: false });
  cause = Object.assign(new Error("denied"), { code: "gateway/forbidden" });
  await assert.rejects(search(), cause);
  for (const dispose of disposals.reverse()) dispose();
  assert.equal(api.search, Controller.prototype.search);
});

test("the isolated process drops text between queries and clears its temporary cache on close", async (t) => {
  const { root, link } = fixture(t);
  const key = process.platform === "win32" ? "TEMP" : "TMPDIR";
  const previous = process.env[key];
  process.env[key] = root;
  t.after(() => {
    if (previous === undefined) delete process.env[key];
    else process.env[key] = previous;
  });
  const reader = searchReader(80);
  t.after(() => reader.close());
  const file = join(root, id + ".jsonl");
  const phrase = "Unique-Secret-Phrase";
  writeFileSync(file, jsonl([meta(link), answer(phrase)]));
  const request = { links: [link], query: "secret-phrase" };
  const background = reader.search(
    { links: [link], query: "" },
    AbortSignal.timeout(5000),
  );
  assert.deepEqual(
    clean(await reader.search(request, AbortSignal.timeout(5000))),
    [phrase],
  );
  assert.deepEqual(await background, []);
  const dir = join(
    root,
    readdirSync(root).find((name) => name.startsWith("ade-search-")),
  );
  for (let i = 0; i < 100 && !readdirSync(dir).includes("filters"); i++)
    await wait(20);
  const path = join(dir, "filters");
  const data = readFileSync(path);
  for (const part of [phrase, request.query, link.cwd, id, link.sessionId])
    assert.equal(data.includes(part), false);
  if (process.platform !== "win32") {
    assert.equal(statSync(dir).mode & 0o077, 0);
    assert.equal(statSync(path).mode & 0o077, 0);
  }
  await wait(120);
  assert.deepEqual(
    clean(await reader.search(request, AbortSignal.timeout(5000))),
    [phrase],
  );
  const control = new AbortController();
  const pending = reader.search(request, control.signal);
  control.abort();
  assert.deepEqual(await pending, []);
  writeFileSync(file, jsonl([meta(link), answer("changed")]));
  assert.deepEqual(await reader.search(request, AbortSignal.timeout(5000)), []);
  reader.close();
  assert.equal(readdirSync(root).includes(basename(dir)), false);
});

test("0.4 terms, quoted phrases and Unicode folds preserve UTF-16 highlights", async (t) => {
  const { root, link, search } = fixture(t);
  const file = join(root, id + ".jsonl");
  const example = "工作计划  🌳\n  Straße    ＡＰＩ ΣΊΣΥΦΟΣ café";
  writeFileSync(
    file,
    jsonl([meta(link), question("working branch"), answer(example)]),
  );
  const result = await search("API STRASSE 计划 σίσυφος");
  assert.equal(result.length, 1);
  const [{ snippet, highlights }] = result;
  assert.equal(snippet, "工作计划 🌳 Straße ＡＰＩ ΣΊΣΥΦΟΣ café");
  assert.deepEqual(
    highlights.map((h) => snippet.slice(h.start, h.end)),
    ["计划", "Straße", "ＡＰＩ", "ΣΊΣΥΦΟΣ"],
  );
  for (const query of [
    '"🌳 Straße"',
    '计划 "STRASSE  api"',
    "工作 工作计划",
    "计划   ＡＰＩ",
    "cafe\u0301",
    '"ΣΊΣΥΦΟΣ café',
  ]) {
    assert.deepEqual(clean(await search(query)), [snippet]);
  }
  for (const query of ['"计划 STRASSE"', "cafe", "working api", '""'])
    assert.deepEqual(await search(query), []);
});
