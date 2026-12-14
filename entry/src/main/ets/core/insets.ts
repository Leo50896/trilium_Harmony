/**
 * Pure decisions behind the host's safe-area injection (task T-06), plus the one value the shell's two
 * surfaces are described with since task T-23 (see `TRANSPARENT_BAR_COLOR`).
 *
 * Boundary contract: docs/design/api/web-host.md, call C2 (cited by rule name, never by document
 * version - the version moves every round). C2 fixes the page's container and the four safe-area
 * variables the page reads; `Insets.ets` measures the window, is told by the shell which edges it
 * answers for, and writes the answer in, and this file holds the three decisions that can be tested
 * without a device: which names to write (`toCssVars`), how much the page still lacks (`pageInsets`),
 * and whether a keyboard is worth resizing for (`shouldResizeForKeyboard`).
 *
 * Why the host writes them at all: ArkWeb reports every `env(safe-area-inset-*)` as 0 on this
 * device (measured, `docs/evidence/M2/T-05-touch.md`), so `50-mobile-layout.css` reads each inset
 * through `var(--safe-area-inset-*, env(safe-area-inset-*))` and gets 0 unless the host injects it.
 * Since task T-23 the page reserves all four sides of a full-screen window itself, so these four
 * values carry the status bar and the gesture strip - the two edges the system no longer paints.
 *
 * No `@ohos.*`, no `enum`, no `namespace`, no constructor parameter properties
 * (tasks.md "pure logic file rule"). Node imports this file directly from
 * `qa/T-06/insets.test.mjs` and `qa/store-ready/T-23/case-01-single-surface.test.mjs`.
 */

/** The four insets of the window, in CSS px (1 CSS px = 1 vp in this shell). */
export interface SafeAreaInsets {
    top: number;
    right: number;
    bottom: number;
    left: number;
}

/**
 * The background of both system bars: none (task T-23, CRD 0015 §要什么 2, ADR 0030 §决定 2).
 *
 * The window owns the whole screen since this task (`setWindowLayoutFullScreen(true)`), so the two
 * bars no longer sit outside the page: the status bar is drawn over the page's own top edge and the
 * gesture strip over the page's own bottom edge. What is behind those icons is therefore the page, and
 * a bar that painted a colour of its own would be a second surface next to the page - the shape every
 * defect of the previous two tasks had. `#00000000` (the window API spells a colour `#AARRGGBB`, and
 * the platform's own default here is the half-transparent `#66000000`) is the one value that says
 * "paint nothing": the system draws the icons and leaves the pixels to the page.
 *
 * It is a constant of the shell and not a decision over the page's colours, which is why it lives
 * here rather than in `core/system-bars.ts`: what is left of that decision is the ICON colour, and it
 * is still made there by contrast. Both writers of the bar properties (`entryability/EntryAbility.ets`
 * before the page exists, `host/Insets.ets` afterwards) name this one value, so the two cannot drift
 * into one transparent bar and one coloured one.
 */
export const TRANSPARENT_BAR_COLOR: string = '#00000000';

/** One custom property, ready to be handed to `style.setProperty(name, value)`. */
export interface CssVar {
    name: string;
    value: string;
}

/**
 * The four names the page reads, clockwise from the top. The order is fixed because it is what the
 * page and `qa/T-06/insets.test.mjs` both expect; nothing sorts or re-keys this list.
 */
export const SAFE_AREA_CSS_VARS: string[] = [
    '--safe-area-inset-top',
    '--safe-area-inset-right',
    '--safe-area-inset-bottom',
    '--safe-area-inset-left'
];

/**
 * One inset as a CSS length.
 *
 * A rect the window reports can be fractional (dpi scaling), negative (a side reported as a
 * leave-behind rather than as reserved) or NaN (a missing rect). A negative or NaN inset would pull
 * the page off the screen or make the declaration invalid, so anything that is not a positive
 * finite number is 0.
 */
function insetLength(value: number): string {
    if (!Number.isFinite(value) || value <= 0) {
        return '0px';
    }
    return Math.round(value) + 'px';
}

/**
 * The four custom properties to write into the page, in a fixed order.
 *
 * The values are what `pageInsets` decided the page still lacks, in CSS px. Writing fewer than four
 * would leave a side on the `env()` fallback, which ArkWeb reports as 0 on this device; writing a
 * fifth would be a name no stylesheet reads.
 */
export function toCssVars(insets: SafeAreaInsets): CssVar[] {
    return [
        { name: SAFE_AREA_CSS_VARS[0], value: insetLength(insets.top) },
        { name: SAFE_AREA_CSS_VARS[1], value: insetLength(insets.right) },
        { name: SAFE_AREA_CSS_VARS[2], value: insetLength(insets.bottom) },
        { name: SAFE_AREA_CSS_VARS[3], value: insetLength(insets.left) }
    ];
}

/**
 * Which edges the shell itself has already answered for, as the shell states it (task T-22, CRD 0014;
 * all four reversed by task T-23, CRD 0015).
 *
 * This replaces a measurement. Until T-22 the answer was derived from the ONE number the host could
 * measure - `windowHeight - viewportHeight`, i.e. how much of the window the page had lost - and that
 * number carries no information about WHICH edge lost it. It could therefore only answer "the shell
 * reserved all of it" or "the shell reserved none of it", and when task T-21 expanded the page's
 * bottom edge the viewport grew by the gesture strip, the difference fell below the sum of the two
 * sides, and the answer flipped from the first to the second. The host then injected the 42vp
 * status-bar inset into a page whose container had already reserved it, and the title row sat at
 * y=252 where the older screenshots have it at y=126.
 *
 * The truth is a fact about this shell and not about a measurement. Since task T-23 the window asks
 * for a full-screen layout, so it reserves NONE of the four edges: the page's box starts at y=0 and
 * reaches the screen's bottom edge. All four are the page's, and `host/Insets.ets`'s `SHELL_EDGES`
 * states them all `false`.
 *
 * `true` means "the shell answers for this edge, the page adds nothing"; `false` means "the page
 * reserves this side itself, from the window's own avoid area". One boolean per edge, and no
 * arithmetic - which is what makes the declaration survive a layout change that moves a height.
 */
export interface ShellEdges {
    top: boolean;
    right: boolean;
    bottom: boolean;
    left: boolean;
}

/**
 * The insets the page still has to reserve for itself, one edge at a time.
 *
 * A side the shell has answered for costs the page nothing; a side it has not costs the page that
 * side's window inset, clamped at zero. The clamp is here rather than only in `toCssVars` because a
 * rect can report a side as a negative leave-behind, and a negative inset is a page pulled off the
 * screen.
 *
 * Since task T-23 every side is the page's, so the answer is the window's own insets - 42vp of
 * status bar at the top and 28vp of gesture strip at the bottom on this device, and 0 on the sides.
 * Those numbers are measured (`getWindowAvoidArea`), never assumed: if a full-screen window answered 0
 * for one of them, the log would say 0 and the page would reserve nothing there rather than being
 * handed a constant that only happens to fit one phone (task T-23 DoD 3).
 *
 * The measured viewport is asked one question only: is there a page to answer at all? A page that
 * cannot be measured - before it exists, or a bridge that answers nothing - gets the window's insets,
 * which is the failure worth having: a visible gap. Answering "nothing to reserve" there would put the
 * content under the notch.
 *
 * `viewportHeightCss` is in CSS px. The window's own height is deliberately NOT an input any more
 * (task T-22): it is still measured, as evidence for the `[INSET] measure` line, but it says nothing
 * about which edge was given away. That subtraction is what task T-21 turned into the 42vp band.
 */
export function pageInsets(windowInsets: SafeAreaInsets, viewportHeightCss: number,
    shellEdges: ShellEdges): SafeAreaInsets {
    if (!Number.isFinite(viewportHeightCss) || viewportHeightCss <= 0) {
        return windowInsets;
    }
    if (shellEdges === undefined || shellEdges === null) {
        // A caller that declared nothing has told us nothing: the page reserves every side, which is
        // the same visible-gap failure as an unmeasurable page and never content under the notch.
        return windowInsets;
    }
    return {
        top: shellEdges.top ? 0 : Math.max(windowInsets.top, 0),
        right: shellEdges.right ? 0 : Math.max(windowInsets.right, 0),
        bottom: shellEdges.bottom ? 0 : Math.max(windowInsets.bottom, 0),
        left: shellEdges.left ? 0 : Math.max(windowInsets.left, 0)
    };
}

/**
 * Whether a keyboard is worth resizing the page for.
 *
 * `visible` is what the window's keyboard-avoidance callback reported, `height` is
 * `innerHeight - visualViewport.height` in CSS px. A real keyboard is both reported and taller than
 * zero: a report with a 0 height means the keyboard is already gone, and a height without a report
 * is a pinch-zoom or a rounding artefact, not a keyboard. Resizing for either would leave a gap at
 * the bottom of the page.
 */
export function shouldResizeForKeyboard(visible: boolean, height: number): boolean {
    if (!visible) {
        return false;
    }
    if (!Number.isFinite(height)) {
        return false;
    }
    return height > 0;
}
