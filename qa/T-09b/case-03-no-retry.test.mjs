// QA case T-09b-03 (M3 round).
// Traceability: **T-09 DoD item 9** — "**没有重试**（两次调用 = 两次原生调用）"; contract basis
//   `web-network.md` Rules 2 (「注入失败只记日志并丢弃、不许重试」) and 通道 B 通道说明中的 "No retry,
//   ever"（推送给同步服务器不是幂等的）.
//
// What this proves, in one line: N calls from the engine produce exactly N proxy calls — no more after a
// failure, no more after an answer, no more after a while, and no retry of a request that is still in
// flight.
//
// Why a retry here is worse than a missing feature: the sync engine already has its own retry policy,
// and a second `POST /api/sync/changed` from the page applies the same change twice. Nothing on either
// side notices: both calls succeed, the server has two rows, and the user's note list grows a
// duplicate. That is why this is counted rather than inspected.
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { http, install } from '../../compatibility/overlay/standalone/30-bridge-http.js';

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

test('T-09 DoD 9: two calls are two native calls, and nothing else', async () => {
    const host = pageWithHost();
    try {
        const first = http({ method: 'POST', url: 'https://notes.example.test/api/sync/changed', headers: {}, body: '[]' });
        const second = http({ method: 'POST', url: 'https://notes.example.test/api/sync/changed', headers: {}, body: '[]' });
        assert.equal(host.calls.length, 2, 'the engine asked twice, so the wire sees two calls');

        globalThis.window.__triliumHostDeliver(host.calls[0].id, '{"status":200,"headers":{},"data":[]}');
        await first;
        assert.equal(host.calls.length, 2, 'an answer may not start another call');

        globalThis.window.__triliumHostDeliver(host.calls[1].id, '{"status":200,"headers":{},"data":[]}');
        await second;
        assert.equal(host.calls.length, 2, 'and settling the last one may not either');
    } finally {
        delete globalThis.window;
    }
});

test('T-09 DoD 9: a failed request is not retried', async () => {
    const host = pageWithHost();
    try {
        const settled = http({ method: 'POST', url: 'https://notes.example.test/api/sync/changed', headers: {}, body: '[]' });
        globalThis.window.__triliumHostDeliver(host.calls[0].id, '{"error":"E_NETWORK: down"}');
        const reason = await settled.then(() => null, (error) => error);
        assert.ok(reason instanceof Error, 'the failure arrives as a named Error');

        assert.equal(host.calls.length, 1,
            'one engine call, one wire call — the engine owns the retry policy, and a second push of ' +
            'the same change would be applied twice: ' + JSON.stringify(host.calls.map((call) => call.id)));
    } finally {
        delete globalThis.window;
    }
});

test('T-09 DoD 9: a request still waiting is not re-sent while time passes', async () => {
    const host = pageWithHost();
    try {
        http({ method: 'GET', url: 'https://notes.example.test/slow', headers: {} });
        assert.equal(host.calls.length, 1);
        // The clock, not a timer: any retry would be a `setTimeout` inside the glue, and the only thing
        // this case can observe without one is that the count does not move. 60 ms is long enough for a
        // microtask- or timeout-based re-send to have happened on any machine that runs this suite.
        await new Promise((done) => setTimeout(done, 60));
        assert.equal(host.calls.length, 1,
            'a request in flight is sent once. B3 has no "retrying" state for a reason: the answer that ' +
            'took long is still the answer');
    } finally {
        delete globalThis.window;
    }
});

test('T-09 DoD 9: the id is fresh per call, so a retry could not be mistaken for the same request', () => {
    const host = pageWithHost();
    try {
        const ids = new Set();
        for (let index = 0; index < 5; index++) {
            http({ method: 'GET', url: 'https://notes.example.test/n' + index, headers: {} });
            ids.add(host.calls[host.calls.length - 1].id);
        }
        assert.equal(host.calls.length, 5);
        assert.equal(ids.size, 5,
            'five requests need five ids; a reused id delivers one answer to two callers and leaves the ' +
            'other waiting for good: ' + JSON.stringify([...ids]));
    } finally {
        delete globalThis.window;
    }
});
