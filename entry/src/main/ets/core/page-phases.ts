/**
 * The in-page timeline, as a pure function of a hilog dump (task T-02 of job `page-boot`).
 *
 * `T-01` made the page record its own moments: `compatibility/overlay/standalone/95-page-phases.js`
 * writes one `[MEASURE-PHASE]` line per phase, and `host/PageReport.ets` logs them. This file is the
 * half that makes those numbers replayable - `parsePageTimeline(lines)` takes the lines of a
 * `hdc shell hilog` capture and returns the phases, the spans between them, and the two host-side
 * numbers that live on the other clock.
 *
 * `T-54` of job `boot-segments` added the SEGMENTS: the same page writes one `[MEASURE-SEGMENT]` line
 * per step of the two halves the job before it could only see the ends of, cut by the text upstream
 * puts under the splash. They are read beside the phases into `segments` (a moment, or the reason this
 * run has none) and `segmentSpans` (the spans between adjacent segments), and the phase set itself is
 * untouched - `PAGE_PHASES_VERSION` and `PAGE_PHASE_NAMES` did not move, so every capture taken before
 * that job still parses and still answers no segments at all.
 *
 * ## Two clocks, and this file never mixes them
 *
 * Every `ms=` in this file is PAGE time: `performance.now()` inside the page, origin = navigation
 * start (code map `G-02`). The host's own `[MEASURE-DIAG] gate open waitedMs=` is HOST time, counted
 * from the host's `onPageEnd` to the poll that saw the tree, and it is carried in `hostWait` where
 * nothing adds it to a page number.
 *
 * The one join between the two is `[PROBE] page end` <-> `phase=load-end`: the same event (the entry
 * document finished loading) printed once by the host and once by the page. `join` holds what that
 * gives - page clock zero in epoch milliseconds - and `epochOfPhaseMs` is the only function here that
 * turns a page moment into a wall-clock one. A capture whose `[PROBE] page end` line carries no epoch
 * prefix has `join: null`, because a local `MM-DD HH:MM:SS.mmm` prefix has no year, and inventing one
 * would mean reading a clock the capture does not carry.
 *
 * ## What it refuses
 *
 * The phase set is closed (`PAGE_PHASE_NAMES`), so a capture is either whole or refused BY NAME:
 *
 *  - a phase the page reported `state=absent reason=<slug>` is ABSENT, with that reason, and every
 *    span that needs it has no value (`NO_SPAN_MS`). It is never bridged and never a `0 ms` span:
 *    `0` is a plausible number, it travels into a report, and nobody looks at it again;
 *  - a phase missing from the capture altogether is refused, naming it - the dump is truncated, and
 *    "the dump is short" must not look like "the boot skipped a step";
 *  - a moment that is not a number, a phase name nobody declared, an answer of another version, a
 *    capture holding two page loads, and a `summary` whose counts disagree with its own lines are all
 *    refused, each naming what is wrong.
 *
 * Plain Node loads this file (the types are stripped), which is what lets
 * `qa/T-02/page-phases-timeline.test.mjs` decide the numbers instead of a person reading a log by eye.
 */

/** Bumped when the shape of the answer changes, so a stored table can be read against its parser. */
export const PAGE_PHASES_VERSION: number = 1;

/** The marker the page writes one line per phase with (`95-page-phases.js`), and a reader filters on. */
export const PAGE_PHASE_MARKER: string = '[MEASURE-PHASE]';

/**
 * The marker the page writes one line per SEGMENT with (T-54 of job `boot-segments`).
 *
 * A segment is a named piece of one of the two halves the previous job measured, cut by the text
 * upstream writes under the splash (`#splash-status`). It is not a phase of the boot - the phase set
 * below stays closed at ten names - and it is not a request either, so it gets a marker of its own for
 * the same reason `[MEASURE-FETCH]` did.
 */
export const PAGE_SEGMENT_MARKER: string = '[MEASURE-SEGMENT]';

/**
 * The version of the segment LINE, not of the phase answer.
 *
 * `PAGE_PHASES_VERSION` stays 1: the shape of a phase did not change, and every capture already taken
 * carries `v=1` on its phase lines. The segment line carries this version instead, so the two can move
 * apart the day one of them changes.
 */
export const SEGMENT_ANSWER_VERSION: number = 1;

/**
 * The marker the page writes one line per MARK with (T-56 of job `resume-chunks`).
 *
 * A mark is a named moment on the page clock that nothing upstream announces: `app-chunks-fetched` is
 * read out of the browser's own Resource Timing buffer, i.e. out of a signal that has no splash status
 * string behind it. It is therefore neither a phase nor a segment - both of those sets are closed and
 * both are held to something upstream writes - and it gets a marker of its own for the reason
 * `[MEASURE-FETCH]` and `[MEASURE-SEGMENT]` did.
 */
export const PAGE_MARK_MARKER: string = '[MEASURE-MARK]';

/**
 * The version of the MARK line itself, not of the phase answer.
 *
 * `PAGE_PHASES_VERSION` stays 1 for the same reason the segment version has its own: a capture taken
 * before this job must keep parsing, and a line shape that may still change must not drag the phase
 * answer's version with it.
 */
export const MARK_ANSWER_VERSION: number = 1;

/**
 * The marks a capture may name, in the order the page writes them.
 *
 * Closed, and it holds one name: a name here is a moment the page can observe on its own clock and that
 * no closed set already carries. It serves the cold start only - `app-chunks-fetched` is the one mark
 * this job declares. A return from the background is measured on a channel of its own, the page's
 * `[MEASURE-RESUME]` line, which this parser does not read and does not carry here.
 *
 * It is the producer's list, not a copy of it: `qa/T-56/case-01-chunk-fetch-mark.test.mjs` compares
 * what a capture says against it, because a parser whose set has drifted would refuse every real
 * capture for a mark that was never meant to exist.
 */
export const MARK_NAMES: string[] = ['app-chunks-fetched'];

/** The host's `onPageEnd` line: the one join between the page clock and hilog's epoch. */
export const PAGE_END_MARKER: string = '[PROBE] page end';

/** The host's readiness gate, whose `waitedMs=` is HOST time and is never added to a page number. */
export const GATE_OPEN_MARKER: string = '[MEASURE-DIAG] gate open';

/** "This span has no value", and the only number in this file that is not a duration. */
export const NO_SPAN_MS: number = -1;

/**
 * The page's closed set of phases, in the order the producer writes them.
 *
 * It is the producer's list, not a copy of it: `qa/T-02/page-phases-timeline.test.mjs` compares the
 * two, because a parser whose set has drifted from the writer's refuses every real capture for a
 * phase that was never meant to exist. Note the order is the PRODUCER's, not time order -
 * `load-end` (315.1 ms on the real capture) precedes `first-paint` (796.0 ms) - which is why the
 * spans below follow a declared chain instead of this list.
 */
export const PAGE_PHASE_NAMES: string[] = [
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
 * The four phases this task measures spans between, in the order the page reaches them.
 *
 * It is the stretch the host can see only the ends of: `load-end` is its start (`[PROBE] page end`),
 * `first-tree-row` is the moment the readiness gate is about, and `splash-hidden` is upstream's own
 * "the screen is populated". `body-mobile` splits the first half: upstream puts the device class on
 * `<body>` only after its database is open, so it is the last moment before the tree is rendered.
 *
 * `script-start`, `dom-ready` and the two paint timings are observed and reported in `phases`, but
 * they are not in this chain: they happen around the load event rather than between the two ends the
 * job asks about, and cutting the chain with them would split the two halves a report quotes.
 */
export const PAGE_BOOT_CHAIN: string[] = ['load-end', 'body-mobile', 'first-tree-row', 'splash-hidden'];

/**
 * The nine segments of a standalone cold start, in the order they happen (`95-page-phases.js`).
 *
 * Each one is cut by the text upstream's `updateSplashStatus()` writes under the splash, and each is
 * one step of the two halves the previous job could only see the ends of: the worker starting up and
 * opening the database, then the client loading its entry, building the layout and filling the tree.
 * The two halves are bounded by phases - `db-open` closes the first, `first-tree-row` the second - so
 * a span may run from a segment to a phase; `segmentSpans` only walks segment to segment.
 *
 * It is the producer's list, not a copy of it: `qa/T-54/case-01-segments.test.mjs` compares the two.
 */
export const SEGMENT_NAMES: string[] = [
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

/**
 * How the page clock is placed on the wall clock, in words, because it holds for one pair of lines.
 *
 * A reader who applies it to a hilog line's own prefix gets the wrong answer: the eleven phase lines
 * are printed at one instant, so their prefixes are all the moment the host asked for the table, not
 * the moments the lines describe.
 */
export const JOIN_RULE: string = 'pageClockOriginEpochMs = epoch(`[PROBE] page end`) - `phase=load-end`; ' +
    'those two lines are the same event (the entry document finished loading), so a phase\'s system ' +
    'time is origin + ms. This is the only join between the two clocks, and it cannot tell how long ' +
    'the host\'s own `onPageEnd` callback took.';

/**
 * What `waitedMs` is, so that nobody adds the poll interval to the page's cost.
 *
 * The host opens its readiness gate by looking, not by being told, so it sees a tree that was already
 * there up to one poll interval late. `pollingGapMs` is that lateness with the host's own offset taken
 * off, and the offset is real: `HostRuntime.ets` logs `[PROBE] page end` and only then awaits
 * `refreshSyncOrigin()`, so `PageReport.measureAndPublish` reads `startedAt` a little after the page's
 * load event happened. Both terms are host-side, so the number is roughly one poll interval rather
 * than exactly it, and it stays a fact about the host's schedule, not about the page.
 */
export const HOST_WAIT_RULE: string = '`waitedMs` is HOST time: from the host\'s own `onPageEnd` to the ' +
    'poll that saw the tree. `pollingGapMs` is `waitedMs - pageTreeRowMs`: how much later the host\'s ' +
    'poll saw the tree than the page did, minus how long the host took to reach its own `startedAt` ' +
    'after logging `[PROBE] page end` (`refreshSyncOrigin()` runs in between). It carries both terms, ' +
    'so it is roughly one poll interval and not exactly one, and it is not page time: no page cost may ' +
    'be read into it.';

/** One phase the page recorded a moment for, on the page clock. */
export interface ObservedPhase {
    name: string;
    ms: number;
}

/** One phase the page reported it could not observe, with the reason the page gave. */
export interface AbsentPhase {
    name: string;
    reason: string;
}

/**
 * One segment of a cold start: a moment, or the reason this run has none.
 *
 * The shape is `ChainSpan`'s, and for the same reason: exactly one of the two fields is meaningful, so
 * "the run never reached this step" cannot be read as "this step took no time". `ms` is `NO_SPAN_MS`
 * when the page said the segment was not reached, and it is never 0 as a stand-in - a 0 travels into a
 * report as a plausible duration and nobody looks at it twice.
 */
export interface Segment {
    name: string;
    /** The page-clock moment the segment started, or `NO_SPAN_MS` when this run has none. */
    ms: number;
    /** `''` when `ms` is a measurement; otherwise the reason the page gave (`not-reached`). */
    absentReason: string;
}

/** The span between two adjacent members of `PAGE_BOOT_CHAIN`. */
export interface ChainSpan {
    from: string;
    to: string;
    /** The span in page-clock milliseconds, or NO_SPAN_MS when one of its ends has no moment. */
    ms: number;
    /** `''` when `ms` is a measurement; otherwise why this span has no value. Never a 0. */
    absentReason: string;
}

/**
 * The span between two adjacent members of `SEGMENT_NAMES`.
 *
 * A span whose two ends were both observed is their difference. A span that needs a segment this run
 * never reached has NO value and carries that segment's reason: the chain inside one start is a
 * sequence of moments, and a span across a step nobody saw would be a difference of a measurement and
 * an absence, printed as a duration.
 */
export interface SegmentSpan {
    from: string;
    to: string;
    /** The span in page-clock milliseconds, or NO_SPAN_MS when one of its ends has no moment. */
    ms: number;
    /** `''` when `ms` is a measurement; otherwise why this span has no value. Never a 0. */
    absentReason: string;
}

/**
 * One mark of a cold start: a moment, or the reason this run has none.
 *
 * The shape is `Segment`'s on purpose - exactly one of the two fields is meaningful - so "this run
 * observed no such moment" cannot be read as "this moment was at 0 ms". `app-chunks-fetched` is the
 * end of a fetch, and a 0 there would read as "the entry module arrived instantly", which is the one
 * answer that must never be invented.
 */
export interface Mark {
    name: string;
    /** The page-clock moment, or `NO_SPAN_MS` when this run observed none. */
    ms: number;
    /** `''` when `ms` is a measurement; otherwise the reason the page gave (`no-resource-entries`). */
    absentReason: string;
}

/**
 * The span between two adjacent members of `MARK_NAMES`.
 *
 * With one declared mark this table is empty - there is no adjacent pair - which is the honest answer
 * and not a missing one. The spans this job's report is about (`splash-application` to the mark, and
 * the mark to `splash-notes`) join a SEGMENT to a MARK, so they are computed by whoever reads the
 * timeline and are deliberately not answered here: a table mixing the two closed sets would be a third
 * set nobody declared.
 */
export interface MarkSpan {
    from: string;
    to: string;
    /** The span in page-clock milliseconds, or NO_SPAN_MS when one of its ends has no moment. */
    ms: number;
    /** `''` when `ms` is a measurement; otherwise why this span has no value. Never a 0. */
    absentReason: string;
}

/** What joins the page clock to hilog: the one event both sides printed. */
export interface HilogJoin {
    /** `[PROBE] page end`, epoch milliseconds from the hilog prefix. */
    pageEndEpochMs: number;
    /** The page clock's own moment for the same event: `phase=load-end`. */
    loadEndMs: number;
    /** Page clock zero in epoch milliseconds: `pageEndEpochMs - loadEndMs`. */
    pageClockOriginEpochMs: number;
    /** The rule, in words, so a reader cannot apply it to another phase by accident. */
    rule: string;
}

/** The host's own number, and the page's, side by side - never added together. */
export interface HostWait {
    /** `[MEASURE-DIAG] gate open waitedMs=`: HOST time, from the host's `onPageEnd`. */
    gateWaitedMs: number;
    /** The same stretch on the page clock: `first-tree-row - load-end`. */
    pageTreeRowMs: number;
    /** `gateWaitedMs - pageTreeRowMs`: the host's poll interval, NOT page time. NO_SPAN_MS when unknown. */
    pollingGapMs: number;
    /** What that difference is, in words. */
    rule: string;
}

/** One cold start's page-side timeline, as the dump describes it. */
export interface PageTimeline {
    parserVersion: number;
    /** The page string the lines carry, e.g. `http://127.0.0.1:19281/index.html`. */
    page: string;
    /** Every phase with a moment, in the producer's order. */
    phases: ObservedPhase[];
    /** Every phase the page reported absent, with the reason, in the producer's order. */
    absent: AbsentPhase[];
    /** One entry per declared segment, in the producer's order; empty when the capture has no segment. */
    segments: Segment[];
    /** One span per adjacent pair of `SEGMENT_NAMES`, in declared order; empty with no segments. */
    segmentSpans: SegmentSpan[];
    /** One entry per declared mark, in the producer's order; empty when the capture has no mark. */
    marks: Mark[];
    /** One span per adjacent pair of `MARK_NAMES`, in declared order; empty with fewer than two marks. */
    markSpans: MarkSpan[];
    /** One span per adjacent pair of `PAGE_BOOT_CHAIN`, in chain order. */
    spans: ChainSpan[];
    /** `first-tree-row - load-end`; NO_SPAN_MS when either end has no moment. */
    loadEndToTreeRowMs: number;
    /** `splash-hidden - load-end`; NO_SPAN_MS when either end has no moment. */
    loadEndToSplashHiddenMs: number;
    /** The largest span that has a value, or `null` when no span does. */
    largestSpan: ChainSpan | null;
    /** The page-clock join, or `null` when the capture carries no epoch `[PROBE] page end`. */
    join: HilogJoin | null;
    /** The host's wait, or `null` when the capture carries no gate line. */
    hostWait: HostWait | null;
}

/** One `[MEASURE-PHASE]` line, read into the two things it can carry. */
interface PhaseLine {
    name: string;
    /** The page-clock moment, or NO_SPAN_MS when the line says the phase is absent. */
    ms: number;
    /** `''` when the line carries a moment; otherwise the reason the page gave. */
    reason: string;
    /** The line as it came, for a refusal to quote. */
    text: string;
}

/** A moment on a `[MEASURE-PHASE]` line: digits, an optional fraction, nothing else. */
const MS_PATTERN: RegExp = /^-?\d+(\.\d+)?$/;

/** One `[MEASURE-SEGMENT]` line, read into the two things it can carry. */
interface SegmentLine {
    name: string;
    /** The page-clock moment, or NO_SPAN_MS when the line says the run never reached it. */
    ms: number;
    /** `''` when the line carries a moment; otherwise the reason the page gave. */
    reason: string;
    /** The line as it came, for a refusal to quote. */
    text: string;
}

/** One `[MEASURE-MARK]` line, read into the two things it can carry. */
interface MarkLine {
    name: string;
    /** The page-clock moment, or NO_SPAN_MS when the line says this run observed none. */
    ms: number;
    /** `''` when the line carries a moment; otherwise the reason the page gave. */
    reason: string;
    /** The line as it came, for a refusal to quote. */
    text: string;
}

/** Epoch milliseconds out of a `hilog -v epoch` prefix (`1795561937.706  34650 …`), or NO_SPAN_MS. */
const EPOCH_PATTERN: RegExp = /^(\d{9,12})\.(\d{1,9})\s/;

/**
 * A number of milliseconds with one decimal - the precision the page's own lines carry.
 *
 * Subtracting two such numbers in binary floating point leaves dust (`1000.5 - 315.1` is
 * `685.4000000000001`), and a report that quotes five decimals of dust invites the next reader to
 * believe the measurement is that precise. One decimal is what the page wrote; one decimal is what
 * this file answers.
 */
function roundMs(value: number): number {
    return Math.round(value * 10) / 10;
}

/** The value of one `key=value` field on a line, or `''` when the line has no such field. */
function fieldOf(line: string, key: string): string {
    const at: number = line.indexOf(' ' + key + '=');
    if (at < 0) {
        return '';
    }
    const start: number = at + key.length + 2;
    let end: number = start;
    while (end < line.length && line.charAt(end) !== ' ') {
        end++;
    }
    return line.substring(start, end);
}

/** One phase's moment, or NO_SPAN_MS when the page did not observe it. */
function momentOf(phases: ObservedPhase[], name: string): number {
    for (const phase of phases) {
        if (phase.name === name) {
            return phase.ms;
        }
    }
    return NO_SPAN_MS;
}

/** Why one phase has no moment: the reason the page gave, or a word for "the dump did not say". */
function reasonOf(absent: AbsentPhase[], name: string): string {
    for (const entry of absent) {
        if (entry.name === name) {
            return entry.reason;
        }
    }
    return 'not-observed';
}

/**
 * The spans between adjacent members of the chain.
 *
 * A span whose two ends were both observed is a subtraction. A span that needs a phase nobody
 * observed has NO value and carries the reason - it is not bridged over the missing phase, because a
 * bridged span is a duration of two unknowns added together and printed as one number.
 *
 * A span whose two ends ARE observed but come out negative is refused. `PAGE_BOOT_CHAIN` is the order
 * the page is expected to reach these four moments in (`body-mobile` is upstream's "the database is
 * open" applied to `<body>`, so it should not precede the load event that started the boot), but two of
 * the three adjacent pairs are an order INSIDE upstream that this file cannot verify: a negative span
 * may as well be a launch that really did arrive in another order as a mixed buffer or two clocks. It
 * is not printed and explained later - it is refused, with all three possibilities named at the throw.
 */
function spansOf(phases: ObservedPhase[], absent: AbsentPhase[]): ChainSpan[] {
    const out: ChainSpan[] = [];
    for (let index: number = 1; index < PAGE_BOOT_CHAIN.length; index++) {
        const from: string = PAGE_BOOT_CHAIN[index - 1];
        const to: string = PAGE_BOOT_CHAIN[index];
        const fromMs: number = momentOf(phases, from);
        const toMs: number = momentOf(phases, to);
        if (fromMs === NO_SPAN_MS || toMs === NO_SPAN_MS) {
            out.push({
                from: from,
                to: to,
                ms: NO_SPAN_MS,
                absentReason: reasonOf(absent, fromMs === NO_SPAN_MS ? from : to)
            });
            continue;
        }
        if (toMs < fromMs) {
            throw new Error('page phases: ' + to + ' (' + toMs + ' ms) is recorded before ' + from +
                ' (' + fromMs + ' ms), and the boot chain runs ' + PAGE_BOOT_CHAIN.join(' -> ') +
                '. A negative span is not a duration, so no span is answered from it. One of three ' +
                'things is wrong, and this parser cannot tell which: the capture holds two loads or ' +
                'two pages whose lines ended up in one buffer, the two lines were taken on two ' +
                'different clocks, or this launch really did not arrive in the order this file ' +
                'declares. Read the two raw lines before believing any of the three.');
        }
        out.push({ from: from, to: to, ms: roundMs(toMs - fromMs), absentReason: '' });
    }
    return out;
}

/** The digits that follow `prefix`, or NO_SPAN_MS when the line has no such prefix. */
function numberAfter(line: string, prefix: string): number {
    const at: number = line.indexOf(prefix);
    if (at < 0) {
        return NO_SPAN_MS;
    }
    let end: number = at + prefix.length;
    while (end < line.length && line.charAt(end) >= '0' && line.charAt(end) <= '9') {
        end++;
    }
    if (end === at + prefix.length) {
        return NO_SPAN_MS;
    }
    return Number(line.substring(at + prefix.length, end));
}

/** The largest span that has a value; `null` when none does. */
function largestOf(spans: ChainSpan[]): ChainSpan | null {
    let best: ChainSpan | null = null;
    for (const span of spans) {
        if (span.ms === NO_SPAN_MS) {
            continue;
        }
        if (best === null || span.ms > best.ms) {
            best = { from: span.from, to: span.to, ms: span.ms, absentReason: span.absentReason };
        }
    }
    return best;
}

/** A difference of two moments on the chain, or NO_SPAN_MS when either end has none. */
function differenceOf(phases: ObservedPhase[], from: string, to: string): number {
    const fromMs: number = momentOf(phases, from);
    const toMs: number = momentOf(phases, to);
    if (fromMs === NO_SPAN_MS || toMs === NO_SPAN_MS) {
        return NO_SPAN_MS;
    }
    return roundMs(toMs - fromMs);
}

/** One phase line, refused by name when it cannot be read. */
function readPhaseLine(name: string, line: string): PhaseLine {
    if (PAGE_PHASE_NAMES.indexOf(name) < 0) {
        throw new Error('page phases: "' + name + '" is not one of the closed set (' +
            PAGE_PHASE_NAMES.join(', ') + '). The set is closed so that a reader can count the lines ' +
            'and know the table is whole; a name this parser does not know is a name nobody declared: ' +
            line);
    }
    if (fieldOf(line, 'state') === 'absent') {
        const reason: string = fieldOf(line, 'reason');
        if (reason === '') {
            throw new Error('page phases: the ' + name + ' line says state=absent without a reason, so ' +
                'nothing can be said about why this run did not see it: ' + line);
        }
        return { name: name, ms: NO_SPAN_MS, reason: reason, text: line };
    }
    const msText: string = fieldOf(line, 'ms');
    if (msText === '') {
        throw new Error('page phases: the ' + name + ' line carries neither a moment nor state=absent, ' +
            'so this phase is neither measured nor explained: ' + line);
    }
    if (!MS_PATTERN.test(msText)) {
        throw new Error('page phases: the ' + name + ' moment "' + msText + '" is not a number of ' +
            'milliseconds. A timestamp that does not parse stops the parse here rather than becoming ' +
            '0 or NaN further down, where both look like a measurement: ' + line);
    }
    const ms: number = roundMs(Number(msText));
    if (!Number.isFinite(ms) || ms < 0) {
        throw new Error('page phases: the ' + name + ' moment "' + msText + '" is not a page-clock ' +
            'millisecond - `performance.now()` counts up from the navigation start and never below ' +
            'zero: ' + line);
    }
    return { name: name, ms: ms, reason: '', text: line };
}

/** One segment line, refused by name when it cannot be read. */
function readSegmentLine(name: string, line: string): SegmentLine {
    if (SEGMENT_NAMES.indexOf(name) < 0) {
        throw new Error('page phases: "' + name + '" is not one of the declared segments (' +
            SEGMENT_NAMES.join(', ') + '). A name this parser does not know is a name nobody declared, ' +
            'and adopting it would put a step into the table that no reader can count: ' + line);
    }
    const msText: string = fieldOf(line, 'ms');
    if (fieldOf(line, 'state') === 'absent') {
        if (msText !== '') {
            throw new Error('page phases: the ' + name + ' line says state=absent and carries ms=' + msText +
                ' as well, so nothing can tell whether this run reached the step or not. It is refused ' +
                'rather than resolved, because either way the other half of the line is a lie: ' + line);
        }
        const reason: string = fieldOf(line, 'reason');
        if (reason === '') {
            throw new Error('page phases: the ' + name + ' line says state=absent without a reason, so ' +
                'nothing can be said about why this run never reached it: ' + line);
        }
        return { name: name, ms: NO_SPAN_MS, reason: reason, text: line };
    }
    if (msText === '') {
        throw new Error('page phases: the ' + name + ' segment line carries neither a moment nor ' +
            'state=absent, so this segment is neither measured nor explained: ' + line);
    }
    if (!MS_PATTERN.test(msText)) {
        throw new Error('page phases: the ' + name + ' segment moment "' + msText + '" is not a number of ' +
            'milliseconds. A timestamp that does not parse stops the parse here rather than becoming ' +
            '0 or NaN further down, where both look like a measurement: ' + line);
    }
    const ms: number = roundMs(Number(msText));
    if (!Number.isFinite(ms) || ms < 0) {
        throw new Error('page phases: the ' + name + ' segment moment "' + msText + '" is not a ' +
            'page-clock millisecond - `performance.now()` counts up from the navigation start and never ' +
            'below zero: ' + line);
    }
    return { name: name, ms: ms, reason: '', text: line };
}

/**
 * One mark line, refused by name when it cannot be read.
 *
 * The four refusals are the same ones the segment reader makes, and they are the four ways a mark line
 * can say two things at once or none: a name nobody declared, `state=absent` together with a moment, a
 * moment that is not a number, and a moment below the page clock's zero. Each one names the mark, so a
 * reader holding a capture knows which line to open - a table that silently dropped the line would
 * answer a shorter boot.
 */
function readMarkLine(name: string, line: string): MarkLine {
    if (MARK_NAMES.indexOf(name) < 0) {
        throw new Error('page phases: "' + name + '" is not one of the declared marks (' +
            MARK_NAMES.join(', ') + '). A name this parser does not know is a name nobody declared, and ' +
            'adopting it would put a moment into the timeline that no reader can count: ' + line);
    }
    const msText: string = fieldOf(line, 'ms');
    if (fieldOf(line, 'state') === 'absent') {
        if (msText !== '') {
            throw new Error('page phases: the ' + name + ' mark says state=absent and carries ms=' + msText +
                ' as well, so nothing can tell whether this run observed the moment or not. It is ' +
                'refused rather than resolved, because either way the other half of the line is a lie: ' +
                line);
        }
        const reason: string = fieldOf(line, 'reason');
        if (reason === '') {
            throw new Error('page phases: the ' + name + ' mark says state=absent without a reason, so ' +
                'nothing can be said about why this run has no moment for it: ' + line);
        }
        return { name: name, ms: NO_SPAN_MS, reason: reason, text: line };
    }
    if (msText === '') {
        throw new Error('page phases: the ' + name + ' mark line carries neither a moment nor ' +
            'state=absent, so this mark is neither measured nor explained: ' + line);
    }
    if (!MS_PATTERN.test(msText)) {
        throw new Error('page phases: the ' + name + ' mark moment "' + msText + '" is not a number of ' +
            'milliseconds. A timestamp that does not parse stops the parse here rather than becoming ' +
            '0 or NaN further down, where both look like a measurement: ' + line);
    }
    const ms: number = roundMs(Number(msText));
    if (!Number.isFinite(ms) || ms < 0) {
        throw new Error('page phases: the ' + name + ' mark moment "' + msText + '" is not a page-clock ' +
            'millisecond - `performance.now()` counts up from the navigation start and never below ' +
            'zero: ' + line);
    }
    return { name: name, ms: ms, reason: '', text: line };
}

/** The entry for one segment name, or `null` when this capture has no line for it. */
function segmentEntryOf(segments: Segment[], name: string): Segment | null {
    for (const entry of segments) {
        if (entry.name === name) {
            return entry;
        }
    }
    return null;
}

/**
 * The spans between adjacent members of `SEGMENT_NAMES`.
 *
 * The same rule the boot chain follows, one level down: a span whose two ends were both observed is a
 * subtraction, and a span that needs a segment this run never reached has NO value and carries that
 * segment's reason. A negative span is refused rather than printed - the segments are written by one
 * monotonic sequence inside one start, so a negative one means this capture is not one start (two
 * loads in one buffer, or two clocks), and this parser cannot tell which from the lines alone.
 *
 * No span is offered across an unreached segment: bridging it would answer a duration made of one
 * measurement and one absence, which reads exactly like a measured step.
 */
function segmentSpansOf(segments: Segment[]): SegmentSpan[] {
    const out: SegmentSpan[] = [];
    if (segments.length === 0) {
        return out;
    }
    for (let index: number = 1; index < SEGMENT_NAMES.length; index++) {
        const from: string = SEGMENT_NAMES[index - 1];
        const to: string = SEGMENT_NAMES[index];
        const fromEntry: Segment | null = segmentEntryOf(segments, from);
        const toEntry: Segment | null = segmentEntryOf(segments, to);
        const fromMs: number = fromEntry === null ? NO_SPAN_MS : fromEntry.ms;
        const toMs: number = toEntry === null ? NO_SPAN_MS : toEntry.ms;
        if (fromMs === NO_SPAN_MS || toMs === NO_SPAN_MS) {
            const missing: Segment | null = fromMs === NO_SPAN_MS ? fromEntry : toEntry;
            out.push({
                from: from,
                to: to,
                ms: NO_SPAN_MS,
                absentReason: missing === null ? 'not-observed' : missing.absentReason
            });
            continue;
        }
        if (toMs < fromMs) {
            throw new Error('page phases: segment ' + to + ' (' + toMs + ' ms) is recorded before ' + from +
                ' (' + fromMs + ' ms), and the segments run ' + SEGMENT_NAMES.join(' -> ') + '. A negative ' +
                'span is not a duration, so no span is answered from it. Either the capture holds two ' +
                'loads, or the two lines were taken on two clocks, or this launch really did not arrive ' +
                'in the order this file declares. Read the two raw lines before believing any of them.');
        }
        out.push({ from: from, to: to, ms: roundMs(toMs - fromMs), absentReason: '' });
    }
    return out;
}

/**
 * The segment table of one capture: one entry per declared segment, in the producer's order.
 *
 * A capture with no segment line at all answers an empty list - it was taken before this job, and
 * nine absent lines would claim a run was watched for segments when it never was. A capture that has
 * SOME segment lines owes all nine: the page writes one line per declared segment whatever it reached,
 * so a short set is a dump that lost lines, and answering what is left would make "the dump is short"
 * and "the boot skipped a step" look the same.
 */
function segmentsOf(readSegments: SegmentLine[]): Segment[] {
    const out: Segment[] = [];
    if (readSegments.length === 0) {
        return out;
    }
    const seen: string[] = [];
    for (const entry of readSegments) {
        if (seen.indexOf(entry.name) >= 0) {
            throw new Error('page phases: segment ' + entry.name + ' appears twice in this capture, so the ' +
                'buffer holds two page loads and therefore two tables. Picking one of them would give a ' +
                'timeline nobody ran; clear the buffer (`hilog -r`), launch once, and capture again. The ' +
                'second line was: ' + entry.text);
        }
        seen.push(entry.name);
    }
    const missing: string[] = [];
    for (const name of SEGMENT_NAMES) {
        if (seen.indexOf(name) < 0) {
            missing.push(name);
        }
    }
    if (missing.length > 0) {
        throw new Error('page phases: missing segment ' + missing.join(', ') + ' - the capture holds ' +
            seen.length + ' of the ' + SEGMENT_NAMES.length + ' segment lines, and the page writes one ' +
            'line for every declared segment whether it reached it or not. This dump lost a line rather ' +
            'than describing a shorter boot, so what is left is not answered as a table.');
    }
    for (const name of SEGMENT_NAMES) {
        for (const entry of readSegments) {
            if (entry.name !== name) {
                continue;
            }
            out.push(entry.ms === NO_SPAN_MS
                ? { name: name, ms: NO_SPAN_MS, absentReason: entry.reason }
                : { name: name, ms: entry.ms, absentReason: '' });
            break;
        }
    }
    return out;
}

/** The entry for one mark name, or `null` when this capture has no line for it. */
function markEntryOf(marks: Mark[], name: string): Mark | null {
    for (const entry of marks) {
        if (entry.name === name) {
            return entry;
        }
    }
    return null;
}

/**
 * The mark table of one capture: one entry per declared mark, in the producer's order.
 *
 * A capture with no mark line at all answers an EMPTY list - it was taken before this job, and a mark
 * rendered as absent would claim the run was watched for one when it never was. A capture that has
 * SOME mark lines owes every declared mark, for the reason the segment table owes all nine: the page
 * writes one line per declared mark whatever it observed, so a short set is a dump that lost a line,
 * and answering what is left would make "the dump is short" and "the moment was not observed" look
 * the same.
 */
function marksOf(readMarks: MarkLine[]): Mark[] {
    const out: Mark[] = [];
    if (readMarks.length === 0) {
        return out;
    }
    const seen: string[] = [];
    for (const entry of readMarks) {
        if (seen.indexOf(entry.name) >= 0) {
            throw new Error('page phases: mark ' + entry.name + ' appears twice in this capture, so the ' +
                'buffer holds two page loads and therefore two timelines. Picking one of them would ' +
                'give a timeline nobody ran; clear the buffer (`hilog -r`), launch once, and capture ' +
                'again. The second line was: ' + entry.text);
        }
        seen.push(entry.name);
    }
    const missing: string[] = [];
    for (const name of MARK_NAMES) {
        if (seen.indexOf(name) < 0) {
            missing.push(name);
        }
    }
    if (missing.length > 0) {
        throw new Error('page phases: missing mark ' + missing.join(', ') + ' - the capture holds ' +
            seen.length + ' of the ' + MARK_NAMES.length + ' mark lines, and the page writes one line ' +
            'for every declared mark whether it observed it or not. This dump lost a line rather than ' +
            'describing a shorter boot, so what is left is not answered as a table.');
    }
    for (const name of MARK_NAMES) {
        for (const entry of readMarks) {
            if (entry.name !== name) {
                continue;
            }
            out.push(entry.ms === NO_SPAN_MS
                ? { name: name, ms: NO_SPAN_MS, absentReason: entry.reason }
                : { name: name, ms: entry.ms, absentReason: '' });
            break;
        }
    }
    return out;
}

/**
 * The spans between adjacent members of `MARK_NAMES`.
 *
 * The same rule the segment chain follows, one level up: a span whose two ends were both observed is a
 * subtraction, one that needs a mark this run observed no moment for has NO value and carries that
 * mark's reason, and a negative span is refused rather than printed. With one declared mark - the
 * state this job left behind - there is no adjacent pair and the table is empty, which is what "one
 * mark cannot be a span" looks like.
 */
function markSpansOf(marks: Mark[]): MarkSpan[] {
    const out: MarkSpan[] = [];
    if (marks.length === 0) {
        return out;
    }
    for (let index: number = 1; index < MARK_NAMES.length; index++) {
        const from: string = MARK_NAMES[index - 1];
        const to: string = MARK_NAMES[index];
        const fromEntry: Mark | null = markEntryOf(marks, from);
        const toEntry: Mark | null = markEntryOf(marks, to);
        const fromMs: number = fromEntry === null ? NO_SPAN_MS : fromEntry.ms;
        const toMs: number = toEntry === null ? NO_SPAN_MS : toEntry.ms;
        if (fromMs === NO_SPAN_MS || toMs === NO_SPAN_MS) {
            const missing: Mark | null = fromMs === NO_SPAN_MS ? fromEntry : toEntry;
            out.push({
                from: from,
                to: to,
                ms: NO_SPAN_MS,
                absentReason: missing === null ? 'not-observed' : missing.absentReason
            });
            continue;
        }
        if (toMs < fromMs) {
            throw new Error('page phases: mark ' + to + ' (' + toMs + ' ms) is recorded before ' + from +
                ' (' + fromMs + ' ms), and the marks run ' + MARK_NAMES.join(' -> ') + '. A negative span ' +
                'is not a duration, so no span is answered from it. Either the capture holds two loads, ' +
                'or the two lines were taken on two clocks, or this launch really did not arrive in the ' +
                'order this file declares. Read the two raw lines before believing any of them.');
        }
        out.push({ from: from, to: to, ms: roundMs(toMs - fromMs), absentReason: '' });
    }
    return out;
}

/** The `summary phases=<observed>/<set> absent=<n>` counts, refused when the line is malformed. */
function summaryCounts(line: string): number[] {
    const counts: string = fieldOf(line, 'phases');
    const absent: string = fieldOf(line, 'absent');
    const slash: number = counts.indexOf('/');
    if (slash < 0 || !MS_PATTERN.test(counts.substring(0, slash)) ||
        !MS_PATTERN.test(counts.substring(slash + 1)) || !MS_PATTERN.test(absent)) {
        throw new Error('page phases: the summary line does not carry countable phases=<n>/<n> ' +
            'absent=<n>: ' + line);
    }
    return [Number(counts.substring(0, slash)), Number(absent)];
}

/** Epoch milliseconds out of a `hilog -v epoch` prefix, or NO_SPAN_MS for any other prefix. */
function epochOfLine(line: string): number {
    const match: RegExpExecArray | null = EPOCH_PATTERN.exec(line);
    if (match === null) {
        return NO_SPAN_MS;
    }
    // Only the first three fractional digits: `-v epoch -v usec` prints six, and this file answers
    // in milliseconds like every other number the boot measurement publishes.
    const fraction: string = (match[2] + '00').substring(0, 3);
    return Number(match[1]) * 1000 + Number(fraction);
}

/**
 * One cold start's page-side timeline, from the lines of a `hdc shell hilog` dump.
 *
 * `lines` is the dump as it came off the device, one hilog line per entry; a line without the phase
 * marker is skipped, so a whole buffer - or a trimmed fixture - can be passed unchanged.
 */
export function parsePageTimeline(lines: string[]): PageTimeline {
    if (lines === undefined || lines === null || lines.length === 0) {
        throw new Error('page phases: no lines were given; pass the output of `hdc shell hilog -x -v epoch`');
    }

    const read: PhaseLine[] = [];
    const readSegments: SegmentLine[] = [];
    const readMarks: MarkLine[] = [];
    let page: string = '';
    let pageEndEpochMs: number = NO_SPAN_MS;
    let gateWaitedMs: number = NO_SPAN_MS;
    let summaryObserved: number = NO_SPAN_MS;
    let summaryAbsent: number = NO_SPAN_MS;

    for (const raw of lines) {
        if (typeof raw !== 'string') {
            continue;
        }
        const line: string = raw.trim();
        if (line === '') {
            continue;
        }
        // The two host-side numbers. They are read here so that one pass over a 23 000-line buffer is
        // enough, and they are kept apart from every `ms=` below: one of them is on another clock.
        if (line.indexOf(GATE_OPEN_MARKER) >= 0) {
            const waited: number = numberAfter(line, ' waitedMs=');
            if (waited !== NO_SPAN_MS) {
                gateWaitedMs = waited;
            }
            continue;
        }
        if (line.indexOf(PAGE_END_MARKER) >= 0) {
            const epoch: number = epochOfLine(line);
            if (epoch !== NO_SPAN_MS) {
                pageEndEpochMs = epoch;
            }
            continue;
        }
        if (line.indexOf(PAGE_SEGMENT_MARKER) >= 0) {
            const segmentVersion: string = fieldOf(line, 'v');
            if (segmentVersion !== String(SEGMENT_ANSWER_VERSION)) {
                throw new Error('page phases: this segment line carries v=' +
                    (segmentVersion === '' ? '(none)' : segmentVersion) + ' and this parser reads v=' +
                    SEGMENT_ANSWER_VERSION + ' for segments, so what it says cannot be read against the ' +
                    'shape this file answers: ' + line);
            }
            const segmentName: string = fieldOf(line, 'name');
            if (segmentName === '') {
                throw new Error('page phases: a ' + PAGE_SEGMENT_MARKER + ' line carries no name=, so ' +
                    'nothing can say which segment it is about: ' + line);
            }
            readSegments.push(readSegmentLine(segmentName, line));
            continue;
        }
        if (line.indexOf(PAGE_MARK_MARKER) >= 0) {
            const markVersion: string = fieldOf(line, 'v');
            if (markVersion !== String(MARK_ANSWER_VERSION)) {
                throw new Error('page phases: this mark line carries v=' +
                    (markVersion === '' ? '(none)' : markVersion) + ' and this parser reads v=' +
                    MARK_ANSWER_VERSION + ' for marks, so what it says cannot be read against the shape ' +
                    'this file answers: ' + line);
            }
            const markName: string = fieldOf(line, 'name');
            if (markName === '') {
                throw new Error('page phases: a ' + PAGE_MARK_MARKER + ' line carries no name=, so ' +
                    'nothing can say which mark it is about: ' + line);
            }
            readMarks.push(readMarkLine(markName, line));
            continue;
        }
        if (line.indexOf(PAGE_PHASE_MARKER) < 0) {
            continue;
        }
        const version: string = fieldOf(line, 'v');
        if (version !== String(PAGE_PHASES_VERSION)) {
            throw new Error('page phases: this line carries v=' + (version === '' ? '(none)' : version) +
                ' and this parser reads v=' + PAGE_PHASES_VERSION + ', so what it says cannot be read ' +
                'against the shape this file answers: ' + line);
        }
        const name: string = fieldOf(line, 'phase');
        if (name === '') {
            const counts: number[] = summaryCounts(line);
            summaryObserved = counts[0];
            summaryAbsent = counts[1];
            continue;
        }
        read.push(readPhaseLine(name, line));
    }

    if (read.length === 0) {
        throw new Error('page phases: no line carries ' + PAGE_PHASE_MARKER + ', so this capture is not ' +
            'a page-boot capture (or it was taken before the page recorded anything). This parser ' +
            'refuses rather than answering a table of zeros: "no phase lines" and "a boot that spent ' +
            'no time" would then look the same.');
    }

    const phases: ObservedPhase[] = [];
    const absent: AbsentPhase[] = [];
    const seen: string[] = [];
    for (const entry of read) {
        if (seen.indexOf(entry.name) >= 0) {
            throw new Error('page phases: ' + entry.name + ' appears twice in this capture, so the buffer ' +
                'holds two page loads and therefore two tables. Picking one of them would give a ' +
                'timeline nobody ran; clear the buffer (`hilog -r`), launch once, and capture again. ' +
                'The second line was: ' + entry.text);
        }
        seen.push(entry.name);
        if (page === '') {
            page = fieldOf(entry.text, 'page');
        }
        if (entry.ms === NO_SPAN_MS) {
            absent.push({ name: entry.name, reason: entry.reason });
            continue;
        }
        phases.push({ name: entry.name, ms: entry.ms });
    }

    const missing: string[] = [];
    for (const name of PAGE_PHASE_NAMES) {
        if (seen.indexOf(name) < 0) {
            missing.push(name);
        }
    }
    if (missing.length > 0) {
        throw new Error('page phases: missing phase ' + missing.join(', ') + ' - the capture holds ' +
            seen.length + ' of the ' + PAGE_PHASE_NAMES.length + ' phase lines and the set is closed, ' +
            'so this dump lost a line rather than describing a shorter boot. Refusing rather than ' +
            'answering what is left: "the dump is short" and "the boot skipped a step" must not look ' +
            'the same in a report.');
    }

    if (summaryObserved !== NO_SPAN_MS || summaryAbsent !== NO_SPAN_MS) {
        if (summaryObserved !== phases.length || summaryAbsent !== absent.length) {
            throw new Error('page phases: the summary says ' + summaryObserved + ' phases observed and ' +
                summaryAbsent + ' absent, but the lines add up to ' + phases.length + ' observed and ' +
                absent.length + ' absent. The summary is the page\'s own statement about its line set; ' +
                'when the two disagree, one of them is not from this run, and neither can be believed ' +
                'over the other by guessing.');
        }
    }

    const spans: ChainSpan[] = spansOf(phases, absent);
    const segments: Segment[] = segmentsOf(readSegments);
    const marks: Mark[] = marksOf(readMarks);

    // The join, and only the join: `[PROBE] page end` and `phase=load-end` are the same event, so the
    // page clock's zero is that epoch minus that millisecond. No other pair of lines may be joined.
    const loadEndMs: number = momentOf(phases, 'load-end');
    const join: HilogJoin | null = pageEndEpochMs === NO_SPAN_MS || loadEndMs === NO_SPAN_MS ? null : {
        pageEndEpochMs: pageEndEpochMs,
        loadEndMs: loadEndMs,
        pageClockOriginEpochMs: roundMs(pageEndEpochMs - loadEndMs),
        rule: JOIN_RULE
    };

    // The host's wait, next to the page's own number for the same stretch. Neither is derived from the
    // other: `waitedMs` is the host's stopwatch, `pageTreeRowMs` is the page's.
    const pageTreeRowMs: number = differenceOf(phases, 'load-end', 'first-tree-row');
    const hostWait: HostWait | null = gateWaitedMs === NO_SPAN_MS ? null : {
        gateWaitedMs: gateWaitedMs,
        pageTreeRowMs: pageTreeRowMs,
        pollingGapMs: pageTreeRowMs === NO_SPAN_MS ? NO_SPAN_MS : roundMs(gateWaitedMs - pageTreeRowMs),
        rule: HOST_WAIT_RULE
    };

    return {
        parserVersion: PAGE_PHASES_VERSION,
        page: page,
        phases: phases,
        absent: absent,
        segments: segments,
        segmentSpans: segmentSpansOf(segments),
        marks: marks,
        markSpans: markSpansOf(marks),
        spans: spans,
        loadEndToTreeRowMs: pageTreeRowMs,
        loadEndToSplashHiddenMs: differenceOf(phases, 'load-end', 'splash-hidden'),
        largestSpan: largestOf(spans),
        join: join,
        hostWait: hostWait
    };
}

/**
 * A page-clock moment placed on the wall clock.
 *
 * This is the ONLY place in this file where a page number becomes a system time, and it works only
 * because `[PROBE] page end` and `phase=load-end` are the same event (code map `G-02`). It cannot
 * prove how long the host's own `onPageEnd` callback took, and it must not be applied to a hilog
 * line's prefix: the eleven phase lines are printed at one instant, so their prefixes are all the
 * moment the host asked for the table, not the moments they describe.
 */
export function epochOfPhaseMs(join: HilogJoin, ms: number): number {
    return roundMs(join.pageClockOriginEpochMs + ms);
}
