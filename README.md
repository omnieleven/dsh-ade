# DSH ADE

[中文说明](README.zh.md) · [User guide](docs/guide.md)

Run **Codex, Claude Code and other local ACP agents** in [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness). Pick an agent when you start a conversation. Its own runtime handles the work, while DSH shows the transcript, progress and approval requests.

Type `@@` to find and reference earlier DSH sessions and linked agent conversations.

![Choose an agent for a new conversation](docs/picker-preview.png)

## Install

DSH ADE **0.20.1** supports **DSH 0.3.x and 0.4.x**, starting with 0.3.0-rc.1. You can update ADE before upgrading DSH. See the [0.4 upgrade notes](docs/guide.md#upgrading-to-dsh-04) if you need to roll back.

1. Install and sign in to an agent with [ACP](https://agentclientprotocol.com/) support. Some agents require a separate adapter, such as [`codex-acp`](https://www.npmjs.com/package/@agentclientprotocol/codex-acp) or [`claude-agent-acp`](https://www.npmjs.com/package/@agentclientprotocol/claude-agent-acp). A CLI alone may not provide ACP.
2. Quit DeepSeek Harness completely, run the following command in your terminal and reopen the app.

```sh
dsh plugin --profile desktop add dsh-ade@latest
```

Repeat step 2 to update or switch from a local archive to [npm](https://www.npmjs.com/package/dsh-ade). For DSH Web, stop the server, replace `desktop` with `web`, then restart it.

To install from [GitHub Releases](https://github.com/omnieleven/dsh-ade/releases), download the plugin's `.tgz` file and replace `dsh-ade@latest` with its absolute path. Keep the archive there because the profile references the local file.

## Start a session

Open **Plugins → DSH ADE** to check which agents are enabled. Start a conversation, open the mode menu and choose an agent. Its adapter determines the available models, reasoning levels, permissions and attachment support. Start a new session to change agents.

To continue an existing agent conversation, open the same project, choose the agent in a new session and click **Resume**. ADE reads earlier exchanges from the agent on demand. DSH saves the link, title, replay positions and new turns made through DSH.

Use **View options → Agent / mode** to filter the sidebar. Hover over any conversation to see its mode.

Two optional settings in **Plugins → DSH ADE** help you find existing work. Both are off by default.

- **Discover existing sessions** links conversations reported by enabled agents across local projects. DSH can then show their titles and project paths.
- **Search linked conversations** adds questions and replies from [supported linked histories](docs/guide.md#search-linked-conversations) to DSH's sidebar search. It also works for manually resumed sessions.

**History access** controls which sessions agents can search and read through ADE. By default they can only access the sessions you mention in the current turn.

![Filter conversations by agent or mode](docs/filter-preview.png)

The plugin checks known commands locally at startup. If your agent is missing, restart DSH after installing the adapter or [configure its executable](docs/guide.md#configure-agents). Detection does not install or sign in to any agent.

[Preview plugin settings](docs/settings-preview.png)

## Permissions and data

Use trusted agents and working directories. An agent runs with its own credentials, file access and tools. Its model provider may receive prompts, attachments and inherited history. DSH can show a request only when the adapter asks. Review **Share history with branches** and **Save tool previews** in plugin settings.

## Remove

Quit the profile first. Removing the plugin leaves agent installations and configuration files in place. Reinstall it to continue external sessions in DSH.

```sh
dsh plugin --profile desktop remove dsh-ade
```

See the [guide](docs/guide.md) for configuration, history, forks and optional IM integration. [Design and development](DESIGN.md) covers the architecture and test setup.

## License

[MIT](LICENSE). See the separate licenses for [Lobe Icons](LICENSE-icons) and the [ACP Registry](LICENSE-registry).
