// Case T-01 - one command from this checkout to a release `.app`, and the three traps it carries.
//
// Why this case exists. PRD MH1 asks for "one command that walks from the current checkout to a
// release `.app` and prints the artifact path and its sha256". Today that road has three traps that
// each cost this machine a build (ADR 0015 "背景", HLD §1):
//
//   1. `entry/obfuscation-rules.txt` must exist even though obfuscation is switched off - without it
//      hvigor stops with `00304036 Not Found` and says nothing a reader can act on;
//   2. the signing step starts a bare `java`, so `JAVA_HOME` must name DevEco's JBR and its `bin`
//      must be first on `PATH` - otherwise `PackageHap` answers `spawn java ENOENT`;
//   3. `--no-daemon`, because a hvigor daemon that is already up keeps the environment it was
//      started with and hands back a green build that proves nothing (ADR 0005).
//
// Two halves, and neither of them runs a build (qa/gaps.md G6 keeps 40-second builds out of the
// shared suite, and this checkout has one build tree):
//
//   - the argv and the artifact finder are pure functions, so "project mode, `assembleApp`, release,
//     `--no-daemon`" and "the `.app`, not the HAP" are cheap values to assert;
//   - `main` takes `spawn`/`probe`/`env`/`log`/`warn`/`layout` as arguments (the shape
//     `build-hap.mjs:202` already has), so the command line, the child environment, the failure
//     report and the three closing lines are asserted on a fake spawn and a temporary layout.
//
// What this file deliberately does NOT prove: that hvigor really produces a `.app` on this machine
// (only a real run can - the task DoD has one, and its output goes to the evidence file), that the
// `.app` installs (`.app` does not sideload at all; the device check installs the HAP beside it), and
// that the package is acceptable to AGC.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { delimiter as pathDelimiter, dirname, join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, '..', '..', '..');
const buildAppPath = join(repoRoot, 'compatibility', 'build', 'build-app.mjs');

/** The two executable names differ by platform; everything else in the layout does not. */
const NODE_EXE = process.platform === 'win32' ? 'node.exe' : 'node';
const HVIGORW = process.platform === 'win32' ? 'hvigorw.bat' : 'hvigorw';

/**
 * A DevEco Studio installation that exists only in this file's imagination: a root, and under it the
 * four things a build needs. `probe` answers from this set, so a branch that "finds" a path the
 * fixture does not contain is a branch that invented it.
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

async function loadBuildApp() {
    assert.ok(existsSync(buildAppPath),
        'compatibility/build/build-app.mjs does not exist: there is no one command to a release .app yet');
    return import(pathToFileURL(buildAppPath).href);
}

// ---------------------------------------------------------------------------
// the command line the release build is: project mode, assembleApp, release, no daemon
// ---------------------------------------------------------------------------

test('the release build is project-mode assembleApp in release, with --no-daemon', async () => {
    const { buildAppArgs } = await loadBuildApp();

    // ADR 0015: `hvigorArgs()` cannot be reused - it hardcodes `--mode module ... assembleHap`
    // (build-hap.mjs:82-84). `.app` packaging is the *project* task over all modules, so this file
    // owns its own argv, and the task row pins all four pieces of it.
    assert.deepEqual(buildAppArgs(), ['assembleApp', '-p', 'product=default', '-p', 'buildMode=release', '--no-daemon'],
        'the release argv is assembleApp + product=default + buildMode=release + --no-daemon (task T-01 DoD)');

    const args = buildAppArgs();
    assert.equal(args.includes('assembleHap'), false,
        'the module-level debug task is not part of this command: ' + args.join(' '));
    assert.equal(args.includes('--mode'), false,
        'project mode is the absence of `--mode module`, not a word to pass: ' + args.join(' '));
    assert.equal(args.includes('module'), false,
        'nothing puts the build back into module mode: ' + args.join(' '));
    assert.equal(args[args.length - 1], '--no-daemon',
        '--no-daemon is last, and it is not a speed setting: a daemon keeps its old environment: ' + args.join(' '));
    assert.ok(args.includes('buildMode=release'),
        'a debug package would carry debug:true into AGC: ' + args.join(' '));
});

// ---------------------------------------------------------------------------
// what runs, and the environment it runs in
// ---------------------------------------------------------------------------

/**
 * A `spawn` that records what it was asked to run and reports `status` without running anything.
 *
 * `onCall` is what makes a fake build into a *build*: a real one writes its artifacts, and since this
 * command may only report a package its own run produced, a fake that writes nothing is a fake that
 * reports nothing (qa/store-ready/T-01/case-06 owns that half).
 */
function recordingSpawn(status = 0, onCall = null) {
    const calls = [];
    const spawn = (command, args, options) => {
        calls.push({ command, args, options: options ?? {} });
        if (onCall !== null) {
            onCall(calls.length);
        }
        return { status, stdout: '', stderr: '', error: undefined };
    };
    return { calls, spawn };
}

/** Runs `main` with one log sink, and hands back its exit code and everything it printed. */
function runMain(main, options) {
    const printed = [];
    const sink = (line) => { printed.push(String(line)); };
    const exitCode = main({ log: sink, warn: sink, ...options });
    return { exitCode, printed, text: printed.join('\n') };
}

/**
 * A checkout-shaped temporary directory: somewhere for both output directories to be, and - because a
 * build writes its own artifacts - the two functions that let a fake `spawn` write them.
 *
 * Nothing is placed here up front. A package that already exists when the run starts is a *stale*
 * package, and this command must not report it (qa case-06; the case further down owns that half).
 */
function fakePackagedCheckout() {
    const root = mkdtempSync(join(tmpdir(), 'tn-build-app-'));
    const layout = {
        root,
        buildStandalone: join(root, 'compatibility', 'build', 'build-standalone.mjs'),
        hapDirectory: join(root, 'entry', 'build', 'default', 'outputs', 'default'),
        appDirectory: join(root, 'build', 'outputs', 'default')
    };
    mkdirSync(layout.hapDirectory, { recursive: true });
    mkdirSync(layout.appDirectory, { recursive: true });
    // Not `appBytes`: the content is deliberately a different length on every write, so "this run
    // wrote it" is visible to a size comparison too. Two writes inside one filesystem timestamp tick
    // would otherwise tie, and the tie would read as "nothing was written".
    let written = 0;
    const writeApp = () => {
        written += 1;
        const appPath = join(layout.appDirectory, 'Trilium_Harmony_web-default-signed.app');
        writeFileSync(appPath, 'release package bytes, written by run ' + written + ' ' + 'x'.repeat(written) + '\n');
        return appPath;
    };
    const writeHap = () => {
        writeFileSync(join(layout.hapDirectory, 'entry-default-signed.hap'),
            'signed hap bytes, written by run ' + written + ' ' + 'y'.repeat(written) + '\n');
    };
    const appPath = join(layout.appDirectory, 'Trilium_Harmony_web-default-signed.app');
    return { root, layout, writeApp, writeHap, appPath };
}

/** The four paths of a resolved fake toolchain, as `resolveToolchain` would return them. */
async function fakeToolchain() {
    const install = fakeInstall(join(repoRoot, 'fake-deveco-root'));
    const { resolveToolchain } = await import(pathToFileURL(join(repoRoot, 'compatibility', 'build', 'toolchain.mjs')).href);
    const resolved = resolveToolchain({ DEVECO_SDK_HOME: install.paths.sdkHome }, install.probe);
    assert.deepEqual(resolved.missing, [], 'the fixture resolves cleanly');
    return { install, toolchain: resolved };
}

test('hvigor runs assembleApp from the project root, with the JBR on PATH ahead of the caller\'s', async () => {
    const { main } = await loadBuildApp();
    const { install } = await fakeToolchain();
    const checkout = fakePackagedCheckout();
    const { calls, spawn } = recordingSpawn(0, () => {
        checkout.writeApp();
        checkout.writeHap();
    });
    const basePath = join(repoRoot, 'somewhere-else-on-path');
    try {
        const { exitCode } = runMain(main, {
            argv: ['--skip-bundle'],
            env: { DEVECO_SDK_HOME: install.paths.sdkHome, PATH: basePath },
            probe: install.probe,
            spawn,
            layout: checkout.layout
        });

        assert.equal(exitCode, 0, 'a run that produced a package is a success');
        assert.equal(calls.length, 1, '--skip-bundle means the only process is hvigor');

        // The wrapper is a `.bat` on Windows and CreateProcess cannot start one directly, so the call
        // goes through the platform's shell with the wrapper intact (build-hap.mjs:70). Both halves
        // are asserted: what runs, and the argv it is handed.
        const started = [calls[0].command, ...calls[0].args].join(' ');
        assert.ok(started.includes(install.paths.hvigorwBin), 'the resolved wrapper is what runs, got ' + started);
        assert.ok(started.includes('assembleApp -p product=default -p buildMode=release --no-daemon'),
            'the release argv reaches the wrapper unchanged, got ' + started);
        assert.equal(calls[0].options.cwd, checkout.layout.root,
            'the build runs from the project root, not from this script\'s folder');

        // The traps this command exists to close, each one set inside the command instead of in a
        // README: without the JBR the signing step dies with `spawn java ENOENT`.
        const childEnv = calls[0].options.env;
        assert.equal(childEnv.DEVECO_SDK_HOME, install.paths.sdkHome, 'DEVECO_SDK_HOME names <DevEco>/sdk');
        assert.equal(childEnv.JAVA_HOME, install.paths.javaHome, 'JAVA_HOME names DevEco\'s JBR, not a system JDK');

        // `buildEnv` (build-hap.mjs:119-133) assembles PATH as DevEco's Node directory, then DevEco's
        // hvigor directory, then `%JAVA_HOME%\bin`, then the caller's PATH. The JBR is therefore not
        // the first entry - it only has to be ahead of whatever JDK the caller's PATH would offer,
        // which is what "the bare `java` of the signing step finds DevEco's JBR" actually needs.
        const entries = childEnv.PATH.split(pathDelimiter);
        assert.ok(entries.includes(install.paths.jbrBin),
            'PATH carries %JAVA_HOME%\\bin, which is what the signing step\'s bare `java` resolves: ' + childEnv.PATH);
        assert.equal(install.paths.jbrBin, join(childEnv.JAVA_HOME, 'bin'),
            'and that entry is %JAVA_HOME%\\bin itself, so the two cannot drift apart: ' + childEnv.PATH);
        const callerAt = entries.lastIndexOf(basePath);
        assert.equal(callerAt, entries.length - 1,
            'the caller PATH is kept, at the back where an older node or JDK cannot win: ' + childEnv.PATH);
        for (const entry of [install.paths.nodeDir, install.paths.hvigorBin, install.paths.jbrBin]) {
            assert.ok(entries.indexOf(entry) < callerAt,
                'DevEco\'s own ' + entry + ' comes before the caller PATH, so nothing on the caller PATH can win: '
                + childEnv.PATH);
        }
    } finally {
        rmSync(checkout.root, { recursive: true, force: true });
    }
});

test('a machine with no toolchain gets every missing piece at once and exit code 1', async () => {
    const { main } = await loadBuildApp();
    const { calls, spawn } = recordingSpawn();

    const { exitCode, printed, text } = runMain(main, { argv: [], env: {}, probe: () => false, spawn });

    assert.equal(exitCode, 1, 'a build that cannot start is not a success');
    assert.equal(calls.length, 0, 'nothing is started when the toolchain is not resolved');

    // ADR 0005's rule, carried into this command: every missing piece at once, each with the line
    // that fixes it. A command that reports one piece per run makes somebody run it three times.
    for (const name of ['sdkHome', 'hvigorwBin', 'javaHome']) {
        assert.ok(text.includes(name), 'the report names ' + name + ':\n' + text);
    }
    assert.ok(printed.length >= 4, 'all three repair lines are printed, not just the first:\n' + text);
    assert.match(text, /DEVECO_SDK_HOME/, 'the SDK line is the variable that sets it');
    assert.match(text, /PATH/, 'the wrapper and the JBR are repaired through PATH');
    assert.doesNotMatch(text, /^\s+at .*\(/m, 'no stack trace: this is an installation to finish, not a bug:\n' + text);
    assert.match(text, /node compatibility\/build\/build-app\.mjs/,
        'the report ends by naming the command to run again - this one, not another:\n' + text);
    // The repair report is `build-hap.mjs`'s (ADR 0015 keeps one copy of it), but the reader ran
    // THIS command: a report that ends with "run build-hap.mjs again" sends them to a debug build
    // and leaves the release package unbuilt. So the sink rewrites the two names on the way out.
    assert.doesNotMatch(text, /build-hap/,
        'nothing in the report names the other command - the reader ran build-app:\n' + text);
});

// ---------------------------------------------------------------------------
// the artifact: the `.app`, found by this file and not by `findHap()`
// ---------------------------------------------------------------------------

test('the packaged artifact is the signed .app, and "no .app" is said rather than guessed', async () => {
    // ADR 0015: `findHap()` only matches `*.hap` (build-hap.mjs:384-398). The release artifact is a
    // `.app`, so the search is its own function - and it has three answers that all matter.
    const { findApp } = await loadBuildApp();
    const outputs = mkdtempSync(join(tmpdir(), 'tn-app-outputs-'));
    try {
        mkdirSync(join(outputs, 'symbol'));
        writeFileSync(join(outputs, 'pack.info'), '{}');
        // The HAP lives beside the package here so a search that only knows `.hap` would be caught.
        writeFileSync(join(outputs, 'Trilium_Harmony_web-default-unsigned.hap'), 'unsigned hap bytes');
        writeFileSync(join(outputs, 'Trilium_Harmony_web-default-unsigned.app'), 'unsigned app bytes');
        writeFileSync(join(outputs, 'Trilium_Harmony_web-default-signed.app'), 'signed app bytes');

        assert.equal(findApp(outputs), join(outputs, 'Trilium_Harmony_web-default-signed.app'),
            'on the real directory the signed package is the one that is reported');

        // ... but that line alone proves nothing about the preference: NTFS returns "signed" before
        // "unsigned", so a `findApp` that just took `candidates[0]` would pass it. The reader is a
        // seam - that is why `findApp` takes one - so the preference is judged against an order that
        // is hostile to it.
        const hostileOrder = () => [
            'Trilium_Harmony_web-default-unsigned.app',
            'Trilium_Harmony_web-default-signed.app'
        ];
        assert.equal(findApp(outputs, hostileOrder), join(outputs, 'Trilium_Harmony_web-default-signed.app'),
            'the signed package wins on its own merit, not because the filesystem listed it first');

        rmSync(join(outputs, 'Trilium_Harmony_web-default-signed.app'));
        assert.equal(findApp(outputs), join(outputs, 'Trilium_Harmony_web-default-unsigned.app'),
            'with only the unsigned package on disk, that is what is named - reported, not silently dropped');

        assert.equal(findApp(outputs, () => ['entry-default-signed.hap', 'pack.info', 'symbol']), null,
            'a directory with no .app in it reports none, whatever else is lying there');

        rmSync(join(outputs, 'Trilium_Harmony_web-default-unsigned.app'));
        assert.equal(findApp(outputs), null,
            'a HAP is not a package: with the .app gone there is nothing to report');
        assert.equal(findApp(join(outputs, 'no-such-directory')), null,
            'a checkout that has never been packaged has no outputs directory, and that is not a stack trace');
    } finally {
        rmSync(outputs, { recursive: true, force: true });
    }
});

// ---------------------------------------------------------------------------
// what the command says when it is done: three lines a person can copy
// ---------------------------------------------------------------------------

test('a finished package prints APP, HAP and the sha256 of the package in its last three lines', async () => {
    const { main } = await loadBuildApp();
    const { install } = await fakeToolchain();
    const checkout = fakePackagedCheckout();
    const { spawn } = recordingSpawn(0, () => {
        checkout.writeApp();
        checkout.writeHap();
    });
    try {
        // An unsigned HAP beside the signed one, as a real `assembleHap` leaves it: the line this
        // command prints is the one a person installs on the device, so it has to be the signed one.
        writeFileSync(join(checkout.layout.hapDirectory, 'entry-default-unsigned.hap'), 'unsigned hap bytes');
        const { exitCode, printed, text } = runMain(main, {
            argv: ['--skip-bundle'],
            env: { DEVECO_SDK_HOME: install.paths.sdkHome },
            probe: install.probe,
            spawn,
            layout: checkout.layout
        });

        assert.equal(exitCode, 0, 'a run that produced a package is a success:\n' + text);

        // The DoD says "the last three lines", and that is a real requirement, not tidiness: the
        // reader copies these three out of a 40-second build log into the evidence file.
        const lines = printed.filter((line) => line.trim() !== '').slice(-3);
        assert.equal(lines.length, 3, 'three closing lines were printed:\n' + text);

        const appLine = /^build-app: APP\s+(\S.*)$/.exec(lines[0]);
        assert.ok(appLine !== null, 'the first of them is the package, got ' + JSON.stringify(lines[0]));
        assert.equal(appLine[1].trim(), join(checkout.layout.appDirectory, 'Trilium_Harmony_web-default-signed.app'),
            'and the path it prints is the package that is on disk');

        const hapLine = /^build-app: HAP\s+(\S.*)$/.exec(lines[1]);
        assert.ok(hapLine !== null, 'the second is the HAP beside it, got ' + JSON.stringify(lines[1]));
        assert.equal(hapLine[1].trim(), join(checkout.layout.hapDirectory, 'entry-default-signed.hap'),
            'the signed HAP is the one that installs on the device, so the device check has its path');
        // This line comes from `findHap` (build-hap.mjs:395), reused as it stands, and it matches
        // `signed.hap` on the bare suffix - the same shape of match that made `findApp` report the
        // unsigned package. If a directory order ever makes it pick the wrong file, this goes red and
        // the fix belongs in `build-hap.mjs`, not in a second copy here.
        assert.doesNotMatch(hapLine[1].trim(), /unsigned\.hap$/i,
            'the HAP line names the installable file, not the unsigned intermediate');

        // The digest is computed here from the bytes the run wrote, not read back out of the output:
        // a command that printed a constant would pass a test that compared it with itself.
        const expected = createHash('sha256').update(readFileSync(checkout.appPath)).digest('hex');
        const sumLine = /^build-app: sha256\s+([0-9a-fA-F]{64})$/.exec(lines[2]);
        assert.ok(sumLine !== null, 'the third is a sha256 digest, got ' + JSON.stringify(lines[2]));
        assert.equal(sumLine[1], expected, 'the digest is the sha256 of the package on disk');
        assert.match(sumLine[1], /^[0-9a-f]{64}$/,
            'lower case: Get-FileHash prints upper case, and two casings of one value read as two values');
    } finally {
        rmSync(checkout.root, { recursive: true, force: true });
    }
});

test('a package with no HAP beside it is reported, not summarised as a success', async () => {
    // `assembleApp` writes the HAP and then wraps it, so a package with no HAP beside it means the
    // tree was changed under the build. Printing the APP line anyway would hand out a path whose
    // device twin nobody can install.
    const { main } = await loadBuildApp();
    const { install } = await fakeToolchain();
    const checkout = fakePackagedCheckout();
    // The run writes its package but no HAP: that is the tree this case is about.
    const { spawn } = recordingSpawn(0, () => checkout.writeApp());
    try {
        const { exitCode, text } = runMain(main, {
            argv: ['--skip-bundle'],
            env: { DEVECO_SDK_HOME: install.paths.sdkHome },
            probe: install.probe,
            spawn,
            layout: checkout.layout
        });

        assert.equal(exitCode, 1, 'a build with no HAP is not finished:\n' + text);
        assert.doesNotMatch(text, /^build-app: sha256/m, 'no digest is printed for a build that is not finished');
        assert.ok(text.includes(checkout.layout.hapDirectory), 'the directory that was searched is named:\n' + text);
    } finally {
        rmSync(checkout.root, { recursive: true, force: true });
    }
});

test('a run that writes no package is not a build, and a package already there does not change that', async () => {
    // The "uploaded yesterday's package" accident: the path is real, the digest is real, and both are
    // from an earlier build. `findApp` can only answer "what is in this directory"; naming THIS run's
    // product takes knowing what the directory held before the packaging step ran.
    const { main } = await loadBuildApp();
    const { install } = await fakeToolchain();
    const env = { DEVECO_SDK_HOME: install.paths.sdkHome };

    // (a) the directory is empty: hvigor said yes and wrote nothing.
    const empty = fakePackagedCheckout();
    try {
        const { exitCode, text } = runMain(main, {
            argv: ['--skip-bundle'],
            env,
            probe: install.probe,
            spawn: recordingSpawn().spawn,
            layout: empty.layout
        });

        assert.equal(exitCode, 1, 'success from hvigor with no artifact is still not a build:\n' + text);
        assert.ok(text.includes(empty.layout.appDirectory), 'the directory that was searched is named:\n' + text);
        assert.doesNotMatch(text, /^build-app: sha256/m, 'no digest for a package that is not there:\n' + text);
    } finally {
        rmSync(empty.root, { recursive: true, force: true });
    }

    // (b) the directory still holds an earlier build's package (and its HAP, so the "no HAP beside
    // it" branch cannot be what makes this green). It was written an hour ago and this run writes
    // nothing, so it must not be reported - not the path, not its digest, not anywhere.
    const stale = fakePackagedCheckout();
    try {
        const staleApp = stale.writeApp();
        stale.writeHap();
        const anHourAgo = new Date(Date.now() - 60 * 60 * 1000);
        utimesSync(staleApp, anHourAgo, anHourAgo);
        const staleBytes = readFileSync(staleApp, 'utf8');

        const { exitCode, text } = runMain(main, {
            argv: ['--skip-bundle'],
            env,
            probe: install.probe,
            spawn: recordingSpawn().spawn,
            layout: stale.layout
        });

        assert.equal(readFileSync(staleApp, 'utf8'), staleBytes,
            'the fixture is intact: this run wrote no package (if it had, the assertions below judge another case)');
        assert.equal(exitCode, 1, 'a package this run did not write is not a finished build:\n' + text);
        assert.doesNotMatch(text, /^build-app: APP/m, 'no package path is handed out:\n' + text);
        assert.doesNotMatch(text, /^build-app: sha256/m, 'and no digest - a copied digest is the accident:\n' + text);
        assert.equal(text.includes(staleApp), false,
            'the stale package path is not named anywhere in the output:\n' + text);
        assert.match(text, /hvigor reported success/i,
            'the run says what hvigor claimed, and that nothing was written:\n' + text);
    } finally {
        rmSync(stale.root, { recursive: true, force: true });
    }
});

// ---------------------------------------------------------------------------
// the page bundle: refreshed before packaging, or deliberately not
// ---------------------------------------------------------------------------

test('a listed-but-unreadable package is never claimed as this run\'s', async () => {
    // The freshness test asks "did this name change?" - and a name whose stamp could not be read has
    // no answer. Reading "unknown" as "changed" is the same accident the snapshot exists to stop: on
    // Windows, `statSync` answers EPERM/EBUSY while something holds a file, and a stale package held
    // open by a scanner would be reported as this build's product. So the snapshot records
    // "listed, not readable", and that is a no - even if a later stamp would succeed.
    const { findAppSince, appSnapshot } = await loadBuildApp();
    const directory = mkdtempSync(join(tmpdir(), 'tn-unreadable-app-'));
    try {
        const name = 'Trilium_Harmony_web-default-signed.app';
        writeFileSync(join(directory, name), 'x'.repeat(10));

        const snapshot = appSnapshot(directory, undefined, () => {
            throw new Error('EBUSY: resource busy or locked');
        });
        assert.deepEqual(snapshot.get(name), { unreadable: true },
            'a listed file whose stamp could not be read is remembered as unreadable, not dropped');

        const claimed = findAppSince({
            directory,
            snapshot,
            // A stamp that would answer "readable, and bigger than before" if it were consulted.
            stamp: () => ({ size: 99, mtimeMs: Date.now() + 1000 })
        });
        assert.equal(claimed, null,
            'a package that could not be read when the run started is not this run\'s product');
    } finally {
        rmSync(directory, { recursive: true, force: true });
    }
});

test('a package rewritten with the same bytes is still this run\'s, on the stamp alone', async () => {
    // The freshness test has two arms: the size moved, or the stamp moved. Everywhere else the
    // fixtures change the length too, so the size arm short-circuits - delete the mtime comparison
    // and every other case stays green. This is the case that depends on the stamp: same ten bytes,
    // rewritten, and only the timestamp says so.
    const { findAppSince, appSnapshot } = await loadBuildApp();
    const directory = mkdtempSync(join(tmpdir(), 'tn-same-bytes-app-'));
    try {
        const name = 'Trilium_Harmony_web-default-signed.app';
        const appPath = join(directory, name);
        const tenBytes = '0123456789';
        writeFileSync(appPath, tenBytes);
        const snapshot = appSnapshot(directory);
        assert.equal(snapshot.get(name).size, tenBytes.length, 'the fixture starts at ten readable bytes');

        writeFileSync(appPath, tenBytes);
        const later = new Date(Date.now() + 5000);
        utimesSync(appPath, later, later);

        assert.equal(findAppSince({ directory, snapshot }), appPath,
            'a rebuild that writes the same bytes still moves the stamp, and that is enough to claim it');
    } finally {
        rmSync(directory, { recursive: true, force: true });
    }
});

test('the page bundle is refreshed before packaging, and --skip-bundle starts nothing', async () => {
    // hvigor only reads `rawfile/standalone/`, so a package built without refreshing it carries
    // whatever pages were there when somebody last ran the bundle step - and nothing in the build
    // log would say so. So the default run refreshes it, and the flag that skips it says it out loud.
    const { main } = await loadBuildApp();
    const { install } = await fakeToolchain();
    const checkout = fakePackagedCheckout();
    const env = { DEVECO_SDK_HOME: install.paths.sdkHome };
    try {
        // Both runs are real builds: the packaging call is the one that writes the artifacts.
        const refreshed = recordingSpawn(0, (call) => {
            if (call === 2) {
                checkout.writeApp();
                checkout.writeHap();
            }
        });
        const ran = runMain(main, { argv: [], env, probe: install.probe, spawn: refreshed.spawn, layout: checkout.layout });

        assert.equal(ran.exitCode, 0, 'the default run is a success:\n' + ran.text);
        assert.equal(refreshed.calls.length, 2, 'the bundle step and then hvigor, and nothing else:\n' + ran.text);

        const bundle = refreshed.calls[0];
        assert.equal(bundle.command, install.paths.nodeBin, 'the bundle step runs on DevEco\'s Node, like build-hap does');
        assert.deepEqual(bundle.args, [checkout.layout.buildStandalone],
            'it is build-standalone.mjs, which owns the bundle, and it takes no flag of ours');
        assert.equal(bundle.options.cwd, checkout.layout.root, 'it runs from the project root');
        assert.equal(bundle.options.env.JAVA_HOME, install.paths.javaHome,
            'the bundle step gets the same assembled environment as hvigor');

        const packaged = refreshed.calls[1];
        assert.ok([packaged.command, ...packaged.args].join(' ').includes('assembleApp'),
            'packaging comes after the bundle, never before it: ' + [packaged.command, ...packaged.args].join(' '));

        const skipped = recordingSpawn(0, (call) => {
            if (call === 1) {
                checkout.writeApp();
                checkout.writeHap();
            }
        });
        const notRefreshed = runMain(main, {
            argv: ['--skip-bundle'],
            env,
            probe: install.probe,
            spawn: skipped.spawn,
            layout: checkout.layout
        });
        assert.equal(notRefreshed.exitCode, 0, '--skip-bundle is a supported run:\n' + notRefreshed.text);
        assert.equal(skipped.calls.length, 1, '--skip-bundle starts no bundle step: ' + notRefreshed.text);
        assert.match(notRefreshed.text, /skip-bundle/i, 'and the run says what it reused:\n' + notRefreshed.text);
        assert.match(notRefreshed.text, /rawfile[\\/]standalone/, 'naming the directory whose contents are packaged:\n'
            + notRefreshed.text);
    } finally {
        rmSync(checkout.root, { recursive: true, force: true });
    }
});

test('a failed bundle step stops before packaging, so no stale package is handed out', async () => {
    const { main } = await loadBuildApp();
    const { install } = await fakeToolchain();
    const checkout = fakePackagedCheckout();
    try {
        // The bundle step fails; hvigor would still be able to package the old bundle, which is
        // exactly the package nobody should receive.
        const calls = [];
        const spawn = (command, args, options) => {
            calls.push({ command, args, options: options ?? {} });
            const status = calls.length === 1 ? 1 : 0;
            return { status, stdout: '', stderr: calls.length === 1 ? 'bundle step exploded' : '', error: undefined };
        };

        const { exitCode, text } = runMain(main, {
            argv: [],
            env: { DEVECO_SDK_HOME: install.paths.sdkHome },
            probe: install.probe,
            spawn,
            layout: checkout.layout
        });

        assert.equal(exitCode, 1, 'a failed bundle step is not a finished package:\n' + text);
        assert.equal(calls.length, 1, 'hvigor is not started at all after the bundle step failed:\n' + text);
        // The header line "refreshing the page bundle - node …build-standalone.mjs" is printed
        // *before* the spawn, so matching the script name proves nothing; what has to be said is the
        // refusal itself.
        assert.match(text, /nothing is packaged from a bundle that did not build/,
            'the run says what it refused to do, not merely which file was involved:\n' + text);
        assert.match(text, /bundle step exploded/, 'and the step\'s own output is quoted above it:\n' + text);
        assert.doesNotMatch(text, /^build-app: APP/m, 'and no package path is printed:\n' + text);
    } finally {
        rmSync(checkout.root, { recursive: true, force: true });
    }
});

test('a failing hvigor exits 1 and names its status, after one attempt', async () => {
    // The other half of "a build that did not finish is not a success": the bundle is fine and the
    // packaging step is what fails. Without this case the branch that reports it never runs, because
    // every other case reaching the second spawn returns 0.
    const { main } = await loadBuildApp();
    const { install } = await fakeToolchain();
    const checkout = fakePackagedCheckout();
    try {
        const calls = [];
        const spawn = (command, args, options) => {
            calls.push({ command, args, options: options ?? {} });
            // first call = the bundle step, everything after it = hvigor
            const status = calls.length === 1 ? 0 : 1;
            return { status, stdout: '', stderr: '', error: undefined };
        };

        const { exitCode, text } = runMain(main, {
            argv: [],
            env: { DEVECO_SDK_HOME: install.paths.sdkHome },
            probe: install.probe,
            spawn,
            layout: checkout.layout
        });

        assert.equal(exitCode, 1, 'a non-zero hvigor is not a build:\n' + text);
        assert.equal(calls.length, 2, 'the bundle step ran, then hvigor exactly once - it is not retried:\n' + text);
        assert.match(text, /hvigor exited with 1/, 'the status is named:\n' + text);
        assert.doesNotMatch(text, /^build-app: APP/m, 'no package is announced for a build that failed:\n' + text);
        assert.doesNotMatch(text, /^build-app: sha256/m, 'and no digest either:\n' + text);
    } finally {
        rmSync(checkout.root, { recursive: true, force: true });
    }
});

test('a step that throws is one line, never a stack trace', async () => {
    // main() ends in a catch so that a bug in the pipeline is a sentence, not a dump: the CLI prints
    // the exit code above it and a stack trace in the middle of a build log reads as a tool crash.
    const { main } = await loadBuildApp();
    const { install } = await fakeToolchain();
    const checkout = fakePackagedCheckout();
    try {
        const exploding = () => {
            throw new Error('the harness made this step explode');
        };

        const { exitCode, text } = runMain(main, {
            argv: ['--skip-bundle'],
            env: { DEVECO_SDK_HOME: install.paths.sdkHome },
            probe: install.probe,
            spawn: exploding,
            layout: checkout.layout
        });

        assert.equal(exitCode, 1, 'a step that threw is a failed build:\n' + text);
        assert.match(text, /build-app: the harness made this step explode/, 'the message is carried out:\n' + text);
        assert.doesNotMatch(text, /^\s+at .*\(/m, 'and no stack trace is printed:\n' + text);
    } finally {
        rmSync(checkout.root, { recursive: true, force: true });
    }
});

// ---------------------------------------------------------------------------
// the file the release build needs and nobody would guess: obfuscation rules
// ---------------------------------------------------------------------------

/**
 * `build-profile.json5` is JSON5: it carries `//` comments the reader is meant to keep. Nothing in
 * this file is inside a string literal that contains `//`, and the `[^:]` guard keeps `https://`
 * out of the stripper's reach, so a regular expression is enough - and it is one line instead of a
 * parser this case does not need.
 */
function stripJson5Comments(text) {
    return text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');
}

/**
 * The names under an **uncommented** option line of a rule file, up to a blank line, a comment or
 * the next option. `-keep-property-name` takes its names on the lines below it, so "the keep list
 * names X" is a claim about that block and not about the text containing X somewhere - the file
 * also documents the options it does not use.
 */
function keptNames(text, option) {
    const lines = text.split(/\r?\n/).map((line) => line.trim());
    const at = lines.indexOf(option);
    assert.notEqual(at, -1, 'the rule file carries an uncommented `' + option + '` line');
    const names = [];
    for (let index = at + 1; index < lines.length; index += 1) {
        const line = lines[index];
        if (line === '' || line.startsWith('#') || line.startsWith('-')) {
            break;
        }
        names.push(line);
    }
    return names;
}

test('the release build has its obfuscation rule file, and obfuscation stays off', async () => {
    // The first of the three traps in this file's header, and the only one that cannot be caught by
    // running the command: `entry/build-profile.json5` names the rule file even though obfuscation is
    // switched off, and hvigor stops the release build with `00304036 Not Found` when the file is not
    // there. "It is off anyway" is exactly how the file gets deleted, and then nobody can build.
    const profilePath = join(repoRoot, 'entry', 'build-profile.json5');
    const rulesPath = join(repoRoot, 'entry', 'obfuscation-rules.txt');

    const profile = JSON.parse(stripJson5Comments(readFileSync(profilePath, 'utf8')));
    const release = (profile.buildOptionSet ?? []).find((set) => set.name === 'release');
    assert.ok(release !== undefined, 'entry/build-profile.json5 still has a release build option set');
    const ruleOptions = release?.arkOptions?.obfuscation?.ruleOptions;
    assert.ok(ruleOptions !== undefined, 'the release set still carries obfuscation.ruleOptions');
    assert.deepEqual(ruleOptions.files, ['./obfuscation-rules.txt'],
        'the rule file the release build reads is the one this task writes');
    assert.equal(ruleOptions.enable, false,
        'obfuscation stays OFF: it renames ArkTS members, and the page bundle reaches the host by name');

    assert.ok(existsSync(rulesPath),
        'entry/obfuscation-rules.txt exists - hvigor requires it even while obfuscation is off');
    const text = readFileSync(rulesPath, 'utf8');
    assert.ok(!text.startsWith('\uFEFF'), 'the file is UTF-8 without a BOM, like the rest of the repository');
    assert.ok(text.trim().length > 200,
        'the file carries a real explanation, not a placeholder: ' + text.trim().length + ' characters');

    assert.match(text, /enable\s*[:=]\s*false|disabled/i,
        'it says in words that obfuscation is deliberately off');
    assert.match(text, /00304036/,
        'and it names the error a missing file produces, so the next person knows why it cannot be deleted');

    // The rule-file's normal shape: `#` comments and option lines that start with `-`
    // (the shape DevEco's own template has - see the one under oh_modules/@ohos/hypium).
    const optionLines = text.split(/\r?\n/).map((line) => line.trim()).filter((line) => line.startsWith('-'));
    assert.ok(optionLines.length > 0, 'it keeps the rule file shape - option lines that start with "-"');
    const enabling = optionLines.filter((line) => /obfuscation/.test(line) && !/^-disable-obfuscation$/.test(line));
    assert.deepEqual(enabling, [],
        'no line of the rule file switches obfuscation on: ' + enabling.join(', '));

    // The keep list is the reason this file is worth reviewing instead of being a stub, and it has
    // to name what obfuscation actually renames: the ArkTS members the page calls through the proxy
    // objects - `window.__triliumHost.httpRequest` (Index.ets:119) and `window.__kitProxy.call`
    // (KitRouter.ets:109). The `__trilium*` names are never identifiers: both sides write them as
    // string literals, so no rule can or needs to keep them. A keep list that keeps the wrong names
    // is worse than none, because it reads as done.
    assert.deepEqual(keptNames(text, '-keep-property-name'), ['httpRequest', 'call'],
        'the uncommented keep list names the two proxied members obfuscation would rename');
    assert.ok(text.includes('__triliumHost'),
        'the file still explains why the __trilium* globals need no keep rule');
    assert.match(text, /string literal/i,
        'and says it in the words that make it checkable: they only ever occur as string literals');

    // The option reference is copied from DevEco's own template, so the path it cites has to be the
    // path in this checkout - a stale `oh_modules/<pkg>` path is a citation nobody can follow.
    const cited = /oh_modules[\\/]\.ohpm[^\s)]*obfuscation-rules\.txt/.exec(text);
    assert.ok(cited !== null, 'the template it cites is named by its real .ohpm path, got '
        + JSON.stringify((text.match(/oh_modules[^\s)]*/g) ?? []).slice(0, 3)));
    assert.ok(existsSync(join(repoRoot, cited[0])), 'and the cited path exists: ' + cited[0]);
});

