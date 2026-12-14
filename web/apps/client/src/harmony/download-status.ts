/**
 * Download outcome on the page, load order 85 (task T-27) - the consumer for the `download-` kind.
 *
 * The gap this file fills, in one sentence: `DownloadDelegate.ets` answers a finished download to the
 * page through the point T-09 and T-12 already share
 *
 *     window.__triliumHostDeliver('download-<id>', '{"status":…,"path":…,"bytes":…,"code":…,"name":…,"detail":…}')
 *
 * and until now the page had no handler for that prefix. `30-bridge-http.js`'s `deliver()` looks the
 * prefix up in `10-host-core.js`'s table, finds nothing and writes one `[HOSTDELIVER] unknown id …`
 * line - so on the device a backup that failed still showed the settings page's own "The download has
 * completed.", and the truth lived only in hilog (`docs/evidence/M4/T-26-backup.md` §9.3).
 *
 * What this file therefore is, and what it deliberately is not:
 *
 *  - It is a SECOND consumer of the one delivery point, not a second delivery point. It creates no
 *    global, assigns to none, and adds exactly one entry to the handler table - the shape
 *    `40-bridge-kit.js` established for `kit`. `docs/design/api/web-network.md` B0.2 is why: the
 *    delivery point is the one place a page can be handed an answer, and a second one would be a
 *    second place to keep secure.
 *  - It does NOT repair the upstream sentence. "The download has completed." is upstream's text about
 *    its own worker finishing the stream, and it is right about what it says; what it does not know is
 *    whether the platform then wrote the bytes anywhere. Rewriting it from a page script would be us
 *    editing a sentence that is not ours, in a page we do not own. So our own line sits beside it and
 *    states the outcome the host actually reported - including the failures upstream cannot see.
 *  - It registers when the module is evaluated, not inside `install()`. The overlay runs from
 *    `<head>`, before `<body>` exists, and a registration that waits for the DOM is a registration
 *    that can lose the first answer. Only the mounting waits.
 *
 * The words are Chinese and are not translated, on purpose: the banner has one line per outcome -
 * "备份已保存：<文件名>（<大小>）" only for a `done` result, "备份未保存：已取消" for `cancelled`, and
 * "备份失败：<具名错误或错误码>" for `failed`. The phone this is built for runs a Chinese page
 * (`document.body.lang` is `cn` - see T-11's note on Trilium's locale ids), and a half-translated
 * status line is worse than one language said once.
 *
 * The size is the device's own byte count, never a guess: `DownloadDelegate.ets` re-stats the file it
 * wrote (`fileIo.statSync(path).size`) and sends that number, because `getReceivedBytes()` is what the
 * platform claims it delivered, which is exactly the claim this banner exists to check.
 *
 * Nothing at the top level touches `window` or `document`: the module is imported by
 * `qa/T-27/download-status.test.mjs` under Node, where a bare mention of either is a ReferenceError.
 */

import { register } from './host-core.ts';

/** The prefix the shared delivery point dispatches on (`30-bridge-http.js` `deliver()`). */
export const KIND_DOWNLOAD = 'download';

/** The id the banner mounts under. */
export const BANNER_ID = 'tn-download-status';

/**
 * One delivered answer may not carry more than this many characters.
 *
 * The SAME number as the host's `MAX_DELIVER_CHARS` (`entry/src/main/ets/host/HostRuntime.ets`) and as
 * `30-bridge-http.js`'s copy of it: the contract puts one ceiling on one answer, applied wherever an
 * answer enters the page, and "三处必须是同一个数" - one side left behind keeps refusing what the others
 * allow. This branch is the third of them, and the only one whose traffic is measured: the device wrote
 * a 10.8 MB `.tnbackup` (11,337,808 bytes), so at 8 MB a big backup's result was dropped here as "not a
 * result" - silently, because this branch refuses with `null`, not with an error.
 *
 * 16 MB since task T-43; it used to be 8. It is still a ceiling on ONE answer - not a stream and not
 * chunking - and above it the answer is refused whole, never cut down to something that parses. A
 * payload that outgrows 16 MB needs the contract's split delivery (a task and a new contract version),
 * not a bigger number here.
 */
export const MAX_DELIVER_CHARS = 16 * 1024 * 1024;

/**
 * How much of a file name the banner keeps. The host already cuts the suggested name at 120
 * characters before it becomes a path (`DownloadDelegate.safeFileName`), so this only bounds a name
 * that arrives some other way.
 */
export const MAX_NAME_CHARS = 120;

/** How much of a host-supplied failure detail the banner keeps. */
export const MAX_DETAIL_CHARS = 160;

/** The failure tone: red enough to be read at a glance, dark enough to pass on a light card. */
export const COLOR_ERROR = '#a8071a';

/** The failure's fill, so the line reads as a status and not as ordinary page text. */
export const COLOR_ERROR_BG = '#fde7e9';

/** The success tone, and its fill. A success is quiet: the news is that nothing is wrong. */
export const COLOR_OK = '#0b6b32';

/** The success fill. */
export const COLOR_OK_BG = '#e6f4ea';

/** The last result this page understood, or `null`. Reset by every `install()`. */
// The last delivered result payload; its shape is whatever `parseDownloadPayload` accepted.
let lastResult: Record<string, any> | null = null;

/** Where understood results currently go. `install()` replaces this; it is never null. */
let sink = idleSink;

/**
 * The sink before any page is wired: nothing to draw on.
 *
 * The log line is the honest record, and it names the outcome without the file name or the path - a
 * device path is not for a console line, and the outcome is the part the next reader needs.
 */
function idleSink(result) {
    console.info('[download-status] ' + result.status + ' before the page was ready');
}

/**
 * A byte count as a person reads it, or `''` when there is no usable number.
 *
 * Base 1024 with one decimal: a backup is tens of megabytes at most, so this stays one short token
 * beside the file name. A count of 0 is a real answer and is shown - a zero-byte backup is the
 * failure this banner is most useful for.
 */
export function formatBytes(bytes) {
    if (typeof bytes !== 'number' || !Number.isFinite(bytes) || bytes < 0) {
        return '';
    }
    const whole = Math.floor(bytes);
    if (whole < 1024) {
        return whole + ' 字节';
    }
    if (whole < 1024 * 1024) {
        return (whole / 1024).toFixed(1) + ' KB';
    }
    return (whole / (1024 * 1024)).toFixed(1) + ' MB';
}

/** The same rule `70-sync-status.js` wrote: control characters become `?`, and the text is cut. */
function safeText(text, max) {
    const raw = typeof text === 'string' ? text : (text === null || text === undefined ? '' : String(text));
    let out = '';
    const limit = raw.length < max ? raw.length : max;
    for (let index = 0; index < limit; index++) {
        const code = raw.charCodeAt(index);
        out += code < 0x20 || code === 0x7f ? '?' : raw.charAt(index);
    }
    return out;
}

/** A number the host may have sent as the byte count, or null when it is not one. */
function usableBytes(value) {
    return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? Math.floor(value) : null;
}

/** The platform's error code, or null. The host sends a number; it has no `E_…` name to send. */
function usableCode(value) {
    return typeof value === 'number' && Number.isFinite(value) ? Math.trunc(value) : null;
}

/**
 * The file the payload is about: the name the response asked for, or failing that the last segment of
 * the path the host wrote.
 *
 * The fallback is not decoration. `DownloadDelegate` sends the sanitised suggestion, and a suggestion
 * made of nothing but quotes and slashes sanitises to `''` - in which case the path is the only thing
 * that still says WHICH file the banner is about.
 */
export function fileNameOf(result) {
    if (result === null || typeof result !== 'object') {
        return '';
    }
    const named = safeText(typeof result.name === 'string' ? result.name.trim() : '', MAX_NAME_CHARS);
    if (named.length > 0) {
        return named;
    }
    const path = typeof result.path === 'string' ? result.path : '';
    const cut = path.lastIndexOf('/');
    const tail = cut >= 0 ? path.slice(cut + 1) : path;
    return safeText(tail.trim(), MAX_NAME_CHARS);
}

/**
 * One delivered answer as a result, or `null` when it is not one.
 *
 * A page cannot pick its answers: the host may deliver a result for a navigation that has since been
 * replaced, an object from a version of the host that sent something else, or nothing at all. `null`
 * is the answer for all of those, and the caller shows nothing - a banner that appears for a payload
 * nobody understands is a banner that lies.
 */
export function parseDownloadPayload(jsonText) {
    if (typeof jsonText !== 'string' || jsonText.length === 0 || jsonText.length > MAX_DELIVER_CHARS) {
        return null;
    }
    let parsed;
    try {
        parsed = JSON.parse(jsonText);
    } catch (error) {
        return null;
    }
    if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
        return null;
    }
    // The three statuses the host can send: saved, failed, or the user cancelled the save picker.
    if (parsed.status !== 'done' && parsed.status !== 'failed' && parsed.status !== 'cancelled') {
        return null;
    }
    return {
        status: parsed.status,
        name: typeof parsed.name === 'string' ? parsed.name : '',
        path: typeof parsed.path === 'string' ? parsed.path : '',
        bytes: usableBytes(parsed.bytes),
        code: usableCode(parsed.code),
        detail: typeof parsed.detail === 'string' ? parsed.detail : ''
    };
}

/**
 * The line the banner shows, and how loud it is: `{ text, tone }`, or `null`.
 *
 * A failure that carries the host's named detail shows that detail; without one it names the
 * platform's numeric code and nothing else. Turning `3` into an invented `E_SOMETHING` would be a claim
 * neither side can check - the honest answer names the number the platform gave, which is the number
 * a support conversation can start from.
 */
export function describeDownloadResult(result) {
    if (result === null || typeof result !== 'object') {
        return null;
    }
    if (result.status === 'done') {
        const name = fileNameOf(result);
        const bytes = usableBytes(result.bytes);
        const size = bytes === null ? '' : formatBytes(bytes);
        const line = '备份已保存' + (name.length > 0 ? '：' + name : '');
        return { text: size.length > 0 ? line + '（' + size + '）' : line, tone: 'ok' };
    }
    if (result.status === 'cancelled') {
        return { text: '备份未保存：已取消', tone: 'error' };
    }
    if (result.status === 'failed') {
        const detail = typeof result.detail === 'string' ? safeText(result.detail.trim(), MAX_DETAIL_CHARS) : '';
        if (detail.length > 0) {
            return { text: '备份失败：' + detail, tone: 'error' };
        }
        const code = usableCode(result.code);
        return {
            text: code === null ? '备份失败：未给出错误码' : '备份失败：错误码 ' + code,
            tone: 'error'
        };
    }
    return null;
}

/**
 * This kind's half of the shared delivery point: one answer for one `download-…` id.
 *
 * Never throws. The host calls this from a script it injected through `runJavaScriptExt`, where a
 * throw goes nowhere at all - not even to the console - so every refusal here is a log line and a
 * return. An id nobody is waiting for is not a case: unlike `http-` and `kit-` ids, this one is not
 * addressed to a parked Promise, it only says "something finished", so the id is used for the log line
 * and nothing else.
 */
export function deliverDownload(id, jsonText) {
    const result = parseDownloadPayload(jsonText);
    if (result === null) {
        console.info('[download-status] ignored an answer it does not understand id=' + safeText(id, 80));
        return;
    }
    lastResult = result;
    sink(result);
}

/** The last result understood, for a caller that has to ask "did anything arrive yet?". */
export function lastDownloadResult() {
    return lastResult;
}

/**
 * Wires the banner into a page, and returns `{ mounted, destroy }`.
 *
 * Every dependency a unit case has to stand in for arrives through `deps`, the shape
 * `70-sync-status.js` uses. With no window at all - the Node import - it reports
 * `mounted: false` and changes nothing.
 *
 * The banner is built on the first result, not here: a page that never downloads anything should not
 * carry an empty status line, and the settings page this appears on is reached by a user who may
 * never open the backup dialog.
 */
export function install(deps: any = {}) {
    const win = 'window' in deps ? deps.window : pageWindow();
    const doc = win && (deps.document ?? win.document);
    if (!win || !doc) {
        return { mounted: false, destroy() { } };
    }

    const log = deps.log ?? console;
    let banner: HTMLElement | null = null;
    let destroyed = false;
    /** Where the last mount put the line: `'bar'` or `'setup'`, or null when it has not mounted. */
    // Where the banner was put: a placement key (a string), not the element - the code compares it.
let placed: string | null = null;

    /**
     * Puts the line where the user will be looking, and says which place that was.
     *
     * Two places, because this product moves the user between two pages mid-flow:
     *
     *  - `'bar'`: the note view, inside the page's own widget directly above the bottom bar - the place
     *    `70-sync-status.js` puts the sync strip. Normal flow, so it takes a row of its own instead of
     *    covering what is under it, and the page's height policy is left exactly as upstream wrote it.
     *  - `'setup'`: the setup flow's wrapper, as its first child. This is not a fallback for tidiness:
     *    "Options -> Backup -> Download backup" restarts the app into that flow, and the download is
     *    started from its own page - so it is the page the user is on when the answer arrives. The
     *    first device run of this task logged `[download-status] done has nowhere to go on this layout`
     *    for exactly this reason (2026-11-18 02:18), and the note view's anchors do not exist there.
     *
     * The phone layout is the scope, as the task's DoD says: the setup flow is reached only through the
     * phone shell's own settings page, and `52-mobile-setup.css` dresses it as `body.mobile.setup`. The
     * class is not required on its own, because whether upstream has set it by the time the answer
     * arrives is not this file's to assume; what is required is one of the two anchors, and neither
     * exists in the desktop layout.
     */
    function mount() {
        if (banner && banner.parentNode) {
            return banner;
        }
        if (!doc.body || !doc.body.classList) {
            return null;
        }
        const mobile = doc.body.classList.contains('mobile');
        const wrapper = typeof doc.querySelector === 'function' ? doc.querySelector('.setup-outer-wrapper') : null;
        if (!mobile && !wrapper) {
            return null;
        }
        if (!banner) {
            banner = buildBanner(doc);
        }
        const root = doc.getElementById('root-widget');
        const bar = doc.getElementById('mobile-bottom-bar');
        if (root && bar && bar.parentNode === root) {
            root.insertBefore(banner, bar);
            placed = 'bar';
            return banner;
        }
        if (wrapper) {
            if (wrapper.firstChild) {
                wrapper.insertBefore(banner, wrapper.firstChild);
            } else {
                wrapper.appendChild(banner);
            }
            placed = 'setup';
            return banner;
        }
        return null;
    }

    /** One understood result on screen: the words, and how loud they are. */
    function render(result) {
        if (destroyed) {
            return;
        }
        const view = describeDownloadResult(result);
        if (view === null) {
            return;
        }
        const node = mount();
        if (node === null) {
            log.info('[download-status] ' + result.status + ' has nowhere to go on this layout');
            return;
        }
        log.info('[download-status] ' + result.status + ' shown '
            + (placed === 'setup' ? 'at the top of the setup page' : 'above the bottom bar'));
        node.className = 'tn-download-status tn-download-status-' + view.tone;
        node.style.background = view.tone === 'error' ? COLOR_ERROR_BG : COLOR_OK_BG;
        node.style.color = view.tone === 'error' ? COLOR_ERROR : COLOR_OK;
        const label = node.children[0];
        label.textContent = view.text;
        node.setAttribute('aria-label', view.text);
    }

    sink = render;

    return {
        get mounted() {
            return mount() !== null;
        },
        destroy() {
            destroyed = true;
            sink = idleSink;
            banner = null;
            placed = null;
        }
    };
}

/**
 * The line itself: one element, one label.
 *
 * The presentation is inline because this task adds no stylesheet, and a status line nobody can see is
 * the same as no status line. What it carries is only what the text needs: a row, a readable size, a
 * fill that separates it from the page, and wrapping long enough for a truncated file name - the host
 * cuts names at 120 characters, so a phone will see them wrap.
 */
function buildBanner(doc) {
    const banner = doc.createElement('div');
    banner.setAttribute('id', BANNER_ID);
    banner.setAttribute('role', 'status');
    banner.setAttribute('aria-live', 'polite');
    banner.className = 'tn-download-status';

    banner.style.display = 'flex';
    banner.style.alignItems = 'baseline';
    banner.style.gap = '8px';
    banner.style.padding = '6px 12px';
    banner.style.fontSize = '13px';
    banner.style.lineHeight = '1.4';
    banner.style.overflowWrap = 'anywhere';

    const label = doc.createElement('span');
    label.className = 'tn-download-status-label';
    banner.appendChild(label);
    return banner;
}

function pageWindow() {
    return typeof window === 'undefined' ? undefined : window;
}

// Registering at module evaluation time, on purpose: the answer may arrive before the DOM, and a
// registration behind `install()` would lose it. This is the one line that turns an ignored delivery
// into a visible one, and it touches no global of its own.
register(KIND_DOWNLOAD, deliverDownload);

// The start-up call, guarded by `typeof` so importing this module under Node - which is how the unit
// case loads it - runs nothing and touches no DOM.
// Its own marker: `install()` draws the banner on evaluation, and the overlay copy is in the same
// document during the migration. After the overlay is deleted it guards one evaluation.
if (typeof window !== 'undefined' && typeof document !== 'undefined' && !window.__triliumHarmonyDownloadStatus) {
    window.__triliumHarmonyDownloadStatus = true;
    install();
}
