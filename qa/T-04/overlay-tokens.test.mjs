// Contract case T-04 - the two overlay stylesheets read their sizes out of
// `compatibility/spec/tokens.json` instead of writing the numbers a second time.
//
// `docs/design/api/tokens-spec.md` v8 section 4 (「被 token 化属性」) names **fifteen declarations** in
// `50-mobile-layout.css` and `57-mobile-tree.css`, one `file:line` each, and the expression each of
// them has to become. This case proves the three things that section's own contract-test paragraph
// asks for, and each of the three fails silently on the device rather than loudly:
//
//  1. Each of the fifteen reads `var(--tn-…)` - the six indent steps read
//     `calc(var(--tn-tree-indent-step) * N)` - so a number lives in one place only. A declaration
//     that keeps its literal looks exactly like a correct one until somebody edits the JSON and the
//     screen does not move.
//  2. Every `var(--tn-…)` the two files name is a `cssVar` the JSON actually declares. A mistyped
//     custom property is not an error the engine reports: the declaration is dropped, the property
//     falls back to whatever the next stylesheet says, and no console line says why.
//  3. **Zero visual change.** Whatever each declaration carried in `v0.1.0` must still be what it
//     computes to. The expectation is derived from `tokens.json` (that is what the `var()` resolves
//     to) and compared against the `v0.1.0` table written out below, never against a second copy of
//     the numbers inside the CSS - a copy of the CSS cannot notice that the CSS changed.
//
// The ban is exactly fifteen declarations wide and no wider. The same-value literals beside them -
// `.title-row`'s 52, `.icon-action`'s 44, the tree's 4/8/18 - have no token and stay literals this
// round (`tokens-spec.md` v8's line under the table, ADR 0002 v3's 「范围」). The last case here is
// that fence, so a tidy-minded edit that tokenises one of them goes red as well.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const overlayDir = join(repoRoot, 'compatibility', 'overlay', 'standalone');
const specPath = join(repoRoot, 'compatibility', 'spec', 'tokens.json');

const LAYOUT = '50-mobile-layout.css';
const TREE = '57-mobile-tree.css';

// ---------------------------------------------------------------------------
// The fifteen declarations, and the v0.1.0 literal each one carried
// ---------------------------------------------------------------------------

/**
 * One row per declaration of `tokens-spec.md` v8 section 4, in that table's order.
 *
 * `reads` is the exact declaration value the section asks for, `token` is the `cssVar` behind it,
 * and `v010` is the literal the declaration carried in `v0.1.0`:
 *
 *   `v0.1.0` = the tree this job started from, `compatibility/overlay/standalone/57-mobile-tree.css`
 *   and `.../50-mobile-layout.css`, as quoted column by column in `tokens-spec.md` v8's section 4
 *   table (「换成」column) and in ADR 0002 v3's 「值从哪来」 - six of them have a CSS source,
 *   `tree.indent-step` is multiplied out for the five steps, and `N = 0` is `0px`.
 *
 * `specLine` is only a hint for a failure message: the lookup below keys on selector + property, so a
 * declaration that moved ten lines down still fails (or passes) for its own reason instead of the
 * line number's.
 */
const SITES = [
    { file: TREE, selector: 'body.mobile .tn-tree-row', property: 'min-height',
        token: '--tn-tree-row-height', reads: 'var(--tn-tree-row-height)', v010: '48px', specLine: 33 },
    { file: TREE, selector: 'body.mobile .tn-tree-toggle', property: 'flex',
        token: '--tn-tree-toggle-size', reads: '0 0 var(--tn-tree-toggle-size)', v010: '44px', specLine: 53 },
    { file: TREE, selector: 'body.mobile .tn-tree-toggle', property: 'min-width',
        token: '--tn-tree-toggle-size', reads: 'var(--tn-tree-toggle-size)', v010: '44px', specLine: 54 },
    { file: TREE, selector: 'body.mobile .tn-tree-toggle', property: 'min-height',
        token: '--tn-tree-toggle-size', reads: 'var(--tn-tree-toggle-size)', v010: '44px', specLine: 55 },
    { file: TREE, selector: 'body.mobile .tn-tree-toggle-spacer', property: 'flex',
        token: '--tn-tree-toggle-size', reads: '0 0 var(--tn-tree-toggle-size)', v010: '44px', specLine: 66 },
    { file: TREE, selector: 'body.mobile .tn-indent-0', property: 'padding-inline-start',
        token: '--tn-tree-indent-step', reads: 'calc(var(--tn-tree-indent-step) * 0)', v010: '0px',
        step: 0, specLine: 92 },
    { file: TREE, selector: 'body.mobile .tn-indent-16', property: 'padding-inline-start',
        token: '--tn-tree-indent-step', reads: 'calc(var(--tn-tree-indent-step) * 1)', v010: '16px',
        step: 1, specLine: 96 },
    { file: TREE, selector: 'body.mobile .tn-indent-32', property: 'padding-inline-start',
        token: '--tn-tree-indent-step', reads: 'calc(var(--tn-tree-indent-step) * 2)', v010: '32px',
        step: 2, specLine: 100 },
    { file: TREE, selector: 'body.mobile .tn-indent-48', property: 'padding-inline-start',
        token: '--tn-tree-indent-step', reads: 'calc(var(--tn-tree-indent-step) * 3)', v010: '48px',
        step: 3, specLine: 104 },
    { file: TREE, selector: 'body.mobile .tn-indent-64', property: 'padding-inline-start',
        token: '--tn-tree-indent-step', reads: 'calc(var(--tn-tree-indent-step) * 4)', v010: '64px',
        step: 4, specLine: 108 },
    { file: TREE, selector: 'body.mobile .tn-indent-80', property: 'padding-inline-start',
        token: '--tn-tree-indent-step', reads: 'calc(var(--tn-tree-indent-step) * 5)', v010: '80px',
        step: 5, specLine: 112 },
    { file: TREE, selector: 'body.mobile .tn-tree-loading', property: 'min-height',
        token: '--tn-tree-row-height', reads: 'var(--tn-tree-row-height)', v010: '48px', specLine: 121 },
    // The `12px` inside `max()` only - the safe-area half of that value is the host's, not a size.
    { file: LAYOUT, selector: 'body.mobile #root-widget', property: '--mobile-bottom-offset',
        token: '--tn-bottombar-offset-floor',
        reads: 'max(var(--safe-area-inset-bottom, env(safe-area-inset-bottom)), var(--tn-bottombar-offset-floor))',
        v010: '12px', specLine: 55 },
    { file: LAYOUT, selector: 'body.mobile #mobile-bottom-bar', property: '--launcher-pane-horiz-size',
        token: '--tn-bottombar-pane-size', reads: 'var(--tn-bottombar-pane-size)', v010: '54px',
        specLine: 68 },
    { file: LAYOUT, selector: 'body.mobile #mobile-bottom-bar',
        property: '--launcher-pane-horiz-button-margin',
        token: '--tn-bottombar-button-margin', reads: 'var(--tn-bottombar-button-margin)', v010: '8px',
        specLine: 69 }
];

/**
 * The same-value literals this round must leave alone: `tokens-spec.md` v8's list under the table
 * ("不动的举例") plus the neighbours in the same two files that carry a value one of the fifteen also
 * carries (the tree's `4px`/`8px`/`18px`, the row's `12px`, the toolbar button's `8px 12px`).
 *
 * They are here because the failure this fence prevents is not "the CSS broke" but "the CSS kept
 * working while a number nobody tokenised started depending on a token": the next edit of the JSON
 * then moves a title bar it was never meant to touch, and the diff says nothing.
 */
const KEPT_LITERALS = [
    { file: LAYOUT, selector: 'body.mobile #detail-container .title-row', property: 'height', value: '52px' },
    { file: LAYOUT, selector: 'body.mobile #detail-container .title-row', property: 'min-height', value: '52px' },
    { file: LAYOUT, selector: 'body.mobile #detail-container .title-row .icon-action', property: 'min-width', value: '44px' },
    { file: LAYOUT, selector: 'body.mobile #detail-container .title-row .icon-action', property: 'min-height', value: '44px' },
    { file: LAYOUT, selector: 'body.mobile #detail-container .classic-toolbar-island', property: '--mobile-toolbar-button-size', value: '44px' },
    { file: LAYOUT, selector: 'body.mobile #detail-container .classic-toolbar-island', property: 'min-height', value: '44px' },
    { file: LAYOUT, selector: 'body.mobile #mobile-sidebar-wrapper .mobile-navigator-row', property: 'min-height', value: '52px' },
    { file: LAYOUT, selector: 'body.mobile #mobile-sidebar-wrapper .mobile-navigator-row', property: 'padding-block', value: '12px' },
    { file: LAYOUT, selector: 'body.mobile #mobile-sidebar-wrapper .mobile-navigator-toolbar-button', property: 'min-height', value: '44px' },
    { file: LAYOUT, selector: 'body.mobile #mobile-sidebar-wrapper .mobile-navigator-toolbar-button', property: 'padding-inline', value: '8px 12px' },
    { file: TREE, selector: 'body.mobile .tn-tree-row', property: 'gap', value: '4px' },
    { file: TREE, selector: 'body.mobile .tn-tree-row', property: 'padding-inline-end', value: '8px' },
    { file: TREE, selector: 'body.mobile .tn-tree-toggle', property: 'font-size', value: '18px' },
    { file: TREE, selector: 'body.mobile .tn-tree-loading', property: 'gap', value: '8px' },
    { file: TREE, selector: 'body.mobile .tn-tree-loading', property: 'padding-inline-start', value: '8px' }
];

// ---------------------------------------------------------------------------
// Reading the stylesheets
// ---------------------------------------------------------------------------

/** An overlay file's text, with the same existence guard every other case in `qa/` uses. */
function readOverlay(fileName) {
    const path = join(overlayDir, fileName);
    assert.ok(existsSync(path), 'the overlay is missing: ' + path);
    const text = readFileSync(path, 'utf8');
    assert.ok(text.trim().length > 0, 'the overlay is empty: ' + path);
    return text;
}

/** Comments blanked, newlines kept, so a character offset still maps to the line it came from. */
function blankComments(css) {
    return css.replace(/\/\*[\s\S]*?\*\//g, (comment) => comment.replace(/[^\n]/g, ' '));
}

function lineAt(text, offset) {
    let line = 1;
    for (let i = 0; i < offset && i < text.length; i += 1) {
        if (text[i] === '\n') {
            line += 1;
        }
    }
    return line;
}

/**
 * Every declaration of one file as `{ file, selectors, property, value, line }`, descending into
 * `@media`. Both files are flat (no nested rules, no `@import` - `qa/T-05` holds the layout file to
 * that), so a selector can be read out of the prelude between two braces without a real parser.
 */
function parseDeclarations(fileName) {
    const text = blankComments(readOverlay(fileName));
    const out = [];
    const stack = [];
    let prelude = '';

    const register = (open) => {
        let cursor = 0;
        for (const part of open.body.split(';')) {
            const partStart = open.bodyStart + cursor;
            cursor += part.length + 1; // the ';' that split() removed
            const trimmed = part.trim();
            if (!trimmed) {
                continue;
            }
            const colon = trimmed.indexOf(':');
            if (colon === -1) {
                continue;
            }
            const leadIn = part.search(/\S/);
            out.push({
                file: fileName,
                selectors: open.selectors,
                property: trimmed.slice(0, colon).trim(),
                value: trimmed.slice(colon + 1).trim(),
                line: lineAt(text, partStart + Math.max(0, leadIn))
            });
        }
    };

    for (let i = 0; i < text.length; i += 1) {
        const ch = text[i];
        if (ch === '{') {
            const head = prelude.trim();
            prelude = '';
            if (head.startsWith('@')) {
                stack.push(null); // an at-rule: its body holds style rules, not declarations
            } else {
                stack.push({ selectors: head.split(',').map((s) => s.trim()).filter(Boolean), body: '', bodyStart: i + 1 });
            }
            continue;
        }
        if (ch === '}') {
            const open = stack.pop();
            if (open) {
                register(open);
            }
            prelude = '';
            continue;
        }
        const innermost = stack.length > 0 ? stack[stack.length - 1] : null;
        if (innermost) {
            innermost.body += ch;
        } else {
            prelude += ch;
        }
    }
    return out;
}

const declarationsByFile = new Map();
function declarationsOf(fileName) {
    if (!declarationsByFile.has(fileName)) {
        declarationsByFile.set(fileName, parseDeclarations(fileName));
    }
    return declarationsByFile.get(fileName);
}

/**
 * The one declaration a row of `SITES`/`KEPT_LITERALS` names. Keyed on selector + property rather
 * than on a line number, and it insists on exactly one hit: two rules setting the same property under
 * the same selector would mean the second silently wins, whichever one this case happened to read.
 */
function locate(row) {
    const key = row.file + ' ' + row.selector + ' { ' + row.property + ' }';
    const hits = declarationsOf(row.file)
        .filter((decl) => decl.selectors.includes(row.selector) && decl.property === row.property);
    assert.equal(hits.length, 1,
        'expected exactly one `' + key + '` in ' + row.file + ', found ' + hits.length +
        (hits.length > 0 ? ' at line(s) ' + hits.map((decl) => decl.line).join(', ') : ''));
    return hits[0];
}

function where(decl) {
    return decl.file + ':' + decl.line;
}

/** The `--tn-*` custom properties a file names inside `var(`, in the order they appear. */
function varNamesIn(fileName) {
    const text = blankComments(readOverlay(fileName));
    const names = [];
    for (const match of text.matchAll(/var\(\s*(--[A-Za-z0-9-]+)/g)) {
        names.push(match[1]);
    }
    return names;
}

function tokenTable() {
    assert.ok(existsSync(specPath), 'the token table is missing: ' + specPath);
    const table = JSON.parse(readFileSync(specPath, 'utf8'));
    assert.equal(table.schema, 1, 'tokens-spec section Format: the table opens with `schema: 1`');
    assert.ok(Array.isArray(table.tokens) && table.tokens.length > 0,
        'the token table declares no token: ' + specPath);
    return table;
}

/** A CSS length in px as a number, or `null` when the value is not one (`48px` -> 48). */
function pxNumber(value) {
    const match = /^(-?\d+(?:\.\d+)?)px$/.exec(String(value).trim());
    return match ? Number(match[1]) : null;
}

function formatPx(number) {
    // The values here are whole pixels; `Number()` keeps 48 * 2 from arriving as `96.00000000000001`.
    return String(Number(number.toFixed(4))) + 'px';
}

// ---------------------------------------------------------------------------
// Cases
// ---------------------------------------------------------------------------

test('DoD 1: the fifteen declarations of tokens-spec v8 section 4 are all found, once each', () => {
    assert.equal(SITES.length, 15, 'tokens-spec v8 section 4 names fifteen declarations, this case has ' + SITES.length);
    const keys = new Set();
    for (const site of SITES) {
        const key = site.file + ' ' + site.selector + ' { ' + site.property + ' }';
        assert.equal(keys.has(key), false, 'the table lists the same declaration twice: ' + key);
        keys.add(key);
        locate(site); // asserts exactly one hit, with the file and the lines it did find
    }
    // A stylesheet that stopped parsing (an unbalanced brace) would make every case below pass
    // vacuously, so the parse itself is asserted once here.
    for (const fileName of [LAYOUT, TREE]) {
        const parsed = parseDeclarations(fileName);
        assert.ok(parsed.length >= 10, fileName + ' parsed into only ' + parsed.length + ' declaration(s)');
        for (const decl of parsed) {
            assert.ok(decl.selectors.length > 0, fileName + ':' + decl.line + ' has a declaration with no selector');
        }
    }
});

test('DoD 1 + 3: each of the fifteen reads its token - no v0.1.0 literal is left in a declaration', () => {
    const offenders = [];
    for (const site of SITES) {
        const decl = locate(site);
        if (decl.value !== site.reads) {
            offenders.push(where(decl) + ' ' + site.selector + ' { ' + site.property + ': ' + decl.value + ' }' +
                ' - expected `' + site.reads + '` (tokens-spec v8 section 4, row at :' + site.specLine + ')');
        }
    }
    assert.deepEqual(offenders, [],
        'these declarations still carry their own value instead of the token:\n  ' + offenders.join('\n  '));
});

test('DoD 1: not one of the fifteen declares a px literal any more', () => {
    // The section's own words: "15 条声明一处不留字面值". No value among them is a number - they are
    // a `var()`, a `calc()` over one, or the `max()` whose floor is one - so any `Npx` in one of
    // them is a number written a second time, whatever the number is.
    const offenders = [];
    for (const site of SITES) {
        const decl = locate(site);
        const literal = /(?<![\w.])\d+(?:\.\d+)?px\b/.exec(decl.value);
        if (literal) {
            offenders.push(where(decl) + ' ' + site.selector + ' { ' + site.property + ': ' + decl.value + ' }' +
                ' still carries `' + literal[0] + '`; in v0.1.0 that value was ' + site.v010);
        }
    }
    assert.deepEqual(offenders, [],
        'tokens-spec v8 section 4 bans the literal at exactly these fifteen declarations:\n  ' +
        offenders.join('\n  '));
});

test('DoD 2: every var(--tn-*) either overlay uses is a cssVar that tokens.json declares', () => {
    const declared = new Set(tokenTable().tokens.map((token) => token.cssVar));
    const unknown = [];
    let used = 0;
    for (const fileName of [LAYOUT, TREE]) {
        for (const name of varNamesIn(fileName)) {
            if (!name.startsWith('--tn-')) {
                continue; // the theme's own `--main-*` / `--safe-area-*` vars belong to upstream and the host
            }
            used += 1;
            if (!declared.has(name)) {
                unknown.push(fileName + ' reads `' + name + '`, which tokens.json never declares');
            }
        }
    }
    assert.deepEqual(unknown, [],
        'a custom property nobody declares is not an error the engine reports - the declaration is ' +
        'dropped and the property keeps whatever the next stylesheet said:\n  ' + unknown.join('\n  '));
    assert.ok(used >= SITES.length,
        'the two overlays should name at least the fifteen tokens, found ' + used + ' var(--tn-*) read(s)');
});

test('DoD 4: zero visual change - each of the fifteen still computes to its v0.1.0 literal', () => {
    // What each declaration resolves to is what `tokens.json` says, because that is the file the
    // build renders into `05-tokens.css`. The six indent steps multiply that one value, which is
    // what the `calc()` in the stylesheet does in the engine (v8 section Data and consistency).
    const byVar = new Map(tokenTable().tokens.map((token) => [token.cssVar, token]));
    const drifted = [];
    for (const site of SITES) {
        const token = byVar.get(site.token);
        assert.ok(token, 'tokens.json declares no `' + site.token + '`, so `' + site.reads + '` resolves to nothing');
        const base = pxNumber(token.value);
        assert.notEqual(base, null,
            '`' + site.token + '` must be a length for its declarations to be one, found ' + JSON.stringify(token.value));
        const resolvesTo = site.step === undefined ? formatPx(base) : formatPx(base * site.step);
        if (resolvesTo !== site.v010) {
            drifted.push(site.file + ' ' + site.selector + ' { ' + site.property + ' } resolves to ' +
                resolvesTo + ', but v0.1.0 painted ' + site.v010 +
                (site.step === undefined ? '' : ' (' + token.value + ' x ' + site.step + ')'));
        }
    }
    assert.deepEqual(drifted, [],
        'v8 section 4 promises zero visual change; these would move a pixel:\n  ' + drifted.join('\n  '));
});

test('DoD 1: the ban stops at the fifteen - the same-value literals beside them are untouched', () => {
    const changed = [];
    for (const kept of KEPT_LITERALS) {
        const decl = locate(kept);
        if (decl.value !== kept.value) {
            changed.push(where(decl) + ' ' + kept.selector + ' { ' + kept.property + ': ' + decl.value + ' }' +
                ' - this one has no token and must stay ' + kept.value + ' this round');
        }
    }
    assert.deepEqual(changed, [],
        'tokens-spec v8 section 4 and ADR 0002 v3 limit this change to the fifteen declarations:\n  ' +
        changed.join('\n  '));
});
