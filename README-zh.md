# Trilium Harmony

**Trilium 笔记** 是一个鸿蒙应用：在 ArkWeb 里跑 [Trilium](https://github.com/zadam/trilium) 0.107.0 的 standalone 网页构建，并把手机端的体验改成适合触摸的。**所有系统语言下都是这一个名字**——不是两种语言两个名字。文中单独出现的「Trilium」指的是上游那个项目，不是本应用。上游源码树在 `Trilium-0.107.0/`，**从不编辑**：所有改动都在 `compatibility/`，构建时在内存里应用。

## 手机上改了什么

- 手机树屏是一棵可展开的树，不再是一屏一层：从 `root`（或提升后的根）开始，每层缩进 16 vp、行高 48 vp（最多缩进 5 级，更深显示 `⋯` 不再缩进）；点行打开笔记，点行首 44 vp 热区就地展开/收起。
- 系统返回键收起最近一次展开；在根上再按交给系统（应用送到后台，不直接退出）。
- 每个标签各自记住哪些行是展开的、滚到了哪里；被克隆到两个父级的笔记显示为两行（每个父下一行）；标了 `#subtreeHidden` 的笔记不显示子项。
- 同步正常时，快速搜索行右端只有一个 44 vp 字形；同步中或失败时，两屏各出现一条「图标 + 一行字」，点开是同一条面板（上次成功时间、重试）。
- 拍照/相册不再占工具栏：编辑器附件菜单的「相机」开系统相机、「图像」开系统相册；树屏上没有任何浮着的入口。
- 底栏 5 项：后退、前进、笔记地图、标签、菜单。
- 同步路径把一条响应拆成 4 MiB 的帧，大响应不再撞上旧的 8 MB 上限。模拟器上实测：12.4 MB、60 MB（JSON 与原文）以及 500 MB 的库（63 个响应）都无尺寸错误地送达，12.4 MB 那一档还在真实服务器上完成过一次同步。平台自身的响应上限是 100 MB，这一档没有实测。
- 在设置里换同步服务器同一会话生效，不再需要重启或清数据。

## 需要什么

- **DevEco Studio 与 HarmonyOS SDK。** 构建自己会找到它：`compatibility/build/toolchain.mjs` 先读 `DEVECO_SDK_HOME`，再找 `PATH` 上的 `hvigorw`，最后用本机已知的安装路径——走到最后一条时它会在输出里说明用的是它。**这些都不用你自己设**：不导出任何变量，也不往搜索路径里加工具。`DEVECO_SDK_HOME`、`PATH`、`JAVA_HOME` 都由构建命令自己为 hvigor 组装。用的东西是 DevEco 自带的 Node 24.14.1、它的 JBR，以及 `<DevEco>/tools/hvigor/bin/hvigorw`。
- **`PATH` 上任意一个 Node 用来起命令。** 本机这个比 24 新，没关系：只有命令本身跑在它上面，构建的每一步都跑在 DevEco 的 Node 上。
- **pnpm 12.18.0**，也就是上游 `packageManager` 钉的那个版本（`compatibility/build/upstream.json` 拒绝别的版本：换一个 pnpm 会用不同的方式解 lockfile）。第一次构建装上游依赖用的就是它，所以它得能被按名字找到。
- **第一次构建会自己取上游源码并安装依赖，这两件事都要联网。** 盘上没有上游树时，命令会下载上游的源码压缩包（59.1 MB）并逐条校验 5 个钉死的哈希；那棵树里没有 `node_modules` 时，它随后在那里跑一次 `pnpm install --frozen-lockfile`。本机到 `github.com` 不通，用的是 `codeload.github.com`，那条通（`qa/gaps.md` G28）：第一次构建按 **4 分钟**估。源码与依赖都在位之后，构建不装任何东西、也不联网；`--skip-bundle` 两件都不做。
- **`hdc`**（SDK 的 toolchains 里带来）用于设备侧的步骤，以及一台设备或模拟器，且上面的应用已经走过一次首启向导——见下面的「跑设备测试」。

## 构建

```sh
node compatibility/build/build-hap.mjs
```

这就是整个构建：解析工具链、本检出没有上游源码时取源、那棵树里没有上游依赖时装一次（`pnpm install --frozen-lockfile`）、打包、跑 hvigor，然后打印 HAP、`packed-files`、`packed-bytes` 与清单的 sha256（小写——两次重建要比的就是这个数，ADR 0006）。`--skip-bundle` 复用 `entry/src/main/resources/rawfile/standalone/` 里已有的包、只跑 hvigor：不取源、不装依赖、不打包。鸿蒙这边改一行时用这一条。

standalone 包落在 `entry/src/main/resources/rawfile/standalone/`，由 `compatibility/dist-manifest.sha256` 钉住；拿盘上的文件与它比对：

```sh
node compatibility/build/verify-dist-manifest.mjs
```

`compatibility/build/upstream.json` 里是「在内存里打补丁」的锚点：每个 find 必须恰好命中一次，否则构建失败；`Trilium-0.107.0/` 里的文件保持逐字节不变。怎么加一条锚点、每种构建失败是什么意思，在 [`compatibility/README.md`](compatibility/README.md)。

## 构建发布包

上架用的包由第二条命令产出，就是这一条：`node compatibility/build/build-app.mjs`。它先刷新页面包，再跑 `hvigorw assembleApp -p product=default -p buildMode=release --no-daemon`（工具链环境由命令自己组装）。

它最后打印三行可以在长日志里直接抄走的结果：包本身、那次运行留在输出目录里的签名 HAP、包的小写 sha256。包是**这一次运行**写下的——输出目录里上一次留下的 `.app` 不会被当成本次的产物。产物是 `build/outputs/default/Trilium_Harmony_web-default-signed.app`，它包住的那份 HAP 在 `entry/build/default/outputs/default/entry-default-signed.hap`。

- **干净检出上要先跑一条命令。** `build-app.mjs` 不取上游源码、也不跑 `pnpm install`：那段账留在 `build-hap.mjs` 里。`Trilium-0.107.0/Trilium-0.107.0` 下没有 `node_modules` 时，先跑一次 `node compatibility/build/build-hap.mjs`，之后才跑 `node compatibility/build/build-app.mjs`。不要把这两步抄进发布命令：两样都没有的检出会在打包那一步失败，并说明原因。
- **`.app` 不能侧载。** 它是上传格式，不是安装格式：`hdc install` 会拒绝它，报 `code:9568320`（no signature file）。手机上装的是那次运行留在那个目录里的签名 HAP——同一次构建，但没有摘要把这两个文件绑在一起（`qa/gaps.md` G77）。
- **本仓库为这次提交带的材料都在 `docs/store/`**：市场文案（`listing.md`）、截图清单与它点名的三张图（`screenshots.md`、`screenshots/`）、发布签名手册（`signing.md`）、AGPL 源码获取说明（`source-offer.md`）、隐私政策（`privacy-policy.html`），以及把它们排成顺序的提交清单（`submission-checklist.md`）。那份清单里还有四项只有你能勾掉——AGPL 源码地址、名称可用性已查、发布证书已就位、隐私政策发布到公开地址。这四项不是本仓库里的文件。

## 装到设备

```sh
hdc install -r entry/build/default/outputs/default/entry-default-signed.hap
```

这就是发布构建留在 `.app` 旁边的那份签名 HAP（`build-app: HAP …`）。它不是上传的那份文件，两者之间也没有摘要能绑在一起（`qa/gaps.md` G77）；而 `.app` 本身永远装不到手机上。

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
powershell -NoProfile -ExecutionPolicy Bypass -File qa/run-all.ps1
```

上游自己的客户端套件（仓库根没有 `package.json`）：

```sh
cd Trilium-0.107.0/Trilium-0.107.0
pnpm --filter client test
pnpm typecheck
```

本机有 6 条上游客户端用例失败，与本仓库的改动无关（`qa/gaps.md` G7）。跑这个套件之前**先构建一次**：`node compatibility/build/build-hap.mjs`。有几条用例读构建产物，在从未构建过的检出上是红的（`qa/M0/case-01`，以及 `qa/gaps.md` G31 里那几条打包/清单用例）。

构建过的检出上，默认套件是全绿的；唯一例外既不是构建问题也不是产品问题：`qa/T-32/m5-regression.test.mjs` 要读上一轮作业的 `docs/evidence/M5/`（那一轮封存的 M5 回归记录），那份证据不在本仓库里（`qa/gaps.md` G24 与 G43；M0 那轮 PRD 把这条用例记为当时唯一一条已知红，即 C-3）。没有那个文档家的机器上，它会因为找不到证据而红，并打印出所有尝试过的路径；有的机器上，它抄的三个快照数（`manifest-files`、`bundle-files-actual`、`manifest-sha256`）只记录、只打印，不与当天构建判等（G24：清单摘要是「一次构建一个数」）。

## 证据

设备证据**进这个仓库**，在 `docs/evidence/M0/` 下：

- `measure.json` —— 读数、按 token 表判出的红绿，以及这次量测对应的清单；
- `measure-raw.txt` —— 读数背后的设备日志行，按闭集白名单过滤（诊断行不进）；
- `device-test.json` —— `aa test` 那几次运行，以及对产物解包扫出来的东西；
- `rebuild.txt` —— 连着两次构建的输出，复读者可以自己比两个清单摘要。

除 `measure-raw.txt` 之外，每一份都以抬头开头：产生它的 `command`、时间（`at`）与 `git` 提交（`measure.json` 还记着它是对着哪份清单量的）；`measure-raw.txt` 只有过滤后的行本身，没有抬头。需要证据的用例在文件缺失时**红**，并打印试过的每一条路径；它不许 skip，因为「没有证据」与「证据说不合格」必须长得不一样。

## 目录

- `compatibility/` —— 覆盖层：锚点（`build/upstream.json`）、hook（`build/hooks/`）、注入页面的 CSS/JS（`overlay/standalone/`）、token 表（`spec/tokens.json`），以及构建与量测命令（`build/`、`measure/`）。
- `entry/` —— 鸿蒙入口模块（ArkTS 宿主、网页桥）。
- `entry/src/ohosTest/` —— 设备测试模块（`aa test` 跑它）。
- `qa/` —— QA 用例与 `run-all.ps1`；`qa/gaps.md` 记着这一轮测不到的东西和原因。
- `docs/evidence/M0/` —— 上面那些设备证据。
- `docs/store/` —— 上架材料：市场文案、截图清单、发布签名手册、AGPL 源码获取说明、隐私政策与提交清单。其中 `privacy-policy.html` 由页面自己的正文生成：`node compatibility/build/build-store-docs.mjs`。
- `Trilium-0.107.0/` —— 未改动的上游源码，只作为构建输入。

## 许可

这个应用是 **Trilium 0.107.0 的修改版**，来自 TriliumNext 项目，上游源码树采用 `AGPL-3.0-or-later`。上游写的代码在 `Trilium-0.107.0/`，**从不编辑**：页面改动在构建时于内存里应用；本应用自己加的东西都在 `compatibility/` 和鸿蒙模块 `entry/` 里。

本应用以 **`AGPL-3.0`** 分发。用上这一份构建，你就有权拿到**这一份**构建的源码：仓库加上上面那些改动。怎么拿到，写在 [`docs/store/source-offer.md`](docs/store/source-offer.md) 里。那份文件里的地址，就是应用内「关于」页显示的那个字符串——一个值，写一处，别处引用它。上游自己的仓库不是这个地址，那里是未修改的项目。

包内页面携带的第三方包及各自的许可，列在「关于」页上；那一页断网也能读。

## 参与改动

第一次改之前先读 [`CONTRIBUTING.md`](CONTRIBUTING.md)：四条规则——编码、换行、构建、证据——每一条都写着本仓库已经付过账的那个事故；此外还有「QA 计划在第一个用例写出来之前冻结」这条规则，以及计划所用的用例表模板。
