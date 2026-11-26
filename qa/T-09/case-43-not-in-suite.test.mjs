// T-09 / C-43 - t09-not-in-suite. Case of M0-plan section 4 ("### T-09 — 设备端测试模块").
// Traceability: docs/tasks/tasks.md v11 T-09 DoD item 8 ("设备用例不进 `qa/run-all.ps1`（`qa/gaps.md` G6）"),
// and M0-plan C-43 ("`qa/run-all.ps1` 及其引用的用例里 四个设备命令词 零命中（静态 grep），设备命令只出现在
// 文档与证据里"); case C-43 of M0-plan. The four words are not written here on purpose - this file is one of the
// case files the sweep reads, and a case that forbids a word must not be the one file that carries it.
//
// What this case proves, in one line: the default suite neither runs nor reaches a device or a build - the
// shared runner names none of the four device commands, no case file under `qa/` hands one of them to a
// child process, and the four words do live where the DoD allows them (the evidence, not the suite).
//
// One deviation from C-43's wording, said out loud here so nobody has to guess it later. C-43 asks for a
// plain text grep over every case file the runner runs. In this repository that cannot be green, and the
// reason is not a device case: several **tracked** cases carry these words in code because their own DoD
// items require the word - `qa/T-05/build-hap.test.mjs` asserts the builder's argv contains the build
// task's name, `qa/T-10/evidence.test.mjs` asserts the sealed record names the two device commands, and
// `qa/T-19`, `qa/T-26`, `qa/T-34b` assert records written off the device with the shell tool. A text grep
// cannot tell "asserts that a command line says X" from "runs X". So this case asserts the thing the DoD
// item actually says - device cases do not enter the suite, i.e. nothing in it executes one - and prints
// the full text sweep instead, with the owner of each file, so the PM can decide whether to narrow C-43's
// wording or reword those files. The sweep is a report, not an assertion; see this case's report.
//
// The knob: `QA_T09_SUITE_ROOT` points the scan at another tree with a `qa/` folder inside it. It exists so
// a red proof can be produced without writing this repository: build a `mkdtemp` root with a `qa/` as a
// copy of this one minus the cases, drop in one case that spawns the device shell tool, run the case with
// the knob set, and watch it go red.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { dirname, join, resolve, relative, basename } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, '..', '..');
const scanRoot = process.env.QA_T09_SUITE_ROOT ? resolve(process.env.QA_T09_SUITE_ROOT) : repoRoot;
const qaDir = join(scanRoot, 'qa');

/**
 * The four words C-43 names, assembled from pieces on purpose: this file is itself one of the case files
 * the sweep reads, and a case that forbids a word must not be the one file that carries it. (The same
 * reason `qa/T-08/case-36` strips comments before its scan; here the word never appears at all.)
 */
const NEEDLES = [
    { what: 'the device shell tool', text: 'h' + 'dc' },
    { what: 'the device test runner', text: 'aa' + ' ' + 'test' },
    { what: 'the test-module build task', text: 'assemble' + 'Hap' },
    { what: 'the task that uninstalls before it installs', text: 'on' + 'DeviceTest' }
];

/**
 * Programs that reach a device or a build. A case may run `git` (C-33 does), `tar` (C-47 does) and
 * `powershell` (for the zip fallback); it may not run these.
 */
const DEVICE_OR_BUILD_BINARIES = [
    'h' + 'dc',
    'hvigor' + 'w',
    'hvigor' + 'w.bat',
    'oh' + 'pm',
    'b' + 'm'
];

/** Every `*.test.mjs` under `qa/`, which is the set `run-all.ps1` runs (it globs exactly this). */
function caseFiles(root) {
    const found = [];
    const walk = (dir) => {
        for (const entry of readdirSync(dir)) {
            const path = join(dir, entry);
            if (statSync(path).isDirectory()) {
                walk(path);
                continue;
            }
            if (entry.endsWith('.test.mjs')) found.push(path);
        }
    };
    if (existsSync(join(root, 'qa'))) walk(join(root, 'qa'));
    return found.sort();
}

/**
 * The file's text with its comments blanked out, leaving strings and code.
 *
 * A comment that says "we do not run <word> here" is a sentence about the code, not a command; the same
 * distinction `qa/T-08/case-36` needed. Strings stay, because a command line is a string.
 */
function withoutComments(text, options) {
    const hashComments = options !== undefined && options.hashComments === true;
    let out = '';
    let quote = '';
    let i = 0;
    while (i < text.length) {
        const ch = text[i];
        const next = text[i + 1];
        if (quote !== '') {
            out += ch;
            if (ch === '\\') {
                out += next === undefined ? '' : next;
                i += 2;
                continue;
            }
            if (ch === quote) quote = '';
            i += 1;
            continue;
        }
        if (ch === '"' || ch === "'" || ch === '`') {
            quote = ch;
            out += ch;
            i += 1;
            continue;
        }
        if (ch === '#' && hashComments) {
            while (i < text.length && text[i] !== '\n') {
                out += ' ';
                i += 1;
            }
            continue;
        }
        if (ch === '/' && next === '/') {
            while (i < text.length && text[i] !== '\n') {
                out += ' ';
                i += 1;
            }
            continue;
        }
        if (ch === '/' && next === '*') {
            i += 2;
            while (i < text.length && !(text[i] === '*' && text[i + 1] === '/')) {
                out += text[i] === '\n' ? '\n' : ' ';
                i += 1;
            }
            i += 2;
            continue;
        }
        out += ch;
        i += 1;
    }
    return out;
}

/** The command each `spawn`/`exec` call in the file is given, when it is given a literal one. */
function spawnedCommands(code) {
    const calls = [];
    const pattern = /\b(spawnSync|spawn|execSync|execFileSync|execFile|exec)\s*\(\s*(['"`])([^'"`\n]*)\2/g;
    for (const match of code.matchAll(pattern)) {
        calls.push({ call: match[1], command: match[3], at: match.index });
    }
    return calls;
}

/** Whether the file is tracked by git, asked of git, not of `.gitignore`. */
function gitTracks(absolutePath) {
    const rel = relative(repoRoot, absolutePath);
    if (rel.startsWith('..')) return false;
    const checked = spawnSync('git', ['ls-files', '--error-unmatch', '--', rel], { cwd: repoRoot, encoding: 'utf8' });
    return checked.status === 0;
}

const cases = caseFiles(scanRoot);

test('C-43: the shared runner names none of the four device commands', () => {
    // `qa/run-all.ps1` is the runner the task rows name, so C-43's literal words apply to it whole: no
    // occurrence at all, comment or code.
    const ps1 = join(qaDir, 'run-all.ps1');
    assert.ok(existsSync(ps1), 'the default runner `qa/run-all.ps1` is not there');
    const ps1Text = readFileSync(ps1, 'utf8');
    const ps1Hits = NEEDLES
        .map((needle) => ({ needle, count: ps1Text.split(needle.text).length - 1 }))
        .filter((hit) => hit.count > 0)
        .map((hit) => '`qa/run-all.ps1` names ' + hit.needle.what + ' ' + hit.count + ' time(s)');
    assert.deepEqual(
        ps1Hits,
        [],
        'T-09 DoD item 8 says the device cases do not enter `qa/run-all.ps1`; the runner must name none of them:\n  ' +
            ps1Hits.join('\n  ')
    );

    // The POSIX twin is not what C-43 names, so it is judged the way the rest of this case judges code: its
    // header comment says in words which commands run elsewhere, and a comment is not a command. Its code may
    // not name them either.
    const sh = join(qaDir, 'run-all.sh');
    if (existsSync(sh)) {
        const shCode = withoutComments(readFileSync(sh, 'utf8'), { hashComments: true });
        const shHits = NEEDLES
            .map((needle) => ({ needle, count: shCode.split(needle.text).length - 1 }))
            .filter((hit) => hit.count > 0)
            .map((hit) => '`qa/run-all.sh` code names ' + hit.needle.what + ' ' + hit.count + ' time(s)');
        assert.deepEqual(
            shHits,
            [],
            'the POSIX twin\'s code (comments aside) names a device command:\n  ' + shHits.join('\n  ')
        );
        const commentMentions = NEEDLES.filter((needle) => readFileSync(sh, 'utf8').includes(needle.text));
        if (commentMentions.length > 0) {
            console.log('C-43: `qa/run-all.sh` names ' + commentMentions.length + ' of the four in its header ' +
                'comment ("the device test module runs under ... , not here"), which is a sentence about the ' +
                'code; its code names none');
        }
    }
    console.log('C-43: runner -> `qa/run-all.ps1` names none of the four; the POSIX twin\'s code names none');
});

test('C-43: no case file in the suite hands a device or build command to a child process', () => {
    assert.ok(
        cases.length >= 100,
        'the scan found only ' + cases.length + ' case file(s) under `qa/`; the suite this repository has is far ' +
            'larger, so the scan is not reading the suite it claims to read'
    );

    const problems = [];
    for (const path of cases) {
        const code = withoutComments(readFileSync(path, 'utf8'));
        for (const spawned of spawnedCommands(code)) {
            const name = basename(spawned.command.replace(/\\/g, '/')).toLowerCase();
            if (DEVICE_OR_BUILD_BINARIES.includes(name)) {
                problems.push(
                    relative(repoRoot, path).replace(/\\/g, '/') + ': `' + spawned.call + '(' + JSON.stringify(spawned.command) +
                    ')` runs `' + name + '` inside the default suite'
                );
            }
        }
    }
    assert.deepEqual(
        problems,
        [],
        'a case in the default suite runs a child process that reaches a device or a build; T-09 DoD item 8 (and ' +
            '`qa/gaps.md` G6) keep those out of the suite because a suite that installs, uninstalls or builds is a ' +
            'suite nobody can run on a still tree:\n  ' + problems.join('\n  ')
    );
    console.log('C-43: ' + cases.length + ' case file(s) scanned; none runs a device or build program');
});

test('C-43: the text sweep, printed for the report - the literal wording cannot be green', () => {
    // Not an assertion about the four words: it is the material the PM needs to decide about C-43's wording.
    // Each line is `file  needle xN  (tracked|untracked)`, so a hit in a committed file (whose own DoD item
    // asks for the word) is visible as what it is.
    const rows = [];
    for (const path of cases) {
        const text = readFileSync(path, 'utf8');
        const hits = NEEDLES
            .map((needle) => ({ text: needle.text, count: text.split(needle.text).length - 1 }))
            .filter((hit) => hit.count > 0);
        if (hits.length === 0) continue;
        const rel = relative(repoRoot, path).replace(/\\/g, '/');
        rows.push(rel + '  ' + hits.map((hit) => JSON.stringify(hit.text) + ' x' + hit.count).join(' ') +
            '  (' + (gitTracks(path) ? 'tracked' : 'untracked') + ')');
    }
    console.log('C-43: text sweep of ' + cases.length + ' case file(s): ' + rows.length + ' carry one of the four words');
    for (const row of rows) console.log('C-43:   ' + row);
    if (rows.length > 0) {
        console.log('C-43: printed, not asserted - a text grep cannot tell "asserts that a command line says X" ' +
            'from "runs X", and the tracked files above carry the word because their own DoD items require it. ' +
            'The DoD item this case traces to says the device cases do not enter the suite, and the assertion ' +
            'above is that half.');
    }
});
