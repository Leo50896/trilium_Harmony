// M0 / C-04 - suite-no-new-red. Milestone-level case (qa/M0).
// Traceability: PRD v4 M0 DoD 7 (the default test command carries the anchor checks and the manifest
// check, each case within 5 s, and it starts no build and touches no device), PRD v4 section 3
// (Performance: the whole suite stays under the baseline times one and a half) and Corrections C-3
// ("all green" reads as "no NEW red": one red is on the books from before this job - that red is
// closed as of 2026-11-24, see the change record below); case C-04 of M0-plan, section 4.
//
// What this case proves, in one line: the default command's own bookkeeping cannot hide a red or a
// case that proved nothing, the preflight cases of qa/T-08 are inside that command, and the red this
// repository carried in from before M0 (qa/T-32) is closed while the bookkeeping that names it - the
// standing gap list, the README, and the runner's own discovery of the file - is still readable.
//
// What it does NOT prove, and why - read this before you judge M0 DoD 7 by this file:
//   * the red set itself. `qa/run-all.ps1` runs every `qa/**/*.test.mjs`, so a case that started the
//     runner would run itself, forever; and even one level deep it would double the suite's duration
//     past the very budget DoD 7 is measured against. So the real red set is measured by running the
//     shared command on a still tree, not from inside the suite. Two measurements by QA on
//     2026-11-23, with `Measure-Command` around the command README.md gives:
//       - on the tree as it stood then: `run-all: 147 suite(s), 1194 case(s) passed, 1 case(s)
//         failed, 1 suite(s) with a non-zero exit`, exit 1, the failing suite being
//         `qa/T-32/m5-regression.test.mjs`; 25.2 s. That is the shape C-3 asks for.
//       - the same round, minutes later, with ~23 cases of this round still landing: `170 suite(s),
//         1269 case(s) passed, 3 case(s) failed`; 36.5 s. The two extra reds named
//         `qa/T-01/case-08-evidence-shape.test.mjs` and `qa/T-07/case-33-clean-after-build.test.mjs`,
//         both files other live agents were writing at that moment - which is exactly why the number
//         that counts is the PM's run on a still tree, and why no such number is baked into a case.
//   * the elapsed time. The runner prints it now (`run-all: elapsed N.Ns`, added for DoD 7's "the
//     total is printed"), so this case asserts the line exists and carries a number - not that the
//     number is under the budget: a three-toy-suite probe has no budget to test. Whether the whole
//     suite fits under 28.5 s is read off the one run on a still tree (the numbers above), and that
//     reading is still a person's.
//   * each case staying under 5 s (that is T-08's own case) and "no build, no device" (T-09's).
//
// The half only a person can judge: which suite is red, by reading the line the runner prints for
// it, and whether the list is exactly the one written down in `qa/gaps.md` G24 - not one more. Since
// G24 was closed (2026-11-24) that list is empty, so the reading is "none"; a red that appears there
// now is a new red and a person has to say so.
//
// Change record - job `red-bookkeeping`, task T-01 (2026-11-24). WHY THE "ONE KNOWN RED" HALF MOVED:
//
//   `qa/T-32/m5-regression.test.mjs` used to be the one red this repository carried (PRD v4 C-3);
//   the two measurements above, dated 2026-11-23, are the record of that period and are left as they
//   were measured. G24 closed that red on 2026-11-24: the three snapshot numbers T-32 quotes are now
//   recorded and printed, never compared with today's build, so a rebuilt tree no longer reddens it
//   and the default suite's red set is empty. Two assertions of the C-04 bookkeeping case below only
//   ever made sense while that red was live - that T-32 still reads `docs/evidence/M5`, and that
//   `docs/evidence/M5` does not exist. As written here they were evidence that the red was still the
//   red, which is no longer this case's subject. They did not vanish: what they really guard is that
//   the READMEs' sentence about the previous job's evidence is TRUE, so
//   `qa/T-11/case-51-evidence-wording.test.mjs` carries both now as assertions inside its own case (see
//   that file's second change record). Without them, putting `docs/evidence/M5/` into this repository
//   makes README.md say something false while every case stays green.
//
//   What is kept is what still has to be readable when the red is closed: the case is still one the
//   runner discovers (the first C-04 case below), `qa/gaps.md` still carries G24 as a `## ` section of
//   its own that names this case, and README.md still names the case, G24 and C-3 - so a reader who
//   sees a printed snapshot number in the output has somewhere to look up why it is printed and not
//   compared. Delete any of the three and the bookkeeping is gone while the numbers are still on
//   screen. The PRD is `docs/design/prd-2026-11-24-red-bookkeeping.md`; the task row is T-01 in
//   `docs/tasks/tasks.md`.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, '..', '..');

const RUNNER = 'qa/run-all.ps1';
const PREFLIGHT = 'qa/T-08/preflight.test.mjs';
/**
 * The case this repository carried as its one red from before M0 (PRD v4 C-3, `qa/gaps.md` G24).
 * The red itself is closed - G24, 2026-11-24 - and the path stays because the bookkeeping below still
 * has to name the case that is closed, not because anything is expected to be red.
 */
const KNOWN_RED = 'qa/T-32/m5-regression.test.mjs';

const repoPath = (relative) => join(repoRoot, relative);
const repoText = (relative) => readFileSync(repoPath(relative), 'utf8');

/** Every `*.test.mjs` the shared runner would pick up, as repo-relative POSIX paths. */
function discoveredCases() {
    const found = [];
    const walk = (relative) => {
        for (const entry of readdirSync(repoPath(relative), { withFileTypes: true })) {
            const child = relative + '/' + entry.name;
            if (entry.isDirectory()) walk(child);
            else if (entry.isFile() && entry.name.endsWith('.test.mjs')) found.push(child);
        }
    };
    walk('qa');
    return found.sort();
}

/** Run a PowerShell script the way README.md runs the shared one. */
function runPowerShell(scriptPath, cwd) {
    const shells = ['powershell', 'pwsh'];
    let lastError = null;
    for (const shell of shells) {
        const result = spawnSync(shell, ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', scriptPath], {
            cwd,
            encoding: 'utf8',
            windowsHide: true,
        });
        if (result.error === undefined) {
            return { shell, status: result.status, output: (result.stdout ?? '') + (result.stderr ?? '') };
        }
        lastError = result.error;
    }
    throw new Error('neither `powershell` nor `pwsh` could be started (' + String(lastError) + ')');
}

/**
 * A throwaway tree holding a copy of the shared runner and the cases named in `cases`, so the
 * runner's own bookkeeping can be watched without touching this repository. The four rules: the
 * folder comes from `mkdtempSync` (mode 0700, unguessable name); only the files this case reads are
 * copied into it; nothing credentials-bearing is copied because nothing is copied but the runner;
 * and the one path `mkdtempSync` printed is the one path removed.
 */
function withProbeTree(cases, run) {
    const root = mkdtempSync(join(tmpdir(), 'm0-c04-'));
    if (!root) throw new Error('mkdtempSync returned an empty path');
    try {
        mkdirSync(join(root, 'qa'), { recursive: true });
        copyFileSync(repoPath(RUNNER), join(root, 'qa', 'run-all.ps1'));
        for (const [name, body] of Object.entries(cases)) writeFileSync(join(root, 'qa', name), body);
        return run(root);
    } finally {
        rmSync(root, { recursive: true, force: true });
    }
}

const TOY_GREEN = [
    "import { test } from 'node:test';",
    "import assert from 'node:assert/strict';",
    '',
    "test('probe: one passing case', () => { assert.equal(1 + 1, 2); });",
    '',
].join('\n');

const TOY_RED = [
    "import { test } from 'node:test';",
    "import assert from 'node:assert/strict';",
    '',
    "test('probe: one failing case', () => { assert.equal(1 + 1, 3); });",
    '',
].join('\n');

// A suite that registers no case at all exits 0 and would be counted as green by an exit code
// alone. This is the file that proves the runner refuses to call it one.
const TOY_SILENT = ["import { test } from 'node:test';", '', '// registers nothing on purpose.', ''].join('\n');

test('C-04: the default command finds its cases by extension, so a new case needs no edit', () => {
    const runner = repoText(RUNNER);

    assert.ok(
        runner.includes("Get-ChildItem -Path 'qa' -Recurse -File -Filter '*.test.mjs'"),
        '`' + RUNNER + '` no longer walks `qa` for `*.test.mjs`; a case that lands later may not be run at all'
    );
    assert.ok(
        /Write-Host\s+"---\s+\$/.test(runner),
        '`' + RUNNER + '` no longer prints one line per suite (`Write-Host "--- <interpolated path>"`), ' +
            'so a red cannot be traced to its file'
    );
    // The check marks node's reporter prints are what carry a case NAME into the run's output.
    assert.ok(
        runner.includes('0x2714'),
        '`' + RUNNER + '` no longer filters the reporter glyphs, so case names stop reaching the output'
    );

    // Every case file this repository has must be one the runner would run: same folder, same suffix.
    const cases = discoveredCases();
    assert.ok(cases.length > 0, 'no `*.test.mjs` under `qa/` at all');
    assert.ok(cases.includes(PREFLIGHT), 'the preflight case `' + PREFLIGHT + '` is not one the runner would discover');
    assert.ok(
        cases.includes(KNOWN_RED),
        'the closed case `' + KNOWN_RED + '` (G24) is not one the runner would discover, so nothing would report it if it came back'
    );
});

test('C-04: the default command reports a red, and refuses to call a silent suite green', () => {
    // The runner is the party being trusted here, so it is watched doing its job in a throwaway
    // tree with toy suites. One run per mechanism, because the three can break independently: a red
    // suite has to fail the whole run by itself (a run that also contains a silent suite would hide
    // which one did it), a silent suite has to fail it too, and an all-green run has to succeed -
    // otherwise a runner that always exits 1 would pass this case.
    // The count line and the elapsed line are read by SHAPE, not by being the last line: the runner
    // prints the counts and then the elapsed time, and either could gain a neighbour without the
    // counts being wrong. `run-all: elapsed N.Ns` does not match the count pattern, so the search is
    // unambiguous.
    const COUNT_LINE = /^run-all: (\d+) suite\(s\), (\d+) case\(s\) passed, (\d+) case\(s\) failed, (\d+) suite\(s\) with a non-zero exit$/m;
    const ELAPSED_LINE = /^run-all: elapsed \d+(?:\.\d+)?s$/m;

    const run = (cases) =>
        withProbeTree(cases, (root) => {
            const probe = runPowerShell(join(root, 'qa', 'run-all.ps1'), root);
            const output = probe.output.replace(/\r\n/g, '\n');
            const counts = COUNT_LINE.exec(output);
            return {
                status: probe.status,
                output,
                countLine: counts === null ? null : counts[0],
                suites: counts === null ? null : Number(counts[1]),
                passed: counts === null ? null : Number(counts[2]),
                failedCases: counts === null ? null : Number(counts[3]),
                failedSuites: counts === null ? null : Number(counts[4]),
            };
        });

    const red = run({ 'probe-green.test.mjs': TOY_GREEN, 'probe-red.test.mjs': TOY_RED });
    assert.equal(
        red.status,
        1,
        'a run containing a failing case exited ' + red.status + '; the default command must fail, or a red set means nothing\n' +
            red.output
    );
    assert.ok(red.countLine !== null, 'the run printed no count line (`run-all: N suite(s), ...`)\n' + red.output);
    assert.equal(red.failedCases, 1, 'the count line does not count the failing case: ' + red.countLine);
    assert.ok(red.failedSuites > 0, 'the count line says no suite was red while a case failed: ' + red.countLine);
    assert.match(red.output, ELAPSED_LINE, 'the run printed no `run-all: elapsed N.Ns` line\n' + red.output);
    for (const name of ['probe-green.test.mjs', 'probe-red.test.mjs']) {
        assert.ok(red.output.includes('--- qa/' + name), 'the run never named `qa/' + name + '`\n' + red.output);
    }
    // DoD 7 puts the anchor and manifest checks in the default command; a file path alone does not
    // tell a reader that they ran, so the case NAMES have to come through.
    assert.ok(red.output.includes('probe: one passing case'), 'a passing case name never reached the output\n' + red.output);
    assert.ok(red.output.includes('probe: one failing case'), 'a failing case name never reached the output\n' + red.output);
    assert.ok(
        /ℹ (pass|fail) \d+/.test(red.output),
        'the run printed no per-case counts (`ℹ pass N` / `ℹ fail N`), so a reader cannot tell a suite that ran ' +
            'its cases from one that only started\n' + red.output
    );

    const silent = run({ 'probe-green.test.mjs': TOY_GREEN, 'probe-silent.test.mjs': TOY_SILENT });
    assert.ok(
        silent.output.includes('!! no assertion ran in this suite'),
        'a suite that registered no case was not called out; an exit code alone cannot see it\n' + silent.output
    );
    assert.equal(
        silent.status,
        1,
        'a run whose only fault is a suite that proved nothing exited ' + silent.status + '; that is a silent green\n' +
            silent.output
    );

    const green = run({ 'probe-green.test.mjs': TOY_GREEN });
    assert.equal(green.status, 0, 'a run with one passing suite exited ' + green.status + '\n' + green.output);
    assert.deepEqual(
        { suites: green.suites, passed: green.passed, failedCases: green.failedCases, failedSuites: green.failedSuites },
        { suites: 1, passed: 1, failedCases: 0, failedSuites: 0 },
        'the green run counts nothing like a clean run: ' + String(green.countLine)
    );
});

test('C-04: the preflight cases of qa/T-08 are inside the default command', () => {
    assert.ok(existsSync(repoPath(PREFLIGHT)), '`' + PREFLIGHT + '` does not exist');

    const source = repoText(PREFLIGHT);
    const names = [...source.matchAll(/test\('(T-08 preflight:[^']*)'/g)].map((match) => match[1]);
    assert.ok(
        names.length > 0,
        '`' + PREFLIGHT + '` registers no case whose name starts `T-08 preflight:`, so the run cannot show that it ran'
    );

    // The runner discovers it by the extension (proved above) and prints `--- <path>` for every
    // suite it discovers (proved in the probe), so these names are what a run of the default command
    // shows. Named here so a reader of a green run can look for exactly these.
    console.log(
        'C-04: preflight cases the default command runs from ' + PREFLIGHT + ':\n  ' + names.join('\n  ')
    );

    // DoD 7 also says the default command carries the manifest check: the preflight case is the one
    // that runs it, so its help text must name `verify-dist-manifest.mjs`.
    assert.ok(
        source.includes('verify-dist-manifest.mjs'),
        '`' + PREFLIGHT + '` does not mention `verify-dist-manifest.mjs`; the manifest check is not in the default command'
    );
});

test('C-04: the red this repository carried is closed, and the bookkeeping still names it', () => {
    // The red is closed (G24, 2026-11-24): T-32 records the three snapshot numbers it quotes instead
    // of comparing them with today's build, so a rebuilt tree no longer reddens it and the default
    // suite's red set is empty. Every check below survives the red on purpose - each one is something
    // a reader still has to be able to find - so removing one is a change of fact, not a tidy-up.
    assert.ok(
        existsSync(repoPath(KNOWN_RED)),
        '`' + KNOWN_RED + '` is gone while `qa/gaps.md` G24 and README.md still name it; the bookkeeping points at nothing'
    );

    // It is written down where the next person is told to look.
    const gaps = repoText('qa/gaps.md');
    assert.match(
        gaps,
        /^## G24(?![0-9A-Za-z-])/m,
        '`qa/gaps.md` has no `## G24` section of its own for the closed red (a heading that merely starts with G24 does not count)'
    );
    assert.ok(gaps.includes('qa/T-32/m5-regression.test.mjs'), '`qa/gaps.md` G24 does not name `' + KNOWN_RED + '`');

    // The README is where a reader who sees T-32's printed snapshot numbers is sent to find out why
    // they are printed and not compared - so all three markers have to be there, not just the path.
    const readme = repoText('README.md');
    for (const marker of ['qa/T-32/m5-regression.test.mjs', 'G24', 'C-3']) {
        assert.ok(
            readme.includes(marker),
            'README.md does not mention `' + marker + '`; a reader who meets the printed snapshot numbers has nothing to check them against'
        );
    }
});
