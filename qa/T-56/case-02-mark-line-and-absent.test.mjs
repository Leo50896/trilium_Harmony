// QA case T-56-02 (job `resume-chunks`) - ONE `[MEASURE-MARK]` line in the declared shape while the
// resource buffer holds the entry module's batch, and the SAME SLOT saying `state=absent` while it
// holds nothing.
//
// Traceability: `docs/tasks/tasks.md` v5, **T-56 DoD item 1** - "`[MEASURE-MARK]` 每个声明过的 mark
// 恰好一行；观察到的写 `ms=` 与 `src=`；没到的写 `state=absent reason=<why>`（例如
// `no-resource-entries`），不写 `0`、不借别的东西顶替". This file is case `T-56-02-mark-line` of the
// round's case list (`M1-plan.md`, list A).
//
// What this case proves, in two runs over two fake pages that differ in ONE thing - whether the
// browser's Resource Timing buffer answers the entry module's batch or an empty list:
//   1. exactly ONE line of `report()` matches
//      `[MEASURE-MARK] v=1 page=<url> name=app-chunks-fetched ms=<number> src=resource-timing`,
//      field for field and in that order, and that number is the batch's own last `responseEnd`;
//   2. with `getEntriesByType('resource')` answering `[]`, the line at that SAME position in the
//      answer reads `name=app-chunks-fetched state=absent reason=no-resource-entries` - it carries no
//      `ms=` field at all, and no zero stands where the moment would have been;
//   3. nothing else in the answer moved between the two runs: remove that one line from each answer
//      and the two answers are the same list of lines. A reader who counts lines, or who reads "the
//      line after the nine segments", gets the same slot whether or not this run could measure the
//      mark.
//
// What this case does NOT prove, said here rather than left to be discovered:
//   - the RULE that picks the batch. The fixture below is one burst in which every `/src/*.js` entry is
//     already in flight when the entry module answers, so "the last answer of the batch" and "the
//     largest `responseEnd` of every chunk" agree here. Which chunks belong to the batch - the
//     `mobile_layout-` group, `/overlay/`, entries requested after the entry module arrived - is case
//     `T-56-03-batch-rule`, not this one.
//   - that a real device's ArkWeb engine publishes these entries at all. That is device evidence
//     (`docs/evidence/resume-chunks/`), or the `state=absent` half of DoD 1, not something a fake page
//     can answer.
//   - the other three absence reasons (`no-entry-chunk`, `no-performance`, …) and the parser. Another
//     case of this task owns those.
//   - DoD item 2's prose about which URLs match. This case names the URLs it fakes; it does not judge
//     the evidence README's argument.
//
// `QA_T56_OVERLAY` points this case at a copy of the overlay - the hook `qa/T-55/case-02-*.test.mjs` and
// `qa/T-57/case-01-*.test.mjs` already use. That is how the red run recorded in the job folder's
// `red-T-56-02.md` deletes the mark rendering inside a throwaway copy under %TEMP%, instead of editing
// this repository to show a red: a red is only worth something if somebody saw it. Nothing here imports
// another case's code; the fake page below is written for this case alone.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, '..', '..');

/** The page side under test: the recorder, and the one read it does of the resource buffer. */
const OVERLAY = (process.env.QA_T56_OVERLAY ?? '') !== ''
    ? resolve(process.env.QA_T56_OVERLAY)
    : join(repoRoot, 'compatibility', 'overlay', 'standalone', '95-page-phases.js');

/** The page the host asks about; the same value every line of one load carries. */
const PAGE = 'http://127.0.0.1:19281/index.html';

/** The origin the app's own chunks are served from - what `index.html` loads `/src/main-<hash>.js` from. */
const ORIGIN = 'http://127.0.0.1:19281';

/**
 * The page clock this case holds still, so both runs render the same `sampled=` and the two answers can
 * be compared line for line. It is not the subject of any assertion here.
 */
const CLOCK = 1500;

/**
 * One Resource Timing entry: every field the browser really publishes for a finished request, on the
 * page clock. `initiatorType` is carried because the real buffer carries it - the reader is expected to
 * decide by URL, not by that field, since a chunk the module loader preloads and one it imports are
 * reported under two different initiator values and are the same file.
 */
function entry(name, startTime, responseEnd, initiatorType = 'script') {
    return { name: ORIGIN + '/' + name, startTime, responseEnd, initiatorType, duration: responseEnd - startTime };
}

/**
 * The entry module's batch of one cold start, and one resource that is not a chunk at all.
 *
 * The shape, not a log: the page's own `<head>` script arrives long before the client entry is touched;
 * then the entry module (`/src/mobile-<hash>.js`) and two modules of its group are requested within
 * 5 ms of each other; the last of the four answers at 1043.8 ms. The hash in each name is this fixture's
 * own - the reader must work from `/src/` and from the `mobile-` basename, never from a hash somebody
 * once saw on a device.
 */
function entryBatch() {
    return [
        // Not a chunk: a page script under /overlay/. It must not be able to answer the mark.
        entry('overlay/95-page-phases.js', 204.4, 261.9),
        // The entry module - the chunk `importEntry()` resolves to - and its group.
        entry('src/mobile-7f3a9c.js', 940.2, 977.4),
        entry('src/app_context-2c9d11.js', 941.0, 998.2),
        entry('src/glob-1b8e4d.js', 945.6, 1043.8)
    ];
}

/**
 * The moment the mark has to carry, computed HERE from the fixture above and from the words of T-56's
 * DoD 2: the largest `responseEnd` among the app chunks already in flight when the entry module
 * answered. Every chunk above starts before 977.4, so the batch is all three of them and the last
 * answer is the `/src/glob-` one. Chosen so it cannot be confused with any other number in the fixture:
 * it is neither the entry module's own end (977.4) nor a duration nor a start.
 */
const EXPECTED_MARK = '1043.8';

/**
 * The declared line shape, anchored: the marker, the line's own version, the page, the one declared
 * mark, a number, and the source the field order ends with. `<number>` is left loose here so the
 * `assert.equal` below is what pins the value; `assert.match` is what pins "field for field and in this
 * order", which a reordering would otherwise pass.
 */
const MARK_SHAPE = /^\[MEASURE-MARK\] v=1 page=http:\/\/127\.0\.0\.1:19281\/index\.html name=app-chunks-fetched ms=\d+(?:\.\d+)? src=resource-timing$/;

/** The fields of one `k=v` line, as an object, in the order they appear. */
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

/** The `[MEASURE-MARK]` lines of one answer. */
function markLinesOf(answer) {
    return answer.lines.filter((line) => line.startsWith('[MEASURE-MARK] '));
}

/**
 * A page good enough for `install()`: one splash status element (so this load declares its nine
 * segments too, and the mark line has a real place among them), and a Resource Timing buffer this case
 * decides - `[]` standing for the engine that records no resource entry at all.
 */
function makePage(entries) {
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
        removeEventListener: () => {},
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

    const buffer = entries.slice();
    const window = {
        document,
        MutationObserver: FakeObserver,
        performance: {
            now: () => CLOCK,
            getEntriesByType: (type) => {
                // The one line of browser behaviour this case substitutes. An engine with no resource
                // timing answers an empty list, which is the shape DoD 1 names for this mark.
                if (type === 'resource') {
                    return buffer.slice();
                }
                return [];
            }
        }
    };

    return {
        window,
        document,
        report: () => JSON.parse(window.__tnPagePhases.report(PAGE))
    };
}

/** One freshly imported instance of the page side, so no case depends on the order another one ran in. */
async function loadOverlay(tag) {
    assert.equal(existsSync(OVERLAY), true,
        'the page side is missing: ' + OVERLAY + '. Without it nothing records a mark at all');
    return import(pathToFileURL(OVERLAY).href + '?case=' + tag);
}

/**
 * One installed page side over one fake page, torn down whatever this case does. The answer is rendered
 * inside, because tearing the installation down deletes the page global `report()` reads.
 */
async function render(tag, entries) {
    const page = await loadOverlay(tag);
    const fake = makePage(entries);
    const view = page.install({ window: fake.window, document: fake.document, now: () => CLOCK });
    try {
        return fake.report();
    } finally {
        view.destroy();
    }
}

// ---------------------------------------------------------------------------------------------------
// 1. The observed mark: one line, in the declared shape, carrying the batch's own last answer.
//    DoD 1, first half ("观察到的写 ms= 与 src="), on a buffer holding the entry module's batch.
// ---------------------------------------------------------------------------------------------------

test('DoD 1: a resource buffer holding the entry batch yields exactly one mark line, in the declared shape', async () => {
    const answer = await render('observed', entryBatch());

    const marks = markLinesOf(answer);
    assert.equal(marks.length, 1,
        'one load writes exactly ONE mark line while one mark is declared: found ' + marks.length +
        ' - ' + (marks.join(' | ') || '(none)') + '. A second line would be the same moment reported ' +
        'twice, and zero lines would leave the mark channel silent about a run that did observe it');

    // "恰好一条匹配" over the WHOLE answer, not only among lines that look like mark lines: a line with
    // the right marker but a wrong field order or a borrowed field count must not slip past the count.
    const matching = answer.lines.filter((line) => MARK_SHAPE.test(line));
    assert.equal(matching.length, 1,
        'exactly one line of the answer may match the declared shape; ' + matching.length +
        ' did. The whole answer was:\n' + answer.lines.join('\n'));

    const line = marks[0];
    // Field for field and in this order: the token list is compared, so a reordering, a missing field
    // and an extra field are each their own red rather than one vague mismatch.
    assert.deepEqual(line.split(' '), [
        '[MEASURE-MARK]',
        'v=1',
        'page=' + PAGE,
        'name=app-chunks-fetched',
        'ms=' + EXPECTED_MARK,
        'src=resource-timing'
    ], 'the observed line must be the marker, the line version, the page, the declared name, the ' +
        'moment and the source - in that order. Read it: ' + line);

    assert.equal(line,
        '[MEASURE-MARK] v=1 page=' + PAGE + ' name=app-chunks-fetched ms=' + EXPECTED_MARK +
        ' src=resource-timing',
        'the moment this mark carries is the LAST answer of the entry module\'s own batch (' +
        EXPECTED_MARK + ' ms on the page clock), not the entry module\'s own end (977.4), not a moment ' +
        'borrowed from the /overlay/ script that answered first (261.9), and not an elapsed duration');

    // The moment is a moment: one decimal, the way this page writes every millisecond, and never zero.
    const fields = fieldsOf(line);
    assert.match(fields.ms, /^\d+\.\d$/,
        'an observed mark carries its moment with one decimal and nothing else: ' + line);
    assert.notEqual(Number(fields.ms), 0, 'a mark that was observed cannot carry 0');

    // The other channels are not displaced by this one: the mark line is a line among the nine segment
    // lines and the ten phase lines, not a replacement for either.
    const segmentCount = answer.lines.filter((other) => other.startsWith('[MEASURE-SEGMENT] ')).length;
    const phaseCount = answer.lines.filter((other) => other.startsWith('[MEASURE-PHASE] ')).length;
    assert.ok(segmentCount > 0 && phaseCount > 0,
        'this fake page declares segments and phases too (' + segmentCount + ' segment lines, ' +
        phaseCount + ' phase lines), so the mark line really sits among them');
});

// ---------------------------------------------------------------------------------------------------
// 2. The absence: the API answering `[]` gives the absent shape, with no `ms=` and no zero.
//    DoD 1, second half ("没到的写 state=absent reason=<why>，不写 0、不借别的东西顶替").
// ---------------------------------------------------------------------------------------------------

test('DoD 1: with getEntriesByType("resource") answering [] the line says absent and borrows no moment', async () => {
    const answer = await render('absent-empty', []);

    const marks = markLinesOf(answer);
    assert.equal(marks.length, 1,
        'the mark is still written once when it could not be measured - that is the whole point of the ' +
        'absent shape: found ' + marks.length + ' - ' + (marks.join(' | ') || '(none)'));

    const line = marks[0];
    assert.deepEqual(line.split(' '), [
        '[MEASURE-MARK]',
        'v=1',
        'page=' + PAGE,
        'name=app-chunks-fetched',
        'state=absent',
        'reason=no-resource-entries'
    ], 'the absent line keeps the declared field order - the name, then the state, then the one reason ' +
        'this fault has - and ends there. Read it: ' + line);

    assert.equal(line,
        '[MEASURE-MARK] v=1 page=' + PAGE + ' name=app-chunks-fetched state=absent ' +
        'reason=no-resource-entries',
        'an engine that records no resource entry has no such moment, and the line must say so in these ' +
        'words. The reason is the one T-56 names for this fault');

    // No `ms=` field at all. Not a missing value, not an empty one: the field is not there.
    const fields = fieldsOf(line);
    assert.equal(Object.prototype.hasOwnProperty.call(fields, 'ms'), false,
        'the absent line carries no `ms=` field whatsoever: ' + line);
    assert.equal(line.includes('ms='), false,
        'no token of the absent line may spell `ms=`: ' + line);

    // No zero standing where the moment would have been. Read per FIELD rather than as "the character
    // `0` appears nowhere in the line", because the page's own URL is `127.0.0.1` and the literal
    // reading of that would be unsatisfiable for every line of every channel.
    for (const token of line.split(' ')) {
        const at = token.indexOf('=');
        if (at <= 0) {
            continue;
        }
        const key = token.substring(0, at);
        const value = token.substring(at + 1);
        assert.equal(/^0+(?:\.0+)?$/.test(value), false,
            'field `' + key + '` of the absent line holds a zero (' + token + '). A `0` there would read ' +
            'back as a measurement of no time at all, which is the substitution T-56 forbids: ' + line);
    }
    assert.equal(/ms=0(?:\.0+)?(?:\s|$)/.test(line), false,
        'and still no zero written as a moment: ' + line);
});

// ---------------------------------------------------------------------------------------------------
// 3. The slot: the same position in the answer, whether the mark was observed or absent.
//    DoD 1 read as "a reader can count these lines"; this is the half a count alone cannot prove.
// ---------------------------------------------------------------------------------------------------

test('DoD 1: the mark line takes the same slot with and without resource entries, and nothing else moves', async () => {
    const observedAnswer = await render('slot-observed', entryBatch());
    const absentAnswer = await render('slot-absent', []);

    const observedAt = observedAnswer.lines.findIndex((line) => line.startsWith('[MEASURE-MARK] '));
    const absentAt = absentAnswer.lines.findIndex((line) => line.startsWith('[MEASURE-MARK] '));
    assert.notEqual(observedAt, -1, 'the observed answer has no mark line at all');
    assert.notEqual(absentAt, -1, 'the absent answer has no mark line at all');
    assert.equal(absentAt, observedAt,
        'the mark line must sit at the same index whichever way this run answered: ' + observedAt +
        ' when observed, ' + absentAt + ' when absent. A reader that finds it by position (the line ' +
        'after the nine segments) is reading the same place in both');

    // Nothing else moved: with the mark line taken out of each answer, the two answers are the same
    // list. A phase line that appeared, a segment line that was dropped, or a line that changed its
    // own text would show up here - and any of them would mean the absent answer is a different answer.
    const withoutMark = (answer) => answer.lines.filter((line) => !line.startsWith('[MEASURE-MARK] '));
    assert.deepEqual(withoutMark(absentAnswer), withoutMark(observedAnswer),
        'the two runs differ in exactly one line. The answer when the buffer is empty must be the answer ' +
        'when it is full, minus the moment - not a table that lost a line, or gained one, on the way out');
});
