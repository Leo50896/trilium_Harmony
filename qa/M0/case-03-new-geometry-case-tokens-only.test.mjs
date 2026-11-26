// M0 / C-03 - new-geometry-case-tokens-only. Milestone-level case (qa/M0).
// Traceability: PRD v4 M0 DoD 10 as Corrections C-4 restates it ("a newly written geometry case
// whose asserted values are read only from `compatibility/spec/tokens.json`, and no literal px left
// where the tokenised properties live"), and the 15 declarations of `tokens-spec.md` v8 section
// "被 token 化属性"; case C-03 of M0-plan, section 4.
//
// What this case proves, in one line: this file IS the new geometry case DoD 10 asks for - every
// expectation in it comes out of the token table through `readTokens()` / `findToken()`, the file
// carries no literal px of its own - and, in the same run, the 15 declarations the spec names carry
// their `var(--tn-*)` and no digit-then-px anywhere, while the declarations the spec deliberately
// left alone still hold their literal px (the prohibition did not spill past the 15).
//
// The half only a person can judge: that the 15 declarations the spec lists are the right ones -
// that this is the geometry a finger actually meets on the tree screen. Look at `tokens-spec.md` v8
// "被 token 化属性" (15 rows with file:line) beside `compatibility/overlay/standalone/57-mobile-tree.css`
// and `50-mobile-layout.css`, and at the rendered tree screen on the emulator. This case pins the
// half a machine can hold: same declarations, same values, no literals left behind.
//
// Why that self-check is here and not a separate file: M0 DoD 10 is a claim about what QA can write
// after this job - "the next geometry case reads the table, not a guess between two numbers". The
// cheapest honest proof of that claim is a geometry case written that way, whose own text is then
// scanned for a hard-coded size. A file that has to grow a literal to pass would fail its own check.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { readTokens, findToken } from '../../compatibility/build/tokens.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, '..', '..');

const TOKENS_FILE = 'compatibility/spec/tokens.json';
const TREE_CSS = 'compatibility/overlay/standalone/57-mobile-tree.css';
const LAYOUT_CSS = 'compatibility/overlay/standalone/50-mobile-layout.css';
/** A digit run followed by the px unit: the thing a tokenised declaration may not contain. */
const LITERAL_PX = /[0-9]+px/g;

const repoPath = (relative) => join(repoRoot, relative);
const repoText = (relative) => readFileSync(repoPath(relative), `utf8`);

// The whole point of the case: the table, read the way the app's own readers read it.
const table = readTokens(repoPath(TOKENS_FILE));

/** One slot out of the table, or a failure that names it. */
function slot(name) {
    const token = findToken(table, name);
    assert.ok(token !== undefined, 'the token table has no slot `' + name + '`; the geometry case has nothing to read');
    return token;
}

/** The size a length token states, as a number: the table's value without its unit. */
const sizeOf = (token) => Number.parseFloat(token.value);

const rowHeight = slot('tree.row-height');
const toggleSize = slot('tree.toggle-size');
const indentStep = slot('tree.indent-step');
const paneSize = slot('bottombar.pane-size');
const buttonMargin = slot('bottombar.button-margin');
const offsetFloor = slot('bottombar.offset');

const treeCss = repoText(TREE_CSS);
const layoutCss = repoText(LAYOUT_CSS);

/** Comments out, spaces in their place, so a size written in prose is never read as a declaration. */
function stripComments(css) {
    return css.replace(/\/\*[\s\S]*?\*\//g, (comment) => comment.replace(/[^\n]/g, ' '));
}

function escapePattern(text) {
    return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** The bodies of the rules whose selector is exactly this one (a selector list is not matched). */
function ruleBodies(css, selector) {
    const pattern = selector.split(/\s+/).map(escapePattern).join('[ \\t\\r\\n]+') + '[ \\t\\r\\n]*\\{([^}]*)\\}';
    return [...stripComments(css).matchAll(new RegExp(pattern, 'g'))].map((match) => match[1]);
}

/** Every declaration of `property` inside one rule body. */
function propertyValues(body, property) {
    const pattern = '(?:^|[;{\\s])' + escapePattern(property) + '\\s*:([^;]+);';
    return [...body.matchAll(new RegExp(pattern, 'g'))].map((match) => match[1].trim());
}

/**
 * The declarations `tokens-spec.md` v8 names, with the value each one must hold. Every expected
 * value is built from the table above - not one number in this list is typed here.
 */
const SPEC_DECLARATIONS = [
    { file: TREE_CSS, selector: 'body.mobile .tn-tree-row', property: 'min-height', expect: `var(${rowHeight.cssVar})` },
    { file: TREE_CSS, selector: 'body.mobile .tn-tree-toggle', property: 'flex', expect: `0 0 var(${toggleSize.cssVar})` },
    { file: TREE_CSS, selector: 'body.mobile .tn-tree-toggle', property: 'min-width', expect: `var(${toggleSize.cssVar})` },
    { file: TREE_CSS, selector: 'body.mobile .tn-tree-toggle', property: 'min-height', expect: `var(${toggleSize.cssVar})` },
    { file: TREE_CSS, selector: 'body.mobile .tn-tree-toggle-spacer', property: 'flex', expect: `0 0 var(${toggleSize.cssVar})` },
    ...[0, 1, 2, 3, 4, 5].map((level) => ({
        file: TREE_CSS,
        selector: 'body.mobile .tn-indent-' + sizeOf(indentStep) * level,
        property: 'padding-inline-start',
        expect: `calc(var(${indentStep.cssVar}) * ${level})`,
    })),
    { file: TREE_CSS, selector: 'body.mobile .tn-tree-loading', property: 'min-height', expect: `var(${rowHeight.cssVar})` },
    {
        file: LAYOUT_CSS,
        // The one declaration whose rule carries a selector list (the widget root and the dropdown
        // portal beside it), so it is found by its property and its selector list is checked below.
        selector: 'body.mobile #root-widget',
        selectorList: ['body.mobile #root-widget', '.tn-dropdown-portal'],
        anyRule: true,
        property: '--mobile-bottom-offset',
        expect: `max(var(--safe-area-inset-bottom, env(safe-area-inset-bottom)), var(${offsetFloor.cssVar}))`,
    },
    { file: LAYOUT_CSS, selector: 'body.mobile #mobile-bottom-bar', property: '--launcher-pane-horiz-size', expect: `var(${paneSize.cssVar})` },
    { file: LAYOUT_CSS, selector: 'body.mobile #mobile-bottom-bar', property: '--launcher-pane-horiz-button-margin', expect: `var(${buttonMargin.cssVar})` },
];

/** The declarations the spec deliberately left as literals - they must still be literals. */
const WHITELIST_DECLARATIONS = [
    { file: LAYOUT_CSS, selector: 'body.mobile #detail-container .title-row', property: 'height' },
    { file: LAYOUT_CSS, selector: 'body.mobile #detail-container .title-row .icon-action', property: 'min-width' },
    { file: LAYOUT_CSS, selector: 'body.mobile #mobile-sidebar-wrapper .mobile-navigator-row', property: 'min-height' },
    { file: LAYOUT_CSS, selector: 'body.mobile #mobile-sidebar-wrapper .mobile-navigator-toolbar-button', property: 'min-height' },
];

/** Resolve one spec declaration against the file it lives in; returns its value or a complaint. */
function readSpecDeclaration(entry) {
    const css = entry.file === TREE_CSS ? treeCss : layoutCss;
    if (entry.anyRule === true) {
        // Found by its property alone, because its rule carries a selector list. The property must
        // be declared exactly once in the file, and the rule it sits in must name every selector the
        // spec names for it.
        const clean = stripComments(css);
        const pattern = new RegExp('(?:^|[;{\\s])' + escapePattern(entry.property) + '\\s*:([^;]+);', 'g');
        const matches = [...clean.matchAll(pattern)];
        if (matches.length !== 1) {
            return {
                complaint: entry.file + ': `' + entry.property + '` is declared ' + matches.length + ' times (1 expected)',
            };
        }
        const before = clean.slice(0, matches[0].index);
        const open = before.lastIndexOf('{');
        const close = before.lastIndexOf('}');
        const selectorList = before.slice(close + 1, open);
        const missing = entry.selectorList.filter((name) => !selectorList.includes(name));
        if (missing.length > 0) {
            return { complaint: entry.file + ': `' + entry.property + '` sits under `' + selectorList.trim() + '`, which does not name ' + JSON.stringify(missing) };
        }
        return { value: matches[0][1].trim() };
    }
    const bodies = ruleBodies(css, entry.selector);
    if (bodies.length !== 1) {
        return { complaint: entry.file + ': selector `' + entry.selector + '` matches ' + bodies.length + ' rules (1 expected)' };
    }
    const values = propertyValues(bodies[0], entry.property);
    if (values.length !== 1) {
        return {
            complaint:
                entry.file + ': `' + entry.selector + '` declares `' + entry.property + '` ' + values.length + ' times (1 expected)',
        };
    }
    return { value: values[0] };
}

test('C-03: the 15 declarations the spec names carry their token, and no literal px', () => {
    assert.equal(
        SPEC_DECLARATIONS.length,
        15,
        'tokens-spec.md v8 "被 token 化属性" names 15 declarations; this case checks ' + SPEC_DECLARATIONS.length
    );

    const problems = [];
    for (const entry of SPEC_DECLARATIONS) {
        const read = readSpecDeclaration(entry);
        if (read.complaint !== undefined) {
            problems.push(read.complaint);
            continue;
        }
        if (read.value !== entry.expect) {
            problems.push(entry.file + ': `' + entry.selector + ' { ' + entry.property + ': ' + read.value + ' }` is not `' + entry.expect + '`');
        }
        const literals = read.value.match(LITERAL_PX);
        if (literals !== null) {
            problems.push(entry.file + ': `' + entry.selector + ' { ' + entry.property + ': ' + read.value + ' }` still holds ' + literals.join(', '));
        }
    }
    assert.deepEqual(problems, [], 'a tokenised declaration is not the table\'s:\n  ' + problems.join('\n  '));
});

test('C-03: each indent level is the token value times the level, with no gap in the ladder', () => {
    const step = sizeOf(indentStep);
    assert.ok(step > 0, 'the table states a zero indent step (' + indentStep.value + '); the ladder below cannot mean anything');

    const found = [];
    const problems = [];
    for (let level = 0; level <= 5; level += 1) {
        const className = 'body.mobile .tn-indent-' + step * level;
        const bodies = ruleBodies(treeCss, className);
        if (bodies.length !== 1) {
            problems.push('`' + className + '` matches ' + bodies.length + ' rules; the ladder needs exactly one per level');
            continue;
        }
        const values = propertyValues(bodies[0], 'padding-inline-start');
        const expected = 'calc(var(' + indentStep.cssVar + ') * ' + level + ')';
        if (values.length !== 1 || values[0] !== expected) {
            problems.push('`' + className + '` indents by ' + JSON.stringify(values) + ', expected `' + expected + '`');
            continue;
        }
        found.push(level);
    }
    assert.deepEqual(found, [0, 1, 2, 3, 4, 5], 'the five indent levels are the table value times 1 to 5, plus the zero level');
    assert.deepEqual(problems, [], 'the indent ladder is not the token arithmetic:\n  ' + problems.join('\n  '));

    // Printed, never asserted: tokens-spec.md makes the derived button box a reading aid only.
    console.log(
        'C-03: token arithmetic as read from ' + TOKENS_FILE + ':\n' +
            '  row height ' + rowHeight.value + ', toggle ' + toggleSize.value + ', indent step ' + indentStep.value + '\n' +
            '  indent ladder ' + found.map((level) => level + ' -> ' + step * level).join(', ') + '\n' +
            '  button box (printed only) ' + (sizeOf(paneSize) - 2 * sizeOf(buttonMargin)) + ', offset floor ' + offsetFloor.value
    );
});

test('C-03: the declarations the spec left alone still hold their literal, so nothing spilled past the 15', () => {
    const problems = [];
    for (const entry of WHITELIST_DECLARATIONS) {
        const read = readSpecDeclaration(entry);
        if (read.complaint !== undefined) {
            problems.push(read.complaint);
            continue;
        }
        // A literal, and that is the point: the spec whitens these by name, so a token here would
        // mean the prohibition was applied wider than the 15 declarations it is about.
        if (!/^[0-9]+px$/.test(read.value)) {
            problems.push(
                entry.file + ': `' + entry.selector + ' { ' + entry.property + ': ' + read.value + ' }` is not a literal px, ' +
                    'but tokens-spec.md leaves this one alone'
            );
        }
    }
    assert.deepEqual(problems, [], 'a whitelisted declaration moved:\n  ' + problems.join('\n  '));
});

test('C-03: this new geometry case carries no literal px of its own', () => {
    const source = repoText('qa/M0/case-03-new-geometry-case-tokens-only.test.mjs');

    const literals = source.match(LITERAL_PX) ?? [];
    assert.deepEqual(
        literals,
        [],
        'this case must take every size from the table; it holds ' + literals.length + ' literal px: ' + literals.join(', ')
    );

    // And it really reads the table - not a constant that happens to match today.
    assert.ok(source.includes('readTokens('), 'the case does not call readTokens()');
    assert.ok(source.includes('findToken('), 'the case does not call findToken()');
    assert.ok(source.includes(indentStep.cssVar) === false, 'the case names a css variable literally instead of reading it');

    console.log(
        'C-03: ' + table.tokens.length + ' slots in the table, ' + SPEC_DECLARATIONS.length +
            ' tokenised declarations checked, 0 literal px in this file'
    );
});
