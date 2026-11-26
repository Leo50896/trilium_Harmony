// Task: T-07 - the line-ending policy lands in the repository (`.gitattributes` + `.gitignore`).
// Traceability: T-07 DoD 4 - "after `T-03` has run a build, `git status --short` is still clean".
//   Supporting evidence: `docs/evidence/M0/rebuild.txt` (two builds of one checkout, captured by hand),
//   `qa/gaps.md` G6 (the suite never runs a build), G31 (on a clean checkout the build products this
//   case talks about do not exist yet).
// It proves: a build of this repository leaves the checkout describing the same tree it started from.
//   That is the whole point of the ignore rules and the LF policy together (ADR 0006, option A): a
//   machine that has built must not differ from one that has not, or every rebuild shows up as
//   somebody's uncommitted work.
//
// Why this case reads evidence instead of building. A build is minutes long, takes the network on a
//   clean checkout (G28), and G6 forbids the shared suite from running one - a suite that builds is a
//   suite nobody runs. So the build's having happened is read from `docs/evidence/M0/rebuild.txt`,
//   which is committed, and the *state it left behind* is asked of `git` in this working tree, right
//   now. Both halves are needed: evidence alone says a build was run on some other day.
//
// What "clean" can mean while a round of agents is running, and why the literal answer is not one of
//   them. Other QA agents write `qa/<task-id>/case-*.test.mjs` beside this file, and those files stay
//   untracked until the product manager commits them. An untracked case file of a colleague is not a
//   build's doing, so asserting "`git status --short` prints nothing at all" would go red for a reason
//   that has nothing to do with T-07 - a false red is not evidence. So the emptiness is asserted where
//   a build can actually put it:
//     A. no tracked file is modified in the worktree (`git diff --quiet`) - a build that rewrote
//        `compatibility/dist-manifest.sha256` or anything under the overlay shows up here;
//     B. no line of `git status` names a build product, whatever its index state;
//     C. no untracked path outside `qa/` - a build's leftovers are untracked directories.
//   The whole `git status --short` is printed either way, so a reader sees the literal state too.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, '..', '..');

const REBUILD_EVIDENCE = 'docs/evidence/M0/rebuild.txt';
const REBUILD_PATH = join(repoRoot, 'docs', 'evidence', 'M0', 'rebuild.txt');

/**
 * The paths a build writes in this repository, each with the rule that keeps it out of git.
 *
 * Named one by one rather than as "anything git shows": the point of DoD 4 is these products
 * specifically, and a name here is what makes a red message say which one leaked.
 */
const BUILD_PRODUCTS = [
    { needle: '05-tokens.css', why: "T-03's overlay build generates it from compatibility/spec/tokens.json" },
    { needle: 'rawfile/standalone/', why: 'T-03\'s build puts the packed web bundle there' },
    { needle: 'dist-manifest.sha256', why: 'every build rewrites the packed-file manifest' },
    { needle: 'entry/.test/', why: "T-09's device-test build writes hvigor output there (CRD 0009)" },
    { needle: 'entry/build/', why: 'hvigor writes the HAP and its intermediates there' },
    { needle: '.hvigor/', why: 'hvigor keeps its own cache there' },
    { needle: '.hap', why: 'the signed package is a product, never a source file' }
];

function git(args) {
    const child = spawnSync('git', args, { cwd: repoRoot, encoding: 'utf8' });
    assert.equal(child.error, undefined,
        'git could not be started (' + String(child.error) + '); this case needs it on PATH');
    return {
        status: child.status,
        stdout: (child.stdout ?? '').trim(),
        stderr: (child.stderr ?? '').trim()
    };
}

/**
 * The status lines that mean a build left something behind, as a plain function of the status text
 * so the same detector can be run over synthetic text (test 3) and over the real tree (test 2).
 *
 * A `??` line under `qa/` is the running round's own uncommitted case files: allowed, and the only
 * allowed class. Everything else - a modified tracked file, a build product by name, an untracked
 * path anywhere else - is residue.
 */
function buildResidue(statusText) {
    const found = [];
    for (const rawLine of statusText.split(/\r?\n/)) {
        const line = rawLine.trimEnd();
        if (line === '') continue;
        const code = line.slice(0, 2);
        const path = line.slice(3).trim().replace(/\\/g, '/');
        const product = BUILD_PRODUCTS.find((entry) => path.includes(entry.needle));
        if (product) {
            found.push({ path, code, why: product.why });
            continue;
        }
        if (code !== '??') {
            found.push({ path, code, why: 'a tracked file differs from HEAD; a build must not change a tracked file' });
            continue;
        }
        if (!path.startsWith('qa/')) {
            found.push({ path, code, why: 'an untracked path outside qa/: a build writes untracked directories' });
        }
    }
    return found;
}

function renderResidue(residue) {
    return residue.map((entry) => '  ' + entry.code + ' ' + entry.path + ' - ' + entry.why).join('\n');
}

test('DoD 4: docs/evidence/M0/rebuild.txt shows the build really ran, twice', () => {
    assert.equal(existsSync(REBUILD_PATH), true,
        REBUILD_EVIDENCE + ' does not exist. It is how this case knows a build was run at all (G6: the '
        + 'suite never runs one), so without it there is no evidence for DoD 4 and this case must not '
        + 'pass on the working tree alone');

    const text = readFileSync(REBUILD_PATH, 'utf8');
    const lines = text.split(/\r?\n/);

    assert.match(lines[0] ?? '', /^# command: node compatibility\/build\/build-hap\.mjs$/,
        REBUILD_EVIDENCE + ' must open with the command it captured, so a reader can re-run it; it opens '
        + 'with ' + JSON.stringify(lines[0] ?? ''));
    assert.match(lines[1] ?? '', /^# at: \d{4}-\d{2}-\d{2}/,
        REBUILD_EVIDENCE + ' must record when the build ran (line 2); it reads ' + JSON.stringify(lines[1] ?? ''));
    assert.match(lines[2] ?? '', /^# git: [0-9a-f]{40}$/,
        REBUILD_EVIDENCE + ' must record the commit it was captured on (line 3); it reads '
        + JSON.stringify(lines[2] ?? ''));

    const markers = lines
        .map((line, index) => ({ line: line.trim(), index }))
        .filter((entry) => /^===== build \d+ =====$/.test(entry.line));
    assert.deepEqual(markers.map((entry) => entry.line), ['===== build 1 =====', '===== build 2 ====='],
        'the evidence must hold two builds of one checkout in the order they ran; it holds '
        + JSON.stringify(markers.map((entry) => entry.line)));

    // Each section, from its marker to the next one (or the end), must carry that build's result.
    const sections = markers.map((marker, position) => ({
        name: marker.line,
        body: lines.slice(marker.index + 1, markers[position + 1]?.index ?? lines.length)
    }));

    for (const section of sections) {
        const body = section.body.join('\n');
        const hap = /^build-hap: HAP\s+(.+\.hap)$/m.exec(body);
        assert.ok(hap,
            section.name + ' of ' + REBUILD_EVIDENCE + ' has no `build-hap: HAP <path>` line, so it '
            + 'records no build that finished. A run that stopped earlier leaves a different shape');
        assert.match(hap[1].replace(/\\/g, '/'), /entry\/build\/default\/outputs\/default\/entry-default-signed\.hap$/,
            section.name + ' points at ' + JSON.stringify(hap[1]) + ', which is not the signed HAP this '
            + 'repository builds');

        const packedFiles = /^build-hap: packed-files (\d+)$/m.exec(body);
        const packedBytes = /^build-hap: packed-bytes (\d+)$/m.exec(body);
        const manifest = /^build-hap: manifest sha256 ([0-9a-f]{64})$/m.exec(body);
        assert.ok(packedFiles && packedBytes && manifest,
            section.name + ' must print packed-files, packed-bytes and a lowercase 64-digit manifest '
            + 'sha256 (T-05 DoD 5). Found: files=' + String(packedFiles?.[1]) + ' bytes='
            + String(packedBytes?.[1]) + ' sha256=' + String(manifest?.[1]));

        const packed = join(repoRoot, 'entry', 'build', 'default', 'outputs', 'default', 'entry-default-signed.hap');
        console.log(section.name + ': HAP ' + hap[1] + '; packed-files ' + packedFiles[1]
            + '; packed-bytes ' + packedBytes[1] + '; manifest ' + manifest[1]
            + '; HAP file on disk now: ' + (existsSync(packed) ? 'present' : 'absent (G31: gitignored, '
            + 'rebuilt on demand; the evidence is what proves the build ran, not this file)'));
    }
});

test('DoD 4: after that build the working tree carries no build residue', () => {
    const status = git(['status', '--short']);
    console.log('git status --short (whole tree, printed as evidence):\n'
        + (status.stdout === '' ? '(empty)' : status.stdout));

    // A. No tracked file is modified in the worktree. This is where a build that rewrote the manifest,
    //    the overlay or anything else under git's eye shows up first.
    const modified = git(['diff', '--quiet']);
    assert.equal(modified.status, 0,
        'a tracked file differs from the index, so the tree no longer describes what was committed:\n'
        + git(['diff', '--stat']).stdout + '\nA build must leave a tracked file alone (ADR 0006). If the '
        + 'file that moved is compatibility/dist-manifest.sha256, the checkout is describing an older '
        + 'packing than the one on disk: rebuild and commit it deliberately, or say why it moved');

    // B + C. Nothing in `git status` is a build product, and nothing untracked exists outside `qa/`
    //        (the running round's own case files are the one allowed class).
    const residue = buildResidue(status.stdout);
    assert.deepEqual(residue, [],
        'the tree a build left behind is not clean:\n' + renderResidue(residue)
        + '\nThe generated paths are ignored by .gitignore and the LF policy keeps checkouts identical '
        + '(.gitattributes); anything listed above means one of the two is not doing its job');

    // The index is read too, so a staged deletion of an ignore rule cannot hide: the two files DoD 1
    // and DoD 3 are about must still be in the index with the rules in them.
    for (const file of ['.gitattributes', '.gitignore']) {
        const tracked = git(['ls-files', '--error-unmatch', file]);
        assert.equal(tracked.status, 0,
            file + ' is not in the index (' + tracked.stderr + '). Both are policies a clone needs; an '
            + 'untracked policy file protects exactly one machine');
    }
});

test('the residue detector can fail: each way a build can dirty the tree is named, a QA case file is not', () => {
    // Synthetic status text, in the exact shape `git status --short` prints.
    const cases = [
        {
            name: 'a modified tracked manifest',
            text: ' M compatibility/dist-manifest.sha256',
            expect: 'compatibility/dist-manifest.sha256'
        },
        {
            name: "T-03's generated stylesheet, untracked",
            text: '?? compatibility/overlay/standalone/05-tokens.css',
            expect: 'compatibility/overlay/standalone/05-tokens.css'
        },
        {
            name: "T-09's device-test build directory",
            text: '?? entry/.test/default/cache',
            expect: 'entry/.test/default/cache'
        },
        {
            name: 'the HAP left in the tree',
            text: '?? entry/build/default/outputs/default/entry-default-signed.hap',
            expect: 'entry-default-signed.hap'
        },
        {
            name: 'an untracked stray file outside qa/',
            text: '?? notes.txt',
            expect: 'notes.txt'
        }
    ];

    for (const probe of cases) {
        const residue = buildResidue(probe.text);
        assert.equal(residue.length, 1,
            'the detector missed "' + probe.name + '": ' + JSON.stringify(probe.text) + ' produced '
            + JSON.stringify(residue) + '. A detector that only proves the tree is clean because it '
            + 'never looks is worth nothing');
        assert.ok(residue[0].path.includes(probe.expect),
            'the detector named ' + JSON.stringify(residue[0].path) + ' instead of ' + probe.expect);
    }

    // The one thing that must NOT be residue: another QA agent's case file, not yet committed.
    for (const allowed of [
        '?? qa/T-07/case-33-clean-after-build.test.mjs',
        '?? qa/T-01/case-05-absent-guard.test.mjs'
    ]) {
        assert.deepEqual(buildResidue(allowed), [],
            'the detector must let the running round\'s own case files through, otherwise it goes red for '
            + 'a colleague\'s work and stops being evidence: ' + allowed);
    }

    // And a two-line status mixing both: exactly one residue entry.
    const mixed = buildResidue([' M compatibility/dist-manifest.sha256', '?? qa/T-07/case-31-x.test.mjs'].join('\n'));
    assert.deepEqual(mixed.map((entry) => entry.path), ['compatibility/dist-manifest.sha256'],
        'a mixed status must report the dirt and not the case file: ' + JSON.stringify(mixed));

    // The same detector over a file written to a throwaway folder, to prove it reads status text the
    // way `git status --short` writes it (a trailing newline and CRLF endings included).
    const root = mkdtempSync(join(tmpdir(), 't07-status-'));
    try {
        mkdirSync(root, { recursive: true });
        const statusFile = join(root, 'status.txt');
        writeFileSync(statusFile, '?? qa/T-07/x.test.mjs\r\n M .gitattributes\r\n', 'utf8');
        const fromDisk = buildResidue(readFileSync(statusFile, 'utf8'));
        assert.deepEqual(fromDisk.map((entry) => entry.path), ['.gitattributes'],
            'a CRLF status text must parse the same way: ' + JSON.stringify(fromDisk));
    } finally {
        rmSync(root, { recursive: true, force: true });
    }
});
