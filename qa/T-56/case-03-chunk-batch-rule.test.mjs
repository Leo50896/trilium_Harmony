// T-56 · DoD item 2 — the batch rule behind `app-chunks-fetched`.
//
// Proves one thing, on a synthetic Resource Timing list: the mark is the LARGEST `responseEnd` among
// the page's own `/src/*.js` chunks whose request was already in flight when the entry module's own
// answer ended, and nothing else in that list can reach it. The three steps are the ones
// `docs/evidence/resume-chunks/README.md` pins under "Which URLs the batch is":
//
//   1. an app chunk is a resource whose path is `/src/<file>.js` - nowhere else on this origin;
//   2. the entry module is `src/<basename>-<hash>.js` for one of the six declared basenames, the dash
//      being what keeps `mobile` from matching `mobile_layout-<hash>`;
//   3. its batch is every app chunk with `startTime <= entry.responseEnd` - the chunks requested
//      together with it, not the interface chunks requested after it arrived;
//   4. the mark is that batch's largest `responseEnd`.
//
// The fixture is built so the rule is decidable from the one number the page writes. Every entry the
// rule EXCLUDES is given a `responseEnd` larger than the true answer, so an implementation that drops
// one of the steps cannot land on the right number by luck. Each exclusion has its own wrong answer,
// which is what makes a red say *which* step broke and not merely "a number changed":
//
//   entry                              start   end     role in the rule             what a broken step answers
//   /src/mobile-AAA.js                 975.0  1010.0   entry module; end = the bound
//   /src/glob-BBB.js                   980.0  1096.5   in flight -> the TRUE answer  1096.5
//   /overlay/95-page-phases.js         219.6   270.5   step 1: not under /src/      (present only: it ends below
//                                                                                     the answer, so its exclusion
//                                                                                     is invisible in `ms=` - see
//                                                                                     the note in EXCLUDED)
//   /assets/local-server-worker-DDD.js 300.0  1200.0   step 1: in flight, not /src/  1200.0 if step 1 is dropped
//   /src/mobile_layout-CCC.js         1173.1  1190.2   step 3: answered after entry 1190.2 if step 3 is dropped
//   /src/late-EEE.js                  1240.0  1300.0   step 3: largest end of all   1300.0 if step 3 is dropped
//
// Two more impositions on the same rule, as the task asks for them: appending chunks that arrive even
// later and asking the page again must answer the same `ms=`, and a page whose list holds those later
// chunks from the start must answer it on its first read too - the second half is what keeps this from
// being a test of the recorder's "first moment wins" instead of a test of the rule.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, '..', '..');

/** The page side under test: the recorder, and the one reading it does of the resource buffer. */
const OVERLAY = join(repoRoot, 'compatibility', 'overlay', 'standalone', '95-page-phases.js');

/** The page the host asks about; the same value every line of one load carries. */
const PAGE = 'http://127.0.0.1:19281/index.html';

/** The origin the app's own chunks are served from. */
const ORIGIN = 'http://127.0.0.1:19281';

/** The channel a reader filters hilog on, and the one mark this task declares. Spelled out here on
 *  purpose: a rename of either is a change to what the evidence files mean, so it has to be red. */
const MARKER = '[MEASURE-MARK]';
const MARK_NAME = 'app-chunks-fetched';

/** The six basenames `importEntry()` can resolve to, copied from the README rather than imported, so
 *  this case keeps meaning something if the product's own list is the thing that moved. */
const ENTRY_BASENAMES = ['mobile', 'setup', 'set_password', 'login', 'print', 'desktop'];

/**
 * One Resource Timing entry, with the page clock as a start and an end.
 *
 * `initiatorType` is carried because a real buffer carries it and the matcher must work off the URL:
 * the same file is reported as `script` when the module loader imports it and as `link`/`other` when a
 * preload reaches it first, and both spellings are the one chunk.
 */
function entry(path, startTime, responseEnd, initiatorType = 'script') {
    return { name: ORIGIN + '/' + path, startTime, responseEnd, initiatorType, duration: responseEnd - startTime };
}

/** The entry module: its own `responseEnd` is the bound the batch is measured against. */
const ENTRY = entry('src/mobile-AAA.js', 975.0, 1010.0);

/** The one chunk besides the entry module whose request was already in flight when it answered. */
const IN_FLIGHT = entry('src/glob-BBB.js', 980.0, 1096.5);

/** Everything else in the plan's list, each excluded by one named step. `decisive` says whether that
 *  exclusion can be seen in `ms=` at all: an excluded entry whose `responseEnd` is below the answer
 *  could be counted and the number would not move, so it witnesses presence and nothing more. */
const EXCLUDED = [
    // Presence only. Loaded long before the client entry is touched, as the real overlay script is, so
    // its end sits 826 ms below the answer and its exclusion cannot be read off `ms=`. It is here
    // because the prompt's list names it, and because a buffer holding a `/overlay/` script must not
    // yield it as the entry module - which the fixture guard below checks directly.
    { at: entry('overlay/95-page-phases.js', 219.6, 270.5), step: 1, decisive: false },
    // In flight by time but not under /src/: this is the entry that catches a dropped step 1.
    { at: entry('assets/local-server-worker-DDD.js', 300.0, 1200.0, 'fetch'), step: 1, decisive: true },
    // The interface's own chunk: an app chunk by path, but the layout burst starts only after the
    // entry module has answered, so step 3 keeps it out of the batch.
    { at: entry('src/mobile_layout-CCC.js', 1173.1, 1190.2), step: 3, decisive: true },
    // Requested after the entry arrived, and the largest end in the list: a dropped step 3 answers
    // this one, which is why it is here.
    { at: entry('src/late-EEE.js', 1240.0, 1300.0), step: 3, decisive: true }
];

/** The moment the fixture above makes correct: the batch's largest `responseEnd`. */
const EXPECTED_MS = 1096.5;

/** Chunks that arrive after everything else, appended while the page is already being asked. */
const LATER = [
    entry('src/NoteDetail-hhh.js', 1400.2, 1612.9),
    entry('src/CKEditor-iii.js', 1602.4, 1769.9)
];

/** One millisecond written the way the page writes it: one decimal, no exponent. */
function msText(value) {
    return (Math.round(value * 10) / 10).toFixed(1);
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
 * The `app-chunks-fetched` line of one answer, after checking there is exactly one.
 *
 * One load writes one line per declared mark, and a second line for this name would mean two moments
 * were reported for one name - so the count is asserted here rather than the first line being taken
 * on trust.
 */
function markLine(answer) {
    const lines = answer.lines.filter((line) => line.startsWith(MARKER + ' '));
    const mine = lines.filter((line) => fieldsOf(line).name === MARK_NAME);
    assert.equal(mine.length, 1,
        'one load writes exactly one `' + MARK_NAME + '` line; found ' + mine.length + ' of ' + lines.length +
        ' mark line(s): ' + lines.join(' | '));
    return mine[0];
}

/** The `ms=` of the mark, as the page wrote it. */
function markMs(answer) {
    const value = fieldsOf(markLine(answer)).ms;
    assert.equal(typeof value, 'string',
        'an observed mark carries `ms=` in its line; got ' + markLine(answer));
    return value;
}

/** A page good enough for `install()`: the splash status element (so the recorder declares its
 *  segments too), a body, and a Resource Timing buffer this case decides. */
function makePage(entries) {
    const buffer = entries.slice();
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

    const classListOf = (node) => ({
        contains: (name) => String(node.className === undefined ? '' : node.className).split(' ').includes(name)
    });

    const splash = { className: 'splash' };
    splash.classList = classListOf(splash);
    const body = { className: 'body' };
    body.classList = classListOf(body);

    const document = {
        readyState: 'interactive',
        body,
        documentElement: { matches: () => false, querySelector: () => null },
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
        }

        observe() {
        }

        disconnect() {
        }
    }

    const window = {
        document,
        MutationObserver: FakeObserver,
        performance: {
            now: () => 1500,
            getEntriesByType: (type) => (type === 'resource' ? buffer.slice() : [])
        }
    };

    return {
        window,
        document,
        report() {
            return JSON.parse(window.__tnPagePhases.report(PAGE));
        },
        addEntries(extra) {
            for (const item of extra) {
                buffer.push(item);
            }
        }
    };
}

/** One installed page side over one fresh module instance and one fake page, torn down whatever the
 *  case does. A fresh instance per tag keeps the cases independent of each other and of their order. */
async function withPage(tag, entries, body) {
    assert.equal(existsSync(OVERLAY), true,
        'the page side is missing: ' + OVERLAY + '. Without it nothing reads the resource buffer at all');
    const page = await import(pathToFileURL(OVERLAY).href + '?case=' + tag);
    const fake = makePage(entries);
    const view = page.install({ window: fake.window, document: fake.document, now: () => 1500 });
    try {
        return await body({ page, fake });
    } finally {
        view.destroy();
    }
}

/**
 * The fixture guard: which entries the three steps keep, worked out here from the fixture alone.
 *
 * This is not the rule under test - that is measured through the page side, below. It exists so the
 * fixture cannot quietly stop discriminating: if a later edit gave an excluded entry a smaller end, or
 * made two entries the entry module, the equality further down would still pass while proving nothing.
 */
function fixtureFold(entries) {
    const srcChunk = (e) => {
        const at = e.name.indexOf('/src/');
        if (at < 0) {
            return false;
        }
        const path = e.name.substring(at + '/src/'.length);
        return path.length > 0 && path.indexOf('/') < 0 && path.endsWith('.js');
    };
    const entryOf = (e) => {
        const file = e.name.substring(e.name.indexOf('/src/') + '/src/'.length);
        const stem = file.substring(0, file.length - '.js'.length);
        return ENTRY_BASENAMES.some((basename) => stem.startsWith(basename + '-'));
    };
    const chunks = entries.filter(srcChunk);
    const entryChunk = chunks.filter(entryOf)[0];
    const batch = chunks.filter((e) => e.startTime <= entryChunk.responseEnd);
    return { chunks, entryChunk, batch, answer: Math.max(...batch.map((e) => e.responseEnd)) };
}

// ---------------------------------------------------------------------------------------------------
// The case: one synthetic list from the plan, one answer, then the same list made longer.
// ---------------------------------------------------------------------------------------------------

test('DoD 2: the mark is the largest responseEnd of the entry module\'s in-flight /src/ batch', async () => {
    const list = [ENTRY, IN_FLIGHT, ...EXCLUDED.map((item) => item.at)];

    // --- Stage 1: the fixture discriminates. Fails before the page is even asked. ------------------
    const fold = fixtureFold(list);
    assert.equal(fold.entryChunk, ENTRY,
        'the fixture must make exactly one entry module, and it is `/src/mobile-AAA.js`; the fold found ' +
        (fold.entryChunk ? fold.entryChunk.name : 'none'));
    assert.equal(fold.batch.length, 2,
        'the in-flight batch must hold the entry module and one chunk - `/src/mobile-AAA.js` and ' +
        '`/src/glob-BBB.js`; the fold kept ' + fold.batch.map((e) => e.name).join(', '));
    assert.equal(fold.answer, EXPECTED_MS,
        'the fixture\'s own answer must be ' + msText(EXPECTED_MS) + ' ms, got ' + fold.answer);

    // The decisions the plan rests on have to be visible in the one number the page writes, so every
    // exclusion that claims to be decisive must end after the answer, and each excluded step needs at
    // least one of those. A fixture that stopped satisfying this would let the equality below pass
    // while proving nothing.
    for (const step of [1, 3]) {
        const witnesses = EXCLUDED.filter((item) => item.step === step && item.decisive);
        assert.ok(witnesses.length >= 1,
            'step ' + step + ' of the rule needs at least one excluded entry whose `responseEnd` is above ' +
            'the answer, or dropping that step could not be seen at all');
    }
    for (const item of EXCLUDED.filter((candidate) => candidate.decisive)) {
        assert.ok(item.at.responseEnd > EXPECTED_MS,
            'a decisive exclusion must end AFTER the answer: ' + item.at.name + ' ends at ' +
            item.at.responseEnd + ' ms against an answer of ' + msText(EXPECTED_MS) +
            ' ms, so dropping step ' + item.step + ' would change nothing');
    }

    // And the presence-only entry is witnessed where it can be: it is in neither the app's chunks nor
    // the six entry basenames, so it can neither be folded in nor be mistaken for the entry module.
    const overlay = EXCLUDED[0].at;
    assert.equal(fold.chunks.includes(overlay), false,
        'a `/overlay/` script is not one of the app\'s own module chunks: ' + overlay.name);
    assert.notEqual(fold.entryChunk, overlay,
        'the dash rule keeps a `/overlay/` script out of the entry basenames: ' + overlay.name);

    // --- Stage 2: the list, asked once. The number, the participation, the exclusions. --------------
    await withPage('batch-rule', list, ({ fake }) => {
        const ms = markMs(fake.report());
        assert.equal(ms, msText(EXPECTED_MS),
            'the mark must be the largest `responseEnd` among the /src/ chunks whose request was already ' +
            'in flight when the entry module answered: `mobile-AAA.js` ends at 1010.0 and binds the ' +
            'batch, `glob-BBB.js` (start 980.0) is in it and ends at ' + msText(EXPECTED_MS) + '. Read ' +
            ms + ' ms instead. The tempting others are all larger and all excluded: ' +
            '`assets/local-server-worker-DDD.js` 1200.0 is in flight but not under /src/; ' +
            '`mobile_layout-CCC.js` 1190.2 and `late-EEE.js` 1300.0 are under /src/ but requested only ' +
            'after the entry module had arrived (1173.1 and 1240.0, against a bound of 1010.0)');

        // The same answer, stated as the three things that must NOT have supplied it. Redundant with
        // the equality above by construction, and kept because each one names a different broken step.
        assert.notEqual(ms, msText(IN_FLIGHT.responseEnd - IN_FLIGHT.startTime),
            'the moment is a `responseEnd` on the page clock, not a duration: ' +
            msText(IN_FLIGHT.responseEnd - IN_FLIGHT.startTime) + ' ms is how long `glob-BBB.js` took to ' +
            'arrive, and it is not when it arrived');
        assert.notEqual(ms, msText(ENTRY.responseEnd),
            'the answer is the END OF THE BATCH, not the entry module\'s own end (' +
            msText(ENTRY.responseEnd) + ' ms): `glob-BBB.js` was still arriving for 86.5 ms after the ' +
            'entry module had answered, and the fetch half is not over until the last of them is in');
    });

    // --- Stage 3: appending later chunks cannot move it. --------------------------------------------
    await withPage('batch-rule-stable', list, ({ fake }) => {
        const first = markMs(fake.report());
        fake.addEntries(LATER);
        const second = markMs(fake.report());
        assert.equal(second, first,
            'the mark read ' + first + ' ms first and ' + second + ' ms after two chunks that arrived ' +
            'later were appended (' + LATER.map((e) => e.name.split('/').pop() + ' ' + e.responseEnd).join(', ') +
            '). A number that followed the newest entry would answer "the fetching finished" for a ' +
            'moment when the interface is already on screen');
        assert.equal(second, msText(EXPECTED_MS), 'and it is still the in-flight batch\'s own largest end');
    });

    // --- Stage 4: a list that holds the later chunks from the start answers the same. ---------------
    // Without this stage the case would only prove "the first moment wins": a recorder that kept its
    // first reading would pass stage 3 while the rule underneath it was gone.
    await withPage('batch-rule-extended', list.concat(LATER), ({ fake }) => {
        assert.equal(markMs(fake.report()), msText(EXPECTED_MS),
            'a page whose buffer already holds ' + LATER.length + ' chunks requested after the entry ' +
            'module answered (one of them ending at ' + msText(Math.max(...LATER.map((e) => e.responseEnd))) +
            ' ms) must still answer ' + msText(EXPECTED_MS) + ' ms on its first read. If it answers a ' +
            'larger number here, the batch was never bounded by the entry module\'s own answer and the ' +
            'mark is measuring the whole boot a second time');
    });
});
