#!/usr/bin/env node
import { existsSync } from "node:fs";
import readline from "node:readline";
import { spawn } from "node:child_process";
let bridge, directories;
async function inspect(args) {
  const child = spawn(bridge.command, bridge.args, {
    env: {
      ...process.env,
      ...Object.fromEntries(bridge.env.map((e) => [e.name, e.value])),
    },
    stdio: ["pipe", "pipe", "ignore"],
  });
  try {
    const lines = readline
      .createInterface({ input: child.stdout })
      [Symbol.asyncIterator]();
    async function rpc(method, params, id = 1) {
      child.stdin.write(
        JSON.stringify({ jsonrpc: "2.0", method, params, id }) + "\n",
      );
      if (id) return JSON.parse((await lines.next()).value).result;
    }
    await rpc("initialize", { protocolVersion: "2025-06-18" });
    await rpc("notifications/initialized", {}, null);
    const { tools } = await rpc("tools/list", {}, 2);
    if (!tools.some((t) => t.name === "ade_history")) return false;
    const result = await rpc(
      "tools/call",
      { name: "ade_history", arguments: args },
      3,
    );
    if (result.isError) return false;
    if (args.action === "read")
      return result.content[0].text.includes("Focused answer");
    const { items } = JSON.parse(result.content[0].text);
    return (
      items.length === 1 &&
      items[0].title === "Updated design notes" &&
      items[0].sessionId &&
      items[0].sessionId !== "title-check" &&
      items[0].snippet.includes("Fjord671")
    );
  } finally {
    child.stdin.end();
    child.kill();
  }
}
const send = (x) => console.log(JSON.stringify({ jsonrpc: "2.0", ...x }));
const menu = {
  configOptions: [
    {
      id: "model",
      category: "model",
      type: "select",
      name: "Model",
      currentValue: "alpha",
      options: [
        { value: "alpha", name: "Alpha" },
        { value: "beta", name: "Beta" },
      ],
    },
    {
      id: "reasoning_effort",
      category: "thought_level",
      type: "select",
      name: "Effort",
      currentValue: "low",
      options: [
        { value: "low", name: "Low" },
        { value: "medium", name: "Medium" },
      ],
    },
    {
      id: "mode",
      category: "mode",
      type: "select",
      name: "Permissions",
      currentValue: "workspace-write",
      options: [
        "read-only",
        "workspace-write",
        "agent",
        "agent-full-access",
      ].map((value) => ({ value, name: value })),
    },
  ],
};
if (process.argv[1].endsWith("/claude.mjs")) {
  menu.configOptions[0].options = [{ value: "alpha", name: "Sonnet" }];
}
if (process.argv[1].endsWith("/grok.mjs")) {
  menu.configOptions.pop();
  menu.modes = {
    currentModeId: "default",
    availableModes: [
      { id: "default", name: "Agent" },
      { id: "plan", name: "Plan" },
      { id: "ask", name: "Ask" },
    ],
  };
}
let pending;
for await (const line of readline.createInterface({ input: process.stdin })) {
  if (pending && JSON.parse(line).result) {
    const result = JSON.parse(line).result.outcome;
    send({
      method: "session/update",
      params: {
        sessionId: pending.sessionId,
        update: {
          sessionUpdate: "agent_message_chunk",
          content: { type: "text", text: "decision " + result.optionId },
        },
      },
    });
    send({
      id: pending.id,
      result: { stopReason: pending.cancel ? "cancelled" : "end_turn" },
    });
    pending = undefined;
    continue;
  }
  const { id, method, params: p } = JSON.parse(line);
  const reply = (result) => send({ id, result });
  const update = (update) =>
    send({
      method: "session/update",
      params: { sessionId: p.sessionId, update },
    });
  if (["session/new", "session/load"].includes(method)) {
    bridge = p.mcpServers?.find((s) => s.name === "dsh-ade");
    directories = p.additionalDirectories;
  }
  switch (method) {
    case "initialize":
      reply({
        protocolVersion: 1,
        agentCapabilities: {
          loadSession: true,
          promptCapabilities: { embeddedContext: true, image: true },
          sessionCapabilities: {
            list: {},
            ...(process.env.ADE_TEST_ROOTS
              ? { additionalDirectories: {} }
              : {}),
            ...(process.env.ADE_TEST_SLOW_CLOSE ? { close: {} } : {}),
          },
        },
      });
      break;
    case "session/new":
      reply({ ...menu, sessionId: "fixture-" + process.pid });
      break;
    case "session/close":
      if (process.env.ADE_TEST_SLOW_CLOSE)
        await new Promise((resolve) => setTimeout(resolve, 1600));
      reply({});
      break;
    case "session/load":
      if (p.sessionId === "linked-chat") {
        await new Promise((resolve) => setTimeout(resolve, 650));
        const chunk = (role, text) =>
          update({
            sessionUpdate: role + "_message_chunk",
            content: { type: "text", text },
          });
        for (let i = 0; i < 42; i++) {
          chunk("user", "Earlier question " + i);
          chunk("agent", "Earlier reply " + i);
        }
        chunk("user", "Which release is ready?");
        chunk(
          "agent",
          "## Release report\n\n**Stable** and [documented](https://example.com).\n\n| Version | Status |\n| --- | --- |\n| 2.0 | Ready |",
        );
        chunk("user", "Show the command.");
        update({
          sessionUpdate: "agent_thought_chunk",
          content: { type: "text", text: "Check the package scripts." },
        });
        update({
          sessionUpdate: "tool_call",
          toolCallId: "read",
          title: "Inspect scripts",
          kind: "read",
          status: "pending",
        });
        update({
          sessionUpdate: "tool_call_update",
          toolCallId: "read",
          status: "completed",
          rawOutput: "private output",
        });
        chunk("agent", "Run the tests\n\n```sh\nnpm test\n```");
      }
      if (p.sessionId === "live") {
        for (const [role, text] of [
          ["user", "Hello"],
          ["agent", "progress"],
          ["agent", "Hi"],
          ["agent", " there"],
        ])
          update({
            sessionUpdate: role + "_message_chunk",
            messageId: text === "progress" ? "old" : role,
            content: { type: "text", text },
          });
        for (const [suffix, title] of [
          ["", "External"],
          [".more", "Focused"],
        ]) {
          if (
            process.env.ADE_EXTERNAL_FILE &&
            existsSync(process.env.ADE_EXTERNAL_FILE + suffix)
          ) {
            for (const role of ["user", "agent"])
              update({
                sessionUpdate: role + "_message_chunk",
                messageId: title + role,
                content: {
                  type: "text",
                  text: title + (role === "user" ? " question" : " answer"),
                },
              });
          }
        }
      }
      reply(menu);
      break;
    case "session/list":
      if (
        !p.cwd &&
        process.env.ADE_TEST_TITLES &&
        process.env.ADE_TEST_LINK_CWD
      ) {
        const renamed = existsSync(
          process.env.CODEX_HOME + "/session_index.jsonl",
        );
        reply({
          sessions: [
            {
              sessionId: "title-check",
              cwd: process.env.ADE_TEST_LINK_CWD,
              title: renamed ? "Updated design notes" : "Original design notes",
            },
          ],
        });
        break;
      }
      if (!p.cwd) {
        reply({
          sessions:
            process.env.ADE_TEST_LINK_CWD &&
            process.argv[1].endsWith("/grok.mjs")
              ? [
                  {
                    sessionId: "linked-chat",
                    cwd: process.env.ADE_TEST_LINK_CWD,
                    title: "Linked release notes",
                  },
                ]
              : [],
        });
        break;
      }
      reply({
        sessions: [
          { sessionId: "past", cwd: p.cwd, title: "Example" },
          { sessionId: "live", cwd: p.cwd, title: "Replay" },
        ],
      });
      break;
    case "session/set_mode":
      menu.modes.currentModeId = p.modeId;
      reply({});
      break;
    case "session/set_config_option":
      if (p.configId === "model") {
        menu.configOptions[1].currentValue = "low";
        menu.configOptions[1].options = [
          { value: "low", name: "Low" },
          p.value === "beta"
            ? { value: "high", name: "High" }
            : { value: "medium", name: "Medium" },
        ];
      }
      menu.configOptions.find((o) => o.id === p.configId).currentValue =
        p.value;
      reply(menu);
      break;
    case "session/prompt":
      update({ sessionUpdate: "usage_update", used: 1234, size: 5000 });
      if (p.prompt.some((b) => b.type === "image")) {
        const image = p.prompt.find((b) => b.type === "image");
        const file = p.prompt.find(
          (b) => b.type === "text" && b.text.startsWith("Uploaded file"),
        );
        const ref = file && JSON.parse(file.text.slice(file.text.indexOf("{")));
        const valid =
          ref &&
          ref.name === "fixture.txt" &&
          existsSync(ref.path) &&
          image.mimeType.startsWith("image/") &&
          image.data.length > 25 &&
          p.prompt.some((b) => b.text === "mixed input");
        update({
          sessionUpdate: "agent_message_chunk",
          content: {
            type: "text",
            text: valid
              ? "IMAGE AND FILE RECEIVED"
              : "BAD MEDIA " +
                JSON.stringify(
                  p.prompt.map((b) => [b.type, b.text?.slice(0, 38)]),
                ),
          },
        });
        reply({ stopReason: "end_turn" });
        break;
      }
      if (p.prompt.length !== 1 || p.prompt[0].type !== "text")
        throw Error("expected a single ordered text message");
      if (p.prompt[0].text.includes("Inspect @Replay")) {
        const text = p.prompt[0].text;
        const [{ sessionId }] = JSON.parse(
          text
            .split("<referenced-sessions>")[1]
            .split("</referenced-sessions>")[0],
        );
        const ok =
          !text.includes("Focused answer") &&
          text.includes("ade_history") &&
          (await inspect({ action: "read", sessionId })) &&
          text.includes("<referenced-sessions>") &&
          !text.includes("runtime-context") &&
          text.endsWith("Inspect @Replay");
        update({
          sessionUpdate: "agent_message_chunk",
          content: {
            type: "text",
            text: ok ? "EXPLICIT REFERENCE RECEIVED" : "BAD REFERENCE",
          },
        });
        reply({ stopReason: "end_turn" });
        break;
      }
      if (p.prompt[0].text === "recallkeyword") {
        const ok = await inspect({ action: "search", query: "fjord671" });
        update({
          sessionUpdate: "agent_message_chunk",
          content: {
            type: "text",
            text: ok ? "LINKED SEARCH READY" : "BAD LINKED SEARCH",
          },
        });
        reply({ stopReason: "end_turn" });
        break;
      }
      if (p.prompt[0].text === "wait") break;
      if (["ask", "deny"].includes(p.prompt[0].text)) {
        update({
          sessionUpdate: "tool_call",
          toolCallId: "test",
          title: "Read example file",
          status: "pending",
        });
        pending = {
          id,
          sessionId: p.sessionId,
          cancel: p.prompt[0].text === "deny",
        };
        send({
          id: 876,
          method: "session/request_permission",
          params: {
            sessionId: p.sessionId,
            toolCall: {
              toolCallId: "test",

              rawInput: { path: "example.txt" },
            },
            options: [
              { kind: "allow_once", optionId: "yes", name: "Yes" },
              { kind: "reject_once", optionId: "no", name: "No" },
            ],
          },
        });
        break;
      }
      update({
        sessionUpdate: "tool_call",
        toolCallId: "t1",
        title: "Read fixture",
        status: "pending",
      });
      update({
        sessionUpdate: "tool_call_update",
        toolCallId: "t1",
        status: "completed",
        content: [
          {
            type: "content",
            content: { type: "text", text: "optional tool preview" },
          },
        ],
      });
      update({
        sessionUpdate: "agent_message_chunk",
        content: {
          type: "text",
          text:
            p.sessionId +
            " " +
            menu.configOptions[0].currentValue +
            " " +
            p.prompt[0].text +
            " " +
            menu.configOptions[1].currentValue +
            " " +
            (menu.modes?.currentModeId ?? menu.configOptions[2].currentValue) +
            (p.prompt[0].text === "modelcheck" ? " Quartz482" : "") +
            (p.prompt[0].text === "delegatecheck" &&
            directories?.length === 1 &&
            directories[0].endsWith("/example-project")
              ? " MULTI_DIRECTORY_OK"
              : ""),
        },
      });
      reply({ stopReason: "end_turn" });
      break;
  }
}
