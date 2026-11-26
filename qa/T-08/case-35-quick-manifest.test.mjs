// Task: T-08 - the seconds-level preflight in the default test command.
// Traceability: T-08 DoD item 2 ("`--quick` exits 0; one byte changed in a sampled file exits 1 and
//   names it; the sample must be deterministic").
// It proves: the seconds-level manifest check is green on the checkout this repository actually has,
//   and that its green means something - the batch it re-hashes is fixed by the manifest's file list
//   (not by a clock, not by file contents, not by modification times), it is really hashed, and one
//   changed byte or one missing file in that batch turns the exit code into 1 with the path named.
//
// How the red half stays out of the repository. The check reads three inputs, and
// `verify-dist-manifest.mjs` lets all three move: `VERIFY_DIST_MANIFEST`,
// `VERIFY_DIST_MANIFEST_TARGET`, `VERIFY_DIST_MANIFEST_UPSTREAM` (the three variables `qa/T-08/
// preflight.test.mjs` uses as well). So the red runs point at a twenty-four-file bundle written by
// this case inside a `mkdtemp` folder, with a manifest and an upstream tree that match it byte for
// byte. Nothing here edits the real 110 MB bundle, the real manifest or the real upstream tree, so the
// case can run beside whatever other tasks are doing.
//
// Does this duplicate the engineer's own test? Partly, and deliberately not wholly. `qa/T-08/
// preflight.test.mjs` proves "changed byte -> exit 1" on a fixture of its own; this case proves the
// same DoD item from the outside and adds the three things that case does not assert: the sample is
// the same sixteen paths over changed bytes (determinism of the *selection*), the green line reports
// the number of files it really hashed, and a *missing* sampled file is red and named rather than
// only a changed one.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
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

/** The floor T-08 DoD item 2 sets for the sample: sixteen files. */
const SAMPLE_SIZE = 16;

/** The number of files in the throwaway bundle. More than the sample, so the sample is a real subset. */
const FIXTURE_FILES = 24;

function sha256Of(bytes) {
    return createHash('sha256').update(bytes).digest('hex');
}

/**
 * One `verify-dist-manifest.mjs --quick` run, timed. `paths` moves the three inputs the script reads;
 * leaving it out runs it against the real checkout, exactly as the default test command does.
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

/** The `sample: <path>` lines, which are the batch the run really re-hashed. */
function samplePaths(result) {
    return result.output.split(/\r?\n/)
        .filter((line) => line.startsWith('sample: '))
        .map((line) => line.slice('sample: '.length));
}

/**
 * A twenty-four-file bundle with a manifest and an upstream tree that match it byte for byte.
 *
 * The header has to name the real `upstream.json` version, repository and tag, because `--quick`
 * checks the manifest header against that file and nothing here is allowed to edit it. Everything
 * else - the file list, the hashes, the byte total, the pinned inputs - belongs to this fixture, so
 * the red below is the one byte this case changes and not something inherited from the real tree.
 */
function makeSyntheticCheckout(root) {
    const bundleDir = join(root, 'bundle');
    const upstreamDir = join(root, 'upstream');
    const manifestFile = join(root, 'dist-manifest.sha256');

    const files = [];
    let totalBytes = 0;
    for (let index = 0; index < FIXTURE_FILES; index += 1) {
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
        const body = Buffer.from('pinned upstream input ' + path + '\n', 'utf8');
        writeFileSync(absolute, body);
        return { path, sha256: sha256Of(body) };
    });

    const lines = [
        '# synthetic manifest written by qa/T-08/case-35-quick-manifest.test.mjs',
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

    return { manifestFile, bundleDir, upstreamDir, files };
}

/** Flips one byte of `file` without changing its length, so no byte-count check can be the one that reddens. */
function flipOneByte(file) {
    const bytes = readFileSync(file);
    assert.ok(bytes.length > 0, 'the fixture file ' + file + ' is empty, so there is nothing to change');
    bytes[0] = bytes[0] === 0x78 ? 0x79 : 0x78;
    writeFileSync(file, bytes);
}

test('T-08 DoD item 2: `--quick` exits 0 on this checkout and really hashes sixteen files', () => {
    assert.equal(existsSync(scriptPath), true, 'no entry point at ' + scriptPath);
    // Both halves are build products. A checkout that has not been built is red for a known reason
    // (qa/gaps.md G31); the message has to say which command produces them, not just "missing".
    assert.equal(existsSync(realManifestPath), true,
        'no manifest at ' + realManifestPath + '; run `node compatibility/build/build-hap.mjs` first');
    assert.equal(existsSync(realBundleDir), true,
        'no bundle at ' + realBundleDir + '; run `node compatibility/build/build-hap.mjs` first');

    const result = runQuick();
    assert.equal(result.status, 0,
        '`--quick` must exit 0 on a checkout the full mode accepts:\n' + result.output.slice(0, 3000));
    assert.match(result.output, /verify-dist-manifest --quick: OK/,
        'the green run must name its own mode; "OK" alone would not say what was checked:\n'
        + result.output.slice(0, 3000));
    assert.match(result.output, new RegExp(SAMPLE_SIZE + ' sampled file\\(s\\) hashed'),
        'the green line must report the files it hashed, not just that it passed:\n'
        + result.output.slice(0, 3000));

    const sample = samplePaths(result);
    assert.equal(sample.length, SAMPLE_SIZE,
        'the sample is ' + SAMPLE_SIZE + ' files (DoD item 2 says at least 16), got ' + sample.length);
    assert.equal(new Set(sample).size, SAMPLE_SIZE, 'the sample must be ' + SAMPLE_SIZE + ' distinct paths');
    for (const path of sample) {
        assert.equal(existsSync(join(realBundleDir, ...path.split('/'))), true,
            'the sample names ' + path + ', which is not in ' + realBundleDir
            + '. A sample of paths that do not exist would hash nothing and still print a sample line');
    }
    assert.ok(result.elapsedMs <= CASE_BUDGET_MS,
        '`--quick` took ' + result.elapsedMs + ' ms, over the ' + CASE_BUDGET_MS + ' ms budget');
    console.log('real checkout: exit 0, ' + sample.length + ' sampled path(s), all present, '
        + result.elapsedMs + ' ms');
});

test('T-08 DoD item 2: the sampled batch is the same sixteen paths on every run, whatever the bytes', () => {
    const dir = mkdtempSync(join(tmpdir(), 'qa-t08-quick-sample-'));
    try {
        assert.ok(dir.length > 0, 'mkdtempSync returned nothing usable');
        const fixture = makeSyntheticCheckout(dir);

        const first = runQuick(fixture);
        assert.equal(first.status, 0, 'the fixture must be green before it is used as a baseline:\n'
            + first.output.slice(0, 3000));
        const firstSample = samplePaths(first);
        assert.equal(firstSample.length, SAMPLE_SIZE,
            'the fixture holds ' + FIXTURE_FILES + ' files, so the sample is ' + SAMPLE_SIZE
            + ' of them; got ' + firstSample.length);

        // Same tree, second run: a sample that moved would make one green run say nothing about what
        // the next run sees.
        const second = runQuick(fixture);
        assert.equal(second.status, 0, '`--quick` must be green twice on the same tree:\n'
            + second.output.slice(0, 3000));
        assert.deepEqual(samplePaths(second), firstSample,
            'the same tree must pick the same batch twice');

        // Same path list, different bytes: the selection is a function of the manifest's names, so it
        // must not move. Every file is rewritten with a same-length body, which makes the hashes
        // disagree with the manifest - so the run is expected to be red, and the sample lines it
        // prints before its checks are what this assertion reads.
        for (const file of fixture.files) {
            const absolute = join(fixture.bundleDir, ...file.path.split('/'));
            const original = readFileSync(absolute);
            const changed = Buffer.from(original);
            changed[0] = changed[0] === 0x78 ? 0x79 : 0x78;
            writeFileSync(absolute, changed);
        }
        const changedBytes = runQuick(fixture);
        assert.equal(changedBytes.status, 1,
            'every file changed, so the run must be red - if it were green the case could not tell a '
            + 'sample from a no-op:\n' + changedBytes.output.slice(0, 3000));
        assert.deepEqual(samplePaths(changedBytes), firstSample,
            'the sample must be the same ' + SAMPLE_SIZE + ' paths after the file contents changed; a '
            + 'selection that depends on content or on modification time is not deterministic');

        console.log('sample determinism: ' + firstSample.length + ' paths, identical over three runs, '
            + 'including one where every byte changed');
    } finally {
        rmSync(dir, { recursive: true, force: true });
    }
});

test('T-08 DoD item 2: one changed byte and one missing file are both red and both named', () => {
    const dir = mkdtempSync(join(tmpdir(), 'qa-t08-quick-red-'));
    try {
        assert.ok(dir.length > 0, 'mkdtempSync returned nothing usable');
        const fixture = makeSyntheticCheckout(join(dir, 'checkout'));

        const green = runQuick(fixture);
        assert.equal(green.status, 0,
            'the fixture must be green first, or the red below is a property of the checker:\n'
            + green.output.slice(0, 3000));
        const sample = samplePaths(green);
        assert.equal(sample.length, SAMPLE_SIZE, 'the sample is ' + SAMPLE_SIZE + ' files, got ' + sample.length);

        // One byte, same length: the packed byte total still matches, so only a hash can notice.
        const victim = sample[0];
        const victimFile = join(fixture.bundleDir, ...victim.split('/'));
        const originalBytes = readFileSync(victimFile);
        flipOneByte(victimFile);
        const red = runQuick(fixture);
        assert.equal(red.status, 1,
            'one changed byte in the sampled file ' + victim + ' must exit 1:\n'
            + red.output.slice(0, 3000));
        assert.match(red.output, /sample changed: /,
            'the red run must say that a sampled file changed:\n' + red.output.slice(0, 3000));
        assert.ok(red.output.includes(victim),
            'the red run must name the file it found changed (' + victim + '):\n'
            + red.output.slice(0, 3000));
        assert.doesNotMatch(red.output, /verify-dist-manifest --quick: OK/,
            'the red run must not print the OK line as well:\n' + red.output.slice(0, 3000));
        console.log('one byte changed in ' + victim + ' -> exit ' + red.status + ', "'
            + red.output.split(/\r?\n/).find((line) => line.includes('sample changed: ')).trim() + '"');

        // A missing file is the other half: "the batch I hashed is the one the manifest describes"
        // must not be satisfied by hashing the files that happen to be there.
        writeFileSync(victimFile, originalBytes); // put the byte back, byte for byte
        const restored = runQuick(fixture);
        assert.equal(restored.status, 0, 'the fixture must go green again once the byte is put back:\n'
            + restored.output.slice(0, 3000));

        const removed = sample[1];
        rmSync(join(fixture.bundleDir, ...removed.split('/')));
        const missing = runQuick(fixture);
        assert.equal(missing.status, 1,
            'a sampled file that is gone (' + removed + ') must exit 1:\n' + missing.output.slice(0, 3000));
        assert.ok(missing.output.includes('sample missing: ' + removed),
            'the red run must name the missing sampled file with a "sample missing:" line, got:\n'
            + missing.output.slice(0, 3000));
        console.log('sampled file removed -> exit ' + missing.status + ', "'
            + missing.output.split(/\r?\n/).find((line) => line.includes('sample missing: ')).trim() + '"');
    } finally {
        rmSync(dir, { recursive: true, force: true });
    }
});
