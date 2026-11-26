# Cold-start segments — one page of numbers, and the raw lines behind them

Task T-54 of job `boot-segments`. The two halves the previous job could only see the ends of
(`load-end -> body-mobile` 633-698 ms and `body-mobile -> first-tree-row` 700-1050 ms) are cut here
into nine named segments, one per status string the splash itself writes under its progress bar
(`apps/client/src/services/splash.ts`, `updateSplashStatus()`).

**This job measures, it does not speed anything up.** Nothing about the boot changed: the page adds
one read-only `MutationObserver` on `#splash-status` and nine lines of logged text.

## What is in this folder

| File | What it holds |
| --- | --- |
| `run-1.txt` … `run-4.txt` | Four cold starts, **whitelisted only**: `[MEASURE-PHASE]`, `[MEASURE-SEGMENT]`, `[MEASURE-FETCH]`, `[MEASURE-DIAG] gate open`, `[PROBE] page end`. Every other line the device printed was dropped; nothing in these files was edited or reordered |

The table with the same numbers, plus what each segment bounds and what this job could not measure,
is `<job folder>/T-54-segments.md` (Chinese, in the job folder).

Each capture holds 11 `[MEASURE-PHASE]` lines (ten names plus the summary), 9 `[MEASURE-SEGMENT]`
lines (one per declared segment, whatever the run reached), 19 `[MEASURE-FETCH]` lines, one
`[MEASURE-DIAG] gate open` line and one `[PROBE] page end` line - 41 lines each.

## How the four captures were taken

One build, one install, then four cold starts. Nothing was uninstalled, no app data was cleared, no
system setting was touched.

```sh
node compatibility/build/build-hap.mjs
hdc -t 8AZUT26915005580 install -r entry/build/default/outputs/default/entry-default-signed.hap
# and then, once per run:
hdc -t 8AZUT26915005580 shell aa force-stop com.leo50896.triliumnotes
hdc -t 8AZUT26915005580 shell hilog -r
hdc -t 8AZUT26915005580 shell aa start -a EntryAbility -b com.leo50896.triliumnotes
# wait ~14 s, so the tree is up and the host has published its phase table, then:
hdc -t 8AZUT26915005580 shell hilog -x -v epoch
```

The whitelist filter, run once on all four dumps (raw dumps stay in the job folder and go away with
it). Run it **from the job folder** (`<repo>/.dsh-crew/jobs/boot-segments`); it writes into the
repository with node, because Windows PowerShell 5.1's `Set-Content -Encoding utf8` writes a
byte-order mark and CRLF, and these files must carry neither:

```sh
node -e "const fs=require('node:fs');const keep=/\[MEASURE-PHASE\]|\[MEASURE-SEGMENT\]|\[MEASURE-FETCH\]|\[MEASURE-DIAG\] gate open|\[PROBE\] page end/;for(const n of [1,2,3,4]){const raw=fs.readFileSync('raw-run-'+n+'.txt','utf8').replace(/^\uFEFF/,'');const kept=raw.split(/\r?\n/).filter((line)=>line.length>0&&keep.test(line));fs.writeFileSync('../../../docs/evidence/boot-segments/run-'+n+'.txt',kept.join('\n')+'\n','utf8');}"
```

These four `run-*.txt` files and this `README.md` are **UTF-8 with no byte-order mark and LF line
endings**; a command that writes a BOM or CRLF here would have to be undone, and the check is
`BOM=False`, `CRLF=0` on each file's bytes.

Build of this commit: `packed-files 2562`, `packed-bytes 110958441`,
`manifest sha256 69d0d3687c927fbf90e7333393fd76d620bf38522e773ae3852defffd20d37df`.

Device: `8AZUT26915005580` (the user's phone). Emulator `127.0.0.1:5555` was not used.

## The segments, per run (page clock, milliseconds)

Every number below is `performance.now()` inside the page (origin = navigation start), read off the
`[MEASURE-SEGMENT]` and `[MEASURE-PHASE]` lines of that run's file. A dash means the run never reached
that segment: the line says `state=absent reason=not-reached`, and no number is invented for it.

| Segment (upstream status text) | run 1 | run 2 | run 3 | run 4 |
| --- | --- | --- | --- | --- |
| `splash-service-worker` — "Setting up offline support…" | absent | absent | absent | absent |
| `splash-worker-modules` — "Starting up…" | 332.2 | 310.6 | 312.2 | 321.5 |
| `splash-sqlite` — "Loading the database engine…" | 664.0 | 640.7 | 638.3 | 640.3 |
| `splash-database` — "Opening the database…" | 738.3 | 708.3 | 713.0 | 710.6 |
| `splash-core` — "Loading Trilium…" | 760.7 | 731.6 | 734.2 | 728.4 |
| `splash-becca` — "Reading your notes…" | 881.5 | 839.5 | 851.4 | 844.6 |
| `splash-application` — "Loading the application…" | 993.9 | 953.6 | 962.5 | 959.7 |
| `splash-interface` — "Building the interface…" | absent | absent | absent | absent |
| `splash-notes` — "Loading the note tree…" | 1786.2 | 1659.0 | 1689.6 | 1674.2 |
| `load-end` (phase) | 324.3 | 285.8 | 296.3 | 306.3 |
| `db-open` (phase, `/bootstrap` answered) | 951.6 | 908.3 | 920.6 | 913.8 |
| `first-tree-row` (phase) | 1786.1 | 1659.0 | 1689.6 | 1674.2 |

## The two halves

The database half runs `splash-worker-modules -> splash-sqlite -> splash-database -> splash-core ->
splash-becca -> db-open`; the client half runs `db-open -> splash-application -> splash-interface ->
splash-notes -> first-tree-row`. `splash-interface` is absent in every run (see "Two honest absences"
below), so its slot is measured as the single span `splash-application -> splash-notes`.

| Stretch | run 1 | run 2 | run 3 | run 4 |
| --- | --- | --- | --- | --- |
| `load-end -> splash-worker-modules` (the seam before the first segment) | 7.9 | 24.8 | 15.9 | 15.2 |
| `splash-worker-modules -> splash-sqlite` (worker modules loading) | 331.8 | 330.1 | 326.1 | 318.8 |
| `splash-sqlite -> splash-database` (`initWasm()` + OPFS pool) | 74.3 | 67.6 | 74.7 | 70.3 |
| `splash-database -> splash-core` (read the database name, load it) | 22.4 | 23.3 | 21.2 | 17.8 |
| `splash-core -> splash-becca` (`import(core)`) | 120.8 | 107.9 | 117.2 | 116.2 |
| `splash-becca -> db-open` (becca reads the notes, `/bootstrap` answered) | 70.1 | 68.8 | 69.2 | 69.2 |
| **database half, sum of the five** | **619.4** | **597.7** | **608.4** | **592.3** |
| `db-open -> splash-application` (the client entry starts loading; includes `body-mobile`) | 42.3 | 45.3 | 41.9 | 45.9 |
| `splash-application -> splash-interface` | absent | absent | absent | absent |
| `splash-application -> splash-notes` (the interface slot, joined) | 792.3 | 705.4 | 727.1 | 714.5 |
| `splash-notes -> first-tree-row` (the first row of the tree) | -0.1 | 0.0 | 0.0 | 0.0 |
| **client half, sum of the three observed** | **834.5** | **750.7** | **769.0** | **760.4** |

## Do the pieces add up?

`load-end -> first-tree-row` is the stretch the whole job is about (`first-tree-row` is the root row
the readiness gate waits for). The seam, the five database spans and the three client spans must
reproduce it, within 1 ms of rounding:

| Run | sum of the pieces | `load-end -> first-tree-row` | difference |
| --- | --- | --- | --- |
| 1 | 1461.8 | 1461.8 | 0.0 |
| 2 | 1373.2 | 1373.2 | 0.0 |
| 3 | 1393.3 | 1393.3 | 0.0 |
| 4 | 1367.9 | 1367.9 | 0.0 |

`qa/T-54/case-01-segments.test.mjs` recomputes this from these four files, so the arithmetic is not
one person's reading of a log.

## Two honest absences, and why neither is a missing measurement

1. **`splash-service-worker`** — upstream writes "Setting up offline support…" only while the page is
   still not controlled by the service worker (`waitForServiceWorkerControl()` returns early when
   `navigator.serviceWorker.controller` is set). Every start after the first installation is already
   controlled, so the text is never written. `state=absent reason=not-reached` is the whole truth about
   a start that had nothing to wait for.
2. **`splash-interface`** — "Building the interface…" is written by `loadScripts()` in
   `apps/client/src/index.ts:251`, which runs after `importEntry()` has resolved. `apps/client/src/mobile.ts:21`
   evaluates `appContext.start()` while the entry module is still evaluating, and `appContext.start()`
   reports the status id `notes` (`apps/client/src/components/app_context.ts:669`) before that. Since
   `reportSplashPhase()` never moves backwards, the interface text stays unwritten: the splash goes
   straight from "Loading the application…" to "Loading the note tree…". Four runs, four absences -
   this is upstream's own order, not a lost line, and the span it would have cut is measured as
   `splash-application -> splash-notes`.

## Compared with what was measured before this job

| Stretch | band from the previous job | run 1 | run 2 | run 3 | run 4 |
| --- | --- | --- | --- | --- | --- |
| `load-end -> body-mobile` | 633-698 ms | 669.5 | 667.6 | 666.0 | 653.2 |
| `body-mobile -> first-tree-row` | 700-1050 ms | 792.3 | 705.6 | 727.3 | 714.7 |
| `load-end -> first-tree-row` (whole) | 1432.4 in the `T-02` fixture | 1461.8 | 1373.2 | 1393.3 | 1367.9 |

Both halves are inside their bands in all four runs, and the whole stretch sits where the previous
job's 1432.4 ms sits. The page-side work this job adds is one observer over one text node and nine
callbacks, so a shift of a few milliseconds would have been this observation's own cost; none of the
four runs shows one.

## What this table still cannot say

- **Warm start** (returning from the background) is not measured: it needs the host's lifecycle
  lines, not the page's moments. Same blind spot the previous job recorded.
- `first-tree-row` is the **root row arriving**, not "the tree is usable": in these four runs the row
  is stamped within 0.1 ms of the first `/api/tree/load` being sent (1786.1 vs 1786.2 in run 1,
  1659.0 vs 1659.1, 1689.6 vs 1689.6, 1674.2 vs 1674.3), so what the user waits for after that row is
  still unmeasured.
- The `splash-notes -> first-tree-row` span reads -0.1 in run 1 and 0.0 in the other three. The tree
  row's record and the status text's record are two different observers' first reports about events
  that are a tenth of a millisecond apart, and which one is stamped first varies. The number is left as
  it came out; nothing is nudged to zero.
