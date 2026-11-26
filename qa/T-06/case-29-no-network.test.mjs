// Case C-29 for T-06, DoD item 5: with no network, the command exits 1, prints the steps a person
// can copy, and leaves no half-unpacked tree behind.
//
// What it proves, in one line: pointed at a closed port, the real command line (a child process,
// as a person would run it) fails with exit code 1, prints the archive to download by hand and the
// five paths that unpacked tree must hold - all rooted in the temp fetch root it was given - and
// the failed run leaves no `Trilium-0.107.0/`, no staging directory and no partial `.tar.gz`.
//
// How this differs from the engineer's `qa/T-06/fetch-upstream.test.mjs`: that case points the run
// at a name that never resolves (`.invalid`) and triggers the downloader by injecting a throwing
// function in process; here the URL is a *reachable-looking* but closed endpoint
// (`http://127.0.0.1:1/`, refused in milliseconds, never touching the internet), and the assertions
// are about what a person on a disconnected machine can actually do with the output: the printed
// download URL, the printed `--archive` command, the five printed absolute paths under the fetch
// root the run was given, and the fact that the failure stops before the unpack step rather than
// after a partial extraction. The engineer's file checks for a stack trace; this one checks the
// steps are usable and the fetch root is empty.
//
// The fetch root is a `mkdtemp` folder passed with `TRILIUM_FETCH_DIR`, so the repository's own
// upstream tree is never touched, read for source or replaced.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, '..', '..');
const modulePath = join(repoRoot, 'compatibility', 'build', 'fetch-upstream.mjs');
const upstreamJsonPath = join(repoRoot, 'compatibility', 'build', 'upstream.json');

const upstream = JSON.parse(readFileSync(upstreamJsonPath, 'utf8')).upstream;
const [OUTER, INNER] = upstream.directory.split('/');

async function withTemporaryRoot(run) {
    const root = mkdtempSync(join(tmpdir(), 'qa-c29-'));
    try {
        return await run(root);
    } finally {
        rmSync(root, { recursive: true, force: true });
    }
}

test('C-29 with no network the command exits 1, prints copyable steps and leaves no half tree', async () => {
    assert.ok(existsSync(modulePath), 'compatibility/build/fetch-upstream.mjs must exist');

    await withTemporaryRoot(async (dir) => {
        // The fetch root the run is told to use. It exists and is empty: a disconnected machine
        // starting from nothing, which is the situation this DoD item is about.
        const fetchRoot = join(dir, 'fetch');
        const refusedUrl = 'http://127.0.0.1:1/trilium-' + upstream.tag + '.tar.gz';

        const run = spawnSync(process.execPath, [modulePath], {
            cwd: repoRoot,
            encoding: 'utf8',
            // Port 1 on loopback has nothing listening, so this is refused immediately: the run
            // fails the way a disconnected machine fails, without leaving the machine.
            env: { ...process.env, TRILIUM_FETCH_DIR: fetchRoot, TRILIUM_FETCH_URL: refusedUrl },
            timeout: 120000
        });

        const output = (run.stdout ?? '') + (run.stderr ?? '');
        assert.equal(run.error, undefined, 'the child process ran (no timeout, no spawn failure): ' + String(run.error));
        assert.equal(run.signal, null, 'the child was not killed; output was:\n' + output);

        // 1. Exit code 1, and the failure is labelled so a person reads it as the fetch's own.
        assert.equal(run.status, 1, 'a failed fetch must exit 1, got ' + run.status + ':\n' + output);
        assert.match(output, /fetch-upstream: /, 'the failure lines carry the fetch-upstream: label:\n' + output);

        // 2. The reason is the network, not something else that happened to fail.
        assert.ok(output.includes(refusedUrl),
            'the output names the URL that could not be reached (' + refusedUrl + '):\n' + output);

        // 3. The steps are copyable: the archive to download, the command to hand it to, and the
        //    five paths the unpacked tree must hold - rooted where this run wanted the source.
        assert.match(output, /do this once, then run the command again/, 'the steps are introduced as a one-time manual step:\n' + output);
        assert.match(output, /node compatibility\/build\/fetch-upstream\.mjs --archive/,
            'the printed command is the --archive route, spelled out so it can be pasted:\n' + output);

        const normalised = output.replace(/\\/g, '/');
        const normalisedRoot = fetchRoot.replace(/\\/g, '/');
        for (const relativePath of upstream.inputs) {
            assert.ok(normalised.includes(relativePath),
                'the steps name the pinned file ' + relativePath + ':\n' + output);
            assert.ok(normalised.includes(normalisedRoot),
                'the steps name the fetch root this run was given (' + fetchRoot + '):\n' + output);
        }
        assert.ok(normalised.includes(normalisedRoot + '/' + OUTER + '/' + INNER),
            'the steps name the two-layer directory the source belongs in:\n' + output);

        // 4. It stopped before unpacking anything - the failure is at the download, not halfway
        //    through an extraction.
        assert.doesNotMatch(output, /unpacking/, 'nothing was unpacked on a failed download:\n' + output);
        assert.doesNotMatch(output, /verified 5 pinned/, 'nothing was verified as if it had worked:\n' + output);

        // 5. No half-unpacked directory, no staging area, no partial archive.
        assert.equal(existsSync(join(fetchRoot, OUTER)), false,
            'no half tree at ' + join(fetchRoot, OUTER) + ' after the failed run');
        assert.equal(existsSync(join(fetchRoot, OUTER, INNER)), false,
            'no half tree at ' + join(fetchRoot, OUTER, INNER) + ' after the failed run');
        assert.deepEqual(readdirSync(fetchRoot), [],
            'the failed run left nothing in the fetch root ' + fetchRoot + ': ' + JSON.stringify(readdirSync(fetchRoot)));

        // 6. And the repository's own source tree was not the thing that got written: the run was
        //    pointed elsewhere, so the local upstream tree is still the two-layer one it was.
        assert.ok(existsSync(join(repoRoot, OUTER, INNER)),
            'the repository copy of ' + upstream.directory + ' is still there; this case never writes into it');
    });
});
