// QA case T-20-4 — traces to T-20 DoD item 2 in tasks.md v10
// ("`rawfile/standalone/` 被 git 忽略").
//
// It proves: git itself says the packed bundle is ignored
// (`git check-ignore -v` exits 0 and names the `.gitignore` line), and that a status run
// over the working tree reports nothing at all under `rawfile/standalone/`.
//
// Why both: the ignore rule and the status are two different facts. A rule that exists
// but is bypassed (a negated pattern, a forced add, an index entry already tracking the
// files) still shows up in `git status --short`, and 2551 files of build output in a
// commit is the failure this case exists to catch. The rule is also what keeps the
// 105 MB bundle out of the repository at all.
//
// It reads git only: no `add`, no `checkout`, nothing that changes the tree.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, '..', '..');
const DIST_REL = 'entry/src/main/resources/rawfile/standalone';

function git(args) {
    return spawnSync('git', args, { cwd: repoRoot, encoding: 'utf8' });
}

test('DoD 2: git check-ignore names the line that ignores rawfile/standalone/', (t) => {
    const result = git(['check-ignore', '-v', '--', DIST_REL + '/index.html']);
    assert.equal(result.error ?? null, null,
        'could not run git at all (' + (result.error?.message ?? '') + '); this case needs git on PATH');
    assert.equal(result.status, 0,
        'git check-ignore exited ' + result.status + ' for ' + DIST_REL + '/index.html, so the packed bundle '
        + 'is NOT ignored (stderr: ' + (result.stderr ?? '').trim() + ')');

    const line = (result.stdout ?? '').trim();
    assert.ok(line.length > 0, 'git check-ignore -v printed nothing, so no ignore rule was matched');
    assert.ok(line.includes('.gitignore'),
        'the matched ignore rule is not in a .gitignore file: ' + line);
    t.diagnostic('matched rule: ' + line);
});

test('DoD 2: git status --short reports nothing under rawfile/standalone/', () => {
    const result = git(['status', '--short']);
    assert.equal(result.error ?? null, null,
        'could not run git at all (' + (result.error?.message ?? '') + '); this case needs git on PATH');
    assert.equal(result.status, 0, 'git status --short exited ' + result.status + ': ' + (result.stderr ?? '').trim());

    const offenders = (result.stdout ?? '')
        .split(/\r?\n/)
        .filter((line) => line.includes('rawfile/standalone'));
    assert.deepEqual(offenders, [],
        'git reports files under ' + DIST_REL + ' - the built bundle must never enter the repository:\n'
        + offenders.join('\n'));
});
