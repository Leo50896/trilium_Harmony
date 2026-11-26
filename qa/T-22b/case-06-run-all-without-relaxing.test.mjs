// QA case T-22-6 (plan `M2-plan.md`, line 44).
// Traceability: T-22 DoD item 4 — "`run-all` is green (if QA has to change a T-05 case, per the table's
// rule 12)". The task row says T-22 needed **no** relaxation, and the evidence §5 records the contract
// case at 8/8 both before and after the change.
//
// What this proves, in one line: T-22's new rule passes the existing contract suite without any case
// being loosened for it — the relaxation option in the DoD was not taken, and the bytes that shipped are
// the bytes in the repository.
//
// The "green" half of DoD item 4 is asserted once, in `qa/T-21b/case-04-run-all-and-packed-copy.test.mjs`,
// which spawns the full runner. Doing it here as well would make every full run cost three full runs
// instead of two, for the same sentence. This case therefore carries the half that is *specific to
// T-22*: that its rule needs no exemption, that no commit relaxed the guarding case on its behalf, and
// that the shared runner still reaches this folder at all.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, '..', '..');

/** The case T-22 says it did not need to relax. */
const CONTRACT_SUITE = join(repoRoot, 'qa', 'T-05', 'overlay-css-contract.test.mjs');
const CONTRACT_SUITE_REL = 'qa/T-05/overlay-css-contract.test.mjs';

/** The file T-22 owns, in the repository and in the packed copy. */
const OVERLAY_REL = join('compatibility', 'overlay', 'standalone', '50-mobile-layout.css');
const OVERLAY_PATH = join(repoRoot, OVERLAY_REL);
const PACKED_PATH = join(repoRoot, 'entry', 'src', 'main', 'resources', 'rawfile', 'standalone', 'overlay', '50-mobile-layout.css');

const PS1_RUNNER = join(repoRoot, 'qa', 'run-all.ps1');
const SH_RUNNER = join(repoRoot, 'qa', 'run-all.sh');

function sha256(path) {
    return createHash('sha256').update(readFileSync(path)).digest('hex');
}

/** Runs one git command in the repository. Reading only — nothing here writes to the index. */
function git(args) {
    const run = spawnSync('git', args, { cwd: repoRoot, encoding: 'utf8' });
    return {
        available: run.error === undefined && run.status !== null,
        status: run.status,
        out: ((run.stdout ?? '') + (run.stderr ?? '')).trim()
    };
}

test('DoD 4: the existing contract suite passes on T-22\'s stylesheet, so it needed no relaxation', () => {
    assert.ok(existsSync(CONTRACT_SUITE), 'the contract suite is missing: ' + CONTRACT_SUITE);
    const run = spawnSync(process.execPath, [CONTRACT_SUITE], { encoding: 'utf8' });
    const output = (run.stdout ?? '') + (run.stderr ?? '');
    assert.equal(run.status, 0,
        'T-22\'s rule must satisfy the contract case as written. A red here means the rule needs an ' +
        'exemption, and the task row says it does not:\n' +
        output.trim().split(/\r?\n/).slice(-20).join('\n'));

    const passed = /pass (\d+)/.exec(output);
    assert.ok(passed && Number(passed[1]) >= 8,
        'the contract suite must still run its full set of assertions (the evidence records 8); it ' +
        'reported ' + (passed ? passed[1] : 'nothing'));
});

test('DoD 4: no commit relaxed the contract case on T-22\'s behalf', (t) => {
    const log = git(['log', '-1', '--format=%s', '--', CONTRACT_SUITE_REL]);
    if (!log.available || log.status !== 0) {
        t.diagnostic('git is not usable in this tree (' + log.out + '), so the "which commit last touched ' +
            'the contract case" check cannot run here. qa/gaps.md records it.');
        return;
    }
    assert.notEqual(log.out.length, 0,
        'the contract case has no commit history at all, so nothing can be said about who last changed it');
    assert.equal(/T-22/.test(log.out), false,
        'the last commit that touched «' + CONTRACT_SUITE_REL + '» is «' + log.out + '», which is T-22\'s. ' +
        'The task row says no relaxation was needed; a change here has to be named in T-05 or T-21\'s DoD ' +
        'first, and either way this case stops being the one that notices');

    const status = git(['status', '--porcelain', '--', CONTRACT_SUITE_REL]);
    if (status.available) {
        assert.equal(status.out, '',
            'the contract case has uncommitted changes, so "T-22 did not relax it" is not yet true of ' +
            'anything anybody else can see: ' + status.out);
    }
});

test('DoD 4: the stylesheet that shipped is the one that passed', () => {
    assert.ok(existsSync(OVERLAY_PATH), 'the overlay is missing: ' + OVERLAY_PATH);
    assert.ok(existsSync(PACKED_PATH), 'the packed overlay is missing: ' + PACKED_PATH);
    assert.equal(sha256(PACKED_PATH), sha256(OVERLAY_PATH),
        'the copy inside the HAP is not the file in the repository. T-21-fontsize.md §5 recorded exactly ' +
        'this trap: a green run after an edit that was never repacked, about bytes the device never loaded');

    const css = readFileSync(OVERLAY_PATH, 'utf8');
    assert.equal(css.includes('.ck-content .table'), true,
        'the packed and repository stylesheets must carry T-22\'s rule at all');
});

test('DoD 4: both shared runners still discover every folder under qa/, this one included', () => {
    assert.ok(existsSync(PS1_RUNNER), 'the Windows runner is missing: ' + PS1_RUNNER);
    assert.ok(existsSync(SH_RUNNER), 'the POSIX runner is missing: ' + SH_RUNNER);

    const ps1 = readFileSync(PS1_RUNNER, 'utf8');
    assert.match(ps1, /Get-ChildItem\s+-Path\s+'qa'\s+-Recurse\s+-File\s+-Filter\s+'\*\.test\.mjs'/,
        'the Windows runner must glob every *.test.mjs under qa/, so a new task folder needs no edit to it ' +
        'and none can be silently left out');

    const sh = readFileSync(SH_RUNNER, 'utf8');
    assert.match(sh, /find qa -name '\*\.test\.mjs'/,
        'the POSIX runner must glob the same set; the two are supposed to report the same counts');

    // The guard both runners share: a suite that registers no assertion exits 0 while proving nothing,
    // so an all-skipped case must not read as green.
    assert.match(ps1, /no assertion ran in this suite/,
        'the runner must treat "a suite with no assertion" as a failure, or a case that silently does ' +
        'nothing counts as one that passed');
    assert.match(sh, /no assertion ran in this suite/,
        'the same guard has to be in the POSIX runner');
});
