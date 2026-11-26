// Task: T-08 - the seconds-level preflight in the default test command.
// Traceability: T-08 DoD item 4 ("a missing upstream tree is red and prints `node compatibility/build/
//   fetch-upstream.mjs`; it must not skip").
// It proves: "the five pinned upstream inputs are checked" cannot be satisfied by a check that finds
//   no source tree and carries on. With the source gone the run exits non-zero, says where it looked,
//   and prints the one command that brings the source back - so the reader of a red suite is never
//   left with "this check was skipped" as the answer.
//
// How the source is taken away without touching the real one. `verify-dist-manifest.mjs` reads the
// root its upstream tree hangs under from `VERIFY_DIST_MANIFEST_UPSTREAM`, and only that variable is
// moved here: the manifest, the 110 MB bundle and `upstream.json` stay the real ones. That is the
// strongest form of the proof - the run is green before the pointer moves and red after, so the red
// is the missing tree and not a fixture this case built.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, '..', '..');
const scriptPath = join(repoRoot, 'compatibility', 'build', 'verify-dist-manifest.mjs');
const upstreamJsonPath = join(repoRoot, 'compatibility', 'build', 'upstream.json');
const realManifestPath = join(repoRoot, 'compatibility', 'dist-manifest.sha256');
const realBundleDir = join(repoRoot, 'entry', 'src', 'main', 'resources', 'rawfile', 'standalone');

const upstreamJson = JSON.parse(readFileSync(upstreamJsonPath, 'utf8'));
const upstream = upstreamJson.upstream;

/** The per-case budget T-08 DoD item 3 sets for every preflight check. */
const CASE_BUDGET_MS = 5000;

/** The command DoD item 4 requires a red run to print, character for character. */
const FETCH_COMMAND = 'node compatibility/build/fetch-upstream.mjs';

/** One `--quick` run, timed; `upstreamDir` overrides only the root the upstream tree hangs under. */
function runQuick(upstreamDir) {
    const environment = { ...process.env };
    if (upstreamDir !== undefined) {
        environment.VERIFY_DIST_MANIFEST_UPSTREAM = upstreamDir;
    }
    const startedAt = Date.now();
    const child = spawnSync(process.execPath, [scriptPath, '--quick'], {
        cwd: repoRoot,
        encoding: 'utf8',
        env: environment
    });
    const elapsedMs = Date.now() - startedAt;
    assert.equal(child.error, undefined, 'node could not be started: ' + String(child.error));
    const output = (child.stdout ?? '') + (child.stderr ?? '');
    console.log('--quick (upstream ' + (upstreamDir ?? '(the real tree)') + '): exit ' + child.status
        + ' in ' + elapsedMs + ' ms');
    return { status: child.status, output, elapsedMs };
}

/** The output line naming `needle`, trimmed - what the report quotes as evidence. */
function namedLine(output, needle) {
    const line = output.split(/\r?\n/).find((candidate) => candidate.includes(needle));
    return line === undefined ? '(the run printed no such line)' : line.trim();
}

/** The files the run lists as missing or unreadable upstream inputs. */
function inputProblemLines(output) {
    return output.split(/\r?\n/)
        .filter((line) => line.trimStart().startsWith('upstream-input '))
        .map((line) => line.trim());
}

test('T-08 DoD item 4: with no upstream tree the run is red and names the command that fetches it', () => {
    assert.equal(existsSync(scriptPath), true, 'no entry point at ' + scriptPath);
    // Both are build products; without them the run is red for a reason that has nothing to do with
    // the missing tree, and the proof below would say nothing (qa/gaps.md G31).
    assert.equal(existsSync(realManifestPath), true,
        'no manifest at ' + realManifestPath + '; run `node compatibility/build/build-hap.mjs` first');
    assert.equal(existsSync(realBundleDir), true,
        'no bundle at ' + realBundleDir + '; run `node compatibility/build/build-hap.mjs` first');

    // Green first. Without this, the red below could be a checker that always fails; with it, the one
    // thing that changed between the two runs is the pointer to the upstream tree.
    const green = runQuick();
    assert.equal(green.status, 0,
        'the checkout must be green with its real upstream tree, or the red below is not the missing '
        + 'tree:\n' + green.output.slice(0, 3000));

    const dir = mkdtempSync(join(tmpdir(), 'qa-t08-no-upstream-'));
    try {
        assert.ok(dir.length > 0, 'mkdtempSync returned nothing usable');
        // A path that does not exist: `VERIFY_DIST_MANIFEST_UPSTREAM` names the root the five pinned
        // inputs hang under (`<root>/package.json`, ...), so a missing root is the shape of a clean
        // checkout that has never run the fetch.
        const absent = join(dir, 'never-fetched');
        assert.equal(existsSync(absent), false, 'the fixture root is supposed to be absent');

        const red = runQuick(absent);
        assert.notEqual(red.status, 0,
            'a missing upstream tree must not exit 0; the five pinned inputs cannot be checked and a '
            + 'green run would say they were:\n' + red.output.slice(0, 3000));
        assert.equal(red.status, 1,
            'the failure must be the documented exit code 1, got ' + red.status
            + ':\n' + red.output.slice(0, 3000));

        // Not a skip, in either of the two ways a run can pretend: the OK line, or the word.
        assert.doesNotMatch(red.output, /verify-dist-manifest --quick: OK/,
            'the red run printed the OK line as well:\n' + red.output.slice(0, 3000));
        assert.doesNotMatch(red.output, /skip/i,
            'the red run talked about skipping; DoD item 4 says a missing tree is a failure, not a skip:\n'
            + red.output.slice(0, 3000));

        // Where it looked: the pointer has to be honoured, or the run would have been green against
        // the real tree and this case would be asserting nothing.
        assert.ok(red.output.includes(absent),
            'the red run must name the root it looked under (' + absent + '), otherwise '
            + 'VERIFY_DIST_MANIFEST_UPSTREAM was ignored:\n' + red.output.slice(0, 3000));
        assert.ok(red.output.includes(FETCH_COMMAND),
            'the red run must print `' + FETCH_COMMAND + '` so the reader can fix it:\n'
            + red.output.slice(0, 3000));
        assert.match(red.output, /run: node compatibility\/build\/fetch-upstream\.mjs/,
            'the fetch command must be printed as a copyable `run:` line:\n' + red.output.slice(0, 3000));

        // The five pinned inputs must be named as the thing that could not be checked, not just the
        // folder: "no upstream source" alone could be a broken path.
        assert.match(red.output, /the five pinned inputs cannot be checked|upstream-input /,
            'the red run must say what the missing tree stopped it from checking:\n'
            + red.output.slice(0, 3000));

        assert.ok(red.elapsedMs <= CASE_BUDGET_MS,
            'the failing run took ' + red.elapsedMs + ' ms, over the ' + CASE_BUDGET_MS + ' ms budget');
        console.log('no upstream tree -> ' + namedLine(red.output, 'no upstream source at '));
        console.log('no upstream tree -> ' + namedLine(red.output, 'run: '));
    } finally {
        rmSync(dir, { recursive: true, force: true });
    }
});

test('T-08 DoD item 4: a tree that exists but lacks a pinned input is red and names that input', () => {
    // The harsher shape of the same defect: the folder is there, so an `existsSync` on the root passes,
    // and only the per-input check can notice that the source is not the one the manifest pins.
    const dir = mkdtempSync(join(tmpdir(), 'qa-t08-half-upstream-'));
    try {
        assert.ok(dir.length > 0, 'mkdtempSync returned nothing usable');
        // The root exists and is empty: no `package.json`, no `apps/standalone/src/main.ts`, none of
        // the five the manifest pins a hash for.
        assert.ok(existsSync(dir), 'the fixture root must exist for this half of the proof');
        assert.deepEqual(readdirSync(dir), [], 'the fixture root is supposed to hold no input file');

        const red = runQuick(dir);
        assert.equal(red.status, 1,
            'an upstream root that holds no input file must exit 1, got ' + red.status
            + ':\n' + red.output.slice(0, 3000));

        const problems = inputProblemLines(red.output);
        assert.ok(problems.length > 0,
            'the run must list the pinned inputs it could not read, with `upstream-input ...` lines:\n'
            + red.output.slice(0, 3000));
        // Every one of the five is missing here, so every one has to be named: a check that stopped at
        // the first would leave the reader fixing the tree one rebuild at a time.
        for (const path of upstream.inputs) {
            assert.ok(problems.some((line) => line.includes(path)),
                'the red run must name the missing input ' + path + '; it named:\n' + problems.join('\n'));
        }
        assert.ok(red.output.includes(FETCH_COMMAND),
            'a tree without its pinned inputs must still print `' + FETCH_COMMAND + '`:\n'
            + red.output.slice(0, 3000));
        console.log('empty upstream root -> exit ' + red.status + ', ' + problems.length
            + ' input problem(s), first: ' + problems[0]);
        console.log('empty upstream root -> ' + namedLine(red.output, 'run: '));
    } finally {
        rmSync(dir, { recursive: true, force: true });
    }
});
