import { test } from "node:test";
import assert from "node:assert/strict";
import { installPresets } from "../presets.js";

async function fixture(preset, provider, last) {
  const registry = new Map(),
    hooks = {},
    ids = ["ade-a", "ade-b"];
  const agent = {
    ctx: { preset },
    session: { id: "s", requestHeader: () => last && { config: last } },
    model: {
      current: () => selection,
      select: (choice) => {
        selection = choice;
      },
    },
  };
  let selection = { provider, model: "default" };
  const ctx = {
    agentPresets: {
      composedPreset: (c) => c.preset,
      register: (def) => {
        registry.set(def.id, def);
        return () => registry.delete(def.id);
      },
    },
    effect: () => {},
    on: (k, fn) => (hooks[k] = fn),
    agents: new Map([["s", agent]]),
  };
  const update = await installPresets(
    ctx,
    { "ade-a": { name: "A" }, "ade-b": { name: "B" } },
    ids,
  );
  hooks["agent/created"]({ agent });
  return {
    registry,
    ids,
    update,
    current: agent.model.current,
    preset: async (value) => {
      agent.ctx.preset = value;
      hooks["agent-preset/selected"]("s");
      await Promise.resolve();
    },
    step: (provider) =>
      hooks["agent/pre-step"](
        { agent, modelSelection: { provider } },
        () => true,
      ),
  };
}
test("blank sessions follow the preset and keep the native model when returning", async () => {
  const f = await fixture("standard", "native");
  await f.preset("ade-a");
  assert.deepEqual(f.current(), { provider: "ade-a", model: "auto" });
  await f.preset("ade-b");
  assert.equal(f.current().provider, "ade-b");
  await f.preset("minimal");
  assert.equal(f.current().provider, "native");
  assert.throws(() => f.step("ade-a"), /unavailable/);
  assert.equal(f.step("native"), true);
});
test("a legacy mixed session follows the last request, ignoring a stale selection", async () => {
  const f = await fixture("standard", "ade-b", {
    provider: "ade-a",
    model: "alpha",
    reasoningEffort: "high",
  });
  assert.deepEqual(f.current(), {
    provider: "ade-a",
    model: "alpha",
    reasoningEffort: "high",
  });
  assert.throws(() => f.step("ade-b"), /unavailable/);
  assert.throws(() => f.step("native"), /unavailable/);
  assert.equal(f.step("ade-a"), true);
});
test("a saved external default cannot run in a new native session", async () => {
  const f = await fixture("standard", "ade-b");
  assert.throws(() => f.step("ade-b"), /unavailable/);
});
test("a disabled preset is withdrawn and cannot silently fall through", async () => {
  const f = await fixture("ade-b", "native", {
    provider: "ade-a",
    model: "other",
  });
  assert.equal(f.current().provider, "ade-b");
  f.ids.pop();
  await f.update();
  assert.deepEqual([...f.registry.keys()], ["ade-a"]);
  assert.throws(() => f.step("ade-b"), /unavailable/);
  assert.throws(() => f.step("ade-a"), /unavailable/);
  f.ids.push("ade-b");
  await f.update();
  assert.equal(f.registry.get("ade-b").name, "B");
  assert.equal(f.step("ade-b"), true);
});
