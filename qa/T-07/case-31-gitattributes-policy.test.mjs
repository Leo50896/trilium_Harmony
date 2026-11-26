// Task: T-07 - the line-ending policy lands in the repository (`.gitattributes` + `.gitignore`).
// Traceability:
//   T-07 DoD 1 - "`.gitattributes` exists and pins `eol=lf` for `*.sha256` explicitly".
//   T-07 DoD 3 - "`git check-ignore -v compatibility/overlay/standalone/05-tokens.css` has output".
//   CRD 0009 - `entry/.test/` is the device-test build's own output and is ignored by the same file.
// It proves: the policy file states the three rules T-07 names, character for character, and git
//   itself acts on the two ignore rules the generated paths depend on - the rule is not a comment
//   somebody meant to write.
//
// Why the three lines and not "the attribute resolves to eol=lf". Those are two different facts, and
//   `qa/T-07/line-endings.test.mjs` (the engineer's unit test) already owns the second one: it parses
//   `.gitattributes` into a `pattern -> {attributes}` map and asks `git check-attr`. A map cannot see
//   attribute order, repeated rules, or a line that says the right thing in the wrong order, so this
//   case asks the question a reviewer of that file asks instead: is the line there, verbatim, once?
//   "Verbatim" is the DoD's word (`三条逐字`), and it is what makes the file readable to the next
//   person who greps it.
//
// Why the ignore half is here too. DoD 3 is one command, and a command only proves something if it
//   can also fail: test 3 runs the same detector over a throwaway `.gitattributes` that is missing a
//   rule, and the same `git check-ignore` shape against a path that is NOT ignored, and requires both
//   to answer "wrong". Without that, "exit 0 and some output" is also what a broken `git` says.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, '..', '..');

const GITATTRIBUTES = '.gitattributes';
const GITIGNORE = '.gitignore';

/**
 * The three lines T-07 asks for, in the order T-07 writes them.
 *
 * `text` must be set, never `-text`: `-text` tells git the file is binary, and then
 * `compatibility/dist-manifest.sha256` would stop appearing in a diff at all (ADR 0006 v2.2).
 */
const REQUIRED_LINES = [
    '* text=auto eol=lf',
    '*.sha256 text eol=lf',
    '*.ps1 text eol=lf'
];

/**
 * The two generated paths that must be invisible to `git add`, and the rule each one needs.
 *
 * `compatibility/overlay/standalone/05-tokens.css` is T-03's build output (DoD 3, named there).
 * `entry/.test/` is T-09's device-test build output: the rule is probed with a path *inside* it, the
 * way `T-03` and `T-09` actually create it, because `git check-ignore` answers about a path.
 */
const IGNORED_PROBES = [
    {
        probe: 'compatibility/overlay/standalone/05-tokens.css',
        pattern: 'compatibility/overlay/standalone/05-tokens.css',
        dod: 'T-07 DoD 3'
    },
    {
        probe: 'entry/.test/default/cache',
        pattern: 'entry/.test/',
        dod: 'CRD 0009 (the device-test build directory)'
    }
];

/** A path git tracks and does not ignore: the canary for "check-ignore can also say no". */
const NOT_IGNORED_CANARY = GITATTRIBUTES;

function git(args, cwd) {
    const child = spawnSync('git', args, { cwd: cwd ?? repoRoot, encoding: 'utf8' });
    assert.equal(child.error, undefined,
        'git could not be started (' + String(child.error) + '); this case needs it on PATH');
    return {
        status: child.status,
        stdout: (child.stdout ?? '').trim(),
        stderr: (child.stderr ?? '').trim()
    };
}

/**
 * The rules a `.gitattributes` text is missing, as a plain function of the text so the same detector
 * can be run over a throwaway copy (test 3) and over the real file (test 1).
 *
 * A line counts only if it is the whole line: same pattern, same attribute order, same spacing. A
 * trailing `\r` is stripped by the split, so the policy file being CRLF itself cannot hide a rule.
 */
function missingRules(text) {
    const lines = text.split(/\r?\n/).map((line) => line.trimEnd());
    return REQUIRED_LINES.filter((required) => !lines.includes(required));
}

/** `.gitignore` as an array, 1-based when indexed with `lineNumber - 1`. */
function gitignoreLines(text) {
    return text.split(/\r?\n/);
}

test('DoD 1: .gitattributes exists and states the three rules verbatim', () => {
    const path = join(repoRoot, GITATTRIBUTES);
    assert.equal(existsSync(path), true,
        GITATTRIBUTES + ' does not exist. Without it a fresh clone on a machine whose core.autocrlf is '
        + '`true` checks the overlay out as CRLF, and `compatibility/dist-manifest.sha256` changes for '
        + 'a reason that is not in the source (ADR 0006 option A)');

    const text = readFileSync(path, 'utf8');
    assert.deepEqual(missingRules(text), [],
        GITATTRIBUTES + ' does not contain, verbatim, the line(s) ' + JSON.stringify(missingRules(text))
        + '. T-07 asks for exactly these three lines:\n  ' + REQUIRED_LINES.join('\n  ')
        + '\nFound:\n  ' + text.split(/\r?\n/).filter((line) => line.trim() !== '').join('\n  '));

    // The same rule appearing twice with different attributes is the state that reads as a policy and
    // behaves as whichever line git happens to apply: ask for one hit per required line.
    const lines = text.split(/\r?\n/).map((line) => line.trimEnd());
    for (const required of REQUIRED_LINES) {
        assert.equal(lines.filter((line) => line === required).length, 1,
            'the line ' + JSON.stringify(required) + ' must appear exactly once in ' + GITATTRIBUTES
            + '. Two rules for one pattern is a policy nobody can read off the file');
    }

    // `-text` on any of the three patterns would make git treat the file as binary (ADR 0006 v2.2).
    for (const line of lines) {
        const [pattern, ...attributes] = line.trim().split(/\s+/);
        if (!REQUIRED_LINES.some((required) => required.startsWith(pattern + ' '))) continue;
        assert.equal(attributes.includes('-text'), false,
            'the rule for ' + JSON.stringify(pattern) + ' says -text, which tells git the file is '
            + 'binary: compatibility/dist-manifest.sha256 would then stop appearing in diffs at all');
    }
});

test('DoD 3 / CRD 0009: git check-ignore answers for both generated paths, and names its own rule', () => {
    const ignoreText = readFileSync(join(repoRoot, GITIGNORE), 'utf8');
    const ignoreLines = gitignoreLines(ignoreText);

    for (const ignored of IGNORED_PROBES) {
        const result = git(['check-ignore', '-v', ignored.probe]);
        assert.equal(result.status, 0,
            '`git check-ignore -v ' + ignored.probe + '` printed nothing (exit ' + result.status + '), so '
            + ignored.dod + ' does not hold: the path is neither tracked nor ignored, which puts it one '
            + '`git add -A` away from being committed. stdout: ' + JSON.stringify(result.stdout)
            + ' stderr: ' + JSON.stringify(result.stderr));

        // `.gitignore:<line>:<pattern>\t<pathname>`
        const match = /^\.gitignore:(\d+):(.+?)\t(.+)$/.exec(result.stdout);
        assert.ok(match,
            'check-ignore must name the .gitignore line that does it, so a reader can find the rule: '
            + JSON.stringify(result.stdout));

        const lineNumber = Number(match[1]);
        const pattern = match[2];
        const pathname = match[3];

        assert.equal(pathname, ignored.probe, 'check-ignore answered about a different path: ' + pathname);
        assert.ok(pattern.includes(ignored.pattern),
            'the rule that ignores ' + ignored.probe + ' is ' + JSON.stringify(pattern)
            + ', which does not cover ' + JSON.stringify(ignored.pattern));
        assert.equal((ignoreLines[lineNumber - 1] ?? '').trim(), pattern,
            GITIGNORE + ' line ' + lineNumber + ' is ' + JSON.stringify(ignoreLines[lineNumber - 1])
            + ', but check-ignore says the rule lives there and reads ' + JSON.stringify(pattern)
            + '. The rule must be in the committed file, not only in somebody\'s local git config');
    }
});

test('both halves can say no: a missing rule and a path that is not ignored are both caught', () => {
    // Half one: the `.gitattributes` detector. A throwaway file with two of the three lines, and one
    // of them written in the wrong attribute order, must be reported as missing exactly one line.
    const root = mkdtempSync(join(tmpdir(), 't07-attrs-'));
    try {
        const good = join(root, 'good.gitattributes');
        writeFileSync(good, REQUIRED_LINES.join('\n') + '\n', 'utf8');
        assert.deepEqual(missingRules(readFileSync(good, 'utf8')), [],
            'the detector rejects a file that holds all three lines, so a green test 1 would mean nothing');

        const bad = join(root, 'bad.gitattributes');
        writeFileSync(bad, ['* text=auto eol=lf', '*.sha256 eol=lf text', '*.ps1 text eol=lf'].join('\n') + '\n', 'utf8');
        assert.deepEqual(missingRules(readFileSync(bad, 'utf8')), ['*.sha256 text eol=lf'],
            'a rule written with the attributes in the other order must be reported missing: without '
            + 'this, `*.sha256 eol=lf text` would pass, and the file the policy names would not read '
            + 'the way T-07 writes it');
    } finally {
        rmSync(root, { recursive: true, force: true });
    }

    // Half two: the check-ignore assertion. The same command against a tracked path git does not ignore
    // must exit non-zero with no output - that is what "has output" is able to be false.
    const canary = git(['check-ignore', '-v', NOT_IGNORED_CANARY]);
    assert.notEqual(canary.status, 0,
        '`git check-ignore -v ' + NOT_IGNORED_CANARY + '` answered 0 (' + JSON.stringify(canary.stdout)
        + '): the canary is not ignored, so either git is not reading this repository or check-ignore '
        + 'says yes to everything, and the two assertions above prove nothing');
    assert.equal(canary.stdout, '',
        'check-ignore printed an ignore rule for ' + NOT_IGNORED_CANARY + ', which is not ignored: '
        + canary.stdout);
});
