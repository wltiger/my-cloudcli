# Codex 手动压缩

- **路线**：M（spec → spec review → 自己拆 1–3 单）
- **当前阶段**：后段 · ✅ 已完成（2026-12-10 收工，见 wrap-up.md）
- spec：`.scratch/26121001-codex-compact/spec.md`
- 调研：`.scratch/26121001-codex-compact/research-codex-compact.md`
- 验收清单：`.scratch/26121001-codex-compact/acceptance.md`

## 后段设置

- 分支：`feat/codex-compact`（从 dev 开）；固定点（base commit）：`e8555e48`
- 提交权限：是（整个流程自动提交）；用户说「自动跑」：三单连续跑完 + 全仓测试后停下（代码审查前停）
- 阶段清理：跳过
- 派单：T1 → sub-opus · coder · 依赖无 · 红线 `server/modules/providers/list/codex/**` `provider-capabilities.service.ts` `server/shared/types.ts` `server/modules/providers/tests/**`；T2 → sub-opus · 依赖 T1 · 红线 `codex-sessions.provider.ts` + 新历史文件、`server/modules/providers/list/claude/**`、`server/modules/providers/tests/**`；T3 → sub-opus · 依赖 T1 · 红线 `src/**` `docs/**`

## 单（状态）

- [x] **T1 Codex 后端：手动压缩 + 实时分隔线**：`supportsCompact:true`；runtime 拦截 `/compact`（含排队的 detached 运行也走 app-server）、focus 轮（终态检查、不接受插话）、共享线程拒绝；`contextCompaction` → 压缩行（running/done 同 id、手动/自动、前后 token、用时、取消/失败）、压缩完成即推 token 用量。验证：假 app-server 测试（acceptance 3–6、8–10 实时部分、13–15、17）。✅ 9b7b48b2（新测试 16/16，相关 codex 测试全过）
- [x] **T2 历史：Codex 新格式 + Claude 气泡**：codex 历史读 `ContextCompaction`（token 位置、focus 隐藏与挂载规则）；Claude 历史去掉 `/compact` 命令行、重点挂到分隔线；Claude 实时分隔线带重点。验证：rollout fixture + Claude 历史测试（acceptance 7、9–10 历史部分、18–20）。依赖 T1（共用压缩行文字的生成）。
- [x] **T3 前端 + 文档**：无会话时隐藏压缩入口（所有 agent）；`/compact` 不加本地气泡；压缩行渲染测试；ADR 0004 标记取代 + 新 ADR；fork-customizations #22/#44（+ zh-CN）。验证：前端测试（acceptance 1、2、11、12、16、18、19 前端部分、21）。依赖 T1。

## 进度

- T1 ✅ 9b7b48b2 · T2 ✅ 4228b9f8 · T3 ✅ 412aaf56（+ CONTEXT.md 的 Compact 词条修正）
- 全仓测试（step 8）✅：typecheck 干净；lint 0 错；前端 1568 测 16 败 = 已知 13 + 负载偶发 3（单跑全过）；后端 1679 测 53 败，单跑仍败的 12 个文件和固定点 e8555e48 上失败名单完全相同，其余单跑全过（负载）。结果文件 backend-full.txt / frontend-full.txt / lint.txt。
- step 9 代码审查 ✅：规范轴 codex-sol、spec 轴 codex-astra，收口=主会话；汇总 ~/.agents/dispatch/2612101649-claudecodeui-review/summary.md
- 审查决定：① 类型/函数不挪 shared，留 fork 文件 ② 排队普通消息那轮的自动压缩只在刷新后可见（spec 记入） ③ 气泡只对支持压缩的 agent 隐藏（spec 已改） ④ 连续两次相同压缩合并不修
- step 10 照改（续派原 agent）：T1 ← A3 插话拒收 /compact、C2 等压缩前 token 读到再出结果、C5 实时也显示计划；T2 ← C6 被中断的轮不算附加说明轮；T3 ← A2 无会话一律拦 /compact
- step 10 ✅：b89458b5（T1：A3 C2 C5）· 5e2f6233（T2：C6）· 40509890（T3：A2，能力未知=null 时也拦）；主会话复核修复 diff 通过；相关测试全过、typecheck 干净
- step 11 验收走查：用户跳过 · step 12 收尾 ✅（wrap-up.md）

## 已定决定（grill，2026-12-10）

1. 范围：手动压缩 + 手动/自动压缩在实时和历史里都显示分隔线。
2. 入口照 Claude：`/compact` 命令 + token 用量面板的压缩按钮。
3. `/compact <附加文字>`：先发一条带 `<compact_focus>` tag 的模板消息，codex 回 OK 后再压缩。模板：
   `Compacting next. Keep this in focus for the summary:` / `<compact_focus>{focus}</compact_focus>` / `Do not act on this. Just reply "OK".`
4. 模板这次写死在一处，留 `{focus}` 占位符，以后再做成可配置。
5. 模板消息和 codex 的回复文字藏起来，重点并进分隔线；那一轮若有工具调用照常显示。
6. 运行中触发压缩：排队，这轮结束再压。
7. 细节默认：压缩中显示"正在压缩…"；无摘要可看；可停止（显示已取消）、失败显示原因；压缩后 token 用量立即更新；新对话不显示入口；自动压缩阈值不做设置；ADR 0004 标记取代 + 新 ADR。

## spec review 后的决定（2026-12-10）

8. 会话同时在 codex TUI 里开着（共享线程）：这次不支持网页压缩，提示去 TUI 用 /compact。
9. `/compact` 不显示用户气泡（codex 和 Claude 都改）；Claude 的 `/compact 重点` 也把重点并进分隔线。
10. 没有会话的聊天里，所有 agent 都隐藏压缩入口。
11. 已有排队消息时再排 `/compact`：保持现状（退回输入框 + 提示）。
12. 停止/失败：只在实时显示「Compact cancelled / Compact failed: 原因」，刷新后靠现有 Turn interrupted 提示。
13. 两张表里其余改法全部照改（已写进 spec）。
14. 实测：压缩后 Fork 到压缩前的轮可用，不做锚点屏蔽。

## STEM

- 2612101225-claudecodeui-review-spec · spec review（现实 + 自洽，合一份） · codex-astra
- 2612101225-claudecodeui-review-spec · spec review（现实 + 自洽，合一份） · agy-g4n
- 2612101438-claudecodeui-coding · T1 Codex 后端 · sub-opus
- 2612101508-claudecodeui-coding-history · T2 历史 · sub-opus
- 2612101539-claudecodeui-coding-frontend · T3 前端 + 文档 · sub-opus
- 2612101649-claudecodeui-review · 代码审查 规范轴 · codex-sol
- 2612101649-claudecodeui-review · 代码审查 spec 轴 · codex-astra

