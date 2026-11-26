// T-26 case 5 — the run after the download handler existed: the file, and the restore.
//
// Case 3 records what the same button did before the fix: the interface said "The download has
// completed", the browser cancelled the download (`download_handler_for_browser_context not set`)
// and no file existed. This case records what it does now, and both records stay — the PM asked for
// them side by side, and a fixed bug whose failing run was deleted is one nobody can learn from.
//
// What is asserted, and where each number comes from:
//   - `fixtures/backup-fixed-run.json` holds the run verbatim: the log lines, the path, the sizes,
//     the container's digest, and the restore's own two facts;
//   - the container arithmetic is checkable offline: 40-byte header + payload + 40-byte trailer must
//     equal the file's size, and the trailer's recorded plaintext length must equal the payload's;
//   - the restore's outcome is the note list, compared with `note-list.mjs` over the two fixtures
//     captured on the device either side of it;
//   - the evidence file keeps both halves of the story, so neither can be read as the whole of it.
//
// Re-checking the file itself needs the device: `node qa/T-26/verify-backup.mjs <path>` reads it
// through `container.mjs` and refuses it field by field if anything is off.
//
// Red first: when this file was written `fixtures/backup-fixed-run.json` did not exist.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { tmpdir } from 'node:os';

import { compareNoteLists, formatComparison } from './note-list.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, '..', '..');
const fixedPath = join(here, 'fixtures', 'backup-fixed-run.json');

function run() {
    assert.ok(existsSync(fixedPath), 'the fixed run record is missing: ' + fixedPath);
    return JSON.parse(readFileSync(fixedPath, 'utf8'));
}

function fixture(name) {
    const path = join(here, 'fixtures', name);
    assert.ok(existsSync(path), 'the fixture is missing: ' + path);
    return JSON.parse(readFileSync(path, 'utf8'));
}

/** The job's `docs/evidence/M4`, found the way `qa/T-19/case-06-…` finds its own. */
function locateEvidenceDir() {
    const tried = [];
    const candidates = [];
    const home = process.env.QA_DOCS_HOME;
    if (home) {
        candidates.push(join(home, 'docs', 'evidence', 'M4'));
        candidates.push(join(home, 'evidence', 'M4'));
    }
    candidates.push(join(repoRoot, 'docs', 'evidence', 'M4'));
    const repoKey = repoRoot
        .replace(/[\\/]+$/, '')
        .replace(/:/g, '')
        .replace(/^[\\/]+/, '')
        .replace(/[\\/]+/g, '-');
    const jobsRoot = join(tmpdir(), 'dsh-crew', repoKey);
    if (existsSync(jobsRoot)) {
        for (const job of readdirSync(jobsRoot)) {
            candidates.push(join(jobsRoot, job, 'docs', 'evidence', 'M4'));
        }
    }
    for (const dir of candidates) {
        tried.push(dir);
        if (existsSync(dir)) {
            return { dir, tried };
        }
    }
    return { dir: '', tried };
}

// ---------------------------------------------------------------------------
// DoD 1: a file exists, and it is a container the reader accepts
// ---------------------------------------------------------------------------

test('DoD 1: the download handler wrote one file, and named it from the response', () => {
    const record = run();

    assert.equal(record.file.found, true);
    assert.match(record.file.nameFromContentDisposition, /\.tnbackup$/,
        'the name is the one the response asked for, extension included');
    assert.match(record.file.devicePath, /\/files\/backup\//, 'the directory is filesDir/backup');
    assert.ok(record.file.fileBytes > 0, 'a backup of nothing is not a backup');
});

test('DoD 1: the 11337808 bytes on the device are the container this task measured', () => {
    const record = run();
    const file = record.file;

    assert.equal(file.fileBytes, 11337808);
    assert.equal(file.headerBytes, 40);
    assert.equal(file.payloadBytes, 11337728);
    assert.equal(file.trailerBytes, 40);
    assert.equal(file.headerBytes + file.payloadBytes + file.trailerBytes, file.fileBytes,
        'header + payload + trailer is the whole file, exactly — the reader refuses anything else');
    assert.equal(file.magic, 'Trilium Notes Backup');
    assert.equal(file.version, 1);
    assert.equal(file.encrypted, false);
    assert.match(file.digestSha256, /^[0-9a-f]{64}$/, 'the trailer records a SHA-256 over the payload');
    assert.equal(file.sqliteHeader, true, 'the payload is a SQLite database');
});

test('DoD 1: the file came off the device through hdc, in the form the sandbox allows', () => {
    const record = run();

    assert.match(record.file.retrievedWith, /hdc .*file recv -b com\.leo50896\.triliumnotes/,
        'the -b form is the documented way into a debug app directory');
    assert.match(record.file.plainRecvRefused, /0700|permission/i,
        'the plain form was refused, and the record says why — a silent fallback would hide it');
    assert.match(record.file.verifiedWith, /verify-backup\.mjs/);
});

test('DoD 1: the log names the outcome once, and the platform now has the handler it lacked', () => {
    const record = run();
    const lines = record.logLines.join('\n');

    assert.match(lines, /\[DOWNLOAD\] delegate attached dir=.*\/files\/backup/);
    assert.match(lines, /\[DOWNLOAD\] done path=.*bytes=11337808/);
    assert.match(lines, /set global download_handler/,
        'the engine reports the handler it says it never had before');
    assert.doesNotMatch(lines, /download_handler_for_browser_context not set/,
        'the pre-fix cause is gone from the fixed run');
});

test('DoD 1: the page was told, and the record admits nothing consumes it yet', () => {
    const record = run();
    const lines = record.logLines.join('\n');

    assert.match(lines, /\[DOWNLOAD\] delivered id=download-[\w-]+ status=done/);
    assert.match(lines, /HOSTDELIVER\] unknown id download-/,
        'the delivery lands as an unclaimed id: no page-side listener exists yet');
    assert.match(record.stillMissing, /no listener|no page-side listener/,
        'the gap this leaves is written down, not implied');
});

// ---------------------------------------------------------------------------
// DoD 2: the restore, and the note list either side of it
// ---------------------------------------------------------------------------

test('DoD 2: the restored database is the one the app now opens', () => {
    const restore = run().restore;

    assert.equal(restore.result, 'restored');
    assert.equal(restore.databaseNameBefore, '/trilium.db');
    assert.equal(restore.databaseNameAfter, '/trilium.alt.db');
    assert.match(restore.databaseNameEvidence, /trilium\.db.*trilium\.alt\.db/s,
        'the two lines that show the swap, in order');
    assert.equal(restore.passphrase, null, 'the backup carried no passphrase, so the restore asked for none');
});

test('DoD 2: the notes before and after the restore are the same notes', () => {
    const before = fixture('notes-before.json');
    const after = fixture('notes-after.json');

    const result = compareNoteLists(before, after);

    assert.equal(result.equal, true, formatComparison(result));
    assert.equal(result.countBefore, 8);
    assert.equal(result.countAfter, 8);
    assert.equal(result.declaredMismatch, false, 'both dumps were complete screens, not scrolled ones');
});

test('DoD 2: the restore really replaced a database — an unchanged note list alone would not prove it', () => {
    const restore = run().restore;

    // The backup was a copy of the same notes, so the list must come back equal; what proves the
    // restore ran is that the instance is now reading the database the restore wrote.
    assert.notEqual(restore.databaseNameBefore, restore.databaseNameAfter,
        'a restore that left the app on the old database would report success and change nothing');
});

// ---------------------------------------------------------------------------
// Both halves stay in the record
// ---------------------------------------------------------------------------

test('DoD 1: the failing run and the working run are both kept', () => {
    const before = fixture('backup-run.json');
    const after = run();

    assert.equal(before.verdict, 'no-file', 'the run before the fix still says what it found');
    assert.equal(before.file.found, false);
    assert.equal(before.restore, 'not run — there is no backup file to restore from');
    assert.equal(after.file.found, true);
    assert.equal(after.restore.result, 'restored');
});

test('DoD 1/2: the evidence file carries both runs, and the one command that re-checks a file', () => {
    const { dir, tried } = locateEvidenceDir();
    assert.ok(dir !== '', 'no evidence directory found; tried:\n  ' + tried.join('\n  '));

    const evidence = readFileSync(join(dir, 'T-26-backup.md'), 'utf8');

    // The pre-fix half.
    assert.ok(evidence.includes('download_handler_for_browser_context not set'));
    assert.ok(evidence.includes('find download_handler_per_context failed, cancel download.'));
    // The fixed half.
    assert.ok(evidence.includes('[DOWNLOAD] done path='), 'the evidence must carry the working line');
    assert.ok(evidence.includes('11337808'), 'the evidence must carry the byte count that was retrieved');
    assert.ok(evidence.includes('trilium.alt.db'), 'the evidence must carry the restored database name');
    assert.ok(evidence.includes('file recv -b com.leo50896.triliumnotes'),
        'the evidence must carry the command that takes the file off the device');
});
