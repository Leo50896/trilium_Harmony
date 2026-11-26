// Task T-04 - the packed bundle must stop carrying upstream's source-only `*.spec.ts` files.
// Traceability: T-04 DoD item 1 ("`node compatibility/build/build-standalone.mjs` exits 0; the prune
//   runs BEFORE `treeSize`, and afterwards the packed tree holds no `*.spec.ts`") and the last item
//   ("our own case is green - a pure function: `a.css` / `x.spec.ts` / `deep/y.spec.ts` rejects only
//   the last two"); PRD v4 MH2 ("the package no longer carries upstream `.spec.ts` source files").
// It proves: the decision about what to drop and the dropping itself are two separate, importable
//   functions over a path list - not a few lines buried in `runPipeline()` - so the rule can be
//   exercised without a 110 MB build (`qa/gaps.md` G6: the suite never builds, installs or touches a
//   device). `pruneUnshippable()` is pointed at a throwaway directory here, which is why this case
//   needs no build output on the machine.
//
// What this case deliberately does NOT prove: that the *real* build loses those four files and that
//   `packed-files` moves 2562 -> 2558. That is the task's DoD command (one build, under the build
//   token), and its output goes into the evidence file - a case in the shared suite may not build,
//   and a second build here would also fight the token (`qa/gaps.md` G6, tasks.md "Build token").
//
// Why the module is imported as a namespace rather than by name: a named import of an export that does
//   not exist yet is a link-time error, so the first run would fail on the loader instead of on the
//   missing behaviour. Binding the namespace keeps the red where it belongs - in the assertion that
//   names the function that has to exist.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

import * as build from '../../../compatibility/build/build-standalone.mjs';

test('T-04: build-standalone.mjs exports the prune helpers this task is about', () => {
    assert.equal(typeof build.isSourceFileWeDoNotShip, 'function',
        'compatibility/build/build-standalone.mjs exports no `isSourceFileWeDoNotShip(relativePath)`. '
        + 'T-04 needs the "is this a source-only test file?" decision to be a pure function over a path, '
        + 'so the rule can be checked without running a build');
    assert.equal(typeof build.pruneUnshippable, 'function',
        'compatibility/build/build-standalone.mjs exports no `pruneUnshippable(distDirectory)`. T-04 '
        + 'needs the prune itself callable against a throwaway directory, and it has to RETURN the paths '
        + 'it removed so the build can print them');
});

test('T-04 DoD: `a.css` ships, `x.spec.ts` and `deep/y.spec.ts` do not', () => {
    const cases = [
        { path: 'a.css', ships: true },
        { path: 'x.spec.ts', ships: false },
        { path: 'deep/y.spec.ts', ships: false },
    ];
    for (const entry of cases) {
        const actual = build.isSourceFileWeDoNotShip(entry.path);
        assert.equal(typeof actual, 'boolean',
            'isSourceFileWeDoNotShip(' + JSON.stringify(entry.path) + ') returned '
            + JSON.stringify(actual) + ', not a boolean');
        assert.equal(actual, !entry.ships,
            'isSourceFileWeDoNotShip(' + JSON.stringify(entry.path) + ') is ' + actual + '; a '
            + '`*.spec.ts` is upstream source the page never loads and must not ship, and everything '
            + 'else in the bundle does ship');
    }
});

test('T-04: pruneUnshippable deletes the source-only files and returns their paths', () => {
    const root = mkdtempSync(join(tmpdir(), 'crew-T-04-prune-'));
    try {
        const shippable = ['a.css', 'deep/b.css'];
        const doomed = ['x.spec.ts', 'deep/y.spec.ts'];
        for (const relative of [...shippable, ...doomed]) {
            const absolute = join(root, ...relative.split('/'));
            mkdirSync(dirname(absolute), { recursive: true });
            writeFileSync(absolute, '/* ' + relative + ' */\n', 'utf8');
        }

        const removed = build.pruneUnshippable(root);

        assert.deepEqual(removed, ['deep/y.spec.ts', 'x.spec.ts'],
            'pruneUnshippable() must return every path it deleted, as forward-slash paths relative to '
            + 'the directory it was given and in sorted order - that return value is what the build '
            + 'prints, so a prune that deletes silently is a build nobody can review');
        for (const relative of doomed) {
            assert.equal(existsSync(join(root, ...relative.split('/'))), false,
                'pruneUnshippable() returned ' + relative + ' but the file is still on disk');
        }
        for (const relative of shippable) {
            assert.equal(existsSync(join(root, ...relative.split('/'))), true,
                'pruneUnshippable() deleted ' + relative + ', which the page may load; only `*.spec.ts` '
                + 'is source-only');
        }
    } finally {
        rmSync(root, { recursive: true, force: true });
    }
});

test('T-04: a tree with no source-only file prunes nothing and says so', () => {
    const root = mkdtempSync(join(tmpdir(), 'crew-T-04-prune-none-'));
    try {
        mkdirSync(join(root, 'stylesheets'), { recursive: true });
        writeFileSync(join(root, 'index.html'), '<!doctype html>\n', 'utf8');
        writeFileSync(join(root, 'stylesheets', 'theme.css'), 'body {}\n', 'utf8');

        assert.deepEqual(build.pruneUnshippable(root), [],
            'pruneUnshippable() must return an empty list when there is nothing to drop: the build '
            + 'prints this count on every run, and an empty tree is the normal end state once the '
            + 'prune has already happened');
        assert.equal(existsSync(join(root, 'stylesheets', 'theme.css')), true,
            'pruneUnshippable() deleted a stylesheet from a tree with no `*.spec.ts` in it');
    } finally {
        rmSync(root, { recursive: true, force: true });
    }
});
