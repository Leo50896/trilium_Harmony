// Case T-05 - one build command: where the toolchain comes from, and what runs once it is known.
//
// Why this case exists. PRD R5 asks for "one build command from the current checkout to a HAP,
// setting its own environment and saying what to fix when the environment is missing". Reaching
// that takes three traps this machine already fell into (ADR 0005 "背景"): Node 24 is not on
// PATH, `DEVECO_SDK_HOME` unset makes hvigor fail with a message nobody can act on, and a stale
// hvigor daemon keeps working with an old environment (`--no-daemon`). All three live in code
// here, so that they stop living in somebody's memory.
//
// Two halves, and this file proves both without ever running a build (qa/gaps.md G6 forbids a
// minute-long build inside the shared suite):
//
//  - `toolchain.mjs` is a pure function `resolveToolchain(env, probe)`. `env` is a plain object
//    and `probe` is the existence test, both injected, so "DEVECO_SDK_HOME points at a root",
//    "PATH has a hvigorw", "only the fallback is left" and "nothing at all" are four cheap
//    branches to assert. The discovery order is the point: `DEVECO_SDK_HOME` -> `hvigorw` on
//    PATH -> `FALLBACK_ROOTS`, and there is no `DEVECO_HOME` branch at all (ADR 0005).
//  - `build-hap.mjs` takes `spawn` as an argument, so the command line and the environment it
//    hands hvigor can be asserted on a fake spawn instead of on a two-minute build.
//
// What this file deliberately does NOT prove: that the fallback path exists on this machine (only
// a real run can show that - the task's DoD has one), and that the built HAP is installable.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { delimiter as pathDelimiter, dirname, join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, '..', '..');
const toolchainPath = join(repoRoot, 'compatibility', 'build', 'toolchain.mjs');
const buildHapPath = join(repoRoot, 'compatibility', 'build', 'build-hap.mjs');

/** The two executable names differ by platform; everything else in the layout does not. */
const NODE_EXE = process.platform === 'win32' ? 'node.exe' : 'node';
const HVIGORW = process.platform === 'win32' ? 'hvigorw.bat' : 'hvigorw';

/**
 * A DevEco Studio installation that exists only in this file's imagination: a root, and under it
 * the four things the build needs. `probe` is fed from this set, so a branch that "finds" a path
 * this fixture does not contain is a branch that invented it.
 */
function fakeInstall(root) {
    const paths = {
        nodeBin: join(root, 'tools', 'node', NODE_EXE),
        hvigorwBin: join(root, 'tools', 'hvigor', 'bin', HVIGORW),
        sdkHome: join(root, 'sdk'),
        javaHome: join(root, 'jbr'),
        jbrBin: join(root, 'jbr', 'bin'),
        hvigorBin: join(root, 'tools', 'hvigor', 'bin'),
        nodeDir: join(root, 'tools', 'node')
    };
    const existing = new Set([paths.nodeBin, paths.hvigorwBin, paths.sdkHome, paths.javaHome, paths.jbrBin]);
    return { root, paths, probe: (candidate) => existing.has(candidate) };
}

async function loadToolchain() {
    assert.ok(existsSync(toolchainPath),
        'compatibility/build/toolchain.mjs does not exist: nothing resolves the toolchain yet');
    return import(pathToFileURL(toolchainPath).href);
}

// ---------------------------------------------------------------------------
// DEVECO_SDK_HOME: the branch a person is told to set
// ---------------------------------------------------------------------------

test('DEVECO_SDK_HOME naming a root resolves all four paths under it', async () => {
    const { resolveToolchain } = await loadToolchain();
    const install = fakeInstall(join(repoRoot, 'fake-deveco-root'));

    const result = resolveToolchain({ DEVECO_SDK_HOME: install.paths.sdkHome }, install.probe);

    assert.equal(result.nodeBin, install.paths.nodeBin, 'nodeBin is <root>/tools/node/' + NODE_EXE);
    assert.equal(result.hvigorwBin, install.paths.hvigorwBin, 'hvigorwBin is <root>/tools/hvigor/bin/' + HVIGORW);
    assert.equal(result.sdkHome, install.paths.sdkHome, 'sdkHome is the DEVECO_SDK_HOME value');
    assert.equal(result.javaHome, install.paths.javaHome, 'javaHome is <root>/jbr');
    assert.deepEqual(result.missing, [], 'a complete install has nothing missing');
    assert.deepEqual(result.hints, [], 'nothing missing means no repair command to print');
    assert.equal(result.source, 'DEVECO_SDK_HOME', 'the resolution says which branch found it');
});

// ---------------------------------------------------------------------------
// nothing at all: name every missing piece once, with a line a reader can copy
// ---------------------------------------------------------------------------

test('an empty environment with nothing on disk names three pieces and one repair line each', async () => {
    const { resolveToolchain } = await loadToolchain();

    // `probe` says no to everything: no DEVECO_SDK_HOME, no hvigorw on PATH, no fallback root.
    // That is a machine that has never had DevEco Studio on it.
    const result = resolveToolchain({}, () => false);

    assert.deepEqual(result.missing, ['sdkHome', 'hvigorwBin', 'javaHome'],
        'the three things that stop a build are named, in the order a person fixes them (ADR 0005)');
    assert.equal(result.hints.length, result.missing.length,
        'missing[] and hints[] are one for one: ' + JSON.stringify(result.hints));
    for (const hint of result.hints) {
        assert.equal(typeof hint, 'string');
        assert.ok(hint.length > 0, 'every hint is a line, not an empty string');
        // Copyable means: no template the reader has to fill in, and a path they can see.
        assert.doesNotMatch(hint, /[<>]/, 'a hint carries no placeholder to fill in, got ' + hint);
        assert.match(hint, /(DEVECO_SDK_HOME|PATH)/, 'a hint sets an environment variable, got ' + hint);
    }
    assert.match(result.hints[0], /DEVECO_SDK_HOME/, 'the first missing piece is the SDK, fixed by DEVECO_SDK_HOME: '
        + result.hints[0]);
    assert.match(result.hints[1], /hvigor/, 'the second missing piece is hvigorw: ' + result.hints[1]);
    assert.match(result.hints[2], /jbr/, 'the third missing piece is the JBR: ' + result.hints[2]);
    assert.ok(result.nodeBin !== null, 'the interpreter running this file is always there (no second guess needed)');
});

// ---------------------------------------------------------------------------
// the discovery order: DEVECO_SDK_HOME -> hvigorw on PATH -> FALLBACK_ROOTS
// ---------------------------------------------------------------------------

test('a hvigorw on PATH is the second branch, and the root is derived from where it sits', async () => {
    const { resolveToolchain } = await loadToolchain();
    const install = fakeInstall(join(repoRoot, 'fake-on-path'));
    const elsewhere = join(repoRoot, 'fake-not-here');

    const result = resolveToolchain(
        { PATH: [install.paths.hvigorBin, elsewhere].join(pathDelimiter) },
        install.probe
    );

    assert.equal(result.source, 'PATH', 'the wrapper was found on PATH, which is the second branch');
    assert.equal(result.root, install.root, 'the install root is three directories above tools/hvigor/bin');
    assert.equal(result.hvigorwBin, install.paths.hvigorwBin, 'the wrapper that was found is the one used');
    assert.equal(result.sdkHome, install.paths.sdkHome, 'the SDK is taken from the root it belongs to');
    assert.equal(result.javaHome, install.paths.javaHome, 'the JBR is taken from the same root');
    assert.deepEqual(result.missing, [], 'nothing is missing once a root is known');
});

test('the known install path answers only when the first two branches failed, and it says so', async () => {
    const { resolveToolchain, FALLBACK_ROOTS } = await loadToolchain();
    assert.ok(Array.isArray(FALLBACK_ROOTS) && FALLBACK_ROOTS.length > 0,
        'the last branch is a named list of known roots (ADR 0005), not an inline literal');

    // Only the fallback root exists: no DEVECO_SDK_HOME, no hvigorw anywhere on PATH.
    const install = fakeInstall(FALLBACK_ROOTS[0]);
    const result = resolveToolchain({ PATH: join(repoRoot, 'nothing-here') }, install.probe);

    assert.equal(result.source, 'FALLBACK_ROOTS', 'the last branch is the one that answered');
    assert.equal(result.root, install.root, 'the answer is the known root');
    assert.deepEqual(result.missing, [], 'the known root is a complete answer, so nothing is reported missing');

    // ADR 0005, constraint ②: using it must be announced, and the line must name the variable that
    // would have made the answer explicit. A silent fallback becomes the default, and then a
    // machine where the path is wrong fails with "not found" and no hint.
    const fallbackLine = result.notes.find((note) => note.includes('DEVECO_SDK_HOME'));
    assert.ok(fallbackLine !== undefined,
        'using the known path prints a line telling the reader to set DEVECO_SDK_HOME, got ' + JSON.stringify(result.notes));
    assert.match(fallbackLine, /D:\\Huawei\\DevEco Studio|DevEco|known/i, 'the line says which path answered: ' + fallbackLine);
});

test('DEVECO_SDK_HOME wins over PATH, and DEVECO_HOME is not a branch at all', async () => {
    // This one is a guard: ADR 0005 pinned the order and deleted a branch, and both are the kind
    // of thing a later "helpful" edit restores. It was green when it was written; it exists so
    // that it cannot go red later without somebody noticing.
    const { resolveToolchain } = await loadToolchain();

    const fromEnv = fakeInstall(join(repoRoot, 'fake-from-env'));
    const fromPath = fakeInstall(join(repoRoot, 'fake-from-path'));

    // Both branches answer, and they disagree about where DevEco is. The environment wins.
    const both = resolveToolchain(
        { DEVECO_SDK_HOME: fromEnv.paths.sdkHome, PATH: fromPath.paths.hvigorBin },
        (candidate) => fromEnv.probe(candidate) || fromPath.probe(candidate)
    );
    assert.equal(both.source, 'DEVECO_SDK_HOME', 'the branch a person controls is asked first');
    assert.equal(both.root, fromEnv.root, 'the answer comes from the environment, not from PATH');
    assert.equal(both.hvigorwBin, fromEnv.paths.hvigorwBin, 'a PATH hvigorw never overrides the root DEVECO_SDK_HOME named');

    // ADR 0005: there is no DEVECO_HOME branch. Its absence is asserted, not assumed - and the
    // probe below says the DEVECO_HOME directory itself exists, so a branch that reads it would
    // resolve a complete install here and the assertion would catch it.
    const devEcoHomeProbe = (candidate) => candidate === fromPath.root || fromPath.probe(candidate);
    const onlyDevEcoHome = resolveToolchain(
        { DEVECO_HOME: fromPath.root, PATH: join(repoRoot, 'nothing-here') },
        devEcoHomeProbe
    );
    assert.equal(onlyDevEcoHome.root, null, 'DEVECO_HOME is not consulted, even when it names a real install');
    assert.deepEqual(onlyDevEcoHome.missing, ['sdkHome', 'hvigorwBin', 'javaHome'],
        'unset DEVECO_SDK_HOME is still three missing pieces when DEVECO_HOME is all the machine has');
});

// ---------------------------------------------------------------------------
// what runs once the toolchain is known
// ---------------------------------------------------------------------------

async function loadBuildHap() {
    assert.ok(existsSync(buildHapPath),
        'compatibility/build/build-hap.mjs does not exist: there is no one build command yet');
    return import(pathToFileURL(buildHapPath).href);
}

/** A `spawn` that records what it was asked to run and reports success without running anything. */
function recordingSpawn(status = 0) {
    const calls = [];
    const spawn = (command, args, options) => {
        calls.push({ command, args, options: options ?? {} });
        return { status, stdout: '', stderr: '', error: undefined };
    };
    return { calls, spawn };
}

/** The four paths of a resolved fake toolchain, as `resolveToolchain` would return them. */
async function fakeToolchain() {
    const { resolveToolchain } = await loadToolchain();
    const install = fakeInstall(join(repoRoot, 'fake-deveco-root'));
    const resolved = resolveToolchain({ DEVECO_SDK_HOME: install.paths.sdkHome }, install.probe);
    assert.deepEqual(resolved.missing, [], 'the fixture resolves cleanly');
    return { install, toolchain: resolved };
}

test('hvigor runs with --no-daemon, product=default and an environment built from the toolchain', async () => {
    const { runHvigor, hvigorArgs } = await loadBuildHap();
    const { install, toolchain } = await fakeToolchain();
    const { calls, spawn } = recordingSpawn();
    const basePath = join(repoRoot, 'somewhere-else-on-path');

    const result = runHvigor({ spawn, toolchain, env: { PATH: basePath }, cwd: repoRoot });

    assert.equal(result.status, 0, 'a zero exit from hvigor is reported as success');
    assert.equal(calls.length, 1, 'hvigor is started exactly once');

    // ADR 0005: a stale hvigor daemon keeps working with an old environment, so `--no-daemon` is
    // not a preference of the reader's - it is the only way this command and a person's shell
    // cannot disagree. The task line itself is pinned, verbatim, by the task row.
    assert.deepEqual(hvigorArgs(), ['--mode', 'module', '-p', 'product=default', 'assembleHap', '--no-daemon'],
        'the exported argv is the one R5 names and the one that runs');

    // The wrapper is a `.bat` on Windows, and CreateProcess cannot start one directly (`spawnSync`
    // answers EINVAL), so the call goes through the platform's shell with the wrapper intact. Both
    // halves are asserted: what runs, and the arguments it is handed.
    const started = [calls[0].command, ...calls[0].args].join(' ');
    assert.ok(started.includes(install.paths.hvigorwBin),
        'the resolved wrapper is what runs, got ' + started);
    assert.ok(started.includes('--mode module -p product=default assembleHap --no-daemon'),
        'the pinned task line reaches the wrapper unchanged, got ' + started);
    assert.deepEqual(started.split(/\s+/).filter((word) => word === '--daemon' || word === '-d'), [],
        'nothing turns the daemon back on: ' + started);

    assert.equal(calls[0].options.cwd, repoRoot, 'the build runs from the project root');

    // The three traps from ADR 0005 "背景", each one set here instead of in a README:
    const childEnv = calls[0].options.env;
    assert.equal(childEnv.DEVECO_SDK_HOME, install.paths.sdkHome, 'DEVECO_SDK_HOME names <DevEco>/sdk');
    assert.equal(childEnv.JAVA_HOME, install.paths.javaHome, 'java is DevEco JBR, not whatever is on PATH');

    const pathEntriesSeen = childEnv.PATH.split(pathDelimiter);
    assert.equal(pathEntriesSeen[0], install.paths.nodeDir, 'DevEco Node 24 is first on PATH: ' + childEnv.PATH);
    assert.equal(pathEntriesSeen[1], install.paths.hvigorBin, 'the wrapper directory is on PATH: ' + childEnv.PATH);
    assert.equal(pathEntriesSeen[2], install.paths.jbrBin, 'the JBR bin is on PATH: ' + childEnv.PATH);
    assert.equal(pathEntriesSeen[3], basePath, 'the caller PATH is kept, at the back where it cannot win');
});

// ---------------------------------------------------------------------------
// the bundle step, and the flag that skips it
// ---------------------------------------------------------------------------

test('the bundle step runs T-03\'s script, and --skip-bundle starts nothing at all', async () => {
    const { runBundle } = await loadBuildHap();
    const { install, toolchain } = await fakeToolchain();

    const skipped = recordingSpawn();
    const skippedResult = runBundle({ spawn: skipped.spawn, toolchain, env: {}, cwd: repoRoot, skip: true });
    assert.equal(skippedResult.skipped, true, 'the flag is reported, not guessed at from an empty log');
    assert.equal(skipped.calls.length, 0, '--skip-bundle starts no process: rawfile/standalone/ is reused as it is');

    const ran = recordingSpawn();
    const result = runBundle({ spawn: ran.spawn, toolchain, env: {}, cwd: repoRoot, skip: false });
    assert.equal(result.skipped, false);
    assert.equal(ran.calls.length, 1, 'the bundle step is one process, not a pipeline this file re-implements');
    assert.equal(ran.calls[0].command, install.paths.nodeBin, 'the bundle runs on DevEco Node 24 (upstream .nvmrc)');
    assert.equal(ran.calls[0].args.length, 1, 'the bundle step takes no flag of ours');
    assert.equal(ran.calls[0].args[0], join(repoRoot, 'compatibility', 'build', 'build-standalone.mjs'),
        'T-03 owns the bundle; this command only starts it');
    assert.equal(ran.calls[0].options.env.DEVECO_SDK_HOME, install.paths.sdkHome,
        'the bundle step gets the same assembled environment as hvigor');
    assert.equal(ran.calls[0].options.cwd, repoRoot);
});

// ---------------------------------------------------------------------------
// what the command says when it is done: the manifest digest, in lower case
// ---------------------------------------------------------------------------

test('the manifest summary is the sha256 of the manifest itself, printed in lower case', async () => {
    const { summarizeManifest } = await loadBuildHap();
    const text = [
        '# Trilium web bundle - what is packed into rawfile/standalone/',
        'upstream-version 0.107.0',
        'packed-files 2561',
        'packed-bytes 118002688',
        '0'.repeat(64) + '  index.html',
        ''
    ].join('\n');

    const summary = summarizeManifest(text);

    assert.equal(summary.packedFiles, 2561, 'packed-files comes from the manifest, not from counting files');
    assert.equal(summary.packedBytes, 118002688, 'packed-bytes likewise');
    assert.equal(summary.sha256, createHash('sha256').update(text).digest('hex'),
        'the digest is the sha256 of the manifest bytes - the same value build-standalone.mjs:424 prints');
    // ADR 0006: the comparison check reads the same number through `Get-FileHash`, whose `.Hash` is
    // upper case, and lower-cases one side. A digest printed in upper case here would make two
    // equal values look different to whoever forgets that step.
    assert.match(summary.sha256, /^[0-9a-f]{64}$/, 'lower-case hex, got ' + summary.sha256);
});

// ---------------------------------------------------------------------------
// the artifact the command exists to produce
// ---------------------------------------------------------------------------

test('the HAP reported is the signed one, and "no HAP" is said rather than guessed', async () => {
    const { findHap } = await loadBuildHap();
    const outputs = mkdtempSync(join(tmpdir(), 'tn-hap-outputs-'));
    try {
        mkdirSync(join(outputs, 'mapping'));
        writeFileSync(join(outputs, 'pack.info'), '{}');
        writeFileSync(join(outputs, 'entry-default-unsigned.hap'), 'unsigned bytes');
        writeFileSync(join(outputs, 'entry-default-signed.hap'), 'signed bytes');

        assert.equal(findHap(outputs), join(outputs, 'entry-default-signed.hap'),
            'a signed HAP is the one that can be installed; the unsigned one is an intermediate');

        rmSync(join(outputs, 'entry-default-signed.hap'));
        assert.equal(findHap(outputs), join(outputs, 'entry-default-unsigned.hap'),
            'with only the unsigned one on disk, that is what is reported - named, not silently dropped');

        rmSync(join(outputs, 'entry-default-unsigned.hap'));
        assert.equal(findHap(outputs), null,
            'a build that wrote no HAP reports none, instead of printing a path that is not there');
        assert.equal(findHap(join(outputs, 'no-such-directory')), null,
            'a first build has no outputs directory yet, and that is not an error to print a stack for');
    } finally {
        rmSync(outputs, { recursive: true, force: true });
    }
});

// ---------------------------------------------------------------------------
// pnpm: the third tool a first build needs, and the only one that is not DevEco's
// ---------------------------------------------------------------------------

test('pnpm is resolved from PATH, and its absence comes with a copyable install line', async () => {
    // CRD 0013: a clean checkout has no upstream `node_modules` (`.gitignore` guarantees it), so
    // the one command has to install the upstream dependencies itself, and pnpm is what installs
    // them. It is resolved the same way the rest of the toolchain is - from `PATH`, through the
    // injected probe - so this is one more cheap branch to assert instead of a discovery written
    // somewhere else.
    const { resolvePnpm } = await loadToolchain();
    const pnpmDirectory = join(repoRoot, 'fake-pnpm-dir');
    const pnpmBin = join(pnpmDirectory, process.platform === 'win32' ? 'pnpm.cmd' : 'pnpm');

    const found = resolvePnpm({ PATH: pnpmDirectory }, (candidate) => candidate === pnpmBin);
    assert.equal(found.pnpmBin, pnpmBin, 'the pnpm on PATH is the one used');
    assert.deepEqual(found.missing, [], 'a pnpm that is there is not reported missing');
    assert.deepEqual(found.hints, [], 'and needs no repair line');

    const absent = resolvePnpm({ PATH: join(repoRoot, 'nothing-here') }, () => false);
    assert.equal(absent.pnpmBin, null, 'no pnpm anywhere is reported as null, not as a guess');
    assert.deepEqual(absent.missing, ['pnpmBin'], 'and it is named the same way the other missing pieces are');
    assert.equal(absent.hints.length, 1, 'one repair line for one missing piece');
    assert.match(absent.hints[0], /pnpm/, 'the line installs pnpm: ' + absent.hints[0]);
    assert.doesNotMatch(absent.hints[0], /[<>]/, 'and it can be copied as it stands: ' + absent.hints[0]);
});

// ---------------------------------------------------------------------------
// the command as a whole, without running a build
// ---------------------------------------------------------------------------

/** Runs `main` with a log sink, and hands back both its exit code and everything it said. */
function runMain(main, options) {
    const printed = [];
    const sink = (line) => { printed.push(String(line)); };
    const exitCode = main({ log: sink, warn: sink, ...options });
    return { exitCode, printed, text: printed.join('\n') };
}

test('a machine with no toolchain gets every missing piece at once and exit code 1', async () => {
    const { main } = await loadBuildHap();
    const { calls, spawn } = recordingSpawn();

    const { exitCode, printed, text } = runMain(main, { argv: [], env: {}, probe: () => false, spawn });

    assert.equal(exitCode, 1, 'a build that cannot start is not a success');
    assert.equal(calls.length, 0, 'nothing is started when the toolchain is not resolved');

    // ADR 0005: all of them at once, each with the line that fixes it. A command that reports one
    // missing piece per run is a command somebody runs four times to learn four things.
    for (const name of ['sdkHome', 'hvigorwBin', 'javaHome']) {
        assert.ok(text.includes(name), 'the report names ' + name + ':\n' + text);
    }
    assert.ok(printed.length >= 4, 'all three repair lines are printed, not just the first:\n' + text);
    assert.match(text, /DEVECO_SDK_HOME/, 'the SDK line is the variable that sets it');
    assert.match(text, /PATH/, 'the wrapper and the JBR are repaired through PATH');
    assert.doesNotMatch(text, /^\s+at .*\(/m, 'no stack trace: this is a fix to make, not a bug to report:\n' + text);
});

/** A checkout-shaped temporary directory: a manifest and one HAP, as a finished build leaves them. */
function fakeBuiltCheckout() {
    const root = mkdtempSync(join(tmpdir(), 'tn-build-hap-'));
    const layout = {
        root,
        buildStandalone: join(root, 'compatibility', 'build', 'build-standalone.mjs'),
        fetchUpstream: join(root, 'compatibility', 'build', 'fetch-upstream.mjs'),
        manifest: join(root, 'compatibility', 'dist-manifest.sha256'),
        hapDirectory: join(root, 'entry', 'build', 'default', 'outputs', 'default')
    };
    mkdirSync(dirname(layout.manifest), { recursive: true });
    mkdirSync(layout.hapDirectory, { recursive: true });
    const manifestText = ['# generated', 'packed-files 2561', 'packed-bytes 118002688', ''].join('\n');
    writeFileSync(layout.manifest, manifestText, 'utf8');
    writeFileSync(join(layout.hapDirectory, 'entry-default-signed.hap'), 'signed bytes');
    return { root, layout, manifestText };
}

test('a finished build prints the HAP, the packed totals and the manifest digest, and exits 0', async () => {
    const { main } = await loadBuildHap();
    const { install, toolchain } = await fakeToolchain();
    const checkout = fakeBuiltCheckout();
    const { calls, spawn } = recordingSpawn();
    try {
        const { exitCode, text } = runMain(main, {
            argv: ['--skip-bundle'],
            env: { DEVECO_SDK_HOME: install.paths.sdkHome },
            probe: install.probe,
            spawn,
            layout: checkout.layout
        });

        assert.equal(exitCode, 0, 'a build that produced a HAP is a success:\n' + text);
        assert.equal(calls.length, 1, '--skip-bundle means the only process is hvigor');
        assert.equal(text.includes(join(checkout.layout.hapDirectory, 'entry-default-signed.hap')), true,
            'the HAP path it prints is the one on disk:\n' + text);

        // R5 wants the HAP; R6's comparison wants the packed totals and the digest, in one place,
        // at the end, where a person can copy them without scrolling through the build log.
        const summary = summarizeOf(checkout.manifestText);
        assert.match(text, new RegExp('packed-files\\s+2561'), 'the packed file count is printed:\n' + text);
        assert.match(text, new RegExp('packed-bytes\\s+118002688'), 'the packed byte count is printed:\n' + text);
        assert.ok(text.includes(summary.sha256), 'the manifest sha256 is printed, lower case:\n' + text);
        assert.equal(toolchain.sdkHome, install.paths.sdkHome, 'the toolchain used is the one DEVECO_SDK_HOME named');
    } finally {
        rmSync(checkout.root, { recursive: true, force: true });
    }
});

test('a clean upstream tree installs its dependencies once, before the bundle runs', async () => {
    // CRD 0013: `.gitignore` keeps both the upstream tree and its `node_modules` out of git, so a
    // clean checkout has source but no dependencies, and `build-standalone.mjs` refuses to run
    // without them. "One command from the current checkout to a HAP" (R5) only holds if this
    // command does the install itself - once, and before the bundle, not on every run.
    const { main, upstreamDirectory } = await loadBuildHap();
    const { install } = await fakeToolchain();
    const checkout = fakeBuiltCheckout();
    const pnpmDirectory = join(repoRoot, 'fake-pnpm-dir');
    const pnpmBin = join(pnpmDirectory, process.platform === 'win32' ? 'pnpm.cmd' : 'pnpm');
    try {
        const inner = join(checkout.layout.root, ...upstreamDirectory().split('/'));
        mkdirSync(inner, { recursive: true }); // the source is there; the dependencies are not

        const { calls, spawn } = recordingSpawn();
        const { exitCode, text } = runMain(main, {
            argv: [],
            env: { DEVECO_SDK_HOME: install.paths.sdkHome, PATH: pnpmDirectory },
            probe: (candidate) => candidate === pnpmBin || install.probe(candidate) || existsSync(candidate),
            spawn,
            layout: checkout.layout
        });

        assert.equal(exitCode, 0, 'the run reports success:\n' + text);
        assert.equal(calls.length, 3, 'install, bundle, hvigor - one of each:\n' + text);

        const installCall = calls[0];
        const installLine = [installCall.command, ...installCall.args].join(' ');
        assert.ok(installLine.includes(pnpmBin), 'the install runs the pnpm that was resolved: ' + installLine);
        assert.match(installLine, /install\b/, 'and it is an install: ' + installLine);
        assert.equal(installCall.options.cwd, inner,
            'it runs in the upstream tree - the workspace whose dependencies are missing: ' + installCall.options.cwd);

        assert.equal(calls[1].args[0], checkout.layout.buildStandalone,
            'the bundle comes after the install, never before it');
        assert.match(text, /installing upstream dependencies/i, 'the step says what it is doing and why:\n' + text);
        assert.match(text, /first build only/i, 'and that it will not happen on every run:\n' + text);
    } finally {
        rmSync(checkout.root, { recursive: true, force: true });
    }
});

test('an upstream tree that already has node_modules is not installed again', async () => {
    // The other half of CRD 0013: a build after the first one must not spend six minutes in pnpm.
    const { main, upstreamDirectory } = await loadBuildHap();
    const { install } = await fakeToolchain();
    const checkout = fakeBuiltCheckout();
    const pnpmDirectory = join(repoRoot, 'fake-pnpm-dir');
    const pnpmBin = join(pnpmDirectory, process.platform === 'win32' ? 'pnpm.cmd' : 'pnpm');
    try {
        const inner = join(checkout.layout.root, ...upstreamDirectory().split('/'));
        mkdirSync(join(inner, 'node_modules'), { recursive: true }); // already installed

        const { calls, spawn } = recordingSpawn();
        const { exitCode, text } = runMain(main, {
            argv: [],
            env: { DEVECO_SDK_HOME: install.paths.sdkHome, PATH: pnpmDirectory },
            probe: (candidate) => candidate === pnpmBin || install.probe(candidate) || existsSync(candidate),
            spawn,
            layout: checkout.layout
        });

        assert.equal(exitCode, 0, 'the run reports success:\n' + text);
        assert.equal(calls.length, 2, 'the bundle and hvigor, and nothing else:\n' + text);
        const lines = calls.map((call) => [call.command, ...call.args].join(' '));
        assert.equal(lines.some((line) => line.includes(pnpmBin)), false,
            'pnpm is not started at all when the dependencies are there:\n' + lines.join('\n'));
        assert.equal(lines.some((line) => /\binstall\b/.test(line)), false,
            'and nothing else installs anything either:\n' + lines.join('\n'));
        assert.match(text, /dependencies are already installed/i, 'the run says why it skipped the install:\n' + text);
    } finally {
        rmSync(checkout.root, { recursive: true, force: true });
    }
});

test('a first build without pnpm stops before it starts anything, and says which line fixes it', async () => {
    // CRD 0013 again: pnpm is the one tool of the four that is not part of DevEco Studio, so a
    // machine can have a perfect toolchain and still not be able to install the dependencies.
    // That is reported the way every other missing piece is: exit 1, one copyable line, no stack.
    const { main, upstreamDirectory } = await loadBuildHap();
    const { install } = await fakeToolchain();
    const checkout = fakeBuiltCheckout();
    try {
        const inner = join(checkout.layout.root, ...upstreamDirectory().split('/'));
        mkdirSync(inner, { recursive: true }); // source, no dependencies, no pnpm anywhere

        const { calls, spawn } = recordingSpawn();
        const { exitCode, printed, text } = runMain(main, {
            argv: [],
            env: { DEVECO_SDK_HOME: install.paths.sdkHome },
            probe: (candidate) => install.probe(candidate) || existsSync(candidate),
            spawn,
            layout: checkout.layout
        });

        assert.equal(exitCode, 1, 'a build that cannot install its dependencies is not a success:\n' + text);
        assert.equal(calls.length, 0, 'nothing is started when a piece of the toolchain is missing');
        assert.ok(text.includes('pnpmBin'), 'the report names the missing piece:\n' + text);
        assert.ok(text.includes('pnpm'), 'and the repair line is about pnpm:\n' + text);
        assert.ok(printed.length >= 3, 'the report is the usual one, not a bare message:\n' + text);
        assert.doesNotMatch(text, /^\s+at .*\(/m, 'no stack trace:\n' + text);
    } finally {
        rmSync(checkout.root, { recursive: true, force: true });
    }
});

/** The digest of a manifest text, computed here so the case does not read its own expectation back. */
function summarizeOf(text) {
    return { sha256: createHash('sha256').update(text).digest('hex') };
}

test('a run that fell back to the known install path says so, out loud, before it builds', async () => {
    // ADR 0005 constraint ②: hitting the fallback prints a line. `resolveToolchain` returning the
    // line is not enough - a note nobody prints is a silent fallback, and a silent fallback becomes
    // the default on every machine and then fails where the path does not exist.
    const { main } = await loadBuildHap();
    const { FALLBACK_ROOTS } = await loadToolchain();
    const install = fakeInstall(FALLBACK_ROOTS[0]);
    const checkout = fakeBuiltCheckout();
    try {
        const { exitCode, text } = runMain(main, {
            argv: ['--skip-bundle'],
            env: {},
            probe: install.probe,
            spawn: recordingSpawn(0).spawn,
            layout: checkout.layout
        });

        assert.equal(exitCode, 0, 'the fallback is a usable answer, not a failure:\n' + text);
        const line = text.split(/\r?\n/).find((each) => each.includes('known path'));
        assert.ok(line !== undefined, 'the run announces the path it fell back to:\n' + text);
        assert.ok(line.includes('DEVECO_SDK_HOME'), 'and says which variable would make it explicit: ' + line);
        assert.ok(line.includes(FALLBACK_ROOTS[0]), 'and which path answered: ' + line);
    } finally {
        rmSync(checkout.root, { recursive: true, force: true });
    }
});

test('the upstream source is taken only when the inner layer is missing, and the order is fetch, install, bundle, hvigor', async () => {
    const { main, upstreamDirectory } = await loadBuildHap();
    const { install } = await fakeToolchain();
    const innerLayer = upstreamDirectory();
    const pnpmDirectory = join(repoRoot, 'fake-pnpm-dir');
    const pnpmBin = join(pnpmDirectory, process.platform === 'win32' ? 'pnpm.cmd' : 'pnpm');
    assert.equal(innerLayer.split('/').length, 2,
        'upstream.directory is two layers; the judgement is on the inner one build-standalone.mjs:48 reads');

    // (a) a checkout with no upstream source and no dependencies: source, then dependencies, then
    // the bundle, then hvigor - the order a clean machine really goes through (CRD 0013).
    const fresh = fakeBuiltCheckout();
    try {
        const missing = recordingSpawn();
        const first = runMain(main, {
            argv: [],
            env: { DEVECO_SDK_HOME: install.paths.sdkHome, PATH: pnpmDirectory },
            probe: (candidate) => candidate === pnpmBin || install.probe(candidate),
            spawn: missing.spawn,
            layout: fresh.layout
        });

        assert.equal(first.exitCode, 0, 'the run reports success:\n' + first.text);
        assert.equal(missing.calls.length, 4,
            'a fresh checkout costs four processes: source, dependencies, bundle, hvigor');
        assert.equal(missing.calls[0].args[0], fresh.layout.fetchUpstream, 'the source is taken first');
        assert.ok([missing.calls[1].command, ...missing.calls[1].args].join(' ').includes(pnpmBin),
            'then the dependencies are installed with the pnpm that was resolved');
        assert.equal(missing.calls[2].args[0], fresh.layout.buildStandalone, 'then the bundle is built');
        assert.ok([missing.calls[3].command, ...missing.calls[3].args].join(' ').includes(install.paths.hvigorwBin),
            'and hvigor runs last, from the resolved wrapper');
        assert.equal(missing.calls[0].options.cwd, fresh.layout.root, 'the source step runs from the checkout root');
        assert.equal(missing.calls[0].options.env.DEVECO_SDK_HOME, install.paths.sdkHome,
            'the fetch step gets the same assembled environment as the rest');
    } finally {
        rmSync(fresh.root, { recursive: true, force: true });
    }

    // (b) the same checkout with the tree and its dependencies in place: no fetch, no install, so no
    // network at all. ADR 0005 put the judgement on the inner layer for exactly this reason.
    const ready = fakeBuiltCheckout();
    try {
        const present = recordingSpawn();
        const upstreamPath = join(ready.layout.root, ...innerLayer.split('/'));
        mkdirSync(join(upstreamPath, 'node_modules'), { recursive: true });
        const probe = (candidate) => install.probe(candidate) || existsSync(candidate);
        const second = runMain(main, {
            argv: [],
            env: { DEVECO_SDK_HOME: install.paths.sdkHome },
            probe,
            spawn: present.spawn,
            layout: ready.layout
        });

        assert.equal(second.exitCode, 0, 'the run reports success:\n' + second.text);
        assert.equal(present.calls.some((call) => call.args[0] === ready.layout.fetchUpstream), false,
            'a tree that is already there is never fetched again - this is the "no network" promise (PRD A-1)');
        assert.deepEqual(present.calls.map((call) => call.args[0] === ready.layout.buildStandalone), [true, false],
            'what is left is the bundle step, and then hvigor - nothing else');
    } finally {
        rmSync(ready.root, { recursive: true, force: true });
    }
});

// ---------------------------------------------------------------------------
// the three ways a run can end without a HAP - each one says which
// ---------------------------------------------------------------------------

test('a failing hvigor, a missing HAP and a disagreeing digest each exit 1 and say what happened', async () => {
    // These three are guards: they were written after the command existed, to pin the three ways a
    // run can end without an installable HAP. A build command that exits 0 in any of them is worse
    // than no command at all, because CI and a person both read the exit code.
    const { main, upstreamDirectory } = await loadBuildHap();
    const { install } = await fakeToolchain();
    const envWithSdk = { DEVECO_SDK_HOME: install.paths.sdkHome };

    // (a) hvigor itself failed.
    const failing = fakeBuiltCheckout();
    try {
        const failed = runMain(main, {
            argv: ['--skip-bundle'],
            env: envWithSdk,
            probe: install.probe,
            spawn: recordingSpawn(2).spawn,
            layout: failing.layout
        });
        assert.equal(failed.exitCode, 1, 'a non-zero hvigor is not a build:\n' + failed.text);
        assert.match(failed.text, /hvigor exited with 2/, 'the exit code is named: ' + failed.text);
        assert.doesNotMatch(failed.text, /manifest sha256/, 'no summary is printed for a HAP that was not built');
    } finally {
        rmSync(failing.root, { recursive: true, force: true });
    }

    // (b) hvigor said yes and wrote nothing.
    const empty = fakeBuiltCheckout();
    try {
        rmSync(join(empty.layout.hapDirectory, 'entry-default-signed.hap'));
        const nothing = runMain(main, {
            argv: ['--skip-bundle'],
            env: envWithSdk,
            probe: install.probe,
            spawn: recordingSpawn(0).spawn,
            layout: empty.layout
        });
        assert.equal(nothing.exitCode, 1, 'success from hvigor with no artifact is still not a build:\n' + nothing.text);
        assert.ok(nothing.text.includes(empty.layout.hapDirectory), 'the directory that was searched is named: ' + nothing.text);
    } finally {
        rmSync(empty.root, { recursive: true, force: true });
    }

    // (c) the digest the bundle step printed is not the digest of the manifest on disk. ADR 0005
    // calls that a bug in the pipeline, and printing one of the two numbers would hide it.
    const mismatched = fakeBuiltCheckout();
    try {
        // The tree and its dependencies are already there, so this run reaches the bundle step
        // without an install in between (that step has its own cases).
        const inner = join(mismatched.layout.root, ...upstreamDirectory().split('/'));
        mkdirSync(join(inner, 'node_modules'), { recursive: true });
        const wrongDigest = 'f'.repeat(64);
        const liar = (command, args, options) => {
            void command;
            void args;
            void options;
            return { status: 0, stdout: 'build-standalone: manifest -> compatibility/dist-manifest.sha256 '
                + '(2561 file(s), manifest sha256 ' + wrongDigest + ')\n', stderr: '' };
        };
        const disagree = runMain(main, {
            argv: [],
            env: envWithSdk,
            probe: (candidate) => install.probe(candidate) || existsSync(candidate),
            spawn: liar,
            layout: mismatched.layout
        });
        assert.equal(disagree.exitCode, 1, 'two different digests is not a build:\n' + disagree.text);
        assert.ok(disagree.text.includes(wrongDigest), 'the digest the bundle step printed is quoted: ' + disagree.text);
        assert.ok(disagree.text.includes(summarizeOf(mismatched.manifestText).sha256),
            'and the digest of the manifest on disk, so the two can be compared: ' + disagree.text);
    } finally {
        rmSync(mismatched.root, { recursive: true, force: true });
    }
});
