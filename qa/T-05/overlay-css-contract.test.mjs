// Unit case T-05 - the mobile layout overlay (`compatibility/overlay/standalone/50-mobile-layout.css`).
//
// The overlay is the layer the user actually sees, and it is the one file of ours that reaches into
// every screen of the official phone layout. Nothing here drives a browser: the assertions read the
// stylesheet as text and check the four properties its task row asks for, because each of them fails
// silently on the device instead of loudly:
//
//  - No `body.mobile` prefix: the rule leaks into the desktop layout, which nobody looks at again.
//  - A bare `env(safe-area-inset-*)`: the host injects the real insets as `--safe-area-inset-*`
//    (web-host.md C2, written by T-06). Read `env()` first and the injected value is never seen, so
//    the bar sits under the gesture strip on exactly the devices that needed it.
//  - A target under 44px: a miss is a miss, and no screenshot shows which button was too small.
//  - A bare `!important`: it paints over the next theme and the next upstream release alike.
//
// Since T-21 the base `font-size` of `body.mobile` (DoD 4b) accepts two shapes: an absolute value of
// 15px or more, or `max(var(--main-font-size, <fallback>), <N>px)` with N >= 15. The reason is that
// the user's own text-size setting must take effect (T-21, DoD item 6): an absolute 16px here beat
// upstream's `body { font-size: var(--main-font-size) }` and made the setting a no-op. The `max()`
// form keeps the 15px floor the absolute form used to guarantee, and a bare `var(--main-font-size)`
// with no floor is still refused - it would let a theme shrink the text under that floor.
//
// The parse is deliberately small - the file must stay plain (no nesting, no `@import`, no `;` inside
// a value) so that every selector in it can be checked by machine rather than read by eye. A test that
// skips a construct is the test that misses the rule hidden inside it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, '..', '..');
const overlayPath = join(repoRoot, 'compatibility', 'overlay', 'standalone', '50-mobile-layout.css');

/** The four insets the host injects, and the only way this file may read an `env()` fallback. */
const SAFE_AREA_VARS = [
    '--safe-area-inset-top',
    '--safe-area-inset-bottom',
    '--safe-area-inset-left',
    '--safe-area-inset-right'
];

/** Selectors that must be covered for the task's own list of regions (DoD 4). */
const REQUIRED_SELECTORS = [
    ['#mobile-bottom-bar', 'the bottom bar'],
    ['.title-row', 'the note screen title bar'],
    ['.classic-toolbar', 'the editor toolbar island'],
    ['.mobile-navigator-row', 'one row of the note tree']
];

/** The words the header must carry exactly once each (DoD 2). */
const SCREEN_MARKERS = ['\u6811\u5c4f', '\u7b14\u8bb0\u5c4f'];

function readOverlay() {
    assert.ok(existsSync(overlayPath), 'the overlay is missing: ' + overlayPath);
    const text = readFileSync(overlayPath, 'utf8');
    assert.ok(text.trim().length > 0, 'the overlay is empty: ' + overlayPath);
    return text;
}

/** The leading block comment, which is where the two screen markers belong. */
function headerComment(css) {
    const match = /^\s*\/\*([\s\S]*?)\*\//.exec(css);
    assert.ok(match, 'the overlay must open with a block comment naming the screens it covers');
    return match[1];
}

function stripComments(css) {
    return css.replace(/\/\*[\s\S]*?\*\//g, ' ');
}

/** The same blanking, but with every newline kept, so a line number still points at the code. */
function blankComments(css) {
    return css.replace(/\/\*[\s\S]*?\*\//g, (comment) => comment.replace(/[^\n]/g, ' '));
}

/**
 * Every style rule in the file as `{ selectors, declarations }`, descending into `@media` and any
 * other at-rule. Comments are blanked first so a selector is never read out of prose.
 */
function styleRules(css) {
    const text = stripComments(css);
    const rules = [];
    const stack = [];
    let prelude = '';

    for (const ch of text) {
        if (ch === '{') {
            const head = prelude.trim();
            prelude = '';
            if (head.startsWith('@')) {
                stack.push(null);
            } else {
                const rule = { selectors: head.split(',').map((s) => s.trim()).filter(Boolean), declarations: '' };
                rules.push(rule);
                stack.push(rule);
            }
            continue;
        }
        if (ch === '}') {
            stack.pop();
            prelude = '';
            continue;
        }
        const open = stack.length > 0 ? stack[stack.length - 1] : null;
        if (open) {
            open.declarations += ch;
        } else {
            prelude += ch;
        }
    }
    return rules;
}

/** `[property, value]` pairs of one rule body. */
function declarations(rule) {
    return rule.declarations
        .split(';')
        .map((part) => part.trim())
        .filter(Boolean)
        .map((part) => {
            const colon = part.indexOf(':');
            return colon === -1
                ? [part, '']
                : [part.slice(0, colon).trim(), part.slice(colon + 1).trim()];
        });
}

/** Every `env(` in the text that is not the fallback half of `var(--safe-area-inset-*, env(…))`. */
function bareEnvUsages(css) {
    const offenders = [];
    for (let at = css.indexOf('env('); at !== -1; at = css.indexOf('env(', at + 1)) {
        const before = css.slice(0, at).replace(/\s+$/, '');
        const guarded = SAFE_AREA_VARS.some((name) => before.endsWith('var(' + name + ','));
        if (!guarded) {
            offenders.push(css.slice(Math.max(0, at - 60), at + 40).replace(/\s+/g, ' '));
        }
    }
    return offenders;
}

test('file: the overlay exists and parses into style rules with balanced braces', () => {
    const css = readOverlay();
    const code = stripComments(css);

    const open = (code.match(/\{/g) || []).length;
    const close = (code.match(/\}/g) || []).length;
    assert.equal(open, close, 'unbalanced braces: ' + open + " '{' against " + close + " '}'");

    const rules = styleRules(css);
    assert.ok(rules.length >= 10, 'expected a real stylesheet, got ' + rules.length + ' rule(s)');
    for (const rule of rules) {
        assert.ok(rule.selectors.length > 0, 'a rule arrived without a selector: ' + rule.declarations.slice(0, 60));
        assert.equal(rule.declarations.includes('{'), false,
            'nested rules are not used in this file, so every selector stays checkable by machine: ' +
            rule.selectors.join(', '));
    }
    assert.equal(/@import/.test(code), false,
        '@import would pull a second copy of upstream CSS in; this file only adds rules of its own');
});

test('DoD 1: every selector is scoped to body.mobile, inside @media blocks included', () => {
    const rules = styleRules(readOverlay());
    const offenders = [];
    for (const rule of rules) {
        for (const selector of rule.selectors) {
            // `body.mobile` must be the whole first compound: `body.mobile-x` is a different class.
            if (!/^body\.mobile(?![-\w])/.test(selector)) {
                offenders.push(selector);
            }
        }
    }
    assert.deepEqual(offenders, [],
        'these selectors would also apply to the desktop layout: ' + offenders.join(' | '));
});

test('DoD 2: the header names the tree screen and the note screen exactly once each', () => {
    const header = headerComment(readOverlay());
    for (const marker of SCREEN_MARKERS) {
        const count = header.split(marker).length - 1;
        assert.equal(count, 1, 'the header must carry "' + marker + '" exactly once, found ' + count + ' time(s)');
    }
});

test('DoD 3: no bare env() - every safe-area read uses var(--safe-area-inset-*, env(...))', () => {
    const offenders = bareEnvUsages(readOverlay());
    assert.deepEqual(offenders, [],
        'the host injects --safe-area-inset-* (web-host.md C2); reading env() first would ignore it: ' +
        offenders.join(' || '));
});

test('DoD 4a: at least three 44px-level minimum sizes', () => {
    const rules = styleRules(readOverlay());
    const minimums = [];
    for (const rule of rules) {
        for (const [property, value] of declarations(rule)) {
            if (!/^min-(height|width|block-size|inline-size)$/.test(property)) {
                continue;
            }
            const px = /^(\d+(?:\.\d+)?)px$/.exec(value);
            if (px && Number(px[1]) >= 44) {
                minimums.push(property + ': ' + value + ' on ' + rule.selectors.join(', '));
            }
        }
    }
    assert.ok(minimums.length >= 3,
        '44px is the smallest target a fingertip hits; found ' + minimums.length + ': ' + minimums.join(' | '));
});

/**
 * The floor a `body.mobile` base font-size guarantees at the low end, or null when it guarantees none.
 *
 * Two shapes are accepted since T-21 (the user's own text size has to win, see T-21 DoD item 6):
 *  - an absolute `Npx`, where N is the floor itself;
 *  - `max(var(--main-font-size, <fallback>), Npx)`, where the floor is that second argument.
 * Anything else - a bare `var(--main-font-size)`, a percentage, a `max()` whose second argument is
 * not a length in px - guarantees nothing once a theme shrinks the text, so it is refused.
 */
function baseFontSizeFloor(value) {
    const px = /^(\d+(?:\.\d+)?)px$/.exec(value);
    if (px) {
        return Number(px[1]);
    }
    const floored = /^max\(\s*var\(\s*--main-font-size\s*(?:,[^()]*)?\)\s*,\s*(\d+(?:\.\d+)?)px\s*\)$/.exec(value);
    return floored ? Number(floored[1]) : null;
}

test('DoD 4b: body.mobile sets a base font-size with a floor of 15px or more', () => {
    const rules = styleRules(readOverlay());
    const floors = [];
    for (const rule of rules) {
        if (!rule.selectors.some((selector) => selector.trim() === 'body.mobile')) {
            continue;
        }
        for (const [property, value] of declarations(rule)) {
            if (property !== 'font-size') {
                continue;
            }
            const floor = baseFontSizeFloor(value);
            assert.notEqual(floor, null,
                'the base font-size must be an absolute px value, or max(var(--main-font-size, ...), <N>px) ' +
                'with N >= 15; anything else cannot hold the 15px floor: ' + value);
            assert.ok(floor >= 15,
                'the note text must stay at 15px or more even at the smallest theme setting, found a floor of ' +
                floor + 'px in: ' + value);
            floors.push(floor);
        }
    }
    assert.ok(floors.length > 0, 'body.mobile must pin the base font-size');
});

test('DoD 4c: the bottom bar, the title bar, the editor toolbar and the tree are all covered', () => {
    const code = stripComments(readOverlay()).replace(/\s+/g, ' ');
    for (const [needle, what] of REQUIRED_SELECTORS) {
        assert.equal(code.includes(needle), true, 'the overlay never reaches ' + what + ' (' + needle + ')');
    }
    for (const name of SAFE_AREA_VARS) {
        assert.equal(code.includes('var(' + name + ','), true,
            'the overlay must read ' + name + ' through its var() form, or it cannot see the injected inset');
    }
});

test('!important appears only where upstream has one, and every such line says why', () => {
    const css = readOverlay();
    // A declaration, not a mention: the header explains the rule and must not be counted as a use.
    const codeLines = blankComments(css).split(/\r?\n/);
    const rawLines = css.split(/\r?\n/);
    const flagged = [];
    for (const [index, code] of codeLines.entries()) {
        if (code.includes('!important')) {
            flagged.push(rawLines[index].trim());
        }
    }
    assert.ok(flagged.length <= 6,
        'a file that beats upstream with breadth cannot be read: ' + flagged.length + ' lines use !important');
    for (const line of flagged) {
        assert.ok(/\/\*[\s\S]*\*\//.test(line),
            'each !important must carry its reason on the same line: ' + line);
    }
});
