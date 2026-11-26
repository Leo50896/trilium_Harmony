// QA case T-08b-04 (M3 round).
// Traceability: **T-24 DoD item 4** — the device half of it ("登录后 `GET /api/sync/changed` 不再 401、
//   能拉到笔记") has only one part a machine can judge here: the request the host puts on the wire is
//   one the platform accepts. The sync engine ends every run with a bodyless `POST /api/sync/finished`,
//   and a bodyless POST is exactly what the platform refuses (T-24's own measurement: `BusinessError
//   401 "Parameter error"` in ~1 ms, no packet sent). Contract: `web-network.md` §B1 (`body` optional,
//   `responseType` optional) and Rules 7.
//
// What this proves, in one line: an empty body becomes `"{}"` **only** for a POST, an empty body on a
// GET stays the empty string, and a request that does carry a body hands that body over byte for byte.
//
// Why it is here and not left to the device: this is the only piece of T-24 DoD 4 that can be decided
// without a server, and getting it wrong is silent — the POST that ends every sync run simply never
// leaves the phone, and the user sees "sync finished" with nothing pulled. The device run in
// `docs/evidence/M3/` covers the other half; `qa/gaps.md` G1 carries why that half is not automated.
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { toNativeOptions } from '../../entry/src/main/ets/core/http-shape.ts';

function request(overrides = {}) {
    return {
        method: 'POST',
        url: 'https://notes.example.test/api/sync/finished',
        headers: { 'Content-Type': 'application/json' },
        ...overrides
    };
}

test('T-24 DoD 4: a bodyless POST carries the smallest body the platform accepts', () => {
    const options = toNativeOptions(request());
    assert.equal(options.extraData, '{}',
        'the platform refuses a POST whose extraData is empty (T-24: BusinessError 401, "Parameter ' +
        'error", ~1 ms, no packet sent), so a bodyless POST has to carry "{}": ' +
        JSON.stringify(options.extraData));
});

test('T-24 DoD 4: an empty-string body on a POST is the same as no body', () => {
    for (const body of ['', undefined]) {
        const options = toNativeOptions(request({ body }));
        assert.equal(options.extraData, '{}', 'body = ' + JSON.stringify(body) + ' -> ' +
            JSON.stringify(options.extraData));
    }
});

test('T-24 DoD 4: a POST that does carry a body is handed over unchanged', () => {
    for (const body of ['{"lastSyncedPush":42}', 'a=1&b=2', 'NULL']) {
        const options = toNativeOptions(request({ body }));
        assert.equal(options.extraData, body,
            'the body travels exactly as the engine serialised it: a second JSON.stringify would post a ' +
            'quoted string instead of the document');
    }
});

test('T-24 DoD 4: a bodyless GET stays empty — the default body is not added everywhere', () => {
    // The guard that keeps the fix narrow: a GET that suddenly carries `"{}"` would be a body on every
    // single read request the engine makes.
    for (const method of ['GET', 'get', 'GET ']) {
        const options = toNativeOptions(request({ method, url: 'https://notes.example.test/api/sync/changed' }));
        assert.equal(options.extraData, '',
            method.trim() + ' with no body must stay bodyless, not become "{}": ' +
            JSON.stringify(options.extraData));
    }
});

test('T-24 DoD 4: the filler is for POST only, not for the other bodyless methods', () => {
    for (const method of ['PUT', 'DELETE', 'HEAD', 'PATCH']) {
        const options = toNativeOptions(request({ method }));
        assert.equal(options.extraData, '',
            method + ' with no body keeps an empty extraData; the platform\'s refusal is a POST ' +
            'behaviour and the fix may not spread the filler over every method: ' +
            JSON.stringify(options.extraData));
    }
});

test('T-24 DoD 4: the lower-case method spelling gets the same filler', () => {
    // `method` is only trimmed, never upper-cased, and B1 says the engine sends it upper-case — but a
    // filler that fires only on the exact string "POST" would be a second, silent way to lose the
    // request, so the check is case-insensitive by design and is asserted as such.
    const options = toNativeOptions(request({ method: 'post' }));
    assert.equal(options.extraData, '{}');
    assert.equal(options.method, 'post', 'the value on the wire is still the caller\'s, unchanged');
});

test('T-24 DoD 4: a bodyless binary POST keeps both the filler and its response type', () => {
    const options = toNativeOptions(request({
        url: 'https://notes.example.test/api/attachments/1',
        responseType: 'arraybuffer'
    }));
    assert.equal(options.extraData, '{}');
    assert.notEqual(options.expectDataType, toNativeOptions(request({ responseType: 'text' })).expectDataType,
        'a bodyless POST that asks for binary must not lose the arraybuffer data type on the way');
    assert.equal(options.maxLimit, 100 * 1024 * 1024);
});
