// QA case T-53-1 — the bottom bar's own frame survives the revert to upstream.
// Traceability: T-53 DoD item 3 (the bar goes back to upstream's 54/8/38), carrying the two
//   non-numeric halves of the suites T-53 retires: T-42 DoD 2 (the gesture strip stays reserved) and
//   T-50 DoD 2 (the bar keeps its own fill, its 1px top border and its reserve, and nothing narrows
//   it). Their numeric halves (48/40 row, 0 margin, even distribution, 40px floor) were superseded by
//   CRD 0024, so `qa/T-42/bar-height.test.mjs` and `qa/T-50/bar-centering.test.mjs` are deleted rather
//   than weakened. These two assertions are still true after the revert and were worth keeping: they
//   are about the bar existing as the bar, not about the row height that changed.
//
// What this proves, in one line: the overlay still paints the bottom bar edge to edge - background,
// top border, gesture-strip reserve - and adds nothing that narrows it, so "the bar went back to
// upstream's size" cannot have quietly removed the bar itself along with T-42/T-50's sizing rules.
//
// What it cannot prove: the rendered fill and the 12px reserve on a device. No browser runs here
// (qa/gaps.md G1); T-53's device evidence covers the measured geometry.
//
// The reserve's floor used to be the literal `12px` in this case's copy of the guarded value. T-04 moved
// it into `compatibility/spec/tokens.json` as `bottombar.offset`, so the stylesheet now reads
// `var(--tn-bottombar-offset-floor)` (tokens-spec v8 section 4, row 13) and the guarded form below is
// assembled from that token's own `cssVar`. CRD 0008 is what moved this case onto the table; the
// token's value is pinned by `qa/T-04`'s own DoD 4 case, so it is not restated here.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { findToken, readTokens } from '../../compatibility/build/tokens.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, '..', '..');
const OVERLAY_PATH = join(repoRoot, 'compatibility', 'overlay', 'standalone', '50-mobile-layout.css');

/** The one table the reserve's floor lives in now (`docs/design/api/tokens-spec.md` v8). */
const TOKENS = readTokens(join(repoRoot, 'compatibility', 'spec', 'tokens.json'));

/** The `cssVar` of the token named `name`; a slot that is gone is a failure, not a silent skip. */
function cssVarOf(name) {
    const token = findToken(TOKENS, name);
    assert.ok(token, 'tokens.json declares no `' + name + '`, so the value the overlay reads has no home ' +
        '(E_UNKNOWN_SLOT, tokens-spec v8 section Rules)');
    return token.cssVar;
}

function readOverlay() {
    assert.ok(existsSync(OVERLAY_PATH), 'the overlay is missing: ' + OVERLAY_PATH);
    const text = readFileSync(OVERLAY_PATH, 'utf8');
    assert.ok(text.trim().length > 0, 'the overlay is empty: ' + OVERLAY_PATH);
    return text;
}

function stripComments(css) {
    return css.replace(/\/\*[\s\S]*?\*\//g, ' ');
}

/** Every rule in the file as `{ selectors, body }`; `@media` preludes yield no body of their own, so
 *  the flat pass below still returns the rules nested inside them. */
function styleRules(css) {
    const code = stripComments(css);
    const rules = [];
    for (const match of code.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
        rules.push({
            selectors: match[1].split(',').map((selector) => selector.trim()).filter(Boolean),
            body: match[2]
        });
    }
    return rules;
}

/** `[property, value]` pairs of one rule body. */
function declarations(body) {
    return body
        .split(';')
        .map((part) => part.trim())
        .filter(Boolean)
        .map((part) => {
            const colon = part.indexOf(':');
            return colon === -1 ? [part, ''] : [part.slice(0, colon).trim(), part.slice(colon + 1).trim()];
        });
}

/** The last value declared for `property` by a rule whose selector list has one matching `matches`. */
function lastValue(rules, matches, property) {
    const hits = [];
    for (const rule of rules) {
        if (!rule.selectors.some(matches)) {
            continue;
        }
        for (const [name, value] of declarations(rule.body)) {
            if (name === property) {
                hits.push(value.replace(/\s*!important\s*$/, ''));
            }
        }
    }
    return hits.length > 0 ? hits[hits.length - 1] : undefined;
}

/** The bar's own rule (`body.mobile #mobile-bottom-bar`), not a rule that reaches into it. */
const theBarAlone = (selector) => selector.trim() === 'body.mobile #mobile-bottom-bar';

test('T-42 DoD 2 (carried): the gesture strip stays reserved through --mobile-bottom-offset, floored at 12px', () => {
    const code = stripComments(readOverlay());
    // The floor is the token `bottombar.offset` since T-04 (tokens-spec v8 section 4, row 13), so the
    // guarded form is built from that token's `cssVar`: the reserve still has to be
    // `max(var(--safe-area-inset-bottom, env(safe-area-inset-bottom)), <the floor>)`, and a literal left
    // in its place - or the wrong token - fails here.
    const guarded = new RegExp('--mobile-bottom-offset:\\s*max\\(\\s*var\\(--safe-area-inset-bottom,\\s*' +
        'env\\(safe-area-inset-bottom\\)\\)\\s*,\\s*var\\(\\s*' + cssVarOf('bottombar.offset') + '\\s*\\)\\s*\\)');
    assert.ok(guarded.test(code),
        'the reserve must stay max(var(--safe-area-inset-bottom, env(safe-area-inset-bottom)), ' +
        'var(--tn-bottombar-offset-floor)): ArkWeb reports a bottom inset of 0 (T-05 evidence §1.3), so ' +
        'without the floored reserve the bar sits on the gesture strip - the bug T-05 fixed and T-53 has ' +
        'no reason to reopen');
});

test('T-50 DoD 2 (carried): the bar keeps its own fill, its 1px top border and its reserve, and nothing narrows it', () => {
    const rules = styleRules(readOverlay());

    // The fill is the bar's, not the items': the bar keeps its own background, its 1px top border and
    // its reserve, and nothing narrows it. T-53 reverts the sizing rules inside it, not the bar.
    assert.ok(lastValue(rules, theBarAlone, 'background-color'),
        'the bar must keep painting its own background - the full-width fill is the bar');
    assert.match(lastValue(rules, theBarAlone, 'border-top') ?? '', /^1px\b/,
        'the bar keeps its 1px top border, which is what marks where the chrome ends: ' +
        lastValue(rules, theBarAlone, 'border-top'));
    assert.equal(lastValue(rules, theBarAlone, 'padding-bottom'), 'var(--mobile-bottom-offset)',
        'the bar keeps reserving the gesture strip through --mobile-bottom-offset: ' +
        lastValue(rules, theBarAlone, 'padding-bottom'));

    const narrowing = ['width', 'max-width', 'margin-inline', 'margin-left', 'margin-right', 'padding-inline', 'left', 'right'];
    const offenders = [];
    for (const rule of rules) {
        if (!rule.selectors.some(theBarAlone)) {
            continue;
        }
        for (const [property, value] of declarations(rule.body)) {
            if (narrowing.includes(property)) {
                offenders.push(property + ': ' + value);
            }
        }
    }
    assert.deepEqual(offenders, [],
        'nothing may narrow the bar itself; what is inside it moves: ' + offenders.join(' | '));
});
