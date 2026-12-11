# 收工：26121101-sync-v1.37.13
结论：有遗留（浏览器冒烟测试，用户在 dev 上测；清单见「下一步」2）　起点：`e676efbf`（plan.md 固定点；它本身是本轮在 dev 上的 backlog 提交）　日期：2026-12-11

## 大纲

1. 同步 upstream v1.37.13（9 个提交，8 个冲突文件）→ `347dc1d9`
   - 冲突按逐个定好的解法合；Codex #42 改成 fork 自有文件里的子类 `CodexLiveProviderModels`，`codex-models.provider.ts` 与 upstream 逐字节相同（codex-sol 执行，主会话复核）
   - package.json 留 fork SDK 行 + upstream 新依赖 `@aws-sdk/credential-provider-node`；lock 照 #34
   - upstream 的 Claude 首条 Edit 修复（3371f030）保留
2. SDK 升到 0.3.341 → `370609c3`（changelog 0.3.323–0.3.341 影响见 `research-sdk-0.3.341.md`）
3. fork-customizations #34 / #42 中英两份 → `a299674b`（codex-sol 执行，主会话复核）
4. backlog 整理（用户已有的改动，合并前先提交）→ `e676efbf`
5. memory（仓外）：首条 Edit 条目改为"upstream 已修"，删掉指向 PR06 的错路径；MEMORY.md 索引同步
6. 全量验证：没有新增失败（明细见 plan.md「全量验证」）
7. 未提交：本目录 `plan.md`、`research-sdk-0.3.341.md`、`wrap-up.md`（照往次同步提交）；三份测试日志（删）

跑题：无。

## 漏项 / 暂缓

- ✅ 单 0 / A / 1 / 2 / 3 / 4 全部完成并提交
- ✅ fork-customizations 复查：没有条目被 v1.37.13 做掉；upstream-pr：没发现值得报的
- ⚠️ 代码 review（as-dispatcher 第 9 步）：没另派人，主会话逐文件复核过 diff；用户 2026-12-11 说"其他没了，做收尾"
- ⚠️ 浏览器冒烟测试：交给用户（清单见下一步）
- ✅ 落地：dev 快进到 `sync/v1.37.13`、main 快进到 upstream/main、push origin dev/main、`sync/v1.37.12` 打 archive tag 后删除（用户 2026-12-11 同意；在本记录提交之后执行）
- ✅ backlog：用户要求的"Claude Code 自己的设置（如 `modelSettings.autoCompactWindow`）能在 CloudCLI 的 Claude Code 设置里改"已记进「上下文与压缩」组
- 同步中发现、范围外（用户 2026-12-11 定去向）：
  - ✅ 进 backlog：`claude-turn-compatibility` 的 "changed tool rules are enforced on the next tool use" 期望 `allow: []`，实际带 #34 的六个任务工具（fork 自有测试没跟着 #34 改；dev 上同样失败）→「dev 上一直失败的测试」组
  - ⚠️ 先不记：引用菜单（upstream `QuoteSelectionMenu.tsx:547`、`:590`）按钮写死 `text-sm`，不跟 fork #3 的字号设置。理由：只是弹出小菜单的按钮，不是正文；冒烟测试时看实际效果，确实别扭再记
  - ⚠️ 先不记：SDK 0.3.337 起 auto 模式检查不了的操作会让整轮报错，自定义 Base URL（#25）可能碰到；0.3.339 有 `askWhenAutoModeCannotCheck`。理由：没实际碰到，#34 文档已写明行为变化和出口
- delta 新增行里无 TODO / FIXME

## 文档同步

### agent 文档
- ✅ `docs/fork-customizations.md` / `.zh-CN.md`：#34、#42 已更新；新名字 `CodexLiveProviderModels` 已写进 #42
- ✅ memory：首条 Edit 条目已更新
- ✅ `.claude/CLAUDE.md` 测试基线：补 3 个 dev 上也失败、但没列名的文件（file-tree.service ×2、git-branch-diff.service ×1、read-only-roots ×3），写明 "two uninvestigated Claude runtime suites" 之一的已知原因；补临时 worktree 的 junction 建法和拆法
- ✅ `server/modules/providers/README.md` 等其他 md 不提 `CodexProviderModels` / `codex-live-models`，无 drift
- ✅ `docs/agents/backlog.md`：加了两条（Claude 设置项、`claude-turn-compatibility`）

### 其他文档
- ✅ README、`docs/upstream-sync.md` 无需改

## 提交状态

- 分支 `sync/v1.37.13` = `a299674b`，没有 upstream 跟踪；未提交只有本目录
- dev = `e676efbf`，比 origin/dev 多 11 个（10 个是之前就没 push 的 Codex compact 等，1 个是本轮 backlog）
- main = `1f4bac9a`，落后 upstream/main 9 个
- stash 无；worktree 只有主目录（临时 `wt-dev-check` 已删）
- 旧分支 `sync/v1.37.12` 已完整合进 dev

## 清理

| 资源 | 去向 |
|---|---|
| `.scratch/tmp-sync/` | 已删（合并前） |
| 本目录 `backend-full.txt`、`client-full.txt`、`alone-branch.txt` | 已删（结论已写进 plan.md） |
| 临时 worktree `wt-dev-check` + junction | 已删（先拆 junction，node_modules 完好） |
| 后台任务 ×3（两次 codex-sol、一次全量后端测试） | 都已结束 |
| 端口 / 进程 | 本轮没起服务；3001 是用户自己的实例，不动 |
| Cron、调试打印、临时测试 | 无 |
| 派出的 CLI 会话：`2612110953-…-sync-conflicts`（2.0MB）、`2612111041-…-sync-docs`（830KB） | 已删（用户同意，不再续跑） |
| STEM 目录、plan / research / wrap-up | 留（plan / research / wrap-up 提交进仓库，照往次同步） |
| 分支 `sync/v1.37.12` | 打 `archive/sync-v1.37.12` 后删（照 upstream-sync.md；本记录提交后执行） |

## 踩坑

1. 全量后端的失败里有 3 个文件（6 个用例）不在 CLAUDE.md 名单里，又得开 worktree 重新比一遍才知道是既有的 → 已写进 `.claude/CLAUDE.md` 测试基线
2. Git Bash 里 `cmd //c mklink /J` 报路径格式错；worktree 的 node_modules junction 改用 PowerShell `New-Item -ItemType Junction` 建，删 worktree 前先拆 junction → 已写进 `.claude/CLAUDE.md`（同一段）
3. `npm audit fix --package-lock-only` 在 upstream lock 不满足 fork 的 SDK 声明时，会顺手把 SDK 解析到最新 → 已写进 #34
4. memory 里"首条 Edit 分析在 PR06"是错路径 → 已改 memory
5. commit 正文一行超过 100 字符被 commitlint 拒 → 不记（照规范换行即可）

## 下一步

1. 落地 + push（用户已同意，本记录提交后执行）
2. 用户在 dev 上浏览器冒烟测试：① Codex 模型列表仍是实时新模型 ② SDK 0.3.341 下 Claude 聊天、后台 agent、Fork ③ Claude 改首条后再发一条，接在新对话上 ④ 引用 + 字号设置一起用 ⑤ AskUserQuestion 带附注回答后卡片马上显示
3. backlog 已记两条（Claude 设置项进 CloudCLI 设置页；`claude-turn-compatibility` 测试跟上 #34），开工时用 `开工` 接；引用菜单字号冒烟测试时再看
