// Task: T-03 — 注入宿主钩子.
// Traceability: M2 plan case `T-03-2` -> T-03 DoD 2 ("锚点漂移会硬失败（错误含 id 与原文）") plus the
//   `enabled` half of DoD 1: the anchor must be *on*, and its two blocks must still pair up.
// It proves: upstream.json's `main-host-hook` is enabled, resolves to exactly two replacement blocks that
//   match the hook module verbatim, and that this `enabled: true` is load-bearing - with it off the build
//   packs upstream main.ts unchanged.
//
// Why the last part matters more than it looks: a disabled anchor is not an error. The build succeeds, the
// page starts, the UI renders, and the only thing wrong is that the Capacitor branch is back - which
// removes the service worker quietly, an hour later, on a device nobody is watching. That is the quietest
// failure in this whole milestone, so the case proves the switch does something instead of trusting that
// somebody would notice if it were flipped back.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, '..', '..');
const buildDir = join(repoRoot, 'compatibility', 'build');
const upstreamJsonPath = join(buildDir, 'upstream.json');
const hookPath = join(buildDir, 'hooks', '0001-main-host-hook.mjs');
/** The one upstream file this case is about, relative to the upstream root - the manifest's `file`. */
const MAIN_TS = 'apps/standalone/src/main.ts';
const upstreamMainTs = join(repoRoot, 'Trilium-0.107.0', 'Trilium-0.107.0', MAIN_TS);

const { applyInjections, countHits, loadInjections, normalizeText } =
    await import(pathToFileURL(join(buildDir, 'inject.mjs')).href);

const plainManifest = JSON.parse(readFileSync(upstreamJsonPath, 'utf8'));
const entry = plainManifest.injections.find((item) => item.id === 'main-host-hook');
const hook = await import(pathToFileURL(hookPath).href);

test('upstream.json: main-host-hook is enabled and pairs two find blocks with the hook file', async () => {
    assert.notEqual(entry, undefined, 'upstream.json must still carry the main-host-hook anchor');
    assert.equal(entry.enabled, true,
        'main-host-hook must be enabled (T-03\'s one line in upstream.json). With it off the build packs ' +
        'upstream main.ts unchanged: the page starts, and the native request bridge unregisters the very ' +
        'service worker that answers the local API prefix');
    assert.equal(entry.file, 'apps/standalone/src/main.ts', 'the anchor rewrites the upstream entry module');
    assert.equal(entry.replace.hook, 'hooks/0001-main-host-hook.mjs',
        'the replacement lives in the hook file, so a two-block rewrite stays reviewable as code');

    const finds = entry.find;
    assert.equal(Array.isArray(finds), true, 'find is a list of blocks, paired by position with replace');
    assert.equal(finds.length, 2, 'upstream main.ts has two anchored blocks, so there are two find blocks');
    for (const [position, find] of finds.entries()) {
        assert.equal(typeof find, 'string');
        assert.equal(find.length > 0, true, 'find block ' + (position + 1) + ' is empty');
    }

    const hookReplace = hook.replace;
    assert.equal(Array.isArray(hookReplace), true,
        'the hook module must export `replace` as an array of blocks');
    assert.equal(hookReplace.length, finds.length,
        'find and replace are paired by position, so ' + finds.length + ' find block(s) need ' +
        finds.length + ' replacement(s), not ' + hookReplace.length);
    for (const [position, block] of hookReplace.entries()) {
        assert.equal(typeof block, 'string');
        assert.equal(block.length > 0, true,
            'replacement block ' + (position + 1) + ' is empty - it would delete upstream code instead of ' +
            'replacing it');
    }
});

test('loader: the resolved anchor is the hook module, block for block', async () => {
    const loaded = await loadInjections(upstreamJsonPath);
    const loadedEntry = loaded.find((item) => item.id === 'main-host-hook');
    assert.notEqual(loadedEntry, undefined, 'the loader must produce the main-host-hook entry');
    assert.equal(loadedEntry.enabled, true);
    assert.deepEqual(loadedEntry.find, entry.find,
        'the resolved find blocks must be the manifest\'s, unchanged');
    assert.deepEqual(loadedEntry.replace, hook.replace,
        'the manifest must resolve to this hook\'s blocks. A hook edited without its manifest, or the ' +
        'other way round, is a build that applies one rewrite and reports another');
});

test('the switch is load-bearing: with enabled:false the build packs upstream text unchanged', async () => {
    const source = readFileSync(upstreamMainTs, 'utf8');
    // Only the anchors that rewrite THIS file. `upstream.json` is one manifest shared by every task that
    // rewrites upstream, and T-33's `mobile-navigator-tree` anchor lives in `MobileNoteNavigator.tsx`: it
    // hits zero times in `main.ts`, so applying it here would stop the run on a different anchor and the
    // switch this case is about would never be exercised.
    const loaded = (await loadInjections(upstreamJsonPath)).filter((item) => item.file === MAIN_TS);
    assert.equal(loaded.some((item) => item.id === 'main-host-hook'), true,
        'main-host-hook must still anchor ' + MAIN_TS + ', or this case tests a switch nobody sets');
    const disabled = loaded.map((item) => (item.id === 'main-host-hook'
        ? { ...item, enabled: false }
        : item));

    const result = applyInjections(source, disabled);
    assert.equal(normalizeText(result), normalizeText(source),
        'a disabled anchor must be skipped entirely - not applied halfway, not validated and then ignored');
    assert.equal(countHits(result, '"Capacitor" in window'), 2,
        'with the switch off both Capacitor checks survive; that is what makes the flip in upstream.json ' +
        'the thing this case is about, and not a decorative field');
});
