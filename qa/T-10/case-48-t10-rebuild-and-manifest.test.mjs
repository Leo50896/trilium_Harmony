// T-10 DoD items 7 and 8 -- two builds of one checkout agree on three numbers, and the manifest's own
// digest is RECORDED, never asserted.
//
// What this proves, in one line: `rebuild.txt` seals exactly two runs of
// `node compatibility/build/build-hap.mjs`, and both runs print the same manifest sha256, the same
// `packed-files` and the same `packed-bytes`; the measurement's `runs_identical` is true; and the
// current manifest's own digest is written down next to them without ever being compared -- because
// it is a one-build-one-number value (`qa/gaps.md` G24).
//
// Traceability: `T-10` DoD items 7 and 8 of `docs/tasks/tasks.md` --
//   item 7: "两次构建的清单哈希相同，`packed-files`/`packed-bytes` 也相同（M0 DoD 5）。"
//   item 8: "`manifest.sha256` **只记录、不断言**（`qa/gaps.md` 的 G24）。`runs_identical: true`。"
// M0 DoD 5 is the milestone item this backs.
//
// The two builds are minutes each and would replace `rawfile/standalone/` under everybody's feet, so
// they are NOT run here (`qa/gaps.md` G6 keeps builds out of the shared suite): the case reads the
// seal they left. What it can still prove by running is that the reader of that seal is one that goes
// red when the two runs disagree -- the negative half copies `rebuild.txt` into a directory
// `mkdtempSync` made and moves one number.
//
// Nothing here starts a build, touches a device, or goes to the network.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, '..', '..');

/** The seal of the two builds, the measurement seal, and the manifest the builds wrote. */
const REBUILD_REL = 'docs/evidence/M0/rebuild.txt';
const MEASURE_REL = 'docs/evidence/M0/measure.json';
const MANIFEST_REL = 'compatibility/dist-manifest.sha256';
/** The build command whose two runs `rebuild.txt` holds. */
const BUILD_COMMAND = 'node compatibility/build/build-hap.mjs';

/** Splits a text file into lines, dropping the trailing empty one a final newline leaves behind. */
function linesOf(text) {
    const lines = String(text).split(/\r?\n/);
    if (lines.length > 0 && lines[lines.length - 1] === '') {
        lines.pop();
    }
    return lines;
}

/**
 * `rebuild.txt` split into its header lines and its runs.
 *
 * The seam is the `===== build N =====` marker, so a reader never has to guess which lines belong to
 * the first run and which to the second -- and a run that is missing cannot hide inside the other.
 */
function splitRebuild(text) {
    const header = [];
    const runs = [];
    let current = null;
    for (const line of linesOf(text)) {
        const marker = /^===== build (\d+) =====$/.exec(line);
        if (marker !== null) {
            current = { index: Number(marker[1]), lines: [] };
            runs.push(current);
        } else if (current === null) {
            header.push(line);
        } else {
            current.lines.push(line);
        }
    }
    return { header: header, runs: runs };
}

/**
 * The three numbers M0 DoD 5 compares, read out of one run's own output.
 *
 * The digest is printed twice on purpose (ADR 0005): once by the bundle step, once by the summary at
 * the end. They are two printings of one value, so two DIFFERENT digests inside one run is a defect
 * and not a second reading -- `digests` keeps all of them so that this case can say which it saw.
 */
function buildFacts(run) {
    const text = run.lines.join('\n');
    const digests = [...text.matchAll(/manifest sha256 ([0-9a-fA-F]{64})/g)].map((match) => match[1].toLowerCase());
    const files = /^build-hap: packed-files (\d+)$/m.exec(text);
    const bytes = /^build-hap: packed-bytes (\d+)$/m.exec(text);
    return {
        index: run.index,
        digests: digests,
        digest: digests.length > 0 ? digests[digests.length - 1] : null,
        packedFiles: files === null ? null : Number(files[1]),
        packedBytes: bytes === null ? null : Number(bytes[1])
    };
}

/** What two runs disagree about, as a list a reader can act on. Empty means they agree. */
function disagreements(first, second) {
    const out = [];
    for (const facts of [first, second]) {
        if (facts.digests.length === 0) {
            out.push({ what: 'manifest sha256', run: facts.index, why: 'is not printed by this run' });
        } else if (new Set(facts.digests).size !== 1) {
            out.push({ what: 'manifest sha256', run: facts.index,
                why: 'printed two different digests inside one run: ' + facts.digests.join(', ')
                    + ' (ADR 0005: the bundle step and the summary are the same value)' });
        }
        if (facts.packedFiles === null) {
            out.push({ what: 'packed-files', run: facts.index, why: 'is not printed by this run' });
        }
        if (facts.packedBytes === null) {
            out.push({ what: 'packed-bytes', run: facts.index, why: 'is not printed by this run' });
        }
    }
    const compare = [
        ['manifest sha256', first.digest, second.digest],
        ['packed-files', first.packedFiles, second.packedFiles],
        ['packed-bytes', first.packedBytes, second.packedBytes]
    ];
    for (const [what, left, right] of compare) {
        if (left !== null && right !== null && left !== right) {
            out.push({ what: what, run: '1 vs 2', why: 'differs: run 1 has ' + left + ', run 2 has ' + right,
                first: left, second: right });
        }
    }
    return out;
}

/** The disagreements as one block. */
function report(rows) {
    return rows.length + ' disagreement(s) between the two builds:\n'
        + rows.map((row, index) => '  ' + (index + 1) + '. ' + row.what + ' (' + row.run + '): '
            + row.why).join('\n');
}

// ---------------------------------------------------------------------------
// the two builds agree on the three numbers
// ---------------------------------------------------------------------------

test('T-10 DoD 7: the two sealed builds print the same manifest hash and the same packed counts', () => {
    const path = resolve(repoRoot, REBUILD_REL);
    assert.equal(existsSync(path), true, REBUILD_REL + ' has to be readable at ' + path);
    const sealed = splitRebuild(readFileSync(path, 'utf8'));

    // The header says which command produced the two runs; two runs of anything else are not two
    // runs of the build this DoD is about.
    assert.ok(sealed.header.some((line) => line.includes('command:') && line.includes(BUILD_COMMAND)),
        'rebuild.txt names the build command its two runs are: ' + BUILD_COMMAND);

    assert.deepEqual(sealed.runs.map((run) => run.index), [1, 2],
        'rebuild.txt has to seal exactly two runs, in order; it holds '
        + JSON.stringify(sealed.runs.map((run) => run.index)));

    const [first, second] = sealed.runs.map(buildFacts);
    const rows = disagreements(first, second);
    assert.deepEqual(rows, [], report(rows));

    // The three numbers, printed so a reader comparing two reports can see them without opening the
    // seal: this is M0 DoD 5's own evidence line.
    console.log('T-10 DoD 7: build 1 -> manifest sha256 ' + first.digest + ', packed-files '
        + first.packedFiles + ', packed-bytes ' + first.packedBytes);
    console.log('T-10 DoD 7: build 2 -> manifest sha256 ' + second.digest + ', packed-files '
        + second.packedFiles + ', packed-bytes ' + second.packedBytes);
    console.log('T-10 DoD 7: the three numbers are the same in both runs');
});

// ---------------------------------------------------------------------------
// runs_identical is true, and the manifest's own digest is recorded only
// ---------------------------------------------------------------------------

test('T-10 DoD 8: runs_identical is true, and the manifest digest is recorded but never asserted', () => {
    const measurePath = resolve(repoRoot, MEASURE_REL);
    assert.equal(existsSync(measurePath), true, MEASURE_REL + ' has to be readable at ' + measurePath);
    const measure = JSON.parse(readFileSync(measurePath, 'utf8'));
    assert.equal(measure.runs_identical, true,
        'the two passes of one load have to agree; the seal says '
        + JSON.stringify(measure.runs_identical));

    // The manifest the two builds wrote is a build product: it is in the repository, and its own
    // digest is a one-build-one-number value. G24 is the line this case must not cross -- recording
    // it is useful, asserting it turns every later rebuild into a red that is not a defect.
    const manifestPath = resolve(repoRoot, MANIFEST_REL);
    assert.equal(existsSync(manifestPath), true,
        MANIFEST_REL + ' has to exist; the two builds write it and it is committed');
    const manifestText = readFileSync(manifestPath, 'utf8');

    const currentDigest = createHash('sha256').update(readFileSync(manifestPath)).digest('hex');
    const filesLine = /^packed-files (\d+)$/m.exec(manifestText);
    const bytesLine = /^packed-bytes (\d+)$/m.exec(manifestText);
    const sealedDigest = String(measure.manifest.sha256);
    const sealedFiles = Number(measure.manifest['packed-files']);
    const sealedBytes = Number(measure.manifest['packed-bytes']);

    // Recorded: the seal's three numbers, the current manifest's three numbers, and whether the
    // digest matches. No assertion on that last one -- the printed line IS the record.
    console.log('T-10 DoD 8: sealed  -> manifest sha256 ' + sealedDigest + ', packed-files ' + sealedFiles
        + ', packed-bytes ' + sealedBytes + ' (recorded, not asserted: G24)');
    console.log('T-10 DoD 8: current -> manifest sha256 ' + currentDigest + ', packed-files '
        + (filesLine === null ? '(no packed-files line)' : filesLine[1]) + ', packed-bytes '
        + (bytesLine === null ? '(no packed-bytes line)' : bytesLine[1]) + ' (recorded, not asserted: G24)');
    console.log('T-10 DoD 8: current manifest digest ' + (currentDigest === sealedDigest
        ? 'equals' : 'differs from') + ' the sealed one - a rebuild changes it and that is not a defect');

    // What the case does hold: the seal records well-formed numbers for all three. It is the RECORD
    // that has to survive, so a seal that stopped carrying them is a red even though the values
    // themselves are not compared with today's tree.
    assert.match(sealedDigest, /^[0-9a-f]{64}$/, 'the seal records a lower-case sha256');
    assert.ok(Number.isInteger(sealedFiles) && sealedFiles > 0, 'the seal records packed-files as a '
        + 'positive integer, it records ' + JSON.stringify(measure.manifest['packed-files']));
    assert.ok(Number.isInteger(sealedBytes) && sealedBytes > 0, 'the seal records packed-bytes as a '
        + 'positive integer, it records ' + JSON.stringify(measure.manifest['packed-bytes']));

    // The current manifest still parses as the shape the builds write; that is a fact about the file,
    // not a comparison of digests.
    assert.ok(filesLine !== null, MANIFEST_REL + ' carries a packed-files line');
    assert.ok(bytesLine !== null, MANIFEST_REL + ' carries a packed-bytes line');
});

// ---------------------------------------------------------------------------
// the negative half: two builds that disagree have to be red
// ---------------------------------------------------------------------------

test('T-10 DoD 7: a second run that prints a different number is red, and the red says which', () => {
    const path = resolve(repoRoot, REBUILD_REL);
    const original = readFileSync(path, 'utf8');
    const sealed = splitRebuild(original);
    const [first, second] = sealed.runs.map(buildFacts);
    assert.deepEqual(disagreements(first, second), [],
        'the real seal has to be green before the broken copy means anything');

    const sandbox = mkdtempSync(join(tmpdir(), 't10-rebuild-'));
    try {
        // One byte of the second run's packed-bytes count, in a copy inside the sandbox. The sealed
        // file is never edited.
        const lines = linesOf(original);
        const secondMarker = lines.findIndex((line) => line === '===== build 2 =====');
        assert.notEqual(secondMarker, -1, 'rebuild.txt has to mark where the second run starts');
        const at = lines.findIndex((line, index) => index > secondMarker
            && /^build-hap: packed-bytes \d+$/.test(line));
        assert.notEqual(at, -1, 'the case needs the second run\'s packed-bytes line to break it');
        lines[at] = 'build-hap: packed-bytes ' + (second.packedBytes + 1);

        const copyPath = join(sandbox, 'rebuild.txt');
        copyFileSync(path, copyPath);
        writeFileSync(copyPath, lines.join('\n') + '\n', 'utf8');

        const broken = splitRebuild(readFileSync(copyPath, 'utf8'));
        const [brokenFirst, brokenSecond] = broken.runs.map(buildFacts);
        const rows = disagreements(brokenFirst, brokenSecond);
        const text = report(rows);

        assert.ok(rows.length > 0, 'two runs that print different numbers have to be red:\n' + text);
        const hit = rows.find((row) => row.what === 'packed-bytes');
        assert.ok(hit !== undefined, 'the red names packed-bytes as the number that moved:\n' + text);
        assert.equal(hit.first, second.packedBytes, 'the red carries run 1\'s value:\n' + text);
        assert.equal(hit.second, second.packedBytes + 1, 'the red carries run 2\'s value:\n' + text);
    } finally {
        rmSync(sandbox, { recursive: true, force: true });
    }
});
