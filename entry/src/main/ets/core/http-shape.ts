/**
 * The pure half of the native HTTP transport (task T-08, half B).
 *
 * Boundary contract: docs/design/api/web-network.md, channel B, calls B1 and B2 (cited by rule
 * name, never by document version). Interface: the T-08 interface ADR prints in section 3 and 4 -
 * the four exported names, their signatures and the shape of what they return are pinned there
 * because the other half of this paired task (the unit tests) is written in a worktree that never
 * sees this file. Nothing here may be renamed or added to on this side alone.
 *
 * What lives here: everything that can be decided without a device. The request object turns into
 * `@ohos.net.http` options (`toNativeOptions`), a platform `HttpResponse` turns back into B2
 * (`toContractResponse`), the one `Set-Cookie` string the platform gives us is unwrapped
 * (`joinSetCookie`), and a failure is named once (`toContractError`). The request itself - the part
 * that needs the network - is `host/NativeHttp.ets`.
 *
 * No `@ohos.*`, no `enum`, no `namespace`, no constructor parameter properties: the T-08 test case
 * imports this file with plain Node (which strips the types), exactly like every other pure-logic
 * file in this repository.
 */

/**
 * `@ohos.net.http.HttpDataType` and `HttpProtocol`, written as the numbers the SDK assigns them
 * (`@ohos.net.http.d.ts`: `STRING = 0`, `ARRAY_BUFFER = 2`, `HTTP1_1 = 0`) instead of importing
 * the enums. The import would make this file unloadable in plain Node, and the ADR pins these
 * fields as "a number, and different for text and arraybuffer" - which is what the test half
 * checks, so the exact integers are this side's to choose only as far as they stay those numbers.
 */
const HTTP_DATA_TYPE_STRING: number = 0;
const HTTP_DATA_TYPE_ARRAY_BUFFER: number = 2;
const HTTP_PROTOCOL_HTTP1_1: number = 0;

/**
 * The platform's ceiling on one response body (contract §Rules 5). The default is 5 MB, which the
 * sync engine's attachment pages pass easily, so the ADR pins this value: 100 MB, the largest
 * `maxLimit` the platform accepts. Written once here so the test half can assert it exactly.
 */
const MAX_RESPONSE_BYTES: number = 100 * 1024 * 1024;

/**
 * B3 names `E_TIMEOUT` "the host waited more than 120 seconds", so the read deadline is that same
 * 120 s. The connect deadline is shorter on purpose: a server that cannot be reached at all should
 * fail while the user is still looking at the screen, not two minutes later.
 */
const CONNECT_TIMEOUT_MS: number = 15000;
const READ_TIMEOUT_MS: number = 120000;

/** The response type B1 allows. Anything else is treated as `"text"`, the documented default. */
const RESPONSE_TYPE_ARRAY_BUFFER: string = 'arraybuffer';
const RESPONSE_TYPE_TEXT: string = 'text';

/** One request as B1 writes it, already parsed from JSON text by the caller. */
export interface HttpRequestInput {
    method: string;
    url: string;
    headers: Record<string, string>;
    body?: string;
    responseType?: string;
}

/**
 * The platform's answer, reduced to what the pure half needs. `header` keeps the platform's own
 * key casing (`toContractResponse` lowercases it); `cookies` is `HttpResponse.cookies` verbatim
 * (the platform gives one string, not one string per cookie); `result` is already text, with a
 * binary body turned into base64 by `NativeHttp.ets`, which is where the `ArrayBuffer` is.
 */
export interface NativeRawResponse {
    responseCode: number;
    header: Record<string, string>;
    cookies: string;
    result: string;
}

/**
 * The options object handed to `@ohos.net.http`. Deliberately not the SDK's own
 * `HttpRequestOptions`: this shape must stay loadable under plain Node, and it is what the test
 * half can assert (the platform's enum values are not pinned by the ADR).
 *
 * `maxRedirects` is absent on purpose - it is `@since 23`, this project targets 22, and the
 * platform's default already follows up to 30 redirects and reports the final status.
 */
export interface NativeRequestOptions {
    method: string;
    url: string;
    headers: Record<string, string>;
    extraData: string;
    expectDataType: number;
    connectTimeout: number;
    readTimeout: number;
    usingProtocol: number;
    maxLimit: number;
}

/**
 * B2 - what leaves the host for the page. `data` and `body` are alternatives, never both: a JSON
 * response is parsed here so the page's glue can hand the object to the engine without parsing it
 * again, and everything else (raw text, base64 binary) travels in `body`.
 *
 * The interface ADR spells `data` as `unknown`. ArkTS rejects `unknown` outright (its rule
 * `arkts-no-any-unknown`), so the ArkTS-legal spelling is used. It has no runtime effect: the value
 * stored is whatever `JSON.parse` returned.
 */
export interface ContractResponse {
    status: number;
    headers: Record<string, string>;
    data?: Object;
    body?: string;
}

/**
 * B3: one failure, named. `code` is one of the seven names the contract lists - the six of B3 itself
 * plus `E_HOST_NOT_ALLOWED`, which the transport adds when the destination is not one the host may
 * reach (T-25; the policy that decides it is `core/http-destination.ts`, a file of its own because
 * this module's export list is pinned, see the header above). `detail` is the platform's own words,
 * which carries no credential - the request's headers are never logged and never reach this function.
 */
export function toContractError(code: string, detail: string): { error: string } {
    const name: string = typeof code === 'string' && code.length > 0 ? code : 'E_INTERNAL';
    const text: string = typeof detail === 'string' ? detail : String(detail);
    return { error: name + ': ' + text };
}

/**
 * B1 -> `@ohos.net.http` options.
 *
 * Throws only for a request the host refuses to send, and always with the `E_...: ` prefix B3
 * names, because the caller turns the message straight into `{"error": ...}`:
 * - `E_UNSUPPORTED_SCHEME` when the URL is not `http:`/`https:`;
 * - `E_INVALID_REQUEST` when `method`/`url` is missing or empty, or `headers` is not an object.
 *
 * The scheme test is a regular expression rather than `new URL()` on purpose: `URL` is not part of
 * the plain-Node surface this file is tested through, and the only thing the contract needs to
 * know is the scheme plus a non-empty authority.
 */
export function toNativeOptions(input: HttpRequestInput): NativeRequestOptions {
    if (input === null || input === undefined) {
        throw new Error('E_INVALID_REQUEST: request must be an object');
    }
    const method: string = typeof input.method === 'string' ? input.method.trim() : '';
    const url: string = typeof input.url === 'string' ? input.url.trim() : '';
    if (method.length === 0) {
        throw new Error('E_INVALID_REQUEST: method is required');
    }
    if (url.length === 0) {
        throw new Error('E_INVALID_REQUEST: url is required');
    }
    if (input.headers === null || input.headers === undefined || typeof input.headers !== 'object' ||
        Array.isArray(input.headers)) {
        throw new Error('E_INVALID_REQUEST: headers must be an object');
    }
    if (!isHttpUrl(url)) {
        throw new Error('E_UNSUPPORTED_SCHEME: ' + url);
    }
    // The request headers are passed through one by one and nothing is added: the engine's own
    // `Cookie`, `trilium-cred` and `trilium-totp` headers are the only identity this request has.
    const headers: Record<string, string> = {};
    const given: Record<string, string> = input.headers;
    for (const name of Object.keys(given)) {
        const value: Object = given[name];
        headers[name] = typeof value === 'string' ? (value as string) : headerText(value);
    }
    const body: string = typeof input.body === 'string' ? input.body : '';
    // The platform refuses a POST whose `extraData` is empty: `request()` throws BusinessError 401
    // ("Parameter error") in about a millisecond without touching the network. The sync engine ends every
    // run with a bodyless `POST /api/sync/finished`, so every run died there and no note was ever pulled
    // (T-24, measured on the target device). A POST that has a body is unaffected, and a bodyless GET is
    // fine, so only the bodyless POST gets the smallest body the wire accepts - and the one endpoint that
    // needs it reads nothing from the request (`syncFinished()` takes no argument).
    const extraData: string = body.length > 0 || method.toUpperCase() !== 'POST' ? body : '{}';
    const responseType: string = typeof input.responseType === 'string' && input.responseType.length > 0
        ? input.responseType : RESPONSE_TYPE_TEXT;
    return {
        method: method,
        url: url,
        headers: headers,
        extraData: extraData,
        expectDataType: responseType === RESPONSE_TYPE_ARRAY_BUFFER ? HTTP_DATA_TYPE_ARRAY_BUFFER
            : HTTP_DATA_TYPE_STRING,
        connectTimeout: CONNECT_TIMEOUT_MS,
        readTimeout: READ_TIMEOUT_MS,
        usingProtocol: HTTP_PROTOCOL_HTTP1_1,
        maxLimit: MAX_RESPONSE_BYTES
    };
}

/**
 * `HttpResponse` -> B2. Never throws, for one reason: an HTTP 4xx/5xx is a normal answer here, and
 * a response whose header or body this code cannot make sense of must still arrive at the page as
 * something it can act on, not as an exception inside the proxy method.
 *
 * The body is split three ways (ADR section 4): `arraybuffer` keeps the base64 in `body`; text that
 * parses as JSON becomes `data`; any other text - including the empty body - stays in `body`.
 */
export function toContractResponse(raw: NativeRawResponse, responseType: string): ContractResponse {
    if (raw === null || raw === undefined) {
        return { status: 0, headers: {} };
    }
    const status: number = typeof raw.responseCode === 'number' ? raw.responseCode : 0;
    const headers: Record<string, string> = {};
    // The header map's own `set-cookie` copy. It is not written to `headers` here: `cookies` stays the
    // authority, and this is only the fallback for a response where that field came back empty.
    let headerCookie: string = '';
    if (raw.header !== null && raw.header !== undefined && typeof raw.header === 'object') {
        const given: Record<string, string> = raw.header;
        for (const name of Object.keys(given)) {
            const lower: string = name.toLowerCase();
            // The platform's documented home for cookies is `HttpResponse.cookies`, one string, and it is
            // the field B2 trusts. It can also come back EMPTY while the header map still carries the
            // `Set-Cookie` entries - measured on the target device for the sync login's 200 - so that
            // copy is kept aside instead of dropped (T-24).
            if (lower === 'set-cookie') {
                headerCookie = headerText(given[name]);
                continue;
            }
            headers[lower] = headerText(given[name]);
        }
    }
    const fromCookies: string = joinSetCookie(raw.cookies);
    const cookies: string = fromCookies.length > 0 ? fromCookies : joinSetCookie(headerCookie);
    if (cookies.length > 0) {
        headers['set-cookie'] = cookies;
    }
    const text: string = resultText(raw.result);
    if (responseType === RESPONSE_TYPE_ARRAY_BUFFER) {
        return { status: status, headers: headers, body: text };
    }
    if (text.trim().length === 0) {
        return { status: status, headers: headers, body: text };
    }
    try {
        return { status: status, headers: headers, data: JSON.parse(text) as Object };
    } catch (error) {
        return { status: status, headers: headers, body: text };
    }
}

/**
 * The platform gives one string for every `Set-Cookie` it received, with the individual cookies
 * separated by `", "` - and an `Expires` attribute carries a comma of its own
 * (`Expires=Wed, 21 Oct 2026 07:28:00 GMT`). So no comma is a separator by itself and
 * `split(",")` / `split(", ")` are both wrong.
 *
 * The boundary test the contract writes down is used instead: a comma starts a new cookie only
 * when the text after it, up to the next `;` (or the end of the string), itself looks like
 * `name=value` with no whitespace in the name and none in the value. `Wed, 21 Oct 2026 07:28:00 GMT`
 * fails that test (no `=`, spaces) and stays with the cookie it belongs to; `_csrf=xyz` passes it.
 *
 * Each cookie contributes only its `name=value` (everything before its first `;`), trimmed, and the
 * kept ones are joined with `"; "`. An entry that cannot be parsed is dropped, never thrown:
 * `""` in means `""` out, and `""` out is how B2 is told this response carried no cookie.
 */
export function joinSetCookie(cookies: string): string {
    if (typeof cookies !== 'string' || cookies.length === 0) {
        return '';
    }
    const pairs: string[] = [];
    let cookieStart: number = 0;
    let comma: number = cookies.indexOf(',');
    while (comma >= 0) {
        const semicolon: number = cookies.indexOf(';', comma + 1);
        const end: number = semicolon < 0 ? cookies.length : semicolon;
        const candidate: string = cookies.substring(comma + 1, end).trim();
        if (isCookiePair(candidate)) {
            pushCookiePair(cookies.substring(cookieStart, comma), pairs);
            cookieStart = comma + 1;
        }
        comma = cookies.indexOf(',', comma + 1);
    }
    pushCookiePair(cookies.substring(cookieStart), pairs);
    return pairs.join('; ');
}

/** The `name=value` of one cookie: everything before its first `;`, trimmed. */
function pushCookiePair(cookie: string, pairs: string[]): void {
    const semicolon: number = cookie.indexOf(';');
    const pair: string = (semicolon < 0 ? cookie : cookie.substring(0, semicolon)).trim();
    if (isCookiePair(pair)) {
        pairs.push(pair);
    }
}

/**
 * `name=value` with no whitespace on either side and a non-empty name. Used only as the comma
 * boundary test above - never to parse a value, which may legitimately contain `=` (base64 padding)
 * or a space that this test then refuses.
 */
function isCookiePair(candidate: string): boolean {
    const equals: number = candidate.indexOf('=');
    if (equals <= 0) {
        return false;
    }
    const name: string = candidate.substring(0, equals);
    const value: string = candidate.substring(equals + 1);
    return !hasSpace(name) && !hasSpace(value);
}

function hasSpace(text: string): boolean {
    for (let index: number = 0; index < text.length; index++) {
        const character: string = text.charAt(index);
        if (character === ' ' || character === '\t' || character === '\r' || character === '\n') {
            return true;
        }
    }
    return false;
}

/**
 * Only `http:`/`https:` and only with something for a host. The contract refuses every other
 * scheme before a request is made, so that `file:` or `javascript:` cannot be smuggled into the
 * native transport.
 */
function isHttpUrl(url: string): boolean {
    const scheme: RegExp = /^([a-zA-Z][a-zA-Z0-9+.\-]*):\/\//;
    const match: RegExpExecArray | null = scheme.exec(url);
    if (match === null) {
        return false;
    }
    const name: string = match[1].toLowerCase();
    if (name !== 'http' && name !== 'https') {
        return false;
    }
    const rest: string = url.substring(match[0].length);
    const stop: number = firstOf(rest, ['/', '?', '#']);
    const authority: string = stop < 0 ? rest : rest.substring(0, stop);
    return authority.length > 0;
}

function firstOf(text: string, stops: string[]): number {
    let found: number = -1;
    for (const stop of stops) {
        const at: number = text.indexOf(stop);
        if (at >= 0 && (found < 0 || at < found)) {
            found = at;
        }
    }
    return found;
}

/**
 * A response header value as B2 keeps it: "the value as it came". The platform documents the map as
 * strings but can hand over an array when a header appears twice, so both are accepted and nothing
 * is dropped.
 */
function headerText(value: Object): string {
    if (typeof value === 'string') {
        return value as string;
    }
    if (value === null || value === undefined) {
        return '';
    }
    if (Array.isArray(value)) {
        return (value as Array<string>).join(', ');
    }
    return String(value);
}

/** `NativeRawResponse.result` is text by contract; anything else is flattened rather than thrown on. */
function resultText(result: string): string {
    if (typeof result === 'string') {
        return result as string;
    }
    if (result === null || result === undefined) {
        return '';
    }
    return String(result);
}
