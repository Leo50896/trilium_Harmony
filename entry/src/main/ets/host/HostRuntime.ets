import { webview } from '@kit.ArkWeb';
import { common, ConfigurationConstant } from '@kit.AbilityKit';
import { ApplicationStateChangeCallback } from '@kit.AbilityKit';
import { BusinessError } from '@kit.BasicServicesKit';
import { preferences } from '@kit.ArkData';
import { process } from '@kit.ArkTS';

import { SchemeServer } from './SchemeServer';
import { AssetHttpServer } from './AssetHttpServer';
import { Insets } from './Insets';
import { PageReport } from './PageReport';
import { BackKey } from './BackKey';
import { KitRouter } from './KitRouter';
import { handleHttpRequest, setAllowedDestinations } from './NativeHttp';
import { toContractError } from '../core/http-shape';
import { classifyBackground, rememberAt, resolveStartupKind, RememberedTheme } from '../core/bootstrap-theme';
import { PreparedAnswer, DELIVERY_CHUNKED, DELIVERY_REFUSE, DELIVERY_SINGLE } from '../core/deliver-plan';
import { originOf, shouldAdoptReportedOrigin } from '../core/http-destination';
import { ENTRY_PATH, isLoopbackUrl, safeLogText } from '../core/serve-plan';

/**
 * The loopback run's segment label, kept because the evidence files and ADR 0007
 * use it: "T-19 打 `loopback`".
 */
export const SEGMENT_LOOPBACK: string = 'loopback';
export const URL_LOOPBACK_PREFIX: string = 'http://127.0.0.1:';

/** How long to wait before re-loading the entry page after something else won it. */
const LOOPBACK_RENAVIGATE_DELAY_MS: number = 500;
/**
 * How many times the entry page may be re-loaded.
 *
 * Not the normal path. Since task T-03 the shell starts on no document at all (`pages/Index.ets`'s
 * `src` is empty, ADR 0002), so the first `loadUrl` below IS the first navigation and nothing commits
 * over it. This ceiling is the way back if something still wins the page - a platform that loads a
 * document of its own, or a real navigation away - and it is what stops that recovery becoming a loop.
 */
const MAX_LOOPBACK_NAVIGATIONS: number = 3;

/**
 * The most characters one answer may carry into the page.
 *
 * An answer reaches the page inside a `runJavaScriptExt` SCRIPT, so it is one string literal in one
 * script. The transport itself allows a 100 MB body (the platform's `maxLimit`), and a body that size
 * would arrive here base64-encoded inside that literal. Above this the request is answered with
 * `E_TOO_LARGE` and its real length instead of being injected; carrying more means splitting the
 * delivery into chunks, which is a contract change and not a constant.
 *
 * 16 MB, where it used to be 8 (task T-43). The number is widened for the sync engine's first run:
 * that run pulls the WHOLE database in one answer, and a 12.4 MB library was refused with
 * `E_TOO_LARGE: deliver 12467659 bytes`, so no library above 8 MB could be synced at all. This is
 * still a ceiling on ONE answer - not a stream and not chunking. A library that outgrows 16 MB has to
 * be carried by the contract change above (a split delivery), not by another bigger number here.
 */
const MAX_DELIVER_CHARS: number = 16 * 1024 * 1024;

/**
 * Where this process keeps its own copy of "which server does this app sync with" (task T-25).
 *
 * The copy lives in the application's private preferences, not in the page's database, and that is
 * the whole point: `syncServerHost` is an ordinary option the page can write, and a note's script runs
 * inside the page. The allowlist the transport is held to therefore cannot be read from the request or
 * from the page at the moment of the request - it is this number, remembered across launches.
 */
const PREFERENCES_NAME: string = 'tn-host';
const SYNC_ORIGIN_KEY: string = 'syncOrigin';

/**
 * Where the app's own theme is remembered, as `'light'` or `'dark'` (task T-16, ADR 0023 v2).
 *
 * A separate key from `syncOrigin` and not a value inside it: this one is read by the page shell
 * BEFORE the first frame it draws, and a key whose reader has to parse something else is a key whose
 * reader can fail on a value it did not write.
 */
const BOOTSTRAP_THEME_KEY: string = 'bootstrapTheme';

/**
 * The two facts remembered BESIDE the kind, so a cold start can tell whether the kind is still
 * true (task T-01 of job `cold-start-theme`): the system colour mode at the moment the kind was
 * written, and whether the app's kind equalled it then. Stored as `<mode>|<followed>`, e.g.
 * `light|true`.
 *
 * A second key rather than a richer first one for the same reason the kind has its own key: an
 * older build reads `bootstrapTheme` and knows nothing of this, and must keep working.
 */
const BOOTSTRAP_THEME_META_KEY: string = 'bootstrapThemeMeta';

/**
 * The one read that tells the host which way the app's theme goes: the page's own `body` background.
 *
 * `body` and nothing else, for the reason `host/Insets.ets` gives for the same choice: the app's
 * `stylesheets/style.css` puts `background-color: var(--main-background-color)` on `body`, so that
 * one resolved colour IS the theme - `rgb(36, 36, 36)` for `theme-next-dark.css`, `rgb(255, 255, 255)`
 * for `theme-next-light.css`, both measured on the device (see `core/bootstrap-theme.ts`).
 *
 * The answer is the computed style's own text, one short synchronous string. Nothing is parsed here:
 * `classifyBackground` owns that, and a page that has not painted anything answers
 * `rgba(0, 0, 0, 0)`, which it refuses.
 */
const BOOTSTRAP_BACKGROUND_SCRIPT: string = '(function () {'
    + 'try {'
    + 'var body = document.body;'
    + 'if (!body) { return ""; }'
    + 'var colour = getComputedStyle(body).backgroundColor;'
    + 'return typeof colour === "string" ? colour : "";'
    + '} catch (e) { return ""; }'
    + '})();';

/**
 * How long after a finished page load the background is read again, and how many times (task T-16).
 *
 * This is not a second poller: it is what the app's OWN boot timeline forces, measured on
 * `8AZUT26915005580` from task T-40's watch, which reads the same two colours every second:
 *
 *   - at `onPageEnd` the page answers "no page colours" - the theme stylesheet is not in force yet;
 *   - about 700 ms later the body already resolves, but to `rgb(255, 255, 255)`: the app boots with
 *     its light theme and only switches to the saved dark one once its options are loaded;
 *   - about 6 s after the page end the same read answers `rgb(36, 36, 36)`, and that is the theme the
 *     user is looking at.
 *
 * So ONE read at page end would remember `light` for a dark app - the very white flash this task
 * removes - and one read at page end that "gives up when it has an answer" would stop at the same
 * wrong value. What is bounded here instead is a short window: the value is read once at page end and
 * then again every `BOOTSTRAP_THEME_READ_MS`, each readable answer replacing the previous one, so the
 * last value written is the one the page settled on. It stops by itself, so a theme swapped later in
 * the session is not chased for the life of the process.
 */
const BOOTSTRAP_THEME_READ_MS: number = 1500;
const BOOTSTRAP_THEME_READS: number = 8;

/**
 * The page phases the shell hears about during a boot (task T-19).
 *
 * The names are the ones `compatibility/overlay/standalone/95-page-phases.js` records - its
 * `PHASE_NAMES` is the closed set, and `core/page-phases.ts` carries the host-side copy of it - and
 * each constant stands for the same fact that recorder observes:
 *
 *   - `body-mobile`     - upstream's `mobile` class on `<body>`, i.e. its database is open;
 *   - `first-tree-row`  - the first node carrying `.tn-tree-row` reached the document, i.e. the notes
 *     are rendered. It is the phase that ENDS this window (task T-02 of job `cold-start-splash-hold`),
 *     and the one `pages/Index.ets` fades its splash on;
 *   - `splash-hidden`   - upstream's own "the screen is populated" (`hideSplash()`). Announced to both
 *     readers and, since T-02, no longer a reason to stop sampling: it arrives BEFORE the first row.
 *
 * Written as literals rather than imported: the overlay is a browser module the host cannot import,
 * and `core/page-phases.ts` exports the SET, not one name per member. The three files that spell
 * `first-tree-row` (`host/HostRuntime.ets`, `host/Insets.ets`, `pages/Index.ets`) are pinned to each
 * other by `qa/store-ready/T-19/case-01-boot-handoff.test.mjs`, because one typo there is a splash
 * that never fades.
 */
const PHASE_BODY_MOBILE: string = 'body-mobile';
const PHASE_FIRST_TREE_ROW: string = 'first-tree-row';
const PHASE_SPLASH_HIDDEN: string = 'splash-hidden';

/**
 * The two page-side FACTS this window needs beside the phases, and the reason they are not phases
 * (task T-03 of job `cold-start-splash-hold`).
 *
 * A phase is a moment one page records once (`[MEASURE-PHASE] phase=…`); a fact here is a reading of the
 * document on one sample, about which KIND of page this is. They travel in a second field of the same
 * answer (`phases|facts`) because `[PAGE-PHASE] phase=` is the page's closed set of names and both of its
 * readers - the system bars and the shell's splash - treat every name in it as a moment. A fact smuggled
 * into that list would be a fourth phase name no page ever records.
 *
 *   - `setup-layout`     - `.setup-container` is in the document: this is one of the setup family
 *     (`setup.tsx`, and the password and login pages), which renders no note tree at all;
 *   - `boot-screen-gone` - `#splash` is not in the document any more. On a note page `hideSplash()` adds
 *     `splash-hidden` and removes the element 400 ms later; the wizard's `main()` ends with
 *     `document.body.replaceChildren(bodyWrapper)`, which takes the served `#splash` out of the document
 *     BEFORE `hideSplash()` can mark it - so on that page the class never exists and the element's absence
 *     is the only "my boot screen is done" word available.
 *
 * How the two are used is one branch in `readPagePhases`: a setup page closes the window on its own boot
 * screen being done, which is the same readiness statement a note page makes with `splash-hidden`. A note
 * page never reaches that branch (it has no setup markup), so T-19's and T-02's rule for it is untouched.
 */
export const FACT_SETUP_LAYOUT: string = 'setup-layout';
const FACT_BOOT_SCREEN_GONE: string = 'boot-screen-gone';

/**
 * The script that answers which of those conditions the page has reached, and nothing else.
 *
 * Read-only, and deliberately NOT `window.__tnPagePhases.report(...)`. That call is the phase TABLE:
 * `host/PageReport.ets` asks for it once per load, and it also WRITES into the recorder - it records
 * the paint timings, the resource-timing mark and the reason `db-open` is absent. A second caller
 * sampling it every 100 ms would publish an `app-chunks-fetched` mark taken before the chunks arrived,
 * which is a number that looks like a measurement and is not. So the shell asks the DOCUMENT for the
 * same three facts the recorder watches, and the table keeps its one caller.
 *
 * `.tn-tree-row` is the class `compatibility/build/hooks/0002-mobile-tree.mjs` emits and the selector
 * `core/page-report.ts`'s readiness gate counts, so "the tree has a row" means the same thing in all
 * of them.
 *
 * The answer has TWO fields since task T-03 of job `cold-start-splash-hold`:
 * `phase,phase,phase|fact,fact`. The first is the closed set of phase names above; the second says which
 * kind of page this is (`FACT_SETUP_LAYOUT`, `FACT_BOOT_SCREEN_GONE`) and is read by this window only,
 * never announced. An answer with no `|` is read as phases with no facts, so a page that tells this
 * window nothing about itself behaves exactly as it did before T-03.
 */
const PAGE_PHASE_SCRIPT: string = '(function () {'
    + 'try {'
    + 'var out = [];'
    + 'var facts = [];'
    + 'var body = document.body;'
    + 'if (body && body.classList && body.classList.contains("mobile")) { out.push("' + PHASE_BODY_MOBILE + '"); }'
    + 'if (document.querySelector(".tn-tree-row")) { out.push("' + PHASE_FIRST_TREE_ROW + '"); }'
    + 'var splash = document.getElementById("splash");'
    + 'if (splash && splash.classList && splash.classList.contains("splash-hidden")) { out.push("'
    + PHASE_SPLASH_HIDDEN + '"); }'
    + 'if (document.querySelector(".setup-container")) { facts.push("' + FACT_SETUP_LAYOUT + '"); }'
    + 'if (splash === null) { facts.push("' + FACT_BOOT_SCREEN_GONE + '"); }'
    + 'return out.join(",") + "|" + facts.join(",");'
    + '} catch (e) { return ""; }'
    + '})();';

/**
 * How often the shell asks the page, and how many times at most (task T-19).
 *
 * 100 ms, because the answer is what starts a 200 ms fade: a longer period would be a visible pause
 * between the first note row and the hand-over, which is the delay this task removes. The window is
 * bounded at 100 samples (10 s, past the shell's own 8 s bound on the splash), and it closes by itself
 * the moment the first note row is seen - measured at about 1.3 s into a cold start, so a normal launch
 * costs about thirteen short reads of one string and then nothing at all.
 *
 * Why it does not close on `splash-hidden` (task T-02 of job `cold-start-splash-hold`): upstream hides
 * its own splash 83-104 ms before its tree renders, so a close there lands one sample before the row and
 * the row is never announced. A page that never renders a row at all - the setup wizard of a fresh
 * install is exactly that page - is ended by its own word instead (task T-03: see `FACT_SETUP_LAYOUT`),
 * and the budget is what remains for a page that says nothing this window recognises. The budget is kept,
 * and it is checked after both of the other branches.
 *
 * Why a bounded read and not an event from the page: the page cannot call the host. The one channel it
 * has is `__triliumHost.httpRequest`, a network transport, and a second proxy method would be a
 * page↔host contract change - which ADR 0026 refuses by name. `95-page-phases.js` records these
 * moments for the host to PULL, and this is the pull.
 */
const PAGE_PHASE_SAMPLE_MS: number = 100;
const PAGE_PHASE_SAMPLES: number = 100;

/** What a page-reported address amounts to, and - when it amounts to nothing - why (task T-49). */
interface OriginVerdict {
    /** `scheme://host[:port]` when the value may become this app's sync origin; `''` otherwise. */
    origin: string;
    /** `''` for an accepted value, otherwise the short reason the log line carries. */
    reason: string;
}

/** One label of a host name: letters, digits and inner dashes; never a leading or trailing dash. */
const HOST_LABEL_PATTERN: RegExp = /^[a-z0-9]([a-z0-9\-]*[a-z0-9])?$/;
/** The last label of a whole name: an alphabetic top-level domain, never a number. */
const HOST_TOP_PATTERN: RegExp = /^[a-z]{2,}$/;
const IPV4_PART_PATTERN: RegExp = /^[0-9]{1,3}$/;
const PORT_PATTERN: RegExp = /^[0-9]{1,5}$/;
const IPV6_BODY_PATTERN: RegExp = /^[0-9a-f:.]+$/;
/** Longest host name a DNS lookup will ever see. */
const MAX_HOST_CHARS: number = 253;

/**
 * The origin `text` names, when that text is a WHOLE address - otherwise `''` and the reason
 * (task T-49).
 *
 * `originOf` (`core/http-destination.ts`, T-25) answers "which `scheme://host:port` is this", and it
 * is deliberately generous: everything an authority may contain once the user name is removed. That
 * generosity is right for judging a REQUEST - a strange address is simply never equal to an entry on
 * the allowlist, so it is refused there - but it was wrong at the one place a value is WRITTEN INTO
 * the allowlist. On the T-48 device run the sync settings' text field held an autofill residue, and
 * the host logged `[SYNC-HOST] adopted=https://no ... allowlist=http://127.0.0.1:19281,https://no`:
 * a single label, no dot anywhere, persisted to preferences and treated as a server this app would
 * carry the session cookie to.
 *
 * So a value has to be a whole address before it may be adopted or remembered:
 *  - a host NAME with at least two labels (`notes.example.com`) whose last label is alphabetic;
 *  - `localhost`;
 *  - an IP literal - an IPv4 dotted quad, or a bracketed IPv6 address;
 *  - and a port, when there is one, has to be one a connection could use (1-65535).
 *
 * The cost of the single-label rule is stated here so nobody has to guess it: an intranet server
 * reachable under a bare name (`http://nas`) is refused, because that shape is exactly what a
 * half-typed name looks like and no syntax separates the two. Write it as `nas.lan`, or as its
 * address, and it is accepted.
 *
 * Nothing here touches the allowlist: the caller decides with the verdict, so "the page said
 * something unusable" and "the page said something that is already allowed" stay two cases.
 */
function wholeOrigin(text: string): OriginVerdict {
    const reported: string = typeof text === 'string' ? text.trim() : '';
    const origin: string = originOf(reported);
    if (origin === '') {
        return { origin: '', reason: reported === '' ? 'empty' : 'not-an-origin' };
    }
    const schemeEnd: number = origin.indexOf('://');
    const authority: string = origin.substring(schemeEnd + 3);
    let host: string = authority;
    let port: string = '';
    if (host.startsWith('[')) {
        const close: number = host.indexOf(']');
        if (close < 0) {
            return { origin: '', reason: 'bad-host' };
        }
        port = close + 1 < host.length ? host.substring(close + 2) : '';
        host = host.substring(0, close + 1);
    } else {
        const colon: number = host.indexOf(':');
        if (colon >= 0) {
            port = host.substring(colon + 1);
            host = host.substring(0, colon);
        }
    }
    if (port !== '') {
        const value: number = PORT_PATTERN.test(port) ? parseInt(port, 10) : 0;
        if (value < 1 || value > 65535) {
            return { origin: '', reason: 'bad-port' };
        }
    }
    if (!isWholeHost(host)) {
        return { origin: '', reason: host.indexOf('.') < 0 ? 'short-host' : 'bad-host' };
    }
    return { origin: origin, reason: '' };
}

/** Whether `host` - already lowercased, port and user name gone - is a whole host name. */
function isWholeHost(host: string): boolean {
    if (host === 'localhost') {
        return true;
    }
    if (host.startsWith('[')) {
        const inner: string = host.substring(1, host.length - 1);
        return inner.length > 0 && IPV6_BODY_PATTERN.test(inner);
    }
    const parts: string[] = host.split('.');
    if (parts.length === 4) {
        let numeric: boolean = true;
        for (const part of parts) {
            if (!IPV4_PART_PATTERN.test(part) || parseInt(part, 10) > 255) {
                numeric = false;
            }
        }
        if (numeric) {
            return true;
        }
    }
    if (parts.length < 2 || host.length > MAX_HOST_CHARS) {
        return false;
    }
    for (const part of parts) {
        if (!HOST_LABEL_PATTERN.test(part)) {
            return false;
        }
    }
    return HOST_TOP_PATTERN.test(parts[parts.length - 1]);
}

/**
 * The page-reported destination, read from the page once per launch.
 *
 * The page's overlay (`overlay/standalone/70-sync-status.js`) reads the effective option through the
 * page's own `/api/options` and parks its origin on this global; the host asks for it through
 * `runJavaScriptExt` when the product page has finished loading, and never while a request is being
 * decided. A single short synchronous read: an asynchronous script would come back as a promise the
 * bridge does not unwrap.
 *
 * The script returns the value BARE - no `JSON.stringify` around it. The bridge already encodes a
 * string result once, and `evalString` removes exactly that one layer; wrapping it here produced
 * `"\"https://...\""`, which decoded to a still-quoted string and seeded nothing (measured on the
 * device: `[SYNC-HOST] read len=28 text="https://notes.xinlin93.top"`, 28 = 26 + 2 quotes).
 */
const SYNC_HOST_SCRIPT: string = '(function () {'
    + 'try { var v = window.__tnSyncHost; return typeof v === "string" ? v : ""; } catch (e) { return ""; }'
    + '})();';

/** How often the page is asked again for its sync server, and how many times. */
const SYNC_ORIGIN_RETRY_MS: number = 1500;
const MAX_SYNC_ORIGIN_ATTEMPTS: number = 20;

/**
 * What is recorded about the real page. Read-only observation: the T-19 probe
 * harness must never run against the product, because it would inject itself into
 * the live app and `refresh()` it on failure - reloading a user's editor mid-typing.
 * These fields are what T-20's DoD asks to have written down.
 */
const APP_OBSERVE_SCRIPT: string = '(function () {'
    + 'var overlay = document.getElementById("trilium-error-overlay");'
    + 'var title = overlay ? overlay.querySelector(".tn-eo-title") : null;'
    + 'var splash = document.getElementById("splash");'
    + 'var status = document.getElementById("splash-status");'
    + 'return JSON.stringify({'
    + ' href: location.href,'
    + ' origin: location.origin,'
    + ' protocol: location.protocol,'
    + ' isSecureContext: !!self.isSecureContext,'
    + ' readyState: document.readyState,'
    + ' swPresent: !!navigator.serviceWorker,'
    + ' swController: !!(navigator.serviceWorker && navigator.serviceWorker.controller),'
    + ' errorOverlayPresent: !!overlay,'
    + ' errorOverlay: title ? (title.textContent || "") : "",'
    + ' splashPresent: !!splash,'
    + ' splashStatus: status ? (status.textContent || "") : "",'
    + ' bodyId: document.body ? document.body.id : "",'
    + ' bodyClass: document.body ? document.body.className : ""'
    + '});'
    + '})();';

/**
 * Owns the `Web` component's wiring for the loopback route: it starts
 * `AssetHttpServer`, navigates the page at `http://127.0.0.1:<port>/index.html?mobile`
 * and records what the product page reports about itself.
 *
 * What used to be here and is gone (T-20, security review item 10): the T-19
 * capability probe - `LoopbackProbe`, `probe.js` injection, the 12-row capture and
 * the `/probe/sw-probe.js` registration. That measurement is finished and written
 * down in `docs/evidence/M1/loopback-matrix.md`; keeping the code in the product
 * only left an `Access-Control-Allow-Origin: *` responder for someone to copy.
 *
 * No fallback of any kind lives here: if the server does not start, or the page
 * does not come up, the run fails and says so. It never re-points at the mirror
 * and never falls back to the `trilium://` scheme.
 */
/**
 * The record a stored kind and its meta string mean (task T-01 of `cold-start-theme`).
 *
 * A value written by an older build has no meta at all, and that is NOT "it followed the system":
 * nothing is known about it, so `followed` is false and the remembered kind is kept. That is the
 * pre-existing behaviour for every launch of an app that has not yet written a reading under this
 * task, which is the safe direction — a wrong `followed: true` would repaint a pinned theme from
 * the system mode and break the very user the feature was built for.
 */
function rememberedFrom(kind: string, meta: string): RememberedTheme {
    const separator: number = meta.indexOf('|');
    if (separator <= 0) {
        return { kind: kind, systemMode: '', followed: false };
    }
    const mode: string = meta.substring(0, separator);
    const followed: boolean = meta.substring(separator + 1) === 'true';
    return { kind: kind, systemMode: mode, followed: followed };
}

/**
 * Whether the document in the component right now is the one that gets printed (task T-28).
 *
 * The host needs this question because the print document's `onPageEnd` arrives at the same event as
 * the application page's, and the theme window below is opened on that event. Over a print document
 * that window would read the PAPER - white - classify it as the light theme and WRITE it to the
 * preferences, so an export would silently change the user's theme, and the next cold start would come
 * up light. Measured on `8AZUT26915005580`, `T-26-device.md` §7:
 *
 *   22:05:20.192 [BOOT-THEME] kind=light was=dark / stored=light meta=dark|false
 *
 * This is a SECOND copy of `pages/Index.ets`'s function of the same name (task T-26, ADR 0014), and it
 * is a copy on purpose: the host may not import the page shell, and the identity of a print document is
 * a fact neither side owns - the URL is. ADR 0014 §5 item 3 allows exactly this duplication with ONE
 * guard, and the guard is `qa/system-print-export/T-28/case-01-print-does-not-retint.test.mjs`: the two
 * bodies must be the same table, character for character. Do not "improve" this one alone.
 *
 * The rule is the page's own `getDevice()` (`web/apps/client/src/index.ts`): the QUERY string's
 * parameter NAMES, matched exactly, and the query string ends at the `#` - the hash may carry a `?` of
 * its own (`?print#root/x?ntxId=1`) which is not a query, and `#root/x?print` is not one either. A name
 * is the whole segment before `=`, so `?printable=1` and `?x=print` are not `print`. A false POSITIVE
 * would stop the app's theme from ever being remembered again; a false NEGATIVE is the defect above.
 */
function isPrintDocumentUrl(url: string): boolean {
    const hash: number = url.indexOf('#');
    const head: string = hash < 0 ? url : url.substring(0, hash);
    const question: number = head.indexOf('?');
    if (question < 0) {
        return false;
    }
    const segments: string[] = head.substring(question + 1).split('&');
    for (let i: number = 0; i < segments.length; i++) {
        const equals: number = segments[i].indexOf('=');
        const name: string = equals < 0 ? segments[i] : segments[i].substring(0, equals);
        if (name === 'print') {
            return true;
        }
    }
    return false;
}

export class HostRuntime {
    private static shared: HostRuntime = new HostRuntime();
    private context: common.UIAbilityContext | null = null;
    private controller: webview.WebviewController | null = null;
    private schemeServer: SchemeServer | null = null;
    private assetServer: AssetHttpServer | null = null;
    private loopbackOrigin: string = '';
    private loopbackUrl: string = '';
    private loopbackPort: number = 0;
    /** True once this process is serving the product over loopback. */
    private loopbackArmed: boolean = false;
    private loopbackNavigations: number = 0;
    /** How many times the product page has finished loading in this run. */
    private appPageCount: number = 0;
    /** Attach time, so the boot duration in the evidence is measured, not remembered. */
    private bootAtMs: number = 0;
    /** The configured sync server's origin, as this host remembers it (T-25). */
    private syncOrigin: string = '';
    /** True once this launch has taken the page's answer - it is taken once, not once per document. */
    private syncOriginRead: boolean = false;
    /** How many times this launch has asked the page for it and been answered with nothing. */
    private syncOriginAttempts: number = 0;
    /**
     * Whether an origin is STORED (preferences, or adopted and persisted) - task T-12's first-run rule,
     * and now also the "which one am I moving away from" of task T-49.
     *
     * The setup wizard types a server address and its very next request goes to that address, so the
     * allowlist has to take the page's report at that moment. T-12 allowed that while nothing was
     * stored; T-49 keeps it (on a fresh install there is no database, no session and no note to steal
     * yet) and adds the case T-12 could not answer: a user who moves the sync settings to ANOTHER
     * whole origin is believed in the same session, because otherwise the only ways out were wiping
     * the app's data or restarting - and the T-48 device showed neither helps once the remembered
     * value is junk. `adoptFirstRunDestination` holds the three rules and says what that costs;
     * `shouldAdoptReportedOrigin` in `core/http-destination.ts` is untouched, so its own cases still
     * hold for the first-run window this flag is named after.
     */
    private syncOriginStored: boolean = false;
    /**
     * The app theme this process remembers: `'light'`, `'dark'`, or `''` when nothing is stored yet
     * (task T-16). Read from `tn-host`'s `bootstrapTheme` at attach time and updated by every reading
     * of the page's background, so the page shell can paint with it on a cold start.
     */
    private bootstrapThemeKind: string = '';
    /**
     * The kind plus the two facts it was measured under (task T-01 of `cold-start-theme`).
     * `null` means this launch knows of no reading yet, which is the first-install answer.
     */
    private bootstrapRemembered: RememberedTheme | null = null;
    /** The page shell's one listener, told whenever `bootstrapThemeKind` changes (task T-16). */
    private bootstrapThemeListener: ((kind: string) => void) | null = null;
    /** How many background reads this launch has spent on the current page, and its timer (T-16). */
    private bootstrapThemeReads: number = 0;
    private bootstrapThemeTimer: number = -1;
    /**
     * The shell's one page-phase listener and the window that feeds it (task T-19). `null` until
     * `pages/Index.ets` subscribes in `aboutToAppear`, which runs before the `Web` component exists.
     */
    private phaseListener: ((name: string) => void) | null = null;
    /** The phases already announced for the current page load, in the order they were seen. */
    private phaseAnnounced: string[] = [];
    /**
     * The shell's one listener for the page-side FACTS (task T-04 of job `cold-start-splash-hold`), and
     * the facts already handed over for the current page load.
     *
     * A separate channel from `phaseListener` on purpose, and for the reason task T-03 split the answer
     * into two fields: a phase is a moment, a fact is which kind of page this is. The facts reach two
     * different readers - the window above decides with them, and the shell ends its launch cover with
     * one of them - and neither reader is the other's business.
     */
    private pageFactListener: ((fact: string) => void) | null = null;
    private factAnnounced: string[] = [];
    /** How many samples the current window has taken, and the timer of the next one. */
    private phaseSamples: number = 0;
    private phaseTimer: number = -1;
    /**
     * Whether a window is open, and which page load it belongs to.
     *
     * The generation is what makes a reload harmless: the `Web` component loads the page twice on a
     * first launch (the service worker takes control once), and a read taken for the previous document
     * must not announce its phases as the new one's.
     */
    private phaseWindowOpen: boolean = false;
    private phaseGeneration: number = 0;
    /** When this window opened, so the log line says how long after page end a phase arrived. */
    private phaseWindowStartMs: number = 0;

    static instance(): HostRuntime {
        return HostRuntime.shared;
    }

    /**
     * `customizeSchemes` is process-wide and must run before any Web component is
     * initialized. EntryAbility calls this from `onCreate`. The `trilium://` scheme
     * is kept registered only as the comparison route the T-01 evidence used; the
     * product does not load it.
     */
    static initSchemes(): void {
        const scheme: webview.WebCustomScheme = {
            schemeName: 'trilium',
            isSupportCORS: false,
            isSupportFetch: true,
            isStandard: true,
            isSecure: SchemeServer.isSecure(),
            isLocal: false
        };
        try {
            webview.WebviewController.customizeSchemes([scheme]);
            console.info('[SCHEME] customizeSchemes trilium isSecure=' + scheme.isSecure +
                ' isStandard=' + scheme.isStandard + ' isSupportFetch=' + scheme.isSupportFetch +
                ' isSupportCORS=' + scheme.isSupportCORS + ' isLocal=' + scheme.isLocal);
        } catch (error) {
            const err = error as BusinessError;
            console.error('[SCHEME-ERROR] customizeSchemes code=' + err.code + ' msg=' + err.message);
        }
    }

    /** Called from `onControllerAttached`: the controller must be bound first. */
    attach(controller: webview.WebviewController, context: common.UIAbilityContext): void {
        this.context = context;
        this.controller = controller;
        this.bootAtMs = Date.now();
        this.schemeServer = new SchemeServer(context);
        this.schemeServer.install(controller);
        // The two things the page cannot reach for itself: the window's safe-area insets (ArkWeb
        // reports every `env(safe-area-inset-*)` as 0 here) and the system back key.
        Insets.instance().attach(controller, context);
        BackKey.instance().attach(controller, context);
        // T-01: the measurement outlet. It needs the controller (to run the measure script) and the
        // context (to read `rawfile/standalone/spec/tokens.json` and to write the private report),
        // and it is attached here so a page load is measurable from the first one.
        PageReport.instance().attach(controller, context);
        // Channel C (task T-12): the native-capability proxy. Registered here rather than on the `Web`
        // component because it is a second, differently-named object with its own permission and its
        // own errors, and `pages/Index.ets` registers channel B's - one registration site per channel.
        //
        // The third argument is `deliver` below, so a kit answer leaves through the ONE delivery point:
        // the same 8 MB ceiling, the same log sanitising and the same `__triliumHostDeliver` call the
        // transport uses. Handing the router a controller instead would be a second injecting path to
        // keep secure, which the contract forbids by name.
        KitRouter.instance().attach(controller, context, (id: string, text: string): void => {
            this.deliver(id, text);
        });
        // T-16: the remembered app theme, read before the page can ask for it, and the app-background
        // event that re-reads the page's own theme (DoD 2). Both are here rather than in the ability
        // because the ability is not this task's file and owns none of this state.
        this.loadBootstrapTheme(context);
        this.observeApplicationState(context);
        this.beginLoopback(context);
    }

    /**
     * The system back press, for the page's `onBackPress` to forward. It returns `true`
     * synchronously and leaves the decision to the page - see `BackKey`.
     */
    /** The shell's own back handler, when it has one. Set by `pages/Index.ets`. */
    private shellBack: (() => boolean) | null = null;

    handleBackPress(): boolean {
        // The shell answers first when it has something of its own in front of the page. It exists for
        // the first-run privacy gate (privacy-consent/T-01, ADR 0038): while that gate is up there is
        // no page, so the page's handler below has nothing to say and Back would leave the app - which
        // the device run showed as a policy screen a reader could not leave.
        //
        // A shell handler is optional and answering false hands the press straight back to the old
        // path, so a build without a gate behaves exactly as before.
        const shell: (() => boolean) | null = this.shellBack;
        if (shell !== null && shell() === true) {
            return true;
        }
        return BackKey.instance().handleBackPress();
    }

    /**
     * Registers the shell's own answer to the back key, consulted before the page's (ADR 0038).
     *
     * Deliberately a callback rather than a flag: the decision depends on which of the gate's two
     * screens is showing, which is the page's state, not the host's.
     */
    setShellBackHandler(handler: () => boolean): void {
        this.shellBack = handler;
    }

    /**
     * Tells the transport which destinations are allowed (task T-25).
     *
     * Two, and only two, and both of them the host's own answer rather than the page's:
     *  - the loopback origin the product itself is served from (an internal need: the app's own API
     *    is part of the app);
     *  - the configured sync server's origin, as remembered in this process's preferences.
     *
     * Called whenever either of them changes, so the transport never holds a list the host has moved
     * on from.
     */
    private applyAllowlist(): void {
        const list: string[] = [];
        if (this.loopbackOrigin !== '') {
            list.push(this.loopbackOrigin);
        }
        if (this.syncOrigin !== '') {
            list.push(this.syncOrigin);
        }
        setAllowedDestinations(list);
        console.info('[SYNC-HOST] allowlist=' + (list.length === 0 ? 'none' : list.join(',')));
    }

    /**
     * Reads the remembered sync origin out of this app's preferences, once per launch, then applies
     * the allowlist.
     *
     * A failure - no preferences file yet, unreadable storage, a value that is not an origin - leaves
     * the remembered value empty, which is the safe answer: the transport then allows the loopback
     * page and nothing else, and sync says `E_HOST_NOT_ALLOWED` instead of sending the session cookie
     * to a host nobody chose.
     */
    private async loadSyncOrigin(context: common.UIAbilityContext): Promise<void> {
        try {
            const store: preferences.Preferences = await preferences.getPreferences(context, PREFERENCES_NAME);
            const stored: preferences.ValueType = await store.get(SYNC_ORIGIN_KEY, '');
            const text: string = typeof stored === 'string' ? stored as string : '';
            // T-49: the same whole-address rule the adoption uses. A value an older build persisted
            // - `https://no` on the T-48 device - is not a server, and honouring it is what kept the
            // real one out of the allowlist. It is refused here and NOT rewritten, so a rollback
            // back to the older build sees what it wrote.
            const verdict: OriginVerdict = wholeOrigin(text);
            const origin: string = verdict.origin;
            this.syncOrigin = origin;
            this.syncOriginStored = origin !== '';
            if (origin !== '') {
                console.info('[SYNC-HOST] remembered=' + origin);
            } else {
                console.info('[SYNC-HOST] remembered=none');
                if (verdict.reason !== 'empty') {
                    console.info('[SYNC-HOST] refused stored=' + safeLogText(text) +
                        ' reason=' + verdict.reason);
                }
            }
        } catch (error) {
            const err = error as BusinessError;
            console.error('[SYNC-HOST-ERROR] stage=load code=' + err.code + ' msg=' + safeLogText(err.message));
        }
        this.applyAllowlist();
    }

    /** Writes one origin to preferences. A store that refuses the write is reported, never thrown. */
    private async rememberSyncOrigin(origin: string): Promise<void> {
        this.syncOrigin = origin;
        this.syncOriginStored = origin !== '';
        this.applyAllowlist();
        const context = this.context;
        if (context === null) {
            return;
        }
        try {
            const store: preferences.Preferences = await preferences.getPreferences(context, PREFERENCES_NAME);
            await store.put(SYNC_ORIGIN_KEY, origin);
            await store.flush();
            console.info('[SYNC-HOST] remembered=' + origin);
        } catch (error) {
            const err = error as BusinessError;
            console.error('[SYNC-HOST-ERROR] stage=save code=' + err.code + ' msg=' + safeLogText(err.message));
        }
    }

    /**
     * Takes the page's answer to "which server does sync use", once per launch.
     *
     * The page is not trusted with the destination of a REQUEST - that is the rule the transport is
     * built on - but something has to seed the host's list on the first run, and the only place the
     * user's choice exists is the page's own options. So it is read here, at a moment the host chose
     * (the product page has finished loading, no request is in flight), never inside `httpRequest`,
     * and it is read ONCE: a script that rewrites the option mid-session does not move the list within
     * that session. What that does and does not stop is written down in `docs/evidence/M3/T-25-*.md`.
     *
     * The read is the page's word, so it is still only an origin-shaped value that can be adopted: a
     * string that is not `http(s)://host[:port]` is refused and the list stays as it was.
     */
    private async refreshSyncOrigin(): Promise<void> {
        if (this.syncOriginRead) {
            return;
        }
        let reported: string = '';
        try {
            reported = await this.evalString(SYNC_HOST_SCRIPT);
        } catch (error) {
            const err = error as BusinessError;
            console.error('[SYNC-HOST-ERROR] stage=read code=' + err.code + ' msg=' + safeLogText(err.message));
            this.retrySyncOrigin();
            return;
        }
        // Kept in the log on purpose: this is the one place where a page-chosen value crosses into the
        // host, and the shape the bridge hands back (plain text, or JSON-quoted once or twice) is
        // exactly what a future reader has to be able to see when the allowlist will not seed.
        console.info('[SYNC-HOST] read len=' + reported.length + ' text=' + safeLogText(reported));
        // T-49: a whole address, or nothing. This is the read that logged `adopted=https://no` on the
        // T-48 device, and a value that is not an address must not become one here either.
        const verdict: OriginVerdict = wholeOrigin(reported);
        const origin: string = verdict.origin;
        if (origin === '') {
            if (verdict.reason === 'empty') {
                // Nothing to take yet: on a first run the database does not exist, and the page's own
                // read of its options is asynchronous with the load this was called from. Not a lock-out
                // - the question is asked again shortly (`retrySyncOrigin`), never answered by guessing.
                console.info('[SYNC-HOST] the page reported no sync server yet - allowlist unchanged');
            } else {
                // Half-typed text (the settings field's autofill residue) is answered as "nothing to
                // take", and the reason is in the line so a device evidence run says which shape it was.
                console.info('[SYNC-HOST] refused reported=' + safeLogText(reported) +
                    ' reason=' + verdict.reason);
            }
            this.retrySyncOrigin();
            return;
        }
        this.syncOriginRead = true;
        if (origin === this.syncOrigin) {
            console.info('[SYNC-HOST] confirmed=' + origin);
            return;
        }
        console.info('[SYNC-HOST] adopted=' + origin + ' was=' +
            (this.syncOrigin === '' ? 'none' : this.syncOrigin));
        await this.rememberSyncOrigin(origin);
    }

    /** Asks the page again, a few times and then never: an unanswered question is not an answer. */
    private retrySyncOrigin(): void {
        if (this.syncOriginAttempts >= MAX_SYNC_ORIGIN_ATTEMPTS) {
            console.info('[SYNC-HOST] the page never reported a sync server this launch');
            return;
        }
        this.syncOriginAttempts++;
        setTimeout(() => {
            this.refreshSyncOrigin();
        }, SYNC_ORIGIN_RETRY_MS);
    }

    /**
     * The app theme this process remembers: `'light'`, `'dark'`, or `''` when nothing is known yet
     * (task T-16, ADR 0023 v2).
     *
     * Synchronous on purpose, and safe to call from `pages/Index.ets`'s `aboutToAppear`: that runs
     * before the `Web` component exists, so a read here cannot touch the controller, cannot wait for
     * the first page load, and cannot fail. A first install - no stored value, or a preferences file
     * that cannot be read - answers `''`, and the page shell then paints the resource it painted
     * before this task existed.
     *
     * This is NOT a page↔host method: nothing is added to `__triliumHost`. The value is read by the
     * ArkUI shell around the page, and the contract is untouched (ADR 0023 rejected option (b)).
     */
    bootstrapTheme(): string {
        return this.bootstrapThemeKind;
    }

    /**
     * Which way the shell paints BEFORE the page can be asked — the second frame's colour
     * (task T-01 of `cold-start-theme`).
     *
     * `bootstrapTheme()` answers the kind that was written when the page's background was last read.
     * With the app closed nothing runs, so a user who switches the system theme starts the next
     * launch with a stored kind one launch behind, and the shell painted it: the second frame came
     * up in the PREVIOUS theme's colour. Measured on the user's own device.
     *
     * This answers the CURRENT one, by the pure rule in `core/bootstrap-theme.ts`: a pinned theme
     * keeps its stored kind whatever the system does, a theme that follows the system is repainted
     * from the system mode as it is now, and a launch with nothing remembered still answers `''`
     * so the shell paints the resource exactly as a first install does.
     */
    startupThemeKind(): string {
        return resolveStartupKind(this.bootstrapRemembered, this.systemColorMode());
    }

    /**
     * The system's colour mode as `'light'` or `'dark'`, or `''` when this build cannot read it.
     *
     * `''` is not a guess and not a default: `resolveStartupKind` treats it as "the system mode is
     * not evidence", which keeps the remembered kind. A device that refuses the configuration then
     * behaves exactly as it did before this task existed.
     */
    private systemColorMode(): string {
        const context = this.context;
        if (context === null) {
            return '';
        }
        try {
            const mode: ConfigurationConstant.ColorMode | undefined = context.config.colorMode;
            if (mode === ConfigurationConstant.ColorMode.COLOR_MODE_DARK) {
                return 'dark';
            }
            if (mode === ConfigurationConstant.ColorMode.COLOR_MODE_LIGHT) {
                return 'light';
            }
            return '';
        } catch (error) {
            const err = error as BusinessError;
            console.info('[BOOT-THEME] system mode not read code=' + err.code + ' msg=' + safeLogText(err.message));
            return '';
        }
    }

    /**
     * Registers the page shell's one listener and hands it the value that is already known.
     *
     * The immediate call is what makes the two orderings harmless: whether the stored theme arrived
     * before the shell appeared (`loadBootstrapTheme` won the race) or after it, the shell is told the
     * current value exactly once, and then again on every change. `pages/Index.ets` paints its splash
     * and its two surfaces from this, so a shell that missed the first reading would keep a white
     * splash over a dark page for the whole load.
     */
    observeBootstrapTheme(listener: (kind: string) => void): void {
        this.bootstrapThemeListener = listener;
        // Resolved, not raw (task T-01 of `cold-start-theme`): this immediate call is what hands
        // over the value the async preferences read landed on, and handing over the RAW stored kind
        // here would repaint the very colour the second frame was fixed to stop painting.
        listener(this.startupThemeKind());
    }

    /**
     * Registers the page shell's listener for the boot's page phases (task T-19).
     *
     * Nothing is called immediately, unlike `observeBootstrapTheme`: a phase is a moment, and at the
     * time the shell subscribes (`aboutToAppear`, before the `Web` component exists) no page has
     * loaded, so there is no moment to hand over. Two listeners do not exist on purpose - the shell is
     * the one reader of this list, and its `aboutToAppear` runs once per component.
     *
     * Not a page↔host method either: nothing is added to `__triliumHost`, and the channel the phases
     * travel is the host's own `runJavaScriptExt` read (`readPagePhases`).
     */
    observePagePhase(listener: (name: string) => void): void {
        this.phaseListener = listener;
    }

    /**
     * Registers the page shell's listener for the page-side FACTS (task T-04 of job
     * `cold-start-splash-hold`).
     *
     * Nothing is called immediately, for the same reason `observePagePhase` has none: a fact is a reading
     * of a document, and the shell subscribes before any document exists. What the shell does with it is
     * its own decision - today exactly one fact, `setup-layout`, ends the launch cover, because a page that
     * says it has no note tree will never report the row the cover was waiting for. The window keeps using
     * the same facts for its own work; this is not a second call into the page, it is the same reading
     * handed to the second reader.
     */
    observePageFact(listener: (fact: string) => void): void {
        this.pageFactListener = listener;
    }

    /**
     * Reads the remembered theme out of this app's preferences (task T-16).
     *
     * Called from `attach`, so it starts before the first page can be navigated. A failure leaves the
     * value empty, which is the first-install behaviour: the page shell paints the system resource,
     * exactly as the app did before this task.
     */
    private async loadBootstrapTheme(context: common.UIAbilityContext): Promise<void> {
        try {
            const store: preferences.Preferences = await preferences.getPreferences(context, PREFERENCES_NAME);
            const stored: preferences.ValueType = await store.get(BOOTSTRAP_THEME_KEY, '');
            const text: string = typeof stored === 'string' ? stored as string : '';
            if (text === 'light' || text === 'dark') {
                // T-01 of `cold-start-theme`: the kind alone cannot say whether it is still true.
                // The two facts beside it can, and they are read in the same trip to Preferences so
                // the shell never sees a kind without them.
                const metaStored: preferences.ValueType = await store.get(BOOTSTRAP_THEME_META_KEY, '');
                const meta: string = typeof metaStored === 'string' ? metaStored as string : '';
                this.bootstrapRemembered = rememberedFrom(text, meta);
                this.setBootstrapThemeKind(text);
                console.info('[BOOT-THEME] remembered=' + text + ' meta=' + (meta === '' ? 'none' : meta));
                return;
            }
            if (text !== '') {
                // Not a value this file writes. It is ignored and NOT rewritten, so a rollback to an
                // older build sees what it wrote.
                console.info('[BOOT-THEME] ignoring stored=' + safeLogText(text));
            }
        } catch (error) {
            const err = error as BusinessError;
            console.error('[BOOT-THEME-ERROR] stage=load code=' + err.code + ' msg=' + safeLogText(err.message));
        }
    }

    /**
     * The app going to the background is the second moment the page's theme is read (DoD 2).
     *
     * Why here and not in the ability: the ability's `onBackground` is not this task's file, and this
     * class already owns everything the read needs (the controller and the preferences file). The
     * foreground half is deliberately empty - coming back is not a moment the theme can have changed
     * without a page event, and reading on it would only write the same value again.
     *
     * A failure to register is one logged line: a device or SDK that does not offer the event then
     * keeps the page-end reading, which is the pre-existing behaviour of this method's absence.
     */
    private observeApplicationState(context: common.UIAbilityContext): void {
        // The event takes a callback OBJECT and not a bare function, so it is built explicitly and typed
        // by the SDK's own class. The two members are arrow functions, which keeps `this` the runtime
        // instance rather than the callback object.
        const callback: ApplicationStateChangeCallback = {
            onApplicationForeground: (): void => {
            },
            onApplicationBackground: (): void => {
                this.refreshBootstrapTheme();
            }
        };
        try {
            context.getApplicationContext().on('applicationStateChange', callback);
        } catch (error) {
            const err = error as BusinessError;
            console.error('[BOOT-THEME-ERROR] stage=observe code=' + err.code + ' msg=' + safeLogText(err.message));
        }
    }

    /**
     * One read of the page's background, and - when it is a colour - one write of the kind it means.
     *
     * `classifyBackground` answers `null` for everything that is not a theme (an unstyled body, a
     * transparent surface, a string that is not a colour, an empty answer), and a `null` here writes
     * NOTHING: the previous value is kept, because "the page could not be asked" is not evidence that
     * the app turned light. A failure of the bridge itself is the same case.
     */
    private async refreshBootstrapTheme(): Promise<void> {
        // T-28: this reading is reachable without `onPageEnd` as well - `observeApplicationState` calls
        // it straight from the application-background event - so the window is not the only way in, and
        // the document in the component is asked again here. Over the print document the question would
        // be answered by the PAPER (white, hence the light theme) and written to the preferences: the
        // export would silently retint the app, and the next cold start would paint from it.
        //
        // One document is refused, and the refusal is the ONLY one: `isPrintDocumentUrl` is false for
        // the application document (with and without the note's tab state in its hash) and for an
        // unreadable URL, so every other reading is taken exactly as before.
        if (isPrintDocumentUrl(this.currentUrl())) {
            console.info('[BOOT-THEME] print document, not measured - nothing written');
            return;
        }
        let answer: string = '';
        try {
            answer = await this.evalString(BOOTSTRAP_BACKGROUND_SCRIPT);
        } catch (error) {
            const err = error as BusinessError;
            console.info('[BOOT-THEME] not read code=' + err.code + ' msg=' + safeLogText(err.message));
            return;
        }
        const kind: string = classifyBackground(answer) ?? '';
        if (kind === '') {
            // Kept in the log on purpose: this is the line that says WHY a launch remembered nothing,
            // and the answer (a transparent body, a half-loaded page) is the evidence for it.
            console.info('[BOOT-THEME] not a theme colour answer=' + safeLogText(answer) + ' - nothing written');
            return;
        }
        // Task T-01 of `cold-start-theme`: an unchanged KIND is not an unchanged RECORD.
        //
        // This guard used to be `kind === this.bootstrapThemeKind`, and it meant that a value
        // written by an older build — a kind with no meta beside it — could never gain one: the page
        // answered the same kind, the guard returned, and nothing was written. Every launch then read
        // `meta=none`, which this task treats as "nothing is known about it, keep the remembered
        // kind", so the fix could never take effect on the very installs it was written for.
        //
        // Measured on the user's device: `remembered=light meta=none` on every launch, with the page
        // answering `rgba(0, 0, 0, 0)` and then the same light it already had. So the write now
        // happens when the RECORD changes too, which is what lets an old value pick up its meta.
        const record: RememberedTheme = rememberAt(kind, this.systemColorMode());
        const unchanged: boolean = kind === this.bootstrapThemeKind
            && this.bootstrapRemembered !== null
            && this.bootstrapRemembered.systemMode === record.systemMode
            && this.bootstrapRemembered.followed === record.followed;
        if (unchanged) {
            return;
        }
        await this.rememberBootstrapTheme(kind);
    }

    /** Writes one kind to preferences. A store that refuses the write is reported, never thrown. */
    private async rememberBootstrapTheme(kind: string): Promise<void> {
        // T-28: the record is the process's answer BEFORE the page shell is told, not after the write
        // lands. `setBootstrapThemeKind` notifies with `startupThemeKind()`, and that answer is resolved
        // out of `bootstrapRemembered` (`:748`), so notifying while that field still held the previous
        // record handed the shell the PREVIOUS kind - measured, `T-26-device.md` §7: `shell paints
        // kind=` was one theme behind `[BOOT-THEME] kind=` on every change, which is why the shell kept
        // painting light after the log said dark.
        //
        // The restore below is what keeps the earlier order's honest failure: a write that does not
        // land must not be remembered as written, or the `unchanged` guard in `refreshBootstrapTheme`
        // would see the record it could not store and never try again.
        const previous: RememberedTheme | null = this.bootstrapRemembered;
        // T-01 of `cold-start-theme`: the kind is written WITH what it was measured under, because a
        // later launch cannot tell a still-true kind from one that a system switch has made stale.
        // `rememberAt` is the pure half of that rule and has its own case.
        const record: RememberedTheme = rememberAt(kind, this.systemColorMode());
        this.bootstrapRemembered = record;
        this.setBootstrapThemeKind(kind);
        const context = this.context;
        if (context === null) {
            return;
        }
        try {
            const store: preferences.Preferences = await preferences.getPreferences(context, PREFERENCES_NAME);
            await store.put(BOOTSTRAP_THEME_KEY, kind);
            await store.put(BOOTSTRAP_THEME_META_KEY, record.systemMode + '|' + (record.followed ? 'true' : 'false'));
            await store.flush();
            console.info('[BOOT-THEME] stored=' + kind + ' meta=' + record.systemMode + '|' + (record.followed ? 'true' : 'false'));
        } catch (error) {
            this.bootstrapRemembered = previous;
            const err = error as BusinessError;
            console.error('[BOOT-THEME-ERROR] stage=save code=' + err.code + ' msg=' + safeLogText(err.message));
        }
    }

    /** Makes one kind the process's answer, and tells the page shell when it actually changed. */
    private setBootstrapThemeKind(kind: string): void {
        if (kind === this.bootstrapThemeKind) {
            return;
        }
        console.info('[BOOT-THEME] kind=' + kind + ' was=' +
            (this.bootstrapThemeKind === '' ? 'none' : this.bootstrapThemeKind));
        this.bootstrapThemeKind = kind;
        const listener = this.bootstrapThemeListener;
        if (listener !== null) {
            // Resolved, and resolved against the record this change just wrote, so a live reading
            // reproduces itself: `rememberAt` sets `followed` from the same system mode this reads.
            listener(this.startupThemeKind());
        }
        // T-19: the second kind of event the bars are updated by. This one is the host's own answer to
        // "which way does the app's theme go", so the two strips move with the shell's own surfaces
        // instead of up to a second later - see `Insets.pagePhase` and `Insets.themeClassified`.
        Insets.instance().themeClassified(kind);
    }

    /**
     * Starts the bounded reading window of `BOOTSTRAP_THEME_READ_MS` for one finished page load.
     *
     * One window per page end, always starting over: the page that just finished is the one whose
     * theme is being remembered, so an earlier window's remaining ticks must not outlive it.
     */
    private watchPageBackground(): void {
        this.bootstrapThemeReads = 0;
        if (this.bootstrapThemeTimer >= 0) {
            clearTimeout(this.bootstrapThemeTimer);
            this.bootstrapThemeTimer = -1;
        }
        this.readPageBackground();
    }

    /** One tick of that window: the read, then the next tick unless the budget is spent. */
    private readPageBackground(): void {
        this.bootstrapThemeReads++;
        this.refreshBootstrapTheme().then((): void => {
            if (this.bootstrapThemeReads >= BOOTSTRAP_THEME_READS) {
                return;
            }
            this.bootstrapThemeTimer = setTimeout((): void => {
                this.readPageBackground();
            }, BOOTSTRAP_THEME_READ_MS);
        }, (error: BusinessError): void => {
            // `refreshBootstrapTheme` catches its own failures, so this is the last line of defence and
            // the window simply stops: a tick that cannot be scheduled is not a reason to retry for ever.
            console.error('[BOOT-THEME-ERROR] stage=watch code=' + error.code + ' msg=' + safeLogText(error.message));
        });
    }

    /**
     * Opens the page-phase window for one finished page load (task T-19).
     *
     * Called from `onPageEnd`, which is the load event: `first-tree-row` is still ahead at that
     * moment (measured: load 315 ms, first row ~1000 ms), so the conditions after it can be watched
     * from here. A new load always starts over - the `Web` component reloads once when the service
     * worker takes control - and the generation bump is what makes a read still in flight for the
     * previous document unable to announce anything for this one.
     */
    private openPagePhaseWindow(): void {
        if (this.phaseTimer >= 0) {
            clearTimeout(this.phaseTimer);
            this.phaseTimer = -1;
        }
        this.phaseGeneration++;
        this.phaseWindowOpen = true;
        this.phaseAnnounced = [];
        this.factAnnounced = [];
        this.phaseSamples = 0;
        this.phaseWindowStartMs = Date.now();
        console.info('[PAGE-PHASE] window open n=' + this.appPageCount);
        this.readPagePhases();
    }

    /**
     * One sample: which boot conditions the page has reached, announced once each.
     *
     * The read is a string from `evalString` (`runJavaScriptExt`), which is the channel the host
     * already uses for the page's colours and its phase table - no page↔host method is added. A read
     * that fails closes the window instead of retrying: a document that cannot be asked is a boot the
     * shell's own 8 s bound in `pages/Index.ets` covers.
     */
    private async readPagePhases(): Promise<void> {
        if (!this.phaseWindowOpen) {
            return;
        }
        const mine: number = this.phaseGeneration;
        this.phaseSamples++;
        let reply: string = '';
        try {
            reply = await this.evalString(PAGE_PHASE_SCRIPT);
        } catch (error) {
            const err = error as BusinessError;
            this.finishPagePhaseWindow('unreadable code=' + err.code + ' msg=' + safeLogText(err.message));
            return;
        }
        if (!this.phaseWindowOpen || this.phaseGeneration !== mine) {
            return;
        }
        // The answer is two halves (task T-03 of job `cold-start-splash-hold`): the phase names the page
        // recorded, then the facts about which page this is. Only the first half is announced - the second
        // is read here and nowhere else, because a fact is not a moment.
        const halves: string[] = HostRuntime.splitAnswer(reply);
        const answer: string = halves[0];
        const facts: string[] = HostRuntime.splitPhases(halves[1]);
        for (const name of HostRuntime.splitPhases(answer)) {
            if (this.phaseAnnounced.indexOf(name) < 0) {
                this.announcePhase(name);
            }
        }
        // The facts, handed to the shell BEFORE this sample's close checks (task T-04 of job
        // `cold-start-splash-hold`). On a wizard the fact and the close below it land on ONE sample, so a
        // delivery placed after them would never happen on the page that needs it most.
        for (const fact of facts) {
            if (this.factAnnounced.indexOf(fact) < 0) {
                this.announceFact(fact);
            }
        }
        if (this.phaseAnnounced.indexOf(PHASE_FIRST_TREE_ROW) >= 0) {
            // The first note row is what this window was opened for (task T-19), and since task T-02 of
            // job `cold-start-splash-hold` it is also the only phase that ends it.
            //
            // `splash-hidden` used to end it, and that was wrong in a way only the device could show:
            // upstream hides its own splash 83-104 ms BEFORE its tree puts the first `.tn-tree-row` in the
            // document (three cold starts, `qa/cold-start-splash-hold/T-01/evidence/` - `splash-hidden`
            // 1268.3 / 1161.1 / 1166.5 ms against `first-tree-row` 1372.5 / 1259.3 / 1250.1 ms on the page
            // clock). So the window closed one sample before the row it exists to observe, `first-tree-row`
            // was never once announced in the whole capture set (`window closed ... seen=body-mobile,
            // splash-hidden`), and the shell fell through to its 8 s bound at 7866 / 7867 / 7869 ms.
            //
            // `splash-hidden` still reaches both readers - it is announced in the loop above, and that is
            // all it is for now. The name passed here is the same phase the page's long-task window closes on
            // (`LONG_WINDOW_CLOSE_PHASE` in `web/apps/client/src/harmony/page-phases.ts`): one fact, one
            // spelling, on both sides of the channel.
            this.finishPagePhaseWindow(PHASE_FIRST_TREE_ROW);
            return;
        }
        // A page that says it has no note tree (task T-03 of job `cold-start-splash-hold`). The setup
        // family renders no `.tn-tree-row`, so waiting for one is waiting for ever, and its own boot
        // screen being done is the last readiness word it has: either upstream hid it (`splash-hidden`,
        // what a note page says) or the page took the element out of the document (`boot-screen-gone`,
        // what the wizard does - `setup.tsx`'s `body.replaceChildren` runs before `hideSplash()` and
        // leaves it nothing to mark). Both facts come from the page, because the host cannot see the DOM:
        // "no row after N samples" is not a fact about the page, it is a clock, and `body-mobile` arrives
        // on a note page and a wizard alike.
        //
        // The reason the row is checked first is the whole contract: a note page must be closed by its
        // own first row, never by this branch.
        const setupLayout: boolean = facts.indexOf(FACT_SETUP_LAYOUT) >= 0;
        const bootScreenGone: boolean = facts.indexOf(FACT_BOOT_SCREEN_GONE) >= 0;
        if (setupLayout && (bootScreenGone || this.phaseAnnounced.indexOf(PHASE_SPLASH_HIDDEN) >= 0)) {
            this.finishPagePhaseWindow(FACT_SETUP_LAYOUT);
            return;
        }
        if (this.phaseSamples >= PAGE_PHASE_SAMPLES) {
            this.finishPagePhaseWindow('budget');
            return;
        }
        this.phaseTimer = setTimeout((): void => {
            this.phaseTimer = -1;
            this.readPagePhases();
        }, PAGE_PHASE_SAMPLE_MS);
    }

    /**
     * Hands one observed phase to the two readers: the system bars, and the page shell.
     *
     * The bars go first because the shell's own listener is what fades a splash over them, and a
     * surface that repaints after the fade has started is a colour change the user sees. Each phase
     * is announced at most once per load, so neither reader can be told the same moment twice.
     */
    private announcePhase(name: string): void {
        this.phaseAnnounced.push(name);
        console.info('[PAGE-PHASE] phase=' + name + ' afterMs=' + (Date.now() - this.phaseWindowStartMs) +
            ' sample=' + this.phaseSamples + ' n=' + this.appPageCount);
        Insets.instance().pagePhase(name);
        const listener = this.phaseListener;
        if (listener !== null) {
            listener(name);
        }
    }

    /**
     * Hands one page-side fact to the shell, once per load (task T-04 of job `cold-start-splash-hold`).
     *
     * The window reads the fact on every sample it is true, so the dedupe here is what makes "once per
     * load" true; `openPagePhaseWindow` clears the list for the next load, the same way it clears the
     * phase list. The line is `[PAGE-FACT]`, not `[PAGE-PHASE]`: a fact is not a moment, and a reader that
     * counts phase lines must keep seeing only phases. The system bars are deliberately not told - they
     * take moments, and T-02 already closes their window on the row or on the setup branch.
     */
    private announceFact(fact: string): void {
        this.factAnnounced.push(fact);
        console.info('[PAGE-FACT] fact=' + fact + ' afterMs=' + (Date.now() - this.phaseWindowStartMs) +
            ' sample=' + this.phaseSamples + ' n=' + this.appPageCount);
        const listener = this.pageFactListener;
        if (listener !== null) {
            listener(fact);
        }
    }

    /** Ends the window: one line, no timer, and the bars are told the boot is over (task T-19). */
    private finishPagePhaseWindow(reason: string): void {
        if (this.phaseTimer >= 0) {
            clearTimeout(this.phaseTimer);
            this.phaseTimer = -1;
        }
        if (!this.phaseWindowOpen) {
            return;
        }
        this.phaseWindowOpen = false;
        console.info('[PAGE-PHASE] window closed reason=' + reason + ' samples=' + this.phaseSamples +
            ' seen=' + (this.phaseAnnounced.length === 0 ? 'none' : this.phaseAnnounced.join(',')));
        // From here on nothing reports another phase, so the bars hand over to their in-session watch -
        // a theme picked in the app's settings reloads no page, and no event announces it.
        Insets.instance().bootWindowClosed();
    }

    /**
     * The two halves of one answer: the phase names first, then the page-side facts (task T-03 of job
     * `cold-start-splash-hold`).
     *
     * Always two entries, so the caller reads the same shape whether the page answered both halves, one,
     * or nothing at all. An engine or an older overlay that answers a bare list of phases is the `bar < 0`
     * branch, and its facts are then empty - which is exactly "this page told me nothing about itself".
     */
    private static splitAnswer(answer: string): string[] {
        const text: string = answer === undefined || answer === null ? '' : answer.trim();
        const bar: number = text.indexOf('|');
        if (bar < 0) {
            return [text, ''];
        }
        return [text.substring(0, bar), text.substring(bar + 1)];
    }

    /** The names in one comma-separated half of an answer, trimmed, empty ones dropped, duplicates dropped. */
    private static splitPhases(answer: string): string[] {
        const text: string = answer === undefined || answer === null ? '' : answer.trim();
        if (text.length === 0) {
            return [];
        }
        const out: string[] = [];
        for (const part of text.split(',')) {
            const name: string = part.trim();
            if (name.length > 0 && out.indexOf(name) < 0) {
                out.push(name);
            }
        }
        return out;
    }

    /**
     * The host end of channel B: the proxy method the page calls (boundary contract
     * `docs/design/api/web-network.md` v5 B0.1; the name split is ADR 0008 section 5).
     *
     * The return value carries nothing. ArkWeb dispatches an async proxy method and hands the page its
     * dispatch code instead of a Promise - measured on the target device, on both registration paths,
     * while the request itself went out and the server answered 200. So the shape is: the page passes
     * the id it chose plus B1's request text, and the answer goes back through `deliver()` below.
     *
     * The request itself is a pass-through: `NativeHttp` answers B2's response text or
     * `{"error":"E_...: ..."}`, never rejects, never retries and never parses the request twice, so
     * this method must not add a second opinion about any of that. `handleHttpRequest` is the callee
     * and is itself registered nowhere - the page only ever sees this name.
     */
    httpRequest(requestId: string, requestJson: string): void {
        this.answer(requestId, requestJson);
    }

    /**
     * One request through the native transport, then its answer back to the page.
     *
     * Nothing here can throw at the caller: the request is already dispatched, so a failure has to
     * arrive as an answer, never as an exception with no page waiting for it.
     *
     * T-46: the transport answers a PLAN, not a text, and this is where the plan is carried out. Two
     * of its three routes stay exactly what they were - `single` is the v9 one-injection route (with
     * T-09's `MAX_DELIVER_CHARS` backstop still in front of it), and a refusal still leaves as one
     * script carrying a named error. The third route, `chunked`, is the one this task adds: a body
     * larger than one frame cannot be one string literal, so it goes out as a head frame plus frames.
     */
    private async answer(requestId: string, requestJson: string): Promise<void> {
        // T-12 first-run patch: the setup wizard's own request goes to the address the user just typed,
        // so the allowlist has to take that report first. A no-op once an origin is stored.
        await this.adoptFirstRunDestination();
        const prepared: PreparedAnswer = await this.ask(requestJson);
        if (prepared.kind === DELIVERY_CHUNKED) {
            // A body over one frame (contract §4.4, host side): head frame first, then the body, one
            // injected script per frame.
            await this.deliverChunked(requestId, prepared);
            return;
        }
        if (prepared.kind === DELIVERY_REFUSE) {
            // A body over a whole answer: not one frame is sent, and the refusal carries the real
            // length (§4.4). Refused whole, because a shorter answer the page parses as complete is
            // worse than an answer that says it was too big.
            const refused: string = JSON.stringify(
                toContractError('E_TOO_LARGE', 'deliver ' + prepared.chars + ' bytes'));
            await this.deliver(requestId, refused);
            return;
        }
        const answer: string = prepared.text;
        const text: string = answer.length > MAX_DELIVER_CHARS
            ? JSON.stringify(toContractError('E_TOO_LARGE', 'deliver ' + answer.length + ' bytes'))
            : answer;
        await this.deliver(requestId, text);
    }

    /**
     * Takes the page's report of the sync destination at the moment of a request - the wizard's
     * first run (task T-12) and a change of the sync server (task T-49).
     *
     * T-12's case: the wizard types an address into the page, the app then posts
     * `POST /api/setup/sync-seed` to it, and that request was refused with `E_HOST_NOT_ALLOWED`
     * before the host had ever seen the address. T-49's case is the same request one save later: a
     * user who moves the sync settings to another server is refused in exactly the same way, and
     * until now the only ways out were wiping the app's data or restarting - and on the T-48 device
     * neither helped, because the remembered value was the autofill residue `https://no`.
     *
     * The rules, in order:
     *  1. **The value has to be a whole address** (`wholeOrigin`): `https://no` - one label, no dot -
     *     is refused here, logged with its reason, and changes nothing.
     *  2. **Nothing usable stored**: the report is taken as T-12 built it
     *     (`shouldAdoptReportedOrigin`), adopted AND persisted, so the window closes on the first
     *     adoption.
     *  3. **A different whole origin**: the report REPLACES the stored one. Exactly one sync origin
     *     is allowed at a time - the one most recently saved - so the previous server stops being a
     *     destination immediately. Keeping both was the alternative and it is refused on purpose:
     *     every entry on that list is a host this app will carry `trilium-cred` and the session
     *     cookie to, and a list that grows with every server a user ever tried out is a list nobody
     *     can read afterwards.
     *
     * The report is read from the page, never from the request text, and still at a moment the host
     * chooses (a request is about to be judged) - T-25's rule that the request cannot name its own
     * destination is untouched.
     *
     * What this costs, written down here instead of being discovered later: the page's
     * `__tnSyncHost` is now believed for a CHANGE as well as for the first run, so a note's script
     * that sets it and then makes the page send one request can move the destination inside the same
     * session instead of needing a relaunch. That is the residual risk
     * `docs/design/api/web-network.md` already records ("脚本改 `syncServerHost` 后，重启 App 会被采纳"),
     * one relaunch cheaper; the clean fix for it is still the host-owned settings screen in that
     * document's M4 list, and not a rule that can live in this file.
     *
     * Nothing here can fail a request: an unreadable page, an unchanged value or a value that is not
     * an address leaves the allowlist exactly as it was, and the request is judged as before.
     */
    private async adoptFirstRunDestination(): Promise<void> {
        // T-49: read on every request, because the settings can change in the middle of a session.
        let reported: string = '';
        try {
            reported = await this.evalString(SYNC_HOST_SCRIPT);
        } catch (error) {
            const err = error as BusinessError;
            console.error('[SYNC-HOST-ERROR] stage=first-run-read code=' + err.code +
                ' msg=' + safeLogText(err.message));
            return;
        }
        const verdict: OriginVerdict = wholeOrigin(reported);
        const origin: string = verdict.origin;
        if (origin === '') {
            if (verdict.reason !== 'empty') {
                console.info('[SYNC-HOST] refused reported=' + safeLogText(reported) +
                    ' reason=' + verdict.reason);
            }
            return;
        }
        const stored: string = this.syncOriginStored ? this.syncOrigin : '';
        if (origin === stored) {
            return;
        }
        if (shouldAdoptReportedOrigin(stored, reported)) {
            console.info('[SYNC-HOST] first-run adopted=' + origin + ' (the setup wizard is about to use it)');
            await this.rememberSyncOrigin(origin);
            return;
        }
        console.info('[SYNC-HOST] switched=' + origin + ' was=' + (stored === '' ? 'none' : stored));
        await this.rememberSyncOrigin(origin);
    }

    /**
     * One request through the native transport.
     *
     * `handleHttpRequest` answers a delivery plan and never rejects, so the `catch` is the last line
     * of defence rather than the normal path - but a rejection here would leave the page waiting for
     * an answer that never comes, so it is turned into a named failure like any other. That failure
     * takes the `single` route because an error text is one short string: there is no body to cut.
     */
    private async ask(requestJson: string): Promise<PreparedAnswer> {
        try {
            return await handleHttpRequest(requestJson);
        } catch (error) {
            const err = error as BusinessError;
            return {
                kind: DELIVERY_SINGLE,
                text: JSON.stringify(toContractError('E_INTERNAL', 'the native transport rejected: ' + err.message)),
                body: '',
                chars: 0,
                bounds: [],
                frames: 0
            };
        }
    }

    /**
     * Hands one answer to the page, keyed by the id the page chose, and forgets it.
     *
     * This is how a ONE-SCRIPT answer leaves the host (`single`, and the named failures): the proxy
     * method it came from returns ArkWeb's dispatch code, not a value the page can read. A split
     * answer leaves through `deliverChunked()` below, and the two never carry the same id at once -
     * the plan's route decides which one runs. A failed injection is logged and dropped - never
     * retried, because a sync push is not idempotent and a second delivery would apply it twice. No
     * queue either: an answer the page cannot take right now is lost, and the page's own timeout says so.
     */
    private async deliver(requestId: string, answerJson: string): Promise<void> {
        // The id is the page's own text and it lands in a hilog line, so it is cut and stripped of
        // control characters first (T-25, review item 3): a newline inside it would forge a second,
        // entirely invented log line - and this log is what the M3 evidence is read from.
        const shown: string = safeLogText(typeof requestId === 'string' ? requestId : '');
        const controller = this.controller;
        if (controller === null) {
            console.error('[HOSTDELIVER] inject failed id=' + shown + ' code=-1 msg=controller is not attached');
            return;
        }
        // The answer is embedded as a JSON string literal, never concatenated into code: a body may
        // contain anything at all, including quotes and backslashes. The SCRIPT keeps the id verbatim
        // for the same reason - only the log line above is shortened.
        const script: string = 'window.__triliumHostDeliver(' + JSON.stringify(requestId) + ',' +
            JSON.stringify(answerJson) + ')';
        try {
            await controller.runJavaScriptExt(script);
            console.info('[HOSTDELIVER] id=' + shown + ' chars=' + answerJson.length);
        } catch (error) {
            const err = error as BusinessError;
            console.error('[HOSTDELIVER] inject failed id=' + shown + ' code=' + err.code +
                ' msg=' + safeLogText(err.message));
        }
    }

    /**
     * Hands a SPLIT answer to the page, one injected script per frame (task T-46).
     *
     * The shape is the contract's, and every part of it is a rule rather than a preference
     * (`docs/design/api/web-network.md` §4.2 and §4.4, host side):
     *
     * - **`seq 0` is the head frame** - the plan's `text`, built by `core/deliver-plan.ts` and carrying
     *   `{status, headers, chars}`. It goes first so the page can say how big this answer is before it
     *   allocates anything for it.
     * - **`seq >= 1` is the body**, exactly the characters between two consecutive offsets the plan
     *   decided. The host does not re-divide the body here: a second division is a second answer to
     *   "where does frame 7 start", and the first frame that disagrees with the page's total is a
     *   `E_CHUNK_BAD`.
     * - **one `runJavaScriptExt` per frame, one `await` after another.** The loop is in this method on
     *   purpose: it is what keeps `deliver()` "one answer, one injection" - the property T-09 pinned
     *   and T-43 re-asserted - true for the small answers that are the overwhelming majority.
     * - **the first failed injection abandons the whole answer** (§4.4 Rules 14): no later frame, no
     *   retry, no queue. Once a frame is lost the answer is already incomplete, and half a JSON is
     *   worse than none. The page's own two timers are what eventually settle the request it is
     *   waiting on (§4.3, §4.8).
     * - **the body never reaches hilog** (Rules 18): the one success line carries the id, the body's
     *   character count, the frame count and the host-side duration - and not one character of the
     *   answer itself. That line is also the judge of the device evidence (`frames=` is how a reader
     *   tells the split route from the single one), so its fields are pinned by name.
     */
    private async deliverChunked(requestId: string, prepared: PreparedAnswer): Promise<void> {
        // The id is page text and it lands in a hilog line, so it is sanitised once here and that
        // one value is used by every line this method writes (T-25's rule, Rules 11).
        const shown: string = safeLogText(typeof requestId === 'string' ? requestId : '');
        const total: number = prepared.frames;
        const startedAt: number = Date.now();
        const controller = this.controller;
        if (controller === null) {
            console.error('[HOSTDELIVER] chunk failed id=' + shown + ' seq=0 total=' + total +
                ' code=-1 msg=controller is not attached');
            return;
        }
        for (let seq: number = 0; seq < total; seq++) {
            const payload: string = seq === 0
                ? prepared.text
                : prepared.body.substring(prepared.bounds[seq - 1], prepared.bounds[seq]);
            // The four positional arguments §4.2 pins and §Changing-this forbids reordering: id, seq,
            // total, text. Both strings are embedded as JSON literals, for the same reason the
            // single-answer route does it - a body may contain anything, quotes included.
            const script: string = 'window.__triliumHostDeliverChunk(' + JSON.stringify(requestId) + ',' +
                seq + ',' + total + ',' + JSON.stringify(payload) + ')';
            try {
                await controller.runJavaScriptExt(script);
            } catch (error) {
                const err = error as BusinessError;
                console.error('[HOSTDELIVER] chunk failed id=' + shown + ' seq=' + seq + ' total=' + total +
                    ' code=' + err.code + ' msg=' + safeLogText(err.message));
                return;
            }
        }
        console.info('[HOSTDELIVER] id=' + shown + ' chars=' + prepared.chars + ' frames=' + total +
            ' ms=' + (Date.now() - startedAt));
    }

    /**
     * Whether the `Web` component may load this URL in place.
     *
     * Exactly two answers are yes: the product page on our own loopback port, and
     * the blank page the component starts on. Everything else belongs to the
     * system browser (`Index.ets` hands it over), so a link inside a note cannot
     * turn the app into a browser pointed at an arbitrary site.
     */
    allowsNavigation(url: string): boolean {
        if (url === 'about:blank' || url === 'about:srcdoc') {
            return true;
        }
        if (this.loopbackPort <= 0) {
            // The port is not bound yet; the entry page is about to be loaded.
            return false;
        }
        return isLoopbackUrl(url, this.loopbackPort);
    }

    private async beginLoopback(context: common.UIAbilityContext): Promise<void> {
        // Armed before anything can load, so a stray page can never be measured as
        // the loopback page (ADR 0007: the label must match reality).
        this.loopbackArmed = true;
        const server: AssetHttpServer = new AssetHttpServer(context);
        const port: number = await server.start();
        if (port <= 0) {
            console.error('[PROBE-ERROR] segment=' + SEGMENT_LOOPBACK +
                ' stage=http-server code=-1 msg=the loopback HTTP server did not start');
            return;
        }
        this.assetServer = server;
        this.loopbackPort = port;
        this.loopbackOrigin = URL_LOOPBACK_PREFIX + port;
        this.loopbackUrl = this.loopbackOrigin + ENTRY_PATH;
        console.info('[HTTP] loopback entry port=' + port + ' url=' + this.loopbackUrl);
        // T-25: the transport starts with one allowed destination - the page we are about to load -
        // and gains the sync server as soon as preferences say which one that is.
        this.applyAllowlist();
        await this.loadSyncOrigin(context);
        this.navigateLoopback();
    }

    private navigateLoopback(): void {
        const controller = this.controller;
        if (controller === null) {
            console.error('[PROBE-ERROR] segment=' + SEGMENT_LOOPBACK +
                ' stage=navigate code=-1 msg=controller is not attached');
            return;
        }
        this.loopbackNavigations++;
        try {
            console.info('[HTTP] loadUrl attempt=' + this.loopbackNavigations + ' ' + this.loopbackUrl);
            // T-01 (cold-start timeline): the moment this navigation is handed to the engine, on the
            // app's own clock. The hilog prefix carries a time too, but a reader may capture with any
            // `hilog -v` format; `t=` is epoch milliseconds in every one of them, so the timeline can
            // be rebuilt from a dump whose prefix this parser cannot read.
            console.info('[BOOT-TIME] stage=loadUrl attempt=' + this.loopbackNavigations + ' t=' + Date.now());
            controller.loadUrl(this.loopbackUrl);
        } catch (error) {
            const err = error as BusinessError;
            console.error('[PROBE-ERROR] segment=' + SEGMENT_LOOPBACK +
                ' stage=navigate attempt=' + this.loopbackNavigations + ' code=' + err.code + ' msg=' + err.message);
        }
    }

    /** Called from the `Web` component's `onPageEnd`. */
    onPageEnd(): void {
        const url: string = this.currentUrl();
        if (isLoopbackUrl(url, this.loopbackPort)) {
            // The product page: observe it, never probe it.
            // T-01: the end of the load, one line, whichever way the decision below goes - the
            // timeline's third segment ends here. Logging decides nothing; see `scheduleLoopbackNavigation`.
            console.info('[BOOT-TIME] stage=page-end loopback=true t=' + Date.now());
            this.observeAppPage(url);
            // T-28: a print document is not the application page, and the window below is the
            // "remember the app's own theme" window. Over the print document it would read the PAPER,
            // which is white, and write `stored=light` into the preferences - the user's theme changed
            // by doing an export, and the next cold start painted from it (`T-26-device.md` §7:
            // `22:05:20.192 [BOOT-THEME] kind=light was=dark` about 1.5 s after this event).
            //
            // The decision therefore comes BEFORE the window is opened, not inside it: "not remembered"
            // is a fact about which page this is, and a window that opened and then refused would still
            // be a reading taken off the wrong document. `currentUrl()` is what this method already
            // holds - no parameter, no call site changed (row T-28 ①).
            //
            // `observeAppPage` and the phase window are NOT gated on this: they are measured evidence
            // and a boot timeline, and the print document having its own is not this row's root (row
            // T-28 DoD 6 - changing either here would be the "顺手改" it forbids).
            if (isPrintDocumentUrl(url)) {
                console.info('[BOOT-THEME] print document, no theme window url=' + url);
            } else {
                // T-16: the product page has finished loading, which is the first moment its background
                // can be read - and, on this app's boot sequence, not yet a moment it can be believed.
                // See `BOOTSTRAP_THEME_READ_MS` for the measured order of the readings.
                this.watchPageBackground();
            }
            // T-19: the same moment opens the page-phase window. The load event is when the document is
            // there; the first note row is still ahead, and the shell fades its splash on that.
            this.openPagePhaseWindow();
            return;
        }
        console.info('[HTTP] page end ignored (not the loopback page) url=' + url);
        // A load that is NOT the product page just finished, so the product page is not what the user
        // is looking at, and the way back is one more navigation. On a normal cold start this branch is
        // not reached: the shell starts on no document at all (`pages/Index.ets`'s `src` is empty, task
        // T-03 / ADR 0002), so the first `loadUrl` is the first navigation and nothing commits over it.
        // It stays because a platform may still load a document of its own - that is the case this
        // branch was written for - and because after a real navigation away this is the only way back.
        // The product page has to be the LAST navigation to stay on screen.
        console.info('[BOOT-TIME] stage=page-end loopback=false t=' + Date.now());
        this.scheduleLoopbackNavigation('the initial page finished loading');
    }

    private scheduleLoopbackNavigation(reason: string): void {
        if (this.loopbackUrl === '') {
            // NOT the "skip because it already loaded" case contract §Rules 11
            // forbids. There is simply no URL to load yet: `loopbackUrl` is only
            // set once the port is bound, and `loadUrl('')` would throw and be
            // reported as a failed run instead of a not-yet-started one.
            console.info('[HTTP] loopback navigation deferred (entry url not ready)');
            return;
        }
        if (this.loopbackNavigations >= MAX_LOOPBACK_NAVIGATIONS) {
            return;
        }
        console.info('[HTTP] loopback navigation scheduled (' + reason + ') attempt=' +
            (this.loopbackNavigations + 1));
        setTimeout(() => {
            if (this.loopbackUrl !== '') {
                this.navigateLoopback();
            }
        }, LOOPBACK_RENAVIGATE_DELAY_MS);
    }

    /**
     * One finished load of the product page, recorded as evidence and nothing else.
     * It counts the loads because the component reloads once when the service
     * worker takes control, so "page n=2" on a first launch is normal.
     */
    private async observeAppPage(url: string): Promise<void> {
        this.appPageCount++;
        const elapsedMs: number = this.bootAtMs > 0 ? Date.now() - this.bootAtMs : -1;
        let observation: string = '';
        try {
            observation = await this.evalString(APP_OBSERVE_SCRIPT);
        } catch (error) {
            const err = error as BusinessError;
            console.error('[APP-ERROR] stage=observe n=' + this.appPageCount +
                ' code=' + err.code + ' msg=' + err.message);
        }
        console.info('[APP] page n=' + this.appPageCount + ' segment=' + SEGMENT_LOOPBACK +
            ' elapsedMs=' + elapsedMs + ' pid=' + process.pid + ' uptime=' + process.uptime() +
            ' page=' + url + ' obs=' + observation);
        const server = this.assetServer;
        if (server !== null) {
            console.info('[APP] http port=' + server.port() + ' requests=' + server.requestCount());
        }
        // Every finished load is a document that may be a fresh one (`Web` reloads once when the
        // service worker takes control), and a fresh document has none of the custom properties the
        // page's safe-area rules expect.
        Insets.instance().apply();
        // T-25: the overlay announces the configured sync server on this document; the host takes it
        // once per launch (`refreshSyncOrigin` explains why once).
        await this.refreshSyncOrigin();
        // T-01: the measurement runs after all of the above, and PageReport holds the readiness gate of
        // `host-events.md` v6 (`safeAreaReady && body.mobile && overlayRows > 0`, 20 s budget) - see
        // `PageReport.openGate`. It is deliberately the last of the three: the gate can hold it for
        // seconds on a cold start, and nothing else in a page load may be made to wait behind it.
        await PageReport.instance().report(url);
    }

    /** Stops the loopback listener. Called from `EntryAbility.onDestroy`. */
    shutdown(): void {
        const server = this.assetServer;
        this.assetServer = null;
        this.loopbackUrl = '';
        this.loopbackPort = 0;
        // T-16: the background-reading window is the process's as well. A tick that outlived the
        // listener would ask a page that is already gone for its colour.
        if (this.bootstrapThemeTimer >= 0) {
            clearTimeout(this.bootstrapThemeTimer);
            this.bootstrapThemeTimer = -1;
        }
        // T-19: the phase window is the process's as well - a sample that outlived the page it is
        // about would ask a document that is already gone.
        if (this.phaseTimer >= 0) {
            clearTimeout(this.phaseTimer);
            this.phaseTimer = -1;
        }
        this.phaseWindowOpen = false;
        if (server !== null) {
            console.info('[HTTP] shutdown requested');
            server.stop();
        }
    }

    private currentUrl(): string {
        const controller = this.controller;
        if (controller === null) {
            return '';
        }
        try {
            return controller.getUrl();
        } catch (error) {
            const err = error as BusinessError;
            console.error('[HTTP-ERROR] stage=getUrl code=' + err.code + ' msg=' + err.message);
            return '';
        }
    }

    /**
     * Runs a script in the page and returns its string result. The ArkWeb bridge
     * hands a string back JSON-quoted (`"complete"`), so the quotes are stripped
     * here - that is the difference between a check that can pass and one that can
     * never pass.
     */
    private async evalString(script: string): Promise<string> {
        const controller = this.controller;
        if (controller === null) {
            throw new Error('controller is not attached');
        }
        const message = await controller.runJavaScriptExt(script);
        if (message.getType() !== webview.JsMessageType.STRING) {
            throw new Error('script result type=' + message.getType() + ' is not a string');
        }
        return HostRuntime.unwrap(message.getString());
    }

    private static unwrap(raw: string): string {
        if (raw.length < 2 || !raw.startsWith('"') || !raw.endsWith('"')) {
            return raw;
        }
        const body: string = raw.substring(1, raw.length - 1);
        let out: string = '';
        let i: number = 0;
        while (i < body.length) {
            const ch: string = body.charAt(i);
            if (ch !== '\\') {
                out += ch;
                i++;
                continue;
            }
            const next: string = body.charAt(i + 1);
            if (next === 'n') {
                out += '\n';
            } else if (next === 't') {
                out += '\t';
            } else if (next === 'r') {
                out += '\r';
            } else if (next === 'b') {
                out += '\b';
            } else if (next === 'f') {
                out += '\f';
            } else if (next === 'u') {
                out += String.fromCharCode(parseInt(body.substring(i + 2, i + 6), 16));
                i += 4;
            } else {
                out += next;
            }
            i += 2;
        }
        return out;
    }
}
