// Task: T-57 (job `resume-chunks`) - measure "coming back from the background" on the PAGE side: the
// moment `visibilitychange` says visible, and the moment of the page's first frame after it.
//
// Traceability: `docs/tasks/tasks.md` v3, T-57's DoD items 2, 4, 6 and 7 (and DoD 1, whose spike this
// case does not run - a case cannot see a phone):
//   2. on `hidden -> visible` the page records `visibleAt`, then waits for AT MOST TWO frames through
//      ONE `requestAnimationFrame` chain - no loop, no `setTimeout`, no `setInterval` - and records the
//      first of them as `firstFrameAt`;
//   4. a cold load is not a resume: a page that never went hidden writes nothing, and `navStart` - the
//      page clock's zero, in epoch form - is what tells "the same page load resumed" from "the page was
//      reloaded";
//   6. nothing the user can see changes: no DOM write, no splash, no timer, no frame loop;
//   7. this file goes red on a tree with no resume listener - the red run recorded in the job folder's
//      `T-57-red.md` - and green once the listener is there.
//
// The line one resume writes (the shape `docs/tasks/tasks.md` v3 pins):
//
//   [MEASURE-RESUME] v=1 page=<url> navStart=<ms> visibleAt=<ms> firstFrameAt=<ms> frame=<n>
//
// and a moment that could not be taken is written `absent` with ONE `reason=<slug>` on the same line,
// never a `0` - a `0` reads back as a measurement of no time at all.
//
// What the fake page fakes, and what it does not: it fakes the BROWSER - a `document` that carries a
// `visibilityState` and delivers `visibilitychange` to the listeners registered on it, a page clock, a
// `performance.timeOrigin`, a `requestAnimationFrame` queue the case pumps by hand, and a `console`
// that keeps what was logged. `install()` runs unmodified; nothing here reaches into the module's
// internals to make a reading easy.
//
// `QA_T57_OVERLAY` points this case at a copy of the overlay. That is how the red run recorded in the
// job folder's `T-57-red.md` takes the `visibilitychange` listener away inside a throwaway copy under
// %TEMP%, instead of editing this repository to show a red: a red is only worth something if somebody
// saw it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, '..', '..');

/** The page side under test: the resume listener, its line, and the frame chain after it. */
const OVERLAY = process.env.QA_T57_OVERLAY ||
    join(repoRoot, 'compatibility', 'overlay', 'standalone', '95-page-phases.js');

/** The page the host asks about, WITH the query the shell really loads it under. */
const PAGE_WITH_QUERY = 'http://127.0.0.1:19281/index.html?mobile';

/** What `page=` must carry: origin plus path, query dropped - the same `pageOf()` the host applies. */
const PAGE = 'http://127.0.0.1:19281/index.html';

/** The page clock's zero, in epoch form: one page load, one of these. */
const NAV_START = 1764138000000;

/** One frame at 60 Hz, as the fake browser advances the page clock between two callbacks. */
const FRAME_MS = 16.7;

/** How many frames one resume waits for at most. The line's own `frame=` may not exceed it. */
const MAX_FRAMES = 2;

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
 * A page good enough for `install()`: the three phases' targets (`#splash-status`, `#splash`, `<body>`),
 * a document that delivers `visibilitychange`, a clock, a frame queue and a console.
 *
 * Everything the case drives goes through this object - `hide()`, `show()`, `pump()` - so the case never
 * touches the overlay's own state.
 */
function makePage(options = {}) {
    let clock = 100;
    let visible = 'visible';
    let writes = 0;
    let frameRequests = 0;
    const listeners = new Map();
    const frames = [];
    const lines = [];
    const observers = [];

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
            writes++;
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
            timeOrigin: options.timeOrigin === false ? undefined
                : (typeof options.timeOrigin === 'number' ? options.timeOrigin : NAV_START),
            getEntriesByType: () => []
        }
    };
    if (options.frames !== false) {
        window.requestAnimationFrame = (callback) => {
            frameRequests++;
            frames.push(callback);
            return frames.length;
        };
    }

    return {
        window,
        document,
        get writes() {
            return writes;
        },
        get frameRequests() {
            return frameRequests;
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
        /** Pump until the page stops asking for frames, with a ceiling so a loop is a failure, not a hang. */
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

/** The comment-stripped source: prose may name a primitive that the code is forbidden to use. */
function bareSource() {
    const raw = readFileSync(OVERLAY, 'utf8');
    const bare = raw.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/(^|[^:\\])\/\/[^\n]*/gm, '$1');
    assert.equal(bare.includes('export function install('), true,
        'comment stripping removed the code as well as the comments: every scan below would be ' +
        'measuring an empty string');
    return bare;
}

/** How many times one literal occurs. Counted by hand, so no regular expression can be lenient. */
function count(text, needle) {
    let total = 0;
    let at = text.indexOf(needle);
    while (at >= 0) {
        total++;
        at = text.indexOf(needle, at + needle.length);
    }
    return total;
}

// ---------------------------------------------------------------------------------------------------
// 1. The moment itself: one hidden -> visible writes one line. DoD 2.
// ---------------------------------------------------------------------------------------------------

test('DoD 2: one hidden->visible transition writes exactly one [MEASURE-RESUME] line', async () => {
    await withPage('one-resume', {}, ({ page, fake }) => {
        assert.equal(page.RESUME_MARKER, '[MEASURE-RESUME]',
            'the page side must publish RESUME_MARKER: a reader filters hilog on that exact string, and a ' +
            'case that accepted another spelling would be measuring a different channel');

        fake.setClock(500);
        fake.hide();
        // The resume: the state flips to visible and the page clock says when.
        fake.setClock(812.4);
        fake.show();
        // Whatever the page scheduled for the frames comes due.
        fake.pump();

        const lines = fake.resumeLines();
        assert.equal(lines.length, 1,
            'one resume writes one line. Found ' + lines.length + ': ' + lines.join(' | ') +
            '. A second line for the same resume makes a table that counts a resume twice');

        const fields = fieldsOf(lines[0]);
        assert.equal(fields.v, '1', 'the line carries its own v=1: ' + lines[0]);
        assert.equal(fields.page, PAGE,
            'page= is origin plus path with the query dropped (the same pageOf() the host applies to its ' +
            'own lines), so a resume line and the phase lines of one load can be read side by side: ' +
            lines[0]);
        assert.equal(fields.navStart, msText(NAV_START),
            'navStart= is the page clock\'s zero in epoch form (performance.timeOrigin): the one value ' +
            'that is the same for two resumes of one page load and different after a reload: ' + lines[0]);
        assert.equal(fields.visibleAt, msText(812.4),
            'visibleAt= is the page clock at the visible half of the transition, not the moment the ' +
            'frame chain ended: ' + lines[0]);
        assert.equal(fields.reason, undefined,
            'a resume that was observed carries no reason=: ' + lines[0]);
    });
});

// ---------------------------------------------------------------------------------------------------
// 2. The frames after it: at most two, through one chain, and the first one is the moment. DoD 2.
// ---------------------------------------------------------------------------------------------------

test('DoD 2: at most two frames are waited for, and firstFrameAt is the first of them', async () => {
    await withPage('two-frames', {}, ({ page, fake }) => {
        fake.setClock(500);
        fake.hide();
        fake.setClock(812.4);
        fake.show();

        // The browser runs every frame there is; a chain that kept asking for more would be a loop.
        const ran = fake.pump(50);
        assert.equal(fake.frameRequests, MAX_FRAMES,
            'the page asked for ' + fake.frameRequests + ' frame(s) after one resume. DoD 2 allows at ' +
            'most ' + MAX_FRAMES + ' - one requestAnimationFrame chain, never a loop: a resume that ' +
            're-arms itself on every frame is a page that never stops drawing for a measurement');
        assert.equal(ran <= MAX_FRAMES, true,
            'the browser ran ' + ran + ' frame callback(s) for one resume, which is more than the ' +
            MAX_FRAMES + ' the chain may ask for');

        const lines = fake.resumeLines();
        assert.equal(lines.length, 1, 'one resume still writes one line: ' + lines.join(' | '));
        const fields = fieldsOf(lines[0]);

        assert.equal(Number(fields.frame), MAX_FRAMES,
            'frame= is how many frames the chain waited before it wrote the line: expected ' + MAX_FRAMES +
            ', got ' + fields.frame + ' in ' + lines[0]);
        assert.equal(fields.firstFrameAt, msText(812.4 + FRAME_MS),
            'firstFrameAt= is the page clock at the FIRST frame after visible - the first moment the ' +
            'page got to draw again, not the second one and not the moment the line was written: ' +
            lines[0]);
    });
});

// ---------------------------------------------------------------------------------------------------
// 3. A cold load is not a resume, and navStart is the judge. DoD 4.
// ---------------------------------------------------------------------------------------------------

test('DoD 4: a page that never went hidden writes nothing, and navStart tells one load from the next', async () => {
    // (a) A cold load: the browser reports `visible`, but nothing went hidden first. That is a start,
    //     not a resume, and it belongs to the cold-start table (DoD 4).
    await withPage('cold-load', {}, ({ fake }) => {
        fake.setClock(700);
        fake.show();
        fake.pump();
        assert.deepEqual(fake.resumeLines(), [],
            'a load that was never hidden wrote a resume line. The cold start is measured by the phase ' +
            'table; folding it into the warm table would answer "resume" for a start nobody resumed');
    });

    // (b) Two resumes of ONE page load answer one navStart...
    await withPage('one-load', {}, ({ fake }) => {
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
            'two background->foreground cycles write two lines: ' + lines.join(' | '));
        const starts = lines.map((line) => fieldsOf(line).navStart);
        assert.deepEqual(starts, [msText(NAV_START), msText(NAV_START)],
            'both resumes of one page load must answer the same navStart - that equality is the only ' +
            'thing in the line that says "same page load", and the report uses it to keep a reload out ' +
            'of the warm table: ' + lines.join(' | '));
    });

    // ...and a page that was RELOADED answers a different one.
    await withPage('reloaded', { timeOrigin: NAV_START + 987654 },
        ({ fake }) => {
            fake.setClock(500);
            fake.hide();
            fake.setClock(812.4);
            fake.show();
            fake.pump();
            const reloaded = fieldsOf(fake.resumeLines()[0]).navStart;
            assert.notEqual(reloaded, msText(NAV_START),
                'a page with a different timeOrigin is a DIFFERENT page load, and its navStart must ' +
                'differ: a value that stayed the same would let a reload be counted as a resume');
        });
});

// ---------------------------------------------------------------------------------------------------
// 4. What could not be taken is `absent` with a reason. DoD 2's "never a 0".
// ---------------------------------------------------------------------------------------------------

test('DoD 2: with no frame to wait for, firstFrameAt is absent with the reason that names the step', async () => {
    await withPage('no-raf', { frames: false }, ({ fake }) => {
        fake.setClock(500);
        fake.hide();
        fake.setClock(812.4);
        fake.show();
        fake.pump();

        const lines = fake.resumeLines();
        assert.equal(lines.length, 1,
            'a page without requestAnimationFrame still owes one line: the resume happened, only the ' +
            'frame moment could not be taken: ' + lines.join(' | '));
        const fields = fieldsOf(lines[0]);
        assert.equal(fields.visibleAt, msText(812.4),
            'the moment that WAS observable is still written, with its measurement: ' + lines[0]);
        assert.equal(fields.firstFrameAt, 'absent',
            'firstFrameAt must be written `absent`, never a 0 and never the visibleAt again: a 0 reads ' +
            'back as "the frame came at zero milliseconds": ' + lines[0]);
        assert.equal(fields.frame, 'absent',
            'frame= is absent too - no frame was waited for: ' + lines[0]);
        assert.equal(fields.reason, 'no-request-animation-frame',
            'and the line names the step that was missing: ' + lines[0]);
        assert.equal(fields.firstFrameAt === '0.0' || fields.firstFrameAt === '0', false);
    });
});

test('DoD 2: a resume that goes hidden again before a frame is written with the reason that says so', async () => {
    await withPage('hidden-again', {}, ({ fake }) => {
        fake.setClock(500);
        fake.hide();
        fake.setClock(812.4);
        fake.show();
        // The user left again before the browser ran a frame for the return.
        fake.setClock(820.2);
        fake.hide();

        const lines = fake.resumeLines();
        assert.equal(lines.length, 1,
            'the resume still writes its line: it happened, and the frame it could not wait for is a ' +
            'fact about the run, not a reason to stay silent: ' + lines.join(' | '));
        const fields = fieldsOf(lines[0]);
        assert.equal(fields.visibleAt, msText(812.4), 'the visible moment is still the measured one: ' + lines[0]);
        assert.equal(fields.firstFrameAt, 'absent', 'no frame was taken, so no number is written: ' + lines[0]);
        assert.equal(fields.reason, 'no-frame-before-hidden',
            'the reason names why the frame moment is missing: ' + lines[0]);

        // The frames that were already scheduled for that resume may still come due; they must not
        // write a second line for it.
        fake.pump();
        assert.equal(fake.resumeLines().length, 1,
            'a frame scheduled for a resume that already wrote its line wrote a second one: ' +
            fake.resumeLines().join(' | '));
    });
});

test('DoD 2: with no timeOrigin the navStart is absent with its own reason, and the resume is still recorded', async () => {
    await withPage('no-origin', { timeOrigin: false }, ({ fake }) => {
        fake.setClock(500);
        fake.hide();
        fake.setClock(812.4);
        fake.show();
        fake.pump();

        const lines = fake.resumeLines();
        assert.equal(lines.length, 1,
            'a page whose clock has no epoch origin still measures a resume; only the field that needs ' +
            'the origin is absent: ' + lines.join(' | '));
        const fields = fieldsOf(lines[0]);
        assert.equal(fields.navStart, 'absent', 'navStart= must be `absent`, never a 0: ' + lines[0]);
        assert.equal(fields.visibleAt, msText(812.4), 'and the page-clock moment is unaffected: ' + lines[0]);
        assert.equal(fields.reason, 'no-time-origin', 'the reason names the missing step: ' + lines[0]);
    });
});

// ---------------------------------------------------------------------------------------------------
// 5. Nothing the user can see changes: no write, no timer, no loop, and destroy() leaves nothing. DoD 6.
// ---------------------------------------------------------------------------------------------------

test('DoD 6: the resume listener writes no DOM, starts no timer, and is removed on destroy', async () => {
    await withPage('no-write', {}, ({ page, fake, view }) => {
        fake.setClock(500);
        fake.hide();
        fake.setClock(812.4);
        fake.show();
        fake.pump();

        assert.equal(fake.resumeLines().length, 1, 'the resume line is missing, so this case has nothing to judge');
        assert.equal(fake.writes, 0,
            'the recorder assigned to a page node. The resume measurement reads the clock and logs one ' +
            'line; one write here would change the screen it is measuring');

        // The listener is on `document`, and `destroy()` takes it off: a listener nobody removes is a
        // line printed for a page that is gone.
        assert.equal(fake.listenerCount('visibilitychange') >= 1, true,
            'nothing listens for visibilitychange, so the measurement below could not have happened');
        view.destroy();
        assert.equal(fake.listenerCount('visibilitychange'), 0,
            'destroy() left the visibilitychange listener on the document: after teardown this page ' +
            'would keep writing resume lines');
        fake.setClock(2000);
        fake.show();
        fake.pump();
        assert.equal(fake.resumeLines().length, 1,
            'a visibility change after destroy() wrote another line: ' + fake.resumeLines().join(' | '));

        // The source half: the primitives this task forbids, and the one bounded chain it allows.
        const bare = bareSource();
        for (const [token, what] of [['setTimeout', 'a timer'], ['setInterval', 'an interval'],
            ['setImmediate', 'a deferred task'], ['sleep(', 'a sleep']]) {
            assert.equal(count(bare, token), 0,
                '`' + token + '` appears in the page-side recorder with its comments removed: that is ' +
                what + ', and a resume measured after one is a resume that was changed to be measurable');
        }
        assert.equal(page.RESUME_MAX_FRAMES, MAX_FRAMES,
            'the frame chain\'s bound must be published as RESUME_MAX_FRAMES = ' + MAX_FRAMES + ': the ' +
            'one number that stops the chain being a loop');
        assert.equal(count(bare, 'requestAnimationFrame') <= 2, true,
            'requestAnimationFrame appears ' + count(bare, 'requestAnimationFrame') + ' time(s) in the ' +
            'recorder. One availability check and one call site are all a bounded chain needs; every ' +
            'further mention is a second place a frame can be asked for, and a chain nobody bounds');
    });
});
