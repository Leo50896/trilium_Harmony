// QA case T-21-1 (plan `M2-plan.md`, line 29).
// Traceability: T-21 DoD item 1 — "only that one line changed" — and the precondition of DoD item 2
// ("130% really gets bigger"), which cannot hold unless the user's own size reaches `body`.
//
// What this proves, in one line: `body.mobile` pins the base font-size exactly once, in the
// `max(var(--main-font-size, ...), Npx)` form with a floor of 15px or more, and that single line is
// load-bearing — take it away and the contract suite that guards it goes red.
//
// Why "exactly one declaration" is the assertion and not a style preference: upstream ships
// `body { font-size: var(--main-font-size) }` (specificity 0,0,1). A second, absolute `font-size` on
// `body.mobile` (0,2,0) wins over that, which is the whole defect T-21 fixed — the user's 130% reached
// nothing. One declaration is all that may stand between the user's setting and the note text.
//
// A note on the "load-bearing" half of the plan's line. The plan asks for the line to be reverted to
// `font-size: 16px` and the existing suite to go red. **It cannot**: T-21 DoD item 6 had QA *relax* that
// assertion so an absolute px of 15 or more is accepted (the plan's own T-21-5 ② asks for exactly that
// to stay green). So the load-bearing proof used here is the one that is true — delete the declaration
// and the suite fails "body.mobile must pin the base font-size" — and the revert-to-16px case is
// asserted as green, with the reasoning written out, so nobody "fixes" this case by tightening a rule
// the DoD deliberately relaxed. Reported to the PM as a contradiction inside the plan, not changed here.
//
// A note on the `!important` half, narrowed in the same batch as T-50 (T-50 DoD item 3b). The assertion
// used to be "this file contains no `!important` at all". T-50's bottom bar cannot be built without one:
// upstream writes `display: flex` on `#launcher-container` as an **inline** style, and an inline style is
// beaten by no selector at all, however specific — only an important declaration reaches it. The bar's
// five items become one centred group only once that container's box goes (`display: contents`), so the
// proposition is **narrowed, not dropped**: `!important` is allowed on exactly one declaration — that
// container's own `display` — every `!important` line still has to carry its reason on the same line, and
// the font-size line this task is about still carries none. Any other `!important` in the file, on any
// other selector or property, still fails exactly as it did before.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, '..', '..');
const OVERLAY_REL = join('compatibility', 'overlay', 'standalone', '50-mobile-layout.css');
const OVERLAY_PATH = join(repoRoot, OVERLAY_REL);
const CONTRACT_SUITE = join(repoRoot, 'qa', 'T-05', 'overlay-css-contract.test.mjs');

function readOverlay() {
    assert.ok(existsSync(OVERLAY_PATH), 'the overlay is missing: ' + OVERLAY_PATH);
    return readFileSync(OVERLAY_PATH, 'utf8');
}

function stripComments(css) {
    return css.replace(/\/\*[\s\S]*?\*\//g, ' ');
}

/** The same blanking with newlines kept, so a line number still points at the code. */
function blankComments(css) {
    return css.replace(/\/\*[\s\S]*?\*\//g, (comment) => comment.replace(/[^\n]/g, ' '));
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

/**
 * Runs the *existing* contract suite against a copy of the stylesheet in a throwaway tree.
 *
 * Two named files are copied — the suite and the stylesheet — into a folder `mkdtempSync` made, and
 * that folder is all that is deleted afterwards. Nothing in the repository is written.
 */
function runContractOn(cssText) {
    const dir = mkdtempSync(join(tmpdir(), 'qa-t21b-'));
    assert.ok(dir && dir.length > 0, 'mkdtempSync returned nothing usable, so every path below would be wrong');
    try {
        const suiteDir = join(dir, 'qa', 'T-05');
        mkdirSync(suiteDir, { recursive: true });
        mkdirSync(join(dir, 'compatibility', 'overlay', 'standalone'), { recursive: true });
        const suiteCopy = join(suiteDir, basename(CONTRACT_SUITE));
        copyFileSync(CONTRACT_SUITE, suiteCopy);
        writeFileSync(join(dir, OVERLAY_REL), cssText, 'utf8');
        const run = spawnSync(process.execPath, [suiteCopy], { encoding: 'utf8' });
        return { status: run.status, output: (run.stdout ?? '') + (run.stderr ?? '') };
    } finally {
        rmSync(dir, { recursive: true, force: true });
    }
}

function tail(output) {
    return output.trim().split(/\r?\n/).slice(-14).join('\n');
}

/** The `max(var(--main-font-size, <fallback>), Npx)` shape, returning N; null for anything else. */
function fontFloor(value) {
    const match = /^max\(\s*var\(\s*--main-font-size\s*(?:,[^()]*)?\)\s*,\s*(\d+(?:\.\d+)?)px\s*\)$/.exec(value.trim());
    return match ? Number(match[1]) : null;
}

test('DoD 1: body.mobile declares the base font-size exactly once', () => {
    const rules = styleRules(readOverlay());
    const baseRules = rules.filter((rule) => rule.selectors.some((selector) => selector === 'body.mobile'));
    assert.ok(baseRules.length > 0, 'no rule targets `body.mobile` on its own');

    const declarationsFound = [];
    for (const rule of baseRules) {
        for (const [property, value] of declarations(rule)) {
            if (property === 'font-size') {
                declarationsFound.push(value);
            }
        }
    }
    assert.equal(declarationsFound.length, 1,
        'exactly one `font-size` may stand between the user\'s setting and the note text; found ' +
        declarationsFound.length + ': ' + JSON.stringify(declarationsFound));
});

test('DoD 1: that declaration is the max() form, and its floor is 15px or more', () => {
    const rule = styleRules(readOverlay()).find((candidate) =>
        candidate.selectors.some((selector) => selector === 'body.mobile'));
    assert.ok(rule, 'no rule targets `body.mobile` on its own');
    const value = new Map(declarations(rule)).get('font-size');

    const floor = fontFloor(value);
    assert.notEqual(floor, null,
        'the base font-size must be `max(var(--main-font-size, <fallback>), Npx)`, so the user\'s own ' +
        'size wins and the 15px floor still holds underneath it; found: ' + value);
    assert.ok(floor >= 15,
        'the floor must be 15px or more, found ' + floor + 'px in: ' + value);
});

test('DoD 1: 16px survives only as the max() fallback, never as a font-size of its own', () => {
    const code = stripComments(readOverlay());
    assert.equal(/font-size:\s*16px/.test(code), false,
        'a second, absolute `font-size: 16px` would beat upstream\'s `body { font-size: var(--main-font-size) }` ' +
        'again and the user\'s setting would stop reaching the page — that is the defect T-21 fixed');

    const occurrences = code.split('16px').length - 1;
    assert.equal(occurrences, 1,
        '`16px` must appear once, as the var() fallback inside the max(); found ' + occurrences + ' occurrence(s)');
    assert.match(code, /max\(var\(--main-font-size,\s*16px\),\s*\d+px\)/,
        'and that one occurrence has to be the fallback of the max(), not a length on its own');
});

/**
 * The one declaration allowed to carry `!important` — named by T-50's DoD item 3b.
 *
 * Upstream writes `display: flex` on `#launcher-container` (`LauncherContainer.tsx`) as an **inline**
 * style. An inline style is not beaten by specificity: an id, `body.mobile`, any number of descendants —
 * none of them reach it. Only an important declaration does. And T-50 cannot do without this one,
 * because the bar's five items are spread out by that very container and only flatten into one centred
 * group once its box goes (`display: contents`).
 *
 * Why the exception is written as three exact strings and not as "the bottom bar may use `!important`":
 * a selector prefix, or a property with no value, would let the next `!important` in that region through
 * unnamed. One selector, one property, one value — anything else falls into `refused` below.
 */
const ALLOWED_IMPORTANT = {
    selector: 'body.mobile #mobile-bottom-bar #launcher-pane #launcher-container',
    property: 'display',
    value: 'contents'
};

test('DoD 1: no `!important` beyond the one declaration T-50 names, and every one says why', () => {
    const css = readOverlay();

    // (i) What may carry `!important`: exactly one declaration. Everything else is refused, so a second
    // `!important` riding along with another task still fails here, which is the whole point of the
    // rule this case exists for.
    const allowed = [];
    const refused = [];
    for (const rule of styleRules(css)) {
        for (const [property, value] of declarations(rule)) {
            if (!/!important\s*$/.test(value)) {
                continue;
            }
            const bare = value.replace(/!important\s*$/, '').trim();
            const onTheNamedSelector = rule.selectors.length === 1 &&
                rule.selectors[0] === ALLOWED_IMPORTANT.selector;
            const written = rule.selectors.join(', ') + ' { ' + property + ': ' + bare + ' }';
            if (onTheNamedSelector && property === ALLOWED_IMPORTANT.property && bare === ALLOWED_IMPORTANT.value) {
                allowed.push(written);
            } else {
                refused.push(written);
            }
        }
    }
    assert.deepEqual(refused, [],
        '`!important` is allowed on one declaration only — «' + ALLOWED_IMPORTANT.selector + ' { ' +
        ALLOWED_IMPORTANT.property + ': ' + ALLOWED_IMPORTANT.value + ' }» — and only because upstream ' +
        'writes `display: flex` on that container as an **inline** style, which nothing but an important ' +
        'declaration reaches (T-50 DoD item 3b). Anything else is a second change riding along: ' +
        refused.join(' | '));
    assert.ok(allowed.length <= 1,
        'and that exception names one declaration, so finding it ' + allowed.length + ' times means the ' +
        'rule was duplicated and the file now beats upstream twice over: ' + allowed.join(' | '));

    // (ii) Each `!important` still has to carry its reason on the same line — the bar's one included.
    // This is also the rule `qa/T-05/overlay-css-contract.test.mjs` enforces; checked here too so this
    // case means something on its own.
    const codeLines = blankComments(css).split(/\r?\n/);
    const rawLines = css.split(/\r?\n/);
    const unjustified = [];
    for (const [index, code] of codeLines.entries()) {
        if (code.includes('!important') && !/\/\*[\s\S]*\*\//.test(rawLines[index] ?? '')) {
            unjustified.push((index + 1) + ': ' + (rawLines[index] ?? '').trim());
        }
    }
    assert.deepEqual(unjustified, [],
        'each `!important` must say why on its own line, or the next reader cannot tell an argued override ' +
        'from an accident: ' + unjustified.join(' | '));

    // (iii) The declaration this task is about is untouched: the base font-size still carries no
    // `!important`, so what reaches `body` is the user's own setting rather than an override.
    const baseRules = styleRules(css).filter((rule) => rule.selectors.some((selector) => selector === 'body.mobile'));
    const fontSizes = [];
    for (const rule of baseRules) {
        for (const [property, value] of declarations(rule)) {
            if (property === 'font-size') {
                fontSizes.push(value);
            }
        }
    }
    assert.ok(fontSizes.length > 0, 'no `font-size` on `body.mobile` at all — see the first two tests');
    for (const value of fontSizes) {
        assert.equal(/!important/.test(value), false,
            'T-21\u2019s line needed no `!important`, and an override there would beat the user\u2019s own ' +
            'setting back into place: ' + value);
    }
});

test('DoD 1: the line is load-bearing — delete it and the contract suite goes red', () => {
    const css = readOverlay();
    const broken = css.replace(/(body\.mobile\s*\{[\s\S]*?)font-size:[^;]+;/, '$1');
    assert.notEqual(broken, css, 'the mutation did not apply: no `font-size` inside the `body.mobile` rule');

    const run = runContractOn(broken);
    assert.notEqual(run.status, 0,
        'the contract suite stayed green with `body.mobile` pinning no base font-size at all, so DoD 4b of ' +
        'T-05 is not actually enforced:\n' + tail(run.output));
});

test('DoD 1: reverting to `font-size: 16px` is ACCEPTED by the relaxed assertion, and that is the DoD', () => {
    // The plan asks for this revert to show up red. It cannot: T-21 DoD item 6 had QA relax the
    // assertion so an absolute px of 15 or more passes, and the plan's own T-21-5 ② requires that to
    // stay true. Asserting the green keeps the two together — if somebody re-tightens the assertion,
    // this case and T-21-5 both go red and the DoD has to be re-read first.
    const css = readOverlay();
    const reverted = css.replace(/(body\.mobile\s*\{[\s\S]*?)font-size:[^;]+;/, '$1font-size: 16px;');
    assert.notEqual(reverted, css, 'the mutation did not apply');

    const run = runContractOn(reverted);
    assert.equal(run.status, 0,
        'the relaxed assertion must accept the old absolute shape; a red here means the relaxation was ' +
        'undone without a DoD item saying so:\n' + tail(run.output));
});
