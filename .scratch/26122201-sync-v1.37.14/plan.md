# 26122201-sync-v1.37.14

路线：S · 当前阶段：后段 · 运行模式：A · 已完成（2026-12-22，dev 已推 origin）

## 需求摘要
无

## 文档
调研：research-upstream-v1.37.14.md · spec：无 · acceptance：无 · 其他：无

## 方案
按 docs/upstream-sync.md，在 `sync/v1.37.14`（从 dev 切）上 `git merge upstream/main`，逐个解决 15 个冲突：
- A 类直接合：server/index.ts（fork 关机日志带 signal + upstream `keepAwakeService.shutdown()`）；chat-websocket.service.ts（保留 `AppError` import）；sessions.db.ts（列清单并集，两边方法都留）；migrations.ts（两边迁移函数都留）。
- 决定 1：流式文本用 upstream #2009 版（`streamTimersRef` / `accumulatedStreamsRef` / `closeStreamedMessage`），删 fork 的 `takeBufferedStream`，保留 `notifyRunSettled` 行；6 个冲突测试取 upstream；fork 自有 `backgroundWorkState.test.tsx`、`streamingPerSession.test.tsx` 改新名。
- 决定 2：MessageComponent.tsx / ToolErrorDisplay.tsx 合成 `prose … max-w-none font-chat`（不带 `prose-sm`）；fork 自有 `MessageFullscreenControl.tsx` 的 `font-serif` → `font-chat`；zh-CN settings.json 补 upstream 的 chatFont 文案。
- 决定 3：useVisualViewportKeyboardOffset.ts 用 upstream #2008 版，补回 fork 的基线扣减（最小差值当「无键盘」基线），不搬「等 2 帧」。
- 合完查：locale JSON 重复 key、旧名残留（`streamTimerRef` / `accumulatedStreamRef` / `font-serif` 在 chat 下）。
- 文档：fork-customizations.md（+ zh-CN）更新 #3（font-chat）、#33/#35 相关流式那段（改由 upstream 提供）、新增键盘基线条目。
验证：`npm run typecheck`、`npm run lint`、chat 相关 vitest、database 测试；第 8 步全量对照 CLAUDE.md 的 Windows 失败基线。

## 单子
1. 合并 + 解决冲突 · 做：见方案（代码部分），合并提交在 sync 分支 · 验：typecheck + lint + `npx vitest run src/modules/chat src/shared src/modules/settings src/modules/project-workspace` + `npx tsx --tsconfig server/tsconfig.json --test server/modules/database/tests/*.test.ts` · E2E：无 · 依赖：无 · 状态：✅ 5ecac00a
2. 更新 fork-customizations · 做：fork-customizations.md + .zh-CN.md 按方案「文档」一条 · 验：两份对应条目一致，`git cat-file -e upstream/main:<path>` 核对归属标注 · E2E：无 · 依赖：1 · 状态：✅ bebf6b1e

## 执行计划
单 1 → 主会话 · 高（推荐：S 路线、合并冲突上下文都在本会话，外派交接成本更高）· 本会话 · 写 · 红线 整个仓库（merge）
单 2 → 主会话 · 高（推荐：同上）· 本会话 · 写 · 红线 docs/fork-customizations*.md
review → 先锋 claude-qwen4（③ 先扫后自动派）→ agy-g4h 双轴（用户改：替换 codex-sol）
keepalive → 每 50 分钟 · 等你 · 提醒 pending.md
分支：sync/v1.37.14 · 固定点：7fd95261 · 全量：bebf6b1e

## STEM
2612220829-claudecodeui-review · code review（先锋 + g4h 双轴）· claude-qwen4 / agy-g4h
2612221000-claudecodeui-research-dup-text · 调查「末尾文字重复、滚动后消失」· claude-qwen4（无痕）

## 待清理
无

落盘检查：✓ 2026-12-22
