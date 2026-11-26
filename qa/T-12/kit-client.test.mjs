// Unit case T-12 - the `web` side of channel C: `compatibility/overlay/standalone/40-bridge-kit.js`.
//
// Boundary contract: `docs/design/api/web-nativekit.md` (cited by rule name, never by document
// version). This is the caller side: the glue that turns `kit.<method>(request)` into a Promise,
// sends `__kitProxy.call(method, requestId, requestJson)`, and settles that Promise only when the
// host calls back through the SHARED delivery point `window.__triliumHostDeliver` - the same one
// channel B answers on, which is why this case installs `30-bridge-http.js` beside the glue.
//
// Red first: when this file was written `40-bridge-kit.js` did not exist, so it failed at the
// import ("the kit glue is missing"). That red is in the report.
//
// The task row's DoD item each case belongs to is named in the test title.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, '..', '..');
const overlayDir = join(repoRoot, 'compatibility', 'overlay', 'standalone');
const kitPath = join(overlayDir, '40-bridge-kit.js');
const httpPath = join(overlayDir, '30-bridge-http.js');
const corePath = join(overlayDir, '10-host-core.js');

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

/**
 * A stand-in for the host's `__kitProxy` object (contract §Style).
 *
 * `calls` records what the glue handed the proxy - the method name, the id, and the request text -
 * so "the three arguments" and "one call, no retry" are counted rather than inferred. `answer` is
 * what the host would deliver back through `__triliumHostDeliver`; `null` means "this proxy answers
 * nothing", which is how the pending-until-delivered case is built.
 */
function fakeProxy(answer = '{"ok":true}') {
    const calls = [];
    const host = {
        call(method, requestId, requestJson) {
            calls.push({ method, id: requestId, text: requestJson });
            if (answer !== null) {
                queueMicrotask(() => {
                    const page = globalThis.window;
                    if (page !== undefined && typeof page.__triliumHostDeliver === 'function') {
                        page.__triliumHostDeliver(requestId, answer);
                    }
                });
            }
            // What ArkWeb really returns for an async proxy method on this device: a dispatch code.
            // The answer never travels through this value (contract §Style), so the glue must not read it.
            return 0;
        }
    };
    return { calls, host };
}

/** Runs `run` with `page` standing in for the page's `window`, and removes it afterwards. */
async function withPage(page, run) {
    globalThis.window = page;
    try {
        return await run();
    } finally {
        delete globalThis.window;
    }
}

/** The glue, loaded by path so a missing file fails the case that needs it, not the run. */
async function loadKit() {
    assert.ok(existsSync(kitPath), 'the kit glue is missing: ' + kitPath);
    return await import(pathToFileURL(kitPath).href);
}

/** Both overlay scripts installed on `page`, in the order the page loads them (10, 30, 40). */
async function installPage(page) {
    const core = await import(pathToFileURL(corePath).href);
    const http = await import(pathToFileURL(httpPath).href);
    http.install();
    const kit = await loadKit();
    kit.install();
    return { core, http, kit };
}

// ---------------------------------------------------------------------------
// A module, not a script: this file must stay loadable under Node
// ---------------------------------------------------------------------------

test('source: 40-bridge-kit.js is an ES module Node can import, and importing it creates no page global', async () => {
    assert.equal('window' in globalThis, false, 'precondition: no window is up while the module is imported');
    const kit = await loadKit();
    assert.equal(typeof kit.install, 'function', 'the glue must export install() (task row DoD 11)');
    assert.equal(typeof kit.deliverKit, 'function', 'the glue must export the handler the delivery point calls');
    assert.equal('__triliumHostApi' in globalThis, false,
        'importing must not create a page global: install() is what does that, when there is a window');
});

// ---------------------------------------------------------------------------
// DoD 11 - the call shape: three arguments, an id nobody can guess, no retry
// ---------------------------------------------------------------------------

test('DoD 11: kit.<method>(request) reaches __kitProxy.call(method, id, jsonText) exactly once', async () => {
    // The sample call is `writeClipboard`: it is one of the three the glue still offers. It used to be
    // `readClipboard`, which T-28 withdrew - and a suite that keeps calling the withdrawn name keeps
    // teaching the next reader that the capability is there. Two of the five are gone now (C2 by T-28,
    // C5 `authenticate` by T-01), which is why the list below is three long.
    const request = { kind: 'text', text: 'hello' };
    const { calls, host } = fakeProxy('{"ok":true}');
    const page = { __kitProxy: host };

    const answer = await withPage(page, async () => {
        await installPage(page);
        return await page.__triliumHostApi.kit.writeClipboard(request);
    });

    assert.deepEqual(answer, { ok: true }, 'the delivered answer is what the promise resolves to');
    assert.equal(calls.length, 1, 'a call reaches the native proxy exactly once - there is no retry on this channel');
    assert.equal(calls[0].method, 'writeClipboard', 'the method name is the first argument');
    assert.equal(typeof calls[0].text, 'string', 'the request travels as text');
    assert.deepEqual(JSON.parse(calls[0].text), request,
        'the request is still a JSON object, field for field - never "undefined"');
});

test('DoD 11 / contract: the request object is passed through as JSON text, field for field', async () => {
    const { calls, host } = fakeProxy('{"ok":true}');
    const page = { __kitProxy: host };
    const request = { title: 'Share this note', text: 'body of the note' };

    await withPage(page, async () => {
        await installPage(page);
        await page.__triliumHostApi.kit.share(request);
    });

    assert.deepEqual(JSON.parse(calls[0].text), request, 'nothing is added, renamed or re-serialised');
    assert.equal(calls[0].method, 'share');
});

test('DoD 2 / DoD 11: the id is kit-<unguessable>-<seq>, and two calls never share one', async () => {
    // Both calls are live capabilities: `writeClipboard` and `pickImage`. The second one used to be
    // `authenticate`, which T-01 removed with the biometric lock - this case measures the id shape, so
    // it needs a name the glue still offers, not the one it used to.
    const { calls, host } = fakeProxy('{"ok":true}');
    const page = { __kitProxy: host };

    await withPage(page, async () => {
        await installPage(page);
        await page.__triliumHostApi.kit.writeClipboard({ kind: 'text', text: 'a' });
        await page.__triliumHostApi.kit.pickImage({ source: 'album' });
    });

    // The shared delivery point dispatches on the first `-`, so the prefix is `kit` and nothing else.
    // The random run in the middle is the part that cannot be guessed; the tail only has to be unique.
    for (const call of calls) {
        assert.match(call.id, /^kit-\d{32}-\d+$/, 'the id must be kit-<32 random digits>-<seq>, got: ' + call.id);
    }
    assert.notEqual(calls[0].id, calls[1].id, 'two calls get two ids');
    const nonceOf = (id) => id.split('-')[1];
    assert.notEqual(nonceOf(calls[0].id), nonceOf(calls[1].id),
        'the random part must change per call: an id that is only a counter can be guessed, and a ' +
        'guessed id lets a script in the page forge an answer for somebody else\'s call');
});

// ---------------------------------------------------------------------------
// DoD 11 - the promise is settled by the delivery point, never by the return value
// ---------------------------------------------------------------------------

test('DoD 11: the request stays pending until __triliumHostDeliver arrives', async () => {
    const { calls, host } = fakeProxy(null);          // this proxy answers nothing by itself
    const page = { __kitProxy: host };

    await withPage(page, async () => {
        await installPage(page);
        const open = page.__triliumHostApi.kit.writeClipboard({ kind: 'text', text: 'hello' });
        assert.equal(typeof open.then, 'function', 'the outward shape is a Promise');

        let settled = false;
        open.then(() => { settled = true; }, () => { settled = true; });
        await new Promise((done) => setImmediate(done));
        assert.equal(settled, false,
            'the proxy returns a dispatch code, not an answer: nothing may settle before the host calls back');

        page.__triliumHostDeliver(calls[0].id, '{"ok":true}');
        assert.deepEqual(await open, { ok: true });
    });
});

test('DoD 11: a returned value is ignored even when it is a perfectly good answer', async () => {
    const calls = [];
    const host = {
        call(method, requestId, requestJson) {
            calls.push({ method, id: requestId, text: requestJson });
            return '{"ok":true}';
        }
    };
    const page = { __kitProxy: host };

    await withPage(page, async () => {
        await installPage(page);
        const open = page.__triliumHostApi.kit.writeClipboard({ kind: 'text', text: 'hello' });
        let settled = false;
        open.then(() => { settled = true; }, () => { settled = true; });
        await new Promise((done) => setImmediate(done));
        assert.equal(settled, false, 'the return value must settle nothing (contract §Style)');
        page.__triliumHostDeliver(calls[0].id, '{"ok":true}');
        assert.equal((await open).ok, true);
    });
});

// ---------------------------------------------------------------------------
// DoD 11 - named errors arrive as rejections the page can catch
// ---------------------------------------------------------------------------

test('DoD 11: {"error":"E_BUSY: ..."} rejects with an Error carrying that exact message', async () => {
    // The rule measured is "the host's own E_...: detail text becomes the rejection message,
    // unchanged". The sample name is a live one: `E_PERMISSION` was the refused-read answer and T-28
    // removed it with the read, so quoting it here would keep a name no host can produce.
    const { host } = fakeProxy('{"error":"E_BUSY: writeClipboard is already running"}');
    const page = { __kitProxy: host };

    await withPage(page, async () => {
        await installPage(page);
        await assert.rejects(() => page.__triliumHostApi.kit.writeClipboard({ kind: 'text', text: 'a' }), (error) => {
            assert.equal(error instanceof Error, true, 'a refusal must be a catchable Error');
            assert.equal(error.message, 'E_BUSY: writeClipboard is already running',
                'the host\'s own "E_...: detail" text is the message, unchanged');
            return true;
        }, 'the glue must turn {"error":...} into a rejection');
    });
});

test('DoD 11: E_CANCELLED arrives as itself, so a page can tell a cancel from a failure', async () => {
    const { host } = fakeProxy('{"error":"E_CANCELLED: the user closed the picker"}');
    const page = { __kitProxy: host };

    await withPage(page, async () => {
        await installPage(page);
        await assert.rejects(() => page.__triliumHostApi.kit.pickImage({ source: 'album' }), (error) => {
            assert.match(error.message, /^E_CANCELLED: /,
                'a cancel is E_CANCELLED and stays that name: a page that shows it as a failure tells ' +
                'the user something untrue');
            return true;
        });
    });
});

test('DoD 11: an answer for an id nobody waits for is one log line and nothing else', async () => {
    const { calls, host } = fakeProxy(null);
    const page = { __kitProxy: host };

    await withPage(page, async () => {
        await installPage(page);
        const open = page.__triliumHostApi.kit.writeClipboard({ kind: 'text', text: 'hello' });
        const logged = [];
        const original = console.info;
        console.info = (line) => logged.push(String(line));
        try {
            assert.doesNotThrow(() => page.__triliumHostDeliver('kit-1', '{"ok":true}'),
                'an unknown id must not throw: it can arrive after a navigation replaced the page');
        } finally {
            console.info = original;
        }
        assert.ok(logged.some((line) => line.includes('unknown id') && line.includes('kit-1')),
            'an answer nobody is waiting for must be named in a log line: ' + JSON.stringify(logged));

        // Still open, so its own id is what settles it.
        page.__triliumHostDeliver(calls[0].id, '{"ok":true}');
        assert.deepEqual(await open, { ok: true });
    });
});

test('DoD 11: an answer above 8 MB is refused by name, not parsed', async () => {
    const { calls, host } = fakeProxy(null);
    const page = { __kitProxy: host };

    await withPage(page, async () => {
        await installPage(page);
        const open = page.__triliumHostApi.kit.writeClipboard({ kind: 'text', text: 'hello' });
        page.__triliumHostDeliver(calls[0].id, 'x'.repeat(8 * 1024 * 1024 + 1));
        await assert.rejects(() => open, (error) => {
            assert.match(error.message, /^E_TOO_LARGE: deliver \d+$/,
                'the refusal names the rule and the size it saw, got: ' + error.message);
            return true;
        });
    });
});

// ---------------------------------------------------------------------------
// DoD 11 - the missing bridge is a named answer
// ---------------------------------------------------------------------------

test('DoD 11: with no __kitProxy the call answers E_UNAVAILABLE and throws no TypeError', async () => {
    for (const page of [{}, { __kitProxy: undefined }, { __kitProxy: {} }]) {
        await withPage(page, async () => {
            await installPage(page);
            let answer;
            try {
                answer = await page.__triliumHostApi.kit.writeClipboard({ kind: 'text', text: 'hello' });
            } catch (error) {
                assert.equal(error instanceof TypeError, false,
                    'reading `window.__kitProxy.call` on an absent proxy is exactly the TypeError this ' +
                    'must not produce; got: ' + error.message);
                assert.fail('the glue threw ' + error + ' instead of answering E_UNAVAILABLE');
            }
            assert.equal(typeof answer, 'object');
            assert.match(answer.error, /^E_UNAVAILABLE: /,
                'a page with no native kit must be told so by name, not left with an undefined promise');
        });
    }
    // And with no window at all - the Node-side shape of the same branch.
    assert.equal('window' in globalThis, false, 'precondition: no window is up');
    const kit = await loadKit();
    const answer = await kit.install();
    assert.equal(answer, null, 'install() with no page answers null and changes nothing');
});

// ---------------------------------------------------------------------------
// DoD 2 - one delivery point, and this script only adds its own kind to it
// ---------------------------------------------------------------------------

test('DoD 2: install() adds "kit" to the handlers and to the api object, and creates neither global', async () => {
    const { host } = fakeProxy(null);
    const page = { __kitProxy: host };
    const core = await import(pathToFileURL(corePath).href);

    await withPage(page, async () => {
        const http = await import(pathToFileURL(httpPath).href);
        http.install();
        const deliverPoint = page.__triliumHostDeliver;
        const api = page.__triliumHostApi;
        const kit = await loadKit();
        kit.install();

        assert.equal(page.__triliumHostDeliver, deliverPoint,
            'the shared delivery point must stay the same function: nobody may reassign it (B0.2)');
        assert.equal(page.__triliumHostApi, api, 'and the api object must stay the same object');
        assert.equal(typeof api.http, 'function', 'the HTTP transport that was there first must survive');
        assert.equal(typeof api.kit.writeClipboard, 'function', 'the kit transport is appended beside it');
        // The narrowing, asserted rather than assumed. `api.kit.readClipboard` was a real property
        // here until T-28; the page-side glue has to stop OFFERING the method, not merely stop
        // answering it - a glue that still offers it hands the page a promise nothing will settle.
        assert.equal(typeof api.kit.readClipboard, 'undefined',
            'the glue may not keep offering readClipboard: the user decided this app does not read the clipboard');
        assert.equal('readClipboard' in api.kit, false,
            'and it must not be present-but-undefined either: a page feature-detecting the property ' +
            'would still believe the capability exists');
        assert.deepEqual(Object.keys(api.kit).sort(),
            ['pickImage', 'share', 'writeClipboard'],
            'the three remaining methods, and nothing else on the page-side transport');
        assert.equal(typeof core.registered('kit'), 'function',
            'the "kit" handler must be registered through 10-host-core\'s register(), which is how the ' +
            'shared delivery point finds it');
        assert.equal(core.registered('http') !== core.registered('kit'), true,
            'the two kinds keep two handlers: one map entry each, not one handler for both');
    });
});

test('DoD 2: a delivery for a kit id goes to the kit handler and never to the HTTP one', async () => {
    const { calls, host } = fakeProxy(null);
    const page = { __kitProxy: host };

    await withPage(page, async () => {
        await installPage(page);
        const kitOpen = page.__triliumHostApi.kit.writeClipboard({ kind: 'text', text: 'for kit' });
        // The HTTP channel has nothing in flight; a kit id must not be handed to it, and vice versa.
        page.__triliumHostDeliver(calls[0].id, '{"kind":"text","text":"for kit"}');
        assert.deepEqual(await kitOpen, { kind: 'text', text: 'for kit' });
    });
});

// ---------------------------------------------------------------------------
// Contract - the base64 helper the page uses before it holds an image
// ---------------------------------------------------------------------------

test('contract: base64ToBlob gives a Blob whose size is the decoded length', async () => {
    const kit = await loadKit();
    // "AAEC" is three bytes: 0x00 0x01 0x02.
    const blob = kit.base64ToBlob('AAEC', 'image/png');
    assert.equal(blob instanceof Blob, true, 'the page needs a Blob, not a string it keeps in memory');
    assert.equal(blob.size, 3);
    assert.equal(blob.type, 'image/png');
    assert.deepEqual([...new Uint8Array(await blob.arrayBuffer())], [0, 1, 2], 'the bytes must be the image');
    assert.equal(kit.base64ToBlob('', 'image/png').size, 0, 'an empty payload is an empty Blob, not a throw');
});

// ---------------------------------------------------------------------------
// Ownership, as the source states it
// ---------------------------------------------------------------------------

/** `window.__x = ...` and friends - the shapes that CREATE or REPLACE a page global. */
function assignmentTo(name) {
    return new RegExp('(?:window|globalThis|self)\\s*(?:\\.\\s*' + name + '|\\[\\s*[\'"]' + name +
        '[\'"]\\s*\\])\\s*=(?!=)');
}

test('DoD 2 / DoD 11: the glue never reassigns the delivery point and names it only to read it', () => {
    assert.ok(existsSync(kitPath), 'the kit glue is missing: ' + kitPath);
    const source = readFileSync(kitPath, 'utf8');
    const code = source
        .replace(/\/\*[\s\S]*?\*\//g, ' ')
        .replace(/(^|[^:\\])\/\/.*$/gm, '$1');

    assert.equal(assignmentTo('__triliumHostDeliver').test(code), false,
        '40-bridge-kit.js must not assign window.__triliumHostDeliver: that global is 30-bridge-http.js\'s ' +
        'single delivery point, and a page-side replacement would answer both channels from one script');
    assert.equal(/\btriliumRequestBridge\b/.test(code), false,
        'naming triliumRequestBridge in code ends the service worker that answers the local API (ADR 0006 v4)');
    assert.equal(assignmentTo('__kitProxy').test(code), false,
        '__kitProxy is the host\'s object: a page-side copy would be a fake native channel');
});
