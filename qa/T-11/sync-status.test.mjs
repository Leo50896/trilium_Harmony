// Unit case T-11 - "the sync state can be seen on the phone".
//
// The phone's sync status used to live in two places; one of them no longer exists (T-51,
// 2026-11-19 - the user asked for the status UI to be removed, so `70-sync-status.js` and
// `71-sync-status.css` were deleted). What this file still covers, and what it no longer can:
//
//  - `entry/src/main/ets/core/sync-status.ts` - the pure mapping from one WebSocket message to
//    what the status would say. It is imported directly here, which is how `qa/run-all.ps1` can
//    run it on Node (no `@ohos.*` in a core file, see docs/tasks/tasks.md, rule 6). Still here.
//  - `compatibility/overlay/standalone/70-sync-status.js` - the page glue that listened to the
//    standalone worker's `trilium:ws-message` events, mounted the banner and posted the retry.
//    Deleted by T-51; the cases that exercised it went with the code they measured.
//
// Why the mapping is asserted one criterion at a time: every wrong choice here is silent on the
// device. A banner that says "synced" after a failed sync, or that never leaves "unknown", looks
// exactly like a banner that works - there is no error, no log line and no visual defect. The
// criteria below are therefore written down as the task's DoD asks, event by event.
//
// Two things this file deliberately does NOT do:
//
//  - It never reads `lastSyncError` from `GET /api/sync/stats`. On an initialized instance that
//    field is not even in the response (`packages/trilium-core/src/routes/api/sync.ts`: it is only
//    spread in while the database is still initializing), so a banner built on it would show
//    nothing at all on the one device this task is for. The state comes from live WebSocket
//    events; the *words* of a failure come from the retry's own answer. DoD 2 is asserted below.
//  - It never drives a browser. The DOM side is exercised through `install(deps)` with a small
//    fake document/window, the same shape `60-defaults.js` and `qa/T-07` already use.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
    initialSyncStatus,
    applySyncMessage,
    describeSyncStatus,
    finishRetry,
    startRetry,
    startTesting
} from '../../entry/src/main/ets/core/sync-status.ts';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, '..', '..');

/** Two fixed instants, so "the last success time" is a value and not "whatever the clock said". */
const T0 = 1_700_000_000_000;
const T1 = T0 + 65_000;

test('mapping 1 (unknown): before any sync event the status is unknown - no time, no reason, no progress', () => {
    const state = initialSyncStatus();

    assert.equal(state.phase, 'unknown');
    assert.equal(state.lastSuccessAt, null, 'nothing has succeeded yet, so there is no time to show');
    assert.equal(state.reason, null);
    assert.equal(state.progress, null);
    assert.equal(state.litBy, 'none', 'no event has lit the banner yet');
});

test('mapping 2 (sync-pull-in-progress): the pull event alone turns the status to syncing, with a percentage', () => {
    const state = applySyncMessage(
        initialSyncStatus(),
        { type: 'sync-pull-in-progress', lastSyncedPush: 7, progress: { pulled: 3, total: 10 } },
        T0);

    assert.equal(state.phase, 'syncing', 'the worker reports a pull in progress; the banner must say so');
    assert.deepEqual(state.progress, { pulled: 3, total: 10, percent: 30 });
    assert.equal(state.litBy, 'sync-pull-in-progress');
    assert.equal(state.lastSuccessAt, null, 'being in the middle of a sync is not a success');

    // A pull that carries no usable total must not become NaN% - upstream sends `progress` only
    // when it knows the total, and a total of 0 would divide by zero.
    const noTotal = applySyncMessage(
        initialSyncStatus(),
        { type: 'sync-pull-in-progress', lastSyncedPush: 7, progress: { pulled: 0, total: 0 } },
        T0);
    assert.equal(noTotal.phase, 'syncing');
    assert.equal(noTotal.progress, null, 'a total of 0 has no percentage to show');
});

test('mapping 3 (sync-push-in-progress): a push turns the status to syncing and drops the pull progress', () => {
    const pulling = applySyncMessage(
        initialSyncStatus(),
        { type: 'sync-pull-in-progress', lastSyncedPush: 7, progress: { pulled: 1, total: 4 } },
        T0);
    const pushing = applySyncMessage(pulling, { type: 'sync-push-in-progress', lastSyncedPush: 7 }, T0 + 100);

    assert.equal(pushing.phase, 'syncing');
    assert.equal(pushing.progress, null, 'the pull bar must not keep ticking while a push runs');
    assert.equal(pushing.litBy, 'sync-push-in-progress');
});

test('mapping 4 (sync-finished): the finish event is what records the last success time', () => {
    const done = applySyncMessage(initialSyncStatus(), { type: 'sync-finished', lastSyncedPush: 7 }, T1);

    assert.equal(done.phase, 'ok');
    assert.equal(done.lastSuccessAt, T1, 'the moment the event arrived is the moment the sync succeeded');
    assert.equal(done.reason, null);
    assert.equal(done.progress, null);
    assert.equal(done.litBy, 'sync-finished');
});

test('mapping 5 (sync-failed): a failure keeps the last success time and invents no cause', () => {
    const done = applySyncMessage(initialSyncStatus(), { type: 'sync-finished', lastSyncedPush: 7 }, T1);
    const failed = applySyncMessage(done, { type: 'sync-failed', lastSyncedPush: 7 }, T1 + 60_000);

    assert.equal(failed.phase, 'failed', 'the worker says the run stopped; the banner must not keep saying "synced"');
    assert.equal(failed.lastSuccessAt, T1, 'a failure does not erase the last time a sync DID succeed');
    assert.equal(failed.reason, null, 'the event names no cause, so none is invented');
    assert.equal(failed.progress, null);
    assert.equal(failed.litBy, 'sync-failed');
});

test('mapping 5b: a repeated failure keeps the cause the last retry named, and a new attempt clears it', () => {
    // Found on the device: offline, the retry answered with the cause, and 20 s later the 60 s timer
    // failed again - the banner replaced the cause with "this failure carried no reason", throwing
    // away the only sentence the user could act on. The event names nothing, so it must not erase
    // what something else already named; only a *new* attempt makes the old cause stale.
    const caused = finishRetry(
        startRetry(initialSyncStatus()),
        { success: false, message: 'E_NETWORK: Failed to resolve the host name (code 2300006)' },
        T1);

    const repeated = applySyncMessage(caused, { type: 'sync-failed', lastSyncedPush: 7 }, T1 + 20_000);
    assert.equal(repeated.phase, 'failed');
    assert.equal(repeated.reason, 'E_NETWORK: Failed to resolve the host name (code 2300006)',
        'a second failure with no words of its own must not erase the cause we were told');

    const nextAttempt = applySyncMessage(repeated, { type: 'sync-pull-in-progress', lastSyncedPush: 7 }, T1 + 61_000);
    assert.equal(nextAttempt.phase, 'syncing');
    assert.equal(nextAttempt.reason, null, 'a new attempt starts with no known cause');
});

test('mapping 6 (pending): the push counter is not turned into a "changes waiting" claim', () => {
    // `lastSyncedPush` only advances for rows this instance pushed, while a change pulled from the
    // server keeps a higher id - so the two differ after a clean sync. The device proved it: one
    // second after a clean `sync-finished` the strip said "local changes not pushed yet"
    // (docs/evidence/M3/T-11-sync-status.md §2). The banner therefore makes no such claim, and a
    // `sync-finished` state carries nothing but the phase and the time.
    const done = applySyncMessage(initialSyncStatus(), { type: 'sync-finished', lastSyncedPush: 4 }, T1);

    assert.deepEqual(Object.keys(done).sort(), ['lastSuccessAt', 'litBy', 'phase', 'progress', 'reason'].sort(),
        'the state holds no field the engine cannot be sure of');
    assert.equal(describeSyncStatus(done, 'cn', () => '11:52').detail, '',
        'a clean sync states its time and nothing else');
});

test('mapping 7 (other messages): pings, entity updates and toasts leave the phase alone', () => {
    const done = applySyncMessage(initialSyncStatus(), { type: 'sync-finished', lastSyncedPush: 7 }, T1);

    for (const type of ['ping', 'frontend-update', 'toast', 'reload-froca']) {
        const after = applySyncMessage(done, { type }, T1 + 1000);
        assert.equal(after.phase, done.phase, type + ' must not change the phase');
        assert.equal(after.lastSuccessAt, done.lastSuccessAt, type + ' must not move the success time');
        assert.equal(after.litBy, done.litBy, type + ' must not claim to have lit the banner');
    }
});

test('DoD 2: a recorded failure never outlives a live success - the events decide, not a stored error', () => {
    const done = applySyncMessage(initialSyncStatus(), { type: 'sync-finished', lastSyncedPush: 7 }, T1);
    const failed = { ...done, phase: 'failed', reason: 'E_NETWORK: Failed to resolve the host name (code 2300006)' };

    // The page still holds that error text; a different, live success arrives.
    const recovered = applySyncMessage(failed, { type: 'sync-finished', lastSyncedPush: 7 }, T1 + 60_000);

    assert.equal(recovered.phase, 'ok');
    assert.equal(recovered.lastSuccessAt, T1 + 60_000, 'the live event is what moved the time');
    assert.equal(recovered.reason, null, 'the stored error must not survive a success');
});

test('retry 1: a retry shows "syncing" at once, before any event has arrived', () => {
    const failed = applySyncMessage(initialSyncStatus(), { type: 'sync-failed', lastSyncedPush: 7 }, T1);
    const retrying = startRetry(failed);

    assert.equal(retrying.phase, 'syncing', 'the tap must be answered without waiting for the worker');
    assert.equal(retrying.progress, null);
    assert.equal(retrying.litBy, 'retry');
    assert.equal(retrying.lastSuccessAt, null, 'a retry is not a success yet');
});

test('retry 2: the retry answer is where the words of a failure come from', () => {
    const retrying = startRetry(initialSyncStatus());

    const success = finishRetry(retrying, { success: true }, T1);
    assert.equal(success.phase, 'ok');
    assert.equal(success.lastSuccessAt, T1);
    assert.equal(success.reason, null);

    const failure = finishRetry(retrying, { success: false, message: 'E_NETWORK: Failed to resolve the host name (code 2300006)' }, T1 + 1000);
    assert.equal(failure.phase, 'failed');
    assert.equal(failure.reason, 'E_NETWORK: Failed to resolve the host name (code 2300006)');
    assert.equal(failure.litBy, 'retry',
        'the retry answer is what named the cause, and the banner must be able to say so');

    // A long answer is cut the way upstream cuts it in its own toast (200 chars), so the banner
    // cannot grow a wall of text over the note.
    const long = finishRetry(retrying, { success: false, message: 'x'.repeat(500) }, T1);
    assert.equal(long.reason.length, 201, 'over-long reasons are cut to 200 chars plus an ellipsis');
    assert.ok(long.reason.endsWith('…'));
});

test('test-button: "Test now" on the settings page is answered at once, which is the 20 s silence T-10 saw', () => {
    const done = applySyncMessage(initialSyncStatus(), { type: 'sync-finished', lastSyncedPush: 7 }, T1);
    const testing = startTesting(done);

    assert.equal(testing.phase, 'testing', 'tapping "Test now" must show something before the 20 s handshake');
    assert.equal(testing.litBy, 'test-button');
    assert.equal(testing.lastSuccessAt, T1, 'testing a connection says nothing about the last success');
});

test('describe: every phase has its words, its tone and its retry button - in the page\'s own language', () => {
    const time = () => '11:24';

    const unknown = describeSyncStatus(initialSyncStatus(), 'zh', time);
    assert.equal(unknown.label, '同步状态未知');
    assert.equal(unknown.tone, 'neutral');
    assert.equal(unknown.retry, false);

    const syncing = describeSyncStatus(
        applySyncMessage(initialSyncStatus(), { type: 'sync-pull-in-progress', lastSyncedPush: 7, progress: { pulled: 3, total: 10 } }, T0),
        'zh', time);
    assert.equal(syncing.label, '同步中…');
    assert.equal(syncing.detail, '3/10', 'the pull count is the progress the user can see');
    assert.equal(syncing.tone, 'busy');

    const done = applySyncMessage(initialSyncStatus(), { type: 'sync-finished', lastSyncedPush: 7 }, T1);
    const ok = describeSyncStatus(done, 'zh', time);
    assert.equal(ok.label, '已同步 11:24', 'the last success time is part of the banner, not a tooltip');
    assert.equal(ok.tone, 'ok');
    assert.equal(ok.detail, '');
    assert.equal(ok.retry, false);

    const failed = describeSyncStatus({ ...done, phase: 'failed', reason: 'E_NETWORK: no route' }, 'zh', time);
    assert.equal(failed.label, '同步失败');
    assert.equal(failed.detail, 'E_NETWORK: no route', 'the failure reason is on the banner');
    assert.equal(failed.tone, 'error');
    assert.equal(failed.retry, true, 'a failure offers the way out');

    const noReason = describeSyncStatus({ ...done, phase: 'failed', reason: null }, 'zh', time);
    assert.equal(noReason.label, '同步失败');
    assert.ok(noReason.detail.length > 0, 'a failure that named no cause still says something readable');

    // The same state in English, for a page whose `lang` is not Chinese.
    assert.equal(describeSyncStatus(initialSyncStatus(), 'en', time).label, 'Sync status unknown');
    assert.equal(describeSyncStatus(done, 'en', time).label, 'Synced 11:24');

    // `document.body.lang` is Trilium's own locale id, and its Chinese entries are `cn` and `tw`
    // (`packages/commons/src/lib/i18n.ts`) - not a `zh` tag. The device run showed an English strip
    // on a Chinese page until this was fixed, so both ids are asserted here.
    assert.equal(describeSyncStatus(done, 'cn', time).label, '已同步 11:24');
    assert.equal(describeSyncStatus(done, 'tw', time).label, '已同步 11:24');
    assert.equal(describeSyncStatus(done, 'zh-CN', time).label, '已同步 11:24');
});

test('DoD 2 (second half): an ok phase never shows a failure detail, whatever the state carries', () => {
    const done = applySyncMessage(initialSyncStatus(), { type: 'sync-finished', lastSyncedPush: 7 }, T1);
    const view = describeSyncStatus({ ...done, reason: 'E_NETWORK: stale text from an older run' }, 'zh', () => '11:24');

    assert.equal(view.tone, 'ok');
    assert.equal(view.detail, '', 'a stale reason must not be pasted under a "synced" banner');
});
// ---------------------------------------------------------------------------------------------------
// T-51 (2026-11-19) deleted the page half this file used to cover: 70-sync-status.js and
// 71-sync-status.css are gone (the status button, the two status rows and the panel - the user
// asked for them removed), and the one non-UI half of that file lives on as
// 72-sync-destination.js. What remains below is the ArkTS specification, core/sync-status.ts,
// asserted event by event. The page-side cases (install() and the banner, the retry transport,
// the 71-sync-status.css rules, and the core-vs-page parity table) were removed with the
// surfaces they measured; nothing that is still here was relaxed.
// ---------------------------------------------------------------------------------------------------
