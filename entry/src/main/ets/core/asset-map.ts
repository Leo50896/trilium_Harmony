/**
 * Pure asset routing for the `trilium://` scheme handler.
 *
 * **已否决（T-19/T-20 实测），保留作对照：路线 A** —— 产品用的是回环路线
 * （`serve-plan.ts` + `AssetHttpServer`）。这个文件保留有两个用处：
 * 它是 C1 映射表在 scheme 路线上的那份副本，`qa/T-19/serve-plan.test.mjs` 用它
 * 逐行校验两份表没有漂移；T-01 的段 1a/1b 探针也仍需要它。
 *
 * Boundary contract: docs/design/api/web-host.md, call C1
 * (`GET|HEAD <path>`) - see "C1 映射规则"; this file deliberately cites the rule by
 * name rather than by document version, because the version moves every round.
 *
 * This file is imported directly by Node from `qa/T-01/*.test.mjs`, so it must
 * stay free of `@ohos.*`, `enum`, `namespace` and constructor parameter
 * properties (tasks.md "pure logic file rule").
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
 * The two rows T-20 added (Q-04 item 2). `dist/index.html` references
 * `favicon.ico` and `manifest.webmanifest`, and this table is the one
 * `qa/T-01/asset-reachability.test.mjs` reads, so without them that case is red
 * for a MIME reason rather than for a missing bundle. `serve-plan.ts` carries the
 * same two rows; `qa/T-20/dist-layout.test.mjs` compares the two copies.
 */
export const MIME_ICON: string = 'image/x-icon';
export const MIME_MANIFEST: string = 'application/manifest+json';

export const CACHE_NO_CACHE: string = 'no-cache';
export const CACHE_IMMUTABLE: string = 'max-age=31536000, immutable';

const SCHEME_PREFIX: string = 'trilium://';
const PROBE_PREFIX: string = '/probe/';
const STANDALONE_PREFIX: string = 'standalone/';

/** One answer the host can send for a request (contract C1). */
export interface AssetResolution {
    status: number;
    rawfilePath: string;
    mimeType: string;
    cacheControl: string;
    body: string;
}

/** Which boundary owns this request: B2 (web-network.md) or B1/C1 (web-host.md). */
export function classifyRequest(pathname: string, method: string): string {
    const method_ = method === undefined || method === null ? 'GET' : method.toUpperCase();
    if (method_ !== 'GET' && method_ !== 'HEAD') {
        // B2 only owns GET/HEAD; anything else falls through to C1 and gets 405.
        return 'c1';
    }
    const path: string = pathnameOnly(pathname);
    if (isLocalApiPath(path)) {
        return 'b2';
    }
    return 'c1';
}

/**
 * The six prefixes of B2 (`web-network.md` channel A), with `/share/assets/...`
 * excluded: that one is a static asset of the share page and stays in C1.
 */
function isLocalApiPath(path: string): boolean {
    if (path === '/bootstrap') {
        return true;
    }
    if (path.startsWith('/api/') || path.startsWith('/sync/') || path.startsWith('/search/')
        || path.startsWith('/custom/')) {
        return true;
    }
    if (path === '/share') {
        return true;
    }
    if (path.startsWith('/share/') && !path.startsWith('/share/assets/')) {
        return true;
    }
    return false;
}

/**
 * Maps a C1 request onto a rawfile path (or one of the named errors) and decides
 * the MIME type and the cache header. `exists` is the only I/O the caller lends:
 * it is expected to answer "is this rawfile readable" and to throw on a genuine
 * read failure, which becomes the 500 branch.
 */
export function resolveAsset(
    pathname: string,
    method: string,
    exists: (rawfilePath: string) => boolean
): AssetResolution {
    const method_ = method === undefined || method === null ? 'GET' : method.toUpperCase();
    if (method_ !== 'GET' && method_ !== 'HEAD') {
        return textResponse(405, 'method not allowed: ' + method_);
    }
    const path: string = pathnameOnly(pathname);
    if (hasTraversal(path)) {
        return textResponse(403, 'forbidden path');
    }
    const rawfilePath: string = toRawfilePath(path);
    let present: boolean = false;
    try {
        present = exists(rawfilePath);
    } catch (error) {
        return textResponse(500, 'read failed: ' + messageOf(error));
    }
    if (!present) {
        return textResponse(404, 'not found: ' + path);
    }
    return {
        status: 200,
        rawfilePath: rawfilePath,
        mimeType: mimeTypeFor(rawfilePath),
        cacheControl: cacheControlFor(rawfilePath),
        body: ''
    };
}

/** `/` and the empty path are the app entry point; `/probe/...` is the probe page. */
export function toRawfilePath(path: string): string {
    if (path === '' || path === '/') {
        return STANDALONE_PREFIX + 'index.html';
    }
    if (path.startsWith(PROBE_PREFIX)) {
        return path.substring(1);
    }
    if (path.startsWith('/')) {
        return STANDALONE_PREFIX + path.substring(1);
    }
    return STANDALONE_PREFIX + path;
}

/** The contract's closed MIME table plus the `application/octet-stream` fallback. */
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

/**
 * Cache headers are decided by path, never by guessing a hash out of a file name
 * (contract C1, "cache headers"): `standalone/assets/**` is immutable, everything the
 * app boots from - including all of `probe/` - is `no-cache`.
 */
export function cacheControlFor(rawfilePath: string): string {
    if (rawfilePath.startsWith(PROBE_PREFIX.substring(1))) {
        return CACHE_NO_CACHE;
    }
    if (rawfilePath.startsWith(STANDALONE_PREFIX + 'assets/')) {
        return CACHE_IMMUTABLE;
    }
    return CACHE_NO_CACHE;
}

// ---------------------------------------------------------------------------
// M1 verdict (ADR 0007 v3, "判定规则")
//
// The labels below are the fixed vocabulary of the evidence file's last line
// (docs/evidence/M1/capability-matrix.md) and of the commit message, so they stay
// in the document's own words: 通过 = pass, 通过（构建未验证）= pass but the dist
// came from the public mirror, 换路线 (b) = route (b) is viable, 换路线未验证 =
// route (b) plausible but row 10b untested, 证伪 = falsified, 取证失败 = the
// measurement itself failed (never a falsification).
// ---------------------------------------------------------------------------

export const VERDICT_PASS: string = '通过';
export const VERDICT_PASS_UNVERIFIED_BUILD: string = '通过（构建未验证）';
export const VERDICT_ROUTE_B: string = '换路线 (b)';
export const VERDICT_ROUTE_B_UNVERIFIED: string = '换路线未验证';
export const VERDICT_FALSIFIED: string = '证伪';
export const VERDICT_NO_EVIDENCE: string = '取证失败';

export const STATUS_PASS: string = 'pass';
export const STATUS_FAIL: string = 'fail';
export const STATUS_UNSUPPORTED: string = 'unsupported';
export const STATUS_UNTESTED: string = 'untested';

/** One row of the judgement table, as the page reports it. */
export interface ProbeItem {
    id: string;
    status: string;
    raw: string;
}

/** The 12 rows: 1-9, 10a, 10b, 11. */
export interface ProbeItems {
    worker: ProbeItem;
    opfs: ProbeItem;
    syncAccessHandle: ProbeItem;
    webLocks: ProbeItem;
    serviceWorker: ProbeItem;
    wasm: ProbeItem;
    persist: ProbeItem;
    secureContext: ProbeItem;
    mobileLayout: ProbeItem;
    loopbackListen: ProbeItem;
    loopbackFetch: ProbeItem;
    mirrorVersion: ProbeItem;
}

export interface ProbeMeta {
    segment: string;
    attempt: number;
    url: string;
    origin: string;
    protocol: string;
    isSecureContext: boolean;
    ua: string;
    ts: string;
}

/** `window.__probeResults` as the host logs it after `[PROBE:<segment>]`. */
export interface ProbeResult {
    meta: ProbeMeta;
    items: ProbeItems;
}

/** The three manual checks of segment 2 (tasks.md T-01 DoD 5/6/7). */
export interface Segment2Checks {
    noteCreated: boolean;
    survivedRestart: boolean;
    cleanAfterReinstall: boolean;
}

export interface VerdictInput {
    segments: ProbeResult[];
    /** "self" (built here), "mirror" (public mirror files) or "none". */
    distSource: string;
    checks: Segment2Checks | null;
    /** True when any `[PROBE-ERROR]` line was logged for this run. */
    probeError: boolean;
}

export interface Verdict {
    verdict: string;
    reason: string;
}

function verdictOf(verdict: string, reason: string): Verdict {
    return { verdict: verdict, reason: reason };
}

function segmentResult(segments: ProbeResult[], segment: string): ProbeResult | null {
    for (const candidate of segments) {
        if (candidate.meta.segment === segment) {
            return candidate;
        }
    }
    return null;
}

function isFatalRow(item: ProbeItem): boolean {
    return item.status === STATUS_FAIL || item.status === STATUS_UNSUPPORTED;
}

/**
 * Applies ADR 0007 v3's rule tree to what the probe actually saw.
 *
 * The three rules that must never be softened:
 * "untested" is evidence failure, not unsupported; route (b) is only called viable
 * when row 10b passed (10a alone means "route (b) unverified"); a mirror-sourced
 * dist can never reach a plain pass.
 */
export function decideVerdict(input: VerdictInput): Verdict {
    if (input.probeError) {
        return verdictOf(VERDICT_NO_EVIDENCE,
            'a [PROBE-ERROR] line was logged: this is a failed measurement, not a falsification');
    }
    const seg1a: ProbeResult | null = segmentResult(input.segments, '1a');
    const seg1b: ProbeResult | null = segmentResult(input.segments, '1b');
    const seg2: ProbeResult | null = segmentResult(input.segments, '2');
    if (seg1a === null) {
        return verdictOf(VERDICT_NO_EVIDENCE, 'segment 1a produced no [PROBE] JSON: failed measurement');
    }
    if (seg1b === null) {
        return verdictOf(VERDICT_NO_EVIDENCE, 'segment 1b produced no [PROBE] JSON: failed measurement');
    }

    // (1) segment 1a - ArkWeb itself, on a real https secure context.
    const row1a: ProbeItem[] = [seg1a.items.worker, seg1a.items.opfs, seg1a.items.syncAccessHandle, seg1a.items.wasm];
    for (const item of row1a) {
        if (isFatalRow(item)) {
            return verdictOf(VERDICT_FALSIFIED,
                'row ' + item.id + ' is ' + item.status + ' on the public https mirror, so the engine cannot run at all');
        }
    }
    for (const item of row1a) {
        if (item.status === STATUS_UNTESTED) {
            return verdictOf(VERDICT_NO_EVIDENCE,
                'row ' + item.id + ' is ' + STATUS_UNTESTED + ' on segment 1a: retry the measurement - untested is not unsupported');
        }
    }

    // (2) segment 1b - our own origin.
    const opfsIn1b: boolean = seg1b.items.opfs.status === STATUS_PASS
        && seg1b.items.syncAccessHandle.status === STATUS_PASS;
    const opfsIn1a: boolean = seg1a.items.opfs.status === STATUS_PASS
        && seg1a.items.syncAccessHandle.status === STATUS_PASS;
    const loopbackReachable: string = seg1b.items.loopbackFetch.status;
    const secureIn1b: boolean = seg1b.items.secureContext.status === STATUS_PASS;

    if (!opfsIn1b && opfsIn1a) {
        if (loopbackReachable === STATUS_PASS) {
            return verdictOf(VERDICT_ROUTE_B,
                'OPFS/createSyncAccessHandle work on https but not on trilium://localhost, and row 10b shows the page can reach the loopback port');
        }
        if (loopbackReachable === STATUS_UNTESTED) {
            return verdictOf(VERDICT_ROUTE_B_UNVERIFIED,
                'OPFS/createSyncAccessHandle are lost on trilium://localhost and row 10b is untested, so route (b) is not proven');
        }
        return verdictOf(VERDICT_FALSIFIED,
            'OPFS/createSyncAccessHandle are lost on trilium://localhost and the page cannot reach a loopback port, so neither route gives the engine a database');
    }
    if (!secureIn1b) {
        if (loopbackReachable === STATUS_PASS) {
            return verdictOf(VERDICT_ROUTE_B,
                'trilium://localhost is not a secure context and the page can reach the loopback port, so route (b) is the way');
        }
        if (loopbackReachable === STATUS_UNTESTED) {
            return verdictOf(VERDICT_ROUTE_B_UNVERIFIED,
                'trilium://localhost is not a secure context and row 10b is untested: route (b) is not proven');
        }
        return verdictOf(VERDICT_FALSIFIED,
            'no secure context on trilium://localhost and no reachable loopback port: both routes fail');
    }
    if (!opfsIn1b) {
        return verdictOf(VERDICT_FALSIFIED,
            'OPFS/createSyncAccessHandle failed on trilium://localhost without segment 1a ever passing either');
    }

    // (3) segment 2 - the real bundle, a real note, a real restart.
    if (seg2 === null) {
        return verdictOf(VERDICT_NO_EVIDENCE,
            'segments 1a and 1b passed, but segment 2 (dist + note + restart + reinstall) was not measured yet');
    }
    if (seg2.items.opfs.status !== STATUS_PASS || seg2.items.syncAccessHandle.status !== STATUS_PASS) {
        return verdictOf(VERDICT_FALSIFIED,
            'OPFS/createSyncAccessHandle failed on the real bundle under trilium://localhost');
    }
    const checks = input.checks;
    const checksDone: boolean = checks !== null && checks.noteCreated && checks.survivedRestart
        && checks.cleanAfterReinstall;
    if (!checksDone) {
        return verdictOf(VERDICT_NO_EVIDENCE,
            'segment 2 probe ran, but the note / survive-restart / clean-reinstall checks are incomplete');
    }
    if (input.distSource === 'mirror') {
        return verdictOf(VERDICT_PASS_UNVERIFIED_BUILD,
            'the interface, the note and the restart all worked, but the dist came from the public mirror: our own build was not verified');
    }
    return verdictOf(VERDICT_PASS,
        'self-built dist, three segments green, note survives force-stop and reinstall starts clean');
}

// ---------------------------------------------------------------------------
// helpers
// ---------------------------------------------------------------------------

/** Strips the scheme and the host, and drops the query string and the fragment. */
export function pathnameOnly(url: string): string {
    let text: string = url === undefined || url === null ? '' : url;
    if (text.startsWith(SCHEME_PREFIX)) {
        const rest: string = text.substring(SCHEME_PREFIX.length);
        const slash: number = rest.indexOf('/');
        text = slash < 0 ? '/' : rest.substring(slash);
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
 * Same four additions as `serve-plan.ts`'s `isUnsafePath` (security review of
 * T-20, item 2), so the two copies of the C1 rule refuse the same spellings:
 * `\` as a separator, a NUL byte, a leading `//`, and a drive letter as the
 * second segment. Decoding happens before the `..` test so `%2e%2e` cannot slip
 * through, and the separator normalization comes first so `..\` reads as `../`.
 */
function hasTraversal(path: string): boolean {
    if (hasUnsafeShape(path.split('\\').join('/'))) {
        return true;
    }
    let decoded: string = path;
    try {
        decoded = decodeURIComponent(path);
    } catch (error) {
        // A path that does not decode cannot hide a traversal in its escapes.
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
    return hasDriveLetterSegment(path);
}

/** `/C:/Windows/...` is an absolute path on a Windows volume. */
function hasDriveLetterSegment(path: string): boolean {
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
    const path: string = rawfilePath.indexOf('?') >= 0 ? rawfilePath.substring(0, rawfilePath.indexOf('?')) : rawfilePath;
    const slash: number = path.lastIndexOf('/');
    const name: string = slash >= 0 ? path.substring(slash + 1) : path;
    const dot: number = name.lastIndexOf('.');
    if (dot <= 0 || dot === name.length - 1) {
        return '';
    }
    return name.substring(dot + 1).toLowerCase();
}

function textResponse(status: number, body: string): AssetResolution {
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
