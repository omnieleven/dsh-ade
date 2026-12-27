import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";
import { z } from "zod";
export const bindingType = "plugin:dsh-ade/bound";
export const linkType = "plugin:dsh-ade/link";
const menuType = "plugin:dsh-ade/menu";
const choiceType = "plugin:dsh-ade/choice";

// Resolve the host's instance. A second copy cannot write its private Session records.
export async function hostWriter() {
  const entry = createRequire(process.argv[1]).resolve(
    "@deepseek-ai/dsh-session-store",
  );
  const { appendPluginRecord } = await import(pathToFileURL(entry).href);
  if (typeof appendPluginRecord !== "function")
    throw Error("DSH plugin records are unavailable");
  return appendPluginRecord;
}

// Compare against the same sanitized and UTF-8 limited title DSH will store.
export async function hostTitleNormalizer() {
  const entry = createRequire(process.argv[1]).resolve(
    "@deepseek-ai/dsh-session-title",
  );
  return (await import(pathToFileURL(entry).href)).normalizeSessionTitle;
}
// Full access seeds "never" for DSH tools before the agent is selected.
// Only adapt that initial policy. Respect later explicit session decisions.
export function inheritedFullAccess(events) {
  let preset,
    policy,
    started = false;
  for (const event of events) {
    if (event.type === "turn/start") started = true;
    if (
      started &&
      (event.type === "permission/preset" || event.type === "approval/policy")
    )
      return false;
    if (event.type === "permission/preset") preset = event.data.preset;
    if (event.type === "approval/policy") policy = event.data.policy;
  }
  return preset === "danger-full-access" && policy === "never";
}

export async function hostApprovalWriter() {
  const entry = createRequire(process.argv[1]).resolve(
    "@deepseek-ai/dsh-user-approval",
  );
  const { setApprovalPolicy } = await import(pathToFileURL(entry).href);
  return setApprovalPolicy;
}
export function bindingFor(agent, provider) {
  return agent.session
    .snapshotEvents()
    .findLast(
      (e) =>
        e.type === bindingType &&
        e.data.owner === agent.id &&
        e.data.provider === provider,
    )?.data;
}

export function nativeMenu(mode) {
  if (!mode || !mode.values.length) return null;
  // A legacy mode list may actually be a reasoning picker (e.g. Pi).
  if (
    !mode.id &&
    mode.values.every((v) =>
      [
        "off",
        "minimal",
        "low",
        "medium",
        "high",
        "xhigh",
        "max",
        "ultra",
      ].includes(v),
    )
  )
    return null;
  return {
    current: mode.current,
    items: mode.items,
    ...(mode.name ? { name: mode.name } : {}),
  };
}
export async function installModes(ctx, record, discover) {
  const schema = z.record(
    z.string(),
    z.object({
      name: z.string().optional(),
      current: z.string(),
      items: z.array(
        z.object({ id: z.string(), name: z.string(), description: z.string() }),
      ),
      selected: z.string().optional(),
    }),
  );
  const projection = await ctx.sessionProjections.register({
    key: "adeModes",
    stateVersion: 1,
    stateSchema: schema,
    init: () => ({}),
    apply: (state, e) => {
      if (e.type === "session/end-seed" && e.data.inherited) return {};
      if (e.type !== menuType && e.type !== choiceType) return state;
      const { provider, menu, value } = e.data;
      if (!provider?.startsWith("ade-")) return state;
      if (e.type === menuType) {
        const selected = state[provider]?.selected;
        return {
          ...state,
          [provider]: { ...menu, ...(selected ? { selected } : {}) },
        };
      }
      return { ...state, [provider]: { ...state[provider], selected: value } };
    },
    wire: { summary: false, viewSchema: schema, view: (state) => state },
  });
  function publish(session, provider, menu) {
    if (!menu) return;
    const prior = projection.stateOf(session)[provider];
    if (
      prior?.current === menu.current &&
      prior.name === menu.name &&
      JSON.stringify(prior.items) === JSON.stringify(menu.items)
    )
      return;
    record(session, menuType, { provider, menu });
  }
  ctx.commands.register({
    name: "ade-mode",
    description: "Choose a mode offered by the current external agent",
    input: { hint: "<mode id>" },
    handler: async ({ agent, rawInput }) => {
      const provider = agent.model.current()?.provider;
      const data = projection.stateOf(agent.session)[provider];
      const value = rawInput.trim();
      if (!value && provider?.startsWith("ade-")) {
        const menu = await discover(
          provider,
          agent.model.current().model,
          agent.session.header.cwd,
        );
        if (!menu)
          return {
            kind: "error",
            text: "No agent modes available.",
          };
        publish(agent.session, provider, menu);
        return { kind: "success" };
      }
      if (!data?.items.some((m) => m.id === value) || agent.status !== "idle")
        return { kind: "error", text: "Mode unavailable or session busy." };
      record(agent.session, choiceType, { provider, value, owner: agent.id });
      return { kind: "success" };
    },
  });
  return publish;
}
export function selectedMode(agent, provider) {
  return agent.session
    .snapshotEvents()
    .findLast(
      (e) =>
        e.type === choiceType &&
        e.data.owner === agent.id &&
        e.data.provider === provider,
    )?.data.value;
}

// Context occupancy is a gauge, not per-request token billing.
export async function installUsage(ctx) {
  const schema = z
    .object({
      provider: z.string(),
      model: z.string(),
      used: z.number(),
      size: z.number(),
    })
    .nullable();
  return ctx.sessionProjections.register({
    key: "adeUsage",
    stateVersion: 1,
    stateSchema: schema,
    init: () => null,
    apply: (state, e) => {
      if (e.type === "plugin:dsh-ade/usage") return e.data;
      if (e.type === "session/end-seed" && e.data.inherited) return null;
      if (e.type === "turn/start") return null;
      return state;
    },
    wire: { summary: false, viewSchema: schema, view: (s) => s },
  });
}
