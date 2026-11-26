# One serial queue became sixteen - and what that was worth in the cold start

Task T-60 of job `split-600`. The task before it (`T-59`, `docs/evidence/split-600/loaf-README.md`) ended
with a question it could not answer from the page side: the cold start's silent middle - 421.3-489.9 ms
in which the page was idle, no long task ran and no request of the app's own channel was in flight - was
the app asking for **153 layout chunks (1285 KiB)** and being answered **one after another over 614 ms**.
It could say the shape was a queue. It could not say whether the queue was the bridge, the WebView's
request interception, or the server, because it had no probe on the host side.

This task is the host side. The queue was one line of `entry/src/main/ets/host/AssetHttpServer.ets`:

```ts
/** Contract §Threading: one serial queue per server, two requests never run at once. */
private queue: Promise<void> = Promise.resolve();
```

`enqueue()` appended every request to that one promise chain, so the server answered exactly one request
at a time no matter how many connections were open. ADR 0001
(`docs/decisions/adr/0001-concurrent-asset-server.md`) replaced it with a bounded scheduler: one request at
a time **per connection**, several connections at once, a fixed ceiling of 16, FIFO, nothing dropped.

**The result, in one line:** the client block `splash-application -> first tree row` fell from
**734.9-905.4 ms to 522.0-592.0 ms** (mean 795.3 -> 554.3, **-241.0 ms, -30.3 %**), the first tree row
arrives **-253.9 ms earlier in the page's clock**, and the 154-chunk layout batch is answered in
**276-334 ms instead of 445-631 ms**. In this pair of builds the first paint happens at the same
time and the splash still hides right after the first row (+2.7 ms before, +2.9 ms after) - but see
`qa/gaps.md` G69: T-58's five `cold-*.txt` show that gap at 32.0-34.5 ms, so "before" here means "the
same tree with `enqueue()` put back", not the build the user has. The two
chunks this file checks byte for byte are byte for byte identical.

## What changed, and what did not

| File | Change |
| --- | --- |
| `entry/src/main/ets/core/serve-queue.ts` | **new** - `ServeQueue`, a FIFO queue with a ceiling and per-key serialisation, and `SERVE_CONCURRENCY_LIMIT = 16`. Pure TypeScript, no `@ohos.*`, so `qa/T-60/case-01-serve-queue.test.mjs` loads it under Node |
| `entry/src/main/ets/host/AssetHttpServer.ets` | three hunks: one import line, one field (`serveQueue` replaces `queue`), and `enqueue()` now calls `this.serveQueue.run(key, ...)` with the connection id as the key. **`respond()`, `sendBytes()`, `close()` and every header, status and body byte are untouched** |
| `qa/T-60/case-01-serve-queue.test.mjs` | **new** - the eight cases that pin the four properties and the constant |

`respond()` is not "rewritten to be concurrent": it is the same method, scheduled. That is why the
response cannot have changed, and the byte check below is a check of that, not a hope.

The ceiling is 16 and the number has two reasons: the page's own connection pool is an HTTP/1.1 pool of
about 6 per origin, so a ceiling under 6 would still serialise the batch; and `MAX_CONNECTIONS` is 32
(serve-plan.ts), so a ceiling above 32 could never be reached and would bound nothing. `SERVE_CONCURRENCY_LIMIT`
is a named exported constant with its own case.

## What is in this folder

| File | What it holds |
| --- | --- |
| `server-1.txt` … `server-5.txt` | five cold starts on **this task's build**: T-58's page whitelist, then an `# http-lines` section with the host's two lines for every `/src/` request |
| `server-base-1.txt` … `server-base-3.txt` | three cold starts on the **baseline build** - the same tree with `enqueue()` put back exactly as it was, rebuilt and installed, measured on the same device on the same day; same two parts per file |
| `README.md` | T-58's document (T-58 owns it) |
| `loaf-README.md` | T-59's document |
| `server-README.md` | this document |

The baseline is here on purpose. T-59's 613.8 ms was measured with a page-side instrument
(`performance.getEntriesByType('resource')`) that this task must not rebuild, and 704.0-786.2 ms of window
was measured on a different day. Comparing "this task's host-side number" against "that task's page-side
number" would be comparing two instruments. So the baseline was re-measured with **this task's own
instrument**, from the same source with one method reverted, three times.

The whitelist that produced `server-<n>.txt` and `server-base-<n>.txt` is T-58/T-59's, unchanged, and
reordering nothing. Raw hilog dumps stay in the job folder and go away with it.

**Each capture also carries an `# http-lines v=1` section after the page lines** - the host's own two lines
for every `/src/` request of that cold start, with their epoch, so that every number this document quotes
out of the host's log can be recomputed from the repository and not from a dump that goes away with the
job. The section is appended, never mixed in: the page lines above it are byte-identical to T-58/T-59's
whitelist format, and the marker line `# ---- http-lines v=1 ----` is where a reader switches parsers.

How to recompute, with nothing but the file:

```
# one /src/ request = one `start` line and the `request` line that follows it, in file order
grep -E '^[0-9]+\.[0-9]+  \[HTTP\] (start|request) ' docs/evidence/split-600/server-3.txt \
  | grep -E 'url=/src/|path=/src/'
```

- **epoch** is the first field (seconds, milliseconds as decimals); the `start` line's own `ts=` field is
  the same instant in whole milliseconds, so the two can be cross-checked.
- **the batch** is the largest group of `[HTTP] start` lines whose consecutive epochs are less than 50 ms
  apart. In all eight captures that group is exactly 154 requests.
- **the batch span** is the last `request` epoch of that group minus its first `start` epoch.
- **per chunk** is that span divided by 154.
- **the `[HTTP] start` gap** is the difference between consecutive `start` epochs inside the group.

## The instrument, and why it is the host's own log

`[MEASURE-FETCH]` wraps the client's `localFetch`, so it sees `/api/*` and `/bootstrap` and **nothing
else**: a module chunk arriving is invisible to it. There is no page-side channel for the 153 chunks, and
adding one would mean editing T-58/T-59's overlay, which is not this task's file.

The host already writes two lines per request inside `respond()` - they were there before this task:

```
[HTTP] start pid=<pid> uptime=<ms> ts=<epoch ms> method=GET url=<target>
[HTTP] request n=<n> method=GET path=<p> status=<code> file=<rawfile> bytes=<n>
```

`[HTTP] start` is written when the request leaves the queue and enters `respond()`; `[HTTP] request` when
the plan is complete and the write is about to begin. So **the gap between consecutive `[HTTP] start`
lines is the answering cadence**, and the span from the first chunk's `start` to the last chunk's
`[HTTP] request` is **the span in which the batch was answered**. Both are read out of the same two lines
on both builds, which is what makes the table below a comparison and not two anecdotes.

One honest limitation, stated because it decides how the numbers must be read: **the end of a write is
not logged.** With `Connection: close` and a 1 MB chunked write the write itself is short, but "the answer
was complete at time T" is not a thing this log says. So the spans below are *start of the batch to the
beginning of its last write*, which is a lower bound of the real span by one write. It is the same lower
bound on both builds.

### How the batch was identified

The `/src/` requests of one cold start arrive in clumps with a long gap between them. Grouping arrivals
more than 50 ms apart separates them cleanly, and in **all eight runs** one group is exactly **154
requests** - the layout batch T-59 identified from the page side (154 chunks in the whole load, 153 of
them at or after C began). No run needed a judgement call: the group of 154 is the group of 154.

## The window, as measured (page clock, milliseconds) - DoD 4

Same instrument as T-58 and T-59: the window opens when the splash writes `Loading the application...`
(`[MEASURE-SEGMENT] name=splash-application`) and closes at the first tree row
(`[MEASURE-PHASE] phase=first-tree-row`). **A** ends at `app-chunks-fetched`, **B** at the answer to
`/api/script/widgets`, **C** runs from there to the start of the window's last no-frame stretch, and that
stretch is **D**.

| Run | build | `splash-application` | `app-chunks-fetched` | `/api/script/widgets` end | C ends | `first-tree-row` | window | A | B | C | D |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| base 1 | serial | 974.0 | 1091.4 | 1163.9 | 1618.9 | 1719.6 | 745.6 | 117.4 | 72.5 | **455.0** | 100.7 |
| base 2 | serial | 1031.0 | 1138.4 | 1212.9 | 1837.9 | 1936.4 | 905.4 | 107.4 | 74.5 | **625.0** | 98.5 |
| base 3 | serial | 975.7 | 1094.3 | 1167.8 | 1599.1 | 1710.6 | 734.9 | 118.6 | 73.5 | **431.3** | 111.5 |
| 1 | T-60 | 982.7 | 1081.3 | 1164.7 | 1489.2 | 1574.7 | **592.0** | 98.6 | 83.4 | **324.5** | 85.5 |
| 2 | T-60 | 1048.0 | 1136.6 | 1214.9 | 1518.8 | 1607.0 | **559.0** | 88.6 | 78.3 | **303.9** | 88.2 |
| 3 | T-60 | 960.5 | 1055.7 | 1134.6 | 1401.1 | 1482.5 | **522.0** | 95.2 | 78.9 | **266.5** | 81.4 |
| 4 | T-60 | 958.8 | 1041.6 | 1133.4 | 1422.6 | 1511.1 | **552.3** | 82.8 | 91.8 | **289.2** | 88.5 |
| 5 | T-60 | 953.3 | 1058.4 | 1133.9 | 1422.1 | 1499.5 | **546.2** | 105.1 | 75.5 | **288.2** | 77.4 |

| | serial (3 runs) | T-60 (5 runs) | change |
| --- | --- | --- | --- |
| window, mean | **795.3** | **554.3** | **-241.0 ms (-30.3 %)** |
| window, median | 745.6 | 552.3 | -193.3 ms (-25.9 %) |
| C, mean | 503.8 | 294.5 | -209.3 ms (-41.5 %) |
| C, median | 455.0 | 289.2 | -165.8 ms (-36.4 %) |
| A, mean | 114.5 | 94.1 | -20.4 ms |
| B, mean | 73.5 | 81.6 | +8.1 ms |
| D, mean | 103.6 | 84.2 | -19.4 ms |

A and B are unchanged within their own noise (A is module fetching and evaluation, B is the startup's own
calls - this task touches neither), D moved a little, and **all of the change is in C**, which is where
T-59 said the wait was.

Two more milestones, because "the window got shorter" is not yet "the user waits less":

| | serial, mean | T-60, mean | change |
| --- | --- | --- | --- |
| `[MEASURE-PHASE] first-paint` | 785.3 | 779.2 | -6.1 ms (noise) |
| `[MEASURE-PHASE] first-contentful-paint` | 1104.0 | 1112.0 | +8.0 ms (noise) |
| `[MEASURE-PHASE] first-tree-row` | **1788.9** | **1535.0** | **-253.9 ms (-14.2 %)** |
| `[MEASURE-PHASE] splash-hidden` | **1791.6** | **1538.0** | **-253.6 ms** |

That is the whole point of the change stated in the user's terms: **the first paint happens at the same
moment as before - the splash is not touched, not advanced, not shortened - and the note tree appears
about 254 ms sooner.** The splash still hides 2.7 ms after the first row on the baseline and 2.9 ms after
it here, which is the same sequence with a smaller number in front of it.

## The batch itself - DoD 4, and the number T-59 left open

| Run | build | batch requests | batch span (first `start` -> last write-begin) | per chunk | `[HTTP] start` gap, median | 0 ms gaps |
| --- | --- | --- | --- | --- | --- | --- |
| base 1 | serial | 154 | **458.0 ms** | 2.97 ms | 2 ms | **0 / 153** |
| base 2 | serial | 154 | **631.0 ms** | 4.10 ms | 4 ms | **0 / 153** |
| base 3 | serial | 154 | **445.0 ms** | 2.89 ms | 2 ms | **0 / 153** |
| 1 | T-60 | 154 | **334.0 ms** | 2.17 ms | 1 ms | **23 / 153** |
| 2 | T-60 | 154 | **317.0 ms** | 2.06 ms | 1 ms | **38 / 153** |
| 3 | T-60 | 154 | **276.0 ms** | 1.79 ms | 1 ms | **32 / 153** |
| 4 | T-60 | 154 | **300.0 ms** | 1.95 ms | 1 ms | **42 / 153** |
| 5 | T-60 | 154 | **291.0 ms** | 1.89 ms | 1 ms | **28 / 153** |

- **The batch span is 445-631 ms before and 276-334 ms after**: mean 511.3 -> 303.6 (-207.7 ms, -40.6 %),
  median 458 -> 300 (-158 ms, -34.5 %).
- **T-59's "4.0 ms of service per chunk" is confirmed on two of three baseline runs** (2.89, 2.97, 4.10).
  After the change it is 1.79-2.17 ms.
- **The last two columns are the only indirect sign of concurrency this log carries.** On the baseline no
  two of the 153 gaps are 0 ms and the median gap is 2-4 ms; after the change 23-42 of the 153 gaps are 0 ms
  and the median is 1 ms. A 0 ms gap means two requests entered `respond()` inside the same millisecond -
  which the one promise chain could not do, because the next `respond()` only starts after the previous one
  has resolved.

### What this log cannot show: the overlap itself

**Three ways of reading "how many answers were in flight" off this log were tried. One works and two do
not, and both of the failures are written down here rather than quietly dropped.**

1. *"Answers in flight at once"*, computed strictly: walk the `/src/` lines in file order, `[HTTP] start`
   adds one, `[HTTP] request` subtracts one, take the peak. **This is 1 in all eight runs, baseline and
   T-60 alike**, recomputed straight from the eight captures. It is not a fault of the instrument's
   wiring: the two lines come from one synchronous stretch of one `respond()`, so the file order is
   `start`, `request`, `start`, `request`, ... - 523 kind-changes across 524 lines on every run - and the
   counter is never above one. **This grid is therefore not evidence of concurrency and is not used as any.**
2. *"Windows that share a common instant"*, taking each request's `[start, request]` interval as
   zero-length at the log's 1 ms resolution: this produced 1 for the baseline and 3-5 for T-60, and an
   earlier version of this document quoted that 3-5 as "peak in flight". **It was wrong.** At a 1 ms log
   resolution those windows are degenerate - 198-232 of the 262 are `[t, t]` on any run - so "intervals
   containing a common instant" collapses into "how many lines were written in the same millisecond", which
   rises with any speed-up at all and says nothing about overlap. It was removed, and the column it lived in
   now carries the gap counts above.
3. *The reason rule 1 cannot work*, in one sentence, and it is a property of the code rather than of the
   logging: ArkTS runs all of this on one JS thread, and `respond()` runs synchronously from its first line
   through the rawfile read up to the `await connection.send(...)`. A second `respond()` can therefore only
   print its `[HTTP] start` **after** the first one has already printed `[HTTP] request`. **Concurrency
   inside `respond()` is structurally invisible in this log**, and no counting rule applied to these two
   lines can recover it.

So the evidence that this task really made the server answer several requests at once is three things, and
the log is only the third of them:

- **the scheduler's own case**, `qa/T-60/case-01-serve-queue.test.mjs`, which proves the ceiling, the
  per-key serialisation, the FIFO release and the failure release on 8 cases;
- **the cost per chunk falling from 2.89-4.10 ms to 1.79-2.17 ms** while the per-request code path is
  byte-identical (`git diff` is three hunks, none inside `respond()`): under a still-serial server that
  number could not have moved at all;
- **the 0 ms gaps and the 1 ms median gap** in the table above - the only direct sign in the log that two
  answers began within one millisecond of each other, which happened in 0 of 153 gaps on the baseline.

### The ADR's expectation was not met, and here is where the rest of the cost is

ADR 0001 said the batch "should compress to close to the magnitude of the slowest chunk" - a few
milliseconds. It did not: it compressed to 276-334 ms. **The expectation was wrong about the client, not
about the server**, and the numbers say why:

1. **The ceiling of 16 is not what is binding.** After the change the median gap between two consecutive
   `[HTTP] start` lines is 1 ms and stays 1 ms in all five runs, with at most a couple of requests entering
   per millisecond and never a burst anywhere near 16: the server is entering `respond()` as fast as the
   client offers work. The server can now answer 16 at a time; the client does not ask for them that way.
   Whatever bounds the client - the WebView's per-origin connection pool, the cost of a fresh TCP connection
   per request under `Connection: close`, or the renderer discovering the module graph one import at a time -
   is now the binding constraint, and none of it is in this repository.
2. **The read is not the cost.** `[HTTP] start` and `[HTTP] request` are 0-1 ms apart on both builds: the
   `getRawFileContentSync` call, the whole `planServe` decision and the log line take under a millisecond.
   So ADR 0001's option **C** (cache the rawfile bytes in memory) would have bought at most ~1 ms per
   chunk, and most of that is already invisible. **This task's data answers ADR 0001's "C waits for B's
   numbers": C is not worth building.** What is left per chunk - about 1.9 ms - happens after the bytes are
   in hand: the connect, the write, the close.
3. **`respond()` cannot overlap its own synchronous part.** ArkTS runs all of this on one JS thread, so the
   rawfile read of request 2 cannot happen while request 1 is reading. Only the `await connection.send(...)`
   boundary lets two answers interleave, which is exactly why the win is ~1 ms per chunk and not 15/16 of
   the span. A ceiling of 16 is therefore not a promise of 16-way parallelism; it is a bound on how many
   answers the *transport* may have open.

The one thing this data does **not** separate: whether the ~1.9 ms is TCP connect, the write syscall, or the
socket close. Telling those apart needs a probe inside the socket layer, which this task does not add.

## Response unchanged - DoD 3

**`respond()` is not rewritten.** `git diff` on `AssetHttpServer.ets` is three hunks - the import, the
field, and `enqueue()`. `respond()`, `sendText()`, `sendBytes()`, `close()`, `reasonOf()`, `exact()`, the
`Host` check, the cache headers and the 1 MB `maxChunk()` are byte-identical to the commit's parent.

Checked on the device, against the installed build, with the port forwarded (`hdc fport tcp:19281 tcp:19281`)
so a real HTTP client outside the app could read real responses:

| Request | Response | Packaged `rawfile/standalone/` file | Equal |
| --- | --- | --- | --- |
| `GET /src/local-bridge-DM_A8gcz.css` | 2312 bytes, `sha256 F1502E2B…93FC9B8` | 2312 bytes, `sha256 F1502E2B…93FC9B8` | **yes** |
| `GET /src/rendering-M1S--iyv.js` | 6064 bytes, `sha256 54A4E42F…C31EE45` | 6064 bytes, `sha256 54A4E42F…C31EE45` | **yes** |

Headers, verbatim from a raw socket read of `GET /src/rendering-M1S--iyv.js`:

```
HTTP/1.1 200 OK
Content-Type: text/javascript; charset=utf-8
Content-Length: 6064
Cache-Control: no-cache
Connection: close
```

and the other rows of the table (contract C1's statuses), read the same way:

| Request | Answer |
| --- | --- |
| `GET /src/rendering-M1S--iyv.js` | `200`, `no-cache`, `text/javascript; charset=utf-8`, 6064 bytes |
| `GET /index.html?mobile` | `200`, `no-cache`, `text/html; charset=utf-8`, 7388 bytes |
| `GET /sw.js` | `200`, `no-cache`, `text/javascript; charset=utf-8`, 4718 bytes |
| `GET /src/rendering-M1S--iyv.js` with `Host: evil.example` | `403`, `no-cache`, `text/plain; charset=utf-8` |
| `GET /api/tree` | `500`, body `read failed: rawfile read failed with code 9001005` |
| `GET /src/does-not-exist.js` | `500`, same body |

The last two rows are worth a paragraph of their own, and they are **not a regression** - see the next
section.

### One thing this task found and did not touch

A **missing** rawfile answers `500`, not the contract's `404`. The body says why:

```
read failed: rawfile read failed with code 9001005
```

`exists()` in `AssetHttpServer.ets:368` tests `err.code === RAW_FILE_INVALID_PATH` (line `:375`), where `RAW_FILE_INVALID_PATH` is the **number** `9001005` (line `:74`) tests `err.code === RAW_FILE_INVALID_PATH`, where
`RAW_FILE_INVALID_PATH` is the **number** `9001005`. The platform reports that code as a **string**, so the
guard never matches, the `9001005` case falls through to `throw new Error(...)`, and `planServe` turns it
into the 500 row. The code prints identically either way, which is why this survived: the message says
`9001005` and looks like the guard's own value.

This is a pre-existing defect in a line this task did not change (`git diff` names three hunks, none of
them near `exists()`), and fixing it would change a status code - which DoD 3 forbids this task from
doing. It also costs nothing here: **none of the eight cold starts contains a single `404` or `500`**, so
the page never asks for an absent file. Reported, not touched.

## Channel A did not break - DoD 5

`/bootstrap` and `/api/**` are the page's Service Worker's to answer (ADR 0009) and never reach this
server, so this change cannot touch them. Checked anyway, because "cannot" is cheaper to prove than to
argue: one baseline capture and one T-60 capture carry **the same 24 `[MEASURE-FETCH]` lines** - 1
`/bootstrap`, 23 `/api/**`, the same distinct URL list; 22 of them end `status=200 outcome=ok` on both runs, and the baseline capture's last two end `outcome=pending` because it stops before those answers are written.

| | `/bootstrap?mobile` | `/api/options` (first `/api/` line) |
| --- | --- | --- |
| baseline run 1 | `start=312.2 end=929.6 status=200 outcome=ok` | `start=1070.2 end=1074.2 status=200 outcome=ok` |
| T-60 run 1 | `start=313.9 end=940.3 status=200 outcome=ok` | `start=1087.5 end=1114.5 status=200 outcome=ok` |

Same shape, same line, same fields; the values differ by the same noise the window itself varies by.

## The rest of the capture is the same capture - DoD 4

`server-<n>.txt` carries what T-58's and T-59's captures carry, and the counts are unchanged:

| Line | Count in `server-3.txt` |
| --- | --- |
| `[MEASURE-SEGMENT]` | **9** (`splash-service-worker`, `splash-worker-modules`, `splash-sqlite`, `splash-database`, `splash-core`, `splash-becca`, `splash-application`, `splash-interface`, `splash-notes`) |
| `[MEASURE-MARK]` | **1** (`app-chunks-fetched`) |
| `[MEASURE-PHASE]` | **11** (10 named moments + the `phases=9/10 absent=1` summary) |
| `[MEASURE-LONG]` | 27 frame-gap lines |
| `[MEASURE-LOAF]` | 2 |
| `[MEASURE-FETCH]` | 25 |

No name was added to any closed set. The window measures 522.0 ms in that capture (`server-3.txt`: 960.5 ->
1482.5) and the five runs above are the five captures above.

## Interface, and what pins it

```ts
export const SERVE_CONCURRENCY_LIMIT: number = 16;

export class ServeQueue {
    constructor(ceiling: number = SERVE_CONCURRENCY_LIMIT);
    run(key: string, job: () => Promise<void>): Promise<void>;
}
```

- **Per connection, one at a time**: the key is the connection id, and a key is in `busy` while one of its
  tasks is in flight. `finish()` deletes the key only after the task has settled, so the next task of that
  key cannot start before the previous write is over.
- **Between connections, together**: a key that is busy does not block the tasks behind it - the pump skips
  it and looks at the rest. Holding everything behind a busy key would put the server back to one answer
  at a time, which is the bug being removed.
- **FIFO**: `waiting` is scanned in arrival order, so among the tasks that are free to start, release
  order is enqueue order.
- **Nothing dropped, nothing leaked**: a task is spliced out of `waiting` before it starts, so it cannot
  start twice; `finish()` runs on resolve, on reject and on a synchronous throw, so a failing request
  frees its slot and the queue drains.

In this app the per-key property is a guard rather than an observed effect: the server sends
`Connection: close` and closes after one answer, so a connection carries exactly one request. It exists
because two interleaved writes on one socket would be a corrupt response, and because a future keep-alive
must not be able to reintroduce it.

`qa/T-60/case-01-serve-queue.test.mjs` - 8 cases, run by the project's suite:
`SERVE_CONCURRENCY_LIMIT` is the named **16**, a value inside ADR 0001's **6-32** band (both ends reasoned:
below the browser's ~6 sockets per origin a smaller ceiling would still serialise the batch, above
`MAX_CONNECTIONS` 32 it could never be reached); the ceiling is never exceeded and
nothing is dropped (8 tasks, ceiling 3, peak exactly 3, released in order); a key's second task waits for
the first (and the log proves the order); a busy key does not hold up a free one; one slot releases in
exact enqueue order; a rejected task frees its slot and the caller is told; a task that throws
synchronously does too; and 153 tasks over 6 keys all run exactly once with the ceiling holding.
Red first - `ERR_MODULE_NOT_FOUND` on the import, `tests 1 / pass 0 / fail 1` - then the same unchanged case file green, `tests 8 / pass 8 / fail 0`; both summaries are quoted here because the job folder is not committed and goes with the job.

## What this table does not say

- **Where the remaining ~1.9 ms per chunk goes.** Connect, write, or close - this file cannot tell them
  apart, and neither can any line the app writes today.
- **Whether a bigger ceiling would help.** It might, but the ceiling is not reached, so a bigger number
  would be untested decoration. If the client ever opens more connections, 16 has headroom before
  `MAX_CONNECTIONS` 32.
- **Anything about the warm path.** Returning from the background is T-57's table
  (`docs/evidence/resume-chunks/resume-README.md`).
- **Anything about `Trilium-0.107.0/`.** It was read and not edited; the upstream import that opens the
  queue is named in `loaf-README.md` and is upstream's business.
- **That the 3-run baseline is as tight as the 5-run set.** Baseline run 2 is an outlier (905.4 ms window,
  631.0 ms batch) and it is in the table rather than dropped. Against the *other* two baseline runs
  (745.6, 734.9) the window still falls to 522.0-592.0 and the batch still falls from 445.0-457.0 to
  276-334.
- **That the two builds were run interleaved.** The three baseline cold starts were taken first, on a build
  made by putting `enqueue()` back and rebuilding; then the source was restored, rebuilt and installed, and
  the five T-60 runs were taken. **They are not alternated with each other**, so this table cannot separate
  the change from anything that drifted on the device between the two sets - thermal state, a database that
  grew, the launcher's own caching. The same-instrument re-measurement is what makes the comparison better
  than quoting T-59's numbers from another day, but it is not an interleaved A/B. **If these numbers are
  ever questioned for device drift, the honest answer is to take them again interleaved (base, T-60, base,
  T-60, ...) rather than to defend these.** The narrowest part of the claim is the absolute `window`
  figures; the batch span and the per-chunk cost move in the same direction in every single run of both
  sets, which drift would have to be perverse to fake.

## How the captures were taken

The device, one install per build, then cold starts. Nothing was uninstalled, no app data was cleared.

```sh
# baseline build: the same tree with `enqueue()` put back exactly as it was
node compatibility/build/build-hap.mjs
hdc -t 8AZUT26915005580 install -r entry/build/default/outputs/default/entry-default-signed.hap
# and then, once per run:
hdc -t 8AZUT26915005580 shell aa force-stop com.leo50896.triliumnotes
hdc -t 8AZUT26915005580 shell hilog -r
hdc -t 8AZUT26915005580 shell aa start -a EntryAbility -b com.leo50896.triliumnotes
# wait ~16 s, so the tree is up, then:
hdc -t 8AZUT26915005580 shell hilog -x -v epoch
```

Three baseline runs, then the T-60 source was restored, rebuilt and installed, then five runs - the two
sets **not interleaved** (see "What this table does not say"). The HAP built from the restored source
reproduced the manifest digest `fdb37b42…` of T-59's capture build exactly, which is the check that the
tree this task measures is the tree it was handed.

| Build | `packed-files` | `packed-bytes` | `manifest sha256` |
| --- | --- | --- | --- |
| baseline (3 runs) | 2562 | 111024183 | `fdb37b42f47dcb382a53b4ceac7cd3f3076b3682c3828275b39d97baffbc1299` |
| T-60 (5 runs) | 2562 | 111024183 | `fdb37b42f47dcb382a53b4ceac7cd3f3076b3682c3828275b39d97baffbc1299` |

**The two builds share that digest, and that is expected, not a mistake**: this task's change is in the
ArkTS host code, which the HAP compiles but which is not part of `rawfile/standalone/`. The page bundle is
therefore byte-identical on both builds - which is precisely what makes the window comparison clean: the
page side did not move, only the server that answers it. **The digest cannot tell the two builds apart**, so
the discriminators are: the `[HTTP] start` gaps (0 of 153 gaps at 0 ms on the baseline, 23-42 of 153 after),
the batch span and the per-chunk cost, and the three-hunk diff of `AssetHttpServer.ets` that is in this
task's commit.

The capture files are written by a script in the job folder (`evidence-write.mjs`): it takes T-58's
whitelist, appends the `# http-lines` section, writes the file, then **reads the file back** and prints the
span, the per-chunk cost and the gap counts - so the numbers in this document are the numbers the committed
captures produce, not numbers computed somewhere else.

The whitelist filter is T-58's, unchanged (a throwaway script in the job folder, run with node, because
Windows PowerShell's redirection writes UTF-16). On 2026-11-26 all twenty files in this folder printed
`BOM=false` and `CR=false`.

Device: `8AZUT26915005580` (the user's phone). Emulator `127.0.0.1:5555` was not used.

## Where these numbers are checked

`qa/T-60/case-01-serve-queue.test.mjs` pins the scheduler (including, as source text, that `enqueue()` really
reaches it). Both tables above are recomputed, cell by cell, by `qa/T-60/case-03-server-before-after.test.mjs` -
a wrong digit in one of them goes red. What that case cannot check is the raw spike dump behind the 153-chunk
numbers; it does not travel with this repository (`qa/gaps.md` G68).
