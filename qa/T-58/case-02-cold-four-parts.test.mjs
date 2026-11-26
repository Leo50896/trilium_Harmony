// T-58 DoD items 2, 3 and 6 (job `split-600`) — the five cold captures, read line by line.
//
// What it proves, in one line: in every `docs/evidence/split-600/cold-<n>.txt` the block
// `splash-application` -> `first-tree-row` really is cut into four parts that add back up to it, the
// `kind=frame-gap` stretches add back up to it too (they are a partition, not a sample), the long-task
// road reported nothing while the frame road was demonstrably running, and the two tables in
// `docs/evidence/split-600/README.md` are a copy of those lines rather than a second set of numbers.
//
// Traceability — `docs/tasks/tasks.md` v1, T-58's DoD section:
//   - DoD 2 (`longtask` available): "各行时长之和 <= 那一块 (差要写出来)". Here the sum of the long-task
//     road is 0 and the difference is the whole window; this case asserts the 0 rather than trusting the
//     `README.md` table's 0.
//   - DoD 3 (`longtask` not usable): one line per stretch with no frame in it, a bounded chain, "整块无帧"
//     or "断成几段", and the explicit statement that this is an upper bound. This case asserts that the
//     stretches are a partition of the window (sum = window, chain contiguous, first stretch opening at
//     the window and the last one closing on the first tree row), which is the arithmetic behind "the
//     block is accounted for in 16.7 ms steps".
//   - DoD 6 (evidence in the repository): the five captures are present and their own lines are enough to
//     recompute every number the tables claim — nothing here is copied from a table.
// Not covered by this case (each is a different case or a different kind of check): DoD 1 (the spike, a
// device run), DoD 4 (`state=absent` never happened in these five runs, so the branch that writes it is
// not exercised here), DoD 5 (no DOM write / no timer / observer removed — `qa/T-58/case-01` drives that
// against a fake page), DoD 7 and 8 (process records and one sentence to the PM).
//
// Where the numbers come from. Every expected value is recomputed from the `cold-<n>.txt` lines in the
// same run: the tables are then compared against those recomputed numbers, never read as the source. The
// boundaries follow `README.md:127-132` and the shared rule R1 of the round's plan — A closes at the
// `app-chunks-fetched` mark, B closes at the `end` of the last request the startup makes inside the
// window (`/api/script/widgets`), C closes where the last stretch with no frame in it begins, D closes at
// `first-tree-row`.
//
// What it cannot prove: the captures are readings from one device on one build, so this case can only
// show that the tables agree with the files and that the files agree with themselves. A capture that was
// translated by the same amount everywhere would pass (the standing gap `qa/gaps.md` G52 is the same
// shape). Whether the 16.7 ms frame resolution is fine enough to tell "many small tasks" from "one wait"
// is not decided by arithmetic at all — the task's own wording says it is an upper bound.
//
// How it goes red, and how to make it do that without touching the repository: `SPLIT600_EVIDENCE_DIR`
// points the case at another directory holding `cold-1..5.txt` and `README.md` (default:
// `docs/evidence/split-600`). Copy those six files into a throwaway folder, change one number there, and
// this file goes red on the line it changed. The two red runs recorded in the job folder's
// `red-T-58-02.md` were made that way.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, '..', '..');

/** The folder holding the five captures and the `README.md` whose tables copy them. */
const EVIDENCE_DIR = process.env.SPLIT600_EVIDENCE_DIR
    ? resolve(process.env.SPLIT600_EVIDENCE_DIR)
    : join(repoRoot, 'docs', 'evidence', 'split-600');

/** The file whose two tables copy the captures. Read for comparison, never as the source of a number. */
const README = join(EVIDENCE_DIR, 'README.md');

/** The five cold starts of this task. The file naming is the task's, not this case's. */
const RUNS = [1, 2, 3, 4, 5];

/** How far the four parts may be from the window: the page writes each `ms=` to the tenth. */
const FOUR_PART_TOL = 0.2;

/**
 * How far the sum of the frame-gap stretches may be from the window.
 *
 * Not a free number: each line's duration is written to 0.1 ms, so 30-50 lines can lose 1.5-2.5 ms to
 * rounding in the worst case; the largest deviation any of the thirteen captures in this job shows is
 * 0.2 ms, so 1.0 is looser than rounding needs and still catches a dropped line, whose own duration is at
 * least 1.4 ms.
 */
const GAP_SUM_TOL = 1.0;

/** A table cell against a recomputed value: the table writes to the tenth, the parts to the tenth. */
const TABLE_PART_TOL = 0.15;

/** A table cell holding a sum of stretches: rounding of up to fifty lines lands inside this. */
const TABLE_GAP_TOL = 0.05;

/**
 * How far apart two ends of the same block may be.
 *
 * The frame chain and the phase table are two clocks inside one page, and they disagree by 0.1-0.2 ms in
 * every capture here: in run 1 the chain's last stretch ends 0.1 ms AFTER `first-tree-row`. The README
 * calls that "ends exactly at the first tree row", and this is the tolerance that word is worth.
 */
const EDGE_TOL = 0.2;

/** Two consecutive stretches must meet: `start + duration` of one is the `start` of the next. */
const CHAIN_TOL = 0.2;

/** The frame road's line count per capture, as the README's own table states it. */
const GAP_COUNT_MIN = 38;
const GAP_COUNT_MAX = 41;

/** The four markers this case reads. Everything else in a capture is outside this case's subject. */
const LONG = '[MEASURE-LONG]';
const PHASE = '[MEASURE-PHASE]';
const SEGMENT = '[MEASURE-SEGMENT]';
const MARK = '[MEASURE-MARK]';
const FETCH = '[MEASURE-FETCH]';

/** The request whose answer splits C from D (the last one the startup makes inside the window). */
const WIDGETS_URL = '/api/script/widgets';

/** The `k=v` fields of one log line, in order of appearance. */
function fieldsOf(line) {
    const out = {};
    for (const match of line.matchAll(/\b([a-z][a-z0-9-]*)=([^\s]+)/g)) out[match[1]] = match[2];
    return out;
}

/** One numeric field of a line, or a failure that names the line rather than a `NaN`. */
function numbered(line, key, where) {
    const raw = fieldsOf(line)[key];
    assert.notEqual(raw, undefined, `${where}: the line carries no ${key}= — ${line}`);
    const value = Number(raw);
    assert.ok(Number.isFinite(value), `${where}: ${key}=${raw} is not a number — ${line}`);
    return value;
}

/** The one line of a marker carrying the given fields. Zero or two is a failure, not a guess. */
function oneLine(lines, marker, wanted, where) {
    const hits = lines.filter((line) => {
        if (!line.startsWith(marker)) return false;
        const seen = fieldsOf(line);
        return Object.entries(wanted).every(([key, value]) => seen[key] === value);
    });
    assert.equal(hits.length, 1,
        `${where}: expected exactly one ${marker} line with ${JSON.stringify(wanted)}, found ${hits.length}` +
        (hits.length ? ' — ' + hits.join(' | ') : ''));
    return hits[0];
}

/** The lines of one capture, or a failure that names the missing file. */
function readCapture(run) {
    const file = join(EVIDENCE_DIR, `cold-${run}.txt`);
    assert.equal(existsSync(file), true,
        `cold-${run}.txt is missing: ${file}. Without the five captures there is nothing to recompute, ` +
        'and a case that skips a missing file is the case that never goes red (qa/gaps.md G25)');
    const lines = readFileSync(file, 'utf8').split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
    assert.ok(lines.length >= 60, `cold-${run}.txt holds only ${lines.length} lines — that is not a capture`);
    return { file, lines };
}

/**
 * Everything this case asserts, recomputed from one capture's own lines.
 *
 * No constant from the README's tables takes part: the parts are differences of lines, and the window is
 * the two ends of the block.
 */
function measure(run) {
    const { lines } = readCapture(run);
    const where = `cold-${run}.txt`;

    const windowOpen = numbered(oneLine(lines, SEGMENT, { name: 'splash-application' }, where), 'ms', where);
    const chunksFetched = numbered(oneLine(lines, MARK, { name: 'app-chunks-fetched' }, where), 'ms', where);
    const widgetsAnswered = numbered(oneLine(lines, FETCH, { url: WIDGETS_URL }, where), 'end', where);
    const firstRow = numbered(oneLine(lines, PHASE, { phase: 'first-tree-row' }, where), 'ms', where);

    const longLines = lines.filter((line) => line.startsWith(LONG));
    const gapLines = longLines.filter((line) => fieldsOf(line).kind === 'frame-gap');
    assert.ok(gapLines.length > 0,
        `${where}: no ${LONG} kind=frame-gap line at all — the frame road wrote nothing, so the block ` +
        'cannot be cut into stretches and this capture is not an answer to DoD 3');

    const stretches = gapLines.map((line) => ({
        line,
        start: numbered(line, 'start', where),
        duration: numbered(line, 'duration', where),
    })).sort((a, b) => a.start - b.start);

    for (const stretch of stretches) {
        assert.ok(stretch.duration > 0,
            `${where}: a frame-gap stretch of ${stretch.duration} ms is not a stretch — ${stretch.line}`);
    }

    const last = stretches[stretches.length - 1];
    const window = firstRow - windowOpen;
    const fetch = chunksFetched - windowOpen;
    const evaluate = widgetsAnswered - chunksFetched;
    const wait = last.start - widgetsAnswered;
    const layout = firstRow - last.start;

    return {
        run,
        where,
        lines,
        longLines,
        stretches,
        last,
        window,
        windowOpen,
        chunksFetched,
        widgetsAnswered,
        firstRow,
        parts: { fetch, evaluate, wait, layout },
        partSum: fetch + evaluate + wait + layout,
        gapCount: stretches.length,
        gapSum: stretches.reduce((sum, stretch) => sum + stretch.duration, 0),
        longTaskLines: longLines.filter((line) => fieldsOf(line).kind === 'longtask'),
        absentLines: longLines.filter((line) => fieldsOf(line).state === 'absent'),
    };
}

/** The data rows of the first table in `README.md` whose header row matches `headerPattern`. */
function readmeTable(headerPattern, what) {
    assert.equal(existsSync(README), true,
        `README.md is missing: ${README}. The tables this case checks live there`);
    const lines = readFileSync(README, 'utf8').split(/\r?\n/);
    const header = lines.findIndex((line) => headerPattern.test(line));
    assert.notEqual(header, -1, `README.md has no ${what} table — its header row was not found`);
    const rows = [];
    for (let i = header + 2; i < lines.length; i += 1) {
        const line = lines[i].trim();
        if (!line.startsWith('|')) break;
        rows.push(line.split('|').slice(1, -1).map((cell) => cell.trim()));
    }
    assert.equal(rows.length, RUNS.length,
        `${what}: expected one row per cold start (${RUNS.length}), found ${rows.length} in README.md`);
    return rows;
}

/** A numeric table cell, or a failure that names the cell. */
function cellNumber(cell, row, column, what) {
    const value = Number(cell);
    assert.ok(Number.isFinite(value), `${what}: run ${row}'s ${column} cell is "${cell}", not a number`);
    return value;
}

/** The row of a table that belongs to one run, keyed by its first cell. */
function rowFor(rows, run, what) {
    const hits = rows.filter((cells) => Number(cells[0]) === run);
    assert.equal(hits.length, 1, `${what}: expected exactly one row for run ${run}, found ${hits.length}`);
    return hits[0];
}

test('each capture holds the four boundaries once, and they are in order', () => {
    for (const run of RUNS) {
        const m = measure(run);
        assert.ok(m.chunksFetched > m.windowOpen,
            `${m.where}: app-chunks-fetched (${m.chunksFetched}) is not after splash-application (${m.windowOpen})`);
        assert.ok(m.widgetsAnswered > m.chunksFetched,
            `${m.where}: /api/script/widgets answers at ${m.widgetsAnswered}, not after the mark at ${m.chunksFetched}`);
        assert.ok(m.last.start > m.widgetsAnswered,
            `${m.where}: the last frameless stretch opens at ${m.last.start}, not after the widgets answer at ${m.widgetsAnswered}`);
        assert.ok(m.firstRow > m.last.start,
            `${m.where}: first-tree-row (${m.firstRow}) is not after the last stretch (${m.last.start})`);
        // A block this size is what the previous job measured (705-792 ms); a window far outside it means
        // the wrong lines were picked as the boundaries, not that the device changed.
        assert.ok(m.window > 600 && m.window < 1000,
            `${m.where}: the recomputed window is ${m.window.toFixed(1)} ms, far from the 705-792 ms band the ` +
            'previous job measured — the boundaries are probably not the lines this case thinks they are');
    }
});

test('the four parts add back up to the window', () => {
    for (const run of RUNS) {
        const m = measure(run);
        for (const [name, value] of Object.entries(m.parts)) {
            assert.ok(value > 0, `${m.where}: part ${name} recomputes to ${value} ms — it cannot be the difference of two ordered lines`);
        }
        assert.ok(Math.abs(m.partSum - m.window) <= FOUR_PART_TOL,
            `${m.where}: A+B+C+D = ${m.partSum.toFixed(1)} ms against a window of ${m.window.toFixed(1)} ms ` +
            `(difference ${(m.partSum - m.window).toFixed(2)} ms, tolerance ${FOUR_PART_TOL})`);
    }
});

test('the frameless stretches are a partition of the window, not a sample', () => {
    for (const run of RUNS) {
        const m = measure(run);
        assert.ok(m.gapCount >= GAP_COUNT_MIN && m.gapCount <= GAP_COUNT_MAX,
            `${m.where}: ${m.gapCount} kind=frame-gap lines, and the capture table says ${GAP_COUNT_MIN}-${GAP_COUNT_MAX}`);
        assert.ok(Math.abs(m.gapSum - m.window) <= GAP_SUM_TOL,
            `${m.where}: the stretches sum to ${m.gapSum.toFixed(1)} ms against a window of ${m.window.toFixed(1)} ms ` +
            `(difference ${(m.gapSum - m.window).toFixed(2)} ms, tolerance ${GAP_SUM_TOL})`);

        for (let i = 1; i < m.stretches.length; i += 1) {
            const previous = m.stretches[i - 1];
            const current = m.stretches[i];
            const meeting = previous.start + previous.duration;
            assert.ok(Math.abs(current.start - meeting) <= CHAIN_TOL,
                `${m.where}: stretch ${i} starts at ${current.start} but stretch ${i - 1} ends at ` +
                `${meeting.toFixed(1)} — the chain has a hole in it (the sum would then still match only by luck)`);
        }

        const longest = m.stretches.reduce((a, b) => (b.duration > a.duration ? b : a), m.stretches[0]);
        const chainStart = m.stretches[0].start;
        const chainEnd = longest.start + longest.duration;
        assert.ok(Math.abs(chainStart - m.windowOpen) <= EDGE_TOL,
            `${m.where}: the frame chain opens at ${chainStart}, ${(chainStart - m.windowOpen).toFixed(2)} ms from ` +
            `splash-application at ${m.windowOpen}`);
        // The claim this case exists to guard: the LONGEST stretch is the one that closes on the first row.
        assert.equal(longest.start, m.last.start,
            `${m.where}: the longest stretch is at ${longest.start} (${longest.duration} ms), but the last stretch ` +
            `starts at ${m.last.start} — DoD 3 says the block ends on the one long stretch`);
        assert.ok(Math.abs(m.firstRow - chainEnd) <= EDGE_TOL,
            `${m.where}: the longest stretch ends at ${chainEnd.toFixed(1)}, ${(m.firstRow - chainEnd).toFixed(2)} ms ` +
            `from first-tree-row at ${m.firstRow} — it must end on the first row`);
    }
});

test('the long-task road reported nothing while the frame road was running', () => {
    for (const run of RUNS) {
        const m = measure(run);
        assert.equal(m.longTaskLines.length, 0,
            `${m.where}: ${m.longTaskLines.length} kind=longtask line(s) — DoD 2's zero is what this job reports, ` +
            'and one line here means the block did contain a task of 50 ms or more: ' + m.longTaskLines.join(' | '));
        assert.equal(m.absentLines.length, 0,
            `${m.where}: a ${LONG} line says state=absent, so the window was NOT measured — the reason slugs are ` +
            'for windows that got nothing, and these five windows got frames: ' + m.absentLines.join(' | '));
        // The joint reading: zero long tasks is only news if the window was measured at all. The frame road
        // is the evidence that it was; its exact count is the partition test's business, not this one's.
        assert.ok(m.stretches.length > 0,
            `${m.where}: no frame stretch at all — with no long task and no frames this file would report ` +
            '"nothing blocked" on the strength of nothing measured');
    }
});

test('the rest of the block did not move: nine segments, one mark, eleven phases', () => {
    for (const run of RUNS) {
        const m = measure(run);
        const byMarker = (marker) => m.lines.filter((line) => line.startsWith(marker)).length;
        assert.equal(byMarker(SEGMENT), 9, `${m.where}: ${byMarker(SEGMENT)} ${SEGMENT} lines, expected 9`);
        assert.equal(byMarker(MARK), 1, `${m.where}: ${byMarker(MARK)} ${MARK} lines, expected 1`);
        assert.equal(byMarker(PHASE), 11, `${m.where}: ${byMarker(PHASE)} ${PHASE} lines, expected 11`);
    }
});

test('the four-part table in README.md is a copy of the captures', () => {
    const rows = readmeTable(/^\|\s*Run\s*\|\s*A fetch\s*\|/, 'the four-part');
    const columns = ['A fetch', 'B evaluate', 'C the wait', 'D layout'];
    for (const run of RUNS) {
        const m = measure(run);
        const cells = rowFor(rows, run, 'the four-part table');
        assert.equal(cells.length, 9,
            `the four-part table: run ${run} has ${cells.length} cells, expected 9 (run, A, B, C, D, four percentages)`);
        ['fetch', 'evaluate', 'wait', 'layout'].forEach((name, index) => {
            const cell = cellNumber(cells[index + 1], run, columns[index], 'the four-part table');
            const value = m.parts[name];
            assert.ok(Math.abs(cell - value) <= TABLE_PART_TOL,
                `the four-part table: run ${run}'s ${columns[index]} is ${cell.toFixed(1)} but cold-${run}.txt ` +
                `recomputes ${value.toFixed(1)} ms (tolerance ${TABLE_PART_TOL})`);
            const percent = cellNumber(cells[index + 5].replace('%', '').trim(), run, columns[index] + ' percent', 'the four-part table');
            assert.equal(percent, Math.round((value / m.window) * 100),
                `the four-part table: run ${run}'s ${columns[index]} percentage is ${percent} % but ` +
                `${value.toFixed(1)} / ${m.window.toFixed(1)} ms rounds to ${Math.round((value / m.window) * 100)} %`);
        });
    }
});

test('the frame-gap table in README.md is a copy of the captures', () => {
    const rows = readmeTable(/^\|\s*Run\s*\|\s*frame-gap lines\s*\|/, 'frame-gap');
    for (const run of RUNS) {
        const m = measure(run);
        const cells = rowFor(rows, run, 'the frame-gap table');
        assert.equal(cells.length, 6,
            `the frame-gap table: run ${run} has ${cells.length} cells, expected 6 (run, lines, sum, difference, largest, where it ends)`);

        assert.equal(cellNumber(cells[1], run, 'frame-gap lines', 'the frame-gap table'), m.gapCount,
            `the frame-gap table: run ${run} claims ${cells[1]} frame-gap lines, cold-${run}.txt has ${m.gapCount}`);

        const sum = cellNumber(cells[2], run, 'sum of the stretches', 'the frame-gap table');
        assert.ok(Math.abs(sum - m.gapSum) <= TABLE_GAP_TOL,
            `the frame-gap table: run ${run}'s sum is ${sum} ms, cold-${run}.txt adds up to ${m.gapSum.toFixed(1)} ms`);

        const difference = cellNumber(cells[3], run, 'difference vs the window', 'the frame-gap table');
        assert.ok(Math.abs(difference - Math.abs(m.gapSum - m.window)) <= TABLE_GAP_TOL,
            `the frame-gap table: run ${run}'s difference is ${difference} ms, but |${m.gapSum.toFixed(1)} - ` +
            `${m.window.toFixed(1)}| = ${Math.abs(m.gapSum - m.window).toFixed(2)} ms`);

        const largest = cells[4].match(/^([0-9.]+)\s*ms\s*at\s*([0-9.]+)$/);
        assert.notEqual(largest, null,
            `the frame-gap table: run ${run}'s largest cell is "${cells[4]}", not "<duration> ms at <start>"`);
        assert.ok(Math.abs(Number(largest[1]) - m.last.duration) <= TABLE_GAP_TOL,
            `the frame-gap table: run ${run}'s largest stretch is ${largest[1]} ms, cold-${run}.txt's last ` +
            `stretch is ${m.last.duration} ms`);
        assert.ok(Math.abs(Number(largest[2]) - m.last.start) <= TABLE_GAP_TOL,
            `the frame-gap table: run ${run}'s largest stretch starts at ${largest[2]}, cold-${run}.txt has ${m.last.start}`);

        const ends = cellNumber(cells[5], run, 'where it ends', 'the frame-gap table');
        const chainEnd = m.last.start + m.last.duration;
        assert.ok(Math.abs(ends - chainEnd) <= EDGE_TOL,
            `the frame-gap table: run ${run}'s "where it ends" is ${ends}, but the last stretch ends at ` +
            `${chainEnd.toFixed(1)} (tolerance ${EDGE_TOL})`);
        // The README's sentence above the table ("the largest one ends at the first tree row in every run")
        // is asserted here rather than trusted: the cell and the row must be the same instant.
        assert.ok(Math.abs(ends - m.firstRow) <= EDGE_TOL,
            `the frame-gap table: run ${run}'s "where it ends" is ${ends} but first-tree-row is ${m.firstRow} — ` +
            `the table's own claim is that the largest stretch closes on the first row (tolerance ${EDGE_TOL})`);
    }
});
