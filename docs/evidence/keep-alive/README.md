# 一个连接答 82 个请求：省下 120 ms，以及中途踩到的 41 ms 陷阱

T-62（作业 `keep-alive`，M1）。上一个作业把宿主服务器改成「连接之间并发」，冷启动到第一棵树行从
1788.9 掉到 1535.0 ms，但布局那 153 个分块仍要 **276–334 ms**（上一个作业的读数；本作业重建的改前是 286–345，见 §5）——因为服务器每个回答都发
`Connection: close` 并关连接，浏览器几乎每个请求新开一条 TCP（`qa/gaps.md` G66）。本任务打开
HTTP/1.1 持久连接。

**一句话结果：同一连接上顺序答多个请求这件事做成了——每次冷启动的 324 个请求从 324 条连接变成
6 条（每条 35–82 个请求）——冷启动到第一棵树行从 1527.1 降到 1406.6 ms（−120.5 ms，−7.9 %），
布局批的跨度从 308.3 降到 219.0 ms（−29.0 %），每块从 2.00 降到 1.42 ms。中途有一个「只开
keep-alive、别的都不改」的版本反而慢了 1292 ms，原因写在下面第 6 节，它是这份文档里最有用的一段。**

## 1. 改了什么，没改什么

| 文件 | 改动 |
| --- | --- |
| `entry/src/main/ets/core/http-session.ts` | **新建** —— 一条连接的请求循环：空白行定界、按 `Content-Length` 跳过请求体、keep-alive 决策、一次只交出一个请求、空闲截止。纯 TypeScript，无 `@ohos.*`，`qa/T-62/case-01` 直接在 Node 里加载它 |
| `entry/src/main/ets/host/AssetHttpServer.ets` | 每条连接一个 `HttpSession`；`onMessage` 只解码和泵；`sendBytes()` 多一个 `keepAlive` 参数（它同时决定 `Connection` 头的值和连接去向）；**响应头其余三个字段、状态码、正文一字未改**；`[HTTP] start` 多一个 `conn=<id>` 字段；新增 `[HTTP] connection state=open/close` 两行（DoD 4 要的「每连接请求数 / 挂起连接数」就是这两行数出来的） |
| `qa/T-62/case-01-http-session.test.mjs` | **新建** —— 16 个用例：12 个钉循环本身，4 个把「服务器接上了循环」当源码文本钉住 |
| `compatibility/dist-manifest.sha256` | **没有变**。两次构建都报同一个 manifest sha256（见第 9 节），因为本任务的改动不碰 `rawfile/standalone/` 的打包输入 |

被删掉的是宿主自己那份临时缓冲：`pending`、`scanned`、`lastActivity` 三个按连接的表搬进了
`HttpSession`。一个连接的头缓冲有两个主人，正是「一个请求被答两次或丢掉」的形状。

`respond()` 里的映射、Host 逐字校验、`/api/**` 的归属判定、1 MB 单次写上限、`sweepIdle` 的 10 s
规则都逐项保留；`qa/T-04b`、`qa/T-04`、`qa/T-20`、`qa/T-60` 那些盯这几条的用例全绿。

## 2. 这个文件夹里有什么

| 文件 | 内容 |
| --- | --- |
| `cold-base-1.txt` … `cold-base-3.txt` | **改前**三次冷启动。基线是本任务自己构建的：同一棵树的父提交（`7cbca88`）编译出来的 HAP，同一天、同一台设备、同一套抓取脚本 |
| `twowrites-1.txt` … `twowrites-5.txt` | 中间态五次冷启动：只开 keep-alive、回答仍分两次写。**这一组是负结果，留着**，见第 6 节 |
| `coalesced-1.txt` … `coalesced-5.txt` | **改后**五次冷启动（提交的那一版） |
| `response-check.txt` | 设备上真机取证的 25 项：两个文件的 sha256 与 `rawfile` 比、头与状态码、同一条 socket 上两个请求、HEAD、>1 MB 正文、坏 Host 403 后连接关闭 |
| `batch-span.mjs` | 从这些抓取文件里重算布局批跨度的小脚本（定义见第 5 节）。跑 `node docs/evidence/keep-alive/batch-span.mjs` |

每个抓取文件由两段组成：上面是 T-58/T-59/T-60 那份白名单的页面行（`[PROBE] page end`、
`[MEASURE-SEGMENT]`、`[MEASURE-MARK]`、`[MEASURE-PHASE]`、`[MEASURE-FETCH]`、以及从
`ARKWEB-CONSOLE` 解包出来的 `[MEASURE-LONG]` / `[MEASURE-LOAF]`），下面是
`# ---- http-lines v=1 ----` 之后宿主自己的行，带 epoch 秒。改后那几组多两个字段/行：
`[HTTP] start ... conn=<id>` 与 `[HTTP] connection state=open|close ...`。

## 3. 窗口：页面时钟，毫秒

仪器与 T-58/T-59/T-60 相同：窗口从闪屏写 `Loading the application...`（
`[MEASURE-SEGMENT] name=splash-application`）开到第一棵树行（`[MEASURE-PHASE] phase=first-tree-row`）。

| 跑次 | 构建 | `splash-application` | `first-tree-row` | `splash-hidden` | 窗口 | 首行后多久收闪屏 |
| --- | --- | --- | --- | --- | --- | --- |
| base 1 | 改前 | 966.2 | 1517.6 | 1553.6 | 551.4 | 36.0 |
| base 2 | 改前 | 962.0 | 1502.8 | 1537.4 | 540.8 | 34.6 |
| base 3 | 改前 | 946.6 | 1561.0 | 1595.1 | 614.4 | 34.1 |
| 1 | 改后 | 963.6 | 1422.9 | 1459.2 | 459.3 | 36.3 |
| 2 | 改后 | 943.3 | 1395.7 | 1430.2 | 452.4 | 34.5 |
| 3 | 改后 | 972.3 | 1433.8 | 1467.8 | 461.5 | 34.0 |
| 4 | 改后 | 959.9 | 1402.7 | 1438.2 | 442.8 | 35.5 |
| 5 | 改后 | 933.4 | 1377.9 | 1412.5 | 444.5 | 34.6 |

| | 改前（3 跑） | 改后（5 跑） | 变化 |
| --- | --- | --- | --- |
| `first-tree-row`，均值 | **1527.1** | **1406.6** | **−120.5 ms（−7.9 %）** |
| `first-tree-row`，中位数 | 1517.6 | 1402.7 | −114.9 ms（−7.6 %） |
| 窗口，均值 | 568.9 | 452.1 | −116.8 ms（−20.5 %） |
| 窗口，中位数 | 551.4 | 452.4 | −99.0 ms |
| `splash-application`，均值 | 958.3 | 954.5 | −3.8 ms（噪声） |
| `splash-hidden`，均值 | 1562.0 | 1441.6 | −120.4 ms |
| 首行到闪屏消失，均值 | 34.9 | 35.0 | 一样 |

闪屏本身没有被改、没有被提前：`splash-application` 在噪声内不动，闪屏仍在首行之后约 35 ms
消失（与 `qa/gaps.md` G69 记的 32.0–34.5 ms 同一量级）。省下的全在「闪屏已经显示、树还没画完」
那一段。**−120.5 ms 占改前 1527.1 ms 的 7.9 %。**

## 4. 每连接请求数、挂起连接数（DoD 4）

改后每次冷启动的 324 个请求全部落在 **6 条连接**上，每条 35–82 个：

| 跑次 | 请求数 | 连接数 | 每条连接上的请求数 | 开过的连接 | 关掉的连接 | 抓取时仍开着 | 关闭原因 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 改后 1 | 324 | 6 | 81, 54, 54, 47, 44, 44 | 6 | 6 | 0 | `idle`×6 |
| 改后 2 | 324 | 6 | 68, 63, 51, 49, 48, 45 | 6 | 6 | 0 | `idle`×6 |
| 改后 3 | 324 | 6 | 78, 56, 51, 50, 45, 44 | 6 | 6 | 0 | `idle`×6 |
| 改后 4 | 324 | 6 | 77, 52, 50, 50, 49, 46 | 6 | 6 | 0 | `idle`×6 |
| 改后 5 | 324 | 6 | 82, 57, 54, 50, 46, 35 | 6 | 6 | 0 | `idle`×6 |

怎么数出来的：`[HTTP] start ... conn=<id>` 按 `conn` 分组就是「每连接请求数」；
`[HTTP] connection state=open` 的行数就是「开过几条」；`state=close` 行里的 `requests=` 是这条连接
答过几个，`open=` 是关闭那一刻还开着几条，最后一条 `state=close` 的 `open=` 就是「挂起连接数」。
五次都是 0，且六条全部以 `reason=idle` 结束——**10 s 空闲清扫照旧在干活**，不是连接泄漏。

**改前那一列只能由代码说**：父提交的服务器发完一个回答就关连接，所以「每连接请求数」恒为 1、
「开过几条」恒等于请求数（324）。那个构建没有 `state=open` 这行可数——新增的日志行是本任务加的，
这也是为什么改前侧的这两列是构造事实而不是日志读数，这一点必须说清。

同时，六条连接里最多的一条答了 **82** 个；`MAX_CONNECTIONS` 是 32，`SERVE_CONCURRENCY_LIMIT`
是 16——上限没有一个被摸到，和 G66 的判断一致：真正的瓶颈在客户端要不要复用连接。

## 5. 布局批本身（DoD 4 / 6）

同一条定义在每一份抓取上重算（`batch-span.mjs`）：批次是 `cold-base-1` 里那 154 个
`/src/` 布局分块的 **同一组 URL**（两次构建的页面包逐字节相同、每份抓取都是同样的 324 个宿主
请求，所以每一跑问的是同一批文件），跨度是「第一个请求进 `respond()`」到「最后一个请求开始写」，
每块是跨度除以 154。

| 跑次 | 构建 | 批内请求 | 跨度 | 每块 |
| --- | --- | --- | --- | --- |
| base 1 | 改前 | 154 | **294 ms** | 1.91 ms |
| base 2 | 改前 | 154 | **286 ms** | 1.86 ms |
| base 3 | 改前 | 154 | **345 ms** | 2.24 ms |
| twowrites 1 | 中间态 | 154 | 1087 ms | 7.06 ms |
| twowrites 2 | 中间态 | 154 | 1140 ms | 7.40 ms |
| twowrites 3 | 中间态 | 154 | 1198 ms | 7.78 ms |
| twowrites 4 | 中间态 | 154 | 1157 ms | 7.51 ms |
| twowrites 5 | 中间态 | 154 | 1153 ms | 7.49 ms |
| 1 | 改后 | 154 | **225 ms** | 1.46 ms |
| 2 | 改后 | 154 | **225 ms** | 1.46 ms |
| 3 | 改后 | 154 | **227 ms** | 1.47 ms |
| 4 | 改后 | 154 | **214 ms** | 1.39 ms |
| 5 | 改后 | 154 | **204 ms** | 1.32 ms |

- **改前 286–345（均值 308.3），改后 204–227（均值 219.0）：−89.3 ms，−29.0 %。**
- 每块 **2.00 → 1.42 ms（−0.58 ms）**。
- 省下的 89.3 ms 占改前首树行 1527.1 ms 的 **5.8 %**；首树行总共省 120.5 ms，剩下的约 31 ms
  在批以外的请求上（同一批连接复用，`/src/` 之外的零散请求也受益）。

同一条抓取里还有两个间接指标（同一批连接复用后才可能出现）：`[HTTP] start` 之间 0 ms 间隔从
35–38/153 升到 39–49/153；`[HTTP] request` 的总数两版都是 324，一个请求都没多、没少。

## 6. 中途踩到的陷阱：只开 keep-alive 反而慢 1292 ms（这段最有用）

第一版改后是「只把 `Connection` 头改成 keep-alive、答完不关连接」，其余一字不改。它确实把 324 个
请求压到了 6 条连接（每次跑最多的一条 72–82 个，最少的一条 44–48 个），但冷启动到首树行 **1527.1 → 2819.0 ms（+1292 ms，慢 1.8 倍）**，
布局批 **308.3 → 1147 ms**，每块 **2.00 → 7.45 ms**。

数字指到哪里：

| 指标 | 改前（1 条连接/请求） | 只开 keep-alive |
| --- | --- | --- |
| 同一 socket 上「上一个请求进 `respond()`」到「下一个请求到达」的中位间隔 | — | **41 ms** |
| 该间隔落在 30–70 ms 的次数 | — | **251–255 / 318** |
| 首树行，均值 | 1527.1 | 2819.0 |
| 每块 | 2.00 ms | 7.45 ms |

41 ms 是「Nagle 算法 + 对端延迟 ACK」的典型值，而形状也对得上：`sendBytes()` 当时把**一个回答写成
两次** `connection.send()`——先写头，再写正文。持久连接上，第二次小写在第一次还没被 ACK 之前被
Nagle 压住不发出，而对端收到一个小段后把 ACK 延迟约 40 ms 才发；客户端在等正文，服务端在等 ACK，
于是每个请求多付一次 40 ms 定时器。`Connection: close` 的时候看不出来，因为关连接时 FIN 会把缓冲
立刻冲出去。

**修法：一个回答一次写。** `sendBytes()` 现在把头与正文拼成一个 `Uint8Array` 一次发出（只要总长
≤ 1 MB，也就是 `maxChunk()` 的同一上限；超过 1 MB 的回答仍走「头 + 满上限分段写」的原路径）。
字节、顺序、`Content-Length` 全不变，只是少了那次多余的写。改完每块从 7.45 ms 落到 1.42 ms——
**比改前的 2.00 ms 还低**，因为连接已经在了。

这条经验留给下一个碰这块代码的人：**这台设备上，持久连接里一个回答要么一次写完，要么就得
显式关掉 Nagle（`setExtraOptions({ TCPNoDelay: true })`，`@ohos.net.socket` 有，本任务没用）。**
两种修法我都找到了；选了「一次写」是因为它不引入平台 API、不改任何字节，而且量出来够用。如果
将来出现必须分两次写的回答（比如再加一个响应头流），那时才需要动 Nagle 选项。

## 7. 响应没变（DoD 3）

设备上做，端口转发 `hdc -t 8AZUT26915005580 fport tcp:19281 tcp:19281`，用真 socket 读真回答，
原文见 `response-check.txt`（25 项全过）。

| 请求 | 回答 | 打包的 `rawfile/standalone/` 文件 | 相等 |
| --- | --- | --- | --- |
| `GET /src/local-bridge-DM_A8gcz.css` | 2312 字节，`sha256 F1502E2B…93FC9B8` | 2312 字节，`sha256 F1502E2B…93FC9B8` | **是** |
| `GET /src/rendering-M1S--iyv.js` | 6064 字节，`sha256 54A4E42F…C31EE45` | 6064 字节，`sha256 54A4E42F…C31EE45` | **是** |
| `GET /src/typescript-DS6hkBfC.js`（>1 MB，走分段写） | 3522845 字节，`sha256 F4FC7876…1D528372` | 3522845 字节，`sha256 F4FC7876…1D528372` | **是** |

前两个 sha256 与 `docs/evidence/split-600/server-README.md` 记的**逐字符相同**——同一批文件在两次
作业里字节没动过。

头与状态码，逐行读的原文：

```
HTTP/1.1 200 OK
Content-Type: text/javascript; charset=utf-8
Content-Length: 6064
Cache-Control: no-cache
Connection: keep-alive
```

其余几行同样读出来的：

| 请求 | 回答 |
| --- | --- |
| `GET /src/local-bridge-DM_A8gcz.css` | `200`，`text/css; charset=utf-8`，`no-cache`，2312 字节，`Connection: keep-alive` |
| 同一条 socket 上的**第二个**请求 | `200`，同一个文件，字节相同——连接确实被复用了 |
| 带 `Content-Length: 4` + `JUNK` 的请求 | `200`，正文仍是文件本身（junk 被按字节跳掉，没有污染连接） |
| `HEAD /src/rendering-M1S--iyv.js` | 无正文，`Content-Length: 6064` 保留，连接不关 |
| `GET /src/typescript-DS6hkBfC.js`（3.5 MB） | `200`，字节相等，`Connection: keep-alive`，**答完之后这条连接还能再答一个请求** |
| 坏 Host（`Host: evil.example`） | `403`，正文 `bad host`，`text/plain; charset=utf-8`，`Connection: close`，socket 随后关闭 |

唯一变化的头就是 `Connection`：200 写 `keep-alive`，错误回答（403/400/500）仍写 `close`——也就是
说**错误路径上和改前一模一样**，这正是 ADR 里「错误即关」那句。

## 8. 闭合集合仍然闭合（DoD 4）

13 份抓取（3 改前 + 5 中间态 + 5 改后）逐份数：

| 行 | 份数 |
| --- | --- |
| `[MEASURE-SEGMENT]` | **9**（`splash-service-worker`、`splash-worker-modules`、`splash-sqlite`、`splash-database`、`splash-core`、`splash-becca`、`splash-application`、`splash-interface`、`splash-notes`） |
| `[MEASURE-MARK]` | **1**（`app-chunks-fetched`） |
| `[MEASURE-PHASE]` | **11**（10 个时刻 + `phases=9/10 absent=1` 汇总行） |

一个名字都没往任何闭合集合里加。宿主侧：13 份抓取里 `[HTTP] start` 都是 **324**、`status=200` 覆盖
全部请求、`[HTTP] sw-missing` **0** 行、`[HTTP-ERROR]` **0** 行（两种构建都是）。

`[MEASURE-FETCH]` 的行数在构建之间会差 3–4 行（改前 22，改后 25–26，中间态 19–22）。这些是页面自己
走 Service Worker 的 `/api/**` 调用（频道 A，与这个服务器无关）：多出来的几条是
`/api/search?searchString=#aiQuickAction`、`/api/search?searchString=#textSnippet OR #snippet` 和
一次额外的 `/api/tree/load`，也就是应用在同样 18 s 窗口里多做了几步闲时的懒加载。**宿主侧的
324 个请求在两种构建里都是一个不差**，所以这不是请求集合变了。

界面：改后构建上截了一张图（`.dsh-crew/jobs/keep-alive/ui-after.jpeg`，随作业目录消失），笔记
「测试」的标题二到标题六、正文、底栏、树都正常。比截图更硬的证据是：两个构建的页面包
`packed-files`、`packed-bytes`、`manifest sha256` 三个数完全相同（第 9 节），而每个回答的字节都
按第 7 节逐个比过——页面拿到的东西一样，画出来就只能一样。

## 9. 构建身份

| 构建 | `packed-files` | `packed-bytes` | `manifest sha256` |
| --- | --- | --- | --- |
| 改前（3 跑） | 2562 | 111025521 | `737dd8f16cbf5d21428623ffd13d78ac8d2cb4cbc57e2a88b38c02e744eb963b` |
| 改后（5 跑） | 2562 | 111025521 | 同上 |

**两个构建共享这三个数，这是预期不是错**：本任务的改动在 ArkTS 宿主代码里，不进
`rawfile/standalone/`。所以页面侧一个字节没动，动的只有答它的服务器——这正是窗口对比干净的
原因，也说明 `compatibility/dist-manifest.sha256` 不该被这次构建重写（它确实没被重写，
`git status` 干净）。判据因此不能是包摘要，而是：同 socket 上每连接请求数 1 → 35–82、
`Connection` 头、以及 `AssetHttpServer.ets` 的那份 diff。

顺带一个**没动、只报告**的发现：`docs/evidence/split-600/server-README.md` 记的同一棵树的构建是
`2562 / 111024183 / fdb37b42…`，而本仓库现在（父提交 `7cbca88`，未改动的
`compatibility/dist-manifest.sha256`）是 `2562 / 111025521 / 737dd8f1…`——文件数一样、总字节差
1338。第 7 节抽查的两个文件与 split-600 记的 sha256 逐字符相同，所以差的在别处；这不是本任务
的范围，交由 PM 判断。

## 10. 先红后绿（DoD 5）——先让用例失败、再让它通过

全量套件：提交前 1 条红（qa/T-07/case-33-clean-after-build，因为 AssetHttpServer.ets 未提交），提交后 240 套件 / 1656 用例 / 0 失败；数字见 commit message。

跑次标签：cold-base-<n> = 改前，	wowrites-<n> = 中间态（两次写），coalesced-<n> = 改后。

用例 `qa/T-62/case-01-http-session.test.mjs`，单跑 `node --test qa/T-62/case-01-http-session.test.mjs`。

**红一：`http-session.ts` 还不存在。**

```
Error [ERR_MODULE_NOT_FOUND]: Cannot find module
  'D:\Trilium_Harmony_web\entry\src\main\ets\core\http-session.ts' imported from
  D:\Trilium_Harmony_web\qa\T-62\case-01-http-session.test.mjs
✖ qa\T-62\case-01-http-session.test.mjs (46.1184ms)
ℹ tests 1   ℹ pass 0   ℹ fail 1
```

**绿一：循环写完，12 个循环用例全绿；剩下 4 个「服务器接上了没有」还是红的（服务器还没改）。**

```
ℹ tests 16   ℹ pass 12   ℹ fail 4
✖ DoD 2: one session is built per connection, from the contract's own two limits
✖ DoD 2: the connection header is the one thing the response decides, and the old constant is gone
✖ DoD 2: the answer tells the loop it is written, and only then may the next request start
✖ DoD 2: the hard limits this task must not move are still in force
```

**绿二：服务器接上之后，16/16。**

```
✔ DoD 1: two requests on one connection each get exactly one answer, in the order they arrived
✔ DoD 1: a pipelined second request is held until the first answer is written
✔ DoD 1: a request is delimited by its blank line, not by the chunk it arrived in
✔ DoD 1: a request that declares a body is skipped by Content-Length, so the next request parses
✔ DoD 1: a body length that cuts a character in half closes the connection instead of guessing
✔ DoD 1: a keep-alive answer leaves the connection open and able to serve another request
✔ DoD 1: a client that says Connection: close gets its answer and then the connection ends
✔ DoD 1: Connection: close is found whatever its case or position, and HTTP/1.0 defaults to closing
✔ DoD 1: a request body the loop cannot frame (chunked) closes the connection after the answer
✔ DoD 1: the idle deadline closes the connection, and activity pushes it out
✔ DoD 1: a head past the byte cap is refused, and a head at the cap is still read
✔ DoD 1: the loop reads the same head boundaries serve-plan.ts scans for
✔ DoD 2: one session is built per connection, from the contract's own two limits
✔ DoD 2: the connection header is the one thing the response decides, and the old constant is gone
✔ DoD 2: the answer tells the loop it is written, and only then may the next request start
✔ DoD 2: the hard limits this task must not move are still in force
ℹ tests 16   ℹ pass 16   ℹ fail 0
```

期间还红过一次、并且是**用例自己的错**：`a body length that cuts a character in half` 最初用
`'e\u0301'`（3 字节）配 `Content-Length: 1`，那并不会切断字符；改成 `'\u00e9'`（2 字节）后
才真的切在字符中间。代码没为它改一个字。

## 11. 接口与状态机

```ts
export interface SessionRequest { head: string; keepAlive: boolean; }
export interface HttpSessionOptions { maxHeadBytes: number; idleMs: number; }

export class HttpSession {
    constructor(now: number, options: HttpSessionOptions);
    feed(chunk: string, now: number): void;          // 一个 socket 数据块（已解码成文本）
    next(now: number): SessionRequest | null;         // 下一个完整请求，或 null
    answered(now: number, keepAlive: boolean): void;  // 这个回答写完了
    close(): void;
    closed(): boolean;
    claimTooLarge(): boolean;                         // 头超 maxHeadBytes：认领一次 400、并关连接
    idleExpired(now: number): boolean;                // 静了 idleMs：清扫关它
    served(): number;                                 // 这条连接答过几个
}
```

- **定界**：缓冲区里找 `\r\n\r\n`，扫描位置接着上次停的地方继续（回退 3 字节，让跨块的分隔符
  也能被找到）；超过 `maxHeadBytes` 就置上界标记。`qa/T-62/case-01` 把「每个前缀上
  『头是否完整』」和 `serve-plan.ts` 的 `scanHead()` 逐字节对齐比过——这份扫描是第二个实现
  （纯模块不能 import `serve-plan.ts`，见文件头注释），所以用用例把两者钉在一起。
- **缓冲区有硬上界**（评审第一轮的发现）：扫描只在「没有回答在飞」时跑，所以「回答在飞」那个
  窗口曾是唯一没有任何上界的地方——而这台机器上回环端口的任何进程都够得着它。现在 `feed()` 在
  在飞时把缓冲封在 `本请求剩余正文 + 2 × maxHeadBytes`：正常 pipeline（两个头）照常放行，超过
  就**直接关连接、不写第二个回答**（400 那条路不能用：它得写在已经飞着的回答旁边，一个 socket
  上两个写就是坏回答）。
- **头太大只认领一次**：`claimTooLarge()` 而不是一个可以反复读的旗标——第一次调用返回 `true`
  并把连接关掉，之后每个数据块都返回 `false`。用一个只读旗标的话，400 自己还在写的时候又到一段
  数据，就会并排再写一个 400（评审同一条发现里指出的那半个窗口，见下面第 14 节）。
- **`Content-Length` 定界**：请求若声明了正文，正文按**字节数**跳过（逐字符累加 UTF-8 长度，
  代理对按 2 字符 4 字节）；长度切在字符中间、声明了 `Transfer-Encoding`（chunked 没法按字节跳），
  或者声明得比 `maxHeadBytes` 还大（这个服务器只答 GET/HEAD，正文纯粹是为了不串位才跳过，跳过的
  长度不该由对端随便填），就答完这个请求再关连接，而不是猜一个边界。`serve-plan.ts` 的编号常量
  和这里**没有第二份**：`maxHeadBytes` / `idleMs` 由宿主传入 `MAX_REQUEST_HEAD_BYTES` 和
  `CONNECTION_IDLE_TIMEOUT_MS`，`case-01` 把「用名字传进去、宿主里不许出现数字」当源码文本钉住。
- **keep-alive 决策**：`Connection` 里有 `close`（不区分大小写、任意位置）→ 关；否则
  `HTTP/1.1` → 留；`HTTP/1.0` 只有写了 `keep-alive` 才留。宿主再加一条自己的：**只有 200 才留**，
  错误回答照旧关（ADR 的「错误即关」）。
- **一次只答一个**：`next()` 在 `answered()` 之前不再交任何东西，哪怕第二个请求已经在缓冲区里
  ——两个写交错就是坏回答。这条是 ADR 风险段点名的那条。
- **空闲截止**：`idleExpired(now)` = `now - 最后一次活动 >= idleMs`，`>=` 与 `serve-plan.ts` 的
  `idleTimedOut` 同一条规则（用例在边界两侧各比一次）。活动 = 收到字节或写完一个回答。

## 12. 这份表不能说什么

- **不能在 30–70 ms 那件事上给「Nagle」当法医结论**：41 ms 的间隔、成批出现、以及「一次写就消失」
  三点合起来只指向它，但设备上没有抓到内核层的证据（没有 `TCP_NODELAY` 的读数、也没有
  `tcpdump`）。要坐实得再加探针。
- **不是交替 A/B**：改前三次先跑（用父提交构建），然后中间态五次，最后改后五次。中间隔了两次
  构建和一次安装，设备的热状态、数据库大小都可能漂。省下的 120 ms 远超三次改前跑之间的散布
  （1502.8–1561.0），但最窄的地方是绝对值，不是方向。
- **改前侧的「每连接请求数 = 1」是代码事实，不是日志读数**（那个构建没有 `conn=` 和
  `state=open` 行）。
- **没有暖路径**：从后台回来是 T-57 的表（`docs/evidence/resume-chunks/resume-README.md`），本任务
  没测。
- **没有 `Trilium-0.107.0/`**：一个字没改。
- **超出 1 MB 的回答仍分两次写**（头 + 满 1 MB 分段），所以那类文件在持久连接上仍会付一次约
  40 ms 的 Nagle 延迟。抓到的那 324 个请求里有 **2 个** 这种回答（每一份抓取都有：/server-assets/help/help_content.json 2 392 374 字节、/src/src-XqhZQBGG.js 1 682 137 字节），所以第 3、4 节的改后数字已经含了这两次分段写；真正没被测到的是更大的 3.5 MB / 6.5 MB 两个文件，它们不在一次冷启动的请求集合里。（`[HTTP] request` 的 `bytes=` 都远小于
  1 MB），但它们确实存在（`src/typescript-…js` 3.5 MB、`src/Spreadsheet-…js` 6.5 MB），第 7 节
  只验证了它们的字节正确、连接能继续用。

## 13. 抓取怎么做的

一台设备（`8AZUT26915005580`），一次安装，然后冷启动；不卸载、不清应用数据。

```sh
# 改前：把 AssetHttpServer.ets 换回父提交那一版、http-session.ts 移出树外，然后
node compatibility/build/build-hap.mjs
hdc -t 8AZUT26915005580 install -r entry/build/default/outputs/default/entry-default-signed.hap
# 每次跑：
hdc -t 8AZUT26915005580 shell aa force-stop com.leo50896.triliumnotes
hdc -t 8AZUT26915005580 shell hilog -r
hdc -t 8AZUT26915005580 shell aa start -a EntryAbility -b com.leo50896.triliumnotes
# 等 18 s（树已出、10 s 空闲清扫也已发生），然后：
hdc -t 8AZUT26915005580 shell hilog -x -v epoch > raw.txt
node .dsh-crew/jobs/keep-alive/capture.mjs raw.txt docs/evidence/keep-alive/<name>.txt
```

抓取脚本在作业目录里（`capture.mjs`，随作业消失），它做的事就是这份文档第 2 节写的两段过滤，
外加把统计打印出来——第 3、4、5 节的数字都是**写盘之后从文件里读回来**算的。重算布局批跨度用的
是仓库里的 `batch-span.mjs`。所有文件 UTF-8、无 BOM、LF。

（`response-check.txt` 提交时被一次 Windows 重定向的编码往返弄坏了：文件开头 6 个垃圾字节，且
每两行之间多一个空行，内容本身没丢。第 14 节末尾记了修复，内容与原记录一字不差。）

## 14. 评审第一轮的修正（提交 `cab25ac` 之后）

M1 末的代码评审给了两条 blocking，都是真问题，都在 `http-session.ts` 这个循环里：

1. **回答在飞时缓冲区没有上界**。扫描只在「没有回答在飞」时跑，所以那一刻既不扫描也不做 8 KB
   检查，`feed()` 只管往里追加；回环端口任何进程都够得着，>1 MB 的回答又把窗口拉长。
   修法：`feed()` 里在飞时把缓冲封在 `剩余正文 + 2 × maxHeadBytes`（pipelined 的请求照常放行），
   超过就**关连接、不写第二个回答**——400 那条路不能用，它得写在已经飞着的回答旁边。
   另外补了一条同类的硬上界：`Content-Length` 声明得比 `maxHeadBytes` 还大的请求，答完就关
   （这个服务器只答 GET/HEAD；不补的话上界就变成对端随便填的数字）。改前那个构建本来就是每个
   回答都关连接，所以没有一条真实请求的行为变了。
2. **`skipBody()` 的四字节（代理对）分支零覆盖**：删掉它 16 条全绿。补了一条用例
   （`Content-Length: 4` + `😀` + 下一个请求 → 不关、下一个请求照常交出），并用一次变异验证它
   真的会红：把分支关掉，那条用例红（18/19），恢复后 19/19。

评审的 optional 三条：

- **头超限的 400 只能写一次**：评审建议 `session.tooLarge() && !session.closed()`。这个守卫
  其实关不上他们说的那个窗口——400 自己还在写的时候 `closed()` 仍是 false，再来一段数据仍然会
  并排写第二个 400。而「丢进 `serveQueue.run`」这条路走不通：`qa/T-60/case-01` 把
  `this.serveQueue.run(` 在整个宿主文件里钉成恰好一次、且必须在 `enqueue()` 里，我不能改别人的
  用例。所以「只认领一次」这件事搬进了循环：`tooLarge()` 换成 `claimTooLarge()`——第一次返回
  `true` 并把连接关掉，之后每个数据块返回 `false`。这样它成了可单测的性质，而不是宿主的裸分支
  （宿主没有单测）。
- `qa/T-62/case-01` 注释里的 `blanket` → `extra`（实际参数名）。
- `idleExpired` 与 `idleTimedOut` 的「两者同意」比较原来拿 `idleMs` 比，两边恒为 `true`，
  测不到东西；改成在边界**两侧**各比一次（`idleMs - 1` 与 `idleMs`）。

红/绿（`node --test qa/T-62/case-01-http-session.test.mjs`）：16 → 19 条。
两条 blocking 的用例先对着 `cab25ac` 的代码红过（17/19 通过，2 条红，红的是「在飞上界」与
「声明正文超上限」）；`skipBody` 的四字节分支与 `claimTooLarge` 各用一次变异证明用例会红。

**这一轮没有重建、没有装设备**（按评审的要求）：第 3–9 节的设备数字属于 `cab25ac` 那份构建；
本轮改动只碰循环的两个上界与宿主那条 400 分支，正常运行路径（无正文、无超界、无在飞洪水）逐字
未变。下一次装设备前需要重建一次 HAP——`qa/T-01/case-1-hap-build` 现在正是红的，红的就是这件事。

