// QA case T-11b-03 (M3 round, independent of the engineer's `qa/T-11/sync-status.test.mjs`).
// Traceability: **T-11 DoD item 2** — "**不把 `lastSyncError` 当主数据源**", with the reason written into the
//   task row and into `core/sync-status.ts`: `GET /api/sync/stats` carries that field only while the
//   database is still initializing (`packages/trilium-core/src/routes/api/sync.ts`, the conditional
//   spread in `getStats`), i.e. never on the device this task exists for.
//
// What this proves, in one line: the mapping that survives (`core/sync-status.ts`) never reads
// `lastSyncError` in its code, and a message that carries one — in any shape — cannot put it on screen.
//
// T-51 (2026-11-19) changed one thing about this case: the page copy it used to check beside the ArkTS
// module (`70-sync-status.js`) was deleted with the sync status UI, so the two tests below now read the
// one file that still implements the mapping. Nothing was removed for a file that still exists.
//
// Why the code half is asserted as well as the behaviour: this is the one rule in the task that a future
// reader is most likely to "improve" back in. `lastSyncError` is right there in the stats response, it
// has a useful name, and wiring it up looks like a two-line win. The comment above each use explains why
// it is not one; a comment is not a check, so the check is here. The behaviour half then proves the same
// thing from outside, so a read added behind a `typeof` guard still goes red.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import * as core from '../../entry/src/main/ets/core/sync-status.ts';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, '..', '..');
const FILES = [join(repoRoot, 'entry', 'src', 'main', 'ets', 'core', 'sync-status.ts')];

/** The same text with its comments blanked out, line structure kept so a failure can name a line. */
function codeOnly(text) {
    return text
        .replace(/\/\*[\s\S]*?\*\//g, (comment) => comment.replace(/[^\n]/g, ' '))
        .split(/\r?\n/)
        .map((line) => {
            const at = line.indexOf('//');
            return at < 0 ? line : line.slice(0, at);
        })
        .join('\n');
}

test('T-11 DoD 2: neither copy reads `lastSyncError` in its code', () => {
    const offenders = [];
    for (const path of FILES) {
        assert.ok(existsSync(path), 'the file is missing: ' + path);
        codeOnly(readFileSync(path, 'utf8')).split(/\r?\n/).forEach((line, index) => {
            if (line.includes('lastSyncError')) {
                offenders.push(path.replace(repoRoot, '') + ':' + (index + 1) + ' ' + line.trim());
            }
        });
    }
    assert.deepEqual(offenders, [],
        'on an initialized database `GET /api/sync/stats` does not contain this field at all, so a banner ' +
        'built on it is permanently empty — a silent failure of exactly the kind this task removes: ' +
        offenders.join(' | '));
});

test('T-11 DoD 2: the comment explaining why is still there, so the check above is not vacuous', () => {
    // If the explanation disappears, the next reader adds the read back for good reasons. It also proves
    // the comment-skipping above is doing real work: both files do contain the word today.
    for (const path of FILES) {
        const raw = readFileSync(path, 'utf8');
        assert.equal(raw.includes('lastSyncError'), true,
            'the file no longer mentions `lastSyncError` at all — either the explanation was deleted, or ' +
            'the field was renamed and this case must be re-read: ' + path.replace(repoRoot, ''));
    }
});

const COPIES = [
    { name: 'core/sync-status.ts', module: core }
];

for (const copy of COPIES) {
    test('T-11 DoD 2: ' + copy.name + ' — a stats-like message cannot set the reason', () => {
        const mod = copy.module;
        let state = mod.initialSyncStatus();
        // The shape a reader would reach for: the stats response handed in as if it were an event.
        state = mod.applySyncMessage(state, { type: 'sync-stats', lastSyncError: 'E_NETWORK: down' }, 1);
        assert.equal(state.reason, null, 'a message that is not a sync event may not set the reason');
        assert.equal(state.phase, 'unknown', 'nor claim a phase');

        // And the same field smuggled into a real event.
        state = mod.applySyncMessage(state, { type: 'sync-failed', lastSyncError: 'E_NETWORK: down' }, 2);
        assert.equal(state.reason, null,
            'the failed event carries the push counter, not a cause; taking one from the payload is how ' +
            'a stale error becomes the explanation for a different failure: ' + JSON.stringify(state.reason));
        assert.equal(state.phase, 'failed', 'the phase, which the event does say, is still taken');
    });

    test('T-11 DoD 2: ' + copy.name + ' — an old error does not outlive the success that followed it', () => {
        // The behavioural half of "the events are the state, not a stored error": a reason set by a
        // retry must not survive a run that worked, whatever the recorded field says.
        const mod = copy.module;
        const failed = mod.finishRetry(mod.startRetry(mod.initialSyncStatus()),
            { success: false, message: 'Cannot reach the server' }, 1);
        assert.equal(failed.reason, 'Cannot reach the server');

        const ok = mod.applySyncMessage(failed, { type: 'sync-finished' }, 2);
        assert.equal(ok.phase, 'ok');
        assert.equal(ok.reason, null,
            'the reason died with the run it described; a later success may not still be explained by it');

        const view = mod.describeSyncStatus(ok, 'en', () => 'T');
        assert.equal(view.detail.length, 0,
            'and it may not be shown beside a success: ' + JSON.stringify(view));
        assert.equal(view.tone, 'ok');
        assert.equal(view.retry, false, 'there is nothing to retry after a success');
    });
}
