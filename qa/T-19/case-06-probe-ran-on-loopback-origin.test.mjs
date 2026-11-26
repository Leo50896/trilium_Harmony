// T-19 DoD item 3 (case list item 7) — proves: the same 12-row probe really ran
// on the LOOPBACK origin, not on the `trilium://localhost` scheme page, and its
// raw values were kept in the hilog evidence.
//
// Evidence read: `docs/evidence/M1/hilog-loopback*.txt`. The row count is checked
// inside the probe dump, because a probe run emits one `[PROBE:loopback] {json}`
// line whose `items` object holds the 12 rows — counting `[PROBE:` log lines
// instead would count runs, not rows.
//
// The origin is checked against the port THIS run's server reported
// (`[HTTP] listening … port=<p>`), not against a fixed 19281: T-19 ran on an
// ephemeral port, and "the port never changes" is T-20's rule (tasks.md v10,
// T-20 DoD 3). What this row has to prove is "loopback origin, and the same
// instance", and that is what is asserted.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { tmpdir } from 'node:os';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, '..', '..');

const PROBE_MARK = '[PROBE:loopback]';
const ROW_COUNT = 12; // tasks.md v10 T-19 DoD 3: rows 1-9, 10a, 10b, 11

/**
 * Locate the job's `docs/evidence/M1`, independently of the working directory.
 *
 * The crew keeps a job's documents outside the repository, so this case cannot
 * assume `docs/` sits under the repository root. Order tried:
 *   1. `$QA_DOCS_HOME` (a docs home given explicitly: `<home>/docs/evidence/M1`
 *      or `<home>/evidence/M1`);
 *   2. `<repo>/docs/evidence/M1`, for a job that keeps its documents in-tree;
 *   3. `<tmp>/dsh-crew/<repo path with ':' and separators replaced by '-'>/<job>/docs/evidence/M1`.
 * When none exists the case FAILS and prints every path it tried: a skipped
 * evidence check reports green while proving nothing.
 */
function locateEvidenceDir() {
    const tried = [];
    const candidates = [];
    const home = process.env.QA_DOCS_HOME;
    if (home) {
        candidates.push(join(home, 'docs', 'evidence', 'M1'));
        candidates.push(join(home, 'evidence', 'M1'));
    }
    candidates.push(join(repoRoot, 'docs', 'evidence', 'M1'));
    const repoKey = repoRoot
        .replace(/[\\/]+$/, '')
        .replace(/:/g, '')
        .replace(/^[\\/]+/, '')
        .replace(/[\\/]+/g, '-');
    const jobsRoot = join(tmpdir(), 'dsh-crew', repoKey);
    if (existsSync(jobsRoot)) {
        for (const job of readdirSync(jobsRoot)) {
            candidates.push(join(jobsRoot, job, 'docs', 'evidence', 'M1'));
        }
    }
    for (const dir of candidates) {
        tried.push(dir);
        if (existsSync(dir)) {
            return { dir, tried };
        }
    }
    return { dir: '', tried };
}

/**
 * Read a log file whose encoding depends on HOW it was captured: the raw
 * `hdc shell "hilog -x" > file.txt` dumps on this machine are UTF-16LE (Windows
 * PowerShell redirection), the filtered ones are UTF-8. Decoding everything as
 * UTF-8 would silently find no `[PROBE:` marker at all.
 */
function readLogText(file) {
    const bytes = readFileSync(file);
    if (bytes.length > 1 && bytes[0] === 0xff && bytes[1] === 0xfe) {
        return bytes.toString('utf16le');
    }
    if (bytes.length > 2 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) {
        return bytes.toString('utf8').substring(1);
    }
    return bytes.toString('utf8');
}

/** One pass over a log: the probe dumps it holds and the ports its server announced. */
function scanLog(file) {
    const text = readLogText(file);
    const probes = [];
    let malformed = 0;
    for (const line of text.split(/\r?\n/)) {
        const at = line.indexOf(PROBE_MARK);
        if (at < 0) {
            continue;
        }
        const payload = line.substring(at + PROBE_MARK.length).trim();
        try {
            probes.push(JSON.parse(payload));
        } catch (error) {
            malformed += 1;
        }
    }
    const listenPorts = [];
    const listenPattern = /\[HTTP\] listening[^\r\n]*?\bport=(\d+)/g;
    let match = listenPattern.exec(text);
    while (match !== null) {
        listenPorts.push(match[1]);
        match = listenPattern.exec(text);
    }
    return { name: basename(file), probes, malformed, listenPorts };
}

function loopbackLogFiles(evidenceDir) {
    if (!evidenceDir) {
        return [];
    }
    return readdirSync(evidenceDir)
        .filter((name) => /^hilog-loopback.*\.txt$/.test(name))
        .sort()
        .map((name) => join(evidenceDir, name));
}

const located = locateEvidenceDir();
const logFiles = loopbackLogFiles(located.dir);
const scans = logFiles.map(scanLog);
const allProbes = scans.flatMap((scan) => scan.probes.map((probe) => ({ scan, probe })));

const EVIDENCE_HELP = 'Looked for docs/evidence/M1 under: ' + located.tried.join(' | ')
    + '. If the job keeps its documents elsewhere, point QA_DOCS_HOME at that docs home '
    + '(it must contain docs/evidence/M1 or evidence/M1).';

test('DoD 3: the loopback log batch exists and carries probe output', () => {
    assert.notEqual(located.dir, '', 'no evidence directory found. ' + EVIDENCE_HELP);
    assert.ok(logFiles.length > 0,
        'no hilog-loopback*.txt under ' + located.dir + ' - the batch this row is judged on is missing');

    const malformed = scans.reduce((sum, scan) => sum + scan.malformed, 0);
    assert.ok(allProbes.length > 0,
        'not one parseable ' + PROBE_MARK + ' line in ' + logFiles.length + ' log(s) ('
        + malformed + ' unparseable). Without a probe dump there is no proof the probe page ran at all.');
});

test('DoD 3: every probe dump in the batch came from the loopback origin', () => {
    assert.ok(allProbes.length > 0, 'no probe dump to judge (see the previous test)');
    const problems = [];
    for (const { scan, probe } of allProbes) {
        const origin = String(probe?.meta?.origin ?? '');
        const url = String(probe?.meta?.url ?? '');
        if (!/^http:\/\/127\.0\.0\.1:(\d+)$/.test(origin)) {
            problems.push(scan.name + ': meta.origin is ' + JSON.stringify(origin)
                + ', not a loopback origin (http://127.0.0.1:<port>)');
            continue;
        }
        if (!url.startsWith(origin + '/')) {
            problems.push(scan.name + ': meta.url ' + JSON.stringify(url)
                + ' is not on the origin it reports (' + origin + ')');
        }
        if (origin.includes('trilium://') || url.startsWith('trilium://')) {
            problems.push(scan.name + ': the probe ran on the scheme page, not on loopback: ' + url);
        }
    }
    assert.deepEqual(problems, [], 'probe dumps that did not run on the loopback origin:\n' + problems.join('\n'));
});

test('DoD 3: the 12 rows are all present and each one carries a raw value', () => {
    assert.ok(allProbes.length > 0, 'no probe dump to judge (see the first test)');
    const problems = [];
    for (const { scan, probe } of allProbes) {
        const items = probe?.items;
        if (items === null || typeof items !== 'object') {
            problems.push(scan.name + ': the dump has no items object');
            continue;
        }
        const keys = Object.keys(items);
        if (keys.length !== ROW_COUNT) {
            problems.push(scan.name + ': ' + keys.length + ' row(s), expected ' + ROW_COUNT
                + ' (1-9, 10a, 10b, 11) - got: ' + keys.join(','));
        }
        for (const key of keys) {
            const status = items[key]?.status;
            if (typeof status !== 'string' || status.trim() === ''
                || ['undefined', 'null', 'n/a', 'tbd', '?', '-'].includes(status.trim().toLowerCase())) {
                problems.push(scan.name + ': row ' + key + ' has no decidable status ('
                    + JSON.stringify(status) + ')');
            }
        }
    }
    assert.deepEqual(problems, [], 'the 12 rows are not all there / not all valued:\n' + problems.join('\n'));
});

test('DoD 3: the probe page ran on the very port that run announced', () => {
    // The probe dump and the "[HTTP] listening … port=<p>" line must belong to the
    // same process: a page loaded from some other server instance would prove
    // something else entirely, and that is exactly what a stale origin hides.
    assert.ok(allProbes.length > 0, 'no probe dump to judge (see the first test)');
    const problems = [];
    for (const { scan, probe } of allProbes) {
        const origin = String(probe?.meta?.origin ?? '');
        const portMatch = /^http:\/\/127\.0\.0\.1:(\d+)$/.exec(origin);
        if (portMatch === null) {
            continue; // already reported by the origin test
        }
        const port = portMatch[1];
        if (scan.listenPorts.length === 0) {
            problems.push(scan.name + ': no "[HTTP] listening … port=" line, so the probe port '
                + port + ' cannot be tied to the server that answered it');
        } else if (!scan.listenPorts.includes(port)) {
            problems.push(scan.name + ': the probe ran on port ' + port
                + ', but this log announced only ' + scan.listenPorts.join(','));
        }
    }
    assert.deepEqual(problems, [], 'the probe origin does not match the announced port:\n' + problems.join('\n'));
});
