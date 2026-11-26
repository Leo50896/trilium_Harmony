// QA case for T-01 (cold start timeline), written from the DoD section of `docs/tasks/tasks.md`
// v4, task row `## T-01`, before reading the engineer's own case.
//
// Traceability:
//   T-01 DoD 1  - a pure function exists that takes `string[]` (hilog lines) and returns four
//                 durations PLUS the navigation count and the moment of each navigation; it does
//                 not import `@ohos.*`, does not read a file, does not read an environment
//                 variable and does not take the current time.
//   T-01 DoD 2  - a REAL captured hilog fragment parses to the four numbers and the navigation
//                 count; a fragment missing a marker makes the function NAME the missing marker
//                 instead of quietly answering 0.
//   T-01 DoD 4  - the report must say how many times the entry page FINISHED loading, with the
//                 log lines as the basis. The count itself is decidable here, so it is pinned
//                 here; the prose answer is the report's, not a case's.
//
// What this case proves, in one line: the timeline parser answers the DoD's questions from a real
// device capture, and it REFUSES a capture it cannot read rather than answering a plausible zero.
//
// DoD 3 (a real cold start on the phone), DoD 5 (the diff contains nothing but log lines and
// comments) and DoD 6 (the whole suite is green) are not decidable in Node and are not pretended
// to be decided here.
//
// The two real captures used:
//   1. `qa/T-01/boot-hilog.fixture.txt` - the 74-line capture the task left, read from disk.
//   2. the AFTER capture of T-03 (`<job folder>/T-03-nav/hilog-coldstart.txt`), embedded below
//      VERBATIM (8 lines, not one character changed) so this case still means something after
//      the job folder - which is single-use - has been dropped. While the dump is still on disk a
//      separate test re-reads it and proves the embedded lines really are in the device capture.
//
// The case imports the module under test through `T01_MODULE` when that variable is set, and the
// real path otherwise. The default is the real module and the shared runner never sets the
// variable; the hook exists so the same case can be pointed at a deliberately broken COPY in a
// throwaway folder and be seen to go red (a copy, never the repository).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, '..', '..');
const modulePath = process.env.T01_MODULE
    ? resolve(process.env.T01_MODULE)
    : resolve(repoRoot, 'entry', 'src', 'main', 'ets', 'core', 'boot-timeline.ts');
const fixturePath = resolve(here, 'boot-hilog.fixture.txt');
const t03DumpPath = resolve(repoRoot, '.dsh-crew', 'jobs', 'cold-start', 'T-03-nav', 'hilog-coldstart.txt');

const parser = await import(pathToFileURL(modulePath).href);
const parseBootTimeline = parser.parseBootTimeline;

const FIXTURE_LINES = readFileSync(fixturePath, 'utf8').split('\n').filter((line) => line.trim().length > 0);

// The five markers, by the text that identifies them, as this case knows them from the DoD and
// from the log lines the task's own report quotes. Kept here rather than imported from the module
// on purpose: a case that reads the module's own marker table would agree with whatever the module
// says, including a marker the module invented.
const MARKERS = [
    { id: 'process-start', text: 'mainthread start, pid:' },
    { id: 'window', text: '[BOOT] loadContent pages/Index ok' },
    { id: 'first-navigation', text: '[HTTP] loadUrl attempt=' },
    { id: 'load-complete', text: '[PROBE] page end http://127.0.0.1:' },
    { id: 'tree-usable', text: '[MEASURE-DIAG] gate open' }
];

/** The fixture with every line holding `text` removed - a capture that lost one marker. */
function withoutMarker(text) {
    return FIXTURE_LINES.filter((line) => line.indexOf(text) < 0);
}

/** The fixture with the prefix of every line holding `text` replaced by `garbage`. */
function withGarbageTime(text, garbage) {
    return FIXTURE_LINES.map((line) => {
        if (line.indexOf(text) < 0) {
            return line;
        }
        const cut = line.search(/\s/);
        return garbage + line.substring(cut);
    });
}

/** A synthetic capture whose whole prefix is unreadable - it looks like hilog but no line is timed. */
function withNoReadableTime() {
    return FIXTURE_LINES.map((line) => 'xx-xx xx:xx:xx.xxx' + line.substring(line.search(/\s/)));
}

/**
 * A capture built by hand at an epoch FAR from now, with the four gaps written into it.
 *
 * `originSeconds` 1000000000 is 2001-09-09 and 4102444800 is 2100-01-01. If the module took the
 * current time instead of reading the prefix, the durations below could not come out as 100/50/
 * 150/500 ms - they would come out as billions of milliseconds on one side or the other.
 */
function farFromNowCapture(originSeconds) {
    const base = originSeconds * 1000;
    const at = (offsetMs) => {
        const total = base + offsetMs;
        const seconds = Math.floor(total / 1000);
        const millis = String(total % 1000).padStart(3, '0');
        return seconds + '.' + millis;
    };
    const jsapp = (prefix, text) =>
        prefix + ' 99999 99999 I A03D00/com.leo50896.triliumnotes/JSAPP: ' + text;
    const appkit = (prefix, text) => prefix + ' 99999 99999 I C01317/com.leo50896.triliumnotes/AppKit: ' + text;
    return [
        appkit(at(0), '[MTHRD3510]mainthread start, pid:99999'),
        jsapp(at(100), '[BOOT] loadContent pages/Index ok'),
        jsapp(at(150), '[HTTP] loadUrl attempt=1 http://127.0.0.1:19281/index.html?mobile'),
        jsapp(at(400), '[PROBE] page end http://127.0.0.1:19281/index.html?mobile'),
        jsapp(at(900), '[MEASURE-DIAG] gate open waitedMs=500 overlayRows=9')
    ];
}

/**
 * The T-03 after-capture, VERBATIM: the eight lines that carry a marker, copied character for
 * character out of `<job folder>/T-03-nav/hilog-coldstart.txt` (process 59364, 2026-11-25).
 * Nothing was tidied, shortened or re-sorted.
 */
const T03_LINES = [
    '1795558833.860 59364 59364 I C01317/com.leo50896.triliumnotes/AppKit: [MTHRD3510]mainthread start, pid:59364',
    '1795558834.038 59364 59364 I A03D00/com.leo50896.triliumnotes/JSAPP: [BOOT] loadContent pages/Index ok',
    '1795558834.193 59364 59364 I A03D00/com.leo50896.triliumnotes/JSAPP: [HTTP] loadUrl attempt=1 http://127.0.0.1:19281/index.html?mobile',
    '1795558834.193 59364 59364 I A03D00/com.leo50896.triliumnotes/JSAPP: [BOOT-TIME] stage=loadUrl attempt=1 t=1795558834193',
    '1795558834.502 59364 59364 I A03D00/com.leo50896.triliumnotes/JSAPP: [PROBE] page end http://127.0.0.1:19281/index.html?mobile',
    '1795558834.502 59364 59364 I A03D00/com.leo50896.triliumnotes/JSAPP: [BOOT-TIME] stage=page-end loopback=true t=1795558834502',
    '1795558834.505 59364 59364 I A03D00/com.leo50896.triliumnotes/JSAPP: [APP] page n=1 segment=loopback elapsedMs=321 pid=59364 uptime=167033 page=http://127.0.0.1:19281/index.html?mobile obs={"href":"http://127.0.0.1:19281/index.html?mobile","origin":"http://127.0.0.1:19281","protocol":"http:","isSecureContext":true,"readyState":"complete","swPresent":true,"swController":true,"errorOverlayPresent":false,"errorOverlay":"","splashPresent":true,"splashStatus":"","bodyId":"trilium-app","bodyClass":""}',
    '1795558836.056 59364 59364 I A03D00/com.leo50896.triliumnotes/JSAPP: [MEASURE-DIAG] gate open waitedMs=1547 overlayRows=9'
];

// ---------------------------------------------------------------------------
// DoD 1 - the shape of the answer: four durations, the navigation count, each
// navigation's moment. And "only parsing": no clock, no file, no env, no @ohos.
// ---------------------------------------------------------------------------

test('DoD 1: the module exports a parser that takes string[] and answers four durations, a navigation count and every navigation moment', () => {
    assert.equal(typeof parseBootTimeline, 'function', 'boot-timeline.ts must export parseBootTimeline');

    const result = parseBootTimeline(FIXTURE_LINES);

    const durations = result.durationsMs;
    assert.ok(durations !== undefined && durations !== null, 'the four durations must be a named object');
    for (const key of [
        'processToWindowMs',
        'windowToFirstNavigationMs',
        'firstNavigationToLoadCompleteMs',
        'loadCompleteToTreeUsableMs'
    ]) {
        assert.equal(typeof durations[key], 'number', 'duration ' + key + ' must be a number');
        assert.ok(Number.isFinite(durations[key]), 'duration ' + key + ' must be finite');
        assert.ok(durations[key] > 0, 'duration ' + key + ' must be a real elapsed time, got ' + durations[key]);
    }
    assert.equal(typeof result.navigationAttempts, 'number', 'the navigation count must be a number');
    assert.equal(result.navigationAttempts, 2, 'the fixture holds two [HTTP] loadUrl lines');
    assert.ok(Array.isArray(result.navigations), 'each navigation\'s moment must be reported, as an array');
    assert.equal(result.navigations.length, result.navigationAttempts,
        'the array of moments and the count must describe the same navigations');
    for (const navigation of result.navigations) {
        assert.equal(typeof navigation.atMs, 'number', 'a navigation must carry its moment as a number');
        assert.equal(typeof navigation.attempt, 'number', 'a navigation must carry its attempt number');
    }
});

test('DoD 1: the five moments are in the order the timeline reads them, and the four durations are their differences', () => {
    const result = parseBootTimeline(FIXTURE_LINES);
    const m = result.moments;

    assert.ok(m.processStartMs < m.windowMs, 'process start must be before the window exists');
    assert.ok(m.windowMs <= m.firstNavigationMs, 'the window must exist before the first navigation');
    assert.ok(m.firstNavigationMs < m.loadCompleteMs, 'the first navigation must start before the load completes');
    assert.ok(m.loadCompleteMs <= m.treeUsableMs, 'the load must complete before the tree is usable');

    assert.equal(result.durationsMs.processToWindowMs, m.windowMs - m.processStartMs);
    assert.equal(result.durationsMs.windowToFirstNavigationMs, m.firstNavigationMs - m.windowMs);
    assert.equal(result.durationsMs.firstNavigationToLoadCompleteMs, m.loadCompleteMs - m.firstNavigationMs);
    assert.equal(result.durationsMs.loadCompleteToTreeUsableMs, m.treeUsableMs - m.loadCompleteMs);

    const sum = result.durationsMs.processToWindowMs + result.durationsMs.windowToFirstNavigationMs +
        result.durationsMs.firstNavigationToLoadCompleteMs + result.durationsMs.loadCompleteToTreeUsableMs;
    assert.equal(result.totalMs, sum, 'the four segments must add up to the total the report quotes');
    assert.equal(result.totalMs, m.treeUsableMs - m.processStartMs);
});

test('DoD 1: a capture 25 years away from now parses to exactly the gaps written into it - so the module reads the prefix, not the clock', () => {
    const past = parseBootTimeline(farFromNowCapture(1000000000));   // 2001-09-09
    const future = parseBootTimeline(farFromNowCapture(4102444800)); // 2100-01-01

    assert.equal(past.basis, 'epoch', 'a `-v epoch` capture must be reported as epoch-based');
    assert.equal(past.moments.processStartMs, 1000000000000,
        'the absolute moment must be the line prefix itself; a clock-reading parser could not produce this');
    assert.deepEqual(past.durationsMs, {
        processToWindowMs: 100,
        windowToFirstNavigationMs: 50,
        firstNavigationToLoadCompleteMs: 250,
        loadCompleteToTreeUsableMs: 500
    }, 'the durations must be the differences between the prefixes, whatever today is');
    assert.equal(past.totalMs, 900);

    assert.equal(future.moments.processStartMs, 4102444800000, 'the second far-from-now capture too');
    assert.deepEqual(future.durationsMs, past.durationsMs,
        'the same gaps a century apart must give the same answer - that is what "no clock" means');

    // Repeatable: the same input twice, in the same process, byte for byte the same answer.
    assert.deepEqual(JSON.parse(JSON.stringify(parseBootTimeline(farFromNowCapture(1000000000)))), past,
        'the parser must be a pure function of its lines');
});

test('DoD 1: the module\'s code holds no clock, no file read, no environment variable and no @ohos import (comments and string data stripped first)', () => {
    const source = readFileSync(modulePath, 'utf8');
    const code = scanCode(source);

    // Two-way control on the scanner, because a weak scan passes this test for the wrong reason.
    // The module's own header says it does NOT read the clock and one comment quotes
    // `t=<Date.now()>`, and one marker's `means` string contains the word "process": a grep that
    // does not strip prose would fail this module for describing itself correctly. A grep that
    // strips too much would pass a module that really reads the clock.
    assert.equal(scanCode("const x = 'readFileSync process Date'; // Date.now() process.env").indexOf('Date'),
        -1, 'control A: a clock or a read named inside a string or a comment is data, not code');
    assert.ok(scanCode('const x = Date.now();').indexOf('Date') >= 0,
        'control B: a clock read in real code must still be seen, or this test proves nothing');

    assert.ok(!/\bDate\b/.test(code), 'no `Date` in the code: the timeline must not take the current time');
    assert.ok(!/\bprocess\b/.test(code), 'no bare `process` in the code: no environment, no argv');
    assert.ok(!/\bperformance\b/.test(code), 'no `performance.now()` in the code');
    assert.ok(!/readFile|readFileSync|createReadStream|openSync|readdirSync|existsSync/.test(code),
        'no file read in the code');
    assert.ok(!/@ohos/.test(code), 'no `@ohos.*` import: the parser must run in plain Node');
    assert.ok(!/\bfrom\s+['"]node:/.test(code) && !/\bfrom\s+['"]fs['"]/.test(code),
        'no `node:`/`fs` import in the code');
});

// ---------------------------------------------------------------------------
// DoD 2 + DoD 4 - the two REAL captures, and what they say about repeated loads
// ---------------------------------------------------------------------------

test('DoD 2: the real device fixture parses to the four durations the report quotes (214 / 156 / 843 / 2060, total 3273)', () => {
    const result = parseBootTimeline(FIXTURE_LINES);

    assert.equal(result.basis, 'epoch');
    assert.equal(result.durationsMs.processToWindowMs, 214, 'process start 506.060 -> window 506.274');
    assert.equal(result.durationsMs.windowToFirstNavigationMs, 156, 'window 506.274 -> loadUrl attempt=1 506.430');
    assert.equal(result.durationsMs.firstNavigationToLoadCompleteMs, 843,
        'loadUrl attempt=1 506.430 -> page end on the loopback URL 507.273');
    assert.equal(result.durationsMs.loadCompleteToTreeUsableMs, 2060, 'page end 507.273 -> gate open 509.333');
    assert.equal(result.totalMs, 3273, 'process start -> tree usable');
    assert.equal(result.clockSkewMs, 0,
        'the hilog prefix and the app\'s own Date.now() must agree, or no duration above means what it says');
});

test('DoD 2 + DoD 1: the fixture reports both navigation attempts with the moment each was made, attempt 1 before attempt 2', () => {
    const result = parseBootTimeline(FIXTURE_LINES);

    assert.deepEqual(result.navigations.map((navigation) => navigation.attempt), [1, 2],
        'the fixture holds `loadUrl attempt=1` and `loadUrl attempt=2`, in that order');
    assert.deepEqual(result.navigations.map((navigation) => navigation.atMs),
        [1795556506430, 1795556507154],
        'the moment of each attempt must be the hilog prefix, not an offset and not a clock reading');
    assert.equal(result.navigations[1].atMs - result.navigations[0].atMs, 724,
        'the retry is 724 ms after the first attempt (500 ms delay + scheduling)');
});

test('DoD 4: the fixture says the entry page FINISHED loading exactly once, and names the line that says so', () => {
    const result = parseBootTimeline(FIXTURE_LINES);

    assert.equal(result.pageLoads, 1,
        'one [APP] page n=1 and no n=2: the second navigation is a retry, not a second load');
    assert.deepEqual(result.loads.map((load) => load.n), [1]);
    assert.equal(result.loads[0].atMs, 1795556507276,
        'the moment of the `[APP] page n=1` line, which is 3 ms after the `[PROBE] page end` it follows');
});

test('DoD 2: the T-03 after-capture parses as "navigation requested once, page fully loaded once" (178 / 155 / 309 / 1554, total 2196)', () => {
    const result = parseBootTimeline(T03_LINES);

    assert.equal(result.navigationAttempts, 1,
        'after T-03 the capture holds a single [HTTP] loadUrl - the about:blank takeover is gone');
    assert.equal(result.pageLoads, 1, 'and the entry page finished loading once');
    assert.equal(result.durationsMs.processToWindowMs, 178);
    assert.equal(result.durationsMs.windowToFirstNavigationMs, 155);
    assert.equal(result.durationsMs.firstNavigationToLoadCompleteMs, 309);
    assert.equal(result.durationsMs.loadCompleteToTreeUsableMs, 1554);
    assert.equal(result.totalMs, 2196);
    assert.equal(result.clockSkewMs, 0);
});

test('DoD 2: while the T-03 dump is still on disk, the eight embedded lines are provably in the device capture', (t) => {
    if (!existsSync(t03DumpPath)) {
        // Expected once the job folder has been dropped: the embedded lines still carry the case.
        t.diagnostic('the T-03 dump is no longer on disk; the embedded verbatim lines carry this case alone');
        return;
    }
    const dumpLines = readFileSync(t03DumpPath, 'utf8').split('\n').map((line) => line.trimEnd());
    for (const line of T03_LINES) {
        assert.ok(dumpLines.indexOf(line) >= 0,
            'this line must be in hilog-coldstart.txt character for character: ' + line.substring(0, 80));
    }
});

// ---------------------------------------------------------------------------
// DoD 2 - the refusal: a capture missing a marker must NAME it, never answer 0
// ---------------------------------------------------------------------------

for (const marker of MARKERS) {
    test('DoD 2: a capture missing the `' + marker.id + '` marker is refused, and the refusal names it', () => {
        const lines = withoutMarker(marker.text);
        assert.ok(lines.length < FIXTURE_LINES.length, 'the fixture must really contain this marker');

        let raised = null;
        let answered = null;
        try {
            answered = parseBootTimeline(lines);
        } catch (error) {
            raised = error;
        }

        assert.equal(answered, null,
            'the parser must not answer at all: ' + JSON.stringify(answered && answered.durationsMs));
        assert.ok(raised instanceof Error, 'it must throw an Error');
        assert.match(raised.message, /missing marker [a-z-]+/,
            'the message must say which marker is missing, got: ' + raised.message);
        assert.ok(raised.message.indexOf('missing marker ' + marker.id) >= 0,
            'the message must name `' + marker.id + '`, got: ' + raised.message);
        assert.ok(raised.message.indexOf('"' + marker.text + '"') >= 0,
            'the message must quote the text that was looked for, got: ' + raised.message);
        assert.ok(!/\b0\b\s*ms/.test(raised.message),
            'a refusal is not a zero: ' + raised.message);
    });
}

test('DoD 2: a marker whose timestamp is garbage is refused by name, for two different markers, and never counted as a 0 ms segment', () => {
    const cases = [
        { id: 'load-complete', text: '[PROBE] page end http://127.0.0.1:', garbage: 'NOT-A-TIME' },
        { id: 'tree-usable', text: '[MEASURE-DIAG] gate open', garbage: '179555650X.333' }
    ];

    for (const broken of cases) {
        const lines = withGarbageTime(broken.text, broken.garbage);
        assert.notDeepEqual(lines, FIXTURE_LINES, 'the lines must really have been changed');

        let raised = null;
        try {
            parseBootTimeline(lines);
        } catch (error) {
            raised = error;
        }
        assert.ok(raised instanceof Error,
            'a marker line with an unreadable prefix must be refused, not read as time 0 (' + broken.id + ')');
        assert.ok(raised.message.indexOf('missing marker ' + broken.id) >= 0,
            'the refusal must name `' + broken.id + '`, got: ' + raised.message);
    }
});

test('DoD 2: a dump where NO line carries a readable hilog timestamp is refused, not answered as four zeros', () => {
    let raised = null;
    let answered = null;
    try {
        answered = parseBootTimeline(withNoReadableTime());
    } catch (error) {
        raised = error;
    }
    assert.equal(answered, null, 'not a result: ' + JSON.stringify(answered && answered.durationsMs));
    assert.ok(raised instanceof Error, 'an untimed dump must throw');
    assert.match(raised.message, /readable hilog timestamp|missing marker/,
        'the message must say why it could not be read, got: ' + raised.message);
});

test('DoD 2: an empty or absent input is refused by the parser itself, not turned into a 0 ms timeline and not crashed through', () => {
    for (const input of [[], undefined, null]) {
        let raised = null;
        let answered = null;
        try {
            answered = parseBootTimeline(input);
        } catch (error) {
            raised = error;
        }
        const label = '`' + String(input).substring(0, 40) + '`';
        assert.equal(answered, null,
            'input ' + label + ' must not produce a timeline: ' + JSON.stringify(answered && answered.durationsMs));
        assert.ok(raised instanceof Error, 'input ' + label + ' must be refused');
        // "Refused" means the parser decided it cannot read this, with its own message. A TypeError
        // from walking `undefined`, or a RangeError from arithmetic on nothing, is an accident: the
        // DoD asks for a refusal that names the problem, so an internal crash is not an acceptable
        // substitute and must not be able to pass this case.
        assert.ok(!(raised instanceof TypeError) && !(raised instanceof RangeError),
            'input ' + label + ' must be refused deliberately, not crash inside the parser: ' + raised);
        assert.ok(String(raised.message).trim().length > 0, 'input ' + label + ': the refusal must say something');
    }
});

test('DoD 2: a marker that is present but out of order is refused, so no segment can come out negative', () => {
    // The gate-open line moved in front of the page-end line: every marker is still there, but the
    // timeline it would produce runs backwards.
    const lines = FIXTURE_LINES.filter((line) => line.indexOf('[MEASURE-DIAG] gate open') < 0);
    const gate = FIXTURE_LINES.find((line) => line.indexOf('[MEASURE-DIAG] gate open') >= 0);
    const broken = lines.concat([gate.replace('1795556509.333', '1795556507.000')]);

    let raised = null;
    try {
        parseBootTimeline(broken);
    } catch (error) {
        raised = error;
    }
    assert.ok(raised instanceof Error,
        'a capture whose markers are out of order must be refused, not summarised as a negative duration');
    assert.ok(raised.message.indexOf('missing marker tree-usable') >= 0,
        'it must say which marker could not be placed in order, got: ' + raised.message);
});

// ---------------------------------------------------------------------------
// helpers
// ---------------------------------------------------------------------------

/**
 * The source's CODE only: comments removed, the contents of string literals blanked.
 *
 * Two reasons it is a walker and not a regex. A plain `source.replace(/\/\/.*$/gm, '')` cuts every
 * line at the `//` inside `http://127.0.0.1:`, which is inside a marker string of this very module,
 * so the scan would silently stop reading those lines. And a scan that kept string contents would
 * flag this module for the word "process" inside the `means` prose of a marker - a false red on a
 * module that is innocent - while a scan that stripped too much would miss a real `Date.now()`.
 */
function scanCode(source) {
    let out = '';
    let i = 0;
    while (i < source.length) {
        const c = source.charAt(i);
        const next = source.charAt(i + 1);
        if (c === '/' && next === '*') {
            i += 2;
            while (i < source.length && !(source.charAt(i) === '*' && source.charAt(i + 1) === '/')) {
                i++;
            }
            i += 2;
            out += ' ';
            continue;
        }
        if (c === '/' && next === '/') {
            while (i < source.length && source.charAt(i) !== '\n') {
                i++;
            }
            continue;
        }
        if (c === "'" || c === '"' || c === '`') {
            const quote = c;
            out += quote;
            i++;
            while (i < source.length) {
                if (source.charAt(i) === '\\') {
                    i += 2;
                    continue;
                }
                if (source.charAt(i) === quote) {
                    i++;
                    break;
                }
                i++;
            }
            out += quote;
            continue;
        }
        out += c;
        i++;
    }
    return out;
}
