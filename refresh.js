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

export async function installRefresh(
  ctx,
  { pool, active, delegated, isAde, record },
) {
  const schema = z.object({
    providers: z.array(z.string()),
    busy: z.boolean(),
  });
  const init = () => ({ providers: [], busy: false });
  await ctx.sessionProjections.register({
    key: "adeBindings",
    stateVersion: 2,
    stateSchema: schema,
    init,
    apply: (state, e) => {
      if (e.type === "session/end-seed" && e.data.inherited) return init();
      if (e.type === "turn/start" || e.type === "turn/end")
        return { ...state, busy: e.type === "turn/start" };
      if (e.type !== bindingType || state.providers.includes(e.data.provider))
        return state;
      return { ...state, providers: [...state.providers, e.data.provider] };
    },
    wire: { summary: false, viewSchema: schema, view: (state) => state },
  });
  const reads = new Map();
  const lifetime = new AbortController();
  ctx.effect(() => () => lifetime.abort());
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
      if (!point) return ok;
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
          return unseen(await replaySession(peer, binding.id), point);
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
        const text = JSON.stringify(
          rows.map(({ user, assistant }) => ({ user, assistant })),
        );
        record(agent.session, positionType, {
          owner: agent.id,
          provider,
          id: binding.id,
          ...position(rows.at(-1)),
          commandId,
        });
        return { ...ok, text };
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
