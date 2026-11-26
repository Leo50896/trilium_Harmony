# 对应源码的获取方式（AGPL-3.0）

本应用以 `AGPL-3.0` 分发。这份文件只回答一件事：**这一份修改版的对应源码怎么拿到**。它同时就是应用内「关于」页许可段指向的那一份说明。

| 项 | 值 |
|---|---|
| 应用名 | `Trilium 笔记` / `Trilium Notes` |
| 版本 | `1.0.0` |
| 包名 | `com.leo50896.triliumnotes` |
| 许可 | `AGPL-3.0` |

## 一、应用里显示的那个地址

「关于」页许可段里可以复制的那个地址，是 `compatibility/overlay/standalone/60-about-meta.js` 里 `APP_META.agplSourceUrl` 的值。今天它是这一行：

    docs/store/source-offer.md

**这一行与本文件是同一个字符串。** 今天它是一条路径：读的人从应用里抄下来的，就是这份文件的路径，而这份文件说的正是「怎么拿到源码」。公开地址定下来之后（见第二节）只改 `APP_META.agplSourceUrl` 一处，本文件这一行跟着改，应用与文档两边仍然是同一个值。

它**不是**上游项目的仓库地址。上游那个项目是**未修改**的 Trilium；AGPL-3.0 给使用**这一份**构建的人的，是**这一份**构建的对应源码。

## 二、地址待填

对应源码的公开地址还没定（你的 gitea 是否公开未核实）。地址待填，见 `submission-checklist.md` 的阻塞项。

- 地址一旦确定：改 `APP_META.agplSourceUrl` 一处，本文件第一节那一行跟着改，两者仍然是同一个字符串；
- 那时 `submission-checklist.md` 的这条阻塞项才可以勾掉；
- 在此之前**不要**把上游仓库地址填进去，也不许编一个占位域名顶上——两者都会让「关于」页对审核说一句不真的话。

## 三、要拿到的是什么

AGPL-3.0 要的是「对应源码」：能重建出这个包的那一份源。它由两部分组成。

**1. 上游那一份：Trilium 0.107.0。** 上游的代码在本仓库的 `Trilium-0.107.0/` 下，是未修改的树，从不编辑（见 `compatibility/README.md`）。它不需要你另外去找：`node compatibility/build/build-hap.mjs` 会按 `compatibility/build/upstream.json` 里钉死的上游版本（TriliumNext 的 Trilium，tag `v0.107.0`）自己取源，并逐个校验 5 个哈希；哈希不对构建直接停下。

**2. 本应用自己的改动。** 这一份构建与上游的差别全在这里：

- `compatibility/` —— 覆盖层：注入页面的 CSS/JS（`overlay/standalone/`）、在内存里打补丁的锚点（`build/upstream.json`）、构建与量测命令（`build/`、`measure/`）、token 表（`spec/tokens.json`）；
- `entry/` —— 鸿蒙宿主（ArkTS、网页桥）；`entry/src/ohosTest/` 是设备测试模块；
- `compatibility/dist-manifest.sha256` —— 包内每个文件的摘要清单，是「这个包由哪些文件组成」的那份记录；
- `docs/store/` 与 `qa/` —— 上架材料与用例。它们不改变包的内容，列在这里是为了让拿到源码的人看到与这一份交付一致的全部材料。

**怎么拿：** 地址定了之后，用那个地址克隆仓库（或者取那份源码压缩包），拿到的工作副本就是这一份构建的源：

    git clone <第一节那个地址> trilium-harmony
    cd trilium-harmony
    node compatibility/build/build-hap.mjs
    node compatibility/build/build-app.mjs

前两条命令取到源；后两条是从源到包的那两条命令（干净检出上没有 `node_modules` 时，先跑前者，再跑后者，见主 `README.md`）。

## 四、拿到之后怎么核对

- **包里的文件**：`node compatibility/build/verify-dist-manifest.mjs` 逐个文件比对 `compatibility/dist-manifest.sha256`；
- **应用的身份**：`AppScope/app.json5` 的 `versionName` 与 `bundleName`，与本文开头那张表逐字相同；
- **许可**：`AGPL-3.0`，与「关于」页显示的字面相同；上游采用 `AGPL-3.0-or-later`，包内第三方包各自的许可列在「关于」页上。

## 五、这份文件与谁一致

- 应用内「关于」页的许可段：显示 `APP_META.agplSourceUrl`（`compatibility/overlay/standalone/60-about-meta.js`）；
- 主 `README.md` 与 `README-zh.md` 的许可小节：写明 `AGPL-3.0`、上游来源，并指向这份文件；
- `submission-checklist.md`：把「AGPL 地址已填」列为提交前的阻塞项之一。

地址变的那一天，这三处一起变；它们不是三份说法，是同一件事的三个入口。
