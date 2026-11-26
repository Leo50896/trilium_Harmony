// Task: T-05 — one build command: what a machine without the toolchain is told.
// Traceability: M0 plan case C-25 -> T-05 DoD item 4 (`docs/tasks/tasks.md` v11: "缺环境时退出码 1、
//   一次报全部缺失、无栈回溯"), and ADR 0005 v3 §"选项 A" bullet 2 ("缺什么就打印那一条的修复命令
//   …一次报全部缺失，然后退出码 1，不许出现 Node 栈回溯").
// It proves: with the environment this machine would give the command stripped away, the command
//   still ends in exit code 1 with no `at ` stack frame anywhere in its output; and when the run
//   cannot find a toolchain at all, the same `main()` the CLI calls names all three missing pieces
//   in one report, each followed by one line that can be pasted, before it stops.
//
// Two things this file is careful about, because both are easy to get wrong here:
//
//   - This machine's `FALLBACK_ROOTS` really does find DevEco Studio (ADR 0005: the last entry is
//     this machine's memory of where it lives), so "no toolchain" is NOT reachable by clearing
//     `PATH` alone - clearing `PATH` is followed by a real hvigor build, minutes of it, inside the
//     shared suite, which `qa/gaps.md` G6 forbids. The real command is therefore run with the
//     environment emptied and `ComSpec` pointing nowhere: the wrapper's own diagnosis is still the
//     real one, but the first external program cannot start, so the run stops in a second. Both
//     outcomes ADR 0005 allows are accepted and both are judged: the missing report, or the
//     fallback answering out loud. Whichever one happens is printed in this case's output.
//   - The missing report itself is asserted one level down, through `main({ env, probe })` - the
//     function the CLI is a four-line wrapper around - because that is the only way to reach it on
//     a machine that has DevEco Studio installed at the known path.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, '..', '..');
const buildHapPath = join(repoRoot, 'compatibility', 'build', 'build-hap.mjs');
const buildHapRelative = join('compatibility', 'build', 'build-hap.mjs');

/** A stack frame, the thing ADR 0005 says must never appear: `    at foo (file:1:2)`. */
const STACK_FRAME = /(^|\n)\s+at\s+\S/;
/** The three names the missing report is required to carry, in the order a person fixes them. */
const MISSING_NAMES = ['sdkHome', 'hvigorwBin', 'javaHome'];

/** Everything the command prints, both streams, with the two halves kept apart for the assertions. */
function describeRun(run) {
    return JSON.stringify({
        status: run.status,
        signal: run.signal ?? null,
        error: run.error === undefined ? null : String(run.error.message ?? run.error),
        stdout: run.stdout,
        stderr: run.stderr
    }, null, 2);
}

test('T-05 DoD 4: the real command, with this machine\'s environment stripped, exits 1 and prints no stack frame', (t) => {
    // `env` is given in full, so nothing of this machine leaks in: no PATH, no DEVECO_SDK_HOME.
    // `ComSpec` points at a path that cannot exist, so the wrapper's command interpreter is not
    // found and the run stops where the environment stops it - no build, no device, no waiting.
    const strippedEnv = { ComSpec: join(repoRoot, 'qa', 'T-05', '__no_such_interpreter__.exe') };

    const run = spawnSync(process.execPath, [buildHapRelative, '--skip-bundle'], {
        cwd: repoRoot,
        env: strippedEnv,
        encoding: 'utf8',
        timeout: 60000,
        maxBuffer: 16 * 1024 * 1024
    });

    t.diagnostic('--- the command, with the environment stripped ---');
    t.diagnostic(describeRun(run));

    assert.equal(run.signal, null,
        'the run had to be killed after 60 s, which means it began a real build inside the shared suite '
        + '(qa/gaps.md G6). Output: ' + describeRun(run));
    assert.equal(run.error, undefined, 'the command could not be started at all: ' + describeRun(run));
    assert.equal(run.status, 1,
        'a run that cannot find what it needs exits 1, not 0 and not by crashing: ' + describeRun(run));

    const stdout = run.stdout ?? '';
    const stderr = run.stderr ?? '';
    const both = stdout + stderr;

    assert.equal(STACK_FRAME.test(both), false,
        'ADR 0005: no Node stack trace, ever - the reader has an installation to finish, not a bug to file: '
        + JSON.stringify(both.match(STACK_FRAME)?.[0] ?? ''));
    assert.equal(/node:internal/.test(both), false, 'a stack trace tail in the output: ' + describeRun(run));

    // ADR 0005 allows exactly two honest outcomes on a machine like this one, and the case judges
    // whichever happened instead of pretending the other one is the only correct one.
    const reportedMissing = both.includes('cannot run the build yet');
    const tookFallback = both.includes('is at the known path');
    assert.equal(reportedMissing !== tookFallback, true,
        'the run must either report the missing pieces or say it used the known path - not neither, and not both: '
        + describeRun(run));

    if (reportedMissing) {
        // Branch 1: no installation anywhere. All three pieces, in one report, on stderr.
        for (const name of MISSING_NAMES) {
            assert.ok(stderr.includes(name),
                'the report names ' + name + ' on stderr, so a caller can read one stream: ' + describeRun(run));
        }
        assert.ok(/3 piece\(s\) are missing/.test(stderr),
            'the report says how many pieces it is about to list, in one report: ' + stderr);
        assert.ok(stderr.includes('node compatibility/build/build-hap.mjs'),
            'the report ends by saying which command to run again after the fix: ' + stderr);
        t.diagnostic('leg taken: the missing report');
    } else {
        // Branch 2: `FALLBACK_ROOTS` answered. ADR 0005's second rule for it - say so out loud, and
        // tell the reader to set DEVECO_SDK_HOME instead, so a path that is right on one machine does
        // not quietly become the default.
        const note = stdout.split(/\r?\n/).find((line) => line.includes('is at the known path'));
        assert.ok(note !== undefined, 'the fallback note is one line of stdout: ' + describeRun(run));
        assert.match(note, /DevEco Studio/, 'the note names the root that answered: ' + note);
        assert.ok(note.includes('set DEVECO_SDK_HOME='), 'the note says which variable to set instead: ' + note);
        assert.ok(note.includes('sdk'), 'the note names the sdk directory, which is what DEVECO_SDK_HOME wants: ' + note);
        // ...and then it still had to stop, because nothing else about this environment can run.
        assert.equal(/^build-hap: HAP\s/m.test(both), false,
            'a HAP was produced, so the run built; the shared suite may not build (qa/gaps.md G6): ' + describeRun(run));
        t.diagnostic('leg taken: the fallback answered, and said so');
    }

    // Whichever branch: the toolchain report is one report, not the first failure of several.
    assert.equal(/build-hap: .* missing/.test(both), reportedMissing,
        'the only "missing" wording allowed here is the one report: ' + describeRun(run));
});

test('T-05 DoD 4: the missing branch names all three pieces at once, each with a line that can be pasted', async () => {
    assert.ok(buildHapPath.endsWith('.mjs'), 'the build command is a Node program: ' + buildHapPath);
    const { main, repositoryLayout } = await import(pathToFileURL(buildHapPath).href);

    const logged = [];
    const warned = [];
    let started = 0;
    const spawn = () => {
        started++;
        return { status: 0, stdout: '', stderr: '' };
    };

    // `env` is empty and `probe` says no to everything: a machine that has never had DevEco Studio.
    const code = main({
        argv: [],
        env: {},
        probe: () => false,
        spawn,
        log: (line) => logged.push(line),
        warn: (line) => warned.push(line),
        layout: repositoryLayout(repoRoot)
    });

    const stderr = warned.join('\n');
    assert.equal(code, 1, 'the command reports failure as exit code 1, never as a thrown error: ' + stderr);
    assert.equal(started, 0,
        'nothing is started when the toolchain is unknown - no fetch, no pnpm, no hvigor: ' + stderr);
    assert.equal(logged.length, 0, 'stdout stays empty, so the whole diagnosis is on one stream: ' + logged.join(' | '));

    const lines = warned;
    assert.equal(lines[0], 'build-hap: this machine cannot run the build yet.',
        'the report opens by saying what kind of message this is: ' + stderr);
    assert.match(lines[1], /^build-hap: 3 piece\(s\) are missing; each line below fixes one of them, in order:$/,
        'it says up front how many pieces there are, so nothing is reported later: ' + stderr);

    // Each piece is one numbered line, and the line under it is the repair command for that piece.
    const itemLines = lines.filter((line) => /^  \[\d\] /.test(line));
    assert.deepEqual(itemLines.map((line) => /^  \[\d\] (\w+) - /.exec(line)?.[1]), MISSING_NAMES,
        'all three pieces are listed once, in the order they are fixed (ADR 0005); listed: ' + JSON.stringify(itemLines));

    for (const [index, name] of MISSING_NAMES.entries()) {
        const position = lines.findIndex((line) => new RegExp('^  \\[' + (index + 1) + '\\] ' + name + ' - ').test(line));
        assert.notEqual(position, -1, 'piece ' + name + ' is listed at position ' + (index + 1) + ': ' + stderr);
        const hint = lines[position + 1] ?? '';
        const shellPrefix = process.platform === 'win32' ? /^\s+\$env:[A-Za-z_]+ = '/ : /^\s+export [A-Za-z_]+='/;
        assert.match(hint, shellPrefix,
            'the line under ' + name + ' is a command that can be pasted into this shell, not prose: ' + JSON.stringify(hint));
        assert.equal(hint.includes(name), false,
            'the repair line is a command, not a restatement of the missing name: ' + JSON.stringify(hint));
    }

    assert.ok(lines[lines.length - 1].includes('node compatibility/build/build-hap.mjs'),
        'the report closes with the command to run again, which is the same one command: ' + stderr);
    assert.equal(STACK_FRAME.test(stderr), false, 'no stack frame in the report: ' + stderr);
});
