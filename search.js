import { fork } from "node:child_process";
import { homedir, tmpdir } from "node:os";
import { mkdtempSync, rmSync } from "node:fs";
import { isAbsolute, join } from "node:path";
import { providers, executable } from "./providers.js";
import { sessionStore } from "./discovery.js";
import { bindingType } from "./records.js";

// A short-lived process isolates parsing, SQLite allocations and I/O from
// DSH. It receives only approved locators and the query, never provider env.
export function searchReader(idleMs = 20000) {
  let child,
    timer,
    warmup,
    dir,
    next = 0;
  const pending = new Map();
  function stop() {
    clearTimeout(timer);
    const was = child;
    child = undefined;
    was?.kill();
    for (const finish of pending.values()) finish([]);
  }
  function close() {
    stop();
    if (dir) {
      process.off("exit", close);
      try {
        rmSync(dir, { recursive: true, force: true });
      } catch {}
      dir = undefined;
    }
  }
  function start() {
    if (!dir) {
      dir = mkdtempSync(join(tmpdir(), "ade-search-"));
      process.once("exit", close);
    }
    const proc = fork(
      new URL("./search-worker.js", import.meta.url),
      [join(dir, "filters")],
      {
        execPath:
          (process.versions.electron && executable("node")) || process.execPath,
        execArgv: ["--max-semi-space-size=2"],
        cwd: homedir(),
        env: { ELECTRON_RUN_AS_NODE: "1", SystemRoot: process.env.SystemRoot },
        stdio: ["ignore", "ignore", "ignore", "ipc"],
      },
    );
    child = proc;
    const failed = () => {
      if (child === proc) close();
    };
    proc.on("exit", failed).on("error", failed).on("disconnect", failed);
    proc.on("message", (m) => {
      if (child !== proc) return;
      if (m.idle) {
        if (!pending.size) stop();
        return;
      }
      pending.get(m.id)?.(m.items);
    });
  }
  async function search(request, signal) {
    signal.throwIfAborted();
    if (!request.links.length) return [];
    // A foreground query reuses completed filters without waiting for a
    // background pass over unrelated sources.
    if (request.query) warmup?.();
    else if (pending.size) return [];
    clearTimeout(timer);
    if (!child) start();
    const id = ++next;
    return new Promise((resolve) => {
      const cancel = () => {
        if (child?.connected) child.send({ id });
        finish([]);
      };
      function finish(items) {
        if (warmup === cancel) warmup = undefined;
        signal.removeEventListener("abort", cancel);
        pending.delete(id);
        if (child && !pending.size) {
          timer = setTimeout(
            () => child?.connected && child.send({ freeze: true }),
            request.query ? idleMs : 300,
          ).unref();
        }
        resolve(items);
      }
      if (!request.query) warmup = cancel;
      signal.addEventListener("abort", cancel, { once: true });
      pending.set(id, finish);
      child.send({ id, request });
    });
  }
  return { search, close };
}

// No new discovery authority. A row needs an owner-matched binding, a current
// DSH header, an enabled provider and a local store for that same provider.
export function searchCatalog(ctx, config, enabled, reader = searchReader()) {
  const known = new Map();
  const on = () => config.searchLinked?.get() === true;
  function remember(header, event) {
    if (event.type !== bindingType || event.data?.owner !== header.id) return;
    const { id, provider, cwd } = event.data;
    if (
      provider === header.agentPreset &&
      typeof id === "string" &&
      cwd &&
      cwd === header.cwd &&
      /^[\w-]{1,192}$/.test(id)
    )
      known.set(header.id, { id, cwd, provider, createdAt: header.createdAt });
    else known.delete(header.id);
  }
  function allowed(b) {
    return (
      b &&
      enabled(b.provider) &&
      !providers[b.provider]?.excludeSessionIds?.includes(b.id)
    );
  }
  async function search(q, signal) {
    if (
      !on() ||
      q.eventSeq ||
      q.eventTime ||
      (q.scope && !["global", "workspace"].includes(q.scope.kind))
    )
      return [];
    const fields = (q.fields ?? ["prompt", "response"]).filter(
      (f) => f === "prompt" || f === "response",
    );
    if (!fields.length) return [];
    const include = q.includeSessionIds && new Set(q.includeSessionIds);
    const exclude = new Set(q.excludeSessionIds);
    const service = ctx.get("sessionQuery");
    if (!service) return [];
    const sessions = await service.listSessions(signal);
    const records = new Map(),
      links = [];
    for (const { header: h } of sessions) {
      signal.throwIfAborted();
      const { id: sessionId, cwd, createdAt, parentSession } = h;
      if (
        !cwd ||
        exclude.has(sessionId) ||
        (include && !include.has(sessionId)) ||
        (q.authorize && !q.authorize(sessionId)) ||
        (q.scope?.kind === "workspace" && !q.scope.paths.includes(cwd)) ||
        (q.origins && !q.origins.includes(h.origin ?? null)) ||
        (q.parentSessions &&
          !q.parentSessions.includes(parentSession ?? null)) ||
        createdAt < (q.createdAt?.from ?? 0) ||
        createdAt > (q.createdAt?.to ?? Infinity)
      )
        continue;
      let b = known.get(sessionId);
      if (!b && h.agentPreset?.startsWith("ade-") && enabled(h.agentPreset)) {
        try {
          const row = await service.readSession(sessionId);
          if (
            row.session.id !== sessionId ||
            row.session.cwd !== cwd ||
            row.session.createdAt !== createdAt
          )
            continue;
          for (const e of row.events) remember(h, e);
          b = known.get(sessionId);
        } catch {
          continue;
        }
      }
      if (
        !allowed(b) ||
        b.cwd !== cwd ||
        b.createdAt !== createdAt ||
        h.agentPreset !== b.provider
      )
        continue;
      const provider = providers[b.provider];
      if (!provider || provider.sessionDirectory === false) continue;
      let root = sessionStore(b.provider, provider);
      if (!root && b.provider === "ade-cursor")
        root = join(homedir(), ".cursor", "acp-sessions");
      if (!root && b.provider === "ade-grok") {
        const home = provider.env?.GROK_HOME || process.env.GROK_HOME;
        if (home && isAbsolute(home))
          root = join(home, "agent-host", "sessions");
      }
      if (!root) continue;
      links.push({ sessionId, cwd, createdAt, id: b.id, root });
      records.set(sessionId, { h, b });
    }
    if (!on() || !links.length) return [];
    links.sort((a, b) => b.createdAt - a.createdAt);
    const hits = await reader.search(
      { links, query: q.query.trim(), limit: q.limit, fields },
      signal,
    );
    signal.throwIfAborted();
    if (!on()) return [];
    const result = [];
    for (const { sessionId, ...match } of hits) {
      if (!records.has(sessionId)) continue;
      const { h, b } = records.get(sessionId);
      if (!allowed(b) || known.get(sessionId) !== b) continue;
      // The current DSH label can differ from the external session title.
      const projections = ctx.get("sessionProjections");
      const session = ctx.get("sessions")?.get?.(sessionId);
      const title = (
        session
          ? projections?.getProjections?.(session, ["title"])
          : projections?.getProjectionsFromCache?.(h, ["title"])
      )?.values?.title;
      result.push({
        sessionId,
        title: title ?? undefined,
        cwd: h.cwd,
        createdAt: h.createdAt,
        parentSession: h.parentSession,
        match: { ...match, seq: null, time: match.time ?? h.createdAt },
      });
    }
    return result;
  }
  return {
    remember,
    search,
    forget: (id) => known.delete(id),
    close: () => {
      known.clear();
      reader.close();
    },
  };
}

// DSH has one search provider and no extra-source registration point. Decorate
// its public stream for the lifetime of the plugin, leaving persistence and
// single-event lookup untouched. Do not manufacture DSH events for ACP rows.
function decorate(ctx, service, key, wrap) {
  const method = service[key];
  if (typeof method !== "function" || Object.hasOwn(service, key)) return;
  const fn = wrap(method.bind(service));
  ctx.effect(() => {
    service[key] = fn;
    return () => {
      if (Object.getOwnPropertyDescriptor(service, key)?.value === fn)
        delete service[key];
    };
  });
}

export function mergeStream(original, supplemental, access) {
  return async function* (q, opts) {
    const seen = new Set(q.excludeSessionIds);
    let room = q.limit;
    for await (const frame of original(q, opts)) {
      if (frame.type === "matches") {
        for (const item of frame.items) seen.add(item.sessionId);
        room -= frame.items.length;
        yield frame;
        continue;
      }
      // The native sidebar authorizes each returned ID before delivery.
      // The native session_search tool supplies a workspace, never a global
      // grant. A mention-only caller must use the scoped ADE tool instead.
      const sidebar =
        opts?.preferContentExcerpt === true &&
        q.requireCwd &&
        q.origins?.includes(null);
      const policy = access();
      const tool =
        q.scope?.kind === "workspace" && ["workspace", "all"].includes(policy);
      if (
        (!sidebar && !tool) ||
        !Number.isSafeInteger(room) ||
        room < 0 ||
        (!room && frame.hasMore)
      ) {
        yield frame;
        return;
      }
      const extra = await supplemental(
        { ...q, excludeSessionIds: [...seen], limit: room + 1 },
        opts?.signal,
      );
      if (!sidebar && policy !== access()) {
        yield frame;
        return;
      }
      if (room && extra.length)
        yield { type: "matches", items: extra.slice(0, room) };
      yield { ...frame, hasMore: frame.hasMore || extra.length > room };
      return;
    }
  };
}

export function installSearch(ctx, config, enabled) {
  const on = () => config.searchLinked?.get() === true;
  const access = () => config.historyAccess?.get();
  const catalog = searchCatalog(ctx, config, enabled);
  const lifetime = new AbortController();
  async function search(q, signal) {
    if (!on() || signal?.aborted || lifetime.signal.aborted) return [];
    const stop = AbortSignal.any([
      lifetime.signal,
      AbortSignal.timeout(q.query ? 10000 : 120000),
      ...(signal ? [signal] : []),
    ]);
    try {
      return await catalog.search(q, stop);
    } catch {
      signal?.throwIfAborted();
      return [];
    }
  }
  ctx.inject(["sessionSearch"], (child) => {
    decorate(child, child.sessionSearch, "stream", (original) => {
      const merged = mergeStream(original, search, access);
      return (query, options) =>
        on() ? merged(query, options) : original(query, options);
    });
  });
  // 0.3 has a unary endpoint and applies remote permissions inside it. Recheck
  // them on every extra hit before it leaves this host.
  ctx.inject(["sessionController", "remoteAccess"], (child) => {
    const api = child.sessionController;
    if (api.searchStream) return;
    decorate(child, api, "search", (original) => async (request, signal) => {
      let result;
      try {
        result = await original(request, signal);
      } catch (error) {
        // Some 0.3 desktop profiles ship the endpoint with the optional
        // session-query index disabled. Only that case can stand alone.
        if (
          !on() ||
          signal?.aborted ||
          error.code !== "gateway/internal" ||
          !error.message?.includes("session search is disabled:")
        )
          throw error;
        result = { items: [], hasMore: false };
      }
      if (!on()) return result;
      const room = Math.max(0, 20 - result.items.length);
      const authorize = (id) =>
        child.remoteAccess.allows({ kind: "session", id });
      const hits = await search(
        {
          query: request.query.trim(),
          origins: [null, "rewind"],
          authorize,
          excludeSessionIds: result.items.map((r) => r.sessionId),
          limit: room + 1,
        },
        signal,
      );
      const extra = hits
        .filter((h) => authorize(h.sessionId))
        .map(({ sessionId, match }) => ({ sessionId, snippet: match.snippet }));
      return {
        ...result,
        items: [...result.items, ...extra.slice(0, room)],
        hasMore: result.hasMore || extra.length > room,
      };
    });
  });
  ctx.on("session/event", (session, e) => {
    if (on() && e.type === bindingType) catalog.remember(session.header, e);
  });
  ctx.on("workspace/session-deleted", ({ sessionIds }) => {
    for (const id of sessionIds) catalog.forget(id);
  });
  let timer, selection;
  function configure() {
    const current = on()
      ? JSON.stringify(Object.keys(providers).filter(enabled))
      : "";
    if (selection === current) return;
    selection = current;
    clearTimeout(timer);
    catalog.close();
    if (current) timer = setTimeout(() => search({ query: "" }), 2500).unref();
  }
  ctx.on("loader/volatile-update", configure);
  ctx.effect(() => {
    configure();
    return () => {
      lifetime.abort();
      clearTimeout(timer);
      catalog.close();
    };
  });
  return search;
}
