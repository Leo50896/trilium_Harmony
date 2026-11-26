// QA case T-08b-02 (M3 round, independent of the engineers' `qa/T-08` and `qa/T-24` files).
// Traceability: **T-24 DoD item 2** — "`cookies` 非空时以它为准，头里不再参与"; the same rule is
//   `web-network.md` v6 §B2 判据 and Rules 8 (「`cookies` 非空以它为准；为空从响应头回落」).
//
// What this proves, in one line: when the platform does hand back `HttpResponse.cookies`, that value
// is the *only* thing that reaches B2 — the header copy is not merged in, not appended, and not
// preferred, even when the two disagree and even when the header copy arrives as an array or as
// several entries.
//
// Why it needs its own case: the fallback added for DoD 1 is the easy way to break DoD 2. A merge
// ("cookies + header") would pass DoD 1 and quietly send the server two sessions, one of which is
// stale. The values below are deliberately different from each other so a wrong answer cannot be
// mistaken for a right one.
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { toContractResponse } from '../../entry/src/main/ets/core/http-shape.ts';

/**
 * The authoritative field, in the shape the platform gives it: one string carrying the cookies
 * `", "`-separated, each with its own attributes (`web-network.md` §B2 v6: 「平台只给**一个字符串**
 * `HttpResponse.cookies`」). Note the separator: a `;` would make `_csrf` an attribute of the first
 * cookie, which is the input the case below deliberately does not use.
 */
const FROM_PLATFORM = 'trilium.sid=devicesid; Path=/; HttpOnly, _csrf=devicecsrf; Path=/';

/** What B2 must carry for it: the two `name=value` pairs, attributes dropped. */
const PLATFORM_PAIRS = 'trilium.sid=devicesid; _csrf=devicecsrf';

/** A header copy that disagrees with it on purpose. */
const FROM_HEADER = 'trilium.sid=headerSid; Path=/; HttpOnly';

function raw(overrides = {}) {
    return {
        responseCode: 200,
        header: { 'Content-Type': 'application/json' },
        cookies: FROM_PLATFORM,
        result: '{}',
        ...overrides
    };
}

test('T-24 DoD 2: a non-empty `cookies` is what B2 carries, and the header copy is dropped', () => {
    const out = toContractResponse(
        raw({ header: { 'content-type': 'application/json', 'set-cookie': FROM_HEADER } }), 'text');

    assert.equal(out.headers['set-cookie'], PLATFORM_PAIRS,
        'B2 must carry the platform field\'s cookies — its `name=value` pairs, ADR 0008 v2 §4 — and ' +
        'nothing else: headers[set-cookie] = ' + JSON.stringify(out.headers['set-cookie']));
    assert.equal(out.headers['set-cookie'].includes('headerSid'), false,
        'the header copy is the fallback, not a second source: it may never appear once `cookies` ' +
        'has a value (the server would then hold two session cookies and one of them is stale)');
});

test('T-24 DoD 2: an array header beside a non-empty `cookies` changes nothing', () => {
    const out = toContractResponse(raw({
        header: { 'Set-Cookie': ['a=1; Path=/', 'b=2; Path=/'] }
    }), 'text');
    assert.equal(out.headers['set-cookie'], PLATFORM_PAIRS,
        'the platform field wins whichever form the header copy takes: ' +
        JSON.stringify(out.headers['set-cookie']));
});

test('T-24 DoD 2: a non-empty `cookies` with no header copy at all still reaches B2', () => {
    // The ordinary case the defect's fallback must not disturb: this is what a healthy platform
    // answer looks like, and it has to keep working exactly as it did before T-24.
    const out = toContractResponse(raw({ header: { 'content-type': 'text/plain' } }), 'text');
    assert.equal(out.headers['set-cookie'], PLATFORM_PAIRS);
});

test('T-24 DoD 2: the winner is decided by content, not by which field is longer', () => {
    // A shorter platform value must still beat a much longer header copy — a "take the richer one"
    // rule would pass every case above and fail this one.
    const short = 'sid=x';
    const longHeader = ['sid=y; Path=/; Expires=Wed, 21 Oct 2026 07:28:00 GMT',
        'csrf=z; Path=/; SameSite=Strict'].join(', ');
    const out = toContractResponse(raw({ cookies: short, header: { 'set-cookie': longHeader } }), 'text');
    assert.equal(out.headers['set-cookie'], short,
        'the platform field is the authority; it is not a candidate to be ranked: ' +
        JSON.stringify(out.headers['set-cookie']));
});
