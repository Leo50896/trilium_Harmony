// QA case T-08b-01 (M3 round, independent of `qa/T-08/http-shape.test.mjs` and
// `qa/T-24/cookie-fallback.test.mjs`, which the engineers wrote).
// Traceability: **T-24 DoD item 1** — "`cookies` 空 + 头里两条（一条带 `Expires=Wed, 21 Oct 2026 …`）
//   → 合成正确且逗号未被切"; plus the判据 in `docs/design/api/web-network.md` v6 §B2 (v6 段落:
//   「为空时以响应头 `set-cookie` 回落」) and ADR 0008 v2 §4 rules 1–3.
//
// What this proves, in one line: with the platform's `cookies` field empty — and with it being the
// **empty array** the device actually returned, not only the empty string — two `Set-Cookie` headers,
// one of which carries its own `Expires=Wed, 21 Oct 2026 …` comma, still come back out as exactly two
// `name=value` pairs joined with `"; "`, and a comma-splitting implementation is proved to give a
// different answer on the same input.
//
// Why this case exists beside the engineer's: the engineer's file was written from the code it was
// about to write, so it uses `cookies: ''`. The device measured the failure as **`[]`**
// (`docs/tasks/tasks.md` T-24 根因: 「该平台这次给的是空数组」), and the contract's self-check sample is a
// single joined string. Those are three different inputs, and DoD 1 only holds if all three take the
// fallback. The sample text below is copied verbatim out of `web-network.md` §B2 so this case measures
// the document and not the module.
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { toContractResponse } from '../../entry/src/main/ets/core/http-shape.ts';

/**
 * The contract's own self-check sample (`web-network.md` §B2, 「自检样本」), split into the two
 * `Set-Cookie` values the server sends. Kept separate so the array form below is the same two cookies
 * and not a second, easier fixture.
 */
const SID_COOKIE = 'trilium.sid=abc; Path=/; Expires=Wed, 21 Oct 2026 07:28:00 GMT';
const CSRF_COOKIE = '_csrf=xyz; Path=/; SameSite=Strict';

/** What B2 must carry for that pair: only the `name=value` of each, joined with `"; "`. */
const EXPECTED = 'trilium.sid=abc; _csrf=xyz';

/** A raw `HttpResponse` as `NativeRawResponse` reduces it; `cookies` is overridden per case. */
function raw(overrides = {}) {
    return {
        responseCode: 200,
        header: { 'Content-Type': 'application/json' },
        cookies: '',
        result: '{"ok":true}',
        ...overrides
    };
}

/**
 * The implementation T-24's DoD 1 exists to forbid: treat every comma as a cookie boundary, then keep
 * the text before the first `;` of each piece. Computed here (not asserted against the source) so the
 * case can show the two answers differ on the very sample the contract prints.
 */
function naiveSplit(value) {
    return value
        .split(',')
        .map((piece) => piece.split(';')[0].trim())
        .filter((piece) => piece.length > 0)
        .join('; ');
}

test('T-24 DoD 1: the device\'s empty `cookies` ARRAY falls back to the two header entries', () => {
    // `HttpResponse.cookies` came back as `[]` on the target device (T-24 根因), so this is the input
    // the defect was measured with — not a reconstruction of it.
    const out = toContractResponse(
        raw({ cookies: [], header: { 'content-type': 'application/json', 'Set-Cookie': [SID_COOKIE, CSRF_COOKIE] } }),
        'text'
    );
    assert.equal(out.headers['set-cookie'], EXPECTED,
        'the two header cookies have to arrive as "' + EXPECTED + '". What came back instead is ' +
        JSON.stringify(out.headers['set-cookie']) + ' — with no set-cookie key at all the engine\'s ' +
        'cookieJar stays empty and the next request answers 401, which is the whole of T-24');
});

test('T-24 DoD 1: an empty `cookies` string over the same headers gives the same answer', () => {
    const asArray = toContractResponse(
        raw({ cookies: [], header: { 'Set-Cookie': [SID_COOKIE, CSRF_COOKIE] } }), 'text');
    const asString = toContractResponse(
        raw({ cookies: '', header: { 'Set-Cookie': [SID_COOKIE, CSRF_COOKIE].join(', ') } }), 'text');
    const asJoined = toContractResponse(
        raw({ cookies: '', header: { 'set-cookie': SID_COOKIE + ', ' + CSRF_COOKIE } }), 'text');

    assert.equal(asString.headers['set-cookie'], EXPECTED);
    assert.equal(asJoined.headers['set-cookie'], EXPECTED);
    assert.equal(asArray.headers['set-cookie'], asString.headers['set-cookie'],
        'a header that the platform hands over as an array and the same header handed over as one ' +
        'joined string must not produce two different cookies');
});

test('T-24 DoD 1: the `Expires` comma is not a boundary — no attribute leaks into the value', () => {
    const value = toContractResponse(
        raw({ cookies: '', header: { 'set-cookie': SID_COOKIE + ', ' + CSRF_COOKIE } }), 'text'
    ).headers['set-cookie'];

    assert.equal(typeof value, 'string', 'the set-cookie value has to be the string B2 pins');
    // Every fragment of the second cookie's attributes, and the date that the Expires comma sits in,
    // would appear in the value if that comma had been taken for a boundary.
    for (const fragment of ['Path', 'Expires', 'SameSite', 'Wed', '21 Oct 2026', 'GMT', 'HttpOnly']) {
        assert.equal(value.includes(fragment), false,
            '"' + fragment + '" is a cookie attribute and may never reach B2 as a cookie of its own: ' +
            JSON.stringify(value));
    }
    assert.equal(value.split('; ').length, 2,
        'exactly two cookies were sent, so exactly two name=value pairs come out: ' + JSON.stringify(value));
});

test('T-24 DoD 1: a comma-splitting implementation really does answer differently', () => {
    const sample = SID_COOKIE + ', ' + CSRF_COOKIE;
    const actual = toContractResponse(raw({ cookies: '', header: { 'set-cookie': sample } }), 'text')
        .headers['set-cookie'];
    const forbidden = naiveSplit(sample);

    assert.equal(actual, EXPECTED);
    assert.notEqual(forbidden, actual,
        'this is the guard that keeps the case honest: if `split(",")` produced the same string as the ' +
        'real boundary test, this fixture could not tell the two implementations apart and DoD 1\'s ' +
        '"`split(",")` 版本必须判红" would be unproven. It produced ' + JSON.stringify(forbidden));
    assert.equal(forbidden.includes('21 Oct 2026'), true,
        'and the wrong answer has to be visibly wrong, with the Expires date promoted to a cookie: ' +
        JSON.stringify(forbidden));
});

test('T-24 DoD 1: the fallback keeps the other response headers, lower-cased, unchanged', () => {
    const out = toContractResponse(raw({
        cookies: '',
        header: {
            'Content-Type': 'application/json; charset=utf-8',
            'X-Trilium-Version': '0.107.0',
            'Set-Cookie': [SID_COOKIE, CSRF_COOKIE]
        }
    }), 'text');

    assert.equal(out.headers['content-type'], 'application/json; charset=utf-8');
    assert.equal(out.headers['x-trilium-version'], '0.107.0');
    assert.equal(out.headers['set-cookie'], EXPECTED);
    assert.equal(out.status, 200, 'a login answer is 200 and stays 200');
    assert.deepEqual(out.data, { ok: true }, 'and the body still parses into `data`, not into `body`');
});
