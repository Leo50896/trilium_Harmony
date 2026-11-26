// Evidence case, T-10 - the reader side of `docs/design/api/host-events.md` (carrier 3, the derived
// evidence file) plus the four sealed artefacts under `docs/evidence/M0/`.
//
// The task row's DoD, item by item, and where each one is checked here:
//
//   1. four evidence files inside the repository, each carrying `command`/`at` (an ISO-8601 UTC
//      instant)/`git`, `measure.json` also `manifest`; `measure-raw.txt` holds whitelisted lines
//      only and no header; `rebuild.txt` is the raw output of two builds
//                                                           -> cases 1, 2 and 3
//   2. `measure.json` was written by `node compatibility/measure/measure-device.mjs --write
//      docs/evidence/M0/measure.json`; `raw` is an array of lines; `raw_file` optional; no `gate`
//                                                           -> case 3
//   3. `measure-raw.txt`: the closed whitelist of `host-events.md` §Rules has zero outside hits,
//      and `[MEASURE-DIAG]` never gets in                    -> case 4
//   4. the readings are compared with the CURRENT `compatibility/spec/tokens.json`, slot by slot,
//      under the same `schema: 1` gate the table's three other readers hold; one changed expectation
//      in a temporary table goes red naming slot/expected/actual
//                                                           -> cases 5, 6 and 7
//   5. CRD 0003: unpack the signed HAP, scan `ets/modules.abc` - the three debug API names zero,
//      the `[MEASURE]` and `page-report.json` literals present; when it cannot be found, red and
//      every path tried printed                               -> case 7
//   6. two builds of this checkout give the same manifest hash and the same packed-files /
//      packed-bytes (M0 DoD 5)                                -> case 8
//
// Two things are load-bearing and are read out of the contract rather than invented:
//
//  - The whitelist is a CLOSED set (`host-events.md` §Rules): a line is either one of the three
//    shapes or it is not in the evidence at all. `[MEASURE-DIAG]`, `[APP] http`,
//    `[HTTP] loadUrl attempt=… <url>`, `[PROBE]*` and `[HOSTDELIVER]*` have no "kept as it is"
//    exception, and a whitelist with one would not be a whitelist.
//  - `gate` lives in the app's private `page-report.json` only (`host-events.md` v8 §Format). The
//    evidence has no such key and this case must not ask for one: the PC cannot read that file.
//
// Red first. This file was written before any evidence existed, and its first run was red on
// "0 of 4 file(s) are not where this case looked" with every path printed - that is the run the
// report shows. Nothing here touches a device, starts a build or goes to the network: the four
// files are read, the signed HAP is unpacked with `tar`, and every other input is a temporary copy
// of a file that is already in the repository (qa/gaps.md G6 keeps builds out of the shared suite).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { judge, parseLines } from '../../compatibility/measure/judge.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, '..', '..');

/** The one directory the four evidence files live in - `T-10`'s file list names each of them. */
const EVIDENCE_REL = 'docs/evidence/M0';

/**
 * The four files, in the order the task row lists them, and the key each is loaded under.
 *
 * They are two kinds of artefact and both are sealed: `measure.json` + `measure-raw.txt` are the
 * measurement as the PC command wrote it, `device-test.json` is what the emulator answered, and
 * `rebuild.txt` is the two builds' own output. A missing one is a red, never a skip.
 */
const EVIDENCE_FILES = [
    { key: 'measure', name: 'measure.json' },
    { key: 'raw', name: 'measure-raw.txt' },
    { key: 'deviceTest', name: 'device-test.json' },
    { key: 'rebuild', name: 'rebuild.txt' }
];

/** The token table this case judges against - read every run, never copied into this file. */
const TOKENS_REL = 'compatibility/spec/tokens.json';
/** The signed HAP CRD 0003 says to unpack, and the build product it falls back to. */
const SIGNED_HAP_REL = 'entry/build/default/outputs/default/entry-default-signed.hap';
const INTERMEDIATES_REL = 'entry/build/default/intermediates';
/** The module bytecode inside the HAP: not at the root, one directory down (CRD 0003). */
const MODULES_ABC_IN_HAP = 'ets/modules.abc';
/** The evidence command, verbatim from `host-events.md` §Format carrier 3 and the task row. */
const MEASURE_COMMAND = 'node compatibility/measure/measure-device.mjs --write docs/evidence/M0/measure.json';
/** The build command whose two runs `rebuild.txt` seals. */
const BUILD_COMMAND = 'node compatibility/build/build-hap.mjs';

/** The debug API names CRD 0003 requires to be absent from the shipped bytecode. */
const DEBUG_API_NAMES = ['setWebDebuggingAccess', 'webDebug', 'devtools'];
/** The two literals that prove the measurement code really is in the shipped bundle (CRD 0003). */
const REQUIRED_LITERALS = ['[MEASURE]', 'page-report.json'];
/** The closed whitelist of `host-events.md` §Rules: these three shapes, and nothing else. */
const APP_PAGE_FIELDS = ['n', 'segment', 'elapsedMs', 'pid', 'uptime'];

/**
 * An ISO-8601 instant in UTC - a day, a time, and the `Z` that makes it an instant.
 *
 * A bare day is NOT enough for a header `at`: two runs or two builds on one day are the ordinary
 * case, and the header exists to say which one a seal is (`host-events.md` v9 §Format, and
 * `T-10`'s DoD item 1). This case pinned the day-only form once and that is exactly why the default
 * suite could not see `rebuild.txt` still carrying one; the negative case below keeps that from
 * coming back.
 */
const ISO_INSTANT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,6})?Z$/;
/** A commit id, in the form `git rev-parse HEAD` prints it. */
const GIT_SHA = /^[0-9a-f]{40}$/;

// ---------------------------------------------------------------------------
// where the evidence is, and what a missing one prints
// ---------------------------------------------------------------------------

/**
 * The directories the evidence may sit in: the checkout this case belongs to, and the checkout the
 * command was started from. They are the same directory in the normal run and differ when somebody
 * runs the file from elsewhere - which is exactly the case that used to need a second guess.
 *
 * `roots` exists for one reason: the case has to prove that a deleted file is red, and it does that
 * against a copy in a temporary directory rather than by touching the sealed originals.
 */
function evidenceRoots(roots) {
    const list = roots === undefined || roots === null
        ? [resolve(repoRoot, EVIDENCE_REL), resolve(process.cwd(), EVIDENCE_REL)]
        : roots.map((root) => resolve(root));
    return [...new Set(list)];
}

/**
 * Every path this case tries for one file: the absolute form, then the form relative to the current
 * directory when it is shorter to read. Both are printed when the file is not there, because the
 * reader's first question is "where did it look".
 */
function candidatePaths(name, roots) {
    const paths = [];
    for (const root of evidenceRoots(roots)) {
        const absolute = join(root, name);
        paths.push(absolute);
        const shown = relative(process.cwd(), absolute);
        if (shown !== '' && !shown.startsWith('..')) {
            paths.push(shown);
        }
    }
    return [...new Set(paths)];
}

/**
 * Loads the four files, or throws one error naming every one that is not there and every path it
 * tried for it. The DoD's "delete any evidence file -> red and print ALL the paths tried" is this
 * function, and case 1 drives it four times against a sandbox.
 */
function loadEvidence(roots) {
    const found = {};
    const missing = [];
    for (const entry of EVIDENCE_FILES) {
        const tried = candidatePaths(entry.name, roots);
        const hit = tried.find((candidate) => existsSync(candidate));
        if (hit === undefined) {
            missing.push({ name: entry.name, tried: tried });
        } else {
            found[entry.key] = hit;
        }
    }
    if (missing.length > 0) {
        throw new Error(missingEvidenceReport(missing));
    }
    return found;
}

/** The red text: what is missing, and every path that was tried for it. */
function missingEvidenceReport(missing) {
    const lines = ['evidence: ' + missing.length + ' of ' + EVIDENCE_FILES.length + ' file(s) are not '
        + 'where this case looked; if one was deleted, put it back - the case reads them:'];
    for (const entry of missing) {
        lines.push('  missing ' + entry.name + '; every path tried:');
        for (const path of entry.tried) {
            lines.push('    ' + path);
        }
    }
    return lines.join('\n');
}

function readJson(path) {
    return JSON.parse(readFileSync(path, 'utf8'));
}

/**
 * The token table, behind the gate every reader of it holds: `schema: 1` (`tokens-spec.md` §Rules).
 *
 * `tokens.mjs`, `PageReport.ets` and `judge.mjs` all refuse a table that is not schema 1; this case
 * reads the same file to compare readings against it, so it refuses one too instead of trusting
 * whatever `tokens` array it finds. The message carries the value that was found: a red that says
 * only "wrong schema" sends the reader back to look for it.
 */
function readTokenTable(path) {
    const table = readJson(path);
    const schema = table === null || typeof table !== 'object' ? undefined : table.schema;
    if (schema !== 1) {
        throw new Error(path + ' is schema ' + JSON.stringify(schema) + ', not 1 - the reader takes '
            + 'schema 1 as its gate (tokens-spec.md §Rules)');
    }
    return table;
}

function escapeForRegExp(text) {
    return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

// ---------------------------------------------------------------------------
// case 1 - the four files are there, and a deleted one is red with every path printed
// ---------------------------------------------------------------------------

test('T-10 DoD 1: the four evidence files are in the repository, and deleting any one is red', () => {
    const found = loadEvidence();
    assert.deepEqual(Object.keys(found).sort(), ['deviceTest', 'measure', 'raw', 'rebuild'],
        'all four evidence files have to be loadable; this case read ' + JSON.stringify(found));

    // The negative half, once per file. The sealed originals are never moved: the four files are
    // copied into a temporary directory and exactly one of them is left out of the copy. The same
    // loader must then go red and print every path it looked at for the one that is gone.
    for (const victim of EVIDENCE_FILES) {
        const sandbox = mkdtempSync(join(tmpdir(), 't10-evidence-'));
        try {
            for (const entry of EVIDENCE_FILES) {
                if (entry.name !== victim.name) {
                    copyFileSync(found[entry.key], join(sandbox, entry.name));
                }
            }
            assert.throws(() => loadEvidence([sandbox]), (error) => {
                assert.ok(error.message.includes(victim.name),
                    'the red run has to name the file that is gone (' + victim.name + '):\n' + error.message);
                for (const tried of candidatePaths(victim.name, [sandbox])) {
                    assert.ok(error.message.includes(tried),
                        'the red run has to print every path it tried; ' + tried + ' is missing from:\n'
                        + error.message);
                }
                return true;
            }, 'deleting ' + victim.name + ' has to be red');
        } finally {
            rmSync(sandbox, { recursive: true, force: true });
        }
    }
});

// ---------------------------------------------------------------------------
// case 2 - the header each file carries
// ---------------------------------------------------------------------------

test('T-10 DoD 1: each evidence file carries its header, and measure.json also its manifest', () => {
    const found = loadEvidence();

    const measure = readJson(found.measure);
    assert.equal(measure.command, MEASURE_COMMAND,
        'measure.json has to be the output of the command the task row names, verbatim - not of a '
        + 'shortened form of it');
    // `measure.json` is written by `measure-device.mjs`; `host-events.md` v9 §Format asks for an
    // ISO-8601 UTC instant, and the command now writes one, so this case holds it to that shape.
    assert.match(String(measure.at), ISO_INSTANT,
        'measure.json\'s at is the instant the measurement was taken, in UTC - a bare day cannot say '
        + 'which run it was; it says ' + JSON.stringify(measure.at));
    assert.match(String(measure.git), /^[0-9a-f]{40}$/i, 'git is the commit the evidence was taken on');

    const manifest = measure.manifest;
    assert.ok(manifest !== null && typeof manifest === 'object',
        'measure.json carries manifest: it records WHICH build these readings came from (G24)');
    assert.match(String(manifest.sha256), /^[0-9a-f]{64}$/,
        'manifest.sha256 is a lower-case sha256 (host-events.md carrier 3 says lower case)');
    assert.ok(Number.isInteger(manifest['packed-files']) && manifest['packed-files'] > 0,
        'manifest.packed-files is a positive integer, got ' + JSON.stringify(manifest['packed-files']));
    assert.ok(Number.isInteger(manifest['packed-bytes']) && manifest['packed-bytes'] > 0,
        'manifest.packed-bytes is a positive integer, got ' + JSON.stringify(manifest['packed-bytes']));

    const deviceTest = readJson(found.deviceTest);
    const deviceCommand = String(deviceTest.command);
    assert.ok(deviceCommand.includes('aa test') && deviceCommand.includes('hdc install -r'),
        'device-test.json records the two commands CRD 0012 names (assembleHap + install -r, then '
        + 'aa test); it says: ' + deviceCommand);
    // A day cannot say WHICH run this file seals - two runs on one day are the ordinary case, and
    // this file is the record of exactly one of them. So `at` is the instant, in UTC, and the seal
    // also carries where that instant came from (`at_source`).
    assert.match(String(deviceTest.at), /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$/,
        'device-test.json\'s at is the instant of the sealed run (ISO-8601 UTC), not a bare day; it '
        + 'says ' + JSON.stringify(deviceTest.at));
    assert.match(String(deviceTest.at_source === undefined ? '' : deviceTest.at_source), /hilog|log|trace|mtime/i,
        'device-test.json says which log the instant was read from, so a reader can check it');
    assert.match(String(deviceTest.git), /^[0-9a-f]{40}$/i, 'device-test.json has git');
    assert.match(String(deviceTest.hap === undefined ? '' : deviceTest.hap.sha256), /^[0-9a-f]{64}$/,
        'device-test.json records hap.sha256 (CRD 0003 asks for the two sha256)');
    assert.match(String(deviceTest.modules_abc === undefined ? '' : deviceTest.modules_abc.sha256),
        /^[0-9a-f]{64}$/, 'device-test.json records modules_abc.sha256');

    // The four device-side assertions of T-09 are what this file seals: a run that is not green is
    // not evidence of anything, so the seal says so itself instead of leaving it to the log's reader.
    const assertions = deviceTest.assertions === undefined ? {} : deviceTest.assertions;
    for (const name of ['boot', 'page', 'overlay', 'safearea']) {
        const entry = assertions[name];
        assert.ok(entry !== undefined && typeof entry.case === 'string' && entry.case !== '',
            'device-test.json records the case that judged ' + name + ' (T-09\'s four assertions)');
        assert.equal(entry.result, 'pass', name + ' was ' + JSON.stringify(entry.result)
            + ' in the sealed run; a red device run is not evidence');
    }
    assert.match(String(deviceTest.summary), /Failure: 0, Error: 0/,
        'the sealed run\'s summary says nothing failed; it says: ' + deviceTest.summary);

    // The seal has to cover the run it quotes, not a subset of it: every case the sealed `aa test`
    // stdout shows must appear in `assertions` and be green there. A suite that grows a case after
    // the seal is taken otherwise goes on saying "the device suite is green" about a module version
    // that no longer exists.
    const finished = [...new Set((Array.isArray(deviceTest.output) ? deviceTest.output : [])
        .filter((line) => line.startsWith('OHOS_REPORT_STATUS: test='))
        .map((line) => line.substring('OHOS_REPORT_STATUS: test='.length).trim()))];
    const counts = /Tests run: (\d+)/.exec(String(deviceTest.summary));
    assert.ok(counts !== null, 'the summary states how many cases ran: ' + deviceTest.summary);
    assert.equal(finished.length, Number(counts[1]),
        'the sealed stdout shows ' + finished.length + ' case(s) but the summary says ' + counts[1]);
    const sealed = Object.values(assertions).filter((entry) => entry !== null && typeof entry === 'object');
    for (const name of finished) {
        const entry = sealed.find((candidate) => candidate.case === name);
        assert.ok(entry !== undefined, 'the sealed assertions say nothing about ' + name
            + ', a case the sealed run itself ran; the seal covers ' + JSON.stringify(sealed.map((e) => e.case)));
        assert.equal(entry.result, 'pass', name + ' is recorded as ' + JSON.stringify(entry.result));
    }

    const header = readRebuildHeader(readFileSync(found.rebuild, 'utf8'));
    assert.equal(header.command, BUILD_COMMAND,
        'rebuild.txt says which command produced the two runs it seals');
    assert.match(String(header.at), ISO_INSTANT,
        'rebuild.txt\'s at is the instant the second build finished, in UTC - a bare day cannot say '
        + 'which of two builds on one day this seal is; it says ' + JSON.stringify(header.at));
    assert.match(String(header.git), GIT_SHA, 'rebuild.txt carries the commit the builds were made on');
});

test('T-10 DoD 1: a dated "# at:" in rebuild.txt is red - the form this case used to pin', () => {
    // This case exists because this file once asserted `/^\d{4}-\d{2}-\d{2}$/` for that header: the
    // evidence could carry a bare day, the case agreed with it, and the default suite was green
    // while the DoD asked for an instant. So the shape is proved from both sides - the sealed file
    // passes, and the same text with the day put back is refused with the value in the message.
    const found = loadEvidence();
    const text = readFileSync(found.rebuild, 'utf8');
    const header = readRebuildHeader(text);
    assert.equal(Number.isNaN(Date.parse(header.at)), false,
        'the sealed at parses as a real instant: ' + JSON.stringify(header.at));
    assert.equal(header.at.endsWith('Z'), true, 'the sealed at ends in Z (UTC): ' + header.at);

    const dated = text.replace(/^# at: .*$/m, '# at: 2026-11-23');
    assert.notEqual(dated, text, 'the sealed file has a "# at:" line for this case to rewrite');
    assert.throws(() => readRebuildHeader(dated), (error) => {
        assert.match(error.message, /ISO-8601/, 'the refusal says what shape it wanted:\n' + error.message);
        assert.ok(error.message.includes('2026-11-23'),
            'the refusal prints the value it found:\n' + error.message);
        return true;
    }, 'a bare day in "# at:" has to be red');
});

// ---------------------------------------------------------------------------
// case 3 - measure.json: written by the command, `raw` is a line array, no `gate`
// ---------------------------------------------------------------------------

test('T-10 DoD 2: measure.json is schema 1, raw is a line array, runs_identical, and no gate key', () => {
    const found = loadEvidence();
    const measure = readJson(found.measure);

    assert.equal(measure.schema, 1, 'the reader gates on schema 1 (host-events.md §Format)');
    assert.equal(measure.runs_identical, true,
        'the two passes of one load must agree; runs_identical false means the page moved');
    assert.equal(Object.hasOwn(measure, 'gate'), false,
        'gate lives in the app\'s private page-report.json only (host-events.md v8); the evidence '
        + 'must have no such key and this case must not ask for one');
    assert.ok(Array.isArray(measure.raw), 'raw is an array of lines, not a path (CRD 0006)');
    assert.ok(measure.raw.length > 0, 'raw carries the whitelisted lines the readings came from');
    for (const line of measure.raw) {
        assert.equal(typeof line, 'string', 'every element of raw is one line of text');
        assert.equal(line.includes('\n'), false, 'raw is split into lines, one line per element');
    }

    // `raw_file` is optional: the command writes the lines inline and does not always repeat the
    // path. When it is there it has to point at a file whose lines ARE these lines.
    if (Object.hasOwn(measure, 'raw_file')) {
        const pointed = resolve(repoRoot, String(measure.raw_file));
        assert.ok(existsSync(pointed), 'raw_file names a file that exists: ' + pointed);
        assert.deepEqual(linesOf(readFileSync(pointed, 'utf8')), measure.raw,
            'raw_file and the inline raw array are the same lines');
    }

    // Every slot the table defines has to be recorded, and the recorded verdict is a boolean.
    const tokens = readTokenTable(resolve(repoRoot, TOKENS_REL)).tokens;
    for (const token of tokens) {
        const slot = measure.slots === undefined ? undefined : measure.slots[token.name];
        assert.ok(slot !== undefined, 'measure.json records the slot ' + token.name);
        assert.equal(typeof slot.value, 'string', 'slot ' + token.name + ' records a value');
        assert.notEqual(slot.value, '', 'slot ' + token.name + ' records a non-empty value');
        assert.equal(typeof slot.ok, 'boolean', 'slot ' + token.name + ' records ok as a boolean');
    }
    assert.deepEqual(Object.keys(measure.slots).sort(), tokens.map((token) => token.name).sort(),
        'the evidence has one slot per token and no slot the table does not define');
});

// ---------------------------------------------------------------------------
// case 4 - measure-raw.txt: the closed whitelist, and no header
// ---------------------------------------------------------------------------

/** Whether one line is one of the three whitelisted shapes; a reason when it is not. */
function whitelistViolation(line) {
    if (line.startsWith('[MEASURE] ')) {
        if (line.includes('[MEASURE-DIAG]')) {
            return 'a [MEASURE-DIAG] line is never evidence, whatever it says (host-events.md v8)';
        }
        return null;
    }
    if (line.startsWith('[APP] page ')) {
        for (const token of line.substring('[APP] page '.length).split(/\s+/)) {
            if (token === '') {
                continue;
            }
            const name = token.substring(0, token.indexOf('='));
            if (!APP_PAGE_FIELDS.includes(name)) {
                return '[APP] page keeps only ' + APP_PAGE_FIELDS.join('/') + ', and it carries ' + name;
            }
        }
        return null;
    }
    if (/^\[HTTP\] loopback entry port=\d+$/.test(line)) {
        return null;
    }
    return 'not one of the three whitelisted shapes ([MEASURE], [APP] page, [HTTP] loopback entry port=)';
}

function linesOf(text) {
    const lines = String(text).split(/\r?\n/);
    if (lines.length > 0 && lines[lines.length - 1] === '') {
        lines.pop();
    }
    return lines;
}

test('T-10 DoD 3: measure-raw.txt is whitelisted lines only, with no header and no [MEASURE-DIAG]', () => {
    const found = loadEvidence();
    const lines = linesOf(readFileSync(found.raw, 'utf8'));

    assert.ok(lines.length > 0, 'measure-raw.txt is not empty; the readings are lines');
    assert.ok(lines[0].startsWith('['),
        'measure-raw.txt carries no header - the first line is already a whitelisted line, not a '
        + '"command/at/git" block: ' + lines[0]);
    lines.forEach((line, index) => {
        const reason = whitelistViolation(line);
        assert.equal(reason, null, 'measure-raw.txt line ' + (index + 1) + ' is outside the closed '
            + 'whitelist: ' + reason + '\n  line: ' + line);
    });
    assert.equal(lines.some((line) => line.includes('[MEASURE-DIAG]')), false,
        '[MEASURE-DIAG] never enters the evidence (host-events.md v8 §Rules)');

    // The two files are one artefact split in two: what the command kept in `raw` is what was
    // written out. A pair that disagrees means one of them was edited by hand.
    const measure = readJson(found.measure);
    assert.deepEqual(lines, measure.raw, 'measure-raw.txt and measure.json\'s raw are the same lines');
});

// ---------------------------------------------------------------------------
// case 5 - the readings against the CURRENT token table
// ---------------------------------------------------------------------------

/** The verdict as the terminal rows a red run prints: this slot, this expectation, this reading. */
function reportLines(verdict) {
    const lines = ['slot                        expect                          actual                          result'];
    for (const row of verdict.rows) {
        lines.push(String(row.slot).padEnd(28) + String(row.expect).padEnd(32)
            + String(row.actual).padEnd(32) + (row.ok ? 'ok' : 'MISMATCH'));
    }
    for (const finding of verdict.findings) {
        lines.push(finding.code + ' slot=' + finding.slot + ' expect=' + finding.expect
            + ' actual=' + finding.actual + ' - ' + finding.message);
    }
    return lines.join('\n');
}

test('T-10 DoD 4: a token table that is not schema 1 is refused, and the refusal prints the value', () => {
    // `tokens-spec.md` §Rules: the reader takes `schema: 1` as its gate. The three readers that
    // already hold it are `tokens.mjs`, `PageReport.ets` and `judge.mjs`; this case reads the same
    // file, so it is the fourth reader and it does not get to be the one that trusts whatever it
    // finds. A table from another schema may have renamed or reshaped every field below `tokens`,
    // so every comparison this case makes would be made against the wrong document.
    const sandbox = mkdtempSync(join(tmpdir(), 't10-schema-'));
    try {
        const table = readJson(resolve(repoRoot, TOKENS_REL));
        assert.deepEqual(readTokenTable(resolve(repoRoot, TOKENS_REL)).tokens, table.tokens,
            'the table the rest of this case judges against is readable');

        table.schema = 2;
        const path = join(sandbox, 'tokens.json');
        writeFileSync(path, JSON.stringify(table, null, 2) + '\n', 'utf8');

        assert.throws(() => readTokenTable(path), (error) => {
            assert.match(error.message, /schema 2, not 1/,
                'the refusal has to print the schema it found, not only that it was wrong:\n'
                + error.message);
            return true;
        }, 'a table at schema 2 has to be refused by the reader of the table');
    } finally {
        rmSync(sandbox, { recursive: true, force: true });
    }
});

test('T-10 DoD 4: every recorded reading matches the current tokens.json, slot by slot', () => {
    const found = loadEvidence();
    const measure = readJson(found.measure);
    const tokens = readTokenTable(resolve(repoRoot, TOKENS_REL)).tokens;

    const readings = parseLines(measure.raw.join('\n'));
    assert.equal(readings.runs.length, 2,
        'one load is measured twice (host-events.md §Format); the evidence has ' + readings.runs.length
        + ' pass(es)');
    for (const run of readings.runs) {
        const names = new Set([...Object.keys(run.slots), ...Object.keys(run.absent)]);
        assert.equal(names.size, tokens.length,
            'run ' + run.run + ' has one line per token (' + tokens.length + '), it has ' + names.size);
    }

    const verdict = judge(readings, tokens);
    assert.equal(verdict.runsIdentical, true, 'run 1 and run 2 have to agree line for line:\n'
        + reportLines(verdict));
    assert.equal(verdict.rows.length, tokens.length,
        'the verdict has one row per token:\n' + reportLines(verdict));
    assert.deepEqual(verdict.findings, [], 'these readings are the current table:\n' + reportLines(verdict));

    // The sealed record has to agree with what the sealed lines say when they are judged again. A
    // slot whose recorded value differs from the one the lines give was written by something else.
    for (const row of verdict.rows) {
        const recorded = measure.slots[row.slot];
        assert.equal(recorded.value, row.actual,
            'measure.json recorded ' + row.slot + '=' + recorded.value + ', the sealed lines say '
            + row.actual + ':\n' + reportLines(verdict));
        assert.equal(recorded.expect, row.expect, 'measure.json recorded the expectation of ' + row.slot
            + ' as ' + recorded.expect + ', the current table makes it ' + row.expect);
        assert.equal(recorded.ok, row.ok, 'measure.json recorded ' + row.slot + ' ok=' + recorded.ok
            + ', judging the sealed lines gives ' + row.ok + ':\n' + reportLines(verdict));
    }
});

// ---------------------------------------------------------------------------
// case 6 - one changed expectation in a temporary table is a red, and it says which three things
// ---------------------------------------------------------------------------

/** The same size plus ten pixels: far outside every tolerance the table declares. */
function bumpLength(raw) {
    const match = /^(\d+(?:\.\d+)?)px$/.exec(String(raw));
    assert.notEqual(match, null, 'bumpLength wants a px value, got ' + JSON.stringify(raw));
    return (Number(match[1]) + 10) + 'px';
}

test('T-10 DoD 4: a changed expectation in a temporary table is red and names slot, expected, actual', () => {
    const found = loadEvidence();
    const measure = readJson(found.measure);
    const table = readTokenTable(resolve(repoRoot, TOKENS_REL));

    // The token to move: one that is judged by equality on a length, so the +10 is a difference and
    // not a tolerance question. Its new expectation is computed from the recorded reading, so no
    // number of the v1 table is written into this case (tokens-spec.md §Rules).
    const token = table.tokens.find((candidate) => (candidate.measure === undefined
        || candidate.measure.expect === undefined || candidate.measure.expect === 'equals')
        && candidate.kind === 'length');
    assert.ok(token !== undefined, 'the table has at least one length token judged by equality');
    const reading = measure.slots[token.name].value;
    const expectation = bumpLength(reading);
    token.value = expectation;

    const sandbox = mkdtempSync(join(tmpdir(), 't10-table-'));
    try {
        const tablePath = join(sandbox, 'tokens.json');
        writeFileSync(tablePath, JSON.stringify(table, null, 2) + '\n', 'utf8');
        const changed = readJson(tablePath);

        const verdict = judge(parseLines(measure.raw.join('\n')), changed.tokens);
        const report = reportLines(verdict);
        assert.equal(verdict.ok, false, 'moving ' + token.name + '\'s expectation has to be red:\n' + report);

        const row = verdict.rows.find((candidate) => candidate.slot === token.name);
        assert.ok(row !== undefined, 'the verdict still has a row for ' + token.name);
        assert.equal(row.ok, false, token.name + ' is not ' + expectation + ':\n' + report);
        assert.equal(row.expect, expectation,
            'the row carries the NEW expectation (' + expectation + '), it carries ' + row.expect);
        assert.equal(row.actual, reading,
            'the row carries the measured value (' + reading + '), it carries ' + row.actual);

        // The point of the red: a reader gets all three facts without opening a debugger.
        for (const fact of [token.name, expectation, reading]) {
            assert.ok(report.includes(fact), 'the red report has to print ' + fact + ':\n' + report);
        }
        assert.match(report, new RegExp('slot=' + escapeForRegExp(token.name) + ' '),
            'the finding is keyed by the slot name:\n' + report);
    } finally {
        rmSync(sandbox, { recursive: true, force: true });
    }
});

// ---------------------------------------------------------------------------
// case 7 - CRD 0003: the shipped bytecode has no debug API and does have the measurement code
// ---------------------------------------------------------------------------

/** Every file named `name` under `root`, deepest directory by directory, in name order. */
function findNested(root, name, depth) {
    if (depth < 0) {
        return null;
    }
    let entries;
    try {
        entries = readdirSync(root, { withFileTypes: true });
    } catch {
        return null;
    }
    entries.sort((left, right) => left.name.localeCompare(right.name));
    const files = entries.filter((entry) => entry.isFile() && entry.name === name)
        .map((entry) => join(root, entry.name));
    if (files.length > 0) {
        // `loader_out/default` is the app's own bytecode; the ohosTest target builds its own copy
        // and that one is not what ships.
        const shipped = files.find((path) => !path.includes('ohosTest'));
        return shipped === undefined ? files[0] : shipped;
    }
    for (const entry of entries.filter((candidate) => candidate.isDirectory())) {
        const hit = findNested(join(root, entry.name), name, depth - 1);
        if (hit !== null) {
            return hit;
        }
    }
    return null;
}

/** The one line that makes PowerShell's ZipFile extract a single entry, quoted for a path. */
function zipExtractCommand(zipPath, targetPath, entryName) {
    const quote = (value) => '\'' + String(value).replace(/'/g, '\'\'') + '\'';
    return 'Add-Type -AssemblyName System.IO.Compression.FileSystem; '
        + '$zip = [System.IO.Compression.ZipFile]::OpenRead(' + quote(zipPath) + '); '
        + 'try { '
        + '$entry = $zip.GetEntry(' + quote(entryName) + '); '
        + 'if ($entry -eq $null) { exit 3 }; '
        + '[System.IO.Compression.ZipFileExtensions]::ExtractToFile($entry, ' + quote(targetPath) + ', $true) '
        + '} finally { $zip.Dispose() }';
}

/**
 * The bytes of the shipped `ets/modules.abc`, and how they were obtained.
 *
 * The order is CRD 0003's, and it is an order rather than a choice: the signed HAP is what people
 * install, `tar` is the unpacker this machine has, PowerShell's ZipFile is the fallback when it does
 * not, and the intermediate build product is only for a checkout whose HAP has been removed. When
 * none of the three answers, the error names the file and prints every path that was tried.
 */
function locateModulesAbc(root) {
    const tried = [];
    const hap = join(root, SIGNED_HAP_REL);
    tried.push(hap);

    if (existsSync(hap)) {
        const unpacked = mkdtempSync(join(tmpdir(), 't10-hap-'));
        try {
            const target = join(unpacked, 'ets', 'modules.abc');
            const tarred = spawnSync('tar', ['-xf', hap, '-C', unpacked, MODULES_ABC_IN_HAP], { encoding: 'utf8' });
            tried.push(unpacked + ' (tar -xf <hap> ' + MODULES_ABC_IN_HAP + ', exit '
                + (tarred.status === null ? 'did not start' : tarred.status) + ')');
            if (tarred.status === 0 && existsSync(target)) {
                return { buffer: readFileSync(target), path: hap + '!' + MODULES_ABC_IN_HAP,
                    via: 'tar -xf <hap> ' + MODULES_ABC_IN_HAP, tried: tried };
            }

            mkdirSync(dirname(target), { recursive: true });
            const zipped = spawnSync('powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command',
                zipExtractCommand(hap, target, MODULES_ABC_IN_HAP)], { encoding: 'utf8' });
            tried.push(unpacked + ' (PowerShell System.IO.Compression.ZipFile, exit '
                + (zipped.status === null ? 'did not start' : zipped.status) + ')');
            if (zipped.status === 0 && existsSync(target)) {
                return { buffer: readFileSync(target), path: hap + '!' + MODULES_ABC_IN_HAP,
                    via: 'PowerShell System.IO.Compression.ZipFile', tried: tried };
            }
        } finally {
            rmSync(unpacked, { recursive: true, force: true });
        }
    }

    const intermediates = join(root, INTERMEDIATES_REL);
    const nested = findNested(intermediates, 'modules.abc', 6);
    tried.push(intermediates + ' (recursive search for modules.abc' + (nested === null ? ', found none' : ', found one') + ')');
    if (nested !== null) {
        return { buffer: readFileSync(nested), path: nested, via: 'intermediates', tried: tried };
    }

    throw new Error('no ' + MODULES_ABC_IN_HAP + ' could be found for the CRD 0003 scan; every path tried:\n'
        + tried.map((path) => '  ' + path).join('\n'));
}

/** How many times `needle` occurs in `haystack`; the scan below is a byte count, not a parse. */
function countOf(haystack, needle) {
    let count = 0;
    let at = haystack.indexOf(needle);
    while (at >= 0) {
        count++;
        at = haystack.indexOf(needle, at + needle.length);
    }
    return count;
}

test('T-10 DoD 5 (CRD 0003): the shipped modules.abc has no debug API name and does have the measurement code', () => {
    const located = locateModulesAbc(repoRoot);
    // Reading the bytecode as latin1 is what makes it a byte count: every byte is one character, so
    // an ASCII literal is found wherever it is and nothing is decoded away.
    const text = located.buffer.toString('latin1');

    const counts = {};
    for (const name of DEBUG_API_NAMES.concat(REQUIRED_LITERALS)) {
        counts[name] = countOf(text, name);
    }
    for (const name of DEBUG_API_NAMES) {
        assert.equal(counts[name], 0, 'the shipped ' + MODULES_ABC_IN_HAP + ' (' + located.via + ') carries '
            + name + ' ' + counts[name] + ' time(s); a debug channel in the release build is what ADR 0001 '
            + 'forbids');
    }
    for (const literal of REQUIRED_LITERALS) {
        assert.ok(counts[literal] > 0, 'the shipped ' + MODULES_ABC_IN_HAP + ' (' + located.via + ') carries '
            + literal + ' ' + counts[literal] + ' time(s); at M0\'s end the measurement code is supposed to be '
            + 'in the bundle (CRD 0003)');
    }
});

test('T-10 DoD 5: with no HAP and no build product the scan is red and prints every path it tried', () => {
    const empty = mkdtempSync(join(tmpdir(), 't10-empty-'));
    try {
        assert.throws(() => locateModulesAbc(empty), (error) => {
            for (const expected of [join(empty, SIGNED_HAP_REL), join(empty, INTERMEDIATES_REL)]) {
                assert.ok(error.message.includes(expected),
                    'the red run has to print every path it tried; ' + expected + ' is missing from:\n'
                    + error.message);
            }
            return true;
        }, 'a checkout with neither a HAP nor an intermediate build product has to be red');
    } finally {
        rmSync(empty, { recursive: true, force: true });
    }
});

// ---------------------------------------------------------------------------
// case 8 - two builds of the same checkout agree (M0 DoD 5)
// ---------------------------------------------------------------------------

/** `rebuild.txt` split into its header lines and its two runs, by the marker each run starts with. */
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
    return { header, runs };
}

/**
 * The header of `rebuild.txt`, read and gated to the shapes `T-10`'s DoD item 1 asks for.
 *
 * It throws instead of returning a half-checked object so the negative case can drive the same code
 * the real file goes through: a dated `at` has to be refused here, not only noticed by the one
 * assertion that happens to read it. `at` is the instant the second build finished (`Z` ending), and
 * that is what makes the seal say WHICH pair of builds it is.
 */
function readRebuildHeader(text) {
    const header = {};
    for (const line of splitRebuild(text).header) {
        const match = /^# (command|at|git): (.*)$/.exec(line);
        if (match !== null) {
            header[match[1]] = match[2];
        }
    }
    if (header.command === undefined) {
        throw new Error('rebuild.txt has no "# command:" line; this seal exists to say which command '
            + 'produced its two runs');
    }
    if (header.at === undefined || !ISO_INSTANT.test(String(header.at))) {
        throw new Error('rebuild.txt\'s "# at:" is ' + JSON.stringify(header.at) + ', not an ISO-8601 '
            + 'UTC instant - the DoD asks for the instant, and a bare day cannot tell two builds on '
            + 'one day apart');
    }
    if (header.git === undefined || !GIT_SHA.test(String(header.git))) {
        throw new Error('rebuild.txt\'s "# git:" is ' + JSON.stringify(header.git)
            + ', not a 40-hex commit id');
    }
    return header;
}

/** The three numbers M0 DoD 5 compares, read out of one run's own output.
 *
 * The digest is printed twice on purpose (ADR 0005): once by the bundle step, once by the summary
 * at the end. They are the same value, so two different digests inside one run is a bug and not a
 * second reading - `digests` keeps them all so that this case can say so.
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

test('T-10 DoD 6: the two builds report the same manifest hash and the same packed counts', () => {
    const found = loadEvidence();
    const rebuild = splitRebuild(readFileSync(found.rebuild, 'utf8'));

    assert.deepEqual(rebuild.runs.map((run) => run.index), [1, 2],
        'rebuild.txt seals exactly two runs of ' + BUILD_COMMAND);

    const [first, second] = rebuild.runs.map(buildFacts);
    for (const facts of [first, second]) {
        assert.ok(facts.digests.length > 0, 'run ' + facts.index + ' prints the manifest sha256');
        assert.equal(new Set(facts.digests).size, 1, 'run ' + facts.index + ' prints one digest, not two: '
            + facts.digests.join(', ') + ' (ADR 0005: the bundle step and the summary are the same value)');
        assert.ok(facts.packedFiles !== null, 'run ' + facts.index + ' prints packed-files');
        assert.ok(facts.packedBytes !== null, 'run ' + facts.index + ' prints packed-bytes');
    }

    assert.equal(first.digest, second.digest, 'the same checkout has to hash its manifest the same way: '
        + 'run 1 printed ' + first.digest + ', run 2 printed ' + second.digest);
    assert.equal(first.packedFiles, second.packedFiles, 'packed-files differs between the two builds: '
        + first.packedFiles + ' vs ' + second.packedFiles);
    assert.equal(first.packedBytes, second.packedBytes, 'packed-bytes differs between the two builds: '
        + first.packedBytes + ' vs ' + second.packedBytes);

    // The measurement was taken on the build these two runs describe, not on some earlier one. Both
    // sides of this comparison are sealed records, so it asks nothing of the tree as it is now -
    // which is the line G24 draws around `manifest.sha256`.
    const measure = readJson(found.measure);
    assert.equal(measure.manifest.sha256, second.digest, 'measure.json records the manifest '
        + measure.manifest.sha256 + ', the second build printed ' + second.digest
        + ' - the readings and the build in the same evidence directory have to be the same build');
});
