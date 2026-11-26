// Task T-05 - the release package has to be judged, not trusted: one script, six published-store
// checks, and a non-zero exit when any of them fails.
// Traceability: T-05 DoD item 1 ("`node compatibility/build/inspect-package.mjs <the .app>` prints the
//   six items one per line and exits 0"), item 2 ("`minAPIVersion` must be decoded before it is
//   compared" - C-03: the packed value `50005017` is `5.0.5(17)`, and the API level is the last three
//   digits, so the script prints the raw integer and the decoded value and compares the decoded one
//   with 10), item 3 ("each of the six can go red on its own: synthetic zip fixtures, one broken check
//   per fixture, and an all-pass fixture that exits 0; the API one uses `50005009`"), and the last one
//   ("only `node:*` imports; our own case is green"). PRD v4 MH2 ("inside the package `debug:false`,
//   `label` non-empty, `bundleType:"app"`, API level >= 10, HAP <= 4 GB").
//
// What this case proves, and how it proves it without a build: every fixture below is a real zip
//   written by this file out of `node:zlib` - the same nesting the release build produces (a `.app`
//   that holds the HAP, a HAP that holds `module.json`) - so `readZipEntries` and `readEntryText` are
//   exercised against the container format they really have, not against an injected entry list. The
//   command itself is run as a child process, because "exits 1" is the DoD's own word and only a real
//   exit can show it.
//
// What it deliberately does NOT prove, so nobody reads more into a green run than is there:
//   - that the **real** `.app` passes. That is the task's DoD command, run once by hand against
//     `build/outputs/default/*.app`, and its output goes into the evidence file. The shared suite may
//     not build (qa/gaps.md G6), and an artifact left on one machine is not a fixture.
//   - checks 5 and 6 against a fixture that is really over 4 GiB. A 4 GiB fixture is not something a
//     case may write, so the **limit** is what gets injected here, never the measurement: the size
//     being compared is still the fixture's own byte count. That the default really is 4 GiB is
//     pinned separately, by reading the limit out of the printed check lines in the all-pass test.
//   - that the packaged tree carries no upstream `*.spec.ts` in the real build. T-04's prune is
//     proven there; this task only reports the count as a fact, and the last test here pins that it
//     is a fact and not a seventh gate.
//
// The module does not exist on this case's first run, so that run is `ERR_MODULE_NOT_FOUND` - the red
// this task starts from ("red: module absent"). Every assertion below becomes reachable once
// `compatibility/build/inspect-package.mjs` is there.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { deflateRawSync } from 'node:zlib';

import * as inspect from '../../../compatibility/build/inspect-package.mjs';

const scriptPath = fileURLToPath(new URL('../../../compatibility/build/inspect-package.mjs', import.meta.url));

// The published-store limit the DoD names (4 GB). The command has to print it, so the all-pass test
// can prove the default was not quietly loosened.
const AGC_LIMIT = 4 * 1024 ** 3;

// ---------------------------------------------------------------------------
// a minimal zip writer, so every fixture is a real archive
// ---------------------------------------------------------------------------

const CRC_TABLE = new Uint32Array(256).map((_, index) => {
    let value = index;
    for (let bit = 0; bit < 8; bit += 1) {
        value = (value & 1) === 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
    }
    return value >>> 0;
});

function crc32(buffer) {
    let crc = 0xffffffff;
    for (const byte of buffer) {
        crc = CRC_TABLE[(crc ^ byte) & 0xff] ^ (crc >>> 8);
    }
    return (crc ^ 0xffffffff) >>> 0;
}

/** One archive out of `[{ name, data, method: 'store' | 'deflate' }]`, uncompressed sizes below 4 GiB. */
function buildZip(entries) {
    const parts = [];
    const directory = [];
    let offset = 0;
    for (const entry of entries) {
        const name = Buffer.from(entry.name, 'utf8');
        const data = Buffer.isBuffer(entry.data) ? entry.data : Buffer.from(entry.data, 'utf8');
        const method = entry.method === 'deflate' ? 8 : 0;
        const body = method === 8 ? deflateRawSync(data) : data;
        const checksum = crc32(data);

        const local = Buffer.alloc(30);
        local.writeUInt32LE(0x04034b50, 0);
        local.writeUInt16LE(20, 4);
        local.writeUInt16LE(0, 6);
        local.writeUInt16LE(method, 8);
        local.writeUInt16LE(0, 10);
        local.writeUInt16LE(0x21, 12);
        local.writeUInt32LE(checksum, 14);
        local.writeUInt32LE(body.length, 18);
        local.writeUInt32LE(data.length, 22);
        local.writeUInt16LE(name.length, 26);
        local.writeUInt16LE(0, 28);

        const central = Buffer.alloc(46);
        central.writeUInt32LE(0x02014b50, 0);
        central.writeUInt16LE(20, 4);
        central.writeUInt16LE(20, 6);
        central.writeUInt16LE(0, 8);
        central.writeUInt16LE(method, 10);
        central.writeUInt16LE(0, 12);
        central.writeUInt16LE(0x21, 14);
        central.writeUInt32LE(checksum, 16);
        central.writeUInt32LE(body.length, 20);
        central.writeUInt32LE(data.length, 24);
        central.writeUInt16LE(name.length, 28);
        central.writeUInt16LE(0, 30);
        central.writeUInt16LE(0, 32);
        central.writeUInt16LE(0, 34);
        central.writeUInt16LE(0, 36);
        central.writeUInt32LE(0, 38);
        central.writeUInt32LE(offset, 42);

        parts.push(local, name, body);
        directory.push(central, name);
        offset += local.length + name.length + body.length;
    }

    const directorySize = directory.reduce((total, part) => total + part.length, 0);
    const end = Buffer.alloc(22);
    end.writeUInt32LE(0x06054b50, 0);
    end.writeUInt16LE(0, 4);
    end.writeUInt16LE(0, 6);
    end.writeUInt16LE(entries.length, 8);
    end.writeUInt16LE(entries.length, 10);
    end.writeUInt32LE(directorySize, 12);
    end.writeUInt32LE(offset, 16);
    end.writeUInt16LE(0, 20);

    return Buffer.concat([...parts, ...directory, end]);
}

// ---------------------------------------------------------------------------
// fixtures shaped like the release package: a `.app` that holds a HAP that holds `module.json`
// ---------------------------------------------------------------------------

function moduleJson(overrides) {
    return JSON.stringify({
        app: {
            bundleName: 'com.leo50896.triliumnotes',
            versionName: '1.0.0',
            versionCode: 1,
            debug: false,
            label: '$string:app_name',
            bundleType: 'app',
            minAPIVersion: 50005017,
            ...overrides
        },
        module: { name: 'entry', type: 'entry', mainElement: 'EntryAbility', deviceTypes: ['phone'] }
    });
}

function buildHap(overrides, extraEntries = []) {
    return buildZip([
        { name: 'module.json', data: moduleJson(overrides), method: 'store' },
        { name: 'pack.info', data: '{"summary":{}}', method: 'store' },
        { name: 'ets/modules.abc', data: Buffer.alloc(64, 7), method: 'store' },
        { name: 'resources/rawfile/standalone/stylesheets/style.css', data: 'body {}\n', method: 'store' },
        ...extraEntries
    ]);
}

/**
 * A package that passes all six checks, unless `overrides` breaks one of them.
 *
 * The HAP inside is **deflated**, which is what hvigor writes for the `.app`, while the HAP's own
 * entries are stored, which is what hvigor writes for the HAP - so the two compression methods are
 * both exercised by every fixture, not only by the one test that names them.
 */
function buildPackage(overrides = {}, { hapEntries = [] } = {}) {
    return buildZip([
        { name: 'pac.json', data: '{"summary":{"app":{}}}', method: 'store' },
        { name: 'pack.info', data: '{"summary":{"app":{}}}', method: 'store' },
        { name: 'entry-default.hap', data: buildHap(overrides, hapEntries), method: 'deflate' }
    ]);
}

function withTempDirectory(run) {
    const root = mkdtempSync(join(tmpdir(), 'crew-T-05-inspect-'));
    try {
        return run(root);
    } finally {
        rmSync(root, { recursive: true, force: true });
    }
}

function runCli(packagePath) {
    const result = spawnSync(process.execPath, [scriptPath, packagePath], { encoding: 'utf8' });
    return {
        status: result.status,
        output: (result.stdout ?? '') + (result.stderr ?? '')
    };
}

/** The command's own line for check `id` (`inspect-package: <id>/6 ...`), or `undefined`. */
function checkLine(output, id) {
    return output.split(/\r?\n/).find((line) => line.startsWith('inspect-package: ' + id + '/6 '));
}

/**
 * Writes one fixture, judges it in-process and runs the command on it, and answers the three
 * questions a red test asks: which checks failed, what the command exited with, and what its line for
 * `id` says.
 */
function judgeFixture(packageBytes, { id, judgeOptions = {} }) {
    return withTempDirectory((root) => {
        const packagePath = join(root, 'fixture.app');
        writeFileSync(packagePath, packageBytes);
        const judged = inspect.judgePackage(packagePath, judgeOptions);
        const run = runCli(packagePath);
        return {
            failed: judged.checks.filter((check) => !check.ok).map((check) => check.id),
            ok: judged.ok,
            line: checkLine(run.output, id),
            status: run.status,
            output: run.output
        };
    });
}

// ---------------------------------------------------------------------------
// the pieces the task pins, and the one arithmetic that C-03 is about
// ---------------------------------------------------------------------------

test('T-05: inspect-package.mjs exports the five pieces this task pins', () => {
    for (const name of ['readZipEntries', 'readEntryText', 'judgePackage', 'main', 'decodeApiLevel']) {
        assert.equal(typeof inspect[name], 'function',
            'compatibility/build/inspect-package.mjs exports no `' + name + '`. T-05 pins exactly these '
            + 'five names (its Outputs line): the two that open the package, the pure judgement, the '
            + 'command, and the decoder C-03 is about');
    }
});

test('T-05 DoD (C-03): decodeApiLevel reads the API level out of the packed integer', () => {
    const cases = [
        { packed: 50005017, level: 17, reads: '5.0.5(17) - the real package today' },
        { packed: 50005009, level: 9, reads: '5.0.5(9) - the fixture that has to make check 4 go red' },
        { packed: 50005010, level: 10, reads: '5.0.5(10) - the lowest level the store accepts' }
    ];
    for (const entry of cases) {
        const actual = inspect.decodeApiLevel(entry.packed);
        assert.equal(typeof actual, 'number',
            'decodeApiLevel(' + entry.packed + ') returned ' + JSON.stringify(actual) + ', not a number');
        assert.equal(actual, entry.level,
            'decodeApiLevel(' + entry.packed + ') is ' + actual + ', not ' + entry.level + ' (' + entry.reads
            + '). The packed integer is the whole version - 5.0.5 plus the API level in the last three '
            + 'digits - so comparing it with 10 as it stands would pass anything and check nothing');
    }
});

test('T-05: readZipEntries and readEntryText open a real archive, stored entry and deflated entry alike', () => {
    const body = 'x'.repeat(5000);
    const zip = buildZip([
        { name: 'stored.txt', data: 'hello\n', method: 'store' },
        { name: 'deep/deflated.txt', data: body, method: 'deflate' }
    ]);

    const entries = inspect.readZipEntries(zip);

    assert.deepEqual(entries.map((entry) => entry.name), ['stored.txt', 'deep/deflated.txt'],
        'readZipEntries() did not list both entries of the archive in directory order');
    assert.equal(entries[0].method, 0, 'the stored entry is not reported as stored (method 0)');
    assert.equal(entries[1].method, 8, 'the deflated entry is not reported as deflated (method 8)');
    assert.equal(entries[1].size, 5000, 'the entry size reported for `deep/deflated.txt` is not its uncompressed size');
    assert.ok(entries[1].compressedSize < 5000,
        'the compressed size of `deep/deflated.txt` came back as ' + entries[1].compressedSize
        + ', so the reader is reading the local header instead of the central directory');
    assert.equal(inspect.readEntryText(zip, entries[0]), 'hello\n',
        'readEntryText() did not return the stored entry as it was written');
    assert.equal(inspect.readEntryText(zip, entries[1]), body,
        'readEntryText() did not inflate the deflated entry - the `.app` holds its HAP deflated, so a '
        + 'reader that only handles stored entries cannot open the package this task is about');
});

// ---------------------------------------------------------------------------
// the all-pass package: six checks, exit 0, and the numbers the DoD wants printed
// ---------------------------------------------------------------------------

test('T-05 DoD: an all-pass package passes all six checks', () => {
    withTempDirectory((root) => {
        const packagePath = join(root, 'fixture.app');
        writeFileSync(packagePath, buildPackage());

        const judged = inspect.judgePackage(packagePath);

        assert.deepEqual(judged.checks.map((check) => check.id), [1, 2, 3, 4, 5, 6],
            'judgePackage() does not answer the six checks, in order');
        assert.deepEqual(judged.checks.filter((check) => !check.ok).map((check) => check.id), [],
            'a package with debug=false, a label, bundleType "app", API level 17 and two sizes under '
            + '4 GB failed a check: ' + JSON.stringify(judged.checks.map((check) => check.detail)));
        assert.equal(judged.ok, true, 'judgePackage() says a passing package does not pass');
    });
});

test('T-05 DoD: the all-pass package exits 0 and prints the six checks with both API numbers', () => {
    withTempDirectory((root) => {
        const packagePath = join(root, 'fixture.app');
        writeFileSync(packagePath, buildPackage());

        const run = runCli(packagePath);

        assert.equal(run.status, 0,
            'the command exited ' + run.status + ' for a package that passes every check. Output:\n' + run.output);
        const lines = {};
        for (const id of [1, 2, 3, 4, 5, 6]) {
            const line = checkLine(run.output, id);
            assert.ok(line !== undefined, 'the command printed no `' + id + '/6` line. Output:\n' + run.output);
            assert.ok(line.includes('PASS'), 'check ' + id + ' was not printed as PASS: ' + line);
            lines[id] = line;
        }
        assert.ok(lines[4].includes('50005017') && lines[4].includes('decoded=17'),
            'the API check line does not print the raw packed integer 50005017 beside the decoded level '
            + '17: ' + lines[4]);
        assert.ok(lines[5].includes(String(AGC_LIMIT)),
            'the `.app` size line does not print the 4 GB limit ' + AGC_LIMIT + ' it compared against, so '
            + 'a green run would not show how close the package is: ' + lines[5]);
        assert.ok(lines[6].includes(String(AGC_LIMIT)),
            'the inner HAP size line does not print the 4 GB limit ' + AGC_LIMIT + ': ' + lines[6]);
        const specTs = run.output.split(/\r?\n/).find((line) => line.includes('*.spec.ts'));
        assert.ok(specTs !== undefined && /:\s*0\s*$/.test(specTs),
            'the command does not report the `*.spec.ts` entry count as a trailing fact line ending in '
            + '`: 0`: ' + specTs);
    });
});

// ---------------------------------------------------------------------------
// each of the six goes red on its own - the fixture breaks one check and nothing else
// ---------------------------------------------------------------------------

test('T-05 DoD: check 1 goes red when the package was built with debug on', () => {
    const result = judgeFixture(buildPackage({ debug: true }), { id: 1 });

    assert.deepEqual(result.failed, [1],
        'a package with debug=true failed checks ' + JSON.stringify(result.failed) + '; only check 1 may '
        + 'go red, because a fixture that breaks two checks proves neither');
    assert.equal(result.status, 1, 'the command exited ' + result.status + ' for a package with debug=true');
    assert.ok(result.line.includes('FAIL'), 'check 1 was not printed as FAIL: ' + result.line);
});

test('T-05 DoD: check 2 goes red when the label is empty', () => {
    const result = judgeFixture(buildPackage({ label: '' }), { id: 2 });

    assert.deepEqual(result.failed, [2],
        'a package with an empty label failed checks ' + JSON.stringify(result.failed) + '; only check 2 '
        + 'may go red - an empty label is a store listing with no name on it');
    assert.equal(result.status, 1, 'the command exited ' + result.status + ' for a package with an empty label');
    assert.ok(result.line.includes('FAIL'), 'check 2 was not printed as FAIL: ' + result.line);
});

test('T-05 DoD: check 3 goes red when bundleType is not "app"', () => {
    const result = judgeFixture(buildPackage({ bundleType: 'shared' }), { id: 3 });

    assert.deepEqual(result.failed, [3],
        'a package with bundleType "shared" failed checks ' + JSON.stringify(result.failed) + '; only '
        + 'check 3 may go red - AGC rejects anything that is not an app package');
    assert.equal(result.status, 1, 'the command exited ' + result.status + ' for bundleType "shared"');
    assert.ok(result.line.includes('FAIL'), 'check 3 was not printed as FAIL: ' + result.line);
});

test('T-05 DoD: check 4 goes red on the packed value 50005009, because the API level is 9 and not 50005009', () => {
    const result = judgeFixture(buildPackage({ minAPIVersion: 50005009 }), { id: 4 });

    assert.deepEqual(result.failed, [4],
        'a package packed as 50005009 (5.0.5(9)) failed checks ' + JSON.stringify(result.failed) + '; '
        + 'only check 4 may go red');
    assert.equal(result.status, 1,
        'the command exited ' + result.status + ' for API level 9. If it exits 0, the raw packed integer '
        + 'is being compared with 10 instead of the decoded level - which is exactly C-03, and it would '
        + 'pass every package ever built');
    assert.ok(result.line.includes('FAIL'), 'check 4 was not printed as FAIL: ' + result.line);
    assert.ok(result.line.includes('50005009') && result.line.includes('decoded=9'),
        'the failing API line must still print both numbers - raw 50005009 and decoded 9 - so a reader '
        + 'can see which one was compared: ' + result.line);
});

test('T-05 DoD: check 5 goes red when the .app is over the size limit', () => {
    // The limit is injected, the measurement is not: the fixture's own byte count is what gets
    // compared. A package that is really over 4 GiB cannot be written by a case (qa/gaps.md G6), and
    // the default limit is pinned by the all-pass test above, which reads 4294967296 off check 5.
    const result = judgeFixture(buildPackage(), { id: 5, judgeOptions: { maxPackageBytes: 1 } });

    assert.deepEqual(result.failed, [5],
        'a package over the `.app` limit failed checks ' + JSON.stringify(result.failed) + '; only check '
        + '5 may go red');
    assert.equal(result.status, 0,
        'the command, judging the same fixture against the real 4 GB limit, exited ' + result.status
        + ' - so the red above came from something other than the injected limit');
    assert.ok(checkLine(result.output, 5).includes('PASS'),
        'check 5 the command printed for the real limit is not PASS: ' + checkLine(result.output, 5));
});

test('T-05 DoD: check 6 goes red when the inner HAP is over the size limit', () => {
    // Same seam as check 5, and for the same reason: injecting the limit is what a case can do,
    // injecting the size would be measuring nothing.
    const result = judgeFixture(buildPackage(), { id: 6, judgeOptions: { maxHapBytes: 1 } });

    assert.deepEqual(result.failed, [6],
        'a package whose HAP is over the limit failed checks ' + JSON.stringify(result.failed) + '; only '
        + 'check 6 may go red - and the `.app` check must not, or the two size checks are one check '
        + 'counted twice');
    assert.equal(result.status, 0,
        'the command, judging the same fixture against the real 4 GB limit, exited ' + result.status);
    assert.ok(checkLine(result.output, 6).includes('PASS'),
        'check 6 the command printed for the real limit is not PASS: ' + checkLine(result.output, 6));
});

// ---------------------------------------------------------------------------
// the `*.spec.ts` count is a fact, not a seventh gate
// ---------------------------------------------------------------------------

test('T-05 DoD: the *.spec.ts count is reported as a fact and is not one of the six', () => {
    const specTsInTheTree = {
        name: 'resources/rawfile/standalone/stylesheets/theme.spec.ts',
        data: 'export const theme = 1;\n',
        method: 'store'
    };
    const result = judgeFixture(buildPackage({}, { hapEntries: [specTsInTheTree] }), { id: 1 });

    assert.deepEqual(result.failed, [],
        'a package that still carries an upstream `*.spec.ts` failed checks ' + JSON.stringify(result.failed)
        + '. The count is a reported fact, not one of the six - T-04 prunes those files, and a seventh '
        + 'gate here would make this command disagree with its own DoD');
    assert.equal(result.status, 0, 'the command exited ' + result.status + ' for a package that passes the six');
    const specTs = result.output.split(/\r?\n/).find((line) => line.includes('*.spec.ts'));
    assert.ok(specTs !== undefined && /:\s*1\s*$/.test(specTs),
        'the command does not report the one `*.spec.ts` entry it found as a trailing fact ending in '
        + '`: 1`: ' + specTs);
});

// ---------------------------------------------------------------------------
// a path that is not a package is a sentence, not a stack trace
// ---------------------------------------------------------------------------

test('T-05: a path that is not a package is one printed line and exit 1', () => {
    withTempDirectory((root) => {
        const missing = join(root, 'not-here.app');

        const run = runCli(missing);

        assert.equal(run.status, 1, 'the command exited ' + run.status + ' for a package that is not there');
        assert.ok(!/\n\s+at /.test(run.output),
            'the command printed a stack trace for a missing file. A reader who names the wrong path has '
            + 'a path to fix, not a bug to report:\n' + run.output);
    });
});
