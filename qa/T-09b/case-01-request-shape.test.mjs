// QA case T-09b-01 (M3 round, independent of the engineer's `qa/T-09/host-http.test.mjs`).
// Traceability: **T-09 DoD item 6** — "请求形状一一对应（`responseType` 缺省补 `"text"`）"; the two shapes
//   are B1 (request) and B2 (response) of `docs/design/api/web-network.md` 通道 B.
//
// What this proves, in one line: every B1 field the engine writes arrives at the host proxy with the
// same name and the same value and no field of its own, and every B2 field the host answers with
// arrives at the engine with the same name and the same value.
//
// Why field by field and not "it resolved": upstream's `NativeHttpHandler` (local-bridge.ts:441-461)
// takes an object in and gives an object out, and the glue's only job is to be a faithful pipe between
// that object and the string the proxy takes. A pipe that renames one field, or that adds a sixth one,
// produces a request the server answers differently — and a sync engine that then decides the change
// was already pushed. The body assertion is the sharpest of them: a second `JSON.stringify` hands the
// server a quoted string instead of the document, and the note arrives mangled with no error anywhere.
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { http, install } from '../../compatibility/overlay/standalone/30-bridge-http.js';

/**
 * A stand-in for `window.__triliumHost` — the object `Index.ets`'s `.javaScriptProxy({ name:
 * '__triliumHost' })` puts on the page. It records the text the glue hands over and answers by calling
 * the shared delivery point, which is what `HostRuntime.ets` does through `runJavaScriptExt`. The
 * return value is `0` on purpose: that is what ArkWeb really hands an async proxy method, and the
 * glue must not read it.
 */
function fakeHost() {
    const calls = [];
    return {
        calls,
        httpRequest(requestId, requestJson) {
            calls.push({ id: requestId, text: requestJson });
            return 0;
        },
        answer(id, text) {
            globalThis.window.__triliumHostDeliver(id, text);
        }
    };
}

/** Installs the glue on a fresh page object and returns the fake host. */
function pageWithHost() {
    const page = {};
    globalThis.window = page;
    const api = install();
    assert.ok(api && typeof api.http === 'function',
        'install() must put `http` on window.__triliumHostApi — upstream hands exactly that field to ' +
        'registerNativeHttpHandler');
    const host = fakeHost();
    page.__triliumHost = host;
    return host;
}

function noPage() {
    delete globalThis.window;
}

test('T-09 DoD 6: the five B1 fields reach the proxy one for one', async () => {
    const host = pageWithHost();
    try {
        const request = {
            method: 'POST',
            url: 'https://notes.example.test/api/sync/now',
            headers: {
                'Content-Type': 'application/json',
                Cookie: 'trilium.sid=abc; _csrf=xyz',
                'trilium-cred': 'c2VjcmV0',
                'trilium-totp': '123456'
            },
            body: '{"lastSyncedPush":42}'
        };
        const settled = http(request);
        assert.equal(host.calls.length, 1, 'one request is one proxy call');
        const sent = JSON.parse(host.calls[0].text);
        assert.deepEqual(Object.keys(sent).sort(), ['body', 'headers', 'method', 'responseType', 'url'],
            'B1 has five fields and the glue adds none: ' + JSON.stringify(Object.keys(sent)));
        assert.equal(sent.method, request.method);
        assert.equal(sent.url, request.url);
        assert.deepEqual(sent.headers, request.headers,
            'the identity headers the engine sets (`Cookie`, `trilium-cred`, `trilium-totp`) travel ' +
            'unchanged — they are the only identity this request has');
        assert.equal(sent.body, '{"lastSyncedPush":42}',
            'the body is the engine\'s own serialised text, byte for byte — no second JSON.stringify');
        assert.equal(sent.responseType, 'text', 'B1\'s documented default when the engine left it out');

        host.answer(host.calls[0].id, '{"status":200,"headers":{"content-type":"application/json"},"data":{"success":true}}');
        const answer = await settled;
        assert.equal(answer.status, 200);
        assert.deepEqual(answer.data, { success: true },
            'a JSON answer reaches the engine already parsed, not as a string it has to parse again');
        assert.equal(answer.headers['content-type'], 'application/json');
    } finally {
        noPage();
    }
});

test('T-09 DoD 6: a GET with no body is not given one', async () => {
    const host = pageWithHost();
    try {
        const settled = http({ method: 'GET', url: 'https://notes.example.test/api/sync/changed', headers: {} });
        const sent = JSON.parse(host.calls[0].text);
        assert.equal('body' in sent, false,
            'B1 makes `body` optional and an invented `""` would put a body on a GET: ' +
            JSON.stringify(sent));
        host.answer(host.calls[0].id, '{"status":200,"headers":{},"body":""}');
        assert.equal((await settled).status, 200);
    } finally {
        noPage();
    }
});

test('T-09 DoD 6: `responseType: "arraybuffer"` is passed through as asked', async () => {
    const host = pageWithHost();
    try {
        const settled = http({
            method: 'GET',
            url: 'https://notes.example.test/api/attachments/a1/image',
            headers: {},
            responseType: 'arraybuffer'
        });
        assert.equal(JSON.parse(host.calls[0].text).responseType, 'arraybuffer');
        host.answer(host.calls[0].id, '{"status":200,"headers":{},"body":"iVBORw0KGgo="}');
        const answer = await settled;
        assert.equal(answer.body, 'iVBORw0KGgo=', 'the base64 body arrives as `body`, with no `data`');
        assert.equal('data' in answer, false);
    } finally {
        noPage();
    }
});

test('T-09 DoD 6: the B2 answer is not reshaped on the way to the engine', async () => {
    const host = pageWithHost();
    try {
        const settled = http({ method: 'GET', url: 'https://notes.example.test/api/sync/stats', headers: {} });
        const b2 = '{"status":401,"headers":{"content-type":"application/json","set-cookie":"trilium.sid=abc"},"data":{"code":"LOGGED_IN_SESSION_NOT_FOUND"}}';
        host.answer(host.calls[0].id, b2);
        assert.deepEqual(await settled, JSON.parse(b2),
            'every B2 field — including a 401 and its set-cookie — arrives exactly as the host wrote it; ' +
            'a 4xx is a normal answer and may not be turned into a failure here');
    } finally {
        noPage();
    }
});

test('T-09 DoD 6: a request the engine sends twice is two requests, each with its own id', async () => {
    const host = pageWithHost();
    try {
        const first = http({ method: 'GET', url: 'https://notes.example.test/a', headers: {} });
        const second = http({ method: 'GET', url: 'https://notes.example.test/b', headers: {} });
        assert.equal(host.calls.length, 2);
        assert.notEqual(host.calls[0].id, host.calls[1].id,
            'two requests in flight need two ids, or the first answer settles the wrong one');
        host.answer(host.calls[1].id, '{"status":200,"headers":{},"data":{"which":"b"}}');
        host.answer(host.calls[0].id, '{"status":200,"headers":{},"data":{"which":"a"}}');
        assert.deepEqual((await first).data, { which: 'a' }, 'answers settle by id, not by arrival order');
        assert.deepEqual((await second).data, { which: 'b' });
    } finally {
        noPage();
    }
});
