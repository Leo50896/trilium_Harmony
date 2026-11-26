// Task: T-03 — 注入宿主钩子.
// Traceability: M2 plan case `T-03-1` -> T-03 DoD 1 ("两处都不再有 `"Capacitor" in window`，也没有那两个
//   模块的 import") + the upstream-bundle half of DoD 4 ("没走原生桥").
// It proves: after the real manifest is applied to the real upstream main.ts, the page cannot reach a
//   Capacitor transport or the native request bridge, and the bootstrap around those two blocks survived.
//
// Two readings, on purpose, and they are not the same test:
//   * the injected *source* is what the build hands the bundler - it shows the anchor did its job;
//   * the packed `src/main-*.js` is what the phone executes - it shows the rewrite reached the bundle.
// "Capacitor" must occur zero times, not once: one occurrence left is the `if` that sends startup down a
// branch with no Capacitor runtime behind it, and the page is then a white screen at cold start.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, '..', '..');
const buildDir = join(repoRoot, 'compatibility', 'build');
const upstreamJsonPath = join(buildDir, 'upstream.json');
/** The one upstream file this case is about, relative to the upstream root - the manifest's `file`. */
const MAIN_TS = 'apps/standalone/src/main.ts';
const upstreamMainTs = join(repoRoot, 'Trilium-0.107.0', 'Trilium-0.107.0', MAIN_TS);
const packedSrcDir = join(repoRoot, 'entry', 'src', 'main', 'resources', 'rawfile', 'standalone', 'src');

const { applyInjections, countHits, loadInjections, normalizeText } =
    await import(pathToFileURL(join(buildDir, 'inject.mjs')).href);

/**
 * Upstream main.ts as the build emits it: the real source, the real manifest, the real hook - **of this
 * file**.
 *
 * The anchors are filtered by `entry.file`, because `upstream.json` is one manifest shared by every task
 * that rewrites upstream: T-33 added `mobile-navigator-tree`, whose `find` lives in
 * `MobileNoteNavigator.tsx` and hits zero times in `main.ts`. Applying the whole list to `main.ts` throws
 * on that anchor and the red names the wrong file - the injected main.ts was never produced. Filtering by
 * file keeps the subject of this case exactly what its title says, and makes it grow with the manifest
 * instead of breaking with it.
 */
async function injectedMainText() {
    const source = readFileSync(upstreamMainTs, 'utf8');
    const injections = (await loadInjections(upstreamJsonPath)).filter((entry) => entry.file === MAIN_TS);
    if (injections.length === 0) {
        throw new Error('the manifest no longer anchors ' + MAIN_TS + ', so this case would test nothing');
    }
    return { source, injected: applyInjections(source, injections) };
}

/**
 * The checks below are about *code*, and the hook's own replacement carries a comment that names
 * `triliumRequestBridge` to explain why it is not used. A substring search over the whole file would
 * therefore red on the very explanation that makes the fix reviewable - so comments come out first, and
 * what is left is what the bundler will actually run.
 */
function stripComments(source) {
    return source
        .replace(/\/\*[\s\S]*?\*\//g, ' ')
        .replace(/(^|[^:\\])\/\/.*$/gm, '$1');
}

test('injected main.ts: neither Capacitor branch survives, and the bootstrap around them does', async () => {
    const { source, injected } = await injectedMainText();
    const code = stripComments(injected);

    assert.equal(countHits(source, '"Capacitor" in window'), 2,
        'upstream main.ts holds exactly two Capacitor checks; if this number moved, the anchors below are ' +
        'testing a file nobody rewrites any more');
    assert.equal(countHits(code, '"Capacitor" in window'), 0,
        'both checks must be gone. One left behind sends startup down a path that has no Capacitor ' +
        'runtime behind it, and the app boots into a white screen');
    assert.equal(code.includes('capacitor_http_handler'), false,
        'the Capacitor HTTP handler module must not be imported any more (ADR 0006 v4, first block)');
    assert.equal(code.includes('capacitor_download'), false,
        'the Capacitor download module must not be imported any more (ADR 0006 v4, first block)');
    assert.equal(code.includes('native-request-bridge'), false,
        'the native request bridge must stay unreachable from startup: installNativeRequestBridge() is ' +
        'followed by removeStaleServiceWorkers(), which unregisters the worker that answers the local API ' +
        'prefix (ADR 0006 v4, ADR 0009)');
    assert.equal(code.includes('triliumRequestBridge'), false,
        'nothing in the startup path may read window.triliumRequestBridge: that read is what selects the ' +
        'native request bridge. (A comment may name it - the hook does, on purpose - so this looks at code)');

    // The replacement must not have swallowed the statements around it. Each of these is the one call
    // that keeps the app able to start at all.
    for (const survivor of ['await loadScripts();', 'attachServiceWorkerBridge();',
        'await waitForServiceWorkerControl();', 'claimLeadership(']) {
        assert.equal(countHits(code, survivor) >= 1, true,
            'the injected main.ts no longer contains ' + JSON.stringify(survivor) + ': a replacement that ' +
            'took more than its own block takes startup with it');
    }
    assert.notEqual(normalizeText(injected), normalizeText(source), 'the build must actually change main.ts');
});

test('packed bundle: the served src/main-*.js carries the rewrite, not upstream\'s original text', () => {
    assert.equal(existsSync(packedSrcDir), true, 'the bundle has no src/ directory: ' + packedSrcDir);
    const entryChunks = readdirSync(packedSrcDir).filter((name) => /^main-[^/]*\.js$/.test(name));
    assert.equal(entryChunks.length, 1,
        'exactly one entry chunk belongs in the bundle; ' + entryChunks.length + ' are there, and a second ' +
        'one is a stale chunk from an earlier build still being served: ' + JSON.stringify(entryChunks));

    const bundle = readFileSync(join(packedSrcDir, entryChunks[0]), 'utf8');
    assert.equal(bundle.length > 1000, true, 'the entry chunk is suspiciously small: ' + entryChunks[0]);

    assert.equal(bundle.includes('Capacitor'), false,
        'the packed entry chunk still mentions Capacitor: the bundle the phone runs is not the one the ' +
        'anchors produced');
    assert.equal(bundle.includes('triliumRequestBridge'), false,
        'the packed entry chunk still reads triliumRequestBridge: startup would take the native request ' +
        'bridge and unregister the service worker');
    assert.equal(bundle.includes('native-request-bridge'), false,
        'the packed entry chunk still references the native request bridge module');
    assert.equal(bundle.includes('capacitor_http_handler') || bundle.includes('capacitor_download'), false,
        'the packed entry chunk still references a Capacitor module');
    assert.equal(bundle.includes('__triliumHostApi'), true,
        'the packed entry chunk must carry the host-transport hand-off (window.__triliumHostApi?.http); ' +
        'without it the outbound sync channel of M3 has nothing to plug into');
});
