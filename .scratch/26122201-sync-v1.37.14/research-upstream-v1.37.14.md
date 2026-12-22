# upstream v1.37.14 调研（2026-12-22）

merge-base dev/upstream = 5223ff3b = v1.37.13 ✓（不需要 record-only merge）。upstream/main = v1.37.14，13 个 commit。

## upstream 改动
- c4a178f0 #2024 Claude 会话：首句当临时名（`sessions.name_is_provisional`），之后换成 Claude 标题（`adoptProviderSessionTitle`，只 Claude synchronizer 调）。`updateSessionCustomName` 现在会把 provisional 置 0。
- 177f35fa #2025 聊天字体：`font-serif` → `font-chat`（tailwind 变量 `--chat-font-family`），`src/shared/chatFont.ts`，设置行 `ChatFontSettingsRow`；只 en 加了 chatFont 文案，zh-CN 只加了 keepAwake。
- 39ff5f0d #2001 keep awake（可选），server/index.ts 关机时 `keepAwakeService.shutdown()`。
- c8c508bf #2009 流式文本按会话：`streamTimersRef` / `accumulatedStreamsRef` + `closeStreamedMessage()`（总是 finalize）。
- 98dd04a0 #2008 键盘高度：无焦点 = 0，focusin/out 后延时复查，抬起时定时复查。
- 其他：#2010 时钟偏差、#2011 历史回滚定位、#2027 自定义模型 id 带空格、#2000 上传上限可配、#1999 项目目录丢失报错、#1998 桌面版连自建服务器 — 都自动合并。

## 冲突（15 文件）
- A 直接合：server/index.ts（fork 关机日志 + keepAwake shutdown）、chat-websocket.service.ts（保留 AppError import，fork 仍在用）、sessions.db.ts（列并集；fork external_running_at 方法 + upstream 新方法）、migrations.ts（两边函数都留，调用顺序已核）。
- 决定 1（用 upstream）：ChatInterface.tsx、useChatRealtimeHandlers.ts、6 个测试文件。fork 版来自 85313676（agy #74）。fork 自有测试 backgroundWorkState / streamingPerSession 用旧名，不冲突但会挂。
- 决定 2（合并 + 两件都做）：MessageComponent.tsx ×6、ToolErrorDisplay.tsx → `prose max-w-none font-chat`；fork 自有 MessageFullscreenControl.tsx 的 font-serif → font-chat；zh-CN 补 chatFont 文案。
- 决定 3（upstream + 基线扣减）：useVisualViewportKeyboardOffset.ts。fork 版来自 7e7ab9df（2026-08-15，iOS PWA 基线 + 等 2 帧），未登记在 fork-customizations.md。
