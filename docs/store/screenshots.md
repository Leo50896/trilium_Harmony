# 应用市场截图：拍摄清单 + 缩放裁切

本文件是 `store-ready` 作业 **T-09** 的产物：三张 1080×1920 的截图怎么拍、怎么裁、为什么这样裁是安全的，以及哪一屏**不许**裁。
截图本身在 `docs/store/screenshots/{01-tree,02-note,03-about}.png`，拍摄与几何读数记在
`docs/evidence/release-1-0-5/T-06-shots.md`（仓库里的那一份；本作业**没有**重拍这三张图，重拍记为 `not run — 环境`）。

- 目标规格：**1080×1920 PNG**，每张 ≤ 5MB（AGC 截图规格；PRD MH8 的「3–10 张，1080×1920」）。
- 拍摄工具：`compatibility/build/build-screenshots.mjs`（本任务新增，纯 Node，无新依赖）。
- 拍摄设备：`8AZUT26915005580`（HUAWEI VOL-AL00），屏幕 1320×2232、密度 3、视口 440 CSS px、侧边安全区 0。（**CSS px** 是页面自己的长度单位，不是设备像素：这台机器上 1 CSS px = 3 设备像素，所以 440 CSS px 铺满 1320 设备像素的宽。）

---

## 1. 三张拍哪一屏

| 文件 | 屏幕 | 怎么进去 | 屏上必须有 |
|---|---|---|---|
| `01-tree.png` | 树屏（笔记树） | 打开应用即到；顶部圆角搜索框 + 深度 0 的树行 | 圆角搜索框那一层窗格（pane）在顶；至少一行深度 0 的笔记名；选中的那一行是**内缩方块**（不是整行高亮），一档缩进 **10 CSS px**；展开手柄（收起时 `>`、展开时 `▾`，同一个 44 CSS px 触摸区）在行的最左；底部是**六键底栏**（同步状态 / 笔记地图 / 搜索 / 日历 / 书签 / 菜单）；树屏上**没有**书签卡 |
| `02-note.png` | 一篇笔记打开 | 在树里点笔记标题进正文（避开手柄），**然后向下滚一小段，让左上角的笔记图标移出画面**（标题会留在顶部工具条里；原因见 §4——图标在左 8.67 CSS px，带图标的取景不许裁） | 正文至少两三行文字，能看出这是编辑器 |
| `03-about.png` | 应用内「关于」页 | 底部右端 `≡` →「关于 TriliumNext 笔记」（`store-ready` 作业 T-07 那一条） | 应用名、版本 `1.0.6`、`AGPL-3.0` 与开源组件列表（隐私政策正文在这一页更下方，本图装不下；要核它，App 内滚到底，或看 `docs/store/privacy-policy.html`） |

> **`03-about.png` 还是 `1.0.5` 那一轮拍的：重拍成 `1.0.6` 之前，这张图不许上传 AGC。**
> 上面那张表说的是**这一版**（`1.0.6`）屏幕上的要求，而仓库里那张 `03-about.png` 拍的是 `1.0.5` 的「关于」页——
> 图上「版本」那一行显示 `1.0.5`（证据：`docs/evidence/release-1-0-5/T-06-shots.md` §6）。
> 本机没有鸿蒙 SDK、也没有连设备，重拍在本作业记为 **`not run — 环境`**。
> `01-tree.png` 与 `02-note.png` 不含版本号，不受影响，照旧直接上传。


内容来源（三张不是同一种东西，别混着说）：

- `01`、`02` 的**笔记内容**来自**同一个演示笔记本**（几篇中性文字的笔记），不含任何个人笔记正文；
  `01` 是树屏，所以它同时会显示设备上**既有的测试/作业笔记标题**（只有标题，没有打开任何一篇的正文）；
- `03` 是应用内「关于」页，**没有笔记本内容**；
- 用户可以在下一次里程碑评审时要求换图重拍。

拍摄前的固定状态（三张一致，别一张深色一张浅色）：

1. 主题跟随系统，三张一起拍完再动主题；
2. 状态栏时间与电量不要互相矛盾（同一时段内拍完即可）；
3. 不要出现通知横幅、输入法键盘、剪贴板浮层、录屏浮标；
4. 树屏停留在**根层级**（一行深度 0 的笔记可见）：这是评审要看的第一屏，也是 §4 量「最左内容」的那一屏。

---

## 2. 两条 `hdc` 原命令

这台机器上 `screencap` **不存在**（`/bin/sh: screencap: inaccessible or not found`），所以截图走
`snapshot_display`。它默认写 JPEG，加 `-t png` 才写 PNG。两条原命令就是这两条：`snapshot_display`
（在手机上截图）与 `hdc file recv`（把文件拉回电脑）。

**命令都在仓库根目录下跑**，并且 `compat-tmp/` **不在 `.gitignore` 里**——先建目录，拉完、裁完之后把它删掉，
否则它会以未跟踪文件的样子出现在 `git status` 里：

```sh
mkdir -p compat-tmp          # 放拉回来的原图；裁完就删

# ① 在手机上截图（PNG，1320×2232）。三张只换文件名。
hdc -t 8AZUT26915005580 shell snapshot_display -t png -f /data/local/tmp/shot-01-tree.png

# ② 把文件拉回电脑（三张各自一次）
hdc -t 8AZUT26915005580 file recv /data/local/tmp/shot-01-tree.png compat-tmp/shot-01-tree.png
```

`snapshot_display -f x.jpeg`（不带 `-t png`）写的是 baseline JPEG，`hdc shell od -An -tx1 -N 8` 能看到
`ff d8 ff e0 00 10 4a 46`。本脚本**不解 JPEG**：为它写一份 baseline JPEG 解码器只会是一段上线后永不执行的
代码，而且只能拿夹具测。

这台设备能直接给 PNG（文件头 IHDR 里的宽高是 1320×2232，8 位、colorType 6 即每像素 RGBA 四通道、非隔行）。
所以给脚本喂 JPEG 时，它会先读出行列数，然后**明说**「只解 PNG」，退出 1，不写文件——见 §6。

其它屏幕尺寸的手机会被拒：这套裁切是按 1320×2232 量的。脚本会打印两边尺寸并退出 1。

---

## 3. 缩放与裁切：五个数

全部在**缩放后坐标**里，每个都是公式：

| 名字 | 公式 | 值 |
|---|---|---|
| `scale` | `1920 ÷ 2232`（应用商店固定高度，所以按高度缩） | **0.860215** |
| `scaledWidth` | `ceil(1320 × 1920 ÷ 2232)` | **1136** |
| `scaledHeight` | `1920` | **1920** |
| `cropX` | `floor((1136 − 1080) ÷ 2)` | **28** |
| `cropY` | `floor((1920 − 1920) ÷ 2)` | **0** |

像素那一步**只消费这五个数**、不重算：`renderShot()` 拿到的 `scale / scaledWidth / scaledHeight /
cropX / cropY` 是什么就用什么。想看这五个数，不用拍：

```sh
node compatibility/build/build-screenshots.mjs --plan
# build-screenshots: 1320x2232 -> 1080x1920
# build-screenshots: scale=0.860215 scaledWidth=1136 scaledHeight=1920 cropX=28 cropY=0
```

**缩放裁切命令**（每张一次，输入是 §2 拉回来的 PNG）：

```sh
node compatibility/build/build-screenshots.mjs compat-tmp/shot-01-tree.png docs/store/screenshots/01-tree.png
node compatibility/build/build-screenshots.mjs compat-tmp/shot-02-note.png docs/store/screenshots/02-note.png
node compatibility/build/build-screenshots.mjs compat-tmp/shot-03-about.png docs/store/screenshots/03-about.png
```

每条命令打印**三行**：① `source … is a PNG 1320x2232`（源图格式与尺寸）；② `wrote … PNG 1080x1920, N
bytes`（写出路径、尺寸与字节数）；③ `scale=… cropX=… cropY=…`（那五个数）。写盘**之前**脚本用
`readImageSize()` 复核一遍：产物不是 PNG 或不是正好 **1080×1920** 就打印一行、退出 1，**一个字节都不写**。
裁切框若装不进缩放后的图，`renderShot()` 直接抛错（不会偷偷裁小）。三张各 ≤5MB 由用例
`qa/store-ready/T-09/case-01-shot-geometry.test.mjs` 在仓库里再判一次。

缩放用的是**面积平均**（每个输出像素按覆盖长度加权混合邻接源像素），不是最近邻：0.86 的缩放下最近邻会让
18 px 的字形抖，每隔一列的字会少一笔。

### 为什么是裁，而不是「换个比例拍」

手机屏幕是 **0.5914 = 1320/2232**（约 9:15.2），商店要的是 **0.5625 = 1080/1920**（9:16）。前者比后者
**宽 5.1%**（`(0.5914 − 0.5625) ÷ 0.5625`）。高度对齐到 1920 之后，宽度还剩 1136，比 1080 多 56 px，
所以缩放后**总宽度的 4.9% 被裁掉**（`56/1136`），**每边 2.46%**（`28/1136`）。

---

## 4. 28 px 为什么可以裁：它落在留白里

裁掉的两条边各 28 输出 px，换算成另外两种单位：

- **源（设备）像素**：`28 ÷ 0.860215 = 32.55` 源 px（`qa/store-ready/T-09/case-01` 那一行把一位小数丢掉半个，写作 **32.5**）；
- **CSS 像素**：`32.55 ÷ 3 = 10.85` CSS px（密度 3）；
- 换一条路核对：`440 × 28 ÷ 1136 = 10.845` CSS px —— 两条路必须一致，不一致说明视口不是 440 CSS px。

**这 10.85 CSS px 落在树屏的留白里，不落在手柄上。** 今天树行的列表离窗格左边 **18 CSS px**：`--order-root-inset`
（`web/apps/client/src/harmony/mobile-tree.css:68`）用在 `.tn-tree-rows` 的 `padding-inline-start`（`:256`），
手柄在这 18 px **之后**，所以被裁掉的那条边里既没有手柄也没有字，只有窗格自己的底色。

手柄本身是 `.tn-tree-toggle`（`mobile-tree.css:410-426`，不是旧版说的 `:49-62`）：44 CSS px 见方的触摸区，
箭头字形 `font-size: var(--order-chevron)`（`--order-chevron: 1.5em` 定在 `:72`，`:421` 用上），收起时是 `>`、展开时是 `▾`。

**余量**：树行的留白从 18 px 起，所以树行那一条边的余量是 `18 − 10.85 = 7.15` CSS px。三屏里**最紧的不是树行，
是搜索框**：树屏顶部那个圆角搜索框的左圆角在 **12.00 CSS px**（T-06 证据 §4），余量 `12.00 − 10.85 = 1.15` CSS px。
上一版记下的余量是 `13 − 10.85 = 2.15` CSS px——那是树行手柄还在 13 CSS px 位置、树行前面还没有 18 px 留白时的
几何，这个数就是当初敢按 28 px 裁的来由，也是 `qa/store-ready/T-09/case-01` 仍钉着的那个等式。树行那一条边的余量今天比它宽（7.15），但整屏最紧的地方只有 1.15 CSS px——所以下面的硬条件没有松动。

**硬条件（拍摄前逐屏检查）**：任何一屏，如果**最左边 11 CSS px** 内已经有文字、边框或色块，那一屏**不许裁**。
10.85 小于 11，而现在实测的余量只有 1.15 px（树屏的搜索框圆角就从 12.00 px 起），所以三屏都要人眼确认：
不成立就换一屏拍或改拍法，**不要**把余量吃掉。

**02 笔记屏有一处必须注意（实测，踩过一次）**：笔记编辑器把**笔记图标**画在左 **8.67 CSS px**（26 设备 px）
处，那在 11 px 线以内，所以**带图标的取景不许裁**——第一次拍的时候直接裁了，产物里图标的圆边被切掉。
正确取景：进笔记后**向下滚一小段**，让图标移出画面（标题会留在顶部工具条里），画面里最左的内容变成正文标题。

**三屏实测的「最左内容」**（T-06 证据 §4，`docs/evidence/release-1-0-5/T-06-shots.md`）：树屏 **12.00**、笔记屏 **12.00**、
关于页 **18.00** CSS px；对应的余量是 1.15 / 1.15 / 7.15 CSS px。树屏最左的是搜索框的左圆角，不是树行——
树行要到 18 px 才起。

---

## 5. 拍完自己复核

```sh
# 三张都必须是 PNG、1080×1920、≤5MB（裁切命令已经判过一次，这里是第二遍）
node --input-type=module -e "import{readFileSync}from'node:fs';import{readImageSize}from'./compatibility/build/build-screenshots.mjs';for(const f of['01-tree','02-note','03-about']){const b=readFileSync('docs/store/screenshots/'+f+'.png');const s=readImageSize(b);console.log(f,s.format,s.width+'x'+s.height,b.length+' bytes');}"
```

同一件事由 `qa/store-ready/T-09/case-01-shot-geometry.test.mjs` 再判一次（尺寸、体积、非纯色）。

人眼还要看三件脚本判不到的事：① 左边 11 CSS px 没有内容被切掉（尤其 02：图标必须已经滚出画面）；
② 三张是同一次会话、同一个主题；③ 「关于」页文字读得清（它是审核会读的那一页）。

---

## 6. 不认识的文件：硬失败

脚本只认两种文件头：**PNG 的 IHDR** 与 **JPEG 的 SOF**。其它一切——WebP、GIF、被截断的 PNG 头——都会抛错，
命令行打印**前 8 字节的十六进制**加一句 `expected PNG or JPEG`，退出码 **1**，**不写半个产物**：

```
build-screenshots: first 8 bytes 52 49 46 46 24 00 00 00: expected PNG or JPEG (neither a PNG signature nor a JPEG start-of-image)
```

`52 49 46 46` 是 RIFF（WebP 就在里面），`89 50 4E 47` 是只剩签名的 PNG —— 拿到文件的人看一眼就知道自己
手里是什么，而不是只收到一句「invalid image」。`docs/store/screenshots/` 里半张写坏的 PNG 和真截图分不出来，
所以拒绝时什么都不写。

---

## 7. 重拍时的顺序

1. 手机上把演示笔记本准备好（几篇中性文字的笔记），三张要出现的屏都能进得去；
2. §2 两条命令，三张各一次；拍 `02` 时进笔记后**向下滚一小段让笔记图标移出画面**（否则按 §4 的硬条件这一屏
   不许裁，硬裁会切掉图标的圆边）；
3. §3 三条缩放裁切命令；
4. §5 复核尺寸；
5. 删掉 `compat-tmp/`（它不在 `.gitignore` 里）；
6. 把设备型号、原图尺寸、三张尺寸与体积、时间写进 `docs/evidence/release-1-0-6/T-06-shots.md`（**新起一份**，今天仓库里还没有它，重拍那次作业建它；`docs/evidence/release-1-0-5/T-06-shots.md` 是 1.0.5 那一轮的历史读数，不要改写它）。
