// T-60 DoD items 4 and 7 (job `split-600`) - the eight server captures, and the two tables that copy them.
//
// What it proves, in one line: in each of `docs/evidence/split-600/server-base-<n>.txt` (serial baseline,
// 3 runs) and `server-<n>.txt` (T-60, 5 runs) the block `splash-application` -> `first-tree-row` really is
// cut into four parts that add back up to it, the closed sets of lines are complete, each capture carries an
// `# ---- http-lines v=1 ----` section whose `/src/` `start` and `request` lines pair one to one, the two
// builds are separated by their C segment (every T-60 C below every baseline C, median down >= 100 ms), and
// the two README tables (`The window, as measured` and `The batch itself`) are a copy of those lines rather
// than a second set of numbers.
//
// Traceability - `docs/tasks/tasks.md` v1, T-60's DoD section:
//   - DoD 4 (the same instrument, the same four parts, the tables are a copy of the lines): the rounding
//     rule R1 of the round's plan is applied to eight captures produced by two builds, and the four parts
//     must add back up to the window in each one. The tables in `server-README.md` are then compared
//     against the recomputed values cell by cell, so a wrong digit in a table reddens this file.
//   - DoD 7 (the evidence lives in the repository and the numbers can be recomputed from it): every number
//     this file asserts is computed here from the committed `*.txt` lines - including the batch span, the
//     per-chunk cost and the `[HTTP] start` gap counts, which used to live only in a job-folder dump.
//
// Where the numbers come from. R1 (shared rule of the round's plan): the window opens at
// `[MEASURE-SEGMENT] name=splash-application`, A closes at `[MEASURE-MARK] name=app-chunks-fetched`, B
// closes at the `end` of the `/api/script/widgets` fetch, C closes where the last `kind=frame-gap` stretch
// begins, D closes at `[MEASURE-PHASE] phase=first-tree-row`. The batch rule is `server-README.md:78-84`:
// group `[HTTP] start` epochs more than 50 ms apart, take the largest group, span = that group's last
// `request` epoch minus its first `start` epoch, per chunk = span / group size, gap = difference between
// consecutive `start` epochs inside the group.
//
// What it does NOT judge, and why - read this before widening it:
//   - **"Peak answers in flight".** An earlier version of the README carried a `peak in flight` column
//     (1 on the baseline, 3-5 on T-60). It was falsified and removed: at this log's 1 ms resolution those
//     `[start, request]` windows are degenerate, so "intervals sharing a common instant" collapses into
//     "how many lines were written in the same millisecond", which rises with any speed-up at all. The
//     reason is written in `server-README.md`, section `What this log cannot show: the overlap itself`.
//     **This file therefore asserts nothing about overlap counts.** What it does assert is the only
//     direct sign of concurrency the log carries: the 0 ms `[HTTP] start` gaps (0 of 153 on the baseline,
//     23-42 of 153 after), which a single promise chain could not produce.
//   - Where the remaining ~1.9 ms per chunk goes (connect, write or close), and whether a larger ceiling
//     would help: neither is decidable from these lines, and the task's own document says so.
//   - Device drift between the two sets. The three baseline cold starts were taken first and the five T-60
//     ones after, not interleaved, so this file can show the two sets separate but not that the change is
//     the only reason. `server-README.md`, section `What this table does not say`, states this.
//   - Response bytes and headers (DoD 3), channel A (DoD 5), and the mean/median summary tables: different
//     cases, a device socket read, or a number this file does not need.
//
// What it cannot prove even when green: the captures are readings from one device on two builds. A capture
// shifted by the same amount everywhere would still pass (the standing gap `qa/gaps.md` G52 is the same
// shape), and a table copied wrong in *both* the README and the capture is not something reading the
// capture can detect.
//
// One measured detail worth naming, because a reader will hit it: `server-README.md` says a `start` line's
// `ts=` field "is the same instant in whole milliseconds, so the two can be cross-checked". Across the 2096
// `start` lines of these eight captures the difference is 0 ms on 2048 of them and -1 ms on 48 (the epoch
// column is a printed rounding of a sub-millisecond value, `ts=` truncates it). This file therefore asserts
// `|ts= - epoch| <= 1 ms`, which is the true form of the claim; no number in any table depends on it, since
// every table value is computed from the epoch column alone.
//
// How it goes red, and how to make it do that without touching the repository: `SPLIT600_EVIDENCE_DIR`
// points the case at another directory laid out like `docs/evidence/split-600` (default: that folder,
// holding the eight captures and `server-README.md`). Copy those nine files into a `mktemp -d` folder, change
// one number there, and this file goes red on the line that changed. The red runs recorded in the job
// folder's `red-T-60-03.md` were made that way: one epoch moved so a 0 ms gap appears on the baseline, and
// the whole `# http-lines` section of one capture deleted.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, '..', '..');

/** The folder holding the eight captures and the `server-README.md` whose tables copy them. */
const EVIDENCE_DIR = process.env.SPLIT600_EVIDENCE_DIR
    ? resolve(process.env.SPLIT600_EVIDENCE_DIR)
    : join(repoRoot, 'docs', 'evidence', 'split-600');

/** The document whose two tables copy the captures. Read for comparison, never as the source of a number. */
const README = join(EVIDENCE_DIR, 'server-README.md');

/** The marker that separates T-58/T-59's page whitelist from this task's host lines. */
const HTTP_MARKER = '# ---- http-lines v=1 ----';

/** The eight cold starts. The naming is the task's: `server-base-*` is the serial baseline build. */
const CAPTURES = [
    { run: 'base 1', file: 'server-base-1.txt', build: 'serial' },
    { run: 'base 2', file: 'server-base-2.txt', build: 'serial' },
    { run: 'base 3', file: 'server-base-3.txt', build: 'serial' },
    { run: '1', file: 'server-1.txt', build: 'T-60' },
    { run: '2', file: 'server-2.txt', build: 'T-60' },
    { run: '3', file: 'server-3.txt', build: 'T-60' },
    { run: '4', file: 'server-4.txt', build: 'T-60' },
    { run: '5', file: 'server-5.txt', build: 'T-60' },
];

/** How far the four parts may be from the window: the page writes each `ms=` to the tenth. */
const FOUR_PART_TOL = 0.2;

/**
 * How far the sum of the frame-gap stretches may be from the window.
 *
 * Plan R1 fixes 1.0: each line's duration is written to 0.1 ms, so 30-50 lines can lose 1.5-2.5 ms to
 * rounding in the worst case, and the largest deviation any capture in this job shows is 0.6 ms. Tight
 * enough to catch a moved stretch, loose enough not to redden on a few more lines.
 */
const FRAME_SUM_TOL = 1.0;

/** How far a number read out of a README table may be from the recomputed one. */
const TABLE_TOL = 0.1;

/** The batch size `server-README.md:112-116` says the largest 50 ms group is in every run. */
const BATCH_SIZE = 154;

/**
 * How far apart two arrivals must be to be in different groups.
 *
 * The number is the document's, not this file's (`server-README.md:111-116`): the `/src/` requests arrive
 * in clumps with a long gap between them, and grouping departures of 50 ms or more separates them cleanly.
 */
const GROUP_GAP_MS = 50;

/** One capture, read once. */
const analysed = new Map();

/** `name=value` out of a log line, where `value` runs to the next space. */
function field(line, name) {
    const m = line.match(new RegExp(`(?:^| )${name}=([^ ]+)`));
    return m ? m[1] : null;
}

function numberField(line, name) {
    const value = field(line, name);
    return value === null ? null : Number(value);
}

/** Median of a non-empty array of numbers, the usual way: sort, take the middle (or the mean of two). */
function median(values) {
    assert.ok(values.length > 0, 'median of an empty list');
    const sorted = [...values].sort((left, right) => left - right);
    const middle = Math.floor(sorted.length / 2);
    return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

/**
 * Every number this case asserts, recomputed from one capture's own lines.
 *
 * Nothing here is a constant: the window and its four parts come from `[MEASURE-*]` lines, the batch from
 * the `[HTTP]` lines, and the shape counts from counting lines.
 */
function analyse(capture) {
    if (analysed.has(capture.file)) return analysed.get(capture.file);
    const path = join(EVIDENCE_DIR, capture.file);
    assert.ok(existsSync(path), `${capture.file} is missing from ${EVIDENCE_DIR}`);
    const lines = readFileSync(path, 'utf8').split(/\r?\n/);

    const segments = [];
    const marks = [];
    const phases = [];
    const longs = [];
    const fetches = [];
    let httpMarkerAt = -1;
    for (let i = 0; i < lines.length; i++) {
        const line = lines[i];
        if (line === HTTP_MARKER) { httpMarkerAt = i; continue; }
        if (line.startsWith('[MEASURE-SEGMENT]')) segments.push(line);
        else if (line.startsWith('[MEASURE-MARK]')) marks.push(line);
        else if (line.startsWith('[MEASURE-PHASE]')) phases.push(line);
        else if (line.startsWith('[MEASURE-LONG]')) longs.push(line);
        else if (line.startsWith('[MEASURE-FETCH]')) fetches.push(line);
    }

    const windowStart = segments
        .filter((line) => field(line, 'name') === 'splash-application')
        .map((line) => numberField(line, 'ms'));
    assert.equal(windowStart.length, 1, `${capture.file}: expected exactly one name=splash-application segment`);
    const mark = marks.filter((line) => field(line, 'name') === 'app-chunks-fetched');
    assert.equal(mark.length, 1, `${capture.file}: expected exactly one name=app-chunks-fetched mark`);
    const widgets = fetches.filter((line) => (field(line, 'url') || '').startsWith('/api/script/widgets'));
    assert.equal(widgets.length, 1, `${capture.file}: expected exactly one /api/script/widgets fetch`);
    const firstTreeRow = phases
        .filter((line) => field(line, 'phase') === 'first-tree-row')
        .map((line) => numberField(line, 'ms'));
    assert.equal(firstTreeRow.length, 1, `${capture.file}: expected exactly one phase=first-tree-row`);

    const frameGaps = longs
        .filter((line) => field(line, 'kind') === 'frame-gap')
        .map((line) => ({ start: numberField(line, 'start'), duration: numberField(line, 'duration') }));
    assert.ok(frameGaps.length > 0, `${capture.file}: no kind=frame-gap stretches, so C cannot close`);
    const lastStretch = frameGaps.reduce((best, stretch) => (stretch.start > best.start ? stretch : best));

    const start = windowStart[0];
    const endOfA = numberField(mark[0], 'ms');
    const endOfB = numberField(widgets[0], 'end');
    const endOfC = lastStretch.start;
    const endOfD = firstTreeRow[0];

    const parts = {
        A: endOfA - start,
        B: endOfB - endOfA,
        C: endOfC - endOfB,
        D: endOfD - endOfC,
    };

    // The host's own two lines, inside the `# http-lines` section only - the page lines above the marker
    // carry no `[HTTP]` line, so a section-less capture yields zero rows rather than a false reading.
    const httpRows = [];
    if (httpMarkerAt >= 0) {
        for (let i = httpMarkerAt + 1; i < lines.length; i++) {
            const m = lines[i].match(/^(\d+\.\d+)\s+\[HTTP\] (start|request)\s+(.*)$/);
            if (!m) continue;
            httpRows.push({ at: i, epoch: Number(m[1]), kind: m[2], rest: m[3] });
        }
    }
    const httpStarts = httpRows.filter((row) => row.kind === 'start');
    const httpRequests = httpRows.filter((row) => row.kind === 'request');

    const batch = findBatch(capture, httpStarts, httpRows);

    const result = {
        capture,
        lines,
        segments,
        marks,
        phases,
        longs,
        fetches,
        httpMarkerAt,
        httpRows,
        httpStarts,
        httpRequests,
        start,
        endOfA,
        endOfB,
        endOfC,
        endOfD,
        parts,
        window: endOfD - start,
        frameGaps,
        frameSum: frameGaps.reduce((sum, stretch) => sum + stretch.duration, 0),
        batch,
    };
    analysed.set(capture.file, result);
    return result;
}

/**
 * The layout batch: the largest group of `[HTTP] start` epochs whose consecutive arrivals are closer
 * together than `GROUP_GAP_MS`, plus its span, per-chunk cost and gap counts.
 *
 * The span ends at the `request` line that follows the group's last `start` in file order - the document's
 * definition ("the last `request` epoch of that group"), and the one write whose beginning the log records.
 *
 * This function asserts nothing. Its facts are checked by the test that uses them, so a capture with no
 * `# http-lines` section reddens the one assertion about that section instead of failing every test in the
 * file through a thrown error inside the shared parser. `null` means "no host lines at all".
 */
function findBatch(capture, httpStarts, httpRows) {
    if (httpStarts.length === 0) return null;
    const groups = [[httpStarts[0]]];
    for (let i = 1; i < httpStarts.length; i++) {
        const previous = httpStarts[i - 1].epoch;
        const current = httpStarts[i].epoch;
        const gapMs = (current - previous) * 1000;
        if (gapMs < GROUP_GAP_MS) groups[groups.length - 1].push(httpStarts[i]);
        else groups.push([httpStarts[i]]);
    }
    let largest = groups[0];
    for (const group of groups) if (group.length > largest.length) largest = group;
    const ties = groups.filter((group) => group.length === largest.length).length;

    const firstStart = largest[0];
    const lastStart = largest[largest.length - 1];
    const closing = httpRows.find((row) => row.kind === 'request' && row.at > lastStart.at);
    const span = closing
        ? Math.round((closing.epoch - firstStart.epoch) * 1000 * 10) / 10
        : null;
    const gaps = [];
    for (let i = 1; i < largest.length; i++) {
        gaps.push(Math.round((largest[i].epoch - largest[i - 1].epoch) * 1000));
    }
    return {
        size: largest.length,
        ties,
        groupSizes: groups.map((group) => group.length),
        span,
        perChunk: span === null ? null : span / largest.length,
        gaps,
        medianGap: gaps.length ? median(gaps) : null,
        zeroGaps: gaps.filter((gap) => gap === 0).length,
    };
}

/**
 * One markdown table, as rows of trimmed cells.
 *
 * `headerNeedle` finds the header line: these documents hold several tables, and the header text is the
 * only stable handle on the one wanted.
 */
function table(markdown, headerNeedle) {
    const lines = markdown.split(/\r?\n/);
    const at = lines.findIndex((line) => line.startsWith('|') && line.includes(headerNeedle));
    if (at < 0) return null;
    const cells = (line) => line.split('|').slice(1, -1).map((cell) => cell.replace(/[*`]/g, '').trim());
    const rows = [];
    for (let i = at + 2; i < lines.length && lines[i].startsWith('|'); i++) rows.push(cells(lines[i]));
    return { header: cells(lines[at]), rows };
}

/**
 * A number out of a table cell.
 *
 * The cells are written for a reader, not for a parser: `458.0 ms`, `2 / 153`, `**592.0**`. `Number()`
 * returns NaN for the first, so the leading number is taken and the unit is dropped - and a cell that
 * starts with anything else is NaN, which every caller asserts against and names.
 */
function printedNumber(cell) {
    const m = String(cell).trim().match(/^-?\d+(?:\.\d+)?/);
    return m ? Number(m[0]) : NaN;
}

function readmeMarkdown() {
    assert.ok(existsSync(README), `server-README.md is missing from ${EVIDENCE_DIR}`);
    return readFileSync(README, 'utf8');
}

test('T-60 DoD 4 - each capture carries the closed sets: 9 segments, 1 mark, 11 phase rows, 0 long tasks', () => {
    const absentSegments = ['splash-service-worker', 'splash-interface'];
    for (const capture of CAPTURES) {
        const a = analyse(capture);
        const label = capture.file;

        assert.equal(a.segments.length, 9, `${label}: [MEASURE-SEGMENT] rows, expected 9`);
        const absent = a.segments.filter((line) => field(line, 'state') === 'absent');
        assert.deepEqual(
            absent.map((line) => field(line, 'name')).sort(),
            [...absentSegments].sort(),
            `${label}: the segments reported absent changed - the closed set of nine is what T-58 pinned`,
        );
        const measured = a.segments
            .filter((line) => field(line, 'state') !== 'absent')
            .map((line) => field(line, 'name'));
        assert.equal(measured.length, 7, `${label}: 7 segments should carry ms=, got ${measured.length}`);
        assert.deepEqual(
            measured.slice().sort(),
            ['splash-application', 'splash-becca', 'splash-core', 'splash-database',
                'splash-notes', 'splash-sqlite', 'splash-worker-modules'],
            `${label}: the measured segment names changed`,
        );

        assert.equal(a.marks.length, 1, `${label}: [MEASURE-MARK] rows, expected exactly 1`);
        assert.ok(field(a.marks[0], 'ms') !== null, `${label}: the app-chunks-fetched mark carries no ms=`);
        assert.equal(
            field(a.marks[0], 'src'),
            'resource-timing',
            `${label}: the mark's src= is not resource-timing, so it is not the resource-timing reading`,
        );

        const named = a.phases.filter((line) => field(line, 'phase') !== null);
        const summary = a.phases.filter((line) => line.includes(' summary '));
        assert.equal(a.phases.length, 11, `${label}: [MEASURE-PHASE] rows, expected 11 (10 named + summary)`);
        assert.equal(named.length, 10, `${label}: named phase rows, expected 10`);
        assert.equal(summary.length, 1, `${label}: summary phase rows, expected 1`);
        const absentPhases = named.filter((line) => field(line, 'state') === 'absent');
        assert.deepEqual(
            absentPhases.map((line) => field(line, 'phase')),
            ['upstream-mounted'],
            `${label}: upstream-mounted should be the only absent phase`,
        );
        assert.ok(
            /phases=9\/10 absent=1/.test(summary[0]),
            `${label}: the phase summary is not "phases=9/10 absent=1" (got: ${summary[0]})`,
        );

        const longTasks = a.longs.filter((line) => field(line, 'kind') === 'longtask');
        assert.equal(longTasks.length, 0, `${label}: kind=longtask rows, expected 0 in every capture`);
    }
});

test('T-60 DoD 4 - A + B + C + D adds back up to the window in all eight captures', () => {
    for (const capture of CAPTURES) {
        const a = analyse(capture);
        const label = capture.file;
        const sum = a.parts.A + a.parts.B + a.parts.C + a.parts.D;

        assert.ok(a.endOfA >= a.start, `${label}: the chunks-fetched mark precedes the window's start`);
        assert.ok(a.endOfB >= a.endOfA, `${label}: /api/script/widgets ends before the mark`);
        assert.ok(a.endOfC >= a.endOfB, `${label}: C closes before /api/script/widgets ends`);
        assert.ok(a.endOfD >= a.endOfC, `${label}: the first tree row precedes the last stretching frame`);
        for (const [name, value] of Object.entries(a.parts)) {
            assert.ok(value > 0, `${label}: part ${name} is ${value} ms, which is not a positive length`);
        }
        assert.ok(
            Math.abs(sum - a.window) <= FOUR_PART_TOL,
            `${label}: A+B+C+D = ${sum.toFixed(1)} ms but the window is `
            + `${a.window.toFixed(1)} ms (${a.start} -> ${a.endOfD}); difference `
            + `${(sum - a.window).toFixed(1)} ms is over ${FOUR_PART_TOL}`,
        );
        assert.ok(
            Math.abs(a.frameSum - a.window) <= FRAME_SUM_TOL,
            `${label}: the ${a.frameGaps.length} frame-gap stretches sum to ${a.frameSum.toFixed(1)} ms but `
            + `the window is ${a.window.toFixed(1)} ms (difference ${(a.frameSum - a.window).toFixed(1)} ms, `
            + `over ${FRAME_SUM_TOL}) - they are a partition of the window, not a sample`,
        );
    }
});

test('T-60 DoD 7 - the README window table is a copy of the eight captures, cell by cell', () => {
    const found = table(readmeMarkdown(), 'splash-application');
    assert.ok(found, 'server-README.md no longer has a table whose header names splash-application');
    assert.equal(found.rows.length, 8, `the README window table has ${found.rows.length} rows, expected 8`);

    const byRun = new Map(CAPTURES.map((capture) => [capture.run, capture]));
    const columns = [
        ['splash-application', (a) => a.start],
        ['app-chunks-fetched', (a) => a.endOfA],
        ['/api/script/widgets end', (a) => a.endOfB],
        ['C ends', (a) => a.endOfC],
        ['first-tree-row', (a) => a.endOfD],
        ['window', (a) => a.window],
        ['A', (a) => a.parts.A],
        ['B', (a) => a.parts.B],
        ['C', (a) => a.parts.C],
        ['D', (a) => a.parts.D],
    ];

    for (const row of found.rows) {
        const capture = byRun.get(row[0]);
        assert.ok(
            capture,
            `the README window table names a run "${row[0]}" that is not one of the eight captures `
            + `(${[...byRun.keys()].join(', ')})`,
        );
        assert.equal(
            row[1],
            capture.build,
            `the README window table says run "${row[0]}" is the "${row[1]}" build; ${capture.file} is ${capture.build}`,
        );
        const a = analyse(capture);
        for (let i = 0; i < columns.length; i++) {
            const [name, read] = columns[i];
            const printed = printedNumber(row[2 + i]);
            const recomputed = read(a);
            assert.ok(
                Number.isFinite(printed),
                `the README window table's ${name} cell for run "${row[0]}" is not a number: "${row[2 + i]}"`,
            );
            assert.ok(
                Math.abs(printed - recomputed) <= TABLE_TOL,
                `the README window table, ${capture.file} (run "${row[0]}"), column ${name}: the table says `
                + `${row[2 + i]}, the capture's lines say ${recomputed.toFixed(1)}`,
            );
        }
    }
});

test('T-60 DoD 4 - the two builds separate: every T-60 C is below every baseline C, median down >= 100 ms', () => {
    const baseline = CAPTURES.filter((capture) => capture.build === 'serial').map(analyse);
    const changed = CAPTURES.filter((capture) => capture.build === 'T-60').map(analyse);
    assert.equal(baseline.length, 3, 'the baseline set should be three cold starts');
    assert.equal(changed.length, 5, 'the T-60 set should be five cold starts');

    const valueOf = (a) => a.parts.C;
    const windowOf = (a) => a.window;

    const worstChanged = changed.reduce((worst, a) => (valueOf(a) > valueOf(worst) ? a : worst));
    const bestBaseline = baseline.reduce((best, a) => (valueOf(a) < valueOf(best) ? a : best));
    assert.ok(
        valueOf(worstChanged) < valueOf(bestBaseline),
        `the two C ranges overlap: the slowest T-60 run (${worstChanged.capture.file}, C = `
        + `${valueOf(worstChanged).toFixed(1)} ms) is not below the fastest baseline run `
        + `(${bestBaseline.capture.file}, C = ${valueOf(bestBaseline).toFixed(1)} ms)`,
    );

    const medianBefore = median(baseline.map(valueOf));
    const medianAfter = median(changed.map(valueOf));
    assert.ok(
        medianAfter < medianBefore,
        `the median C did not fall: baseline ${medianBefore.toFixed(1)} ms, T-60 ${medianAfter.toFixed(1)} ms`,
    );
    assert.ok(
        Math.abs(medianBefore - medianAfter) >= 100,
        `the median C fell by only ${(medianBefore - medianAfter).toFixed(1)} ms `
        + `(${medianBefore.toFixed(1)} -> ${medianAfter.toFixed(1)}), under the 100 ms this task claims`,
    );

    // The window has to separate too, or the C gain did not reach what the user waits for. The document
    // claims it does (`server-README.md:118-135`), so it is asserted rather than assumed.
    const worstChangedWindow = changed.reduce((worst, a) => (windowOf(a) > windowOf(worst) ? a : worst));
    const bestBaselineWindow = baseline.reduce((best, a) => (windowOf(a) < windowOf(best) ? a : best));
    assert.ok(
        windowOf(worstChangedWindow) < windowOf(bestBaselineWindow),
        `the two window ranges overlap: the longest T-60 window (${worstChangedWindow.capture.file}, `
        + `${windowOf(worstChangedWindow).toFixed(1)} ms) is not below the shortest baseline window `
        + `(${bestBaselineWindow.capture.file}, ${windowOf(bestBaselineWindow).toFixed(1)} ms)`,
    );
});

test('T-60 DoD 7 - each capture carries the # http-lines section, one request line per start line', () => {
    for (const capture of CAPTURES) {
        const a = analyse(capture);
        const label = capture.file;

        assert.ok(
            a.httpMarkerAt >= 0,
            `${label}: no "${HTTP_MARKER}" line, so the host's own lines are not in the repository and the `
            + 'batch numbers of the README cannot be recomputed from this file',
        );
        const pageLines = a.lines.slice(0, a.httpMarkerAt).filter((line) => line.startsWith('[MEASURE-'));
        assert.ok(pageLines.length > 0, `${label}: the page whitelist above the marker is empty`);
        assert.equal(
            a.lines.filter((line) => line === HTTP_MARKER).length,
            1,
            `${label}: the http-lines marker appears more than once`,
        );

        const starts = a.httpStarts.filter((row) => (field(row.rest, 'url') || '').startsWith('/src/'));
        const requests = a.httpRequests.filter((row) => (field(row.rest, 'path') || '').startsWith('/src/'));
        assert.ok(
            starts.length >= BATCH_SIZE,
            `${label}: only ${starts.length} /src/ [HTTP] start lines, fewer than the ${BATCH_SIZE}-request batch`,
        );
        assert.equal(
            requests.length,
            starts.length,
            `${label}: ${starts.length} /src/ [HTTP] start lines but ${requests.length} [HTTP] request lines - `
            + 'a request was logged without its start, or the capture was cut short',
        );

        // The two lines come from one synchronous stretch of one `respond()`, so the file order is
        // start, request, start, request. That is exactly why this log cannot show overlap, and it is
        // also the property that lets a reader pair the two lines by position.
        assert.equal(a.httpRows[0].kind, 'start', `${label}: the http-lines section does not open with a start`);
        assert.equal(
            a.httpRows[a.httpRows.length - 1].kind,
            'request',
            `${label}: the http-lines section does not close with a request`,
        );
        const repeated = a.httpRows.filter((row, i) => i > 0 && row.kind === a.httpRows[i - 1].kind);
        assert.equal(
            repeated.length,
            0,
            `${label}: ${repeated.length} place(s) where two ${repeated.length ? repeated[0].kind : ''} lines `
            + 'follow each other - a start must be followed by exactly one request',
        );

        // `ts=` is the same instant as the epoch in whole milliseconds. Measured across the eight captures
        // it is equal on 2048 of 2096 lines and 1 ms lower on the other 48 (the epoch column rounds a
        // sub-millisecond value, ts= truncates it), so the tolerance is one millisecond, not zero.
        for (const row of a.httpStarts) {
            const ts = Number(field(row.rest, 'ts'));
            const epochMs = Math.round(row.epoch * 1000);
            assert.ok(Number.isFinite(ts), `${label}: a [HTTP] start line near line ${row.at + 1} has no ts=`);
            assert.ok(
                Math.abs(ts - epochMs) <= 1,
                `${label}: a [HTTP] start line near line ${row.at + 1} says ts=${ts} but its epoch is `
                + `${row.epoch} (${epochMs} ms), which is more than the printed rounding apart`,
            );
        }
    }
});

test('T-60 DoD 4 - the README batch table is a copy of the eight captures: span, per chunk, median, 0 ms gaps', () => {
    const found = table(readmeMarkdown(), 'batch requests');
    assert.ok(found, 'server-README.md no longer has the "The batch itself" table');
    assert.equal(found.rows.length, 8, `the README batch table has ${found.rows.length} rows, expected 8`);

    const byRun = new Map(CAPTURES.map((capture) => [capture.run, capture]));

    for (const row of found.rows) {
        const capture = byRun.get(row[0]);
        assert.ok(
            capture,
            `the README batch table names a run "${row[0]}" that is not one of the eight captures`,
        );
        assert.equal(
            row[1],
            capture.build,
            `the README batch table says run "${row[0]}" is the "${row[1]}" build; ${capture.file} is ${capture.build}`,
        );
        const a = analyse(capture);
        const batch = a.batch;

        assert.ok(
            batch,
            `${capture.file}: the # http-lines section holds no [HTTP] start line, so the batch the README `
            + 'quotes cannot be found in this capture',
        );
        assert.equal(
            batch.ties,
            1,
            `${capture.file}: ${batch.ties} groups of ${batch.size} requests share the largest size, so "the" `
            + `batch is ambiguous (group sizes: ${batch.groupSizes.join(', ')})`,
        );
        assert.equal(
            batch.size,
            BATCH_SIZE,
            `${capture.file}: the largest 50 ms group holds ${batch.size} requests, not ${BATCH_SIZE} `
            + `(group sizes: ${batch.groupSizes.join(', ')})`,
        );
        assert.ok(
            batch.span !== null,
            `${capture.file}: no [HTTP] request line follows the batch's last [HTTP] start, so the span has `
            + 'no end',
        );

        assert.equal(
            printedNumber(row[2]),
            batch.size,
            `the README batch table, ${capture.file}: batch requests = ${row[2]}, the lines say ${batch.size}`,
        );

        const span = printedNumber(row[3]);
        assert.ok(Number.isFinite(span), `the batch span cell for ${capture.file} is not a number: "${row[3]}"`);
        assert.ok(
            Math.abs(span - batch.span) <= TABLE_TOL,
            `the README batch table, ${capture.file}, batch span: the table says ${row[3]}, the capture's `
            + `lines say ${batch.span.toFixed(1)} ms`,
        );

        const perChunk = printedNumber(row[4]);
        assert.ok(Number.isFinite(perChunk), `the per-chunk cell for ${capture.file} is not a number: "${row[4]}"`);
        assert.ok(
            Math.abs(perChunk - batch.perChunk) <= 0.01,
            `the README batch table, ${capture.file}, per chunk: the table says ${row[4]}, the capture's `
            + `lines say ${batch.perChunk.toFixed(2)} ms (${batch.span.toFixed(1)} / ${batch.size})`,
        );

        const medianGap = printedNumber(row[5]);
        assert.ok(
            Number.isFinite(medianGap),
            `the median gap cell for ${capture.file} is not a number: "${row[5]}"`,
        );
        assert.equal(
            medianGap,
            batch.medianGap,
            `the README batch table, ${capture.file}, [HTTP] start gap median: the table says ${row[5]}, `
            + `the capture's lines say ${batch.medianGap} ms`,
        );

        const zeroCell = row[6].split('/').map((cell) => printedNumber(cell));
        assert.equal(
            zeroCell.length,
            2,
            `the 0 ms gap cell for ${capture.file} is not "<count> / <gaps>": "${row[6]}"`,
        );
        assert.equal(
            batch.gaps.length,
            BATCH_SIZE - 1,
            `${capture.file}: ${batch.size} requests should leave ${BATCH_SIZE - 1} gaps, got ${batch.gaps.length}`,
        );
        assert.equal(
            zeroCell[0],
            batch.zeroGaps,
            `the README batch table, ${capture.file}, 0 ms gaps: the table says ${zeroCell[0]}, the capture's `
            + `lines say ${batch.zeroGaps}`,
        );
        assert.equal(
            zeroCell[1],
            batch.gaps.length,
            `the README batch table, ${capture.file}, 0 ms gaps denominator: the table says ${zeroCell[1]}, `
            + `the batch has ${batch.gaps.length} gaps`,
        );

        // The reason this column exists at all (`server-README.md:182-186`): a single promise chain cannot
        // enter `respond()` twice inside one millisecond, so 0 of 153 on the baseline and a non-zero count
        // after is the one direct sign of concurrency the log carries. It is not a claim about peak overlap.
        if (capture.build === 'serial') {
            assert.equal(
                batch.zeroGaps,
                0,
                `${capture.file} is a serial-baseline run, so no two of its ${batch.gaps.length} [HTTP] start `
                + `lines can share a millisecond, yet ${batch.zeroGaps} do`,
            );
        } else {
            assert.ok(
                batch.zeroGaps > 0,
                `${capture.file} is a T-60 run but none of its ${batch.gaps.length} [HTTP] start gaps is 0 ms, `
                + 'so the capture carries no direct sign of two answers beginning together',
            );
        }
    }
});
