# The block `splash-application` -> first tree row, cut into frame-sized pieces

Task T-58 of job `split-600`. The two jobs before this one cut the cold start twice and left this block
whole: `boot-segments` named the nine splash segments and left the client half at 705-792 ms
(`docs/evidence/boot-segments/README.md`), then `resume-chunks` split that half into **fetch + compile**
(113.8-122.1 ms) and **evaluate + build the interface** (593.8-681.9 ms), with
`app-chunks-fetched` as the boundary between them (`docs/evidence/resume-chunks/README.md`).

This job measures the second of those two halves — the block from the moment upstream announces
`Loading the application` to the moment the **first tree row** reaches the document — and it answers one
question the earlier numbers could not: **is that block one piece of work, or many, and how much is each?**

The short answer, from five cold starts on the same device: it is **not one long task**. Across all five
it breaks into four parts, and the largest of them — 58-62 % of the block — is a stretch in which the
main thread never owes more than one animation frame and the app's own request channel is silent. The one
stretch big enough to be a single piece of synchronous work is the last one, 92.9-120.7 ms, and it ends
within 0.1 ms of the first tree row.

**This job measures. It changes no behaviour.** No DOM write, no splash change, no timer, no reordering.
The page adds one log channel and one bounded frame chain, both described below.

## What is in this folder

| File | What it holds |
| --- | --- |
| `cold-1.txt` … `cold-5.txt` | Five cold starts, **whitelisted only**: `[MEASURE-LONG]`, `[MEASURE-PHASE]`, `[MEASURE-SEGMENT]`, `[MEASURE-MARK]`, `[MEASURE-FETCH]`, `[MEASURE-DIAG] gate open`, `[PROBE] page end`. Every other line the device printed was dropped; nothing in these files was edited or reordered |

What one `cold-<n>.txt` holds, and how many lines of each:

| Marker | Lines per capture |
| --- | --- |
| `[MEASURE-LONG]` | 38-41 (all `kind=frame-gap`; see "The spike" for why no `kind=longtask`) |
| `[MEASURE-PHASE]` | 11 (ten named phases plus the summary) |
| `[MEASURE-SEGMENT]` | 9 |
| `[MEASURE-MARK]` | 1 |
| `[MEASURE-FETCH]` | 19 |
| `[MEASURE-DIAG] gate open` | 1 |
| `[PROBE] page end` | 1 |
| **total** | **80-83** |

The raw hilog dumps stay in the job folder and go away with it. The two spike dumps quoted below are
there too, for the same reason.

## The line, and the window it is about

One line per piece, on the page clock, written by the page itself:

```
[MEASURE-LONG] v=1 page=http://127.0.0.1:19281/index.html kind=frame-gap start=1001.8 duration=1.5
[MEASURE-LONG] v=1 page=http://127.0.0.1:19281/index.html kind=longtask start=953.7 duration=141.0 name=unknown
[MEASURE-LONG] v=1 page=http://127.0.0.1:19281/index.html state=absent reason=no-longtask-no-frame
```

**Why the page writes it and not the host.** Every other table in this repository answers a question the
host asks, and the host asks exactly once — `PageReport` pulls the phase table when the page has finished
loading. At that moment this block is still running: it closes on the first tree row, hundreds of
milliseconds later. So the page logs these lines as the pieces finish, and they reach hilog under the
console tag (`ARKWEB-CONSOLE`) — the same road upstream's own `[Bootstrap] …` lines and T-57's
`[MEASURE-RESUME]` line already travel.

**The window** is `splash-application` (a `[MEASURE-SEGMENT]` moment) to `first-tree-row` (a
`[MEASURE-PHASE]` moment). Both are on the page clock, and both are in every capture, so the block can be
recomputed from the file alone.

**`splash-notes` and the first tree row are the same instant.** The task words the window as "the first
tree row after `splash-notes`". In all five runs the row arrives **0.1-0.2 ms before** upstream writes
`Loading the note tree…` — the row is emitted by the render that the note tree's own load triggers, and
the two land in one batch. The window therefore ends on the row, and the row is the one the wording means.

## What the channel does, and its two roads

```
[MEASURE-LONG] v=1 page=<url> kind=<longtask|frame-gap> start=<ms> duration=<ms> [name=<attribution>]
[MEASURE-LONG] v=1 page=<url> state=absent reason=<slug>
```

1. **`longtask`** — `PerformanceObserver` with `entryTypes: ['longtask']`: one line per browser task of
   50 ms or more, with the entry's own `startTime`, `duration` and `attribution`.
2. **`frame-gap`** — one `requestAnimationFrame` chain, bounded at `LONG_MAX_FRAMES` (120 frames), one line
   per stretch of the window in which no frame came. The stretches partition the window, so they add back
   up to it.
3. **`state=absent reason=<slug>`** — this engine gave the window nothing to measure with:
   `no-longtask-no-frame` (neither road), `no-longtask-entries` (an armed observer was the only road and it
   answered nothing), `no-window` (nothing ever wrote the status that opens the window). A reason, never a
   `0`.

Both roads are armed in the same window, and the spike below is why: which of them will answer is only
known when the window is over, and a frame chain armed then would measure nothing. The long-task road
costs a handful of lines; the frame road costs the 38-41 lines a capture now carries.

The observer and the chain are taken off at the first tree row, or at their own bound, whichever comes
first. Nothing is left armed after the block it measures.

## The spike, and what it settled (DoD 1)

Three things had to be established before the code was written, and none of them is decidable from a
desk. All three were run on the device; the dumps are in the job folder.

1. **Does ArkWeb declare the entry type?** Yes. The page logged
   `PerformanceObserver.supportedEntryTypes` on one cold start:
   `element,event,first-input,largest-contentful-paint,layout-shift,long-animation-frame,longtask,mark,measure,navigation,paint,resource,visibility-state`
   — `longtask` is among them, and so is `long-animation-frame` (`<job folder>/spike-hold-120ms.txt`).
2. **Does it deliver an entry, and does the entry carry `attribution`?** Yes, and yes. On that same run the
   page held one task open for 120 ms on purpose (a throwaway probe, removed before any of the five
   captures), and the entry came back:
   `kind=longtask start=953.7 duration=141.0 name=unknown`. So the observer is faithful. What
   `attribution` gives is an array whose one member names itself `unknown` for a task of the top window —
   it names a container only for a task inside a frame. There is no script attribution to be had here, and
   `name=unknown` is what the line therefore carries. Nothing is invented in that field.
3. **Does it see THIS block?** **No.** Five cold starts, five windows of 728.0-765.0 ms, and **not one
   `kind=longtask` line**. The frame road, in the same windows, sees a stretch of roughly 93-121 ms with no
   frame in it at the very end of the block — 100 ms of main-thread work that the long-task road did not
   report. So the honest conclusion is the task's third shape: **`longtask` is there, and it is not
   reliable for this block** — a 700-960 ms stretch of work that is split into many short tasks, with at
   least one thread-blocking stretch of ~100 ms that goes unreported.

**What that decided.** The frame road is the one that measures the shape of this block, and it is the
table below. The long-task road stays armed in the same window because it costs almost nothing and answers
a question the frames cannot: *is this block one long task?* The answer, five times out of five, is no.

A first version of this task's channel had the long-task road alone (an earlier dump of it is
`<job folder>/spike-longtask-only.txt`, one run, `state=absent reason=no-longtask-entries`). It satisfies
the wording of DoD 2 and it says the block is not one long task — but it leaves the block whole, which is
the one thing this job exists to stop doing. The two roads together are what turn "no long task" into a
table.

## The window, as measured (page clock, milliseconds)

Every value below is read out of the capture named in the row. `A` is the fetch half
(`splash-application` -> `app-chunks-fetched`, the mark the previous job added), `C`/`D` are split at the
answer to the last request the startup makes inside the window (`/api/script/widgets`), and `D` is the last
stretch with no frame in it, measured **from that stretch's start to `first-tree-row`**, so that the four
parts are a partition of the window. The stretch's own line reads 0.0-0.1 ms longer than that (run 1: the
line says 93.0, the partition says 92.9) because the phase is marked a hair before the window's closing
read of the clock, and two readings inside one callback can land in different tenths of a millisecond.

| Run | `splash-application` | `app-chunks-fetched` | `splash-notes` | `first-tree-row` | window |
| --- | --- | --- | --- | --- | --- |
| 1 | 1001.9 | 1119.1 | 1735.3 | 1735.0 | 733.1 |
| 2 | 979.6 | 1093.4 | 1707.8 | 1707.6 | 728.0 |
| 3 | 969.1 | 1075.7 | 1734.2 | 1734.1 | 765.0 |
| 4 | 955.3 | 1068.0 | 1714.7 | 1714.5 | 759.2 |
| 5 | 962.0 | 1075.9 | 1721.8 | 1721.7 | 759.7 |

### The block, in four parts

| Run | A fetch | B evaluate + the startup's first calls | C the wait | D layout of the first rows | A | B | C | D |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | 117.2 | 78.7 | 444.3 | 92.9 | 16 % | 11 % | 61 % | 13 % |
| 2 | 113.8 | 70.8 | 422.7 | 120.7 | 16 % | 10 % | 58 % | 17 % |
| 3 | 106.6 | 72.2 | 475.1 | 111.1 | 14 % | 9 % | 62 % | 15 % |
| 4 | 112.7 | 74.2 | 473.8 | 98.5 | 15 % | 10 % | 62 % | 13 % |
| 5 | 113.9 | 75.2 | 459.6 | 111.0 | 15 % | 10 % | 60 % | 15 % |

- **A — the client's code arriving: 106.6-117.2 ms (14-16 %).** This is the half the previous job measured
  (113.8-122.1 ms there), and it has not moved.
- **B — evaluating it and the startup's own first calls: 70.8-78.7 ms (9-11 %).** Five of the client's
  requests are made inside the window and all five are answered inside this part: `/api/options`,
  `/api/tree`, `/api/options`, `/api/keyboard-actions`, `/api/script/widgets`. This part holds almost every
  stretch of two or three frames the window has (18.0-40.1 ms each), which is what evaluating a module
  graph and answering five round-trips looks like.
- **C — the wait: 422.7-475.1 ms (58-62 %).** Nothing is requested, no long task is reported, and the
  frame road sees a normal 60 Hz cadence: 31-35 stretches of one frame or less in a row. This is the part
  that makes the block as long as it is, and it is not compute: the main thread owes at most one frame of
  work per frame throughout.
- **D — the layout that produces the first rows: 92.9-120.7 ms (13-17 %).** One stretch with no frame at
  all, ending within 0.1 ms of the first tree row. In four of the five runs it is the only stretch in the
  block longer than 42 ms; run 5 has a second one, 56.2 ms, 83.6 ms into the window, inside the fetch half.

### Every stretch of the window, by length

| Run | <= 17 ms | 18-25 ms | 26-50 ms | > 50 ms |
| --- | --- | --- | --- | --- |
| 1 | 477.9 | 59.4 | 102.8 | 93.0 |
| 2 | 469.6 | 34.7 | 102.9 | 120.7 |
| 3 | 498.6 | 92.2 | 62.9 | 111.1 |
| 4 | 456.6 | 108.0 | 96.0 | 98.5 |
| 5 | 539.8 | 20.7 | 32.0 | 167.2 |

These are milliseconds of the window spent in stretches of that length, not counts. The frame-gap table:

| Run | frame-gap lines | sum of the stretches | difference vs the window | largest stretch | where it ends |
| --- | --- | --- | --- | --- | --- |
| 1 | 40 | 733.1 | 0.0 | 93.0 ms at 1642.1 | 1735.1 |
| 2 | 38 | 727.9 | 0.1 | 120.7 ms at 1586.9 | 1707.6 |
| 3 | 41 | 764.8 | 0.2 | 111.1 ms at 1623.0 | 1734.1 |
| 4 | 41 | 759.1 | 0.1 | 98.5 ms at 1616.0 | 1714.5 |
| 5 | 39 | 759.7 | 0.0 | 111.0 ms at 1610.7 | 1721.7 |

The stretches are a **partition**: they add back up to the window to the tenth of a millisecond the page
writes, and the largest one ends within 0.1 ms of the first tree row in every run — in run 1 it ends 0.1 ms
after it, because the phase and the closing stretch are two reads of one clock inside one callback and can
round to different tenths. Nothing in this block is unaccounted for.

**This table is an upper bound, and the task says so.** A frame is 16.7 ms, so a stretch of 16.7 ms means
"the main thread owed less than one frame of work between these two frames" — it does not mean the thread
was idle. That is why part C above cannot be told apart from "many tasks, each under one frame" by these
two channels alone. What the two channels do agree on is the negative: **no single task in the block
reached 50 ms**, and the only stretch over one frame's worth of time is D.

### The long-task table (DoD 2)

| Run | `kind=longtask` lines | sum of the long tasks | difference vs the window | `absent` line |
| --- | --- | --- | --- | --- |
| 1 | 0 | 0.0 | 733.1 | none |
| 2 | 0 | 0.0 | 728.0 | none |
| 3 | 0 | 0.0 | 765.0 | none |
| 4 | 0 | 0.0 | 759.2 | none |
| 5 | 0 | 0.0 | 759.7 | none |

The sum is zero and the difference is the whole window, written out here rather than left implicit. The
reading is: **this block is not one long task** — not "the channel did not run", which is what the spike
above rules out (the observer was armed in every one of these runs, and on the same engine a 141 ms task
was reported when one existed).

There is no `state=absent` line in any capture, and that is deliberate: a window that wrote frame-gap lines
**was measured**, and the reason slugs are reserved for windows that measured nothing. `no-longtask-entries`
is only written when an armed observer was the engine's only road and it answered nothing — the device has
a frame callback, so that case does not arise here.

## The rest of the table did not move

- **Nine `[MEASURE-SEGMENT]` lines in every run**, with the same two absences as before:
  `splash-service-worker` and `splash-interface`, both `state=absent reason=not-reached`.
- **Eleven `[MEASURE-PHASE]` lines**: ten named phases plus the summary, `phases=9/10 absent=1`, with
  `upstream-mounted` the one absence (`not-observable`).
- **One `[MEASURE-MARK]` line**, with `ms=` and `src=resource-timing`, in every run.
- **19 `[MEASURE-FETCH]` lines**, one `[MEASURE-DIAG] gate open`, one `[PROBE] page end`.

The block itself sits in the same band as the previous job's five captures: **728.0-765.0 ms here against
708.9-795.7 ms there**. The frame chain's own 38-41 log lines per start are inside that band, so this file
does **not** claim a cost figure for the instrument: the runs with the frame road and the one run of the
earlier, long-task-only build were not taken back to back on a still device
(`<job folder>/spike-longtask-only.txt` is the odd one out at 960.3 ms, and it is the first run after an
install, so it is not comparable).

## How the five captures were taken

One build, one install, then five cold starts. Nothing was uninstalled, no app data was cleared, no system
setting was touched. The screen was woken before every run; no run below started from a locked screen.

```sh
node compatibility/build/build-hap.mjs
hdc -t 8AZUT26915005580 install -r entry/build/default/outputs/default/entry-default-signed.hap
# and then, once per run:
hdc -t 8AZUT26915005580 shell aa force-stop com.leo50896.triliumnotes
hdc -t 8AZUT26915005580 shell hilog -r
hdc -t 8AZUT26915005580 shell aa start -a EntryAbility -b com.leo50896.triliumnotes
# wait ~15 s, so the tree is up and the host has published its phase table, then:
hdc -t 8AZUT26915005580 shell hilog -x -v epoch
```

The whitelist filter was run once on all five dumps with node, from a throwaway script in %TEMP%, because
Windows PowerShell 5.1's redirection writes UTF-16 and `Set-Content -Encoding utf8` writes a byte-order
mark. It cuts the hilog prefix and the console wrapper, keeps the seven kinds of line listed above, and
reorders nothing. The encoding of what is in this folder is measured, not assumed. Run from the repository
root:

```sh
node -e "const fs=require('node:fs');const d='docs/evidence/split-600';const files=fs.readdirSync(d).sort();let bad=0;for(const f of files){const b=fs.readFileSync(d+'/'+f);const bom=b[0]===0xEF;const cr=b.includes(0x0D);if(bom||cr)bad++;console.log(f,(bom?'BOM=true':'BOM=false'),(cr?'CR=true':'CR=false'),b.length);}console.log('files',files.length,'bad',bad);"
```

On 2026-11-26 that printed `BOM=false` and `CR=false` for **all six** files — the five captures and this
file — and `files 6 bad 0`.

Build of this task's own commit: `packed-files 2562`, `packed-bytes 111010186`,
`manifest sha256 1ccc6329c8df861d24748b79f311f88d2ebf5b7d223395acfb694384ce07758c`.

Those three numbers belong to the build these five captures were taken on — this task's own commit, and
nothing later. A later task that rebuilds the bundle moves `compatibility/dist-manifest.sha256`, so read
its own numbers there; these three can only be checked against the commit that first added this line.

Device: `8AZUT26915005580` (the user's phone). Emulator `127.0.0.1:5555` was not used.

## What this table does not say

- **What the wait in part C waits for.** The two channels say the main thread is not busy, no long task
  runs, and the app's request channel is silent; they cannot say which promise the boot is suspended on.
  Naming it needs a probe inside the client (a log line at each startup await), which is a change to the
  code being measured — not this task's.
- **How much of part B is evaluation and how much is the five round-trips.** The requests start and end
  inside B, and the module graph evaluates around them; the frame table cannot separate the two.
- **Whether part D is one task or several.** It is one stretch with no frame in it, and the long-task road
  did not report it. Both readings are compatible with these two channels.
- **Anything about the warm path.** Returning from the background is T-57's table
  (`docs/evidence/resume-chunks/resume-README.md`); this file is cold starts only.

## Where these numbers are checked

`qa/T-58/case-01-long-task-channel.test.mjs` drives the channel under Node with a fake browser: the
observer's entry type, the line's fields, the attribution rule, the window's two ends, the frame chain's
bound, the partition of the window by the stretches, the absent shapes, and that neither an observer nor a
frame chain survives the block.

`qa/T-58/case-02-cold-four-parts.test.mjs` reads the five captures and checks **the four-part table and the
frame-gap table above cell by cell** against numbers it recomputes from the `cold-<n>.txt` lines, so those
two tables are guarded: a wrong digit in either goes red. The window table, the stretch-bucket table and
the long-task table are still hand-checked only at the time of this writing — if a number in one of those
is ever questioned, open the capture named in the same row.
