// QA case T-10b-04 (M3 round).
// Traceability: **T-10 DoD items 1 and 2 as the cascade decides them** — the file is injected into `<head>`
//   *ahead of* the upstream bundle (`compatibility/README.md`, load order 55), so an equal-specificity
//   declaration here loses, and the fix only exists if it wins without `!important`. Contract:
//   `web-host.md` (injection order) and the same rule `qa/T-05` and `qa/T-11` keep for their CSS.
//
// What this proves, in one line: the sync skin contains no `!important` at all, and it does not need one —
// every rule is anchored on a specificity that the upstream stylesheet it beats cannot match.
//
// Why "no !important" is a DoD-2 question and not taste: a `min-height: 44px !important` written to win a
// fight today keeps winning after the reason is gone. The next upstream release that changes
// `.form-control`, or the user's own theme, then cannot override this file without a second
// `!important` in a third place. The rule here is the one the crew already applies everywhere: win on
// specificity, which is visible in the selector, or do not win at all.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, '..', '..');
const SYNC_CSS = join(repoRoot, 'compatibility', 'overlay', 'standalone', '55-mobile-sync.css');

function readCss() {
    assert.ok(existsSync(SYNC_CSS), 'the sync-page skin is missing: ' + SYNC_CSS);
    return readFileSync(SYNC_CSS, 'utf8');
}

function stripComments(css) {
    return css.replace(/\/\*[\s\S]*?\*\//g, ' ');
}

test('T-10 DoD 1/2: there is no `!important` in the code of the file', () => {
    // Checked on the code, not on the raw text: the file's own header comment says the words "there is no
    // `!important` anywhere in this file" (line 30), and a check that counted the comment as an offence
    // would red on the documentation of the rule. What the DoD cares about is a declaration.
    const offenders = stripComments(readCss()).split(/\r?\n/)
        .map((line, index) => ({ line: line.trim(), number: index + 1 }))
        .filter((entry) => entry.line.includes('!important'));
    assert.deepEqual(offenders.map((entry) => entry.number + ': ' + entry.line), [],
        'this file wins on specificity; an `!important` outlives the reason it was added and makes the ' +
        'next upstream release unable to override it');
});

test('T-10 DoD 1/2: the rule is written down in the file it applies to, so the next reader sees it', () => {
    // The complement of the check above, and the same convention `qa/T-22b` uses: the prohibition is
    // stated where a person edits, not only in a task table that lives outside the repository.
    assert.equal(readCss().includes('!important'), true,
        'the header comment no longer states the rule; if it was removed this case must be re-read, ' +
        'because the check above then passes for a file whose style nobody wrote down');
});

/** How many class, attribute and pseudo hooks a selector carries — its "steps above a bare class". */
function hooks(selector) {
    const classes = (selector.match(/\.[\w-]+/g) || []).length;
    const attributes = (selector.match(/\[[^\]]+\]/g) || []).length;
    const pseudos = (selector.match(/:(?!:)[\w-]+/g) || []).length;
    return classes + attributes + pseudos;
}

test('T-10 DoD 1/2: every rule out-specifies a bare class, which is all upstream can match on here', () => {
    // The mechanism that lets the file win without force. `body.mobile` is one class; the page anchor
    // `[name="test-sync-button"]` is an attribute; the dialog classes are classes. A rule with three or
    // more of them cannot be beaten by upstream's own `.form-control`, which has one.
    const css = stripComments(readCss());
    const selectors = [...css.matchAll(/([^{}]+)\{/g)]
        .map((match) => match[1].trim())
        .filter((prelude) => prelude.length > 0 && !prelude.startsWith('@'))
        .flatMap((prelude) => prelude.split(',').map((selector) => selector.trim()))
        .filter(Boolean);

    assert.ok(selectors.length >= 7,
        'the file\'s rule list came out as ' + selectors.length + ' selectors — too few to be the whole file');

    const weak = selectors
        .filter((selector) => hooks(selector) < 3)
        .map((selector) => selector + '  (hooks=' + hooks(selector) + ')');
    assert.deepEqual(weak, [],
        'a selector with fewer than three hooks (body.mobile, a dialog class, the page anchor) is not ' +
        'reliably deeper than the upstream rule it has to beat, and losing means the declaration does ' +
        'nothing at all: ' + weak.join(' | '));
});

test('T-10 DoD 2: the 44px fix is the only thing this file would have to win, and it carries the anchor', () => {
    // The declarations DoD 2 is about, and the selector each sits on. If one of them ever moved to a
    // shallower selector it would stop applying — with no symptom except a control back at 38px.
    const css = stripComments(readCss());
    const blocks = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)];
    const sized = blocks.filter((match) => /min-(height|width)\s*:\s*44px/.test(match[2]));
    assert.ok(sized.length >= 3,
        'the controls are made tappable in at least three rules (form controls, the buttons, the dialog ' +
        'boxes); found ' + sized.length);
    for (const match of sized) {
        const selector = match[1].trim();
        assert.equal(selector.includes('body.mobile'), true,
            'a 44px rule that is not phone-scoped resizes the desktop dialog: ' + selector);
        assert.equal(selector.includes('options-dialog') || selector.includes('#toast-container'), true,
            'and it has to name the dialog (or the toast container, which is a portal beside it), or it ' +
            'is not on this page at all: ' + selector);
    }
});
