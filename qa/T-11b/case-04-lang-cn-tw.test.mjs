// QA case T-11b-04 (M3 round, independent of the engineer's `qa/T-11/sync-status.test.mjs`).
// Traceability: **T-11 DoD item 1**, the language half of the mapping — the banner speaks the page's own
//   language, and the page's language is Trilium's locale id, whose Chinese entries are **`cn` and `tw`**
//   (`packages/commons/src/lib/i18n.ts`, `UNSORTED_LOCALES`), not a BCP 47 tag. So the test for "Chinese"
//   may not be a `zh` prefix alone.
//
// What this proves, in one line: `cn` and `tw` get the Chinese words in the copy of the mapping that
// still exists (`core/sync-status.ts`), they get the same words `zh`/`zh-CN` get, and every language
// that is not Chinese gets English. T-51 (2026-11-19) deleted the page copy this case used to run the
// same table through (`70-sync-status.js`, with the sync status UI), so `COPIES` below names one module.
//
// Why this is worth a case of its own: it was a real device finding (`T-11-sync-status.md` §3.5 item 1 —
// an English strip on a Chinese page). It is also the kind of defect no assertion about the *mapping*
// could ever reach: the phase was right, the time was right, and only the words were in the wrong
// language. The assertion is written as "cn behaves like zh-CN" and "cn differs from en" rather than
// against the Chinese literals, so it stays true whichever catalogue the strings come from.
import { test } from 'node:test';
import assert from 'node:assert/strict';

import * as core from '../../entry/src/main/ets/core/sync-status.ts';

const COPIES = [
    { name: 'core/sync-status.ts', module: core }
];

const NOW = 1_760_000_000_000;

/** The five phases, each reached from its own event so the case covers every word set. */
function oneStatePerPhase(mod) {
    let state = mod.initialSyncStatus();
    const states = { unknown: state };
    state = mod.applySyncMessage(state, { type: 'sync-pull-in-progress', progress: { pulled: 1, total: 2 } }, NOW);
    states.syncing = state;
    state = mod.applySyncMessage(state, { type: 'sync-finished' }, NOW);
    states.ok = state;
    state = mod.applySyncMessage(state, { type: 'sync-failed' }, NOW);
    states.failed = state;
    states.testing = mod.startTesting(state);
    return states;
}

/** A clock whose output cannot differ between locales, so only the words can. */
const fixedClock = () => 'T';

for (const copy of COPIES) {
    test('T-11 DoD 1: ' + copy.name + ' — `cn` and `tw` speak Chinese, exactly as `zh-CN` does', () => {
        const mod = copy.module;
        const states = oneStatePerPhase(mod);
        for (const [phase, state] of Object.entries(states)) {
            const zh = mod.describeSyncStatus(state, 'zh-CN', fixedClock);
            for (const chinese of ['cn', 'tw', 'zh', 'cn-CN', 'tw-TW']) {
                assert.deepEqual(mod.describeSyncStatus(state, chinese, fixedClock), zh,
                    'phase ' + phase + ' in "' + chinese + '" is not the Chinese word set. Trilium\'s own ' +
                    'locale ids for Chinese are `cn` and `tw`, so a `zh` prefix test shows an English strip ' +
                    'on a Chinese page — measured on the device, T-11-sync-status.md §3.5 item 1');
            }
        }
    });

    test('T-11 DoD 1: ' + copy.name + ' — a Chinese page and an English page do not read the same', () => {
        const mod = copy.module;
        const states = oneStatePerPhase(mod);
        for (const [phase, state] of Object.entries(states)) {
            const chinese = mod.describeSyncStatus(state, 'cn', fixedClock);
            const english = mod.describeSyncStatus(state, 'en', fixedClock);
            assert.notEqual(chinese.label, english.label,
                'phase ' + phase + ' has the same label in both languages, so one of them is missing a ' +
                'translation: ' + JSON.stringify(chinese.label));
            assert.notEqual(chinese.retryLabel, english.retryLabel,
                'the retry button\'s own label is part of the table too (phase ' + phase + ')');
        }
    });

    test('T-11 DoD 1: ' + copy.name + ' — anything that is not Chinese gets English', () => {
        const mod = copy.module;
        const states = oneStatePerPhase(mod);
        for (const lang of ['en', 'en-US', 'de', 'fr', 'ja', 'ko', '', 'xx', 'cnx', 'zt']) {
            for (const [phase, state] of Object.entries(states)) {
                assert.deepEqual(mod.describeSyncStatus(state, lang, fixedClock),
                    mod.describeSyncStatus(state, 'en', fixedClock),
                    'phase ' + phase + ' with lang ' + JSON.stringify(lang) + ' is neither Chinese nor the ' +
                    'English default');
            }
        }
    });

    test('T-11 DoD 1: ' + copy.name + ' — a lang the page did not set does not throw', () => {
        // `document.body.lang` is whatever upstream last wrote; before the user picks one it can be
        // absent or an empty string, and the banner must still draw.
        const mod = copy.module;
        const states = oneStatePerPhase(mod);
        for (const lang of [undefined, null, 0, {}, []]) {
            for (const [phase, state] of Object.entries(states)) {
                const view = mod.describeSyncStatus(state, lang, fixedClock);
                assert.equal(typeof view.label, 'string', 'phase ' + phase + ' with lang ' +
                    JSON.stringify(lang) + ' produced no label');
                assert.ok(view.label.length > 0);
            }
        }
    });
}
