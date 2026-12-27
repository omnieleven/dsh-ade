# dsh-ade design

DSH owns conversations, model selection, reasoning controls and approval dialogs. Each execution agent runs as a local ACP process and owns its own context, tools and credentials.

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

The hover slot reuses the native header label. A committed external preset wins over last-used provider metadata on legacy rows. When both Grok Build and legacy Cursor are enabled, new sessions and new delegated tasks offer Grok Build. The sidebar groups both routes under Grok Build and preserves the original identity in search and on hover. Existing sessions and task links still use their own provider. DSH 0.3 and 0.4 expose sidebar row slots but lack a view-options item slot. A reversible wrapper on the workspace entry preserves its child slot ownership and extends the native menu. The filter passes a derived session list to the native list, tree and search views. Sorting actions retain the complete membership. Verify these component shapes on host upgrades.

The optional IM renderer accepts a dedicated dispatcher with one writable chat. The dispatcher must opt in and match both agent preset and provider. Only a completed text answer can return to the triggering chat.

Images use DSH attachment references until ACP capabilities are known. Only the live prompt carries image bytes. Replay retains the turn boundary without storing those bytes in ADE records. The composer reads the latest agent-reported context sample from the current session projection.

The offline web fixture uses the host session controller to continue an existing session and start a new one by preset. It observes the same output and approval events a messaging channel would receive. It does not connect to a messaging service.

## Boundaries

DSH only manages approvals requested through ACP. At the first actionable request, an external preset can change the session’s initial Full access approval policy from never to ask using the host writer. This leaves the sandbox and global defaults intact and keeps the host audit trail. records.js projects ACP choices by provider. Explicit choices are reapplied on resume. Native modes are trusted as reported by the adapter. The adapter owns file access, networking and extra writable roots. The adapter keeps its own default until an explicit choice. Host approvals grant individual requests only.

DSH history, ACP session state and workspace files have different lifetimes. DSH rollback does not rewind the agent. Never replay a prompt automatically after interruption. The Codex adapter releases its writer after each turn. Other resumable agents may keep a process warm for five minutes. Agents without loadSession remain alive until disposal or disconnect. Forks never reuse the parent binding or ADE permission override. The installed ACP SDK forks at the agent tip, so the child must be closed and loaded to validate its replay before use. An unverified child receives no prompt. Concurrent writers in separate processes cannot be locked by the in-memory pool.

Tool summaries collapse in the native process area. DSH executes assistant tool-call blocks. ACP has already dispatched those actions. Keep a readable reasoning fallback with per-turn ordinals and combine the lifecycle rows in the reasoning body slot. Never dispatch those operations to DSH. Only persist bounded output excerpts with explicit opt-in.

## Agent discovery

Run `npm run update:registry` during release preparation and review the registry.json diff before packaging. This is a modified extract of the Apache-2.0 ACP Registry (LICENSE-registry). The generator resolves executable names from npm metadata or consistent binary layouts, skips ambiguous launchers and preserves existing route IDs. Local discovery checks known paths only. Explicit commands and disabled entries win.

## External history

ACP lists and replays sessions. Discovery uses store notifications to refresh membership and titles through ACP. The sidebar can always match workspace paths and agent names from its roster.

Linked text search is opt-in. ACP has no cross-session content query, so a separate reader checks local history only for enabled, owner-matched DSH bindings. It never creates links, launches agents or writes to their stores. The reader accepts known JSONL layouts and follows the selected conversation root in supported SQLite stores. Unknown layouts fall back to metadata and ACP replay. Keep each new layout behind the same source and revision checks.

An isolated process builds per-message substring filters with a 24 MiB estimated budget and rechecks every candidate in the current source. A private temporary cache holds filters, revision stamps and locations only. A changed revision invalidates that session. Oversized stores can be scanned without retaining filters. Search cancellation, plugin unload and provider changes must release outstanding work. No message is appended to DSH to make it searchable.

## Session pointers

The checked DSH 0.3 and 0.4 releases have no public hook for changing mention previews. The reversible adapter in references.js runs native validation and parsing against a header-only surface for that call. It replaces the preview with IDs and labels. Recheck the resolver shape and ordering of direct user messages and recall events on host upgrades.

Native DSH tools and ACP-provided stdio MCP share one host handler. The local pipe belongs to an ACP peer and serves history only during an active prompt. The caller and access scope come from the host. The default permits current-turn mentions. Profiles can opt into the same directory or all local sessions. Listing uses native candidate metadata. Reading uses the DSH surface or a single linked ACP replay. Results contain user and assistant text, newest messages first. Each page returns up to four 3,000 UTF-16 unit segments. A later read can see new messages.

## Distribution

The package includes the plugin and its diagnostic and catalog commands. Development profiles, external agent installations, credentials and personal configuration stay outside the archive. See README.md for installation and configuration.

Run npm test for protocol and routing checks. Run npm run test:web with ADE_TEST_PACKAGE pointing to the packed archive to exercise installation and the native UI in a temporary profile.

## Persistence

Load appendPluginRecord from the host entry point to use the same Session class. Persist only ignorable plugin:dsh-ade records. Match binding and mode ownership to the active session ID to avoid writing through a fork. The native transcript remains readable without acquiring the agent's writer. The host record API is experimental. Check the host exports before supporting another minor series.

## Session ownership

The agent owns the execution history and compaction. DSH keeps its normal transcript and a binding scoped to the DSH session, provider and directory. A position records an optional native message ID and a SHA-256 digest of a text exchange. Replay rows and picker results are confined to the live, non-summary session view. Durable projection state contains no replay text. Ranges are reconstructed from their recorded boundaries after restart. On open or focus, the web client uses a DSH command to request replay for a bound provider. DSH logs command lifecycle events even for unchanged sessions. A foreground prompt preempts a pending background read. No timer polls the agent. The UI starts loading on open and displays the verified range as soon as ACP load completes. The read lock remains held through adapter cleanup. After DSH disposes a session, up to four small views (at most one million UTF-16 text units each) can remain in host memory for two minutes for back-navigation. Reopening requests a fresh replay. No transcript cache is written to disk.

The chat flow replaces each verified refresh marker with temporary DSH user and assistant nodes at its original position. Long ranges render in pages. The chat can show read-only activity summaries, without passing them into a fork or history lookup. These nodes have no durable turn or message IDs. A text view remains available on hosts without the flow hooks.

For an older branch cut, a verified position can recover the corresponding prefix from the child replay even when the parent has advanced in a different client. A mismatched or ambiguous position prevents native continuation. The fallback uses inherited visible dialogue. It cannot reproduce hidden agent state.

## Verifying context delivery

DSH records its own system prompt, runtime context and tool environment before the adapter runs. These events alone cannot establish what an external agent received. Compare the session events against the ACP prompt and the provider's persisted user input. Never log private prompt bodies in production.

Use a native binding or verified native fork when available. Otherwise send one ordered text block. ACP embedded resources can be converted into extra input tokens such as a filename, and clients may put resource contents after the question. Quote each completed exchange on one line, then append the current question. Decode this envelope on replay before computing positions to avoid recursively including earlier handoffs. Keep raw tool results and DSH-generated user-role reminders outside the transfer.

## Release checks

For development, run `npm run web` with a DSH CLI on PATH. It uses `.lab` for DSH state and `.lab/ade` for ADE settings by default. Override `DSH_ADE_HOME` to relocate both. Explicit ADE configuration paths take precedence. The development server can discover executables on the machine. Use the test scripts below for simulated agents.

Use a Node.js release supported by the host, the matching DSH CLI, zstd and Chrome. DSH 0.4.0-rc.1 requires Node.js ^24.22.3 or >=26.13.1 for the standalone CLI. On a clean checkout run the following commands. The install test uses a separate profile without configured providers. The browser suite runs simulated agents and an offline messaging fixture. Neither suite needs production credentials.

```sh
npm ci
npm test
npm audit --omit=dev
node scripts/check-package.mjs
archive=dsh-ade-$(node -p 'require("./package.json").version').tgz
node test/install.mjs "$archive"
ADE_TEST_PACKAGE="$archive" npm run test:web
shasum -a 256 "$archive"
```

Check both localized detail pages and all relative image paths in the archive. Only publish screenshots from an isolated test profile. The optional `node cli.js doctor` probe launches each configured adapter and inspects capabilities without opening a session or sending a prompt.

After verification, publish a stable GitHub release tagged `v<package version>`. The release workflow verifies the tag, publishes with npm trusted publishing and compares the published archive to the build. Prereleases only run verification. Check the distributed package with `node test/install.mjs dsh-ade@latest`.

## DSH compatibility

DSH evaluates `engines.dsh` with prereleases included. The range starts at 0.3.0-rc.1 and stops before the first 0.5 preview. Use host capabilities at runtime. Test the installed archive on both minor series before changing the range.

### DSH 0.4 integration

The [0.4 release](https://github.com/deepseek-ai/deepseek-harness/releases/tag/dsh-v0.4.0-rc.1) changes several host contracts. Keep one plugin and one binding format across host versions.

- **Agents and tools.** ADE already creates sessions through `sessionController` and looks up managed agents through `agents`. It owns no raw Agent Loop or subagent handle. External presets stay empty. The peer runs its tools, while native DSH sessions get `ade_session` and `ade_history` through the host tool registry. Auxiliary LLM calls carry a purpose and can share a live session ID. Reject them before opening an ACP session.
- **Workspaces.** Follow the parent workspace by ID for delegation. Use the session's recorded environment and intersect its folders with DSH's active roots for each ACP turn. Never forward unrelated sandbox roots. Reopen a resumable peer if the ordered root list changes. Older hosts keep single-directory behavior. A [workspace stop](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.4.0-rc.1/docs/upgrade-guide/v0.4.0-alpha.2/workspace-session-stop-session-ids/guide.md) may name a whole branch. Release its peers, cancel pending replays and forget temporary views. No ACP delete is sent.
- **Search.** DSH owns its index and result visibility. A reversible wrapper adds linked hits to remaining slots in the 0.4 search stream or the 0.3 sidebar response. Preserve native hits, completion state, filters and pagination. The history tool scopes both readers to permitted IDs before searching. Workspace searches stay within their supplied paths. A linked result has no DSH event sequence. Leave event lookup and the DSH log untouched.
- **Web UI.** Use the host model picker's service names for Cordis dependencies. Keep dotted property access. The native plugin manager separates Settings and Overview on 0.4. Test both, including the bundled assets.
- **Messaging.** The [IM service](https://github.com/deepseek-ai/deepseek-harness/tree/dsh-v0.4.0-rc.1/packages/experimental/im) now authorizes a default chat through the source and `resolveChat`. Limit one dispatcher to one explicit chat before accepting its input. Verify the output target again before publishing. Older hosts retain the single writable binding check.

### Upgrade check

To test an existing profile, point `dsh` on PATH at the new host. Supply an earlier DSH executable and both plugin archives. The fixture creates a temporary Web profile with a simulated ACP agent. It checks the original session, ACP identity, saved model and mode. Upgrades from 0.17 also check that discovery and text search remain off. When upgrading a profile with discovery enabled, it checks link identity and title refresh.

```sh
node test/upgrade.mjs "$OLD_DSH" "$OLD_ADE_ARCHIVE" "$NEW_ADE_ARCHIVE"
```

Set `ADE_TEST_INSTALL_FIRST=1` to install the new plugin with the earlier host before starting the new one. This is also useful when switching between a bundled package manager and a standalone CLI with a different pnpm store.
