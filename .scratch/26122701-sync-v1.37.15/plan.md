# 26122701-sync-v1.37.15

路线：XS · 当前阶段：完成 · 运行模式：A

## 需求摘要
无（决定见「方案」）

## 文档
调研：无 · spec：无 · acceptance：无 · 其他：docs/upstream-sync.md、docs/fork-customizations.md

## 方案
upstream v1.37.14 → v1.37.15（e92cf7bf），用户 2026-12-27 逐条定的：
1. 冲突 1、2（claude-runtime / claude-side-question）：「Default」跟 upstream，跑 Claude 设置里的模型；fork 的 Base URL、系统提示词、上下文窗口按「选择器里选的那一项」查，不按换算后的模型名查；旁问同一规则。
2. 冲突 3（provider-models.service）：公司模型限制照 upstream，自带 Base URL 的自定义模型不加特例；保留 fork 的字段检查。
3. 冲突 4（sessions.service）：用 upstream 的宽度上限，保留 UNTITLED_SESSION_NAME 常量。
4. 冲突 5（ChatInterface）：保留 fork 的 useSessionFork + 改名弹框；失败文案换成 upstream 的 misc.forkFailed，补上非 JSON 返回的保护。
验证：typecheck、lint、后端全量（跳过 cursor 取消测试）、前端全量，失败按 CLAUDE.md 的基线对照。

## 单子
1. 合并 v1.37.15 · 做：解 5 个冲突 + 检查自动合并的文件 · 验：typecheck + lint + 相关测试 · E2E：无 · 依赖：无 · 状态：✅ c3592d55
2. 文档 · 做：fork-customizations 中英两份更新受影响条目 · 验：读一遍 · E2E：无 · 依赖：1 · 状态：✅ 6d0d8818

## 执行计划
单 1 → 主会话 · 单 2 → 主会话（推荐：背景都在本会话，外派更费）
review → 先锋 claude-qwen4（①先扫）→ sub-fable ×2（需求 / 规范各一）+ agy-g4h ×1（两部分都看），用户 2026-12-28 定
keepalive → 每 50 分钟 · 等你 · 提醒 pending.md
分支：sync/v1.37.15 · 固定点：05c8df96 · 全量：dca52ba5（无本次引入的失败）

## STEM
2612280016-claudecodeui-review-sync · 合并结果审查，先锋 · claude-qwen4（standards / spec）✓ 已汇总
2612280114-claudecodeui-review-sync2 · 合并结果审查，付费 · sub-fable（spec / standards）、agy-g4h（合并一份）✓ 已汇总

## 待清理
无

落盘检查：✓ 2026-12-27
