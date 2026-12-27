import manifest from "./package.json" with { type: "json" };
import { modeMenu } from "./bridge.js";
export { providers } from "./providers.js";
import { spawn } from "node:child_process";
import { Readable, Writable } from "node:stream";
import {
  ClientSideConnection,
  ndJsonStream,
  PROTOCOL_VERSION,
} from "@agentclientprotocol/sdk";

export function reasoningMenu(session) {
  const option = session.configOptions?.find(
    (o) =>
      o.type === "select" &&
      (o.category === "thought_level" ||
        ["reasoning_effort", "thought_level", "effort"].includes(o.id)),
  );
  if (!option) return;
  const efforts = option.options
    .flatMap((o) => o.options ?? [o])
    .map((o) => ({ id: o.value, name: o.name || o.value }));
  if (!efforts.length) return;
  return { configId: option.id, current: option.currentValue, efforts };
}

export function modelMenu(session) {
  const option = session.configOptions?.find(
    (o) => o.category === "model" && o.type === "select",
  );
  if (option)
    return {
      configId: option.id,
      current: option.currentValue,
      items: option.options
        .flatMap((o) => o.options ?? [o])
        .map((o) => ({ id: o.value, name: o.name })),
    };
  return {
    current: session.models?.currentModelId,
    items: (session.models?.availableModels ?? []).map((o) => ({
      id: o.modelId,
      name: o.name,
    })),
  };
}

export async function permission(req, approve) {
  const once = req.options.find((o) => o.kind === "allow_once");
  const denied = req.options.find((o) => o.kind === "reject_once");
  const selected = once && (await approve(req.toolCall)) ? once : denied;
  return {
    outcome: selected
      ? { outcome: "selected", optionId: selected.optionId }
      : { outcome: "cancelled" },
  };
}

// Only peers advertising the ACP capability may receive additional roots.
// Pure history reads and model probes never set a workspace on their peer.
export function sessionParams(peer) {
  const params = { cwd: peer.cwd, mcpServers: peer.mcpServers ?? [] };
  if (
    peer.cap.sessionCapabilities?.additionalDirectories &&
    peer.additionalDirectories?.length
  )
    params.additionalDirectories = peer.additionalDirectories;
  return params;
}

export class Peer {
  constructor({ command, args = [], env: extra = {} }, cwd) {
    this.cwd = cwd;
    this.calls = new Map();
    const env = { ...process.env, ...extra };
    for (const key of Object.keys(env))
      if (key.startsWith("DSH_") || key === "ELECTRON_RUN_AS_NODE")
        delete env[key];
    const child = (this.child = spawn(command, args, {
      env,
      cwd,
      stdio: ["pipe", "pipe", "ignore"],
      detached: process.platform !== "win32",
    }));
    child.on("error", (err) => {
      this.error = err;
    });
    child.stdin.on("error", () => {});
    const stream = ndJsonStream(
      Writable.toWeb(child.stdin),
      Readable.toWeb(child.stdout),
    );
    this.rpc = new ClientSideConnection(
      () => ({
        requestPermission: async (req) => {
          if (req.sessionId !== this.id || !this.onAsk)
            return { outcome: { outcome: "cancelled" } };
          const decision = await permission(req, async (call) => {
            const prior = this.calls.get(call.toolCallId);
            const title =
              call.title?.trim() ||
              prior?.title ||
              call.kind ||
              prior?.kind ||
              call.toolCallId;
            const rawInput = call.rawInput ?? prior?.rawInput;
            if (!title || (title === call.toolCallId && rawInput == null))
              return false;
            return this.onAsk({ ...call, title, rawInput });
          });
          if (
            !req.options.some(
              (o) =>
                o.kind === "allow_once" &&
                o.optionId === decision.outcome.optionId,
            )
          )
            this.denied = true;
          return decision;
        },
        sessionUpdate: async ({ sessionId, update: u }) => {
          const expected = this.loadingId ?? this.id;
          if (expected && sessionId !== expected) return;
          if (u.sessionUpdate === "current_mode_update" && this.mode)
            this.mode.current = u.currentModeId;
          if (u.sessionUpdate === "config_option_update") this.updateMenu(u);
          if (
            this.onAsk &&
            (u.sessionUpdate === "tool_call" ||
              u.sessionUpdate === "tool_call_update")
          ) {
            const prior = this.calls.get(u.toolCallId);
            this.calls.set(u.toolCallId, {
              title: u.title || prior?.title,
              kind: u.kind ?? prior?.kind,
              rawInput: u.rawInput ?? prior?.rawInput,
            });
          }
          if (
            u.sessionUpdate === "tool_call_update" &&
            !u.title &&
            this.calls.has(u.toolCallId)
          ) {
            this.onUpdate?.({
              ...u,
              title: this.calls.get(u.toolCallId).title,
            });
          } else this.onUpdate?.(u);
        },
      }),
      stream,
    );
  }
  close() {
    if (this.closed) return;
    this.closed = true;
    this.child.stdin.end();
    const kill = (sig) => {
      if (
        this.child.pid &&
        this.child.exitCode === null &&
        !this.child.signalCode
      )
        try {
          if (process.platform === "win32") this.child.kill(sig);
          else process.kill(-this.child.pid, sig);
        } catch {}
    };
    kill("SIGTERM");
    setTimeout(() => kill("SIGKILL"), 1500).unref();
  }
  async init() {
    const hello = await this.rpc.initialize({
      protocolVersion: PROTOCOL_VERSION,
      clientCapabilities: {},
      clientInfo: { name: manifest.name, version: manifest.version },
    });
    if (hello.protocolVersion !== PROTOCOL_VERSION)
      throw Error("Unsupported ACP version");
    this.cap = hello.agentCapabilities ?? {};
    return hello.agentInfo;
  }
  async history() {
    if (!this.cap.sessionCapabilities?.list)
      throw Error("This agent does not support session/list");
    const sessions = [];
    let cursor;
    for (let page = 0; page < 10; page++) {
      const response = await this.rpc.listSessions({ cwd: this.cwd, cursor });
      sessions.push(...response.sessions);
      if (!response.nextCursor || response.nextCursor === cursor) break;
      cursor = response.nextCursor;
    }
    return sessions.filter((s) => s.cwd === this.cwd);
  }
  async open(id) {
    const params = sessionParams(this);
    if (id && !this.cap.loadSession && !this.cap.sessionCapabilities?.resume)
      throw Error(
        "This agent cannot resume sessions. Start a new conversation.",
      );
    let result;
    this.loadingId = id;
    const request = () =>
      id
        ? this.cap.loadSession
          ? this.rpc.loadSession({ ...params, sessionId: id })
          : this.rpc.resumeSession({ ...params, sessionId: id })
        : this.rpc.newSession(params);
    try {
      try {
        result = await request();
      } catch (error) {
        // The previous writer may still be releasing its lease after close.
        // Retry only the rejected load, never a prompt or session creation.
        if (!id || error.data?.reason !== "thread_active_writer") throw error;
        await new Promise((resolve) => setTimeout(resolve, 1200));
        if (this.closed) throw error;
        result = await request();
      }
    } catch (error) {
      if (
        error.code === -32600 &&
        typeof error.data?.workspacePath === "string" &&
        /Workspace Trust Required/i.test(error.message)
      ) {
        throw Error(
          "Cursor needs workspace trust. Open Cursor Agent in this directory to confirm trust, then try again. No message was sent.",
          { cause: error },
        );
      }
      if (error.data?.reason === "thread_active_writer")
        throw Error(
          "Codex is open in another client. Close that thread there, then retry here. No message was sent.",
          { cause: error },
        );
      throw error;
    } finally {
      this.loadingId = undefined;
    }
    this.id = id ?? result.sessionId;
    this.mode = undefined;
    this.defaults = new Map();
    this.updateMenu(result);
    this.initialModel = this.menu.current;
  }
  updateMenu(result) {
    this.mode = modeMenu(result) ?? this.mode;
    this.menu = modelMenu(result);
    this.reasoning = reasoningMenu(result);
    this.defaults ??= new Map();
    if (this.reasoning && !this.defaults.has(this.menu.current))
      this.defaults.set(this.menu.current, this.reasoning.current);
  }
  async setMode(value) {
    const mode = this.mode;
    if (!mode?.values.includes(value)) throw Error("Unsupported ACP mode");
    if (mode.current === value) return;
    if (mode.id) {
      const response = await this.rpc.setSessionConfigOption({
        sessionId: this.id,
        configId: mode.id,
        value,
      });
      this.updateMenu(response);
      if (modeMenu(response)?.current !== value)
        throw Error("Agent did not confirm mode");
    } else {
      await this.rpc.setSessionMode({ sessionId: this.id, modeId: value });
      mode.current = value;
    }
  }
  async setEffort(value) {
    const option = this.reasoning;
    const effort = value ?? this.defaults.get(this.menu.current);
    if (!effort || effort === option?.current) return;
    if (!option?.efforts.some((e) => e.id === effort))
      throw Error("Unsupported reasoning effort: " + effort);
    const response = await this.rpc.setSessionConfigOption({
      sessionId: this.id,
      configId: option.configId,
      value: effort,
    });
    this.updateMenu(response);
    if (this.reasoning?.current !== effort)
      throw Error("Agent did not confirm the reasoning effort");
  }
  async select(model) {
    if (model === "auto") model = this.initialModel;
    if (!model || model === this.menu.current) return;
    if (!this.menu.items.some((m) => m.id === model))
      throw Error("Model unavailable. Send ade models to refresh the list.");
    if (this.menu.configId) {
      const response = await this.rpc.setSessionConfigOption({
        sessionId: this.id,
        configId: this.menu.configId,
        value: model,
      });
      this.updateMenu(response);
      if (this.menu.current !== model)
        throw Error("Agent did not confirm the model change");
    } else {
      await this.rpc.request("session/set_model", {
        sessionId: this.id,
        modelId: model,
      });
      this.menu.current = model;
    }
  }
  async prompt(text, signal) {
    this.denied = false;
    this.calls.clear();
    const cancel = () =>
      this.rpc.cancel({ sessionId: this.id }).catch(() => {});
    signal.throwIfAborted();
    signal.addEventListener("abort", cancel, { once: true });
    try {
      const result = await this.rpc.prompt({
        sessionId: this.id,
        prompt: Array.isArray(text) ? text : [{ type: "text", text }],
      });
      signal.throwIfAborted();
      if (result.stopReason === "cancelled")
        return { cancelled: true, denied: this.denied };
      if (result.stopReason !== "end_turn")
        throw Error("ACP stopped: " + result.stopReason);
    } finally {
      this.calls.clear();
      signal.removeEventListener("abort", cancel);
    }
  }
}

export class PeerPool {
  peers = new Map();
  // ACP sets roots when opening a session, never on a prompt. Do not reuse
  // a running peer with stale access after a workspace folder is removed.
  checkDirectories(key, directories) {
    const peer = this.peers.get(key);
    if (
      !peer?.id ||
      !peer.cap.sessionCapabilities?.additionalDirectories ||
      JSON.stringify(peer.additionalDirectories ?? []) ===
        JSON.stringify(directories)
    )
      return;
    if (peer.busy) throw Error("ACP session is busy");
    if (!peer.cap.loadSession && !peer.cap.sessionCapabilities.resume)
      throw Error("Workspace folders changed. This agent needs a new session.");
    this.drop(key);
  }
  drop(key) {
    const peer = this.peers.get(key);
    if (!peer) return;
    this.peers.delete(key);
    clearTimeout(peer.idle);
    peer.close();
  }
  close() {
    for (const key of this.peers.keys()) this.drop(key);
  }
}

export async function withPeer(provider, cwd, signal, run, pool, key) {
  signal.throwIfAborted();
  const cached = pool?.peers.get(key);
  if (cached?.busy) throw Error("ACP session is busy");
  const peer = cached ?? new Peer(provider, cwd);
  peer.busy = true;
  clearTimeout(peer.idle);
  if (pool && !cached) {
    pool.peers.set(key, peer);
    peer.rpc.closed.then(() => {
      if (pool.peers.get(key) === peer) pool.drop(key);
    });
  }
  let timer,
    abort,
    success = false;
  const interrupted = new Promise((_, reject) => {
    abort = () => reject(signal.reason);
    signal.addEventListener("abort", abort, { once: true });
    timer = setTimeout(() => reject(Error("ACP connection timed out")), 30000);
    peer.disconnected = () =>
      reject(
        peer.error ?? Error("ACP connection closed. Check " + provider.command),
      );
    if (!cached) peer.rpc.closed.then(() => peer.disconnected?.());
  });
  try {
    const info = cached
      ? peer.info
      : await Promise.race([peer.init(), interrupted]);
    peer.info = info;
    clearTimeout(timer);
    signal.throwIfAborted();
    const value = await Promise.race([run(peer, info), interrupted]);
    success = true;
    return value;
  } finally {
    clearTimeout(timer);
    signal.removeEventListener("abort", abort);
    peer.disconnected = peer.onAsk = peer.onUpdate = undefined;
    peer.busy = false;
    // Codex holds a single-writer lease for the lifetime of its ACP process.
    const release =
      peer.cap?.loadSession &&
      peer.info?.name === "@agentclientprotocol/codex-acp";
    if (success && pool && peer.id && !release) {
      if (peer.cap?.loadSession || peer.cap?.sessionCapabilities?.resume)
        peer.idle = setTimeout(() => pool.drop(key), 300000).unref();
    } else {
      pool?.peers.delete(key);
      if (signal.aborted) setTimeout(() => peer.close(), 250).unref();
      else {
        if (peer.id && peer.cap?.sessionCapabilities?.close) {
          await Promise.race([
            peer.rpc.closeSession({ sessionId: peer.id }).catch(() => {}),
            new Promise((resolve) => setTimeout(resolve, 2000).unref()),
          ]);
        }
        peer.close();
      }
    }
  }
}
