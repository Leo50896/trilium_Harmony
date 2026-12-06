#!/usr/bin/env node
/**
 * One build command: from this checkout to a release `.app`, with the environment set inside.
 *
 * PRD MH1, in the words the user confirmed: "one command that walks from the current checkout to a
 * release `.app` and prints the artifact path and its sha256". ADR 0015 chose the shape - a new file
 * beside `build-hap.mjs` rather than a `--release` flag on it - and pinned what it is allowed to do:
 *
 *   1. resolve the toolchain (`toolchain.mjs`), and if it cannot, print every missing piece at once
 *      with a copyable repair line each, then exit 1 (never a stack trace: the reader has an
 *      installation to finish, not a bug to report);
 *   2. refresh the page bundle (`build-standalone.mjs`) unless the caller says there is no need -
 *      hvigor only reads `rawfile/standalone/`, so a stale bundle is a release package with the
 *      wrong pages inside it and nothing in the build log says so;
 *   3. run `hvigorw assembleApp -p product=release -p buildMode=release --no-daemon`, then print the
 *      `.app`, the signed HAP beside it and the package's sha256 (lower case). The package is the
 *      one **this run wrote** - the output directory is photographed before the packaging step, so a
 *      package left by an earlier build is never reported as this one's. The HAP line is the
 *      directory's current signed HAP rather than a proven product of this run: hvigor rewrites it
 *      on every invocation (all four recorded runs executed `SignHap` and `SignApp`), and the case
 *      keeps the line from ever naming the unsigned intermediate.
 *
 *      The product name is written out in the argument list below, and it is `release`: since CRD 0016（签名，2026-11-30）
 *      the first product, `default`, is signed with the **debug** certificate, because that is what a
 *      plain build and DevEco's Run produce and what the phone will install. This command produces the
 *      store package, so it names the product that carries the release signature - a packaging run
 *      without that name signs with the debug certificate, and the store rejects it. It is not a flag:
 *      a caller who forgets to pass it gets a release package anyway, which is the failure this line
 *      exists to make impossible (ADR 0036).
 *
 * Three lines of that are deliberate and easy to lose later. Each of them cost this machine a build
 * before it was written down (HLD §1):
 *
 *   - `--no-daemon` is not a speed setting. A hvigor daemon that is already running keeps the
 *     environment it was started with, so a build through a daemon can succeed with a
 *     `DEVECO_SDK_HOME` that no longer exists (ADR 0005 "背景").
 *   - the signing step starts a bare `java`, so `JAVA_HOME` names DevEco's JBR and
 *     `%JAVA_HOME%\bin` has to be on `PATH` **ahead of the caller's** `PATH`. With only `JAVA_HOME`
 *     set, `PackageHap` answers `spawn java ENOENT`. The assembly is `buildEnv`'s
 *     (build-hap.mjs:119-133): DevEco's Node directory, then DevEco's hvigor directory, then
 *     `%JAVA_HOME%\bin`, then the caller's `PATH` - so the JBR is not the first entry, it only has
 *     to win over whatever JDK the caller's `PATH` would offer.
 *   - `entry/obfuscation-rules.txt` has to exist even though obfuscation is off
 *     (`entry/build-profile.json5` sets `enable: false` and still names the file). Without it hvigor
 *     stops with `00304036 Not Found` and no line a reader can act on.
 *
 * Everything that touches the outside world takes an injected seam (`spawn`, `probe`, `env`, `log`),
 * so `qa/store-ready/T-01/case-01-build-app-command.test.mjs` can assert the argv, the assembled
 * environment and the failure report without running a 40-second build (qa/gaps.md G6 keeps builds
 * out of the shared suite), and so a failing run is a return value instead of `process.exit`.
 *
 * Usage, from the repository root:
 *   node compatibility/build/build-app.mjs
 *   node compatibility/build/build-app.mjs --skip-bundle   # hvigor only: reuse rawfile/standalone/
 *
 * Prerequisite: the upstream tree and its `node_modules` must already be here, because this command
 * refreshes the page bundle but does not take the source or install dependencies (that bookkeeping
 * stays in `build-hap.mjs`, ADR 0015). On a fresh clone, run `node compatibility/build/build-hap.mjs`
 * once first; a checkout that has neither fails at the bundle step, and says so.
 *
 * Exit code 0 = package written, 1 = it was not, with what to do about it printed above.
 */
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { buildEnv, findHap, printMissing, programInvocation } from './build-hap.mjs';
import { resolveToolchain } from './toolchain.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, '..', '..');

/**
 * The product this command packages, in one place - because hvigor writes it into the paths too.
 *
 * The product is not only a signature: it is a directory name. Measured on 2026-11-30 by running this
 * command and reading the disk, with the `release` product applied to the `entry` module:
 *
 *   build/outputs/release/Trilium_Harmony_web-release-signed.app   <- the package
 *   entry/build/release/outputs/default/entry-default-signed.hap   <- the HAP it wraps
 *
 * So the package lives under `build/outputs/<product>/`, and the HAP under
 * `entry/build/<product>/outputs/<target>/` - the product in both, and in the HAP's path it is the
 * segment *before* `outputs` while the segment *after* it is the module TARGET (`default`, from
 * `modules[0].targets[0].name` in `build-profile.json5`), which does not move with the product. The
 * HAP's own file name is `entry-default-signed.hap` - module and target, no product - so nothing in
 * that name can confirm the directory by eye.
 *
 * That is why the argv below and the two directories in `repositoryLayout()` both read this constant
 * instead of each carrying the word: a rename typed in one place and not the other leaves the command
 * watching an empty directory, and the run ends with "hvigor reported success but wrote no .app under
 * …" and exit 1 on a build that did produce a package.
 */
const PRODUCT = 'release';

/**
 * The hvigor invocation the release build is, minus the wrapper itself.
 *
 * Its own function, and deliberately not `hvigorArgs()`: that one pins the *module* task
 * `assembleHap` in debug (build-hap.mjs:82-84), and `.app` packaging is the *project* task over
 * every module in release. Reusing it would hide which of the two a caller is about to run inside a
 * parameter (ADR 0015). `--no-daemon` is last on purpose, for the reason in the header.
 */
export function buildAppArgs() {
    return ['assembleApp', '-p', 'product=' + PRODUCT, '-p', 'buildMode=release', '--no-daemon'];
}

/**
 * The files this command drives, all under one root.
 *
 * A single object instead of four literals so the case can point the whole command at a temporary
 * checkout - there is no way to prove "the path it prints is the one hvigor wrote" against the real
 * outputs directories without either running a build (forbidden in the suite, qa/gaps.md G6) or
 * depending on whatever artifact happens to be lying there.
 *
 * The paths are the ones a packaging run of `PRODUCT` actually writes (see the constant above); the
 * `default` in the HAP's path is the module target, not the product, and stays put.
 */
export function repositoryLayout(root = repoRoot) {
    return {
        root,
        buildStandalone: join(root, 'compatibility', 'build', 'build-standalone.mjs'),
        hapDirectory: join(root, 'entry', 'build', PRODUCT, 'outputs', 'default'),
        appDirectory: join(root, 'build', 'outputs', PRODUCT)
    };
}

/**
 * The `.app` the run produced, or `null`.
 *
 * Its own function, and not `findHap()`: that one only matches `*.hap` (build-hap.mjs:384-398), so
 * pointing it at the packaging directory would find nothing and report a successful build as a
 * failure. A missing directory means "this checkout has never been packaged", which is what a first
 * run looks like - not a failure to print a stack trace for.
 *
 * What it answers is "which package is **in this directory**" - the signed one preferred, because
 * that is what AGC is given; with no signing config only the unsigned one exists, and naming that is
 * better than naming nothing. It does **not** know whether this run wrote that file: a directory
 * listing cannot tell a package from this build apart from one left by the last one, and reporting
 * the stale one is how yesterday's file and yesterday's digest reach the release evidence. For "the
 * package this run produced" use `findAppSince`, which takes the directory's state from before the
 * packaging step.
 *
 * The preference is matched on a **separator** before `signed` (`-signed.app`, `_signed.app`,
 * `.signed.app`), not on the bare suffix: `…-unsigned.app` also ends with `signed.app`, so a plain
 * `/signed\.app$/` would report the *unsigned* package whenever the directory listed it first -
 * which is a directory order, not a fact about the package.
 */
export function findApp(directory, list = readdirSync) {
    const chosen = preferSigned(readAppNames(directory, list));
    return chosen === null ? null : join(directory, chosen);
}

/**
 * The package this run wrote, or `null` - the question the three closing lines are about.
 *
 * `snapshot` is the directory as it was **before** the packaging step (`appSnapshot`). A name that
 * was not there then is this run's; a name that was there is this run's only if its stamp moved
 * (size or mtime), because a rebuild overwrites the same file name. Comparing stamps rather than
 * "mtime >= the start" is deliberate: two events inside one filesystem timestamp tick would tie, and
 * this machine's stale package and a fake build in a case really can be milliseconds apart. A name
 * that was **listed but could not be read** is never this run's: "no stamp" is not "changed", and
 * claiming it would be the very accident this whole comparison exists to stop.
 *
 * One consequence, and it is meant: an incremental hvigor run that decides the package is already
 * up to date and leaves the `.app` untouched is reported as "no package", with exit 1. That is a
 * red that says "build it again", which is the safe side of the choice - the other side is a green
 * that quietly hands out the previous build.
 */
export function findAppSince({ directory, snapshot, list = readdirSync, stamp = statSync }) {
    const fresh = readAppNames(directory, list).filter((name) => {
        const before = snapshot.get(name);
        if (before === undefined) {
            return true;
        }
        if (before.unreadable === true) {
            // Listed before the packaging step, but its stamp could not be read (Windows answers
            // EPERM/EBUSY while something holds the file). "Unknown" is not "changed": a stale
            // package must never become this run's product because a `stat` failed.
            return false;
        }
        try {
            const now = stamp(join(directory, name));
            return now.size !== before.size || now.mtimeMs !== before.mtimeMs;
        } catch {
            return false;
        }
    });
    const chosen = preferSigned(fresh);
    return chosen === null ? null : join(directory, chosen);
}

/**
 * The `.app` names a directory holds, and the stamp each one carries - the "before" picture
 * `findAppSince` compares against.
 *
 * An unreadable or missing directory is an empty snapshot, not an error: a first run has no outputs
 * directory, and that is a state to report, not a stack trace. A name that is *listed* but whose
 * stamp cannot be read is recorded as `{ unreadable: true }` rather than dropped, because a dropped
 * name reads as "not there before" - that is, as this run's product.
 */
export function appSnapshot(directory, list = readdirSync, stamp = statSync) {
    const snapshot = new Map();
    for (const name of readAppNames(directory, list)) {
        try {
            const stat = stamp(join(directory, name));
            snapshot.set(name, { mtimeMs: stat.mtimeMs, size: stat.size });
        } catch {
            snapshot.set(name, { unreadable: true });
        }
    }
    return snapshot;
}

/** The `*.app` names in a directory; empty when the directory is not there or cannot be read. */
function readAppNames(directory, list) {
    let names;
    try {
        names = list(directory);
    } catch {
        return [];
    }
    return names.filter((name) => name.toLowerCase().endsWith('.app'));
}

/** The name to report among `.app` candidates: the signed one when there is one, else the first. */
function preferSigned(names) {
    const signed = names.filter((name) => /(?:^|[-_.])signed\.app$/i.test(name));
    if (signed.length > 0) {
        return signed[0];
    }
    return names.length > 0 ? names[0] : null;
}

/**
 * Runs the packaging task once and reports what came out.
 *
 * The environment is `buildEnv`'s, not a second opinion: the three DevEco directories in front of
 * the caller's `PATH`, `DEVECO_SDK_HOME` and `JAVA_HOME` set. Two build commands that disagree about
 * where the toolchain is are two diagnoses for one failure, so this one reuses the shape rather than
 * repeating it. The output is captured, not inherited, so a failure is judged by this command and
 * printed where the reader is looking; `spawn` is a parameter so the case can watch the call
 * instead of making it.
 */
export function runHvigorApp({ spawn, toolchain, env = {}, cwd }) {
    const invocation = programInvocation(toolchain.hvigorwBin, buildAppArgs());
    const result = spawn(invocation.command, invocation.args, {
        cwd,
        env: buildEnv(toolchain, env),
        encoding: 'utf8',
        // The default 1 MB cap truncates a long failure log into `ENOBUFS`, and a truncated failure
        // log reads as a different failure.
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
 * Refreshes `rawfile/standalone/` by starting `build-standalone.mjs`, which owns that step.
 *
 * hvigor reads `rawfile/standalone/` and copies it into the package; it does not care where the
 * files came from. So a package built without this step carries whatever the last bundle left
 * behind, and the build log looks exactly the same either way. The bookkeeping of *that* step -
 * taking the upstream tree, installing its dependencies - stays in `build-hap.mjs`; this command
 * starts the bundle itself and reports a failure of it as a failure of the build.
 */
export function runBundleStep({ spawn, toolchain, env = {}, cwd, script }) {
    const result = spawn(toolchain.nodeBin, [script], {
        cwd,
        env: buildEnv(toolchain, env),
        encoding: 'utf8',
        maxBuffer: 64 * 1024 * 1024
    });
    return {
        status: result.status,
        error: result.error,
        stdout: result.stdout ?? '',
        stderr: result.stderr ?? ''
    };
}

/**
 * `printMissing` is `build-hap.mjs`'s, so a machine without DevEco Studio is diagnosed once and in
 * one shape. But its text is written for the other command: it prefixes every line `build-hap:` and
 * closes with "run … build-hap.mjs". A reader who ran this command and follows that line builds a
 * debug HAP and still has no package, so the two names are rewritten on the way out - the shared
 * function stays shared and untouched (ADR 0015), and only the sink is ours.
 */
function printMissingForApp(toolchain, warn) {
    printMissing(toolchain, (line) => warn(String(line)
        .replaceAll('build-hap:', 'build-app:')
        .replaceAll('compatibility/build/build-hap.mjs', 'compatibility/build/build-app.mjs')));
}

/**
 * The whole command, as one function with every seam injected: `env`, `probe`, `spawn`, the two log
 * sinks and the layout. Returns the exit code instead of calling `process.exit`, so a failing run is
 * a value a case can assert on, and so the CLI cannot exit in the middle of a message.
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
    try {
        // Step 1: the toolchain.
        const toolchain = resolveToolchain(env, probe);
        for (const note of toolchain.notes) {
            log(note);
        }
        if (toolchain.missing.length > 0) {
            printMissingForApp(toolchain, warn);
            warn('build-app: once those are in place, run this command again: node compatibility/build/build-app.mjs');
            return 1;
        }
        log('build-app: toolchain ok - ' + toolchain.source + ' (' + toolchain.root + ')');

        // Step 2: the pages that go into the package.
        if (skipBundle) {
            log('build-app: --skip-bundle - packaging entry/src/main/resources/rawfile/standalone/ as it is');
        } else {
            log('build-app: refreshing the page bundle - node ' + layout.buildStandalone);
            const bundled = runBundleStep({
                spawn,
                toolchain,
                env,
                cwd: layout.root,
                script: layout.buildStandalone
            });
            printOutput(bundled, log, warn);
            if (bundled.status !== 0) {
                warn('build-app: the bundle step (compatibility/build/build-standalone.mjs) failed; see its '
                    + 'output above - nothing is packaged from a bundle that did not build.');
                return 1;
            }
        }

        // Step 3: package. What goes in is what step 2 left in `rawfile/standalone/`. The output
        // directory is photographed first, because a package that is already there is not this
        // build's product and must never be reported as one.
        log('build-app: hvigorw ' + buildAppArgs().join(' '));
        const beforePackaging = appSnapshot(layout.appDirectory);
        const built = runHvigorApp({ spawn, toolchain, env, cwd: layout.root });
        printOutput(built, log, warn);
        if (built.status !== 0) {
            warn('build-app: hvigor exited with ' + built.status + ' - no package was produced.');
            return 1;
        }

        // Step 4: say what came out. Three lines, last, where they can be copied out of a long log -
        // and only for a package this run wrote: "hvigor said yes" is not "a package exists".
        // The HAP is reported beside the package because it is the file the device installs: the
        // `.app` does not sideload at all (HLD X1), so the two are not interchangeable.
        const app = findAppSince({ directory: layout.appDirectory, snapshot: beforePackaging });
        if (app === null) {
            const stale = findApp(layout.appDirectory);
            warn('build-app: hvigor reported success but wrote no .app under ' + layout.appDirectory
                + (stale === null
                    ? ''
                    : ' - only a package from an earlier build is there, and this run did not write it'));
            return 1;
        }
        const hap = findHap(layout.hapDirectory);
        if (hap === null) {
            warn('build-app: a package was written but no HAP is beside it under ' + layout.hapDirectory
                + ' - the package wraps that HAP, so this tree is not the one that was built.');
            return 1;
        }
        log('');
        log('build-app: APP      ' + app);
        log('build-app: HAP      ' + hap);
        log('build-app: sha256   ' + sha256OfFile(app));
        return 0;
    } catch (error) {
        // A stack trace is for a bug in this file. Everything a person can act on is printed above
        // and exits 1; anything else is named here in one line rather than dumped.
        warn('build-app: ' + (error?.message ?? String(error)));
        return 1;
    }
}

/** The digest of a file, lower case - the form `Get-FileHash` has to be lower-cased to match. */
function sha256OfFile(path) {
    return createHash('sha256').update(readFileSync(path)).digest('hex');
}

function printOutput(result, log, warn) {
    const text = ((result.stdout ?? '') + (result.stderr ?? '')).trimEnd();
    if (text !== '') {
        (result.status === 0 ? log : warn)(text);
    }
    if (result.error !== undefined) {
        warn('build-app: could not start the step: ' + (result.error.message ?? String(result.error)));
    }
}

// ---------------------------------------------------------------------------
// command line
// ---------------------------------------------------------------------------

const isEntryPoint = process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isEntryPoint) {
    // `main` returns the code; setting it here rather than exiting keeps the last line of output
    // from being lost - and the last line is the digest somebody is copying.
    process.exitCode = main({ argv: process.argv.slice(2), env: process.env });
}
