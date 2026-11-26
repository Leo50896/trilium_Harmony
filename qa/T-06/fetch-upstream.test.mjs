// Case T-06 - taking the upstream source: where it comes from, where it lands, and how we
// know the bytes are the pinned ones.
//
// Why this case exists. A fresh clone has no `Trilium-0.107.0/` at all (`.gitignore:3` keeps
// it out of git, `build-standalone.mjs:48` reads it), so "build from a clean checkout" only
// becomes true if some step can fetch the pinned tag. That step is `fetch-upstream.mjs`
// (PRD A-1, ADR 0005 "取源怎么落在 A 里"). Two things about it are worth a test of their own:
//
//  - **where the source lands**: `build-standalone.mjs:48` reads
//    `<repo>/Trilium-0.107.0/Trilium-0.107.0`. Two layers, and the outer one is made by this
//    step while the inner one is the archive's own top directory. So the placement is a fact
//    the build depends on, not a detail.
//  - **why we trust it**: the archive carries no git commit and upstream publishes no
//    checked-in manifest, so the only thing that says "this is v0.107.0's source" is the
//    `upstream-input` lines of `compatibility/dist-manifest.sha256` (ADR 0005). Those hashes
//    are read here with this file's own parser, not through the module under test: a case
//    that reads its expectations back from the code it is checking agrees with any typo the
//    code contains.
//
// Both "no network when the tree is already there" and "no network at all" are here rather
// than in an evidence file, because both are the kind of check that stops running the moment
// somebody has to remember it. Neither of them touches the network for real: the downloader
// is injected, and the one child process that does run is pointed at a closed port.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { gzipSync } from 'node:zlib';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, '..', '..');
const modulePath = join(repoRoot, 'compatibility', 'build', 'fetch-upstream.mjs');
const upstreamJsonPath = join(repoRoot, 'compatibility', 'build', 'upstream.json');
const manifestPath = join(repoRoot, 'compatibility', 'dist-manifest.sha256');

const upstream = JSON.parse(readFileSync(upstreamJsonPath, 'utf8')).upstream;

/** The outer directory the fetch step makes: `Trilium-` plus the pinned version. */
const OUTER_DIRECTORY = 'Trilium-' + upstream.version;

/**
 * The `upstream-input <path> <sha256>` lines of the dist manifest, parsed here so this case
 * does not agree with a broken parser by reading its own expectations back through it.
 */
function pinnedHashesFromManifest() {
    const pinned = new Map();
    for (const line of readFileSync(manifestPath, 'utf8').split(/\r?\n/)) {
        const match = /^upstream-input (\S+) ([0-9a-f]{64})$/.exec(line);
        if (match !== null) {
            pinned.set(match[1], match[2]);
        }
    }
    return pinned;
}

function sha256Of(buffer) {
    return createHash('sha256').update(buffer).digest('hex');
}

/** A temporary root, removed when the case is done with it. */
async function withTemporaryRoot(run) {
    const root = mkdtempSync(join(tmpdir(), 'tn-fetch-upstream-'));
    try {
        return await run(root);
    } finally {
        rmSync(root, { recursive: true, force: true });
    }
}

async function loadModule() {
    assert.ok(existsSync(modulePath),
        'compatibility/build/fetch-upstream.mjs does not exist: nothing can take the upstream source yet');
    return import(pathToFileURL(modulePath).href);
}

/**
 * What the archive's own top directory holds, for the two cases that never unpack a real
 * archive: the five pinned files, at the paths `upstream.inputs` names. This is the shape
 * `tar -xzf` produces, written out by hand so the placement logic can be checked without
 * downloading 100 MB.
 */
function writeFakeUpstreamTree(topDirectory) {
    for (const relativePath of upstream.inputs) {
        const file = join(topDirectory, ...relativePath.split('/'));
        mkdirSync(dirname(file), { recursive: true });
        writeFileSync(file, 'fake upstream bytes for ' + relativePath + '\n');
    }
}

function fakePinnedInputs() {
    return upstream.inputs.map((relativePath) => ({
        path: relativePath,
        sha256: sha256Of('fake upstream bytes for ' + relativePath + '\n')
    }));
}

/**
 * One 512-byte ustar header. Hand-built rather than made with `tar`, because the three archives
 * the member check has to refuse carry names and entry types that the `tar` on this machine will
 * not happily produce (a `..` member, an absolute member, a symlink) - and a test that cannot
 * make the attack cannot prove the gate.
 */
function tarHeader(name, size, typeflag, linkname = '') {
    const header = Buffer.alloc(512);
    const field = (text, offset, length) => header.write(text, offset, length, 'utf8');
    field(name, 0, Math.min(Buffer.byteLength(name, 'utf8'), 100));
    field('0000644\0', 100, 8);
    field('0000000\0', 108, 8);
    field('0000000\0', 116, 8);
    field(size.toString(8).padStart(11, '0') + '\0', 124, 12);
    field('00000000000\0', 136, 12);
    field('        ', 148, 8);
    field(typeflag, 156, 1);
    if (linkname !== '') {
        field(linkname, 157, Math.min(Buffer.byteLength(linkname, 'utf8'), 100));
    }
    field('ustar\0', 257, 6);
    field('00', 263, 2);
    let checksum = 0;
    for (const byte of header) {
        checksum += byte;
    }
    field(checksum.toString(8).padStart(6, '0') + '\0 ', 148, 8);
    return header;
}

/** A gzipped tar holding exactly these members: `{ name, type, data, linkname }`. */
function makeArchive(members) {
    const blocks = [];
    for (const member of members) {
        const data = Buffer.from(member.data ?? '', 'utf8');
        if (member.type === 'symlink') {
            blocks.push(tarHeader(member.name, 0, '2', member.linkname));
            continue;
        }
        blocks.push(tarHeader(member.name, data.length, '0'));
        blocks.push(data, Buffer.alloc((512 - (data.length % 512)) % 512));
    }
    blocks.push(Buffer.alloc(1024));
    return gzipSync(Buffer.concat(blocks));
}

// ---------------------------------------------------------------------------
// where it comes from
// ---------------------------------------------------------------------------

test('archiveUrl names the pinned repository and tag', async () => {
    const { archiveUrl } = await loadModule();
    assert.equal(typeof archiveUrl, 'function', 'archiveUrl is exported (tasks.md T-06 Outputs)');

    const url = archiveUrl(upstream);
    assert.ok(url.includes(upstream.repository), 'the URL names ' + upstream.repository + ', got ' + url);
    assert.ok(url.includes(upstream.tag), 'the URL names ' + upstream.tag + ', got ' + url);
    assert.match(url, /^https:\/\/\S+\/tar\.gz\S*$/, 'the URL is an https tarball, got ' + url);

    // The URL is computed, not written down: another tag has to produce another URL.
    const otherTag = archiveUrl({ ...upstream, tag: 'v0.0.0-not-real' });
    assert.notEqual(otherTag, url, 'a different tag must produce a different URL');
    assert.ok(otherTag.includes('v0.0.0-not-real'), 'the tag goes into the URL, got ' + otherTag);
});

// ---------------------------------------------------------------------------
// where it lands
// ---------------------------------------------------------------------------

test('a fetch puts the archive in the two-layer directory the build reads', async () => {
    const { archiveUrl, fetchUpstream } = await loadModule();

    const segments = upstream.directory.split('/');
    assert.equal(segments.length, 2,
        'upstream.directory is two layers (build-standalone.mjs:48 reads <repo>/' + upstream.directory + ')');
    assert.deepEqual(segments, [OUTER_DIRECTORY, OUTER_DIRECTORY],
        'both layers are the archive directory name; upstream.directory is ' + upstream.directory);

    await withTemporaryRoot(async (root) => {
        const downloadCalls = [];
        const extractCalls = [];
        // A real, tiny tarball with the archive's own shape: the member gate reads the archive
        // for real before it is unpacked, so a stand-in download has to hand it one.
        const standIn = makeArchive(upstream.inputs.map((relativePath) => ({
            name: OUTER_DIRECTORY + '/' + relativePath,
            type: 'file',
            data: 'fake upstream bytes for ' + relativePath + '\n'
        })));
        const result = await fetchUpstream({
            rootDir: root,
            // A stand-in for `fetch` + `tar`: the archive's top directory is `OUTER_DIRECTORY`,
            // exactly as the real tarball's is, and nothing here knows where it has to end up.
            download: async (url, archiveFile) => {
                downloadCalls.push({ url, archiveFile });
                writeFileSync(archiveFile, standIn);
            },
            extract: (archiveFile, targetDirectory) => {
                extractCalls.push({ archiveFile, targetDirectory });
                writeFakeUpstreamTree(join(targetDirectory, OUTER_DIRECTORY));
            },
            pinnedInputs: fakePinnedInputs()
        });

        const destination = join(root, OUTER_DIRECTORY, OUTER_DIRECTORY);
        assert.equal(result.destination, destination, 'the fetch reports the directory the build reads');
        assert.equal(result.downloaded, true, 'a missing tree is downloaded');
        assert.equal(result.checked, 5, 'all five pinned files were verified');

        // The thing the build will look for, on disk, in two layers.
        for (const relativePath of upstream.inputs) {
            assert.ok(existsSync(join(destination, ...relativePath.split('/'))),
                relativePath + ' must be readable under ' + destination);
        }

        assert.equal(downloadCalls.length, 1, 'the downloader ran once');
        assert.equal(downloadCalls[0].url, archiveUrl(upstream), 'the downloader was given archiveUrl(upstream)');
        assert.equal(extractCalls.length, 1, 'the archive was unpacked once');
        assert.ok(isAbsolute(extractCalls[0].targetDirectory), 'the unpack target is an absolute path');

        // Nothing half-done is left behind: the staging area and the archive are gone, and the
        // only thing in the fetch root is the tree itself.
        assert.deepEqual(readdirSync(root), [OUTER_DIRECTORY],
            'the fetch root holds the upstream tree and no leftover staging or archive');
    });
});

// ---------------------------------------------------------------------------
// the five pinned hashes
// ---------------------------------------------------------------------------

test('verifyInputs passes on the five real upstream files', async () => {
    const { verifyInputs } = await loadModule();
    assert.equal(typeof verifyInputs, 'function', 'verifyInputs is exported (tasks.md T-06 Outputs)');

    const pinned = pinnedHashesFromManifest();
    const inputs = upstream.inputs.map((relativePath) => {
        assert.ok(pinned.has(relativePath), 'dist-manifest.sha256 pins ' + relativePath);
        return { path: relativePath, sha256: pinned.get(relativePath) };
    });
    assert.equal(inputs.length, 5, 'upstream.json pins five build inputs');

    await withTemporaryRoot(async (root) => {
        // The five files, byte for byte, out of the tree that is on this machine.
        for (const relativePath of upstream.inputs) {
            const source = join(repoRoot, ...upstream.directory.split('/'), ...relativePath.split('/'));
            assert.ok(existsSync(source), 'the upstream tree on this machine holds ' + relativePath);
            const copy = join(root, ...relativePath.split('/'));
            mkdirSync(dirname(copy), { recursive: true });
            writeFileSync(copy, readFileSync(source));
        }

        const result = verifyInputs(root, inputs);
        assert.equal(result.ok, true, 'the real files match the pinned hashes: ' + JSON.stringify(result.problems));
        assert.equal(result.checked, 5, 'all five files were hashed');
    });
});

test('verifyInputs names the file whose bytes changed, and the one that vanished', async () => {
    const { verifyInputs } = await loadModule();

    const pinned = pinnedHashesFromManifest();
    const inputs = upstream.inputs.map((relativePath) => ({ path: relativePath, sha256: pinned.get(relativePath) }));

    await withTemporaryRoot(async (root) => {
        for (const relativePath of upstream.inputs) {
            const source = join(repoRoot, ...upstream.directory.split('/'), ...relativePath.split('/'));
            const copy = join(root, ...relativePath.split('/'));
            mkdirSync(dirname(copy), { recursive: true });
            writeFileSync(copy, readFileSync(source));
        }

        // One byte more in one file. The whole point of the five hashes is that this is caught
        // at the door instead of at the first screen that renders wrong.
        const tampered = 'apps/standalone/src/index.html';
        writeFileSync(join(root, ...tampered.split('/')), readFileSync(join(root, ...tampered.split('/'))) + ' ');

        const changed = verifyInputs(root, inputs);
        assert.equal(changed.ok, false, 'a changed byte must not pass');
        assert.equal(changed.checked, 5, 'every pinned file is still accounted for');
        assert.match(JSON.stringify(changed.problems), new RegExp(tampered.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')),
            'the failure names ' + tampered + ', got ' + JSON.stringify(changed.problems));
        assert.doesNotMatch(JSON.stringify(changed.problems), new RegExp(upstream.inputs[0].replace(/[.*+?^${}()|[\]\\]/g, '\\$&')),
            'the untouched file is not blamed');

        // A pinned file that is not there at all is a failure too, and it is named the same way.
        const vanished = '.nvmrc';
        rmSync(join(root, ...vanished.split('/')));
        const missing = verifyInputs(root, inputs);
        assert.equal(missing.ok, false, 'a missing pinned file must not pass');
        assert.match(JSON.stringify(missing.problems), new RegExp(vanished.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')),
            'the failure names ' + vanished + ', got ' + JSON.stringify(missing.problems));
    });
});

// ---------------------------------------------------------------------------
// the tree is already there: no network, but still checked
// ---------------------------------------------------------------------------

test('a tree that is already there is verified before it is trusted', async () => {
    // Security review of T-06, finding 1. The manual steps tell a person to unpack the archive
    // themselves and run the command again - and that second run used to answer "already there,
    // not going to the network" without ever hashing a byte. The five hashes are the only reason
    // to trust the tree, so "it exists" is not the same as "it is the pinned source".
    const { fetchUpstream } = await loadModule();

    const pinned = pinnedHashesFromManifest();
    const inputs = upstream.inputs.map((relativePath) => ({ path: relativePath, sha256: pinned.get(relativePath) }));

    await withTemporaryRoot(async (root) => {
        const alreadyThere = join(root, ...upstream.directory.split('/'));
        for (const relativePath of upstream.inputs) {
            const source = join(repoRoot, ...upstream.directory.split('/'), ...relativePath.split('/'));
            const copy = join(alreadyThere, ...relativePath.split('/'));
            mkdirSync(dirname(copy), { recursive: true });
            writeFileSync(copy, readFileSync(source));
        }

        const downloadCalls = [];
        const silent = { log: () => {}, warn: () => {} };
        const network = {
            download: async (url) => { downloadCalls.push(url); throw new Error('the network must not be used'); },
            extract: () => { throw new Error('nothing is unpacked when the tree is already there'); },
            pinnedInputs: inputs,
            rootDir: root,
            ...silent
        };

        // The good case: verified, and it says what it checked.
        const trusted = await fetchUpstream(network);
        assert.equal(trusted.downloaded, false, 'a tree that is there is still not downloaded');
        assert.equal(trusted.checked, 5, 'but its five pinned files are hashed');
        assert.equal(downloadCalls.length, 0, 'and still no network');

        // One byte more in one file: the fast path has to refuse and name the file.
        const tampered = 'apps/standalone/src/index.html';
        const tamperedPath = join(alreadyThere, ...tampered.split('/'));
        writeFileSync(tamperedPath, readFileSync(tamperedPath) + ' ');

        const error = await fetchUpstream(network).then(() => null, (thrown) => thrown);
        assert.ok(error instanceof Error, 'a tree that is not the pinned source must fail, not be trusted');
        assert.match(error.message, /index\.html/, 'the failure names the file that changed: ' + error.message);
        assert.equal(downloadCalls.length, 0, 'the network is still not used to find out');
        assert.ok(existsSync(tamperedPath),
            'the tree is left where it is - deleting somebody\'s directory is not this script\'s call');
    });
});

test('an existing upstream tree is never downloaded again', async () => {
    const { fetchUpstream } = await loadModule();

    await withTemporaryRoot(async (root) => {
        const alreadyThere = join(root, ...upstream.directory.split('/'));
        mkdirSync(alreadyThere, { recursive: true });
        writeFileSync(join(alreadyThere, 'package.json'), '{"name":"already here"}\n');

        const downloadCalls = [];
        const result = await fetchUpstream({
            rootDir: root,
            download: async (url) => { downloadCalls.push(url); throw new Error('the network must not be used'); },
            extract: () => { throw new Error('nothing was downloaded, so nothing is unpacked'); },
            pinnedInputs: []
        });

        assert.equal(downloadCalls.length, 0, 'a tree that is already there costs no download');
        assert.equal(result.downloaded, false, 'the fetch reports that it did nothing');
        assert.equal(result.destination, alreadyThere, 'the judgement is on the inner layer the build reads');
        assert.equal(readFileSync(join(alreadyThere, 'package.json'), 'utf8'), '{"name":"already here"}\n',
            'the existing tree is left alone');
    });
});

// ---------------------------------------------------------------------------
// an archive that is already on disk (the route a machine without the network takes)
// ---------------------------------------------------------------------------

test('--archive unpacks and verifies a tarball that is already on disk', async () => {
    // ADR 0005's route for a machine that cannot reach the network: download the source package
    // by hand. Handing the file to this command is what makes that route safe - the nesting and
    // the five hashes are checked here instead of by the person doing the unpacking.
    await withTemporaryRoot(async (root) => {
        // The same shape codeload serves: one top directory, the five pinned files underneath,
        // built from the bytes that are on this machine so the pinned hashes really must match.
        const payload = join(root, 'payload');
        for (const relativePath of upstream.inputs) {
            const source = join(repoRoot, ...upstream.directory.split('/'), ...relativePath.split('/'));
            const copy = join(payload, OUTER_DIRECTORY, ...relativePath.split('/'));
            mkdirSync(dirname(copy), { recursive: true });
            writeFileSync(copy, readFileSync(source));
        }
        const archive = join(root, 'trilium.tar.gz');
        const tar = spawnSync('tar', ['-czf', archive, '-C', payload, OUTER_DIRECTORY], { encoding: 'utf8' });
        assert.equal(tar.status, 0, 'building the test archive must work: ' + (tar.stderr ?? ''));

        const fetchRootDir = join(root, 'fetch');
        const run = spawnSync(process.execPath, [modulePath, '--archive', archive], {
            cwd: repoRoot,
            encoding: 'utf8',
            // `TRILIUM_FETCH_URL` names a host that cannot resolve: the run can only reach
            // "verified 5" if it never went to the network.
            env: { ...process.env, TRILIUM_FETCH_DIR: fetchRootDir, TRILIUM_FETCH_URL: 'http://no-such-host.invalid/x.tar.gz' },
            timeout: 120000
        });

        const output = (run.stdout ?? '') + (run.stderr ?? '');
        assert.equal(run.status, 0, 'an archive on disk must be enough:\n' + output);
        assert.match(output, /verified 5 pinned upstream file/,
            'the five hashes are checked against the archive: ' + output);
        for (const relativePath of upstream.inputs) {
            assert.ok(existsSync(join(fetchRootDir, ...upstream.directory.split('/'), ...relativePath.split('/'))),
                relativePath + ' must land where the build reads it:\n' + output);
        }
        assert.deepEqual(readdirSync(fetchRootDir), [OUTER_DIRECTORY],
            'the fetch root holds the tree and no leftover staging or archive');

        // A path that is not there has to say what --archive is for instead of failing inside
        // the unpacker, and it must not leave a half-made fetch root behind either.
        const missingRootDir = join(root, 'fetch-missing');
        const bad = spawnSync(process.execPath, [modulePath, '--archive', join(root, 'no-such-archive.tar.gz')], {
            cwd: repoRoot,
            encoding: 'utf8',
            env: { ...process.env, TRILIUM_FETCH_DIR: missingRootDir },
            timeout: 60000
        });
        const badOutput = (bad.stdout ?? '') + (bad.stderr ?? '');
        assert.equal(bad.status, 1, 'an archive that is not there exits 1:\n' + badOutput);
        assert.match(badOutput, /--archive wants the file you downloaded by hand/,
            'the message says what --archive wants: ' + badOutput);
        assert.deepEqual(readdirSync(missingRootDir), [], 'nothing is left behind by a failed run');
    });
});

// ---------------------------------------------------------------------------
// what the archive may not contain
// ---------------------------------------------------------------------------

test('an archive whose members would escape the unpack directory is refused', async () => {
    // Security review of T-06, finding 2. `tar -xzf` with a `cwd` leaves `..`, absolute names
    // and link entries to whatever policy the machine's tar happens to have; the archive is
    // downloaded from the network, so this script has to decide, not the local tar.
    await withTemporaryRoot(async (root) => {
        const evil = [
            {
                why: 'a member that climbs out with ..',
                member: 'escape.txt',
                archive: makeArchive([
                    { name: 'Trilium-0.107.0/package.json', type: 'file', data: '{}\n' },
                    { name: 'Trilium-0.107.0/../../escape.txt', type: 'file', data: 'outside\n' }
                ])
            },
            {
                why: 'a member with an absolute path',
                member: 'absolute.txt',
                archive: makeArchive([
                    { name: 'Trilium-0.107.0/package.json', type: 'file', data: '{}\n' },
                    { name: '/absolute.txt', type: 'file', data: 'outside\n' }
                ])
            },
            {
                why: 'a link member pointing anywhere it likes',
                member: 'Trilium-0.107.0/link',
                archive: makeArchive([
                    { name: 'Trilium-0.107.0/package.json', type: 'file', data: '{}\n' },
                    { name: 'Trilium-0.107.0/link', type: 'symlink', linkname: '/etc/passwd' }
                ])
            }
        ];

        for (const [index, item] of evil.entries()) {
            const archive = join(root, 'evil-' + index + '.tar.gz');
            writeFileSync(archive, item.archive);
            const fetchRootDir = join(root, 'fetch-' + index);

            const run = spawnSync(process.execPath, [modulePath, '--archive', archive], {
                cwd: repoRoot,
                encoding: 'utf8',
                env: { ...process.env, TRILIUM_FETCH_DIR: fetchRootDir },
                timeout: 60000
            });
            const output = (run.stdout ?? '') + (run.stderr ?? '');

            assert.equal(run.status, 1, item.why + ' must be refused:\n' + output);
            // The refusal has to be this script's, not the local tar's: a tar build that happens
            // to refuse `..` on its own would make a missing gate look green.
            assert.match(output, /not a plain source tree/,
                item.why + ' must be refused by this script, not by tar luck:\n' + output);
            assert.ok(output.includes(item.member),
                item.why + ' must name the member, got:\n' + output);
            assert.equal(existsSync(join(fetchRootDir, ...upstream.directory.split('/'))), false,
                item.why + ': nothing may be unpacked');
            assert.deepEqual(readdirSync(fetchRootDir), [], item.why + ': nothing is left behind');
            assert.equal(existsSync(join(root, 'escape.txt')), false, item.why + ': nothing escapes');
            assert.equal(existsSync(join(root, '..', 'escape.txt')), false, item.why + ': nothing escapes upwards');
            assert.equal(existsSync(join(archive)), true,
                item.why + ': the caller\'s archive is never deleted');
        }
    });
});

// ---------------------------------------------------------------------------
// no network at all
// ---------------------------------------------------------------------------

test('a downloader that throws fails loudly, prints copyable steps and leaves no half tree', async () => {
    const { archiveUrl, fetchUpstream } = await loadModule();

    await withTemporaryRoot(async (root) => {
        const printed = [];
        const error = await fetchUpstream({
            rootDir: root,
            download: async () => { throw new Error('getaddrinfo ENOTFOUND github.com'); },
            extract: () => { throw new Error('nothing was downloaded, so nothing is unpacked'); },
            pinnedInputs: fakePinnedInputs(),
            log: (line) => printed.push(line),
            warn: (line) => printed.push(line)
        }).then(() => null, (thrown) => thrown);

        assert.ok(error instanceof Error, 'a failed download rejects instead of reporting success');
        const text = printed.join('\n');
        assert.match(text, /ENOTFOUND/, 'the reason is printed: ' + text);
        assert.ok(text.includes(archiveUrl(upstream)) || error.message.includes(archiveUrl(upstream)),
            'the steps name the archive to download by hand: ' + text + ' / ' + error.message);
        assert.ok(text.includes(upstream.directory.split('/')[0]),
            'the steps name the directory to put the source in: ' + text);
        // The printed paths are the ones a person copies into their own shell, so they use the
        // platform's separator; the comparison here does not care which one.
        const printedPaths = text.replace(/\\/g, '/');
        for (const relativePath of upstream.inputs) {
            assert.ok(printedPaths.includes(relativePath), 'the steps name ' + relativePath + ': ' + text);
        }

        // ADR 0005: a failed fetch leaves no half-unpacked directory behind.
        assert.equal(existsSync(join(root, ...upstream.directory.split('/'))), false,
            'no half tree at ' + upstream.directory);
        assert.deepEqual(readdirSync(root), [], 'the fetch root was cleaned up, staging and archive too');
    });
});

test('the command exits 1 when the network is not there', async () => {
    await withTemporaryRoot(async (root) => {
        // A closed port on loopback: this fails exactly the way a disconnected machine fails -
        // a refused connection - without depending on whether GitHub happens to be reachable
        // from the machine that runs the suite, and in milliseconds rather than after a connect
        // timeout. `http://` is allowed here because the host is loopback (finding 3).
        const run = spawnSync(process.execPath, [modulePath], {
            cwd: repoRoot,
            encoding: 'utf8',
            env: { ...process.env, TRILIUM_FETCH_DIR: root, TRILIUM_FETCH_URL: 'http://127.0.0.1:59999/trilium.tar.gz' },
            timeout: 60000
        });

        const output = (run.stdout ?? '') + (run.stderr ?? '');
        assert.equal(run.status, 1, 'a failed fetch must exit 1, got ' + run.status + ':\n' + output);
        assert.match(output, /fetch-upstream:/, 'the failure is labelled: ' + output);
        assert.doesNotMatch(output, /E_BAD_ARGS/, 'a refused connection is not a bad argument:\n' + output);
        assert.ok(output.includes(upstream.inputs[0]), 'the printed steps are copyable: ' + output);
        assert.doesNotMatch(output, /\n\s+at .* \(/, 'no stack trace in the output a user reads:\n' + output);

        assert.equal(existsSync(join(root, ...upstream.directory.split('/'))), false,
            'no half tree at ' + upstream.directory + ' after the failed run');
        assert.deepEqual(readdirSync(root), [], 'the failed run left nothing in ' + root);
    });
});

test('TRILIUM_FETCH_URL takes https, and http only when the host is this machine', async () => {
    // Security review of T-06, finding 3. The override exists for mirrors, so it must not become
    // a way to make a build step download source over a plain-text connection from anywhere.
    await withTemporaryRoot(async (root) => {
        const attempt = (url, name) => {
            const target = join(root, name);
            const run = spawnSync(process.execPath, [modulePath], {
                cwd: repoRoot,
                encoding: 'utf8',
                env: { ...process.env, TRILIUM_FETCH_DIR: target, TRILIUM_FETCH_URL: url },
                timeout: 60000
            });
            return { status: run.status, output: (run.stdout ?? '') + (run.stderr ?? ''), target };
        };

        for (const [url, name] of [
            ['http://example.com/x.tar.gz', 'plain-http'],
            ['ftp://example.com/x.tar.gz', 'ftp'],
            ['file:///C:/trilium.tar.gz', 'file']
        ]) {
            const run = attempt(url, name);
            assert.equal(run.status, 1, url + ' must be refused:\n' + run.output);
            assert.match(run.output, /E_BAD_ARGS/, url + ' must be refused as a bad argument:\n' + run.output);
            assert.doesNotMatch(run.output, /downloading /,
                url + ' must be refused before anything is downloaded:\n' + run.output);
            assert.deepEqual(readdirSync(run.target), [], url + ': nothing is left behind');
        }

        // Loopback stays open: that is how the disconnected-machine case is reproduced, and how
        // a local test server would serve an archive.
        const loopback = attempt('http://127.0.0.1:59999/x.tar.gz', 'loopback-refused');
        assert.equal(loopback.status, 1, 'a closed loopback port still fails:\n' + loopback.output);
        assert.doesNotMatch(loopback.output, /E_BAD_ARGS/,
            'a loopback address is not a bad argument:\n' + loopback.output);
        assert.match(loopback.output, /could not reach/, 'it fails as a connection, not as an argument:\n' + loopback.output);

        // The address `fetch` itself refuses (port 1 is on its blocked list) is still a fetch
        // failure, not an argument failure: the scheme/host rule let it through.
        const blockedPort = attempt('http://127.0.0.1:1/x.tar.gz', 'loopback-blocked-port');
        assert.equal(blockedPort.status, 1, 'a blocked port still fails:\n' + blockedPort.output);
        assert.doesNotMatch(blockedPort.output, /E_BAD_ARGS/,
            'port 1 is a fetch-level failure, not a bad argument:\n' + blockedPort.output);
        assert.match(blockedPort.output, /could not reach/, blockedPort.output);
    });
});
