// QA case T-10b-03 (M3 round, independent of the engineer's `qa/T-10/sync-css-contract.test.mjs`).
// Traceability: **T-10 DoD item 2** — "每个 `input`/`button` 命中区 **≥ 44 CSS px**"; the numbers come from
//   the task row's own measurement (`T-10-sync-page.md`, 1 CSS px = 3 physical px): the address, proxy
//   and timeout boxes were 38.3 CSS px tall, the time-unit picker 38.3, "Test now" 26.3, and the dialog's
//   back button, help mark and close box 35, 35 and 22.
//
// What this proves, in one line: every control the page draws has a rule that makes its hit area at
// least 44 CSS px on both axes, and nothing in the file sets any control or any text back under those
// numbers — with each of the five measured controls named, so "the small one was forgotten" is a red.
//
// Why 44 and why both axes: 44 CSS px is 44 vp in this shell, the smallest target a fingertip reliably
// hits, and a control that is 44 tall and 22 wide is still a miss. Why the count: the defect this task
// fixes is five controls at once, measured one by one; a case that only checks "some rule says 44px"
// passes while four of the five stay unusable.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, '..', '..');
const SYNC_CSS = join(repoRoot, 'compatibility', 'overlay', 'standalone', '55-mobile-sync.css');

/** The smallest fingertip target, in CSS px (= vp in this shell). */
const MIN_TARGET = 44;

/** The smallest body text this crew allows (T-21's floor, and `71-sync-status.css` keeps it too). */
const MIN_TEXT = 15;

/**
 * The five controls `T-10-sync-page.md` measured under 44 CSS px, each with the selector fragment that
 * has to carry its rule. `square` marks the ones the evidence measured short on **both** axes (the
 * dialog's back button, help mark and close box: 35, 35 and 22 CSS px wide as well as tall); the three
 * form controls were short on height only, because Bootstrap already draws them full width.
 */
const MEASURED = [
    { name: 'the server-address / proxy / timeout boxes (38.3 CSS px tall)', fragment: '.form-control', square: false },
    { name: 'the time-unit picker beside the timeout (38.3 CSS px tall)', fragment: '.form-select', square: false },
    { name: '"Test now", the page\'s one action (26.3 CSS px tall)', fragment: '.btn', square: false },
    { name: 'the dialog\'s way back and its help mark (35 x 35 CSS px)', fragment: '.icon-action', square: true },
    { name: 'the dialog\'s close box (22 x 22 CSS px)', fragment: '.btn-close', square: true }
];

function readCss() {
    assert.ok(existsSync(SYNC_CSS), 'the sync-page skin is missing: ' + SYNC_CSS);
    return readFileSync(SYNC_CSS, 'utf8');
}

function stripComments(css) {
    return css.replace(/\/\*[\s\S]*?\*\//g, ' ');
}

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
                const rule = { selectors: head.split(',').map((s) => s.trim()).filter(Boolean), declarations: '' };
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

function declarations(rule) {
    const pairs = rule.declarations.split(';').map((part) => part.trim()).filter(Boolean).map((part) => {
        const colon = part.indexOf(':');
        return colon === -1 ? [part, ''] : [part.slice(0, colon).trim(), part.slice(colon + 1).trim()];
    });
    const last = new Map();
    for (const [property, value] of pairs) {
        last.set(property, value);
    }
    return last;
}

/** A CSS length in px, or null when the value is not a bare px length. */
function pxOf(value) {
    const match = /^(-?\d+(?:\.\d+)?)px$/.exec(String(value).trim());
    return match ? Number(match[1]) : null;
}

test('T-10 DoD 2: each of the five measured controls is 44px tall, and the square ones 44px wide', () => {
    const rules = styleRules(readCss());
    const missing = [];
    for (const control of MEASURED) {
        const hits = rules.filter((rule) => rule.selectors.some((selector) => selector.includes(control.fragment)));
        if (hits.length === 0) {
            missing.push(control.name + ' — no rule names `' + control.fragment + '` at all');
            continue;
        }
        const tallest = Math.max(...hits.map((rule) => {
            const declared = declarations(rule);
            return Math.max(pxOf(declared.get('min-height')) ?? 0, pxOf(declared.get('height')) ?? 0);
        }));
        const widest = Math.max(...hits.map((rule) => {
            const declared = declarations(rule);
            return Math.max(pxOf(declared.get('min-width')) ?? 0, pxOf(declared.get('width')) ?? 0);
        }));
        if (tallest < MIN_TARGET) {
            missing.push(control.name + ' — its tallest rule declares ' + tallest + 'px, under ' + MIN_TARGET +
                ': ' + hits.map((rule) => rule.selectors.join(',') + ' { ' +
                    [...declarations(rule)].map(([p, v]) => p + ': ' + v).join('; ') + ' }').join(' / '));
        }
        if (control.square && widest < MIN_TARGET) {
            // The evidence measured these three short on the width axis too (35, 35, 22 CSS px). A rule
            // that only fixes their height leaves a 22px-wide close box, which is the same miss.
            missing.push(control.name + ' — it is a square target, so it needs ' + MIN_TARGET +
                'px across as well, and it declares ' + widest + 'px');
        }
    }
    assert.deepEqual(missing, [],
        'these controls are still under the fingertip target the task exists for: ' + missing.join(' | '));
});

test('T-10 DoD 2: nothing in the file sets a control back under 44px', () => {
    // The guard against a later rule quietly undoing the fix. `height`, `max-height` and `width` are all
    // read: a `height: 38px` on `.form-control` beats a `min-height: 44px` written earlier in the file.
    const offenders = [];
    for (const rule of styleRules(readCss())) {
        const declared = declarations(rule);
        for (const property of ['height', 'max-height', 'width', 'max-width', 'min-height', 'min-width']) {
            const value = declared.get(property);
            if (value === undefined) {
                continue;
            }
            const px = pxOf(value);
            if (px !== null && px < MIN_TARGET) {
                offenders.push(rule.selectors.join(', ') + ' { ' + property + ': ' + value + ' }');
            }
        }
    }
    assert.deepEqual(offenders, [],
        'a control sized under ' + MIN_TARGET + 'px is the defect this task fixed: ' + offenders.join(' | '));
});

test('T-10 DoD 2: no rule drops the text of this page under 15px', () => {
    const offenders = [];
    for (const rule of styleRules(readCss())) {
        const value = declarations(rule).get('font-size');
        if (value === undefined) {
            continue;
        }
        const px = pxOf(value);
        // A `max(var(--main-font-size, 16px), 15px)` form is what the overlay uses elsewhere and is
        // accepted by construction; only a bare number under the floor is an offence.
        if (px !== null && px < MIN_TEXT) {
            offenders.push(rule.selectors.join(', ') + ' { font-size: ' + value + ' }');
        }
        if (/max\(/.test(value) && !/,\s*1[5-9]px\s*\)/.test(value)) {
            const floor = /max\([^)]*,\s*(\d+(?:\.\d+)?)px\s*\)/.exec(value);
            if (floor && Number(floor[1]) < MIN_TEXT) {
                offenders.push(rule.selectors.join(', ') + ' { font-size: ' + value + ' }');
            }
        }
    }
    assert.deepEqual(offenders, [],
        'the phone\'s body text floor is ' + MIN_TEXT + 'px (T-21); this page may not go under it: ' +
        offenders.join(' | '));
});

test('T-10 DoD 2: the submit button is a real target and not only a tall label', () => {
    // "Test now" was 26.3 CSS px because Bootstrap's micro size carries no vertical padding. A `padding`
    // fix alone would make it look right and stay untappable at the edges, so both axes are asserted on
    // the rule that names `.btn` — which is what the page's submit is.
    const btn = styleRules(readCss()).filter((rule) => rule.selectors.some((selector) => /\.btn(?![\w-])/.test(selector)));
    assert.ok(btn.length > 0, 'no rule makes the page\'s buttons tappable');
    const declared = new Map();
    for (const rule of btn) {
        for (const [property, value] of declarations(rule)) {
            declared.set(property, value);
        }
    }
    assert.ok((pxOf(declared.get('min-height')) ?? 0) >= MIN_TARGET,
        'min-height on the button: ' + declared.get('min-height'));
    // The width of a button with a label on it comes from the label, so a `min-width` is not required —
    // but if the file states one, it may not state a smaller number than the target.
    if (declared.has('min-width')) {
        assert.ok((pxOf(declared.get('min-width')) ?? 0) >= MIN_TARGET,
            'min-width on the button, when stated, is at least the target: ' + declared.get('min-width'));
    }
});

test('T-10 DoD 2: the numbers are minima, so a longer label or a bigger theme still fits', () => {
    // `min-height` and not `height`: the page's address box grows to two lines on a narrow phone, and a
    // fixed height would clip the top of the text instead of the target being big.
    for (const rule of styleRules(readCss())) {
        const declared = declarations(rule);
        for (const property of ['height', 'width']) {
            const value = declared.get(property);
            const px = pxOf(value);
            if (px !== null && px >= MIN_TARGET) {
                assert.fail('`' + property + ': ' + value + '` on ' + rule.selectors.join(', ') + ' is a ' +
                    'fixed size, not a minimum: a two-line address or a larger system font is clipped ' +
                    'rather than allowed to grow. Use min-' + property);
            }
        }
    }
});
