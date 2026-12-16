// Optional official IM integration. Only the operator's explicitly configured,
// single-chat dispatcher can use the agent or receive its output.
export function matchesDispatch(session, provider) {
  return (
    !!session &&
    session.output === "dsh-ade" &&
    session.composition?.agentPreset === provider &&
    session.composition.provider === provider &&
    provider?.startsWith("ade-") &&
    session.bindings?.length === 1 &&
    session.bindings[0].writable === true
  );
}
export const imOutput = {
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
          !matchesDispatch(session, session.composition?.provider) ||
          session.bindings[0].chat !== chat ||
          final.status !== "done"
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
export function installIM(ctx) {
  let im;
  ctx.inject(["im"], (child) => {
    const service = child.im;
    if (!service.outputs?.register) return;
    child.effect(() => {
      const dispose = service.outputs.register(imOutput);
      im = service;
      return () => {
        im = undefined;
        dispose();
      };
    });
  });
  return (id, provider) =>
    !!im && matchesDispatch(im.sessions.get(id), provider);
}
