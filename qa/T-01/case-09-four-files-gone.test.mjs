// QA case C-09 - task T-01, DoD item 5 ("四个文件真的不在了"), wording in
// `docs/tasks/tasks.md` T-01's DoD section (v4).
// Traceability: T-01 DoD item 5.
// Proves: the four files the biometric lock lived in do not exist on disk, asserted by path -
// nothing else about them, and nothing about any other file.
//
// The four paths are exactly the ones DoD 5 enumerates, copied verbatim:
//   entry/src/main/ets/core/auth-gate.ts
//   entry/src/main/ets/host/kit/UserAuth.ets
//   compatibility/overlay/standalone/80-auth-gate.js
//   compatibility/overlay/standalone/81-auth-gate.css
//
// Why `existsSync` and never `import`: this case asserts an ABSENCE. An `import` of a deleted
// module throws while the module graph is being built, so the case would go red for "cannot
// resolve the module" instead of proving "the file is not on disk" - two different claims - and
// after the deletion it might not reach the assertion at all. A path check is the only form that
// is red before the change and green after it for the same reason, which is what DoD 5 asks for.
//
// Non-vacuity evidence: all four paths existed in the pre-change commit `2ed2ef9` (the state
// T-01's task row names under `Inputs`). Each command below was run by hand from the repository
// root and exited 0, so a `git cat-file -e` for a path that never existed would have exited
// non-zero - the exit code discriminates:
//   git cat-file -e 2ed2ef9:entry/src/main/ets/core/auth-gate.ts              -> exit 0
//   git cat-file -e 2ed2ef9:entry/src/main/ets/host/kit/UserAuth.ets          -> exit 0
//   git cat-file -e 2ed2ef9:compatibility/overlay/standalone/80-auth-gate.js  -> exit 0
//   git cat-file -e 2ed2ef9:compatibility/overlay/standalone/81-auth-gate.css -> exit 0
// Against `2ed2ef9` the same four assertions are therefore red; they turn green only once the
// deletion has really happened. `git` is NOT run from inside this case: that would make it depend
// on a working git, on a history that survives a squash, and on the job's baseline commit name -
// the case itself stays a pure path check, and the evidence lives here in the header.
//
// Second vacuity guard, and it is on this filesystem rather than on git: "does not exist" is
// trivially true if the root is wrong (a typo'd repo root, a case run from another checkout, a
// whole directory that was deleted). So before asserting any absence this case proves it is
// looking at the real tree - the repository root's own marker files exist, and the four parent
// directories exist. "File gone" must not be reachable by "the folder went with it".
//
// Read-only: no device, no build, no network, nothing written, no temporary folder.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
/** The repository root this file sits in: `qa/T-01/` -> two levels up. */
const repoRoot = resolve(here, '..', '..');

/**
 * `QA_REPO_ROOT` exists for exactly one purpose: pointing the case at a throwaway copy so the
 * "this check can fail" proof can be run without writing in the repository. Unset - which is how
 * it runs in the suite and how it ran for this report - it is always the real tree resolved from
 * this file's own location.
 */
const root = process.env.QA_REPO_ROOT ? resolve(process.env.QA_REPO_ROOT) : repoRoot;

/** DoD 5's list, verbatim, in the order the DoD writes it. */
const GONE = [
    'entry/src/main/ets/core/auth-gate.ts',
    'entry/src/main/ets/host/kit/UserAuth.ets',
    'compatibility/overlay/standalone/80-auth-gate.js',
    'compatibility/overlay/standalone/81-auth-gate.css',
];

/**
 * Files that must still be here, one per area the four deleted files come from. They are not the
 * subject of DoD 5; they are what makes the absence mean something. `kit-shape.ts` sits in the
 * same folder as `auth-gate.ts`, `40-bridge-kit.js` in the same folder as the two overlays, and
 * `module.json5` in the same module - so if any of the four absences could be explained by a
 * missing directory, one of these checks fails first and says so.
 */
const ANCHORS = [
    'entry/src/main/ets/core/kit-shape.ts',
    'entry/src/main/module.json5',
    'compatibility/overlay/standalone/40-bridge-kit.js',
];

/** The four immediate parent directories, as paths relative to the root. */
const PARENTS = [
    'entry/src/main/ets/core',
    'entry/src/main/ets/host/kit',
    'compatibility/overlay/standalone',
];

const abs = (relativePath) => join(root, ...relativePath.split('/'));

test('T-01 DoD 5: the case is looking at the real tree, so an absence below means something', () => {
    assert.ok(existsSync(root), 'the repository root this case resolved exists: ' + root);
    assert.ok(statSync(root).isDirectory(), 'and it is a directory: ' + root);

    for (const anchor of ANCHORS) {
        assert.ok(existsSync(abs(anchor)),
            'anchor file still present, so the area the four deleted files came from is still here: '
            + anchor + ' (looked in ' + root + ')');
    }

    for (const parent of PARENTS) {
        assert.ok(existsSync(abs(parent)) && statSync(abs(parent)).isDirectory(),
            'parent directory still present, so the absence below is a deleted file and not a '
            + 'deleted folder: ' + parent);
    }

    assert.equal(new Set(GONE).size, 4, 'DoD 5 names four distinct paths, and this case checks four');
});

// One test per path, so a failure names the file that is still there instead of one boolean over
// four paths. The message carries the path, because that is the whole claim.
for (const path of GONE) {
    test('T-01 DoD 5: ' + path + ' does not exist', () => {
        assert.equal(existsSync(abs(path)), false,
            'this file must be gone after the biometric lock was removed (T-01 DoD item 5), '
            + 'but it is still on disk: ' + abs(path));
    });
}

test('T-01 DoD 5: all four of DoD 5\'s paths are gone together', () => {
    const survivors = GONE.filter((path) => existsSync(abs(path)));
    assert.deepEqual(survivors, [],
        'the deletion is complete: none of the four files is left. Still present: '
        + survivors.join(', '));

    console.log('# T-01 DoD 5: 4 path(s) checked under ' + root + ', 0 still present');
});
