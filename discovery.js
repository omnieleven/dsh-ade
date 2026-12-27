import { createHash } from "node:crypto";
import { homedir, tmpdir } from "node:os";
import { isAbsolute, join, normalize, sep } from "node:path";
import { watch, watchFile, unwatchFile } from "node:fs";
import { stat } from "node:fs/promises";
import { withPeer, providers } from "./acp.js";
import { bindingType, hostTitleNormalizer } from "./records.js";
import { discoveryWorkspace } from "./workspace.js";

const digest = (...parts) =>
  createHash("sha256").update(JSON.stringify(parts)).digest("hex");
// Several profiles can point at the same adapter and native UUID store.
const identity = (provider, id) =>
  digest(
    /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(id)
      ? (providers[provider]?.command ?? provider)
      : provider,
    id,
  );
const inside = (p, base) => p === base || p.startsWith(base + sep);
const titleType = "plugin:dsh-ade/title";

// The initial discovery title was written inside the empty first turn, or
// immediately after it on older hosts. A later DSH rename is a local override.
export function linkedTitle(owner, events) {
  const binding = events.findLast(
    (e) => e.type === bindingType && e.data.owner === owner,
  );
  if (!binding?.data.linked) return;
  const title = events.findLast((e) => e.type === "session/title");
  if (!title || title.data.source?.kind !== "user") return;
  const mark = events.findLast(
    (e) => e.type === titleType && e.data.owner === owner,
  );
  if (mark) {
    if (
      mark.data.titleSeq !== title.seq ||
      mark.data.bindingSeq !== binding.seq
    )
      return;
  } else {
    if (events.find((e) => e.type === "session/title") !== title) return;
    const start = events.findIndex((e) => e.type === "turn/start");
    if (
      start < 0 ||
      events[start + 1] !== binding ||
      !(
        events[start + 2] === title ||
        (events[start + 2]?.type === "turn/end" && events[start + 3] === title)
      )
    )
      return;
  }
  return {
    ...binding.data,
    bindingSeq: binding.seq,
    titleSeq: title.seq,
    title: title.data.title,
  };
}

export async function refreshTitle(ctx, write, link, title, enabled) {
  const { owner, cwd, provider } = link;
  const permitted = () =>
    enabled() && !ctx.workspaceRegistry.archivedSessionIds?.includes(owner);
  if (!title || title === link.title || !permitted()) return;
  const session =
    ctx.sessions.get(owner) ??
    (await ctx.sessionController.resolveAgent(owner)).agent?.session;
  if (
    !session ||
    session.header.cwd !== cwd ||
    session.header.agentPreset !== provider ||
    session.id !== owner ||
    !permitted()
  )
    return;
  // Recheck after resolving a cold session. A user may have renamed it while
  // the agent was listing its conversations.
  const current = linkedTitle(owner, session.snapshotEvents());
  if (
    !current ||
    current.titleSeq !== link.titleSeq ||
    current.bindingSeq !== link.bindingSeq ||
    current.id !== link.id ||
    current.provider !== provider ||
    current.cwd !== cwd
  )
    return;
  const accepted = ctx.sessionTitle.rename(session, title);
  write(session, titleType, {
    owner,
    bindingSeq: link.bindingSeq,
    titleSeq: accepted.eventSeq,
  });
  // Cold @ suggestions use the persisted projection, not the live session.
  const cache = ctx.get?.("sessionProjectionCache");
  if (cache?.write) await cache.write(session);
  else await ctx.sessions.flush(session);
}

export function candidate(entry) {
  if (
    entry?.archived === true ||
    entry?.parentSessionId ||
    typeof entry?.sessionId !== "string" ||
    !/^\S+$/.test(entry.sessionId) ||
    typeof entry.cwd !== "string" ||
    !isAbsolute(entry.cwd) ||
    typeof entry.title !== "string"
  )
    return;
  const cwd = normalize(entry.cwd);
  if (
    [
      tmpdir(),
      "/tmp",
      "/private/tmp",
      "/private/var/folders",
      join(homedir(), ".dsh"),
      ...(process.env.DSH_HOME ? [process.env.DSH_HOME] : []),
    ].some((base) => inside(cwd, base))
  )
    return;
  let title = entry.title.trim();
  if (title.startsWith("{") || title.startsWith("```")) {
    try {
      title = JSON.parse(title.replace(/^```(?:json)?\s*|\s*```$/gi, "")).title;
    } catch {
      return;
    }
  }
  if (typeof title !== "string") return;
  title = title.replace(/\s+/g, " ").trim().slice(0, 100);
  if (!title || /^(?:untitled|new (?:chat|session))$/i.test(title)) return;
  return {
    id: entry.sessionId,
    cwd,
    title,
    updatedAt: Date.parse(entry.updatedAt) || 0,
  };
}

export async function enumerate(peer) {
  if (!peer.cap.loadSession || !peer.cap.sessionCapabilities?.list) return [];
  const rows = new Map(),
    seen = new Set();
  let cursor;
  do {
    const page = await peer.rpc.listSessions({ cursor });
    for (const entry of page.sessions) {
      const row = candidate(entry);
      if (row) rows.set(row.id, row);
    }
    cursor = page.nextCursor;
    if (!cursor || seen.has(cursor)) break;
    seen.add(cursor);
  } while (true);
  return [...rows.values()].sort((a, b) => a.updatedAt - b.updatedAt);
}

// No transcript, ACP load, new agent prompt or external permission request.
// DSH hides blank sessions. A closed, zero-step turn marks this local link.
async function link(ctx, write, provider, row, sid) {
  const workspace = await discoveryWorkspace(ctx.workspaceRegistry, row.cwd);
  const { sessionId } = await ctx.sessionController.create({
    sessionId: sid,
    cwd: row.cwd,
    agentPreset: provider,
  });
  if (sessionId !== sid) return;
  const session = ctx.agents.get(sid)?.session;
  if (
    !session ||
    session.header.agentPreset !== provider ||
    session.header.cwd !== row.cwd ||
    session
      .snapshotEvents()
      .some((e) => e.type === "turn/start" || e.type === bindingType)
  )
    return;
  session.append("turn/start", { turn: 1 });
  try {
    write(session, bindingType, {
      owner: sid,
      provider,
      cwd: row.cwd,
      id: row.id,
      linked: true,
    });
    // DSH checkpoints the title used by cold @ suggestions at turn end.
    ctx.sessionTitle.rename(session, row.title);
  } finally {
    session.append("turn/end", { turn: 1, reason: { kind: "completed" } });
  }
  await ctx.sessions.flush(session);
  await workspace?.attachSession(sid);
}

// Watch for hints only. ACP remains the authority for membership and titles.
export function sessionStore(
  id,
  provider,
  env = process.env,
  home = homedir(),
) {
  if (provider.sessionDirectory === false) return;
  const root = (key, fallback) => {
    const value = provider.env?.[key] || env[key];
    return value && isAbsolute(value) ? value : join(home, fallback);
  };
  switch (id) {
    case "ade-codex":
      return (
        provider.sessionDirectory ||
        join(root("CODEX_HOME", ".codex"), "sessions")
      );
    case "ade-claude":
      return (
        provider.sessionDirectory ||
        join(root("CLAUDE_CONFIG_DIR", ".claude"), "projects")
      );
    case "ade-codebuddy":
      return provider.sessionDirectory || join(home, ".codebuddy", "projects");
    default:
      return provider.sessionDirectory;
  }
}

// One queue for all adapters. Keep changes received during enumeration, but
// cap repeat launches for busy stores and never wait for a quiet transcript.
export function discoveryQueue(
  scan,
  warn,
  {
    settle = 2500,
    cooldown = 60000,
    repair = 3600000,
    fallback = 300000,
    indexInterval = 2000,
  } = {},
) {
  const jobs = new Map();
  const controller = new AbortController();
  let running = false,
    timer;
  function schedule() {
    if (running || controller.signal.aborted || !jobs.size) return;
    clearTimeout(timer);
    const at = Math.min(...Array.from(jobs.values(), (j) => j.at));
    timer = setTimeout(drain, Math.max(0, at - Date.now())).unref();
  }
  async function drain() {
    if (controller.signal.aborted) return;
    running = true;
    const now = Date.now();
    const batch = [];
    for (const [id, job] of jobs) {
      if (job.at > now) continue;
      batch.push(id);
      // A directory replacement may silently orphan a watch.
      if (now >= job.rearm) job.listen();
      job.next = now + cooldown;
      job.nextTitle = now + Math.min(10000, cooldown);
      job.at = job.rearm;
    }
    try {
      if (batch.length) await scan(batch, controller.signal);
    } catch {
      if (!controller.signal.aborted)
        warn("Unable to enumerate local session links");
    } finally {
      running = false;
      schedule();
    }
  }
  function add(id, path, delay, titleIndex) {
    const job = { next: 0, at: Date.now() + delay, listen };
    jobs.set(id, job);
    function hint(next) {
      if (controller.signal.aborted) return;
      const at = Math.max(Date.now() + settle, next);
      if (at >= job.at) return;
      job.at = at;
      schedule();
    }
    // A rename alone can update the Codex title index outside sessions/.
    // Observe only its file metadata, including creation and replacement.
    if (titleIndex) {
      const changed = () => hint(job.nextTitle ?? 0);
      watchFile(
        titleIndex,
        { persistent: false, interval: indexInterval },
        changed,
      );
      job.unwatch = () => unwatchFile(titleIndex, changed);
    }
    function failed() {
      job.watcher?.close();
      job.watcher = undefined;
      if (controller.signal.aborted) return;
      job.rearm = Date.now() + fallback;
      job.at = Math.min(job.at, job.rearm);
      if (!job.warned)
        warn(
          "Session notifications unavailable for " +
            id +
            "; using periodic discovery",
        );
      job.warned = true;
      schedule();
    }
    function listen() {
      job.watcher?.close();
      job.rearm = Date.now() + (path ? repair : fallback);
      if (!path) return;
      try {
        job.watcher = watch(
          path,
          { recursive: true, persistent: false },
          (_, file) => {
            // Ignore directory churn, lock files and SQLite sidecars created by readers.
            if (file && !/\.(?:jsonl(?:\.zst)?|json|db|sqlite)$/i.test(file))
              return;
            hint(job.next);
          },
        );
        job.watcher.on("error", failed);
        job.warned = false;
      } catch {
        failed();
      }
    }
    listen();
    schedule();
  }
  function stop() {
    controller.abort();
    clearTimeout(timer);
    for (const job of jobs.values()) {
      job.watcher?.close();
      job.unwatch?.();
    }
    jobs.clear();
  }
  return { add, stop };
}

export function installDiscovery(ctx, config, enabled, write, importing) {
  if (!config.autoDiscover) return;
  ctx.inject(
    [
      "sessionController",
      "sessions",
      "sessionQuery",
      "workspaceRegistry",
      "sessionTitle",
    ],
    (child) => {
      const scanned = new Set(),
        bound = new Map(),
        titles = new Map();
      const normalizer = hostTitleNormalizer().catch(() => undefined);
      child.on("workspace/session-deleted", ({ sessionIds }) => {
        // Keep the identity reserved for this scan lifetime so a concurrent
        // session/list cannot immediately recreate a deleted link.
        for (const id of sessionIds) {
          scanned.delete(id);
          titles.delete(id);
        }
      });

      const remember = (session, e) => {
        if (e.type === bindingType && e.data.owner === session.id) {
          const key = identity(e.data.provider, e.data.id);
          // If several sessions refer to the same native conversation,
          // never guess which local title to change.
          if (!bound.has(key)) bound.set(key, session.id);
          else if (bound.get(key) !== session.id) bound.set(key, null);
        }
      };
      child.on("session/event", (session, event) => {
        remember(session, event);
        if (
          event.type === bindingType ||
          event.type === "session/title" ||
          event.type === titleType
        ) {
          scanned.delete(session.id);
          titles.delete(session.id);
        }
      });
      async function scan(batch, signal) {
        const on = () => !signal.aborted && config.autoDiscover.get();
        const normalizeTitle = await normalizer;
        const limit = child.sessionTitle.config?.maxTitleBytes;
        const records = await child.sessionQuery.listSessions(signal);
        const existing = new Set(records.map((r) => r.header.id));
        for (const { header } of records) {
          if (!on()) return;
          // Older sessions may have several bindings under a native preset.
          // Keep only binding hashes and title metadata. Never retain messages.
          if (scanned.has(header.id)) continue;
          const live = child.sessions.get(header.id);
          try {
            const events = live
              ? live.snapshotEvents()
              : (await child.sessionQuery.readSession(header.id)).events;
            for (const e of events) remember(header, e);
            const title = linkedTitle(header.id, events);
            if (title) titles.set(header.id, title);
            scanned.add(header.id);
          } catch {
            if (header.agentPreset?.startsWith("ade-"))
              throw Error("Could not verify existing links");
          }
        }
        for (const provider of batch) {
          if (!on()) return;
          try {
            const timeout = AbortSignal.any([
              signal,
              AbortSignal.timeout(60000),
            ]);
            const rows = await withPeer(
              providers[provider],
              homedir(),
              timeout,
              enumerate,
            );
            const exclude = new Set(providers[provider].excludeSessionIds);
            for (const row of rows) {
              if (exclude.has(row.id)) continue;
              if (!on() || !enabled().includes(provider)) break;
              const id = identity(provider, row.id);
              const sid = "session-" + id.slice(0, 32);
              const prior = titles.get(bound.get(id));
              if (
                prior &&
                prior.id === row.id &&
                prior.provider === provider &&
                prior.cwd === row.cwd &&
                existing.has(prior.owner) &&
                normalizeTitle &&
                limit
              ) {
                try {
                  await refreshTitle(
                    child,
                    write,
                    prior,
                    normalizeTitle(row.title, limit),
                    () => on() && enabled().includes(provider),
                  );
                } catch {
                  child.logger.warn(
                    "Unable to update a linked title for " + provider,
                  );
                }
                continue;
              }
              if (
                existing.has(sid) ||
                bound.has(id) ||
                !(await stat(row.cwd).catch(() => null))?.isDirectory()
              )
                continue;
              if (!on() || bound.has(id) || !enabled().includes(provider))
                continue;
              importing.add(sid);
              try {
                await link(child, write, provider, row, sid);
                scanned.delete(sid);
              } catch {
                child.logger.warn("Unable to link a session for " + provider);
              } finally {
                importing.delete(sid);
              }
            }
          } catch {
            if (on())
              child.logger.warn("Session listing unavailable for " + provider);
          }
        }
      }
      let queue, previous;
      function configure(delay) {
        const ids = config.autoDiscover.get() ? enabled() : [];
        const key = JSON.stringify(ids);
        if (key === previous) return;
        previous = key;
        queue?.stop();
        queue = discoveryQueue(scan, (message) => child.logger.warn(message));
        for (const id of ids) {
          const dir = sessionStore(id, providers[id]);
          const index =
            id === "ade-codex" && dir && !providers[id].sessionDirectory
              ? join(dir, "..", "session_index.jsonl")
              : undefined;
          queue.add(id, dir, delay, index);
        }
      }
      // Volatile settings updates are scoped to the plugin's loader context.
      const off = ctx.on("loader/volatile-update", () => configure(2000));
      child.effect(() => () => {
        off();
        queue?.stop();
      });
      configure(5000);
    },
  );
}
