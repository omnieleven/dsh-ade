import { providers, withPeer } from "./acp.js";
import { bindingFor, bindingType } from "./records.js";
import {
  humanMessage,
  locate,
  position,
  positionType,
  replaySession,
} from "./timeline.js";
import { z } from "zod";

export function checkpointFor(events, binding) {
  if (!binding) return;
  const point = events.findLast(
    ({ type, data }) =>
      type === positionType &&
      data.owner === binding.owner &&
      data.provider === binding.provider &&
      data.id === binding.id,
  )?.data;
  if (point) return point;
  if (binding.linked) return;
  // Older ADE builds have a binding but no position. Match only a complete exchange.
  const end = events.findLastIndex(
    (e) => e.type === "turn/end" && e.data.reason?.kind === "completed",
  );
  if (end < 0) return;
  const complete = events.slice(0, end);
  const turn = complete.slice(
    complete.findLastIndex((e) => e.type === "turn/start"),
  );
  const message = turn.findLast((e) => e.type === "assistant/message")?.data
    .message;
  if (message?.source?.provider !== binding.provider) return;
  const user = turn.find(humanMessage)?.data;
  const text = (m, sep) =>
    m?.content
      ?.filter((b) => b.type === "text")
      .map((b) => b.text)
      .join(sep);
  if (user)
    return position({ user: text(user, "\n"), assistant: text(message, "") });
}

// Never guess a suffix if a provider has rotated or compacted the history.
export function unseen(rows, point) {
  const at = locate(rows, point);
  if (at < 0) return [];
  const result = [];
  for (const row of rows.slice(at + 1)) {
    if (!row.assistant?.trim()) break;
    result.push(row);
  }
  return result;
}

function completed(rows) {
  const end = rows.findIndex((row) => !row.assistant?.trim());
  return end < 0 ? rows : rows.slice(0, end);
}

export function replayRanges(events, binding, rows) {
  const history = Object.create(null);
  for (const { type, data: d } of events) {
    if (
      type !== positionType ||
      !d.range ||
      !d.commandId ||
      d.owner !== binding.owner ||
      d.provider !== binding.provider ||
      d.id !== binding.id
    )
      continue;
    const first = d.after ? locate(rows, d.after) + 1 : 0;
    const last = locate(rows, d);
    if ((d.after && !first) || last < first) continue;
    history[d.commandId] = rows.slice(first, last + 1);
  }
  return history;
}

export async function installRefresh(
  ctx,
  { pool, active, delegated, isAde, record },
) {
  // Projection state is durable. Only the live, non-summary wire view may
  // contain provider data. Never return transcripts as command result text.
  const previews = new Map();
  const choices = new Map();
  ctx.on?.("agent/disposed", ({ agent }) => {
    previews.delete(agent.id);
    choices.delete(agent.id);
  });
  const schema = z.object({
    owner: z.string(),
    revision: z.number(),
    providers: z.array(z.string()),
    busy: z.boolean(),
  });
  const init = (header) => ({
    owner: header.id,
    revision: 0,
    providers: [],
    busy: false,
  });
  await ctx.sessionProjections.register({
    key: "adeBindings",
    stateVersion: 3,
    stateSchema: schema,
    init,
    apply: (state, e) => {
      if (e.type === "session/end-seed" && e.data.inherited)
        return init({ id: state.owner });
      if (e.type === "command/done")
        return { ...state, revision: state.revision + 1 };
      if (e.type === "turn/start" || e.type === "turn/end")
        return { ...state, busy: e.type === "turn/start" };
      if (e.type !== bindingType || state.providers.includes(e.data.provider))
        return state;
      return { ...state, providers: [...state.providers, e.data.provider] };
    },
    wire: {
      summary: false,
      viewSchema: schema.extend({
        history: z
          .record(
            z.string(),
            z.array(z.object({ user: z.string(), assistant: z.string() })),
          )
          .optional(),
        choices: z
          .array(z.object({ id: z.string(), label: z.string() }))
          .optional(),
      }),
      view: (state) => ({
        ...state,
        history: previews.get(state.owner),
        choices: state.providers.length
          ? undefined
          : choices.get(state.owner)?.items,
      }),
    },
  });
  const reads = new Map();
  const lifetime = new AbortController();
  ctx.effect(() => () => lifetime.abort());
  ctx.commands.register({
    name: "ade-resume",
    description: "Choose an existing conversation in this project",
    recordInput: false,
    handler: async ({ agent, signal }) => {
      const provider = agent.model.current()?.provider;
      const cwd = agent.session.header.cwd;
      const free = () =>
        isAde(provider) &&
        cwd &&
        agent.status === "idle" &&
        !active.has(agent.id) &&
        agent.model.current()?.provider === provider &&
        !agent.session
          .snapshotEvents()
          .some((e) => e.type === bindingType || e.type === "turn/start");
      const error = (text) => ({ kind: "error", text });
      if (!free()) return error("Choose an unused agent session.");
      const sessions = await withPeer(
        providers[provider],
        cwd,
        signal,
        async (peer) => (peer.cap.loadSession ? peer.history() : []),
      );
      if (!free() || signal.aborted) return error("Session changed.");
      const items = sessions
        .filter((s) => /^\S+$/.test(s.sessionId))
        .map((s) => ({
          id: s.sessionId,
          label: s.title?.trim() || s.updatedAt || "Untitled",
        }));
      choices.set(agent.id, { provider, items });
      if (!items.length) return error("No resumable sessions in this project.");
      return { kind: "success" };
    },
  });
  ctx.commands.register({
    name: "ade-refresh",
    description: "Refresh the active agent conversation",
    recordInput: false,
    handler: async ({ agent, signal, commandId }) => {
      const ok = { kind: "success" };
      const provider = agent.model.current()?.provider;
      const idle = () =>
        agent.status === "idle" &&
        !active.has(agent.id) &&
        isAde(provider) &&
        agent.model.current()?.provider === provider;
      if (!idle()) return ok;
      const binding = bindingFor(agent, provider);
      if (!binding || binding.cwd !== agent.session.header.cwd) return ok;
      const lock = JSON.stringify([provider, binding.id]);
      if (delegated.has(lock) || reads.has(lock)) return ok;
      const point = checkpointFor(agent.session.snapshotEvents(), binding);
      if (!point && !binding.linked) return ok;
      const key = JSON.stringify([agent.id, provider]);
      const cached = pool.peers.get(key);
      if (cached?.busy || (cached && !cached.cap.loadSession)) return ok;
      const controller = new AbortController();
      const stop = AbortSignal.any([
        signal,
        controller.signal,
        lifetime.signal,
        AbortSignal.timeout(15000),
      ]);
      pool.drop(key);
      const task = withPeer(
        providers[provider],
        binding.cwd,
        stop,
        async (peer) => {
          if (!peer.cap.loadSession) return [];
          return replaySession(peer, binding.id);
        },
      );
      reads.set(lock, { task, controller });
      try {
        const rows = await task;
        if (
          !rows.length ||
          !idle() ||
          stop.aborted ||
          delegated.has(lock) ||
          ctx.agents.get(agent.id) !== agent
        )
          return ok;
        const updates = point ? unseen(rows, point) : completed(rows);
        const history = replayRanges(
          agent.session.snapshotEvents(),
          binding,
          rows,
        );
        if (updates.length) {
          history[commandId] = updates;
          record(agent.session, positionType, {
            owner: agent.id,
            provider,
            id: binding.id,
            ...position(updates.at(-1)),
            commandId,
            range: true,
            ...(point
              ? {
                  after: {
                    digest: point.digest,
                    ...(point.messageId ? { messageId: point.messageId } : {}),
                  },
                }
              : {}),
          });
        }
        previews.set(agent.id, history);
        return ok;
      } catch (error) {
        if (!stop.aborted && !error.cause?.data?.reason)
          ctx.logger.warn("Agent history unavailable for " + provider);
        return ok;
      } finally {
        reads.delete(lock);
      }
    },
  });
  return async (lock) => {
    const pending = reads.get(lock);
    if (!pending) return;
    pending.controller.abort();
    await pending.task.catch(() => {});
  };
}
