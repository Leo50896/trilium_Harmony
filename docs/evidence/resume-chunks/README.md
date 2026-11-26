# The client half, cut in two — fetch + compile, then evaluate + build the interface

Task T-56 of job `resume-chunks`. **The client half** — the phrase this file's title uses — is the block
`splash-application -> splash-notes`. The previous job (`boot-segments`) cut the whole cold start into
nine named segments and left this one block whole, measured at 705-792 ms on four cold starts
(`docs/evidence/boot-segments/README.md`, `qa/gaps.md` G56).

That block held five things at once: the client entry module's fetch, its compilation, its evaluation,
the layout build and the tree load. Nothing on the splash-status chain could cut it, because upstream
never writes "Building the interface…" on this path.

This job adds one moment: `app-chunks-fetched`. It is read out of the browser's own **Resource Timing
buffer**. That buffer lists every request the page made, with the page-clock time each one started and
the time its last byte arrived. That moment splits the block into

- **`splash-application -> app-chunks-fetched`** — the entry module's batch of chunks being fetched,
  and
- **`app-chunks-fetched -> splash-notes`** — evaluating that module graph and building the interface
  and the tree.

**This job measures, it does not speed anything up.** No part of the boot changed. The page adds one
read of the buffer above, at the moment the host comes to collect the phase table, and one line of
logged text.

## What is in this folder

| File | What it holds |
| --- | --- |
| `cold-1.txt` … `cold-5.txt` | Five cold starts, **whitelisted only**: `[MEASURE-PHASE]`, `[MEASURE-SEGMENT]`, `[MEASURE-MARK]`, `[MEASURE-FETCH]`, `[MEASURE-DIAG] gate open`, `[PROBE] page end`. Every other line the device printed was dropped; nothing in these files was edited or reordered |
| `resume-1.txt` … `resume-5.txt`, `resume-cold-1.txt` … `resume-cold-5.txt`, `resume-README.md` | Task T-57's evidence: the warm start, and its own cold-start control. Listed in `resume-README.md`, the file beside this one, not here |

What one `cold-<n>.txt` holds, and how many lines of each:

| Marker | Lines per capture |
| --- | --- |
| `[MEASURE-PHASE]` | 11 (ten named phases plus the summary) |
| `[MEASURE-SEGMENT]` | 9 |
| `[MEASURE-MARK]` | 1 |
| `[MEASURE-FETCH]` | 19-20 |
| `[MEASURE-DIAG] gate open` | 1 |
| `[PROBE] page end` | 1 |
| **total** | **42 or 43** |

The raw hilog dumps stay in the job folder and go away with it.

## What `app-chunks-fetched` is

One line, one moment, on the page clock:

```
[MEASURE-MARK] v=1 page=http://127.0.0.1:19281/index.html name=app-chunks-fetched ms=1112.1 src=resource-timing
```

**Which URLs the batch is.** Three steps, and none of them matches on a hash value. The build picks the
hashes, so each step matches on the SHAPE of a URL rather than on a file name. The two hashes quoted
further down (`mobile-CH04b8X-.js` and `glob-DXVBz4tO.js`) are examples from that one spike run. They
are not part of the rule. Nobody may edit the code to match them.

1. **the app's own module chunks**: a Resource Timing entry whose path is `/src/<file>.js`. The bundle
   serves every ES module from `/src/` (`index.html` loads `/src/main-<hash>.js` and preloads three of
   its neighbours), and nothing else on this origin lives there. Overlay scripts sit under `/overlay/`
   and are not part of the app's bundle graph;
2. **the entry module**: `src/<basename>-<hash>.js` where `<basename>` is one of the six names
   `apps/client/src/index.ts`'s `importEntry()` can resolve to (`mobile`, `setup`, `set_password`,
   `login`, `print`, `desktop`). This shell always takes `mobile`; the other five are the states a fresh
   install can start in. The dash before the hash is what keeps `mobile` from matching
   `mobile_layout-<hash>`, which is an interface chunk fetched much later;
3. **its batch**: every app chunk whose request was **already in flight when the entry module's own
   answer ended** (`startTime <= entry.responseEnd`). That batch is requested together with the entry
   module — measured spread across the 38-request burst: 5.8 ms — so "in flight when the entry arrived"
   is exactly the batch, and the interface chunks requested afterwards are not in it.

`app-chunks-fetched` is the largest `responseEnd` of that batch: the moment the last byte of the last
chunk of the batch had arrived. On the run whose buffer was dumped in full (the spike below) that was
`src/glob-DXVBz4tO.js`, `responseEnd = 1096.5 ms`.

**Why this moment can stand for the end of "fetch + compile".** No module of the batch can evaluate
before the last of them has arrived, so the entry module's evaluation — and with it the interface —
begins after this instant; everything the client does with those bytes is on the far side of it. The
batch's chunks are also the ones whose parsing and compilation the browser has to finish before the
module can run for the first time, which is why the fetch half and the compile half are put together
here and not split further.

**What it cannot separate.** The browser publishes no per-module compile timing: there is no entry type
that says "module N finished compiling". So this file does not claim to have measured compilation
separately. It claims the boundary after which evaluation can start. That is where a cut between
"getting the code" and "running the code" belongs.

**Why the number cannot drift while the boot goes on.** A chunk requested after the entry module
answered is excluded by the rule itself, so a later read answers the same number. That is also what the
recorder enforces: the first moment recorded for a mark wins
(`qa/T-56/case-01-chunk-fetch-mark.test.mjs`, "chunks requested after the entry module arrived never
move the mark").

## The spike, and what it settled

Before the implementation existed, one build printed the whole Resource Timing buffer of one cold
start from inside the page. The buffer of that run is `<job folder>/raw-spike-1.txt` — a one-time dump,
and it goes away with the job folder. Every number in the four bullets below is read off that file, so
they can be checked against it while it exists and against nothing else afterwards. The two example file
names this file quotes can still be checked today, without that dump, under
`entry/src/main/resources/rawfile/standalone/src/`. What it answered:

- **ArkWeb does record module fetches.** The buffer held **250** entries — module chunks, stylesheets,
  fonts and API responses — with `startTime` and `responseEnd` on the page clock. Every `/src/*.js`
  chunk of that batch was there, and `responseEnd` is usable as a moment: the five captures above all
  answer a mark strictly inside `splash-application -> splash-notes`.
- **250 is the buffer's cap**, not the number of requests the page made: the layout burst was still
  being requested when the buffer stopped recording. The entry module's burst (requests at 975-981 ms)
  is far inside the first 250, so the cap costs this measurement nothing — but it is why the buffer of
  a later reader must be read as "the first 250 requests", not "all of them".
- **The batch is one burst.** 38 app-chunk requests were in flight when `mobile-CH04b8X-.js`
  (`responseEnd = 1010.7 ms`) answered; their starts span 975.1-980.9 ms. The next burst — the
  interface chunks, `mobile_layout-<hash>.js` and ~150 more — starts at 1173.1 ms, i.e. after the entry
  module had already arrived. That gap is what makes the rule above decidable.
- **One entry answered before it started** (`assets/local-server-worker-<hash>.js`: `startTime 324.7`,
  `responseEnd 317.0`, i.e. a negative `duration`). It is not under `/src/`, so it never enters the
  batch; it is noted here because it is the shape a reader might otherwise trust blindly.

## How the five captures were taken

One build, one install, then five cold starts. Nothing was uninstalled, no app data was cleared, no
system setting was touched. The device screen locked between run 2 and run 3 and `aa start` refused
(`10106102`); the screen was woken with `power-shell wakeup` and the run repeated — no run below
started from a locked screen.

```sh
node compatibility/build/build-hap.mjs
hdc -t 8AZUT26915005580 install -r entry/build/default/outputs/default/entry-default-signed.hap
# and then, once per run:
hdc -t 8AZUT26915005580 shell aa force-stop com.leo50896.triliumnotes
hdc -t 8AZUT26915005580 shell hilog -r
hdc -t 8AZUT26915005580 shell aa start -a EntryAbility -b com.leo50896.triliumnotes
# wait ~14-16 s, so the tree is up and the host has published its phase table, then:
hdc -t 8AZUT26915005580 shell hilog -x -v epoch
```

The whitelist filter was run once on all five dumps with node, from the job folder, because Windows
PowerShell 5.1's redirection writes UTF-16 and `Set-Content -Encoding utf8` writes a byte-order mark.
The encoding of what is in this folder is measured, not assumed. Run from the repository root:

```sh
node -e "const fs=require('node:fs');const d='docs/evidence/resume-chunks';const files=fs.readdirSync(d).filter(n=>n.endsWith('.txt')||n.endsWith('.md')).sort();let bad=0;for(const f of files){const b=fs.readFileSync(d+'/'+f);const bom=b[0]===0xEF;const cr=b.includes(0x0D);if(bom||cr)bad++;console.log(f,(bom?'BOM=true':'BOM=false'),(cr?'CR=true':'CR=false'));}console.log('files',files.length,'bad',bad);"
```

On 2026-11-25 that printed `BOM=false` and `CR=false` for **all 17 files** — the five `cold-*.txt`, the
five `resume-*.txt`, the five `resume-cold-*.txt` and the two `README`s — and `files 17 bad 0`. Every one
of them is UTF-8 with no byte-order mark and LF line endings; a command that writes a BOM or CRLF here
would have to be undone.

Build of this task's own commit: `packed-files 2562`, `packed-bytes 110974574`,
`manifest sha256 8773dfae8ebbd38781d4061b4bce1e495e967d8298497c45a498e58372affe88`.

Those three numbers belong to the build these five captures were taken on — this task's own commit, and
nothing later. A later task rebuilt the bundle, so `compatibility/dist-manifest.sha256` at HEAD records
a newer build; read its own numbers there. These three can only be checked against the commit that
first added this line, not against the tip of the branch.

Device: `8AZUT26915005580` (the user's phone). Emulator `127.0.0.1:5555` was not used.

## The block, cut in two (page clock, milliseconds)

`A` is `splash-application -> app-chunks-fetched`, `B` is `app-chunks-fetched -> splash-notes`, and the
block is `splash-application -> splash-notes`, i.e. the one number the previous job could only publish
whole. Every value is read off that run's own `[MEASURE-SEGMENT]` and `[MEASURE-MARK]` lines.

**This table is a copy, and it has no case guarding it.** It was transcribed from the five
`cold-<n>.txt` files by hand, and what the suite checks is the raw lines:
`qa/T-56/case-06-cold-five-evidence.test.mjs` reads each capture's own `ms=` values and never this table.
So a wrong digit here would not go red anywhere — if a number in it is ever questioned, open the capture
named in the same row.

| Run | `splash-application` | `app-chunks-fetched` | `splash-notes` | A | B | A + B | the block | difference |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | 997.9 | 1112.1 | 1773.4 | 114.2 | 661.3 | 775.5 | 775.5 | 0.0 |
| 2 | 953.5 | 1067.3 | 1749.2 | 113.8 | 681.9 | 795.7 | 795.7 | 0.0 |
| 3 | 1008.6 | 1130.7 | 1775.0 | 122.1 | 644.3 | 766.4 | 766.4 | 0.0 |
| 4 | 983.4 | 1098.9 | 1745.6 | 115.5 | 646.7 | 762.2 | 762.2 | 0.0 |
| 5 | 942.1 | 1057.2 | 1651.0 | 115.1 | 593.8 | 708.9 | 708.9 | 0.0 |

The two halves add back up to the whole in all five runs, to the tenth of a millisecond the page
writes. Across the five, the fetching part `A` is **113.8-122.1 ms** and the evaluating part `B` is
**593.8-681.9 ms**: in every run the browser fetches the client's code in 14-16 % of the block, and
running it and building the screen take the other 84-86 %. The split stays proportionally the same from
the narrowest run (5: 708.9 ms block) to the widest one (2: 795.7 ms), and no run moves a tenth of the
block from one half into the other in a way that would change the conclusion.

The block sits where the previous job measured it: `boot-segments` reported 705.4-792.3 ms over four
runs, this job 708.9-795.7 ms over five. Both bands are the same stretch of the same boot. Nothing in
this job shortened it, and nothing was done to shorten it.

## The rest of the table did not move

- **Nine `[MEASURE-SEGMENT]` lines in every run**, one per declared segment, and the same two
  absences the previous job recorded: `splash-service-worker` and `splash-interface`, both
  `state=absent reason=not-reached`. The batched-mutation fix of T-55 is in this same bundle and still
  writes one line per segment.
- **Eleven `[MEASURE-PHASE]` lines**: the ten phases plus the summary, `phases=9/10 absent=1`, with
  `upstream-mounted` the one absence (`not-observable`), exactly as before.
- **One `[MEASURE-MARK]` line**, with `ms=` and `src=resource-timing`. No run needed the absent form:
  this engine answers the buffer on every start. The absent form is what a future engine without
  Resource Timing would get (`state=absent reason=no-resource-entries`), and
  `qa/T-56/case-01-chunk-fetch-mark.test.mjs` is what proves it stays a reason and never a `0`.

## What this table still cannot say

- **How much of A is parse and compile rather than download.** The batch's `responseEnd` marks the last
  byte, and the browser publishes no per-module compile moment, so a compile that happened before that
  byte arrived is inside A and one that happened after it is inside B. The split is honest about the
  cut, not about the compiler's share.
- **Warm start.** Returning from the background was not measured when this file was written. Task T-57
  measures it, and its numbers are in `resume-README.md`, the file beside this one: its five warm starts
  and its five cold-start controls are in this same folder, and this table is about the cold starts only.
- **Whether the entry module's batch is the whole cost of "the interface".** B contains the interface
  chunks (the burst at 1173 ms in the spike) and the tree load together, because upstream reports no
  moment between them: `splash-interface`'s status text is never written on this path.
