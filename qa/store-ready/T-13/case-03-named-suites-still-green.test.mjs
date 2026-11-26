// T-13 DoD 4 — the three suites the DoD names are still green after the `findHap` fix, and their own
// printed totals say so: 18 cases, 14 cases and 1 case, none of them failing.
//
// Why this case runs child processes instead of importing the three suites. `case-01` beside this
// file proves the fix itself; `qa/T-05/build-hap.test.mjs` (18 cases) and
// `qa/store-ready/T-01/case-01-build-app-command.test.mjs` (14) belong to other tasks, and DoD 4
// does not ask for a second copy of their assertions - it asks that those files are STILL green,
// which is a statement about the bytes on disk and about the product code they load
// (`compatibility/build/build-hap.mjs`, `toolchain.mjs`, `build-app.mjs`). Re-typing their
// assertions here would test QA's transcription of them instead. A child process runs the committed
// file, and it runs it the way the repository's own runner runs every suite (`node "<file>"`,
// see qa/run-all.ps1), so a child that is green here is green in the round's total too.
//
// No build is started and no device is touched: all three suites are written against fakes precisely
// so that they never invoke hvigor (qa/gaps.md G6 keeps builds out of the shared suite).
//
// Why the totals are read, and not only the exit code. A node process exits 0 for a file that runs
// no test at all - an empty file, a suite whose `test(...)` calls were renamed away, one whose whole
// body became a `skip`. Such a run prints "tests 0" and exits 0, so an exit-code-only check would
// report "still green" about a file that checks nothing. That is the same shape as M2-plan §3 R3
// (a case named `*.mjs` is never run and the total stays green), one level up: the count is what
// makes "green" mean something. So each child must report exactly the DoD's own number of cases
// (`tests` equal to the constant below), `fail 0`, and `pass` equal to that same number - a case
// that is skipped, cancelled or still running cannot be counted as passed.
//
// The counts 18 / 14 / 1 are the DoD's numbers, and they are constants on purpose: if somebody adds
// a case to one of these files, this case goes red and somebody has to decide whether the DoD's
// number moved - that is a cheaper conversation than a silently shrunk suite.
//
// What this case does NOT prove: that these are the right three files (the DoD names them), and that
// the `findHap` fix is what kept them green - that is `case-01`, and this one would have stayed green
// for the old suffix-matching `findHap` as well, because on this machine NTFS lists `signed` before
// `unsigned`. This case guards the blast radius of the fix, not the fix.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, '..', '..', '..');

/** A suite that hangs is a red, not a stuck round; all three really do finish in well under a second. */
const SUITE_TIMEOUT_MS = 180_000;

/**
 * The three files T-13 DoD 4 names, each with the number of cases it carries today. The path is
 * written the way the DoD writes it (`qa/...`) so that the trace is readable, and split into
 * segments so that one separator style works on every platform.
 */
const NAMED_SUITES = [
    {
        file: 'qa/T-05/build-hap.test.mjs',
        cases: 18,
        what: 'the HAP build command: where the toolchain comes from and what hvigor is handed'
    },
    {
        file: 'qa/store-ready/T-01/case-01-build-app-command.test.mjs',
        cases: 14,
        what: 'the `.app` build command and the three traps it carries'
    },
    {
        file: 'qa/store-ready/T-13/case-01-find-hap-preference.test.mjs',
        cases: 1,
        what: 'this task\'s own case: a HAP is signed only when `signed.hap` stands behind a separator'
    }
];

/** Colours are switched off below; this only makes the parse independent of that. */
const ANSI_ESCAPE = /\u001b\[[0-9;]*m/g;

/** The last lines of a child's output, for the message of an assertion that failed. */
function tail(output, lines = 40) {
    const kept = output.split(/\r?\n/).filter((line) => line.trim().length > 0);
    return kept.slice(-lines).join('\n');
}

/**
 * Reads one number out of a child's reporter summary: `ℹ tests 18` from the spec reporter (the
 * default one, and the one every run in this repository prints) or `# tests 18` from TAP, which is
 * what a piped run falls back to on some node versions. `null` when the child printed no such line.
 */
function summary(output) {
    const lines = output.split(/\r?\n/).map((line) => line.trim());
    const read = (label) => {
        const pattern = new RegExp('^(?:\\u2139|#)\\s+' + label + '\\s+(\\d+)$');
        const found = lines.map((line) => pattern.exec(line)).filter(Boolean);
        return found.length === 0 ? null : Number(found[found.length - 1][1]);
    };
    return { tests: read('tests'), pass: read('pass'), fail: read('fail') };
}

/**
 * Runs one suite as a child process and answers what a red test asks about it: did the process
 * finish, what did it exit with, and what totals did it print.
 */
function runSuite(entry) {
    const absolute = join(repoRoot, ...entry.file.split('/'));

    assert.ok(existsSync(absolute),
        'T-13 DoD 4 names `' + entry.file + '` as a suite that must stay green, and it is not on '
        + 'disk: "still green" cannot be said about a file that was renamed, moved or deleted. '
        + 'Expected it at ' + absolute);

    const started = Date.now();
    const child = spawnSync(process.execPath, [absolute], {
        cwd: repoRoot,
        encoding: 'utf8',
        timeout: SUITE_TIMEOUT_MS,
        maxBuffer: 32 * 1024 * 1024,
        env: { ...process.env, NO_COLOR: '1', FORCE_COLOR: '0' }
    });
    const output = ((child.stdout ?? '') + (child.stderr ?? '')).replace(ANSI_ESCAPE, '');

    return {
        ...entry,
        absolute,
        status: child.status,
        signal: child.signal,
        error: child.error,
        elapsedMs: Date.now() - started,
        output,
        totals: summary(output)
    };
}

test('the three suites of T-13 DoD 4 still run, and still pass every case they claim', () => {
    // Two of the three names are `case-01` in different folders; a copy-paste in the list above would
    // then run one file twice and quietly stop covering the other.
    assert.equal(new Set(NAMED_SUITES.map((one) => one.file)).size, NAMED_SUITES.length,
        'the three suites of T-13 DoD 4 are three different files; the list above names the same one '
        + 'more than once');

    // Every child runs before the first assertion, so that one broken suite does not hide the state
    // of the other two.
    const runs = NAMED_SUITES.map(runSuite);

    for (const run of runs) {
        const label = run.file + ' (' + run.cases + ' cases, ' + run.what + ')';

        // ---- 1. the process itself ------------------------------------------------------------------

        assert.ok(!run.error,
            'running `node ' + run.file + '` never completed: '
            + (run.error ? (run.error.code ?? '') + ' ' + run.error.message : '')
            + '. The suite is read from this checkout, so a module it cannot load, a missing fixture '
            + 'or a run longer than ' + SUITE_TIMEOUT_MS + ' ms is a red for T-13 DoD 4 by itself. '
            + 'Output tail:\n' + tail(run.output));

        assert.equal(run.signal, null,
            '`node ' + run.file + '` was killed by ' + run.signal + ' instead of finishing, so its '
            + 'totals are unknown. Output tail:\n' + tail(run.output));

        assert.equal(run.status, 0,
            '`node ' + run.file + '` exited ' + run.status + ', so this suite is no longer green '
            + 'after the `findHap` fix - T-13 DoD 4 requires all three to still pass. ' + label
            + '. Output tail:\n' + tail(run.output));

        // ---- 2. it really ran, and really passed, its cases -----------------------------------------

        assert.equal(run.totals.tests, run.cases,
            '`node ' + run.file + '` must print `\u2139 tests ' + run.cases + '` and printed '
            + (run.totals.tests === null ? 'no summary line at all' : '`\u2139 tests ' + run.totals.tests + '`')
            + '. A node process exits 0 after running zero cases, so an exit-code-only check would '
            + 'call an emptied suite "still green" (the same failure M2-plan \u00a73 R3 describes one '
            + 'directory over). Output tail:\n' + tail(run.output));

        assert.equal(run.totals.fail, 0,
            '`node ' + run.file + '` reports `\u2139 fail ' + run.totals.fail + '`; T-13 DoD 4 asks '
            + 'for no failure at all. ' + label + '. Output tail:\n' + tail(run.output));

        assert.equal(run.totals.pass, run.cases,
            '`node ' + run.file + '` reports `\u2139 pass ' + run.totals.pass + '` for ' + run.cases
            + ' cases: a case that is skipped, cancelled or still pending is not a case that passed, '
            + 'and the DoD says these cases are green, not merely counted. Output tail:\n'
            + tail(run.output));
    }

    console.log('T-13 DoD 4: '
        + runs.map((run) => run.file + ' -> ' + run.totals.pass + '/' + run.totals.tests
            + ' passed, ' + run.totals.fail + ' failed').join('; '));
});
