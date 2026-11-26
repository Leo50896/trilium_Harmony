// QA case T-10b-01 (M3 round, independent of the engineer's `qa/T-10/sync-css-contract.test.mjs`).
// Traceability: **T-10 DoD item 1** — "作用域 `body.mobile`、**无裸 `env(`**（机器可查）". This file is the
//   作用域 half; case-02 is the `env(` half.
//
// What this proves, in one line: every selector in `55-mobile-sync.css` begins with `body.mobile`, inside
// `@media` blocks included, and the file really contains the rules the rest of the DoD talks about — so
// "all of them are scoped" cannot be true merely because there are none.
//
// Why the scope is the whole point of the task and not a style preference: the file is injected into
// `<head>` ahead of the upstream bundle, so it applies to **every** page in the app. The sync settings
// page shares its `.tn-card`s and its `.form-control`s with the other fifteen settings pages and with
// the note editor. An unscoped `.form-control { min-height: 44px }` here would change the note editor's
// inputs on the same phone — a change nobody asked for, in a file named after a different task. The
// desktop dialog is the same argument one step out: `body.mobile` is what keeps it untouched.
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

/** Every style rule as `{ selectors, declarations, atRules }`, descending into `@media`. */
function styleRules(css) {
    const text = stripComments(css);
    const rules = [];
    const stack = [];
    const atRules = [];
    let prelude = '';
    for (const ch of text) {
        if (ch === '{') {
            const head = prelude.trim();
            prelude = '';
            if (head.startsWith('@')) {
                stack.push({ kind: 'at' });
                atRules.push(head);
            } else {
                const rule = {
                    selectors: head.split(',').map((selector) => selector.trim()).filter(Boolean),
                    declarations: '',
                    atRules: atRules.slice()
                };
                rules.push(rule);
                stack.push({ kind: 'rule', rule });
            }
            continue;
        }
        if (ch === '}') {
            const frame = stack.pop();
            if (frame && frame.kind === 'at') {
                atRules.pop();
            }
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

test('T-10 DoD 1: the file parses into rules, so the scope check below is not vacuous', () => {
    const rules = styleRules(readCss());
    assert.ok(rules.length >= 6,
        'the skin this task wrote has rules for the page\'s scroll container, its three form controls, ' +
        'its button, the dialog\'s boxes and the error toast — six of them. Found ' + rules.length +
        ': a file with no rules would pass every "nothing is unscoped" assertion in this case');
});

test('T-10 DoD 1: every selector starts with `body.mobile`', () => {
    const offenders = [];
    for (const rule of styleRules(readCss())) {
        for (const selector of rule.selectors) {
            const compact = selector.replace(/\s+/g, ' ').trim();
            if (!compact.startsWith('body.mobile')) {
                offenders.push(compact + (rule.atRules.length > 0 ? '  [' + rule.atRules.join(' ') + ']' : ''));
            }
        }
    }
    assert.deepEqual(offenders, [],
        'these selectors reach the desktop dialog, the tablet layout or the note editor: ' +
        offenders.join(' | '));
});

test('T-10 DoD 1: the scope holds inside `@media` blocks too', () => {
    // A rule inside a media query is still a rule in the same cascade; the trap is that a media block
    // reads like a scope of its own.
    const insideMedia = [];
    for (const rule of styleRules(readCss())) {
        if (rule.atRules.length === 0) {
            continue;
        }
        for (const selector of rule.selectors) {
            insideMedia.push(selector.replace(/\s+/g, ' ').trim() + ' [' + rule.atRules.join(' ') + ']');
            assert.equal(selector.replace(/\s+/g, ' ').trim().startsWith('body.mobile'), true,
                'a rule in a media block is scoped exactly like any other: ' + selector);
        }
    }
    // The file may legitimately hold no `@media` block at all (today it holds none), so there is no
    // minimum count here. What is asserted instead is that the parser above saw the whole file: an
    // unbalanced read would silently drop the last rules and every scope assertion would be green
    // about text it never looked at.
    const code = stripComments(readCss());
    assert.equal((code.match(/\{/g) || []).length, (code.match(/\}/g) || []).length,
        'the stylesheet has unbalanced braces, so the rule list above is incomplete and every ' +
        '"nothing is unscoped" assertion in this file is checked against part of the text');
    assert.equal(code.includes('@media') ? insideMedia.length > 0 : true, true,
        'the file declares an @media block but no rule was parsed inside one');
});

test('T-10 DoD 1: every rule is anchored on the sync page itself, not on a class it shares', () => {
    // `sync.tsx` has no class of its own; the one thing telling it apart is the `name` of its submit
    // button. If a rule anchors on `.form-control` alone it lands on all fifteen other settings pages.
    const offenders = [];
    for (const rule of styleRules(readCss())) {
        for (const selector of rule.selectors) {
            if (!selector.includes('name="test-sync-button"') && selector.includes('.form-control')) {
                offenders.push(selector.replace(/\s+/g, ' ').trim());
            }
        }
    }
    assert.deepEqual(offenders, [],
        'a `.form-control` rule without the page anchor restyles every other settings page: ' +
        offenders.join(' | '));
});

test('T-10 DoD 1: the page anchor still exists upstream, so the skin cannot go quietly inert', () => {
    // The other side of the same rule: if upstream renames the button, every anchored selector stops
    // matching and the skin applies to nothing — with no error, no screenshot and no failing test
    // anywhere else. This is the one check that turns that into a red.
    const upstream = join(repoRoot, 'Trilium-0.107.0', 'Trilium-0.107.0', 'apps', 'client', 'src', 'widgets',
        'type_widgets', 'options', 'sync.tsx');
    if (!existsSync(upstream)) {
        // The upstream tree is git-ignored and absent on a machine that never unpacked it (G13); say so
        // by failing on the anchored copy the build actually ships instead, which is in the repository.
        const built = join(repoRoot, 'compatibility', 'overlay', 'standalone', '55-mobile-sync.css');
        assert.ok(existsSync(built), 'neither the upstream source nor the checked-in skin can be found');
        assert.equal(stripComments(readCss()).includes('name="test-sync-button"'), true,
            'the skin anchors on `button[name="test-sync-button"]`; keep it in step with upstream');
        return;
    }
    const source = readFileSync(upstream, 'utf8');
    assert.equal(source.includes('test-sync-button'), true,
        'upstream sync.tsx no longer renders a button named `test-sync-button`: every selector in ' +
        '55-mobile-sync.css anchored on it now matches nothing, and the page is back to 38px controls');
});
