# dsh-ade design

DSH owns conversations, model selection, reasoning controls and approval dialogs. Each external agent runs as a local ACP process and owns its own context, tools and credentials.

## Routing

- providers.js maps stable provider IDs to local commands. Adding another ACP endpoint requires only configuration.
- presets.js registers one DSH preset per enabled ACP provider. DSH locks it on the first turn and inherits it on forks. Legacy sessions recover their route from the last request header. A pre-step guard rejects incompatible models before execution.
- client.js uses the native model directory, Menu and search UI. It scopes model, effort and permission controls to the session preset. DSH-only system and runtime notices are suppressed at render time for explicit external presets. Legacy transcripts keep their original notices. One menu preserves the adapter’s mode list. Tool approval is a separate ACP request. The plugin settings page binds to the profile’s live configuration. Other plugins adding panes to the original combined menu may not appear.
- index.js dispatches the selected model through the preset’s adapter. handoff.js checks a native ACP branch against the fork prefix. If native branching is unavailable or the dialogue differs, it transfers completed user and answer text without a character limit. The old cross-agent prompt format remains readable during replay.
- catalog.js discovers models on demand. Persist reasoning options by provider and model in catalog.json. A cold model lookup depends on the adapter starting and reporting its selected model. The active ACP session is authoritative when sending a prompt.
- acp.js translates session events and correlates permission requests with tool updates by call ID. Ask for one-time approval when sufficient details are available. Never silently retry a cancelled tool call.
- bridge.js reads ACP modes and maps ACP updates to DSH reasoning and text. A tool call commits preceding unlabelled text to the process. An explicit final_answer can stream immediately.
- delegate.js supports linked tasks from a DSH parent session. Reject a broader sandbox on a child.

## Sidebar and remote sessions

The hover slot reuses the native header label. A committed external preset wins over last-used provider metadata on legacy rows. The new-session picker decorates external option labels only. DSH 0.3.0-rc.2 has no view-options item slot. A reversible wrapper on the workspace entry preserves its child slot ownership and extends the native menu. The filter passes a derived session list to the native list, tree and search views. Sorting actions retain the complete membership. Verify these component shapes on host upgrades.

The optional IM renderer accepts a dedicated dispatcher with one writable chat. The dispatcher must opt in and match both agent preset and provider. Only a completed text answer can return to the triggering chat.

Images use DSH attachment references until ACP capabilities are known. Only the live prompt carries image bytes. Replay retains the turn boundary without storing those bytes in ADE records. The composer reads the latest agent-reported context sample from the current session projection.

The offline web fixture uses the host session controller to continue an existing session and start a new one by preset. It observes the same output and approval events a messaging channel would receive. It does not connect to a messaging service.

## Boundaries

DSH only manages approvals requested through ACP. At the first actionable request, an external preset can change the session’s initial Full access approval policy from never to ask using the host writer. This leaves the sandbox and global defaults intact and keeps the host audit trail. records.js projects ACP choices by provider. Explicit choices are reapplied on resume. Native modes are trusted as reported by the adapter. The adapter owns file access, networking and extra writable roots. The adapter keeps its own default until an explicit choice. Host approvals grant individual requests only.

DSH history, ACP session state and workspace files have different lifetimes. DSH rollback does not rewind the agent. Never replay a prompt automatically after interruption. The Codex adapter releases its writer after each turn. Other resumable agents may keep a process warm for five minutes. Agents without loadSession remain alive until disposal or disconnect. Forks never reuse the parent binding or ADE permission override. The installed ACP SDK forks at the agent tip, so the child must be closed and loaded to validate its replay before use. An unverified child receives no prompt. Concurrent writers in separate processes cannot be locked by the in-memory pool.

Tool summaries collapse in the native process area. They are not DSH tool calls, so DSH cannot replay them or inspect native tool results. Avoid copying raw command output into progress.

## Agent discovery

Run `npm run update:registry` during release preparation and review the registry.json diff before packaging. This is a modified extract of the Apache-2.0 ACP Registry (LICENSE-registry). The generator resolves executable names from npm metadata or consistent binary layouts, skips ambiguous launchers and preserves existing route IDs. Local discovery checks known paths only. Explicit commands and disabled entries win.

## Distribution

The package includes the plugin and its diagnostic and catalog commands. Development profiles, external agent installations, credentials and developer import scripts stay outside the archive. See README.md for installation and configuration.

Run npm test for protocol and routing checks. Run npm run test:web with ADE_TEST_PACKAGE pointing to the packed archive to exercise installation and the native UI in a temporary profile.


## Persistence

Load appendPluginRecord from the host entry point to use the same Session class. Persist only ignorable plugin:dsh-ade records. Match binding and mode ownership to the active session ID to avoid writing through a fork. The native transcript remains readable without acquiring the agent's writer. The host record API is experimental and the plugin targets the tested DSH build.

## Session ownership

Paseo separates a resumable provider handle from timeline hydration. ADE follows the same separation using ACP. The agent owns the execution history and compaction. DSH keeps its normal transcript and a binding scoped to the DSH session, provider and directory. A position records an optional native message ID and a SHA-256 digest of a text exchange. Replay rows and picker results are confined to the live, non-summary session view. Durable projection state contains no replay text. Ranges are reconstructed from their recorded boundaries after restart. On open or focus, the web client uses a DSH command to request replay for a bound provider. DSH logs command lifecycle events even for unchanged sessions. The command view renders only verified new exchanges. A foreground prompt preempts a pending background read. No timer polls the agent.

For an older branch cut, a verified position can recover the corresponding prefix from the child replay even when the parent has advanced in a different client. A mismatched or ambiguous position prevents native continuation. The fallback uses inherited visible dialogue. It cannot reproduce hidden agent state.

## Verifying context delivery

DSH records its own system prompt, runtime context and tool environment before the adapter runs. These events alone cannot establish what an external agent received. Compare the session events against the ACP prompt and the provider's persisted user input. Never log private prompt bodies in production.

Use a native binding or verified native fork when available. Otherwise send one ordered text block. ACP embedded resources can be converted into extra input tokens such as a filename, and clients may put resource contents after the question. Quote each completed exchange on one line, then append the current question. Decode this envelope on replay before computing positions to avoid recursively including earlier handoffs. Keep raw tool results and DSH-generated user-role reminders outside the transfer.

## Release checks

Use Node.js 24.9 or later, the matching DSH CLI and Chrome. On a clean checkout run the following commands. The install test uses a separate profile without configured providers. The browser suite runs simulated agents and an offline messaging fixture. Neither suite needs production credentials.

```sh
npm ci
npm test
npm audit --omit=dev
archive=$(npm pack --silent)
node test/install.mjs "$archive"
ADE_TEST_PACKAGE="$archive" npm run test:web
shasum -a 256 "$archive"
```

Check both localized detail pages and all relative image paths in the archive. Only publish screenshots from an isolated test profile. The optional `node cli.js doctor` probe launches each configured adapter and inspects capabilities without opening a session or sending a prompt.

## DSH compatibility

DSH checks `engines.dsh` with prereleases included. The lower bound is the earliest tested release candidate. The exclusive upper bound `<0.4.0-0` also excludes 0.4 previews. Keep the range open within the tested minor series. Before extending it, run the installation and Web tests against the new host, including approval delivery, session replay and sidebar filtering.
