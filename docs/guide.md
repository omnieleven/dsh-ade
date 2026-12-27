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

The optional [DSH IM bundle](https://github.com/deepseek-ai/deepseek-harness/tree/dsh-v0.4.0-rc.1/packages/experimental/im-bundle) supplies QQ and Lark connectors. Telegram needs its own store, adapter and admission source. These dispatchers create hosted sessions, separate from desktop conversations. To publish an external agent’s final answer, install both plugins in the same profile and configure the admitted source’s `dispatch` explicitly.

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

Use one isolated chat per source. Restrict admission to trusted senders. DSH 0.3 requires one writable binding. For 0.4, set the source's `bot` to one bot ID, `chats` to a list containing one exact platform chat ID, and `writable` to `true`. Use a dedicated source for a thread. A group rule alone can admit several threads to the same dispatcher. ADE checks the active source and asks DSH to authorize the triggering chat before execution and at delivery.

The renderer sends only completed text to the triggering chat. It does not grant approvals, relay tool events or enable a bot. DSH handles approvals through the host profile. The external process can have more access than the DSH tools. Review the agent’s own permissions before enabling remote input.

## Images, files and context

Use the DSH attachment control or paste an image. ADE reads normalized images from DSH and sends ACP image blocks in input order. The adapter must advertise image prompts and the chosen model must support them. An unsupported image fails the request instead of silently dropping it. Uploaded files are identified by their DSH-managed local paths. Desktop file references remain text. Agents need access to these paths and may ask before opening them. Text-only fork fallback does not replay attachments.

The composer dock displays a context ring when the external agent reports ACP `usage_update`. Click for used and total tokens. This is the agent’s own window, distinct from the local DSH transcript and from billable usage. An unreported value stays hidden. Forks and new turns clear the previous sample.

## Install

DSH ADE 0.20.1 accepts DSH 0.3.x and 0.4.x starting at 0.3.0-rc.1. Install and sign in to your preferred ACP agent first. Install the plugin in a DSH profile with the Web UI, then restart that profile.

```sh
dsh plugin --profile web add dsh-ade@latest
dsh web
```

For the desktop profile, quit DeepSeek Harness, run `dsh plugin --profile desktop add dsh-ade@latest`, then reopen the app.

To update, stop the app or server and repeat the same installation command. For a specific version, replace `latest` with a published version number.

See [development and release checks](../DESIGN.md#release-checks) to build or test the plugin from source.

## Upgrading to DSH 0.4

You can update ADE on DSH 0.3 before upgrading the host. Keep the same DSH profile and agent configuration. The plugin reuses existing session IDs, ACP bindings, titles and mode selections. Use the same installation of DSH to manage a profile's packages, since Desktop and a standalone CLI can use different pnpm stores.

Before starting DSH 0.4 for the first time, back up your DSH data if you may need to return to 0.3. DSH upgrades [workspace environments](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.4.0-rc.1/docs/upgrade-guide/v0.4.0-alpha.1/workspace-environment/guide.md) and [scheduled tasks](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.4.0-rc.1/docs/upgrade-guide/v0.4.0-alpha.1/workspace-identity-by-id/guide.md). A session that records a 0.4 environment change may also need its previous log to reopen in 0.3.

- **Folders.** A session created in DSH keeps its main directory. When an ACP agent advertises `additionalDirectories`, ADE passes the session's other usable workspace folders on open, resume and fork. An edited folder list takes effect on the next turn. An agent that cannot resume needs a new session. Existing external links, IM relays, history reads and model probes receive no extra roots. The agent enforces its own permissions.
- **Discovery.** When multiple workspaces share a main directory, ADE leaves a newly discovered link ungrouped. Delegated tasks use the parent workspace ID when its main folder matches the approved directory. Follow-up approvals reflect the child session's saved environment.
- **Archive and delete.** Archiving with a stop request ends the active ACP process and keeps the original conversation. In DSH 0.4.0-rc.1 permanent deletion can fail with `SessionAlreadyOwnedError` while DSH holds the session open. Close and restart the host before retrying. Deleting a local link leaves the agent's copy intact. To keep it out of automatic discovery, archive it or exclude its agent session ID.
- **Search.** Native [session search](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.4.0-rc.1/docs/upgrade-guide/v0.4.0-alpha.2/session-search-service/guide.md) can match text recorded by DSH. You can also [search linked conversations](#search-linked-conversations) from the same sidebar. The Agent / mode filter applies to both.
- **Auxiliary models.** Choose a DSH model provider for background tasks such as titles, summaries and reviews. ADE agent routes accept conversation turns only.

## Plugin settings

Open Plugins → DSH ADE. Provider switches update the mode list for new sessions. Disabling a provider preserves its settings and bindings. Enable it again before reopening its sessions. Settings only affect this profile. The standalone CLI reads providers.json independently.

- **Share history with branches** is on by default. A branch may inherit sensitive messages and native agent state. Turn this off to start a fresh external context in the branch. DSH still displays inherited messages.
- **Save tool previews** is off by default. Tool names and status remain visible with previews off. Enable to retain short output excerpts and before/after snippets for future turns. Expand the process and the reasoning row, then expand a tool to see its preview. Consecutive updates for the same call share one row. Excerpts can include secrets. Turning previews off leaves earlier records intact.

DSH records its own runtime context and system prompt changes. ADE hides those host-only notices in external presets. Native presets and older mixed sessions keep their original notices. ADE sends the current human request to the external agent. The agent owns its system instructions, tools and compaction.

## Forks

For the same agent, ADE prefers an independent native ACP fork. The adapter must advertise fork, close and load. ADE checks the child replay against the last recorded message ID or unique exchange digest, falling back to the inherited dialogue for legacy sessions before sending the new request. A native fork can retain tool history and other agent-owned context. Only the new request is sent as a prompt. The adapter owns compaction.

If the inherited history mixes agents, the adapter lacks these capabilities, or the replay does not match the branch point, ADE sends all completed user messages and final text answers from the inherited prefix once. The adapter receives one text block with quoted exchanges followed by the current request. Some adapters prepend attachment filenames to the question, so ADE never sends conversation history as a file. This does not copy attachments, separate tool events, system prompts or reasoning. Messages themselves may quote sensitive content. A rejected native copy may still appear in the agent’s session list.

ADE does not clip or summarize history. A provider may reject a large first request before its automatic compaction runs. An adapter error is surfaced without silently retrying the prompt.

## Configure agents

Without a configuration file, ADE checks PATH and common user installation directories at startup. The bundled [ACP Registry](https://github.com/agentclientprotocol/registry) snapshot supplies known commands, arguments and environment defaults. The plugin does not contact the registry at startup. A matching filename is a candidate, not a version or identity check. Only put trusted directories on PATH. Installed versions must support ACP. Discovery checks executables without running them, installing packages or copying credentials.

For explicit entries, create `~/.config/dsh-ade/providers.json`. Existing configurations remain allowlists unless they include `"$discover": true` at the top level. Manual entries override detected commands. Use `"enabled": false` to exclude a specific provider. Keys are unique route IDs starting with ade-. Restart DSH after changing the file or installing an agent.

```json
{
  "ade-codex": { "name": "Codex", "command": "codex-acp" },
  "ade-opencode": { "name": "OpenCode", "command": "opencode", "args": ["acp"] }
}
```

Use absolute executable paths if DSH starts with a different PATH. Optional env entries are passed to that command. Never share config files with secrets. Set enabled to false on a provider to omit it from discovery and the CLI. Changes to this file take effect after restart.

### Grok Build and existing Cursor sessions

When both `ade-grok` and `ade-cursor` are enabled, choose **Grok Build** for new sessions and delegated tasks. The Grok Build sidebar filter includes previous Cursor sessions. Hover over a session to see which CLI owns it. Searching for Cursor still finds the older sessions.

Keep the Cursor CLI and its provider configured to continue old conversations. Each CLI retains its own tools, settings, model IDs and session store. ADE leaves existing bindings intact. If Grok Build is disabled, the Cursor entry returns to the picker.

A model in a built-in DSH mode uses its registered model provider. To run the CLI with its own tools and account, choose the agent in the new-session mode menu.

By default, Cursor checks workspace trust. If the CLI refuses a new directory, open it interactively in that directory to review trust. If you trust every project you choose for Cursor, you can instead opt in on its existing entry in `providers.json` and restart DSH.

```json
{
  "ade-cursor": {
    "name": "Cursor",
    "command": "cursor-agent",
    "args": ["acp"],
    "trustSelectedWorkspace": true
  }
}
```

This passes `--trust` to Cursor for the selected workspace during interactive model and mode discovery and direct execution. The CLI can load project configuration. Only use this option with trusted projects. ADE adds no force or automatic approval flag. Background discovery and history readers use the original command. Remove the option and restart to return to Cursor's own checks.

### Grok Build approvals

Set the existing Grok Build entry’s `args` in providers.json and restart the DSH profile. Keep the existing executable and environment. These launch options apply to every workspace using this provider and to resumed sessions. They do not change the shared GROK_HOME settings or the Agent / Plan / Ask menu.

| Behavior | Grok Build 2.0.15 launch arguments |
| --- | --- |
| Normal approval handling | `["--no-auto-update", "agent", "stdio"]` |
| Automatically approve tool use in trusted workspaces | `["--no-auto-update", "agent", "--always-approve", "stdio"]` |

Automatic approval can allow file changes and shell commands without a DSH prompt. Grok’s deny rules, hooks and some shell rules can still apply. Remove `--always-approve` and restart to restore normal handling. ADE never answers ACP prompts automatically on the agent’s behalf.

### Configuration paths and CLI

The default config directory follows `XDG_CONFIG_HOME`. Set `DSH_ADE_CONFIG_DIR` to relocate it, or `DSH_ADE_PROVIDERS` and `DSH_ADE_CATALOG` to override individual file locations. The optional CLI is included in the package. From source, use `node cli.js` in place of `dsh-ade`.

| Command | Purpose |
| --- | --- |
| `dsh-ade doctor` | Check handshakes and session capabilities |
| `dsh-ade discover` | Print automatically detected candidates without modifying configuration |
| `dsh-ade catalog` | Preload available models into catalog.json before startup. Opens temporary sessions without submitting prompts |

## Automatic discovery

Enable **Discover existing sessions** in plugin settings to query each enabled ACP adapter at startup, then refresh individual adapters when their session files change. The default is off. DSH will show project paths and titles across local projects, including on clients with access to the corresponding sessions. Enabling this starts the configured executables. Use it only with trusted adapters and projects.

The plugin watches the session directories of Codex, Claude Code and CodeBuddy by default. For other adapters or custom profiles, set `sessionDirectory` to an absolute path in the provider entry. Use a dedicated session directory, since the watch is recursive. Changes to JSON, JSONL, compressed JSONL (`.jsonl.zst`), DB and SQLite files trigger an ACP listing. Repeated session writes are grouped, with at most one scan per minute for those notifications. For the default Codex store, ADE also checks the modification time of `session_index.jsonl` so a rename can trigger a listing without a new message. These notifications are grouped separately, with at least ten seconds between scans. Watched stores are checked hourly as a safeguard. Adapters without a usable watcher fall back to five-minute checks. Set `sessionDirectory` to `false` to use that fallback.

Only conversations returned by the adapter with a title, a local directory and replay support are linked. Some adapters only list the current directory. Exclude specific native IDs with `excludeSessionIds` on a provider in your private configuration. Archiving a link in DSH hides it without archiving the original. Turning discovery off stops scanning and leaves existing links in place.

Automatically discovered conversations follow titles reported by their agent. Renaming one in DSH keeps your local title. DSH never writes a title back to the agent. Archived links, branches and conversations started in DSH keep their own titles.

Use the sidebar to search titles, project paths and agent names. **Agent / mode** narrows the list. Opening a link starts the local agent and requests its history over ACP. First load time varies by agent and conversation size. When you return to a recent conversation, ADE can show the previous view while it checks for updates. Historical messages stay out of DSH’s session log.

Linked conversations use DSH chat bubbles, Markdown and code blocks. Expand **Think** to see any activity the adapter returned. Select **Load earlier** above a long range for more messages. Historical answers can be copied. Editing, retrying and branching at individual messages require a turn recorded by DSH.

A DSH session ID identifies a local conversation. The agent has its own session ID. Giving either ID to another model does not grant it access to the transcript. DSH's session query tools are not automatically installed in external agents.

### Search linked conversations

Turn on **Plugins → DSH ADE → Search linked conversations** (`searchLinked`, off by default). In **Search sessions**, enter words from a question or reply. Following the [DSH 0.4 search rules](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.4.0-rc.1/packages/session-search/session-search-sqlite/README.md), `build cache` matches both words in one message in either order. Use `"build cache"` for a phrase. ADE ignores case and shows a short excerpt. DSH keeps its own results first. You can still search by title, agent and project when this setting is off.

The setting covers conversations already bound to enabled agents in this DSH profile. It works independently of automatic discovery. ADE reads supported local layouts for Codex (including compressed logs), Claude Code, CodeBuddy, Cursor ACP and Grok Build. Use `sessionDirectory` for a custom store. For Grok Build, point it at the directory containing the per-session folders, or supply `GROK_HOME`. Set `sessionDirectory` to `false` to skip local text search for a provider.

Search runs locally without starting an agent or calling a model. An initial background pass builds temporary text fingerprints and message locations. ADE checks candidate matches against the original files. The private temporary file contains no conversation text. Disabling the setting or closing the profile normally removes it. Large histories can take a few seconds to prepare. Missing, locked, ambiguous or unsupported stores and individual records over 4 MiB can be skipped. Attachments, tool output and reasoning are outside this search.

Agents with the `ade_history` tool can use `search` with a keyword, then `read` with a returned DSH session ID. **History access** still applies. Results include short excerpts and may be retained by the receiving model. DSH 0.4's optional `session_search` can also match linked conversations in the caller's workspace when access allows that workspace. Event-specific searches still cover events recorded by DSH.

### Reference a conversation

Type `@@` followed by a keyword to see sessions without files. A single `@` puts up to three matching sessions before the file list. Quoted paths, explicit paths and folder navigation keep DSH's ordering. DSH matches session titles and labels fuzzily, checks IDs and paths for substrings and prefers the current directory. Mentions never search message bodies.

Choose a session and ask your question. The recipient receives its label and DSH ID. It can ignore the reference or use the read-only `ade_history` tool during that turn. Pasting an ID alone grants no access.

Choose **Plugins → DSH ADE → History access**. This setting applies immediately to the ADE history tool across the entire DSH profile, including remotely triggered turns.

| Scope | What agents can find and read |
| --- | --- |
| Explicit mentions (default) | Sessions you explicitly reference in the current turn |
| Same directory | Explicit references plus sessions with the same working directory |
| All sessions | DSH sessions and linked agent conversations across directories |

The corresponding `historyAccess` values are `mentions`, `workspace` and `all`. DSH's own search tools, filesystem permissions and ACP agent modes retain their existing rules. Results may be sent to the receiving model and retained in its history. Only enable the broader scopes for agents and channels you trust.

Agents can call `ade_history` with these actions.

- `list` finds DSH sessions and linked agent conversations by title, ID or project path using `query`. The optional `cwd` filter selects an exact directory.
- `search` finds a question or reply matching `query` and returns a short excerpt and session ID. The optional `cwd` filter uses an exact directory. Linked results require [local text search](#search-linked-conversations).
- `read` takes the exact `sessionId` returned by a mention or list, plus an optional text query. A linked ACP session may require a full replay before the first page. No prompt is sent to the source. A busy or disabled adapter can prevent replay.

Use `nextOffset` as `offset` for the next page. External agents need a local Node runtime and an adapter that exposes ACP-provided stdio MCP tools to the model. Without that support the reference stays a pointer.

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

## Resuming conversations

Codex ACP can hold the only writer for a thread. ADE releases its Codex process after the turn and loads the same thread on the next prompt. If another client owns it, close the thread there before retrying. Local turns remain readable independently. Opening a bound conversation or returning to the window automatically checks for new agent messages. Only completed exchanges after a verified position appear. Busy or unavailable agents leave the local transcript intact. A background check may briefly start an ACP process but never prompts the model. A cold resume also shows new messages in progress when the previous position is known. Resume-only adapters can continue but cannot replay history. Forking preserves the DSH transcript. The fork starts a separate agent context and does not inherit the parent's mode override.
