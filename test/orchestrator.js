// Deterministic native DSH model. Only installed in the temporary browser test.
export const inject = ["llm", "sessionController"];
export function apply(ctx) {
  // Exercise the same DSH interfaces as a messaging bridge, with no network.
  let remoteId,
    reply = "";
  const chat = {
    key: "test",
    source: "channel",
    bot: "fixture",
    ref: { id: "one" },
  };
  const current = !!ctx.get("workspaceRegistry")?.environments;
  const session = {
    output: "dsh-ade",
    composition: { provider: "ade-grok", agentPreset: "ade-grok" },
    ...(current
      ? { owner: "dispatcher", key: "im:dispatcher:channel", chat: chat.key }
      : { bindings: [{ chat: chat.key, writable: true }] }),
  };
  let renderer;
  ctx.provide("im", {
    sessions: {
      get: (id) => (id === remoteId ? session : undefined),
      trigger: () => ({ chat }),
    },
    sources: {
      get: (id) =>
        id === chat.source
          ? {
              bot: chat.bot,
              chats: [chat.ref.id],
              writable: true,
              dispatch: { ...session.composition, output: session.output },
            }
          : undefined,
    },
    resolveChat: async (request) => {
      if (request.kind !== "output" || request.purpose !== "output")
        throw Error("Unexpected IM authorization");
      console.log("IM_OUTPUT_AUTHORIZED");
      return request.trigger.chat;
    },
    outputs: {
      register: (output) => {
        renderer = output;
        return () => {
          renderer = undefined;
        };
      },
    },
  });
  ctx.on(
    "approval/request",
    (request, next) => {
      if (!remoteId || request.agent.session.id !== remoteId) return next();
      console.log("BRIDGE_APPROVAL_REJECTED");
      return "rejected";
    },
    { global: true, prepend: true },
  );
  ctx.on(
    "agent/assistant-stream",
    ({ agent, frame }) => {
      if (!remoteId || agent.session.id !== remoteId) return;
      if (frame.chunk?.type === "text-delta") reply += frame.chunk.text;
      if (frame.type === "end") {
        console.log("BRIDGE_REPLY", reply);
        if (reply === "decision no")
          setTimeout(
            () =>
              agent.followup({
                id: crypto.randomUUID(),
                role: "user",
                source: { kind: "im", form: "relay" },
                content: [{ type: "text", text: "im-fixture" }],
              }),
            150,
          );
        if (reply.includes("im-fixture")) {
          const activity = {
            trigger: { chat },
            session,
            status: "done",
            segments: [
              { kind: "reasoning", text: "not relayed" },
              { kind: "text", text: reply },
            ],
          };
          renderer
            .begin(activity, {
              chat: "test",
              send: (text) => console.log("IM_FINAL", text),
            })
            .end(activity);
        }
        reply = "";
      }
    },
    { global: true },
  );
  ctx.on("session/event", (session, e) => {
    if (
      e.type === "user/message" &&
      e.data.content[0]?.text === "recallkeyword"
    ) {
      const engine = ctx.get("sessionSearch");
      if (engine)
        engine
          .search(
            {
              query: "fjord671",
              scope: { kind: "workspace", paths: [session.header.cwd] },
              excludeSessionIds: [session.id],
              limit: 10,
            },
            { signal: AbortSignal.timeout(5000) },
          )
          .then(({ items }) => {
            if (
              items.length === 1 &&
              items[0].title === "Updated design notes" &&
              items[0].match.snippet.includes("Fjord671") &&
              items[0].match.seq === null
            )
              console.log("NATIVE_SEARCH_LINK_OK");
          })
          .catch((e) => console.log("NATIVE_SEARCH_FAILED", e.message));
    }
    if (
      e.type === "assistant/message" &&
      e.data.message.content.some((part) =>
        part.text?.includes("MULTI_DIRECTORY_OK"),
      )
    )
      console.log("MULTI_DIRECTORY_OK");
    if (e.type === "approval/asked") {
      const policies = session
        .snapshotEvents()
        .filter((event) => event.type === "approval/policy")
        .map((event) => event.data.policy);
      console.log("APPROVAL_CHAIN", e.data.toolName, policies.join(","));
    }
    if (
      e.type === "user/message" &&
      e.data.source.kind === "user" &&
      e.data.content[0]?.text === "restored"
    ) {
      setTimeout(async () => {
        const api = ctx.sessionController;
        const send = (sessionId, mode, text) =>
          api.prompt(
            {
              sessionId,
              mode,
              requestId: "qq-" + crypto.randomUUID(),
              content: [{ type: "text", text }],
            },
            new AbortController().signal,
          );
        await send(session.id, "queue", "remote-continue");
        const child = await api.create({
          cwd: process.env.ADE_TEST_PROJECT ?? session.header.cwd,
          agentPreset: "ade-grok",
        });
        remoteId = child.sessionId;
        await send(remoteId, "steer", "remote-new");
        await send(remoteId, "queue", "ask");
        const legacy = await api.create({
          cwd: process.env.ADE_TEST_PROJECT ?? session.header.cwd,
          agentPreset: "ade-cursor",
        });
        await send(legacy.sessionId, "queue", "cursor-history");
      }, 400);
    }
    if (e.type === "user/message" && e.data.source.kind === "model-selection")
      console.log("ADE_NOTICE", e.data.turn);
    if (
      e.type === "system/message" &&
      e.data.message.source?.sections?.some(
        (s) => s.name === "deployment:persona-prefix",
      )
    )
      console.log("ADE_PERSONA", e.data.turn);
  });
  const meta = { provider: "mock", id: "driver", name: "Local test driver" };
  const sdk = { provider: "cursor", id: "sdk", name: "SDK fixture" };
  ctx.llm.registerAdapter(["cursor"], {
    providerInfo: () => ({ id: "cursor", name: "Cursor" }),
    providerRetryPolicy: () => undefined,
    listModels: () => [sdk],
    resolveModel: () => sdk,
    prepareCall: () => {
      throw Error("Unexpected SDK model call");
    },
  });
  ctx.llm.registerAdapter(["mock"], {
    providerInfo: () => ({ id: "mock", name: "Offline" }),
    providerRetryPolicy: () => undefined,
    listModels: () => [meta],
    resolveModel: () => meta,
    prepareCall: () => ({
      model: meta,
      stream: async function* ({ messages, tools, sessionId, signal }) {
        if (!tools?.some((t) => t.name === "ade_session"))
          throw Error("ade_session tool missing");
        const result = messages.findLast((m) => m.role === "tool");
        if (!result) {
          const registry = ctx.get("workspaceRegistry");
          if (registry?.environments) {
            const owner = registry.resolveBySession(sessionId);
            const id = owner.defaultEnvironmentId;
            const env = registry.environments;
            await env.setResources(id, [
              { kind: "dir", path: env.mainDirectory(id) },
              { kind: "dir", path: process.env.ADE_TEST_PROJECT },
            ]);
          }
          // An auxiliary request can carry a running agent's real session ID.
          // It must not execute that agent's current user step through ACP.
          const call = await ctx.llm.prepareCall(
            { provider: "ade-codex", model: "alpha" },
            signal,
          );
          const chunks = await Array.fromAsync(
            call.stream({
              ...call.config,
              messages,
              sessionId,
              signal,
              purpose: "session-title",
            }),
          );
          if (
            chunks.length !== 1 ||
            chunks[0].reason?.kind !== "error" ||
            !chunks[0].reason.failure.message.includes("auxiliary tasks")
          )
            throw Error("Unexpected auxiliary response");
          console.log("AUXILIARY_BLOCKED");
          const block = {
            type: "tool-call",
            name: "ade_session",
            id: "first",
            arguments: JSON.stringify({
              action: "start",
              provider: "ade-codex",
              prompt: "delegatecheck",
            }),
          };
          yield { type: "block-start", index: 0, blockType: "tool-call" };
          yield { type: "block-end", index: 0, block };
          yield { type: "finish", reason: { kind: "tool-calls" } };
        } else {
          yield {
            type: "text-delta",
            index: 0,
            text: "TOOL RESULT Quartz482 " + JSON.stringify(result.content),
          };
          yield { type: "finish", reason: { kind: "stop" } };
        }
      },
    }),
  });
}
