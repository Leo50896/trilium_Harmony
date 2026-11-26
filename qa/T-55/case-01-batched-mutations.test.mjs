// Task: T-55 (job resume-chunks) - one MutationObserver batch can carry several splash-status writes,
// and every one of them has to be read.
//
// Traceability: `docs/tasks/tasks.md` v1, T-55's DoD items 1, 2, 3 and 5:
//   1. the observer callback reads MutationRecord by MutationRecord (`characterData` from
//      `record.target.data`, `childList` from `addedNodes`) instead of reading `textContent` once, and
//      two statuses written in ONE synchronous block are BOTH recorded - not just the later one;
//   2. the observation stays read-only: no assignment to a page node from the callback, no timer, no
//      poll (the source-level half of that is `qa/T-54/case-11-read-only-observer.test.mjs`, which this
//      case must not weaken; the runtime half is asserted here);
//   3. the line set and its meaning do not move: one `[MEASURE-SEGMENT]` line per declared segment, a
//      segment the run never reached still `state=absent reason=not-reached`, `ms=` still one decimal;
//   5. this file goes red on the OLD callback shape - one `textContent` read per callback.
//
// The bug this case exists for: the browser batches mutations and delivers ONE callback per task, with
// the records in the order the mutations happened. A callback that reads `statusElement.textContent`
// therefore sees only the LAST status of the batch, and every earlier write of the same task is lost -
// it renders as `state=absent reason=not-reached`, a false absence no parser can tell from a real one.
//
// What the fake page fakes, and what it does not: it fakes the BROWSER. `status.textContent = value`
// really replaces the element's children with one new text node and queues ONE `childList` record
// carrying `addedNodes`/`removedNodes`, exactly as the DOM does; editing a text node's `data` queues ONE
// `characterData` record pointing at that node; `flush()` hands the whole queue over in a single
// callback, as the browser does between two tasks. `install()` runs unmodified - nothing in this case
// reaches into the module's internals to make a reading easy.
//
// `QA_T55_OVERLAY` points this case at a copy of the overlay. That is how the red run recorded in the
// job folder's `T-55-red.md` puts the OLD callback back inside a throwaway copy under %TEMP%, instead
// of editing this repository to show a red: a red is only worth something if somebody saw it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, '..', '..');

/** The page side under test: the recorder, and the one observer the nine segments are read through. */
const OVERLAY = process.env.QA_T55_OVERLAY ||
    join(repoRoot, 'compatibility', 'overlay', 'standalone', '95-page-phases.js');

/** The page the host asks about; the same value every line of one load carries. */
const PAGE = 'http://127.0.0.1:19281/index.html';

/**
 * The segment upstream never reaches on a start after the first installation: it writes
 * "Setting up offline support…" only while the page is not yet controlled by the service worker. The
 * table case below skips exactly this one and nothing else, so the absence it checks is the real one.
 */
const NEVER_REACHED = 'splash-service-worker';

/** One fresh module instance per case, so no case depends on the order another one ran in. */
async function loadOverlay(tag) {
    assert.equal(existsSync(OVERLAY), true,
        'the page side is missing: ' + OVERLAY + '. Without it no segment is observed and there is no ' +
        'batch to read');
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

/** The `[MEASURE-SEGMENT]` lines of one answer: the table these DoD items are about. */
function segmentLinesOf(answer) {
    return answer.lines.filter((line) => line.startsWith('[MEASURE-SEGMENT] '));
}

/** One millisecond written the way the page writes it: one decimal, no exponent. */
function msText(value) {
    return (Math.round(value * 10) / 10).toFixed(1);
}

/**
 * A page whose `#splash-status` behaves like the real one, with a fake MutationObserver.
 *
 * `writes` counts assignments made through the page node's OWN properties (`status.textContent = ...`,
 * `node.data = ...`) - that is the number DoD 2 pins at 0. This case's own writes go through
 * `setStatus()` / `setNodeData()` below, which write the closure state directly, exactly as
 * `qa/T-54/case-01` counts an overlay write and not the fixture's own.
 */
function makePage() {
    let clock = 100;
    let writes = 0;
    const children = [];
    const queued = [];
    const observers = [];

    /** A text node: `data` is the property a `characterData` record's `target` carries. */
    function textNodeOf(value) {
        let data = String(value);
        const node = {
            nodeType: 3,
            get data() {
                return data;
            },
            set data(next) {
                writes++;
                data = String(next);
            }
        };
        // The fake's own edit, so `writes` stays the OVERLAY's count.
        node.writeQuietly = (next) => {
            data = String(next);
        };
        return node;
    }

    /**
     * What `status.textContent = value` really does: every child goes, one new text node arrives, and
     * the change is queued as ONE `childList` record carrying both lists. Returns the new text node, or
     * null for the empty string.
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
            writes++;
            replaceChildren(String(value));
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
        addEventListener: () => {},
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

    const window = {
        document,
        MutationObserver: FakeObserver,
        performance: {
            now: () => clock,
            getEntriesByType: () => []
        }
    };

    return {
        window,
        document,
        status,
        get writes() {
            return writes;
        },
        now: () => clock,
        setClock(value) {
            clock = value;
        },
        /** Upstream's `updateSplashStatus()`: `statusEl.textContent = status`, one childList record. */
        setStatus(value) {
            return replaceChildren(String(value));
        },
        /** The other writer shape: an existing text node's data changed in place, one record. */
        setNodeData(node, value) {
            node.writeQuietly(String(value));
            queued.push({ type: 'characterData', target: node });
        },
        /** The browser's delivery: ONE callback carrying the whole queue, in mutation order. */
        flush() {
            const batch = queued.splice(0, queued.length);
            if (batch.length === 0) {
                return 0;
            }
            for (const observer of observers) {
                if (observer.target === status && observer.disconnected === false) {
                    observer.callback(batch);
                }
            }
            return batch.length;
        },
        report(page) {
            return JSON.parse(window[page.PAGE_PHASES_GLOBAL].report(PAGE));
        }
    };
}

/** One installed page side over one fake page, torn down whatever the case does. */
async function withPage(tag, body) {
    const page = await loadOverlay(tag);
    const fake = makePage();
    const view = page.install({ window: fake.window, document: fake.document, now: () => fake.now() });
    try {
        return await body({ page, fake, view });
    } finally {
        view.destroy();
    }
}

// ---------------------------------------------------------------------------------------------------
// 1. The bug itself: two statuses written in one synchronous block. DoD 1.
// ---------------------------------------------------------------------------------------------------

test('DoD 1: two statuses written in one synchronous block are both recorded, not only the later one', async () => {
    await withPage('one-block', ({ page, fake }) => {
        const table = page.SEGMENT_TABLE;
        assert.equal(Array.isArray(table), true,
            'the page side must declare SEGMENT_TABLE: this case picks the two statuses it writes from ' +
            'the table, so a table that cannot be read leaves nothing to write');
        const first = table[1];
        const second = table[2];
        assert.notEqual(first, undefined, 'the table must declare at least two segments');
        assert.notEqual(second, undefined, 'the table must declare at least three segments');

        // Both writes before any callback runs: this is the batch the bug lives in.
        fake.setClock(700.2);
        fake.setStatus(first.status);
        fake.setStatus(second.status);
        const delivered = fake.flush();
        assert.equal(delivered, 2,
            'the fixture has to put TWO records in front of one callback, or this case is not about a ' +
            'batch at all');

        const lines = segmentLinesOf(fake.report(page));
        const byName = new Map(lines.map((line) => [fieldsOf(line).name, fieldsOf(line)]));

        for (const segment of [first, second]) {
            const fields = byName.get(segment.name);
            assert.notEqual(fields, undefined,
                'the table has no line for ' + segment.name + ': one line per declared segment is DoD 3, ' +
                'and this case cannot judge the batch without it');
            assert.equal(fields.state, undefined,
                segment.name + ' was written in the same synchronous block as ' + second.name + ', and ' +
                'the observer callback read only the element\'s final text - so this segment renders as ' +
                '`state=absent reason=not-reached`, a false absence. The batch carries one ' +
                'MutationRecord per write and every one of them has to be read: ' + lines.join(' | '));
            assert.equal(fields.ms, msText(700.2),
                segment.name + ' must carry the moment the batch was handled. Both records are read ' +
                'inside ONE callback, so both carry that one clock reading - the two real writes are ' +
                'microseconds apart and this version does not ask the clock again between them. It only ' +
                'stops the second write from evicting the first');
        }
    });
});

// ---------------------------------------------------------------------------------------------------
// 2. The other writer shape: a characterData record, read from the record's own target. DoD 1.
// ---------------------------------------------------------------------------------------------------

test('DoD 1: a characterData record is read from record.target.data, even when its node was replaced later in the batch', async () => {
    await withPage('character-data', ({ page, fake }) => {
        const table = page.SEGMENT_TABLE;
        const opened = table[3];
        const edited = table[4];
        const replaced = table[5];

        // One batch with BOTH shapes: a text node's data changed in place (characterData), then the
        // element's children swapped wholesale (childList) - the second record detaches the very node
        // the first one points at. That is what makes this a test of the RECORD and not of the element.
        fake.setStatus(opened.status);
        fake.flush();

        const node = fake.status.firstChild;
        assert.notEqual(node, null,
            'the first write must have left one text node behind, or the in-place edit below has ' +
            'nothing to edit');

        fake.setNodeData(node, edited.status);
        fake.setStatus(replaced.status);
        const delivered = fake.flush();
        assert.equal(delivered, 2,
            'the batch under test must carry two records: one characterData and one childList');

        // The live element now answers only the later write: a callback that reads it once loses the
        // edit, and that is exactly the reading this case refuses to accept.
        assert.equal(fake.status.textContent, replaced.status,
            'the fixture must leave the element showing only the LAST write, or a single live read ' +
            'would pass this case for the wrong reason');
        assert.equal(node.data, edited.status,
            'and the replaced text node must still carry what the characterData record was written ' +
            'with - that is the value the record has to be read for');

        const lines = segmentLinesOf(fake.report(page));
        const byName = new Map(lines.map((line) => [fieldsOf(line).name, fieldsOf(line)]));

        for (const segment of [opened, edited, replaced]) {
            const fields = byName.get(segment.name);
            assert.notEqual(fields, undefined, 'no line for ' + segment.name);
            assert.equal(fields.state, undefined,
                segment.name + ' must be recorded. The characterData path is the one this case pins: a ' +
                'callback that reads `addedNodes` only sees ' + replaced.name + ' and drops ' + edited.name +
                ' - and a callback that reads the live element drops it too: ' + lines.join(' | '));
        }
        assert.equal(byName.get(edited.name).ms, byName.get(replaced.name).ms,
            'both records arrive in one callback, so both carry that callback\'s one clock reading: ' +
            'this version does not invent a per-write moment');
    });
});

// ---------------------------------------------------------------------------------------------------
// 3. Read-only: the callback assigns to no page node. DoD 2.
// ---------------------------------------------------------------------------------------------------

test('DoD 2: neither write of a batch makes the observation write to the page', async () => {
    await withPage('read-only', ({ page, fake }) => {
        const table = page.SEGMENT_TABLE;
        fake.setStatus(table[1].status);
        fake.setStatus(table[2].status);
        fake.flush();

        assert.equal(fake.writes, 0,
            'the recorder assigned to the status element or to a text node it holds. The observation is ' +
            'read-only: one assignment from here would change the screen the measurement is about, and ' +
            'on the element it watches it would re-enter the observer');
        assert.equal(fake.status.textContent, table[2].status,
            'the status text must still be exactly what upstream put there');
    });
});

// ---------------------------------------------------------------------------------------------------
// 4. The line set and its meaning do not move. DoD 3.
// ---------------------------------------------------------------------------------------------------

test('DoD 3: a start still writes nine segment lines, one per segment, one decimal, and a real absence', async () => {
    await withPage('line-set', ({ page, fake }) => {
        const table = page.SEGMENT_TABLE;
        const declared = table.map((entry) => entry.name);
        assert.equal(declared.includes(NEVER_REACHED), true,
            'this case leaves ' + NEVER_REACHED + ' un-reached because upstream really skips it after ' +
            'the first installation; the table no longer declares it, so the absence has no name');

        // The real shape of a start: one status per task, each delivered in its own batch.
        let clock = 600;
        for (const entry of table) {
            if (entry.name === NEVER_REACHED) {
                continue;
            }
            clock = Math.round((clock + 63.7) * 10) / 10;
            fake.setClock(clock);
            fake.setStatus(entry.status);
            assert.equal(fake.flush(), 1,
                entry.name + ' is written on its own, so its batch carries exactly one record');
        }

        const lines = segmentLinesOf(fake.report(page));
        assert.equal(lines.length, declared.length,
            'one load writes one segment line for every declared segment, whatever it reached: found ' +
            lines.length + ' for ' + declared.length + ' declared names - ' + lines.join(' | '));
        assert.deepEqual(lines.map((line) => fieldsOf(line).name), declared,
            'the lines come in the table\'s own order, one per name: ' + declared.join(', '));

        for (const line of lines) {
            const fields = fieldsOf(line);
            assert.equal(fields.v, '1', 'a segment line carries its own v=1: ' + line);
            assert.equal(fields.page, PAGE, 'every line names the page of this load: ' + line);
            if (fields.name === NEVER_REACHED) {
                assert.equal(line,
                    '[MEASURE-SEGMENT] v=1 page=' + PAGE + ' name=' + NEVER_REACHED +
                    ' state=absent reason=not-reached',
                    'a segment this run never reached keeps the pinned absence and carries no moment: ' +
                    'a borrowed number here reads as a measurement in the report');
                continue;
            }
            assert.match(fields.ms === undefined ? '' : fields.ms, /^\d+\.\d$/,
                'a reached segment carries its moment with one decimal and nothing else: ' + line);
            assert.notEqual(fields.ms, '0.0',
                'and never a zero standing in for silence: ' + line);
        }
    });
});
