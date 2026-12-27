// Read-only locators for known, already-bound sessions. Only the search
// worker imports this module. Unknown layouts are left to ordinary ACP replay.
import {
  createReadStream,
  closeSync,
  fstatSync,
  openSync,
  readSync,
  readdirSync,
  lstatSync,
  constants,
} from "node:fs";
import { join, normalize } from "node:path";
import { pathToFileURL } from "node:url";
import { pipeline } from "node:stream";
import { createZstdDecompress } from "node:zlib";
import { DatabaseSync } from "node:sqlite";
import { originalQuestion } from "./timeline.js";

const maxRecord = 4 * 1024 * 1024;

function regular(path) {
  const s = lstatSync(path, { throwIfNoEntry: false });
  return s?.isFile()
    ? [s.dev, s.ino, s.size, s.mtimeMs, s.ctimeMs].join(":")
    : "";
}

// An empty WAL has no committed pages. SQLite may create it or refresh its
// permissions during a read. Neither changes the transcript.
function walRevision(file) {
  const s = lstatSync(file + "-wal", { throwIfNoEntry: false });
  if (!s) return "";
  if (!s.isFile()) throw Error("Unsupported journal");
  return s.size ? [s.dev, s.ino, s.size, s.mtimeMs].join(":") : "";
}

export function revision(path) {
  const stamp = regular(path);
  if (!stamp) throw Error("Unavailable transcript");
  return /\.(db|sqlite)$/.test(path) ? stamp + ":" + walRevision(path) : stamp;
}

// CodeBuddy may keep a second, metadata-only log at the project-store root.
// Ignore it only when every record fits in this probe and names the same ID.
function metadataOnly(file, id) {
  if (!file?.endsWith(".jsonl")) return false;
  let fd;
  try {
    fd = openSync(file, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
    const buf = Buffer.allocUnsafe(65536);
    const n = readSync(fd, buf, 0, buf.length, 0);
    return (
      n > 0 &&
      n === fstatSync(fd).size &&
      buf
        .toString("utf8", 0, n)
        .trim()
        .split("\n")
        .every((line) => {
          const record = JSON.parse(line);
          return record.type === "session-meta" && record.sessionId === id;
        })
    );
  } catch {
    return false;
  } finally {
    if (fd !== undefined) closeSync(fd);
  }
}

// No arbitrary globs, links, nested worktree visits or first-match guesses.
// Project/id.jsonl, Codex's date folders and per-session SQLite directories.
export function locateSources(root, ids) {
  const files = new Map();
  function add(id, path) {
    const existing = files.get(id);
    if (existing === undefined || metadataOnly(existing, id))
      files.set(id, path);
    else if (!metadataOnly(path, id)) files.set(id, null);
  }
  function visit(dir, depth) {
    let entries;
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      const name = entry.name,
        path = join(dir, name);
      if (entry.isDirectory()) {
        if (ids.has(name)) {
          for (const db of ["store.db", "session.sqlite"]) {
            const file = join(path, db);
            if (regular(file)) add(name, file);
          }
        } else if (!depth || (depth < 3 && /^\d{2}$/.test(name)))
          visit(path, depth + 1);
        continue;
      }
      if (!entry.isFile()) continue;
      const stem = name.match(/^(.+)\.jsonl(?:\.zst)?$/)?.[1];
      if (!stem) continue;
      const id = ids.has(stem)
        ? stem
        : /^rollout-.*-([\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12})$/i.exec(
            stem,
          )?.[1];
      if (id && ids.has(id)) add(id, path);
    }
  }
  visit(root, 0);
  return files;
}

function body(message) {
  const content = message?.content;
  if (typeof content === "string") return content.trim();
  if (!Array.isArray(content)) return "";
  return content
    .filter(
      (b) =>
        ["text", "input_text", "output_text"].includes(b?.type) &&
        typeof b.text === "string",
    )
    .map((b) => b.text)
    .join("\n")
    .trim();
}

function visible(message, wrapped = false) {
  if (message?.role === "assistant") {
    if (message.phase && message.phase !== "final_answer") return;
    if (
      Array.isArray(message.content) &&
      message.content.some((b) => ["tool_use", "tool-call"].includes(b?.type))
    )
      return;
    const text = body(message);
    if (text) return { field: "response", text };
    return;
  }
  if (message?.role !== "user") return;
  let text = body(message);
  if (wrapped) {
    // Cursor records the project, reminders and summaries under the user
    // role too. Only a delimited query is user input.
    text = /<user_query>([\s\S]*?)<\/user_query>/.exec(text)?.[1]?.trim();
  }
  if (
    !text ||
    /^(?:# AGENTS\.md instructions|<(?:[a-z][\w-]*_(?:context|instructions|mode)|recommended_plugins|permissions instructions|skill|collaboration_mode|in-app-browser-context|codex_delegation|realtime_delegation|external_codex_apps_open_page|send_user_message_question_reply|turn_aborted|system-reminder|task-notification|command-name|local-command-\w+)\b|This session is being continued from a previous conversation)/i.test(
      text,
    )
  )
    return;
  return { field: "prompt", text: originalQuestion(text) };
}

function logMessage(r, link, codex) {
  const message = contentOf(r, link, codex);
  if (message && typeof r.timestamp === "string") {
    const time = Date.parse(r.timestamp);
    if (Number.isFinite(time)) message.time = time;
  }
  return message;
}

function contentOf(r, link, codex) {
  if (codex) {
    if (r.type === "response_item" && r.payload?.type === "message")
      return visible(r.payload);
    return;
  }
  if (
    r.sessionId !== link.id ||
    !sameDirectory(r.cwd, link.cwd) ||
    r.isMeta ||
    r.isSidechain ||
    r.isCompactSummary
  )
    return;
  if (r.type === "message") return visible(r); // CodeBuddy
  if (
    (r.type === "user" || r.type === "assistant") &&
    r.message?.role === r.type
  )
    return visible(r.message); // Claude Code
}

const sameDirectory = (path, cwd) =>
  typeof path === "string" && normalize(path) === normalize(cwd);
function parse(buf) {
  try {
    return JSON.parse(buf.toString("utf8"));
  } catch {
    return null;
  }
}

// Older Node 24 builds can stop at the first Zstd frame within a single
// write. Start each frame on a fresh write, even across file chunk boundaries.
// A magic sequence inside a block only makes an extra, harmless split.
async function* frames(raw) {
  const magic = Buffer.from([0x28, 0xb5, 0x2f, 0xfd]);
  let tail = Buffer.alloc(0);
  for await (const chunk of raw) {
    const data = Buffer.concat([tail, chunk]);
    let start = 0;
    for (
      let at = data.indexOf(magic);
      at >= 0;
      at = data.indexOf(magic, at + 4)
    ) {
      if (at > start) yield data.subarray(start, at);
      start = at;
    }
    const end = Math.max(0, data.length - 3);
    if (end > start) yield data.subarray(start, end);
    tail = data.subarray(end);
  }
  if (tail.length) yield tail;
}

// Track byte offsets in the uncompressed stream. Even an attachment or tool
// result larger than the record limit is skipped without buffering the file.
async function* lines(file, signal) {
  const raw = createReadStream(file, {
    flags: constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0),
    signal,
  });
  const stream = file.endsWith(".zst")
    ? pipeline(raw, frames, createZstdDecompress(), () => {})
    : raw;
  let offset = 0,
    size = 0,
    parts = [];
  try {
    for await (const chunk of stream) {
      let start = 0;
      while (start < chunk.length) {
        const end = chunk.indexOf(10, start),
          next = end === -1 ? chunk.length : end;
        size += next - start;
        if (size <= maxRecord) parts.push(chunk.subarray(start, next));
        if (end === -1) break;
        if (size && size <= maxRecord)
          yield [
            offset,
            parts.length === 1 ? parts[0] : Buffer.concat(parts, size),
          ];
        offset += size + 1;
        size = 0;
        parts = [];
        start = next + 1;
      }
    }
    if (size && size <= maxRecord) yield [offset, Buffer.concat(parts, size)];
  } finally {
    stream.destroy();
    raw.destroy();
  }
}

async function logRows(file, link, select, accept, signal, truncate) {
  let codex = false;
  if (select && !file.endsWith(".zst")) {
    const fd = openSync(file, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
    try {
      for (const { ref } of select) {
        const [offset, size, isCodex] = ref;
        const buf = Buffer.allocUnsafe(size);
        if (readSync(fd, buf, 0, size, offset) !== size) continue;
        const record = parse(buf);
        const msg = record && logMessage(record, link, isCodex);
        if (msg && accept(msg, ref)) break;
      }
    } finally {
      closeSync(fd);
    }
    return;
  }
  const wanted = select && new Set(select.map((item) => item.ref[0]));
  const turns = [];
  for await (const [offset, buf] of lines(file, signal)) {
    if (offset && wanted && !wanted.has(offset)) continue;
    // Most bytes in a large log are tool results or snapshots. Avoid
    // decoding those payloads just to learn their envelope type.
    if (buf.length > 2048) {
      // Test the whole byte buffer. Type can follow a long message body.
      if (
        !buf.includes('"message"') &&
        !buf.includes('"session_meta"') &&
        !buf.includes('"thread_rolled_back"')
      )
        continue;
      const head = buf.toString("utf8", 0, 2048);
      if (/"content"\s*:\s*\[\s*\{\s*"type"\s*:\s*"tool_result"/.test(head))
        continue;
    }
    const r = parse(buf);
    if (!r) continue;
    if (r.type === "session_meta") {
      const meta = r.payload;
      if (
        (meta?.id ?? meta?.session_id) !== link.id ||
        !sameDirectory(meta.cwd, link.cwd)
      )
        throw Error("Session mismatch");
      codex = true;
      continue;
    }
    // Codex appends rollback markers. Remove abandoned turns from both
    // the in-flight match and the set of offsets used for later searches.
    if (
      codex &&
      !wanted &&
      r.type === "event_msg" &&
      r.payload?.type === "thread_rolled_back"
    ) {
      const count = r.payload.num_turns;
      if (
        !truncate ||
        !Number.isSafeInteger(count) ||
        count < 1 ||
        count > turns.length
      )
        throw Error("Unknown rollback span");
      truncate(turns.splice(-count)[0]);
      continue;
    }
    const msg = logMessage(r, link, codex);
    if (codex && !wanted && msg?.field === "prompt") turns.push(offset);
    if (
      msg &&
      (!wanted || wanted.has(offset)) &&
      accept(msg, [offset, buf.length, codex])
    )
      break;
  }
}

// The two agent stores put JSON messages under a protobuf conversation root.
// Follow only the repeated message field and its earlier conversation
// checkpoints. A scan of the whole blob table would also expose other branches.
function* fields(data, number) {
  let i = 0;
  function integer() {
    let n = 0;
    for (let shift = 0; shift < 64 && i < data.length; shift += 7) {
      const b = data[i++];
      n += (b & 127) * 2 ** shift;
      if (b < 128) return n;
    }
    return NaN;
  }
  while (i < data.length) {
    const tag = integer();
    if (!tag) return;
    switch (tag & 7) {
      case 0:
        integer();
        break;
      case 1:
        i += 8;
        break;
      case 2: {
        const size = integer();
        if (!(size >= 0) || i + size > data.length) return;
        if (tag >>> 3 === number) yield data.subarray(i, i + size);
        i += size;
        break;
      }
      case 5:
        i += 4;
        break;
      default:
        return;
    }
  }
}

function* messageRefs(root, blob) {
  const seen = new Set(),
    pending = [root];
  const id = (bytes) => (bytes.length === 32 ? bytes.toString("hex") : null);
  while (pending.length) {
    const key = pending.pop();
    if (!key || seen.has(key)) continue;
    seen.add(key);
    const node = blob(key);
    if (!node) continue;
    for (const ref of fields(node, 1)) {
      const message = id(ref);
      if (message && !seen.has(message)) {
        seen.add(message);
        yield message;
      }
    }
    for (const ref of fields(node, 8)) {
      const checkpoint = blob(id(ref));
      if (!checkpoint) continue;
      for (const link of fields(checkpoint, 1))
        for (const part of fields(link, 1)) {
          const state = blob(id(part));
          if (state)
            for (const prior of fields(state, 10)) pending.push(id(prior));
        }
    }
  }
}

function databaseRows(file, link, select, accept) {
  const grok = file.endsWith(".sqlite");
  // A closed WAL database needs no locks or sidecars. Active writers need
  // normal SQLite locking so committed WAL pages remain visible. The caller
  // verifies the main file and WAL revisions again before accepting a result.
  const url = pathToFileURL(file);
  const active = walRevision(file) || regular(file + "-journal");
  url.search = active ? "?mode=ro" : "?mode=ro&immutable=1";
  const db = new DatabaseSync(url.href, { readOnly: true });
  try {
    db.exec(
      "PRAGMA busy_timeout=50; PRAGMA trusted_schema=OFF; PRAGMA query_only=ON; PRAGMA cache_size=-192;",
    );
    const root = db
      .prepare(
        grok
          ? "SELECT json_extract(value,'$.latestRootBlobIdHex') AS root FROM ItemTable WHERE key='agentHost:sessionManifest' AND json_extract(value,'$.sessionId')=?"
          : "SELECT json_extract(CAST(unhex(value) AS TEXT),'$.latestRootBlobId') AS root FROM meta WHERE key='0' AND json_extract(CAST(unhex(value) AS TEXT),'$.agentId')=?",
      )
      .get(link.id)?.root;
    if (!/^[\da-f]{64}$/i.test(root ?? "")) return;
    const read = db.prepare(
      grok
        ? "SELECT value AS data FROM cursorDiskKV WHERE key='agentKv:blob:'||? AND length(value)<=? AND substr(value,1,14)<>CAST('{\"role\":\"tool\"' AS BLOB)"
        : 'SELECT data FROM blobs WHERE id=? AND length(data)<=? AND substr(data,1,14)<>CAST(\'{"role":"tool"\' AS BLOB)',
    );
    const blob = (id) => {
      const bytes = id && read.get(id, maxRecord)?.data;
      return bytes && Buffer.from(bytes.buffer, bytes.byteOffset, bytes.length);
    };
    for (const ref of select
      ? select.map((item) => item.ref)
      : messageRefs(root, blob)) {
      const bytes = blob(ref);
      if (!bytes || bytes[0] !== 123) continue;
      const msg = visible(parse(bytes), true);
      if (msg && accept(msg, ref)) break;
    }
  } finally {
    db.close();
  }
}

export async function readMessages(
  file,
  link,
  select,
  accept,
  signal,
  truncate,
) {
  signal?.throwIfAborted();
  if (/\.(db|sqlite)$/.test(file)) databaseRows(file, link, select, accept);
  else await logRows(file, link, select, accept, signal, truncate);
}
