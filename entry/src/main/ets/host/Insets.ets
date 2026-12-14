import { webview } from '@kit.ArkWeb';
import { common } from '@kit.AbilityKit';
import { BusinessError } from '@kit.BasicServicesKit';
import { display, window } from '@kit.ArkUI';

import { CssVar, pageInsets, SafeAreaInsets, ShellEdges, toCssVars, TRANSPARENT_BAR_COLOR } from '../core/insets';
import { isThemedPage, PageColors, pageColorsFromAnswer, SystemBarColors, systemBarColors } from '../core/system-bars';
import { backgroundFor } from '../core/bootstrap-theme';

/**
 * Writes the safe-area insets the page still needs into it as `--safe-area-inset-*` (task T-06),
 * and decides the two system bars' icon colour (task T-40).
 *
 * Why the host writes them: ArkWeb reports every `env(safe-area-inset-*)` as 0 on this device
 * (measured, `docs/evidence/M2/T-05-touch.md`), so the page's own fallback never fires and any
 * strip the shell has not itself reserved goes unreserved.
 *
 * Which values, though, is the part worth reading twice - and it has been answered twice, in opposite
 * directions. The `Web` component used to be placed inside the window's safe area (measured then: a
 * 744 CSS px window with a 39 px status bar and a 28 px gesture strip left the page a 677 px
 * viewport), so writing the window's insets made the title row drop a second status bar's height.
 * Since task T-23 the window is FULL SCREEN (`setWindowLayoutFullScreen(true)` in
 * `entryability/EntryAbility.ets`, before the page is asked for): it reserves nothing, the page's box
 * is the screen, and the four insets are exactly what the page now has to reserve itself. So the
 * declaration below answers "no edge" for all four, and the 42vp under the clock and the 28vp under
 * the gesture bar are injected on purpose. `core/insets.ts`'s `pageInsets` still answers edge by edge
 * from that declaration rather than from a measurement, and `SHELL_EDGES` says why.
 *
 * What this class deliberately does not write: any keyboard height. Upstream measures its own
 * keyboard (`root_container.ts`, `#onMobileResize`: `windowHeight - viewportHeight > 150` on the
 * `visualViewport` resize, written to `--tn-keyboard-height` on `body`), and a host writing the same
 * variable would fight it for the same property. The host only reads it back, for evidence.
 *
 * The page is reloaded once by the service worker taking control, and a fresh document has no
 * custom properties, so `apply()` is called again from `HostRuntime.onPageEnd` and from the
 * window's `avoidAreaChange` (a rotation or a fold changes the insets).
 *
 * The system bars (task T-40; transparency since task T-23). The status bar and the bottom gesture
 * strip are drawn by the system from the window's own `SystemBarProperties`, with the app's content
 * underneath them - which used to mean the page's dark theme could never reach those two strips, and
 * they stayed light with dark icons on a dark page. Two things are read off `document.body` -
 * `background-color` and `color`, which `stylesheets/style.css` binds to `--main-background-color`
 * and `--main-text-color` - and `core/system-bars.ts` turns that pair into the four properties the
 * window takes. Since task T-23 only the icon half of that answer is used: both backgrounds are
 * `core/insets.ts`'s `TRANSPARENT_BAR_COLOR`, so the system paints the icons over the page and paints
 * no surface of its own. That is the whole point of the task - a surface that does not exist cannot
 * change colour a frame before the page does.
 *
 * Why the page is re-read on a timer instead of being asked to announce the change: the page-side
 * theme switch (`services/theme.ts`'s `applyTheme`) swaps a stylesheet link and toggles `body`'s
 * `light-theme`/`dark-theme` classes without reloading, so no host callback fires. The one channel a
 * page may call is `window.__triliumHost.httpRequest` - a network transport, not a notification
 * path - and registering a second proxy method is a change to `Index.ets` and to the network
 * contract, neither of which this task owns. So the shell asks `SYSTEM_BAR_POLL_MS` again for as
 * long as it runs - from task T-19 on, only after the boot. The boot itself has to be read in two
 * halves rather than one. While the shell's splash still covers the screen, the icons are the APP
 * THEME's (`paintFromTheme`) and the page read below is refused, because the page answers its boot
 * colours until just after the fade; from the fade's end the page decides, and the phase events and
 * this timer are what ask it. The cost, stated plainly: one
 * `runJavaScript` cross-thread call per period (a string of about 45 characters back), and
 * `setWindowSystemBarProperties` only when the answer actually changed - the comparison is
 * `systemBarKey`, so a page whose theme does not move costs the script call and nothing else. A change
 * therefore lands within one period, not instantly.
 */
/**
 * Asks the page for its own keyboard arithmetic: the height it would compute, the
 * `--tn-keyboard-height` upstream writes, and where the caret is. The host writes no keyboard
 * variable - it reports what the page works out, so the two can be compared (task T-06, DoD 5).
 *
 * Two details are load-bearing, and both were got wrong once:
 * - upstream writes the value to `document.body` (`root_container.ts`, `#onMobileResize`), and a
 *   custom property does not inherit upwards, so `getComputedStyle(document.documentElement)` can
 *   never see it. The read must be off `body`.
 * - upstream's own verdict is the `virtual-keyboard-opened` class, and it is toggled on
 *   `#root-widget`, not on `body`. Reading it from `body` answers `false` for ever.
 */
const KEYBOARD_SCRIPT: string = '(function () {'
    + 'var body = document.body;'
    + 'var cs = getComputedStyle(body);'
    + 'var inner = Math.round(window.innerHeight);'
    + 'var vv = window.visualViewport ? Math.round(window.visualViewport.height) : -1;'
    + 'var tn = cs.getPropertyValue("--tn-keyboard-height").trim();'
    + 'var shrink = cs.getPropertyValue("--tn-layout-shrink").trim();'
    + 'var widget = document.getElementById("root-widget");'
    + 'var opened = widget ? widget.classList.contains("virtual-keyboard-opened") : false;'
    + 'var caret = "none";'
    + 'var selection = window.getSelection ? window.getSelection() : null;'
    + 'if (selection && selection.rangeCount > 0) {'
    + '  var rect = selection.getRangeAt(0).getBoundingClientRect();'
    + '  caret = Math.round(rect.top) + "/" + Math.round(rect.bottom);'
    + '}'
    + 'var active = document.activeElement ? document.activeElement.tagName : "none";'
    + 'return "kb:inner=" + inner + ":vv=" + vv + ":delta=" + (vv >= 0 ? inner - vv : -1)'
    + '    + ":tn=" + (tn.length > 0 ? tn : "none")'
    + '    + ":shrink=" + (shrink.length > 0 ? shrink : "none")'
    + '    + ":opened=" + opened'
    + '    + ":caret=" + caret + ":active=" + active;'
    + '})();';

/**
 * How long the page is given to settle after the keyboard's avoid area changes. The `Web` component
 * resizes the page asynchronously, so a read taken at the event itself reports the pre-resize
 * viewport; the settled read is the one that describes what the user sees.
 */
const KEYBOARD_SETTLE_MS: number = 800;

/**
 * Asks the page how tall its viewport is, in CSS px. Read-only, and deliberately not the same call
 * as the write: the number decides what gets written (see `pageInsets` in `core/insets.ts`).
 */
const MEASURE_SCRIPT: string = '(function () {'
    + 'return "vp:" + Math.round(window.innerHeight) + ":" + Math.round(window.innerWidth);'
    + '})();';

/**
 * The two colours the system bars are decided from, read off `body` and nothing else.
 *
 * `body` and not `documentElement`: `stylesheets/style.css` puts `background-color:
 * var(--main-background-color)` and `color: var(--main-text-color)` on `body`, so those two are the
 * colours the user is looking at. A page with no `body` yet answers `bg=|fg=`, which
 * `pageColorsFromAnswer` reads as "nothing to decide with" rather than as a black page.
 *
 * The answer is one string with two markers, not JSON: a colour never contains `bg=` or `|fg=`, so
 * the split survives the bridge's JSON quoting of a string result without a double parse.
 *
 * `readyState` is not enough on its own: this app appends its theme stylesheet to `head` from its own
 * boot code, and a link added after the document has reported `complete` is still not applied. What
 * the theme stylesheet itself declares is `--theme-style` (`theme-light`, `theme-dark`,
 * `theme-next-light` and `theme-next-dark` all set it), so that property is the signal that a theme
 * is in force. Measured on the device: a read taken in the gap answered
 * `bg=rgba(0, 0, 0, 0)|fg=rgb(0, 0, 0)` - an unstyled body, which the decision reads as a light
 * design - and painted WHITE bars on the dark app for about a second after launch.
 */
const SYSTEM_BAR_SCRIPT: string = '(function () {'
    + 'var body = document.body;'
    + 'if (!body) { return "bg=|fg="; }'
    + 'if (document.readyState !== "complete") { return "bg=|fg="; }'
    + 'var themeStyle = getComputedStyle(document.documentElement)'
    + '    .getPropertyValue("--theme-style").trim();'
    + 'if (themeStyle !== "light" && themeStyle !== "dark") { return "bg=|fg="; }'
    + 'var cs = getComputedStyle(body);'
    + 'return "bg=" + cs.backgroundColor + "|fg=" + cs.color;'
    + '})();';

/**
 * How long between two reads of the page's colours.
 *
 * One second, because both directions of the trade are visible to the user: a theme picked in the
 * app's settings is a deliberate action, so a bar that follows within a second reads as immediate,
 * while a longer period leaves the two strips visibly wrong after the page has changed. The cost of
 * the period is one `runJavaScript` call (see the class comment); nothing is sent to the window
 * unless a colour actually changed.
 */
const SYSTEM_BAR_POLL_MS: number = 1000;

/**
 * The page phase that says the notes are on screen, and with it that the bars are the page's for good
 * (task T-19).
 *
 * It is the phase `compatibility/overlay/standalone/95-page-phases.js` records for the first
 * `.tn-tree-row` reaching the document, and the same one `pages/Index.ets` fades its splash on; the
 * two files are pinned to each other by `qa/store-ready/T-19/case-01-boot-handoff.test.mjs`. Before
 * it the boot is driven by the phase events (`pagePhase`), after it by the watch below - see
 * `pagePhase` for why the watch is still here at all.
 */
const CONTENT_READY_PHASE: string = 'first-tree-row';

/**
 * Which edges this shell answers for, stated instead of measured (task T-22; all four reversed by task
 * T-23).
 *
 * `true` is "the shell has already put the page clear of this edge, so the page adds nothing". Since
 * task T-23 every one of the four is `false`, for one reason: the window asks for a full-screen layout
 * (`setWindowLayoutFullScreen(true)` in `entryability/EntryAbility.ets`, before the page is asked for),
 * so it reserves none of the screen. The page's box starts at y=0 and reaches the screen's bottom edge,
 * the two bars are transparent and float over it, and the page reserves all four edges itself.
 *
 * What each side used to be and why it moved:
 *
 * - **top**: T-22 stated `true` because the window laid the page out inside the safe area (no
 *   full-screen layout then) - injecting the status bar's height was what put the title row at y=252
 *   instead of y=126. With the window full screen the page starts at y=0, so the 42vp under the clock
 *   is the page's own to reserve, through `#root-widget`'s `padding-top`.
 * - **bottom**: T-21 gave the page the gesture strip by expanding its bottom edge, and T-22 stated
 *   `true` for the same reason. A full-screen window needs no expansion at all, so the page reserves
 *   the strip and pays for it in the bottom bar's `padding-bottom` (`--mobile-bottom-offset`, back at
 *   28vp since CRD 0015 §要什么 4).
 * - **left** / **right**: nothing reports them on this device (0px), and the page reserves them all the
 *   same, so a phone with a cutout or a rounded corner gets its inset from the same place as the rest.
 *
 * What this replaces is a measurement: `pageInsets` used to derive "which edges were given away" from
 * `windowHeight - viewportHeight`, and T-21's bottom expansion changed that one number enough to flip
 * the answer from "all four" to "none" - which is the 42vp band T-22 removed. A declaration does not
 * move when a viewport grows, and now it says the same thing a full-screen window makes true.
 */
const SHELL_EDGES: ShellEdges = { top: false, right: false, bottom: false, left: false };

export class Insets {
    private static shared: Insets = new Insets();
    private controller: webview.WebviewController | null = null;
    private hostWindow: window.Window | null = null;
    /** Physical pixels per CSS px (per vp). The window's rects are px; the page's are CSS px. */
    private densityPixels: number = 1;
    /** The timer that re-reads the page's colours; negative until `startSystemBarWatch` runs. */
    private barPollTimer: number = -1;
    /** The colours last handed to the window, so an unchanged answer is not re-applied every second. */
    private systemBarKey: string = '';
    /** True while a read-and-apply round trip is in flight, so two ticks cannot overlap. */
    private systemBarBusy: boolean = false;
    /** The last bar-related line logged, so a failing page writes one line and not one per second. */
    private systemBarLastLog: string = '';
    /**
     * True once the page's own colours have reached the window (task T-41).
     *
     * The shell paints the bars in the start window's colour before the page exists, and that paint has a
     * short retry. This flag is the one-way hand-over between the two. The moment the page's colours are
     * applied below, the shell's retry must stop: a late attempt would put the start window's colour back
     * on the gesture strip, and this class would not correct it, because `systemBarKey` still records the
     * page's colours and the next tick returns early. Static, and read-only from the outside: the ability
     * asks, this class decides.
     */
    private static pageBarsOwned: boolean = false;
    /**
     * True while the shell's splash still covers the screen - from the first frame until the fade has
     * finished (task T-19, ADR 0026 v2, the section on the cover period's colour authority).
     *
     * While it is up, the authority for the two strips is the APP THEME, and that is what
     * `paintFromTheme` writes: `pages/Index.ets` calls it on its fade path, from the very value it
     * paints the splash, the canvas and the container with. The PAGE's own answer is deliberately NOT
     * painted in that period, and the reason is a measurement rather than a preference: this app
     * boots on its light theme and only switches to the saved dark one about 40 ms after the fade, so
     * every read taken during the cover answers the boot state. Measured on `8AZUT26915005580`: the
     * `body-mobile` update at 26.649 applied white bars from `page="bg=rgb(255, 255, 255)"` - the
     * page's boot colours - 370 ms before the fade, which is two white strips around a dark splash and
     * the extra colour change `evidence/t19/g3.jpeg` catches. The next read, 42 ms after the fade,
     * answered `rgb(36, 36, 36)`, the theme the user is actually looking at.
     *
     * One-way, like `pageBarsOwned` above and for the same reason: the shell's splash fades exactly
     * once per launch, so nothing may put the cover back and start refusing page colours in the middle
     * of a session.
     */
    private bootCovered: boolean = true;
    /**
     * The last kind the host classified, `''` until one arrives (task T-19, ADR 0026 v3 item 2).
     *
     * Kept because the two things that have to meet are two independent awaits: `HostRuntime.attach`
     * starts `loadBootstrapTheme` (a preferences read) before `Insets.attach` -> `bindWindow` (a
     * `getLastWindow` await) has finished, and either can land first. A classification that wins finds
     * no window yet, so its paint is a no-op - and without this field nothing would ever put the theme
     * on the cover period again. `bindWindow`'s last statement reads it back for that one paint.
     */
    private lastThemeKind: string = '';

    static instance(): Insets {
        return Insets.shared;
    }

    /** Whether the page's own colours have been applied at least once - see `pageBarsOwned` (task T-41). */
    static barsTakenOver(): boolean {
        return Insets.pageBarsOwned;
    }

    attach(controller: webview.WebviewController, context: common.UIAbilityContext): void {
        this.controller = controller;
        // A new controller is a new document: whatever the last one was painted with says nothing
        // about this one, so the first read always reaches the window.
        this.systemBarKey = '';
        this.bindWindow(context);
    }

    private async bindWindow(context: common.UIAbilityContext): Promise<void> {
        try {
            this.densityPixels = display.getDefaultDisplaySync().densityPixels;
        } catch (error) {
            const err = error as BusinessError;
            console.error('[INSET-ERROR] stage=density code=' + err.code + ' msg=' + err.message +
                ' fallback=' + this.densityPixels);
        }
        try {
            const win: window.Window = await window.getLastWindow(context);
            this.hostWindow = win;
            win.on('avoidAreaChange', (options: window.AvoidAreaOptions): void => {
                console.info('[INSET] avoid area changed type=' + options.type);
                this.apply();
            });
            // The keyboard never changes the safe area, so it is not a reason to re-apply: the
            // `Web` component resizes the page itself (`keyboardAvoidMode` is RESIZE_CONTENT). What
            // it is a reason for is a measurement - the system's keyboard height next to the one
            // the page computes, which is how T-06 DoD 5 is answered.
            win.on('keyboardHeightChange', (heightPx: number): void => {
                this.observeKeyboard(heightPx);
            });
        } catch (error) {
            const err = error as BusinessError;
            console.error('[INSET-ERROR] stage=getLastWindow code=' + err.code + ' msg=' + err.message);
        }
        // The window is the only thing the bars need. Since task T-19 the watch is NOT armed here: the
        // boot is driven by the page-phase events (`pagePhase`), and a once-a-second read during it is
        // the lag the user saw on the two strips. Arming is left to the phase that says the notes are
        // on screen, and to the end of the host's phase window.
        this.apply();
        // ADR 0026 v3 item 2: a classification that arrived while this window was being bound could not
        // paint anything (`hostWindow` was still null), so the kind is kept in `lastThemeKind` and the
        // one paint it missed happens here. Only when a kind is known: a first install has none, and its
        // answer is the start window's own paint, exactly as it is the splash's fallback.
        if (this.lastThemeKind !== '') {
            this.paintFromTheme(this.lastThemeKind);
        }
    }

    /**
     * One page phase the shell heard about (task T-19): one update of the bars, and the moment the
     * boot's event-driven half ends.
     *
     * Why this exists at all. Until task T-19 the bars were only ever repainted by the once-a-second
     * watch below, which meant a theme that became readable 300 ms into the boot could be painted up
     * to a second later - and that late repaint is a colour change the user sees over the splash.
     * `HostRuntime` now announces each phase it observes (`body-mobile`, `first-tree-row`,
     * `splash-hidden`), and each one is one update here. While the shell's splash covers the screen
     * that update is refused by the read itself (ADR 0026 v2, `bootCovered`): the page answers its
     * boot colours until just after the fade, so during the cover the app theme is the authority and
     * `paintFromTheme` is what writes it. The phases are still announced and still logged - that is
     * the boot log a device capture is read against - they simply do not paint.
     *
     * `first-tree-row` also arms the watch, and that is the whole of the "by event" reading: nothing
     * polices the page while the boot is running. From the moment the notes are on screen the bars are
     * the page's, and the watch takes over again for the one case no event can announce - a theme
     * picked in the app's settings, which reloads no page (task T-40's own subject).
     */
    pagePhase(phase: string): void {
        console.info('[SYSTEMBAR] event phase=' + phase);
        this.applySystemBars();
        if (phase === CONTENT_READY_PHASE) {
            this.startSystemBarWatch();
        }
    }

    /**
     * The host's page-phase window is over, whatever it saw (task T-19).
     *
     * The watch is armed here as well, because the phase above is a fact about a page that can fail: a
     * launch whose tree never renders still has to follow a theme the user picks afterwards. Arming is
     * idempotent - the second call for one launch does nothing.
     *
     * It also reads the page once, and that is task T-22's half of the same moment (DoD 3). The two
     * strips carry the app theme's colour until the page has reported its own, and the page's own
     * colour is what they must end on - so the question is only WHEN it can first be taken. Two
     * earlier moments are closed on purpose, both by ADR 0026 v2 and by the cases that pin it: while
     * the shell's splash covers the screen the page answers its BOOT colours, so the read is refused
     * (`bootCovered`), and the end of that cover is not a read either (`bootCoverGone`) because the
     * page is still inside the ~40 ms in which it switches to the saved theme. This window of the
     * boot is therefore the first moment that can be both legal and useful: the host has stopped
     * watching the boot's phases, and if the cover happens to be up still, the same refusal answers
     * it. Waiting for the watch instead means up to a whole `SYSTEM_BAR_POLL_MS` of a status bar in
     * the theme colour over a page that is already painting its own - the "about 3 s" the user
     * reported as a colour change they could watch happen.
     */
    bootWindowClosed(): void {
        this.startSystemBarWatch();
        this.applySystemBars();
    }

    /**
     * The shell's splash has faded out: from here the page's own colours decide again (task T-19,
     * ADR 0026 v2).
     *
     * Called by `pages/Index.ets`'s `dismissSplash` from the fade's completion - the same moment that
     * takes the splash out of the layout, whether the animation's `onFinish` or the backstop after an
     * interrupted one got there (ADR 0026 v3 item 4) - so the whole cover period and the page's
     * visibility begin and end at one pair of moments. Until this call the two strips are the app
     * theme's (`paintFromTheme`, and `bootCovered` for why the page was not asked); from it they are back
     * under T-41's rule, page read first, and `barsTakenOver` keeps its one-way hand-over.
     *
     * It reads nothing and writes no colour of its own. The next phase event, theme classification or
     * watch tick runs the ordinary read; an immediate one here would be a fresh chance to paint the
     * page's boot colours, and ADR 0026 v2's residual says the strips stay at the theme colour until
     * the page's first real answer (40 ms on the measured run) - which is the correct colour.
     */
    bootCoverGone(): void {
        if (!this.bootCovered) {
            return;
        }
        this.bootCovered = false;
        console.info('[SYSTEMBAR] cover gone, page colours decide');
    }

    /**
     * One classification of the app's theme (task T-19): one update of the bars.
     *
     * The second of the two events the briefing names. `host/HostRuntime.ets` classifies the page's
     * own background while its bounded reading window is open, and each result that differs from the
     * previous one reaches the bars here - so the two strips move at the same moment as the shell's
     * splash and canvas, which are painted from the same value (`pages/Index.ets`'s `surfaceColor`).
     *
     * It is not a second colour path: this only says WHEN to run the same read (`applySystemBars`),
     * and the colours themselves still come from `core/system-bars.ts` through the page's own two
     * computed colours.
     *
     * While the shell's splash still covers the screen it also paints the app theme directly (ADR 0026
     * v3, item 1). The cover period does not start with this class at all: its first frames are what
     * `EntryAbility.paintBootstrapBars` wrote on `onWindowStageCreate`, and that paint's input is
     * `startWindowBackground()` - the SYSTEM colour mode. A light phone running the dark app therefore
     * shows two white strips around the dark splash from the first frame until the fade replaces them,
     * which is two colour changes where the acceptance allows one. This classification is the moment
     * the shell itself knows the app's theme, so it is the moment the strips become the app theme's -
     * before the fade, not at it. `EntryAbility.ets` stays as it is: `qa/T-41` pins its input.
     */
    themeClassified(kind: string): void {
        console.info('[SYSTEMBAR] event theme=' + (kind === '' ? 'none' : kind));
        this.lastThemeKind = kind;
        if (this.bootCovered) {
            this.paintFromTheme(kind);
        }
        this.applySystemBars();
    }

    /** Logs the system keyboard height beside the page's own arithmetic, and where the caret is. */
    private observeKeyboard(heightPx: number): void {
        // Twice: once at the event (the page has not resized yet) and once settled. Only the second
        // one describes the state the user is looking at, so both are logged with their delay.
        this.logKeyboard(heightPx, 0);
        setTimeout((): void => {
            this.logKeyboard(heightPx, KEYBOARD_SETTLE_MS);
        }, KEYBOARD_SETTLE_MS);
    }

    private logKeyboard(heightPx: number, delayMs: number): void {
        const controller: webview.WebviewController | null = this.controller;
        if (controller === null) {
            return;
        }
        const density: number = this.densityPixels > 0 ? this.densityPixels : 1;
        const heightCss: number = Math.round(heightPx / density);
        try {
            controller.runJavaScript(KEYBOARD_SCRIPT).then((answer: string): void => {
                // `heightPx` 0 means the keyboard closed; the page's numbers are logged either way,
                // because a closed keyboard is the state the delta must return to.
                console.info('[KEYBOARD] delayMs=' + delayMs + ' systemPx=' + heightPx +
                    ' systemCss=' + heightCss + ' page=' + answer);
            }, (error: BusinessError): void => {
                console.info('[KEYBOARD] delayMs=' + delayMs + ' page not measurable code=' +
                    error.code + ' msg=' + error.message);
            });
        } catch (error) {
            const err = error as BusinessError;
            console.info('[KEYBOARD] delayMs=' + delayMs + ' page not measurable code=' +
                err.code + ' msg=' + err.message);
        }
    }

    /**
     * Writes the insets the page still needs. Called on attach, on every page load and on every
     * avoid-area change; safe to call at any of those moments, including before the page exists
     * (the measurement then fails, the window's insets are written, and the write fails too - the
     * page-end call does the real work).
     */
    apply(): void {
        this.runApply().then((): void => {
        }, (error: BusinessError): void => {
            console.info('[INSET] page not ready stage=apply code=' + error.code + ' msg=' + error.message);
        });
    }

    private async runApply(): Promise<void> {
        const controller: webview.WebviewController | null = this.controller;
        if (controller === null) {
            return;
        }
        const windowInsets: SafeAreaInsets = this.readInsets();
        const viewportHeightCss: number = await this.measureViewportHeight(controller);
        const windowHeightCss: number = this.windowHeightCss();
        const needed: SafeAreaInsets = pageInsets(windowInsets, viewportHeightCss, SHELL_EDGES);
        const vars: CssVar[] = toCssVars(needed);
        console.info('[INSET] measure viewportHeight=' + viewportHeightCss + ' windowHeight=' + windowHeightCss +
            ' windowTop=' + windowInsets.top + ' windowBottom=' + windowInsets.bottom +
            ' pageNeedsTop=' + needed.top + ' pageNeedsBottom=' + needed.bottom);
        const answer: string = await controller.runJavaScript(this.buildScript(vars));
        console.info('[INSET] applied=' + Insets.describe(vars) + ' page=' + answer);
        // The same two moments that re-apply the insets are the ones where the bars are most likely
        // to be stale: a fresh document (the service worker's reload) and a rotation.
        await this.syncSystemBars();
    }

    /**
     * Starts the colour watch. A theme swapped while the app runs does not reload the page, so no
     * event announces it and a timer is the channel that is available - see the class comment, and
     * `pagePhase` for why this is no longer armed while the boot is running (task T-19).
     */
    private startSystemBarWatch(): void {
        if (this.barPollTimer >= 0) {
            return;
        }
        this.barPollTimer = setInterval((): void => {
            this.applySystemBars();
        }, SYSTEM_BAR_POLL_MS);
    }

    /** One tick of the watch: the read and the apply, with failures reported and never thrown. */
    private applySystemBars(): void {
        this.syncSystemBars().then((): void => {
        }, (error: BusinessError): void => {
            this.logSystemBars('stage=schedule code=' + error.code + ' msg=' + error.message);
        });
    }

    /**
     * Reads the page's two colours and sets the bars' icon colour from them, unless it is already the
     * colour on the bars.
     *
     * The bar BACKGROUNDS are not part of this any more (task T-23): they are
     * `TRANSPARENT_BAR_COLOR`, a constant, so the only value that can move is the icon colour and the
     * page's own two colours still decide it - black or white by contrast, through
     * `core/system-bars.ts`.
     *
     * Every failure is a logged line and nothing else: the bars then keep the icons they had, which
     * is the pre-T-40 behaviour on a page that cannot be read, and never a guess about a page whose
     * theme is unknown (see `systemBarColors`'s doc comment for why `null` is the fallback).
     */
    private async syncSystemBars(): Promise<void> {
        const controller: webview.WebviewController | null = this.controller;
        const win: window.Window | null = this.hostWindow;
        if (controller === null || win === null || this.systemBarBusy) {
            return;
        }
        // ADR 0026 v2: while the shell's splash still covers the screen the strips' authority is the
        // app theme and the page's answer is not painted - the page reports its BOOT colours until just
        // after the fade, which is how the `body-mobile` update painted two white strips at 26.649.
        // The refusal sits here, before the page is asked, because a read that lands is a read that
        // gets painted. `pages/Index.ets` opens it again from the fade's completion (`bootCoverGone`).
        if (this.bootCovered) {
            this.logSystemBars('stage=cover page colours held back');
            return;
        }
        // Before the product page loads, the only document that can be asked is the component's own
        // `about:blank` - no stylesheet, transparent body, black default text - which would be read
        // as a light theme and paint white bars on a dark app until the real page arrived. Measured
        // on the device; see `isThemedPage`.
        if (!this.onThemedPage(controller)) {
            return;
        }
        this.systemBarBusy = true;
        try {
            const answer: string = await controller.runJavaScript(SYSTEM_BAR_SCRIPT);
            const page: PageColors | null = pageColorsFromAnswer(answer);
            const colors: SystemBarColors | null = page === null ? null : systemBarColors(page);
            if (colors === null) {
                this.logSystemBars('no page colours answer=' + answer);
                return;
            }
            const key: string = colors.statusBarContentColor;
            if (key === this.systemBarKey) {
                return;
            }
            const properties: window.SystemBarProperties = {
                statusBarColor: TRANSPARENT_BAR_COLOR,
                statusBarContentColor: colors.statusBarContentColor,
                navigationBarColor: TRANSPARENT_BAR_COLOR,
                navigationBarContentColor: colors.navigationBarContentColor
            };
            await win.setWindowSystemBarProperties(properties);
            this.systemBarKey = key;
            // One-way hand-over (task T-41): from here the icons are the page's, so the shell's bootstrap
            // paint must stop writing them - see `pageBarsOwned`.
            Insets.pageBarsOwned = true;
            this.systemBarLastLog = '';
            console.info('[SYSTEMBAR] applied bars=' + TRANSPARENT_BAR_COLOR +
                ' icons=' + key + ' page=' + answer);
        } catch (error) {
            const err = error as BusinessError;
            this.logSystemBars('stage=sync code=' + err.code + ' msg=' + err.message);
        } finally {
            // In `finally`, not after the block: three of the paths above return early, and leaving
            // the flag set would stop the watch for the rest of the launch.
            this.systemBarBusy = false;
        }
    }

    /**
     * Sets both bars' icons from the app's theme ALONE, without asking the page (task T-19, defect
     * round; icons only since task T-23).
     *
     * Why this exists, measured on the device (12 frames of a cold start, `<job folder>/evidence/t19/`):
     * the splash is in the app's colour from ~1.0 s to ~1.4 s, the page's first note row arrives at
     * 1.33 s and the cover fades right there - and at ~1.8 s the bars under that fading splash are
     * WHITE, then dark again from ~2.2 s. The gap is exactly one read: `syncSystemBars` decides from
     * the PAGE's two computed colours, and `SYSTEM_BAR_SCRIPT` answers `bg=|fg=` until the page's theme
     * stylesheet is in force, which was measured at about 2.2 s. So every event-driven update during
     * the boot decided nothing, and the icons kept the colour the platform and T-41's bootstrap paint
     * gave them - white on a light-mode phone running the app's dark theme.
     *
     * The shell does not have that problem: it has known the app's own kind since ~134 ms, because that
     * is what it paints the splash with. So `pages/Index.ets` calls this on its fade path, before the
     * animation uncovers the two bars, and the theme it hands over is the one it is already drawing.
     *
     * Since task T-23 the backgrounds are transparent and constant, so what this paints is the icon
     * colour on its own - visible over the splash and then over the page, on the same pixels.
     *
     * Three things this deliberately is not:
     * - not a second colour table: `backgroundFor` is the rule the splash itself is painted with, and
     *   `systemBarColors` is the tested decision over it (the icon colour is chosen by contrast there);
     * - not a claim on the hand-over: once the page's own colours have reached the window, the page
     *   decides, so this writes nothing (`barsTakenOver`, task T-41) - a theme paint after that would
     *   put the start window's icon colour back on both bars;
     * - not a guess about a first install: `kind` empty means nothing is remembered, and then the
     *   start window's own paint is the answer, exactly as it is the fallback for the splash's colour.
     *
     * `kind` and not the window's system colour mode, because the whole point of ADR 0026 item 4 is
     * that the bars follow the app's theme and not the phone's.
     */
    paintFromTheme(kind: string): void {
        const win: window.Window | null = this.hostWindow;
        if (win === null || kind === '' || Insets.barsTakenOver()) {
            return;
        }
        // The second field is never read for an opaque background (`systemBarColors` only consults the
        // text colour when the background has an alpha), so it is empty on purpose: nothing was read
        // off a page here, and a made-up text colour would look like evidence that was never collected.
        const theme: PageColors = { background: backgroundFor(kind), text: '' };
        const colors: SystemBarColors | null = systemBarColors(theme);
        if (colors === null) {
            this.logSystemBars('stage=theme kind=' + kind);
            return;
        }
        const key: string = colors.statusBarContentColor;
        if (key === this.systemBarKey) {
            // The same colour arrives from more than one path - the fade, then `first-tree-row`, then
            // `splash-hidden` - so a value already on the bars costs this comparison and no call.
            return;
        }
        this.writeThemeBars(win, colors, key).then((): void => {
        }, (error: BusinessError): void => {
            this.logSystemBars('stage=theme code=' + error.code + ' msg=' + error.message);
        });
    }

    /**
     * The one window call of the theme paint, and the record of what is now on the bars.
     *
     * Written as its own method rather than shared with `syncSystemBars`, and placed after it, on
     * purpose: `qa/T-40` pins the order inside that method by taking the FIRST occurrence of its call
     * site in the file, so moving it into a helper above would leave that case measuring this method
     * instead of the one it is about.
     *
     * The key is recorded only after the call returned, for the same reason `syncSystemBars` does it
     * there: a window that refuses the call leaves the key untouched and the next event retries.
     *
     * Since task T-23 there is one call and it carries one colour: both backgrounds are
     * `TRANSPARENT_BAR_COLOR` and only the icon colour moves. The window background is written by
     * nobody any more - with a full-screen window there is no strip outside the page for it to show
     * through, so a second writer there would be a surface nobody paints and one more thing that can
     * be a frame out of step (CRD 0015 §这份方案会动的既有决定).
     */
    private async writeThemeBars(win: window.Window, colors: SystemBarColors,
        key: string): Promise<void> {
        const properties: window.SystemBarProperties = {
            statusBarColor: TRANSPARENT_BAR_COLOR,
            statusBarContentColor: colors.statusBarContentColor,
            navigationBarColor: TRANSPARENT_BAR_COLOR,
            navigationBarContentColor: colors.navigationBarContentColor
        };
        await win.setWindowSystemBarProperties(properties);
        this.systemBarKey = key;
        console.info('[SYSTEMBAR] theme bars=' + TRANSPARENT_BAR_COLOR + ' icons=' + key);
    }

    /**
     * One bar line per distinct message. The read runs once a second, so a page that cannot be asked
     * (not loaded yet, window gone) would otherwise fill the log with the same sentence.
     */
    private logSystemBars(text: string): void {
        if (text === this.systemBarLastLog) {
            return;
        }
        this.systemBarLastLog = text;
        console.info('[SYSTEMBAR] ' + text);
    }

    /** Whether the controller is on a document that carries the theme - see `isThemedPage`. */
    private onThemedPage(controller: webview.WebviewController): boolean {
        try {
            return isThemedPage(controller.getUrl());
        } catch (error) {
            const err = error as BusinessError;
            this.logSystemBars('stage=getUrl code=' + err.code + ' msg=' + err.message);
            return false;
        }
    }

    /** The page's own viewport height in CSS px, or 0 when the page cannot be asked yet. */
    private async measureViewportHeight(controller: webview.WebviewController): Promise<number> {
        try {
            const answer: string = await controller.runJavaScript(MEASURE_SCRIPT);
            return Insets.parseViewportHeight(answer);
        } catch (error) {
            const err = error as BusinessError;
            console.info('[INSET] viewport not measurable code=' + err.code + ' msg=' + err.message);
            return 0;
        }
    }

    /**
     * Reads the `vp:<height>:<width>` token, tolerating the controller's JSON quoting
     * (`"vp:677:390"`). A token that is not there is 0, which `pageInsets` treats as unknown.
     */
    private static parseViewportHeight(answer: string): number {
        const marker: string = 'vp:';
        const at: number = answer.indexOf(marker);
        if (at < 0) {
            return 0;
        }
        let digits: string = '';
        for (let i: number = at + marker.length; i < answer.length; i++) {
            const ch: string = answer.charAt(i);
            if (ch < '0' || ch > '9') {
                break;
            }
            digits += ch;
        }
        return digits.length > 0 ? Number.parseInt(digits, 10) : 0;
    }

    /** The window's height in CSS px, or 0 when it cannot be read. */
    private windowHeightCss(): number {
        const win: window.Window | null = this.hostWindow;
        if (win === null) {
            return 0;
        }
        try {
            const density: number = this.densityPixels > 0 ? this.densityPixels : 1;
            return win.getWindowProperties().windowRect.height / density;
        } catch (error) {
            const err = error as BusinessError;
            console.error('[INSET-ERROR] stage=windowHeight code=' + err.code + ' msg=' + err.message);
            return 0;
        }
    }

    /**
     * The four insets in CSS px, taken from the largest of the avoid areas that can reserve each
     * side: the system area covers the status bar (and a three-button navigation bar), the cutout
     * covers a camera notch that the status bar may not include, and the navigation-indicator area
     * covers the gesture strip on a device that reports it separately.
     */
    private readInsets(): SafeAreaInsets {
        const win: window.Window | null = this.hostWindow;
        if (win === null) {
            return { top: 0, right: 0, bottom: 0, left: 0 };
        }
        let topPx: number = 0;
        let rightPx: number = 0;
        let bottomPx: number = 0;
        let leftPx: number = 0;
        let raw: string = '';

        const take = (type: number, label: string): void => {
            try {
                const area: window.AvoidArea = win.getWindowAvoidArea(type);
                raw += label + '(visible=' + area.visible + ' top=' + area.topRect.height +
                    ' right=' + area.rightRect.width + ' bottom=' + area.bottomRect.height +
                    ' left=' + area.leftRect.width + ') ';
                topPx = Math.max(topPx, area.topRect.height);
                rightPx = Math.max(rightPx, area.rightRect.width);
                bottomPx = Math.max(bottomPx, area.bottomRect.height);
                leftPx = Math.max(leftPx, area.leftRect.width);
            } catch (error) {
                const err = error as BusinessError;
                // A type this device does not support answers with an error; that side then keeps
                // whatever the other type reported.
                raw += label + '(unsupported code=' + err.code + ') ';
            }
        };

        take(window.AvoidAreaType.TYPE_SYSTEM, 'system');
        take(window.AvoidAreaType.TYPE_CUTOUT, 'cutout');
        take(window.AvoidAreaType.TYPE_NAVIGATION_INDICATOR, 'indicator');

        const density: number = this.densityPixels > 0 ? this.densityPixels : 1;
        const insets: SafeAreaInsets = {
            top: topPx / density,
            right: rightPx / density,
            bottom: bottomPx / density,
            left: leftPx / density
        };
        console.info('[INSET] window density=' + density + ' raw=' + raw +
            ' cssTop=' + insets.top + ' cssRight=' + insets.right +
            ' cssBottom=' + insets.bottom + ' cssLeft=' + insets.left);
        return insets;
    }

    /**
     * One script: write the four properties, then report back what the page now resolves.
     *
     * The report is the evidence for more than the insets, and it is one call rather than four:
     * `innerHeight` and `visualViewport.height` are what the page's own keyboard detection measures
     * (DoD 5), `--tn-keyboard-height` is the value upstream writes for it - read off `body`, which
     * is where `root_container.ts` puts it - `keyboardOpened` is upstream's own verdict, and
     * `prefersDark` is what the `Web` component's `darkMode(WebDarkMode.Auto)` makes the engine
     * report (DoD 6), and `handleBack` is the page-side back-button entry point this task calls.
     */
    private buildScript(vars: CssVar[]): string {
        let sets: string = '';
        let names: string = '';
        for (const entry of vars) {
            // `JSON.stringify` builds the JS literal, so a name or value can never break out of the
            // quotes it is written between.
            sets += 'd.style.setProperty(' + JSON.stringify(entry.name) + ',' +
                JSON.stringify(entry.value) + ');';
            if (names.length > 0) {
                names += ',';
            }
            names += JSON.stringify(entry.name);
        }
        return '(function () {'
            + 'var d = document.documentElement;'
            + 'if (!d) { return "no-root"; }'
            + sets
            + 'var cs = getComputedStyle(d);'
            + 'var bodyStyle = document.body ? getComputedStyle(document.body) : null;'
            + 'var names = [' + names + '];'
            + 'var out = {};'
            + 'for (var i = 0; i < names.length; i++) { out[names[i]] = cs.getPropertyValue(names[i]).trim(); }'
            + 'out.innerHeight = String(window.innerHeight);'
            + 'out.visualViewportHeight = window.visualViewport'
            + '    ? String(Math.round(window.visualViewport.height)) : "absent";'
            + 'out.tnKeyboardHeight = bodyStyle'
            + '    ? bodyStyle.getPropertyValue("--tn-keyboard-height").trim() : "no-body";'
            + 'out.keyboardOpened = document.body'
            + '    ? String(document.body.classList.contains("virtual-keyboard-opened")) : "no-body";'
            + 'out.prefersDark = window.matchMedia'
            + '    ? String(window.matchMedia("(prefers-color-scheme: dark)").matches) : "unknown";'
            + 'out.handleBack = typeof window.__triliumHandleBack;'
            + 'return JSON.stringify(out);'
            + '})();';
    }

    private static describe(vars: CssVar[]): string {
        let text: string = '';
        for (const entry of vars) {
            if (text.length > 0) {
                text += ',';
            }
            text += entry.name + '=' + entry.value;
        }
        return text;
    }
}
