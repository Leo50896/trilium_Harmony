# `compatibility/` — 上游源码 + 我们的注入 = 可重复的 `dist`

这个目录是**我们对上游网页代码的全部修改**（ADR 0003）。上游 `Trilium-0.107.0/` 只读，一个字节都不改；
构建时把我们的改动**在内存里**拼到上游源码上，产物拷进 `entry/src/main/resources/rawfile/standalone/`。

这个仓库的四条规则（编码 / 换行 / 构建 / 证据）在 [`CONTRIBUTING.md`](../CONTRIBUTING.md)。在这个目录里最容易踩的是其中两条：**换行**（清单算的是盘上的字节，不是源码里的字符）与**构建不靠人的环境**（工具链由脚本解析，不要再教人手工设变量）。

## 构建 —— 一条命令

```sh
node compatibility/build/build-hap.mjs
```

它做五件事：解析工具链（`toolchain.mjs`）、本检出没有上游源码时取源（`fetch-upstream.mjs`）、那棵树里没有 `node_modules` 时装一次（`pnpm install --frozen-lockfile`，CRD 0013）、跑 `build-standalone.mjs`（本目录的打包流水线）、跑 `hvigorw … assembleHap --no-daemon`。最后打印 HAP 路径、`packed-files`、`packed-bytes` 与清单的 sha256（小写）。

- **不要手工把 DevEco 的 Node / `hvigorw` / JBR 加到搜索路径，也不要手工设 `DEVECO_SDK_HOME`**：`toolchain.mjs` 按 `DEVECO_SDK_HOME` → `PATH` 上的 `hvigorw` → 本机已知安装路径的顺序解析，缺什么一次报全、每条修复命令都能照抄，退出码 1，不出栈回溯。
- `--no-daemon` **不是**速度开关：已在跑的 hvigor 守护进程会带着它启动时的环境继续干活（ADR 0005）。
- `--skip-bundle` 不取源、不装依赖、不打包，只跑 hvigor，复用 `rawfile/standalone/` 里已有的包。
- 清单摘要故意打印两次（打包中段一次、命令结束时一次），两处必须逐字一致；不一致是流水线的 bug。

## 产物校核

拿 `rawfile/standalone/` 与清单逐文件比对（`--quick` 只抽样，秒级）：

```sh
node compatibility/build/verify-dist-manifest.mjs
```

## 装到设备

```sh
hdc install -r entry/build/default/outputs/default/entry-default-signed.hap
```

`-r` 就地替换，**不清应用数据**。不要用 `hdc uninstall` 求干净起点：卸载会把应用私有数据（向导状态、笔记）一起删掉。

## 跑设备测试（两条命令）

测试模块在 `entry/src/ohosTest`。第一条**构建并安装**两个 HAP，第二条**跑断言**：

```sh
hvigorw --mode module -p module=entry@ohosTest -p product=default assembleHap --no-daemon
hdc install -r entry/build/default/outputs/default/entry-default-signed.hap
hdc install -r entry/build/default/outputs/ohosTest/entry-ohosTest-signed.hap
```

```sh
hdc shell aa test -b com.leo50896.triliumnotes -m entry_test -s unittest /ets/testrunner/OpenHarmonyTestRunner -s timeout 15000 -s coverage false
```

- **前提**：设备上的应用**先走完一次首启向导并停在树屏**。`overlay` 量的是树行，全新安装停在向导上，红的原因是设备状态不是缺陷。
- 装 HAP 一律 `-r`，**不要 uninstall**。
- **不要用 `hvigorw … onDeviceTest` 判绿**：它在安装前先 `uninstall`（`@ohos/coverage` 的 `bundleOperate()` 第一行），把向导状态一起清掉，于是 `overlay` 必红，而且用例结果被埋在它自己的输出里。判绿只看上面那条 `aa test` 的输出。
- 上面第一行是**唯一**要手敲 `hvigorw` 的地方，理由写在 README：`entry_test` 要 `-p module=entry@ohosTest`，而 `build-hap.mjs` 只产 App HAP。

## 在设备上量测页面

```sh
node compatibility/measure/measure-device.mjs
```

先 force-stop、再启动、dump 设备日志，然后把 `[MEASURE]` 行按 `compatibility/spec/tokens.json` 判红绿（退出码 0 = 每个槽位都对上）。`--device <serial>` 选设备，`--write <path>` 写证据文件——证据**落在仓库内** `docs/evidence/M0/`，抬头带 `command`/`at`/`git`。

量测前把设备的显示模式设为**深色**：三个颜色槽位是深色主题的读数（`#cccccc` / `#242424` / `#454545`），浅色设备上它们会红。

## 测试

默认套件（跑 `qa/**/*.test.mjs`，不构建、不连设备）：

```sh
powershell -NoProfile -ExecutionPolicy Bypass -File qa/run-all.ps1
```

上游客户端套件（仓库根没有 `package.json`）：

```sh
cd Trilium-0.107.0/Trilium-0.107.0
pnpm --filter client test
pnpm typecheck
```

## 目录里有什么

| 文件 | 作用 |
| --- | --- |
| `build/upstream.json` | **构建清单**：上游版本与来源 tag、Node/pnpm、三个环境变量、锚点列表、上游输入文件清单 |
| `build/toolchain.mjs` | 工具链解析（`resolveToolchain` / `resolvePnpm`）：纯函数，`env` 与 `probe` 注入，可单测 |
| `build/build-hap.mjs` | **一条命令**：工具链 → 取源 → 装依赖 → 打包 → `hvigorw … --no-daemon` |
| `build/fetch-upstream.mjs` | 取源：按 tag 下载源码包，校验 `upstream.inputs` 的五个 SHA-256，失败则不留半个目录 |
| `build/inject.mjs` | 锚点的纯函数（`applyInjections` / `countHits` / `normalizeText`）与 overlay 的标签生成（`overlayTags`） |
| `build/vite.harmony.config.mts` | 读上游 `apps/standalone/vite.config.mts` 的导出并叠加两个插件：锚点替换、overlay 注入 |
| `build/build-standalone.mjs` | 打包流水线本体：校验输入 → 构建 → 复制 overlay → 校验产物 → 替换 `rawfile/standalone/` → 写清单 |
| `build/verify-dist-manifest.mjs` | 拿盘上的产物核清单（`--quick` 抽样） |
| `measure/measure-device.mjs`、`measure/judge.mjs` | 设备量测一条命令，与按 token 判红绿的纯函数 |
| `spec/tokens.json` | 几何与颜色的**唯一**来源；CSS 与用例都从它取值 |
| `dist-manifest.sha256` | `dist` 的指纹：**进 git**（`dist` 本身不进） |
| `overlay/standalone/` | 我们自己新增的 CSS / 胶水 JS（布局、树屏、同步状态、附件菜单取图等；流水线按文件名升序注入，文件名前缀决定顺序） |

`dist`（`Trilium-0.107.0/…/apps/standalone/dist`）与 `rawfile/standalone/` 都在 `.gitignore` 里；
`dist-manifest.sha256` **不在**，它必须随代码提交。

## 构建前校验什么（任何一条不匹配就硬失败）

1. **上游版本**：`Trilium-0.107.0/Trilium-0.107.0/package.json` 的 `version` 必须等于 `upstream.json` 的 `upstream.version`，且 `upstream.tag` 必须正好是 `v<version>`。
2. **Node**：树里的 `.nvmrc` 必须等于 `upstream.json` 的 `toolchain.node.version`；实际 Node 的**主版本**必须一致（`enforce: "major"`）。小版本不同不失败，但会用一行提示并在清单里记下实际版本——本机用的 DevEco Node 24.14.1 就是这么过的。
3. **pnpm**：`pnpm --version` 必须**逐字**等于 `upstream.json` 的 `toolchain.pnpm.version`（12.18.0，来自上游 `packageManager`）。
4. **环境变量**：`NODE_ENV` 不得为 `development`（否则上游 Vite 配置会挂开发插件）；`CODECOV_TOKEN`、`TRILIUM_INTEGRATION_TEST` 必须未设置。规则写在 `upstream.json` 的 `environment` 里，每条带「为什么」。
5. **上游输入文件**：`upstream.inputs` 里列的每个文件必须存在，构建时把它们的 SHA-256 写进清单。
6. **锚点**：见下。**禁用的锚点也校验**——这样「锚点漂移」在写它的任务之前就红，而不是在启用它的任务里红。

## 锚点怎么加

`upstream.json` 的 `injections` 是一条数组，每条一个锚点，字段是：

| 字段 | 含义 |
| --- | --- |
| `id` | 锚点名字；命中次数不对时错误里就带它 |
| `file` | 相对上游树根（`Trilium-0.107.0/Trilium-0.107.0/`）的路径。Vite 插件按**绝对路径**匹配它（上游不止一个 `main.ts`） |
| `find` | 上游原文：字符串，或**等长的字符串数组**（一个 id 可以整段替换同一个文件里几处互不相邻的代码，按位置配对）。长度不等直接失败 |
| `replace` | 替换内容：字符串、字符串数组，或 `{ "hook": "<相对 compatibility/build 的路径>" }`——由那个模块导出 `replace`。多段代码替换写成 `.js` 模块，比塞进一串 JSON 字符串好审 |
| `enabled` | `false` = **不应用、不校验、不解析 hook**。这是「先建机制、后填内容」的合法状态；启用它的任务只改这一个 `true` |

三条硬规则（ADR 0003，实现全在 `inject.mjs`，单测在 `qa/T-02/inject.test.mjs`）：

1. `find` 在文件里必须**恰好命中一次**。0 次 = 上游变了、替换会静默失效；≥2 次 = 上游有两个候选、可能改错那一个。两种都让构建硬失败，错误里带锚点 `id` 与**原文**。
2. 比对之前**源文本和锚点都归一化**：换行统一为 `\n`、并去掉每行行尾空白；交给 bundler 的也是归一化后的文本。（同一个纯函数 `normalizeText` 也被打包那一步用来把文本文件以 LF 写进 `dist/`，所以它做的是两件事，**只能调用、不能改**。）
3. 替换是**字面替换**（替换串里的 `$&`、`$1` 不会当捕获引用）。

加一条锚点的顺序：① 从上游文件里**逐字复制**带足上下文的原文 → ② 写进 `find` 并让 `replace` 指向你的 hook 模块 → ③ 先保持 `enabled: false` 跑一次构建（这一步会校验命中次数）→ ④ 改成 `true` 再跑一次。

## overlay 的命名约定（**数字前缀就是加载顺序**）

`compatibility/overlay/standalone/` 下：

- 所有 `*.css`：按**文件名升序**注入 `<link rel="stylesheet" href="overlay/<名字>">`；
- 所有 `NN-*.js`（数字前缀 + 连字符）：按**文件名升序**注入 `<script type="module" src="overlay/<名字>">`；
- 两类标签都进 `<head>`，因此**都在上游入口脚本（`<body>` 里的 `main.ts`）之前**；
- 其它文件（例如 `.md`、没有数字前缀的 `.js`）会被**原样复制**到 `dist/overlay/`，但**不会**被注入；
- 目录不存在或为空时：不复制、不注入，`index.html` 与上游产物一致。

为什么是「构建成功后复制到 `dist/overlay/`」而不是放进 `src/`：上游 Vite 的 `root` 是 `apps/standalone/src`，`index.html` 里的 `src`/`href` 会被当**入口**解析，指到 `src/` 之外构建会直接红。所以注入的是**运行期相对 URL**（`base: ""`，不带前导 `/`），文件在构建后原样复制进产物。

新增一个 overlay 文件 = 只加一个文件（纯新增），不用改构建脚本。

## 产物与清单

- 产物目录：`entry/src/main/resources/rawfile/standalone/`（每次**整目录替换**，不合并——陈旧 chunk 留在那儿会被继续服务，而 `index.html` 的哈希引用不会报错）。
- 清单**抬头**写的是「**the web bundle**」（T-23 前写的是「what was packed into the HAP」）。抬头只该说它真覆盖的东西：这份清单**只**覆盖 `entry/src/main/resources/rawfile/standalone/`（网页产物），**不含**宿主的 `.ets`、`module.json5`、权限与签名——进 HAP 的东西比它多得多，抬头照旧那么写就是在替它证明不了的事作保。抬头由 `build-standalone.mjs` 生成，所以本文件与那个脚本必须一起改，只改一处等于没改（`qa/T-23/manifest-header.test.mjs` 两边都断言）。
- **HAP 本身不可重复；可重复的是 `compatibility/dist-manifest.sha256`。** 签名、清单嵌入与时间戳都不在我们手里，所以两次构建的 `.hap` 字节不必相同，R6 也不承诺它；R6 承诺的是**清单逐字节一致**（ADR 0006 的选项 D 因此落选）。要比「这两次构建是不是同一份源码」，比清单，不比 HAP。
- 清单内容：`upstream-version` / `upstream-source`（`仓库@tag`）/ `upstream-commit` / `upstream-input <路径> <sha256>`（构建真正读过的上游文件）/ `built-with` / `packed-files` / `packed-bytes`，然后**每个打包文件一行** `<sha256>  <相对路径>`，**按路径排序**。清单变了就是 `dist` 变了，这是**故意的**。
- **上游 commit SHA 为什么是 `unknown`**：上游是**源码压缩包**解出来的目录，没有 `.git`。ADR 0003 v5 要的是「把这份 dist 钉到上游某个具体的字节集合」，所以用**等价凭据**顶上：来源 `TriliumNext/Trilium@v0.107.0` + 构建真正读过的每个上游文件的 SHA-256（`upstream-input` 行）。审计时重算这几个文件即可判断「这份 dist 是不是这份源码建的」。`qa/T-02/dist-layout.test.mjs` 会真的重算其中两个。

## 常见失败怎么读

| 输出 | 意思 / 怎么办 |
| --- | --- |
| `anchor "…" hits 0 time(s)` | 上游那段原文变了。重新从上游文件里逐字取原文，改 `find`。 |
| `anchor "…" hits 2 time(s)` | 原文不够长，上游有两处一样。加前后文让它唯一。 |
| `upstream version is X but … pins Y` | 上游树换版本了，但锚点是按老版本写的。 |
| `Node … needs 24.x` | 你直接跑了某一步（例如 `build-standalone.mjs`），没有经 `node compatibility/build/build-hap.mjs`；那条命令用的是 DevEco 自带的 Node 24。 |
| `no pnpm on PATH` / `pnpmBin` 缺失 | 第一次构建装依赖要用 pnpm 12.18.0。构建命令会打印能照抄的那一行；照抄后重跑同一条命令。 |
| `upstream pins pnpm 12.18.0; this is …` | pnpm 版本不对，装上 `packageManager` 里那个。 |
| `CODECOV_TOKEN is set` | 构建会真的往 codecov 上传，先清掉这个变量。 |
| `dist/overlay/X came from the overlay but index.html never references it` | 文件名不符合约定（`.css` 或 `NN-*.js`）。 |
