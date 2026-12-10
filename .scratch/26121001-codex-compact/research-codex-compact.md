# 调研：codex 手动压缩（2026-12-10，实测 codex 0.174 app-server）

探测脚本：`probe-compact.mjs`；压缩后的 rollout 已删（含个人 id），脱敏副本见 `server/modules/providers/tests/fixtures/codex-compact-rollout.jsonl`。

## codex 能做到的

- `thread/compact/start {threadId}` 立即返回 `{}`，然后单独跑一个"压缩轮"：
  `turn/started` → `item/started {type:'contextCompaction'}` → `thread/tokenUsage/updated` → `item/completed contextCompaction` → `turn/completed`。小会话约 1.7s。
- 参数只有 `threadId`，不能带附加说明（Claude 的 `/compact <说明>` 在 codex 没有对应）。
- 压缩轮是 non-steerable（协议 `NonSteerableTurnKind = "review" | "compact"`）。
- token：压缩前 = 上一次 `last.totalTokens`（22823）；压缩后 `thread/tokenUsage/updated` 的 `last.totalTokens`（25618，其它字段全 0）。rollout 里对应两条 `event_msg token_count` 的 `last_token_usage.total_tokens`。
- 摘要加密：rollout `compacted.message` 为空串，`replacement_history` 里是 `{type:'compaction', encrypted_content}`，读不出摘要正文。
- 压缩后 `replacement_history` 原样保留用户消息（这次的 "pong" 那条在里面）。
- **运行中调用会打断当前轮**：turn 正在跑时调 `thread/compact/start`，返回 `{}`，当前轮 19ms 后 `status:'interrupted'`，随后开始压缩轮。

## CloudCLI 现状

- ADR 0004 不做 codex 压缩，理由是 SDK exec 通道没有压缩；它写的"重新考虑"条件（runtime 换到 app-server）已满足：网页聊天走 `codexInteractive.run`（app-server）。非网页调用者仍走 SDK exec。
- 入口现成：`supportsCompact` 能力开关 → `/compact` 菜单项（`compactCommand.ts`）+ `/cost` 面板的压缩按钮（`triggerCompact`），Claude 已在用；codex 目前 `supportsCompact:false`。
- 实时：`codex-interactive.provider.ts` 不处理 `contextCompaction` 项 → 自动压缩实时看不到。
- 历史：`codex-sessions.provider.ts` 只认旧格式 `event_msg context_compacted`；新 rollout 写的是 `event_msg item_completed {item:{type:'ContextCompaction'}}` + `compacted` 行 → 历史里也看不到。
- 运行中发消息 = `turn/steer`；`not steerable` 错误被当作"拒收"（`steerCodex` 返回 false）。
- 排队机制现成：queued message 带 `waitFor:'turn'`，本轮结束后由 dispatcher 发出（fork #31）。

## 补充：压缩后的 Fork（probe-fork.mjs，2026-12-10）

- 两轮（APPLE、BANANA）→ 手动压缩 → `thread/fork {lastTurnId: 第1轮}` 成功，新分支只记得 APPLE；不带 lastTurnId 的 fork 记得两个。
- 结论：压缩前的锚点在 Codex 原生端仍可用，Edit / Fork 不用像 Claude 那样在压缩边界前屏蔽。
- 有 fork 引用的线程不能删（`forked history still references it`），要先删 fork。
