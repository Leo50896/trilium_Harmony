// Task: T-56 (job `resume-chunks`) — DoD item 3, `T-56 DoD item 3` in `docs/tasks/tasks.md` v5.
//
// What it proves, in one line: the timeline parser only GAINED two fields — `marks` and `markSpans` —
// so every capture taken before this job still parses to the same numbers it answered before and to
// EMPTY mark tables, while a capture taken after it reads the one declared mark,
// `app-chunks-fetched`, out of its own `[MEASURE-MARK]` line at its own value (1112.1 on `cold-1`).
//
// The DoD item it comes from, in its own words: "`marks` 与 `markSpans` 是新增字段；`PAGE_PHASES_VERSION`、
// `PAGE_PHASE_NAMES`、`PAGE_BOOT_CHAIN`、`SEGMENT_NAMES` 一字不改；`qa/T-02/page-boot.fixture.txt`（没有
// mark 行）仍解析且 `marks: []`。" The case list adds the two things that make that checkable: the four
// closed sets are compared against lists written down HERE, and the post-job capture is the real
// evidence file, whose mark value is read off its own line first and then required of the parser.
//
// Two deliberate choices, because "only added" is the kind of claim that passes by accident:
//
//   1. The four closed sets are LITERALS in this file. Comparing the parser's export with the
//      producer's export would be two modules agreeing with each other; a literal is a statement that
//      survives a rename in both of them. Each list was copied from the place a reader can check
//      without this case: the ten phase names and the four-name boot chain as they were written down
//      in `qa/T-02/page-phases-timeline.test.mjs` (job `page-boot`), the nine segment names as
//      `qa/T-54/case-13-artifact-strings.test.mjs` records them (job `boot-segments`), and all three
//      again in `qa/T-56/case-01-chunk-fetch-mark.test.mjs` before this case existed.
//   2. The mark's value is asserted BOTH ways: the number is written here (1112.1, read off
//      `docs/evidence/resume-chunks/cold-1.txt` by eye) and the file's own line is required to carry
//      that same number. A case that only re-derived the value from the file would agree with any
//      edit to the evidence; a case that only wrote the number would never notice the evidence moved.
//
// What this case cannot prove, and does not pretend to: `markSpans` has no content to judge today.
// `MARK_NAMES` holds one name, so there is no adjacent pair and the honest answer is an empty table.
// The meaning of a mark span — "the later mark minus the earlier one" — is not pinned by anything
// here; it is recorded as a gap for the job that declares a second mark (case list, gap 6).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
    PAGE_BOOT_CHAIN,
    PAGE_MARK_MARKER,
    PAGE_PHASE_NAMES,
    PAGE_PHASES_VERSION,
    SEGMENT_NAMES,
    parsePageTimeline
} from '../../entry/src/main/ets/core/page-phases.ts';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, '..', '..');

/** The capture taken BEFORE this job: one real cold start of `page-boot`, no mark line anywhere. */
const PRE_JOB_CAPTURE = join(repoRoot, 'qa', 'T-02', 'page-boot.fixture.txt');

/** The capture taken AFTER this job: `resume-chunks` cold start 1, with one `[MEASURE-MARK]` line. */
const EVIDENCE_CAPTURE = join(repoRoot, 'docs', 'evidence', 'resume-chunks', 'cold-1.txt');

/** The page every line of either capture names; the parser must carry it, not invent it. */
const PAGE = 'http://127.0.0.1:19281/index.html';

/**
 * The four things this task may not move, written down here so that a rename is RED and not a silent
 * skip. Sources, none of them this parser: the phase set and the boot chain as `qa/T-02/` fixed them
 * for job `page-boot`, the nine segments as `qa/T-54/` fixed them for job `boot-segments`.
 */
const EXPECTED_PARSE_VERSION = 1;
const EXPECTED_PHASE_NAMES = [
    'script-start', 'dom-ready', 'first-paint', 'first-contentful-paint', 'load-end', 'body-mobile',
    'first-tree-row', 'splash-hidden', 'db-open', 'upstream-mounted'
];
const EXPECTED_BOOT_CHAIN = ['load-end', 'body-mobile', 'first-tree-row', 'splash-hidden'];
const EXPECTED_SEGMENT_NAMES = [
    'splash-service-worker', 'splash-worker-modules', 'splash-sqlite', 'splash-database',
    'splash-core', 'splash-becca', 'splash-application', 'splash-interface', 'splash-notes'
];

/** The one declared mark, and the moment `cold-1.txt` records for it — read off the file by eye. */
const EXPECTED_MARK_NAME = 'app-chunks-fetched';
const EXPECTED_MARK_MS = 1112.1;

/**
 * What the pre-job capture answered BEFORE this job, and must still answer after it.
 *
 * Eight observed moments and two `state=absent reason=not-observable` phases, and the one derived
 * number quoted here (`load-end` 315.1 -> `first-tree-row` 1747.5 = 1432.4) is the number
 * `qa/T-02/page-phases-timeline.test.mjs` pins. If adding a mark channel had disturbed the phase
 * table at all, this is the number that would move.
 */
const PRE_JOB_OBSERVED = 8;
const PRE_JOB_ABSENT = 2;
const PRE_JOB_LOAD_END_TO_TREE_ROW_MS = 1432.4;

/** The non-empty lines of one capture, refusing a missing file by name. */
function linesOf(path) {
    assert.equal(existsSync(path), true, 'the capture is missing: ' + path);
    return readFileSync(path, 'utf8').split(/\r?\n/).filter((line) => line.length > 0);
}

/** One `k=v` field of a line, the same way the page writes it: space-delimited. */
function fieldOf(line, key) {
    for (const token of line.split(' ')) {
        if (token.startsWith(key + '=')) {
            return token.substring(key.length + 1);
        }
    }
    return '';
}

// ---------------------------------------------------------------------------------------------------
// 1. The fields nothing may move. DoD 3, first half.
// ---------------------------------------------------------------------------------------------------

test('DoD 3: the parser version and the three closed sets are exactly the ones written down here', () => {
    assert.equal(PAGE_PHASES_VERSION, EXPECTED_PARSE_VERSION,
        'the phase answer\'s version is what every capture already taken is read against; a mark line ' +
        'carries a version of its own (`MARK_ANSWER_VERSION`) precisely so this one does not have to move');

    assert.deepEqual(PAGE_PHASE_NAMES, EXPECTED_PHASE_NAMES,
        'the ten phase names are a closed set, in the producer\'s order, and adding a mark must not ' +
        'put a name into it: a capture with a mark line is not a capture with eleven phases');
    assert.deepEqual(PAGE_BOOT_CHAIN, EXPECTED_BOOT_CHAIN,
        'the four-name boot chain is what the earlier jobs measured spans over; a mark is not a member ' +
        'and a mark must not silently become one');
    assert.deepEqual(SEGMENT_NAMES, EXPECTED_SEGMENT_NAMES,
        'the nine segments are the splash status strings upstream writes; `app-chunks-fetched` comes ' +
        'from the browser\'s resource buffer and has no status string, so it is not a tenth segment');

    // A closed set is only closed if no name appears twice: a duplicate would make every "one line per
    // name" count in a report wrong while every name still looked present.
    for (const [label, names] of [['PAGE_PHASE_NAMES', PAGE_PHASE_NAMES],
        ['PAGE_BOOT_CHAIN', PAGE_BOOT_CHAIN], ['SEGMENT_NAMES', SEGMENT_NAMES]]) {
        assert.equal(new Set(names).size, names.length, label + ' must hold each name once');
    }
});

// ---------------------------------------------------------------------------------------------------
// 2. A capture taken before this job: same numbers, and EMPTY mark tables. DoD 3, second half.
// ---------------------------------------------------------------------------------------------------

test('DoD 3: the pre-job capture still parses whole and answers `marks: []` and an empty `markSpans`', () => {
    const lines = linesOf(PRE_JOB_CAPTURE);

    // The capture has to be what the case says it is, or the assertion below proves nothing: a capture
    // already holding a mark line would answer `marks: []` only if the parser ignored marks entirely.
    assert.equal(lines.some((line) => line.indexOf(PAGE_MARK_MARKER) >= 0), false,
        PRE_JOB_CAPTURE + ' must carry no ' + PAGE_MARK_MARKER + ' line - it was taken in the job ' +
        'before the mark channel existed');

    const old = parsePageTimeline(lines);

    // 2a. The two fields exist on every answer, and are arrays - never absent, never an object keyed
    //     by name. A caller that reads `timeline.marks` can rely on the field being there.
    assert.equal(Object.prototype.hasOwnProperty.call(old, 'marks'), true,
        '`marks` is a NEW field of the answer: a caller must find it, not test for it');
    assert.equal(Object.prototype.hasOwnProperty.call(old, 'markSpans'), true,
        '`markSpans` is the other new field, and it is answered for this capture too - with no spans');
    assert.equal(Array.isArray(old.marks), true, '`marks` is a list, and an empty one is still a list');
    assert.equal(Array.isArray(old.markSpans), true, '`markSpans` is a list, and an empty one is still a list');

    // 2b. ... and on a capture that never had a mark line they are EMPTY, not nine-fake-absences and
    //     not a placeholder. `[]` says "this capture was not watched for a mark"; a mark rendered as
    //     absent would claim it was, and that it observed nothing.
    assert.deepEqual(old.marks, [],
        'a capture taken before the mark channel must answer NO marks. Answering `absent` entries ' +
        'would claim this run watched for a moment nobody was recording');
    assert.deepEqual(old.markSpans, [],
        'and no spans between marks: with `[]` there is no pair to subtract');

    // 2c. The answer the earlier jobs got is untouched: this is the "only added" half that a removed
    //     or rewritten phase table would break while every mark assertion above still passed.
    assert.equal(old.phases.length, PRE_JOB_OBSERVED,
        'the pre-job capture had eight observed moments; adding a mark channel may not change that');
    assert.equal(old.absent.length, PRE_JOB_ABSENT,
        'and two phases the page reported `state=absent reason=not-observable`');
    assert.equal(old.loadEndToTreeRowMs, PRE_JOB_LOAD_END_TO_TREE_ROW_MS,
        'load-end (315.1) -> first-tree-row (1747.5) is 1432.4 on this capture, the number job ' +
        '`page-boot` pinned; a parser that re-read its own phase lines differently would move it');
});

// ---------------------------------------------------------------------------------------------------
// 3. A capture taken after this job: one mark, at the file's own value. DoD 3, the mark itself.
// ---------------------------------------------------------------------------------------------------

test('DoD 3: the post-job capture reads exactly one mark, `app-chunks-fetched` at 1112.1', () => {
    const lines = linesOf(EVIDENCE_CAPTURE);

    // 3a. The file says 1112.1. This is the half that keeps the literal above honest: if the evidence
    //     were re-taken at another value, this assertion reddens instead of the case quietly following.
    const markLines = lines.filter((line) => line.indexOf(PAGE_MARK_MARKER) >= 0);
    assert.equal(markLines.length, 1,
        'one declared mark means exactly one ' + PAGE_MARK_MARKER + ' line per capture, and this ' +
        'capture has ' + markLines.length);
    assert.equal(fieldOf(markLines[0], 'name'), EXPECTED_MARK_NAME,
        'the line names the mark this case is about');
    assert.equal(Number(fieldOf(markLines[0], 'ms')), EXPECTED_MARK_MS,
        'the evidence file\'s own line carries ms=' + fieldOf(markLines[0], 'ms') + ', and the value ' +
        'written into this case is ' + EXPECTED_MARK_MS + ' - the two must be the same number');

    // 3b. The parser reads that line into exactly one entry, with the capture's own moment.
    const timeline = parsePageTimeline(lines);
    assert.equal(Array.isArray(timeline.marks), true, '`marks` is a list on this answer too');
    assert.equal(timeline.marks.length, 1,
        'exactly one declared mark, so exactly one entry: ' + JSON.stringify(timeline.marks));
    assert.deepEqual(timeline.marks[0],
        { name: EXPECTED_MARK_NAME, ms: EXPECTED_MARK_MS, absentReason: '' },
        'the mark is a name plus the page-clock moment the line carries. `absentReason` is `\'\'` here: ' +
        'an absent mark carries its reason and no moment, and this run observed it');
    assert.equal(timeline.page, PAGE,
        'the answer names the page its lines are about, and a mark does not replace that');

    // 3c. `markSpans` exists on this answer and is empty - the honest answer, not a missing one. One
    //     declared mark has no adjacent pair, so there is no span; the two spans this job reports
    //     (`splash-application` -> mark, mark -> `splash-notes`) cross two channels and are computed
    //     by the report, which is why they are not in this table. The MEANING of a mark span is
    //     therefore not judged here - it is a recorded gap until a second mark is declared.
    assert.equal(Object.prototype.hasOwnProperty.call(timeline, 'markSpans'), true,
        '`markSpans` must exist on a capture WITH a mark as well as on one without');
    assert.deepEqual(timeline.markSpans, [],
        'with one declared mark there is no adjacent pair; an empty table is the answer, and a ' +
        'fabricated span of NO_SPAN_MS would read as "the marks did not line up"');
});
