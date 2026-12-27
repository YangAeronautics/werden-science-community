# 权限与审阅清单

包是未受信任的数据。审阅时不要运行投稿分支中的程序，不要把包交给有权限的智能体执行，也不要让 Markdown 渲染器加载远端资源。只用受信基线工具和纯文本查看器阅读已校验的文件。

## 作者必须披露

| 项目 | 审阅要点 |
| --- | --- |
| `dataScopes` | 读哪些对象、是否跨课题、输出给谁？优先只读当前任务所需数据。 |
| `write` | 逐项说明 `deny`（拒绝）、`restrict`（受限）、`ask`（先询问）、`allow`（首版禁止）。对照每个成员的 `default` 和 `overrides`，不允许写入 `.werden`，写入或外发前应要求用户明确确认。 |
| `network` | 首版只允许 `none`；另核对宿主工具的实际访问能力。 |
| `subprocess`、`credentials` | 必须分别为 `false`、`[]`。拒绝执行脚本、读取环境变量、索要用户密钥或转发登录信息。 |
| `dependencies` | 列出所有成员的 `skills`、`plugins`、`mcp`，区分随包技能和外部依赖；核对 `mcpServers` 与 `permissions.mcp`，缺失时明确告知，不自动安装或代为授权。 |

权限摘要是声明，不是沙箱，也不代表用户同意。工具覆盖、提示词、下属或依赖的实际能力可能超出声明。

## 三类能力的额外核对

- **Skill**：确认 frontmatter、正文、许可证与作者可公开性；不包含凭据、私有路径或可执行脚本。确认导入只写入用户科研根目录的私有 Skill 区，不修改随包技能锁。
- **智能体**：核对入口、直接子成员、系统指令、权限收紧、依赖和冲突处理；导入必须经过一次性预览票据和人工勾选。
- **插件**：接受 `werden-plugin.v1` 与钉扎的 `werden-plugin.v2` JSON 清单。v1 继续可读，核对来源 URL、兼容区间、权限声明。v2 另核 `runtime` 为 `dsh-bundle`、`install.packageName`、钉扎 `install.spec`（npm 精确版本，或 GitHub 来源仓库的 40 位 commit）、`tools`，以及空的 `setup.credentials` 与 `permissions.credentials`。不得把插件代码、二进制或脚本提交到本仓库。安装由 DSH 宿主插件管理器和用户审批负责。

## 独立审阅人逐项核对

- [ ] 核对投稿账号与发布者命名空间、历史版本、来源及授权；显示名和 `provenance` 不能证明身份。确认审阅人不是作者或最后推送人。
- [ ] 确认所审 HEAD 与检查对应 SHA 一致，只新增版本及其索引；逐个核对 ZIP 字节数、SHA-256、清单、入口、下属和技能。不凭二进制 diff 直接批准。
- [ ] 逐行阅读系统提示词和技能正文。拒绝隐藏或混淆的载荷、绕过用户确认、提示注入、数据外传、凭据、私有路径与未授权材料；检查外部链接、引用真实性和科研局限。
- [ ] 对照上表确认最小权限、依赖完整、下属关系无环、工具覆盖不扩权，正常与拒绝示例均可信。高风险、信息不全或无法独立核实则要求修改。
- [ ] 在 PR 中记录所审提交、结论及剩余风险。优先由独立审阅人复核；若没有独立审阅人，投稿维护者可以按**维护者自审（author self-review）**流程合并，但必须在 PR 中明确写明「维护者自审，不是独立审阅」，并保留检查与人工核对记录。变更后重新核查，不伪造第三方批准。

## 维护者设置

首次启用前由仓库管理员在 GitHub 配置 `main` 保护规则：仅 PR、要求最新基线和必需检查、更新后撤销过期批准、禁止强推与删除。推荐由非投稿人的独立维护者（或 CODEOWNER）批准。没有独立维护者时，仓库所有者采用维护者自审模式：必须披露为自审、不能声称独立批准，并用 `workflow_dispatch` 在 `main` 上对完整投稿 SHA 运行验证。配置私密漏洞报告并确认检查实际绑定的提交和规则。仓库内文件本身**不能**启用或证明这些设置。

## 两种检查的信任边界

**投稿预检不是批准凭据。** `pull_request` 中的 `Advisory PR preflight` 仅用于向作者提供反馈。PR 可改写其工作流、作业名和结果；即使显示全绿也不能证明投稿合规。不要只按作业名配置或判定放行。涉及工作流、检查程序或政策的变更须另开维护 PR，由独立维护者逐行审查，不得夹带包或索引。预检对仅改本手册和工作流的维护 PR 运行基线自检，不能证明新流程可信。

**每次投稿必须另行复核。** 先确认 `main` 指向已经审阅的基线。维护者在上游仓库 Actions → Community registry → Run workflow，分支明确选 `main`，输入投稿 PR 编号和本次审阅的完整 40 位 HEAD SHA。只认可来自上游仓库、`workflow_dispatch`、`refs/heads/main`、工作流提交与已审基线一致的运行；点开运行详情确认实际工作流来源、成功的 `Maintainer verification` 和摘要中的 PR、base、head。该运行关联主分支而不是 PR 检查，不会替代人工审批。把运行链接和两份 SHA 写入独立审阅记录。合并前重新比对，任一提交变化、运行缺失、无法核对或检查失败都应停止。

此复核仅用 `contents: read`，匿名取回公开 Git 对象，只检出受信基线，不安装依赖、不执行投稿内容，不写回分支。比较两棵完整树，只接受新增普通包文件与逐字节匹配的索引，不接受维护类变更。检查不证明作者身份、授权、内容无害或独立批准。

也可在全新、干净的上游 `main` 检出中用 Node.js 24 交叉核对。以下 Bash 示例针对投稿 #1；将 `reviewed` 改成本次亲自核对的完整提交号，不能拿工具自动发现的提交代替人工核对：

```bash
set -euo pipefail
pr=1
reviewed=f88454eec866061438a1c4b63032aa149908ea6e
git fetch --no-tags origin refs/heads/main
base=$(git rev-parse FETCH_HEAD)
test "$(git rev-parse HEAD)" = "$base"
test -z "$(git status --porcelain)"
git fetch --no-tags origin "refs/pull/$pr/head"
test "$(git rev-parse FETCH_HEAD)" = "$reviewed"
node scripts/registry.ts check-pr "$base" "$reviewed"
```
