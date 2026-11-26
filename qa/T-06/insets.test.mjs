// Case T-06 - the host side of the phone shell: the four safe-area variables the page reads,
// and whether a keyboard is worth resizing for.
//
// What this case is for. `50-mobile-layout.css` reads a safe-area inset as
// `var(--safe-area-inset-top, env(safe-area-inset-top))` and so on for the other three sides,
// because ArkWeb reports every `env(safe-area-inset-*)` as 0 on this device (measured in
// `docs/evidence/M2/T-05-touch.md`). So the four values only ever exist if the host writes them,
// and two things then have to stay true for the page to reserve the notch and the gesture strip:
//
//  - exactly those four names, always the same four, always in the same order;
//  - no keyboard variable at all. The page measures its own keyboard (DoD 5); a host that also
//    wrote a height would be a second, disagreeing source of truth for the same number.
//
// The grep half of DoD 1 is here and not in the evidence file, because a check somebody has to
// remember to run is a check that stops running. It scans the two places this crew can write a
// keyboard variable into: the host's own ArkTS (`entry/src/main/ets`) and the overlays it injects
// (`compatibility/overlay/standalone`). The packed upstream bundle under
// `entry/src/main/resources/rawfile/standalone` is deliberately NOT scanned: it is a gitignored
// build product that `build-standalone.mjs` regenerates from the read-only upstream tree, so a
// name in it would be upstream's, not a host that wrote one.
//
// It imports the app's pure-logic sources directly (no `@ohos.*`), which is why `qa/run-all.ps1`
// can run it on Node.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, '..', '..');
const insetsTsPath = join(repoRoot, 'entry', 'src', 'main', 'ets', 'core', 'insets.ts');
const insetsEtsPath = join(repoRoot, 'entry', 'src', 'main', 'ets', 'host', 'Insets.ets');
const hostEtsDir = join(repoRoot, 'entry', 'src', 'main', 'ets');
const overlayDir = join(repoRoot, 'compatibility', 'overlay', 'standalone');

/**
 * The four names the page reads, in the order the host must write them (clockwise from the top).
 *
 * Spelled out here rather than imported from `insets.ts` on purpose: a case that reads the list
 * back from the code it is checking agrees with any typo the code contains.
 */
const EXPECTED_VARS = [
    '--safe-area-inset-top',
    '--safe-area-inset-right',
    '--safe-area-inset-bottom',
    '--safe-area-inset-left'
];

/**
 * The two keyboard names the host is forbidden to write, in the shapes a write takes. DoD 1.
 *
 * Written shapes, not a bare substring: the page owns `--tn-keyboard-height` and the host is
 * allowed to *read* it for evidence (that read is what proves the page's own detection has
 * something to compare against). What must never appear is the host setting either name.
 */
const FORBIDDEN_WRITES = [
    'setProperty("--keyboard-height"',
    "setProperty('--keyboard-height'",
    'setProperty("--tn-keyboard-height"',
    "setProperty('--tn-keyboard-height'",
    '--keyboard-height:',
    '--tn-keyboard-height:'
];

/**
 * Loads the pure module by path, so a missing file fails the cases that need it with a sentence
 * about the missing behaviour instead of a module-resolution stack.
 */
async function loadInsets() {
    assert.ok(existsSync(insetsTsPath), 'the host insets module is missing: ' + insetsTsPath);
    return await import(pathToFileURL(insetsTsPath).href);
}

// ---------------------------------------------------------------------------
// DoD 1 - exactly four safe-area variables, stable order
// ---------------------------------------------------------------------------

test('DoD 1: toCssVars emits exactly the four safe-area names, in a fixed order', async () => {
    const { toCssVars } = await loadInsets();
    assert.equal(typeof toCssVars, 'function', 'insets.ts must export toCssVars');

    const vars = toCssVars({ top: 44, right: 8, bottom: 20, left: 4 });

    assert.deepEqual(vars.map((entry) => entry.name), EXPECTED_VARS,
        'the host must write exactly these four names, in this order');
    assert.equal(vars.length, 4, 'four variables, no more: a fifth is a contract the page never reads');
});

test('DoD 1: every value is an integer number of px', async () => {
    const { toCssVars } = await loadInsets();

    const vars = toCssVars({ top: 44, right: 8, bottom: 20, left: 4 });

    assert.deepEqual(vars.map((entry) => entry.value), ['44px', '8px', '20px', '4px'],
        'a value with no unit is not a length, and CSS would drop the declaration');
});

test('DoD 1: a fractional inset is rounded and a broken one becomes 0px, never negative', async () => {
    const { toCssVars } = await loadInsets();

    // A window rect can arrive fractional (dpi scaling) and can arrive as a negative leave-behind
    // when a side is not reserved at all. A negative inset would pull the page off the screen.
    const rounded = toCssVars({ top: 43.6, right: 0, bottom: 0, left: 0 });
    assert.equal(rounded[0].value, '44px', '43.6px must round to 44px');

    for (const broken of [-1, -44, Number.NaN, Number.POSITIVE_INFINITY]) {
        const vars = toCssVars({ top: broken, right: broken, bottom: broken, left: broken });
        assert.deepEqual(vars.map((entry) => entry.value), ['0px', '0px', '0px', '0px'],
            'inset ' + broken + ' must clamp to 0px');
        assert.deepEqual(vars.map((entry) => entry.name), EXPECTED_VARS,
            'a broken value must not change which names are written');
    }
});

// ---------------------------------------------------------------------------
// DoD 1 - the host writes those four and no keyboard variable
// ---------------------------------------------------------------------------

test('DoD 1: the host names exactly those four safe-area variables, and no other side', () => {
    assert.ok(existsSync(insetsEtsPath), 'the host insets writer is missing: ' + insetsEtsPath);

    // Every `--safe-area-inset-*` the host side mentions, over the module that declares the names,
    // the class that writes them and the stylesheets that read them. A fifth name (a typo, or a
    // `---inset` variant) would be a variable the page never reads, written for ever.
    const mentioned = new Set();
    for (const [root, extensions] of [
        [hostEtsDir, ['.ts', '.ets']],
        [overlayDir, ['.css']]
    ]) {
        for (const file of sourceFiles(root, extensions)) {
            const text = readFileSync(file, 'utf8');
            for (const match of text.matchAll(/--safe-area-inset-[a-z-]*/g)) {
                if (match[0].endsWith('-')) {
                    continue; // `--safe-area-inset-` followed by prose, not a name
                }
                mentioned.add(match[0]);
            }
        }
    }
    assert.deepEqual([...mentioned].sort(), [...EXPECTED_VARS].sort(),
        'the host side mentions a safe-area name the page does not read: ' + [...mentioned].join(', '));

    // And the writer really writes them: it takes the declarations from `toCssVars` (which DoD 1's
    // first case pins to four names) and hands each one to `style.setProperty`. Asserting the names
    // are mentioned is not enough - a file could name all four and write none.
    const writer = readFileSync(insetsEtsPath, 'utf8');
    assert.equal(writer.includes('toCssVars'), true,
        'Insets.ets must write the declarations core/insets.ts produces, not a second copy of them');
    assert.match(writer, /\.setProperty\(/,
        'Insets.ets must hand the declarations to the page, not merely declare them');
});

test('DoD 1: the host never writes a keyboard variable, and neither does an overlay', () => {
    const roots = [
        [hostEtsDir, ['.ts', '.ets'], 'the host\'s own ArkTS'],
        [overlayDir, ['.js', '.css'], 'the overlays it injects']
    ];

    const offenders = [];
    let scanned = 0;
    for (const [root, extensions, what] of roots) {
        const files = sourceFiles(root, extensions);
        scanned += files.length;
        for (const file of files) {
            const text = readFileSync(file, 'utf8');
            for (const write of FORBIDDEN_WRITES) {
                if (text.includes(write)) {
                    offenders.push(what + ': ' + file + ' contains ' + write);
                }
            }
        }
    }

    assert.ok(scanned >= 5, 'the scan read ' + scanned + ' file(s); it was meant to read a real tree');
    assert.deepEqual(offenders, [],
        'the page measures its own keyboard (DoD 5): a second value from the host would disagree ' +
        'with it. Offenders: ' + offenders.join(' | '));
});

/** Every readable source file under `root`, skipping vendored trees and binary payloads. */
function sourceFiles(root, extensions) {
    const out = [];
    if (!existsSync(root)) {
        return out;
    }
    const walk = (dir) => {
        for (const entry of readdirSync(dir, { withFileTypes: true })) {
            const full = join(dir, entry.name);
            if (entry.isDirectory()) {
                if (entry.name === 'node_modules' || entry.name === 'build' || entry.name === '.hvigor') {
                    continue;
                }
                walk(full);
            } else if (entry.isFile() && extensions.some((ext) => entry.name.endsWith(ext))) {
                if (statSync(full).size < 4 * 1024 * 1024) {
                    out.push(full);
                }
            }
        }
    };
    walk(root);
    return out;
}

test('DoD 1: no keyboard variable is written by the host or by an overlay', () => {
    const roots = [
        [hostEtsDir, ['.ts', '.ets'], 'the host\'s own ArkTS'],
        [overlayDir, ['.js', '.css'], 'the overlays it injects']
    ];

    const offenders = [];
    let scanned = 0;
    for (const [root, extensions, what] of roots) {
        const files = sourceFiles(root, extensions);
        scanned += files.length;
        for (const file of files) {
            const text = readFileSync(file, 'utf8');
            for (const write of FORBIDDEN_WRITES) {
                if (text.includes(write)) {
                    offenders.push(what + ': ' + file + ' contains ' + write);
                }
            }
        }
    }

    assert.ok(scanned >= 5, 'the scan read ' + scanned + ' file(s); it was meant to read a real tree');
    assert.deepEqual(offenders, [],
        'the page measures its own keyboard (DoD 5): a second value from the host would disagree ' +
        'with it. Offenders: ' + offenders.join(' | '));
});

// ---------------------------------------------------------------------------
// DoD 3 - the insets the page still has to reserve for itself
//
// Measured on the emulator (docs/evidence/M2/T-06-insets.md): the `Web` component is placed inside
// the window's safe area already - its viewport is exactly `window height - status bar - gesture
// strip` (677 CSS px of 744) - so a host that writes the full window insets makes the page reserve
// the same strip twice. This decision is what keeps the four variables honest: the page is given
// what it still lacks, not what the shell has already taken.
// ---------------------------------------------------------------------------

test('DoD 3: a shell that already reserved the safe area needs 0 from the host', async () => {
    const { pageInsets } = await loadInsets();
    assert.equal(typeof pageInsets, 'function', 'insets.ts must export pageInsets');

    // The emulator, measured: 1320x2232 px at density 3 = 744 CSS px tall; status bar 39 CSS px,
    // gesture strip 28; the page reports innerHeight 677 = 744 - 39 - 28.
    const windowInsets = { top: 39, right: 0, bottom: 28, left: 0 };
    assert.deepEqual(pageInsets(windowInsets, 744, 677), { top: 0, right: 0, bottom: 0, left: 0 },
        'a page that is already 67px shorter than the window has nothing left to reserve');

    // A page one row short of the same arithmetic still counts as reserved: the viewport height is
    // a rounded measurement, not an exact one.
    assert.deepEqual(pageInsets(windowInsets, 744, 676), { top: 0, right: 0, bottom: 0, left: 0 },
        'a 1px rounding difference must not flip the decision');
});

test('DoD 3: a page that fills the whole window (immersive shell) gets the real insets', async () => {
    const { pageInsets } = await loadInsets();
    const windowInsets = { top: 39, right: 0, bottom: 28, left: 0 };

    // Nothing was reserved for the page, so the page reserves all four sides itself - which is the
    // only case where the four variables carry a value.
    assert.deepEqual(pageInsets(windowInsets, 744, 744), windowInsets,
        'a full-height page must be told the real insets');
    assert.deepEqual(pageInsets(windowInsets, 744, 800), windowInsets,
        'a viewport taller than the window is not "already reserved" either');
});

test('DoD 3: an unmeasurable page falls back to the window insets, never to zero', async () => {
    const { pageInsets } = await loadInsets();
    const windowInsets = { top: 39, right: 0, bottom: 28, left: 0 };

    // Before the page exists there is nothing to measure. Guessing "0" here is the guess that puts
    // content under the notch; guessing the window insets at worst leaves a gap, which is visible.
    for (const unknown of [0, Number.NaN, -1]) {
        assert.deepEqual(pageInsets(windowInsets, 744, unknown), windowInsets,
            'viewport height ' + unknown + ' must not be read as "already reserved"');
        assert.deepEqual(pageInsets(windowInsets, unknown, 677), windowInsets,
            'window height ' + unknown + ' must not be read as "already reserved"');
    }
});

// ---------------------------------------------------------------------------
// DoD 2 - the three values the task row names
// ---------------------------------------------------------------------------

test('DoD 2: shouldResizeForKeyboard answers the three cases in the task row', async () => {
    const { shouldResizeForKeyboard } = await loadInsets();
    assert.equal(typeof shouldResizeForKeyboard, 'function',
        'insets.ts must export shouldResizeForKeyboard');

    assert.equal(shouldResizeForKeyboard(false, 0), false, '(false, 0) is no keyboard');
    assert.equal(shouldResizeForKeyboard(true, 300), true, '(true, 300) is a keyboard worth resizing for');
    assert.equal(shouldResizeForKeyboard(true, 0), false,
        '(true, 0) reports a keyboard with no height: nothing to reserve');
});

test('DoD 2: a negative or non-finite height is never a keyboard', async () => {
    const { shouldResizeForKeyboard } = await loadInsets();

    // The value comes from `innerHeight - visualViewport.height`. A visual viewport taller than the
    // window (a pinch-zoom, a rounding artefact) yields a negative number, and a missing
    // `visualViewport` yields NaN - neither is a keyboard, and resizing for one would leave a gap.
    assert.equal(shouldResizeForKeyboard(true, -1), false, 'a negative height is not a keyboard');
    assert.equal(shouldResizeForKeyboard(true, Number.NaN), false, 'NaN is not a keyboard');
    assert.equal(shouldResizeForKeyboard(true, Number.POSITIVE_INFINITY), false,
        'an infinite height is not a keyboard');
    assert.equal(shouldResizeForKeyboard(false, 300), false,
        'a height with no keyboard reported is not a keyboard');
});
