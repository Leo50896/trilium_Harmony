// QA case T-11b-01 (M3 round, independent of the engineer's `qa/T-11/sync-status.test.mjs`).
// Traceability: **T-11 DoD item 1** — "映射判据逐条断言"; the criteria are the four WebSocket messages
//   `packages/trilium-core/src/services/ws.ts` builds (`sync-pull-in-progress`, `sync-push-in-progress`,
//   `sync-finished`, `sync-failed`) and the five phases the module names (`core/sync-status.ts`).
//
// What this proves, in one line: each of the four events produces exactly its own phase in the copy of
// the mapping that still exists — the ArkTS module `core/sync-status.ts` — the phase names which event
// lit it, and a message that says nothing about syncing changes nothing.
//
// What it used to prove as well, and no longer can: the same table run through the page-side copy a
// WebView had to use instead (`70-sync-status.js`), compared field by field, so the two halves could not
// drift apart. **T-51 (2026-11-19) deleted that file with the sync status UI** — the user asked for the
// button, the status rows and the panel to go — so the page half and the parity test that compared them
// were removed. Nothing that is still asserted here was relaxed; `COPIES` now names one module.
import { test } from 'node:test';
import assert from 'node:assert/strict';

import * as core from '../../entry/src/main/ets/core/sync-status.ts';

/** The copy under test, named so a failure says which one is wrong. */
const COPIES = [
    { name: 'core/sync-status.ts', module: core }
];

const NOW = 1_760_000_000_000;

for (const copy of COPIES) {
    test('T-11 DoD 1: ' + copy.name + ' maps each of the four events to its own phase', () => {
        const mod = copy.module;
        let state = mod.initialSyncStatus();
        assert.deepEqual(
            { phase: state.phase, progress: state.progress, lastSuccessAt: state.lastSuccessAt, reason: state.reason },
            { phase: 'unknown', progress: null, lastSuccessAt: null, reason: null },
            'before any event the banner may not claim anything');

        state = mod.applySyncMessage(state, { type: 'sync-pull-in-progress', progress: { pulled: 3, total: 12 } }, NOW);
        assert.equal(state.phase, 'syncing');
        assert.equal(state.litBy, 'sync-pull-in-progress');
        assert.deepEqual(state.progress, { pulled: 3, total: 12, percent: 25 });
        assert.equal(state.lastSuccessAt, null, 'a pull in progress is not a success time');

        state = mod.applySyncMessage(state, { type: 'sync-push-in-progress' }, NOW + 1);
        assert.equal(state.phase, 'syncing');
        assert.equal(state.litBy, 'sync-push-in-progress');
        assert.equal(state.progress, null, 'the pull progress belongs to the pull; a push drops it');

        state = mod.applySyncMessage(state, { type: 'sync-finished' }, NOW + 2);
        assert.equal(state.phase, 'ok');
        assert.equal(state.litBy, 'sync-finished');
        assert.equal(state.lastSuccessAt, NOW + 2, 'the finish event is where the success time is recorded');
        assert.equal(state.progress, null);

        state = mod.applySyncMessage(state, { type: 'sync-failed' }, NOW + 3);
        assert.equal(state.phase, 'failed');
        assert.equal(state.litBy, 'sync-failed');
    });

    test('T-11 DoD 1: ' + copy.name + ' leaves the phase alone for messages about something else', () => {
        const mod = copy.module;
        const settled = mod.applySyncMessage(mod.initialSyncStatus(), { type: 'sync-finished' }, NOW);
        // The same channel carries pings, entity updates, toasts and the server's own status messages.
        for (const type of ['ping', 'frontend-update', 'toast', 'sync-stats', 'sync-start', undefined, '']) {
            const after = mod.applySyncMessage(settled, { type }, NOW + 1000);
            assert.equal(after.phase, 'ok', 'type ' + JSON.stringify(type) + ' changed the phase');
            assert.equal(after.lastSuccessAt, NOW,
                'and it may not move the success time either: ' + JSON.stringify(after));
            assert.equal(after.litBy, 'sync-finished', 'nor claim to have lit anything');
        }
    });

    test('T-11 DoD 1: ' + copy.name + ' answers a retry tap and the test button at once', () => {
        const mod = copy.module;
        const failed = mod.applySyncMessage(mod.initialSyncStatus(), { type: 'sync-failed' }, NOW);

        const retrying = mod.startRetry(failed);
        assert.equal(retrying.phase, 'syncing', 'the tap is answered before the run ends, or the screen looks dead');
        assert.equal(retrying.litBy, 'retry');

        const testing = mod.startTesting(failed);
        assert.equal(testing.phase, 'testing',
            '"Test now" on the settings page is a handshake, not a sync run: claiming "syncing" would be ' +
            'a state the user never asked for');
        assert.equal(testing.litBy, 'test-button');
    });
}
