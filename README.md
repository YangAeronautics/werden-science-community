# Werden Science 智能体社区

这里收录供 Werden-Science 预览、按版本导入的自定义科研智能体包。**先看权限和正文，再决定是否导入**。索引不授予任何权限；本仓只托管插件 JSON 清单，不托管可执行插件代码，也不收集用户凭据。

## English overview

This is a public registry of three capability kinds: data-only `dsh-native` agents and portable Markdown skills, plus JSON manifests for host-managed DSH plugins. Plugin listings stay metadata: `werden-plugin.v1` remains readable for display, and `werden-plugin.v2` adds a pinned install spec so a client that can read v2 may preview and confirm installation. The repository still hosts no plugin code. Publish a new immutable package or plugin manifest together with the regenerated index in a pull request. Use Node.js 24; no install, login or API key is needed for local checks. A passing check is not an endorsement, proof of authorship or independent approval. Review the prompts, permissions, dependencies and SHA-256 before explicitly confirming an import.

## 从哪里开始

- **作者**：[第一次投稿](CONTRIBUTING.md) · [权限与审阅清单](REVIEW.md)
- **使用者**：在支持分享包的 Werden-Science 版本中打开「智能体 → 团队配置 → 社区智能体」，搜索名称或发布者，选择包和具体版本，核对发布者、摘要、依赖、技能及冲突。来源不明、校验失败或要求提供密钥时停止。预览不等于确认；同名冲突默认拒绝，确认需共存才选择重命名。
- **维护者**：[安全报告](SECURITY.md) · [审阅与仓库设置](REVIEW.md#维护者设置)
- **科研能力市场**：在 Werden-Science 的「科研能力库 → 科研能力市场」统一浏览 Skill、智能体和插件，下载包或清单；Skill/Agent 仍需预览并确认后安装。插件 `werden-plugin.v1` 只展示宿主管理说明；能读取 v2 的客户端可对钉扎的 `werden-plugin.v2` 清单预览并确认安装。本仓仍不托管插件代码。

## 本地命令

在仓库根目录用 Node.js 24 运行，无需安装依赖：

```sh
node scripts/registry.ts generate
node scripts/registry.ts check
node --test tests/*.spec.ts
```

`generate` 从 `packages/` 全量生成 [registry.json](registry.json)；没有投稿时 `items` 为空。`check` 只读校验包及索引，**不检查 Git 历史或是否有人批准**。PR 另用基线中的 `check-pr` 比较两棵完整的 Git 树。

## 读取约定

来源：`YangAeronautics/werden-science-community` 的 `main` 分支。索引为 `{ "schemaVersion": 2, "items": [...] }`，按完整相对路径的 ASCII 顺序排列，保留历史版本，不按排列顺序推断最新版。每个条目含 `kind`：`agent`、`skill` 或 `plugin`。旧版 `schemaVersion: 1` 仅含 Agent 条目的索引仍向后兼容读取。

| 字段 | 来源 |
| --- | --- |
| `id` | `community/<publisher>/<slug>`，与路径一致 |
| `version`、`name`、`description`、`license` | 包清单 |
| `publisher` | `manifest.publisher.displayName`，不是身份认证 |
| `kind` | `agent`、`skill` 或 `plugin`，决定下载后的预览与安装路径。 |
| `path` | Agent：`.../agent.werden-agent.zip`；Skill：`.../skill.werden-skill.zip`；插件：`.../plugin.werden-plugin.json`。 |
| `bytes`、`sha256` | 原始包文件字节数、SHA-256 小写十六进制摘要 |

[仓库许可证](LICENSE)适用于维护工具和文档；各包按自身声明分发，详见[授权政策](CONTRIBUTING.md#授权与归属)。
