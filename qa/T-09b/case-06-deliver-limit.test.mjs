// QA case T-09b-06 (M3 round; the ceiling re-pointed at 16 MB by T-43 / contract v9).
// Traceability: **T-09 DoD item 6/7 as the 16 MB ceiling forces them** — the contract's Rules ①
//   v9 (「注入上限：单次回投文本 ≤ **16 MB**（`16 * 1024 * 1024` 字符）；超过 → 不注入，
//   回投 `{"error":"E_TOO_LARGE: deliver <N> bytes"}`」)
//   and B3's `E_TOO_LARGE` line (「响应体超过 100 MB，或回投文本超过 **16 MB**（16 × 1024 × 1024 字符；
//   **不截断**、带实际长度）」). It is also the one place
//   T-08 DoD 4 (a big arraybuffer body travels as base64 in `body`) meets the page side.
//
// What this proves, in one line: an answer of exactly 16 MB still settles the request; one character more
// is refused by name with `E_TOO_LARGE`, is never parsed, and never reaches the engine as a truncated
// object — and the refusal settles only that one request.
//
// Why the boundary is asserted exactly, and not "a huge string is refused": the ceiling exists because
// injecting more than 16 MB of text into the page fails silently on the device. A limit written as `>=`
// refuses a legitimate 16 MB attachment page; a limit that is only asserted at 10× cannot tell the two
// apart. The value comes from the contract (v9: 8 MB → 16 MB, T-43), and the case prints both sides of it.
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { http, install } from '../../compatibility/overlay/standalone/30-bridge-http.js';

/** `web-network.md` v9 Rules ①: 单次回投文本 ≤ 16 MB (`16 * 1024 * 1024` 字符). */
const MAX_DELIVER_CHARS = 16 * 1024 * 1024;

/** B2 answer of exactly `total` characters, whose `body` carries the padding. */
function answerOfLength(total) {
    const head = '{"status":200,"headers":{},"body":"';
    const tail = '"}';
    const padding = total - head.length - tail.length;
    assert.ok(padding > 0, 'the fixture has to have room for its own body');
    return head + 'x'.repeat(padding) + tail;
}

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

test('T-09 DoD 6/7: an answer of exactly 16 MB is delivered, whole', async () => {
    const host = pageWithHost();
    try {
        const settled = http({ method: 'GET', url: 'https://notes.example.test/api/attachments/big', headers: {} });
        const text = answerOfLength(MAX_DELIVER_CHARS);
        assert.equal(text.length, MAX_DELIVER_CHARS, 'the fixture is the limit itself, not near it');
        globalThis.window.__triliumHostDeliver(host.calls[0].id, text);

        const answer = await settled;
        assert.equal(answer.status, 200);
        assert.equal(answer.body.length, MAX_DELIVER_CHARS - '{"status":200,"headers":{},"body":""}'.length,
            'the body is complete: a limit that also refused the boundary would cut the largest ' +
            'attachment page the sync engine pulls');
    } finally {
        delete globalThis.window;
    }
});

test('T-09 DoD 6/7: one character over the limit is E_TOO_LARGE and is not parsed', async () => {
    const host = pageWithHost();
    try {
        const settled = http({ method: 'GET', url: 'https://notes.example.test/api/attachments/big', headers: {} });
        const text = answerOfLength(MAX_DELIVER_CHARS + 1);
        globalThis.window.__triliumHostDeliver(host.calls[0].id, text);

        const reason = await settled.then(() => null, (error) => error);
        assert.ok(reason instanceof Error, 'the refusal is a named failure, not a resolved half-answer');
        assert.match(reason.message, /^E_TOO_LARGE: /,
            'the name B3 gives it, or the engine sees an unexplained stop: ' + reason.message);
        assert.equal(reason.message.includes(String(text.length)), true,
            'the contract\'s own wording carries the size (`deliver <N>`), so the log line says how far ' +
            'over it was: ' + reason.message);
    } finally {
        delete globalThis.window;
    }
});

test('T-09 DoD 6/7: an oversized answer settles only its own request', async () => {
    const host = pageWithHost();
    try {
        const big = http({ method: 'GET', url: 'https://notes.example.test/a', headers: {} });
        const small = http({ method: 'GET', url: 'https://notes.example.test/b', headers: {} });
        globalThis.window.__triliumHostDeliver(host.calls[0].id, answerOfLength(MAX_DELIVER_CHARS + 1));
        globalThis.window.__triliumHostDeliver(host.calls[1].id, '{"status":200,"headers":{},"data":{"ok":true}}');

        assert.match((await big.then(() => '', (error) => error.message)), /^E_TOO_LARGE: /);
        assert.deepEqual((await small).data, { ok: true },
            'the request beside it is untouched: a ceiling that also failed the next request would be ' +
            'a transport that stops after one big answer');
        assert.equal(host.calls.length, 2, 'and nothing was re-sent');
    } finally {
        delete globalThis.window;
    }
});

test('T-09 DoD 6/7: a body that is large but legal still travels in `body`, not in `data`', async () => {
    // The other half of the same limit: a 1 MB base64 attachment is well under the 16 MB ceiling and must arrive as
    // the string the engine decodes, never as a parsed object (base64 is not JSON).
    const host = pageWithHost();
    try {
        const settled = http({
            method: 'GET',
            url: 'https://notes.example.test/api/attachments/a1/image',
            headers: {},
            responseType: 'arraybuffer'
        });
        const base64 = 'iVBORw0KGgoAAAANSUhEUg'.repeat(48 * 1024);
        globalThis.window.__triliumHostDeliver(host.calls[0].id,
            JSON.stringify({ status: 200, headers: {}, body: base64 }));
        const answer = await settled;
        assert.equal(answer.body, base64);
        assert.equal('data' in answer, false, 'base64 is not JSON and may not be parsed into `data`');
    } finally {
        delete globalThis.window;
    }
});
