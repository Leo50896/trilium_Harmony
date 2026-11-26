// Task: T-54 (job boot-segments) — the capture taken BEFORE this job must read back exactly as it did.
//
// Traceability: `docs/tasks/tasks.md` v2, T-54's DoD 5 — "`page-phases.ts` reads out `segments` and
//   `segmentSpans`; `PAGE_PHASES_VERSION` is still 1 and `SPANS` / `PAGE_PHASE_NAMES` are unchanged,
//   word for word; `qa/T-02/page-boot.fixture.txt` (no segment line) still parses, and answers
//   `segments: []` with `spans` item-by-item as before."
//
// What this proves, in one line: the old capture still parses, its segment answer is an EMPTY LIST
// (not `undefined`, not `[null]`), and every phase, span and total it answers is the PRE-CHANGE
// literal — copied out of `qa/T-02/page-phases-timeline.test.mjs` and NOT recomputed here.
//
// Why the numbers are literals copied from that other case instead of being derived from the parser:
// a case that recomputed `spans` from `phases` would agree with ANY parser, because it would be
// asking the parser to confirm the parser. The question this case asks is a different one — "did the
// answer move?" — so the expected values have to come from outside the code under test. They come
// from one place only: the case that read them off the device by hand before this job started. If
// those literals ever move, the last test here goes red on purpose, so this copy cannot drift in
// silence.
//
// What this case does NOT prove: that a capture WITH segment lines is read correctly (that is
// `qa/T-54/case-01-segments.test.mjs`, the new capture), and that the segments actually measured on
// the phone add up (that is a device table, not a case). It also cannot prove the two halves are
// unchanged on the device — it proves the PARSER answers the old bytes the same way it did.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import * as parser from '../../entry/src/main/ets/core/page-phases.ts';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, '..', '..');

/** The one real cold start captured before this job. It carries no `[MEASURE-SEGMENT]` line at all. */
const FIXTURE = join(repoRoot, 'qa', 'T-02', 'page-boot.fixture.txt');

/** Where the pre-change literals below were copied from. It is the provenance of every number here. */
const LITERAL_SOURCE = join(repoRoot, 'qa', 'T-02', 'page-phases-timeline.test.mjs');

// ---------------------------------------------------------------------------------------------------
// The pre-change literals. Copied verbatim from `qa/T-02/page-phases-timeline.test.mjs` (lines 66-96
// of it): that case read them off the device by eye, before `boot-segments` touched the parser.
// Do NOT re-derive these from `parsePageTimeline` — a re-derived number tests self-consistency, not
// "the value did not move", which is the whole point of this case.
// ---------------------------------------------------------------------------------------------------

/** The eight moments of that capture, in the producer's order, on the page clock. */
const REAL_PHASES = [
    { name: 'script-start', ms: 280.7 },
    { name: 'dom-ready', ms: 295.4 },
    { name: 'first-paint', ms: 796.0 },
    { name: 'first-contentful-paint', ms: 1112.0 },
    { name: 'load-end', ms: 315.1 },
    { name: 'body-mobile', ms: 1000.5 },
    { name: 'first-tree-row', ms: 1747.5 },
    { name: 'splash-hidden', ms: 1779.9 }
];

/** The three spans of the boot chain of that capture, by subtraction on the page clock. */
const REAL_SPANS = [
    { from: 'load-end', to: 'body-mobile', ms: 685.4, absentReason: '' },
    { from: 'body-mobile', to: 'first-tree-row', ms: 747.0, absentReason: '' },
    { from: 'first-tree-row', to: 'splash-hidden', ms: 32.4, absentReason: '' }
];

/** `load-end` -> `first-tree-row` on the page clock: 1747.5 - 315.1. */
const REAL_LOAD_END_TO_TREE_ROW = 1432.4;

/** `PAGE_PHASES_VERSION` before this job, and the version it must still answer. */
const REAL_PAGE_PHASES_VERSION = 1;

/** The parser's closed phase set before this job — ten names, in the producer's order. */
const REAL_PHASE_NAMES = [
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

/**
 * The four phases the parser measures spans between, before this job.
 *
 * DoD 5 says "`SPANS` ... word for word", and neither `page-phases.ts` nor the page-side recorder
 * exports anything called `SPANS`. The two declarations that really decide the spans are this chain
 * (WHICH pairs get a span) and the parsed `spans` (WHAT VALUE each pair gets) — both are pinned here,
 * so the DoD item is judged on the thing it names even though the identifier does not exist verbatim.
 */
const REAL_BOOT_CHAIN = ['load-end', 'body-mobile', 'first-tree-row', 'splash-hidden'];

// ---------------------------------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------------------------------

/** The fixture's lines, with the empty tail line dropped — the shape `parsePageTimeline` is handed. */
function realLines() {
    assert.equal(existsSync(FIXTURE), true,
        'the pre-change capture is missing: ' + FIXTURE + '. It is the subject of this case: without it ' +
        'there is no "old capture still reads the same" to prove, and a case that skipped the read would ' +
        'report a pass for a file it never opened');
    return readFileSync(FIXTURE, 'utf8').split(/\r?\n/).filter((line) => line.length > 0);
}

/** How a value is spelled inside a failure message, so "from 685.4 to 685.5" is unambiguous. */
function show(value) {
    return value === undefined ? 'undefined' : JSON.stringify(value);
}

/**
 * Every leaf of a JSON-ish value, as `path -> value`, so two answers can be compared item by item and
 * the difference can be NAMED. A whole-object `deepEqual` answers "not equal"; this answers
 * "`phases[4].ms` went from 315.1 to 315.2", which is the sentence a reader needs.
 */
function leaves(value, path, out) {
    if (value === null || typeof value !== 'object') {
        out.push({ path: path, value: value });
        return out;
    }
    if (Array.isArray(value)) {
        out.push({ path: path + '.length', value: value.length });
        value.forEach((item, index) => leaves(item, path + '[' + index + ']', out));
        return out;
    }
    for (const key of Object.keys(value).sort()) {
        leaves(value[key], path + '.' + key, out);
    }
    return out;
}

/**
 * What moved between the pre-change literal and what the parser answers now: one line per item that
 * changed, appeared or disappeared, each naming the item, what it was, and what it is now.
 */
function whatMoved(label, before, after) {
    const expected = leaves(before, label, []);
    const actual = leaves(after, label, []);
    const stillThere = new Set(actual.map((leaf) => leaf.path));
    const moved = [];
    for (const leaf of expected) {
        const match = actual.find((candidate) => candidate.path === leaf.path);
        if (match === undefined) {
            moved.push(leaf.path + ': was ' + show(leaf.value) + ' before this job, and is gone now');
            continue;
        }
        stillThere.delete(leaf.path);
        if (!Object.is(match.value, leaf.value)) {
            moved.push(leaf.path + ': went from ' + show(leaf.value) + ' to ' + show(match.value));
        }
    }
    for (const path of stillThere) {
        const added = actual.find((leaf) => leaf.path === path);
        moved.push(path + ': is new, ' + show(added.value) + ', and this capture never had it');
    }
    return moved;
}

/**
 * Assert that `after` is item-by-item the pre-change literal `before`, naming everything that moved.
 *
 * The leaf comparison produces the message; the `deepEqual` behind it is the hard gate, so a difference
 * the leaf walk cannot see (a changed prototype, a class instance where a plain object belongs) cannot
 * slip through as a pass either.
 */
function assertUnchanged(label, before, after) {
    const moved = whatMoved(label, before, after);
    assert.deepEqual(moved, [],
        label + ' is not what this capture answered before this job. Item by item: ' + moved.join('; ') +
        '. These numbers came from `qa/T-02/page-phases-timeline.test.mjs`, which read them off the ' +
        'device by hand before `boot-segments` touched anything — so a difference here is a real change ' +
        'to the old capture\'s reading, not a rounding of this case');
    assert.deepEqual(after, before, label + ' must be item-by-item the pre-change literal');
}

/** The fixture parsed once, with the precondition checks a reader needs before believing the answer. */
function parseOldCapture() {
    const lines = realLines();
    assert.equal(lines.some((line) => line.includes('[MEASURE-PHASE]')), true,
        'this capture is supposed to be a page-boot capture: it carries `[MEASURE-PHASE]` lines. If it ' +
        'does not, it is not the file this case is about');
    assert.equal(lines.some((line) => line.includes('[MEASURE-SEGMENT]')), false,
        'the whole point of this capture is that it was taken BEFORE the segment lines existed: it must ' +
        'carry none. If one appeared in it, the fixture was edited and this case is measuring a ' +
        'different thing than it says');
    return parser.parsePageTimeline(lines);
}

// ---------------------------------------------------------------------------------------------------
// 1. It still parses at all. DoD 5, first half.
// ---------------------------------------------------------------------------------------------------

test('T-54 DoD 5: the capture with no segment line still parses, and answers an empty segment table', () => {
    // A throw here fails the case with the parser's own message, which is the right message: the old
    // capture being refused is the defect, not this case being unable to describe it.
    const timeline = parseOldCapture();

    assert.equal(typeof timeline, 'object', 'a parse either answers a table or throws; it cannot answer nothing');
    assert.notEqual(timeline, null);
    assert.equal(timeline.parserVersion, REAL_PAGE_PHASES_VERSION,
        'the table carries the version of the shape it was produced by, and that version must still be the ' +
        'one this capture was taken under');

    // `segments` and `segmentSpans` are LISTS, and empty ones. `undefined` would make a reader that
    // writes `timeline.segments.length` throw, and `[null]` would make `segments.some(...)` believe a
    // segment was declared and never named — three different answers that a loose `!segments` check
    // would call equal.
    assert.equal(Array.isArray(timeline.segments), true,
        'segments must be an empty LIST, not ' + show(timeline.segments) + ': a capture with no segment ' +
        'line answers no segments, and the difference between "none" and "no such field" is what lets a ' +
        'reader tell an old capture from a broken parser');
    assert.equal(Array.isArray(timeline.segmentSpans), true,
        'segmentSpans must be an empty LIST, not ' + show(timeline.segmentSpans) + ', for the same reason');
    assert.deepEqual(timeline.segments, [],
        'no segment line means no segment: got ' + show(timeline.segments) + '. Nine absent entries here ' +
        'would claim this run was watched for segments when it never was');
    assert.deepEqual(timeline.segmentSpans, [],
        'no segments means no span between them: got ' + show(timeline.segmentSpans));
});

// ---------------------------------------------------------------------------------------------------
// 2. Every number the old capture answers is the pre-change literal. DoD 5, second half.
// ---------------------------------------------------------------------------------------------------

test('T-54 DoD 5: phases, spans and loadEndToTreeRowMs are item-by-item what they were before this job', () => {
    const timeline = parseOldCapture();

    assertUnchanged('phases', REAL_PHASES, timeline.phases);
    assertUnchanged('spans', REAL_SPANS, timeline.spans);
    assert.equal(timeline.loadEndToTreeRowMs, REAL_LOAD_END_TO_TREE_ROW,
        'load-end -> first-tree-row went from ' + show(REAL_LOAD_END_TO_TREE_ROW) + ' to ' +
        show(timeline.loadEndToTreeRowMs) + '. This is the page-side number the host\'s `waitedMs` is ' +
        'compared with, so it moving means the old capture no longer says the same thing about the boot');

    // The absent phases of that run, unchanged: the two the page has no honest signal for.
    assertUnchanged('absent', [
        { name: 'db-open', reason: 'not-observable' },
        { name: 'upstream-mounted', reason: 'not-observable' }
    ], timeline.absent);
});

// ---------------------------------------------------------------------------------------------------
// 3. The declarations that decide that reading did not move either. DoD 5, both halves.
// ---------------------------------------------------------------------------------------------------

test('T-54 DoD 5: PAGE_PHASES_VERSION is still 1, and the phase set and the span chain are unchanged', () => {
    assert.equal(parser.PAGE_PHASES_VERSION, REAL_PAGE_PHASES_VERSION,
        'PAGE_PHASES_VERSION went from ' + REAL_PAGE_PHASES_VERSION + ' to ' +
        show(parser.PAGE_PHASES_VERSION) + '. The shape of a phase did not change in this job — the ' +
        'segments are a line of their own with a version of their own — so this number must not move: ' +
        'every capture already on disk carries `v=1` on its phase lines and would be refused if it did');

    assertUnchanged('PAGE_PHASE_NAMES', REAL_PHASE_NAMES, parser.PAGE_PHASE_NAMES);
    assertUnchanged('PAGE_BOOT_CHAIN', REAL_BOOT_CHAIN, parser.PAGE_BOOT_CHAIN);

    // The same judgement against the parsed answer rather than the declaration, so a capture read with
    // a drifted set cannot pass by the declaration alone agreeing with itself.
    assertUnchanged('spans (read from the fixture)', REAL_SPANS, parseOldCapture().spans);
});

// ---------------------------------------------------------------------------------------------------
// 4. The literals this case judges against still stand where it copied them from.
// ---------------------------------------------------------------------------------------------------

test('T-54 DoD 5: the pre-change literals are still in the case they were copied from', () => {
    assert.equal(existsSync(LITERAL_SOURCE), true,
        'the source of every expected number in this file is missing: ' + LITERAL_SOURCE);
    const source = readFileSync(LITERAL_SOURCE, 'utf8');
    for (const anchor of ['const REAL_PHASES = [', 'const REAL_SPANS = [', 'const REAL_LOAD_END_TO_TREE_ROW = 1432.4;']) {
        assert.equal(source.includes(anchor), true,
            'the T-02 case no longer contains ' + JSON.stringify(anchor) + '. Every number this case ' +
            'expects was copied from there because that case read them off the device by hand; if they ' +
            'were re-derived there, this case silently started judging "the parser agrees with itself" ' +
            'instead of "the value did not move", and the copy here must be re-read from the capture, ' +
            'not re-computed from the parser');
    }
});
