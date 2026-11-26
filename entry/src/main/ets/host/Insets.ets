import { webview } from '@kit.ArkWeb';
import { common } from '@kit.AbilityKit';
import { BusinessError } from '@kit.BasicServicesKit';
import { display, window } from '@kit.ArkUI';

import { CssVar, pageInsets, SafeAreaInsets, toCssVars } from '../core/insets';
import { isThemedPage, PageColors, pageColorsFromAnswer, SystemBarColors, systemBarColors } from '../core/system-bars';

/**
 * Writes the safe-area insets the page still needs into it as `--safe-area-inset-*` (task T-06),
 * and paints the two system bars in the page's own colours (task T-40).
 *
 * Why the host writes them: ArkWeb reports every `env(safe-area-inset-*)` as 0 on this device
 * (measured, `docs/evidence/M2/T-05-touch.md`), so the page's own fallback never fires and any
 * strip the shell has not itself reserved goes unreserved.
 *
 * Which values, though, is the part worth reading twice. The `Web` component is placed inside the
 * window's safe area already - measured: a 744 CSS px window with a 39 px status bar and a 28 px
 * gesture strip leaves the page a 677 px viewport - so writing the window's insets would make the
 * title row drop a second status bar's height and lift the bottom bar a second gesture strip clear
 * of the screen edge. `core/insets.ts`'s `pageInsets` answers what is actually left to reserve,
 * from the measured viewport, and this class measures before it writes.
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
 * The system bars (task T-40). The status bar and the bottom gesture strip are painted by the system
 * from the window's own `SystemBarProperties`, and the `Web` component sits inside the safe area, so
 * those two strips belong to the shell: the page's dark theme could never reach them, and they
 * stayed light with dark icons on a dark page. Two things are read off `document.body` -
 * `background-color` and `color`, which `stylesheets/style.css` binds to `--main-background-color`
 * and `--main-text-color` - and `core/system-bars.ts` turns that pair into the four properties the
 * window takes.
 *
 * Why the page is re-read on a timer instead of being asked to announce the change: the page-side
 * theme switch (`services/theme.ts`'s `applyTheme`) swaps a stylesheet link and toggles `body`'s
 * `light-theme`/`dark-theme` classes without reloading, so no host callback fires. The one channel a
 * page may call is `window.__triliumHost.httpRequest` - a network transport, not a notification
 * path - and registering a second proxy method is a change to `Index.ets` and to the network
 * contract, neither of which this task owns. So the shell asks `SYSTEM_BAR_POLL_MS` again for as
 * long as it runs. The cost, stated plainly: one `runJavaScript` cross-thread call per period (a
 * string of about 45 characters back), and `setWindowSystemBarProperties` only when the answer
 * actually changed - the comparison is `systemBarKey`, so a page whose theme does not move costs the
 * script call and nothing else. A change therefore lands within one period, not instantly.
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
        // The window is the only thing the bars need, so the watch starts here rather than at the
        // first page load: a rotation changes the avoid area, not the page's colours.
        this.startSystemBarWatch();
        this.apply();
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
        const needed: SafeAreaInsets = pageInsets(windowInsets, windowHeightCss, viewportHeightCss);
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
     * Starts the colour watch, once per process. A theme swapped while the app runs does not reload
     * the page, so there is no event to wait for - see the class comment for why a timer is the
     * channel that was available and what it costs.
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
     * Reads the page's two colours and paints the bars with them, unless they are already painted
     * with them.
     *
     * Every failure is a logged line and nothing else: the bars then keep the colour they had, which
     * is the pre-T-40 behaviour on a page that cannot be read, and never a guess about a page whose
     * theme is unknown (see `systemBarColors`'s doc comment for why `null` is the fallback).
     */
    private async syncSystemBars(): Promise<void> {
        const controller: webview.WebviewController | null = this.controller;
        const win: window.Window | null = this.hostWindow;
        if (controller === null || win === null || this.systemBarBusy) {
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
            const key: string = colors.statusBarColor + '/' + colors.statusBarContentColor;
            if (key === this.systemBarKey) {
                return;
            }
            const properties: window.SystemBarProperties = {
                statusBarColor: colors.statusBarColor,
                statusBarContentColor: colors.statusBarContentColor,
                navigationBarColor: colors.navigationBarColor,
                navigationBarContentColor: colors.navigationBarContentColor
            };
            await win.setWindowSystemBarProperties(properties);
            // The gesture strip is a second surface from the same decision. Measured on the device:
            // with gesture navigation the window covers it (`uitest dumpLayout` reports the root
            // bounds as `[0,126][1320,2232]` on a 2232 px screen), so there is no three-button
            // navigation bar for `navigationBarColor` to paint and the strip shows whatever is
            // behind the app's own content - the window's background colour, which is white by
            // default. The `Web` component is opaque and fills the safe area, so the two strips are
            // exactly the area it does not cover, and this call is what paints them.
            //
            // `await`ed even though this SDK declares `setWindowBackgroundColor(color): void`
            // (`@throws 1300002`): if a later overload returns a promise, its rejection must still
            // settle inside this `try`, so the key below is not updated and the next tick retries.
            await win.setWindowBackgroundColor(colors.navigationBarColor);
            this.systemBarKey = key;
            // One-way hand-over (task T-41): from here the bars are the page's, so the shell's bootstrap
            // retry must stop writing the window background - see `pageBarsOwned`.
            Insets.pageBarsOwned = true;
            this.systemBarLastLog = '';
            console.info('[SYSTEMBAR] applied bars=' + key + ' navigation=' + colors.navigationBarColor +
                ' page=' + answer);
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
