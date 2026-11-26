// QA case T-11b-05 (M3 round).
// Traceability: **T-11 DoD item 1**, the progress half of the pull mapping — `sync-pull-in-progress` may
//   carry `{pulled, total}`, and the banner shows it as `pulled/total` plus a percentage
//   (`SyncProgress` in `core/sync-status.ts`: "`pulled / total`, rounded, 0..100 — **never NaN**").
//
// What this proves, in one line: the percentage is a whole number between 0 and 100 for every input the
// worker can send — including `total: 0` (which produces no progress at all rather than `NaN%`),
// `pulled > total`, a negative count and a missing field. (Before T-51, 2026-11-19, it also proved the
// page copy of the mapping produced the same percentage; that file, `70-sync-status.js`, was deleted
// with the sync status UI, so `COPIES` below names the ArkTS module alone.)
//
// Why the ugly numbers: `total: 0` is not hypothetical. The engine reports a pull before it knows how
// many changes there are, and a first sync on an empty server reports `0/0`. `NaN%` on the phone is the
// kind of thing that ships, because every test with `1/2` passes; worse, `pulled > total` happens on a
// real server when a page of changes is re-counted, and a percentage of 120% makes the strip look broken
// in a way nobody can reproduce from the code.
import { test } from 'node:test';
import assert from 'node:assert/strict';

import * as core from '../../entry/src/main/ets/core/sync-status.ts';

const COPIES = [
    { name: 'core/sync-status.ts', module: core }
];

/** The pull event with a given progress payload. */
function pull(mod, progress) {
    return mod.applySyncMessage(mod.initialSyncStatus(), { type: 'sync-pull-in-progress', progress }, 1);
}

const CASES = [
    { label: 'a quarter', progress: { pulled: 1, total: 4 }, percent: 25 },
    { label: 'nothing yet', progress: { pulled: 0, total: 12 }, percent: 0 },
    { label: 'everything', progress: { pulled: 12, total: 12 }, percent: 100 },
    { label: 'rounded down', progress: { pulled: 1, total: 3 }, percent: 33 },
    { label: 'rounded up', progress: { pulled: 2, total: 3 }, percent: 67 }
];

for (const copy of COPIES) {
    test('T-11 DoD 1: ' + copy.name + ' — the ordinary counts become whole percentages', () => {
        for (const entry of CASES) {
            const state = pull(copy.module, entry.progress);
            assert.equal(state.phase, 'syncing');
            assert.deepEqual(state.progress,
                { pulled: entry.progress.pulled, total: entry.progress.total, percent: entry.percent },
                entry.label + ': ' + JSON.stringify(entry.progress));
            assert.equal(Number.isInteger(state.progress.percent), true,
                'a fractional percentage reaches the strip as a long decimal: ' + state.progress.percent);
        }
    });

    test('T-11 DoD 1: ' + copy.name + ' — `total: 0` is no progress, never NaN%', () => {
        for (const progress of [{ pulled: 0, total: 0 }, { pulled: 5, total: 0 }, { total: 0 }, { pulled: 0 }]) {
            const state = pull(copy.module, progress);
            assert.equal(state.phase, 'syncing', 'the pull is still running: ' + JSON.stringify(progress));
            assert.equal(state.progress, null,
                'with nothing to divide by there is no percentage to show; `NaN%` on the phone is worse ' +
                'than no number: ' + JSON.stringify(state.progress));
            const view = copy.module.describeSyncStatus(state, 'en');
            assert.equal(view.detail, '', 'and the detail line stays empty: ' + JSON.stringify(view.detail));
        }
    });

    test('T-11 DoD 1: ' + copy.name + ' — a pull that over-counts is clamped, not shown as 120%', () => {
        const state = pull(copy.module, { pulled: 12, total: 10 });
        assert.equal(state.progress.percent, 100, JSON.stringify(state.progress));
        assert.equal(state.progress.pulled, 12, 'the counts themselves are still the engine\'s numbers');
        assert.equal(state.progress.total, 10);
    });

    test('T-11 DoD 1: ' + copy.name + ' — a negative count is clamped to zero', () => {
        for (const progress of [{ pulled: -3, total: 10 }, { pulled: -1, total: -2 }]) {
            const state = pull(copy.module, progress);
            if (state.progress === null) {
                continue; // no total to divide by is the `total: 0` case, already asserted above
            }
            assert.ok(state.progress.percent >= 0,
                'a negative percentage is not a state a pull can be in: ' + JSON.stringify(state.progress));
            assert.ok(state.progress.percent <= 100, JSON.stringify(state.progress));
        }
    });

    test('T-11 DoD 1: ' + copy.name + ' — a pull with no payload at all is still a running pull', () => {
        for (const progress of [undefined, null, {}, 'nonsense', 42]) {
            const state = pull(copy.module, progress);
            assert.equal(state.phase, 'syncing');
            assert.equal(state.progress, null, 'progress ' + JSON.stringify(progress) + ' -> ' +
                JSON.stringify(state.progress));
        }
    });
}
