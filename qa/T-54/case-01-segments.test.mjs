// Task: T-54 (job boot-segments) — cut each half of the cold start into named segments.
//
// Traceability: `docs/tasks/tasks.md` v1, T-54's DoD 1 (read-only observation: a MutationObserver on
//   `#splash-status`, no timer, no poll, no DOM write), DoD 2 (nine segments, one name per upstream
//   status string, the map in one table), DoD 3 (the map is pinned on the PACKED upstream artifact, so
//   a reworded status string goes red and names the segment that drifted), DoD 4 (a segment nothing
//   reached is `state=absent reason=not-reached`, never a borrowed number and never a 0), DoD 5 (the
//   parser answers `segments` and `segmentSpans`, `PAGE_PHASES_VERSION` stays 1, and the old capture
//   parses exactly as it did before) and DoD 6 (a real capture's two halves add up to the endpoint).
//
// Why the pieces are worth a case of their own:
//
//   1. the map is the whole measurement. If a status string is silently re-pointed at another segment,
//      every millisecond in the table is attributed to the wrong step and nothing else in this job can
//      catch it - so the case pins the nine strings against the artifact the phone actually loads;
//   2. a recorder that invents a moment for a segment the run never reached would fill the table with
//      plausible numbers; a recorder that drops the segment from the line set would make "not reached"
//      and "not declared" look the same. Both are refused here;
//   3. the parser must accept the new line without making the old capture false: `[MEASURE-PHASE]`
//      lines carry `v=1`, and `qa/T-02/page-boot.fixture.txt` has no segment line at all.
//
// The fake page fakes the browser, never the overlay: the module under test runs unmodified, exactly
// as the packed page loads it. Nothing here touches a device.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import * as parser from '../../entry/src/main/ets/core/page-phases.ts';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, '..', '..');
const OVERLAY_FILE = '95-page-phases.js';
const OVERLAY_PATH = join(repoRoot, 'compatibility', 'overlay', 'standalone', OVERLAY_FILE);
const PACKED_SRC = join(repoRoot, 'entry', 'src', 'main', 'resources', 'rawfile', 'standalone', 'src');
const OLD_CAPTURE = join(repoRoot, 'qa', 'T-02', 'page-boot.fixture.txt');
const EVIDENCE = join(repoRoot, 'docs', 'evidence', 'boot-segments');

/** The page the loopback server answers; the same value the `[MEASURE]` lines carry. */
const PAGE = 'http://127.0.0.1:19281/index.html';

/**
 * The nine segments, in the order a cold start reaches them, and the upstream splash status string
 * each one is cut by. The statuses are literals on purpose: they are the text
 * `apps/standalone/src/main.ts`'s `STANDALONE_STARTUP_PHASES` publishes, copied here so that a reword
 * upstream is a red case naming the segment that drifted instead of a silent re-point.
 *
 * The ellipsis these strings end with is U+2026 (`…`), one character, not three dots.
 */
const SEGMENTS = [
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

/** One fresh module instance per case, so no case depends on the order another one ran in. */
async function loadModule(tag) {
    assert.equal(existsSync(OVERLAY_PATH), true,
        'compatibility/overlay/standalone/' + OVERLAY_FILE + ' does not exist. It is the whole page side ' +
        'of this task: without it no segment is observed and the table has nothing to say');
    return import(pathToFileURL(OVERLAY_PATH).href + '?case=' + tag);
}

/** The overlay's source with its comments removed, so a prohibition is not satisfied by prose. */
function bareSource() {
    return readFileSync(OVERLAY_PATH, 'utf8')
        .replace(/\/\*[\s\S]*?\*\//g, ' ')
        .replace(/(^|[^:\\])\/\/.*$/gm, '$1');
}

/** How many times one literal occurs in a string, counted without a regular expression. */
function count(text, needle) {
    let total = 0;
    let at = text.indexOf(needle);
    while (at >= 0) {
        total++;
        at = text.indexOf(needle, at + needle.length);
    }
    return total;
}

/**
 * The packed upstream entry script the phone loads: `rawfile/standalone/src/main-<hash>.js`. The hash
 * changes on every build, so the file is found rather than named.
 */
function packedEntry() {
    assert.equal(existsSync(PACKED_SRC), true, 'the packed standalone bundle is missing: ' + PACKED_SRC);
    const found = readdirSync(PACKED_SRC).filter((name) => /^main-.*\.js$/.test(name));
    assert.equal(found.length, 1,
        'expected exactly one packed entry script (main-<hash>.js) in ' + PACKED_SRC + ', found ' +
        found.join(', ') + '. The mapping table is pinned on this artifact, so it has to be there');
    return readFileSync(join(PACKED_SRC, found[0]), 'utf8');
}

/** The fields of one `k=v` line, as an object. Used for the parser cases below. */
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

// ---------------------------------------------------------------------------------------------------
// 1. The map: one table, nine names, nine distinct upstream strings, pinned on the packed artifact.
//    DoD 2 and DoD 3.
// ---------------------------------------------------------------------------------------------------

test('DoD 2: the overlay declares exactly nine segments, one name per upstream status string', async () => {
    const page = await loadModule('table');
    assert.equal(Array.isArray(page.SEGMENT_TABLE), true,
        'the page side must export SEGMENT_TABLE: the nine segments and the nine status strings they are ' +
        'cut by have to live in one readable table, not be spelled out where each is used');
    assert.deepEqual(page.SEGMENT_TABLE, SEGMENTS,
        'the mapping table must be the nine segments of PRD 1, in boot order, each paired with the ' +
        'upstream status string that names it. A table that has drifted re-points a measurement at the ' +
        'wrong step, and every millisecond in the report is then attributed to the wrong place');

    assert.equal(new Set(page.SEGMENT_TABLE.map((entry) => entry.name)).size, SEGMENTS.length,
        'two segments share a name: a name that appears twice makes one line set ambiguous');
    assert.equal(new Set(page.SEGMENT_TABLE.map((entry) => entry.status)).size, SEGMENTS.length,
        'two segments share a status string, so one observed text would mark both. The upstream sequence ' +
        'is the only evidence a segment started, and it cannot be read twice');

    assert.deepEqual(page.SEGMENT_NAMES, SEGMENTS.map((entry) => entry.name),
        'SEGMENT_NAMES must be the table\'s names in the table\'s order: one list, derived from the one ' +
        'table, is what keeps a reader able to count segment lines and know the set is whole');
});

test('DoD 3: the nine status strings are the packed artifact\'s own text, and the map is the only copy', async () => {
    const page = await loadModule('packed-pin');
    const packed = packedEntry();

    for (const segment of SEGMENTS) {
        assert.equal(packed.includes(segment.status), true,
            'the packed entry script does not contain the status string "' + segment.status + '" that ' +
            segment.name + ' is mapped to. Upstream reworded its splash text (or this job is pinned on a ' +
            'bundle that was built from other sources), and a map that no longer matches the artifact ' +
            'would silently mark this segment at another step\'s moment - or never mark it at all');
    }

    const source = bareSource();
    for (const segment of SEGMENTS) {
        assert.equal(count(source, segment.status), 1,
            'the upstream status string of ' + segment.name + ' appears ' + count(source, segment.status) +
            ' time(s) in ' + OVERLAY_FILE + '. The map has to be ONE table: a second copy of a status ' +
            'string elsewhere in the file is a second place to forget when upstream changes a word');
    }
    void page;
});

// ---------------------------------------------------------------------------------------------------
// 2. The line set: one line per declared segment, a moment or an honest absence, and the phase set
//    stays exactly what it was. DoD 1, DoD 4.
// ---------------------------------------------------------------------------------------------------

/** The `[MEASURE-SEGMENT]` lines of one answer, read into their fields. */
function segmentLinesOf(answer) {
    return answer.lines.filter((line) => line.startsWith('[MEASURE-SEGMENT] ')).map(fieldsOf);
}

test('DoD 4: every declared segment gets exactly one line, and one nothing reached is absent, not 0', async () => {
    const page = await loadModule('line-set');
    // The two moments are deliberately different from the injected clock, so "the recorder stored the
    // moment it was handed" and "the recorder stored now" cannot both pass.
    const recorder = page.createRecorder({ now: () => 2000, segments: page.SEGMENT_TABLE });
    assert.equal(recorder.segment('splash-sqlite', 612.25), true, 'splash-sqlite must be recordable');
    assert.equal(recorder.segment('splash-database', 704.75), true, 'splash-database must be recordable');
    assert.equal(recorder.segment('splash-sqlite', 999), false,
        'the second moment for one segment must be refused: reportSplashPhase() never repeats a string, ' +
        'so a repeat is the recorder about to overwrite a real moment with a later one');

    const answer = JSON.parse(recorder.render(PAGE));
    const segments = segmentLinesOf(answer);
    assert.equal(segments.length, SEGMENTS.length,
        'one load must write one segment line for every segment the table declares, whatever it reached: ' +
        'a missing line would make "not reached" and "not declared" look the same in hilog');

    for (const segment of SEGMENTS) {
        const lines = answer.lines.filter((line) => line.startsWith('[MEASURE-SEGMENT] ') &&
            line.includes(' name=' + segment.name + ' '));
        assert.equal(lines.length, 1, segment.name + ' is rendered ' + lines.length + ' time(s)');
        const fields = fieldsOf(lines[0]);
        assert.equal(fields.v, '1', 'a segment line carries its own v=1: the phase answer version is the ' +
            'phase set\'s, and the two must be able to move apart');
        assert.equal(fields.page, PAGE, 'the line names the page the other lines of this load name');
        assert.equal(fields.name, segment.name);
    }

    const sqlite = segmentLinesOf(answer).find((entry) => entry.name === 'splash-sqlite');
    assert.equal(sqlite.ms, '612.3', 'the moment recorded is the one handed in, to one decimal');
    assert.equal(segmentLinesOf(answer).find((entry) => entry.name === 'splash-database').ms, '704.8');

    for (const entry of segmentLinesOf(answer)) {
        if (entry.ms !== undefined) {
            continue;
        }
        assert.equal(entry.state, 'absent',
            entry.name + ' was not reached, so it must say absent rather than carry a number');
        assert.equal(entry.reason, 'not-reached',
            'the reason a segment is absent is the pinned slug `not-reached` (T-54 Outputs)');
    }
    assert.equal(answer.lines.some((line) => line.startsWith('[MEASURE-SEGMENT] ') && line.includes(' ms=0')),
        false, 'an unreached segment must never be written as `ms=0`: 0 is a plausible duration, it ' +
        'travels into a report, and nobody looks at it twice');

    // The phase set is untouched by all of this: the segment lines ride beside it, as `[MEASURE-FETCH]`
    // does, and the summary stays the last line of the answer.
    const phaseLines = answer.lines.filter((line) => line.startsWith('[MEASURE-PHASE] '));
    assert.equal(phaseLines.length, parser.PAGE_PHASE_NAMES.length + 1,
        'the phase set must stay ten names plus one summary: a reader counts these lines to know the ' +
        'table is whole');
    assert.match(answer.lines[answer.lines.length - 1], /\[MEASURE-PHASE].* summary phases=0\/10 absent=10 /,
        'the summary line must still be the answer\'s last line, and it counts phases only');
});

test('DoD 4: a segment name outside the table is refused, so a typo cannot invent a tenth segment', async () => {
    const page = await loadModule('unknown-segment');
    const recorder = page.createRecorder({ now: () => 2000, segments: page.SEGMENT_TABLE });
    assert.throws(() => recorder.segment('splash-worker-module', 5), TypeError,
        'a name that is not in the table must throw here, where the stack still says who wrote it: ' +
        'adopted silently, it would never be rendered and the miss would be invisible');
    const answer = JSON.parse(recorder.render(PAGE));
    assert.equal(segmentLinesOf(answer).length, SEGMENTS.length,
        'a refused name must not lengthen the line set either');
    assert.equal(answer.lines.some((line) => line.includes('splash-worker-module ')), false);
});

test('DoD 1: a recorder nobody asked to watch segments writes no segment line at all', async () => {
    const page = await loadModule('no-segments');
    const recorder = page.createRecorder({ now: () => 2000 });
    const answer = JSON.parse(recorder.render(PAGE));
    assert.equal(answer.lines.filter((line) => line.startsWith('[MEASURE-SEGMENT] ')).length, 0,
        'a recorder that was handed no segment table observed no segment: writing nine absent lines ' +
        'about a page it never watched would be a table about nothing');
    assert.equal(answer.lines.length, parser.PAGE_PHASE_NAMES.length + 1,
        'and the older callers\' line set stays exactly the size it was');
});

// ---------------------------------------------------------------------------------------------------
// 3. The parser: the new line is read, the old capture stays exactly as true as it was, and a line it
//    cannot read is refused by name. DoD 5.
// ---------------------------------------------------------------------------------------------------

/** The old capture, as lines. One real cold start from 2026-11-25, with no segment line in it. */
function oldCapture() {
    assert.equal(existsSync(OLD_CAPTURE), true, 'the older capture is missing: ' + OLD_CAPTURE);
    return readFileSync(OLD_CAPTURE, 'utf8').split(/\r?\n/).filter((line) => line.length > 0);
}

/**
 * One segment line, exactly as the page writes it, for a capture built by hand.
 *
 * `ms` of `null` means the run never reached the segment, and the line then carries the reason
 * instead of a moment - the shape `95-page-phases.js` renders.
 */
function segmentLine(name, ms) {
    return ms === null
        ? '[MEASURE-SEGMENT] v=1 page=' + PAGE + ' name=' + name + ' state=absent reason=not-reached'
        : '[MEASURE-SEGMENT] v=1 page=' + PAGE + ' name=' + name + ' ms=' + ms.toFixed(1);
}

/**
 * The old capture with a segment set inserted before its summary line.
 *
 * The nine moments below are consistent with that capture's own page clock (the load event at 315.1,
 * the first tree row at 1747.5): they are a reading in the shape the page really writes, not a
 * second capture, and no case reads this file as evidence.
 */
function captureWithSegments(overrides = {}) {
    const moments = {
        'splash-service-worker': null,
        'splash-worker-modules': 620.0,
        'splash-sqlite': 700.2,
        'splash-database': 760.5,
        'splash-core': 905.0,
        'splash-becca': 1020.4,
        'splash-application': 1130.3,
        'splash-interface': 1300.6,
        'splash-notes': 1500.2,
        ...overrides
    };
    const inserted = SEGMENTS.map((segment) => segmentLine(segment.name, moments[segment.name]));
    const lines = oldCapture();
    const summaryAt = lines.findIndex((line) => line.includes(' summary phases='));
    assert.notEqual(summaryAt, -1, 'the older capture must still end with its summary line');
    return lines.slice(0, summaryAt).concat(inserted, lines.slice(summaryAt));
}

test('DoD 5: the old capture still parses, answers no segment at all, and its spans do not move', () => {
    assert.equal(parser.PAGE_PHASES_VERSION, 1,
        'the phase answer version must stay 1: the shape of a phase did not change, and every capture ' +
        'already taken carries v=1');
    assert.deepEqual(parser.PAGE_PHASE_NAMES, [
        'script-start', 'dom-ready', 'first-paint', 'first-contentful-paint', 'load-end',
        'body-mobile', 'first-tree-row', 'splash-hidden', 'db-open', 'upstream-mounted'
    ], 'the closed phase set must not move: a changed set refuses every capture already taken');
    assert.deepEqual(parser.PAGE_BOOT_CHAIN, ['load-end', 'body-mobile', 'first-tree-row', 'splash-hidden'],
        'the declared boot chain must not move either');
    assert.deepEqual(parser.SEGMENT_NAMES, SEGMENTS.map((segment) => segment.name),
        'the parser must read the nine names the page writes, in the page\'s order');

    const timeline = parser.parsePageTimeline(oldCapture());
    assert.deepEqual(timeline.segments, [],
        'a capture with no segment line has no segments: answering nine absent ones would say this load ' +
        'was watched for segments, and it was taken before they existed');
    assert.deepEqual(timeline.segmentSpans, [],
        'and no span either: a span of two phases nobody declared is not a segment span');
    assert.deepEqual(timeline.spans, [
        { from: 'load-end', to: 'body-mobile', ms: 685.4, absentReason: '' },
        { from: 'body-mobile', to: 'first-tree-row', ms: 747.0, absentReason: '' },
        { from: 'first-tree-row', to: 'splash-hidden', ms: 32.4, absentReason: '' }
    ], 'the three spans of the older capture must be the same three numbers they were before this job');
    assert.equal(timeline.loadEndToTreeRowMs, 1432.4, 'and the endpoint difference likewise');
});

test('DoD 5: a capture with segment lines answers nine segments and the spans between them', () => {
    const timeline = parser.parsePageTimeline(captureWithSegments());

    assert.deepEqual(timeline.segments.map((entry) => entry.name), SEGMENTS.map((segment) => segment.name),
        'segments must be answered in the declared order, one entry per declared name');

    const observed = timeline.segments.filter((entry) => entry.ms !== parser.NO_SPAN_MS);
    assert.equal(observed.length, 8, 'eight of the nine were reached in this capture');
    const byName = new Map(timeline.segments.map((entry) => [entry.name, entry]));
    assert.equal(byName.get('splash-sqlite').ms, 700.2, 'the moment is the line\'s own number');
    assert.equal(byName.get('splash-sqlite').absentReason, '', 'a measured segment has no reason to give');

    const unreached = byName.get('splash-service-worker');
    assert.equal(unreached.ms, parser.NO_SPAN_MS,
        'a segment the run never reached must have NO value - `NO_SPAN_MS`, never a 0 and never a ' +
        'moment borrowed from the next step');
    assert.equal(unreached.absentReason, 'not-reached', 'and it must carry the reason the page gave');

    const spans = new Map(timeline.segmentSpans.map((span) => [span.from + '->' + span.to, span]));
    assert.equal(spans.size, SEGMENTS.length - 1,
        'one span per adjacent pair of the nine segments: eight, in declared order');
    assert.deepEqual(spans.get('splash-sqlite->splash-database'), {
        from: 'splash-sqlite', to: 'splash-database', ms: 60.3, absentReason: ''
    }, 'the span between two observed segments is their difference (760.5 - 700.2)');
    assert.deepEqual(spans.get('splash-interface->splash-notes'), {
        from: 'splash-interface', to: 'splash-notes', ms: 199.6, absentReason: ''
    }, '1500.2 - 1300.6');

    const intoUnreached = spans.get('splash-service-worker->splash-worker-modules');
    assert.equal(intoUnreached.ms, parser.NO_SPAN_MS,
        'a span with an end the run never reached has no value; a bridged span is the difference of a ' +
        'measurement and an absence, printed as a duration');
    assert.equal(intoUnreached.absentReason, 'not-reached',
        'and it says which end was missing, with the reason the page gave');
    assert.equal(timeline.segmentSpans.some((span) => span.ms === 0), false,
        'no segment span may be 0 as a stand-in');
});

test('DoD 5: a segment line the parser cannot read is refused, and the refusal names it', () => {
    const broken = (mutate) => {
        const lines = captureWithSegments();
        const at = lines.findIndex((line) => line.startsWith('[MEASURE-SEGMENT] ') &&
            line.includes(' name=splash-core '));
        assert.notEqual(at, -1, 'the capture under test must contain the line being broken');
        const copy = lines.slice();
        const mutated = mutate(lines[at]);
        assert.notEqual(mutated, lines[at],
            'the mutation did not change the line, so the refusal below would be tested against an ' +
            'untouched capture and would pass for the wrong reason');
        copy.splice(at, 1, mutated);
        return copy;
    };

    assert.throws(() => parser.parsePageTimeline(broken((line) => line.replace(' ms=905.0', ' ms=90x5'))),
        (error) => {
            assert.match(error.message, /splash-core/, 'the refusal must name the segment');
            assert.match(error.message, /90x5/, 'and quote the token, so a reader can find the line');
            return true;
        }, 'a moment that does not parse is not 0 and is not NaN in a report');

    assert.throws(() => parser.parsePageTimeline(broken((line) => line.replace(' name=splash-core', ' name=splash-koer'))),
        /splash-koer/, 'a segment name nobody declared must be refused by name, not adopted');

    assert.throws(() => parser.parsePageTimeline(broken(() =>
        '[MEASURE-SEGMENT] v=1 page=' + PAGE + ' name=splash-core state=absent ms=905.0')),
        /splash-core/, 'a line that says absent and still carries a moment is refused: the reader cannot ' +
        'tell which of the two the page meant');

    const duplicated = captureWithSegments();
    const coreAt = duplicated.findIndex((line) => line.startsWith('[MEASURE-SEGMENT] ') &&
        line.includes(' name=splash-core '));
    duplicated.splice(coreAt, 0, duplicated[coreAt]);
    assert.throws(() => parser.parsePageTimeline(duplicated), (error) => {
        assert.match(error.message, /splash-core/, 'the refusal must name the segment that appears twice');
        assert.match(error.message, /twice|two/i, 'and say that the capture holds two loads');
        return true;
    }, 'a buffer with two loads holds two tables; picking one of them would answer a table nobody ran');

    // A capture that lost one segment line is a truncated dump, not a shorter boot: the producer always
    // writes one line per declared segment.
    const short = captureWithSegments().filter((line) => !(line.startsWith('[MEASURE-SEGMENT] ') &&
        line.includes(' name=splash-becca ')));
    assert.throws(() => parser.parsePageTimeline(short), (error) => {
        assert.match(error.message, /splash-becca/, 'the refusal must name the segment the dump lost');
        assert.match(error.message, /missing/i);
        return true;
    }, 'answering eight of nine would make "the dump is short" and "the boot skipped a step" look the same');

    const otherVersion = captureWithSegments().map((line) =>
        (line.startsWith('[MEASURE-SEGMENT] ') ? line.replace('] v=1 ', '] v=2 ') : line));
    assert.throws(() => parser.parsePageTimeline(otherVersion), /v=2/,
        'a reader that meets another version of the segment line must refuse it rather than guess');

    // Two segments out of order: the nine statuses are written by one monotonic sequence inside one
    // start, so a capture that says otherwise is not one start, and no span is answered from it.
    const backwards = captureWithSegments({ 'splash-database': 640.0 });
    assert.throws(() => parser.parsePageTimeline(backwards), (error) => {
        assert.match(error.message, /splash-database/, 'the refusal must name the segment');
        assert.match(error.message, /splash-sqlite/, 'and the one it was recorded before');
        return true;
    }, 'a segment recorded before an earlier one is not a duration; printing it as a negative span ' +
        'would put a number in the table that no reader could tell from a measurement');
});

// ---------------------------------------------------------------------------------------------------
// 5. The real capture: the two halves the job is about, and the endpoint they must add up to. DoD 6.
// ---------------------------------------------------------------------------------------------------

/**
 * The chain the report walks, in order: the load event, the five spans of the database half (they end
 * on the phase `db-open`), then the four of the client half (they end on the phase `first-tree-row`,
 * which is the root row the readiness gate waits for).
 *
 * A member with no moment in a capture is skipped, and the case below refuses to skip one silently:
 * the missing member must be a segment the page itself reported `not-reached`. That is not a way of
 * loosening the arithmetic - it is the shape upstream really writes. `splash-interface` is reported by
 * `loadScripts()` in `apps/client/src/index.ts:251`, AFTER `importEntry()` has resolved, and
 * `mobile.ts:21` calls `appContext.start()` while the entry module is still evaluating - which writes
 * "Loading the note tree…" first (status id `notes`, `app_context.ts:669`). `reportSplashPhase()` never
 * moves backwards, so the interface text is never written to the splash by this app at all.
 */
const CHAIN = [
    'load-end',
    'splash-worker-modules',
    'splash-sqlite',
    'splash-database',
    'splash-core',
    'splash-becca',
    'db-open',
    'splash-application',
    'splash-interface',
    'splash-notes',
    'first-tree-row'
];

/** The four members of the chain the report quotes by name: the two halves' ends and their starts. */
const HALF_ENDS = ['splash-worker-modules', 'db-open', 'splash-application', 'splash-notes'];

/** Every moment one capture carries, phases and segments in one map, on the page clock. */
function momentsOf(timeline) {
    const out = new Map();
    for (const phase of timeline.phases) {
        out.set(phase.name, phase.ms);
    }
    for (const segment of timeline.segments) {
        if (segment.ms !== parser.NO_SPAN_MS) {
            out.set(segment.name, segment.ms);
        }
    }
    return out;
}

test('DoD 6: every real capture answers nine segments, and both halves add up to the endpoint', () => {
    assert.equal(existsSync(EVIDENCE), true,
        'the device captures are missing: ' + EVIDENCE + '. T-54 DoD 6 asks for 3-5 cold starts, their ' +
        'whitelisted lines committed under docs/evidence/boot-segments/, and the table beside them');
    const runs = readdirSync(EVIDENCE).filter((name) => /^run-\d+\.txt$/.test(name)).sort();
    assert.equal(runs.length >= 3 && runs.length <= 5, true,
        'expected 3-5 committed captures (run-<n>.txt) in ' + EVIDENCE + ', found ' + runs.length +
        ': ' + runs.join(', '));

    for (const run of runs) {
        const lines = readFileSync(join(EVIDENCE, run), 'utf8').split(/\r?\n/).filter((line) => line.length > 0);
        const timeline = parser.parsePageTimeline(lines);
        const moments = momentsOf(timeline);

        assert.deepEqual(timeline.segments.map((entry) => entry.name), parser.SEGMENT_NAMES,
            run + ': the capture must carry one segment line per declared segment, in the declared order');
        assert.equal(timeline.absent.some((entry) => entry.name === 'upstream-mounted'), true,
            run + ': upstream publishes no moment for its own mount, so it must still be absent - a run ' +
            'that suddenly has one is a run whose phase set changed');
        assert.equal(timeline.absent.some((entry) => entry.name === 'db-open'), false,
            run + ': `db-open` is the answer to `/bootstrap` and the end of the database half; a start ' +
            'that never saw it has no database half to report');

        // The four ends the report quotes by name have to be there: a table of one half's ends with one
        // of them missing would be read as "this step took no time".
        for (const name of HALF_ENDS) {
            assert.equal(moments.has(name), true,
                run + ': ' + name + ' has no moment in this capture, so the half it bounds cannot be ' +
                'reported. The table names this stretch, so the capture has to carry it');
        }

        // A member of the chain with no moment may be skipped only when the page itself said it was not
        // reached: a silent gap would be a stretch of the boot with no name.
        for (const name of CHAIN) {
            if (moments.has(name)) {
                continue;
            }
            const entry = timeline.segments.find((segment) => segment.name === name);
            assert.notEqual(entry, undefined,
                run + ': ' + name + ' is neither in the capture nor one of the declared segments, so the ' +
                'chain between `load-end` and `first-tree-row` has a hole nothing explains');
            assert.equal(entry.absentReason, 'not-reached',
                run + ': ' + name + ' has no moment and the page gave no reason for it');
        }

        // Walk the chain over the members this run has, and add the spans up.
        const walked = CHAIN.filter((name) => moments.has(name));
        assert.equal(walked[0], 'load-end', run + ': the chain must start at the load event');
        assert.equal(walked[walked.length - 1], 'first-tree-row',
            run + ': the chain must end at the first tree row, the moment the readiness gate waits for');

        let sum = 0;
        const detail = [];
        for (let index = 1; index < walked.length; index++) {
            const ms = Math.round((moments.get(walked[index]) - moments.get(walked[index - 1])) * 10) / 10;
            // A span between two SEGMENTS is a duration inside one monotonic sequence, so it cannot be
            // negative; the parser already refuses such a capture, and this restates it on the real
            // lines. A span with a PHASE at one end is a seam, not a duration, and may sit a little
            // either side of zero: `load-end` is the page's load event, and the worker's first progress
            // message can already be back when it fires (run 1 of this job measured -0.7 ms there).
            if (parser.SEGMENT_NAMES.includes(walked[index - 1]) &&
                parser.SEGMENT_NAMES.includes(walked[index])) {
                assert.equal(ms >= 0, true,
                    run + ': ' + walked[index - 1] + ' -> ' + walked[index] + ' came out ' + ms + ' ms, ' +
                    'and two segments of one start cannot run backwards');
            }
            sum += ms;
            detail.push(walked[index - 1] + '->' + walked[index] + '=' + ms);
        }
        sum = Math.round(sum * 10) / 10;

        assert.equal(Math.abs(sum - timeline.loadEndToTreeRowMs) <= 1, true,
            run + ': the pieces add up to ' + sum + ' ms from `load-end` to `first-tree-row` (' +
            detail.join(' ') + '), and that endpoint measures ' + timeline.loadEndToTreeRowMs + ' ms. The ' +
            'two must agree within 1 ms (one rounding per line); a real gap means a stretch of the boot ' +
            'has no name, and the table would then be quoted as if it explained the whole thing');
    }
});

// ---------------------------------------------------------------------------------------------------
// 4. The observation itself: read the element's text, write nothing, wait for nothing.
//    DoD 1 and DoD 2.
// ---------------------------------------------------------------------------------------------------

/** The moment a segment line carries, or NaN when the line says the segment was not reached. */
function segmentMsOf(answer, name) {
    const line = answer.lines.find((entry) => entry.startsWith('[MEASURE-SEGMENT] ') &&
        entry.includes(' name=' + name + ' '));
    if (line === undefined) {
        return NaN;
    }
    const match = / ms=([0-9.]+)$/.exec(line);
    return match === null ? NaN : Number(match[1]);
}

test('DoD 1/2: install() marks a segment when the splash status text changes, and writes nothing', async () => {
    const page = await loadModule('observe');
    const fake = makeSegmentPage();
    const view = page.install({ window: fake.window, document: fake.document, now: () => fake.now() });
    try {
        assert.equal(fake.statusObservers().length, 1,
            'exactly one observer may watch the status element: the nine segments are nine readings of ' +
            'one text, not nine observers on the document');
        assert.equal(fake.statusObservers()[0].target, fake.status,
            'the observer must be watching #splash-status itself; a subtree observer on the document ' +
            'would tax every tree row the app renders');

        // Upstream writes a status, and the text change is what the observer hears.
        fake.setClock(612.5);
        fake.setStatus(SEGMENTS[1].status);
        fake.flushStatus();
        assert.equal(segmentMsOf(fake.report(page), 'splash-worker-modules'), 612.5,
            'the moment recorded must be the page clock at the mutation callback, which is the moment ' +
            'upstream wrote the string');

        fake.setClock(704.75);
        fake.setStatus(SEGMENTS[2].status);
        fake.flushStatus();
        assert.equal(segmentMsOf(fake.report(page), 'splash-sqlite'), 704.8,
            'a line carries one decimal: 704.75 is written as 704.8');

        // A text that is not one of the nine (upstream's error overlay writes one) is not a segment.
        fake.setClock(800);
        fake.setStatus('Something went wrong. See the console.');
        fake.flushStatus();
        const afterError = fake.report(page);
        assert.equal(afterError.lines.filter((line) => line.startsWith('[MEASURE-SEGMENT] ') &&
            line.includes(' ms=')).length, 2,
            'a splash message that is not one of the nine status strings must not be attached to a ' +
            'segment: the map is the only thing that decides which step a text belongs to');

        // Neither the element nor anything else was written by the observer: the status text is still
        // exactly what upstream put there.
        assert.equal(fake.writes, 0,
            'the recorder wrote to the status element. The observation is read-only: one node assignment ' +
            'from here would change the screen the measurement is about, and it would also re-enter the ' +
            'observer');
        assert.equal(fake.status.textContent, 'Something went wrong. See the console.');
    } finally {
        view.destroy();
    }
});

/** Where every occurrence of `needle` sits in `text`, in order. `count()` above answers "how many"; the
 *  frame check below also has to know "where", because each call site is judged by the function around it. */
function indexesOf(text, needle) {
    const found = [];
    let at = text.indexOf(needle);
    while (at >= 0) {
        found.push(at);
        at = text.indexOf(needle, at + needle.length);
    }
    return found;
}

/** The block headers that take a parenthesised head and are not a function: `if (...) {`, `while (...) {`. */
const STATEMENT_HEADS = new Set(['if', 'for', 'while', 'switch', 'catch', 'with']);

/** The `(` that matches the trailing `)` of `text`, or -1. */
function matchingOpenParen(text) {
    let depth = 0;
    for (let index = text.length - 1; index >= 0; index--) {
        if (text[index] === ')') {
            depth++;
        } else if (text[index] === '(') {
            depth--;
            if (depth === 0) {
                return index;
            }
        }
    }
    return -1;
}

/** The `}` that matches the `{` at `open`, or -1. */
function matchingClose(source, open) {
    let depth = 0;
    for (let index = open; index < source.length; index++) {
        if (source[index] === '{') {
            depth++;
        } else if (source[index] === '}') {
            depth--;
            if (depth === 0) {
                return index;
            }
        }
    }
    return -1;
}

/** Whether the text in front of a `{` is a function's head rather than an `if` / `for` / bare block's. */
function isFunctionHead(head) {
    const trimmed = head.replace(/\s+$/, '');
    if (trimmed.endsWith('=>')) {
        return true;
    }
    if (!trimmed.endsWith(')')) {
        return false;
    }
    const open = matchingOpenParen(trimmed);
    if (open < 0) {
        return false;
    }
    const word = /([A-Za-z_$][\w$]*)\s*$/.exec(trimmed.slice(0, open));
    return word === null || !STATEMENT_HEADS.has(word[1]);
}

/** A short piece of `text` around `at`, whitespace flattened, for an assertion message. */
function excerptAt(text, at) {
    return text.slice(Math.max(0, at - 24), Math.min(text.length, at + 40)).replace(/\s+/g, ' ').trim();
}

/**
 * The source inside the nearest block around `at` whose head is a function's, or `null` when there is
 * none. Comments are already gone (`bareSource()`), so this walks braces over the text on purpose: the
 * walk is a second grammar to keep true, but it is also the only one that cannot disagree with the file
 * it reads. A `{` inside a string literal would be counted as a brace - the resume chain has none, and a
 * wrong answer here reddens the case with the offset named rather than letting a loop through.
 */
function functionBodyAround(source, at) {
    let nested = 0;
    for (let index = at - 1; index >= 0; index--) {
        const char = source[index];
        if (char === '}') {
            nested++;
        } else if (char === '{') {
            if (nested > 0) {
                nested--;
                continue;
            }
            if (!isFunctionHead(source.slice(Math.max(0, index - 200), index))) {
                continue;
            }
            const close = matchingClose(source, index);
            return close < 0 ? null : source.slice(index + 1, close);
        }
    }
    return null;
}

test('DoD 1: the source waits for nothing and writes no DOM - asserted one prohibition at a time', () => {
    const source = bareSource();

    // The positive half first: a file that has none of the prohibitions because it does nothing would
    // otherwise pass this case.
    assert.equal(source.includes("'[MEASURE-SEGMENT]'"), true,
        'the file must carry the segment marker: without it no segment line can be filtered out of hilog');
    assert.equal(source.includes("'" + 'splash-status' + "'"), true,
        'the file must name the element it observes (#splash-status, the only writer of which is ' +
        'upstream\'s updateSplashStatus())');
    assert.equal(/MutationObserver/.test(source), true,
        'the observation must be a MutationObserver: a timer reading the text would be a poll');
    assert.equal(/recorder\.segment\(/.test(source), true,
        'the wiring must hand what it saw to the recorder; a callback that reads the text and drops it ' +
        'measures nothing');

    const forbidden = [
        ['setTimeout', 'a timer'],
        ['setInterval', 'an interval'],
        ['sleep(', 'a sleep'],
        ['setImmediate', 'a deferred task'],
        ['queueMicrotask', 'a deferred task'],
        ['\basync\b', 'an async function'],
        ['await ', 'an await']
    ];
    for (const [token, what] of forbidden) {
        const hit = token.startsWith('\\b') ? new RegExp(token).test(source) : source.includes(token);
        assert.equal(hit, false,
            'the page-side recorder must not use ' + what + ' (' + token + '): a segment that had to be ' +
            'waited for is a boot that was changed to be observable, and this job measures, it does not ' +
            'change');
    }

    // `requestAnimationFrame` used to stand in that table as a ban on the token anywhere in this file.
    // It is not forbidden outright any more, and the reason is one path rather than the boot: after a
    // resume the page has drawn no frame yet, and the browser's only "next frame" is
    // `requestAnimationFrame`, so the resume chain has to ask for one. T-57's DoD 2 and its `Corrections`
    // of 2026-11-25 say so, and CRD 0001 item 4 names this very assertion.
    //
    // What is left is a bound, not a hole: at most two literal call sites in the whole file, and no loop
    // inside the innermost function that holds a call site. Two frames asked for one after another is a
    // bounded wait; three call sites are a second chain nobody would see while reading the first; and a
    // frame asked for from inside a `for (` or a `while (` is the poll the old ban existed to stop.
    const RAF_CALL = 'requestAnimationFrame(';
    const rafSites = indexesOf(source, RAF_CALL);
    assert.equal(rafSites.length <= 2, true,
        'the page-side file asks for a frame ' + rafSites.length + ' times: `' + RAF_CALL + '` occurs ' +
        (rafSites.length === 0 ? 'nowhere' : 'at offset(s) ' + rafSites.join(', ')) + '. One resume may ' +
        'wait for at most two frames, in one chain; a third call site is a second chain, which is a wait ' +
        'this file must not grow into a poll');
    for (const at of rafSites) {
        const body = functionBodyAround(source, at);
        assert.notEqual(body, null,
            'the frame asked for at offset ' + at + ' is not inside any function body. The one place a ' +
            'frame may be asked for is the resume chain, and a call site nothing encloses cannot be shown ' +
            'to be bounded by the loop check below');
        const loop = /\b(for|while)\s*\(/.exec(body);
        const shown = loop === null ? '' : ' around `' + excerptAt(body, loop.index) + '`';
        assert.equal(loop, null,
            'the frame asked for at offset ' + at + ' sits in a function body that holds a loop' + shown +
            ': two frames asked for one after another is a bounded wait, but a frame asked for from ' +
            'inside a `for (` or a `while (` is exactly the poll the old ban was there to stop');
    }

    const writes = [
        '.classList.add(', '.classList.remove(', '.classList.toggle(', '.textContent =', '.innerHTML',
        '.appendChild(', '.removeChild(', '.insertBefore(', '.remove()', '.style.', 'setAttribute(',
        'hideSplash'
    ];
    for (const write of writes) {
        assert.equal(source.includes(write), false,
            'the page-side recorder must not contain `' + write + '`: this job adds a reading of the ' +
            'splash, never a write to it. #splash and its classes belong to upstream\'s hideSplash()');
    }
});

/** A page whose `#splash-status` exists, with an observer recorder in place of a browser. */
function makeSegmentPage() {
    let clock = 100;
    let text = '';
    let writes = 0;
    const observers = [];

    const status = {};
    Object.defineProperty(status, 'textContent', {
        get: () => text,
        set: (value) => {
            text = String(value);
            writes++;
        }
    });

    function classListOf(node) {
        return {
            contains: (name) => String(node.className === undefined ? '' : node.className).split(' ')
                .includes(name)
        };
    }

    const splash = { className: 'splash' };
    splash.classList = classListOf(splash);
    const body = { className: 'body' };
    body.classList = classListOf(body);
    const root = {
        matches: () => false,
        querySelector: () => null
    };

    const document = {
        readyState: 'interactive',
        body,
        documentElement: root,
        getElementById: (id) => {
            if (id === 'splash-status') {
                return status;
            }
            return id === 'splash' ? splash : null;
        },
        addEventListener: () => {},
        querySelector: () => null
    };

    class FakeObserver {
        constructor(callback) {
            this.callback = callback;
            this.disconnected = false;
            this.target = null;
            observers.push(this);
        }

        observe(target, options) {
            this.target = target;
            this.options = options;
        }

        disconnect() {
            this.disconnected = true;
        }

        fire(records) {
            if (this.disconnected) {
                return;
            }
            this.callback(records);
        }
    }

    const window = {
        document,
        MutationObserver: FakeObserver,
        performance: {
            now: () => clock,
            getEntriesByType: () => []
        }
    };

    return {
        window,
        document,
        status,
        get writes() {
            return writes;
        },
        now: () => clock,
        setClock(value) {
            clock = value;
        },
        /** Upstream's own write, straight to the text: the setter above is the overlay's and stays 0. */
        setStatus(value) {
            text = value;
        },
        statusObservers: () => observers.filter((observer) => observer.target === status),
        /** The mutation callback runs once per batch of records, as the browser's does. */
        flushStatus() {
            for (const observer of observers) {
                if (observer.target === status) {
                    observer.fire([{ type: 'childList', target: status }]);
                }
            }
        },
        report(page) {
            return JSON.parse(window[page.PAGE_PHASES_GLOBAL].report(PAGE));
        }
    };
}
