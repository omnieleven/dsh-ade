#!/usr/bin/env node
import { existsSync } from "node:fs";
import readline from "node:readline";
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
  switch (method) {
    case "initialize":
      reply({
        protocolVersion: 1,
        agentCapabilities: {
          loadSession: true,
          promptCapabilities: { embeddedContext: true, image: true },
          sessionCapabilities: { list: {} },
        },
      });
      break;
    case "session/new":
      reply({ ...menu, sessionId: "fixture-" + process.pid });
      break;
    case "session/load":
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
        status: "completed",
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
            (menu.modes?.currentModeId ?? menu.configOptions[2].currentValue),
        },
      });
      reply({ stopReason: "end_turn" });
      break;
  }
}
