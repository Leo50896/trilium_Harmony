// T-10 DoD item 1 -- the four sealed evidence files, their headers, and the one file that must not
// have a header at all.
//
// What this proves, in one line: all four files sit in `docs/evidence/M0/`, the three that carry a
// header carry `command` / `at` (an ISO-8601 UTC instant, not a bare day) / `git` -- and
// `measure.json` also `manifest` -- while `measure-raw.txt` carries lines only.
//
// Traceability: `T-10` DoD item 1 of `docs/tasks/tasks.md`, which reads, in the task's own words:
//   "四份证据都在仓库内；抬头**各至少带** `command`/`at`（ISO-8601 UTC）/`git`，`measure.json`
//    另带 `manifest`；`measure-raw.txt` 只有白名单行、不带抬头；`rebuild.txt` 是两次构建的原始输出。"
// The instant requirement is not this case's invention: `docs/design/api/host-events.md` v9 says
// "`at` 是 **ISO-8601 UTC**（`Z` 结尾）" for the two JSON carriers, and the DoD's parenthetical says
// it for every header. A bare day cannot say WHICH of two runs on one day a seal is -- which is
// exactly the bug commit `acaa7d2` fixed once already for the JSON carriers.
//
// Every defect this case finds is collected and reported together, never one per run: a reader who
// has to fix four headers should see four lines, not four red runs. Nothing here touches a device,
// starts a build, or goes to the network (qa/gaps.md G6).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, '..', '..');

/** Where the four files live. `T-10`'s file list names each of them by this path. */
const EVIDENCE_REL = 'docs/evidence/M0';

/** The four files, and whether the DoD says each one carries a header. */
const EVIDENCE_FILES = [
    { name: 'measure.json', header: true },
    { name: 'measure-raw.txt', header: false },
    { name: 'device-test.json', header: true },
    { name: 'rebuild.txt', header: true }
];

/** An ISO-8601 instant in UTC: a day, a time, and the `Z` that makes it an instant. */
const ISO_INSTANT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,6})?Z$/;
/** A commit id, as `git rev-parse HEAD` prints it. */
const GIT_SHA = /^[0-9a-f]{40}$/;
/** A lower-case sha256, as `host-events.md` carrier 3 asks for. */
const SHA256 = /^[0-9a-f]{64}$/;

/**
 * Every path this case tries for one file. Both roots are tried because the checkout this file
 * belongs to and the directory the command was started from differ when somebody runs the file from
 * elsewhere; the relative form is added when it is shorter to read. A missing file is red, never a
 * skip, so the reader is always told where the case looked.
 */
function candidatePaths(name) {
    const roots = [...new Set([resolve(repoRoot, EVIDENCE_REL), resolve(process.cwd(), EVIDENCE_REL)])];
    const paths = [];
    for (const root of roots) {
        const absolute = join(root, name);
        paths.push(absolute);
        const shown = relative(process.cwd(), absolute);
        if (shown !== '' && !shown.startsWith('..')) {
            paths.push(shown);
        }
    }
    return [...new Set(paths)];
}

/** One located evidence file, or a throw naming every path tried. */
function locate(name) {
    const tried = candidatePaths(name);
    const hit = tried.find((candidate) => existsSync(candidate));
    if (hit === undefined) {
        throw new Error(name + ' is not where this case looked; every path tried:\n'
            + tried.map((path) => '  ' + path).join('\n'));
    }
    return hit;
}

/**
 * The findings so far, as one red block. A defect is a line a reader can act on: which file, which
 * key, what it says, what the DoD asks for.
 */
function report(findings) {
    return 'T-10 DoD 1 -- ' + findings.length + ' header defect(s):\n'
        + findings.map((finding, index) => '  ' + (index + 1) + '. [' + finding.file + '] '
            + finding.item + ': ' + finding.why + ' (found ' + JSON.stringify(finding.found) + ')').join('\n');
}

/** Reads a JSON evidence file, reporting a parse failure as a finding instead of a stack trace. */
function readJson(file, findings) {
    const path = locate(file.name);
    try {
        return JSON.parse(readFileSync(path, 'utf8'));
    } catch (error) {
        findings.push({ file: file.name, item: 'json', why: 'is not parseable JSON', found: error.message });
        return null;
    }
}

/** Whether a value is a non-empty string. */
function isText(value) {
    return typeof value === 'string' && value.trim() !== '';
}

/** A `# key: value` header line of a text evidence file, or `undefined`. */
function headerValue(lines, key) {
    const pattern = new RegExp('^#\\s*' + key + '\\s*:\\s*(.*)$');
    for (const line of lines) {
        const match = pattern.exec(line);
        if (match !== null) {
            return match[1].trim();
        }
    }
    return undefined;
}

/** Splits a text file into lines, dropping the trailing empty one a final newline leaves behind. */
function linesOf(text) {
    const lines = String(text).split(/\r?\n/);
    if (lines.length > 0 && lines[lines.length - 1] === '') {
        lines.pop();
    }
    return lines;
}

// ---------------------------------------------------------------------------
// the four files are there
// ---------------------------------------------------------------------------

test('T-10 DoD 1: all four evidence files are inside the repository', () => {
    const missing = [];
    const found = {};
    for (const file of EVIDENCE_FILES) {
        const tried = candidatePaths(file.name);
        const hit = tried.find((candidate) => existsSync(candidate));
        if (hit === undefined) {
            missing.push({ name: file.name, tried: tried });
        } else {
            found[file.name] = hit;
        }
    }
    assert.deepEqual(missing, [], 'every one of the four sealed files has to be in '
        + EVIDENCE_REL + '. Missing (with every path tried):\n'
        + missing.map((entry) => '  ' + entry.name + '\n'
            + entry.tried.map((path) => '    ' + path).join('\n')).join('\n'));

    // They live in the repository, not in the job folder: a seal that only exists in a temporary
    // directory is gone when the job ends, and nothing says so.
    for (const [name, path] of Object.entries(found)) {
        const shown = relative(repoRoot, path);
        assert.equal(shown.startsWith('..'), false, name + ' is inside the repository (' + path + ')');
        assert.equal(resolve(path), resolve(repoRoot, EVIDENCE_REL, name),
            name + ' resolves to ' + EVIDENCE_REL + '/' + name);
    }
});

// ---------------------------------------------------------------------------
// each header, key by key
// ---------------------------------------------------------------------------

test('T-10 DoD 1: the two JSON seals carry command/at/git, measure.json also manifest', () => {
    const findings = [];

    const measure = readJson(EVIDENCE_FILES[0], findings);
    if (measure !== null) {
        if (!isText(measure.command)) {
            findings.push({ file: 'measure.json', item: 'command', why: 'is missing or empty',
                found: measure.command });
        } else if (!measure.command.includes('measure-device.mjs')) {
            findings.push({ file: 'measure.json', item: 'command',
                why: 'does not name the measuring command', found: measure.command });
        }
        if (!isText(measure.at)) {
            findings.push({ file: 'measure.json', item: 'at', why: 'is missing or empty', found: measure.at });
        } else if (!ISO_INSTANT.test(measure.at)) {
            findings.push({ file: 'measure.json', item: 'at',
                why: 'is not an ISO-8601 UTC instant (a day cannot say which run this is)',
                found: measure.at });
        }
        if (!isText(measure.git) || !GIT_SHA.test(measure.git)) {
            findings.push({ file: 'measure.json', item: 'git', why: 'is not a 40-hex commit id',
                found: measure.git });
        }
        const manifest = measure.manifest;
        if (manifest === null || typeof manifest !== 'object') {
            findings.push({ file: 'measure.json', item: 'manifest',
                why: 'is missing - the readings have to say which build they came from (G24)',
                found: manifest });
        } else {
            if (!isText(manifest.sha256) || !SHA256.test(manifest.sha256)) {
                findings.push({ file: 'measure.json', item: 'manifest.sha256',
                    why: 'is not a lower-case sha256', found: manifest.sha256 });
            }
            for (const key of ['packed-files', 'packed-bytes']) {
                const value = manifest[key];
                if (!Number.isInteger(value) || value <= 0) {
                    findings.push({ file: 'measure.json', item: 'manifest.' + key,
                        why: 'is not a positive integer', found: value });
                }
            }
        }
    }

    const deviceTest = readJson(EVIDENCE_FILES[2], findings);
    if (deviceTest !== null) {
        if (!isText(deviceTest.command)) {
            findings.push({ file: 'device-test.json', item: 'command', why: 'is missing or empty',
                found: deviceTest.command });
        }
        if (!isText(deviceTest.at)) {
            findings.push({ file: 'device-test.json', item: 'at', why: 'is missing or empty',
                found: deviceTest.at });
        } else if (!ISO_INSTANT.test(deviceTest.at)) {
            findings.push({ file: 'device-test.json', item: 'at',
                why: 'is not an ISO-8601 UTC instant', found: deviceTest.at });
        }
        if (!isText(deviceTest.git) || !GIT_SHA.test(deviceTest.git)) {
            findings.push({ file: 'device-test.json', item: 'git', why: 'is not a 40-hex commit id',
                found: deviceTest.git });
        }
        // The seal says WHERE its instant came from, so a reader can go and check it instead of
        // trusting a number that could have been taken from the file's mtime.
        if (!isText(deviceTest.at_source)) {
            findings.push({ file: 'device-test.json', item: 'at_source',
                why: 'does not say where the instant was read from', found: deviceTest.at_source });
        } else if (deviceTest.at_source.trim() === String(deviceTest.at).trim()) {
            findings.push({ file: 'device-test.json', item: 'at_source',
                why: 'repeats the instant instead of naming its source', found: deviceTest.at_source });
        }
    }

    assert.deepEqual(findings, [], report(findings));
});

test('T-10 DoD 1: rebuild.txt carries command/at/git, and its at is an instant', () => {
    const findings = [];
    const path = locate('rebuild.txt');
    const lines = linesOf(readFileSync(path, 'utf8'));

    for (const key of ['command', 'at', 'git']) {
        const value = headerValue(lines, key);
        if (value === undefined) {
            findings.push({ file: 'rebuild.txt', item: key, why: 'has no "# ' + key + ':" line',
                found: '(no such header line)' });
            continue;
        }
        if (value === '') {
            findings.push({ file: 'rebuild.txt', item: key, why: 'is empty', found: value });
            continue;
        }
        if (key === 'at' && !ISO_INSTANT.test(value)) {
            // This is the finding this case exists for: a bare day cannot say which of two builds
            // on one day a seal is, and the DoD asks for an instant in UTC.
            findings.push({ file: 'rebuild.txt', item: 'at',
                why: 'is not an ISO-8601 UTC instant - the DoD asks for the instant, and a bare day '
                    + 'cannot tell two builds on one day apart', found: value });
        }
        if (key === 'git' && !GIT_SHA.test(value)) {
            findings.push({ file: 'rebuild.txt', item: 'git', why: 'is not a 40-hex commit id',
                found: value });
        }
    }

    // The file is the two builds' own output, so it has to hold both runs and nothing that is not
    // one of them. The marker is the seam every reader splits on.
    const runs = lines.filter((line) => /^===== build \d+ =====$/.test(line));
    if (runs.length !== 2) {
        findings.push({ file: 'rebuild.txt', item: 'runs',
            why: 'does not hold exactly two build runs', found: runs.length + ' run marker(s)' });
    }

    assert.deepEqual(findings, [], report(findings));
});

test('T-10 DoD 1: measure-raw.txt carries whitelisted lines only, and no header', () => {
    const findings = [];
    const path = locate('measure-raw.txt');
    const lines = linesOf(readFileSync(path, 'utf8'));

    if (lines.length === 0) {
        findings.push({ file: 'measure-raw.txt', item: 'lines', why: 'is empty', found: 0 });
    }
    for (const key of ['command', 'at', 'git']) {
        const value = headerValue(lines, key);
        if (value !== undefined) {
            findings.push({ file: 'measure-raw.txt', item: key,
                why: 'has a header line, but this file is lines only - the header lives in '
                    + 'measure.json', found: '# ' + key + ': ' + value });
        }
    }
    lines.forEach((line, index) => {
        if (!line.startsWith('[MEASURE] ')) {
            findings.push({ file: 'measure-raw.txt', item: 'line ' + (index + 1),
                why: 'is outside the closed whitelist ([MEASURE] only for this file)',
                found: line.slice(0, 120) });
        }
        for (const family of ['[MEASURE-DIAG]', '[MEASURE-TOKENS]', '[MEASURE-ERROR]']) {
            if (line.includes(family)) {
                findings.push({ file: 'measure-raw.txt', item: 'line ' + (index + 1),
                    why: 'carries ' + family + ', which never enters the evidence', found: line.slice(0, 120) });
            }
        }
    });

    assert.deepEqual(findings, [], report(findings));
});
