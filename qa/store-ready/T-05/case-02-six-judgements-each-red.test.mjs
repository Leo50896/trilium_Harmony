// T-05 DoD 3 — each of the six store judgements can go red on its own, and a package that breaks
// none of them exits 0 with all six PASS lines.
// Traceability: T-05 DoD item 3 (docs/tasks/tasks.md v18: "六条各自能红：自造 zip 夹具逐条制造一次
//   不合格；全合格夹具退出 0。API 那条用 50005009（API 9）证明它真的会红").
// Priority 22 — M2-plan.md §2 row M2-22; §5 item 3 makes this file the closing evidence for
//   qa/gaps.md G75.
//
// What this file proves, in one line: seven synthetic packages, written here byte by byte, are put
// to `node compatibility/build/inspect-package.mjs <fixture>`; six of them break exactly one
// judgement each and the command then exits 1 and names that judgement, and the seventh breaks
// none and the command exits 0 with six PASS lines.
//
// Why the fixtures are written here instead of read out of `build/outputs`: the DoD is about the
// judgement going red, and a real package is a real green — the only way to see the red is to hand
// the command a package that is wrong in one place. The fixtures are the same nesting the release
// build produces (a `.app` that holds a HAP, the HAP holding `module.json`), built with `node:zlib`
// only, so the reader in the command meets the container format it really meets: the `.app` entry
// is deflated and the HAP's own entries are stored, exactly as hvigor writes them.
//
// Our own observation face, and why the engineer's case-01 being green is not this one:
// `case-01-inspect-package.test.mjs` asks the pure judgement what failed (`judged.checks`) and runs
// the command as a second opinion. This file judges the command's own printed output — all six
// lines, exactly one FAIL, five PASS, and the closing line naming that one id — and it recomputes
// "this fixture breaks one field only" from the object it wrote, never from the product's answer. A
// command that reported `failed: [4]` while printing four FAIL lines, or that printed PASS for the
// check it called failed, would pass `case-01` and fail here.
//
// The two size judgements are NOT driven through the command, and that is a finding, not a
// shortcut. `main({ argv, log, warn })` takes no limit: the four-Gibibyte ceiling is the module
// constant, and both size checks compare *measured* bytes — `readFileSync(...).length` for check 5,
// the inflated HAP buffer's length for check 6 — so nothing a fixture declares in its central
// directory moves either number. A fixture that is really over the ceiling therefore has to be over
// 4 GiB on disk, and the command reads the whole package into memory before it compares anything:
// the smallest failing `.app` is 4294967297 bytes on disk and a 4294967297-byte Buffer in the run.
// Neither this case, nor the runner, nor a CI machine should pay 4 GiB of disk for one red — that
// is `qa/gaps.md` G76, and it is why the two size judgements are made against the exported
// `judgePackage(path, { maxPackageBytes })` / `judgePackage(path, { maxHapBytes })`: the LIMIT is
// injected, the MEASUREMENT never is (the assertions below pin that the measured numbers are the
// fixture's own byte counts). The same fixture is then put to the command at the real ceiling and
// must exit 0, so the red above is attributable to the limit and nothing else. The plan's §6
// already asked the PM for G76's new wording on exactly this point.
//
// How this file was seen red before it was handed over. Two breaks, one at a time, in a throwaway
// copy under the system temp folder: the copy held this file and a copy of
// `compatibility/build/inspect-package.mjs` at the same relative depth, so both the import and the
// command path resolved inside the copy. Never the repository, never `.git`, never `node_modules`;
// the one folder was deleted after the last break.
//   1. `decodeApiLevel` made to return `packedInteger` unchanged — the decode step C-03 is about,
//      removed — so the 50005009 fixture stops reddening: the command prints check 4 PASS with
//      `decoded=50005009` and exits 0. Two tests redden, both on purpose: the check-4 test on
//      "exited 0 instead of 1", and the all-pass test, whose API line no longer reads `decoded=17`.
//      That is G75's exact failure mode, seen rather than asserted.
//   2. check 5's comparison changed to `packageSize <= AGC_MAX_BYTES` (the parameter ignored, a
//      realistic way to lose the seam), so the injected 1-byte ceiling reddens nothing and the
//      check-5 test below fails with the failed-id list `[]` instead of `[5]`.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { deflateRawSync } from 'node:zlib';
import { fileURLToPath } from 'node:url';

import { judgePackage } from '../../../compatibility/build/inspect-package.mjs';

const COMMAND = fileURLToPath(new URL('../../../compatibility/build/inspect-package.mjs', import.meta.url));

// The packed API integer of the release package's shape, `5.0.5(17)`, and the one the DoD names to
// prove check 4 really goes red: `5.0.5(9)`. Both are whole versions; the API level is the last
// three digits.
const PASSING_API_PACKED = 50005017;
const BELOW_TEN_API_PACKED = 50005009;

// ---------------------------------------------------------------------------
// a zip writer, so every fixture is a real archive and not an injected entry list
// ---------------------------------------------------------------------------

const CRC_TABLE = new Uint32Array(256);
for (let index = 0; index < 256; index += 1) {
    let value = index;
    for (let bit = 0; bit < 8; bit += 1) {
        value = (value & 1) === 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
    }
    CRC_TABLE[index] = value >>> 0;
}

function crc32(bytes) {
    let crc = 0xffffffff;
    for (const byte of bytes) {
        crc = CRC_TABLE[(crc ^ byte) & 0xff] ^ (crc >>> 8);
    }
    return (crc ^ 0xffffffff) >>> 0;
}

/** One archive out of `[{ name, bytes, deflate }]`; every uncompressed size stays far below 4 GiB. */
function zip(entries) {
    const chunks = [];
    const directory = [];
    let position = 0;

    for (const entry of entries) {
        const name = Buffer.from(entry.name, 'utf8');
        const plain = entry.bytes;
        const method = entry.deflate === true ? 8 : 0;
        const body = method === 8 ? deflateRawSync(plain) : plain;
        const checksum = crc32(plain);

        const local = Buffer.alloc(30);
        local.writeUInt32LE(0x04034b50, 0); // local file header
        local.writeUInt16LE(20, 4); // version needed to extract
        local.writeUInt16LE(0, 6); // general purpose flags
        local.writeUInt16LE(method, 8);
        local.writeUInt16LE(0, 10); // modification time
        local.writeUInt16LE(0x21, 12); // modification date
        local.writeUInt32LE(checksum, 14);
        local.writeUInt32LE(body.length, 18);
        local.writeUInt32LE(plain.length, 22);
        local.writeUInt16LE(name.length, 26);
        local.writeUInt16LE(0, 28); // extra field length

        const central = Buffer.alloc(46);
        central.writeUInt32LE(0x02014b50, 0); // central directory header
        central.writeUInt16LE(20, 4); // version made by
        central.writeUInt16LE(20, 6); // version needed
        central.writeUInt16LE(0, 8);
        central.writeUInt16LE(method, 10);
        central.writeUInt16LE(0, 12);
        central.writeUInt16LE(0x21, 14);
        central.writeUInt32LE(checksum, 16);
        central.writeUInt32LE(body.length, 20);
        central.writeUInt32LE(plain.length, 24);
        central.writeUInt16LE(name.length, 28);
        central.writeUInt16LE(0, 30); // extra field length
        central.writeUInt16LE(0, 32); // comment length
        central.writeUInt16LE(0, 34); // disk number
        central.writeUInt16LE(0, 36); // internal attributes
        central.writeUInt32LE(0, 38); // external attributes
        central.writeUInt32LE(position, 42); // local header offset

        chunks.push(local, name, body);
        directory.push(central, name);
        position += local.length + name.length + body.length;
    }

    const directorySize = directory.reduce((total, chunk) => total + chunk.length, 0);
    const end = Buffer.alloc(22);
    end.writeUInt32LE(0x06054b50, 0); // end of central directory
    end.writeUInt16LE(0, 4);
    end.writeUInt16LE(0, 6);
    end.writeUInt16LE(entries.length, 8);
    end.writeUInt16LE(entries.length, 10);
    end.writeUInt32LE(directorySize, 12);
    end.writeUInt32LE(position, 16);
    end.writeUInt16LE(0, 20); // comment length

    return Buffer.concat([...chunks, ...directory, end]);
}

// ---------------------------------------------------------------------------
// the package the release build writes, at the size of a fixture
// ---------------------------------------------------------------------------

// The one package that is allowed to pass. Every failing fixture below is this object with exactly
// one field replaced, which is what makes "one judgement, alone" a property of the fixture rather
// than a promise in a comment.
const PASSING_APP = {
    bundleName: 'com.leo50896.triliumnotes',
    versionCode: 3,
    versionName: '1.0.0',
    minAPIVersion: PASSING_API_PACKED,
    debug: false,
    label: '$string:app_name',
    bundleType: 'app'
};

/** The fields where `app` differs from `PASSING_APP`, sorted — recomputed here, never asked of the product. */
function fieldsChanged(app) {
    const keys = new Set([...Object.keys(PASSING_APP), ...Object.keys(app)]);
    return [...keys].filter((key) => app[key] !== PASSING_APP[key]).sort();
}

function moduleJson(app) {
    return JSON.stringify({
        app,
        module: { name: 'entry', type: 'entry', mainElement: 'EntryAbility', deviceTypes: ['phone'] }
    });
}

function hapArchive(app) {
    return zip([
        { name: 'module.json', bytes: Buffer.from(moduleJson(app), 'utf8') },
        { name: 'pack.info', bytes: Buffer.from('{"summary":{"modules":[{"name":"entry"}]}}', 'utf8') },
        { name: 'ets/modules.abc', bytes: Buffer.alloc(96, 0x2a) },
        { name: 'resources.index', bytes: Buffer.alloc(24, 0) }
    ]);
}

function withTempDirectory(run) {
    const root = mkdtempSync(join(tmpdir(), 'crew-M2-22-'));
    try {
        return run(root);
    } finally {
        rmSync(root, { recursive: true, force: true });
    }
}

/** Writes `app` into `root` as a `.app` holding one deflated HAP, and hands back every byte written. */
function writePackage(root, app) {
    const hap = hapArchive(app);
    const bytes = zip([
        { name: 'pac.json', bytes: Buffer.from('{"summary":{"app":{}}}', 'utf8') },
        { name: 'pack.info', bytes: Buffer.from('{"summary":{"app":{}}}', 'utf8') },
        { name: 'entry-default-signed.hap', bytes: hap, deflate: true }
    ]);
    const path = join(root, 'fixture.app');
    writeFileSync(path, bytes);
    return { path, bytes, hap };
}

// ---------------------------------------------------------------------------
// reading the command's own answer
// ---------------------------------------------------------------------------

function runCommand(packagePath) {
    const result = spawnSync(process.execPath, [COMMAND, packagePath], { encoding: 'utf8' });
    return {
        status: result.status,
        output: (result.stdout ?? '') + (result.stderr ?? '')
    };
}

// `inspect-package: <id>/6 <title>: PASS|FAIL (<detail>)` — the shape the command prints.
const VERDICT_LINE = /^inspect-package: ([1-6])\/6 (.+?): (PASS|FAIL) \((.*)\)$/;

function verdicts(output) {
    const found = [];
    for (const line of output.split(/\r?\n/)) {
        const match = VERDICT_LINE.exec(line);
        if (match !== null) {
            found.push({ id: Number(match[1]), title: match[2], state: match[3], detail: match[4], line });
        }
    }
    return found;
}

/** The command's closing verdict line — the one that has to name the failing check by id. */
function closingLine(output) {
    return output
        .split(/\r?\n/)
        .find((line) => line === 'inspect-package: ok - all six checks pass'
            || (line.startsWith('inspect-package: FAILED - check ') && line.endsWith(' of 6 does not pass')));
}

/**
 * The six lines the command printed: all six present, in order, exactly one FAIL and it is
 * `expectedId`, the other five PASS, and the closing line names that id and no other.
 */
function assertExactlyOneCheckRed(output, expectedId, detailPieces) {
    const printed = verdicts(output);
    assert.deepEqual(printed.map((verdict) => verdict.id), [1, 2, 3, 4, 5, 6],
        'the command did not print its six findings as `<id>/6 ...` lines, one per check, in order. '
        + 'Output:\n' + output);

    const red = printed.filter((verdict) => verdict.state === 'FAIL');
    assert.equal(red.length, 1,
        'a fixture that breaks one judgement made ' + red.length + ' checks FAIL ('
        + JSON.stringify(red.map((verdict) => verdict.id)) + '); a fixture that breaks two checks proves '
        + 'neither. Failing lines:\n' + red.map((verdict) => verdict.line).join('\n'));
    assert.equal(red[0].id, expectedId,
        'the fixture breaks check ' + expectedId + ' and the command reddened check ' + red[0].id
        + ' instead: ' + red[0].line);

    const summary = closingLine(output);
    assert.ok(summary !== undefined, 'the command printed no closing verdict line. Output:\n' + output);
    assert.ok(summary.includes('check ' + expectedId + ' of 6'),
        'the closing line does not name check ' + expectedId + ' as the one that failed: ' + summary);

    for (const piece of detailPieces) {
        assert.ok(red[0].detail.includes(piece),
            'the FAIL line for check ' + expectedId + ' does not name what it saw (' + JSON.stringify(piece)
            + '), so a reader cannot tell this red from any other: ' + red[0].line);
    }

    return red[0];
}

// ---------------------------------------------------------------------------
// 1. the package that passes: six lines, exit 0
// ---------------------------------------------------------------------------

test('T-05 DoD 3: a package that breaks none of the six exits 0 and prints six PASS lines', () => {
    withTempDirectory((root) => {
        const { path } = writePackage(root, PASSING_APP);

        const run = runCommand(path);

        assert.equal(run.status, 0,
            'the command exited ' + run.status + ' for a package with debug=false, a label, bundleType '
            + '"app", a decodable API level of 17 and two sizes far under 4 GiB. Every red below is read '
            + 'against this green, so this one has to hold first. Output:\n' + run.output);

        const printed = verdicts(run.output);
        assert.deepEqual(printed.map((verdict) => verdict.id), [1, 2, 3, 4, 5, 6],
            'the command did not print six `<id>/6 ...` lines in order. Output:\n' + run.output);
        assert.deepEqual(printed.filter((verdict) => verdict.state !== 'PASS').map((verdict) => verdict.id), [],
            'the all-pass package has a check that is not PASS:\n'
            + printed.map((verdict) => verdict.line).join('\n'));
        assert.ok(!run.output.split(/\r?\n/).some((line) => line.includes('FAIL')),
            'the all-pass package printed the word FAIL somewhere. Output:\n' + run.output);
        assert.equal(closingLine(run.output), 'inspect-package: ok - all six checks pass',
            'the all-pass package did not close with the all-six-pass line. Output:\n' + run.output);

        // The passing fixture sits at 17, which is what makes the 50005009 fixture below a
        // one-field break of a green package rather than a different package built from scratch.
        assert.match(printed[3].line, /minAPIVersion=50005017 raw, decoded=17/,
            'the passing package\'s API line does not read as the decoded level 17 beside the raw '
            + '50005017: ' + printed[3].line);
    });
});

// ---------------------------------------------------------------------------
// 2..5. the four judgements that live in module.json, each red through the real command
// ---------------------------------------------------------------------------

function assertFieldMakesOneCheckRed({ app, id, field, detailPieces }) {
    return withTempDirectory((root) => {
        const { path } = writePackage(root, app);

        const changed = fieldsChanged(app);
        assert.deepEqual(changed, [field],
            'the fixture for check ' + id + ' was supposed to differ from the passing package in `' + field
            + '` alone and differs in ' + JSON.stringify(changed) + '; a fixture that breaks two things '
            + 'cannot show that one judgement is enough on its own');

        const run = runCommand(path);

        assert.equal(run.status, 1,
            'the command exited ' + run.status + ' for a package whose `' + field + '` fails check ' + id
            + '. A judgement that cannot make the command fail is not a judgement — and on check 4 that '
            + 'is exactly qa/gaps.md G75. Output:\n' + run.output);

        return assertExactlyOneCheckRed(run.output, id, detailPieces);
    });
}

test('T-05 DoD 3: check 1 goes red on its own when the package was built with debug on', () => {
    assertFieldMakesOneCheckRed({
        app: { ...PASSING_APP, debug: true },
        id: 1,
        field: 'debug',
        detailPieces: ['debug=true']
    });
});

test('T-05 DoD 3: check 2 goes red on its own when the label is empty', () => {
    assertFieldMakesOneCheckRed({
        app: { ...PASSING_APP, label: '' },
        id: 2,
        field: 'label',
        detailPieces: ['label=""']
    });
});

test('T-05 DoD 3: check 3 goes red on its own when bundleType is not "app"', () => {
    assertFieldMakesOneCheckRed({
        app: { ...PASSING_APP, bundleType: 'shared' },
        id: 3,
        field: 'bundleType',
        detailPieces: ['bundleType="shared"']
    });
});

test('T-05 DoD 3: check 4 goes red on its own on the packed 50005009, because the level is 9 and not 50005009', () => {
    const red = assertFieldMakesOneCheckRed({
        app: { ...PASSING_APP, minAPIVersion: BELOW_TEN_API_PACKED },
        id: 4,
        field: 'minAPIVersion',
        detailPieces: ['minAPIVersion=' + BELOW_TEN_API_PACKED, 'decoded=9']
    });

    // This is the arithmetic G75 is about, read back out of the command's own line: the two numbers
    // sit in opposite relations to the threshold of 10, so which one is compared decides whether
    // this fixture can go red at all. Compared raw, 50005009 >= 10 and the check could never fail.
    const raw = Number(/minAPIVersion=(\d+)/.exec(red.detail)[1]);
    const decoded = Number(/decoded=(\d+)/.exec(red.detail)[1]);
    assert.ok(raw >= 10 && decoded < 10,
        'the fixture printed raw=' + raw + ' decoded=' + decoded + '; the point of 50005009 is a raw value '
        + 'above 10 with a decoded level below it, so that one comparison reddens and the other cannot');
});

// ---------------------------------------------------------------------------
// 6..7. the two size judgements: the ceiling is injected, the measurement never is
// ---------------------------------------------------------------------------

test('T-05 DoD 3: check 5 goes red on its own when the .app is over the size ceiling', () => {
    withTempDirectory((root) => {
        const { path, bytes } = writePackage(root, PASSING_APP);

        const judged = judgePackage(path, { maxPackageBytes: 1 });

        const failed = judged.checks.filter((check) => !check.ok).map((check) => check.id);
        assert.deepEqual(failed, [5],
            'judging the package against a 1-byte ceiling failed checks ' + JSON.stringify(failed)
            + '; only check 5 may go red, and check 6 must stay green or the two size checks are one '
            + 'check counted twice');

        const sizeCheck = judged.checks[4];
        assert.equal(sizeCheck.title.includes('1'), true,
            'check 5 did not name the ceiling it compared against, so a reader cannot tell an injected '
            + 'limit from the real one: ' + sizeCheck.title);
        // The measurement is the fixture's own byte count: nothing declared in the central directory
        // was consulted, which is the whole reason this case injects the ceiling and not the size.
        assert.equal(judged.facts.packageSize, bytes.length,
            'check 5 measured ' + judged.facts.packageSize + ' bytes but the fixture is ' + bytes.length
            + ' bytes on disk — the judgement is reading something other than the package\'s length');
        assert.ok(sizeCheck.detail.includes(String(bytes.length)),
            'the check-5 detail does not print the measured byte count ' + bytes.length + ': '
            + sizeCheck.detail);

        // The same bytes at the real ceiling pass, including through the command, so the red above is
        // the injected limit and nothing else in the fixture.
        const atRealCeiling = judgePackage(path);
        assert.deepEqual(atRealCeiling.checks.filter((check) => !check.ok).map((check) => check.id), [],
            'the same fixture failed ' + JSON.stringify(atRealCeiling.checks.filter((check) => !check.ok).map((check) => check.id))
            + ' at the default ceiling, which means the red came from the fixture and not from the limit');

        const run = runCommand(path);
        assert.equal(run.status, 0,
            'the command exited ' + run.status + ' for the same fixture at the default ceiling. The DoD\'s '
            + 'own command takes no ceiling flag (`main({ argv, log, warn })`), so this is the run that '
            + 'shows the fixture itself is a passing package. Output:\n' + run.output);
        assert.equal(verdicts(run.output).find((verdict) => verdict.id === 5)?.state, 'PASS',
            'the command\'s own line for check 5 at the default ceiling is not PASS. Output:\n' + run.output);
    });
});

test('T-05 DoD 3: check 6 goes red on its own when the inner HAP is over the size ceiling', () => {
    withTempDirectory((root) => {
        const { path, hap } = writePackage(root, PASSING_APP);

        const judged = judgePackage(path, { maxHapBytes: 1 });

        const failed = judged.checks.filter((check) => !check.ok).map((check) => check.id);
        assert.deepEqual(failed, [6],
            'judging the package against a 1-byte inner-HAP ceiling failed checks ' + JSON.stringify(failed)
            + '; only check 6 may go red — the `.app` check must not, or the store\'s two limits are '
            + 'being read as one');

        const sizeCheck = judged.checks[5];
        assert.equal(sizeCheck.title.includes('1'), true,
            'check 6 did not name the ceiling it compared against: ' + sizeCheck.title);
        // The measured size is the HAP's own bytes after the `.app` entry is inflated — the number
        // the store would receive, not the deflated length inside the package.
        assert.equal(judged.facts.hapSize, hap.length,
            'check 6 measured the HAP as ' + judged.facts.hapSize + ' bytes but the HAP this case wrote '
            + 'is ' + hap.length + ' bytes');
        assert.ok(sizeCheck.detail.includes(String(hap.length)),
            'the check-6 detail does not print the measured HAP byte count ' + hap.length + ': '
            + sizeCheck.detail);

        const atRealCeiling = judgePackage(path);
        assert.deepEqual(atRealCeiling.checks.filter((check) => !check.ok).map((check) => check.id), [],
            'the same fixture failed ' + JSON.stringify(atRealCeiling.checks.filter((check) => !check.ok).map((check) => check.id))
            + ' at the default ceiling, which means the red came from the fixture and not from the limit');

        const run = runCommand(path);
        assert.equal(run.status, 0,
            'the command exited ' + run.status + ' for the same fixture at the default ceiling. Output:\n'
            + run.output);
        assert.equal(verdicts(run.output).find((verdict) => verdict.id === 6)?.state, 'PASS',
            'the command\'s own line for check 6 at the default ceiling is not PASS. Output:\n' + run.output);
    });
});
