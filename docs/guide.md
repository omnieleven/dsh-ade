# DSH ADE guide

Connect local [Agent Client Protocol](https://agentclientprotocol.com/) agents to DeepSeek Harness. In a new conversation, open the DSH mode menu and choose an agent. The composer shows that agent’s models, reasoning options and available modes. DSH presets keep their own model list and permission controls.

DSH locks the preset when the first turn starts. Change models within the same agent at any time between turns. To use another agent, start a new session. Forks inherit the parent preset. Sessions created with earlier versions follow the provider in the last request header, even if the original preset label was a DSH mode. A global default belonging to another agent is ignored. If the model button says Model, select a model before sending.

## Session list

The new-session mode picker displays monochrome icons for external agents using local SVGs from [Lobe Icons](https://github.com/lobehub/lobe-icons) under the MIT license (LICENSE-icons). Unknown providers use initials. Sidebar rows keep their native appearance and status indicators. Hover over a conversation for the same mode label as its header.

Open **View options** and pick a mode directly in the **Agent / mode** section to filter any grouping. The menu lists current presets used by your sessions, in picker order. All modes keeps historical sessions visible even when their preset is no longer installed. Use the × beside the active mode or select **All modes** to reset it. The filter is local to the current sidebar and resets on reload.

## Remote clients

A channel that uses the same DSH host can continue an existing ADE session by passing its session ID and text to `sessionController.prompt`. Use `queue` for follow-ups. A client creating a session should supply `agentPreset` (for example `ade-codex`) to `sessionController.create`. Selecting an external model alone cannot change the session’s agent. A bridge without preset selection can switch to a session created on the desktop if it exposes that workspace.

Return final text from `agent/assistant-stream` text deltas. A bridge must handle `approval/request` for its own sessions to let the user approve from that channel. A missing approval handler cannot grant permission. Only allow trusted senders. The external process still uses its own credentials and file access. DSH tools are not inherited by external agents. Attachment support depends on what the bridge delivers.

### Official IM integration

The official DSH 0.3.0-rc.2 IM bundle is optional. It supplies QQ and Lark connectors. Telegram needs its own store, adapter and admission source. These dispatchers create hosted sessions, separate from desktop conversations. A bot normally expects DSH tool calls for replies. To publish an external agent’s final answer, install both plugins in the same profile and configure the admitted source’s `dispatch` explicitly.

```json
{
  "agentPreset": "ade-codex",
  "provider": "ade-codex",
  "model": "auto",
  "cwd": "/absolute/path/to/trusted/project",
  "output": "dsh-ade",
  "delivery": "followup"
}
```

Use one isolated chat per source. Restrict admission to trusted senders and grant write access to that chat. DSH can share one dispatcher session across multiple chats, so ADE declines the relay if there is more than one binding. The renderer sends only completed text to the triggering chat. It does not grant approvals, relay tool events or enable a bot. DSH handles approvals through the host profile. The external process can have more access than the DSH tools. Review the agent’s own permissions before enabling remote input.

## Images, files and context

Use the DSH attachment control or paste an image. ADE reads normalized images from DSH and sends ACP image blocks in input order. The adapter must advertise image prompts and the chosen model must support them. An unsupported image fails the request instead of silently dropping it. Uploaded files are identified by their DSH-managed local paths. Desktop file references remain text. Agents need access to these paths and may ask before opening them. Text-only fork fallback does not replay attachments.

The composer dock displays a context ring when the external agent reports ACP `usage_update`. Click for used and total tokens. This is the agent’s own window, distinct from the local DSH transcript and from billable usage. An unreported value stays hidden. Forks and new turns clear the previous sample.

## Install

The plugin accepts DSH 0.3.x starting at 0.3.0-rc.1. We tested rc.1, rc.2 and rc.3 on macOS. Install and sign in to your preferred ACP agent first. Install the plugin in a DSH profile with the Web UI, then restart that profile.

```sh
dsh plugin --profile web add dsh-ade@latest
dsh web
```

For the desktop profile, quit DeepSeek Harness, run `dsh plugin --profile desktop add dsh-ade@latest`, then reopen the app.

To update, stop the app or server and repeat the same installation command. For a specific version, replace `latest` with a published version number.

To build the archive from source, run `npm ci` and `npm pack`. For a separate local development profile run `npm run web`. It uses .lab for DSH state and the normal user configuration directory. Set DSH_ADE_HOME for a separate development profile with its own ade directory.

## Plugin settings

Open Plugins → DSH ADE. Provider switches update the mode list for new sessions. Disabling a provider preserves its settings and bindings. Enable it again before reopening its sessions. Settings only affect this profile. The standalone CLI reads providers.json independently.

- **Share history with branches** is on by default. A branch may inherit sensitive messages and native agent state. Turn this off to start a fresh external context in the branch. DSH still displays inherited messages.
- **Save tool previews** is off by default. Enable to persist short output excerpts and before/after snippets in the collapsed process. When supplied by the agent, context usage and session cost are shown there too.

DSH records its own runtime context and system prompt changes. ADE hides those host-only notices in external presets. Native presets and older mixed sessions keep their original notices. ADE sends the current human request to the external agent. The agent owns its system instructions, tools and compaction.

## Forks

For the same agent, ADE prefers an independent native ACP fork. The adapter must advertise fork, close and load. ADE checks the child replay against the last recorded message ID or unique exchange digest, falling back to the inherited dialogue for legacy sessions before sending the new request. A native fork can retain tool history and other agent-owned context. Only the new request is sent as a prompt. The adapter owns compaction.

If the inherited history mixes agents, the adapter lacks these capabilities, or the replay does not match the branch point, ADE sends all completed user messages and final text answers from the inherited prefix once. The adapter receives one text block with quoted exchanges followed by the current request. Some adapters prepend attachment filenames to the question, so ADE never sends conversation history as a file. This does not copy attachments, separate tool events, system prompts or reasoning. Messages themselves may quote sensitive content. A rejected native copy may still appear in the agent’s session list.

ADE does not clip or summarize history. A provider may reject a large first request before its automatic compaction runs. An adapter error is surfaced without silently retrying the prompt.

## Configure agents

For a second Claude Code installation, add a custom provider with its own ID and name, the same Claude ACP adapter command and an `env.CLAUDE_CODE_EXECUTABLE` pointing to your local executable. Keep that configuration outside the repository.

Without a configuration file, ADE checks PATH and common user installation directories at startup. The bundled [ACP Registry](https://github.com/agentclientprotocol/registry) snapshot supplies known commands, arguments and environment defaults. The plugin does not contact the registry at startup. A matching filename is a candidate, not a version or identity check. Only put trusted directories on PATH. Installed versions must support ACP. Discovery checks executables without running them, installing packages or copying credentials.

For explicit entries, create `~/.config/dsh-ade/providers.json`. Existing configurations remain allowlists unless they include `"$discover": true` at the top level. Manual entries override detected commands. Use `"enabled": false` to exclude a specific provider. Keys are unique route IDs starting with ade-. Restart DSH after changing the file or installing an agent.

```json
{
  "ade-codex": { "name": "Codex", "command": "codex-acp" },
  "ade-opencode": { "name": "OpenCode", "command": "opencode", "args": ["acp"] }
}
```

Use absolute executable paths if DSH starts with a different PATH. Optional env entries are passed to that command. Never share config files with secrets. Set enabled to false on a provider to omit it from discovery and the CLI. Changes to this file take effect after restart.

### Grok Build approvals

Set the existing Grok Build entry’s `args` in providers.json and restart the DSH profile. Keep the existing executable and environment. These launch options apply to every workspace using this provider and to resumed sessions. They do not change the shared GROK_HOME settings or the Agent / Plan / Ask menu.

| Behavior | Grok Build 2.0.15 launch arguments |
| --- | --- |
| Normal approval handling | `["--no-auto-update", "agent", "stdio"]` |
| Automatically approve tool use in trusted workspaces | `["--no-auto-update", "agent", "--always-approve", "stdio"]` |

Automatic approval can allow file changes and shell commands without a DSH prompt. Grok’s deny rules, hooks and some shell rules can still apply. Remove `--always-approve` and restart to restore normal handling. ADE never answers ACP prompts automatically on the agent’s behalf.

The default config directory follows XDG_CONFIG_HOME. Set DSH_ADE_CONFIG_DIR to relocate it, or DSH_ADE_PROVIDERS and DSH_ADE_CATALOG to override individual file locations. The optional CLI is included in the package. From source, use `node cli.js` in place of `dsh-ade`.

| Command | Purpose |
| --- | --- |
| `dsh-ade doctor` | Check handshakes and session capabilities |
| `dsh-ade discover` | Print automatically detected candidates without modifying configuration |
| `dsh-ade catalog` | Preload available models into catalog.json before startup. Opens temporary sessions without submitting prompts |

## Use

With an empty cache, choose the agent to start with its Default model. The plugin queries that agent for models. Select a specific model and allow a moment for its effort options to appear. Some adapters expose reasoning as model variants or have no effort control.

In a blank session select the external agent and click **Resume**. The menu queries ACP for the current directory and requires list and load support. It only links the conversation you choose. Open or refocus the conversation to refresh. The agent must remain available for earlier messages to be visible. DSH retains session metadata, the load request and its own new turns. Older saved transcripts are left intact. Forking with history sharing enabled may include replayed text in the new agent’s input.

Use these text commands in an external agent conversation.

- `ade models` shows the selected model, effort if available, and current catalog.
- `ade history` lists up to ten pages of sessions in the same directory.
- `ade load <id>` resumes a listed session before this agent is bound and displays its replay.

Every external conversation uses its own agent binding. The optional ade_session tool lets a DSH parent start and follow up on linked tasks with approval. Avoid concurrent writes from other clients.

## Scope and permissions

The external agent controls its own tools. ACP modes have different meanings across adapters. A single Agent mode menu keeps each adapter’s choices together. For example, Grok Build offers Agent, Plan and Ask as workflow choices. Its ACP interface exposes no permission selector. When an agent requests one-time permission over ACP and DSH policy permits asking, DSH shows a separate approval dialog. If the agent offers only a permanent grant, ADE declines or cancels. Operations handled entirely within the agent do not trigger a DSH dialog.

The menu uses ACP option names and IDs. With no explicit selection the agent keeps its own mode. Choose a mode to apply it on the next prompt and subsequent turns in this DSH session for that agent. Unavailable choices stop the prompt. Click Agent mode to query options if they haven't loaded yet. Some adapters have no mode picker. Selecting an unrestricted mode can permit actions without any DSH approval prompt.

When an external preset inherits Full access with `never`, ADE sets that session’s DSH approval policy to `ask` on the first actionable ACP permission request. This allows DSH to present the request. It grants nothing automatically. Later explicit policy changes after the first turn, other presets, native sessions and sandbox settings are preserved. No mode names are translated into DSH privileges. The native Agent Team feature manages DSH subagents and is not exposed as an ADE control. DSH does not pass its tools or sandbox to the external process.

Commands run as the local OS user with the agent's own credentials, tools and permissions. DSH can ask for approval only when the agent requests it. The plugin never selects a permanent grant. Configure trusted executables and workspaces only.

Agent progress and tool titles are stored as DSH reasoning blocks. The final answer is text. Agents without phase markers may delay answer display until turn completion. Tool output is not reproduced as a DSH tool call. Replayed history is a temporary text view. Reasoning discovery may create empty external sessions. Reasoning levels are cached in catalog.json by provider and model across restarts. Initial discovery can take a few seconds. Cached options are refreshed on selection and checked against the active session before use. The DSH-side transcript limit is separate from the external agent's context window.

## Test from source

Run `npm test` for offline tests and `npm run test:web` for a temporary DSH profile using Chrome and simulated ACP endpoints.


## Publishing

Create a GitHub release with a tag matching the package version (for example, `v0.17.3`). The release workflow publishes stable releases to npm and checks the registry integrity against the build. Prereleases run verification only. Avoid publishing the same version manually. After propagation, run `node test/install.mjs dsh-ade@latest` to check installation in a temporary Web profile.

## Resume and upgrades

Codex ACP can hold the only writer for a thread. ADE releases its Codex process after the turn and loads the same thread on the next prompt. If another client owns it, close the thread there before retrying. Local turns remain readable independently. Opening a bound conversation or returning to the window automatically checks for new agent messages. Only completed exchanges after a verified position appear. Busy or unavailable agents leave the local transcript intact. A background check may briefly start an ACP process but never prompts the model. A cold resume also shows new messages in progress when the previous position is known. Resume-only adapters can continue but cannot replay history. Forking preserves the DSH transcript. The fork starts a separate agent context and does not inherit the parent's mode override.

Versions through 0.4.0 wrote unrecognized events that DSH may refuse to reopen. Stop the affected profile first. From the unpacked plugin directory with the zstd command available, run the first line to preview affected DSH v4 compressed JSONL sessions. Use the second to migrate only the three legacy ADE event types. Each original is retained beside the converted file with a .pre-ade-05 suffix.

```sh
node scripts/repair.js /path/to/DSH_HOME
node scripts/repair.js /path/to/DSH_HOME --apply
```
