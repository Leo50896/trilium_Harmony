#!/usr/bin/env node
/**
 * Where the HarmonyOS toolchain comes from.
 *
 * PRD R5 asks for one command that sets its own environment. That only holds if "the environment"
 * is a value somebody can compute and somebody else can test, so it is computed here and nowhere
 * else: `resolveToolchain(env, probe)` takes the environment block and the existence test as
 * arguments and returns the four paths the build needs plus what is missing.
 *
 * Two arguments, both injected, because the alternative is a function that can only be checked on
 * a machine that happens to have DevEco Studio installed:
 *
 *   - `env` is a plain object shaped like `process.env` (`PATH`, `DEVECO_SDK_HOME`);
 *   - `probe` is `(path) => boolean` - "does this path exist" - normally `fs.existsSync`.
 *
 * The discovery order is fixed by ADR 0005 and is the whole point of this file:
 *
 *   1. `DEVECO_SDK_HOME`, which the user may set and which names `<DevEco>/sdk`; the install root
 *      is the directory above it. This branch is first because it is the one a person can control,
 *      and the one the repair hints tell people to set.
 *   2. `hvigorw` on `PATH`; the install root is three directories above `.../tools/hvigor/bin`.
 *   3. `FALLBACK_ROOTS`, the last of which is this machine's memory of where DevEco Studio lives.
 *      It is last on purpose and is not a default: hitting it prints a line saying so, because a
 *      path that is right on one machine is wrong on the next one.
 *
 * There is no `DEVECO_HOME` branch. ADR 0005 spent a paragraph on why: nobody sets it in this
 * repository, and a branch nobody sets is one more way for the diagnosis to die.
 *
 * `missing[]` names what a person has to fix and `hints[]` carries the copyable command for it,
 * one for one, in the same order (ADR 0005: "缺什么就打印那一条的修复命令，一次报全部缺失").
 * Both arrays are empty when everything resolved.
 *
 * `nodeBin` is the one path that is never reported as missing: this file's caller is already
 * running on a Node, so a machine without DevEco's own copy still has a usable interpreter; the
 * three things that really stop a build are the SDK, `hvigorw` and the JBR that signs the HAP.
 */
import { existsSync, readFileSync } from 'node:fs';
import { delimiter as pathDelimiter, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));

/** The interpreter and the wrapper are named differently per platform; the layout is not. */
const NODE_EXE = process.platform === 'win32' ? 'node.exe' : 'node';
const HVIGORW = process.platform === 'win32' ? 'hvigorw.bat' : 'hvigorw';
const PNPM_EXE = process.platform === 'win32' ? 'pnpm.cmd' : 'pnpm';

/**
 * Where DevEco Studio is installed when nobody says. The first entry is this machine's own
 * memory (ADR 0005 "以后会疼的地方": it goes stale when the machine changes), which is exactly
 * why it is the last thing tried and why using it is announced.
 */
export const FALLBACK_ROOTS = [
    'D:\\Huawei\\DevEco Studio'
];

/** The four paths a resolved toolchain carries, derived from one install root. */
export function pathsFor(root) {
    return {
        nodeBin: join(root, 'tools', 'node', NODE_EXE),
        hvigorwBin: join(root, 'tools', 'hvigor', 'bin', HVIGORW),
        sdkHome: join(root, 'sdk'),
        javaHome: join(root, 'jbr')
    };
}

/**
 * Resolves the toolchain, or says what is missing.
 *
 * Returns `{ nodeBin, hvigorwBin, sdkHome, javaHome, missing, hints, source, root, notes }`.
 * `source` is the branch that won (`DEVECO_SDK_HOME`, `PATH`, `FALLBACK_ROOTS`) or `null`, and
 * `notes` holds the lines the caller prints - the branch it used, and, when the fallback was the
 * one that answered, the instruction to say so explicitly next time.
 */
export function resolveToolchain(env = {}, probe = existsSync) {
    const exists = (candidate) => typeof candidate === 'string' && candidate !== '' && probe(candidate);

    let root = null;
    let source = null;
    const statedSdk = env.DEVECO_SDK_HOME;

    if (exists(statedSdk)) {
        root = dirname(resolve(statedSdk));
        source = 'DEVECO_SDK_HOME';
    }

    // Second branch: a `hvigorw` already on PATH. `<root>/tools/hvigor/bin/hvigorw` is the only
    // place DevEco puts it, so the root is three directories above the one PATH named.
    if (root === null) {
        for (const directory of pathEntries(env.PATH)) {
            const candidate = join(directory, HVIGORW);
            if (exists(candidate)) {
                root = dirname(dirname(dirname(resolve(directory))));
                source = 'PATH';
                break;
            }
        }
    }

    // Last branch: the roots this repository already knows about. ADR 0005 pins three rules for
    // it - it is tried only after the two above failed, the line it puts in `notes` says which
    // root answered, and that line tells the reader to set DEVECO_SDK_HOME instead. A silent
    // fallback quietly becomes the default, and then a machine where the path is wrong fails
    // with "not found" and nothing to act on.
    if (root === null) {
        for (const candidate of FALLBACK_ROOTS) {
            if (exists(pathsFor(candidate).hvigorwBin)) {
                root = resolve(candidate);
                source = 'FALLBACK_ROOTS';
                break;
            }
        }
    }

    const missing = [];
    const hints = [];
    const notes = [];

    if (source === 'FALLBACK_ROOTS') {
        notes.push('toolchain: DevEco Studio is at the known path ' + root
            + ' - set DEVECO_SDK_HOME=' + pathsFor(root).sdkHome + ' to say so explicitly');
    }

    if (root === null) {
        // Nothing to derive from: name the three things that stop a build, in the order a person
        // is meant to fix them, and stop guessing.
        missing.push('sdkHome', 'hvigorwBin', 'javaHome');
        hints.push(...repairHints(FALLBACK_ROOTS[0]));
        return {
            nodeBin: process.execPath,
            hvigorwBin: null,
            sdkHome: null,
            javaHome: null,
            missing,
            hints,
            source,
            root,
            notes
        };
    }

    const paths = pathsFor(root);
    const sdkHome = exists(statedSdk) ? resolve(statedSdk) : (exists(paths.sdkHome) ? paths.sdkHome : null);
    const nodeBin = exists(paths.nodeBin) ? paths.nodeBin : process.execPath;
    const hvigorwBin = exists(paths.hvigorwBin) ? paths.hvigorwBin : null;
    const javaHome = exists(paths.javaHome) ? paths.javaHome : null;

    if (sdkHome === null) {
        missing.push('sdkHome');
        hints.push(repairHints(root)[0]);
    }
    if (hvigorwBin === null) {
        missing.push('hvigorwBin');
        hints.push(repairHints(root)[1]);
    }
    if (javaHome === null) {
        missing.push('javaHome');
        hints.push(repairHints(root)[2]);
    }

    return { nodeBin, hvigorwBin, sdkHome, javaHome, missing, hints, source, root, notes };
}

/**
 * The package manager the upstream bundle is built with, and the one thing a first build needs that
 * does not come from DevEco Studio.
 *
 * A clean checkout has no upstream `node_modules` (`.gitignore` keeps it out, the same way it keeps
 * the 114 MB upstream tree out), so the one command has to install those dependencies before
 * `build-standalone.mjs` can run `pnpm --filter standalone exec vite build`. That install needs
 * pnpm, and pnpm is not part of DevEco: it is whatever the machine has on `PATH`.
 *
 * Resolved like the rest of the toolchain - a `PATH` lookup through the injected probe, so the
 * absence is a branch a case can reach - and reported through the same `missing[]`/`hints[]` pair,
 * with one copyable line, so "no pnpm" reads the same as "no SDK" instead of as a stack trace.
 */
export function resolvePnpm(env = {}, probe = existsSync) {
    const exists = (candidate) => typeof candidate === 'string' && candidate !== '' && probe(candidate);
    for (const directory of pathEntries(env.PATH)) {
        const candidate = join(directory, PNPM_EXE);
        if (exists(candidate)) {
            return { pnpmBin: candidate, missing: [], hints: [] };
        }
    }
    return { pnpmBin: null, missing: ['pnpmBin'], hints: [pnpmRepairHint()] };
}

/**
 * The line that puts pnpm on `PATH`, pinned to the version these sources build with.
 *
 * The version is read from `compatibility/build/upstream.json` (`toolchain.pnpm.version`, which
 * mirrors upstream's `packageManager`) rather than repeated here: two copies of a pin are two pins,
 * and only one of them gets updated.
 */
function pnpmRepairHint() {
    let version = '';
    try {
        const pinned = JSON.parse(readFileSync(join(here, 'upstream.json'), 'utf8'))?.toolchain?.pnpm?.version;
        if (typeof pinned === 'string' && pinned !== '') {
            version = '@' + pinned;
        }
    } catch {
        // A missing or unreadable upstream.json is reported by the steps that read it; the repair
        // line is still worth printing without the version on it.
    }
    return 'npm install --global pnpm' + version;
}

/**
 * The directories `PATH` names, whichever platform's separator the string uses. An empty entry
 * (a trailing separator, which Windows PATHs commonly carry) means "the current directory" and is
 * dropped: this file looks for an installation, not for whatever happens to be lying around.
 */
function pathEntries(value) {
    if (typeof value !== 'string' || value === '') {
        return [];
    }
    return value.split(pathDelimiter).filter((entry) => entry !== '');
}

/**
 * The three repair commands, in the order of `missing[]`: the SDK, the wrapper plus the
 * interpreter it needs on `PATH`, and the JBR that signs the HAP. Each one is written out in the
 * shell this repository is built from (PowerShell on Windows, POSIX elsewhere) with a real path,
 * so a reader can copy the line rather than translate a template.
 */
export function repairHints(root) {
    const paths = pathsFor(root);
    const nodeDir = join(root, 'tools', 'node');
    const hvigorBinDir = join(root, 'tools', 'hvigor', 'bin');
    const jbrBinDir = join(paths.javaHome, 'bin');
    if (process.platform === 'win32') {
        return [
            '$env:DEVECO_SDK_HOME = \'' + paths.sdkHome + '\'',
            '$env:PATH = \'' + nodeDir + pathDelimiter + hvigorBinDir + pathDelimiter + '\' + $env:PATH',
            '$env:PATH = \'' + jbrBinDir + pathDelimiter + '\' + $env:PATH'
        ];
    }
    return [
        'export DEVECO_SDK_HOME=\'' + paths.sdkHome + '\'',
        'export PATH=\'' + nodeDir + pathDelimiter + hvigorBinDir + pathDelimiter + '$PATH\'',
        'export PATH=\'' + jbrBinDir + pathDelimiter + '$PATH\''
    ];
}
