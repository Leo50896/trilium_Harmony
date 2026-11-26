// Task: T-55 (job resume-chunks) — DoD item 3, "行与语义不变": one start still writes nine
// `[MEASURE-SEGMENT]` lines, one per declared segment, a segment the run never reached still says
// `state=absent reason=not-reached`, and `ms=` keeps its spelling and its precision.
//
// Traceability: `docs/tasks/tasks.md` v5, T-55's DoD item 3; case `T-55-04-nine-lines` of the case
// list `<job folder>/M1-plan.md` (list A), whose criterion is: after a fake page has walked one whole
// cold start — the phases `body-mobile`, `first-tree-row` and `splash-hidden` all reached — the line
// table holds exactly NINE `[MEASURE-SEGMENT]` lines, their `name=` values equal the declaration order
// one for one with exactly one `name=` per line, a segment the run never reached says
// `state=absent reason=not-reached` (never `=0`), and every reached segment's `ms=` is ` ms=` followed
// by a number with ONE decimal at the end of the line.
//
// What this case proves: a cold start that went all the way to the splash being hidden — the moment
// the host asks its one question — still answers the whole segment table and nothing but the table:
// nine names in the table's own order, the one absence upstream really produces, and a one-decimal
// moment at the end of each reached line, carrying that segment's own moment.
//
// What it cannot prove: that a phone ever printed these lines (the evidence cases read
// `docs/evidence/resume-chunks/cold-*.txt` for that), that the nine status strings are upstream's own
// words (`qa/T-54/case-01-segments.test.mjs` pins those against the packed entry script), or that the
// batched-mutation defect is fixed (`qa/T-55/case-01-batched-mutations.test.mjs` and case-02 own that).
//
// The declaration order is NOT copied into this file. It is read from the module's own `SEGMENT_TABLE`
// and `SEGMENT_NAMES`, so a table that grew, shrank or was reordered makes this case red against the
// export instead of green against a second hand-written list — a list written here would only agree
// with itself.
//
// `QA_T55_OVERLAY` points this case at a copy of the overlay. That is how the red run recorded in the
// job folder's `red-T-55-04.md` breaks one behaviour at a time inside a throwaway folder under %TEMP%,
// instead of editing this repository: the copy is where a red is allowed to exist.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, '..', '..');

/** The page side under test: the one observer the nine segments are read through. */
const OVERLAY = process.env.QA_T55_OVERLAY ||
    join(repoRoot, 'compatibility', 'overlay', 'standalone', '95-page-phases.js');

/** The page the host asks about; the same value every line of one load carries. */
const PAGE = 'http://127.0.0.1:19281/index.html';

/** The two markers this case reads. A segment line is a line of the table; a phase line is a moment. */
const SEGMENT_PREFIX = '[MEASURE-SEGMENT] ';
const PHASE_PREFIX = '[MEASURE-PHASE] ';

/**
 * The one segment a start after the first installation never reaches: upstream writes
 * "Setting up offline support…" only while the page is not yet controlled by the service worker. This
 * case skips exactly this one, so the absence it checks is the real one and not a fixture artefact.
 */
const NEVER_REACHED = 'splash-service-worker';

/**
 * The page clock at which the fake page writes each status, for the eight segments this run does
 * reach.
 *
 * Deliberately uneven and not the injected clock's default: a recorder that wrote one shared moment,
 * or that spaced the segments by a counter, answers something else here. The eight values are the
 * shape a real capture carries (one decimal; `cold-1.txt` lines 33-38 and 40 carry six of them).
 * `splash-interface` gets its own moment because this fixture reaches every declared segment but the
 * one upstream always skips — that a particular phone capture did not write that status is a fact
 * about the capture, not a rule of the table.
 */
const SEGMENT_MOMENT = {
    'splash-worker-modules': 334.3,
    'splash-sqlite': 670.9,
    'splash-database': 736.7,
    'splash-core': 757.9,
    'splash-becca': 879.9,
    'splash-application': 997.9,
    'splash-interface': 1402.4,
    'splash-notes': 1773.4
};

/**
 * The three moments that make this a COMPLETED cold start rather than one interrupted halfway: the
 * device class on `<body>`, the first tree row in the document, and upstream's own "the screen is
 * populated". Each is a phase of the same load, so reaching them is what lets the nine segment lines
 * below be read as a finished start. Values from `cold-1.txt` lines 8-10.
 */
const BOOT_MOMENT = {
    'body-mobile': 997.7,
    'first-tree-row': 1773.3,
    'splash-hidden': 1805.9
};

/** One fresh module instance per case, so no case depends on the order another one ran in. */
async function loadOverlay(tag) {
    assert.equal(existsSync(OVERLAY), true,
        'the page side is missing: ' + OVERLAY + '. Without it no segment is observed and there is no ' +
        'segment table to read');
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

/** How many `name=` tokens one line carries. The DoD pins this at exactly one per segment line. */
function nameTokenCount(line) {
    return line.split(' ').filter((token) => token.startsWith('name=')).length;
}

/** The `[MEASURE-SEGMENT]` lines of one answer: the table this DoD item is about. */
function segmentLinesOf(lines) {
    return lines.filter((line) => line.startsWith(SEGMENT_PREFIX));
}

/** The `[MEASURE-PHASE]` lines of one answer: the moments that say this start went all the way. */
function phaseLinesOf(lines) {
    return lines.filter((line) => line.startsWith(PHASE_PREFIX));
}

/** One millisecond written the way the page writes it: one decimal, no exponent. */
function msText(value) {
    return (Math.round(value * 10) / 10).toFixed(1);
}

/** A literal string, safe to paste into a regular expression (the brackets of the marker included). */
function escapeRegExp(text) {
    return String(text).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** The whole line a reached segment is allowed to be: a one-decimal moment at the very end, nothing after. */
function reachedLinePattern(name) {
    return new RegExp('^' + escapeRegExp(SEGMENT_PREFIX + 'v=1 page=' + PAGE + ' name=' + name) +
        ' ms=[0-9]+\\.[0-9]$');
}

/**
 * A page that behaves like the real one at the three points this case touches: `#splash-status` (one
 * text child, replaced wholesale by `textContent = …`, which is what upstream's `updateSplashStatus()`
 * does), `<body>` gaining upstream's device class, a `.tn-tree-row` reaching the document, and `#splash`
 * gaining `splash-hidden`.
 *
 * The fake fakes the BROWSER, never the module under test: `install()` runs unmodified, every record
 * below is delivered to a real `MutationObserver` callback the module registered for that target, and
 * nothing here reaches into the module's internals to make a reading easy.
 */
function makePage() {
    let clock = 100;
    const printed = [];
    const observers = [];
    const listeners = new Map();
    const queued = [];
    const children = [];

    /** A text node: `data` is the property a `characterData` record's target carries. */
    function textNodeOf(value) {
        let data = String(value);
        return {
            nodeType: 3,
            get data() {
                return data;
            },
            set data(next) {
                data = String(next);
            }
        };
    }

    /**
     * What `status.textContent = value` really does: every child goes, one new text node arrives, and
     * the swap is queued as ONE `childList` record carrying both lists.
     */
    function replaceChildren(value) {
        const removed = children.splice(0, children.length);
        const added = value === '' ? [] : [textNodeOf(value)];
        for (const node of added) {
            children.push(node);
        }
        queued.push({ type: 'childList', target: status, addedNodes: added, removedNodes: removed });
        return added.length === 0 ? null : added[0];
    }

    const status = {
        nodeType: 1,
        get firstChild() {
            return children.length === 0 ? null : children[0];
        },
        get textContent() {
            return children.map((node) => node.data).join('');
        },
        set textContent(value) {
            replaceChildren(String(value));
        }
    };

    /** A class set with the two members this page uses. */
    function classListOf(node) {
        const names = new Set(String(node.className === undefined ? '' : node.className)
            .split(' ').filter((name) => name.length > 0));
        return {
            contains: (name) => names.has(name),
            add: (name) => {
                if (names.has(name)) {
                    return false;
                }
                names.add(name);
                return true;
            },
            remove: (name) => names.delete(name),
            toString: () => [...names].join(' ')
        };
    }

    const body = { className: 'body' };
    body.classList = classListOf(body);
    const splash = { className: 'splash' };
    splash.classList = classListOf(splash);
    /** The document element: the one observer that has to see structure (the first tree row). */
    const root = {
        matches: () => false,
        querySelector: () => null
    };

    const document = {
        readyState: 'interactive',
        body,
        documentElement: root,
        getElementById: (id) => {
            if (id === 'splash-status') {
                return status;
            }
            return id === 'splash' ? splash : null;
        },
        addEventListener: (type, listener) => {
            const list = listeners.get(type) || [];
            list.push(listener);
            listeners.set(type, list);
        },
        removeEventListener: (type, listener) => {
            const list = listeners.get(type) || [];
            const at = list.indexOf(listener);
            if (at >= 0) {
                list.splice(at, 1);
            }
        },
        querySelector: () => null
    };

    class FakeObserver {
        constructor(callback) {
            this.callback = callback;
            this.disconnected = false;
            this.target = null;
            observers.push(this);
        }

        observe(target, options) {
            this.target = target;
            this.options = options;
        }

        disconnect() {
            this.disconnected = true;
        }
    }

    /** Hands a batch of records to every live observer of one target; returns how many were handed it. */
    function deliver(target, records) {
        let fired = 0;
        for (const observer of observers) {
            if (observer.target === target && observer.disconnected === false) {
                observer.callback(records);
                fired++;
            }
        }
        return fired;
    }

    const consoleSink = (...args) => {
        printed.push(args.map((value) => String(value)).join(' '));
    };

    const window = {
        document,
        MutationObserver: FakeObserver,
        performance: {
            now: () => clock,
            getEntriesByType: (kind) => {
                // The browser's own timeline: a load end, and no paint or resource entry. A fake page
                // has no paint and no network, so those phases/marks stay honestly absent.
                if (kind === 'navigation') {
                    return [{ loadEventEnd: 323.5 }];
                }
                return [];
            }
        },
        console: {
            log: consoleSink,
            info: consoleSink,
            warn: consoleSink,
            error: consoleSink,
            debug: consoleSink
        }
    };

    return {
        window,
        document,
        status,
        body,
        splash,
        root,
        now: () => clock,
        setClock(value) {
            clock = value;
        },
        /** Upstream's write: `statusEl.textContent = status`, one `childList` record queued. */
        writeStatus(value) {
            return replaceChildren(String(value));
        },
        /** The browser's delivery for the status element: ONE callback carrying the whole queue. */
        flushStatus() {
            if (queued.length === 0) {
                return 0;
            }
            const batch = queued.splice(0, queued.length);
            const fired = deliver(status, batch);
            return fired === 0 ? 0 : batch.length;
        },
        /** A document event, as the browser would fire it. */
        fireDocumentEvent(type) {
            const list = (listeners.get(type) || []).slice();
            for (const listener of list) {
                listener({ type });
            }
            return list.length;
        },
        /** Upstream's `setBodyAttributes()`: the device class lands on `<body>`, one attribute record. */
        markBodyMobile() {
            body.classList.add('mobile');
            return deliver(body, [{ type: 'attributes', target: body, attributeName: 'class' }]);
        },
        /** The first `.tn-tree-row` reaching the document, one childList record on the document element. */
        markTreeRow() {
            const row = {
                className: 'tn-tree-row',
                matches: (selector) => selector === '.tn-tree-row',
                querySelector: () => null
            };
            return deliver(root, [{ type: 'childList', target: root, addedNodes: [row], removedNodes: [] }]);
        },
        /** Upstream's `hideSplash()`: `splash-hidden` on `#splash`, one attribute record. */
        markSplashHidden() {
            splash.classList.add('splash-hidden');
            return deliver(splash, [{ type: 'attributes', target: splash, attributeName: 'class' }]);
        },
        printed: () => printed.slice()
    };
}

/**
 * Walks one whole cold start on the fake page: the document event, then every declared segment but
 * the one upstream always skips, each status written in its own task and delivered in its own batch,
 * and the three boot moments arriving where a real start puts them — the body class before the
 * interface is built, the first tree row just after the note tree status, and the splash hidden last.
 *
 * Returns the moments it recorded, so the assertions can require each line to carry its own.
 */
function walkColdStart(page, fake) {
    const reached = new Map();

    fake.fireDocumentEvent('DOMContentLoaded');

    for (const entry of page.SEGMENT_TABLE) {
        if (entry.name === NEVER_REACHED) {
            continue;
        }
        const moment = SEGMENT_MOMENT[entry.name];
        assert.equal(Number.isFinite(moment), true,
            'the fixture has no moment for ' + entry.name + '. Every declared segment but ' +
            NEVER_REACHED + ' is reached by this run, so the table it reads is a completed start');

        fake.setClock(moment);
        fake.writeStatus(entry.status);
        assert.equal(fake.flushStatus(), 1,
            entry.name + ' is written on its own, so its batch carries exactly one record; a fixture ' +
            'that bundled two statuses here would make this case read a batch instead of a line set');
        reached.set(entry.name, moment);

        // The boot's own moments, at the place a real cold start puts them.
        if (entry.name === 'splash-becca') {
            fake.setClock(BOOT_MOMENT['body-mobile']);
            assert.equal(fake.markBodyMobile(), 1,
                'no live observer was watching <body>\'s class, so the body-mobile moment of this ' +
                'start was never seen and this is not the completed cold start the case is about');
        }
        if (entry.name === 'splash-notes') {
            fake.setClock(BOOT_MOMENT['first-tree-row']);
            assert.equal(fake.markTreeRow(), 1,
                'no live observer was watching the document for a new row, so the first-tree-row ' +
                'moment was never seen');
        }
    }

    fake.setClock(BOOT_MOMENT['splash-hidden']);
    assert.equal(fake.markSplashHidden(), 1,
        'no live observer was watching #splash\'s class, so splash-hidden was never seen');

    return reached;
}

/** `/bootstrap` is answered here in a real start; this one writes no request, so `db-open` explains that. */
function readAnswer(page, fake) {
    return JSON.parse(fake.window[page.PAGE_PHASES_GLOBAL].report(PAGE));
}

/** One installed page side over one fake page that has walked a whole cold start, torn down whatever happens. */
async function withColdStart(tag, body) {
    const page = await loadOverlay(tag);
    const fake = makePage();
    const view = page.install({ window: fake.window, document: fake.document, now: () => fake.now() });
    try {
        const reached = walkColdStart(page, fake);
        const answer = readAnswer(page, fake);
        return await body({ page, fake, view, reached, answer });
    } finally {
        view.destroy();
    }
}

// ---------------------------------------------------------------------------------------------------
// 1. The line set: nine lines, one per declared name, in the table's order. DoD 3.
// ---------------------------------------------------------------------------------------------------

test('DoD 3: a completed cold start answers exactly nine `[MEASURE-SEGMENT]` lines, one per declared name, in declaration order', async () => {
    await withColdStart('nine-lines', ({ page, fake, answer }) => {
        const declared = page.SEGMENT_NAMES;
        assert.equal(Array.isArray(page.SEGMENT_TABLE), true,
            'the page side must declare SEGMENT_TABLE: the declaration order this case judges against ' +
            'comes from it, not from a list written in this file');
        assert.deepEqual(declared, page.SEGMENT_TABLE.map((entry) => entry.name),
            'SEGMENT_NAMES must be the table\'s own names, in its order; a second order in the module ' +
            'would leave the case judging one list and the renderer writing another');
        assert.equal(declared.length, 9,
            'the segment table is nine segments; it declares ' + declared.length + ': ' +
            declared.join(', ') + '. A tenth segment or a missing one moves the line set the DoD pins');

        const lines = segmentLinesOf(answer.lines);
        const onConsole = segmentLinesOf(fake.printed());

        assert.equal(lines.length + onConsole.length, 9,
            'one start writes exactly nine `[MEASURE-SEGMENT]` lines: one per declared segment, ' +
            'whatever this run reached. Found ' + lines.length + ' in the answer' +
            (onConsole.length === 0 ? '' : ' and ' + onConsole.length + ' more on the page console') +
            '. A missing line makes "not reached" and "not declared" look the same in hilog; a printed ' +
            'copy is a second line for the same segment, because the host logs the answer\'s lines');

        const names = lines.map((line) => fieldsOf(line).name);
        assert.deepEqual(names, declared,
            'the lines come in the table\'s own order, one per name: expected ' + declared.join(', ') +
            ', got ' + names.join(', '));

        assert.equal(new Set(names).size, names.length,
            'a name appears more than once, so the line set no longer says which moment is that ' +
            'segment\'s: ' + names.join(', '));

        for (const line of lines) {
            assert.equal(nameTokenCount(line), 1,
                'every segment line carries exactly ONE `name=`: two would be a line about two ' +
                'segments, and a reader counting names would find more names than lines: ' + line);
        }
    });
});

// ---------------------------------------------------------------------------------------------------
// 2. The absence: the pinned slug, no borrowed moment, and no zero anywhere. DoD 3.
// ---------------------------------------------------------------------------------------------------

test('DoD 3: the segment this start never reached says `state=absent reason=not-reached`, carries no `ms=`, and no line writes `=0`', async () => {
    await withColdStart('absence', ({ page, answer }) => {
        const declared = page.SEGMENT_NAMES;
        assert.equal(declared.includes(NEVER_REACHED), true,
            'the table no longer declares ' + NEVER_REACHED + ', the one segment a start after the ' +
            'first installation genuinely never reaches; this case would then have no real absence to ' +
            'read: ' + declared.join(', '));

        const lines = segmentLinesOf(answer.lines);
        const absences = lines.filter((line) => fieldsOf(line).state === 'absent');

        assert.equal(absences.length, 1,
            'this run reached every declared segment but ' + NEVER_REACHED + ', so exactly one line is ' +
            'an absence. More than one means a status this run DID write was recorded as a false ' +
            'absence - the defect T-55 exists for - and it cannot be told from a real one in hilog: ' +
            absences.join(' | '));

        const line = absences[0];
        assert.equal(fieldsOf(line).name, NEVER_REACHED,
            'the one absence has to be the segment this run skipped, not another one: ' + line);
        assert.equal(line,
            SEGMENT_PREFIX + 'v=1 page=' + PAGE + ' name=' + NEVER_REACHED +
            ' state=absent reason=not-reached',
            'the line of a segment this run never reached is the pinned absence and nothing else: the ' +
            'reason slug is `not-reached`, and no moment is borrowed from the step before it or after it');
        assert.equal(line.includes('ms='), false,
            'an absent segment carries no `ms=` at all. A number here - 0, or the moment of the ' +
            'nearest step that did happen - reads as a measurement in the report and nobody looks at ' +
            'it twice: ' + line);

        for (const observed of lines) {
            assert.equal(/(^|\s)[A-Za-z]+=0(?:\.0*)?(?=\s|$)/.test(observed), false,
                'no segment line writes a zero: `0` is a plausible duration and it travels into a ' +
                'report as a measurement: ' + observed);
        }

        for (const observed of lines) {
            const fields = fieldsOf(observed);
            if (fields.name === NEVER_REACHED) {
                continue;
            }
            assert.equal(fields.state, undefined,
                'a reached segment is measured, not absent; the two shapes cannot both be on one line: ' +
                observed);
        }
    });
});

// ---------------------------------------------------------------------------------------------------
// 3. The moment: ` ms=` + a number with one decimal at the end of the line, and each line carries its
//    own segment's moment. DoD 3.
// ---------------------------------------------------------------------------------------------------

test('DoD 3: every reached segment ends with ` ms=` and one decimal, and carries the moment of its own status', async () => {
    await withColdStart('one-decimal', ({ page, reached, answer }) => {
        const lines = segmentLinesOf(answer.lines);
        const byName = new Map(lines.map((line) => [fieldsOf(line).name, line]));

        for (const entry of page.SEGMENT_TABLE) {
            const line = byName.get(entry.name);
            assert.notEqual(line, undefined,
                'the table has no line for ' + entry.name + ', so nothing below can be judged for it');

            if (entry.name === NEVER_REACHED) {
                continue;
            }

            assert.match(line, reachedLinePattern(entry.name),
                'a reached segment is exactly `<marker> v=1 page=<page> name=<name> ms=<n>.<d>` with ' +
                'ONE decimal and nothing after it; a second field after the moment, an exponent, or a ' +
                'second decimal place all make the line unreadable to the reader that parses it: ' + line);

            const fields = fieldsOf(line);
            assert.equal(fields.ms, msText(SEGMENT_MOMENT[entry.name]),
                entry.name + ' must carry the moment its own status was written at. This start wrote ' +
                'each status at a distinct, uneven moment, so a swapped, shared or report-time number ' +
                'is visible here: ' + line);

            assert.equal(reached.get(entry.name), SEGMENT_MOMENT[entry.name],
                'the fixture recorded a different moment for ' + entry.name + ' than it wrote the ' +
                'status at, so the assertion above would be about the fixture and not about the page');
        }
    });
});

// ---------------------------------------------------------------------------------------------------
// 4. The precondition the DoD item names: this really was a COMPLETED cold start. DoD 3.
//
// Without this, the three tests above would describe a start that stopped somewhere in the middle —
// and a segment table read from a half-done start is not the table the DoD item pins.
// ---------------------------------------------------------------------------------------------------

test('DoD 3: the fake page really walked a cold start that reached body-mobile, first-tree-row and splash-hidden', async () => {
    await withColdStart('completed', ({ answer }) => {
        const phases = new Map(phaseLinesOf(answer.lines).map((line) => [fieldsOf(line).phase, fieldsOf(line)]));

        for (const name of ['body-mobile', 'first-tree-row', 'splash-hidden']) {
            const fields = phases.get(name);
            assert.notEqual(fields, undefined,
                'the answer carries no `' + name + '` phase line at all, so this run cannot be called a ' +
                'completed cold start and the segment table above is a table about another run');
            assert.equal(fields.state, undefined,
                'the fake page fired the ' + name + ' moment and the page still reports it absent (' +
                'reason=' + fields.reason + '). A start that never saw the screen populated is not the ' +
                'start this case measures');
            assert.match(fields.ms === undefined ? '' : fields.ms, /^[0-9]+\.[0-9]$/,
                'the ' + name + ' phase must carry its moment with one decimal: ' + JSON.stringify(fields));
            assert.equal(fields.ms, msText(BOOT_MOMENT[name]),
                'the ' + name + ' phase must carry the moment the fake page set, or the fixture and the ' +
                'page disagree about when the start ended');
        }
    });
});
