// Task: T-03 — 注入宿主钩子.
// Traceability: M2 plan case `T-03-7` -> T-03 DoD 7 ("点名一条被改红的旧用例：`qa/T-02/inject.test.mjs`
//   里「关着」那条，由 QA 同提交改").
// It proves: the hand-off really happened - the old case no longer demands `enabled === false` and now
//   demands `true` - and that both files the hand-off touched still pass on their own.
//
// Where this case deliberately differs from the plan's wording: plan case T-03-7 also asks the case to run
// `qa/run-all.ps1`. It cannot, and the reason is not laziness: run-all.ps1 runs *every* `*.test.mjs` under
// qa/, this file among them, so a case that spawns it spawns itself and recurses until the machine gives up.
// The "0 case(s) failed" line is the PM's run on a still tree (M2 plan step 10c), and what this case checks
// instead is the part that keeps that run honest: the runner's own discovery rule, and that a suite which
// registers no assertion is counted rather than silently passing.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, '..', '..');
const oldCasePath = join(repoRoot, 'qa', 'T-02', 'inject.test.mjs');
const hookCasePath = join(repoRoot, 'qa', 'T-03', 'main-host-hook.test.mjs');
const runnerPowerShell = join(repoRoot, 'qa', 'run-all.ps1');
const runnerPosix = join(repoRoot, 'qa', 'run-all.sh');

function readOrFail(path) {
    assert.equal(existsSync(path), true, 'missing file this item is about: ' + path);
    return readFileSync(path, 'utf8');
}

test('hand-off: the old case no longer demands enabled === false, and now demands true', () => {
    const source = readOrFail(oldCasePath);

    // The shape the old assertion had. Any of these is the pre-hand-off wording coming back.
    for (const stale of [
        /hook\.enabled\s*===\s*false/,
        /hook\.enabled\s*,\s*false/,
        /entry\.enabled\s*,\s*false/,
        /entry\.enabled\s*===\s*false/
    ]) {
        assert.equal(stale.test(source), false,
            'qa/T-02/inject.test.mjs still asserts that the manifest anchor is off (' + stale + '). That is ' +
            'DoD 7\'s hand-off not done, not a regression: with the anchor off the build packs upstream ' +
            'main.ts unchanged and nothing in the suite notices');
    }

    assert.match(source, /hook\.enabled\s*,\s*true|entry\.enabled\s*,\s*true/,
        'the old case must now assert that the anchor is enabled - deleting the assertion instead of ' +
        'flipping it leaves the switch unguarded');
});

test('hand-off: the two files it touched still pass on their own', () => {
    for (const path of [oldCasePath, hookCasePath]) {
        const result = spawnSync(process.execPath, [path], { cwd: repoRoot, encoding: 'utf8' });
        assert.equal(result.error, undefined, 'could not run ' + path + ': ' + String(result.error));
        const output = (result.stdout ?? '') + (result.stderr ?? '');
        assert.equal(result.status, 0,
            path + ' exits non-zero on its own.\n' + output.slice(-4000));
        const passed = /(?:^|\s)pass (\d+)/m.exec(output) ?? /# pass (\d+)/.exec(output);
        assert.notEqual(passed, null, path + ' printed no pass count; the output was:\n' + output.slice(-2000));
        assert.equal(Number(passed[1]) >= 1, true, path + ' passed zero cases, so nothing was asserted');
    }
});

test('runner: qa/run-all discovers every qa/<task>/*.test.mjs, this folder included', () => {
    const ps = readOrFail(runnerPowerShell);
    const sh = readOrFail(runnerPosix);

    // Both runners find suites by globbing the qa/ tree, so a new folder needs no edit to either - which is
    // the only reason this round could add qa/T-02b and qa/T-03b without touching a file the PM owns.
    assert.match(ps, /Get-ChildItem[^\n]*qa[^\n]*Recurse[^\n]*\*\.test\.mjs/,
        'qa/run-all.ps1 must still discover suites by globbing qa/ recursively for *.test.mjs');
    assert.match(sh, /\*\.test\.mjs|find[^\n]*qa/,
        'qa/run-all.sh must discover suites the same way, or the two runners report different totals (G5)');

    const myDir = relative(join(repoRoot, 'qa'), dirname(fileURLToPath(import.meta.url))).split('\\').join('/');
    assert.match(myDir, /^T-\d+b$/, 'this case lives in qa/<task-id>/, the level the runner globs: ' + myDir);

    // A suite that registers no assertion exits 0 while proving nothing. The runner counts that as a
    // failure; if that guard is ever removed, a green total stops meaning anything.
    assert.match(ps, /no assertion ran in this suite/,
        'qa/run-all.ps1 must keep counting a suite with no assertion as a failure');
    assert.match(ps, /0 case\(s\) failed|case\(s\) failed/,
        'the summary line the milestone review quotes must still be there');
});
