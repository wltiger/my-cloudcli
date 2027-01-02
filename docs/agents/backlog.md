# CloudCLI 需求 / BUG 收集

只收集,不自动开工。开工时从这里取待办。

## 条目格式

- 队列按优先级排,上面先做。每条是一次迭代:相近的需求 / bug 合成一组
- 组:`- YYYY-MM-DD 【bug|需求|bug+需求】组名` · 日期取组内最早一条 · 移交(进 issue tracker)或做完即删除
- 子项:一句话摘要;子项做完就从组里删,整组空了删整条
- bug 子项补三行:`复现:`(怎么操作出来的)/ `现象:`(实际发生什么、报错信息)/ `期望:`(应该是什么样)
- 需求子项补一行:`期望:`(希望能干什么)
- 可补 `现状:`(已核查的事实,省得开工时重查);只记现象和期望,不写「怎么修」—— 方案开工时定

## 迭代队列

- 2026-10-09 【bug+需求】消息发送路径:看起来发了,其实没送达
  - 推进进程时热切换设置被 CLI 拒绝后,这个进程再也推不进去
    - 复现:会话有后台任务挂着进程;发一条改了可热切换设置(如 MCP 配置)的消息,CLI 拒绝这次切换(`adopt` 失败)
    - 现象:这条被拒(弹框);之后即使改回原设置再发,也一直被拒,直到后台任务结束。原因:认领时删掉了挂起句柄,切换失败后没人再登记(fork 原有,v1.37.8 同步 review 的 R-D)
    - 期望:切换失败后进程还能被后续兼容的消息推入;正确修法要先把改了一半的设置退回去
  - 被拒的那条发送,聊天里的气泡还留着
    - 复现:有后台任务时发送被服务端拒绝,在弹框里选「排队」「旁问」或「取消」
    - 现象:那条没送达的用户消息气泡一直留在聊天里,直到重新加载 transcript(选「仍然发送」不会重复)
    - 期望:没送达的气泡被拿掉。现状:store 没有删除接口,要穿 store → session 状态 → ChatInterface → composer 四个上游文件(v1.37.8 同步时暂缓)
  - 两个标签页几乎同时往同一会话发送时,可能把对方的拒绝当成自己的
    - 复现:同一会话开两个标签页,有后台任务时两边几乎同时发送,其中一条被服务端拒绝
    - 现象:拒绝只按会话 id 和本标签页最近一次发送对应;v1.37.8 后同会话的所有标签页都收到这次拒绝,另一个标签页可能弹框,选「仍然发送」会停掉后台任务
    - 期望:每个标签页只对自己那条发送的拒绝做出反应。现状:要给每次发送带一个编号,并让服务端在拒绝里带回来(v1.37.8 code review C-3,暂缓)
  - 后端下线 / 网络中断时前端仍能提交提示词,界面一直显示「工作中」
    - 复现:断开网络或把后端停掉,在前端聊天框里发送提示词
    - 现象:提示词照样能发出去,界面一直停在「工作中」;实际没有提交成功,用户看不出是失败了。已有「Reconnecting」提示(d4dd34da),但发送路径没拦
    - 期望:检测到网络中断 / 后端不可达时给出明确提示或状态指示,不要停在假的「工作中」;并说明重连后如何处理那条消息
    - 待补:WebSocket 断线时的表现(是否有重连、是否静默失败)尚未确认,开工时查
  - Antigravity「允许并重跑」被拦下时仍显示成功
    - 复现:Antigravity 会话里在权限提示上点「允许并重跑」,授权请求还没回来时切到另一个会话(路由已变、新会话还没加载完)
    - 现象:重跑被 upstream 的路由会话检查(#1932)拦下,但按钮这边仍拿到 `{ success: true }`;已加载完的另一个会话则会收到这条重跑的提示词
    - 期望:重跑只发往发起它的会话;没发出去时如实报告失败。现状:`handleAllowAndRerunAntigravity`(`useChatComposerState.ts`)授权后直接调 `handleSubmitRef.current`,没记发起时的会话;v1.37.12 同步方案 review(codex-sol、agy-g4n)发现,当时决定不修
  - 补两个测试断言
    - 期望:① 排队消息的附件只上传一次(现在只有「从弹窗排队」那条路径有覆盖,之后发送排队草稿、回合进行中排队两条路径没有);② 会话没有后台任务时,「中断并发送」与普通发送行为一致。两条来自 v1.37.5 计划;第 ② 条与定时消息的修复挨着,可一起做
- 2026-09-28 【bug+需求】上下文与压缩
  - 压缩后,对压缩之前的消息 Edit and resend 失败
    - 复现:发生一次上下文压缩后,对压缩之前的消息点 Edit and resend
    - 现象:Edit 按钮仍在,但 resume 点指向压缩前的消息,会硬失败(具体报错没实跑确认,开工时查)
    - 期望:压缩前的消息仍能被 Edit and resend(行为与压缩前一致)
  - 压缩后,聊天框里的上下文数量没刷新
    - 复现:发生一次上下文压缩后,看聊天框显示的上下文占用数量
    - 现象:数量还是压缩前的值。runtime 只从 assistant 消息的 usage 刷新数量,没处理压缩边界
    - 期望:压缩后上下文数量刷新为当前实际值
  - 声明窗口与 SDK 报告窗口不一致时,readout 该信谁
    - 复现:用自定义模型 "glm-5.3-flash[1m]"(声明 1048576 context)跑 Claude Code
    - 现象:Claude Code 报 running "glm-5.3-flash[1m]" with a 1000000-token context window, not the 1048576 tokens this model declares,CLAUDE_CODE_MAX_CONTEXT_TOKENS was not honored(CLI 太旧,或 CLI 认识该模型名、用自己的窗口);readout 仍显示声明值
    - 现状:v1.37.5 合并时定了 D1(fork-customizations #25):声明值优先于 SDK 报告值,所以 readout 显示声明值是有意的,不一致时只有一条警告。相关 issue #59
    - 期望:待定 —— 两者不一致时 readout 该信谁
  - CloudCLI 的 Claude Code 设置里能改 Claude 自己的设置项(如自动压缩窗口)
    - 期望:像 `modelSettings.autoCompactWindow` 这类 Claude Code 设置,能在 CloudCLI 的 Claude Code 设置里直接改,不用手改 Claude 的设置文件
    - 现状:SDK 0.3.334 起,1M 上下文模型的自动压缩默认值在灰度改到约 400K,要保留 1M 得在 `modelSettings` 里设 `autoCompactWindow`;用户已手动改过(2026-12-11,v1.37.13 同步时提出)
    - 待补:除了自动压缩窗口,还要放进来哪些设置项
- 2026-09-28 【bug】聊天显示
  - 聊天输入有序列表时起始编号不是 1
    - 复现:发消息时输入 "3. xxxxx"
    - 现象:历史消息显示为 "1. xxxx"。用户消息走 Markdown 渲染,自定义的 ol 渲染器丢了起始编号
    - 期望:编号按用户输入原样显示("3. xxxxx")
  - 滚动聊天记录视图抖动 / 跳动(手机上明显)
    - 复现:滚动历史记录,手机(触屏)上尤其明显
    - 现象:滚动时视图抖动,甚至反复停留跳动在同一个位置
    - 现状:upstream 6c8e8be7 已修一个相关的死循环(行在懒加载边缘反复重挂,Safari 每帧跳 116px);手机上未复测,复测仍抖才继续做
    - 期望:滚动平滑稳定,能正常翻查历史记录
- 2026-09-28 【需求】模型与 effort(先真机探测,再写测试和 UI)
  - 真机探测 effort 行为,再把确认值固化成测试
    - 期望:① 测出 SDK 不传 effort 时实际用的档位(决定 fork 里 opus → medium、sonnet → xhigh 是升还是降;官方目录那个 high 从没生效过,真正基准是 SDK 默认值);② 确认 Haiku 5.5 是否真支持 low/medium/high/xhigh/max 以及 ultracode(当前按完整档位配,依据来自仓库外,代码里无模型能力门控);③ 确认 opusplan(planning 用 Opus、执行用 Sonnet)收到单一 effort(现在下发 high)时怎么分给两个阶段,还是忽略;④ 把确认后的值写成目录档位的测试(现有 effort 解析测试全用自定义模型夹具,真实目录值没守住)
    - 顺序:先测,再写测试 —— ② 的结果可能删减 Haiku 的档位
  - 模型菜单里「Default」档位显示实际生效的档位
    - 期望:选 Default 时只显示字面量 "Default",看不出会解析成哪一档(如 opus 是 medium)。想看到 "Default (medium)";未声明默认值的模型依赖上面 ① 的结果
- 2026-09-28 【需求】侧栏 session 管理
  - 左侧 panel 增加手动「关注」视图
    - 期望:在现有 running tab(只列正在忙的 session)之外,能手动标记关注的 session,并有一个只列它们的视图;Conversations 太长且不想 archive 时用它
  - 过滤 / 自动树形折叠 /dispatch-agent 派出去的 agent session(对应 issue #58)
    - 期望:待讨论 —— 过滤掉,或自动树形折叠到父 session 下面。#58 里没有「树形折叠」这个想法
- 2026-09-28 【需求】插件与额度
  - 插件显示顺序可调整
    - 期望:用户能自定义插件的显示顺序
  - 额度展示:claude / codex / antigravity 的 5h / 周额度剩余
    - 期望:展示三者的 5h / 周额度剩余;具体形式待讨论
    - 现状:claude / codex 已有推荐的第三方插件(Claude Usage / Codex Usage),缺口是 antigravity。agy 的额度只在它的交互式 /usage 面板里,ADR 0013 规定不读它的 keyring token,目前没有批准的数据来源,开工先确认可行性
  - 插件出错时页面只显示 `RPC error <状态码>`,看不到插件返回的真实原因
    - 复现:插件后端返回非 2xx(如 Codex Usage 插件在 Windows 上启动 codex 失败时返回 502)
    - 现象:插件页面只显示 "RPC error 502";插件响应体里其实写了原因(`{"error":"Unable to start Codex CLI: spawn codex ENOENT"}`),被丢掉了
    - 期望:插件页面能看到插件返回的错误原因
    - 现状:丢弃发生在 `src/modules/plugins/PluginTabContent.tsx:134` 和 `src/modules/plugins/tool-renderers/PluginToolRenderer.tsx:96`(上游文件);2026-12-05 决定当时不改,先记在这里
  - 插件按路径归档 / 删除项目,在 Windows 上可能找不到项目
    - 复现:Windows 上插件调用 host 的 `archiveProject('D:\\code\\foo')` 或 `deleteProject('D:/code/foo')`,路径大小写或斜杠方向跟项目列表里的不同
    - 现象:返回 `No project at ...`。upstream #1880 新加的 `usePluginProjectActions.ts` 只去掉末尾斜杠后精确比较;fork #24 在 Windows 上把项目路径统一成小写
    - 期望:按 Windows 路径规则比较(不分大小写、`\` 和 `/` 等价),POSIX 保持区分大小写。现状:v1.37.12 同步方案 review 发现;当时还没有插件用这个接口,决定不修
- 2026-10-03 【需求】claude session 支持以指定的主线程 agent 启动(等价 claude --agent)
  - 期望:claude session 能选主线程 agent(每会话选、会话内可切换);选项来自项目 .claude/agents/ 与 ~/.claude/agents/ 的 agent 定义,默认标准 Claude Code
- 2026-10-20 【需求】Windows 打开资源管理器真正防重复窗口
  - 在 Windows 上复用/聚焦已有资源管理器窗口,而不是每次新开
    - 期望:反复触发"在资源管理器中打开"时不叠加窗口(聚焦已开着的对应窗口)
    - 现状:已调研 —— `explorer.exe` 每次调用必开新顶级窗口,无命令行参数可聚焦已有窗口;复用需 Win32 `EnumWindows`(类名 `CabinetWClass`)+ `SetForegroundWindow`,但窗口标题只显示文件夹叶子名,同名目录(不同盘/路径)无法可靠区分,可靠方案需 COM 读窗口当前目录,复杂度高。当前迭代先用服务端 1 秒冷却兜底,真正窗口复用另开工
- 2026-10-30 【需求】插件页面代理(feat/proxy-browser-core)
  - 插件相关功能不该在本仓库里改代码,分支上已提交的插件页面代理要单独处理
    - 期望:待补 —— 只说了「不应该在这里改代码加插件相关功能,先合并上游同步,以后单独处理」;这批代码最终怎么处理开工时定
    - 现状:分支 `feat/proxy-browser-core` 只在本地、没推送,比 dev 多 3 个 commit(5b5ec97b、1f459ff8、2cbc6808),不在 dev 上,不随 v1.37.6 同步进入 dev。内容:核心里新增 `/api/plugins/<name>/proxy/...` 插件页面代理(`server/modules/plugins/plugin-proxy.{module,routes,service}.ts` + 367 行测试),另改了 2 个上游文件(`server/index.ts`、`server/modules/plugins/index.ts` 各加 2 行),并在 fork-customizations 中英两份加了 #40。该分支改过的文件和上游 v1.37.6 改过的文件没有重叠
- 2026-11-11 【bug】AskUserQuestion 面板与问答卡片(既有问题,补充说明功能的方案 review 发现)
  - 最后一题按 Enter,不管 Submit 按钮是否变灰都会提交
    - 复现:提问面板停在最后一题,当前题和其他题都没选任何东西,在面板上按 Enter
    - 现象:Submit 按钮是灰的(点不了),但 Enter 照样提交,发出空答案。容器的 Enter 处理(`AskUserQuestionPanel.tsx:188-191`)不检查按钮的 disabled 条件(`:260`)
    - 期望:Enter 和 Submit 按钮的可提交条件一致
  - OpenCode 多选时,选项名里带 ", " 会被拆成几块显示
    - 复现:OpenCode 多选题,选中一个名字里带 ", " 的选项(如 `Large, wide`)和另一个选项
    - 现象:问答卡片把答案按 ", " 拆开,显示成多个 chip,拆出来的部分标成 (custom),展开后该选项也不打勾。原因:`opencode-sessions.provider.ts:195` 先 `join(', ')`,`QuestionAnswerContent.tsx:53-57` 再按 ", " 拆
    - 期望:选项名原样显示成一个 chip,并在展开时打勾
  - Other 输入框切全屏后,光标跑到已写文字的开头
    - 复现:提问面板里打开 Other,写几个字,点全屏按钮(或退出全屏),接着打字
    - 现象:焦点还在 Other 框,但光标在最前面,新打的字插到了开头。补充说明框已修成放末尾(fork #40),Other 框是上游原有行为,没动
    - 期望:切全屏前后光标位置不变(至少在末尾)
- 2026-11-27 【bug】dev 上一直失败的测试
  - composerSendCleanupScope 与 slashCommandArguments 两个测试文件在 dev 上共 13 个测试失败
    - 复现:在 dev 上跑 `npx vitest run src/modules/chat/tests/composerSendCleanupScope.test.ts src/modules/chat/tests/slashCommandArguments.test.ts`
    - 现象:13 个失败(composerSendCleanupScope 1 个:"the background-work dialog asks about the send" 得到 null;slashCommandArguments 12 个:fetch 调用数 3 ≠ 2)。v1.37.10 同步时在 `git archive dev` 快照上复验过,同样 13 个、报错一致,所以不是那次合并造成的。两个都是上游的测试文件;原因未查
    - 期望:这两个文件在 dev 上全过;若确认只是 Windows 环境问题,记进测试基线(`.claude/CLAUDE.md` 已先记了这 13 个)
    - 现状(2026-12-08,v1.37.12 同步方案 review,codex-sol):composerSendCleanupScope 那 1 个不是环境问题——测试(`:158-174`,现名 "a side question asked for the sending chat after a chat switch leaves the open chat alone")仍按"普通发送直接弹后台任务窗口"写,而 fork #31 从 v1.37.8 起改成"先发,服务器拒了才弹窗",测试没跟着改。应改成先模拟服务器拒发再验证。slashCommandArguments 的 12 个原因仍未查
  - `claude-turn-compatibility` 的 "changed tool rules are enforced on the next tool use" 一直失败
    - 复现:在 dev 上跑 `npx tsx --experimental-test-module-mocks --tsconfig server/tsconfig.json --test server/modules/providers/tests/claude-turn-compatibility.test.ts`
    - 现象:20 过 2 败(这个用例和它所在的套件)。断言期望 `allow: []`,实际是 `TodoRead`、`TodoWrite`、`TaskCreate`、`TaskGet`、`TaskUpdate`、`TaskList` —— fork #34 在 `mapCliOptionsToSDK` 里补进 `allowedTools` 的那六个。dev `e676efbf` 和 `sync/v1.37.13` 上一样(2026-12-11)。测试是 fork 自有的
    - 期望:这个文件在 dev 上全过。开工先确认是测试期望没跟上 #34,还是工具规则变化真的没生效
- 2026-12-21 【需求】Antigravity 的提问在 CloudCLI 里能回答
  - agy 的 `ask_question` 在 CloudCLI 里被自动跳过,改成可点选回答的卡片
    - 期望:agy 提问时 CloudCLI 显示和其他 provider 一样的提问面板;用户提交后,答案拼成一条普通消息发给 agy,作为下一轮
    - 现状:CloudCLI 用 headless `agy -p` 跑,`ask_question` 一调用就记成 `User Skipped`(`server/modules/providers/tests/fixtures/antigravity-tool-mapping.json` 里创建和完成在同一秒),界面上只看到已跳过的问答卡片。`use-auq` skill 已要求 agent 在答案被跳过时把问题写进正文并结束这一轮,所以卡片的答案可以作为下一条消息接上。2026-12-21 定为单独做
- 2026-12-28 【bug】自定义模型被公司限制隐藏后,会话改发到默认订阅
  - 停在被隐藏的自定义模型上的会话再发消息或旁问,请求没发往它自己的 Base URL
    - 复现:加一个自带 Base URL、名字像 Claude 模型的自定义模型(如 `claude-opus-4-6`),用它开会话;再在 Claude 设置里配 `availableModels` 把它排除,回到该会话发消息(只读代码得出,没实跑)
    - 现象:模型目录里查不到它,请求带着自定义模型名和默认凭据发往默认地址(一般是登录的订阅),替换的系统提示词和声明窗口也丢,界面没有提示
    - 期望:不悄悄发往默认地址
    - 现状:v1.37.15 的模型限制(#2026)引入,三个审查模型都评为「中」;现有 13 个自定义模型的名字都不会被隐藏,本机也没配限制,目前碰不到。说明在 `fork-customizations.md` 条目 25。CLI 收到被禁模型名后怎么处理未测
- 2027-01-02 【bug】项目里的链接能把文件写到项目外
  - 项目里有指向项目外的 junction 或符号链接时,经它保存会改到外面的文件
    - 复现:在项目里建一个指向外面文件夹的 junction `link`,用编辑器打开 `link/a.md`,改一下保存(也可以直接调 `PUT …/file`)
    - 现象:保存成功,项目外的 `a.md` 被改了;新建、改名、删除、上传走同一个判断(`resolvePathInsideProject` 只比路径文字,不看链接指向哪里;2027-01-02 实测过保存,其他几个是读代码得出)
    - 期望:写入只限项目内,链接指向外面时拒绝。要先想好 pnpm 的 `node_modules`、本来就用链接拼起来的工作区怎么办
- 2027-01-02 【bug】连接刚断的一瞬间回答提问,答案会丢
  - 连接已经断了、按钮还没变灰时点 Submit 或 Skip,答案发不出去,面板也关了
    - 复现:回答提问时让网络断掉(手机锁屏再打开最像),在「正在重连」出现之前点 Submit
    - 现象:面板关掉、草稿清空,agent 收不到答案,重连后同一组提问再出现一次,要重答。原因:`handlePermissionDecision` 发完就移除请求,不等服务端;socket 已断时 `sendMessage` 只打警告,看着还连着其实已断时照样算发出去(2027-01-02 review,读代码得出)
    - 期望:服务端确认收到之前,面板和填的内容都留着
    - 现状:明确断线时按钮已变灰并写明「正在重连」(fork 第 54 条)。服务端收到答案后会发 `permission_resolved`,可以拿它当确认;Claude、Codex、OpenCode 都发

## 教训

只计数，不随「开工」走。【全局】的等用户说「整理全局规则」时逐条定：写进全局、合并或丢掉，定完删条目。

- 【项目】写 src/ 下的代码前，先读 `.agents/skills/frontend-module-standards/SKILL.md` · 1 次（2026-12-30）
  现象：文件树和常用组合的前端代码写完才发现有这份规范（CLAUDE.md 只提了后端那份），review 指出一批新 state 缺注释。
  拟写：- Before writing code under `src/`, read `.agents/skills/frontend-module-standards/SKILL.md` (the frontend twin of the backend rules): every new state needs a comment that says why it exists, every exported component names its consumers.
- 【项目】起开发服务器做浏览器测试时，带上假的 `ANTHROPIC_API_KEY` 和指向空地址的 `ANTHROPIC_BASE_URL` · 1 次（2026-12-30）
  现象：测试脚本在 `@` 结果回来前按了 Enter，把「看」真的发给了 Claude（那次碰巧没有凭据，费用 $0）。
  拟写：- Start a dev server for browser tests with `ANTHROPIC_API_KEY=fake-key ANTHROPIC_BASE_URL=http://127.0.0.1:9`: a stray Enter then reaches no model, and Claude still shows as signed in.
- 【项目】前端测试断言元素不存在时，用 `assert.ok(!screen.queryByText(…))` · 1 次（2026-12-30）
  现象：`assert.equal(screen.queryByText('src'), null)` 放在 `waitFor` 里，失败时 node:assert 把整棵 DOM 打印出来，worker 内存耗尽，只报 `Channel closed`，看不出是哪条断言。
  拟写：- In vitest files never hand a DOM node to `assert.equal`: on failure node:assert prints the whole DOM, which inside `waitFor` ends as an out-of-memory `Channel closed`. Use `assert.ok(!screen.queryByText(…))`.
- 【项目】前端测试里不要清空模块缓存再重新导入大组件，改成替换掉它用的 hook · 1 次（2027-01-02）
  现象：`revealInFileManager.test.tsx` 每条用例都 `vi.resetModules()` 再 `await import('FileTree')`，单独跑通过，跑全量时超过 5 秒超时；改成 `vi.mock` 掉 `useFileManager` 后只要 0.3 秒。
  拟写：- In vitest files do not call `vi.resetModules()` and import a large component again in each case: alone it passes, in a full run it goes past the 5 s limit. Mock the hook that holds the module state instead; where a fresh module is the point of the case, give it its own timeout.
