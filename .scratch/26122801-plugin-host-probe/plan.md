# 26122801-plugin-host-probe

路线：XS · 当前阶段：已完成（2026-12-28 收工） · 运行模式：A

## 需求摘要
无

## 文档
调研：无（结论写在「方案」）· spec：无 · acceptance：无 · 其他：无

## 方案
**现象**：terminal 插件打开能用几秒，然后断开，一直提示重连失败。

**原因**（已复现）：
- 插件 `dist/server.js` 每 5 秒用 `process.kill(宿主 pid, 0)` 看宿主还在不在，任何报错都当作宿主已死，随后自己退出。
- fork 第 45 条的防杀保护（`cloudcli-guard.ps1`）对宿主拒绝 `PROCESS_TERMINATE`。Windows 上 Node 的 signal 0 探测也要申请这个权限，所以返回 `EPERM`。
- 对照：宿主无保护 → 12 秒正常；有保护 → 约 5 秒退出，stderr 为 `host process exited; shutting down`；有保护 + 把 EPERM 当作活着 → 12 秒正常。
- 其他已装插件（agent-usage、proxy-browser、session-copilot）没有这个检查。

**改法**：
- 新增 fork 自有文件 `server/modules/plugins/plugin-host-probe.ts`：导出启动插件时加的 Node 参数，`--import data:text/javascript,…`，内容是包一层 `process.kill`：signal 0 报 `EPERM` 时返回 true，其他情况原样抛出。只在 Windows 加，其他平台为空数组。用 data URL 是为了 dev（tsx）和编译后都不用找文件路径；走命令行参数而不是 `NODE_OPTIONS`，免得漏进用户终端的环境变量。
- 官方文件 `plugin-process.service.ts`：一行 import，spawn 参数里展开它。
- 更新 `docs/fork-customizations.md` 和中文版的第 45 条。

**怎么验**：新测试（真实 spawn 一个假插件，探测 pid 4 / 已退出的 pid）；再用真实 terminal 插件 + 加了保护的假宿主，走仓库的 `startPluginServer`，连接保持 12 秒以上。最后由用户重新构建并重启 CloudCLI，在页面上打开终端确认。

### 单 2：iPhone 上终端字体和 Windows 不一致
**现象**：iPhone 上字母间距忽大忽小，不是等宽字体。

**原因**：插件默认字体列表（插件 `src/prefs.ts` 的 `DEFAULT_FONT_FAMILY`）里，`Cascadia Mono`、`Consolas` 等 iPhone 都没有，先匹配到不等宽的 `PingFang SC`，排在它后面的 `Menlo` 没轮到。和插件上游 issue #22 同一个原因，修复 PR #26 还没合并，而且合并后 iPhone 是 SF Mono，仍和 Windows 不同。

**改法**（插件不动）：
- 新增 fork 自有文件 `src/modules/plugins/terminalFont.ts` 和 `src/modules/plugins/fonts/`（微软官方 v2407.24 的 `CascadiaMono.woff2`，210 KB，OFL 许可，附许可证）：用 `FontFace` 注册名为 `Cascadia Mono` 的网页字体，它就是插件列表的第一项。只在打开 terminal 插件时加载；加载失败或超过 3 秒就照旧打开。
- 官方文件 `PluginTabContent.tsx`：一行 import，挂载插件前等字体就绪（xterm 只在创建时量字宽，字体晚到会错位）。
- fork 文档新增一条（中英两份）。

**怎么验**：前端单测（只对 terminal 加载、失败和超时都不挡住打开、只加载一次）；用测试库起 dev server，在手机尺寸和桌面尺寸各打开一次终端，用浏览器调试接口确认用的是网页字体、字宽一致，并截图对比。最后由用户在 iPhone 上确认。

## 单子
1. 插件误判宿主已死 · 做：见「方案」的改法 · 验：`npx tsx --tsconfig server/tsconfig.json --test server/modules/plugins/tests/plugin-host-probe.test.ts` + 该模块其他测试 + 真实插件连 12 秒 + typecheck + lint · E2E：无 · 依赖：无 · 状态：✅ cdb6e066
2. iPhone 终端字体和 Windows 一致 · 做：见「方案」的单 2 · 验：`npx vitest run src/modules/plugins/tests/terminalFont.test.ts` + 该模块其他测试 + 浏览器实测 + typecheck + lint · E2E：无 · 依赖：无 · 状态：✅ 683a1fae

## 执行计划
单 1 → 主会话 · 无档位（推荐：XS，原因已查清，外派更费）· 本会话 · 无参数 · 红线 server/modules/plugins/、docs/fork-customizations*.md
单 2 → 主会话 · 无档位（推荐：XS，原因已查清）· 本会话 · 无参数 · 红线 src/modules/plugins/、docs/fork-customizations*.md
review → 先锋 claude-qwen4 → 我自己双轴都审（Standards / Spec）
keepalive → 每 50 分钟 · 等你 · 提醒 pending.md
分支：dev · 固定点：fc0c3cd17eb76d71c9ca5601110c3c58df523eaf · 全量：683a1fae（之后只改了 fork 文档一个词）

## STEM
2612281029-claudecodeui-review-plugin-probe · 代码 review 先锋（两轴）· claude-qwen4
2612281046-claudecodeui-review-terminal-font · 单 2 代码 review 先锋（两轴）· claude-qwen4

## 待清理
无

落盘检查：✓ 2026-12-28 10:38

## 验收记录
- 单 1：用户重启后在页面上确认「没问题了」（2026-12-28）。
- 真实 terminal 插件 + 按 guard 同样改了 DACL 的宿主 + 仓库的 `startPluginServer`：17 秒不断线；另一次 8 秒，敲命令有回应，`NODE_OPTIONS` 没有漏进终端。改之前同样条件约 5 秒退出。
- 全量：后端 1889 个 / 19 失败，前端 1790 个 / 13 失败，逐个对过，全在 CLAUDE.md 的已知基线里。
- review：先锋 qwen4 两轴 + 主会话两轴，没有要改的。先锋说 `process.argv[1]` 会变，实测没变。
- 单 2：Chromium 里模拟缺字体的手机，字宽 i/W 从 3.7/14.2 变成 8.2/8.2，和桌面一致；WebKit 27.2（Safari 同款内核）同样生效，粗体正常。iPhone 真机待用户确认。
- 单 2 全量：前端没有新增失败；后端多出的失败单独重跑都通过（负载造成，这次没改后端）。
- 单 2 review：先锋 qwen4 两轴。采纳 1 条（文档「两行」→「三行」，d47d18f3）；许可证一条不成立（字体文件内自带许可全文）；Safari 字重一条实测通过；「失败后本页不再重试」保留，是有意的取舍；3 秒定时器不清理无影响，不改。
