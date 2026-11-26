// Task: T-58 (job `split-600`) - cut the block between `splash-application` and the first tree row
// into pieces the page can name itself: one `[MEASURE-LONG]` line per browser long task, or - when this
// engine publishes none - one line per stretch with no animation frame in it.
//
// Traceability: `docs/tasks/tasks.md` v1, T-58's DoD items 1-5 and 7 (DoD 1's spike and DoD 6's device
// captures are not things a case can do - a case cannot see a phone):
//   1. the observer is asked for `longtask` entries, and never assumed: an engine that does not publish
//      the entry type (or does not declare it) falls back instead of waiting for a line that never comes;
//   2. one long task, one line: `start`, `duration`, and `name=` when the entry's `attribution` carries
//      something to write;
//   3. the fallback is ONE bounded `requestAnimationFrame` chain, one line per stretch with no frame in
//      it, and the stretches add back up to the window they were taken in;
//   4. when neither channel exists the line says `state=absent reason=<slug>` - never a `0`, which reads
//      back as a measurement of no time at all;
//   5. nothing the user can see changes: no DOM write, no timer, no interval, and the observer and the
//      frame chain are taken off again at the first tree row (or at their own bound) - never left
//      hanging;
//   7. this file goes red on a tree with no such channel (the red run recorded in the job folder's
//      `T-58-red.md`) and green once the channel is there.
//
// The lines this case pins (the shape `docs/tasks/tasks.md` v1 gives for T-58's Outputs):
//
//   [MEASURE-LONG] v=1 page=<url> kind=longtask start=<ms> duration=<ms> [name=<attribution>]
//   [MEASURE-LONG] v=1 page=<url> kind=frame-gap start=<ms> duration=<ms>
//   [MEASURE-LONG] v=1 page=<url> state=absent reason=<slug>
//
// What the fake page fakes, and what it does not: it fakes the BROWSER - a page clock with a
// `performance.timeOrigin`, a `MutationObserver` that hands the case's `setStatus()`/`addTreeRow()`
// calls to the callbacks that watch those nodes, a `PerformanceObserver` constructor the case can
// deliver entries to by hand, a `requestAnimationFrame` queue the case pumps, and a `console` that
// keeps what was logged. `install()` runs unmodified; nothing here reaches into the module's internals
// to make a reading easy.
//
// `QA_T58_OVERLAY` points this case at a copy of the overlay. That is how the second red run recorded in
// the job folder's `T-58-red.md` takes the whole channel away from the FINISHED file inside a throwaway
// copy under %TEMP%, instead of editing this repository to show a red: a red is only worth something if
// somebody saw it, and a red against a file that never had the feature proves less than a red against
// the file that does.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, '..', '..');

/** The page side under test: the long-task channel, its two modes and their bounds. */
const OVERLAY = process.env.QA_T58_OVERLAY ||
    join(repoRoot, 'compatibility', 'overlay', 'standalone', '95-page-phases.js');

/** The page the host asks about, WITH the query the shell really loads it under. */
const PAGE_WITH_QUERY = 'http://127.0.0.1:19281/index.html?mobile';

/** What `page=` must carry: origin plus path, query dropped - the same `pageOf()` the host applies. */
const PAGE = 'http://127.0.0.1:19281/index.html';

/** The page clock's zero, in epoch form. Only the resume line carries it; nothing here moves it. */
const NAV_START = 1764138000000;

/** The moment the splash says "Loading the application…": the window this channel measures opens here. */
const WINDOW_OPEN = 997.9;

/** The moment the first tree row reaches the document: the window closes here. */
const WINDOW_CLOSE = 1773.3;

/** One frame at 60 Hz, as the fake browser advances the page clock between two callbacks. */
const FRAME_MS = 16.7;

/** The line's own marker: a reader filters hilog on this exact string. */
const MARKER = '[MEASURE-LONG]';

/** One fresh module instance per case, so no case depends on the order another one ran in. */
async function loadOverlay(tag) {
    assert.equal(existsSync(OVERLAY), true,
        'the page side is missing: ' + OVERLAY + '. Without it nothing observes a long task at all');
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

/** The one attachment a long task's `attribution` carries when the engine really names a container. */
function attributionOf(name, containerType) {
    return { name: name, containerType: containerType, containerId: 'frame-1', containerSrc: '', containerName: '' };
}

/** A long task entry, in the shape the browser hands a `PerformanceObserver` callback. */
function longTaskEntry(startTime, duration, attribution) {
    return {
        entryType: 'longtask',
        name: 'self',
        startTime: startTime,
        duration: duration,
        attribution: attribution === undefined ? [] : attribution
    };
}

/** A batch of `count` long tasks, one minute apart on the page clock: two entries never share a start. */
function longTaskEntries(count, start) {
    const out = [];
    for (let index = 0; index < count; index++) {
        out.push(longTaskEntry(start + index * 60, 50.5, []));
    }
    return out;
}

/**
 * A page good enough for `install()`: the three phase targets (`#splash-status`, `#splash`, `<body>`),
 * a document that delivers mutations to whoever watches those nodes, a clock, a frame queue, a
 * `PerformanceObserver` the case delivers entries to, and a console.
 *
 * Everything the case drives goes through this object - `setStatus()`, `addTreeRow()`, `pump()`,
 * `deliver()` - so the case never touches the overlay's own state.
 */
function makePage(options = {}) {
    let clock = 100;
    let writes = 0;
    let drivenWrites = 0;
    let frameRequests = 0;
    let statusText = '';
    const frames = [];
    const lines = [];
    const observers = [];
    const perfObservers = [];
    const performanceObservers = options.longtask === false ? undefined
        : makePerformanceObserver(perfObservers, options.unsupported === true
            ? ['mark', 'measure']
            : ['mark', 'measure', 'longtask']);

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
        visibilityState: 'visible',
        hidden: false,
        getElementById: (id) => {
            if (id === 'splash-status') {
                return status;
            }
            return id === 'splash' ? splash : null;
        },
        addEventListener: () => {},
        removeEventListener: () => {},
        querySelector: () => null
    };

    /**
     * The one observer engine the file reaches for. It records what it was asked to watch, and the case
     * decides when a mutation happens - the same shape a browser gives: one callback, a batch of records.
     */
    class FakeObserver {
        constructor(callback) {
            this.callback = callback;
            this.target = null;
            this.options = null;
            this.disconnected = false;
            observers.push(this);
        }

        observe(target, observerOptions) {
            this.target = target;
            this.options = observerOptions;
        }

        disconnect() {
            this.disconnected = true;
        }

        takeRecords() {
            return [];
        }
    }

    /** Hands one mutation record to every observer still watching `target`. */
    function fire(target, record) {
        for (const observer of observers.slice()) {
            if (!observer.disconnected && observer.target === target) {
                observer.callback([record], observer);
            }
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
            timeOrigin: NAV_START,
            getEntriesByType: () => []
        }
    };
    if (performanceObservers !== undefined) {
        window.PerformanceObserver = performanceObservers;
    }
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
        root,
        get writes() {
            return writes;
        },
        get drivenWrites() {
            return drivenWrites;
        },
        get frameRequests() {
            return frameRequests;
        },
        /** Every line the page logged, in order. */
        get lines() {
            return lines.slice();
        },
        /** The `[MEASURE-LONG]` lines, which are the whole table this case is about. */
        longLines() {
            return lines.filter((line) => line.startsWith(MARKER + ' '));
        },
        /** The `[MEASURE-LONG]` lines, read into their fields. */
        longFields() {
            return this.longLines().map(fieldsOf);
        },
        /** The `[MEASURE-LONG]` lines of ONE kind - a window may carry both kinds at once. */
        longFieldsOfKind(kind) {
            return this.longFields().filter((one) => one.kind === kind);
        },
        /** The `[MEASURE-LONG]` lines that measured nothing. */
        longAbsent() {
            return this.longFields().filter((one) => one.state === 'absent');
        },
        /** The `PerformanceObserver` instances the page created, newest last. */
        get perfObservers() {
            return perfObservers.slice();
        },
        now: () => clock,
        setClock(value) {
            clock = Math.round(value * 10) / 10;
        },
        /**
         * Upstream's `updateSplashStatus()`: the element's text is replaced wholesale, which is one
         * `childList` record carrying one text node - the shape the recorder already reads.
         */
        setStatus(value) {
            const before = writes;
            statusText = String(value);
            status.textContent = statusText;
            drivenWrites += writes - before;
            fire(status, {
                type: 'childList',
                target: status,
                addedNodes: [{ nodeType: 3, data: statusText }],
                removedNodes: []
            });
        },
        get status() {
            return status;
        },
        /** A tree row reaches the document: the moment the window closes. */
        addTreeRow() {
            fire(root, {
                type: 'childList',
                target: root,
                addedNodes: [{ nodeType: 1, matches: (selector) => selector === '.tn-tree-row', querySelector: () => null }],
                removedNodes: []
            });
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
        },
        /** The engine finishing one or more long tasks: one callback, one list. */
        deliver(entries) {
            let delivered = 0;
            for (const observer of perfObservers.slice()) {
                if (observer.disconnected) {
                    continue;
                }
                observer.callback({ getEntries: () => entries.slice() }, observer);
                delivered++;
            }
            return delivered;
        }
    };
}

/**
 * The `PerformanceObserver` constructor a real engine publishes. `supportedEntryTypes` is the static the
 * page reads to decide whether asking for `longtask` is worth anything - exactly what ArkWeb must be
 * asked by the spike, and what this case fakes in both directions.
 */
function makePerformanceObserver(registry, supported) {
    class FakePerformanceObserver {
        constructor(callback) {
            this.callback = callback;
            this.options = null;
            this.observations = 0;
            this.disconnected = false;
            registry.push(this);
        }

        observe(observerOptions) {
            this.options = observerOptions;
            this.observations++;
        }

        disconnect() {
            this.disconnected = true;
        }

        takeRecords() {
            return [];
        }
    }
    FakePerformanceObserver.supportedEntryTypes = supported;
    return FakePerformanceObserver;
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

/** The status text that opens the window, read out of the module's own table - never spelled here. */
function windowOpenStatus(page) {
    const entry = page.SEGMENT_TABLE.find((candidate) => candidate.name === 'splash-application');
    assert.ok(entry, 'the module no longer declares a `splash-application` segment, so there is no ' +
        'declared moment for this channel\'s window to open at');
    return entry.status;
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
// 0. The window: it opens at `splash-application` and nowhere else. DoD 2's "between these two".
// ---------------------------------------------------------------------------------------------------

test('DoD 2: the channel measures the window `splash-application` -> first tree row, and no other', async () => {
    await withPage('window', {}, ({ page, fake }) => {
        assert.equal(page.LONG_MARKER, MARKER,
            'the page side must publish LONG_MARKER: a reader filters hilog on that exact string, and a ' +
            'case that accepted another spelling would be measuring a different channel');

        // A segment BEFORE the window: the channel must not start measuring here.
        const before = page.SEGMENT_TABLE.find((entry) => entry.name === 'splash-core');
        assert.ok(before, 'the module no longer declares `splash-core`');
        fake.setStatus(before.status);
        fake.deliver([longTaskEntry(500, 80, [])]);
        assert.deepEqual(fake.longLines(), [],
            'a long task delivered before `splash-application` produced a line: the window this task ' +
            'measures is `splash-application` -> first tree row, and a table that also holds the fetch ' +
            'half cannot be added up against that block');

        // The window opens.
        fake.setClock(WINDOW_OPEN);
        fake.setStatus(windowOpenStatus(page));
        fake.deliver([longTaskEntry(1010.5, 120.4, [])]);
        const opened = fake.longFieldsOfKind('longtask');
        assert.equal(opened.length, 1,
            'the window opened at `splash-application` and a long task inside it wrote ' + opened.length +
            ' long-task line(s): ' + fake.longLines().join(' | '));

        // The window closes at the first tree row.
        fake.setClock(WINDOW_CLOSE);
        fake.addTreeRow();
        fake.deliver([longTaskEntry(1900.1, 70.2, [])]);
        assert.equal(fake.longFieldsOfKind('longtask').length, 1,
            'a long task delivered after the first tree row produced a line: the window is over, and a ' +
            'later task belongs to whatever happens next, not to this block: ' + fake.longLines().join(' | '));
    });
});

// ---------------------------------------------------------------------------------------------------
// 1. One long task, one line: the fields, and the entry type the observer is asked for. DoD 1 and 2.
// ---------------------------------------------------------------------------------------------------

test('DoD 1, DoD 2: the observer is asked for `longtask` and one entry writes one line with its start and duration', async () => {
    await withPage('one-entry', {}, ({ page, fake }) => {
        fake.setClock(WINDOW_OPEN);
        fake.setStatus(windowOpenStatus(page));

        const observers = fake.perfObservers;
        assert.equal(observers.length, 1,
            'opening the window created ' + observers.length + ' PerformanceObserver(s). One observer, ' +
            'armed once, is the whole of DoD 1: a second one is a second callback nobody reads beside ' +
            'the first');
        const options = observers[0].options;
        assert.ok(options && Array.isArray(options.entryTypes) && options.entryTypes.includes('longtask'),
            'the observer was not asked for `longtask` entries: observe({ entryTypes: [...] }) carries ' +
            JSON.stringify(options) + '. The spike of DoD 1 exists because this engine may not publish ' +
            'that entry type, and asking for anything else would answer a different question');

        fake.deliver([
            longTaskEntry(1010.5, 120.4, [attributionOf('script', 'iframe')]),
            longTaskEntry(1140.0, 300.2, [])
        ]);

        const lines = fake.longLines();
        assert.equal(lines.length, 2,
            'two long tasks wrote ' + lines.length + ' line(s): ' + lines.join(' | '));

        const first = fieldsOf(lines[0]);
        assert.equal(first.v, '1', 'the line carries its own v=1: ' + lines[0]);
        assert.equal(first.page, PAGE,
            'page= is origin plus path with the query dropped (the same pageOf() the host applies to its ' +
            'own lines), so this table and the phase lines of one load can be read side by side: ' + lines[0]);
        assert.equal(first.kind, 'longtask',
            'kind= names which of the two channels wrote this line: ' + lines[0]);
        assert.equal(first.start, msText(1010.5),
            'start= is the entry\'s own startTime on the page clock, not the moment the callback ran: ' +
            lines[0]);
        assert.equal(first.duration, msText(120.4),
            'duration= is the entry\'s own duration: ' + lines[0]);
        assert.equal(first.reason, undefined, 'a line that measured something carries no reason=: ' + lines[0]);
        assert.equal(first.state, undefined, 'a line that measured something is not `absent`: ' + lines[0]);

        const second = fieldsOf(lines[1]);
        assert.equal(second.start, msText(1140.0), 'the second entry keeps its own start: ' + lines[1]);
        assert.equal(second.duration, msText(300.2), 'and its own duration: ' + lines[1]);
    });
});

// ---------------------------------------------------------------------------------------------------
// 2. `name=` and what it may carry. DoD 2's "[name=<attribution>]".
// ---------------------------------------------------------------------------------------------------

test('DoD 2: `name=` carries the attribution when there is one, and is written `absent` when there is not', async () => {
    await withPage('attribution', {}, ({ page, fake }) => {
        fake.setClock(WINDOW_OPEN);
        fake.setStatus(windowOpenStatus(page));
        fake.deliver([
            longTaskEntry(1010.5, 120.4, []),
            longTaskEntry(1140.0, 60.6, [attributionOf('unknown', 'window')]),
            longTaskEntry(1220.0, 55.5, [attributionOf('script', 'iframe')])
        ]);

        const fields = fake.longFields();
        assert.equal(fields.length, 3, 'three long tasks, three lines: ' + fake.longLines().join(' | '));

        assert.equal(fields[0].name, 'absent',
            'an entry with an empty `attribution` must say `name=absent`, never a 0 and never a word ' +
            'that looks like an attribution: ' + fake.longLines()[0]);
        assert.equal(fields[1].name, 'unknown',
            'an attribution that names itself but no container is written by its own name: ' +
            fake.longLines()[1]);
        assert.equal(fields[2].name, 'script@iframe',
            'an attribution carrying a container names both: ' + fake.longLines()[2]);

        // The line is still one `k=v` line: a value with a space would cut it in half. The first token is
        // the marker itself, which is not a `k=v` token.
        for (const line of fake.longLines()) {
            assert.equal(line.split(' ').slice(1).every((token) => token.includes('=')), true,
                'a field of this line carries a space in its value, so the k=v line no longer parses: ' + line);
        }
    });
});

// ---------------------------------------------------------------------------------------------------
// 3. The window closes: the observer goes away with it. DoD 5's "撤掉", and DoD 4's honest absence.
// ---------------------------------------------------------------------------------------------------

test('DoD 5: the observer is disconnected at the first tree row, and nothing is written afterwards', async () => {
    await withPage('closed', {}, ({ page, fake }) => {
        fake.setClock(WINDOW_OPEN);
        fake.setStatus(windowOpenStatus(page));
        const observers = fake.perfObservers;
        assert.equal(observers.length, 1, 'no observer was created for the window, so there is nothing to ' +
            'disconnect and this case would pass on a channel that never measured anything');
        assert.equal(observers[0].disconnected, false,
            'the observer was disconnected before the window closed: the block it measures is not over');

        fake.deliver([longTaskEntry(1010.5, 120.4, [])]);
        fake.setClock(WINDOW_CLOSE);
        fake.addTreeRow();

        assert.equal(observers[0].disconnected, true,
            'the first tree row closed the window and the observer is still installed: DoD 5 says the ' +
            'observer comes off at the first tree row, and an observer left hanging keeps a callback ' +
            'alive for the whole session');

        fake.deliver([longTaskEntry(1900.1, 70.2, [])]);
        assert.equal(fake.longFieldsOfKind('longtask').length, 1,
            'a long task delivered after the close wrote a line: ' + fake.longLines().join(' | '));
    });
});

// ---------------------------------------------------------------------------------------------------
// 3b. Both roads in one window, and the two things that are NOT absences. DoD 2, DoD 3 and DoD 4.
//
// The measurement behind this shape is in `docs/evidence/split-600/README.md`: on the device the long-task
// road is faithful and still reports nothing across the block, while the frame road sees the whole window
// including a stretch of 100-112 ms with no frame in it. So both roads are taken, and a window that wrote
// frame-gap lines was measured - even when not one `kind=longtask` line came - and gets no `absent` line.
// ---------------------------------------------------------------------------------------------------

test('DoD 2, DoD 3: one window carries both kinds, and each kind keeps its own fields', async () => {
    await withPage('both-roads', {}, ({ page, fake }) => {
        fake.setClock(WINDOW_OPEN);
        fake.setStatus(windowOpenStatus(page));

        fake.deliver([longTaskEntry(1012.1, 60.4, [])]);
        fake.pumpFrame();
        fake.setClock(WINDOW_CLOSE);
        fake.addTreeRow();

        const tasks = fake.longFieldsOfKind('longtask');
        const gaps = fake.longFieldsOfKind('frame-gap');
        assert.equal(tasks.length, 1,
            'the window was opened and the long-task road wrote ' + tasks.length + ' line(s): ' +
            fake.longLines().join(' | '));
        assert.equal(gaps.length > 0, true,
            'the window was opened and the frame road wrote no line at all: ' + fake.longLines().join(' | ') +
            '. The frames are what turn a window with no long task in it into a table');
        assert.deepEqual(fake.longAbsent(), [],
            'a window that measured something wrote an `absent` line as well: ' +
            fake.longLines().join(' | ') +
            '. `absent` says the window was NOT measured; the reason slug is what a reader tells the two ' +
            'apart by, and a measured window must not wear it');

        // The two kinds are told apart by `kind=`, so a reader can count either one without the other.
        for (const one of tasks) {
            assert.equal(one.kind, 'longtask', 'a long-task line lost its own kind: ' + JSON.stringify(one));
        }
        for (const one of gaps) {
            assert.equal(one.kind, 'frame-gap', 'a frame-gap line lost its own kind: ' + JSON.stringify(one));
            assert.equal(one.start !== undefined && one.duration !== undefined, true,
                'a frame-gap line carries no start/duration pair: ' + JSON.stringify(one));
        }
    });
});

test('DoD 4: an armed observer that saw no entry, in a window with no frame road, says so - never a 0', async () => {
    await withPage('only-observer', { frames: false }, ({ page, fake }) => {
        fake.setClock(WINDOW_OPEN);
        fake.setStatus(windowOpenStatus(page));
        assert.equal(fake.perfObservers.length, 1, 'the observer was never armed, so this case measures nothing');
        fake.setClock(WINDOW_CLOSE);
        fake.addTreeRow();

        const lines = fake.longLines();
        assert.equal(lines.length, 1,
            'a window measured by an armed long-task observer and nothing else, with no entry in it, wrote ' +
            lines.length + ' line(s): ' + lines.join(' | ') + '. Silence here cannot be told apart from a ' +
            'channel that never ran - the one thing DoD 4 forbids is a table that cannot say "measured, ' +
            'and the answer is none"');
        const fields = fieldsOf(lines[0]);
        assert.equal(fields.state, 'absent',
            'the line must be written `absent`, not as a measurement of zero: ' + lines[0]);
        assert.equal(fields.reason, 'no-longtask-entries',
            'and it names the road that was missing an answer: ' + lines[0]);
        assert.equal(fields.start, undefined, 'an absent line carries no start=: ' + lines[0]);
        assert.equal(fields.duration, undefined, 'and no duration=: ' + lines[0]);
        assert.equal(lines[0].includes('=0 ') || lines[0].endsWith('=0'), false,
            'an absent line carried a 0, which reads back as a measurement: ' + lines[0]);
    });
});

test('DoD 2: a window with frame-gap lines and no long-task line is a reading, not an absence', async () => {
    await withPage('no-entries-with-frames', {}, ({ page, fake }) => {
        fake.setClock(WINDOW_OPEN);
        fake.setStatus(windowOpenStatus(page));
        // The device's shape: the observer is armed, no entry ever comes, and the frames carry the window.
        fake.pumpFrame();
        fake.pumpFrame();
        fake.setClock(WINDOW_CLOSE);
        fake.addTreeRow();

        assert.deepEqual(fake.longFieldsOfKind('longtask'), [],
            'this case needs a window with NO long task in it, and one was written: ' +
            fake.longLines().join(' | '));
        assert.equal(fake.longFieldsOfKind('frame-gap').length >= 3, true,
            'the frame road did not cover a window with no long task in it: ' + fake.longLines().join(' | ') +
            '. "No long task here" is only a reading when something measured the window anyway');
        assert.deepEqual(fake.longAbsent(), [],
            'the window was measured by the frame road and still wrote an `absent` line: ' +
            fake.longLines().join(' | ') + '. A reader would take that line to mean nothing was measured');
    });
});

// ---------------------------------------------------------------------------------------------------
// 4. The fallback: one frame chain, one line per stretch with no frame, and the sums must close. DoD 3.
// ---------------------------------------------------------------------------------------------------

test('DoD 3: with no `longtask` in the engine, one bounded frame chain writes one line per gap', async () => {
    await withPage('frame-gap', { longtask: false }, ({ page, fake }) => {
        fake.setClock(WINDOW_OPEN);
        fake.setStatus(windowOpenStatus(page));

        // The chain is armed and asks for exactly one frame, not for a stream of them.
        assert.equal(fake.frameRequests, 1,
            'opening the window asked for ' + fake.frameRequests + ' frame(s). A bounded chain asks for ' +
            'one, and asks for the next only when the one before it came');

        // Two frames come. The browser moves the clock one frame forward per frame, so the moments are
        // 997.9 -> 1014.6 -> 1031.3, and then the tree row lands at 1773.3 with no frame in between.
        fake.pumpFrame();
        fake.pumpFrame();
        fake.setClock(WINDOW_CLOSE);
        fake.addTreeRow();

        const fields = fake.longFields();
        assert.ok(fields.length >= 3,
            'three stretches with no frame in them (open -> frame 1, frame 1 -> frame 2, frame 2 -> the ' +
            'tree row) wrote ' + fields.length + ' line(s): ' + fake.longLines().join(' | '));

        for (const line of fake.longLines()) {
            const one = fieldsOf(line);
            assert.equal(one.kind, 'frame-gap',
                'the fallback writes `kind=frame-gap`, so a reader can tell it from a real long task: ' + line);
            assert.equal(one.page, PAGE, 'and the same page= as every other line of this load: ' + line);
            assert.equal(one.v, '1', 'and its own v=1: ' + line);
        }

        // One line per stretch, in order, each ending where the next begins.
        const spans = fields.map((one) => ({ start: Number(one.start), duration: Number(one.duration) }));
        assert.equal(spans[0].start, WINDOW_OPEN,
            'the first stretch does not begin where the window opened (' + msText(WINDOW_OPEN) + '): ' +
            fake.longLines()[0]);
        for (let index = 1; index < spans.length; index++) {
            const previous = spans[index - 1];
            assert.equal(msText(previous.start + previous.duration), msText(spans[index].start),
                'stretch ' + index + ' does not begin where the one before it ended, so the stretches are ' +
                'not a partition of the window: ' + fake.longLines().join(' | '));
        }

        // The stretches add back up to the window: a frame-gap table is a partition, and a leftover would
        // be a part of the block nobody accounted for.
        const total = spans.reduce((sum, one) => sum + one.duration, 0);
        const window = WINDOW_CLOSE - WINDOW_OPEN;
        assert.ok(Math.abs(total - window) <= 0.2,
            'the stretches add up to ' + msText(total) + ' ms against a window of ' + msText(window) +
            ' ms. The gap of ' + msText(window - total) + ' ms is time no line accounts for, which is ' +
            'exactly what this table must not have: ' + fake.longLines().join(' | '));
    });
});

test('DoD 1: an engine that does not DECLARE `longtask` is not asked for it - the fallback runs instead', async () => {
    await withPage('undeclared', { unsupported: true }, ({ page, fake }) => {
        fake.setClock(WINDOW_OPEN);
        fake.setStatus(windowOpenStatus(page));

        assert.equal(fake.perfObservers.length, 0,
            'the engine\'s own `supportedEntryTypes` does not list `longtask`, and the page constructed ' +
            'a PerformanceObserver anyway. An observer asked for an entry type the engine does not ' +
            'publish is silently inert: it would answer "no long task" for a window that was full of ' +
            'them, and DoD 1 exists to keep that guess out of the table');

        assert.equal(fake.frameRequests, 1,
            'the frame chain was not armed on a page whose engine does not publish `longtask`, so the ' +
            'window would be measured by nothing at all');

        fake.setClock(WINDOW_CLOSE);
        fake.addTreeRow();
        const kinds = fake.longFields().map((one) => one.kind);
        assert.equal(kinds.length > 0 && kinds.every((kind) => kind === 'frame-gap'), true,
            'the lines written on such an engine are not all `kind=frame-gap`: ' +
            JSON.stringify(kinds) + ' from ' + fake.longLines().join(' | '));
    });
});

test('DoD 3: the frame chain stops at its own bound - it asks for no more frames than it declares', async () => {
    await withPage('frame-bound', { longtask: false }, ({ page, fake }) => {
        const bound = page.LONG_MAX_FRAMES;
        assert.equal(Number.isInteger(bound) && bound >= 2 && bound <= 600, true,
            'the frame chain\'s bound must be published as LONG_MAX_FRAMES and be a small integer number ' +
            'of frames: ' + JSON.stringify(bound) + '. It is the one number that stops the chain being ' +
            'a loop');

        fake.setClock(WINDOW_OPEN);
        fake.setStatus(windowOpenStatus(page));
        // The tree row never comes: only the bound can stop this chain, and pumping far past it is what
        // a loop would turn into a hang or an unbounded table.
        const ran = fake.pump(bound + 40);

        assert.equal(ran, bound,
            'the browser ran ' + ran + ' frame callback(s) for a chain bounded at ' + bound + ': a chain ' +
            'that kept asking for the next frame is the loop DoD 3 forbids');
        assert.equal(fake.frameRequests, bound,
            'the page asked for ' + fake.frameRequests + ' frame(s) against a bound of ' + bound);
        assert.equal(fake.longLines().length, bound,
            'the bounded chain wrote ' + fake.longLines().length + ' line(s) for ' + bound + ' stretches');

        // The bound releases the observer too: nothing stays armed after the window is over.
        fake.pump(20);
        assert.equal(fake.frameRequests, bound,
            'after the bound the page asked for another frame: ' + fake.frameRequests + ' against a bound ' +
            'of ' + bound);
    });
});

test('DoD 5: the long-task line bound stops the observer - no window carries more lines than it declares', async () => {
    await withPage('line-bound', {}, ({ page, fake }) => {
        const bound = page.LONG_MAX_LINES;
        assert.equal(Number.isInteger(bound) && bound >= 4, true,
            'the long-task bound must be published as LONG_MAX_LINES and be a small positive integer: ' +
            JSON.stringify(bound) + '. It is the one number that keeps an engine publishing a task every ' +
            'few milliseconds from writing a line per task for the whole session');

        fake.setClock(WINDOW_OPEN);
        fake.setStatus(windowOpenStatus(page));
        const observers = fake.perfObservers;
        assert.equal(observers.length, 1,
            'the window never armed an observer, so this case measures nothing');

        // Two batches, the second one straddling the bound: the bound has to be enforced inside the
        // callback AND on the way out, so a check that only looked at the START of a batch would let the
        // extra entries through.
        fake.deliver(longTaskEntries(bound - 1, 1010.5));
        fake.deliver(longTaskEntries(2, 2000.0));

        const tasks = fake.longFieldsOfKind('longtask');
        assert.equal(tasks.length, bound,
            'a window bounded at ' + bound + ' lines wrote ' + tasks.length + ' long-task line(s): the ' +
            'bound is what keeps an observer from writing one line per task for the whole session, and a ' +
            'window over it is the observer nobody bounded. Lines: ' + fake.longLines().length);

        assert.equal(observers[0].disconnected, true,
            'the line bound was reached and the observer is still installed: reaching LONG_MAX_LINES ' +
            'disconnects it exactly as the first tree row does, or a page that keeps publishing tasks ' +
            'keeps this channel awake for the whole session (DoD 5)');

        // And nothing arrives after it: the lines the reader counts are the lines the window wrote.
        fake.deliver(longTaskEntries(1, 3000.0));
        assert.equal(fake.longFieldsOfKind('longtask').length, bound,
            'an entry delivered after the line bound wrote another line: ' +
            fake.longLines().length + ' line(s) against a bound of ' + bound);
    });
});

test('DoD 4: with neither a longtask observer nor a frame callback, the line says absent and why', async () => {
    await withPage('nothing', { longtask: false, frames: false }, ({ page, fake }) => {
        fake.setClock(WINDOW_OPEN);
        fake.setStatus(windowOpenStatus(page));

        const lines = fake.longLines();
        assert.equal(lines.length, 1,
            'a page with neither channel wrote ' + lines.length + ' line(s): ' + lines.join(' | ') +
            '. DoD 4 makes this a written result, not a silent one: the block then stays one block, ' +
            'and the report can say why');
        const fields = fieldsOf(lines[0]);
        assert.equal(fields.state, 'absent', 'the line must be `absent`: ' + lines[0]);
        assert.equal(fields.reason, 'no-longtask-no-frame',
            'the reason names both channels that were missing: ' + lines[0]);
        assert.equal(lines[0].includes('=0'), false,
            'an absent line carried a 0, which reads back as a measurement: ' + lines[0]);
    });
});

// ---------------------------------------------------------------------------------------------------
// 5. Nothing the user can see changes, and every listener goes away. DoD 5.
// ---------------------------------------------------------------------------------------------------

test('DoD 5: the channel writes no DOM, starts no timer, and destroy() takes the observer off', async () => {
    await withPage('no-write', {}, ({ page, fake, view }) => {
        fake.setClock(WINDOW_OPEN);
        fake.setStatus(windowOpenStatus(page));
        fake.deliver([longTaskEntry(1010.5, 120.4, [])]);
        assert.equal(fake.longLines().length, 1, 'the channel wrote no line, so this case has nothing to judge');

        assert.equal(fake.writes, fake.drivenWrites,
            'the recorder assigned to a page node (' + (fake.writes - fake.drivenWrites) + ' write(s) ' +
            'beyond the splash-status writes this case drove itself). The channel reads the clock and ' +
            'logs a line; one write here would change the screen it is measuring');

        const observers = fake.perfObservers;
        assert.equal(observers.length, 1, 'no observer was armed, so the teardown below proves nothing');
        view.destroy();
        assert.equal(observers[0].disconnected, true,
            'destroy() left the longtask observer installed: after teardown this page would keep ' +
            'writing lines about a boot that is over');

        fake.deliver([longTaskEntry(1200.0, 90.0, [])]);
        assert.equal(fake.longLines().length, 1,
            'an entry delivered after destroy() wrote a line: ' + fake.longLines().join(' | '));

        // The source half: the primitives this task forbids, and the one bounded chain it allows.
        const bare = bareSource();
        for (const [token, what] of [['setTimeout', 'a timer'], ['setInterval', 'an interval'],
            ['setImmediate', 'a deferred task'], ['sleep(', 'a sleep']]) {
            assert.equal(count(bare, token), 0,
                '`' + token + '` appears in the page-side recorder with its comments removed: that is ' +
                what + ', and a window measured after one is a window that was changed to be measurable');
        }
        assert.equal(count(bare, 'requestAnimationFrame(') <= 2, true,
            '`requestAnimationFrame(` appears ' + count(bare, 'requestAnimationFrame(') + ' time(s) in ' +
            'the recorder: the frame API is reached through one captured reference, and a second literal ' +
            'call site is a second chain nobody reads beside the first');
        assert.equal(typeof page.LONG_MAX_FRAMES, 'number',
            'the frame chain\'s bound must be published as LONG_MAX_FRAMES');
        assert.equal(typeof page.LONG_MAX_LINES, 'number',
            'the line bound must be published as LONG_MAX_LINES: the longtask observer is not allowed to ' +
            'stay armed without one');
        const reasons = Object.values(page.LONG_ABSENT_REASONS);
        assert.equal(reasons.includes('no-longtask-no-frame') && reasons.includes('no-longtask-entries'),
            true,
            'the absent reasons are published by slug so a reader can tell them apart - a `null` reason ' +
            'for every absence would put two different faults under one word: ' +
            JSON.stringify(page.LONG_ABSENT_REASONS));
    });
});
