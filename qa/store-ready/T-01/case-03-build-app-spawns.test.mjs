// Case T-01 · DoD item 2 (2a) - the argv really handed to the child, one child, from the repo root.
//
// Task: T-01 of job `store-ready` (milestone M1, walking skeleton).
// Traces to: T-01 DoD item 2, first clause - "命令行必须是 project 模式的 `assembleApp` +
// `-p product=default` + `-p buildMode=release` + `--no-daemon`" (docs/tasks/tasks.md v11, `## T-01`).
// Related: PRD v3 §4 M1 DoD 1 ("one command that walks from the current checkout to a release `.app`"),
// ADR 0015 (`buildAppArgs()` is its own function, not `hvigorArgs()`).
//
// What it proves, in one line: `main()` does not merely *export* a correct `buildAppArgs()` - it hands
// exactly that argv to hvigor, starts that packaging child exactly once, and starts it from the
// repository root.
//
// Why this is not a repeat of the engineer's case-01. case-01 pins the *literal* argv of the helper,
// as a string list, and asserts that the literal text "assembleApp -p product=default
// -p buildMode=release --no-daemon" appears somewhere in the joined invocation. This file asks the
// other question, the one a helper nobody calls would still pass: the tokens recorded by the fake
// `spawn` are compared, token for token, against the value **`buildAppArgs()` returns right now**. A
// `buildAppArgs()` that is correct but bypassed by `main` (the classic drift: a second, hand-written
// argument list inside `runHvigorApp`) is green in case-01 and red here.
//
// What would make it red (the failure this case exists for):
//   - `main` starts hvigor with a hand-written list instead of `buildAppArgs()`, so the recorded
//     tokens differ from the helper's return - even when both look "about right";
//   - the release flags drift: `--no-daemon` dropped (a daemon keeps the environment it was started
//     with - ADR 0005), `buildMode=release` back to debug, or `product=default` changed;
//   - `assembleHap` / `--mode module` reaches the child (module mode builds a HAP, not a `.app`);
//   - the packaging task is started twice in one run, or not at all;
//   - the child's `cwd` is anything but the repository root (hvigor resolves `build-profile.json5`
//     and `entry/` relative to it, so a wrong cwd is a build of the wrong tree);
//   - the argument list is handed over a different wrapper than the two shapes this case knows, so
//     the tokens hvigor would receive no longer equal `buildAppArgs()`.
//
// Not run here, on purpose: no build, no hdc, no device (qa/gaps.md G6 keeps builds out of the shared
// suite; this checkout has one build tree). Every seam `main` takes is injected: `probe` says which
// paths exist, `spawn` records the call and returns success, `layout` points at a temporary
// checkout. The fake packaging step **writes** the `.app` and the HAP while it is being started,
// because `main` photographs `build/outputs/default` first and accepts only a package whose stamp
// moved (`appSnapshot` + `findAppSince`) - an artifact pre-placed in the fixture is a stale artifact,
// and reading it back as this run's product is the defect that rule exists to stop. The case writes
// only inside a directory `mkdtempSync` made for it, and deletes that one directory in `finally`.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, '..', '..', '..');
const buildAppPath = join(repoRoot, 'compatibility', 'build', 'build-app.mjs');

/** The two executable names differ by platform; everything else in the layout does not. */
const NODE_EXE = process.platform === 'win32' ? 'node.exe' : 'node';
const HVIGORW = process.platform === 'win32' ? 'hvigorw.bat' : 'hvigorw';

async function loadBuildApp() {
    return import(pathToFileURL(buildAppPath).href);
}

/**
 * A DevEco Studio installation that exists only in this file's imagination.
 *
 * `probe` answers from this set alone: a branch that "finds" a path the fixture does not contain is a
 * branch that invented it. Passing `DEVECO_SDK_HOME` inside it also keeps the run off this machine's
 * `FALLBACK_ROOTS`, so the case does not depend on where DevEco is installed here.
 */
function fakeInstall(root) {
    const paths = {
        nodeBin: join(root, 'tools', 'node', NODE_EXE),
        hvigorwBin: join(root, 'tools', 'hvigor', 'bin', HVIGORW),
        sdkHome: join(root, 'sdk'),
        javaHome: join(root, 'jbr')
    };
    const existing = new Set([paths.nodeBin, paths.hvigorwBin, paths.sdkHome, paths.javaHome]);
    return { paths, probe: (candidate) => existing.has(candidate) };
}

/**
 * A `spawn` that records what it was asked to run, writes the build's outputs when the **packaging**
 * step is the one being started, and reports success without starting anything.
 *
 * It has to write them *during* that call, and that is not a detail of this fixture. `main`
 * photographs `build/outputs/default` immediately before the packaging step and accepts only a `.app`
 * whose name is new or whose stamp (size, mtime) moved since (`appSnapshot` + `findAppSince`), so a
 * package merely lying in the directory is - correctly - "hvigor reported success but wrote no .app".
 * A fixture that pre-places the artifact therefore invites a false red: this one leaves the outputs
 * directory empty and lets the fake packaging step fill it, which is what a real one does.
 *
 * The step is identified by its **command**, not by its argument list: the bundle step starts the
 * toolchain's `node`, the packaging step starts the hvigor wrapper (through `cmd` on Windows).
 * Deciding by argv would make the fixture depend on the very thing this case asserts.
 */
function recordingSpawn({ status = 0, nodeBin, onPackaging } = {}) {
    const calls = [];
    const spawn = (command, args, options) => {
        calls.push({ command, args, options: options ?? {} });
        if (onPackaging !== undefined && command !== nodeBin) {
            onPackaging();
        }
        return { status, stdout: '', stderr: '', error: undefined };
    };
    return { calls, spawn };
}

/**
 * A checkout-shaped temporary directory with both output directories present and empty - nothing has
 * been built in it yet, which is the state a first run sees.
 */
function temporaryCheckout() {
    const root = mkdtempSync(join(tmpdir(), 'tn-t01-case03-'));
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

/** What the packaging step leaves behind: the signed `.app` and the signed HAP beside it. */
function writeBuildOutputs(layout) {
    writeFileSync(join(layout.appDirectory, 'Trilium_Harmony_web-default-signed.app'), 'release package bytes');
    writeFileSync(join(layout.hapDirectory, 'entry-default-signed.hap'), 'signed hap bytes');
}

const CMD_WRAPPER = /(^|[\\/])cmd(\.exe)?$/i;

/**
 * The argv hvigor is actually handed, whatever wrapper carried it.
 *
 * Two shapes exist, and neither is this case's choice (`build-hap.mjs:70-79`): a real executable, and
 * on POSIX anything, is started directly and gets `buildAppArgs()` as its argument list; a Windows
 * `.bat`/`.cmd` cannot be started by `CreateProcess`, so it goes through the command interpreter as
 * `cmd /d /s /c ""<script>" <args>"` with `windowsVerbatimArguments`. In that second shape the argv is
 * the tail of one verbatim string, after the doubled-quoted script path, so it is cut back out here
 * and compared the same way. A third shape falls through to "the arguments as given", where the
 * equality assertion below reports it instead of this helper guessing.
 */
function hvigorTokens(call) {
    const { command, args } = call;
    const isWrapper = CMD_WRAPPER.test(command)
        && args.length === 4
        && args[0] === '/d' && args[1] === '/s' && args[2] === '/c';
    if (!isWrapper) {
        return [...args];
    }
    const inner = args[3];
    const closeAt = inner.indexOf('" ', 2);
    if (closeAt < 2) {
        return [inner];
    }
    const tail = inner.slice(closeAt + 2, inner.length - 1);
    return tail === '' ? [] : tail.split(' ');
}

/** Token-for-token equality, as a predicate that can be used inside `filter`. */
function sameTokens(left, right) {
    return left.length === right.length && left.every((token, index) => token === right[index]);
}

// ---------------------------------------------------------------------------
// one packaging child, with the helper's argv, from the repository root
// ---------------------------------------------------------------------------

test('hvigor is started once, with exactly buildAppArgs(), from the repository root', async () => {
    const { main, buildAppArgs, repositoryLayout } = await loadBuildApp();
    const install = fakeInstall(join(repoRoot, 'fake-deveco-root'));
    const checkout = temporaryCheckout();
    const { calls, spawn } = recordingSpawn({
        nodeBin: install.paths.nodeBin,
        onPackaging: () => writeBuildOutputs(checkout.layout)
    });
    try {
        // `--skip-bundle` makes step 3 the only child: this test is about the packaging invocation,
        // and it is the one configuration where "exactly one spawn" is a statement about the whole
        // run rather than about the packaging step alone (the full run is the next test).
        const exitCode = main({
            argv: ['--skip-bundle'],
            env: { DEVECO_SDK_HOME: install.paths.sdkHome, PATH: join(repoRoot, 'caller-path-entry') },
            probe: install.probe,
            spawn,
            log: () => {},
            warn: () => {},
            layout: checkout.layout
        });

        assert.equal(exitCode, 0, 'a run whose package is on disk is a successful run');
        assert.equal(calls.length, 1, 'one run packages once, so exactly one child is started');
        assert.match([calls[0].command, ...calls[0].args].join(' '), /hvigorw/i,
            'the one child is the hvigor wrapper, not something else');
        assert.equal(calls[0].options.cwd, checkout.layout.root,
            'the child runs from the layout root it was given, not from this script\'s folder');

        // The point of the whole file: what hvigor receives is the helper's value, not a second list
        // that happens to look like it.
        const handed = hvigorTokens(calls[0]);
        const expected = buildAppArgs();
        assert.deepEqual(handed, expected,
            'the argv handed to the child is exactly what buildAppArgs() returns - a helper that is '
            + 'correct but bypassed is the drift this case exists for');
        assert.ok(handed.includes('--no-daemon'),
            'and --no-daemon is in it: a daemon that is already up keeps the environment it was started '
            + 'with and hands back a green build that proves nothing (ADR 0005)');
    } finally {
        rmSync(checkout.root, { recursive: true, force: true });
    }

    // `main` starts the child in `layout.root`, and the layout the CLI itself uses is rooted at this
    // checkout - so the child of `node compatibility/build/build-app.mjs`, run from the repository
    // root, is started from the repository root.
    const defaultLayout = repositoryLayout();
    assert.equal(resolve(defaultLayout.root), repoRoot,
        'the default layout is rooted at the repository, so the child\'s cwd is the repository root');
});

// ---------------------------------------------------------------------------
// the full run: still exactly one packaging child, and never module mode
// ---------------------------------------------------------------------------

test('a full run starts the packaging child exactly once, and nothing is ever started in module mode', async () => {
    const { main, buildAppArgs } = await loadBuildApp();
    const install = fakeInstall(join(repoRoot, 'fake-deveco-root'));
    const checkout = temporaryCheckout();
    const { calls, spawn } = recordingSpawn({
        nodeBin: install.paths.nodeBin,
        onPackaging: () => writeBuildOutputs(checkout.layout)
    });
    try {
        const exitCode = main({
            argv: [],
            env: { DEVECO_SDK_HOME: install.paths.sdkHome, PATH: join(repoRoot, 'caller-path-entry') },
            probe: install.probe,
            spawn,
            log: () => {},
            warn: () => {},
            layout: checkout.layout
        });

        assert.equal(exitCode, 0, 'the full run, with its bundle step, is a successful run');

        // A full run has two steps - refresh the page bundle, then package - so this counts the
        // packaging invocations instead of all children, and that is the number the DoD fixes.
        const expected = buildAppArgs();
        const packaging = calls.filter((call) => sameTokens(hvigorTokens(call), expected));
        assert.equal(packaging.length, 1,
            'exactly one child is handed buildAppArgs(), not zero and not two; children seen: '
            + JSON.stringify(calls.map((call) => [call.command, ...call.args])));
        assert.equal(packaging[0].options.cwd, checkout.layout.root,
            'and it is started from the repository root, where hvigor finds build-profile.json5');

        // `.app` packaging is the *project* task. The module-level debug task (`assembleHap`,
        // `--mode module`) is what `hvigorArgs()` pins for the HAP build, and reusing it here would
        // produce a HAP in debug while this command reports a release `.app`.
        for (const call of calls) {
            const tokens = hvigorTokens(call);
            assert.equal(tokens.includes('assembleHap'), false,
                'no child is started with the module-level task: ' + tokens.join(' '));
            assert.equal(tokens.includes('--mode'), false,
                'project mode is the absence of `--mode module`, not a word to pass: ' + tokens.join(' '));
        }
    } finally {
        rmSync(checkout.root, { recursive: true, force: true });
    }
});
