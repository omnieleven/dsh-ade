import { sessionParams } from "./acp.js";
import {
  positionType,
  locate,
  replaySession,
  humanMessage,
} from "./timeline.js";
// Only use the prefix DSH marks as inherited. A resumed session may also
// contain end-seed events, so the presence of a marker alone is insufficient.
export function forkHistory(session, events, provider) {
  if (
    !session.header.isSeeded ||
    session.header.origin === "subagent" ||
    !session.inheritedEventCount
  )
    return;
  const cwd = session.header.cwd;
  const turns = [];
  const updates = new Map();
  let point,
    parent,
    compatible = true;
  let messages = [],
    answer = "",
    skip = false,
    projected = false;
  let source;
  for (const e of events.slice(0, session.inheritedEventCount)) {
    const d = e.data;
    if (
      e.type === "plugin:dsh-ade/bound" &&
      d.provider === provider &&
      d.cwd === cwd
    ) {
      parent = d.id;
      point = undefined;
    }
    if (e.type === positionType && d.provider === provider && d.id === parent)
      point = d;
    if (e.type === positionType && d.range && d.commandId) {
      if (d.provider !== provider) compatible = false;
      turns.push({ reference: d });
      continue;
    }
    if (e.type === positionType && d.commandId)
      updates.set(d.commandId, d.provider);
    if (
      e.type === "command/done" &&
      updates.has(d.commandId) &&
      d.kind === "success" &&
      d.text
    ) {
      if (updates.get(d.commandId) !== provider) compatible = false;

      const rows = JSON.parse(d.text);
      for (const row of rows)
        turns.push({ user: row.user, assistant: row.assistant });
    }
    if (e.type === "turn/start") {
      source = undefined;
      messages = [];
      answer = "";
      skip = projected = false;
    }
    if (skip && e.type === positionType && !d.commandId) projected = true;
    if (humanMessage(e)) {
      const body = d.content
        .filter((b) => b.type === "text")
        .map((b) => b.text)
        .join("\n");
      if (/^ade (models|history|load|sync)(\s|$)/.test(body)) skip = true;
      else if (body) messages.push(body);
    }
    if (e.type === "assistant/message") {
      source = d.message.source?.provider;
      if (source !== provider) compatible = false;
      const blocks = d.message.content;
      if (!blocks.some((b) => b.type === "tool-call"))
        answer = blocks
          .filter((b) => b.type === "text")
          .map((b) => b.text)
          .join("")
          .replace(/^· `.*` (?:pending|in_progress|completed|failed)\s*$/gm, "")
          .trim();
    }
    // A completed load/sync has user-visible history but no user prompt.
    if (
      e.type === "turn/end" &&
      projected &&
      answer &&
      d.reason?.kind === "completed"
    )
      turns.push({ history: answer });
    if (
      e.type === "turn/end" &&
      !skip &&
      messages.length &&
      d.reason?.kind === "completed"
    ) {
      turns.push({
        user: messages.join("\n"),
        ...(answer ? { assistant: answer } : {}),
      });
    }
  }
  if (!turns.length && !point) return;
  return { turns, point, parent: compatible ? parent : undefined };
}

// The installed ACP version forks a session at its tip. Compare the child's
// replay with the DSH cut before allowing any prompt into that child.
export async function openBranch(peer, history) {
  if (
    !history?.parent ||
    !peer.cap.sessionCapabilities?.fork ||
    !peer.cap.sessionCapabilities.close ||
    !peer.cap.loadSession
  )
    return false;
  const { sessionId: id } = await peer.rpc.unstable_forkSession({
    sessionId: history.parent,
    ...sessionParams(peer),
  });
  if (!id || id === history.parent)
    throw Error("Agent did not create an independent branch");
  await peer.rpc.closeSession({ sessionId: id });
  const replay = await replaySession(peer, id);
  const at = locate(replay, history.point);
  const same =
    at >= 0
      ? at === replay.length - 1
      : !history.point &&
        replay.length === history.turns.length &&
        history.turns.every(
          ({ user, assistant }, i) =>
            !!user &&
            replay[i].user.trim() === user.trim() &&
            !!assistant &&
            replay[i].assistant.trim().endsWith(assistant),
        );
  if (
    same &&
    !/full.?access|bypass|yolo|dontask|danger/i.test(peer.mode?.current ?? "")
  )
    return true;
  if (at >= 0)
    history.turns = replay
      .slice(0, at + 1)
      .map(({ user, assistant }) => ({ user, assistant }));
  // Never continue a newer branch or adopt elevated permissions.
  await peer.rpc.closeSession({ sessionId: id });
  await peer.open();
  if (peer.id === history.parent || peer.id === id)
    throw Error("Expected a fresh session");
  return false;
}

export { branchInput } from "./timeline.js";
