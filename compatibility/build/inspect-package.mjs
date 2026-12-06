#!/usr/bin/env node
/**
 * Judge the release package the way the store does: six checks over the artifact, one line each, and a
 * non-zero exit when any of them fails.
 *
 * PRD MH2 asks for a judgement about the **package**, not about the build: "inside the package
 * `debug:false`, `label` non-empty, `bundleType:"app"`, API level >= 10, HAP <= 4 GB". `build-app.mjs`
 * can report a successful build and still hand over a package the store rejects, so these six
 * questions are put to the bytes on disk: the `.app` is opened, the HAP inside it is opened, and
 * `module.json` is read out of the HAP. Nothing here runs hvigor, so the check costs a second instead
 * of a build, and it can be pointed at a package somebody sent by mail.
 *
 * **Why the API check is not `minAPIVersion >= 10` (C-03, the consistency pass).** The packed integer
 * is the whole version in one number - `50005017` is `5.0.5(17)` - and the API level is its last three
 * digits. Compared as it stands, the packed value is greater than 10 for every package ever built:
 * a check that cannot go red. So the line prints both numbers, the raw integer beside the decoded
 * level, and only the decoded level is compared with 10. `decodeApiLevel` is exported on its own, so
 * that arithmetic is judged by a case rather than by whoever reads this file.
 *
 * **Why the archive is read here instead of with a library.** The project adds no dependencies, and
 * the shared suite may neither install one nor build (qa/gaps.md G6). A store check that needs a
 * 40-second build before it can say "debug is true" is a check nobody runs. Only `node:*` is imported
 * (T-05 DoD). The reader is the classic zip central directory plus `inflateRawSync`: enough for what
 * hvigor writes, and deliberately not zip64 - an archive over 4 GiB fails check 5 (or 6) anyway, which
 * is the answer this command exists to give.
 *
 * The six are the only checks. The upstream `*.spec.ts` count is printed **as a fact, not as a
 * seventh gate**: pruning those files is T-04's job, and a second gate here would let this command
 * disagree with its own DoD.
 *
 * Usage, from the repository root:
 *   node compatibility/build/inspect-package.mjs build\outputs\default\<name>.app
 *
 * Exit code 0 = all six pass, 1 = at least one does not (the FAIL lines say which), or the package
 * could not be read at all (one line saying why, never a stack trace).
 */
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { inflateRawSync } from 'node:zlib';

/** The upload limit the two size checks are about: 4 GiB, printed on both of their lines. */
const AGC_MAX_BYTES = 4 * 1024 ** 3;

const END_OF_CENTRAL_DIRECTORY = 0x06054b50;
const CENTRAL_DIRECTORY_ENTRY = 0x02014b50;
const LOCAL_FILE_HEADER = 0x04034b50;
const END_RECORD_SIZE = 22;
const MAX_COMMENT_SIZE = 0xffff;

/**
 * The API level inside the packed `minAPIVersion` integer: `50005017` is `5.0.5(17)`, so `17`.
 *
 * The last three digits, kept as a number - `017` and `17` are the same level, and the check that
 * uses this compares it with 10.
 */
export function decodeApiLevel(packedInteger) {
    return packedInteger % 1000;
}

/**
 * The entries of a zip archive, read from its central directory.
 *
 * An object per entry - `name`, `method` (0 stored, 8 deflate), `crc32`, `compressedSize`, `size`,
 * and where its local header is - and nothing inflated yet: the `.app` holds a 112 MB HAP deflated,
 * and only the two entries this command actually reads are worth the memory. The entry order is the
 * directory's, which is what a reader comparing two packages wants.
 */
export function readZipEntries(archive) {
    const end = findEndOfCentralDirectory(archive);
    const count = archive.readUInt16LE(end + 10);
    let at = archive.readUInt32LE(end + 16);
    const entries = [];
    for (let index = 0; index < count; index += 1) {
        if (at + 46 > archive.length || archive.readUInt32LE(at) !== CENTRAL_DIRECTORY_ENTRY) {
            throw new Error('central directory record ' + (index + 1) + ' of ' + count
                + ' is not where the end record says it is');
        }
        const nameLength = archive.readUInt16LE(at + 28);
        entries.push({
            name: archive.toString('utf8', at + 46, at + 46 + nameLength),
            method: archive.readUInt16LE(at + 10),
            crc32: archive.readUInt32LE(at + 16),
            compressedSize: archive.readUInt32LE(at + 20),
            size: archive.readUInt32LE(at + 24),
            localHeaderOffset: archive.readUInt32LE(at + 42)
        });
        at += 46 + nameLength + archive.readUInt16LE(at + 30) + archive.readUInt16LE(at + 32);
    }
    return entries;
}

/**
 * One entry's text, inflated - the second half of `readZipEntries`.
 *
 * `entry` is one of the objects that function returned, and `archive` the same buffer it was read
 * from. The local header is re-read rather than trusted from the directory because only the local
 * header carries the length of its own name and extra field, which is what says where the data
 * starts.
 */
export function readEntryText(archive, entry) {
    return entryBytes(archive, entry).toString('utf8');
}

/**
 * The six checks and the numbers behind them, read out of one package.
 *
 * Returns `{ ok, checks, facts }`: `checks` is always all six, in the order the store's list is
 * written in, so a caller can print every one of them whether or not it passes. `facts` carries the
 * figures that belong in evidence rather than in a verdict - the two sizes, the inner HAP's name and
 * digest, and the `*.spec.ts` count.
 *
 * `maxPackageBytes` and `maxHapBytes` default to the store's 4 GiB and exist as seams for the same
 * reason `build-app.mjs` injects `spawn` and `env`: a case cannot write a 4 GiB archive, so a test of
 * the size checks injects the limit - never the measurement, which stays the fixture's own byte
 * count. The printed line names the limit, so a default that was quietly loosened shows up in the
 * output.
 */
export function judgePackage(packagePath, {
    maxPackageBytes = AGC_MAX_BYTES,
    maxHapBytes = AGC_MAX_BYTES
} = {}) {
    const packageBytes = readFileSync(packagePath);
    const packageEntries = readZipEntries(packageBytes);
    const hapEntry = packageEntries.find((entry) => entry.name.toLowerCase().endsWith('.hap'));
    if (hapEntry === undefined) {
        throw new Error('the package holds no *.hap entry (it holds '
            + packageEntries.map((entry) => '"' + entry.name + '"').join(', ')
            + '); the module the store judges lives inside the HAP');
    }
    const hapBytes = entryBytes(packageBytes, hapEntry);
    const hapEntries = readZipEntries(hapBytes);
    const moduleEntry = hapEntries.find((entry) => entry.name === 'module.json');
    if (moduleEntry === undefined) {
        throw new Error('the HAP "' + hapEntry.name + '" inside the package holds no module.json');
    }
    const moduleJson = JSON.parse(readEntryText(hapBytes, moduleEntry));
    const app = moduleJson?.app ?? {};

    const packageSize = packageBytes.length;
    const hapSize = hapBytes.length;
    const rawMinAPIVersion = app.minAPIVersion;
    const apiLevel = decodeApiLevel(rawMinAPIVersion);

    const checks = [
        {
            id: 1,
            title: 'debug is false',
            ok: app.debug === false,
            detail: 'debug=' + JSON.stringify(app.debug)
        },
        {
            id: 2,
            title: 'label is not empty',
            ok: typeof app.label === 'string' && app.label.trim() !== '',
            detail: 'label=' + JSON.stringify(app.label)
        },
        {
            id: 3,
            title: 'bundleType is "app"',
            ok: app.bundleType === 'app',
            detail: 'bundleType=' + JSON.stringify(app.bundleType)
        },
        {
            id: 4,
            title: 'decoded API level >= 10',
            ok: apiLevel >= 10,
            detail: 'minAPIVersion=' + String(rawMinAPIVersion) + ' raw, decoded=' + String(apiLevel)
        },
        {
            id: 5,
            title: 'package <= ' + maxPackageBytes + ' bytes',
            ok: packageSize <= maxPackageBytes,
            detail: packageSize + ' bytes (' + mib(packageSize) + ')'
        },
        {
            id: 6,
            title: 'inner HAP <= ' + maxHapBytes + ' bytes',
            ok: hapSize <= maxHapBytes,
            detail: '"' + hapEntry.name + '" ' + hapSize + ' bytes (' + mib(hapSize) + ')'
        }
    ];

    return {
        ok: checks.every((check) => check.ok),
        checks,
        facts: {
            packagePath,
            packageSize,
            hapEntryName: hapEntry.name,
            hapSize,
            hapSha256: sha256(hapBytes),
            rawMinAPIVersion,
            apiLevel,
            specTsEntries: hapEntries.filter((entry) => /\.spec\.ts$/i.test(entry.name)).length
        }
    };
}

/**
 * The command: print the six verdicts, the facts, and return the exit code.
 *
 * `log` and `warn` are injected the way `build-app.mjs` injects them, and the code is returned rather
 * than passed to `process.exit`, so the last line is never lost and a failing run is a value a caller
 * can hold.
 */
export function main({ argv = [], log = console.log, warn = console.error } = {}) {
    const packagePath = argv[0];
    if (packagePath === undefined || packagePath === '') {
        warn('inspect-package: name the package to judge: node compatibility/build/inspect-package.mjs '
            + 'build\\outputs\\default\\<name>.app');
        return 1;
    }

    let judged;
    try {
        judged = judgePackage(packagePath);
    } catch (error) {
        // A package this file cannot open is one sentence about the package. The reader has a path or
        // a build to fix, not a bug in here to report.
        warn('inspect-package: ' + (error?.message ?? String(error)));
        return 1;
    }

    log('inspect-package: ' + packagePath);
    for (const check of judged.checks) {
        log('inspect-package: ' + check.id + '/6 ' + check.title + ': '
            + (check.ok ? 'PASS' : 'FAIL') + ' (' + check.detail + ')');
    }
    log('inspect-package: fact: *.spec.ts entries in the packed tree: ' + judged.facts.specTsEntries);
    log('inspect-package: fact: inner HAP "' + judged.facts.hapEntryName + '" sha256 ' + judged.facts.hapSha256);

    const failed = judged.checks.filter((check) => !check.ok).map((check) => check.id);
    if (failed.length > 0) {
        log('inspect-package: FAILED - check ' + failed.join(', ') + ' of 6 does not pass');
        return 1;
    }
    log('inspect-package: ok - all six checks pass');
    return 0;
}

// ---------------------------------------------------------------------------
// the archive itself
// ---------------------------------------------------------------------------

/** Where the archive's end-of-central-directory record starts, found from the end because of its comment. */
function findEndOfCentralDirectory(archive) {
    const last = Math.max(0, archive.length - END_RECORD_SIZE - MAX_COMMENT_SIZE);
    for (let at = archive.length - END_RECORD_SIZE; at >= last; at -= 1) {
        if (archive.readUInt32LE(at) === END_OF_CENTRAL_DIRECTORY) {
            return at;
        }
    }
    throw new Error('no end-of-central-directory record in the last ' + (END_RECORD_SIZE + MAX_COMMENT_SIZE)
        + ' bytes of ' + archive.length + ' - this file is not a zip archive');
}

/** One entry's bytes as stored (method 0) or inflated (method 8). */
function entryBytes(archive, entry) {
    const at = entry.localHeaderOffset;
    if (at + 30 > archive.length || archive.readUInt32LE(at) !== LOCAL_FILE_HEADER) {
        throw new Error('entry "' + entry.name + '" does not start with a local file header');
    }
    const start = at + 30 + archive.readUInt16LE(at + 26) + archive.readUInt16LE(at + 28);
    const raw = archive.subarray(start, start + entry.compressedSize);
    if (entry.method === 0) {
        return raw;
    }
    if (entry.method === 8) {
        return inflateRawSync(raw);
    }
    throw new Error('entry "' + entry.name + '" uses compression method ' + entry.method
        + '; this reader knows stored (0) and deflate (8)');
}

function sha256(bytes) {
    return createHash('sha256').update(bytes).digest('hex');
}

function mib(bytes) {
    return (bytes / 1024 / 1024).toFixed(1) + ' MiB';
}

// ---------------------------------------------------------------------------
// command line
// ---------------------------------------------------------------------------

const isEntryPoint = process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isEntryPoint) {
    process.exitCode = main({ argv: process.argv.slice(2) });
}
