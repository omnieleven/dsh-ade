// ACP mode IDs are agent-defined. Keep the adapter’s labels and values.
export function modeMenu(reply) {
  const mode = reply.configOptions?.find(
    (o) => o.type === "select" && o.category === "mode",
  );
  if (mode)
    return {
      id: mode.id,
      name: mode.name,
      current: mode.currentValue,
      items: mode.options
        .flatMap((o) => o.options ?? [o])
        .map((o) => ({
          id: o.value,
          name: o.name,
          description: o.description ?? "",
        })),
      values: mode.options.flatMap((o) => o.options ?? [o]).map((o) => o.value),
    };
  if (reply.modes)
    return {
      current: reply.modes.currentModeId,
      items: reply.modes.availableModes.map((o) => ({
        id: o.id,
        name: o.name,
        description: o.description ?? "",
      })),
      values: reply.modes.availableModes.map((o) => o.id),
    };
}

// An unlabelled ACP message may be commentary until the next tool call.
// Only the trailing answer belongs in DSH text. Never emit executable calls.
export function transcript(write, details = false) {
  let usage,
    remaining = 4096;
  const shown = new Set(),
    tools = new Map();
  function preview(u) {
    if (!details || remaining <= 0) return "";
    const parts = [];
    for (const b of u.content ?? []) {
      if (b.type === "content" && b.content.type === "text")
        parts.push(b.content.text.slice(0, 1200));
      if (b.type === "diff") {
        const before = (b.oldText ?? "").split("\n"),
          after = b.newText.split("\n");
        let first = 0;
        while (first < before.length && before[first] === after[first]) first++;
        parts.push(
          b.path +
            " · line " +
            (first + 1) +
            "\n" +
            [
              ...before.slice(first, first + 4).map((x) => "- " + x),
              ...after.slice(first, first + 4).map((x) => "+ " + x),
            ].join("\n"),
        );
      }
    }
    const out = u._meta?.terminal_output_delta?.data;
    if (typeof out === "string") parts.push(out);
    const body = parts
      .join("\n")
      .slice(0, Math.min(remaining, 1200))
      .trim()
      .replaceAll("`", "ˋ");
    const key = u.toolCallId + " " + body;
    if (!body || shown.has(key)) return "";
    shown.add(key);
    remaining -= body.length;
    return "\n```text\n" + body + "\n```";
  }
  let pending = "",
    id,
    answered = false;
  const progress = (text) => write(text, "reasoning");
  function flush() {
    if (pending) progress(pending + "\n\n");
    pending = "";
  }
  return {
    update(u) {
      const type = u.sessionUpdate;
      if (type === "usage_update" && Number.isFinite(u.used) && u.size > 0)
        usage = u;

      if (type === "agent_message_chunk" && u.content.type === "text") {
        const phase = u._meta?.codex?.phase ?? u._meta?.phase;
        if (phase === "commentary") {
          flush();
          progress(u.content.text);
          return;
        }
        if (phase === "final_answer") {
          flush();
          write(u.content.text);
          answered = true;
          return;
        }
        if (id && u.messageId && id !== u.messageId) pending += "\n\n";
        id = u.messageId;
        pending += u.content.text;
      } else if (type === "agent_thought_chunk" && u.content.type === "text") {
        progress(u.content.text);
      } else if (type === "tool_call" || type === "tool_call_update") {
        // Correlate interleaved updates without persisting provider IDs, raw
        // arguments or executable DSH tool calls. Keep a readable text fallback.
        const prior = tools.get(u.toolCallId);
        if (!prior) flush();
        const number = prior?.number ?? tools.size + 1;
        const title = (u.title?.trim() || prior?.title || u.kind || "Tool")
          .replace(/[\r\n`]/g, " ")
          .slice(0, 180);
        const status = u.status ?? prior?.status ?? "pending";
        const body = preview(u);
        if (prior?.title === title && prior.status === status && !body) return;
        tools.set(u.toolCallId, { number, title, status });
        progress(
          "\n\n· `" +
            title +
            "` " +
            status +
            " · ACP #" +
            number +
            body +
            "\n\n",
        );
      }
    },
    end() {
      if (usage) {
        const cost = usage.cost;
        progress(
          "\n\nAgent context · " +
            usage.used.toLocaleString("en-US") +
            " / " +
            usage.size.toLocaleString("en-US") +
            " tokens" +
            (cost &&
            Number.isFinite(cost.amount) &&
            /^[A-Z]{3}$/.test(cost.currency)
              ? " · " + cost.amount + " " + cost.currency + " session total"
              : "") +
            "\n\n",
        );
      }
      if (pending.trim()) write(pending);
      else if (!answered) write("Agent finished without a text response.");
    },
  };
}
