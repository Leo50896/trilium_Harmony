/**
 * Which way the app's own theme goes, decided from one colour string (task T-16, ADR 0023 v2).
 *
 * Why this file exists. The user's phone is in LIGHT mode and the app's internal Trilium theme is
 * DARK, so a cold start showed the system start window's white for about 968 ms before the dark page
 * arrived (CRD 0008, measured). The system's first frame cannot be changed - it is painted before any
 * of this code runs - but everything after it can be, and the input is the one fact the host can
 * already read: the page's own `body` background colour, through the existing `runJavaScriptExt`
 * channel. That colour has to be turned into "light or dark" by a rule that can be checked without a
 * phone, so the rule lives here, with no `@ohos.*` in the file and nothing but strings going in and
 * out. `qa/store-ready/T-16/case-01-bootstrap-theme.test.mjs` imports it from plain Node.
 *
 * The three shapes that can actually reach `classifyBackground` on this device, measured on
 * `8AZUT26915005580` from the app's own read of the two `body` colours
 * (`[SYSTEMBAR] applied bars=... page="bg=<background>|fg=<text>"`, task T-40's once-a-second watch
 * in `host/Insets.ets`):
 *
 *   - `rgb(36, 36, 36)`      - the dark theme (`theme-next-dark.css`'s `--main-background-color`)
 *   - `rgb(255, 255, 255)`   - the light theme (`theme-next-light.css`: `white`)
 *   - `rgba(0, 0, 0, 0)`     - before the theme stylesheet is in force: an unstyled body
 *
 * `#rrggbb` / `#rgb` are read as well because a custom theme can put a hex into `body`'s own style,
 * and because the two constants below are written that way.
 *
 * The judgement is WCAG's relative luminance, not a raw average of the channels: the cut-off of 0.5
 * on the linearised value puts mid grey (`#808080`, 0.2158) on the dark side and `#BCBCBC` (0.5029)
 * on the light side, where an average of the channels would call both of them light and a light-on-
 * dark page would be remembered as light. Nothing here composites: an alpha below 1 means the colour
 * depends on what is behind it, and guessing that is how the remembered theme would become a value
 * that outlives the launch it was measured in.
 *
 * What this file deliberately does NOT decide: whether the value is stored, and what is painted with
 * it. The host owns the first (`host/HostRuntime.ets` writes `bootstrapTheme` into the `tn-host`
 * preferences and writes nothing when this function answers `null`), and the page shell owns the
 * second (`pages/Index.ets`). A `null` here is therefore always "keep whatever you had", never a
 * colour.
 */

/**
 * The light background: the same value `AppScope/resources/base/element/color.json` holds under
 * `start_window_background`, which is what the start window and the page were painted with before
 * this task.
 */
export const LIGHT_BACKGROUND: string = '#FFFFFF';

/**
 * The dark background: `AppScope/resources/dark/element/color.json`'s `start_window_background`.
 */
export const DARK_BACKGROUND: string = '#0D131C';

/** One colour, channels 0-255 and alpha 0-1. */
interface Channels {
    red: number;
    green: number;
    blue: number;
    alpha: number;
}

/**
 * One numeric token from inside `rgb(...)`: digits with at most one decimal point, and nothing else.
 *
 * `Number.parseFloat` on its own stops at the first character it cannot read, so `36abc` would read
 * as 36 and a string that is not a colour would be accepted.
 */
const NUMBER_PATTERN: RegExp = /^(\d+(\.\d+)?|\.\d+)$/;

/** A run of hex digits, and nothing else: `#gggggg` is not a colour spelled differently. */
const HEX_DIGITS_PATTERN: RegExp = /^[0-9a-f]+$/;

function numberToken(text: string): number {
    const token: string = text.trim();
    if (token.length === 0 || !NUMBER_PATTERN.test(token)) {
        return Number.NaN;
    }
    return Number.parseFloat(token);
}

/** One hex run as a channel value, or `NaN` when it is not hex. */
function hexChannel(text: string): number {
    if (!HEX_DIGITS_PATTERN.test(text)) {
        return Number.NaN;
    }
    return Number.parseInt(text, 16);
}

/**
 * `#rgb` or `#rrggbb` as channels, or `null`.
 *
 * `#rgb` is expanded by doubling each digit (`#888` is `#888888`), which is what the CSS shorthand
 * means - not by padding with zeroes, which would make `#888` a nearly black colour.
 */
function parseHex(text: string): Channels | null {
    const digits: string = text.substring(1);
    if (digits.length === 3) {
        const red: number = hexChannel(digits.charAt(0) + digits.charAt(0));
        const green: number = hexChannel(digits.charAt(1) + digits.charAt(1));
        const blue: number = hexChannel(digits.charAt(2) + digits.charAt(2));
        if (!Number.isFinite(red) || !Number.isFinite(green) || !Number.isFinite(blue)) {
            return null;
        }
        return { red: red, green: green, blue: blue, alpha: 1 };
    }
    if (digits.length !== 6) {
        return null;
    }
    const red: number = hexChannel(digits.substring(0, 2));
    const green: number = hexChannel(digits.substring(2, 4));
    const blue: number = hexChannel(digits.substring(4, 6));
    if (!Number.isFinite(red) || !Number.isFinite(green) || !Number.isFinite(blue)) {
        return null;
    }
    return { red: red, green: green, blue: blue, alpha: 1 };
}

/**
 * `rgb(r, g, b)` or `rgba(r, g, b, a)` as channels, or `null`.
 *
 * The closing bracket has to be the last character: `rgb(36, 0, 0) extra` is not a colour, and a
 * parser that stopped at the bracket would accept it and drop the rest of the string.
 */
function parseRgbFunction(lower: string): Channels | null {
    const open: number = lower.indexOf('(');
    const close: number = lower.lastIndexOf(')');
    if (open < 0 || close < open || close !== lower.length - 1) {
        return null;
    }
    const parts: string[] = lower.substring(open + 1, close).split(',');
    if (parts.length < 3 || parts.length > 4) {
        return null;
    }
    const channels: number[] = [];
    for (let i: number = 0; i < 3; i++) {
        const value: number = numberToken(parts[i]);
        if (!Number.isFinite(value) || value < 0 || value > 255) {
            return null;
        }
        channels.push(Math.round(value));
    }
    let alpha: number = 1;
    if (parts.length === 4) {
        alpha = numberToken(parts[3]);
        if (!Number.isFinite(alpha) || alpha < 0 || alpha > 1) {
            return null;
        }
    }
    return { red: channels[0], green: channels[1], blue: channels[2], alpha: alpha };
}

/**
 * One colour as text, or `null` when this file does not understand it.
 *
 * `transparent` is read as zero alpha on purpose - it is the same "nothing was painted" the engine
 * spells `rgba(0, 0, 0, 0)` - so both shapes leave the remembered value alone.
 */
function parseColour(text: string): Channels | null {
    if (typeof text !== 'string') {
        return null;
    }
    const raw: string = text.trim();
    if (raw.length === 0) {
        return null;
    }
    const lower: string = raw.toLowerCase();
    if (lower === 'transparent') {
        return { red: 0, green: 0, blue: 0, alpha: 0 };
    }
    if (lower.startsWith('#')) {
        return parseHex(lower);
    }
    if (lower.startsWith('rgb(') || lower.startsWith('rgba(')) {
        return parseRgbFunction(lower);
    }
    return null;
}

/**
 * One channel 0-255 as WCAG's linear value.
 *
 * The 0.03928 knee is the formula's own: below it the sRGB curve is linear, above it the channel is
 * worth much less than its raw share - which is exactly why a raw average puts mid grey on the
 * wrong side of the 0.5 cut-off.
 */
function linearChannel(channel: number): number {
    const value: number = channel / 255;
    return value <= 0.03928 ? value / 12.92 : Math.pow((value + 0.055) / 1.055, 2.4);
}

/** WCAG's relative luminance: 0 for black, 1 for white. */
function relativeLuminance(colour: Channels): number {
    return 0.2126 * linearChannel(colour.red)
        + 0.7152 * linearChannel(colour.green)
        + 0.0722 * linearChannel(colour.blue);
}

/**
 * Which way a page whose background is `colour` goes: `'light'` above the 0.5 luminance cut-off,
 * `'dark'` at or below it, and `null` when the colour says nothing usable.
 *
 * `null` covers three of them, and the host treats all three the same way - write nothing:
 *  - text this file cannot parse (an engine that starts spelling colours as `color(srgb ...)`, a
 *    page whose style has not resolved, an empty answer from the bridge);
 *  - `transparent` and any alpha below 1: the surface alone does not decide what the user sees;
 *  - nothing at all (the bridge answered a number or an object instead of a string).
 */
export function classifyBackground(colour: string): 'light' | 'dark' | null {
    const parsed: Channels | null = parseColour(colour);
    if (parsed === null || parsed.alpha < 1) {
        return null;
    }
    return relativeLuminance(parsed) > 0.5 ? 'light' : 'dark';
}

/**
 * The colour a remembered kind is painted with.
 *
 * `''` is "nothing is known yet" - a first install, or a preferences file that cannot be read - and
 * it answers the LIGHT value, which is the base resource's own colour. That is the floor and not a
 * decision about the app's theme: the page shell prefers the resource itself whenever it can read it
 * (`pages/Index.ets`), and this fallback only covers the case where that read is unavailable.
 */
export function backgroundFor(kind: string): string {
    return kind === 'dark' ? DARK_BACKGROUND : LIGHT_BACKGROUND;
}

/**
 * What was remembered beside the kind, so a cold start can tell whether the kind is still true
 * (task T-01 of job `cold-start-theme`).
 *
 * Why the kind alone was not enough. The remembered kind is written when the page's own background
 * is read, and nothing runs while the app is closed. A user who switches the system theme with the
 * app closed therefore starts the next launch with a stored kind that is one launch behind — and
 * the second frame is painted from that stored kind, because the page has not loaded yet and cannot
 * be asked. Measured on the user's own device: with the app closed, switch the system theme, cold
 * start, and the second frame is the PREVIOUS theme's colour.
 *
 * The two extra fields are what make the rule below decidable without the page:
 *
 *   - `systemMode` is the system's colour mode at the moment the kind was written;
 *   - `followed` says whether the app's kind equalled that system mode at that moment. When it did,
 *     the app's theme follows the system, so a later system change moves it too. When it did not
 *     (the user pinned a theme — the phone in light mode running the dark Trilium theme is exactly
 *     that case), no system change may move it.
 */
export interface RememberedTheme {
    /** `'light'` or `'dark'`: the app theme's own direction. */
    kind: string;
    /** The system colour mode when this kind was written: `'light'`, `'dark'`, or `''` if unknown. */
    systemMode: string;
    /** Was the app's kind equal to the system mode at that moment? Then it follows the system. */
    followed: boolean;
}

/**
 * The record to write when a reading is adopted: the kind, the system mode it was measured under,
 * and whether the two agreed.
 *
 * `readSystemMode` is passed in rather than imported on purpose. This file holds no `@ohos.*` (a
 * case in `qa/store-ready/T-16/` imports it from plain Node), so the caller supplies the mode.
 */
export function rememberAt(kind: string, systemModeAtWrite: string): RememberedTheme {
    return {
        kind: kind,
        systemMode: systemModeAtWrite,
        followed: kind === systemModeAtWrite
    };
}

/**
 * Which way the shell paints BEFORE the page can be asked — the rule that fixes the second frame.
 *
 * The three answers, in order:
 *
 *  - **Nothing remembered** → `''`, the resource colour, exactly as a first install behaved before
 *    any of this existed. Never a guess.
 *  - **The app pinned its theme** (`followed === false`) → the stored kind, whatever the system now
 *    says. A pinned dark theme stays dark when the phone turns dark; that is what "pinned" means.
 *  - **The app follows the system** (`followed === true`) → the CURRENT system mode. This is the
 *    fix: the stored kind was written under the old mode, and the page will come up in the new one,
 *    so painting the stored kind is painting last launch's answer.
 *
 * A system mode the caller could not read (`''`, or anything this file does not understand) is not
 * evidence that the theme changed, so it falls back to the remembered kind rather than to a guess.
 */
export function resolveStartupKind(remembered: RememberedTheme | null, systemModeNow: string): string {
    if (remembered === null || remembered === undefined) {
        return '';
    }
    if (remembered.followed !== true) {
        return remembered.kind;
    }
    return systemModeNow === 'light' || systemModeNow === 'dark' ? systemModeNow : remembered.kind;
}

