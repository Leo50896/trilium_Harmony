// Case T-02 - the cold start is one colour, from one resource, in light and in dark.
//
// What this case is for. A cold start is three surfaces in a row: the system start window, the ArkUI
// page with an empty `Web`, and the page the loopback server serves. Only the first of them had a
// colour - `pages/Index.ets`'s `Column` had no background at all, so the `Web` component's own
// default canvas (white) was what the user watched for the ~724 ms between `loadContent ok` and the
// real page (`<job folder>/T-01-boot.md` section 4, measured on the device). Dark start window, then
// white, then the dark app.
//
// What the shell does instead (task T-02, ADR 0001 "route 1 - the resource is the single source of
// truth"): the colour lives in ONE resource. `AppScope/resources/base/element/color.json` holds the
// light value, `AppScope/resources/dark/element/color.json` the dark one, under the same name. The
// page paints both its `Column` and its `Web` with `$r('app.color.<name>')`, so the platform resolves
// the light/dark branch and no ArkTS file carries a background hex at all. `EntryAbility.ets` resolves
// the SAME resource with `getColorSync($r(...))`, turns the platform's number into `#RRGGBB`, and
// feeds that to `systemBarColors`; it keeps one named fallback equal to the light value for the case
// where the resource cannot be read.
//
// Why the assertion is "same resource NAME" and not "same colour": Node cannot resolve a HarmonyOS
// resource - there is no resource manager in this process (qa/gaps.md G1) - so this case can read the
// two JSON files but not what the platform does with them. What it CAN pin is the shape that makes
// drift impossible: one name, used by the page and by the ability, declared in exactly those two
// files, with the dark value appearing in no ArkTS source anywhere. A second hard-coded background
// hex is then not "unlikely" - there is nowhere left to put one.
//
// The device half of this task (DoD 3: no white frame between the icon and the first page frame, dark
// and light) cannot be judged from here and is not pretended to be: the `Web` component's own canvas
// may still paint white over the component background, and only a screen recording or a run of
// screenshots can say otherwise.
//
// The ArkTS side cannot be executed here either (no on-device test module, qa/gaps.md G1), so the
// wiring is checked the way a reader checks it - the call sites exist, and they point at one name.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, '..', '..');
const etsRoot = join(repoRoot, 'entry', 'src', 'main', 'ets');
const indexEtsPath = join(etsRoot, 'pages', 'Index.ets');
const entryAbilityPath = join(etsRoot, 'entryability', 'EntryAbility.ets');
const baseColorsPath = join(repoRoot, 'AppScope', 'resources', 'base', 'element', 'color.json');
const darkColorsPath = join(repoRoot, 'AppScope', 'resources', 'dark', 'element', 'color.json');

/** One `#RRGGBB` colour, the only spelling the window API and the resource both understand. */
const HEX_COLOR = /^#[0-9a-fA-F]{6}$/;

/** `$r('app.color.<name>')`, the one way a page reads an app-level resource. */
const APP_COLOR_REFERENCE = /\.backgroundColor\(\$r\('app\.color\.([A-Za-z0-9_]+)'\)\)/g;

/** A file's text, or a failure that names the missing file instead of a resolver stack. */
function readText(path, what) {
    assert.ok(existsSync(path), what + ' is missing: ' + path);
    return readFileSync(path, 'utf8');
}

/** One resource file as a name-to-value map; a file with no `color` array is an empty map. */
function colorValues(path, what) {
    const parsed = JSON.parse(readText(path, what));
    const values = new Map();
    for (const entry of parsed.color || []) {
        values.set(entry.name, entry.value);
    }
    return values;
}

/**
 * The single app colour resource a source file names, or a failure saying how many it found.
 *
 * Exactly one is the point: two names in one file is the drift this task exists to prevent - the page
 * would follow a resource the ability does not know about, and the two would part company without
 * anything failing.
 */
function oneResourceName(source, what) {
    const names = new Set();
    for (const match of source.matchAll(/\$r\('app\.color\.([A-Za-z0-9_]+)'\)/g)) {
        names.add(match[1]);
    }
    assert.equal(names.size, 1, what + ' must name exactly one app colour resource, and it names ' +
        names.size + (names.size === 0 ? ' (none)' : ': ' + [...names].join(', ')));
    return [...names][0];
}

/**
 * WCAG relative luminance of one `#RRGGBB` colour: 0 for black, 1 for white.
 *
 * It is here so "the light branch is a light colour and the dark branch is a dark one" is a checked
 * fact about the real values in the resource files, not a promise in a comment. The same curve is in
 * `core/system-bars.ts`; that module does not export it, and a test that reaches into a private
 * helper would fail when the helper moves for reasons that have nothing to do with this case.
 */
function luminance(hex) {
    const channel = (at) => {
        const value = Number.parseInt(hex.substring(at, at + 2), 16) / 255;
        return value <= 0.03928 ? value / 12.92 : Math.pow((value + 0.055) / 1.055, 2.4);
    };
    return 0.2126 * channel(1) + 0.7152 * channel(3) + 0.0722 * channel(5);
}

/**
 * One function's or method's body, by brace matching from its signature.
 *
 * Scoping an assertion to the body keeps it from being satisfied by a mention in a comment or by the
 * same call in another method - the mistake task T-40's review found in its own ordering case.
 */
function bodyOf(source, signature) {
    const start = source.indexOf(signature);
    assert.ok(start >= 0, 'the source must still carry ' + signature);
    const open = source.indexOf('{', start + signature.length);
    assert.ok(open >= 0, 'no body found for ' + signature);
    let depth = 0;
    for (let i = open; i < source.length; i++) {
        const ch = source.charAt(i);
        if (ch === '{') {
            depth++;
        } else if (ch === '}') {
            depth--;
            if (depth === 0) {
                return source.substring(open, i + 1);
            }
        }
    }
    return assert.fail('unbalanced braces after ' + signature);
}

/**
 * A source file with its comments taken out.
 *
 * Every scan below is about CODE - a hex in a doc comment is documentation, not a colour the device
 * paints with - and a case that counted one would fail on a later reader's good comment. Whole-line
 * `//` comments and block comments go; a trailing `//` after code stays, and no URL appears on the
 * lines this case reads, so a `http://` inside a string is never mistaken for a comment.
 */
function codeOnly(source) {
    return source
        .replace(/\/\*[\s\S]*?\*\//g, '')
        .replace(/^[ \t]*\/\/.*$/gm, '');
}

/** Every `.ets` and `.ts` file under `dir`, in a stable order. */
function arkTsFiles(dir) {
    const found = [];
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const path = join(dir, entry.name);
        if (entry.isDirectory()) {
            found.push(...arkTsFiles(path));
        } else if (/\.(ets|ts)$/.test(entry.name)) {
            found.push(path);
        }
    }
    return found.sort();
}

// ---------------------------------------------------------------------------
// DoD 1 - the empty Web is no longer the platform's white
//
// This is the defect itself. Before the page paints, the only thing on screen is the `Web`
// component; before this task it had no background of its own, so the engine's default canvas (white)
// was what the user saw. Two surfaces have to carry the colour, not one: the `Column` is what shows
// while the component is being created, and the `Web` is the canvas after that. The device run
// (DoD 3) is what says whether the engine honours it - this case says the page asks for it, and asks
// with the resource rather than with a colour of its own.
// ---------------------------------------------------------------------------

test('DoD 1: the page paints its Web and its Column with the app colour resource', () => {
    const source = readText(indexEtsPath, 'the only page');
    const build = bodyOf(source, 'build()');

    const calls = [...build.matchAll(APP_COLOR_REFERENCE)];
    const webAt = build.indexOf('Web({');
    const weightAt = build.indexOf('.layoutWeight(1)');
    assert.ok(webAt >= 0, 'the page still builds a Web component');
    assert.ok(weightAt > webAt, 'the Web chain still ends before the container is closed');

    assert.equal(calls.length, 2,
        'the Web component and the Column around it must both carry the app colour (found ' +
        calls.length + '), or one of the two surfaces is left with the platform default');
    assert.ok(calls[0].index < weightAt,
        'the first call must sit in the Web chain (before .layoutWeight(1)), because that chain is ' +
        'the canvas the user watches while the page loads');
    assert.ok(calls[1].index > weightAt,
        'the second call must sit on the Column, after the Web chain, because the container shows ' +
        'while the component is still being created');
    assert.equal(calls[0][1], calls[1][1],
        'both surfaces take the same resource name, not two names that happen to look alike');
});

// ---------------------------------------------------------------------------
// DoD 1 - one origin, by name, and it is the resource the start window is painted with
//
// The start window is painted by the system from `module.json5`'s `$color:start_window_background`,
// which can only be a resource - that is the constraint ADR 0001 starts from. So "the same source"
// means: the page and the ability name the same resource, that name is declared in the base file (the
// light branch) and in the dark file, and the `app.` prefix says it is the app-level resource the
// start window already uses rather than some module-local copy.
// ---------------------------------------------------------------------------

test('DoD 1: the page and the ability name one resource, declared in base and in dark', () => {
    const pageName = oneResourceName(readText(indexEtsPath, 'the only page'), 'pages/Index.ets');
    const abilityName = oneResourceName(readText(entryAbilityPath, 'the ability'), 'EntryAbility.ets');
    assert.equal(abilityName, pageName,
        'the page and the ability must resolve the same resource: ' + pageName + ' vs ' + abilityName +
        ' is two sources, and the start window can only follow one of them');

    const light = colorValues(baseColorsPath, 'the base colour resource');
    const dark = colorValues(darkColorsPath, 'the dark colour resource');
    assert.ok(light.has(pageName),
        'AppScope base must declare ' + pageName + ' (the light value): ' + [...light.keys()].join(', '));
    assert.ok(dark.has(pageName),
        'AppScope dark must declare the same name ' + pageName + ', or a dark system falls back to ' +
        'the light value and the start window is light on a dark phone: ' + [...dark.keys()].join(', '));
});

// ---------------------------------------------------------------------------
// DoD 1 - no second background hex anywhere in ArkTS
//
// The task row forbids "two hard-coded hexes that happen to match". The stronger claim route 1 buys
// is that ArkTS carries none: the page has no colour literal at all, the ability's only literal is a
// fallback equal to the light value (plus the pre-existing icon colour, which is not a background),
// and the DARK value appears in no source file - it lives in the resource and nowhere else. That last
// one is what makes a later "just write it here for a moment" impossible rather than merely unlikely.
// ---------------------------------------------------------------------------

test('DoD 1: no ArkTS file carries a second background hex', () => {
    const page = readText(indexEtsPath, 'the only page');
    const pageHexes = codeOnly(page).match(/#[0-9a-fA-F]{3,8}\b/g) || [];
    assert.deepEqual(pageHexes, [],
        'the page must take its colour from the resource, so it may carry no colour literal at all');

    const ability = codeOnly(readText(entryAbilityPath, 'the ability'));
    const name = oneResourceName(ability, 'EntryAbility.ets');
    const lightValue = colorValues(baseColorsPath, 'the base colour resource').get(name);
    const darkValue = colorValues(darkColorsPath, 'the dark colour resource').get(name);
    assert.match(lightValue, HEX_COLOR, 'the base value must be one #RRGGBB colour');
    assert.match(darkValue, HEX_COLOR, 'the dark value must be one #RRGGBB colour');

    // The fallback is the light value and it is named, so a reader can find it.
    assert.match(ability, new RegExp("const START_WINDOW_BACKGROUND: string = '" + lightValue + "'"),
        'the named fallback must be the light (base) value ' + lightValue +
        ', because that is the colour a failed read lands on');

    // Every hex literal in the ability is either that fallback or the requested icon colour.
    const icon = ability.match(/const START_WINDOW_ICON_COLOR: string = '(#[0-9a-fA-F]{6})'/);
    assert.ok(icon, 'the requested icon colour must stay a named constant');
    const allowed = new Set([lightValue.toUpperCase(), icon[1].toUpperCase()]);
    const literals = new Set((ability.match(/#[0-9a-fA-F]{6}/g) || []).map((value) => value.toUpperCase()));
    for (const literal of literals) {
        assert.ok(allowed.has(literal),
            'the ability carries ' + literal + ', which is neither the light fallback nor the icon ' +
            'colour: a background hex has crept back into ArkTS');
    }
    assert.equal(literals.has(darkValue.toUpperCase()), false,
        'the dark value must never be written in the ability: it comes from the resource, and a copy ' +
        'here is a second source that only a device run would catch drifting');

    // ... and it is nowhere else in ArkTS either.
    const offenders = arkTsFiles(etsRoot).filter((file) =>
        codeOnly(readFileSync(file, 'utf8')).toLowerCase().includes(darkValue.toLowerCase()));
    assert.deepEqual(offenders.map((file) => relative(repoRoot, file)), [],
        'the dark value ' + darkValue + ' has exactly one home - AppScope/resources/dark/element/color.json - ' +
        'so no .ets or .ts file may carry it in code');
});

// ---------------------------------------------------------------------------
// DoD 2 - both branches are real colours, and neither is the other written twice
//
// A `dark` file that repeats the light value would satisfy "two files" while changing nothing on
// screen; two files with the values swapped would turn the defect inside out. Both are caught here,
// on the real values, by luminance rather than by a list of expected hexes - so a later taste change
// to the palette does not have to rewrite this case, and a mistake in the pairing does.
// ---------------------------------------------------------------------------

test('DoD 2: the two branches are real colours, one light and one dark, and not the same', () => {
    const name = oneResourceName(readText(indexEtsPath, 'the only page'), 'pages/Index.ets');
    const light = colorValues(baseColorsPath, 'the base colour resource').get(name);
    const dark = colorValues(darkColorsPath, 'the dark colour resource').get(name);

    assert.match(light, HEX_COLOR, 'the light branch must be one #RRGGBB colour, and it is ' + light);
    assert.match(dark, HEX_COLOR, 'the dark branch must be one #RRGGBB colour, and it is ' + dark);
    assert.notEqual(light.toUpperCase(), dark.toUpperCase(),
        'the two branches must differ: a dark file that repeats the light value is one colour with ' +
        'two spellings, and the light/dark promise is then untrue on the phone');
    assert.ok(luminance(light) > 0.5,
        'the base branch is what a LIGHT system gets, so it must be a light colour; ' + light +
        ' has luminance ' + luminance(light).toFixed(3));
    assert.ok(luminance(dark) < 0.2,
        'the dark branch is what a DARK system gets, so it must be a dark colour; ' + dark +
        ' has luminance ' + luminance(dark).toFixed(3));
});

// ---------------------------------------------------------------------------
// DoD 2 - the ability paints the bars from the RESOLVED value, and the fallback is only a floor
//
// This is the half route 1 changed outside the page. `setWindowSystemBarProperties` and
// `setWindowBackgroundColor` take colours, not resources, so the ability has to resolve the resource
// once - and the value it resolves is the one the current system mode produced. Three things follow,
// and all three are checked here rather than trusted: the SDK call that takes a `Resource` is used
// (so the same name reaches both surfaces), the platform's ARGB number is turned into `#RRGGBB` with
// the alpha byte dropped (the window paints an opaque colour), and the light constant is a fallback -
// named once, returned once, and never what a successful read is overridden by.
//
// T-41's own case checks the retry machinery around this call and is rewritten by QA in this
// milestone (DoD 7) because its `:140` line pins the constant; the four properties and the strip
// assertion are repeated here so that what T-41 wanted kept is still held by a green case.
// ---------------------------------------------------------------------------

test('DoD 2: the ability paints the bars from the resolved resource, and the fallback is only a floor', () => {
    const ability = readText(entryAbilityPath, 'the ability');
    const code = codeOnly(ability);
    const name = oneResourceName(ability, 'EntryAbility.ets');

    // The same name, through the SDK's synchronous colour read. The id form is the one the SDK this
    // module is built against keeps (`getColorSync(resource: Resource)` is deprecated since API 20, the
    // `resId: number` overload is not), so an ability written the other way would build with a warning.
    assert.match(code, new RegExp('getColorSync\\(\\s*\\$r\\(\'app\\.color\\.' + name + '\'\\)\\.id\\s*\\)'),
        'the ability must resolve ' + name + ' itself, or the bars are painted a colour the start ' +
        'window and the page do not use');

    // The platform answers a number in ARGB; the window API wants `#RRGGBB`.
    const convert = bodyOf(ability, 'function hexFromColorNumber(');
    assert.match(convert, /toString\(16\)/,
        'the resource manager answers a number and the window API wants a hex string');
    assert.match(convert, /0xFFFFFF/,
        'the alpha byte must be dropped: the window paints an opaque colour, and an alpha left in ' +
        'place would multiply the value by 255');

    // One resolver, one fallback, one logged line.
    const resolver = bodyOf(ability, 'private startWindowBackground(');
    assert.match(resolver, /getColorSync\(/, 'the resolver is where the resource is read');
    assert.match(resolver, /return hexFromColorNumber\(\s*this\.context\.resourceManager\.getColorSync\(/,
        'what the resolver returns must BE the converted resource read: reading the resource and then ' +
        'returning something else is the same drift with more steps');
    assert.match(resolver, /catch \(error\)/, 'a resource that cannot be read is a logged line, not a crash');
    assert.equal((resolver.match(/console\.error\(/g) || []).length, 1,
        'the failure is one line: the user sees one start window, not a log flood');
    assert.equal((resolver.match(/\bthrow\b/g) || []).length, 0,
        'the resolver must not rethrow: its caller paints a window whose colour decides whether the ' +
        'first frame is visible at all');
    assert.equal((code.match(/START_WINDOW_BACKGROUND/g) || []).length, 2,
        'the light constant is the fallback: it may appear where it is declared and where it is ' +
        'returned after a failed read, and nowhere else - any further use is a colour that ignores ' +
        'the system mode');

    // The decided colour, not the constant, is what decides the four properties and the strip.
    for (const property of ['statusBarColor', 'navigationBarColor', 'statusBarContentColor',
        'navigationBarContentColor']) {
        assert.match(ability, new RegExp(property + ':\\s*colors\\.' + property),
            property + ' must come from the resolved colour, or the bar keeps a colour the device ' +
            'never resolved');
    }
    assert.match(ability, /paintStripOnce\(windowStage, colors\.(statusBarColor|navigationBarColor)\)/,
        'the gesture strip must be the resolved colour too');
    assert.match(ability, /bootstrapColors\(this\.startWindowBackground\(\)\)/,
        'both paints must go through the resolver, so a light and a dark system cannot disagree');
});

// ---------------------------------------------------------------------------
// DoD 2 (guard) - the branch is the platform's, not one this app writes
//
// Route 1 has one defining property: nothing in ArkTS asks which mode the system is in. The resource
// does that, so a `colorMode` comparison here would be a second answer to the same question - the
// shape of the rejected route 2 - and it would be the copy that goes wrong when a phone is switched
// while the app is running. This case was green when it was written and is here to keep it that way.
// ---------------------------------------------------------------------------

test('DoD 2 (guard): neither the page nor the ability decides light/dark itself', () => {
    const page = readText(indexEtsPath, 'the only page');
    const ability = readText(entryAbilityPath, 'the ability');
    for (const needle of ['colorMode', 'COLOR_MODE_DARK', 'COLOR_MODE_LIGHT', 'ConfigurationConstant']) {
        assert.equal(page.includes(needle), false,
            'the page must not branch on ' + needle + ': the resource already is the branch');
        assert.equal(ability.includes(needle), false,
            'the ability must not branch on ' + needle + ': getColorSync already answered in the ' +
            'current mode, and a second answer is how the two surfaces drift');
    }
});
