// QA case C-11 - task T-01, DoD item 6, SECOND half. Wording in `docs/tasks/tasks.md` (v4),
// T-01's DoD section: "`KitRouter.run` 仍分派三个能力，认不出的名字仍走末尾那句 `E_UNAVAILABLE`
// 兜底".
// Proves: `entry/src/main/ets/host/KitRouter.ets` still dispatches exactly three capabilities -
// `writeClipboard`, `pickImage`, `share` - each guard paired with its own implementation, it carries
// no `KIT_METHOD_AUTHENTICATE` import and no `authenticate` branch, and a method name nothing
// dispatches still ends in the trailing `E_UNAVAILABLE` answer whose text is
// `no implementation for "<name>"`.
//
// WHERE THE FALLBACK IS, BEFORE AND AFTER (numbers in this comment only - the assertions below are
// on the code's SHAPE, because line numbers move with every comment anybody adds):
//   - before the deletion (commit `2ed2ef9`, T-01's `Inputs`) the fallback block was at `:188-190`:
//     two comment lines, then the `return JSON.stringify(toKitError(E_UNAVAILABLE, ...))` on `:190`;
//   - today it is at `:185-187` - the same three lines, three lines higher, because the
//     `if (call.method === KIT_METHOD_AUTHENTICATE) { return await authenticate(call); }` branch that
//     sat at `:185-187` is gone. Four branches became three; the fallback simply moved up by one
//     branch. That is the whole point of this case: the branch left, the fallback stayed, and it is
//     still the LAST answer in `run`'s `try`.
//
// Why this is read as TEXT and not imported: `KitRouter.ets` is an ArkTS module that imports
// `@kit.ArkWeb`, `@kit.AbilityKit` and `@kit.BasicServicesKit` - libraries that do not exist in
// Node. Importing it would go red for "cannot resolve `@kit.ArkWeb`" and would never reach the two
// claims this case makes. So the file is read, its comments and its string literals are blanked out
// (length preserved, so every index still lines up), and the structure is judged on what is left.
// Blanking is not tidiness here: the file's own header comment records that `authenticate` left with
// task T-01, and DoD 3 as corrected by CRD 0003 (CRD 0003's G item) explicitly ALLOWS such a comment.
// A plain `text.includes('authenticate')` would therefore be red on a correct file.
//
// "Still there" case: this one is green before the deletion and after it, because what it guards is
// deleting too much. Its non-vacuity proof is (a) the in-memory mutilation in the last test below, and
// (b) the run against a throwaway copy with the fallback block removed, whose RED output is in the QA
// report. Both exist so that a green line here means something.
//
// Scope note: this case proves the dispatch SHAPE, never that the three capabilities work. Their
// behaviour is `qa/T-12/`, `qa/T-13/` and the device walk-through of DoD 12.
//
// Read-only: reads one file (under `QA_REPO_ROOT` when that is set, otherwise the tree this file sits
// in), writes nothing, no device, no build, no network.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
/** The repository root this file sits in: `qa/T-01/` -> two levels up. */
const repoRoot = resolve(here, '..', '..');

/**
 * `QA_REPO_ROOT` exists for exactly one purpose: pointing this case at a throwaway copy so the
 * "this check can fail" proof can run without writing in the repository. Unset - which is how it
 * runs in the suite - it is always the real tree resolved from this file's own location.
 */
const root = process.env.QA_REPO_ROOT ? resolve(process.env.QA_REPO_ROOT) : repoRoot;

const ROUTER = join(root, 'entry', 'src', 'main', 'ets', 'host', 'KitRouter.ets');

/**
 * The three capabilities that survive T-01, as the guard/handler pair the dispatch writes down.
 *
 * Both halves are asserted as a pair on purpose. Three branches alone would be satisfied by a router
 * whose branch bodies were swapped or renamed, and three handler calls alone by three calls with no
 * guard in front of them. The pair is what "dispatches this capability" means.
 */
const DISPATCH = [
    ['KIT_METHOD_WRITE_CLIPBOARD', 'writeClipboard'],
    ['KIT_METHOD_PICK_IMAGE', 'pickImage'],
    ['KIT_METHOD_SHARE', 'share']
];

/** The capability T-01 withdrew. It may survive in a comment; it may not survive in code. */
const WITHDRAWN = 'authenticate';

/** A parse that read fewer characters than this did not read the router. */
const MINIMUM_PLAUSIBLE_SIZE = 5000;

// ---------------------------------------------------------------------------------------------
// Text views. Every function below preserves length, so an index in one view is the same index in
// the source, and a line number printed from a mutilated copy still points at the real line.
// ---------------------------------------------------------------------------------------------

/** Comments blanked out, string literals kept. A match here is a match in CODE. */
function blankComments(source) {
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

/** The contents of string literals blanked out too (quotes kept), for brace matching that cannot be
 *  fooled by a `{`, `}` or `(` inside a message. Run this on the output of `blankComments`. */
function blankStringContents(source) {
    let out = '';
    let index = 0;
    let quote = null;

    while (index < source.length) {
        const char = source[index];

        if (quote !== null) {
            if (char === '\\') {
                out += index + 1 < source.length ? '  ' : ' ';
                index += 2;
                continue;
            }
            if (char === quote) {
                quote = null;
                out += char;
                index += 1;
                continue;
            }
            out += char === '\n' ? '\n' : ' ';
            index += 1;
            continue;
        }

        if (char === '\'' || char === '"' || char === '`') {
            quote = char;
            out += char;
            index += 1;
            continue;
        }

        out += char;
        index += 1;
    }

    return out;
}

function viewsOf(source) {
    const noComments = blankComments(source);
    return { noComments, structure: blankStringContents(noComments) };
}

function lineOf(source, index) {
    return source.slice(0, index).split(/\r?\n/).length;
}

/** The `{ ... }` of the first block whose signature matches, found by counting braces. */
function blockAfter(source, signature) {
    const { structure } = viewsOf(source);
    const found = signature.exec(structure);
    if (found === null) {
        return null;
    }

    const open = structure.indexOf('{', found.index);
    if (open === -1) {
        return null;
    }

    let depth = 0;
    for (let index = open; index < structure.length; index += 1) {
        if (structure[index] === '{') {
            depth += 1;
        } else if (structure[index] === '}') {
            depth -= 1;
            if (depth === 0) {
                return { start: found.index, open, end: index + 1, structure };
            }
        }
    }

    return null;
}

/** `KitRouter.run`'s body, or `null` if the method was renamed, deleted or no longer a method. */
function runBlockOf(source) {
    return blockAfter(source, /private\s+static\s+async\s+run\s*\(\s*call\s*:\s*KitCall\s*\)\s*:\s*Promise<string>/);
}

/**
 * The dispatch branches of `run`, as `[guardConstant, handlerFunction]` pairs, in file order.
 * `null` when `run` cannot be found at all, so a missing method is reported as missing rather than
 * as "zero branches, which happens to equal nothing".
 */
function dispatchPairsOf(source) {
    const block = runBlockOf(source);
    if (block === null) {
        return null;
    }

    const body = block.structure.slice(block.start, block.end);
    const pattern = /if\s*\(\s*call\.method\s*===\s*([A-Za-z_$][\w$]*)\s*\)\s*\{\s*return\s+await\s+([A-Za-z_$][\w$]*)\s*\(\s*call\s*\)\s*;/g;
    const pairs = [];
    let match = pattern.exec(body);
    while (match !== null) {
        pairs.push([match[1], match[2]]);
        match = pattern.exec(body);
    }

    return pairs;
}

/**
 * The trailing fallback of `run`, or `null` when it is not the trailing answer.
 *
 * Four things have to hold at once, and each of them is a way this could break while a plain
 * `text.includes('no implementation for')` stayed green:
 *   1. a `return` answering `E_UNAVAILABLE` exists inside `run`;
 *   2. it is the LAST `return` before `catch` - the fallback, not a branch that drifted;
 *   3. its message is `no implementation for "<call.method>"`, built from the method name;
 *   4. `E_UNAVAILABLE` is answered in exactly one place in the whole file.
 */
function fallbackOf(source) {
    const block = runBlockOf(source);
    if (block === null) {
        return null;
    }

    const body = block.structure.slice(block.start, block.end);
    const fallback = /return\s+JSON\.stringify\(\s*toKitError\(\s*E_UNAVAILABLE\s*,/.exec(body);
    if (fallback === null) {
        return null;
    }

    const catchAt = body.search(/\bcatch\s*\(/);
    const beforeCatch = body.slice(0, catchAt === -1 ? body.length : catchAt);
    const returns = [...beforeCatch.matchAll(/\breturn\b/g)].map((entry) => entry.index);
    if (returns.length === 0 || returns[returns.length - 1] !== fallback.index) {
        return null;
    }

    const at = block.start + fallback.index;
    const message = source.slice(at, at + 400).replace(/\s+/g, ' ');
    if (!message.includes('no implementation for "')
        || !message.includes('call.method')
        || !message.includes('toKitError(E_UNAVAILABLE')) {
        return null;
    }

    const { structure } = viewsOf(source);
    const answered = structure.match(/E_UNAVAILABLE/g) ?? [];
    if (answered.length !== 2) {
        // Once in the import list, once in the answer. A third one is a second refusal path, and
        // "the trailing fallback" would then name only one of them.
        return null;
    }

    return { at, line: lineOf(source, at), message: message.slice(0, 160) };
}

function readRouter() {
    assert.ok(existsSync(ROUTER),
        'the router under test is not on disk: ' + ROUTER + ' (root: ' + root + ')');
    const source = readFileSync(ROUTER, 'utf8');
    assert.ok(source.length >= MINIMUM_PLAUSIBLE_SIZE,
        'KitRouter.ets read back as ' + source.length + ' characters, under the ' + MINIMUM_PLAUSIBLE_SIZE
        + ' a router file has - this is not the file, so nothing below would prove anything');
    return source;
}

// ---------------------------------------------------------------------------------------------
// DoD 6, second half
// ---------------------------------------------------------------------------------------------

test('C-11 DoD 6: KitRouter.run dispatches exactly the three surviving capabilities, guard and handler paired', () => {
    const source = readRouter();
    const pairs = dispatchPairsOf(source);

    assert.notEqual(pairs, null,
        '`private static async run(call: KitCall): Promise<string>` was not found in ' + ROUTER
        + ' - the dispatch cannot be judged at all, which is not the same as "it dispatches three"');

    console.log('# C-11 dispatch: ' + JSON.stringify(pairs));

    assert.equal(pairs.length, 3,
        '`run` must dispatch exactly three capabilities after the biometric lock was removed (T-01'
        + ' DoD item 6), found ' + pairs.length + ': ' + JSON.stringify(pairs)
        + ' - a fourth branch is a capability the host still reaches');

    assert.deepEqual(pairs, DISPATCH,
        'the three dispatch branches must be writeClipboard, pickImage and share, in that order,'
        + ' each guard in front of its own implementation; found ' + JSON.stringify(pairs));
});

test('C-11 DoD 6: the router carries no authenticate import and no authenticate branch in code', () => {
    const source = readRouter();
    const { noComments } = viewsOf(source);
    const { structure } = viewsOf(source);

    // CODE, first: the constant must not be imported, compared, or answered anywhere.
    const constantInCode = [...noComments.matchAll(/KIT_METHOD_AUTHENTICATE/g)];
    assert.equal(constantInCode.length, 0,
        '`KIT_METHOD_AUTHENTICATE` still appears in the router\'s CODE at line(s) '
        + constantInCode.map((entry) => lineOf(source, entry.index)).join(', ')
        + ' - the import and the dispatch branch were both supposed to leave with the lock (T-01'
        + ' DoD items 6 and 5); only a comment recording the withdrawal may name it');

    const nameInCode = [...noComments.matchAll(/(?<![A-Za-z0-9_$])authenticate(?![A-Za-z0-9_$])/g)];
    assert.equal(nameInCode.length, 0,
        'the identifier `authenticate` still appears in the router\'s CODE at line(s) '
        + nameInCode.map((entry) => lineOf(source, entry.index)).join(', ')
        + ' - `host/kit/UserAuth.ets` is deleted, so any surviving call into it is a call into'
        + ' nothing');

    // COMMENTS, second: allowed, but only as a dated/task-tagged record of the withdrawal. This is
    // DoD 3 as corrected by CRD 0003 (its G item): a sentence saying "this capability was withdrawn
    // (task T-01)" is this repository's own habit, and evaluating it as a leftover is wrong.
    const rawLines = source.split(/\r?\n/);
    // An occurrence is a COMMENT only when both views blanked it: comments are blanked in
    // `noComments`, and string contents additionally in `structure`, so a blank in both is a
    // comment and nothing else.
    const occurrences = [...source.matchAll(/(?<![A-Za-z0-9_$])authenticate(?![A-Za-z0-9_$])/g)]
        .filter((entry) => noComments[entry.index] === ' ' && structure[entry.index] === ' ')
        .map((entry) => ({ index: entry.index, line: lineOf(source, entry.index) }));

    for (const occurrence of occurrences) {
        const block = commentBlockAround(rawLines, occurrence.line);
        assert.ok(block.text.includes('T-01'),
            'the comment at line ' + occurrence.line + ' names `authenticate` but does not record'
            + ' which task withdrew it - DoD 3 (CRD 0003, G item) allows that mention only as a'
            + ' record carrying a task id, and this block has none:\n' + block.text);
    }

    console.log('# C-11 code occurrences of `' + WITHDRAWN + '`: 0; comment occurrences: '
        + (occurrences.length === 0
            ? 'none'
            : occurrences.map((entry) => 'line ' + entry.line).join(', ') + ' (each in a T-01 block)'));
});

/** The contiguous run of comment lines that contains `line`, with its text joined. */
function commentBlockAround(rawLines, line) {
    const isCommentLine = (text) => {
        const trimmed = text.trimStart();
        return trimmed.startsWith('//') || trimmed.startsWith('/*') || trimmed.startsWith('*');
    };

    let first = line - 1;
    let last = line - 1;
    if (!isCommentLine(rawLines[first] ?? '')) {
        return { text: rawLines[first] ?? '' };
    }
    while (first > 0 && isCommentLine(rawLines[first - 1])) {
        first -= 1;
    }
    while (last < rawLines.length - 1 && isCommentLine(rawLines[last + 1])) {
        last += 1;
    }
    return { text: rawLines.slice(first, last + 1).join('\n') };
}

test('C-11 DoD 6: an unknown method name is still answered by the trailing E_UNAVAILABLE fallback', () => {
    const source = readRouter();
    const block = runBlockOf(source);
    assert.notEqual(block, null, '`run` was not found in ' + ROUTER + ', so its fallback cannot be judged');

    const fallback = fallbackOf(source);
    assert.notEqual(fallback, null,
        '`run` no longer ends in the `E_UNAVAILABLE` / "no implementation for ..." answer: the'
        + ' trailing fallback was removed, moved, or stopped being the last answer in the try block.'
        + ' It was at `:188-190` before the deletion and at `:185-187` after it (see the header of'
        + ' this file) - both are shapes, and the shape is gone');

    // The fallback has to sit AFTER the three branches, so the three capabilities cannot be what it
    // answers for. This is the sentence that makes "trailing" mean trailing.
    const pairs = dispatchPairsOf(source);
    const lastBranch = [...block.structure.slice(block.start, block.end)
        .matchAll(/if\s*\(\s*call\.method\s*===/g)].pop();
    assert.ok(lastBranch !== undefined, 'the dispatch branches were not found in `run`');
    assert.ok(fallback.at > block.start + lastBranch.index,
        'the `E_UNAVAILABLE` answer at line ' + fallback.line + ' comes BEFORE the last dispatch'
        + ' branch - it is a branch answer, not the trailing fallback');

    // And `run` must still be what `answer` runs, or the fallback is dead code that no page can
    // reach. Cheap, shape-based, and it closes the "it is there but nothing calls it" reading.
    const { structure } = viewsOf(source);
    assert.match(structure, /await\s+KitRouter\.run\s*\(\s*call\s*\)/,
        'nothing in this file `await`s `KitRouter.run(call)` any more, so the three branches and'
        + ' the fallback are unreachable from the bridge entry point `call`');

    console.log('# C-11 fallback: the answer is on KitRouter.ets:' + fallback.line
        + ', the block is `:185-187` today and was `:188-190` before the deletion -> ' + fallback.message);
    console.log('# C-11 dispatch branches above it: ' + pairs.length);
});

test('C-11 DoD 6: this case can go red - both claims fail on a mutilated copy, in memory', () => {
    const source = readRouter();

    // The file must be healthy before it is mutilated, or this test reports the wrong cause.
    assert.equal(dispatchPairsOf(source).length, 3, 'the healthy file dispatches three');
    assert.notEqual(fallbackOf(source), null, 'the healthy file ends in the fallback');

    // Mutilation 1 - the one the report's throwaway-copy run repeats on disk: delete the fallback
    // `return`. A case that still called this green would be proving nothing.
    const lines = source.split(/\r?\n/);
    const fallbackLine = fallbackOf(source).line;
    const withoutFallback = lines
        .map((text, index) => (index === fallbackLine - 1 ? '// fallback deleted for this check' : text))
        .join('\n');
    assert.equal(withoutFallback.length > 0, true, 'the mutilation produced text');
    assert.equal(fallbackOf(withoutFallback), null,
        'deleting the `E_UNAVAILABLE` answer on line ' + fallbackLine + ' still satisfied the'
        + ' fallback check - this case could never go red for the thing it claims to guard');

    // Mutilation 2 - a fourth branch comes back, which is what "the lock was not really removed"
    // looks like in this file: the dispatch check must report four, not three.
    const fourth = withoutFallback.replace(
        /(if\s*\(\s*call\.method\s*===\s*KIT_METHOD_SHARE\s*\)\s*\{\s*return\s+await\s+share\s*\(\s*call\s*\)\s*;\s*\})/,
        '$1\n            if (call.method === KIT_METHOD_AUTHENTICATE) {\n'
        + '                return await authenticate(call);\n            }');
    assert.notEqual(fourth, withoutFallback, 'the fourth-branch mutilation matched the third branch');
    assert.equal(dispatchPairsOf(fourth).length, 4,
        'a fourth dispatch branch did not change the branch count - the dispatch check is vacuous');
    assert.deepEqual(dispatchPairsOf(fourth).slice(0, 3), DISPATCH,
        'the mutilated copy must still show the three real capabilities first');
});
