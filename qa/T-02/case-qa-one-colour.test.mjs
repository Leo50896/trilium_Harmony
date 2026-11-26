// QA case — job `cold-start`, task `T-02` — `qa/T-02/case-qa-one-colour.test.mjs`
// Traceability: **T-02 DoD item 1** (the container and the `Web` paint the start window's colour from
// ONE source; "不许出现两个写死的十六进制") and **T-02 DoD item 2** (the light/dark pair follows the
// system's own colour mode instead of a hex in TypeScript).
//
// DoD items 3-7 are NOT decidable in Node and are not pretended here:
//   3 = device frames (recorded in `<job folder>/T-02-white.md`, not this file);
//   4 = the note tree / sync address / login on the device; 5 = a `packed-files` count from a build;
//   6 = the whole suite; 7 = three assertions inside `qa/T-41/bootstrap-bars.test.mjs`, which is
//   another QA agent's file — this case may not touch it and does not.
//
// What this proves, in one line: the ArkUI container, the `Web` canvas and `EntryAbility` all name ONE
// app colour resource; that resource is declared in `base` AND in `dark` with DIFFERENT values (so the
// two system modes are really two branches and not one value tested twice); no other colour is ever
// written out as a background anywhere in `entry/src/main/ets`; the ability resolves the resource by
// **id** (not the deprecated `Resource` overload), hands the resolved value to `systemBarColors`, and
// keeps its fallback constant equal to the base value so a failed read cannot reintroduce a dark start
// window on a light phone.
//
// Why the assertions are shaped the way they are.
//
// ADR 0001 chose "the resource is the only truth": the system start window can only read
// `module.json5`'s `$color:` (it never runs ArkTS), so the resource is the one place the three
// surfaces can meet, and TypeScript can only mirror it. That makes three things assertable without a
// device, and each of them is a shape that really can drift:
//   * the name (a second name is a second truth),
//   * the pair of values in `base`/`dark` (two files holding the SAME value is one branch tested
//     twice: the dark directory would exist, be compiled, and change nothing),
//   * the failure path (a fallback that is not the base value puts a dark start window on a light
//     phone the first time `getColorSync` throws).
//
// Everything structural is read from the source with comments and string literals masked, and no
// assertion names a line number: a re-indented or re-commented file must keep every one of them, and
// `qa/T-02/white-flash.test.mjs` (the engineer's own case) may be reordered without touching this.
//
// The light/dark semantics are checked honestly rather than by looking at the two hexes and nodding:
// `core/system-bars.ts` is a pure module, so it is imported and CALLED with both values, and the icon
// colours it answers (`#000000` on `#FFFFFF`, `#FFFFFF` on `#0D131C`) are asserted as literals, not
// taken from the function under test. The contrast ratio is then computed here from WCAG's formula,
// so "#FFFFFF/#0D131C is a pair a contrast rule can give readable icons for" is a measurement in this
// file and not a quote from the file being measured.
//
// Red proof: the last two tests build a copy of the six files inside a folder `mkdtempSync` made,
// break the copy six different ways, and require each breakage to turn the matching check red. The
// repository itself is only ever read.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
    copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, '..', '..');

const INDEX_REL = join('entry', 'src', 'main', 'ets', 'pages', 'Index.ets');
const ABILITY_REL = join('entry', 'src', 'main', 'ets', 'entryability', 'EntryAbility.ets');
const SYSTEM_BARS_REL = join('entry', 'src', 'main', 'ets', 'core', 'system-bars.ts');
const ETS_ROOT_REL = join('entry', 'src', 'main', 'ets');
const MODULE_REL = join('entry', 'src', 'main', 'module.json5');
const BASE_COLOUR_REL = join('AppScope', 'resources', 'base', 'element', 'color.json');
const DARK_COLOUR_REL = join('AppScope', 'resources', 'dark', 'element', 'color.json');
const APP_REL = join('AppScope', 'app.json5');

/** The six files the red proof copies. Nothing else, and none of them is a credential. */
const COPY_RELS = [APP_REL, BASE_COLOUR_REL, DARK_COLOUR_REL, MODULE_REL, INDEX_REL, ABILITY_REL, SYSTEM_BARS_REL];

/** The two values ADR 0001 picked. A change here has to change the ADR first. */
const ADR_LIGHT = '#FFFFFF';
const ADR_DARK = '#0D131C';

// --- reading source without being fooled by comments and strings -------------------------------------

function readRepo(root, rel) {
    const path = join(root, rel);
    assert.ok(existsSync(path), 'missing file, so this case would be checking nothing: ' + rel);
    return readFileSync(path, 'utf8');
}

/**
 * Every character of a comment replaced by a space, newlines kept, so an offset into the result is an
 * offset into the original.
 *
 * String literals are copied through UNTOUCHED on purpose: `pages/Index.ets` holds
 * `'http://127.0.0.1:...'` and `EntryAbility.ets` holds `'[BOOT-ERROR] ...'`, and a scanner that read
 * `//` inside those as a comment would blank the rest of the line and hide real code.
 */
function blankComments(text) {
    let out = '';
    let i = 0;
    while (i < text.length) {
        const c = text[i];
        const n = text[i + 1];
        if (c === '/' && n === '/') {
            while (i < text.length && text[i] !== '\n') {
                out += ' ';
                i++;
            }
            continue;
        }
        if (c === '/' && n === '*') {
            out += '  ';
            i += 2;
            while (i < text.length && !(text[i] === '*' && text[i + 1] === '/')) {
                out += text[i] === '\n' ? '\n' : ' ';
                i++;
            }
            if (i < text.length) {
                out += '  ';
                i += 2;
            }
            continue;
        }
        if (c === '\'' || c === '"' || c === '`') {
            const quote = c;
            out += c;
            i++;
            while (i < text.length && text[i] !== quote) {
                if (text[i] === '\\' && i + 1 < text.length) {
                    out += text[i] + text[i + 1];
                    i += 2;
                    continue;
                }
                out += text[i];
                i++;
            }
            if (i < text.length) {
                out += quote;
                i++;
            }
            continue;
        }
        out += c;
        i++;
    }
    return out;
}

/**
 * The same length as its input, with string literals reduced to spaces, so brackets and braces can be
 * counted without `'{"javascriptProxyPermission":...}'` (a string full of them) being counted.
 */
function maskStrings(code) {
    let out = '';
    let i = 0;
    while (i < code.length) {
        const c = code[i];
        if (c === '\'' || c === '"' || c === '`') {
            const quote = c;
            out += ' ';
            i++;
            while (i < code.length && code[i] !== quote) {
                if (code[i] === '\\' && i + 1 < code.length) {
                    out += '  ';
                    i += 2;
                    continue;
                }
                out += code[i] === '\n' ? '\n' : ' ';
                i++;
            }
            if (i < code.length) {
                out += ' ';
                i++;
            }
            continue;
        }
        out += c;
        i++;
    }
    return out;
}

/**
 * Comments blanked, and every run of whitespace OUTSIDE a string literal collapsed to one space.
 *
 * Squashing has to stop at a quote: `'[BOOT-ERROR] bootstrap strip not painted after '` is a string
 * this case asserts on, and collapsing whitespace inside it would change what is being compared.
 */
function squashCode(text) {
    const code = blankComments(text);
    let out = '';
    let i = 0;
    while (i < code.length) {
        const c = code[i];
        if (c === '\'' || c === '"' || c === '`') {
            const quote = c;
            out += c;
            i++;
            while (i < code.length && code[i] !== quote) {
                if (code[i] === '\\' && i + 1 < code.length) {
                    out += code[i] + code[i + 1];
                    i += 2;
                    continue;
                }
                out += code[i];
                i++;
            }
            if (i < code.length) {
                out += quote;
                i++;
            }
            continue;
        }
        if (/\s/.test(c)) {
            while (i < code.length && /\s/.test(code[i])) {
                i++;
            }
            out += ' ';
            continue;
        }
        out += c;
        i++;
    }
    return out;
}

function countOf(haystack, needle) {
    let count = 0;
    let at = haystack.indexOf(needle);
    while (at >= 0) {
        count++;
        at = haystack.indexOf(needle, at + needle.length);
    }
    return count;
}

/** The index of the `(`/`)`/`{`/`}` that closes the one at `open`, over a string-masked copy. */
function matchBracket(code, open, openChar, closeChar) {
    let depth = 0;
    for (let i = open; i < code.length; i++) {
        if (code[i] === openChar) {
            depth++;
        } else if (code[i] === closeChar) {
            depth--;
            if (depth === 0) {
                return i;
            }
        }
    }
    return -1;
}

/**
 * The modifier calls chained after a component or a container, as `{ name, arg }`.
 *
 * A chain is `.(name)(args)` repeated, so it can be consumed without knowing any line: find `.`, read
 * the member name, match its bracket, repeat. `arg` is cut from the ORIGINAL text, so the resource
 * name inside `$r('app.color.x')` survives even though the masked copy has it blanked.
 */
function collectChain(code, text, start) {
    const calls = [];
    let i = start;
    for (;;) {
        while (i < code.length && /\s/.test(code[i])) {
            i++;
        }
        if (code[i] !== '.') {
            return calls;
        }
        let j = i + 1;
        while (j < code.length && /[A-Za-z0-9_$]/.test(code[j])) {
            j++;
        }
        const name = code.slice(i + 1, j);
        while (j < code.length && /\s/.test(code[j])) {
            j++;
        }
        if (code[j] !== '(') {
            return calls;
        }
        const close = matchBracket(code, j, '(', ')');
        if (close < 0) {
            return calls;
        }
        calls.push({ name, arg: text.slice(j + 1, close).trim() });
        i = close + 1;
    }
}

// --- DoD 1: one resource name, on both surfaces ------------------------------------------------------

const RESOURCE_PATTERN = /^\$r\(\s*['"]app\.color\.([A-Za-z0-9_]+)['"]\s*\)$/;

/**
 * The resource name `pages/Index.ets` paints with, plus what each surface was given.
 *
 * Two surfaces are checked and not one: DoD 1's sentence is "at least one of the container and the
 * `Web`", and a task that paints only one of them would pass that sentence while leaving a frame
 * uncovered - the container is on screen while the `Web` is still being created, and the `Web`'s own
 * canvas is on screen after it. `white-flash.test.mjs` and this case both insist on both, which is
 * the intent ADR 0001 records; it is not a loosening of the DoD and it is not an extra requirement
 * the code fails.
 */
function pageInfo(root) {
    const text = readRepo(root, INDEX_REL);
    const code = maskStrings(blankComments(text));

    const columnAt = code.indexOf('Column()');
    assert.ok(columnAt >= 0, 'pages/Index.ets no longer builds a Column container, so the DoD has no subject');
    const bodyOpen = code.indexOf('{', columnAt);
    assert.ok(bodyOpen > columnAt, 'the Column container has no body, so nothing below it can be read');
    const bodyClose = matchBracket(code, bodyOpen, '{', '}');
    assert.ok(bodyClose > bodyOpen, 'the Column body is not closed, so the container chain cannot be found');

    const webAt = code.indexOf('Web({', bodyOpen);
    assert.ok(webAt > bodyOpen && webAt < bodyClose, 'the Web component is not inside the Column container');

    const webArgOpen = code.indexOf('(', webAt);
    const webArgClose = matchBracket(code, webArgOpen, '(', ')');
    assert.ok(webArgClose > webArgOpen, 'the Web component has no argument list');

    const webChain = collectChain(code, text, webArgClose + 1);
    const containerChain = collectChain(code, text, bodyClose + 1);

    const webBg = webChain.filter((call) => call.name === 'backgroundColor');
    const containerBg = containerChain.filter((call) => call.name === 'backgroundColor');

    assert.equal(webBg.length, 1,
        'the Web canvas must carry exactly one .backgroundColor(...) in its own chain: it is the surface ' +
        'that shows white before the page paints (DoD 1)');
    assert.equal(containerBg.length, 1,
        'the Column container must carry exactly one .backgroundColor(...) in its own chain: it is the ' +
        'surface on screen while the Web component is still being created (DoD 1)');

    const webName = RESOURCE_PATTERN.exec(webBg[0].arg);
    const containerName = RESOURCE_PATTERN.exec(containerBg[0].arg);
    assert.ok(webName,
        'the Web background must be $r(\'app.color.<name>\'), not a written-out colour: got ' + webBg[0].arg);
    assert.ok(containerName,
        'the container background must be $r(\'app.color.<name>\'), not a written-out colour: got ' +
        containerBg[0].arg);
    assert.equal(containerName[1], webName[1],
        'both surfaces must paint the same $r(...) resource, or the two share a name and not a value');

    // Every other background in the file has to be the same resource as well: a third surface that
    // quietly paints something else is the drift DoD 1 is about.
    const everyBackground = [];
    let at = code.indexOf('.backgroundColor(');
    while (at >= 0) {
        const open = at + '.backgroundColor'.length;
        const close = matchBracket(code, open, '(', ')');
        assert.ok(close > open, '.backgroundColor( is not closed in pages/Index.ets');
        const arg = text.slice(open + 1, close).trim();
        everyBackground.push(arg);
        const named = RESOURCE_PATTERN.exec(arg);
        assert.ok(named && named[1] === webName[1],
            'every .backgroundColor(...) in pages/Index.ets must name the one colour resource; this one is ' +
            arg);
        at = code.indexOf('.backgroundColor(', close);
    }
    assert.ok(everyBackground.length >= 2,
        'the file must paint at least the container and the Web, and only ' + everyBackground.length +
        ' background(s) were found');

    const hexes = hexLiterals(blankComments(text));
    return { text, name: webName[1], webArg: webBg[0].arg, containerArg: containerBg[0].arg, hexes };
}

/** Every `#rrggbb`-shaped literal in code (comments already blanked), with its offset. */
function hexLiterals(codeWithStrings) {
    const found = [];
    const pattern = /#[0-9A-Fa-f]{3,8}\b/g;
    let match = pattern.exec(codeWithStrings);
    while (match !== null) {
        const digits = match[0].length - 1;
        if (digits === 3 || digits === 4 || digits === 6 || digits === 8) {
            found.push({ value: match[0], at: match.index });
        }
        match = pattern.exec(codeWithStrings);
    }
    return found;
}

// --- DoD 1 / DoD 2: the resource itself, in both qualifier directories --------------------------------

function colourValueOf(root, rel, name) {
    const text = readRepo(root, rel);
    let parsed;
    try {
        parsed = JSON.parse(text);
    } catch (error) {
        assert.fail(rel + ' is not JSON: ' + error.message);
    }
    assert.ok(Array.isArray(parsed.color),
        rel + ' must hold a "color" array, which is the shape the resource compiler reads');
    const matches = parsed.color.filter((entry) => entry !== null && typeof entry === 'object' && entry.name === name);
    assert.equal(matches.length, 1,
        rel + ' must declare exactly one colour named "' + name + '"; found ' + matches.length +
        ' (the page and the ability both name it)');
    const value = matches[0].value;
    assert.equal(typeof value, 'string', rel + ': "' + name + '" must be a string');
    assert.match(value, /^#[0-9A-Fa-f]{6}$/, rel + ': "' + name + '" must be #RRGGBB, got ' + value);
    return value.toUpperCase();
}

function colourPair(root, name) {
    const base = colourValueOf(root, BASE_COLOUR_REL, name);
    const dark = colourValueOf(root, DARK_COLOUR_REL, name);
    assert.notEqual(dark, base,
        'the two colour files must hold DIFFERENT values: two files holding one value is one branch ' +
        'tested twice, and the dark start window would still flash the light colour (DoD 2). base=' +
        base + ' dark=' + dark);
    return { base, dark };
}

function startWindowResourceName(root) {
    const squashed = squashCode(readRepo(root, MODULE_REL));
    const match = /"startWindowBackground"\s*:\s*"\$color:([A-Za-z0-9_]+)"/.exec(squashed);
    assert.ok(match,
        'entry/src/main/module.json5 must still point its start window at a $color: resource: the system ' +
        'paints that surface and can read nothing else (ADR 0001)');
    return match[1];
}

/** The third surface's half of DoD 1: the start window and the page must read one name. */
function assertStartWindowNames(root, name) {
    const systemName = startWindowResourceName(root);
    assert.equal(systemName, name,
        'the system start window is painted from module.json5\'s $color:, and it can read nothing else. ' +
        'If it names a different resource than the page, the first frame and the second frame are two ' +
        'colours again (ADR 0001). start window=' + systemName + ' page=' + name);
    return systemName;
}

// --- DoD 1: nothing else writes a background colour by hand ------------------------------------------

/**
 * The sinks that paint a background. A colour literal handed to one of these is a second source of
 * truth for a background, whatever else the file does.
 *
 * `statusBarContentColor` / `navigationBarContentColor` are deliberately absent: they are the ICONS,
 * not the surface, and T-41's whole point is that the icons are chosen by contrast.
 */
const BACKGROUND_SINKS = ['backgroundColor(', 'setWindowBackgroundColor(', 'statusBarColor:', 'navigationBarColor:'];

function sourceFiles(root) {
    const files = [];
    const walk = (dir) => {
        for (const entry of readdirSync(dir, { withFileTypes: true })) {
            const full = join(dir, entry.name);
            if (entry.isDirectory()) {
                walk(full);
            } else if (/\.(ets|ts)$/.test(entry.name)) {
                files.push(full);
            }
        }
    };
    walk(join(root, ETS_ROOT_REL));
    return files;
}

/**
 * Every colour literal in `entry/src/main/ets`, audited two ways.
 *
 * 1. None of them may be the value of a background sink. This is the assertion DoD 1's "不许出现两个
 *    写死的十六进制" turns into, and it is the shape ADR 0001 promises: "ArkTS 里一个背景十六进制都
 *    不出现".
 * 2. Each may only appear as the value of a named `const X: string = '#...'`. An inline literal in a
 *    call is a colour nobody can grep for by name.
 *
 * What this counts as "background" and what it does not: `.backgroundColor(...)`,
 * `setWindowBackgroundColor(...)`, and the two bar BACKGROUND properties. `darkMode(WebDarkMode.Auto)`
 * in `Index.ets` is not a colour at all (it asks the engine to render a dark document), so it is not
 * counted, and neither is `statusBarContentColor` (that is the icon).
 */
function hexAudit(root) {
    const literals = [];
    const declarations = [];
    for (const file of sourceFiles(root)) {
        const raw = readFileSync(file, 'utf8');
        const code = blankComments(raw);
        const relative = file.substring(root.length + 1);
        for (const hit of hexLiterals(code)) {
            const tail = code.slice(Math.max(0, hit.at - 200), hit.at).replace(/\s+/g, '').replace(/['"`]+$/, '');
            const sink = BACKGROUND_SINKS.find((name) => tail.endsWith(name));
            literals.push({ file: relative, value: hit.value, sink: sink === undefined ? '' : sink });
        }
        const squashed = squashCode(raw);
        const declarationPattern = /const ([A-Za-z0-9_]+): string = '(#[0-9A-Fa-f]{3,8})'/g;
        let match = declarationPattern.exec(squashed);
        while (match !== null) {
            declarations.push({ file: relative, name: match[1], value: match[2] });
            match = declarationPattern.exec(squashed);
        }
    }
    return { literals, declarations };
}

// --- DoD 1: the ability resolves the same resource, and hands it to systemBarColors -------------------

function abilityInfo(root, name, baseValue) {
    const text = readRepo(root, ABILITY_REL);
    const code = blankComments(text);
    const squashed = squashCode(text);

    const readingPattern = new RegExp(
        'getColorSync\\(\\s*\\$r\\(\'app\\.color\\.' + name + '\'\\)\\.id\\s*\\)', 'g');
    const reads = countOf(squashed, 'getColorSync(');
    assert.ok(reads >= 1,
        'EntryAbility.ets must resolve the start-window colour from the resource ' + name +
        '; found no getColorSync call');
    const readsOfTheResource = (squashed.match(readingPattern) || []).length;
    assert.equal(reads, readsOfTheResource,
        'every getColorSync call must take the resource ID, `getColorSync($r(\'app.color.' + name +
        '\').id)`. The Resource overload is deprecated in this SDK ("deprecated since 20, useinstead ' +
        'getColorSync(resId: number)") and it is the form that stops the three surfaces sharing one name. ' +
        reads + ' call(s), ' + readsOfTheResource + ' of them reading the resource by id');

    // The resolved value, not a copy of it, is what decides the bars.
    assert.ok(squashed.includes('const background: string = this.startWindowBackground();'),
        'the ability must resolve the colour once and hand THAT value on: the assignment from ' +
        'startWindowBackground() is missing');
    assert.ok(squashed.includes('function bootstrapColors(background: string): SystemBarColors | null'),
        'bootstrapColors() must take the resolved colour as a parameter instead of reading a constant');
    assert.ok(squashed.includes('systemBarColors({ background: background, text: START_WINDOW_ICON_COLOR })'),
        'the resolved colour must be the background systemBarColors() is given (with the icon colour as ' +
        'the second input)');
    assert.ok(squashed.includes('bootstrapColors(this.startWindowBackground())'),
        'the window-strip path must resolve the same resource as the bars, not reuse a remembered value');
    assert.ok(squashed.includes('bootstrapColors(background)'),
        'the bars path must pass the resolved value to systemBarColors()');

    // The fallback is a floor, not a second source of truth.
    const fallback = /const START_WINDOW_BACKGROUND: string = '(#[0-9A-Fa-f]{6})'/.exec(squashed);
    assert.ok(fallback, 'START_WINDOW_BACKGROUND must still be declared as one named string constant');
    assert.equal(fallback[1].toUpperCase(), baseValue.toUpperCase(),
        'the fallback constant must equal the BASE (light) value. It is returned when the resource ' +
        'cannot be read at all, so on a dark phone it paints a light start window while the page paints ' +
        'dark - exactly the flash this task removes. base=' + baseValue + ' fallback=' + fallback[1]);
    assert.equal(countOf(squashed, 'START_WINDOW_BACKGROUND'), 2,
        'START_WINDOW_BACKGROUND may appear exactly twice: its declaration and the fallback return. A ' +
        'third use is a colour that ignores the system mode (the file\'s own rule, and ADR 0001)');
    const readAt = squashed.indexOf('getColorSync(');
    const useAt = squashed.indexOf('return START_WINDOW_BACKGROUND');
    assert.ok(useAt > readAt, 'the fallback must be returned after the read, not instead of it');
    const catchAt = squashed.lastIndexOf('catch', useAt);
    assert.ok(catchAt > readAt, 'the fallback must be the catch block\'s answer, not a normal return path');

    // DoD 2: the branch is the platform's (the `dark` qualifier directory), not a second answer in TS.
    assert.ok(!/colorMode/.test(code),
        'EntryAbility.ets must not compare colour modes itself: the platform resolves $r(...) in the ' +
        'current configuration, and a second answer here is how a phone switched while the app runs ' +
        'ends up with two colours (ADR 0001, the function\'s own comment)');

    const icon = /const START_WINDOW_ICON_COLOR: string = '(#[0-9A-Fa-f]{6})'/.exec(squashed);
    assert.ok(icon, 'START_WINDOW_ICON_COLOR must still be declared: it is the text colour fed to systemBarColors()');
    return { icon: icon[1].toUpperCase(), fallback: fallback[1].toUpperCase() };
}

// --- the 1300002 retry, by shape ---------------------------------------------------------------------

/**
 * The retry that catches `1300002 This window state is abnormal.` from `setWindowBackgroundColor`.
 *
 * Asserted by NAME and by the shape of the control flow, never by line number: two constants, one
 * bounded recursive retry, one refusal path that gives up and reports once, and the one-way hand-over
 * that keeps a late retry from painting over the page's own colour. This task changes the colour, not
 * this machinery, so all of it must still be there.
 */
function retryShapes(root) {
    const squashed = squashCode(readRepo(root, ABILITY_REL));

    const retryMs = /const STRIP_RETRY_MS: number = (\d+)/.exec(squashed);
    const retryAttempts = /const STRIP_RETRY_ATTEMPTS: number = (\d+)/.exec(squashed);
    assert.ok(retryMs, 'STRIP_RETRY_MS must still be a named constant');
    assert.ok(retryAttempts, 'STRIP_RETRY_ATTEMPTS must still be a named constant');
    assert.ok(Number(retryMs[1]) > 0, 'STRIP_RETRY_MS must be a positive wait, got ' + retryMs[1]);
    assert.ok(Number(retryAttempts[1]) >= 2,
        'STRIP_RETRY_ATTEMPTS must allow at least one retry, got ' + retryAttempts[1]);

    assert.ok(squashed.includes('private paintBootstrapStrip(windowStage: window.WindowStage, attempt: number): void'),
        'the retry entry point paintBootstrapStrip(windowStage, attempt) is gone');
    assert.ok(/setTimeout\(\(\): void => \{ this\.paintBootstrapStrip\(windowStage, attempt \+ 1\); \}, STRIP_RETRY_MS\)/
        .test(squashed),
        'the retry must still schedule the next attempt with STRIP_RETRY_MS');
    assert.ok(squashed.includes('attempt + 1 >= STRIP_RETRY_ATTEMPTS'),
        'the retry must still GIVE UP after STRIP_RETRY_ATTEMPTS; without the bound it retries for ever');
    assert.ok(squashed.includes('\'[BOOT-ERROR] bootstrap strip not painted after \''),
        'the spent-retries path must still report itself once, or a silently unpainted strip looks like a pass');

    const paintOnce = squashed.indexOf('private async paintStripOnce(');
    assert.ok(paintOnce >= 0, 'paintStripOnce(), the single attempt, is gone');
    const paintOnceBody = squashed.slice(paintOnce, squashIndexOfEnd(squashed, paintOnce));
    assert.ok(paintOnceBody.includes('win.setWindowBackgroundColor('),
        'the single attempt must still call setWindowBackgroundColor()');
    assert.ok(paintOnceBody.includes('return \'code=\' + err.code + \' msg=\' + err.message'),
        'the refusal must still come back as text so the caller can report it once');

    const retryAt = squashed.indexOf('private paintBootstrapStrip(');
    const handOver = squashed.indexOf('Insets.barsTakenOver()', retryAt);
    const firstPaint = squashed.indexOf('bootstrapColors(', retryAt);
    assert.ok(handOver > retryAt,
        'the one-way hand-over is gone: a late retry would paint the start window\'s colour back over the ' +
        'page\'s own (T-41 measured that race at 968 ms against a 960 ms budget)');
    assert.ok(handOver < firstPaint,
        'Insets.barsTakenOver() must be asked BEFORE anything is painted');
    return { retryMs: Number(retryMs[1]), retryAttempts: Number(retryAttempts[1]) };
}

/** The offset where the function starting at `at` ends: its first `}` back at depth 0. */
function squashIndexOfEnd(squashed, at) {
    const open = squashed.indexOf('{', at);
    if (open < 0) {
        return squashed.length;
    }
    let depth = 0;
    for (let i = open; i < squashed.length; i++) {
        if (squashed[i] === '{') {
            depth++;
        } else if (squashed[i] === '}') {
            depth--;
            if (depth === 0) {
                return i + 1;
            }
        }
    }
    return squashed.length;
}

// --- the whole audit over one root, so the red proof can run it on a broken copy ----------------------

/** DoD 1, second half: the page names the resource and writes no colour of its own. */
function assertPageHasNoColourLiteral(root) {
    const page = pageInfo(root);
    assert.deepEqual(page.hexes.map((hit) => hit.value), [],
        'pages/Index.ets must not carry a colour literal at all: the whole point of ADR 0001 route 1 is ' +
        'that the page names the resource and the resource holds the value');
}

/** DoD 1, third half: nothing else in the app writes a background colour by hand. */
function assertHexRules(root) {
    const audited = hexAudit(root);
    const painted = audited.literals.filter((hit) => hit.sink.length > 0);
    assert.deepEqual(painted.map((hit) => hit.file + ' ' + hit.value + ' via ' + hit.sink), [],
        'a colour literal handed straight to a background sink is a second source of truth for a ' +
        'background surface, which is the drift DoD 1 forbids');
    for (const declaration of audited.declarations) {
        assert.equal(declaration.file.replace(/\\/g, '/'), ABILITY_REL.replace(/\\/g, '/'),
            'a named colour constant may only exist in EntryAbility.ets (the fallback and the icon ' +
            'colour); this one is in ' + declaration.file + ' as ' + declaration.name);
        assert.ok(['START_WINDOW_BACKGROUND', 'START_WINDOW_ICON_COLOR'].includes(declaration.name),
            'unexpected named colour constant ' + declaration.name + ' in ' + declaration.file +
            ': the two allowed are the light fallback and the icon colour');
    }
    assert.equal(audited.literals.length, audited.declarations.length,
        'every colour literal must be the value of a named constant: ' + audited.literals.length +
        ' literal(s) against ' + audited.declarations.length + ' declaration(s), so something writes ' +
        'a colour inline');
    return audited;
}

/**
 * DoD 2, the structural half: the light/dark branch is the platform's. A colour-mode comparison in
 * ArkTS, or a pinned `colorMode` in `app.json5`, would each give the branch a second answer - or no
 * answer at all - without touching either colour file.
 */
function assertBranchIsThePlatforms(root) {
    const abilityCode = blankComments(readRepo(root, ABILITY_REL));
    assert.ok(!/colorMode/.test(abilityCode),
        'EntryAbility.ets must not branch on the colour mode itself');
    const app = blankComments(readRepo(root, APP_REL));
    assert.ok(!/colorMode/.test(app),
        'AppScope/app.json5 must not pin the app to one colour mode: a pinned mode makes the `dark` ' +
        'qualifier directory dead code and the light phone never gets its light start window (DoD 2). ' +
        'This task did not touch that file, and this assertion is here so a later one cannot quietly ' +
        'neuter the branch.');
}

function audit(root) {
    const page = pageInfo(root);
    const pair = colourPair(root, page.name);
    auditExactAdrValues(pair);
    assertStartWindowNames(root, page.name);
    assertPageHasNoColourLiteral(root);
    abilityInfo(root, page.name, pair.base);
    assertHexRules(root);
    assertBranchIsThePlatforms(root);
    retryShapes(root);
    return { page, pair };
}

function auditExactAdrValues(pair) {
    assert.equal(pair.base, ADR_LIGHT,
        'base (the light mode) must be #FFFFFF: ADR 0001 chose the page\'s own light background so the ' +
        'light cold start is one colour with zero jumps. Got ' + pair.base);
    assert.equal(pair.dark, ADR_DARK,
        'dark must stay #0D131C: ADR 0001 kept the value the user already knows. Got ' + pair.dark);
}

// --- the real repository ------------------------------------------------------------------------------

test('T-02 DoD 1: the Column container and the Web canvas paint ONE app colour resource', () => {
    const page = pageInfo(repoRoot);
    assert.match(page.webArg, RESOURCE_PATTERN, 'the Web background must be an app colour resource');
    assert.match(page.containerArg, RESOURCE_PATTERN, 'the container background must be an app colour resource');
    console.log('[T-02] the page names app.color.' + page.name + ' on both surfaces: Web=' +
        page.webArg + ' Column=' + page.containerArg);
});

test('T-02 DoD 1: pages/Index.ets writes no colour by hand', () => {
    assertPageHasNoColourLiteral(repoRoot);
});

test('T-02 DoD 1: the resource is declared in base AND in dark, with different values', () => {
    const page = pageInfo(repoRoot);
    const pair = colourPair(repoRoot, page.name);
    auditExactAdrValues(pair);
    console.log('[T-02] app.color.' + page.name + ' base=' + pair.base + ' dark=' + pair.dark);
});

test('T-02 DoD 2: base is the light branch and dark is the dark branch', () => {
    const page = pageInfo(repoRoot);
    const pair = colourPair(repoRoot, page.name);
    const baseLuminance = relativeLuminance(pair.base);
    const darkLuminance = relativeLuminance(pair.dark);
    assert.ok(baseLuminance > 0.8,
        'the base (light mode) value must really be a light colour: relative luminance ' +
        baseLuminance.toFixed(3) + ' for ' + pair.base);
    assert.ok(darkLuminance < 0.1,
        'the dark value must really be a dark colour: relative luminance ' +
        darkLuminance.toFixed(3) + ' for ' + pair.dark);
    assert.ok(relativeLuminance(pair.base) - relativeLuminance(pair.dark) > 0.7,
        'the two branches must be far apart, or "following the system" changes nothing visible');
});

test('T-02 DoD 1: the system start window names the same resource in module.json5', () => {
    const page = pageInfo(repoRoot);
    assertStartWindowNames(repoRoot, page.name);
});

test('T-02 DoD 1: no background colour is written by hand anywhere in entry/src/main/ets', () => {
    const audited = assertHexRules(repoRoot);
    console.log('[T-02] colour literals under entry/src/main/ets: ' +
        JSON.stringify(audited.literals.map((hit) => hit.file + ':' + hit.value)));
});

test('T-02 DoD 1: every colour literal is a named constant, and lives in EntryAbility.ets', () => {
    const audited = assertHexRules(repoRoot);
    console.log('[T-02] named colour constants: ' +
        JSON.stringify(audited.declarations.map((entry) => entry.file + ':' + entry.name + '=' + entry.value)));
});

test('T-02 DoD 1: EntryAbility resolves the same resource by id, not the deprecated Resource overload', () => {
    const page = pageInfo(repoRoot);
    const pair = colourPair(repoRoot, page.name);
    const ability = abilityInfo(repoRoot, page.name, pair.base);
    assert.equal(ability.fallback, pair.base, 'the fallback must be the base value, re-read from the JSON');
});

test('T-02 DoD 1: the resolved value is what systemBarColors is given', () => {
    const page = pageInfo(repoRoot);
    const pair = colourPair(repoRoot, page.name);
    abilityInfo(repoRoot, page.name, pair.base);
});

test('T-02 DoD 2: the light/dark branch is the platform\'s, not a second answer in TypeScript', () => {
    assertBranchIsThePlatforms(repoRoot);
});

test('T-02 (T-41 machinery): the 1300002 retry is intact, by shape', () => {
    const shapes = retryShapes(repoRoot);
    console.log('[T-02] retry intact: STRIP_RETRY_MS=' + shapes.retryMs + ' STRIP_RETRY_ATTEMPTS=' +
        shapes.retryAttempts);
});

test('T-02 DoD 2: #FFFFFF and #0D131C are a pair a contrast rule can give readable icons for', async () => {
    const page = pageInfo(repoRoot);
    const pair = colourPair(repoRoot, page.name);
    const ability = abilityInfo(repoRoot, page.name, pair.base);

    // The pure module is imported and CALLED: the colours come from the two resource files, and the
    // expectation (black icons on light, white icons on dark) is written here as a literal.
    const moduleUrl = pathToFileURL(join(repoRoot, SYSTEM_BARS_REL)).href;
    const systemBars = await import(moduleUrl);
    assert.equal(typeof systemBars.systemBarColors, 'function',
        'core/system-bars.ts must still export systemBarColors, which is the decision EntryAbility uses');

    const light = systemBars.systemBarColors({ background: pair.base, text: ability.icon });
    const dark = systemBars.systemBarColors({ background: pair.dark, text: ability.icon });
    assert.ok(light !== null && dark !== null, 'both start-window colours must be readable as colours');

    assert.equal(light.statusBarColor, '#FFFFFF', 'the light bar background must be the base value');
    assert.equal(light.statusBarContentColor, '#000000',
        'on #FFFFFF the icons must be #000000 - white icons on white is the T-41 defect inverted');
    assert.equal(light.navigationBarColor, light.statusBarColor, 'the two bars must meet in one colour');
    assert.equal(light.navigationBarContentColor, light.statusBarContentColor,
        'the two bars must use one icon colour');

    assert.equal(dark.statusBarColor, '#0D131C', 'the dark bar background must be the dark value');
    assert.equal(dark.statusBarContentColor, '#FFFFFF', 'on #0D131C the icons must be #FFFFFF');
    assert.equal(dark.navigationBarColor, dark.statusBarColor, 'the two bars must meet in one colour');

    assert.notEqual(light.statusBarContentColor, dark.statusBarContentColor,
        'the two modes must not answer the same icon colour: that would mean only one branch is real');

    const lightContrast = contrast(pair.base, light.statusBarContentColor);
    const darkContrast = contrast(pair.dark, dark.statusBarContentColor);
    assert.ok(lightContrast >= 4.5,
        'the light pair must clear 4.5:1; measured ' + lightContrast.toFixed(2) + ':1');
    assert.ok(darkContrast >= 4.5,
        'the dark pair must clear 4.5:1; measured ' + darkContrast.toFixed(2) + ':1');
    console.log('[T-02] icons: #FFFFFF -> #000000 (' + lightContrast.toFixed(2) + ':1), #0D131C -> ' +
        dark.statusBarContentColor + ' (' + darkContrast.toFixed(2) + ':1)');
});

// --- WCAG, computed here rather than taken from the file under test -----------------------------------

function linearChannel(hex, index) {
    const value = Number.parseInt(hex.substring(1 + index * 2, 3 + index * 2), 16) / 255;
    return value <= 0.03928 ? value / 12.92 : Math.pow((value + 0.055) / 1.055, 2.4);
}

function relativeLuminance(hex) {
    return 0.2126 * linearChannel(hex, 0) + 0.7152 * linearChannel(hex, 1) + 0.0722 * linearChannel(hex, 2);
}

function contrast(a, b) {
    const la = relativeLuminance(a);
    const lb = relativeLuminance(b);
    return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

// --- red proof: the same checks, on broken copies, inside a folder mkdtempSync made --------------------

function makeCopy(mutate) {
    const dir = mkdtempSync(join(tmpdir(), 'qa-t02-onecolour-'));
    assert.ok(dir && dir.length > 0, 'mkdtempSync returned nothing usable, so every path below would be wrong');
    try {
        for (const rel of COPY_RELS) {
            const to = join(dir, rel);
            mkdirSync(dirname(to), { recursive: true });
            copyFileSync(join(repoRoot, rel), to);
        }
        if (mutate !== undefined) {
            mutate(dir);
        }
    } catch (error) {
        rmSync(dir, { recursive: true, force: true });
        throw error;
    }
    return dir;
}

function rewrite(dir, rel, replace) {
    const path = join(dir, rel);
    const before = readFileSync(path, 'utf8');
    const after = replace(before);
    assert.notEqual(after, before, 'the breakage did not change ' + rel + ', so the red proof would be fake');
    writeFileSync(path, after);
}

test('red proof 1: a pristine copy of the seven files passes every check', () => {
    const dir = makeCopy();
    try {
        const result = audit(dir);
        console.log('[T-02] copy audit passes: app.color.' + result.page.name + ' base=' + result.pair.base +
            ' dark=' + result.pair.dark);
    } finally {
        rmSync(dir, { recursive: true, force: true });
    }
});

test('red proof 2: each breakage turns the matching check red', () => {
    const breakages = [
        {
            label: 'the Web paints a written-out colour instead of the resource',
            mutate: (dir) => rewrite(dir, INDEX_REL, (text) => text.replace(
                '.backgroundColor($r(\'app.color.start_window_background\'))\n                .width(\'100%\')',
                '.backgroundColor(\'#0D131C\')\n                .width(\'100%\')')),
            expect: /must be \$r\('app\.color/,
        },
        {
            label: 'the two colour files hold the same value (one branch tested twice)',
            mutate: (dir) => rewrite(dir, DARK_COLOUR_REL, (text) => text.replace('#0D131C', '#FFFFFF')),
            expect: /must hold DIFFERENT values/,
        },
        {
            label: 'the base value stops being the light value ADR 0001 named',
            mutate: (dir) => rewrite(dir, BASE_COLOUR_REL, (text) => text.replace('#FFFFFF', '#FAFAFA')),
            expect: /base \(the light mode\) must be #FFFFFF/,
        },
        {
            label: 'the ability calls the deprecated Resource overload',
            mutate: (dir) => rewrite(dir, ABILITY_REL, (text) => text.replace(
                '$r(\'app.color.start_window_background\').id', '$r(\'app.color.start_window_background\')')),
            expect: /every getColorSync call must take the resource ID/,
        },
        {
            label: 'the fallback constant stops being the base value',
            mutate: (dir) => rewrite(dir, ABILITY_REL, (text) => text.replace(
                'const START_WINDOW_BACKGROUND: string = \'#FFFFFF\'',
                'const START_WINDOW_BACKGROUND: string = \'#0D131C\'')),
            expect: /the fallback constant must equal the BASE/,
        },
        {
            label: 'the retry loses its bound and would never give up',
            mutate: (dir) => rewrite(dir, ABILITY_REL, (text) => text.replace(
                'if (attempt + 1 >= STRIP_RETRY_ATTEMPTS) {', 'if (false) {')),
            expect: /must still GIVE UP after STRIP_RETRY_ATTEMPTS/,
        },
        {
            label: 'the start window is pointed at a different resource',
            mutate: (dir) => rewrite(dir, MODULE_REL, (text) => text.replace(
                '$color:start_window_background', '$color:surface_background')),
            expect: /the system start window is painted from module\.json5/,
        },
        {
            label: 'a background is written by hand in EntryAbility',
            mutate: (dir) => rewrite(dir, ABILITY_REL, (text) => text.replace(
                'statusBarColor: colors.statusBarColor,', 'statusBarColor: \'#101010\',')),
            expect: /a colour literal handed straight to a background sink/,
        },
        {
            label: 'a page writes a colour literal next to the backgrounds',
            mutate: (dir) => rewrite(dir, INDEX_REL, (text) => text.replace(
                'const PROXY_PERMISSION: string',
                'const PAGE_TINT: string = \'#123456\';\nconst PROXY_PERMISSION: string')),
            expect: /pages\/Index\.ets must not carry a colour literal/,
        },
        {
            label: 'the system bar and the start window stop meeting in one colour',
            mutate: (dir) => rewrite(dir, ABILITY_REL, (text) => text.replace(
                /systemBarColors\(\{\s*background:\s*background,\s*text:\s*START_WINDOW_ICON_COLOR\s*\}\)/,
                'systemBarColors({ background: \'#0D131C\', text: START_WINDOW_ICON_COLOR })')),
            expect: /the resolved colour must be the background systemBarColors/,
        },
    ];

    for (const breakage of breakages) {
        const dir = makeCopy(breakage.mutate);
        try {
            let thrown = null;
            try {
                audit(dir);
            } catch (error) {
                thrown = error;
            }
            assert.ok(thrown !== null,
                'breakage "' + breakage.label + '" did NOT turn the audit red, so that assertion proves nothing');
            assert.match(String(thrown.message === undefined ? thrown : thrown.message), breakage.expect,
                'breakage "' + breakage.label + '" went red, but not on the assertion it was aimed at: ' +
                thrown.message);
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    }
    console.log('[T-02] ' + breakages.length + ' breakages, each one red on its own assertion');
});
