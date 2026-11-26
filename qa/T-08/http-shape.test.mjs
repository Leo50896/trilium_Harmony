// T-08 - the unit tests for the `net` side's pure shape module (the `pair` shape, A half).
//
// What this file pins: `entry/src/main/ets/core/http-shape.ts`, the module between the host's
// `@ohos.net.http` call and channel B of `docs/design/api/web-network.md` (§B2 response, §B3
// errors). The interface is frozen by ADR 0008 v2
// (`docs/decisions/adr/0008-http-shape-interface.md`), and the import statement below is copied
// out of its §1 on purpose: the two halves of a `pair` task work in two worktrees and cannot see
// each other, so the path, the four names and the signatures have to be identical before either
// of them writes a line.
//
// Red first. When this file was written, `http-shape.ts` did not exist - that is the other half's
// work - so node stopped at the import with ERR_MODULE_NOT_FOUND. That is the expected red, and
// it is recorded in the report. No product code lives in this file, and none may.
//
// The cases follow ADR 0008 v2 §4 (return-value shapes and the `set-cookie` rules) and §5 (error
// behaviour), and its §7 obligation on the A side: at least one assertion per rule. The task row's
// DoD item each case belongs to is named in the test title.
import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
    toNativeOptions,
    toContractResponse,
    joinSetCookie,
    toContractError
} from "../../entry/src/main/ets/core/http-shape.ts";

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

/**
 * A raw response in the shape ADR §3 pins for `toContractResponse`'s first argument.
 *
 * `result` is a string on purpose: ADR §3 says the host has already turned a binary body into
 * base64 before this module sees it, so this module's job is the shape, not the encoding.
 */
function raw(overrides = {}) {
    return {
        responseCode: 200,
        header: { 'Content-Type': 'application/json' },
        cookies: '',
        result: '',
        ...overrides
    };
}

/**
 * The self-check sample from `web-network.md` §B2 and ADR §4: two cookies, the first carrying
 * `Expires=Wed, 21 Oct 2026 07:28:00 GMT`. The comma inside the date is an attribute separator,
 * never a cookie separator, and this string is the one both halves were given.
 */
const TWO_COOKIES_WITH_EXPIRES =
    'trilium.sid=abc; Path=/; Expires=Wed, 21 Oct 2026 07:28:00 GMT, _csrf=xyz; Path=/; SameSite=Strict';

/** The one expected answer for `TWO_COOKIES_WITH_EXPIRES`: two `name=value` pairs. */
const TWO_COOKIES_EXPECTED = 'trilium.sid=abc; _csrf=xyz';

// ---------------------------------------------------------------------------
// DoD 1 / ADR §4 - joinSetCookie: the attribute comma is not a separator
// ---------------------------------------------------------------------------

test('DoD 1 / ADR §4: joinSetCookie keeps the Expires comma inside its own cookie', () => {
    assert.equal(joinSetCookie(TWO_COOKIES_WITH_EXPIRES), TWO_COOKIES_EXPECTED,
        'the pinned sample: two cookies in, exactly two name=value pairs out');
});

test('DoD 1 / ADR §4: joinSetCookie on empty input is the empty string', () => {
    assert.equal(joinSetCookie(''), '',
        'no cookie means the empty string, and §4.5 then keeps the set-cookie key out of headers');
    assert.equal(joinSetCookie('   '), '',
        'whitespace is not a name=value entry: §4 drops what it cannot parse');
});

test('DoD 1 / ADR §4: the comma in "Path=/, b=2" is a boundary when a name=value follows', () => {
    // The second half of the DoD 1 sample: here the candidate comma really does start a cookie,
    // because " b=2" up to the next ";" is a name=value with no spaces in it.
    assert.equal(joinSetCookie('a=1; Path=/, b=2'), 'a=1; b=2');
});

test('DoD 1 / ADR §4: a split(",") or split(", ") implementation is wrong on the Expires sample', () => {
    // What the forbidden implementations return. Both are written out here so the assertion says
    // "this answer is wrong" instead of leaving it implicit: the date is torn out of the Expires
    // attribute and lands where a cookie name was expected.
    const commaSplit = TWO_COOKIES_WITH_EXPIRES
        .split(',')
        .map((entry) => entry.split(';')[0].trim())
        .filter(Boolean)
        .join('; ');
    const commaSpaceSplit = TWO_COOKIES_WITH_EXPIRES
        .split(', ')
        .map((entry) => entry.split(';')[0].trim())
        .filter(Boolean)
        .join('; ');

    assert.match(commaSplit, /21 Oct 2026/,
        'split(",") cuts the Expires date into a field of its own - that is the defect');
    assert.match(commaSpaceSplit, /21 Oct 2026/,
        'split(", ") cuts it too, so it is no better than split(",")');

    const actual = joinSetCookie(TWO_COOKIES_WITH_EXPIRES);
    assert.equal(actual, TWO_COOKIES_EXPECTED);
    assert.notEqual(actual, commaSplit, 'a split(",") result must never be the answer');
    assert.notEqual(actual, commaSpaceSplit, 'a split(", ") result must never be the answer');
});

test('DoD 1 / ADR §4: three cookies collapse to three name=value pairs, Expires commas intact', () => {
    const three =
        'trilium.sid=abc; Path=/; Expires=Wed, 21 Oct 2026 07:28:00 GMT, ' +
        '_csrf=xyz; Path=/; SameSite=Strict, ' +
        'theme=dark; Max-Age=3600';

    assert.equal(joinSetCookie(three), 'trilium.sid=abc; _csrf=xyz; theme=dark',
        'the same boundary test has to hold on the second comma as well as the first');
});

test('DoD 1 / ADR §4: a single cookie keeps only its name=value', () => {
    assert.equal(joinSetCookie('trilium.sid=abc; Path=/; HttpOnly'), 'trilium.sid=abc',
        'the attributes are dropped, and no trailing "; " is left behind');
});

test('ADR §4: an entry that is not name=value is dropped and nothing is thrown', () => {
    assert.equal(joinSetCookie('nonsense'), '',
        'no "=" means no name=value, so the entry goes');
    assert.equal(joinSetCookie('nonsense; also nonsense'), '',
        'all entries unparseable means the empty string, not an exception');
    assert.equal(joinSetCookie('a=1; nonsense'), 'a=1',
        'one good entry survives beside a bad one');
});

// ---------------------------------------------------------------------------
// DoD 2 / ADR §4.4, §4.5 - lower-case header keys, and no set-cookie without cookies
// ---------------------------------------------------------------------------

test('DoD 2 / ADR §4.4: response header keys are all lower case and the values are unchanged', () => {
    const response = toContractResponse(raw({
        header: {
            'Content-Type': 'application/json; charset=utf-8',
            'X-Trilium-Version': '0.90.4'
        }
    }), 'text');

    assert.deepEqual(response.headers, {
        'content-type': 'application/json; charset=utf-8',
        'x-trilium-version': '0.90.4'
    }, 'every key is lower case and every value kept as it arrived');

    for (const key of Object.keys(response.headers)) {
        assert.equal(key, key.toLowerCase(), 'a header key that is not lower case: ' + key);
    }
});

test('DoD 2 / ADR §4.5: a response with no cookie has no set-cookie key at all', () => {
    const response = toContractResponse(raw({ cookies: '' }), 'text');

    // The task row asks for this exact question: not "empty", but absent. An empty string under
    // the key would tell the page's cookie jar that a Set-Cookie arrived and said nothing.
    assert.equal('set-cookie' in response.headers, false,
        'no cookie means the key does not exist');
    assert.equal(response.headers['set-cookie'], undefined);
});

test('DoD 2 / ADR §4.5: cookies become the set-cookie header in the parsed name=value form', () => {
    const response = toContractResponse(raw({ cookies: TWO_COOKIES_WITH_EXPIRES }), 'text');

    assert.equal(response.headers['set-cookie'], TWO_COOKIES_EXPECTED,
        '§4.5 hands the header joinSetCookie\'s output, so the header carries no attributes');
});

// ---------------------------------------------------------------------------
// DoD 3 / ADR §4.6 - HTTP status codes are not errors
// ---------------------------------------------------------------------------

test('DoD 3 / ADR §4.6: 401, 404 and 500 are normal statuses, returned and never thrown', () => {
    // The task row names 401; 404 and 500 are the other two families the page can meet, and none
    // of them may turn into a rejection - the page reads status, not an exception.
    for (const responseCode of [200, 401, 404, 500]) {
        const response = toContractResponse(raw({ responseCode }), 'text');
        assert.equal(response.status, responseCode,
            'status ' + responseCode + ' must come back as itself');
        assert.equal(typeof response.headers, 'object',
            'the headers are present whatever the status');
    }
});

// ---------------------------------------------------------------------------
// DoD 4 / ADR §4.1-§4.3 - the three body branches
// ---------------------------------------------------------------------------

test('DoD 4 / ADR §4.3: an arraybuffer body is the host\'s base64 string in body, and there is no data', () => {
    // 0x41 0x42 0x43 is "ABC", whose base64 is "QUJD". ADR §3 puts the encoding on the host side
    // (`result` arrives already base64), so what this module owes is the branch and the pass-through:
    // re-encoding it here would turn "QUJD" into "UVVKRA==" and the bytes would be wrong.
    const response = toContractResponse(raw({ result: 'QUJD' }), 'arraybuffer');

    assert.equal(response.body, 'QUJD', 'the base64 string reaches the page unchanged');
    assert.equal('data' in response, false, 'arraybuffer never fills data');
});

test('DoD 4 / ADR §4.1: a JSON result becomes the parsed value in data, and there is no body', () => {
    const object = toContractResponse(raw({ result: '{"ok":true,"n":2}' }), 'text');
    assert.deepEqual(object.data, { ok: true, n: 2 }, 'the page must not parse it a second time');
    assert.equal('body' in object, false, 'JSON responses do not also carry body');

    const list = toContractResponse(raw({ result: '[1,2,3]' }), 'text');
    assert.deepEqual(list.data, [1, 2, 3], 'a JSON array is a JSON result too');
    assert.equal('body' in list, false);
});

test('DoD 4 / ADR §4.1: an omitted responseType takes the text path', () => {
    // The task row's wording is "responseType omitted", and ADR §4.1 words the branch as
    // "responseType !== arraybuffer" - so a caller that leaves the argument out is still text.
    const response = toContractResponse(raw({ result: '{"ok":true}' }), undefined);

    assert.deepEqual(response.data, { ok: true });
    assert.equal('body' in response, false);
});

test('DoD 4 / ADR §4.2: a non-JSON result becomes the raw text in body, and there is no data', () => {
    const response = toContractResponse(raw({ result: 'hello world' }), 'text');

    assert.equal(response.body, 'hello world', 'text that is not JSON is passed through as it is');
    assert.equal('data' in response, false, 'a non-JSON response never fills data');
});

test('ADR §4.2: an empty result becomes the empty string in body and never data', () => {
    const response = toContractResponse(raw({ result: '' }), 'text');

    assert.equal(response.body, '', 'an empty body is body "", present but empty');
    assert.equal('body' in response, true, 'the branch still has to be chosen: absent body is not ""');
    assert.equal('data' in response, false);
});

// ---------------------------------------------------------------------------
// DoD 9 / ADR §3 - the two hard constraints on the platform options
// ---------------------------------------------------------------------------

test('DoD 9 / ADR §3: toNativeOptions maps a text request, with maxLimit 100 MiB and no maxRedirects', () => {
    const headers = {
        'Content-Type': 'application/json',
        pageCount: '1',
        pageIndex: '0',
        requestId: '7'
    };
    const options = toNativeOptions({
        method: 'POST',
        url: 'https://example.com/api/notes',
        headers,
        body: '{"a":1}'
    });

    assert.equal(options.method, 'POST');
    assert.equal(options.url, 'https://example.com/api/notes');
    assert.deepEqual(options.headers, headers,
        'headers pass through one for one, with no User-Agent added (web-network.md §Rules ①)');
    assert.equal(options.extraData, '{"a":1}', 'the body is handed over as it arrived');

    assert.ok(Number.isInteger(options.connectTimeout) && options.connectTimeout > 0,
        'connectTimeout must be a positive whole number of milliseconds');
    assert.ok(Number.isInteger(options.readTimeout) && options.readTimeout > 0,
        'readTimeout must be a positive whole number of milliseconds');
    assert.equal(typeof options.usingProtocol, 'number', 'usingProtocol is a platform enum value');
    assert.equal(typeof options.expectDataType, 'number', 'expectDataType is a platform enum value');

    // The two hard constraints of DoD 9. The platform default is 5 MB, which is smaller than one
    // attachment; and `maxRedirects` is `@since 23` while this app targets 22.
    assert.equal(options.maxLimit, 100 * 1024 * 1024, 'maxLimit is exactly 100 MiB');
    assert.equal('maxRedirects' in options, false, 'maxRedirects must not appear at all');
});

test('ADR §3: a request with no body carries extraData ""', () => {
    const options = toNativeOptions({ method: 'GET', url: 'https://example.com/api/notes', headers: {} });

    assert.equal(options.extraData, '', 'body ?? "" - absent body is the empty string, not undefined');
});

test('ADR §3: expectDataType separates the text and arraybuffer request types', () => {
    const text = toNativeOptions({ method: 'GET', url: 'https://example.com/', headers: {} });
    const binary = toNativeOptions({
        method: 'GET',
        url: 'https://example.com/',
        headers: {},
        responseType: 'arraybuffer'
    });

    assert.equal(typeof text.expectDataType, 'number');
    assert.equal(typeof binary.expectDataType, 'number');
    assert.notEqual(text.expectDataType, binary.expectDataType,
        'the two response types must not map onto the same platform type');
});

// ---------------------------------------------------------------------------
// DoD 5 / ADR §5 - the named errors, and the two things toNativeOptions throws
// ---------------------------------------------------------------------------

test('DoD 5 / ADR §5: a url that is not http(s) throws E_UNSUPPORTED_SCHEME', () => {
    for (const url of ['file:///etc/passwd', 'trilium://localhost/api/notes', 'ftp://example.com/x', 'not a url']) {
        assert.throws(
            () => toNativeOptions({ method: 'GET', url, headers: {} }),
            (error) => error instanceof Error && error.message.startsWith('E_UNSUPPORTED_SCHEME: '),
            'url ' + JSON.stringify(url) + ' must never reach @ohos.net.http'
        );
    }
});

test('ADR §5: a missing or empty method/url, or headers that is not an object, throws E_INVALID_REQUEST', () => {
    const badInputs = [
        { url: 'https://example.com/', headers: {} },                                  // no method
        { method: 'GET', headers: {} },                                                // no url
        { method: '', url: 'https://example.com/', headers: {} },                      // empty method
        { method: 'GET', url: '', headers: {} },                                       // empty url
        { method: 'GET', url: 'https://example.com/' },                                // no headers
        { method: 'GET', url: 'https://example.com/', headers: null }                  // headers not an object
    ];

    for (const input of badInputs) {
        assert.throws(
            () => toNativeOptions(input),
            (error) => error instanceof Error && error.message.startsWith('E_INVALID_REQUEST: '),
            'input ' + JSON.stringify(input) + ' is not a request the boundary allows'
        );
    }
});

test('DoD 5 / ADR §4: toContractError names all six codes and keeps the detail', () => {
    // The six names `web-network.md` §B3 pins. One assertion each, in the words they are written.
    for (const code of [
        'E_UNSUPPORTED_SCHEME',
        'E_INVALID_REQUEST',
        'E_NETWORK',
        'E_TIMEOUT',
        'E_TOO_LARGE',
        'E_INTERNAL'
    ]) {
        assert.deepEqual(toContractError(code, 'X'), { error: code + ': X' },
            code + ' must come out as "<code>: <detail>"');
    }

    assert.deepEqual(toContractError('E_NETWORK', 'down'), { error: 'E_NETWORK: down' },
        'the task row\'s own example, word for word');
});

// ---------------------------------------------------------------------------
// DoD 11 / ADR §2 - no fifth export
// ---------------------------------------------------------------------------

test('DoD 11 / ADR §2: the module exports exactly the four pinned functions and nothing else', async () => {
    const module = await import('../../entry/src/main/ets/core/http-shape.ts');

    assert.deepEqual(Object.keys(module).sort(),
        ['joinSetCookie', 'toContractError', 'toContractResponse', 'toNativeOptions'],
        'ADR §2: four functions, no default, nothing else - a fifth name is a new interface');
    for (const name of Object.keys(module)) {
        assert.equal(typeof module[name], 'function', name + ' must be a function');
    }
    assert.equal(module.default, undefined, 'ADR §2: no default export');
});

// ---------------------------------------------------------------------------
// T-24 DoD 1-3 - the platform's `cookies` field is not the only place a cookie can be
// ---------------------------------------------------------------------------
//
// Defect this pins: on the target device `HttpResponse.cookies` came back EMPTY for the sync
// login's 200 while the same response carried `Set-Cookie` in its header map. `toContractResponse`
// dropped that copy on purpose ("the `cookies` field is the one B2 trusts"), so B2 lost the cookie,
// upstream's `cookieJar.header` stayed empty, and the next request went out with no `Cookie` header -
// `401 Logged in session not found` on every pull. The fallback below is the fix; `cookies` still wins
// when it has anything in it.

test('T-24 DoD 1: an empty `cookies` field falls back to the header map, Expires comma intact', () => {
    // The two cookies arrive the way the platform hands a repeated header over: one list, one entry per
    // Set-Cookie, and the first entry carries the attribute comma that must not split it.
    const response = toContractResponse(raw({
        cookies: '',
        header: {
            'Content-Type': 'application/json',
            'set-cookie': [
                'trilium.sid=abc; Path=/; Expires=Wed, 21 Oct 2026 07:28:00 GMT',
                '_csrf=xyz; Path=/; SameSite=Strict'
            ]
        }
    }), 'text');

    assert.equal(response.headers['set-cookie'], TWO_COOKIES_EXPECTED,
        'the two header cookies must be merged into the pinned name=value form, and the comma inside '
        + '`Expires=Wed, 21 Oct 2026 ...` must stay with its own cookie');
});

test('T-24 DoD 1: the same fallback works when the header map holds one joined string', () => {
    const response = toContractResponse(raw({
        cookies: '',
        header: { 'Set-Cookie': TWO_COOKIES_WITH_EXPIRES }
    }), 'text');

    assert.equal(response.headers['set-cookie'], TWO_COOKIES_EXPECTED,
        'one string with both cookies (and the Expires comma) parses the same way');
});

test('T-24 DoD 2: a non-empty `cookies` field wins, and the header copy is not merged in', () => {
    const response = toContractResponse(raw({
        cookies: 'trilium.sid=fromCookies; Path=/',
        header: { 'set-cookie': '_csrf=fromHeader; Path=/' }
    }), 'text');

    assert.equal(response.headers['set-cookie'], 'trilium.sid=fromCookies',
        'the platform field is authoritative when it has a value: merging both would send the page two '
        + 'copies of a session it never asked for');
});

test('T-24 DoD 3: neither source has a cookie -> still no set-cookie key at all', () => {
    for (const header of [{}, { 'set-cookie': '' }, { 'set-cookie': ['   '] }]) {
        const response = toContractResponse(raw({ cookies: '', header }), 'text');
        assert.equal('set-cookie' in response.headers, false,
            'no cookie anywhere must leave no key behind, whatever the header looked like: ' +
            JSON.stringify(header));
    }
});

test('T-24 DoD 4: a bodyless POST carries the smallest body the platform accepts, a bodyless GET does not', () => {
    // Second defect found while verifying DoD 4: the sync engine ends every run with
    // `POST /api/sync/finished` and no body, and the platform refuses a POST whose `extraData` is empty -
    // BusinessError 401 ("Parameter error") in 1 ms, before any network work, so the run never reached
    // `setDbAsInitialized()` and no note was ever pulled. The endpoint reads nothing from the request.
    const post = toNativeOptions({
        method: 'POST',
        url: 'https://notes.example.com/api/sync/finished',
        headers: {}
    });
    assert.equal(post.extraData, '{}',
        'a bodyless POST must carry `{}`: an empty extraData is rejected by the platform');

    const get = toNativeOptions({
        method: 'GET',
        url: 'https://notes.example.com/api/sync/changed',
        headers: {}
    });
    assert.equal(get.extraData, '',
        'a bodyless GET stays bodyless - it was never the problem, and inventing a body there would be a '
        + 'lie about the request');

    const withBody = toNativeOptions({
        method: 'POST',
        url: 'https://notes.example.com/api/login/sync',
        headers: {},
        body: '{"timestamp":"x"}'
    });
    assert.equal(withBody.extraData, '{"timestamp":"x"}', 'a request that has a body keeps it verbatim');
});
