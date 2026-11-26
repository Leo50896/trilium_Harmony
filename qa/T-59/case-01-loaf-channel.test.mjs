// Task: T-59 (job `split-600`) - cut the block `splash-application` -> first tree row a second time, with
// the browser's own LONG ANIMATION FRAME entries, so the pieces of a frame can be told apart: how much of
// it was script, how much of it was style and layout, and how much of it was neither.
//
// Traceability: `docs/tasks/tasks.md` v1, T-59's DoD items 1, 2, 4 and 6 (DoD 3's DOM-milestone fallback
// is the road this task does NOT take - the engine declares the entry type, which DoD 1 confirms - and
// DoD 5's device captures and DoD 7's one-line answer are not things a case can do: a case cannot see a
// phone).
//   1. the engine's own `PerformanceObserver.supportedEntryTypes` decides, and the verdict is a line of
//      its own: an engine that does not declare `long-animation-frame` is never asked for it, and the
//      line says which list it did declare;
//   2. one long animation frame, one line: `start`, `duration`, `blockingDuration`, the render phase
//      (and the part of it style and layout own, read off `styleAndLayoutStart`), and the scripts with
//      their count, their sum and each one's own duration;
//   4. nothing the user can see changes: no DOM write, no timer, and the observer is armed and taken off
//      with T-58's window - never on a window of its own;
//   6. this file goes red on a tree with no such channel (the red run recorded in the job folder's
//      `T-59-red.md`) and green once the channel is there.
//
// The lines this case pins (the shape `docs/tasks/tasks.md` v1 gives for T-59's Outputs):
//
//   [MEASURE-LOAF] v=1 page=<url> engine=<csv>
//   [MEASURE-LOAF] v=1 page=<url> start=<ms> duration=<ms> blocking=<ms> beforeRender=<ms> render=<ms>
//                                 styleLayout=<ms> scripts=<n> scriptMs=<ms> [scriptEach=<ms@src,...>]
//   [MEASURE-LOAF] v=1 page=<url> frames=0 armedMs=<ms>
//   [MEASURE-LOAF] v=1 page=<url> state=absent reason=<slug> [supported=<csv>]
//
// `styleLayout=` is ONE field and not the task row's `style=`/`layout=` pair, because the entry type
// publishes ONE style-and-layout start: `styleAndLayoutStart` divides the frame at a single instant, so a
// line carrying a style number and a layout number separately would publish a split the engine never
// made. The sum the row asks for - "the style and layout time `styleAndLayoutStart` gives" - is exactly
// this field, and DoD 2 words it that way.
//
// What the fake page fakes, and what it does not: it fakes the BROWSER - a page clock, a `MutationObserver`
// that hands the case's `setStatus()`/`addTreeRow()` calls to the callbacks watching those nodes, a
// `PerformanceObserver` constructor the case delivers entries to by hand, and a console that keeps what
// was logged. `install()` runs unmodified; nothing here reaches into the module's internals to make a
// reading easy.
//
// `QA_T59_OVERLAY` points this case at a copy of the overlay. That is how the second red run recorded in
// the job folder's `T-59-red.md` takes the whole channel away from the FINISHED file inside a throwaway
// copy under %TEMP%, instead of editing this repository to show a red.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, '..', '..');

/** The page side under test: the long-animation-frame channel, its fields and its bounds. */
const OVERLAY = process.env.QA_T59_OVERLAY ||
    join(repoRoot, 'compatibility', 'overlay', 'standalone', '95-page-phases.js');

/** The page the host asks about, WITH the query the shell really loads it under. */
const PAGE_WITH_QUERY = 'http://127.0.0.1:19281/index.html?mobile';

/** What `page=` must carry: origin plus path, query dropped - the same `pageOf()` the host applies. */
const PAGE = 'http://127.0.0.1:19281/index.html';

/** The moment the splash says "Loading the application…": the window this channel measures opens here. */
const WINDOW_OPEN = 997.9;

/** The moment the first tree row reaches the document: the window closes here. */
const WINDOW_CLOSE = 1773.3;

/** The line's own marker: a reader filters hilog on this exact string. */
const MARKER = '[MEASURE-LOAF]';

/** The marker T-58's channel owns; this case asserts the two never mix. */
const LONG_MARKER = '[MEASURE-LONG]';

/**
 * What ArkWeb's `PerformanceObserver.supportedEntryTypes` answers on this device, in the order the engine
 * printed it on T-58's spike and on this task's own DoD 1 run. The list carries both entry types, which is
 * the whole reason this task's road can be taken at all.
 */
const SUPPORTED = [
    'element', 'event', 'first-input', 'largest-contentful-paint', 'layout-shift',
    'long-animation-frame', 'longtask', 'mark', 'measure', 'navigation', 'paint', 'resource',
    'visibility-state'
];

/** One fresh module instance per case, so no case depends on the order another one ran in. */
async function loadOverlay(tag) {
    assert.equal(existsSync(OVERLAY), true,
        'the page side is missing: ' + OVERLAY + '. Without it nothing observes a long animation frame');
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

/** One script entry of a long animation frame, in the shape the browser hands the observer callback. */
function scriptTiming(startTime, duration, sourceURL) {
    return {
        entryType: 'script',
        startTime: startTime,
        duration: duration,
        invoker: 'FrameRequestCallback',
        invokerType: 'user-callback',
        sourceURL: sourceURL === undefined ? '' : sourceURL,
        sourceFunctionName: '',
        sourceCharPosition: 0,
        pauseDuration: 0,
        forcedStyleAndLayoutDuration: 0
    };
}

/**
 * One long animation frame entry, in the shape the browser hands a `PerformanceObserver` callback.
 *
 * The four moments are the whole decomposition: `startTime` is when the frame's own task began,
 * `renderStart` when the rendering steps began, `styleAndLayoutStart` when style and layout began, and
 * `startTime + duration` when the frame was over. The gaps between them are the three parts of a frame.
 */
function loafEntry(startTime, duration, renderStart, styleAndLayoutStart, blockingDuration, scripts) {
    return {
        entryType: 'long-animation-frame',
        name: 'long-animation-frame',
        startTime: startTime,
        duration: duration,
        renderStart: renderStart,
        styleAndLayoutStart: styleAndLayoutStart,
        blockingDuration: blockingDuration,
        firstUIEventTimestamp: 0,
        scripts: scripts === undefined ? [] : scripts
    };
}

/** A long task entry, in the shape T-58's road receives - delivered here to prove the roads stay apart. */
function longTaskEntry(startTime, duration) {
    return {
        entryType: 'longtask',
        name: 'self',
        startTime: startTime,
        duration: duration,
        attribution: []
    };
}

/**
 * A page good enough for `install()`: the three phase targets (`#splash-status`, `#splash`, `<body>`),
 * a document that delivers mutations to whoever watches those nodes, a clock, a `PerformanceObserver` the
 * case delivers entries to, and a console.
 *
 * Everything the case drives goes through this object - `setStatus()`, `addTreeRow()`, `deliver()` - so
 * the case never touches the overlay's own state.
 */
function makePage(options = {}) {
    let clock = 100;
    let writes = 0;
    let drivenWrites = 0;
    let statusText = '';
    const lines = [];
    const observers = [];
    const perfObservers = [];
    const performanceObservers = makePerformanceObserver(perfObservers, options);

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

    /** The one observer engine the file reaches for, for the DOM observers. */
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
            timeOrigin: 1764138000000,
            getEntriesByType: () => []
        }
    };
    if (options.noObserver !== true) {
        window.PerformanceObserver = performanceObservers;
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
        /** Every line the page logged, in order. */
        get lines() {
            return lines.slice();
        },
        /** The `[MEASURE-LOAF]` lines, which are the whole table this case is about. */
        loafLines() {
            return lines.filter((line) => line.startsWith(MARKER + ' '));
        },
        /** The `[MEASURE-LOAF]` lines, read into their fields. */
        loafFields() {
            return this.loafLines().map(fieldsOf);
        },
        /** The lines that measured one long animation frame (they carry a duration, not a verdict). */
        loafFrames() {
            return this.loafFields().filter((one) => one.duration !== undefined);
        },
        /** The lines that measured nothing. */
        loafAbsent() {
            return this.loafFields().filter((one) => one.state === 'absent');
        },
        /** The lines T-58's channel wrote - this case asserts none of them is a LoAF line. */
        longLines() {
            return lines.filter((line) => line.startsWith(LONG_MARKER + ' '));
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
        /** A tree row reaches the document: the moment the window closes. */
        addTreeRow() {
            fire(root, {
                type: 'childList',
                target: root,
                addedNodes: [{ nodeType: 1, matches: (selector) => selector === '.tn-tree-row', querySelector: () => null }],
                removedNodes: []
            });
        },
        /** The engine finishing one or more entries: one callback, one list. */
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
 * page reads to decide whether asking for `long-animation-frame` is worth anything - exactly what ArkWeb
 * was asked by DoD 1, and what this case fakes in every direction it can answer in.
 *
 *   - `supported: [<list>]` (the default is this device's real list) - an engine that answers;
 *   - `supported: null` - an engine that publishes the constructor but no list at all;
 *   - `noObserver: true` - an engine with no constructor at all;
 *   - `observeThrows: true` - an engine that has the constructor, declares the entry type, and then
 *     refuses `observe({ entryTypes: [...] })`. It is the fourth answer and it is not the third: an engine
 *     with no observer and an engine that refused one are two different faults with two different next
 *     steps, so the channel reports them with two different slugs.
 */
function makePerformanceObserver(registry, options) {
    class FakePerformanceObserver {
        constructor(callback) {
            this.callback = callback;
            this.options = null;
            this.disconnected = false;
            registry.push(this);
        }

        observe(observerOptions) {
            this.options = observerOptions;
            if (options.observeThrows === true) {
                throw new TypeError('entryTypes: the engine refused the list');
            }
        }

        disconnect() {
            this.disconnected = true;
        }

        takeRecords() {
            return [];
        }
    }
    FakePerformanceObserver.supportedEntryTypes = options.supported === undefined
        ? SUPPORTED : options.supported;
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
// 1. The engine decides, and says so in a line of its own. DoD 1.
// ---------------------------------------------------------------------------------------------------

test('DoD 1: the engine verdict is a line, and the one observer the window arms carries both roads', async () => {
    await withPage('engine', {}, ({ page, fake }) => {
        assert.equal(page.LOAF_MARKER, MARKER,
            'the page side must publish LOAF_MARKER: a reader filters hilog on that exact string, and a ' +
            'case that accepted another spelling would be measuring a different channel');

        fake.setClock(WINDOW_OPEN);
        fake.setStatus(windowOpenStatus(page));

        const lines = fake.loafLines();
        assert.equal(lines.length, 1,
            'opening the window wrote ' + lines.length + ' `[MEASURE-LOAF]` line(s): ' + lines.join(' | ') +
            '. DoD 1 asks the engine first, and its answer is what makes every later line readable: a ' +
            'table with no verdict cannot be told apart from a channel that never ran');

        const verdict = fieldsOf(lines[0]);
        assert.equal(verdict.engine, SUPPORTED.join(','),
            'the verdict line must carry `PerformanceObserver.supportedEntryTypes` verbatim, so the run ' +
            'itself proves the entry type was declared: ' + lines[0]);
        assert.equal(verdict.v, '1', 'the line carries its own v=1: ' + lines[0]);
        assert.equal(verdict.page, PAGE,
            'page= is origin plus path with the query dropped (the same pageOf() the host applies), so ' +
            'this table and the phase lines of one load can be read side by side: ' + lines[0]);
        assert.equal(verdict.state, undefined, 'a verdict is not an absence: ' + lines[0]);

        const observers = fake.perfObservers;
        assert.equal(observers.length, 1,
            'opening the window created ' + observers.length + ' PerformanceObserver(s). Both roads share ' +
            'the window T-58 opened and are taken off by the same call, so one observer carrying two entry ' +
            'types is the whole of DoD 4\'s "same window, same teardown"; a second observer is a second ' +
            'teardown to forget');
        const types = observers[0].options && observers[0].options.entryTypes;
        assert.ok(Array.isArray(types) && types.includes('longtask'),
            'the observer is no longer asked for `longtask`, so T-58\'s road was dropped to make room for ' +
            'this one: ' + JSON.stringify(types));
        assert.ok(Array.isArray(types) && types.includes('long-animation-frame'),
            'the observer is not asked for `long-animation-frame`, so this channel would never receive an ' +
            'entry: ' + JSON.stringify(types));
    });
});

test('DoD 1: an engine that does not declare the entry type is not asked for it, and the line names what it did declare', async () => {
    const declared = ['mark', 'measure', 'longtask'];
    await withPage('undeclared', { supported: declared }, ({ page, fake }) => {
        fake.setClock(WINDOW_OPEN);
        fake.setStatus(windowOpenStatus(page));

        const types = fake.perfObservers[0] && fake.perfObservers[0].options.entryTypes;
        assert.ok(Array.isArray(types) && !types.includes('long-animation-frame'),
            'the engine\'s own `supportedEntryTypes` does not list `long-animation-frame` and the page ' +
            'asked for it anyway: ' + JSON.stringify(types) + '. An observer asked for an entry type the ' +
            'engine does not publish would answer "no long frame" for a window full of them');

        // The engine cannot deliver what it was not asked for; the fake delivers anyway, and the road
        // must still refuse the entry rather than write a line it never armed for.
        fake.deliver([loafEntry(1200.0, 90.0, 1210.0, 1260.0, 40.0, [])]);

        const lines = fake.loafLines();
        assert.equal(lines.length, 1,
            'a window whose engine does not declare the entry type wrote ' + lines.length +
            ' `[MEASURE-LOAF]` line(s): ' + lines.join(' | ') + '. DoD 1\'s answer here is one line, and ' +
            'nothing else');
        const verdict = fieldsOf(lines[0]);
        assert.equal(verdict.state, 'absent', 'the line must be an absence: ' + lines[0]);
        assert.equal(verdict.reason, 'no-entry-types',
            'and it must name the road that was missing: ' + lines[0]);
        assert.equal(verdict.supported, declared.join(','),
            'and it must carry the list the engine DID declare, or the report cannot say what was ' +
            'checked: ' + lines[0]);
        assert.equal(verdict.duration, undefined, 'an absent line carries no duration=: ' + lines[0]);
        assert.equal(verdict.start, undefined, 'and no start=: ' + lines[0]);

        // T-58's road is untouched by this channel's absence.
        fake.deliver([longTaskEntry(1300.0, 70.0)]);
        assert.equal(fake.longLines().length, 1,
            'the long-task road of the same window wrote ' + fake.longLines().length + ' line(s) after ' +
            'this channel reported its own absence: ' + fake.longLines().join(' | '));
    });
});

test('DoD 1: an engine that publishes no `supportedEntryTypes` at all says so rather than guessing', async () => {
    await withPage('no-list', { supported: null }, ({ page, fake }) => {
        fake.setClock(WINDOW_OPEN);
        fake.setStatus(windowOpenStatus(page));

        const lines = fake.loafLines();
        assert.equal(lines.length, 1,
            'the window wrote ' + lines.length + ' LoAF line(s): ' + lines.join(' | '));
        const verdict = fieldsOf(lines[0]);
        assert.equal(verdict.state, 'absent', 'the line must be an absence: ' + lines[0]);
        assert.equal(verdict.reason, 'no-supported-list',
            'an engine that publishes no `supportedEntryTypes` cannot be asked whether it carries the ' +
            'entry type, and the line must say that rather than guess: ' + lines[0]);
        assert.equal(lines[0].includes('=0'), false,
            'an absent line carried a 0, which reads back as a measurement: ' + lines[0]);
    });
});

test('DoD 1: an engine with no `PerformanceObserver` at all says `no-observer`', async () => {
    await withPage('no-constructor', { noObserver: true }, ({ page, fake }) => {
        fake.setClock(WINDOW_OPEN);
        fake.setStatus(windowOpenStatus(page));

        const lines = fake.loafLines();
        assert.equal(lines.length, 1,
            'the window wrote ' + lines.length + ' LoAF line(s): ' + lines.join(' | '));
        const verdict = fieldsOf(lines[0]);
        assert.equal(verdict.state, 'absent', 'the line must be an absence: ' + lines[0]);
        assert.equal(verdict.reason, 'no-observer', 'and name the missing road: ' + lines[0]);
    });
});

test('DoD 1: an engine that declares the entry type and then refuses the observer is `arm-refused`, not `no-observer`', async () => {
    await withPage('arm-refused', { observeThrows: true }, ({ page, fake }) => {
        fake.setClock(WINDOW_OPEN);
        fake.setStatus(windowOpenStatus(page));

        const lines = fake.loafLines();
        assert.equal(lines.length, 1,
            'the window wrote ' + lines.length + ' LoAF line(s): ' + lines.join(' | ') +
            '. This engine has a PerformanceObserver, declares the entry type and throws when asked to ' +
            'observe it - the channel must still say, in one line, which of those three facts held');
        const verdict = fieldsOf(lines[0]);
        assert.equal(verdict.state, 'absent', 'the line must be an absence: ' + lines[0]);
        assert.equal(verdict.reason, 'arm-refused',
            'the engine declared `long-animation-frame` and REFUSED the observer, and that is a different ' +
            'fault from an engine that publishes no observer at all - one says "upgrade the engine", the ' +
            'other says "this entry type is declared but not servable", and a slug exists to keep the two ' +
            'apart: ' + lines[0]);
        assert.equal(verdict.supported, undefined,
            'a refusal happened after the engine declared its list, so the list is not what was missing ' +
            'here: ' + lines[0]);

        // The other fault must not wear the same word.
        assert.equal(fake.loafFields().some((one) => one.reason === 'no-observer'), false,
            'the refused arm was reported as `no-observer`, which is the engine with no observer at all: ' +
            'two different faults under one slug is exactly what the slug set exists to prevent: ' +
            lines.join(' | '));
    });
});

// ---------------------------------------------------------------------------------------------------
// 2. One long animation frame, one line: the frame's parts. DoD 2.
// ---------------------------------------------------------------------------------------------------

test('DoD 2: one long animation frame writes one line whose every field is the entry\'s own number', async () => {
    await withPage('one-frame', {}, ({ page, fake }) => {
        fake.setClock(WINDOW_OPEN);
        fake.setStatus(windowOpenStatus(page));

        // A frame of 98.5 ms: its own task takes 4.0 ms, the rendering steps take the rest, and style
        // and layout begin 34.5 ms before the frame is over.
        fake.deliver([loafEntry(1616.0, 98.5, 1620.0, 1680.0, 48.5, [
            scriptTiming(1621.0, 12.5, 'http://127.0.0.1:19281/src/mobile_layout-a1b2c3.js'),
            scriptTiming(1650.0, 4.0, '')
        ])]);

        const frames = fake.loafFrames();
        assert.equal(frames.length, 1,
            'one long animation frame wrote ' + frames.length + ' frame line(s): ' +
            fake.loafLines().join(' | '));
        const one = frames[0];
        const raw = fake.loafLines().filter((text) => text.includes(' duration='))[0];

        assert.equal(one.start, msText(1616.0),
            'start= is the entry\'s own startTime on the page clock, not the moment the callback ran: ' + raw);
        assert.equal(one.duration, msText(98.5), 'duration= is the entry\'s own duration: ' + raw);
        assert.equal(one.blocking, msText(48.5),
            'blocking= is the entry\'s own `blockingDuration` - the part of the frame the main thread ' +
            'held past 50 ms - and not a number recomputed here: ' + raw);
        assert.equal(one.beforeRender, msText(4.0),
            'beforeRender= is `renderStart - startTime`: what the frame spent before its rendering steps ' +
            'began, which is where a script that is not a render callback lands: ' + raw);
        assert.equal(one.render, msText(94.5),
            'render= is `startTime + duration - renderStart`: the whole rendering phase: ' + raw);
        assert.equal(one.styleLayout, msText(34.5),
            'styleLayout= is `startTime + duration - styleAndLayoutStart`, i.e. the style and layout time ' +
            '`styleAndLayoutStart` gives (DoD 2). It is ONE field because the engine publishes ONE ' +
            'instant: a style number beside a layout number would be a split the browser never made: ' + raw);
        assert.equal(one.scripts, '2',
            'scripts= is how many script entries the frame carries: ' + raw);
        assert.equal(one.scriptMs, msText(16.5),
            'scriptMs= is the sum of the script entries\' own durations: ' + raw);
        assert.equal(one.scriptEach, '12.5@mobile_layout-a1b2c3.js,4.0@-',
            'scriptEach= carries each script\'s own duration and the file it ran in (the basename, `-` ' +
            'when the engine names no file), or DoD 2\'s "each one\'s duration" is a count with nothing ' +
            'behind it: ' + raw);

        // The parts close: what the frame spent before rendering plus the rendering phase is the frame.
        assert.equal(msText(Number(one.beforeRender) + Number(one.render)), msText(98.5),
            'the two halves do not add back up to duration=, so a part of the frame is unaccounted for: ' +
            raw);

        assert.equal(one.state, undefined, 'a frame that measured something is not `absent`: ' + raw);
        assert.equal(one.reason, undefined, 'a frame that measured something carries no reason=: ' + raw);
    });
});

test('DoD 2: a frame with no scripts still writes its line, with `scripts=0` and no detail token', async () => {
    await withPage('no-scripts', {}, ({ page, fake }) => {
        fake.setClock(WINDOW_OPEN);
        fake.setStatus(windowOpenStatus(page));
        fake.deliver([loafEntry(1616.0, 60.0, 1616.0, 1640.0, 10.0, [])]);

        const frames = fake.loafFrames();
        assert.equal(frames.length, 1, 'one frame, one line: ' + fake.loafLines().join(' | '));
        assert.equal(frames[0].scripts, '0',
            'a frame with no script entry still says `scripts=0`: the count is a reading, and a missing ' +
            'count would read as a field nobody filled in: ' + fake.loafLines().join(' | '));
        assert.equal(frames[0].scriptEach, undefined,
            'a frame with no script carries no `scriptEach=` token: an empty list would be a field to ' +
            'parse for nothing');
        assert.equal(frames[0].beforeRender, msText(0),
            'renderStart equal to startTime is a real 0 in this field - the frame spent no time before ' +
            'its rendering steps - and it is not the absence this channel refuses');
    });
});

// ---------------------------------------------------------------------------------------------------
// 3. A window with no long animation frame in it. DoD 2's negative answer is still a line.
// ---------------------------------------------------------------------------------------------------

test('DoD 2: an armed window with no long animation frame writes `frames=0`, and that is not an absence', async () => {
    await withPage('zero-frames', {}, ({ page, fake }) => {
        fake.setClock(WINDOW_OPEN);
        fake.setStatus(windowOpenStatus(page));
        fake.setClock(WINDOW_CLOSE);
        fake.addTreeRow();

        const lines = fake.loafLines();
        assert.equal(lines.length, 2,
            'a window measured by an armed observer with no long frame in it wrote ' + lines.length +
            ' line(s): ' + lines.join(' | ') + '. Two are expected - the engine verdict, then the count ' +
            '- because silence here cannot be told apart from a channel that never ran');
        assert.deepEqual(fake.loafFrames(), [],
            'this case needs a window with no long animation frame in it: ' + lines.join(' | '));

        const counted = fieldsOf(lines[1]);
        assert.equal(counted.frames, '0',
            'the second line must count the frames this window saw, even when the count is zero: ' +
            lines[1]);
        assert.equal(counted.armedMs, msText(WINDOW_CLOSE - WINDOW_OPEN),
            'and it must say how much of the window the observer was actually armed for, or a short ' +
            'window and a silent channel read the same: ' + lines[1]);
        assert.equal(counted.state, undefined,
            'a window the observer watched from end to end is measured, and a measured window must not ' +
            'wear the `absent` slug: ' + lines[1]);
        assert.equal(counted.reason, undefined, 'and it carries no reason=: ' + lines[1]);
        assert.deepEqual(fake.loafAbsent(), [],
            'the window was measured and still wrote an `absent` line: ' + lines.join(' | '));
    });
});

test('DoD 4: a window that never opens says so for this channel too', async () => {
    await withPage('no-window', {}, ({ page, fake }) => {
        // The first tree row arrives without any splash status having opened the window.
        fake.setClock(WINDOW_CLOSE);
        fake.addTreeRow();

        const lines = fake.loafLines();
        assert.equal(lines.length, 1,
            'closing a window that never opened wrote ' + lines.length + ' LoAF line(s): ' +
            lines.join(' | ') + '. A channel that writes nothing at all cannot be told apart from one ' +
            'that never ran, and "there was no stretch to measure" is not "the stretch measured nothing"');
        const verdict = fieldsOf(lines[0]);
        assert.equal(verdict.state, 'absent', 'the line must be an absence: ' + lines[0]);
        assert.equal(verdict.reason, 'no-window', 'and it must name the missing window: ' + lines[0]);
    });
});

// ---------------------------------------------------------------------------------------------------
// 4. The same window, the same teardown. DoD 4.
// ---------------------------------------------------------------------------------------------------

test('DoD 4: the LoAF road is taken off at the first tree row, with T-58\'s observer, and nothing follows', async () => {
    await withPage('teardown', {}, ({ page, fake }) => {
        fake.setClock(WINDOW_OPEN);
        fake.setStatus(windowOpenStatus(page));
        const observers = fake.perfObservers;
        assert.equal(observers.length, 1, 'no observer was armed, so this case proves nothing');
        assert.equal(observers[0].disconnected, false,
            'the observer was disconnected before the window closed: the block it measures is not over');

        fake.deliver([loafEntry(1200.0, 90.0, 1210.0, 1260.0, 40.0, [])]);
        assert.equal(fake.loafFrames().length, 1,
            'the frame delivered inside the window wrote no line, so "nothing follows the close" below ' +
            'would hold on a channel that recorded nothing at all');
        fake.setClock(WINDOW_CLOSE);
        fake.addTreeRow();

        assert.equal(observers[0].disconnected, true,
            'the first tree row closed the window and the observer carrying this road is still installed: ' +
            'DoD 4 says this channel opens and closes with T-58\'s window, and an observer left hanging ' +
            'keeps a callback alive for the whole session');

        const before = fake.loafFrames().length;
        fake.deliver([loafEntry(1900.0, 80.0, 1910.0, 1950.0, 30.0, [])]);
        assert.equal(fake.loafFrames().length, before,
            'a frame delivered after the close wrote a line: ' + fake.loafLines().join(' | '));
    });
});

test('DoD 4: destroy() takes the LoAF road off with everything else', async () => {
    await withPage('destroy', {}, ({ page, fake, view }) => {
        fake.setClock(WINDOW_OPEN);
        fake.setStatus(windowOpenStatus(page));
        const observers = fake.perfObservers;
        assert.equal(observers.length, 1, 'no observer was armed, so the teardown below proves nothing');

        fake.deliver([loafEntry(1200.0, 90.0, 1210.0, 1260.0, 40.0, [])]);
        assert.equal(fake.loafFrames().length, 1,
            'the frame delivered before destroy() wrote no line, so the teardown below would hold on a ' +
            'channel that recorded nothing at all');

        view.destroy();
        assert.equal(observers[0].disconnected, true,
            'destroy() left the observer carrying this road installed: after teardown this page would ' +
            'keep writing lines about a boot that is over');
        fake.deliver([loafEntry(1300.0, 90.0, 1310.0, 1360.0, 40.0, [])]);
        assert.equal(fake.loafFrames().length, 1,
            'a frame delivered after destroy() wrote a line: ' + fake.loafLines().join(' | '));
    });
});

// ---------------------------------------------------------------------------------------------------
// 5. Nothing the user can see changes, and the two channels stay apart. DoD 4, and DoD 2's "own channel".
// ---------------------------------------------------------------------------------------------------

test('DoD 4: the channel writes no DOM, starts no timer, and never borrows T-58\'s marker', async () => {
    await withPage('no-write', {}, ({ page, fake }) => {
        fake.setClock(WINDOW_OPEN);
        fake.setStatus(windowOpenStatus(page));
        // T-58's road answers in the same window, so the two tables can be compared line for line.
        fake.deliver([loafEntry(1200.0, 90.0, 1210.0, 1260.0, 40.0, []), longTaskEntry(1400.0, 65.0)]);
        assert.equal(fake.loafFrames().length, 1, 'the channel wrote no frame line, so this case has ' +
            'nothing to judge');
        assert.equal(fake.longLines().length, 1, 'T-58\'s road wrote nothing in the same window, so the ' +
            'separation below is untested');

        assert.equal(fake.writes, fake.drivenWrites,
            'the recorder assigned to a page node (' + (fake.writes - fake.drivenWrites) + ' write(s) ' +
            'beyond the splash-status writes this case drove itself). The channel reads the entries and ' +
            'logs a line; one write here would change the screen it is measuring');

        // The two channels keep their own markers: a reader counting `[MEASURE-LONG]` lines must keep
        // being able to tell T-58's table from this one.
        for (const text of fake.loafLines()) {
            assert.equal(text.startsWith(MARKER + ' '), true, 'a LoAF line lost its marker: ' + text);
        }
        for (const text of fake.longLines()) {
            assert.equal(text.includes(MARKER), false,
                'a `[MEASURE-LONG]` line carries this channel\'s marker as well: ' + text);
        }

        const bare = bareSource();
        for (const [token, what] of [['setTimeout', 'a timer'], ['setInterval', 'an interval'],
            ['setImmediate', 'a deferred task'], ['sleep(', 'a sleep']]) {
            assert.equal(count(bare, token), 0,
                '`' + token + '` appears in the page-side recorder with its comments removed: that is ' +
                what + ', and a window measured after one is a window that was changed to be measurable');
        }
        assert.equal(typeof page.LOAF_MAX_LINES, 'number',
            'the line bound must be published as LOAF_MAX_LINES: the observer is shared with T-58, so ' +
            'this road needs a bound of its own rather than borrowing the other one\'s');
        const reasons = Object.values(page.LOAF_ABSENT_REASONS);
        for (const slug of ['no-observer', 'arm-refused', 'no-supported-list', 'no-entry-types',
            'no-window']) {
            assert.equal(reasons.includes(slug), true,
                'the absence reasons are published by slug so a reader can tell them apart - ' + slug +
                ' is missing from ' + JSON.stringify(page.LOAF_ABSENT_REASONS));
        }
    });
});
