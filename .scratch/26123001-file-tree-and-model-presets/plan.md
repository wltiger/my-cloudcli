# 26123001-file-tree-and-model-presets

路线：S · 当前阶段：已完成（2026-12-30 收工） · 运行模式：B

## 需求摘要
无（S）。2026-12-30 和用户逐项定下的决定都写在「方案」里。

## 文档
调研：无（结论写在「方案」）· spec：无 · acceptance：无 · 其他：review-summary.md

## 方案

头脑风暴：跳过。做法已经和用户逐项定下，没有还要发散的方向。

### 文件树（单 1～3）
**现象**：项目超过 10,000 个文件和文件夹时，整棵树不显示（`file-tree.service.ts` 的 `MAXIMUM_FILE_TREE_ENTRIES`，返回 413 `FILE_TREE_TOO_LARGE`）。本机 6 个项目超限；单个文件夹最多 34,690 项。`@` 选文件、`Ctrl+K` 搜文件、点聊天里的文件名这 3 处用同一个接口，一起失效。

**决定**：
- 文件标签页改成点开哪个文件夹才读哪个，没有总数上限，也没有 10 层深度限制。
- 单个文件夹里有几万项时，先画一批，滚到底再接着画，全部都能滚动看到。
- 搜索搜整个项目，由服务器做；没搜完（到时间上限或结果上限）要在界面上说明。
- 3 个其他入口都改用服务器搜索。
- 隐藏规则不变（`node_modules`、`.git`、`.gitignore`；没有 `.gitignore` 时隐藏常见产物目录）。新增「显示隐藏内容」开关，默认关，打开后全部显示；搜索始终不搜隐藏内容。
- 旧的 `/projects/:id/files` 接口保留不动，减少和官方的差异。

**改法**：
- 服务器：fork 自有的新 service + routes 文件，两个只读接口：列一个文件夹、搜索整个项目。隐藏规则复用现有的过滤函数（从官方 service 导出，不复制）。路径必须在项目根目录里。搜索的文件清单按项目短时缓存；请求取消时停止遍历。
- 前端：`useFileTreeData` 改成按文件夹加载并拼成原来的 `FileTreeNode` 形状，下游组件少改；刷新只重读已展开的文件夹；从聊天里定位文件夹时逐级加载。

### 自定义模型（单 4）
- **复制**：表单带出全部内容。Claude 的副本 ID 自动填成 `<原 ID>#2`（已占用就递增），后缀可改。会话、收藏、查找、删除都用完整 ID；发给网关前去掉 `#` 及后面的内容，只对 Claude 自定义模型生效。发送点有两处：主聊天（`mapCliOptionsToSDK`）和旁问的只读 fork。逻辑放在 fork 自有的 `claude-custom-endpoint.ts`。其他 Agent 复制时要自己改 ID。
- **排序**：每行有置顶、上移、下移按钮；用现有的 `sort_order` 字段。
- **启用/禁用**：存进现有的 `app_config` 表，不加字段。禁用只是不出现在选择列表里；目录里仍保留并标记，正在用它的旧会话照常发消息，不能落到默认订阅。
- **默认 effort**：用现有的 `effort_default` 字段，只补界面。
- 不加数据库字段，不加迁移。

### 常用组合（单 5）
- 界面名「常用组合」，英文 Presets。不叫收藏，`CONTEXT.md` 把 Favorites 留给了项目筛选。
- 一条 = Agent + 模型 + effort。存进现有的用户偏好表，换设备也一样。
- New session 卡片上显示「Agent · 模型 · effort」，旁边有 ☆：点一下收藏当前这组，再点一下取消。
- 卡片下面列出全部常用组合，点一下三项一次切换好。「管理」里有置顶、上移、下移、删除。
- 选模型弹窗最上面也列出，点一下选好并关闭弹窗。
- 模型被删除、禁用，或 Agent 没登录：变灰、不能点，不自动删。

### 怎么验
每单跑相关单测 + typecheck + lint。最后用 `.local/test-auth.db` 起开发服务器，在桌面和手机尺寸各走一遍：用超过 10,000 项的临时项目和单文件夹几万项的临时目录验文件树；用本地假网关验带 `#后缀` 的模型实际发出去的 ID。

## 单子
1. 服务器按文件夹读取和搜索 · 做：两个新接口，见「方案」 · 验：新接口单测（超过 10,000 项、深层目录、越界路径、隐藏规则、取消、上限提示）+ file-tree 模块现有测试对比基线 · E2E：无 · 依赖：无 · 状态：✅ d2b6bc11
2. 文件标签页按需加载 · 做：加载、分批显示、搜索、显示隐藏内容开关、定位文件夹、刷新 · 验：前端单测 + 浏览器实测 · E2E：无 · 依赖：1 · 状态：✅ 5467f32c、bd1f4e50
3. 另外 3 个入口改用服务器搜索 · 做：`@`、`Ctrl+K`、点聊天里的文件名 · 验：前端单测 + 浏览器实测 · E2E：无 · 依赖：1 · 状态：✅ 5467f32c、bd1f4e50
4. 自定义模型的复制、排序、启用/禁用、默认 effort · 做：见「方案」 · 验：前后端单测 + 假网关确认发出的 ID · E2E：无 · 依赖：无 · 状态：✅ 0b6ced39
5. 常用组合 · 做：见「方案」 · 验：前端单测 + 浏览器实测（桌面和手机尺寸） · E2E：无 · 依赖：4 · 状态：✅ 0b6ced39

每单都同时更新 `docs/fork-customizations.md` 和中文版；单 4 做完后从 `docs/agents/backlog.md` 删掉「自定义模型管理」那一条。

## 执行计划
单 1～5 → 主会话 · 无档位（推荐：S，相关代码已读过，外派要重读一遍）· 本会话 · 无参数
单 1 红线 server/modules/file-tree/、server/shared/、docs/fork-customizations*.md
单 2 红线 src/modules/file-tree/、src/shared/、src/modules/i18n/、docs/fork-customizations*.md
单 3 红线 src/modules/chat/hooks/useFileMentions.tsx、src/modules/command-palette/、src/modules/project-workspace/hooks/、src/shared/、各自的 tests/、docs/fork-customizations*.md
单 4 红线 server/modules/providers/、server/modules/database/repositories/provider-models.ts、server/shared/、src/modules/chat/、src/shared/、src/modules/i18n/、docs/fork-customizations*.md、docs/agents/backlog.md
单 5 红线 src/modules/chat/、src/shared/、src/modules/i18n/、CONTEXT.md、docs/fork-customizations*.md
review → 先锋 claude-qwen4（两轴，③ 先扫后自动派）→ standards codex-sol · spec codex-sol，收口我自己
keepalive → 每 50 分钟 · 等你 · 提醒 pending.md
分支：feat/file-tree-and-model-presets（从 dev 建）· 固定点：948f4bab3cc296f5292c651240b8dac9af11dc80 · 全量：785bdd7f（之后只改轻了一个测试 3cd35e8e，已单独重跑）

## STEM
2612301103-claudecodeui-review · 代码 review（两轴）· 先锋 claude-qwen4，付费家 codex-sol

## 待清理
无

落盘检查：✓ 2026-12-30
