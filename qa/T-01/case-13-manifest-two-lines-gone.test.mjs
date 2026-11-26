// QA case C-13 — task T-01, DoD item 8 ("清单与包一致"), wording in
// `docs/tasks/tasks.md` T-01's DoD section (v4).
// Traceability: T-01 DoD item 8.
// Proves: `compatibility/dist-manifest.sha256` no longer names the two overlay files the biometric
//   lock shipped in (`80-auth-gate.js`, `81-auth-gate.css`), while the file is still the record it
//   was - the comment header, the `upstream-*` fields, and a `packed-files` count that equals the
//   number of hash lines under it - so "the manifest is empty", "the manifest lost its header" and
//   "the manifest is a stub with the two lines cut out" all fail this case instead of passing it.
//
// DoD 8 has two halves, and they are two `test()` blocks on purpose.
//   1. No line of the manifest names either file. This half is the subject of the case and it
//      stands on its own: it reads one text file and needs no build, no bundle, no git, no child
//      process. A red here is a red about the manifest and about nothing else.
//   2. `node compatibility/build/verify-dist-manifest.mjs` exits 0. It is here because the DoD
//      says "清单与包一致" - a manifest that stopped naming two files is still no evidence about
//      what is in `rawfile/standalone/`. If a stale bundle still holds `overlay/80-auth-gate.js`,
//      the manifest cannot see it but the packed tree check names it as `unexpected: ...`.
//
// Why the entry count is NOT the assertion. DoD 8 says the two lines are gone; it does not say
// "the manifest has 2 561 entries". The count is `packed-files`, it moves the moment anything else
// is packed, and a case pinned to 2561 would go red the first time an unrelated file is added
// while the deletion it is meant to police stays exactly as correct. `qa/T-03/case-17` already owns
// the arithmetic half (baseline read from the tag, delta compared), so this case asserts the SHAPE
// instead: `packed-files` is a positive number, it equals the number of hash lines, and the two
// names appear nowhere.
//
// Non-vacuity evidence, both halves:
//   * The pre-change manifest names both files, so half 1 is red before the deletion. Read it with
//     `git show 2ed2ef9:compatibility/dist-manifest.sha256` (the state T-01's task row names under
//     `Inputs`); the two lines it prints are
//       5b108139...  overlay/80-auth-gate.js
//       99d343d4...  overlay/81-auth-gate.css
//     and its header says `packed-files 2563`. The red run in this case's report was made against
//     exactly that file, in a throwaway tree, through `QA_REPO_ROOT` (below) - not by editing the
//     repository.
//   * Half 1 could also be "red forever" or "green forever" by accident - a parser that reads no
//     hash lines would find no path naming anything. So the third test feeds the same detector a
//     fabricated manifest line that does carry `overlay/80-auth-gate.js` and requires it to be
//     flagged: the assertion is sensitive to the name it forbids, not just to the absence of files.
//     The same test block also requires `overlay/40-bridge-kit.js` - the sibling overlay this task
//     keeps - to be among the paths the parse really found.
//
// `QA_REPO_ROOT` exists for exactly one purpose: pointing the case at a throwaway copy so the
// "this check can fail" proof can be run without writing in the repository. Unset - which is how it
// runs in the suite and how it ran for this report - it is always the real tree resolved from this
// file's own location. The override does not weaken anything: every assertion below reads whatever
// root it is given and is red or green on that root's own content.
//
// Read-only: one manifest read, one `node` child process (the repository's own check, never a
// build), nothing written, no temporary folder, no network, no device.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
/** The repository root this file sits in: `qa/T-01/` -> two levels up. */
const repoRoot = resolve(here, '..', '..');

/** True only when the report's red run points this case at a throwaway tree. */
const overridden = (process.env.QA_REPO_ROOT ?? '') !== '';
const root = overridden ? resolve(process.env.QA_REPO_ROOT) : repoRoot;

/** The three paths DoD 8 is about, relative to the root. */
const MANIFEST = 'compatibility/dist-manifest.sha256';
const VERIFY_SCRIPT = 'compatibility/build/verify-dist-manifest.mjs';
const BUNDLE = 'entry/src/main/resources/rawfile/standalone';

const manifestPath = join(root, ...MANIFEST.split('/'));
const verifyScriptPath = join(root, ...VERIFY_SCRIPT.split('/'));
const bundleDir = join(root, ...BUNDLE.split('/'));

/**
 * The two names DoD 8 says are gone. They are the file names as the manifest writes them - under
 * `overlay/` in the bundle - and they are matched as substrings of a line, so `overlay/80-auth-gate.js`
 * is caught by the first one and a line that merely comments about either file is caught as well.
 */
const GONE = ['80-auth-gate', '81-auth-gate'];

/**
 * The overlay that survived this task. It is not what DoD 8 asks about: it is the proof that the
 * parse below really did read `overlay/` entries out of the manifest, so "no path names
 * 80-auth-gate" cannot be true merely because no path was read.
 */
const ANCHOR = 'overlay/40-bridge-kit.js';

/**
 * The header fields the generated record carries. Each must still be here with a value: they are
 * what makes the file a manifest of a build (`upstream-version`, `upstream-source`, the pinned
 * `upstream-inputs`, the two counts, the packed target) and not a list of hashes with no claim
 * attached to them.
 */
const HEADER_FIELDS = [
    'upstream-version',
    'upstream-source',
    'upstream-inputs',
    'packed-files',
    'packed-bytes',
    'target'
];

/** One `<sha256>  <path>` line - the same expression `verify-dist-manifest.mjs` uses. */
const HASH_LINE = /^([0-9a-f]{64}) {2}(.+)$/;

/**
 * The manifest, read as the two kinds of line it has: `#` comments, `field value` header lines, and
 * `<sha256>  <path>` hash lines. This mirrors `verify-dist-manifest.mjs`'s own reader, so a green
 * here is about the same reading of the file that a green there is.
 *
 * A UTF-8 byte-order mark is stripped first: the file is generated by the build without one, but a
 * copy made by a tool that adds one would otherwise turn the first comment line into a line that is
 * "neither a comment nor a field", and this case would report a broken header that is not broken.
 */
function parseManifest(text) {
    const lines = text.replace(/^\uFEFF/, '').split(/\r?\n/);
    const comments = [];
    const fields = new Map();
    const paths = [];
    for (const line of lines) {
        if (line.length === 0) {
            continue;
        }
        if (line.startsWith('#')) {
            comments.push(line);
            continue;
        }
        const hash = HASH_LINE.exec(line);
        if (hash !== null) {
            paths.push(hash[2]);
            continue;
        }
        const field = /^(\S+) (.+)$/.exec(line);
        if (field !== null) {
            fields.set(field[1], field[2]);
        }
    }
    return { comments, fields, paths, lines };
}

/** The manifest's non-empty lines that contain any of `names` - what "the manifest names it" means. */
function namingLines(text, names) {
    return text.replace(/^\uFEFF/, '')
        .split(/\r?\n/)
        .filter((line) => names.some((name) => line.includes(name)))
        .map((line) => line.trim());
}

/** The manifest as text, with the message a missing file deserves. */
function readManifest() {
    assert.equal(existsSync(manifestPath), true,
        'no manifest at ' + manifestPath + '; it is generated by '
        + '`node compatibility/build/build-standalone.mjs` and it is the record this DoD is about');
    assert.equal(statSync(manifestPath).isFile(), true,
        'the manifest path is not a regular file: ' + manifestPath);
    const text = readFileSync(manifestPath, 'utf8');
    assert.ok(text.length > 0,
        'the manifest at ' + manifestPath + ' is empty. An empty file names neither of DoD 8\'s two '
        + 'files, which would make the absence below free: this DoD asks for a rebuilt manifest, '
        + 'not for a deleted one');
    return text;
}

test('T-01 DoD 8: the manifest is still the record it was, not an empty or stubbed file', () => {
    const text = readManifest();
    const parsed = parseManifest(text);

    // The comment header. Three lines is what the generator writes and what this case saw on
    // 2026-11-25; "at least three" is deliberate - a fourth comment explaining a past change is not
    // a defect, a missing header is.
    assert.ok(parsed.comments.length >= 3,
        'the manifest lost its comment header: found ' + parsed.comments.length + ' comment line(s), '
        + 'the generated file carries three. Header: ' + JSON.stringify(parsed.comments));
    assert.ok(parsed.comments.some((line) => line.includes('build-standalone.mjs')),
        'no comment line says which program generates this file. The manifest is the record of a '
        + 'build and may only be rewritten by the build (T-01, the note above the task row); a '
        + 'header that stopped saying so is the "edited by hand" shape. Header: '
        + JSON.stringify(parsed.comments));

    // The header fields, each with a value.
    for (const name of HEADER_FIELDS) {
        const value = parsed.fields.get(name);
        assert.notEqual(value, undefined,
            'the manifest header has no "' + name + '" line. Header fields found: '
            + JSON.stringify([...parsed.fields.keys()]));
        assert.ok(String(value).trim().length > 0,
            'the manifest header line "' + name + '" has no value: ' + JSON.stringify(value));
    }

    // The two counts: numbers, and the file count agrees with the list under it. This is the
    // self-consistency half of "the manifest looks like itself"; the number itself is not pinned
    // (see the header comment), only the agreement between the header and the hash lines.
    for (const name of ['packed-files', 'packed-bytes']) {
        const value = parsed.fields.get(name);
        assert.match(value, /^\d+$/,
            '"' + name + '" is not a number: ' + JSON.stringify(value));
        assert.ok(Number(value) > 0,
            '"' + name + '" is ' + value + '; a bundle with nothing in it is not this bundle');
    }
    assert.equal(parsed.paths.length, Number(parsed.fields.get('packed-files')),
        'the header says packed-files ' + parsed.fields.get('packed-files') + ' but the manifest '
        + 'carries ' + parsed.paths.length + ' hash line(s); the count and the list have to describe '
        + 'the same set of bytes, or every later comparison of this file is comparing a lie');

    // The header names the directory the hashes are relative to. Without that, "the manifest and
    // the bundle agree" has no subject.
    assert.ok(String(parsed.fields.get('target')).includes('rawfile/standalone'),
        'the header\'s "target" line does not name the packed bundle: '
        + JSON.stringify(parsed.fields.get('target')));

    console.log('# T-01 DoD 8: ' + MANIFEST + ' under ' + root + ': ' + parsed.comments.length
        + ' comment line(s), ' + parsed.fields.size + ' header field(s), ' + parsed.paths.length
        + ' hash line(s), packed-files ' + parsed.fields.get('packed-files')
        + ', packed-bytes ' + parsed.fields.get('packed-bytes'));
});

test('T-01 DoD 8: no line of the manifest names 80-auth-gate or 81-auth-gate', () => {
    const text = readManifest();
    const parsed = parseManifest(text);

    // The parse has to have seen the packed tree at all before "it names neither file" means
    // anything. Two independent proofs of that: hash lines were read, and a sibling overlay this
    // task keeps is among them.
    assert.ok(parsed.paths.length > 0,
        'the manifest parsed to zero hash lines, so "it names neither 80-auth-gate nor '
        + '81-auth-gate" would be true of any file with nothing in it');
    assert.ok(parsed.paths.includes(ANCHOR),
        'the parse did not find ' + ANCHOR + ', an overlay this task keeps, among the manifest\'s '
        + parsed.paths.length + ' packed path(s) - so an absence below would be an absence of '
        + 'overlay entries in general and not of the two the lock shipped in. Overlay entries found: '
        + JSON.stringify(parsed.paths.filter((path) => path.startsWith('overlay/'))));

    // One assertion per name, so a failure says which of the two is still recorded and on what line.
    for (const name of GONE) {
        const offending = namingLines(text, [name]);
        assert.deepEqual(offending, [],
            'compatibility/dist-manifest.sha256 still names "' + name + '" (T-01 DoD item 8, and '
            + 'the file was deleted by this task). These line(s) of ' + manifestPath + ' carry it:\n  '
            + offending.join('\n  ') + '\nThe manifest is a build product: the fix is to rebuild '
            + '(`node compatibility/build/build-hap.mjs`), never to delete the line by hand');
    }

    // And the same claim over the paths the parse really produced, not only over the raw text: a
    // path that stops being named is a hash line that stops existing, and that is what the packed
    // tree check reads next.
    for (const name of GONE) {
        const namedPaths = parsed.paths.filter((path) => path.includes(name));
        assert.deepEqual(namedPaths, [],
            'the manifest still lists packed path(s) naming "' + name + '": '
            + JSON.stringify(namedPaths));
    }

    const overlayPaths = parsed.paths.filter((path) => path.startsWith('overlay/'));
    console.log('# T-01 DoD 8: ' + parsed.paths.length + ' packed path(s), ' + overlayPaths.length
        + ' under overlay/, 0 naming either of ' + JSON.stringify(GONE));
});

test('T-01 DoD 8: the detector itself is sensitive - a fabricated line naming the file is caught', () => {
    // Without this test the two absences above are only as good as the parse behind them. Here the
    // same two helpers are fed a manifest that names the file, in the exact shape the pre-change
    // manifest had it (`<sha256>  overlay/80-auth-gate.js`), and must report it.
    const digestA = 'a'.repeat(64);
    const digestB = 'b'.repeat(64);
    const fabricated = [
        '# synthetic manifest written by qa/T-01/case-13-manifest-two-lines-gone.test.mjs',
        'upstream-version 0.107.0',
        'packed-files 2',
        digestA + '  overlay/80-auth-gate.js',
        digestB + '  ' + ANCHOR
    ].join('\n') + '\n';

    const parsed = parseManifest(fabricated);
    assert.ok(parsed.paths.includes('overlay/80-auth-gate.js'),
        'the parser did not read the fabricated "overlay/80-auth-gate.js" hash line back, so it could '
        + 'not have found that name in the real manifest either. Paths read: '
        + JSON.stringify(parsed.paths));
    assert.equal(parsed.paths.length, 2,
        'the fabricated manifest has two hash lines; the parser read ' + parsed.paths.length);

    const caught = namingLines(fabricated, ['80-auth-gate']);
    assert.deepEqual(caught, [digestA + '  overlay/80-auth-gate.js'],
        'the "does the manifest name it" detector returned ' + JSON.stringify(caught)
        + ' for a manifest that plainly carries overlay/80-auth-gate.js');

    // The second name has to be caught too, and the two are different strings - a detector written
    // around "80-" would pass for 81 and this case would only be half a check.
    const caughtCss = namingLines(fabricated.replace('overlay/80-auth-gate.js', 'overlay/81-auth-gate.css'),
        ['81-auth-gate']);
    assert.equal(caughtCss.length, 1,
        'the detector did not catch "81-auth-gate" in a line that carries it: '
        + JSON.stringify(caughtCss));

    console.log('# T-01 DoD 8: fabricated line with overlay/80-auth-gate.js -> flagged; same for '
        + 'overlay/81-auth-gate.css');
});

test('T-01 DoD 8: verify-dist-manifest.mjs exits 0, and its file count is the manifest\'s own', () => {
    // QA's red run points QA_REPO_ROOT at a throwaway tree that holds the old manifest and nothing
    // else; there is no build script there, so this half cannot run in that invocation and says so.
    // It is not reachable in the suite: the default root is this file's own repository.
    if (!existsSync(verifyScriptPath)) {
        assert.equal(overridden, true,
            'the repository has no ' + VERIFY_SCRIPT + ' at ' + verifyScriptPath
            + ', and T-01 DoD item 8 names that command as the check of "清单与包一致"');
        console.log('# T-01 DoD 8: ' + verifyScriptPath + ' is not in this fixture tree, so the '
            + 'exit-code half was not run in this invocation (QA_REPO_ROOT=' + root + ')');
        return;
    }
    assert.equal(existsSync(bundleDir), true,
        'no packed bundle at ' + bundleDir + '. DoD 8 compares the manifest with the bundle, and '
        + 'this is the qa/gaps.md G31 red on a checkout that has never been built - the fix is '
        + '`node compatibility/build/build-hap.mjs`, and this case is not allowed to skip');
    assert.equal(statSync(bundleDir).isDirectory(), true,
        'the packed bundle path is not a directory: ' + bundleDir);

    const child = spawnSync(process.execPath, [verifyScriptPath],
        { cwd: root, encoding: 'utf8' });
    assert.equal(child.error, undefined, 'node could not be started: ' + String(child.error));
    const output = (child.stdout ?? '') + (child.stderr ?? '');

    assert.equal(child.status, 0,
        'node compatibility/build/verify-dist-manifest.mjs exited ' + child.status + ' on '
        + root + '. DoD 8 requires exit 0: the manifest and rawfile/standalone/ have to describe '
        + 'each other, and a manifest regenerated without the two overlay files over a bundle that '
        + 'still holds them is exactly the mismatch this check names:\n' + output.slice(0, 3000));

    // The success line carries the number of files it matched. Asserting it against the manifest's
    // own `packed-files` ties the two halves of this case together without pinning 2561 anywhere.
    const ok = /verify-dist-manifest: OK - (\d+) file\(s\) match the manifest/.exec(output);
    assert.notEqual(ok, null,
        'the run exited 0 but did not print the "OK - N file(s) match the manifest" line:\n'
        + output.slice(0, 3000));

    const verifiedCount = Number(ok[1]);
    const parsed = parseManifest(readManifest());
    assert.equal(verifiedCount, parsed.paths.length,
        'verify-dist-manifest.mjs matched ' + verifiedCount + ' file(s) but the manifest under it '
        + 'carries ' + parsed.paths.length + ' hash line(s)');
    assert.equal(verifiedCount, Number(parsed.fields.get('packed-files')),
        'verify-dist-manifest.mjs matched ' + verifiedCount + ' file(s) but the manifest\'s '
        + 'packed-files says ' + parsed.fields.get('packed-files'));

    console.log('# T-01 DoD 8: verify-dist-manifest.mjs exit ' + child.status + ' on ' + root
        + ', ' + verifiedCount + ' file(s) matched, no line naming 80-auth-gate or 81-auth-gate');
});
