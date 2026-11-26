# The same block, cut along the lines of a frame - and what the wait in the middle is

Task T-59 of job `split-600`. The task before it (`T-58`, `docs/evidence/split-600/README.md`) cut the
block `splash-application -> first tree row` into four parts and named the two ends of it: **A** the
client's chunks arriving (106.6-117.2 ms), **B** evaluating them plus the startup's first five calls
(70.8-78.7 ms), **D** the layout that produces the first rows (93.0-120.7 ms) - and, between B and D, a
stretch of **422.7-475.1 ms** in which the app's own request channel was silent, no long task was reported,
and animation frames still arrived at a 60 Hz cadence.

That part - **C** - was the whole question. It is 58-62 % of the block, and T-58's two channels - the `/api/*`
request channel and the frame-gap channel - could not say whether it was work or a wait: a frame-gap line says a frame was *owed*, not what was done inside it.

This task answers it with the browser's own **long animation frame** entries, which divide a frame at three
internal instants: when the frame's task began, when its rendering steps began, and when style and layout
began. Five cold starts later, the answer is short:

> **C is a wait.** Not one animation frame anywhere in C passed 50 ms - in any of the five runs. The wait is
> the app fetching **153 module chunks, 1285 KiB, all of it the layout's own import graph**, requested within
> 29 ms of each other and answered one after another over **614 ms**. It is not script, not layout, not
> style: the page is idle while it waits, which is exactly why the frames kept coming.

**This task measures. It changes no behaviour.** No DOM write, no splash change, no timer, no reordering.
The page adds one log channel that shares T-58's window and T-58's observer.

## What this task left in the folder

| File | What it holds |
| --- | --- |
| `cold-1.txt` … `cold-5.txt` | T-58's five captures (it owns them), taken on **T-58's own build**, before this task's channel existed |
| `loaf-1.txt` … `loaf-5.txt` | This task's five captures, taken on **this task's build** - a different five cold starts, not the same five re-filtered. Same whitelist, plus `[MEASURE-LOAF]` |
| `README.md` | T-58's document |
| `loaf-README.md` | This document |

The two sets are deliberately not merged. T-58's five are the baseline this task had to explain; these five
are the same measurement with the second channel added, so that "the block did not move" can be read off two
independent samples of five rather than off one sample measured twice. The blocks agree: 728.0-765.0 ms
there, 704.0-786.2 ms here (the table below).

Raw hilog dumps stay in the job folder and go away with it, as do the two spike dumps quoted below.

## The line, and the window it is about

```
[MEASURE-LOAF] v=1 page=<url> engine=<csv>
[MEASURE-LOAF] v=1 page=<url> start=<ms> duration=<ms> blocking=<ms> beforeRender=<ms> render=<ms> styleLayout=<ms> scripts=<n> scriptMs=<ms> [scriptEach=<ms@src,...>]
[MEASURE-LOAF] v=1 page=<url> frames=0 armedMs=<ms>
[MEASURE-LOAF] v=1 page=<url> state=absent reason=<slug> [supported=<csv>]
```

### The five `reason=` slugs, and why there are five and not one

An absence is the one thing a reader cannot reconstruct, so it is never written as a bare `absent`: each
slug names a different fault with a different next step. Counted from `LOAF_ABSENT_REASONS` in
`compatibility/overlay/standalone/95-page-phases.js` - the list is that constant, not a copy of it:

| `reason=` | What happened | What to do about it |
| --- | --- | --- |
| `no-observer` | this engine publishes no `PerformanceObserver` at all | nothing page-side; the engine has no such API |
| `arm-refused` | the engine has a `PerformanceObserver` and **declares** the entry type, and threw when asked to observe it | the entry type is advertised but not servable here; the observer is not the thing to fix |
| `no-supported-list` | the observer exists but the engine publishes no `supportedEntryTypes` | unknown, not absent: asking would be a guess, so nothing was asked |
| `no-entry-types` | the engine declares a list and `long-animation-frame` is not in it (the line carries `supported=<csv>`) | an engine without the entry type |
| `no-window` | the window never opened - nothing wrote the splash status that starts it | the run never reached `splash-application`; there was no stretch to measure |

`no-observer` and `arm-refused` are kept apart on purpose. Both end with "the observer was not armed", and
that is where the resemblance stops: the first says this engine has no such API, the second says the API is
there and turned the entry type down. One word for both would send a reader looking in the wrong place.

**None of the five was written on this device.** Every one of the five captures carries the `engine=` verdict
instead, which is what a run whose engine declared the entry type always writes; the slugs are for the
engines that are not this one, and each is driven by a case in `qa/T-59/`.

The window is T-58's, unchanged: it opens when the splash writes `Loading the application…`
(`splash-application`, a `[MEASURE-SEGMENT]` moment) and closes when the first `.tn-tree-row` reaches the
document (`first-tree-row`, a `[MEASURE-PHASE]` moment). The two channels share **one**
`PerformanceObserver`, asked for `['longtask', 'long-animation-frame']`, and it is disconnected by the same
call at the tree row. Two windows would have been two teardowns to forget; one observer is the whole of
"opens and closes with T-58's window".

### What each field is, and why `styleLayout` is one field and not two

The entry carries four moments, and every field is a gap between two of them - never a number recomputed
from another one:

| Field | Where it comes from | What it is |
| --- | --- | --- |
| `start` | `entry.startTime` | when the frame's own task began |
| `duration` | `entry.duration` | how long the whole frame took |
| `blocking` | `entry.blockingDuration` | how much of the frame held the main thread past 50 ms |
| `beforeRender` | `renderStart - startTime` | the frame's own task, before its rendering steps began |
| `render` | `startTime + duration - renderStart` | the rendering steps: rAF callbacks, style, layout, paint |
| `styleLayout` | `startTime + duration - styleAndLayoutStart` | the style and layout part of that |
| `scripts`, `scriptMs` | `entry.scripts` | how many scripts ran in the frame, and their sum |
| `scriptEach` | `entry.scripts` | each script's own duration, and the file it ran in |

**`styleLayout` is one field, not the task row's `style=` and `layout=` pair.** The entry type publishes ONE
style-and-layout instant (`styleAndLayoutStart`); it never says where style ended and layout began. A line
carrying a style number and a layout number separately would be publishing a split the engine did not make,
and a reader would have no way to tell it from a real one. The quantity DoD 2 asks for - "the style and
layout time `styleAndLayoutStart` gives" - is exactly this single number.

One consequence of the decomposition worth knowing before reading the tables: **a rAF callback counts as
part of `render`, not of `beforeRender`.** The spike below shows it (a 130 ms rAF callback lands in
`render`), and it means `scriptMs` can exceed either half: a frame can run a script in its task phase and
another in its rendering phase.

## DoD 1: the engine, asked twice, and the spike that proves the road answers

**The engine declares the entry type.** The channel writes the engine's own answer as the first line of
every capture, verbatim:

```
engine=element,event,first-input,largest-contentful-paint,layout-shift,long-animation-frame,longtask,mark,measure,navigation,paint,resource,visibility-state
```

`long-animation-frame` is in that list, exactly as T-58's spike recorded. All five captures carry it, so the
declaration is confirmed five times rather than once.

**But a declared entry type is not a working road**, and T-58's own history is the reason to say so: its
`longtask` road was declared and faithful and still reported nothing across this block. So the road was
spiked the same way T-58 spiked its own - one build that holds a frame open on purpose, run once, with the
probe removed before any capture was taken.

The probe held the main thread for 130 ms inside one `requestAnimationFrame` callback, at the moment the
window opened. On that build the channel wrote:

```
[MEASURE-LOAF] v=1 page=http://127.0.0.1:19281/index.html start=990.6 duration=167.3 blocking=103.2 beforeRender=33.8 render=133.5 styleLayout=3.0 scripts=3 scriptMs=149.0 scriptEach=6.0@jquery.module-CeLG26fi.js,13.0@src-Czb22eMt.js,130.0@95-page-phases.js
```

Three things are settled by that one line, and none of them is decidable from a desk:

1. **The road fires on this engine**, in this window, on this device.
2. **`scripts` really names the code**: `130.0@95-page-phases.js` is the probe itself, and the two other
   entries are the jQuery module and the main bundle.
3. **The field decomposition is the engine's, not this file's guess**: the 130 ms callback sits in
   `render` (133.5), `beforeRender` (33.8) is the frame's own task, and `styleLayout` (3.0) is the
   style-and-layout tail.

The same run's `longtask` road reported the same frame (`kind=longtask start=1024.3 duration=134.0`), so the
two channels agree on what a long frame is. **With that proof in hand, an empty LoAF table over this window
is a reading** - "no frame in this window passed 50 ms" - and not a silent channel. That A/B is the whole
point of the spike: same channel, same window, same engine, a frame when one was forced and none when it was
not.

The spike dump is `<job folder>/spike-loaf-hold-130ms.txt`. The probe was removed and the build was restored
before any of the five captures; the capture build is named at the bottom of this file, and it differs from
the spike build.

## The window, as measured (page clock, milliseconds)

Every value is read out of `loaf-<n>.txt`. The four parts are T-58's: **A** ends at `app-chunks-fetched`,
**B** at the answer to `/api/script/widgets` (the last request the startup makes inside the window), **C**
runs from there to the start of the window's last no-frame stretch, and that stretch is **D**, ending at
the tree row.

| Run | `splash-application` | `app-chunks-fetched` | `/api/script/widgets` end | C ends | `first-tree-row` | window | A | B | C | D |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | 936.9 | 1050.6 | 1126.2 | 1586.5 | 1707.1 | 770.2 | 113.7 | 75.6 | **460.3** | 120.6 |
| 2 | 982.2 | 1096.4 | 1168.4 | 1658.3 | 1768.4 | 786.2 | 114.2 | 72.0 | **489.9** | 110.1 |
| 3 | 976.0 | 1074.5 | 1163.7 | 1589.8 | 1709.5 | 733.5 | 98.5 | 89.2 | **426.1** | 119.7 |
| 4 | 953.5 | 1068.4 | 1143.8 | 1618.7 | 1733.0 | 779.5 | 114.9 | 75.4 | **474.9** | 114.3 |
| 5 | 957.8 | 1065.5 | 1139.1 | 1560.4 | 1661.8 | 704.0 | 107.7 | 73.6 | **421.3** | 101.4 |

The block sits in T-58's band (728.0-765.0 ms there, 704.0-786.2 ms here), and so does each of the four
parts. **The second channel did not move the block**: it added two log lines per start, not work.

## The LoAF table (DoD 2)

| Run | frame lines | `start` | `duration` | `blocking` | `beforeRender` | `render` | `styleLayout` | `scripts` | `scriptMs` | where | `scriptEach` |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | 1 | 1025.3 | 52.0 | 0.0 | 51.4 | 0.6 | 0.4 | 1 | 24.0 | A, ends in B | `24.0@mobile-CH04b8X-.js` |
| 2 | **0** | - | - | - | - | - | - | - | - | - | `frames=0 armedMs=786.1` |
| 3 | 1 | 1059.4 | 56.4 | 0.0 | 50.8 | 5.6 | 5.4 | 1 | 24.0 | A, ends in B | `24.0@mobile-CH04b8X-.js` |
| 4 | 1 | 903.4 | 56.7 | 0.0 | 52.0 | 4.7 | 4.4 | 2 | 22.0 | before A, ends in A | `6.0@jquery.module-CeLG26fi.js,16.0@src-Czb22eMt.js` |
| 5 | **0** | - | - | - | - | - | - | - | - | - | `frames=0 armedMs=703.9` |

Read the `where` column against the table above it. **No long animation frame in any run begins in B, C or D.** Two begin in A - the half where the client chunks arrive - and run on into B; run 4's begins 50.1 ms before the window opens, which is why its cell reads `before A`.

Two begin in A - the half where the client chunks arrive - and run on into B; run 4's begins 50.1 ms before the window
opens, which is why its cell reads `before A`. Two runs produced none at all. Runs 2 and 5 wrote a count line
instead, which is what a window the observer watched from end to end writes when the answer is "none":
`armedMs` 786.1 and 703.9 against windows of 786.2 and 704.0, so the observer covered **100.0 %** of both; `armedMs` is the span the observer itself measured, from the arm to the disconnect, and the 0.1 ms is the rounding of two one-decimal readings, not a stretch it missed.
Run 4's entry starts at 903.4, which is 50.1 ms *before* the window opened at 953.5. It is still in the
table because the browser queues a frame's entry when the FRAME ends, and this frame ended at 960.1, after
the observer was armed - the same rule `observeLongTasks` already documents for the long-task road.
It is the same module evaluation A and B pay for - run 4's frame names jQuery (6.0 ms) and the main bundle `src-Czb22eMt.js` (16.0 ms), where runs 1 and 3 name `mobile-CH04b8X-.js` - and 6.6 ms of its 56.7 ms lie inside A; the other 50.1 ms are before the window opened, so the frame belongs to the block's story without being added to A's 114.9 ms.

### C is empty, in all five runs

| Run | C length | LoAF lines inside C | largest frame in C |
| --- | --- | --- | --- |
| 1 | 460.3 | **0** | none |
| 2 | 489.9 | **0** | none |
| 3 | 426.1 | **0** | none |
| 4 | 474.9 | **0** | none |
| 5 | 421.3 | **0** | none |

An empty table is only worth something if the channel was listening, so the two arguments for that are
worth stating together: the observer was armed from the window's open to its close (proved by `armedMs`
against the window in runs 2 and 5), and on this engine, in this window, it was proved to deliver an entry
when a frame existed (the 130 ms spike above). **Therefore: not one animation frame anywhere in C reached
50 ms - and none of the three that exist begins in B, C or D either.** C is not a stretch of work that this
instrument could have seen.

### Script, layout and style, as the DoD asks

Across all five windows the channel measured **three long frames, all opening in A or just before it, all barely over the threshold**:

| Part of the three long frames | How much | Where it went |
| --- | --- | --- |
| `scriptMs` - scripts the engine attributed | **22.0-24.0 ms** (38.8-46.2 % of its frame) | the entry module's evaluation (`mobile-CH04b8X-.js` 24.0; or jQuery 6.0 + the main bundle 16.0) |
| `styleLayout` - style and layout | **0.4-5.4 ms** (0.8-9.6 % of its frame) | the largest is run 3's 5.4 ms |
| `blocking` - main thread held past 50 ms | **0.0 ms** | no frame here blocked |
| the rest of `beforeRender` | **26.8-30.0 ms** (47.5-52.9 %) | work in the frame's own task the engine attributed to no script |

So even the part of the block that *is* work is not layout: it is module evaluation, and the style and
layout it triggers is a rounding error of it. **There is no style or layout cost anywhere in this block that
this channel can see** - 5.4 ms is the largest, in run 3.

`blocking=0.0` on all three is worth one sentence of its own. That field sums the parts of the frame's
tasks that ran past 50 ms, so a zero on a 52-56 ms frame means the frame's task phase was **several tasks
under 50 ms each**, not one long one - which is the same shape T-58 read off its own channel from the other
side. The 51-52 ms in `beforeRender` is a sum, not a single task.

### Sums, and the one thing they do not close

`beforeRender + render = duration` holds exactly in all three lines, because both fields are gaps between
the entry's own moments. What does **not** close is `scriptMs` inside `beforeRender`: the frame's task took
50.8-52.0 ms and the scripts in it sum to 22.0-24.0 ms, leaving 26.8-30.0 ms of main-thread work the engine
attributed to no script at all. That is written down here rather than smoothed over: this channel can say
which script ran, and it cannot say that everything else was idle.

## What C actually waits for (DoD 7's evidence)

The LoAF table says what C is *not*. Naming what it *is* took a second spike, because `[MEASURE-FETCH]` only
wraps the client's `localFetch` - it sees `/api/*` and nothing else - so a module chunk arriving is invisible
to both of T-58's channels.

The probe dumped `performance.getEntriesByType('resource')` at the tree row, for every entry that began after
the window opened. One cold start; the dump is `<job folder>/spike-resource-dump.txt`. On that run the window
was `splash-application` 1011.3 → `first-tree-row` 1912.2, and `/api/script/widgets` answered at 1194.0.

| What the resource timeline shows | Value |
| --- | --- |
| `/src/` chunks requested in the whole load | 154 |
| of them requested at or after C began (1194.0) | **153** (101 `.js` + 52 `.css`) |
| first chunk request | 1194.7 - **0.7 ms after `/api/script/widgets` answered** |
| last chunk request | 1223.9 - every one of them asked for within 29 ms |
| first chunk answered | 1217.1 |
| last chunk answered | **1808.5** |
| span, first request to last answer | **613.8 ms** |
| bytes | 1285 KiB (1076 KiB `.js`, 210 KiB `.css`) |
| peak requests in flight at one moment | **150** |
| chunk durations: min / median / max | 22.4 / 275.9 / 585.2 ms |

That shape is a **queue, not a download**. All 150 requests are open at once, and they are answered one
after another: the 153 answers arrive spread evenly from 1217 to 1808, which is 613.8 ms / 153 ≈ **4.0 ms of
service per chunk**. Nothing about the page is busy while that happens, which is exactly what the LoAF table
says - frames at a 60 Hz cadence, no long frame, no request on the app's own channel.

And the chunk that opens the queue is the one line in the client that waits for it - upstream, under
`Trilium-0.107.0/`, read-only for this job:

```
apps/client/src/mobile.ts:16
    const MobileLayout = (await import("./layouts/mobile_layout.js")).default;
```

`mobile_layout-Cgf_6HIH.js` is 12.7 KiB on its own - the queue is its **static import graph**, which Vite
splits into 153 chunks and which the browser cannot ask for until that `import()` runs. The line it runs
from sits after `await bundleService.getWidgetBundlesByParent()` (line 13, which is the
`/api/script/widgets` round trip that ends B) and after `await appContext.earlyInit()` (line 9). That is why
the queue starts 0.7 ms after B ends: the module had nothing else to do, and then it waited.

## What this table does not say

- **D is not measured by this channel, and cannot be.** D is 101.4-120.6 ms in which no animation frame came
  at all, and the LoAF table has no entry for it in any run.
  The reason is structural, not a fault in the instrument: the window closes when a *tree row* reaches the
  document, which is detected in a `MutationObserver` callback - a microtask of the very task that inserted
  the rows, **before** that frame's style, layout and paint have run. The entry for that frame is queued
  when the frame *ends*, by which time the observer has been disconnected. So the one stretch this channel
  would most like to describe is the one it is guaranteed to lose, and "is D one long frame or several"
  stays open exactly as T-58 left it. Measuring D needs an observer that
  outlives the frame rather than the DOM insert, which is a change to this window and therefore not this
  task's.
- **Where inside A the 22-24 ms of script goes.** The engine names the chunk (`mobile-CH04b8X-.js`), not the
  function: `scripts[].sourceFunctionName` is empty for module evaluation here, so the line can say which
  file compiled and not which part of it cost what.
- **Whether the queue is the bridge or the server.** The dump shows 150 requests open and ~4.0 ms of service
  each. It cannot say whether that is one connection pool, how the WebView's request interception is
  serialised, or the static server behind it - telling those apart needs a probe on the host side, which
  is not this task's.
- **Anything about the warm path.** Returning from the background is T-57's table
  (`docs/evidence/resume-chunks/resume-README.md`); this file is cold starts only.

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

The whitelist filter that produced `loaf-<n>.txt` is the same one T-58 used, run once on all five dumps with
node from a throwaway script in the job folder, because Windows PowerShell's redirection writes UTF-16 and
`Set-Content -Encoding utf8` writes a byte-order mark. It cuts the hilog prefix and the console wrapper,
keeps the seven kinds of line T-58 lists plus `[MEASURE-LOAF]`, and reorders nothing. Run from the
repository root:

```sh
node -e "const fs=require('node:fs');const d='docs/evidence/split-600';const files=fs.readdirSync(d).sort();let bad=0;for(const f of files){const b=fs.readFileSync(d+'/'+f);const bom=b[0]===0xEF;const cr=b.includes(0x0D);if(bom||cr)bad++;console.log(f,(bom?'BOM=true':'BOM=false'),(cr?'CR=true':'CR=false'),b.length);}console.log('files',files.length,'bad',bad);"
```

On 2026-11-26 that printed `BOM=false` and `CR=false` for **all twelve files then in the folder** - T-58's
five captures, this task's five, and the two documents - and `files 12 bad 0`. T-60 has since added nine
files to the same folder, so the same command now reports a larger count; nothing in it was edited.

### The builds, and which numbers belong to which

| Build | `packed-bytes` | `manifest sha256` | What it is |
| --- | --- | --- | --- |
| the five captures | 111024183 | `fdb37b42f47dcb382a53b4ceac7cd3f3076b3682c3828275b39d97baffbc1299` | this task's commit - **the only build any table above is read from** |
| the 130 ms spike | 111024772 | `b4a9105f936e9596fff4ff83e7b3e3fd35019173947c78c6eb3f23e9ccdb97ce` | the probe build, discarded |
| the resource spike | 111025267 | `29242f38695f9461c20afc8ae939614ca4813ee4a70ff9563c6ea79962daeedb` | the probe build, discarded |

`packed-files` is 2562 in all three. The two spike builds differ from the capture build only by the probe
they carried; each was replaced by a rebuild from the restored source, and the capture build's hash was
reproduced exactly that way before the five runs were started. A later task that rebuilds the bundle moves
`compatibility/dist-manifest.sha256`, so read its own numbers there; the capture hash can only be checked
against the commit that first added this line.

Device: `8AZUT26915005580` (the user's phone). Emulator `127.0.0.1:5555` was not used.

## Where these numbers are checked

`qa/T-59/case-01-loaf-channel.test.mjs` drives the channel under Node with a fake browser: the engine verdict
in every direction the engine can answer (declared / not declared / no list / no observer / observer refused),
the line's fields
against an entry whose four moments are known, the `scripts=0` shape, the `frames=0` count line and the fact
that it is not an absence, the `no-window` case, the shared observer and its single teardown, and that the
channel writes no DOM, starts no timer, and never borrows T-58's marker. `qa/T-59/case-02-loaf-c-empty.test.mjs`
re-derives the first two tables from the five captures, cell for cell: the four parts and the window, and every
field of the LoAF table, the `where` cell's beginning and ending included. The tables that carry measured numbers and have no case behind them are the C-is-empty table, the three-long-frames summary, the resource timeline and the build hashes - a wrong digit in one of those would not go red anywhere, so if such a number is ever questioned, open the capture or the dump named in the same row.