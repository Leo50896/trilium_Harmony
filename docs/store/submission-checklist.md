# AGC 提交清单（AGC = AppGallery Connect，华为应用市场的应用后台）：从材料到「提交审核」

- 版本：1.0.6
- 应用名：`Trilium 笔记`
- 名字只有一个，对任何系统语言都是它（CRD 0005）：两份 `string.json` 的 `app_name` 都是这个中文名，英文系统回退到 `base` 时显示的也是它。AGC 的表单若按语言分栏填名称，中英两栏都填这一个。
- 包名：`com.leo50896.triliumnotes`
- 读它的人：你。每一步都是你在 AGC 或本机上的一次点击；写着「我」的地方，指的是这个交付里已经准备好的东西（命令、文件、正文）。
- 这份清单不替你保证审核通过：合法性检测、上架自检与人工审核，都是上传之后才回答的事。
- AGC 的菜单文字会随改版调整：这份清单按 **2026-11 的界面**写。第 ②③⑤⑦⑧⑨⑪⑫ 步里的菜单路径，本仓库核实不到；名字对不上时，按它要你填的东西去找同一个入口（与 `docs/store/signing.md` 开头那条注意事项同一个办法）。

## 现状：材料在哪，哪些还没有

| 材料 | 在哪 | 现在什么状态 |
|---|---|---|
| 市场文案（名称、一句话简介、完整介绍、关键词、分类） | `docs/store/listing.md` | 齐，可照抄 |
| 隐私标签答案 | `docs/store/listing.md` 最后一节 | 齐，可照抄 |
| 截图清单与缩放裁切命令 | `docs/store/screenshots.md` | 清单齐；**三张图已拍好**（`docs/store/screenshots/01-tree.png`、`docs/store/screenshots/02-note.png`、`docs/store/screenshots/03-about.png`，各 1080×1920）；其中 `docs/store/screenshots/03-about.png` 仍是 `1.0.5` 那一轮拍的，**重拍成 `1.0.6` 之前不许上传**（重拍记为 `not run — 环境`，见 `docs/store/screenshots.md` §1） |
| 发布签名手册（建应用 → 上传，七步） | `docs/store/signing.md` | 齐，可照做 |
| AGPL 对应源码的获取说明 | `docs/store/source-offer.md` | 齐；公开地址已定：`https://github.com/Leo50896/trilium_Harmony`（阻塞项 1 已勾掉） |
| 隐私政策正文与静态 HTML | `docs/store/privacy-policy.html` | 正文齐（早先那句「不提供导出」已改正，见第 ⑧ 步）；**已发布**：`https://leo50896.github.io/trilium_Harmony/store/privacy-policy.html`（阻塞项 4 已勾掉），剩下的动作是把这个地址填进 AGC |
| 应用图标（市场用，216×216 与 1024×1024 各一份） | `docs/store/icon-216.png`、`docs/store/icon-1024.png` | 齐。**两份都是 RGB、不带 alpha 通道**（2026-11-29 按审核退回改，见下面那段）；传哪一份看 AGC 图标栏写的尺寸 |
| 发布包 | `build/outputs/release/Trilium_Harmony_web-release-signed.app` | 你出包之后才有，命令在第 ④ 步 |
| 提交清单（本文件） | `docs/store/submission-checklist.md` | 齐 |
| 收费模式（免费下载、无试用） | `docs/store/pricing.md` | 齐；2026-12-06 定为**免费下载**、无试用、无应用内购买、无订阅，AGC 里选「免费」 |

**三张图已经在仓库里**：`docs/store/screenshots/01-tree.png`、`docs/store/screenshots/02-note.png`、`docs/store/screenshots/03-about.png`，各 1080×1920，拍法与裁切命令记在 `docs/store/screenshots.md`。**另两张直接上传，`03-about.png` 先重拍**：它仍是 `1.0.5` 那一轮拍的（图上「版本」那一行是 `1.0.5`），重拍成 `1.0.6` 之前**不许**上传到 AGC——本机没有鸿蒙 SDK、也没有连设备，重拍记为 `not run — 环境`，见 `docs/store/screenshots.md` §1。**重拍不是可选项，是前置条件**：AGC 的截图规格是 **3–10 张**（见 `docs/store/screenshots.md` 开头的目标规格），只有两张能传就不够数——`03-about.png` 重拍成 `1.0.6` 之前，第 ⑦ 步的自检项不会全绿，第 ⑪ 步也交不上去；重拍完再往下走。

**应用图标：传哪一份，以及怎么复核「不带透明通道」**（2026-11-29 收到审核退回「提审页上传的图标存在透明背景」之后重做，CRD 0006）。

- 图标栏写 **216×216** 就传 `docs/store/icon-216.png`；写 **1024×1024** 就传 `docs/store/icon-1024.png`。两张是**同一张画**（1024 等比缩到 216），选哪份都不会与另一处不一致；包里那个 `AppScope/resources/base/media/app_icon.png` 与 `icon-216.png` 是同一张画（今天连字节都相同）。
- **两份都不带 alpha 通道**：它们是 PNG **颜色类型 2（8 位 RGB）**。上一版 `icon-1024.png` 是颜色类型 6（RGBA）——像素全不透明，但文件里有 alpha 通道，审核就是这么读成「透明背景」的。
- 想自己复核（或把读数贴进复核意见里）就跑这一条，看 **`icon-1024.png` / `icon-216.png` 那两行**的 `colorType=2`（命令一共打 **七行**：前景层、启动图、背景、两张市场图、包内图标、`layered_image.json`——前三行里 `foreground.png` 与 `startIcon.png` 是 6，那是正常的）：
  ```
  node compatibility/build/build-icons.mjs --check
  ```
  它会逐行打印每个图标的尺寸、`colorType` 与 sha256。**每行那个 sha256 是文件字节的 sha256**（不是解码后像素的），想拿它去对文件完整性可以直接比。**容器一变它自己就会退出 1**：若某份图标的颜色类型与它该有的不一致（例如被编辑器另存回了带 alpha 通道的 RGBA），命令会打印一行 `FAIL … is colour type 6, the derivation is 2 …` 并返回非零，不用靠你人眼去数。`foreground.png` 与 `startIcon.png` 仍是 `colorType=6`——那是分层图标的前景层与启动窗口图，系统把它们叠在纯色背景层与主题底色上，不是市场图标，也不上传（理由在 ADR 0021）。**不要**为了「统一」把这两份也改成 2：那会把分层图标的前景拍平，正是 ADR 0021 选项 (c) 要另开一次 CRD 才做的事。

## 阻塞项

下面四项：勾掉它们各自需要一件仓库之外的东西——一个已经定下的公开地址、AGC 里那个已经建好的应用、AGC 签发的发布证书、一个已经发布出去的页面。**四条今天都已经勾掉**，每条都写着凭它勾掉的是什么；凭据一变就把那条重新打开，别带着一条已经不成立的勾去上传（那得到的是「材料不齐」，不是「已提交」）。

- [x] **AGPL 地址已填**（且不是上游地址）——用户已定：`APP_META.agplSourceUrl` 是 `https://github.com/Leo50896/trilium_Harmony`，这是**这一份**构建自己的公开仓库，不是上游那个未修改的项目。这个地址只有一处定义（那个字段），`docs/store/source-offer.md` 第一节显示的是同一个字符串；换地址要动哪几处、许可段什么时候要重新生成，本文最后一节写着。
- [x] **名称可用性已查**——`Trilium 笔记` 没有被占用：这个应用在 1.0.3 那次就已经在 AGC 建好并递交过，应用名就是它自己，用不着再查、也用不着改名（第 ① 步那时做过）。改名会牵动图标文案、隐私政策正文与电子版权证书，所以那时它排在一切之前。
- [x] **发布证书已就位**——发布证书 `.cer`、发布 Profile `.p7b`、密钥库 `.p12` 三样都在这台机器上的 `/home/wxl/huawei/developer_key/release/` 里，仓库根的 `build-profile.json5` 中 `release` 那一块就指向它们，第 ③ 步。手机里那个调试签名的 HAP（`bm dump` 读到的 `appProvisionType` 是 `debug`）用的是另一套材料，与这一条无关。
- [x] **隐私政策已发布到公开地址**——`docs/store/privacy-policy.html` 现在发布在 `https://leo50896.github.io/trilium_Harmony/store/privacy-policy.html`（GitHub Pages，从公开仓库同一路径提供；2026-11-27 核过：HTTP 200，4132 字节，与仓库里那份 HTML 逐字节相同）。剩下的动作只有把这个地址填进 AGC 的「隐私声明」，见第 ⑧ 步。

## 这次是修改后的重新提交

`1.0.3` 递交到 AGC 之后被退回，退回的两条是：**提审页上传的图标存在透明背景**，以及审核点了两处桌面端入口后报**「与服务器通讯错误」**。所以 `1.0.3` **从未上架**：外面没有装过它的用户，也没有人为这个应用付过钱。这一次是同一款应用的**修改后的重新提交**——不是从零建应用，也不是给一个已上架的应用发新版。

- **第 ⑫ 步要在第 ⑪ 步之前完成**：⑪ 提交审核要求这个版本的收费模式已经设成免费，先把 ⑫ 设完再提交。
- **①②③ 已经在 1.0.3 那次做完**：应用已在 AGC 建好（包名 `com.leo50896.triliumnotes`，名称 `Trilium 笔记`）、发布证书与 Profile 已签发、密钥库已在本机。这三步这一次不用重做；只有换账号、换包名或换证书时才回去。
- **本次要走的是**：④ 出包 → ⑤ 上传 `.app` → ⑥ 合法性检测 → ⑦ 上架自检 → ⑧ 隐私声明与隐私标签（隐私声明没变就只核对地址填对，隐私标签仍要逐条核对）→ **⑫ 收费模式（必须在 ⑪ 之前）** → ⑪ 提交审核。
- ⑨ 备案与 ⑩ 电子版权证书是主体侧的办事流程，本仓库看不到它们的状态：1.0.3 那次办下来过的话这一次不用重办，没办过就照原样做。

## 十二步：照顺序做

### ① 名称可用性

- **谁做**：你
- **在哪做**：两处可以先看：应用市场的搜索框里搜一次 `Trilium 笔记`，看有没有同名应用；AGC 创建应用的第一步会让你填应用名称，名称不通过就建不下去。
- **要准备什么**：已实名的华为开发者账号；一个备选名，万一被占用。
- **做完怎么确认**：AGC 放行 `Trilium 笔记`，或者明确告诉你已被占用。被占用就停下来先决定改不改名，再回来从第 ② 步继续——不要在占用未定的情况下建应用。
- **这一步在 1.0.3 那次已经做完**：AGC 里那个应用就叫 `Trilium 笔记`，名称当时已经通过。只有改名或换账号时才重做；「阻塞项」那一条已经勾掉。

### ② 建应用

- **谁做**：你
- **在哪做**：AGC → 我的项目 → 添加应用。
- **要准备什么**：包名 `com.leo50896.triliumnotes`，与 `AppScope/app.json5` 的 `bundleName` 逐字一致（建错之后改不回来）；应用名 `Trilium 笔记`，与两份 `string.json` 的 `app_name` 逐字一致（`base` 也是中文，CRD 0005）；默认语言中文；分类按 `docs/store/listing.md` 的「应用分类」一节点选（没有「效率」就选「实用工具」）。
- **做完怎么确认**：应用列表里出现这个应用，包名一字不差。

### ③ 证书与 Profile

- **谁做**：你
- **在哪做**：AGC →「证书、APP ID 和 Profile」→ 证书管理（发布证书 `.cer`）、Profile 管理（发布 Profile `.p7b`）；密钥库 `.p12` 在本机生成（DevEco Studio → Build → Generate Key and CSR，或用构建自己用的那个 JBR 里的 `keytool`）。
- **要准备什么**：一个 `.csr`（本地生成；DevEco 的 Generate Key and CSR 一次点击就给出 `.p12` 与 `.csr`，走 keytool 则是两条命令，见 `docs/store/signing.md` 第 4 步）；两个口令；一个别名（与 `build-profile.json5` 的 `keyAlias` 一致：`trilium_key`）。密钥必须是 EC（`secp256r1`），因为 `signAlg` 是 `SHA256withECDSA`。
- **做完怎么确认**：证书列表里有一条状态「有效」的发布证书；Profile 列表里有一条发布类型、绑对包名与证书；三样文件（`.cer`、`.p7b`、`.p12`）都在 `/home/wxl/huawei/developer_key/release/` 下，`ls` 能看到。七步的逐条做法与确认语句在 `docs/store/signing.md`，照着做，别自己另推一套。
- 三样材料与两个口令都在仓库外，**永不进 git**。

### ④ 出包

- **谁做**：你 + 我
- **在哪做**：仓库根，bash（这台机器是 Linux）。
- **要准备什么**：第 ③ 步的三样材料已经写进 `build-profile.json5` 的 `signingConfigs`（手册第五步，两个口令由 DevEco 写成加密串，不要手抄）；干净检出上先跑一次 `node compatibility/build/build-hap.mjs`（源码随仓库来，它装依赖后出 HAP），之后发布命令才能工作。
- 出包前对一眼 `AppScope/app.json5`：`versionName` 是 `1.0.6`、`versionCode` 是 `5`。AGC 按 `versionCode` 判断这是不是一个新版本，而包里那个版本是构建时从 `AppScope/app.json5` 读进去的——那份清单里的值不对，包里的版本也就不对。
- 出包命令是 `node compatibility/build/build-app.mjs`：退出码 0，末三行是 `build-app: APP`、`build-app: HAP`、`build-app: sha256`，产物在 `build/outputs/release/Trilium_Harmony_web-release-signed.app`，把路径与 sha256 抄下来。
- **做完怎么确认**：`node compatibility/build/inspect-package.mjs build/outputs/release/Trilium_Harmony_web-release-signed.app` 退出 0，六条判断全过（`debug:false`、`label` 非空、`bundleType:"app"`、API Level ≥ 10、`.app` 与包内 HAP 两个体积都 ≤ 4 GiB）。出完包**不用改**：`products` 有两行，`default` 产品那行的 `signingConfig` 指向 `default`（调试签名，装手机），`release` 那行指向 `release`（发布签名，出 `.app`），`build-app.mjs` 自己带 `-p product=release`。**别把 `release` 那行改成 `default`**——构建照样成功，签出来的却是调试证书签的发布包，到 AGC 才报。出完包 `git diff build-profile.json5` 应该是空的；`signingConfigs` 里的任何值都不动，整份复制 `build-profile.json5` 更不是切换手段（见 `signing.md` 第五步）。

### ⑤ 上传 `.app`

- **谁做**：你
- **在哪做**：AGC → 应用 → 上传（版本/包管理）。
- **要准备什么**：`.app` 一个文件（不是 `.hap`——`.hap` 是手机的安装包格式，手机装的就是它；`.app` 是 AGC 收的整包格式，里面装着那个 HAP——也不是把 HAP 改个后缀）；`versionName` 是 `1.0.6`、`versionCode` 是 `5`（AGC 按 `versionCode` 判新版本，下次上传要把它加一）；证书与 Profile 不用另外上传，签名已经落在包里。
- **做完怎么确认**：AGC 显示包已上传、版本与 `1.0.6` / `5` 一致。`.app` 本身装不到手机上：`hdc install -r build/outputs/release/Trilium_Harmony_web-release-signed.app` 会报 `code:9568320`（no signature file），那不是失败；手机上要验的是**调试构建**（`build-hap.mjs`，`-p product=default`）出的 `entry/build/default/outputs/default/entry-default-signed.hap`；`.app` 里那份是**发布构建**（`build-app.mjs`，`-p product=release`，自己落在 `entry/build/release/outputs/default/`）打进去的。两份不是同一次构建，谁也不能代表谁。

### ⑥ 合法性检测

- **谁做**：你
- **在哪做**：AGC 上传之后那一页，系统自己跑，不用你点。
- **要准备什么**：没有额外材料——检测读的就是你刚上传的那个 `.app`。
- **做完怎么确认**：那一页显示检测通过。不通过时它会指出具体项（包名、签名、权限、体积一类），照着改再出一次包（回到第 ④ 步）；**不要靠改文档把红的说成绿的**。

### ⑦ 上架自检

- **谁做**：你
- **在哪做**：AGC 的上架自检那一页，与合法性检测同一次上传之后。
- **要准备什么**：能上传的两张截图（`docs/store/screenshots/01-tree.png`、`docs/store/screenshots/02-note.png`，各 1080×1920，拍法与裁切见 `docs/store/screenshots.md`），加上待重拍的 `docs/store/screenshots/03-about.png`（**重拍成 `1.0.6` 之前不传**）、市场文案（`docs/store/listing.md`）、隐私政策公开地址。
- **做完怎么确认**：自检项逐条是绿的——**但重拍之前这一项不会全绿**：截图这一项要的是把 `docs/store/screenshots/` 里的图**上传**上去，不是重拍，可是能传的只有 `docs/store/screenshots/01-tree.png` 与 `docs/store/screenshots/02-note.png` 两张；`docs/store/screenshots/03-about.png` 重拍成 `1.0.6` 之前不许上传（重拍记为 `not run — 环境`）。AGC 的截图规格是 3–10 张，两张不够数，所以第 ⑪ 步也交不上去——重拍之前停在这里。

### ⑧ 隐私声明与隐私标签

- **谁做**：你 + 我
- **在哪做**：AGC 的「隐私声明」与「隐私标签」两处；正文在本仓库的 `docs/store/privacy-policy.html`。
- **要准备什么**：这一页的公开地址已经有了：`https://leo50896.github.io/trilium_Harmony/store/privacy-policy.html`（GitHub Pages，从公开仓库同一路径提供，无需登录、无需跳转）。把**这个地址**填进 AGC 的「隐私声明」——它就是 `docs/store/privacy-policy.html` 的公开版本，不是第三份文件。若 AGC 的表单要一整段声明文字，就从这份 HTML 复制，不要另写一份——另写的就是第二份说法，两份迟早会不一样。
- 隐私标签那一栏的答案：**不涉及个人信息收集**。
- **理由**：应用没有账号体系，也不收集你的笔记内容；没有埋点、没有崩溃上报、没有遥测，开发者手里没有任何数据。应用清单里声明两条权限：`ohos.permission.INTERNET` 与 `ohos.permission.PRINT`，两条都是安装时自动授予的系统权限，安装完之后不会再弹窗要你同意。网络那一条用在两处：加载应用自带的页面（本机 `127.0.0.1`），以及连接你自己填写的同步服务器；打印那一条只在点「打印 / 导出为 PDF…」时用到——那一按会把这篇笔记交给系统的打印面板，由面板「另存为 pdf」。应用会先把这份笔记在应用私有的缓存里临时存一份给面板用，用完就删；面板被直接关掉时，这一份会在下一次导出时才被清掉。
- **做完怎么确认**：AGC 的隐私声明能打开 `https://leo50896.github.io/trilium_Harmony/store/privacy-policy.html`，正文是当前这一份（许可段能看到 `https://github.com/Leo50896/trilium_Harmony`，导出那一段写的是「导出与备份都由你自己发起」，权限那一段写着 `ohos.permission.PRINT` 与系统打印面板，并写明要打印的那份文件在应用私有的缓存里临时保存、用完即删）；隐私标签一栏的答案与上面一字不差；`docs/store/listing.md` 最后一节写着同一段答案与同一条理由。
- **正文那句已经改正**：早先那句「本应用不提供笔记的导出或下载功能」与事实不符（整个笔记库可以导出成一份 `.tnbackup`，落在应用自己的私有目录里，见 `docs/store/listing.md` 的完整介绍）。源 `web/apps/client/src/harmony/about-privacy.ts` 已改成「导出与备份都由你自己发起」，`docs/store/privacy-policy.html` 也随之重新生成，公开地址上那一页与仓库里这份逐字节相同。
- **这一页是生成出来的**：正文的源是 `web/apps/client/src/harmony/about-privacy.ts`，跑 `node compatibility/build/build-store-docs.mjs` 写出 `docs/store/privacy-policy.html`（`--check` 复核两边逐字一致）。以后任何一次正文改动，都要改源、重新生成、再**重新发布**（把新的一页推到公开仓库去，Pages 服务的就是那个文件）；已经发布出去的那一页不会跟着你的本地仓库变——公开地址上躺着的是上次推上去的那份。

### ⑨ APP 备案（平台「鸿蒙」+ 包名）

- **谁做**：你
- **在哪做**：通过接入商（例如华为云）的备案入口提交，平台选「鸿蒙」。
- **要准备什么**：主体证件（个人或企业，与 AGC 账号主体一致）；应用名 `Trilium 笔记`；包名 `com.leo50896.triliumnotes`；隐私政策的公开地址；接入商要求的其它材料（主体与域名信息一类）。
- **做完怎么确认**：拿到备案号，并把它填进 AGC 的应用信息。备案由接入商与管局审，本仓库帮不上任何忙，也给不了加速。

### ⑩ 电子版权证书（软件名 `Trilium 笔记`）

- **谁做**：你
- **在哪做**：电子版权证书的办理入口由 AGC 上架材料那一页给出（华为自己的电子版权服务或它接受的服务商），按那一页的说明提交。这条链路只有你的账号能进，本仓库核实不到它的菜单文字，所以这里不写菜单路径。
- **要准备什么**：软件名必须与应用名一致，就是 `Trilium 笔记`；版本 `1.0.6`，与 `AppScope/app.json5` 的 `versionName` 一致；应用图标 `docs/store/icon-216.png`（216×216，若证书那一栏按 1024 收就用 `docs/store/icon-1024.png`；两份都是 RGB、不带 alpha 通道，说明见上面那段）；应用简介与截图，取自 `docs/store/listing.md` 与 `docs/store/screenshots.md`。
- **做完怎么确认**：证书上的软件名与 `Trilium 笔记` 一字不差、版本与 `1.0.6` 一致。名字或版本对不上，这张证书证明的是另一个应用。

### ⑪ 提交审核

- **谁做**：你
- **在哪做**：AGC → 应用 → 提交审核。
- **要准备什么**：前面该做的都做完；四条阻塞项全部已勾（见「阻塞项」）；能上传的截图只有两张（`docs/store/screenshots/01-tree.png`、`docs/store/screenshots/02-note.png`），`docs/store/screenshots/03-about.png` 重拍成 `1.0.6` 之前不许上传，所以这一版的自检项不会全绿、提交这一步也走不完——**重拍之前停在这里**（见 `docs/store/screenshots.md` §1）；隐私声明的公开地址打得开；第 ⑫ 步的收费模式已经在这个版本上设成免费——「价格与销售范围」与「版本信息」里的「付费情况」两处都设成免费，漏一处，商店页上的收费模式就不是你要的那个。
- **做完怎么确认**：AGC 显示「审核中」，版本 `1.0.6`。结果以你收到的那封通知为准；被拒就按它的原文改，别猜它想要什么。

### ⑫ 收费模式：免费

- **谁做**：你
- **在哪做**：AGC 的「价格与销售范围」与「版本信息」两处。免费不需要商户服务，所以没有要先去开通的东西。
- **要准备什么**：`docs/store/pricing.md`——它定义的就是**免费下载**：下载与安装都不收费，无试用、无应用内购买、无订阅。`docs/store/listing.md` 的「收费模式」一节说的是同一件事。
- **做两件事**：① 「价格与销售范围」选**免费**；② 「版本信息」里的「付费情况」选**免费**。
- **不用做的事**：没有价格档位、没有临时价格调整，也**不用**「软件包加密」（加密是付费下载那条链路的要求）；`node compatibility/build/build-app.mjs` 照常出包，不用改任何参数。
- **找不到入口时**：AGC 的菜单叫法以它的界面为准——把实际路径记下来回来改这一条，别凭这份清单猜着点。
- **做完怎么确认**：应用详情页的收费模式写着「免费」，商店页不显示价格，安装时不要求支付；点开任何功能都不会跳出购买或订阅。

## 提交之后可能会被问到什么

- **审核 3.5「不能只是把一个网站简单打包」**：市场文案与应用内「关于」页已经写明本地库、离线可用、相机与文件导入、剪贴板写入、备份恢复这些原生能力；即便如此仍**可能被拒**，这是本作业最大的不确定（PRD R1）。
- **审核要求首启隐私弹窗**：PRD MH12 把它列为可选；真被要求时再补，那是一次新的改动，不在本清单的范围里。
- **要求平板截图**：本次只声明 `phone`，没有平板真机证据（PRD「不在范围内」第 2 条）；被要求时先把这一条摆出来，不要临时声明平板。
- **收费模式的追问**：应用是免费下载，没有试用、没有应用内购买、没有订阅（CRD 0001，2026-12-06）。被问到「为什么免费」「以后会不会收费」「有没有付费的功能」时，答案在 `docs/store/pricing.md` 的第一节：全部功能都在这个免费包里，没有任何要另买的东西；以后要改收费模式，改的是那份文件加 AGC 的设置，不是这段文案。

## 这份清单与其它文件的关系

- 名称、版本、包名的定义处只有三个文件：`AppScope/app.json5`（`versionName`、`bundleName`）与 `AppScope/resources/{base,zh_CN}/element/string.json`（`app_name`）。`docs/store/listing.md`、`docs/store/source-offer.md` 与本文件都只是引用它们，不新增第二个定义。
- 收费模式的定义处是 `docs/store/pricing.md`：免费下载、无试用、无应用内购买、无订阅，没有价格；本文件第 ⑫ 步与「现状」那张表只是引用它，改收费模式改在 AGC 与那份文件里，不在这里。
- AGPL 地址的**定义处**是 `web/apps/client/src/harmony/about-meta.ts` 的 `APP_META.agplSourceUrl`（今天是 `https://github.com/Leo50896/trilium_Harmony`）；应用内「关于」页的许可段直接显示这个字段，不是第二份拷贝。但地址还被**写死**在两处文字里：隐私正文的源 `web/apps/client/src/harmony/about-privacy.ts`（生成到 `docs/store/privacy-policy.html`）与 `docs/store/source-offer.md`。**换地址要改这两处源加 `docs/store/source-offer.md`**，再跑 `node compatibility/build/build-store-docs.mjs` 重新生成隐私页、并把它重新发布到公开地址——只改字段的话，隐私页上仍是旧地址，审核对着两个地址读。
- `docs/store/privacy-policy.html` 不是手写的：源是 `web/apps/client/src/harmony/about-privacy.ts`，生成命令是 `node compatibility/build/build-store-docs.mjs`。改完源要重新生成、重新发布。
- 本文件不新增任何值：值改了要改在定义处，这里跟着引用。
