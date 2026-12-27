import { nativeMenu } from "./records.js";
import {
  readFileSync,
  existsSync,
  mkdirSync,
  renameSync,
  writeFileSync,
  rmSync,
} from "node:fs";
import { dirname } from "node:path";
import { randomUUID } from "node:crypto";
import { providers, withPeer } from "./acp.js";
import { catalogFile, cursorCLI, selectedWorkspace } from "./providers.js";

// ACP exposes thought levels for the selected model. Never apply that answer
// to the other entries in the model list.
export function snapshot(peer) {
  const items = [
    ...new Map(peer.menu.items.map((m) => [m.id, m])).values(),
  ].filter((m) => m.id !== "auto");
  const current = peer.menu.current;
  const levels = peer.reasoning?.efforts ?? [];
  const reasoning = { auto: levels };
  if (current && current !== "auto") reasoning[current] = levels;
  return {
    items,
    reasoning,
    image: peer.cap?.promptCapabilities?.image === true,
  };
}

export function createCatalog(onChange, file = catalogFile) {
  const rows = Object.create(null);
  if (existsSync(file))
    Object.assign(rows, JSON.parse(readFileSync(file, "utf8")));
  const menus = new Map();
  const inflight = new Map();
  const lifetime = new AbortController();
  function update(provider, items, efforts, model, image) {
    const previous = rows[provider];
    const reasoning = { ...previous?.reasoning, [model]: efforts ?? [] };
    const next = {
      items: [...new Map(items.map((m) => [m.id, m])).values()].filter(
        (m) => m.id !== "auto",
      ),
      reasoning,
      image: image ?? previous?.image,
    };
    if (
      !lifetime.signal.aborted &&
      JSON.stringify(next) !== JSON.stringify(previous)
    ) {
      rows[provider] = next;
      // Cache only model metadata. A read-only profile must still work.
      const temp = file + "." + randomUUID() + ".tmp";
      try {
        mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
        writeFileSync(temp, JSON.stringify(rows), { mode: 0o600, flag: "wx" });
        renameSync(temp, file);
      } catch {
        try {
          rmSync(temp, { force: true });
        } catch {}
      }
      onChange();
    }
  }
  function discover(provider, model, cwd, selected = false) {
    if (!Object.hasOwn(providers, provider) || !cwd) return;
    const spec = providers[provider];
    const launch = selected ? selectedWorkspace(spec) : spec;
    // Cursor persists model changes even on a throwaway session. Its ACP
    // menu already includes variants and no independent effort selector.
    const cursor = cursorCLI(spec);
    const key = JSON.stringify([
      provider,
      cursor ? "" : model,
      cwd,
      launch !== spec,
    ]);
    if (menus.has(key)) return menus.get(key);
    if (!inflight.has(key)) {
      const signal = AbortSignal.any([
        lifetime.signal,
        AbortSignal.timeout(30000),
      ]);
      const request = withPeer(launch, cwd, signal, async (peer) => {
        await peer.open();
        if (!cursor) {
          if (
            model !== "auto" &&
            model !== peer.menu.current &&
            !peer.menu.items.some((m) => m.id === model)
          ) {
            update(
              provider,
              peer.menu.items,
              peer.reasoning?.efforts,
              "auto",
              peer.cap.promptCapabilities?.image === true,
            );
            throw Error(
              "Model no longer available. Select a model from the refreshed list.",
            );
          }
          await peer.select(model);
        }
        signal.throwIfAborted();
        update(
          provider,
          peer.menu.items,
          peer.reasoning?.efforts,
          cursor ? "auto" : model,
          peer.cap.promptCapabilities?.image === true,
        );
        const menu = nativeMenu(peer.mode);
        menus.set(key, menu);
        return menu;
      }).finally(() => inflight.delete(key));
      inflight.set(key, request);
    }
    return inflight.get(key);
  }
  return { rows, update, discover, close: () => lifetime.abort() };
}
