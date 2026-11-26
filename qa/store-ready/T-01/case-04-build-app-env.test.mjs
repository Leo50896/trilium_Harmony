// Case 04 - T-01 DoD item 2b (docs/tasks/tasks.md v11, `## T-01`, second DoD bullet) - priority 4.
//
// What it proves, in one line: the release build hands its child an environment whose `JAVA_HOME` is
// DevEco's JBR, whose `PATH` carries `%JAVA_HOME%\bin` after DevEco's node and hvigor directories and
// before the caller's `PATH`, and which is the same object `buildEnv` (build-hap.mjs) produces from
// the same resolved toolchain - no second opinion about where the toolchain lives.
//
// Traceability. The DoD says: "子进程环境里 `JAVA_HOME` 指向 DevEco 的 `jbr`，且 `PATH` 里含
// `%JAVA_HOME%\bin`（它排在 Node 与 hvigor 的目录之后、调用者 PATH 之前——断言是包含，不是「第一段」；
// `buildEnv` 一个字都不改）". That is three claims, asserted separately here so a red names the one
// that broke:
//
//   1. `JAVA_HOME` names `<DevEco>/jbr`: absolute, last segment `jbr`, and the directory is really there;
//   2. `PATH` *contains* `%JAVA_HOME%\bin` - not "is it first" - after the node and hvigor directories
//      and before the caller's `PATH`;
//   3. the child environment equals `buildEnv`'s own output, compared as whole objects.
//
// HOW THIS CASE CAN GO RED (each break was run on purpose, in a private `mkdtempSync` copy - see the
// run report; nothing was ever edited in this tree):
//   - move `env.PATH` in front of the JBR `bin` entry in `buildEnv` (build-hap.mjs:119-133): claim 2
//     fails on "before the caller's PATH" while claim 3 still passes. That is the point of keeping
//     them apart - the two commands can agree with each other and both be wrong;
//   - drop `join(toolchain.javaHome, 'bin')` from that array: claims 1, 2 and 3 all fail;
//   - set `JAVA_HOME` by hand inside `runHvigorApp` instead of taking `buildEnv`'s: claim 3 fails
//     while 1 and 2 still pass.
//
// Why this file does NOT assume the JBR is the first `PATH` segment: it is not, and the DoD says so.
// `buildEnv` assembles DevEco's node directory, then DevEco's hvigor directory, then `%JAVA_HOME%\bin`,
// then the caller's `PATH` (build-hap.mjs:119-133; tasks.md `## T-01` Inputs). `hvigorw.bat` starts a
// bare `node` and the signing step starts a bare `java`, so both lookups have to beat the caller's
// `PATH`; the JBR only has to beat whatever JDK that `PATH` would have offered.
//
// Different layer from the engineer's own `case-01-build-app-command.test.mjs`, on purpose (plan R6).
// That case checks the argv, that the JBR entry is present at all, and that the caller `PATH` is last.
// The two claims that exist only here are (a) the relative order node -> hvigor -> jbr, and (b) whole
// object equality with `buildEnv`'s output, which is what "`buildEnv` 一个字都不改" can be observed as.
//
// No build runs and no device is touched (qa/gaps.md G6/G23): `main` takes `probe` and `spawn` as
// arguments, so the child environment is a value to compare instead of a 40-second process to start.
//
// One fixture detail is load-bearing, and it is here so the next reader does not undo it: the `.app`
// is written by the fake `spawn` **during** the packaging call, never pre-placed. `main` photographs
// `build/outputs/default` before packaging and accepts only a package that is new, or whose size or
// mtime moved, since that picture (`appSnapshot` / `findAppSince`, build-app.mjs:302-322) - a
// pre-placed file is reported as "a package from an earlier build", and that answer is correct. This
// file measures the environment of the run the DoD describes, so its fixture must be a run that
// really produced something.
// What this file cannot prove: that a real `java` is really started from that directory, and that this
// machine's DevEco Studio is where `resolveToolchain` says. Those need the real build, and the task's
// evidence file carries them.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { basename, delimiter as pathDelimiter, dirname, isAbsolute, join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, '..', '..', '..');
const buildModule = (name) => join(repoRoot, 'compatibility', 'build', name);

/** The interpreter and the wrapper are named per platform; the layout around them is not. */
const NODE_EXE = process.platform === 'win32' ? 'node.exe' : 'node';
const HVIGORW = process.platform === 'win32' ? 'hvigorw.bat' : 'hvigorw';

/** Imports one of the modules, with a message that says what is missing instead of a loader stack. */
async function loadModule(name, why) {
    const path = buildModule(name);
    assert.ok(existsSync(path), path + ' does not exist: ' + why);
    return import(pathToFileURL(path).href);
}

async function loadBuild() {
    return {
        app: await loadModule('build-app.mjs', 'there is no one command from this checkout to a release `.app`'),
        hap: await loadModule('build-hap.mjs', '`buildEnv` is the assembled environment the DoD reuses unchanged'),
        toolchain: await loadModule('toolchain.mjs', '`resolveToolchain` is what turns the environment into four paths')
    };
}

/**
 * A DevEco Studio installation that exists on disk only inside a private temporary directory.
 *
 * The four paths are the four `resolveToolchain` asks about (`pathsFor`, toolchain.mjs:58-65). They
 * are created for real, so `existsSync(env.JAVA_HOME)` in the assertions below is a real filesystem
 * answer and not a second reading of the probe. `probe` answers from this set and nothing else, so a
 * branch that "finds" a path this fixture does not contain is a branch that invented it - and the
 * machine's own `FALLBACK_ROOTS` cannot answer for it either.
 */
function fakeDeveco() {
    const root = mkdtempSync(join(tmpdir(), 'qa-t01-env-deveco-'));
    const paths = {
        root,
        nodeBin: join(root, 'tools', 'node', NODE_EXE),
        nodeDir: join(root, 'tools', 'node'),
        hvigorwBin: join(root, 'tools', 'hvigor', 'bin', HVIGORW),
        hvigorBinDir: join(root, 'tools', 'hvigor', 'bin'),
        sdkHome: join(root, 'sdk'),
        javaHome: join(root, 'jbr'),
        jbrBin: join(root, 'jbr', 'bin'),
        callerFirst: join(root, 'caller-jdk', 'bin'),
        callerSecond: join(root, 'caller-other-tools')
    };

    for (const file of [paths.nodeBin, paths.hvigorwBin]) {
        mkdirSync(dirname(file), { recursive: true });
        writeFileSync(file, '');
    }
    for (const directory of [paths.sdkHome, paths.javaHome, paths.jbrBin, paths.callerFirst, paths.callerSecond]) {
        mkdirSync(directory, { recursive: true });
    }

    const existing = new Set([paths.nodeBin, paths.hvigorwBin, paths.sdkHome, paths.javaHome]);
    return { paths, probe: (candidate) => existing.has(candidate) };
}

/**
 * A checkout-shaped temporary directory: both output directories, and nothing in them.
 *
 * Empty on purpose. `main` photographs `build/outputs/default` before it starts the packaging step
 * (`appSnapshot`) and reports only a `.app` that was not in that picture, or whose size/mtime moved
 * since (`findAppSince`) - so a fixture that pre-places the package is a fixture describing the
 * *previous* build, and the run correctly answers "only a package from an earlier build is there,
 * and this run did not write it" (build-app.mjs:302-322). The package these tests measure is written
 * by the fake `spawn` below, at the moment the packaging step would have written it, which is exactly
 * what "this run produced it" means.
 */
function fakeCheckout() {
    const root = mkdtempSync(join(tmpdir(), 'qa-t01-env-checkout-'));
    const layout = {
        root,
        buildStandalone: join(root, 'compatibility', 'build', 'build-standalone.mjs'),
        hapDirectory: join(root, 'entry', 'build', 'default', 'outputs', 'default'),
        appDirectory: join(root, 'build', 'outputs', 'default')
    };
    mkdirSync(layout.hapDirectory, { recursive: true });
    mkdirSync(layout.appDirectory, { recursive: true });
    return { root, layout };
}

/** The names a finished `assembleApp` leaves behind: a signed package, and the HAP beside it. */
const APP_NAME = 'Trilium_Harmony_web-default-signed.app';
const HAP_NAME = 'entry-default-signed.hap';

/** One temporary toolchain plus one temporary checkout, both removed by `cleanup()`. */
function makeFixtures() {
    const deveco = fakeDeveco();
    const checkout = fakeCheckout();
    return {
        deveco,
        checkout,
        cleanup() {
            rmSync(deveco.paths.root, { recursive: true, force: true });
            rmSync(checkout.root, { recursive: true, force: true });
        }
    };
}

/**
 * A `spawn` that records every call, reports success, and writes the artifacts on the packaging call.
 *
 * The packaging step is recognised by what it starts: `runHvigorApp` starts the resolved wrapper,
 * while the bundle step starts DevEco's Node on `build-standalone.mjs` (build-app.mjs:194-235). So
 * the `.app` and the HAP appear at the moment a real hvigor would have written them - after `main`
 * took its snapshot, which is the only moment at which they are this run's. Recognising the step
 * this way asserts nothing about the argv; the argv is `case-03`'s subject, not this file's.
 */
function recordingSpawn({ layout, hvigorwBin }) {
    const calls = [];
    const spawn = (command, args, options) => {
        calls.push({ command, args, options: options ?? {} });
        const started = [command, ...args].join(' ');
        if (hvigorwBin !== undefined && started.includes(hvigorwBin)) {
            mkdirSync(layout.appDirectory, { recursive: true });
            mkdirSync(layout.hapDirectory, { recursive: true });
            writeFileSync(join(layout.appDirectory, APP_NAME), 'package bytes');
            writeFileSync(join(layout.hapDirectory, HAP_NAME), 'hap bytes');
        }
        return { status: 0, stdout: '', stderr: '', error: undefined };
    };
    return { calls, spawn };
}

/** Runs `main` with both sinks captured, so a failure message can be shown beside the assertion. */
function runMain(main, options) {
    const printed = [];
    const sink = (line) => { printed.push(String(line)); };
    const exitCode = main({ log: sink, warn: sink, ...options });
    return { exitCode, printed, text: printed.join('\n') };
}

/**
 * Claims 1 and 2 of this file, against one child environment.
 *
 * Kept as one function because both children of a default run are measured with it: the bundle step
 * and hvigor get the same assembled environment, and a case that checked only one of them would let
 * the other drift.
 */
function assertChildEnv(childEnv, { paths, callerPath }) {
    const entries = String(childEnv.PATH ?? '').split(pathDelimiter);

    // ---- claim 1: JAVA_HOME names DevEco's JBR ------------------------------------------------
    // Without it the signing step's bare `java` resolves to whatever JDK the caller's PATH offers,
    // and `PackageHap` answers `spawn java ENOENT` or signs with the wrong key.
    assert.equal(childEnv.JAVA_HOME, paths.javaHome,
        'JAVA_HOME names DevEco\'s JBR, not a system JDK and not the caller\'s: ' + childEnv.JAVA_HOME);
    assert.ok(isAbsolute(childEnv.JAVA_HOME),
        'JAVA_HOME is an absolute path, not a relative one that only works from one cwd: ' + childEnv.JAVA_HOME);
    assert.equal(basename(childEnv.JAVA_HOME), 'jbr',
        'the last segment is `jbr`, which is the directory DevEco ships the signing JDK in: ' + childEnv.JAVA_HOME);
    assert.ok(existsSync(childEnv.JAVA_HOME),
        'that directory exists on this machine, so the value is a place and not a guess: ' + childEnv.JAVA_HOME);

    // ---- claim 2: PATH *contains* %JAVA_HOME%\bin, in the right place -------------------------
    const jbrBin = join(childEnv.JAVA_HOME, 'bin');
    assert.equal(jbrBin, paths.jbrBin,
        'the entry is %JAVA_HOME%\\bin itself, so the two cannot drift apart from each other: ' + jbrBin);

    const jbrAt = entries.indexOf(jbrBin);
    assert.notEqual(jbrAt, -1,
        'PATH carries %JAVA_HOME%\\bin (the DoD asks for *containment*, not for the first segment): ' + childEnv.PATH);

    const nodeAt = entries.indexOf(paths.nodeDir);
    const hvigorAt = entries.indexOf(paths.hvigorBinDir);
    const callerAt = entries.indexOf(paths.callerFirst);
    assert.notEqual(nodeAt, -1, 'PATH still carries DevEco\'s node directory: ' + childEnv.PATH);
    assert.notEqual(hvigorAt, -1, 'PATH still carries DevEco\'s hvigor directory: ' + childEnv.PATH);
    assert.notEqual(callerAt, -1, 'the caller\'s PATH is kept, not replaced: ' + childEnv.PATH);

    assert.ok(jbrAt > nodeAt,
        'the JBR comes AFTER DevEco\'s node directory (DoD: "排在 Node 与 hvigor 的目录之后"); '
        + 'node at ' + nodeAt + ', jbr at ' + jbrAt + ': ' + childEnv.PATH);
    assert.ok(jbrAt > hvigorAt,
        'and after DevEco\'s hvigor directory; hvigor at ' + hvigorAt + ', jbr at ' + jbrAt + ': ' + childEnv.PATH);
    assert.ok(jbrAt < callerAt,
        'and BEFORE the caller\'s PATH - that is the whole reason the JBR is on PATH at all; caller starts at '
        + callerAt + ', jbr at ' + jbrAt + ': ' + childEnv.PATH);

    // The chain tasks.md pins in `## T-01` Inputs, and the one build-hap.mjs:119-133 documents: node ->
    // hvigor -> jbr -> caller. Swapping the first two is a real break: `hvigorw.bat` calls a bare
    // `node`, so an older Node on the caller's PATH would win over DevEco's own.
    assert.ok(nodeAt < hvigorAt,
        'DevEco\'s three directories are in the documented order node -> hvigor -> jbr; node at ' + nodeAt
        + ', hvigor at ' + hvigorAt + ': ' + childEnv.PATH);

    // The caller's PATH is kept whole, not narrowed to its first entry: dropping the rest silently
    // removes whatever else the caller needed to find (a proxy tool, a pnpm shim, a JDK they wanted).
    assert.ok(entries.includes(paths.callerSecond),
        'the caller\'s PATH survives in full, not just its first entry: ' + childEnv.PATH);
    assert.equal(entries[entries.length - 1], paths.callerSecond,
        'and it is still at the back, where an older Node or a different JDK cannot win: ' + childEnv.PATH);

    assert.equal(childEnv.DEVECO_SDK_HOME, paths.sdkHome,
        'DEVECO_SDK_HOME names <DevEco>/sdk, the variable hvigor reports as unreadable when it is absent: '
        + childEnv.DEVECO_SDK_HOME);

    return { entries, jbrAt, nodeAt, hvigorAt, callerAt };
}

// ---------------------------------------------------------------------------
// the seams this case stands on: what the task row's Outputs documents is really exported
// ---------------------------------------------------------------------------

test('the modules this case stands on exist and export what the task row documents', async () => {
    const { app, hap, toolchain } = await loadBuild();

    assert.equal(typeof app.main, 'function',
        'build-app.mjs exports `main({argv, env, probe, spawn, log, warn, layout})`, the seam the DoD names '
        + 'for judging this without a build');
    assert.equal(typeof hap.buildEnv, 'function',
        'build-hap.mjs exports `buildEnv(toolchain, env)`, the one assembled environment the DoD reuses unchanged');
    assert.equal(typeof toolchain.resolveToolchain, 'function',
        'toolchain.mjs exports `resolveToolchain(env, probe)`, what turns the caller environment into four paths');
});

// ---------------------------------------------------------------------------
// the run the DoD describes: one child, hvigor, and the environment it is started with
// ---------------------------------------------------------------------------

test('hvigor is started with the JBR in JAVA_HOME and %JAVA_HOME%\\bin on PATH, after node and hvigor', async () => {
    const { app } = await loadBuild();
    const { deveco, checkout, cleanup } = makeFixtures();
    const { paths } = deveco;
    const callerPath = [paths.callerFirst, paths.callerSecond].join(pathDelimiter);

    try {
        const { calls, spawn } = recordingSpawn({ layout: checkout.layout, hvigorwBin: paths.hvigorwBin });
        const { exitCode, text } = runMain(app.main, {
            argv: ['--skip-bundle'],
            env: { DEVECO_SDK_HOME: paths.sdkHome, PATH: callerPath },
            probe: deveco.probe,
            spawn,
            layout: checkout.layout
        });

        assert.equal(exitCode, 0, 'a run that produced a package is a success:\n' + text);
        assert.equal(calls.length, 1, '--skip-bundle leaves exactly one child, so there is no doubt which '
            + 'environment was measured:\n' + text);

        const childEnv = calls[0].options.env;
        assert.ok(childEnv !== undefined && childEnv !== null,
            'the child is started with an environment block at all:\n' + text);

        assertChildEnv(childEnv, { paths, callerPath });
    } finally {
        cleanup();
    }
});

// ---------------------------------------------------------------------------
// the same environment, as a value: `buildEnv`'s own output and nothing else
// ---------------------------------------------------------------------------

test('the child environment is buildEnv\'s output from the same toolchain, whole object', async () => {
    const { app, hap, toolchain } = await loadBuild();
    const { deveco, checkout, cleanup } = makeFixtures();
    const { paths } = deveco;
    const callerEnv = {
        DEVECO_SDK_HOME: paths.sdkHome,
        PATH: [paths.callerFirst, paths.callerSecond].join(pathDelimiter)
    };

    try {
        const resolved = toolchain.resolveToolchain(callerEnv, deveco.probe);
        assert.deepEqual(resolved.missing, [],
            'the fixture resolves cleanly, otherwise the comparison below would be about a half toolchain');
        assert.equal(resolved.root, resolve(paths.root),
            'and it resolved to this fixture\'s root, not to this machine\'s remembered DevEco path: ' + resolved.root);

        const expected = hap.buildEnv(resolved, callerEnv);
        // The three claims the DoD names, in the same terms it names them, before the whole-object
        // comparison - a deepEqual alone would not say *which* value moved.
        assert.equal(expected.JAVA_HOME, paths.javaHome,
            'buildEnv puts the resolved JBR in JAVA_HOME: ' + expected.JAVA_HOME);
        assert.ok(expected.PATH.split(pathDelimiter).includes(paths.jbrBin),
            'buildEnv puts %JAVA_HOME%\\bin on PATH: ' + expected.PATH);

        const { calls, spawn } = recordingSpawn({ layout: checkout.layout, hvigorwBin: paths.hvigorwBin });
        const { exitCode, text } = runMain(app.main, {
            argv: ['--skip-bundle'],
            env: callerEnv,
            probe: deveco.probe,
            spawn,
            layout: checkout.layout
        });

        assert.equal(exitCode, 0, 'a run that produced a package is a success:\n' + text);
        assert.equal(calls.length, 1, 'one child was started:\n' + text);

        const childEnv = calls[0].options.env;
        // This is claim 3, and it is the observable half of "`buildEnv` 一个字都不改": if this command
        // ever grew its own PATH assembly, both sides would still look plausible and this is the only
        // assertion that would notice.
        assert.deepEqual(childEnv, expected,
            'the environment handed to the child is exactly buildEnv\'s output from the same resolved '
            + 'toolchain - not a second opinion that happens to look similar');
        assert.equal(childEnv.JAVA_HOME, expected.JAVA_HOME,
            'JAVA_HOME is the same value buildEnv produced: ' + childEnv.JAVA_HOME + ' vs ' + expected.JAVA_HOME);
        assert.equal(childEnv.PATH, expected.PATH,
            'and PATH is the same string, not a re-assembly with the same entries in it:\n'
            + '  child:    ' + childEnv.PATH + '\n  buildEnv: ' + expected.PATH);

        // The caller's own variables survive the spread, which is what keeps a proxy setting or a
        // signing passphrase in the environment instead of silently dropping it.
        assert.equal(childEnv.DEVECO_SDK_HOME, paths.sdkHome, 'DEVECO_SDK_HOME survives and names the SDK: '
            + childEnv.DEVECO_SDK_HOME);
    } finally {
        cleanup();
    }
});

// ---------------------------------------------------------------------------
// both children, not just the last one: the bundle step gets the same environment
// ---------------------------------------------------------------------------

test('the default run gives the bundle step and hvigor the same right environment', async () => {
    const { app, hap, toolchain } = await loadBuild();
    const { deveco, checkout, cleanup } = makeFixtures();
    const { paths } = deveco;
    const callerPath = [paths.callerFirst, paths.callerSecond].join(pathDelimiter);
    const callerEnv = { DEVECO_SDK_HOME: paths.sdkHome, PATH: callerPath };

    try {
        const expected = hap.buildEnv(toolchain.resolveToolchain(callerEnv, deveco.probe), callerEnv);
        const { calls, spawn } = recordingSpawn({ layout: checkout.layout, hvigorwBin: paths.hvigorwBin });
        const { exitCode, text } = runMain(app.main, {
            argv: [],
            env: callerEnv,
            probe: deveco.probe,
            spawn,
            layout: checkout.layout
        });

        assert.equal(exitCode, 0, 'the default run is a success:\n' + text);
        assert.equal(calls.length, 2, 'the bundle step and then hvigor, and no third child to wonder about:\n' + text);

        // Both of them, because `runBundleStep` builds its environment separately from `runHvigorApp`
        // (build-app.mjs:151-164 vs :123-140). A patch to one of the two is exactly the shape this
        // case exists to catch, and measuring only hvigor would miss it.
        for (const [index, call] of calls.entries()) {
            const label = index === 0 ? 'the bundle step' : 'hvigor';
            const childEnv = call.options.env;
            assertChildEnv(childEnv, { paths, callerPath });
            assert.deepEqual(childEnv, expected,
                label + ' gets exactly buildEnv\'s output - the two steps must not disagree about where the '
                + 'toolchain is, because that is two diagnoses for one failure');
        }
    } finally {
        cleanup();
    }
});
