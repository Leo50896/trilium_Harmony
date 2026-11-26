/**
 * Pure decisions behind the host's safe-area injection (task T-06).
 *
 * Boundary contract: docs/design/api/web-host.md, call C2 (cited by rule name, never by document
 * version - the version moves every round). C2 fixes the page's container and the four safe-area
 * variables the page reads; `Insets.ets` measures the window and the page and writes the answer in,
 * and this file holds the three decisions that can be tested without a device: which names to
 * write (`toCssVars`), how much the page still lacks (`pageInsets`), and whether a keyboard is
 * worth resizing for (`shouldResizeForKeyboard`).
 *
 * Why the host writes them at all: ArkWeb reports every `env(safe-area-inset-*)` as 0 on this
 * device (measured, `docs/evidence/M2/T-05-touch.md`), so `50-mobile-layout.css` reads each inset
 * through `var(--safe-area-inset-*, env(safe-area-inset-*))` and gets 0 unless the host injects it.
 *
 * No `@ohos.*`, no `enum`, no `namespace`, no constructor parameter properties
 * (tasks.md "pure logic file rule"). Node imports this file directly from
 * `qa/T-06/insets.test.mjs`.
 */

/** The four insets of the window, in CSS px (1 CSS px = 1 vp in this shell). */
export interface SafeAreaInsets {
    top: number;
    right: number;
    bottom: number;
    left: number;
}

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
 * How far the measured viewport may differ from the arithmetic before the shell stops counting as
 * "already reserved". The page reports whole CSS px, so a rounding difference is normal.
 */
const VIEWPORT_TOLERANCE_CSS: number = 2;

/**
 * The insets the page still has to reserve for itself.
 *
 * The window's avoid area is not the page's problem to solve twice. When the `Web` component is
 * placed inside the safe area - which is this shell's default, and was measured: a 744 CSS px window
 * with a 39 px status bar and a 28 px gesture strip gives the page a 677 px viewport - the page has
 * already lost that strip and must add nothing, or the title row drops a second status bar's height
 * below the first. When the page fills the whole window instead (an immersive shell, `expandSafeArea`
 * on the container), nothing was taken from it and it must reserve all four sides itself.
 *
 * `viewportHeightCss` and `windowHeightCss` are both in CSS px. An unmeasurable viewport answers the
 * window's insets: on an immersive page that is right, and on a reserved page it leaves a visible
 * gap, which is the failure worth having - reserving nothing on an immersive page puts the content
 * under the notch.
 */
export function pageInsets(windowInsets: SafeAreaInsets, windowHeightCss: number,
    viewportHeightCss: number): SafeAreaInsets {
    const reserved: SafeAreaInsets = { top: 0, right: 0, bottom: 0, left: 0 };
    if (!Number.isFinite(viewportHeightCss) || viewportHeightCss <= 0) {
        return windowInsets;
    }
    if (!Number.isFinite(windowHeightCss) || windowHeightCss <= 0) {
        return windowInsets;
    }
    const takenCss: number = windowHeightCss - viewportHeightCss;
    if (takenCss <= 0) {
        // The page is as tall as the window (or taller): nothing was reserved for it.
        return windowInsets;
    }
    const windowSidesCss: number = windowInsets.top + windowInsets.bottom;
    if (takenCss + VIEWPORT_TOLERANCE_CSS >= windowSidesCss) {
        return reserved;
    }
    return windowInsets;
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
