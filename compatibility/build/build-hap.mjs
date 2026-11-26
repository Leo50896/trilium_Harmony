#!/usr/bin/env node
/**
 * One build command: from this checkout to an installable HAP, with the environment set inside.
 *
 * PRD R5, in the words the user confirmed: "从当前检出到 HAP 一条命令完成；命令内部设置环境，缺环境时
 * 给出能照做的修复提示". ADR 0005 chose this shape - a Node wrapper - and pinned what it is allowed
 * to do, four things (CRD 0013 added the install in between, because a clean checkout has source
 * but no dependencies):
 *
 *   1. resolve the toolchain (`toolchain.mjs`), and if it cannot, print every missing piece at
 *      once with a copyable repair line each, then exit 1 (never a stack trace: the reader has a
 *      fix to make, not a bug to report);
 *   2. take the upstream source if this checkout has none (`fetch-upstream.mjs`, T-06) - the
 *      judgement is on `Trilium-0.107.0/Trilium-0.107.0`, the inner layer `build-standalone.mjs`
 *      reads, so a tree that is already there costs no network;
 *   3. install the upstream dependencies when they are not there (`pnpm install --frozen-lockfile`
 *      in the upstream tree, CRD 0013): `.gitignore` keeps `node_modules` out of git, so "the
 *      current checkout" that R5 starts from never has them, and `build-standalone.mjs` refuses to
 *      build without them. It runs once - a second build finds them and says so;
 *   4. run `build-standalone.mjs` (T-03's file, not this one) - the step that checks the pinned
 *      upstream inputs, builds the bundle, replaces `rawfile/standalone/` and writes the manifest;
 *   5. run `hvigorw --mode module -p product=default assembleHap --no-daemon`, then print the HAP
 *      and the manifest's sha256 (lower case).
 *
 * Two lines of that are deliberate and easy to lose later:
 *
 *   - `--no-daemon` is not a speed setting. A hvigor daemon that is already running keeps the
 *     environment it was started with, so a build through a daemon can succeed with an
 *     `DEVECO_SDK_HOME` that no longer exists (ADR 0005 "背景").
 *   - the manifest digest is printed twice, once by `build-standalone.mjs:424` in the middle of
 *     the run and once at the end here. That is not two readings of two values: it is the same
 *     value, and R6's check (M0 DoD 5) compares it. If the two ever disagree, that is a bug, and
 *     this command says so instead of printing a second plausible number.
 *
 * Everything that touches the outside world takes an injected seam (`spawn`, `probe`, `env`,
 * `log`), so `qa/T-05/build-hap.test.mjs` can assert the command line, the assembled environment
 * and the failure report without running a two-minute build (qa/gaps.md G6 keeps builds out of the
 * shared suite).
 *
 * Usage, from the repository root:
 *   node compatibility/build/build-hap.mjs
 *   node compatibility/build/build-hap.mjs --skip-bundle   # no source, no install, no bundle: hvigor only
 *
 * Exit code 0 = HAP written, 1 = it was not, with what to do about it printed above.
 */
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { delimiter as pathDelimiter, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { resolvePnpm, resolveToolchain } from './toolchain.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, '..', '..');
const buildStandalonePath = join(here, 'build-standalone.mjs');
const fetchUpstreamPath = join(here, 'fetch-upstream.mjs');
const manifestPath = join(repoRoot, 'compatibility', 'dist-manifest.sha256');
const hapDirectory = join(repoRoot, 'entry', 'build', 'default', 'outputs', 'default');

/**
 * How to start a program that is a Windows script rather than an executable: `hvigorw` is a `.bat`
 * and `pnpm` is a `.cmd`, and `CreateProcess` cannot start either - `spawnSync` answers `EINVAL`
 * before any process exists. So those two go through the command interpreter the way a person's
 * shell does, `cmd /d /s /c ""<script>" <args>"`: the doubled quotes are the only form that
 * survives a path with a space in it, and "DevEco Studio" has one, which is why
 * `windowsVerbatimArguments` is on (the default argument quoting would eat them). A real
 * executable, and anything on POSIX, is started directly.
 */
export function programInvocation(binary, args) {
    if (process.platform !== 'win32' || !/\.(cmd|bat)$/i.test(binary)) {
        return { command: binary, args, windowsVerbatimArguments: false };
    }
    return {
        command: process.env.ComSpec ?? 'cmd.exe',
        args: ['/d', '/s', '/c', '""' + binary + '" ' + args.join(' ') + '"'],
        windowsVerbatimArguments: true
    };
}

/** The hvigor invocation PRD R5 pins, minus the wrapper itself. `--no-daemon` is last on purpose. */
export function hvigorArgs() {
    return ['--mode', 'module', '-p', 'product=default', 'assembleHap', '--no-daemon'];
}

/**
 * How to start the wrapper, which is not the same thing on both platforms.
 *
 * Kept as its own name because it is the line the task row talks about; the platform detail lives
 * in `programInvocation`, which `pnpm` needs for the same reason.
 */
export function hvigorCommand(toolchain, args = hvigorArgs()) {
    return programInvocation(toolchain.hvigorwBin, args);
}

/**
 * The one install command: `pnpm install --frozen-lockfile`.
 *
 * `--frozen-lockfile` is not an optimisation. The upstream tree is read-only by rule
 * (`docs/design/hld-…` "三条不可动": 上游树 Trilium-0.107.0/ 只读), and a plain `pnpm install` is
 * allowed to rewrite `pnpm-lock.yaml` when it disagrees with a `package.json`. Pinned sources are
 * the whole reason this repository can claim a bundle came from a tag, so the install either
 * matches the lock file or says so.
 */
export function installArgs() {
    return ['install', '--frozen-lockfile'];
}

/**
 * The environment hvigor is started with: three of the four toolchain paths, in front of whatever
 * the caller had.
 *
 * `DEVECO_SDK_HOME` is the one hvigor reports as an unreadable error when it is missing; the
 * `PATH` order is what makes `hvigorw.bat` find DevEco's Node 24 (it calls a bare `node`) and the
 * signing step find the JBR (it calls a bare `java`); `JAVA_HOME` is set for the same reason, so
 * that neither lookup can wander off to a system copy. The caller's `PATH` stays at the back,
 * where an older Node or a different JDK cannot win.
 */
export function buildEnv(toolchain, env = {}) {
    const entries = [
        toolchain.nodeBin === null ? null : dirname(toolchain.nodeBin),
        toolchain.hvigorwBin === null ? null : dirname(toolchain.hvigorwBin),
        toolchain.javaHome === null ? null : join(toolchain.javaHome, 'bin'),
        env.PATH
    ].filter((entry) => typeof entry === 'string' && entry !== '');

    return {
        ...env,
        DEVECO_SDK_HOME: toolchain.sdkHome,
        JAVA_HOME: toolchain.javaHome,
        PATH: entries.join(pathDelimiter)
    };
}

/**
 * Runs `assembleHap` once and reports what came out.
 *
 * The output is captured, not inherited: a failing build is judged by this command, so its stdout
 * and stderr are worth keeping and printing in the right place rather than interleaving with a
 * progress line. `spawn` is a parameter so the case can watch the call instead of making it.
 */
export function runHvigor({ spawn, toolchain, env = {}, cwd }) {
    const invocation = hvigorCommand(toolchain);
    const result = spawn(invocation.command, invocation.args, {
        cwd,
        env: buildEnv(toolchain, env),
        encoding: 'utf8',
        // The default 1 MB cap would truncate a long failure log into `ENOBUFS`, and a truncated
        // failure log reads as a different failure.
        maxBuffer: 64 * 1024 * 1024,
        windowsVerbatimArguments: invocation.windowsVerbatimArguments
    });
    return {
        status: result.status,
        error: result.error,
        stdout: result.stdout ?? '',
        stderr: result.stderr ?? ''
    };
}

/**
 * The files this command drives, all under one root.
 *
 * A single object instead of five literals so the case can point the whole command at a temporary
 * checkout - there is no way to prove "the HAP path it prints is the one hvigor wrote" against the
 * real outputs directory without either running a build (forbidden in the suite, qa/gaps.md G6) or
 * depending on whatever artifact happens to be lying there.
 */
export function repositoryLayout(root = repoRoot) {
    return {
        root,
        buildStandalone: join(root, 'compatibility', 'build', 'build-standalone.mjs'),
        fetchUpstream: join(root, 'compatibility', 'build', 'fetch-upstream.mjs'),
        manifest: join(root, 'compatibility', 'dist-manifest.sha256'),
        hapDirectory: join(root, 'entry', 'build', 'default', 'outputs', 'default')
    };
}

/**
 * The upstream source directory, from `upstream.json` and never written down here.
 *
 * `upstream.directory` is `Trilium-0.107.0/Trilium-0.107.0` - two layers, and the inner one is what
 * `build-standalone.mjs:48` reads. The fetch step (T-06) judges the same layer, so a fetch that is
 * started here is a fetch that will really do something; an outer directory on its own is not
 * source and would leave the bundle step failing on a missing `package.json`.
 */
export function upstreamDirectory() {
    const file = JSON.parse(readFileSync(join(here, 'upstream.json'), 'utf8'));
    const directory = file?.upstream?.directory;
    if (typeof directory !== 'string' || directory === '') {
        throw new Error(join(here, 'upstream.json') + ' has no upstream.directory - there is no way to know '
            + 'which tree the bundle step reads');
    }
    return directory;
}

/**
 * The whole command, as one function with every seam injected: `env`, `probe`, `spawn`, the two log
 * sinks and the layout. Returns the exit code instead of calling `process.exit`, so a failing run
 * is a value a case can assert on (and so the CLI cannot exit in the middle of a message).
 */
export function main({
    argv = [],
    env = {},
    probe = existsSync,
    spawn = spawnSync,
    log = console.log,
    warn = console.error,
    layout = repositoryLayout()
} = {}) {
    const skipBundle = argv.includes('--skip-bundle');
    let bundleDigest = null;
    try {
        const toolchain = resolveToolchain(env, probe);
        for (const note of toolchain.notes) {
            log(note);
        }
        if (toolchain.missing.length > 0) {
            printMissing(toolchain, warn);
            return 1;
        }
        log('build-hap: toolchain ok - ' + toolchain.source + ' (' + toolchain.root + ')');

        // Step 2: the upstream source, only when this checkout has none. The judgement is on the
        // inner layer `build-standalone.mjs:48` reads, so an outer directory alone still means
        // "no source"; a tree that is there means the fetch step is not even started.
        if (!skipBundle) {
            const upstream = join(layout.root, ...upstreamDirectory().split('/'));
            if (probe(upstream)) {
                log('build-hap: upstream source is already in place - not going to the network');
            } else {
                log('build-hap: no upstream source at ' + upstream + ' - taking it (this needs the network once)');
                const fetched = spawn(toolchain.nodeBin, [layout.fetchUpstream], {
                    cwd: layout.root,
                    env: buildEnv(toolchain, env),
                    encoding: 'utf8',
                    maxBuffer: 64 * 1024 * 1024
                });
                printOutput(fetched, log, warn);
                if (fetched.status !== 0) {
                    warn('build-hap: taking the upstream source failed - the steps above put it in place by hand.');
                    return 1;
                }
            }

            // Step 3, the dependencies: a fresh tree has none, and the bundle step refuses to run
            // without them (CRD 0013). Installing is announced, because it is the one slow step of
            // a first build and the only one that reaches the network after the source is taken.
            const dependencies = join(upstream, 'node_modules');
            if (probe(dependencies)) {
                log('build-hap: upstream dependencies are already installed - not running pnpm');
            } else {
                const pnpm = resolvePnpm(env, probe);
                if (pnpm.missing.length > 0) {
                    printMissing(pnpm, warn);
                    return 1;
                }
                log('build-hap: installing upstream dependencies (first build only): pnpm install in ' + upstream);
                const installed = runInstall({
                    spawn,
                    pnpmBin: pnpm.pnpmBin,
                    env: buildEnv(toolchain, env),
                    cwd: upstream
                });
                printOutput(installed, log, warn);
                if (installed.status !== 0) {
                    warn('build-hap: installing the upstream dependencies failed - the bundle step needs them, '
                        + 'so this run stops here.');
                    return 1;
                }
            }

            // Step 4, the bundle: T-03's step, started here and not re-implemented.
            const bundled = runBundle({ spawn, toolchain, env, cwd: layout.root, skip: false, script: layout.buildStandalone });
            printOutput(bundled, log, warn);
            if (bundled.status !== 0) {
                warn('build-hap: the bundle step (compatibility/build/build-standalone.mjs) failed; see its output above.');
                return 1;
            }
            bundleDigest = digestFromBundleOutput(bundled.stdout);
        } else {
            log('build-hap: --skip-bundle - reusing entry/src/main/resources/rawfile/standalone/ as it is');
        }

        // Step 5: the HAP.
        log('build-hap: hvigorw ' + hvigorArgs().join(' '));
        const built = runHvigor({ spawn, toolchain, env, cwd: layout.root });
        printOutput(built, log, warn);
        if (built.status !== 0) {
            warn('build-hap: hvigor exited with ' + built.status + ' - the HAP was not produced.');
            return 1;
        }

        // Step 6: say what came out, once, at the end, where it can be copied.
        const hap = findHap(layout.hapDirectory);
        if (hap === null) {
            warn('build-hap: hvigor reported success but wrote no HAP under ' + layout.hapDirectory);
            return 1;
        }
        const summary = summarizeManifest(readFileSync(layout.manifest, 'utf8'));
        if (bundleDigest !== null && bundleDigest !== summary.sha256) {
            // ADR 0005: two different digests here is a bug in the pipeline, not two readings of
            // the same value, and printing one of them would hide it.
            warn('build-hap: the digest the bundle step printed (' + bundleDigest + ') is not the digest of '
                + layout.manifest + ' (' + summary.sha256 + ') - those must be the same value');
            return 1;
        }
        printSummary(hap, summary, log);
        return 0;
    } catch (error) {
        // A stack trace is for a bug in this file. Everything a person can act on is printed above
        // and exits 1; anything else is named here in one line rather than dumped.
        warn('build-hap: ' + (error?.message ?? String(error)));
        return 1;
    }
}

/** The digest the bundle step printed, when it printed one; `null` when it printed none. */
function digestFromBundleOutput(stdout) {
    const match = /manifest sha256 ([0-9a-fA-F]{64})/.exec(stdout ?? '');
    return match === null ? null : match[1].toLowerCase();
}

function printOutput(result, log, warn) {
    const text = ((result.stdout ?? '') + (result.stderr ?? '')).trimEnd();
    if (text !== '') {
        (result.status === 0 ? log : warn)(text);
    }
    if (result.error !== undefined) {
        warn('build-hap: could not start the step: ' + (result.error.message ?? String(result.error)));
    }
}

function printSummary(hap, summary, log) {
    log('');
    log('build-hap: HAP      ' + hap);
    log('build-hap: packed-files ' + summary.packedFiles);
    log('build-hap: packed-bytes ' + summary.packedBytes);
    log('build-hap: manifest sha256 ' + summary.sha256);
}

/**
 * The report a machine without DevEco Studio gets: every missing piece, then the line that fixes
 * it, in the same order, so `missing[i]` and `hints[i]` are read together. Printed rather than
 * thrown: the reader has an installation to finish, not a bug to file.
 */
export function printMissing(toolchain, warn = console.error) {
    warn('build-hap: this machine cannot run the build yet.');
    warn('build-hap: ' + toolchain.missing.length + ' piece(s) are missing; each line below fixes one of them, in order:');
    warn('');
    toolchain.missing.forEach((name, index) => {
        warn('  [' + (index + 1) + '] ' + name + ' - ' + describeMissing(name));
        warn('      ' + toolchain.hints[index]);
    });
    warn('');
    warn('build-hap: after that, run the same command again: node compatibility/build/build-hap.mjs');
}

/** One sentence per missing piece, saying what the build needs it for. */
function describeMissing(name) {
    switch (name) {
        case 'sdkHome':
            return 'the HarmonyOS SDK; hvigor reads it from DEVECO_SDK_HOME';
        case 'hvigorwBin':
            return 'hvigor\'s wrapper (DevEco Studio tools/hvigor/bin), and the Node 24 beside it';
        case 'javaHome':
            return 'DevEco\'s JBR; the signing step starts a bare `java`';
        case 'pnpmBin':
            return 'the package manager the upstream dependencies are installed with (pnpm 12)';
        default:
            return 'needed by the build';
    }
}

/**
 * The HAP the run produced, or `null`.
 *
 * `assembleHap` writes both a signed and an unsigned HAP into the same directory (plus a
 * `mapping/` folder and `pack.info`), and only the signed one can be installed, so it is preferred;
 * when a signing config is absent only the unsigned one exists and reporting that is better than
 * reporting nothing. A missing directory means "this checkout has never been built", which is what
 * a first run looks like - not a failure to print a stack trace for.
 */
export function findHap(directory, list = readdirSync) {
    let names;
    try {
        names = list(directory);
    } catch {
        return null;
    }
    const candidates = names.filter((name) => name.toLowerCase().endsWith('.hap'));
    if (candidates.length === 0) {
        return null;
    }
    const signed = candidates.filter((name) => /(?:^|[-_.])signed\.hap$/i.test(name));
    const chosen = signed.length > 0 ? signed[0] : candidates[0];
    return join(directory, chosen);
}

/**
 * What the manifest says about what got packed, and its own digest.
 *
 * The digest is `sha256` of the manifest text, exactly as `build-standalone.mjs:424` computes it,
 * and it is lower case on purpose: ADR 0006's repeatability check reads the same number through
 * `Get-FileHash`, which prints upper case, and compares after lower-casing one side. Printing upper
 * case here would put a second, disagreeing-looking number in front of that check.
 */
export function summarizeManifest(text) {
    const packedFiles = /^packed-files (\d+)$/m.exec(text);
    const packedBytes = /^packed-bytes (\d+)$/m.exec(text);
    if (packedFiles === null || packedBytes === null) {
        throw new Error('the manifest carries no packed-files/packed-bytes line - it is not the file '
            + 'build-standalone.mjs writes, so there is nothing to report');
    }
    return {
        packedFiles: Number(packedFiles[1]),
        packedBytes: Number(packedBytes[1]),
        sha256: createHash('sha256').update(text).digest('hex')
    };
}

/**
 * Installs the upstream dependencies, which a clean checkout does not have.
 *
 * `.gitignore` keeps the upstream tree and everything under it out of git, so "the current
 * checkout" that R5 starts from has source and no `node_modules` - and `build-standalone.mjs`
 * refuses to build without them (CRD 0013). This is the step that makes one command enough. It
 * runs only when they are missing, so a second build does not spend six minutes in pnpm.
 */
export function runInstall({ spawn, pnpmBin, env = {}, cwd }) {
    const invocation = programInvocation(pnpmBin, installArgs());
    const result = spawn(invocation.command, invocation.args, {
        cwd,
        env,
        encoding: 'utf8',
        maxBuffer: 64 * 1024 * 1024,
        windowsVerbatimArguments: invocation.windowsVerbatimArguments
    });
    return {
        status: result.status,
        error: result.error,
        stdout: result.stdout ?? '',
        stderr: result.stderr ?? ''
    };
}

/**
 * Runs the bundle step - `build-standalone.mjs`, which T-03 owns and this file does not - or
 * steps over it when the caller asked for that.
 *
 * `--skip-bundle` exists because the bundle is the slow half (a Vite build of the upstream app) and
 * changing anything on the HarmonyOS side does not need it: `rawfile/standalone/` is already the
 * right bundle, and hvigor only reads it. It is off by default, so the one command R5 asks for
 * still produces a HAP from a checkout nobody has built in.
 */
export function runBundle({ spawn, toolchain, env = {}, cwd, skip = false, script = buildStandalonePath }) {
    if (skip) {
        return { skipped: true, status: 0, stdout: '', stderr: '' };
    }
    const result = spawn(toolchain.nodeBin, [script], {
        cwd,
        env: buildEnv(toolchain, env),
        encoding: 'utf8',
        maxBuffer: 64 * 1024 * 1024
    });
    return {
        skipped: false,
        status: result.status,
        error: result.error,
        stdout: result.stdout ?? '',
        stderr: result.stderr ?? ''
    };
}

// ---------------------------------------------------------------------------
// command line
// ---------------------------------------------------------------------------

const isEntryPoint = process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isEntryPoint) {
    // `main` returns the code; setting it here rather than exiting keeps the last line of output
    // from being lost, which is the line the reader is looking for.
    process.exitCode = main({ argv: process.argv.slice(2), env: process.env });
}
