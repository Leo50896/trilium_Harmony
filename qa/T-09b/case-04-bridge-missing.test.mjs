// QA case T-09b-04 (M3 round, independent of the engineer's `qa/T-09/host-http.test.mjs`).
// Traceability: **T-09 DoD item 10** — "桥缺失不抛 TypeError（回 `E_UNAVAILABLE`）"; contract basis
//   `web-network.md` §B3 (a failure is a named value, never an exception out of the transport) and the
//   caller-side rule in `web-network.md` Rules `web` ④.
//
// What this proves, in one line: on a page with no host at all — no `window`, no `__triliumHost`, a
// host whose `httpRequest` was never installed, or one whose `httpRequest` is not a function — asking
// for a request gives back a *resolved* answer named `E_UNAVAILABLE`, and never a `TypeError` about
// reading a property of undefined.
//
// Why a TypeError is the wrong failure even though it "works": `registerJavaScriptProxy` only reaches a
// page that loads after it, so this state is reachable at every cold start where the page beat the
// host. Upstream's relay turns whatever comes out into the worker's error field; a TypeError's message
// is "Cannot read properties of undefined (reading 'httpRequest')", which the engine cannot name, cannot
// show, and cannot retry on. The named answer is what makes the settings page's error readable (T-10
// DoD 4) instead of a white screen.
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { http, install } from '../../compatibility/overlay/standalone/30-bridge-http.js';

/** Runs one request on a page this function builds, and returns `{settled, rejected}`. */
async function ask(setup) {
    const page = setup();
    if (page) {
        globalThis.window = page;
        install();
    } else {
        delete globalThis.window;
    }
    try {
        const promise = http({ method: 'GET', url: 'https://notes.example.test/api/sync/stats', headers: {} });
        let rejected = false;
        let answer = null;
        let reason = null;
        try {
            answer = await promise;
        } catch (error) {
            rejected = true;
            reason = error;
        }
        return { answer, rejected, reason };
    } finally {
        delete globalThis.window;
    }
}

test('T-09 DoD 10: no `window.__triliumHost` at all -> E_UNAVAILABLE, resolved', async () => {
    const { answer, rejected, reason } = await ask(() => ({}));
    assert.equal(rejected, false,
        'the transport may not reject: it has no host to reject for. Reason given: ' +
        (reason && reason.message));
    assert.equal(typeof answer.error, 'string', 'the answer names the failure: ' + JSON.stringify(answer));
    assert.match(answer.error, /^E_UNAVAILABLE: /,
        'the one name for "there is no native transport here": ' + JSON.stringify(answer.error));
});

test('T-09 DoD 10: a host object with no `httpRequest` is the same named answer', async () => {
    const { answer, rejected } = await ask(() => ({ __triliumHost: {} }));
    assert.equal(rejected, false);
    assert.match(String(answer.error), /^E_UNAVAILABLE: /);
});

test('T-09 DoD 10: `httpRequest` that is not a function is not called and is not a TypeError', async () => {
    // The shape a half-registered proxy has: the name exists because the attribute is in place, but the
    // method landed in `methodList` instead of `asyncMethodList`, or did not land at all.
    for (const notAFunction of ['httpRequest', 0, null, {}, []]) {
        const { answer, rejected } = await ask(() => ({ __triliumHost: { httpRequest: notAFunction } }));
        assert.equal(rejected, false,
            'httpRequest = ' + JSON.stringify(notAFunction) + ' must not throw out of the transport');
        assert.match(String(answer.error), /^E_UNAVAILABLE: /,
            'httpRequest = ' + JSON.stringify(notAFunction) + ' -> ' + JSON.stringify(answer.error));
    }
});

test('T-09 DoD 10: with no page at all the transport still answers', async () => {
    const { answer, rejected } = await ask(() => null);
    assert.equal(rejected, false,
        'under Node there is no window; the same guard is what keeps a cold page from throwing');
    assert.match(String(answer.error), /^E_UNAVAILABLE: /);
});

test('T-09 DoD 10: the answer says why, so the next reader does not have to guess', async () => {
    const { answer } = await ask(() => ({}));
    const detail = String(answer.error).slice('E_UNAVAILABLE: '.length);
    assert.ok(detail.length > 20,
        'the detail is a sentence, not a word: the settings page prints it (T-10 DoD 4) and a bare code ' +
        'is not "一句人话": ' + JSON.stringify(detail));
    assert.equal(detail.toLowerCase().includes('httprequest'), true,
        'and it names the object that is missing, so the grep for it has somewhere to start: ' +
        JSON.stringify(detail));
});

test('T-09 DoD 10: the missing-host answer does not leave a request parked', async () => {
    // The pending map is the one piece of state a missing bridge could leak into: a parked entry is a
    // promise that never settles and an id the host may later answer into nothing.
    const page = {};
    globalThis.window = page;
    try {
        install();
        const first = await http({ method: 'GET', url: 'https://notes.example.test/a', headers: {} });
        assert.match(String(first.error), /^E_UNAVAILABLE: /);
        // Install a working host afterwards: the next request must go to it, which it only does if the
        // first one really settled instead of parking.
        const calls = [];
        page.__triliumHost = { httpRequest(id, text) { calls.push({ id, text }); return 0; } };
        const second = http({ method: 'GET', url: 'https://notes.example.test/b', headers: {} });
        assert.equal(calls.length, 1, 'the page recovers as soon as the host appears');
        globalThis.window.__triliumHostDeliver(calls[0].id, '{"status":200,"headers":{},"data":{}}');
        assert.equal((await second).status, 200);
    } finally {
        delete globalThis.window;
    }
});
