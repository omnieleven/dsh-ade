# DSH ADE

[中文说明](README.zh.md) · [User guide](docs/guide.md)

Run **Codex, Claude Code and other local ACP agents** in [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness). Pick an agent when you start a conversation. Its own runtime handles the work, while DSH shows the transcript, progress and approval requests.

![Choose an agent for a new conversation](docs/picker-preview.png)

## Install

DSH accepts this plugin from **0.3.0-rc.1** through the **0.3.x** series. We tested 0.3.0-rc.1, rc.2 and rc.3 on macOS. To upgrade an existing installation, repeat steps 2 and 3. No uninstall or version override is needed.

1. Install and sign in to an agent with [ACP](https://agentclientprotocol.com/) support. Some agents require a separate adapter, such as [`codex-acp`](https://www.npmjs.com/package/@agentclientprotocol/codex-acp) or [`claude-agent-acp`](https://www.npmjs.com/package/@agentclientprotocol/claude-agent-acp). A CLI alone may not provide ACP.
2. Download [`dsh-ade-0.17.1.tgz`](https://github.com/omnieleven/dsh-ade/releases/download/v0.17.1/dsh-ade-0.17.1.tgz) to Downloads and keep it compressed. Quit DeepSeek Harness completely.
3. With the DSH CLI on your PATH, run the following command and reopen the app.

```sh
dsh plugin --profile desktop add "$HOME/Downloads/dsh-ade-0.17.1.tgz"
```

For DSH Web, stop the server, replace `desktop` with `web`, then restart it. Keep the archive at the installation path because the profile references the local file.

## Start a session

Open **Plugins → DSH ADE** to check which agents are enabled. Start a conversation, open the mode menu and choose an agent. Its adapter determines the available models, reasoning levels, permissions and attachment support. Start a new session to change agents.

Use **View options → Agent / mode** to filter the sidebar. Hover over any conversation to see its mode.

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
