/**
 * Page-side outbound HTTP glue, load order 30 (task T-09) - channel B's caller side.
 *
 * Boundary contract: `docs/design/api/web-network.md`, channel B (cited by rule, never by document
 * version). This file is the ONLY thing that creates `window.__triliumHostApi` (B0.2), and its `http`
 * field is the transport upstream hands to `registerNativeHttpHandler` when the application boots:
 *
 *     registerNativeHttpHandler(window.__triliumHostApi.http)   // upstream main.ts, claimLeadership()
 *                                                              // has not run yet (B0.3.2)
 *
 * So the object has to exist before upstream's entry script - which is why the start-up call at the
 * bottom of this file runs at module evaluation time. The overlay scripts are injected into `<head>`
 * as ES modules, and their order there is the number prefix and then the document order, so this runs
 * after `10-host-core.js` and before the bundle (`compatibility/README.md`).
 *
 * The two-layer shape is not redundancy. `window.__triliumHost.httpRequest` crosses the JSBridge and
 * therefore takes and returns a STRING; upstream's `NativeHttpHandler` (local-bridge.ts:441-461) takes
 * and returns an OBJECT. `http` is the one place the two meet (B0.3).
 *
 * The answer does NOT come back through that return value. ArkWeb dispatches an async proxy method and
 * hands the page a number - not a Promise - on both registration paths, measured on the target device
 * while the request itself went out and the server answered 200. So the host answers by calling into
 * the page: `http` gives every request an id and parks its `resolve`/`reject` here, and the host calls
 * `window.__triliumHostDeliver(id, answerJson)` through `runJavaScriptExt` when it has one.
 * The outward shape stays exactly what upstream expects: an object in, a Promise of an object out.
 *
 * `__triliumHostDeliver` is the delivery point BOTH channels share (web-network.md v5 B0.2), so it does
 * not know this file: it reads the id's prefix and hands the answer to whoever registered that kind -
 * `http` below, and M4's `kit` from its own script through `10-host-core.js`'s `register()`.
 *
 * Three rules that are easy to break and fatal when broken:
 *
 *  - `{"error": "..."}` from the host becomes a thrown `Error`, and only then does upstream's own
 *    `.catch` turn it into `{type: "HTTP_RESPONSE", id, error}` with a string in `error`
 *    (local-bridge.ts:609-616). Returning the error object instead would look identical here and be
 *    wrong there: the worker would read a response with no status.
 *  - No retry, ever. A push to the sync server is not idempotent, and the engine already has its own
 *    retry policy; a second attempt from here applies the same change twice (contract, Delivery).
 *  - `window.triliumRequestBridge` is not created here or anywhere (ADR 0006 v4): upstream `main.ts`
 *    reads it to pick the native request bridge, and that path calls `removeStaleServiceWorkers()`,
 *    which unregisters the service worker that answers the local API prefix (ADR 0009). Commenting on
 *    the name is fine; a line of code that mentions it is not.
 *
 * Nothing at the top level touches `window`: the module is also imported by `qa/T-09/host-http.test.mjs`
 * under Node, and a bare touch of `window` there is a ReferenceError. Everything that needs the page
 * runs inside `install()`, or behind the `typeof` guard at the bottom.
 */

/** B1's documented default when the engine sends no `responseType`. */
import { register, registered } from './host-core.ts';

/** B1's documented default when the engine sends no `responseType`. */
const DEFAULT_RESPONSE_TYPE = 'text';

/**
 * The name this side gives "the page has no native transport".
 *
 * B3 lists the six names the host may answer with; a missing `window.__triliumHost` is not the host
 * failing, it is the host being absent - but the engine still needs a name for it rather than a
 * TypeError out of `undefined.httpRequest`, which is what reading the proxy unguarded produces.
 */
const E_UNAVAILABLE = 'E_UNAVAILABLE';

/** Why the transport is missing, in words the next reader can act on. */
const NO_TRANSPORT_DETAIL = 'the page has no native HTTP transport: window.__triliumHost.httpRequest '
    + 'is not there. The host registers it with registerJavaScriptProxy, and the registration only '
    + 'reaches a page that loads after it (web-network.md B0.1)';

/**
 * The page's `window`, or `null` where there is none.
 *
 * `null` rather than throwing: under Node there is no `window`, and this module must stay importable
 * there. On a real page the answer is always the one global object.
 */
function pageWindow() {
    return typeof window === 'undefined' ? null : window;
}

/**
 * B1's `responseType`, with its documented default.
 *
 * One reader for the value, because two places now need it: `requestText()` puts it into the request,
 * and `http()` records it on the pending entry. The chunked path uses that record for §4.5's
 * three-way dispatch - and a second copy of "default to text" is how the two would drift apart.
 */
function responseTypeOf(request) {
    const given = request !== null && typeof request === 'object' ? request : {};
    return typeof given.responseType === 'string' && given.responseType.length > 0
        ? given.responseType
        : DEFAULT_RESPONSE_TYPE;
}

/**
 * A B1 request object as the text the host proxy takes.
 *
 * The five fields are B1's own list and nothing is added to them: `method`, `url`, `headers`,
 * `responseType` (defaulted to `"text"` when the engine left it out) and `body` - which is only put
 * there when it is a string, because B1 makes it optional and an invented `""` would put a body on a
 * GET. `body` travels exactly as the engine serialised it: a second `JSON.stringify` would hand the
 * server a quoted string instead of the document it posted.
 */
function requestText(request) {
    const given = request !== null && typeof request === 'object' ? request : {};
    // Typed by what the wire carries, not by the literal below: ody is added only when the request
    // has one, which the anchor era never compiled (.ts now).
    const out: Record<string, unknown> = {
        method: given.method,
        url: given.url,
        headers: given.headers,
        responseType: responseTypeOf(given)
    };
    if (typeof given.body === 'string') {
        out.body = given.body;
    }
    return JSON.stringify(out);
}

/** Answers the host has not delivered yet, keyed by the id this side gave the request. */
const pending = new Map();

/** The ids are the page's, and their prefix is what the shared delivery point dispatches on. */
const KIND_HTTP = 'http';

/**
 * The unguessable part of an id (task T-25, review item 4).
 *
 * The id used to be `http-<counter>`, which anybody - a note's script included - could predict, and a
 * delivery is addressed ONLY by that id: a caller that guesses one can hand the engine an answer it
 * never asked for, or one that was meant for someone else. `crypto.getRandomValues` is the page's
 * CSPRNG, and the loopback page is a secure context by construction (`http://127.0.0.1:19281`), so it
 * is there. The fallback is a weaker source, not an off switch: a counter is what this removes.
 *
 * 32 random decimal digits, ~106 bits of entropy. Decimal, not hex, because the shape the delivery
 * point dispatches on is `http-<digits>` - `qa/T-09/host-http.test.mjs` pins `^http-\d+$` - and an id
 * is no less unguessable for being written in base ten.
 */
function requestNonce() {
    const source = typeof crypto === 'undefined' ? null : crypto;
    let out = '';
    if (source && typeof source.getRandomValues === 'function') {
        const bytes = new Uint8Array(32);
        source.getRandomValues(bytes);
        for (const byte of bytes) {
            out += String(byte % 10);
        }
        return out;
    }
    // No CSPRNG in this engine: `Math.random` twice, mapped to the same width. Still not a counter.
    for (let index = 0; index < 32; index++) {
        out += String(Math.floor(Math.random() * 10));
    }
    return out;
}

/**
 * One delivered answer may not carry more than this many characters (B2, Rules 1).
 *
 * The SAME number as the host's `MAX_DELIVER_CHARS` in `entry/src/main/ets/host/HostRuntime.ets`, and
 * for the same reason: the answer arrives here as one string out of one `runJavaScriptExt` script, so
 * one answer is one literal either side. Whichever ceiling is smaller is the one that decides, and both
 * sides check - the host before it injects, this file after the text has crossed - so the two have to
 * move together or the change only moves the failure.
 *
 * 16 MB, where it used to be 8 (task T-43). It is widened for the sync engine's first run, which pulls
 * the WHOLE database in one answer: a 12.4 MB library travelled fine and was refused with
 * `E_TOO_LARGE: deliver <n>`. This is still a ceiling on ONE answer - not a stream and not chunking -
 * and above it the answer is refused by name with its real length, never cut down to something that
 * parses. A library that outgrows 16 MB needs the contract's split delivery, not a bigger number here.
 */
const MAX_DELIVER_CHARS = 16 * 1024 * 1024;

/**
 * The transport: one B1 request object in, a Promise of one B2 response object out (or a rejection
 * carrying a named failure). That outward shape is upstream's `NativeHttpHandler`, unchanged.
 *
 * The host object is read at call time, not captured at install time, for one reason: it is the host
 * that creates `window.__triliumHost`, possibly before this module and possibly after it. A captured
 * copy would be `undefined` for the whole run while the page looks perfectly healthy.
 *
 * What the proxy method RETURNS is thrown away on purpose - it is ArkWeb's dispatch code, not the
 * answer (B0.1). The promise here is settled by `deliverHttp()` below, when the host calls back.
 *
 * There is no loop, no timer and no retry: a request is sent exactly once, and a failure settles as an
 * `Error` carrying the host's own `"E_...: detail"` text.
 */
export function http(request) {
    const page = pageWindow();
    const host = page === null ? undefined : page.__triliumHost;
    if (host === undefined || host === null || typeof host.httpRequest !== 'function') {
        // A resolved answer, not a thrown one: the caller side's contract test asks for "no TypeError"
        // by name, and a TypeError here reaches the worker as a message with no name in it at all.
        return Promise.resolve({ error: E_UNAVAILABLE + ': ' + NO_TRANSPORT_DETAIL });
    }
    const id = KIND_HTTP + '-' + requestNonce();
    const text = requestText(request);
    return new Promise((resolve, reject) => {
        // `responseType` is recorded here because §4.5's dispatch happens in this file for the chunked
        // path: whether a body is `data` or `body` depends on what the request asked for, and the
        // request text itself is already on its way to the host.
        pending.set(id, { resolve: resolve, reject: reject, responseType: responseTypeOf(request) });
        try {
            host.httpRequest(id, text);
        } catch (error) {
            // A proxy that throws instead of dispatching is a real failure, and it must not leave the
            // request parked in `pending` for the life of the page.
            pending.delete(id);
            reject(error);
        }
    });
}

/**
 * This channel's half of the shared delivery point: one answer for one `http-<n>` id.
 *
 * An id nobody is waiting for is ignored with a line in the log - the host may answer a request whose
 * page a navigation has since replaced, and inventing a request for it would put an answer into the
 * wrong hands. A malformed or oversized answer settles that one request with a named failure rather
 * than throwing here, where the throw would land in the host's injected script and go nowhere.
 */
export function deliverHttp(id, jsonText) {
    const entry = pending.get(id);
    if (entry === undefined) {
        console.info('[HOSTDELIVER] unknown id ' + String(id));
        return;
    }
    pending.delete(id);
    if (typeof jsonText !== 'string') {
        entry.reject(new Error('E_INTERNAL: the delivered answer is not text'));
        return;
    }
    if (jsonText.length > MAX_DELIVER_CHARS) {
        entry.reject(new Error('E_TOO_LARGE: deliver ' + jsonText.length));
        return;
    }
    let answer;
    try {
        answer = JSON.parse(jsonText);
    } catch (error) {
        entry.reject(new Error('E_INTERNAL: bad deliver json'));
        return;
    }
    if (answer !== null && typeof answer === 'object' && typeof answer.error === 'string') {
        entry.reject(new Error(answer.error));
        return;
    }
    settleAnswer(entry, answer);
}

/**
 * The one place an answer is logged and resolved - shared by the single path and the chunked one.
 *
 * The sync engine keeps its session in `cookieJar.header`, fed from this header, and this line is the
 * only witness that a login's `set-cookie` survived the trip through the native transport. It is
 * therefore evidence read off the device by its own text (M3's login proof counts it), which is why the
 * two paths share one copy (§4.5, Rules 22): a chunked answer that skipped it would make the evidence
 * say "no cookie was ever seen" while the session worked.
 *
 * Name and length only: a cookie value is a credential, and the contract forbids putting a body or a
 * header value into the log.
 */
function settleAnswer(entry, answer) {
    const setCookie = answer !== null && typeof answer === 'object' && answer.headers !== null &&
        typeof answer.headers === 'object' ? answer.headers['set-cookie'] : undefined;
    if (typeof setCookie === 'string' && setCookie.length > 0) {
        console.info('[HTTP] set-cookie seen chars=' + setCookie.length);
    } else {
        console.info('[HTTP] no set-cookie');
    }
    entry.resolve(answer);
}

/**
 * The chunked path's settle point: §4.3's "收到最后一帧" and every named failure of the assembly.
 *
 * `31-deliver-chunks.js` calls it with the head frame's text and the joined body, and with
 * `{"error":"E_CHUNK_…"}` as the head when the assembly itself failed. The named failure travels the
 * same way the host's failures do - `Error("E_CHUNK_INCOMPLETE: …")` out of here, `{error: "…"}` at the
 * engine (Rules 23: never rewritten into `E_INTERNAL`).
 *
 * Why the body is dispatched here rather than in the assembler: §4.5's three-way rule is the SAME rule
 * the host applies to a small answer, and this file is where the answer object is built. The split is
 * the contract's own trade (§4.6): the host does not parse a large body, so the page parses it - once,
 * here.
 */
export function settleChunked(id, headJson, bodyText) {
    const entry = pending.get(id);
    if (entry === undefined) {
        console.info('[HOSTDELIVER] unknown id ' + String(id));
        return false;
    }
    pending.delete(id);
    if (typeof headJson !== 'string') {
        entry.reject(new Error('E_INTERNAL: the chunked head is not text'));
        return true;
    }
    let head;
    try {
        head = JSON.parse(headJson);
    } catch (error) {
        entry.reject(new Error('E_INTERNAL: bad chunked head json'));
        return true;
    }
    if (head !== null && typeof head === 'object' && typeof head.error === 'string') {
        // The assembly's own failures (E_CHUNK_BAD / E_CHUNK_INCOMPLETE / E_TOO_LARGE) arrive as a head
        // frame carrying `error`, so they reach the engine with their own names.
        entry.reject(new Error(head.error));
        return true;
    }
    const holding = head !== null && typeof head === 'object' ? head : {};
    settleAnswer(entry, chunkedAnswer(entry.responseType, holding.status, holding.headers, bodyText));
    return true;
}

/**
 * §4.5's three-way dispatch, in the contract's own order.
 *
 * The order is not cosmetic: `arraybuffer` is decided FIRST, because a binary body is base64 text and
 * the page neither decodes nor inspects it - a JSON-looking base64 string must stay in `body`. Then a
 * body of LENGTH 0 is `body: ""`, then JSON becomes `data`, and anything else is the text itself.
 *
 * `body` here means the raw text, character for character (§B2 "只有空白字符的正文", v12): the empty case
 * is `length === 0` and NOTHING is trimmed. A body that only holds whitespace fails `JSON.parse` and
 * travels verbatim in `body`, which is what the host's `toContractResponse()` does with `body: text`.
 * That is the one cell where the two routes could disagree, and both sides now settle it the same way.
 */
function chunkedAnswer(responseType, status, headers, bodyText) {
    const body = typeof bodyText === 'string' ? bodyText : '';
    if (responseType === 'arraybuffer') {
        return { status: status, headers: headers, body: body };
    }
    if (body.length === 0) {
        return { status: status, headers: headers, body: '' };
    }
    try {
        return { status: status, headers: headers, data: JSON.parse(body) };
    } catch (error) {
        return { status: status, headers: headers, body: body };
    }
}

/**
 * The one delivery point both channels share (B0.2 v5): the host calls it as
 * `window.__triliumHostDeliver(id, jsonText)`.
 *
 * It hands the answer to the kind named by the id's prefix, and nothing else: `http` is registered
 * below, `kit` by its own script through `10-host-core.js`'s `register()`. An unknown prefix or an id
 * nobody claims is one log line and a discard - never a throw, and never a queue (Rules 3).
 */
export function deliver(id, jsonText) {
    const text = String(id);
    const dash = text.indexOf('-');
    const kind = dash > 0 ? text.substring(0, dash) : '';
    const handler = registered(kind);
    if (handler === undefined) {
        console.info('[HOSTDELIVER] unknown id ' + text);
        return;
    }
    handler(id, jsonText);
}

/**
 * Installs the api on the page and answers it.
 *
 * Appending, never reassigning: `window.__triliumHostApi` is created by this file and field-appended by
 * whoever comes later (B0.2), and a later script's field - M4's `kit` transport lives in the same
 * object - would be thrown away by a whole-object assignment here. Both globals this file owns are
 * created once and never replaced (B0.2: nobody may reassign them, and that includes this file).
 *
 * The `typeof window` guard is what makes the module importable under Node: `install()` then answers
 * `null` and changes nothing, which is also the honest answer to "installed into what?".
 */
export function install() {
    if (typeof window === 'undefined') {
        return null;
    }
    if (window.__triliumHostApi === undefined || window.__triliumHostApi === null) {
        window.__triliumHostApi = {};
    }
    window.__triliumHostApi.http = http;
    if (window.__triliumHostDeliver === undefined || window.__triliumHostDeliver === null) {
        window.__triliumHostDeliver = deliver;
    }
    register(KIND_HTTP, deliverHttp);
    return window.__triliumHostApi;
}
// The start-up call. It runs when the module is evaluated in the page - before upstream's entry script,
// because both are module scripts and this one sits earlier in the document - and it runs nothing at all
// under Node, where the unit case imports this file.
// The start-up call. It runs when the module is evaluated in the page - before upstream's entry
// script - and it runs nothing at all under Node, where the unit case imports this file.
//
// The marker is what keeps the migration single-brained: the overlay may hold it during the
// migration (its copy is in `<head>` and runs first); after the overlay is deleted the bundle
// takes it. Only `install()` is gated - `register()` is per module instance, so gating it here
// would leave the kit handlers in a map nobody dispatches from.
if (typeof window !== 'undefined' && !window.__triliumHarmonyPlumbing) {
    window.__triliumHarmonyPlumbing = true;
    install();
}
