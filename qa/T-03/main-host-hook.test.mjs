// Unit case T-03 - the page-side host glue (`10-host-core.js`).
//
// T-03 owns the one file of ours that every later bridge script builds on, and
// the whole of its first rule is a list of things it must NOT do. The service
// worker is what answers the local API prefix (ADR 0009), and one assignment
// ends that: `window.triliumRequestBridge` makes upstream `main.ts` take the
// native request bridge, which then calls `removeStaleServiceWorkers()` and
// unregisters every worker this origin has. `window.__triliumHost` belongs to
// the host (`registerJavaScriptProxy`) and `window.__triliumHostApi` to T-09's
// glue, so this file owns neither and must not create them either.
//
// So the assertions here are shaped as "not in the code" and "not on the
// window", not as "the string does not occur": the names have to be allowed in
// comments (the next reader needs to know why they are missing), and forbidden
// as assignments. Comments are stripped before the name check, and the raw
// source is checked with an assignment regex, so neither half can be satisfied
// by a comment.
//
// The second half of the rule is that the file is a real ES module: Node can
// import it, its top level touches neither `window` nor `document` (the overlay
// scripts run in `<head>`, before the body exists), and everything that does
// need the DOM waits in `install()`.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, '..', '..');
const buildDir = join(repoRoot, 'compatibility', 'build');
const hostCorePath = join(repoRoot, 'compatibility', 'overlay', 'standalone', '10-host-core.js');
const hookPath = join(buildDir, 'hooks', '0001-main-host-hook.mjs');
const upstreamJsonPath = join(buildDir, 'upstream.json');
/** The one upstream file this task rewrites, relative to the upstream root - the manifest's `file`. */
const MAIN_TS = 'apps/standalone/src/main.ts';
const upstreamMainTs = join(repoRoot, 'Trilium-0.107.0', 'Trilium-0.107.0', MAIN_TS);

const { applyInjections, countHits, loadInjections } = await import(pathToFileURL(join(buildDir, 'inject.mjs')).href);

/** The hook module's `replace`: one block per anchored block of upstream `main.ts`. */
async function hookReplace() {
    const module = await import(pathToFileURL(hookPath).href);
    return module.replace;
}

/**
 * Upstream `main.ts` as the build emits it - the real manifest, the real source, and **this file's**
 * anchors only.
 *
 * The filter is by `entry.file`, and it is not a convenience: `upstream.json` is one manifest shared by
 * every task that rewrites upstream, so once T-33 added the `mobile-navigator-tree` anchor (which lives
 * in `MobileNoteNavigator.tsx`) piping the whole list through `main.ts` stops `main.ts` from being
 * injected at all - the other anchor hits zero times there and `applyInjections` refuses. What this file
 * is about is unchanged: the two blocks of upstream main.ts.
 */
async function injectedMain() {
    const injections = (await loadInjections(upstreamJsonPath)).filter((entry) => entry.file === MAIN_TS);
    assert.equal(injections.length > 0, true,
        'the manifest no longer anchors ' + MAIN_TS + ', so this case would test nothing');
    return applyInjections(readFileSync(upstreamMainTs, 'utf8'), injections);
}

/** The three page globals no script of ours may create (web-network.md, B0.2). */
const FORBIDDEN_GLOBALS = ['__triliumHost', '__triliumHostApi', 'triliumRequestBridge'];

/** Comment text may name them; code may not. */
function stripComments(source) {
    return source
        .replace(/\/\*[\s\S]*?\*\//g, ' ')
        .replace(/(^|[^:\\])\/\/.*$/gm, '$1');
}

/**
 * `window.__x = …`, `globalThis.__x = …`, `self["__x"] = …` - the shapes that
 * publish a global. `window.__x == y` is a comparison, not an assignment.
 */
function assignmentPattern() {
    return /(?:window|globalThis|self)\s*(?:\.\s*[A-Za-z_$][\w$]*|\[\s*['"][^'"]+['"]\s*\])\s*=(?!=)/;
}

test('source: the file exists and is an ES module Node can import', async () => {
    const module = await import(pathToFileURL(hostCorePath).href);
    assert.equal(typeof module.register, 'function', '10-host-core.js must export register(kind, fn)');
    assert.equal(typeof module.install, 'function', '10-host-core.js must export install(), the DOM-side entry point');
});

test('source: importing it creates none of the three page globals, and it never touches window or document at top level', () => {
    // Node has neither `window` nor `document`, so a top-level touch of either
    // throws at import and the test fails with that error - which is exactly the
    // failure a browser would produce at `<head>` time. Reading the source as
    // well names the offending line for whoever has to fix it.
    const code = stripComments(readFileSync(hostCorePath, 'utf8'));
    for (const name of FORBIDDEN_GLOBALS) {
        assert.equal(new RegExp('\\b' + name + '\\b').test(code), false,
            '10-host-core.js must not mention ' + name + ' in code (ADR 0006 v4, web-network.md B0.2):\n' + code);
    }
    assert.equal(assignmentPattern().test(readFileSync(hostCorePath, 'utf8')), false,
        '10-host-core.js must not publish anything on window/globalThis/self: a later script could lose ' +
        'its own copy of the same name');
});

test('register: keeps the transport in the module closure, not on the window', async () => {
    const module = await import(pathToFileURL(hostCorePath).href);
    const http = async () => ({ status: 200 });

    module.register('http', http);
    assert.equal(module.registered('http'), http, 'register(kind, fn) must store fn where the module can read it back');
    assert.equal('__triliumHostApi' in globalThis, false,
        'registering a transport must not publish it on a page global');
    assert.equal('__triliumHost' in globalThis, false);
    assert.equal('triliumRequestBridge' in globalThis, false);
});

test('register: only the two known kinds, and only a function', async () => {
    const module = await import(pathToFileURL(hostCorePath).href);
    assert.throws(() => module.register('filesystem', () => {}), /http|kit/,
        'a kind nobody reads is a typo that would fail silently at use time');
    assert.throws(() => module.register('http', 'not a function'), /function/,
        'a non-function transport would throw at the first request instead of here');
    assert.equal(module.registered('kit'), undefined, 'nothing is registered for a kind nobody registered');
});

test('install: runs without a body and creates no page global', async () => {
    const module = await import(pathToFileURL(hostCorePath).href);
    const windowStub = { location: { href: 'http://127.0.0.1:19281/index.html?mobile' } };
    globalThis.window = windowStub;
    globalThis.document = { documentElement: {}, addEventListener() {} };
    try {
        module.install();
        for (const name of FORBIDDEN_GLOBALS) {
            assert.equal(name in globalThis, false, 'install() must not create ' + name);
            assert.equal(name in windowStub, false, 'install() must not create window.' + name);
        }
    } finally {
        delete globalThis.window;
        delete globalThis.document;
    }
});

// ---------------------------------------------------------------------------
// The hook: two whole blocks of upstream main.ts, replaced in memory
// ---------------------------------------------------------------------------

/**
 * Runs one replacement block the way upstream runs it: as statements inside an
 * async function body, with `window` in scope. The block is plain JavaScript on
 * purpose (no type-only syntax), so this executes the shipped text rather than a
 * copy of it.
 */
function runBlock(blockText, { window, onRegister, returnName }) {
    const body = blockText + '\nreturn ' + (returnName ?? 'undefined') + ';';
    const fn = new Function('window', 'registerNativeHttpHandler', body);
    return fn(window, onRegister ?? (() => {}));
}

test('hook: exports one replacement block per anchored block, and the anchor is enabled', async () => {
    const replace = await hookReplace();
    assert.equal(Array.isArray(replace), true, 'the hook module must export `replace` as an array of blocks');
    assert.equal(replace.length, 2, 'upstream main.ts has two anchored blocks, so there are two replacements');
    for (const [position, block] of replace.entries()) {
        assert.equal(typeof block, 'string');
        assert.ok(block.length > 0, 'replacement block ' + (position + 1) + ' is empty - it would delete upstream code');
    }

    // A hook nothing applies is a hook that never runs: the manifest entry has to
    // be on (T-03's one line in upstream.json), and the two lists must pair up.
    //
    // Found by id, not by position: `upstream.json` is one manifest shared by every task that rewrites
    // upstream (T-33 added `mobile-navigator-tree`), so `const [entry] = …` read "the first anchor" and
    // only looked like "this anchor" while main-host-hook happened to be written first.
    const entry = (await loadInjections(upstreamJsonPath)).find((item) => item.id === 'main-host-hook');
    assert.ok(entry, 'upstream.json must still carry an anchor with id "main-host-hook"');
    assert.equal(entry.enabled, true, 'main-host-hook must be enabled, or the build packs upstream main.ts unchanged');
    assert.deepEqual(entry.replace, replace, 'the manifest must resolve to this hook\'s blocks');
});

test('injected main.ts: no Capacitor sniffing, no capacitor module imports, no native request bridge', async () => {
    const text = await injectedMain();

    assert.equal(countHits(text, '"Capacitor" in window'), 0,
        'both "Capacitor" in window checks must be gone; one left behind sends startup down a path ' +
        'that has no Capacitor runtime behind it');
    assert.equal(text.includes('capacitor_http_handler'), false,
        'the capacitor HTTP handler module must not be imported (ADR 0006 v4, first block)');
    assert.equal(text.includes('capacitor_download'), false,
        'the capacitor download module must not be imported (ADR 0006 v4, first block)');
    assert.equal(text.includes('native-request-bridge'), false,
        'the native request bridge must not be reachable from startup: installNativeRequestBridge() ' +
        'is followed by removeStaleServiceWorkers(), which unregisters the worker that answers the ' +
        'local API prefix (ADR 0006 v4, ADR 0009)');

    // The rest of the file has to survive: a replacement that swallowed more than
    // its block would take startup with it, and nothing above would notice.
    assert.equal(countHits(text, 'await loadScripts();'), 1, 'the bootstrap must still load the client');
    assert.equal(countHits(text, 'attachServiceWorkerBridge();'), 1,
        'the service-worker branch is the one that must now run');
    assert.equal(countHits(text, 'await waitForServiceWorkerControl();'), 1,
        'the service worker must be waited for, or the client starts before it can answer');
    assert.equal(countHits(text, 'claimLeadership(() => {'), 1, 'the leader election is untouched');
});

test('injected main.ts: the first block registers the host transport only when one exists', async () => {
    const [firstBlock] = await hookReplace();
    const handler = async () => ({ status: 200 });

    // No host object at all: the page is a local-only library, and startup must
    // not fail over a transport that M3 has not wired yet.
    assert.equal(runBlock(firstBlock, { window: {} }), undefined);
    let registered = [];
    runBlock(firstBlock, { window: {}, onRegister: (fn) => registered.push(fn) });
    assert.deepEqual(registered, [], 'nothing may be registered when window.__triliumHostApi is absent');

    registered = [];
    runBlock(firstBlock, { window: { __triliumHostApi: {} }, onRegister: (fn) => registered.push(fn) });
    assert.deepEqual(registered, [], 'a host api without http is not a transport');

    registered = [];
    runBlock(firstBlock, { window: { __triliumHostApi: { http: handler } }, onRegister: (fn) => registered.push(fn) });
    assert.deepEqual(registered, [handler], 'the host http transport must be handed to registerNativeHttpHandler');
});

test('injected main.ts: the second block is false even when a bridge is on the window', async () => {
    const [, secondBlock] = await hookReplace();
    // The worst case: a shell that does drop a bridge in. Reading it would call
    // installNativeRequestBridge() and then unregister the service worker.
    const answeredNatively = runBlock(secondBlock, {
        window: {
            Capacitor: { isNativePlatform: true },
            triliumRequestBridge: { postMessage() {} },
            __triliumHost: {},
            __triliumHostApi: { http: () => {} }
        },
        returnName: 'answeredNatively'
    });
    assert.equal(answeredNatively, false,
        'the second block must be false unconditionally, so main.ts lands on the service-worker branch');
});

test('drift: one changed byte stops the build, naming the anchor id and the upstream text', async () => {
    // Only the anchors that rewrite THIS file. Applying the whole manifest to `main.ts` used to work
    // because main-host-hook was written first in `upstream.json`; with T-33's `mobile-navigator-tree`
    // anchor sitting on another file, the same list raises "hits 0 time(s)" for an anchor that never
    // belonged here, and the red would say "drifted" about text nothing had touched. Filtering by
    // `entry.file` keeps the red about the drift this case creates, whatever order the manifest is in.
    const injections = (await loadInjections(upstreamJsonPath)).filter((entry) => entry.file === MAIN_TS);
    assert.equal(injections.length > 0, true,
        'the manifest no longer anchors ' + MAIN_TS + ', so this case would test nothing');
    const source = readFileSync(upstreamMainTs, 'utf8');

    // One byte: an extra space inside the first anchored block. Trailing
    // whitespace is normalized away by the anchor mechanism, inner whitespace is
    // not - and this is exactly what an upstream edit looks like from here.
    const firstDrift = source.replace('if ("Capacitor" in window) {', 'if ("Capacitor"  in window) {');
    assert.notEqual(firstDrift, source, 'this case is worthless if the byte was never changed');
    assert.throws(() => applyInjections(firstDrift, injections), (error) => {
        assert.match(error.message, /main-host-hook/, 'the failure must name the anchor id');
        assert.ok(error.message.includes('apps/standalone/src/main.ts'), 'the failure must name the file');
        assert.ok(error.message.includes('capacitor_http_handler'),
            'the failure must quote the upstream text the anchor was written against:\n' + error.message);
        assert.match(error.message, /0 time/);
        return true;
    });

    // The second block drifts on its own: the first block still applies, then this
    // one finds nothing. A build that only checked the first would pack a main.ts
    // whose second half is upstream's original.
    const secondDrift = source.replace(
        'const answeredNatively = "Capacitor" in window',
        'const answeredNatively =  "Capacitor" in window'
    );
    assert.notEqual(secondDrift, source);
    assert.throws(() => applyInjections(secondDrift, injections), (error) => {
        assert.match(error.message, /main-host-hook/);
        assert.ok(error.message.includes('installNativeRequestBridge'),
            'the failure must quote the second block\'s text:\n' + error.message);
        return true;
    });
});
