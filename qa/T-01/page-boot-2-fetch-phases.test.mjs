// Task: T-01 (job page-boot-2) — 把 `load-end → body-mobile` 那 685 ms 劈开：只记时地观察
// `window.standaloneApi.localFetch`，让 `db-open` 不再是一个如实的缺席。
//
// Traceability: `docs/tasks/tasks.md` T-01 DoD 1 (timing only: the wrapper changes no argument, no
//   order, no return value and no error, and the source carries none of the waiting primitives),
//   DoD 2 (`/bootstrap` answered is a recorded phase, and a layer that cannot be reached comes back
//   `absent` naming the step that broke - never another request standing in for it), DoD 3 (the two
//   spans have names and milliseconds).
//
// What it proves, and why each half is worth a case:
//
//   1. the wrapped call answers exactly what the unwrapped one answers - same arguments, same `this`,
//      the very same promise object, the same resolved value and the same rejection. This is the one
//      claim the whole measurement rests on: a wrapper that adds so much as a tick of delay measures
//      a boot it changed.
//   2. every request is recorded once, with when it started and when it was answered, and a request
//      still in flight when the host asks says so instead of borrowing an end it never reached.
//   3. `db-open` is marked at the moment the bootstrap answer arrives - the moment the SQLite worker
//      has finished starting up - and nothing else marks it: a request to `/api/...` that merely
//      looks like the bootstrap is not a substitute (code map `G-01` in the job before this one).
//   4. the two spans the task is about can be read off the line set: `load-end -> db-open` and
//      `db-open -> body-mobile`.
//   5. when the layer cannot be reached, `db-open` stays absent WITH the step that broke named:
//      no `standaloneApi`, no `localFetch` on it, no bootstrap request, or a rejected one.
//   6. the wiring the real page needs: upstream assigns `window.standaloneApi` and only later
//      assigns `localFetch` on it (inside the leader election's callback), so a recorder installed in
//      `<head>` has to catch both assignments without polling - and it must leave `window` looking
//      the way upstream expects, and undo itself on `destroy()`.
//   7. the source carries none of the waiting primitives. No timer, no interval, no sleep, and no
//      unbounded frame chain - at most two literal `requestAnimationFrame(` call sites, none of them
//      inside a loop. Observing a call that had to be delayed is observing a boot that was changed to
//      be observable (PRD 不在范围内 3); the one bounded two-frame chain the resume path needs is a
//      wait on that other path, and T-57's `Corrections` allows exactly it and nothing wider.
//
// The fake page fakes the browser, never the overlay: the module under test runs unmodified, exactly
// as the packed page loads it. Nothing here touches a device or a build.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, '..', '..');
const OVERLAY_FILE = '95-page-phases.js';
const OVERLAY_PATH = join(repoRoot, 'compatibility', 'overlay', 'standalone', OVERLAY_FILE);

/** The page the loopback server answers; the same value the `[MEASURE]` lines carry. */
const PAGE = 'http://127.0.0.1:19281/index.html';

/** The request the client's `setupGlob()` makes: `./bootstrap${location.search}`. */
const BOOTSTRAP_URL = 'http://127.0.0.1:19281/bootstrap?mobile';

/** One fresh module instance per case, so no case depends on the order another one ran in. */
async function loadModule(tag) {
    assert.equal(existsSync(OVERLAY_PATH), true,
        'compatibility/overlay/standalone/' + OVERLAY_FILE + ' does not exist. It is the whole page side ' +
        'of this task: without it the page never sees a request and `db-open` stays absent forever');
    return import(pathToFileURL(OVERLAY_PATH).href + '?case=' + tag);
}

/** The answer one `report()` writes, parsed: the lines plus what the page recorded about requests. */
function reportOf(page, phases) {
    return JSON.parse(page.window[phases.PAGE_PHASES_GLOBAL].report(PAGE));
}

/** The one line for a phase name, out of a parsed answer. */
function lineOf(answer, name) {
    const found = answer.lines.filter((line) => line.includes(' phase=' + name + ' '));
    assert.equal(found.length, 1, name + ' is rendered ' + found.length + ' time(s); a closed set renders ' +
        'each name exactly once');
    return found[0];
}

/** The millisecond a phase line carries, or NaN when the line says it is absent. */
function msOf(answer, name) {
    const match = / ms=([0-9.]+)$/.exec(lineOf(answer, name));
    return match === null ? NaN : Number(match[1]);
}

/**
 * The request records one load carries, with the message that actually names what is missing when
 * there are none - a `TypeError` on `undefined` would be a red for the wrong reason.
 */
function fetchesOf(answer) {
    assert.equal(Array.isArray(answer.fetches), true,
        'the answer must carry what the page observed about requests (`fetches`); without it the ' +
        'per-request start/end this task exists for cannot be read back at all');
    return answer.fetches;
}

/** Every `[MEASURE-FETCH]` line of one load, as objects - what a reader of hilog would filter on. */
function fetchLinesOf(answer) {
    return answer.lines
        .filter((line) => line.startsWith('[MEASURE-FETCH] '))
        .map((line) => {
            const field = (key) => {
                const at = line.indexOf(' ' + key + '=');
                if (at < 0) {
                    return '';
                }
                const start = at + key.length + 2;
                const end = line.indexOf(' ', start);
                return line.substring(start, end < 0 ? line.length : end);
            };
            return {
                line,
                n: Number(field('n')),
                url: field('url'),
                start: Number(field('start')),
                end: field('end'),
                status: field('status'),
                outcome: field('outcome')
            };
        });
}

// ---------------------------------------------------------------------------------------------------
// 1. Timing only: the wrapper changes nothing about the call it observes.
// ---------------------------------------------------------------------------------------------------

/**
 * One identical call made twice: once through an untouched `localFetch`, once through the one the
 * recorder installed. Everything the caller can tell apart is compared, so a wrapper that reorders,
 * re-argues, re-wraps the promise or swallows an error shows up as a difference.
 */
async function callBothWays(phases, answerOf) {
    const runs = [];
    for (const withRecorder of [false, true]) {
        const page = makePage();
        const original = [];
        let lastPromise;
        const view = withRecorder
            ? phases.install({ window: page.window, document: page.document, now: () => page.now() })
            : null;

        // Upstream's real order: the object first, `localFetch` on it later (leader election).
        page.window.standaloneApi = { restore: {}, backup: {} };
        page.window.standaloneApi.localFetch = function localFetch(request) {
            original.push({
                thisIsApi: this === page.window.standaloneApi,
                argCount: arguments.length,
                firstArg: arguments[0],
                secondArg: arguments[1]
            });
            lastPromise = answerOf(request);
            return lastPromise;
        };

        const api = page.window.standaloneApi;
        const request = { url: BOOTSTRAP_URL, label: 'the request the client makes' };
        const returned = api.localFetch(request, 'a second argument the wrapper must not swallow');
        let outcome;
        try {
            outcome = { value: await returned };
        } catch (error) {
            outcome = { error };
        }
        // The observer reads the settled promise on its own; one turn is enough for it to have run.
        await Promise.resolve();
        runs.push({
            withRecorder,
            thisIsApi: original.length === 1 && original[0].thisIsApi,
            argCount: original.length === 1 ? original[0].argCount : -1,
            firstArgIsRequest: original.length === 1 && original[0].firstArg === request,
            secondArgumentKept: original.length === 1 && original[0].secondArg === 'a second argument the wrapper must not swallow',
            calls: original.length,
            samePromise: returned === lastPromise,
            outcome,
            answer: withRecorder ? reportOf(page, phases) : null,
            view
        });
        if (view !== null) {
            view.destroy();
        }
    }
    return runs;
}

test('DoD 1: a wrapped call answers exactly what the unwrapped one answers', async () => {
    const phases = await loadModule('pass-through');
    const answer = { status: 200, ok: true, body: 'the bootstrap payload' };
    // One error object, reused by both runs: a rebuilt error is a changed error, and only identity
    // can tell a pass-through from a re-raise.
    const failure = new Error('the worker died mid-boot');

    const scenarios = [
        {
            name: 'a request the worker answers',
            answerOf: () => Promise.resolve(answer)
        },
        {
            name: 'a request the worker rejects',
            answerOf: () => Promise.reject(failure)
        },
        {
            name: 'an answer that is not a promise at all',
            answerOf: () => answer
        }
    ];

    for (const scenario of scenarios) {
        const runs = await callBothWays(phases, scenario.answerOf);
        const plain = runs[0];
        const wrapped = runs[1];

        assert.equal(plain.calls, 1, 'the unwrapped call must reach the original exactly once');
        assert.equal(wrapped.calls, 1, 'the wrapper must call the original exactly once, for ' + scenario.name);

        // Same `this`, same arguments, in the same order - the three things a caller passes in.
        assert.equal(wrapped.thisIsApi, plain.thisIsApi,
            'the wrapper must call the original with the same `this` (' + scenario.name + ')');
        assert.equal(wrapped.argCount, plain.argCount,
            'the wrapper must pass every argument it was given, and no extra one (' + scenario.name + ')');
        assert.equal(wrapped.firstArgIsRequest, true, 'the request object must arrive uncloned and unreshaped');
        assert.equal(wrapped.secondArgumentKept, true,
            'an argument the wrapper does not care about must still reach the original (' + scenario.name + ')');

        // The very same promise object comes back: nothing is awaited, nothing is re-wrapped, so the
        // caller's own `await` sees the original's resolution and not a second-hand copy of it.
        assert.equal(wrapped.samePromise, true,
            'the wrapper must return the original promise itself, not a `.then()` of it (' +
            scenario.name + '). A copy is a microtask of delay on the page\'s boot, and this whole ' +
            'measurement would then be measuring the measurement');

        // Same value, or the same error - by identity, because a rebuilt error is a changed error.
        if ('error' in plain.outcome) {
            assert.equal('error' in wrapped.outcome, true,
                'a rejected request must still reject the caller (' + scenario.name + ')');
            assert.equal(wrapped.outcome.error, plain.outcome.error,
                'the rejection must be the same error object the original produced (' + scenario.name + ')');
        } else {
            assert.equal('error' in wrapped.outcome, false,
                'a request that resolved must not become a rejection (' + scenario.name + ')');
            assert.equal(wrapped.outcome.value, plain.outcome.value,
                'the resolved value must be the original\'s (' + scenario.name + ')');
        }

        // And the observer really was watching this call: otherwise every assertion above would be
        // comparing the original with itself.
        const requests = fetchesOf(wrapped.answer);
        assert.equal(requests.length, 1,
            'the recorder must have observed exactly one request (' + scenario.name + '); observing ' +
            'nothing means the wrapper was never installed');
        assert.equal(requests[0].url, '/bootstrap?mobile',
            'the record names the request path, which is how the bootstrap is told apart from every ' +
            'other call the page makes');
    }
});

test('DoD 1: an answer that arrives later is recorded with both ends, and the page is not kept waiting', async () => {
    const phases = await loadModule('two-ends');
    const page = makePage();
    const view = phases.install({ window: page.window, document: page.document, now: () => page.now() });
    try {
        page.window.standaloneApi = { restore: {}, backup: {} };
        let settle = () => {};
        page.window.standaloneApi.localFetch = () => new Promise((resolve) => {
            settle = resolve;
        });

        page.setClock(700);
        const pending = page.window.standaloneApi.localFetch({ url: BOOTSTRAP_URL });

        // Still in flight: the request has a start and no end, and that is what the table says.
        const inFlight = reportOf(page, phases);
        const pendingRequest = fetchesOf(inFlight)[0];
        assert.equal(pendingRequest.startMs, 700, 'the start is the page clock at the moment of the call');
        assert.equal(Number.isFinite(pendingRequest.endMs), false,
            'a request nobody has answered yet must have no end: a borrowed end is an invented number');
        assert.equal(pendingRequest.outcome, 'pending');
        assert.match(fetchLinesOf(inFlight)[0].line, / end=none status=none outcome=pending$/,
            'the line says `none` where it has no answer, so a reader never subtracts from a zero');

        page.setClock(1240);
        settle({ status: 200, ok: true });
        await pending;

        const answered = reportOf(page, phases);
        const answeredRequest = fetchesOf(answered)[0];
        assert.equal(answeredRequest.endMs, 1240,
            'the end is the page clock at the moment the promise settled');
        assert.equal(answeredRequest.status, 200, 'the answer\'s status is what the record carries');
        assert.equal(answeredRequest.outcome, 'ok');
    } finally {
        view.destroy();
    }
});

// ---------------------------------------------------------------------------------------------------
// 2. `db-open`: the bootstrap answer, and nothing that merely looks like it.
// ---------------------------------------------------------------------------------------------------

test('DoD 2/3: the bootstrap answer is `db-open`, and the two spans come off the line set', async () => {
    const phases = await loadModule('db-open');
    const page = makePage();
    const view = phases.install({ window: page.window, document: page.document, now: () => page.now() });
    try {
        // Upstream's order, which is the only order that happens on the phone: the whole file is a
        // <head> module, so it runs BEFORE `main.ts` assigns `window.standaloneApi`, and `localFetch`
        // is assigned later still, inside the leader election's callback.
        const api = { restore: {}, backup: {} };
        page.window.standaloneApi = api;
        let settle = () => {};
        api.localFetch = () => new Promise((resolve) => {
            settle = resolve;
        });

        page.setClock(620);
        const bootstrapping = api.localFetch({ url: BOOTSTRAP_URL });
        page.setClock(1290);
        settle({ status: 200, ok: true });
        await bootstrapping;

        // The rest of the boot, on the same clock: upstream's device class, the first tree row and the
        // splash going away, so the only phase still absent is the one the page cannot see.
        page.setClock(1740);
        page.setBodyClass('mobile');
        page.flush();
        page.fire('DOMContentLoaded');
        page.addRow();
        page.hideSplash();
        page.flush();

        const answer = reportOf(page, phases);

        assert.equal(msOf(answer, 'db-open'), 1290,
            'db-open is the moment the bootstrap request was answered - the moment the worker behind ' +
            '`standaloneApi.localFetch` has finished starting up. It is not the moment the request was ' +
            'made, and it is not body-mobile, which upstream sets later');
        assert.equal(lineOf(answer, 'db-open').includes('state=absent'), false,
            'db-open must no longer be absent once the answer was observed - that is the whole task');

        // The two spans DoD 3 asks for, each read off the lines rather than from the fake page.
        const loadEnd = msOf(answer, 'load-end');
        const dbOpen = msOf(answer, 'db-open');
        const bodyMobile = msOf(answer, 'body-mobile');
        assert.equal(loadEnd, 480.8, 'load-end is the fake navigation entry\'s loadEventEnd, one decimal');
        assert.equal(bodyMobile, 1740);
        assert.equal(Number((dbOpen - loadEnd).toFixed(1)), 809.2,
            '`load-end -> db-open` is the stretch in which the page asked the worker and waited');
        assert.equal(Number((bodyMobile - dbOpen).toFixed(1)), 450,
            '`db-open -> body-mobile` is what upstream spends after the database is up');

        // The chain is still whole, and the summary counts a phase that is no longer absent.
        assert.equal(answer.v, 1, 'a reader that meets another version must refuse the answer');
        assert.match(answer.lines[answer.lines.length - 1], / summary phases=9\/10 absent=1 /,
            'nine of the ten phases now have a moment; `upstream-mounted` is the one still honestly absent');
    } finally {
        view.destroy();
    }
});

test('DoD 2: another request that merely looks like the bootstrap is not a substitute', async () => {
    const phases = await loadModule('no-substitute');
    const page = makePage();
    const view = phases.install({ window: page.window, document: page.document, now: () => page.now() });
    try {
        page.window.standaloneApi = { restore: {}, backup: {} };
        page.window.standaloneApi.localFetch = (request) => Promise.resolve({ status: 200, ok: true });

        page.setClock(800);
        await page.window.standaloneApi.localFetch({ url: 'http://127.0.0.1:19281/api/notes?search=x' });

        const answer = reportOf(page, phases);
        const requests = fetchesOf(answer);
        assert.equal(requests.length, 1, 'the request itself was recorded');
        assert.equal(requests[0].url, '/api/notes?search=x');
        assert.match(lineOf(answer, 'db-open'), / phase=db-open state=absent reason=no-bootstrap-request$/,
            'an `/api` answer is not the database opening: borrowing it would put a number in the ' +
            'report that nothing measured (code map G-01)');
        assert.equal(answer.lines.some((line) => line.includes(' phase=db-open ms=')), false);
    } finally {
        view.destroy();
    }
});

test('DoD 2: a layer that cannot be reached comes back absent, naming the step that broke', async () => {
    const phases = await loadModule('absent-reasons');

    // (a) the page never publishes `window.standaloneApi` at all.
    const a = makePage();
    const viewA = phases.install({ window: a.window, document: a.document, now: () => a.now() });
    try {
        a.setClock(900);
        assert.match(lineOf(reportOf(a, phases), 'db-open'),
            / phase=db-open state=absent reason=no-standalone-api$/,
            'without the object there is no layer to observe, and the report must say which step broke ' +
            'rather than "not-observable" for every cause alike');
    } finally {
        viewA.destroy();
    }

    // (b) the object is there, but the tab never became the one that owns the database.
    const b = makePage();
    const viewB = phases.install({ window: b.window, document: b.document, now: () => b.now() });
    try {
        b.setClock(900);
        b.window.standaloneApi = { restore: {}, backup: {} };
        assert.match(lineOf(reportOf(b, phases), 'db-open'),
            / phase=db-open state=absent reason=no-local-fetch$/,
            'a follower tab has the object and no `localFetch`: that is a different fact from (a), ' +
            'and the report has to be able to tell them apart');
    } finally {
        viewB.destroy();
    }

    // (c) the request was made, and the worker refused it.
    const c = makePage();
    const viewC = phases.install({ window: c.window, document: c.document, now: () => c.now() });
    try {
        c.setClock(900);
        c.window.standaloneApi = { restore: {}, backup: {} };
        c.window.standaloneApi.localFetch = () => Promise.reject(new Error('the worker died mid-boot'));
        const rejected = c.window.standaloneApi.localFetch({ url: BOOTSTRAP_URL });
        await assert.rejects(rejected, /worker died/,
            'the caller still sees the rejection: the observer must not swallow it');
        assert.match(lineOf(reportOf(c, phases), 'db-open'),
            / phase=db-open state=absent reason=bootstrap-failed$/,
            'a refused bootstrap is not a database that opened');
    } finally {
        viewC.destroy();
    }
});

// ---------------------------------------------------------------------------------------------------
// 3. The wiring: two assignments caught without a poll, and the window left as upstream expects.
// ---------------------------------------------------------------------------------------------------

test('DoD 1: both assignments are caught without a poll, and `window` is left as upstream expects', async () => {
    const phases = await loadModule('wiring');
    const page = makePage();
    const view = phases.install({ window: page.window, document: page.document, now: () => page.now() });
    try {
        // Before upstream's entry script runs, the page has no `standaloneApi` at all. The recorder may
        // listen for it, but it must not make it look present to anything that enumerates `window`.
        assert.deepEqual(Object.keys(page.window).filter((key) => key === 'standaloneApi'), [],
            'a recorder that adds an enumerable `standaloneApi` before upstream does makes the object ' +
            'look published when it is not');

        const api = { restore: {}, backup: {} };
        page.window.standaloneApi = api;
        const descriptor = Object.getOwnPropertyDescriptor(page.window, 'standaloneApi');
        assert.equal(descriptor.value, api,
            'once upstream assigns it, `window.standaloneApi` must be the object itself, as a plain ' +
            'data property: anything else changes what the client reads');
        assert.equal(descriptor.writable, true, 'upstream assigns it once and expects a writable slot');
        assert.equal(descriptor.enumerable, true, 'exactly what `window.standaloneApi = x` would create');

        let calls = 0;
        const original = () => {
            calls++;
            return Promise.resolve({ status: 200, ok: true });
        };
        api.localFetch = original;
        page.setClock(1200);

        const returned = api.localFetch({ url: BOOTSTRAP_URL });
        assert.equal(calls, 1, 'the call reached the original synchronously: no await was inserted before it');
        await returned;

        const answer = reportOf(page, phases);
        assert.equal(fetchesOf(answer).length, 1,
            '`localFetch` was assigned AFTER the recorder was installed (the order the phone really ' +
            'has); missing it here means the device run would report `db-open` absent for a reason ' +
            'that only exists in the test');
        assert.equal(msOf(answer, 'db-open') > 0, true, 'and the phase was marked');
    } finally {
        view.destroy();
    }

    assert.equal(phases.PAGE_PHASES_GLOBAL in page.window, false,
        'destroy() must remove the handle it published, as it did before this task');
});

test('DoD 1: destroy() unwraps what it wrapped, so the observer can be taken off again', async () => {
    const phases = await loadModule('teardown');
    const page = makePage();
    const view = phases.install({ window: page.window, document: page.document, now: () => page.now() });
    page.window.standaloneApi = { restore: {}, backup: {} };
    const original = () => Promise.resolve({ status: 200, ok: true });
    page.window.standaloneApi.localFetch = original;
    assert.notEqual(page.window.standaloneApi.localFetch, original,
        'while installed, the property must answer the observed function');

    view.destroy();
    assert.equal(page.window.standaloneApi.localFetch, original,
        'after destroy() the property must answer exactly the function upstream assigned, so nothing ' +
        'of this recording is left in the page');
});

// ---------------------------------------------------------------------------------------------------
// 4. The source: no waiting primitive, and the observation is really in the file.
// ---------------------------------------------------------------------------------------------------

test('DoD 1: the file waits for nothing - no timer, no interval, no sleep, no unbounded frame chain', () => {
    // A block comment is blanked but its line breaks are kept, so a line number printed by one of the
    // messages below is a line number in `95-page-phases.js` and not one in a copy that lost them.
    const source = readFileSync(OVERLAY_PATH, 'utf8')
        .replace(/\/\*[\s\S]*?\*\//g, (comment) => comment.replace(/[^\n]/g, ' '))
        .replace(/(^|[^:\\])\/\/.*$/gm, '$1');

    // The positive half, so this case goes red when the observation is missing rather than passing on
    // a file that does nothing.
    assert.equal(source.includes("'[MEASURE-FETCH]'"), true,
        'the file must carry the request marker: without it the per-request start/end cannot be read ' +
        'out of hilog at all');
    assert.equal(/defineProperty/.test(source), true,
        'the file must take hold of `standaloneApi.localFetch` through a property definition: the ' +
        'object does not exist yet when a <head> module runs, and polling for it is exactly what this ' +
        'task forbids');

    for (const forbidden of ['setTimeout', 'setInterval', 'sleep(', 'setImmediate']) {
        assert.equal(source.includes(forbidden), false,
            'the page-side recorder must not call ' + forbidden + '. Waiting for a layer to appear is ' +
            'observing a boot that was changed to be observable (PRD 不在范围内 3)');
    }
    assert.equal(/\basync\b/.test(source), false,
        'no function here may be `async`: an async wrapper returns a different promise from the one ' +
        'the caller would have got, and that is a change to the thing being measured');

    // `requestAnimationFrame` used to be on that list and is not any more - not because the boot may now
    // wait, but because the first frame after a resume cannot be known any other way (T-57
    // `Corrections` in `docs/tasks/tasks.md`, Q-02 decision A, CRD 0001 item 4). What stays forbidden is
    // an UNBOUNDED chain: more than two literal call sites in the file, or a call site standing inside a
    // loop. A call site in a loop re-asks for a frame every frame, which is a loop dressed as a wait.
    //
    // What this reads is the literal call, `requestAnimationFrame(`. A chain spelled through a captured
    // reference is not counted here, so the number of frames ONE resume really asks for is driven
    // instead by case `T-57-04` of this round, on a fake page whose frame queue never runs dry.
    const frames = frameCallSites(source);
    assert.equal(frames.length <= 2, true,
        'the file asks for an animation frame from ' + frames.length + ' place(s) (' +
        frames.map((site) => 'line ' + site.line).join(', ') + '). The resume path needs one chain of at ' +
        'most two frames; a third call site is a second chain, and whoever reads the first one would ' +
        'not see it');
    for (const site of frames) {
        assert.equal(/\bfor\s*\(/.test(site.body), false,
            'the frame asked for on line ' + site.line + ' sits in a function body that also holds a ' +
            '`for (`: a frame request inside a loop re-arms itself every frame, and a boot that waits ' +
            'until somebody stops it is a boot that was changed to be observable');
        assert.equal(/\bwhile\s*\(/.test(site.body), false,
            'the frame asked for on line ' + site.line + ' sits in a function body that also holds a ' +
            '`while (`: a frame request inside a loop re-arms itself every frame, and a boot that waits ' +
            'until somebody stops it is a boot that was changed to be observable');
    }
});

// ---------------------------------------------------------------------------------------------------
// Reading the source: where a frame is asked for, and what encloses that line.
// ---------------------------------------------------------------------------------------------------

/**
 * The de-commented source with every string and template literal blanked out, at the same length, so an
 * index into the result is an index into the original. A `{` inside a message then cannot unbalance the
 * brace scan below, a `for (` inside a message is not a loop, and a call spelled inside a message is not
 * a call site. A regular-expression literal is not blanked - the file's own patterns are plain and every
 * bracket in them is balanced, so they leave the scan as they found it.
 *
 * A template literal is blanked except for its `${ ... }` holes, which are code again and are walked as
 * code, because this file's messages are templates and a hole can hold anything.
 */
function withoutLiterals(source) {
    const out = source.split('');
    const blank = (from, to) => {
        for (let i = from; i < to && i < out.length; i++) {
            if (out[i] !== '\n' && out[i] !== '\r') {
                out[i] = ' ';
            }
        }
    };
    // `literal: false` is code; `literal: '<quote>'` is the body of a literal. A template literal pushes
    // code back on top of itself at every `${`, so this has to be a stack and not one flag.
    const stack = [{ literal: false, depth: 0 }];
    let i = 0;
    while (i < source.length) {
        const top = stack[stack.length - 1];
        const ch = source[i];
        if (top.literal === false) {
            if (ch === "'" || ch === '"' || ch === '`') {
                stack.push({ literal: ch });
                blank(i, i + 1);
                i += 1;
            } else if (ch === '{') {
                top.depth += 1;
                i += 1;
            } else if (ch === '}') {
                if (top.depth === 0 && stack.length > 1) {
                    // The `}` that ends a `${ ... }` hole: it is the template's own text, not a brace.
                    blank(i, i + 1);
                    stack.pop();
                } else if (top.depth > 0) {
                    top.depth -= 1;
                }
                i += 1;
            } else {
                i += 1;
            }
            continue;
        }
        if (ch === '\\') {
            blank(i, i + 2);
            i += 2;
        } else if (top.literal === '`' && ch === '$' && source[i + 1] === '{') {
            blank(i, i + 2);
            stack.push({ literal: false, depth: 0 });
            i += 2;
        } else if (ch === top.literal) {
            blank(i, i + 1);
            stack.pop();
            i += 1;
        } else {
            blank(i, i + 1);
            i += 1;
        }
    }
    return out.join('');
}

/**
 * Every literal `requestAnimationFrame(` call site in a de-commented source, oldest first, each with the
 * body of the innermost function that encloses it.
 */
function frameCallSites(source) {
    const code = withoutLiterals(source);
    const needle = 'requestAnimationFrame(';
    const sites = [];
    for (let at = code.indexOf(needle); at >= 0; at = code.indexOf(needle, at + 1)) {
        sites.push({
            line: code.slice(0, at).split('\n').length,
            body: enclosingFunctionBody(code, at)
        });
    }
    return sites;
}

/** The body of the innermost function that encloses `at`, or `''` when no function does. */
function enclosingFunctionBody(code, at) {
    let block = blockAround(code, at);
    while (block !== null) {
        // Walking outward past every block that is not a function body is what makes this the innermost
        // FUNCTION body rather than the innermost block: `if (x) {`, `for (...) {` and `try {` are
        // stepped over, so the loop an `if` sits in is still seen.
        if (looksLikeFunctionHeader(code.slice(statementStart(code, block.open), block.open))) {
            return code.slice(block.open + 1, block.close);
        }
        block = blockAround(code, block.open);
    }
    return '';
}

/** Where the statement holding the `{` at `open` begins: the nearest `;`, `{` or `}` before it. */
function statementStart(code, open) {
    let at = open - 1;
    while (at >= 0 && ';{}'.indexOf(code[at]) < 0) {
        at -= 1;
    }
    return at + 1;
}

/** Whether the text in front of a `{` reads like the head of a function. */
function looksLikeFunctionHeader(head) {
    const text = head.trim();
    if (/=>$/.test(text) || /\bfunction\b[^(]*\([^()]*\)$/.test(text)) {
        return true;
    }
    // A method shorthand - `step() {` inside an object or a class - has no keyword at all, which is why
    // the block keywords have to be named instead of recognised by shape.
    const method = /^([A-Za-z_$][\w$]*)\s*\([^()]*\)$/.exec(text);
    return method !== null &&
        /^(if|for|while|switch|catch|with|do|else|try|finally|function)$/.test(method[1]) === false;
}

/** `{ open, close }` of the innermost brace block that encloses `at`, or `null` at the top level. */
function blockAround(code, at) {
    let depth = 0;
    for (let i = at - 1; i >= 0; i--) {
        if (code[i] === '}') {
            depth += 1;
        } else if (code[i] === '{') {
            if (depth === 0) {
                return { open: i, close: closingBrace(code, i) };
            }
            depth -= 1;
        }
    }
    return null;
}

/** The index of the `}` that closes the `{` at `open`; the end of the source when they do not balance. */
function closingBrace(code, open) {
    let depth = 0;
    for (let i = open; i < code.length; i++) {
        if (code[i] === '{') {
            depth += 1;
        } else if (code[i] === '}') {
            depth -= 1;
            if (depth === 0) {
                return i;
            }
        }
    }
    return code.length;
}

// ---------------------------------------------------------------------------------------------------
// The fake page. It fakes the browser, never the overlay: the module under test runs unmodified.
// ---------------------------------------------------------------------------------------------------

function makePage() {
    let clock = 100;
    const observers = [];

    /** One DOM node, with the two things the recorder asks a node: `matches` and `querySelector`. */
    function node(className) {
        return {
            className,
            matches: (selector) => selector === '.' + className,
            querySelector: () => null
        };
    }

    const splash = node('splash');
    splash.classList = {
        contains: (name) => String(splash.className).split(' ').includes(name)
    };

    const body = node('body');
    body.classList = {
        contains: (name) => String(body.className).split(' ').includes(name)
    };

    const listeners = new Map();
    const document = {
        readyState: 'interactive',
        body,
        documentElement: node('html'),
        getElementById: (id) => (id === 'splash' ? splash : null),
        addEventListener(type, fn) {
            listeners.set(type, fn);
        },
        querySelector: () => null
    };

    class FakeObserver {
        constructor(callback) {
            this.callback = callback;
            this.disconnected = false;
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
            if (this.callback.length !== 0) {
                this.callback(records, this);
            } else {
                this.callback();
            }
        }
    }

    const window = {
        document,
        MutationObserver: FakeObserver,
        performance: {
            now: () => clock,
            getEntriesByType(type) {
                if (type === 'paint') {
                    return [
                        { name: 'first-paint', startTime: 210.5 },
                        { name: 'first-contentful-paint', startTime: 240.25 }
                    ];
                }
                if (type === 'navigation') {
                    return [{ name: 'navigation', loadEventEnd: 480.75 }];
                }
                return [];
            }
        }
    };

    return {
        window,
        document,
        observers,
        now: () => clock,
        setClock(value) {
            clock = value;
        },
        fire(type) {
            const fn = listeners.get(type);
            if (typeof fn === 'function') {
                fn({ type });
            }
        },
        setBodyClass(value) {
            body.className = 'body ' + value;
        },
        addRow() {
            const row = node('tn-tree-row');
            for (const observer of observers) {
                observer.fire([{ type: 'childList', addedNodes: [row], target: document.documentElement }]);
            }
        },
        hideSplash() {
            splash.className = 'splash splash-hidden';
            for (const observer of observers) {
                observer.fire([{ type: 'attributes', attributeName: 'class', target: splash }]);
            }
        },
        flush() {
            for (const observer of observers) {
                observer.fire([{ type: 'attributes', attributeName: 'class', target: observer.target }]);
            }
        }
    };
}
