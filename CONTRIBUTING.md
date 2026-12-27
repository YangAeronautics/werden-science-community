# 第一次投稿

## 从工作台到 PR

1. **准备一个自定义智能体。** 在 Werden-Science 打开「智能体 → 团队配置」，选择自建分身，点击「分享智能体包」，检查随包导出的自定义下属和可选技能。仅使用 `dsh-native`，不要导出内置智能体、本地会话或外部运行配置。用虚构数据验证一个正常任务和一个应该拒绝的任务。
2. **明确发布信息。** 选择可公开的发布者 ID 和显示名、许可证、新版本（例如 `1.0.0`），预览每个提示词和 Markdown 正文。去掉真实数据、私有路径、密钥、隐藏指令和脚本。确认导出后保留原始 ZIP，不要用压缩软件重新打包。
3. **准备分支。** 从最新 `main` 建立自己的投稿分支（可先 Fork）。读取 ZIP 内的 `manifest.json`，按 `id` 和 `version` 放置文件。比如 ID 为 `community/example/reviewer`、版本为 `1.0.0`，目标为 `packages/example/reviewer/1.0.0/agent.werden-agent.zip`。这是路径说明，不是已发布的包。不要覆盖、移动或删除旧版本。
4. **生成索引。** 在社区仓库根目录用 Node.js 24 运行：

   ```sh
   node scripts/registry.ts generate
   node scripts/registry.ts check
   node --test tests/*.spec.ts
   git status --short --untracked-files=all
   git diff -- registry.json
   ```

   只提交新增包文件（Agent/Skill ZIP 或插件清单 JSON）与生成的 `registry.json`，不要手改索引、附带解压目录、修改脚本或提交系统隐藏文件。核对新增条目的摘要和字节数。若 `main` 先收录了别的投稿，同步最新基线并重新生成，不要丢失别人的条目。
5. **发起面向 `main` 的 PR。** 按模板列出用途、权限、测试、依赖和授权。等待独立维护者逐项核查；不能自批或自行合并。检查失败时修复源智能体、重新导出并生成索引。合入前任何内容变化都要重新审阅。合入后更正用新版本；安全事件按 [SECURITY.md](SECURITY.md) 处理。

## Skill 与插件投稿

- **Skill**：在科研工作台「科研能力库 → 科研能力市场 → 上传 / 投稿」选择 `SKILL.md`，填写发布者、版本和许可证，先预览密钥与正文，再下载 `skill.werden-skill.zip`。投稿路径为 `packages/<publisher>/<slug>/<version>/skill.werden-skill.zip`，清单 schema 为 `werden-skill.v1`，只包含 `manifest.json` 与 `skills/<id>/SKILL.md`。frontmatter 必须声明相同的 `name` 与 `description`。
- **插件**：插件是可在 DSH 宿主管理的可执行扩展，不能打包进智能体 ZIP，也不能把插件代码、二进制或脚本提交进本仓库。投稿路径为 `packages/<publisher>/<slug>/<version>/plugin.werden-plugin.json`，清单不超过 32 KiB。`werden-plugin.v1` 仍可收录，供客户端展示；其中必须声明 `source`（npm 包或 GitHub 仓库）、`compatibility.dsh`、权限与许可证。可安装投稿使用 `werden-plugin.v2`：在 v1 字段上增加 `runtime`（第一期只接受 `dsh-bundle`）、`install.packageName`、钉扎的 `install.spec`、探测用 `tools`，以及空的 `setup.credentials`。npm 源的 `install.spec` 必须是与清单版本相同的精确版本；GitHub 源必须钉扎来源仓库的 40 位 commit，禁止 tag 或 branch。`source` 只给用户查看 HTTPS 页面，真正安装只信 `install.spec`。第一期 v2 的 `permissions.credentials` 必须为空。插件安装和启用必须走 DSH 宿主插件管理和用户审批；本仓库不会执行或托管插件代码。

## 包格式

- 整个 ZIP 最多 **180 KiB（184320 字节）**，仅单卷 `ZIP_STORED`，2–100 个非空文件。仅允许工作台生成的规范 UTF-8 标志、排序及固定时间戳，不允许加密、描述符、额外字段、注释、目录项、链接、可执行位或前后附加数据。文件名区分大小写，使用 `/`；内容为严格 UTF-8，无二进制载荷。
- `manifest.json` 位于根目录，遵循 `AgentPackageManifest`：`schemaVersion` 为 `werden-agent-bundle.v1`，`kind` 为 `agent` 或 `bundle`。包含 `id`、`name`、`version`、`description`、`license`、`publisher`（`id`、`displayName`）、`entryAgentId`、`artifacts`、`compatibility`、`dependencies`、`permissions` 和 `provenance`。使用工作台导出的字段，不添加私有扩展。仅接受 `local` 来源、`werden-session` 范围与 `dsh-native` 运行时；不接受 MCP、自动授权、子进程、联网声明或凭据。
- `agents/<id>.json` 是 `WerdenAgentSpec`，`kind: custom`、`runtime: dsh-native`。入口必须存在，文件名与 ID 一致。可附 `skills/<id>/SKILL.md`，限说明性文本。每个非清单文件必须在 `artifacts` 中恰好出现一次：`path`、`bytes`、`sha256` 均针对**原始 UTF-8 字节**，不重新序列化、不规范化换行。
- 发布者和 slug 使用小写字母或数字开头，可含 `-`、`_`、`.`，最多 128 字符，不用 Windows 设备名或尾点。智能体 ID 不含点。版本用三段数字，可附 `-rc.1` 等预发布标识；不以大小写区别版本。
- 索引采用 UTF-8、两空格缩进和 LF 结尾。`INDEX_MISMATCH`：重新生成；`ARTIFACT_MISMATCH`：重新导出；`PROTECTED_PATH` / `IMMUTABLE_VERSION`：检查基线与变更范围；`SECRET_FOUND`：不要提交，若已外泄立即撤销并私下报告。

## 授权与归属

仅接受 `MIT`、`Apache-2.0`、`BSD-3-Clause`、`CC-BY-4.0`、`CC0-1.0` 中的一种 SPDX 标识。作者保留权利，投稿即确认有权按包所声明的许可证公开复制、分发和索引全部内容。保留必要的署名、许可文本和来源说明（放在允许的文本中），并在 PR 中列明第三方材料、改动和许可依据。无法满足原许可要求时不要投稿。禁止冒名、挪用他人命名空间或把未授权论文、个人信息、受限数据放入包内。

维护工具、文档及索引编排按仓库 [MIT](LICENSE) 授权，不改变包及其元数据原有许可。工具和政策变更不走此投稿检查；先与维护者讨论，另行独立审查，不与包混发。
