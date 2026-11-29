# 同步官方源码操作指南

把 `siteboon/claudecodeui`（`upstream`）拉取合并进本 fork（`wltiger/my-cloudcli`，`origin`）的具体步骤。跟 `docs/fork-customizations.md` 配套——那份文件记录"哪里不一样、为什么不一样"，这份文件记录"具体怎么操作"。反方向——把 bug 或者缺口反馈给 upstream——看 `upstream-pr` 这个 skill / `docs/upstream-pr.md`；这份文件只管往里拉。

远端/分支的完整配置（`main` 镜像 `upstream/main`，所有 fork 工作都在 `dev` 分支上）在 `docs/agents/issue-tracker.md` 里有完整记录，这里默认那套配置已经搭好。

## 开始之前

- `dev` 分支 `git status` 是干净的——手头有没提交的改动先 commit 或者 stash。
- 确认 `git config rerere.enabled` 是 `true`（不是的话跑 `git config rerere.enabled true`）——它会自动重放这个仓库之前已经解决过的冲突，同一批自定义文件反复冲突只会越来越省事，不会越来越麻烦。

## 0. 动手之前先查 merge base

```
git merge-base dev upstream/main
git describe --tags --exact-match <上面打印出来的那个 commit>   # 或：git tag --points-at <commit>
```

**merge base 必须是你已经同步过的那个 tag。** 如果它比 `docs/fork-customizations.md` 里记的上一个版本还旧，说明 fork 的历史**把 merge 信息丢了**：中间那些版本的**内容**确实在 `dev` 上（上一次同步搬进来了），但祖先关系从没记下来——通常是某次同步把解完冲突的树当成普通 commit 提交了，而不是 merge，于是 `upstream/main` 从来就不是它的祖先。这件事的每一个后果都很糟，而且**没有一个会报错**：

- 第 1 步的预演会把几个版本前就已经和解过的文件全报成冲突，清单**比真实工作量**大得多——这个仓库见过"报了 224 个冲突、实际只有 40 个"；
- 中间版本自己的那些 commit 会永远显示为"未合并"，`git log` 和 `git cherry` 对此**都在说谎**；
- 下一次同步会重做已经做过的工作，而且在这个过程中可能**悄悄回退掉某个定制**。

修法是在同步之前做一次 **record-only merge**。它不改写任何东西、不改动任何文件——只是把本该存在的祖先关系告诉 git：

```
git merge -s ours --no-commit <上次同步那个 tag 对应的 upstream commit>
git commit    # 提交信息："Record-only: mark upstream vX.Y.Z as merged"
git diff HEAD^ HEAD --stat    # 必须是空的——空 diff 就是"只记了祖先"的证据
```

在**工作分支**上做（`dev`，或者你马上要建的那个 scratch 分支），**不要**在 `main` 上做。做完再跑一遍第 1 步，确认冲突数降到真实数字，然后才去碰任何文件。如果预演本来就是对的，这一步就是个 no-op，成本一条命令。

**"merge commit 的树和第一个父提交不一样"就是做错了的指纹**——上一次是用普通 commit 提交的解冲突结果。`git show --stat <那个 merge>` 如果是真 merge 就只列文件；record-only merge 一个都不列。

## 1. 预演一遍合并（每次都要做，第一步）

```
git fetch upstream
git merge-tree --write-tree dev upstream/main
```

纯只读——不碰工作区、不碰 index、不碰 HEAD（会往 `.git` 里写几个没有引用的对象，无害，之后会被垃圾回收）。它会报出如果现在把 `upstream/main` 合进 `dev`，具体哪些文件会冲突——不用照着 diffstat 猜。退出码是 `1` 说明有真实冲突；输出里既列出每个冲突，也列出所有合并干净的文件。

**每次都做**，不管这次同步看起来多小——这一步几乎不花时间，而且下面第 2 步和第 5 步都要用它的结果。

## 2. 决定：直接在 `dev` 上做，还是先开个临时分支

看第 1 步给出的冲突清单。

- **小同步**——真实冲突大概 ≤2-3 个文件，而且没有一个涉及退休/改造某个 fork 定制项（只是照着定制项已有的冲突处理指引重新套一遍）→ 直接在 `dev` 上合（跳到第 3 步，下面提到"临时分支"的地方都换成 `dev`）。
- **大同步**——冲突文件更多，或者只要处理其中任意一个就要退休/改造某个定制项而不只是重新套用指引 → 先开一个临时分支（`git checkout -b sync/vX.Y.Z dev`），把 `upstream/main` 直接合进**这个分支**（不是本地 `main`——`main` 保持旧状态，等落地那一步再更新，见第 5 步），所有解决和验证都在这个分支上做，全部跑通、审核过之后再把 `dev` 快进到它。中途出问题就直接删掉这个分支，`dev` 完全没受影响。

这是个需要判断的事，不是死规则——拿不准的时候就开临时分支；多开一个分支的成本，比把 `dev` 卡在一个半解决的状态里低得多。

**临时分支上的 git 权限**：可以自由 commit，不用每次都问——反正是一次性的，而且在你明确"落地"之前不会碰 `dev`/`main`/任何远端。落地到 `dev`/`main`，以及任何 `git push`，还是要各自单独确认，跟平时一样。如果你对某次同步有别的明确要求，按你说的来，不用照这个默认走。

大同步可以考虑在动手解决任何冲突之前，先按子系统拆出几个并行的研究 agent（比如按互不相关的冲突文件簇分组）——每个都拿到第 1 步验证过的冲突清单，加上相关的 `fork-customizations.md` 词条，回来给出每个文件的处理建议。比一个 agent 从头到尾顺着查要省，而且每个子系统的上下文都更聚焦。

## 3. 更新干净镜像分支

如果在临时分支上做，跳过这步——`main` 保持不动，等第 5 步再更新。

```
git checkout main
git pull upstream main
```

`main` 应该能干净地 fast-forward——它上面从来不放本地提交。如果不能 fast-forward，说明有东西误提交到了 `main` 上，先处理这个问题（正常使用下不应该出现）。

## 4. 合并进工作分支

```
git checkout dev
git merge main
```

（如果在临时分支上，这一步在第 2 步已经做完了——直接合并的是 `upstream/main`。）

用真正的 merge，不要用 rebase——这个工作分支已经 push 到 `origin` 上了，每次同步都 rebase 意味着每次都要强推、重写共享历史，这里没有实际收益。用 merge 还能留下"每次官方更新具体是什么时候合进来的"这个诚实的记录。

## 5. 逐个文件解决冲突

第 1 步列出的每个冲突文件：

- 先查 `docs/fork-customizations.md`——这个文件是不是在里面某一条编号的自定义清单里？
  - **是** → 按下面顺序判断属于哪种情况：
    1. **原样重新套用。** 大部分条目都是"保留我的，在官方新代码外面重新套一遍条件判断/包装"——照做就行。
    2. **先重新评估，再决定。** 有几条明确标了这个（目前是第5、6条）——处理这几条之前先读一下链接的 ADR，或者重新过一遍当时的推理，不要无脑照搬上次的处理方式。
    3. **退休或者改造。** 如果 upstream 这次的改动看起来是从根本上解决了这个定制项当初要解决的同一个问题，不要因为词条上写着"保留我的"就默认继续保留——那句话是在这次 upstream 改动出现之前写的。要判断：upstream 这版是不是让这个定制项完全变得多余了（**退休**——删代码，词条标成已退休，词条本身不删）；还是只让一部分变得多余（**改造**——只留下还有独特价值的那部分，比如一个单独的入口，upstream 已经覆盖到的那部分就删掉）；还是 fork 自己的实现是**替换**而不是**合并**upstream 的数据/行为（如果是这样，原样保留就不是个中性的选择，是倒退——会把 upstream 新加的、fork 版本没有独立实现的东西悄悄丢掉）。这几种情况该怎么定，要问你，不要自己单方面决定——除非是特别显而易见的小事。
  - **否** → 这是一个目前没被记录在自定义清单里的意外冲突。先按自己的判断解决掉，然后想一下：这只是一次偶然的、无关紧要的碰撞（不用记），还是暴露了一个真实的、会长期存在的分歧（应该补进 `fork-customizations.md`）？如果是后者就补一条。
- `git rerere` 会把之前记录过的解决方案重放到文件里，但只写进工作区，**不会暂存**（本仓只开了 `rerere.enabled`，没开 `rerere.autoupdate`），所以 `git diff --staged` 看不到。看合并输出里的 `Resolved '<文件>' using previous resolution`，用 `git rerere diff` 或 `git diff` 逐个检查被重放的文件，确认没问题再自己 `git add`——尤其是官方这次改动幅度比上次大很多的时候。

**两边都改过、但 git 判定"没冲突"的文件也要查**（第 1 步输出里除 `CONFLICT` 之外的部分）——合并干净只代表两边改的行没有物理重叠，不代表结果在逻辑上是对的。特别留意两种已知的翻车方式：

- **重复注册。** 两边在同一个"概念槽位"上都加了东西（一个路由、一个事件监听、一个导出），但插入的物理位置不一样，git 就看不出重叠。框架跑起来的时候只会用其中一个（比如 Express 匹配两个路径相同的路由里的第一个）——不报错，就是悄悄地行为不对。路由表、注册表这类"按名字/路径查 handler 的列表"文件风险最高。
- **改名只改到了一边。** upstream 把一个共用的符号（常量、类型）改了名字；git 会把这个改名应用到 upstream diff 涉及的每一行，但 fork 自己加的、引用旧名字的那一行——如果不在任何冲突区块里——不会被动到，就悄悄地过期了。如果旧名字彻底不存在了，`npm run typecheck` 能抓出来；如果改成了另一个碰巧也能编译通过的名字（比如一个仍然合法但语义错了的字符串字面量），typecheck 抓不出来。
- **翻译 JSON 里的重复 key。** 翻译文件和路由表是同一种形状：两边在不同位置加了同一个 key，git 没有冲突地把两份都合进来，`JSON.parse` 悄悄只认最后一份（v1.37.11：fork 早先的 zh-CN `claudeStatus.backgroundTask` 和 upstream 新加的那一块）。重复 key 要在第 5 步解完之后，对**工作区里解好的文件**查——不要在第 1 步的预览里查：预览里还带冲突标记的文件查不了，恰恰漏掉最可能藏着重复的那些文件。

## 6. 验证

```
npm install        # 万一依赖变了
npm run typecheck
npm run lint
npm test
```

然后把手动浏览器走查这一步交给你自己，不用我尝试全部走一遍——按风险从高到低分三层列清单：

1. **这次退休或者改造过的东西**——最可能出真回归的地方，因为这是新代码，不是照搬原有模式。
2. **upstream 新功能里跟某个定制项碰到同一个子系统的地方**——确认能正常共存（没有视觉/功能上的打架），哪怕这次完全没冲突。
3. **upstream 这个版本自己修的 bug**——优先级低一些，条件允许的话顺手看一眼。

（固定测试账号的用法见 `.claude/CLAUDE.md` 的"Local UI testing"那节，把这个交给你自己走查时用。）

## 7. 落地并推送

**直接在 `dev` 上做的同步：**
```
git commit          # 只有合并本身需要解决冲突才用提交
git push origin dev
```

**临时分支的同步**，验证通过、审核过之后：
```
git checkout main && git merge upstream/main   # fast-forward，第 3 步延后到这里做
git checkout dev && git merge sync/vX.Y.Z      # 因为 dev 一直没动过，通常是 fast-forward
git push origin main
git push origin dev
```
每次 push 还是要单独确认，跟平时一样。

**`dev` 不一定会 fast-forward，这没关系。** 如果临时分支开出来之后 `dev` 上又落了东西，`git merge sync/vX.Y.Z` 就会产生一个真正的 merge commit。两种结果都对——只是别在跑之前就断言会是哪一种（`git merge-base --is-ancestor dev sync/vX.Y.Z` 能告诉你，但前提是这条命令真的跑成功了；在 Git Bash 里一条失败的 `git rev-parse --short dev sync/v1.37.4` 会**悄悄**回答成另一个问题——见 `.claude/CLAUDE.md` 的 shell gotchas 那节）。

### 分支收拾：只留最近一条 `sync/`

**刚落地的那条 `sync/vX.Y.Z` 留着，更早的删掉。** 最近这条才有用——一周以后要回头看某个定制项当初是怎么解的，翻的就是它。更早的已经被 `dev` 完全覆盖，留着只是在 `git branch` 里添乱。

删更早的 `sync/` 分支之前先打个 tag 兜底（tag 很便宜而且是永久的，分支不是）：

```
git tag archive/sync-vX.Y.Z sync/vX.Y.Z
git branch -d sync/vX.Y.Z
```

删之前先确认它确实可以删——它身上不该有 `dev` 没有的东西。最快的判断：`git merge-base --is-ancestor sync/vX.Y.Z dev`，成功就说明已经完整合进 `dev`，可以删（这时别再看下面的 stat：`dev` 后来改过的行也会显示成**新增**，哪怕分支早已合入）。失败的话再比树：

```
git diff dev sync/vX.Y.Z --stat    # 应该全是删除行（dev 更多），没有新增
```

如果出现**新增**行，说明那分支上还有 `dev` 从没拿到的工作：停下来看一眼，别删。另外，对于"内容是被拷贝过去、而不是 merge 过去"的分支，`git branch -d` 还会警告 "not yet merged to HEAD"——那个警告说的是**祖先关系**，不是内容，真正的判据是上面那次树的比较。

`sync/v1.37.3` 就是这里的反面教材：它那 4 个 commit 是把 v1.37.3 的内容**拷贝**到 `dev` 上的普通 commit，从来不是 merge，所以 git 永远报"未合并"，尽管每一个文件其实早就在了。这种事怎么发生、祖先关系怎么补，见第 0 节。

## 同步完之后：回头看一遍 fork-customizations.md

有几条自定义之所以存在，就是因为当时官方**还没解决**那个问题（离线缓存、命名不统一等等）。每次同步完，把清单过一遍：官方是不是刚好上了什么功能，让某条自定义整个变得多余了？如果是，就把那条自定义的代码和清单条目一起删掉，不要背着一个已经没用的分歧继续走下去。如果某条的原因变了但自定义本身还需要保留，就把它的"为什么"/"同步时怎么办"文字更新一下，不要留着过时的说法。

然后想一下这次同步过程中发现的东西——一个 bug、一个设计缺口、一个经过验证的技术结论——值不值得反馈给 upstream。如果值得，用 `upstream-pr` 这个 skill（`docs/upstream-pr.md`），不要自己从头起草。
