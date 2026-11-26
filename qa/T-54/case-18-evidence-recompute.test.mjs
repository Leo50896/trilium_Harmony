// Task: T-54 (job boot-segments) — case 18 of the case list (`T-54-plan.md`).
//
// Traceability: `docs/tasks/tasks.md` v2, T-54's DoD 6, read through its `Corrections` block:
//   - "the sum of the two halves plus the endpoints MUST equal `load-end -> first-tree-row` (difference
//     <= 1 ms)" — the client half as THREE spans, per CRD 0001 (`splash-interface` is never written by
//     this app, so `splash-application -> splash-notes` is one span, not two);
//   - "a segment the run never reached is written as `state=absent reason=`", with no borrowed number;
//   - "the `phases=` count is the same number it was before" (`phases=9/10 absent=1` after the
//     correction; the absent phase is `upstream-mounted`);
//   - "out of band is reported as it came out": the two pre-job bands 633-698 ms and 700-1050 ms.
//
// Case 18, items 1-7 of the frozen list. It reads `docs/evidence/boot-segments/run-1..4.txt` and the
// `README.md` beside them, and nothing else: no product code, no parser. Every number below is
// recomputed from the raw `[MEASURE-SEGMENT]` / `[MEASURE-PHASE]` lines of each capture, so the
// committed page cannot agree with itself while disagreeing with the capture it claims to summarise.
//
// What it proves, in one line: the four committed cold starts are whitelist-clean, each carries the
// nine segment lines and eleven phase lines the job says it does, the state set is exactly
// `phases=9/10 absent=1`, the two unreached segments are written as absences and not as numbers, the
// seam plus the five database spans plus the three client spans reproduce
// `first-tree-row - load-end` within 1 ms, the two halves stay inside the pre-job bands, and the
// README tables are the raw lines to 0.1 ms.
//
// What it does NOT prove: that these four captures were really printed by a cold start on
// `8AZUT26915005580` (a log line carries no offline signature; `qa/gaps.md` G1 and the case list's
// "cannot test here" section say so), and that the packed bundle in this commit is the one that
// produced them. Those two are outside what any Node case on this machine can decide.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, '..', '..');
const EVIDENCE = join(repoRoot, 'docs', 'evidence', 'boot-segments');
const README_PATH = join(EVIDENCE, 'README.md');

/** The four captures DoD 6 asks to be committed, by the names the case list names. */
const RUN_FILES = ['run-1.txt', 'run-2.txt', 'run-3.txt', 'run-4.txt'];

/**
 * The whole whitelist: the five markers DoD 6 lets into a committed capture, and nothing else.
 * `[MEASURE-DIAG] gate open` is one exact string on purpose - a `[MEASURE-DIAG]` line of any other
 * shape is a line the filter was not supposed to keep.
 */
const WHITELIST = [
    ['[MEASURE-PHASE]', 'a phase line'],
    ['[MEASURE-SEGMENT]', 'a segment line'],
    ['[MEASURE-FETCH]', 'a fetch line'],
    ['[MEASURE-DIAG] gate open', 'the one diagnostic line'],
    ['[PROBE] page end', 'the probe line']
];

/** The seam before the first segment: `load-end` (a phase) to the first segment the page stamps. */
const SEAM = ['load-end', 'splash-worker-modules'];

/** The database half, five spans, ending on the phase `db-open` (the answer to `/bootstrap`). */
const DB_HALF = [
    ['splash-worker-modules', 'splash-sqlite'],
    ['splash-sqlite', 'splash-database'],
    ['splash-database', 'splash-core'],
    ['splash-core', 'splash-becca'],
    ['splash-becca', 'db-open']
];

/**
 * The client half, three spans (`Corrections`, CRD 0001): `splash-interface` is never reached on this
 * path, so the slot it would have cut is measured as the single joined span
 * `splash-application -> splash-notes`.
 */
const CLIENT_HALF = [
    ['db-open', 'splash-application'],
    ['splash-application', 'splash-notes'],
    ['splash-notes', 'first-tree-row']
];

/** The two segments every one of these four starts reports as not reached. */
const NEVER_REACHED = ['splash-service-worker', 'splash-interface'];

/** The two bands the previous job measured, which this observation must not have moved. */
const BAND_LOAD_END_TO_BODY_MOBILE = [633, 698];
const BAND_BODY_MOBILE_TO_FIRST_TREE_ROW = [700, 1050];

/** One decimal, the resolution the page writes. */
function round1(value) {
    return Math.round(value * 10) / 10;
}

/** The `k=v` fields of a line, read after the marker so the hilog header cannot be mistaken for one. */
function fieldsAfter(line, marker) {
    const at = line.indexOf(marker);
    const rest = at < 0 ? line : line.substring(at + marker.length);
    const out = {};
    for (const token of rest.trim().split(/\s+/)) {
        const equals = token.indexOf('=');
        if (equals > 0) {
            out[token.substring(0, equals)] = token.substring(equals + 1);
        }
    }
    return out;
}

/**
 * One capture, read into its moments. Every `[MEASURE-*]` line is counted, so a case about "eleven
 * phase lines" cannot be satisfied by a file that carries eleven lines of something else.
 */
function parseCapture(file) {
    const path = join(EVIDENCE, file);
    assert.equal(existsSync(path), true,
        'the capture ' + file + ' is missing from ' + EVIDENCE + '. T-54 DoD 6 asks for 3-5 cold starts ' +
        'committed beside their README; a case that quietly read three of four would report a table this ' +
        'job never measured');
    const text = readFileSync(path, 'utf8');
    const lines = text.split(/\r?\n/).filter((line) => line.trim().length > 0);
    const capture = {
        file,
        label: 'run ' + file.replace(/[^0-9]/g, ''),
        lines,
        counts: { phase: 0, segment: 0, fetch: 0, gate: 0, pageEnd: 0, summary: 0 },
        phases: new Map(),
        absentPhases: new Map(),
        segments: new Map(),
        absentSegments: new Map(),
        summary: null,
        unbranded: [],
        malformed: []
    };

    for (const line of lines) {
        const marker = WHITELIST.find(([needle]) => line.includes(needle));
        if (marker === undefined) {
            capture.unbranded.push(line.trim());
            continue;
        }
        if (marker[0] === '[MEASURE-PHASE]') {
            capture.counts.phase++;
            const fields = fieldsAfter(line, '[MEASURE-PHASE]');
            if (line.includes(' summary phases=')) {
                capture.counts.summary++;
                capture.summary = fields;
            } else if (typeof fields.phase !== 'string') {
                capture.malformed.push(line.trim());
            } else if (fields.ms !== undefined) {
                capture.phases.set(fields.phase, Number(fields.ms));
            } else if (fields.state === 'absent') {
                capture.absentPhases.set(fields.phase, fields.reason);
            } else {
                capture.malformed.push(line.trim());
            }
        } else if (marker[0] === '[MEASURE-SEGMENT]') {
            capture.counts.segment++;
            const fields = fieldsAfter(line, '[MEASURE-SEGMENT]');
            if (typeof fields.name !== 'string') {
                capture.malformed.push(line.trim());
            } else if (fields.ms !== undefined) {
                capture.segments.set(fields.name, Number(fields.ms));
            } else if (fields.state === 'absent') {
                capture.absentSegments.set(fields.name, fields.reason);
            } else {
                capture.malformed.push(line.trim());
            }
        } else if (marker[0] === '[MEASURE-FETCH]') {
            capture.counts.fetch++;
        } else if (marker[0] === '[MEASURE-DIAG] gate open') {
            capture.counts.gate++;
        } else {
            capture.counts.pageEnd++;
        }
    }
    return capture;
}

/** The captures, read once: read-only, so one instance is safe to share between the items. */
let cached = null;
function captures() {
    if (cached === null) {
        cached = RUN_FILES.map(parseCapture);
    }
    return cached;
}

/** The page clock reading of one name, whether the page stamped it as a phase or as a segment. */
function momentOf(run, name) {
    if (run.phases.has(name)) {
        return run.phases.get(name);
    }
    if (run.segments.has(name)) {
        return run.segments.get(name);
    }
    return undefined;
}

/** A moment this item needs, or a red that names the run, the item and the stretch left unmeasured. */
function requireMoment(run, name, item) {
    const value = momentOf(run, name);
    assert.equal(typeof value === 'number' && Number.isFinite(value), true,
        run.label + ': item ' + item + ' — `' + name + '` has no moment in ' + run.file + '. A stretch ' +
        'that is bounded by an absence cannot be added up, and skipping it would make a hole in the ' +
        'boot look like a measured step');
    return value;
}

/** `to - from`, to one decimal, in the page clock. */
function spanBetween(run, from, to, item) {
    return round1(requireMoment(run, to, item) - requireMoment(run, from, item));
}

/** The seam, the two halves, their sums, and the endpoint they must reproduce. */
function measure(run, item) {
    const seam = spanBetween(run, SEAM[0], SEAM[1], item);
    const database = DB_HALF.map(([from, to]) => {
        return { from, to, ms: spanBetween(run, from, to, item) };
    });
    const client = CLIENT_HALF.map(([from, to]) => {
        return { from, to, ms: spanBetween(run, from, to, item) };
    });
    const dbSum = round1(database.reduce((total, span) => total + span.ms, 0));
    const clientSum = round1(client.reduce((total, span) => total + span.ms, 0));
    const combined = round1(seam + dbSum + clientSum);
    const endpoint = round1(requireMoment(run, 'first-tree-row', item) -
        requireMoment(run, 'load-end', item));
    return {
        file: run.file,
        label: run.label,
        seam,
        database,
        client,
        dbSum,
        clientSum,
        combined,
        endpoint,
        difference: round1(combined - endpoint),
        detail: 'seam ' + seam + ' + database (' + database.map((span) => span.ms).join(' + ') + ' = ' +
            dbSum + ') + client (' + client.map((span) => span.ms).join(' + ') + ' = ' + clientSum + ')'
    };
}

// ---------------------------------------------------------------------------------------------------
// 1. The whitelist: five markers in, everything else out. DoD 6, "the filter lets only these lines in".
// ---------------------------------------------------------------------------------------------------

test('item 1: every line of every capture matches the five whitelisted markers', () => {
    for (const run of captures()) {
        assert.equal(run.lines.length > 0, true,
            run.label + ': item 1 — ' + run.file + ' holds no line at all. An empty capture would pass ' +
            'every count below with zero of everything, which is not a measurement');
        assert.deepEqual(run.unbranded, [],
            run.label + ': item 1 — ' + run.unbranded.length + ' line(s) of ' + run.file + ' match none ' +
            'of the five whitelisted markers (' + WHITELIST.map(([needle]) => needle).join(' , ') +
            '). The filter was supposed to drop every other line the device printed; a line that ' +
            'survived it belongs in the raw dump under the job folder, not in a committed capture. ' +
            'First offender: ' + JSON.stringify(run.unbranded[0]));
    }
});

// ---------------------------------------------------------------------------------------------------
// 2. The count of each kind of line. DoD 6: nine segments, eleven phase lines (ten names plus the
//    summary), one diagnostic line, one probe line.
// ---------------------------------------------------------------------------------------------------

test('item 2: each capture carries 9 segment lines, 11 phase lines, 1 gate line and 1 page-end line', () => {
    for (const run of captures()) {
        const counts = run.counts;
        assert.equal(counts.segment, 9,
            run.label + ': item 2 — ' + run.file + ' carries ' + counts.segment + ' `[MEASURE-SEGMENT]` ' +
            'line(s), not 9. The page writes one line per declared segment whatever the start reached; ' +
            'fewer means a dump lost a line, more means the buffer holds two loads');
        assert.equal(counts.phase, 11,
            run.label + ': item 2 — ' + run.file + ' carries ' + counts.phase + ' `[MEASURE-PHASE]` ' +
            'line(s), not 11 (ten names plus one summary)');
        assert.equal(counts.summary, 1,
            run.label + ': item 2 — ' + run.file + ' carries ' + counts.summary + ' summary line(s), not ' +
            '1. The eleven phase lines are ten named phases and one `summary phases=`');
        assert.equal(counts.gate, 1,
            run.label + ': item 2 — ' + run.file + ' carries ' + counts.gate +
            ' `[MEASURE-DIAG] gate open` line(s), not 1');
        assert.equal(counts.pageEnd, 1,
            run.label + ': item 2 — ' + run.file + ' carries ' + counts.pageEnd +
            ' `[PROBE] page end` line(s), not 1');
        assert.deepEqual(run.malformed, [],
            run.label + ': item 2 — ' + run.malformed.length + ' counted line(s) of ' + run.file + ' carry ' +
            'the marker but do not read back as a measurement (a phase without `phase=`, or a line with ' +
            'neither `ms=` nor `state=absent`). A line nobody can attribute is not a line the table can ' +
            'count. First offender: ' + JSON.stringify(run.malformed[0]));
    }
});

// ---------------------------------------------------------------------------------------------------
// 3. The equation. DoD 6, and the `Corrections` block's three-span client half.
//
//    The walk telescopes: every moment between `load-end` and `first-tree-row` is used as the end of one
//    span and the start of the next, so a capture that carries all ten moments reproduces its own
//    endpoint by construction. That is exactly why this item is worth running - it is the item that goes
//    red when one of the ten is missing, which is the shape a gap in the boot really takes. And it
//    restates the numbers: the seams and sums this case prints are computed here, not read from the
//    table, so item 7's comparison has something independent to compare against.
// ---------------------------------------------------------------------------------------------------

test('item 3: seam + five database spans + three client spans equal `first-tree-row - load-end` within 1 ms', () => {
    for (const run of captures()) {
        const measured = measure(run, '3');
        assert.equal(Math.abs(measured.difference) <= 1, true,
            run.label + ': item 3 — the pieces add up to ' + measured.combined + ' ms from `load-end` to ' +
            '`first-tree-row` (' + measured.detail + '), while `first-tree-row` - `load-end` is ' +
            measured.endpoint + ' ms in ' + run.file + ' (difference ' + measured.difference + ' ms, and ' +
            'the DoD allows 1 ms for rounding). A real gap means a stretch of the boot has no name, and ' +
            'the table would then be quoted as if it explained the whole start');
    }
});

// ---------------------------------------------------------------------------------------------------
// 4. The two absences. DoD 6: "a segment the run never reached is `state=absent reason=`", no number.
// ---------------------------------------------------------------------------------------------------

test('item 4: `splash-service-worker` and `splash-interface` are absences in every run, never numbers', () => {
    for (const run of captures()) {
        for (const name of NEVER_REACHED) {
            assert.equal(run.segments.has(name), false,
                run.label + ': item 4 — ' + name + ' carries a moment (' + run.segments.get(name) +
                ' ms) in ' + run.file + '. Upstream writes "Setting up offline support…" only while the ' +
                'page is not yet controlled, and "Building the interface…" never on this path, so a ' +
                'number here is a number somebody invented for a step that did not happen');
            assert.equal(run.absentSegments.get(name), 'not-reached',
                run.label + ': item 4 — ' + name + ' is not written as `state=absent reason=not-reached` ' +
                'in ' + run.file + ' (found reason ' + JSON.stringify(run.absentSegments.get(name)) +
                '). The reason slug is the whole difference between "not reached" and "the dump is short"');

            const line = run.lines.find((entry) => entry.includes('[MEASURE-SEGMENT]') &&
                entry.includes(' name=' + name + ' '));
            assert.notEqual(line, undefined,
                run.label + ': item 4 — ' + run.file + ' has no `[MEASURE-SEGMENT]` line for ' + name);
            assert.equal(line.includes(' ms='), false,
                run.label + ': item 4 — the ' + name + ' line of ' + run.file + ' carries a `ms=` ' +
                'beside its absence. A line that says both leaves the reader choosing which of the two ' +
                'the page meant. Line: ' + JSON.stringify(line.trim()));
        }

        // The absences are exactly those two: a third one is another step of the boot nobody measured,
        // and it would have to be argued in the table rather than pass quietly.
        assert.deepEqual([...run.absentSegments.keys()].sort(), [...NEVER_REACHED].sort(),
            run.label + ': item 4 — the absent segments of ' + run.file + ' are ' +
            JSON.stringify([...run.absentSegments.keys()].sort()) + ', not exactly ' +
            JSON.stringify([...NEVER_REACHED].sort()));
    }
});

// ---------------------------------------------------------------------------------------------------
// 5. The phase count. DoD 6 ("the `phases=` count is the same number it was before"), read as the
//    `Corrections` block fixed it: `phases=9/10 absent=1`, and the one absent phase is
//    `upstream-mounted`. The ten-name set itself is case 19's item, not this one.
// ---------------------------------------------------------------------------------------------------

test('item 5: every summary line says `phases=9/10 absent=1`, and only `upstream-mounted` is absent', () => {
    for (const run of captures()) {
        assert.notEqual(run.summary, null,
            run.label + ': item 5 — ' + run.file + ' has no `summary phases=` line, so the load reports ' +
            'no phase count at all');
        assert.equal(run.summary.phases, '9/10',
            run.label + ': item 5 — the summary of ' + run.file + ' says `phases=' +
            run.summary.phases + '`. The unchanged count is `9/10` (ten declared phases, nine observed); ' +
            'the DoD\'s original `10/10` was corrected by CRD 0001 precisely because it contradicts the ' +
            'one phase upstream never publishes');
        assert.equal(run.summary.absent, '1',
            run.label + ': item 5 — the summary of ' + run.file + ' says `absent=' + run.summary.absent +
            '`, not `absent=1`');

        const absent = [...run.absentPhases.keys()].sort();
        assert.deepEqual(absent, ['upstream-mounted'],
            run.label + ': item 5 — the absent phases of ' + run.file + ' are ' + JSON.stringify(absent) +
            ', not exactly ["upstream-mounted"]. A phase that was there before and is absent now is a ' +
            'changed phase set, and `phases=9/10` would then be counting a different nine');
        assert.equal(run.absentPhases.get('upstream-mounted'), 'not-observable',
            run.label + ': item 5 — `upstream-mounted` is absent with reason ' +
            JSON.stringify(run.absentPhases.get('upstream-mounted')) + ' in ' + run.file +
            ', not `not-observable`');
        assert.equal(absent.length, Number(run.summary.absent),
            run.label + ': item 5 — the summary of ' + run.file + ' counts ' + run.summary.absent +
            ' absent phase(s), and ' + absent.length + ' phase line(s) say `state=absent`');
    }
});

// ---------------------------------------------------------------------------------------------------
// 6. The bands. DoD 6: `load-end -> body-mobile` stays in 633-698 ms and `body-mobile ->
//    first-tree-row` in 700-1050 ms; "out of band is reported as it came out", which for a case means:
//    red, and the number printed rather than rounded into the band.
// ---------------------------------------------------------------------------------------------------

/** One band check, with the run, the item and the real number in the message. */
function assertInBand(run, from, to, [low, high], item) {
    const ms = spanBetween(run, from, to, item);
    assert.equal(ms >= low && ms <= high, true,
        run.label + ': item ' + item + ' — `' + from + '` -> `' + to + '` measures ' + ms + ' ms in ' +
        run.file + ', outside the band ' + low + '-' + high + ' ms the previous job measured. This job ' +
        'adds one observer over one text node and nine callbacks, so a start outside the band is either ' +
        'noise on the device or this observation\'s own cost - either way it is reported as it came ' +
        'out, not rounded into place');
    return ms;
}

test('item 6: both halves of the boot are still inside the bands the previous job measured', () => {
    for (const run of captures()) {
        assertInBand(run, 'load-end', 'body-mobile', BAND_LOAD_END_TO_BODY_MOBILE, '6');
        assertInBand(run, 'body-mobile', 'first-tree-row', BAND_BODY_MOBILE_TO_FIRST_TREE_ROW, '6');
    }
});

// ---------------------------------------------------------------------------------------------------
// 7. The committed page against the raw lines. DoD 6: the table and the captures in the repository must
//    be the same reading, to one decimal, or the page a reader is handed has quietly left the evidence.
// ---------------------------------------------------------------------------------------------------

/**
 * One markdown table, read from under its heading. Dashes are dropped, the header row is dropped, and
 * every other `|`-line is a row of cells - so a table that gained or lost a column is caught by the
 * comparisons below rather than by a parser that guessed.
 */
function markdownTable(markdown, heading) {
    const lines = markdown.split(/\r?\n/);
    const at = lines.findIndex((line) => line.trim() === heading);
    assert.notEqual(at, -1,
        'README.md has no `' + heading + '` section. That section is the page a reader is handed for ' +
        'this job; without it there is no committed table to hold against the raw lines (item 7)');
    const rows = [];
    let header = false;
    let separator = false;
    for (let index = at + 1; index < lines.length; index++) {
        const line = lines[index].trim();
        if (!line.startsWith('|')) {
            if (header || rows.length > 0) {
                break;
            }
            continue;
        }
        const cells = line.replace(/^\|/, '').replace(/\|$/, '').split('|').map((cell) => cell.trim());
        if (cells.every((cell) => /^:?-{3,}:?$/.test(cell))) {
            separator = true;
            continue;
        }
        if (!header) {
            header = true;
            continue;
        }
        if (separator) {
            rows.push(cells);
        }
    }
    assert.equal(rows.length > 0, true,
        'the `' + heading + '` section of README.md holds no table row at all');
    return rows;
}

/** A cell without its emphasis or its code marks, so `**619.4**` and `` `619.4` `` read as numbers. */
function cellText(cell) {
    return cell.replace(/\*\*/g, '').replace(/`/g, '').trim();
}

/** The one row of a table whose first cell starts with `prefix`. */
function rowWith(rows, prefix, where) {
    const found = rows.filter((cells) => cellText(cells[0]).startsWith(prefix));
    assert.equal(found.length, 1,
        where + ': expected exactly one row whose first cell starts with "' + prefix + '", found ' +
        found.length + '. The rows there are: ' +
        JSON.stringify(rows.map((cells) => cellText(cells[0]))));
    return found[0];
}

/** A cell as a number, or a red that quotes what the page actually printed. */
function printedNumber(cell, where) {
    const text = cellText(cell);
    const value = Number(text);
    assert.equal(Number.isFinite(value), true,
        where + ' reads ' + JSON.stringify(text) + ', which is not a number. A cell an absence or a word ' +
        'landed in cannot be compared with a recomputed millisecond');
    return value;
}

test('item 7: the two README tables are the raw lines, to one decimal', () => {
    assert.equal(existsSync(README_PATH), true,
        'the page that ships with the captures is missing: ' + README_PATH + '. The evidence folder is ' +
        'committed as the captures AND the table, and a reader gets the table');
    const markdown = readFileSync(README_PATH, 'utf8');
    const halves = markdownTable(markdown, '## The two halves');
    const pieces = markdownTable(markdown, '## Do the pieces add up?');
    const recomputed = captures().map((run) => measure(run, '7'));

    // Both tables address one capture per column (or per row): four of each, in run order.
    const rows = [
        ['load-end -> splash-worker-modules', (measured) => measured.seam],
        ['splash-worker-modules -> splash-sqlite', (measured) => measured.database[0].ms],
        ['splash-sqlite -> splash-database', (measured) => measured.database[1].ms],
        ['splash-database -> splash-core', (measured) => measured.database[2].ms],
        ['splash-core -> splash-becca', (measured) => measured.database[3].ms],
        ['splash-becca -> db-open', (measured) => measured.database[4].ms],
        ['database half, sum of the five', (measured) => measured.dbSum],
        ['db-open -> splash-application', (measured) => measured.client[0].ms],
        ['splash-application -> splash-notes', (measured) => measured.client[1].ms],
        ['splash-notes -> first-tree-row', (measured) => measured.client[2].ms],
        ['client half, sum of the three observed', (measured) => measured.clientSum]
    ];

    for (const [prefix, pick] of rows) {
        const row = rowWith(halves, prefix, 'README.md `## The two halves`');
        assert.equal(row.length, 5,
            'README.md `## The two halves`, row "' + prefix + '": expected one label and four run columns, ' +
            'found ' + row.length + ' cell(s)');
        for (let index = 0; index < recomputed.length; index++) {
            const where = 'README.md `## The two halves`, row "' + prefix + '", column run ' + (index + 1);
            const printed = printedNumber(row[index + 1], where);
            const mine = pick(recomputed[index]);
            assert.equal(Math.abs(printed - mine) <= 0.1, true,
                recomputed[index].label + ': item 7 — ' + where + ' says ' + printed + ' ms, and the raw ' +
                '`[MEASURE-SEGMENT]` / `[MEASURE-PHASE]` lines of ' + recomputed[index].file + ' give ' +
                mine + ' ms. The table a reader is handed has to be the capture, to one decimal');
        }
    }

    // The joined interface slot is written as an absence in every column: there is no number to compare,
    // and a table that grew one would be reporting a step the capture says never happened.
    const interfaceRow = rowWith(halves, 'splash-application -> splash-interface',
        'README.md `## The two halves`');
    for (let index = 1; index < interfaceRow.length; index++) {
        assert.equal(cellText(interfaceRow[index]), 'absent',
            'README.md `## The two halves`, row "splash-application -> splash-interface", column run ' +
            (index) + ' reads ' + JSON.stringify(cellText(interfaceRow[index])) + '. `splash-interface` is ' +
            'absent in all four captures (item 4), so the page has to say absent there too');
    }

    // The endpoint table: one row per capture, in order, with the sum, the endpoint and the difference.
    assert.equal(pieces.length, recomputed.length,
        'README.md `## Do the pieces add up?` holds ' + pieces.length + ' row(s) for ' +
        recomputed.length + ' capture(s)');
    for (let index = 0; index < recomputed.length; index++) {
        const row = pieces[index];
        assert.equal(row.length, 4,
            'README.md `## Do the pieces add up?`, row ' + (index + 1) + ': expected a run label and three ' +
            'columns, found ' + row.length + ' cell(s)');
        assert.equal(cellText(row[0]), String(index + 1),
            'README.md `## Do the pieces add up?` row ' + (index + 1) + ' is labelled ' +
            JSON.stringify(cellText(row[0])) + ', so the rows are no longer one per run in run order');
        const where = 'README.md `## Do the pieces add up?`, row ' + (index + 1);
        const printedSum = printedNumber(row[1], where + ', "sum of the pieces"');
        const printedEndpoint = printedNumber(row[2], where + ', "`load-end -> first-tree-row`"');
        const printedDifference = printedNumber(row[3], where + ', "difference"');
        const mine = recomputed[index];
        assert.equal(Math.abs(printedSum - mine.combined) <= 0.1, true,
            mine.label + ': item 7 — ' + where + ' says the pieces add up to ' + printedSum + ' ms, and ' +
            'they add up to ' + mine.combined + ' ms (' + mine.detail + ') in ' + mine.file);
        assert.equal(Math.abs(printedEndpoint - mine.endpoint) <= 0.1, true,
            mine.label + ': item 7 — ' + where + ' says `load-end -> first-tree-row` is ' +
            printedEndpoint + ' ms, and the lines give ' + mine.endpoint + ' ms in ' + mine.file);
        assert.equal(Math.abs(printedDifference - mine.difference) <= 0.1, true,
            mine.label + ': item 7 — ' + where + ' says the difference is ' + printedDifference +
            ' ms, and it is ' + mine.difference + ' ms in ' + mine.file);
        assert.equal(Math.abs(mine.difference) <= 1, true,
            mine.label + ': item 7 — the difference recomputed from the lines is ' + mine.difference +
            ' ms, over the 1 ms DoD 6 allows, in ' + mine.file);
    }
});
