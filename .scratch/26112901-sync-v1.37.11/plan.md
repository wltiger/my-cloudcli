# Sync upstream v1.37.11

- 路线：S（方案 = 下面逐条定下的冲突解法）
- 当前阶段：✅ 完成（2026-11-29，见 wrap-up.md）

## 进度

- ✅ 合并 + 12 个冲突解决，`ffec80e8`（sync/v1.37.11）
- ✅ 额外修：zh-CN chat.json `claudeStatus.backgroundTask` 隐性重复（两边各一份，git 无冲突）→ 删 fork 那份
- ✅ typecheck / lint 通过
- ✅ 后端 29 失败 = dev 基线同一组（13 个文件逐个在 dev worktree 对照）；chat-edit-send 单跑通过（负载偶发）
- ✅ 前端 13 失败 = 已知基线（composerSendCleanupScope 1 + slashCommandArguments 12）；authTokenRefreshRemount 偶发，单跑 ×3 通过
- ✅ code review（sub-opus 双轴合一，收口 = 主会话）：P1/S2/S3 → `d4361169`；P2 分叉→派生 → `7de76ab2`；S1 强制 default 不复用无模式挂起进程（+ 测试，去掉修复时测试会失败）→ `8adae049`
- ✅ 落地：用户跳过冒烟；main/dev 快进并 push；sync/v1.37.10 → archive/sync-v1.37.10
- ✅ 教训进 upstream-sync.md 第 5 步 `5daa08af`；有序列表编号 `eba0df9d`（实测）；PR10 不提交 `ec8a5aed`
- 分支：`sync/v1.37.11`（从 `dev` 切出，直接 merge `upstream/main`）；分支上 commit 不逐个问，合入 dev/main 和 push 单独确认

## 决定（2026-11-29 和用户逐条过）

1. 权限模式列两边重复加：用 upstream 的一份（列、函数、注释、`recordSessionSelection`），删 fork 重复的和"没人读"注释；同块 fork 其他内容保留；两边测试都留；`fork-customizations.md` #20 改说明。
2. zh-CN 用词：全用 upstream 的词（临时提问 / 追加指令 / 后台任务 / 供应商），fork 独有 key 也改成这套词。
3. `ChatMessagesPane` 留白：保留 fork 的间距设置 class；尽量少偏离 upstream。
4–7. 机械合并，以 upstream 为底：ChatInterface（upstream 新 hook 位置 + fork 3 字段，import 只留 LLMProvider）、ChatComposer（upstream 两层外框 + fork 宽度变量 + fork 两个 prop）、useChatComposerState（删 fork 重复 `sendOptions`，排队改用 `sendOptions`）、types.ts（两边都留）；zh-CN settings.json 两边 key 都留。
- 额外：改「内容宽度」说明文字（en / zh-CN + `chatTypography.ts` 注释），跟上 upstream 新的 `chat-content-width`。
- 额外（同步落地后单独一单）：Markdown 有序列表两位数编号被挤出（`Markdown.tsx` ol 的 `pl-5`）。

## 合完要重点查（两边都改过、自动合并）

`useChatProviderState.ts`、`claude-runtime.provider.ts`、`ToolRenderer.tsx`、`SidebarContent.tsx`、`provider-models.service.ts`

## STEM

- `2611290805-claudecodeui-review` · code review 双轴合一（remerge-diff）· sub-opus；收口 = 主会话
