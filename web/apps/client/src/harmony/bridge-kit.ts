/**
 * Page-side glue for the native-capability channel, channel C, load order 40 (task T-12).
 *
 * Boundary contract: `docs/design/api/web-nativekit.md` (cited by rule name, never by document
 * version). This file is the caller side of that contract, and it answers one question: how does
 * `kit.<method>(request)` become a Promise?
 *
 *     页面 → 宿主：window.__kitProxy.call(method, requestId, requestJson)     ← 返回值没有意义
 *     宿主 → 页面：window.__triliumHostDeliver('kit-…', jsonText)            ← 答案从这里回
 *
 * The second line is the SHARED delivery point: `30-bridge-http.js` created it and answers `http-`
 * ids through it, and this script adds exactly one `kit` entry to the handler table
 * (`10-host-core.js`'s `register()`). That is why it never creates `__triliumHostDeliver` itself and
 * never assigns to it - a second delivery point would be a second place to keep secure, and the
 * contract forbids it by name ("与 B2 共用的送达点").
 *
 * Why the answer does not come back through the proxy's return value: ArkWeb dispatches an async
 * proxy method and hands the page a dispatch code - measured on the target device on both
 * registration paths, while the request itself went through and the server answered (`web-network.md`
 * §Style, and this contract's §Style repeats it). Each call therefore parks its `resolve`/`reject`
 * here under an id it chose, and the host settles it by calling back.
 *
 * The id is `kit-<32 random digits>-<seq>`: unguessable, because a delivery is addressed by that id
 * alone and a script inside a note could otherwise hand a page an answer it never asked for (the
 * same rule, and the same argument, as channel B's id after task T-25). Only the part before the
 * first `-` is what the delivery point dispatches on.
 *
 * Nothing at the top level touches `window`: the module is imported by `qa/T-12/kit-client.test.mjs`
 * under Node, where a bare touch of `window` is a ReferenceError.
 */

import { register } from './host-core.ts';

/**
 * The four methods the contract still names (§Calls C1, C3, C4 and C7; C2 and C5 are gone, T-28 and
 * T-01). The order is the host's: `printPdf` is appended last, exactly as `KIT_METHODS` has it.
 */
const METHODS = ['pickImage', 'writeClipboard', 'share', 'printPdf'];

/** The prefix the shared delivery point dispatches on. */
const KIND_KIT = 'kit';

/** One delivered answer may not carry more than this many characters (§Format, §Rules 4). */
const MAX_DELIVER_CHARS = 8 * 1024 * 1024;

/**
 * How many calls one page may have parked at once (task T-28).
 *
 * Every parked call is a `resolve`/`reject` pair waiting for the host, and a call the host never
 * answers (an injection that failed on its side, a page that navigated) never leaves on its own. The
 * table used to be a plain `Map` with no ceiling, so a page that kept calling grew it for ever. Past
 * this many, the oldest parked call is settled with `E_INTERNAL` and dropped - see
 * `dropOldestWhenFull`.
 */
const MAX_PENDING = 256;

/**
 * The name this side gives "the page has no native kit".
 *
 * The contract has no name for a missing proxy - `E_UNAVAILABLE` is what the one unbuilt capability
 * answers with, and a channel that is not there at all is the same situation seen from the page: the
 * same name keeps the page's error handling to one branch.
 */
const E_UNAVAILABLE = 'E_UNAVAILABLE';

/** The catch-all both sides share: a call this page gave up on is one of ours going wrong. */
const E_INTERNAL = 'E_INTERNAL';

/** Why the proxy is missing, in words the next reader can act on. */
const NO_PROXY_DETAIL = 'the page has no native kit: window.__kitProxy.call is not there. The host '
    + 'registers it with registerJavaScriptProxy, and the registration only reaches a page that loads '
    + 'after it (web-nativekit.md §Style)';

/** The page's `window`, or `null` where there is none (under Node, and before there is a document). */
function pageWindow() {
    return typeof window === 'undefined' ? null : window;
}

/** Answers parked by id, waiting for the host to call back. */
const pending = new Map();

/** The per-call counter at the end of the id. It only has to be unique, never unguessable. */
let sequence = 0;

/**
 * The unguessable middle of an id.
 *
 * 32 random decimal digits (~106 bits). Decimal rather than hexadecimal because the shape this
 * project's ids have is `kind-<digits>` and the base a number is written in says nothing about how
 * guessable it is; `crypto.getRandomValues` is the page's CSPRNG and the loopback page is a secure
 * context by construction. The fallback is a weaker source, not an off switch.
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
    for (let index = 0; index < 32; index++) {
        out += String(Math.floor(Math.random() * 10));
    }
    return out;
}

/** One id: the channel prefix, the unguessable part, and a counter that makes the id unique. */
function nextId() {
    sequence += 1;
    return KIND_KIT + '-' + requestNonce() + '-' + sequence;
}

/**
 * The request object as the text the proxy takes.
 *
 * A missing or non-object request becomes `{}` rather than `"undefined"`: the host parses this text,
 * and a request with no fields is legal for a method whose fields are all optional. Nothing else is
 * done to it - the request is the method's own shape, and this file is not the place that decides
 * what a method requires (`core/kit-shape.ts` validates on the host side, where the contract puts the
 * validation).
 */
function requestText(request) {
    const given = request !== null && typeof request === 'object' ? request : {};
    return JSON.stringify(given);
}

/**
 * One call: `method` in, a Promise of the host's answer out.
 *
 * The proxy object is read at call time, not captured at install time: the host creates
 * `window.__kitProxy` with `registerJavaScriptProxy`, and the order of "registration reaches the
 * page" and "this script runs" is not something this file may assume.
 *
 * What the proxy RETURNS is thrown away on purpose - it is ArkWeb's dispatch code (§Style). There is
 * no loop, no timer and no retry: one call is one call, and a failure settles as an `Error` carrying
 * the host's own `"E_...: detail"` text.
 */
function call(method, request) {
    const page = pageWindow();
    const proxy = page === null ? undefined : page.__kitProxy;
    if (proxy === undefined || proxy === null || typeof proxy.call !== 'function') {
        // A resolved answer, not a thrown one: a page that calls kit before the host registered it
        // gets a name it can show, not a TypeError with no channel in its message.
        return Promise.resolve({ error: E_UNAVAILABLE + ': ' + NO_PROXY_DETAIL });
    }
    const id = nextId();
    const text = requestText(request);
    return new Promise((resolve, reject) => {
        // Room first, then park: `pending` is a FIFO with a ceiling (task T-28, §Rules 6's other half).
        // A host that never answers - an injection that failed on its side, a page that navigated -
        // used to leave the call parked for the life of the page, one entry per call and no limit. At
        // the ceiling the OLDEST call is settled with a named failure and dropped, so a leak costs one
        // rejected promise instead of the page's memory.
        dropOldestWhenFull();
        pending.set(id, { resolve: resolve, reject: reject });
        try {
            proxy.call(method, id, text);
        } catch (error) {
            // A proxy that throws instead of dispatching is a real failure, and it must not leave the
            // call parked for the life of the page.
            pending.delete(id);
            reject(error);
        }
    });
}

/**
 * Makes room in `pending` by settling and dropping the oldest parked call.
 *
 * `Map` keeps insertion order, which is the only order this needs: the oldest unanswered call is the
 * one that has waited longest, and it is the one a full table should stop waiting for.
 */
function dropOldestWhenFull() {
    while (pending.size >= MAX_PENDING) {
        const oldest = pending.keys().next();
        if (oldest.done === true) {
            return;
        }
        const parked = pending.get(oldest.value);
        pending.delete(oldest.value);
        if (parked !== undefined) {
            parked.reject(new Error(E_INTERNAL + ': ' + MAX_PENDING +
                ' calls were already waiting and this one was the oldest; the host never answered it'));
        }
    }
}

/**
 * The methods the contract still names, each one a thin call with its own name.
 *
 * They are written out rather than generated in a loop so that `kit.pickImage` is a real, findable
 * property: a page-side consumer (tasks T-13 to T-17) has to be able to see which methods exist
 * without knowing how the channel is implemented.
 *
 * `readClipboard` was the second entry until task T-28: the user decided this app does not read the
 * clipboard, so the host refuses the name and this side no longer offers it. `authenticate` was the
 * fourth until task T-01, when the user decided the biometric lock goes: the host refuses that name
 * too, so a method here could only ever answer a refusal - a capability that looks present and is not.
 *
 * `printPdf` is the fourth entry now (task T-02 of job `system-print-export`, §C7). Its caller is the
 * phone's PDF branch in `widgets/NoteDetail.tsx`, not a menu: the page hands the host one request with no
 * fields and then triggers the note's own download, and the host puts that file on the system's print
 * panel - which is also the preview and the "save as PDF". There is no preview of ours any more.
 */
export const kit = {
    pickImage: (request) => call('pickImage', request),
    writeClipboard: (request) => call('writeClipboard', request),
    share: (request) => call('share', request),
    printPdf: (request) => call('printPdf', request)
};

/**
 * This channel's half of the shared delivery point: one answer for one `kit-…` id.
 *
 * Same rules as channel B's `deliverHttp`: an id nobody is waiting for is one log line and a discard
 * (the host may answer a call whose page a navigation has since replaced), a malformed or oversized
 * answer settles that one call with a named failure, and an `{"error": …}` becomes a rejection whose
 * message is the host's own text - `E_CANCELLED` included, because a cancel is an answer the page
 * has to be able to tell apart from a failure.
 */
export function deliverKit(id, jsonText) {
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
    entry.resolve(answer);
}

/**
 * Base64 in, `Blob` out - the page's way of holding an image without keeping the string.
 *
 * The contract's rule for this side is that a base64 image is turned into a `Blob` as soon as it
 * arrives and the string is not held on to (§Rules, "`web` 必须"). Doing that here means every
 * consumer (T-13 first) does it the same way. An empty payload is an empty Blob, not a throw.
 */
export function base64ToBlob(base64, mimeType) {
    const text = typeof base64 === 'string' ? base64 : '';
    const type = typeof mimeType === 'string' && mimeType.length > 0 ? mimeType : 'image/png';
    if (text.length === 0) {
        return new Blob([], { type: type });
    }
    const binary = atob(text);
    const bytes = new Uint8Array(binary.length);
    for (let index = 0; index < binary.length; index++) {
        bytes[index] = binary.charCodeAt(index);
    }
    return new Blob([bytes], { type: type });
}

/**
 * Installs the transport on the page.
 *
 * Appending, never reassigning: `window.__triliumHostApi` is created by `30-bridge-http.js`, which
 * owns the `http` field, and this script adds `kit` beside it (B0.2 - a whole-object assignment here
 * would throw the HTTP transport away and every sync would answer `E_UNAVAILABLE`). The delivery
 * point is not touched at all: this file only registers its `kit` handler with `10-host-core.js`,
 * which is where the shared point looks the handler up.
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
    window.__triliumHostApi.kit = kit;
    register(KIND_KIT, deliverKit);
    return window.__triliumHostApi;
}

/** The method names, for a consumer that has to ask "is this capability there yet?". */
export { METHODS, MAX_PENDING };

// The start-up call, at module evaluation time: the overlay scripts are module scripts injected
// into `<head>` before the bundle, so this runs before any page code can call kit. It runs nothing at
// all under Node, where the unit case imports this file.
if (typeof window !== 'undefined') {
    install();
}
