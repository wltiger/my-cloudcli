# 收工：26120801-sync-v1.37.12
结论：有遗留（upstream-pr 筛选、Codex 交互实机验收，见「下一步」）　起点：d63cfb74　日期：2026-12-08

## 大纲

- **Codex 交互改动收尾**：把上一轮没提交的 Codex 会话交互提交成 `30bf744c`，dev 快进到它（用户“你来合”）
- **合并 upstream v1.37.12**：`baceb052`。5 个冲突按 plan 解；upstream 新测试 `sessionNameSpeech.test.tsx` 照 #31 改 Map 类型
- **草稿归属（upstream #1932 碰上 fork 的发送路径）**：`ea58be43`（拒发 / Codex 写锁 / 插话失败只回原会话，Compact 先查路由，onBusy 测试）、`4b209501`（弹窗期间路由切走收回 A 的附件和编辑锚点；排队测试补强；参数类型收窄）
- **fork #7 PWA 重开**：`f5512579`（跳回的会话失效就回 `/`）、`2c169cc5`（记录用完就清）
- **测试位置与适配**：`5f85a0d6`（askQuestionNotes 打桩 workspace 入口，upstream #1880 引起）、`bc521249`（onBusy 测试挪进 fork 自有文件）
- **文档**：`dad512bc`（fork-customizations #7 #22 #23 #31 #44 中英、upstream-sync 中英加“函数规则变了碰上 fork 调用方”）；`bc521249` 同步 #31 一句
- **两轮外派 review**：方案 review（STEM 2612081813）、code review 双轴（STEM 2612082134），codex-sol + agy-g4n，收口 = 主会话
- **未提交（按用户决定）**：`docs/agents/backlog.md` 加 3 条，跟另一份未提交的格式改动放一起

## 漏项 / 暂缓

- ✅ plan 第 1–12 条、两条新增决定、code review 定下的 6 件
- ✅ 验证：typecheck、lint 0 error；前端 = 基线 13（+1 负载偶发）；后端 16 个失败文件在 sync / dev 30bf744c / 9f615894 单独跑，sync 无 dev 没有的失败
- ✅ 新增 TODO / FIXME：无
- ⚠️ 浏览器手测：不做（用户决定：自动测试覆盖了这次改的地方，直接 push）
- ✅ 落地 dev / main、push：收尾时执行（用户批准），见「提交状态」
- ⚠️ upstream-pr 筛选：留到下次（用户决定；候选：upstream 自己代码里旧消息 Edit / Fork、未读插话回填、队列卡编辑的同类路由问题；`usePluginProjectActions` Windows 路径比较）
- ⚠️ 不采纳的 review 意见（理由见 code review summary.md）：Compact 先关面板、插话被拒转排队用默认值、“照发”清 A 草稿、测试风格类几条
- ⚠️ 上一轮 Codex 收工遗留的实机验收（终端接管、AUQ 重试、用量显示）仍未做；全量回归这次已补上（无回归）

## 文档同步

### agent 文档

- ✅ `docs/upstream-sync.md` / `.zh-CN.md`：已加教训
- ✅ `.claude/CLAUDE.md`「npm test on Windows」（`582019ff`）：后端稳定失败少记了 4 个文件（`agent-run-registration` 2、`plugin-git-failures` 2、`projects.db.integration` 1、`project-management.service` 1，2026-12-08 三个版本上都失败）；补“单文件三版本对比”的归因做法
- ✅ `.claude/CLAUDE.md`「test:client」（`582019ff`）：`composerSendCleanupScope` 那个失败的测试名已变，原因已查明（fork #31 v1.37.8 改了行为、测试没跟）；`authTokenRefreshRemount` 全量跑偶发失败
- ✅ `docs/agents/backlog.md`：3 条已写（未提交，用户决定）

### 其他文档

- ✅ `docs/fork-customizations.md` / `.zh-CN.md`：#7 #22 #23 #31 #44
- ✅ README、架构文档：fork 这次的改动不涉及

## 提交状态

- 收尾前：`sync/v1.37.12` 比 dev 多合并 + 9 个提交；dev 比 origin/dev 多 6 个未 push；main 落后 upstream/main 13 个
- 收尾时（用户批准）：main 快进到 upstream/main，dev 快进到 `sync/v1.37.12`，push origin main、dev
- 无 stash；临时 worktree（cc-wt-dev、cc-wt-base）已删，先拆了 node_modules junction
- 分支：`sync/v1.37.11` 已并入 dev，收尾时打 `archive/sync-v1.37.11` 后删；`feat/codex-models-and-titles` 已并入 dev（= 30bf744c），收尾时删

## 清理

- 删：`d:/tmp/dupkeys.mjs`（及本轮新建的 `d:/tmp`）、系统 temp 里的合并预览 / 比对中间文件和 `keep/`、`.local/sync-v1.37.12/`（测试日志，结论已记进 plan.md）
- 删：两个 STEM 的 6 个 CLI 会话（已汇总，不会续跑）
- 留：两个 STEM 目录（review 原文和 summary.md 是证据）；`.scratch/26120801-sync-v1.37.12/`
- 后台任务、派出 agent：全部已结束
- 没起 dev server、没占端口、没建 Cron

## 踩坑

- 第 ⑤ 条只读了 upstream 改的 `queueMessage`，没读 fork 调用方先回填了输入框，判断错 → 已写进 `docs/upstream-sync.md`（做了）
- 外派 prompt 写了相对路径 `work/`，两家在仓根找不到 → 已记 dispatch 教训箱（做了）
- 临时 worktree 用 junction 借 node_modules，删 worktree 前必须先拆 junction，否则可能顺着删掉主仓 node_modules（没验证会不会，所以别试）→ 不记（用户没选 L1）。拟写的原文留在这里备查：
  > A temporary worktree that borrows `node_modules` through a junction: remove the junction itself first (`cmd /c rmdir <worktree>\node_modules`), then `git worktree remove`. Whether the removal would follow the junction into this repo's `node_modules` is unverified — don't find out.
- 测试里 `renderHook` 首次渲染时就触发导航，`rerender` 还没拿到 → 不记（一次性）

## 下一步

1. upstream-pr 筛选：`/upstream-pr`（默认结论是写一份“不提交”记录）
2. Codex 交互实机验收（上一轮遗留：终端接管、AUQ 重试、用量显示）
3. 浏览器手测清单（对话里）这次没做；以后碰到相关问题可以照它查
