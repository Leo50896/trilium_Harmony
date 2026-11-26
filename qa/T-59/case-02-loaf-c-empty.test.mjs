// Task: T-59 (job `split-600`) - the C stretch of the cold-start block, judged on the browser's own
// long-animation-frame entries: the engine declares the road, the observer was armed across the whole
// window it claims, and NOTHING the engine reported overlaps C.
//
// Traceability: `docs/tasks/tasks.md` v1, T-59's DoD items 1, 2 and 5:
//
//   1. "先核引擎": `PerformanceObserver.supportedEntryTypes` must carry `long-animation-frame`, confirmed
//      by one cold start. The channel writes the engine's own answer as the first `[MEASURE-LOAF]` line
//      of every capture, so five captures confirm it five times rather than once.
//   2. "有 LoAF 时": one `[MEASURE-LOAF]` line per entry inside the window
//      `splash-application -> first-tree-row`, 3-5 cold starts, and the C stretch - the span in which
//      the app's own request channel is silent - cut along those entries. The load-bearing claim here
//      is the negative one: no long animation frame anywhere in C.
//   5. "证据进仓库": `docs/evidence/split-600/loaf-README.md` plus `loaf-<n>.txt`, 3-5 runs, with T-58's
//      nine segment lines / one mark line / eleven phase lines still in place.
//
// What this case proves, in one line: for each of the five captures the C interval is re-derived from
// that capture's own lines, the observer covered the window it says it covered, not one long animation
// frame overlaps C (every entry begins before C does), and the two tables of `loaf-README.md` are those
// five captures, field for field.
//
// Where the numbers come from: EVERY number is parsed out of the capture's own line. The table in
// `loaf-README.md` is compared AGAINST the lines, never used as their source - the table is one of the
// things under test here. The C interval is not written down in this file either. Its two edges are
// T-58's, unchanged:
//
//   * C begins where B ends, at the `end=` of that run's one `url=/api/script/widgets` fetch (the last
//     request the startup makes inside the window);
//   * C ends where the window's last no-frame stretch begins, which is the largest `start=` among that
//     run's `[MEASURE-LONG] kind=frame-gap` lines - that stretch is D, and it closes at the tree row.
//
// A run's window is therefore `first-tree-row - splash-application` and A/B/C/D are the three interior
// edges; the case checks that the four parts add up to the window before it uses C for anything.
//
// What this case cannot prove, on purpose (these are gaps for `qa/gaps.md`, not things quietly skipped):
//   * WHY C is empty. "No entry overlaps C" says no frame in C passed 50 ms; it does not say what the
//     page was waiting for. The resource timeline that names the 153 chunks / 1285 KiB / 613.8 ms queue
//     is a spike dump in the job folder and is not in this repository - gap G68. Until it is, "C is a
//     wait" rests on negative evidence alone.
//   * That the channel WOULD have written an entry had a frame existed. The 130 ms probe that proves it
//     (loaf-README.md, "DoD 1: the engine, asked twice") is a discarded build whose dump is also in the
//     job folder. What the repository keeps is the engine's declaration, which is a promise, not a
//     delivery. This case cannot turn a promise into a delivery.
//   * D, and with it "is D one long frame or several": the observer is disconnected in the very task
//     that inserts the rows, before that frame ends, so the window's most interesting frame can never
//     appear in this table (loaf-README.md, "What this table does not say"). D is not judged here.
//   * That `blocking=0.0` on the three entries is a law. It is an observation. The table is checked
//     against the lines whatever the value is, and this case asserts only that blocking is a
//     non-negative reading no larger than its frame.
//   * Anything about the server, the request queue, or the warm path: this is page-side, cold start only.
//
// `SPLIT600_EVIDENCE_DIR` points this case at a COPY of the evidence folder. That is how the red run
// recorded in the job folder's `red-T-59-02.md` shows this case failing - a line edited inside a
// throwaway copy under %TEMP%, never by editing this repository. Read through that variable; never
// write through it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, '..', '..');

/** The folder the five captures and the document live in. */
const EVIDENCE_DIR = process.env.SPLIT600_EVIDENCE_DIR ||
    join(repoRoot, 'docs', 'evidence', 'split-600');

/** DoD 2 asks for 3-5 cold starts; the evidence took five, so five is what this case counts. */
const RUNS = [1, 2, 3, 4, 5];

/** Every number in these files is written with one decimal, so two writings of one moment may differ by
 *  half of the last digit. That - and no more - is the width a numeric equality is judged at. */
const MS_TOL = 0.1;

/** The four parts must add up to the window, and the last no-frame stretch must end at the tree row.
 *  Both sides of each of those are sums of one-decimal numbers, so the width is 0.2, not 0.1. */
const SUM_TOL = 0.2;

/** A run whose window produced no frame writes `frames=0 armedMs=<ms>`; the plan requires the observer to
 *  have covered all but 0.2 ms of the window before an empty table may be read as a reading. */
const ARMED_SLACK = 0.2;

/** What makes an animation frame "long" on this engine: the entry type only reports frames past 50 ms.
 *  Quoted from the platform's own threshold and from loaf-README.md's "not one animation frame anywhere
 *  in C passed 50 ms". */
const LOAF_THRESHOLD_MS = 50;

const LOAF_MARKER = '[MEASURE-LOAF]';
const LONG_MARKER = '[MEASURE-LONG]';
const PHASE_MARKER = '[MEASURE-PHASE]';
const SEGMENT_MARKER = '[MEASURE-SEGMENT]';
const MARK_MARKER = '[MEASURE-MARK]';
const FETCH_MARKER = '[MEASURE-FETCH]';

/** The moment the window opens; T-58's own. */
const WINDOW_OPEN_SEGMENT = 'splash-application';

/** The declared mark of this job: one line, one name. It is where A ends. */
const MARK_NAME = 'app-chunks-fetched';

/** The request that closes B. There is exactly one per startup, which is what lets it be an edge. */
const WIDGETS_URL = '/api/script/widgets';

/** The phase the window closes on. */
const TREE_ROW_PHASE = 'first-tree-row';

/** The entry type DoD 1 is about. */
const LOAF_ENTRY_TYPE = 'long-animation-frame';

/** The nine segments T-58's window writes, in the order the page writes them. */
const SEGMENT_NAMES = [
    'splash-service-worker',
    'splash-worker-modules',
    'splash-sqlite',
    'splash-database',
    'splash-core',
    'splash-becca',
    'splash-application',
    'splash-interface',
    'splash-notes'
];

/** The two segments that never happen on this path, named rather than counted: "two absent" would also
 *  be true of the wrong two. */
const ABSENT_SEGMENTS = ['splash-service-worker', 'splash-interface'];

/** The ten named phases the page writes; the eleventh phase line is the summary. */
const PHASE_NAMES = [
    'script-start',
    'dom-ready',
    'first-paint',
    'first-contentful-paint',
    'load-end',
    'body-mobile',
    'first-tree-row',
    'splash-hidden',
    'db-open',
    'upstream-mounted'
];

/** The one phase that is genuinely not observable from the page. */
const ABSENT_PHASES = ['upstream-mounted'];

/** One decimal, the way the page writes its numbers. */
function r1(value) {
    return Math.round(value * 10) / 10;
}

/** The non-empty lines of one evidence file, CR stripped. A missing capture is a failed case, never a
 *  quiet verdict over an empty list. */
function readLines(name) {
    const path = join(EVIDENCE_DIR, name);
    assert.equal(existsSync(path), true, 'evidence file is missing: ' + path +
        '. Without the capture there is no window to re-derive, and every count below would be a count ' +
        'of nothing');
    return readFileSync(path, 'utf8')
        .split('\n')
        .map((line) => line.replace(/\r$/, ''))
        .filter((line) => line.trim() !== '');
}

/** A document of the evidence folder - the tables under test live in it. */
function readText(name) {
    const path = join(EVIDENCE_DIR, name);
    assert.equal(existsSync(path), true, 'evidence file is missing: ' + path +
        '. The table this case compares against the captures lives in it');
    return readFileSync(path, 'utf8');
}

/** The fields of one `k=v` line, as an object. */
function fieldsOf(line) {
    const out = {};
    for (const token of line.split(' ')) {
        const at = token.indexOf('=');
        if (at > 0) {
            out[token.substring(0, at)] = token.substring(at + 1);
        }
    }
    return out;
}

/** A field that must be a number here. A field that is missing, `absent` or not a number is a defect of
 *  the evidence itself, and it is named as such instead of becoming `NaN` three assertions later. */
function numberField(fields, field, where, line) {
    const raw = fields[field];
    assert.notEqual(raw, undefined, where + ': the line has no ' + field + '= field at all: ' + line);
    assert.notEqual(raw, 'absent', where + ': ' + field + ' is `absent`, but this line is a reading ' +
        'from a page that had a clock and frames (its other fields are numbers), so this one was ' +
        'observable: ' + line);
    const value = Number(raw);
    assert.equal(Number.isFinite(value), true,
        where + ': ' + field + ' is not a number (' + raw + '): ' + line);
    return value;
}

/** Every line of one capture that carries a marker, as `{ line, fields }`. */
function marked(lines, marker) {
    return lines
        .filter((line) => line.includes(marker))
        .map((line) => ({ line, fields: fieldsOf(line) }));
}

/**
 * One capture, cut into T-58's window and four parts, all of it from that capture's own lines.
 *
 * The derivation is the plan's R1, and the same one `qa/T-58/case-02` uses on `cold-<n>.txt`: the two
 * sets of captures are the same window measured on two builds, so they must be read by the same rule.
 * Nothing below is taken from a document.
 */
function windowOf(run) {
    const name = 'loaf-' + run + '.txt';
    const lines = readLines(name);

    const segments = marked(lines, SEGMENT_MARKER);
    const open = segments.filter((entry) => entry.fields.name === WINDOW_OPEN_SEGMENT);
    assert.equal(open.length, 1, name + ': ' + open.length + ' `' + SEGMENT_MARKER +
        '` line(s) for `' + WINDOW_OPEN_SEGMENT + '`, not one. That line is the window\'s opening edge, ' +
        'so a second one would be a second window and none would leave the window undefined');
    const windowStart = numberField(open[0].fields, 'ms', name + ' ' + WINDOW_OPEN_SEGMENT, open[0].line);

    const marks = marked(lines, MARK_MARKER);
    const mark = marks.filter((entry) => entry.fields.name === MARK_NAME);
    assert.equal(mark.length, 1, name + ': ' + mark.length + ' `' + MARK_MARKER + '` line(s) for `' +
        MARK_NAME + '`, not one. That is where A ends, and A is the only part a long animation frame has ' +
        'ever begun in - without it, "before C" cannot be placed');
    const aEnd = numberField(mark[0].fields, 'ms', name + ' ' + MARK_NAME, mark[0].line);
    assert.equal(mark[0].fields.src, 'resource-timing',
        name + ': `' + MARK_NAME + '` is declared with src=`' + mark[0].fields.src + '`, not ' +
        '`resource-timing`. The plan pins that source, and a mark taken from another clock is not ' +
        'comparable with the phase lines: ' + mark[0].line);

    const fetches = marked(lines, FETCH_MARKER);
    const widgets = fetches.filter((entry) => entry.fields.url === WIDGETS_URL);
    assert.equal(widgets.length, 1, name + ': ' + widgets.length + ' `' + FETCH_MARKER + '` line(s) for `' +
        WIDGETS_URL + '`, not one. B ends at that answer and C begins there, so one round trip is one ' +
        'edge; two would make C ambiguous, and none would leave B unclosed');
    const cStart = numberField(widgets[0].fields, 'end', name + ' ' + WIDGETS_URL, widgets[0].line);

    const phases = marked(lines, PHASE_MARKER);
    const treeRowLines = phases.filter((entry) => entry.fields.phase === TREE_ROW_PHASE);
    assert.equal(treeRowLines.length, 1, name + ': ' + treeRowLines.length + ' `' + PHASE_MARKER +
        '` line(s) for phase=`' + TREE_ROW_PHASE + '`, not one. That moment closes the window, so ' +
        'without it neither D nor the window has a right edge');
    const treeRow = numberField(treeRowLines[0].fields, 'ms', name + ' ' + TREE_ROW_PHASE,
        treeRowLines[0].line);

    const gaps = marked(lines, LONG_MARKER)
        .filter((entry) => entry.fields.kind === 'frame-gap')
        .map((entry) => ({
            start: numberField(entry.fields, 'start', name + ' frame-gap', entry.line),
            duration: numberField(entry.fields, 'duration', name + ' frame-gap', entry.line),
            line: entry.line
        }));
    assert.equal(gaps.length > 0, true, name + ': no `' + LONG_MARKER + ' kind=frame-gap` line at all. ' +
        'C ends at the start of the window\'s last no-frame stretch, and that stretch is one of these ' +
        'lines - with none of them the C interval this case is about cannot be placed, and an empty LoAF ' +
        'table would be judged against a guessed edge');

    // The last no-frame stretch is the frame-gap line that starts latest; it is also D, and D ends at the
    // tree row. Both halves are checked: the edge, and that the edge really closes the window.
    const lastStart = Math.max(...gaps.map((gap) => gap.start));
    const last = gaps.filter((gap) => gap.start === lastStart);
    assert.equal(last.length, 1, name + ': ' + last.length + ' frame-gap line(s) start at ' + lastStart +
        ', not one. The latest-starting stretch is C\'s right edge and D itself, so two lines at the same ' +
        'moment would be one stretch counted twice');
    const cEnd = lastStart;
    assert.equal(Math.abs(last[0].start + last[0].duration - treeRow) <= SUM_TOL, true,
        name + ': the last no-frame stretch starts at ' + last[0].start + ' and lasts ' + last[0].duration +
        ' ms, so it ends at ' + r1(last[0].start + last[0].duration) + ', but the tree row is at ' +
        treeRow + '. The stretch C ends on is D, and D is the part that ends at the tree row; if it does ' +
        'not, C is being cut at a moment that is not the window\'s last quiet stretch and the interval ' +
        'this case judges is the wrong one: ' + last[0].line);

    assert.equal(windowStart < aEnd && aEnd < cStart && cStart < cEnd && cEnd < treeRow, true,
        name + ': the four edges are not in order - ' + WINDOW_OPEN_SEGMENT + ' ' + windowStart + ', ' +
        MARK_NAME + ' ' + aEnd + ', ' + WIDGETS_URL + ' end ' + cStart + ', C ends ' + cEnd + ', ' +
        TREE_ROW_PHASE + ' ' + treeRow + '. Every part below is a subtraction between two neighbours, and ' +
        'one out-of-order edge turns a part negative while the sum can still close by accident');

    const window = r1(treeRow - windowStart);
    const A = r1(aEnd - windowStart);
    const B = r1(cStart - aEnd);
    const C = r1(cEnd - cStart);
    const D = r1(treeRow - cEnd);

    return {
        run, name, lines, segments, phases, fetches, marks, gaps,
        loaves: marked(lines, LOAF_MARKER),
        windowStart, aEnd, cStart, cEnd, treeRow, window, A, B, C, D
    };
}

/** One capture's `[MEASURE-LOAF]` lines, sorted into the three shapes the channel can write. */
function loafOf(run) {
    const capture = windowOf(run);
    const lines = capture.loaves;
    return {
        capture,
        lines,
        engine: lines.filter((entry) => entry.fields.engine !== undefined),
        entries: lines.filter((entry) => entry.fields.start !== undefined),
        zeros: lines.filter((entry) => entry.fields.frames !== undefined),
        absents: lines.filter((entry) => entry.fields.state === 'absent')
    };
}

/** The `k=v` items of a comma-joined `scriptEach` field: `24.0@mobile-CH04b8X-.js`. */
function scriptEachOf(fields, where, line) {
    const raw = fields.scriptEach;
    if (raw === undefined) {
        return [];
    }
    return raw.split(',').map((item) => {
        const at = item.indexOf('@');
        assert.notEqual(at, -1, where + ': a `scriptEach` item is `' + item + '`, which carries no `@` ' +
            'and so names no file. The field exists to say WHICH script ran, and DoD 2\'s answer ' +
            '("script, layout or style?") rests on that name: ' + line);
        return { ms: Number(item.substring(0, at)), src: item.substring(at + 1), item };
    });
}

/** The `|` cells of one table line. */
function cellsOf(line) {
    return line.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map((cell) => cell.trim());
}

/** A markdown cell with its emphasis stripped. */
function plain(cell) {
    return String(cell).replace(/[*`]/g, '').trim();
}

/**
 * One table of `loaf-README.md`, found and read by header text.
 *
 * Columns are found by their header, not by position: a column that moved keeps working, and a column
 * that disappeared fails naming itself instead of silently comparing the wrong two cells.
 */
function readTable(headerPattern, columns, where) {
    const lines = readText('loaf-README.md').split('\n').map((line) => line.replace(/\r$/, ''));
    const headerAt = lines.findIndex((line) => line.trim().startsWith('|') && headerPattern.test(line));
    assert.notEqual(headerAt, -1, 'loaf-README.md no longer holds the ' + where + ': no `|` row matches ' +
        headerPattern + '. The table is what this case compares the five captures against, so without it ' +
        'there is nothing to check');

    const header = cellsOf(lines[headerAt]).map(plain);
    const at = {};
    for (const [key, spec] of Object.entries(columns)) {
        const index = header.findIndex((cell) => spec.test(cell));
        assert.notEqual(index, -1, 'the ' + where + ' has no column for ' + key + '. Its header is: ' +
            header.join(' | ') + '. A column this case cannot find is a column it would otherwise ' +
            'compare against nothing');
        at[key] = index;
    }

    const rows = [];
    for (let cursor = headerAt + 1; cursor < lines.length; cursor += 1) {
        const line = lines[cursor];
        if (!line.trim().startsWith('|')) {
            break;
        }
        const cells = cellsOf(line);
        if (cells.every((cell) => /^:?-{2,}:?$/.test(cell.replace(/\s/g, '')))) {
            continue;
        }
        rows.push({ run: plain(cells[0]), cells });
    }

    assert.equal(rows.length, RUNS.length, 'the ' + where + ' holds ' + rows.length + ' data row(s), not ' +
        RUNS.length + '. The evidence took ' + RUNS.length + ' cold starts; a table of another size is not ' +
        'the ' + RUNS.length + ' captures in this folder (rows: ' + rows.map((row) => row.run).join(', ') + ')');
    for (const [index, row] of rows.entries()) {
        assert.equal(row.run, String(RUNS[index]), 'the ' + where + ' row ' + (index + 1) + ' is labelled `' +
            row.run + '`, not `' + RUNS[index] + '`. Rows are matched to captures by run number, so a ' +
            'shifted label silently compares run 2\'s reading with run 3\'s capture');
    }
    return { rows, at };
}

/** A cell as a number: `**12.8**`, `` `2` `` and `12.8` are all that number. */
function cellNumber(row, column, cell, where) {
    const value = Number(plain(cell).replace(/\s/g, ''));
    assert.equal(Number.isFinite(value), true, where + ': the `' + column + '` cell of row ' + row.run +
        ' is `' + cell + '`, which is not a number. The table is the thing being checked here, so every ' +
        'cell this case reads must be a reading: ' + row.cells.join(' | '));
    return value;
}

/** The five captures, read once, in run order. */
const LOAFS = RUNS.map((run) => loafOf(run));

test('T-59 DoD 1 - every capture declares long-animation-frame in the engine\'s own answer', () => {
    for (const loaf of LOAFS) {
        const { capture } = loaf;
        assert.equal(loaf.engine.length, 1, capture.name + ': ' + loaf.engine.length + ' `' + LOAF_MARKER +
            '` line(s) carrying `engine=`, not one. That line is the engine\'s own answer to "do you ' +
            'publish this entry type", written verbatim; two answers is the question asked twice, and ' +
            'none is DoD 1 never asked');

        const types = loaf.engine[0].fields.engine.split(',');
        assert.equal(types.includes(LOAF_ENTRY_TYPE), true, capture.name + ': the engine answered `' +
            loaf.engine[0].fields.engine + '`, which does not carry `' + LOAF_ENTRY_TYPE + '`. DoD 1 is ' +
            'exactly that membership: without it everything below would be judging an empty table from a ' +
            'road the engine never offered, and every zero would be indistinguishable from a channel ' +
            'that cannot fire at all');

        assert.equal(loaf.absents.length, 0, capture.name + ': ' + loaf.absents.length + ' `' + LOAF_MARKER +
            '` line(s) say `state=absent`, so the channel took the fallback road instead of measuring ' +
            'this window: ' + loaf.absents.map((entry) => entry.line).join(' | ') + '. DoD 2 is the branch ' +
            'where LoAF IS available; an absence line inside it would mean these captures are evidence ' +
            'for DoD 3, and the zeros this case reads would be an absence wearing a count\'s clothes');
    }

    const first = LOAFS[0].engine[0].fields.engine;
    for (const loaf of LOAFS) {
        assert.equal(loaf.engine[0].fields.engine, first, loaf.capture.name + ': the engine declares `' +
            loaf.engine[0].fields.engine + '` while ' + LOAFS[0].capture.name + ' declares `' + first +
            '`. All five captures come from one build of one app on one device, so a different entry list ' +
            'is a different engine - and then the five tables are not five samples of one measurement');
    }
});

test('T-59 DoD 2 - the window is four parts, and the four parts are the window', () => {
    for (const loaf of LOAFS) {
        const { capture } = loaf;
        const sum = r1(capture.A + capture.B + capture.C + capture.D);
        assert.equal(Math.abs(sum - capture.window) <= SUM_TOL, true, capture.name + ': A ' + capture.A +
            ' + B ' + capture.B + ' + C ' + capture.C + ' + D ' + capture.D + ' = ' + sum + ', but the ' +
            'window is ' + capture.window + ' (from ' + capture.windowStart + ' to ' + capture.treeRow +
            '). The four edges are read off four different kinds of line - a segment, a mark, a fetch and a ' +
            'frame-gap - and this is the one equation saying they describe the same block. Without it, ' +
            '"C is empty" would be a claim about an interval that may not sit inside the window at all');

        assert.equal(capture.C > 0, true, capture.name + ': C is ' + capture.C + ' ms. C is the stretch ' +
            'between the last in-window request answering and the window\'s last quiet stretch, and DoD 2 ' +
            'exists because that stretch is the largest part of the block; a zero or negative C means the ' +
            'edges collapsed, and the emptiness checked below would be the emptiness of an interval that ' +
            'is not there');
    }
});

test('T-59 DoD 2 - not one long animation frame overlaps C, in any of the five runs', () => {
    let judged = 0;
    for (const loaf of LOAFS) {
        const { capture } = loaf;
        const where = capture.name + ', C = [' + capture.cStart + ', ' + capture.cEnd + ']';
        for (const entry of loaf.entries) {
            const start = numberField(entry.fields, 'start', capture.name + ' LoAF', entry.line);
            const duration = numberField(entry.fields, 'duration', capture.name + ' LoAF', entry.line);
            const end = r1(start + duration);

            // Overlap, stated in both directions: a frame that ends before C begins is not in C, and a
            // frame that begins after C ends is not in C. Everything else is inside C or straddles one of
            // its edges, and both make "C is empty" false.
            const reachesPastCBeginning = end > r1(capture.cStart + MS_TOL);
            const beginsBeforeCEnds = start < capture.cEnd;
            assert.equal(reachesPastCBeginning && beginsBeforeCEnds, false, where + ': a long animation ' +
                'frame starts at ' + start + ' and lasts ' + duration + ' ms, so it spans [' + start + ', ' +
                end + '] and overlaps C. DoD 2 asks whether C is "many small tasks" or "one wait", and the ' +
                'answer under test is "no frame in C passed ' + LOAF_THRESHOLD_MS + ' ms"; one entry ' +
                'reaching into C makes that answer false while the document\'s zero column still prints ' +
                '0: ' + entry.line);

            // Every entry begins before C does - the list's item 2 and the document's own claim ("Every
            // long animation frame in every run begins in A"). Kept as its own assertion so a frame that
            // began inside B, C or D is reported as what it is, rather than as an overlap that may or may
            // not also hold.
            assert.equal(start < capture.cStart, true, where + ': a long animation frame starts at ' +
                start + ', at or after the moment C began (' + capture.cStart + '). The document claims ' +
                'every such frame begins in A - before B even ends - so a frame beginning in B, C or D ' +
                'would move the block\'s decomposition while leaving this table looking unchanged: ' +
                entry.line);

            judged += 1;
        }
    }
    assert.equal(judged >= 1, true, 'not one long-animation-frame entry was examined across five ' +
        'captures, so "overlaps nothing" was decided over zero entries - the shape of a check that can ' +
        'never fail. The evidence folder holds three entries (loaf-README.md\'s own table)');
});

test('T-59 DoD 2 - an empty run says so, and the observer covered the window it claims', () => {
    let empties = 0;
    for (const loaf of LOAFS) {
        const { capture } = loaf;

        assert.equal(loaf.entries.length > 0 || loaf.zeros.length > 0, true, capture.name + ': the capture ' +
            'carries neither a frame line nor a `frames=0 armedMs=` count line. One of the two is written ' +
            'whenever the window opens and closes, so a capture with neither is a capture whose LoAF ' +
            'channel said nothing - and "nothing in C" would then mean "nothing anywhere"');

        assert.equal(loaf.entries.length > 0 && loaf.zeros.length > 0, false, capture.name + ': the ' +
            'capture carries ' + loaf.entries.length + ' frame line(s) AND ' + loaf.zeros.length +
            ' `frames=0` line(s). The channel writes the count line when the window produced no entry and ' +
            'one line per entry otherwise; both together would mean two windows were open over one run, ' +
            'and the table below could take its count from either');

        if (loaf.zeros.length === 0) {
            continue;
        }
        empties += 1;
        assert.equal(loaf.zeros.length, 1, capture.name + ': ' + loaf.zeros.length + ' `frames=0` lines ' +
            'over one window. One count line per window is the whole point of the shape');
        const armed = numberField(loaf.zeros[0].fields, 'armedMs', capture.name + ' frames=0',
            loaf.zeros[0].line);

        // The list's R3: the observer must have covered the window, all but 0.2 ms of it, or the empty
        // table is the emptiness of an observer that was not listening.
        assert.equal(armed >= r1(capture.window - ARMED_SLACK), true, capture.name + ': the count line ' +
            'says the observer was armed for ' + armed + ' ms of a ' + capture.window + ' ms window, short ' +
            'of ' + r1(capture.window - ARMED_SLACK) + '. A `frames=0` line only reads as "no frame passed ' +
            LOAF_THRESHOLD_MS + ' ms here" if the observer was listening for the whole window; a shorter ' +
            'armed span leaves a hole in which a frame could have gone unrecorded, and this case would be ' +
            'certifying the hole: ' + loaf.zeros[0].line);
        assert.equal(armed <= r1(capture.window + ARMED_SLACK), true, capture.name + ': the count line ' +
            'says the observer was armed for ' + armed + ' ms of a ' + capture.window + ' ms window - ' +
            'longer than the window it claims to cover. `armedMs` is the observer\'s own span between the ' +
            'two window edges, so it cannot exceed the window by more than rounding: ' + loaf.zeros[0].line);
    }
    assert.equal(empties >= 1, true, 'not one of the five runs wrote a `frames=0 armedMs=` line, so the ' +
        'coverage check never ran. The evidence folder has two such runs (runs 2 and 5 in ' +
        'loaf-README.md\'s table); if a rewrite of the captures leaves none, the empty table is being ' +
        'argued by the observer\'s silence alone');
});

test('T-59 DoD 2 - each entry\'s halves are its whole, and its per-script detail is its scripts', () => {
    let judged = 0;
    for (const loaf of LOAFS) {
        const { capture } = loaf;
        for (const entry of loaf.entries) {
            const where = capture.name + ' LoAF start=' + entry.fields.start;
            const duration = numberField(entry.fields, 'duration', where, entry.line);
            const beforeRender = numberField(entry.fields, 'beforeRender', where, entry.line);
            const render = numberField(entry.fields, 'render', where, entry.line);
            const styleLayout = numberField(entry.fields, 'styleLayout', where, entry.line);
            const blocking = numberField(entry.fields, 'blocking', where, entry.line);
            const scripts = numberField(entry.fields, 'scripts', where, entry.line);
            const scriptMs = numberField(entry.fields, 'scriptMs', where, entry.line);

            assert.equal(Math.abs(r1(beforeRender + render) - duration) <= MS_TOL, true, where + ': ' +
                'beforeRender ' + beforeRender + ' + render ' + render + ' = ' +
                r1(beforeRender + render) + ', but duration is ' + duration + '. Both fields are gaps ' +
                'between the entry\'s own four moments (renderStart - startTime, and startTime + duration ' +
                '- renderStart), so they close on duration exactly; a mismatch means one of them was ' +
                'recomputed from something else, and the table would then publish a decomposition the ' +
                'engine never made: ' + entry.line);

            assert.equal(styleLayout <= r1(render + MS_TOL), true, where + ': styleLayout ' + styleLayout +
                ' is larger than render ' + render + '. Style and layout begin after the rendering steps ' +
                'begin, so the style-and-layout tail is part of render and cannot outgrow it; if it does, ' +
                'the two fields are measured from different instants and DoD 2\'s "how much of the block ' +
                'is style and layout" cannot be answered from this line: ' + entry.line);

            assert.equal(Number.isInteger(scripts) && scripts >= 0, true, where + ': scripts=' + scripts +
                ' is not a count of scripts. The table publishes it as a count, and scriptEach\'s length ' +
                'is checked against it: ' + entry.line);
            assert.equal(scriptMs >= 0, true, where + ': scriptMs=' + scriptMs + ' is negative, which no ' +
                'sum of durations can be: ' + entry.line);
            assert.equal(blocking >= 0, true, where + ': blocking=' + blocking + ' is negative: ' +
                entry.line);

            // blocking is an observation, not a law: the document reports 0.0 on all three entries and
            // explains it as several sub-50 ms tasks inside one 52-56 ms frame. This case therefore
            // asserts only that it is a reading of that frame, and the table comparison below pins it to
            // the line.
            assert.equal(blocking <= r1(duration + MS_TOL), true, where + ': blocking ' + blocking +
                ' exceeds the frame it is a part of (' + duration + ' ms). `blockingDuration` counts time ' +
                'inside the frame, so a larger value means the field came from another entry: ' +
                entry.line);

            const each = scriptEachOf(entry.fields, where, entry.line);
            if (entry.fields.scriptEach !== undefined) {
                assert.equal(each.length, scripts, where + ': `scriptEach` names ' + each.length +
                    ' script(s) while `scripts` says ' + scripts + '. They are one array published twice - ' +
                    'a count and its detail - so they cannot disagree: ' + entry.line);
                const eachSum = r1(each.reduce((total, item) => total + item.ms, 0));
                assert.equal(Math.abs(eachSum - scriptMs) <= MS_TOL, true, where + ': the per-script ' +
                    'durations sum to ' + eachSum + ' but `scriptMs` is ' + scriptMs + '. `scriptMs` is the ' +
                    'sum of `scripts` and `scriptEach` is those scripts: ' + entry.line);
                for (const item of each) {
                    assert.equal(Number.isFinite(item.ms) && item.ms >= 0, true, where + ': a `scriptEach` ' +
                        'item carries `' + item.item + '`, which is not a duration followed by a file ' +
                        'name: ' + entry.line);
                    assert.equal(item.src.trim() !== '', true, where + ': a `scriptEach` item names no file ' +
                        '(`' + item.item + '`): ' + entry.line);
                }
            }

            judged += 1;
        }
    }
    assert.equal(judged >= 1, true, 'no entry was decomposed across five captures, so the equation this ' +
        'test exists for never ran. The evidence folder holds three entries (loaf-README.md\'s own table)');
});

test('T-59 DoD 5 - the captures still have T-58\'s shape: nine segments, one mark, eleven phase lines',
    () => {
        for (const loaf of LOAFS) {
            const { capture } = loaf;

            assert.equal(capture.segments.length, SEGMENT_NAMES.length, capture.name + ': ' +
                capture.segments.length + ' `' + SEGMENT_MARKER + '` line(s), not ' + SEGMENT_NAMES.length +
                '. These five captures are the same window T-58 measured, and that window is defined by ' +
                'those `name=` lines; a missing or duplicated one moves an edge of the very interval C is ' +
                'cut out of');
            for (const name of SEGMENT_NAMES) {
                const found = capture.segments.filter((entry) => entry.fields.name === name);
                assert.equal(found.length, 1, capture.name + ': ' + found.length + ' segment line(s) named `' +
                    name + '`, not one');
                if (ABSENT_SEGMENTS.includes(name)) {
                    assert.equal(found[0].fields.state, 'absent', capture.name + ': `' + name + '` is not ' +
                        'written `state=absent` on a mobile cold start, so it would claim to have been ' +
                        'reached: ' + found[0].line);
                    assert.equal(found[0].fields.reason, 'not-reached', capture.name + ': `' + name +
                        '` is absent with reason=`' + found[0].fields.reason + '`, not `not-reached`: ' +
                        found[0].line);
                    assert.equal(found[0].fields.ms, undefined, capture.name + ': `' + name + '` is both ' +
                        'absent and carries an `ms=` reading, which reads back as a measurement of no time ' +
                        'at all: ' + found[0].line);
                } else {
                    numberField(found[0].fields, 'ms', capture.name + ' segment ' + name, found[0].line);
                }
            }

            assert.equal(capture.marks.length, 1, capture.name + ': ' + capture.marks.length + ' `' +
                MARK_MARKER + '` line(s), not one');

            const named = capture.phases.filter((entry) => entry.fields.phase !== undefined);
            assert.equal(named.length, PHASE_NAMES.length, capture.name + ': ' + named.length +
                ' named `' + PHASE_MARKER + '` line(s), not ' + PHASE_NAMES.length);
            for (const name of PHASE_NAMES) {
                const found = capture.phases.filter((entry) => entry.fields.phase === name);
                assert.equal(found.length, 1, capture.name + ': ' + found.length + ' phase line(s) named `' +
                    name + '`, not one');
                if (ABSENT_PHASES.includes(name)) {
                    assert.equal(found[0].fields.state, 'absent', capture.name + ': phase `' + name +
                        '` is the one phase this page cannot observe, and it is not written `absent`: ' +
                        found[0].line);
                } else {
                    numberField(found[0].fields, 'ms', capture.name + ' phase ' + name, found[0].line);
                }
            }

            // The eleventh phase line carries no `phase=`; it carries `summary phases=<n>/10 absent=<n>`.
            const summary = capture.phases.filter((entry) =>
                entry.fields.phase === undefined && entry.fields.phases !== undefined);
            assert.equal(summary.length, 1, capture.name + ': ' + summary.length + ' phase summary line(s), ' +
                'not one. The eleventh phase line is the summary, and it is the line that says how many of ' +
                'the ten were taken');
            const absent = numberField(summary[0].fields, 'absent', capture.name + ' phase summary',
                summary[0].line);
            assert.equal(absent, ABSENT_PHASES.length, capture.name + ': the phase summary counts ' + absent +
                ' absent phase(s) while this case finds ' + ABSENT_PHASES.length + ': ' + summary[0].line);

            const longtasks = marked(capture.lines, LONG_MARKER)
                .filter((entry) => entry.fields.kind === 'longtask');
            assert.equal(longtasks.length, 0, capture.name + ': ' + longtasks.length + ' `' + LONG_MARKER +
                '` line(s) of kind=`longtask`. T-58\'s five captures report none in this window and T-58\'s ' +
                'DoD 2/3 is read off that zero; a long task appearing here is not a fault of this case, but ' +
                'it would change what C is, and these captures would no longer be the baseline T-59 was ' +
                'measured against: ' + longtasks.map((entry) => entry.line).join(' | '));
        }
    });

test('T-59 DoD 2 - the window table in loaf-README.md is the five captures, cell for cell', () => {
    const { rows, at } = readTable(/\|.*splash-application.*\|.*C ends/, {
        windowOpen: /^splash-application$/,
        aEnd: /^app-chunks-fetched$/,
        cStart: /^\/api\/script\/widgets end$/,
        cEnd: /^C ends$/,
        treeRow: /^first-tree-row$/,
        window: /^window$/,
        A: /^A$/,
        B: /^B$/,
        C: /^C$/,
        D: /^D$/
    }, 'window table');

    for (const [index, row] of rows.entries()) {
        const { capture } = LOAFS[index];
        const where = 'loaf-README.md window table, run ' + row.run;
        const wanted = {
            windowOpen: capture.windowStart,
            aEnd: capture.aEnd,
            cStart: capture.cStart,
            cEnd: capture.cEnd,
            treeRow: capture.treeRow,
            window: capture.window,
            A: capture.A,
            B: capture.B,
            C: capture.C,
            D: capture.D
        };
        for (const [column, expected] of Object.entries(wanted)) {
            const cell = row.cells[at[column]];
            const got = cellNumber(row, column, cell, where);
            assert.equal(Math.abs(got - expected) <= MS_TOL, true, where + ': the `' + column + '` cell is ' +
                '`' + cell + '` (' + got + ') but the capture ' + capture.name + ' gives ' + expected + '. ' +
                'The table is a copy of the lines, and this is the copy this case\'s C interval came from: ' +
                'if the table and the lines disagree, one of the two is describing a different block - and ' +
                'a reader checking "C is empty" against the table would be checking the wrong interval');
        }
    }
});

test('T-59 DoD 2 - the LoAF table is the five captures, field for field', () => {
    const { rows, at } = readTable(/\|.*frame lines.*\|.*scriptEach/, {
        frameLines: /^frame lines$/,
        start: /^start$/,
        duration: /^duration$/,
        blocking: /^blocking$/,
        beforeRender: /^beforeRender$/,
        render: /^render$/,
        styleLayout: /^styleLayout$/,
        scripts: /^scripts$/,
        scriptMs: /^scriptMs$/,
        where: /^where$/,
        scriptEach: /^scriptEach$/
    }, 'LoAF table');

    const numeric = ['start', 'duration', 'blocking', 'beforeRender', 'render', 'styleLayout', 'scriptMs'];

    for (const [index, row] of rows.entries()) {
        const loaf = LOAFS[index];
        const { capture } = loaf;
        const where = 'loaf-README.md LoAF table, run ' + row.run;

        // One row per run, so the row can publish at most one frame per run. Three of the five runs have
        // one entry and two have none; a run with two would need a second row and this table would be
        // under-reporting the block while every cell it does print stayed true.
        assert.equal(loaf.entries.length <= 1, true, capture.name + ': the run produced ' +
            loaf.entries.length + ' long-animation-frame entries, but the table holds one row per run (' +
            'one frame per run). Extra entries would have no cell to appear in, so the table would be a ' +
            'copy of some of the lines: ' + loaf.entries.map((entry) => entry.line).join(' | '));

        const count = cellNumber(row, 'frameLines', row.cells[at.frameLines], where);
        assert.equal(count, loaf.entries.length, where + ': the `frame lines` cell is ' + count +
            ' but ' + capture.name + ' holds ' + loaf.entries.length + ' frame line(s). This cell is the ' +
            'column the document\'s whole negative claim is read off - "0" in two rows is the finding - so ' +
            'it has to be the count in the capture, not a count of something else');

        if (loaf.entries.length === 0) {
            // The two empty runs publish dashes in every numeric column and the count line's `armedMs`
            // in the `scriptEach` place. Both halves are checked: the dashes say "there was no entry",
            // and the armed value is the observer's coverage, which is the only thing that makes the
            // zero a reading.
            for (const column of numeric.concat(['scripts'])) {
                const cell = row.cells[at[column]];
                assert.equal(/^-+$/.test(plain(cell)), true, where + ': the `' + column + '` cell is `' +
                    cell + '`, but ' + capture.name + ' has no entry in this window, so that column must ' +
                    'be a dash. A number here would be a frame the capture does not contain, and the ' +
                    'document\'s "0 frames" row would be printing a reading of nothing');
            }
            const armedCell = row.cells[at.scriptEach];
            const match = /armedMs=([\d.]+)/.exec(plain(armedCell));
            assert.notEqual(match, null, where + ': the last cell of an empty row is `' + armedCell +
                '`, which does not carry `armedMs=`. That cell is where the empty row keeps the observer\'s ' +
                'coverage - the only evidence that the zero came from a listener and not from a window ' +
                'nobody watched');
            const tableArmed = Number(match[1]);
            const cellArmed = numberField(loaf.zeros[0].fields, 'armedMs', capture.name + ' frames=0',
                loaf.zeros[0].line);
            assert.equal(Math.abs(tableArmed - cellArmed) <= MS_TOL, true, where + ': the row says ' +
                '`armedMs=' + tableArmed + '` but ' + capture.name + '\'s count line says ' + cellArmed +
                '. The coverage the empty row rests on is that number, so a copy that drifts from the ' +
                'capture certifies a window nobody can check: ' + loaf.zeros[0].line);
            continue;
        }

        const entry = loaf.entries[0];
        const expected = {
            start: numberField(entry.fields, 'start', where, entry.line),
            duration: numberField(entry.fields, 'duration', where, entry.line),
            blocking: numberField(entry.fields, 'blocking', where, entry.line),
            beforeRender: numberField(entry.fields, 'beforeRender', where, entry.line),
            render: numberField(entry.fields, 'render', where, entry.line),
            styleLayout: numberField(entry.fields, 'styleLayout', where, entry.line),
            scriptMs: numberField(entry.fields, 'scriptMs', where, entry.line)
        };
        for (const column of numeric) {
            const cell = row.cells[at[column]];
            const got = cellNumber(row, column, cell, where);
            assert.equal(Math.abs(got - expected[column]) <= MS_TOL, true, where + ': the `' + column +
                '` cell is `' + cell + '` (' + got + ') but ' + capture.name + '\'s entry says ' +
                expected[column] + '. The table is a copy of the lines; this case re-derived every number ' +
                'from the capture, so a cell that disagrees is the table publishing a decomposition the ' +
                'engine did not make: ' + entry.line);
        }

        const scripts = cellNumber(row, 'scripts', row.cells[at.scripts], where);
        assert.equal(scripts, numberField(entry.fields, 'scripts', where, entry.line), where + ': the ' +
            '`scripts` cell is ' + scripts + ' but the entry counts ' + entry.fields.scripts + ' script(s): ' +
            entry.line);

        const tableEach = plain(row.cells[at.scriptEach]);
        const cellEach = plain(entry.fields.scriptEach);
        assert.equal(tableEach, cellEach, where + ': the `scriptEach` cell is `' + tableEach + '` but the ' +
            'entry says `' + cellEach + '`. This is the field that names WHICH code ran - DoD 2\'s answer ' +
            '("script, layout or style?") ends in a file name - so a copy of it that drifts is the one ' +
            'place a reader cannot check by arithmetic: ' + entry.line);

        // `where` is prose about two facts: which part the frame begins in, and which part it ends in.
        // Both are decidable from the lines this case already recomputed, so each claim the cell makes is
        // checked instead of the wording being trusted.
        const claims = plain(row.cells[at.where]).split(',').map((part) => part.trim()).filter(Boolean);
        assert.equal(claims.length, 2, where + ': the `where` cell is `' + plain(row.cells[at.where]) +
            '`, not a beginning and an ending. The document promises both halves ("A, ends in B"), and one ' +
            'half alone leaves "did it reach into C?" to be guessed');
        const start = expected.start;
        const end = r1(expected.start + expected.duration);
        const beginClaim = claims[0];
        const endClaim = claims[1];
        const beginOk = beginClaim === 'before A'
            ? start < capture.windowStart
            : beginClaim === 'A'
                ? start >= capture.windowStart && start < capture.aEnd
                : beginClaim === 'B'
                    ? start >= capture.aEnd && start < capture.cStart
                    : beginClaim === 'C'
                        ? start >= capture.cStart && start < capture.cEnd
                        : beginClaim === 'D' ? start >= capture.cEnd && start <= capture.treeRow : false;
        assert.equal(beginOk, true, where + ': the `where` cell begins `' + beginClaim + '`, but the entry ' +
            'starts at ' + start + ' (A is ' + capture.windowStart + '-' + capture.aEnd + ', B is ' +
            capture.aEnd + '-' + capture.cStart + ', C is ' + capture.cStart + '-' + capture.cEnd + ', D ' +
            'begins at ' + capture.cEnd + '). The document\'s claim is that every entry begins in A; this ' +
            'cell is where that claim is stated per run: ' + entry.line);
        const endOk = endClaim === 'ends in A'
            ? end <= r1(capture.aEnd + MS_TOL)
            : endClaim === 'ends in B'
                ? end > r1(capture.aEnd - MS_TOL) && end <= r1(capture.cStart + MS_TOL)
                : endClaim === 'ends in C'
                    ? end > r1(capture.cStart - MS_TOL) && end <= r1(capture.cEnd + MS_TOL)
                    : endClaim === 'ends in D'
                        ? end > r1(capture.cEnd - MS_TOL) && end <= r1(capture.treeRow + MS_TOL) : false;
        assert.equal(endOk, true, where + ': the `where` cell says `' + endClaim + '`, but the entry ends ' +
            'at ' + end + ' (' + expected.start + ' + ' + expected.duration + '). B ends where ' +
            WIDGETS_URL + ' answered, at ' + capture.cStart + ', and that is where C begins: a frame ending ' +
            'past it would be the entry inside C this case exists to rule out: ' + entry.line);
    }
});
