# 收工：26122701-sync-v1.37.15
结论：可收工　起点：05c8df96　日期：2026-12-28

## 大纲
- 合并 upstream v1.37.15（18 个提交），5 个冲突按维护者逐条定的方案解：`c3592d55`
- 中英定制文档记录本次同步（条目 23、25）：`6d0d8818`
- 补「派生被拒、返回不是 JSON」的测试：`078b799a`
- 补「Default 不带同名自定义模型的系统提示词」的测试：`a639173c`
- 审查后续：文档措辞、backlog 一条：`dca52ba5`

## 漏项 / 暂缓
- ⚠️ 浏览器没有试用（维护者决定跳过）：流式跟随滚动、对话页新建会话、Codex 默认权限模式只有自动测试把关
- ⚠️ 自定义模型被限制隐藏后会话改发默认订阅：进 backlog，现有 13 个自定义模型碰不到
- 不做：「Default」没选强度时仍带 effort high（条目 38），第三方网关可能不认；两个测试读本机 Claude 设置但不断言模型名；旁问同一规则没有单独测试

## 文档同步
### agent 文档
- `docs/fork-customizations.md` 与 `.zh-CN.md`：条目 23、25 已更新
- `docs/agents/backlog.md`：加一条
### 其他文档
无

## 提交状态
- 全量测试（`dca52ba5`）：typecheck、lint 通过；前端 13 个失败 = 已知基线；后端失败都在已知清单里，或单独跑能过（`webhook-notifications` 8 个、`agent.routes` 2 个、`opencode-runtime` 1 个只在满载时失败）
- 没有值得报给上游的发现，未写 upstream PR 草稿

## 清理
- 已删：对照用的 dev worktree、试用服务、临时日志和脚本
- 留：审查 STEM `2612280016-claudecodeui-review-sync`、`2612280114-claudecodeui-review-sync2`

## 踩坑
- 前后端全量同时跑且不限并发 → 后端多出约 40 个假失败，要逐个重跑。以后加 `--maxWorkers=6` 和 `--test-concurrency=6`
- v1.37.15 起「Default」会读本机 Claude 设置里的 `model` → 用 `model: 'default'` 又关心模型的测试，要隔离 `CLAUDE_CONFIG_DIR` 和 `ANTHROPIC_MODEL`
- 改测试的脚本报错被后台长命令的输出盖住，全量白跑了一次新测试 → 先确认改动落盘，再起长任务

## 下一步
- 日常使用时留意手机上的滚动；有问题按回归查 `useChatSessionState.ts`（#2007）
