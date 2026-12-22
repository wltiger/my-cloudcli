# 收工：26122201-sync-v1.37.14
结论：可收工　起点：7fd95261　日期：2026-12-22

## 大纲
- 同步 upstream v1.37.14（13 个 commit，15 个冲突文件）→ 5ecac00a（合并 + 冲突解决：流式 ref 取 upstream #2009、font-chat 去 prose-sm、键盘 hook 取 #2008 + fork 基线、sessions 列/迁移并集、keepAwake 关机；fork 测试改名与补桩）
- fork-customizations 中英记录 → bebf6b1e（#3 font-chat、#31 测试注、#35 流式 Map 交给 upstream、新 #48 iOS 键盘基线）
- review 修正 → 30c63170（外观页合成一个「聊天」分组；删重复注释；文档 4 处措辞）
- 决定 A → 6512d22a（切会话只取消 flush、不清缓冲；新测试 streamingBufferSurvivesSwitch；#35 记例外）
- 落地：main 快进到 10e5e4cd（v1.37.14），dev 快进到 6512d22a
- 跑题：调查「末尾文字重复、滚动后消失」（qwen4 只读，无代码改动；结论：dev 上两处原因 #2009/#2010 已修，观察）

## 漏项 / 暂缓
- ✅ plan 单 1、单 2；review 决定 A、B 与直接改
- ⚠️ extra：重复文字调查（用户要求；不改代码，用户选择不记 backlog）
- ⚠️ 暂缓：没做浏览器手动测试（用户选「直接合」）
- ⚠️ 暂缓：iOS 键盘基线移植到 #2008 后没在真机验（#48 已写明）
- 无新增 TODO / FIXME

## 文档同步
### agent 文档
- ✅ docs/fork-customizations.md / .zh-CN.md（#3 #31 #35 #48）
- ❌ .claude/CLAUDE.md Windows 测试基线：补 `file-tree.upload-limits`（upstream v1.37.14 新测试，after 钩子删临时 DB 时 EBUSY；3 个用例本身通过）、`image-attachments` 的 "reads image bytes into base64 blocks"（文件本次没改，dev 上就挂）；负载偶发补 `claude-side-question-hold`、`codex-cli`、`chat-edit-send-interrupt`
- ❌ docs/upstream-sync.md 第 5 步：补两个失败形态（见踩坑 1、2）
### 其他文档
- ✅ 无需改（README 不涉及）

## 提交状态
- 无未提交改动（.scratch 未跟踪的除外）
- 未 push：dev 17 个、main 13 个（领先 origin）
- stash：无；worktree：只有主目录
- 分支：保留 sync/v1.37.14；sync/v1.37.13 已并入 dev → 打 archive/sync-v1.37.13 标签后删

## 清理
- 删：d:/tmp/mt.txt、d:/tmp/v13714-backend.log、v13714-backend2.log、v13714-suspects.txt
- 删：.scratch/26122201-sync-v1.37.14/ 下的临时脚本 pick.py、dupkeys.py、docs_edit.py、docs_fix.py、docs_fix2.py
- Cron：keepalive（收尾后停）
- 派出的 CLI 会话：agy-g4h 两个会话（df5e9b5c / 0f0f3761），不会续跑 → 删；qwen4 三个无痕，无会话
- 留：plan.md、research-upstream-v1.37.14.md、本记录、两个 STEM 目录

## 踩坑
1. `git checkout --theirs <冲突文件>` 会整文件取 upstream，把 fork 在同一文件里没冲突的改动（permissionPromptReplay 里 fork 的 Codex 用例）一起丢掉 → 只取冲突块，或取一边后用 `git diff <另一边> -- <文件>` 核对。去处：docs/upstream-sync.md 第 5 步。
2. upstream 重构时机械照搬的一行（单缓冲时代的 `accumulatedStreamRef.current = ''` → `.clear()`）把 fork 特意的行为改回去了，fork 注释还留着、和代码相反 → 冲突块附近的 fork 注释要逐条对照合并后的代码。去处：docs/upstream-sync.md 第 5 步。
3. 测试基线新增项 → .claude/CLAUDE.md。

## 下一步
- ~~推送 main / dev~~ ✓ 已完成（见收尾执行记录）
- 用一段时间后看「末尾文字重复」还在不在；在的话记下模型、时机、两行时间戳再查
- ~~「切会话清缓冲」是否报 upstream~~ 用户决定不报：fork 只多 1 行差异，且有 fork 测试钉住自己的语义
- iPhone 主屏 App 上验一下键盘高度（#48）

## 收尾执行记录
- 补文档：CLAUDE.md Windows 基线（upload-limits hookFailed + image-attachments 单挂；负载偶发名单 +4）、upstream-sync.md 第 5 步两个失败形态 ✓
- 清理：临时脚本/日志已删；sync/v1.37.13 → archive/sync-v1.37.13 标签后删 ✓；agy 两个会话已删 ✓；keepalive 已停 ✓
- 不报 upstream：「切会话清缓冲」用户决定不报（理由：fork 只多 1 行差异，且 fork 已有测试钉住自己的语义）
- 推送：origin/main → 10e5e4cd、origin/dev → 6512d22a ✓
