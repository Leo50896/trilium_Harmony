// Traceability: T-01 / DoD item 2c (docs/tasks/tasks.md v11, the T-01 DoD section).
// Priority 5 (T-01-plan.md, case-05).
//
// What this one file proves, in one line: a machine without DevEco Studio gets ONE report naming
// every missing piece at once, exit code 1, no stack trace, and nothing is started.
//
// The DoD item, in the words the task row carries (T-01 DoD 2c): with no DevEco Studio the command
// must report "every missing piece at once + exit 1 + no stack trace". Three claims, plus a fourth
// the same sentence implies: a command that has already decided it cannot build must not start the
// build. A stack trace here is not a cosmetic problem - it tells the reader "this is a bug, report
// it" when what they have is an installation to finish (ADR 0015, build-app.mjs header).
//
// Why the input is injected and not scraped from the real environment: `toolchain.mjs` carries
// FALLBACK_ROOTS = [D:\Huawei\DevEco Studio], and that path exists on this machine. Clearing PATH
// in a real shell therefore resolves the toolchain and starts a real build instead of reaching this
// branch at all - measured at 11.5 s, HAP written, exit 0 (qa/gaps.md G35). So the machine is
// described by `env` and `probe`, which `main()` takes as arguments (tasks.md, T-01 Outputs).
//
// Two machines, because "names every missing piece" has two ways to be wrong, and the first one
// alone cannot tell a real report from a hard-coded list:
//
//   A. nothing installed  - `env: {}`, `probe: () => false`. A report that names one piece and
//                           stops makes the reader run the command once per piece.
//   B. half installed     - the SDK is there, the hvigor wrapper and the JBR are not. Now the
//                           report must name exactly the two that are gone and must not name the
//                           SDK. B is what proves the report reads the machine; A alone would pass
//                           for a command that always prints the same three names.
//
// What this file deliberately does NOT prove, so nobody reads a green here as more than it is:
//   - that the repair lines are copyable and that the report ends by naming the command to run
//     again - `qa/store-ready/T-01/case-01-build-app-command.test.mjs` asserts that layer, and two
//     cases at one layer is the overlap T-01-plan.md R6 warns about;
//   - that a real shell on a machine with no DevEco Studio behaves this way: not reachable here
//     (G35), and the reason is written in that gap rather than worked around;
//   - that pnpm is reported. `resolvePnpm` exists in `toolchain.mjs` but `build-app.mjs` does not
//     call it, so "no pnpm" is not part of this command's missing list today. The assertion below
//     is "at least two pieces, whatever they are", not "these three exact names".
//
// How this file was seen red before it was handed over. Three breaks, run one at a time in a
// throwaway copy under the system temp folder: the three modules this case really reads
// (`build-app.mjs`, `build-hap.mjs`, `toolchain.mjs`) plus this case file, copied by name at the
// same relative depth so `repoRoot` resolves to the copy. Never the repository, never `.git`,
// never `node_modules`; the one folder was deleted after the last break.
//   1. `return 1` after the missing-piece report changed to `return 0`
//      -> "a build that cannot start exits 1", actual 0, expected 1;
//   2. in `toolchain.mjs`, `missing.push('sdkHome', 'hvigorwBin', 'javaHome')` cut down to
//      `missing.push('sdkHome')`
//      -> "the report names at least two missing pieces at once", found 1 (sdkHome);
//   3. `warn(new Error('qa break').stack)` inserted into that same branch, after
//      `printMissingForApp(toolchain, warn)`
//      -> "no stack-trace line", with the `    at main (file:///...)` line in the message.
// Each break reddened exactly the assertion named beside it - in break 1, that same assertion in
// both tests, because both of them start by checking the exit code - and nothing else.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, '..', '..', '..');
const buildAppPath = join(repoRoot, 'compatibility', 'build', 'build-app.mjs');

async function loadMain() {
    assert.ok(existsSync(buildAppPath),
        'compatibility/build/build-app.mjs does not exist, so there is no command to test');
    const module = await import(pathToFileURL(buildAppPath).href);
    assert.equal(typeof module.main, 'function', 'build-app.mjs exports main() (tasks.md, T-01 Outputs)');
    return module.main;
}

/** A `spawn` that records every call and reports success without starting anything. */
function recordingSpawn() {
    const calls = [];
    const spawn = (command, args, options) => {
        calls.push({ command, args, options: options ?? {} });
        return { status: 0, stdout: '', stderr: '' };
    };
    return { calls, spawn };
}

/**
 * Runs `main` with one sink for both log streams and returns the exit code, whatever was printed,
 * and whatever was thrown. `thrown` is captured rather than left to blow up the test so that a
 * thrown error is a named failure of the assertion that owns it - and so the exit code and the
 * printed text are still reported beside it.
 */
function runMain(main, options) {
    const printed = [];
    const sink = (line) => { printed.push(String(line)); };
    let exitCode;
    let thrown;
    try {
        exitCode = main({ log: sink, warn: sink, ...options });
    } catch (error) {
        thrown = error;
    }
    return { exitCode, thrown, printed, text: printed.join('\n') };
}

/**
 * The numbered entries of the missing-piece report: `  [1] sdkHome - the HarmonyOS SDK; ...`.
 *
 * Parsing the report instead of grepping for three hard-coded identifiers is deliberate: it counts
 * what the reader is told is missing, whichever pieces they are, and it lets the half-installed
 * machine below assert that the SDK is *not* among them. The shape is not this file's invention -
 * `printMissing` is `build-hap.mjs:347`, which the task row lists under "Inputs (read only, do not
 * change)" and which ADR 0015 reuses so both commands give one diagnosis in the same words.
 */
function missingEntries(text) {
    const entries = [];
    for (const match of text.matchAll(/^\s*\[(\d+)\]\s+(\S+)\s+-\s*(.*)$/gm)) {
        entries.push({ number: Number(match[1]), name: match[2], description: match[3].trim() });
    }
    return entries;
}

/** No `    at foo (file:///...:1:2)` line and no `Error:` anywhere: a report, not a crash. */
function assertNoStackTrace(text, machine) {
    assert.doesNotMatch(text, /^\s+at\s+\S/m,
        'no stack-trace line on ' + machine + ': an uninstalled toolchain is not a bug to file:\n' + text);
    assert.doesNotMatch(text, /^\s*Error:/m,
        'no "Error:" line on ' + machine + ': nothing was thrown to the reader:\n' + text);
    assert.doesNotMatch(text, /\bError:\s.*\n\s+at\s/m,
        'and no thrown-error text with a stack under it on ' + machine + ':\n' + text);
}

/**
 * The three (today) things whose absence stops a build, in the reader's words rather than this
 * file's. At least two of them must appear in one report: "every missing piece at once" is about
 * the report covering several, not about one specific wording.
 */
const MISSING_VOCABULARY = [
    { what: 'the HarmonyOS SDK', pattern: /sdk/i },
    { what: 'the hvigor wrapper', pattern: /hvigor/i },
    { what: 'DevEco\'s JBR, the JDK the signing step starts', pattern: /jbr|java/i },
    { what: 'the package manager (pnpm)', pattern: /pnpm/i }
];

// ---------------------------------------------------------------------------
// A. nothing installed
// ---------------------------------------------------------------------------

test('a machine with no toolchain gets one report naming every missing piece, exit 1, no build', async () => {
    const main = await loadMain();
    const { calls, spawn } = recordingSpawn();

    // `env: {}` and `probe: () => false` describe a machine with nothing on it. Every `probe`
    // question - DEVECO_SDK_HOME, a `hvigorw` on PATH, each FALLBACK_ROOTS entry - answers "no".
    const { exitCode, thrown, printed, text } = runMain(main, { argv: [], env: {}, probe: () => false, spawn });

    assert.equal(thrown, undefined,
        'the command returns its failure, it does not throw one: ' + (thrown?.message ?? 'none thrown'));
    assert.equal(exitCode, 1, 'a build that cannot start exits 1, and it is the returned number:\n' + text);

    // The build was never attempted. This is the half of the DoD item that costs a build if it is
    // ever wrong: a spawn against a machine with no SDK hangs or fails for a reason nobody asked to
    // see, long after the report already said the toolchain is not there.
    assert.equal(calls.length, 0,
        'nothing is started on a machine that has no toolchain, got ' + calls.length + ' spawn call(s): '
        + calls.map((call) => [call.command, ...call.args].join(' ')).join(' | '));

    // "One report, every piece." Two distinct pieces at minimum, all in the text of this one run.
    const entries = missingEntries(text);
    const names = [...new Set(entries.map((entry) => entry.name))];
    assert.ok(names.length >= 2,
        'the report names at least two missing pieces at once, not one per run - found ' + names.length
        + ' (' + (names.join(', ') || 'none') + '):\n' + text);
    assert.ok(entries.length >= 2 && printed.length >= 2,
        'and both of them reach the reader: ' + entries.length + ' numbered entr(ies), '
        + printed.length + ' printed line(s):\n' + text);

    // Each entry is a sentence, not a bare identifier: "sdkHome" alone tells a reader nothing.
    assert.ok(entries.every((entry) => entry.description.length > 0),
        'every missing piece is followed by what it is needed for:\n' + text);

    // The same two pieces, in the words a reader uses. Without this the assertion above would be
    // satisfied by two identifiers nobody can act on.
    const named = MISSING_VOCABULARY.filter((piece) => piece.pattern.test(text)).map((piece) => piece.what);
    assert.ok(named.length >= 2,
        'the report names at least two of the things that really stop a build, found ' + named.length
        + ' (' + (named.join(', ') || 'none') + '):\n' + text);

    assertNoStackTrace(text, 'a machine with no toolchain');

    // No success line, because no package exists. `build-app: APP` is the line somebody copies into
    // the evidence file, so printing it here would hand out a path nobody built.
    assert.doesNotMatch(text, /^build-app: APP\b/m,
        'no "build-app: APP" line for a build that never ran:\n' + text);
});

// ---------------------------------------------------------------------------
// B. half installed: the SDK is there, the wrapper and the JBR are not
// ---------------------------------------------------------------------------

test('a half-installed toolchain reports exactly what is missing - and not the SDK that is there', async () => {
    const main = await loadMain();
    const { calls, spawn } = recordingSpawn();

    // A DevEco Studio installation that exists only as a description: `resolveToolchain` derives the
    // four paths from `DEVECO_SDK_HOME`'s parent, and `probe` here answers "yes" for the SDK and
    // "no" for the other three. Nothing on disk is touched, so this machine is the same on every
    // machine that runs the case.
    const fixtureRoot = process.platform === 'win32'
        ? 'D:\\qa-fixture\\DevEco Studio'
        : '/qa-fixture/DevEco Studio';
    const sdkHome = join(fixtureRoot, 'sdk');
    const probe = (candidate) => candidate === sdkHome;

    const { exitCode, thrown, text } = runMain(main, {
        argv: [],
        env: { DEVECO_SDK_HOME: sdkHome },
        probe,
        spawn
    });

    assert.equal(thrown, undefined,
        'the command returns its failure, it does not throw one: ' + (thrown?.message ?? 'none thrown'));
    assert.equal(exitCode, 1, 'a build that cannot start exits 1:\n' + text);
    assert.equal(calls.length, 0, 'and still starts nothing, got ' + calls.length + ' spawn call(s):\n' + text);

    const entries = missingEntries(text);
    const names = [...new Set(entries.map((entry) => entry.name))];
    assert.ok(names.length >= 2,
        'a machine missing two pieces is told about both at once, found ' + names.length
        + ' (' + (names.join(', ') || 'none') + '):\n' + text);

    // The other direction of "every missing piece": a piece that is present must not be listed.
    // Without this, a command that always prints the same list of three would pass part A.
    assert.deepEqual(names.filter((name) => /sdk/i.test(name)), [],
        'the SDK is present, so it is not reported as missing - the list is read off the machine, not '
        + 'printed from memory:\n' + text);

    assertNoStackTrace(text, 'a half-installed toolchain');
});
