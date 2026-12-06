/**
 * The hash check for the five upstream files this build is pinned to.
 *
 * It answers one question - "are the upstream files under this root the ones
 * `compatibility/dist-manifest.sha256` records?" - and it lives here rather than inside a build step
 * because it has two callers with different jobs: `verify-dist-manifest.mjs` (the preflight the default
 * suite runs) and `qa/T-06/case-28`, which hashes the real tree and then flips one byte of a copy to
 * prove a single changed character is caught and attributed to that one file.
 *
 * History, because it explains why this is a module of its own: until T-15 the function lived in the
 * download script under this directory, a file that also fetched the archive. The download half died
 * when the closure was vendored into `web/` (T-01: a checkout builds without a download), so the file
 * held one live function and a lot of dead code. T-15 moved the function here and deleted the file. The
 * alternative - putting it inside `verify-dist-manifest.mjs` - was refused because that file is a
 * script, not a library: importing it runs the whole preflight and calls `process.exit` (see its
 * `:121-140`), which a unit test cannot survive.
 *
 * Why those five hashes. The archive carries no git commit and upstream publishes no manifest of its
 * own, so the tag and the five file hashes are the only two things trust can rest on. The hashes are
 * recorded in `dist-manifest.sha256` (`upstream-input` lines), so this reads the expectations the build
 * wrote instead of carrying a second copy of the same numbers (ADR 0005).
 */
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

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
