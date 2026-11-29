# 收工：26112901-sync-v1.37.11
结论：可收工（无遗留）　起点：ed827376　日期：2026-11-29

## 大纲

1. 调查上游 v1.37.11（6 个提交、57 个文件），预览出 12 个冲突文件，归成 7 件事（只读）
2. 和用户逐条过：权限模式列用上游一份；zh-CN 全用上游的词；消息留白保留 fork 设置；4–7 机械合并；改「内容宽度」说明
3. 主会话在 `sync/v1.37.11` 上合并 → `ffec80e8`（含隐性重复 key `claudeStatus.backgroundTask` 的修复）
4. 验证：typecheck、lint；后端 29 失败 / 前端 13 失败，都和 dev 基线一致（后端 13 个文件在 dev worktree 上逐个对照）
5. code review（sub-opus 双轴合一，主会话收口）→ `d4361169`（P1/S2/S3）、`7de76ab2`（P2 分叉→派生）、`8adae049`（S1 强制 default 不复用无模式的挂起进程 + 测试）
6. 落地：本地 main/dev 快进，push origin main（`de4c768b`）和 dev（`8adae049`）；`sync/v1.37.10` 打 `archive/sync-v1.37.10` 后删除
7. 教训写进 `docs/upstream-sync.md` 第 5 步（翻译 JSON 查重复 key 要在解完之后）→ `5daa08af`
8. 有序列表两位数编号被挤出：浏览器实测复现（4 字号 × 2 间距），`pl-5` → `pl-[1.625em]` → `eba0df9d`；upstream-pr 分流为不提交 → `ec8a5aed`（PR10）

## 漏项 / 暂缓

- ✅ 看上游升了什么、列冲突、逐个过
- ✅ 7 件冲突按决定合完；「内容宽度」说明改了（en / zh-CN / 兜底文案 / 注释）
- ✅ review 5 条全部处理
- ✅ 落地 + push + 旧分支归档
- ✅ 有序列表编号修复（落地后单独一单，已实测）
- ⚠️ 浏览器冒烟测试：用户选择跳过，直接落地。清单在对话里，日常使用时留意权限模式记忆和中文用词

## 文档同步
### agent 文档
- ✅ `docs/fork-customizations.md` / `.zh-CN.md`：顶部 zh-CN 用词规则；#3（宽度、留白、活动标签外框、有序列表内边距）；#20（permission_mode 交给上游）；#29（v1.37.11 强制 default 更新）
- ✅ `docs/upstream-sync.md` / `.zh-CN.md`：第 5 步加「翻译 JSON 里的重复 key」
### 其他文档
- ✅ `docs/pull-requests/PR10-*.md`（中英）+ `README.md` 索引行

## 提交状态
- `dev` 比 `origin/dev` 多 3 个提交（`5daa08af` `eba0df9d` `ec8a5aed`）+ 本记录的提交，push 单独问
- `main` = `origin/main` = `de4c768b`
- 无 stash；worktree 只有主工作区（dev 基线的临时 worktree 已删）
- 分支：`sync/v1.37.11` 按流程保留；`archive/sync-v1.37.10` 是本地 tag，未推
- 不提交：`docs/agents/backlog.md`（用户自己的改动）、`docs/browser-use.md` 和其他 `.scratch/` 旧目录（不是本轮建的）

## 清理
- ✅ 已删：scratchpad 全部临时文件（含登录 token、截图、测试输出、reviewer 多写的 3 个检查文件）
- ✅ 已删：review 派遣目录 `~/.agents/dispatch/2611290805-claudecodeui-review`（sub 在本会话里跑，没有 CLI 会话要删）
- ✅ 已停：3011 / 5444 上的 dev server（两个残留进程按 PID 和启动时间核对后结束）；3001 是用户自己的实例，没动
- ✅ 后台任务、派出的 agent 都已结束；本轮没建 Cron
- 留：`.scratch/26112901-sync-v1.37.11/`（plan、本记录）

## 踩坑
- 翻译 JSON 查重复 key 时用了合并预览，带冲突标记的文件被跳过 → 已写进 `docs/upstream-sync.md` 第 5 步（用户选择记）
- Git Bash 的 `sed -i` 把 CRLF 文件改成 LF，`grep -c $'\r$'` 每行都算匹配 → 用户没选记，不写规则；本轮已用 node 改回 CRLF
- 更新 #20 时只加了新段、没删打架的旧段 → review 抓到并修了；一次性，不记
- Monitor 工具没先加载 schema 就调用 → 工具使用的一次性失误，不记

## 下一步
- push dev 上未推的提交（单独问）
- `WorkflowPanel.tsx` 的小有序列表（`pl-4` + 固定 `text-xs`）已查：两位数编号约伸出 2px，落在卡片 8px 内边距里，不会被切掉（按代码和 1.5em 实测宽度推算，没在浏览器实测）。用户决定不修，避免在零改动的上游文件里加一处差异
