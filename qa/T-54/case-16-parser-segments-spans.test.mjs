// Task: T-54 (job `boot-segments`) — the parser's segment table, and the spans between adjacent
// segments, read from the four real cold starts.
// Traceability: `docs/tasks/tasks.md` v2, T-54's DoD 5 — "`page-phases.ts` reads out `segments` (a name
//   plus a moment, or the reason this run has none) and `segmentSpans` (the difference of two adjacent
//   OBSERVED segments; an end the run never reached makes it `NO_SPAN_MS`, never a 0)".
//
// WHAT THIS FILE PROVES, for each of `docs/evidence/boot-segments/run-1.txt` … `run-4.txt`:
//   1. `segments` holds exactly nine entries, in `SEGMENT_NAMES` order, one per declared name;
//   2. an observed segment carries the capture's OWN `ms=` number, and a segment the run never reached
//      carries the capture's own reason and claims no moment at all;
//   3. `segmentSpans` holds exactly eight spans, one per adjacent pair of the nine, in declared order —
//      a pair skipped is a hole, and a hole reads as "that step took no time";
//   4. a pair with both ends observed is the LATER minus the EARLIER, computed here from the raw text;
//   5. a pair with an end the run never reached is `NO_SPAN_MS`, and is neither 0 nor absent.
//
// HOW IT STAYS INDEPENDENT of the thing it measures. The expected table is built by this file from the
// raw `[MEASURE-SEGMENT]` text of the same capture: its own regular expression over the line, its own
// subtraction, its own rounding. It never reads the parser's intermediate `spans`, and it never reads
// `docs/evidence/boot-segments/README.md` — the page of numbers beside the captures is the very thing
// this case exists to be able to contradict. A parser that answered a plausible table agreeing with
// that page while disagreeing with the lines would go red here.
//
// WHAT IT CANNOT PROVE: that the nine moments are the truth about those four launches. The captures are
// the only witness to that — the device is not reachable from a Node suite — and a parser that shifted
// every number by one constant would still agree with a capture shifted the same way. Recorded in
// `qa/gaps.md`.
//
// Why not the engineer's own parser test: `qa/T-54/case-01-segments.test.mjs` decides the parser against
// a capture built by hand and walks the two halves to their endpoint. This case decides it against the
// four captures as they came off the phone, and its arithmetic is a second implementation.
//
// `QA_BOOT_SEGMENTS_EVIDENCE` — an optional directory to read the captures from instead of the
// repository's own. It exists for one thing only: the crew's rule that a deliberate red is allowed
// inside a throwaway copy (`mktemp -d`), never in the working tree. Nothing in a normal run sets it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { NO_SPAN_MS, SEGMENT_NAMES, parsePageTimeline } from '../../entry/src/main/ets/core/page-phases.ts';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, '..', '..');
const EVIDENCE = process.env.QA_BOOT_SEGMENTS_EVIDENCE
    ? resolve(process.env.QA_BOOT_SEGMENTS_EVIDENCE)
    : join(repoRoot, 'docs', 'evidence', 'boot-segments');

/** The four cold starts T-54's DoD 6 asks for, by name, so a lost capture is red and not "three runs". */
const RUNS = ['run-1.txt', 'run-2.txt', 'run-3.txt', 'run-4.txt'];

/**
 * One `[MEASURE-SEGMENT]` line, as this case reads it — the line format from the task row's Outputs:
 * `[MEASURE-SEGMENT] v=1 page=<url> name=splash-<phase>` then either `ms=<number>` or
 * `state=absent reason=not-reached`. Both forms are anchored at the end of the line, so a line carrying
 * BOTH a moment and `state=absent` fails to match here instead of being resolved by guess.
 */
const SEGMENT_LINE = /^\[MEASURE-SEGMENT\] v=1 page=\S+ name=(splash-[a-z-]+) (?:ms=([0-9]+(?:\.[0-9]+)?)|state=(absent) reason=([a-z-]+))$/;

/** The nine names, read from the parser so a rename there is a red here and not a silent skip. */
const NAMES = SEGMENT_NAMES;

/** One decimal, the precision the page writes — the same rounding the parser applies, on our own numbers. */
function round1(value) {
    return Math.round(value * 10) / 10;
}

/** A number as a failure message should say it: `NO_SPAN_MS` is a word, not a duration. */
function say(ms) {
    return ms === NO_SPAN_MS ? 'NO_SPAN_MS' : ms + ' ms';
}

/** The four captures, as lines. A missing one is red: "three runs" must not pass for "the four". */
function readRun(run) {
    const path = join(EVIDENCE, run);
    assert.equal(existsSync(path), true,
        'the capture is missing: ' + path + '. T-54 DoD 6 asks for 3-5 cold starts committed under ' +
        'docs/evidence/boot-segments/, and this case reads run-1..4 by name');
    return readFileSync(path, 'utf8').split(/\r?\n/).filter((line) => line.length > 0);
}

/**
 * This case's OWN reading of one capture's segment lines: name -> the moment, or the reason there is none.
 *
 * `ms` is `null` for an unreached segment, which is a word this file uses for "no moment claimed"; the
 * capture's raw `ms=` text is kept as well, so the comparison below can be exact to the character and not
 * only to the float.
 */
function rawSegmentsOf(lines, run) {
    const out = new Map();
    for (const line of lines) {
        const at = line.indexOf('[MEASURE-SEGMENT]');
        if (at < 0) {
            continue;
        }
        const tail = line.substring(at).trim();
        const match = SEGMENT_LINE.exec(tail);
        assert.notEqual(match, null,
            run + ': this case cannot read a segment line it was handed, so it cannot compare the parser ' +
            'against it. Either the line is not the format the task row declares, or it carries a moment ' +
            'and `state=absent` at once: ' + tail);
        const name = match[1];
        assert.equal(out.has(name), false,
            run + ': ' + name + ' appears twice in this capture, so the buffer holds two page loads');
        if (match[3] === 'absent') {
            out.set(name, { ms: null, text: null, reason: match[4] });
        } else {
            out.set(name, { ms: Number(match[2]), text: match[2], reason: null });
        }
    }
    return out;
}

/** The eight adjacent pairs of `NAMES`, in declared order, as `from→to` keys. */
function pairsOf(names) {
    const out = [];
    for (let index = 1; index < names.length; index++) {
        out.push(names[index - 1] + '→' + names[index]);
    }
    return out;
}

/**
 * The span table this case expects, computed from the capture's own numbers.
 *
 * A pair with both ends observed is the later minus the earlier. A pair with an end the run never
 * reached has NO value, and the reason it carries is the reason the page gave for that end.
 */
function expectedSpansOf(raw, run) {
    const out = new Map();
    for (const key of pairsOf(NAMES)) {
        const [from, to] = key.split('→');
        const a = raw.get(from);
        const b = raw.get(to);
        assert.notEqual(a, undefined, run + ': ' + from + ' has no segment line, so ' + key + ' has no ends');
        assert.notEqual(b, undefined, run + ': ' + to + ' has no segment line, so ' + key + ' has no ends');
        if (a.ms === null || b.ms === null) {
            out.set(key, { from, to, ms: NO_SPAN_MS, absentReason: (a.ms === null ? a : b).reason });
            continue;
        }
        out.set(key, { from, to, ms: round1(b.ms - a.ms), absentReason: '' });
    }
    return out;
}

/**
 * The core comparison: one capture's `segmentSpans` against the table this case computed for it.
 *
 * Every failure names the run and the pair, because "a span is wrong" is not a report anybody can act
 * on: the reader needs to know which of eight numbers, in which of four launches, and what the lines say.
 */
function assertSegmentSpans(timeline, expected, run) {
    assert.equal(Array.isArray(timeline.segmentSpans), true,
        run + ': the answer carries no `segmentSpans` array. T-54 DoD 5 names that field, and a case ' +
        'that accepted another spelling would be measuring a different answer');

    const got = new Map();
    for (const span of timeline.segmentSpans) {
        const key = span.from + '→' + span.to;
        assert.equal(got.has(key), false, run + ': two spans for the pair ' + key);
        assert.equal(NAMES.indexOf(span.from) >= 0 && NAMES.indexOf(span.to) >= 0, true,
            run + ': the span ' + key + ' has an end that is not a declared segment. `segmentSpans` walks ' +
            'segment to segment only, and a span to a phase would be a second, unnamed table');
        assert.equal(NAMES.indexOf(span.to) - NAMES.indexOf(span.from), 1,
            run + ': the span ' + key + ' joins two segments that are not adjacent, so the table would ' +
            'skip the one between them');
        got.set(key, span);
    }

    // A pairwise report of what is missing and what is extra, so a hole is NAMED: "the table differs" is
    // not something a reader can act on, and "8 spans came back" does not say which pair vanished.
    const missing = [...expected.keys()].filter((key) => !got.has(key));
    const extra = [...got.keys()].filter((key) => !expected.has(key));
    assert.deepEqual(missing, [],
        run + ': no span was answered for ' + missing.join(', ') + '. A pair left out is a hole, and a ' +
        'hole reads as "that step took no time"');
    assert.deepEqual(extra, [],
        run + ': the answer carries span(s) for ' + extra.join(', ') + ', which are not adjacent pairs');
    assert.equal(timeline.segmentSpans.length, expected.size,
        run + ': ' + timeline.segmentSpans.length + ' segment span(s) for ' + expected.size +
        ' adjacent pair(s); one span per pair is the whole table');

    for (const [key, want] of expected) {
        const have = got.get(key);
        assert.notEqual(have, undefined, run + ': no span was answered for the pair ' + key);
        assert.equal(have.ms, want.ms,
            run + ': the span ' + key + ' came out ' + say(have.ms) + ', and the capture\'s own ms= ' +
            'values give ' + say(want.ms) + '. ' + (want.ms === NO_SPAN_MS
                ? 'One end of that pair was never reached, so it has no value at all - not a 0, and not a ' +
                  'moment borrowed from the other end'
                : 'The span between two observed segments is the later moment minus the earlier one'));
        assert.equal(have.absentReason, want.absentReason,
            run + ': the span ' + key + ' carries the reason "' + have.absentReason + '" and the capture ' +
            'gives "' + want.absentReason + '" for its ends');
        if (want.ms === NO_SPAN_MS) {
            assert.notEqual(have.ms, 0,
                run + ': the span ' + key + ' is 0, and one of its ends was never reached. 0 ms is a ' +
                'plausible duration that travels into a report and nobody looks at it again');
        }
    }
}

/**
 * One capture, parsed — and a refusal from the parser is reported as THIS capture's problem.
 *
 * Without this, the four runs are parsed while the list is built and the parser's own message arrives
 * with no capture attached: "segment splash-database is recorded before splash-sqlite" is a fine
 * sentence, but a reader holding four launches needs to know which one of them to open.
 */
function parseRun(lines, run) {
    try {
        return parsePageTimeline(lines);
    } catch (error) {
        assert.fail(run + ': the parser refused this capture, so its segment table and spans cannot be ' +
            'checked: ' + error.message);
    }
}

/** Every capture, read once: the four line lists, this case's own tables, and the parser's answers. */
function captures() {
    return RUNS.map((run) => {
        const lines = readRun(run);
        const raw = rawSegmentsOf(lines, run);
        return { run, lines, raw, timeline: parseRun(lines, run), expected: expectedSpansOf(raw, run) };
    });
}

// ---------------------------------------------------------------------------------------------------
// 1. Nine segments, one per declared name, in the declared order. DoD 5's first half.
// ---------------------------------------------------------------------------------------------------

test('DoD 5: each cold start answers exactly nine segments, in SEGMENT_NAMES order', () => {
    assert.equal(NAMES.length, 9, 'the declared set must be nine names, not ' + NAMES.length);

    for (const { run, raw, timeline } of captures()) {
        assert.equal(raw.size, 9,
            run + ': the capture holds ' + raw.size + ' segment line(s). The page writes one line per ' +
            'declared segment whatever it reached, so nine are expected');
        for (const name of NAMES) {
            assert.equal(raw.has(name), true, run + ': the capture has no line for ' + name);
        }

        assert.equal(Array.isArray(timeline.segments), true,
            run + ': the answer carries no `segments` array. T-54 DoD 5 names that field');
        assert.equal(timeline.segments.length, 9,
            run + ': `segments` holds ' + timeline.segments.length + ' entr(ies), and the set is nine. ' +
            'Nine absent entries would claim the run was watched; eight would drop a step silently');
        assert.deepEqual(timeline.segments.map((entry) => entry.name), NAMES,
            run + ': the segments must come back in the page\'s own order, one entry per declared name');
    }
});

// ---------------------------------------------------------------------------------------------------
// 2. The moment is the capture's own number; an unreached segment claims none. DoD 5.
// ---------------------------------------------------------------------------------------------------

test('DoD 5: an observed segment carries the capture\'s own ms=, an unreached one its reason and no moment', () => {
    for (const { run, raw, timeline } of captures()) {
        for (const entry of timeline.segments) {
            const line = raw.get(entry.name);
            assert.notEqual(line, undefined, run + ': ' + entry.name + ' is in the answer but not in the capture');

            if (line.ms === null) {
                // The capture says `state=absent reason=<reason>`: no moment was written on the line, so the
                // answer must claim none. The parser represents "no moment" the way `ChainSpan` does - the
                // `NO_SPAN_MS` sentinel, with the reason beside it - rather than by dropping the field, and
                // this case asserts the thing that matters to a reader of the table: no number here can be
                // read as a duration. DoD 5's words are "a name plus a moment, or the reason there is none".
                assert.equal(entry.ms, NO_SPAN_MS,
                    run + ': ' + entry.name + ' was never reached in this run and the answer gives it ' +
                    say(entry.ms) + '. It must have NO moment - `NO_SPAN_MS`, never a 0, never a number ' +
                    'borrowed from the step beside it');
                assert.equal(Number.isNaN(entry.ms), false, run + ': ' + entry.name + ' came back NaN');
                assert.equal(entry.ms >= 0, false,
                    run + ': ' + entry.name + ' was never reached, yet the answer gives it a non-negative ' +
                    'moment (' + entry.ms + '), which reads exactly like a measurement');
                assert.equal(entry.absentReason, line.reason,
                    run + ': ' + entry.name + ' was reported absent with reason "' + line.reason + '" and ' +
                    'the answer gives "' + entry.absentReason + '"');
                assert.notEqual(entry.absentReason, '',
                    run + ': ' + entry.name + ' has no moment and no reason, so nothing says why');
                continue;
            }

            assert.equal(entry.ms, line.ms,
                run + ': ' + entry.name + ' was observed at ms=' + line.text + ' in this capture and the ' +
                'answer gives ' + say(entry.ms));
            // The same value to the character, not only to the float: the page writes one decimal, and a
            // report that quoted five decimals of binary dust would invite a precision nobody measured.
            assert.equal(entry.ms.toFixed(1), line.text,
                run + ': ' + entry.name + ' must carry the capture\'s own ms=' + line.text + ', and it ' +
                'carries ' + entry.ms.toFixed(1));
            assert.equal(entry.absentReason, '',
                run + ': ' + entry.name + ' has a moment (' + entry.ms + ' ms) and still carries the ' +
                'reason "' + entry.absentReason + '"; one of the two is a lie');
        }
    }
});

// ---------------------------------------------------------------------------------------------------
// 3. Adjacent observed segments: the later minus the earlier, on the capture's own numbers. DoD 5.
// ---------------------------------------------------------------------------------------------------

test('DoD 5: every pair of adjacent observed segments is the later minus the earlier', () => {
    for (const { run, timeline, expected } of captures()) {
        assertSegmentSpans(timeline, expected, run);

        const measured = [...expected].filter(([, span]) => span.ms !== NO_SPAN_MS);
        assert.equal(measured.length, 5,
            run + ': ' + measured.length + ' of the 8 pairs have both ends observed and should be 5 ' +
            '(three pairs end on a segment this app never reaches)');

        // Named one at a time, so a wrong subtraction is quoted as "this pair, this run" and not as a
        // table that merely differs somewhere.
        for (const [key, want] of measured) {
            const have = timeline.segmentSpans.find((span) => span.from + '→' + span.to === key);
            assert.equal(have.ms, want.ms,
                run + ': the span ' + key + ' should be ' + say(want.ms) + ' by subtraction on this ' +
                'capture\'s own numbers, and it is ' + say(have.ms));
        }
    }
});

// ---------------------------------------------------------------------------------------------------
// 4. A pair with an unreached end has NO value - not 0, and not left out. DoD 5's fourth clause.
// ---------------------------------------------------------------------------------------------------

test('DoD 5: a pair with an end the run never reached is NO_SPAN_MS - not 0, and not skipped', () => {
    // The three pairs this app always leaves without a value, named here so the table's shape is on the
    // record and not only implied: splash-service-worker's status is only written while the page is not
    // yet controlled (main.ts's waitForServiceWorkerControl() returns at :56-59 when
    // navigator.serviceWorker.controller is set), so every start after the first installation never
    // writes it; and `splash-interface`'s status text is never written on this path (CRD 0001).
    const ALWAYS_NO_VALUE = [
        'splash-service-worker→splash-worker-modules',
        'splash-application→splash-interface',
        'splash-interface→splash-notes'
    ];

    for (const { run, timeline, expected } of captures()) {
        assertSegmentSpans(timeline, expected, run);

        const noValue = [...expected].filter(([, span]) => span.ms === NO_SPAN_MS).map(([key]) => key);
        assert.deepEqual(noValue.sort(), ALWAYS_NO_VALUE.slice().sort(),
            run + ': the pairs with no value should be exactly the three that end on an unreached ' +
            'segment, and they are ' + noValue.join(', '));

        for (const key of ALWAYS_NO_VALUE) {
            const span = timeline.segmentSpans.find((entry) => entry.from + '→' + entry.to === key);
            assert.notEqual(span, undefined,
                run + ': the pair ' + key + ' was skipped instead of answered. A skipped pair cannot be ' +
                'told from a step that took no time');
            assert.equal(span.ms, NO_SPAN_MS,
                run + ': the pair ' + key + ' has an end this run never reached, so it has no value. ' +
                'It came out ' + say(span.ms));
            assert.notEqual(span.ms, 0,
                run + ': the pair ' + key + ' was answered 0. 0 is the exact number the task forbids ' +
                'here: it is a plausible duration, it travels into a report, and nobody checks it again');
            assert.equal(span.absentReason, 'not-reached',
                run + ': the pair ' + key + ' must say why it has no value, in the capture\'s own words ' +
                '("not-reached"), and it says "' + span.absentReason + '"');
        }

        assert.equal(timeline.segmentSpans.some((span) => span.ms === NO_SPAN_MS && span.absentReason === ''),
            false, run + ': a span with no value must still carry the reason; an empty one says nothing');
    }
});

// ---------------------------------------------------------------------------------------------------
// 5. This case can fail. A table off by a tenth, and a 0 where there is no span, are both refused and
//    both named. DoD 5, and the crew's rule that a case nobody has seen red proves nothing.
// ---------------------------------------------------------------------------------------------------

test('DoD 5: the comparison refuses a span off by 0.1 and a 0 written where there is no span', () => {
    const { run, timeline, expected } = captures()[0];

    // One measured pair, moved by the smallest amount the page itself can express.
    const offBy = new Map(expected);
    const key = 'splash-sqlite→splash-database';
    const good = expected.get(key);
    assert.notEqual(good.ms, NO_SPAN_MS, 'the pair used by this self-check must be a measured one');
    offBy.set(key, { from: good.from, to: good.to, ms: round1(good.ms + 0.1), absentReason: '' });
    assert.throws(() => assertSegmentSpans(timeline, offBy, run), (error) => {
        assert.match(error.message, /splash-sqlite/, 'the refusal must name the pair');
        assert.match(error.message, /splash-database/, 'both ends of it, so the reader can find the lines');
        assert.match(error.message, new RegExp(run.replace(/\./g, '\\.')), 'and the run it came from');
        return true;
    }, 'a case whose expected table cannot be wrong would agree with any parser');

    // A pair with no value, answered 0: exactly the substitution DoD 5 forbids.
    const asZero = new Map(expected);
    const noValue = 'splash-interface→splash-notes';
    const absent = expected.get(noValue);
    assert.equal(absent.ms, NO_SPAN_MS, 'the pair used by this self-check must be one with no value');
    asZero.set(noValue, { from: absent.from, to: absent.to, ms: 0, absentReason: absent.absentReason });
    assert.throws(() => assertSegmentSpans(timeline, asZero, run), (error) => {
        assert.match(error.message, /splash-interface/, 'the refusal must name the pair answered 0');
        assert.match(error.message, /0/, 'and show the 0 it was answered');
        return true;
    }, '0 is the one number this check exists to refuse');

    // And a pair left out entirely: a skipped pair must not pass for a pair with no value.
    const short = new Map(expected);
    short.delete(noValue);
    assert.throws(() => assertSegmentSpans(timeline, short, run), /splash-interface/,
        'a table with a pair missing must be refused, not treated as a shorter table');
});
