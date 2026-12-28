# 收工：26122801-plugin-host-probe
结论：可收工　起点：fc0c3cd1　日期：2026-12-28

## 大纲
- terminal 插件打开几秒就断线：防杀保护让插件误以为主进程已死，启动插件时加一小段预加载代码解决（cdb6e066，用户确认正常）
- iPhone 终端字体和 Windows 不一致：CloudCLI 自带 Cascadia Mono 网页字体（683a1fae，用户确认正常）
- fork 文档：第 45 条补充、新增第 49 条（同上两个 commit），措辞修正（d47d18f3）

## 漏项 / 暂缓
- ✅ 单 1、单 2 都做完，没有漏项
- 不做的 review 建议：
  - 字体 3 秒没到就整页不再试：有意的取舍，免得已打开的终端错位；刷新页面会再试
  - 3 秒定时器成功后不清理：没有影响
  - `plugin-host-probe.service.ts` 改名、测试断言拆开、非 Windows 也跑：收益太小
- 不向插件官方仓库报：断线由我们自己的防杀保护引起，本仓已解决；字体问题官方已有 issue #22 和 PR #26
- d47d18f3 之后没有再跑全量：只改了 fork 文档里一个词

## 文档同步
### agent 文档
- ✅ docs/fork-customizations.md 和 .zh-CN.md 第 45、49 条
- ✅ docs/agents/backlog.md：「插件出错时只显示 RPC error」一条的两处代码行号已改正
### 其他文档
- 不需要：README 没有写插件启动方式和终端字体

## 提交状态
- 代码 3 个 commit，加本次收工提交，用户同意推送到 origin/dev；没有 stash、临时 worktree、临时分支

## 清理
- 已删：复现脚本、临时用户目录、试构建目录、临时 WebKit、字体下载目录；测试服务器已停，端口已释放；keepalive 已停
- 派出的 review 是无痕的，没有会话要删；STEM 目录留着
- 已删：本目录的 4 张截图、logs/、pending.md

## 踩坑
用户选择不记进 CLAUDE.md，只留在这里：
1. 测试服务器会启动 `~/.claude-code-ui` 里所有插件，和正在用的那份抢端口；插件扫描又不认目录联接 → 用临时用户目录放一份插件拷贝（项目 CLAUDE.md）
2. 模拟 2 倍屏时终端被放大裁切，差点当成 bug；iPhone 兼容性要用 WebKit 验 → 项目 CLAUDE.md
3. 全量测试时又有两个文件受负载影响失败 → 项目 CLAUDE.md 的已有清单
4. Git Bash 的 `sed -i` 会把 CRLF 文件改成 LF，这次踩了两回 → 全局 CLAUDE.md

## 下一步
- 无必须做的事
