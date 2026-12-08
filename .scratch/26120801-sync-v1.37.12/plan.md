# 同步 upstream v1.37.12

- **路线**：XS（照 `docs/upstream-sync.md` 做，冲突已逐个定好）
- **当前阶段**：收尾完成（2026-12-08，结论“有遗留”：upstream-pr 筛选、Codex 交互实机验收；见 wrap-up.md）
- **前置条件** ✓：Codex 交互改动已提交 `30bf744c`（feat(codex): strengthen Codex session integration），dev 已快进到它（2026-12-08，用户“你来合”）
- **重新预览**（dev @ 30bf744c）：原 4 个文件的冲突块不变；新增 `useChatRealtimeHandlers.ts` 1 处
- **新增决定**（2026-12-08）：
  - `useChatRealtimeHandlers.ts`：保留 feature 的 `codexAsync` / `existing` 和“已存在不再响”，声音换成 upstream 的 `playSessionNotification({ event: 'attention', sessionId: soundSessionId })`；#44 补一句冲突怎么合
  - 第 5b 条的修法同样用到 feature 新加的两处：`useRefusedSend` 的 `subscribeCodexWriterRefused`（含附件恢复里的 `sessionKeyRef` 判断）、`useChatComposerState` 的 `handleSteerOutcome` `'failed'` 分支。各补一个测试
- **执行者**：主会话（解冲突 + 改 `useRefusedSend` + 补测试 + 跑验证）
- **分支**：从 dev 切 `sync/v1.37.12`，在上面可以随时 commit；落到 dev/main、push 每次单独问

## 2026-12-08 预览结果（dev @ 4c6fec49 vs upstream/main @ 1f4bac9a）

- 合并基点 = v1.37.11 tag ✓（不用 record-only merge）
- upstream 13 个 commit，依赖只改版本号
- 冲突 4 个文件 8 处：`.oxlintrc.json`、`ChatInterface.tsx`×2、`useChatComposerState.ts`×4、`WorkspaceTabs.tsx`
- 当时的未提交改动合进来会多一个冲突：`useChatRealtimeHandlers.ts`（upstream 把通知声音换成 `playSessionNotification`）
- 合并后的翻译 JSON 没有重复 key ✓

## 已定的解法

1. `.oxlintrc.json`：两边都留（`chatSpacing.ts`、`chatTypography.ts`、`syntaxHighlighter.ts`、`spokenSessionNames.ts`）
2. `WorkspaceTabs.tsx`：两个 import 都留，顺序照 upstream（`@/shared/utils` 在 `@/modules/plugins` 前），`MainContentTabMenu` 放后面
3. `ChatInterface.tsx`
   - a：删 upstream 的 `handleForkFromMessage`（fork #23 用 `useSessionFork`），留 `boundScheduleSessionId` / `scheduledSessionId` 两行
   - b：`handleScheduleMessage(scheduledFor, onBusy)` = upstream 的会话检查 + `submitDraftAction`，options 里加 fork 的 `onBusy`
4. `useChatComposerState.ts`
   - a：保留 fork 的 presetChoice 结构（先发、被拒才弹窗，#31）；所有 `queueMessage` 调用同时带 `waitFor` 和 `{ submittedScope, submittedRevision }`
   - b：`submitMessage` 的依赖数组（不是 handleSubmit，它只有 `[submitMessage]`）= `recordSend` + `readInputRevision` + `refuseUnresolvedRouteSession`，不加 `t`
5. `useRefusedSend.ts`（fork 自有）——方案 review 后改定（原 `fromComposer:false` 作废：弹窗前已 `setInput(sent.content)` 回填，传 false 会重复发送、失败时翻倍）
   - a：选“排队”保持默认 `fromComposer: true`，只传 `{ submittedScope: sent.sessionId }`，放宽 `queueMessage` 类型接收第 3 参。测试：排队成功清空输入框和附件；失败时文字、附件各只恢复一份
   - b：判断“还在原会话”改为同时看 `draftScopeRef.current === sent.sessionId`（upstream 的 draftScope = `routeSessionId ?? sessionKey`，路由先变、绑定后变）。已离开 A → 写回 A 的草稿、不弹窗；旁问传 scope `sent.sessionId`；“照发”清输入框前先确认 draftScope 仍是 A。测试：路由已到 B、绑定仍是 A 时拒发到达，B 的草稿不被动
7. `triggerCompact`（fork #22）：开头加 `if (refuseUnresolvedRouteSession()) return;`（照 upstream 给 executeCommand 加的检查）
8. 定时消息测试（upstream 的 `chatInterfaceScheduledMessagesSubscribe.test.tsx`）：加断言 `'wait'` 进了 `options.onBusy`，钉住 3b；保留 fork 的 `useBackgroundWorkSessionIds` mock
9. fork #7（PWA 重开跳到上次会话）：只在“重开时自动跳转到记住的会话”这条路失败（会话查不到）且没有选中项目时 `navigate('/', { replace: true })`，让单项目自动选中生效。别人发来的失效链接保持 upstream 行为。补测试
10. 文档：`fork-customizations.md` + `.zh-CN.md`
   - #31 加 v1.37.12 说明：路由会话检查与 fork 做法并存；queueMessage 新参数与 waitFor 一起传；useRefusedSend 为什么保持 fromComposer:true + submittedScope，以及为什么改看 draftScope
   - #23 加一句：ChatInterface 冲突时删掉 upstream 的 `handleForkFromMessage`
   - #22 加一句：Compact 入口要先过路由会话检查
   - #7 加一句：恢复失败时跳回 `/`
11. `docs/upstream-sync.md` + `.zh-CN.md` 第 5 步“自动合并也要查”的清单加一条（同步时写）：upstream 改了函数签名或规则时，要把 fork 调用方从入口到调用处整段读完再下结论——本次 ⑤ 只读了 `queueMessage`，没读 `useRefusedSend` 在调用前已回填输入框，判断错了
12. backlog（同步时写，不在 feature 分支上写）：
   - `usePluginProjectActions` 按路径精确比较，Windows 上跟 fork #24 小写路径不兼容
   - Antigravity「允许并重跑」被路由检查拦下时仍返回 success
   - test:client 已知 13 个失败之一的原因：`composerSendCleanupScope.test.ts:158–174` 仍断言“普通发送直接弹后台任务弹窗”，fork #31 v1.37.8 已改行为，测试没跟

## 开始时要做的

1. 重跑 `git merge-tree --write-tree dev upstream/main`。feature 合完后冲突可能会变：新冒出来的、或者变了样的冲突，再逐个跟用户过
2. upstream 新增测试 `composerRouteSessionGuard.test.tsx`、`composerAsyncDraftOwnership.test.ts` 在 fork 上不过时 → 停下来跟用户过
3. 验证：typecheck / lint / `npm test`（带 cursor 取消测试的 skip）/ `npm run test:client`，对照 `.claude/CLAUDE.md` 里的失败基线
4. 浏览器手测清单交给用户（三档：改过的地方 → upstream 新功能碰到 fork 子系统的 → upstream bug 修复）
5. 验证全绿后外派 code review：codex-sol + agy-g4n 两家，收口 = 主会话（用户 2026-12-08 指定）
6. 同步后：复查 fork-customizations 有没有被 upstream 顶替的条目；看有没有值得报 upstream 的（upstream-pr）

## Review

- 方案 review（2026-12-08，合并前）：codex-sol + agy-g4n，收口 = 主会话。汇总 `C:/Users/shaojiaxing/.agents/dispatch/2612081813-claudecodeui-review/summary.md`；结果已并进上面第 4b、5、7–11 条。upstream 自己代码里的同类问题（旧消息 Edit/Fork、未读插话回填、队列卡编辑）留到 upstream-pr 筛选时看
- 手测清单要加：删掉上次打开的会话后从桌面图标重开 → 能正常选项目、发消息（单项目时自动选中）
- code review（合完、测试过后）：同样两家

## STEM

- 2612081813-claudecodeui-review · 方案 review · codex-sol
- 2612081813-claudecodeui-review · 方案 review · agy-g4n
- 2612082134-claudecodeui-review · code review standards + spec · codex-sol
- 2612082134-claudecodeui-review · code review standards + spec · agy-g4n

## 进度（2026-12-08）

- 合并 `baceb052`（chore: sync with upstream v1.37.12）；fork 提交 `ea58be43`（草稿归属 + Compact + onBusy 测试）、`f5512579`（#7）、`dad512bc`（文档）、`5f85a0d6`（askQuestionNotes 测试打桩：upstream #1880 让 ToolRenderer 引到 workspace 入口）
- 额外改动：upstream 新测试 `sessionNameSpeech.test.tsx` 照 #31 改成 Map 类型（在合并提交里）
- 验证：typecheck ✓；lint 0 error；前端 = 基线 13；后端全量 36 失败 → 16 个文件在 sync / dev 30bf744c / 9f615894 上单独跑：sync 29、dev 30、base 30，sync 没有 dev 没有的失败；多出的 7 个单独跑都过（负载抖动）。记录在 `.local/sync-v1.37.12/`
- backlog 3 条已写进 `docs/agents/backlog.md`，按用户决定不提交（跟另一份未提交的格式改动放在一起）
- code review（codex-sol + agy-g4n 双轴，汇总 `C:/Users/shaojiaxing/.agents/dispatch/2612082134-claudecodeui-review/summary.md`）→ 用户定 6 件全按推荐：`4b209501`（弹窗期间路由切走收回 A 的附件/编辑锚点；排队测试补强；owner 类型收窄）、`2c169cc5`（#7 记录成功或换会话后清）、`bc521249`（onBusy 测试挪到 fork 自有 `chatInterfaceScheduleBusyMode.test.tsx`，upstream 测试文件复原；#31 文档同步）
- 复验：typecheck ✓；lint 0 error；前端 = 基线 13 + `authTokenRefreshRemount` 1（单跑 5/5 过，负载抖动）；后端这轮没动未重跑
- 下一步：用户浏览器手测 → 落 dev / main（各自确认）→ push（各自确认）→ upstream-pr 筛选
