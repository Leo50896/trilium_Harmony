// QA case T-32
// Traceability: T-32 DoD items 1-10 (`docs/tasks/tasks.md` v52, the `## T-32` row; PRD v14 §4 M5 DoD 1-9,
//   as corrected by CRD 0008 / CRD 0010 / CRD 0011 / CRD 0012; CRD 0006 for the two capabilities that
//   are no longer testable).
//
// It proves, in two halves:
//
//   1. the rebuilt bundle record — `compatibility/dist-manifest.sha256` lists every file that is really
//      in `entry/src/main/resources/rawfile/standalone/`, in path order, and a sample of at least five
//      hashes (including the three overlay files the DoD names) recomputes to the same value; the
//      project's own `verify-dist-manifest.mjs` agrees, and the evidence file records those numbers.
//   2. the regression record — `docs/evidence/M5/T-32-regression.md` exists, holds one filled row for
//      each of the nine M5 DoD items, all twelve capability rows of M5 DoD 9, the whole-screen
//      re-checks of DoD 4 and DoD 6, the two contrast rows of DoD 8 (whose WCAG ratios are recomputed
//      here from the recorded colours) and the two 130% rows of DoD 8.
//
// Read-only: markdown, the packed bundle's bytes, and one child process (the project's verifier).
// No device and no `entry/` source is built or changed.
//
// The evidence lives in the job's docs home (outside the repository), so it is looked up through a
// fixed order of absolute candidates — the same three steps as `qa/T-01/case-3`, which is the pattern
// the task row names. When it is not found, every candidate tried is printed.
//
// Two environment variables exist so that the assertions can be shown to fail on purpose, without
// touching the real tree (mirrors `QA_EVIDENCE_DIR`):
//   QA_EVIDENCE_DIR    — folder holding T-32-regression.md
//   QA_T32_MANIFEST    — path to a manifest file to check instead of the repository's own
//   QA_T32_BUNDLE_DIR  — bundle directory to check that manifest against
//
// Change record — job `t32-g24`, task T-01, DoD items 1 and 7 (2026-11-24). WHY THE THREE SNAPSHOT
// NUMBERS ARE NO LONGER COMPARED WITH TODAY'S BUILD:
//
//   This case used to assert that the evidence's `manifest-files` equals the number of entries in
//   today's `compatibility/dist-manifest.sha256`, that `bundle-files-actual` equals today's file count,
//   and that the evidence's `manifest-sha256` equals the digest of today's manifest file. The evidence
//   is a sealed record of the M5 build of 2026-11-22 (2566 manifest entries, digest `c1180609…`), and
//   the manifest has been rebuilt since: 2561 after the tree fell back to v0.1.0, 2563 after M0 added
//   two files. So those three assertions reddened this suite on every rebuild while the product and
//   the bundle were in perfect agreement - a red that says "the snapshot is old", not "something broke".
//
//   The source of the change is `qa/gaps.md` G24, this repository's own admission that a manifest
//   summary is a snapshot of one build. Two lines of it point here: G24's 2026-11-24 addendum records
//   that the same treatment was already given to `qa/M0/case-01-build-clean-checkout.test.mjs`
//   (`packed-bytes` and `manifest.sha256` there are **只记录、不断言当前值** - recorded, never asserted
//   against today's value), and the addendum's last sentence names this case as the half still open:
//   "`docs/evidence/M5/T-32-regression.md` 记 `manifest-files` 2566，当前清单 2563". The PRD is
//   `docs/design/prd-2026-11-24-t32-g24.md` §1; the task row is T-01 in `docs/tasks/tasks.md`.
//
//   What those three rows are now: parsed (a whole number; a 64-character lower-case hex digest) and
//   printed, twice - "in the evidence" and "in the tree now" - so a reader can still see both numbers
//   and their difference, which is the fact G24 records. What is still asserted, unchanged: the
//   evidence file exists and is non-empty; it carries all nine M5 DoD summary rows and all twelve
//   capability rows; the six manifest metric rows are present; `sorted` is `yes`; `sampled` is at
//   least five; the recorded `verify-exit` is 0; today's manifest agrees with today's bundle
//   (`packed-files`, one entry per file, path order, five recomputed hashes) and
//   `verify-dist-manifest.mjs` exits 0 with its OK line. "Manifest ↔ bundle" is therefore still
//   guarded here and independently by `qa/T-02b/case-04`; nothing was dropped except the equality
//   with a snapshot that a rebuild is allowed to move.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import assert from 'node:assert/strict';

const CASE_DIR = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(CASE_DIR, '..', '..');

const EVIDENCE_NAME = 'T-32-regression.md';
const MANIFEST_PATH =
    process.env.QA_T32_MANIFEST || path.join(REPO_ROOT, 'compatibility', 'dist-manifest.sha256');
const BUNDLE_DIR =
    process.env.QA_T32_BUNDLE_DIR ||
    path.join(REPO_ROOT, 'entry', 'src', 'main', 'resources', 'rawfile', 'standalone');
const VERIFY_SCRIPT = path.join(REPO_ROOT, 'compatibility', 'build', 'verify-dist-manifest.mjs');

// A cell holding one of these says "not recorded yet", which is what the DoD rules out.
const PLACEHOLDERS = new Set(['', '-', '–', '—', '?', 'tbd', 'tbc', 'n/a', 'todo']);

// The nine rows of M5 DoD, keyed the way the task row numbers them.
const SUMMARY_ITEMS = [
    'M5 DoD 1',
    'M5 DoD 2',
    'M5 DoD 3',
    'M5 DoD 4',
    'M5 DoD 5',
    'M5 DoD 6',
    'M5 DoD 7',
    'M5 DoD 8',
    'M5 DoD 9'
];

// The twelve capabilities T-32 DoD 4 walks one by one. `create` is judged by CRD 0011's two entries:
// long-press a row -> "new child note", and the bottom bar's `+`; the tree screen has no `+` button.
const CAPABILITIES = [
    'cap-search',
    'cap-create',
    'cap-edit-save',
    'cap-sync',
    'cap-camera',
    'cap-album',
    'cap-import',
    'cap-biometric',
    'cap-code-table',
    'cap-pdf',
    'cap-map-mindmap',
    'cap-backup-restore'
];

// The three overlay files the DoD names, plus a second sample so the count is at least five.
// T-51 (2026-11-19) deleted `overlay/70-sync-status.js` with the sync status UI and moved its non-UI
// half to `overlay/72-sync-destination.js`, so the third sample follows the code that ships.
const REQUIRED_SAMPLES = ['overlay/57-mobile-tree.css', 'overlay/46-pick-image.css', 'overlay/72-sync-destination.js'];
const SAMPLE_COUNT = 5;

// `partial` is a real result, not a placeholder: it says some of the item's checks passed and the
// rest were either impossible on this device or came back red, and the note cell names which.
const VERDICTS = new Set(['pass', 'partial', 'not-verified']);

function evidenceDirCandidates() {
    const candidates = [];
    if (process.env.QA_EVIDENCE_DIR) candidates.push(process.env.QA_EVIDENCE_DIR);
    candidates.push(path.join(REPO_ROOT, 'docs', 'evidence', 'M5'));

    const crewRoot = path.join(os.tmpdir(), 'dsh-crew');
    const repoBase = path.basename(REPO_ROOT);
    try {
        for (const repoDir of fs.readdirSync(crewRoot)) {
            if (!repoDir.includes(repoBase)) continue;
            const repoPath = path.join(crewRoot, repoDir);
            for (const jobDir of fs.readdirSync(repoPath)) {
                candidates.push(path.join(repoPath, jobDir, 'docs', 'evidence', 'M5'));
            }
        }
    } catch {
        // No docs home on this machine: the assertion below reports every candidate it tried.
    }
    return candidates;
}

function stripMarkdown(text) {
    return text.replace(/\*\*/g, '').replace(/`/g, '').trim();
}

function splitRow(line) {
    const inner = line.trim().replace(/^\|/, '').replace(/\|$/, '');
    return inner.split(/(?<!\\)\|/).map((cell) => cell.replace(/\\\|/g, '|').trim());
}

function isSeparatorRow(line) {
    const cells = splitRow(line);
    return cells.length > 0 && cells.every((cell) => /^:?-{2,}:?$/.test(cell));
}

// Groups contiguous markdown table lines into { header, rows } blocks.
function parseTables(markdown) {
    const blocks = [];
    let current = null;
    for (const line of markdown.split(/\r?\n/)) {
        if (/^\s*\|.*\|\s*$/.test(line)) {
            if (!current) {
                current = { lines: [] };
                blocks.push(current);
            }
            current.lines.push(line);
        } else {
            current = null;
        }
    }
    return blocks
        .filter((block) => block.lines.length >= 2 && isSeparatorRow(block.lines[1]))
        .map((block) => ({
            header: splitRow(block.lines[0]),
            rows: block.lines.slice(2).map(splitRow)
        }));
}

// The table whose header starts with the given cell names, in order.
function tableWithHeader(tables, wanted) {
    return tables.find((table) => wanted.every((title, index) => stripMarkdown(table.header[index] ?? '') === title));
}

function readEvidence() {
    const candidates = evidenceDirCandidates();
    const hit = candidates.map((dir) => path.join(dir, EVIDENCE_NAME)).find((file) => fs.existsSync(file));
    assert.ok(
        hit,
        `T-32's evidence file ${EVIDENCE_NAME} was not found; every path tried:\n  ` +
            candidates.map((dir) => path.join(dir, EVIDENCE_NAME)).join('\n  ') +
            '\n(QA_EVIDENCE_DIR can point at the folder holding it)'
    );

    const markdown = fs.readFileSync(hit, 'utf8');
    return { file: hit, markdown, tables: parseTables(markdown) };
}

function numberFrom(value) {
    const match = /-?\d+(?:\.\d+)?/.exec(value ?? '');
    assert.ok(match, `no number in ${JSON.stringify(value)}`);
    return Number(match[0]);
}

// qa/gaps.md G24: a number copied out of one build is kept as a record, so what is asserted about it is
// its SHAPE - a whole number, a 64-character lower-case hex digest - and never its equality with the
// value the tree happens to have today. Only the recorded-then-printed pair below uses these.
function wholeNumberCell(value, where) {
    const plain = stripMarkdown(value ?? '');
    assert.match(plain, /^\d+$/, `${where} is not a whole number: ${JSON.stringify(plain)}`);
    return Number(plain);
}

function hexDigestCell(value, where) {
    const plain = stripMarkdown(value ?? '');
    assert.match(
        plain,
        /^[0-9a-f]{64}$/,
        `${where} is not a 64-character lower-case hex digest: ${JSON.stringify(plain)}`
    );
    return plain;
}

function assertFilled(value, where) {
    const plain = stripMarkdown(value ?? '');
    assert.ok(!PLACEHOLDERS.has(plain.toLowerCase()), `${where} is empty or a placeholder: ${JSON.stringify(value ?? '')}`);
    return plain;
}

// WCAG 2.1 relative luminance and contrast ratio for two #RRGGBB colours.
function contrastRatio(background, foreground) {
    const channel = (value) => {
        const c = value / 255;
        return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
    };
    const luminance = (hex) => {
        const match = /^#([0-9a-f]{6})$/i.exec(hex ?? '');
        assert.ok(match, `not a #RRGGBB colour: ${JSON.stringify(hex)}`);
        const int = parseInt(match[1], 16);
        return 0.2126 * channel((int >> 16) & 0xff) + 0.7152 * channel((int >> 8) & 0xff) + 0.0722 * channel(int & 0xff);
    };
    const a = luminance(background);
    const b = luminance(foreground);
    return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}

// ---------------------------------------------------------------- manifest half (DoD 1)

function readManifestLines() {
    assert.ok(fs.existsSync(MANIFEST_PATH), `no manifest at ${MANIFEST_PATH} (run node compatibility/build/build-standalone.mjs)`);
    const header = new Map();
    const entries = [];
    for (const line of fs.readFileSync(MANIFEST_PATH, 'utf8').split(/\r?\n/)) {
        if (line.length === 0) continue;
        const fileLine = /^([0-9a-f]{64}) {2}(.+)$/.exec(line);
        if (fileLine !== null) {
            entries.push({ sha256: fileLine[1], path: fileLine[2] });
            continue;
        }
        const pair = /^([^ ]+)(?: (.*))?$/.exec(line);
        if (pair !== null && pair[1] !== '#') header.set(pair[1], pair[2] ?? '');
    }
    return { header, entries };
}

function readBundleFiles() {
    assert.ok(
        fs.existsSync(BUNDLE_DIR),
        `no bundle at ${BUNDLE_DIR} (run node compatibility/build/build-standalone.mjs first; the 105 MB ` +
            'bundle is git-ignored, so a fresh clone has to build it)'
    );
    const files = new Map();
    for (const entry of fs.readdirSync(BUNDLE_DIR, { recursive: true, withFileTypes: true })) {
        if (!entry.isFile()) continue;
        const absolute = path.join(entry.parentPath ?? entry.path, entry.name);
        files.set(path.relative(BUNDLE_DIR, absolute).split(path.sep).join('/'), absolute);
    }
    return files;
}

function sha256OfFile(file) {
    return createHash('sha256').update(fs.readFileSync(file)).digest('hex');
}

function pickSamples(declaredPaths) {
    const picked = REQUIRED_SAMPLES.filter((sample) => declaredPaths.has(sample));
    const leftovers = [...declaredPaths].filter((path) => !REQUIRED_SAMPLES.includes(path)).sort();
    for (const path of leftovers) {
        if (picked.length >= SAMPLE_COUNT) break;
        picked.push(path);
    }
    return picked;
}

test('T-32 DoD 2: the evidence file is found, and every path tried is named when it is not', () => {
    const candidates = evidenceDirCandidates();
    assert.ok(candidates.length >= 2, `only ${candidates.length} evidence path candidate(s) — the lookup is too narrow`);
    for (const candidate of candidates) {
        assert.ok(path.isAbsolute(candidate), `evidence candidate ${candidate} is not an absolute path`);
    }

    const { file, markdown } = readEvidence();
    assert.ok(markdown.trim().length > 0, `${file} is empty`);
    console.log(`# T-32 evidence: ${file} (${candidates.length} candidate path(s) tried in order)`);
});

test('T-32 DoD 1: the manifest counts, orders and samples the bundle, and the verifier agrees (G24: the evidence snapshot numbers are recorded, not asserted)', () => {
    const { header, entries } = readManifestLines();
    const bundle = readBundleFiles();
    const markdown = readEvidence().markdown;

    // The manifest's own count line and the real file count must be the same number.
    assert.equal(
        String(header.get('packed-files')),
        String(bundle.size),
        `the manifest says packed-files ${header.get('packed-files')}, and the bundle holds ${bundle.size} file(s)`
    );
    assert.equal(entries.length, bundle.size, `the manifest lists ${entries.length} file(s) and the bundle holds ${bundle.size}`);

    // Path order: the manifest is sorted the way `sort` sorts, which is what makes a diff readable.
    const paths = entries.map((entry) => entry.path);
    assert.deepEqual(paths, [...paths].sort(), 'the manifest is not sorted by path');

    // Sample at least five, including the three overlay files the DoD names, and recompute each hash.
    const declared = new Map(entries.map((entry) => [entry.path, entry.sha256]));
    const samples = pickSamples(new Set(declared.keys()));
    for (const required of REQUIRED_SAMPLES) {
        assert.ok(declared.has(required), `the manifest does not list ${required}, which the DoD names`);
    }
    assert.ok(samples.length >= SAMPLE_COUNT, `only ${samples.length} sample(s) could be recomputed; the DoD asks for five`);
    for (const sample of samples) {
        assert.ok(bundle.has(sample), `sample ${sample} is in the manifest but not in the bundle`);
        assert.equal(sha256OfFile(bundle.get(sample)), declared.get(sample), `sample ${sample} does not match the manifest`);
    }

    // The project's own verifier has to agree, over the whole tree rather than the sample.
    const verified = spawnSync(process.execPath, [VERIFY_SCRIPT], { encoding: 'utf8' });
    assert.equal(
        verified.status,
        0,
        `verify-dist-manifest.mjs exited ${verified.status}:\n${(verified.stdout ?? '') + (verified.stderr ?? '')}`
    );
    assert.match(verified.stdout ?? '', /OK - \d+ file\(s\) match the manifest/, 'the verifier did not print its OK line');

    // The evidence has to quote the build it was taken from, so a reader can check it without
    // rerunning that build. Every row named below has to be there, and `sorted`, `sampled` and
    // `verify-exit` are still asserted outright - they do not move when the bundle is rebuilt.
    const metrics = new Map(
        (tableWithHeader(parseTables(markdown), ['Metric', 'Measured', 'Note'])?.rows ?? []).map((row) => [
            stripMarkdown(row[0]),
            stripMarkdown(row[1])
        ])
    );
    for (const key of ['manifest-sha256', 'manifest-files', 'bundle-files-actual', 'sorted', 'sampled', 'verify-exit']) {
        assert.ok(metrics.has(key), `the manifest table in the evidence has no \`${key}\` row`);
    }
    assert.match(metrics.get('sorted'), /^yes$/i, `the evidence records sorted=${JSON.stringify(metrics.get('sorted'))}`);
    assert.equal(numberFrom(metrics.get('verify-exit')), 0, 'the evidence records a non-zero verify exit');
    assert.ok(numberFrom(metrics.get('sampled')) >= SAMPLE_COUNT, 'the evidence records fewer than five samples');

    // qa/gaps.md G24 (T-01 DoD 1): `manifest-files`, `bundle-files-actual` and the manifest's own
    // digest are one build's snapshot, and the manifest is rebuilt by later work: the M5 evidence
    // records 2566 files and a `c1180609…` digest, while the tree carries 2561 after the fallback to
    // v0.1.0 and 2563 after M0 added two files. Comparing the snapshot with today's value therefore
    // reddened this suite on every rebuild with nothing wrong in the product, which is the wobble G24
    // stands for. So these three are RECORDED AND PRINTED, never compared: the assertions below are
    // about their shape only (a whole number, a 64-character lower-case hex digest). The guard that
    // really protects "the manifest matches the bundle" is the one above - `packed-files`, one entry
    // per file, five recomputed hashes and `verify-dist-manifest.mjs` exiting 0 - plus
    // `qa/T-02b/case-04`; nothing is lost by dropping the equality with a stale snapshot.
    const evidenceFiles = wholeNumberCell(metrics.get('manifest-files'), "the evidence's `manifest-files` cell");
    const evidenceBundleFiles = wholeNumberCell(
        metrics.get('bundle-files-actual'),
        "the evidence's `bundle-files-actual` cell"
    );
    const evidenceDigest = hexDigestCell(metrics.get('manifest-sha256'), "the evidence's `manifest-sha256` cell");
    const manifestDigest = createHash('sha256').update(fs.readFileSync(MANIFEST_PATH)).digest('hex');

    console.log(
        `# T-32 DoD 1 (G24, record only) - in the evidence: manifest-files ${evidenceFiles}, ` +
            `bundle-files-actual ${evidenceBundleFiles}, manifest-sha256 ${evidenceDigest}`
    );
    console.log(
        `# T-32 DoD 1 (G24, record only) - in the tree now:  manifest-files ${entries.length}, ` +
            `bundle-files-actual ${bundle.size}, manifest-sha256 ${manifestDigest}`
    );
    if (
        evidenceFiles !== entries.length ||
        evidenceBundleFiles !== bundle.size ||
        evidenceDigest !== manifestDigest
    ) {
        console.log(
            '# G24 note: the two lines above differ, which is the fact G24 records - a rebuild moves the ' +
                'file set or the bytes, and the sealed snapshot is history. That difference is not a failure ' +
                'here; a real disagreement between the manifest and the bundle still reddens the assertions above.'
        );
    }

    console.log(
        `# T-32 DoD 1: manifest ${entries.length} file(s) == bundle ${bundle.size}; ` +
            `${samples.length} hash(es) recomputed; verify exit 0`
    );
});

// ---------------------------------------------------------------- evidence half (DoD 2-8)

test('T-32 DoD 3: one filled summary row per M5 DoD item, all nine present', () => {
    const { tables } = readEvidence();
    const summary = tableWithHeader(tables, ['DoD', 'Item', 'Result', 'Note']);
    assert.ok(summary, 'the evidence has no summary table headed `| DoD | Item | Result | Note |`');
    assert.equal(summary.rows.length, SUMMARY_ITEMS.length, `the summary table has ${summary.rows.length} row(s), and M5 DoD has nine items`);

    const byDoD = new Map(summary.rows.map((row) => [stripMarkdown(row[0]), row]));
    for (const item of SUMMARY_ITEMS) {
        const row = byDoD.get(item);
        assert.ok(row, `the summary table has no row for ${item}`);
        assertFilled(row[1], `${item}'s item cell`);
        const verdict = assertFilled(row[2], `${item}'s result cell`);
        assert.ok(VERDICTS.has(verdict), `${item}'s result is ${JSON.stringify(verdict)}; expected one of ${[...VERDICTS].join(', ')}`);
        assertFilled(row[3], `${item}'s note cell`);
    }
    assert.equal(byDoD.size, SUMMARY_ITEMS.length, 'the summary table repeats a DoD id');
});

test('T-32 DoD 4: the twelve capabilities each carry one filled row, and the cancelled two are named', () => {
    const { tables, markdown } = readEvidence();
    const table = tableWithHeader(tables, ['Item', 'What was done', 'What was seen', 'Verdict']);
    assert.ok(table, 'the evidence has no capability table headed `| Item | What was done | What was seen | Verdict |`');
    assert.equal(table.rows.length, CAPABILITIES.length, `the capability table has ${table.rows.length} row(s), and M5 DoD 9 lists twelve`);

    const ids = table.rows.map((row) => stripMarkdown(row[0]));
    for (const capability of CAPABILITIES) {
        assert.ok(ids.includes(capability), `the capability table has no \`${capability}\` row`);
    }

    for (const [index, row] of table.rows.entries()) {
        const id = stripMarkdown(row[0]);
        assertFilled(row[1], `${id}'s "what was done" cell`);
        assertFilled(row[2], `${id}'s "what was seen" cell`);
        const verdict = assertFilled(row[3], `${id}'s verdict`);
        assert.ok(VERDICTS.has(verdict), `${id}'s verdict is ${JSON.stringify(verdict)}`);
    }

    // The two capabilities CRD 0006 cancelled are not walked, and the file has to say why.
    assert.match(markdown, /CRD 0006/, 'the evidence does not name CRD 0006 anywhere, so nothing says why two capabilities are missing');
    assert.match(markdown, /share/i, 'the evidence never names the system share capability it does not test');
    assert.match(markdown, /export/i, 'the evidence never names the single-note export capability it does not test');
});

test('T-32 DoD 5: both screens, scrolled both ways, no floating control on the list, no toolbar on the tree', () => {
    const { tables } = readEvidence();
    const table = tableWithHeader(tables, ['Screen', 'Scroll', 'Floating controls', 'Pick entries', 'Toolbar nodes', 'Last row', 'Verdict']);
    assert.ok(table, 'the evidence has no whole-screen table headed `| Screen | Scroll | Floating controls | Pick entries | Toolbar nodes | Last row | Verdict |`');

    const wanted = [
        ['tree', 'top'],
        ['tree', 'bottom'],
        ['note', 'top'],
        ['note', 'bottom']
    ];
    const seen = table.rows.map((row) => [stripMarkdown(row[0]), stripMarkdown(row[1])]);
    for (const [screen, scroll] of wanted) {
        assert.ok(
            seen.some(([s, r]) => s === screen && r === scroll),
            `the whole-screen table has no ${screen}/${scroll} row`
        );
    }

    for (const row of table.rows) {
        const screen = stripMarkdown(row[0]);
        const label = `${screen}/${stripMarkdown(row[1])}`;
        const scroll = stripMarkdown(row[1]);
        assert.equal(numberFrom(row[2]), 0, `${label}: ${numberFrom(row[2])} floating control(s) still sit over the list`);
        // "scrolled to the bottom and the last row is whole" is the DoD's own words; a top row is
        // there to show that nothing floats over the list from the other end, not to repeat it.
        const lastRow = assertFilled(row[5], `${label}: what the last row looks like`);
        if (scroll === 'bottom') {
            assert.equal(lastRow, 'fully-visible', `${label}: the last row is recorded as ${JSON.stringify(lastRow)}`);
        }
        assert.equal(stripMarkdown(row[6]), 'pass', `${label}: verdict is ${JSON.stringify(row[6])}`);
        if (screen === 'tree') {
            assert.equal(numberFrom(row[3]), 0, `${label}: ${numberFrom(row[3])} pick-image entr(ies) are still on the tree screen`);
            assert.equal(numberFrom(row[4]), 0, `${label}: ${numberFrom(row[4])} toolbar node(s) are still on the tree screen`);
        }
    }
});

// T-32 DoD 6 measured the sync status UI: a chip in the quick-search row on the tree screen in the
// normal state, and two "icon + one line" strips when a sync ran or failed. **M5 DoD 6 was cancelled by
// CRD 0023 (2026-11-19, accepted by the user)** and T-51 deleted all three surfaces, so this test no
// longer requires any state screenshot or any chip/strip reading. What it requires now is the rule that
// keeps a cancelled item honest in a record that is never rewritten:
//
//   1. the evidence records the cancellation in so many words - T-51 or CRD 0023, plus "deleted" or
//      "cancelled", on a line that is about the sync status at all (the CRD's own wording: 证据里
//      「记录『已删除』即可」);
//   2. a recording of `Sync chip = yes` or `Status strip = icon+line` may survive **only inside a section
//      that carries that cancellation note** - evidence is a snapshot of a device run and must not be
//      rewritten (the crew's append-never-overwrite habit), so archiving the pre-T-51 reading is fine;
//      leaving it standing with nothing to say it is history is not, because that is how this suite
//      would go on "verifying" three surfaces the product no longer has.
test('T-32 DoD 6 (cancelled by CRD 0023): the evidence records the deletion, and any chip/strip reading left is stamped as history', () => {
    const { markdown } = readEvidence();
    const lines = markdown.split(/\r?\n/).map((line) => stripMarkdown(line));

    const RECORDS_DELETION = /(T-51|CRD\s*0023)/;
    const DELETED = /(删除|已删|移除|取消|不再|removed|deleted|cancel)/i;
    const isDeletionNote = (line) => RECORDS_DELETION.test(line) && DELETED.test(line);

    // ① The file as a whole says it once, so a reader of the top of the document is not misled.
    assert.ok(
        lines.some(isDeletionNote),
        'the evidence nowhere records that the sync status UI was deleted. M5 DoD 6 was cancelled by ' +
            'CRD 0023 and T-51 removed the chip, the two status strips and the panel; one line naming ' +
            'T-51 or CRD 0023 and saying "deleted"/"cancelled" is what this assertion asks for. ' +
            'No such line was found in ' + JSON.stringify(readEvidence().file)
    );

    // ③ Group the file into `## ` sections, because "stamped as history" is a property of a section:
    //    the note has to sit where the reading is, or a reader of that section still believes it.
    const sections = [];
    let current = { heading: '(before the first heading)', body: [] };
    for (const line of markdown.split(/\r?\n/)) {
        if (/^##(?!#)\s+\S/.test(line)) {
            sections.push(current);
            current = { heading: stripMarkdown(line), body: [] };
            continue;
        }
        current.body.push(line);
    }
    sections.push(current);
    const stamped = (section) => section.body.some((line) => isDeletionNote(stripMarkdown(line)));

    // ④ Every reading of the deleted surfaces must sit in a stamped section. "A reading" is precise:
    //    a table whose header names the chip or the strip (the `| Screen | State | Sync chip | Status
    //    strip | Verdict |` shape of §4) and a row of it that still says the surface was there. Read
    //    that way, §1's manifest samples (`| path | sha256 | yes |`) are not sync-status readings at all.
    const unstamped = [];
    for (const section of sections) {
        const text = section.body.join('\n');
        for (const table of parseTables(text)) {
            const namesSyncSurface = table.header.some((cell) => /sync\s*chip|status\s*strip/i.test(stripMarkdown(cell)));
            if (!namesSyncSurface) {
                continue;
            }
            for (const row of table.rows) {
                const plain = stripMarkdown(row.join(' | '));
                if (/icon\+line/i.test(plain) || row.some((cell) => stripMarkdown(cell) === 'yes')) {
                    if (!stamped(section)) {
                        unstamped.push(`§「${section.heading}」: ${plain}`);
                    }
                }
            }
        }
    }
    assert.deepEqual(
        unstamped,
        [],
        'the evidence still records the deleted sync surfaces as present, in a section that says ' +
            'nothing about T-51 / CRD 0023, so a reader of that section takes a pre-deletion reading for ' +
            'current behaviour. Either take the reading out, or stamp the section (a line naming T-51 or ' +
            'CRD 0023 and saying deleted/cancelled):\n  ' + unstamped.join('\n  ')
    );

    const stampedCount = sections.filter(stamped).length;
    console.log(
        `# T-32 DoD 6 (cancelled by CRD 0023): the deletion is recorded; ${stampedCount} section(s) ` +
            'stamped, no unstamped chip/strip claim left'
    );
});

test('T-32 DoD 7: the two themes clear their contrast bars, recomputed from the recorded colours', () => {
    const { tables } = readEvidence();
    const table = tableWithHeader(tables, ['Theme', 'Kind', 'Background', 'Foreground', 'Ratio', 'Threshold', 'Verdict']);
    assert.ok(table, 'the evidence has no contrast table headed `| Theme | Kind | Background | Foreground | Ratio | Threshold | Verdict |`');

    const themes = new Set(table.rows.map((row) => stripMarkdown(row[0])));
    for (const theme of ['light', 'dark']) {
        assert.ok(themes.has(theme), `the contrast table has no ${theme} row`);
    }

    for (const row of table.rows) {
        const [theme, kind, background, foreground, stated, threshold, verdict] = row.map((cell) => stripMarkdown(cell));
        const label = `${theme}/${kind}`;
        const recomputed = contrastRatio(background, foreground);
        assert.ok(
            Math.abs(recomputed - Number(stated)) <= 0.05,
            `${label}: the table states ${stated}:1 and ${foreground} on ${background} is ${recomputed.toFixed(2)}:1`
        );
        assert.equal(Number(threshold), kind === 'text' ? 4.5 : 3, `${label}: the threshold is recorded as ${threshold}`);
        assert.ok(recomputed >= Number(threshold), `${label}: ${recomputed.toFixed(2)}:1 is under ${threshold}:1`);
        assert.equal(verdict, 'pass', `${label}: verdict is ${JSON.stringify(verdict)}`);
    }

    for (const theme of ['light', 'dark']) {
        const kinds = table.rows
            .filter((row) => stripMarkdown(row[0]) === theme)
            .map((row) => stripMarkdown(row[1]));
        assert.ok(kinds.includes('text'), `the ${theme} theme has no body-text row`);
        assert.ok(kinds.includes('glyph'), `the ${theme} theme has no glyph/icon row`);
    }
});

test('T-32 DoD 8: at 130% the title stays inside its row and the rows stay apart', () => {
    const { tables } = readEvidence();
    const table = tableWithHeader(tables, ['Check', 'At 100%', 'At 130%', 'Threshold', 'Verdict']);
    assert.ok(table, 'the evidence has no 130% table headed `| Check | At 100% | At 130% | Threshold | Verdict |`');
    assert.equal(table.rows.length, 2, `the 130% table has ${table.rows.length} row(s); the DoD asks for the two checks, one row each`);

    const byCheck = new Map(table.rows.map((row) => [stripMarkdown(row[0]), row]));
    const fitting = byCheck.get('scrollHeight<=clientHeight');
    assert.ok(fitting, 'the 130% table has no `scrollHeight<=clientHeight` row');
    const overlap = byCheck.get('adjacent-row-rect-overlap');
    assert.ok(overlap, 'the 130% table has no `adjacent-row-rect-overlap` row');

    // "scrollHeight <= clientHeight": both values are recorded, and the inequality really holds.
    for (const column of [1, 2]) {
        const stated = stripMarkdown(fitting[column]);
        const match = /([\d.]+)\s*<=\s*([\d.]+)/.exec(stated);
        assert.ok(match, `the ${column === 1 ? '100%' : '130%'} cell of the fitting check has no "a <= b": ${JSON.stringify(stated)}`);
        const [content, box] = [Number(match[1]), Number(match[2])];
        assert.ok(content <= box, `at ${column === 1 ? '100%' : '130%'} the content is ${content} and the box only ${box}`);
    }
    assert.ok(
        Number(/^([\d.]+)/.exec(stripMarkdown(fitting[2]))[1]) > Number(/^([\d.]+)/.exec(stripMarkdown(fitting[1]))[1]),
        'the 130% column is not taller than the 100% column, so the size was not really turned up'
    );

    // "adjacent rows do not overlap": outside-row overlap may be the one-pixel rounding of a
    // fractional row height, but the ink bands themselves must stay apart.
    const at130 = stripMarkdown(overlap[2]);
    const overlapPx = /(\d+)\s*physical px/.exec(at130);
    assert.ok(overlapPx, `the 130% cell of the overlap check has no "N physical px": ${JSON.stringify(at130)}`);
    const gap = /ink gap\s+([\d.]+)\s*vp/.exec(at130);
    assert.ok(gap, `the 130% cell of the overlap check has no "ink gap N vp": ${JSON.stringify(at130)}`);
    assert.ok(Number(overlapPx[1]) <= 1, `adjacent row boxes overlap by ${overlapPx[1]} physical px, more than the one-pixel rounding`);
    assert.ok(Number(gap[1]) > 0, `the ink bands leave no gap between adjacent rows (${gap[1]} vp)`);
    assert.equal(stripMarkdown(overlap[4]), 'pass', `the overlap check's verdict is ${JSON.stringify(overlap[4])}`);
    assert.equal(stripMarkdown(fitting[4]), 'pass', `the fitting check's verdict is ${JSON.stringify(fitting[4])}`);
});
