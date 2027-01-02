# 27010201-file-links-and-paths

路线：S · 当前阶段：✅ 已完成（2027-01-02，见 wrap-up.md） · 运行模式：A

## 需求摘要

1. Codex、agy 给的文件链接点了要在 cloudcli 里打开，不能变成重新打开 cloudcli。
2. 聊天里的本地图片（`D:/…`、`file:///…`）要能显示。
3. 项目外的文件也能看，范围是本机任何文件；项目外照旧不能保存。
4. 文档预览里的相对链接，点了在编辑器里打开；相对图片能显示。
5. 界面显示和复制出来的路径，斜杠按 cloudcli 所在电脑的系统来；agent 的消息原文不动。
6. 聊天里的文件链接和行内代码路径都能点开；右键（手机长按）菜单里有「复制绝对路径」。
7. 聊天和文件树的右键菜单加「在资源管理器中显示」，只在本机访问时出现。
8. 同时来了两组提问时，一次只显示一组。

## 文档

调研：无（结论写在「方案」的「现状」里） · spec：无 · acceptance：`.scratch/27010201-file-links-and-paths/acceptance.md` · 方案审阅汇总：`~/.agents/dispatch/2701021143-claudecodeui-review-file-links-r1/summary.md` · 代码审阅汇总：`review-summary.md` · 其他：`.scratch/open-in-os-spec.md`（旧草稿，只取打开命令和 1 秒防连点；它的路径限制和「总是显示」已被本方案取代）

跳过脑暴：都是原因已查清的 bug，加两个照现有菜单做的小功能。

## 方案

### 现状（已核实）

- `src/modules/chat/transcript/Markdown.tsx` 没给 `ReactMarkdown` 传 `urlTransform`，默认过滤把 `D:` 和 `file:` 当成不安全协议，href 变空字符串。链接文字不像路径时，渲染成 `<a href="" target="_blank">`，点了就是重新打开当前页；文字像文件名时，会拿文件名去项目里找，可能找不到或找错。
- 真实会话里的格式：Codex `[x](D:/…/a.md)`；agy `[x](file:///d:/…/a.ts#L36-L44)`；Claude 多数是相对路径，也有前两种。图片同样有 `D:/…` 和 `file:///…`。
- `#L36` 现在不识别，会被当成文件名的一部分。
- `server/modules/file-tree/file-tree.service.ts` 的 `resolveReadablePath` 只放行临时目录、`~/.claude/projects`、`WORKSPACES_ROOT`（本机是 `D:\code`）和当前项目。
- 同文件的 `resolvePathInsideProject` 用区分大小写的 `startsWith`，而项目根被 fork #24 存成小写。实测：用原样大小写的绝对路径，项目在 `D:/code` 下时保存被拒；项目在 `C:/Users` 下时读和存都被拒。
- `src/modules/code-editor/markdown/MarkdownPreview.tsx` 的链接一律 `target="_blank"`，相对链接会新开一个 cloudcli。它没有自己的图片组件，相对图片按网页地址去取，显示不出来。
- 斜杠写死成 `/`：`fileTreeUtils.ts` 的 `toProjectRelativePath`；`useFileOpenResolver.ts` 的 `normalize`（编辑器顶部显示的就是它的结果）。
- `src/modules/chat/composer/PermissionRequestsBanner.tsx` 用 `map` 把所有待回答的提问全画出来。每张最高占半屏，两张在手机上放不下；后一张还会抢走键盘焦点。提问没有超时，排队不会丢。

### 总原则

- **路径只由服务端判断一次。** 点击、右键菜单、行内代码都先调 `…/resolve`，用它返回的同一个结果。前端只负责从文字里拆出「引用 + 行号」，不自己判断绝对还是相对。
- `…/resolve` 返回 `{ path, type }`，`path` 是服务端系统的原生写法（Windows 上就是 `\`），`type` 是 `file` 或 `directory`；没找到两项都是 `null`。
- **正在显示的提问不会被顶掉。** 排序只决定下一张是谁。

### 单 1：服务端读文件

- 读（读文本、取原始内容）只剩一条规则：`path.resolve(项目根, 传入路径)`，不再限制在哪个目录。相对路径 `../x` 也一样能读，所以聊天里的 `![](../shots/a.png)` 能显示。`resolveReadablePath` 原来的几段放行判断删掉，说明注释重写。
- 读之前先 `stat`：只收普通文件。文件夹沿用现有的错误；管道和设备（`/dev/zero`、`\\.\pipe\…`）拒绝，不然自动加载的图片会一直读不完。
- 网络路径拒绝，状态码 403，错误码 `NETWORK_PATH_NOT_ALLOWED`，四个入口一致：读文本、取原始内容、`…/resolve`、单 3 的打开接口。
  - 规则：开头连着两个分隔符（`/` 和 `\` 任意组合）就算，`\\?\…`、`\\.\…` 一并拒绝。传入的原文和 `path.resolve` 之后各判一次，都在第一次文件系统调用之前。
  - 例外：结果落在项目根之内不算，不然放在 `\\wsl$\…` 或 NAS 上的项目会整个打不开。
  - 判断函数放 `server/shared/utils.ts`（后端规则：两处以上共用的放这里）。
- `resolvePathInsideProject`（写、删、改名、上传用）改成用 `path.relative` 判断。Windows 上自然不分大小写，项目在盘根（`D:\`）时也对。macOS 和 Linux 的行为不变。
- `…/resolve` 的规则：
  - 先认写法，再去掉前缀。`D:/…`、`D:\…`、`~/…`，以及 macOS / Linux 上 `/` 开头的，都算绝对路径：只认准确路径，不存在就是没找到，不按文件名去找同名的。`~` 换成主目录。
  - Windows 上没有盘符的 `/src/foo.ts`，当作从项目根写起，也只认准确路径。
  - 相对路径先看准确路径（文件或文件夹，可以用 `../` 到项目外），再走现有的查找。现有测试里 `../elsewhere/bar.ts` 按名字找到的行为保留。
  - 绝对路径的查找不依赖项目文件夹还在不在。
- 要跟着改的现有测试：`file-tree.service.test.ts` 里读 `../secret.txt` 被拒的那条、两条符号链接测试里「读」的断言。所有「写、删被拒」的断言原样保留。

### 单 2：聊天里的链接、图片、行内代码

- 新建 fork 自己的 `src/shared/fileReference.ts`（加进 `.oxlintrc.json` 的共享文件清单），把 `Markdown.tsx` 里现有的四个小函数搬过来，不留两份。`markdownFileLinks.test.tsx` 和 `fileReferenceLinks.test.tsx` 现有用例全部保持通过。
- 链接和图片地址：先去掉行号，再解码一次。
  - 行号认 `:12`、`:12:3`、`#L36`、`#L36-L44`（跳到第一行）。编码过的 `%23L36`、`%3A12` 是文件名的一部分，不是行号。图片不去行号。
  - `/D:/x` 当作 `D:/x`；`file:///D:/x`、`file://localhost/…` 去掉前缀；`file://主机/x` 还原成 `//主机/x`，交给服务端拒绝。不用 `URL` 解析，它会丢掉文件名里的 `#`。
  - 行内代码和链接文字是原文，不解码。
- `Markdown.tsx` 的 `urlTransform` 放行三种：盘符路径（含编码过的 `D:%5C`）、`file:`、`文件名.扩展名:行号`。其它交回默认过滤。
- href 为空、链接文字也不像路径时，渲染成普通文字。
- `MarkdownImage.tsx` 用同一套解析。
- 行内代码什么时候可点。先去行号，再看整段：
  - 可点：盘符路径（只有它允许空格）；`~/`、`./`、`../` 开头的；带分隔符，且末段是常见扩展名或常见无扩展名文件（`Dockerfile`、`Makefile`、`.env`、`.gitignore` 等）；只有文件名，但扩展名在常见代码和文档清单里；以分隔符结尾、前面有名字的文件夹（`docs/agents/`）。
  - 不可点：含 `://` 或 `* ? < > | "`；除盘符路径外带空格的（命令）；末段扩展名不在清单里的（`upstream/v1.37.14`、`feat/foo`、`application/json`、`console.log`、`process.env`）；`Node.js`、`Vue.js`、`Next.js` 这几个产品名。
  - 已经在链接里的行内代码不单独可点，不然点一次会打开两次。提问面板里的路径也不可点，不然会和选选项冲突。
- 点击：`…/resolve` 返回文件就在编辑器里打开；返回项目内的文件夹就在文件树里展开；项目外的文件夹和没找到的，照旧由编辑器显示原因。
- 已知限制：`[x](D:/a b.md)` 有空格又没包尖括号，Markdown 本身不当它是链接。

### 单 3：路径菜单、资源管理器、斜杠

- 新建 fork 自己的菜单组件，挂在聊天的文件链接和可点的行内代码上。四项：打开 · 复制绝对路径 · 复制相对路径 · 在资源管理器中显示。
- 电脑右键打开；手机长按打开，做法照 `FileContextMenu.tsx` 的 500ms 计时，并关掉 iOS 自带的链接预览。长按后的那次点击要吞掉。
- 手机上，可点的路径长按出菜单，不能再选中那几个字；电脑上照旧能选。
- 已经选中一段文字时，右键归引用菜单，路径菜单不开。
- 菜单打开后顶部先显示「正在找…」，找到显示完整路径，没找到则复制和定位三项变灰。结果只认当前这个菜单的请求，迟到的丢掉。
- 服务端两个新接口，放在 fork 自己的 browse 路由和服务里，起进程和时钟都做成可替换的依赖：
  - 查询：返回 `{ available }`。
  - 在资源管理器中显示：非本机 403，网络路径 403，路径不存在 404。能打开的范围和读文件一样。从不运行文件。
- 打开命令由纯函数给出。Windows 是 `explorer` 加 `/select,"<路径>"`，要带 `windowsVerbatimArguments`，不然有空格或逗号时会开错；macOS 是 `open -R`；Linux 是 `xdg-open` 所在文件夹。文件夹在三个系统上都直接打开。`explorer` 的退出码不看。
- 防连点：按规范化后的路径记，起进程之前就记下；1 秒内再来返回 `opened: false`。
- 本机判断是纯函数，三条都要满足：对方 IP 是回环地址或这台电脑的 IP（先去掉 `::ffff:`）；没有转发头（`x-forwarded-for`、`forwarded`、`x-real-ip`、`cf-connecting-ip`）；`Host` 去掉端口和方括号后是 `localhost`、回环地址、这台电脑的 IP 或电脑名。
- 已知限制：开发模式经 Vite 代理时分不出别的设备。
- 文件树右键菜单加同一项「在资源管理器中显示」。
- 斜杠：从聊天打开的文件，路径已经是服务端给的原生写法，编辑器顶部不用再转。只有「复制相对路径」要转：文件路径里有 `\` 就输出 `\`。`toProjectRelativePath` 和 `normalize` 本身不改。

### 单 4：文档预览里的链接和图片

- 预览组件加两个参数：这份文档的绝对路径、打开文件的回调。绝对路径用读文件接口返回的 `path`（编辑器现在没接），不用 `file.path`，它可能是相对的。回调接到 `WorkspaceMain` 的打开入口，这样会沿用「有没保存的修改」确认框。
- 相对链接按文档所在文件夹算出绝对路径再打开，所以不会按名字去找同名文件。带行号时，打开后切到编辑视图，不然预览里没有行可跳。
- `#标题`：点击时在这份预览里找文字对得上的标题，滚过去。规则同 GitHub：转小写、去标点、空格变 `-`，重名的第二个加 `-1`。
- 本地图片走带登录的取文件接口。取图的 hook 从 `MarkdownImage.tsx` 挪到 `src/shared/hooks/`，参数是「项目 id + 已经解析好的路径」，两边共用，里面不再解码。
- PRD 编辑器没有文件位置：本地链接显示链接文字，本地图片显示说明文字，没有说明就显示路径。

### 单 5：提问排队

- 提问类面板（AskUserQuestion、MCP 表单）全部保持挂载，只显示一张，其余隐藏。这样切换时填了一半的内容、密码、MCP 表单都不会丢，不用另外做草稿。
- 显示哪张：状态放在 `ChatComposer`，按 `requestId` 记。记住的那张还在列表里就不换；不在了才选下一张。选的时候，会让 agent 停下来等的优先，`codex-async` 在后，同类按列表里的位置，不看收到时间。
- 没有有效问题的提问（`questions` 为空或不是数组）不参与排队，不挡后面的。
- 底下一行小字「还有 N 组提问，点这里看下一组」，放在面板外面，循环切换。N 是除当前这张以外的数量。
- 换到新的一张时，焦点给这张面板；手动切回时，焦点回到面板。隐藏的面板拿不到焦点。
- `ChatComposer` 和 `PermissionRequestsBanner` 用同一个「当前这张」：普通提问 → 用量按钮在面板底部；MCP 表单 → 面板下面单独一行；`codex-async` → 在输入框里，输入框可用。普通的权限确认卡片不受影响。
- 断线时，提问面板的提交和跳过变灰，写明「正在重连」。现在断线时点提交，答案发不出去，填的内容也清掉了。

### 不在这次做

- 项目里的快捷链接（junction、符号链接）指向项目外时，能经它保存到外面。这是老问题，实测确认，记进 `docs/agents/backlog.md`（随单 1 提交）。
- 映射成盘符的网络盘、指向共享的快捷链接，不当网络路径拦。要认出来就得先去访问它；而且得有人先在这台电脑上建好，一条消息做不到。

### 怎么验

- 单 1：项目外绝对路径和 `../` 可读；管道被拒；网络路径的每种写法在四个入口都是 403，且没有文件系统调用；项目在网络路径上时能读；大小写不同、盘根项目能存（大小写那条只在 Windows 跑）；项目外不能存；`…/resolve` 的绝对、`~`、`/src/…`、`../`、文件夹、同名文件不误认、项目文件夹已不在。
- 单 2：链接和图片的每种格式，含空格、中文、`%`、文件名里的 `#`；`javascript:` 仍被拦；空链接变普通文字；行内代码按上面两张清单各写一组正反例；链接里的行内代码只打开一次；提问面板里的不可点。
- 单 3：菜单的正在找、找到、没找到、非本机、迟到结果、已有选区；本机判断的每种地址、转发头、主机名；两个接口的每种状态；三个系统的命令；连点和并发。Windows 上用带空格、逗号、中文的真实文件实测选中了哪个。
- 单 4：相对、`../`、带行号、`#标题`（中文、重名）、网址；图片相对、盘符、网址；PRD 里有说明和没说明的图片；取消「未保存」确认框时不换文件。
- 单 5：两组、三组的切换和循环；填一半切走再切回，内容还在（含 MCP、密码）；正在填时来了新提问不被顶掉；别的页面先答了；重连后还是原来那张；空提问不挡路；三类提问两两组合时用量按钮恰好一个；断线时不能提交。
- 全部做完后，用测试库起服务，浏览器里走桌面和手机。手机用触摸模拟测长按，不只是缩窄窗口。Codex 和 agy 用真实会话里的链接格式。iPhone 的长按我测不了，要用户真机看一下。
- 同步更新 `docs/fork-customizations.md` 和中文版：改第 12、24、35、47、50 条，新增「聊天里的文件路径」和「提问排队」。

## 单子
1. 服务端读文件 · 做：方案「单 1」；改 fork 清单第 24、35、50 条；backlog 加一条「项目内链接能写到项目外」 · 验：方案「怎么验」单 1，`file-tree.service.test.ts`、`file-tree-browse.test.ts`、`file-tree.routes.test.ts` · E2E：无 · 依赖：无 · 状态：✅ 616d7471
2. 聊天里的链接、图片、行内代码 · 做：方案「单 2」；fork 清单新增「聊天里的文件路径」 · 验：方案「怎么验」单 2，`markdownFileLinks`、`fileReferenceLinks`、`markdownImage`、`markdownQuoteLinks`、`askQuestionLayout`、`fileOpenResolver`、`revealDirectoryWiring` · E2E：无 · 依赖：1 · 状态：✅ bda807d1
3. 路径菜单、资源管理器、斜杠 · 做：方案「单 3」；改 fork 清单第 12 条和单 2 新增的那条 · 验：方案「怎么验」单 3，新菜单和新接口的测试、`copyPathToast`；Windows 上实测选中的文件 · E2E：无 · 依赖：1、2 · 状态：✅ ab9cd40c
4. 文档预览里的链接和图片 · 做：方案「单 4」；补进单 2 新增的那条 · 验：方案「怎么验」单 4，`src/modules/code-editor/tests/` 全部、`markdownImage` · E2E：无 · 依赖：1、2 · 状态：✅ 093e160a
5. 提问排队 · 做：方案「单 5」；改 fork 清单第 47 条，新增「提问排队」 · 验：方案「怎么验」单 5，`questionPanelTokenUsage`、`askQuestionDraft`、`askQuestionLayout`、`askUserQuestionPanel`、`mcpElicitationPanel`、`permissionPromptReplay`、`permissionDenyReason`、`opencodePermissionPrompts` · E2E：无 · 依赖：无 · 状态：✅ ba614777

## 执行计划
单 1 → 主会话（推荐：路线 S、主模型是 Claude，默认自己做；前后文都在这里）· 红线 `server/modules/file-tree/`、`server/shared/utils.ts`、`server/shared/types.ts`、`docs/`
单 2 → 主会话 · 红线 `src/modules/chat/`、`src/shared/`、`src/modules/project-workspace/`、`.oxlintrc.json`、`docs/`
单 3 → 主会话 · 红线 `src/modules/chat/`、`src/modules/file-tree/`、`src/modules/code-editor/`、`src/modules/i18n/`、`src/shared/`、`server/modules/file-tree/`、`server/shared/types.ts`、`docs/`
单 4 → 主会话 · 红线 `src/modules/code-editor/`、`src/modules/prd-editor/`、`src/modules/project-workspace/`、`src/modules/chat/transcript/MarkdownImage.tsx`、`src/shared/`、`docs/`
单 5 → 主会话 · 红线 `src/modules/chat/`、`src/modules/i18n/`、`docs/`
全量（第 8 步）→ typecheck、lint、后端（跳过 cursor 取消那条，`--test-concurrency=6`）、前端（`--maxWorkers=6`）；和 CLAUDE.md 里的已知失败清单对比。再用测试库起服务，浏览器里走电脑和手机
review → 先锋 claude-qwen4（Standards / Spec 各一个）→ codex 系：standards codex-sol · spec codex-sol
keepalive → 每 50 分钟 · 等你 · 提醒 pending.md
分支：feat/file-tree-and-model-presets（单 1 要改的 `…/resolve` 只在这个分支上有）· 固定点：5f571e4e · 全量：38915663（失败的都在已知清单，或单独重跑通过）；浏览器检查 ✓ 电脑、手机、断线

## STEM
2701021125-claudecodeui-review-file-links · 方案审阅 · 先锋 v1/v2/v3-claude-qwen4 ✓ 已核实并改进方案（付费家已选 codex-sol --effort max、sub-fable；方案已改，派之前要新 prep 一个 STEM）
2701021143-claudecodeui-review-file-links-r1 · 方案审阅第一轮 · codex-sol（max）、sub-fable ✓ 已核实，summary.md 已写，方案已按收口重写
2701021235-claudecodeui-review · 代码审阅第一轮（5f571e4e..ba614777）· 先锋 claude-qwen4 standards ✓ / spec ✓（已核实；spec 那份因跑命令被拒标 ✗，报告是完整的）
2701021249-claudecodeui-review · 代码审阅第一轮付费家（5f571e4e..6e24f6bc）· codex-sol standards ✓ / spec ✓，已核实，summary.md 已写；用户定：都按建议；已改完 6bab2ed7（第 10 步），同会话续跑第二轮复查 ✓，新提的 4 条已改 38915663；第一轮原文在 work/round1-*.md

## 待清理
无

落盘检查：✓ 2027-01-02 12:20
