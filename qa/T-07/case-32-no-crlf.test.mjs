// Task: T-07 - the line-ending policy lands in the repository (`.gitattributes` + `.gitignore`).
// Traceability: T-07 DoD 2 - "in the working tree, the text files under `compatibility/**`, `qa/**`,
//   `README*.md` and `entry/src/**` contain no `\r` (recursive scan; on red, print the first 10 paths
//   and the sentence `git add --renormalize .`)".
// It proves: the tree that is on disk right now carries LF only, in the four groups the DoD names.
//   `.gitattributes` is a promise about *future* checkouts; it does not rewrite one byte already on
//   disk, and once the policy is in force `git status` goes silent about a CRLF worktree file because
//   git considers CRLF and LF equal. So a byte scan of the working tree is the only check that can see
//   the state this DoD is about (ADR 0006, option A and its own-risk note 1).
//
// Related, not duplicated: `qa/T-07/line-endings.test.mjs` (the engineer's unit test) scans
//   `entry/src/**` for four extensions only (`.ets|.ts|.json|.json5`) and reads `.gitattributes` as a
//   map. This case takes the DoD's wording as written - every text file in the four groups, whatever
//   its extension - so a `.css` or an extension-less file under `entry/src` is covered here and is not
//   covered there. Where the two overlap they agree: both call a file with a NUL byte binary and skip
//   it, because neither the build nor the manifest normalises a binary file and a CR inside one is not
//   a line ending.
//
// What "a bare CR" means here. `\r\n` (CRLF) and a lone `\r` are both named, because both reach
//   `dist/` unchanged and both change `compatibility/dist-manifest.sha256` - ADR 0006 measured the two
//   as 143 + 124 = 267 extra bytes.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, '..', '..');

/**
 * The four groups DoD 2 names, and the floor each one must reach before a green run means anything.
 *
 * The floors are deliberately far below today's counts (31 / 174 / 2 / 2368 files) and above zero:
 * a walker that silently stopped walking would otherwise be green, which is the failure mode this
 * whole crew keeps re-learning. `entry/src` holds the built standalone bundle when a build has run and
 * does not on a clean checkout (G31), so its floor is low on purpose.
 */
const GROUPS = [
    { name: 'compatibility/**', dir: ['compatibility'], floor: 10 },
    { name: 'qa/**', dir: ['qa'], floor: 50 },
    { name: 'README*.md', readmeGlob: true, floor: 1 },
    { name: 'entry/src/**', dir: ['entry', 'src'], floor: 20 }
];

/** The sentence DoD 2 asks the red run to print, so whoever sees it knows what to type. */
const RENORMALIZE_HINT = 'An existing clone keeps the bytes it already has: run `git add --renormalize .` '
    + 'and commit the result to replace them.';

function walk(dir, out) {
    let entries;
    try {
        entries = readdirSync(dir, { withFileTypes: true });
    } catch {
        return out;
    }
    for (const entry of entries) {
        if (entry.name === 'node_modules' || entry.name === '.git') continue;
        const full = join(dir, entry.name);
        if (entry.isDirectory()) walk(full, out);
        else if (entry.isFile()) out.push(full);
    }
    return out;
}

/** Every file DoD 2 guards, as absolute paths. */
function guardedFiles(root) {
    const files = [];
    for (const group of GROUPS) {
        if (group.readmeGlob) {
            for (const entry of readdirSync(root, { withFileTypes: true })) {
                if (entry.isFile() && /^README.*\.md$/.test(entry.name)) files.push(join(root, entry.name));
            }
        } else {
            walk(join(root, ...group.dir), files);
        }
    }
    return files;
}

/**
 * The detector, as a plain function of a file list, so the same code can be run over a throwaway tree
 * (test 3) and over the repository (test 2).
 *
 * A file holding a NUL byte is skipped and counted: that is git's own test for "binary", and a CR
 * inside binary bytes is not a line ending.
 */
function scanForBareCr(files) {
    const offenders = [];
    let scanned = 0;
    let binary = 0;
    for (const file of files) {
        const bytes = readFileSync(file);
        if (bytes.includes(0)) {
            binary++;
            continue;
        }
        scanned++;
        if (bytes.includes(0x0d)) offenders.push(file);
    }
    return { offenders, scanned, binary };
}

/** The red message DoD 2 asks for: the count, the first 10 paths, and how to fix an old clone. */
function describeOffenders(offenders, root) {
    const shown = offenders.slice(0, 10)
        .map((file) => '  ' + relative(root, file).replace(/\\/g, '/'));
    const more = offenders.length > shown.length
        ? ['  ... and ' + (offenders.length - shown.length) + ' more']
        : [];
    return [
        offenders.length + ' guarded text file(s) in the working tree contain a bare CR (a CRLF line '
        + 'ending or a lone CR). Both reach dist/ unchanged, so both change dist-manifest.sha256.',
        ...shown,
        ...more,
        RENORMALIZE_HINT
    ].join('\n');
}

test('DoD 2: no guarded text file in the working tree carries a bare CR', () => {
    for (const group of GROUPS) {
        const files = group.readmeGlob
            ? readdirSync(repoRoot, { withFileTypes: true })
                .filter((entry) => entry.isFile() && /^README.*\.md$/.test(entry.name))
                .map((entry) => join(repoRoot, entry.name))
            : walk(join(repoRoot, ...group.dir), []);
        assert.ok(files.length >= group.floor,
            'only ' + files.length + ' file(s) were found under ' + group.name + ' (floor '
            + group.floor + '): the walker or the group itself is wrong, and a green run from it would '
            + 'prove nothing about that group. This is also what a clean checkout looks like before '
            + '`node compatibility/build/build-hap.mjs` has ever run (qa/gaps.md G31)');
    }

    const files = guardedFiles(repoRoot);
    const { offenders, scanned, binary } = scanForBareCr(files);

    assert.deepEqual(offenders, [], describeOffenders(offenders, repoRoot));

    // Printed so the numbers in the report are the numbers this run saw, not a claim about them.
    console.log('DoD 2 scan: ' + files.length + ' file(s) under compatibility/**, qa/**, README*.md, '
        + 'entry/src/**; ' + scanned + ' text, ' + binary + ' binary (skipped), '
        + offenders.length + ' with a bare CR');
});

test('the scan can fail: a CRLF file and a lone-CR file are named, an LF file and a binary one are not', () => {
    const root = mkdtempSync(join(tmpdir(), 't07-crlf-scan-'));
    try {
        // The fixture is written into the throwaway folder and deleted with it: nothing that carries a
        // CRLF byte is ever written inside qa/, or this suite would fail itself.
        mkdirSync(join(root, 'entry', 'src', 'deep'), { recursive: true });
        writeFileSync(join(root, 'entry', 'src', 'lf.ets'), 'a\nb\n', 'utf8');
        writeFileSync(join(root, 'entry', 'src', 'crlf.css'), 'a\r\nb\r\n', 'utf8');
        writeFileSync(join(root, 'entry', 'src', 'deep', 'lone-cr.ts'), 'a\rb\n', 'utf8');
        writeFileSync(join(root, 'entry', 'src', 'binary.bin'), Buffer.from([0x61, 0x00, 0x0d, 0x0a]));

        const files = walk(join(root, 'entry', 'src'), []);
        assert.equal(files.length, 4, 'the throwaway tree must hold four files: ' + files.join(', '));

        const { offenders, scanned, binary } = scanForBareCr(files);
        const named = offenders.map((file) => relative(root, file).replace(/\\/g, '/')).sort();

        assert.deepEqual(named, ['entry/src/crlf.css', 'entry/src/deep/lone-cr.ts'],
            'the detector must name the CRLF file and the file with a lone CR, and must not name the '
            + 'LF file or the binary one (a CR inside binary bytes is not a line ending)');
        assert.equal(scanned, 3, 'three of the four files are text');
        assert.equal(binary, 1, 'exactly one file is binary');

        // And the red message itself: DoD 2 asks for the first 10 paths and the renormalize sentence.
        const many = Array.from({ length: 12 }, (_, index) => join(root, 'entry', 'src', 'bad-' + index + '.ets'));
        const message = describeOffenders([...offenders, ...many], root);
        const printed = message.split('\n').filter((line) => line.trim().startsWith('entry/src/'));
        assert.equal(printed.length, 10,
            'the red message must print exactly the first 10 paths, not all of them and not one: ' + message);
        assert.ok(message.includes('... and ' + (offenders.length + many.length - 10) + ' more'),
            'the red message must say how many paths it did not print: ' + message);
        assert.ok(message.includes('git add --renormalize .'),
            'the red message must print the `git add --renormalize .` sentence DoD 2 asks for: ' + message);
    } finally {
        rmSync(root, { recursive: true, force: true });
    }
});
