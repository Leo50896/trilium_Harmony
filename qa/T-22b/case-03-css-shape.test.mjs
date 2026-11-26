// QA case T-22-3 (plan `M2-plan.md`, line 38).
// Traceability: T-22 DoD items 1 and 2 through the three prohibitions the task row's 修法方向 states:
//   ① `!important` only with a reason written on the same line;
//   ② the **page-level** `overflow` may not be touched;
//   ③ the way the table is rendered may not be changed.
//
// What this proves, in one line: the fix is exactly the four declarations it claims to be — a block box
// with a scroll container of its own — inside the phone breakpoint only, and nothing anywhere in the
// overlay makes the page itself scrollable sideways. Two boxes besides the note are allowed to scroll,
// and both are named in the last case with the task that granted them: T-50's bottom-bar row and T-07's
// About page, a full-page overlay that has to scroll its own long privacy text.
//
// Why each prohibition has a case and not just a review: every one of them fixes the symptom by making
// a different, quieter problem. `width: max-content` would shift every table that was already fine.
// Touching the page-level `overflow` would trade "the right column is unreachable" for "the whole note
// pans sideways", which is worse on a phone and much harder to trace back to a stylesheet. And a
// `!important` here would outlive the reason it was added, because the file is injected before
// upstream's stylesheets and the next upstream release will need to win some of these fights back.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, '..', '..');
const OVERLAY_DIR = join(repoRoot, 'compatibility', 'overlay', 'standalone');
const LAYOUT_PATH = join(OVERLAY_DIR, '50-mobile-layout.css');

/** The selector the fix has to be written on (T-22 DoD 1's prefix rule and the evidence's §0). */
const TABLE_SELECTOR = 'body.mobile .ck-content .table';

/** The phone breakpoint the rule must live in: from 992px up, `body.mobile` is the tablet layout. */
const PHONE_MEDIA = /@media\s*\(max-width:\s*991px\)/;

/**
 * Selectors that are the *page* rather than a block on it. An `overflow` declared on one of these
 * makes the whole note pan sideways, which is the trade T-22's prohibition ② forbids.
 */
function isPageLevel(selector) {
    const compact = selector.replace(/\s+/g, ' ').trim();
    return /^(?:html|body)(?:\.mobile(?:\.setup)?)?$/.test(compact) ||
        /(?:^|\s)(?:#root-widget|#root|#app)$/.test(compact);
}

function readLayout() {
    assert.ok(existsSync(LAYOUT_PATH), 'the layout overlay is missing: ' + LAYOUT_PATH);
    return readFileSync(LAYOUT_PATH, 'utf8');
}

function stripComments(css) {
    return css.replace(/\/\*[\s\S]*?\*\//g, ' ');
}

/**
 * The same blanking with every newline kept, so a line number still points at the code.
 *
 * This exists because the other order does not work and used to be here: blanking comments by replacing
 * each one with a single space *eats the newlines inside it*, so line N of the blanked text is not line N
 * of the file. Reaching back with that index into the raw lines then reads a prose line out of the
 * header — that is how this case came to report "`!important` at 50-mobile-layout.css:45", a sentence in
 * the file's own comment, for a declaration written near the bottom. Replacing only the non-newline
 * characters of a comment keeps every line on its own line, and the index is right again.
 */
function blankComments(css) {
    return css.replace(/\/\*[\s\S]*?\*\//g, (comment) => comment.replace(/[^\n]/g, ' '));
}

/** Every `.css` file in the overlay directory, as bare names. Shared, so no check reads a smaller set. */
function overlayFiles() {
    return readdirSync(OVERLAY_DIR)
        .filter((entry) => entry.endsWith('.css') && statSync(join(OVERLAY_DIR, entry)).isFile());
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
                    selectors: head.split(',').map((s) => s.trim()).filter(Boolean),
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

/** `[property, value]` pairs of one rule body, with repeated properties dropped to the last one. */
function declarations(rule) {
    const pairs = rule.declarations
        .split(';')
        .map((part) => part.trim())
        .filter(Boolean)
        .map((part) => {
            const colon = part.indexOf(':');
            return colon === -1 ? [part, ''] : [part.slice(0, colon).trim(), part.slice(colon + 1).trim()];
        });
    const last = new Map();
    for (const [property, value] of pairs) {
        last.set(property, value);
    }
    return [...last.entries()];
}

/** The rule written on `TABLE_SELECTOR`, or undefined. */
function tableRule() {
    return styleRules(readLayout()).find((rule) => rule.selectors.includes(TABLE_SELECTOR));
}

test('DoD 1: the table block rule exists on `body.mobile .ck-content .table`', () => {
    const rule = tableRule();
    assert.ok(rule,
        'no rule targets «' + TABLE_SELECTOR + '». The fix has to be written on the block that is the ' +
        'table figure, with the `body.mobile` prefix DoD 1 requires, or it does not reach the phone at all');
});

test('DoD 1: it carries exactly the three declarations the fix is', () => {
    const rule = tableRule();
    assert.ok(rule, 'the rule is missing');
    const declared = new Map(declarations(rule));

    assert.equal(declared.get('display'), 'block',
        'the figure upstream renders is a `display: table` box. A table box is not constrained by ' +
        '`overflow`, and it shrink-wraps, so `overflow-x` on it would do nothing at all');
    assert.equal(declared.get('overflow-x'), 'auto',
        'without `overflow-x: auto` the block is still a clipped box: the second column stays unreachable');
    assert.equal(declared.get('overscroll-behavior-x'), 'contain',
        'without it, a swipe that reaches the end of the table is chained to the page behind it, which is ' +
        'the page-level sideways scroll DoD 2 forbids');

    assert.deepEqual([...declared.keys()].sort(),
        ['display', 'overflow-x', 'overscroll-behavior-x'].sort(),
        'the fix is three declarations and nothing else. Anything extra here is a fourth change riding ' +
        'along in a defect fix: ' + JSON.stringify([...declared.entries()]));
});

test('DoD 3: the rule does not touch the table layout itself', () => {
    const rule = tableRule();
    assert.ok(rule, 'the rule is missing');
    const declared = new Map(declarations(rule));
    for (const forbidden of ['width', 'min-width', 'max-width', 'table-layout']) {
        assert.equal(declared.has(forbidden), false,
            '`' + forbidden + '` here would change how the table is rendered, not how it is scrolled. ' +
            '`width: max-content` in particular would shift every table that was already displaying ' +
            'correctly, which is what T-22 DoD 3 forbids: ' + declared.get(forbidden));
    }

    assert.equal(stripComments(readLayout()).includes('max-content'), false,
        '`max-content` is the shortcut that makes every normal table narrower than the note. The evidence ' +
        '§0 explains why it is not used; this asserts the explanation was followed');
});

test('DoD 1: the rule lives inside the 991px phone breakpoint, so the tablet layout is untouched', () => {
    const rule = tableRule();
    assert.ok(rule, 'the rule is missing');
    const inside = rule.atRules.some((prelude) => PHONE_MEDIA.test(prelude));
    assert.equal(inside, true,
        'the rule must sit inside `@media (max-width: 991px)`. From 992px up the same `body.mobile` is the ' +
        'tablet layout, where a 410px block with its own scroll container is wrong: ' +
        JSON.stringify(rule.atRules));
});

test('DoD 2 prohibition ①: no `!important` in the rule, and none anywhere without a reason on its line', () => {
    const rule = tableRule();
    assert.ok(rule, 'the rule is missing');
    assert.equal(rule.declarations.includes('!important'), false,
        'the fix needed no `!important` (the evidence §0 records that), so one here is a stronger ' +
        'override than the change it belongs to');

    // Across the whole overlay, `!important` is allowed only with its reason written on the same line —
    // the rule `qa/T-05/overlay-css-contract.test.mjs` also enforces. Checked here too so this case is
    // meaningful on its own.
    const offenders = [];
    for (const name of overlayFiles()) {
        const css = readFileSync(join(OVERLAY_DIR, name), 'utf8');
        const codeLines = blankComments(css).split(/\r?\n/);
        const rawLines = css.split(/\r?\n/);
        for (const [index, line] of codeLines.entries()) {
            if (line.includes('!important') && !/\/\*[\s\S]*\*\//.test(rawLines[index] ?? '')) {
                offenders.push(name + ':' + (index + 1) + ' ' + (rawLines[index] ?? '').trim());
            }
        }
    }
    assert.deepEqual(offenders, [],
        'each `!important` must carry its reason on the same line: ' + offenders.join(' | '));
});

test('DoD 2 prohibition ②: nothing in the overlay declares a page-level overflow', () => {
    const offenders = [];
    for (const name of overlayFiles()) {
        for (const rule of styleRules(readFileSync(join(OVERLAY_DIR, name), 'utf8'))) {
            const pageLevel = rule.selectors.filter(isPageLevel);
            if (pageLevel.length === 0) {
                continue;
            }
            for (const [property, value] of declarations(rule)) {
                if (/^overflow(?:-[xy])?$/.test(property)) {
                    offenders.push(name + ': ' + pageLevel.join(', ') + ' { ' + property + ': ' + value + ' }');
                }
            }
        }
    }
    assert.deepEqual(offenders, [],
        'a page-level `overflow` trades "the right column is unreachable" for "the whole note pans ' +
        'sideways", which is worse on a phone: ' + offenders.join(' | '));
});

test('DoD 2: the table block is the overlay\'s only scroll container, plus two named exceptions', () => {
    // This is what makes the substitute criterion in the evidence credible: if the only elements in the
    // overlay allowed to overflow are named here, and each stops at a box of its own, the page cannot
    // pick up a sideways scroll from the overlay's doing.
    //
    // "Allowed to overflow" means a value that makes the box actually SCROLLABLE - `auto` or `scroll`.
    // `hidden` and `clip` are clipping boxes, not scroll containers: nothing in them can be panned, so a
    // rule that clips (T-33's `text-overflow: ellipsis` on a tree row title needs `overflow: hidden` to
    // work at all) does not compete for the containers this case counts. Prohibition ② above still
    // catches a clipped or scrollable `overflow` written on the page itself.
    //
    // Two named exceptions now, and both are boxes the design needs to scroll, not the page picking up a
    // sideways scroll. Each is listed with the task that granted it, so a later one has to be argued for
    // here instead of slipping in as "just another container".
    //
    // The first (narrowed with T-50, DoD item 3b) is the bottom bar's row. T-50 flattens the bar's
    // `#launcher-container` with `display: contents` so the launcher slots and the global menu become one
    // row's own items; the row that holds them is then the box that has to scroll when the user adds more
    // launchers than fit. The alternative that keeps this case's old shape is `overflow-x: clip`, and it is
    // refused on purpose: `clip` would drop an ability the app has today - a sixth launcher added by the
    // user could never be reached. So the bar's row is **allowed** as one container.
    //
    // Note the word "allowed". That exception does not require the row to scroll: if a later cut of the
    // bar makes it clip or scroll somewhere else, the overlay is back to one fewer container and this
    // case stays green, because requiring a scroll here would pin T-50's design rather than guard T-22's
    // prohibition. What it does require is that every scroll container that is not the row and not the
    // About page below is the table block, exactly one of them, and that the row itself may add only an
    // `overflow-x` and only with its vertical axis confined to its own line.
    //
    // The second is T-07's About page: `61-about.css` gives the page's own root `.tn-about` an
    // `overflow-y: auto`, because the page is a full-page overlay laid over the application and its
    // privacy text is longer than one phone screen - a page that could not scroll its own content would
    // leave the rest of the policy unreachable. It is a scroll container of its own and not the note's
    // page: what scrolls is the overlay drawn over the app, while prohibition ② above still refuses an
    // `overflow` on `html`, `body` or `#root-widget`. The About page may add only a vertical axis - an
    // `overflow-x` there, or the `overflow` shorthand, would pan the whole overlay sideways, which is the
    // very trade T-22 refused.
    //
    // A third container, or either exception grown to another selector or property, still fails here.
    const BAR_ROW_SELECTOR = 'body.mobile #mobile-bottom-bar #launcher-pane';
    // The second named exception - T-07's full-page About overlay; see the paragraph above it.
    const ABOUT_PAGE_SELECTOR = '.tn-about';

    const withOverflow = [];
    for (const name of overlayFiles()) {
        for (const rule of styleRules(readFileSync(join(OVERLAY_DIR, name), 'utf8'))) {
            for (const [property, value] of declarations(rule)) {
                // `overflow: hidden auto` (the two-value shorthand) is scrollable on one axis, so every
                // token is judged, not the whole value.
                const scrollable = value.split(/\s+/).includes('auto') || value.split(/\s+/).includes('scroll');
                if (/^overflow(?:-[xy])?$/.test(property) && scrollable) {
                    withOverflow.push({ name, selectors: rule.selectors, text: name + ': ' + rule.selectors.join(', ') + ' { ' + property + ': ' + value + ' }' });
                }
            }
        }
    }

    const barEntries = withOverflow.filter((entry) => entry.selectors.includes(BAR_ROW_SELECTOR));
    const aboutEntries = withOverflow.filter((entry) => entry.selectors.includes(ABOUT_PAGE_SELECTOR));
    const others = withOverflow.filter((entry) => !entry.selectors.includes(BAR_ROW_SELECTOR)
        && !entry.selectors.includes(ABOUT_PAGE_SELECTOR));

    assert.equal(others.length, 1,
        'every scroll container in the overlay other than «' + BAR_ROW_SELECTOR + '» and «'
        + ABOUT_PAGE_SELECTOR + '» has to be the table block, and there is exactly one of them: '
        + withOverflow.map((entry) => entry.text).join(' | '));
    assert.match(others[0].text, /\.ck-content \.table/,
        'and that one rule has to be the table block: ' + others[0].text);

    assert.ok(barEntries.length <= 1,
        'and the exception is that one selector, written once - ' + barEntries.length + ' rules target it: ' +
        withOverflow.map((entry) => entry.text).join(' | '));

    if (barEntries.length === 1) {
        assert.match(barEntries[0].text, / \{ overflow-x: (?:auto|scroll) \}$/,
            'the exception is «' + BAR_ROW_SELECTOR + ' { overflow-x: … }» and nothing wider. An `overflow` ' +
            'shorthand would take the vertical axis too, and a row that scrolls both ways is not the ' +
            'one-line bar this exception was granted for: ' + barEntries[0].text);

        // What keeps the bar row's scroll container from behaving like a page: it clips vertically, so
        // nothing an item paints can be panned out of the row, and it can only ever pan along its own
        // width. Without this the exception would be "a box that scrolls", which is what the table block
        // already is and what prohibition ② is trying to keep off the page.
        const barRule = styleRules(readFileSync(join(OVERLAY_DIR, barEntries[0].name), 'utf8'))
            .find((rule) => rule.selectors.includes(BAR_ROW_SELECTOR));
        assert.ok(barRule, 'the bottom bar row rule could not be read back');
        const barOverflowY = new Map(declarations(barRule)).get('overflow-y');
        assert.ok(barOverflowY === 'hidden' || barOverflowY === 'clip',
            'the bottom bar row must confine its vertical overflow (`overflow-y: hidden`), or the icons can ' +
            'be panned out of the row and the bar stops standing where it was measured; found: ' + barOverflowY);
    }

    assert.ok(aboutEntries.length <= 1,
        'and the About exception is that one selector, written once - ' + aboutEntries.length + ' rules '
        + 'target it: ' + withOverflow.map((entry) => entry.text).join(' | '));

    if (aboutEntries.length === 1) {
        // The page scrolls its own long privacy text downward; it may not scroll sideways. An `overflow-x`
        // on the same selector arrives as its own entry above and fails the count, so this pins the one
        // axis the exception was granted for.
        assert.match(aboutEntries[0].text, / \{ overflow-y: (?:auto|scroll) \}$/,
            'the About exception is «' + ABOUT_PAGE_SELECTOR + ' { overflow-y: … }» and nothing wider. A ' +
            'full-page overlay scrolls its own content down; an `overflow-x` there, or the `overflow` ' +
            'shorthand, would pan the whole page sideways, which is the trade T-22 refused: ' +
            aboutEntries[0].text);
    }
});
