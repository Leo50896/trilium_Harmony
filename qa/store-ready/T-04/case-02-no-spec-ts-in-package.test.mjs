// T-04 DoD 1,3,4 — the packed bundle that would ship carries no `*.spec.ts`, and its own record agrees.
// Traceability: T-04 DoD item 1 ("`node compatibility/build/build-standalone.mjs` exits 0; the prune runs
//   BEFORE `treeSize`; after a run `Get-ChildItem -Recurse -Filter *.spec.ts
//   entry\src\main\resources\rawfile\standalone` finds nothing"), item 3 ("`Select-String -Path
//   compatibility/dist-manifest.sha256 -Pattern '\.spec\.ts$'` has no hit; `packed-files` drops by four
//   - the DoD names the two counts, and this file deliberately repeats neither of them; `git diff
//   --stat` shows only the four deletions plus the two changed header lines") and item 4
//   ("`node compatibility/build/verify-dist-manifest.mjs` exits 0").
// It proves: read off the two observable outputs - the packaged tree and the manifest - that the shipped
//   bundle carries zero upstream test sources, that the manifest's record of the bundle carries zero of
//   them too, and that the verifier that compares the two agrees. Nothing here calls
//   `pruneUnshippable()`, and nothing here trusts its return value: T-04's engineer already asserted the
//   function's own answer in `case-01-dist-prune.test.mjs`, and a prune that says it deleted a file it
//   did not delete would pass that assertion and still ship the file. The tree is the evidence.
//
// Where the tree is: `entry/src/main/resources/rawfile/standalone/` is the *packed* target the HAP
//   carries - `verify-dist-manifest.mjs` compares the manifest against exactly this directory - not
//   `compatibility/dist/`, which does not exist on this machine at all. So "the final packaged tree"
//   here is the directory the build writes into and the HAP packs from, and the manifest is its own
//   record of it.
//
// Why `packed-files` is derived here and no count from the DoD is written down: T-04 moved the count
//   down by four and T-07 moved it up by four in the same milestone, so the number T-04's DoD names was
//   true for a few hours and a literal would be red at the milestone review while the bundle is right. The assertion this file makes is the
//   one that stays true: the header's `packed-files`, the number of hash lines, and the number of files
//   really in the tree are all the same number, and the manifest names exactly the tree that is on disk.
//   Whatever that number is, `.spec.ts` contributes zero to it.
//
// This case reads only; it writes nothing, so running it twice gives the same answer. It does not build
//   (`qa/gaps.md` G6: no case may build), so on a checkout that has never been built the packed-tree half
//   is red for the G31 reason and the message says which command to run first.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, '..', '..', '..');

const manifestPath = join(repoRoot, 'compatibility', 'dist-manifest.sha256');
const packedRoot = join(repoRoot, 'entry', 'src', 'main', 'resources', 'rawfile', 'standalone');
const verifyScript = join(repoRoot, 'compatibility', 'build', 'verify-dist-manifest.mjs');

/**
 * What a source-only upstream test file is named. Case-insensitive on purpose: the DoD greps
 * `-Filter *.spec.ts`, which on Windows matches any case, and a `.SPEC.TS` in the bundle is the same
 * mistake as a `.spec.ts` one. It is anchored at the end so `x.spec.ts.map` stays a different question
 * (T-04's DoD does not ask it, and upstream ships no such map).
 */
const SOURCE_ONLY_TEST = /\.spec\.ts$/i;

/** `node compatibility/build/build-hap.mjs` is the command that produces the packed tree (G31). */
const BUILD_COMMAND = 'node compatibility/build/build-hap.mjs';

/**
 * Every file under `root`, as forward-slash paths relative to it, sorted.
 *
 * Written here rather than taken from `readdirSync`'s own `recursive` option for one reason: the
 * forward-slash form is what the manifest records, and a reader comparing the two lists should not have
 * to wonder whether a `\` was turned into a `/` somewhere. Symlinks are neither `isDirectory()` nor
 * `isFile()`, so one is skipped - the build `cpSync`s plain files, so there is nothing to follow.
 */
function walkFiles(root) {
    const out = [];
    const visit = (directory, prefix) => {
        for (const entry of readdirSync(directory, { withFileTypes: true })) {
            const path = prefix === '' ? entry.name : prefix + '/' + entry.name;
            if (entry.isDirectory()) {
                visit(join(directory, entry.name), path);
            } else if (entry.isFile()) {
                out.push(path);
            }
        }
    };
    visit(root, '');
    return out.sort();
}

/**
 * The manifest, split the way `verify-dist-manifest.mjs` splits it: `<sha256>  <path>` lines are the
 * record of the bundle, a `#` comment is prose, and any other `field value` line is the header
 * (`upstream-version`, `packed-files`, the five `upstream-input` pins).
 */
function readManifest(text) {
    const header = new Map();
    const entries = new Map();
    for (const line of text.split(/\r?\n/)) {
        if (line.length === 0) {
            continue;
        }
        const hashLine = /^([0-9a-f]{64}) {2}(.+)$/.exec(line);
        if (hashLine !== null) {
            entries.set(hashLine[2], hashLine[1]);
            continue;
        }
        if (line.startsWith('#')) {
            continue;
        }
        const field = /^(\S+) (.+)$/.exec(line);
        if (field !== null) {
            header.set(field[1], field[2]);
        }
    }
    return { header, entries };
}

/** The packed tree as a file list, failing loudly when there is no tree to look at. */
function readPackedTree() {
    assert.equal(existsSync(packedRoot), true,
        'no packed bundle at ' + packedRoot + '. That directory is build output and is not in git '
        + '(`.gitignore`), so a fresh checkout has none: run `' + BUILD_COMMAND + '` first '
        + '(qa/gaps.md G31). This case will not build for you - G6');
    const files = walkFiles(packedRoot);
    assert.notEqual(files.length, 0,
        'the packed tree at ' + packedRoot + ' holds no file at all, so "zero *.spec.ts in it" would be '
        + 'true for the empty reason and prove nothing. Run `' + BUILD_COMMAND + '` and look again');
    return files;
}

test('T-04: the `*.spec.ts` matcher matches what the DoD greps and nothing else', () => {
    // A zero-hit assertion is worth exactly as much as the thing that found nothing. These six lines are
    // the matcher's own fixtures: the two shapes the DoD names must match, and the four near misses -
    // upstream's `spec/` directory, a CSS file, a map beside a test, and a test source of another
    // extension - must not. Without the near misses, `/spec/` or `/\.spec/` would pass every other
    // assertion in this file.
    for (const hit of ['x.spec.ts', 'deep/y.spec.ts', 'stylesheets/ckeditor_tokens.spec.ts']) {
        assert.equal(SOURCE_ONLY_TEST.test(hit), true,
            'the matcher does not flag ' + hit + ', which is exactly the kind of file T-04 prunes; every '
            + 'other assertion in this file would then pass on a bundle that still carries it');
    }
    for (const miss of ['spec/tokens.json', 'stylesheets/style.css', 'x.spec.ts.bak', 'y.spec.mts']) {
        assert.equal(SOURCE_ONLY_TEST.test(miss), false,
            'the matcher flags ' + miss + ', which is not a `*.spec.ts` source-only file. A matcher that '
            + 'over-matches turns this case red on a bundle that is correct, and the red would blame '
            + 'T-04 for a name that has nothing to do with it');
    }
});

test('T-04 DoD 1: the packaged tree carries no `*.spec.ts`', () => {
    const files = readPackedTree();
    const offenders = files.filter((path) => SOURCE_ONLY_TEST.test(path));

    assert.deepEqual(offenders, [],
        'the packaged bundle carries ' + offenders.length + ' upstream test source(s): '
        + offenders.join(', ') + '. Nothing in the page loads a `*.spec.ts`, and a store package must '
        + 'not ship upstream source-only tests; T-04\'s prune is supposed to have deleted every one of '
        + 'them before `treeSize` counted the bundle. DoD 1 is the command `Get-ChildItem -Recurse '
        + '-Filter *.spec.ts entry\\src\\main\\resources\\rawfile\\standalone` finding nothing, and this '
        + 'is the same walk in Node: delete them from the tree, rebuild, and make the prune run again');

    // The walk really recursed, and it really saw the directory that a sloppy matcher would trip on:
    // `spec/` is a shipped directory (`spec/tokens.json`) whose name is not a `*.spec.ts`. Asserting the
    // walk reached nested directories is what separates "zero hits" from "looked in one directory".
    assert.equal(files.some((path) => path.includes('/')), true,
        'every path found under ' + packedRoot + ' is at the top level, so the walk never recursed and '
        + 'the zero-hit assertion above only covered one directory. The bundle has always had nested '
        + 'directories (`stylesheets/`, `translations/`, `src/`)');

    console.log('packed tree: ' + files.length + ' file(s) under ' + packedRoot
        + ', 0 of them a `*.spec.ts`');
});

test('T-04 DoD 3: the manifest records no `\\.spec\\.ts$` line', () => {
    assert.equal(existsSync(manifestPath), true,
        'no manifest at ' + manifestPath + '; it is generated by '
        + '`node compatibility/build/build-standalone.mjs`');
    const text = readFileSync(manifestPath, 'utf8');
    const { header, entries } = readManifest(text);

    assert.notEqual(entries.size, 0,
        'compatibility/dist-manifest.sha256 carries no `<sha256>  <path>` line at all, so "no spec.ts '
        + 'line in it" would be true for the empty reason. The manifest is the reviewable record of what '
        + 'was packed - regenerate it with `node compatibility/build/build-standalone.mjs`');

    const paths = [...entries.keys()];
    const offenders = paths.filter((path) => SOURCE_ONLY_TEST.test(path));
    assert.deepEqual(offenders, [],
        'compatibility/dist-manifest.sha256 still records ' + offenders.length + ' `*.spec.ts` file(s): '
        + offenders.join(', ') + '. DoD 3 is `Select-String -Path compatibility/dist-manifest.sha256 '
        + '-Pattern \'\\.spec\\.ts$\'` with no hit; this is the same grep over the same file. The record '
        + 'and the tree have to lose those four lines together, or the next `verify-dist-manifest.mjs` '
        + 'run calls the cleaned tree "missing" four files');

    assert.notEqual(header.get('packed-files'), undefined,
        'compatibility/dist-manifest.sha256 has no `packed-files` header line, so the count this task '
        + 'moves by four cannot be read at all');

    console.log('manifest: ' + entries.size + ' hash line(s), 0 with a `*.spec.ts` path'
        + ' (packed-files says ' + header.get('packed-files') + ')');
});

test('T-04 DoD 1,3,4: the manifest describes exactly this tree, and verify-dist-manifest.mjs exits 0', () => {
    const files = readPackedTree();
    const text = readFileSync(manifestPath, 'utf8');
    const { header, entries } = readManifest(text);
    const recorded = [...entries.keys()].sort();

    // The count, derived three ways instead of written down. This is DoD 3's `packed-files` half with the
    // DoD's own literal taken out: the header, the hash lines and the disk must be one number, and it is
    // whatever the bundle happens to hold today.
    assert.equal(Number(header.get('packed-files')), entries.size,
        'the manifest header says packed-files ' + header.get('packed-files') + ' but it carries '
        + entries.size + ' hash line(s). A count that disagrees with its own list is a manifest that '
        + 'describes no bundle - every later "the number moved" reading starts here');
    assert.equal(entries.size, files.length,
        'the manifest records ' + entries.size + ' file(s) and the packed tree holds ' + files.length
        + '. One of the two is stale: rebuild with `node compatibility/build/build-standalone.mjs`, or '
        + 'find out who changed the tree without regenerating the manifest');

    // Same file set, path by path. "The manifest has no spec.ts line" is only about this bundle if the
    // manifest's list is this tree's list - a stale manifest that lost the four lines would satisfy the
    // previous test while the tree still carried them, and this assertion is what makes that impossible.
    assert.deepEqual(recorded, files,
        'the manifest\'s file list and the packed tree are not the same set of paths. Missing from the '
        + 'manifest: ' + recorded.filter((path) => !files.includes(path)).slice(0, 10).join(', ')
        + ' | extra in the tree: ' + files.filter((path) => !recorded.includes(path)).slice(0, 10).join(', '));

    // DoD 4, the command itself. Its three input paths can be moved by environment variables
    // (`qa/T-03/case-19` and `qa/T-08` use that to run it against throwaway fixtures); they are removed
    // here so a stray variable in the caller's shell cannot point this run at another manifest and hand
    // back a green for a bundle that is not this one.
    assert.equal(existsSync(verifyScript), true, 'no verifier at ' + verifyScript);
    const env = { ...process.env };
    delete env.VERIFY_DIST_MANIFEST;
    delete env.VERIFY_DIST_MANIFEST_TARGET;
    delete env.VERIFY_DIST_MANIFEST_UPSTREAM;
    const run = spawnSync(process.execPath, [verifyScript], {
        cwd: repoRoot,
        encoding: 'utf8',
        env,
        timeout: 180000,
    });
    assert.equal(run.error, undefined,
        'could not run ' + verifyScript + ': ' + String(run.error)
        + ' | stdout: ' + (run.stdout ?? '') + ' | stderr: ' + (run.stderr ?? ''));

    assert.equal(run.status, 0,
        'node compatibility/build/verify-dist-manifest.mjs exited ' + run.status + ', and DoD 4 is exit '
        + '0. Its output, which names the files that disagree:' + '\n' + (run.stdout ?? '')
        + (run.stderr ?? ''));

    // The verifier's own success line is cross-checked against the number derived here: a run that
    // checked a different directory would still exit 0, and this is what notices.
    const okLine = /^verify-dist-manifest: OK - (\d+) file\(s\) match the manifest$/m.exec(run.stdout ?? '');
    assert.notEqual(okLine, null,
        'verify-dist-manifest.mjs exited 0 but printed no "OK - <n> file(s) match the manifest" line, so '
        + 'there is nothing saying what it checked. Its output was:' + '\n' + (run.stdout ?? ''));
    assert.equal(Number(okLine[1]), files.length,
        'the verifier says it matched ' + okLine[1] + ' file(s) while this case walked ' + files.length
        + ' file(s) in the packed tree - it is not describing the same bundle');

    console.log('verify-dist-manifest.mjs: ' + okLine[0] + ' (derived from the tree: '
        + files.length + ', hash lines: ' + entries.size + ', header: ' + header.get('packed-files') + ')');
});
