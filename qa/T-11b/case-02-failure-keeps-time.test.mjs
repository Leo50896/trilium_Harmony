// QA case T-11b-02 (M3 round, independent of the engineer's `qa/T-11/sync-status.test.mjs`).
// Traceability: **T-11 DoD item 1** — the two halves of a `sync-failed` mapping: the failure keeps the
//   **last success time**, and it **invents no cause**. (DoD 2's "不把 `lastSyncError` 当主数据源" is the
//   neighbouring half; case-03 tests that one.)
//
// What this proves, in one line: after a success at T, a failure does not erase T and does not produce a
// reason out of thin air — the banner says "sync failed" and, when it has nothing to say, says that it
// has nothing to say — and only a retry's own answer may put words about a cause on screen.
//
// Why "keeps" and "invents nothing" are the same defect seen twice: the state has two fields that a
// failure is tempted to touch. Erasing `lastSuccessAt` tells a user whose database synced a minute ago
// that it has never synced; filling `reason` from a field the event does not carry turns "the network
// dropped" into whatever was in memory from an earlier run, which is how a stale error ends up as the
// explanation for a different failure. Both are silent: the phase is right, the words are wrong.
//
// T-51 (2026-11-19) deleted the page copy of this mapping (`70-sync-status.js`) with the sync status UI,
// so `COPIES` below is the ArkTS module alone; the two assertions themselves are unchanged.
import { test } from 'node:test';
import assert from 'node:assert/strict';

import * as core from '../../entry/src/main/ets/core/sync-status.ts';

const COPIES = [
    { name: 'core/sync-status.ts', module: core }
];

/** Two instants far enough apart that a mix-up is visible in the number itself. */
const T_OK = 1_760_000_000_000;
const T_FAIL = T_OK + 90_000;

for (const copy of COPIES) {
    test('T-11 DoD 1: ' + copy.name + ' — a failure keeps the last success time', () => {
        const mod = copy.module;
        const ok = mod.applySyncMessage(mod.initialSyncStatus(), { type: 'sync-finished' }, T_OK);
        assert.equal(ok.lastSuccessAt, T_OK);

        const failed = mod.applySyncMessage(ok, { type: 'sync-failed' }, T_FAIL);
        assert.equal(failed.phase, 'failed');
        assert.equal(failed.lastSuccessAt, T_OK,
            'the last success is a fact about the past; erasing it because the *next* run failed tells ' +
            'the user "never synced" about a database that synced 90 seconds ago');
        assert.notEqual(failed.lastSuccessAt, T_FAIL,
            'and it may not be replaced with the failure instant either — that would be a success the ' +
            'user never had');
    });

    test('T-11 DoD 1: ' + copy.name + ' — a failure with nothing to say invents no reason', () => {
        const mod = copy.module;
        const ok = mod.applySyncMessage(mod.initialSyncStatus(), { type: 'sync-finished' }, T_OK);
        const failed = mod.applySyncMessage(ok, { type: 'sync-failed' }, T_FAIL);

        assert.equal(failed.reason, null,
            'the event carries only the push counter; a reason here came from somewhere the failure ' +
            'does not know about: ' + JSON.stringify(failed.reason));

        const view = mod.describeSyncStatus(failed, 'en');
        assert.equal(view.tone, 'error', 'and the banner still says this is a failure');
        assert.ok(view.detail.length > 0,
            'a failed phase with an empty detail would leave the user with a red strip and no words at all');
        assert.equal(view.retry, true, 'a failure is the one phase that offers the retry');
        // The words must be the module's own "no reason" sentence, not a cause: nothing in this run ever
        // named one. Asserted by shape, so the case does not depend on the language file's exact text.
        assert.equal(/^E_[A-Z_]+:/.test(view.detail), false,
            'the detail looks like a host error code, which this failure never carried: ' + view.detail);
    });

    test('T-11 DoD 1: ' + copy.name + ' — the reaons comes from the retry, and only from the retry', () => {
        const mod = copy.module;
        const failed = mod.applySyncMessage(mod.initialSyncStatus(), { type: 'sync-failed' }, T_FAIL);
        const answered = mod.finishRetry(failed, { success: false, message: 'Cannot reach notes.example.test' }, T_FAIL);
        assert.equal(answered.phase, 'failed');
        assert.equal(answered.reason, 'Cannot reach notes.example.test',
            'the retry posts /api/sync/now, whose answer is the only place a cause can come from');

        // A later background failure keeps the words the user has just read, instead of erasing them.
        const again = mod.applySyncMessage(answered, { type: 'sync-failed' }, T_FAIL + 20_000);
        assert.equal(again.reason, 'Cannot reach notes.example.test',
            'the timer\'s next failure used to wipe the answer 20 s after the user had read it');
        assert.equal(again.lastSuccessAt, null, 'and it still does not invent a success time');

        // A new attempt is what clears it.
        const retrying = mod.startRetry(again);
        assert.equal(retrying.reason, null, 'a new attempt starts with nothing claimed');
        const pulling = mod.applySyncMessage(retrying, { type: 'sync-pull-in-progress' }, T_FAIL + 30_000);
        assert.equal(pulling.reason, null, 'and so does a new pull');
    });

    test('T-11 DoD 1: ' + copy.name + ' — a successful retry records a new success time', () => {
        const mod = copy.module;
        const before = mod.applySyncMessage(mod.initialSyncStatus(), { type: 'sync-finished' }, T_OK);
        const failed = mod.applySyncMessage(before, { type: 'sync-failed' }, T_FAIL);
        const retried = mod.finishRetry(mod.startRetry(failed), { success: true }, T_FAIL + 5_000);
        assert.equal(retried.phase, 'ok');
        assert.equal(retried.lastSuccessAt, T_FAIL + 5_000, 'the success the user asked for is a success');
        assert.equal(retried.reason, null, 'and it clears the failure it replaced');
    });

    test('T-11 DoD 1: ' + copy.name + ' — an answer with no message is no reason, and no crash', () => {
        const mod = copy.module;
        for (const result of [null, undefined, {}, { success: false }, { success: false, message: '   ' }]) {
            const state = mod.finishRetry(mod.startRetry(mod.initialSyncStatus()), result, T_FAIL);
            assert.equal(state.phase, 'failed', 'result ' + JSON.stringify(result) + ' is a failure');
            assert.equal(state.reason, null,
                'a failure that named nothing gets no reason: ' + JSON.stringify(state.reason));
        }
    });

    test('T-11 DoD 1: ' + copy.name + ' — a long reason is cut, not dropped', () => {
        const mod = copy.module;
        const long = 'x'.repeat(mod.MAX_REASON_CHARS + 50);
        const state = mod.finishRetry(mod.startRetry(mod.initialSyncStatus()), { success: false, message: long }, T_FAIL);
        assert.equal(state.reason.startsWith('x'.repeat(20)), true, 'the beginning of the message is kept');
        assert.ok(state.reason.length <= mod.MAX_REASON_CHARS + 8,
            'the banner sits over a note; the limit is what keeps it a strip: ' + state.reason.length);
    });
}
