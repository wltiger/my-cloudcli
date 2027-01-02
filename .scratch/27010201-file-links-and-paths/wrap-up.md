# 收工：27010201-file-links-and-paths
结论：可收工　起点：5f571e4e　日期：2027-01-02

## 大纲
- 服务端能读本机任何文件，网络路径在碰文件系统之前就拒绝，写入仍只限项目内；找文件的接口认绝对路径、`~` 和文件夹：616d7471
- 聊天里 Codex、agy 的链接和本地图片能打开，灰底路径能点：bda807d1
- 路径的右键和长按菜单、在资源管理器中显示、复制相对路径按系统的斜杠：ab9cd40c
- 文档预览里的相对链接、图片、`#标题`：093e160a
- 提问一次只显示一组，断线时不能提交：ba614777
- 测试改轻：6e24f6bc
- 两轮 review 的修复：6bab2ed7、38915663

## 漏项 / 暂缓
- 需求全部做完。
- ⚠️ iPhone 的长按只用浏览器模拟过：不做，等用户用真机看。
- ⚠️ macOS 和 Linux 上打开文件管理器只有自动测试：不做，用户用的是 Windows，Windows 已实测。
- 用户定了以后再做，已进 backlog：项目里的链接能把文件写到项目外；连接刚断的一瞬间回答提问，答案会丢。
- review 里评估后不改的几条，见 `review-summary.md`。

## 文档同步
### agent 文档
- `docs/fork-customizations.md` 和中文版：新增第 53、54 条，更新第 11、12、24、35、47、50 条。
- `.claude/CLAUDE.md`：已知失败清单去掉 `file-tree.service`（2）。
- `docs/agents/backlog.md`：新增 2 条待办、1 条教训。
- memory：新增聊天界面的浏览器检查办法。
### 其他文档
- `docs/architecture/` 是官方文件，写的是官方的行为，不改；fork 的差异都在 `docs/fork-customizations.md`。

## 提交状态
- 分支 `feat/file-tree-and-model-presets`，未合并到 dev，未推送。
- 全量测试（38915663）：后端失败 23 条，前端失败 14 条，都在已知清单里，或是高负载偶发、单独重跑通过。

## 清理
- 已删：`.local/e2e/`、系统临时目录里的脚本和日志、空的 `pending.md`、2 个 codex-sol 会话、keepalive 定时。
- 留：`~/.agents/dispatch/` 下 2701021125、2701021143、2701021235、2701021249 四个目录。

## 踩坑
- 1 条项目教训进本仓 backlog，1 条全局教训进 `~/.claude/docs/agents/backlog.md`。派 agent 遇到的坑教训箱里都已经有。

## 下一步
- 用户重新构建并重启后在自己的实例上看，iPhone 上试一下长按；没问题就合并到 dev。
- 官方也有同样的几个 bug（`D:/` 和 `file:///` 链接、本地图片、两组提问叠在一起），要不要上报用 `/upstream-pr` 判断。
