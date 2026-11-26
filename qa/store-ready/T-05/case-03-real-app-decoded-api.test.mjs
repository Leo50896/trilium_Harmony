// T-05 DoD 2,4 — on the real signed release `.app`, the package check's own API decode and my own
//   decode of the packed `minAPIVersion` agree (`50005017` → last three digits `017` → 17 ≥ 10), the
//   inner HAP's printed name and sha256 are the ones my own read of the artifact produces, both levels
//   are under 4 GiB, and the comparison with the on-disk signed HAP of the same build is recorded —
//   where "different" is expected, not a defect.
//
// Traceability: `docs/tasks/tasks.md` v18, T-05's **DoD item 2** ("`minAPIVersion` must be decoded
//   before it is compared: the packed value `50005017` is `5.0.5(17)`, the last three digits are the
//   API level, so the script prints the raw integer and the decoded value and compares the decoded one
//   with 10; both numbers go into the evidence") and **DoD item 4** ("the measured sizes at both levels
//   go into the evidence; the inner HAP's entry name and sha256 are compared with the
//   `entry-default-signed.hap` on disk from the same build; differing from the hash T-01 recorded is
//   expected"). It is case `M2-23` of `<job folder>/M2-plan.md` §2, risk R5.
//
// What this case is, and why it is not the engineer's `case-01`. That case writes its own zip fixtures
//   and proves each of the six judgements can go red; it says in its own header that it does **not**
//   prove the real `.app` passes, because the shared suite may not build and an artifact on one machine
//   is not a fixture. This is the other observation surface: the real artifact the release build left on
//   disk, read by **two independent readers** — the command under test as a child process, and the zip
//   reader below, written here, which imports nothing from `compatibility/build/` and shares no code
//   with the command. Where the two disagree the case is red and says by how much. That is the whole
//   independence: QA does not take the script's own word for the number it prints.
//
// What it deliberately does NOT prove, so nobody reads more into a green run than is there:
//   - that the six judgements can go red. That is `case-01`'s job (fixtures), and here only the pass
//     path of the real package is observed. The one red this file can show is the API one, by pointing
//     it at a hand-broken copy through `QA_M2_23_APP` (see below).
//   - that the `.app` and the on-disk signed HAP are the same HAP. They are **not**, and that is
//     expected: the `.app` carries a repackaged HAP (its `pack.info` is a different size — the numbers
//     are printed by the last test). So nothing here asserts their hashes are equal; the equality that
//     *is* asserted is between the command's own printed facts and this file's own reading of the same
//     bytes. Compare `qa/gaps.md` G77 for what no check can bind together.
//   - that a package really over 4 GiB goes red. 4 GiB cannot be built or written here; the two size
//     facts are recorded against the published limit, and `case-01` owns the injected-limit red.
//
// The build this case reads. `build/` and `entry/build/` are not in the repository (`.gitignore`), so on
//   a clean checkout both artifacts are absent and this case is **red**, not skipped — the DoD names a
//   build artifact, and a silent skip would turn "the release package was judged" into "nothing ran".
//   The message names the two commands that produce them. This is the same accepted shape as
//   `qa/gaps.md` G31 (T-54's case-13 and its siblings).
//
// `QA_M2_23_APP` / `QA_M2_23_SIGNED_HAP` exist for exactly one purpose: pointing this case at a
//   throwaway copy of the artifact with one byte-range changed, so the "this can fail" proof runs
//   without writing anywhere in the repository. Unset — how it runs in the suite and how it ran green
//   for this report — they are the real paths resolved from this file's own location. An override
//   weakens nothing: every assertion below reads whatever it is given and is red or green on that
//   file's own bytes.
//
// Read-only against the repository: one file read per artifact, one child process, no build, no `hdc`,
//   no network, no temporary file. Repeatable: run it twice and the answer is the same, because the
//   two artifacts do not move.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { inflateRawSync } from 'node:zlib';

const here = dirname(fileURLToPath(import.meta.url));
/** The repository root this case sits in: `qa/store-ready/T-05/` -> three levels up. */
const repoRoot = resolve(here, '..', '..', '..');

/** The command under test — T-05's own file, run as a child process because "exits 0" is the DoD's word. */
const scriptPath = join(repoRoot, 'compatibility', 'build', 'inspect-package.mjs');

/** The two commands that produce the two artifacts this case reads, quoted in every "it is not there". */
const BUILD_APP = 'node compatibility/build/build-app.mjs';
const BUILD_HAP = 'node compatibility/build/build-hap.mjs';

/** The package the T-07 release build wrote, and the HAP that same build left on disk beside it. */
const packagePath = (process.env.QA_M2_23_APP ?? '') !== ''
    ? resolve(process.env.QA_M2_23_APP)
    : join(repoRoot, 'build', 'outputs', 'default', 'Trilium_Harmony_web-default-signed.app');
const signedHapPath = (process.env.QA_M2_23_SIGNED_HAP ?? '') !== ''
    ? resolve(process.env.QA_M2_23_SIGNED_HAP)
    : join(repoRoot, 'entry', 'build', 'default', 'outputs', 'default', 'entry-default-signed.hap');

/** The published-store gate DoD 2 compares the **decoded** level with, and the 4 GiB upload limit. */
const API_LEVEL_GATE = 10;
const AGC_MAX_BYTES = 4 * 1024 ** 3;

// ---------------------------------------------------------------------------
// my own zip reader — the second reader, independent of the command under test
// ---------------------------------------------------------------------------

const END_OF_CENTRAL_DIRECTORY = 0x06054b50;
const CENTRAL_DIRECTORY_ENTRY = 0x02014b50;
const LOCAL_FILE_HEADER = 0x04034b50;

/**
 * The entries of a zip archive, from its central directory.
 *
 * Deliberately a second implementation of what `inspect-package.mjs` does, not an import of it: if both
 * readers had one bug the case would confirm it. Nothing is inflated here — the `.app` holds its HAP
 * deflated and only the two entries this file reads are worth the memory.
 *
 * `centralHeaderOffset` is kept because the central record is the only place a reader trusts for a
 * stored entry's sizes, and it is where a size or a checksum would have to be corrected.
 */
function readArchive(buffer, label) {
    let end = -1;
    const oldest = Math.max(0, buffer.length - 22 - 0xffff);
    for (let at = buffer.length - 22; at >= oldest; at -= 1) {
        if (buffer.readUInt32LE(at) === END_OF_CENTRAL_DIRECTORY) {
            end = at;
            break;
        }
    }
    if (end < 0) {
        throw new Error(label + ': no end-of-central-directory record in the last 65557 bytes of '
            + buffer.length + ' — this is not the zip archive the build writes');
    }
    const count = buffer.readUInt16LE(end + 10);
    let at = buffer.readUInt32LE(end + 16);
    const entries = [];
    for (let index = 0; index < count; index += 1) {
        if (at + 46 > buffer.length || buffer.readUInt32LE(at) !== CENTRAL_DIRECTORY_ENTRY) {
            throw new Error(label + ': central directory record ' + (index + 1) + ' of ' + count
                + ' is not where the end record says it is (offset ' + at + ')');
        }
        const nameLength = buffer.readUInt16LE(at + 28);
        entries.push({
            centralHeaderOffset: at,
            name: buffer.toString('utf8', at + 46, at + 46 + nameLength),
            method: buffer.readUInt16LE(at + 10),
            crc32: buffer.readUInt32LE(at + 16),
            compressedSize: buffer.readUInt32LE(at + 20),
            size: buffer.readUInt32LE(at + 24),
            localHeaderOffset: buffer.readUInt32LE(at + 42)
        });
        at += 46 + nameLength + buffer.readUInt16LE(at + 30) + buffer.readUInt16LE(at + 32);
    }
    return entries;
}

/** Where an entry's data starts: the local header carries the length of its own name and extra field. */
function dataOffset(buffer, entry) {
    const at = entry.localHeaderOffset;
    if (at + 30 > buffer.length || buffer.readUInt32LE(at) !== LOCAL_FILE_HEADER) {
        throw new Error('entry "' + entry.name + '" does not start with a local file header, so the '
            + 'bytes after it are not the entry they claim to be');
    }
    return at + 30 + buffer.readUInt16LE(at + 26) + buffer.readUInt16LE(at + 28);
}

/** One entry's bytes, stored (method 0) or deflated (method 8) — the two methods hvigor writes. */
function entryBytes(buffer, entry) {
    const start = dataOffset(buffer, entry);
    if (start + entry.compressedSize > buffer.length) {
        throw new Error('entry "' + entry.name + '" claims ' + entry.compressedSize + ' compressed bytes '
            + 'at offset ' + start + ', past the end of its ' + buffer.length + '-byte archive');
    }
    const raw = buffer.subarray(start, start + entry.compressedSize);
    if (entry.method === 0) {
        return raw;
    }
    if (entry.method === 8) {
        return inflateRawSync(raw);
    }
    throw new Error('entry "' + entry.name + '" uses compression method ' + entry.method
        + '; this reader knows stored (0) and deflate (8)');
}

// ---------------------------------------------------------------------------
// the two readings of the real artifact
// ---------------------------------------------------------------------------

function sha256(bytes) {
    return createHash('sha256').update(bytes).digest('hex');
}

/** A line of the command's output that starts with `prefix`, or `undefined`. */
function lineStartingWith(output, prefix) {
    return output.split(/\r?\n/).find((line) => line.startsWith(prefix));
}

/**
 * My own decode of the packed `minAPIVersion`: the API level is the **last three decimal digits**
 * (`50005017` → `017` → 17). Read off the string form on purpose — the command takes it modulo 1000,
 * and two different routes to one number that agree is a stronger fact than one route used twice.
 */
function apiLevelOf(packedInteger) {
    return Number(String(packedInteger).slice(-3));
}

/** Cached, because the real `.app` is 58 MiB and its inner HAP 107 MiB: one read, one inflate, one run. */
let releaseCache;

/**
 * Everything this case asserts about the package, read once.
 *
 * Order matters: the artifact's own bytes are read and decoded **first**, and the command is run after,
 * so nothing the command prints can stand in for a number this file did not compute itself.
 */
function readRelease() {
    if (releaseCache !== undefined) {
        return releaseCache;
    }
    assert.ok(existsSync(packagePath),
        'the release package ' + packagePath + ' is not there. This case reads the **built** artifact, '
        + 'which is not in the repository (`.gitignore` has `/build/`), so on a clean checkout it must be '
        + 'built first: `' + BUILD_HAP + '` and then `' + BUILD_APP + '` (the T-07 release build writes '
        + '`build/outputs/default/Trilium_Harmony_web-default-signed.app`). No skip: the DoD judges the '
        + 'release package, and a run that silently inspected nothing would call that done');

    const appBytes = readFileSync(packagePath);
    const appEntries = readArchive(appBytes, 'the .app');
    const hapEntriesOfPackage = appEntries.filter((entry) => /\.hap$/i.test(entry.name));
    assert.equal(hapEntriesOfPackage.length, 1,
        'the package holds ' + hapEntriesOfPackage.length + ' `*.hap` entries ('
        + JSON.stringify(appEntries.map((entry) => entry.name)) + '); the store judges the module inside '
        + 'the HAP, and picking one of several would be a guess about which one is the app');

    const hapEntry = hapEntriesOfPackage[0];
    const hapBytes = entryBytes(appBytes, hapEntry);
    const hapEntries = readArchive(hapBytes, 'the HAP inside the .app');
    const moduleEntry = hapEntries.find((entry) => entry.name === 'module.json');
    assert.ok(moduleEntry !== undefined,
        'the HAP "' + hapEntry.name + '" inside the package holds no `module.json`, so there is no '
        + 'packed `minAPIVersion` to decode; it holds ' + hapEntries.length + ' entries instead');

    const moduleText = entryBytes(hapBytes, moduleEntry).toString('utf8');
    let moduleJson;
    try {
        moduleJson = JSON.parse(moduleText);
    } catch (error) {
        throw new Error('`module.json` out of the HAP is not JSON: ' + (error?.message ?? String(error)));
    }
    const packed = moduleJson?.app?.minAPIVersion;
    assert.equal(typeof packed, 'number',
        '`module.json` inside the package carries no numeric `app.minAPIVersion` (it is '
        + JSON.stringify(packed) + '), so DoD 2 has no integer to decode');

    const innerPackInfo = hapEntries.find((entry) => entry.name === 'pack.info');

    releaseCache = {
        appBytes,
        appEntries,
        hapEntry,
        hapBytes,
        hapEntries,
        moduleEntry,
        moduleText,
        packed,
        apiLevel: apiLevelOf(packed),
        innerPackInfoBytes: innerPackInfo === undefined ? undefined : entryBytes(hapBytes, innerPackInfo),
        packageSha256: sha256(appBytes),
        hapSha256: sha256(hapBytes)
    };
    return releaseCache;
}

/** One run of the command on the package under test, and the lines the four tests read out of it. */
let cliCache;

function runCli() {
    if (cliCache !== undefined) {
        return cliCache;
    }
    assert.ok(existsSync(scriptPath),
        'the command under test ' + scriptPath + ' is not there; T-05 owns that file');

    const result = spawnSync(process.execPath, [scriptPath, packagePath], {
        cwd: repoRoot,
        encoding: 'utf8',
        timeout: 300000
    });
    if (result.error !== undefined) {
        throw new Error('could not run `node compatibility/build/inspect-package.mjs ' + packagePath
            + '`: ' + result.error.message);
    }
    const output = (result.stdout ?? '') + (result.stderr ?? '');
    cliCache = { status: result.status, output };
    return cliCache;
}

/** The command's own line for check `id` (`inspect-package: <id>/6 ...`), or `undefined`. */
function checkLine(output, id) {
    return lineStartingWith(output, 'inspect-package: ' + id + '/6 ');
}

// ---------------------------------------------------------------------------
// DoD 1 on the real artifact: the six lines, and the exit code
// ---------------------------------------------------------------------------

test('T-05 DoD 2,4 / M2-23: the real signed release .app passes all six checks and exits 0', () => {
    const run = runCli();

    assert.equal(run.status, 0,
        'the command exited ' + run.status + ' on the package under test (' + packagePath
        + ') instead of 0. Every line it printed:\n' + run.output);
    for (const id of [1, 2, 3, 4, 5, 6]) {
        const line = checkLine(run.output, id);
        assert.ok(line !== undefined,
            'the command printed no `' + id + '/6` line for the package under test. Output:\n' + run.output);
        assert.ok(line.includes(' PASS '),
            'check ' + id + ' is not a PASS on the package under test: ' + line);
    }
    assert.ok(run.output.includes('inspect-package: ok - all six checks pass'),
        'the command did not close with its all-six-pass line, so a reader cannot tell six passes from '
        + 'five passes and a missing line. Output:\n' + run.output);
});

// ---------------------------------------------------------------------------
// DoD 2: the packed integer, decoded by me, against the number the command printed
// ---------------------------------------------------------------------------

test('T-05 DoD 2 / M2-23: my own decode of the packed minAPIVersion is the level the command printed, and it clears 10', () => {
    const release = readRelease();
    const run = runCli();
    const line = checkLine(run.output, 4);

    assert.ok(line !== undefined,
        'the command printed no `4/6` line for the package under test, so the API judgement was never '
        + 'made. Output:\n' + run.output);

    assert.ok(Number.isInteger(release.apiLevel) && release.apiLevel >= 0 && release.apiLevel < 1000,
        'the last three decimal digits of ' + release.packed + ' read as ' + release.apiLevel
        + ', which is not an API level read out of a packed version — the case is broken, not the package');

    assert.ok(release.apiLevel >= API_LEVEL_GATE,
        'the packed `minAPIVersion` ' + release.packed + ' decodes to API level ' + release.apiLevel
        + ' (last three digits `' + String(release.packed).slice(-3) + '`), below the published store gate '
        + API_LEVEL_GATE + '. DoD 2 compares the **decoded** level with ' + API_LEVEL_GATE
        + ', so this is the number that decides the package, and it does not pass');

    assert.ok(line.includes(String(release.packed)),
        'the API line does not print the raw packed integer ' + release.packed + ' that I read out of '
        + '`module.json`: ' + line);
    assert.ok(line.includes('decoded=' + release.apiLevel),
        'the API line does not print the decoded level ' + release.apiLevel
        + ' (raw ' + release.packed + ', last three digits `' + String(release.packed).slice(-3) + '`) '
        + 'that I computed myself: ' + line);
    assert.ok(line.includes('PASS'),
        'the API judgement on the real package is not PASS although its decoded level ' + release.apiLevel
        + ' clears ' + API_LEVEL_GATE + ': ' + line);

    console.log('M2-23: raw minAPIVersion=' + release.packed + ' (from module.json inside the inner HAP), '
        + 'last three digits `' + String(release.packed).slice(-3) + '`, decoded level='
        + release.apiLevel + ', gate=' + API_LEVEL_GATE + ', margin=' + (release.apiLevel - API_LEVEL_GATE)
        + '; command line: ' + line);
});

// ---------------------------------------------------------------------------
// DoD 2 and 4: the command's two facts, against my own read of the same bytes, and the size facts
// ---------------------------------------------------------------------------

test('T-05 DoD 2,4 / M2-23: the command\'s two facts are the ones my own read produces, and both levels are under 4 GiB', () => {
    const release = readRelease();
    const run = runCli();

    // --- the fact line: the inner HAP's name and sha256, as the command read them
    const factLine = run.output.split(/\r?\n/).find((line) => line.includes('fact: inner HAP '));
    assert.ok(factLine !== undefined,
        'the command printed no `fact: inner HAP ...` line, so the name and sha256 the DoD wants '
        + 'recorded are not published. Output:\n' + run.output);
    assert.ok(factLine.includes('"' + release.hapEntry.name + '"'),
        'the fact line does not name the inner HAP entry my own reader found ('
        + JSON.stringify(release.hapEntry.name) + '): ' + factLine);
    const printedHash = /\bsha256 ([0-9a-f]{64})\b/.exec(factLine)?.[1];
    assert.ok(printedHash !== undefined,
        'the fact line carries no 64-hex sha256: ' + factLine);
    assert.equal(printedHash, release.hapSha256,
        'the command prints sha256 ' + printedHash + ' for the inner HAP, but the sha256 of the bytes I '
        + 'extracted from the package myself is ' + release.hapSha256 + '. Either the two readers are not '
        + 'reading the same entry, or the printed digest is not of the entry it names — which would make '
        + 'the "recorded in evidence" half of DoD 4 a number nobody can rely on');

    // --- the size facts, measured by me, printed by the command, against the published limit
    const packageSize = statSync(packagePath).size;
    assert.equal(packageSize, release.appBytes.length,
        'the package is ' + packageSize + ' bytes on disk but ' + release.appBytes.length
        + ' bytes as I read it, so the size facts below describe two different files');
    assert.ok(packageSize <= AGC_MAX_BYTES,
        'the `.app` is ' + packageSize + ' bytes, over the ' + AGC_MAX_BYTES + '-byte upload limit '
        + '(4 GiB) the store publishes');
    assert.ok(release.hapBytes.length <= AGC_MAX_BYTES,
        'the inner HAP is ' + release.hapBytes.length + ' bytes, over the ' + AGC_MAX_BYTES
        + '-byte upload limit (4 GiB)');

    const packageLine = checkLine(run.output, 5);
    const hapLine = checkLine(run.output, 6);
    assert.ok(packageLine !== undefined && packageLine.includes(String(AGC_MAX_BYTES)),
        'the `.app` size line does not print the ' + AGC_MAX_BYTES + '-byte limit it compared against, so '
        + 'a green run would not show which limit was used: ' + packageLine);
    assert.ok(hapLine !== undefined && hapLine.includes(String(AGC_MAX_BYTES)),
        'the inner HAP size line does not print the ' + AGC_MAX_BYTES + '-byte limit: ' + hapLine);
    assert.ok(packageLine.includes(String(packageSize)),
        'the `.app` size line does not print the ' + packageSize + ' bytes I measured on disk: '
        + packageLine);
    assert.ok(hapLine.includes(String(release.hapBytes.length)),
        'the inner HAP size line does not print the ' + release.hapBytes.length
        + ' bytes I measured by extracting the entry: ' + hapLine);

    console.log('M2-23: package ' + packageSize + ' bytes (' + (packageSize / 1024 / 1024).toFixed(1)
        + ' MiB) sha256 ' + release.packageSha256 + '; inner HAP "' + release.hapEntry.name + '" '
        + release.hapBytes.length + ' bytes (' + (release.hapBytes.length / 1024 / 1024).toFixed(1)
        + ' MiB) sha256 ' + release.hapSha256 + '; limit ' + AGC_MAX_BYTES + ' bytes at both levels; '
        + '`.app` entries ' + release.appEntries.length + ', inner HAP entries ' + release.hapEntries.length
        + ', module.json ' + release.moduleText.length + ' chars');
});

// ---------------------------------------------------------------------------
// DoD 4: the comparison with the on-disk HAP of the same build — recorded, and unequal on purpose
// ---------------------------------------------------------------------------

test('T-05 DoD 4 / M2-23: the inner HAP compared with the on-disk signed HAP of the same build is recorded, and equal is the wrong expectation', () => {
    const release = readRelease();

    assert.ok(existsSync(signedHapPath),
        'the signed HAP ' + signedHapPath + ' is not there, and DoD 4 compares the inner HAP with it. It '
        + 'is written by the same release build as the `.app` (`.gitignore` keeps it out of the '
        + 'repository), so build first: `' + BUILD_HAP + '` and then `' + BUILD_APP + '`. No skip: the '
        + 'comparison is the item');

    const signedBytes = readFileSync(signedHapPath);
    const signedSha256 = sha256(signedBytes);
    const signedEntries = readArchive(signedBytes, 'the on-disk signed HAP');
    const signedPackInfo = signedEntries.find((entry) => entry.name === 'pack.info');
    const signedPackInfoBytes = signedPackInfo === undefined ? undefined : entryBytes(signedBytes, signedPackInfo);

    // The on-disk HAP carries the same `module.json` source, so the packed integer is read out of it too.
    // Two archives, one number: the level this case reports then does not rest on a single copy of a
    // single file, and a mismatch says the two artifacts are not the same build (M2-plan risk R5).
    const signedModule = signedEntries.find((entry) => entry.name === 'module.json');
    assert.ok(signedModule !== undefined,
        'the on-disk signed HAP holds no `module.json` (' + signedEntries.length + ' entries), so the '
        + 'packed integer cannot be read out of it for the cross-check');
    const signedPacked = JSON.parse(entryBytes(signedBytes, signedModule).toString('utf8'))?.app?.minAPIVersion;
    assert.equal(signedPacked, release.packed,
        'the `.app`\'s inner HAP packs `minAPIVersion` ' + release.packed + ' while the on-disk signed HAP '
        + 'packs ' + signedPacked + '. DoD 4 compares the two artifacts of **one** build, so two different '
        + 'module.json values mean the two files on disk are not that one build — rebuild both with `'
        + BUILD_HAP + '` and `' + BUILD_APP + '` before recording any of the numbers below');
    assert.equal(apiLevelOf(signedPacked), release.apiLevel,
        'the same packed integer ' + signedPacked + ' decoded to two different levels; that is a bug in '
        + 'this case, not in the package');

    // The comparison, both ways, as numbers a reader can check.
    const sameBytes = release.hapBytes.length === signedBytes.length
        && release.hapSha256 === signedSha256;
    const nameOfSigned = 'entry-default-signed.hap';
    const innerName = release.hapEntry.name;

    // What the DoD asks for is the comparison and the record, not equality. The equality that has to
    // hold is between the two sizes and the published limit, and between a well-formed sha256 and the
    // bytes it names.
    assert.match(release.hapSha256, /^[0-9a-f]{64}$/, 'the inner HAP sha256 is not a sha256: ' + release.hapSha256);
    assert.match(signedSha256, /^[0-9a-f]{64}$/, 'the on-disk HAP sha256 is not a sha256: ' + signedSha256);
    assert.ok(signedBytes.length <= AGC_MAX_BYTES,
        'the on-disk signed HAP is ' + signedBytes.length + ' bytes, over the ' + AGC_MAX_BYTES
        + '-byte limit the store publishes');
    assert.ok(release.innerPackInfoBytes !== undefined && signedPackInfoBytes !== undefined,
        'one of the two HAPs holds no `pack.info`, so the recorded reason the two HAPs differ is missing '
        + 'on one side: inner=' + (release.innerPackInfoBytes === undefined ? 'absent' : 'present')
        + ', on-disk=' + (signedPackInfoBytes === undefined ? 'absent' : 'present'));

    console.log('M2-23: comparison with the on-disk HAP of the same build — inner entry "' + innerName
        + '" ' + release.hapBytes.length + ' bytes sha256 ' + release.hapSha256
        + '; on disk "' + nameOfSigned + '" ' + signedBytes.length + ' bytes sha256 ' + signedSha256
        + '; same bytes: ' + sameBytes + ' (expected: false — the `.app` embeds a repackaged HAP, not a '
        + 'copy of the signed one); pack.info inner ' + release.innerPackInfoBytes.length
        + ' bytes vs on-disk ' + signedPackInfoBytes.length + ' bytes, difference '
        + (release.innerPackInfoBytes.length - signedPackInfoBytes.length) + ' bytes; on-disk entries '
        + signedEntries.length + '; both read `minAPIVersion` ' + release.packed + ' → level '
        + apiLevelOf(signedPacked) + '; inner name ends with .hap: ' + /\.hap$/i.test(innerName));
    console.log('M2-23: what this comparison can and cannot say — the two files are the two artifacts one '
        + 'release build wrote, and they are expected to differ; nothing here binds the device-installed '
        + 'HAP to the uploaded `.app` (qa/gaps.md G77). The equality this case does assert is between the '
        + 'command\'s printed facts and my own read of the same bytes');
});
