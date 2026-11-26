// QA case T-55-02 (job `resume-chunks`) - ONE MutationObserver callback, TWO MutationRecords, TWO
// segments in the answer's table.
//
// Traceability: `docs/tasks/tasks.md` v5, **T-55 DoD item 1** - "观察回调逐条读 MutationRecord；假 DOM
// 用例在同一个同步块里连写两条状态，两条都进表（不是只留后一条）". This file is case
// `T-55-02-two-states` of the round's case list (`M1-plan.md`, list A).
//
// What this case proves: one callback carrying TWO records - `r1` a `characterData` record whose
// `target.data` is the first splash status text, `r2` a `childList` record whose
// `addedNodes[0].textContent` is the second splash status text - leaves BOTH of those segments in the
// nine-line `[MEASURE-SEGMENT]` table of `report()`, each carrying its own `ms=` (never
// `state=absent reason=not-reached`), and the two lines come in the order the two statuses were
// written. Before T-55 the callback read `statusElement.textContent` once per callback, so it saw only
// `r2`'s text: the first write rendered as `state=absent reason=not-reached`, a FALSE absence no parser
// can tell from a step the start really never reached (`qa/gaps.md` G58).
//
// What it does NOT prove, said here rather than left to be discovered (reported as a gap line too):
//   - a per-write moment. The callback reads the page clock once for the whole batch, so both segments
//     carry that one reading; the two real writes are microseconds apart and no page-side API offers a
//     timestamp on the write itself. This version does not ask the clock twice, and this case does not
//     pretend otherwise.
//   - that the two lines could come out in an order other than the record order. `render()` writes one
//     line per segment in `SEGMENT_TABLE` order - that is DoD item 3's "one line per segment" - and
//     this case writes its two statuses in that same table order, so "the order the records arrived in"
//     and "the table's declared order" agree here. A reversed record order still renders in declared
//     order; that is the render's design, and this case does not pin it either way.
//   - anything source-level. That the callback assigns to no page node, and that no timer or unbounded
//     frame chain was added, is read out of the source by other cases of this task, not here.
//
// `QA_T55_OVERLAY` points this case at a copy of the overlay - the hook
// `qa/T-55/case-01-batched-mutations.test.mjs` already uses. That is how the red run recorded in the
// job folder's `red-T-55-02.md` puts the OLD single-read callback back inside a throwaway copy under
// %TEMP%, instead of editing this repository to show a red: a red is only worth something if somebody
// saw it. Nothing here imports another case's code; the fixture below is written for this case alone.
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
 * The page-clock reading taken INSIDE the one callback under test. The fixture's own number, chosen
 * here and used nowhere else: it is what lets this case tell "the moment this callback was handled"
 * from a number borrowed from another step.
 */
const CLOCK_AT_CALLBACK = 812.4;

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

/** The `[MEASURE-SEGMENT]` lines of one answer: the nine-line table these DoD items are about. */
function segmentLinesOf(answer) {
    return answer.lines.filter((line) => line.startsWith('[MEASURE-SEGMENT] '));
}

/** One millisecond written the way the page writes it: one decimal, no exponent. */
function msText(value) {
    return (Math.round(value * 10) / 10).toFixed(1);
}

/** One fresh module instance per case, so no case depends on the order another one ran in. */
async function loadOverlay(tag) {
    assert.equal(existsSync(OVERLAY), true,
        'the page side is missing: ' + OVERLAY + '. Without it nothing observes the status element ' +
        'and there is no batch to read');
    return import(pathToFileURL(OVERLAY).href + '?case=' + tag);
}

/**
 * A page whose `#splash-status` behaves like the real one, with a fake MutationObserver.
 *
 * The fake fakes the BROWSER, not the recorder. Two writer shapes exist and both are queued the way
 * the DOM queues them:
 *
 *   - `setNodeData(node, value)` edits an existing text node's `data` in place -> ONE `characterData`
 *     record whose `target` is that node;
 *   - `setStatus(value)` is what `status.textContent = value` really does: every child goes, one new
 *     text node arrives -> ONE `childList` record carrying `addedNodes` and `removedNodes`.
 *
 * `flush()` then hands the whole queue to the observer in a SINGLE callback, which is the browser's
 * own delivery shape and the whole point of this case. The element's live `textContent` is read once
 * at that moment and remembered: it is what a callback that reads the element instead of the records
 * would have seen, and the case asserts it is only the LATER write.
 *
 * `writes` counts assignments made through the page node's OWN properties; this fixture's own writes go
 * through `writeQuietly`, exactly as `qa/T-54/case-01` counts an overlay write and not the fixture's.
 */
function makePage() {
    let clock = 100;
    let writes = 0;
    const children = [];
    const queued = [];
    const observers = [];
    let callbackCount = 0;
    let recordCount = 0;
    let liveTextAtCallback;

    /** A text node: `data` is what a `characterData` record's `target` carries, `textContent` mirrors it. */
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
            },
            get textContent() {
                return data;
            }
        };
        // The fake's own edit, so `writes` stays the OVERLAY's count.
        node.writeQuietly = (next) => {
            data = String(next);
        };
        return node;
    }

    /** `status.textContent = value`: every child goes, one new text node arrives, one `childList` record. */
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

    // One empty text node, placed by the fixture and NOT queued: the page `index.html` serves has the
    // element empty, and the two mutations under test are the only two the observer may ever see.
    const seed = textNodeOf('');
    children.push(seed);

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
        seed,
        get writes() {
            return writes;
        },
        get callbackCount() {
            return callbackCount;
        },
        get recordCount() {
            return recordCount;
        },
        get liveTextAtCallback() {
            return liveTextAtCallback;
        },
        now: () => clock,
        setClock(value) {
            clock = value;
        },
        /** Upstream's shape: `statusEl.textContent = status`, one `childList` record. */
        setStatus(value) {
            return replaceChildren(String(value));
        },
        /** The other writer shape: an existing text node's data changed in place, one `characterData` record. */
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
                    callbackCount++;
                    recordCount += batch.length;
                    // What a read of the ELEMENT at this moment would have answered.
                    liveTextAtCallback = status.textContent;
                    observer.callback(batch, observer);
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
// T-55 DoD item 1: one callback, two records, two segments. Both are in the table, with their moment.
// ---------------------------------------------------------------------------------------------------

test('DoD 1: one callback carrying a characterData record and a childList record leaves BOTH segments in the table', async () => {
    await withPage('two-states-one-block', ({ page, fake }) => {
        const table = page.SEGMENT_TABLE;
        assert.equal(Array.isArray(table), true,
            'the page side must declare SEGMENT_TABLE: this case takes its two status texts from the ' +
            'declared map, so a table that cannot be read leaves nothing to write');
        assert.ok(table.length >= 3,
            'the table must declare at least three segments, so the two written here are an ordinary ' +
            'pair of neighbours in a start rather than the whole table');

        // The two statuses, in the table's own order: the first write is the EARLIER segment, so the
        // order the records arrive in and the table's declared order agree.
        const first = table[1];
        const second = table[2];
        assert.notEqual(first, undefined, 'the table must declare a second segment');
        assert.notEqual(second, undefined, 'the table must declare a third segment');

        // Both writes before any callback runs: this is the batch the false absence lived in.
        fake.setClock(CLOCK_AT_CALLBACK);
        // r1: the first status, written by editing the text node that is already there (characterData).
        fake.setNodeData(fake.seed, first.status);
        // r2: the second status, written the way upstream writes (childList) - and it detaches r1's node.
        fake.setStatus(second.status);
        const delivered = fake.flush();

        // --- the fixture's own preconditions, so a fixture bug is never reported as a product bug ---
        assert.equal(fake.callbackCount, 1,
            'the fixture has to hand the observer ONE callback, or this case is not about a batch: ' +
            fake.callbackCount + ' callbacks were made');
        assert.equal(delivered, 2,
            'the one callback has to carry TWO records - one characterData and one childList - or ' +
            'there is no second write for the first one to be evicted by');
        assert.equal(fake.recordCount, 2,
            'and both of those records have to reach the callback, not just the last one');
        assert.equal(fake.liveTextAtCallback, second.status,
            'at the moment the callback ran, the element\'s live text must be the SECOND status only: ' +
            'that is what the old single read saw, and it is why the first segment went missing');
        assert.equal(fake.seed.data, first.status,
            'the characterData record\'s own target must still carry the first status text at that ' +
            'moment - it was detached from the element by r2, and the record is the only place it lives');
        assert.equal(fake.seed.textContent, first.status,
            'and the same node\'s textContent must agree with its data, as a real Text node\'s does');
        assert.equal(fake.status.firstChild === fake.seed, false,
            'r2 must have replaced the children, or the first record would not be the only witness');

        // --- the product assertion: both segments, with their moment, in record order ---
        const lines = segmentLinesOf(fake.report(page));
        const byName = new Map();
        const millisLines = [];
        for (const line of lines) {
            const fields = fieldsOf(line);
            byName.set(fields.name, fields);
            if (fields.ms !== undefined) {
                millisLines.push(fields.name);
            }
        }

        for (const segment of [first, second]) {
            const other = segment === first ? second : first;
            const fields = byName.get(segment.name);
            assert.notEqual(fields, undefined,
                'the table has no line for ' + segment.name + ' at all: one line per declared segment ' +
                'is DoD item 3, and this case cannot judge the batch without it - ' + lines.join(' | '));
            assert.equal(fields.state, undefined,
                segment.name + ' was written in the same synchronous block as ' + other.name + ', and ' +
                'the observer callback read only the element\'s final text - so this segment renders as ' +
                '`state=absent reason=not-reached`, a false absence. The batch carries one ' +
                'MutationRecord per write and every one of them has to be read: ' + lines.join(' | '));
            assert.equal(fields.reason, undefined,
                segment.name + ' carries a reason, so it is reported as something the run never ' +
                'reached: ' + fields.reason + ' - but both statuses were written in this one block');
            assert.match(fields.ms === undefined ? '' : fields.ms, /^\d+\.\d$/,
                segment.name + ' must carry its moment with one decimal and nothing else: ' + lines.join(' | '));
            assert.equal(fields.ms, msText(CLOCK_AT_CALLBACK),
                segment.name + ' must carry the one moment the callback read the page clock at. Both ' +
                'records arrive inside that one callback, so both carry that reading - the two real ' +
                'writes are microseconds apart and this version does not ask the clock again between ' +
                'them; it only stops the second write from evicting the first');
        }

        assert.deepEqual(millisLines, [first.name, second.name],
            'exactly the two segments written in this one block carry a moment, and they come in the ' +
            'order they were written (which is also the table\'s order). A third line here would mean ' +
            'something other than a status write marked a segment; ' + lines.join(' | '));

        // The other seven are still an honest absence: that is what makes "two reached" mean something.
        for (const entry of table) {
            if (entry.name === first.name || entry.name === second.name) {
                continue;
            }
            const fields = byName.get(entry.name);
            assert.equal(fields.state, 'absent',
                entry.name + ' was never written in this run and must stay `state=absent`: ' + lines.join(' | '));
            assert.equal(fields.reason, 'not-reached',
                entry.name + ' must keep the pinned absence reason: ' + lines.join(' | '));
            assert.equal(fields.ms, undefined,
                entry.name + ' carries no moment, because nothing was written for it: ' + lines.join(' | '));
        }
    });
});
