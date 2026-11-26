// Task: T-05 — one build command: where the toolchain comes from (`compatibility/build/toolchain.mjs`).
// Traceability: M0 plan case C-24 -> T-05 DoD items 1, 2 and 3 (`docs/tasks/tasks.md` v11), and
//   ADR 0005 v3 §"选项 A" (the four things the wrapper does, the discovery order, `missing[]`/
//   `hints[]` one for one, `--no-daemon`, and "there is no `DEVECO_HOME` branch").
// It proves: with `env` and `probe` injected, four paths come out of one install root; the three
//   things that stop a build are named in one report, each with a line a reader can copy; the three
//   discovery branches are tried in the order the ADR pins and stop at the first hit; `DEVECO_HOME`
//   is not a branch at all; and the whole command hands hvigor `--no-daemon` with `DEVECO_SDK_HOME`
//   and `PATH` assembled from the resolved toolchain — without starting a single process.
//
// Why this is not the engineer's unit test over again (`qa/T-05/build-hap.test.mjs` is the
// engineer's, and it is not edited here): this file judges the DoD item as a whole and adds the
// three things the row says but a single-branch test misses — the *order* the branches are tried
// in (proved by recording every path the probe is asked about, not just the winner), the copyable
// shape of each repair line (its path and the thing it sets), and the same assembly seen from the
// top of the command instead of from one helper.
//
// Nothing here builds anything: `probe` and `spawn` are both fake, so `qa/gaps.md` G6 (no build
// inside the shared suite) holds.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter as pathDelimiter, dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, '..', '..');
const toolchainPath = join(repoRoot, 'compatibility', 'build', 'toolchain.mjs');
const buildHapPath = join(repoRoot, 'compatibility', 'build', 'build-hap.mjs');

/** The two program names differ by platform; the layout under the install root does not. */
const NODE_EXE = process.platform === 'win32' ? 'node.exe' : 'node';
const HVIGORW = process.platform === 'win32' ? 'hvigorw.bat' : 'hvigorw';

/**
 * An installation that exists only in this file's imagination: the four paths the build needs, and
 * nothing else. `probe` answers from that set, so a branch that "finds" a path the fixture does not
 * contain is a branch that invented it.
 */
function fakeInstall(root) {
    const paths = {
        nodeBin: join(root, 'tools', 'node', NODE_EXE),
        hvigorwBin: join(root, 'tools', 'hvigor', 'bin', HVIGORW),
        sdkHome: join(root, 'sdk'),
        javaHome: join(root, 'jbr'),
        jbrBin: join(root, 'jbr', 'bin'),
        nodeDir: join(root, 'tools', 'node'),
        hvigorBin: join(root, 'tools', 'hvigor', 'bin')
    };
    return { root, paths };
}

/**
 * A probe that answers from a set AND remembers every path it was asked about, in order.
 *
 * The remembered list is the whole point of the order assertions: the winner is one value, but
 * "was the second branch even consulted?" and "was the fallback consulted?" are only visible in
 * the questions the resolver asked.
 */
function recordingProbe(existing) {
    const asked = [];
    const probe = (candidate) => {
        asked.push(candidate);
        return existing.has(candidate);
    };
    probe.asked = asked;
    return probe;
}

/** `true` for a path that is written out from a drive letter or a root slash. */
function isAbsolutePath(value) {
    return typeof value === 'string' && (process.platform === 'win32' ? /^[A-Za-z]:[\\/]/.test(value) : value.startsWith('/'));
}

async function loadToolchain() {
    assert.ok(existsSync(toolchainPath),
        'compatibility/build/toolchain.mjs does not exist - there is no toolchain resolution to judge: ' + toolchainPath);
    return import(pathToFileURL(toolchainPath).href);
}

async function loadBuildCommand() {
    assert.ok(existsSync(buildHapPath),
        'compatibility/build/build-hap.mjs does not exist - the one build command is not there: ' + buildHapPath);
    return import(pathToFileURL(buildHapPath).href);
}

// ---------------------------------------------------------------------------
// DoD item 1: DEVECO_SDK_HOME is the stated branch, and one root gives four paths
// ---------------------------------------------------------------------------

test('T-05 DoD 1: DEVECO_SDK_HOME naming the sdk resolves all four paths, from a root with a space in it', async () => {
    const { resolveToolchain } = await loadToolchain();
    // The real installation is `D:\Huawei\DevEco Studio` (ADR 0005), so the one path shape a
    // resolver that splits or quotes by hand gets wrong is the one with a space in it.
    const install = fakeInstall(join(tmpdir(), 'deveco studio fake', 'DevEco Studio'));
    const second = fakeInstall(join(tmpdir(), 'deveco studio fake', 'second install'));
    const existing = new Set([
        install.paths.nodeBin, install.paths.hvigorwBin, install.paths.sdkHome, install.paths.javaHome, install.paths.jbrBin,
        // A decoy on PATH and a decoy in the fallback list, both complete: the stated branch must
        // win anyway, and neither decoy may even be asked about (DoD item 2, verified below).
        second.paths.nodeBin, second.paths.hvigorwBin, second.paths.sdkHome, second.paths.javaHome, second.paths.jbrBin
    ]);
    const probe = recordingProbe(existing);
    const statedSdk = install.paths.sdkHome;

    const result = resolveToolchain({ DEVECO_SDK_HOME: statedSdk, PATH: second.paths.hvigorBin }, probe);

    assert.equal(result.source, 'DEVECO_SDK_HOME',
        'the branch a person can set must be the one that answers when it is set; source was ' + JSON.stringify(result.source));
    assert.equal(probe.asked[0], statedSdk,
        'DEVECO_SDK_HOME is consulted before anything else; the first path asked about was ' + JSON.stringify(probe.asked[0]));
    assert.equal(result.sdkHome, statedSdk, 'sdkHome is the value DEVECO_SDK_HOME carried');
    assert.equal(result.nodeBin, install.paths.nodeBin, 'nodeBin is <root>/tools/node/' + NODE_EXE);
    assert.equal(result.hvigorwBin, install.paths.hvigorwBin, 'hvigorwBin is <root>/tools/hvigor/bin/' + HVIGORW);
    assert.equal(result.javaHome, install.paths.javaHome, 'javaHome is <root>/jbr');
    assert.equal(dirname(resolve(result.sdkHome)), resolve(install.root),
        'the install root is inferred from the sdk directory, so the other three paths live under it');
    assert.deepEqual(result.missing, [], 'a complete installation has nothing missing: ' + JSON.stringify(result.missing));
    assert.deepEqual(result.hints, [], 'nothing missing means no repair line to print');
});

// ---------------------------------------------------------------------------
// DoD item 1: nothing at all is a report, not a crash
// ---------------------------------------------------------------------------

test('T-05 DoD 1: an empty environment with nothing on disk names the three pieces, each with a copyable line', async () => {
    const { resolveToolchain } = await loadToolchain();

    const result = resolveToolchain({}, () => false);

    assert.deepEqual(result.missing, ['sdkHome', 'hvigorwBin', 'javaHome'],
        'every piece that stops a build is named, in the order a person fixes them (ADR 0005); got '
        + JSON.stringify(result.missing));
    assert.equal(result.hints.length, result.missing.length,
        'missing[] and hints[] are one for one, so a reader is never given an item without its fix: '
        + JSON.stringify({ missing: result.missing, hints: result.hints }));
    for (const [index, hint] of result.hints.entries()) {
        assert.equal(typeof hint, 'string', 'hint ' + index + ' is a string');
        assert.ok(hint.trim().length > 0, 'hint ' + index + ' is not empty');
        // "能照抄" has a shape: an assignment in this machine's shell, a quoted absolute path.
        const shellPrefix = process.platform === 'win32' ? /^\$env:[A-Za-z_]+ = '/ : /^export [A-Za-z_]+='/;
        assert.match(hint, shellPrefix,
            'hint ' + index + ' is not a line that can be pasted into this shell: ' + JSON.stringify(hint));
        const quoted = /'([^']+)'/.exec(hint)?.[1];
        assert.ok(isAbsolutePath(quoted),
            'hint ' + index + ' must name a real absolute path, not a placeholder: ' + JSON.stringify(hint));
    }
    assert.ok(result.hints[0].includes('DEVECO_SDK_HOME'), 'the sdk fix is the DEVECO_SDK_HOME line: ' + result.hints[0]);
    assert.ok(result.hints[1].includes(join('tools', 'node')) && result.hints[1].includes(join('tools', 'hvigor', 'bin')),
        'the wrapper fix puts DevEco\'s Node and hvigor\'s bin directory on PATH: ' + result.hints[1]);
    assert.ok(result.hints[2].includes(join('jbr', 'bin')),
        'the java fix puts the JBR bin directory on PATH (the signing step starts a bare `java`): ' + result.hints[2]);

    assert.equal(result.root, null, 'nothing was found, so there is no root to report');
    assert.equal(result.hvigorwBin, null);
    assert.equal(result.sdkHome, null);
    assert.equal(result.javaHome, null);
    assert.equal(result.nodeBin, process.execPath,
        'the interpreter is the one already running, so it is never listed as missing');
});

// ---------------------------------------------------------------------------
// DoD item 2: DEVECO_SDK_HOME -> PATH -> FALLBACK_ROOTS, each stopping the search
// ---------------------------------------------------------------------------

test('T-05 DoD 2: the three branches are tried in that order, and the first one that answers stops the search', async () => {
    const { resolveToolchain, FALLBACK_ROOTS } = await loadToolchain();

    assert.equal(Array.isArray(FALLBACK_ROOTS) && FALLBACK_ROOTS.length > 0, true,
        'the known installations are a list, so the last-resort branch is a list and not one hard-coded string');

    // (a) all three could answer: the stated environment wins, and the other two are not consulted.
    const stated = fakeInstall(join(tmpdir(), 't05 order', 'stated'));
    const onPath = fakeInstall(join(tmpdir(), 't05 order', 'on-path'));
    const fallbackRoot = resolve(FALLBACK_ROOTS[0]);
    const fallbackPaths = fakeInstall(fallbackRoot).paths;
    const all = new Set([
        stated.paths.nodeBin, stated.paths.hvigorwBin, stated.paths.sdkHome, stated.paths.javaHome, stated.paths.jbrBin,
        onPath.paths.hvigorwBin,
        fallbackPaths.nodeBin, fallbackPaths.hvigorwBin, fallbackPaths.sdkHome, fallbackPaths.javaHome, fallbackPaths.jbrBin
    ]);
    const firstProbe = recordingProbe(all);
    const first = resolveToolchain({ DEVECO_SDK_HOME: stated.paths.sdkHome, PATH: onPath.paths.hvigorBin }, firstProbe);

    assert.equal(first.source, 'DEVECO_SDK_HOME', 'branch 1 answers when it can; source was ' + JSON.stringify(first.source));
    assert.equal(resolve(first.root), resolve(stated.root));
    assert.equal(firstProbe.asked.includes(join(onPath.paths.hvigorBin, HVIGORW)), false,
        'branch 2 must not be consulted once branch 1 answered, but the probe was asked about '
        + join(onPath.paths.hvigorBin, HVIGORW) + ' - asked: ' + JSON.stringify(firstProbe.asked));
    assert.equal(firstProbe.asked.includes(fallbackPaths.hvigorwBin), false,
        'branch 3 must not be consulted once branch 1 answered; asked: ' + JSON.stringify(firstProbe.asked));

    // (b) no DEVECO_SDK_HOME, a hvigorw on PATH: branch 2 answers, and its root is three
    //     directories above the directory PATH named (ADR 0005: `<root>/tools/hvigor/bin`).
    const pathOnly = recordingProbe(new Set([
        onPath.paths.hvigorwBin, onPath.paths.nodeBin, onPath.paths.sdkHome, onPath.paths.javaHome, onPath.paths.jbrBin,
        fallbackPaths.hvigorwBin
    ]));
    const second = resolveToolchain({ PATH: ['C:\\elsewhere', onPath.paths.hvigorBin, 'D:\\also-elsewhere'].join(pathDelimiter) }, pathOnly);

    assert.equal(second.source, 'PATH', 'with no DEVECO_SDK_HOME the wrapper on PATH is the next answer; source was '
        + JSON.stringify(second.source));
    assert.equal(resolve(second.root), resolve(onPath.root),
        'the install root is derived from where hvigorw sits, not from where the caller happened to be');
    assert.equal(pathOnly.asked.includes(fallbackPaths.hvigorwBin), false,
        'branch 3 must not be consulted once branch 2 answered; asked: ' + JSON.stringify(pathOnly.asked));

    // (c) neither of the first two: the known path answers, and it says so out loud (ADR 0005's
    //     second rule for the fallback - a silent fallback quietly becomes the default).
    const fallbackOnly = recordingProbe(new Set([
        fallbackPaths.nodeBin, fallbackPaths.hvigorwBin, fallbackPaths.sdkHome, fallbackPaths.javaHome, fallbackPaths.jbrBin
    ]));
    const third = resolveToolchain({ PATH: 'C:\\elsewhere' }, fallbackOnly);

    assert.equal(third.source, 'FALLBACK_ROOTS', 'the known path is the last resort; source was ' + JSON.stringify(third.source));
    assert.equal(resolve(third.root), fallbackRoot, 'the fallback root is the one in FALLBACK_ROOTS');
    assert.deepEqual(third.missing, [], 'a complete known installation leaves nothing missing');
    assert.equal(third.notes.length, 1,
        'using the fallback prints exactly one line about it (ADR 0005: the line it puts in `notes`); got '
        + JSON.stringify(third.notes));
    assert.ok(third.notes[0].includes(fallbackRoot), 'the line names the root that answered: ' + third.notes[0]);
    assert.ok(third.notes[0].includes('DEVECO_SDK_HOME'),
        'the line tells the reader to set DEVECO_SDK_HOME instead, so the fallback does not become the default: '
        + third.notes[0]);
});

// ---------------------------------------------------------------------------
// DoD item 2: there is no DEVECO_HOME branch - not in behaviour, not in the source
// ---------------------------------------------------------------------------

test('T-05 DoD 2: DEVECO_HOME is not a branch, in the behaviour and in the source text', async () => {
    const { resolveToolchain } = await loadToolchain();

    // A complete installation reachable only through DEVECO_HOME. If a branch for it existed, this
    // is the input that would resolve; ADR 0005 says it must not, because nobody in this repository
    // sets it and a branch nobody sets is one more way for the diagnosis to die.
    const home = fakeInstall(join(tmpdir(), 't05 deveco home', 'DevEco Studio'));
    const probe = recordingProbe(new Set([
        home.paths.nodeBin, home.paths.hvigorwBin, home.paths.sdkHome, home.paths.javaHome, home.paths.jbrBin
    ]));

    const result = resolveToolchain({ DEVECO_HOME: home.root }, probe);

    assert.equal(result.source, null, 'nothing was found, so no branch claims the answer; source was '
        + JSON.stringify(result.source));
    assert.equal(result.root, null, 'DEVECO_HOME resolved a root, so a DEVECO_HOME branch exists after all');
    assert.deepEqual(result.missing, ['sdkHome', 'hvigorwBin', 'javaHome'],
        'the same three pieces are reported missing whether or not DEVECO_HOME is set: ' + JSON.stringify(result.missing));

    // The same claim on the text: with comments stripped, the name does not appear at all, so no
    // code path can read it (its one occurrence is the comment saying there is no branch).
    const source = readFileSync(toolchainPath, 'utf8');
    const withoutComments = source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/[^\n]*/g, '$1');
    assert.equal(withoutComments.includes('DEVECO_HOME'), false,
        'compatibility/build/toolchain.mjs still reads DEVECO_HOME in code (ADR 0005 rules that branch out)');
    assert.equal(/DEVECO_SDK_HOME/.test(withoutComments), true,
        'the scan is looking at the right file: the branch that does exist is still there');
});

// ---------------------------------------------------------------------------
// DoD item 3: the command hands hvigor --no-daemon and the assembled environment
// ---------------------------------------------------------------------------

test('T-05 DoD 3: the whole command starts hvigor with --no-daemon and an environment built from the toolchain', async () => {
    const { main, repositoryLayout } = await loadBuildCommand();
    const install = fakeInstall(join(tmpdir(), 't05 assemble', 'DevEco Studio'));
    const work = mkdtempSync(join(tmpdir(), 't05-assemble-'));

    try {
        // A checkout the case owns: the upstream tree, its node_modules, a manifest and a HAP that
        // a real hvigor would have written. Nothing outside this temporary directory is touched.
        const layout = repositoryLayout(work);
        const upstream = join(work, 'Trilium-0.107.0', 'Trilium-0.107.0');
        mkdirSync(upstream, { recursive: true });
        mkdirSync(join(upstream, 'node_modules'), { recursive: true });
        mkdirSync(dirname(layout.manifest), { recursive: true });
        writeFileSync(layout.manifest, 'packed-files 3\npacked-bytes 300\n', 'utf8');
        mkdirSync(layout.hapDirectory, { recursive: true });
        writeFileSync(join(layout.hapDirectory, 'entry-default-signed.hap'), 'signed bytes');

        const present = new Set([
            install.paths.nodeBin, install.paths.hvigorwBin, install.paths.sdkHome, install.paths.javaHome, install.paths.jbrBin,
            upstream, join(upstream, 'node_modules')
        ]);
        const calls = [];
        const spawn = (command, args, options) => {
            calls.push({ command, args, options });
            return { status: 0, stdout: '', stderr: '' };
        };
        const logged = [];
        const warned = [];
        const callerPath = 'C:\\caller-was-here';

        const code = main({
            argv: [],
            env: { DEVECO_SDK_HOME: install.paths.sdkHome, PATH: callerPath },
            probe: (candidate) => present.has(candidate),
            spawn,
            log: (line) => logged.push(line),
            warn: (line) => warned.push(line),
            layout
        });

        assert.equal(code, 0, 'a checkout with source, dependencies, a manifest and a HAP completes: ' + warned.join(' | '));
        assert.equal(calls.length, 2,
            'the bundle step and then hvigor are the only things started here; started: '
            + JSON.stringify(calls.map((call) => call.command)));

        const [bundle, hvigor] = calls;

        // The command line: PRD R5's arguments, `--no-daemon` last, because a daemon keeps the
        // environment it was started with (ADR 0005 "背景").
        const hvigorText = [hvigor.command, ...hvigor.args].join(' ');
        // On Windows the wrapper is a `.bat`, so it is started through the command interpreter and
        // the whole argument list sits inside one quoted string; the trailing quote is that
        // wrapper's, not part of the command line being judged.
        const commandLine = hvigorText.replace(/"+$/, '').trimEnd();
        assert.ok(hvigorText.includes('--mode module'), 'hvigor is started in module mode: ' + hvigorText);
        assert.ok(hvigorText.includes('-p product=default'), 'hvigor builds the default product: ' + hvigorText);
        assert.ok(hvigorText.includes('assembleHap'), 'hvigor runs assembleHap: ' + hvigorText);
        assert.ok(/--no-daemon\b/.test(hvigorText), 'the daemon is off on every run: ' + hvigorText);
        assert.equal(commandLine.endsWith('--no-daemon'), true,
            '--no-daemon is the last argument, after a quoted wrapper path on Windows: ' + hvigorText);
        assert.ok(hvigorText.includes(install.paths.hvigorwBin),
            'the wrapper that is started is the one the toolchain resolved: ' + hvigorText);

        // The environment: the SDK hvigor reads, the JBR the signing step needs, and DevEco's own
        // directories in front of the caller's PATH so an older Node or a different JDK loses.
        assert.equal(hvigor.options.env.DEVECO_SDK_HOME, install.paths.sdkHome,
            'hvigor is told where the SDK is; without it hvigor fails with a message nobody can act on');
        assert.equal(hvigor.options.env.JAVA_HOME, install.paths.javaHome, 'the signing step finds the JBR by JAVA_HOME');
        assert.equal(typeof hvigor.options.env.PATH, 'string', 'PATH is assembled, not passed through untouched');

        const entries = hvigor.options.env.PATH.split(pathDelimiter);
        assert.equal(resolve(entries[0]), resolve(install.paths.nodeDir),
            'DevEco\'s Node comes first on PATH, because hvigorw calls a bare `node`: ' + hvigor.options.env.PATH);
        assert.equal(resolve(entries[1]), resolve(install.paths.hvigorBin),
            'hvigor\'s own bin directory comes next: ' + hvigor.options.env.PATH);
        assert.equal(resolve(entries[2]), resolve(install.paths.jbrBin),
            'the JBR bin directory comes next, because signing calls a bare `java`: ' + hvigor.options.env.PATH);
        assert.equal(entries[entries.length - 1], callerPath,
            'the caller\'s PATH stays at the back, where an older Node cannot win: ' + hvigor.options.env.PATH);
        assert.equal(entries.includes(''), false, 'no empty PATH entry (an empty one means "the current directory")');

        // The steps before hvigor get the same environment: the bundle step is a Node program too.
        assert.equal(bundle.options.env.DEVECO_SDK_HOME, install.paths.sdkHome,
            'the bundle step runs with the resolved SDK as well');
        assert.equal(bundle.options.env.PATH.split(pathDelimiter)[0], entries[0],
            'the bundle step starts DevEco\'s Node first, like hvigor does');
        assert.equal(bundle.args[bundle.args.length - 1], layout.buildStandalone,
            'the bundle step is T-03\'s script, not a second copy of it: ' + JSON.stringify(bundle.args));

        assert.equal(logged.filter((line) => line.startsWith('build-hap: HAP')).length, 1,
            'success is announced once, with the HAP it produced: ' + logged.join(' | '));
    } finally {
        rmSync(work, { recursive: true, force: true });
    }
});
