import { selectedWorkspace } from "./providers.js";
import { sessionDirectories, stoppedSessions } from "./workspace.js";
import { historyBridge } from "./history-bridge.js";
import { installReferences, directReferences } from "./references.js";
import { installDiscovery } from "./discovery.js";
import { installSearch } from "./search.js";
import { installIM } from "./im.js";
import { installPresets } from "./presets.js";
import { installRefresh, checkpointFor, replayRanges } from "./refresh.js";
import {
  humanMessage,
  positionType,
  position,
  locate,
  replaySession,
  turnInput,
} from "./timeline.js";
import { forkHistory, openBranch } from "./handoff.js";
import {
  bindingType,
  bindingFor,
  hostWriter,
  hostApprovalWriter,
  inheritedFullAccess,
  installModes,
  installUsage,
  nativeMenu,
  selectedMode,
} from "./records.js";
import { transcript } from "./bridge.js";
import { delegation } from "./delegate.js";
import { providers, withPeer, PeerPool } from "./acp.js";
import { createCatalog } from "./catalog.js";
import { PassThrough } from "node:stream";
export const name = "dsh-ade";
export const inject = [
  "agents",
  "attachments",
  "agentPresets",
  "llm",
  "approval",
  "sandboxPolicy",
  "commands",
  "sessionProjections",
];

const auto = { id: "auto", name: "Default" };
const info = (provider, id, name = id, image) => ({
  provider,
  id,
  name,
  inputModalities: image === false ? ["text"] : ["text", "image"],
});

function stepInput(events, provider, relay) {
  const start = events.findLastIndex((e) => e.type === "step/start");
  if (start < 0 || events.slice(start + 1).some((e) => e.type === "step/end"))
    throw Error("No active DSH step");
  const accepted = (e) =>
    humanMessage(e) ||
    (relay &&
      e.type === "user/message" &&
      e.data.source?.kind === "im" &&
      e.data.source.form === "relay");
  let step = events.slice(start + 1);
  const messages = step.filter(accepted);
  // DSH reissues an explicit Retry as an empty message. Only replay an
  // uncompleted user step for the same provider, never a previous success.
  if (
    !messages.length &&
    events
      .slice(start + 1)
      .some((e) => e.type === "user/message" && e.data.source.kind === "retry")
  ) {
    const previous = events.slice(0, start);
    const failed =
      previous.findLast((e) => e.type === "turn/end")?.data.reason?.kind ===
      "error";
    const source = previous.findLast((e) => e.type === "request/header")?.data
      .header?.config?.provider;
    const prior = previous.findLastIndex((e) => e.type === "step/start");
    if (!failed || !provider || source !== provider || prior < 0)
      throw Error("Please send a new message to this agent.");
    step = previous.slice(prior + 1);
    messages.push(...step.filter(accepted));
  }
  const references = directReferences(step).flatMap((e) =>
    e.data.content.filter((b) => b.type === "text").map((b) => b.text),
  );
  const blocks = messages.flatMap((e) => e.data.content);
  if (!blocks.length) throw Error("No user input in this step");
  const text = blocks
    .filter((b) => b.type === "text")
    .map((b) => b.text)
    .join("\n");
  const plain = blocks.every((b) => b.type === "text");
  return {
    blocks,
    text,
    plain,
    references,
    command:
      !relay && !references.length && plain && messages.every(humanMessage)
        ? text
        : "",
  };
}

export function input(events, provider) {
  return stepInput(events, provider, false).text;
}

// Resolve only this step's admitted references, never filenames from chat text.
export async function promptBlocks(blocks, attachments, cap, signal) {
  const result = [];
  for (const b of blocks) {
    signal.throwIfAborted();
    if (b.type === "text") {
      result.push({ type: "text", text: b.text });
      continue;
    }
    const ref = b.attachment;
    if (!ref || !attachments) throw Error("Attachment unavailable");
    if (b.type === "image") {
      if (!cap?.promptCapabilities?.image)
        throw Error(
          "This agent does not accept images over ACP. Remove the image or use an image-capable agent.",
        );
      const { data } = await attachments.readImage(ref, signal);
      result.push({
        type: "image",
        mimeType: ref.mediaType,
        data: Buffer.from(data).toString("base64"),
      });
    } else if (b.type === "file") {
      const path = attachments.fileHostPath(ref);
      if (!path) throw Error("This file is unavailable to local agents.");
      result.push({
        type: "text",
        text:
          "Uploaded file (read-only local copy): " +
          JSON.stringify({ name: ref.name, path }),
      });
    } else throw Error("Unsupported attachment type: " + b.type);
  }
  return result;
}

export async function runTurn({
  agent,
  provider,
  model,
  reasoningEffort,
  signal,
  write,
  approve,
  record,
  publish,
  catalog,
  pool,
  attachments,
  relay = false,
  config = {},
}) {
  const { session } = agent;
  const events = session.snapshotEvents();
  const { text, blocks, plain, command, references } = stepInput(
    events,
    provider,
    relay,
  );
  const cwd = session.header.cwd;
  if (!cwd) throw Error("A local working directory is required");
  const binding = bindingFor(agent, provider);
  if (binding && binding.cwd !== cwd)
    throw Error("External session directory changed");
  const load = /^ade load (\S+)$/.exec(command);
  const sync = command === "ade sync";
  const executes =
    !load && !sync && command !== "ade history" && command !== "ade models";
  const key = JSON.stringify([agent.id, provider]);
  // Only a direct turn in a DSH-created session follows the selected
  // environment. Linking or viewing an existing agent never adds roots.
  const directories =
    executes && !relay && !binding?.linked
      ? (config.directories?.(events) ?? [])
      : [];
  if (executes) pool?.checkDirectories(key, directories);
  const remembered = checkpointFor(events, binding);
  const checkpoint = (id, turn) => {
    const point = position(turn);
    if (point)
      record(session, positionType, {
        owner: agent.id,
        provider,
        id,
        ...point,
      });
  };
  if (sync) {
    if (!binding) throw Error("Select an existing agent session first.");
    const cached = pool?.peers.get(key);
    if (cached?.busy) throw Error("ACP session is busy");
    if (cached && !cached.cap.loadSession)
      throw Error("This agent cannot replay history.");
    pool?.drop(key);
  }
  await withPeer(
    !relay && !sync
      ? selectedWorkspace(providers[provider])
      : providers[provider],
    cwd,
    signal,
    async (peer) => {
      if (command === "ade history") {
        const entries = await peer.history();
        signal.throwIfAborted();
        write(
          entries
            .map(
              (s) =>
                "- " +
                (s.title || "Untitled").replaceAll("\n", " ") +
                " · `ade load " +
                s.sessionId +
                "`",
            )
            .join("\n") || "No sessions found for this directory.",
        );
        return;
      }

      if (load) {
        if (binding) throw Error("Start a new session before loading history");
        if (!(await peer.history()).some((s) => s.sessionId === load[1]))
          throw Error("Session not found in this directory");
        signal.throwIfAborted();
      }
      if ((load || sync) && !peer.cap.loadSession)
        throw Error("This agent cannot replay history.");
      if (peer.id && peer.id !== binding?.id)
        throw Error("ACP session mismatch");
      if (executes) peer.additionalDirectories = directories;
      const media = plain
        ? null
        : await promptBlocks(blocks, attachments, peer.cap, signal);
      if (config.history && !peer.mcpServers) {
        const bridge = await historyBridge(peer).catch(() => undefined);
        peer.mcpServers = bridge ? [bridge] : [];
      }
      const history =
        !binding &&
        !load &&
        command !== "ade models" &&
        config.forkContext !== false
          ? forkHistory(session, events, provider)
          : undefined;
      const native = await openBranch(peer, history);
      if (history && !native) {
        const sources = new Map();
        const turns = [];
        for (const turn of history.turns) {
          const ref = turn.reference;
          if (!ref) {
            turns.push(turn);
            continue;
          }
          if (
            !providers[ref.provider] ||
            config.isEnabled?.(ref.provider) === false
          )
            throw Error("The original agent is unavailable for this branch.");
          const key = JSON.stringify([ref.provider, ref.id]);
          if (!sources.has(key)) {
            const replay = await withPeer(
              providers[ref.provider],
              cwd,
              signal,
              async (source) => {
                if (!source.cap.loadSession)
                  throw Error("Agent history is unavailable.");
                return replaySession(source, ref.id);
              },
            );
            sources.set(
              key,
              replayRanges(
                events.slice(0, session.inheritedEventCount),
                ref,
                replay,
              ),
            );
          }
          const slice = sources.get(key)[ref.commandId];
          if (!slice) throw Error("Cannot verify the historical branch point.");
          for (const { user, assistant } of slice)
            turns.push({ user, assistant });
        }
        history.turns = turns;
      }
      const target = binding?.id ?? load?.[1];
      let rows = [];
      if (!peer.id) {
        if (target && peer.cap.loadSession)
          rows = await replaySession(peer, target);
        else await peer.open(target);
      }
      const at = locate(rows, remembered);
      const updates = at < 0 ? rows : rows.slice(at + 1);
      if (sync) {
        signal.throwIfAborted();
        if (!rows.length) write("The agent returned no conversation history.");
        else if (!updates.length) write("Already up to date.");
        else write("History is available in the conversation view.");
        return;
      }
      if (history?.parent === peer.id)
        throw Error("Branch cannot use the parent session");
      signal.throwIfAborted();

      if (!load) {
        await peer.select(model);
        catalog(
          peer.menu.items,
          peer.reasoning?.efforts,
          model,
          peer.cap.promptCapabilities?.image === true,
        );
        await peer.setEffort(reasoningEffort);
      }
      if (command === "ade models") {
        write(
          providers[provider].name +
            " · " +
            (peer.menu.current ?? "Default") +
            (peer.reasoning?.current ? " · " + peer.reasoning.current : "") +
            "\n\n",
        );
        const features = [
          "text",
          ...["image", "audio", "embeddedContext"].filter(
            (k) => peer.cap.promptCapabilities?.[k],
          ),
        ];
        write(
          "Agent inputs: " +
            features.join(", ") +
            " · ADE input: text, local files" +
            (peer.cap.promptCapabilities?.image ? ", images" : "") +
            " · " +
            (peer.cap.loadSession || peer.cap.sessionCapabilities?.resume
              ? "Resumable"
              : "Live session only") +
            "\n\n",
        );
        write(
          peer.menu.items
            .map(
              (m) =>
                "- " +
                m.name +
                " · `" +
                m.id +
                "`" +
                (peer.menu.current === m.id ? " ✓" : ""),
            )
            .join("\n") || "No model list available",
        );
        return;
      }
      signal.throwIfAborted();
      const requested = selectedMode(agent, provider);
      if (!load && requested) await peer.setMode(requested);
      signal.throwIfAborted();
      if (!binding)
        record(session, bindingType, {
          owner: agent.id,
          provider,
          cwd,
          id: peer.id,
          ...(load ? { linked: true } : {}),
          ...(history
            ? {
                handoff: native ? "native" : "text",
              }
            : {}),
        });
      if (load) {
        write("Resumed " + providers[provider].name + " session.");
        return;
      }

      signal.throwIfAborted();
      publish(session, provider, nativeMenu(peer.mode));
      peer.onAsk = approve;

      let assistant = "",
        messageId;
      const stream = transcript((chunk, kind) => {
        if (kind !== "reasoning") assistant += chunk;
        write(chunk, kind);
      }, config.showToolDetails);
      peer.onUpdate = (u) => {
        if (u.sessionUpdate === "agent_message_chunk")
          messageId = u.messageId ?? messageId;
        if (
          u.sessionUpdate === "usage_update" &&
          Number.isSafeInteger(u.used) &&
          u.used >= 0 &&
          Number.isSafeInteger(u.size) &&
          u.size > 0
        )
          record(session, "plugin:dsh-ade/usage", {
            provider,
            model,
            used: u.used,
            size: u.size,
          });
        stream.update(u);
      };
      const inherited = history && !native ? history.turns : [];
      const context = references.join("\n\n");
      const prompt = turnInput(inherited, context, text, media);
      peer.historyRequest = config.history;
      let stop;
      try {
        stop = await peer.prompt(prompt, signal);
      } finally {
        peer.historyRequest = undefined;
      }
      if (!stop?.cancelled) {
        stream.end();
        checkpoint(peer.id, { user: text, assistant, messageId });
      }
      if (stop?.cancelled && !signal.aborted) {
        const reason = stop.denied
          ? "Tool permission was not granted."
          : providers[provider].name + " cancelled the request.";
        agent.cancel({ kind: "hook", reason }, { keepInbox: true });
      }
    },
    sync ||
      command === "ade history" ||
      (command === "ade models" && !binding) ||
      load
      ? undefined
      : pool,
    key,
  );
}

export async function apply(ctx, config = {}) {
  const im = installIM(ctx);
  const installed = Object.keys(providers);
  const isEnabled = (id) =>
    installed.includes(id) && config.providers?.[id]?.get() !== false;
  const enabled = () => installed.filter(isEnabled);
  const ids = enabled();
  const isAde = (id) => ids.includes(id);
  if (!installed.length) {
    installReferences(ctx, {
      isAde,
      access: config.historyAccess ?? "mentions",
    });
    ctx.logger.warn(
      "No ACP agents configured. Set DSH_ADE_PROVIDERS or install an ACP adapter on PATH.",
    );
    return;
  }
  // External harnesses own their model identity. Keep DSH's default persona
  // stable while leaving custom sections and native model routes untouched.
  ctx.on("system-prompt/assemble", async (_, context, next) => {
    const assembly = await next();
    if (!isAde(context.modelSelection?.provider)) return assembly;
    return {
      ...assembly,
      sections: assembly.sections.map((section) =>
        section.name === "deployment:persona-prefix" &&
        section.text ===
          "You are a coding agent powered by the {{model}} model." &&
        section.interpolate !== false &&
        !section.complete
          ? { ...section, text: "You are a coding agent." }
          : section,
      ),
    };
  });
  ctx.on("agent/created", ({ agent }) => {
    agent.ctx.on(
      "agent/pre-step",
      async ({ modelSelection }, next) => {
        const decision = await next();
        if (
          decision.kind !== "enter" ||
          !isAde(modelSelection.provider) ||
          !installed.includes(agent.session.requestHeader()?.config?.provider)
        )
          return decision;
        return {
          ...decision,
          messages: decision.messages.filter(
            (m) =>
              m.source.kind !== "model-selection" || m.source.form !== "notice",
          ),
        };
      },
      { prepend: true },
    );
  });
  const record = await hostWriter();
  const setApprovalPolicy = await hostApprovalWriter();
  await installUsage(ctx);
  const publish = await installModes(ctx, record, (...args) =>
    isAde(args[0]) ? catalog.discover(...args, true) : null,
  );
  ctx.inject(["tools", "sessionController"], (child) => {
    child.tools.register(delegation(child, record, ids));
  });
  const syncPresets = await installPresets(ctx, providers, ids);
  const catalog = createCatalog(() => registration?.replace(ids));
  const importing = new Set();
  const search = installSearch(ctx, config, isEnabled);
  installDiscovery(ctx, config, enabled, record, importing);
  const timers = new Map();
  function clear(id) {
    clearTimeout(timers.get(id));
    timers.delete(id);
  }
  ctx.on("session/event", (session, event) => {
    if (event.type !== "model/selection" || importing.has(session.id)) return;
    clear(session.id);
    const { provider, model } = event.data;
    if (!isAde(provider)) return;
    timers.set(
      session.id,
      setTimeout(async () => {
        timers.delete(session.id);
        try {
          const agent = ctx.agents.get(session.id);
          if (
            agent?.session !== session ||
            agent.model.current()?.provider !== provider
          )
            return;
          const menu = await catalog.discover(
            provider,
            model,
            session.header.cwd,
            ctx.agentPresets.composedPreset(agent.ctx) === provider &&
              !session.requestHeader() &&
              !session.header.parentSession &&
              !im.hosted(session.id),
          );
          const target = ctx.agents.get(session.id);
          const current = target?.model.current();
          if (
            target?.session === session &&
            current?.provider === provider &&
            current.model === model &&
            isAde(provider)
          )
            publish(session, provider, menu);
        } catch (err) {
          ctx.logger.warn(
            "Model options unavailable for " + provider + ": " + err.message,
          );
        }
      }, 60),
    );
  });
  ctx.on("agent/pre-step", async ({ agent, modelSelection: s }, next) => {
    clear(agent.id);
    if (isAde(s.provider) && s.reasoningEffort)
      await catalog.discover(
        s.provider,
        s.model,
        agent.session.header.cwd,
        !im.hosted(agent.id) &&
          agent.session.snapshotEvents().some(humanMessage),
      );
    return next();
  });
  ctx.effect(() => () => {
    for (const id of timers.keys()) clear(id);
    catalog.close();
  });
  const describe = (provider, id) => {
    const efforts = catalog.rows[provider]?.reasoning?.[id];
    return {
      ...info(provider, id, id, catalog.rows[provider]?.image),
      // The DSH switch check measures its local transcript. The ACP peer
      // receives only the new message and owns its own model context.
      context: { contextWindow: 1048576 },
      ...(efforts?.length ? { reasoning: { efforts } } : {}),
    };
  };
  const pool = new PeerPool();
  function release(id) {
    clear(id);
    installed.forEach((p) => pool.drop(JSON.stringify([id, p])));
  }
  ctx.on("agent/disposed", ({ agent }) => release(agent.id));
  ctx.on("workspace/session-stop", (request) => {
    for (const id of stoppedSessions(request)) release(id);
  });
  ctx.effect(() => () => pool.close());
  const active = new Set();
  const delegated = new Set();
  const stopRead = await installRefresh(ctx, {
    pool,
    active,
    delegated,
    isAde,
    record,
  });
  const historyFor = installReferences(ctx, {
    pool,
    search,
    active,
    delegated,
    isAde,
    stopRead,
    access: config.historyAccess ?? "mentions",
  });
  const adapter = {
    providerInfo: (id) => ({ id, name: providers[id].name }),
    providerRetryPolicy: () => ({
      mode: "normal",
      maxRetries: 0,
      retryableCodes: [],
    }),
    imageRequestPricing: () => undefined,
    imageRequestTarget: (_p, _m, image) => ({
      width: image.width,
      height: image.height,
      maxImageBytes: image.bytes,
      imageTargetBytes: image.bytes,
    }),
    listModels: (p) =>
      [auto, ...(catalog.rows[p]?.items ?? [])].map((m) =>
        info(p, m.id, m.name, catalog.rows[p]?.image),
      ),
    resolveModel: describe,
    prepareCall: (provider, model) => ({
      model: describe(provider, model),
      stream: async function* ({
        sessionId,
        signal,
        reasoningEffort,
        purpose,
      }) {
        // A title, compaction or review can carry a live session ID too.
        // Only a conversation request may consume that session's user step.
        if (purpose !== undefined)
          throw Error(
            "Choose a DSH model for auxiliary tasks. ADE agents run session turns only.",
          );
        const relay = await im.relay(sessionId, provider);
        signal.throwIfAborted();
        const agent = ctx.agents.get(sessionId);
        if (!agent || active.has(sessionId))
          throw Error("Session unavailable or busy");
        if (relay && ctx.agentPresets.composedPreset(agent.ctx) !== provider)
          throw Error("IM agent preset changed.");
        active.add(sessionId);
        const external = bindingFor(agent, provider)?.id;
        const lock = external ? JSON.stringify([provider, external]) : null;
        if (lock && delegated.has(lock)) {
          active.delete(sessionId);
          throw Error("External session is in use");
        }
        if (lock) {
          delegated.add(lock);
          await stopRead(lock);
        }
        const output = new PassThrough({ objectMode: true });
        const controller = new AbortController();
        const lifetime = AbortSignal.any([signal, controller.signal]);
        const approve = async (call) => {
          lifetime.throwIfAborted();
          if (
            ctx.agentPresets.composedPreset(agent.ctx) === provider &&
            ctx.approval.effectivePolicy(agent.session) === "never" &&
            inheritedFullAccess(agent.session.snapshotEvents())
          )
            setApprovalPolicy(agent.session, "ask");
          return (
            (await ctx.approval.request({
              agent,
              signal: lifetime,
              toolName: providers[provider].name,
              reason:
                call.rawInput == null
                  ? call.title
                  : call.title + "\n" + JSON.stringify(call.rawInput),
            })) === "allowed-once"
          );
        };
        // Keep the error observable even if the peer fails before the first pull.
        output.on("error", () => {});
        const task = runTurn({
          agent,
          provider,
          model,
          reasoningEffort,
          config: {
            isEnabled: isAde,
            history: historyFor(agent, lifetime),
            directories: (events) =>
              sessionDirectories(ctx, agent.session, events),
            forkContext: config.forkContext.get(),
            showToolDetails: config.showToolDetails.get(),
          },
          pool,
          signal: lifetime,
          approve,
          record,
          attachments: ctx.attachments,
          relay,
          publish,
          write: (text, type = "text") => output.write({ text, type }),
          catalog: (...args) => catalog.update(provider, ...args),
        }).then(
          () => output.end(),
          (err) => output.destroy(err),
        );
        try {
          let index = -1,
            blockType;
          for await (const { type, text } of output) {
            if (type !== blockType) {
              blockType = type;
              yield { type: "block-start", index: ++index, blockType };
            }
            yield { type: type + "-delta", index, text };
          }
          yield { type: "finish", reason: { kind: "stop" } };
        } finally {
          controller.abort();
          await task;
          active.delete(sessionId);
          if (lock) delegated.delete(lock);
        }
      },
    }),
  };
  let registration = ids.length ? ctx.llm.registerAdapter(ids, adapter) : null;
  ctx.on("loader/volatile-update", () => {
    const next = enabled();
    if (JSON.stringify(next) === JSON.stringify(ids)) return;
    ids.splice(0, ids.length, ...next);
    syncPresets();
    if (registration) registration.replace(ids);
    else if (ids.length) registration = ctx.llm.registerAdapter(ids, adapter);
    for (const [key, peer] of pool.peers)
      if (!peer.busy && !isAde(JSON.parse(key)[1])) pool.drop(key);
  });
}
