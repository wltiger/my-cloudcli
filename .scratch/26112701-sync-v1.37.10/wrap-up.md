# 收工：26112701-sync-v1.37.10
结论：可收工（遗留只有一项：trae 任务由用户去 TRAE 窗口手动删；backlog 新条目写在用户未提交的重排版里，随用户那版一起提交）　起点：bf677bdd　日期：2026-11-27

## 大纲

1. 调查上游 v1.37.10（7 个 commit、52 个文件）并预览合并 → 7 个冲突（只读，无 commit）
2. 与用户逐条过决定 A–E（聊天宽度改造、Markdown 表格退役、migrations、sessions.service import、侧栏属性可选）
3. 方案 review（sub-opus reviewer）→ 采纳 7 项（含 1 个阻塞：上游新测试缺 fork 属性）→ `plan.md`
4. 执行合并（sub-opus coder，因 reviewer 无写权限另起）→ `f3b3f3a1` 合并、`4c922f50` 文档
5. 验证：typecheck、lint、后端全量 + 前端全量，对照 dev 快照基线（发现 dev 上既有 13 个前端失败）
6. 落地前 code review（k31p-138 × 2 轴 + trae-qw38f 合一，主会话复核）→ 无问题
7. rerere 文档修正 → `3ad21520`
8. 落地：本地 main/dev 快进、push origin、旧分支 sync/v1.37.9 打标签后删除
9. 收工：清理、补文档（PR03、CLAUDE.md、upstream-sync 判据）、13 个前端失败进 backlog、提交记录

## 漏项 / 暂缓

- ✅ 看上游变了什么、列冲突并逐个过（A–E）
- ✅ A 宽度改造、B 表格退役、C migrations、D sessions.service、E 侧栏属性可选（`f3b3f3a1`）
- ✅ review 意见 7 项并入并落实
- ✅ fork-customizations #2 #3 #21 中英更新（`4c922f50`）
- ✅ 验证 + 落地前 review + 落地 + push + 旧分支清理
- ✅ rerere 文档修正（用户委托，`3ad21520`）
- ✅ 浏览器手测：用户称已测过，无问题（含手机标准档 80%、宽表格、侧栏置顶），不再单列
- ✅ dev 上 13 个前端失败：已进 backlog（写在用户未提交的 `docs/agents/backlog.md` 新队列格式末尾），并在 `.claude/CLAUDE.md` 记了基线
- ✅ PR03 状态行过期：已改

## 文档同步
### agent 文档
- ✅ `docs/fork-customizations.md` / `.zh-CN.md`：#2、#3、#21 已同步
- ✅ `docs/upstream-sync.md` / `.zh-CN.md`：rerere 一句已修正；分支清理判据补了 `merge-base --is-ancestor`
- ✅ `.claude/CLAUDE.md`：「npm test on Windows」节补了前端基线（13 个，2 个文件）
- 不做（用户定）：memory 两条（前端基线、用户的最小改动原则）和 dispatch 教训箱，用户明确不记教训
### 其他文档
- ✅ `docs/pull-requests/PR03-markdown-table-horizontal-scroll.md`：状态行和 Related fork state 已改成「被上游 #1825 取代，#21 已退役」
- 不需要：`docs/architecture/05-scrolling.md:107` 仍写 `max-w-[54.25rem]`，是上游自己的文档，上游 main 上同样过期，按「对上游文件最小改动」不动

## 提交状态
- 分支 `dev` = `origin/dev` = `3ad21520`（收工提交前）；`main` = `origin/main` = `a2b48523`
- 无 stash；worktree 只有主工作区
- 本轮新建分支：`sync/v1.37.10`（按流程保留）；`sync/v1.37.9` 已打 `archive/sync-v1.37.9`（本地，未推）并删除
- 收工提交：文档修正一个提交、`.scratch/26112701-sync-v1.37.10/` 记录一个提交（见 git log）
- 不提交：`docs/agents/backlog.md`（用户的重排版，我追加的条目在里面）、`docs/browser-use.md` 与其他 `.scratch/` 旧目录（未跟踪，非本轮创建）

## 清理
- ✅ 已删：scratchpad 里 25 个临时文件（含 reviewer 越界写的 `mig.ts` `pm.test.ts` `u.txt` `d.txt`）；收工时脚本另写的 2 个也已不用
- ✅ 已删：review STEM 的 2 个 claude CLI 会话（k31p 两轴）
- 用户手动：trae 任务要去 TRAE 窗口删
- 留：`.scratch/26112701-sync-v1.37.10/`（plan、记录）、`~/.agents/dispatch/` 下 3 个 STEM 目录
- 已清完（无需动作）：`.scratch/_dev-base`、scratchpad `dev-base`（junction 已摘除，真实 node_modules 完好）；后台任务与派出的 agent 均已结束；本轮没建 Cron、没起服务
- 不动：3001 端口是用户自己的 CloudCLI 实例；`worktree-agent-*` 等旧分支不是本轮建的

## 踩坑
用户明确「教训不要」，以下只留作事实记录，不写进任何规则、memory 或教训箱：
- 在 coder 跑检查时我同时跑全量后端测试 → 负载抖动多出 11 个假失败，多跑了一轮复核
- dev 基线用 junction 指向 node_modules → vitest 报 `failed to find the runner`；改成快照放仓库子目录
- 计划里写「审完后同一个 agent 续跑执行」，但 reviewer 类型没有 Edit/Write，SendMessage 又不能改类型 → 另起 coder
- 其余（trae 标签用了 CLI 名而非清单 id、grep 参数顺序、plan 里「全宽」与选项名「撑满」不一致）：一次性

## 下一步
1. 用户：去 TRAE 窗口删 review 的那个任务
2. 用户：整理完 `docs/agents/backlog.md` 的新格式后一并提交（里面有本轮追加的 13 个前端失败条目）
3. 之后要查那 13 个失败时，用 `/to-backlog` 里的「开工」走 `/diagnosing-bugs`
