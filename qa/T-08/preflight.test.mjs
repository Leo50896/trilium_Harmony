// Task: T-08 - the seconds-level preflight, in the default test command.
// Traceability: T-08 DoD 1 (each of the four anchors hits exactly once; a 0-hit or 2-hit copy is
//   red and names the anchor id and the file), DoD 2 (`--quick` exits 0; one byte changed in a
//   sampled file exits 1 and names it; the sample is deterministic), DoD 3 (each case within 5 s,
//   measured with `Date.now()` and printed; no build, no device, no child process except node),
//   DoD 4 (a missing upstream tree is red and says how to fetch it, never skipped), DoD 5 (the
//   command is `node qa/T-08/preflight.test.mjs`, and `qa/run-all.ps1` collects it because it
//   walks `qa/**/*.test.mjs`). PRD v4 R7 is the requirement these five items serve.
//
// Why the two halves live in one suite. R7 asks for anchors AND the dist manifest in the default
// test command, because a check that has to be remembered is a check that stops running. Neither
// half is expensive: the anchors are five string searches in four text files, and `--quick` hashes
// sixteen files out of 2.5k - it is the full-manifest mode that would cost a second and a half.
//
// How the reds are proved without breaking the repository. Every "this must be able to go red"
// proof is manufactured on a temporary copy: a two-file anchor copy, and a twenty-file synthetic
// bundle with a synthetic manifest beside it. Nothing here edits the real upstream tree, the real
// 110 MB bundle or the real manifest, so the case can run beside whatever another task is doing.
// The synthetic tree reaches the script through three environment variables the script reads
// (`VERIFY_DIST_MANIFEST`, `VERIFY_DIST_MANIFEST_TARGET`, `VERIFY_DIST_MANIFEST_UPSTREAM`), which
// exist for exactly this: the same reason `fetch-upstream.mjs` reads `TRILIUM_FETCH_DIR`.
//
// The one child process this file starts is `node` (through `process.execPath`, so it is the same
// binary running this case). No build runs, no device is touched, and nothing else is spawned.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { countHits } from '../../compatibility/build/inject.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, '..', '..');
const scriptPath = join(repoRoot, 'compatibility', 'build', 'verify-dist-manifest.mjs');
const upstreamJsonPath = join(repoRoot, 'compatibility', 'build', 'upstream.json');

const upstreamJson = JSON.parse(readFileSync(upstreamJsonPath, 'utf8'));
const upstream = upstreamJson.upstream;
const injections = upstreamJson.injections;

/**
 * Where the upstream source lives: `<root>/Trilium-0.107.0/Trilium-0.107.0`, the same two layers
 * `build-standalone.mjs:48` reads. `TRILIUM_FETCH_DIR` moves the root, exactly as it does for
 * `fetch-upstream.mjs`, so a scratch checkout keeps its source outside the repository.
 */
const upstreamRoot = join(
    process.env.TRILIUM_FETCH_DIR ? resolve(process.env.TRILIUM_FETCH_DIR) : repoRoot,
    ...upstream.directory.split('/')
);

/** The per-case budget DoD 3 sets. */
const CASE_BUDGET_MS = 5000;

function sha256Of(bytes) {
    return createHash('sha256').update(bytes).digest('hex');
}

/**
 * The anchor half of the preflight: every `find` block of every enabled anchor must occur exactly
 * once in the upstream file the entry names.
 *
 * `entries` defaults to `upstream.json`'s list; the negative proofs below pass a single entry so a
 * two-file copy can stand in for the four real files. Returns `{ ok, hits, problems }`, and every
 * problem names the anchor id and the file - that pair is what DoD 1 asks the red run to print,
 * because "an anchor moved" is useless without knowing which one and where.
 */
function checkAnchors(root, entries = injections) {
    const hits = [];
    const problems = [];
    for (const entry of entries) {
        if (entry.enabled !== true) {
            continue;
        }
        const file = join(root, ...entry.file.split('/'));
        let source;
        try {
            source = readFileSync(file, 'utf8');
        } catch (error) {
            problems.push('anchor "' + entry.id + '": cannot read ' + entry.file + ' (' + (error.code ?? error.message) + ')');
            continue;
        }
        const finds = Array.isArray(entry.find) ? entry.find : [entry.find];
        for (const [block, find] of finds.entries()) {
            const count = countHits(source, find);
            hits.push({ id: entry.id, block, count });
            if (count !== 1) {
                problems.push('anchor "' + entry.id + '" block ' + block + ' hits ' + count
                    + ' time(s) in ' + entry.file + ', expected exactly 1');
            }
        }
    }
    return { ok: problems.length === 0, hits, problems };
}

/**
 * One `verify-dist-manifest.mjs --quick` run, timed. `paths` overrides the three files the script
 * reads; leaving it out runs it against the real checkout.
 */
function runQuick(paths) {
    const environment = { ...process.env };
    if (paths !== undefined) {
        environment.VERIFY_DIST_MANIFEST = paths.manifestFile;
        environment.VERIFY_DIST_MANIFEST_TARGET = paths.bundleDir;
        environment.VERIFY_DIST_MANIFEST_UPSTREAM = paths.upstreamDir;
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
    console.log('--quick: exit ' + child.status + ' in ' + elapsedMs + ' ms');
    return { status: child.status, output, elapsedMs };
}

/** The `sample: <path>` lines `--quick` prints, which are the batch it actually re-hashed. */
function sampleLines(output) {
    return output.split(/\r?\n/)
        .filter((line) => line.startsWith('sample: '))
        .map((line) => line.slice('sample: '.length));
}

/** The first output line containing `needle`, trimmed - the line the report quotes as evidence. */
function namedLine(output, needle) {
    const line = output.split(/\r?\n/).find((candidate) => candidate.includes(needle));
    return line === undefined ? '(the run printed no such line)' : line.trim();
}

/**
 * A small bundle (20 files) with a matching manifest and a matching upstream tree, so the
 * "one changed byte" and "no upstream tree" proofs need no copy of the real 110 MB tree. The
 * header names the real `upstream.json` version and tag because that is what `--quick` checks it
 * against; nothing else is shared with the real checkout.
 */
function makeSyntheticCheckout(root) {
    const bundleDir = join(root, 'bundle');
    const upstreamDir = join(root, 'upstream');
    const manifestFile = join(root, 'dist-manifest.sha256');

    const files = [];
    let totalBytes = 0;
    for (let index = 0; index < 20; index += 1) {
        const relativePath = 'dir/file-' + String(index).padStart(2, '0') + '.txt';
        const absolute = join(bundleDir, ...relativePath.split('/'));
        mkdirSync(dirname(absolute), { recursive: true });
        const body = Buffer.from('packed file ' + index + '\n', 'utf8');
        writeFileSync(absolute, body);
        files.push({ path: relativePath, sha256: sha256Of(body) });
        totalBytes += body.length;
    }

    const inputs = upstream.inputs.map((path) => {
        const absolute = join(upstreamDir, ...path.split('/'));
        mkdirSync(dirname(absolute), { recursive: true });
        const body = Buffer.from('pinned upstream ' + path + '\n', 'utf8');
        writeFileSync(absolute, body);
        return { path, sha256: sha256Of(body) };
    });

    const lines = [
        '# synthetic manifest written by qa/T-08/preflight.test.mjs',
        'upstream-version ' + upstream.version,
        'upstream-source ' + upstream.repository + '@' + upstream.tag,
        'upstream-commit unknown (synthetic tree)',
        'upstream-inputs ' + inputs.length,
        ...inputs.map((input) => 'upstream-input ' + input.path + ' ' + input.sha256),
        'built-with node synthetic',
        'packed-files ' + files.length,
        'packed-bytes ' + totalBytes,
        'target entry/src/main/resources/rawfile/standalone/',
        ''
    ];
    for (const file of files) {
        lines.push(file.sha256 + '  ' + file.path);
    }
    writeFileSync(manifestFile, lines.join('\n') + '\n', 'utf8');

    return { manifestFile, bundleDir, upstreamDir };
}

test('T-08 preflight: four anchors hit once and `verify-dist-manifest --quick` exits 0', () => {
    const caseStartedAt = Date.now();

    // DoD 4 first: without the source there is nothing to search, and the failure has to say how
    // to get it. A skipped anchor check is the one outcome this task exists to prevent.
    assert.ok(existsSync(upstreamRoot),
        'the upstream source tree is missing at ' + upstreamRoot
        + '; run `node compatibility/build/fetch-upstream.mjs` - this case does not skip');

    // DoD 1: the four anchors, each block exactly once.
    const anchors = checkAnchors(upstreamRoot);
    for (const hit of anchors.hits) {
        console.log('anchor "' + hit.id + '" block ' + hit.block + ': ' + hit.count + ' hit(s)');
    }
    const anchorCount = anchors.hits.filter((hit) => hit.block === 0).length;
    assert.ok(anchorCount >= 4,
        'upstream.json must carry at least the four anchors T-08 names, found ' + anchorCount);
    assert.equal(anchors.problems.length, 0,
        'every anchor block must hit exactly once:\n' + anchors.problems.join('\n'));

    // DoD 2: the quick manifest check exits 0 on the checkout the full mode accepts, and says
    // what it checked - "OK" alone would be satisfied by a `--quick` that checked nothing.
    const first = runQuick();
    assert.equal(first.status, 0,
        '`--quick` must exit 0 on a checkout the full mode accepts:\n' + first.output);
    assert.match(first.output, /verify-dist-manifest --quick: OK/,
        'the quick run must name its own mode and what it covered:\n' + first.output);
    const firstSample = sampleLines(first.output);
    assert.equal(firstSample.length, 16,
        'the sample is sixteen files (DoD 2 says at least 16), got ' + firstSample.length);

    // DoD 2: the same tree picks the same batch twice - a sample that moves would make a green
    // run say nothing about the tree the next run sees.
    const second = runQuick();
    assert.equal(second.status, 0, '`--quick` must be green twice:\n' + second.output);
    assert.deepEqual(sampleLines(second.output), firstSample,
        'the same tree must pick the same sample on both runs (fixed seed)');

    // DoD 3: the budget, per run.
    for (const run of [first, second]) {
        assert.ok(run.elapsedMs <= CASE_BUDGET_MS,
            '`--quick` took ' + run.elapsedMs + ' ms, the DoD budget is ' + CASE_BUDGET_MS + ' ms');
    }

    const caseMs = Date.now() - caseStartedAt;
    console.log('case 1: ' + caseMs + ' ms (budget ' + CASE_BUDGET_MS + ' ms)');
    assert.ok(caseMs <= CASE_BUDGET_MS, 'case 1 took ' + caseMs + ' ms, over the ' + CASE_BUDGET_MS + ' ms budget');
});

test('T-08 preflight: the checks go red on a 0/2-hit anchor, a changed byte and no upstream tree', () => {
    const caseStartedAt = Date.now();
    const root = mkdtempSync(join(tmpdir(), 'tn-preflight-'));
    try {
        // DoD 1, second half: 0 and 2 hits, manufactured on a copy of one anchor's file.
        const single = injections.find((entry) =>
            entry.enabled === true && (Array.isArray(entry.find) ? entry.find.length : 1) === 1);
        assert.ok(single !== undefined, 'upstream.json must carry a single-block anchor to copy');
        const anchorText = Array.isArray(single.find) ? single.find[0] : single.find;
        const copyRoot = join(root, 'anchor-copy');
        const copyFile = join(copyRoot, ...single.file.split('/'));
        mkdirSync(dirname(copyFile), { recursive: true });

        writeFileSync(copyFile, '', 'utf8');
        const zeroHits = checkAnchors(copyRoot, [single]);
        console.log('0-hit copy -> ' + zeroHits.problems.join(' | '));
        assert.equal(zeroHits.ok, false, 'a 0-hit anchor must be red');
        assert.ok(zeroHits.problems.some((problem) =>
            problem.includes(single.id) && problem.includes(single.file)),
        'the 0-hit failure must name the anchor id and the file, got: ' + zeroHits.problems.join(' | '));

        writeFileSync(copyFile, anchorText + '\n' + anchorText + '\n', 'utf8');
        const twoHits = checkAnchors(copyRoot, [single]);
        console.log('2-hit copy -> ' + twoHits.problems.join(' | '));
        assert.equal(twoHits.ok, false, 'a 2-hit anchor must be red');
        assert.ok(twoHits.problems.some((problem) =>
            problem.includes(single.id) && problem.includes(single.file)),
        'the 2-hit failure must name the anchor id and the file, got: ' + twoHits.problems.join(' | '));

        // DoD 2, second half: one byte changed in a sampled file is red and names that file. The
        // byte keeps the file's length, so the packed-bytes check cannot be what catches it.
        const synthetic = makeSyntheticCheckout(join(root, 'synthetic'));
        const green = runQuick(synthetic);
        assert.equal(green.status, 0, 'the synthetic checkout must pass before it is broken:\n' + green.output);
        const sampled = sampleLines(green.output);
        assert.equal(sampled.length, 16, 'the sample is sixteen files, got ' + sampled.length);

        const victim = sampled[0];
        const victimFile = join(synthetic.bundleDir, ...victim.split('/'));
        const bytes = readFileSync(victimFile);
        bytes[0] = bytes[0] === 0x78 ? 0x79 : 0x78;
        writeFileSync(victimFile, bytes);

        const red = runQuick(synthetic);
        assert.equal(red.status, 1, 'one changed byte in a sampled file must exit 1:\n' + red.output);
        assert.match(red.output, /sample changed: /,
            'the failure must say a sampled file changed:\n' + red.output);
        assert.ok(red.output.includes(victim),
            'the failure must name the sampled file ' + victim + ':\n' + red.output);
        console.log('one byte changed in ' + victim + ' -> ' + namedLine(red.output, 'sample changed: '));

        // DoD 4: no upstream tree means red with the command that fetches it - never a skip.
        const missing = runQuick({ ...synthetic, upstreamDir: join(root, 'no-upstream-here') });
        assert.equal(missing.status, 1, 'a missing upstream tree must be red, never skipped:\n' + missing.output);
        assert.ok(missing.output.includes('node compatibility/build/fetch-upstream.mjs'),
            'the failure must say how to fetch the source:\n' + missing.output);
        console.log('no upstream tree -> ' + namedLine(missing.output, 'run: '));
    } finally {
        rmSync(root, { recursive: true, force: true });
    }

    const caseMs = Date.now() - caseStartedAt;
    console.log('case 2: ' + caseMs + ' ms (budget ' + CASE_BUDGET_MS + ' ms)');
    assert.ok(caseMs <= CASE_BUDGET_MS, 'case 2 took ' + caseMs + ' ms, over the ' + CASE_BUDGET_MS + ' ms budget');
});
