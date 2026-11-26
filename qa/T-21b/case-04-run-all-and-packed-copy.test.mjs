// QA case T-21-4 (plan `M2-plan.md`, line 32).
// Traceability: T-21 DoD item 5 — "`run-all` is green" — plus the trap the evidence recorded:
// `T-21-fontsize.md` §5 has the run go red once because the stylesheet had been edited but not
// repacked, and `qa/T-02/dist-layout.test.mjs` was the case that said so.
//
// What this proves, in one line: the copy of the overlay that ships inside the HAP is byte-for-byte the
// overlay in the repository, and the shared runner still has the two properties that make its green
// total mean something — it discovers every folder under `qa/`, and it counts a suite that registered
// no assertion as a failure.
//
// **This case does not run the runner, and that is deliberate.** An earlier version of it did, and it
// took a full `run-all` from ~13 s to ~70 s: every `run-all` then contained another `run-all`, and each
// case added to the suite made the next run longer by a whole run. `qa/gaps.md` G6 already forbids
// exactly that shape — no build, no device install, no minute-scale external command inside the shared
// suite — and a runner that spawns the runner is the same mistake with a shorter name. "`run-all` is
// green" is the PM's closing step, run once on a still tree; the suite's job is to keep the conditions
// that green depends on. The two conditions below are what a green total actually rests on: a folder
// nobody's glob reaches does not fail, it just is not there, and a suite that asserts nothing exits 0.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, '..', '..');

const OVERLAY_DIR = join(repoRoot, 'compatibility', 'overlay', 'standalone');
const PACKED_DIR = join(repoRoot, 'entry', 'src', 'main', 'resources', 'rawfile', 'standalone', 'overlay');
const PS1_RUNNER = join(repoRoot, 'qa', 'run-all.ps1');
const SH_RUNNER = join(repoRoot, 'qa', 'run-all.sh');

/** The case-file suffix both runners glob for. A case named anything else simply never runs. */
const CASE_SUFFIX = '.test.mjs';

/** The folders this round of QA added; every one of them has to be reachable by the runner's glob. */
const THIS_ROUND = ['T-05b', 'T-07b', 'T-21b', 'T-22b'];

function sha256(path) {
    return createHash('sha256').update(readFileSync(path)).digest('hex');
}

function fileNames(dir) {
    assert.ok(existsSync(dir) && statSync(dir).isDirectory(), 'not a directory: ' + dir);
    return readdirSync(dir).filter((name) => statSync(join(dir, name)).isFile()).sort();
}

/** Every file under `dir`, recursively, as repository-relative paths with forward slashes. */
function walk(dir) {
    const out = [];
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const path = join(dir, entry.name);
        if (entry.isDirectory()) {
            out.push(...walk(path));
        } else if (entry.isFile()) {
            out.push(relative(repoRoot, path).replace(/\\/g, '/'));
        }
    }
    return out;
}

test('DoD 5: every file of the overlay is packed byte-for-byte, so the device got the repository bytes', () => {
    const source = fileNames(OVERLAY_DIR);
    assert.ok(source.length > 0, 'the overlay directory is empty: ' + OVERLAY_DIR);

    const packed = fileNames(PACKED_DIR);
    assert.deepEqual(packed, source,
        'the packed overlay must hold exactly the overlay files; a missing one means the last build ' +
        'predates the edit, which is how T-21-fontsize.md §5 recorded a green run that proved less than ' +
        'it looked');

    for (const name of source) {
        assert.equal(sha256(join(PACKED_DIR, name)), sha256(join(OVERLAY_DIR, name)),
            name + ' in the HAP is not the file in the repository: the stylesheet was edited but not ' +
            'repacked, so every green run after that edit is about bytes the device never loaded');
    }
});

test('DoD 5: the base font-size line itself is packed, not just present in the source tree', () => {
    const packedPath = join(PACKED_DIR, '50-mobile-layout.css');
    assert.ok(existsSync(packedPath), 'the packed stylesheet is missing: ' + packedPath);
    const packed = readFileSync(packedPath, 'utf8');
    assert.equal(packed.includes('max(var(--main-font-size, 16px), 15px)'), true,
        'the HAP carries a stylesheet without the T-21 line, so the fix is not on the device at all');
});

test('DoD 5: both shared runners glob every *.test.mjs under qa/, so no folder can be silently left out', () => {
    assert.ok(existsSync(PS1_RUNNER), 'the Windows runner is missing: ' + PS1_RUNNER);
    assert.ok(existsSync(SH_RUNNER), 'the POSIX runner is missing: ' + SH_RUNNER);

    const ps1 = readFileSync(PS1_RUNNER, 'utf8');
    assert.match(ps1, /Get-ChildItem\s+-Path\s+'qa'\s+-Recurse\s+-File\s+-Filter\s+'\*\.test\.mjs'/,
        'the Windows runner must glob every *.test.mjs under qa/. Without that, a new task folder is not ' +
        'run at all — and it does not fail either, which is the silent half');

    const sh = readFileSync(SH_RUNNER, 'utf8');
    assert.match(sh, /find qa -name '\*\.test\.mjs' -type f/,
        'the POSIX runner must glob the same set; the two are supposed to report the same counts ' +
        '(qa/gaps.md G5 keeps them reconciled by hand)');
});

test('DoD 5: every case this round added is named so the runner finds it', () => {
    // The other half of "the glob reaches it": a case file whose name does not end in `.test.mjs` is
    // invisible to both runners and exits nothing, so it can never be red.
    const found = [];
    for (const folder of THIS_ROUND) {
        const dir = join(repoRoot, 'qa', folder);
        assert.ok(existsSync(dir), 'this round should have left a folder at qa/' + folder);
        const files = fileNames(dir);
        assert.ok(files.length > 0, 'qa/' + folder + ' holds no file');
        for (const name of files) {
            assert.equal(name.endsWith(CASE_SUFFIX), true,
                'qa/' + folder + '/' + name + ' does not end in «' + CASE_SUFFIX + '», so neither runner ' +
                'globs it: it would never run and never fail');
            found.push('qa/' + folder + '/' + name);
        }
    }
    assert.ok(found.length >= THIS_ROUND.length,
        'expected at least one case per folder this round added, found ' + found.length);

    // And the paths really are where the globs look: everything below qa/ that ends in the suffix.
    const onDisk = walk(join(repoRoot, 'qa')).filter((path) => path.endsWith(CASE_SUFFIX));
    for (const path of found) {
        assert.equal(onDisk.includes(path), true,
            'the runner globs `qa/**/*' + CASE_SUFFIX + '`; ' + path + ' is not in that set');
    }
});

test('DoD 5: the runner still counts a suite that registered no assertion as a failure', () => {
    // The guard this asserts is the reason a green total is worth reading: a suite whose cases were
    // all skipped, or whose file registered nothing, exits 0 while proving nothing. Both runners say
    // so out loud and count it.
    for (const [path, shell] of [[PS1_RUNNER, 'Windows'], [SH_RUNNER, 'POSIX']]) {
        const text = readFileSync(path, 'utf8');
        assert.match(text, /no assertion ran in this suite/,
            'the ' + shell + ' runner must treat "a suite with no assertion" as a failure; without it a ' +
            'case that silently does nothing counts as one that passed');
        assert.match(text, /\$failed\+\+|failed\s*=\s*\$\(\(failed\s*\+\s*1\)\)/,
            'the ' + shell + ' runner must have a failure counter for that guard to raise; the message ' +
            'alone would print and pass');
    }
});
