// QA case T-08b-03 (M3 round, independent of the engineers' `qa/T-08` and `qa/T-24` files).
// Traceability: **T-24 DoD item 3** — "两者都空 → 无 `set-cookie` 键"; `web-network.md` v6 §B2 rule 4
//   (「`\"\"` 表示没有 cookie：此时 `headers` 不出现 `set-cookie` 键」) and Rules 8.
//
// What this proves, in one line: when neither source carries a cookie, the returned `headers` object
// does not have a `set-cookie` key at all — not an empty string, not `undefined`, not a key that
// `Object.keys` hides from `.includes` — and this holds for every empty shape the platform produces.
//
// Why "no key" and not "empty value" matters: the page-side glue prints `[HTTP] set-cookie seen
// chars=<n>` or `[HTTP] no set-cookie` depending on exactly this (`30-bridge-http.js`), and the sync
// engine's `cookieJar` treats a present-but-empty header as a header. A key that is there and empty is
// the defect T-24 was, one layer earlier — which is why the case looks for the key itself.
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { toContractResponse } from '../../entry/src/main/ets/core/http-shape.ts';

function raw(overrides = {}) {
    return {
        responseCode: 200,
        header: { 'Content-Type': 'text/plain' },
        cookies: '',
        result: 'ok',
        ...overrides
    };
}

test('T-24 DoD 3: `cookies` empty and no header copy -> the key is absent, not empty', () => {
    const out = toContractResponse(raw(), 'text');

    assert.equal('set-cookie' in out.headers, false,
        'a key present with an empty value reads as "a cookie arrived" to every consumer: ' +
        JSON.stringify(out.headers));
    assert.equal(Object.hasOwn(out.headers, 'set-cookie'), false);
    assert.deepEqual(Object.keys(out.headers), ['content-type'],
        'and nothing was invented beside the response\'s own headers: ' + JSON.stringify(out.headers));
});

test('T-24 DoD 3: the device\'s empty-array `cookies` plus a header without a cookie is still no key', () => {
    const out = toContractResponse(raw({ cookies: [], header: { 'content-type': 'text/plain', 'cache-control': 'no-store' } }), 'text');
    assert.equal('set-cookie' in out.headers, false, JSON.stringify(out.headers));
    assert.deepEqual(Object.keys(out.headers).sort(), ['cache-control', 'content-type']);
});

test('T-24 DoD 3: an empty header value is no cookie either', () => {
    for (const empty of ['', '   ', '\t']) {
        const out = toContractResponse(raw({ cookies: '', header: { 'set-cookie': empty } }), 'text');
        assert.equal('set-cookie' in out.headers, false,
            'a header entry of ' + JSON.stringify(empty) + ' is not a cookie: ' + JSON.stringify(out.headers));
    }
});

test('T-24 DoD 3: a header that carries only valueless attributes is not a cookie', () => {
    // ADR 0008 v2 §4 rule 3: an entry whose text is not `name=value` is dropped, never thrown. All of it
    // dropped means `""`, and `""` means "no key" (rule 4).
    //
    // Only valueless attributes are used here (`HttpOnly`, `Secure`), and that is the whole set that can
    // be judged: an attribute *with* a value — `Path=/`, `SameSite=Strict` — is textually `name=value`
    // and B2's boundary rule (「名字与值都不含空格」) cannot tell it from a cookie. A case that demanded
    // otherwise would be demanding a distinction the contract does not make.
    for (const attributesOnly of ['HttpOnly', 'HttpOnly; Secure', 'Secure; HttpOnly', '  HttpOnly  ']) {
        const out = toContractResponse(raw({ cookies: '', header: { 'set-cookie': attributesOnly } }), 'text');
        assert.equal('set-cookie' in out.headers, false,
            JSON.stringify(attributesOnly) + ' has no name=value at all, so it may not become a cookie: ' +
            JSON.stringify(out.headers));
    }
});

test('T-24 DoD 3: no cookie keys are left behind as `undefined` either', () => {
    const out = toContractResponse(raw({ cookies: '', header: {} }), 'text');
    for (const [name, value] of Object.entries(out.headers)) {
        assert.notEqual(value, undefined, 'header ' + name + ' is `undefined`, which serialises away in ' +
            'the delivered JSON and then differs from the same header on the page side');
    }
    assert.equal('set-cookie' in out.headers, false);
});
