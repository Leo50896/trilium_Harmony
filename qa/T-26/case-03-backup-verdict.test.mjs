// T-26 case 3 — what the measured run actually decided: the backup produces no file.
//
// The task exists because ADR 0006 v4 retired an old conclusion ("the backup necessarily answers
// `{status:"failed"}` because only the service worker answers `/local-backup-download`") without
// ever re-measuring it. The re-measurement, on the device, went like this:
//
//   page  -> hidden iframe navigates to /local-backup-download
//   SW    -> answers with the container streamed out of the local worker      (measured: works)
//   worker-> reads the database page by page and reports "stream ended: done" (measured: works)
//   page  -> shows "The download has completed."
//   ArkWeb-> CANCELLES the download: no download handler is registered
//                cef  arkweb_download_manager_delegate_ext.cc:394  download_handler_for_browser_context not set
//                cef  arkweb_download_manager_delegate_ext.cc:454  find download_handler_per_context failed, cancel download.
//                chromium  DownloadItemImpl::Cancel … user_cancel: 0
//   device-> no `.tnbackup` anywhere on it
//
// So the old conclusion was right about the outcome and wrong about everything else: the service
// worker does answer, the stream does complete, the interface says it worked, and the file is
// thrown away by the WebView rather than by Trilium.
//
// What this case pins, and why it is a test rather than a paragraph:
//   1. the run's own record (`fixtures/backup-run.json`) says the interface reported success;
//   2. it says the browser cancelled the download, with the reason the log gives;
//   3. it says no file was found, and where the search looked;
//   4. the app's own source registers no download handler — the cause is in our tree, not in
//      the platform alone.
//
// Item 4 is deliberately a red-when-fixed assertion. The day a task adds a download delegate
// (`WebviewController.setDownloadDelegate` / `WebDownloadManager`, `@ohos.web.webview.d.ts`), the
// backup may start producing a file, this case fails, and whoever wrote it must come back here and
// replace this conclusion with the measured new one. A conclusion nobody can contradict is how the
// retired claim survived a whole milestone.
//
// Red first: when this file was written `fixtures/backup-run.json` did not exist — that is the
// first red in the report.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { tmpdir } from 'node:os';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, '..', '..');
const fixturePath = join(here, 'fixtures', 'backup-run.json');

function run() {
    assert.ok(existsSync(fixturePath), 'the run record is missing: ' + fixturePath);
    return JSON.parse(readFileSync(fixturePath, 'utf8'));
}

/** Comments may name things the code may not; every source assertion strips them first. */
function stripComments(source) {
    return source
        .replace(/\/\*[\s\S]*?\*\//g, ' ')
        .replace(/(^|[^:\\])\/\/.*$/gm, '$1');
}

/**
 * Locate the job's `docs/evidence/M4`, the same way `qa/T-19/case-06-…` does.
 *
 * The crew keeps a job's documents outside the repository, so this case cannot assume `docs/`
 * sits under the repository root. Order tried: `$QA_DOCS_HOME`, `<repo>/docs/evidence/M4`, then
 * `<tmp>/dsh-crew/<repo key>/<job>/docs/evidence/M4`. When none exists the case FAILS and prints
 * every path it tried: a skipped evidence check reports green while proving nothing.
 */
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
// 1-3: the recorded run
// ---------------------------------------------------------------------------

test('DoD 1: the interface claimed success while the browser cancelled the download', () => {
    const record = run();

    assert.equal(record.device, '8AZUT26915005580');
    assert.equal(record.route, '/local-backup-download');
    assert.match(record.uiVerdict, /download has completed/i,
        'the screen the user sees says it worked — that is the trap this case records');
    assert.equal(record.workerStreamVerdict, 'done',
        'the worker produced the whole container; the data path is not what failed');
    assert.equal(record.browser.downloadStarted, true);
    assert.equal(record.browser.cancelled, true);
});

test('DoD 1: the reason is named, and it is the missing download handler', () => {
    const record = run();

    assert.match(record.browser.reason, /download_handler_for_browser_context not set/);
    assert.equal(
        record.browser.cancelLog.some((line) => line.includes(
            'find download_handler_per_context failed, cancel download.')),
        true,
        'the line that cancels the download must be quoted in the record, not summarised');
    assert.equal(record.verdict, 'no-file',
        'the measured verdict of T-26 DoD 1: no backup file is produced');
});

test('DoD 1: no backup file was found, and the places searched are recorded', () => {
    const record = run();

    assert.equal(record.file.found, false);
    assert.ok(record.file.searched.length >= 2,
        'a "not found" with one place searched is an assumption, not a measurement');
    assert.ok(record.file.searched.includes('/data/app/el2/100/base/com.leo50896.triliumnotes'),
        'the app sandbox was searched');
    assert.ok(record.file.searched.includes('/storage/media/100/local/files'),
        'the public file area was searched');
});

test('DoD 1: the database itself is intact after the attempt — the backup did not damage it', () => {
    const record = run();

    assert.equal(record.notesAfterAttempt.declaredCount, 8);
    assert.deepEqual(record.notesAfterAttempt.titles, record.notesBeforeAttempt.titles);
});

// ---------------------------------------------------------------------------
// 4: the cause was in this repository — and the record of it stays
// ---------------------------------------------------------------------------

test('DoD 1: the failing run stays on the record after the fix — case 5 is its other half', () => {
    // This used to assert that the app registered no download handler, which was the cause. It does
    // now (case 4), so what this case guards instead is the history: the run that produced nothing,
    // kept beside the run that produced 11337808 bytes, so neither can be read as the whole story
    // and nobody can quietly delete the failure once it stopped happening.
    const record = run();

    assert.equal(record.verdict, 'no-file');
    assert.equal(record.file.found, false);
    assert.equal(record.restore, 'not run — there is no backup file to restore from',
        'the failing run could not restore anything, and says so');

    const fixedPath = join(here, 'fixtures', 'backup-fixed-run.json');
    assert.ok(existsSync(fixedPath), 'the fixed run is recorded beside it (case 5): ' + fixedPath);
    const fixed = JSON.parse(readFileSync(fixedPath, 'utf8'));
    assert.equal(fixed.file.found, true, 'and that run produced the file');
});

test('DoD 1: the record and the evidence file say the same thing', () => {
    const { dir, tried } = locateEvidenceDir();
    assert.ok(dir !== '', 'no evidence directory found; tried:\n  ' + tried.join('\n  '));

    const evidencePath = join(dir, 'T-26-backup.md');
    assert.ok(existsSync(evidencePath), 'the evidence file is missing: ' + evidencePath);

    const evidence = readFileSync(evidencePath, 'utf8');
    const record = run();

    // The two raw lines the verdict rests on, quoted in the document, and the same bytes in the
    // record: a reader can check one against the other without re-running anything.
    assert.ok(evidence.includes('download_handler_for_browser_context not set'),
        'the evidence must quote the line the verdict rests on');
    assert.ok(evidence.includes('find download_handler_per_context failed, cancel download.'),
        'the evidence must quote the cancel itself');
    assert.ok(evidence.includes('Streaming a backup download'),
        'the evidence must show the stream the service worker produced');
    assert.ok(evidence.includes(`device ${record.device}`) || evidence.includes(record.device),
        'the evidence must name the device the run was made on');
});
