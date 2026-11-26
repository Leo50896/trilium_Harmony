// QA case T-06b/02 - task T-06, DoD 1's read side, and DoD 9.
//
// Traceability: T-06 DoD items 1 and 9.
//
// What it proves, over the page scripts `host/Insets.ets` builds:
//
//  1. the safe-area values are read back from the DOCUMENT ELEMENT's computed style - that is where
//     the host itself writes them, and a custom property does not inherit upwards;
//  2. `--tn-keyboard-height` is read from `BODY`'s computed style - that is where upstream writes it
//     (`root_container.ts`, `#onMobileResize`), and the same rule makes `documentElement` the one
//     node that can never see it;
//  3. at least one such keyboard read still exists. The host writes no keyboard variable, so its one
//     way of observing the keyboard is this read; deleting it to make a grep quiet would take
//     DoD 5's only measurement channel with it;
//  4. no bare `--keyboard-height` is read anywhere in the host;
//  5. DoD 9: the generated page code carries no pasted-in `setProperty("` - names and values go
//     through `JSON.stringify`, so a value can never break out of the quotes it is written between.
//
// Why items 1 and 2 are on the same case: they are the two halves of one fixed defect (commit
// `4671880`, "read the keyboard height from the body"). Reading `--tn-keyboard-height` off
// `documentElement` answers the empty string for ever, and reading the host's own variables off
// `body` answers 0 for ever - both are silent, and both are one word apart in the source. A case
// that only looked for the string `--tn-keyboard-height` would pass on the broken version.
//
// The analysis is done on the string literals of the .ets file, joined per script, because that is
// what actually reaches the page. Comments are stripped first: this file's own doc comments name
// both variables and both nodes, and counting them would be checking the prose.
//
// Point QA_SUBJECT_ROOT at a copy of the repository to watch this case fail on a broken copy.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, '..', '..');
/** The subject tree: this repository, or a copy of it handed in by QA_SUBJECT_ROOT. */
const subjectRoot = process.env.QA_SUBJECT_ROOT ? resolve(process.env.QA_SUBJECT_ROOT) : repoRoot;

const hostDir = join(subjectRoot, 'entry', 'src', 'main', 'ets');
const insetsEtsPath = join(hostDir, 'host', 'Insets.ets');
const insetsTsPath = join(hostDir, 'core', 'insets.ts');

/** The block starts every script this file builds. */
const SCRIPT_MARKER = '(function () {';

/**
 * Removes comments, leaving string and template literals alone.
 *
 * This file's doc comments name `--tn-keyboard-height`, `document.body`, `documentElement` and
 * `setProperty`, so every count below has to run on the code only. Stripping from a `//` found
 * inside a string would delete real code, which is the hole this function is written to avoid.
 */
function stripComments(text) {
    let out = '';
    let quote = '';
    let i = 0;
    while (i < text.length) {
        const ch = text.charAt(i);
        const next = i + 1 < text.length ? text.charAt(i + 1) : '';
        if (quote !== '') {
            out += ch;
            if (ch === '\\') {
                out += next;
                i += 2;
                continue;
            }
            if (ch === quote) {
                quote = '';
            }
            i++;
            continue;
        }
        if (ch === '"' || ch === "'" || ch === '`') {
            quote = ch;
            out += ch;
            i++;
            continue;
        }
        if (ch === '/' && next === '/') {
            while (i < text.length && text.charAt(i) !== '\n') {
                i++;
            }
            continue;
        }
        if (ch === '/' && next === '*') {
            i += 2;
            while (i < text.length && !(text.charAt(i) === '*' && text.charAt(i + 1) === '/')) {
                if (text.charAt(i) === '\n') {
                    out += '\n';
                }
                i++;
            }
            i += 2;
            continue;
        }
        out += ch;
        i++;
    }
    return out;
}

/** Every string literal of comment-stripped code, in order, unescaped. */
function literalsOf(code) {
    const out = [];
    let i = 0;
    while (i < code.length) {
        const ch = code.charAt(i);
        if (ch !== '"' && ch !== "'" && ch !== '`') {
            i++;
            continue;
        }
        let text = '';
        let j = i + 1;
        while (j < code.length) {
            const c = code.charAt(j);
            if (c === '\\') {
                text += code.charAt(j + 1);
                j += 2;
                continue;
            }
            if (c === ch) {
                break;
            }
            text += c;
            j++;
        }
        out.push(text);
        i = j + 1;
    }
    return out;
}

/**
 * The page scripts this file builds, one string per script.
 *
 * Each script starts with `(function () {`, so the literals split cleanly: everything after one
 * marker belongs to that script until the next marker. They have to be kept apart - two scripts both
 * declare `var cs`, and joining them would resolve the keyboard read through the other script's
 * `cs`, which is exactly the mistake this case is looking for.
 */
function scriptsOf(text) {
    const code = stripComments(text);
    const groups = [];
    let current = null;
    for (const literal of literalsOf(code)) {
        if (literal.startsWith(SCRIPT_MARKER)) {
            current = [literal];
            groups.push(current);
        } else if (current !== null) {
            current.push(literal);
        }
    }
    return groups.map((parts) => parts.join(''));
}

/** Which node a computed-style receiver really is: `documentElement`, `body`, or an expression. */
function receiverOf(expression, declarations, depth = 0) {
    if (depth > 6 || expression === undefined) {
        return 'unknown';
    }
    const text = expression.trim();
    if (text.includes('getComputedStyle')) {
        const argument = /getComputedStyle\(\s*([^)]*?)\s*\)/.exec(text);
        return argument === null ? 'expr:' + text : receiverOf(argument[1], declarations, depth + 1);
    }
    if (/^document\.documentElement$/.test(text)) {
        return 'documentElement';
    }
    if (/^document\.body$/.test(text)) {
        return 'body';
    }
    if (/^document\.(getElementById|querySelector)/.test(text)) {
        return 'element';
    }
    if (/^[\w$]+$/.test(text)) {
        if (!declarations.has(text)) {
            return 'undeclared:' + text;
        }
        return receiverOf(declarations.get(text), declarations, depth + 1);
    }
    return 'expr:' + text;
}

/** Every `getPropertyValue(...)` read of one script, with the node it is read from. */
function readsOf(script) {
    const declarations = new Map();
    for (const match of script.matchAll(/\b(?:var|let|const)\s+([\w$]+)\s*=\s*([^;]*);/g)) {
        declarations.set(match[1], match[2]);
    }
    const reads = [];
    for (const match of script.matchAll(/([\w$]+)\s*\.\s*getPropertyValue\(\s*([^)]*?)\s*\)/g)) {
        const argument = match[2].trim();
        const quoted = /^(['"])(.*)\1$/.exec(argument);
        reads.push({
            receiver: receiverOf(match[1], declarations),
            property: quoted === null ? null : quoted[2],
            dynamic: quoted === null ? argument : null,
            script
        });
    }
    return reads;
}

/** Everything this case asserts about one Insets.ets text. */
function analyze(text) {
    const code = stripComments(text);
    const scripts = scriptsOf(text);
    const reads = [];
    for (const script of scripts) {
        reads.push(...readsOf(script));
    }
    return {
        code,
        scripts,
        reads,
        /** Reads of the page's own keyboard variable, by node. */
        keyboardReads: reads.filter((read) => read.property === '--tn-keyboard-height'),
        /** Reads of one of the four host-written safe-area variables, by node. */
        safeAreaReads: reads.filter((read) => read.property !== null
            && read.property.startsWith('--safe-area-inset-')),
        /** Reads whose property name is computed at run time (the loop over the four names). */
        dynamicReads: reads.filter((read) => read.property === null && read.dynamic.startsWith('names[')),
        pastedSetProperty: [...code.matchAll(/setProperty\(\s*"/g)].length,
        jsonStringifyName: [...code.matchAll(/JSON\.stringify\(\s*entry\.name\s*\)/g)].length,
        jsonStringifyValue: [...code.matchAll(/JSON\.stringify\(\s*entry\.value\s*\)/g)].length
    };
}

/** What is wrong with where the page's keyboard height is read from. Empty means correct. */
function keyboardReadProblems(analysis) {
    const problems = [];
    if (analysis.keyboardReads.length === 0) {
        problems.push('no read of --tn-keyboard-height at all: the host writes no keyboard variable, '
            + 'so this read is DoD 5\'s only measurement channel');
    }
    for (const read of analysis.keyboardReads) {
        if (read.receiver !== 'body') {
            problems.push('--tn-keyboard-height is read from ' + read.receiver
                + ', but upstream writes it on document.body and a custom property does not inherit '
                + 'upwards - that read answers the empty string for ever');
        }
    }
    return problems;
}

/** What is wrong with where the four safe-area variables are read back from. Empty means correct. */
function safeAreaReadProblems(analysis) {
    const problems = [];
    if (analysis.safeAreaReads.length + analysis.dynamicReads.length === 0) {
        problems.push('nothing reads the four safe-area variables back: the [INSET] applied line would '
            + 'then report values nobody asked the page for');
    }
    for (const read of analysis.safeAreaReads) {
        if (read.receiver !== 'documentElement') {
            problems.push(read.property + ' is read from ' + read.receiver
                + ', but the host writes it on documentElement - reading it anywhere else answers 0 '
                + 'and the log would claim the page reserved nothing');
        }
    }
    for (const read of analysis.dynamicReads) {
        if (read.receiver !== 'documentElement') {
            problems.push('the loop that reads the four names (getPropertyValue(' + read.dynamic
                + ')) reads ' + read.receiver + ' instead of documentElement');
        }
    }
    return problems;
}

/** What is wrong with how the page code is assembled (DoD 9). Empty means correct. */
function pasteProblems(analysis) {
    const problems = [];
    if (analysis.pastedSetProperty > 0) {
        problems.push(analysis.pastedSetProperty + ' pasted `setProperty("` in the generated code: a '
            + 'value containing a quote would break out of it (DoD 9)');
    }
    if (analysis.jsonStringifyName < 1) {
        problems.push('the property name is not built with JSON.stringify');
    }
    if (analysis.jsonStringifyValue < 1) {
        problems.push('the property value is not built with JSON.stringify');
    }
    return problems;
}

function readInsetsEts() {
    assert.ok(existsSync(insetsEtsPath), 'the host insets writer is missing: ' + insetsEtsPath);
    const text = readFileSync(insetsEtsPath, 'utf8');
    assert.ok(text.length > 1000, 'the host insets writer looks truncated: ' + insetsEtsPath);
    return text;
}

// ---------------------------------------------------------------------------
// The read side - which node each variable is read from
// ---------------------------------------------------------------------------

test('T-06 DoD 1: the safe-area variables are read back from documentElement', () => {
    const analysis = analyze(readInsetsEts());

    assert.deepEqual(safeAreaReadProblems(analysis), [],
        'the four values the host writes must be read back from the node it wrote them on: '
        + safeAreaReadProblems(analysis).join(' | '));

    // The names the loop reads are the four this task writes, not a second list.
    assert.match(analysis.code, /toCssVars\(/,
        'Insets.ets must take the four names from core/insets.ts (toCssVars), so the read-back loop '
        + 'and the write cannot drift apart');
    assert.match(analysis.code, /buildScript\(/,
        'the generated script must be the thing buildScript() builds - otherwise this case is reading '
        + 'a script that never reaches the page');
    assert.ok(analysis.dynamicReads.length >= 1,
        'no loop reads the four names back: ' + JSON.stringify(analysis.reads));
});

test('T-06 DoD 1: --tn-keyboard-height is read from document.body, exactly as upstream writes it', () => {
    const analysis = analyze(readInsetsEts());

    assert.ok(analysis.keyboardReads.length >= 1,
        'this file reads --tn-keyboard-height ' + analysis.keyboardReads.length + ' time(s). The host '
        + 'writes no keyboard variable, so this read is the whole of DoD 5\'s observation: deleting it '
        + 'to make a grep quiet removes the measurement, not the risk.');
    assert.deepEqual(keyboardReadProblems(analysis), [],
        keyboardReadProblems(analysis).join(' | '));

    // The defect this pins was one word: documentElement instead of body.
    for (const read of analysis.keyboardReads) {
        assert.notEqual(read.receiver, 'documentElement',
            'a --tn-keyboard-height read off document.documentElement always answers "" - that is the '
            + 'defect commit 4671880 fixed');
    }
});

test('T-06 DoD 1: no host file reads a bare --keyboard-height, and only one file reads the page\'s', () => {
    const files = [];
    const walk = (dir) => {
        if (!existsSync(dir)) {
            return;
        }
        for (const entry of readdirSync(dir, { withFileTypes: true })) {
            const full = join(dir, entry.name);
            if (entry.isDirectory()) {
                if (entry.name !== 'node_modules' && entry.name !== 'build' && entry.name !== '.hvigor') {
                    walk(full);
                }
            } else if (/\.(ts|ets)$/.test(entry.name) && statSync(full).size < 4 * 1024 * 1024) {
                files.push(full);
            }
        }
    };
    walk(hostDir);
    assert.ok(files.length >= 5, 'the scan read ' + files.length + ' host file(s)');

    const bareReads = [];
    const keyboardReaders = [];
    for (const file of files) {
        const code = stripComments(readFileSync(file, 'utf8'));
        // `--keyboard-height` without the upstream `tn-` prefix: the name the HOST would own.
        for (const match of code.matchAll(/(?<!tn-)--keyboard-height/g)) {
            bareReads.push(file + ' @' + match.index);
        }
        if (code.includes('getPropertyValue("--tn-keyboard-height")')) {
            keyboardReaders.push(file);
        }
    }

    assert.deepEqual(bareReads, [],
        'the host mentions a bare --keyboard-height: ' + bareReads.join(', ') + '. That name is not '
        + 'the page\'s; if the host starts using it, the two heights will disagree.');
    assert.equal(keyboardReaders.length, 1,
        'exactly one host file may read the page\'s keyboard height (host/Insets.ets, for evidence). '
        + 'Found: ' + keyboardReaders.join(', ') + '. A second reader is somebody else guessing at a '
        + 'number they cannot see.');
});

// ---------------------------------------------------------------------------
// DoD 9 - the generated code carries no pasted value
// ---------------------------------------------------------------------------

test('T-06 DoD 9: Insets.ets builds page code with JSON.stringify, never with pasted values', () => {
    const analysis = analyze(readInsetsEts());

    assert.equal(analysis.pastedSetProperty, 0,
        'the generated code contains `setProperty("` ' + analysis.pastedSetProperty + ' time(s). A '
        + 'name or value pasted between quotes breaks the moment it contains one - and these values '
        + 'come from a window rect, not from a literal.');
    assert.deepEqual(pasteProblems(analysis), [],
        pasteProblems(analysis).join(' | '));
    assert.match(analysis.code, /setProperty\(/,
        'Insets.ets must actually write the declarations into the page');
});

// ---------------------------------------------------------------------------
// The three ways each rule breaks, on copies of the real text
// ---------------------------------------------------------------------------

test('T-06 DoD 1: reading the keyboard off documentElement is caught (mutation)', () => {
    const real = readInsetsEts();
    assert.deepEqual(keyboardReadProblems(analyze(real)), [],
        'precondition: the real Insets.ets must read the keyboard off body');

    const mutated = real.replace(/getComputedStyle\(body\)/g, 'getComputedStyle(document.documentElement)');
    assert.notEqual(mutated, real, 'the mutation did not apply: the anchor call changed shape');

    const problems = keyboardReadProblems(analyze(mutated));
    assert.ok(problems.length >= 1,
        'the check did NOT catch the keyboard height being read off document.documentElement - the '
        + 'exact defect this case exists for. That makes it decorative.');
});

test('T-06 DoD 1: reading the safe-area values off body is caught (mutation)', () => {
    const real = readInsetsEts();
    assert.deepEqual(safeAreaReadProblems(analyze(real)), [],
        'precondition: the real Insets.ets must read the safe-area values off documentElement');

    const mutated = real.replace("'var d = document.documentElement;'", "'var d = document.body;'");
    assert.notEqual(mutated, real, 'the mutation did not apply: the anchor line changed shape');

    const problems = safeAreaReadProblems(analyze(mutated));
    assert.ok(problems.length >= 1,
        'the check did NOT catch the four values being read off document.body instead of '
        + 'document.documentElement');
});

test('T-06 DoD 9: a pasted value in the generated code is caught (mutation)', () => {
    const real = readInsetsEts();
    assert.equal(analyze(real).pastedSetProperty, 0,
        'precondition: the real Insets.ets must paste no value');

    // The shape the fix replaced: the name pasted between double quotes instead of stringified.
    const mutated = real.replace(
        /d\.style\.setProperty\(' \+ JSON\.stringify\(entry\.name\)/,
        'd.style.setProperty("\\\' + entry.name + \\\'"'
    );
    assert.notEqual(mutated, real, 'the mutation did not apply: the anchor expression changed shape');

    const problems = pasteProblems(analyze(mutated));
    assert.ok(problems.length >= 1,
        'the DoD 9 check did NOT catch `setProperty("` coming back into the generated code');
});
