// Case T-41 - the two system bars carry the start window's colour from the moment the window exists.
//
// What this case is for. The start window is painted the app's `start_window_background` resource
// (`AppScope/resources/base/element/color.json`, and - since task T-02 - the dark value in the `dark`
// qualifier beside it), but until task T-40's
// first synchronisation lands - measured on the device about 1.1 s after launch, because the read
// waits for the page's theme stylesheet - the status bar and the bottom gesture strip carry the
// platform's default WHITE. So the loading animation the user watches (start window, then the first
// seconds of the web page) has two white strips on a dark app. T-40's own evidence
// (`docs/evidence/M5/T-40-system-bars.md` §1.4) is what makes that a fact rather than a guess: the
// first synchronisation is deliberately declined until `--theme-style` exists, so nothing paints the
// bars during that window.
//
// What the shell does instead (task T-41, DoD 1): `EntryAbility.onWindowStageCreate` takes the main
// window and paints both bars and the window's own background in the start window's colour *before*
// it asks for the page. The page then arrives and T-40's once-a-second watch takes over, so the bars
// change from the start window's colour to the page's own colour with no white frame in between.
//
// The three things this case pins, in the task row's own numbering:
//
//  - DoD 1: the paint happens before `loadContent`, on the main window, with both window calls, and
//    the four colours are decided by `core/system-bars.ts` rather than by a second copy of the rule -
//    from the same colour the start window is painted with.
//  - DoD 2: the bootstrap paint is one shot that hands over to T-40's watch, and a failure costs one
//    logged line instead of the page.
//  - DoD 4: the pieces still hang together - this case runs from `qa/run-all.ps1` like every other.
//
// The ArkTS side cannot be run here (no on-device test module, `qa/gaps.md` G1), so the wiring is
// checked the way a reader checks it: the call sites exist, in that order. `core/system-bars.ts` is
// pure and *is* imported and called directly, so the colours themselves are asserted by running the
// real function.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, '..', '..');
const systemBarsTsPath = join(repoRoot, 'entry', 'src', 'main', 'ets', 'core', 'system-bars.ts');
const entryAbilityPath = join(repoRoot, 'entry', 'src', 'main', 'ets', 'entryability', 'EntryAbility.ets');
const appColorsPath = join(repoRoot, 'AppScope', 'resources', 'base', 'element', 'color.json');
const darkColorsPath = join(repoRoot, 'AppScope', 'resources', 'dark', 'element', 'color.json');

/**
 * Loads the pure module by path, so a missing file fails the cases that need it with a sentence
 * about the missing behaviour instead of a module-resolution stack.
 */
async function loadSystemBars() {
    assert.ok(existsSync(systemBarsTsPath), 'the system-bars module is missing: ' + systemBarsTsPath);
    return await import(pathToFileURL(systemBarsTsPath).href);
}

/** `EntryAbility.ets` as text: the only way to reach an ArkTS lifecycle method from Node. */
function entryAbilitySource() {
    assert.ok(existsSync(entryAbilityPath), 'the ability is missing: ' + entryAbilityPath);
    return readFileSync(entryAbilityPath, 'utf8');
}

/**
 * `start_window_background` as one qualifier file declares it - the base (light) one or the dark one.
 *
 * Read out of the resource rather than retyped here: a number written twice in this case would agree
 * with itself after both copies drifted. The two files are the two branches the start window has had
 * since task T-02, and a case that read only the base file would be testing one of them twice.
 */
function startWindowBackground(path) {
    assert.ok(existsSync(path), 'the app colour resource is missing: ' + path);
    const parsed = JSON.parse(readFileSync(path, 'utf8'));
    const entry = (parsed.color || []).find((item) => item.name === 'start_window_background');
    assert.ok(entry, path + ' must still declare start_window_background');
    return entry.value;
}

/**
 * A piece of source with its comments taken out: every scan below is about CODE, and a doc comment
 * that spells an API out is documentation, not a call.
 */
function codeOnly(text) {
    return text
        .replace(/\/\*[\s\S]*?\*\//g, '')
        .replace(/^[ \t]*\/\/.*$/gm, '');
}

/**
 * The name of the one method of the ability whose code reads the start window resource, or `null` when
 * no method does.
 *
 * It is found from the read itself rather than typed here: the mechanism moved once already (task
 * T-02), and a resolver renamed for a reason that has nothing to do with this case must not leave the
 * case passing an assertion about a name that no longer exists. The signature is taken from the match
 * so `private async` methods are covered too, and comments are stripped so a doc comment that spells
 * `getColorSync(...)` out is not mistaken for the call - the mistake task T-40's review found in its
 * own ordering case.
 */
function resourceResolver(source) {
    for (const declaration of source.matchAll(/(?:private\s+(?:async\s+)?|function\s+)([A-Za-z_$][\w$]*)\s*\(/g)) {
        if (!codeOnly(methodBody(source, declaration[0])).includes('getColorSync(')) {
            continue;
        }
        return declaration[1];
    }
    return null;
}

/**
 * Whether the value handed to `systemBarColors` really is the resource's answer, in one of the two
 * shapes that keep a single origin:
 *
 *  - the variable is assigned from the resolver - `const background: string = this.startWindowBackground()`;
 *  - the variable is a helper's parameter, and every call of that helper passes the resolver's answer,
 *    either directly or through a variable assigned from it.
 *
 * A literal, the fallback constant, a value from anywhere else: `false`, and the caller says why that
 * is red. Accepting "any identifier" would be weaker than the assertion this replaced.
 */
function fedFromTheResource(source, fed, resolver) {
    const fromResolver = new RegExp('(?:const|let)\\s+' + fed + '\\s*:\\s*string\\s*=\\s*this\\.' + resolver + '\\(\\)');
    if (fromResolver.test(source)) {
        return true;
    }
    const helper = source.match(new RegExp('function\\s+([A-Za-z_$][\\w$]*)\\s*\\(\\s*' + fed + '\\s*:\\s*string'));
    if (!helper) {
        return false;
    }
    const calls = [...source.matchAll(new RegExp('\\b' + helper[1] + '\\(([^)]*)\\)', 'g'))]
        .filter((call) => call.index > helper.index + helper[0].length);
    if (calls.length === 0) {
        return false;
    }
    return calls.every((call) => {
        const argument = call[1].trim();
        if (argument === 'this.' + resolver + '()') {
            return true;
        }
        if (!/^[A-Za-z_$][\w$]*$/.test(argument)) {
            return false;
        }
        return new RegExp('(?:const|let)\\s+' + argument + '\\s*:\\s*string\\s*=\\s*this\\.' + resolver + '\\(\\)')
            .test(source);
    });
}

// ---------------------------------------------------------------------------
// DoD 1 - the paint happens before the page is asked for
//
// This is the whole point of the task, and it is an ordering claim: a window call made after
// `loadContent` is a call made after the first frame the user sees, which is the white bar the user
// reported. The needles below are the CALL SITES, not the bare API names: T-40's review found a
// comment explaining an API signature satisfying a needle meant for its call.
// ---------------------------------------------------------------------------

test('DoD 1: both bars are painted in the start window colour before the page is asked for', () => {
    const source = entryAbilitySource();

    const paint = source.indexOf('this.paintBootstrapBars(windowStage)');
    const load = source.indexOf("windowStage.loadContent('pages/Index'");

    assert.ok(paint >= 0,
        'onWindowStageCreate must paint the bars before the page exists: the platform paints them with ' +
        'its own default until something sets them, and the colour they must carry is whatever the ' +
        'start window resolved to on this device');
    assert.ok(load >= 0, 'the page is still loaded from onWindowStageCreate');
    assert.ok(paint < load,
        'the paint must come before loadContent: after it, the first frame is already on screen');

    // The main window, then both surfaces. `setWindowSystemBarProperties` colours the status bar and
    // (on a three-button device) the navigation bar; `setWindowBackgroundColor` is what paints the
    // gesture strip, which is the window's own background showing through (measured in T-40's
    // evidence §1.2 - with gesture navigation the app's window covers the strip).
    assert.match(source, /await windowStage\.getMainWindow\(\)/,
        'the bars belong to the main window, so that window has to be taken first');
    assert.match(source, /await win\.setWindowSystemBarProperties\(/,
        'the window API is the only way to colour the two bars');
    assert.match(source, /await win\.setWindowBackgroundColor\(/,
        'the gesture strip shows the window background, so that is the second half of the paint');

    // And the page waits for the paint, so the ordering is a fact about the run and not only about
    // the text: a `then` on the paint promise is the load being deferred until it settled.
    assert.match(source, /paintBootstrapBars\(windowStage\)[\s\S]{0,240}?\.then\([\s\S]{0,240}?windowStage\.loadContent\(/,
        'loadContent must run after the paint settled, or the first frames keep the platform colour');
});

// ---------------------------------------------------------------------------
// DoD 1 - the colours are the tested decision, not a second copy of it
//
// The task row is explicit: the start window's colour is put through `core/system-bars.ts` rather than
// typed into a second rule. That matters twice. It keeps one place to change, and it keeps the icon
// colour a decision (white or black by contrast) instead of a wish: the dark start window is very
// dark, so the answer is white icons - but the answer is *computed*, and the light start window the
// base resource now holds gets black ones instead.
//
// Two halves are checked here. One runs the real function on both of the start window's colours - the
// light one in the base resource and the dark one in the dark qualifier - and asserts the four values
// each one decides. The other reads the ability and asserts the four window properties took those
// values from the decision instead of from literals - which is exactly the copy that would drift.
//
// The mechanism behind the second half moved once, on purpose, and the assertions below followed it
// (task T-02, ADR 0001, and T-02's DoD 7 which names this file for QA rather than for the engineer
// whose change reddened it). The colour is no longer a hex this ability holds: it is one app resource
// that the page, the ability and the system start window all name, and the ability hands the decision
// what that resource resolved for the current system mode. What is guarded has not changed - the bars
// are the start window's own colour in each branch, and the value reaching the decision is that colour
// and not a second copy of it - so the assertions below still fail on: the ability naming some other
// colour or none, the resolved value not being what reaches the decision, the fallback drifting from
// the resource's base value, and either branch's icons becoming unreadable on its own background.
// ---------------------------------------------------------------------------

test('DoD 1: the start window colour decides the four bar properties through core/system-bars.ts', async () => {
    const background = startWindowBackground(appColorsPath);
    const source = entryAbilitySource();

    // The rule is imported and called. A second implementation in the ability would be a rule that no
    // case here could reach, and the icon colour would stop being a contrast decision.
    assert.match(source, /from '\.\.\/core\/system-bars'/,
        'EntryAbility.ets must import the decision from core/system-bars.ts');
    assert.match(source, /systemBarColors\(\{/,
        'the four properties must be decided by the tested function, not written out by hand');

    // The input is the start window's own colour, and since task T-02 that colour is ONE app resource
    // rather than a hex the ability also holds: the ability resolves `app.color.start_window_background`
    // - the same name `pages/Index.ets` paints with and `module.json5` paints the start window from -
    // and the light/dark branch is the platform's, because `getColorSync` answers in the current
    // configuration. Naming that resource is what makes the three surfaces impossible to drift apart:
    // a hex here instead would be a second source again, and only a device run would catch it moving.
    assert.match(source, /getColorSync\(\s*\$r\('app\.color\.start_window_background'\)\.id\s*\)/,
        'the bootstrap colour must be resolved from $r(\'app.color.start_window_background\'), the ' +
        'resource the page paints with and the system paints the start window from');
    // The one literal left is the floor: what an unreadable resource lands on. It has to stay the
    // light (base) value, or a device whose resource manager refuses the read is painted a colour the
    // resource files do not contain.
    assert.match(source, new RegExp("const START_WINDOW_BACKGROUND: string = '" + background + "'"),
        'the fallback constant must stay equal to the light (base) value AppScope color.json declares (' +
        background + '), because that is the floor a failed read lands on');
    assert.match(source, /const START_WINDOW_ICON_COLOR: string = '#FFFFFF'/,
        'the icons are asked for as white; the function still decides whether white is right');
    // What the decision is fed is the colour the resource just resolved for THIS system mode, and
    // never the fallback constant: a bar painted with the constant ignores the mode, which is the
    // defect T-02 removes (a light phone would keep dark bars, and a dark phone light ones).
    const handed = source.match(/systemBarColors\(\{\s*background:\s*([A-Za-z_$][\w$]*)/);
    assert.ok(handed, 'systemBarColors must still be handed one background value');
    assert.notEqual(handed[1], 'START_WINDOW_BACKGROUND',
        'the decision must be fed the colour resolved for this system mode; the constant is the floor ' +
        'for an unreadable resource, not the answer');
    assert.doesNotMatch(source, /background:\s*START_WINDOW_BACKGROUND/,
        'no call site may hand the fallback constant to the decision: it would paint a colour that ' +
        'ignores the system mode');
    const resolver = resourceResolver(source);
    assert.ok(resolver,
        'one method of EntryAbility.ets must read $r(\'app.color.start_window_background\') through ' +
        'getColorSync, so the bars follow the same resource as the page and the start window');
    assert.ok(fedFromTheResource(source, handed[1], resolver),
        'the value handed to the decision as background (' + handed[1] + ') must come from ' + resolver +
        '(), the read of that resource - not from a literal, the fallback constant, or anywhere else');
    assert.match(source, /text:\s*START_WINDOW_ICON_COLOR/,
        'the second colour handed to the decision is the requested icon colour');

    // The decision, run for real, once per branch: this is what the device should be painted with on a
    // light system and on a dark one. The two BACKGROUNDS come from the resource files (data); the icon
    // colour each one must get is written here as a literal, because that is the expectation - deriving
    // it from `core/system-bars.ts` would ask the code under test what the right answer is, and the case
    // could then never fail. Both branches are asserted: since task T-02 the start window has two
    // values, and the case this replaced only had the dark one (T-02's DoD 7, CRD 0003).
    const { systemBarColors } = await loadSystemBars();
    const darkBackground = startWindowBackground(darkColorsPath);
    assert.notEqual(background.toUpperCase(), darkBackground.toUpperCase(),
        'the base and the dark resource must hold different colours: two files carrying one value is ' +
        'one branch tested twice, and the light/dark promise is then untrue on the device');

    const lightColors = systemBarColors({ background: background, text: '#FFFFFF' });
    assert.ok(lightColors, 'the light start window colour must be a colour the decision understands: ' + background);
    assert.equal(lightColors.statusBarColor, background, 'the status bar is painted the light start window colour');
    assert.equal(lightColors.navigationBarColor, background, 'and so is the navigation bar');
    assert.equal(lightColors.statusBarContentColor, '#000000',
        'a light start window needs black icons: the requested white ones would be invisible on it');
    assert.equal(lightColors.navigationBarContentColor, '#000000',
        'the gesture strip\'s icons are decided by the same contrast rule');

    const darkColors = systemBarColors({ background: darkBackground, text: '#FFFFFF' });
    assert.ok(darkColors, 'the dark start window colour must be a colour the decision understands: ' + darkBackground);
    assert.equal(darkColors.statusBarColor, darkBackground, 'the status bar is painted the dark start window colour');
    assert.equal(darkColors.navigationBarColor, darkBackground, 'and so is the navigation bar');
    assert.equal(darkColors.statusBarContentColor, '#FFFFFF',
        'a dark start window needs white icons: black ones would be invisible on it');
    assert.equal(darkColors.navigationBarContentColor, '#FFFFFF', 'and the same on the gesture strip');
    assert.notEqual(lightColors.statusBarContentColor, darkColors.statusBarContentColor,
        'the two branches must not end up with the same icons: one of the two start windows would then ' +
        'carry icons that cannot be read on it');

    // The window properties take those values. Literals here are the second copy of the rule: they
    // would keep working while the start window changed underneath them.
    for (const property of [
        'statusBarColor',
        'navigationBarColor',
        'statusBarContentColor',
        'navigationBarContentColor'
    ]) {
        assert.match(source, new RegExp(property + ':\\s*colors\\.' + property),
            property + ' must come from the decision, or the bars carry a colour nothing tested');
    }
    assert.match(source, /setWindowBackgroundColor\(colors\.(statusBarColor|navigationBarColor)\)|paintStripOnce\(windowStage, colors\.(statusBarColor|navigationBarColor)\)/,
        'the gesture strip must be the decided colour too, not a second literal');
});

// ---------------------------------------------------------------------------
// DoD 2 - the gesture strip: as early as the window accepts it, and bounded
//
// This is the half the device corrected, so it is worth reading twice. The task row asks for both
// window calls before `loadContent`, and the status bar does take its colour there. The window
// background does not: measured on the device, the same call before the page answers
//
//     06:39:28.855 [BOOT-ERROR] bootstrap bars code=1300002 msg=This window state is abnormal.
//                 [window][setWindowBackgroundColor]
//
// and the strip then stayed WHITE for the whole load - exactly the strip the user reported. The
// window accepts the colour a few frames after its content is attached, so the paint starts from the
// load callback and retries briefly. What this case holds down is the part that is a decision: it
// starts at content attach (not later, and not from a poller that would fight T-40), the retry stays
// inside the loading phase and is bounded, and giving up costs one logged line.
// ---------------------------------------------------------------------------

test('DoD 2: the gesture strip is painted as early as the window accepts it, and the retry is bounded', () => {
    const source = entryAbilitySource();

    // Started from the load callback: the earliest moment the window has content and will take the
    // colour. Anything later than this callback is a later white frame.
    assert.match(source,
        /windowStage\.loadContent\('pages\/Index', \(error: BusinessError\)[\s\S]{0,700}?this\.paintBootstrapStrip\(windowStage, 0\)/,
        'the strip paint must start from the load callback, which is when the window accepts it');

    // The measured refusal stays in the source: it is the reason this call is here and not before the
    // page, and a reader who moves it back needs to meet that number.
    assert.match(source, /1300002/,
        'the measured refusal (1300002 This window state is abnormal) must stay where the retry explains it');

    // Bounded, inside the loading phase. The page is ready in about a second and T-40's watch settles
    // the bars at page end, so a retry that outlives that is a second poller fighting the first one.
    const period = source.match(/const STRIP_RETRY_MS: number = (\d+)/);
    const attempts = source.match(/const STRIP_RETRY_ATTEMPTS: number = (\d+)/);
    assert.ok(period && attempts, 'both retry numbers must be named constants, so their cost is visible');
    const periodMs = Number.parseInt(period[1], 10);
    const attemptCount = Number.parseInt(attempts[1], 10);
    assert.ok(attemptCount >= 2,
        'one attempt is not a retry: the window refuses the first one, so a single try leaves the strip white');
    assert.ok(periodMs > 0 && periodMs * attemptCount <= 2000,
        'the retry must fit in the loading phase: ' + attemptCount + ' x ' + periodMs + 'ms is longer than the ' +
        'page takes, and after that T-40 owns the bars');

    const body = methodBody(source, 'private paintBootstrapStrip(');
    assert.match(body, /setTimeout\(/, 'the retry waits between attempts instead of spinning');
    assert.match(body, /attempt \+ 1 >= STRIP_RETRY_ATTEMPTS/, 'every attempt must count against the bound');
    assert.equal((body.match(/console\.error\(/g) || []).length, 1,
        'giving up is one line, not one line per attempt: the user reads one bar defect, not a log flood');
});

// ---------------------------------------------------------------------------
// DoD 2 - a failure costs one line, never the page
//
// The paint sits in front of `loadContent`, which is why its failure handling is not a detail: if this
// promise can reject, the page is never asked for and the app stays on the start window for ever. A
// window API that is unavailable on some device, or a main window that cannot be taken, must therefore
// end as one logged line and let the page load - with the platform's own bar colours, which is the
// pre-T-41 behaviour and not a worse one.
// ---------------------------------------------------------------------------

/**
 * One method's body, by brace matching from its signature. Scoping the assertions to the method keeps
 * them from being satisfied by another method or by a comment somewhere else in the file - the mistake
 * task T-40's review found in its own ordering case.
 */
function methodBody(source, signature) {
    const start = source.indexOf(signature);
    assert.ok(start >= 0, 'EntryAbility.ets must still carry ' + signature);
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
    assert.fail('unbalanced braces after ' + signature);
}

test('DoD 2: a failed paint is one logged line, and the page is loaded anyway', () => {
    const body = methodBody(entryAbilitySource(), 'private async paintBootstrapBars(');

    // Caught, so the promise cannot reject: the load is chained on this promise's settlement, and a
    // rejection there would leave the app on the start window with no page at all.
    assert.match(body, /try\s*\{/, 'the paint must be guarded: its failure may not reach the chain the load hangs on');
    assert.match(body, /catch \(error\)/, 'a window that refuses the call is a logged line, not a crash');
    assert.equal((body.match(/\bthrow\b/g) || []).length, 0,
        'the catch must not rethrow: a rethrow is the same blocked page, one frame later');

    // One line: the failure path runs exactly once per launch, so one message is enough.
    assert.equal((body.match(/console\.error\(/g) || []).length, 1,
        'the failure is reported once, in one line, and not in several branches');
    assert.match(body, /catch[\s\S]{0,400}?console\.error\(/, 'the logged line belongs on the failure path');
});

// ---------------------------------------------------------------------------
// DoD 2 - the bootstrap colour is temporary by construction, and T-40 keeps the bars afterwards
//
// The paint is one shot: no timer lives here. The once-a-second watch that follows the page's theme is
// `host/Insets.ets`' (task T-40), and the two must not both claim the bars. This case is a guard - it
// was green when it was written - and it exists so a later change cannot turn the bootstrap paint into
// a second writer that fights T-40's watch for the same two surfaces.
// ---------------------------------------------------------------------------

test('DoD 2: the bootstrap paint happens once, and T-40\'s watch still owns the bars afterwards', () => {
    const source = entryAbilitySource();
    const insetsPath = join(repoRoot, 'entry', 'src', 'main', 'ets', 'host', 'Insets.ets');
    assert.ok(existsSync(insetsPath), 'the host insets writer is missing: ' + insetsPath);
    const insets = readFileSync(insetsPath, 'utf8');

    // One shot here: no timer, so the start window's colour cannot outlive the page.
    assert.equal(/setInterval\(/.test(source), false,
        'the shell must not poll: T-40 owns the periodic re-read, and two pollers would fight');
    assert.equal(/SYSTEM_BAR_POLL_MS/.test(source), false,
        'the poll period is T-40\'s constant in host/Insets.ets, not a second one here');

    // T-40's watch is still in place, which is what lets this colour be temporary.
    assert.match(insets, /setInterval\(/, 'the once-a-second re-read of the page is what takes the bars over');
    assert.match(insets, /systemBarColors\(/, 'and it still decides through the tested function');

    // One shot: the paint is invoked once, before the page, and neither window call appears a second
    // time anywhere in this file - so no later path can take the bars back after T-40's watch settles
    // them on the page's own colour.
    const paintAt = source.indexOf('this.paintBootstrapBars(windowStage)');
    const load = source.indexOf("windowStage.loadContent('pages/Index'");
    assert.ok(paintAt >= 0 && load >= 0, 'onWindowStageCreate still paints and then loads');
    assert.ok(paintAt < load, 'the paint is invoked before the page is asked for');
    assert.equal(source.split('this.paintBootstrapBars(windowStage)').length - 1, 1,
        'the bootstrap paint runs once per window stage, not once per page');
    for (const call of ['await win.setWindowSystemBarProperties(', 'await win.setWindowBackgroundColor(']) {
        assert.equal(source.split(call).length - 1, 1,
            'the call ' + call + ' must be made exactly once: a second one would repaint the bars ' +
            'after T-40\'s watch has already read the page');
    }
});

// ---------------------------------------------------------------------------
// DoD 2 - the hand-over is one-way: a late retry may not write the window background back
//
// Why this case exists (a code review's blocking finding). The retry and the page's own sync race, and
// the lost side of that race is not symmetrical:
//
//   - If the retry lands BEFORE the page's first sync, nothing is lost: T-40 paints over it, and it
//     records the page's colours in `systemBarKey`.
//   - If it lands AFTER, the window background goes back to the start window's colour while the status
//     bar keeps the page's - and T-40 will not correct it, because its `systemBarKey` still matches the
//     page it already applied. The bottom strip then stays dark on a light page for the rest of the
//     launch.
//
// Measured on this device, the gap between `loadContent ok` and T-40's first successful sync is 968 ms
// (06:41:42.278 -> 06:41:44.418 is the launch as a whole; the retry window is 960 ms), so the race is
// not theoretical - only the timing saved it. The fix is a one-way hand-over: `host/Insets.ets` publishes
// "the page owns the bars now", and every attempt here asks before it writes.
// ---------------------------------------------------------------------------

test('DoD 2: a retry stops the moment the page has taken the bars over', () => {
    const source = entryAbilitySource();
    const insetsPath = join(repoRoot, 'entry', 'src', 'main', 'ets', 'host', 'Insets.ets');
    assert.ok(existsSync(insetsPath), 'the host insets writer is missing: ' + insetsPath);
    const insets = readFileSync(insetsPath, 'utf8');

    // The flag lives with the thing that knows: `Insets`' own sync. It is a static accessor, so the
    // ability can ask without holding the page's controller, and it is read-only from the outside.
    assert.match(insets, /static barsTakenOver\(\): boolean/,
        'host/Insets.ets must publish whether the page has taken the bars over');
    assert.match(insets, /pageBarsOwned = true/,
        'the flag is set by the page-driven sync, and by nothing else');

    // ... and it flips only where the page's colours really reached the window: after the two window
    // calls, at the same point `systemBarKey` is recorded. A flag set earlier would let this file
    // abdicate while the window is still the bootstrap colour.
    const keyAt = insets.indexOf('this.systemBarKey = key');
    const ownedAt = insets.indexOf('pageBarsOwned = true');
    assert.ok(keyAt >= 0, 'the page-driven sync still records what it applied');
    assert.ok(ownedAt > keyAt,
        'the hand-over flag may only flip after both window calls went through, where the key is recorded');

    // Every attempt asks first. The check is before the window call in the same method, and each retry
    // comes back through that method, so no write can start after the page took over.
    const body = methodBody(source, 'private paintBootstrapStrip(');
    const checkAt = body.indexOf('Insets.barsTakenOver()');
    const attemptAt = body.indexOf('this.paintStripOnce(');
    assert.ok(checkAt >= 0,
        'the retry must ask whether the page owns the bars, or a late attempt paints the strip back');
    assert.ok(checkAt < attemptAt,
        'the hand-over check must come before the window is written to');
    assert.match(body, /setTimeout\([\s\S]{0,200}?this\.paintBootstrapStrip\(windowStage, attempt \+ 1\)/,
        'every retry must come back through the same check, so the flag is read again before each attempt');
    assert.match(source, /from '\.\.\/host\/Insets'/,
        'the flag must be read from the host that owns it, not duplicated here');

    // The retry budget must fit inside one poll period, and the period is read from `host/Insets.ets`
    // rather than typed here: the first page-driven tick is what makes the hand-over possible, so a
    // retry that can outlive it is exactly the race this case is about.
    const poll = insets.match(/SYSTEM_BAR_POLL_MS[^=]*=\s*(\d+)/);
    assert.ok(poll, 'the poll period must stay a named constant in host/Insets.ets');
    const pollMs = Number.parseInt(poll[1], 10);
    const period = source.match(/const STRIP_RETRY_MS: number = (\d+)/);
    const attempts = source.match(/const STRIP_RETRY_ATTEMPTS: number = (\d+)/);
    assert.ok(period && attempts, 'both retry numbers must be named constants');
    const retryMs = Number.parseInt(period[1], 10) * Number.parseInt(attempts[1], 10);
    assert.ok(retryMs > 0 && retryMs <= pollMs,
        'the whole retry, ' + retryMs + 'ms, must fit inside one poll period (' + pollMs + 'ms) of T-40\'s ' +
        'watch: past that the page has already taken the bars, and the retry is only useful if it stops');
});
