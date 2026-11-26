// QA case T-09b-02 (M3 round, independent of the engineer's `qa/T-09/host-http.test.mjs`).
// Traceability: **T-09 DoD item 7** — "错误转换（回投 `{"error":…}` → 具名 `Error` → `HTTP_RESPONSE`）";
//   the three steps are named in `web-network.md` §B3 and its Rules, and the last step in upstream
//   `apps/standalone/src/local-bridge.ts:609-616`, quoted below.
//
// What this proves, in one line: a failure answer from the host becomes a **rejected** promise whose
// reason is an `Error` carrying the host's own `"E_<CODE>: <detail>"` text, so that upstream's `.catch`
// turns it into `{type:"HTTP_RESPONSE", id, error: <a string>}` — and every one of B3's six names
// survives the trip.
//
// Why "rejected", and not "raised": B3's whole shape exists so that `HTTP_RESPONSE` carries an `error`
// *string*. Returning the `{error: …}` object instead would resolve here and fail there, where the
// worker reads a response with no `status` and no `headers` — a sync run that stops with no reason it
// can print. The relay below is the caller written from upstream's own lines, so the case measures the
// shape the engine really consumes.
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { http, install } from '../../compatibility/overlay/standalone/30-bridge-http.js';

/** B3's six names (`web-network.md` §B3). */
const B3_CODES = ['E_UNSUPPORTED_SCHEME', 'E_INVALID_REQUEST', 'E_NETWORK', 'E_TIMEOUT', 'E_TOO_LARGE', 'E_INTERNAL'];

function fakeHost() {
    const calls = [];
    return {
        calls,
        httpRequest(requestId, requestJson) {
            calls.push({ id: requestId, text: requestJson });
            return 0;
        }
    };
}

function pageWithHost() {
    const page = {};
    globalThis.window = page;
    install();
    const host = fakeHost();
    page.__triliumHost = host;
    return host;
}

/**
 * Upstream's relay (`local-bridge.ts:599-616`), copied from there: the glue's rejection is what it
 * catches, and the shape below is what the worker then reads.
 */
async function throughUpstreamRelay(promise) {
    try {
        return { type: 'HTTP_RESPONSE', id: 'x', response: await promise };
    } catch (error) {
        return { type: 'HTTP_RESPONSE', id: 'x', error: error.message };
    }
}

test('T-09 DoD 7: {"error": …} rejects with a named Error, so the worker gets a string', async () => {
    const host = pageWithHost();
    try {
        const settled = http({ method: 'GET', url: 'https://notes.example.test/api/sync/stats', headers: {} });
        globalThis.window.__triliumHostDeliver(host.calls[0].id, '{"error":"E_NETWORK: down"}');

        // Measured through upstream's own relay: this is where the shape is consumed.
        const relayed = await throughUpstreamRelay(settled);
        assert.equal(relayed.type, 'HTTP_RESPONSE');
        assert.equal(relayed.response, undefined,
            'a failure may not also look like a response: ' + JSON.stringify(relayed));
        assert.equal(typeof relayed.error, 'string',
            'the worker reads `error` as a string and hands it to its own error name lookup: ' +
            JSON.stringify(relayed.error));
        assert.equal(relayed.error, 'E_NETWORK: down',
            'the host\'s own text is the message — not "undefined", not "[object Object]"');

        // And the reason itself, because `Error` is what upstream logs.
        const second = http({ method: 'GET', url: 'https://notes.example.test/api/sync/stats', headers: {} });
        globalThis.window.__triliumHostDeliver(host.calls[1].id, '{"error":"E_TIMEOUT: 120 s"}');
        const reason = await second.then(() => null, (error) => error);
        assert.ok(reason instanceof Error,
            'the reason has to be an Error: upstream logs `error.message`, and a bare object has none');
        assert.equal(reason.message, 'E_TIMEOUT: 120 s');
    } finally {
        delete globalThis.window;
    }
});

test('T-09 DoD 7: all six B3 names survive the trip, prefix and detail intact', async () => {
    const host = pageWithHost();
    try {
        for (const code of B3_CODES) {
            const settled = http({ method: 'POST', url: 'https://notes.example.test/x', headers: {} });
            const id = host.calls[host.calls.length - 1].id;
            globalThis.window.__triliumHostDeliver(id, JSON.stringify({ error: code + ': something went wrong' }));

            const relayed = await throughUpstreamRelay(settled);
            assert.equal(relayed.error, code + ': something went wrong',
                code + ' must reach the worker as a string in `error`. What reached it is ' +
                JSON.stringify(relayed.response === undefined ? relayed.error : relayed.response));
            assert.equal(relayed.response, undefined,
                'and a failure may not also look like a response: ' + JSON.stringify(relayed));
        }
    } finally {
        delete globalThis.window;
    }
});

test('T-09 DoD 7: a 4xx is a response, never an error', async () => {
    // The line B3 draws: 4xx/5xx are normal `status` values. T-24's login answers 200 and the next
    // request answers 401 — that 401 has to arrive as `{status:401, …}`, or the engine sees a network
    // failure where the server gave it an answer it could act on.
    const host = pageWithHost();
    try {
        const settled = http({ method: 'GET', url: 'https://notes.example.test/api/sync/changed', headers: {} });
        globalThis.window.__triliumHostDeliver(host.calls[0].id,
            '{"status":401,"headers":{"content-type":"application/json"},"data":{"code":"LOGGED_IN_SESSION_NOT_FOUND"}}');
        const answer = await settled;
        assert.equal(answer.status, 401);
        assert.equal(answer.data.code, 'LOGGED_IN_SESSION_NOT_FOUND');
    } finally {
        delete globalThis.window;
    }
});

test('T-09 DoD 7: an answer that is not text, and one that is not JSON, are named failures', async () => {
    const host = pageWithHost();
    try {
        const notText = http({ method: 'GET', url: 'https://notes.example.test/a', headers: {} });
        globalThis.window.__triliumHostDeliver(host.calls[0].id, { status: 200 });
        const reasonA = await notText.then(() => null, (error) => error);
        assert.ok(reasonA instanceof Error, 'a non-text answer rejects with an Error, not a TypeError');
        assert.match(reasonA.message, /^E_INTERNAL: /, 'and with a B3 name in front: ' + reasonA.message);

        const badJson = http({ method: 'GET', url: 'https://notes.example.test/b', headers: {} });
        globalThis.window.__triliumHostDeliver(host.calls[1].id, 'not json at all');
        const reasonB = await badJson.then(() => null, (error) => error);
        assert.ok(reasonB instanceof Error);
        assert.match(reasonB.message, /^E_INTERNAL: /, 'a truncated injection is E_INTERNAL: ' + reasonB.message);
    } finally {
        delete globalThis.window;
    }
});
