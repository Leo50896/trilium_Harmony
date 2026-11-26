// QA case T-06b/04 - task T-06, DoD 3: `pageInsets` decides how much of the safe area the PAGE still
// has to reserve, and the three answers are all that stands between the content and the notch.
//
// Traceability: T-06 DoD item 3 (mechanism side; the on-device geometry is the device case).
//
// What it proves:
//
//  1. a page the shell has ALREADY placed inside the safe area gets 0 - it has lost that strip from
//     its viewport, so a host that also writes the window's insets makes the page reserve the same
//     strip twice (measured once: the title row dropped a second status bar's height);
//  2. a page that fills the whole window (an immersive shell) gets the real values;
//  3. a page that cannot be measured yet gets the real values too, never 0 - "0" is the guess that
//     puts the content under the notch, and a visible gap is the failure worth having;
//  4. a window rect with a negative side never reaches the page as a negative length: `pageInsets`
//     passes the rect through, and `toCssVars` clamps it, which is the pair that matters. Asserted as
//     the pair on purpose - the doc comment claims the clamp, and the clamp is not in this function.
//
// The measured numbers this case is built on: a 744 CSS px window with a 39 px status bar and a 28 px
// gesture strip leaves the page a 677 px viewport, and 744 - 677 = 67 = 39 + 28. Those four numbers
// appear below as they were measured; everything else is the rule the function states.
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

/** The emulator, as measured: window 744 CSS px, status bar 39, gesture strip 28, viewport 677. */
const WINDOW_INSETS = { top: 39, right: 0, bottom: 28, left: 0 };
const WINDOW_HEIGHT_CSS = 744;
const VIEWPORT_HEIGHT_CSS = 677;
const RESERVED = { top: 0, right: 0, bottom: 0, left: 0 };

async function loadInsets() {
    assert.ok(existsSync(insetsTsPath), 'the host insets module is missing: ' + insetsTsPath);
    const module = await import(pathToFileURL(insetsTsPath).href);
    assert.equal(typeof module.pageInsets, 'function', 'insets.ts must export pageInsets');
    assert.equal(typeof module.toCssVars, 'function',
        'insets.ts must export toCssVars: branch 4 is asserted on the pair');
    return module;
}

test('T-06 DoD 3: a shell that already reserved the safe area needs zero from the host', async () => {
    const { pageInsets } = await loadInsets();

    // The measured tuple. 744 - 677 = 67 taken, 39 + 28 = 67 reserved: the page already lost exactly
    // the strip the host would otherwise write.
    assert.deepEqual(pageInsets(WINDOW_INSETS, WINDOW_HEIGHT_CSS, VIEWPORT_HEIGHT_CSS), RESERVED,
        'a page 67 CSS px shorter than a window whose sides total 67 has nothing left to reserve. '
        + 'Writing the window insets here is the double reservation that pushed the title row down '
        + '117 physical px in the measurement.');

    // The viewport height is a rounded measurement, so a row or two of difference must not flip it:
    // the page lost 66 or 65 instead of 67, and still counts as reserved.
    assert.deepEqual(pageInsets(WINDOW_INSETS, WINDOW_HEIGHT_CSS, VIEWPORT_HEIGHT_CSS + 1), RESERVED,
        'a 1 px rounding difference must not flip the decision (the module documents two px of '
        + 'tolerance for exactly this)');
    assert.deepEqual(pageInsets(WINDOW_INSETS, WINDOW_HEIGHT_CSS, VIEWPORT_HEIGHT_CSS + 2), RESERVED,
        'inside the documented tolerance the page still counts as reserved');
});

test('T-06 DoD 3: a page that fills the whole window gets the real insets', async () => {
    const { pageInsets } = await loadInsets();

    // An immersive shell took nothing away, so the page reserves all four sides itself - the only
    // case in which the four variables carry a value.
    assert.deepEqual(pageInsets(WINDOW_INSETS, WINDOW_HEIGHT_CSS, WINDOW_HEIGHT_CSS), WINDOW_INSETS,
        'a full-height page must be told the real insets');
    assert.deepEqual(pageInsets(WINDOW_INSETS, WINDOW_HEIGHT_CSS, WINDOW_HEIGHT_CSS + 56), WINDOW_INSETS,
        'a viewport taller than the window was not reserved for either');
});

test('T-06 DoD 3: an unmeasurable page falls back to the window insets, never to zero', async () => {
    const { pageInsets } = await loadInsets();

    for (const unknown of [0, -1, Number.NaN, undefined]) {
        assert.deepEqual(pageInsets(WINDOW_INSETS, WINDOW_HEIGHT_CSS, unknown), WINDOW_INSETS,
            'viewport height ' + String(unknown) + ' must not be read as "already reserved": before '
            + 'the page exists there is nothing to measure, and reserving nothing puts the content '
            + 'under the notch.');
        assert.deepEqual(pageInsets(WINDOW_INSETS, unknown, VIEWPORT_HEIGHT_CSS), WINDOW_INSETS,
            'window height ' + String(unknown) + ' must not be read as "already reserved" either');
    }
});

test('T-06 DoD 3: a negative side never reaches the page as a negative length', async () => {
    const { pageInsets, toCssVars } = await loadInsets();

    // A side can be reported as a negative leave-behind. `pageInsets` passes the rect through by
    // design (it decides how much, not how to spell it); `toCssVars` is the clamp, and the pair is
    // what the page sees. Asserted as a pair so neither half can be removed quietly.
    const negative = { top: -5, right: 0, bottom: -28, left: 0 };
    const passed = pageInsets(negative, WINDOW_HEIGHT_CSS, WINDOW_HEIGHT_CSS);

    assert.deepEqual(toCssVars(passed), [
        { name: '--safe-area-inset-top', value: '0px' },
        { name: '--safe-area-inset-right', value: '0px' },
        { name: '--safe-area-inset-bottom', value: '0px' },
        { name: '--safe-area-inset-left', value: '0px' }
    ], 'a negative side becomes 0px before it is written, or the page is pulled off the screen');
});

test('T-06 DoD 3: the decision turns on the measured difference, not on a fixed answer', async () => {
    const { pageInsets } = await loadInsets();

    // Same window, same insets, two viewport heights on either side of "the shell reserved the strip".
    // One answering 0 and the other answering the real values is what makes branch 1 a decision and
    // not a constant. 744 - 680 = 64 taken, which is less than the 39 + 28 the sides account for:
    // this page was NOT placed inside the safe area, and it must reserve its own sides.
    assert.deepEqual(pageInsets(WINDOW_INSETS, WINDOW_HEIGHT_CSS, VIEWPORT_HEIGHT_CSS), RESERVED);
    assert.deepEqual(pageInsets(WINDOW_INSETS, WINDOW_HEIGHT_CSS, 680), WINDOW_INSETS,
        'a page that lost only 64 px has not lost the 67 px the sides account for, so it is not this '
        + 'shell\'s reserved layout and the page must still reserve its own sides');
});
