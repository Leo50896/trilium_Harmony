// Task: T-01 (job page-boot) — 页面侧打点：把页面的最后 1.5 秒切成有名字的几段.
// Traceability: `docs/tasks/tasks.md` T-01 DoD 1 (each phase has a name, a millisecond and where it
//   came from, and an unobservable phase is honestly missing), DoD 3 (the measurement changes no
//   behaviour: no waiting, no polling) and DoD 4 (the case can go red, and it asserts exactly three
//   things: the injected file reaches the bundle before the page's own scripts, every phase name
//   appears once in one load's line set, and a phase nothing observed is never rendered as a value).
//
// It proves four things the page side of this task is worth anything for:
//
//   1. the new overlay file is picked up by `overlayTags()`, and the packed page asks for it inside
//      `<head>` and before the upstream entry script — a file that sits in the bundle and is never
//      loaded would make every line below a report about nothing;
//   2. one load renders every phase name EXACTLY once — the set is closed, so a reader counting
//      `phase=` lines can tell a complete table from a short one;
//   3. a phase nothing observed is `state=absent reason=<slug>` and never a number, and a phase the
//      page could not observe this run carries the reason the page gave, not a default that hides it;
//   4. the module waits for nothing unbounded: no timer, no interval, no poll, and no frame request
//      that a loop could repeat. The task's whole premise is that the measurement must not change the
//      thing it measures (PRD 不在范围内 3), and a `setTimeout` in this file would be that change,
//      however small. A frame request is the one wait the resume path needs (T-57; CRD 0001 item 4),
//      so it is bounded rather than banned - at most two call sites, none inside a body that loops.
//
// The DOM is a small fake, the shape `qa/T-27/download-status.test.mjs` uses: it fakes the page, not
// the overlay — the overlay under test runs unmodified. Nothing here touches a device or a build.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { OVERLAY_DIRECTORY, overlayTags } from '../../compatibility/build/inject.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, '..', '..');
const OVERLAY_FILE = '95-page-phases.js';
const OVERLAY_PATH = join(repoRoot, ...OVERLAY_DIRECTORY.split('/'), OVERLAY_FILE);
const PACKED_INDEX = join(repoRoot, 'entry', 'src', 'main', 'resources', 'rawfile', 'standalone', 'index.html');
const HOST_FILE = join(repoRoot, 'entry', 'src', 'main', 'ets', 'host', 'PageReport.ets');

/** The page the loopback server answers; the same value the `[MEASURE]` lines carry. */
const PAGE = 'http://127.0.0.1:19281/index.html';

/** The keywords whose `(…) {` block is a statement's body and NOT a function's: see opensFunctionBody. */
const CONTROL_KEYWORDS = ['if', 'for', 'while', 'switch', 'catch', 'with'];

/** One fresh module instance per case, so no case depends on the order another one ran in. */
async function loadModule(tag) {
    assert.equal(existsSync(OVERLAY_PATH), true,
        'compatibility/overlay/standalone/' + OVERLAY_FILE + ' does not exist. It is the whole page side ' +
        'of this task: without it the page records no phase moment and every later line has nothing to say');
    return import(pathToFileURL(OVERLAY_PATH).href + '?case=' + tag);
}

// ---------------------------------------------------------------------------------------------------
// 1. The injection route: a file in the overlay directory, a tag in `<head>`, before the app boots.
// ---------------------------------------------------------------------------------------------------

test('DoD 4: overlayTags() picks the new file up, as a module in <head>, and the packed page asks for it first', () => {
    const names = readdirSync(join(repoRoot, ...OVERLAY_DIRECTORY.split('/')), { withFileTypes: true })
        .filter((entry) => entry.isFile())
        .map((entry) => entry.name);
    assert.equal(names.includes(OVERLAY_FILE), true, OVERLAY_FILE + ' is not in ' + OVERLAY_DIRECTORY);

    const tags = overlayTags(names);
    const mine = tags.filter((tag) => tag.attrs.src === 'overlay/' + OVERLAY_FILE);
    assert.equal(mine.length, 1, 'overlayTags() must turn the file into exactly one <script> tag');
    assert.equal(mine[0].tag, 'script');
    assert.equal(mine[0].attrs.type, 'module', 'it imports nothing, but <head> order is module order');
    assert.equal(mine[0].injectTo, 'head-prepend',
        'a tag that is not prepended into <head> would run after the app has booted, and would then ' +
        'record nothing at all about the boot');

    // The bundle is what the phone loads, and it is where the order is decided - so the assertion
    // reads the packed page, not the intention. Its second half is the reason this case goes red
    // until the build has run once since the file was added.
    assert.equal(existsSync(PACKED_INDEX), true, 'the packed standalone/index.html is missing: ' + PACKED_INDEX);
    const html = readFileSync(PACKED_INDEX, 'utf8');
    const tagAt = html.indexOf('overlay/' + OVERLAY_FILE);
    assert.notEqual(tagAt, -1,
        'the packed index.html never asks for overlay/' + OVERLAY_FILE + '. Either the build has not been ' +
        'run since the file was added, or overlayTags() stopped picking it up - in both cases the phone ' +
        'loads a page whose phase recorder does not exist');

    const head = /<head\b[^>]*>[\s\S]*?<\/head>/i.exec(html);
    assert.notEqual(head, null, 'the packed page must still have a <head>');
    const headEnd = head.index + head[0].length;
    assert.equal(tagAt < headEnd, true,
        'the tag for ' + OVERLAY_FILE + ' is outside <head>: a module script there executes after the ' +
        'document has been parsed, and the phases it is supposed to bound have already happened');

    const entry = /<script\b[^>]*src="\.\/src\/main-[^"]+\.js"/i.exec(html);
    assert.notEqual(entry, null, 'the packed page must still name the upstream entry script');
    assert.equal(tagAt < entry.index, true,
        'the tag for ' + OVERLAY_FILE + ' comes after the upstream entry script: upstream boots first and ' +
        'every moment this file records is already late by the whole boot');
});

// ---------------------------------------------------------------------------------------------------
// 2. The closed set: one line per phase, in the order the boot happens.
// ---------------------------------------------------------------------------------------------------

test('DoD 4: one load renders every phase name exactly once, and the set is closed and ordered', async () => {
    const phases = await loadModule('closed-set');
    assert.equal(phases.PHASE_MARKER, '[MEASURE-PHASE]',
        'the marker is what a reader filters hilog on; it must not be "[MEASURE] ", whose 35-line set ' +
        'one page load publishes (host-events.md)');
    assert.equal(Array.isArray(phases.PHASE_NAMES), true);
    assert.equal(new Set(phases.PHASE_NAMES).size, phases.PHASE_NAMES.length, 'no name may appear twice');

    // Every phase observed: the render must still write one line for each, and no line for anything else.
    const recorder = phases.createRecorder({ now: () => 2000 });
    for (const [index, name] of phases.PHASE_NAMES.entries()) {
        assert.equal(recorder.mark(name, 100 + index * 10), true, name + ' must be recordable');
    }
    const answer = JSON.parse(recorder.render(PAGE));
    assert.equal(answer.v, 1, 'v is the answer format; a reader that meets another version must refuse it');
    assert.equal(answer.page, PAGE, 'the answer names the page the lines are about');
    assert.equal(answer.lines.length, phases.PHASE_NAMES.length + 1,
        'one line per phase plus the summary, whatever the page managed to observe');

    for (const [index, name] of phases.PHASE_NAMES.entries()) {
        const lines = answer.lines.filter((line) => line.includes(' phase=' + name + ' '));
        assert.equal(lines.length, 1, name + ' is rendered ' + lines.length + ' time(s); a closed set ' +
            'renders each name exactly once, so a reader can count lines and know whether the table is whole');
        const expected = ' phase=' + name + ' ms=' + (100 + index * 10).toFixed(1);
        assert.equal(lines[0], '[MEASURE-PHASE] v=1 page=' + PAGE + expected,
            'the line is the shape T-02 parses: marker, v, page, phase, and a page-clock millisecond');
    }

    const summary = answer.lines[answer.lines.length - 1];
    assert.equal(summary, '[MEASURE-PHASE] v=1 page=' + PAGE + ' summary phases=' +
        phases.PHASE_NAMES.length + '/' + phases.PHASE_NAMES.length + ' absent=0 sampled=2000.0',
        'the summary counts one pass and names the moment the host asked');
});

// ---------------------------------------------------------------------------------------------------
// 3. What nothing observed is absent, with its reason — never a number, never silence.
// ---------------------------------------------------------------------------------------------------

test('DoD 1: a phase nothing observed is state=absent reason=<slug>, and never a value', async () => {
    const phases = await loadModule('absent');
    const recorder = phases.createRecorder({ now: () => 2000 });
    recorder.mark('script-start', 12.5);

    // The two phases this page CANNOT see honestly (code map G-01): neither has a signal of its own,
    // and the file must not borrow one that merely looks like one.
    const answer = JSON.parse(recorder.render(PAGE));
    for (const name of ['db-open', 'upstream-mounted']) {
        const line = answer.lines.find((entry) => entry.includes(' phase=' + name + ' '));
        assert.match(line, new RegExp(' phase=' + name + ' state=absent reason=[a-z0-9-]+$'),
            name + ' has no honest signal inside the page, so it must be reported absent with a reason ' +
            'and never with a substituted moment');
        assert.equal(line.includes('ms='), false, name + ' must not carry a millisecond it never measured');
    }

    // A phase that WAS observable this run but was not reached keeps the reason the page gave it,
    // rather than the default that would hide why.
    assert.equal(recorder.miss('splash-hidden', 'no-splash'), true);
    const withReason = JSON.parse(recorder.render(PAGE));
    const splash = withReason.lines.find((entry) => entry.includes(' phase=splash-hidden '));
    assert.equal(splash, '[MEASURE-PHASE] v=1 page=' + PAGE + ' phase=splash-hidden state=absent reason=no-splash',
        'the reason the page recorded is what a reader sees: "the default reason" and "this run had no ' +
        '#splash at all" are different facts');

    // A phase that was observed cannot also be absent, and the summary counts what really happened.
    assert.equal(recorder.miss('script-start', 'no-splash'), false,
        'an observed phase must keep its moment: a later "absent" cannot erase a measurement');
    const final = JSON.parse(recorder.render(PAGE));
    const summary = final.lines[final.lines.length - 1];
    assert.match(summary, / summary phases=1\//, 'exactly one phase was observed');
    assert.match(summary, new RegExp(' absent=' + (phases.PHASE_NAMES.length - 1) + ' '),
        'every other name in the closed set is accounted for as absent');
});

test('DoD 4: a name outside the closed set is refused, so a typo cannot invent a phase', async () => {
    const phases = await loadModule('unknown-name');
    const recorder = phases.createRecorder({ now: () => 2000 });
    assert.throws(() => recorder.mark('domcontentloaded', 5), TypeError,
        'a name that is not in PHASE_NAMES must throw here, where the stack still says who wrote it');
    assert.throws(() => recorder.miss('bogus', 'whatever'), TypeError);
    const answer = JSON.parse(recorder.render(PAGE));
    assert.equal(answer.lines.some((line) => line.includes('domcontentloaded')), false,
        'the refused name must not reach the line set');
    assert.equal(answer.lines.length, phases.PHASE_NAMES.length + 1,
        'a refused name must not lengthen the set either');
});

// ---------------------------------------------------------------------------------------------------
// 4. The wiring: what the page can observe, it records; and it creates no global it does not own.
// ---------------------------------------------------------------------------------------------------

test('DoD 1: install() records the moments the browser hands over, and disconnects each observer when done', async () => {
    const phases = await loadModule('wiring');
    const page = makePage();
    // The injected clock is a constant, on purpose: every phase whose moment comes from the clock
    // reads exactly 1900, and the two that come from the browser's own timeline read the fake page's
    // numbers (210.5 and 480.75). A pipeline that stored 0, that mixed the two sources up, or whose
    // `now` default went wrong cannot satisfy both halves of that.
    const view = phases.install({ window: page.window, document: page.document, now: () => 1900 });
    assert.equal(view.mounted, true, 'install() must mount against a real document');

    // script-start: the first thing the module can observe is that it ran.
    assert.equal(phaseMsOf(page, phases, 'script-start'), 1900,
        'script-start is the one moment no observer is needed for, and it must be the page clock');

    // dom-ready: the browser's own DOMContentLoaded, which has NOT fired when a <head> module runs.
    page.fire('DOMContentLoaded');
    assert.equal(phaseMsOf(page, phases, 'dom-ready'), 1900,
        'DOMContentLoaded was not recorded at the moment the page clock said it happened');

    // The two the browser measures itself: these must be the entries' own `startTime`, not "now".
    assert.equal(phaseMsOf(page, phases, 'first-paint'), 210.5,
        'first-paint must be the paint entry\'s startTime from the page clock, not the moment the host asked');
    assert.equal(phaseMsOf(page, phases, 'load-end'), 480.8,
        'load-end must be the navigation entry\'s loadEventEnd (480.75 in the fake page; a line carries ' +
        'one decimal, so it reads 480.8). This is the phase the hilog join stands on, so a value taken ' +
        'from anywhere else makes every joined moment wrong');

    // first-tree-row: the first `.tn-tree-row` that reaches the document.
    page.addRow();
    assert.equal(phaseMsOf(page, phases, 'first-tree-row'), 1900,
        'the tree observer did not record the row that the readiness gate waits for');

    // body-mobile: upstream's device class, which is the gate's own second condition.
    page.setBodyClass('mobile');
    page.flush();
    assert.equal(phaseMsOf(page, phases, 'body-mobile'), 1900,
        'body.mobile is what opens the gate; a phase that misses it cannot be compared with gate open');

    // splash-hidden: upstream's hideSplash() adds the class before it removes the element.
    page.hideSplash();
    page.flush();
    assert.equal(phaseMsOf(page, phases, 'splash-hidden'), 1900,
        'the splash going away is the last moment the user sees of the boot');

    for (const observer of page.observers) {
        assert.equal(observer.disconnected, true,
            'an observer that is not disconnected keeps a callback on every later DOM change: the ' +
            'measurement would go on taxing the app long after the moment it wanted has passed');
    }
    view.destroy();
});

test('the recorder publishes one page global, and none of the three that belong to somebody else', async () => {
    const phases = await loadModule('global');
    const page = makePage();
    const before = new Set(Object.keys(page.window));
    const view = phases.install({ window: page.window, document: page.document, now: () => 1 });
    try {
        const added = Object.keys(page.window).filter((key) => !before.has(key));
        assert.deepEqual(added, [phases.PAGE_PHASES_GLOBAL],
            'the host pulls the phase table through exactly one handle, named ' + phases.PAGE_PHASES_GLOBAL);
        assert.equal(typeof page.window[phases.PAGE_PHASES_GLOBAL].report, 'function',
            'the handle must carry report(page): the host calls it and logs what it answers');

        for (const forbidden of ['__triliumHost', '__triliumHostApi', 'triliumRequestBridge']) {
            assert.equal(forbidden in page.window, false,
                forbidden + ' belongs to the host proxy, to 30-bridge-http.js and to nobody (web-network.md ' +
                'B0.2); publishing it from here would take over the routing');
        }
    } finally {
        view.destroy();
    }
});

test('DoD 3: the module waits for nothing unbounded - no timer, no interval, no poll, no frame loop', () => {
    const source = readFileSync(OVERLAY_PATH, 'utf8').replace(/\/\*[\s\S]*?\*\//g, ' ')
        .replace(/(^|[^:\\])\/\/.*$/gm, '$1');
    for (const forbidden of ['setTimeout', 'setInterval', 'sleep(', 'waitFor']) {
        assert.equal(source.includes(forbidden), false,
            'the page-side recorder must not call ' + forbidden + '. Observing a phase that needs a wait is ' +
            'observing a boot that was changed to be observable (PRD 不在范围内 3)');
    }

    // `requestAnimationFrame` is no longer forbidden outright, and the reason is written down rather
    // than remembered: the resume path waits for the first frame after the page became visible, and the
    // browser offers no other "next frame" (T-57 DoD 2, `### Corrections` item 2; CRD 0001 item 4).
    // What the boot path really needs is that nothing here can wait INDEFINITELY, so the bound is what
    // is asserted: at most two call sites, and no call site sitting in a body that can loop.
    const frameCalls = [...source.matchAll(/requestAnimationFrame\s*\(/g)].map((match) => match.index);
    assert.equal(frameCalls.length <= 2, true,
        'the page-side recorder asks for a frame ' + frameCalls.length + ' time(s), and at most two call ' +
        'sites are allowed: one resume waits at most two frames (T-57 DoD 2), and a third site is a ' +
        'second chain that nobody reading the first one would see');
    for (const at of frameCalls) {
        const body = enclosingFunctionBody(source, at);
        for (const loop of [/\bfor\s*\(/, /\bwhile\s*\(/]) {
            assert.equal(loop.test(body), false,
                'the requestAnimationFrame( at offset ' + at + ' sits in a function body that also holds ' +
                '"' + loop.source + '": a frame asked for from inside a loop is an unbounded chain, and ' +
                'an unbounded chain is the wait this case exists to refuse (T-57 DoD 2: at most two frames)');
        }
    }
});

test('the two halves agree: the host asks for the global and the method the overlay publishes', async () => {
    const phases = await loadModule('pin');
    const host = readFileSync(HOST_FILE, 'utf8');
    assert.equal(host.includes("'" + phases.PAGE_PHASES_GLOBAL + "'"), true,
        HOST_FILE + ' must name the same page global (' + phases.PAGE_PHASES_GLOBAL + ') the overlay ' +
        'publishes; two spellings of one handle is a measurement that silently reports nothing');
    assert.equal(host.includes('.report('), true,
        HOST_FILE + ' must call report(page) on that handle - the overlay\'s one method');
    assert.equal(host.includes('[MEASURE-ERROR] stage=page-phases'), true,
        'a phase table that could not be read is a host error line, never silence: "no phase lines" and ' +
        '"a page that has no phases" look the same in hilog otherwise');
});

// ---------------------------------------------------------------------------------------------------
// Reading the source without a parser: which function body a call site sits in.
//
// The frame bound above needs one question answered about the text - "is this call site in a body that
// can loop?" - and a brace walk answers it. The trap is that `if (x) {` and `function step() {` look
// identical at the brace, so a block only counts as a function body when it is an arrow's `=> {`, or
// when the token in front of its parameter list is not one of the control keywords. Without that, a
// call site inside a loop's `if` branch would be blamed on the branch and the loop would go unseen.
// ---------------------------------------------------------------------------------------------------

/** The text between the braces of the innermost FUNCTION enclosing `offset`, or all of the source. */
function enclosingFunctionBody(source, offset) {
    let depth = 0;
    for (let at = offset - 1; at >= 0; at -= 1) {
        const ch = source.charAt(at);
        if (ch === '}') {
            depth += 1;
        } else if (ch === '{') {
            if (depth > 0) {
                depth -= 1;
            } else if (opensFunctionBody(source, at)) {
                return bracesFrom(source, at);
            }
        }
    }
    return source;
}

/** Whether the `{` at `braceAt` opens a function body, judged by the header in front of it. */
function opensFunctionBody(source, braceAt) {
    let at = braceAt - 1;
    while (at >= 0 && /\s/.test(source.charAt(at))) {
        at -= 1;
    }
    if (at >= 1 && source.charAt(at) === '>' && source.charAt(at - 1) === '=') {
        return true;
    }
    if (at < 0 || source.charAt(at) !== ')') {
        return false;
    }
    const open = matchOpenParen(source, at);
    if (open < 0) {
        return false;
    }
    const before = source.slice(0, open);
    if (/\bfor\s+(await\s+)?$/.test(before)) {
        return false;
    }
    const token = /([A-Za-z_$][\w$]*)\s*$/.exec(before);
    return token !== null && CONTROL_KEYWORDS.includes(token[1]) === false;
}

/** The matching `(` of the `)` at `closeAt`, or -1 when the text has none. */
function matchOpenParen(source, closeAt) {
    let depth = 0;
    for (let at = closeAt; at >= 0; at -= 1) {
        const ch = source.charAt(at);
        if (ch === ')') {
            depth += 1;
        } else if (ch === '(') {
            depth -= 1;
            if (depth === 0) {
                return at;
            }
        }
    }
    return -1;
}

/** The body of the block opening at `braceAt`: between it and its matching `}`, or to the end. */
function bracesFrom(source, braceAt) {
    let depth = 0;
    for (let at = braceAt; at < source.length; at += 1) {
        const ch = source.charAt(at);
        if (ch === '{') {
            depth += 1;
        } else if (ch === '}') {
            depth -= 1;
            if (depth === 0) {
                return source.slice(braceAt + 1, at);
            }
        }
    }
    return source.slice(braceAt + 1);
}

// ---------------------------------------------------------------------------------------------------
// The fake page. It fakes the browser, never the overlay: the module under test runs unmodified.
// ---------------------------------------------------------------------------------------------------

/** The millisecond one phase was recorded at, as the answer carries it, or NaN. */
function phaseMsOf(page, phases, name) {
    const answer = JSON.parse(page.window[phases.PAGE_PHASES_GLOBAL].report(PAGE));
    const line = answer.lines.find((entry) => entry.includes(' phase=' + name + ' '));
    const match = line === undefined ? null : / ms=([0-9.]+)$/.exec(line);
    return match === null ? NaN : Number(match[1]);
}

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
        body: body,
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
            this.pending = [];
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
        fire(type) {
            const fn = listeners.get(type);
            if (typeof fn === 'function') {
                fn({ type });
            }
        },
        /** The clock the overlay reads: advanced by the fake page, never by a sleep. */
        now() {
            clock += 25;
            return clock;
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
