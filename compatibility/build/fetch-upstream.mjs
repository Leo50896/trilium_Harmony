#!/usr/bin/env node
/**
 * Takes the upstream source this repository builds from.
 *
 * A fresh clone has no `Trilium-0.107.0/` at all: `.gitignore:3` keeps it out of git, and
 * `build-standalone.mjs:48` reads it. So "build from a clean checkout" only holds if some step
 * can fetch the pinned tag, and this is that step (PRD A-1, CRD 0002, ADR 0005 "取源怎么落在
 * A 里"). It does three things and nothing else:
 *
 *   1. if `<root>/Trilium-0.107.0/Trilium-0.107.0` is already there, say so and stay off the
 *      network entirely - the judgement is on the **inner** layer, which is the one
 *      `build-standalone.mjs:48` reads, not on the outer `Trilium-0.107.0/` being present;
 *   2. otherwise download `upstream.repository` at `upstream.tag` from GitHub, unpack it into a
 *      staging directory, and place it so the build finds the same two layers it expects;
 *   3. verify the five `upstream.inputs` files against the hashes pinned in
 *      `compatibility/dist-manifest.sha256` before publishing anything, and on any failure
 *      remove the whole staging area - a failed fetch leaves no half-unpacked tree behind.
 *
 * Why those five hashes. The archive carries no git commit and upstream publishes no manifest
 * of its own, so the tag and the five file hashes are the only two things trust can rest on.
 * The hashes already exist, recorded in `dist-manifest.sha256` (`upstream-input` lines), which
 * is why this script reads its expectations from there instead of carrying a second copy of
 * the same numbers (ADR 0005).
 *
 * The downstream caller is `build-hap.mjs` (T-05), which runs this only when the inner
 * directory is missing. `TRILIUM_FETCH_DIR` moves the whole thing to another root, which is
 * what the task's own real-run evidence uses so the repository's tree is never touched.
 *
 * Usage (from anywhere):
 *   node compatibility/build/fetch-upstream.mjs
 *   node compatibility/build/fetch-upstream.mjs --archive D:\downloads\trilium-v0.107.0.tar.gz
 *   $env:TRILIUM_FETCH_DIR = "D:\scratch"; node compatibility/build/fetch-upstream.mjs
 *
 * Two environment variables, both optional: `TRILIUM_FETCH_DIR` moves the destination (the
 * default is the repository root, which is what the build reads), and `TRILIUM_FETCH_URL`
 * replaces the computed archive URL with a mirror's.
 *
 * Exit code 0 = the tree is in place and verified, 1 = it is not, with the steps to fix it.
 */
import { createHash } from 'node:crypto';
import { createWriteStream, existsSync, mkdirSync, readFileSync, renameSync, rmSync, statSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, '..', '..');
const upstreamJsonPath = join(here, 'upstream.json');
const distManifestPath = join(repoRoot, 'compatibility', 'dist-manifest.sha256');

/**
 * The archive for a tag, computed from `upstream.json` and never written down.
 *
 * `codeload.github.com` is where `github.com/<repo>/archive/refs/tags/<tag>.tar.gz` redirects
 * to, and it serves the same bytes. It is asked directly because `github.com` itself is not
 * reachable from every machine this repository is built on - on the machine this was written
 * on `github.com` times out while codeload answers in under two seconds - and a step of the
 * build that has to cross a redirect through a host it cannot reach is a step that fails for
 * a reason nobody can act on.
 */
export function archiveUrl(upstream) {
    return 'https://codeload.github.com/' + upstream.repository + '/tar.gz/refs/tags/' + upstream.tag;
}

/**
 * Checks the pinned upstream files under `rootDir` against their expected SHA-256.
 *
 * `inputs` is a list of `{ path, sha256 }`, `path` relative to `rootDir` with `/` separators
 * (`upstream.inputs` paired with the manifest). Returns `{ ok, checked, problems }`; every
 * problem names the file, because "the source is not what we pinned" is useless without
 * knowing which file disagreed.
 */
export function verifyInputs(rootDir, inputs) {
    const problems = [];
    let checked = 0;
    for (const input of inputs) {
        checked += 1;
        const file = join(rootDir, ...input.path.split('/'));
        let actual;
        try {
            actual = createHash('sha256').update(readFileSync(file)).digest('hex');
        } catch (error) {
            problems.push({ path: input.path, reason: error.code === 'ENOENT' ? 'missing' : 'unreadable',
                expected: input.sha256, actual: null });
            continue;
        }
        if (actual !== input.sha256) {
            problems.push({ path: input.path, reason: 'changed', expected: input.sha256, actual });
        }
    }
    return { ok: problems.length === 0, checked, problems };
}

/**
 * Makes the upstream source available under `rootDir`, or reports that it already is.
 *
 * Everything that touches the outside world is injectable (`download`, `extract`) so the
 * cases can prove "no download when the tree is there" and "a failing download leaves
 * nothing behind" without a network or a 100 MB tarball. `archiveFile` replaces the download
 * with a file someone already has: the route ADR 0005 describes for a machine that cannot
 * reach the network, with the unpacking and the hash check still done here.
 */
export async function fetchUpstream(options = {}) {
    const upstream = options.upstream ?? readUpstream();
    const rootDir = options.rootDir ?? fetchRoot();
    const download = options.download ?? downloadArchive;
    const extract = options.extract ?? extractArchive;
    const log = options.log ?? console.log;
    const warn = options.warn ?? console.error;
    const suppliedArchive = options.archiveFile;

    const url = options.url ?? archiveUrl(upstream);
    const segments = upstream.directory.split('/');
    const destination = join(rootDir, ...segments);
    const startedAt = Date.now();

    const stamp = process.pid + '-' + Date.now();
    const stagingDir = join(rootDir, '.fetch-upstream-staging-' + stamp);
    const archiveFile = suppliedArchive ?? join(rootDir, '.fetch-upstream-' + stamp + '.tar.gz');

    try {
        // The hashes are the only reason to trust a source tree, so they are read before
        // anything else happens - including the "it is already there" answer (security review
        // of T-06, finding 1: the manual route tells a person to unpack the archive and run
        // this again, and that second run used to trust the tree without hashing a byte).
        const pinnedInputs = options.pinnedInputs ?? pinnedInputsFor(upstream);

        // The inner layer is the one `build-standalone.mjs:48` reads, so that is the one whose
        // absence means "fetch"; an outer directory on its own is still no source.
        if (existsSync(destination)) {
            const trusted = verifyInputs(destination, pinnedInputs);
            if (!trusted.ok) {
                throw new Error('the source already at ' + destination + ' is not the pinned one ('
                    + describeProblems(trusted.problems)
                    + ') - remove that directory and run this again to fetch it');
            }
            log('fetch-upstream: ' + upstream.directory + ' is already there and matches the pinned hashes ('
                + trusted.checked + ' file(s)) - not going to the network');
            return { destination, url, downloaded: false, checked: trusted.checked, archiveBytes: 0,
                elapsedMs: Date.now() - startedAt };
        }

        mkdirSync(rootDir, { recursive: true });
        mkdirSync(stagingDir, { recursive: true });

        if (suppliedArchive === undefined) {
            const downloadUrl = checkedFetchUrl(url);
            log('fetch-upstream: downloading ' + downloadUrl);
            await download(downloadUrl, archiveFile);
            log('fetch-upstream: downloaded ' + mebibytes(statSync(archiveFile).size) + ' in '
                + seconds(Date.now() - startedAt) + ' s');
        } else {
            if (!existsSync(archiveFile)) {
                throw new Error('no archive at ' + archiveFile + ' - --archive wants the file you downloaded by hand');
            }
            log('fetch-upstream: using the archive at ' + archiveFile);
        }
        const archiveBytes = statSync(archiveFile).size;

        // Unpack into a staging directory whose own last layer is where the build will look.
        // `tar` keeps the archive's top directory, so extracting into `<staging>/Trilium-0.107.0`
        // produces `<staging>/Trilium-0.107.0/Trilium-0.107.0/` - the same two layers.
        const unpackDir = join(stagingDir, ...segments.slice(0, -1));
        const stagedSource = join(stagingDir, ...segments);
        mkdirSync(unpackDir, { recursive: true });
        checkArchiveMembers(archiveFile);
        log('fetch-upstream: unpacking ' + mebibytes(archiveBytes));
        extract(archiveFile, unpackDir);

        const verified = verifyInputs(stagedSource, pinnedInputs);
        if (!verified.ok) {
            throw new Error('the unpacked source does not match the hashes pinned in compatibility/dist-manifest.sha256: '
                + describeProblems(verified.problems));
        }
        log('fetch-upstream: verified ' + verified.checked + ' pinned upstream file(s)');

        // Publish in one rename, so the destination either is the verified tree or is not there.
        mkdirSync(join(rootDir, ...segments.slice(0, -1)), { recursive: true });
        renameSync(stagedSource, destination);

        const elapsedMs = Date.now() - startedAt;
        log('fetch-upstream: ready - ' + upstream.directory + ' (' + mebibytes(archiveBytes) + ' in ' + seconds(elapsedMs) + ' s)');
        return { destination, url, downloaded: true, checked: verified.checked, archiveBytes, elapsedMs };
    } catch (error) {
        warn('fetch-upstream: ' + error.message);
        // The steps are for "there is no source here". A tree that exists but disagrees with the
        // hashes has a different fix (the message names it), and a bad argument never reached
        // the network, so neither of them gets download instructions.
        if (error.code !== 'E_BAD_ARGS' && !existsSync(destination)) {
            printManualSteps(upstream, rootDir, url, warn);
        }
        throw error;
    } finally {
        // ADR 0005: a failed fetch leaves no half-unpacked directory and no partial archive.
        // The archive is only ours to delete when we downloaded it - never the caller's file.
        rmSync(stagingDir, { recursive: true, force: true });
        if (suppliedArchive === undefined) {
            rmSync(archiveFile, { force: true });
        }
    }
}

// ---------------------------------------------------------------------------
// inputs from the repository
// ---------------------------------------------------------------------------

function readUpstream() {
    const file = JSON.parse(readFileSync(upstreamJsonPath, 'utf8'));
    const upstream = file.upstream;
    for (const key of ['repository', 'tag', 'directory', 'inputs']) {
        if (upstream?.[key] === undefined) {
            throw new Error(upstreamJsonPath + ' has no upstream.' + key + ' - the fetch has nothing to go on');
        }
    }
    return upstream;
}

/**
 * `upstream.inputs` paired with the hashes `dist-manifest.sha256` records for them.
 *
 * The manifest format is `build-standalone.mjs`'s to define (`upstream-input <path> <sha256>`);
 * this reads the same lines and refuses to guess when one of the five is absent.
 */
function pinnedInputsFor(upstream) {
    const pinned = new Map();
    for (const line of readFileSync(distManifestPath, 'utf8').split(/\r?\n/)) {
        const match = /^upstream-input (\S+) ([0-9a-f]{64})$/.exec(line);
        if (match !== null) {
            pinned.set(match[1], match[2]);
        }
    }
    const unknown = upstream.inputs.filter((path) => !pinned.has(path));
    if (unknown.length !== 0) {
        throw new Error('compatibility/dist-manifest.sha256 pins no hash for ' + unknown.join(', ')
            + ' - those five hashes are the only record of which source bytes this bundle is built from (ADR 0005)');
    }
    return upstream.inputs.map((path) => ({ path, sha256: pinned.get(path) }));
}

// ---------------------------------------------------------------------------
// the outside world
// ---------------------------------------------------------------------------

/**
 * Where the source goes. `TRILIUM_FETCH_DIR` exists so the real-run evidence and a scratch
 * checkout can take the source somewhere other than the repository; unset means the repository
 * root, which is what `build-standalone.mjs:48` reads.
 */
function fetchRoot() {
    const override = process.env.TRILIUM_FETCH_DIR;
    return override === undefined || override === '' ? repoRoot : resolve(override);
}

/**
 * `TRILIUM_FETCH_URL` replaces the computed archive URL: a mirror, or a copy of the archive
 * served from somewhere a locked-down machine can reach.
 */
function fetchUrlOverride() {
    const override = process.env.TRILIUM_FETCH_URL;
    return override === undefined || override === '' ? undefined : override;
}

function badArguments(message) {
    const error = new Error('E_BAD_ARGS: ' + message);
    error.code = 'E_BAD_ARGS';
    return error;
}

/** Hosts that mean "this machine": plain http to them never leaves the box. */
const LOOPBACK_HOSTNAMES = new Set(['127.0.0.1', 'localhost', '[::1]', '::1']);

/**
 * The URL the download is allowed to use (security review of T-06, finding 3).
 *
 * The override exists so a mirror can serve the archive, so it must not become a way to make a
 * build step pull source over a plain-text connection from anywhere: https is accepted as it
 * comes, http only when the host is this machine, and anything else is a bad argument rather
 * than a failed download.
 */
function checkedFetchUrl(url) {
    let parsed;
    try {
        parsed = new URL(url);
    } catch {
        throw badArguments('TRILIUM_FETCH_URL is not a URL: ' + url);
    }
    if (parsed.protocol === 'https:') {
        return url;
    }
    if (parsed.protocol === 'http:' && LOOPBACK_HOSTNAMES.has(parsed.hostname)) {
        return url;
    }
    throw badArguments('TRILIUM_FETCH_URL must be https:// (http:// only to 127.0.0.1, localhost or [::1]), got ' + url);
}

async function downloadArchive(url, archiveFile) {
    let response;
    try {
        response = await fetch(url, { redirect: 'follow' });
    } catch (error) {
        throw new Error('could not reach ' + url + ': ' + (error.cause?.message ?? error.message));
    }
    if (!response.ok || response.body === null) {
        throw new Error('could not reach ' + url + ': HTTP ' + response.status + ' ' + response.statusText);
    }
    try {
        await pipeline(Readable.fromWeb(response.body), createWriteStream(archiveFile));
    } catch (error) {
        // The archive is ~100 MB, so a dropped connection is a failure a reader will meet. The
        // stream's own message is just "terminated"; the cause says which way it died.
        throw new Error('the download from ' + url + ' stopped after a partial transfer: '
            + (error.cause?.message ?? error.message));
    }
}

function extractArchive(archiveFile, targetDirectory) {
    // `tar` is the one unpacker every machine this repository targets ships (Windows 10+ has
    // bsdtar in system32, macOS and Linux have it too). Array arguments, no shell.
    const result = spawnSync('tar', ['-xzf', archiveFile], { cwd: targetDirectory, encoding: 'utf8' });
    if (result.error !== undefined) {
        throw new Error('could not run `tar` (' + result.error.code + '): this machine needs one to unpack the archive');
    }
    if (result.status !== 0) {
        throw new Error('`tar -xzf` exited ' + result.status + ': ' + (result.stderr ?? '').trim());
    }
}

/**
 * Refuses an archive whose members would write outside the directory it is unpacked into
 * (security review of T-06, finding 2).
 *
 * `tar` has policies of its own for a member called `../x`, an absolute name or a link, and they
 * differ between builds and versions. The archive comes off the network, so this has to be the
 * script's decision and not the local tar's luck: `tar -t` gives the names, `tar -tv` marks the
 * entries that are links (a leading `l` for a symbolic one, ` link to ` for a hard one).
 */
function checkArchiveMembers(archiveFile) {
    const offenders = [];
    for (const name of listArchiveMembers(['-tzf', archiveFile])) {
        if (name.startsWith('/') || /^[A-Za-z]:[\\/]/.test(name) || name.startsWith('\\\\')) {
            offenders.push('absolute path: ' + name);
        } else if (name.split('/').includes('..')) {
            offenders.push('path with ..: ' + name);
        }
    }
    for (const line of listArchiveMembers(['-tvzf', archiveFile])) {
        if (line.startsWith('l') || line.includes(' link to ')) {
            offenders.push('link: ' + line.trim());
        }
    }
    if (offenders.length !== 0) {
        throw new Error('the archive at ' + archiveFile + ' is not a plain source tree: '
            + offenders.slice(0, 5).join('; '));
    }
}

function listArchiveMembers(args) {
    const result = spawnSync('tar', args, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
    if (result.error !== undefined) {
        throw new Error('could not run `tar` (' + result.error.code + ') to read the archive');
    }
    if (result.status !== 0) {
        throw new Error('`tar ' + args[0] + '` exited ' + result.status + ': ' + (result.stderr ?? '').trim());
    }
    return result.stdout.split(/\r?\n/).filter((line) => line !== '');
}

// ---------------------------------------------------------------------------
// saying what to do when there is no network
// ---------------------------------------------------------------------------

function describeProblems(problems) {
    return problems.map((problem) => problem.reason + ': ' + problem.path).join(', ');
}

/**
 * The steps a person on a disconnected machine can copy (ADR 0005: "断网机器怎么走").
 * They have to end with a tree the next run accepts without touching the network, so they
 * name the archive, the directory, and the five files the hashes are about.
 */
function printManualSteps(upstream, rootDir, url, warn) {
    const segments = upstream.directory.split('/');
    warn('fetch-upstream: this checkout has no upstream source and it could not be downloaded here.');
    warn('fetch-upstream: do this once, then run the command again - it will not go to the network:');
    warn('');
    warn('  1. on a machine with network, download:');
    warn('       ' + url);
    warn('');
    warn('  2. hand that file to this command - it unpacks it and checks the five hashes:');
    warn('       node compatibility/build/fetch-upstream.mjs --archive <the downloaded file>');
    warn('');
    warn('     (or unpack it yourself into ' + join(rootDir, ...segments.slice(0, -1)));
    warn('      so that these five files exist:');
    for (const path of upstream.inputs) {
        warn('       ' + join(rootDir, ...segments, ...path.split('/')));
    }
    warn('      then run the command again)');
}

/**
 * `--archive <path>` uses a download that is already on disk instead of the network. It is the
 * other half of the manual steps above: the person fetching the archive by hand does not have
 * to reproduce the archive's nesting or check five hashes by eye.
 */
function archiveFromArgv(argv) {
    const index = argv.indexOf('--archive');
    if (index === -1) {
        return undefined;
    }
    const value = argv[index + 1];
    if (value === undefined || value.startsWith('--')) {
        console.error('fetch-upstream: --archive needs the path of a source archive');
        process.exit(1);
    }
    return resolve(value);
}

function mebibytes(bytes) {
    return (bytes / (1024 * 1024)).toFixed(1) + ' MB';
}

function seconds(milliseconds) {
    return (milliseconds / 1000).toFixed(1);
}

// ---------------------------------------------------------------------------
// command line
// ---------------------------------------------------------------------------

const isEntryPoint = process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isEntryPoint) {
    try {
        const result = await fetchUpstream({ url: fetchUrlOverride(), archiveFile: archiveFromArgv(process.argv) });
        console.log('fetch-upstream: ' + result.destination + ' (' + result.checked + ' pinned input(s) verified)');
    } catch {
        // fetchUpstream printed the reason and the steps already; a stack trace here would only
        // bury them.
        process.exitCode = 1;
    }
}
