// Task: T-05 — one build command: what a real run prints when it is done.
// Traceability: M0 plan case C-26 -> T-05 DoD items 5 and 6 (`docs/tasks/tasks.md` v11: "真跑一次产出
//   HAP 并打印清单 sha256，输出贴进报告" + the two documented commands), the task row's `Outputs`
//   line ("产出 HAP 并打印它、packed-files/packed-bytes、清单 sha256（小写）"), and ADR 0005 v3
//   §"选项 A" bullet 4 (the digest is printed twice - once mid-run by the bundle step, once at the
//   end by the command - and the two must be the same value; two different numbers is a bug).
// It proves: the sealed output of a real run says where the HAP is, how many files and bytes went
//   into the bundle, and the manifest's own sha256 in lower case, in the shape the task row pins;
//   and that the digest the bundle step printed mid-run is the digest the command printed at the
//   end, so no reader is handed two plausible numbers.
//
// What this file does NOT do, and why:
//
//   - It does not run the build. A build is minutes long and rewrites `rawfile/standalone/`, so it
//     cannot live in the shared suite (`qa/gaps.md` G6). The real run already happened: its whole
//     output is sealed in `docs/evidence/M0/rebuild.txt`, and PM ran it. This case judges that
//     evidence, which is the artefact a later reader can still check.
//   - It does not compare the digest in the evidence with the digest of the manifest on disk now.
//     Every rebuild produces a new digest (`qa/gaps.md` G24), so that comparison would turn a
//     perfectly good rebuild into a red case. What is asserted is the *shape* of the printed
//     digest, and the agreement of the two places that print the same digest in one run.
//   - It does not check that the HAP named in the evidence is on disk today. `entry/build/` is a
//     build product and a clean checkout has none (`qa/gaps.md` G31); the evidence is committed and
//     this case stays green on a fresh clone, which is the point of judging the evidence.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { basename, dirname, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, '..', '..');

/** The two commands T-05 DoD item 6 names, and the evidence the first one's real run left. */
const BUILD_COMMAND_REL = join('compatibility', 'build', 'build-hap.mjs');
const ENGINEER_TEST_REL = join('qa', 'T-05', 'build-hap.test.mjs');
const EVIDENCE_REL = join('docs', 'evidence', 'M0', 'rebuild.txt');
const MANIFEST_REL = join('compatibility', 'dist-manifest.sha256');

const evidencePath = join(repoRoot, EVIDENCE_REL);
const manifestPath = join(repoRoot, MANIFEST_REL);

/** A lower-case sha256, and nothing else: upper case would look like a second, disagreeing number. */
const LOWER_SHA256 = /^[0-9a-f]{64}$/;

const evidence = readFileSync(evidencePath, 'utf8');
const manifest = readFileSync(manifestPath, 'utf8');

/**
 * The runs inside the evidence, split on the marker each run puts before its own output. The
 * evidence is not one build but the two ADR 0006 compares, so every assert below is made per run:
 * a second run that was cut short is a red, not a footnote.
 */
function splitRuns(text) {
    const runs = [];
    let current = null;
    for (const line of text.split(/\r?\n/)) {
        const marker = /^===== build (\d+) =====$/.exec(line);
        if (marker !== null) {
            current = { label: marker[1], lines: [] };
            runs.push(current);
            continue;
        }
        if (current !== null) {
            current.lines.push(line);
        }
    }
    return runs.map((run) => ({ label: run.label, text: run.lines.join('\n') }));
}

const runs = splitRuns(evidence);

/** One named line of a run, asserting it is there exactly once. */
function oneLine(text, pattern, what) {
    const matches = [...text.matchAll(pattern)];
    assert.equal(matches.length, 1,
        'expected exactly one ' + what + ' in this run, found ' + matches.length + ': '
        + JSON.stringify(matches.map((match) => match[0])));
    return matches[0];
}

// ---------------------------------------------------------------------------
// DoD item 6: the two commands exist, and the evidence says which one produced it
// ---------------------------------------------------------------------------

test('T-05 DoD 6: both commands the DoD names exist, and the evidence names the build command as its source', () => {
    assert.equal(existsSync(join(repoRoot, BUILD_COMMAND_REL)), true,
        'the build command does not exist at ' + join(repoRoot, BUILD_COMMAND_REL));
    assert.equal(existsSync(join(repoRoot, ENGINEER_TEST_REL)), true,
        'the unit test command the DoD names has no file at ' + join(repoRoot, ENGINEER_TEST_REL));
    assert.equal(existsSync(evidencePath), true, 'the sealed output of the real run is missing: ' + evidencePath);

    // The evidence's own head: what was run, when, and on which commit. Without it the summary
    // below could belong to any command at all.
    const header = evidence.split(/^===== build /m)[0];
    oneLine(header, /^# command: node compatibility\/build\/build-hap\.mjs$/gm, '"# command:" line');
    oneLine(header, /^# at: \d{4}-\d{2}-\d{2}/gm, '"# at:" line');
    oneLine(header, /^# git: [0-9a-f]{7,40}$/gm, '"# git:" line');
});

// ---------------------------------------------------------------------------
// DoD item 5: every run that is in the evidence finished, and said so in the pinned shape
// ---------------------------------------------------------------------------

test('T-05 DoD 5: every run in the evidence printed the HAP, the two packed totals and the lower-case digest', (t) => {
    assert.equal(runs.length >= 1, true,
        'the evidence holds no run at all: no "===== build <n> =====" marker in ' + evidencePath);

    for (const run of runs) {
        t.diagnostic('--- run ' + run.label + ' ---');

        // A run that got as far as printing the summary also got past hvigor and past the HAP
        // search: the summary is printed only when the HAP exists and the manifest says what it
        // holds (build-hap.mjs step 6). So these four lines are the evidence that a HAP came out.
        const hap = oneLine(run.text, /^build-hap: HAP\s+(\S.*)$/gm, '"build-hap: HAP" line');
        const files = oneLine(run.text, /^build-hap: packed-files (\d+)$/gm, '"build-hap: packed-files" line');
        const bytes = oneLine(run.text, /^build-hap: packed-bytes (\d+)$/gm, '"build-hap: packed-bytes" line');
        const digest = oneLine(run.text, /^build-hap: manifest sha256 (\S+)$/gm, '"build-hap: manifest sha256" line');

        const hapPath = hap[1];
        assert.equal(/^[A-Za-z]:[\\/]/.test(hapPath) || hapPath.startsWith('/'), true,
            'the HAP is printed as a path that can be pasted into a shell (absolute), not a relative one: ' + hapPath);
        assert.match(basename(hapPath), /\.hap$/i, 'the printed path ends in .hap: ' + hapPath);
        assert.equal(basename(hapPath).toLowerCase().includes('signed'), true,
            'the signed HAP is the one that can be installed, so it is the one reported when it exists: ' + hapPath);
        assert.equal(
            dirname(hapPath).split(/[\\/]/).slice(-2).join(sep),
            ['outputs', 'default'].join(sep),
            'the HAP sits in the outputs/default directory the build writes: ' + hapPath);

        assert.equal(Number(files[1]) > 0, true, 'packed-files is a positive count, not a placeholder: ' + files[0]);
        assert.equal(Number(bytes[1]) > 0, true, 'packed-bytes is a positive size, not a placeholder: ' + bytes[0]);
        assert.match(files[1], /^\d+$/, 'packed-files is a plain integer: ' + files[0]);
        assert.match(bytes[1], /^\d+$/, 'packed-bytes is a plain integer: ' + bytes[0]);

        assert.match(digest[1], LOWER_SHA256,
            'the manifest digest is 64 lower-case hex characters (`^[0-9a-f]{64}$`); upper case would put a '
            + 'second, disagreeing-looking number in front of the repeatability check: ' + digest[0]);
        assert.equal(digest[1], digest[1].toLowerCase(), 'the digest is lower case: ' + digest[0]);

        // The order the reader depends on: what came out, then how much went in, then the identity.
        const order = ['build-hap: HAP', 'build-hap: packed-files', 'build-hap: packed-bytes', 'build-hap: manifest sha256']
            .map((needle) => run.text.indexOf(needle));
        assert.deepEqual([...order].sort((left, right) => left - right), order,
            'the four summary lines are printed in the documented order: ' + JSON.stringify(order));

        // One run, one digest in two places (ADR 0005 bullet 4): the bundle step prints it mid-run,
        // the command prints it again at the end. Two different values there is a bug in the
        // pipeline, so the case refuses to accept one number without the other.
        const midRun = oneLine(run.text, /^build-standalone: manifest -> \S+ \(\d+ file\(s\), manifest sha256 ([0-9a-f]{64})\)$/gm,
            'bundle step\'s "manifest ->" line with its digest');
        assert.equal(midRun[1], digest[1],
            'the digest the bundle step printed (' + midRun[1] + ') and the digest the command printed at the end ('
            + digest[1] + ') must be the same value - ADR 0005 says two numbers here is a bug');
        assert.equal(Number(midRun[0].match(/\((\d+) file\(s\)/)?.[1]) > 0, true,
            'the bundle step also says how many files it packed: ' + midRun[0]);

        // Nothing in the run says it went wrong. The command reports failure on the way out and
        // returns before the summary, so a red run cannot also carry a summary - but a run that
        // failed after printing one would be the dangerous shape, and it is checked for here.
        for (const failure of [
            /^build-hap: hvigor exited with /m,
            /^build-hap: hvigor reported success but wrote no HAP/m,
            /^build-hap: the digest the bundle step printed /m,
            /^build-hap: could not start the step: /m
        ]) {
            assert.equal(failure.test(run.text), false,
                'this run reports a failure (' + String(failure) + ') and yet carries a summary: ' + run.text.slice(0, 400));
        }

        t.diagnostic(hap[0]);
        t.diagnostic(files[0]);
        t.diagnostic(bytes[0]);
        t.diagnostic(digest[0]);
    }
});

// ---------------------------------------------------------------------------
// DoD item 5: the manifest the summary describes carries the same two counters
// ---------------------------------------------------------------------------

test('T-05 DoD 5: the manifest the summary describes carries packed-files and packed-bytes itself', () => {
    // Values are deliberately not compared with the evidence: a rebuild changes them (`qa/gaps.md`
    // G24), and the summary's promise is the shape, not this month's number.
    const files = oneLine(manifest, /^packed-files (\d+)$/gm, '"packed-files" header line in the manifest');
    const bytes = oneLine(manifest, /^packed-bytes (\d+)$/gm, '"packed-bytes" header line in the manifest');

    assert.equal(Number(files[1]) > 0, true, 'the manifest counts the files it packed: ' + files[0]);
    assert.equal(Number(bytes[1]) > 0, true, 'the manifest sums the bytes it packed: ' + bytes[0]);

    // The two names the summary prints are the manifest's own keys, spelled the same way: a summary
    // that invented its own wording would read fine and tell the reader nothing about the file.
    for (const key of ['packed-files', 'packed-bytes']) {
        assert.equal(manifest.includes(key), true, 'the manifest does not use the key ' + key);
        assert.equal(evidence.includes('build-hap: ' + key + ' '), true,
            'the summary does not use the manifest\'s own key ' + key);
    }
});
