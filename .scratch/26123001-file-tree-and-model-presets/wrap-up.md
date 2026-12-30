# 收工：26123001-file-tree-and-model-presets
结论：可收工　起点：948f4bab　日期：2026-12-30

## 大纲
- 服务器按文件夹读取、搜索整个项目、找出聊天里的文件名指哪个文件：d2b6bc11
- 文件标签页、`@`、`Ctrl+K`、聊天里的文件链接都不再受 10,000 项限制，加「显示隐藏内容」开关：5467f32c
- 长文件夹只画屏幕附近的行：bd1f4e50
- 自定义模型的复制（`#后缀`）、排序、启用/禁用、默认 effort；常用组合：0b6ced39
- 两轮 review 的修复：9eec31a1、785bdd7f
- 测试：61a2a60d（补假接口）、3cd35e8e（改轻长文件夹测试）

## 漏项 / 暂缓
- 需求全部做完。
- ⚠️ `@` 和 `Ctrl+K` 没有「结果没显示全」的提示：不做，用户同意（继续输入就会缩小范围，只有超过 20 万个文件的项目才会真的搜不全）。
- review 里评估后不改的几条，见 review-summary.md。

## 文档同步
### agent 文档
- `docs/fork-customizations.md` 和中文版第 50～52 条：已写。
- `CONTEXT.md`：新增 Model preset。
- `docs/agents/backlog.md`：删掉做完的「自定义模型管理」，新增「教训」一节。
### 其他文档
- README 的 File Explorer 介绍仍然准确，不用改。

## 提交状态
- 分支 `feat/file-tree-and-model-presets`，未合并到 dev，未推送。
- 全量测试：后端和前端没有新的失败；剩下的是 dev 原有的，或高负载偶发、单独重跑通过。

## 清理
- 已删：测试日志、临时项目和脚本、空的 pending.md、2 个 codex-sol 会话、keepalive 定时。
- 留：`~/.agents/dispatch/2612301103-claudecodeui-review`。

## 踩坑
- 3 条项目教训进 backlog，2 条工具的坑进 dispatch-agent 教训箱。

## 下一步
- 用户用 `start-cloudcli-build.bat` 重启后在自己的实例上看，没问题就合并到 dev。
