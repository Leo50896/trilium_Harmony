/**
 * Pure request planning for the loopback HTTP server (task T-19).
 *
 * Boundary contract: docs/design/api/web-host.md, call C1 (cited by rule name,
 * never by document version - the version moves every round)
 * (`GET|HEAD <asset path>`) - the same table the scheme handler answers, only the
 * transport changed. `asset-map.ts` (T-01) stays the scheme route's copy of that
 * table; this file is the HTTP route's copy, and `qa/T-19/serve-plan.test.mjs`
 * cross-checks the two against each other so the table cannot drift.
 *
 * Why the MIME table is repeated here instead of imported from `asset-map.ts`:
 * this file is imported directly by Node from `qa/T-19/serve-plan.test.mjs`, and
 * Node's ESM resolver needs a full specifier (`./asset-map.ts`) that the ArkTS
 * build does not accept in the same form. One table per route, one test proving
 * they agree.
 *
 * No `@ohos.*`, no `enum`, no `namespace`, no constructor parameter properties
 * (tasks.md "pure logic file rule").
 */

export const MIME_HTML: string = 'text/html; charset=utf-8';
export const MIME_JS: string = 'text/javascript; charset=utf-8';
export const MIME_CSS: string = 'text/css; charset=utf-8';
export const MIME_JSON: string = 'application/json; charset=utf-8';
export const MIME_WASM: string = 'application/wasm';
export const MIME_SVG: string = 'image/svg+xml';
export const MIME_PDF: string = 'application/pdf';
export const MIME_TEXT: string = 'text/plain; charset=utf-8';
export const MIME_FALLBACK: string = 'application/octet-stream';
/**
 * The two rows T-20 added (Q-04 item 2): `dist/index.html` really does reference
 * `<link rel="shortcut icon" href="favicon.ico">` and
 * `<link rel="manifest" href="manifest.webmanifest">`, so both were arriving as
 * `application/octet-stream` and T-01's caller-side case stayed red for a reason
 * that had nothing to do with the bundle being misplaced.
 */
export const MIME_ICON: string = 'image/x-icon';
export const MIME_MANIFEST: string = 'application/manifest+json';

export const CACHE_NO_CACHE: string = 'no-cache';
export const CACHE_IMMUTABLE: string = 'max-age=31536000, immutable';

export const STATUS_OK: number = 200;
export const STATUS_BAD_REQUEST: number = 400;
export const STATUS_FORBIDDEN: number = 403;
export const STATUS_NOT_FOUND: number = 404;
export const STATUS_METHOD_NOT_ALLOWED: number = 405;
export const STATUS_READ_FAILED: number = 500;

// ---------------------------------------------------------------------------
// Hardening limits (security review of T-20, blocking finding)
//
// The server listens on `127.0.0.1`, so every process on the device can reach it.
// Without these four bounds, one such process could hold the app down by opening
// connections and never finishing a request.
// ---------------------------------------------------------------------------

/** Longest request head accepted. A head that grows past this answers 400. */
export const MAX_REQUEST_HEAD_BYTES: number = 8 * 1024;
/** Most connections kept at once; a 33rd is closed immediately. */
export const MAX_CONNECTIONS: number = 32;
/** A connection that sends nothing for this long is closed. */
export const CONNECTION_IDLE_TIMEOUT_MS: number = 10000;
/** Most characters of untrusted text written to hilog. */
export const LOG_TEXT_MAX: number = 200;

export const HEAD_INCOMPLETE: string = 'incomplete';
export const HEAD_COMPLETE: string = 'complete';
export const HEAD_TOO_LARGE: string = 'too-large';

const HEAD_TERMINATOR: string = '\r\n\r\n';

const PROBE_PREFIX: string = '/probe/';
const STANDALONE_PREFIX: string = 'standalone/';

/**
 * The page the host navigates to (contract C2, T-20 onwards). It lives here, next
 * to the mapping that has to understand it, so the .ets file and the tests read
 * one value instead of two literals that can drift.
 *
 * **It must stay at the root.** Upstream registers its worker as
 * `./sw.js` with `scope: "/"`, and a worker's default scope ceiling is its own
 * directory - so serving the entry from `/standalone/index.html` would cap the
 * scope at `/standalone/` and the registration would be refused (ADR 0009;
 * see C1's "sw.js 的三条硬要求" row).
 */
export const ENTRY_PATH: string = '/index.html?mobile';

/**
 * Channel A (contract §Rules 8): `/api/...` is answered by the
 * page's own Service Worker, never by this server. The server still answers 404
 * - it must not serve these - but it names the failure in hilog, because the
 * symptom of a worker that never registered is "the page looks fine and every
 * image is broken", and that line is the only clue pointing at the real cause.
 */
export function isChannelAPath(pathname: string): boolean {
    const path: string = pathnameOnly(pathname);
    return path === '/api' || path.startsWith('/api/');
}

/** One answer the loopback server can send for a request (contract C1). */
export interface ServePlan {
    status: number;
    rawfilePath: string;
    mimeType: string;
    cacheControl: string;
    /** Non-empty only for the named error statuses; 200 answers stream the file. */
    body: string;
}

/**
 * What the server lends to the mapping:
 * - `standalone`: whether a `dist` bundle is packed into `rawfile/standalone/`.
 *   T-19 has none, so every `/standalone/**` and every un-prefixed path answers
 *   404; T-20 flips this one flag and touches nothing else here.
 * - `exists`: answers "is this rawfile readable", and throws on a genuine read
 *   failure, which becomes the 500 branch.
 */
export interface ServeOptions {
    standalone: boolean;
    exists: (rawfilePath: string) => boolean;
    /**
     * Whether the probe subtree may be served on this origin.
     *
     * The running product passes `false` (see `AssetHttpServer`): sharing an
     * origin with the probe page is how a probe service worker ends up answering
     * the product's requests - "the page looks fine and every image is broken".
     *
     * **Omitted means NOT served.** This default used to be the other way round -
     * a caller that forgot the flag served the probe subtree - which is the wrong
     * way for a switch whose "on" position costs a shared origin (T-23, fail-open
     * fix). Only an explicit `true` serves it, and only the T-19 stage of the
     * table comparison has a reason to say so.
     */
    probeServed?: boolean;
}

/** Maps one HTTP request onto a rawfile path plus the contract's answer. */
export function planServe(pathname: string, method: string, options: ServeOptions): ServePlan {
    const verb: string = method === undefined || method === null ? 'GET' : method.toUpperCase();
    if (verb !== 'GET' && verb !== 'HEAD') {
        return textPlan(STATUS_METHOD_NOT_ALLOWED, 'method not allowed: ' + verb);
    }
    const path: string = pathnameOnly(pathname);
    if (isUnsafePath(path)) {
        return textPlan(STATUS_FORBIDDEN, 'forbidden path');
    }
    const rawfilePath: string = toRawfilePath(path, options.standalone, options.probeServed);
    if (rawfilePath === '') {
        // In this stage the path only maps into the dist tree, which does not
        // exist yet: the contract's "not found" answer, named after the request.
        return textPlan(STATUS_NOT_FOUND, 'not found: ' + path);
    }
    let present: boolean = false;
    try {
        present = options.exists(rawfilePath);
    } catch (error) {
        return textPlan(STATUS_READ_FAILED, 'read failed: ' + messageOf(error));
    }
    if (!present) {
        return textPlan(STATUS_NOT_FOUND, 'not found: ' + path);
    }
    return {
        status: STATUS_OK,
        rawfilePath: rawfilePath,
        mimeType: mimeTypeFor(rawfilePath),
        cacheControl: cacheControlFor(rawfilePath),
        body: ''
    };
}

/**
 * `/probe/...` is the probe subtree and is served only when the caller says so.
 * Everything else lands under `standalone/` - the dist tree - and answers `''`
 * while `options.standalone` is false, which `planServe` turns into the 404 above.
 *
 * `probeServed` is fail-closed: `true` and nothing else serves `/probe/**`. An
 * omitted argument used to serve it, and a caller that is a few characters short
 * of writing `probeServed: false` should not be able to open the probe subtree on
 * the product's origin by accident (T-23).
 */
export function toRawfilePath(path: string, standalone: boolean, probeServed?: boolean): string {
    const serveProbe: boolean = probeServed === true;
    if (path.startsWith(PROBE_PREFIX)) {
        // Contract §Rules 9: the product does not serve the probe subtree ('' becomes
        // the contract's 404). The T-19 stage asks for it explicitly.
        return serveProbe ? path.substring(1) : '';
    }
    if (!standalone) {
        return '';
    }
    if (path === '' || path === '/') {
        return STANDALONE_PREFIX + 'index.html';
    }
    if (path.startsWith('/' + STANDALONE_PREFIX)) {
        // `/standalone/...` is the equivalent spelling of the same tree (C1).
        return path.substring(1);
    }
    if (path.startsWith('/')) {
        return STANDALONE_PREFIX + path.substring(1);
    }
    return STANDALONE_PREFIX + path;
}

export function mimeTypeFor(rawfilePath: string): string {
    const ext: string = extensionOf(rawfilePath);
    if (ext === 'html') {
        return MIME_HTML;
    }
    if (ext === 'js' || ext === 'mjs') {
        return MIME_JS;
    }
    if (ext === 'css') {
        return MIME_CSS;
    }
    if (ext === 'json' || ext === 'map') {
        return MIME_JSON;
    }
    if (ext === 'wasm') {
        return MIME_WASM;
    }
    if (ext === 'svg') {
        return MIME_SVG;
    }
    if (ext === 'png' || ext === 'gif' || ext === 'webp' || ext === 'avif') {
        return 'image/' + ext;
    }
    if (ext === 'ico') {
        return MIME_ICON;
    }
    if (ext === 'webmanifest') {
        return MIME_MANIFEST;
    }
    if (ext === 'jpg' || ext === 'jpeg') {
        return 'image/jpeg';
    }
    if (ext === 'woff' || ext === 'woff2' || ext === 'ttf' || ext === 'otf') {
        return 'font/' + ext;
    }
    if (ext === 'mp3') {
        return 'audio/mpeg';
    }
    if (ext === 'mp4') {
        return 'video/mp4';
    }
    if (ext === 'webm') {
        return 'video/webm';
    }
    if (ext === 'pdf') {
        return MIME_PDF;
    }
    return MIME_FALLBACK;
}

/** Cache headers are decided by path: the boot files are never cached (C1). */
export function cacheControlFor(rawfilePath: string): string {
    if (rawfilePath.startsWith(STANDALONE_PREFIX + 'assets/')) {
        return CACHE_IMMUTABLE;
    }
    return CACHE_NO_CACHE;
}

/** `http://127.0.0.1:1234/probe/x.js?mobile` -> `/probe/x.js`. */
export function pathnameOnly(target: string): string {
    let text: string = target === undefined || target === null ? '' : target;
    // A query string may itself contain "://" ("/index.html?r=https://a.example/b.css"),
    // so the scheme is stripped ONLY when it sits before the first path separator
    // and before the first "?". Checked in the wrong order, that request parses as
    // the URL inside its own query string and answers 404.
    const schemeAt: number = text.indexOf('://');
    if (schemeAt >= 0) {
        const firstSlash: number = text.indexOf('/');
        const firstQuery: number = text.indexOf('?');
        const beforePath: boolean = firstSlash < 0 || schemeAt < firstSlash;
        const beforeQuery: boolean = firstQuery < 0 || schemeAt < firstQuery;
        if (beforePath && beforeQuery) {
            const afterScheme: number = text.indexOf('/', schemeAt + 3);
            text = afterScheme < 0 ? '/' : text.substring(afterScheme);
        }
    }
    const query: number = text.indexOf('?');
    if (query >= 0) {
        text = text.substring(0, query);
    }
    const fragment: number = text.indexOf('#');
    if (fragment >= 0) {
        text = text.substring(0, fragment);
    }
    if (text.length > 0 && !text.startsWith('/')) {
        text = '/' + text;
    }
    return text;
}

/**
 * Can this path escape the rawfile tree, or be read as something other than a
 * plain path inside it?
 *
 * The first version only looked for a whole `..` segment, which left four ways
 * past it (security review of T-20, item 2):
 * - `\` as a separator: a Windows-style consumer (`..\..\etc\passwd`) walks out;
 * - a NUL byte: `index.html%00.png` truncates in any C-bound consumer;
 * - a leading `//`: `//server/share` is a UNC path once a platform maps it;
 * - a drive letter as the second segment: `/C:/Windows/...` is absolute there.
 *
 * Decoding happens before the `..` test so `%2e%2e` cannot slip through, and the
 * separator normalization happens first so `..\` is seen as `../`.
 */
export function isUnsafePath(pathname: string): boolean {
    const raw: string = pathname === undefined || pathname === null ? '' : pathname;
    if (hasUnsafeShape(raw.split('\\').join('/'))) {
        return true;
    }
    let decoded: string = raw;
    try {
        decoded = decodeURIComponent(raw);
    } catch (error) {
        // A path that does not decode cannot hide a traversal in its escapes;
        // the raw shape was already checked above.
        return false;
    }
    // Decoding can produce backslashes again (`%5C`), so the separators are
    // normalized a SECOND time before the shape test. Without this,
    // `/%2e%2e%5c%2e%2e%5cetc%5cpasswd` decoded to `/..\..\etc\passwd`, split on
    // `/` into segments with no `..`, and passed as safe.
    return hasUnsafeShape(decoded.split('\\').join('/'));
}

/** One shape test, applied to both the raw path and the decoded one. */
function hasUnsafeShape(path: string): boolean {
    if (path.indexOf('\u0000') >= 0) {
        return true;
    }
    if (path.startsWith('//')) {
        return true;
    }
    if (hasDotDotSegment(path)) {
        return true;
    }
    return isDriveLetterSegment(path);
}

function isDriveLetterSegment(path: string): boolean {
    const segments: string[] = path.split('/');
    if (segments.length < 2) {
        return false;
    }
    const second: string = segments[1];
    return second.length === 2 && (second.charAt(1) === ':')
        && ((second.charAt(0) >= 'a' && second.charAt(0) <= 'z')
            || (second.charAt(0) >= 'A' && second.charAt(0) <= 'Z'));
}

function hasDotDotSegment(path: string): boolean {
    const segments: string[] = path.split('/');
    for (const segment of segments) {
        if (segment === '..') {
            return true;
        }
    }
    return false;
}

function extensionOf(rawfilePath: string): string {
    const path: string = rawfilePath.indexOf('?') >= 0
        ? rawfilePath.substring(0, rawfilePath.indexOf('?'))
        : rawfilePath;
    const slash: number = path.lastIndexOf('/');
    const name: string = slash >= 0 ? path.substring(slash + 1) : path;
    const dot: number = name.lastIndexOf('.');
    if (dot <= 0 || dot === name.length - 1) {
        return '';
    }
    return name.substring(dot + 1).toLowerCase();
}

function textPlan(status: number, body: string): ServePlan {
    return {
        status: status,
        rawfilePath: '',
        mimeType: MIME_TEXT,
        cacheControl: CACHE_NO_CACHE,
        body: body
    };
}

function messageOf(error: Object): string {
    if (error instanceof Error) {
        return error.message;
    }
    return String(error);
}

// ---------------------------------------------------------------------------
// Server hardening (security review of T-20)
// ---------------------------------------------------------------------------

/** One step of reading a request head. */
export interface HeadScan {
    /** `HEAD_INCOMPLETE`, `HEAD_COMPLETE` or `HEAD_TOO_LARGE`. */
    status: string;
    /** Index of the head terminator; `-1` unless `status` is `HEAD_COMPLETE`. */
    end: number;
    /**
     * Where the next call should begin searching. Returning a moving position is
     * the point: re-scanning the whole buffer on every arriving chunk is what made
     * a slow, endless header expensive.
     */
    nextScanFrom: number;
}

/**
 * Reads one more chunk of a request head.
 *
 * `scannedFrom` is the caller's saved `nextScanFrom`; it is backed off by
 * `terminator length - 1` so a terminator split across two chunks is still found.
 */
export function scanHead(buffered: string, scannedFrom: number): HeadScan {
    const from: number = scannedFrom > 0 ? scannedFrom : 0;
    const end: number = buffered.indexOf(HEAD_TERMINATOR, from);
    if (end >= 0) {
        return { status: HEAD_COMPLETE, end: end, nextScanFrom: from };
    }
    if (buffered.length > MAX_REQUEST_HEAD_BYTES) {
        return { status: HEAD_TOO_LARGE, end: -1, nextScanFrom: from };
    }
    const overlap: number = HEAD_TERMINATOR.length - 1;
    const next: number = buffered.length > overlap ? buffered.length - overlap : 0;
    return { status: HEAD_INCOMPLETE, end: -1, nextScanFrom: next };
}

/** Contract §Rules 10: the server keeps at most `MAX_CONNECTIONS` open. */
export function mayAcceptConnection(openCount: number): boolean {
    return openCount < MAX_CONNECTIONS;
}

/** Contract §Rules 10: an idle connection is dropped after `CONNECTION_IDLE_TIMEOUT_MS`. */
export function idleTimedOut(idleMs: number): boolean {
    return idleMs >= CONNECTION_IDLE_TIMEOUT_MS;
}

/**
 * Flattens untrusted text before it reaches hilog.
 *
 * Without this, a request line carrying `\r\n` appends a second, forged log line -
 * and T-20's own evidence counts `[HTTP] sw-missing` lines, so a forged one would
 * corrupt the measurement this task is judged by.
 */
export function safeLogText(text: string): string {
    const raw: string = text === undefined || text === null ? '' : text;
    let out: string = '';
    let i: number = 0;
    const limit: number = raw.length < LOG_TEXT_MAX ? raw.length : LOG_TEXT_MAX;
    while (i < limit) {
        const code: number = raw.charCodeAt(i);
        out += (code < 0x20 || code === 0x7f) ? '?' : raw.charAt(i);
        i++;
    }
    return out;
}

/**
 * Is `url` exactly the page on this loopback port?
 *
 * Compared by parsing host and port, never by `startsWith`: the origin string
 * `http://127.0.0.1:19281` is a prefix of `http://127.0.0.1:19281@evil.com/`,
 * which is a different host entirely (userinfo before the host).
 */
export function isLoopbackUrl(url: string, port: number): boolean {
    const target: string = url === undefined || url === null ? '' : url;
    const prefix: string = 'http://127.0.0.1:';
    if (!target.startsWith(prefix)) {
        return false;
    }
    const rest: string = target.substring(prefix.length);
    let portText: string = rest;
    const separators: string[] = ['/', '?', '#'];
    for (const separator of separators) {
        const at: number = portText.indexOf(separator);
        if (at >= 0) {
            portText = portText.substring(0, at);
        }
    }
    if (portText.length === 0) {
        return false;
    }
    let i: number = 0;
    while (i < portText.length) {
        const code: number = portText.charCodeAt(i);
        if (code < 0x30 || code > 0x39) {
            // Anything but digits - userinfo (`19281@evil.com`), a host suffix
            // (`19281.evil.com`), whitespace - is not this port.
            return false;
        }
        i++;
    }
    return Number(portText) === port;
}

/** Body of the contract's `403 bad host` answer. */
export const HOST_FORBIDDEN_BODY: string = 'bad host';

/**
 * The `Host` header of a request head, or `''` when there is none.
 *
 * `head` is the raw text up to and including the blank line. Only the FIRST
 * `Host` header counts; a second one is a request-splitting trick, and taking the
 * first keeps the answer deterministic.
 */
export function hostHeaderValue(head: string): string {
    const text: string = head === undefined || head === null ? '' : head;
    const lines: string[] = text.split('\r\n');
    let i: number = 1; // line 0 is the request line
    while (i < lines.length) {
        const line: string = lines[i];
        if (line.length === 0) {
            break;
        }
        const colon: number = line.indexOf(':');
        if (colon > 0) {
            const name: string = line.substring(0, colon).trim().toLowerCase();
            if (name === 'host') {
                return line.substring(colon + 1).trim();
            }
        }
        i++;
    }
    return '';
}

/**
 * Contract C1 `403 bad host`: the `Host` header must equal `<loopback host>:<port>`
 * **character for character**.
 *
 * Deliberately NOT "parse a host and a port out of it and compare those": a `Host`
 * value may be malformed in ways a parser would repair - `127.0.0.1:19281,evil.example`
 * is the classic one - and a repaired value is how a request that should have been
 * refused gets served. Character equality has no such ambiguity: anything the
 * server did not write itself is refused.
 *
 * This is the DNS-rebinding guard: a page on another origin that resolves its own
 * name to 127.0.0.1 still sends its own name in `Host`, so it never matches.
 */
export function hostHeaderAccepted(head: string, expectedHost: string): boolean {
    return hostHeaderValue(head) === expectedHost;
}

/** The one `Host` value this process answers: it writes the loopback origin itself. */
export function loopbackHostHeader(port: number): string {
    return '127.0.0.1:' + port;
}
