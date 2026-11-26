// Unit case T-10 - the sync settings page skin (`compatibility/overlay/standalone/55-mobile-sync.css`).
//
// The sync page (`widgets/type_widgets/options/sync.tsx`) is the one settings page a phone has to hold
// a server address in, and the one whose controls were all drawn at desktop size: measured on the
// emulator at 3 physical px per CSS px (`docs/evidence/M3/T-10-sync-page.md`), the three text boxes
// came out 38.3 CSS px tall, the unit picker beside the timeout 38.3, the "Test now" button that
// submits the page 26.3, and the dialog's own back, help and close boxes 35, 35 and 22. None of them
// reaches the 44px a fingertip hits, and none of that shows on a screenshot - a miss is a miss.
//
// Nothing here drives a browser. The assertions read the stylesheet as text, because each property
// this task promises fails silently on the device instead of loudly:
//
//  - A rule not scoped to `body.mobile` leaks into the desktop settings dialog.
//  - A rule that does not name the sync page restyles every options page, and the next task to touch
//    one of them inherits a rule nobody remembers writing.
//  - A bare `env(safe-area-inset-*)` ignores the value the host injects as `--safe-area-inset-*`
//    (`web-host.md` C2, written by `Insets.ets`), so the reserve is 0 on exactly the devices that
//    needed it.
//  - A control left under 44px, or one this file shrinks back under it, is the defect the task fixes.
//
// The file must stay plain (no nesting, no `@import`, no `;` inside a value) so that every selector in
// it can be checked by machine rather than read by eye. A test that skips a construct is the test
// that misses the rule hidden inside it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, '..', '..');
const overlayDir = join(repoRoot, 'compatibility', 'overlay', 'standalone');
const overlayPath = join(overlayDir, '55-mobile-sync.css');
const setupOverlayPath = join(overlayDir, '52-mobile-setup.css');

/**
 * The upstream source that decides which page the overlay may reach.
 *
 * The sync page carries no class of its own - `sync.tsx` renders the same `.tn-card`s into the same
 * `.note-detail-content-widget-content.options` as the other fifteen settings pages - so the only
 * thing telling it apart is the `name` upstream gives its submit button. This file is read to prove
 * that name still exists: rename it upstream and the overlay would stop applying with no symptom
 * other than a phone that is once again full of 38px rows, which is why the check is here.
 */
const upstreamSyncPath = join(repoRoot, 'Trilium-0.107.0', 'Trilium-0.107.0', 'apps', 'client', 'src',
    'widgets', 'type_widgets', 'options', 'sync.tsx');

/** The anchor every page-scoped selector must carry, as it appears in the stylesheet. */
const PAGE_ANCHOR = '[name="test-sync-button"]';

/** The four insets the host injects, and the only way this file may read an `env()` fallback. */
const SAFE_AREA_VARS = [
    '--safe-area-inset-top',
    '--safe-area-inset-bottom',
    '--safe-area-inset-left',
    '--safe-area-inset-right'
];

/** 1 CSS px is 1 vp in this shell, so 44px is the smallest target a fingertip still hits. */
const MIN_TARGET_PX = 44;

/** The smallest text this page may set: below it the descriptions stop being readable outdoors. */
const MIN_FONT_PX = 15;

/**
 * Every kind of control the sync page draws, the selector fragment that has to reach it, and whether
 * the control is a box rather than a full-width row.
 *
 * `square` ones are the icon-sized boxes - the way back, the page's help mark, the two close boxes -
 * which are only as wide as they are tall, so a minimum on one axis alone leaves them as narrow as
 * before. A text box or a full-width button already spans the card, so its height is the only axis
 * that can miss.
 */
const CONTROLS = [
    {
        what: 'the server-address box, the proxy box and the timeout box',
        pattern: /\.form-control(?![-\w])/,
        square: false
    },
    {
        what: 'the time-unit picker beside the timeout box',
        pattern: /\.form-select(?![-\w])/,
        square: false
    },
    {
        what: 'the "Test now" button that submits the page',
        pattern: /\.btn(?!-[-\w])/,
        square: false
    },
    {
        what: 'the way back to the page list and the page help mark',
        pattern: /\.icon-action(?![-\w])/,
        square: true
    },
    {
        what: 'the close box of the dialog, and of the toast that reports the failure',
        pattern: /\.btn-close(?![-\w])/,
        square: true
    }
];

function readOverlay() {
    assert.ok(existsSync(overlayPath), 'the overlay is missing: ' + overlayPath);
    const text = readFileSync(overlayPath, 'utf8');
    assert.ok(text.trim().length > 0, 'the overlay is empty: ' + overlayPath);
    return text;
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

/** The pixel value of a `px` declaration, or null when the value is anything else. */
function pxValue(value) {
    const match = /^(\d+(?:\.\d+)?)px$/.exec(value);
    return match ? Number(match[1]) : null;
}

test('file: the overlay exists, parses into style rules, and loads after the setup skin', () => {
    const css = readOverlay();
    const code = stripComments(css);

    const open = (code.match(/\{/g) || []).length;
    const close = (code.match(/\}/g) || []).length;
    assert.equal(open, close, 'unbalanced braces: ' + open + " '{' against " + close + " '}'");

    const rules = styleRules(css);
    assert.ok(rules.length >= 4, 'expected a real stylesheet, got ' + rules.length + ' rule(s)');
    for (const rule of rules) {
        assert.ok(rule.selectors.length > 0, 'a rule arrived without a selector: ' + rule.declarations.slice(0, 60));
        assert.equal(rule.declarations.includes('{'), false,
            'nested rules are not used in this file, so every selector stays checkable by machine: ' +
            rule.selectors.join(', '));
    }
    assert.equal(/@import/.test(code), false,
        '@import would pull a second copy of upstream CSS in; this file only adds rules of its own');

    // The injection order is the file name (task table, "注入顺序约定"), and this skin has to come
    // after 52-mobile-setup.css: both reach a Bootstrap control inside the settings shell, and the
    // later file is the one whose equal-specificity rule wins.
    const name = '55-mobile-sync.css';
    assert.ok(existsSync(setupOverlayPath), 'the setup skin moved; the load order this file relies on is unproven');
    assert.ok(name > '52-mobile-setup.css',
        name + ' would be injected before 52-mobile-setup.css, so the setup skin could override it');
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
        'these selectors would also apply to the desktop settings dialog: ' + offenders.join(' | '));
});

test('DoD 1: no bare env() - every safe-area read uses var(--safe-area-inset-*, env(...))', () => {
    const offenders = bareEnvUsages(readOverlay());
    assert.deepEqual(offenders, [],
        'the host injects --safe-area-inset-* (web-host.md C2); reading env() first would ignore it: ' +
        offenders.join(' || '));
});

test('scoping: every rule names the sync page, except the one that dresses the error toast', () => {
    const rules = styleRules(readOverlay());
    const offenders = [];
    for (const rule of rules) {
        for (const selector of rule.selectors) {
            const reachesOnlyTheToast = selector.includes('#toast-container');
            if (!reachesOnlyTheToast && !selector.includes(PAGE_ANCHOR)) {
                offenders.push(selector);
            }
        }
    }
    assert.deepEqual(offenders, [],
        'a settings page has no class of its own, so a rule that does not carry ' + PAGE_ANCHOR +
        ' restyles every other page of the dialog too: ' + offenders.join(' | '));
});

test('the page anchor still exists upstream, so this skin cannot go quietly inert', () => {
    assert.ok(existsSync(upstreamSyncPath), 'the upstream sync page is gone: ' + upstreamSyncPath);
    const source = readFileSync(upstreamSyncPath, 'utf8');
    const anchorName = /\[name="([^"]+)"\]/.exec(PAGE_ANCHOR);
    assert.notEqual(anchorName, null, 'PAGE_ANCHOR is not a name attribute selector any more: ' + PAGE_ANCHOR);
    assert.ok(source.includes('name="' + anchorName[1] + '"'),
        'upstream\'s sync page no longer gives its submit button name="' + anchorName[1] +
        '"; every rule in this file is anchored on it, so the skin would stop applying to the page it exists for');
});

test('DoD 2: every control the page draws gets a 44px-or-larger hit area', () => {
    const rules = styleRules(readOverlay());
    const problems = [];
    for (const control of CONTROLS) {
        const covering = rules.filter((rule) => rule.selectors.some((selector) =>
            /^body\.mobile(?![-\w])/.test(selector) && control.pattern.test(selector)));
        if (covering.length === 0) {
            problems.push(control.what + ': no rule reaches it');
            continue;
        }
        const heights = [];
        const widths = [];
        for (const rule of covering) {
            for (const [property, value] of declarations(rule)) {
                const px = pxValue(value);
                if (px === null) {
                    continue;
                }
                if (property === 'min-height') {
                    heights.push(px);
                }
                if (property === 'min-width') {
                    widths.push(px);
                }
            }
        }
        if (heights.length === 0 || Math.max(...heights) < MIN_TARGET_PX) {
            problems.push(control.what + ': min-height is ' + (heights.length === 0 ? 'absent' : Math.max(...heights) + 'px'));
        }
        if (control.square && (widths.length === 0 || Math.max(...widths) < MIN_TARGET_PX)) {
            problems.push(control.what + ': min-width is ' + (widths.length === 0 ? 'absent' : Math.max(...widths) + 'px'));
        }
    }
    assert.deepEqual(problems, [],
        'on this page a miss is a miss: every control has to reach ' + MIN_TARGET_PX + ' CSS px: ' +
        problems.join(' | '));
});

test('DoD 2: nothing in this file sets a control back under 44px, or text under 15px', () => {
    const rules = styleRules(readOverlay());
    const problems = [];
    for (const rule of rules) {
        const selector = rule.selectors.join(', ');
        for (const [property, value] of declarations(rule)) {
            const px = pxValue(value);
            if (px === null) {
                continue;
            }
            if ((property === 'height' || property === 'max-height' || property === 'max-width') &&
                px < MIN_TARGET_PX) {
                problems.push(property + ': ' + value + ' on ' + selector);
            }
            if (property === 'font-size' && px < MIN_FONT_PX) {
                problems.push('font-size: ' + value + ' on ' + selector);
            }
        }
    }
    assert.deepEqual(problems, [],
        'the page is read by finger and in daylight, so no fixed box under ' + MIN_TARGET_PX +
        'px and no text under ' + MIN_FONT_PX + 'px: ' + problems.join(' | '));
});

test('the file wins by specificity, not by !important', () => {
    const css = readOverlay();
    const codeLines = blankComments(css).split(/\r?\n/);
    const flagged = codeLines
        .map((code, index) => (code.includes('!important') ? index + 1 : 0))
        .filter((line) => line > 0);
    assert.deepEqual(flagged, [],
        'the overlay is injected ahead of upstream\'s bundle, so it wins by carrying one more class ' +
        'than the rule it beats - not by !important, which would paint over the next theme too (line(s) ' +
        flagged.join(', ') + ')');
});
