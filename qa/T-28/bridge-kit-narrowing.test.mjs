// Unit case T-28 - the page glue after the M4 security review:
// `compatibility/overlay/standalone/40-bridge-kit.js`.
//
// Two changes are measured here, both on the caller side of the channel:
//
//   - `kit.readClipboard` is gone. The user decided the app does not read the clipboard; a glue that
//     still offers the method would hand every note's script a name that answers a host-side refusal,
//     and would keep a capability alive that nobody decided to keep.
//   - the `pending` table is bounded. Every call parks its `resolve`/`reject` under an id and waits for
//     the host to call back; a call the host never answers (an injection that failed on its side, a
//     page that navigated) parked for the life of the page and was never released. A full table now
//     settles its oldest call with a named failure and drops the entry.
//
// The module is imported under Node exactly as `qa/T-12/kit-client.test.mjs` imports it: `install()`
// changes nothing without a `window`, and each case puts a stand-in window up for the length of its
// body.
//
// The tables shrank once more after this file was written: task T-01 removed `authenticate` with the
// biometric lock (2026-11-25), so the lists asserted below are three names, not four. A count written
// as a fact has to follow the table, or the title starts claiming something the body no longer checks.
//
// Red first: when this case was written `kit.readClipboard` was a real property and `MAX_PENDING` did
// not exist, so the two cases below reported exactly those two facts.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, '..', '..');
const kitPath = join(repoRoot, 'compatibility', 'overlay', 'standalone', '40-bridge-kit.js');

let glue = null;

/** The glue, imported once. Importing it must not touch a page (that is T-12's own case). */
async function loadGlue() {
    if (glue === null) {
        glue = await import(pathToFileURL(kitPath).href);
    }
    return glue;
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

/**
 * A `__kitProxy` whose `call` is accepted and never answered.
 *
 * That is the one host behaviour this case needs: the contract says an injection that fails is logged
 * and dropped (Rules 6), so the page never hears about that call at all. `calls` records the ids the
 * glue chose, which is the only way a case can name the call it wants to settle.
 */
function silentProxy(calls = []) {
    return {
        calls,
        call(method, requestId) {
            calls.push({ method, id: requestId });
            return 0;      // what ArkWeb really returns for an async proxy method (§Style)
        }
    };
}

/** One macrotask, so a settled promise's callbacks have run. */
function settle() {
    return new Promise((done) => setImmediate(done));
}

// ---------------------------------------------------------------------------
// §1 of the task - the glue offers no read
// ---------------------------------------------------------------------------

test('T-28 §1: the glue carries no readClipboard method', async () => {
    const overlay = await loadGlue();
    assert.equal('readClipboard' in overlay.kit, false,
        'a method the host refuses must not be offered on the page: it would look like a capability ' +
        'that exists and only fails later');
    assert.equal(overlay.METHODS.includes('readClipboard'), false,
        'the method list a consumer reads must agree with the transport');
    assert.deepEqual([...overlay.METHODS].sort(), ['pickImage', 'share', 'writeClipboard'],
        'three methods, the same three the host dispatches: C2 `readClipboard` went with T-28 and C5 ' +
        '`authenticate` with T-01, and the list a consumer reads has to say so');
});

test('T-28 §1: the three remaining methods are still real, findable properties', async () => {
    const overlay = await loadGlue();
    for (const method of ['pickImage', 'writeClipboard', 'share']) {
        assert.equal(typeof overlay.kit[method], 'function', method + ' must stay a callable property');
    }
});

// ---------------------------------------------------------------------------
// §4 of the task - the pending table is bounded
// ---------------------------------------------------------------------------

test('T-28 §4: the parked-call table has a ceiling the page can name', async () => {
    const overlay = await loadGlue();
    assert.equal(typeof overlay.MAX_PENDING, 'number',
        'the ceiling has to be a number the page side owns, so this case can drive it and a reader can ' +
        'see it');
    assert.ok(overlay.MAX_PENDING >= 32 && overlay.MAX_PENDING <= 4096,
        'a sane ceiling (calls, not megabytes), got: ' + overlay.MAX_PENDING);
});

test('T-28 §4: a call the host never answers is released once the table is full', async () => {
    const overlay = await loadGlue();
    const page = { __kitProxy: silentProxy() };
    const settled = [];

    await withPage(page, async () => {
        const parked = [];
        // One call past the ceiling: the oldest one has to be the one that is released.
        for (let index = 0; index <= overlay.MAX_PENDING; index++) {
            // `catch` on every one of them: the others stay parked, and an unhandled rejection here
            // would fail the whole run for the wrong reason.
            parked.push(overlay.kit.pickImage({ source: 'camera' })
                .then(() => settled.push('resolved'), (error) => settled.push(error.message)));
        }
        await Promise.race([Promise.all(parked), settle()]);
    });

    assert.equal(settled.length, 1,
        'exactly one call is released when the table fills: ' + JSON.stringify(settled));
    assert.match(settled[0], /^E_INTERNAL: /,
        'and it is released with a named failure, not left hanging and not silently resolved: ' +
        settled[0]);
});

test('T-28 §4: a delivered answer still settles its own call, so the ceiling changes nothing else', async () => {
    const overlay = await loadGlue();
    const calls = [];
    const page = { __kitProxy: silentProxy(calls) };

    const answer = await withPage(page, async () => {
        const open = overlay.kit.writeClipboard({ kind: 'text', text: 'hello' });
        assert.equal(calls.length, 1, 'the call reached the proxy once');
        assert.equal(calls[0].method, 'writeClipboard', 'with the method name as its first argument');
        overlay.deliverKit(calls[0].id, '{"ok":true}');
        return await open;
    });

    assert.deepEqual(answer, { ok: true }, 'a delivered answer is still what the promise resolves to');
});
