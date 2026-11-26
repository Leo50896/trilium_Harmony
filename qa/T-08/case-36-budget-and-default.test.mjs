// Task: T-08 - the seconds-level preflight in the default test command.
// Traceability: T-08 DoD item 3 ("each check within 5 s, measured with `Date.now()` and printed; no
//   build, no device, no child process except node") and DoD item 5 ("the command is
//   `node qa/T-08/preflight.test.mjs`, and the default command collects it").
// It proves: the preflight is cheap enough to sit inside the default suite (so nobody has to remember
//   a second command), it spawns nothing but node and touches neither a device nor a build, and the
//   shared runner really does collect it - by the runner's own discovery rule, simulated here - rather
//   than by somebody having remembered to list it.
//
// Why the static half reads the sources instead of trusting a run. "No build, no device" is a claim
// about what a file does *not* contain, and no executed run can prove an absence: a branch that only
// runs on a Tuesday would stay invisible. So the rule is read off the text - after comments are
// stripped, because a comment that says "we do not run hdc here" must not redden a case about code -
// and the run half only supplies the numbers.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, '..', '..');
const preflightPath = join(here, 'preflight.test.mjs');
const verifyPath = join(repoRoot, 'compatibility', 'build', 'verify-dist-manifest.mjs');
const runnerPath = join(repoRoot, 'qa', 'run-all.ps1');
const scriptPath = join(repoRoot, 'compatibility', 'build', 'verify-dist-manifest.mjs');

/** The per-case budget T-08 DoD item 3 sets. The preflight holds two cases, so the file gets two. */
const CASE_BUDGET_MS = 5000;

/** The words a check that must not build, must not touch a device and must not shell out would use. */
const FORBIDDEN = [
    { what: 'a device command', pattern: /\bhdc\b/ },
    { what: 'the device test runner', pattern: /\baa test\b/ },
    { what: 'the on-device test task', pattern: /\bonDeviceTest\b/ },
    { what: 'a HAP build', pattern: /\bassembleHap\b/ },
    { what: 'the build entry point', pattern: /\bbuild-hap(?:\.mjs)?\b/ },
    { what: 'the bundle build', pattern: /\bbuild-standalone(?:\.mjs)?\b/ },
    { what: 'the HarmonyOS build tool', pattern: /\bhvigor(?:w)?\b/ },
    { what: 'a device serial', pattern: /--device\b/ }
];

/**
 * Source text with comments removed.
 *
 * Line comments go, but only when the `//` starts a comment (`(^|\s)//`) - a `//` inside a URL or a
 * path is left alone. Block comments go whole. A `//` inside a string literal would still be cut; the
 * scan below is about words that never appear in a benign string here, and the alternative (a full
 * JavaScript lexer in a test case) would be more code than the thing it measures.
 */
function withoutComments(source) {
    return source
        .replace(/\/\*[\s\S]*?\*\//g, '')
        .split(/\r?\n/)
        .map((line) => line.replace(/(^|\s)\/\/.*$/, '$1'))
        .join('\n');
}

/**
 * Every `spawn*`/`exec*` call in `source`, with the first argument as written.
 *
 * The lookbehind keeps `RegExp.prototype.exec(...)` - `.exec(line)` - out of the list: a regular
 * expression is not a child process, and `verify-dist-manifest.mjs` parses its header with exactly
 * that call. A child process reached through `child_process.exec(...)` would be missed by this scan;
 * that hole is closed from the other side, by requiring the module to import `node:child_process` at
 * all before a node-only listing means anything.
 */
function childProcessCalls(source) {
    const calls = [];
    const pattern = /(?<![.\w$])(spawnSync|spawn|execSync|execFileSync|execFile|exec)\s*\(\s*([^,)\n]{0,120})/g;
    let match = pattern.exec(source);
    while (match !== null) {
        calls.push({ name: match[1], firstArgument: match[2].trim() });
        match = pattern.exec(source);
    }
    return calls;
}

/**
 * The files `qa/run-all.ps1` collects, by that runner's own rule: every `*.test.mjs` under `qa`,
 * recursively, sorted. Simulating the discovery is the point - a case that asserted "the runner
 * mentions T-08 somewhere" would pass on a comment, while this list is what the runner would run.
 */
function collectedSuites() {
    const found = [];
    const walk = (directory) => {
        for (const entry of readdirSync(directory, { withFileTypes: true })) {
            const absolute = join(directory, entry.name);
            if (entry.isDirectory()) {
                walk(absolute);
            } else if (entry.name.endsWith('.test.mjs')) {
                found.push(relative(repoRoot, absolute).split(sep).join('/'));
            }
        }
    };
    walk(join(repoRoot, 'qa'));
    return found.sort();
}

/** One child run of `node <file>`, timed, with its output captured. */
function runNode(file, environment) {
    const startedAt = Date.now();
    const child = spawnSync(process.execPath, [file], {
        cwd: repoRoot,
        encoding: 'utf8',
        env: environment ?? { ...process.env }
    });
    const elapsedMs = Date.now() - startedAt;
    assert.equal(child.error, undefined, 'node could not be started: ' + String(child.error));
    return {
        status: child.status,
        output: (child.stdout ?? '') + (child.stderr ?? ''),
        elapsedMs
    };
}

/**
 * `node qa/T-08/preflight.test.mjs`, run at most once per case file.
 *
 * Two of the three tests below need the same run - one for the printed budget lines, one for the exit
 * code and the case names - and the preflight is the most expensive thing this case does. A memo
 * keeps the cost to one run without making either test depend on the other having gone first: both
 * call this, whichever order they run in, and both read the same result.
 */
let preflightRun = null;
function preflightOnce() {
    preflightRun ??= runNode(preflightPath);
    return preflightRun;
}

test('T-08 DoD item 3: the preflight starts no process but node, touches no device and builds nothing', () => {
    assert.equal(existsSync(preflightPath), true,
        'no preflight case at ' + preflightPath + '; T-08 DoD item 5 names that file');
    assert.equal(existsSync(verifyPath), true, 'no manifest check at ' + verifyPath);

    const source = withoutComments(readFileSync(preflightPath, 'utf8'));
    const calls = childProcessCalls(source);
    console.log('preflight spawn(s): '
        + (calls.length === 0 ? '(none)' : calls.map((call) => call.name + '(' + call.firstArgument + ')').join(', ')));
    for (const call of calls) {
        // Only the binary this suite is already running may be spawned: `process.execPath` or the
        // literal `'node'`. Anything else - a shell, an hdc, a package manager - is the thing DoD
        // item 3 forbids, and it would also make the suite depend on a machine's PATH.
        assert.match(call.firstArgument, /^(process\.execPath|['"]node['"])\b/,
            'the preflight spawns ' + call.name + '(' + call.firstArgument
            + '...); DoD item 3 allows no child process but node');
    }
    if (calls.length > 0) {
        // A call reached through `child_process.spawn(...)` would slip past the scan above, so the
        // module has to be the one imported here - and then the listing is complete.
        assert.match(source, /node:child_process/,
            'the preflight calls ' + calls.map((call) => call.name).join(', ')
            + ' without importing node:child_process');
    }

    for (const rule of FORBIDDEN) {
        assert.doesNotMatch(source, rule.pattern,
            'the preflight code names ' + rule.what + ' (' + rule.pattern + '); a check inside the '
            + 'default suite may not build, connect to a device or run the device tests'
            + ' (qa/gaps.md G6)');
    }

    // The manifest check is the other half of the preflight and it must be a pure reader: no child
    // process at all, or "--quick is cheap" would be a promise about an external tool's runtime.
    const verifySource = withoutComments(readFileSync(verifyPath, 'utf8'));
    assert.doesNotMatch(verifySource, /node:child_process|require\(['"]child_process['"]\)/,
        'verify-dist-manifest.mjs imports child_process; the --quick path must start no process');
    assert.equal(childProcessCalls(verifySource).length, 0,
        'verify-dist-manifest.mjs spawns a child process; DoD item 3 allows none on the quick path');
    console.log('verify-dist-manifest.mjs: no child process, no build, no device');
});

test('T-08 DoD item 3: every preflight check stays under the 5 s budget, and says so', () => {
    // The quick check on the real checkout, timed here rather than taken on trust.
    const quickStartedAt = Date.now();
    const quick = spawnSync(process.execPath, [scriptPath, '--quick'], {
        cwd: repoRoot,
        encoding: 'utf8',
        env: { ...process.env }
    });
    const quickMs = Date.now() - quickStartedAt;
    assert.equal(quick.status, 0,
        '`--quick` must be green on this checkout:\n' + ((quick.stdout ?? '') + (quick.stderr ?? '')).slice(0, 3000));
    console.log('`--quick` on this checkout: ' + quickMs + ' ms (budget ' + CASE_BUDGET_MS + ' ms)');
    assert.ok(quickMs <= CASE_BUDGET_MS,
        '`--quick` took ' + quickMs + ' ms, over the ' + CASE_BUDGET_MS + ' ms budget');

    // The preflight file itself: two cases, so two budgets. Its own `Date.now()` lines are what DoD
    // item 3 asks it to print, and they are read back here - a budget nobody prints is a budget
    // nobody can see degrade.
    const preflight = preflightOnce();
    console.log('preflight file: exit ' + preflight.status + ' in ' + preflight.elapsedMs + ' ms');
    assert.equal(preflight.status, 0,
        'the preflight must be green on this checkout:\n' + preflight.output.slice(-3000));

    const printed = [...preflight.output.matchAll(/case (\d+): (\d+) ms \(budget (\d+) ms\)/g)]
        .map((match) => ({ case: Number(match[1]), elapsedMs: Number(match[2]), budgetMs: Number(match[3]) }));
    assert.ok(printed.length >= 2,
        'the preflight must print one `case N: <ms> ms (budget <ms> ms)` line per case; it printed '
        + printed.length + ':\n' + preflight.output.slice(-3000));
    for (const line of printed) {
        assert.equal(line.budgetMs, CASE_BUDGET_MS,
            'case ' + line.case + ' prints a budget of ' + line.budgetMs + ' ms, not the '
            + CASE_BUDGET_MS + ' ms DoD item 3 sets');
        assert.ok(line.elapsedMs <= CASE_BUDGET_MS,
            'preflight case ' + line.case + ' took ' + line.elapsedMs + ' ms, over the budget');
        console.log('preflight case ' + line.case + ': ' + line.elapsedMs + ' ms of ' + line.budgetMs + ' ms');
    }
    assert.ok(preflight.elapsedMs <= CASE_BUDGET_MS * printed.length,
        'the preflight file took ' + preflight.elapsedMs + ' ms for ' + printed.length + ' case(s) of '
        + CASE_BUDGET_MS + ' ms each');
});

test('T-08 DoD item 5: `node qa/T-08/preflight.test.mjs` runs it, and the default runner collects it', () => {
    assert.equal(existsSync(runnerPath), true, 'the shared runner is missing at ' + runnerPath);
    const runner = readFileSync(runnerPath, 'utf8');

    // The rule the runner is written with, read off the file: a recursive listing of `qa` filtered to
    // `*.test.mjs`. Asserting the two flags rather than only the resulting list is what makes a change
    // to the rule (say, to a hand-written list of suite names) fail here instead of silently skipping
    // a task's cases.
    assert.match(runner, /-Filter\s+'\.?\*\.test\.mjs'/,
        'qa/run-all.ps1 no longer filters its listing to *.test.mjs:\n' + runner);
    assert.match(runner, /Get-ChildItem[^\n]*-Recurse/,
        'qa/run-all.ps1 no longer walks qa/ recursively, so a task folder below the first level '
        + 'would be missed:\n' + runner);
    // One line per suite, naming the file: that line is how a report shows which case files ran, and
    // how anybody can tell a suite that passed from a suite the runner never saw. Only the shape is
    // asserted - a `--- ` prefix and an interpolated path - because the runner's internals are the
    // PM's to change and this case has already seen that line written two ways (`--- $Relative`,
    // `--- $($run.Relative)`).
    assert.match(runner, /Write-Host\s+"---\s+\$[\w(){}.]+/,
        'qa/run-all.ps1 must print one `--- <path>` line per suite; that line is how the report shows '
        + 'which case files ran:\n' + runner);

    const suites = collectedSuites();
    assert.ok(suites.includes('qa/T-08/preflight.test.mjs'),
        'the runner would not collect qa/T-08/preflight.test.mjs; it collects '
        + suites.filter((path) => path.startsWith('qa/T-08')).join(', '));

    // DoD item 5 also says the command is `node qa/T-08/preflight.test.mjs`, i.e. the file must be
    // runnable on its own, which is how this case's own suite collects it under the runner too.
    const ownPath = relative(repoRoot, fileURLToPath(import.meta.url)).split(sep).join('/');
    assert.ok(suites.includes(ownPath),
        'the runner would not collect this case file (' + ownPath + ')');

    // And the file really is the one that runs: a suite that the runner collects but that exits with
    // no assertion at all would be counted as "!! no assertion ran" and not as a pass.
    const direct = preflightOnce();
    assert.equal(direct.status, 0, '`node qa/T-08/preflight.test.mjs` must exit 0:\n'
        + direct.output.slice(-3000));
    assert.match(direct.output, /T-08 preflight: four anchors hit once/,
        'the file that ran must be the T-08 preflight, by its own case name:\n' + direct.output.slice(-3000));
    // The counts, read the way the shared runner reads them (`pass N` / `fail N` in the suite's
    // output) so this case and the default command cannot disagree about what "green" means.
    const passCounts = [...direct.output.matchAll(/\bpass (\d+)\b/g)];
    const failCounts = [...direct.output.matchAll(/\bfail (\d+)\b/g)];
    assert.ok(passCounts.length > 0,
        'the run printed no pass count:\n' + direct.output.slice(-3000));
    const passed = Number(passCounts[passCounts.length - 1][1]);
    const failed = failCounts.length === 0 ? 0 : Number(failCounts[failCounts.length - 1][1]);
    assert.equal(failed, 0, 'the preflight reported ' + failed + ' failed assertion(s):\n'
        + direct.output.slice(-3000));
    assert.ok(passed >= 1,
        'the preflight ran ' + passed + ' assertion(s); a suite that proves nothing must not be green');

    console.log('runner collects ' + suites.length + ' suite(s), including qa/T-08/preflight.test.mjs and '
        + ownPath + '; direct run: exit 0, ' + passed + ' case(s) passed');
});
