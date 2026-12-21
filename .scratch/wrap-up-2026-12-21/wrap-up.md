# 收工：wrap-up-2026-12-21
结论：有遗留——跨轮次生效待用户实测；长问题时 Submit 待用户在真实页面确认；agy 提问卡片在 backlog　起点：cabd17fe　日期：2026-12-21

## 大纲

- 新建 use-auq skill：手动调用后整段会话都走客户端提问工具，三家通用（`~/.claude/skills/use-auq/`，原样复制到 `~/.agents/skills/`、`~/.gemini/config/skills/`；`agents/openai.yaml` 让 Codex 只能手动调用；`archive/DECISIONS.md` 留档）。`~/.claude/.gitignore` 放行、`README.md` 加两行。未提交（用户自己提交）。
- 全局规则瘦身：`~/.claude/CLAUDE.md`(+zh) 删「User Interaction」，④ 与「No guessing fallbacks」合并进 Simplicity；`~/.gemini/GEMINI.md`(+zh) 同样处理，顶部留 AUQ 对照行；`~/.codex/AGENTS.md`(+zh) 加 AUQ 对照行，删掉和 skill 冲突/重复的三行。
- CloudCLI 问题面板：问题正文和选项说明按 Markdown 显示；问题和选项一起滚动、Submit 常显；用量按钮挪进底栏；fork-customizations #47；backlog 记 agy 提问卡片 → `c14a6908`。
- CloudCLI Codex 异步提问注入规则：`(skipped)` 不算决定、列出打算并结束这一轮，与 skill 一致；fork-customizations #44 补一句 → `04e66c40`。
- Codex 侧适配审查：先锋 claude-qwen4 只读审查（`~/.agents/dispatch/2612211101-claude-review/`），5 条成立已按用户决定处理；codex-sol 没派。

## 漏项 / 暂缓

- ✅ use-auq skill（手动调用、整段生效、三家对照表、排版、跳过兜底）
- ✅ 三家兼容：副本三处一致；Codex / agy 全局各一行 AUQ 对照
- ✅ 全局规则删 ①②③、④ 合并（CLAUDE / GEMINI / AGENTS 及中文版）
- ✅ Markdown 显示（c14a6908，`askQuestionLayout.test.tsx`）
- ⚠️ 长问题 Submit 点不到：代码 + 单元测试已做；浏览器实测用户选择不做（测试实例无 Claude、本机无 OpenCode）
- ✅ 用量按钮进底栏（c14a6908）
- ✅ backlog：agy 提问可回答（c14a6908）
- ✅ fork-customizations #47、#44
- ✅ Codex 跳过规则（04e66c40）
- ⚠️ 跨轮次生效：用户定为先实测（CloudCLI + Codex 调 `$use-auq`，看第 2、3 轮）
- ⚠️ Codex 终端里多行问题的显示：未验证（CloudCLI 里没问题）
- ⚠️ codex-sol 复审：用户选择不派
- 新增 TODO / FIXME：无
- 每个 commit 都对回上面某条；无 extra

## 文档同步

### agent 文档

- ✅ `docs/fork-customizations.md` / `.zh-CN.md`：新增 #47，#44 补跳过规则
- ✅ `docs/agents/backlog.md`：新增 agy 提问条目
- ✅ `~/.claude/skills/use-auq/archive/DECISIONS.md`：取舍、先锋审查、待实测项
- ✅ `~/.claude/CLAUDE.md`、`~/.gemini/GEMINI.md`、`~/.codex/AGENTS.md` 及中文版：已改；全局目录里没有别处引用被删的「User Interaction」节（grep 过 skills / agents / rules）
- ✅ 项目 `.claude/CLAUDE.md`：不需要改
- ✅ memory：不需要

### 其他文档

- ✅ `~/.claude/README.md`：追踪范围和 skill 清单各加一行

## 提交状态

- claudecodeui：本轮改动已全部提交（c14a6908、04e66c40、本记录），已 push 到 origin/dev；无 stash；无新 worktree / 分支。
- `~/.claude`：本轮部分已提交 `bfc041c`（只暂存本轮的 hunk，未 push）；`README.md` 的 dispatch-agent 那行、`CLAUDE.zh.md`「需要用户读…」那行是别的会话的改动，留在工作区没动。`CLAUDE.md` / `CLAUDE.zh.md` 里被合并进「No silent guessing」的「No guessing fallbacks」原本也是别的会话未提交的内容，合并后随本次提交。
- `~/.codex`、`~/.gemini`、`~/.agents`：不是 git 仓库，改动直接生效。

## 清理

- 删（已删）：`.scratch/auq-check/`（截图、playwright 快照）、`.scratch/auq-token.txt`、`.scratch/auq-dev.log`、`.scratch/auq-test-client.txt`、`d:/tmp/auq-check`、`d:/code/tmp-auq-check`；测试库里的临时项目已用 `force=true` 删除。
- 停（已停）：测试 dev server（3101 / 5444 无监听）；本轮的 headless Edge 已关。`playwright-cli list` 里剩下的 `cp3`（有头 Chrome）不是本轮开的，不动。
- 后台任务：全部结束或已停。Cron：本轮没建。
- 派出 agent：先锋已结束；无痕运行，没有 CLI 会话可删。
- 留：`~/.agents/dispatch/2612211101-claude-review/`（派单目录，按约定保留）；本记录文件。

## 踩坑

- 把 ① 搬进 skill 时漏了「只给有实质区别的选项」→ 用户选择不记。
- 浏览器实测前没先确认测试实例的 provider 能用 → 用户选择不记。
- 先锋（claude 中转只读）读不到 prep 仓根以外的文件（`~/.codex`、`~/.agents/skills`）→ 用户选择不记。

## 下一步

1. 你实测跨轮次生效：CloudCLI 里用 Codex 调 `$use-auq`，看第 2、3 轮还弹不弹框；不行回来加 `~/.codex/AGENTS.md` 兜底行。
2. 日常用 CloudCLI 遇到长问题时，看一眼 Submit 能不能点到。
3. backlog 里的 agy 提问卡片，之后说「开工」时再做。
4. `~/.claude` 的 `bfc041c` 没 push；工作区里别的会话的两处改动由那边处理。
6. 不做：codex-sol 复审（用户已定）；Codex 终端多行显示（日常不用 Codex 终端提问，CloudCLI 里没问题）。
