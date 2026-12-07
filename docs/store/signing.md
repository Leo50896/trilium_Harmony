# 发布签名手册：从发布材料到「AGC 收下 `.app`」

- 读它的人：你。这台机器上的发布材料**已经齐了**：发布证书、发布 Profile 与发布密钥库（`.cer`、`.p7b`、`.p12` 三份）都在 `/home/wxl/huawei/developer_key/release/` 下，调试那一套（同样三种）在 `/home/wxl/huawei/developer_key/debug/` 下，两块也都写进了仓库根的 `build-profile.json5`。所以下面的七步首先是**这些材料怎么来的**：换机器、证书到期重签、或者要重做一份时，照它走一遍。手机里现在装的那个 HAP 仍是**调试签名**的（`bm dump -n com.leo50896.triliumnotes` 读到的 `appProvisionType` 是 `debug`——这个字段写在包里，说的就是「这份包拿哪种证书签的」）。
- 它要你改的仓库文件只有 `build-profile.json5`（第 5 步）。**出完包什么都不用改**：`products` 里有两行，各走各的——`default` 产品那行的 `signingConfig` 指向 `default`（调试材料，装手机的那个 HAP），`release` 产品那行指向 `release`（发布材料，AGC 的 `.app`），而 `build-app.mjs` 自己带 `-p product=release`。**别把 `release` 那行改成 `default`**：那会让下一次出商店包用调试证书签，构建照样成功，到 AGC 才报。`signingConfigs` 里的任何值也不动。它不跑构建、不生成素材。
- 一处前置：干净检出上先跑一次 `build-hap.mjs`（第 0 节）。
- 包里到底能不能被收下，只有上传之后 AGC 的合法性检测能回答；本手册不替你保证。
- AGC 的菜单文字会随改版调整（下面是 2026-11 的界面）；名字对不上时，按「证书、APP ID 和 Profile」这个入口找。

- **路径说明**：这台机器是 Linux，两块材料都在 `/home/wxl/huawei/developer_key/` 下——调试 `/home/wxl/huawei/developer_key/debug/`（`/home/wxl/huawei/developer_key/debug/debug.cer`、`/home/wxl/huawei/developer_key/debug/debugDebug.p7b`、`/home/wxl/huawei/developer_key/debug/trilium_key.p12`），发布 `/home/wxl/huawei/developer_key/release/`（`/home/wxl/huawei/developer_key/release/release.cer`、`/home/wxl/huawei/developer_key/release/releaseRelease.p7b`、`/home/wxl/huawei/developer_key/release/trilium_key.p12`）。这两处就是下面提到的路径，它们也都写在仓库根的 `build-profile.json5` 里，两处逐字一致。路径是**机器专属**的：换一台机器，`build-profile.json5` 与这一行要一起改成那台机器上的目录。

## 0. 前置：干净检出上先跑一次 `build-hap.mjs`

**前置**：`web/` 是随仓库 vendor 进来的上游树（T-01），`web/node_modules/` 不在版本库里，所以先跑一次 `node compatibility/build/build-hap.mjs`（它装依赖后出 HAP）；跑完这一次，`node compatibility/build/build-app.mjs` 才能工作。

**为什么**：`build-app.mjs` 只刷新页面 bundle 再打包，**不含 `pnpm install`**——ADR 0015 把装依赖这一步留在 `build-hap.mjs` 里（源码不用取：`web/` 随仓库来）。所以一个 `web/node_modules` 还没装好的检出，`build-app.mjs` 会在 bundle 那一步退出 1 并说明原因，它不会替你去安装。这不是缺陷，是刻意的分工：一条命令负责「把检出变成能构建的状态」，另一条负责「把它打成发布包」。

**不要**把装依赖那段逻辑抄进 `build-app.mjs`：两份「什么时候装依赖」就是两份迟早会漂移的答案，而这个仓库只养一份（HLD §7.7 把这一条列成刻意不做）。

## 1. 七步：从建应用到上传 `.app`

**顺序提示**：下面的编号是**你要拿到的七样东西、七次点击**。严格说第 4 步的 `.p12`（和用它生成的 `.csr`）是第 2 步的输入——每一步的「要准备什么」都会写明它依赖哪个更早的产物，所以照编号走可以，跳过去先做本地那一步也可以。

### 第一步 — 在 AGC 建应用

- **在哪做**：AGC（AppGallery Connect）后台 → 我的项目 → 添加应用（或在已有项目下新建应用）。
- **要准备什么**：已实名的华为开发者账号；包名 `com.leo50896.triliumnotes`（与 `AppScope/app.json5` 的 `bundleName` 逐字一致）；应用名称「Trilium 笔记」——中文系统与英文系统都是这一个名字，没有第二个叫法（与两份 `AppScope/resources/{base,zh_CN}/element/string.json` 的 `app_name` 一致，两份资源都写它；CRD 0005）；应用分类：一级「应用」、二级「效率」——AGC 页面没有「效率」时选最接近的「实用工具」（与 `docs/store/listing.md` 同一句话）；默认语言中文。
- **做完怎么确认**：AGC 的应用列表里出现这个应用，**包名一字不差**。包名建错之后 AGC 里改不回来，这一步值得多看一眼。

### 第二步 — 发布证书 `.cer`

- **在哪做**：AGC →「证书、APP ID 和 Profile」→ 证书管理 → 新增证书 → 证书类型选**发布证书**。
- **要准备什么**：一个 `.csr` 文件。AGC 要你**上传 CSR**，它签回来才是 `.cer`；CSR 是本地生成的：DevEco 的 Generate Key and CSR 一次给出 `.p12` 与 `.csr`，只用 keytool 的话则是**在同一个密钥库上跑两条命令**（先建库、再生成请求，见第 4 步）。命令把请求写成 `/home/wxl/huawei/developer_key/release/release.csr`（第 4 步那条 `-certreq` 就是这么写的）。**目录里现在那份不叫这个名字**：它由 DevEco 的 Generate Key and CSR 生成，实际文件名是 `/home/wxl/huawei/developer_key/release/triliium_key.csr`（`triliium` 里是三个 i，DevEco 的默认命名，敲错一个字母就找不到它）。`/home/wxl/huawei/developer_key/release/release.csr` 这个名字只有跑过第 4 步那条 `keytool -certreq` 才会有；两个名字指的是同一样东西——一个密钥库的证书请求，AGC 只读内容，不认文件名。
- **做完怎么确认**：证书管理列表里有一条**发布证书**，状态「有效」，旁边能下载 `.cer`；下载下来放在仓库外——本手册统一用 `/home/wxl/huawei/developer_key/release/release.cer`。`.cer` 是公钥证书，要守住的是 `.p12` 里的私钥。

### 第三步 — 发布 Profile `.p7b`

- **在哪做**：AGC →「证书、APP ID 和 Profile」→ Profile 管理 → 新增 Profile → 类型选**发布**。
- **要准备什么**：第 1 步建好的应用（包名）与第 2 步那张发布证书。
- **做完怎么确认**：Profile 列表里有一条**发布**类型的记录，绑的包名是 `com.leo50896.triliumnotes`、证书是刚建的那张；下载 `.p7b` 放在仓库外（`/home/wxl/huawei/developer_key/release/releaseRelease.p7b`）。发布 Profile 不带设备清单——它不是给手机装的，是随包提交给 AGC 的。

### 第四步 — 密钥库 `.p12`（和 `.csr`）

- **在哪做**：本机。DevEco Studio → Build → Generate Key and CSR（菜单文字随版本略有差别；也可以在 Project Structure → Signing Configs 里去掉「Automatically generate signature」后填那一组输入框）。不想开 DevEco 就用本仓库构建自己用的那个 JBR 里的 `keytool`（这台机器上是 `/home/wxl/deveco-studio/jbr/bin/keytool`，它已经在 `PATH` 里，所以下面直接写 `keytool`）：

  ```
  keytool -genkeypair -v -keyalg EC -groupname secp256r1 -validity 9125 -alias trilium_key -keystore /home/wxl/huawei/developer_key/release/trilium_key.p12 -storetype PKCS12
  ```

  （`JAVA_HOME` 就是 `<DevEco>/jbr`：`compatibility/build/toolchain.mjs` 把 `javaHome` 指到那儿，签名那一步也是用它。这台机器上是 `/home/wxl/deveco-studio/jbr`。）

  **第一条命令只写出 `.p12`，不写 `.csr`**。请求要在同一个密钥库上、用同一个别名再跑一条：

  ```
  keytool -certreq -v -alias trilium_key -keystore /home/wxl/huawei/developer_key/release/trilium_key.p12 -storetype PKCS12 -file /home/wxl/huawei/developer_key/release/release.csr
  ```

  也就是说：走 keytool 这条路时，「建库」和「生成证书请求」是**两条独立的命令**，不是一次操作的两个产物；DevEco 的 Generate Key and CSR 是把这两步合成一次点击。两条命令都指向同一个 `.p12`、同一个别名，否则第 2 步签回来的 `.cer` 对不上库里的私钥。
- **要准备什么**：两个口令（库口令、密钥口令，可以相同）、一个别名——本仓库两块用的都是 `trilium_key`，与 `build-profile.json5` 的 `keyAlias` 一致。**密钥必须是 EC**：`build-profile.json5` 的 `signAlg` 是 `SHA256withECDSA`，用 RSA 密钥签不了；`secp256r1` 就是 P-256。
- **做完怎么确认**：`keytool -list -v -keystore /home/wxl/huawei/developer_key/release/trilium_key.p12 -storetype PKCS12`（口令由它自己问）能列出那条别名，算法一栏是 `EC`；上一节第二条命令写的那个 `/home/wxl/huawei/developer_key/release/release.csr` 就在同一目录里，它就是第 2 步上传的那份请求。`.p12` 里是**私钥**，只放仓库外，任何情况下都不进 git。

### 第五步 — 把路径与加密串填进 `signingConfigs`

- **在哪做**：仓库根的 `build-profile.json5`（不是 `entry/build-profile.json5`）。它现在有**两块** `signingConfigs`：`default` 指向调试材料（`/home/wxl/huawei/developer_key/debug/debug.cer`、`/home/wxl/huawei/developer_key/debug/debugDebug.p7b`、`/home/wxl/huawei/developer_key/debug/trilium_key.p12`，别名 `trilium_key`），`release` 指向发布材料（`/home/wxl/huawei/developer_key/release/release.cer`、`/home/wxl/huawei/developer_key/release/releaseRelease.p7b`、`/home/wxl/huawei/developer_key/release/trilium_key.p12`，别名也是 `trilium_key`）。第 2、3、4 步拿到的三个文件，放的就是 `release` 这一块：

  ```json5
  "signingConfigs": [
    {
      "name": "default",
      "type": "HarmonyOS",
      "material": {
        "certpath": "/home/wxl/huawei/developer_key/debug/debug.cer",
        "keyAlias": "trilium_key",
        "keyPassword": "",   // 由 DevEco 写入加密串；本手册一律留空
        "profile": "/home/wxl/huawei/developer_key/debug/debugDebug.p7b",
        "signAlg": "SHA256withECDSA",
        "storeFile": "/home/wxl/huawei/developer_key/debug/trilium_key.p12",
        "storePassword": ""
      }
    },
    {
      "name": "release",
      "type": "HarmonyOS",
      "material": {
        "certpath": "/home/wxl/huawei/developer_key/release/release.cer",
        "keyAlias": "trilium_key",
        "keyPassword": "",   // 同上；这一块的口令串只对应它自己的 .p12
        "profile": "/home/wxl/huawei/developer_key/release/releaseRelease.p7b",
        "signAlg": "SHA256withECDSA",
        "storeFile": "/home/wxl/huawei/developer_key/release/trilium_key.p12",
        "storePassword": ""
      }
    }
  ]
  ```

  **签名用哪一块，由 `products` 决定**：`products` 指向 `"release"` 的那一行出发布包（AGC 要的 `.app`），指向 `"default"` 的那一行出调试签名的 HAP（装手机）。这两行**同时存在、各走各的**，谁也不用改成谁：`build-app.mjs` 自己带 `-p product=release`，`build-hap.mjs` 用 `-p product=default`。**出完包什么都不用改**；唯一的禁忌是**别把 `release` 产品那行改成 `default`**——那会让下一次出商店包用调试证书签，构建照样成功，到 AGC 才报（日志里只有一个签名步骤，它不会告诉你签错了证书）。

  整份复制 `build-profile.json5` 到仓库外仍是无害的保险，但**别再把它当成切换手段**：哪一行指向哪一块——`default` 那行 → 调试材料，`release` 那行 → 发布材料。两块并存之后，换签名不需要动 `release` 块里的任何值。
- **要准备什么**：第 2、3、4 步的三个发布文件已经在 `/home/wxl/huawei/developer_key/release/`；两个口令。**口令不要手写进这个文件**：在 DevEco 的 Signing Configs 面板里输一次，由它把加密串写回去——今天文件里那两块的口令值都是 `0000001A` 开头的十六进制串，DevEco 写的，不是明文；本手册的 snippet 里这两项留空就是这个原因。每一块的口令串只对应它自己的 `.p12`：两块的密钥库文件名相同、目录不同（`/home/wxl/huawei/developer_key/debug/trilium_key.p12` 与 `/home/wxl/huawei/developer_key/release/trilium_key.p12`），把一个块的口令串抄到另一个块里不会报错，只会在签名那一步失败。
- **做完怎么确认**：只看**非口令**的那几行，口令不要打到屏幕上（终端历史、截图、粘贴板都会留下它）：

  ```sh
  grep -n 'certpath\|profile\|storeFile\|keyAlias\|signAlg\|signingConfig' build-profile.json5
  grep -c 'Password": "0000001A' build-profile.json5     # 应当是 4
  ```

  `release` 那块的 `certpath` / `profile` / `storeFile` 都指向 `/home/wxl/huawei/developer_key/release/` 下那三个文件（`ls` 三个都在），`keyAlias` 是 `trilium_key`，`signAlg` 仍是 `SHA256withECDSA`，`release` 产品那行的 `signingConfig` 是 `release`。口令**只数个数**：`grep -c` 应当是 **4**（两块各两个），它只说明四个值都在、都带着 DevEco 的加密前缀。**非空、且以 `0000001A` 开头，才说明是 DevEco 写回去的加密串**；看到明文口令就停下，让 DevEco 在 Signing Configs 面板里重写一遍，别手抄。那几个值里任何一个错了，构建照样成功，只是签出来的包用的是另一块——日志里只有一个签名步骤，它不会告诉你签错了证书。出完包**什么都不用改**：`default` 那一行始终调试签名、`release` 那一行始终发布签名，`git diff build-profile.json5` 应该是空的。

### 第六步 — 出包：`node compatibility/build/build-app.mjs`

```
node compatibility/build/build-app.mjs
```

- **在哪做**：仓库根，bash（这台机器是 Linux）。
- **要准备什么**：第 5 步填好的 `build-profile.json5`；上游源码与 `node_modules` 在位（不在就先做第 0 节）。只改了 ArkTS 侧、没动页面时加 `--skip-bundle` 能省一次 vite 打包；**页面变了就必须让它刷 bundle**，否则包里是旧的页面，而日志看不出区别。
- **做完怎么确认**：退出码 0，末三行是 `build-app: APP` / `build-app: HAP` / `build-app: sha256`。`.app` 落在 `build/outputs/release/`（实测名 `Trilium_Harmony_web-release-signed.app`；产品名 `release` 决定这个目录，2026-11-30 起），把路径和 sha256 抄下来；再让包自己受一次检：

  ```
  node compatibility/build/inspect-package.mjs build/outputs/release/Trilium_Harmony_web-release-signed.app
  ```

  这份手册 2026-11 是在 Windows 上写的，那时同一个目录写作 `build\outputs\release\`；这台机器上 shell 是 bash，路径一律用正斜杠，反斜杠在 bash 里不是分隔符，照抄旧写法会找不到文件。

  退出码 0 = 六条全过（`debug:false`、`label` 非空、`bundleType:"app"`、API Level ≥ 10、`.app` 与包内 HAP 两个体积都 ≤ 4 GiB）。这条命令只读产物、不跑构建，一秒就完。**不需要再手工改 `build-profile.json5`**：产品 `default` 用调试签名（装手机）、`release` 用发布签名（出 `.app`），`build-app.mjs` 自己走 `-p product=release`。

### 第七步 — 上传 `.app`

- **在哪做**：AGC → 应用 → 上传（版本/包管理）→ 选刚出的那个 `.app`。
- **要准备什么**：`.app` 一个文件（不是 `.hap`，也不是把 HAP 改个后缀）；`AppScope/app.json5` 里 `versionName` 是 `1.0.5`、`versionCode` 是 `4`（AGC 按 `versionCode` 判断是不是新版本，下次上传要把它加一）；第 2、3 步的证书与 Profile **不用另外上传**——签名已经落在包里（`SignApp` 那一步）。
- **做完怎么确认**：AGC 显示包已上传、版本与 `1.0.5` / `4` 一致；接着它跑**合法性检测**与上架自检，结果就在那一页。这两项过不过，本手册不承诺：`.app` 本身装不到手机上（见下一节），所以这里没有「先装一下试试」这种确认方式。

## 2. 调试签名与发布签名差在哪

| | 调试签名（今天装在你手机上的） | 发布签名（这份手册做出来的） |
|---|---|---|
| 证书从哪来 | DevEco 在本机自己生成 | AGC 签发，绑包名，要先交 `.csr` 申请 |
| Profile 从哪来 | DevEco 生成，只够装本机的开发设备 | AGC 签发，发布类型，不带设备清单 |
| 包里的 `appProvisionType` | `debug`（`bm dump` 实测） | 本手册不写死；你的证书下来后按同一方法自己读 |
| 怎么装到手机 | `hdc install -r entry/build/default/outputs/default/entry-default-signed.hap` | 不装：`.app` 交给 AGC |
| 能不能上架 | 不能 | 上传之后由合法性检测回答 |
| 改了它会影响谁 | — | 只影响 `signingConfigs.release` 与产品 `release`；产品 `default` 仍用调试签名（装手机） |

一句话：调试签名解决「我能在这台机器上跑起来」；发布签名解决「这个包**有资格**被应用市场审」——收不收，仍然只有上传之后的合法性检测能回答。两者不是同一张证书的两种用法，是两套材料。

## 3. `.app` 不能侧载：`code:9568320`

```
$ hdc -t 8AZUT26915005580 install -r build/outputs/release/Trilium_Harmony_web-release-signed.app
… msg:error: failed to install bundle. code:9568320 error: no signature file.
```

`.app` 是**包**，不是安装单元：手机上装的是**调试构建的**另一份 HAP（`hdc install -r entry/build/default/outputs/default/entry-default-signed.hap`）；`.app` 里装的是**发布构建**的那份（`entry/build/release/outputs/default/`）。这条报错照实记，**不是失败**——`.app` 的去处是 AGC。

## 4. 设备上验过的 HAP 与上传的 `.app` 里的 HAP 不是同一个文件

这两个文件来自**两条命令**，不是同一次构建：手机装的那个是 `build-hap.mjs` 的**调试构建**（`-p product=default`，调试证书），`.app` 里层是 `build-app.mjs` 的**发布构建**（`-p product=release`）。两条命令各有自己的输出目录：调试 HAP 在 `entry/build/default/outputs/default/`，打包那一次的 HAP 在 `entry/build/release/outputs/default/`。

1.0.4 这一轮（2026-12-06）的两个读数：

| 文件 | 体积（字节） | 它是什么 |
|---|---|---|
| `entry/build/default/outputs/default/entry-default-signed.hap` | 122,551,853 | 你 `hdc install` 的那份：调试构建签出来的 |
| `.app` 里的 `entry-default.hap` | 121,993,710 | 打包时装进去的那份：`PackageApp` 装的是 `SignHap` **之前**的产物，未签名 |

两个数差 **558,143 字节**。1.0.3 那次量到的是 `111,842,982` 与 `111,796,576`（差 46,406 字节）。这些数每次构建都会变，**只有同一次构建的产物之间才可能相等**，别拿上一次的数去对这一次的包。

也就是说：手机上跑过的那个 HAP，与上传的 `.app` 里那份，连字节都不一样。这一轮量到的差别是：包内条目 **3079 条对 3077 条**——多出来的两条只有调试那份有（HAP 里那两个条目：`.pages.info` 与源码映射表 `sourceMaps.map`）；`pack.info` 也不同（530 字节对 762 字节）；逐文件哈希全不同。**「在我手机上试用过」证明不了「包里那份被验过」**——包这一侧能自动判的只有 `inspect-package.mjs` 的六条，能不能被收下只有上传后的合法性检测能回答。

## 5. 这份手册为什么一个秘密都没有

- **没有 `PRIVATE KEY`**：`.p12` 只放在 `/home/wxl/huawei/developer_key/release/`，本文件只写它的路径。 `.csr` 里是公钥，`.cer` 是签回来的公钥证书，这两个可以传，但也没必要进 git。
- **两个口令不写值**：本文件里 `storePassword` / `keyPassword` 是空串；真实值是 DevEco 写出来的加密串，落在 `build-profile.json5`（今天仓库里那份调试配置就是这样，以 `0000001A` 开头）。所以别手抄、别手写口令。
- **没有一段 base64 / 十六进制长块**：本文件没有抄任何证书、签名、摘要或口令串。
- 仓库有远端，所以这四条是硬条件，不是习惯。
