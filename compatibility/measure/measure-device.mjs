#!/usr/bin/env node
/**
 * One command: measure the page on a device and judge the readings against
 * `compatibility/spec/tokens.json` (task T-01; `docs/design/api/host-events.md` §Calls, the PC row).
 *
 * Usage (from anywhere in the checkout):
 *   node compatibility/measure/measure-device.mjs
 *   node compatibility/measure/measure-device.mjs --write <path/to/measure.json>
 *   node compatibility/measure/measure-device.mjs --device 127.0.0.1:5555
 *
 * Exit code 0 = every slot matched the table, 1 = at least one did not (the rows are printed), and
 * a set of named errors for the ways the run never got as far as a reading - the ones this file can
 * raise are `E_NO_DEVICE`, `E_NO_HAP`, `E_NO_BUNDLE`, `E_UNKNOWN_SCHEMA`, `E_BAD_ARGS`,
 * `E_NO_MARKER`, `E_REPORT_STALE` and `E_GATE_TIMEOUT`; the contract's full list is `host-events.md`
 * v9 §Calls, and `judge.mjs` adds the findings that carry the rest (`E_TOKEN_MISMATCH`, `E_UNIT`,
 * `E_RUNS_DIFFER`, `E_ABSENT_GUARD`, `E_UNKNOWN_SLOT`).
 *
 * What it does, in order, and why in this order:
 *  1. `force-stop` first, so the lines that follow can only come from the launch this command
 *     started (`host-events.md` §Rules). A stale set of lines from the last launch is the one wrong
 *     answer that looks exactly like a right one.
 *  2. `aa start`, and the local clock is read at that moment. Every `[MEASURE]` line carries the
 *     device's `MM-DD HH:MM:SS.mmm`, so the launch is the boundary: a line older than it by more
 *     than the contract's 5000 ms tolerance is `E_REPORT_STALE`.
 *  3. `hilog -x` dumps the buffer and exits. The main channel to this app is the device log
 *     (`host-events.md` §Style: the app's private directory is not readable from `uid=2000(shell)`
 *     on this device, ADR 0003 / HLD U9).
 *  4. The `[MEASURE]` lines are parsed and judged. Only these lines are read; the rest of the dump
 *     is kept out of the evidence by `judge.mjs`'s closed whitelist.
 *
 * `--write` writes the evidence file: the readings, the verdicts, the manifest the bundle was built
 * from, and the filtered lines. The manifest hash and the packed counts are RECORDED and never
 * asserted (`qa/gaps.md` G24): what they answer is "which build was this measured on", not "is this
 * build correct".
 */
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { filterEvidenceLines, judge, parseLines } from './judge.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, '..', '..');

/** Where the built HAP lands (`build-profile.json5`'s default product). */
const HAP_PATH = 'entry/build/default/outputs/default/entry-default-signed.hap';
/** The ability `AppScope`/`module.json5` declare; `aa start` needs it by name. */
const ABILITY = 'EntryAbility';
/**
 * How long the page is given before the first dump is read.
 *
 * Measured on the emulator: the document finishes loading about 3 s after `aa start`, and the app
 * renders its tree around 10 s - its own measurement waits for that, so the first read has to be
 * later than it. Reading too early is not a wrong answer, it is an empty one.
 */
const FIRST_WAIT_MS = 15000;
/** How many dumps are read before the run is called E_NO_MARKER, and how far apart. */
const DUMP_ATTEMPTS = 5;
const DUMP_INTERVAL_MS = 6000;
/**
 * How far a reading may predate the launch before it is called stale (`host-events.md` §Rules).
 */
const LAUNCH_TOLERANCE_MS = 5000;
/**
 * The device-side filter, and the reason there is one: this device's hilog buffer holds ~350 000
 * lines (mostly ArkWeb's own), and pulling all of it through `hdc` truncates the read. `hilog -e`
 * filters on the device, and `-P` narrows it to this app's process, so what crosses the wire is a
 * few hundred lines. `MEASURE` is a plain word on purpose: a pattern with a space or a `|` does not
 * survive the device shell without quoting, and quoting through `hdc shell` is not worth a bug.
 */
const HILOG_WORD_FILTER = 'MEASURE';

function fail(code, message) {
    console.error(code + ': ' + message);
    process.exit(1);
}

/**
 * The bundle name, read from the manifest of the app rather than typed a second time.
 *
 * `null` when the checkout cannot name a bundle (no `AppScope/app.json5`, or no `bundleName` in it).
 * The caller reports that as `E_BAD_ARGS`, **not** as `E_NO_BUNDLE`: `host-events.md` v9 §Calls gives
 * `E_NO_BUNDLE` one meaning - the web bundle (`rawfile/standalone/`) or the token table is missing -
 * and a review found this function borrowing that name for a third thing.
 */
export function bundleNameOf(root) {
    const path = join(root, 'AppScope', 'app.json5');
    let text = '';
    try {
        text = readFileSync(path, 'utf8');
    } catch (error) {
        // No manifest, no name: a return, never a stack trace out of the middle of a run.
        return null;
    }
    const match = /"bundleName"\s*:\s*"([^"]+)"/.exec(text);
    return match === null ? null : match[1];
}

/**
 * The three things a measurement needs from the checkout, as the contract's error names.
 *
 * `null` when the checkout can be measured, otherwise `{ code, message }` for the first problem in
 * the order the contract lists them:
 *  - `E_NO_BUNDLE` - `rawfile/standalone/` is missing, or `compatibility/spec/tokens.json` is
 *    (`host-events.md` v9 §Calls: "`E_NO_BUNDLE`（`rawfile/standalone/` 或 `spec/tokens.json` 缺失）");
 *  - `E_UNKNOWN_SCHEMA` - the table is there but is not a schema-1 table this build can read.
 *
 * One name, one condition: a file that cannot be **read** is missing (E_NO_BUNDLE), a file that
 * cannot be **understood** is not (E_UNKNOWN_SCHEMA). The messages name the path and the fix, because
 * a stack trace out of `readFileSync` tells a reader nothing they can act on.
 */
export function checkoutProblemOf(root) {
    const standalone = join(root, 'entry', 'src', 'main', 'resources', 'rawfile', 'standalone');
    if (!existsSync(standalone)) {
        return {
            code: 'E_NO_BUNDLE',
            message: 'entry/src/main/resources/rawfile/standalone/ is missing; ' +
                'build it with `node compatibility/build/build-hap.mjs`'
        };
    }
    const tokensPath = join(root, 'compatibility', 'spec', 'tokens.json');
    let text = '';
    try {
        text = readFileSync(tokensPath, 'utf8');
    } catch (error) {
        return {
            code: 'E_NO_BUNDLE',
            message: 'compatibility/spec/tokens.json is missing; ' +
                'it is a committed file - restore it from the checkout'
        };
    }
    let table = null;
    try {
        table = JSON.parse(text);
    } catch (error) {
        return {
            code: 'E_UNKNOWN_SCHEMA',
            message: 'compatibility/spec/tokens.json is not JSON (' + error.message + ')'
        };
    }
    if (table === null || typeof table !== 'object' || table.schema !== 1) {
        return {
            code: 'E_UNKNOWN_SCHEMA',
            message: 'compatibility/spec/tokens.json is not a schema-1 table ' +
                '(schema=' + (table === null || typeof table !== 'object' ? 'none' : table.schema) + ')'
        };
    }
    if (!Array.isArray(table.tokens)) {
        return {
            code: 'E_UNKNOWN_SCHEMA',
            message: 'compatibility/spec/tokens.json has no `tokens` array'
        };
    }
    return null;
}

/**
 * The `hdc` to use: the environment wins, then the PATH, then the DevEco SDK it is usually
 * installed in. No absolute path is required to run this - the last step is a fallback, not the
 * design (tasks.md "stack rules": nothing may hard-code one machine's layout).
 */
function hdcPath() {
    const candidates = [];
    if (process.env.HDC) {
        candidates.push(process.env.HDC);
    }
    candidates.push('hdc');
    const sdk = process.env.DEVECO_SDK_HOME;
    if (sdk) {
        candidates.push(join(sdk, 'default', 'openharmony', 'toolchains', 'hdc.exe'));
        candidates.push(join(sdk, 'default', 'openharmony', 'toolchains', 'hdc'));
    }
    for (const base of ['D:/Huawei/DevEco Studio', 'C:/Program Files/Huawei/DevEco Studio']) {
        candidates.push(join(base, 'sdk', 'default', 'openharmony', 'toolchains', 'hdc.exe'));
    }
    for (const candidate of candidates) {
        const probe = spawnSync(candidate, ['list', 'targets'], { encoding: 'utf8', shell: false });
        if (probe.error === undefined || probe.error === null) {
            return candidate;
        }
    }
    fail('E_NO_DEVICE', 'no usable hdc (tried ' + candidates.join(', ') + '); set HDC=<path to hdc>');
}

function hdc(binary, args, timeout) {
    return spawnSync(binary, args, { encoding: 'utf8', timeout: timeout === undefined ? 30000 : timeout });
}

/** The connected targets, one per line. */
function targets(binary) {
    const result = hdc(binary, ['list', 'targets']);
    if (result.status !== 0) {
        fail('E_NO_DEVICE', 'hdc list targets failed: ' + (result.stderr ?? '').trim());
    }
    return (result.stdout ?? '').split(/\r?\n/).map((line) => line.trim()).filter((line) => line.length > 0);
}

/**
 * The pid of the app just started, or `''` when the device will not say.
 *
 * It is only a narrowing of the hilog read: with it the dump holds this process's lines, without it
 * the dump is the whole buffer and the marker filter has to do the work alone.
 */
function processId(binary, device, bundle) {
    for (let attempt = 0; attempt < 10; attempt++) {
        const result = hdc(binary, ['-t', device, 'shell', 'pidof ' + bundle]);
        const text = (result.stdout ?? '').trim();
        if (result.status === 0 && /^\d+$/.test(text)) {
            return text;
        }
        spawnSync(process.execPath, ['-e', 'setTimeout(() => {}, 500)']);
    }
    return '';
}

/** `MM-DD HH:MM:SS.mmm` in a hilog line, as milliseconds on this machine's clock. */
function lineTime(line) {
    const match = /^(\d\d)-(\d\d) (\d\d):(\d\d):(\d\d)\.(\d\d\d)/.exec(line.trim());
    if (match === null) {
        return Number.NaN;
    }
    const now = new Date();
    const stamp = new Date(now.getFullYear(), Number(match[1]) - 1, Number(match[2]), Number(match[3]),
        Number(match[4]), Number(match[5]), Number(match[6]));
    return stamp.getTime();
}

/**
 * The evidence header's `at`: the instant the evidence was taken, as ISO-8601 UTC.
 *
 * `host-events.md` v9 §Format: "`at` 是 ISO-8601 UTC（以 `Z` 结尾）… 读者不解析时区". The defect this
 * replaced wrote the day only (`2026-11-23`), which cannot answer the question the evidence exists
 * for - *which run on that day were these readings?* - and two runs of one afternoon were
 * indistinguishable in the record.
 *
 * It takes the clock as an argument so the shape is testable without waiting for a particular
 * millisecond (`qa/T-01/page-report.test.mjs`); a caller with no argument gets now.
 */
export function evidenceTimestamp(now) {
    const instant = now === undefined ? new Date() : now;
    return instant.toISOString();
}

/**
 * The manifest this bundle was built from: its own sha256 (lowercase - a PowerShell `Get-FileHash`
 * answer is uppercase and has to be turned down) and the counts the manifest header records.
 */
export function readManifestFacts(manifestPath) {
    const text = readFileSync(manifestPath, 'utf8');
    const sha256 = createHash('sha256').update(text).digest('hex');
    const files = /^packed-files (\d+)$/m.exec(text);
    const bytes = /^packed-bytes (\d+)$/m.exec(text);
    return {
        sha256: sha256,
        packedFiles: files === null ? 0 : Number(files[1]),
        packedBytes: bytes === null ? 0 : Number(bytes[1])
    };
}

/**
 * The evidence file (`host-events.md` §Format, carrier 3, and the DoD's key list).
 *
 * `derived` is the one computed value, and it is printed and never asserted: `bottombar.button-box`
 * is `pane-size - 2 x button-margin`, which is upstream's own arithmetic for the button plate.
 */
export function buildEvidence(inputs) {
    const slots = {};
    for (const row of inputs.verdict.rows) {
        slots[row.slot] = { value: row.actual, expect: row.expect, ok: row.ok };
    }
    const derived = {};
    const pane = inputs.verdict.rows.find((row) => row.slot === 'bottombar.pane-size');
    const margin = inputs.verdict.rows.find((row) => row.slot === 'bottombar.button-margin');
    if (pane !== undefined && margin !== undefined) {
        const box = Number.parseInt(pane.actual, 10) - 2 * Number.parseInt(margin.actual, 10);
        if (Number.isFinite(box)) {
            derived['bottombar.button-box'] = box + 'px';
        }
    }
    return {
        schema: 1,
        command: inputs.command,
        at: inputs.at,
        device: inputs.device,
        bundle: inputs.bundle,
        hap: inputs.hap,
        manifest: {
            sha256: String(inputs.manifest.sha256).toLowerCase(),
            'packed-files': inputs.manifest.packedFiles,
            'packed-bytes': inputs.manifest.packedBytes
        },
        git: inputs.git,
        runs_identical: inputs.verdict.runsIdentical,
        slots: slots,
        derived: derived,
        raw: inputs.rawLines
    };
}

/**
 * Whether the publisher said its readiness gate timed out.
 *
 * `host-events.md` v6 gives the publisher exactly one way to say so - `check=page ok=false
 * detail=gate-timeout` - and the PC's answer has a name of its own, `E_GATE_TIMEOUT`. Reporting the
 * thirteen missing slots instead would bury the cause: the slots have no lines because nothing was
 * measured, not because the page disagreed with the table.
 */
export function gateTimeoutOf(readings) {
    const checks = readings === undefined || readings === null || readings.checks === undefined
        ? []
        : readings.checks;
    return checks.some((row) => row.item === 'page' && row.ok === false && row.detail === 'gate-timeout');
}

/**
 * What a dump of lines means, before anything is judged.
 *
 * Three answers, and the middle one is why this exists (`host-events.md` v8 §Rules: "若只看到
 * `[MEASURE-DIAG] gate timeout …`，报 `E_GATE_TIMEOUT`"):
 *  - `null` - a `[MEASURE]` set arrived; the slots decide, not this function;
 *  - `E_GATE_TIMEOUT` - either the publisher's `[MEASURE] … detail=gate-timeout` line or the
 *    diagnostic line that carries the three conditions. A gate that timed out measured nothing **on
 *    purpose**, so reporting `E_NO_MARKER` would send a reader looking for an app that never started;
 *  - `E_NO_MARKER` - nothing of ours at all.
 */
export function dumpErrorOf(lines) {
    const list = Array.isArray(lines) ? lines.map((line) => String(line === undefined || line === null ? '' : line)) : [];
    const measured = list.filter((line) => line.includes('[MEASURE] '));
    if (measured.length > 0) {
        return gateTimeoutOf(parseLines(measured.join('\n'))) ? 'E_GATE_TIMEOUT' : null;
    }
    if (list.some((line) => line.includes('[MEASURE-DIAG] gate timeout'))) {
        return 'E_GATE_TIMEOUT';
    }
    return 'E_NO_MARKER';
}

/** The verdict as a table: one row per slot, then the findings, then the total. */
function printVerdict(verdict) {
    console.log('slot                    expect                        actual                        result');
    for (const row of verdict.rows) {
        console.log(row.slot.padEnd(24) + row.expect.padEnd(30) + row.actual.padEnd(30) +
            (row.ok ? 'ok' : 'MISMATCH'));
    }
    if (verdict.findings.length === 0) {
        console.log('');
        console.log('all ' + verdict.rows.length + ' slot(s) match ' + 'compatibility/spec/tokens.json');
        return;
    }
    console.log('');
    for (const finding of verdict.findings) {
        console.log(finding.code + ' slot=' + finding.slot + ' expect=' + finding.expect +
            ' actual=' + finding.actual + ' - ' + finding.message);
    }
    console.log('');
    console.log(verdict.findings.length + ' finding(s); exit code 1');
}

function parseArgs(argv) {
    const options = { write: '', device: '' };
    for (let i = 0; i < argv.length; i++) {
        if (argv[i] === '--write') {
            options.write = argv[i + 1] === undefined ? '' : argv[i + 1];
            i++;
        } else if (argv[i] === '--device') {
            options.device = argv[i + 1] === undefined ? '' : argv[i + 1];
            i++;
        } else {
            fail('E_BAD_ARGS', 'unknown argument ' + argv[i] +
                '; usage: measure-device.mjs [--write <path>] [--device <serial>]');
        }
    }
    return options;
}

function main() {
    const options = parseArgs(process.argv.slice(2));
    const binary = hdcPath();
    const available = targets(binary);
    if (available.length === 0) {
        fail('E_NO_DEVICE', 'no device attached; `hdc list targets` printed nothing');
    }
    const device = options.device === '' ? available[0] : options.device;
    if (!available.includes(device)) {
        fail('E_NO_DEVICE', 'device ' + device + ' is not attached (attached: ' + available.join(', ') + ')');
    }

    const hapFile = join(repoRoot, HAP_PATH);
    if (!existsSync(hapFile)) {
        fail('E_NO_HAP', 'no HAP at ' + HAP_PATH + '; build it with `node compatibility/build/build-hap.mjs`');
    }
    // The two things the contract calls "no bundle", one check each, both without a stack trace.
    const problem = checkoutProblemOf(repoRoot);
    if (problem !== null) {
        fail(problem.code, problem.message);
    }
    const tokensPath = join(repoRoot, 'compatibility', 'spec', 'tokens.json');
    const table = JSON.parse(readFileSync(tokensPath, 'utf8'));
    const bundle = bundleNameOf(repoRoot);
    if (bundle === null) {
        // Not `E_NO_BUNDLE`: the app's own manifest is unreadable, which is a checkout problem of a
        // different kind (`host-events.md` v9 gives that name to the web bundle and the table only).
        fail('E_BAD_ARGS', 'AppScope/app.json5 does not name a bundleName; this checkout cannot say ' +
            'which app to start');
    }

    // 1. Kill whatever is running, so the lines after this point belong to this launch only.
    hdc(binary, ['-t', device, 'shell', 'aa', 'force-stop', bundle]);
    // 2. Launch, and take the local clock at that moment: it is the boundary every line is read
    //    against.
    const launchedAt = Date.now();
    const started = hdc(binary, ['-t', device, 'shell', 'aa', 'start', '-a', ABILITY, '-b', bundle]);
    const startText = ((started.stdout ?? '') + (started.stderr ?? '')).trim();
    if (!/success/i.test(startText)) {
        fail('E_NO_DEVICE', 'aa start did not report success: ' + startText);
    }
    console.log('launched ' + bundle + ' on ' + device + ' at ' + new Date(launchedAt).toISOString());

    // 3. The dump. `hilog -x` prints the buffer and exits; `-P` narrows it to the process just
    //    started and `-e` to the marker, so the read stays small enough not to be truncated.
    const pid = processId(binary, device, bundle);
    const dumpArgs = ['-t', device, 'shell',
        'hilog -x' + (pid === '' ? '' : ' -P ' + pid) + ' -e ' + HILOG_WORD_FILTER];
    // Only lines this launch can have written: the buffer still holds the previous run's set, and
    // an old set judged as a new one is the one wrong answer that looks like a right one.
    let fresh = [];
    let dumpError = 'E_NO_MARKER';
    for (let attempt = 1; attempt <= DUMP_ATTEMPTS; attempt++) {
        const wait = attempt === 1 ? FIRST_WAIT_MS : DUMP_INTERVAL_MS;
        spawnSync(process.execPath, ['-e', 'setTimeout(() => {}, ' + wait + ')']);
        const result = hdc(binary, dumpArgs, 120000);
        const dump = (result.stdout ?? '') + (result.stderr ?? '');
        fresh = dump.split(/\r?\n/).filter((line) => {
            const at = lineTime(line);
            return !Number.isFinite(at) || at >= launchedAt - LAUNCH_TOLERANCE_MS;
        });
        dumpError = dumpErrorOf(fresh);
        // Anything but "nothing useful yet" ends the wait: a set arrived, or the gate said it timed
        // out - and a timed-out gate writes its line at about 20 s, so waiting out the whole budget
        // would only make the operator wait for an answer that is already on the device.
        if (dumpError !== 'E_NO_MARKER') {
            break;
        }
        console.log('no [MEASURE] line from this launch yet (' + attempt + '/' + DUMP_ATTEMPTS + ')');
    }

    const measurementLines = fresh.filter((line) => line.includes('[MEASURE] '));
    if (dumpError === 'E_NO_MARKER') {
        console.error('E_NO_MARKER: no [MEASURE] line from this launch in ' + fresh.length +
            ' line(s) of hilog from ' + device);
        console.error('  filter used: hdc -t ' + device + ' shell hilog -x' +
            (pid === '' ? '' : ' -P ' + pid) + ' -e ' + HILOG_WORD_FILTER);
        console.error('  if the app is not installed: hdc -t ' + device + ' install -r ' + HAP_PATH);
        console.error('  if the app is installed and silent, the page never became measurable - read');
        console.error('  `[MEASURE-ERROR]`/`[MEASURE-DIAG]` lines with: hdc -t ' + device +
            ' shell hilog -x -e MEASURE');
        process.exit(1);
    }
    const newest = measurementLines
        .map((line) => lineTime(line))
        .filter((at) => Number.isFinite(at))
        .reduce((left, right) => Math.max(left, right), launchedAt);
    if (measurementLines.length > 0 && newest < launchedAt - LAUNCH_TOLERANCE_MS) {
        console.error('E_REPORT_STALE: the newest reading is ' + (launchedAt - newest) +
            ' ms older than this launch (tolerance ' + LAUNCH_TOLERANCE_MS + ' ms)');
        process.exit(1);
    }

    // 4. The whitelist of `host-events.md` §Rules decides what of that may reach the evidence.
    const readings = parseLines(measurementLines.join('\n'));
    const verdict = judge(readings, table.tokens);
    const timedOut = dumpError === 'E_GATE_TIMEOUT';
    if (timedOut) {
        // "门没开就不量": there is no set to judge, and the failure has its own name. It is still
        // written into the evidence (ADR 0008), so the reason a run has no readings is in the record
        // rather than in someone's memory.
        console.error('E_GATE_TIMEOUT: the readiness gate never opened within host-events.md\'s 20 s ' +
            'budget; nothing was measured');
        console.error('  the publisher names the three conditions in its `[MEASURE-DIAG] gate timeout` line:');
        console.error('  hdc -t ' + device + ' shell hilog -x -e MEASURE');
    } else {
        console.log('read ' + readings.count + ' [MEASURE] line(s); page=' + readings.page +
            '; summary=' + JSON.stringify(readings.summary));
        printVerdict(verdict);
    }

    if (options.write !== '') {
        const writePath = resolve(options.write);
        const evidence = buildEvidence({
            command: 'node compatibility/measure/measure-device.mjs' +
                (options.device === '' ? '' : ' --device ' + options.device) +
                ' --write ' + options.write,
            at: evidenceTimestamp(),
            device: device,
            bundle: bundle,
            hap: HAP_PATH,
            manifest: readManifestFacts(join(repoRoot, 'compatibility', 'dist-manifest.sha256')),
            git: (spawnSync('git', ['rev-parse', 'HEAD'], { cwd: repoRoot, encoding: 'utf8' }).stdout ?? '').trim(),
            readings: readings,
            verdict: verdict,
            rawLines: filterEvidenceLines(fresh)
        });
        mkdirSync(dirname(writePath), { recursive: true });
        writeFileSync(writePath, JSON.stringify(evidence, null, 2) + '\n', 'utf8');
        console.log('evidence -> ' + writePath);
    }

    process.exit(timedOut || !verdict.ok ? 1 : 0);
}

// Imported by `qa/T-01/page-report.test.mjs` for `buildEvidence`/`readManifestFacts`: only a direct
// run touches a device.
if (process.argv[1] !== undefined && resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url))) {
    main();
}
