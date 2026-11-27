# 发布签名手册：从「还没有证书」到「AGC 收下 `.app`」

- 读它的人：你。今天这台机器上的 HAP 是**调试签名**的（`bm dump -n com.leo50896.triliumnotes` 读到的 `appProvisionType` 是 `debug`——这个字段写在包里，说的就是「这份包拿哪种证书签的」），发布证书、发布 Profile、发布密钥库**一样都还没有**。所以下面每一步都写清**这个文件从哪来**，不假设它已经在某处。
- 它要你改的仓库文件只有 `build-profile.json5`（第 5 步，出完包换回调试那一份）；它不跑构建、不生成素材。
- 一处前置：干净检出上先跑一次 `build-hap.mjs`（第 0 节）。
- 包里到底能不能被收下，只有上传之后 AGC 的合法性检测能回答；本手册不替你保证。
- AGC 的菜单文字会随改版调整（下面是 2026-11 的界面）；名字对不上时，按「证书、APP ID 和 Profile」这个入口找。

- **路径说明**：本机现在的两块都在 `D:/developer_key/` 下——调试 `D:/developer_key/debug/`（`D:/developer_key/debug/debug.cer`、`D:/developer_key/debug/debugDebug.p7b`、`D:/developer_key/debug/trilium_key.p12`），发布 `D:/developer_key/release/`（`D:/developer_key/release/release.cer`、`D:/developer_key/release/releaseRelease.p7b`、`D:/developer_key/release/trilium_key.p12`）。这两处就是下面提到的路径，它们也都写在仓库根的 `build-profile.json5` 里。

## 0. 前置：干净检出上先跑一次 `build-hap.mjs`

**前置**：一份干净检出的上游树里还没有 `node_modules`（`.gitignore` 把 `Trilium-0.107.0/` 整棵树挡在版本库外），所以先跑一次 `node compatibility/build/build-hap.mjs`——它取上游源码、跑一次 `pnpm install`（`--frozen-lockfile`）、再出 HAP；跑完这一次，`node compatibility/build/build-app.mjs` 才能工作。第二次构建会看到源码与依赖都在，跳过这两步，不再联网。

**为什么**：`build-app.mjs` 只刷新页面 bundle 再打包，**不含取源与 `pnpm install`**——ADR 0015 把这两步留在 `build-hap.mjs` 里。所以一个没有上游 `node_modules` 的检出，`build-app.mjs` 会在 bundle 那一步退出 1 并说明原因，它不会替你去下载或安装。这不是缺陷，是刻意的分工：一条命令负责「把检出变成能构建的状态」，另一条负责「把它打成发布包」。

**不要**把取源与安装那段逻辑抄进 `build-app.mjs`：两份「什么时候取源、什么时候装依赖」就是两份迟早会漂移的答案，而这个仓库只养一份（HLD §7.7 把这一条列成刻意不做）。

## 1. 七步：从建应用到上传 `.app`

**顺序提示**：下面的编号是**你要拿到的七样东西、七次点击**。严格说第 4 步的 `.p12`（和用它生成的 `.csr`）是第 2 步的输入——每一步的「要准备什么」都会写明它依赖哪个更早的产物，所以照编号走可以，跳过去先做本地那一步也可以。

### 第一步 — 在 AGC 建应用

- **在哪做**：AGC（AppGallery Connect）后台 → 我的项目 → 添加应用（或在已有项目下新建应用）。
- **要准备什么**：已实名的华为开发者账号；包名 `com.leo50896.triliumnotes`（与 `AppScope/app.json5` 的 `bundleName` 逐字一致）；应用名称「Trilium 笔记」——中文系统与英文系统都是这一个名字，没有第二个叫法（与两份 `AppScope/resources/{base,zh_CN}/element/string.json` 的 `app_name` 一致，两份资源都写它；CRD 0005）；应用分类：一级「应用」、二级「效率」——AGC 页面没有「效率」时选最接近的「实用工具」（与 `docs/store/listing.md` 同一句话）；默认语言中文。
- **做完怎么确认**：AGC 的应用列表里出现这个应用，**包名一字不差**。包名建错之后 AGC 里改不回来，这一步值得多看一眼。

### 第二步 — 发布证书 `.cer`

- **在哪做**：AGC →「证书、APP ID 和 Profile」→ 证书管理 → 新增证书 → 证书类型选**发布证书**。
- **要准备什么**：一个 `.csr` 文件。AGC 要你**上传 CSR**，它签回来才是 `.cer`；CSR 是本地生成的：DevEco 的 Generate Key and CSR 一次给出 `.p12` 与 `.csr`，只用 keytool 的话则是**在同一个密钥库上跑两条命令**（先建库、再生成请求，见第 4 步）。文件名落在 `D:/developer_key/release/release.csr`（第 4 步那条 `-certreq` 就是这么写的）。
- **做完怎么确认**：证书管理列表里有一条**发布证书**，状态「有效」，旁边能下载 `.cer`；下载下来放在仓库外——本手册统一用 `D:/developer_key/release/release.cer`。`.cer` 是公钥证书，要守住的是 `.p12` 里的私钥。

### 第三步 — 发布 Profile `.p7b`

- **在哪做**：AGC →「证书、APP ID 和 Profile」→ Profile 管理 → 新增 Profile → 类型选**发布**。
- **要准备什么**：第 1 步建好的应用（包名）与第 2 步那张发布证书。
- **做完怎么确认**：Profile 列表里有一条**发布**类型的记录，绑的包名是 `com.leo50896.triliumnotes`、证书是刚建的那张；下载 `.p7b` 放在仓库外（`D:/developer_key/release/releaseRelease.p7b`）。发布 Profile 不带设备清单——它不是给手机装的，是随包提交给 AGC 的。

### 第四步 — 密钥库 `.p12`（和 `.csr`）

- **在哪做**：本机。DevEco Studio → Build → Generate Key and CSR（菜单文字随版本略有差别；也可以在 Project Structure → Signing Configs 里去掉「Automatically generate signature」后填那一组输入框）。不想开 DevEco 就用本仓库构建自己用的那个 JBR：

  ```
  "D:\Huawei\DevEco Studio\jbr\bin\keytool.exe" -genkeypair -v -keyalg EC -groupname secp256r1 -validity 9125 -alias trilium_key -keystore D:\developer_key\release\trilium_key.p12 -storetype PKCS12
  ```

  （`JAVA_HOME` 就是 `<DevEco>/jbr`：`compatibility/build/toolchain.mjs` 把 `javaHome` 指到那儿，签名那一步也是用它。）

  **第一条命令只写出 `.p12`，不写 `.csr`**。请求要在同一个密钥库上、用同一个别名再跑一条：

  ```
  "D:\Huawei\DevEco Studio\jbr\bin\keytool.exe" -certreq -v -alias trilium_key -keystore D:\developer_key\release\trilium_key.p12 -storetype PKCS12 -file D:\developer_key\release\release.csr
  ```

  也就是说：走 keytool 这条路时，「建库」和「生成证书请求」是**两条独立的命令**，不是一次操作的两个产物；DevEco 的 Generate Key and CSR 是把这两步合成一次点击。两条命令都指向同一个 `.p12`、同一个别名，否则第 2 步签回来的 `.cer` 对不上库里的私钥。
- **要准备什么**：两个口令（库口令、密钥口令，可以相同）、一个别名——本仓库两块用的都是 `trilium_key`，与 `build-profile.json5` 的 `keyAlias` 一致。**密钥必须是 EC**：`build-profile.json5` 的 `signAlg` 是 `SHA256withECDSA`，用 RSA 密钥签不了；`secp256r1` 就是 P-256。
- **做完怎么确认**：`keytool -list -v -keystore D:\developer_key\release\trilium_key.p12 -storetype PKCS12` 能列出那条别名，算法一栏是 `EC`；`Test-Path D:\developer_key\release\release.csr` 为 `True`，它就是第 2 步传上去那份请求。`.p12` 里是**私钥**，只放仓库外，任何情况下都不进 git。

### 第五步 — 把路径与加密串填进 `signingConfigs`

- **在哪做**：仓库根的 `build-profile.json5`（不是 `entry/build-profile.json5`）。它现在有**两块** `signingConfigs`：`default` 指向调试材料（`D:/developer_key/debug/debug.cer`、`D:/developer_key/debug/debugDebug.p7b`、`D:/developer_key/debug/trilium_key.p12`，别名 `trilium_key`），`release` 指向发布材料（`D:/developer_key/release/release.cer`、`D:/developer_key/release/releaseRelease.p7b`、`D:/developer_key/release/trilium_key.p12`，别名也是 `trilium_key`）。第 2、3、4 步拿到的三个文件，放的就是 `release` 这一块：

  ```json5
  "signingConfigs": [
    {
      "name": "default",
      "type": "HarmonyOS",
      "material": {
        "certpath": "D:/developer_key/debug/debug.cer",
        "keyAlias": "trilium_key",
        "keyPassword": "",   // 由 DevEco 写入加密串；本手册一律留空
        "profile": "D:/developer_key/debug/debugDebug.p7b",
        "signAlg": "SHA256withECDSA",
        "storeFile": "D:/developer_key/debug/trilium_key.p12",
        "storePassword": ""
      }
    },
    {
      "name": "release",
      "type": "HarmonyOS",
      "material": {
        "certpath": "D:/developer_key/release/release.cer",
        "keyAlias": "trilium_key",
        "keyPassword": "",   // 同上；这一块的口令串只对应它自己的 .p12
        "profile": "D:/developer_key/release/releaseRelease.p7b",
        "signAlg": "SHA256withECDSA",
        "storeFile": "D:/developer_key/release/trilium_key.p12",
        "storePassword": ""
      }
    }
  ]
  ```

  **签名用哪一块，由 `products` 决定**：`products` 指向 `"release"`，签出来的就是发布包；指向 `"default"`，签出来的就是调试签名的 HAP。两块同时留在文件里不冲突，切换只改 `"products"` 里那一行的 `"signingConfig"`——**出商店包时它必须是 `"release"`**（今天已经是），**出完包改回 `"default"`** 再用调试签名构建手机上的那个 HAP。

  整份复制 `build-profile.json5` 到仓库外仍是无害的保险，但**别再把它当成切换手段**：真正决定签名的是 `products` 里那一行。两块并存之后，换签名不需要动 `release` 块里的任何值。
- **要准备什么**：第 2、3、4 步的三个发布文件已经在 `D:/developer_key/release/`；两个口令。**口令不要手写进这个文件**：在 DevEco 的 Signing Configs 面板里输一次，由它把加密串写回去——今天文件里那两块的口令值都是 `0000001A` 开头的十六进制串，DevEco 写的，不是明文；本手册的 snippet 里这两项留空就是这个原因。每一块的口令串只对应它自己的 `.p12`：两块的密钥库文件名相同、目录不同（`D:/developer_key/debug/trilium_key.p12` 与 `D:/developer_key/release/trilium_key.p12`），把一个块的口令串抄到另一个块里不会报错，只会在签名那一步失败。
- **做完怎么确认**：`Get-Content build-profile.json5`：`release` 那块的 `certpath` / `profile` / `storeFile` 都指向 `D:/developer_key/release/` 下那三个文件，`Test-Path` 三个都 `True`；`keyAlias` 是 `trilium_key`；`signAlg` 仍是 `SHA256withECDSA`；这一块的两个口令串**非空**（非空就说明 DevEco 已经把它们写成了加密串——今天两块里的值都以 `0000001A` 开头，发布这两个不保证是这个前缀）；最后看 `"products"` 那行的 `"signingConfig"` 是不是 `"release"`。这个值错了，构建照样成功，只是签出来的包用的是另一块——日志里只有一个签名步骤，它不会告诉你签错了证书。出完包把 `"signingConfig"` 改回 `"default"`，并确认 `default` 那块的 `certpath` / `profile` / `storeFile` 仍是 `D:/developer_key/debug/debug.cer` / `D:/developer_key/debug/debugDebug.p7b` / `D:/developer_key/debug/trilium_key.p12`：手机上的调试 HAP 靠它签，改回来只动那一行。

### 第六步 — 出包：`node compatibility/build/build-app.mjs`

```
node compatibility/build/build-app.mjs
```

- **在哪做**：仓库根，PowerShell 或 cmd。
- **要准备什么**：第 5 步填好的 `build-profile.json5`；上游源码与 `node_modules` 在位（不在就先做第 0 节）。只改了 ArkTS 侧、没动页面时加 `--skip-bundle` 能省一次 vite 打包；**页面变了就必须让它刷 bundle**，否则包里是旧的页面，而日志看不出区别。
- **做完怎么确认**：退出码 0，末三行是 `build-app: APP` / `build-app: HAP` / `build-app: sha256`。`.app` 落在 `build\outputs\default\`（实测名 `Trilium_Harmony_web-default-signed.app`），把路径和 sha256 抄下来；再让包自己受一次检：

  ```
  node compatibility/build/inspect-package.mjs build\outputs\default\Trilium_Harmony_web-default-signed.app
  ```

  退出码 0 = 六条全过（`debug:false`、`label` 非空、`bundleType:"app"`、API Level ≥ 10、`.app` 与包内 HAP 两个体积都 ≤ 4 GiB）。这条命令只读产物、不跑构建，一秒就完。出了包就把 `build-profile.json5` 换回调试那一份。

### 第七步 — 上传 `.app`

- **在哪做**：AGC → 应用 → 上传（版本/包管理）→ 选刚出的那个 `.app`。
- **要准备什么**：`.app` 一个文件（不是 `.hap`，也不是把 HAP 改个后缀）；`AppScope/app.json5` 里 `versionName` 是 `1.0.0`、`versionCode` 是 `1`（AGC 按 `versionCode` 判断是不是新版本，下次上传要把它加一）；第 2、3 步的证书与 Profile **不用另外上传**——签名已经落在包里（`SignApp` 那一步）。
- **做完怎么确认**：AGC 显示包已上传、版本与 `1.0.0` / `1` 一致；接着它跑**合法性检测**与上架自检，结果就在那一页。这两项过不过，本手册不承诺：`.app` 本身装不到手机上（见下一节），所以这里没有「先装一下试试」这种确认方式。

## 2. 调试签名与发布签名差在哪

| | 调试签名（今天装在你手机上的） | 发布签名（这份手册做出来的） |
|---|---|---|
| 证书从哪来 | DevEco 在本机自己生成 | AGC 签发，绑包名，要先交 `.csr` 申请 |
| Profile 从哪来 | DevEco 生成，只够装本机的开发设备 | AGC 签发，发布类型，不带设备清单 |
| 包里的 `appProvisionType` | `debug`（`bm dump` 实测） | 本手册不写死；你的证书下来后按同一方法自己读 |
| 怎么装到手机 | `hdc install -r entry\build\default\outputs\default\entry-default-signed.hap` | 不装：`.app` 交给 AGC |
| 能不能上架 | 不能 | 上传之后由合法性检测回答 |
| 改了它会影响谁 | — | 只影响 `signingConfigs` 里的那七项；`products` 仍指向 `"default"` |

一句话：调试签名解决「我能在这台机器上跑起来」；发布签名解决「这个包**有资格**被应用市场审」——收不收，仍然只有上传之后的合法性检测能回答。两者不是同一张证书的两种用法，是两套材料。

## 3. `.app` 不能侧载：`code:9568320`

```
PS> hdc -t 8AZUT26915005580 install -r build\outputs\default\Trilium_Harmony_web-default-signed.app
… msg:error: failed to install bundle. code:9568320 error: no signature file.
```

`.app` 是**包**，不是安装单元：手机上装的是它里面的 HAP（`hdc install -r entry\build\default\outputs\default\entry-default-signed.hap`）。这条报错照实记，**不是失败**——`.app` 的去处是 AGC。

## 4. 设备上验过的 HAP 与上传的 `.app` 里的 HAP 不是同一个文件

同一次构建的两个读数（只有同一次构建内才可比；换一次构建，几个数都会变）：

| 文件 | 体积（字节） | 它是什么 |
|---|---|---|
| `entry-default-signed.hap` | 111,842,982 | 你 `hdc install` 的那份，比另一份多一个 `.pages.info` 条目 |
| `.app` 里的 `entry-default.hap` | 111,796,576 | 未签名的那份：`PackageApp` 装进去的是 `SignHap` **之前**的产物，`pack.info` 也不同 |

也就是说：手机上跑过的那个 HAP，与上传的 `.app` 里那份，连字节都不一样（体积差 46,406 字节、条目差一条、`pack.info` 差 243 字节、哈希全不同）。**「在我手机上试用过」证明不了「包里那份被验过」**——包这一侧能自动判的只有 `inspect-package.mjs` 的六条，能不能被收下只有上传后的合法性检测能回答。

## 5. 这份手册为什么一个秘密都没有

- **没有 `PRIVATE KEY`**：`.p12` 只放在 `D:/developer_key/release/`，本文件只写它的路径。 `.csr` 里是公钥，`.cer` 是签回来的公钥证书，这两个可以传，但也没必要进 git。
- **两个口令不写值**：本文件里 `storePassword` / `keyPassword` 是空串；真实值是 DevEco 写出来的加密串，落在 `build-profile.json5`（今天仓库里那份调试配置就是这样，以 `0000001A` 开头）。所以别手抄、别手写口令。
- **没有一段 base64 / 十六进制长块**：本文件没有抄任何证书、签名、摘要或口令串。
- 仓库有远端，所以这四条是硬条件，不是习惯。
