// T-01 · DoD item 1 — qa/store-ready/T-01/case-07-build-app-closing-lines.test.mjs
//
// Task:   T-01 (job `store-ready`, milestone M1)
// Traces: T-01 DoD item 1 — "run `node compatibility/build/build-app.mjs` from the repository root
//         and it succeeds once (exit 0); the `.app` path and the lower-case sha256 can be copied out
//         of the output". Plan case 07.
// Proves: a run that exits 0 ends in exactly these three lines, in this order,
//             build-app: APP    <the .app this run wrote>
//             build-app: HAP    <the signed HAP beside it>
//             build-app: sha256 <64 lower-case hex>
//         and both printed paths name real, non-empty regular files on disk.
//
// What reddens it (each of these was seen go red before this file was handed over):
//   - the three lines in any other order, or one of them missing, or a fourth line after them;
//   - a digest that is upper case, or not exactly 64 hex characters;
//   - an APP/HAP path that does not resolve to the file this run's packaging call wrote;
//   - a second `build-app: APP` line, which would name two packages in one run.
//
// Deliberately NOT here, so this case is one item and not a second copy of the whole task:
// the digest's VALUE is case 08's; the argv is 02/03; the child environment is 04; the
// missing-toolchain report is 05. The engineer's own case-01 also asserts these three labels, on a
// fixture whose files are already on disk before the run. The difference is on purpose: this case
// drives the DEFAULT path (no `--skip-bundle`) and requires the two files to be created BY the run,
// because "the path you copy into the evidence file is this build's package, not yesterday's" is
// the failure this command exists to prevent.
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';

// From this file, not from `process.cwd()`: the path is `qa/store-ready/T-01`, three levels under the
// repository root. Resolving it here means the case runs the same from anywhere, and means a
// throwaway copy of the tree — the one used to watch this case go red — imports the copy's
// `build-app.mjs` instead of this tree's.
const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, '..', '..', '..');
const buildAppPath = join(repoRoot, 'compatibility', 'build', 'build-app.mjs');

const NODE_EXE = process.platform === 'win32' ? 'node.exe' : 'node';
const HVIGORW = process.platform === 'win32' ? 'hvigorw.bat' : 'hvigorw';

/** The three closing lines, as the DoD writes them. Anchored, and the whitespace after the label is
 *  `\s+` rather than one space: the command pads the three labels into a column so the paths line up
 *  in the evidence file, and the DoD pins the labels and the order, not the column width. */
const APP_LINE = /^build-app: APP\s+(\S.*)$/;
const HAP_LINE = /^build-app: HAP\s+(\S.*)$/;
const DIGEST_LINE = /^build-app: sha256\s+([0-9a-f]{64})$/;
const ANY_CLOSING_LINE = /^build-app: (APP|HAP|sha256)\b/;

/**
 * A DevEco Studio installation that exists only in this fixture.
 *
 * `probe` answers from this set and nothing else, so a branch that "finds" a path the fixture does
 * not contain is a branch that invented it. `DEVECO_SDK_HOME` naming `sdkHome` is the first branch
 * `resolveToolchain` tries, so the resolution is the same on every machine — including this one,
 * whose `FALLBACK_ROOTS` would otherwise answer.
 */
function fakeInstall(root) {
    const paths = {
        nodeBin: join(root, 'tools', 'node', NODE_EXE),
        hvigorwBin: join(root, 'tools', 'hvigor', 'bin', HVIGORW),
        sdkHome: join(root, 'sdk'),
        javaHome: join(root, 'jbr')
    };
    const existing = new Set([
        paths.nodeBin,
        paths.hvigorwBin,
        paths.sdkHome,
        paths.javaHome,
        join(paths.javaHome, 'bin')
    ]);
    return { root, paths, probe: (candidate) => existing.has(candidate) };
}

/**
 * A checkout whose two outputs directories exist and are empty.
 *
 * Empty is the point: both files must be absent before the run, so that the paths the command prints
 * can only be the ones the packaging call below writes.
 */
function fakeCheckout(root) {
    const appDirectory = join(root, 'build', 'outputs', 'default');
    const hapDirectory = join(root, 'entry', 'build', 'default', 'outputs', 'default');
    mkdirSync(appDirectory, { recursive: true });
    mkdirSync(hapDirectory, { recursive: true });
    return {
        layout: {
            root,
            buildStandalone: join(root, 'compatibility', 'build', 'build-standalone.mjs'),
            hapDirectory,
            appDirectory
        },
        // The names `assembleApp` writes in this repository: the signed package, and the signed HAP
        // beside it that the device installs.
        appFile: join(appDirectory, 'Trilium_Harmony_web-default-signed.app'),
        hapFile: join(hapDirectory, 'entry-default-signed.hap')
    };
}

/**
 * The fake `spawn`: it records every call, and the packaging call is the one that produces the two
 * files. A real `spawnSync` is never reached, so no hvigor runs (qa/gaps.md G6 keeps builds out of
 * the shared suite).
 *
 * Both calls return success and a little build-log text, because `printOutput` echoes it: the closing
 * three lines have to be the LAST three even with a build log above them, and that is what this
 * fixture makes possible to observe.
 */
function packagingSpawn({ appFile, hapFile, appBytes, hapBytes }) {
    const calls = [];
    const spawn = (command, args, options) => {
        const flat = [command, ...(args ?? [])].map(String).join(' ');
        calls.push({ command, args, options, flat });
        if (flat.includes('assembleApp')) {
            // The packaging task has just finished. These two files did not exist a moment ago.
            writeFileSync(appFile, appBytes);
            writeFileSync(hapFile, hapBytes);
            return {
                status: 0,
                stdout: 'hvigor: assembleApp OK - 2 tasks executed\nhvigor: package written',
                stderr: ''
            };
        }
        return { status: 0, stdout: 'build-standalone: bundle refreshed', stderr: '' };
    };
    return { calls, spawn };
}

test('a run that exits 0 ends in APP, HAP and sha256 - in that order - naming the files it wrote', async () => {
    assert.ok(existsSync(buildAppPath),
        'the command this case is about exists: ' + buildAppPath);
    const { main } = await import(pathToFileURL(buildAppPath).href);

    const root = mkdtempSync(join(tmpdir(), 'tn-t01-case07-'));
    try {
        const install = fakeInstall(join(root, 'deveco'));
        const checkout = fakeCheckout(join(root, 'checkout'));
        const appBytes = 'signed package bytes: the digest value is case 08, this case wants its shape';
        const hapBytes = 'signed hap bytes, a different length on purpose so the two cannot be swapped';

        // Precondition, asserted rather than assumed: nothing is on disk yet, so whatever the command
        // prints below can only come from this run.
        assert.equal(existsSync(checkout.appFile), false, 'precondition: no .app exists before the run');
        assert.equal(existsSync(checkout.hapFile), false, 'precondition: no HAP exists before the run');

        const { calls, spawn } = packagingSpawn({ ...checkout, appBytes, hapBytes });
        const lines = [];
        const warnings = [];
        const transcript = () => lines.concat(warnings.map((line) => 'warn: ' + line)).join('\n');

        const exitCode = main({
            // The default path the DoD names: the page bundle, then the package. Not `--skip-bundle`.
            argv: [],
            env: { DEVECO_SDK_HOME: install.paths.sdkHome, PATH: join(root, 'caller-bin') },
            probe: install.probe,
            spawn,
            log: (line) => lines.push(String(line)),
            warn: (line) => warnings.push(String(line)),
            layout: checkout.layout
        });

        assert.equal(exitCode, 0, 'a run that produced a package is a success:\n' + transcript());

        // The packaging call ran once, and the files appeared during it. Without this the three lines
        // below could be describing a package that was already lying there.
        const packagingCalls = calls.filter((call) => call.flat.includes('assembleApp'));
        assert.equal(packagingCalls.length, 1,
            'the packaging task ran exactly once:\n' + calls.map((call) => call.flat).join('\n'));
        assert.ok(existsSync(checkout.appFile), 'the run wrote the .app:\n' + transcript());
        assert.ok(existsSync(checkout.hapFile), 'the run wrote the HAP:\n' + transcript());

        // --- the three closing lines, in this order -------------------------------------------
        // `slice(-3)` is the order test: each regex is anchored to its own label, so a run that
        // printed HAP before APP, or put the digest in the middle, fails on the label.
        const closing = lines.slice(-3);
        assert.equal(closing.length, 3,
            'the run printed at least the three closing lines:\n' + transcript());

        const appMatch = APP_LINE.exec(closing[0]);
        assert.ok(appMatch !== null,
            'the third-from-last line names the package as `build-app: APP <path>`, got '
            + JSON.stringify(closing[0]) + ':\n' + transcript());

        const hapMatch = HAP_LINE.exec(closing[1]);
        assert.ok(hapMatch !== null,
            'the second-from-last line names the HAP as `build-app: HAP <path>`, got '
            + JSON.stringify(closing[1]) + ':\n' + transcript());

        const digestMatch = DIGEST_LINE.exec(closing[2]);
        assert.ok(digestMatch !== null,
            'the last line is the sha256 as `build-app: sha256 <64 lower-case hex>`, got '
            + JSON.stringify(closing[2]) + ':\n' + transcript());

        // Exactly three of them in the whole run: a second `APP` line means the run named two
        // packages and the reader cannot tell which one was copied into the evidence file.
        const closingLines = lines.filter((line) => ANY_CLOSING_LINE.test(line));
        assert.equal(closingLines.length, 3,
            'exactly three closing lines in the whole run, got ' + closingLines.length + ':\n'
            + transcript());

        // --- the paths are this run's files, and they really exist ----------------------------
        const printedApp = appMatch[1].trim();
        const printedHap = hapMatch[1].trim();

        assert.equal(resolve(printedApp), resolve(checkout.appFile),
            'the APP path is the package this run wrote, not another file in that directory');
        assert.equal(resolve(printedHap), resolve(checkout.hapFile),
            'the HAP path is the signed HAP this run wrote');

        for (const [label, path] of [['APP', printedApp], ['HAP', printedHap]]) {
            assert.ok(existsSync(path), 'the ' + label + ' path that was printed exists: ' + path);
            assert.equal(statSync(path).isFile(), true,
                'the ' + label + ' path is a regular file, not a directory: ' + path);
            assert.ok(statSync(path).size > 0, 'the ' + label + ' file is not empty: ' + path);
        }
        assert.equal(readFileSync(checkout.appFile, 'utf8'), appBytes,
            'the package on disk is still the bytes the packaging step wrote');

        // --- the digest is lower case, and 64 hex characters ---------------------------------
        const digest = digestMatch[1];
        assert.equal(digest.length, 64, 'the digest is 64 characters, got ' + digest.length + ': ' + digest);
        assert.equal(digest, digest.toLowerCase(),
            'the digest is lower case - `Get-FileHash` prints upper case, and the DoD asks for the form '
            + 'that can be compared without lower-casing one side: ' + digest);
        assert.match(digest, /^[0-9a-f]{64}$/,
            'the digest is 64 lower-case hex characters, got ' + digest);
    } finally {
        rmSync(root, { recursive: true, force: true });
    }
});
