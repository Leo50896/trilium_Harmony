import { webview } from '@kit.ArkWeb';
import { common, Want } from '@kit.AbilityKit';
import { BusinessError } from '@kit.BasicServicesKit';

import { window } from '@kit.ArkUI';
import { FACT_SETUP_LAYOUT, HostRuntime } from '../host/HostRuntime';
import { LOOPBACK_PORT } from '../host/AssetHttpServer';
import { FileSelector } from '../host/FileSelector';
import { DownloadDelegate } from '../host/DownloadDelegate';
import { Insets } from '../host/Insets';
import { PrintEngine, printDocUrl } from '../host/kit/PrintEngine';
import { FAILURE_HOLD_MS, LOADING_MAX_MS, MIN_VISIBLE_MS, PrintLoading } from '../host/kit/PrintLoading';
import { PrivacyGate, PrivacyPolicy, PrivacySection } from '../host/PrivacyGate';
import { backgroundFor } from '../core/bootstrap-theme';
import { OVERLAY_PROBE_SELECTOR } from '../core/page-report';
import { BOUND_WAIT, boundDecision, rearmBoundAfterGate, rearmForTheStartingPage } from '../core/splash-bound';
import {
    READY_ASK,
    READY_DISMISS,
    READY_NONE,
    READY_ROW,
    READY_STOP,
    readyDecision,
    rowInDocument
} from '../core/splash-ready';

/**
 * How long the splash takes to fade once the product page has finished loading (task T-16).
 *
 * 200 ms is the briefing's number: long enough that the hand-over is a fade and not a cut, short
 * enough that it is over before a reader could mistake it for a slow page.
 */
const SPLASH_FADE_MS: number = 200;

/**
 * The clover's width as a fraction of the screen (task T-16).
 *
 * The resource is a 1024x1024 PNG on a transparent background, so it is drawn at a fraction of the
 * width and kept square (`aspectRatio(1)`) - a fixed size in vp would be a different fraction on a
 * phone and on a tablet.
 */
const SPLASH_ICON_WIDTH: string = '40%';

/**
 * How far the mark-and-name lockup sits above true centre (task privacy-consent/T-07).
 *
 * Geometric centring puts the box's middle at the middle of the screen, but a mark with a line of text
 * beneath it carries its weight low: the eye reads the pair as sitting under the centre, and the empty
 * band above looks like unused space rather than margin. Twelve vp up is the smallest shift that fixes
 * it without the lockup reading as top-aligned.
 */
const SPLASH_LOCKUP_LIFT: number = -12;

/** The gap between the mark and the name, tight enough that they read as one lockup. */
const SPLASH_NAME_GAP: number = 12;

/** How far under the name the boot's progress line sits. */
const SPLASH_PROGRESS_GAP: number = 26;

/**
 * How long the shell may cover the screen at most, counted from `aboutToAppear` (task T-19).
 *
 * The splash is dismissed by the page's first note row (`first-tree-row`), which is a fact about a
 * page that can also fail: a database that never opens, a worker that never answers, a tree that
 * renders nothing. Without this bound "cover until the first row" would mean "cover until the app is
 * killed", which is `qa/gaps.md` G103 in another place. 8 s is the briefing's number, and it is past
 * every stage this app's boot has been measured at.
 */
const SPLASH_BOUND_MS: number = 8000;

/**
 * The reason `dismissSplash` receives when that bound was what ended the cover (task T-19, ADR 0026 v3
 * item 3).
 *
 * Named rather than spelled at the two call sites, because it decides whether the page's own boot
 * screen comes back: the bound is the one path where the page never showed what this shell was covering
 * FOR, so it is the one path that has to give the page its fallback.
 */
const SPLASH_REASON_BOUND: string = 'bound';

/**
 * The reason `dismissSplash` receives when the shell saw the page's first note row itself (task T-01 of
 * job `cold-start-splash-hold`).
 *
 * Not `first-tree-row`: that reason belongs to the phase the HOST announces, and those two roads are
 * kept apart on purpose - the log has to say which one ended the cover on a given launch, because the
 * whole defect this task fixes was a watch that stopped one tick before the row and the phase never
 * arriving. The page's own name for the moment is still `first-tree-row`, and this constant's comment is
 * the one place the two spellings meet.
 */
const SPLASH_REASON_ROW_SEEN: string = 'row-seen';

/**
 * The reason `dismissSplash` receives when the page said it has no note tree at all (task T-04 of job
 * `cold-start-splash-hold`).
 *
 * A wizard renders no `.tn-tree-row`, so the cover has nothing to wait for: the page's own `setup-layout`
 * fact IS its readiness word, and the user should see the wizard instead of a logo. Measured on the
 * emulator before this task: the wizard was drawn at ~2.1-2.3 s and the cover came off at 7.87 s, every
 * run. The 8 s bound stays armed and is still the fallback for a page that says nothing this shell knows.
 */
const SPLASH_REASON_SETUP_LAYOUT: string = 'setup-layout';

/**
 * How often, and how many times, the shell asks the page whether its first note row is in the document
 * (task T-01 of job `cold-start-splash-hold`).
 *
 * Why the shell asks at all. The host's own page-phase window (`host/HostRuntime.ets`) stops sampling the
 * first time it sees `splash-hidden`, and the measured cold starts say the row arrives 83-104 ms AFTER
 * that moment (three runs, `qa/cold-start-splash-hold/T-01/evidence/`) - one tick past the window's edge, so
 * `first-tree-row` was never announced and the cover waited for the 8 s bound every time (7866 / 7867 /
 * 7869 ms). The row is not early and not missing: it is late, and a watch that keeps asking finds it.
 *
 * 100 ms is the period that window already used, so a row is noticed within one tick of arriving and the
 * tick itself is the settle: it is more than a frame at 16-120 Hz, so a row that reached the document
 * has had a paint opportunity before this page asks to fade. 40 asks is 4 s - four times the slowest
 * measured row (1121 ms) and half the bound below, which stays the only fallback for a page that renders
 * no row at all.
 */
const TREE_ROW_ASK_MS: number = 100;
const TREE_ROW_ASKS: number = 40;

/**
 * The ask itself: is the page's first note row in the document?
 *
 * `OVERLAY_PROBE_SELECTOR` is `core/page-report.ts`'s `.tn-tree-row` - the same class the readiness gate
 * counts and the one the page's own recorder marks `first-tree-row` for, so the shell, the gate and the
 * page's table all mean one thing by "a tree row". The answer is the rule module's own token, never a
 * sentence: `readyDecision` reads it, and an ask that threw says {@link READY_NONE} rather than leaving
 * the shell to guess.
 *
 * This is the same kind of call as `CLAIM_SPLASH_SCRIPT` below, over the same channel: `runJavaScript`
 * from the host to the document. It adds nothing to the page↔host contract, and nothing on the page can
 * call it (ADR 0026's refusal of a second proxy method stands).
 */
const TREE_ROW_SCRIPT: string = '(function () {'
    + 'try {'
    + 'return document.querySelector("' + OVERLAY_PROBE_SELECTOR + '") !== null ? "'
    + READY_ROW + '" : "' + READY_NONE + '";'
    + '} catch (e) { return "' + READY_NONE + '"; }'
    + '})();';

/**
 * The class this shell puts on the page's `<html>` element while its own splash is the boot screen
 * (task T-19).
 *
 * `compatibility/overlay/standalone/63-page-splash-hidden.css` hides the page's own `#splash` behind
 * exactly this marker, and it is the switch of the fallback: the marker is written by
 * `claimPageSplash` below, which runs only while `splashVisible` is true. So a launch where this
 * ArkUI layer did not mount leaves the upstream boot screen exactly as it was, and a page that is not
 * covered by anything does not lose its only progress indicator.
 */
const SHELL_SPLASH_CLASS: string = 'tn-shell-splash';

/**
 * The script that marks the page as covered by this shell's splash (task T-19).
 *
 * `document.documentElement`, not `body`: the stylesheet is written `html.<marker> #splash`, and the
 * document element is the one node a document has before `<body>` is parsed - the marker may arrive
 * while the page is still being built, and it has to be on the node the rule names.
 *
 * It answers a short token so the log says whether the marker landed. This is NOT a page↔host method:
 * nothing here is callable from the page, and `__triliumHost` is untouched (ADR 0026 keeps the
 * existing `runJavaScriptExt` channel and adds nothing to the contract).
 */
const CLAIM_SPLASH_SCRIPT: string = '(function () {'
    + 'var root = document.documentElement;'
    + 'if (!root || !root.classList) { return "no-root"; }'
    + 'root.classList.add("' + SHELL_SPLASH_CLASS + '");'
    + 'return "marked";'
    + '})();';

/**
 * The script that takes that marker off again, when the 8 s bound - and not a page phase - ended the
 * cover (task T-19, ADR 0026 v3 item 3).
 *
 * Why it has to exist. `63-page-splash-hidden.css` hides the page's own `#splash` behind this class, and
 * the claim is never withdrawn while the cover is up. That is correct on the normal path: the fade
 * uncovers a page whose first note row is already there, and a second boot screen behind it would be the
 * "two logos" the acceptance forbids. It is wrong on the bound: the page never reached its tree, so what
 * the fade uncovers is a page whose own boot screen - the upstream fallback CRD 0011 pays for - is still
 * hidden, and the user looks at an empty window for the rest of that document. Removing the class gives
 * the page back the one thing it can show.
 *
 * The same `runJavaScript` shape as `CLAIM_SPLASH_SCRIPT` and the same class constant: nothing here is
 * callable from the page, `__triliumHost` is untouched, and the two scripts cannot spell the marker
 * differently.
 */
const RELEASE_SPLASH_SCRIPT: string = '(function () {'
    + 'var root = document.documentElement;'
    + 'if (!root || !root.classList) { return "no-root"; }'
    + 'root.classList.remove("' + SHELL_SPLASH_CLASS + '");'
    + 'return "released";'
    + '})();';

/**
 * The only origin whose documents may call the proxy methods (task T-25).
 *
 * Without it, `javaScriptProxy` hands `window.__triliumHost` to EVERY document this component loads -
 * and a Trilium "web view" note renders an `<iframe>` pointing wherever the note says, so a remote
 * page could call `__triliumHost.httpRequest` directly, with the app's identity and its privileges,
 * from an origin nobody vetted. The `permission` field of the registration takes the answer as a JSON
 * policy string (`JavaScriptProxy.permission`, `@since 12`): an object-level URL list, so the transport
 * exists only for the loopback page the product actually runs on.
 *
 * The port is not written here. It comes from `AssetHttpServer.LOOPBACK_PORT`, the constant the review
 * named, because two answers to "which origin is the app's own" is how an allowlist quietly stops
 * matching the app it protects.
 */
const PROXY_PERMISSION: string = '{"javascriptProxyPermission":{"urlPermissionList":['
    + '{"scheme":"http","host":"127.0.0.1","port":"' + LOOPBACK_PORT + '","path":""}]}}';

/**
 * How much of one page console message reaches hilog (task mobile-page-log/T-01).
 *
 * A console call from the page can carry a whole note - a title, a URL, a stringified object - and
 * everything written here is readable over `hdc`, so the line is cut rather than trusted. 512 is the
 * briefing's number: long enough for a stack frame and the message around it, short enough that one
 * message cannot flood the log.
 */
const PAGE_CONSOLE_LIMIT: number = 512;

/**
 * How much of the page's raw message is even looked at (security review of this task, optional 2).
 *
 * The page chooses the length of its own console message - `console.log('x'.repeat(N))` is one line of
 * code - and this callback runs on the UI thread. The fold below makes several copies of what it is
 * given, and on a very large message `.split().join()` can throw `RangeError`; capping the input first
 * bounds every copy. 4096 is far above any real stack and far below anything that hurts.
 */
const PAGE_CONSOLE_RAW_LIMIT: number = 4096;

/**
 * What a line break inside one console message becomes on its way to hilog (PM ruling Q-2).
 *
 * A page's error arrives with a stack, so a message that keeps its `\n` reaches hilog as several
 * lines and only the first one carries the `[PAGE] ` prefix - "every message is readable by its
 * prefix" would then be false from the second line on. ` | ` keeps the frames on one greppable line
 * and still shows where the breaks were.
 */
const PAGE_LINE_SEPARATOR: string = ' | ';

/**
 * Whether the URL the component is loading is the document that gets printed (task T-26, ADR 0014).
 *
 * The export path is a real navigation to the page's own print entry, `?print#<notePath>`
 * (`web/apps/client/src/widgets/NoteDetail.tsx`, HLD §2 boundary 2), so the identity of a print
 * document is in its URL and the host already knows it. ADR 0005 §3 option 6 refused the other way
 * round - a page↔host method to announce it - because that changes contract §C7 for a fact the host
 * can read.
 *
 * The reading is `getDevice()`'s (`web/apps/client/src/index.ts:145-159`): the QUERY string's
 * parameter NAMES, matched exactly. Two details are load-bearing:
 *
 *  - the query string ends at the `#`, and the hash may itself contain a `?`
 *    (`?print#root/x?ntxId=1`: the note's own tab state). So the `#` is located first and the query
 *    read between the `?` and it - which is also what keeps a `?` that arrived only inside the hash
 *    (`#root/x?print`) from becoming a query. `window.location.search` is empty for that URL, so the
 *    page would answer mobile and this must too;
 *  - a name is the whole segment before `=`, never a prefix or a suffix of it: `?printable=1` is not
 *    `print`, and neither is `?x=print` nor the hash-only `#print`.
 *
 * `URLSearchParams` would answer all of that, but whether ArkTS has it is not verified in this
 * repository, so the string is read by hand. The cost of being wrong is not a cosmetic one: a false
 * POSITIVE paints the whole application interface with the paper's white (row T-26, security half).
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

/**
 * The app's only page: a `Web` component that `HostRuntime` points at the loopback
 * server. Task T-01 built it as a probe shell with 1a/1b/2 buttons; task T-20
 * removed them (the probe is not part of the product) and closed the container
 * down to what the product needs.
 *
 * The container is deliberately narrow (security review of T-20, item 4):
 * - `fileAccess(false)`: every asset arrives over `http://127.0.0.1`, so nothing
 *   in the page may read `file://`;
 * - `mixedMode(MixedMode.None)`: the page is `http`, so its own requests are never
 *   "mixed content", and an `https` page pulled in through a note cannot silently
 *   downgrade;
 * - `onLoadIntercept`: only the loopback page and the blank start page load in
 *   place. Anything else - a link in a note, a redirect - is handed to the system
 *   browser instead of turning the app into a browser.
 *
 * Since task T-16 there is a second layer above that container: a splash drawn in ArkUI, in the
 * colour of the theme the page itself uses (ADR 0023 v2). The user's phone is in light mode and the
 * app's Trilium theme is dark, so the system start window - which cannot be changed for its first
 * frame - still paints white, and everything after it is now our own drawing.
 */
@Entry
@Component
struct Index {
    controller: webview.WebviewController = new webview.WebviewController();

    /**
     * The work that starts the page, held until the privacy gate is answered (ADR 0038).
     *
     * `HostRuntime.attach` is what navigates the `Web` to the loopback server, and the page opening the
     * local database is the thing consent has to come before. So the call is captured here rather than
     * made from `onControllerAttached`, and released from whichever of the two paths answers first: the
     * stored agreement (already given) or the agree button.
     *
     * Deferral is unconditional - even a user who agreed long ago sees the page start a tick later than
     * before - because `onControllerAttached` fires before the preference read resolves, and starting
     * the page there would leave a window in which it loaded ahead of the answer.
     */
    private pendingAttach: (() => void) | null = null;
    /**
     * EMPTY on purpose: the shell starts on NO document at all (task T-03, ADR 0002).
     *
     * This component loads its initial `src` by itself, before any of our code runs. While that value
     * was `about:blank` the engine committed that document ~215 ms AFTER the host's first navigation
     * and took the entry request away: the cold start navigated TWICE for one page load, and the user
     * watched an empty WebView for the 862 ms between the window and the real page beginning to load
     * (`<job folder>/T-03-nav.md`, `T-01-boot.md` section 4).
     *
     * An empty string asks the engine for no document, so the host's first `loadUrl`
     * (`HostRuntime.attach` -> `beginLoopback` -> `navigateLoopback`) IS the first navigation and there
     * is nothing left to commit over it. Two values that look tidier are both wrong here: `about:blank`
     * is the document that won, and the loopback URL is a document the engine would request ~137 ms
     * before the loopback server is listening (measured: `[HTTP] listening` 8323.222 vs
     * `[BOOT] loadContent pages/Index ok` 8323.085). This field is not assigned again either - the host
     * owns the navigation, and one owner is what makes the cold start's timeline readable.
     */
    src: string = '';

    /**
     * Which way the app's own theme goes, as the host remembered it: `'light'`, `'dark'`, or `''`
     * when nothing is known yet (task T-16, ADR 0023 v2).
     *
     * It is what the `Web` canvas, the container behind it and the splash are painted with, so a phone
     * in light mode running the app's dark theme no longer shows the system's white for the ~968 ms
     * between the window and the page. It starts empty and is replaced in `aboutToAppear` and then
     * whenever the host learns a new value, because the read is asynchronous and the first frame must
     * not wait for it: the resource is the fallback, and it is exactly what the app painted before this
     * task.
     */
    @State surfaceTheme: string = '';
    /**
     * Whether the document in the component right now is the one that gets printed (task T-26).
     *
     * `@State` rather than a plain field because `surfaceColor()` reads it while the page is laid out:
     * the canvas colour is an attribute of the `Web` component, so the change has to make the framework
     * repaint that attribute. It is set from `onPageBegin` and again from `onPageEnd`, i.e. from the two
     * events that say which document the component has, and from nothing else - a timer or a "when the
     * panel closes" guess would leave a window in which the colour belongs to the other document.
     */
    @State printDocument: boolean = false;
    /** The splash's opacity; `1` until the product page has finished loading (task T-16). */
    @State splashOpacity: number = 1;

    /** Whether the splash is still part of the layout at all (task T-16). */
    @State splashVisible: boolean = true;

    /**
     * How far the boot has got, 0 to 1, from the phases the PAGE announces and nothing else.
     *
     * Not a timer and not a spinner: a bar that fills on a clock is a promise the app cannot keep, and
     * this one has three facts behind it. The shell hears `body-mobile` when upstream has its database
     * open, `first-tree-row` when the notes are in the document, and `splash-hidden` when upstream has
     * taken its own cover away. Two are mapped here because the splash leaves at the second - a third
     * step nobody would see is a number that only exists to make the bar look busier.
     *
     * The opening 0.08 is the one step the shell owns: it exists because the page is being started, which
     * is why the bar is on screen at all. Everything after it is the page's news.
     */
    @State bootProgress: number = 0.08;

    /**
     * The privacy consent gate (privacy-consent/T-01, ADR 0038).
     *
     * `consentNeeded` is the only field the layout reads: while it is true the `Web` component below is
     * NOT BUILT, so the page - and with it the local database - does not start before the user has
     * agreed. That is what makes the app's claim true rather than careful wording: there is no page to
     * process anything with. `policy` is the text the generator wrote into `rawfile/privacy.json`, and
     * `policyPageOpen` shows the full text instead of the one-sentence summary.
     */
    @State consentNeeded: boolean = false;

    /**
     * Whether the stored answer has been read yet.
     *
     * Without it the release below cannot tell "no question to ask" from "the question has not been
     * asked yet", and it read the second as the first: `onControllerAttached` fires before the
     * preference read resolves, `consentNeeded` is still its default false, and the page started before
     * anyone had agreed. Measured on the device - `[PRIVACY] policy version=...` followed 150 ms later
     * by `[PRIVACY] page started after consent`, with no `gate=shown` in between.
     */
    private consentKnown: boolean = false;

    /**
     * The status bar's height in vp, so the gate's own text does not sit under the clock.
     *
     * Read from the window rather than written down: the device run showed the policy title and the
     * `关闭` control overlapping the status bar, and a hard-coded number would be right on one phone and
     * wrong on the next. `TYPE_SYSTEM` is the band the status bar occupies; the window is full screen
     * (task T-23), so nothing else reserves it for ArkUI content.
     */
    @State topInset: number = 0;
    @State policy: PrivacyPolicy | null = null;
    @State policyPageOpen: boolean = false;
    /** The 8 s upper bound on the splash; negative once it has fired or been cancelled (task T-19). */
    private splashBoundTimer: number = -1;
    /**
     * When the bound above was armed, or `-1` when none is counting down (task T-05 of job
     * `cold-start-splash-hold`).
     *
     * The timer's id says "a bound exists"; it cannot say how much of it is left. That is the question the
     * privacy gate's close has to ask: a gate answered at 7.6 s leaves 0.4 s of a clock that started before
     * the page existed, and the page is then uncovered a third of a second into its life (measured three
     * times; see `core/splash-bound.ts`). Written and cleared in the same places as `splashBoundTimer`, so
     * the two can never disagree about whether a bound is running.
     */
    private splashBoundAtMs: number = -1;
    /**
     * Whether a fade has been requested and has not finished yet (task T-02 of job
     * `cold-start-splash-hold`).
     *
     * Not `@State`: nothing is drawn from it. It exists because two roads now report the same moment - the
     * page phase `first-tree-row` (announced again since T-02) and the shell's own ask for `.tn-tree-row`
     * (T-01) - and they land within one 100 ms sample of each other. `splashVisible` cannot tell them
     * apart: it is true until the 200 ms animation finishes, so the second arrival would start a second
     * fade. Set at the top of `dismissSplash`, cleared in the `finish` body it runs, so the gate's own
     * re-armed bound can still fade later.
     */
    private splashFading: boolean = false;
    /**
     * The shell's own watch for the page's first note row (task T-01 of job `cold-start-splash-hold`).
     *
     * `treeRowTimer` is the next ask, `-1` when no ask is armed - the same bookkeeping the bound above
     * uses, and for the same reason: `aboutToDisappear` and `dismissSplash` both clear it, and a timer
     * that outlived the component it writes to would be a write to a destroyed component. `treeRowAsks`
     * is how many asks are left, and it is what `readyDecision` spends: at zero the watch stops and
     * nothing else happens - the cover stays up and the 8 s bound ends it, exactly as before this task.
     *
     * `treeRowWatching` is what makes the watch start once. The timer cannot say it: the first ask is
     * issued with no timer armed (the answer arms it), so a second phase arriving during that ask found
     * `treeRowTimer` at `-1` and started a SECOND watch - measured as two `[SPLASH] tree row watch open`
     * lines in capture `fix1`, which also reset the budget and burned it in half the time.
     */
    private treeRowWatching: boolean = false;
    private treeRowTimer: number = -1;
    private treeRowAsks: number = TREE_ROW_ASKS;

    /**
     * Whether the invisible engine's layer is part of the layout at all (task T-01 of job
     * `print-stay-on-note`, ADR 0001).
     *
     * `@State` because the render pass reads it: the layer's `Web` component exists only while this is
     * true, so the framework has to be told when it appears and - more importantly - when it goes. It is
     * set from exactly two places, both of them this page's own callback into `PrintEngine`: `true` when
     * the engine starts, `false` when the engine's one exit (`finish`) takes it down.
     */
    @State engineOn: boolean = false;

    /**
     * Which note the engine's layer is rendering: the path `PrintEngine` was started with, i.e. what goes
     * after the `#` of its document's URL.
     *
     * It is state for the same reason as `engineOn` - the render pass turns it into the layer's `src` - and
     * it is cleared in the same callback that takes the layer down, so a URL that is no longer wanted
     * cannot outlive the component it belonged to.
     */
    @State engineNote: string = '';

    /**
     * Which of its three states the export's loading layer is in (task T-03 of job `print-stay-on-note`,
     * ADR 0008 option C1).
     *
     * `'idle'` - nothing on screen. `'loading'` - the sheet, the sweep and `正在准备打印…`. `'failed'` - the
     * same sheet with the sweep parked and `没能准备好打印` under it. The layer itself is
     * `host/kit/PrintLoading.ets`, mounted for the page's whole life and hidden while idle, so raising it
     * is a state change and not a tree being built (ADR 0008 §5.2) - which is what keeps "on screen within
     * 80 ms of the tap" a fact about this field.
     *
     * It is written from three places and only three: `showPrintLoading` (raise), `failPrintLoading` (the
     * layer's own 9.8 s bound, and the engine's failure signal - task T-05, ADR 0010 A1) and
     * `landPrintLoading` (the one leave). The engine still owns the two MOMENTS - the first line of a
     * claimed export, and the panel really opening (or the export failing) - through its `onLoading` and
     * `onFailed` callbacks; this page owns what is drawn and for how long.
     */
    @State printLoadingPhase: string = 'idle';

    /**
     * Why the layer is leaving, for the `reason=` word on its one leave line (task T-05, ADR 0010 §4
     * item 3). Three words, one per cause, and a log reader has to be able to tell them apart:
     * `panel` - the system panel really opened, `timeout` - the layer's own 9.8 s bound fired, and
     * `export` - the engine reported a failure of its own.
     *
     * Reset to `timeout` by `showPrintLoading`, because a new appearance that never hears anything else is
     * the layer's own bound by definition; the engine's failure handler overwrites it with `export` before
     * it calls `failPrintLoading()`. It is NOT a fourth state: the phase still has three values and three
     * writers, and this field only names the one that leaves.
     */
    private printLoadingFailCause: string = 'timeout';

    /**
     * When the layer went up, in epoch milliseconds (task T-03, ADR 0008 A1).
     *
     * The 400 ms floor is `max(now, this + MIN_VISIBLE_MS)`, and the failure hold reports how long the
     * layer was up for. Nothing else reads it, and it is deliberately a plain number: a second timer that
     * "knows" when the layer appeared would be a second clock.
     */
    @State printLoadingShownAt: number = 0;

    /**
     * The layer's own bound: at `LOADING_MAX_MS` (9.8 s) the sweep stops and the sentence turns to the
     * failure one, 200 ms before the engine's own 10 s fence takes the whole layer down (ADR 0008 B1).
     * `-1` when none is armed.
     */
    private printLoadingMaxTimer: number = -1;

    /** The 1.2 s the failure sentence is held for after that bound fired (ADR 0008 B1). `-1` = none. */
    private printLoadingHoldTimer: number = -1;

    /** The leave, deferred to the end of the 400 ms floor when the panel opens sooner (ADR 0008 A1). */
    private printLoadingHideTimer: number = -1;

    /**
     * The engine itself: one instance for this process, one run per export (task T-01; a singleton since
     * task T-02, because the kit road reaches the same one through `PrintFile.printPdf`).
     *
     * It is created here rather than in `aboutToAppear` because the render pass reads its controller, and a
     * nullable field read during a render pass is how a page ends up building a component with no
     * controller at all. The two callbacks are installed in `aboutToAppear`, which runs before the first
     * render.
     */
    private printEngine: PrintEngine = PrintEngine.instance();

    /**
     * The listener goes in before the host can have a value, and every later change is followed.
     *
     * What this does NOT do is paint the remembered theme on the very first frame - that is impossible
     * here, and the field above says why: the stored value is read by `HostRuntime.loadBootstrapTheme`,
     * which starts from `HostRuntime.attach`, which runs from `onControllerAttached`, i.e. AFTER this
     * hook, and the preferences read is asynchronous on top of that. So `bootstrapTheme()` answers
     * `''` at this moment, the splash's first frames are `$r('app.color.start_window_background')`,
     * and they are repainted when that read lands (measured on the device: 134 ms of the system's
     * colour before `[BOOT-THEME] remembered=dark`).
     *
     * Why `aboutToAppear` is still the right hook: it runs before the `Web` component is created, so
     * the listener is in place before the host's first value can arrive, and neither call touches the
     * controller - `bootstrapTheme()` is synchronous, and `observeBootstrapTheme()` also hands over the
     * value that is already known, so a value that arrived before this hook is not lost either. The
     * splash is corrected by a state change, not by being right on the first frame.
     */
    aboutToAppear(): void {
        // First, because the branch it sets decides whether the `Web` below is created at all.
        this.loadPrivacyConsent();
        // The gate's back answers, registered with the host so `onBackPress` stays the one synchronous
        // forward the back-key contract (T-06b DoD 7) requires. Two cases, both measured on the device:
        // Back on the policy screen did nothing and the only exit was `关闭`, which sat under the status
        // bar; and a modal that ignores this key entirely is a trap.
        HostRuntime.instance().setShellBackHandler((): boolean => {
            if (this.policyPageOpen) {
                this.policyPageOpen = false;
                return true;
            }
            if (this.consentNeeded) {
                this.declinePolicy();
                return true;
            }
            return false;
        });
        // The band under the clock, for the two screens the gate draws. Not awaited: a first frame
        // without it is a frame with the padding missing, and it arrives one layout pass later.
        window.getLastWindow(getContext(this)).then((win: window.Window): void => {
            const area: window.AvoidArea = win.getWindowAvoidArea(window.AvoidAreaType.TYPE_SYSTEM);
            this.topInset = px2vp(area.topRect.height);
            console.info('[PRIVACY] status bar inset=' + this.topInset + 'vp');
        }).catch((error: BusinessError): void => {
            console.error('[PRIVACY-ERROR] stage=read-inset message=' + error.message);
        });
        this.surfaceTheme = HostRuntime.instance().startupThemeKind();
        HostRuntime.instance().observeBootstrapTheme((kind: string): void => {
            console.info('[BOOT-THEME] shell paints kind=' + (kind === '' ? 'none' : kind));
            this.surfaceTheme = kind;
        });
        // T-01 of job `print-stay-on-note`: the two-way line between this page and the engine. The page
        // owns the LAYOUT (a `Web` component can only be drawn by a page), the engine owns everything
        // else about that component. `engineOn` is written in exactly these two branches, which is what
        // makes "the engine leaves the layout in one place" a fact rather than a habit: the `false` here
        // is reached only through the engine's own `finish()`.
        this.printEngine.onLayer = (visible: boolean, notePath: string): void => {
            this.engineNote = notePath;
            if (visible) {
                this.engineOn = true;
                return;
            }
            this.engineOn = false;
        };
        // T-02 of job `print-stay-on-note`: the same two-way line, for the cover the user sees while the
        // engine works (ADR 0007 option A). The engine owns the two MOMENTS (the first line of a claimed
        // export, and the panel really opening - or the export failing); this page owns the drawing, in
        // the two methods below. It is not a second splash: it is the launch's own layer, re-used.
        this.printEngine.onLoading = (visible: boolean): void => {
            if (visible) {
                this.showPrintLoading();
                return;
            }
            this.hidePrintLoading();
        };
        // T-05 of job `print-stay-on-note`: the third signal (ADR 0010 option A1). The engine says "this
        // run did not produce a print"; the page turns that into the failure state T-03 already built,
        // through the one method that produces it - no new state, no new timer, no new sentence.
        //
        // The guard is load-bearing and not defensive. On the timeout road the layer's OWN 9.8 s bound
        // reaches this state 200 ms before the engine's 10 s fence does (ADR 0008 B1), so the engine's
        // `reason='bound'` arrives when the sentence is already on screen. Re-entering there would re-arm
        // the 1.2 s hold (the card would leave at 11.2 s instead of 11.0 s, and `[LOADING] failed` would
        // appear twice for one appearance) and would relabel a timeout as an engine failure. One
        // appearance, one sentence, one label: an arrival inside the hold is that appearance's echo.
        this.printEngine.onFailed = (reason: string): void => {
            if (this.printLoadingPhase === 'failed') {
                return;
            }
            this.printLoadingFailCause = 'export';
            this.failPrintLoading();
        };
        // T-03 of job `print-stay-on-note`: the card's failure state is reached from the engine's own third
        // signal above, and from the layer's own 9.8 s bound (`failPrintLoading`). The probe that used to arm
        // it from outside was deleted by task T-07 (ADR 0012 v3 A1): the page reads no `AppStorage` at all any
        // more, so there is one way into each state and it is the shipped one.
        // M1's experiment entry lived at this spot too (a watched `AppStorage` link that started the engine
        // from a shell parameter). Task T-07 deleted it with the ability's writer; the only starter of the
        // engine is now the kit road in `host/kit/PrintFile.ets`.
        // T-19 (G103): the splash is dismissed by the page's content, and a page that never reports a
        // first row must not be able to leave this layer covering the screen for the whole session.
        // Armed here and not in the render pass, because the render pass may run again for a state
        // change and the bound belongs to the launch of the splash, not to a rebuild of it.
        this.armSplashBound();

        // T-19: the hand-over moment is the page's FIRST NOTE ROW, not the end of its load. `onPageEnd`
        // fires about 300 ms in, when the document is parsed and the tree is still empty; the row is
        // what says the reader has something to look at. The host announces each phase it observes, and
        // this is the one that ends the cover - the listener fades once and ignores every later phase.
        HostRuntime.instance().observePagePhase((phase: string): void => {
            // T-01 of job `cold-start-splash-hold`: the shell starts asking the page for its first note
            // row on the first phase it hears. That phase is `body-mobile` - upstream has its database
            // open and the page can answer - and it is why the watch is started HERE and not from the end
            // of the load: task T-19 removed "the load ended" as a reason to take the cover away, and a
            // watch started there would be that trigger under another name (pinned by
            // `qa/store-ready/T-16/case-01`). The watch is idempotent, so hearing three phases starts it
            // once.
            //
            // The reason it exists at all, in one line: the host's phase window stops sampling at the
            // first `splash-hidden`, and the row lands 83-104 ms after that - so the phase below never
            // arrives on a normal cold start, and the cover used to wait for the 8 s bound instead.
            this.startTreeRowWatch();
            if (phase === 'first-tree-row') {
                // The notes are in the document: the bar is full for the instant before the fade, which is
                // what makes it read as finished rather than cut off.
                this.bootProgress = 1;
                this.dismissSplash('first-tree-row');
            } else if (phase === 'body-mobile') {
                // Upstream has its database open. Halfway is honest for this: the page exists and can
                // answer, and the notes are still being read.
                this.bootProgress = 0.55;
                console.info('[SPLASH] progress=' + this.bootProgress + ' phase=' + phase);
            } else {
                console.info('[SPLASH] still covering phase=' + phase);
            }
        });

        // T-04 of job `cold-start-splash-hold`: the page's FACTS, on their own channel (the host reads
        // them from the same answer the phases come in). Exactly one of them ends this cover, and only
        // because it means the row road can never finish: a page that says `setup-layout` is one of the
        // setup family - the first-install wizard above all - which renders no note tree at all. Waiting
        // for a row there is waiting for the 8 s bound: measured on the emulator, the wizard was drawn at
        // ~2.1-2.3 s and the cover came off at 7.87 s, every run (captures `wizard-1..3` of
        // `qa/cold-start-splash-hold/T-03/evidence/`).
        //
        // `boot-screen-gone` is deliberately NOT acted on: a note page reports it too (upstream removes
        // `#splash` 400 ms after hiding it), and on that page the cover belongs to the row roads. It is
        // logged and nothing more, so the fact list stays readable without becoming a second trigger.
        HostRuntime.instance().observePageFact((fact: string): void => {
            if (fact === FACT_SETUP_LAYOUT) {
                // The page is up and there is nothing to wait for: the bar fills for the instant before the
                // fade, exactly as it does on the row road, so the hand-over reads as finished.
                this.bootProgress = 1;
                this.dismissSplash(SPLASH_REASON_SETUP_LAYOUT);
                return;
            }
            console.info('[SPLASH] still covering fact=' + fact);
        });
    }

    /**
     * Takes the bound with it when the shell leaves the screen (task T-19), and the export's three timers
     * with it (task T-03 of job `print-stay-on-note`, ADR 0008).
     *
     * The three loading-layer timers are cleared here for the same reason the launch's bound is: a
     * `setTimeout` that outlives the component it writes to is a write to a destroyed component. They are
     * the layer's ONLY delayed work, so three calls is the whole of that duty.
     */
    aboutToDisappear(): void {
        if (this.splashBoundTimer >= 0) {
            clearTimeout(this.splashBoundTimer);
            this.splashBoundTimer = -1;
        }
        this.splashBoundAtMs = -1;
        // The row watch is the launch's other delayed work (task T-01 of job `cold-start-splash-hold`), and
        // it goes with the bound for the same reason: an ask that outlives this component would read a
        // document whose page is gone.
        this.stopTreeRowWatch();
        if (this.printLoadingMaxTimer >= 0) {
            clearTimeout(this.printLoadingMaxTimer);
            this.printLoadingMaxTimer = -1;
        }
        if (this.printLoadingHoldTimer >= 0) {
            clearTimeout(this.printLoadingHoldTimer);
            this.printLoadingHoldTimer = -1;
        }
        if (this.printLoadingHideTimer >= 0) {
            clearTimeout(this.printLoadingHideTimer);
            this.printLoadingHideTimer = -1;
        }
    }

    /**
     * The colour every surface of this shell paints with: the remembered theme when there is one, and
     * otherwise the start window's own resource - which is the system-following colour the app used until
     * task T-16, and is what a first install keeps.
     *
     * T-26 (ADR 0014, and PM ruling Q-12 §1 option **B**) adds ONE branch above them, and the reason it
     * is here rather than in an accessor of its own is the whole content of that ruling:
     *
     * The defect: on the first export after a cold start the print panel's writer paints a full-page fill
     * in the `Web` canvas's colour - `#0D131C` since task T-02 gave that canvas the app's surface so the
     * first frames are not the platform's white. On the paper that fill is a dark band around and under
     * the page (`T-24-device.md` §4: `0 0 794 1122 re` at `.051 .0745 .1098`). It is not screenshotting
     * and it is not our stylesheet: making `print.css`'s white `!important` changed the export by zero
     * bytes, twice (`T-22-device.md` §5.2), and the dark file's own layout proves it is not `@page size`
     * either (ADR 0014 §1 item 3). The one lever left is the colour that layer reads, at whatever moment
     * it chooses to read it.
     *
     * So while the document in the component is the one that gets printed (`printDocument`, set by
     * `onPageBegin`/`onPageEnd` from `isPrintDocumentUrl`), every surface answers the PAPER - the existing
     * `backgroundFor('light')`, `#FFFFFF`, the same named value `core/bootstrap-theme.ts` owns: this file
     * is not a home for colours (`qa/T-02/case-qa-one-colour.test.mjs`). It does not explain why that
     * moment is sometimes a cold start; ADR 0014 §5 item 6 says so out loud.
     *
     * Why not a second accessor for the `Web` alone (the tempting reading of ADR 0014 §4): four finished
     * tasks measure that the `Web`, the container and the splash are painted from ONE accessor -
     * `qa/T-02/case-qa-one-colour`, `qa/T-02/white-flash`, `qa/store-ready/T-16/case-01` and
     * `qa/store-ready/T-21/case-01` - and that identity is the white-flash defence itself. A second
     * accessor would have meant widening four frozen guards of two other jobs. What this costs instead is
     * stated plainly: the container and the splash answer the paper too while a print document is loaded.
     * They are behind that document at that moment, so nothing visible changes, and the application
     * document's `onPageBegin` puts the theme back.
     */
    private surfaceColor(): ResourceColor {
        if (this.printDocument) {
            return backgroundFor('light');
        }
        if (this.surfaceTheme === '') {
            // `$color:start_window_background` in `module.json5` - the same name the system paints the
            // start window with, so the two surfaces cannot drift apart (ADR 0001). It is the fallback
            // and not a second answer: this branch is only reached while nothing is known.
            return $r('app.color.start_window_background');
        }
        return backgroundFor(this.surfaceTheme);
    }

    /**
     * The text colour for the gate, from the system rather than from this file.
     *
     * T-02's case allows exactly two colour constants in the whole ArkTS tree (the launch pair in
     * `core/bootstrap-theme.ts`) plus the one transparent bar colour in `core/insets.ts`, and forbids a
     * literal here at all. A third constant, or a branch on the colour mode, would each be a second
     * answer to a question the resources already answer.
     */
    private textColor(): ResourceColor {
        // The system's own primary text colour. A resource rather than a decision, because the launch
        // surface is `$color:start_window_background`, declared in BOTH `base` and `dark`: the system
        // already picks the branch, and T-02's guard forbids this file from branching on it again
        // on top of that. This colour follows the same authority, so the pair cannot disagree.
        return $r('sys.color.font_primary');
    }

    /**
     * Arms the launch's 8 s upper bound (task T-19; the arming moved here in task T-01 of job
     * `first-boot-splash-hang`, because the bound can now be armed twice in one launch).
     *
     * Twice and not more: `aboutToAppear` arms it for the page's own phase, and `agreeToPolicy` arms it
     * again only when the gate was the thing that refused the first one. The timer's id lives in
     * `splashBoundTimer` and `-1` means "none armed", which is the whole of the bookkeeping -
     * `aboutToDisappear` clears it, `dismissSplash` clears it, and {@link onSplashBound} spends it.
     */
    private armSplashBound(): void {
        this.splashBoundAtMs = Date.now();
        this.splashBoundTimer = setTimeout((): void => {
            this.onSplashBound();
        }, SPLASH_BOUND_MS);
    }

    /**
     * How much of the running bound is left, in ms; `0` when none is armed (task T-05 of job
     * `cold-start-splash-hold`).
     *
     * The one caller is the privacy gate's close, which has to know whether the page that is about to start
     * is being handed a deadline or the tail of one. `0` is the answer that makes the rule say nothing, so
     * a missing arming moment can only ever leave the launch as it was.
     */
    private boundRemainingMs(): number {
        if (this.splashBoundTimer < 0 || this.splashBoundAtMs < 0) {
            return 0;
        }
        return SPLASH_BOUND_MS - (Date.now() - this.splashBoundAtMs);
    }

    /**
     * The 8 s bound came due: hand the decision to `core/splash-bound` (task T-01 of job
     * `first-boot-splash-hang`).
     *
     * The defect this replaces: the timer called `dismissSplash` directly, `dismissSplash` refused
     * while the privacy gate was up, and the one-shot timer was SPENT on that refusal. If the reader
     * then stayed on the policy past those 8 s, the page started with no trigger left - the first-boot
     * path renders no `.tn-tree-row`, so `first-tree-row` never came either - and the splash stayed for
     * the session (`qa/first-boot-splash-hang/T-01/`).
     *
     * So the refusal and the deadline are separated: `-1` here says only that THIS timer has run, and
     * `BOUND_WAIT` says the launch is still owed one - `agreeToPolicy` arms a new one the moment the
     * gate comes down. `dismissSplash` keeps its own `consentNeeded` guard regardless: this method is a
     * caller, and that guard is the invariant.
     */
    private onSplashBound(): void {
        // The timer has fired: it is spent whatever this method decides, and `-1` is what says so.
        this.splashBoundTimer = -1;
        this.splashBoundAtMs = -1;
        if (boundDecision(this.splashVisible, this.consentNeeded) === BOUND_WAIT) {
            console.info('[SPLASH] bound held by the consent gate');
            return;
        }
        this.dismissSplash(SPLASH_REASON_BOUND);
    }

    /**
     * Starts the shell's own watch for the page's first note row (task T-01 of job
     * `cold-start-splash-hold`).
     *
     * Idempotent, and called from the page-phase listener on every phase: the first one it hears is
     * `body-mobile`, and hearing two more must not arm two watches. It also refuses once the cover has
     * gone and while it is fading - there is nothing left to end, and the ask would only be a read of a
     * document nobody is waiting on. The fading half is task T-02's: the phase and this watch now land
     * within one sample of each other, so the listener hears `first-tree-row` while the fade the watch
     * just asked for is still running, and without the guard that arrival armed a second watch.
     *
     * The watch does not replace the phase below it. When the row does arrive before the host's window
     * closes (it did in every capture up to `split-600`), the phase still ends the cover and the watch is
     * stopped by `dismissSplash` a moment later. This is the road for the launch where the row is late -
     * every cold start measured for this task.
     */
    private startTreeRowWatch(): void {
        if (this.treeRowWatching || !this.splashVisible || this.splashFading) {
            return;
        }
        this.treeRowWatching = true;
        this.treeRowAsks = TREE_ROW_ASKS;
        console.info('[SPLASH] tree row watch open asks=' + this.treeRowAsks);
        this.pollTreeRow();
    }

    /** One ask of that watch: the read, then the next tick unless the answer ends it. */
    private pollTreeRow(): void {
        this.treeRowAsks--;
        try {
            this.controller.runJavaScript(TREE_ROW_SCRIPT).then((answer: string): void => {
                this.onTreeRowAnswer(answer);
            }, (error: BusinessError): void => {
                // A document that cannot be asked is not a page that is ready. The rule below reads the
                // substituted answer as "not yet", and the watch either asks again or stops.
                console.info('[SPLASH] tree row ask failed code=' + error.code +
                    ' msg=' + error.message);
                this.onTreeRowAnswer(READY_NONE);
            });
        } catch (error) {
            const err = error as BusinessError;
            console.info('[SPLASH] tree row ask failed code=' + err.code + ' msg=' + err.message);
            this.onTreeRowAnswer(READY_NONE);
        }
    }

    /**
     * What one answer to the ask does: fade on the row, ask again, or stop (task T-01 of job
     * `cold-start-splash-hold`).
     *
     * The decision itself is `core/splash-ready.ts`'s `readyDecision`, so the three answers are one
     * function that can be replayed from Node rather than three branches that only a phone can reach.
     * What stays here is everything about the shell: the timer, the progress bar and the fade.
     *
     * Stopping is silent and leaves the cover up on purpose: the 8 s bound above is the one fallback for
     * a page that renders no row at all, and a second, quieter deadline would be a second answer to "how
     * long may this cover stay up".
     */
    private onTreeRowAnswer(answer: string): void {
        const decision: string = readyDecision(this.splashVisible, rowInDocument(answer), this.treeRowAsks);
        if (decision === READY_DISMISS) {
            console.info('[SPLASH] tree row seen asksLeft=' + this.treeRowAsks);
            // The notes are in the document: the bar is full for the instant before the fade, which is
            // what makes it read as finished rather than cut off.
            this.bootProgress = 1;
            this.dismissSplash(SPLASH_REASON_ROW_SEEN);
            return;
        }
        if (decision === READY_STOP) {
            this.stopTreeRowWatch();
            console.info('[SPLASH] tree row watch stopped asksLeft=' + this.treeRowAsks +
                ' visible=' + this.splashVisible);
            return;
        }
        if (decision !== READY_ASK) {
            return;
        }
        this.treeRowTimer = setTimeout((): void => {
            this.treeRowTimer = -1;
            this.pollTreeRow();
        }, TREE_ROW_ASK_MS);
    }

    /**
     * Takes the watch's next ask with it. Safe to call with nothing armed - `-1` is the state that says so,
     * the same way `splashBoundTimer` does.
     */
    private stopTreeRowWatch(): void {
        this.treeRowWatching = false;
        if (this.treeRowTimer >= 0) {
            clearTimeout(this.treeRowTimer);
            this.treeRowTimer = -1;
        }
    }

    /**
     * Fades the splash out and then takes it out of the layout (task T-16).
     *
     * Called from the page phase that says the notes are on screen (task T-19), and from the 8 s bound
     * when the page never reports one. There is no test on the URL: this shell starts on NO document
     * (task T-03, ADR 0002), the host owns the only navigation, `onLoadIntercept` hands everything
     * that is not our own page to the system browser, and a branch here that recognised a blank
     * document would be the assumption T-03 removed (`qa/T-03/case-qa-one-navigation.test.mjs` refuses
     * it in this very file).
     * `splashVisible` goes false in the fade's completion - run by the animation's `onFinish`, and by the
     * backstop armed below when that animation was interrupted - so the splash stops occupying the
     * screen the instant the fade is over; its `hitTestBehavior` is `None` from the first frame, which
     * is what keeps the page touchable even during those 200 ms.
     *
     * One fade and one only: `reason` is the moment that asked for it (`first-tree-row` or `bound`),
     * it goes on the log so a device capture can be read against the phase lines, and the guard above
     * plus the cancelled bound are what make a second request a no-op.
     */
    private dismissSplash(reason: string): void {
        if (!this.splashVisible) {
            return;
        }
        // Not while the consent gate is up: the page behind this layer has not been navigated to yet,
        // so fading here would uncover a blank document. The gate's own two buttons are what end it.
        if (this.consentNeeded) {
            return;
        }
        // One fade and one only, and since task T-02 of job `cold-start-splash-hold` that is a fact this
        // method has to enforce rather than a habit of its callers. There are now TWO roads that report the
        // same moment: the page phase `first-tree-row`, which the host's window announces again after T-02,
        // and the shell's own ask for `.tn-tree-row`. They poll the same document on the same 100 ms
        // cadence, so on a real launch they land within one sample of each other. `splashVisible` alone
        // cannot separate them - it stays true for the whole 200 ms of the animation - so the later arrival
        // would restart the fade and log a second `[SPLASH] fading out`. This flag is the separation, and
        // it is cleared where the fade ends, because a launch that is held by the consent gate arms a new
        // bound after the gate and must still be able to fade then (task T-01 of `first-boot-splash-hang`).
        if (this.splashFading) {
            return;
        }
        this.splashFading = true;
        // T-01 of job `cold-start-splash-hold`: the watch and the fade are one decision. Once the cover is
        // going away, the ask that is already in flight must not come back and ask for a second fade -
        // `splashVisible` is still true for the 200 ms of the animation, so a second `dismissSplash` here
        // would restart it.
        this.stopTreeRowWatch();
        if (this.splashBoundTimer >= 0) {
            clearTimeout(this.splashBoundTimer);
            this.splashBoundTimer = -1;
        }
        this.splashBoundAtMs = -1;
        // The bars first, and here rather than in a listener (task T-19, defect round). The colour the
        // two strips take is decided from the PAGE's computed colours, and the page answers "no theme
        // yet" until its theme stylesheet is in force - measured at about 2.2 s, which is ~900 ms AFTER
        // this fade. So the event-driven updates could not help: the fade uncovered strips that were
        // still the platform's white, and the device frames show exactly that (a fading splash over
        // white bars at ~1.8 s, dark ones only from ~2.2 s). This shell has known the app's theme since
        // ~134 ms - it is what it paints the splash with - so the fade path hands that same value to the
        // bars before `animateTo` takes the cover away. One value for the splash, the canvas, the
        // container and the two strips; the page's own colours take over when they become readable.
        Insets.instance().paintFromTheme(this.surfaceTheme);
        // The completion as one named body, because it has two callers since ADR 0026 v3 item 4: the
        // animation's `onFinish`, which is the normal one, and the backstop armed below, which runs when
        // the animation was interrupted. Both end the same cover, so both run this body - and it is
        // idempotent: `splashVisible` is the first thing it sets and the first thing it tests.
        const finish = (): void => {
            if (!this.splashVisible) {
                return;
            }
            this.splashVisible = false;
            // The fade is over, so the next road that reports the row may end a cover again - the bound
            // that the consent gate re-arms after it closes is exactly that case (task T-02 of job
            // `cold-start-splash-hold` reads this together with its `if (this.splashFading)` guard).
            this.splashFading = false;
            // The cover is over (task T-19, ADR 0026 v2). While it was up the two strips were the app
            // theme's - the paint directly above - and the page's own answer was refused, because this
            // app reports its BOOT colours (light, on a dark app) until about 40 ms after this fade.
            // From here the page decides again, and it decides at the same moment it becomes visible:
            // the one switch is this splash's own state, so there is no second channel and no timer.
            Insets.instance().bootCoverGone();
            // The bound's own duty (task T-19, ADR 0026 v3 item 3): it is the one dismissal where the
            // page never showed what this shell was covering for, so the page gets its own boot screen
            // back. On the first-note-row path the marker stays - one boot screen, and it was this one.
            if (reason === SPLASH_REASON_BOUND) {
                this.releasePageSplash();
            }
        };
        animateTo({ duration: SPLASH_FADE_MS, onFinish: (): void => {
            finish();
        } }, (): void => {
            this.splashOpacity = 0;
        });
        // The backstop (task T-19, ADR 0026 v3 item 4). `onFinish` is the animation's own promise, and an
        // animation that was interrupted - the measured case is the app going to the background inside
        // these 200 ms - never answers. The completion is what ends the cover, so without this the splash
        // would stay `Visible`, `bootCovered` would stay true in `host/Insets.ets`, and the two strips
        // would stop following the theme for the rest of the session. The same length as the animation,
        // so it can only fire once the fade would have ended anyway, and the same body, which is
        // idempotent: on a launch where `onFinish` did run, this call is one comparison and a return.
        setTimeout((): void => {
            finish();
        }, SPLASH_FADE_MS);
        console.info('[SPLASH] fading out reason=' + reason);
    }

    /**
     * Raises the export's loading layer (task T-03 of job `print-stay-on-note`, ADR 0008 option C1).
     *
     * This row replaced T-02's mechanism, not its claim. T-02 covered the wait with the launch splash
     * (clover, app name, progress bar), and the user's answer was "can this transition page get a properly
     * designed loading UI?", choosing plan B: a sheet of paper with three lines of text on it. So the
     * cover is now `host/kit/PrintLoading.ets`, and this method is a state change plus the layer's own
     * bound - it does NOT touch `splashVisible`, `splashOpacity` or `splashBoundTimer` any more. Those
     * three belong to the launch, and borrowing them (T-02 did) put a second owner on the 8 s bound: it
     * had to be cancelled here so that a slow export was not uncovered at its 8th second.
     *
     * The 9.8 s bound is armed here and nowhere else. It is the layer's own, 200 ms short of the engine's
     * 10 s fence, because that fence takes the whole layer down and a failure sentence that lands on the
     * same millisecond is a sentence nobody reads (ADR 0008 B1).
     */
    private showPrintLoading(): void {
        this.printLoadingShownAt = Date.now();
        // A new appearance starts on the layer's own cause (task T-05): if nothing overwrites it, what
        // leaves this card is the 9.8 s bound below and the log must say `reason=timeout`.
        this.printLoadingFailCause = 'timeout';
        this.printLoadingPhase = 'loading';
        // The tap-to-layer delay (row DoD 1) is read off this line and the page's own
        // `[PRINT] history=` line before it: two stamps on one wall clock, subtracted.
        console.info('[LOADING] shown t=' + this.printLoadingShownAt);
        this.printLoadingMaxTimer = setTimeout((): void => {
            this.failPrintLoading();
        }, LOADING_MAX_MS);
    }

    /**
     * Turns the layer to its failure state and holds it there (ADR 0008 B1).
     *
     * The sheet and the lines stay - what changes is that the sweep parks (the component stops moving its
     * highlight outside the loading phase) and the sentence becomes `没能准备好打印`. 1.2 s of hold, and
     * `hidePrintLoading` ignores its request for that whole window: the engine's own fence lands
     * `onLoading(false)` about 200 ms after this, and letting that through would cut the sentence to two
     * frames - the defect the 200 ms margin exists for.
     *
     * Both callers are the two moments the product has: the layer's own bound, and the engine's failure
     * signal (task T-05, ADR 0010 A1 - a render, paper, write or panel failure). The probe that photographs
     * this state on the device arms the same two steps and is scaffolding (retirement at M3).
     */
    private failPrintLoading(): void {
        if (this.printLoadingMaxTimer >= 0) {
            clearTimeout(this.printLoadingMaxTimer);
            this.printLoadingMaxTimer = -1;
        }
        this.printLoadingPhase = 'failed';
        console.info('[LOADING] failed t=' + Date.now() + ' after='
            + (Date.now() - this.printLoadingShownAt) + 'ms');
        this.printLoadingHoldTimer = setTimeout((): void => {
            // The word this appearance leaves with (task T-05): `timeout` when the layer's own bound got
            // here, `export` when the engine reported the failure. One leave line, one cause.
            this.landPrintLoading(this.printLoadingFailCause);
        }, FAILURE_HOLD_MS);
    }

    /**
     * Lowers it again: the panel really opened, or the export failed (task T-03, ADR 0008 option A1).
     *
     * `max(now, shown + MIN_VISIBLE_MS)`. Today the floor never binds - a claimed export needs the second
     * client's 873-1088 ms cold start before anything can be printed - and that is exactly why it is
     * cheap: it is a guard for a future fast path, and its alternative is a 120 ms flash, which is the
     * user's "nothing happened" seen from the other side.
     *
     * Two guards, both load-bearing:
     *
     *  - while the failure sentence is held, this method does nothing: the hold owns that window;
     *  - a second request while a leave is already scheduled does nothing either. The engine legitimately
     *    calls `onLoading(false)` from two places (its `finish(` and the panel-opened callback), and two
     *    scheduled leaves would mean two `[LOADING] gone` lines for one appearance.
     */
    private hidePrintLoading(): void {
        if (this.printLoadingPhase === 'failed') {
            return;
        }
        if (this.printLoadingHideTimer >= 0) {
            return;
        }
        const leaveAt: number = Math.max(Date.now(), this.printLoadingShownAt + MIN_VISIBLE_MS);
        if (leaveAt <= Date.now()) {
            // The floor is already met: leave in this frame rather than one timer-tick later, because the
            // panel is on screen from here and the layer must not be.
            this.landPrintLoading('panel');
            return;
        }
        this.printLoadingHideTimer = setTimeout((): void => {
            this.landPrintLoading('panel');
        }, leaveAt - Date.now());
    }

    /**
     * The one place the layer leaves the screen, and the one line that says when (task T-03).
     *
     * It is a body of its own rather than two copies of "set the phase and log" because the leave has two
     * causes (a panel opened, or the failure hold ended) and the reading DoD 2 takes - `[LOADING] shown` to
     * `[LOADING] gone` - has to be written where the layer REALLY leaves: logging at the request instead
     * would measure a deferred leave as zero and turn the 400 ms floor into a red.
     */
    private landPrintLoading(reason: string): void {
        if (this.printLoadingHideTimer >= 0) {
            // A leave that was deferred and is still waiting: it belongs to this same appearance, so it
            // goes with it. (Reachable when the failure bound fires inside the 400 ms floor's deferral:
            // the hold ends the layer first, and without this line the deferred leave would land it a
            // second time and write a second `[LOADING] gone` for one appearance.)
            clearTimeout(this.printLoadingHideTimer);
            this.printLoadingHideTimer = -1;
        }
        if (this.printLoadingMaxTimer >= 0) {
            clearTimeout(this.printLoadingMaxTimer);
            this.printLoadingMaxTimer = -1;
        }
        if (this.printLoadingHoldTimer >= 0) {
            clearTimeout(this.printLoadingHoldTimer);
            this.printLoadingHoldTimer = -1;
        }
        this.printLoadingPhase = 'idle';
        const now: number = Date.now();
        console.info('[LOADING] gone t=' + now + ' reason=' + reason
            + ' visible=' + (now - this.printLoadingShownAt) + 'ms');
    }

    /**
     * Marks the page as covered by this shell's splash, so the page hides its own (task T-19).
     *
     * The guard is the whole fallback: while this shell has a splash on the screen, the page's
     * `#splash` must not show through it or come up behind its fade - and once this splash is gone,
     * the marker is not written again, so a later document load gets upstream's boot screen back
     * rather than a blank window. `63-page-splash-hidden.css` is written against the same marker.
     *
     * Called from `onPageBegin` and again from `onPageEnd`: a document element does not exist yet
     * when a load begins, so the first attempt is allowed to answer `no-root` and the second one - by
     * which time the document is parsed - is what normally lands. Both calls are the same write, so
     * the second one is idempotent, and neither is on a timer.
     */
    private claimPageSplash(): void {
        if (!this.splashVisible) {
            return;
        }
        try {
            this.controller.runJavaScript(CLAIM_SPLASH_SCRIPT).then((answer: string): void => {
                console.info('[SPLASH] page marker ' + answer);
            }, (error: BusinessError): void => {
                console.info('[SPLASH] page marker not set code=' + error.code +
                    ' msg=' + error.message);
            });
        } catch (error) {
            const err = error as BusinessError;
            console.info('[SPLASH] page marker not set code=' + err.code + ' msg=' + err.message);
        }
    }

    /**
     * Gives the page its own boot screen back, after the 8 s bound ended the cover (task T-19, ADR 0026
     * v3 item 3).
     *
     * The counterpart of `claimPageSplash`, called from the same place that ends the cover, and the last
     * thing the bound does: while the marker is on, `63-page-splash-hidden.css` keeps `#splash` at
     * `display: none`, and a page that never reported a first row would then stay empty - the shell gone
     * and the page's fallback still hidden. `claimPageSplash` writes nothing after this point
     * (`splashVisible` is false), so the removal is final for this document.
     *
     * One `runJavaScript` call, the same shape and the same class constant as the claim: a failure is a
     * logged line, never a throw, and nothing is added to the page<->host contract.
     */
    private releasePageSplash(): void {
        try {
            this.controller.runJavaScript(RELEASE_SPLASH_SCRIPT).then((answer: string): void => {
                console.info('[SPLASH] page marker ' + answer);
            }, (error: BusinessError): void => {
                console.info('[SPLASH] page marker not released code=' + error.code +
                    ' msg=' + error.message);
            });
        } catch (error) {
            const err = error as BusinessError;
            console.info('[SPLASH] page marker not released code=' + err.code + ' msg=' + err.message);
        }
    }

    /**
     * The system back gesture and key. Answers `true` synchronously on every press - answering
     * nothing here means "the system may handle it", and the system leaves the app - and lets the
     * page decide from there (task T-06, `host/BackKey.ets`).
     */
    onBackPress(): boolean {
        return HostRuntime.instance().handleBackPress();
    }

    /** Opens a URL outside the app, so note links cannot navigate the container. */
    private openExternally(url: string): void {
        const context = getContext(this) as common.UIAbilityContext;
        const want: Want = {
            action: 'ohos.want.action.viewData',
            entities: ['entity.system.browsable'],
            uri: url
        };
        context.startAbility(want).then((): void => {
            console.info('[WEB] opened outside the app url=' + url);
        }, (error: BusinessError): void => {
            console.error('[WEB-ERROR] cannot open url=' + url + ' code=' + error.code +
                ' msg=' + error.message);
        });
    }

    /**
     * Reads the policy and the stored answer, and decides whether the gate is shown.
     *
     * Deliberately silent about a policy it cannot read: `needsConsent('', '')` answers false, so a
     * build whose rawfile is missing boots normally instead of locking the user behind a dialog whose
     * text does not exist. The audit trail is the `[PRIVACY-ERROR]` line the gate logs in that case.
     */
    private loadPrivacyConsent(): void {
        const context = getContext(this) as common.UIAbilityContext;
        const policy: PrivacyPolicy | null = PrivacyGate.instance().readPolicy(context);
        this.policy = policy;
        const current: string = policy === null ? '' : policy.version;
        PrivacyGate.instance().agreedVersion(context).then((agreed: string): void => {
            // Order matters: `consentKnown` before `consentNeeded`, so the release below can never see
            // the default false and mistake "not asked yet" for "nothing to ask".
            this.consentNeeded = PrivacyGate.needsConsent(agreed, current);
            this.consentKnown = true;
            // The answer is known: if it was already yes, the page may start now.
            this.releaseAttachIfPermitted();
            console.info('[PRIVACY] gate=' + (this.consentNeeded ? 'shown' : 'skipped') +
                ' current=' + (current === '' ? 'none' : current) +
                ' agreed=' + (agreed === '' ? 'never' : agreed));
        });
    }

    /**
     * Starts the page if - and only if - the gate has been answered yes.
     *
     * Called from three places and safe to call from all of them: the controller may not be attached yet
     * (then the work is not captured), the preference read may still be in flight (then `consentNeeded`
     * is still false and the gate would be skipped - which is why the read sets it before any release),
     * or the user has just pressed agree. One of them runs it, and it runs once.
     */
    private releaseAttachIfPermitted(): void {
        if (this.pendingAttach === null || this.consentKnown === false || this.consentNeeded) {
            return;
        }
        const start: () => void = this.pendingAttach;
        this.pendingAttach = null;
        start();
    }

    /** Records the agreement, then lets the page be built - the `Web` appears on the next render. */
    private agreeToPolicy(): void {
        const policy: PrivacyPolicy | null = this.policy;
        if (policy === null) {
            return; // unreachable: the gate is only shown when a version was read
        }
        const context = getContext(this) as common.UIAbilityContext;
        PrivacyGate.instance().rememberAgreement(context, policy.version).then((): void => {
            this.consentNeeded = false;
            this.consentKnown = true;
            // T-01 of job `first-boot-splash-hang`: the gate is down, so a launch whose bound was
            // refused behind it is owed a new one of the same length. Without this line the refusal
            // above would still be the end of the deadline, and the fix would be a comment.
            if (rearmBoundAfterGate(this.splashVisible, this.splashBoundTimer >= 0)) {
                this.armSplashBound();
            } else if (rearmForTheStartingPage(this.splashVisible, this.splashBoundTimer >= 0,
                this.boundRemainingMs())) {
                // T-05 of job `cold-start-splash-hold`: the gate is down, a bound IS still counting, and
                // what is left of it is too little to give the page that is only now starting a chance.
                // Measured on the phone: a gate answered at 7.6 s left 0.4 s, the cover left at
                // `loadUrl + 310-350 ms`, and the page's own word arrived ~0.9 s later - an empty screen
                // in between. The bound's clock in that case measures a launch during which no page
                // existed, so it is dropped and a whole one is armed from here. The bound is not weakened:
                // a page that still says nothing after this is ended by it, a full 8 s from now.
                if (this.splashBoundTimer >= 0) {
                    clearTimeout(this.splashBoundTimer);
                    this.splashBoundTimer = -1;
                }
                this.splashBoundAtMs = -1;
                this.armSplashBound();
            }
            // The one place the page is allowed to start for the first time.
            this.releaseAttachIfPermitted();
        });
    }

    /**
     * Leaves the app, by the same door the system back key uses at the root screen.
     *
     * `moveAbilityToBackground` rather than `terminateSelf`: this process holds the loopback page server
     * and the open database (the same reason `host/BackKey.ets` gives), and killing it would turn
     * "declined" into a cold start the next time the user returns to the app.
     */
    private declinePolicy(): void {
        const context = getContext(this) as common.UIAbilityContext;
        console.info('[PRIVACY] declined version=' + (this.policy === null ? 'none' : this.policy.version));
        context.moveAbilityToBackground().catch((error: BusinessError): void => {
            console.error('[PRIVACY-ERROR] stage=leave message=' + error.message);
        });
    }

    build() {
        // The splash is a sibling ABOVE the page rather than part of it (task T-16, ADR 0023 v2): the
        // page keeps its own layout, scrolling and touch handling, and this is the only place where a
        // themed surface can be drawn over the whole screen without the page's DOM knowing it exists.
        Stack() {
            // T-01 of job `print-stay-on-note`: the invisible engine's layer, and it is the FIRST child
            // of this `Stack` on purpose (ADR 0001). A `Stack` paints its children in order, so the first
            // one is the furthest back - and the application's own `Column` below is whole-screen and
            // opaque, so the layer is covered from the moment it exists until the moment it is removed.
            // The layer is DECLARED after this method, in `printEngineLayer`, so that the application's
            // own Web component stays the first one in this file (five standing cases read it).
            if (this.engineOn) {
                this.printEngineLayer()
            }
            Column() {
                Web({ src: this.src, controller: this.controller })
                    .javaScriptAccess(true)
                    .domStorageAccess(true)
                    .fileAccess(false)
                    .mixedMode(MixedMode.None)
                    .darkMode(WebDarkMode.Auto)
                    .forceDarkAccess(false)
                    // The page's outbound HTTP transport (boundary contract `docs/design/api/web-network.md`
                    // B0.1). `window.__triliumHost.httpRequest` is the one method the page calls, and the
                    // runtime is the object that holds it.
                    //
                    // The ATTRIBUTE registers it, not `controller.registerJavaScriptProxy`. Both are ArkWeb
                    // APIs, but measured on the device the controller call dispatched the async method and
                    // handed the page a number instead of a Promise: the request went out, the server
                    // answered, and the answer never reached the page. `asyncMethodList` is where
                    // `httpRequest` belongs either way, because only an async method may return a value;
                    // `rawPost` is deliberately absent - the object has no such method and the contract says
                    // nobody calls it.
                    //
                    // The attribute is applied while the component is built, which is also the timing B0.1
                    // requires: a proxy reaches the page at its NEXT load, so it must be in place before the
                    // entry page is navigated to.
                    //
                    // T-16 changed nothing here on purpose: the remembered theme is read by this shell,
                    // never handed to the page, so there is no method to add and no contract to move
                    // (ADR 0023 rejects that option by name).
                    .javaScriptProxy({
                        object: HostRuntime.instance(),
                        name: '__triliumHost',
                        methodList: [],
                        asyncMethodList: ['httpRequest'],
                        // T-25: only the loopback page may call the methods above. See `PROXY_PERMISSION`.
                        permission: PROXY_PERMISSION,
                        controller: this.controller
                    })
                    .onControllerAttached(() => {
                        const context = getContext(this) as common.UIAbilityContext;
                        // Not called yet: the privacy gate decides whether the page may start (ADR 0038).
                        // Everything else in this callback is about the component, not the page, and runs
                        // now: a download delegate that is missing when a backup arrives cancels it.
                        this.pendingAttach = (): void => {
                            HostRuntime.instance().attach(this.controller, context);
                            console.info('[PRIVACY] page started after consent');
                        };
                        this.releaseAttachIfPermitted();
                        // T-26: the page's backups arrive as a Web download, and a Web download with no
                        // delegate registered is cancelled by the engine before a byte is written.
                        // Registered here because `setDownloadDelegate` throws 17100001 until the
                        // controller is attached to this component.
                        DownloadDelegate.instance().attach(this.controller, context);
                        console.info('[PROBE] controller attached');
                    })
                    .onShowFileSelector((event) => FileSelector.instance().handle(event))
                    // The page's own `window.confirm(...)` (PRD correction, 2026-12-08).
                    //
                    // A dialog this shell did not have: ArkWeb draws none of its own and, when the
                    // app registers no handler, answers every `confirm()` with `false`. That made
                    // the wizard's confirmations silent no-ops on the phone - pressing "back" on the
                    // sync-in-progress screen did nothing, and "start over" (`setup_mode.ts`) never
                    // ran its own erasure. One handler fixes the class, rather than one page growing
                    // a second confirmation of its own.
                    //
                    // The words are the page's: `event.message` is already in the language the user
                    // picked in the wizard, and the shell has no catalogue to translate with. Only
                    // the two labels are the shell's.
                    //
                    // Answering through the `JsResult` is not bookkeeping: the render process is
                    // blocked from the moment `confirm()` is called until `handleConfirm()` or
                    // `handleCancel()` runs, so the dismissal routes (no tap-outside close, and the
                    // back key's `cancel`) answer too. `AlertDialog.show` rather than
                    // `UIContext.showAlertDialog`, which arrived in API 18 while this app still
                    // declares 5.0.5(17) as the version it must run on.
                    .onConfirm((event: OnConfirmEvent) => {
                        AlertDialog.show({
                            message: event.message,
                            autoCancel: false,
                            primaryButton: {
                                value: 'OK',
                                action: () => {
                                    event.result.handleConfirm();
                                }
                            },
                            secondaryButton: {
                                value: 'Cancel',
                                action: () => {
                                    event.result.handleCancel();
                                }
                            },
                            cancel: () => {
                                event.result.handleCancel();
                            }
                        });
                        return true;
                    })
                    .onLoadIntercept((event) => {
                        const url: string = event !== undefined && event.data !== undefined
                            ? event.data.getRequestUrl() : '';
                        if (url === '' || HostRuntime.instance().allowsNavigation(url)) {
                            // Hand it back to the component: it is our own page.
                            return false;
                        }
                        console.info('[WEB] navigation handed to the system browser url=' + url);
                        this.openExternally(url);
                        // `true` means "the app took care of it", so the component does
                        // not load the URL itself.
                        return true;
                    })
                    .onPageBegin((event) => {
                        console.info('[PROBE] page begin ' + event.url);
                        // T-26: which document this is decides the canvas colour (`surfaceColor()`), and
                        // this event is the first moment the component says. It runs BEFORE the page is
                        // painted and before any print can be taken, so the panel never reads a stale
                        // colour - the defect was exactly a first export painted in the app's dark.
                        this.printDocument = isPrintDocumentUrl(event.url);
                        // T-19: claim the document for this shell's splash before it paints. The
                        // document may not exist yet, in which case `onPageEnd` claims it again.
                        this.claimPageSplash();
                    })
                    .onPageEnd((event) => {
                        console.info('[PROBE] page end ' + event.url);
                        // T-26: the same question again, and this is the one that puts the theme back
                        // when the print document is left (`index.ts` navigates back to the
                        // application document after `window.print()`). Asked in both events because
                        // either can be the one that carries a given navigation.
                        this.printDocument = isPrintDocumentUrl(event.url);
                        HostRuntime.instance().onPageEnd();
                        // T-19: the document is parsed here, so this is the claim that lands. The
                        // page's own `#splash` is hidden from this moment on.
                        //
                        // The splash is NOT faded here any more (task T-19). The load event says the
                        // document arrived; the first note row says the reader has something to look
                        // at, and that is about a second later. The fade is started by the page-phase
                        // listener in `aboutToAppear` and by the 8 s bound, and by nothing else.
                        this.claimPageSplash();
                    })
                    .onErrorReceive((event) => {
                        if (event !== undefined) {
                            console.error('[PROBE-PAGE] resource load failed code=' + event.error.getErrorCode() +
                                ' desc=' + event.error.getErrorInfo() + ' url=' + event.request.getRequestUrl());
                        }
                    })
                    // The page's own console, which this shell had no way to see before this task: the
                    // note-map button that does nothing left the app's process with zero E/W/F lines, so
                    // the failure had no readable cause. One line per message, `[PAGE] ` first so it is
                    // greppable on its own and is never mistaken for this file's `[PROBE]` / `[PRIVACY]` /
                    // `[WEB]` lines. The level is spelled out in the line, and it also picks the hilog
                    // level: error and warn keep their own, everything else is written at info, so no
                    // message disappears from a filter that is looking for errors.
                    .onConsole((event) => {
                        // The signature marks `event` as required, but a callback that exists to make
                        // failures visible must not become the thing that crashes: an absent event is
                        // answered the same as a handled one, and nothing is logged.
                        if (event === undefined || event.message === undefined) {
                            return false;
                        }
                        const level: MessageLevel = event.message.getMessageLevel();
                        // The page decides how long its message is (`'x'.repeat(N)`), and this runs on the
                        // UI thread: the raw text is capped before the fold makes copies of it, because a
                        // full-length `.split().join()` on a huge message can throw RangeError.
                        const bounded: string =
                            event.message.getMessage().substring(0, PAGE_CONSOLE_RAW_LIMIT);
                        // One console message, one hilog line (PM ruling Q-2): a page error arrives as a
                        // stack, and if its breaks were written out the second line onwards would lose the
                        // prefix. `\r\n` is folded first, or a Windows line ending would give two
                        // separators. The fold comes before the cut: the 512 applies to the message.
                        const folded: string = bounded
                            .split('\r\n').join(PAGE_LINE_SEPARATOR)
                            .split('\n').join(PAGE_LINE_SEPARATOR)
                            .split('\r').join(PAGE_LINE_SEPARATOR);
                        // ADR 0001, option 1: whatever control characters are left become the same
                        // separator. `ESC` is the dangerous one - the terminal reading `hilog -x` would
                        // execute `\x1b[1A\x1b[2K`, erase the honest line above and print a forged one in
                        // its place - and `\u2028`, `\u2029`, `\u0085`, `\u000B` and `\u000C` are line
                        // breaks to several viewers, which would break "one message, one line" again.
                        const neutral: string = folded.replace(
                            /[\u0000-\u001F\u007F-\u009F\u2028\u2029]/g, PAGE_LINE_SEPARATOR);
                        const message: string = neutral.length > PAGE_CONSOLE_LIMIT
                            ? neutral.substring(0, PAGE_CONSOLE_LIMIT) : neutral;
                        const line: string = '[PAGE] ' + (level === MessageLevel.Error ? 'error'
                            : level === MessageLevel.Warn ? 'warn'
                                : level === MessageLevel.Debug ? 'debug' : 'info') + ' ' + message;
                        if (level === MessageLevel.Error) {
                            console.error(line);
                        } else if (level === MessageLevel.Warn) {
                            console.warn(line);
                        } else {
                            console.info(line);
                        }
                        // The component's callback has to answer a boolean. `false` is the answer that
                        // claims nothing was handled: this line is a copy for hilog, not a replacement
                        // for whatever the component does with the message itself.
                        return false;
                    })
                    // Before the page paints, this component is the whole screen, and its canvas
                    // defaults to WHITE - the middle of the dark-white-dark flash the user reported on
                    // cold start (task T-02). Until task T-16 the colour was always the resource the
                    // system start window is painted with (`$color:start_window_background` in
                    // `module.json5`), chosen by the system colour mode (ADR 0001); the surface now
                    // follows the theme the PAGE uses, because on a light phone with a dark app that
                    // system colour is exactly the white the user reported. The resource stays as the
                    // fallback for a first install, where nothing is remembered yet.
                    //
                    // T-26: this same canvas is the colour the print panel paints behind the paper, so
                    // `surfaceColor()` answers the PAPER while the print document is loaded and the
                    // theme everywhere else - same accessor, so every painted surface still agrees.
                    .backgroundColor(this.surfaceColor())
                    .width('100%')
                    .layoutWeight(1)
                    // No `expandSafeArea` here any more (task T-23, CRD 0015, ADR 0030 §决定 5). T-21
                    // gave the `Web` the bottom gesture strip by expanding its own BOTTOM edge,
                    // because the window kept that strip and a component laid out inside the safe area
                    // cannot reach an edge it does not touch. The window is full screen now - it
                    // reserves nothing (`EntryAbility.enterFullScreen`) - so there is no safe area for
                    // this component to expand into, and the call would be a second mechanism for a
                    // fact the window already states.
            }
            // The container as well as the canvas: while the component above is being created there is
            // no `Web` on screen yet, and an untinted container shows the window's own background through
            // it. Same accessor, so this costs one line and adds no second colour.
            .backgroundColor(this.surfaceColor())
            .width('100%')
            .height('100%')
            // No `expandSafeArea` here any more (task T-23). T-21's fix round put one on this node
            // because it is the container that MEASURES the `Web`: with the window keeping the bottom
            // strip, the percentage height below resolved against the safe area, so the `Web` stopped
            // 28 CSS px above the screen's bottom edge and the window painted that strip. A full-screen
            // window has no safe area to resolve against, so this container's `height('100%')` is the
            // whole screen and the `Web` inside it is too - one mechanism, and it is the window's.

            // The splash itself (task T-16, ADR 0023 v2): the same theme colour, the clover the app
            // already ships, centred, and sized as a fraction of the width so it keeps its proportions
            // on any screen. It sits above the page only while the page has nothing to show - since
            // task T-19 that is until the first note row exists, or 8 s at the outside - and it never
            // takes a touch, so a tap during the load reaches the page instead of being swallowed by a
            // decoration.
            Column() {
                // The splash doubles as the consent screen (privacy-consent/T-01, ADR 0038). Same
                // node, same colour, same position above the `Web` - which is why the gate needs no
                // surface of its own: T-19's case allows exactly three ArkUI surfaces, and this is
                // already one of them. The clover shows only when there is nothing to ask.
                if (this.consentNeeded) {
                    this.consentGate()
                } else {
                    // The mark and the name. No motion: T-19's case pins exactly one `animateTo(` in this
                    // file and that one is the splash's fade, because a second driver on the same layer
                    // can fight the first. An intro was built and dropped for that reason - the design
                    // direction for this app is motion 2 of 10, so the settle is the first thing to give
                    // up when a rule says it has to be the only one.
                    Column() {
                        Image($r('app.media.startIcon'))
                            .width(SPLASH_ICON_WIDTH)
                            // The PNG is square (1024x1024) and has a transparent background, so the width
                            // alone fixes the height and the clover cannot be stretched by a taller screen.
                            .aspectRatio(1)
                            .objectFit(ImageFit.Contain)
                            .draggable(false)

                        // The app's own name, from the one string resource the launcher uses - so the splash
                        // cannot disagree with the icon a reader just tapped. No new copy, and no colour
                        // literal: `sys.color.font_primary` is the same authority the gate uses.
                        //
                        // Treated as a wordmark and not as a caption: one size up, a little tighter to the
                        // mark so the two read as one thing, a hair of letter spacing, and a touch less
                        // faint than the first version - at 72% it looked like a disabled label.
                        Text($r('app.string.app_name'))
                            .fontSize(18)
                            .fontWeight(FontWeight.Medium)
                            .fontColor($r('sys.color.font_primary'))
                            .opacity(0.9)
                            .letterSpacing(0.5)
                            .margin({ top: SPLASH_NAME_GAP })

                        // The boot's own account of itself. A progress component rather than a bar drawn from
                        // two views: T-19's case counts every painted background on this screen as a
                        // surface, and a track drawn with one would be a fourth where exactly three are
                        // allowed. This component paints itself. No track colour either - a lone line
                        // growing is cleaner than a rail that is empty for most of its life.
                        Progress({ value: this.bootProgress * 100, total: 100, type: ProgressType.Linear })
                            .width('34%')
                            .style({ strokeWidth: 3 })
                            // The same authority the name above it uses, so the two cannot disagree about
                            // which way the surface goes. No literal: T-02 forbids one in this file.
                            .color($r('sys.color.font_primary'))
                            .opacity(0.5)
                            .margin({ top: SPLASH_PROGRESS_GAP })
                    }
                    // The lift, on the lockup rather than on the screen: nothing moves during the boot, the
                    // composition is simply placed where the eye expects it.
                    .translate({ y: SPLASH_LOCKUP_LIFT })
                }
            }
            .width('100%')
            .height('100%')
            .justifyContent(FlexAlign.Center)
            .backgroundColor(this.surfaceColor())
            .opacity(this.splashOpacity)
            .hitTestBehavior(HitTestMode.None)
            // Out of the layout once the fade is over: an invisible 100%-sized sibling would still be
            // a surface between the reader's finger and the page.
            .visibility(this.splashVisible ? Visibility.Visible : Visibility.None)
            // No `expandSafeArea` here any more either (task T-23). T-22 needed the fourth call on
            // this layer: the `Stack` and the `Column` above reached 2232 while this one, a child of
            // the `Stack` whose `height('100%')` resolves against its parent, stopped at 2148, so the
            // last 84 physical px during the boot were the page's `#242424` against a `#0D131C`
            // splash. With the window full screen every one of these boxes IS the screen, so the
            // splash covers it from the first frame without being told to, and the four calls
            // (T-21's three and this one) retire together with ADR 0028.

            // T-03 of job `print-stay-on-note`: the export's own loading layer, and it is the LAST child
            // of this `Stack` on purpose - it is the topmost thing in the window while an export runs,
            // above the application's document AND above the launch splash (whose slot it took over; the
            // splash itself is untouched). It is a `@Builder` below, like the engine's layer, because its
            // artwork is a component of its own: `pages/Index.ets` is not allowed a ninth resource or a
            // third animation (T-26's four sealed numbers), and ADR 0008 §2 C chose a separate file for
            // exactly that reason.
            this.printLoadingLayer()
        }
        .width('100%')
        .height('100%')
    }

    /**
     * The export's loading card (task T-03 of job `print-stay-on-note`, ADR 0008; the user changed the shape
     * to a card on 2026-12-04: "这个过渡页不要用全屏，一个 UI 在当前笔记上层中间展示就好").
     *
     * One prop and nothing else: which of its three phases to draw. Everything visible - the card, the A4
     * sheet, the three text lines, the sweeping highlight, the sentence - lives in
     * `host/kit/PrintLoading.ets`, together with the three durations' numbers and the card's own colours (its
     * surface is the platform's card token, so this page hands no colour in: a surface passed from here would
     * paint the card with the PAGE's colour instead of the platform's card colour).
     */
    @Builder
    printLoadingLayer() {
        PrintLoading({ phase: this.printLoadingPhase })
    }

    /**
     * The invisible engine's layer: one whole-screen `Web` component, with nothing hung on it (task T-01 of
     * job `print-stay-on-note`; ADR 0001; contract `docs/jobs/print-stay-on-note/design/api/
     * host-printdoc.md` §Rules).
     *
     * What it is allowed to carry, and why that is the whole list:
     *
     *  - `src` and `controller`: a `Web` component needs both, and the controller is the engine's, not this
     *    page's - the PDF export call needs a controller associated with the component whose document is
     *    to be printed;
     *  - `javaScriptAccess(true)`: the HARD premise of the contract's two scripts. Without it the engine
     *    cannot read `window._noteReady` and would time out on every export;
     *  - `fileAccess(false)` and `mixedMode(MixedMode.None)`: the same narrow container the product page
     *    has had since task T-20, for the same reason - this component loads exactly one URL we chose;
     *  - `.accessibilityLevel('no')`: PRD §2.8's second half. Screenshots prove the pixels; this is the one
     *    thing that keeps the component out of the accessibility tree;
     *  - the whole screen, unshrunk: ADR 0001's reason to prefer this placement at all is that the paper's
     *    spec (A4, 25 mm, 11 pt) was measured against a whole-screen viewport. 1x1 and 0x0 are M1's
     *    DIAGNOSIS if this measures white, not its product.
     *
     * What it must never carry is as load-bearing: no proxy (the glue would then be able to raise a second
     * system panel - PRD §2.5), no `DownloadDelegate` and no `HostRuntime.attach` (both are singletons on
     * the application's component; on this one they would re-route the PDF-note download and swap the
     * host's idea of "the current page"), and NO callback at all - not even `onPageEnd`, because the
     * completion signal is the contract's poll and a second one would be a second answer to "is it ready".
     *
     * It is a `@Builder` below this page's own render method rather than two lines inside it, because this
     * component may not be the first one in the file: five standing cases read the first one as the canvas
     * (`qa/T-02/white-flash`, `qa/T-02/case-qa-one-colour`, `qa/system-print-export/T-26/case-01`,
     * `qa/T-01c/case-07`, `qa/T-06b/case-05`). The order that matters to the user - the layer behind the
     * page - is the order of the CALL made from inside the render method, and this job's own case asserts
     * it there.
     */
    @Builder
    printEngineLayer() {
        Web({ src: printDocUrl(this.engineNote), controller: this.printEngine.controller })
            .javaScriptAccess(true)
            .fileAccess(false)
            .mixedMode(MixedMode.None)
            .width('100%')
            .height('100%')
            .accessibilityLevel('no')
    }

    /**
     * The first-run gate (privacy-consent/T-01, ADR 0038).
     *
     * Drawn ONLY while `consentNeeded` - the answer decides whether the page exists, so this layer is
     * the whole app until it is answered. Three properties it must keep:
     *
     *  - the agree button is the action, with no pre-ticked box above it. A tick that is already ticked
     *    is the review's most common rejection, because it is agreement nobody gave;
     *  - nothing is bundled. The dialog asks for the policy and nothing else - no permission prompt is
     *    attached to it, and the app requests only INTERNET anyway;
     *  - `不同意` really leaves. It is not a loop back into the same dialog.
     *
     * The summary is one sentence from `rawfile/privacy.json`, which the generator renders from the one
     * source; the full text opens in place rather than through a URL, so it reads with no network.
     */
    @Builder
    consentGate() {
        // No surface of its own: this builder is a child of the splash layer, which is one of the three
        // ArkUI surfaces T-19's case allows and already paints `surfaceColor()`.
        Column() {
            if (this.policyPageOpen) {
                this.policyPage()
            } else {
                this.consentDialog()
            }
        }
        .width('100%')
        .height('100%')
        // The status bar's band, so the title and the close control are below the clock instead of
        // behind it.
        .padding({ top: this.topInset })
    }

    /**
     * The dialog: identity, one sentence, the link, and the two answers at the bottom of the screen.
     *
     * The first version stacked all five elements in one column, vertically centred, and the device run
     * showed what that reads like: everything crowded into the top half and the bottom half empty, with
     * the buttons floating in the middle where a thumb does not reach. This is the same five things
     * arranged on a single-column page instead - the shape this screen's own design direction names
     * (headline, one sentence, one link, one primary action).
     *
     * What changed and why, in the order a reader meets it:
     *  - the app's own mark at the top, because a consent screen with no identity behind it reads as a
     *    system warning rather than as this app asking;
     *  - a larger, tighter headline, so the eye lands on what is being asked before the paragraph;
     *  - the paragraph at reading size with room between lines, and the link under it as a quiet second
     *    line rather than a third block of the same weight;
     *  - the two answers at the BOTTOM, in the thumb's reach, with the primary and the secondary told
     *    apart by fill rather than by size.
     *
     * What did not change: the words (they come from `rawfile/privacy.json`, one source), the colours
     * (T-02 allows exactly two constants and forbids a literal here, so everything is either
     * `sys.color.font_primary` or the accent a `Button` brings itself), and the absence of any consent
     * sentence the reader did not type.
     */
    @Builder
    consentDialog() {
        Column() {
            // The free space is split on both sides of this block: one spacer alone pins the content to
            // the top and leaves the void in the middle, which is what the first version of this layout
            // looked like on the device.
            Blank()

            // The top half: what is being asked. Centred as a block, not stretched.
            Column() {
                Image($r('app.media.startIcon'))
                    .width(56)
                    .aspectRatio(1)
                    .objectFit(ImageFit.Contain)
                    .draggable(false)
                    .margin({ bottom: 24 })

                Text(this.policy === null ? '' : this.policy.title)
                    .fontSize(24)
                    .fontWeight(FontWeight.Bold)
                    .textAlign(TextAlign.Center)
                    .fontColor(this.textColor())
                    .margin({ bottom: 20 })

                Text(this.policy === null ? '' : this.policy.summary)
                    .fontSize(16)
                    .lineHeight(27)
                    .textAlign(TextAlign.Center)
                    .fontColor(this.textColor())
                    .opacity(0.8)
                    .margin({ bottom: 20 })

                // One document exists; there is no separate terms-of-service page to point at, so none is
                // invented here.
                Text('《隐私政策》')
                    .fontSize(16)
                    .fontColor(this.textColor())
                    // Underlined rather than coloured: a third colour is one more than this shell's
                    // palette allows, and an underline is the stronger affordance on a phone anyway.
                    .decoration({ type: TextDecorationType.Underline, color: this.textColor() })
                    .onClick((): void => {
                        this.policyPageOpen = true;
                    })
            }
            .width('100%')
            .padding({ left: 8, right: 8 })

            // The bottom half: the two answers, in the thumb's reach. `Blank` rather than a weight: T-21's
            // cases read the chain around the file's single `layoutWeight`, which belongs to the `Web`.
            Blank()

            Column() {
                Button('同意并继续')
                    .width('100%')
                    .height(50)
                    .fontSize(17)
                    .fontWeight(FontWeight.Medium)
                    .margin({ bottom: 4 })
                    .onClick((): void => {
                        this.agreeToPolicy();
                    })

                // A `Text`, not a `Button` with a transparent background: T-16/T-19 assert that every
                // `backgroundColor(...)` on this screen is `surfaceColor()`, because a second painted
                // surface is a second colour source for the same window. A text control paints nothing.
                Text('不同意')
                    .width('100%')
                    .height(48)
                    .fontSize(16)
                    .textAlign(TextAlign.Center)
                    .fontColor(this.textColor())
                    .opacity(0.6)
                    .onClick((): void => {
                        this.declinePolicy();
                    })
            }
            .width('100%')
        }
        .width('100%')
        .height('100%')
        .padding({ left: 28, right: 28, top: 24, bottom: 20 })
        // Centred while there is room, and the buttons still sit at the bottom when there is not: the
        // top block is centred inside the space `Blank` leaves it.
        .justifyContent(FlexAlign.Center)
    }

    /** The full policy, in reading order, read from the same rawfile as the summary above. */
    @Builder
    policyPage() {
        // A `Flex`, not a `Column` with `.layoutWeight(1)` on the scroll: that attribute belongs to the
        // `Web` alone (T-21's case reads the chain around the first one in this file), and a second one
        // makes that case read this builder instead of the page. `flexGrow` fills the same space.
        Flex({ direction: FlexDirection.Column }) {
            Row() {
                Text('隐私政策').fontSize(18).fontWeight(FontWeight.Medium).fontColor(this.textColor())
                Blank()
                Text('关闭')
                    .fontSize(15)
                    .fontColor(this.textColor())
                    .onClick((): void => {
                        this.policyPageOpen = false;
                    })
            }
            .width('100%')
            .padding({ left: 24, right: 24, top: 16, bottom: 12 })

            Scroll() {
                Column() {
                    ForEach(this.policy === null ? [] : this.policy.sections, (section: PrivacySection) => {
                        Text(section.heading)
                            .fontSize(17)
                            .fontWeight(FontWeight.Medium)
                            .fontColor(this.textColor())
                            .width('100%')
                            .margin({ top: 18, bottom: 8 })
                        ForEach(section.paragraphs, (paragraph: string) => {
                            Text(paragraph)
                                .fontSize(15)
                                .lineHeight(24)
                                .fontColor(this.textColor())
                                .opacity(0.85)
                                .width('100%')
                                .margin({ bottom: 10 })
                        }, (paragraph: string) => paragraph)
                    }, (section: PrivacySection) => section.id)
                }
                .width('100%')
                .padding({ left: 24, right: 24, bottom: 32 })
            }
            .flexGrow(1)
            .scrollBar(BarState.Auto)
            .align(Alignment.Top)
        }
        .width('100%')
        .height('100%')
    }

}
