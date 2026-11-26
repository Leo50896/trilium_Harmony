// QA case C-22 - T-04 DoD items 4 and 5.
//
// Traces to: `docs/tasks/tasks.md` T-04 DoD item 4 (「零视觉变化：`tn-indent-*` 五档按
// `token.value × N`（`N = 1…5`，`N = 0` 是 `0px`）比，其余等于 `v0.1.0` 的原字面值」) and item 5
// (「`qa/T-05/overlay-css-contract.test.mjs` 仍绿（不许放宽）」), read against
// `docs/design/api/tokens-spec.md` v8 section 4.
//
// Proves: each of the fifteen tokenised declarations still computes to exactly what it painted in
// `v0.1.0`, and the layout contract that guards the same file is still green and not narrower than it
// was. The baseline is not a table copied by hand: it is `git show v0.1.0:<path>`, the file as it
// stood before this job, so a hand-written expectation cannot drift along with the change it judges.
//
// What "computes to" means here, and why it is not a text comparison:
//
//   `min-height: var(--tn-tree-row-height)` is only correct if `tokens.json` still says `48px`, so
//   the value is resolved the way the engine resolves it - each `var(--tn-x)` replaced by the token's
//   `value`, then `calc(<len> * N)` multiplied out. What is left must have the same shape and the
//   same numbers as the `v0.1.0` declaration. That catches the two ways zero visual change is lost:
//   a declaration that reads the wrong token, and a token whose value moved.
//
// The six indent steps are checked twice on purpose: once against `token.value × N`, which is the
// formula DoD item 4 names, and once against the `v0.1.0` literal, which is what the screen did. A
// token value that is right for the formula but wrong for the screen (or the other way round) is
// exactly the mistake that makes a `calc()` row look correct in review.
//
// **Device readings are not in this case.** DoD item 6 says that row belongs to `T-10`'s product
// scan and `T-01`'s measurement (`docs/evidence/M0/measure.json`); nothing here can read a computed
// style, and a screenshot cannot be asserted on.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const overlayDir = join(repoRoot, 'compatibility', 'overlay', 'standalone');
const specPath = join(repoRoot, 'compatibility', 'spec', 'tokens.json');
const contractCase = join(repoRoot, 'qa', 'T-05', 'overlay-css-contract.test.mjs');

const TREE = '57-mobile-tree.css';
const LAYOUT = '50-mobile-layout.css';

/** The ref the zero-visual-change claim is made against: the tree this job started from. */
const BASELINE_REF = 'v0.1.0';

// ---------------------------------------------------------------------------
// The fifteen declarations of tokens-spec v8 section 4
// ---------------------------------------------------------------------------

/**
 * One row per declaration of `tokens-spec.md` v8 section 4. `selector` + `property` locate it in both
 * the current file and its `v0.1.0` copy; `step` is the multiplier of the six indent rows only.
 */
const SITES = [
    { no: 1, file: TREE, selector: 'body.mobile .tn-tree-row', property: 'min-height' },
    { no: 2, file: TREE, selector: 'body.mobile .tn-tree-toggle', property: 'flex' },
    { no: 3, file: TREE, selector: 'body.mobile .tn-tree-toggle', property: 'min-width' },
    { no: 4, file: TREE, selector: 'body.mobile .tn-tree-toggle', property: 'min-height' },
    { no: 5, file: TREE, selector: 'body.mobile .tn-tree-toggle-spacer', property: 'flex' },
    { no: 6, file: TREE, selector: 'body.mobile .tn-indent-0', property: 'padding-inline-start', step: 0 },
    { no: 7, file: TREE, selector: 'body.mobile .tn-indent-16', property: 'padding-inline-start', step: 1 },
    { no: 8, file: TREE, selector: 'body.mobile .tn-indent-32', property: 'padding-inline-start', step: 2 },
    { no: 9, file: TREE, selector: 'body.mobile .tn-indent-48', property: 'padding-inline-start', step: 3 },
    { no: 10, file: TREE, selector: 'body.mobile .tn-indent-64', property: 'padding-inline-start', step: 4 },
    { no: 11, file: TREE, selector: 'body.mobile .tn-indent-80', property: 'padding-inline-start', step: 5 },
    { no: 12, file: TREE, selector: 'body.mobile .tn-tree-loading', property: 'min-height' },
    { no: 13, file: LAYOUT, selector: 'body.mobile #root-widget', property: '--mobile-bottom-offset' },
    { no: 14, file: LAYOUT, selector: 'body.mobile #mobile-bottom-bar', property: '--launcher-pane-horiz-size' },
    { no: 15, file: LAYOUT, selector: 'body.mobile #mobile-bottom-bar',
        property: '--launcher-pane-horiz-button-margin' }
];

/** `bottombar.offset` is the token row 13's floor comes from (tokens-spec v8 section 4, row 13). */
const INDENT_TOKEN = '--tn-tree-indent-step';

// ---------------------------------------------------------------------------
// Reading CSS: one declaration per line, so a `file:line` in a message is real
// ---------------------------------------------------------------------------

const DECLARATION_LINE = /^([-A-Za-z][-A-Za-z0-9]*)\s*:\s*(.+);$/;

function readOverlay(fileName) {
    const path = join(overlayDir, fileName);
    assert.ok(existsSync(path), 'the overlay is missing: ' + path);
    const text = readFileSync(path, 'utf8');
    assert.ok(text.trim().length > 0, 'the overlay is empty: ' + path);
    return text;
}

function blankComments(css) {
    return css.replace(/\/\*[\s\S]*?\*\//g, (comment) => comment.replace(/[^\n]/g, ' '));
}

/** Every declaration of one overlay as `{ selectors, property, value, line }`, `@media` included. */
function parseDeclarations(fileName, text) {
    const code = blankComments(text).split(/\r?\n/);
    const out = [];
    const stack = []; // a style rule `{ selectors }`, or `null` for an at-rule body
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
                fileName + ':' + lineNo + ' is not a one-line `property: value;` declaration: `' + line + '`');
            out.push({
                file: fileName,
                line: lineNo,
                selectors: open.selectors,
                property: match[1],
                value: match[2].trim()
            });
            continue;
        }

        if (line === '}') {
            stack.pop();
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

function findDeclaration(site, declarations) {
    const hits = declarations.filter((declaration) =>
        declaration.property === site.property && declaration.selectors.includes(site.selector));
    assert.equal(hits.length, 1,
        'row ' + site.no + ' of tokens-spec v8 section 4 is `' + site.file + '` ' + site.selector +
        ' { ' + site.property + ' }`; found ' + hits.length + ' such declaration(s)' +
        (hits.length > 0 ? ' at line(s) ' + hits.map((hit) => hit.line).join(', ') : ''));
    return hits[0];
}

// ---------------------------------------------------------------------------
// The `v0.1.0` baseline, read from git and never from a table written by hand
// ---------------------------------------------------------------------------

/** `git show` costs a process, so each `ref:path` is asked for once and its answer kept. */
const SHOWN = new Map();

function gitShow(relativePath) {
    if (!SHOWN.has(relativePath)) {
        SHOWN.set(relativePath, showOnce(relativePath));
    }
    return SHOWN.get(relativePath);
}

function showOnce(relativePath) {
    const result = spawnSync('git', ['show', BASELINE_REF + ':' + relativePath], {
        cwd: repoRoot,
        encoding: 'utf8',
        maxBuffer: 32 * 1024 * 1024
    });
    if (result.error) {
        return { ok: false, why: String(result.error.message || result.error) };
    }
    if (result.status !== 0) {
        return { ok: false, why: (result.stderr || '').trim() || ('git exited ' + result.status) };
    }
    return { ok: true, text: result.stdout };
}

function baselineText(fileName) {
    const relative = 'compatibility/overlay/standalone/' + fileName;
    const shown = gitShow(relative);
    // Without the baseline this case cannot make its claim at all, so it is red rather than green:
    // a zero-visual-change check that quietly skips is a check nobody can rely on.
    assert.equal(shown.ok, true,
        'this case compares the working tree against `' + BASELINE_REF + ':' + relative + '`, which git ' +
        'could not produce (' + (shown.why || 'no reason given') + '). Zero visual change cannot be ' +
        'verified without that baseline.');
    assert.ok(shown.text.trim().length > 0, BASELINE_REF + ':' + relative + ' is empty');
    return shown.text;
}

// ---------------------------------------------------------------------------
// Resolving a declaration value the way the engine does
// ---------------------------------------------------------------------------

function pxNumber(value) {
    const match = /^(-?\d+(?:\.\d+)?)px$/.exec(String(value).trim());
    return match ? Number(match[1]) : null;
}

function formatPx(number) {
    return String(Number(Number(number).toFixed(4))) + 'px';
}

/** The px literals a value carries, in order - the numbers a reader of the stylesheet would count. */
function pxList(value) {
    return Array.from(value.matchAll(/(?<![\w.-])(-?\d+(?:\.\d+)?)px\b/g), (match) => match[0]);
}

/** The value with every px literal replaced by one token, whitespace collapsed. */
function skeleton(value) {
    return value
        .replace(/\s+/g, ' ')
        .replace(/(?<![\w.-])-?\d+(?:\.\d+)?px\b/g, '<len>')
        .trim();
}

/**
 * `var(--tn-x)` replaced by its token's `value`, then `calc(<len> * N)` multiplied out - repeated
 * until nothing changes, because a token value may itself be a `var()` one day.
 */
function resolveLengths(value, tokensByVar) {
    let out = value;
    for (let guard = 0; guard < 20; guard += 1) {
        const before = out;
        out = out.replace(/var\(\s*(--[A-Za-z0-9-]+)\s*\)/g,
            (whole, name) => (tokensByVar.has(name) ? tokensByVar.get(name).value : whole));
        out = out.replace(
            /calc\(\s*(-?\d+(?:\.\d+)?)(px)?\s*\*\s*(-?\d+(?:\.\d+)?)(px)?\s*\)/g,
            (whole, first, firstUnit, second, secondUnit) => {
                if (Boolean(firstUnit) === Boolean(secondUnit)) {
                    return whole; // `calc(2 * 3)` is not a length, and `calc(1px * 2px)` is not CSS
                }
                const length = firstUnit ? Number(first) : Number(second);
                const factor = firstUnit ? Number(second) : Number(first);
                return formatPx(length * factor);
            });
        if (out === before) {
            break;
        }
    }
    return out;
}

function tokenTable() {
    assert.ok(existsSync(specPath), 'the token table is missing: ' + specPath);
    const table = JSON.parse(readFileSync(specPath, 'utf8'));
    assert.equal(table.schema, 1, 'tokens-spec section Format: the table opens with `schema: 1`');
    assert.ok(Array.isArray(table.tokens) && table.tokens.length > 0,
        'the token table declares no token: ' + specPath);
    return table;
}

/**
 * DoD item 4: every one of the fifteen still lands on what `v0.1.0` painted, and the six indent
 * steps land on `token.value × N` besides.
 *
 * Takes the current texts and token table as arguments so the last case in this file can break one
 * and watch this function report it.
 */
function driftProblems(currentTexts, tokensByVar, baselineTexts) {
    const problems = [];
    const indentToken = tokensByVar.get(INDENT_TOKEN);

    for (const site of SITES) {
        const current = findDeclaration(site, parseDeclarations(site.file, currentTexts[site.file]));
        const baseline = findDeclaration(site, parseDeclarations(site.file, baselineTexts[site.file]));
        const resolved = resolveLengths(current.value, tokensByVar);

        if (/var\(\s*--tn-/.test(resolved)) {
            problems.push(site.file + ':' + current.line + ' `' + site.property + ': ' + current.value +
                '` still names a custom property tokens.json does not declare, so it resolves to nothing');
            continue;
        }

        const sameShape = skeleton(resolved) === skeleton(baseline.value);
        const sameNumbers = pxList(resolved).join(' ') === pxList(baseline.value).join(' ');
        if (!sameShape || !sameNumbers) {
            problems.push(site.file + ':' + current.line + ' `' + site.property + '` resolves to `' + resolved +
                '`, but ' + BASELINE_REF + ':' + baseline.line + ' painted `' + baseline.value +
                '` (tokens-spec v8 section 4 row ' + site.no + ')');
            continue;
        }

        if (site.step !== undefined) {
            assert.ok(indentToken, 'tokens.json declares no `' + INDENT_TOKEN + '`');
            const stepValue = pxNumber(indentToken.value);
            assert.notEqual(stepValue, null,
                '`' + INDENT_TOKEN + '` must be a length for `calc()` to multiply, found ' +
                JSON.stringify(indentToken.value));
            const expected = formatPx(stepValue * site.step);
            if (resolved !== expected) {
                problems.push(site.file + ':' + current.line + ' `' + site.property + '` resolves to `' +
                    resolved + '`, but `' + INDENT_TOKEN + '` (' + indentToken.value + ') × ' + site.step +
                    ' is `' + expected + '` (T-04 DoD item 4, tokens-spec v8 section 4 row ' + site.no + ')');
            }
        }
    }
    return problems;
}

// ---------------------------------------------------------------------------
// Cases
// ---------------------------------------------------------------------------

test('DoD 4: the baseline is really the pre-change file, and all fifteen declarations exist in it', () => {
    const texts = { [TREE]: readOverlay(TREE), [LAYOUT]: readOverlay(LAYOUT) };
    const baseline = { [TREE]: baselineText(TREE), [LAYOUT]: baselineText(LAYOUT) };

    const located = [];
    for (const site of SITES) {
        const before = findDeclaration(site, parseDeclarations(site.file, baseline[site.file]));
        const now = findDeclaration(site, parseDeclarations(site.file, texts[site.file]));
        located.push(site.no + '. ' + BASELINE_REF + ':' + site.file + ':' + before.line + ' `' +
            before.value + '`  ->  now:' + now.line + ' `' + now.value + '`');
        // The baseline must be the pre-tokenisation file. If `v0.1.0` already read `var(--tn-*)`, the
        // comparison below would compare the change against itself and always pass.
        assert.equal(/var\(\s*--tn-/.test(before.value), false,
            BASELINE_REF + ':' + site.file + ':' + before.line + ' already reads a token (`' + before.value +
            '`), so it is not a baseline for the tokenisation');
    }
    console.log('the fifteen declarations, baseline -> now:\n  ' + located.join('\n  '));
});

test('DoD 4: zero visual change - each of the fifteen still computes to its v0.1.0 value', () => {
    const tokensByVar = new Map(tokenTable().tokens.map((token) => [token.cssVar, token]));
    const currentTexts = { [TREE]: readOverlay(TREE), [LAYOUT]: readOverlay(LAYOUT) };
    const baselineTexts = { [TREE]: baselineText(TREE), [LAYOUT]: baselineText(LAYOUT) };
    const problems = driftProblems(currentTexts, tokensByVar, baselineTexts);
    assert.deepEqual(problems, [],
        'tokens-spec v8 section 4 promises zero visual change; these would move a pixel:\n  ' +
        problems.join('\n  '));
});

test('DoD 4: the six indent steps are token.value x N - 0/16/32/48/64/80px out of one 16px token', () => {
    const tokensByVar = new Map(tokenTable().tokens.map((token) => [token.cssVar, token]));
    const indentToken = tokensByVar.get(INDENT_TOKEN);
    assert.ok(indentToken, 'tokens.json declares no `' + INDENT_TOKEN + '`');
    const stepValue = pxNumber(indentToken.value);
    assert.notEqual(stepValue, null, '`' + INDENT_TOKEN + '` must be a px length, found ' + indentToken.value);

    const tree = readOverlay(TREE);
    const printed = [];
    for (const site of SITES.filter((row) => row.step !== undefined)) {
        const declaration = findDeclaration(site, parseDeclarations(TREE, tree));
        const resolved = resolveLengths(declaration.value, tokensByVar);
        const expected = formatPx(stepValue * site.step);
        assert.equal(resolved, expected,
            '57-mobile-tree.css:' + declaration.line + ' `' + site.selector + ' { ' + site.property + ': ' +
            declaration.value + ' }` resolves to ' + resolved + '; `' + INDENT_TOKEN + '` is ' +
            indentToken.value + ' and this is level ' + site.step + ', so it must be ' + expected);
        printed.push(site.selector + ' -> ' + declaration.value + ' -> ' + resolved);
    }
    console.log('indent steps: ' + printed.join(' | '));
});

test('DoD 5: node qa/T-05/overlay-css-contract.test.mjs still exits 0', () => {
    assert.ok(existsSync(contractCase), 'the layout contract case is missing: ' + contractCase);
    const run = spawnSync(process.execPath, [contractCase], {
        cwd: repoRoot,
        encoding: 'utf8',
        timeout: 120000,
        maxBuffer: 16 * 1024 * 1024
    });
    assert.equal(run.error, undefined,
        'the contract case could not be started from here: ' + (run.error && run.error.message));
    const output = ((run.stdout || '') + (run.stderr || '')).trim();
    // The summary is echoed for the report, with `pass`/`fail` renamed: a shared runner counts the
    // last `pass N` line of a suite's output as that suite's total, and this line is not that total.
    const summary = output
        .split(/\r?\n/)
        .filter((line) => /^(# |ℹ )?(tests|pass|fail) /.test(line.trim()))
        .map((line) => line.trim().replace(/\bpass\b/, 'green').replace(/\bfail\b/, 'red'));
    assert.equal(run.status, 0,
        'the layout contract case was green before this task and must stay green (T-04 DoD item 5). ' +
        'Its own output:\n' + output);
    assert.ok(/\bpass [1-9]/.test(output),
        'the contract case exited 0 without running an assertion, which proves nothing:\n' + output);
    console.log('qa/T-05/overlay-css-contract.test.mjs: exit 0; ' + summary.join('; '));
});

test('DoD 5: the layout contract is not narrower than it was in v0.1.0', () => {
    const baseline = gitShow('qa/T-05/overlay-css-contract.test.mjs');
    if (!baseline.ok) {
        // A contract case added after the baseline has no earlier version to be narrower than; say so
        // instead of comparing against nothing.
        console.log('no ' + BASELINE_REF + ' copy of the contract case (' + (baseline.why || 'unknown') +
            '), so there is no earlier version to compare the assertions against');
        return;
    }
    const count = (text, pattern) => (text.match(pattern) || []).length;
    const before = {
        assertions: count(baseline.text, /\bassert\./g),
        tests: count(baseline.text, /^\s*test\(/gm)
    };
    const now = {
        assertions: count(readFileSync(contractCase, 'utf8'), /\bassert\./g),
        tests: count(readFileSync(contractCase, 'utf8'), /^\s*test\(/gm)
    };
    console.log('contract case: tests ' + before.tests + ' -> ' + now.tests + ', assertions ' +
        before.assertions + ' -> ' + now.assertions);
    assert.ok(now.tests >= before.tests,
        'the layout contract lost ' + (before.tests - now.tests) + ' test(s) since ' + BASELINE_REF +
        ' (' + before.tests + ' -> ' + now.tests + '); T-04 DoD item 5 says it may not be relaxed');
    assert.ok(now.assertions >= before.assertions,
        'the layout contract lost ' + (before.assertions - now.assertions) + ' assertion(s) since ' +
        BASELINE_REF + ' (' + before.assertions + ' -> ' + now.assertions + '); T-04 DoD item 5 says it ' +
        'may not be relaxed');
});

test('this case can go red: a declaration reading the wrong token, or a token value that moved', () => {
    // Both mutations are string copies held in memory; the repository, the two stylesheets and
    // `tokens.json` are not touched.
    const table = tokenTable();
    const tokensByVar = new Map(table.tokens.map((token) => [token.cssVar, token]));
    const currentTexts = { [TREE]: readOverlay(TREE), [LAYOUT]: readOverlay(LAYOUT) };
    const baselineTexts = { [TREE]: baselineText(TREE), [LAYOUT]: baselineText(LAYOUT) };
    assert.deepEqual(driftProblems(currentTexts, tokensByVar, baselineTexts), [],
        'the unmutated tree must be green, or the mutations below prove nothing');

    // 1. Row 1 reads the toggle size instead of the row height: 44px where v0.1.0 painted 48px.
    const wrongToken = {
        ...currentTexts,
        [TREE]: currentTexts[TREE].replace('min-height: var(--tn-tree-row-height);',
            'min-height: var(--tn-tree-toggle-size);')
    };
    assert.notEqual(wrongToken[TREE], currentTexts[TREE], 'mutation 1 did not change the text');
    const wrongTokenProblems = driftProblems(wrongToken, tokensByVar, baselineTexts);
    assert.ok(wrongTokenProblems.length > 0,
        'the case stayed green with row 1 reading the wrong token, so it cannot catch that defect');
    console.log('seen red on 「row 1 reads the wrong token」: ' + wrongTokenProblems[0]);

    // 2. The token itself moves: `tree.row-height` 48px -> 47px, which is what an edited table looks
    // like. Rows 1 and 12 both read it, so both must be reported.
    const movedTable = JSON.parse(JSON.stringify(table));
    const moved = movedTable.tokens.find((token) => token.cssVar === '--tn-tree-row-height');
    assert.ok(moved, 'tokens.json declares no `--tn-tree-row-height`');
    moved.value = formatPx(pxNumber(moved.value) - 1);
    const movedByVar = new Map(movedTable.tokens.map((token) => [token.cssVar, token]));
    const movedProblems = driftProblems(currentTexts, movedByVar, baselineTexts);
    assert.equal(movedProblems.length, 2,
        'a moved `tree.row-height` must be reported for both declarations that read it, got: ' +
        JSON.stringify(movedProblems));
    console.log('seen red on 「tree.row-height moved by 1px」: ' + movedProblems[0]);
});
