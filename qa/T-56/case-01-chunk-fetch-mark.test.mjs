// Task: T-56 (job `resume-chunks`) - cut the client's 705-792 ms into "fetch + compile" and
// "evaluate + build the interface" with one new page-clock moment, `app-chunks-fetched`, carried on a
// new `[MEASURE-MARK]` line.
//
// Traceability: `docs/tasks/tasks.md` v5, T-56's DoD items 1, 2, 3 and 6:
//   1. one `[MEASURE-MARK]` line per declared mark; a mark this run did not observe carries
//      `state=absent reason=<why>` and never a borrowed `ms=`; the parser refuses a duplicate name, a
//      name nobody declared, another version, and an `absent` line that also carries `ms=`, each
//      naming what is wrong;
//   2. `app-chunks-fetched` is the `responseEnd` of the last chunk of the entry module's fetch burst,
//      on the page clock - this case decides the rule that picks that burst, and refuses a value
//      borrowed from a chunk that was requested AFTER the entry module had already arrived;
//   3. the parser only GAINS: `marks` and `markSpans` are new, and `PAGE_PHASES_VERSION`,
//      `PAGE_PHASE_NAMES`, `PAGE_BOOT_CHAIN` and `SEGMENT_NAMES` do not move; a capture taken before
//      this job - `qa/T-02/page-boot.fixture.txt`, no mark line at all - still parses to empty lists;
//   6. this file goes red on a tree with no mark channel, which is the red run recorded in the job
//      folder's `T-56-red.md`.
//
// What the fake page fakes, and what it does not: it fakes the BROWSER's Resource Timing buffer - a
// list of entries, each with `startTime` and `responseEnd` on the page clock. `install()` runs
// unmodified; nothing here reaches into the module's internals.
//
// The numbers are the shape of one real cold start (the spike of this task, captured in the job
// folder): the entry module and its group are requested within 6 ms of each other, the slowest of them
// answers ~116 ms later, and the layout burst starts ~160 ms after the entry module's own response
// ended. The fixture is built by hand so this case owns its own arithmetic instead of quoting a log.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import {
    MARK_ANSWER_VERSION,
    PAGE_BOOT_CHAIN,
    PAGE_MARK_MARKER,
    PAGE_PHASE_NAMES,
    PAGE_PHASES_VERSION,
    SEGMENT_NAMES,
    parsePageTimeline
} from '../../entry/src/main/ets/core/page-phases.ts';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, '..', '..');

/** The page side under test: the recorder, and the one reading it does of the resource buffer. */
const OVERLAY = join(repoRoot, 'compatibility', 'overlay', 'standalone', '95-page-phases.js');

/** The page the host asks about; the same value every line of one load carries. */
const PAGE = 'http://127.0.0.1:19281/index.html';

/** The origin the app's own chunks are served from. */
const ORIGIN = 'http://127.0.0.1:19281';

/** The capture taken before this job: no mark line, and it has to keep parsing. */
const PRE_JOB_CAPTURE = join(repoRoot, 'qa', 'T-02', 'page-boot.fixture.txt');

/** One fresh module instance per case, so no case depends on the order another one ran in. */
async function loadOverlay(tag) {
    assert.equal(existsSync(OVERLAY), true,
        'the page side is missing: ' + OVERLAY + '. Without it nothing records a mark at all');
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

/** The lines of one answer that start with `marker`. */
function linesWith(answer, marker) {
    return answer.lines.filter((line) => line.startsWith(marker + ' '));
}

/** One millisecond written the way the page writes it: one decimal, no exponent. */
function msText(value) {
    return (Math.round(value * 10) / 10).toFixed(1);
}

/**
 * One Resource Timing entry: a page-clock start and end, plus the fields the matcher reads.
 *
 * `initiatorType` is carried because the real buffer carries it, and the matcher is expected to work
 * off the URL rather than off that field: a chunk the module loader preloads and one it imports are
 * reported with two different initiator values on the device, and both are the same file.
 */
function entry(name, startTime, responseEnd, initiatorType = 'script') {
    return { name: ORIGIN + '/' + name, startTime, responseEnd, initiatorType, duration: responseEnd - startTime };
}

/**
 * The fetch burst of one real cold start's entry module, and the burst that comes after it.
 *
 * Read as a shape, not as a log: the entry module (`mobile-<hash>.js`) and a handful of its group are
 * requested within 6 ms; the last of them answers at 1096.5; the layout burst is requested only after
 * the entry module's own download had already finished (1173.1), so it belongs to the evaluation that
 * the second span is about and must not move the mark.
 */
function entryBurst() {
    return [
        // The page's own shell, long before the client entry is touched.
        entry('src/main-aaaa0001.js', 219.9, 274.0),
        entry('overlay/95-page-phases.js', 219.6, 270.5),
        // The client entry module and its group: one burst, last answer at 1096.5.
        entry('src/mobile-bbbb0002.js', 975.1, 1010.7),
        entry('src/app_context-cccc0003.js', 975.4, 1017.1),
        entry('src/jsxRuntime-dddd0004.js', 975.6, 1022.5),
        entry('src/glob-eeee0005.js', 980.8, 1096.5),
        // Not a chunk: a translation catalogue, fetched later and irrelevant to the batch.
        entry('translations/cn/translation.json', 1133.8, 1144.9, 'fetch'),
        // The layout burst: requested AFTER the entry module arrived - evaluation, not fetching it.
        entry('src/mobile_layout-ffff0006.js', 1173.1, 1190.2),
        entry('src/Menu-9999aaaa.js', 1174.8, 1260.0)
    ];
}

/** The moment this case expects the mark to carry, computed here from the fixture above. */
const ENTRY_CHUNK = 'src/mobile-bbbb0002.js';
const EXPECTED_MARK_MS = 1096.5;

/**
 * A page good enough for `install()`: one splash status element (so the recorder declares its nine
 * segments too, and this case can prove the mark line did not displace them), and a Resource Timing
 * buffer this case decides.
 */
function makePage(entries) {
    let clock = 1500;
    const children = [];
    const observers = [];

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
            this.target = null;
            observers.push(this);
        }

        observe(target) {
            this.target = target;
        }

        disconnect() {
        }
    }

    const buffer = entries === null ? null : entries.slice();
    const window = {
        document,
        MutationObserver: FakeObserver,
        performance: {
            now: () => clock,
            getEntriesByType: (type) => {
                if (type === 'resource') {
                    // A page whose engine records no resource timing answers an empty list, or - the
                    // harsher shape - no list at all; `null` stands for the engine with no such API.
                    return buffer === null ? [] : buffer.slice();
                }
                return [];
            }
        }
    };

    return {
        window,
        document,
        status,
        setClock(value) {
            clock = value;
        },
        addEntries(extra) {
            for (const item of extra) {
                buffer.push(item);
            }
        },
        report() {
            return JSON.parse(window.__tnPagePhases.report(PAGE));
        }
    };
}

/** One installed page side over one fake page, torn down whatever the case does. */
async function withPage(tag, entries, body) {
    const page = await loadOverlay(tag);
    const fake = makePage(entries);
    const view = page.install({ window: fake.window, document: fake.document, now: () => 1500 });
    try {
        return await body({ page, fake });
    } finally {
        view.destroy();
    }
}

// ---------------------------------------------------------------------------------------------------
// 1. The mark itself: the last answer of the entry module's burst, one line, nothing else moved.
//    DoD 1 and DoD 2.
// ---------------------------------------------------------------------------------------------------

test('DoD 1/2: app-chunks-fetched is the last answer of the entry burst, on exactly one line', async () => {
    await withPage('one-burst', entryBurst(), ({ page, fake }) => {
        assert.equal(page.MARK_MARKER, '[MEASURE-MARK]',
            'the page side must publish MARK_MARKER: a reader filters hilog on that exact string, and ' +
            'a case that accepted another spelling would be measuring a different channel');

        const answer = fake.report();
        const marks = linesWith(answer, page.MARK_MARKER);
        assert.equal(marks.length, page.MARK_NAMES.length,
            'one load writes one mark line for every declared mark: found ' + marks.length + ' for ' +
            page.MARK_NAMES.length + ' declared names - ' + marks.join(' | '));

        assert.equal(marks[0],
            '[MEASURE-MARK] v=1 page=' + PAGE + ' name=app-chunks-fetched ms=' + msText(EXPECTED_MARK_MS) +
            ' src=resource-timing',
            'the mark must be the LAST answer of the burst the entry module belongs to (' +
            msText(EXPECTED_MARK_MS) + ' ms), written in the declared line shape. The layout burst is ' +
            'requested after the entry module had already arrived, so it is evaluation and not this ' +
            'moment; a 1260.0 here would fold the interface back into the fetch half');

        // The other two channels do not move: adding a mark channel must not cost a phase or a segment.
        const phaseLines = linesWith(answer, '[MEASURE-PHASE]');
        assert.equal(phaseLines.length, PAGE_PHASE_NAMES.length + 1,
            'the phase set is untouched by this task: ten phase lines plus the summary, found ' +
            phaseLines.length);
        const segmentLines = linesWith(answer, '[MEASURE-SEGMENT]');
        assert.equal(segmentLines.length, SEGMENT_NAMES.length,
            'the segment table is untouched by this task: nine lines, found ' + segmentLines.length);

        // One decimal, and never a zero standing in for silence.
        assert.match(fieldsOf(marks[0]).ms, /^\d+\.\d$/,
            'a mark that was observed carries its moment with one decimal and nothing else: ' + marks[0]);
    });
});

// ---------------------------------------------------------------------------------------------------
// 2. The absence, and the three different reasons for it. DoD 1.
// ---------------------------------------------------------------------------------------------------

test('DoD 1: a mark this run did not observe says state=absent and never borrows a moment', async () => {
    // (a) The engine records no resource entries at all - the reason DoD 1 names.
    await withPage('absent-empty', [], ({ page, fake }) => {
        const marks = linesWith(fake.report(), page.MARK_MARKER);
        assert.equal(marks[0],
            '[MEASURE-MARK] v=1 page=' + PAGE + ' name=app-chunks-fetched state=absent ' +
            'reason=no-resource-entries',
            'with no resource entry this run has no such moment, and the line must say so in those ' +
            'words. A 0.0 here is the substitution the task forbids: it reads back as a measurement');
        assert.equal(fieldsOf(marks[0]).ms, undefined, 'an absent mark carries no ms= field at all');
    });

    // (b) Entries exist, but none of them is one of the app's own chunks.
    await withPage('absent-no-chunk', [entry('translations/cn/translation.json', 1133.8, 1144.9, 'fetch')],
        ({ page, fake }) => {
            const marks = linesWith(fake.report(), page.MARK_MARKER);
            assert.equal(fieldsOf(marks[0]).reason, 'no-resource-entries',
                'a buffer holding no module chunk is the same answer as an empty one: ' + marks[0]);
        });

    // (c) Chunks are there, but the entry module's own chunk is not - a different fault, named.
    await withPage('absent-no-entry', [entry('src/Menu-9999aaaa.js', 1174.8, 1260.0)],
        ({ page, fake }) => {
            const marks = linesWith(fake.report(), page.MARK_MARKER);
            assert.equal(marks[0],
                '[MEASURE-MARK] v=1 page=' + PAGE + ' name=app-chunks-fetched state=absent ' +
                'reason=no-entry-chunk',
                'the app\'s chunks without the entry module\'s own means the burst cannot be told from ' +
                'the evaluation that follows it, so nothing is answered. The reason names that step ' +
                'rather than reusing no-resource-entries, which would hide it');
        });
});

// ---------------------------------------------------------------------------------------------------
// 3. The moment is stable: what arrives afterwards cannot move it. DoD 2.
// ---------------------------------------------------------------------------------------------------

test('DoD 2: chunks requested after the entry module arrived never move the mark', async () => {
    await withPage('stable', entryBurst(), ({ page, fake }) => {
        const first = fieldsOf(linesWith(fake.report(), page.MARK_MARKER)[0]).ms;

        // The interface's own chunks, and the whole tree load, happen after the burst: a mark that
        // moved with them would be measuring "the boot" a second time, not the end of the fetching.
        fake.addEntries([
            entry('src/NoteDetail-8888bbbb.js', 1400.2, 1612.9),
            entry('src/CKEditor-7777cccc.js', 1602.4, 1769.9)
        ]);
        fake.setClock(1900);
        const second = fieldsOf(linesWith(fake.report(), page.MARK_MARKER)[0]).ms;

        assert.equal(second, first,
            'the mark read ' + first + ' first and ' + second + ' after two later chunks landed. ' +
            '`app-chunks-fetched` is the end of the entry module\'s own burst, which is already past ' +
            'by the time the interface loads; a number that follows the newest entry would answer ' +
            '"fetch finished" for a moment when the tree is already on screen');
        assert.equal(second, msText(EXPECTED_MARK_MS), 'and it is still the burst\'s own last answer');
    });
});

// ---------------------------------------------------------------------------------------------------
// 4. The parser gains two fields and moves nothing. DoD 3.
// ---------------------------------------------------------------------------------------------------

test('DoD 3: the parser reads marks and markSpans, and a pre-job capture answers empty lists', () => {
    // The four things that may not move, spelled out here so a rename is red and not a silent skip.
    assert.equal(PAGE_PHASES_VERSION, 1,
        'PAGE_PHASES_VERSION is the phase answer\'s version and every capture already taken carries ' +
        'v=1 on its phase lines; the mark line has a version of its own instead');
    assert.equal(MARK_ANSWER_VERSION, 1, 'the mark line\'s own version starts at 1');
    assert.deepEqual(PAGE_PHASE_NAMES, [
        'script-start', 'dom-ready', 'first-paint', 'first-contentful-paint', 'load-end', 'body-mobile',
        'first-tree-row', 'splash-hidden', 'db-open', 'upstream-mounted'
    ], 'the ten phases are a closed set this task may not widen');
    assert.deepEqual(PAGE_BOOT_CHAIN, ['load-end', 'body-mobile', 'first-tree-row', 'splash-hidden'],
        'the boot chain is what the earlier jobs measured spans over; a mark does not join it');
    assert.deepEqual(SEGMENT_NAMES, [
        'splash-service-worker', 'splash-worker-modules', 'splash-sqlite', 'splash-database',
        'splash-core', 'splash-becca', 'splash-application', 'splash-interface', 'splash-notes'
    ], 'the nine segments are the splash status strings; a chunk moment has no status string and ' +
        'does not become a tenth');

    // The pre-job capture: no `[MEASURE-MARK]` line anywhere, and it still parses - with no marks.
    assert.equal(existsSync(PRE_JOB_CAPTURE), true, 'the pre-job capture is missing: ' + PRE_JOB_CAPTURE);
    const lines = readFileSync(PRE_JOB_CAPTURE, 'utf8').split(/\r?\n/).filter((line) => line.length > 0);
    assert.equal(lines.some((line) => line.indexOf(PAGE_MARK_MARKER) >= 0), false,
        'the pre-job capture must not carry a mark line, or it cannot prove that a capture without ' +
        'one still parses');
    const old = parsePageTimeline(lines);
    assert.deepEqual(old.marks, [],
        'a capture taken before this job answers an EMPTY mark list. A mark nobody observed must not ' +
        'appear as absent either: this capture was never watched for one');
    assert.deepEqual(old.markSpans, [], 'and therefore no spans between marks');

    // A capture WITH the mark line: one entry, and - with a single declared mark - no spans at all.
    const withMark = lines.concat([PAGE_MARK_MARKER + ' v=1 page=' +
        'http://127.0.0.1:19281/index.html name=app-chunks-fetched ms=1096.5 src=resource-timing']);
    const fresh = parsePageTimeline(withMark);
    assert.deepEqual(fresh.marks, [{ name: 'app-chunks-fetched', ms: 1096.5, absentReason: '' }],
        'the mark is read into `marks` as a name plus the capture\'s own moment');
    assert.deepEqual(fresh.markSpans, [],
        'with one declared mark there is no adjacent pair, so `markSpans` is empty. The two spans this ' +
        'task reports - splash-application to the mark, and the mark to splash-notes - cross channels ' +
        'and are computed by the report, not stuffed into this table');
});

// ---------------------------------------------------------------------------------------------------
// 5. The four refusals, each naming what is wrong. DoD 1.
// ---------------------------------------------------------------------------------------------------

test('DoD 1: the parser refuses a duplicate, an unknown name, another version, and absent with ms', () => {
    const good = '[MEASURE-MARK] v=1 page=' + PAGE + ' name=app-chunks-fetched ms=1096.5 ' +
        'src=resource-timing';
    // The base capture is the one real one this repository already holds, so each refusal below is
    // proved against a capture that parses on its own.
    const base = readFileSync(PRE_JOB_CAPTURE, 'utf8').split(/\r?\n/).filter((line) => line.length > 0);

    // (a) The same mark twice: two page loads, or two lines for one moment.
    assert.throws(() => parsePageTimeline(base.concat([good, good])), (error) => {
        assert.match(error.message, /app-chunks-fetched/, 'the refusal must name the duplicated mark');
        return true;
    }, 'a duplicate mark must be refused, naming it - picking one of the two would answer a ' +
        'timeline nobody ran');

    // (b) A name nobody declared. `MARK_NAMES` is the closed set, and this file's copy of it agrees
    //     with the writer's: an unknown name is a typo nobody would ever see in a table.
    assert.throws(() => parsePageTimeline(base.concat([
        good.replace('app-chunks-fetched', 'app-chunk-fetched')
    ])), (error) => {
        assert.match(error.message, /app-chunk-fetched/, 'the refusal must name the unknown mark');
        return true;
    }, 'a mark name outside the declared set must be refused by name');

    // (c) Another version of the mark line.
    assert.throws(() => parsePageTimeline(base.concat([good.replace(' v=1 ', ' v=2 ')])), (error) => {
        assert.match(error.message, /v=2/, 'the refusal must quote the version it met');
        assert.match(error.message, /app-chunks-fetched|mark/i, 'and say which channel it came from');
        return true;
    }, 'a mark line of another version cannot be read against this shape, and must be refused');

    // (d) `state=absent` that also carries a moment: the line says two things at once.
    assert.throws(() => parsePageTimeline(base.concat([
        '[MEASURE-MARK] v=1 page=' + PAGE + ' name=app-chunks-fetched state=absent ' +
        'reason=no-resource-entries ms=1096.5'
    ])), (error) => {
        assert.match(error.message, /app-chunks-fetched/, 'the refusal must name the mark');
        assert.match(error.message, /1096\.5/, 'and quote the moment it carried');
        return true;
    }, 'an absent line carrying a moment must be refused rather than resolved: either way the other ' +
        'half of the line is a lie, and a 1096.5 would read back as a measurement');
});
