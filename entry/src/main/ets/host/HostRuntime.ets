import { webview } from '@kit.ArkWeb';
import { common } from '@kit.AbilityKit';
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
        this.beginLoopback(context);
    }

    /**
     * The system back press, for the page's `onBackPress` to forward. It returns `true`
     * synchronously and leaves the decision to the page - see `BackKey`.
     */
    handleBackPress(): boolean {
        return BackKey.instance().handleBackPress();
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
