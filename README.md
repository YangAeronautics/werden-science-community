# Werden Science 智能体社区

这里收录供 Werden-Science 预览、按版本导入的自定义科研智能体包。**先看权限和正文，再决定是否导入**。索引不授予任何权限；本仓不托管可执行插件，也不收集用户凭据。

## English overview

This is a public, data-only registry for custom `dsh-native` agents and optional Markdown skills. Publish a new immutable ZIP and the regenerated index together in a pull request. Use Node.js 24; no install, login or API key is needed for local checks. A passing check is not an endorsement, proof of authorship or independent approval. Review the prompts, permissions, dependencies and SHA-256 before explicitly confirming an import.

## 从哪里开始

- **作者**：[第一次投稿](CONTRIBUTING.md) · [权限与审阅清单](REVIEW.md)
- **使用者**：在支持分享包的 Werden-Science 版本中打开「智能体 → 团队配置 → 社区智能体」，搜索名称或发布者，选择包和具体版本，核对发布者、摘要、依赖、技能及冲突。来源不明、校验失败或要求提供密钥时停止。预览不等于确认；同名冲突默认拒绝，确认需共存才选择重命名。
- **维护者**：[安全报告](SECURITY.md) · [审阅与仓库设置](REVIEW.md#维护者设置)

## 本地命令

在仓库根目录用 Node.js 24 运行，无需安装依赖：

```sh
node scripts/registry.ts generate
node scripts/registry.ts check
node --test tests/*.spec.ts
```

`generate` 从 `packages/` 全量生成 [registry.json](registry.json)；没有投稿时 `items` 为空。`check` 只读校验包及索引，**不检查 Git 历史或是否有人批准**。PR 另用基线中的 `check-pr` 比较两棵完整的 Git 树。

## 读取约定

来源：`YangAeronautics/werden-science-community` 的 `main` 分支。索引为 `{ "schemaVersion": 1, "items": [...] }`，按完整相对路径的 ASCII 顺序排列，保留历史版本，不按排列顺序推断最新版。

| 字段 | 来源 |
| --- | --- |
| `id` | `community/<publisher>/<slug>`，与路径一致 |
| `version`、`name`、`description`、`license` | 包清单 |
| `publisher` | `manifest.publisher.displayName`，不是身份认证 |
| `path` | `packages/<publisher>/<slug>/<version>/agent.werden-agent.zip` |
| `bytes`、`sha256` | ZIP 原始字节数、SHA-256 小写十六进制摘要 |

[仓库许可证](LICENSE)适用于维护工具和文档；各包按自身声明分发，详见[授权政策](CONTRIBUTING.md#授权与归属)。
