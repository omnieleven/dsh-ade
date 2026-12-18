# DSH ADE

[English](README.md) · [详细使用指南（英文）](docs/guide.md)

在 [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) 中使用本机的 **Codex、Claude Code 等 ACP 智能体**。新建会话时选好智能体，由它执行任务，DSH 负责展示对话、执行过程和授权请求。

![在新会话中选择智能体](docs/picker-preview.png)

## 安装

允许安装的范围为 **DSH 0.3.0-rc.1 起的 0.3.x 系列**。已在 macOS 上验证 0.3.0-rc.1、rc.2 和 rc.3。

1. 安装并登录支持 [ACP](https://agentclientprotocol.com/) 的智能体。部分智能体还需要单独安装适配器，例如 [`codex-acp`](https://www.npmjs.com/package/@agentclientprotocol/codex-acp) 或 [`claude-agent-acp`](https://www.npmjs.com/package/@agentclientprotocol/claude-agent-acp)。
2. 完全退出 DeepSeek Harness，在终端执行以下命令，然后重新打开应用。

```sh
dsh plugin --profile desktop add dsh-ade@latest
```

更新插件或从本地压缩包切换到 [npm](https://www.npmjs.com/package/dsh-ade) 时，重复第 2 步即可。使用 DSH Web 时，先停止服务，将命令中的 `desktop` 换成 `web`，安装后再启动。

也可以从 [GitHub Releases](https://github.com/omnieleven/dsh-ade/releases) 下载插件的 `.tgz` 文件，将命令中的 `dsh-ade@latest` 换成文件的绝对路径。DSH 会记录该路径，请保留原文件。

## 使用

在「插件 → DSH ADE」确认已启用的智能体。新建会话，打开模式菜单，选择智能体。可用模型、推理档位、权限模式和附件能力取决于对应的适配器。要换智能体，请另开会话。

在原项目目录新建会话，选好对应的外部智能体，点击 **Resume** 继续已有对话。历史正文按需从智能体读取。DSH 保存关联信息、标题、回放位置和在 DSH 中产生的新回合。

鼠标悬浮在会话上可以查看当前模式。在侧栏的「视图选项 → 智能体 / 模式」中可筛选会话。

![按智能体或模式筛选会话](docs/filter-preview.png)

插件启动时检查本机可用命令，不会代为安装或登录。安装适配器后请重启 DSH。如果仍然没有显示，可以[指定启动命令](docs/guide.md#configure-agents)。

[查看配置页截图](docs/settings-preview.png)

## 权限与数据

请只使用可信的智能体和工作目录。智能体沿用自己的账号、工具及文件访问权限，模型服务商可能收到输入、附件和分支继承的历史。只有适配器发来请求时，DSH 才能向你询问授权。可在插件设置中调整分支历史共享和工具预览保存方式。

## 卸载

完全退出 DSH 后运行以下命令。卸载插件会保留智能体本身和配置文件。在 DSH 内继续外部会话需要重新安装插件。

```sh
dsh plugin --profile desktop remove dsh-ade
```

## 许可证

本项目采用 [MIT 许可证](LICENSE)。图标素材和智能体目录数据分别遵循 [Lobe Icons 许可](LICENSE-icons) 和 [ACP Registry 许可](LICENSE-registry)。
