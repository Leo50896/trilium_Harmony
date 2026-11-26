// QA milestone case - job `page-boot`, milestone M1, covering both rows of
// `docs/tasks/tasks.md` **v2**: T-01 (the page-side phase recorder) and T-02 (the pure parser),
// plus the correction CRD 0001 records for T-01 DoD item 7.
//
// Traceability - the DoD item each block proves, written in the case itself so it cannot go stale
// the first time somebody renames a test:
//
//   QA-1a  T-01 DoD 1 + DoD 3   the recorder starts no timer, interval, poll or sleep, and the one
//                               frame chain it may start is bounded - read off its source and
//                               counted on a fake page.
//   QA-1b  T-01 DoD 1 + DoD 3   every observer it opens closes itself the moment it has its
//                               moment, and its answer is one line per phase, one line per declared
//                               mark, plus a summary.
//   QA-1c  T-01 DoD 3           plain Node imports it and no global appears; with no page there
//                               is no table rather than a made-up one.
//   QA-2   T-01 DoD 3           the readiness gate still opens on exactly
//                               `safeAreaReady && body-mobile && overlayRows > 0`, with a 20 000 ms
//                               budget, and `gateFactsOf`/`pageReady` ask `gateOpened` rather than
//                               restating it.
//   QA-3a  T-02 DoD 1           a phase the page reported absent is named with its reason, and no
//                               chain span invents a number for it.
//   QA-3b  T-02 DoD 1 + DoD 2   a capture with one phase line torn out is refused, by name.
//   QA-3c  T-02 DoD 1 + DoD 2   a garbage moment is refused, not turned into 0 or NaN.
//   QA-3p  T-02 DoD 1           the parser is a pure function of its lines: no clock, no file, no
//                               environment, no `@ohos`, and the same lines give the same answer.
//   QA-4a  T-01 DoD 2 + T-02 DoD 1  the page total and the host's polling gap are two separately
//                               named numbers, and neither is derived from the other.
//   QA-4b  T-01 DoD 2           the only join between the clocks is `[PROBE] page end` <->
//                               `phase=load-end`, and with no such line there is no join at all.
//   QA-5   T-02 DoD 2 + DoD 3   the reconciliation recomputes from the recorded capture:
//                               host wait = page stretch + host polling gap.
//   QA-6   T-02 DoD 1 + T-01 DoD 1  the parser's closed set and the overlay's are the same ten
//                               names, and the recorder's own output parses.
//
// Written from the DoD sections only. The engineers' cases (`qa/T-01/page-phases-page-side.test.mjs`,
// `qa/T-02/page-phases-timeline.test.mjs`) were not read before this file was written and are not
// imported here, so where this case and theirs agree, they agree through the document.
//
// Where the numbers come from, and why not from the parser itself:
//   - the closed sets, the gate rule and the 20 000 ms budget are the words of the task rows and of
//     `host-events.md` v6, written down here as expectations;
//   - the phase moments of the synthetic captures below are this case's own, deliberately not the
//     fixture's: a case that feeds the parser the numbers it is checking cannot tell a wrong parser
//     from a right one;
//   - the reconciliation block (QA-5) is the one place that reads the recorded capture
//     `qa/T-02/page-boot.fixture.txt` - read, never written - because T-02 DoD 3 asks for the real
//     run's arithmetic, and a synthetic capture would prove only arithmetic in general.
//
// Run it directly:  node qa/page-boot/case-qa-milestone.test.mjs
// `qa/run-all.ps1` finds it by the `*.test.mjs` pattern and needs no edit.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { dirname, resolve } from 'node:path';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, '..', '..');

const OVERLAY_FILE = resolve(ROOT, 'compatibility/overlay/standalone/95-page-phases.js');
const PARSER_FILE = resolve(ROOT, 'entry/src/main/ets/core/page-phases.ts');
const GATE_FILE = resolve(ROOT, 'entry/src/main/ets/core/page-report.ts');
const FIXTURE_FILE = resolve(ROOT, 'qa/T-02/page-boot.fixture.txt');

// The three product modules under test. A `.ts` file loads here because Node strips its types and
// every one of these files is `@ohos`-free - which is itself part of what T-02 DoD 1 and T-01 DoD 3
// claim, so importing them is the first piece of evidence.
const parser = await import(pathToFileURL(PARSER_FILE).href);
const overlay = await import(pathToFileURL(OVERLAY_FILE).href);
const gate = await import(pathToFileURL(GATE_FILE).href);

/** One decimal, the precision a page-clock line carries. Keeps float dust out of an equality. */
function round1(value) {
    return Math.round(value * 10) / 10;
}

/** The source of a file with its comments removed, so a word inside a comment cannot pass for code. */
function codeOnly(source) {
    const protectedUrls = source.replace(/:\/\//g, ':\u0000');
    return protectedUrls
        .replace(/\/\*[\s\S]*?\*\//g, '')
        .replace(/\/\/[^\n]*/g, '')
        .replace(/\u0000/g, '://');
}

/**
 * The body of the innermost FUNCTION that encloses `index`, or `null` when no function body does.
 *
 * The innermost braces are not enough here: a call written inside a `for (...) { ... }` sits in the
 * loop's block, and the `for (` itself is in the function around it. So the candidates are the bodies
 * of real functions - `function` declarations/expressions and block-bodied arrows - and the answer is
 * the one whose `{` opens last before the call and whose `}` closes after it. A call made from inside
 * a callback finds the callback first, which is the body a loop would have to be in.
 *
 * A source scan, not a parser: brace counting on comment-free source, and an odd brace inside a string
 * would move a boundary. The caller's failure message prints the body it found, so a wrong boundary is
 * visible rather than silent.
 */
function enclosingFunctionBody(code, index) {
    let innermost = null;
    for (const body of functionBodiesOf(code)) {
        if (body.open < index && index < body.end && (innermost === null || body.open > innermost.open)) {
            innermost = body;
        }
    }
    return innermost === null ? null : code.slice(innermost.open, innermost.end + 1);
}

/** The offset of the `}` that closes the `{` at `open`, or `-1` when the file is not balanced. */
function closingBraceOf(code, open) {
    let depth = 0;
    for (let at = open; at < code.length; at += 1) {
        if (code[at] === '{') {
            depth += 1;
        } else if (code[at] === '}') {
            depth -= 1;
            if (depth === 0) {
                return at;
            }
        }
    }
    return -1;
}

/** Every function body in `code`, as the offsets of its opening and closing brace. */
function functionBodiesOf(code) {
    const bodies = [];
    const opens = [];
    for (const match of code.matchAll(/\bfunction\b/g)) {
        // The body's brace is the first one AFTER the parameter list, so a `{}` in a default argument
        // (`function f(options = {}) {`) is not mistaken for the body.
        const open = braceAfterParameters(code, match.index);
        if (open >= 0) {
            opens.push(open);
        }
    }
    for (const match of code.matchAll(/=>\s*\{/g)) {
        opens.push(match.index + match[0].lastIndexOf('{'));
    }
    for (const open of opens) {
        const end = closingBraceOf(code, open);
        if (end > 0) {
            bodies.push({ open, end });
        }
    }
    return bodies;
}

/** The offset of the `{` that opens the body of the function whose `function` keyword is at `start`. */
function braceAfterParameters(code, start) {
    const openParen = code.indexOf('(', start);
    if (openParen < 0) {
        return -1;
    }
    let depth = 0;
    for (let at = openParen; at < code.length; at += 1) {
        if (code[at] === '(') {
            depth += 1;
        } else if (code[at] === ')') {
            depth -= 1;
            if (depth === 0) {
                return code.indexOf('{', at);
            }
        }
    }
    return -1;
}

/** The error a call refuses with, or `null` when it answered instead of refusing. */
function refusalOf(fn) {
    try {
        fn();
    } catch (error) {
        return error;
    }
    return null;
}

// -------------------------------------------------------------------------------------------------
// A fake page: enough of `window`/`document` for the recorder to wire itself, plus counters on the
// four ways a page can wait. `MutationObserver` is a stub that records every observer, so "did this
// file disconnect it" is an observation instead of a hope.
// -------------------------------------------------------------------------------------------------

function fakePage() {
    const state = {
        clock: 250.5,
        bodyClasses: new Set(),
        splashClasses: new Set(),
        timerCalls: 0,
        listeners: new Map()
    };
    state.observers = [];

    class StubObserver {
        constructor(callback) {
            this.callback = callback;
            this.target = null;
            this.options = null;
            this.connected = false;
            this.disconnects = 0;
            state.observers.push(this);
        }

        observe(target, options) {
            this.target = target;
            this.options = options;
            this.connected = true;
        }

        disconnect() {
            this.connected = false;
            this.disconnects += 1;
        }

        takeRecords() {
            return [];
        }
    }

    const body = { classList: { contains: (name) => state.bodyClasses.has(name) } };
    const splash = { classList: { contains: (name) => state.splashClasses.has(name) } };

    const document = {
        readyState: 'loading',
        body,
        documentElement: { nodeName: 'HTML' },
        addEventListener(type, listener) {
            const list = state.listeners.get(type) ?? [];
            list.push(listener);
            state.listeners.set(type, list);
        },
        getElementById: (id) => (id === overlay.SPLASH_ID ? splash : null)
    };

    const window = {
        // The four ways this file is forbidden to wait. They exist so a call would be counted.
        setTimeout() {
            state.timerCalls += 1;
            return 0;
        },
        setInterval() {
            state.timerCalls += 1;
            return 0;
        },
        requestAnimationFrame() {
            state.timerCalls += 1;
            return 0;
        },
        setImmediate() {
            state.timerCalls += 1;
            return 0;
        },
        MutationObserver: StubObserver,
        performance: {
            now: () => state.clock,
            getEntriesByType: (type) => {
                if (type === 'paint') {
                    return [
                        { name: 'first-paint', startTime: 302.5 },
                        { name: 'first-contentful-paint', startTime: 512.5 }
                    ];
                }
                if (type === 'navigation') {
                    return [{ loadEventEnd: 190.1 }];
                }
                return [];
            }
        },
        document
    };

    return { state, window, document, body, splash };
}

// -------------------------------------------------------------------------------------------------
// Synthetic captures. One line per phase, the shape `95-page-phases.js` renders and `hilog -v epoch`
// prints, so the parser sees what a device would give it. The moments are this case's own.
// -------------------------------------------------------------------------------------------------

const MARKER = '[MEASURE-PHASE]';
const LOG_PREFIX = '1795561939.328 34650 34650 I A03D00/com.leo50896.triliumnotes/JSAPP: ';
const PAGE = 'http://127.0.0.1:19281/index.html';

/** Eight observed moments of one invented cold start, on the page clock. The last two are only used
 *  when a test asks for a capture in which every name has a moment (QA-6); a real run reports them
 *  absent, which is why they are not in the run above. */
const MOMENTS = {
    'script-start': 100.4,
    'dom-ready': 118.2,
    'first-paint': 402.6,
    'first-contentful-paint': 705.5,
    'load-end': 190.1,
    'body-mobile': 800.7,
    'first-tree-row': 1500.3,
    'splash-hidden': 1533.9,
    'db-open': 640.2,
    'upstream-mounted': 660.5
};

/** The two absences the real run reports, because the page has no honest signal for them today. */
const REAL_ABSENCES = { 'db-open': 'not-observable', 'upstream-mounted': 'not-observable' };

function phaseLine(name, ms) {
    return LOG_PREFIX + MARKER + ' v=1 page=' + PAGE + ' phase=' + name + ' ms=' + ms.toFixed(1);
}

function absentLine(name, reason) {
    return LOG_PREFIX + MARKER + ' v=1 page=' + PAGE + ' phase=' + name +
        ' state=absent reason=' + reason;
}

function summaryLine(observed, absent) {
    return LOG_PREFIX + MARKER + ' v=1 page=' + PAGE + ' summary phases=' + observed + '/' +
        parser.PAGE_PHASE_NAMES.length + ' absent=' + absent + ' sampled=1900.0';
}

function pageEndLine(epoch) {
    return (epoch ?? '1795561937.706') + ' 34650 34650 I A03D00/com.leo50896.triliumnotes/JSAPP: ' +
        '[PROBE] page end ' + PAGE + '?mobile';
}

function gateLine(waitedMs) {
    return '1795561939.273 34650 34650 I A03D00/com.leo50896.triliumnotes/JSAPP: [MEASURE-DIAG] ' +
        'gate open waitedMs=' + (waitedMs ?? 1561) + ' overlayRows=9';
}

/**
 * One synthetic capture.
 *
 * `omit` drops a phase line altogether (the dump is short), `absent` replaces the two real absences,
 * `moments` overrides one moment, and `pageEndEpoch`/`waitedMs` move the two host-side lines.
 */
function capture(options = {}) {
    const omit = options.omit ?? [];
    const moments = { ...MOMENTS, ...(options.moments ?? {}) };
    const absent = { ...(options.absent ?? REAL_ABSENCES) };

    const lines = [];
    let observed = 0;
    let absentCount = 0;
    for (const name of parser.PAGE_PHASE_NAMES) {
        if (omit.includes(name)) {
            continue;
        }
        if (Object.hasOwn(absent, name)) {
            absentCount += 1;
            lines.push(absentLine(name, absent[name]));
            continue;
        }
        observed += 1;
        lines.push(phaseLine(name, moments[name]));
    }
    if (options.noSummary !== true) {
        const counts = options.summary ?? [observed, absentCount];
        lines.push(summaryLine(counts[0], counts[1]));
    }
    lines.push(pageEndLine(options.pageEndEpoch));
    lines.push(gateLine(options.waitedMs));
    return lines;
}

// -------------------------------------------------------------------------------------------------
// QA-1 - the recorder changes nothing: no waiting, every observer closed, nothing installed by an
// import. T-01 DoD 1 (a named moment with a millisecond for each phase) and DoD 3 (behaviour intact).
// -------------------------------------------------------------------------------------------------

test('QA-1a: the recorder starts no timer, interval, poll or sleep, and at most one bounded frame chain (T-01 DoD 3)', () => {
    const code = codeOnly(readFileSync(OVERLAY_FILE, 'utf8'));

    // Guard the guard: if the comment stripper ever ate the file, the scan below would pass having
    // read nothing. These two identifiers are in the file's real code, not in its comments.
    assert.ok(code.includes('MutationObserver'),
        'the recorder source no longer mentions MutationObserver - either the file was rewritten or ' +
        'the comment stripper in this case is wrong, and neither makes the scan below meaningful');
    assert.ok(code.includes('disconnect'),
        'the recorder source no longer disconnects anything - the scan below would prove nothing');

    // `requestAnimationFrame` is deliberately NOT one of these (T-57, job `resume-chunks`, CRD 0001
    // item 4): coming back from the background needs one bounded frame chain, and the browser's only
    // "next frame" is a frame callback. It is held to its own rule below instead - the ten primitives
    // that stay here are the ones a boot must never wait on, and they stay at zero everywhere.
    const banned = [
        'setTimeout', 'setInterval', 'setImmediate', 'requestIdleCallback',
        'queueMicrotask', 'Atomics', 'sleep', 'poll', 'polling', 'await'
    ];
    for (const word of banned) {
        assert.ok(!new RegExp('\\b' + word + '\\b').test(code),
            'the page recorder must not wait, and "' + word + '" is how a page waits: a boot that ' +
            'is measured after a sleep, a poll or a deferred callback is a different boot. ' +
            'Found in ' + OVERLAY_FILE);
    }

    // The one allowed wait, and the two things that keep it from becoming a loop (T-57 DoD 2): the
    // literal `requestAnimationFrame(` may be spelled at most twice - one availability check and one
    // call site are all a bounded chain needs - and no call may sit in a function body that loops.
    // A chain re-armed from inside a `for`/`while` draws forever, and a resume measured that way is a
    // page that was changed to be measurable.
    //
    // Read what this half does and does not prove: today the frame callback is reached by reading the
    // property into `frameRequester` and calling it through that variable, so the literal count is a
    // guard against a SECOND call site, not the proof that the chain stops. The bound itself is proven
    // on behaviour by `qa/T-57/case-01-resume-marks.test.mjs` (a fake frame queue pumped past
    // `RESUME_MAX_FRAMES` asks for exactly two frames).
    const frameCalls = [];
    for (let at = code.indexOf('requestAnimationFrame('); at >= 0;
        at = code.indexOf('requestAnimationFrame(', at + 1)) {
        frameCalls.push(at);
    }
    assert.ok(frameCalls.length <= 2,
        '`requestAnimationFrame(` appears ' + frameCalls.length + ' time(s) in the page recorder. One ' +
        'availability check and one call site are all a bounded frame chain needs; every further ' +
        'mention is a second place a frame can be asked for, and a chain nobody bounds. Found in ' +
        OVERLAY_FILE);
    for (const at of frameCalls) {
        const body = enclosingFunctionBody(code, at);
        assert.ok(body !== null,
            'the `requestAnimationFrame(` call at offset ' + at + ' sits outside every brace-delimited ' +
            'function body, so the chain it starts has no bound this case can read');
        assert.ok(!/\bfor\s*\(|\bwhile\s*\(/.test(body),
            'a `requestAnimationFrame(` call sits in a function body that loops: a chain re-armed ' +
            'from a loop draws forever, and a resume measured that way is a page changed to be ' +
            'measurable. Body begins: ' + JSON.stringify(body.slice(0, 160)));
    }

    // Behaviour, not only reading: a page whose four waiting functions count their calls.
    const page = fakePage();
    const installed = overlay.install({ window: page.window, now: () => page.state.clock });
    assert.equal(installed.mounted, true,
        'the recorder did not mount on a page that has a window, a document and a MutationObserver');
    page.state.bodyClasses.add(overlay.MOBILE_BODY_CLASS);
    page.state.splashClasses.add(overlay.SPLASH_HIDDEN_CLASS);
    installed.report(PAGE);
    assert.equal(page.state.timerCalls, 0,
        'installing the recorder and asking it for its table scheduled ' + page.state.timerCalls +
        ' timer(s): the task measures the boot, it does not change it');
});

test('QA-1b: every observer closes itself once it has its moment, and the answer is one line per phase, one per declared mark, and a summary (T-01 DoD 1, DoD 3)', () => {
    const page = fakePage();
    const installed = overlay.install({ window: page.window, now: () => page.state.clock });
    assert.equal(page.state.observers.length, 3,
        'the recorder is expected to watch three things - the body class, the document for the first ' +
        'tree row, and the splash - and it opened ' + page.state.observers.length + ' observer(s)');

    const byTarget = new Map(page.state.observers.map((observer) => [observer.target, observer]));
    const bodyObserver = byTarget.get(page.body);
    const treeObserver = byTarget.get(page.document.documentElement);
    const splashObserver = byTarget.get(page.splash);
    assert.ok(bodyObserver, 'nothing observes <body> for the device class');
    assert.ok(treeObserver, 'nothing observes the document for the first tree row');
    assert.ok(splashObserver, 'nothing observes the splash for upstream\'s hideSplash()');
    for (const observer of page.state.observers) {
        assert.equal(observer.connected, true, 'an observer was created and never started');
        assert.ok(observer.options, 'an observer was started with no options - it would see nothing');
    }

    // The moments arrive; the splash and the body come in the order the page really reaches them.
    page.state.clock = 260.5;
    for (const listener of page.state.listeners.get('DOMContentLoaded') ?? []) {
        listener();
    }
    page.state.bodyClasses.add(overlay.MOBILE_BODY_CLASS);
    bodyObserver.callback([{ type: 'attributes' }]);
    treeObserver.callback([{
        addedNodes: [{ matches: (selector) => selector === overlay.TREE_ROW_SELECTOR }]
    }]);
    page.state.splashClasses.add(overlay.SPLASH_HIDDEN_CLASS);
    splashObserver.callback([{ type: 'attributes' }]);

    assert.equal(bodyObserver.disconnects, 1,
        'the <body> observer did not close itself after recording the device class: a live observer ' +
        'goes on taxing every later DOM change of a boot that is already over');
    assert.equal(bodyObserver.connected, false, 'the <body> observer is still connected');
    assert.equal(treeObserver.disconnects, 1,
        'the document observer did not close itself after the first tree row');
    assert.equal(treeObserver.connected, false, 'the document observer is still connected');
    assert.equal(splashObserver.disconnects, 1,
        'the splash observer did not close itself after splash-hidden');
    assert.equal(splashObserver.connected, false, 'the splash observer is still connected');

    // A late mutation must not reopen anything and must not overwrite the first write.
    bodyObserver.callback([{ type: 'attributes' }]);
    assert.equal(page.state.observers.length, 3,
        'a late mutation created another observer after the boot was already measured');

    const answer = page.window[overlay.PAGE_PHASES_GLOBAL];
    assert.ok(answer && typeof answer.report === 'function',
        'the recorder did not publish its one page global ' + overlay.PAGE_PHASES_GLOBAL);
    const rendered = JSON.parse(answer.report(PAGE));
    assert.equal(rendered.v, overlay.PHASE_ANSWER_VERSION, 'the answer carries another version');
    assert.equal(rendered.page, PAGE, 'the answer does not echo the page string the host asked about');
    // The answer's line count, and why it is no longer "ten phases + summary" (T-56, job
    // `resume-chunks`, CRD 0001 item 2): the mark channel puts one line per declared mark between the
    // phase lines and the summary, so 12 = 10 phases + 1 declared mark + 1 summary today.
    //
    // `overlay.MARK_NAMES` is the producer's own closed set, read rather than hard-coded so that a
    // second declared mark is counted instead of turning this case red for the wrong reason. If the
    // module ever stops exporting it, the one declared mark the answer still owes a line for is
    // `app-chunks-fetched` (T-56's mark), so that is the fallback and this case keeps meaning the
    // same thing.
    const declaredMarks = Array.isArray(overlay.MARK_NAMES) && overlay.MARK_NAMES.length > 0
        ? overlay.MARK_NAMES
        : ['app-chunks-fetched'];
    assert.equal(rendered.lines.length, overlay.PHASE_NAMES.length + declaredMarks.length + 1,
        'the answer must be one line per phase, one line per declared mark, plus one summary line: ' +
        'it has ' + JSON.stringify(rendered.lines.length) + ' lines');

    // Every phase name appears exactly once, and a phase that has a moment carries a millisecond.
    for (const name of overlay.PHASE_NAMES) {
        const matches = rendered.lines.filter((line) => line.includes(' phase=' + name + ' '));
        assert.equal(matches.length, 1,
            'phase "' + name + '" appears ' + matches.length + ' time(s) in the answer; a reader ' +
            'counts these lines to know the table is whole');
    }

    // Every declared mark name appears exactly once too - the mark lines are part of the count the
    // line above makes, so a reader counting phases alone would believe a short table was whole.
    for (const name of declaredMarks) {
        const matches = rendered.lines.filter((line) => line.includes(' name=' + name + ' '));
        assert.equal(matches.length, 1,
            'mark "' + name + '" appears ' + matches.length + ' time(s) in the answer; a mark the ' +
            'page declares owes exactly one line, measured or absent with its reason');
    }
    const loadEnd = rendered.lines.find((line) => line.includes(' phase=load-end '));
    assert.match(loadEnd, / ms=190\.1$/, 'the page\'s own load event is not in the answer');

    // T-01 DoD 2: a moment is the page's own `performance.now()`, not a host timestamp. The two
    // moments the recorder took itself must be the numbers the fake page clock handed over.
    assert.match(rendered.lines.find((line) => line.includes(' phase=script-start ')), / ms=250\.5$/,
        'script-start is not the moment `performance.now()` returned when this file began running, ' +
        'so the timeline is not on the page clock');
    assert.match(rendered.lines.find((line) => line.includes(' phase=dom-ready ')), / ms=260\.5$/,
        'dom-ready is not the moment `performance.now()` returned when the browser fired it');
    for (const name of ['db-open', 'upstream-mounted']) {
        const line = rendered.lines.find((entry) => entry.includes(' phase=' + name + ' '));
        assert.match(line, / state=absent reason=[a-z0-9-]+$/,
            '"' + name + '" has no honest signal in this page, so it must be reported absent with a ' +
            'reason rather than filled with a signal that merely looks related: ' + line);
    }

    installed.destroy();
    for (const observer of page.state.observers) {
        assert.equal(observer.connected, false, 'destroy() left an observer connected');
    }
    assert.equal(Object.hasOwn(page.window, overlay.PAGE_PHASES_GLOBAL), false,
        'destroy() left the page global behind');
});

test('QA-1c: plain Node imports the recorder and the import creates no global (T-01 DoD 3)', async () => {
    const before = new Set(Object.getOwnPropertyNames(globalThis));
    // A fresh instance - the module is already loaded once above, and a second copy is what proves
    // the import itself (not the function call) is what leaves no trace.
    const fresh = await import(pathToFileURL(OVERLAY_FILE).href + '?qa-milestone-fresh=1');
    const added = Object.getOwnPropertyNames(globalThis).filter((name) => !before.has(name));
    assert.deepEqual(added, [],
        'importing the recorder created ' + JSON.stringify(added) + ' on the global object; the ' +
        'file is loaded by a Node case that has no page, so it must do nothing at all');
    assert.equal(Object.hasOwn(globalThis, overlay.PAGE_PHASES_GLOBAL), false,
        'the page recorder installed itself on Node\'s global object');
    assert.equal(typeof globalThis.window, 'undefined',
        'this Node process grew a global `window`, so the case is no longer running in the ' +
        'environment it claims to be running in');

    const idle = fresh.install();
    assert.equal(idle.mounted, false,
        'with no window the recorder claims to be mounted - there is no page for it to be on');
    assert.equal(idle.report(PAGE), '',
        'with no page the recorder answered a table; the host must be given nothing rather than a ' +
        'made-up one');
    idle.destroy(); // Must not throw: the host calls it on an uninstalled recorder.
});

// -------------------------------------------------------------------------------------------------
// QA-2 - the gate. T-01 DoD 3: `gateFactsOf`'s decision and `GATE_BUDGET_MS` are untouched.
// Called directly, because the file they live in has no `@ohos` import and plain Node can load it.
// -------------------------------------------------------------------------------------------------

test('QA-2: the readiness gate still opens on exactly its three conditions, with the 20 s budget (T-01 DoD 3)', () => {
    assert.equal(gate.GATE_BUDGET_MS, 20000,
        'GATE_BUDGET_MS is the readiness gate\'s budget, fixed at 20 seconds by host-events.md v6: ' +
        'a set taken after a longer wait is a set from a boot that produced no tree');

    // The rule, from the contract's own words: safeAreaReady && body.mobile && overlayRows > 0.
    for (const safeAreaReady of [true, false]) {
        for (const bodyMobile of [true, false]) {
            for (const overlayRows of [0, 1, 7]) {
                assert.equal(
                    gate.gateOpened({ safeAreaReady, bodyMobile, overlayRows }),
                    safeAreaReady && bodyMobile && overlayRows > 0,
                    'gateOpened(' + JSON.stringify({ safeAreaReady, bodyMobile, overlayRows }) +
                    ') changed its decision; the gate is what makes "measured too early" become ' +
                    '"measured again", and the four self checks and gate.ok are read off it');
            }
        }
    }

    const safeAreaVars = [...gate.SAFE_AREA_VAR_NAMES];
    assert.equal(safeAreaVars.length, 4,
        'the safe-area table is four CSS variables; it moved, so the gate\'s first condition moved');
    for (let index = 0; index < safeAreaVars.length; index++) {
        safeAreaVars[index] = '16px';
    }
    const reading = { run: 1, overlayRows: 9, bodyMobile: true, safeAreaVars };

    const facts = gate.gateFactsOf(reading, 1423.4);
    assert.deepEqual(Object.keys(facts), ['ok', 'safeAreaReady', 'bodyMobile', 'overlayRows', 'waitedMs'],
        'the gate object\'s five keys, in the contract\'s order, are what a stored page-report.json is ' +
        'read against: ' + JSON.stringify(Object.keys(facts)));
    assert.equal(facts.ok, true, 'a reading that meets all three conditions is not a closed gate');
    assert.equal(facts.waitedMs, 1423, 'waitedMs is milliseconds, rounded');
    assert.equal(facts.ok,
        gate.gateOpened({ safeAreaReady: facts.safeAreaReady, bodyMobile: facts.bodyMobile, overlayRows: facts.overlayRows }),
        'gateFactsOf\'s ok is a second opinion instead of the gate\'s own answer');

    // pageReady is the same question asked about a pass, so it can never disagree with the gate.
    for (const overlayRows of [0, 1]) {
        for (const bodyMobile of [true, false]) {
            for (const vars of [safeAreaVars, []]) {
                const one = { ...reading, overlayRows, bodyMobile, safeAreaVars: vars };
                assert.equal(gate.pageReady(one), gate.gateFactsOf(one, 1).ok,
                    'pageReady and gateFactsOf disagree for ' +
                    JSON.stringify({ overlayRows, bodyMobile, safeAreaVars: vars.length }) +
                    ': the defect the shared gate replaced was two answers to one question');
            }
        }
    }
});

// -------------------------------------------------------------------------------------------------
// QA-3 - absent is never 0. T-02 DoD 1: a pure function over `string[]` answering names and
// milliseconds, which refuses by name instead of answering 0 for a phase it did not see.
// -------------------------------------------------------------------------------------------------

test('QA-3a: an absent phase is named with its reason, and no chain span invents a number for it (T-02 DoD 1)', () => {
    const captureLines = capture({
        absent: { 'db-open': 'not-observable', 'upstream-mounted': 'not-observable', 'body-mobile': 'not-observable' }
    });
    const timeline = parser.parsePageTimeline(captureLines);

    assert.deepEqual(timeline.phases.map((phase) => phase.name),
        ['script-start', 'dom-ready', 'first-paint', 'first-contentful-paint', 'load-end', 'first-tree-row', 'splash-hidden'],
        'the phases with a moment are not the ones the capture measured');
    assert.deepEqual(timeline.absent.map((entry) => entry.name).sort(),
        ['body-mobile', 'db-open', 'upstream-mounted'],
        'the parser did not report all three absences by name');
    for (const entry of timeline.absent) {
        assert.equal(entry.reason, 'not-observable',
            'the absence of "' + entry.name + '" lost the reason the page gave');
        assert.equal(Object.hasOwn(entry, 'ms'), false,
            'an absent phase carries a millisecond: "the page could not see it" and "it took this ' +
            'long" must not look the same in the answer');
    }
    for (const phase of timeline.phases) {
        assert.equal(typeof phase.ms, 'number', 'phase "' + phase.name + '" has no number');
        assert.ok(Number.isFinite(phase.ms), 'phase "' + phase.name + '" carries ' + phase.ms);
    }

    const spans = new Map(timeline.spans.map((span) => [span.from + '->' + span.to, span]));
    assert.equal(spans.size, parser.PAGE_BOOT_CHAIN.length - 1,
        'the chain must answer one span per adjacent pair: ' + JSON.stringify([...spans.keys()]));

    const intoBody = spans.get('load-end->body-mobile');
    assert.equal(intoBody.ms, parser.NO_SPAN_MS,
        'the span into an absent phase was given a number (' + intoBody.ms + '); it is the ' +
        'subtraction of a measurement and an absence, and it is not a duration');
    assert.equal(intoBody.absentReason, 'not-observable',
        'the span into the absent phase does not say which phase was missing');

    const outOfBody = spans.get('body-mobile->first-tree-row');
    assert.equal(outOfBody.ms, parser.NO_SPAN_MS,
        'the span out of an absent phase was bridged into a number (' + outOfBody.ms + ')');
    assert.equal(outOfBody.absentReason, 'not-observable',
        'the span out of the absent phase does not say which phase was missing');

    // The span between two observed moments is still a measurement: absence must not spread.
    const observedSpan = spans.get('first-tree-row->splash-hidden');
    assert.equal(observedSpan.ms, round1(1533.9 - 1500.3),
        'the span between two observed moments is not their difference');
    assert.equal(observedSpan.absentReason, '',
        'a measured span carries a reason it has no value, which a reader will believe');

    for (const span of timeline.spans) {
        assert.notEqual(span.ms, 0,
            'span "' + span.from + '->' + span.to + '" came out as 0 ms: 0 is a plausible number, it ' +
            'travels into a report, and nobody looks at it again');
        assert.ok(!Number.isNaN(span.ms), 'span "' + span.from + '->' + span.to + '" is NaN');
    }
    assert.ok(timeline.loadEndToTreeRowMs === parser.NO_SPAN_MS || timeline.loadEndToTreeRowMs > 0,
        'load-end -> first-tree-row came out as ' + timeline.loadEndToTreeRowMs +
        ': that stretch is either a measurement of two observed moments or no value at all');
});

test('QA-3b: a capture with one phase line torn out is refused, and the refusal names the phase (T-02 DoD 1, DoD 2)', () => {
    // Control first: the same capture, whole, is accepted - so the refusal below is about the line
    // that was torn out and not about a capture this case got wrong.
    const whole = capture();
    assert.equal(parser.parsePageTimeline(whole).phases.length, 8,
        'the control capture was not accepted, so the refusal below proves nothing');

    const torn = capture({ omit: ['first-paint'] });
    const error = refusalOf(() => parser.parsePageTimeline(torn));
    assert.ok(error, 'a capture that lost the first-paint line was answered instead of refused: ' +
        '"the dump is short" and "the boot skipped a step" would then look the same in a report');
    assert.match(error.message, /missing phase first-paint(?![\w-])/,
        'the refusal does not name first-paint as the phase that was lost: ' + error.message);
    assert.doesNotMatch(error.message, /missing phase[^\n]*dom-ready/,
        'the refusal names phases that are present: ' + error.message);
});

test('QA-3c: a garbage moment is refused, not turned into 0 or NaN (T-02 DoD 1, DoD 2)', () => {
    const broken = [
        { label: 'a word', line: LOG_PREFIX + MARKER + ' v=1 page=' + PAGE + ' phase=first-paint ms=12x3' },
        { label: 'an empty value', line: LOG_PREFIX + MARKER + ' v=1 page=' + PAGE + ' phase=first-paint ms=' },
        { label: 'a negative moment', line: LOG_PREFIX + MARKER + ' v=1 page=' + PAGE + ' phase=first-paint ms=-9.5' },
        { label: 'a NaN', line: LOG_PREFIX + MARKER + ' v=1 page=' + PAGE + ' phase=first-paint ms=NaN' }
    ];
    for (const entry of broken) {
        const captureLines = capture().map((line) => (line.includes(' phase=first-paint ')
            ? entry.line
            : line));
        const error = refusalOf(() => parser.parsePageTimeline(captureLines));
        assert.ok(error, 'a first-paint line carrying ' + entry.label + ' was accepted: a timestamp ' +
            'that does not parse must stop the parse here rather than become 0 or NaN further down, ' +
            'where both look like a measurement');
        assert.match(error.message, /first-paint/,
            'the refusal for ' + entry.label + ' does not name the phase it was reading: ' + error.message);
        assert.doesNotMatch(error.message, /^page phases: no line carries/,
            'the refusal for ' + entry.label + ' is "no phase lines" - the line was skipped instead ' +
            'of refused');
    }
});

test('QA-3p: the parser is a pure function of its lines - no clock, no file, no environment (T-02 DoD 1)', () => {
    const code = codeOnly(readFileSync(PARSER_FILE, 'utf8'));
    assert.ok(code.includes('parsePageTimeline'),
        'the parser source no longer defines parsePageTimeline - the scan below proves nothing');
    for (const banned of ['@ohos', 'Date', 'Date.now', 'process', 'require', 'fetch(', 'Math.random',
        'setTimeout', 'setInterval']) {
        assert.ok(!code.includes(banned),
            'the parser must be a pure function of the lines it is given, and "' + banned + '" makes ' +
            'its answer depend on something else. Found in ' + PARSER_FILE);
    }

    const captureLines = capture();
    const snapshot = captureLines.join('\n');
    const first = parser.parsePageTimeline(captureLines);
    const second = parser.parsePageTimeline(captureLines);
    assert.deepEqual(second, first, 'two parses of the same lines gave two answers');
    assert.equal(captureLines.join('\n'), snapshot,
        'the parser changed the lines it was given; a case that keeps the buffer to compare later ' +
        'would then be comparing the wrong thing');
});

// -------------------------------------------------------------------------------------------------
// QA-4 - the two clocks. T-01 DoD 2: every page moment is `performance.now()`, the host's numbers
// are not mixed into it, and the only join is `[PROBE] page end` <-> `phase=load-end`.
// -------------------------------------------------------------------------------------------------

test('QA-4a: the page total and the host\'s polling gap are two separately named numbers (T-01 DoD 2)', () => {
    const timeline = parser.parsePageTimeline(capture({ waitedMs: 1561 }));
    assert.ok(timeline.hostWait, 'the capture carries a gate line and the answer carries no host wait');

    assert.equal(timeline.hostWait.gateWaitedMs, 1561,
        'the host\'s own stopwatch reading was not carried through');
    assert.equal(timeline.hostWait.pageTreeRowMs, timeline.loadEndToTreeRowMs,
        'the host object\'s page number is not the page\'s own load-end -> first-tree-row stretch');
    assert.equal(timeline.hostWait.pageTreeRowMs, round1(1500.3 - 190.1),
        'the page stretch in the host object is not the page\'s subtraction: it was computed on the ' +
        'host\'s clock');
    assert.equal(timeline.hostWait.pollingGapMs, round1(1561 - round1(1500.3 - 190.1)),
        'the polling gap is not (host wait - page stretch), so it is not the part the host\'s poll ' +
        'interval added');
    assert.equal(timeline.loadEndToSplashHiddenMs, round1(1533.9 - 190.1),
        'the page-side total is not the page\'s own subtraction');

    // Neither clock becomes the other: the host number is not among the page numbers, and the two
    // are separate fields rather than one field with a note.
    assert.notEqual(timeline.hostWait.gateWaitedMs, timeline.hostWait.pageTreeRowMs,
        'the host wait equals the page stretch in this capture, so this case cannot tell the two ' +
        'apart - the synthetic capture needs different numbers');
    assert.equal(Object.hasOwn(timeline.hostWait, 'pageTreeRowMs'), true,
        'the host object no longer names the page\'s own number separately');
    assert.match(timeline.hostWait.rule, /HOST time/,
        'nothing on the answer says which of these two numbers is the host\'s');

    // And a capture with no gate line answers no host wait at all, rather than 0.
    const withoutGate = capture().filter((line) => !line.includes('[MEASURE-DIAG] gate open'));
    assert.equal(parser.parsePageTimeline(withoutGate).hostWait, null,
        'with no gate line the parser answered a host wait - there is no such number in that capture');
});

test('QA-4b: the only join is [PROBE] page end <-> phase=load-end (T-01 DoD 2)', () => {
    const timeline = parser.parsePageTimeline(capture({ pageEndEpoch: '1795561937.706' }));
    assert.ok(timeline.join, 'the capture carries an epoch page-end line and the answer carries no join');
    assert.equal(timeline.join.pageEndEpochMs, 1795561937706,
        'the host-side epoch of [PROBE] page end was not read off the hilog prefix');
    assert.equal(timeline.join.loadEndMs,
        timeline.phases.find((phase) => phase.name === 'load-end').ms,
        'the join is anchored on some moment other than the page\'s own load-end phase');

    // The rule, applied to its own anchor, must give the host's line back exactly: that is what
    // "these two lines are one event" means, and it is the only place a page number becomes a
    // system time.
    assert.equal(parser.epochOfPhaseMs(timeline.join, timeline.join.loadEndMs),
        timeline.join.pageEndEpochMs,
        'the documented join applied to load-end does not return [PROBE] page end\'s own epoch');
    assert.equal(timeline.join.pageClockOriginEpochMs,
        round1(timeline.join.pageEndEpochMs - timeline.join.loadEndMs),
        'the page clock origin is not (page-end epoch - load-end)');
    assert.equal(parser.epochOfPhaseMs(timeline.join, 1500.3), 1795561939016.2,
        'placing first-tree-row on the wall clock does not follow the one rule');
    assert.match(timeline.join.rule, /\[PROBE\] page end/,
        'the answer does not say which line the join is anchored on');

    // A capture whose page-end line was lost has no join. It must not be guessed from another line.
    const withoutPageEnd = capture().filter((line) => !line.includes('[PROBE] page end'));
    assert.equal(parser.parsePageTimeline(withoutPageEnd).join, null,
        'without [PROBE] page end the parser still produced a join: the two clocks were then tied ' +
        'together by a line that is not the same event as phase=load-end');
});

// -------------------------------------------------------------------------------------------------
// QA-5 - the reconciliation, on the recorded capture. T-02 DoD 2 (the real fixture gives the spans
// and their total) and DoD 3 (the four phases must be able to explain the host's 1554 ms).
// -------------------------------------------------------------------------------------------------

test('QA-5: host wait = page stretch + host polling gap, recomputed from the recorded capture (T-02 DoD 2, DoD 3)', () => {
    const raw = readFileSync(FIXTURE_FILE, 'utf8').split(/\r?\n/);
    const phaseLines = raw.filter((line) => line.includes(MARKER));
    assert.equal(phaseLines.length, 11,
        'the recorded fixture no longer holds eleven [MEASURE-PHASE] lines (ten phases and a ' +
        'summary), so it is not the capture this case reconciles: ' + phaseLines.length);

    const timeline = parser.parsePageTimeline(raw);
    assert.ok(timeline.hostWait, 'the recorded capture carries no gate line');

    // The three numbers, each from its own clock, as the capture records them.
    assert.equal(timeline.hostWait.gateWaitedMs, 1561,
        'the host\'s own gate wait in the recorded capture changed');
    assert.equal(timeline.loadEndToTreeRowMs, 1432.4,
        'the page\'s own load-end -> first-tree-row stretch in the recorded capture is ' +
        timeline.loadEndToTreeRowMs + ', not 1432.4 (1747.5 - 315.1)');
    assert.equal(timeline.hostWait.pollingGapMs, 128.6,
        'the polling gap in the recorded capture is ' + timeline.hostWait.pollingGapMs +
        ', not 1561 - 1432.4');

    // The reconciliation itself, recomputed here rather than read off a report:
    //   1561 (host) = 1432.4 (page) + 128.6 (the host's poll interval)
    assert.equal(round1(timeline.loadEndToTreeRowMs + timeline.hostWait.pollingGapMs),
        timeline.hostWait.gateWaitedMs,
        'host wait is not page stretch + polling gap, so one of the two numbers is on the wrong clock');
    assert.equal(round1(timeline.hostWait.gateWaitedMs - timeline.hostWait.pollingGapMs),
        timeline.loadEndToTreeRowMs,
        'the page stretch cannot be recovered from the host wait by removing the polling gap');

    // The four chain spans of the recorded capture, and the two sums a report quotes.
    const spans = new Map(timeline.spans.map((span) => [span.from + '->' + span.to, span.ms]));
    assert.equal(spans.get('load-end->body-mobile'), 685.4,
        'load-end -> body-mobile in the recorded capture is ' + spans.get('load-end->body-mobile'));
    assert.equal(spans.get('body-mobile->first-tree-row'), 747,
        'body-mobile -> first-tree-row in the recorded capture is ' + spans.get('body-mobile->first-tree-row'));
    assert.equal(spans.get('first-tree-row->splash-hidden'), 32.4,
        'first-tree-row -> splash-hidden in the recorded capture is ' + spans.get('first-tree-row->splash-hidden'));
    assert.equal(timeline.loadEndToSplashHiddenMs, 1464.8,
        'the page-side total of the recorded capture is ' + timeline.loadEndToSplashHiddenMs +
        ', not 685.4 + 747.0 + 32.4');
    assert.equal(round1(spans.get('load-end->body-mobile') + spans.get('body-mobile->first-tree-row') +
        spans.get('first-tree-row->splash-hidden')), timeline.loadEndToSplashHiddenMs,
        'the four phases do not add up to the stretch they cover');
    assert.equal(round1(spans.get('load-end->body-mobile') + spans.get('body-mobile->first-tree-row')),
        timeline.loadEndToTreeRowMs,
        'the first two spans do not add up to load-end -> first-tree-row, which is the page half of ' +
        'the host\'s gate wait');

    // Which span is the largest, since T-02 DoD 4 asks the report to name it.
    assert.ok(timeline.largestSpan, 'no span has a value, so nothing is the largest');
    assert.equal(timeline.largestSpan.from + '->' + timeline.largestSpan.to, 'body-mobile->first-tree-row',
        'the largest span of the recorded capture is ' + timeline.largestSpan.from + '->' +
        timeline.largestSpan.to);
    assert.equal(timeline.largestSpan.ms, 747);

    // The join, on the real numbers: page clock zero is the page-end epoch minus load-end.
    assert.ok(timeline.join, 'the recorded capture carries no epoch page-end line');
    assert.equal(timeline.join.pageEndEpochMs, 1795561937706);
    assert.equal(timeline.join.loadEndMs, 315.1);
    assert.equal(timeline.join.pageClockOriginEpochMs, 1795561937390.9,
        'the page clock origin of the recorded capture is ' + timeline.join.pageClockOriginEpochMs);

    // T-02 DoD 3 asks the report to explain the relation to the previous job's 1554 ms. The part a
    // case can decide is that the relation really is "page + poll": 1554 must land where this run's
    // page stretch plus the host's poll interval lands, within run-to-run drift.
    const previousJobMs = 1554;
    const driftBandMs = 30;
    assert.ok(Math.abs(previousJobMs - timeline.hostWait.gateWaitedMs) <= driftBandMs,
        'this run\'s host wait (' + timeline.hostWait.gateWaitedMs + ') is more than ' + driftBandMs +
        ' ms away from the previous job\'s ' + previousJobMs + ' ms, so the two are not the same ' +
        'measurement and the report\'s reconciliation is not about these numbers');
    assert.ok(Math.abs((previousJobMs - timeline.hostWait.pollingGapMs) - timeline.loadEndToTreeRowMs) <= driftBandMs,
        'the previous job\'s ' + previousJobMs + ' ms minus this run\'s polling gap does not land on ' +
        'this run\'s page stretch: the difference is page time, not host polling, and the report ' +
        'says the opposite');
});

// -------------------------------------------------------------------------------------------------
// QA-6 - the closed set. T-02 DoD 1 (a closed set, refused by name) and T-01 DoD 1 (a name for
// every stretch the document asks for).
// -------------------------------------------------------------------------------------------------

test('QA-6: the parser\'s closed set and the overlay\'s are the same ten names (T-02 DoD 1, T-01 DoD 1)', () => {
    const parserNames = new Set(parser.PAGE_PHASE_NAMES);
    const overlayNames = new Set(overlay.PHASE_NAMES);

    assert.equal(parserNames.size, parser.PAGE_PHASE_NAMES.length,
        'the parser\'s closed set has a duplicate name');
    assert.equal(overlayNames.size, overlay.PHASE_NAMES.length,
        'the overlay\'s closed set has a duplicate name');

    const onlyInParser = [...parserNames].filter((name) => !overlayNames.has(name));
    const onlyInOverlay = [...overlayNames].filter((name) => !parserNames.has(name));
    assert.deepEqual(onlyInParser, [],
        'the parser accepts ' + JSON.stringify(onlyInParser) + ', which the page never writes - a ' +
        'parser whose set has drifted from the writer\'s refuses every real capture for a phase that ' +
        'was never meant to exist');
    assert.deepEqual(onlyInOverlay, [],
        'the page writes ' + JSON.stringify(onlyInOverlay) + ', which the parser does not know - ' +
        'every real capture would then be refused by name');

    // The six stretches the PRD and T-01 DoD 1 ask for must all have a name in both sets.
    for (const name of ['script-start', 'dom-ready', 'upstream-mounted', 'splash-hidden', 'db-open',
        'first-tree-row']) {
        assert.ok(parserNames.has(name), 'the closed set has no name for "' + name + '"');
        assert.ok(overlayNames.has(name), 'the page can never report "' + name + '"');
    }

    // Behaviour: a capture where all ten phases have a moment is accepted and answers ten phases.
    const allObserved = parser.parsePageTimeline(capture({ absent: {} }));
    assert.equal(allObserved.phases.length, parser.PAGE_PHASE_NAMES.length,
        'a capture with a moment for every name in the set did not answer one phase per name');
    assert.equal(allObserved.phases.length, 10,
        'the closed set is the ten phases the task rows name: it now holds ' +
        parser.PAGE_PHASE_NAMES.length);
    assert.equal(allObserved.absent.length, 0, 'a capture with no absence reported one');

    // ... and a name outside both lists is refused by the parser and by the recorder.
    const unknownName = 'dns-lookup';
    assert.equal(overlayNames.has(unknownName), false, 'the fixture name is no longer unknown');
    const withUnknown = capture().map((line) => (line.includes(' phase=first-paint ')
        ? phaseLine(unknownName, 402.6)
        : line));
    const parseError = refusalOf(() => parser.parsePageTimeline(withUnknown));
    assert.ok(parseError, 'the parser accepted a phase name nobody declared');
    assert.match(parseError.message, new RegExp(unknownName),
        'the refusal for an unknown phase name does not name it: ' + parseError.message);
    assert.equal(overlayNames.has(unknownName), false,
        'the recorder\'s list grew "' + unknownName + '" while this test was running');

    const recorder = overlay.createRecorder({ now: () => 42.4 });
    assert.throws(() => recorder.mark(unknownName), TypeError,
        'the recorder accepted a phase name nobody declared, so a typo becomes a fourteenth line ' +
        'instead of an error at the call site');

    // The producer's own answer parses, and the numbers survive the round trip: this is the one
    // place where the two halves of the job meet.
    recorder.mark('script-start');
    recorder.mark('dom-ready', 7.7);
    const rendered = JSON.parse(recorder.render(PAGE));
    const reparsed = parser.parsePageTimeline(rendered.lines);
    assert.equal(reparsed.phases.length, 2, 'the recorder\'s two moments became ' +
        reparsed.phases.length + ' phases after the parser read them');
    assert.equal(reparsed.absent.length, overlay.PHASE_NAMES.length - 2,
        'the recorder\'s absences did not survive the round trip');
    assert.equal(reparsed.phases.find((phase) => phase.name === 'script-start').ms, 42.4,
        'the recorder\'s clock did not survive the round trip');
    assert.equal(reparsed.absent.find((entry) => entry.name === 'db-open').reason, 'not-observable',
        'the reason the page gives for db-open did not survive the round trip');
});
