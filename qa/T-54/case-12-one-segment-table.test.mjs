// Task: T-54 (job boot-segments) — QA case 12 of the round's plan, `<job folder>/T-54-plan.md`.
//
// Traceability: `docs/tasks/tasks.md` v2, T-54's DoD item 2 — "九个段，一名一串": splash-service-worker /
//   splash-worker-modules / splash-sqlite / splash-database / splash-core / splash-becca /
//   splash-application / splash-interface / splash-notes, "对应 PRD §1 那张表的九条状态串。影射表只写在
//   一个地方（一张表，不散在代码里），九条串逐条不同".
//
// What this case proves, in the four parts the plan names:
//
//   (i)   the overlay declares exactly nine segment entries, and their names are the DoD's nine names,
//         character for character, in the order of PRD v2 §1's table (a name set that matches while the
//         order does not would silently reorder the table the report is read in);
//   (ii)  every entry's status string is the one PRD v2 §1 maps to that segment, character for
//         character — including the ellipsis, which is U+2026 (`…`) and not three full stops;
//   (iii) the nine status strings are pairwise different (`new Set(...).size === 9`), because one splash
//         text would otherwise mark two segments at once and every millisecond there would be counted
//         twice;
//   (iv)  the nine pairs sit in ONE array literal, and each of the nine status strings is spelled exactly
//         once in the whole file — a second copy elsewhere is a second place to forget when upstream
//         rewords a word of one of them, so the second occurrence is named with its segment and line.
//
// Where the nine expected pairs come from — and this is the point of the case:
//
//   `docs/design/prd-2026-11-25-boot-segments.md` v2 §1, the nine-row table (`段名` / `上游闪屏的状态串`),
//   transcribed by hand into EXPECTED below. NOT read from the overlay at run time, and not copied out of
//   `compatibility/overlay/standalone/95-page-phases.js`: a case that takes its expectations from the code
//   it measures proves only that the code agrees with itself. This one asks whether the code still says
//   what the document says. The document lives in the job's docs home and disappears with the job, so the
//   nine pairs are written out here — as literals, one per row, in that table's row order — which is also
//   why this case keeps working after the job folder is gone.
//
// Making it go red on purpose, without writing in the repository: copy the overlay to a throwaway folder
// and point QA_T54_SEGMENT_OVERLAY at the copy. The copy is the only file read and imported, so a broken
// `…` in it is a red that names the segment, and the repository is never touched. Unset (the normal run)
// it reads the repository's own overlay.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, '..', '..');
const OVERLAY_FILE = '95-page-phases.js';
const REPO_OVERLAY = join(repoRoot, 'compatibility', 'overlay', 'standalone', OVERLAY_FILE);

/** The overlay this case reads: the repository's own, unless a throwaway copy is named. */
const OVERLAY_PATH = process.env.QA_T54_SEGMENT_OVERLAY
    ? resolve(process.env.QA_T54_SEGMENT_OVERLAY)
    : REPO_OVERLAY;

/**
 * The nine segments of PRD v2 §1, in that table's row order: the name the DoD lists, and the upstream
 * splash status string that marks the moment the segment STARTED.
 *
 * Row by row, from `docs/design/prd-2026-11-25-boot-segments.md` v2 §1 — the authority this case holds
 * the overlay to. The trailing ellipsis of each one is U+2026, one character.
 */
const EXPECTED = [
    { name: 'splash-service-worker', status: 'Setting up offline support…' },
    { name: 'splash-worker-modules', status: 'Starting up…' },
    { name: 'splash-sqlite', status: 'Loading the database engine…' },
    { name: 'splash-database', status: 'Opening the database…' },
    { name: 'splash-core', status: 'Loading Trilium…' },
    { name: 'splash-becca', status: 'Reading your notes…' },
    { name: 'splash-application', status: 'Loading the application…' },
    { name: 'splash-interface', status: 'Building the interface…' },
    { name: 'splash-notes', status: 'Loading the note tree…' }
];

/** The one character an ellipsis may be, and the one it may not be replaced by. */
const ELLIPSIS = '\u2026';

/** One string as a message can carry it: quoted, and with the code points of its last three characters. */
function spell(text) {
    const chars = Array.from(String(text));
    const tail = chars.slice(-3)
        .map((ch) => 'U+' + ch.codePointAt(0).toString(16).toUpperCase().padStart(4, '0'))
        .join(' ');
    return JSON.stringify(String(text)) + ' (ends with ' + tail + '; ' + chars.length + ' chars)';
}

/** The 1-based line of one index in a text. */
function lineOf(text, index) {
    let line = 1;
    for (let at = 0; at < index; at++) {
        if (text.charCodeAt(at) === 10) {
            line++;
        }
    }
    return line;
}

/** Every line a literal occurs on, so "spelled twice" can point at both places. */
function linesWhere(text, needle) {
    const out = [];
    let at = text.indexOf(needle);
    while (at >= 0) {
        out.push(lineOf(text, at));
        at = text.indexOf(needle, at + needle.length);
    }
    return out;
}

/** The index of the quote closing the string that opens at `from`, or -1. */
function quoteEnd(text, from) {
    const quote = text[from];
    let at = from + 1;
    while (at < text.length) {
        const ch = text[at];
        if (ch === '\\') {
            at += 2;
            continue;
        }
        if (ch === quote) {
            return at;
        }
        at++;
    }
    return -1;
}

/** The index just past a comment starting at `at`, or -1 when there is no comment at `at`. */
function skipComment(text, at) {
    if (text[at] !== '/' || at + 1 >= text.length) {
        return -1;
    }
    if (text[at + 1] === '/') {
        const end = text.indexOf('\n', at);
        return end < 0 ? text.length : end + 1;
    }
    if (text[at + 1] === '*') {
        const end = text.indexOf('*/', at + 2);
        return end < 0 ? text.length : end + 2;
    }
    return -1;
}

/**
 * The index of the bracket closing the one that opens at `open`, counting strings and comments as opaque.
 *
 * Written out rather than done with a regular expression because the thing being counted is a literal
 * that may hold quotes, commas and braces: a `[\s\S]*?\]` would stop at the first `]` inside a string and
 * quietly hand back half a table.
 */
function scanToClose(text, open) {
    const stack = [];
    let at = open;
    while (at < text.length) {
        const ch = text[at];
        const afterComment = skipComment(text, at);
        if (afterComment >= 0) {
            at = afterComment;
            continue;
        }
        if (ch === '\'' || ch === '"' || ch === '`') {
            const end = quoteEnd(text, at);
            if (end < 0) {
                return -1;
            }
            at = end + 1;
            continue;
        }
        if (ch === '[' || ch === '{' || ch === '(') {
            stack.push(ch);
            at++;
            continue;
        }
        if (ch === ']' || ch === '}' || ch === ')') {
            stack.pop();
            if (stack.length === 0) {
                return at;
            }
            at++;
            continue;
        }
        at++;
    }
    return -1;
}

/** The `{ ... }` groups directly inside an array literal's body, as text. */
function entryTextsOf(body) {
    const out = [];
    let at = 0;
    while (at < body.length) {
        const afterComment = skipComment(body, at);
        if (afterComment >= 0) {
            at = afterComment;
            continue;
        }
        const ch = body[at];
        if (ch === '\'' || ch === '"' || ch === '`') {
            const end = quoteEnd(body, at);
            at = end < 0 ? body.length : end + 1;
            continue;
        }
        if (ch === '{') {
            const end = scanToClose(body, at);
            if (end < 0) {
                return out;
            }
            out.push(body.slice(at, end + 1));
            at = end + 1;
            continue;
        }
        at++;
    }
    return out;
}

/** One string-valued field of an entry, or `null` when the field is missing or is not a quoted literal. */
function literalFieldOf(entryText, key) {
    const match = new RegExp('\\b' + key + '\\s*:\\s*([\'"])([^\'"]*)\\1').exec(entryText);
    return match === null ? null : match[2];
}

/**
 * The table read out of the overlay's source: where the literal is, and the entries in it.
 *
 * Everything this case asserts about the shape (one literal, nine entries, each string spelled once) needs
 * the source TEXT, not the imported object: the imported table is what the module happens to export, while
 * the requirement is about how many places in the file spell the strings out.
 */
let cached = null;
function readTable() {
    if (cached !== null) {
        return cached;
    }
    assert.equal(existsSync(OVERLAY_PATH), true,
        'the overlay is missing: ' + OVERLAY_PATH + '. It is the whole page side of T-54 - without it no ' +
        'segment is observed and there is no table to read');

    const text = readFileSync(OVERLAY_PATH, 'utf8');
    const declared = [...text.matchAll(/SEGMENT_TABLE\s*=\s*\[/g)];
    assert.equal(declared.length, 1,
        'the file assigns an array to SEGMENT_TABLE ' + declared.length + ' time(s)' +
        (declared.length === 0 ? '' : ' (lines ' + declared.map((hit) => lineOf(text, hit.index)).join(', ') + ')') +
        ' and there must be exactly one. Two assignments are two tables: the one a reader checks is then ' +
        'not necessarily the one the page uses, and the nine status strings would have to be kept in step ' +
        'in two places');

    const literalOpen = declared[0].index + declared[0][0].length - 1;
    const literalClose = scanToClose(text, literalOpen);
    assert.notEqual(literalClose, -1,
        'the SEGMENT_TABLE array literal that opens on line ' + lineOf(text, literalOpen) +
        ' never closes: the file cannot be read as JavaScript, so nothing about its table can be checked');

    const body = text.slice(literalOpen + 1, literalClose);
    const entries = entryTextsOf(body).map((entryText, index) => ({
        index: index + 1,
        text: entryText,
        name: literalFieldOf(entryText, 'name'),
        status: literalFieldOf(entryText, 'status')
    }));

    cached = { text, literalOpen, literalClose, entries };
    return cached;
}

// ---------------------------------------------------------------------------------------------------
// 0. The exam's own guard: the nine pairs above are the shape the document describes.
//    A transcription that lost a character, or nine strings that are not nine, would make every
//    assertion below measure the wrong thing - so it is asserted once, before anything is measured.
// ---------------------------------------------------------------------------------------------------

test('the expected table is nine distinct pairs, each status ending in one U+2026', () => {
    assert.equal(EXPECTED.length, 9, 'the plan and PRD 1 both say nine segments');

    const names = EXPECTED.map((entry) => entry.name);
    const statuses = EXPECTED.map((entry) => entry.status);
    assert.equal(new Set(names).size, 9, 'two expected names are the same: ' + names.join(', '));
    assert.equal(new Set(statuses).size, 9, 'two expected status strings are the same: ' + statuses.join(' | '));

    for (const entry of EXPECTED) {
        assert.equal(entry.status.endsWith(ELLIPSIS), true,
            'the expected status string of ' + entry.name + ' does not end with U+2026: ' + spell(entry.status) +
            '. Every row of PRD 1 ends in the single character `…`; a transcription with three full stops ' +
            'would make this case demand the wrong text');
        assert.equal(entry.status.includes('...'), false,
            'the expected status string of ' + entry.name + ' contains three full stops: ' + spell(entry.status));
    }
});

// ---------------------------------------------------------------------------------------------------
// 1. (i) Nine entries, the DoD's nine names, PRD 1's order.
// ---------------------------------------------------------------------------------------------------

test('DoD 2 (i): the one table holds exactly nine entries, named as the DoD names them, in PRD 1 order', () => {
    const table = readTable();

    assert.equal(table.entries.length, 9,
        'the SEGMENT_TABLE literal on line ' + lineOf(table.text, table.literalOpen) + ' holds ' +
        table.entries.length + ' entr' + (table.entries.length === 1 ? 'y' : 'ies') + ', not nine' +
        (table.entries.length === 0 ? '' : ': ' + table.entries.map((entry) => String(entry.name)).join(', ')) +
        '. Nine is the number the table can be read against: the report the task produces has one row per ' +
        'declared segment, so a tenth entry is a row nobody named and a missing one is a step with no name');

    for (let index = 0; index < EXPECTED.length; index++) {
        const want = EXPECTED[index];
        const got = table.entries[index];
        assert.notEqual(got, undefined,
            'the table has no entry ' + (index + 1) + ', where PRD 1 has ' + want.name);
        assert.equal(got.name, want.name,
            'entry ' + (index + 1) + ' of the table is named ' + spell(got.name) + ', and PRD 1 row ' +
            (index + 1) + ' names it ' + spell(want.name) + '. The names are not a set to be matched in any ' +
            'order: the table is read top to bottom as the order the segments happen in, so a reordered ' +
            'table reorders the report');
        // A name the case cannot read at all is a different failure from a wrong name, and it has to say so.
        assert.equal(literalFieldOf(got.text, 'name') !== null, true,
            'entry ' + (index + 1) + ' has no quoted `name` field: ' + got.text + '. A name built at run ' +
            'time is a name no reader of this file can check against the document');
    }

    // And the other direction: a tenth entry would be caught by the count, a renamed one by the loops above,
    // but a name that is in the table and not in the document is caught by comparing the two lists whole.
    assert.deepEqual(table.entries.map((entry) => entry.name), EXPECTED.map((entry) => entry.name),
        'the table\'s names, in order, must be the nine names PRD 1 and the DoD list');
});

// ---------------------------------------------------------------------------------------------------
// 2. (ii) Every status string is the document's, character for character.
// ---------------------------------------------------------------------------------------------------

test('DoD 2 (ii): every entry\'s status string is PRD 1\'s text for that segment, character for character', () => {
    const table = readTable();

    for (let index = 0; index < EXPECTED.length; index++) {
        const want = EXPECTED[index];
        const got = table.entries[index];
        if (got === undefined) {
            assert.fail('the table has no entry ' + (index + 1) + ' (' + want.name + '), so its status ' +
                'string cannot be the document\'s');
        }
        assert.equal(got.status !== null, true,
            'entry ' + (index + 1) + ' (' + want.name + ') has no quoted `status` field: ' + got.text +
            '. The status string must be spelled out inside the table; built at run time, it is a text ' +
            'nobody can compare against the splash string upstream writes');
        assert.equal(got.status, want.status,
            'entry ' + (index + 1) + ' (' + want.name + '): the table maps it to ' + spell(got.status) +
            ', and PRD 1\'s row for that segment carries ' + spell(want.status) + '. The table is the only ' +
            'thing that decides which step a splash text belongs to, so a string that has drifted re-points ' +
            'a real measurement at another segment - or at none - and nothing in the report would say so');
    }
});

// ---------------------------------------------------------------------------------------------------
// 3. (iii) Nine strings, nine different strings.
// ---------------------------------------------------------------------------------------------------

test('DoD 2 (iii): the nine status strings are pairwise different', () => {
    const table = readTable();
    const statuses = table.entries.map((entry) => entry.status);

    for (let left = 0; left < statuses.length; left++) {
        for (let right = left + 1; right < statuses.length; right++) {
            assert.notEqual(statuses[left], statuses[right],
                'entries ' + (left + 1) + ' (' + table.entries[left].name + ') and ' + (right + 1) + ' (' +
                table.entries[right].name + ') map to the same status string ' + spell(statuses[left]) +
                '. One splash text would then mark both segments at the same moment: one of the two rows ' +
                'in the report would be a copy of the other, and the half they sit in would be counted twice');
        }
    }
    assert.equal(new Set(statuses).size, 9,
        'the nine status strings must be nine different strings; there are ' +
        new Set(statuses).size + ' different ones');
});

// ---------------------------------------------------------------------------------------------------
// 4. (iv) One literal, and each of the nine strings spelled exactly once in the file.
// ---------------------------------------------------------------------------------------------------

test('DoD 2 (iv): the nine pairs are in one array literal, and each status is spelled exactly once in the file', () => {
    const table = readTable();
    const where = 'the SEGMENT_TABLE literal (lines ' + lineOf(table.text, table.literalOpen) + '-' +
        lineOf(table.text, table.literalClose) + ')';

    for (const want of EXPECTED) {
        const lines = linesWhere(table.text, want.status);
        assert.equal(lines.length, 1,
            'the status string of ' + want.name + ', ' + spell(want.status) + ', is spelled ' + lines.length +
            ' time(s) in ' + OVERLAY_FILE + ' (lines ' + lines.join(', ') + ') and must be spelled exactly ' +
            'once, inside ' + where + '. A second copy - in a call site, in another table, or in a guard - ' +
            'is a second place to forget the day upstream rewords that string: the copy the page really ' +
            'compares against would stop matching while the table still looked right');

        // The one occurrence has to be the one inside the table: a string spelled once but somewhere else
        // would leave this entry's status in the table computed rather than written.
        const at = table.text.indexOf(want.status);
        assert.equal(at > table.literalOpen && at < table.literalClose, true,
            'the only occurrence of ' + want.name + '\'s status string is on line ' + lineOf(table.text, at) +
            ', OUTSIDE ' + where + '. The entry\'s status must be written inside the one table; a string ' +
            'that is "in one place" only because it lives at a constant the table refers to has moved the ' +
            'map\'s spelling out of the map');
    }
});

// ---------------------------------------------------------------------------------------------------
// 5. The literal read above is the table the module hands the page.
//    Everything before this point would be a statement about a text; this is what ties that text to the
//    table `install()` passes to the recorder, so a decoy literal cannot satisfy the case.
// ---------------------------------------------------------------------------------------------------

test('DoD 2: the literal read above is the table the module exports and the page uses', async () => {
    const table = readTable();
    const page = await import(pathToFileURL(OVERLAY_PATH).href + '?case=one-segment-table');

    assert.equal(Array.isArray(page.SEGMENT_TABLE), true,
        OVERLAY_FILE + ' must export SEGMENT_TABLE: the nine segments and the nine status strings they are ' +
        'cut by have to live in one readable table, not be spelled out where each is used');
    assert.deepEqual(
        page.SEGMENT_TABLE.map((entry) => [entry.name, entry.status]),
        table.entries.map((entry) => [entry.name, entry.status]),
        'the table the module exports is not the table its source spells out on lines ' +
        lineOf(table.text, table.literalOpen) + '-' + lineOf(table.text, table.literalClose) + '. One of ' +
        'the two is not what the page records with, and the source text is the one a reviewer reads');
    assert.deepEqual(page.SEGMENT_TABLE.map((entry) => [entry.name, entry.status]),
        EXPECTED.map((entry) => [entry.name, entry.status]),
        'the exported table must be PRD 1\'s nine pairs, in PRD 1\'s order');
});
