# Trilium Harmony

**Trilium 笔记** 是一个鸿蒙应用：在 ArkWeb 里跑 [Trilium](https://github.com/zadam/trilium) 0.108.1 的 standalone 网页构建，并把手机端的体验改成适合触摸的。**所有系统语言下都是这一个名字**——不是两种语言两个名字。文中单独出现的「Trilium」指的是上游那个项目，不是本应用。上游源码树随仓库 vendor 在 `web/`，**从不编辑**：我们的页面改动是 `web/apps/client/src/harmony/` 里自己的源码，`compatibility/` 里没有任何东西在构建时把它们打进上游。

## 手机上改了什么

- 手机树屏是一棵可展开的树，不再是一屏一层：从 `root`（或聚焦后的根——在树行长按一篇笔记、选「聚焦笔记」，那篇笔记就成了这棵树的根）开始，每层缩进 10 vp、行高 48 vp（`vp` 是手机的密度无关像素：这一层里 1 CSS px = 1 vp），缩进阶梯一直铺到第 19 级（共 20 档）——再深就放不下一个字符加省略号了；比这更深的行共用第 20 档，不再长第 21 档，也没有任何占位记号顶替更深的内容。点行打开笔记，点行首 44 vp 热区就地展开/收起。
- 级与级之间不画任何竖直的线：桌面端本来就不在层与层之间画引导线，这一屏也没有。选中的笔记就是桌面端那个内缩方块——从行的四边各缩进一点、带圆角、填底色的方块，文字用选中的颜色浮在它上面；按下是整个行铺上桌面端的 hover 底色（`--order-hover`）。选中行的标题粗细和别的行一样：说「你在这里」的是那个方块和更亮的文字。
- 书签回到了底栏：书签键在日历右边，点它不打开笔记，而是在底栏上方升起一块浮层；点一条书签打开那条笔记，点浮层外的空白处收起。书签真的为空时，浮层里写一行「没有书签」；书签这条笔记还没读进来时，这一行不画——浮层不会在还不知道的时候说「没有书签」。树屏上不再有书签卡：搜索框下面直接就是树。
- 底栏的同步入口就是上游自己画的那个图标（连上时 `bx-wifi`，断开时 `bx-wifi-off`，同步中换成转圈）；其余四个动作入口保持原来的图标；新的书签键用组件自带的 `bx bx-bookmark`。
- 系统返回键不折叠任何东西，而是一路往回走：在笔记上退回打开它的那篇、逐级退到树屏；在聚焦的树上退出聚焦、仍停在树屏（根换成主树）；在主树上它回答「到根了」，应用送到后台而不退出，树的展开状态一个字不动。菜单或对话框开着时，先关它们。
- 打印是笔记菜单里的一行，应用自己不再画任何预览：笔记直接交给系统打印面板，面板自带的「另存为 PDF」就是导出。准备面板期间笔记上方浮着一张小卡片；面板关掉后仍停在这篇笔记、原来的滚动位置，全程没有出现过打印文档。PDF 笔记由它自己的文件交给同一个面板，所以存出来的 PDF 保留原件里的文字层。面板拉不起来时，卡片用一句话说明，然后撤掉。
- PDF 笔记只读，在页面自带的 PDF 阅读器里打开：能翻页、缩放、搜正文。批注与编辑工具整套都不出现——查看器一启动就把批注编辑器关掉了，所以这一屏没有任何东西能把批注写进文件。
- 导入只认文件：手机上的导入对话框只画本机文件这一个来源，桌面那边列出的第三方来源在手机上一个都不画；文件本身在系统文件选择器里挑，页面拿到的只有它返回的那一份。
- 每个标签各自记住哪些行是展开的、滚到了哪里；被克隆到两个父级的笔记显示为两行（每个父下一行）；标了 `#subtreeHidden` 的笔记不显示子项。
- 同步正常时，快速搜索行右端只有一个 44 vp 字形；同步中或失败时，两屏各出现一条「图标 + 一行字」，点开是同一条面板（上次成功时间、重试）。
- 拍照/相册不再占工具栏：编辑器附件菜单的「相机」开系统相机、「图像」开系统相册；树屏上没有任何浮着的入口。
- 底栏 6 个键：同步状态、笔记地图、搜索、日历、书签，最右是汉堡全局菜单。
- 同步路径把一条响应拆成 4 MiB 的帧，大响应不再撞上旧的 8 MB 上限。模拟器上实测：12.4 MB、60 MB（JSON 与原文）以及 500 MB 的库（63 个响应）都无尺寸错误地送达，12.4 MB 那一档还在真实服务器上完成过一次同步。平台自身的响应上限是 100 MB，这一档没有实测。
- 在设置里换同步服务器同一会话生效，不再需要重启或清数据。
- 写了一半还没保存的字，切走也不会丢：应用进入后台时，先把编辑器里那段**还没写进笔记**的缓冲存成这篇笔记的一条草稿版本，所以从任务列表划掉应用也还在。它出现在这篇笔记的「查看历史版本」里，像别的版本一样同步；切走时界面上**什么都不会弹出来**。（只在那段字确实还没落库时才存——晚一秒应用自己就保存好了，那时没有东西需要留。）
- 同步准备用远端版本覆盖"本机改过、但还没推上去"的那一篇时，会先把**被覆盖的那一版**存成这篇笔记的一条版本，再让新的落地——输掉的那段字因此仍在历史里、每台设备上都找得到。**一个例外**：如果这一轮到达的变更恰好是"把这篇笔记设为加密"，那就**不存副本**——那一刻写下的副本会是**明文**，而加密动作只加密当时已经存在的版本，之后不会再有人给它补加密。
- 这台手机上，**超过 20 MiB** 的正文或附件不会整份拉下来：笔记里显示「在服务器上打开」的占位。这是应用自己的移动端上限；以前这台手机被当成桌面端、什么都整份拉，现在这个上限也生效了。
- **未同步深度可以查**：`GET /api/sync/pending` 回答"还有多少条本地改动没推上去"和"上一次真正推送成功是什么时候"。那个时间戳在第一次真的推成功之前是 `null`，所以"从没推送过"不会被读成"全都推上去了"。

## 需要什么

- **DevEco Studio 与 HarmonyOS SDK。** 构建自己会找到它：`compatibility/build/toolchain.mjs` 先读 `DEVECO_SDK_HOME`，再找 `PATH` 上的 `hvigorw`，最后用本机已知的安装路径——走到最后一条时它会在输出里说明用的是它。**这些都不用你自己设**：不导出任何变量，也不往搜索路径里加工具。`DEVECO_SDK_HOME`、`PATH`、`JAVA_HOME` 都由构建命令自己为 hvigor 组装。用的东西是 DevEco 自带的 Node 24.14.1、它的 JBR，以及 `<DevEco>/tools/hvigor/bin/hvigorw`。
- **`PATH` 上任意一个 Node 用来起命令。** 本机这个比 24 新，没关系：只有命令本身跑在它上面，构建的每一步都跑在 DevEco 的 Node 上。
- **pnpm 12.22.0**，也就是上游 `packageManager` 钉的那个版本（`compatibility/build/upstream.json` 拒绝别的版本：换一个 pnpm 会用不同的方式解 lockfile）。第一次构建装上游依赖用的就是它，所以它得能被按名字找到。
- **上游源码随仓库来；第一次构建要联网的只有装依赖那一步。** `web/` 是提交进来的，构建不会下载它——缺了那是检出不全，构建会直接这样说，不去取源。那棵树里没有 `node_modules` 时，它在那里跑一次 `pnpm install --frozen-lockfile`，这是整个构建里唯一联网的一步。依赖在位之后，构建什么都不装；`--skip-bundle` 连这次安装都不做。
- **`hdc`**（SDK 的 toolchains 里带来）用于设备侧的步骤，以及一台设备或模拟器，且上面的应用已经走过一次首启向导——见下面的「跑设备测试」。

- **公开源码快照里不含鸿蒙构建配置文件。** `build-profile.json5`、`entry/build-profile.json5`、`hvigorfile.ts`、`entry/hvigorfile.ts`、`hvigor/hvigor-config.json5`、`oh-package.json5`、`entry/oh-package.json5`、`entry/oh-package-lock.json5` 和 `entry/obfuscation-rules.txt` 写着本机的签名路径与加密口令，所以公开快照（`https://github.com/Leo50896/trilium_Harmony`）没有它们。从那份快照构建的人，把这几个文件换成自己 DevEco Studio 工程里的同样文件（签名用自己的证书配置）；带着这些文件的检出就按下面说的构建。

## 构建

```sh
node compatibility/build/build-hap.mjs
```

这就是整个构建：解析工具链、确认上游源码这棵树在、那棵树里没有上游依赖时装一次（`pnpm install --frozen-lockfile`）、打包、跑 hvigor，然后打印 HAP、`packed-files`、`packed-bytes` 与清单的 sha256（小写——两次重建要比的就是这个数，ADR 0006）。`--skip-bundle` 复用 `entry/src/main/resources/rawfile/standalone/` 里已有的包、只跑 hvigor：不看源码、不装依赖、不打包。鸿蒙这边改一行时用这一条。

standalone 包落在 `entry/src/main/resources/rawfile/standalone/`，由 `compatibility/dist-manifest.sha256` 钉住；拿盘上的文件与它比对：

```sh
node compatibility/build/verify-dist-manifest.mjs
```

`compatibility/build/upstream.json` 钉住上游版本与构建真正读的那 5 个文件，清单里记着它们的 sha256。没有补丁表：`web/` 那棵上游树从不编辑，这个构建加的东西是 `web/apps/client/src/harmony/` 里自己的源码。每种构建失败是什么意思，在 [`compatibility/README.md`](compatibility/README.md)。

## 构建发布包

上架用的包由第二条命令产出，就是这一条：`node compatibility/build/build-app.mjs`。它先刷新页面包，再跑 `hvigorw assembleApp -p product=release -p buildMode=release --no-daemon`（工具链环境由命令自己组装）。

它最后打印三行可以在长日志里直接抄走的结果：包本身、那次运行留在输出目录里的签名 HAP、包的小写 sha256。包是**这一次运行**写下的——输出目录里上一次留下的 `.app` 不会被当成本次的产物。产物是 `build/outputs/release/Trilium_Harmony_web-release-signed.app`，它包住的那份 HAP 在 `entry/build/release/outputs/default/entry-default-signed.hap`。

- **干净检出上要先跑一条命令。** `build-app.mjs` 不取上游源码、也不跑 `pnpm install`：那段账留在 `build-hap.mjs` 里。`web/` 下没有 `node_modules` 时，先跑一次 `node compatibility/build/build-hap.mjs`，之后才跑 `node compatibility/build/build-app.mjs`。不要把这两步抄进发布命令：两样都没有的检出会在打包那一步失败，并说明原因。
- **`.app` 不能侧载。** 它是上传格式，不是安装格式：`hdc install` 会拒绝它，报 `code:9568320`（no signature file）。手机上装的是 `entry/build/default/outputs/default/entry-default-signed.hap`——`node compatibility/build/build-hap.mjs` 构建出来的调试 HAP，与 `.app` **不是同一次构建**，两者之间也没有摘要能绑在一起（`qa/gaps.md` G77）。
- **本仓库为这次提交带的材料都在 `docs/store/`**：收费模式（`pricing.md`）、市场文案（`listing.md`）、截图清单与它点名的三张图（`screenshots.md`、`screenshots/`）、发布签名手册（`signing.md`）、AGPL 源码获取说明（`source-offer.md`）、隐私政策（`privacy-policy.html`），以及把它们排成顺序的提交清单（`submission-checklist.md`）。那份清单里还有四项只有你能勾掉——AGPL 源码地址、名称可用性已查、发布证书已就位、隐私政策发布到公开地址。这四项不是本仓库里的文件。

## 装到设备

```sh
hdc install -r entry/build/default/outputs/default/entry-default-signed.hap
```

这就是 `node compatibility/build/build-hap.mjs` 构建出来的调试 HAP——不是 `.app` 里面那份，也不是上传的那份文件，两者之间没有摘要能绑在一起（`qa/gaps.md` G77）；而 `.app` 本身永远装不到手机上。

`-r` 是就地替换。**不要**用 `hdc uninstall` 求一个干净起点：卸载会连应用自己的数据一起删掉——向导状态和笔记都在里面——之后在设备上量到的一切都是对着首启屏量的，不是对着树屏。

## 跑设备测试

测试模块是 `entry/src/ohosTest`，四条断言是 `boot`、`page`、`overlay`、`safearea`。它分**两条**命令跑，这个拆分是故意的：

```sh
hvigorw --mode module -p module=entry@ohosTest -p product=default assembleHap --no-daemon
hdc install -r entry/build/default/outputs/default/entry-default-signed.hap
hdc install -r entry/build/default/outputs/ohosTest/entry-ohosTest-signed.hap
```

```sh
hdc shell aa test -b com.leo50896.triliumnotes -m entry_test -s unittest /ets/testrunner/OpenHarmonyTestRunner -s timeout 15000 -s coverage false
```

- **跑之前，设备上的应用必须已经走过一次首启向导、并停在树屏。** `overlay` 量的是树行；全新安装停在向导上，那里没有树行，于是这条断言会红，而红的原因不是缺陷。
- **装一律用 `-r`，绝不 uninstall。** `-r` 保留应用数据，而那正是这条测试需要的状态。
- **不要用 `onDeviceTest` 判绿。** `hvigorw … onDeviceTest` 在安装之前先跑 `hdc uninstall`，所以每跑一次都会抹掉应用的私有数据（含向导状态）——应用回到向导，`overlay` 永远过不了（拆分之前实测四次都是这个结果）。它还会把用例结果埋在自己的输出里。**绿 = 上面那条 `aa test` 的输出里有 `OHOS_REPORT_RESULT: … Failure: 0`，且没有 `ERROR: Error in <用例名>` 行；退出码不是判据——红的运行 `hvigorw` 也打 `BUILD SUCCESSFUL`。**
- `entry_test` 这个 HAP 是人唯一要手敲的一处：它要 `-p module=entry@ohosTest`，而 `build-hap.mjs` 只产 App HAP、不产它。这一条**用全路径跑**——`<DevEco>/tools/hvigor/bin/hvigorw --mode module …`——因为本仓库别的地方都不要求你往搜索路径里加东西（见上面的「需要什么」）。

## 在设备上量测页面

```sh
node compatibility/measure/measure-device.mjs
```

它先 force-stop、再启动应用、dump 设备日志，然后把 `[MEASURE]` 行按 `compatibility/spec/tokens.json` 判红绿：退出码 0 表示每个槽位都与表一致，1 表示至少一个不一致（那一行会打印出来）。`--device <serial>` 选设备，`--write <path>` 写出证据文件。它需要应用已安装且走过首启向导，与设备测试同一个前提。

量测前把设备的显示模式设为**深色**：三个颜色槽位是深色主题的读数（`#cccccc` / `#242424` / `#454545`），浅色设备上它们会红。它不会替你改设备的主题。

## 测试

默认套件——跑 `qa/**/*.test.mjs` 全部，不构建、不连设备：

```sh
bash qa/run-all.sh
```

同一条套件在 Windows 上跑（那边没有上面这个 shell）：

```sh
powershell -NoProfile -ExecutionPolicy Bypass -File qa/run-all.ps1
```

两份 runner 是同一套件的两个外壳：跑的是同一批用例，报的是同一组数。

上游自己的客户端套件（仓库根没有 `package.json`；闭包 vendor 在 `web/` 下）：

```sh
cd web
pnpm --filter client test
```

`pnpm typecheck` 在干净检出上就退 1，原因在闭包，不是打错字：它跑的是 `tsc --build`，读上游根
`tsconfig.json` 的 21 条 references，其中几个 app 本仓库没有 vendor（website、desktop 的源码、build-docs、
dump-db、edit-docs、db-compare、script-deployer、showcase），于是 `tsc` 先报 8 条 `TS6053`（那些没 vendor 的
app），再报 11 个错，其中 8 个是 harmony 模块按扩展名 import 造成的。这两个文件里有一个是**我们的**、不是上游的：
`web/tsconfig.typecheck.json` 是本 fork 的扁平 project（T-02，没有 references）。本构建把关的 typecheck 是
`node compatibility/build/typecheck.mjs`，在仓库根跑。

`1.0.6` 之前随仓库带来的那棵树上（本仓库一直带到 2026-12-13）有 **10** 条上游客户端用例失败，而且它们不是一个种类（2026-12-02 用上面那条命令实测；`qa/gaps.md` G7 当时记的是六条，它那条「本仓库不改 client 源码」的前提，随着本 fork 自己的模块搬进这棵树已经不成立）。**五条**落在被测对象被本 fork 改过的 spec 里：src/print.spec.tsx 渲染的 src/print.tsx、src/widgets/buttons/global_menu.spec.tsx 渲染的 src/widgets/buttons/GlobalMenuItems.tsx 都是我们的。**一条**是关于**我们自己**样式表的事实：css_invalidation.spec.ts 会走遍 apps/client/src 下的每个 .css 并报出一条选择器 —— harmony/mobile-setup.css 里的 body.mobile.setup > .setup-outer-wrapper .setup-container .setup-option-card p:last-of-type —— 它的放行表里没有这一条，因为那个文件不是上游的。**四条与本仓库无关**：G7 已经记过的三条 ai_assistant_stream.spec.ts 语言包断言，以及 spreadsheet/locales.spec.ts（单独跑它自己那个文件时是过的，属 G7 说的满载超时那一类）。那次运行的汇总行是 `Test Files 5 failed | 693 passed (698)`、`Tests 10 failed | 9176 passed (9186)`；这十条按 runner 的叫法逐条如下：

- FAIL src/print.spec.tsx:108 > App > renders SingleNoteRenderer for a non-book note
- FAIL src/print.spec.tsx:116 > App > renders CollectionRenderer for a book note and wires its callbacks
- FAIL src/print.spec.tsx:160 > App > renders CollectionRenderer for a search note, whose results print as a list
- FAIL src/stylesheets/css_invalidation.spec.ts:98 > Stylesheets > have no selector that restyles a whole container on an insert or a focus change
- FAIL src/widgets/buttons/global_menu.spec.tsx:355 > GlobalMenu > moves what a phone rarely needs into Advanced, and leaves out what it cannot use
- FAIL src/widgets/buttons/global_menu.spec.tsx:371 > GlobalMenu > opens a phone's menu on a strip of search and the history views, and pairs fullscreen with Zen mode
- FAIL src/widgets/type_widgets/spreadsheet/locales.spec.ts:24 > UNIVER_LOCALES > can physically import every mapped locale (and the English fallback) across every preset
- FAIL src/widgets/type_widgets/text/ai_assistant_stream.spec.ts:455 > buildAiAssistantQuickActions > offers the enabled content languages, naming each in itself but to the model in English
- FAIL src/widgets/type_widgets/text/ai_assistant_stream.spec.ts:486 > buildAiAssistantQuickActions > falls back to the original six when no content language is enabled
- FAIL src/widgets/type_widgets/text/ai_assistant_stream.spec.ts:565 > buildAiAssistantQuickActions > sends the replacements to the result view and leaves the edits to the diff

`0.108.1` 那棵树上，2026-12-14 用同一条命令实测（本次把 `web/` 重同步之后）：`Test Files 3 failed | 696 passed (699)`、`Tests 6 failed | 9226 passed (9232)`。失败的就是上面列表的前六条，落在三个文件里：src/print.spec.tsx、src/widgets/buttons/global_menu.spec.tsx、src/stylesheets/css_invalidation.spec.ts。后四条——三条 `ai_assistant_stream.spec.ts` 断言与 spreadsheet/locales.spec.ts——那次是过的，所以不再算在这份红账里。

跑这个套件之前**先构建一次**：`node compatibility/build/build-hap.mjs`。有几条用例读构建产物，在从未构建过的检出上是红的（`qa/M0/case-01`，以及 `qa/gaps.md` G31 里那几条打包/清单用例）。

构建过的检出上，默认套件是全绿的；唯一例外既不是构建问题也不是产品问题：`qa/T-32/m5-regression.test.mjs` 要读上一轮作业的 `docs/evidence/M5/`（那一轮封存的 M5 回归记录），那份证据不在本仓库里（`qa/gaps.md` G24 与 G43；M0 那轮 PRD 把这条用例记为当时唯一一条已知红，即 C-3）。没有那个文档家的机器上，它会因为找不到证据而红，并打印出所有尝试过的路径；有的机器上，它抄的三个快照数（`manifest-files`、`bundle-files-actual`、`manifest-sha256`）只记录、只打印，不与当天构建判等（G24：清单摘要是「一次构建一个数」）。

## 证据

设备证据**进这个仓库**，在 `docs/evidence/M0/` 下：

- `measure.json` —— 读数、按 token 表判出的红绿，以及这次量测对应的清单；
- `measure-raw.txt` —— 读数背后的设备日志行，按闭集白名单过滤（诊断行不进）；
- `device-test.json` —— `aa test` 那几次运行，以及对产物解包扫出来的东西；
- `rebuild.txt` —— 连着两次构建的输出，复读者可以自己比两个清单摘要。

除 `measure-raw.txt` 之外，每一份都以抬头开头：产生它的 `command`、时间（`at`）与 `git` 提交（`measure.json` 还记着它是对着哪份清单量的）；`measure-raw.txt` 只有过滤后的行本身，没有抬头。需要证据的用例在文件缺失时**红**，并打印试过的每一条路径；它不许 skip，因为「没有证据」与「证据说不合格」必须长得不一样。

## 目录

- `compatibility/` —— 构建与它周围的校核：打包流水线与它写出的清单（`build/`）、token 表（`spec/tokens.json`）、设备量测命令（`measure/`）。出包用的页面源码在 `web/`，我们自己的页面侧那一层在 `web/apps/client/src/harmony/` —— 模块与样式直接进 bundle 的模块图，加载顺序只写在 `boot.ts` 一处。两个旧机制都已经没了（T-10a）：既没有补丁表，也没有注入的 `<script>`/`<link>` 标签 —— 它们原来装的东西现在是上面那一层的源码。
- `entry/` —— 鸿蒙入口模块（ArkTS 宿主、网页桥）。
- `entry/src/ohosTest/` —— 设备测试模块（`aa test` 跑它）。
- `qa/` —— QA 用例与两份 runner（POSIX shell 用 `qa/run-all.sh`，PowerShell 用 `qa/run-all.ps1`）；`qa/gaps.md` 记着这一轮测不到的东西和原因。
- `docs/evidence/M0/` —— 上面那些设备证据。
- `docs/store/` —— 上架材料：市场文案、截图清单、发布签名手册、AGPL 源码获取说明、隐私政策与提交清单。其中 `privacy-policy.html` 由页面自己的正文生成：`node compatibility/build/build-store-docs.mjs`。
- `web/` —— 上游那棵树，随仓库 vendor 进来（T-01），所以检出即可构建、不用另外下载。它只作为构建输入，从不编辑。

## 许可

这个应用是 **Trilium 0.108.1 的修改版**，来自 TriliumNext 项目，上游源码树采用 `AGPL-3.0-or-later`。上游的代码就是 `web/` 那棵未修改的树，**从不编辑**：我们的页面改动是 `web/apps/client/src/harmony/` 里自己的源码，构建时不再往上游里打任何补丁；构建与校核的机器在 `compatibility/`，鸿蒙模块在 `entry/`。

本应用以 **`AGPL-3.0`** 分发。用上这一份构建，你就有权拿到**这一份**构建的源码：仓库加上上面那些改动。怎么拿到，写在 [`docs/store/source-offer.md`](docs/store/source-offer.md) 里。那份文件里的地址，就是应用内「关于」页显示的那个字符串——一个值，写一处，别处引用它。上游自己的仓库不是这个地址，那里是未修改的项目。

包内页面携带的第三方包及各自的许可，列在「关于」页上；那一页断网也能读。
