// Case C-28 for T-06, DoD item 3: `verifyInputs` on the five real upstream files returns
// `{ ok: true, checked: 5 }`, and a single changed byte turns it into `{ ok: false }` that names
// the file whose bytes moved.
//
// What it proves, in one line: the five files that are really on this machine match the hashes
// pinned in `compatibility/dist-manifest.sha256`, and a one-byte edit to any one of them is
// caught and attributed to that one file rather than to the tree as a whole.
//
// How this differs from the engineer's `qa/T-06/fetch-upstream.test.mjs`: that case copies the
// five files and appends a space to one of them (which also changes the file's size), then removes
// a second file to check the missing-file wording. Here the green half runs against the real
// upstream tree in place - no copy, nothing written - and the red half flips exactly one byte of
// the same-length file, which is the case a size comparison would wave through. `checked` is
// asserted on the failing run too, because a hash check that stops counting after the first
// mismatch would hide four more disagreements.
//
// Only reads the repository: the tampered copy lives under a `mkdtemp` folder and is removed.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, '..', '..');
const modulePath = join(repoRoot, 'compatibility', 'build', 'fetch-upstream.mjs');
const upstreamJsonPath = join(repoRoot, 'compatibility', 'build', 'upstream.json');
const manifestPath = join(repoRoot, 'compatibility', 'dist-manifest.sha256');

const upstream = JSON.parse(readFileSync(upstreamJsonPath, 'utf8')).upstream;

/** The local upstream tree, read-only: this is where the five real files are. */
const localUpstreamTree = join(repoRoot, ...upstream.directory.split('/'));

/**
 * The `upstream-input <path> <sha256>` lines, parsed here and not through the module under test.
 * A case that reads its expectations back through the code it is checking agrees with any typo
 * that code contains, which would make this whole file pass on a broken pin.
 */
function pinnedHashes() {
    const pinned = new Map();
    for (const line of readFileSync(manifestPath, 'utf8').split(/\r?\n/)) {
        const match = /^upstream-input (\S+) ([0-9a-f]{64})$/.exec(line);
        if (match !== null) {
            pinned.set(match[1], match[2]);
        }
    }
    return pinned;
}

async function loadModule() {
    assert.ok(existsSync(modulePath), 'compatibility/build/fetch-upstream.mjs must exist');
    return import(pathToFileURL(modulePath).href);
}

async function withTemporaryRoot(run) {
    const root = mkdtempSync(join(tmpdir(), 'qa-c28-'));
    try {
        return await run(root);
    } finally {
        rmSync(root, { recursive: true, force: true });
    }
}

// ---------------------------------------------------------------------------
// the green half: the five real files, in place
// ---------------------------------------------------------------------------

test('C-28 the five real upstream files pass: { ok: true, checked: 5 }', async () => {
    const { verifyInputs } = await loadModule();
    assert.equal(typeof verifyInputs, 'function', 'verifyInputs is exported (tasks.md T-06 Outputs)');

    const pinned = pinnedHashes();
    assert.equal(upstream.inputs.length, 5, 'upstream.json pins five build inputs, got ' + upstream.inputs.length);

    const inputs = upstream.inputs.map((relativePath) => {
        assert.ok(pinned.has(relativePath),
            'compatibility/dist-manifest.sha256 pins a hash for ' + relativePath + ' (the only record of the source bytes)');
        assert.ok(existsSync(join(localUpstreamTree, ...relativePath.split('/'))),
            'the upstream tree on this machine holds ' + relativePath);
        return { path: relativePath, sha256: pinned.get(relativePath) };
    });

    // The real tree, hashed where it lies. Nothing is copied and nothing is written.
    const result = verifyInputs(localUpstreamTree, inputs);
    assert.equal(result.ok, true, 'the real files match the pinned hashes; problems: ' + JSON.stringify(result.problems));
    assert.equal(result.checked, 5, 'all five files were hashed');
    assert.deepEqual(result.problems, [], 'a green run reports no problem rows');
});

// ---------------------------------------------------------------------------
// the red half: one byte, same length
// ---------------------------------------------------------------------------

test('C-28 one flipped byte turns the result red and names that file', async () => {
    const { verifyInputs } = await loadModule();

    const pinned = pinnedHashes();
    const inputs = upstream.inputs.map((relativePath) => ({ path: relativePath, sha256: pinned.get(relativePath) }));

    await withTemporaryRoot(async (root) => {
        // The five files, byte for byte, out of the tree on this machine.
        for (const relativePath of upstream.inputs) {
            const copy = join(root, ...relativePath.split('/'));
            mkdirSync(dirname(copy), { recursive: true });
            copyFileSync(join(localUpstreamTree, ...relativePath.split('/')), copy);
        }

        // Choose a file and flip one bit in the middle of it. The file keeps its length, so a
        // check that compared sizes would call this a match.
        const tampered = 'apps/standalone/src/main.ts';
        assert.ok(upstream.inputs.includes(tampered), 'the tampered file is one of the five pinned inputs');
        const tamperedPath = join(root, ...tampered.split('/'));
        const original = readFileSync(tamperedPath);
        assert.ok(original.length > 8, 'the file is long enough to flip a byte in the middle');
        const mutated = Buffer.from(original);
        const at = Math.floor(mutated.length / 2);
        mutated[at] = mutated[at] ^ 0x01;
        writeFileSync(tamperedPath, mutated);
        assert.equal(readFileSync(tamperedPath).length, original.length,
            'the tampered file has the same length as the real one, so only the hash can tell');

        const result = verifyInputs(root, inputs);
        assert.equal(result.ok, false, 'a flipped byte must not pass');
        assert.equal(result.checked, 5, 'every pinned file is still accounted for, not just the first five until the first mismatch');

        // Exactly one problem, and it names the file whose bytes moved.
        assert.equal(result.problems.length, 1, 'exactly one file disagrees; problems: ' + JSON.stringify(result.problems));
        const problem = result.problems[0];
        assert.equal(problem.path, tampered, 'the problem names ' + tampered + ', got ' + JSON.stringify(problem));
        assert.match(problem.expected, /^[0-9a-f]{64}$/, 'the expected hash is a sha256, got ' + JSON.stringify(problem.expected));
        assert.match(problem.actual, /^[0-9a-f]{64}$/, 'the actual hash is a sha256, got ' + JSON.stringify(problem.actual));
        assert.notEqual(problem.actual, problem.expected, 'the actual hash differs from the pinned one');
        assert.equal(problem.expected, pinned.get(tampered), 'the expected hash is the pinned one');

        // The other four are not blamed. A report that names the whole tree is a report nobody
        // can act on.
        const blamed = JSON.stringify(result.problems);
        for (const relativePath of upstream.inputs) {
            if (relativePath === tampered) {
                continue;
            }
            assert.ok(!blamed.includes(relativePath), relativePath + ' must not be blamed: ' + blamed);
        }

        // Sanity: undoing the flip turns it green again, so the red above was the byte and not
        // a copy that never matched in the first place.
        writeFileSync(tamperedPath, original);
        const restored = verifyInputs(root, inputs);
        assert.equal(restored.ok, true, 'putting the byte back turns it green: ' + JSON.stringify(restored.problems));
        assert.equal(restored.checked, 5, 'still five files checked');
        assert.deepEqual(readdirSync(join(root, 'apps', 'standalone', 'src')).sort(),
            ['index.html', 'main.ts'], 'the copy holds the two pinned standalone sources and nothing else');
    });
});
