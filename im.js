// 0.3 records writable bindings. 0.4 stores a default chat and delegates
// authorization to the active IM source through resolveChat.
function target(session) {
  if (!session) return;
  if (session.bindings !== undefined) {
    const binding = session.bindings?.[0];
    if (session.bindings?.length === 1 && binding?.writable === true)
      return binding.chat;
  } else if (session.owner === "dispatcher") return session.chat;
}

export function matchesDispatch(session, provider) {
  return (
    typeof provider === "string" &&
    provider.startsWith("ade-") &&
    !!target(session) &&
    session.output === "dsh-ade" &&
    session.composition?.agentPreset === provider &&
    session.composition.provider === provider
  );
}

// A dispatcher shares one agent across a source's chats. A 0.4 rule for a
// group can also admit its threads. Require the exact chat before enqueueing.
function dedicated(source, chat) {
  return (
    source?.writable === true &&
    !!chat?.ref?.id &&
    !!source.bot &&
    source.bot !== "*" &&
    source.bot === chat?.bot &&
    source.chats?.length === 1 &&
    source.chats[0] === chat.ref.id
  );
}

async function authorized(im, session, trigger) {
  if (session.bindings !== undefined) return true;
  const chat = trigger?.chat;
  if (
    !chat ||
    !im?.resolveChat ||
    chat.key !== session.chat ||
    session.key !== "im:dispatcher:" + chat.source
  )
    return false;
  const source = im?.sources?.get(chat.source);
  if (
    !dedicated(source, chat) ||
    source.dispatch?.output !== "dsh-ade" ||
    source.dispatch.provider !== session.composition.provider ||
    source.dispatch.agentPreset !== session.composition.agentPreset
  )
    return false;
  const resolved = await im.resolveChat({
    session,
    trigger,
    kind: "output",
    purpose: "output",
  });
  return resolved?.key === chat.key;
}

export function outputFor(im) {
  return {
    id: "dsh-ade",
    begin(activity, io) {
      const chat = activity.trigger?.chat.key;
      return {
        update() {},
        async end(final) {
          const { session } = final;
          if (
            !chat ||
            chat !== io.chat ||
            final.trigger?.chat.key !== chat ||
            final.status !== "done" ||
            final.disposed ||
            !matchesDispatch(session, session.composition?.provider) ||
            target(session) !== chat ||
            !(await authorized(im, session, final.trigger))
          )
            return;
          const text = final.segments
            .filter((s) => s.kind === "text")
            .map((s) => s.text)
            .join("")
            .trim();
          if (text) await io.send(text);
        },
      };
    },
  };
}

export function installIM(ctx) {
  let im;
  ctx.inject(["im"], (child) => {
    const service = child.im;
    if (!service.outputs?.register) return;
    if (service.resolveChat)
      child.on("im/message", async ({ source, message }, next) => {
        if (
          source.dispatch?.output === "dsh-ade" &&
          !dedicated(source, message.chat)
        )
          return {
            kind: "ignored",
            reason: "ADE requires one writable chat per source.",
          };
        return next();
      });
    child.effect(() => {
      const dispose = service.outputs.register(outputFor(service));
      im = service;
      return () => {
        im = undefined;
        dispose();
      };
    });
  });
  return {
    hosted: (id) => !!im?.sessions.get(id),
    async relay(id, provider) {
      const session = im?.sessions.get(id);
      if (!session) return false;
      if (
        !matchesDispatch(session, provider) ||
        !(await authorized(im, session, im.sessions.trigger?.(id)))
      )
        throw Error(
          "ADE requires a dedicated writable IM chat for this agent.",
        );
      return true;
    },
  };
}
