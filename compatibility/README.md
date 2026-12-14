# `compatibility/` — 从 `web/` 出包 → 校核 → 可重复的 `dist`

这个目录是**构建与校核**，它本身不装改动（ADR 0003）。上游源码就是仓库里的 `web/`，我们自己的改动是
`web/apps/client/src/harmony/` 里的模块与样式；两者都直接进 bundler 的模块图，产物拷进
`entry/src/main/resources/rawfile/standalone/`。**没有「构建时再打补丁」这一步**：既没有补丁表，也没有注入的标签。

这个仓库的四条规则（编码 / 换行 / 构建 / 证据）在 [`CONTRIBUTING.md`](../CONTRIBUTING.md)。在这个目录里最容易踩的是其中两条：**换行**（清单算的是盘上的字节，不是源码里的字符）与**构建不靠人的环境**（工具链由脚本解析，不要再教人手工设变量）。

## 构建 —— 一条命令

```sh
node compatibility/build/build-hap.mjs
```

它做四件事：解析工具链（`toolchain.mjs`）、`web/` 里没有 `node_modules` 时装一次（`pnpm install --frozen-lockfile`，CRD 0013）、跑 `build-standalone.mjs`（本目录的打包流水线，含 `typecheck` 与 `tokens --check` 两步）、跑 `hvigorw … assembleHap --no-daemon`。最后打印 HAP 路径、`packed-files`、`packed-bytes` 与清单的 sha256（小写）。**上游源码不再取**：`web/` 就是它，随仓库来。

- **不要手工把 DevEco 的 Node / `hvigorw` / JBR 加到搜索路径，也不要手工设 `DEVECO_SDK_HOME`**：`toolchain.mjs` 按 `DEVECO_SDK_HOME` → `PATH` 上的 `hvigorw` → 本机已知安装路径的顺序解析，缺什么一次报全、每条修复命令都能照抄，退出码 1，不出栈回溯。
- `--no-daemon` **不是**速度开关：已在跑的 hvigor 守护进程会带着它启动时的环境继续干活（ADR 0005）。
- `--skip-bundle` 不装依赖、不打包，只跑 hvigor，复用 `rawfile/standalone/` 里已有的包。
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
- 上面第一行是**唯一**要手敲 `hvigorw` 的地方，理由写在 README：`entry_test` 要 `-p module=entry@ohosTest`，而 `build-hap.mjs` 只产 App HAP。这一行用全路径跑——`<DevEco>/tools/hvigor/bin/hvigorw --mode module …`——因为本仓库不要求你把 `hvigorw` 加进 `PATH`。

## 在设备上量测页面

```sh
node compatibility/measure/measure-device.mjs
```

先 force-stop、再启动、dump 设备日志，然后把 `[MEASURE]` 行按 `compatibility/spec/tokens.json` 判红绿（退出码 0 = 每个槽位都对上）。`--device <serial>` 选设备，`--write <path>` 写证据文件——证据**落在仓库内** `docs/evidence/M0/`，抬头带 `command`/`at`/`git`。

量测前把设备的显示模式设为**深色**：三个颜色槽位是深色主题的读数（`#cccccc` / `#242424` / `#454545`），浅色设备上它们会红。

## 测试

默认套件（跑 `qa/**/*.test.mjs`，它自己不做构建、也不连设备）：

```sh
bash qa/run-all.sh
```

同一套件在 Windows 上跑（那边没有上面这个 shell）：

```sh
powershell -NoProfile -ExecutionPolicy Bypass -File qa/run-all.ps1
```

两份 runner 是同一套件的两个外壳：跑的是同一批用例，报的是同一组数。

所以**从未构建过的检出上先跑一次 `node compatibility/build/build-hap.mjs`**：有几条用例读构建产物，没构建过它们是红的（`qa/M0/case-01`，以及 `qa/gaps.md` G31 里那几条打包/清单用例）。

上游客户端套件（仓库根没有 `package.json`；闭包 vendor 在 `web/` 下）：

```sh
cd web
pnpm --filter client test
```

`pnpm typecheck` 不能在那里跑（理由见主 README 的 Tests 一节）；本构建把关的 typecheck 是
`node compatibility/build/typecheck.mjs`。

## 目录里有什么

| 文件 | 作用 |
| --- | --- |
| `build/upstream.json` | **构建清单**：上游版本与来源 tag、`upstream.directory`（`web`）、Node/pnpm、三个环境变量、上游输入文件清单 |
| `build/toolchain.mjs` | 工具链解析（`resolveToolchain` / `resolvePnpm`）：纯函数，`env` 与 `probe` 注入，可单测 |
| `build/build-hap.mjs` | **一条命令**：工具链 → 装依赖 → 打包 → `hvigorw … --no-daemon` |
| `build/upstream-inputs.mjs` | `verifyInputs()`：按 `upstream.inputs` 逐个校验五个文件的 SHA-256。它是纯函数库（唯一的产品调用者是 `verify-dist-manifest.mjs`），T-15 把它从退役的取源脚本里搬出来，就是为了让用例能直接 import |
| `build/vite.harmony.config.mts` | 读上游 `apps/standalone/vite.config.mts` 的导出并原样返回。**它不叠加任何插件**：T-10a 把最后两个都删了，文件留着是因为它就是构建传的 `--config` |
| `build/build-standalone.mjs` | 打包流水线本体：校验输入 → `typecheck` → `tokens --check` → 构建 → 校核产物 → 替换 `rawfile/standalone/` → 写清单 |
| `build/verify-dist-manifest.mjs` | 拿盘上的产物核清单（`--quick` 抽样） |
| `measure/measure-device.mjs`、`measure/judge.mjs` | 设备量测一条命令，与按 token 判红绿的纯函数 |
| `spec/tokens.json` | 几何与颜色的**唯一**来源；CSS 与用例都从它取值 |
| `dist-manifest.sha256` | `dist` 的指纹：**进 git**（`dist` 本身不进） |

`dist`（`web/apps/standalone/dist`）与 `rawfile/standalone/` 都在 `.gitignore` 里；
`dist-manifest.sha256` **不在**，它必须随代码提交。

## 构建前校验什么（任何一条不匹配就硬失败）

1. **上游版本**：`web/package.json` 的 `version` 必须等于 `upstream.json` 的 `upstream.version`，且 `upstream.tag` 必须正好是 `v<version>`。
2. **Node**：`web/.nvmrc` 必须等于 `upstream.json` 的 `toolchain.node.version`；实际 Node 的**主版本**必须一致（`enforce: "major"`）。小版本不同不失败，但会用一行提示并在清单里记下实际版本——本机用的 DevEco Node 24.14.1 就是这么过的。
3. **pnpm**：`pnpm --version` 必须**逐字**等于 `upstream.json` 的 `toolchain.pnpm.version`（12.22.0，来自上游 `packageManager`）。
4. **环境变量**：`NODE_ENV` 不得为 `development`（否则上游 Vite 配置会挂开发插件）；`CODECOV_TOKEN`、`TRILIUM_INTEGRATION_TEST` 必须未设置。规则写在 `upstream.json` 的 `environment` 里，每条带「为什么」。
5. **上游输入文件**：`upstream.inputs` 里列的每个文件必须存在，构建时把它们的 SHA-256 写进清单。

`upstream.json` 里**没有** `injections` 键，也没有任何「构建时替换上游源码」的步骤可校验 —— S2 把最后一条锚点变成源码之后，T-10a 把那个机制整个删了。上游源码一个字节都不改，我们的改动一律是新文件。

## 产物与清单

- 产物目录：`entry/src/main/resources/rawfile/standalone/`（每次**整目录替换**，不合并——陈旧 chunk 留在那儿会被继续服务，而 `index.html` 的哈希引用不会报错）。
- 清单**抬头**写的是「**the web bundle**」（T-23 前写的是「what was packed into the HAP」）。抬头只该说它真覆盖的东西：这份清单**只**覆盖 `entry/src/main/resources/rawfile/standalone/`（网页产物），**不含**宿主的 `.ets`、`module.json5`、权限与签名——进 HAP 的东西比它多得多，抬头照旧那么写就是在替它证明不了的事作保。抬头由 `build-standalone.mjs` 生成，所以本文件与那个脚本必须一起改，只改一处等于没改（`qa/T-23/manifest-header.test.mjs` 两边都断言）。
- **HAP 本身不可重复；可重复的是 `compatibility/dist-manifest.sha256`。** 签名、清单嵌入与时间戳都不在我们手里，所以两次构建的 `.hap` 字节不必相同，R6 也不承诺它；R6 承诺的是**清单逐字节一致**（ADR 0006 的选项 D 因此落选）。要比「这两次构建是不是同一份源码」，比清单，不比 HAP。
- 清单内容：`upstream-version` / `upstream-source`（`仓库@tag`）/ `upstream-commit` / `upstream-input <路径> <sha256>`（构建真正读过的上游文件）/ `built-with` / `packed-files` / `packed-bytes`，然后**每个打包文件一行** `<sha256>  <相对路径>`，**按路径排序**。清单变了就是 `dist` 变了，这是**故意的**。
- **上游 commit SHA 为什么是 `unknown`**：上游是**源码压缩包**解出来的目录，没有 `.git`。ADR 0003 v5 要的是「把这份 dist 钉到上游某个具体的字节集合」，所以用**等价凭据**顶上：来源 `TriliumNext/Trilium@v0.107.0` + 构建真正读过的每个上游文件的 SHA-256（`upstream-input` 行）。审计时重算这几个文件即可判断「这份 dist 是不是这份源码建的」。`qa/T-02/dist-layout.test.mjs` 会真的重算其中两个。

## 常见失败怎么读

| 输出 | 意思 / 怎么办 |
| --- | --- |
| `upstream version is X but … pins Y` | 上游树换版本了：`web/package.json` 与 `upstream.json` 的 `upstream.version` 不再是同一个数。 |
| `pinned upstream input is missing: …` | `upstream.inputs` 里那个文件在 `web/` 下没有了。清单的 `upstream-input` 行是「这份 dist 出自这份源码」的唯一凭据，缺一条就不是同一份源码了。 |
| `upstream tree not found at …` | `upstream.json` 的 `upstream.directory` 指的不是 `web/`，或者 `web/` 没跟着检出。 |
| `Node … needs 24.x` | 你直接跑了某一步（例如 `build-standalone.mjs`），没有经 `node compatibility/build/build-hap.mjs`；那条命令用的是 DevEco 自带的 Node 24。 |
| `no pnpm on PATH` / `pnpmBin` 缺失 | 第一次构建装依赖要用 pnpm 12.22.0。构建命令会打印能照抄的那一行；照抄后重跑同一条命令。 |
| `upstream pins pnpm 12.22.0; this is …` | pnpm 版本不对，装上 `packageManager` 里那个。 |
| `CODECOV_TOKEN is set` | 构建会真的往 codecov 上传，先清掉这个变量。 |
