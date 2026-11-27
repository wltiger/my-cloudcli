# 同步 upstream v1.37.10

- **路线**：S（方案 → 方案 review，再执行）
- **当前阶段**：**已完成（2026-11-27 收工，可收工）**。单 1 已验收并 commit 到 `sync/v1.37.10`，已落地并 push，收工记录见 `wrap-up.md`。
- **落地（2026-11-27，已完成）**：review 三路（k31p 138 × 2 轴 + trae-qw38f 合一）均无问题 → `main` 快进到 `a2b48523`、`dev` 快进到 `3ad21520`（含 rerere 文档修正提交），**已 push** origin/main、origin/dev（用户确认，快进，无 force）。旧分支 `sync/v1.37.9` 已打 `archive/sync-v1.37.9` 标签（本地，未推）并删除；保留 `sync/v1.37.10`。
- **验证结论（2026-11-27）**：typecheck ✅ lint ✅(0 error) 后端全量 1590 测试：合并后 41 失败，对照 dev 快照基线 33 失败；差集 11 个均为负载抖动（我跑时 coder 同时在跑 typecheck），6 个文件单独复跑全过；基线独有 3 个（1 个稳定 Windows 项、2 个抖动）。上游新增 3 个后端测试 22/22 过。前端 188 文件：2 个文件失败（`composerSendCleanupScope`、`slashCommandArguments`，13 个测试），**dev 快照上同样 13 个失败、报错一致 → dev 上既有，与本次合并无关**。

## 计划表

| 单 | 做什么 | 执行者 | 参数 | 依赖 | 红线 |
|---|---|---|---|---|---|
| 1 | 切 `sync/v1.37.10`，合并 `upstream/main`，按 A–E 解 7 个冲突 + 决定 E 的改动 + 文档更新，改动留在工作区（合并进行中、已暂存） | `sub-opus`（Agent 工具，**coder**，后台；review 用的 reviewer 没有 Edit/Write，所以另起，不续跑） | 可写 · 不限工具 | 无 | 只在 `sync/v1.37.10`；不 commit、不 push、不切 dev/main、不 `npm install|ci`、不碰用户未提交文件（`docs/agents/backlog.md`、`.scratch/`、`docs/browser-use.md`）；不改方案之外的文件 |
| 验收 | 主会话：读 diff 核范围、跑 typecheck / lint / 全量测试 / 上游新测试，对照基线；通过后主会话 commit 到 `sync/v1.37.10` | 主会话 | — | 单 1 | 落地 dev/main、push 另问 |
- **用户原则**：尽量用上游代码，对上游文件做最小改动（fork 差异越少，下次同步越轻）。

## 事实

- 仓：`d:/code/opensource/claudecodeui`（fork `wltiger/my-cloudcli`），工作分支 `dev` @ `bf677bdd`
- 上游：`upstream/main` @ `a2b48523`（tag v1.37.10，release commit）；merge-base = `b6959148`（上次同步点，已是 dev 祖先，**不需要** record-only merge）
- 上游新增 7 个 commit、52 个文件：会话置顶（#1812）、聊天列宽改为面板 80%（#1830，新增 `.chat-content-width`）、markdown 表格列宽与 `<br>`/对齐（#1825）、附件上传失败带 requestId（#1814）、字体不阻塞启动（#1815）、模型 `isFallback` 标记（#1813）
- 合并预览（只读）：`git merge-tree --write-tree --name-only dev upstream/main` → 7 个冲突，结果树 `af2386e1d9cceefc3ed75b7c54507c0ad1c8b03b`（未引用对象，可 `git show af2386e1:<path>` 看带冲突标记的内容）
- dev 工作区有用户未提交文件，**不许 add / commit / stash / 还原**：`docs/agents/backlog.md`（已改）、`.scratch/*`、`docs/browser-use.md`（未跟踪）。只 add 自己改的文件。
- 所有 git 命令写成 `git -C d:/code/opensource/claudecodeui ...`。Bash 里 `rev:path` 参数要加 `MSYS_NO_PATHCONV=1`。

## 分支与提交

1. `git -C <仓> checkout -b sync/v1.37.10 dev`（scratch 分支，dev / main / origin 都不动）
2. `git -C <仓> merge upstream/main`（真 merge，不 rebase；**不**合到本地 main，main 留到落地时再快进）
3. 解 7 个冲突（见下）。本仓 `rerere.enabled=true` 但**没开** `rerere.autoupdate`，rerere 回放的解法只写进工作区、**不暂存**，所以 `git diff --staged` 看不到它做了什么：看 merge 输出里的 `Resolved '<file>' using previous resolution`，再用 `git rerere diff` / `git diff`（工作区）逐个核对，不盲信。
4. 提交：scratch 分支上可自由 commit；提交用 `git commit --no-edit` 或 `-m "chore: sync with upstream v1.37.10"`（Bash 里不要开编辑器）。pre-commit 会对暂存的 `src/**`、`server/**` 文件跑 oxlint，有 error 会挡住提交，预留处理。落地到 dev / main、任何 push 都不做，等用户单独确认。只 add 自己改的文件。

## 7 个冲突的决定（用户已逐条确认）

### A. 聊天内容宽度（fork 条目 #3，**改造**）

冲突文件：`src/modules/chat/composer/ChatComposer.tsx`（4 处）、`QueuedMessageCard.tsx`、`SteeredMessageCard.tsx`、`src/modules/chat/transcript/ChatMessagesPane.tsx`（各 1 处）。

- 上游把写死的 `max-w-[54.25rem]` 换成 `chat-content-width`（`src/index.css`：`min-width:0; max-width:80%`）。fork 把同一位置写成 `${widthClasses.column}`（来自 `useChatWidthClasses()`，档位表在 `src/shared/chatTypography.ts` 的 `CHAT_WIDTH_CLASSES`，现为 standard=`max-w-[54.25rem]` / wide=`max-w-[64rem]` / wider=`max-w-[76rem]` / full=`max-w-none`）。
- **决定（选项 2）**：这 **7 处**冲突（ChatComposer 4、QueuedMessageCard 1、SteeredMessageCard 1、ChatMessagesPane 1）全部**保留 dev 一侧**（`${widthClasses.column}` 写法；ChatComposer 第一处还要保留 dev 的 `backgroundWorkOutstanding`、`isFaded` 两个 ActivityIndicator 属性），不写上游的字面 `chat-content-width`。然后只改 fork 自己的 `src/shared/chatTypography.ts`：
  - `standard.column` 改为 `'chat-content-width'`（默认值 = 上游当前行为，符合 #3「默认等于上游」的原则）；`full` 保留 `max-w-none`；
  - **去掉 `wide`、`wider` 两档**（它们在大屏上比 80% 还窄，没意义）。已存 `wide`/`wider` 的用户由现有的 `normalizeChatWidthLevel` 回落到默认档。
  - `standard.bubble` 保持 `xl:max-w-xl`；`full.bubble` 保持。
  - 需要同步清理所有引用 wide/wider 的地方（review 已 grep 核实，列全了）：`src/shared/chatTypography.ts`（`CHAT_WIDTH_LEVELS`、档位表）、设置页 `AppearanceSettingsTab.tsx`、快捷设置 `QuickSettingsChatWidthRow.tsx`、i18n `src/modules/i18n/locales/{en,zh-CN}/settings.json`（只有这两种语言有 `chatWidth` 键）、`docs/fork-customizations{,.zh-CN}.md`。测试 0 处命中，`.oxlintrc.json` 只列了 `chatTypography.ts` 文件名，不用改。
  - **不要碰**：`useSettingsController.ts`、`Settings.tsx`、`ForkQuickSettings.tsx`、`useChatTypography.ts`（只转发，没有 wide/wider 引用）；`MessageComponent.tsx` 只用 `bubble`，不用改。
  - **说明文字要改**（上游 `.chat-content-width` 是无媒体查询的 `max-width:80%`，手机上也生效，原文案「窄屏没影响」已不成立）：`settings.json`（en、zh-CN）第 ~299 行 `chatWidth` 的 description，以及 `AppearanceSettingsTab.tsx` 第 ~215 行内联英文兜底。新文案：EN `How wide the message column runs. Standard follows the pane (80% of its width, on phones too); Full uses the whole width.`；ZH `消息列的宽度。标准跟随面板宽度（占 80%，手机上也一样）；全宽占满整个宽度。`
  - **注释要改**：`chatTypography.ts` 约 96–107 行的 bubble/column 注释（「约列宽 66%」「xl 以下列宽还没到上限」）在 80% 列宽下不成立，改档位表时一并更新。
- **不动**：`ChatComposer.tsx` 的「编辑已发送消息」提示条、`ScheduledMessageList.tsx`——两处在 dev 上本来就写死 54.25rem（不跟档位走，旧缺口），本次自动合并成上游的 `chat-content-width`，保持这样，不加 fork 代码。在 #3 条目里记一句「这两处不跟档位走」。

### B. Markdown 表格（fork 条目 #21，**退役**）

冲突文件：`src/modules/chat/transcript/Markdown.tsx`（2 个 hunk：`table` 包裹层 + `th`/`td`）。

- **额外**：`Markdown.tsx` 合并后第 ~281–283 行有 fork 写的 3 行 `w-max` 注释，在冲突块**外面**，会被自动合并保留；两块取上游后它已过期，**一并删掉**。
- 上游 #1825 用 `w-full table-auto` + 每列 `min-w-32` + `overflow-wrap:anywhere` 解决了同一个「列被压窄」问题，还加了对齐（`align`/`style`）和单元格 `<br>`（`remarkTableBreaks`）。
- **决定（选项 1）**：两个 hunk **全部取上游一侧**，包括丢掉 fork 的 `w-max`、`min-w-28`、`max-w-[22rem]`、`overscroll-x-contain`。其它自动合并的部分（`MarkdownTableCellProps` 类型、`remarkTableBreaks`）随上游。
- 文档：`docs/fork-customizations.md` 与 `.zh-CN.md` 的 #21 标题改为 `❌ retired (v1.37.10)`，保留条目，写明被上游 #1825 取代。`docs/pull-requests/PR03-markdown-table-horizontal-scroll.md` 的状态行不改（Won't submit 仍成立），可在其末尾追加一句已被上游修复。

### C. `server/modules/database/migrations.ts`

冲突：同一位置两边各加一行。**两行都留**，顺序为 fork 在前：

```ts
    addForkedFromSessionIdColumn(db);
    addSessionExternalRunningAtColumn(db);
    // Create after legacy session-table repairs so the foreign key names the canonical app id.
    db.exec(SESSION_PINS_TABLE_SCHEMA_SQL);
    ensureProjectsForSessionPaths(db);
```

理由：`addSessionExternalRunningAtColumn` 是 `ALTER TABLE ADD COLUMN`，不重建 `sessions`，与 `session_pins` 的外键（`REFERENCES sessions(session_id)`）无关；上游要求置顶表建在所有 sessions 重建之后，这个顺序满足。

### D. `server/modules/providers/services/sessions.service.ts`

冲突是文件开头两块。结果：

```ts
} from '@/shared/index.js';
import { AppError, createNormalizedMessage, sliceTailPage } from '@/shared/index.js';
import { UNTITLED_SESSION_NAME } from '@/shared/utils.js';   // fork 加的一行

/** …原样保留 dev 的 EXTERNAL_RUN_STALE_MS 注释… */
const EXTERNAL_RUN_STALE_MS = 10 * 60 * 1_000;
```

理由：上面那串 `import type` 的 7 个类型，上游 barrel `server/shared/index.ts` 都导出；barrel 不导出 `UNTITLED_SESSION_NAME`，不去改上游的 barrel，另起一行从 `utils.js` 导入（同目录别的文件也这么用，`.oxlintrc.json` 的 `backend-shared-utils` 对运行时导入没限制）。

### E. 侧栏：上游新测试缺 fork 的两个必填属性（review 发现的阻塞项，用户选方案 1）

- 上游新文件 `src/modules/sidebar/tests/sessionPins.test.tsx` 第 ~59 行的 `contentProps: ComponentProps<typeof SidebarContent>` 里没有 fork 加的必填属性 `favoritesFilterEnabled`、`onToggleFavoritesFilter`（`SidebarContent.tsx:105-106`）。`tsconfig` include 是 `src`，测试文件不排除，`npm run typecheck` 会报缺属性；vitest 不查类型，`test:client` 仍通过——所以必须靠 typecheck 发现。（推测，没跑 tsc；合并后第一次 typecheck 确认。）
- **决定**：**不改上游测试文件**。改 fork 自己的属性：`SidebarContent.tsx` 里这两个属性改成可选（`favoritesFilterEnabled?: boolean`、`onToggleFavoritesFilter?: () => void`），在函数参数解构处给默认值（`false` 和一个空函数），再传给 `SidebarHeader`（它仍要求必填，所以默认值要在 `SidebarContent` 补上）。`Sidebar.tsx` 照常传，不改。
- 文档：在 #2 条目里记一笔：这两个属性在 `SidebarContent` 里可选，原因是上游测试不带它们。

## 已核对、不需要决定的自动合并文件

- `useChatComposerState.ts`：上游把 `uploadAttachmentFiles` 搬到 `src/modules/chat/utils/uploadAttachmentFiles.ts` 并加 `requestId` 参数；合并后 2 个调用点都已带新参数。
- `provider-models.service.ts` + `server/shared/utils.ts` + `server/shared/types.ts`：上游改用 `isFallback` 判断；5 个 provider（claude/codex/cursor/opencode/antigravity）都走 `buildDefaultProviderCurrentActiveModel`，都会带 `isFallback: true`。
- `provider.routes.ts`：新增 `GET /sessions/pinned`、`PUT /sessions/:sessionId/pin`，排在所有 `/sessions/:sessionId` 之前，无重复注册。
- `index.html`：上游只改字体加载方式，没碰 fork 的 #6/#37。
- `package.json` / `package-lock.json`：只有版本号 1.37.9 → 1.37.10，**无依赖变化**，所以不需要 `npm install`（若真要装，先 `Get-NetTCPConnection -LocalPort 3001` 看有没有运行中的全局 CloudCLI 实例，只许增量 `npm install`，禁止 `npm ci`）。
- 侧栏 `Sidebar.tsx` / `SidebarContent.tsx`：无冲突，但「上游置顶区 + fork 收藏过滤（#2）/ 紧凑侧栏（#1）」要靠浏览器手测，放进手测清单。

## 验证

```
npm run typecheck
npm run lint
npx tsx --experimental-test-module-mocks --tsconfig server/tsconfig.json --test --test-skip-pattern="cursor: a cancelled run" "server/**/*.test.ts" "server/**/*.test.js"
npm run test:client
```

- 补充检查（review 建议）：
  1. `git -C <仓> grep -n "<<<<<<<\|>>>>>>>" -- src server` 无命中；`git -C <仓> grep -nE "'wider?'|chatWidth\.wider?" -- src` 无命中。
  2. 上游新增的 6 个测试**单独跑、单独判断**（不在 Windows 失败基线里）：`server/modules/providers/tests/session-pins.test.ts`、`server/modules/database/tests/session-pins.db.integration.test.ts`、`server/modules/assets/tests/upload.middleware.test.ts`（后端，`npx tsx --experimental-test-module-mocks --tsconfig server/tsconfig.json --test <file>`）；`src/modules/sidebar/tests/sessionPins.test.tsx`、`src/modules/chat/tests/markdownTable.test.tsx`、`src/modules/chat/tests/uploadAttachmentFiles.test.ts`（前端，`npx vitest run <file>`）。
  3. typecheck 必须通过（它是发现决定 E 那类问题的唯一手段）。
- Windows 上后端有一组稳定的既有失败（见 `.claude/CLAUDE.md`「npm test on Windows has a stable pre-existing failure set」），失败要对照基线，不在基线里的才是新问题。
- 手测清单（交给用户）：① 退役/改造项：聊天宽度（标准/全宽；**手机上标准档 = 80% 列宽**，会吃掉一截手机空间，#3 的间距设置想省的就是这块）、宽表格（多列长文字，桌面+手机）；侧栏收藏过滤开关仍可用（决定 E 改了它的属性）；② 与 fork 定制同子系统的上游新功能：侧栏置顶区 vs 收藏过滤/紧凑侧栏；③ 上游自带修复：附件上传失败提示、字体离线启动。

## 文档更新（同一任务内做，不留尾巴）

- `docs/fork-customizations.md` + `.zh-CN.md`：#2（两个属性在 `SidebarContent` 里可选的原因）、#3（宽度：档位改为 标准=上游 80% / 全宽；手机上标准也是 80%；两处不跟档位走的已知缺口；站点清单）、#21（退役）。
- 范围外建议（**用户尚未定，不要做**）：`docs/upstream-sync.md:93` 写「rerere 会 auto-stage」，与实际（本仓未开 `rerere.autoupdate`）不符。
- 先用 `git cat-file -e upstream/main:<path>` 核对文件归属（上游的还是 fork 新建的），不凭文件名猜。
- 同步后：看有没有别的条目被上游变得多余；有没有值得报上游的发现（用 `upstream-pr` skill，默认不提交）。

## STEM

- `2611271429-claudecodeui-review-plan` · 方案 review（只读，审本文件） · `sub-opus`（Agent 工具，reviewer，后台）。已完成并采纳。
- `2611271538-claudecodeui-review` · 落地前 code review（只读，`--rev bf677bdd..HEAD`）· `claude-k31p`（账号 138）× 2 轴（`--axis standards`、`--axis spec`）+ `trae-qw38f` 双轴合一；主会话复核。用户 2026-11-27 点名模型。
- `2611271501-claudecodeui-coding` · 单 1：切 `sync/v1.37.10`、合并、解冲突、决定 E、文档（写类，不 commit） · `sub-opus`（Agent 工具，**coder**，后台）。reviewer 没有 Edit/Write 且 SendMessage 不能改类型，所以另起；上下文靠 plan.md + review 结果文件交接。用户 2026-11-27 确认「开派」。
