// QA case T-09b-05 (M3 round, independent of the engineer's `qa/T-09/host-http.test.mjs`).
// Traceability: **T-09 DoD item 4** — "**未知 id 忽略**：`http-999` → 只记一行 `[HOSTDELIVER] unknown id
//   http-999`，不抛、不 resolve"; contract basis `web-network.md` Rules 3 (「未知 id 忽略并记一行，宿主不建
//   队列」) and Rules `web` ④.
//
// What this proves, in one line: an answer for an id nobody is waiting for writes one log line, settles
// nobody, starts nothing, and throws nothing — including when the id belongs to another channel
// (`kit-…`) or to no channel at all.
//
// Why the ignore has to be tested and not just read: this is reachable on every navigation. The page a
// request was made from is replaced, the host finishes the request anyway and injects the answer, and
// if that answer were handed to whatever request happens to be next in the queue, two different
// requests would get each other's bodies — a note's page of changes applied to the wrong sync id. The
// "one log line" half matters for the same reason the code exists: the next person reads `hilog` to
// find out why an answer went nowhere.
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { deliver, http, install } from '../../compatibility/overlay/standalone/30-bridge-http.js';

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

/** Runs `body` with `console.info` collecting lines, and gives them back. */
async function logging(body) {
    const lines = [];
    const original = console.info;
    console.info = (...parts) => { lines.push(parts.map(String).join(' ')); };
    try {
        await body();
    } finally {
        console.info = original;
    }
    return lines;
}

/** Whether an already-pending promise is still pending, without waiting on a timer. */
async function isPending(promise) {
    const marker = Symbol('pending');
    return (await Promise.race([promise.then(() => 'settled', () => 'rejected'), Promise.resolve(marker)])) === marker;
}

test('T-09 DoD 4: an unknown http id logs one line, settles nobody, throws nothing', async () => {
    const host = pageWithHost();
    try {
        const settled = http({ method: 'GET', url: 'https://notes.example.test/real', headers: {} });
        const liveId = host.calls[0].id;

        const lines = await logging(() => {
            // The id of a request whose page a navigation has replaced. `http-999` is DoD 4's own name.
            globalThis.window.__triliumHostDeliver('http-999', '{"status":200,"headers":{},"data":{"wrong":true}}');
        });

        assert.deepEqual(lines, ['[HOSTDELIVER] unknown id http-999'],
            'exactly one line, in the shape `hilog` is grepped for: ' + JSON.stringify(lines));
        assert.equal(await isPending(settled), true,
            'and the live request is still waiting: an answer for somebody else may never settle it');

        globalThis.window.__triliumHostDeliver(liveId, '{"status":200,"headers":{},"data":{"which":"real"}}');
        assert.deepEqual((await settled).data, { which: 'real' }, 'the real answer still reaches the real caller');
    } finally {
        delete globalThis.window;
    }
});

test('T-09 DoD 4: a stale answer after its own request already settled is ignored too', async () => {
    const host = pageWithHost();
    try {
        const settled = http({ method: 'GET', url: 'https://notes.example.test/once', headers: {} });
        const id = host.calls[0].id;
        globalThis.window.__triliumHostDeliver(id, '{"status":200,"headers":{},"data":{"first":true}}');
        assert.deepEqual((await settled).data, { first: true });

        const lines = await logging(() => {
            globalThis.window.__triliumHostDeliver(id, '{"status":500,"headers":{},"data":{"second":true}}');
        });
        assert.deepEqual(lines, ['[HOSTDELIVER] unknown id ' + id],
            'a second answer for one id is a log line, not a second delivery: ' + JSON.stringify(lines));
        assert.equal(host.calls.length, 1, 'and it certainly is not re-sent to the host');
    } finally {
        delete globalThis.window;
    }
});

test('T-09 DoD 4: an id from another channel is not handled here and is not thrown at', async () => {
    const host = pageWithHost();
    try {
        const lines = await logging(() => {
            // `kit-` belongs to M4's channel (web-network.md B0.2 v5). Today nobody registered it, so it
            // must be one line and a discard — not a TypeError out of injected script.
            deliver('kit-7', '{"ok":true}');
            deliver('http', '{"ok":true}');
            deliver('', '{"ok":true}');
        });
        assert.deepEqual(lines, [
            '[HOSTDELIVER] unknown id kit-7',
            '[HOSTDELIVER] unknown id http',
            '[HOSTDELIVER] unknown id '
        ], 'each unclaimed id is its own line: ' + JSON.stringify(lines));
        assert.equal(host.calls.length, 0, 'and none of them caused a request');
    } finally {
        delete globalThis.window;
    }
});

test('T-09 DoD 4: an unknown id during an in-flight request does not disturb the queue', async () => {
    const host = pageWithHost();
    try {
        const first = http({ method: 'GET', url: 'https://notes.example.test/1', headers: {} });
        const second = http({ method: 'GET', url: 'https://notes.example.test/2', headers: {} });
        await logging(() => {
            globalThis.window.__triliumHostDeliver('http-424242', '{"status":200,"headers":{},"data":{"stray":true}}');
            globalThis.window.__triliumHostDeliver('http-0', '{"error":"E_NETWORK: down"}');
        });
        globalThis.window.__triliumHostDeliver(host.calls[1].id, '{"status":200,"headers":{},"data":{"n":2}}');
        globalThis.window.__triliumHostDeliver(host.calls[0].id, '{"status":200,"headers":{},"data":{"n":1}}');
        assert.deepEqual((await first).data, { n: 1 });
        assert.deepEqual((await second).data, { n: 2 });
    } finally {
        delete globalThis.window;
    }
});
