// Unit case T-49 - changing the sync server, and the half-typed value that must never become one.
//
// The bug it fixes (measured on the emulator during T-48, `docs/tasks/tasks.md` T-49):
// `[SYNC-HOST] adopted=https://no ... allowlist=http://127.0.0.1:19281,https://no`, and from then on
// the setup wizard's own request to the real server was refused with
// `E_HOST_NOT_ALLOWED`. Two things were wrong at once:
//
//  - `https://no` - the residue of an autofill in the sync settings' text field - was accepted as an
//    origin, persisted, and became a destination this app would send a session cookie to;
//  - once ANY origin was stored, T-12's window (`shouldAdoptReportedOrigin`) closed for good, so a
//    user who changed the sync server had to wipe the app's data to be believed again.
//
// The rules this case pins (T-49's DoD 1 and 2):
//  - **a whole address may be adopted**: switching the sync settings to another whole origin moves
//    the host's allowlist to it, without wiping data and without a restart;
//  - **exactly one sync origin is allowed**, and it is the one most recently saved: the previous
//    server stops being allowed (the replacement rule, stated in `HostRuntime.ets`);
//  - **a half-typed value is never adopted and never persisted**: `https://no`, `http://192.168.`,
//    a port that cannot exist - refused, logged, and the allowlist left exactly as it was;
//  - **a junk value an older build persisted is not honoured** on the next launch.
//
// How ArkTS is driven from Node at all (the pattern `qa/T-23/back-key.test.mjs` established): Node
// has no `.ets` loader and `HostRuntime.ets` imports `@kit.*` modules that only exist on the device.
// So this case takes the real source file, runs Node's own TypeScript stripper over it, drops the
// `import` lines, and puts back - as a preamble - the pure modules it really uses
// (`core/http-destination.ts`, `core/serve-plan.ts`, `core/deliver-plan.ts`, `core/http-shape.ts`)
// plus the fakes this case needs (a preferences table, a controller). What runs below is therefore
// the file that ships, not a copy of its logic; TypeScript's `private` is a compile-time word, so
// the host's own methods are reachable from here.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { isAllowedDestination } from '../../entry/src/main/ets/core/http-destination.ts';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, '..', '..');
const etsRoot = join(repoRoot, 'entry', 'src', 'main', 'ets');
const runtimePath = join(etsRoot, 'host', 'HostRuntime.ets');

/** The three addresses every case is written in terms of. */
const LOOPBACK = 'http://127.0.0.1:19281';
const REAL = 'https://notes.xinlin93.top';
const SYNTH = 'http://127.0.0.1:8099';
/** The value the device logged: an autofill residue, not an address. */
const HALF = 'https://no';

const fileUrl = (path) => pathToFileURL(path).href;

/**
 * The real `HostRuntime.ets`, as a module Node can run.
 *
 * The import lines are removed only after stripping, because several of the names they bring in
 * (`BusinessError`, `webview.WebviewController`, `PreparedAnswer`) are used in type positions that
 * have been erased by then. The preamble then supplies, at module scope, exactly the names the
 * remaining code uses at run time: the pure modules as themselves, the `@kit.*` ones as the smallest
 * stand-ins that let this file's own control flow decide.
 */
async function loadHostRuntime() {
    assert.ok(existsSync(runtimePath), 'the host runtime is missing: ' + runtimePath);
    const stripped = stripTypeScriptTypes(readFileSync(runtimePath, 'utf8'));
    const body = stripped
        .split(/\r?\n/)
        .filter((line) => !/^\s*import\s/.test(line))
        .join('\n');
    const preamble = [
        // The case's own window into the host: the preferences table, what the page publishes, and
        // the allowlist the host last handed to the transport.
        'export const harness = { store: new Map(), published: \'\', allowlist: [], puts: 0 };',
        'import { originOf, shouldAdoptReportedOrigin } from \'' + fileUrl(join(etsRoot, 'core', 'http-destination.ts')) + '\';',
        'import { ENTRY_PATH, isLoopbackUrl, safeLogText } from \'' + fileUrl(join(etsRoot, 'core', 'serve-plan.ts')) + '\';',
        'import { DELIVERY_CHUNKED, DELIVERY_REFUSE, DELIVERY_SINGLE } from \'' + fileUrl(join(etsRoot, 'core', 'deliver-plan.ts')) + '\';',
        'import { toContractError } from \'' + fileUrl(join(etsRoot, 'core', 'http-shape.ts')) + '\';',
        // The device seams. `webview.JsMessageType.STRING` is a value use (evalString compares
        // against it), so the stand-in keeps the one property that is read at run time.
        'const webview = { JsMessageType: { STRING: \'string\', NUMBER: \'number\' } };',
        'const preferences = { getPreferences: async () => ({',
        '    get: async (key, fallback) => (harness.store.has(key) ? harness.store.get(key) : fallback),',
        '    put: async (key, value) => { harness.store.set(key, value); harness.puts++; },',
        '    flush: async () => { return; }',
        '}) };',
        'class SchemeServer { static isSecure() { return false; } install() { return; } }',
        'class AssetHttpServer { async start() { return 0; } stop() { return; } port() { return 0; } requestCount() { return 0; } }',
        'class Insets { static instance() { return { attach() { return; }, apply() { return; } }; } }',
        'class BackKey { static instance() { return { attach() { return; }, handleBackPress() { return false; } }; } }',
        'class KitRouter { static instance() { return { attach() { return; } }; } }',
        // The transport's two seams: one records the allowlist, the other is never reached by a case
        // here (no case sends a request through the transport itself).
        'const setAllowedDestinations = (origins) => { harness.allowlist = (origins === null || origins === undefined) ? [] : origins.slice(0); };',
        'const handleHttpRequest = async () => ({ kind: \'single\', text: \'{}\', body: \'\', chars: 2, bounds: [], frames: 0 });'
    ].join('\n');
    const code = preamble + '\n' + body;
    const url = 'data:text/javascript;base64,' + Buffer.from(code, 'utf8').toString('base64');
    return await import(url);
}

/** One host, wired the way `attach()` + `beginLoopback()` leave it, but with every device seam faked. */
function newHost(mod) {
    const runtime = new mod.HostRuntime();
    runtime.loopbackOrigin = LOOPBACK;
    runtime.loopbackPort = 19281;
    runtime.context = {};
    // What ArkWeb's `runJavaScriptExt` hands back: the page's string, JSON-quoted once.
    runtime.controller = {
        runJavaScriptExt: async () => ({
            getType: () => 'string',
            getString: () => JSON.stringify(mod.harness.published)
        })
    };
    return runtime;
}

/**
 * A fresh launch: the preferences table holds `stored` (nothing on a first run), the page publishes
 * `published`, and the launch read has already put the stored value on the allowlist.
 */
async function launch(mod, stored, published) {
    mod.harness.store.clear();
    mod.harness.allowlist = [];
    mod.harness.puts = 0;
    if (stored !== '') {
        mod.harness.store.set('syncOrigin', stored);
    }
    mod.harness.published = published;
    const runtime = newHost(mod);
    await runtime.loadSyncOrigin({});
    return runtime;
}

/** Whether the transport would send a request to `url` with the allowlist the host just applied. */
function wouldAllow(mod, url) {
    return isAllowedDestination(url, mod.harness.allowlist);
}

/** Every line the host writes to hilog, for the duration of `run`. */
async function withLog(run) {
    const lines = [];
    const saved = { info: console.info, error: console.error, warn: console.warn, log: console.log };
    const push = (...args) => lines.push(args.join(' '));
    console.info = push;
    console.error = push;
    console.warn = push;
    console.log = push;
    try {
        await run();
    } finally {
        console.info = saved.info;
        console.error = saved.error;
        console.warn = saved.warn;
        console.log = saved.log;
    }
    return lines;
}

// ---------------------------------------------------------------------------
// DoD 1 - changing the sync server is a path, not a lock-out
// ---------------------------------------------------------------------------

test('T-12 kept: on a fresh install the whole origin the wizard publishes is adopted and allowed', async () => {
    const mod = await loadHostRuntime();
    const runtime = await launch(mod, '', REAL);
    assert.deepEqual(mod.harness.allowlist, [LOOPBACK], 'before any report the allowlist is the loopback page only');

    await runtime.adoptFirstRunDestination();

    assert.deepEqual(mod.harness.allowlist, [LOOPBACK, REAL]);
    assert.equal(mod.harness.store.get('syncOrigin'), REAL, 'the adoption is persisted, so the first-run window closes');
    assert.equal(wouldAllow(mod, REAL + '/api/sync/changed'), true);
});

test('DoD 1: saving another whole origin moves the allowlist to it, with no data wipe and no restart', async () => {
    const mod = await loadHostRuntime();
    const runtime = await launch(mod, REAL, REAL);
    assert.deepEqual(mod.harness.allowlist, [LOOPBACK, REAL], 'the launch read put the remembered server on the list');

    // The user edits the sync settings to the other server; the page publishes it; the wizard's very
    // next request goes to that address.
    mod.harness.published = SYNTH;
    const lines = await withLog(async () => {
        await runtime.adoptFirstRunDestination();
    });

    assert.equal(wouldAllow(mod, SYNTH + '/api/sync/changed'), true,
        'the new server must be reachable in this same session: this is the E_HOST_NOT_ALLOWED Finish '
        + 'refused on the device (T-48). allowlist=' + JSON.stringify(mod.harness.allowlist));
    assert.equal(mod.harness.store.get('syncOrigin'), SYNTH, 'and the choice survives the next launch');
    assert.equal(wouldAllow(mod, REAL + '/api/sync/changed'), false,
        'the replacement rule: exactly one sync origin is allowed, the one most recently saved');
    assert.ok(lines.some((line) => line.includes('switched=') && line.includes(SYNTH)),
        'the switch is logged, so a device run can be read: ' + JSON.stringify(lines));
});

test('DoD 1: the previous server works again after switching back', async () => {
    const mod = await loadHostRuntime();
    const runtime = await launch(mod, SYNTH, SYNTH);

    mod.harness.published = REAL;
    await runtime.adoptFirstRunDestination();
    assert.equal(wouldAllow(mod, REAL + '/api/sync/server'), true, 'back on the real server');
    assert.equal(wouldAllow(mod, SYNTH + '/api/sync/server'), false, 'and the synthetic one is not');
    assert.equal(mod.harness.store.get('syncOrigin'), REAL);
});

// ---------------------------------------------------------------------------
// DoD 2 - a half-typed value is not an address
// ---------------------------------------------------------------------------

test('DoD 2: the value an autofill leaves behind is refused on a fresh install, and never persisted', async () => {
    const mod = await loadHostRuntime();
    const runtime = await launch(mod, '', HALF);

    const lines = await withLog(async () => {
        await runtime.adoptFirstRunDestination();
    });

    assert.deepEqual(mod.harness.allowlist, [LOOPBACK],
        '`' + HALF + '` is a form residue, not a server: allowlist=' + JSON.stringify(mod.harness.allowlist));
    assert.equal(mod.harness.store.has('syncOrigin'), false, 'nothing is written to preferences');
    assert.equal(wouldAllow(mod, HALF + '/api/sync/changed'), false);
    assert.ok(lines.some((line) => line.includes('refused') && line.includes(HALF)),
        'the refusal is logged with the value, so the device log says why: ' + JSON.stringify(lines));
});

test('DoD 2: a half-typed value cannot move a working allowlist either', async () => {
    const mod = await loadHostRuntime();
    const runtime = await launch(mod, REAL, REAL);

    mod.harness.published = HALF;
    await runtime.adoptFirstRunDestination();

    assert.deepEqual(mod.harness.allowlist, [LOOPBACK, REAL], 'the working server stays the only destination');
    assert.equal(mod.harness.store.get('syncOrigin'), REAL, 'preferences are untouched');
});

test('DoD 2: a junk value an older build persisted is not honoured on the next launch', async () => {
    const mod = await loadHostRuntime();
    // What T-48's build wrote on the emulator before this case existed.
    const runtime = await launch(mod, HALF, HALF);

    assert.deepEqual(mod.harness.allowlist, [LOOPBACK],
        'the stored value is read through the same whole-address rule: ' + JSON.stringify(mod.harness.allowlist));
    assert.equal(runtime.syncOriginStored, false, 'with nothing usable stored, T-12\'s window is open again');
    assert.equal(mod.harness.store.get('syncOrigin'), HALF, 'the load does not rewrite preferences; it only refuses them');
});

test('DoD 2: the launch read refuses it too - the path that logged adopted=https://no', async () => {
    const mod = await loadHostRuntime();
    const runtime = await launch(mod, '', HALF);
    // The retry loop is a device-timing device; a unit case turns it off so no timer outlives it.
    runtime.syncOriginAttempts = 20;

    const lines = await withLog(async () => {
        await runtime.refreshSyncOrigin();
    });

    assert.deepEqual(mod.harness.allowlist, [LOOPBACK]);
    assert.equal(runtime.syncOriginRead, false, 'a refused value is not an answer, so the question stays open');
    assert.equal(mod.harness.store.has('syncOrigin'), false);
    assert.ok(lines.some((line) => line.includes('refused') && line.includes(HALF)), JSON.stringify(lines));
});

test('DoD 2: what counts as a whole address', async () => {
    const mod = await loadHostRuntime();
    const cases = [
        [HALF, false, 'a single label is what a half-typed name looks like'],
        ['https://notes.', false, 'an empty label'],
        ['http://192.168.', false, 'a truncated IP address'],
        ['http://127.0.0.1:0', false, 'port 0 cannot be connected to'],
        ['http://127.0.0.1:70000', false, 'no port above 65535'],
        ['ftp://notes.xinlin93.top', false, 'not http(s)'],
        ['notes.xinlin93.top', false, 'no scheme'],
        ['', false, 'nothing published'],
        [REAL, true, 'a domain'],
        ['http://localhost:8080', true, 'localhost'],
        ['http://[::1]:8099', true, 'an IPv6 literal'],
        ['http://192.168.1.10:8080', true, 'an IPv4 address on a local network'],
        [SYNTH, true, 'the synthetic server T-48 used']
    ];
    for (const [published, expected, why] of cases) {
        const runtime = await launch(mod, '', published);
        await runtime.adoptFirstRunDestination();
        const allowed = wouldAllow(mod, (published === '' ? 'https://notes.xinlin93.top' : published) + '/api/sync');
        assert.equal(allowed, expected, '"' + published + '" (' + why + ')');
    }
});
