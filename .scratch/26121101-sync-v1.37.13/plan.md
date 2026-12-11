# 同步 upstream v1.37.13

- **路线**：XS（照 `docs/upstream-sync.md` 做，冲突已逐个定好）
- **当前阶段**：收尾完成（2026-12-11，结论"有遗留"：浏览器冒烟测试由用户在 dev 上做；见 wrap-up.md）
- **分支**：`sync/v1.37.13`，从 dev 切出；分支上可以随时 commit；落到 dev/main、push 每次单独问
- **提交权限**：是（用户 2026-12-11 "允许自己提交"）
- **固定点**：`e676efbf`（dev，含 backlog 提交）
- **阶段清理**：做（`.scratch/tmp-sync/` 已删，结论在本目录）

## 预览结果（dev @ 1df324a3 vs upstream/main @ 5223ff3b，2026-12-11）

- 合并基点 = v1.37.12 tag ✓（不用 record-only merge）
- upstream 9 个提交：Bedrock 模型列表（Claude/Codex，新依赖 `@aws-sdk/credential-provider-node`）、引用回复、Claude 首条 Edit 修复、AskUserQuestion 答案实时显示、MCP 包装结果显示、版本检查忽略预发布后缀、OpenCode MiniMax M4、日语翻译
- 冲突 8 个文件：`package.json`、`package-lock.json`×6、`codex-models.provider.ts`×2、`provider-models.service.test.ts`、`provider.routes.test.ts`、`ChatInterface.tsx`×2、`Markdown.tsx`、`MessageComponent.tsx`×3

## 已定的解法

1. `codex-models.provider.ts`：**整份用 upstream 的**（fork 差异 0 行）。fork #42 改成在 fork 自有的 `codex-live-models.ts` 里加子类 `CodexLiveProviderModels extends CodexProviderModels`，覆盖 `getSupportedModels()` / `refreshSupportedModels()`：结果带 `BEDROCK` 原样返回，否则 `resolveCodexModelCatalog(结果)`。`codex.provider.ts` 改 2 行（import + `new CodexLiveProviderModels()`）。补子类测试。Bedrock 路径照 upstream，不套"按系列只留最新"
2. `package.json`：合并提交里留 `^0.3.322` + 加 `@aws-sdk/credential-provider-node`；之后单独一个 commit 升 SDK 到 `^0.3.341`（npm latest；影响见 `research-sdk-0.3.341.md`）
3. `package-lock.json`：照 #34——取 upstream 整个 lock → `npm audit fix --package-lock-only` → 增量 `npm install`（不用 npm ci）
4. `MessageComponent.tsx`：import / props 两边合并；className 用 fork 的（无 `prose-sm`）+ `onQuoteClick`
5. `Markdown.tsx`：fork `useChatProseClassName` + upstream `onQuoteClick`
6. `ChatInterface.tsx`：import 都留，按 lint 排序
7. 两个测试文件：两边新增测试都留
8. upstream 3371f030（Claude 首条 Edit 修复）：保留；memory 和 PR06 改成"upstream v1.37.13 已修"
9. 文档：#42（新接法）、#34（0.3.341 + 行为变化），中英两份

## 派发计划

| 单 | 内容 | 执行者 | 状态 |
|---|---|---|---|
| 0 | dev 上提交 backlog.md | 主会话 | ✓ `e676efbf` |
| A | 切分支 → `git merge --no-commit upstream/main` → package.json → lock → npm install | 主会话（沙箱无网、不能写 .git） | ✓ 已 stage（lock 暂锁 SDK 0.3.322：audit fix 会顺手解析到 0.3.341，用 `npm install @anthropic-ai/claude-agent-sdk@0.3.322` 压回，留给单 2） |
| 1 | 其余 6 个冲突文件 + Codex 方案 B + 测试 + 自动合并检查 → merge commit | codex-sol · 不限 · 思考 max | ✓ `347dc1d9`（复核：typecheck ✓ lint exit 0；相关后端 159/159；前端 1305 过 + 13 已知；翻译 116 份 0 重复 key） |
| 2 | SDK `^0.3.341` → commit | 主会话 | ✓ `370609c3`（lock 只动 SDK + 8 个平台包；Claude 测试单独跑除 `claude-turn-compatibility` 2 个外全过，那 2 个在 dev `e676efbf` 上一样失败 = 既有问题） |
| 3 | 文档 #42/#34（中英）→ commit；memory 主会话改（已改；PR06 与首条 Edit 无关，不改） | codex-sol · 思考 max | ✓ `a299674b` |
| 4 | 全量验证 | 主会话 | ✓ 无新增失败（见下） |

## 全量验证（2026-12-11，HEAD `a299674b`）

- typecheck ✓，lint exit 0
- 后端（跳过 cursor 取消测试）：1769 个，31 失败 + 2 取消。归因：
  - CLAUDE.md 已列基线：agent-run-registration ×2、agent.routes ×1、projects.db.integration ×1、plugin-git-failures ×2、project-management.service ×1、chat-side-question "provider session id…" ×1、image-attachments ×2
  - 负载抖动（单独跑全过）：chat-edit-send ×4、chat-edit-send-interrupt ×1、chat-side-question ×2、provider-cli.service ×3、provider-runtime-side-question ×1、claude-held-process-interplay ×2、claude-side-question-hold ×2
  - 单独跑仍失败、在 dev `e676efbf` 上名单完全相同（既有，CLAUDE.md 没列）：file-tree.service ×2、git-branch-diff.service ×1、read-only-roots ×3、claude-turn-compatibility ×1（"changed tool rules are enforced on the next tool use"：期望 `allow: []`，实际带 #34 的 TodoRead/TodoWrite/Task* 六个）
- 前端：1666 个，14 失败 = 已知 13 + authTokenRefreshRemount（单独跑 5/5）
- fork-customizations 复查：没有条目被 upstream v1.37.13 做掉
- upstream-pr：本次没发现值得报给 upstream 的问题

## STEM

- `2612110953-claudecodeui-coding-sync-conflicts` · 单 1：解冲突 + Codex 方案 B + 自动合并检查 · codex-sol（思考 max）
- `2612111041-claudecodeui-coding-sync-docs` · 单 3：文档 #42/#34 · codex-sol（思考 max）

