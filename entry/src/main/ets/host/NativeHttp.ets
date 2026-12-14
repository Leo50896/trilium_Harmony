import { http } from '@kit.NetworkKit';
import { BusinessError } from '@kit.BasicServicesKit';
import { util } from '@kit.ArkTS';

import { toNativeOptions, toContractResponse, toContractError, HttpRequestInput, NativeRawResponse, NativeRequestOptions, ContractResponse } from '../core/http-shape';
import { isAllowedDestination, isAllowedRedirect, E_HOST_NOT_ALLOWED } from '../core/http-destination';
import { planDelivery, headAnswerText, PreparedAnswer, DELIVERY_SINGLE, DELIVERY_CHUNKED, DELIVERY_REFUSE } from '../core/deliver-plan';
import { safeLogText } from '../core/serve-plan';

/**
 * The half of the native HTTP transport that needs the network (task T-08, half B).
 *
 * Boundary contract: docs/design/api/web-network.md, channel B (cited by rule name, never by
 * document version). This file is the callee of B0.1: the host registers a proxy method named
 * `httpRequest` (that happens in `HostRuntime.ets`, T-09's file), and that method is a thin
 * wrapper around `handleHttpRequest` below. The two names are deliberately different - the page
 * only ever sees `httpRequest`, and `handleHttpRequest` is never registered anywhere.
 *
 * Two rules shape everything here:
 * - the promise NEVER rejects (B3). The proxy layer turns a thrown exception into a sentence with
 *   no name in it, so every failure leaves as `{"error":"E_...: ..."}` text instead.
 * - an HTTP 4xx/5xx is a normal answer, not a failure. Only the transport can fail.
 *
 * A third rule is the reason this file logs so little: the requested headers carry the engine's
 * `Cookie`, `trilium-cred` and `trilium-totp`, so no request header and no response header is ever
 * written to hilog. What is logged is the method, the URL without its query string, the status and
 * the named error - enough to debug, nothing that is a credential.
 *
 * What this file answers with changed in T-46: `handleHttpRequest` used to answer the answer TEXT, and
 * now answers a delivery plan (`PreparedAnswer`, contract §B0.1, ADR 0014 replacing ADR 0008 §5.1 on
 * this one point). The reason is a size, not a taste: a body over one frame must not be parsed here
 * (§4.6), and "how big is this answer" has to be known BEFORE the answer is built. So the body is
 * measured, the route is decided, and only the route that fits in one script pays for being parsed.
 */

/**
 * The platform's error codes for `request()` (`@ohos.net.http.d.ts`). B3 gives each of its six
 * names a meaning, and these codes are the only thing that says *why* a request died: the timeout
 * and the oversize body have their own names, the "could not reach the server" family maps to
 * `E_NETWORK`, and anything else is `E_INTERNAL`.
 */
const CODE_TIMEOUT: number = 2300028;
const CODE_TOO_LARGE: number = 2300063;
const CODE_NO_HOST: number = 2300006;
const CODE_NO_PROXY_HOST: number = 2300005;
const CODE_NO_CONNECT: number = 2300007;
const CODE_SERVER_SILENT: number = 2300052;
const CODE_SEND_FAILED: number = 2300055;
const CODE_RECEIVE_FAILED: number = 2300056;
const CODE_CLEARTEXT_BLOCKED: number = 2300997;
const CODE_DOMAIN_NOT_ALLOWED: number = 2300998;

/**
 * The destinations this process may send a request to (task T-25).
 *
 * It is the host's own list, kept where the page cannot write it (`host/HostRuntime.ets` persists it
 * in the application's preferences and refreshes it from the page's own option once per launch), and
 * it is deliberately NOT read from the request: a request that could name its own destination would
 * be no allowlist at all. The list starts empty, which allows nothing - a transport that has not been
 * told which server this app belongs to must not send the session cookie anywhere.
 */
let allowedOrigins: string[] = [];

/** Replaces the allowlist. Called by `HostRuntime` only - nothing on the page side reaches it. */
export function setAllowedDestinations(origins: string[]): void {
    allowedOrigins = origins === null || origins === undefined ? [] : origins.slice(0);
}

/** The allowlist as it stands, for the host's own log lines and its own evidence. */
export function allowedDestinations(): string[] {
    return allowedOrigins.slice(0);
}


/**
 * One request, one answer, as B1 in and a delivery plan out (§B0.1; B2's response or B3's failure
 * inside that plan, for the route that carries it in one script).
 *
 * `requestJson` is the request text the page's glue produced. Nothing here retries, and the request
 * body is passed through untouched: a push to the sync server is not idempotent, so a silent second
 * attempt would apply the same change twice.
 *
 * The plan's `kind` is decided by `core/deliver-plan.ts` from the body's length alone, before anything
 * parses it: `single` (the v9 route, one answer and one script), `chunked` (a head frame plus the body
 * cut into frames, the body carried exactly as it arrived), or `refuse` (no frame at all - the
 * delivery point answers `E_TOO_LARGE` with the body's real length).
 */
export async function handleHttpRequest(requestJson: string): Promise<PreparedAnswer> {
    let input: HttpRequestInput;
    try {
        input = JSON.parse(requestJson) as HttpRequestInput;
    } catch (error) {
        return NativeHttp.failure('E_INVALID_REQUEST', 'request is not JSON');
    }
    if (input === null || input === undefined) {
        return NativeHttp.failure('E_INVALID_REQUEST', 'request must be an object');
    }
    const responseType: string = typeof input.responseType === 'string' && input.responseType.length > 0
        ? input.responseType : 'text';
    let native: NativeRequestOptions;
    let options: http.HttpRequestOptions;
    try {
        native = toNativeOptions(input);
        options = {
            method: NativeHttp.methodOf(native.method),
            extraData: native.extraData,
            expectDataType: native.expectDataType as http.HttpDataType,
            connectTimeout: native.connectTimeout,
            readTimeout: native.readTimeout,
            usingProtocol: native.usingProtocol as http.HttpProtocol,
            maxLimit: native.maxLimit,
            header: native.headers
        };
    } catch (error) {
        // `toNativeOptions` refuses only a request this host will not send, and it already named the
        // reason with the `E_...: ` prefix B3 uses. The message is its own detail.
        const message: string = NativeHttp.messageOf(error);
        console.error('[NET-ERROR] options ' + safeLogText(message));
        return NativeHttp.fromMessage(message, 'E_INVALID_REQUEST');
    }
    // T-25: the address the page asked for is checked against the host's own list before anything
    // leaves the process. `toNativeOptions` above only proved it is an `http(s)` address with a host
    // in it, which every address a note's script could invent also is.
    if (!isAllowedDestination(native.url, allowedDestinations())) {
        const shown: string = NativeHttp.summarize(native.url);
        console.error('[NET-ERROR] destination refused name=' + E_HOST_NOT_ALLOWED +
            ' method=' + native.method + ' url=' + shown +
            ' allowed=' + allowedDestinations().length);
        return NativeHttp.failure(E_HOST_NOT_ALLOWED, 'not a destination this app may reach: ' + shown);
    }
    const request: http.HttpRequest = http.createHttp();
    // T-25: the platform follows up to thirty redirects by itself, so checking the address we asked
    // for is not enough - a `302` to another host would carry the request (and its `Cookie`,
    // `trilium-cred` and `trilium-totp`) wherever the server said to go. The interceptor sees every
    // hop BEFORE it is sent and refuses the ones that leave the allowlisted host.
    const guard: RedirectGuard = new RedirectGuard();
    NativeHttp.installRedirectGuard(request, guard);
    const started: number = Date.now();
    try {
        // No `maxRedirects` here: it is `@since 23`, this project targets 22, and the platform
        // already follows redirects (default 30) and reports the final status. The hop-by-hop check
        // above is what limits that following, not a platform option.
        const response: http.HttpResponse = await request.request(native.url, options);
        if (guard.refused !== '') {
            // The chain stopped at a hop this host will not take, so the platform's answer is the
            // `3xx` it was told not to follow. The page gets a name instead of a redirect it cannot
            // act on.
            console.error('[NET-ERROR] destination refused name=' + E_HOST_NOT_ALLOWED +
                ' ms=' + (Date.now() - started) + ' method=' + native.method +
                ' url=' + NativeHttp.summarize(guard.refused));
            return NativeHttp.failure(E_HOST_NOT_ALLOWED,
                'refused to follow a redirect to ' + NativeHttp.summarize(guard.refused));
        }
        const raw: NativeRawResponse = {
            responseCode: response.responseCode as number,
            header: NativeHttp.toHeaderRecord(response.header),
            cookies: response.cookies ?? '',
            result: NativeHttp.toBodyText(response.result)
        };
        // T-46: the route is decided from the body's LENGTH, before anything parses it (§4.1). Taking
        // the plan first is what keeps a 60 MB body from being held as text, as a parsed object and as
        // a re-serialised answer all at once (§4.6) - the two extra copies are the whole reason this
        // task exists.
        const body: string = raw.result;
        const plan: PreparedAnswer = planDelivery(body);
        let prepared: PreparedAnswer;
        if (plan.kind === DELIVERY_REFUSE) {
            // No frame is sent for this one. The delivery point answers a single `E_TOO_LARGE` carrying
            // the body's real length (§4.4) - refused whole, never cut down to something that parses.
            prepared = plan;
        } else if (plan.kind === DELIVERY_CHUNKED) {
            // Only the status and the header half of B2 are needed here, and `arraybuffer` is the one
            // responseType that `toContractResponse` answers without parsing the body. The body itself
            // travels as the text it arrived as, in `plan.body`.
            const half: ContractResponse = toContractResponse(raw, 'arraybuffer');
            prepared = {
                kind: plan.kind,
                text: headAnswerText(half.status, half.headers, plan.chars),
                body: plan.body,
                chars: plan.chars,
                bounds: plan.bounds,
                frames: plan.frames
            };
        } else {
            // The v9 route, byte for byte: one answer, parsed here and serialised once. Every piece of
            // evidence this project has came through exactly these three lines.
            const answer: ContractResponse = toContractResponse(raw, responseType);
            prepared = {
                kind: plan.kind,
                text: JSON.stringify(answer),
                body: '',
                chars: 0,
                bounds: [],
                frames: 0
            };
        }
        // `chars` means the same thing on all three routes - the size of what actually has to cross the
        // bridge - so the evidence line of a split answer reports the body and a single answer reports
        // its answer text. `delivery` and `frames` are what tells the two apart in hilog (T-46).
        const chars: number = plan.kind === DELIVERY_SINGLE ? prepared.text.length : plan.chars;
        console.info('[NET] http status=' + raw.responseCode + ' ms=' + (Date.now() - started) +
            ' chars=' + chars + ' delivery=' + plan.kind + ' frames=' + plan.frames +
            ' method=' + native.method + ' url=' + NativeHttp.summarize(native.url));
        return prepared;
    } catch (error) {
        const failure: BusinessError = error as BusinessError;
        const code: number = typeof failure.code === 'number' ? failure.code : -1;
        const name: string = NativeHttp.nameOf(code);
        console.error('[NET-ERROR] http code=' + code + ' name=' + name +
            ' ms=' + (Date.now() - started) + ' method=' + native.method +
            ' url=' + NativeHttp.summarize(native.url));
        return NativeHttp.failure(name, NativeHttp.detailOf(code, failure.message));
    } finally {
        // The SDK asks for this explicitly: an undestroyed request leaks its resources, and the sync
        // engine makes many of them.
        request.destroy();
    }
}

/**
 * Helpers for the one function above. Not exported on purpose: the ADR pins exactly one export
 * for this file, `handleHttpRequest`, and the proxy registration must not grow a second name.
 */
class NativeHttp {
    /** `HttpRequestOptions.method` is the platform enum, so the method string is mapped explicitly. */
    static methodOf(method: string): http.RequestMethod {
        const upper: string = method.toUpperCase();
        if (upper === 'GET') {
            return http.RequestMethod.GET;
        }
        if (upper === 'HEAD') {
            return http.RequestMethod.HEAD;
        }
        if (upper === 'POST') {
            return http.RequestMethod.POST;
        }
        if (upper === 'PUT') {
            return http.RequestMethod.PUT;
        }
        if (upper === 'DELETE') {
            return http.RequestMethod.DELETE;
        }
        if (upper === 'OPTIONS') {
            return http.RequestMethod.OPTIONS;
        }
        // `TRACE` and `CONNECT` were mapped here and are gone on purpose (T-25, review item 4): a
        // sync engine never sends either, and `CONNECT` turns the transport into a proxy for anybody
        // who can reach it.
        // `PATCH` exists in the SDK's enum only since API 26, which this project does not target.
        // Refusing it by name is honest; silently sending GET instead would turn a write into a
        // read the user believes succeeded.
        throw new Error('E_INVALID_REQUEST: unsupported method ' + upper);
    }

    /**
     * Attaches the hop-by-hop guard (declared below) to one request.
     *
     * `HttpInterceptorChain` is `@since 22` and this app's target is 22, so on every supported device
     * the guard is in place. A platform that cannot build the chain is reported and the request still
     * goes out: the first-address check has already run, and failing every sync over a platform
     * version would be a worse trade than following that platform's own redirects. The line below is
     * the one to look for in hilog when a redirect has to be explained.
     */
    static installRedirectGuard(request: http.HttpRequest, guard: RedirectGuard): void {
        try {
            const chain: http.HttpInterceptorChain = new http.HttpInterceptorChain();
            chain.addChain([guard]);
            const attached: boolean = chain.apply(request);
            if (!attached) {
                console.error('[NET-ERROR] redirect guard not attached: the platform refused the chain');
            }
        } catch (error) {
            const failure: BusinessError = error as BusinessError;
            console.error('[NET-ERROR] redirect guard unavailable code=' +
                (typeof failure.code === 'number' ? failure.code : -1) + ' msg=' + safeLogText(failure.message));
        }
    }

    /**
     * `HttpResponse.header` is documented as "a string in JSON format" in the SDK's prose for older
     * releases and as a header object for current ones. One round trip through JSON text accepts
     * both, and copying the keys is also what keeps the platform's object out of the pure half.
     */
    static toHeaderRecord(header: Object): Record<string, string> {
        const record: Record<string, string> = {};
        try {
            const text: string = typeof header === 'string' ? (header as string) : JSON.stringify(header);
            const book: Record<string, string> = JSON.parse(text) as Record<string, string>;
            for (const name of Object.keys(book)) {
                record[name] = book[name];
            }
        } catch (error) {
            // B2 requires a `headers` object, and an empty one is still an object. A header in a shape
            // this code does not know must not turn a 200 into a failure - but it is worth one line,
            // with no header value in it.
            console.error('[NET-ERROR] header msg=response header was not a JSON object');
        }
        return record;
    }

    /**
     * The response body as B2 wants it: text stays text, and a binary body becomes base64 because
     * it has to cross the JSBridge as a string. The platform returns an `ArrayBuffer` when the
     * request asked for `arraybuffer`, and that is the only binary case.
     */
    static toBodyText(result: string | Object | ArrayBuffer): string {
        if (typeof result === 'string') {
            return result as string;
        }
        if (result instanceof ArrayBuffer) {
            return new util.Base64Helper().encodeToStringSync(new Uint8Array(result));
        }
        // `expectDataType: OBJECT` is never requested, so this is defensive only: flattening keeps
        // the promise of "a string always comes back" rather than throwing inside the proxy method.
        return JSON.stringify(result);
    }

    /** B3's names, from the only thing that distinguishes them: the platform's code. */
    static nameOf(code: number): string {
        if (code === CODE_TIMEOUT) {
            return 'E_TIMEOUT';
        }
        if (code === CODE_TOO_LARGE) {
            return 'E_TOO_LARGE';
        }
        if (code === CODE_NO_HOST || code === CODE_NO_PROXY_HOST || code === CODE_NO_CONNECT ||
            code === CODE_SERVER_SILENT || code === CODE_SEND_FAILED || code === CODE_RECEIVE_FAILED ||
            code === CODE_CLEARTEXT_BLOCKED || code === CODE_DOMAIN_NOT_ALLOWED) {
            return 'E_NETWORK';
        }
        return 'E_INTERNAL';
    }

    /**
     * The detail after the colon. It is the platform's own message plus its code - never a request
     * header, never a body - so the page can show something specific without leaking a credential
     * into a log or a dialog.
     */
    static detailOf(code: number, message: string): string {
        const own: string = typeof message === 'string' && message.length > 0 ? message : 'request failed';
        return own + ' (code ' + code + ')';
    }

    static messageOf(error: Object): string {
        const failure: BusinessError = error as BusinessError;
        if (failure.message !== null && failure.message !== undefined && failure.message.length > 0) {
            return failure.message;
        }
        return String(error);
    }

    /** `<code>: <detail>` in, a one-script answer carrying `{"error":"<code>: <detail>"}` out. */
    static fromMessage(message: string, fallbackCode: string): PreparedAnswer {
        const colon: number = message.indexOf(': ');
        if (colon <= 0) {
            return NativeHttp.failure(fallbackCode, message);
        }
        const code: string = message.substring(0, colon);
        const detail: string = message.substring(colon + 2);
        const named: string = code.startsWith('E_') ? code : fallbackCode;
        return NativeHttp.failure(named, detail);
    }

    /**
     * A named failure, as the plan that carries it: the single route, because an error text is a few
     * dozen characters and the page turns exactly that text into a thrown Error (B3). A failure never
     * becomes a frame sequence - there is no body to cut.
     */
    static failure(code: string, detail: string): PreparedAnswer {
        return {
            kind: DELIVERY_SINGLE,
            text: JSON.stringify(toContractError(code, detail)),
            body: '',
            chars: 0,
            bounds: [],
            frames: 0
        };
    }

    /**
     * The URL as it may appear in hilog: no query string, no fragment, and then `safeLogText`.
     *
     * The sync endpoints carry identifiers in the path, which is useful in evidence; the query string
     * is where a future token would end up, so it is dropped before the line is written. What is left
     * is still text a page chose, so it goes through the same sanitiser every other piece of
     * page-influenced text in this project goes through (`core/serve-plan.ts`, T-25): control
     * characters - a carriage return that would forge a whole extra log line, for instance - become
     * `?`, and the result is cut at 200 characters.
     */
    static summarize(url: string): string {
        const text: string = typeof url === 'string' ? url : '';
        const hash: number = text.indexOf('#');
        const withoutFragment: string = hash < 0 ? text : text.substring(0, hash);
        const query: number = withoutFragment.indexOf('?');
        return safeLogText(query < 0 ? withoutFragment : withoutFragment.substring(0, query));
    }
}

/**
 * The hop-by-hop destination check (T-25), one instance per request.
 *
 * `interceptorType` is `REDIRECTION`, so the platform calls it once per redirect it is about to
 * follow, with the address it is about to ask (`HttpRequestContext.url`). Answering `false` stops the
 * chain and hands this request back the `3xx` unchanged, which `handleHttpRequest` turns into
 * `E_HOST_NOT_ALLOWED` rather than passing a redirect to the page.
 *
 * Why this and not a platform option: `maxRedirects` (`@since 23`) would be the one-line answer, but
 * this app targets API 22, and it would also refuse the redirects an operator's own server
 * legitimately makes (`http` -> `https` on the same machine, a moved endpoint). This guard decides
 * per hop instead, and `isAllowedRedirect` is where the rule is written down.
 */
class RedirectGuard implements http.HttpInterceptor {
    interceptorType: http.InterceptorType = http.InterceptorType.REDIRECTION;
    /** The first hop that was refused, or `''` when every hop stayed inside the allowlist. */
    refused: string = '';

    async interceptorHandle(reqContext: http.HttpRequestContext, rspContext: http.HttpResponse): Promise<boolean> {
        const next: string = reqContext === null || reqContext === undefined ? '' : reqContext.url;
        if (isAllowedRedirect(next, allowedDestinations())) {
            return true;
        }
        this.refused = next;
        console.error('[NET-ERROR] redirect refused url=' + safeLogText(next));
        return false;
    }
}
