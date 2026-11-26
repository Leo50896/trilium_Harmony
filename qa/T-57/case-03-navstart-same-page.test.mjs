// Task: T-57 (job `resume-chunks`) - the page-side resume measurement, and the one field that tells a
// resume from a reload.
//
// Traceability: `docs/tasks/tasks.md` v5, T-57 **DoD item 4** - "a cold start is not a resume":
//
//   4. a page load that was NEVER hidden writes no `[MEASURE-RESUME]` line at all;
//      two `hidden -> visible` transitions of ONE page load write two lines whose `navStart` values are
//      equal to each other and equal to that page load's `performance.timeOrigin`;
//      a page load with a DIFFERENT `timeOrigin` (a reload) writes a `navStart` that differs from both.
//
// What this case proves, in one line: `navStart` is stable across the resumes of one page load and moves
// when the page is reloaded, so the warm-start table can keep a reload out of itself - and a load that
// was never hidden contributes nothing to it.
//
// Why this needs its own case when `case-01-resume-marks.test.mjs` also touches DoD 4: that case takes
// the three situations on three separate pages and checks only "the two are equal" / "the third
// differs". This one takes all three on the terms the DoD states - zero lines before the first `hidden`,
// equality against `timeOrigin` itself (not just against the other line), and a reload compared against
// BOTH resume lines of the first load - so a `navStart` that is merely consistent with itself cannot
// pass here.
//
// The line one resume writes (the shape `docs/tasks/tasks.md` v5 pins):
//
//   [MEASURE-RESUME] v=1 page=<url> navStart=<ms> visibleAt=<ms> firstFrameAt=<ms> frame=<n>
//
// What the fake page fakes: the BROWSER only - a `document` carrying `visibilityState` that delivers
// `visibilitychange` to the listeners registered on it, a page clock, a `performance.timeOrigin`, a
// `requestAnimationFrame` queue this case pumps by hand, and a `console` that keeps the lines. `install()`
// runs unmodified; the assertions read the logged lines and nothing inside the module.
//
// `QA_T57_OVERLAY` points this case at a copy of the overlay. That is how the red run recorded in the
// job folder's `red-T-57-03.md` shows this case failing: a `navStart` broken inside a throwaway copy
// under %TEMP%, never by editing this repository. Read it through; never write through it.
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

/** The page the host asks about, WITH the query the shell really loads it under. */
const PAGE_WITH_QUERY = 'http://127.0.0.1:19281/index.html?mobile';

/** The page clock's zero, in epoch form: ONE page load, one of these. */
const NAV_START = 1764138000000;

/** A different page load - the reload - and its clock's zero. Far enough away to be unmistakable. */
const RELOADED_NAV_START = NAV_START + 987654;

/** One frame at 60 Hz: what the fake browser advances the page clock by between two callbacks. */
const FRAME_MS = 16.7;

/** The marker every resume line starts with. Counted by presence, not by prefix-with-space: a line
 *  broken badly enough to lose the space is still a line this case must see. */
const RESUME_MARKER = '[MEASURE-RESUME]';

/** The page writes one decimal. Half of the last digit is as far apart two writings of one moment
 *  can honestly be, so equality is judged at that width and no narrower. */
const MS_HALF_STEP = 0.05;

/** One fresh module instance per case, so no case depends on the order another ran in. */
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

/**
 * A page good enough for `install()`: the phase targets it looks up (`#splash-status`, `#splash`,
 * `<body>`), a document that delivers `visibilitychange`, a page clock, a `performance.timeOrigin`, a
 * frame queue and a console that keeps the lines.
 *
 * Everything this case drives goes through `hide()`, `show()` and `pump()` - the browser's own three
 * verbs - so the case never reaches into the overlay's state to make a reading come out.
 */
function makePage(timeOrigin) {
    let clock = 100;
    let visible = 'visible';
    const listeners = new Map();
    const frames = [];
    const lines = [];

    const children = [];
    const status = {
        nodeType: 1,
        get firstChild() {
            return children.length === 0 ? null : children[0];
        },
        get textContent() {
            return children.map((node) => node.data).join('');
        },
        set textContent(value) {
            children.splice(0, children.length);
            if (String(value) !== '') {
                children.push({ nodeType: 3, data: String(value) });
            }
        }
    };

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
    const root = { matches: () => false, querySelector: () => null };

    const document = {
        readyState: 'interactive',
        body,
        documentElement: root,
        hidden: false,
        get visibilityState() {
            return visible;
        },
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
        observe() {
        }

        disconnect() {
        }
    }

    const window = {
        document,
        MutationObserver: FakeObserver,
        location: { href: PAGE_WITH_QUERY },
        console: {
            log: (...args) => {
                lines.push(args.map((arg) => String(arg)).join(' '));
            }
        },
        performance: {
            now: () => clock,
            timeOrigin,
            getEntriesByType: () => []
        },
        requestAnimationFrame: (callback) => {
            frames.push(callback);
            return frames.length;
        }
    };

    return {
        window,
        document,
        /** Every line the page logged, in order. */
        get lines() {
            return lines.slice();
        },
        /** Every resume line, however badly it is shaped: presence of the marker is what counts. */
        resumeLines() {
            return lines.filter((line) => line.includes(RESUME_MARKER));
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
        /**
         * The app came back: the browser flips the state and fires one event. Called with no `hide()`
         * before it, this is the "reported visible, never went hidden" case - a start, not a resume.
         */
        show() {
            visible = 'visible';
            document.hidden = false;
            for (const listener of (listeners.get('visibilitychange') || []).slice()) {
                listener({ type: 'visibilitychange' });
            }
        },
        /** How many listeners are registered for one event type right now. */
        listenerCount(type) {
            return (listeners.get(type) || []).length;
        },
        /** The browser's frame: every queued callback runs once, one frame later on the clock. */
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
        /**
         * Pump the frame queue until the page stops asking for frames. A resume line is written from
         * inside that chain, so without this the line may simply not exist yet - and every assertion
         * below would be judging an empty list for the wrong reason.
         */
        pump(ceiling = 10) {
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
async function withPage(tag, timeOrigin, body) {
    const page = await loadOverlay(tag);
    const fake = makePage(timeOrigin);
    const view = page.install({ window: fake.window, document: fake.document, now: () => fake.now() });
    try {
        return await body({ page, fake, view });
    } finally {
        view.destroy();
    }
}

/** `navStart` as a number, with the reason spelled out when the field is not a measurement. */
function navStartOf(line, what) {
    const raw = fieldsOf(line).navStart;
    assert.notEqual(raw, undefined, 'this line has no navStart= field at all: ' + line + ' (' + what + ')');
    assert.notEqual(raw, 'absent',
        'navStart is `absent` on this line, but this page has a performance.timeOrigin, so the field ' +
        'was observable and must carry a number: ' + line + ' (' + what + ')');
    const value = Number(raw);
    assert.equal(Number.isFinite(value), true, 'navStart is not a number (' + raw + '): ' + line);
    return value;
}

// ---------------------------------------------------------------------------------------------------
// 1. A load that never went hidden has nothing to report. DoD 4, first half.
// ---------------------------------------------------------------------------------------------------

test('DoD 4: a page that was never hidden writes no [MEASURE-RESUME] line', async (t) => {
    await withPage('never-hidden', NAV_START, ({ fake }) => {
        // The browser tells the page it is visible. It is: it was visible all along. Nothing was
        // resumed, so this is a start, and the cold-start table is where it belongs.
        fake.setClock(700);
        fake.show();
        fake.pump();
        // ...and the same again a moment later, for a page that never left.
        fake.setClock(1500);
        fake.show();
        fake.pump();

        // Without this, "0 lines" would also be what a page with no listener at all reports, and the
        // case would pass on a tree where the whole feature is missing.
        assert.equal(fake.listenerCount('visibilitychange') >= 1, true,
            'nothing listens for visibilitychange, so "no resume line" below would prove nothing: a ' +
            'page with no listener writes no line whether or not the rule holds');

        const lines = fake.resumeLines();
        assert.equal(lines.length, 0,
            'a page load that never went hidden wrote ' + lines.length + ' resume line(s): ' +
            lines.join(' | ') + '. Folding a cold start into the warm-start table answers "resume" for ' +
            'a start nobody resumed, and every average in that table is then about a different thing');
        t.diagnostic('never hidden -> ' + lines.length + ' resume line(s)');
    });
});

// ---------------------------------------------------------------------------------------------------
// 2. Two resumes of ONE page load: two lines, one navStart, and that navStart is timeOrigin. DoD 4.
// ---------------------------------------------------------------------------------------------------

test('DoD 4: two resumes of one page load answer the same navStart, equal to performance.timeOrigin',
    async (t) => {
        await withPage('one-load', NAV_START, ({ fake }) => {
            // First background -> foreground.
            fake.setClock(500);
            fake.hide();
            fake.setClock(812.4);
            fake.show();
            fake.pump();

            // Second background -> foreground of the SAME page load, a few seconds later.
            fake.setClock(4000);
            fake.hide();
            fake.setClock(4310.9);
            fake.show();
            fake.pump();

            const lines = fake.resumeLines();
            assert.equal(lines.length, 2,
                'two background -> foreground cycles of one page load wrote ' + lines.length +
                ' resume line(s): ' + lines.join(' | ') + '. One line per resume is what makes the ' +
                'warm-start table countable');

            const first = fieldsOf(lines[0]);
            const second = fieldsOf(lines[1]);

            // The two lines must be two different resumes, or "equal navStart" would be one line
            // printed twice and the equality below would prove nothing.
            assert.notEqual(first.visibleAt, second.visibleAt,
                'both lines carry the same visibleAt (' + first.visibleAt + '), so they are one resume ' +
                'written twice rather than two resumes: ' + lines.join(' | '));

            const a = navStartOf(lines[0], 'first resume');
            const b = navStartOf(lines[1], 'second resume');

            assert.equal(a, b,
                'the two resumes of one page load answered different navStart values (' + a + ' and ' +
                b + '). navStart is the only field that says "same page load"; if it moves between two ' +
                'resumes of one load, a resume and a reload cannot be told apart: ' + lines.join(' | '));

            assert.equal(Math.abs(a - NAV_START) <= MS_HALF_STEP, true,
                'the line\'s navStart is ' + a + ' but this page load\'s performance.timeOrigin is ' +
                NAV_START + '. The field is defined as the page clock\'s zero in epoch form; a value ' +
                'that agrees with itself but not with timeOrigin is a number nothing else in the ' +
                'evidence can be compared against: ' + lines.join(' | '));

            t.diagnostic('resume 1: ' + lines[0]);
            t.diagnostic('resume 2: ' + lines[1]);
        });
    });

// ---------------------------------------------------------------------------------------------------
// 3. A reload is a different page load, and its navStart must say so. DoD 4, second half.
// ---------------------------------------------------------------------------------------------------

test('DoD 4: a page load with a different timeOrigin answers a navStart different from both resumes',
    async (t) => {
        // (a) The page load that stays: two resumes, two navStart values to compare against.
        const baseline = await withPage('reload-baseline', NAV_START, ({ fake }) => {
            fake.setClock(500);
            fake.hide();
            fake.setClock(812.4);
            fake.show();
            fake.pump();
            fake.setClock(4000);
            fake.hide();
            fake.setClock(4310.9);
            fake.show();
            fake.pump();

            const lines = fake.resumeLines();
            assert.equal(lines.length, 2,
                'the baseline load must write two resume lines for the reload below to be compared ' +
                'against two values; found ' + lines.length + ': ' + lines.join(' | '));
            return { lines: lines.slice(), values: lines.map((line) => navStartOf(line, 'baseline')) };
        });

        // (b) The same page, reloaded: a new document, so a new timeOrigin, and every resume of it
        //     answers that new zero.
        await withPage('reload-after', RELOADED_NAV_START, ({ fake }) => {
            fake.setClock(500);
            fake.hide();
            fake.setClock(812.4);
            fake.show();
            fake.pump();

            const lines = fake.resumeLines();
            assert.equal(lines.length, 1,
                'the reloaded load wrote ' + lines.length + ' resume line(s) for one background -> ' +
                'foreground cycle: ' + lines.join(' | '));

            const reloaded = navStartOf(lines[0], 'reloaded load');

            // DoD 4's own words first: a reload must not answer what either resume of the previous
            // load answered. A navStart that does not follow timeOrigin at all fails HERE.
            for (const [index, value] of baseline.values.entries()) {
                assert.equal(Math.abs(reloaded - value) > MS_HALF_STEP, true,
                    'the reloaded page answered navStart ' + reloaded + ', which is the same value ' +
                    'resume ' + (index + 1) + ' of the previous page load answered (' + value + '). ' +
                    'A reload that keeps the old navStart is counted as a resume, and the warm-start ' +
                    'table then averages in a start: ' + baseline.lines[index] + ' | ' + lines[0]);
            }

            // ...and the field really is this document's zero, not some other epoch-shaped number.
            assert.equal(Math.abs(reloaded - RELOADED_NAV_START) <= MS_HALF_STEP, true,
                'the reloaded page\'s navStart is ' + reloaded + ' but its own performance.timeOrigin ' +
                'is ' + RELOADED_NAV_START + ': ' + lines[0]);

            t.diagnostic('resume 3 (reloaded page load): ' + lines[0]);
            t.diagnostic('baseline resume 1: ' + baseline.lines[0]);
            t.diagnostic('baseline resume 2: ' + baseline.lines[1]);
        });
    });
