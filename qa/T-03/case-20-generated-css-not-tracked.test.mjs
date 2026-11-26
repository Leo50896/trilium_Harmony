// Task: T-03 - the packing step: generated token CSS, the packed token table, LF normalization.
// Traceability: T-03 DoD 6 ("the generated `05-tokens.css` does not go into git"). Contract:
//   `.gitignore` (the line `compatibility/overlay/standalone/05-tokens.css`), ADR 0006 v3 (a build
//   leaves the checkout describing the same tree it started from), `compatibility/README.md`.
// It proves: the stylesheet the build writes is a product with one source of truth (the token table),
//   not a file that gets committed next to it - a committed copy would be a second rendering of the
//   same numbers, and it would go stale silently the moment the table changed.
//
// What "`git status --short` is empty" means while a round of agents is running. Other QA agents are
//   writing `qa/<task-id>/case-*.test.mjs` beside this one, and an untracked file of theirs is not this
//   task's business. So the emptiness is asserted where T-03 owns it - the generated stylesheet, the
//   packed bundle and the manifest - and the whole `git status --short` is printed as evidence. A test
//   that went red because a colleague's case file had just landed would be a false red, and a false red
//   is not evidence.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, '..', '..');

/** The file the build generates; the subject of DoD 6. */
const GENERATED_CSS = 'compatibility/overlay/standalone/05-tokens.css';
/** Where the build puts its output. None of it may show up in git. */
const BUILD_OUTPUT_PATHS = [
    'compatibility/overlay/standalone/',
    'entry/src/main/resources/rawfile/standalone/',
    'compatibility/dist-manifest.sha256'
];

function git(args) {
    const child = spawnSync('git', args, { cwd: repoRoot, encoding: 'utf8' });
    assert.equal(child.error, undefined, 'git could not be started: ' + String(child.error));
    return {
        status: child.status,
        stdout: (child.stdout ?? '').trim(),
        stderr: (child.stderr ?? '').trim()
    };
}

test('DoD 6: the generated 05-tokens.css is not tracked by git', () => {
    // The file has to exist: "not tracked" is only interesting for a file the build really writes.
    assert.equal(existsSync(join(repoRoot, ...GENERATED_CSS.split('/'))), true,
        GENERATED_CSS + ' does not exist, so this case would pass for the wrong reason (an untracked '
        + 'file that is not there). It is written by `node compatibility/build/build-standalone.mjs`; '
        + 'see qa/gaps.md G31 before calling this a defect');

    const tracked = git(['ls-files', '--error-unmatch', GENERATED_CSS]);
    assert.notEqual(tracked.status, 0,
        GENERATED_CSS + ' is in the index. It is generated from compatibility/spec/tokens.json on every '
        + 'build, so a tracked copy is a second set of the same numbers that goes stale without anyone '
        + 'noticing. `git rm --cached` it and keep the `.gitignore` line');

    // The canary: the same command shape against a file that IS tracked has to answer differently, or
    // the assertion above is satisfied by a `git` that simply exits non-zero here (a broken cwd, a
    // missing index) and this case would be green while checking nothing.
    const canary = git(['ls-files', '--error-unmatch', 'compatibility/spec/tokens.json']);
    assert.equal(canary.status, 0,
        'the same command cannot see compatibility/spec/tokens.json, which is tracked: `git` is not '
        + 'answering from ' + repoRoot + ', so the "not tracked" answer above means nothing: '
        + canary.stderr);

    // Tracked-ness is not the same as "git would leave it alone": an untracked file that no ignore rule
    // covers is one `git add -A` away from being committed by the next person.
    const ignored = git(['check-ignore', '-v', GENERATED_CSS]);
    assert.equal(ignored.status, 0,
        GENERATED_CSS + ' is neither tracked nor ignored, so `git add -A` would pick it up. The '
        + '`.gitignore` line that keeps it out is missing');
    assert.match(ignored.stdout, /\.gitignore:\d+:/,
        'the ignore rule must come from a committed `.gitignore` and say which line: ' + ignored.stdout);

    console.log('ls-files --error-unmatch: exit ' + tracked.status + ' (not tracked); canary on a '
        + 'tracked file: exit ' + canary.status + '; check-ignore: ' + ignored.stdout);
});

test('DoD 6: the build left no dirt in the paths this task owns', () => {
    // Everything the build writes: the generated stylesheet, the packed bundle, the manifest. If any of
    // them is modified or newly untracked after a build, then "a build leaves the checkout describing
    // the same tree" (ADR 0006) is false for this task's own products.
    const scoped = git(['status', '--porcelain', '--', ...BUILD_OUTPUT_PATHS]);
    assert.equal(scoped.stdout, '',
        'a build changed what git sees under ' + BUILD_OUTPUT_PATHS.join(', ') + ':\n' + scoped.stdout
        + '\nThe generated stylesheet and the packed tree are ignored; the manifest is tracked and is '
        + 'rewritten by every build, so a modified manifest means the checkout no longer matches the '
        + 'record - rebuild and commit it, or say why it moved');

    // No tracked file under this task's paths differs from the index. `git status` above already covers
    // it, but saying it separately is what makes the message above unambiguous about which half failed.
    const diff = git(['diff', '--quiet', '--', ...BUILD_OUTPUT_PATHS]);
    assert.equal(diff.status, 0,
        'a tracked file under ' + BUILD_OUTPUT_PATHS.join(', ') + ' differs from the index:\n' + diff.stdout);

    // The whole picture, printed rather than asserted - and asserted for one thing only: nothing in it
    // may be this task's products. Another agent's case file landing beside this one is not a defect.
    const all = git(['status', '--short']);
    const mine = all.stdout.split(/\r?\n/).filter((line) =>
        line.includes('05-tokens.css')
        || line.includes('rawfile/standalone')
        || line.includes('dist-manifest.sha256'));
    assert.deepEqual(mine, [],
        'git status --short mentions this task\'s build output:\n' + mine.join('\n'));

    console.log('git status --short (whole tree): ' + (all.stdout === '' ? '(empty)' : '\n' + all.stdout));
    console.log('git status --porcelain over this task\'s paths: (empty); generated CSS is ignored and untracked');
});
