# Claude Agent SDK 0.3.322 → 0.3.341：对 fork 的影响（2026-12-11）

来源：`anthropics/claude-agent-sdk-typescript` CHANGELOG.md（0.3.323–0.3.341）；npm `latest` = 0.3.341，`next` = 0.3.345。

## Breaking（都不挂）
- 0.3.327 hook 选项必须是数组 → fork `claude-background-work.ts:88` / `claude-runtime.provider.ts:1593` 已是数组 ✓
- 0.3.332 `Query.setPermissionMode()` 返回 `{ mode }` → fork `claude-turn-reuse.ts:278` 只 `await` ✓
- 0.3.333 `mcpServersDelivery` 默认 `'initialize'`，要 CLI ≥ 2.1.326 → Windows 上 runtime 用 `resolveClaudeCodeExecutablePath()` 找到的本机 claude（2026-12-11 为 2.1.340）✓
- 0.3.327 不能序列化的选项被拒 → typecheck / 实测兜底
- fork 不 import `@modelcontextprotocol/sdk`（0.3.340 弃用 v1 peer）✓

## 要知道的行为变化
- 0.3.334 1M 模型 auto-compact 默认改到约 400K（灰度）；要保留 1M 在 `modelSettings` 里设 `autoCompactWindow`
- 0.3.337 auto 模式检查不了的操作 → 整轮 `is_error: true` 并抛错（`CLAUDE_CODE_DISABLE_UNCHECKED_ACTIONS_ERROR=1` 关掉）；0.3.339 加了 `askWhenAutoModeCannotCheck`。自定义 Base URL（#25）时可能碰到
- 0.3.340 `acceptEdits` 不再放行 `mv`
- 0.3.325 沙箱 Bash 不再自动放行；别的仓库里的只读 git 命令走权限流程
- 0.3.335 Agent 工具 `tool_use_result.content` 不再以子 agent 调过的工具列表开头

## 收益
- 0.3.323 / 0.3.341 `forkSession` / `resumeSessionAt` 在压缩点附近的修复（#23 Fork）
- 0.3.328 / 0.3.330 / 0.3.340 后台 agent 状态修复（#30 / #31）
