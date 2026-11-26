// QA case T-20-6 — traces to T-20 DoD item 8 in tasks.md v10
// ("交叉校验: `qa/T-01/asset-reachability.test.mjs` 由红转绿", the "is green now" half).
//
// It proves: the T-01 caller-side case runs green today, by running it and reading its
// exit code. That case is the cross-check between three things at once — the packed dist,
// the mapping in `asset-map.ts`, and the MIME table — so a green run is the one piece of
// machine evidence that all three agree on the real bundle.
//
// It never weakens or edits that case. If it is red, that is a blocking defect reported
// to the PM, not something to fix here: the whole point is that this case is not written
// by the side being measured.
//
// The child runs on `process.execPath` (this very Node) rather than on a `node` from
// PATH, so `NODE=` overrides cannot make the two run on different runtimes.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, '..', '..');
const TARGET_REL = 'qa/T-01/asset-reachability.test.mjs';
const targetPath = join(repoRoot, 'qa', 'T-01', 'asset-reachability.test.mjs');

test('DoD 8: qa/T-01/asset-reachability.test.mjs exits 0', () => {
    assert.ok(existsSync(targetPath),
        'the cross-check case itself is missing: ' + targetPath
        + ' - T-20 DoD 8 says it went from red to green, so a deleted case is not a green one');

    const result = spawnSync(process.execPath, [targetPath], {
        cwd: repoRoot,
        encoding: 'utf8',
        timeout: 120000
    });

    assert.equal(result.error ?? null, null,
        'could not run ' + TARGET_REL + ' (' + (result.error?.message ?? '') + ')');
    const output = (result.stdout ?? '') + (result.stderr ?? '');
    assert.equal(result.status, 0,
        TARGET_REL + ' exited ' + result.status + ', so the cross-check is RED. T-20 DoD 8 says it must be '
        + 'green: the dist, the mapping and the MIME table no longer agree. Real output:\n' + output);
});
