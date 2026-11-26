// Case C-27 for T-06, DoD item 1 (`archiveUrl` names the pinned repository and tag), DoD item 2
// (the unpack target is the two-layer `Trilium-0.107.0/Trilium-0.107.0/`), and DoD item 4 **as
// tightened by CRD 0015** (2026-11-24, accepted): a directory that is already there *and whose
// five pinned files still match their hashes* means no network - the fake downloader is called
// zero times - while a tree that is there but disagrees with the hashes is red, names the file
// whose bytes moved, keeps that tree instead of deleting somebody's copy, and still does not go
// to the network. The old wording ("the directory exists, so don't fetch") let a tampered tree
// through without hashing a byte, and the manual route ADR 0005 prints leads a person straight
// into that second run (security review of T-06, finding 1).
//
// What it proves, in one line: the source is asked for by the pinned repository and tag read from
// `compatibility/build/upstream.json` at run time, a real tarball unpacked by the module's own
// extractor lands exactly two layers deep where `build-standalone.mjs:48` reads it with all five
// pinned hashes verified, and the "it is already there" answer is only given to bytes that are
// still the pinned ones.
//
// How this differs from the engineer's `qa/T-06/fetch-upstream.test.mjs`: that file injects both
// the downloader and the extractor for its placement test, and checks the URL by swapping the tag.
// Here the *real* extractor and the *real* hash expectations run - the archive is a genuine
// `tar -czf` of the five real upstream files, `pinnedInputs` is not injected at all, so
// `dist-manifest.sha256` is the only thing the verification can agree with - and the URL is shown
// to be built from both fields by substituting a marker for each of them.
//
// No network, and nothing of the repository is written: every tree this case makes lives under a
// `mkdtemp` folder and is removed afterwards.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, '..', '..');
const modulePath = join(repoRoot, 'compatibility', 'build', 'fetch-upstream.mjs');
const upstreamJsonPath = join(repoRoot, 'compatibility', 'build', 'upstream.json');

// The current values, read from the file the build reads. Nothing about the repository or the tag
// is written into this case: a tag bump must not need an edit here.
const upstream = JSON.parse(readFileSync(upstreamJsonPath, 'utf8')).upstream;
const [OUTER, INNER] = upstream.directory.split('/');

if (OUTER === undefined || INNER === undefined) {
    // Fail loudly instead of letting a one-layer `directory` produce meaningless paths below.
    throw new Error('upstream.directory is not two layers: ' + upstream.directory);
}

// The local tree the real bytes come from; this case only ever reads it.
const localUpstreamTree = join(repoRoot, ...upstream.directory.split('/'));

async function loadModule() {
    assert.ok(existsSync(modulePath), 'compatibility/build/fetch-upstream.mjs must exist');
    return import(pathToFileURL(modulePath).href);
}

async function withTemporaryRoot(run) {
    const root = mkdtempSync(join(tmpdir(), 'qa-c27-'));
    try {
        return await run(root);
    } finally {
        rmSync(root, { recursive: true, force: true });
    }
}

/**
 * A genuine source archive, of the shape codeload serves: one top directory named after the tag,
 * with the five pinned files underneath. Built with `tar` from the real bytes on this machine, so
 * the only verification that can say yes is the one reading `dist-manifest.sha256`.
 */
function buildRealArchive(archivePath, payloadParent) {
    const payload = join(payloadParent, 'payload');
    for (const relativePath of upstream.inputs) {
        const source = join(localUpstreamTree, ...relativePath.split('/'));
        assert.ok(existsSync(source), 'the upstream tree on this machine holds ' + relativePath + ', needed to build the archive');
        const copy = join(payload, OUTER, ...relativePath.split('/'));
        mkdirSync(dirname(copy), { recursive: true });
        writeFileSync(copy, readFileSync(source));
    }
    const tar = spawnSync('tar', ['-czf', archivePath, '-C', payload, OUTER], { encoding: 'utf8' });
    assert.equal(tar.status, 0, 'building the test archive must work: ' + (tar.stderr ?? ''));
    rmSync(payload, { recursive: true, force: true });
}

// ---------------------------------------------------------------------------
// DoD item 1: the URL is the pinned repository at the pinned tag
// ---------------------------------------------------------------------------

test('C-27 archiveUrl names the pinned repository and tag, both read from upstream.json at run time', async () => {
    const { archiveUrl } = await loadModule();
    assert.equal(typeof archiveUrl, 'function', 'archiveUrl is exported (tasks.md T-06 Outputs)');

    // The current pin, whatever it currently is.
    assert.equal(typeof upstream.repository, 'string');
    assert.equal(typeof upstream.tag, 'string');
    const url = archiveUrl(upstream);
    assert.equal(typeof url, 'string');
    assert.ok(url.includes(upstream.repository),
        'the URL must name the pinned repository ' + upstream.repository + ', got ' + url);
    assert.ok(url.includes(upstream.tag),
        'the URL must name the pinned tag ' + upstream.tag + ', got ' + url);
    assert.match(url, /^https:\/\//, 'the archive is fetched over https, got ' + url);
    assert.doesNotMatch(url, /undefined|null/, 'every field of the URL is filled in, got ' + url);

    // Both fields are inputs, not decoration: substitute a marker for each and look for it.
    // A URL with a hard-coded repository would keep the real one and lose the marker.
    const repoMarker = 'MARKER-REPOSITORY-0123456789';
    const tagMarker = 'MARKER-TAG-v0.0.0-9876543210';
    const swapped = archiveUrl({ ...upstream, repository: repoMarker, tag: tagMarker });
    assert.ok(swapped.includes(repoMarker),
        'the repository field reaches the URL; got ' + swapped + ' for repository ' + repoMarker);
    assert.ok(swapped.includes(tagMarker),
        'the tag field reaches the URL; got ' + swapped + ' for tag ' + tagMarker);
    assert.ok(!swapped.includes(upstream.tag),
        'the URL is computed, not written down: the real tag must not survive the swap, got ' + swapped);
});

// ---------------------------------------------------------------------------
// DoD item 2: two layers, through the real extractor and the real pinned hashes
// ---------------------------------------------------------------------------

test('C-27 a fetched archive lands in the two-layer directory, verified against dist-manifest.sha256', async () => {
    const { archiveUrl, fetchUpstream } = await loadModule();

    await withTemporaryRoot(async (root) => {
        const archivePath = join(root, 'downloaded.tar.gz');
        buildRealArchive(archivePath, root);

        const printed = [];
        const downloadCalls = [];
        const result = await fetchUpstream({
            rootDir: root,
            // Only the network is faked. `extract` is the module's own `tar -xzf`, and
            // `pinnedInputs` is left out on purpose so the expectations come from
            // `compatibility/dist-manifest.sha256` and nowhere else.
            download: async (url, archiveFile) => {
                downloadCalls.push(url);
                writeFileSync(archiveFile, readFileSync(archivePath));
            },
            log: (line) => printed.push(line),
            warn: (line) => printed.push(line)
        });

        const destination = join(root, OUTER, INNER);
        assert.equal(result.destination, destination,
            'the fetch reports ' + upstream.directory + ', which is what build-standalone.mjs:48 reads');
        assert.equal(result.downloaded, true, 'a missing tree is downloaded');
        assert.equal(result.checked, 5, 'all five pinned files are verified against the manifest hashes');
        assert.equal(downloadCalls.length, 1, 'the downloader ran once');
        assert.equal(downloadCalls[0], archiveUrl(upstream), 'the archive asked for is archiveUrl(upstream)');
        assert.equal(result.url, archiveUrl(upstream), 'the result reports the URL it used');
        assert.ok(printed.some((line) => /verified 5 pinned upstream file/.test(line)),
            'the run says it verified five files: ' + printed.join('\n'));

        // On disk: exactly two layers - the outer one made by this step, the inner one the
        // archive's own top directory - and the five pinned files under the inner one.
        assert.ok(existsSync(destination), 'the inner layer exists: ' + destination);
        assert.deepEqual(readdirSync(join(root, OUTER)), [INNER],
            'the outer directory holds the inner one and nothing else (two layers, not three)');
        for (const relativePath of upstream.inputs) {
            assert.ok(existsSync(join(destination, ...relativePath.split('/'))),
                relativePath + ' must be readable under ' + destination);
        }
    });
});

// ---------------------------------------------------------------------------
// DoD item 4 (CRD 0015): a tree that is already there, and still the pinned bytes, costs no
// download - and a tree that is there but is not the pinned bytes is red
// ---------------------------------------------------------------------------

/**
 * Puts the five pinned files, byte for byte, where the 快 path looks: the two-layer destination.
 * The copy comes from the real upstream tree on this machine, because the tightened DoD item 4 is
 * about "these bytes match the pin", and a hand-written stand-in file would answer that question
 * with a `false` no matter what the code did.
 */
function placeRealUpstreamTree(destination) {
    for (const relativePath of upstream.inputs) {
        const source = join(localUpstreamTree, ...relativePath.split('/'));
        assert.ok(existsSync(source), 'the upstream tree on this machine holds ' + relativePath + ', needed to place the real tree');
        const copy = join(destination, ...relativePath.split('/'));
        mkdirSync(dirname(copy), { recursive: true });
        copyFileSync(source, copy);
    }
}

test('C-27 an existing tree that still matches the pinned hashes is not downloaded again (fake downloader count 0)', async () => {
    const { fetchUpstream } = await loadModule();

    await withTemporaryRoot(async (root) => {
        // The real five files, already fetched and already correct: the only situation in which
        // DoD item 4 promises "no network" after CRD 0015.
        const destination = join(root, OUTER, INNER);
        placeRealUpstreamTree(destination);

        const downloadCalls = [];
        const extractCalls = [];
        const printed = [];
        const result = await fetchUpstream({
            rootDir: root,
            download: async (url) => { downloadCalls.push(url); throw new Error('the network must not be used'); },
            extract: () => { extractCalls.push(1); throw new Error('nothing was downloaded, so nothing is unpacked'); },
            log: (line) => printed.push(line),
            warn: (line) => printed.push(line)
        });

        assert.equal(downloadCalls.length, 0, 'a tree that is already there and matches the pin costs zero downloads');
        assert.equal(extractCalls.length, 0, 'and zero unpacks');
        assert.equal(result.downloaded, false, 'the fetch reports that it did nothing');
        assert.equal(result.destination, destination, 'the judgement is on the inner layer the build reads');
        assert.equal(result.checked, 5,
            'the fast path still hashed all five pinned files before saying yes (CRD 0015), got checked=' + result.checked);
        assert.equal(result.archiveBytes, 0, 'nothing was downloaded, so no archive bytes are reported');
        assert.ok(printed.some((line) => /already there and matches the pinned hashes/.test(line)),
            'the run says out loud why it stayed off the network: ' + printed.join('\n'));

        // Left alone, byte for byte.
        for (const relativePath of upstream.inputs) {
            const inTree = join(destination, ...relativePath.split('/'));
            assert.deepEqual(readFileSync(inTree),
                readFileSync(join(localUpstreamTree, ...relativePath.split('/'))),
                relativePath + ' must be untouched by a run that did nothing');
        }
        assert.deepEqual(readdirSync(root), [OUTER],
            'a run that did nothing leaves the fetch root as it found it');
    });
});

test('C-27 a tree that is there but not the pinned bytes is red, names the file, and keeps the tree', async () => {
    const { fetchUpstream } = await loadModule();

    await withTemporaryRoot(async (root) => {
        const destination = join(root, OUTER, INNER);
        placeRealUpstreamTree(destination);

        // One flipped bit in one of the five. Same length, so only the hash can tell - this is the
        // tree the old fast path would have handed to the build without hashing a byte.
        const tampered = 'apps/standalone/src/main.ts';
        assert.ok(upstream.inputs.includes(tampered), 'the tampered file is one of the five pinned inputs');
        const tamperedPath = join(destination, ...tampered.split('/'));
        const original = readFileSync(tamperedPath);
        const mutated = Buffer.from(original);
        const at = Math.floor(mutated.length / 2);
        mutated[at] = mutated[at] ^ 0x01;
        writeFileSync(tamperedPath, mutated);

        const downloadCalls = [];
        const extractCalls = [];
        const error = await fetchUpstream({
            rootDir: root,
            download: async (url) => { downloadCalls.push(url); throw new Error('the network must not be used'); },
            extract: () => { extractCalls.push(1); throw new Error('nothing was downloaded, so nothing is unpacked'); },
            log: () => {},
            warn: () => {}
        }).then(() => null, (thrown) => thrown);

        // Red, not a silent yes.
        assert.ok(error instanceof Error, 'a tree that disagrees with the pin must reject instead of reporting success');

        // Pointing at the file that moved (CRD 0015: "红并点名改过的文件"), and at the tree.
        const reported = String(error.message);
        assert.ok(reported.includes(tampered),
            'the failure names the file whose bytes changed (' + tampered + '): ' + reported);
        const normalised = reported.replace(/\\/g, '/');
        assert.ok(normalised.includes(destination.replace(/\\/g, '/')),
            'the failure names the tree it refused (' + destination + '): ' + reported);
        for (const relativePath of upstream.inputs) {
            if (relativePath === tampered) {
                continue;
            }
            assert.ok(!reported.includes(relativePath), relativePath + ' must not be blamed: ' + reported);
        }

        // Still no network, and no unpacking on the way to the refusal.
        assert.equal(downloadCalls.length, 0, 'a tree that is there is never re-fetched, even when it is refused');
        assert.equal(extractCalls.length, 0, 'nothing is unpacked to "fix" a tree that is already on disk');

        // The tree is kept, not deleted: it is the person's copy, and the message tells them to
        // remove it themselves after they look at it. Deleting it would destroy evidence of what
        // the upstream tree on this machine actually is.
        assert.ok(existsSync(destination), 'the refused tree must still be at ' + destination);
        assert.deepEqual(readFileSync(tamperedPath), mutated,
            'the refused tree is not silently repaired either: the bytes are the ones that were there');
        for (const relativePath of upstream.inputs) {
            assert.ok(existsSync(join(destination, ...relativePath.split('/'))),
                relativePath + ' is still in the refused tree');
        }
        assert.deepEqual(readdirSync(root), [OUTER],
            'a refusal leaves no staging area and no archive behind');
    });
});

test('C-27 a half-made tree (outer layer only) is not mistaken for the source', async () => {
    const { fetchUpstream } = await loadModule();

    await withTemporaryRoot(async (root) => {
        // The outer `Trilium-0.107.0/` without the inner one: an interrupted unpack, or a person
        // who mkdir'd the wrong depth. DoD item 2 says the source is the two-layer path, so this
        // is not "the directory already exists" (DoD item 4) and it must go to the network.
        mkdirSync(join(root, OUTER), { recursive: true });

        const downloadCalls = [];
        const error = await fetchUpstream({
            rootDir: root,
            download: async (url) => { downloadCalls.push(url); throw new Error('QA-C27-SENTINEL'); },
            extract: () => { throw new Error('nothing was downloaded, so nothing is unpacked'); },
            log: () => {},
            warn: () => {}
        }).then(() => null, (thrown) => thrown);

        assert.equal(downloadCalls.length, 1,
            'an outer directory on its own is no source: the downloader must run (count was ' + downloadCalls.length + ')');
        assert.ok(error instanceof Error, 'the failed download rejects instead of reporting success');
        assert.match(error.message, /QA-C27-SENTINEL/, 'the failure reported is the injected one: ' + error?.message);
        assert.equal(existsSync(join(root, OUTER, INNER)), false,
            'nothing is published at ' + upstream.directory + ' after a failed download');
    });
});
