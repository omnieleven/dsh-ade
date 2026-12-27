// A preset is the session identity. Older ADE versions used a native preset
// and stored the executing harness only in the last request header.
export function routeFor(preset, lastProvider) {
  if (preset?.startsWith("ade-")) return preset;
  return lastProvider?.startsWith("ade-") ? lastProvider : null;
}

export function matchesRoute(route, provider) {
  return route
    ? route === provider
    : !!provider && !provider.startsWith("ade-");
}

export async function installPresets(ctx, providers, ids) {
  const registrations = new Map();
  const names = Object.keys(providers);
  async function update() {
    for (const [id, dispose] of registrations) {
      if (ids.includes(id)) continue;
      registrations.delete(id);
      await dispose();
    }
    for (const id of ids) {
      if (registrations.has(id)) continue;
      registrations.set(
        id,
        await ctx.agentPresets.register({
          id,
          name: providers[id].name,
          order: 100 + names.indexOf(id),
          description:
            id === "ade-cursor"
              ? "Cursor CLI runs this session with its own tools and permissions."
              : "Run this session with " + providers[id].name + ".",
          plugins: [],
        }),
      );
    }
  }
  await update();
  let pending = Promise.resolve();
  ctx.effect(() => async () => {
    await pending;
    for (const dispose of registrations.values()) await dispose();
  });

  const remembered = new Map();
  const route = (agent) =>
    routeFor(
      ctx.agentPresets.composedPreset(agent.ctx),
      agent.session.requestHeader()?.config?.provider,
    );
  function align(agent) {
    if (!agent) return;
    const expected = route(agent);
    const current = agent.model.current();
    if (matchesRoute(expected, current?.provider)) {
      if (!agent.session.requestHeader()) remembered.set(expected, current);
      if (expected) agent.model.select(current);
      return;
    }
    const last = agent.session.requestHeader()?.config;
    const choice = matchesRoute(expected, last?.provider)
      ? {
          provider: last.provider,
          model: last.model,
          reasoningEffort: last.reasoningEffort,
        }
      : (remembered.get(expected) ??
        (expected ? { provider: expected, model: "auto" } : undefined));
    if (choice) agent.model.select(choice);
  }
  ctx.on("agent/created", ({ agent }) => {
    align(agent);
  });
  // Publish the matching model after DSH finishes projecting the preset event.
  ctx.on("agent-preset/selected", (id) =>
    queueMicrotask(() => align(ctx.agents.get(id))),
  );
  ctx.on("session/event", (session, e) => {
    if (e.type !== "model/selection") return;
    const agent = ctx.agents.get(session.id);
    if (!agent) return;
    const expected = route(agent);
    if (matchesRoute(expected, e.data.provider))
      remembered.set(expected, e.data);
  });
  // Also enforce the boundary for other clients and stale model selections.
  ctx.on(
    "agent/pre-step",
    ({ agent, modelSelection }, next) => {
      const expected = route(agent);
      if (
        !matchesRoute(expected, modelSelection.provider) ||
        (expected && !ids.includes(expected))
      ) {
        align(agent);
        throw Error(
          "The selected model is unavailable in this mode. Choose a model for this mode or start a new session.",
        );
      }
      return next();
    },
    { prepend: true },
  );
  return () => {
    pending = pending.then(update).catch((err) => ctx.logger.warn(err.message));
    return pending;
  };
}
