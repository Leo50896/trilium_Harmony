// Task: T-57 (job `resume-chunks` / M1) - the frame chain a resume waits on is BOUNDED.
//
// Traceability: `docs/tasks/tasks.md` v5, T-57's DoD items 2 and 6:
//   2. on `hidden -> visible` the page records `visibleAt`, then waits for AT MOST TWO frames through
//      ONE `requestAnimationFrame` chain - no loop, no `setTimeout`, no `setInterval` - and records the
//      first of them as `firstFrameAt`;
//   6. nothing the user can see changes: no DOM write, no splash, no timer, NO FRAME LOOP. The
//      "no frame loop" half is what this file weighs; the DOM half is `case-01`'s.
//
// What this file proves, in one line: the chain asks for a frame a FIXED number of times - two - and a
// browser that hands back a frame for every request (or only one, before the page goes hidden again)
// cannot make it ask for a third.
//
// Why the count and not just the line: `frame=2` in the line is a number the page writes about itself,
// so a chain that asked for forty frames and stopped writing at the second one would still print
// `frame=2`. The number that says "this is not a loop" is how many times `requestAnimationFrame` was
// CALLED, and no line carries it. So the fake browser below counts those calls, and this file asserts
// the count exactly - not "at most two", which a chain that asks twice per frame would also satisfy.
//
// The two frame sources this file drives:
//
//   A. "scheduling IS the callback": every `requestAnimationFrame` runs its callback on the spot, one
//      frame later on the page clock, forever. This is the page that always gives a frame - the worst
//      case for a chain whose bound is a `return` after the last frame instead of before the next ask.
//      Expected on the current tree: two requests, two callbacks, one line, `frame=2`, `firstFrameAt` =
//      the clock at the FIRST callback.
//   B. "one frame, then the user leaves again": exactly one callback is delivered, then `hidden`
//      arrives before the second frame. Expected: still exactly one line, `frame` <= 2 (and, because a
//      frame really did arrive, a number rather than `absent`), a `reason=` only if the line carries
//      one and then only `no-frame-before-hidden`, and no more than two requests in total - the third
//      never comes, even after the leftover frame is pumped.
//
// What this file does NOT prove, said here so nobody reads it as more:
//   - it does not prove the real ArkWeb delivers those two callbacks, or that it pauses them while the
//     page is hidden. The frame source here is a model written by this case; the device evidence
//     (`docs/evidence/resume-chunks/resume-*.txt`, five runs with `frame=2`) is the only witness for
//     the real scheduler;
//   - it does not prove what a THIRD frame would have measured, because the case is built to make a
//     third request visible as a failure, not to exercise one;
//   - it does not prove the line is written on a device at all: `T-57-02` (one line, its fields) and
//     `T-57-03` (navStart) judge the line's shape, `T-57-05` judges the five device runs.
//
// `QA_T57_OVERLAY` points this case at a copy of the overlay. That is how the red run recorded in the
// job folder's `red-T-57-04.md` raises `RESUME_MAX_FRAMES` to 3 inside a throwaway copy under %TEMP%
// instead of editing this repository to show a red: a red is only worth something if somebody saw it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, '..', '..');

/** The page side under test: the resume listener and the frame chain after it. */
const OVERLAY = process.env.QA_T57_OVERLAY ||
    join(repoRoot, 'compatibility', 'overlay', 'standalone', '95-page-phases.js');

/** The page the host asks about, WITH the query the shell really loads it under. */
const PAGE_WITH_QUERY = 'http://127.0.0.1:19281/index.html?mobile';

/** What `page=` must carry: origin plus path, query dropped - the same `pageOf()` the host applies. */
const PAGE = 'http://127.0.0.1:19281/index.html';

/** The page clock's zero, in epoch form: one page load, one of these. */
const NAV_START = 1764138000000;

/** One frame at 60 Hz: how far the fake browser moves the page clock per callback. */
const FRAME_MS = 16.7;

/** The resume under test starts at this page clock (the `visible` half of the transition). */
const VISIBLE_AT = 812.4;

/** The clock at the first frame of scenario A: one frame after the transition. */
const FIRST_FRAME_AT = Math.round((VISIBLE_AT + FRAME_MS) * 10) / 10;

/** The clock at the second frame of scenario A. */
const SECOND_FRAME_AT = Math.round((VISIBLE_AT + FRAME_MS * 2) * 10) / 10;

/** The most frames one resume may wait for: DoD 2's bound, and the number the line's `frame=` tops out at. */
const MAX_FRAMES = 2;

/**
 * How many frame requests the "answers everything" source will still answer synchronously.
 *
 * Without a ceiling, a chain with no bound would recurse until the stack blows, and the case would
 * report "Maximum call stack size exceeded" - a stack trace instead of the one number that matters.
 * With it, the runaway chain unwinds and the assertion says "asked for 13 frames, expected 2".
 */
const FRAME_CEILING = 12;

/** One fresh module instance per case, so no case depends on the order another one ran in. */
async function loadOverlay(tag) {
    assert.equal(existsSync(OVERLAY), true,
        'the page side is missing: ' + OVERLAY + '. Without it nothing listens for a resume at all');
    return import(pathToFileURL(OVERLAY).href + '?case=' + tag);
}

/** The fields of one `k=v` line, as an object. */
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

/** One millisecond written the way the page writes it: one decimal, no exponent. */
function msText(value) {
    return (Math.round(value * 10) / 10).toFixed(1);
}

/**
 * A page good enough for `install()`, plus the three instruments this case needs:
 *
 *   - `frameRequests` - how many times the page called `requestAnimationFrame`. This is the count no
 *     line carries, and the whole subject of the file.
 *   - `deliveries` - the page clock at each frame callback, in order, so "which callback was the
 *     first" can be answered from the browser's side rather than from the line.
 *   - `timerCalls` - `setTimeout` / `setInterval` calls. DoD 2 forbids both on this path; a fake page
 *     that did not offer them could not tell "the page never used a timer" from "the page threw".
 *
 * `frames: 'immediate'` is the page that always gives a frame (scenario A); the default `'queued'`
 * hands callbacks to `deliverFrame()`, so the case decides exactly how many frames come (scenario B).
 */
function makePage(options = {}) {
    let clock = 100;
    let visible = 'visible';
    let frameRequests = 0;
    let setTimeoutCalls = 0;
    let setIntervalCalls = 0;
    /** The clock at each frame callback, in order. */
    const deliveries = [];
    /** Callbacks waiting for a frame, in `queued` mode. */
    const queued = [];
    /** Every line the page logged, in order. */
    const lines = [];
    /** The number of frames that had been delivered when the resume line was written. */
    let framesAtWrite = -1;
    const listeners = new Map();
    const observers = [];

    const status = { nodeType: 1, firstChild: null, textContent: '' };
    const splash = { className: 'splash' };
    splash.classList = { contains: () => false };
    const body = { className: 'body' };
    body.classList = { contains: () => false };
    const root = { matches: () => false, querySelector: () => null };

    const document = {
        readyState: 'interactive',
        body,
        documentElement: root,
        get visibilityState() {
            return visible;
        },
        hidden: false,
        getElementById: (id) => {
            if (id === 'splash-status') {
                return status;
            }
            return id === 'splash' ? splash : null;
        },
        addEventListener(type, listener) {
            const list = listeners.get(type) || [];
            list.push(listener);
            listeners.set(type, list);
        },
        removeEventListener(type, listener) {
            const list = listeners.get(type) || [];
            const at = list.indexOf(listener);
            if (at >= 0) {
                list.splice(at, 1);
            }
            listeners.set(type, list);
        },
        querySelector: () => null
    };

    class FakeObserver {
        constructor(callback) {
            this.callback = callback;
            observers.push(this);
        }

        observe() {
        }

        disconnect() {
        }
    }

    /** One frame: the clock moves by one frame and every waiting callback runs. */
    function runFrame(batch) {
        clock = Math.round((clock + FRAME_MS) * 10) / 10;
        deliveries.push(clock);
        for (const callback of batch) {
            callback(clock);
        }
    }

    const window = {
        document,
        MutationObserver: FakeObserver,
        location: { href: PAGE_WITH_QUERY },
        console: {
            log: (...args) => {
                const line = args.map((arg) => String(arg)).join(' ');
                if (framesAtWrite < 0 && line.startsWith('[MEASURE-RESUME] ')) {
                    framesAtWrite = deliveries.length;
                }
                lines.push(line);
            }
        },
        performance: {
            now: () => clock,
            timeOrigin: NAV_START,
            getEntriesByType: () => []
        },
        // DoD 2 forbids both on this path. They are counted, never fired: a timer that fired would
        // move the measurement off the frame chain and the case would be judging a different page.
        setTimeout: () => {
            setTimeoutCalls++;
            return setTimeoutCalls;
        },
        setInterval: () => {
            setIntervalCalls++;
            return setIntervalCalls;
        }
    };

    if (options.frames === 'immediate') {
        window.requestAnimationFrame = (callback) => {
            frameRequests++;
            if (frameRequests > FRAME_CEILING) {
                // A chain with no bound: stop feeding it so the assertion reports a number, not a
                // stack overflow. Everything up to here WAS answered, which is what makes the count
                // a fact about the page and not about this fake.
                return frameRequests;
            }
            runFrame([callback]);
            return frameRequests;
        };
    } else {
        window.requestAnimationFrame = (callback) => {
            frameRequests++;
            queued.push(callback);
            return frameRequests;
        };
    }

    return {
        window,
        document,
        get frameRequests() {
            return frameRequests;
        },
        /** The clock at each frame callback, in order: the browser's side of "which frame came first". */
        get deliveries() {
            return deliveries.slice();
        },
        get setTimeoutCalls() {
            return setTimeoutCalls;
        },
        get setIntervalCalls() {
            return setIntervalCalls;
        },
        /** How many frames had come when the resume line was written; -1 before it is written. */
        get framesAtWrite() {
            return framesAtWrite;
        },
        /** Every line the page logged, in order. */
        get lines() {
            return lines.slice();
        },
        resumeLines() {
            return lines.filter((line) => line.startsWith('[MEASURE-RESUME] '));
        },
        now: () => clock,
        setClock(value) {
            clock = value;
        },
        /** The app went to the background: the browser flips the state and fires one event. */
        hide() {
            visible = 'hidden';
            document.hidden = true;
            for (const listener of (listeners.get('visibilitychange') || []).slice()) {
                listener({ type: 'visibilitychange' });
            }
        },
        /** The app came back: the browser flips the state and fires one event. */
        show() {
            visible = 'visible';
            document.hidden = false;
            for (const listener of (listeners.get('visibilitychange') || []).slice()) {
                listener({ type: 'visibilitychange' });
            }
        },
        /** Callbacks asked for but not yet delivered. */
        queuedCount() {
            return queued.length;
        },
        /** The browser's next frame: every queued callback runs once. Returns how many ran. */
        deliverFrame() {
            const batch = queued.splice(0, queued.length);
            if (batch.length === 0) {
                return 0;
            }
            runFrame(batch);
            return batch.length;
        },
        /** Deliver frames until nothing is queued, with a ceiling so a loop is a failure, not a hang. */
        pump(ceiling = 6) {
            let ran = 0;
            while (ran < ceiling) {
                const one = this.deliverFrame();
                if (one === 0) {
                    break;
                }
                ran += one;
            }
            return ran;
        }
    };
}

/** One installed page side over one fake page, torn down whatever the case does. */
async function withPage(tag, options, body) {
    const page = await loadOverlay(tag);
    const fake = makePage(options);
    const view = page.install({ window: fake.window, document: fake.document, now: () => fake.now() });
    try {
        return await body({ page, fake, view });
    } finally {
        view.destroy();
    }
}

// ---------------------------------------------------------------------------------------------------
// A. The page that gives a frame for every request: exactly two requests, and the third never comes.
//    DoD 2 + DoD 6 (no frame loop).
// ---------------------------------------------------------------------------------------------------

test('DoD 2, 6: on a page that answers every frame request, one resume asks for exactly two - the third never comes', async () => {
    // The bound is not read off the module here on purpose: `MAX_FRAMES` below is this case's reading
    // of DoD 2's "at most two", and `case-01`'s DoD 6 test pins the published `RESUME_MAX_FRAMES`.
    // Judging the count against the module's own constant would let a chain that raised the constant
    // and obeyed it pass a case whose subject is the number in the document.
    await withPage('always-a-frame', { frames: 'immediate' }, ({ fake }) => {
        fake.setClock(500);
        fake.hide();
        // The resume. Every requestAnimationFrame below runs its callback on the spot, so a chain
        // that re-armed itself without a bound would keep going right here.
        fake.setClock(VISIBLE_AT);
        fake.show();

        // The count first, and before the line, because the count is the subject: on this page a chain
        // with no bound never stops asking, so "no line was written" would be a weaker way to say it.
        assert.equal(fake.frameRequests, MAX_FRAMES,
            'the page asked for ' + fake.frameRequests + ' frame(s) on a page that hands back a frame ' +
            'for every request. DoD 2 allows exactly ' + MAX_FRAMES + ' - one chain, one frame per ' +
            'link, and the bound checked BEFORE the next request. A chain that asks for a third frame ' +
            'is a resume that keeps the page drawing for a measurement, which is the frame loop DoD 6 ' +
            'forbids (and the reason five earlier cases outlaw requestAnimationFrame on the boot path)');

        // The premise, stated right after the judgement: this fake answered every request it was
        // given. Without it "asked twice" could mean "asked ten times and was fed twice".
        assert.equal(fake.deliveries.length, fake.frameRequests,
            'this fake was supposed to answer every frame request, and did not: ' +
            fake.frameRequests + ' request(s), ' + fake.deliveries.length + ' callback(s). The count ' +
            'above would then be about a page that was starved, not about a chain that is bounded');

        assert.equal(fake.deliveries.length, MAX_FRAMES,
            'the browser ran ' + fake.deliveries.length + ' frame callback(s) for one resume: expected ' +
            'exactly ' + MAX_FRAMES + ', matching the ' + fake.frameRequests + ' request(s)');

        const lines = fake.resumeLines();
        assert.equal(lines.length, 1,
            'one resume writes one line. Found ' + lines.length + ': ' + lines.join(' | ') +
            '. A frame chain that wrote once per frame would put several lines into a table that ' +
            'counts resumes');

        const fields = fieldsOf(lines[0]);
        assert.equal(fields.frame, String(MAX_FRAMES),
            'frame= is how many frames the chain waited, and this page gave one per request, so it ' +
            'must be ' + MAX_FRAMES + ': got ' + fields.frame + ' in ' + lines[0]);
        assert.equal(Number(fields.frame), fake.framesAtWrite,
            'the line was written after ' + fake.framesAtWrite + ' frame(s) had come, but says ' +
            'frame=' + fields.frame + ': ' + lines[0]);
        assert.equal(fields.visibleAt, msText(VISIBLE_AT),
            'visibleAt= is the page clock at the visible half of the transition: ' + lines[0]);
        assert.equal(fields.page, PAGE,
            'page= is origin plus path with the query dropped, so this line can be read beside the ' +
            'phase lines of the same load: ' + lines[0]);
        assert.equal(fields.firstFrameAt, msText(FIRST_FRAME_AT),
            'firstFrameAt= is the page clock at the FIRST frame after visible (' +
            msText(FIRST_FRAME_AT) + '), not the one the chain stopped at (' + msText(SECOND_FRAME_AT) +
            ') and not the moment the line was written: ' + lines[0]);
        assert.notEqual(fields.firstFrameAt, msText(SECOND_FRAME_AT),
            'firstFrameAt= carries the second frame\'s moment, so the first one was overwritten on ' +
            'the way: ' + lines[0]);
        assert.equal(fields.reason, undefined,
            'a resume whose two moments were both taken carries no reason=: ' + lines[0]);

        // DoD 2, second half: no timers. A resume measured after a timer is a resume that was changed
        // in order to be measurable.
        assert.equal(fake.setTimeoutCalls, 0,
            'the resume path called setTimeout ' + fake.setTimeoutCalls + ' time(s). DoD 2 allows one ' +
            'requestAnimationFrame chain and no timer at all');
        assert.equal(fake.setIntervalCalls, 0,
            'the resume path called setInterval ' + fake.setIntervalCalls + ' time(s). An interval is ' +
            'a loop by construction, and DoD 6 forbids it on this path');

        // Nothing is left in flight: a page that still had a callback queued would ask again on the
        // next frame, which is exactly the loop this case is about.
        const requestsAtLine = fake.frameRequests;
        fake.pump();
        assert.equal(fake.frameRequests, requestsAtLine,
            'a frame request appeared after the line was already written (' + requestsAtLine + ' -> ' +
            fake.frameRequests + '): the chain outlived the measurement it belongs to');
        assert.equal(fake.resumeLines().length, 1,
            'a frame delivered after the line wrote a second line: ' + fake.resumeLines().join(' | '));
    });
});

// ---------------------------------------------------------------------------------------------------
// B. One frame, then the page goes hidden again: still one line, `frame` <= 2, no third request.
//    DoD 2's "at most two", reached from below.
// ---------------------------------------------------------------------------------------------------

test('DoD 2, 6: one frame and then hidden again still writes exactly one line, frame<=2, and asks for no third frame', async () => {
    await withPage('one-frame-then-hidden', {}, ({ fake }) => {
        fake.setClock(500);
        fake.hide();
        fake.setClock(VISIBLE_AT);
        fake.show();

        // The resume armed its chain: one request, nothing delivered yet.
        assert.equal(fake.frameRequests, 1,
            'a resume asks for its first frame once. Found ' + fake.frameRequests + ' request(s) ' +
            'right after the transition');
        assert.equal(fake.queuedCount(), 1,
            'the fake browser should be holding exactly one callback until it is told to run a frame');

        // The browser runs ONE frame - and then the user leaves again before the next one.
        const delivered = fake.deliverFrame();
        assert.equal(delivered, 1,
            'the fake browser delivered ' + delivered + ' callback(s) instead of the one frame this ' +
            'half is about');
        assert.equal(fake.deliveries.length, 1,
            'exactly one frame must have come before the page is hidden: ' + fake.deliveries.length +
            ' came');

        // What the chain asked for after that first frame is allowed to be the second - and nothing
        // more. Measured now, before `hidden`, because the bound is about what the page asks for
        // while it still thinks it is waiting.
        const requestsBeforeHidden = fake.frameRequests;
        assert.equal(requestsBeforeHidden <= MAX_FRAMES, true,
            'after one frame the page had already asked for ' + requestsBeforeHidden + ' frame(s). ' +
            'DoD 2 allows at most ' + MAX_FRAMES + ' in total, so by this point there is room for one ' +
            'more request and no more: a third request here is a chain with no bound at all');

        fake.setClock(820.2);
        fake.hide();

        // The line may be written at `hidden` (the frame it waited for will never come) or, in
        // another honest shape, once a frame does come. Either way: never two lines for one resume.
        assert.equal(fake.resumeLines().length <= 1, true,
            'the page wrote ' + fake.resumeLines().length + ' resume lines for one resume: ' +
            fake.resumeLines().join(' | '));

        // The frame that was already scheduled may still come due. It must not write a second line,
        // and it must not arm a new request.
        fake.pump();
        assert.equal(fake.resumeLines().length, 1,
            'one resume must end as exactly one line, even with a frame still in flight when the page ' +
            'was hidden. Found ' + fake.resumeLines().length + ': ' + fake.resumeLines().join(' | '));

        const fields = fieldsOf(fake.resumeLines()[0]);
        assert.equal(fields.visibleAt, msText(VISIBLE_AT),
            'visibleAt= is still the moment of the visible half of the transition: ' +
            fake.resumeLines()[0]);

        // A frame DID arrive. Writing `absent` here would be a false absence - the failure mode
        // M1's DoD 3 is about - so this line must carry a number.
        assert.notEqual(fields.frame, 'absent',
            'one frame came before the page was hidden, yet the line says frame=absent: ' +
            fake.resumeLines()[0]);
        const frame = Number(fields.frame);
        assert.equal(Number.isInteger(frame) && frame >= 1 && frame <= MAX_FRAMES, true,
            'frame= must be a whole number between 1 and ' + MAX_FRAMES + ' when at least one frame ' +
            'came: got ' + fields.frame + ' in ' + fake.resumeLines()[0]);
        assert.equal(frame, fake.framesAtWrite,
            'the line says frame=' + fields.frame + ' but ' + fake.framesAtWrite + ' frame(s) had come ' +
            'when it was written: frame= is how many frames the chain waited, not how many it planned');
        assert.equal(fields.firstFrameAt, msText(fake.deliveries[0]),
            'firstFrameAt= must be the clock at the one frame that did come (' +
            msText(fake.deliveries[0]) + '): ' + fake.resumeLines()[0]);

        if (fields.reason !== undefined) {
            assert.deepEqual(fields.reason.split(','), ['no-frame-before-hidden'],
                'this line carries reason=' + fields.reason + '. A frame DID come before the page ' +
                'was hidden (' + fake.deliveries.length + ' of them), so the only reason that can ' +
                'honestly be written here is no-frame-before-hidden - and only if the line means ' +
                '"the frame it was waiting for never came". Any other slug, or a second slug beside ' +
                'it, is a fault the run did not have: ' + fake.resumeLines()[0]);
        }

        // The bound seen from below: no third request, before or after the leftover frame ran.
        assert.equal(fake.frameRequests <= MAX_FRAMES, true,
            'one resume asked for ' + fake.frameRequests + ' frame(s) in total. DoD 2 allows at most ' +
            MAX_FRAMES + ', and the third request never comes on a bounded chain');
        assert.equal(fake.frameRequests, requestsBeforeHidden,
            'a frame request appeared after the page was hidden (' + requestsBeforeHidden + ' -> ' +
            fake.frameRequests + '): the chain kept asking although the resume it belonged to had ' +
            'already given up');

        // DoD 2, second half: still no timer, on this path too.
        assert.equal(fake.setTimeoutCalls, 0,
            'the resume path called setTimeout ' + fake.setTimeoutCalls + ' time(s) while the frames ' +
            'were coming. DoD 2 allows no timer on this path');
        assert.equal(fake.setIntervalCalls, 0,
            'the resume path called setInterval ' + fake.setIntervalCalls + ' time(s). An interval ' +
            'would keep the page awake for the measurement');
    });
});
