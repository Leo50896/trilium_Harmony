// T-01 **DoD item 1**, the half its three closing lines carry: the `.app` the command names is a file this
// run produced - not whatever the output directory already held when the run started.
//
// Traceability: `docs/tasks/tasks.md` v11 `## T-01`, **DoD item 1** ("one command from the repository root
// succeeds (exit 0), and the `.app` path and the lower-case sha256 can be copied out of its output"), read
// together with the case list `T-01-plan.md` **§5 case 06** and its assumption **A5**. This case is number 06
// of that list. The exported names it drives are the task row's **Outputs**:
// `findApp(directory) -> string | null`, `main({argv, env, probe, spawn, log, warn, layout}) -> number`, and
// `repositoryLayout(root)` - no name in this file is guessed.
//
// What this case proves, in one line: the artifact finder answers `null` for a directory that holds only a
// `.hap`, and neither a failed run nor a run that reports success while writing nothing ever puts
// `build-app: APP <a .app this run did not write>` on the output.
//
// Why each half is here:
//
//   * A run that wrote no `.app` and still names one is the "uploaded yesterday's package" accident: the path
//     is real, the sha256 is real, the digest is copied into the evidence file, and the store receives a
//     package from an earlier build. `findApp`'s own doc comment says "the `.app` the run produced, or
//     `null`"; this case asks whether that sentence is true.
//   * The `.hap`-only half keeps the two finders apart. `findHap` (`build-hap.mjs:384`) matches `*.hap`, so a
//     `findApp` that merely reused it would answer a HAP here - and the next line of output would name a HAP
//     as the store package, which is the file AGC cannot take.
//
// A5 is recorded in the plan as CONTESTED: if the implementation chooses "the newest `.app` in the directory",
// this case goes red, and the PM decides whether that reading is acceptable by changing the pass condition -
// not this file. Nothing here is loosened to make a green.
//
// A deliberate detail: in the two `main()` scenarios the output directory holds a `.hap` as well as the stale
// `.app`. Without it, `main` stops at "no HAP is beside it" and returns 1 *before* it looks at the `.app`, so
// the "no APP line" assertion would be satisfied by a branch that never examined the package - a green that
// proves nothing. With the `.hap` in place, the only way to decline to name the stale `.app` is to know it
// was not written by this run.
//
// No build, no device, no project state is touched: `spawn` is a fake that records its call and writes no
// file, `probe` answers from a constant, and the whole tree the command is pointed at is written by this case
// inside `mkdtempSync(os.tmpdir())` and deleted in a `finally` (qa/gaps.md G6 keeps builds out of the suite).
//
// `T01_BUILD_APP_MODULE` exists for one purpose: the throwaway-copy run that shows this file going red. Point
// it at a COPY of `build-app.mjs` (with `build-hap.mjs` and `toolchain.mjs` beside it) that has been broken on
// purpose, and read through that copy - never write through it. With the variable unset this case reads
// `compatibility/build/build-app.mjs`, which is the only thing the suite ever runs against.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const DEFAULT_MODULE = new URL('../../../compatibility/build/build-app.mjs', import.meta.url);
const OVERRIDE = process.env.T01_BUILD_APP_MODULE;
const MODULE_URL = OVERRIDE === undefined || OVERRIDE === ''
    ? DEFAULT_MODULE
    : pathToFileURL(resolve(OVERRIDE));

const buildApp = await import(MODULE_URL.href);
const { findApp, main, repositoryLayout } = buildApp;

/** The name `assembleApp` gives the package this repository ships; `findApp` prefers a `signed.app`. */
const STALE_APP = 'Trilium_Harmony_web-default-signed.app';

/** The HAP `assembleApp` leaves beside the package - the file the device installs. */
const HAP = 'entry-default-signed.hap';

/** The bytes the case writes before the run. Never equal to anything the fake `spawn` writes: it writes
 *  nothing at all, which is the whole point of the fixture. */
const STALE_BYTES = 'stale package from an earlier run - written by the case, not by this run\n';
const HAP_BYTES = 'signed hap from the same tree - written by the case\n';

/** A stack trace is what ADR 0015 forbids here: the reader has a build to finish, not a bug to report. */
const STACK_LINE = /^\s+at\s+\S+/m;

/** The line the command may print only when it has a package it is willing to name. */
const APP_LINE = /^build-app: APP\b/m;

/**
 * A private folder for one test, deleted even when the test throws.
 *
 * `mkdtempSync` is `mktemp -d`: the name cannot be guessed and the mode keeps other users out. It holds only
 * files this case writes, so nothing from this repository - and no credential - is ever copied into it.
 */
async function withSandbox(body) {
    const sandbox = mkdtempSync(join(tmpdir(), 'T-01-case06-'));
    if (sandbox === undefined || sandbox === '') {
        throw new Error('mkdtempSync returned an empty path; every path below would point at the wrong place');
    }
    try {
        return await body(sandbox);
    } finally {
        // The one path mkdtemp printed, and nothing else - never a wildcard.
        rmSync(sandbox, { recursive: true, force: true });
    }
}

/** Both log sinks, collected instead of printed, so the assertions can read what the run said. */
function collector() {
    const lines = [];
    return { lines, sink: (message) => { lines.push(String(message)); } };
}

/** A `spawn` that records its call, answers `status`, and writes no file - a run that produces nothing. */
function recordingSpawn(status) {
    const calls = [];
    const spawn = (command, args, options) => {
        calls.push({ command, args: [...args], options });
        return { status, stdout: '', stderr: '' };
    };
    return { spawn, calls };
}

/**
 * The tree the command is pointed at, built with the module's own `repositoryLayout`, so the directories are
 * the ones the command would really use and not a second copy of them typed here.
 *
 * `app` is placed *before* the run and must not have been written by it; `hap` is placed for the reason in
 * the header - so that the "no HAP beside it" branch cannot be what makes a "no APP line" assertion green.
 */
function makeTree(root, { app = null, hap = null } = {}) {
    const layout = repositoryLayout(root);
    mkdirSync(layout.appDirectory, { recursive: true });
    mkdirSync(layout.hapDirectory, { recursive: true });
    const placed = {};
    if (app !== null) {
        placed.app = join(layout.appDirectory, app);
        writeFileSync(placed.app, STALE_BYTES);
    }
    if (hap !== null) {
        placed.hap = join(layout.hapDirectory, hap);
        writeFileSync(placed.hap, HAP_BYTES);
    }
    return { layout, placed };
}

/**
 * The environment block a machine with DevEco Studio installed would hand in.
 *
 * `DEVECO_SDK_HOME` is the branch of `resolveToolchain` a person can control, and `probe` answering "yes"
 * for everything keeps the toolchain resolution out of this case: its own DoD item (2b/2c) is judged by the
 * case that owns it, and a missing-toolchain run would return 1 before the package is looked at - which is
 * exactly the branch this case must not be judged by.
 */
function machineWithDevEco(sandbox) {
    return {
        env: { DEVECO_SDK_HOME: join(sandbox, 'DevEco Studio', 'sdk'), PATH: process.env.PATH ?? '' },
        probe: () => true
    };
}

// ---------------------------------------------------------------------------------------------------
// 1. The finder does not answer with a `.hap`. T-01 DoD item 1, case 06 (a).
// ---------------------------------------------------------------------------------------------------

test('T-01 DoD 1: findApp returns nothing when the directory holds only a .hap', async () => {
    assert.equal(typeof findApp, 'function',
        'compatibility/build/build-app.mjs must export findApp(directory) - it is one of the three names ' +
        'T-01 Outputs pins, and the closing three lines of the command are built from what it answers');

    await withSandbox(async (sandbox) => {
        const directory = join(sandbox, 'only-hap');
        mkdirSync(directory, { recursive: true });
        writeFileSync(join(directory, 'entry-default.hap'), HAP_BYTES);

        // The fixture really is "a .hap is here": a finder that answered `null` because the directory was
        // empty or missing would pass the assertion below while proving the opposite.
        assert.deepEqual(readdirSync(directory), ['entry-default.hap'],
            'the fixture directory does not hold exactly one `entry-default.hap`, so the assertion below ' +
            'would be about a different directory - path: ' + directory);

        const found = findApp(directory);
        assert.equal(found === null || found === undefined, true,
            'findApp answered ' + JSON.stringify(found) + ' for a directory holding only a `.hap` (' +
            directory + '). This is the artifact finder, and the only file it may name is the `.app` the ' +
            'store receives; answering with a HAP is findHap\'s behaviour (build-hap.mjs:384) under ' +
            'findApp\'s name, and the `build-app: APP` line that follows would hand AGC a file AGC cannot ' +
            'take. T-01 Outputs: "findApp(directory) -> string | null"');

        // The same answer for a checkout that has never been packaged, which is what a first run looks like.
        // Its own doc comment says so; a finder that threw here would turn a first run into a stack trace.
        const absent = join(sandbox, 'never-packaged');
        const fromAbsent = findApp(absent);
        assert.equal(fromAbsent === null || fromAbsent === undefined, true,
            'findApp threw or answered ' + JSON.stringify(fromAbsent) + ' for a directory that does not ' +
            'exist (' + absent + '), where the documented answer is `null`: a checkout that has never been ' +
            'packaged is a first run, not a defect to report as a stack trace');
    });
});

// ---------------------------------------------------------------------------------------------------
// 2. A failed build never reports the package already lying there. T-01 DoD item 1, case 06 (b), first half.
// ---------------------------------------------------------------------------------------------------

test('T-01 DoD 1: a build that exits non-zero never names the .app already lying in the output directory',
    async (t) => {
        await withSandbox(async (sandbox) => {
            const root = join(sandbox, 'failed-run');
            const { layout, placed } = makeTree(root, { app: STALE_APP, hap: HAP });
            const { spawn, calls } = recordingSpawn(1);
            const log = collector();
            const warn = collector();
            const machine = machineWithDevEco(sandbox);

            const code = main({
                argv: ['--skip-bundle'],
                env: machine.env,
                probe: machine.probe,
                spawn,
                log: log.sink,
                warn: warn.sink,
                layout
            });

            const text = [...log.lines, ...warn.lines].join('\n');
            t.diagnostic('exit code: ' + code);
            for (const line of [...log.lines, ...warn.lines]) {
                t.diagnostic('  ' + line);
            }

            assert.equal(calls.length, 1,
                'the run started ' + calls.length + ' child process(es), not exactly one. With ' +
                '`--skip-bundle` the only step that may spawn is hvigor, so this is how the fixture knows ' +
                'the run reached the packaging step at all instead of stopping earlier for another reason');

            assert.equal(APP_LINE.test(text), false,
                'a build that exited non-zero still printed a `build-app: APP` line, so the run reported a ' +
                'package it did not produce. The file the line would name (' + placed.app + ') was placed ' +
                'before the run started and the fake `spawn` never wrote it: naming it is how an old package ' +
                'reaches the evidence file and then the store.\n    output:\n' + text);

            assert.equal(text.includes(placed.app), false,
                'the output of a failed run names the stale package path (' + placed.app + ') anywhere at ' +
                'all, not only on a `build-app: APP` line.\n    output:\n' + text);

            assert.equal(code !== 0, true,
                'a build that exited non-zero returned ' + code + ', and this module documents "Exit code 0 = ' +
                'package written, 1 = it was not". A 0 here tells a scripted caller the release package exists');

            assert.equal(warn.lines.some((line) => /hvigor|no package/i.test(line)), true,
                'nothing in the failure output says why the run stopped; ADR 0015 requires a readable failure ' +
                'report, not silence.\n    output:\n' + text);

            assert.equal(STACK_LINE.test(text), false,
                'the failure output carries a stack trace. ADR 0015: a trace is for a bug in this file, and ' +
                'everything a person can act on is one printed line.\n    output:\n' + text);
        });
    });

// ---------------------------------------------------------------------------------------------------
// 3. A run that claims success while writing nothing. T-01 DoD item 1, case 06 (b), the strict half.
// ---------------------------------------------------------------------------------------------------

test('T-01 DoD 1: a run that reports success but writes nothing does not name the .app already lying there',
    async (t) => {
        await withSandbox(async (sandbox) => {
            const root = join(sandbox, 'empty-success');
            const { layout, placed } = makeTree(root, { app: STALE_APP, hap: HAP });
            const { spawn, calls } = recordingSpawn(0);
            const log = collector();
            const warn = collector();
            const machine = machineWithDevEco(sandbox);

            const code = main({
                argv: ['--skip-bundle'],
                env: machine.env,
                probe: machine.probe,
                spawn,
                log: log.sink,
                warn: warn.sink,
                layout
            });

            const text = [...log.lines, ...warn.lines].join('\n');
            t.diagnostic('exit code: ' + code);
            for (const line of [...log.lines, ...warn.lines]) {
                t.diagnostic('  ' + line);
            }

            // The fixture's own truth: this run wrote nothing, so the package in the directory is the one the
            // case put there. If the bytes had changed, the fake `spawn` would have written a file and the
            // assertion below would be about a run that did produce a package.
            assert.equal(readFileSync(placed.app, 'utf8'), STALE_BYTES,
                'the stale package is no longer the bytes this case wrote, so the run did produce a file and ' +
                'the assertions below would be judging a different scenario: ' + placed.app);

            assert.equal(calls.length, 1,
                'the run started ' + calls.length + ' child process(es), not exactly one, so it did not reach ' +
                'the packaging step the way this fixture intends');

            const offending = [...log.lines, ...warn.lines].find((line) => APP_LINE.test(line));
            assert.equal(APP_LINE.test(text), false,
                'a run that wrote no `.app` printed a `build-app: APP` line anyway: "' + (offending ?? '') +
                '". The file it names (' + placed.app + ') was placed before the run started and the fake ' +
                '`spawn` never wrote it, so the line reports an artifact from an earlier build as this run\'s ' +
                'product - the "uploaded yesterday\'s package" accident. `findApp` cannot tell an artifact this ' +
                'run produced from one that was already in the directory, and its doc comment claims it can ' +
                '("the `.app` the run produced, or `null`"). T-01-plan.md §5 case 06 with assumption A5 ' +
                'records this reading as the PM\'s to confirm or change; this case does not weaken it.\n' +
                '    output:\n' + text);

            assert.equal(code !== 0, true,
                'the run returned ' + code + ' for a package it did not produce, while this module documents ' +
                '"Exit code 0 = package written, 1 = it was not". A scripted caller reads 0 as "the release ' +
                'package is in build/outputs/default" and copies the stale file.\n    output:\n' + text);

            assert.equal(text.includes(placed.app), false,
                'the output names the stale package path (' + placed.app + ') anywhere at all.\n' +
                '    output:\n' + text);

            assert.equal(STACK_LINE.test(text), false,
                'the output carries a stack trace where ADR 0015 asks for one readable line.\n' +
                '    output:\n' + text);
        });
    });
