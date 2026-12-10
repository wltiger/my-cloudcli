# 收工：26121001-codex-compact
结论：可收工　起点：e8555e48　日期：2026-12-10

## 大纲

1. 调研 + 实测：codex app-server 能手动压缩（probe-compact.mjs）、压缩后 Fork 仍可用（probe-fork.mjs）→ research-codex-compact.md
2. grill + spec + spec review（codex-astra、agy-g4n）→ spec.md 修订、acceptance.md
3. T1 Codex 后端：`/compact` 走 app-server、附加说明轮、共享线程拒绝、实时压缩行 → 9b7b48b2
4. T2 历史：Codex 新格式压缩行 + 重点隐藏；Claude `/compact` 气泡去掉、重点进分隔线 → 4228b9f8
5. T3 前端 + 文档：无会话隐藏入口、不显示 `/compact` 气泡、渲染/去重测试；ADR 0016、0004 取代、fork-customizations #22/#44、CONTEXT.md → 412aaf56
6. 代码审查（codex-sol 规范、codex-astra spec）→ 修复 b89458b5（A3 C2 C5）、5e2f6233（C6）、40509890（A2）
7. 跑题：无。未提交的 `docs/agents/backlog.md`、`docs/browser-use.md` 是开工前就有的别处改动，不属本轮。

## 漏项 / 暂缓

- ✅ spec 21 条用户故事：均有实现与测试（acceptance.md 1–21；新测试 codex-compact 22、codex-compaction-history 7、claude-compact-focus 5、前端 compactEntryPoints / compactCostPanelButton / codexCompactionRows / compactCapabilityUnknown）。
- ✅ 全仓测试：前端/后端失败名单与基线一致（单跑或固定点对比），typecheck、lint 干净。
- ⚠️ 没在真实浏览器里走查过（用户选择跳过走查）；运行中的 CloudCLI 需 build + 重启才生效。
- ⚠️ 排队发出的普通 codex 消息仍走 SDK exec，那一轮里的自动压缩只在刷新后可见（审查决定 2，已写入 spec）。
- ⚠️ 已决定不修：连续两次完全相同的压缩刷新后合并（C3）；codex 自己中断附加说明轮时按正常结束上报（偏差 4）；Claude `/compact X` 与分隔线间夹用户文字时重点丢失（偏差 8）；能力请求一直失败时其它 agent 新对话首条 `/compact` 被拦（A2 副作用）。
- delta 无新增 TODO / FIXME。

## 文档同步

### agent 文档

- ✅ CONTEXT.md「Compact」词条：Codex 压缩后 Edit/Fork 仍可用、token 不一定变少（412aaf56）
- ✅ docs/adr/0016-codex-compact-over-app-server.md 新增；0004 标记被取代；0008 核对无误
- ✅ docs/fork-customizations.md + .zh-CN.md #22 / #44（412aaf56、40509890）
- ✅ memory：无需新增

### 其他文档

- ✅ docs/README*、docs/architecture、server/modules/providers/README.md：无 Codex 压缩相关表述，不需要改

## 提交状态

- 分支 `feat/codex-compact`（从 dev 开，6 个提交，未合回 dev，无 upstream，未 push）
- 未提交：仅本记录目录（.scratch/26121001-codex-compact/）和开工前就有的 backlog.md、browser-use.md
- stash：无；worktree：只有主目录（对比用的 base worktree 已删）

## 清理

- 删：.scratch/26121001-codex-compact/ 下 backend-full.txt、frontend-full.txt、lint.txt（测试日志）
- 删：probe-compact-rollout.jsonl（含个人 id；仓里已有脱敏 fixture）
- 删：派出的 CLI 会话 4 个（spec review 的 agy-g4n、codex-astra；代码审查的 codex-sol、codex-astra），都已交付、不再续跑
- 留：plan.md、spec.md、acceptance.md、research-codex-compact.md、probe-compact.mjs、probe-fork.mjs、wrap-up.md；派单 STEM 目录（~/.agents/dispatch/…）
- 已无：后台任务、后台 agent、dev server、端口占用、探针建的 codex 测试线程（都已删）

## 踩坑

1. spec 里凭印象写了「Codex 没有 CloudCLI Fork」，spec review 才纠正 → 全局「Verifying claims」已覆盖，不记。
2. `dispatch.mjs roster code-review …` 报 bad kind，code-review 只是 recommend 的场景名，roster 要用 `review-code` → dispatch 教训箱。
3. 主会话派单期间改了 `.scratch/<dir>/plan.md`，每个 CLI 派单结束 check 都报 ⚠「开工前就有改动，这次又变了」并 exit 2 → 只有 plan.md 时属正常，读结果即可 → dispatch 教训箱。
4. commit 标题超 100 字符被 commitlint 拒 → 默认会改，不记。

## 执行的动作（用户选：提交 + 清理）

- 已删：3 个测试日志、probe-compact-rollout.jsonl、4 个派出的 CLI 会话
- 已提交：本记录目录（plan / spec / acceptance / research / wrap-up / 两个探针脚本）
- 未选「记教训」：踩坑 2、3 不写进 dispatch 教训箱
- 漏项去向：⚠️ 走查与合回 dev 留作下一步；「排队消息走 app-server」未进 backlog（用户未选）；其余 ⚠️ 已决定不做

## 下一步

1. build + 重启 CloudCLI，在真实 codex 会话里试 `/compact`、`/compact 重点`、运行中排队、停止（可用 my-walkthrough 按 acceptance.md 走）
2. 把 `feat/codex-compact` 合回 dev；push 需另行确认
3. 可选：排队的普通 codex 消息也走 app-server（让那一轮的自动压缩实时可见）→ `/to-backlog`
