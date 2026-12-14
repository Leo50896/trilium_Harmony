# 对应源码的获取方式（AGPL-3.0）

本应用以 `AGPL-3.0` 分发。这份文件只回答一件事：**这一份修改版的对应源码怎么拿到**。应用内「关于」页的许可段只显示**一个地址**（`APP_META.agplSourceUrl`），它本身不指向本文件；本文件的路径写在应用内隐私正文的「变更与联系」一节（源 `web/apps/client/src/harmony/about-privacy.ts`，生成到 `docs/store/privacy-policy.html`）。

| 项 | 值 |
|---|---|
| 应用名 | `Trilium 笔记` |
| 版本 | `1.0.6` |
| 包名 | `com.leo50896.triliumnotes` |
| 许可 | `AGPL-3.0` |

## 一、应用里显示的那个地址

「关于」页许可段里可以复制的那个地址，是 `web/apps/client/src/harmony/about-meta.ts` 里 `APP_META.agplSourceUrl` 的值。它是这一行：

    https://github.com/Leo50896/trilium_Harmony

**这一行与本文件是同一个字符串**：读的人从应用里抄下来的，就是这一份源码的公开地址。以后换地址只改 `APP_META.agplSourceUrl` 一处，本文件这一行跟着改，应用与文档两边仍然是同一个值。

## 二、这个地址下是什么

- 它是本应用的**公开仓库**。仓库本身加上第三节列的那些改动，就是这一份构建的对应源码；克隆它，就拿到能重建这个包的那份源。
- 它**不是**上游项目的仓库地址。上游那个项目是**未修改**的 Trilium；AGPL-3.0 给使用**这一份**构建的人的，是**这一份**构建的对应源码，不是上游那一份。
- 地址要变，只改 `APP_META.agplSourceUrl` 一处。`docs/store/submission-checklist.md` 里「AGPL 地址已填」这一项说的就是这条地址。

## 三、要拿到的是什么

AGPL-3.0 要的是「对应源码」：能重建出这个包的那一份源。它由两部分组成。

**1. 上游那一份：Trilium 0.108.1。** 上游的代码在公开仓库的 `web/` 下，是未修改的树，从不编辑（见 `compatibility/README.md`）。它不需要你另外去找，也**不由构建去取**：这份源码随仓库来。`upstream.json` 把版本钉住（TriliumNext 的 Trilium，tag `v0.108.1`），并列出 5 个 `upstream.inputs` 文件。**构建只做两件事**：这 5 个文件缺一个就停下；在的话，把每个文件的 sha256 **写进** `compatibility/dist-manifest.sha256` 的 `upstream-input` 行。**比对哈希的是 `node compatibility/build/verify-dist-manifest.mjs --quick`**：它把清单里那 5 行 `upstream-input` 拿去核你手上这棵树，对不上就返回非零。（不带 `--quick` 的那一次，逐文件比的是清单里每个打包文件，**不**比这 5 个上游文件。）

**2. 本应用自己的改动。** 这一份构建与上游的差别全在这里：

- `web/apps/client/src/harmony/` 与 `web/apps/client/src/widgets/mobile_widgets/MobileNoteNavigator.tsx` —— 本应用自己的改动，**全部是源码**，直接进 bundle（打包后的那份页面代码）的模块图：没有补丁表，也没有构建期注入的 CSS/JS 标签（`compatibility/build/upstream.json` 里没有 `injections` 键）；
- `compatibility/` —— 构建与校核：打包流水线（`build/`）、设备量测（`measure/`）、token 表（`spec/tokens.json`）；
- `entry/` —— 鸿蒙宿主（ArkTS、网页桥）；`entry/src/ohosTest/` 是设备测试模块；
- `compatibility/dist-manifest.sha256` —— 包内每个文件的摘要（sha256，逐文件的指纹）清单，是「这个包由哪些文件组成」的那份记录；
- `docs/store/` —— 上架材料。它们不改变包的内容，列在这里是为了让拿到源码的人看到与这一份交付一致的全部材料。

**怎么拿：** 克隆公开仓库，拿到的工作副本就是这一份构建的源：

    git clone https://github.com/Leo50896/trilium_Harmony trilium-harmony
    cd trilium-harmony

**公开快照不带鸿蒙的编译配置文件。** 这一份公开源码里没有这几个文件：
`build-profile.json5`、`entry/build-profile.json5`、`hvigorfile.ts`、
`entry/hvigorfile.ts`、`hvigor/hvigor-config.json5`、`oh-package.json5`、
`entry/oh-package.json5`、`entry/oh-package-lock.json5`、
`entry/obfuscation-rules.txt` —— 它们写着本机的签名路径与加密口令，所以不放进公开快照。
要重建这个包，拿一份你自己的 DevEco Studio 工程里的同样几个文件（`build-profile.json5`
的签名换成你自己的证书），放进检出，然后再跑：

    node compatibility/build/build-hap.mjs
    node compatibility/build/build-app.mjs

`git clone` 与 `cd` 只把源取到本地；后两条是从源到包：先 `build-hap.mjs`（它装依赖、出调试 HAP），再 `build-app.mjs`（刷新页面 bundle、出发布 `.app`）。**顺序不能反**——刚克隆下来的检出上没有 `node_modules`，而装依赖那一步在 `build-hap.mjs` 里，不在 `build-app.mjs` 里（见主 `README.md`）。

## 四、拿到之后怎么核对

- **包里的文件**：`node compatibility/build/verify-dist-manifest.mjs` 逐个文件比对 `compatibility/dist-manifest.sha256`；
- **上游那 5 个文件**：`node compatibility/build/verify-dist-manifest.mjs --quick` 拿清单里 `upstream-input` 那 5 行去核这 5 个文件（顺带抽样 16 个打包文件）。
- **应用的身份**：`AppScope/app.json5` 的 `versionName` 与 `bundleName`，与本文开头那张表逐字相同；
- **许可**：`AGPL-3.0`，与「关于」页显示的字面相同；上游采用 `AGPL-3.0-or-later`，包内第三方包各自的许可列在「关于」页上。

## 五、这份文件与谁一致

- 应用内「关于」页的许可段：显示 `APP_META.agplSourceUrl`（`web/apps/client/src/harmony/about-meta.ts`）；
- 主 `README.md` 与 `README-zh.md` 的许可小节：写明 `AGPL-3.0`、上游来源，并指向这份文件；
- `docs/store/submission-checklist.md`：提交顺序，其中「AGPL 地址已填」这一项说的就是这条地址。

地址变的那一天，这几处一起变；它们不是几份说法，是同一件事的几个入口。
