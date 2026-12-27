// One worker per opted-in host. Cache only small membership filters and source
// locations. Every snippet must come from a fresh read of the same revision.
import { serialize, deserialize } from "node:v8";
import { caseFold } from "unicode-case-folding";
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync, renameSync } from "node:fs";
import { setImmediate as yieldTurn } from "node:timers/promises";
import { locateSources, readMessages, revision } from "./search-sources.js";

const maxBytes = 24 * 1024 * 1024;

// Fingerprints of one- to three-unit substrings quickly reject unrelated
// messages, including for short CJK queries. Collisions cost a read, not a hit.
function grams(bits, text, add) {
  const n = bits.length * 8;
  for (let i = 0; i < text.length; i++) {
    let hash = 0;
    for (let j = i; j < Math.min(i + 3, text.length); j++) {
      hash = Math.imul(hash, 65599) + text.charCodeAt(j) + 1;
      const mix = Math.imul(hash ^ (hash >>> 16), 0x9e3779b1);
      const a = (mix >>> 0) % n,
        b = (Math.imul(mix ^ (mix >>> 16), 0x85ebca6b) >>> 0) % n;
      if (add) {
        bits[a >>> 3] |= 1 << (a & 7);
        bits[b >>> 3] |= 1 << (b & 7);
      } else if (
        !(bits[a >>> 3] & (1 << (a & 7))) ||
        !(bits[b >>> 3] & (1 << (b & 7)))
      )
        return false;
    }
  }
  return true;
}

// Match the 0.4 sidebar's term semantics without importing a private DSH
// provider. Keep display text separate from its Unicode search form.
const clean = (text) =>
  text
    .normalize("NFC")
    .replace(/[\s\0]+/gu, " ")
    .trim();
// Compatibility folding is per code point so that substrings remain
// searchable and highlight positions can be recovered after expansion.
const chars = new Map();
function fold(text) {
  if (!/[^\x00-\x7f]/u.test(text)) return text.toLowerCase();
  let start = 0,
    position = 0,
    out = "";
  for (const ch of text) {
    let value = chars.get(ch);
    if (value === undefined) {
      value = caseFold(ch.normalize("NFKC"));
      if (chars.size < 16384) chars.set(ch, value);
    }
    if (value !== ch) {
      out += text.slice(start, position) + value;
      start = position + ch.length;
    }
    position += ch.length;
  }
  return start ? out + text.slice(start) : text;
}
function terms(query) {
  const parts = clean(query).match(/"[^"]*"?|\S+/gu) ?? [];
  const words = parts.map((part) =>
    fold(part.startsWith('"') ? part.slice(1).replace(/"$/, "").trim() : part),
  );
  return [...new Set(words.filter(Boolean))];
}
function excerpt({ field, time }, query, text, folded) {
  const hits = [];
  for (const word of query) {
    const start = folded.indexOf(word);
    if (start < 0) return;
    hits.push({ start, end: start + word.length });
  }
  hits.sort((a, b) => a.start - b.start);
  // Expanding characters such as ß change the offsets of later words.
  // Track only the requested endpoints, never a map of the entire message.
  if (folded.length !== text.length) {
    const offsets = hits
      .flatMap((hit) => [
        { hit, at: hit.start, key: "start" },
        { hit, at: hit.end - 1, key: "end" },
      ])
      .sort((a, b) => a.at - b.at);
    let x = 0,
      y = 0,
      i = 0;
    for (const c of text) {
      y += fold(c).length;
      while (i < offsets.length && offsets[i].at < y) {
        const { hit, key } = offsets[i++];
        hit[key] = key === "start" ? x : x + c.length;
      }
      if (i === offsets.length) break;
      x += c.length;
    }
  }
  let from = Math.max(0, hits[0].start - 52);
  let to = Math.min(text.length, Math.max(from + 160, hits[0].end));
  if (from && /[\uDC00-\uDFFF]/.test(text[from])) from--;
  if (to < text.length && /[\uDC00-\uDFFF]/.test(text[to])) to++;
  const highlights = [];
  for (const { start, end } of hits) {
    if (start >= to) break;
    const prev = highlights.at(-1);
    if (prev && start - from < prev.end)
      prev.end = Math.max(prev.end, Math.min(to, end) - from);
    else
      highlights.push({ start: start - from, end: Math.min(to, end) - from });
  }
  return { field, time, snippet: text.slice(from, to), highlights };
}

export function createIndex(budget = maxBytes, saved) {
  const entries = saved ? deserialize(saved) : new Map();
  let used = 0;
  for (const row of entries.values()) used += row.bytes;
  let dirty = false;
  function forget(key) {
    const entry = entries.get(key);
    if (entry) {
      used -= entry.bytes;
      entries.delete(key);
      dirty = true;
    }
  }
  async function lookup(file, link, query, fields, signal) {
    const key = createHash("sha256")
      .update(JSON.stringify([file, link.id, link.cwd]))
      .digest("hex");
    const stamp = revision(file),
      current = entries.get(key);
    let hit;
    function check(msg, _ref, text = clean(msg.text), folded = fold(text)) {
      if (query && fields.includes(msg.field))
        hit = excerpt(msg, query, text, folded);
      return !!hit;
    }
    if (current?.stamp === stamp) {
      if (!query) return;
      const candidates = current.rows.filter(
        (row) =>
          fields.includes(row.field) &&
          query.every((term) => grams(row.bits, term, false)),
      );
      if (!candidates.length) return;
      await readMessages(file, link, candidates, check, signal);
    } else {
      forget(key);
      const rows = [];
      let bytes = 256,
        matchedAt;
      await readMessages(
        file,
        link,
        null,
        (msg, ref) => {
          const text = clean(msg.text),
            folded = fold(text);
          if (!hit && check(msg, ref, text, folded)) matchedAt = ref[0];
          const size = Math.min(32768, 32 + 2 * msg.text.length);
          bytes += size + 160;
          if (used + bytes > budget) return;
          const bits = new Uint8Array(size);
          grams(bits, folded, true);
          rows.push({ field: msg.field, ref, bits });
        },
        signal,
        (offset) => {
          if (matchedAt >= offset) hit = undefined;
          while (rows.length && rows.at(-1).ref[0] >= offset)
            bytes -= rows.pop().bits.byteLength + 160;
        },
      );
      if (revision(file) !== stamp) return;
      // Keep the newest sources first. Large histories are still searched
      // in full, even when their filters would not fit the memory budget.
      if (used + bytes <= budget) {
        entries.set(key, { stamp, rows, bytes });
        used += bytes;
        dirty = true;
      }
      return hit;
    }
    if (hit && revision(file) === stamp) return hit;
  }
  async function search(
    { links, query = "", limit = 20, fields = ["prompt", "response"] },
    signal,
  ) {
    signal.throwIfAborted();
    const groups = new Map();
    for (const link of links) {
      if (!groups.has(link.root)) groups.set(link.root, new Set());
      groups.get(link.root).add(link.id);
    }
    const byRoot = new Map();
    for (const [root, ids] of groups) {
      try {
        byRoot.set(root, locateSources(root, ids));
      } catch {}
    }
    const results = [];
    const needle = query ? terms(query) : null;
    if (needle?.length === 0) return [];
    let checked = 0;
    for (const link of links) {
      if (++checked % 8 === 0) await yieldTurn();
      signal.throwIfAborted();
      const file = byRoot.get(link.root)?.get(link.id);
      if (!file) continue;
      try {
        const hit = await lookup(file, link, needle, fields, signal);
        if (hit) results.push({ sessionId: link.sessionId, ...hit });
        if (results.length >= limit) break;
      } catch {
        // A locked, moved or unsupported store must not break native search.
        signal.throwIfAborted();
      }
    }
    return results;
  }
  return {
    search,
    bytes: () => used,
    snapshot: () => (dirty ? serialize(entries) : null),
  };
}

// Use a private, short-lived file so the host never receives a large index
// over IPC. Only fingerprints and locators may cross the worker lifetime.
if (import.meta.main && process.send) {
  const cache = process.argv[2];
  let index,
    queue = Promise.resolve();
  try {
    index = createIndex(maxBytes, readFileSync(cache));
  } catch {
    index = createIndex();
  }
  const jobs = new Map();
  process.on("disconnect", () => process.exit(0));
  process.on("message", async ({ id, request, freeze }) => {
    if (freeze) {
      await queue;
      if (jobs.size || !process.connected) return;
      try {
        const data = index.snapshot();
        if (data) {
          writeFileSync(cache + ".tmp", data, { mode: 0o600 });
          renameSync(cache + ".tmp", cache);
        }
      } catch {}
      process.send({ idle: true });
      return;
    }
    if (!request) {
      jobs.get(id)?.abort();
      return;
    }
    const job = new AbortController();
    jobs.set(id, job);
    queue = queue
      .then(() => index.search(request, job.signal))
      .catch(() => [])
      .then((items) => {
        jobs.delete(id);
        if (!job.signal.aborted && process.connected)
          process.send({ id, items });
      });
  });
}
