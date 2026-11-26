// QA case T-06b/01 - task T-06, DoD 1: exactly four `--safe-area-inset-*` names, stable order, and
// no keyboard variable written by the host.
//
// Traceability: T-06 DoD item 1.
//
// What it proves: `toCssVars` emits exactly the four names the page reads, in the fixed clockwise
// order, always as an integer `px` length, with anything that is not a positive finite number
// clamped to `0px`; and neither the host's ArkTS nor an injected overlay WRITES a keyboard variable.
//
// Why the write half is separate from the read half (case T-06b/02). The page measures its own
// keyboard and writes `--tn-keyboard-height` on `body`; the host is allowed - and required, for
// DoD 5's evidence - to READ it, and must never write it. A host that also wrote a height would be a
// second, disagreeing source of truth for the same number, and the one that loses is the page's,
// silently.
//
// The two mutation tests at the end exist because a grep is only worth what the red it can produce:
// they take a copy of the real text, break it in memory the two ways this rule can be broken, and
// assert that the same check this file runs over the tree reports the break. A case that cannot go
// red has not been tested.
//
// Point QA_SUBJECT_ROOT at a copy of the repository to watch this case fail on a broken copy.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, '..', '..');
/** The subject tree: this repository, or a copy of it handed in by QA_SUBJECT_ROOT. */
const subjectRoot = process.env.QA_SUBJECT_ROOT ? resolve(process.env.QA_SUBJECT_ROOT) : repoRoot;

const hostDir = join(subjectRoot, 'entry', 'src', 'main', 'ets');
const insetsTsPath = join(hostDir, 'core', 'insets.ts');
const insetsEtsPath = join(hostDir, 'host', 'Insets.ets');
const overlayDir = join(subjectRoot, 'compatibility', 'overlay', 'standalone');

/**
 * The four names the page reads, spelled out here rather than read back from the code it checks:
 * a case that imports the list from its subject agrees with any typo the subject contains.
 */
const EXPECTED_VARS = [
    '--safe-area-inset-top',
    '--safe-area-inset-right',
    '--safe-area-inset-bottom',
    '--safe-area-inset-left'
];

/**
 * How a keyboard variable can be WRITTEN. Written shapes, not the bare name: the read side is legal
 * and required, so the bare name would flag the thing DoD 5 needs.
 */
const FORBIDDEN_WRITES = [
    'setProperty("--keyboard-height"',
    "setProperty('--keyboard-height'",
    'setProperty("--tn-keyboard-height"',
    "setProperty('--tn-keyboard-height'",
    '--keyboard-height:',
    '--tn-keyboard-height:'
];

async function loadInsets() {
    assert.ok(existsSync(insetsTsPath), 'the host insets module is missing: ' + insetsTsPath);
    return await import(pathToFileURL(insetsTsPath).href);
}

/** Every source file under `root` with one of `extensions`, skipping build output. */
function sourceFiles(root, extensions) {
    const out = [];
    if (!existsSync(root)) {
        return out;
    }
    const walk = (dir) => {
        for (const entry of readdirSync(dir, { withFileTypes: true })) {
            const full = join(dir, entry.name);
            if (entry.isDirectory()) {
                if (entry.name !== 'node_modules' && entry.name !== 'build' && entry.name !== '.hvigor') {
                    walk(full);
                }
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

/** The `--safe-area-inset-*` names one text mentions (a trailing `-` is prose, not a name). */
function safeAreaNamesIn(text) {
    const names = new Set();
    for (const match of text.matchAll(/--safe-area-inset-[a-z-]*/g)) {
        if (!match[0].endsWith('-')) {
            names.add(match[0]);
        }
    }
    return names;
}

/** The keyboard writes one text contains, in the shapes above. */
function keyboardWritesIn(text) {
    return FORBIDDEN_WRITES.filter((write) => text.includes(write));
}

// ---------------------------------------------------------------------------
// DoD 1 - the four names, their order, and their values
// ---------------------------------------------------------------------------

test('T-06 DoD 1: toCssVars emits exactly the four safe-area names, in the fixed order', async () => {
    const { toCssVars, SAFE_AREA_CSS_VARS } = await loadInsets();
    assert.equal(typeof toCssVars, 'function', 'insets.ts must export toCssVars');

    const vars = toCssVars({ top: 39, right: 0, bottom: 28, left: 0 });
    assert.deepEqual(vars.map((entry) => entry.name), EXPECTED_VARS,
        'the host must write exactly these four names, in this order: ' + JSON.stringify(vars));
    assert.equal(vars.length, 4,
        'four variables and no more. A fifth name is a custom property no stylesheet reads; a missing '
        + 'one leaves that side on the env() fallback, which ArkWeb reports as 0 on this device.');

    // The exported list is the same list, in the same order: it is what the writer iterates over.
    assert.deepEqual(SAFE_AREA_CSS_VARS, EXPECTED_VARS,
        'SAFE_AREA_CSS_VARS is the list every write goes through: ' + JSON.stringify(SAFE_AREA_CSS_VARS));
});

test('T-06 DoD 1: every value is an integer number of px', async () => {
    const { toCssVars } = await loadInsets();

    const vars = toCssVars({ top: 39, right: 0, bottom: 28, left: 4 });
    assert.deepEqual(vars.map((entry) => entry.value), ['39px', '0px', '28px', '4px'],
        'a value with no unit is not a length and CSS drops the declaration; a fractional value is '
        + 'not something a window rect should hand the page: ' + JSON.stringify(vars));

    const rounded = toCssVars({ top: 43.6, right: 0, bottom: 0, left: 0 });
    assert.equal(rounded[0].value, '44px', '43.6px must round to 44px, not truncate to 43px');
});

test('T-06 DoD 1: a negative, zero, NaN or infinite inset becomes 0px and never changes the names', async () => {
    const { toCssVars } = await loadInsets();

    for (const broken of [-1, -44, 0, -0, Number.NaN, Number.POSITIVE_INFINITY,
        Number.NEGATIVE_INFINITY, undefined]) {
        const vars = toCssVars({ top: broken, right: broken, bottom: broken, left: broken });
        assert.deepEqual(vars.map((entry) => entry.value), ['0px', '0px', '0px', '0px'],
            'inset ' + String(broken) + ' must clamp to 0px: a negative inset pulls the page off the '
            + 'screen, and NaN makes the declaration invalid, which falls back to the env() value '
            + 'ArkWeb reports as 0 anyway.');
        assert.deepEqual(vars.map((entry) => entry.name), EXPECTED_VARS,
            'a broken value must not change which names are written');
    }

    // One side broken, the others fine: the clamp is per side, not a whole-set fallback.
    const mixed = toCssVars({ top: Number.NaN, right: 8, bottom: -3, left: 4 });
    assert.deepEqual(mixed.map((entry) => entry.value), ['0px', '8px', '0px', '4px'],
        'one broken side must not zero the sides that were measured: ' + JSON.stringify(mixed));
});

// ---------------------------------------------------------------------------
// DoD 1 - the host side mentions those four names and writes no keyboard variable
// ---------------------------------------------------------------------------

test('T-06 DoD 1: the host side mentions exactly the four safe-area names, and no other side', () => {
    const mentioned = new Set();
    let scanned = 0;
    for (const [root, extensions] of [[hostDir, ['.ts', '.ets']], [overlayDir, ['.js', '.css']]]) {
        for (const file of sourceFiles(root, extensions)) {
            scanned++;
            for (const name of safeAreaNamesIn(readFileSync(file, 'utf8'))) {
                mentioned.add(name);
            }
        }
    }
    assert.ok(scanned >= 5, 'the scan read ' + scanned + ' file(s); it was meant to read a real tree');
    assert.deepEqual([...mentioned].sort(), [...EXPECTED_VARS].sort(),
        'the host side mentions a safe-area name the page does not read (or lost one it does): '
        + [...mentioned].sort().join(', '));
});

test('T-06 DoD 1: neither the host nor an overlay writes a keyboard variable', () => {
    const offenders = [];
    let scanned = 0;
    for (const [root, extensions, what] of [
        [hostDir, ['.ts', '.ets'], "the host's own ArkTS"],
        [overlayDir, ['.js', '.css'], 'the overlays it injects']
    ]) {
        for (const file of sourceFiles(root, extensions)) {
            scanned++;
            for (const write of keyboardWritesIn(readFileSync(file, 'utf8'))) {
                offenders.push(what + ': ' + file + ' contains ' + write);
            }
        }
    }
    assert.ok(scanned >= 5, 'the scan read ' + scanned + ' file(s); it was meant to read a real tree');
    assert.deepEqual(offenders, [],
        'the page measures its own keyboard (DoD 5). A host that also writes a height becomes a '
        + 'second, disagreeing source of truth for the same number. Offenders: ' + offenders.join(' | '));
});

test('T-06 DoD 1: Insets.ets really writes the declarations core/insets.ts produces', () => {
    const writer = readFileSync(insetsEtsPath, 'utf8');

    // Naming the four variables is not writing them: a file could mention all four and write none.
    assert.match(writer, /toCssVars\s*\(/,
        'Insets.ets must write the declarations core/insets.ts produces, not a second copy of them');
    assert.match(writer, /\.setProperty\(/,
        'Insets.ets must hand the declarations to the page, not merely declare them');
});

// ---------------------------------------------------------------------------
// The two ways this rule breaks, on a copy of the real text
// ---------------------------------------------------------------------------

test('T-06 DoD 1: the write scan catches a keyboard write added to the real file (mutation)', () => {
    const real = readFileSync(insetsEtsPath, 'utf8');
    assert.deepEqual(keyboardWritesIn(real), [],
        'precondition: the real Insets.ets must be clean before the mutation is applied');

    const mutated = real.replace(
        "'var d = document.documentElement;'",
        "'var d = document.documentElement;'\n    + 'd.style.setProperty(\"--tn-keyboard-height\", \"314px\");'"
    );
    assert.notEqual(mutated, real, 'the mutation did not apply: the anchor line changed shape');

    const found = keyboardWritesIn(mutated);
    assert.ok(found.length >= 1,
        'the keyboard-write scan did NOT catch a `setProperty("--tn-keyboard-height", ...)` added to the '
        + 'same file it just called clean. That makes the scan above decorative.');
});

test('T-06 DoD 1: the name scan catches a fifth safe-area name (mutation)', () => {
    const real = readFileSync(insetsTsPath, 'utf8');
    assert.deepEqual([...safeAreaNamesIn(real)].sort(), [...EXPECTED_VARS].sort(),
        'precondition: the real insets.ts must mention exactly the four names');

    const fifth = real.replace("'--safe-area-inset-left'", "'--safe-area-inset-left',\n    '--safe-area-inset-start'");
    assert.notEqual(fifth, real, 'the mutation did not apply: the anchor name changed shape');
    const withFifth = safeAreaNamesIn(fifth);
    assert.equal(withFifth.has('--safe-area-inset-start'), true,
        'the name scan did NOT see a fifth name added to the same file it just called clean');

    const renamed = real.replace("'--safe-area-inset-left'", "'--safe-area-inset-end'");
    assert.notEqual(renamed, real, 'the rename mutation did not apply');
    const afterRename = [...safeAreaNamesIn(renamed)].sort();
    assert.notDeepEqual(afterRename, [...EXPECTED_VARS].sort(),
        'the name scan did NOT notice one of the four names being renamed: ' + afterRename.join(', '));
});
