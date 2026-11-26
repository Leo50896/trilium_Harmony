// QA case C-21 - T-04 DoD items 1, 2 and 3.
//
// Traces to: `docs/tasks/tasks.md` T-04 DoD item 1 (「15 条声明一处不留字面值，禁令只针对这 15 处」),
// item 2 (「每个 `var(--tn-*)` 都能在 `tokens.json` 里找到」) and item 3 (「缩进档位用
// `calc(var(--tn-tree-indent-step) * N)`」), judged against `docs/design/api/tokens-spec.md` v8
// section 「被 token 化属性」, whose table names the fifteen declarations by `file:line`.
//
// Proves: of those fifteen declarations, and of nothing else, (a) not one still carries a px literal,
// (b) every `--tn-*` custom property it reads is a `cssVar` that `compatibility/spec/tokens.json`
// declares, and (c) each of the six indent steps is written `calc(var(--tn-tree-indent-step) * N)`
// with the multiplier that class stands for - so a number lives in the JSON and nowhere else.
//
// Why each of those three is worth a case of its own:
//
//  - A declaration left with its literal is not broken. It paints the right pixel today. It only
//    stops following the token table, and nothing on the device, in the build or in a screenshot
//    says so. The ban is exactly fifteen declarations wide (`tokens-spec.md` v8's line under its
//    table: 「不动」的举例 lists the same-value literals beside them), so a case that banned `Npx`
//    across the two files would be red on purpose-kept numbers and would teach everyone to ignore it.
//  - A mistyped custom property is not an error the engine reports: the declaration is dropped, the
//    property keeps whatever the next stylesheet said, and the screen still renders.
//  - `calc(… * 1)` typed as `1px` is valid CSS, is dropped, and is invisible - and the five indent
//    steps are the one place where the token is multiplied rather than substituted.
//
// The reader below is line based on purpose: both overlays are flat, one declaration per line, which
// `qa/T-05/overlay-css-contract.test.mjs` already pins for the layout file (no nesting, no `;` inside
// a value). That shape is asserted here too, so a file that stops having it fails loudly instead of
// making this case's `grep` blind.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const overlayDir = join(repoRoot, 'compatibility', 'overlay', 'standalone');
const specPath = join(repoRoot, 'compatibility', 'spec', 'tokens.json');

const TREE = '57-mobile-tree.css';
const LAYOUT = '50-mobile-layout.css';

// ---------------------------------------------------------------------------
// The fifteen declarations, in the order `tokens-spec.md` v8's table lists them
// ---------------------------------------------------------------------------

/**
 * One row per declaration of `tokens-spec.md` v8 section 「被 token 化属性」.
 *
 * `no` is the table's own row number, `specLine` its `file:line` column, `selector` + `property`
 * are how the declaration is found (a line number is a hint, not an identity: a comment added
 * above the rule must not turn a correct declaration red), `token` is the `cssVar` the section's
 * 「换成」column names, and `step` is the `N` of the indent rows 6-11 (absent on the other ten).
 */
const SITES = [
    { no: 1, file: TREE, selector: 'body.mobile .tn-tree-row', property: 'min-height',
        token: '--tn-tree-row-height', specLine: 33 },
    { no: 2, file: TREE, selector: 'body.mobile .tn-tree-toggle', property: 'flex',
        token: '--tn-tree-toggle-size', specLine: 53 },
    { no: 3, file: TREE, selector: 'body.mobile .tn-tree-toggle', property: 'min-width',
        token: '--tn-tree-toggle-size', specLine: 54 },
    { no: 4, file: TREE, selector: 'body.mobile .tn-tree-toggle', property: 'min-height',
        token: '--tn-tree-toggle-size', specLine: 55 },
    { no: 5, file: TREE, selector: 'body.mobile .tn-tree-toggle-spacer', property: 'flex',
        token: '--tn-tree-toggle-size', specLine: 66 },
    { no: 6, file: TREE, selector: 'body.mobile .tn-indent-0', property: 'padding-inline-start',
        token: '--tn-tree-indent-step', step: 0, specLine: 92 },
    { no: 7, file: TREE, selector: 'body.mobile .tn-indent-16', property: 'padding-inline-start',
        token: '--tn-tree-indent-step', step: 1, specLine: 96 },
    { no: 8, file: TREE, selector: 'body.mobile .tn-indent-32', property: 'padding-inline-start',
        token: '--tn-tree-indent-step', step: 2, specLine: 100 },
    { no: 9, file: TREE, selector: 'body.mobile .tn-indent-48', property: 'padding-inline-start',
        token: '--tn-tree-indent-step', step: 3, specLine: 104 },
    { no: 10, file: TREE, selector: 'body.mobile .tn-indent-64', property: 'padding-inline-start',
        token: '--tn-tree-indent-step', step: 4, specLine: 108 },
    { no: 11, file: TREE, selector: 'body.mobile .tn-indent-80', property: 'padding-inline-start',
        token: '--tn-tree-indent-step', step: 5, specLine: 112 },
    { no: 12, file: TREE, selector: 'body.mobile .tn-tree-loading', property: 'min-height',
        token: '--tn-tree-row-height', specLine: 121 },
    // Row 13 is the `12px` inside `max()` only: the safe-area half of that value is the host's, not
    // a size, and `tokens-spec.md` v8 puts the token on the floor.
    { no: 13, file: LAYOUT, selector: 'body.mobile #root-widget', property: '--mobile-bottom-offset',
        token: '--tn-bottombar-offset-floor', specLine: 55 },
    { no: 14, file: LAYOUT, selector: 'body.mobile #mobile-bottom-bar',
        property: '--launcher-pane-horiz-size', token: '--tn-bottombar-pane-size', specLine: 68 },
    { no: 15, file: LAYOUT, selector: 'body.mobile #mobile-bottom-bar',
        property: '--launcher-pane-horiz-button-margin', token: '--tn-bottombar-button-margin',
        specLine: 69 }
];

/** The six indent rows, which are the only ones that multiply instead of substituting. */
const INDENT_SITES = SITES.filter((site) => site.step !== undefined);

// ---------------------------------------------------------------------------
// Reading the two overlays, one declaration per line
// ---------------------------------------------------------------------------

/** `[declaration, ':', value, ';']` - the shape every line inside a rule body must have. */
const DECLARATION_LINE = /^([-A-Za-z][-A-Za-z0-9]*)\s*:\s*(.+);$/;

function readOverlay(fileName) {
    const path = join(overlayDir, fileName);
    assert.ok(existsSync(path), 'the overlay is missing: ' + path);
    const text = readFileSync(path, 'utf8');
    assert.ok(text.trim().length > 0, 'the overlay is empty: ' + path);
    return text;
}

/**
 * Comments blanked, newlines kept, so a character offset and a line number still agree - and so
 * `16px a level` inside a comment can never be read as a declaration value.
 */
function blankComments(css) {
    return css.replace(/\/\*[\s\S]*?\*\//g, (comment) => comment.replace(/[^\n]/g, ' '));
}

/**
 * Every declaration of one overlay as `{ file, selectors, property, value, line, text }`, descending
 * into `@media`. `line` is 1-based and points at the declaration's own line, which is what makes a
 * failure message printable as a `grep -n` hit.
 *
 * `text` is the raw source line with comments blanked - the scope of the `[0-9]+px` grep, exactly as
 * wide as the declaration and no wider.
 */
function parseDeclarations(fileName, text) {
    const code = blankComments(text === undefined ? readOverlay(fileName) : text).split(/\r?\n/);
    const out = [];
    const stack = []; // a style rule `{ selectors }`, or `null` for an at-rule's body
    let prelude = '';

    for (let index = 0; index < code.length; index += 1) {
        const lineNo = index + 1;
        const line = code[index].trim();
        if (line === '') {
            continue;
        }
        const open = stack.length > 0 ? stack[stack.length - 1] : null;

        if (open) {
            if (line === '}') {
                stack.pop();
                prelude = '';
                continue;
            }
            const match = DECLARATION_LINE.exec(line);
            assert.ok(match,
                fileName + ':' + lineNo + ' is not a one-line `property: value;` declaration: `' + line + '`. ' +
                'This case reads the file that way, and `qa/T-05/overlay-css-contract.test.mjs` pins the same ' +
                'shape (no nesting, no `;` inside a value) for the layout file.');
            out.push({
                file: fileName,
                line: lineNo,
                selectors: open.selectors,
                property: match[1],
                value: match[2].trim(),
                text: line
            });
            continue;
        }

        // Outside any rule body: collect the selector list until its `{`. A selector list may be
        // spread over lines (`body.mobile #root-widget,` then `body.mobile > .tn-dropdown-portal {`),
        // so the prelude is accumulated as text and split on commas once, not line by line.
        if (line === '}') {
            stack.pop(); // the end of the at-rule body this rule sat in
            prelude = '';
            continue;
        }
        const brace = line.indexOf('{');
        if (brace === -1) {
            prelude += ' ' + line;
            continue;
        }
        const head = line.slice(0, brace).trim();
        const selectors = (prelude + ' ' + head)
            .split(',')
            .map((selector) => selector.trim())
            .filter(Boolean);
        prelude = '';
        stack.push(head.startsWith('@') ? null : { selectors });
    }
    return out;
}

/** The one declaration a row names, or a failure that says what was found instead. */
function findDeclaration(site, declarations) {
    const hits = declarations.filter((declaration) =>
        declaration.property === site.property && declaration.selectors.includes(site.selector));
    assert.equal(hits.length, 1,
        'row ' + site.no + ' of tokens-spec v8 section 4 is `' + site.file + '` ' + site.selector +
        ' { ' + site.property + ' }` (line ' + site.specLine + ' in the table); found ' + hits.length +
        ' such declaration(s)' +
        (hits.length > 0 ? ' at line(s) ' + hits.map((hit) => hit.line).join(', ') : ''));
    return hits[0];
}

/** Where a declaration is, in the shape `grep -n` prints. */
function at(declaration) {
    return declaration.file + ':' + declaration.line;
}

/** The `--tn-*` custom properties a declaration value reads. */
function tokenVarsIn(value) {
    return Array.from(value.matchAll(/var\(\s*(--tn-[A-Za-z0-9-]+)/g), (match) => match[1]);
}

/** The px literals a declaration value carries (`48px`, `.5px`), as written. */
function pxLiteralsIn(value) {
    return Array.from(value.matchAll(/(?<![\w.-])(\d+(?:\.\d+)?)px\b/g), (match) => match[0]);
}

function tokenTable() {
    assert.ok(existsSync(specPath), 'the token table is missing: ' + specPath);
    const table = JSON.parse(readFileSync(specPath, 'utf8'));
    assert.equal(table.schema, 1, 'tokens-spec section Format: the table opens with `schema: 1`');
    assert.ok(Array.isArray(table.tokens) && table.tokens.length > 0,
        'the token table declares no token: ' + specPath);
    return table;
}

// ---------------------------------------------------------------------------
// The three checks, as functions over a text, so the last case can break one on purpose
// ---------------------------------------------------------------------------

/**
 * DoD item 1: not one of the fifteen declarations carries a px literal.
 *
 * The ban is fifteen declarations wide. A px literal anywhere else in the two files is not this
 * case's business - `tokens-spec.md` v8 lists those same-value literals as 「不动」 this round - so
 * they are neither failed here nor rewritten into an allow list that would have to be maintained.
 */
function literalProblems(fileName, text, declarations) {
    const problems = [];
    for (const site of SITES.filter((row) => row.file === fileName)) {
        const declaration = findDeclaration(site, declarations);
        const literals = pxLiteralsIn(declaration.value);
        if (literals.length > 0) {
            problems.push(at(declaration) + ': `' + declaration.property + ': ' + declaration.value + '` ' +
                'still carries ' + literals.join(', ') + ' - tokens-spec v8 section 4 row ' + site.no +
                ' asks for a value built from `' + site.token + '`');
        }
    }
    return problems;
}

/** DoD item 2: every `--tn-*` those fifteen read is a `cssVar` the table declares. */
function unknownVars(fileName, text, declarations, declaredVars) {
    const problems = [];
    for (const site of SITES.filter((row) => row.file === fileName)) {
        const declaration = findDeclaration(site, declarations);
        const names = tokenVarsIn(declaration.value);
        if (names.length === 0) {
            problems.push(at(declaration) + ': `' + declaration.property + ': ' + declaration.value + '` ' +
                'reads no token at all (tokens-spec v8 section 4 row ' + site.no + ')');
        }
        for (const name of names) {
            if (!declaredVars.has(name)) {
                problems.push(at(declaration) + ': reads `' + name + '`, which compatibility/spec/tokens.json ' +
                    'never declares - the engine drops such a declaration and keeps the next stylesheet\'s value');
            }
        }
    }
    return problems;
}

/** DoD item 3: each indent step is `calc(var(--tn-tree-indent-step) * N)`, N being its own level. */
const INDENT_SHAPE = /^calc\(\s*var\(\s*--tn-tree-indent-step\s*\)\s*\*\s*(\d+(?:\.\d+)?)\s*\)$/;

function indentProblems(fileName, text, declarations) {
    const problems = [];
    for (const site of INDENT_SITES.filter((row) => row.file === fileName)) {
        const declaration = findDeclaration(site, declarations);
        const match = INDENT_SHAPE.exec(declaration.value);
        if (!match) {
            problems.push(at(declaration) + ': `' + declaration.property + ': ' + declaration.value + '` is not ' +
                '`calc(var(--tn-tree-indent-step) * ' + site.step + ')` (tokens-spec v8 section 4 row ' + site.no + ')');
            continue;
        }
        if (Number(match[1]) !== site.step) {
            problems.push(at(declaration) + ': the multiplier is ' + match[1] + ' but `' + site.selector +
                '` is level ' + site.step + ' (tokens-spec v8 section 4 row ' + site.no + ')');
        }
    }
    return problems;
}

// ---------------------------------------------------------------------------
// Cases
// ---------------------------------------------------------------------------

test('DoD 1 + 2: the fifteen declarations of tokens-spec v8 section 4 are each found, once', () => {
    assert.equal(SITES.length, 15, 'tokens-spec v8 section 4 names fifteen declarations, this table has ' + SITES.length);
    assert.deepEqual(SITES.map((site) => site.no), [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15],
        'the rows must carry the table\'s own numbers');

    const keys = new Set();
    const located = [];
    for (const site of SITES) {
        const key = site.file + ' ' + site.selector + ' { ' + site.property + ' }';
        assert.equal(keys.has(key), false, 'the table lists the same declaration twice: ' + key);
        keys.add(key);
        const declaration = findDeclaration(site, parseDeclarations(site.file));
        assert.ok(declaration.selectors.includes(site.selector),
            at(declaration) + ' was found, but not under `' + site.selector + '`');
        located.push(site.no + '. ' + at(declaration) + ' ' + site.selector + ' { ' + site.property + ': ' +
            declaration.value + ' }  (spec line ' + site.specLine + ')');
    }
    console.log('the fifteen declarations, as found:\n  ' + located.join('\n  '));
});

test('DoD 1: `grep -nE \'[0-9]+px\'` finds nothing in any of the fifteen declarations', () => {
    const problems = [];
    const seen = [];
    for (const fileName of [TREE, LAYOUT]) {
        const declarations = parseDeclarations(fileName);
        const mine = SITES.filter((row) => row.file === fileName);
        assert.ok(mine.length > 0, 'the table names no declaration in ' + fileName);
        // The grep's scope is the declaration line itself, so a same-value literal one line below it
        // (the tree's `gap: 4px`, `padding-inline-end: 8px`, `font-size: 18px`) is out of scope by
        // construction and must not be reported here.
        for (const site of mine) {
            seen.push(at(findDeclaration(site, declarations)));
        }
        problems.push(...literalProblems(fileName, undefined, declarations));
    }
    assert.deepEqual(problems, [],
        'tokens-spec v8 section 4: none of the fifteen may keep its own number; these do:\n  ' +
        problems.join('\n  '));
    assert.equal(seen.length, 15, 'the grep must have run over fifteen declarations, it ran over ' + seen.length);
});

test('DoD 2: every var(--tn-*) those fifteen read is a cssVar tokens.json declares', () => {
    const declaredVars = new Set(tokenTable().tokens.map((token) => token.cssVar));
    const problems = [];
    for (const fileName of [TREE, LAYOUT]) {
        problems.push(...unknownVars(fileName, undefined, parseDeclarations(fileName), declaredVars));
    }
    assert.deepEqual(problems, [],
        'a custom property nobody declares is silently dropped by the engine, so the declaration stops ' +
        'applying and no console line says why:\n  ' + problems.join('\n  '));

    // The tokens the table names for these fifteen must all exist, not just the ones the CSS happens
    // to name: a row whose token was removed from the JSON would otherwise pass unnoticed.
    const missing = SITES.map((site) => site.token).filter((name) => !declaredVars.has(name));
    assert.deepEqual(missing, [], 'tokens-spec v8 section 4 names cssVars the table does not declare: ' +
        missing.join(', '));
});

test('DoD 3: the six indent steps are calc(var(--tn-tree-indent-step) * N), N being the level', () => {
    assert.equal(INDENT_SITES.length, 6, 'six indent rows (levels 0..5), found ' + INDENT_SITES.length);
    const byClass = new Map(INDENT_SITES.map((site) => [site.selector, site.step]));
    assert.deepEqual(Array.from(byClass.entries()), [
        ['body.mobile .tn-indent-0', 0],
        ['body.mobile .tn-indent-16', 1],
        ['body.mobile .tn-indent-32', 2],
        ['body.mobile .tn-indent-48', 3],
        ['body.mobile .tn-indent-64', 4],
        ['body.mobile .tn-indent-80', 5]
    ], 'the class names are v0.1.0\'s, so the level each one stands for is fixed');

    const problems = indentProblems(TREE, undefined, parseDeclarations(TREE));
    assert.deepEqual(problems, [],
        'the five steps must be one token multiplied out, never five numbers:\n  ' + problems.join('\n  '));
});

test('this case can go red: a literal put back, a misspelt var, a flattened indent step are all reported', () => {
    // The three mutations are the three things this case exists for, applied to a copy of the real
    // text held in memory. Nothing is written: the repository, the two stylesheets and the token
    // table are untouched, and the copy is a string.
    const table = tokenTable();
    const declaredVars = new Set(table.tokens.map((token) => token.cssVar));
    const tree = readOverlay(TREE);

    const mutations = [
        {
            what: 'row 1 back to its v0.1.0 literal',
            text: tree.replace('min-height: var(--tn-tree-row-height);', 'min-height: 48px;'),
            check: (text) => literalProblems(TREE, text, parseDeclarations(TREE, text))
        },
        {
            what: 'row 1 reading a custom property the table never declares',
            text: tree.replace('min-height: var(--tn-tree-row-height);', 'min-height: var(--tn-tree-row-hieght);'),
            check: (text) => unknownVars(TREE, text, parseDeclarations(TREE, text), declaredVars)
        },
        {
            what: 'row 9 flattened to the 48px it used to be',
            text: tree.replace('padding-inline-start: calc(var(--tn-tree-indent-step) * 3);',
                'padding-inline-start: 48px;'),
            check: (text) => indentProblems(TREE, text, parseDeclarations(TREE, text))
                .concat(literalProblems(TREE, text, parseDeclarations(TREE, text)))
        },
        {
            what: 'row 9 multiplying the wrong level',
            text: tree.replace('calc(var(--tn-tree-indent-step) * 3)', 'calc(var(--tn-tree-indent-step) * 4)'),
            check: (text) => indentProblems(TREE, text, parseDeclarations(TREE, text))
        }
    ];

    for (const mutation of mutations) {
        assert.notEqual(mutation.text, tree, 'the mutation 「' + mutation.what + '」 did not change the text, so it proved nothing');
        const problems = mutation.check(mutation.text);
        assert.ok(problems.length > 0,
            'the case stayed green with 「' + mutation.what + '」 in the file, so it cannot catch that defect');
        console.log('seen red on 「' + mutation.what + '」: ' + problems[0]);
    }
});
