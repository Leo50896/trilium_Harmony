// QA case T-07-7 (plan `M2-plan.md`, line 27).
// Traceability: T-07 DoD item 2 — "the setup skin obeys the same rules", items 2a–2e:
//   2a every selector starts with `body.mobile`; 2b no bare `env(`; 2c no text below 15px;
//   2d at least three 44px-level minimum sizes; 2e the wizard, the login page and the set-password
//      page are all reached.
//
// What this proves, in one line: the skin for the three screens a *fresh install* shows before the
// user has any note is held to the same contract as the app itself — and the contract is not spinning
// in place, because breaking it turns the existing suite red.
//
// Why the 15px rule is looser here than in the app's stylesheet, and stricter in one way: `52-mobile-
// setup.css` must use an **absolute** px value of 15 or more. The `max(var(--main-font-size, ...), Npx)`
// form T-21 allowed is allowed *only* in `50-mobile-layout.css`, because the setup screens have no
// font-size setting of their own to honour; and the first screen a new user reads is the worst possible
// place to inherit an unknown theme size. Mutation B below holds that line: the relaxed form must be
// refused by this file's suite.
//
// The six breakages/mutations at the end need a throwaway tree, not a repository edit: the suite
// resolves its own repository root from its own file location, so copying two named files into a
// folder `mkdtempSync` made is enough to run the *existing* assertions against a broken stylesheet.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, '..', '..');
const OVERLAY_DIR = join(repoRoot, 'compatibility', 'overlay', 'standalone');
const SETUP_CSS_PATH = join(OVERLAY_DIR, '52-mobile-setup.css');

/**
 * The suite under test: copied, never modified, never run from its own folder here.
 *
 * It is `case-08-setup-skin.test.mjs`, which now holds the skin half of the old `qa/T-07/
 * setup-defaults.test.mjs`. CRD 0018 / ADR 0013 deleted the theme-rewrite half and the overlay it
 * tested (`60-defaults.js`); the skin assertions below never depended on that file.
 */
const SKIN_SUITE = join(repoRoot, 'qa', 'T-07b', 'case-08-setup-skin.test.mjs');

/** The four insets the host injects, and the only way a safe-area read may reach `env()`. */
const SAFE_AREA_VARS = [
    '--safe-area-inset-top',
    '--safe-area-inset-bottom',
    '--safe-area-inset-left',
    '--safe-area-inset-right'
];

/** The screens the skin has to reach, each named by a class upstream already emits (DoD 2e). */
const REQUIRED_HOOKS = [
    ['.setup-container', 'the setup wizard card'],
    ['.setup-option-card', 'one option of the wizard menu'],
    ['.login-container', 'the login page'],
    ['.set-password-container', 'the set-password page']
];

function readSetupCss() {
    assert.ok(existsSync(SETUP_CSS_PATH), 'the setup skin is missing: ' + SETUP_CSS_PATH);
    const text = readFileSync(SETUP_CSS_PATH, 'utf8');
    assert.ok(text.trim().length > 0, 'the setup skin is empty: ' + SETUP_CSS_PATH);
    return text;
}

function stripComments(css) {
    return css.replace(/\/\*[\s\S]*?\*\//g, ' ');
}

/** Every style rule as `{ selectors, declarations }`, descending into `@media`. */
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
                stack.push({ kind: 'at' });
            } else {
                const rule = {
                    selectors: head.split(',').map((s) => s.trim()).filter(Boolean),
                    declarations: ''
                };
                rules.push(rule);
                stack.push({ kind: 'rule', rule });
            }
            continue;
        }
        if (ch === '}') {
            stack.pop();
            prelude = '';
            continue;
        }
        const top = stack.length > 0 ? stack[stack.length - 1] : null;
        if (top && top.kind === 'rule') {
            top.rule.declarations += ch;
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
            return colon === -1 ? [part, ''] : [part.slice(0, colon).trim(), part.slice(colon + 1).trim()];
        });
}

/** Every `env(` that is not the fallback half of `var(--safe-area-inset-*, env(...))`. */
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

/**
 * Runs the *existing* skin suite against a copy of the stylesheet in a throwaway tree. Every file it
 * needs is named one by one; `.git` and `node_modules` are never touched; the folder deleted
 * afterwards is the one `mkdtempSync` printed.
 *
 * Only two files go in: the suite, and the stylesheet it reads. The old scaffolding also copied
 * `60-defaults.js` so the suite's `install()` cases stayed green — those cases are gone with CRD
 * 0018, and the skin suite does not import that overlay at all, so nothing else is needed.
 */
function runSkinSuiteOn(cssText) {
    const dir = mkdtempSync(join(tmpdir(), 'qa-t07b-'));
    assert.ok(dir && dir.length > 0, 'mkdtempSync returned nothing usable, so every path below would be wrong');
    try {
        const suiteDir = join(dir, 'qa', 'T-07b');
        const overlayDir = join(dir, 'compatibility', 'overlay', 'standalone');
        mkdirSync(suiteDir, { recursive: true });
        mkdirSync(overlayDir, { recursive: true });

        const suiteCopy = join(suiteDir, basename(SKIN_SUITE));
        copyFileSync(SKIN_SUITE, suiteCopy);
        writeFileSync(join(overlayDir, '52-mobile-setup.css'), cssText, 'utf8');

        const run = spawnSync(process.execPath, [suiteCopy], { encoding: 'utf8' });
        return { status: run.status, output: (run.stdout ?? '') + (run.stderr ?? '') };
    } finally {
        rmSync(dir, { recursive: true, force: true });
    }
}

function tail(output) {
    return output.trim().split(/\r?\n/).slice(-14).join('\n');
}

test('DoD 2a: the skin parses and every selector starts with body.mobile, @media included', () => {
    const css = readSetupCss();
    const code = stripComments(css);
    const open = (code.match(/\{/g) ?? []).length;
    const close = (code.match(/\}/g) ?? []).length;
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
        'these selectors would also reach the desktop layout, which nobody looks at again: ' +
        offenders.join(' | '));
});

test('DoD 2b: no bare env(), and the skin does read an injected inset', () => {
    const css = readSetupCss();
    const offenders = bareEnvUsages(css);
    assert.deepEqual(offenders, [],
        'the host injects --safe-area-inset-* (web-host.md C2); a bare env() would ignore it and put the ' +
        'footer under the gesture strip: ' + offenders.join(' || '));

    const code = stripComments(css).replace(/\s+/g, ' ');
    const used = SAFE_AREA_VARS.filter((name) => code.includes('var(' + name + ','));
    assert.ok(used.length > 0,
        'the skin must reserve the gesture strip somewhere, or the one button each of these pages has ' +
        'sits on top of it');
});

test('DoD 2c: every font-size is an absolute px of 15 or more — the relaxed max() form is not allowed here', () => {
    const rules = styleRules(readSetupCss());
    const sizes = [];
    for (const rule of rules) {
        for (const [property, value] of declarations(rule)) {
            if (property !== 'font-size') {
                continue;
            }
            const px = /^(\d+(?:\.\d+)?)px$/.exec(value);
            assert.ok(px,
                'this skin must state an absolute px size. `' + value + '` on ' + rule.selectors.join(', ') +
                ' is either theme-dependent or the T-21 form, which was allowed only in 50-mobile-layout.css ' +
                'because only that file has a user font-size setting to honour');
            assert.ok(Number(px[1]) >= 15,
                'text below 15px on the first screen a new user reads is unreadable: ' + value + ' on ' +
                rule.selectors.join(', '));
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

test('DoD 2e: the skin reaches the wizard, the option card, the login page and the set-password page', () => {
    const code = stripComments(readSetupCss()).replace(/\s+/g, ' ');
    for (const [needle, what] of REQUIRED_HOOKS) {
        assert.equal(code.includes(needle), true,
            'the skin never reaches ' + what + ' (' + needle + '); that screen keeps its desktop sizes');
    }
});

test('DoD 2c: the unbroken skin passes the existing suite, so a red below means the breakage', () => {
    const run = runSkinSuiteOn(readSetupCss());
    assert.equal(run.status, 0,
        'the skin suite must pass on the skin as committed; without this control a broken copy of the ' +
        'suite would make the mutations below look red for the wrong reason:\n' + tail(run.output));
});

test('DoD 2c: changing one 15px to 13px makes the existing suite red', () => {
    const css = readSetupCss();
    const before = css.split('font-size: 15px').length - 1;
    assert.equal(before, 1,
        'expected exactly one `font-size: 15px` in the skin (the option card description), found ' + before +
        ' — either the file changed or this mutation can no longer break it');

    const broken = css.replace('font-size: 15px', 'font-size: 13px');
    assert.notEqual(broken, css, 'the mutation did not apply');

    const run = runSkinSuiteOn(broken);
    assert.notEqual(run.status, 0,
        'the suite stayed green with 13px text on the wizard, so DoD 2c is not actually enforced:\n' +
        tail(run.output));
});

test('DoD 2b: a bare env() in the skin makes the existing suite red', () => {
    const css = readSetupCss();
    const guarded = 'max(var(--safe-area-inset-bottom, env(safe-area-inset-bottom)), 12px)';
    const occurrences = css.split(guarded).length - 1;
    assert.ok(occurrences >= 1, 'the guarded bottom-inset form is gone from the skin: ' + guarded);

    const broken = css.replace(guarded, 'env(safe-area-inset-bottom)');
    assert.notEqual(broken, css, 'the mutation did not apply');

    const run = runSkinSuiteOn(broken);
    assert.notEqual(run.status, 0,
        'the suite stayed green on a bare env() in the setup skin, so DoD 2b is not actually enforced:\n' +
        tail(run.output));
});

test('DoD 2b: a selector without the body.mobile prefix makes the existing suite red', () => {
    const css = readSetupCss();
    const broken = css.replace('body.mobile.setup > .setup-outer-wrapper .setup-container .setup-option-card {',
        '.setup-outer-wrapper .setup-container .setup-option-card {');
    assert.notEqual(broken, css,
        'the mutation did not apply: the `.setup-option-card` rule must exist in the skin, or this case ' +
        'can no longer prove anything');

    const run = runSkinSuiteOn(broken);
    assert.notEqual(run.status, 0,
        'the suite stayed green on an unscoped selector, so DoD 2a is not actually enforced:\n' + tail(run.output));
});

test('DoD 2c: the T-21 max() form is refused in this file, not merely unused', () => {
    const css = readSetupCss();
    const broken = css.replace('font-size: 15px', 'font-size: max(var(--main-font-size, 16px), 15px)');
    assert.notEqual(broken, css, 'the mutation did not apply');

    const run = runSkinSuiteOn(broken);
    assert.notEqual(run.status, 0,
        'the suite accepted the theme-dependent max() form in the setup skin; T-21 relaxed exactly one ' +
        'stylesheet, and this one has no user font-size setting to honour:\n' + tail(run.output));
});
