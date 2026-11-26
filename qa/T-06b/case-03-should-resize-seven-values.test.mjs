// QA case T-06b/03 - task T-06, DoD 2: `shouldResizeForKeyboard` answers the three values the task
// row names, plus the four shapes of a broken height that arrive from the same measurement.
//
// Traceability: T-06 DoD item 2.
//
// What it proves: the decision is "a keyboard is worth resizing for only when it is both reported AND
// taller than zero", and nothing else: (false,0) and (true,0) are no keyboard, (true,300) is one, and
// a negative, NaN or infinite height is never one even when the window says a keyboard is up.
//
// Where the four extra rows come from. The height is `innerHeight - visualViewport.height`: a
// pinch-zoom or a rounding artefact makes it negative, a missing `visualViewport` makes it NaN, and a
// divide-by-zero style mistake makes it infinite. Resizing for any of those leaves a permanent gap at
// the bottom of the page, which is the visible half of the same bug.
//
// This case deliberately adds NO boundary of its own. It does not test 0.5, or 1, or a height exactly
// equal to a keyboard's - those numbers are not in the task row, and inventing one would turn a case
// into a second specification.
//
// Point QA_SUBJECT_ROOT at a copy of the repository to watch this case fail on a broken copy.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, '..', '..');
/** The subject tree: this repository, or a copy of it handed in by QA_SUBJECT_ROOT. */
const subjectRoot = process.env.QA_SUBJECT_ROOT ? resolve(process.env.QA_SUBJECT_ROOT) : repoRoot;

const insetsTsPath = join(subjectRoot, 'entry', 'src', 'main', 'ets', 'core', 'insets.ts');

async function loadInsetFunction() {
    assert.ok(existsSync(insetsTsPath), 'the host insets module is missing: ' + insetsTsPath);
    const module = await import(pathToFileURL(insetsTsPath).href);
    assert.equal(typeof module.shouldResizeForKeyboard, 'function',
        'insets.ts must export shouldResizeForKeyboard');
    return module.shouldResizeForKeyboard;
}

/** The three rows the task row writes out, in its own words. */
const DOCUMENTED_ROWS = [
    { visible: false, height: 0, expected: false, why: '(false, 0) is no keyboard at all' },
    { visible: true, height: 300, expected: true, why: '(true, 300) is a keyboard worth resizing for' },
    { visible: true, height: 0, expected: false, why: '(true, 0) reports a keyboard with no height' }
];

/** The four broken heights the same measurement can produce. */
const BROKEN_ROWS = [
    { visible: true, height: -1, expected: false, why: 'a negative height is a zoom or a rounding artefact' },
    { visible: true, height: Number.NaN, expected: false, why: 'NaN is a missing visualViewport' },
    { visible: true, height: Number.POSITIVE_INFINITY, expected: false, why: 'infinity is not a height' },
    { visible: false, height: 300, expected: false, why: 'a height with no keyboard reported is not one' }
];

test('T-06 DoD 2: the three documented rows hold', async () => {
    const shouldResizeForKeyboard = await loadInsetFunction();

    for (const row of DOCUMENTED_ROWS) {
        assert.equal(shouldResizeForKeyboard(row.visible, row.height), row.expected,
            '(' + row.visible + ', ' + row.height + ') answered '
            + shouldResizeForKeyboard(row.visible, row.height) + ': ' + row.why);
    }
});

test('T-06 DoD 2: a broken height is never a keyboard, even when one is reported', async () => {
    const shouldResizeForKeyboard = await loadInsetFunction();

    for (const row of BROKEN_ROWS) {
        assert.equal(shouldResizeForKeyboard(row.visible, row.height), row.expected,
            '(' + row.visible + ', ' + String(row.height) + ') answered '
            + shouldResizeForKeyboard(row.visible, row.height) + ': ' + row.why);
    }
});

test('T-06 DoD 2: the decision still separates a reported keyboard from an unreported one', async () => {
    const shouldResizeForKeyboard = await loadInsetFunction();

    // The two rows that share a height and differ only in `visible`. Asserting them together is what
    // makes the table above a decision rather than a function that always answers false.
    assert.equal(shouldResizeForKeyboard(true, 300), true);
    assert.equal(shouldResizeForKeyboard(false, 300), false,
        'the only difference is the report, so the report must be what the answer turns on');
});
