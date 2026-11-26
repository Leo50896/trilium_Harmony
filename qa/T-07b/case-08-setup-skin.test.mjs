// QA case T-07-8 (moved from `qa/T-07/setup-defaults.test.mjs`, DoD items 2a-2e).
// Traceability: T-07 DoD item 2 — "the setup skin obeys the same rules", items 2a-2e:
//   2a every selector starts with `body.mobile`; 2b no bare `env(`; 2c no text below 15px;
//   2d at least three 44px-level minimum sizes; 2e the wizard, the login page and the set-password
//      page are all reached.
//
// What this proves, in one line: the skin for the three screens a *fresh install* shows before the
// user has any note is held to the same contract as the app itself.
//
// Why it lives here now. `qa/T-07/setup-defaults.test.mjs` held two unrelated kinds of assertion:
// the theme rewrite (`60-defaults.js`, `"next"` -> `"auto"`) and this skin. CRD 0018 / ADR 0013
// deleted the rewrite and the overlay that carried it, so that half is gone; **this half never
// depended on that file at all** — it reads `52-mobile-setup.css`, which still ships. The five
// assertions below are moved unchanged, so the skin keeps the coverage it had.
//
// Why the 15px rule is looser here than in the app's stylesheet: `52-mobile-setup.css` must use an
// **absolute** px value of 15 or more. The `max(var(--main-font-size, ...), Npx)` form T-21 allowed
// in `50-mobile-layout.css` is not allowed here, because the setup screens have no font-size setting
// of their own to honour; and the first screen a new user reads is the worst possible place to
// inherit an unknown theme size.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, '..', '..');
const overlayDir = join(repoRoot, 'compatibility', 'overlay', 'standalone');
const setupCssPath = join(overlayDir, '52-mobile-setup.css');

/** The four insets the host injects, and the only way this file may read an `env()` fallback. */
const SAFE_AREA_VARS = [
    '--safe-area-inset-top',
    '--safe-area-inset-bottom',
    '--safe-area-inset-left',
    '--safe-area-inset-right'
];

/** The three pre-application screens the skin must reach, named by a class upstream already emits. */
const REQUIRED_SCREEN_HOOKS = [
    ['.setup-container', 'the setup wizard'],
    ['.setup-option-card', 'one option of the wizard menu'],
    ['.login-container', 'the login page'],
    ['.set-password-container', 'the set-password page']
];

function readSetupCss() {
    assert.ok(existsSync(setupCssPath), 'the setup skin is missing: ' + setupCssPath);
    const text = readFileSync(setupCssPath, 'utf8');
    assert.ok(text.trim().length > 0, 'the setup skin is empty: ' + setupCssPath);
    return text;
}

function stripComments(css) {
    return css.replace(/\/\*[\s\S]*?\*\//g, ' ');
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

test('DoD 2a: the skin exists, parses, and every selector is scoped to body.mobile', () => {
    const css = readSetupCss();
    const code = stripComments(css);

    const open = (code.match(/\{/g) || []).length;
    const close = (code.match(/\}/g) || []).length;
    assert.equal(open, close, 'unbalanced braces: ' + open + " '{' against " + close + " '}'");

    const rules = styleRules(css);
    assert.ok(rules.length >= 8, 'expected a real stylesheet, got ' + rules.length + ' rule(s)');
    for (const rule of rules) {
        assert.equal(rule.declarations.includes('{'), false,
            'nested rules would put a selector beyond the reach of this check: ' + rule.selectors.join(', '));
    }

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

test('DoD 2b: no bare env() - every safe-area read uses var(--safe-area-inset-*, env(...))', () => {
    const css = readSetupCss();
    const offenders = bareEnvUsages(css);
    assert.deepEqual(offenders, [],
        'the host injects --safe-area-inset-* (web-host.md C2); reading env() first would ignore it: ' +
        offenders.join(' || '));

    // The skin must read at least one of them, or the screen the keyboard and the gesture strip
    // share goes unreserved: `--page-padding-block` alone does not lift a footer off the strip.
    const code = stripComments(css).replace(/\s+/g, ' ');
    const used = SAFE_AREA_VARS.filter((name) => code.includes('var(' + name + ','));
    assert.ok(used.length > 0, 'the skin never reads an injected safe-area inset');
});

test('DoD 2c: every font-size in the skin is 15px or more', () => {
    const rules = styleRules(readSetupCss());
    const sizes = [];
    for (const rule of rules) {
        for (const [property, value] of declarations(rule)) {
            if (property !== 'font-size') {
                continue;
            }
            const px = /^(\d+(?:\.\d+)?)px$/.exec(value);
            assert.ok(px, 'a font-size must be an absolute px value so it cannot shrink with a theme: ' +
                value + ' on ' + rule.selectors.join(', '));
            assert.ok(Number(px[1]) >= 15,
                'setup text below 15px is unreadable on a phone: ' + value + ' on ' + rule.selectors.join(', '));
            sizes.push(Number(px[1]));
        }
    }
    assert.ok(sizes.length > 0, 'the skin must state a text size rather than inherit one');
});

test('DoD 2d: at least three 44px-level minimum sizes', () => {
    const rules = styleRules(readSetupCss());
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

test('DoD 2e: the skin reaches the wizard, the login page and the set-password page', () => {
    const code = stripComments(readSetupCss()).replace(/\s+/g, ' ');
    for (const [needle, what] of REQUIRED_SCREEN_HOOKS) {
        assert.equal(code.includes(needle), true, 'the skin never reaches ' + what + ' (' + needle + ')');
    }
});
