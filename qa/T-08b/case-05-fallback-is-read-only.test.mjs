// QA case T-08b-05 (M3 round).
// Traceability: **T-24 DoD item 1 again, from the side DoD 1 does not say out loud** — the fallback is a
//   *read* of the response header, so `toContractResponse` may not edit the object the host handed it,
//   and two identical calls must give identical answers. Contract basis: `web-network.md` Rules
//   (「host 绝不许…缓存响应体、改写请求体」) and the fact that `NativeHttp.ets` reuses the platform's own
//   `HttpResponse` object when it logs.
//
// What this proves, in one line: the same raw response describes the same B2 answer every time, and
// running it does not write `set-cookie` into — or delete anything from — the `header` object it was
// given.
//
// Why the ugly one is worth a case: a fallback written as "copy the header cookie into `headers`"
// instead of "keep it aside" passes DoD 1, DoD 2 and DoD 3 and then mutates the platform's response
// object. The symptom is not here — it is the *next* call on the same object, or the host's own log
// line, which would then print a credential it never meant to hold. That is the shape of failure this
// case exists for, and it is invisible to a single-shot assertion.
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { toContractResponse } from '../../entry/src/main/ets/core/http-shape.ts';

const SID_COOKIE = 'trilium.sid=abc; Path=/; Expires=Wed, 21 Oct 2026 07:28:00 GMT';
const CSRF_COOKIE = '_csrf=xyz; Path=/; SameSite=Strict';

function raw(overrides = {}) {
    return {
        responseCode: 200,
        header: { 'Content-Type': 'application/json', 'Set-Cookie': [SID_COOKIE, CSRF_COOKIE] },
        cookies: [],
        result: '{"ok":true}',
        ...overrides
    };
}

test('T-24 DoD 1: two identical calls give one identical answer', () => {
    const subject = raw();
    const first = toContractResponse(subject, 'text');
    const second = toContractResponse(subject, 'text');

    assert.deepEqual(second, first,
        'the call has to be a pure function of its input, or the answer depends on how many times the ' +
        'host happened to build the page');
    assert.equal(first.headers['set-cookie'], 'trilium.sid=abc; _csrf=xyz');
});

test('T-24 DoD 1: the header object the host handed over is not edited', () => {
    const subject = raw();
    const before = JSON.parse(JSON.stringify(subject.header));
    const beforeKeys = Object.keys(subject.header);

    toContractResponse(subject, 'text');

    assert.deepEqual(subject.header, before,
        'the fallback may keep the header cookie aside, never write it back into the platform\'s own ' +
        'response: ' + JSON.stringify(subject.header));
    assert.deepEqual(Object.keys(subject.header), beforeKeys,
        'and no key may be added or removed either: ' + JSON.stringify(Object.keys(subject.header)));
    assert.equal('Set-Cookie' in subject.header, true,
        'the original key keeps its original spelling and value — this is the host\'s object, not ours');
    assert.equal(subject.header['Set-Cookie'][0], SID_COOKIE);
});

test('T-24 DoD 1: the raw response\'s own `cookies` field is not rewritten', () => {
    const subject = raw({ cookies: '' });
    toContractResponse(subject, 'text');
    assert.equal(subject.cookies, '',
        'the empty field is the reason the fallback exists; filling it in would make the defect ' +
        'unreproducible for the next person who opens the host\'s log');
});

test('T-24 DoD 1: a frozen raw response is still answered, not thrown at', () => {
    // `NativeHttp.ets` may hand over a frozen or otherwise non-extensible object (an ArkTS interface
    // value read from the platform). Writing to it would throw inside the proxy method, where the
    // throw lands in injected script and goes nowhere.
    const header = Object.freeze({ 'Set-Cookie': [SID_COOKIE, CSRF_COOKIE] });
    const subject = Object.freeze({ responseCode: 200, header, cookies: '', result: '{"ok":true}' });
    const out = toContractResponse(subject, 'text');
    assert.equal(out.headers['set-cookie'], 'trilium.sid=abc; _csrf=xyz');
});

test('T-24 DoD 1: the same two cookies in the other order give the other order, nothing else', () => {
    // Order is the server's, not ours: a fallback that sorted or de-duplicated cookies would still pass
    // the "the comma is not a boundary" cases and would silently drop a repeated name the server meant
    // to set twice (a re-issued session does exactly that).
    const out = toContractResponse(
        raw({ header: { 'Set-Cookie': [CSRF_COOKIE, SID_COOKIE] } }), 'text');
    assert.equal(out.headers['set-cookie'], '_csrf=xyz; trilium.sid=abc');
});
