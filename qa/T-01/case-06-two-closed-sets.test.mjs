// Case C-06 of task T-01 - DoD item 3.
//
// Proves: the two closed sets of dispatchable capability names are both exactly three names and
// EQUAL TO EACH OTHER - `KIT_METHODS` in `entry/src/main/ets/core/kit-shape.ts` and `METHODS` in
// `compatibility/overlay/standalone/40-bridge-kit.js` both read `['pickImage', 'writeClipboard',
// 'share']` in their own file's order, and neither of them carries `authenticate`.
//
// Why both files in one case: this is ONE closed set written down twice. The host half refuses any
// name that is not in `KIT_METHODS` (`parseKitCall` answers `E_INVALID_REQUEST`), and the page half
// offers only the names in `METHODS`. Checking each list against the literal alone would stay quiet
// in the exact state that matters - one copy edited and the other not, so the page offers a name the
// host does not know, or the host dispatches one the page never offers. The cross-comparison below
// is therefore not a repeat of the two literal checks; it is the reason this case exists.
//
// Both files are read as TEXT and parsed here, and neither is imported: `kit-shape.ts` is ArkTS, so
// importing it would drag in a type-stripping loader this case does not need, and importing the page
// glue would measure what the module exports rather than what the file says. Comments are stripped
// before parsing, so a comment may still name `authenticate` (DoD 3 as corrected by CRD 0003 allows
// that), while an actual list entry may not.
//
// Red evidence for this case: the same predicates were run against the pre-change content of both
// files (`git cat-file -p 2ed2ef9:...`), in a throwaway `mktemp -d`-style copy outside the
// repository. Both lists came back four names long with `authenticate` last, so both the "three
// names" and the "no authenticate" assertions reported red; a mixed state (old host list, current
// page list) reported red on the cross-comparison alone. With the current content both copies of the
// set parse to the same three names and the case is green. See the report for the pasted output.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, '..', '..');
const kitShapePath = join(repoRoot, 'entry', 'src', 'main', 'ets', 'core', 'kit-shape.ts');
const bridgeKitPath = join(repoRoot, 'compatibility', 'overlay', 'standalone', '40-bridge-kit.js');

/** The three capabilities that survive T-01, in the order both files keep them. */
const SURVIVING_METHODS = ['pickImage', 'writeClipboard', 'share'];

/** The capability this task withdrew. It must be absent from both lists, not merely unused. */
const WITHDRAWN_METHOD = 'authenticate';

/**
 * The source with every comment blanked out, newlines kept so line numbers still line up.
 *
 * Comments have to go before anything is parsed: DoD 3 as corrected by CRD 0003 says a comment may
 * record that a capability was withdrawn (this repository does exactly that), but a list entry or a
 * declaration may not. Blanking instead of deleting keeps the text the same length, so a parse error
 * can still point at the right line.
 */
function stripComments(source) {
    let out = '';
    let index = 0;
    let quote = null;

    while (index < source.length) {
        const char = source[index];
        const next = source[index + 1];

        if (quote !== null) {
            out += char;
            if (char === '\\') {
                out += next === undefined ? '' : next;
                index += 2;
                continue;
            }
            if (char === quote) {
                quote = null;
            }
            index += 1;
            continue;
        }

        if (char === '\'' || char === '"' || char === '`') {
            quote = char;
            out += char;
            index += 1;
            continue;
        }

        if (char === '/' && next === '/') {
            while (index < source.length && source[index] !== '\n') {
                out += ' ';
                index += 1;
            }
            continue;
        }

        if (char === '/' && next === '*') {
            out += '  ';
            index += 2;
            while (index < source.length && !(source[index] === '*' && source[index + 1] === '/')) {
                out += source[index] === '\n' ? '\n' : ' ';
                index += 1;
            }
            if (index < source.length) {
                out += '  ';
                index += 2;
            }
            continue;
        }

        out += char;
        index += 1;
    }

    return out;
}

/**
 * The text between the `[` and the `]` of one `const <name> = [ ... ]` declaration, or a thrown
 * error naming what was looked for. A missing declaration must fail loudly: a parser that returns an
 * empty list when it cannot find the array would make every assertion below vacuous.
 */
function arrayBodyOf(source, declaration, where) {
    const pattern = new RegExp(declaration + '[^=]*=\\s*\\[([\\s\\S]*?)\\]');
    const match = source.match(pattern);
    if (match === null) {
        throw new Error('could not find the ' + declaration + ' array in ' + where
            + ' - the declaration was renamed, moved or reshaped, so this case cannot read the set');
    }
    return match[1];
}

/** Splits an array body on the commas that are not inside a string literal. */
function splitEntries(body) {
    const entries = [];
    let current = '';
    let quote = null;

    for (let index = 0; index < body.length; index += 1) {
        const char = body[index];

        if (quote !== null) {
            current += char;
            if (char === '\\') {
                current += body[index + 1] === undefined ? '' : body[index + 1];
                index += 1;
                continue;
            }
            if (char === quote) {
                quote = null;
            }
            continue;
        }

        if (char === '\'' || char === '"') {
            quote = char;
            current += char;
            continue;
        }

        if (char === ',') {
            entries.push(current);
            current = '';
            continue;
        }

        current += char;
    }

    entries.push(current);

    return entries.map((entry) => entry.trim()).filter((entry) => entry.length > 0);
}

/** Every `export const <NAME>: string = '<value>';` in a file, as a name -> value map. */
function stringConstantsOf(source) {
    const constants = new Map();
    const pattern = /export\s+const\s+([A-Za-z_$][\w$]*)\s*:\s*string\s*=\s*(['"])((?:[^'"\\]|\\.)*)\2\s*;/g;
    let match = pattern.exec(source);

    while (match !== null) {
        constants.set(match[1], match[3]);
        match = pattern.exec(source);
    }

    return constants;
}

/** One list entry: a string literal, or an identifier resolved through the file's own constants. */
function resolveEntry(entry, constants, where) {
    const literal = entry.match(/^(['"])((?:[^'"\\]|\\.)*)\1$/);
    if (literal !== null) {
        return literal[2];
    }

    if (/^[A-Za-z_$][\w$]*$/.test(entry)) {
        if (!constants.has(entry)) {
            throw new Error('the entry ' + entry + ' in ' + where + ' is an identifier with no '
                + '`export const ' + entry + ': string = ...` in the same file, so the name it '
                + 'stands for cannot be read');
        }
        return constants.get(entry);
    }

    throw new Error('the entry ' + JSON.stringify(entry) + ' in ' + where + ' is neither a string '
        + 'literal nor a plain identifier, so this case cannot tell which method name it stands for');
}

/** The host half: `KIT_METHODS`, whose entries are the per-capability constants declared above it. */
function parseKitMethods(source) {
    const clean = stripComments(source);
    const body = arrayBodyOf(clean, 'KIT_METHODS', 'kit-shape.ts');
    const constants = stringConstantsOf(clean);

    return splitEntries(body).map((entry) => resolveEntry(entry, constants, 'KIT_METHODS'));
}

/** The page half: `METHODS`, three string literals. */
function parseBridgeMethods(source) {
    const clean = stripComments(source);
    const body = arrayBodyOf(clean, 'const\\s+METHODS', '40-bridge-kit.js');
    const constants = stringConstantsOf(clean);

    return splitEntries(body).map((entry) => resolveEntry(entry, constants, 'METHODS'));
}

function readKitMethods() {
    return parseKitMethods(readFileSync(kitShapePath, 'utf8'));
}

function readBridgeMethods() {
    return parseBridgeMethods(readFileSync(bridgeKitPath, 'utf8'));
}

// ---------------------------------------------------------------------------------------------
// DoD 3 - both closed sets, each parsed out of its own file
// ---------------------------------------------------------------------------------------------

test('C-06 DoD 3: KIT_METHODS parses to exactly the three surviving names, in its file order', () => {
    const kitMethods = readKitMethods();
    console.log('C-06: kit-shape.ts KIT_METHODS ->', JSON.stringify(kitMethods));

    assert.equal(kitMethods.length, 3,
        'KIT_METHODS must hold three names, not ' + kitMethods.length + '; a fourth name here is a '
        + 'capability `parseKitCall` still dispatches to an implementation');

    assert.deepEqual(kitMethods, SURVIVING_METHODS,
        'KIT_METHODS must be pickImage, writeClipboard, share in that order - the order the file '
        + 'keeps, which is the order the channel has always named them');
});

test('C-06 DoD 3: METHODS parses to exactly the three surviving names, in its file order', () => {
    const bridgeMethods = readBridgeMethods();
    console.log('C-06: 40-bridge-kit.js METHODS ->', JSON.stringify(bridgeMethods));

    assert.equal(bridgeMethods.length, 3,
        'METHODS must hold three names, not ' + bridgeMethods.length + '; a fourth name here is a '
        + 'capability the page glue still offers to every note script');

    assert.deepEqual(bridgeMethods, SURVIVING_METHODS,
        'METHODS must be pickImage, writeClipboard, share in that order, matching the host half');
});

test('C-06 DoD 3: the withdrawn capability is in neither list', () => {
    const kitMethods = readKitMethods();
    const bridgeMethods = readBridgeMethods();

    assert.equal(kitMethods.includes(WITHDRAWN_METHOD), false,
        'KIT_METHODS must not carry ' + WITHDRAWN_METHOD + ': a name in this list reaches an '
        + 'implementation, and the biometric lock has none left to reach');
    assert.equal(bridgeMethods.includes(WITHDRAWN_METHOD), false,
        'METHODS must not carry ' + WITHDRAWN_METHOD + ': a method the page offers but the host '
        + 'refuses is a capability that looks present and is not');
});

test('C-06 DoD 3: the two lists are equal to each other, name for name, in order', () => {
    const kitMethods = readKitMethods();
    const bridgeMethods = readBridgeMethods();
    console.log('C-06: host ->', JSON.stringify(kitMethods),
        '| page ->', JSON.stringify(bridgeMethods));

    // The comparison that the two literal checks above cannot make. One copy edited alone leaves
    // both literal checks green in the "wrong side" case for whichever literal still matches, and
    // this is the assertion that turns it red either way.
    assert.deepEqual(bridgeMethods, kitMethods,
        'the page half and the host half are one closed set written twice: a name in one and not '
        + 'the other is a call refused on the side that does not know it, and the two lists must '
        + 'agree name for name and in the same order');

    assert.equal(new Set(kitMethods).size, kitMethods.length,
        'no name may appear twice: a duplicate would hide a missing one behind the length');
    assert.equal(new Set(bridgeMethods).size, bridgeMethods.length,
        'no name may appear twice on the page side either');
});
