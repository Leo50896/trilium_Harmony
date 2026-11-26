// QA case C-23 - T-04 DoD item 7.
//
// Traces to: `docs/tasks/tasks.md` T-04 DoD item 7, which is **CRD 0008** written into the row: the
// seven older cases whose assertions quoted a literal that T-04 deliberately removed must now read
// the value out of `compatibility/spec/tokens.json` - 「不放宽、不减项」 - those seven files being
// `qa/T-05b/case-01-*`, `case-02-*`, `case-03-*`, `qa/T-33/mobile-tree.test.mjs`,
// `qa/T-34/tree-chrome.test.mjs`, `qa/T-53/bar-source.test.mjs` and `qa/T-53/case-01-*`
// (`docs/decisions/crd/0008-t04-old-assertions.md`).
//
// Proves the mechanical half of that item:
//
//  1. all seven files are still there, at the paths CRD 0008 names;
//  2. each one really reads the token table in **code** - a call to `readTokens(`/`findToken(` and the
//     path `tokens.json`, with comments removed first, so a comment that merely mentions the table
//     cannot stand in for reading it. That is the difference between a case that follows the value
//     and a case that was rewritten to agree with whatever the CSS now says;
//  3. none of the seven lost a test or an assertion against its `v0.1.0` copy, which is the countable
//     half of 「不放宽、不减项」.
//
// **The other half is a human reading.** Whether an assertion still demands the same thing - the same
// slot, the same property, the same tolerance - is not countable, so this case prints
// `git diff v0.1.0 --numstat` for the seven and leaves that judgement to the reviewer. The numbers
// are the evidence; the verdict is not this file's to give.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const BASELINE_REF = 'v0.1.0';

const TOKENS_RELATIVE = 'compatibility/spec/tokens.json';

/**
 * The seven files CRD 0008 names, in its order. `dir` + `pattern` instead of a fixed file name for
 * the four the CRD gives as `case-01-*`-style globs, because the CRD itself does not name those
 * files: they were `case-<nn>-<short>.test.mjs` then and are now, and a rename must not make this
 * case point at a path that no longer exists.
 */
const CRD_FILES = [
    { crd: 'qa/T-05b/case-01-*', dir: 'qa/T-05b', pattern: /^case-01-.+\.test\.mjs$/ },
    { crd: 'qa/T-05b/case-02-*', dir: 'qa/T-05b', pattern: /^case-02-.+\.test\.mjs$/ },
    { crd: 'qa/T-05b/case-03-*', dir: 'qa/T-05b', pattern: /^case-03-.+\.test\.mjs$/ },
    { crd: 'qa/T-33/mobile-tree.test.mjs', dir: 'qa/T-33', pattern: /^mobile-tree\.test\.mjs$/ },
    { crd: 'qa/T-34/tree-chrome.test.mjs', dir: 'qa/T-34', pattern: /^tree-chrome\.test\.mjs$/ },
    { crd: 'qa/T-53/bar-source.test.mjs', dir: 'qa/T-53', pattern: /^bar-source\.test\.mjs$/ },
    { crd: 'qa/T-53/case-01-*', dir: 'qa/T-53', pattern: /^case-01-.+\.test\.mjs$/ }
];

// ---------------------------------------------------------------------------
// Reading the seven
// ---------------------------------------------------------------------------

/** Block comments blanked and `//` comments dropped, so a mention in prose is not a call in code. */
function codeOnly(text) {
    return text
        .replace(/\/\*[\s\S]*?\*\//g, (comment) => comment.replace(/[^\n]/g, ' '))
        .replace(/(^|[^:\\])\/\/.*$/gm, '$1');
}

/** The exact paths of the seven, one per CRD 0008 entry, and exactly one each. */
function resolveCrdFiles() {
    const found = [];
    for (const entry of CRD_FILES) {
        const directory = join(repoRoot, entry.dir);
        assert.ok(existsSync(directory), 'the folder CRD 0008 names is missing: ' + entry.dir);
        const matches = readdirSync(directory)
            .filter((name) => entry.pattern.test(name))
            .sort();
        assert.equal(matches.length, 1,
            'CRD 0008 names `' + entry.crd + '`, which must be exactly one file in ' + entry.dir +
            '; found ' + matches.length + (matches.length > 0 ? ': ' + matches.join(', ') : ''));
        found.push({
            crd: entry.crd,
            relative: entry.dir + '/' + matches[0],
            text: readFileSync(join(directory, matches[0]), 'utf8')
        });
    }
    return found;
}

/**
 * DoD item 7, first half: this file reads the token table in code.
 *
 * `readTokens(path)` / `findToken(tokens, name)` are the only two ways into the table (`ADR 0007`
 * v3's interface), so a file that calls one of them with `tokens.json` cannot still be quoting a
 * number of its own. Comments are removed before the grep: a rewritten assertion that left its old
 * literal behind in prose, or a case whose only mention of the table is a comment, is exactly what
 * this check is for.
 */
function tokenReaderProblems(fileName, text) {
    const code = codeOnly(text);
    const problems = [];
    if (!/(?:readTokens|findToken)\s*\(/.test(code)) {
        problems.push(fileName + ' never calls `readTokens(` or `findToken(` in code, so nothing ties its ' +
            'expectations to ' + TOKENS_RELATIVE);
    }
    if (!code.includes('tokens.json')) {
        problems.push(fileName + ' never names `tokens.json` in code, so the value it compares against has ' +
            'no source');
    }
    return problems;
}

/** How many tests and assertions a file carries - the countable half of 「不减项」. */
function shapeOf(text) {
    return {
        tests: (text.match(/^\s*test\(/gm) || []).length,
        assertions: (text.match(/\bassert\./g) || []).length
    };
}

/** `git show` costs a process, so each `ref:path` is asked for once and its answer kept. */
const SHOWN = new Map();

function gitShow(relativePath) {
    if (!SHOWN.has(relativePath)) {
        SHOWN.set(relativePath, showOnce(relativePath));
    }
    return SHOWN.get(relativePath);
}

function showOnce(relativePath) {
    const result = spawnSync('git', ['show', BASELINE_REF + ':' + relativePath], {
        cwd: repoRoot,
        encoding: 'utf8',
        maxBuffer: 32 * 1024 * 1024
    });
    if (result.error) {
        return { ok: false, why: String(result.error.message || result.error) };
    }
    if (result.status !== 0) {
        return { ok: false, why: (result.stderr || '').trim() || ('git exited ' + result.status) };
    }
    return { ok: true, text: result.stdout };
}

// ---------------------------------------------------------------------------
// Cases
// ---------------------------------------------------------------------------

test('DoD 7: the seven files CRD 0008 names are all there, one per entry', () => {
    const files = resolveCrdFiles();
    assert.equal(files.length, 7, 'CRD 0008 names seven files, this table resolves ' + files.length);
    const unique = new Set(files.map((file) => file.relative));
    assert.equal(unique.size, 7, 'two CRD rows resolve to the same file: ' + Array.from(unique).join(', '));

    // The baseline check below needs a `v0.1.0` copy of each. Say plainly if one is missing rather
    // than skipping the comparison in silence.
    for (const file of files) {
        const shown = gitShow(file.relative);
        assert.equal(shown.ok, true,
            'no `' + BASELINE_REF + ':' + file.relative + '` to compare against (' +
            (shown.why || 'no reason given') + '); whether this file lost an assertion cannot be judged');
    }
    console.log('CRD 0008 files:\n  ' + files.map((file) => file.crd + ' -> ' + file.relative).join('\n  '));
});

test('DoD 7: every one of the seven reads its values out of tokens.json in code', () => {
    const problems = [];
    for (const file of resolveCrdFiles()) {
        problems.push(...tokenReaderProblems(file.relative, file.text));
        const code = codeOnly(file.text);
        const call = /(?:readTokens|findToken)\s*\(/.exec(code);
        console.log(file.relative + ': reads the table at ' + (call ? 'offset ' + call.index : 'nowhere') +
            ' (comments excluded)');
    }
    assert.deepEqual(problems, [],
        'T-04 DoD item 7 / CRD 0008: these cases must read the value from ' + TOKENS_RELATIVE +
        ' rather than quote it:\n  ' + problems.join('\n  '));
});

test('DoD 7: none of the seven lost a test or an assertion since v0.1.0 (「不放宽、不减项」)', () => {
    const rows = [];
    const shrunken = [];
    for (const file of resolveCrdFiles()) {
        const before = shapeOf(gitShow(file.relative).text);
        const now = shapeOf(file.text);
        rows.push(file.relative + ': tests ' + before.tests + ' -> ' + now.tests +
            ', assertions ' + before.assertions + ' -> ' + now.assertions);
        if (now.tests < before.tests || now.assertions < before.assertions) {
            shrunken.push(file.relative + ': tests ' + before.tests + ' -> ' + now.tests +
                ', assertions ' + before.assertions + ' -> ' + now.assertions);
        }
    }
    console.log('countable shape, ' + BASELINE_REF + ' -> now:\n  ' + rows.join('\n  '));
    assert.deepEqual(shrunken, [],
        'CRD 0008 says 不放宽、不减项; these files lost tests or assertions:\n  ' + shrunken.join('\n  '));
});

test('DoD 7, human half: git diff v0.1.0 --numstat for the seven, printed for the reviewer', () => {
    const paths = resolveCrdFiles().map((file) => file.relative);
    const result = spawnSync('git', ['diff', BASELINE_REF, '--numstat', '--'].concat(paths), {
        cwd: repoRoot,
        encoding: 'utf8',
        maxBuffer: 16 * 1024 * 1024
    });
    assert.equal(result.status, 0,
        'git diff against ' + BASELINE_REF + ' failed, so the reviewer has no diff to read: ' +
        ((result.stderr || '').trim() || 'git exited ' + result.status));
    const lines = (result.stdout || '').trim().split(/\r?\n/).filter(Boolean);
    assert.equal(lines.length, 7,
        'the git diff must cover all seven files, it printed ' + lines.length + ' line(s):\n' + lines.join('\n'));
    for (const line of lines) {
        const [added, removed, path] = line.split(/\t/);
        assert.ok(Number(added) > 0 && Number(removed) > 0,
            'a CRD 0008 file that gained no line kept its old literal: ' + line);
        assert.ok(paths.includes(path), 'git printed a file CRD 0008 does not name: ' + path);
    }
    console.log('numstat ' + BASELINE_REF + ' -> working tree (added / removed / path):\n  ' + lines.join('\n  ') +
        '\n  whether the rewritten assertions still demand the same thing is the reviewer’s reading, not this case’s verdict');
});

test('this case can go red: a file that stops reading the table, or drops an assertion', () => {
    const file = resolveCrdFiles().find((candidate) => candidate.relative === 'qa/T-33/mobile-tree.test.mjs');
    assert.ok(file, 'qa/T-33/mobile-tree.test.mjs is one of the seven');
    assert.deepEqual(tokenReaderProblems(file.relative, file.text), [],
        'the unmutated file must be green, or the mutations below prove nothing');

    // 1. The file goes back to quoting numbers: no call into the table, though the prose still talks
    //    about `tokens.json`. Comments are removed before the check, so the prose cannot save it.
    const noCall = file.text
        .replace(/readTokens\s*\(/g, 'JSON.parse(readFileSync(')
        .replace(/findToken\s*\(/g, 'JSON.parse(');
    assert.notEqual(noCall, file.text, 'mutation 1 did not change the text');
    const lostCall = tokenReaderProblems(file.relative, noCall);
    assert.ok(lostCall.length > 0,
        'the case stayed green with a file that never reads the table, so it cannot catch that defect');
    console.log('seen red on 「the case no longer calls readTokens/findToken」: ' + lostCall[0]);

    // 2. The path to the table disappears: the call is there but points at nothing.
    const noPath = file.text.replace(/tokens\.json/g, 'other.json');
    assert.notEqual(noPath, file.text, 'mutation 2 did not change the text');
    const lostPath = tokenReaderProblems(file.relative, noPath);
    assert.ok(lostPath.length > 0,
        'the case stayed green with a file that never names tokens.json, so it cannot catch that defect');
    console.log('seen red on 「the case no longer names tokens.json」: ' + lostPath[0]);

    // 3. An assertion removed: the countable half of 「不减项」 must notice.
    const before = shapeOf(file.text);
    const thinned = file.text.replace(/^\s*assert\.ok\(/gm, '    void (').replace(/assert\.deepEqual\(/g, 'void (');
    const after = shapeOf(thinned);
    assert.ok(after.assertions < before.assertions,
        'mutation 3 must reduce the assertion count, it did not');
    console.log('seen red on 「assertions removed」: ' + before.assertions + ' -> ' + after.assertions +
        ' assertion(s) in ' + file.relative);
});
