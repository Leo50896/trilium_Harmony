// Task: T-01 of the cold-start job - the cold-start timeline.
// Traceability: T-01 DoD 1 (a pure parser over hilog lines returns four durations, the navigation
//   count and each navigation's moment), DoD 2 (this case proves itself able to fail: a missing
//   marker is NAMED, not answered with 0), and the PRD's first goal ("where does cold start spend
//   its time, and how many times was the entry page fully loaded").
//
// What the timeline is, in the words the code map's cold-start chain uses:
//
//   1. process start      -> the window            (the OS spawned the app; ArkUI has its page)
//   2. the window         -> the first navigation  (the host hands the loopback URL to the Web)
//   3. first navigation   -> the page load finished (`onPageEnd` on the loopback URL)
//   4. the load finished  -> the tree is usable    (PROXY - see `treeUsableProxy` below)
//
// The fixture is one real cold start, captured on 2026-11-25 from the user's phone
// (HUAWEI Pura X View, `8AZUT26915005580`) with `hdc shell hilog -x -v epoch` after
// `aa force-stop` + `aa start`. It is trimmed, not edited: every line in it is a line the device
// printed, and the trim only dropped lines whose marker is not part of this timeline (ArkWeb's
// `chromium` verbosity and the page's own bridge-HTTP request lines, ~9300 of them). The last case
// in this file checks that the fixture still looks like a capture and not like a paraphrase.
//
// Two things about the clock, because the whole measurement rests on them:
//
//  - The five moments are taken from the hilog PREFIX, not from `Date.now()`. The prefix is the only
//    clock that covers all five: the process start is written by the OS's own `AppKit`, and
//    `[BOOT] EntryAbility.onCreate` is written by a file this task does not own. `hilog -v epoch`
//    prints it as epoch seconds with milliseconds (`1795556506.060`), and the parser also reads the
//    default local format (`11-25 10:21:46.060`) so any dump can be re-run.
//  - `HostRuntime.ets` writes `[BOOT-TIME] … t=<Date.now()>` at the two moments it owns, and case 3
//    uses them to prove the prefix really is the event's time: on the real capture the two clocks
//    agree to 0 ms. Without that check "the prefix is when it happened" would be an assumption.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { BOOT_MARKERS, parseBootTimeline } from '../../entry/src/main/ets/core/boot-timeline.ts';

const here = dirname(fileURLToPath(import.meta.url));
const FIXTURE = join(here, 'boot-hilog.fixture.txt');

/**
 * The numbers this cold start really happened to take, read off the fixture by hand first and only
 * then compared with what the parser says. They are written here as literals on purpose: a test that
 * computed them from the parser would agree with any parser.
 *
 * The moments they come from, from `boot-hilog.fixture.txt`:
 *   process 1795556506.060  [MTHRD3510]mainthread start, pid:34267
 *   window  1795556506.274  [BOOT] loadContent pages/Index ok
 *   nav#1   1795556506.430  [HTTP] loadUrl attempt=1
 *   loaded  1795556507.273  [PROBE] page end http://127.0.0.1:19281/index.html?mobile
 *   tree    1795556509.333  [MEASURE-DIAG] gate open waitedMs=2054 overlayRows=9
 */
const REAL_MOMENTS = {
    processStartMs: 1795556506060,
    windowMs: 1795556506274,
    firstNavigationMs: 1795556506430,
    loadCompleteMs: 1795556507273,
    treeUsableMs: 1795556509333
};

const REAL = {
    moments: REAL_MOMENTS,
    durationsMs: {
        processToWindowMs: 214,
        windowToFirstNavigationMs: 156,
        firstNavigationToLoadCompleteMs: 843,
        loadCompleteToTreeUsableMs: 2060
    },
    totalMs: 3273
};

function realLines() {
    return readFileSync(FIXTURE, 'utf8').split(/\r?\n/).filter((line) => line.length > 0);
}

/** The same cold start, as a plain `hilog` dump prints it: local time, no year, same milliseconds. */
const LOCAL_FRAGMENT = [
    '11-25 10:21:46.060  34267 34267 I C01317/com.leo50896.triliumnotes/AppKit: [MTHRD3510]mainthread start, pid:34267',
    '11-25 10:21:46.188  34267 34267 I A03D00/com.leo50896.triliumnotes/JSAPP: [BOOT] EntryAbility.onCreate',
    '11-25 10:21:46.274  34267 34267 I A03D00/com.leo50896.triliumnotes/JSAPP: [BOOT] loadContent pages/Index ok',
    '11-25 10:21:46.430  34267 34267 I A03D00/com.leo50896.triliumnotes/JSAPP: [HTTP] loadUrl attempt=1 http://127.0.0.1:19281/index.html?mobile',
    '11-25 10:21:47.273  34267 34267 I A03D00/com.leo50896.triliumnotes/JSAPP: [PROBE] page end http://127.0.0.1:19281/index.html?mobile',
    '11-25 10:21:47.276  34267 34267 I A03D00/com.leo50896.triliumnotes/JSAPP: [APP] page n=1 segment=loopback elapsedMs=857 pid=34267 uptime=164706 page=http://127.0.0.1:19281/index.html?mobile',
    '11-25 10:21:49.333  34267 34267 I A03D00/com.leo50896.triliumnotes/JSAPP: [MEASURE-DIAG] gate open waitedMs=2054 overlayRows=9'
];

test('the real capture: four durations and a total, from five markers', () => {
    const timeline = parseBootTimeline(realLines());

    assert.deepEqual(timeline.moments, REAL.moments,
        'the five moments must be the ones the device printed; the parser must read the hilog prefix ' +
        'as epoch seconds with milliseconds');

    assert.deepEqual(timeline.durationsMs, REAL.durationsMs,
        'the four durations of PRD goal 1: process->window, window->first navigation, first ' +
        'navigation->load finished, load finished->tree usable');
    assert.equal(timeline.totalMs, REAL.totalMs, 'process start -> tree usable');
    assert.equal(timeline.basis, 'epoch', 'this capture was taken with `hilog -v epoch`');
});

test('the real capture: two navigation attempts, one finished page load', () => {
    const timeline = parseBootTimeline(realLines());

    assert.equal(timeline.navigationAttempts, 2,
        'the host asked for the entry page twice: attempt=1, which `about:blank` took away, and the ' +
        'retry 500 ms later');
    assert.deepEqual(timeline.navigations, [
        { attempt: 1, atMs: 1795556506430 },
        { attempt: 2, atMs: 1795556507154 }
    ], 'each navigation attempt with its moment');

    assert.equal(timeline.pageLoads, 1,
        'how many times the entry page FINISHED loading: `[APP] page n=1` appears once and `n=2` ' +
        'never does. This is the PRD\u2019s question and the answer is "once", not twice.');
    assert.deepEqual(timeline.loads, [{ n: 1, atMs: 1795556507276 }],
        'each finished load with its moment');
});

test('the real capture: the [BOOT-TIME] epoch and the hilog prefix are the same clock', () => {
    const timeline = parseBootTimeline(realLines());

    assert.equal(timeline.clockSkewMs, 0,
        '`[BOOT-TIME] stage=loadUrl attempt=1 t=1795556506430` sits on a line whose prefix reads ' +
        '1795556506.430, so the two clocks agree exactly. This is what licenses the whole timeline ' +
        'to be read off the prefix; a skew here would mean the durations measure something else.');
});

test('a dump that is missing a marker is refused, and the marker is named', () => {
    const lines = realLines();
    assert.ok(BOOT_MARKERS.length >= 5,
        'the parser must describe its five markers so a reader can check a dump by hand');

    for (const marker of BOOT_MARKERS) {
        // One marker can be carried by more than one line (the first navigation marker is on both
        // `attempt=1` and `attempt=2`), so the fixture only has to lose at least one line - what this
        // case needs is that NO line carrying the marker is left.
        const without = lines.filter((line) => !line.includes(marker.text));
        assert.ok(without.length < lines.length,
            'the fixture must contain the ' + marker.id + ' marker at least once, otherwise removing ' +
            'it proves nothing');
        assert.equal(without.filter((line) => line.includes(marker.text)).length, 0,
            'no line carrying the ' + marker.id + ' marker may be left');

        let raised = null;
        try {
            parseBootTimeline(without);
        } catch (error) {
            raised = error;
        }
        assert.ok(raised instanceof Error,
            'a dump without the ' + marker.id + ' marker must be refused, NOT answered with 0: a ' +
            'parser that returns zeros for a fragment it could not read is the failure mode this ' +
            'case exists to prevent');
        assert.match(raised.message, /missing marker/,
            'the message must say a marker is missing: ' + raised.message);
        assert.ok(raised.message.includes(marker.id),
            'the message must NAME the missing marker (' + marker.id + '): ' + raised.message);
    }
});

test('a plain `hilog` dump (local time, no -v epoch) reads the same durations', () => {
    const timeline = parseBootTimeline(LOCAL_FRAGMENT);

    assert.equal(timeline.basis, 'local', 'the prefix is `MM-DD HH:MM:SS.mmm`');
    assert.deepEqual(timeline.durationsMs, REAL.durationsMs,
        'the durations are differences inside one run, so they do not depend on which time format ' +
        'the dump was taken with');
    assert.equal(timeline.clockSkewMs, null,
        'with no year in the prefix and no `[BOOT-TIME]` line, the two clocks cannot be compared, ' +
        'and the parser says "not compared" instead of inventing a number');
});

/**
 * Two lines of a DIFFERENT process, taken verbatim from a real capture of this device
 * (`T-03-nav/hilog-coldstart.txt`, 2026-11-25: `om.huawei.hmos.aidataservice.1`) and moved into our
 * window. The second one exists so the insertion is two lines and not one naked marker.
 *
 * Why this fragment matters: `[MTHRD3510]mainthread start, pid:N` is printed by EVERY process on the
 * device, so it is not a marker of OUR process start by itself - only of *a* process start. The
 * parser has to anchor on a marker this app alone writes (`[BOOT] loadContent pages/Index ok`) and
 * take that line's pid, or span 1 becomes "whatever started first in the buffer".
 */
const FOREIGN_PROCESS = [
    '1795556505.400 59711 59711 I C01317/om.huawei.hmos.aidataservice.1/AppKit: [MTHRD3510]mainthread start, pid:59711',
    '1795556505.480 59711 59711 I C01317/om.huawei.hmos.aidataservice.1/AppKit: [MTHRD3309]is not in rescue mode'
];

/**
 * The same cold start, replayed as a SECOND app process: another pid, 2 s later.
 *
 * `pidFrom` is replaced everywhere in the line (the prefix's `pid tid` pair and the `pid=` field of
 * the `[APP]` line), which is what a relaunch without clearing the hilog buffer looks like.
 */
function secondRun(lines, pidFrom, pidTo, deltaMs) {
    return lines.map((line) => {
        const space = line.indexOf(' ');
        const movedMs = Math.round(Number(line.slice(0, space)) * 1000) + deltaMs;
        const stamp = (movedMs / 1000).toFixed(3);
        const body = line.slice(space).split(String(pidFrom)).join(String(pidTo));
        return stamp + body;
    });
}

test('a foreign process that starts first does not move span 1 (the marker is not process-scoped)', () => {
    const mixed = FOREIGN_PROCESS.concat(realLines());
    const timeline = parseBootTimeline(mixed);

    assert.deepEqual(timeline.moments, REAL.moments,
        'the five moments must belong to OUR process. `mainthread start, pid:` is printed by every ' +
        'process on the device, so the parser anchors on `[BOOT] loadContent pages/Index ok` (a line ' +
        'only this app writes), takes its pid and ignores the rest of the dump. Without that, a system ' +
        'service that happened to start 660 ms earlier would silently become "process start" and span ' +
        '1 would read 874 ms instead of 214');
    assert.deepEqual(timeline.durationsMs, REAL.durationsMs, 'the four durations must not move');
    assert.equal(timeline.totalMs, REAL.totalMs, 'the total must not move');
    assert.equal(timeline.navigationAttempts, 2, 'the foreign process navigates nothing');
    assert.equal(timeline.pageLoads, 1, 'the foreign process loads no page of ours');
});

test('a dump holding two cold starts is refused, and says which two processes it holds', () => {
    // Two complete runs in one buffer: the user relaunched without `hilog -r`, or captured too late.
    const dump = realLines().concat(secondRun(realLines(), 34267, 41999, 2000));

    let raised = null;
    try {
        parseBootTimeline(dump);
    } catch (error) {
        raised = error;
    }

    // The decision this case records: REFUSE, do not pick a run. A dump with two launches has no
    // answer to "which cold start" - the moments would come from one and the counts from both (the
    // exact defect this case was written for, `pageLoads` being the number T-03 answered with), and a
    // reader who had just relaunched would read the previous launch's timeline as their own. Naming
    // both pids is what makes the refusal actionable: clear the buffer, launch once, capture again.
    assert.ok(raised instanceof Error,
        'a dump holding two app runs must be refused: any numbers it produced would mix the moments ' +
        'of one launch with the counts of both');
    assert.match(raised.message, /two app runs/,
        'the message must say what the dump holds: ' + raised.message);
    assert.ok(raised.message.includes('34267') && raised.message.includes('41999'),
        'the message must name both pids, so the reader can see how many launches the buffer held: ' +
        raised.message);
});

test('the fixture is a trimmed real capture, not a paraphrase', () => {
    const lines = realLines();
    assert.ok(lines.length >= 40,
        'the fixture is one real cold start with its markers: ' + lines.length + ' line(s) is too ' +
        'few to contain them all');
    for (const line of lines) {
        assert.match(line, /^\d{10}\.\d{3} +\d+ +\d+ [A-Z] \S+: /,
            'every line must be a verbatim `hilog -x -v epoch` line: ' + line.slice(0, 120));
    }
    assert.ok(lines.some((line) => line.includes('com.leo50896.triliumnotes')),
        'the capture must be this app\u2019s lines');
    assert.ok(lines.some((line) => line.includes('[APP] page n=1')),
        'the capture must contain the finished-load line the load count comes from');
});
