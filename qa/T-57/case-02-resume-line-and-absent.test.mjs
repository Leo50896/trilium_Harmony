// Task: T-57 (job `resume-chunks`) - the one line a resume writes, and what it writes when a moment
// cannot be taken.
//
// Traceability: `docs/tasks/tasks.md` v5, T-57 DoD item 2 and DoD item 7:
//   2. on `hidden -> visible` the page records `visibleAt`, then waits AT MOST TWO frames through ONE
//      `requestAnimationFrame` chain and records the first of them as `firstFrameAt`; a moment that
//      could not be taken is written `absent` with a `reason=` slug, never a `0` ("a 0 reads back as a
//      measurement of no time at all");
//   7. driving `visibilitychange` on a fake page writes one `[MEASURE-RESUME]` line with both moments
//      and `frame <= 2` - and the case can go red.
//
// What this case proves, one line each:
//   - a page whose clock HAS an epoch origin writes exactly one line, in the pinned field order,
//     `page=` carrying origin plus path with `?mobile` dropped, and both moments real numbers with
//     `firstFrameAt > visibleAt > 0`, `frame=2`;
//   - the same transition on a page WITHOUT `performance.timeOrigin` still writes exactly one line, the
//     `navStart=` column is `absent`, the line ends `reason=no-time-origin`, and no moment column is
//     written as a `0`;
//   - the same transition on a page WITHOUT `requestAnimationFrame` still writes exactly one line, the
//     `firstFrameAt=` column is `absent`, the line ends `reason=no-request-animation-frame`, and no
//     moment column is written as a `0`;
//   - the same transition on a page whose clock gives no moment for the visible read still writes
//     exactly one line, the `visibleAt=` column is `absent`, the line ends `reason=no-page-clock`, and
//     the other two moments are still numbers;
//   - and on a page where `navStart` AND `visibleAt` are both unavailable, that one line carries BOTH
//     slugs, in field order and comma-joined (`reason=no-time-origin,no-page-clock`) - one reason per
//     missing field, never one reason standing in for two.
//
// The reason slugs are the product's own published table (`RESUME_ABSENT_REASONS` in the page side), and
// they are written here as literals on purpose: a slug nobody asserts is a slug that can quietly become
// another one, and the task row's rule is "a moment that was not taken is written `absent` WITH its
// reason" - so a line that dropped the reason, or explained two missing moments with one slug, is a
// resume line whose `absent` cannot be read back.
//
// What it does NOT prove, so nobody reads it as more: that the number of frames asked for is bounded at
// two in the "scheduler gives a frame every time" page (`qa/T-57/case-04`), that `navStart` is equal
// across two resumes of one load (`qa/T-57/case-03`), or anything at all about a phone. Those are other
// items of the same row.
//
// The fake page below is the browser and nothing else: a `document` that carries a `visibilityState` and
// delivers `visibilitychange` to the listeners registered on it, a page clock, a frame queue this case
// pumps by hand, and a `console` that keeps what was logged. `install()` runs unmodified, and no
// assertion here reaches into the module's own state: every expected value is written from the task row,
// and the line is taken out of the captured `console.log` output - the page's own channel, the one that
// reaches hilog - not out of `report()`.
//
// `QA_T57_OVERLAY` points this case at a copy of the overlay. That is how the red run recorded in the
// job folder's `red-T-57-02.md` takes the `visibilitychange` listener away inside a throwaway copy under
// %TEMP%, instead of editing this repository to show a red.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, '..', '..');

/** The page side under test. */
const OVERLAY = process.env.QA_T57_OVERLAY ||
    join(repoRoot, 'compatibility', 'overlay', 'standalone', '95-page-phases.js');

/** The URL the shell really loads the page under, WITH the query. Pinned by the case list. */
const PAGE_WITH_QUERY = 'http://127.0.0.1:19281/index.html?mobile';

/** What `page=` must carry: origin plus path, query dropped. Pinned by the case list. */
const PAGE = 'http://127.0.0.1:19281/index.html';

/** The page clock's zero in epoch form. Pinned by the case list. */
const TIME_ORIGIN = 1795622945626;

/** The page's clock when the app left, and when it came back. The case's own driver numbers. */
const HIDDEN_AT = 500;
const VISIBLE_AT = 812.4;

/** One frame at 60 Hz: what the fake browser advances the page clock by between two callbacks. */
const FRAME_MS = 16.7;

/** The event a resume is observed through - the browser's own, not this module's invention. */
const EVENT = 'visibilitychange';

/** One number on the line, as the page writes it: digits, optionally one decimal part. */
const NUM = '(\\d+(?:\\.\\d+)?)';

/** One `k=v` line as an object, so a field can be read without a regular expression for every name. */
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

/** A literal for a regular expression: the page URL contains `.` characters and must not be loose. */
function literal(text) {
    return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * The line a resume writes on a page that HAS everything the line needs, in the field order the task row
 * pins - so a line that carries the right values in the wrong order, or with a field missing, is not a
 * match:
 *
 *   [MEASURE-RESUME] v=1 page=<url> navStart=<ms> visibleAt=<ms> firstFrameAt=<ms> frame=2
 */
const LINE_COMPLETE = new RegExp(
    '^\\[MEASURE-RESUME\\] v=1 page=' + literal(PAGE) +
    ' navStart=' + NUM + ' visibleAt=' + NUM + ' firstFrameAt=' + NUM + ' frame=2$');

/** The same line on a page with no `performance.timeOrigin`: one column absent, one reason, at the end. */
const LINE_NO_ORIGIN = new RegExp(
    '^\\[MEASURE-RESUME\\] v=1 page=' + literal(PAGE) +
    ' navStart=absent visibleAt=' + NUM + ' firstFrameAt=' + NUM + ' frame=2 ' +
    'reason=no-time-origin$');

/** The same line on a page with no `requestAnimationFrame`: no frame moment, and it says so. */
const LINE_NO_FRAMES = new RegExp(
    '^\\[MEASURE-RESUME\\] v=1 page=' + literal(PAGE) +
    ' navStart=' + NUM + ' visibleAt=' + NUM + ' firstFrameAt=absent frame=(?:absent|[0-2]) ' +
    'reason=no-request-animation-frame$');

/**
 * The same line on a page whose clock gave no moment for the visible read: the change WAS seen, so there
 * is a line and a frame, but the one column the clock was needed for is absent - with its own slug, not
 * the frame's and not a 0.
 */
const LINE_NO_VISIBLE_AT = new RegExp(
    '^\\[MEASURE-RESUME\\] v=1 page=' + literal(PAGE) +
    ' navStart=' + NUM + ' visibleAt=absent firstFrameAt=' + NUM + ' frame=2 ' +
    'reason=no-page-clock$');

/**
 * The same line with TWO moments unavailable: one slug per missing field, in field order, comma-joined.
 * The order is the line's own field order (`navStart` before `visibleAt`), so a reader can pair the
 * slugs with the columns; one slug for two faults would hide one of them.
 */
const LINE_NO_ORIGIN_NO_VISIBLE_AT = new RegExp(
    '^\\[MEASURE-RESUME\\] v=1 page=' + literal(PAGE) +
    ' navStart=absent visibleAt=absent firstFrameAt=' + NUM + ' frame=2 ' +
    'reason=no-time-origin,no-page-clock$');

/**
 * A moment written as zero, in any spelling - `navStart=0`, `visibleAt=0.0`, `firstFrameAt=0`.
 *
 * The lookahead is what keeps `navStart=0.5` (a measurement of half a millisecond) out of this: the
 * task row forbids a `0` standing in for a moment that was never taken, not a small real number.
 */
const ZERO_MOMENT = /(?:navStart|visibleAt|firstFrameAt)=0(?:\.0+)?(?![\d.])/;

/** Every moment column on this line that was written as a zero. Empty for a line that is honest. */
function zeroMoments(line) {
    const found = line.match(new RegExp(ZERO_MOMENT.source, 'g'));
    return found === null ? [] : found;
}

/** One fresh module instance per case, so no case depends on the order another one ran in. */
async function loadOverlay(tag) {
    assert.equal(existsSync(OVERLAY), true,
        'the page side is missing: ' + OVERLAY + '. Without it nothing listens for a resume at all');
    return import(pathToFileURL(OVERLAY).href + '?case=' + tag);
}

/**
 * A page good enough for `install()`, and nothing more.
 *
 * It deliberately gives the recorder no splash element, no body and no `MutationObserver`: this case is
 * about the resume line, and every observer the recorder could install here would only add noise (and a
 * second reason for a line to be absent) to a measurement that is not theirs. `install()` records those
 * phases as missing, which is exactly what a page with no splash element is.
 *
 * `options.timeOrigin === false` leaves `performance.timeOrigin` off the page;
 * `options.frames === false` leaves `requestAnimationFrame` off the page. Those are the two "the engine
 * does not give it to you" situations DoD 2 says must be written `absent`, not `0`.
 *
 * `options.poisonVisibleRead === true` makes the ONE clock read taken at the visible half of the
 * transition answer `NaN`, and every read after it finite again. That is the third "it was not given to
 * you": the event arrived, and the clock had no moment for it - not a missing API, a missing reading.
 */
function makePage(options = {}) {
    let clock = HIDDEN_AT;
    let state = 'visible';
    let poisonedReads = 0;
    const listeners = [];
    const frames = [];
    const lines = [];

    const document = {
        // Not `complete`: `install()` then arms the `DOMContentLoaded` listener instead of missing it.
        readyState: 'interactive',
        get visibilityState() {
            return state;
        },
        addEventListener(type, listener) {
            if (type === EVENT) {
                listeners.push(listener);
            }
        },
        removeEventListener(type, listener) {
            if (type !== EVENT) {
                return;
            }
            const at = listeners.indexOf(listener);
            if (at >= 0) {
                listeners.splice(at, 1);
            }
        },
        getElementById: () => null,
        querySelector: () => null,
        body: null,
        documentElement: null
    };

    const win = {
        document,
        location: { href: PAGE_WITH_QUERY },
        console: {
            log: (...args) => {
                lines.push(args.map((arg) => String(arg)).join(' '));
            }
        },
        performance: {}
    };
    if (options.timeOrigin !== false) {
        win.performance.timeOrigin = TIME_ORIGIN;
    }
    if (options.frames !== false) {
        win.requestAnimationFrame = (callback) => {
            frames.push(callback);
            return frames.length;
        };
    }

    return {
        window: win,
        document,
        /** Every line the page logged, in order - the page's own channel, not `report()`. */
        get lines() {
            return lines.slice();
        },
        /** The lines on the resume channel: one per `hidden -> visible`, when the page is honest. */
        resumeLines() {
            return lines.filter((line) => line.startsWith('[MEASURE-RESUME] '));
        },
        /** How many frame callbacks are queued and have not run yet. */
        get queued() {
            return frames.length;
        },
        /** The page clock. A read can be made to fail on purpose: see `poisonVisibleRead`. */
        now() {
            if (poisonedReads > 0) {
                poisonedReads -= 1;
                return NaN;
            }
            return clock;
        },
        setClock(value) {
            clock = value;
        },
        /** The app went to the background: the browser flips the state, then fires the one event. */
        hide() {
            state = 'hidden';
            for (const listener of listeners.slice()) {
                listener({ type: EVENT });
            }
        },
        /** The app came back: the browser flips the state, then fires the one event. */
        show() {
            state = 'visible';
            if (options.poisonVisibleRead === true) {
                // The next clock read - the one the visible half of the transition takes - is the one
                // that comes back a non-number. Everything after it is finite again.
                poisonedReads += 1;
            }
            for (const listener of listeners.slice()) {
                listener({ type: EVENT });
            }
        },
        /** One frame: the clock moves on, then every callback queued for it runs once. */
        pumpFrame() {
            const batch = frames.splice(0, frames.length);
            if (batch.length === 0) {
                return 0;
            }
            clock = Math.round((clock + FRAME_MS) * 10) / 10;
            for (const callback of batch) {
                callback(clock);
            }
            return batch.length;
        },
        /** Run frames until the page stops asking for them; the ceiling turns a loop into a failure. */
        pump(ceiling = 20) {
            let ran = 0;
            while (ran < ceiling) {
                const one = this.pumpFrame();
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

/** One `hidden -> visible` transition, with the frames that follow it pumped to the end. */
function driveOneResume(fake) {
    fake.setClock(HIDDEN_AT);
    fake.hide();
    fake.setClock(VISIBLE_AT);
    fake.show();
    return fake.pump();
}

// ---------------------------------------------------------------------------------------------------
// 1. The line itself, on a page that has both things the line needs. DoD 2.
// ---------------------------------------------------------------------------------------------------

test('DoD 2: one hidden->visible writes exactly one line in the pinned shape', async () => {
    await withPage('complete', {}, ({ fake }) => {
        const ran = driveOneResume(fake);

        // The frame queue is empty: whatever the chain asked for has come due. A queue that still holds
        // a callback here is a chain that would keep asking - the loop DoD 2 forbids.
        assert.equal(fake.queued, 0,
            'the page still had a frame callback queued after the browser ran ' + ran + ' of them: the ' +
            'chain re-armed itself past the point where it should have written its line');

        // Exactly one line on the channel, and exactly one of them in the pinned shape. Both halves are
        // checked: a malformed second line would otherwise hide behind the one match.
        const resumeLines = fake.resumeLines();
        assert.equal(resumeLines.length, 1,
            'one resume writes one line on the resume channel, and this run wrote ' + resumeLines.length +
            ': ' + resumeLines.join(' | '));
        const matching = fake.lines.filter((line) => LINE_COMPLETE.test(line));
        assert.equal(matching.length, 1,
            'exactly one logged line must match the pinned shape ' +
            '"[MEASURE-RESUME] v=1 page=' + PAGE + ' navStart=<number> visibleAt=<number> ' +
            'firstFrameAt=<number> frame=2"; ' + matching.length + ' did, out of: ' +
            fake.lines.join(' | '));

        const line = matching[0];
        const fields = fieldsOf(line);

        // page=: origin plus path, query dropped. The literal in the shape already forces this, and it
        // is checked once more by name so a failure says which column moved.
        assert.equal(fields.page, PAGE,
            'page= must be origin plus path with `?mobile` dropped, so a resume line and the phase lines ' +
            'of the same load can be read side by side: ' + line);
        assert.equal(String(fields.page).includes('?'), false,
            'page= still carries the query: ' + line);

        // navStart=: the page clock's zero in epoch form - this fake page's `timeOrigin`, and nothing else.
        assert.equal(Number(fields.navStart), TIME_ORIGIN,
            'navStart= must be the page clock\'s zero in epoch form (' + TIME_ORIGIN + ' on this fake ' +
            'page): ' + line);

        // Both moments are real numbers, and the frame came after the visible moment: the whole point of
        // waiting for the frame is that it is later than the transition.
        const visibleAt = Number(fields.visibleAt);
        const firstFrameAt = Number(fields.firstFrameAt);
        assert.equal(Number.isFinite(visibleAt) && visibleAt > 0, true,
            'visibleAt= must be the page clock at the visible half of the transition, a real number ' +
            'above zero: ' + line);
        assert.equal(visibleAt, VISIBLE_AT,
            'visibleAt= is the page clock when the state became visible (' + VISIBLE_AT + '), not the ' +
            'moment the line was written (the line is written after the frames): ' + line);
        assert.equal(firstFrameAt > visibleAt, true,
            'firstFrameAt= (' + firstFrameAt + ') must be strictly later than visibleAt= (' + visibleAt +
            '): the resume is measured by the wait for the page\'s first frame after it came back: ' + line);
        assert.equal(fields.frame, '2',
            'frame= must be 2 on this page: the chain waits two frames and the second one is what ends ' +
            'it: ' + line);

        // Nothing is missing, so nothing is written absent and no reason is owed.
        assert.equal(line.includes('absent'), false,
            'a resume that was fully observed wrote `absent` somewhere: ' + line);
        assert.equal(fields.reason, undefined,
            'a resume that was fully observed carries no reason=: ' + line);
        assert.deepEqual(zeroMoments(line), [],
            'a moment was written as a 0 on a run where every moment was observed: ' + line);
    });
});

// ---------------------------------------------------------------------------------------------------
// 2. No `performance.timeOrigin`: `navStart=absent`, one reason, and the rest still measured. DoD 2.
// ---------------------------------------------------------------------------------------------------

test('DoD 2: with no timeOrigin the line is still written once, navStart absent, reason=no-time-origin', async () => {
    await withPage('no-origin', { timeOrigin: false }, ({ fake }) => {
        driveOneResume(fake);

        const resumeLines = fake.resumeLines();
        assert.equal(resumeLines.length, 1,
            'a page whose clock has no epoch origin still observed a resume, so it owes exactly one ' +
            'line; this run wrote ' + resumeLines.length + ': ' + resumeLines.join(' | '));

        const matching = fake.lines.filter((line) => LINE_NO_ORIGIN.test(line));
        assert.equal(matching.length, 1,
            'the line must be "[MEASURE-RESUME] v=1 page=' + PAGE + ' navStart=absent ' +
            'visibleAt=<number> firstFrameAt=<number> frame=2 reason=no-time-origin" - the one column ' +
            'that needed the origin is the one column that is absent, and the reason it is absent is ' +
            'the last field on the line; ' + matching.length + ' line(s) matched out of: ' +
            fake.lines.join(' | '));

        const line = matching[0];
        const fields = fieldsOf(line);
        assert.equal(line.endsWith('reason=no-time-origin'), true,
            'the line must END with the reason for the absent column: ' + line);
        assert.equal(fields.navStart, 'absent',
            'navStart= must be `absent`, never a 0 and never a borrowed number: ' + line);

        // Only the column that needed the missing API may go missing: the moments this page CAN take are
        // still measurements, otherwise "still writes one line" would have bought nothing.
        const visibleAt = Number(fields.visibleAt);
        const firstFrameAt = Number(fields.firstFrameAt);
        assert.equal(Number.isFinite(visibleAt) && visibleAt > 0, true,
            'visibleAt= is still observable on this page and must still be a number: ' + line);
        assert.equal(firstFrameAt > visibleAt, true,
            'firstFrameAt= is still observable on this page and must still be later than visibleAt=: ' +
            line);

        assert.deepEqual(zeroMoments(line), [],
            'a moment was written as a 0 where the column not taken must read `absent`: ' + line);
    });
});

// ---------------------------------------------------------------------------------------------------
// 3. No `requestAnimationFrame`: `firstFrameAt=absent`, one reason, and the rest still measured. DoD 2.
// ---------------------------------------------------------------------------------------------------

test('DoD 2: with no requestAnimationFrame the line is still written once, firstFrameAt absent', async () => {
    await withPage('no-frames', { frames: false }, ({ fake }) => {
        driveOneResume(fake);

        const resumeLines = fake.resumeLines();
        assert.equal(resumeLines.length, 1,
            'a page with no frame callback still observed a resume, so it owes exactly one line; this ' +
            'run wrote ' + resumeLines.length + ': ' + resumeLines.join(' | '));

        const matching = fake.lines.filter((line) => LINE_NO_FRAMES.test(line));
        assert.equal(matching.length, 1,
            'the line must be "[MEASURE-RESUME] v=1 page=' + PAGE + ' navStart=<number> ' +
            'visibleAt=<number> firstFrameAt=absent frame=absent|<=2 ' +
            'reason=no-request-animation-frame" - the frame moment could not be taken, and the line ' +
            'says which step was missing; ' + matching.length + ' line(s) matched out of: ' +
            fake.lines.join(' | '));

        const line = matching[0];
        const fields = fieldsOf(line);
        assert.equal(line.endsWith('reason=no-request-animation-frame'), true,
            'the line must END with the reason for the absent column: ' + line);
        assert.equal(fields.firstFrameAt, 'absent',
            'firstFrameAt= must be `absent`, never a 0 and never the visibleAt again: a 0 reads back as ' +
            '"the frame came at zero milliseconds": ' + line);

        // The moment that WAS observable is still written with its measurement.
        const visibleAt = Number(fields.visibleAt);
        assert.equal(visibleAt, VISIBLE_AT,
            'visibleAt= is unaffected by the missing frame callback and must still be the page clock at ' +
            'the visible half of the transition: ' + line);
        assert.equal(Number(fields.navStart) > 0, true,
            'navStart= needs only the page clock\'s origin, which this page still has: ' + line);

        assert.deepEqual(zeroMoments(line), [],
            'a moment was written as a 0 where the column not taken must read `absent`: ' + line);
    });
});

// ---------------------------------------------------------------------------------------------------
// 4. The clock gave no moment for the visible read: `visibleAt=absent`, `reason=no-page-clock`. DoD 2.
// ---------------------------------------------------------------------------------------------------

test('DoD 2: with no moment from the page clock, visibleAt is absent with reason=no-page-clock', async () => {
    await withPage('no-page-clock', { poisonVisibleRead: true }, ({ fake }) => {
        const ran = driveOneResume(fake);

        // The event was seen and the frames came: this page is NOT the no-frame page. Only the one read
        // taken at the visible half was not a moment.
        assert.equal(ran > 0, true,
            'the frames of this resume did not run at all (' + ran + '), so this case would be measuring ' +
            'a different situation than the one it names');
        assert.equal(fake.queued, 0,
            'the page still had a frame callback queued: the chain never reached the point where it ' +
            'writes its line');

        const resumeLines = fake.resumeLines();
        assert.equal(resumeLines.length, 1,
            'the visibility change was seen, so the page owes exactly one line even though the clock had ' +
            'no moment for it; this run wrote ' + resumeLines.length + ': ' + resumeLines.join(' | '));

        const matching = fake.lines.filter((line) => LINE_NO_VISIBLE_AT.test(line));
        assert.equal(matching.length, 1,
            'the line must be "[MEASURE-RESUME] v=1 page=' + PAGE + ' navStart=<number> visibleAt=absent ' +
            'firstFrameAt=<number> frame=2 reason=no-page-clock" - the column the clock was needed for is ' +
            'absent, and the line says why; ' + matching.length + ' line(s) matched out of: ' +
            fake.lines.join(' | '));

        const line = matching[0];
        const fields = fieldsOf(line);
        assert.equal(fields.visibleAt, 'absent',
            'visibleAt= must be `absent`, never a 0 and never a moment borrowed from another read: ' + line);
        assert.equal(line.endsWith('reason=no-page-clock'), true,
            'the line must END with the reason for the absent column, and that reason must name the ' +
            'clock, not the frame and not the origin: ' + line);

        // The two moments this page CAN take are still measurements: a missing clock reading for one
        // column may not take the other two with it.
        assert.equal(Number(fields.navStart), TIME_ORIGIN,
            'navStart= needs only the page clock\'s origin, which this page still has: ' + line);
        const firstFrameAt = Number(fields.firstFrameAt);
        assert.equal(Number.isFinite(firstFrameAt) && firstFrameAt > 0, true,
            'firstFrameAt= was taken inside a frame callback and must still be a real number: ' + line);
        assert.equal(fields.frame, '2',
            'frame= is unaffected by the missing clock reading for visibleAt: ' + line);

        assert.deepEqual(zeroMoments(line), [],
            'a moment was written as a 0 where the column not taken must read `absent`: ' + line);
    });
});

// ---------------------------------------------------------------------------------------------------
// 5. Two moments missing at once: one slug per missing field, in field order. DoD 2.
// ---------------------------------------------------------------------------------------------------

test('DoD 2: with navStart and visibleAt both missing, both slugs are written once each, in field order', async () => {
    await withPage('no-origin-no-clock', { timeOrigin: false, poisonVisibleRead: true }, ({ fake }) => {
        driveOneResume(fake);

        const resumeLines = fake.resumeLines();
        assert.equal(resumeLines.length, 1,
            'two missing moments are still one resume, so still one line; this run wrote ' +
            resumeLines.length + ': ' + resumeLines.join(' | '));

        const matching = fake.lines.filter((line) => LINE_NO_ORIGIN_NO_VISIBLE_AT.test(line));
        assert.equal(matching.length, 1,
            'the line must be "[MEASURE-RESUME] v=1 page=' + PAGE + ' navStart=absent visibleAt=absent ' +
            'firstFrameAt=<number> frame=2 reason=no-time-origin,no-page-clock" - one slug per missing ' +
            'field, in the line\'s own field order (navStart before visibleAt), comma-joined; ' +
            matching.length + ' line(s) matched out of: ' + fake.lines.join(' | '));

        const line = matching[0];
        const fields = fieldsOf(line);
        assert.equal(fields.navStart, 'absent',
            'navStart= must be `absent` when the page has no epoch origin: ' + line);
        assert.equal(fields.visibleAt, 'absent',
            'visibleAt= must be `absent` when the clock gave no moment for the visible read: ' + line);

        // Read the reasons back as a list: two faults, two slugs, each named once, in field order. One
        // slug standing in for two would make the second fault invisible in every later reading of the
        // line - the line is written once and there is no second chance to correct it.
        assert.equal(typeof fields.reason, 'string',
            'a line with two absent moments must carry a reason= for them: ' + line);
        const reasons = String(fields.reason).split(',');
        assert.deepEqual(reasons, ['no-time-origin', 'no-page-clock'],
            'the reasons must be exactly two slugs, in field order (`navStart` first, `visibleAt` ' +
            'second), with nothing repeated and nothing invented; got ' + JSON.stringify(reasons) +
            ' from ' + line);
        assert.equal(new Set(reasons).size, reasons.length,
            'the same slug was written twice, so it cannot say which column it is about: ' + line);

        const firstFrameAt = Number(fields.firstFrameAt);
        assert.equal(Number.isFinite(firstFrameAt) && firstFrameAt > 0, true,
            'the frame moments were taken inside frame callbacks and must still be real numbers: ' + line);
        assert.equal(fields.frame, '2',
            'frame= is unaffected by the two missing clock values: ' + line);

        assert.deepEqual(zeroMoments(line), [],
            'a moment was written as a 0 where the column not taken must read `absent`: ' + line);
    });
});
