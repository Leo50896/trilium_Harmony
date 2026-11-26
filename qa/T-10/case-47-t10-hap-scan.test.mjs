// T-10 DoD item 6 -- the two sha256 the HAP scan records are checkable by somebody who was not
// there, without unpacking anything.
//
// What this proves, in one line: `device-test.json` names the signed HAP it scanned and that HAP's
// sha256, names `ets/modules.abc` inside it with its own sha256 and byte count, records HOW the scan
// was done, and records the hit counts CRD 0003 judges -- zero for the three debug API names and at
// least one for `[MEASURE]` and `page-report.json`; and whatever of that is still on disk agrees with
// the seal, or the seal carries the recipe that lets a reader reproduce the scan.
//
// Traceability: `T-10` DoD item 6 of `docs/tasks/tasks.md`, added by CRD 0003 --
//   "解开签名 HAP，扫包里的 **`ets/modules.abc`** … 判据：调试 API 名**零命中**；`[MEASURE]` 与
//    `page-report.json` 两个字面量**在 M0 末态必须命中**；找不到 `modules.abc` 时红并打印试过的
//    全部路径。两个 sha256 记进 `device-test.json`。"
//
// Why this case does not unpack the HAP again: `docs/decisions/adr/0006-repeatable-build.md` says the
// HAP itself is not reproducible (`dist-manifest.sha256` is, the `.hap` is not), so any later rebuild
// legitimately produces a file with a different digest. Re-unpacking today's HAP and comparing its
// `modules.abc` with the sealed digest would therefore be red on a correct tree the day after the
// seal -- a case that can never be green teaches the next reader to ignore it. So the check is the
// one the DoD actually asks for: the two digests are RECORDED (item 6), and a reader can re-derive
// them from what is recorded (this case). The part that cannot be re-derived -- that the file at
// `hap.path` today is byte-identical to the one sealed -- is written down as a gap in the report, not
// asserted into a false red.
//
// Nothing here touches a device, starts a build, or goes to the network (qa/gaps.md G6); it reads
// one JSON file and hashes one file that may be on disk.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, '..', '..');

/** The seal whose two digests this case is about. */
const DEVICE_TEST_REL = 'docs/evidence/M0/device-test.json';
/** The bytecode inside the HAP, one directory down - not at the archive root (CRD 0003). */
const MODULES_ABC_IN_HAP = 'ets/modules.abc';
/** The three names a release build may not carry (ADR 0001). */
const DEBUG_API_NAMES = ['setWebDebuggingAccess', 'webDebug', 'devtools'];
/** The two literals that have to be IN the shipped bundle at M0's end (CRD 0003). */
const REQUIRED_LITERALS = ['[MEASURE]', 'page-report.json'];
/** A lower-case sha256. */
const SHA256 = /^[0-9a-f]{64}$/;

function readJson(relativePath) {
    const path = resolve(repoRoot, relativePath);
    assert.equal(existsSync(path), true, relativePath + ' has to be readable at ' + path);
    return JSON.parse(readFileSync(path, 'utf8'));
}

/** The sha256 of a file on disk, lower-case. */
function sha256Of(path) {
    return createHash('sha256').update(readFileSync(path)).digest('hex');
}

/**
 * Every finding in the seal's own record of the scan, as a list a reader can act on.
 *
 * `onDisk` is `{ exists, sha256 }` for the HAP `hap.path` names right now. It is used for ONE thing:
 * when the sealed digest and the on-disk digest agree, a reader can check the scan directly, and that
 * is worth saying out loud. When they differ (a rebuild since the seal, ADR 0006), the seal has to
 * carry the recipe instead, and that is what the `how` / `sha256` / `bytes` checks below hold.
 */
function auditScan(evidence, onDisk) {
    const findings = [];
    const note = (item, why, found) => findings.push({ item: item, why: why, found: found });

    const hap = evidence === null || typeof evidence !== 'object' ? undefined : evidence.hap;
    if (hap === null || typeof hap !== 'object') {
        note('hap', 'does not record the signed HAP it scanned', hap);
    } else {
        const path = String(hap.path === undefined ? '' : hap.path);
        if (path === '') {
            note('hap.path', 'is missing or empty', hap.path);
        } else {
            // A repo-relative path: a reader of the repository has to be able to find it, and an
            // absolute path from someone's machine finds nothing on anybody else's.
            if (path.startsWith('/') || /^[A-Za-z]:/.test(path)) {
                note('hap.path', 'is absolute, so it only resolves on the machine that sealed it', path);
            }
            if (path.split(/[\\/]/).includes('..')) {
                note('hap.path', 'climbs out of the repository with ".."', path);
            }
            if (!/^entry[\\/]build[\\/]/.test(path)) {
                note('hap.path', 'does not point into entry/build/ where the signed HAP is built', path);
            }
        }
        if (!SHA256.test(String(hap.sha256 === undefined ? '' : hap.sha256))) {
            note('hap.sha256', 'is not a lower-case sha256', hap.sha256);
        }
    }

    const modules = evidence === null || typeof evidence !== 'object' ? undefined : evidence.modules_abc;
    if (modules === null || typeof modules !== 'object') {
        note('modules_abc', 'does not record the bytecode the scan judged', modules);
    } else {
        if (modules.path_in_hap !== MODULES_ABC_IN_HAP) {
            note('modules_abc.path_in_hap', 'is not ' + MODULES_ABC_IN_HAP, modules.path_in_hap);
        }
        if (!SHA256.test(String(modules.sha256 === undefined ? '' : modules.sha256))) {
            note('modules_abc.sha256', 'is not a lower-case sha256', modules.sha256);
        }
        if (!Number.isInteger(modules.bytes) || modules.bytes <= 0) {
            note('modules_abc.bytes', 'is not the positive byte count of the extracted file', modules.bytes);
        }

        const scan = modules.scan === null || typeof modules.scan !== 'object' ? {} : modules.scan;
        // The unpack recipe. Without it the digest above is a number nobody can arrive at again in a
        // checkout whose HAP has been rebuilt (ADR 0006: the HAP itself is not reproducible).
        const how = String(scan.how === undefined ? '' : scan.how);
        if (how === '') {
            note('modules_abc.scan.how', 'does not say how the file was extracted from the HAP', scan.how);
        } else {
            if (!/tar|zip/i.test(how)) {
                note('modules_abc.scan.how', 'names no unpacker (tar / System.IO.Compression.ZipFile)',
                    scan.how);
            }
            if (!how.includes(MODULES_ABC_IN_HAP)) {
                note('modules_abc.scan.how', 'does not name the entry that was extracted', scan.how);
            }
        }

        const debugNames = scan.debug_api_names === null || typeof scan.debug_api_names !== 'object'
            ? {} : scan.debug_api_names;
        for (const name of DEBUG_API_NAMES) {
            if (!Object.hasOwn(debugNames, name)) {
                note('scan.debug_api_names', 'records no hit count for ' + name, '(absent)');
            } else if (debugNames[name] !== 0) {
                note('scan.debug_api_names', 'records ' + name + ' ' + JSON.stringify(debugNames[name])
                    + ' time(s); a debug channel in the release build is what ADR 0001 forbids',
                    debugNames[name]);
            }
        }

        // The positive half is a COUNT, not a flag: CRD 0003 says the literals have to be there at
        // M0's end, and a count is what makes an absence visible.
        const literals = scan.required_literals === null || typeof scan.required_literals !== 'object'
            ? {} : scan.required_literals;
        for (const literal of REQUIRED_LITERALS) {
            if (!Object.hasOwn(literals, literal)) {
                note('scan.required_literals', 'records no hit count for ' + literal, '(absent)');
            } else if (!Number.isInteger(literals[literal]) || literals[literal] <= 0) {
                note('scan.required_literals', literal + ' is not recorded as a positive hit count; the '
                    + 'measurement code has to be in the shipped bundle (CRD 0003)',
                    literals[literal]);
            }
        }
    }

    // The closing the DoD asks for: two digests, and a way to arrive at them. Either the HAP on disk
    // still hashes to the sealed digest (check it directly), or the seal carries how + the bytecode
    // digest (re-derive it). Anything else is a number nobody can check.
    const direct = onDisk !== null && onDisk !== undefined && onDisk.exists === true
        && evidence.hap !== undefined && onDisk.sha256 === evidence.hap.sha256;
    if (!direct) {
        const modulesAgain = evidence.modules_abc === undefined ? {} : evidence.modules_abc;
        const scanAgain = modulesAgain.scan === undefined ? {} : modulesAgain.scan;
        const recipeComplete = typeof scanAgain.how === 'string' && scanAgain.how !== ''
            && SHA256.test(String(modulesAgain.sha256 === undefined ? '' : modulesAgain.sha256));
        if (!recipeComplete) {
            note('verifiability', 'the sealed HAP is not on disk with the sealed digest, and the seal '
                + 'carries neither a complete unpack recipe nor the bytecode digest - nobody can '
                + 're-derive the scan', '(incomplete)');
        }
    }

    return findings;
}

/** The findings as one block a reader can act on. */
function report(findings) {
    return findings.length + ' scan defect(s):\n'
        + findings.map((finding, index) => '  ' + (index + 1) + '. ' + finding.item + ': '
            + finding.why + ' (found ' + JSON.stringify(finding.found) + ')').join('\n');
}

// ---------------------------------------------------------------------------
// the seal's own record of the scan
// ---------------------------------------------------------------------------

test('T-10 DoD 6: device-test.json records the HAP, modules.abc, the recipe and the hit counts', () => {
    const evidence = readJson(DEVICE_TEST_REL);

    // Whatever is at `hap.path` today, if anything: hashed, never unpacked, and only ever recorded.
    const hapPath = evidence.hap !== undefined && typeof evidence.hap.path === 'string'
        ? resolve(repoRoot, evidence.hap.path) : null;
    const onDisk = hapPath !== null && existsSync(hapPath)
        ? { exists: true, sha256: sha256Of(hapPath) }
        : { exists: false, sha256: null };

    const findings = auditScan(evidence, onDisk);
    assert.deepEqual(findings, [], 'the scan record does not hold up:\n' + report(findings));

    // What is recorded, printed so the difference between the seal and today's tree is visible
    // without turning a legitimate rebuild into a red (ADR 0006).
    const sealedHap = String(evidence.hap.sha256);
    const sealedAbc = String(evidence.modules_abc.sha256);
    const direct = onDisk.exists && onDisk.sha256 === sealedHap;
    console.log('T-10 DoD 6: sealed hap.sha256   = ' + sealedHap);
    console.log('T-10 DoD 6: on-disk hap.sha256  = '
        + (onDisk.exists ? onDisk.sha256 : '(the HAP is not on disk in this checkout)'));
    console.log('T-10 DoD 6: sealed modules.abc  = ' + sealedAbc + ' (' + evidence.modules_abc.bytes
        + ' byte(s), from ' + MODULES_ABC_IN_HAP + ')');
    console.log('T-10 DoD 6: verifiable directly = ' + direct
        + (direct ? ' (the HAP on disk is the sealed one)'
            : ' (rebuilt since the seal - the recipe and modules_abc.sha256 are what a reader re-derives)'));

    // The recipe has to be a recipe: an unpacker, the entry, and the digest of what came out.
    assert.match(String(evidence.modules_abc.scan.how), /tar|zip/i,
        'the seal says which unpacker was used, so the scan can be repeated');
    assert.ok(String(evidence.modules_abc.scan.how).includes(MODULES_ABC_IN_HAP),
        'the seal names the entry it extracted');
    assert.equal(evidence.modules_abc.path_in_hap, MODULES_ABC_IN_HAP);

    // And no debug channel in the release build: the three names at zero, as recorded counts.
    for (const name of DEBUG_API_NAMES) {
        assert.equal(evidence.modules_abc.scan.debug_api_names[name], 0,
            'the sealed scan records ' + name + ' ' + JSON.stringify(
                evidence.modules_abc.scan.debug_api_names[name]) + ' time(s); ADR 0001 forbids one');
    }
    for (const literal of REQUIRED_LITERALS) {
        assert.ok(Number.isInteger(evidence.modules_abc.scan.required_literals[literal])
            && evidence.modules_abc.scan.required_literals[literal] > 0,
            'the sealed scan records ' + literal + ' as a positive hit count at M0\'s end (CRD 0003)');
    }
});

// ---------------------------------------------------------------------------
// the negative half: a scan record that would not hold up has to be red
// ---------------------------------------------------------------------------

test('T-10 DoD 6: a moved hit count or a lost recipe is red, and the red names the item', () => {
    const evidence = readJson(DEVICE_TEST_REL);
    const onDisk = { exists: false, sha256: null };

    assert.deepEqual(auditScan(evidence, onDisk).filter((finding) => finding.item === 'verifiability'), [],
        'with no HAP on disk the recipe has to be complete, and the real seal\'s is');

    // The four ways this record could stop being checkable, each broken in a copy inside a directory
    // `mkdtempSync` made. The sealed file is never edited.
    const breakages = [
        { name: 'a debug API name that comes back',
            apply: (copy) => { copy.modules_abc.scan.debug_api_names.setWebDebuggingAccess = 1; },
            expects: 'scan.debug_api_names' },
        { name: 'a required literal that is gone',
            apply: (copy) => { copy.modules_abc.scan.required_literals['page-report.json'] = 0; },
            expects: 'scan.required_literals' },
        { name: 'no unpack recipe',
            apply: (copy) => { copy.modules_abc.scan.how = ''; },
            expects: 'modules_abc.scan.how' },
        { name: 'no bytecode digest',
            apply: (copy) => { copy.modules_abc.sha256 = ''; },
            expects: 'modules_abc.sha256' }
    ];

    const sandbox = mkdtempSync(join(tmpdir(), 't10-scan-'));
    try {
        for (const breakage of breakages) {
            const copy = JSON.parse(JSON.stringify(evidence));
            breakage.apply(copy);
            const path = join(sandbox, 'device-test.json');
            copyFileSync(resolve(repoRoot, DEVICE_TEST_REL), path);
            writeFileSync(path, JSON.stringify(copy, null, 2) + '\n', 'utf8');

            const broken = JSON.parse(readFileSync(path, 'utf8'));
            const findings = auditScan(broken, onDisk);
            const text = report(findings);
            assert.ok(findings.length > 0, breakage.name + ' has to be red:\n' + text);
            assert.ok(findings.some((finding) => finding.item === breakage.expects),
                breakage.name + ' has to be reported against ' + breakage.expects + ':\n' + text);
        }
    } finally {
        rmSync(sandbox, { recursive: true, force: true });
    }

    // And proof that the case is not red for a reason of its own making: the same record, unbroken,
    // is green with no HAP on disk.
    assert.deepEqual(auditScan(evidence, onDisk), [],
        'the sealed record passes the same audit that the four breakages fail');
});
