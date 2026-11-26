# Coming back from the background — measured on the page side

Task T-57 of job `resume-chunks`. Until now, every number here was a **cold start**: `aa force-stop`,
then launch. The previous job cut that start into nine segments, and split the client's 705–792 ms
block in two (`docs/evidence/resume-chunks/README.md`). The everyday path is
different — the app goes to the background and comes back — and no line carried it at all
(`qa/gaps.md` G57: "从后台回来时不重跑页面，页面侧的阶段表不会重新打印" — a resume does not reload the
page, so the page-side phase table is never printed again).

This job adds **one line, written by the page itself**, because nothing asks the page anything at that
moment:

```
[MEASURE-RESUME] v=1 page=http://127.0.0.1:19281/index.html navStart=1795622945626.0 visibleAt=25671.8 firstFrameAt=25699.8 frame=2
```

**This job measures. It changes nothing the user sees**: no DOM write, no splash touch, no timer, no
frame loop, and the background/foreground lifecycle of the app is exactly what it was (the host's
`EntryAbility.ets` was not touched - see "The spike" below for why it did not have to be).

## What is in this folder

| File | What it holds |
| --- | --- |
| `resume-1.txt` … `resume-5.txt` | Five background → foreground cycles, **whitelisted only**: `[BOOT] onBackground`, `[BOOT] onForeground`, `[MEASURE-RESUME]`. Three lines each |
| `resume-cold-1.txt` … `resume-cold-5.txt` | Five cold starts of the **same build**, as the control: `[BOOT] onForeground`, `[PROBE] page end`, `[MEASURE-PHASE]`, `[MEASURE-SEGMENT]`, `[MEASURE-MARK]`. 23 lines each |

The raw dumps of the device log tool (`hilog`, read back with `hdc shell hilog -x`; files
`raw-t57-resume-*.txt`, `raw-t57-cold-*.txt`) stay in the job folder and go away with it. Every file
here is **UTF-8 with no byte-order mark and LF line endings**; nothing was edited or reordered, only
filtered.

A cold capture holds 11 `[MEASURE-PHASE]` lines (the ten names plus the summary), 9 `[MEASURE-SEGMENT]`
lines, 1 `[MEASURE-MARK]` line, one `[BOOT] onForeground` and one `[PROBE] page end` — and **no
`[MEASURE-RESUME]` line**, because a cold start is not a resume (see `navStart` below). The three
channels T-55 and T-56 built are intact in all five.

## The spike: does the page see a resume at all? (DoD 1)

A **spike** here means one throwaway build that answers one question before any product code is
written. The PRD said this question could come out three ways — **yes**, **no**, or **yes but
unreliable** — and that the noes would send the measurement to the host's `onPageShow`. So, before any
product code existed, one build carried a temporary probe in the packed overlay (a gitignored build
artifact; never in the source and never committed), and one background → foreground was taken on the
device:

```
1795622533.703 … JSAPP: [BOOT] onBackground
1795622533.763 … ARKWEB-CONSOLE: "[MEASURE-SPIKE] change state=hidden hidden=true t=54414.1 origin=1795622479341.5"
1795622541.763 … JSAPP: [BOOT] onForeground
1795622541.863 … ARKWEB-CONSOLE: "[MEASURE-SPIKE] change state=visible hidden=false t=62521.1 origin=1795622479341.5"
1795622541.884 … ARKWEB-CONSOLE: "[MEASURE-SPIKE] frame n=1 t=62541.1"
1795622541.884 … ARKWEB-CONSOLE: "[MEASURE-SPIKE] frame n=2 t=62541.8"
```

**Answer: yes, and reliably.** The page gets `visibilitychange` in both directions (60 ms after the
host's `onBackground`, and again after `onForeground`), it gets the visible state, and frame callbacks
follow it. `performance.timeOrigin` is present, so the page clock can be put on the epoch — a Unix
epoch, i.e. milliseconds since 1970-01-01T00:00:00Z. **No host-side fallback was needed, and
`entry/src/main/ets/entryability/EntryAbility.ets` was not changed.**

The spike also said one thing this table does not copy. That run's page-side gap between
`[BOOT] onForeground` and `change state=visible` was 99.6 ms; the five runs below are 7.6–13.3 ms.
That is not a contradiction and not a measurement error: the two runs spent a different
length of time in the background (8.0 s in the spike, 3.3–3.4 s in the table). A longer background is
**one candidate explanation, and it was not measured** — one run each, on different app states. It is
written down here as an observation, and it is the one number in this table worth watching next (see
the last section).

## `navStart`: what tells a resume from a reload (DoD 4)

`navStart` is `performance.timeOrigin`: the page clock's zero, written as a Unix epoch millisecond
value. Two resumes of one page load answer the same number. A reloaded page answers a new one. That
equality — and that inequality — is exactly what keeps a reload out of the warm table:

- runs 1 and 2 answer `1795622945626.0` — two resumes of one page load;
- runs 3 and 4 answer `1795622993481.8` — a second page load, resumed twice;
- run 5 answers `1795623034303.3` — a third one.

A page that was reloaded between two background → foreground cycles therefore cannot be counted as one
resume, and the capture says which page load it belongs to without anybody having to remember.

The same value is what makes the epoch arithmetic below possible: `epoch(page moment) = navStart + ms`.

## The line, field by field

```
[MEASURE-RESUME] v=1 page=<url> navStart=<ms> visibleAt=<ms> firstFrameAt=<ms> frame=<n>
```

- `page=` — origin plus path, query dropped, the same reduction the host applies to its own lines
  (`pageOf()`), so a resume line and the phase lines of the same load can be read side by side. The
  shell really loads `index.html?mobile`.
- `visibleAt=` — the page clock at the `hidden → visible` half of the transition, read inside the event.
- `firstFrameAt=` — the page clock at the **first** frame after it: the first moment the page got to
  draw again.
- `frame=` — how many frames the chain actually waited before writing the line (2 in all five runs).
- A moment that could not be taken is written `absent`, and every `absent` field is explained once at
  the end of the line by `reason=`. The four slugs, in the field order `RESUME_ABSENT_REASONS` declares
  them, are `no-time-origin` (`navStart`), `no-page-clock` (`visibleAt`: the visible event was seen but
  the clock read at that moment gave no finite number), `no-request-animation-frame` (`firstFrameAt`)
  and `no-frame-before-hidden` (`frame`). When two fields are `absent` for two different reasons, both
  slugs are written in that field order, joined by a comma (`reason=no-time-origin,no-page-clock`).
  **Never a `0`** — a `0` reads back as a measurement of no time at all.

**How the chain cannot become a loop.** One resume starts one `requestAnimationFrame` callback. Each
callback counts itself, and the first one records `firstFrameAt`. The chain checks the bound before it
asks for the next frame: `frameCount >= RESUME_MAX_FRAMES` → write the line and return. So the page
asks for no further frame once the bound is reached. That is at most two frame callbacks per resume,
and there is no `setTimeout`, no `setInterval` and no polling anywhere in the file. The value is
`RESUME_MAX_FRAMES = 2`: the first frame is the moment the page got to draw again, and the second is
the chain's own evidence that the callback kept coming — the closest thing to "the first one was
presented" that a page can observe (see the limit below).

## The resume table (page clock, milliseconds)

`resume→visible` is `navStart + visibleAt` (an epoch) minus the epoch of the host's own
`[BOOT] onForeground` line. `visible→first-frame` is `firstFrameAt − visibleAt`, i.e. entirely on the
page clock. Both are read off that run's raw dump; the two host-side numbers they rest on are written
in the table, so the subtraction can be repeated from the table itself (see the limit below).

| Run | `navStart` | process (pid) | in background | `[BOOT] onForeground` | `visibleAt` | visible (epoch) | `resume→visible`（host `[BOOT] onForeground` → page visible） | visible→first-frame | `frame` | page load |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | 1795622945626.0 | 65167 | 3.4 s | 1795622971285 | 25671.8 | 1795622971297.8 | **12.8** | **28.0** | 2 | A |
| 2 | 1795622945626.0 | 65167 | 3.3 s | 1795622979373 | 33757.5 | 1795622979383.5 | **10.5** | **9.3** | 2 | A (same as 1) |
| 3 | 1795622993481.8 | 1736 | 3.4 s | 1795623015692 | 22223.5 | 1795623015705.3 | **13.3** | **31.1** | 2 | B |
| 4 | 1795622993481.8 | 1736 | 3.4 s | 1795623023746 | 30276.2 | 1795623023758.0 | **12.0** | **28.1** | 2 | B (same as 3) |
| 5 | 1795623034303.3 | 2916 | 3.4 s | 1795623056478 | 22182.3 | 1795623056485.6 | **7.6** | **31.5** | 2 | C |

The `pid` is the column DoD 5 calls "是否同一进程" (same process or not): runs 1–2 share process `65167`,
runs 3–4 share `1736`, and run 5 is a third one (`2916`) — and every resume line is written by the SAME
process that logged its `onBackground`/`onForeground`, so no run crossed a restart. `navStart` is the
second, finer check: 1–2 are also one page load, 3–4 are one page load, and 5 is a third.

Read together: **coming back costs 19.8–44.4 ms from the host's `onForeground` to the page's first
frame** (7.6–13.3 ms before the page is told it is visible, then 9.3–31.5 ms to the first frame). Every
run wrote `frame=2`, i.e. a frame followed the one it timed. That is the closest a page can come to
"the first frame was presented", and this table claims no more than that (see "What this table still
cannot say"). No run needed an `absent` field.

## The cold-start control, from the same build (page clock, milliseconds)

`load-end → first-tree-row` and `splash-application → splash-notes` are the two spans T-56 and the
job before it used; they are page-clock differences, so they need no epoch. `origin` is derived — it is
the epoch of the host's `[PROBE] page end` line minus the page's own `load-end`, the same event on two
clocks — and it agrees with the `navStart` a later resume of the same load reports to within 2.1–3.5 ms
(resume runs 1, 3 and 5), which is why it is used for the two starts that were not resumed.

Every cell below is re-added from that capture's own two clocks; today **no case recomputes this
table** (`qa/T-56/case-06` reads `cold-<n>.txt`, and `qa/T-57/case-05` only counts the lines and the
channels of `resume-cold-<n>.txt`).

| Run | `origin` (derived) | `onForeground` | first-contentful-paint | onForeground→first-contentful-paint | `load-end` | `first-tree-row` | load-end→row | `splash-application` | `splash-notes` | app→notes | app→mark | mark→notes |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | 1795622945628.3 | 1795622945407 | 1108.0 | 1329.3 | 291.7 | 1693.6 | 1401.9 | 967.3 | 1693.6 | 726.3 | 108.7 | 617.6 |
| 2 | 1795622993483.9 | 1795622993293 | 1100.0 | 1290.9 | 310.1 | 1706.3 | 1396.2 | 970.8 | 1706.3 | 735.5 | 116.4 | 619.1 |
| 3 | 1795623034306.8 | 1795623034115 | 1100.0 | 1291.8 | 305.2 | 1689.7 | 1384.5 | 976.6 | 1689.8 | 713.2 | 112.7 | 600.5 |
| 4 | 1795623068770.5 | 1795623068573 | 1124.0 | 1321.5 | 312.5 | 1690.7 | 1378.2 | 977.1 | 1690.7 | 713.6 | 112.1 | 601.5 |
| 5 | 1795623089296.0 | 1795623089108 | 1104.0 | 1292.0 | 300.0 | 1665.6 | 1365.6 | 953.6 | 1665.7 | 712.1 | 111.6 | 600.5 |

- The client block T-56 cut in two is where it was: `splash-application → splash-notes` **712.1–735.5 ms**,
  of which **108.7–116.4 ms** is fetching the entry module's batch and **600.5–619.1 ms** is evaluating
  it and building the screen. Nothing in this job touched that stretch, and `A + B` still adds back up to
  the whole block (726.3 = 108.7 + 617.6, and so on, to the tenth of a millisecond the page writes).
- The nine `[MEASURE-SEGMENT]` lines, the one `[MEASURE-MARK]` line and the eleven `[MEASURE-PHASE]`
  lines are present in all five. The segment channel still carries the two absences the previous job
  recorded (`splash-service-worker` and `splash-interface`, `state=absent reason=not-reached`); the
  phase summary is `phases=9/10 absent=1`, and its own one absence is `upstream-mounted`
  (`reason=not-observable`).
- Each cold start's own process id reappears in the resumes that followed it: cold 1 is `65167`
  (resume runs 1–2), cold 2 is `1736` (runs 3–4), cold 3 is `2916` (run 5). That is the check that those
  resumes really are resumes of that start, and not of some other app instance.

## The two tables side by side

| | background → foreground (5 runs) | cold start (5 runs) |
| --- | --- | --- |
| host `onForeground` → first visible screen | 19.8–44.4 ms (to the first **frame**) | 1290.9–1329.3 ms (to `first-contentful-paint`, which here IS the splash) |
| that screen → the tree's first row | — (the tree is already there) | +1365.6–1401.9 ms after `load-end` |
| where the time goes | 7.6–13.3 ms until the page is told it is visible, 9.3–31.5 ms to the first frame | the eleven phases and nine segments of the previous two jobs |

**So "coming back" is not a smaller cold start: it is about 20–44 ms against about 1.3 s, and the tree
is not rebuilt at all.** Any optimisation aimed at the cold start buys a path the user takes once, not
the path they take every time they switch apps.

## What this table still cannot say

- **How long the background was, and whether that matters.** Five resumes after ~3.4 s are 7.6–13.3 ms
  from `onForeground` to visible; the single spike run after 8.0 s was 99.6 ms. Different durations,
  different app states, one run each: this is an observation, not a curve, and nobody should read a rate
  out of it.
- **Whether the first frame was really presented, or only scheduled.** `firstFrameAt` is the moment the
  browser ran the first frame callback after the transition. The second frame (the `frame=2`) says the
  chain saw a following frame, which is the closest thing to "the first one was presented" a page can
  observe; the compositor publishes no per-frame "presented" moment.
- **What the page did between `visible` and the frame.** Nothing is measured inside those 9.3–31.5 ms:
  the line brackets them, it does not split them.
- **Whether a resume after a long background evicts and rebuilds anything.** No run here stayed away
  long enough to see a page reload, so all five resumed the same document; that is what `navStart`
  proves, and it is also why a longer-background case is missing from the table.
- **Anything about a reload**: a reload is exactly what this table must NOT contain, and `navStart` is
  how it is kept out (see above).
- **The host moment and the pid, as bytes.** The three lines kept in `resume-<n>.txt` are the message
  text only: the hilog prefix that carried the epoch and the pid was dropped by the filter, so
  `resume→visible` and the `pid` column cannot be recomputed from this folder. What can be checked here
  is the table's own arithmetic (`visible (epoch) = navStart + visibleAt`; `resume→visible` = that
  minus the `[BOOT] onForeground` epoch in the same row) and the grouping it implies. Both numbers come
  from the raw dumps, which stay in the job folder and go away with it (`qa/gaps.md` G63).

## How the captures were taken

One build (`node compatibility/build/build-hap.mjs`), one install (`hdc -t 8AZUT26915005580 install -r
entry/build/default/outputs/default/entry-default-signed.hap`, no uninstall, no data cleared), then:

```sh
# a cold start (also the control):
hdc -t 8AZUT26915005580 shell aa force-stop com.leo50896.triliumnotes
hdc -t 8AZUT26915005580 shell hilog -r
hdc -t 8AZUT26915005580 shell aa start -a EntryAbility -b com.leo50896.triliumnotes
# wait ~18 s for the tree, then:
hdc -t 8AZUT26915005580 shell hilog -x -v epoch

# one resume (NO aa force-stop anywhere in this part - that would be a cold start):
hdc -t 8AZUT26915005580 shell hilog -r
hdc -t 8AZUT26915005580 shell uinput -K -d 1 -u 1        # HOME: keycode 1 on this device
# wait ~3 s in the background, then:
hdc -t 8AZUT26915005580 shell aa start -a EntryAbility -b com.leo50896.triliumnotes
# wait ~4 s, then:
hdc -t 8AZUT26915005580 shell hilog -x -v epoch
```

Runs 1–2 were taken on one page load, then a cold start, runs 3–4 on that second load, then another
cold start and run 5 on a third. That is why the table holds three `navStart` values rather than one.
Run 5 was followed by two more cold starts that were not resumed (`resume-cold-4.txt`,
`resume-cold-5.txt`): their `origin` is the derived value, so it cannot be cross-checked against a
`navStart` the way the first three can. The screen never locked during these runs and nothing on the
device was configured or cleared.

The build these captures were taken on: `packed-files 2562`, `packed-bytes 110988292`,
`manifest sha256 a818b3ab2467c7077e64b3dc3c8296b2bfbf272407177cd040c871cfe16a437c`. The comments
and the `no-page-clock` branch changed after these runs, so the bundle committed with the code was
rebuilt once more; read `compatibility/dist-manifest.sha256` for the committed numbers.

Device: `8AZUT26915005580` (the user's phone). Emulator `127.0.0.1:5555` was not used.
