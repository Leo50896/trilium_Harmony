# AGC 提交清单：从「名称还没查」到「提交审核」

- 版本：1.0.0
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
| 截图清单与缩放裁切命令 | `docs/store/screenshots.md` | 清单齐；**三张图已拍好**（`docs/store/screenshots/01-tree.png`、`docs/store/screenshots/02-note.png`、`docs/store/screenshots/03-about.png`，各 1080×1920） |
| 发布签名手册（建应用 → 上传，七步） | `docs/store/signing.md` | 齐，可照做 |
| AGPL 对应源码的获取说明 | `docs/store/source-offer.md` | 齐；公开地址已定：`https://github.com/Leo50896/trilium_Harmony`（阻塞项 1 已勾掉） |
| 隐私政策正文与静态 HTML | `docs/store/privacy-policy.html` | 正文齐（早先那句「不提供导出」已改正，见第 ⑧ 步）；**已发布**：`https://leo50896.github.io/trilium_Harmony/store/privacy-policy.html`（阻塞项 4 已勾掉），剩下的动作是把这个地址填进 AGC |
| 应用图标（市场用 1024×1024 PNG） | `docs/store/icon-1024.png` | 齐 |
| 发布包 | `build/outputs/default/Trilium_Harmony_web-default-signed.app` | 你出包之后才有，命令在第 ④ 步 |
| 提交清单（本文件） | `docs/store/submission-checklist.md` | 齐 |
| 收费模式（付费下载、定价、上架三件事） | `docs/store/pricing.md` | 齐；2026-11-27 定为付费下载、无试用 |

**三张图已经在仓库里**：`docs/store/screenshots/01-tree.png`、`docs/store/screenshots/02-note.png`、`docs/store/screenshots/03-about.png`，各 1080×1920，拍法与裁切命令记在 `docs/store/screenshots.md`。第 ⑦ 步与第 ⑪ 步要的是把它们**上传**到 AGC，不是重拍；只有你决定换图时才回到 `screenshots.md` 重拍三张。

## 阻塞项

下面五项：勾掉它们需要仓库之外的东西——AGC 账号、AGC 签发的发布证书、一个已经发布出去的地址、一份商户协议。已经勾掉的两项在旁边写着凭据（地址或那几样文件）；**没有勾的三项不要勾**，带着没勾掉的项上传，得到的是「材料不齐」，不是「已提交」。

- [x] **AGPL 地址已填**（且不是上游地址）——用户已定：`APP_META.agplSourceUrl` 是 `https://github.com/Leo50896/trilium_Harmony`，这是**这一份**构建自己的公开仓库，不是上游那个未修改的项目。这个地址只有一处定义（那个字段），`docs/store/source-offer.md` 第一节显示的是同一个字符串；换地址要动哪几处、许可段什么时候要重新生成，本文最后一节写着。
- [ ] **名称可用性已查**——`Trilium 笔记` 在 AGC 可能已被占用（PRD R2）。被占用就得改名，而改名会牵动图标文案、隐私政策正文与电子版权证书，所以它排在第 ① 步、排在一切之前。
- [ ] **发布证书已就位**——发布证书 `.cer`、发布 Profile `.p7b`、密钥库 `.p12` 三样都在你本机（手册统一用 `D:/trilium_key/`），第 ③ 步。今天这台机器上只有调试签名的材料（`bm dump` 读到的 `appProvisionType` 是 `debug`），拿它出的包过不了这一项。
- [x] **隐私政策已发布到公开地址**——`docs/store/privacy-policy.html` 现在发布在 `https://leo50896.github.io/trilium_Harmony/store/privacy-policy.html`（GitHub Pages，从公开仓库同一路径提供；2026-11-27 核过：HTTP 200，4132 字节，与仓库里那份 HTML 逐字节相同）。剩下的动作只有把这个地址填进 AGC 的「隐私声明」，见第 ⑧ 步。
- [ ] **商户服务已开通、《华为数字商品及联运服务协议》已签**——付费下载的前提（`docs/store/pricing.md`）。没有它，第 ⑫ 步做不了；本仓库核实不到你的签约状态。

## 十二步：照顺序做

### ① 名称可用性

- **谁做**：你
- **在哪做**：两处可以先看：应用市场的搜索框里搜一次 `Trilium 笔记`，看有没有同名应用；AGC 创建应用的第一步会让你填应用名称，名称不通过就建不下去。
- **要准备什么**：已实名的华为开发者账号；一个备选名，万一被占用。
- **做完怎么确认**：AGC 放行 `Trilium 笔记`，或者明确告诉你已被占用。被占用就停下来先决定改不改名，再回来从第 ② 步继续——不要在占用未定的情况下建应用。

### ② 建应用

- **谁做**：你
- **在哪做**：AGC → 我的项目 → 添加应用。
- **要准备什么**：包名 `com.leo50896.triliumnotes`，与 `AppScope/app.json5` 的 `bundleName` 逐字一致（建错之后改不回来）；应用名 `Trilium 笔记`，与两份 `string.json` 的 `app_name` 逐字一致（`base` 也是中文，CRD 0005）；默认语言中文；分类按 `docs/store/listing.md` 的「应用分类」一节点选（没有「效率」就选「实用工具」）。
- **做完怎么确认**：应用列表里出现这个应用，包名一字不差。

### ③ 证书与 Profile

- **谁做**：你
- **在哪做**：AGC →「证书、APP ID 和 Profile」→ 证书管理（发布证书 `.cer`）、Profile 管理（发布 Profile `.p7b`）；密钥库 `.p12` 在本机生成（DevEco Studio → Build → Generate Key and CSR，或用构建自己用的那个 JBR 里的 `keytool`）。
- **要准备什么**：一个 `.csr`（本地生成，与 `.p12` 是同一次操作的两个产物）；两个口令；一个别名（手册示例 `triliumRelease`）。密钥必须是 EC（`secp256r1`），因为 `signAlg` 是 `SHA256withECDSA`。
- **做完怎么确认**：证书列表里有一条状态「有效」的发布证书；Profile 列表里有一条发布类型、绑对包名与证书；三样文件都在 `D:/trilium_key/` 下且 `Test-Path` 为真。七步的逐条做法与确认语句在 `docs/store/signing.md`，照着做，别自己另推一套。
- 三样材料与两个口令都在仓库外，**永不进 git**。

### ④ 出包

- **谁做**：你 + 我
- **在哪做**：仓库根，PowerShell 或 cmd。
- **要准备什么**：第 ③ 步的三样材料已经写进 `build-profile.json5` 的 `signingConfigs`（手册第五步，两个口令由 DevEco 写成加密串，不要手抄）；干净检出上先跑一次 `node compatibility/build/build-hap.mjs`（它取上游源码并 `pnpm install`），之后发布命令才能工作。
- 出包命令是 `node compatibility/build/build-app.mjs`：退出码 0，末三行是 `build-app: APP`、`build-app: HAP`、`build-app: sha256`，产物在 `build/outputs/default/Trilium_Harmony_web-default-signed.app`，把路径与 sha256 抄下来。
- **做完怎么确认**：`node compatibility/build/inspect-package.mjs build\outputs\default\Trilium_Harmony_web-default-signed.app` 退出 0，六条判断全过（`debug:false`、`label` 非空、`bundleType:"app"`、API Level ≥ 10、`.app` 与包内 HAP 两个体积都 ≤ 4 GiB）。出完包把 `build-profile.json5` 换回调试那一份。

### ⑤ 上传 `.app`

- **谁做**：你
- **在哪做**：AGC → 应用 → 上传（版本/包管理）。
- **要准备什么**：`.app` 一个文件（不是 `.hap`，也不是把 HAP 改个后缀）；`versionName` 是 1.0.0、`versionCode` 是 1（AGC 按 `versionCode` 判新版本，下次上传要把它加一）；证书与 Profile 不用另外上传，签名已经落在包里。
- **做完怎么确认**：AGC 显示包已上传、版本与 1.0.0 / 1 一致。`.app` 本身装不到手机上：`hdc install` 会报 `code:9568320`（no signature file），那不是失败；手机上要验的是同一次构建的 `entry/build/default/outputs/default/entry-default-signed.hap`，两个是不同的文件。

### ⑥ 合法性检测

- **谁做**：你
- **在哪做**：AGC 上传之后那一页，系统自己跑，不用你点。
- **要准备什么**：没有额外材料——检测读的就是你刚上传的那个 `.app`。
- **做完怎么确认**：那一页显示检测通过。不通过时它会指出具体项（包名、签名、权限、体积一类），照着改再出一次包（回到第 ④ 步）；**不要靠改文档把红的说成绿的**。

### ⑦ 上架自检

- **谁做**：你
- **在哪做**：AGC 的上架自检那一页，与合法性检测同一次上传之后。
- **要准备什么**：三张截图（`docs/store/screenshots/01-tree.png`、`docs/store/screenshots/02-note.png`、`docs/store/screenshots/03-about.png`，各 1080×1920，拍法与裁切见 `docs/store/screenshots.md`）、市场文案（`docs/store/listing.md`）、隐私政策公开地址。
- **做完怎么确认**：自检项逐条是绿的。截图这一项要的是把 `docs/store/screenshots/` 里那三张**上传**上去，不是重拍——它们已经在仓库里。

### ⑧ 隐私声明与隐私标签

- **谁做**：你 + 我
- **在哪做**：AGC 的「隐私声明」与「隐私标签」两处；正文在本仓库的 `docs/store/privacy-policy.html`。
- **要准备什么**：这一页的公开地址已经有了：`https://leo50896.github.io/trilium_Harmony/store/privacy-policy.html`（GitHub Pages，从公开仓库同一路径提供，无需登录、无需跳转）。把**这个地址**填进 AGC 的「隐私声明」——它就是 `docs/store/privacy-policy.html` 的公开版本，不是第三份文件。若 AGC 的表单要一整段声明文字，就从这份 HTML 复制，不要另写一份——另写的就是第二份说法，两份迟早会不一样。
- 隐私标签那一栏的答案：**不涉及个人信息收集**。
- **理由**：应用没有账号体系，也不收集你的笔记内容；没有埋点、没有崩溃上报、没有遥测，开发者手里没有任何数据。应用清单里只声明一个权限 `ohos.permission.INTERNET`，用途只有两处：加载应用自带的页面（本机 `127.0.0.1`），以及连接你自己填写的同步服务器。
- **做完怎么确认**：AGC 的隐私声明能打开 `https://leo50896.github.io/trilium_Harmony/store/privacy-policy.html`，正文是当前这一份（许可段能看到 `https://github.com/Leo50896/trilium_Harmony`，导出那一段写的是「导出与备份都由你自己发起」）；隐私标签一栏的答案与上面一字不差；`docs/store/listing.md` 最后一节写着同一段答案与同一条理由。
- **正文那句已经改正**：早先那句「本应用不提供笔记的导出或下载功能」与事实不符（整个笔记库可以导出成一份 `.tnbackup`，落在应用自己的私有目录里，见 `docs/store/listing.md` 的完整介绍）。源 `compatibility/overlay/standalone/60-about-privacy.js` 已改成「导出与备份都由你自己发起」，`docs/store/privacy-policy.html` 也随之重新生成，公开地址上那一页与仓库里这份逐字节相同。
- **这一页是生成出来的**：正文的源是 `compatibility/overlay/standalone/60-about-privacy.js`，跑 `node compatibility/build/build-store-docs.mjs` 写出 `docs/store/privacy-policy.html`（`--check` 复核两边逐字一致）。以后任何一次正文改动，都要改源、重新生成、再**重新发布**（把新的一页推到公开仓库去，Pages 服务的就是那个文件）；已经发布出去的那一页不会跟着你的本地仓库变——公开地址上躺着的是上次推上去的那份。

### ⑨ APP 备案（平台「鸿蒙」+ 包名）

- **谁做**：你
- **在哪做**：通过接入商（例如华为云）的备案入口提交，平台选「鸿蒙」。
- **要准备什么**：主体证件（个人或企业，与 AGC 账号主体一致）；应用名 `Trilium 笔记`；包名 `com.leo50896.triliumnotes`；隐私政策的公开地址；接入商要求的其它材料（主体与域名信息一类）。
- **做完怎么确认**：拿到备案号，并把它填进 AGC 的应用信息。备案由接入商与管局审，本仓库帮不上任何忙，也给不了加速。

### ⑩ 电子版权证书（软件名 `Trilium 笔记`）

- **谁做**：你
- **在哪做**：电子版权证书的办理入口由 AGC 上架材料那一页给出（华为自己的电子版权服务或它接受的服务商），按那一页的说明提交。这条链路只有你的账号能进，本仓库核实不到它的菜单文字，所以这里不写菜单路径。
- **要准备什么**：软件名必须与应用名一致，就是 `Trilium 笔记`；版本 `1.0.0`，与 `AppScope/app.json5` 的 `versionName` 一致；应用图标 `docs/store/icon-1024.png`（1024×1024 PNG）；应用简介与截图，取自 `docs/store/listing.md` 与 `docs/store/screenshots.md`。
- **做完怎么确认**：证书上的软件名与 `Trilium 笔记` 一字不差、版本与 1.0.0 一致。名字或版本对不上，这张证书证明的是另一个应用。

### ⑪ 提交审核

- **谁做**：你
- **在哪做**：AGC → 应用 → 提交审核。
- **要准备什么**：前面十步全绿；五条阻塞项全部勾掉（第五条取决于你的商户签约，本仓库看不出来）；三张截图已拍好上传（见 `docs/store/screenshots.md`）；隐私声明的公开地址打得开；第 ⑫ 步的付费设置已经在这个版本上做完——价格与「付费情况」是版本信息的一部分，漏了它，应用就是免费上架。
- **做完怎么确认**：AGC 显示「审核中」，版本 `1.0.0`。结果以你收到的那封通知为准；被拒就按它的原文改，别猜它想要什么。

### ⑫ 付费设置（本应用是付费下载，无试用）

- **谁做**：你
- **在哪做**：AGC 的「价格与销售范围」「版本信息」两处，前提是商户服务已开通、协议已签（「阻塞项」最后一条）。
- **要准备什么**：`docs/store/pricing.md` 里的两个数——常规 ¥12、首发 30 天 ¥6（临时价格调整，设起止日期，到期自动回 ¥12）；价格档位以 AGC 界面给出的可选档为准。
- **做三件事**：① 「价格与销售范围」切到「付费」，设汇率换算基准价与币种；② 「版本信息」里「付费情况」设为「付费」；③ 确认这次上传的包是**加密包**——官方原文是「必须创建新的版本并且**选中**软件包加密」；已上架且「不加密」的版本不能直接转付费，必须新建版本并选中加密。读起来这是建版本时勾的一项，正式位置以 AGC 界面为准；`node compatibility/build/build-app.mjs` 照常出包，大概率不用改。**它和代码混淆不是一回事**：本项目的混淆故意关着（`entry/build-profile.json5` 的 `arkOptions.obfuscation.ruleOptions.enable = false`，原因见 `entry/obfuscation-rules.txt`），不要为了「加密」去开混淆。如果 AGC 里找不到这个勾选项，回来说一声——那说明它是构建侧参数，要改构建。
- **可选**：官方建议对付费应用做加固，并在「关键关卡或定时检测付费鉴权」防侧载盗版。HarmonyOS 5 的 ArkTS 鉴权接口还没核实到（见 `docs/store/pricing.md` 的待核清单），不做也不影响正常购买。
- **做完怎么确认**：应用详情页显示「付费」与价格；下载前市场要求支付；已购用户重装、换机不需要再付费（官方文档：付费应用的授权跟华为账号）。
- **注意**：付费下载**没有试用**，市场不提供试用期。官方技术支持原话：「关于付费下载应用，用户在下载应用时将需要支付相应的费用，暂无法先进行免费试用。」不要把商店页当成能先试的地方。已经以免费状态上架过的话，转付费后免费期间下载过的用户不需要再付费——这条是单向的。

## 提交之后可能会被问到什么

- **审核 3.5「不能只是把一个网站简单打包」**：市场文案与应用内「关于」页已经写明本地库、离线可用、相机与文件导入、剪贴板写入、备份恢复这些原生能力；即便如此仍**可能被拒**，这是本作业最大的不确定（PRD R1）。
- **审核要求首启隐私弹窗**：PRD MH12 把它列为可选；真被要求时再补，那是一次新的改动，不在本清单的范围里。
- **要求平板截图**：本次只声明 `phone`，没有平板真机证据（PRD「不在范围内」第 2 条）；被要求时先把这一条摆出来，不要临时声明平板。
- **付费相关的追问**：应用是付费下载、没有试用（CRD 0005）。被问到「能不能先试用」「为什么没有免费版」时，答案在 `docs/store/pricing.md` 的第一节与「为什么不选其它模式」那张表里；首发价是官方「临时价格调整」，到期自动回到常规价，不需要再改代码。调价、退款与发票由华为市场处理，本仓库不参与。

## 这份清单与其它文件的关系

- 名称、版本、包名的定义处只有三个文件：`AppScope/app.json5`（`versionName`、`bundleName`）与 `AppScope/resources/{base,zh_CN}/element/string.json`（`app_name`）。`docs/store/listing.md`、`docs/store/source-offer.md` 与本文件都只是引用它们，不新增第二个定义。
- 收费模式的定义处是 `docs/store/pricing.md`：付费下载、无免费版、无试用、无应用内购买、无订阅，常规价与首发价都在那里；本文件第 ⑫ 步与「现状」那张表只是引用它，价改在 AGC 与那份文件里，不在这里。
- AGPL 地址只有一个定义处：`compatibility/overlay/standalone/60-about-meta.js` 的 `APP_META.agplSourceUrl`（今天是 `https://github.com/Leo50896/trilium_Harmony`）。`docs/store/source-offer.md` 第一节显示同一个字符串，应用内「关于」页显示的就是那个字段；换地址改这两处。
- 许可段正文（`compatibility/overlay/standalone/60-about-privacy.js` → `docs/store/privacy-policy.html`）写的是「获取方式见 `docs/store/source-offer.md`」，不写地址本身；只有那段话的措辞变了，才需要改源、重新生成页面、重新发布。
- `docs/store/privacy-policy.html` 不是手写的：源是 `compatibility/overlay/standalone/60-about-privacy.js`，生成命令是 `node compatibility/build/build-store-docs.mjs`。改完源要重新生成、重新发布。
- 本文件不新增任何值：值改了要改在定义处，这里跟着引用。
