// Case T-40 - the two system bars follow the page's own theme.
//
// What this case is for. HarmonyOS paints the status bar and the bottom gesture strip from the
// window's `SystemBarProperties`, which the page cannot reach: the page's dark theme repaints the
// page and nothing else, so on a dark theme the bars stayed light with dark icons (the user's
// report). The host now reads the two colours the page actually resolves - `body`'s
// `background-color` and `color`, which `stylesheets/style.css` binds to `--main-background-color`
// and `--main-text-color`, so they are `rgb(255, 255, 255)` / `rgb(36, 36, 36)` for the two Next
// themes - and pushes them into the window.
//
// The three things this case pins, in the task row's own numbering:
//
//  - DoD 1: the pure decision. `systemBarColors({ background, text })` answers the bar background
//    from the page's background and the icon colour by luminance, with a contrast ratio of at least
//    4.5:1 against the bar it sits on. Illegal input has a defined fallback, and that fallback is
//    "leave the bars alone" rather than a guess.
//  - DoD 2: the host really reads the page and really calls `setWindowSystemBarProperties`, through
//    the pure module rather than through a second copy of the rule.
//  - DoD 3: a theme swapped while the app runs is followed without reloading the page.
//
// It imports the app's pure-logic source directly (no `@ohos.*`), which is why `qa/run-all.ps1`
// can run it on Node.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, '..', '..');
const systemBarsTsPath = join(repoRoot, 'entry', 'src', 'main', 'ets', 'core', 'system-bars.ts');
const insetsEtsPath = join(repoRoot, 'entry', 'src', 'main', 'ets', 'host', 'Insets.ets');

/**
 * Loads the pure module by path, so a missing file fails the cases that need it with a sentence
 * about the missing behaviour instead of a module-resolution stack.
 */
async function loadSystemBars() {
    assert.ok(existsSync(systemBarsTsPath), 'the system-bars module is missing: ' + systemBarsTsPath);
    return await import(pathToFileURL(systemBarsTsPath).href);
}

// ---------------------------------------------------------------------------
// DoD 1 - the bar background is the page's background
//
// The two themes this app ships, as the page resolves them: `theme-next-light.css` says
// `--main-background-color: white`, `theme-next-dark.css` says `#242424`, and `body` carries both
// (`stylesheets/style.css`). These are the numbers a device reports, not invented ones.
// ---------------------------------------------------------------------------

test('DoD 1: a dark page paints both bars with its own background and puts white icons on them', async () => {
    const { systemBarColors } = await loadSystemBars();
    assert.equal(typeof systemBarColors, 'function', 'system-bars.ts must export systemBarColors');

    const colors = systemBarColors({ background: 'rgb(36, 36, 36)', text: 'rgb(204, 204, 204)' });

    // `theme-next-dark.css`: --main-background-color: #242424; --main-text-color: #ccc.
    assert.equal(colors.statusBarColor, '#242424', 'the status bar takes the page background');
    assert.equal(colors.navigationBarColor, '#242424', 'the gesture strip takes the same background');
    assert.equal(colors.statusBarContentColor, '#FFFFFF', 'dark bar, so its icons must be white');
    assert.equal(colors.navigationBarContentColor, '#FFFFFF',
        'both bars carry the same content colour: they are painted the same colour');
});

test('DoD 1: a light page paints white bars with black icons, so the icons stay readable', async () => {
    const { systemBarColors } = await loadSystemBars();

    // `theme-next-light.css`: --main-background-color: white; --main-text-color: black.
    const colors = systemBarColors({ background: 'rgb(255, 255, 255)', text: 'rgb(0, 0, 0)' });

    assert.equal(colors.statusBarColor, '#FFFFFF', 'a light page gives light bars');
    assert.equal(colors.navigationBarColor, '#FFFFFF');
    assert.equal(colors.statusBarContentColor, '#000000',
        'white icons on a white bar are invisible: the icons follow the background, not the theme name');
    assert.equal(colors.navigationBarContentColor, '#000000');
});

// ---------------------------------------------------------------------------
// DoD 1 - the boundary: every background, not just the two ends
//
// The decision is a contrast ratio, so it has to hold for a grey ramp and not only for `#000` and
// `#fff`. The ratio below is computed here, independently of the module, so a wrong luminance
// formula in the module cannot agree with a copy of itself in the case.
// ---------------------------------------------------------------------------

/** WCAG relative luminance of one `#RRGGBB`-free channel value, 0-255. */
function linear(channel) {
    const s = channel / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
}

/** WCAG contrast ratio between two `#RRGGBB` colours. */
function contrast(a, b) {
    const luminance = (hex) => {
        const n = Number.parseInt(hex.substring(1), 16);
        return 0.2126 * linear((n >> 16) & 0xff) + 0.7152 * linear((n >> 8) & 0xff) + 0.0722 * linear(n & 0xff);
    };
    const la = luminance(a);
    const lb = luminance(b);
    const lighter = Math.max(la, lb);
    const darker = Math.min(la, lb);
    return (lighter + 0.05) / (darker + 0.05);
}

test('DoD 1: across the whole grey ramp the icon colour keeps at least 4.5:1 against its bar', async () => {
    const { systemBarColors } = await loadSystemBars();

    const failures = [];
    for (let value = 0; value <= 255; value++) {
        const page = 'rgb(' + value + ', ' + value + ', ' + value + ')';
        const colors = systemBarColors({ background: page, text: 'rgb(128, 128, 128)' });
        const ratio = contrast(colors.statusBarContentColor, colors.statusBarColor);

        if (colors.statusBarContentColor !== '#FFFFFF' && colors.statusBarContentColor !== '#000000') {
            failures.push(page + ' -> content ' + colors.statusBarContentColor + ' is neither white nor black');
        } else if (ratio < 4.5) {
            failures.push(page + ' -> ' + colors.statusBarContentColor + ' only reaches ' + ratio.toFixed(2) + ':1');
        }
        // The sweep also pins the crossover: whichever of the two wins is the one the bar takes.
        const whiteRatio = contrast('#FFFFFF', colors.statusBarColor);
        const blackRatio = contrast('#000000', colors.statusBarColor);
        const better = whiteRatio >= blackRatio ? '#FFFFFF' : '#000000';
        if (colors.statusBarContentColor !== better) {
            failures.push(page + ' -> took ' + colors.statusBarContentColor + ' though ' + better + ' is better');
        }
    }

    assert.deepEqual(failures, [], 'the icon colour must clear 4.5:1 on every background: ' + failures.join(' | '));
});

// ---------------------------------------------------------------------------
// DoD 1 - the spellings a computed colour can take, and what illegal input falls back to
//
// `getComputedStyle` normally answers `rgb(...)`/`rgba(...)`, but the same two colours are written
// as hex in the stylesheets and a custom theme can put either through `body`. A parser that only
// understands one spelling would silently leave the bars alone on the other - which looks exactly
// like the defect this task fixes.
// ---------------------------------------------------------------------------

test('DoD 1: hex and rgba spellings of the same colour answer the same four values', async () => {
    const { systemBarColors } = await loadSystemBars();

    const hex = systemBarColors({ background: '#242424', text: '#ccc' });
    assert.equal(hex.statusBarColor, '#242424', 'a hex background must be understood like an rgb() one');
    assert.equal(hex.statusBarContentColor, '#FFFFFF');

    const short = systemBarColors({ background: '#FFF', text: '#000' });
    assert.equal(short.statusBarColor, '#FFFFFF', '#FFF is #FFFFFF');
    assert.equal(short.statusBarContentColor, '#000000');

    const alphaOne = systemBarColors({ background: 'rgba(36, 36, 36, 1)', text: 'rgb(204, 204, 204)' });
    assert.equal(alphaOne.statusBarColor, '#242424', 'an alpha of 1 is an opaque colour');
    assert.equal(alphaOne.statusBarContentColor, '#FFFFFF');

    // Letter case is not part of a colour's identity, and neither is the space after a comma.
    const messy = systemBarColors({ background: 'RGB(36,36,36)', text: 'rgb( 204 , 204 , 204 )' });
    assert.equal(messy.statusBarColor, '#242424');
});

test('DoD 1: a page with no background of its own takes its scheme from the text colour', async () => {
    const { systemBarColors } = await loadSystemBars();

    // `body` can be left transparent by a custom theme. What shows through is the shell's own
    // canvas, so the page's background colour says nothing; its TEXT colour is the evidence that
    // remains - light text is only ever written on a dark page.
    const dark = systemBarColors({ background: 'rgba(0, 0, 0, 0)', text: 'rgb(204, 204, 204)' });
    assert.equal(dark.statusBarColor, '#000000', 'light text means a dark design, so dark bars');
    assert.equal(dark.statusBarContentColor, '#FFFFFF');

    const light = systemBarColors({ background: 'transparent', text: 'rgb(0, 0, 0)' });
    assert.equal(light.statusBarColor, '#FFFFFF', 'dark text means a light design, so light bars');
    assert.equal(light.statusBarContentColor, '#000000');

    // Half-transparent black over a light design is a mid grey: the bars are painted, so the
    // alpha is resolved here rather than handed to a system that would stack it on its own canvas.
    const half = systemBarColors({ background: 'rgba(0, 0, 0, 0.5)', text: 'rgb(0, 0, 0)' });
    assert.equal(half.statusBarColor, '#808080', 'half black over white is #808080');
    assert.equal(half.statusBarContentColor, '#000000', 'the better of white and black on #808080 is black');
});

test('DoD 1: illegal input leaves the bars exactly as they are instead of guessing a colour', async () => {
    const { systemBarColors } = await loadSystemBars();

    const broken = [
        '',
        '   ',
        'not-a-color',
        'rgb()',
        'rgb(1, 2)',
        'rgb(300, 0, 0)',
        'hsl(0, 0%, 50%)',
        'color(srgb 0.1 0.1 0.1)',
        '#12345'
    ];
    for (const background of broken) {
        assert.equal(systemBarColors({ background: background, text: 'rgb(204, 204, 204)' }), null,
            'background ' + JSON.stringify(background) + ' is not a colour: the bars must not be repainted');
    }

    // A transparent background with nothing to read the scheme from is the same case: the two
    // halves of the decision were both unreadable, so there is no colour to choose.
    assert.equal(systemBarColors({ background: 'rgba(0, 0, 0, 0)', text: 'not-a-color' }), null,
        'with no background and no text colour there is no evidence at all');
    assert.equal(systemBarColors(null), null, 'no page answer at all is not a colour either');
});

test('DoD 1: a channel carrying trailing rubbish is not a number', async () => {
    const { systemBarColors } = await loadSystemBars();

    // `Number.parseFloat` stops at the first character it cannot use, so it reads `36abc` as 36 and
    // `0.5xyz` as 0.5 - a string that is not a colour would then be accepted and the bars painted
    // from a number nobody wrote. The whole channel token has to be a number.
    const rubbish = [
        'rgb(36abc, 0, 0)',
        'rgb(0, 36abc, 0)',
        'rgb(0, 0, 36abc)',
        'rgb(36, 0, 0) extra',
        'rgba(36, 0, 0, 0.5xyz)',
        'rgb(0x24, 0, 0)'
    ];
    for (const background of rubbish) {
        assert.equal(systemBarColors({ background: background, text: 'rgb(204, 204, 204)' }), null,
            JSON.stringify(background) + ' is not a colour the page can report');
    }

    // And the four clean shapes still parse, so the stricter reading did not narrow the real input.
    for (const fine of ['rgb(36, 36, 36)', 'rgb(36,36,36)', 'rgba(36, 36, 36, 1)', 'rgb( 36 , 36 , 36 )']) {
        assert.equal(systemBarColors({ background: fine, text: 'rgb(204, 204, 204)' }).statusBarColor, '#242424',
            JSON.stringify(fine) + ' is a colour, and must still be read');
    }
});

// ---------------------------------------------------------------------------
// DoD 1 - the bridge's answer, split back into the two colours
//
// `Insets.ets` runs one script and gets one string back. The ArkWeb bridge JSON-quotes a string
// result (`"bg=...|fg=..."`), which is why the split is on plain markers rather than `JSON.parse`:
// one parse of a quoted string yields a string, and the second is the one that would have to be
// remembered.
// ---------------------------------------------------------------------------

test('DoD 1: the page answer is split into its two colours, quoted or not', async () => {
    const { pageColorsFromAnswer, systemBarColors } = await loadSystemBars();
    assert.equal(typeof pageColorsFromAnswer, 'function', 'system-bars.ts must export pageColorsFromAnswer');

    const plain = pageColorsFromAnswer('bg=rgb(36, 36, 36)|fg=rgb(204, 204, 204)');
    assert.deepEqual(plain, { background: 'rgb(36, 36, 36)', text: 'rgb(204, 204, 204)' },
        'the two colours come back apart, without their markers');

    // The quoting the ArkWeb bridge adds, and a quoted answer with an escaped quote inside it.
    assert.deepEqual(pageColorsFromAnswer('"bg=rgba(0, 0, 0, 0)|fg=rgb(0, 0, 0)"'),
        { background: 'rgba(0, 0, 0, 0)', text: 'rgb(0, 0, 0)' },
        'the bridge hands a string result back JSON-quoted, and the quotes are not part of the colour');

    // The two halves are worth reading together: an answer straight through the decision.
    assert.deepEqual(systemBarColors(plain),
        {
            statusBarColor: '#242424',
            navigationBarColor: '#242424',
            statusBarContentColor: '#FFFFFF',
            navigationBarContentColor: '#FFFFFF'
        },
        'the answer the page gives for the dark theme becomes the dark theme\'s bars');

    for (const absent of ['', 'bg=|fg=', 'fg=rgb(0, 0, 0)|bg=rgb(0, 0, 0)', 'something else entirely', null]) {
        assert.equal(pageColorsFromAnswer(absent), null,
            'answer ' + JSON.stringify(absent) + ' does not carry a background colour');
    }
});

// ---------------------------------------------------------------------------
// DoD 1 - which page the answer may be taken from
//
// Measured on the device: the read runs from the moment the window is attached, so the first
// document it can ask is the `Web` component's own starting page (`about:blank`, `Index.ets`'s
// `src`). That document has no stylesheet: its body is transparent and its text colour is the
// browser default black, so the decision would paint WHITE bars with black icons on a dark app for
// the second before the product page finishes loading. Colour is only evidence once the page that
// carries the theme has loaded, which is what this predicate says.
// ---------------------------------------------------------------------------

test('DoD 1: only a loaded page may be asked for its theme', async () => {
    const { isThemedPage } = await loadSystemBars();
    assert.equal(typeof isThemedPage, 'function', 'system-bars.ts must export isThemedPage');

    assert.equal(isThemedPage('http://127.0.0.1:19281/index.html?mobile'), true,
        'the product page is served over loopback http, and that is where the theme lives');
    assert.equal(isThemedPage('https://notes.example.test/app'), true, 'any real document qualifies');

    for (const blank of ['', '   ', 'about:blank', 'about:srcdoc']) {
        assert.equal(isThemedPage(blank), false,
            JSON.stringify(blank) + ' carries no theme: its body is transparent and its text colour is ' +
            'the browser default, which is the opposite of evidence about the user\'s theme');
    }
});


// ---------------------------------------------------------------------------
// DoD 2 - the host applies the decision
//
// The host is an ArkTS file that cannot be run here (no on-device test module, `qa/gaps.md` G1), so
// what is checked is what a reader would check: the three steps of the wiring exist, and the rule is
// the one in `core/system-bars.ts` rather than a second copy of itself living in the shell.
// ---------------------------------------------------------------------------

/** `Insets.ets` as text: the only way to reach an ArkTS class from Node. */
function insetsSource() {
    assert.ok(existsSync(insetsEtsPath), 'the host insets writer is missing: ' + insetsEtsPath);
    return readFileSync(insetsEtsPath, 'utf8');
}

test('DoD 2: the host reads body\'s background and text colour, and decides through the pure module', () => {
    const source = insetsSource();

    // Read: the two computed colours, off `body` - the element `stylesheets/style.css` gives
    // `background-color: var(--main-background-color)` and `color: var(--main-text-color)`.
    // Narrowed to the system-bar script's own return line on purpose: this file also holds
    // `KEYBOARD_SCRIPT`, which reads `getComputedStyle(body)` too, so the loose pattern would pass
    // even if the colour read had been deleted.
    assert.match(source, /return "bg=" \+ cs\.backgroundColor/,
        'the host must read the computed style of body, which is the element the theme paints');
    assert.match(source, /backgroundColor/, 'the page background is what the bars take');
    assert.match(source, /\.color\b/, 'the page text colour is what decides the fallback scheme');

    // Decide: the module, not a copy. A second implementation in the shell would be a rule nobody
    // tests - the unit cases only reach `core/system-bars.ts`.
    assert.match(source, /from '\.\.\/core\/system-bars'/,
        'Insets.ets must import the decision from core/system-bars.ts');
    assert.match(source, /pageColorsFromAnswer\(/, 'the host must split the page answer with the tested parser');
    assert.match(source, /systemBarColors\(/, 'the host must decide the colours with the tested function');

    // And it must not ask a document that has no theme yet: `about:blank` is what the component
    // starts on, and reading it is what painted white bars for a second on the dark theme.
    assert.match(source, /isThemedPage\(/,
        'the host must gate the read on a loaded page (isThemedPage), or the blank start page is ' +
        'decided as a light theme');

    // The URL is committed before the stylesheets are applied, and this app appends its theme
    // stylesheet to `head` from its boot code - a link added after the document reported `complete`
    // is still not applied. Measured on the device: a read taken in that window answered
    // `bg=rgba(0, 0, 0, 0)|fg=rgb(0, 0, 0)` and painted white bars on the dark app for about a
    // second. So the script must decline until the theme stylesheet has declared itself.
    assert.match(source, /--theme-style/,
        'the read must wait for the theme stylesheet, which is what declares --theme-style ' +
        '(all four built-in themes do: theme-light, theme-dark, theme-next-light, theme-next-dark)');
});

test('DoD 2: the host hands those four colours to the window', () => {
    const source = insetsSource();

    assert.match(source, /setWindowSystemBarProperties\(/,
        'the bars only change if the host calls the window API: nothing else in the app does');

    // All four, spelled the way `window.SystemBarProperties` spells them. A name with a typo is a
    // property the platform ignores, and the bar simply keeps its old colour.
    for (const property of [
        'statusBarColor',
        'navigationBarColor',
        'statusBarContentColor',
        'navigationBarContentColor'
    ]) {
        const assignments = source.match(new RegExp(property + ':', 'g')) || [];
        assert.ok(assignments.length >= 1,
            'the window properties object must carry ' + property + ', or that bar is left untouched');
    }
});

test('DoD 2: the strip under the page is painted too, not left in the window\'s default colour', () => {
    const source = insetsSource();
    // Measured on the device (evidence `T-40-system-bars.md`): with gesture navigation the app's
    // window covers the gesture strip - `uitest dumpLayout` reports the root bounds as
    // `[0,126][1320,2232]` on a 2232 px tall screen - so there is no three-button navigation bar for
    // `navigationBarColor` to paint, and the strip shows whatever is behind the app's own content.
    // That is the window's background colour, which is what makes the strip follow the page.
    assert.match(source, /setWindowBackgroundColor\(colors\.(statusBarColor|navigationBarColor)\)/,
        'the gesture strip shows the window background, so it must be the colour the page decided - ' +
        'not a literal, and not the platform default');
});

// ---------------------------------------------------------------------------
// DoD 3 - a theme swapped while the app runs is followed, without reloading the page
//
// The page cannot push this: the one channel it can call (`__triliumHost.httpRequest`) is the
// network transport, and a second proxy method is a contract change on `Index.ets`, which this task
// does not own. So the shell re-reads on a timer, and this case pins the timer's existence and its
// bound rather than a particular implementation of it.
// ---------------------------------------------------------------------------

test('DoD 3: the host re-reads the page while the app runs, on a timer that is neither dead nor busy', () => {
    const source = insetsSource();

    assert.match(source, /setInterval\(/,
        'a theme change does not reload the page, so nothing but a re-read can notice it');

    const declared = source.match(/SYSTEM_BAR[_A-Z]*POLL_MS[^=]*=\s*(\d+)/);
    assert.ok(declared, 'the re-read period must be a named constant, so its cost is visible where it is chosen');
    const periodMs = Number.parseInt(declared[1], 10);
    assert.ok(periodMs >= 250,
        'a re-read every ' + periodMs + 'ms costs a cross-thread call each time; the cheapest correct answer ' +
        'is not a busy loop');
    assert.ok(periodMs <= 5000,
        'a re-read every ' + periodMs + 'ms leaves the bars wrong for too long after the user picks a theme');

    // The same read must also run on the moments the shell already acts on - a finished page load
    // and an avoid-area change - so the bars are right before the first tick and after a rotation.
    assert.ok((source.match(/syncSystemBars\(/g) || []).length >= 3,
        'the bars are read from the timer AND from apply()/page-end, not from the timer alone');
});

// ---------------------------------------------------------------------------
// DoD 5 - the two features stay in their own lanes
// ---------------------------------------------------------------------------

test('DoD 5: the safe-area and back-key wiring T-06 built is still there, untouched', () => {
    const source = insetsSource();

    // The safe-area side: the four variables, the script that writes them, and the two moments it
    // runs at. T-06's own case pins the names and the numbers; this one only refuses a change that
    // removes the wiring while adding the bars.
    assert.match(source, /toCssVars\(/, 'the safe-area variables must still be produced by core/insets.ts');
    assert.match(source, /\.setProperty\(/, 'and still written into the page');
    assert.match(source, /avoidAreaChange/, 'a rotation still re-applies the insets');
    assert.match(source, /keyboardHeightChange/, 'the keyboard measurement is still wired');

    // The bars are not allowed to become a second writer of the safe-area variables: that would put
    // the two features in each other's lane, and T-06's case measures exactly those four names.
    const barsScript = source.match(/SYSTEM_BAR_SCRIPT[\s\S]*?;$/m);
    if (barsScript) {
        assert.equal(barsScript[0].includes('setProperty'), false,
            'the system-bar read is a read: it must not write a custom property into the page');
    }
});

// ---------------------------------------------------------------------------
// DoD 2 - two failure paths the review named (this case was written after a review finding, and it
// exists to keep the shape those findings asked for)
// ---------------------------------------------------------------------------

test('DoD 2: the busy flag is released in finally, so one bad read cannot stop the watch', () => {
    const source = insetsSource();

    // `syncSystemBars` has three early `return`s (no controller, no window, no page colours, key
    // unchanged). A reset written after the try/catch block is skipped by every one of them, and the
    // flag then stays true for the rest of the launch: the timer keeps firing and every tick returns
    // at once. That is the defect the review named, so the reset is pinned to the `finally` block.
    assert.match(source, /finally\s*\{[\s\S]{0,300}?systemBarBusy = false/,
        'the busy flag must be reset in a finally block, or the first unreadable page stops the watch');

    // And it is the `finally` that follows the `catch`, not the word inside the comment that explains
    // it: the reset has to come after `} finally`, which itself comes after the last `} catch`.
    const resetAt = source.indexOf('systemBarBusy = false');
    const catchAt = source.lastIndexOf('} catch', resetAt);
    const finallyAt = source.indexOf('} finally', catchAt);
    assert.ok(catchAt >= 0 && finallyAt > catchAt && finallyAt < resetAt,
        'systemBarBusy = false must sit inside the `} finally {` block that follows the `} catch`');
});

test('DoD 2: the colours count as applied only after both window calls went through', () => {
    const source = insetsSource();

    // `setWindowSystemBarProperties` returns a promise and `setWindowBackgroundColor` throws instead
    // (SDK: `setWindowBackgroundColor(color): void`, `@throws 1300002`). Both failures must land in
    // the same catch, and neither may leave the key updated: the accepted colour would then never be
    // re-sent, and the strip would stay wrong until the user picked another theme.
    //
    // The two needles are the CALL SITES, `await win.<name>(`. The bare name also appears in this
    // file's own comments - `setWindowBackgroundColor(color): void` explains the SDK signature above
    // the call - and a needle that matches a comment makes this case green for the wrong reason: with
    // the call moved after the key update, the comment still sits before it.
    const bars = source.indexOf('await win.setWindowSystemBarProperties(');
    const background = source.indexOf('await win.setWindowBackgroundColor(');
    const accepted = source.indexOf('this.systemBarKey = key');

    assert.ok(bars >= 0, 'the four properties must be handed to the window');
    assert.ok(background >= 0, 'the strip must be painted as well');
    assert.ok(accepted >= 0, 'the applied colours must be remembered, or every tick re-sends them');

    // The key update is the last of the three, so a throw or a rejection above it costs one tick.
    assert.ok(bars < accepted, 'the key may only be updated after setWindowSystemBarProperties returned');
    assert.ok(background < accepted, 'the key may only be updated after setWindowBackgroundColor returned');

    // And the two calls are awaited, so a promise-returning overload on a later SDK would still
    // settle inside the try that guards the key.
    assert.match(source, /await win\.setWindowSystemBarProperties\(/,
        'both window calls must be awaited inside the try, so their failure skips the key update');
    assert.match(source, /await win\.setWindowBackgroundColor\(/,
        'both window calls must be awaited inside the try, so their failure skips the key update');
});
