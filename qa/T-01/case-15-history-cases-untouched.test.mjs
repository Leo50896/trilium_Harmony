// QA case C-15 - task T-01, DoD item 11 ("do not touch the historical evidence cases"), wording in
// `docs/tasks/tasks.md` T-01's DoD section (v4): `qa/T-32/m5-regression.test.mjs` and
// `qa/T-32b/case-10-dod9-twelve-rows.test.mjs` are left alone, not one line changed.
// Traceability: T-01 DoD item 11.
// Proves: neither of the two cases that validate M5's historical evidence file has changed one byte
// since the pre-change commit `2ed2ef9`, and both files are still on disk. The second half of DoD 11
// ("and still green") is DoD 10's job - the full suite - and is deliberately not repeated here.
//
// Why the history must not move: those two cases read `docs/evidence/M5/T-32-regression.md`, the
// record of what was true in M5. Removing a feature today does not make yesterday's evidence false,
// so the cases that quote it stay exactly as they were. A deletion that also rewrites its own
// historical evidence has thrown away the one thing that made the evidence worth keeping.
//
// Baseline discipline - this is the trap the case is built around. The baseline is the literal
// commit `2ed2ef9`, the pre-change state T-01's task row names under `Inputs`, and never `HEAD`,
// never a branch name, never "the parent of the last commit". A `HEAD`-relative check is green
// forever from the moment the change is committed, whatever anybody does to those two files
// afterwards, and a check that cannot go red protects nothing. So the first test resolves the
// baseline and compares the full hash it comes back with, which also makes a rewritten `2ed2ef9`
// red. If `2ed2ef9` cannot be resolved in this clone the case is red and says so; it never falls
// back to another revision and never pretends the baseline was fine.
//
// Non-vacuity, and this half runs on every single run, not only on the day somebody checked by
// hand. "`git diff --stat` printed nothing" is also what you see when the command cannot see the
// path at all: a pathspec that matches nothing exits 0 in silence, so an empty diff is worthless on
// its own. Two guards therefore sit in this file. First, both paths must exist on disk AND inside
// `2ed2ef9` itself (`git cat-file -e`), so the empty diff cannot come from "no such file, then and
// now". Second, the last test runs the very same command - same helper, same argument order -
// against `compatibility/dist-manifest.sha256`, a path this job really did change (DoD 8 has the
// manifest regenerated after the two overlay files went: 2563 -> 2561), and requires a non-empty
// diff. Different answer for a changed path is what makes the empty answer for the two history
// cases mean "unchanged" rather than "this command is blind".
//
// That control path is not flakiness: it goes red only if the manifest is ever restored to the
// bytes it had at `2ed2ef9`, which would mean this job's own deletion had been undone.
//
// Reads git metadata and two paths. No device, no build, no network, no file written anywhere.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, '..', '..');

/** The pre-change commit: an argument spelled out here, never `HEAD`. */
const BASELINE = '2ed2ef9';

/** The two historical evidence cases DoD 11 names, copied verbatim from that item. */
const HISTORY_CASES = [
    'qa/T-32/m5-regression.test.mjs',
    'qa/T-32b/case-10-dod9-twelve-rows.test.mjs',
];

/** A path this job really did change; the control, so the diff above can be shown to see changes. */
const CHANGED_BY_THIS_JOB = 'compatibility/dist-manifest.sha256';

/**
 * One `git` run from the repository root.
 *
 * `result.error` is a git that could not be started at all (not installed, not on PATH); that is a
 * "cannot run here" failure and it must not be mistaken for "nothing changed".
 */
function runGit(args) {
    const result = spawnSync('git', args, { cwd: repoRoot, encoding: 'utf8' });
    if (result.error !== undefined) {
        assert.fail('git could not be started from ' + repoRoot + ', and this case needs it to read '
            + 'history: ' + String(result.error));
    }
    return result;
}

/** `git diff --stat <rev> -- <paths>`, exactly the command DoD 11 names. */
function diffStatAgainst(rev, paths) {
    return runGit(['diff', '--stat', rev, '--', ...paths]);
}

/** What a diff-stat run printed, trimmed, with a word for "nothing" so a log line is readable. */
function describe(result) {
    const out = (result.stdout ?? '').trim();
    return out === '' ? '(no output)' : '\n' + out;
}

test('T-01 DoD 11: the baseline is the literal commit 2ed2ef9, not HEAD', () => {
    const resolved = runGit(['rev-parse', BASELINE + '^{commit}']);
    assert.equal(resolved.status, 0,
        '`git rev-parse ' + BASELINE + '^{commit}` exited ' + resolved.status + ' with '
        + JSON.stringify((resolved.stderr ?? '').trim()) + '. The baseline commit DoD 11 compares '
        + 'against is not resolvable in this clone - a shallow clone, a rewritten history, or a '
        + 'wrong repository root. This case does not fall back to HEAD or to any other revision: '
        + 'the baseline is that commit, and if it is gone the check cannot be made');

    const full = (resolved.stdout ?? '').trim();
    assert.equal(full, '2ed2ef9974c10a21513be4e76c08933e730ad48b',
        '`' + BASELINE + '^{commit}` resolved to ' + JSON.stringify(full) + ', which is not the '
        + 'commit T-01`s task row names as the pre-change state. A different hash under the same '
        + 'short prefix means the history was rewritten, and an empty diff against the wrong '
        + 'commit would be empty for the wrong reason');

    // The whole point, said as an assertion: the baseline is not whatever the branch points at
    // now. This is not redundant with the hash above - it is the sentence a later reader needs.
    const head = runGit(['rev-parse', 'HEAD']);
    assert.equal(head.status, 0, '`git rev-parse HEAD` exited ' + head.status);
    console.log('baseline ' + BASELINE + ' = ' + full + ' (HEAD is ' + (head.stdout ?? '').trim()
        + '); the baseline is fixed, so committing this job cannot make the comparison vacuous');
});

test('T-01 DoD 11: both historical evidence cases still exist, on disk and in 2ed2ef9', () => {
    for (const relativePath of HISTORY_CASES) {
        assert.equal(existsSync(resolve(repoRoot, ...relativePath.split('/'))), true,
            'the historical evidence case ' + relativePath + ' is not on disk. DoD 11 says it is '
            + 'left alone; a file that is gone was not left alone, and the empty diff below would '
            + 'otherwise be read as "unchanged"');

        const inBaseline = runGit(['cat-file', '-e', BASELINE + ':' + relativePath]);
        assert.equal(inBaseline.status, 0,
            relativePath + ' does not exist in ' + BASELINE + ' (`git cat-file -e` exited '
            + inBaseline.status + '). Without this guard the diff below would be empty for the '
            + 'wrong reason: a path that never existed at the baseline also produces no output, so '
            + 'the case would be green without the file ever having been compared to anything');
    }
});

test('T-01 DoD 11: git diff --stat 2ed2ef9 over the two history cases prints nothing', () => {
    const result = diffStatAgainst(BASELINE, HISTORY_CASES);

    assert.equal(result.status, 0,
        '`git diff --stat ' + BASELINE + ' -- ' + HISTORY_CASES.join(' ') + '` exited '
        + result.status + ' with ' + JSON.stringify((result.stderr ?? '').trim()) + '. A non-zero '
        + 'exit with empty output is not "unchanged" - it is a diff that did not run, and reading '
        + 'it as a pass is exactly the silent green this case exists to prevent');

    console.log('git diff --stat ' + BASELINE + ' -- ' + HISTORY_CASES.join(' ') + ' ->'
        + describe(result));

    assert.equal((result.stdout ?? '').trim(), '',
        'the two historical evidence cases have changed since ' + BASELINE + ', and DoD 11 says '
        + 'they are not touched at all:\n' + (result.stdout ?? '').trim() + '\n'
        + 'Those cases quote the M5 evidence file, a record of what was true then. The fix is to '
        + 'put them back as they were, not to relax this assertion and not to move the baseline');
});

test('T-01 DoD 11 control: the same command does print a diff for a path this job changed', () => {
    const result = diffStatAgainst(BASELINE, [CHANGED_BY_THIS_JOB]);

    assert.equal(result.status, 0,
        'the control run exited ' + result.status + ' with '
        + JSON.stringify((result.stderr ?? '').trim()) + ', so the command itself is not running '
        + 'and the empty diff above proves nothing');

    console.log('control: git diff --stat ' + BASELINE + ' -- ' + CHANGED_BY_THIS_JOB + ' ->'
        + describe(result));

    assert.notEqual((result.stdout ?? '').trim(), '',
        'the control path ' + CHANGED_BY_THIS_JOB + ' shows no diff against ' + BASELINE + ', so '
        + 'this command cannot see changes in this repository at all and the empty diff for the '
        + 'two history cases above is meaningless. Either the manifest was restored to the bytes '
        + 'it had at ' + BASELINE + ', which would mean this job`s own deletion was undone, or the '
        + 'diff invocation itself is wrong');
});
