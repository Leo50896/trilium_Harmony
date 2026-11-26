// QA case T-20-8 — traces to T-20 DoD item 3 in tasks.md v10
// ("扫 hilog，`[HTTP] listening … port=<p>` 抽出的端口集合必须恰为 `{19281}`; 不是包含，是恰好").
//
// It proves two things, and both are needed for the claim "the port is fixed" to mean
// anything:
//
//   1. AFTER the fix, every `[HTTP] listening` line in the two post-fix logs reports
//      `19281` and nothing else. The set is compared exactly - a single extra port here
//      is the silent-data-loss failure: `http://127.0.0.1:<port>` is the origin, and
//      OPFS / IndexedDB / localStorage / the service-worker registration are all
//      partitioned by origin, so a new port on every boot means a brand-new empty
//      database while the old one sits unreadable on disk.
//   2. BEFORE the fix, a log really does show another port. Without this half the
//      evidence would only prove "nothing ever went wrong here", which is not the same
//      claim as "this defect happened and was fixed".
//
// Scope note: this case reads only the three logs named below. The DoD's wording
// ("只扫 T-20 这次跑出来的 hilog 文件") does not by itself separate the pre-fix runs from
// the post-fix ones, and `hilog-seg3-boot.txt` is a pre-fix run of T-20; that wording is
// reported to the PM rather than resolved here.
//
// Where the evidence lives: this job keeps its documents outside the repository, and the
// case finds them without a hard-coded absolute path - `QA_DOCS_HOME`, then `docsHome` in
// `.dsh-crew/jobs/<job>/state.json`, then `<repo>/docs`.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, '..', '..');
const JOB_SLUG = 'trilium-harmony-web';

/** The port the contract pins (web-host.md C2 / tasks.md "十件事" item 10). */
const FIXED_PORT = '19281';
/** Written after `port: LOOPBACK_PORT` replaced `port: 0`. */
const POST_FIX_LOGS = ['hilog-seg3-fixed-reboot.txt', 'hilog-seg3-after-fixes.txt'];
/** Written before the fix: this is the run that lost the note. */
const PRE_FIX_LOG = 'hilog-seg3-boot.txt';

function docsHome() {
    const candidates = [];
    if (process.env.QA_DOCS_HOME) {
        candidates.push(process.env.QA_DOCS_HOME);
    }
    const statePath = join(repoRoot, '.dsh-crew', 'jobs', JOB_SLUG, 'state.json');
    if (existsSync(statePath)) {
        try {
            const state = JSON.parse(readFileSync(statePath, 'utf8'));
            if (typeof state.docsHome === 'string' && state.docsHome.length > 0) {
                candidates.push(state.docsHome);
            }
        } catch {
            // A broken state file only removes this candidate; the logs are the subject.
        }
    }
    candidates.push(join(repoRoot, 'docs'));

    // `docsHome` names the job home; the evidence hangs off its `docs/` child. Accept both.
    for (const candidate of candidates) {
        if (!candidate) {
            continue;
        }
        if (existsSync(join(candidate, 'evidence', 'M1'))) {
            return candidate;
        }
        if (existsSync(join(candidate, 'docs', 'evidence', 'M1'))) {
            return join(candidate, 'docs');
        }
    }
    return null;
}

function evidencePath(name) {
    const home = docsHome();
    assert.ok(home !== null,
        'cannot find the docs home: none of QA_DOCS_HOME, `docsHome` in .dsh-crew/jobs/' + JOB_SLUG
        + '/state.json, or <repo>/docs holds evidence/M1. Set QA_DOCS_HOME to the job\'s docs folder.');
    const path = join(home, 'evidence', 'M1', name);
    assert.ok(existsSync(path), 'the evidence file this item rests on is missing: ' + path);
    return path;
}

/**
 * One hilog dump as text.
 *
 * qa/gaps.md G4 records that some dumps in this evidence folder are UTF-16LE (the
 * product of a PowerShell `>` redirection) and are unreadable as UTF-8. The three logs
 * this case reads are UTF-8 today, so the decode is decided by the byte-order mark
 * rather than assumed: a future re-dump cannot turn "no line found" into a false red.
 */
function readLog(name) {
    const raw = readFileSync(evidencePath(name));
    if (raw.length >= 2 && raw[0] === 0xFF && raw[1] === 0xFE) {
        return raw.toString('utf16le').replace(/^\uFEFF/, '');
    }
    return raw.toString('utf8').replace(/^\uFEFF/, '');
}

/** Every `[HTTP] listening ... port=<p>` line of one hilog file, port kept as a string. */
function listeningLines(name) {
    const lines = [];
    for (const line of readLog(name).split(/\r?\n/)) {
        const match = /\[HTTP\] listening\b.*?\bport=(\d+)/.exec(line);
        if (match !== null) {
            lines.push({ port: match[1], line: line.trim() });
        }
    }
    return lines;
}

test('DoD 3: after the fix the listening port set is exactly {19281} in both post-fix logs', (t) => {
    for (const name of POST_FIX_LOGS) {
        const found = listeningLines(name);
        assert.ok(found.length > 0,
            name + ' contains no `[HTTP] listening ... port=` line, so "the port is fixed" is unproven by it');

        const ports = [...new Set(found.map((entry) => entry.port))].sort();
        found.forEach((entry) => t.diagnostic(name + ': ' + entry.line));
        assert.deepEqual(ports, [FIXED_PORT],
            name + ' reports the listening port set {' + ports.join(', ') + '} but T-20 DoD 3 requires '
            + 'exactly {' + FIXED_PORT + '} - any other port is a different origin, and a different origin '
            + 'means the user\'s database is silently unreachable on the next launch.\n'
            + found.map((entry) => '  ' + entry.line).join('\n'));
    }
});

test('DoD 3: before the fix one log really shows a port other than 19281', () => {
    const found = listeningLines(PRE_FIX_LOG);
    assert.ok(found.length > 0,
        PRE_FIX_LOG + ' contains no `[HTTP] listening ... port=` line, so it cannot show the defect that '
        + 'the port fix addressed (this half would otherwise pass for the wrong reason)');

    const other = found.filter((entry) => entry.port !== FIXED_PORT);
    assert.ok(other.length > 0,
        PRE_FIX_LOG + ' reports only port ' + FIXED_PORT + ', so this log cannot be the pre-fix run: the '
        + 'evidence no longer shows that the random-port defect actually happened.\n'
        + found.map((entry) => '  ' + entry.line).join('\n'));
});
