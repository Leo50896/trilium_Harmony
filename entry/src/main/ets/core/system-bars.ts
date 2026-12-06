/**
 * The two system bars' colours, decided from the page's own theme (task T-40).
 *
 * Why this file exists at all: HarmonyOS paints the status bar (time, signal, battery) and the
 * bottom gesture strip from the window's own `SystemBarProperties`. The page cannot reach them, and
 * the `Web` component is placed inside the window's safe area, so those two strips belong to the
 * shell and not to the page. The page's dark theme therefore repainted the page and left the bars
 * light with dark icons - the state the user reported on 2026-11-19.
 *
 * The host reads two computed colours off `document.body` and this file decides the rest:
 * `body { background-color: var(--main-background-color); color: var(--main-text-color) }`
 * (`stylesheets/style.css`), so the two numbers follow the active theme: `theme-next-light.css` says
 * `--main-background-color: white` / `--main-text-color: black`, `theme-next-dark.css` says
 * `#242424` / `#ccc`.
 *
 * What lives here, all of it pure so it can be checked without a device:
 *
 * - `systemBarColors` decides the four properties: the bar background is the page's own background,
 *   so the shell and the content meet in one colour instead of leaving a light strip on top of a
 *   dark page; the content colour (the icons drawn inside the bar) is whichever of white and black
 *   contrasts more with it. WCAG's relative luminance puts the crossover at about `#767676`, where
 *   the better of the two still reaches 4.58:1, so every background clears the 4.5:1 the task row
 *   asks for - see `contentColorFor` for why this is a comparison and not a cut-off.
 * - `pageColorsFromAnswer` splits the one string the page answers into those two colours.
 * - `isThemedPage` says whether the document may be asked at all: the `Web` component starts on
 *   `about:blank`, which has no theme to read.
 *
 * No `@ohos.*`, no `enum`, no `namespace`, no constructor parameter properties (tasks.md "pure logic
 * file rule"). Node imports this file directly from `qa/T-40/system-bars.test.mjs`.
 */

/** The two colours `Insets.ets` reads off the page, exactly as `getComputedStyle` spells them. */
export interface PageColors {
    background: string;
    text: string;
}

/** What `win.setWindowSystemBarProperties(...)` is given, one field per property. */
export interface SystemBarColors {
    statusBarColor: string;
    navigationBarColor: string;
    statusBarContentColor: string;
    navigationBarContentColor: string;
}

/** One colour, channels 0-255 and alpha 0-1. */
interface Rgba {
    r: number;
    g: number;
    b: number;
    a: number;
}

const WHITE: Rgba = { r: 255, g: 255, b: 255, a: 1 };
const BLACK: Rgba = { r: 0, g: 0, b: 0, a: 1 };

/** The marker that opens a page-answered colour pair; `Insets.ets` builds the string. */
const BACKGROUND_MARKER: string = 'bg=';
const TEXT_MARKER: string = '|fg=';

/**
 * One numeric token from inside `rgb(...)`: digits with at most one decimal point, and nothing else.
 *
 * `Number.parseFloat` is deliberately not used on its own - it stops at the first character it
 * cannot read, so `36abc` reads as 36 and `0.5xyz` as 0.5, and a string that is not a colour would
 * be accepted and the bars painted from a number the page never reported.
 */
const NUMBER_PATTERN: RegExp = /^(\d+(\.\d+)?|\.\d+)$/;

function numberToken(text: string): number {
    const token: string = text.trim();
    if (token.length === 0 || !NUMBER_PATTERN.test(token)) {
        return Number.NaN;
    }
    return Number.parseFloat(token);
}

/**
 * One colour as Chromium's `getComputedStyle` spells it, or `null` when the text is not a colour
 * this file understands.
 *
 * Three shapes are read, because those are the ones that can reach here: `rgb(r, g, b)` and
 * `rgba(r, g, b, a)` (what the engine reports for a resolved colour), `#rgb` / `#rgba` /
 * `#rrggbb` / `#rrggbbaa` (what the theme stylesheets are written in, and what a custom theme can
 * put into `body`'s own style), and the `transparent` keyword. Anything else - `''`, `hsl(...)`,
 * `color(srgb ...)`, a `var(...)` that did not resolve - answers `null`, which is what makes
 * `systemBarColors` decline to touch the bars.
 */
function parseColor(text: string): Rgba | null {
    if (typeof text !== 'string') {
        return null;
    }
    const raw: string = text.trim();
    if (raw.length === 0) {
        return null;
    }
    const lower: string = raw.toLowerCase();
    if (lower === 'transparent') {
        return { r: 0, g: 0, b: 0, a: 0 };
    }
    if (lower.startsWith('#')) {
        return parseHexColor(lower);
    }
    if (!lower.startsWith('rgb(') && !lower.startsWith('rgba(')) {
        return null;
    }
    const open: number = lower.indexOf('(');
    const close: number = lower.lastIndexOf(')');
    // The closing bracket has to be the last character: `rgb(36, 0, 0) extra` is not a colour, and a
    // parser that stops at the bracket would accept it and drop the rest of the string.
    if (close < open || close !== lower.length - 1) {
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
    return { r: channels[0], g: channels[1], b: channels[2], a: alpha };
}

/** One hex digit as its value, or -1 when the character is not a hex digit. */
function hexDigit(ch: string): number {
    if (ch >= '0' && ch <= '9') {
        return ch.charCodeAt(0) - 48;
    }
    if (ch >= 'a' && ch <= 'f') {
        return ch.charCodeAt(0) - 87;
    }
    return -1;
}

/**
 * `#rgb`, `#rgba`, `#rrggbb` and `#rrggbbaa` (lowercased by the caller), or `null`.
 *
 * The short forms repeat each digit rather than padding it: `#f0a` is `#ff00aa`, so the high and
 * low nibble of one channel are the same value.
 */
function parseHexColor(lower: string): Rgba | null {
    const body: string = lower.substring(1);
    const digits: number[] = [];
    for (let i: number = 0; i < body.length; i++) {
        const value: number = hexDigit(body.charAt(i));
        if (value < 0) {
            return null;
        }
        digits.push(value);
    }
    if (digits.length === 3 || digits.length === 4) {
        let alpha: number = 1;
        if (digits.length === 4) {
            alpha = (digits[3] * 16 + digits[3]) / 255;
        }
        return {
            r: digits[0] * 16 + digits[0],
            g: digits[1] * 16 + digits[1],
            b: digits[2] * 16 + digits[2],
            a: alpha
        };
    }
    if (digits.length === 6 || digits.length === 8) {
        let alpha: number = 1;
        if (digits.length === 8) {
            alpha = (digits[6] * 16 + digits[7]) / 255;
        }
        return {
            r: digits[0] * 16 + digits[1],
            g: digits[2] * 16 + digits[3],
            b: digits[4] * 16 + digits[5],
            a: alpha
        };
    }
    return null;
}

/**
 * What a colour with an alpha looks like over `base`: the two blended per channel.
 *
 * The bars are painted, not stacked, so a translucent page colour cannot be handed to the window -
 * whatever is behind it there is the shell's own canvas, not the page. `base` is the colour the
 * design implies (see `systemBarColors`), and this is the arithmetic that turns the pair into one
 * opaque colour.
 */
function compositeOver(color: Rgba, base: Rgba): Rgba {
    const keep: number = 1 - color.a;
    return {
        r: Math.round(color.r * color.a + base.r * keep),
        g: Math.round(color.g * color.a + base.g * keep),
        b: Math.round(color.b * color.a + base.b * keep),
        a: 1
    };
}

/** One channel as two hex digits, uppercase: `#RRGGBB` is what the window API documents. */
function hexPair(value: number): string {
    return value < 16 ? '0' + value.toString(16).toUpperCase() : value.toString(16).toUpperCase();
}

/** One colour as `#RRGGBB`. Alpha is dropped: the bars are painted, never stacked. */
function toHex(color: Rgba): string {
    return '#' + hexPair(color.r) + hexPair(color.g) + hexPair(color.b);
}

/**
 * One sRGB channel as WCAG's relative-luminance term: undo the display's gamma, so a mid grey
 * counts as mid and not as 50% of the light output.
 */
function linearChannel(value: number): number {
    const s: number = value / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
}

/**
 * WCAG relative luminance of a colour: 0 for black, 1 for white. The three weights are the
 * standard's, not an average: the eye reads green as most of the brightness and blue as least.
 */
function relativeLuminance(color: Rgba): number {
    return 0.2126 * linearChannel(color.r) + 0.7152 * linearChannel(color.g) + 0.0722 * linearChannel(color.b);
}

/** WCAG contrast ratio between two colours: 1 for the same colour, 21 for black on white. */
function contrastRatio(a: Rgba, b: Rgba): number {
    const la: number = relativeLuminance(a);
    const lb: number = relativeLuminance(b);
    const lighter: number = Math.max(la, lb);
    const darker: number = Math.min(la, lb);
    return (lighter + 0.05) / (darker + 0.05);
}

/**
 * The icons drawn inside a bar of this colour: white or black, whichever contrasts more with it.
 *
 * The two curves cross at a grey of about `#767676` (relative luminance 0.18), where the better of
 * the two is still 4.58:1 - so this comparison clears the task row's 4.5:1 on every background and
 * not only at the ends of the ramp. It is a comparison rather than a cut-off at the 4.5:1 line
 * because the two curves overlap: white clears 4.5:1 up to `#767676` and black from `#757575`, so
 * between the two a single threshold would be wrong for one of them.
 */
function contentColorFor(bar: Rgba): Rgba {
    return contrastRatio(WHITE, bar) >= contrastRatio(BLACK, bar) ? WHITE : BLACK;
}

/**
 * The four properties the window is given, from the two the page resolved - or `null` when the page
 * gave nothing to decide with, in which case the caller must leave the bars exactly as they are.
 *
 * `null` is the fallback on purpose, and it is the whole reason this is a decision rather than a
 * guess: a page whose colours could not be read tells the host nothing about what is behind the
 * bars, and guessing white reproduces the defect on a dark page while guessing black inverts it on
 * a light one. Leaving the bars untouched keeps whatever was already applied - which, on a page
 * that was readable a moment ago, is the right colour.
 */
export function systemBarColors(page: PageColors): SystemBarColors | null {
    if (page === null || page === undefined) {
        return null;
    }
    if (typeof page.background !== 'string') {
        return null;
    }
    const background: Rgba | null = parseColor(page.background);
    if (background === null) {
        return null;
    }
    let bar: Rgba = background;
    if (background.a < 1) {
        // The page has no opaque background of its own, so its text colour is the only evidence
        // left about which way the design goes: light text is only written on a dark page. With
        // neither, there is nothing to decide with.
        const text: Rgba | null = typeof page.text === 'string' ? parseColor(page.text) : null;
        if (text === null) {
            return null;
        }
        const base: Rgba = relativeLuminance(text) >= 0.5 ? BLACK : WHITE;
        bar = compositeOver(background, base);
    }
    const barHex: string = toHex(bar);
    const contentHex: string = toHex(contentColorFor(bar));
    return {
        statusBarColor: barHex,
        navigationBarColor: barHex,
        statusBarContentColor: contentHex,
        navigationBarContentColor: contentHex
    };
}

/**
 * Whether this document may be asked for its theme.
 *
 * The `Web` component starts on `about:blank` (`pages/Index.ets`'s `src`), and that document has no
 * stylesheet at all: its body is transparent and its text colour is the browser default black. With
 * `systemBarColors` that reads as "a light design with no background", which is the opposite of what
 * a dark app should show - measured on the device as a second of WHITE bars on the dark theme
 * (`[SYSTEMBAR] applied bars=#FFFFFF/#000000 page="bg=rgba(0, 0, 0, 0)|fg=rgb(0, 0, 0)"` right after
 * launch, corrected to `#242424` a second later). Colour is evidence only once a real document is
 * loaded, so a blank page is answered with "not yet".
 */
export function isThemedPage(url: string): boolean {
    if (typeof url !== 'string') {
        return false;
    }
    const trimmed: string = url.trim();
    if (trimmed.length === 0) {
        return false;
    }
    return !trimmed.toLowerCase().startsWith('about:');
}

/**
 * The two colours out of the answer `Insets.ets` gets back from the page - `bg=rgb(...)|fg=rgb(...)`
 * - or `null` when the answer does not carry them (no `document.body`, a page that has not parsed,
 * a bridge that answered something else).
 *
 * Plain marker splitting, not `JSON.parse`: the bridge hands a string result back JSON-quoted
 * (`"bg=...|fg=..."`), and a colour never contains either marker, so the surrounding quotes and any
 * escaping fall away with the trim.
 */
export function pageColorsFromAnswer(answer: string): PageColors | null {
    if (typeof answer !== 'string') {
        return null;
    }
    const at: number = answer.indexOf(BACKGROUND_MARKER);
    const split: number = answer.indexOf(TEXT_MARKER);
    if (at < 0 || split < 0 || split < at) {
        return null;
    }
    const background: string = stripQuotes(answer.substring(at + BACKGROUND_MARKER.length, split).trim());
    const text: string = stripQuotes(answer.substring(split + TEXT_MARKER.length).trim());
    if (background.length === 0) {
        return null;
    }
    return { background: background, text: text };
}

/**
 * A value without the quotes the bridge wrapped it in. The whole answer is quoted once, so only the
 * two ENDS can carry one - the colour between them never does - and one pair is all that is removed,
 * so an answer that was not quoted is handed back unchanged.
 */
function stripQuotes(value: string): string {
    let out: string = value;
    if (out.startsWith('"') || out.startsWith('\'')) {
        out = out.substring(1);
    }
    if (out.endsWith('"') || out.endsWith('\'')) {
        out = out.substring(0, out.length - 1);
    }
    return out.trim();
}
