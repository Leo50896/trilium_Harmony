// T-09 / C-39 - t09-filesdir-probe. Case of M0-plan section 4 ("### T-09 — 设备端测试模块").
// Traceability: docs/tasks/tasks.md v11 T-09 DoD item 1 ("先验证能否读到宿主写的文件（CRD 0005）：宿主写
// 一个文件到 `context.filesDir`，`ohosTest` 用 `getAppContext().filesDir` 读它并打印两侧绝对路径。读得到 →
// 四条按原计划；读不到 → 三条退到 UiTest 代理"); case C-39 of M0-plan.
//
// What this case proves, in one line: the probe of CRD 0005 really ran on the emulator and passed (the
// test module read the report the app wrote into its own sandbox), and the sealed record of that run
// holds both absolute paths the DoD asks the probe to print, with the host-side one inside the same
// sandbox as the test-side one.
//
// How it judges without a device: this case does not run anything on the emulator (QA is not allowed
// to reach it, and M0-plan section 2.9 keeps device work out of the suite). It reads the sealed
// record of that run, `docs/evidence/M0/device-test.json` - the run T-10 seals, whose `at_source`
// quotes the run's own trace lines.
//
// What it does not prove: that a *future* device run prints them (only the sealed one is judged), and
// that the probe would still pass on a device that has not been through the first-run wizard (that is
// the destructive half, C-41, which is judged by a person).
//
// The knob: `QA_T09_DEVICE_EVIDENCE` points the case at another copy of that record. It exists so a
// red proof can be produced without writing this repository: copy the file into a `mkdtemp` root,
// break it, run the case with the knob set, and watch it go red.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, '..', '..');

const EVIDENCE = process.env.QA_T09_DEVICE_EVIDENCE
    ? resolve(process.env.QA_T09_DEVICE_EVIDENCE)
    : join(repoRoot, 'docs', 'evidence', 'M0', 'device-test.json');

/** The probe's case name, as the device suite spells it (`Entry.test.ets`). */
const PROBE_NAME = 'probe-1-the-report-the-host-writes-is-readable';

/**
 * The test-side absolute path, as the run's own trace prints it:
 *   [T09] probe test-side=/data/storage/el2/base/files
 * The backtick ends the quotation in the record, so it is not part of the path.
 */
const TEST_SIDE = /probe test-side=(\/data\/[^\s`]+)/;

/**
 * The host-side absolute path, as the same probe prints it:
 *   [T09] probe host-side=/data/storage/el2/base/haps/entry/files/page-report.json
 * Both absolute paths are what DoD item 1 asks for; this one is the file the app itself wrote
 * through `UIAbilityContext.filesDir`, so it is the value that answers "which of the two candidate
 * directories really holds the report".
 */
const HOST_SIDE = /probe host-side=(\/data\/[^\s`]+)/;

const record = load(EVIDENCE);

function load(path) {
    assert.ok(
        existsSync(path),
        'the sealed device record is not there: ' + path + '. T-09 DoD 1 is judged from the record of the run, ' +
            'and without it nothing about the probe can be said (T-10 DoD 1 seals it under docs/evidence/M0/).'
    );
    const text = readFileSync(path, 'utf8');
    try {
        return { path, text, json: JSON.parse(text) };
    } catch (error) {
        assert.fail('`' + path + '` is not JSON: ' + error.message);
    }
}

/** The names the sealed `aa test` stdout ran, in the order it ran them. */
function ranCases(output) {
    const ran = [];
    let current = null;
    for (const line of output) {
        const started = /^OHOS_REPORT_STATUS: test=(\S+)/.exec(line);
        if (started !== null) {
            current = started[1];
            continue;
        }
        const code = /^OHOS_REPORT_STATUS_CODE: (\d+)/.exec(line);
        if (code !== null && current !== null) {
            if (code[1] === '0') ran.push(current);
            current = null;
        }
    }
    return ran;
}

test('C-39: the sealed run carries the probe of CRD 0005, and it passed', () => {
    const assertions = record.json.assertions === undefined ? {} : record.json.assertions;
    const probe = assertions.probe;
    assert.ok(
        probe !== undefined,
        'the sealed record has no `assertions.probe`; T-09 DoD 1 says the probe runs first, and the record of it ' +
            'is what says whether the four assertions could be judged from the report at all. Keys present: ' +
            JSON.stringify(Object.keys(assertions))
    );
    assert.equal(
        probe.case,
        PROBE_NAME,
        'the sealed probe must be `' + PROBE_NAME + '` (the case `Entry.test.ets` defines); the record names ' +
            JSON.stringify(probe.case)
    );

    const output = Array.isArray(record.json.output) ? record.json.output : [];
    const ran = ranCases(output);
    assert.ok(
        ran.length > 0,
        'the sealed record\'s `output` carries no `OHOS_REPORT_STATUS_CODE: 0` line, so it does not show any case ' +
            'finishing; an `assertions` map without the run\'s own stdout is a claim, not a result'
    );
    assert.ok(
        ran.includes(PROBE_NAME),
        'the probe is recorded as `' + probe.result + '` but never finishes in the sealed `aa test` stdout; the ' +
            'cases that did finish are ' + JSON.stringify(ran)
    );
    assert.equal(
        probe.result,
        'pass',
        'the probe is recorded as ' + JSON.stringify(probe.result) + '; T-09 DoD 1 says "readable -> the four ' +
            'assertions as planned", and an unreadable report would have sent page/overlay/safearea to the UiTest ' +
            'proxy instead (recorded as such in qa/gaps.md G1)'
    );
    console.log('C-39: probe -> ' + probe.result + ' (ran ' + ran.length + ' case(s): ' + ran.join(', ') + ')');
});

test('C-39: the sealed run prints the test-side absolute path', () => {
    const found = TEST_SIDE.exec(record.text);
    assert.ok(
        found !== null,
        'the sealed record quotes no `[T09] probe test-side=/data/...` line. DoD item 1 asks the probe to print ' +
            'both absolute paths, and the test-side one is `getAppContext().filesDir` - the path CRD 0005 named. ' +
            'Record: ' + record.path
    );
    assert.match(
        found[1],
        /^\/data\/\S+$/,
        'the test-side path must be absolute on the device; the record prints ' + JSON.stringify(found[1])
    );
    console.log('C-39: test-side -> ' + found[1]);
});

test('C-39: the sealed run prints the host-side absolute path, and both are in one sandbox', () => {
    const testSide = TEST_SIDE.exec(record.text);
    const hostSide = HOST_SIDE.exec(record.text);

    // One failure first, with the whole answer in it: what was found, what is missing, and the shape the
    // missing line has. A reader must not have to re-run the emulator to learn that a quotation is short.
    assert.ok(
        hostSide !== null,
        'the sealed record quotes no `[T09] probe host-side=/data/...` line, so the second of the two absolute ' +
            'paths DoD item 1 asks the probe to print is not on the record. What the record does carry: ' +
            (testSide === null ? 'neither side' : 'test-side=' + testSide[1]) +
            '; the probe\'s own assertion needle (`host-side=/data/`) says the line existed in the run\'s hilog, so ' +
            'this is one quotation missing from ' + record.path + ', not a device that failed to print it. ' +
            'Shape: `[T09] probe host-side=/data/storage/el2/base/haps/entry/files/page-report.json`.'
    );

    // "and it agrees with the host side" is a claim about the two paths being in the same sandbox: the
    // application-level `filesDir` is `<base>/files`, the module context the app writes through is
    // `<base>/haps/<module>/files`. A host-side path from anywhere else is not the report this probe read.
    const base = testSide === null ? null : testSide[1].replace(/\/files$/, '');
    assert.ok(
        base !== null,
        'the record prints a host-side path but no test-side path, so the two cannot be compared'
    );
    assert.equal(
        hostSide[1],
        base + '/haps/entry/files/page-report.json',
        'the host-side path must be the app\'s own module directory inside the same sandbox as the test-side one ' +
            '(`' + base + '/haps/entry/files/page-report.json`); the record prints ' + JSON.stringify(hostSide[1])
    );
    console.log('C-39: host-side -> ' + hostSide[1] + ' (same sandbox as ' + testSide[1] + ')');
});
