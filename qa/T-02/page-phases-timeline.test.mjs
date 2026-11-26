// Task: T-02 (job page-boot) — the in-page timeline: one real cold start, turned into named spans.
// Traceability: `docs/tasks/tasks.md` v2, T-02's DoD 1 (a pure function over hilog lines that never
//   answers 0 for a phase nothing observed), DoD 2 (this case proves itself able to fail: a phase torn
//   out is NAMED, a garbage timestamp is refused, the same capture twice gives the same answer) and
//   DoD 3 (the four spans must explain the 1554 ms the previous job measured between
//   `[PROBE] page end` and `[MEASURE-DIAG] gate open`).
//
// What the task asks, in the code map's words: T-01 let the page record its own moments
// (`[MEASURE-PHASE]` lines, page clock, origin = navigation start). This task makes those numbers
// REPLAYABLE - a parser that takes the lines of a `hdc shell hilog` dump and returns the phases, the
// spans between them, and the two host-side numbers that sit on the other clock.
//
// Two clocks, and this file keeps them apart on purpose (code map `G-02`):
//
//   - PAGE time: every `ms=` on a `[MEASURE-PHASE]` line, `performance.now()` on the page, origin
//     navigation start. Every phase and every span here is page time.
//   - HOST time: `[MEASURE-DIAG] gate open waitedMs=<n>`, counted by `host/PageReport.ets` from its
//     own `onPageEnd` to the poll that saw the tree. It is NOT page time, and the two differ by the
//     host's poll interval (500 ms); that difference is what `hostWait.pollingGapMs` names.
//
// The one join between them is `[PROBE] page end` (hilog epoch) <-> `phase=load-end` (page ms), the
// same event seen by two clocks. `join.pageClockOriginEpochMs` is what that gives, and nothing else
// in this file may be read as a wall-clock moment.
//
// The fixture `page-boot.fixture.txt` is ONE real cold start, captured on 2026-11-25 from the user's
// phone (`8AZUT26915005580`) with `hdc shell hilog -x -v epoch`, after `aa force-stop` + `aa start`,
// following `hdc install -r` (no uninstall, no data cleared). It is trimmed, not edited: every line in
// it is a line the device printed in that one run, and the trim only dropped the ~23 000 lines whose
// markers are not part of this timeline. The numbers below were read off it BY HAND first and are
// written here as literals: a case that computed them from the parser would agree with any parser.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import {
    GATE_OPEN_MARKER,
    NO_SPAN_MS,
    PAGE_BOOT_CHAIN,
    PAGE_END_MARKER,
    PAGE_PHASE_MARKER,
    PAGE_PHASE_NAMES,
    PAGE_PHASES_VERSION,
    epochOfPhaseMs,
    parsePageTimeline
} from '../../entry/src/main/ets/core/page-phases.ts';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, '..', '..');
const FIXTURE = join(here, 'page-boot.fixture.txt');
const SOURCE = join(repoRoot, 'entry', 'src', 'main', 'ets', 'core', 'page-phases.ts');
const PRODUCER = join(repoRoot, 'compatibility', 'overlay', 'standalone', '95-page-phases.js');

/** The page the loopback server answers: the same string the `[MEASURE]` and `[MEASURE-PHASE]` lines carry. */
const PAGE = 'http://127.0.0.1:19281/index.html';

/**
 * The eight moments the page recorded in this one cold start, in the producer's order, on the page
 * clock (origin = navigation start). Read off `page-boot.fixture.txt` by eye:
 *   phase=script-start ms=280.7, dom-ready 295.4, first-paint 796.0, first-contentful-paint 1112.0,
 *   load-end 315.1, body-mobile 1000.5, first-tree-row 1747.5, splash-hidden 1779.9.
 * Note the order is the PRODUCER's, not time order: `load-end` (315.1) happens before `first-paint`
 * (796.0), and that is exactly why the spans below follow a declared chain and not this list.
 */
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

/**
 * The three spans of the boot chain, by subtraction on the page clock:
 *   load-end         315.1 -> body-mobile    1000.5 = 685.4   (upstream boots, incl. the DB open)
 *   body-mobile     1000.5 -> first-tree-row 1747.5 = 747.0   (the tree renders to its first row)
 *   first-tree-row  1747.5 -> splash-hidden  1779.9 =  32.4   (upstream hides the splash)
 */
const REAL_SPANS = [
    { from: 'load-end', to: 'body-mobile', ms: 685.4, absentReason: '' },
    { from: 'body-mobile', to: 'first-tree-row', ms: 747.0, absentReason: '' },
    { from: 'first-tree-row', to: 'splash-hidden', ms: 32.4, absentReason: '' }
];

/** `load-end` -> `first-tree-row` on the page clock: 1747.5 - 315.1. */
const REAL_LOAD_END_TO_TREE_ROW = 1432.4;
/** `load-end` -> `splash-hidden`: 1779.9 - 315.1. The chain's total, and the sum of the three spans. */
const REAL_LOAD_END_TO_SPLASH_HIDDEN = 1464.8;
/** `[PROBE] page end` in this capture, as `hilog -v epoch` prints it: 1795561937.706. */
const REAL_PAGE_END_EPOCH_MS = 1795561937706;
/** `[MEASURE-DIAG] gate open waitedMs=1561` - HOST time, from the host's own `onPageEnd`. */
const REAL_GATE_WAITED_MS = 1561;

function realLines() {
    assert.equal(existsSync(FIXTURE), true, 'the capture is missing: ' + FIXTURE);
    return readFileSync(FIXTURE, 'utf8').split(/\r?\n/).filter((line) => line.length > 0);
}

/** The capture with one phase's line replaced by an `absent` line, as the page itself would write it. */
function phaseAbsent(lines, name, reason) {
    return lines.map((line) => {
        if (!line.includes(' phase=' + name + ' ')) {
            return line;
        }
        return line.replace(new RegExp(' phase=' + name + ' ms=[0-9.]+$'),
            ' phase=' + name + ' state=absent reason=' + reason);
    });
}

/** The capture with one phase line deleted outright - a hand-trimmed dump that lost a line. */
function phaseDeleted(lines, name) {
    return lines.filter((line) => !line.includes(' phase=' + name + ' '));
}

/** The capture with its `summary` counts rewritten, so a crafted dump keeps its own books straight. */
function withSummary(lines, observed, absent) {
    return lines.map((line) => {
        if (!line.includes(' summary phases=')) {
            return line;
        }
        return line.replace(/ summary phases=\d+\/\d+ absent=\d+ /,
            ' summary phases=' + observed + '/' + PAGE_PHASE_NAMES.length + ' absent=' + absent + ' ');
    });
}

/** The capture with one phase's moment moved, keeping the summary consistent. */
function phaseAt(lines, name, ms) {
    return lines.map((line) => {
        if (!line.includes(' phase=' + name + ' ms=')) {
            return line;
        }
        return line.replace(new RegExp(' phase=' + name + ' ms=[0-9.]+$'), ' phase=' + name + ' ms=' + ms);
    });
}

/** The span between two named phases, or undefined. */
function spanOf(timeline, from, to) {
    return timeline.spans.find((span) => span.from === from && span.to === to);
}

// ---------------------------------------------------------------------------------------------------
// 1. The real capture, as one table. DoD 2 (a real fixture gives the spans and the total) and DoD 3.
// ---------------------------------------------------------------------------------------------------

test('DoD 2: the real capture gives every phase, the three spans and the total, on the page clock', () => {
    const timeline = parsePageTimeline(realLines());

    assert.equal(timeline.parserVersion, PAGE_PHASES_VERSION,
        'a stored table must be readable against the parser that produced it');
    assert.equal(timeline.page, PAGE, 'the lines name the page they are about; the answer must carry it');
    assert.deepEqual(timeline.phases, REAL_PHASES,
        'the eight moments the page recorded in this run, as the device printed them');
    assert.deepEqual(timeline.spans, REAL_SPANS,
        'the three spans of the boot chain, by subtraction on the page clock');
    assert.equal(timeline.loadEndToTreeRowMs, REAL_LOAD_END_TO_TREE_ROW,
        'load-end -> first-tree-row: the page-side number the host\'s waitedMs is compared with');
    assert.equal(timeline.loadEndToSplashHiddenMs, REAL_LOAD_END_TO_SPLASH_HIDDEN,
        'load-end -> splash-hidden: the chain\'s total');

    // The spans must ADD UP to the chain's total: a moment silently dropped between two spans would
    // leave a gap no reader could see, and the total would stop explaining anything.
    const sum = timeline.spans.reduce((total, span) => total + span.ms, 0);
    assert.equal(Math.round(sum * 10) / 10, REAL_LOAD_END_TO_SPLASH_HIDDEN,
        'the three spans must sum to load-end -> splash-hidden');

    assert.deepEqual(timeline.largestSpan, { from: 'body-mobile', to: 'first-tree-row', ms: 747, absentReason: '' },
        'the largest span of this run: the tree rendering, from the device class on <body> to the first ' +
        '.tn-tree-row in the DOM');
});

// ---------------------------------------------------------------------------------------------------
// 2. Absent is absent - never a zero, never a substituted moment. DoD 1.
// ---------------------------------------------------------------------------------------------------

test('DoD 1: a phase the page could not observe is absent with its reason, and no span invents a 0', () => {
    const timeline = parsePageTimeline(realLines());

    // The two phases the page has no honest signal for (code map G-01), in the producer's order.
    assert.deepEqual(timeline.absent, [
        { name: 'db-open', reason: 'not-observable' },
        { name: 'upstream-mounted', reason: 'not-observable' }
    ], 'the page reported these two absent with a reason; the parser must carry the reason through');
    for (const missing of timeline.absent) {
        assert.equal(timeline.phases.some((phase) => phase.name === missing.name), false,
            missing.name + ' must not appear among the observed phases as well');
    }
    assert.equal(timeline.spans.some((span) => span.ms === 0), false,
        'no span may be 0 as a stand-in: 0 ms is a plausible number, it travels into a report, and ' +
        'nobody looks at it again');

    // Now a chain phase the page WAS able to observe but a dump says it did not reach: the split
    // across it disappears and says why, while the total from load-end to the first tree row - a
    // difference of two moments that ARE observed - survives.
    const crafted = withSummary(phaseAbsent(realLines(), 'body-mobile', 'not-recorded'), 7, 3);
    const partial = parsePageTimeline(crafted);

    const across = spanOf(partial, 'load-end', 'body-mobile');
    assert.equal(across.ms, NO_SPAN_MS,
        'the span across a phase nobody observed must have no value, not a value that fills the hole');
    assert.equal(across.absentReason, 'not-recorded',
        'and it must carry the reason the page gave for that phase');
    assert.equal(spanOf(partial, 'body-mobile', 'first-tree-row').ms, NO_SPAN_MS);
    assert.equal(spanOf(partial, 'first-tree-row', 'splash-hidden').ms, 32.4,
        'a span with both ends observed is still a measurement');
    assert.equal(partial.loadEndToTreeRowMs, REAL_LOAD_END_TO_TREE_ROW,
        'load-end -> first-tree-row does not need the phases in between: both of its ends were observed');
    assert.equal(partial.absent.some((missing) => missing.name === 'body-mobile'), true);
});

// ---------------------------------------------------------------------------------------------------
// 3. A capture that lost a line is refused by name. DoD 1 and DoD 2.
// ---------------------------------------------------------------------------------------------------

test('DoD 2: a phase torn out of the capture is refused by name, not quietly left out', () => {
    assert.throws(() => parsePageTimeline(phaseDeleted(realLines(), 'body-mobile')),
        (error) => {
            assert.match(error.message, /body-mobile/,
                'the refusal must name the phase the capture is missing');
            assert.match(error.message, /missing/i, 'and it must say the table is incomplete');
            return true;
        },
        'the phase set is closed, so a dump with nine of ten lines is a truncated dump, not a shorter ' +
        'timeline: answering with what is left would make "the dump is short" and "the boot skipped a ' +
        'step" look the same');

    // The same rule for a name nobody declared: a typo must not become an eleventh phase.
    const typo = realLines().map((line) => line.replace(' phase=dom-ready ', ' phase=domcontentloaded '));
    assert.throws(() => parsePageTimeline(typo), /domcontentloaded/,
        'a phase name outside the closed set must be refused by name, not adopted');
});

// ---------------------------------------------------------------------------------------------------
// 4. A line this parser cannot read is refused, and the refusal names it. DoD 2.
// ---------------------------------------------------------------------------------------------------

test('DoD 2: a garbage timestamp is refused, and the refusal names the phase and the line', () => {
    // A phase line ends with its moment, so these replacements are anchored to the line's end: an
    // unanchored `ms=1000.5 ` would match nothing, the case would test the untouched capture, and it
    // would then fail for a reason that is not the one it claims to test.
    const garbage = realLines().map((line) => line.replace(/ phase=body-mobile ms=[0-9.]+$/,
        ' phase=body-mobile ms=10x0.5'));
    assert.throws(() => parsePageTimeline(garbage), (error) => {
        assert.match(error.message, /body-mobile/, 'the refusal must name the phase whose moment is garbage');
        assert.match(error.message, /10x0\.5/, 'and quote the token, so the reader can find the line');
        return true;
    }, 'a moment that does not parse is not 0 and is not NaN in a report: it stops the parse');

    // `Number('')` is 0, which is exactly the value this parser must never invent.
    const emptyMs = realLines().map((line) => line.replace(/ phase=body-mobile ms=[0-9.]+$/,
        ' phase=body-mobile ms='));
    assert.throws(() => parsePageTimeline(emptyMs), /body-mobile/,
        'an empty ms= is the case Number("") would turn into 0 - it must be refused, not absorbed');

    const otherVersion = realLines().map((line) => line.replace('] v=1 ', '] v=2 '));
    assert.throws(() => parsePageTimeline(otherVersion), /v=2/,
        'a reader that meets another version of the answer format must refuse it rather than guess');
});

test('DoD 2: a capture holding no phase line at all is refused - not an empty table, not zeros', () => {
    const noPhases = realLines().filter((line) => !line.includes(PAGE_PHASE_MARKER));
    assert.equal(noPhases.length > 0, true, 'the rest of the capture is still there');
    assert.throws(() => parsePageTimeline(noPhases), /phase/i,
        'a parser that answers an empty table for a dump it could not read is worse than one that ' +
        'throws: the report then says "the boot spent no time anywhere"');
    assert.throws(() => parsePageTimeline([]), /line/i, 'and an empty list is not a capture either');
});

// ---------------------------------------------------------------------------------------------------
// 5. The same capture twice, and the input left alone. DoD 2 and the M1 DoD ("recomputable, not one
//    person's reading of a log").
// ---------------------------------------------------------------------------------------------------

test('DoD 2: two runs over the same input give the same answer, and the input is not touched', () => {
    const lines = realLines();
    const before = lines.slice();

    const first = parsePageTimeline(lines);
    const second = parsePageTimeline(lines);
    assert.deepEqual(second, first,
        'the same capture must give the same table: this is what makes the numbers recomputable by ' +
        'somebody who was not there when they were taken');
    assert.deepEqual(lines, before,
        'the parser must not reorder or rewrite the lines it was handed; a caller that keeps its own ' +
        'copy would be parsing something else the second time');
});

// ---------------------------------------------------------------------------------------------------
// 6. Two loads in one buffer. Same refusal the previous job's timeline makes, one level down.
// ---------------------------------------------------------------------------------------------------

test('DoD 2: two page loads in one capture are refused, naming the phase that appears twice', () => {
    const doubled = realLines().concat(realLines().map((line) => line.replace(' ms=280.7', ' ms=290.7')));
    assert.throws(() => parsePageTimeline(doubled), (error) => {
        assert.match(error.message, /script-start/, 'the refusal must name the phase that appears twice');
        assert.match(error.message, /twice|two/i, 'and say that the capture holds two loads');
        return true;
    }, 'a buffer with two loads holds two tables; picking one of them would give a table nobody ran');
});

test('DoD 2: a summary that disagrees with the lines it summarizes is refused, not resolved', () => {
    const lying = withSummary(realLines(), 9, 1);
    assert.throws(() => parsePageTimeline(lying), (error) => {
        assert.match(error.message, /9/, 'the refusal must quote the summary\'s own count');
        assert.match(error.message, /8/, 'and the count the lines really add up to');
        return true;
    }, 'the summary is the page\'s own statement of how many phases it wrote; when it and the lines ' +
        'disagree, one of them is not from this run');
});

// ---------------------------------------------------------------------------------------------------
// 7. The two clocks. DoD 3.
// ---------------------------------------------------------------------------------------------------

test('DoD 3: the join is [PROBE] page end <-> phase=load-end, and it is claimed only when it exists', () => {
    const timeline = parsePageTimeline(realLines());
    assert.notEqual(timeline.join, null, 'this capture was taken with `hilog -v epoch`, so it can be joined');
    assert.equal(timeline.join.pageEndEpochMs, REAL_PAGE_END_EPOCH_MS,
        'the epoch of the `[PROBE] page end` line: the host\'s `onPageEnd`');
    assert.equal(timeline.join.loadEndMs, 315.1,
        'the page clock\'s own moment for the same event: `loadEventEnd`');
    assert.equal(timeline.join.pageClockOriginEpochMs, 1795561937390.9,
        'page clock zero = pageEnd - loadEnd. It must sit just after `[HTTP] loadUrl attempt=1` ' +
        '(1795561937.388), which is when the navigation that zero starts from was asked for');

    // One worked example, so a reader can place ANY phase on the wall clock: first-tree-row.
    assert.equal(epochOfPhaseMs(timeline.join, 1747.5), 1795561939138.4,
        'epoch(ms) = pageClockOriginEpochMs + ms - the only wall-clock moment this file can produce');

    // A capture with no `[PROBE] page end` line has no join, and says so. It must not answer 0.
    const noProbe = realLines().filter((line) => !line.includes(PAGE_END_MARKER));
    assert.equal(parsePageTimeline(noProbe).join, null,
        'without the anchor there is no origin, and an origin of 0 would place every phase in 1970');

    // A `[PROBE] page end` line with a local-format prefix (`11-25 10:21:47.273`) carries no epoch.
    const localPrefix = realLines().map((line) => line.includes(PAGE_END_MARKER)
        ? line.replace(/^[0-9]+\.[0-9]+ /, '11-25 10:21:47.273 ') : line);
    assert.equal(parsePageTimeline(localPrefix).join, null,
        'the local prefix has no year, so it is not an epoch and the join is not claimed');
});

test('DoD 3: page time and host wait are two numbers, and the host\'s poll gap is named separately', () => {
    const timeline = parsePageTimeline(realLines());
    assert.notEqual(timeline.hostWait, null);
    assert.equal(timeline.hostWait.gateWaitedMs, REAL_GATE_WAITED_MS,
        '`[MEASURE-DIAG] gate open waitedMs=`: HOST time, from the host\'s own `onPageEnd` to the poll ' +
        'that saw the tree');
    assert.equal(timeline.hostWait.pageTreeRowMs, REAL_LOAD_END_TO_TREE_ROW,
        'the same stretch on the PAGE clock: load-end -> first-tree-row. The two must not be spelled ' +
        'with two different values');
    assert.equal(timeline.hostWait.pageTreeRowMs, timeline.loadEndToTreeRowMs);
    assert.equal(timeline.hostWait.pollingGapMs, 128.6,
        '1561 - 1432.4: the host looked for the tree on its own 500 ms schedule, so it saw a tree that ' +
        'was already there up to one interval late. This is NOT page time and nothing on the page ' +
        'took 128.6 ms');
    assert.match(timeline.hostWait.rule, /poll/i,
        'the difference has to be named in words wherever it is reported, or the next reader adds it ' +
        'to the page\'s own cost');

    // No gate line in the capture means no host number - not a zero.
    const noGate = realLines().filter((line) => !line.includes(GATE_OPEN_MARKER));
    assert.equal(parsePageTimeline(noGate).hostWait, null,
        'a capture that never saw the gate open cannot say what the host waited');
});

// ---------------------------------------------------------------------------------------------------
// 8. The declared boot order is enforced. A negative span is a sign of a mixed-up capture.
// ---------------------------------------------------------------------------------------------------

test('DoD 2: moments out of the declared boot order are refused, not printed as a negative span', () => {
    // body-mobile is the readiness gate's own condition, so it cannot precede the load event that
    // started the boot. A capture that says otherwise is not one boot, whatever it looks like.
    const swapped = phaseAt(realLines(), 'body-mobile', 100.0);
    assert.throws(() => parsePageTimeline(swapped), (error) => {
        assert.match(error.message, /body-mobile/);
        assert.match(error.message, /load-end/);
        return true;
    }, 'a span of -215.1 ms is not a duration; the capture, not the arithmetic, is what is wrong');
});

// ---------------------------------------------------------------------------------------------------
// 9. What the module is allowed to be. DoD 1 and the stack rules for `core/*.ts`.
// ---------------------------------------------------------------------------------------------------

test('DoD 1: the module is pure - no @ohos, no Date, no file, no environment, no default export', () => {
    const source = readFileSync(SOURCE, 'utf8')
        .replace(/\/\*[\s\S]*?\*\//g, ' ')
        .replace(/(^|[^:\\])\/\/.*$/gm, '$1');
    for (const forbidden of ['@ohos', 'Date', 'process.', 'require(', 'readFileSync', 'node:fs', 'node:path']) {
        assert.equal(source.includes(forbidden), false,
            'core/page-phases.ts must not mention ' + forbidden + ': plain Node loads this file, and a ' +
            'parser that reads a clock, a file or the environment is not a function of its input');
    }
    for (const forbidden of ['export default', 'enum ', 'namespace ']) {
        assert.equal(source.includes(forbidden), false,
            'the stack rules for core/*.ts forbid ' + forbidden.trim() + ' (ArkTS does not compile them)');
    }
});

test('the parser\'s phase set is the producer\'s: one closed set, not two spellings of it', async () => {
    assert.equal(existsSync(PRODUCER), true, 'the page-side recorder is the writer of these lines: ' + PRODUCER);
    const producer = await import(pathToFileURL(PRODUCER).href);
    assert.deepEqual(PAGE_PHASE_NAMES, producer.PHASE_NAMES,
        'the parser reads the lines 95-page-phases.js writes; if the two lists of names drift apart, the ' +
        'parser refuses every real capture for a phase that was never meant to exist');
    assert.equal(PAGE_PHASE_MARKER, producer.PHASE_MARKER);
    assert.deepEqual(PAGE_BOOT_CHAIN, ['load-end', 'body-mobile', 'first-tree-row', 'splash-hidden'],
        'the four phases the job measures spans between - the two endpoints the host can see plus the ' +
        'two moments that split them');
});
