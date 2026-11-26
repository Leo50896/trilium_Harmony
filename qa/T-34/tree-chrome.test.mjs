// Task: T-34 — the tree screen's chrome, after T-53 put the bottom bar back on upstream's source: the
// bar carries upstream's six entries (five launcher slots plus the global menu), the calendar slot is
// visible, the tree screen has no toolbar row, the sync status row keeps the mount point T-30 needs,
// and nothing floats over the list.
// Traceability: PRD v13 §4 M5 (DoD 4 / 7 / 8, as corrected by CRD 0010, CRD 0011, CRD 0022 and
//   finally CRD 0024) + ADR 0011 v6 (sub-decisions 6, 7, 8) + CRD 0011 (no toolbar row) + HLD v17 +
//   T-34's own DoD items in docs/tasks/tasks.md, as re-pointed by T-53 (`## T-53` DoD 1 and 3).
// It proves, over the real overlay stylesheet, the real upstream sources and the real injected tree:
//
//   * the bottom bar: upstream ships five launcher slots in a fixed order, the calendar among them, and
//     the phone bar renders all five plus the global menu - six entries. T-34's old "hide the calendar
//     and count five" is undone by T-53 DoD 1 / CRD 0024: the calendar is visible again.
//   * the bar's sizes are upstream's own pair - `--launcher-pane-horiz-size: 54px`,
//     `--launcher-pane-horiz-button-margin: 8px`, box `calc(54 - 2 * 8) = 38px` - and the overlay adds
//     no minimum of its own (T-53 DoD 3).
//   * no toolbar: the stylesheet carries no toolbar rule, the injected tree renders none, and the
//     screen goes from the navigator root straight into the tree;
//   * the mount point contract: `.mobile-note-navigator` still holds `.mobile-navigator-scroll` as its
//     direct child, so T-30's `insertBefore(row, scrollEl)` lands between the search row and the tree;
//   * nothing floats: this stylesheet adds no fixed-position control (the one fixed element left on
//     the screen, `#tn-pick-image`, belongs to T-31 and is re-checked by T-32);
//   * the CSS contract the file already keeps: phone-scoped selectors, no bare `env()`, no bare
//     `!important`, and at least three touch targets at 44px or more.
//
// What this file cannot prove, and does not claim: no browser runs here. That the bar really shows six
// entries at 54/8/38, that the root row is the first thing under the search row, and that the screen
// reads "search -> root row -> tree -> bar" with nothing over it are device facts, covered by T-53's
// device DoD items and recorded in docs/evidence/M5/T-53-bar-source.md.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { findToken, readTokens } from '../../compatibility/build/tokens.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, '..', '..');
const buildDir = join(repoRoot, 'compatibility', 'build');
const upstreamJsonPath = join(buildDir, 'upstream.json');
const cssPath = join(repoRoot, 'compatibility', 'overlay', 'standalone', '57-mobile-tree.css');
const layoutCssPath = join(repoRoot, 'compatibility', 'overlay', 'standalone', '50-mobile-layout.css');

/**
 * The one table the sizes live in now (`docs/design/api/tokens-spec.md` v8).
 *
 * T-04 moved the bar's row and margin into `compatibility/spec/tokens.json` as `bottombar.pane-size`
 * and `bottombar.button-margin`, and the tree's row height and handle into `tree.row-height` and
 * `tree.toggle-size`; the stylesheets read them as `var(--tn-*)` (tokens-spec v8 section 4). The two
 * assertions below that used to match the literals are the T-34 DoD items that name them, so since
 * CRD 0008 they resolve through this table: the numbers are still 54 / 8 / 38 / 44, but they come from
 * `tokens.json`, and the declaration also has to name its token - a literal left behind is red.
 */
const TOKENS = readTokens(join(repoRoot, 'compatibility', 'spec', 'tokens.json'));

/** The token named `name`; a slot that is gone is a failure, not a silent skip (`E_UNKNOWN_SLOT`). */
function token(name) {
    const found = findToken(TOKENS, name);
    assert.ok(found, 'tokens.json declares no `' + name + '`, so the value this case reads has no home ' +
        '(E_UNKNOWN_SLOT, tokens-spec v8 section Rules)');
    return found;
}

/** The token's `value` as a px number (`54px` -> 54); a value that is not a length is a failure. */
function tokenPx(name) {
    const value = token(name).value;
    const number = /^(\d+(?:\.\d+)?)px$/.exec(String(value).trim());
    assert.notEqual(number, null, '`' + name + '` must be a length for the layout to be sized by it, found ' +
        JSON.stringify(value));
    return Number(number[1]);
}

/** `var(--tn-<name>)`, the exact declaration value the stylesheet has to carry. */
function varOf(name) {
    return 'var(' + token(name).cssVar + ')';
}

/**
 * A declaration value as a px number, resolved through `tokens.json`: `var(--tn-x)`,
 * `calc(var(--tn-x) * N)`, and a plain `Npx`. Anything else is `null`.
 */
function lengthPx(value) {
    const text = String(value ?? '').trim();
    const calc = /^calc\(\s*var\(\s*(--tn-[a-z0-9-]+)\s*\)\s*\*\s*(\d+(?:\.\d+)?)\s*\)$/.exec(text);
    if (calc) {
        const base = basePx(calc[1]);
        return base === null ? null : base * Number(calc[2]);
    }
    const single = /^var\(\s*(--tn-[a-z0-9-]+)\s*\)$/.exec(text);
    if (single) {
        return basePx(single[1]);
    }
    const plain = /^(\d+(?:\.\d+)?)px$/.exec(text);
    return plain ? Number(plain[1]) : null;
}

/** The px value behind one `--tn-*` name, or `null` when the table does not declare it. */
function basePx(cssVar) {
    const found = TOKENS.tokens.find((candidate) => candidate.cssVar === cssVar);
    if (!found) {
        return null;
    }
    const number = /^(\d+(?:\.\d+)?)px$/.exec(String(found.value).trim());
    return number ? Number(number[1]) : null;
}

/**
 * Every length one declaration value carries, resolved through `tokens.json`.
 *
 * A shorthand like `flex: 0 0 var(--tn-tree-toggle-size)` holds one length among three words, so the
 * value is tried whole and then word by word. Words that are not lengths (`0`, `auto`) resolve to
 * `null` and are dropped - the same thing the old `(\d+)px` scan did by finding nothing in them.
 */
function lengthsIn(value) {
    const whole = lengthPx(value);
    if (whole !== null) {
        return [whole];
    }
    const found = [];
    for (const part of String(value ?? '').trim().split(/\s+/)) {
        const one = lengthPx(part);
        if (one !== null) {
            found.push(one);
        }
    }
    return found;
}

/** The phone launch bar's own definition, and the phone shell, both read from the pinned upstream. */
const LAUNCH_BAR_FILE = 'packages/trilium-core/src/services/hidden_subtree_launcherbar.ts';
const MOBILE_LAYOUT_FILE = 'apps/client/src/layouts/mobile_layout.tsx';
const NAVIGATOR_FILE = 'apps/client/src/widgets/mobile_widgets/MobileNoteNavigator.tsx';
const ANCHOR_ID = 'mobile-navigator-tree';

/**
 * Upstream's own bar geometry, from `theme-next/base.css`: the row, the margin it subtracts twice, and
 * the box that arithmetic lands on. T-53 DoD 3 / CRD 0024 put these back after T-42 and T-50 had
 * carried 48/40 and a 0px margin; the overlay now adds no minimum of its own, so the box is exactly
 * `calc(54 - 2 * 8)`. Since CRD 0008 the two lengths come out of `tokens.json`
 * (`bottombar.pane-size`, `bottombar.button-margin`), and the box is the arithmetic over them.
 */
const BAR_ROW = tokenPx('bottombar.pane-size');
const BAR_BUTTON_MARGIN = tokenPx('bottombar.button-margin');
const BAR_BUTTON = BAR_ROW - 2 * BAR_BUTTON_MARGIN;

const manifest = JSON.parse(readFileSync(upstreamJsonPath, 'utf8'));
const upstreamRoot = join(repoRoot, manifest.upstream.directory);
const launchBarSource = readFileSync(join(upstreamRoot, LAUNCH_BAR_FILE), 'utf8');
const layoutSource = readFileSync(join(upstreamRoot, MOBILE_LAYOUT_FILE), 'utf8');

const { loadInjections } = await import(pathToFileURL(join(buildDir, 'inject.mjs')).href);
const loaded = await loadInjections(upstreamJsonPath);
const entry = loaded.find((item) => item.id === ANCHOR_ID);
const replaceText = entry?.replace?.[0] ?? '';

/** `entry` is what the rendering cases below read; without it each would fail for the same wrong reason. */
function requireEntry() {
    assert.notEqual(entry, undefined,
        'compatibility/build/upstream.json must carry the "' + ANCHOR_ID + '" anchor (T-33 owns it)');
    return entry;
}

// ---------------------------------------------------------------------------
// The bottom bar: upstream's five launcher slots, plus the menu, is six entries
// ---------------------------------------------------------------------------

/** The note ids of `mobileVisibleLaunchers`, in the order the bar renders them. */
function mobileVisibleLaunchers() {
    const start = launchBarSource.indexOf('const mobileVisibleLaunchers: HiddenSubtreeItem[] = [');
    assert.ok(start > 0, 'upstream no longer declares mobileVisibleLaunchers: ' + LAUNCH_BAR_FILE);
    const end = launchBarSource.indexOf('\n    ];', start);
    assert.ok(end > start, 'the mobileVisibleLaunchers array is not closed where it used to be');
    const block = launchBarSource.slice(start, end);
    return [...block.matchAll(/id:\s*"(_lbMobile[A-Za-z]+)"/g)].map((match) => match[1]);
}

test('bar: the phone bar shows upstream\'s five launcher slots, calendar included, in upstream\'s order', () => {
    const entries = mobileVisibleLaunchers();
    assert.equal(entries.length, 5,
        'the phone bar is built from five upstream launcher slots; the sixth entry is the global menu, ' +
        'checked in the next case. Found: ' + entries.join(', '));

    // T-53 DoD 1 / CRD 0024: the calendar is visible again, so all five slots are on the bar. The order
    // is upstream's own, because "align with the source" is about the rendered bar, not only the count.
    const expected = [
        '_lbMobileBackInHistory',
        '_lbMobileForwardInHistory',
        '_lbMobileJumpTo',
        '_lbMobileCalendar',
        '_lbMobileTabSwitcher'
    ];
    assert.deepEqual(entries, expected,
        'the phone bar must be upstream\'s five launcher slots in upstream\'s order; the calendar slot ' +
        'is one of them since T-53 DoD 1 removed the `display: none` T-34 added: ' + entries.join(', '));
});

test('bar: the sixth entry is the global menu, rendered beside the launcher container', () => {
    const paneAt = layoutSource.indexOf('id("launcher-pane")');
    assert.ok(paneAt > 0, 'the phone shell no longer builds #launcher-pane: ' + MOBILE_LAYOUT_FILE);
    const barAt = layoutSource.indexOf('id("mobile-bottom-bar")');
    assert.ok(barAt > 0 && barAt < paneAt, 'the launcher pane sits inside #mobile-bottom-bar');
    assert.ok(layoutSource.includes('<GlobalMenuWidget isHorizontalLayout />'),
        'the bar\'s last entry is the global menu, rendered beside the launcher container: without ' +
        'it the bar would carry five entries, not upstream\'s six');

    // The count itself: five slots plus the menu. T-34's old claim was "hide the calendar, keep five";
    // T-53 reverses it, so the assertion is the sum rather than a subtraction.
    assert.equal(mobileVisibleLaunchers().length + 1, 6,
        'five launcher slots plus the global menu is upstream\'s six-entry phone bar (CRD 0024, ' +
        'M5 DoD 7 re-pointed from "5 items" to "upstream\'s 6")');
});

test('bar: the calendar slot is not hidden, so it renders with the rest of upstream\'s entries', () => {
    // T-53 DoD 1 deleted the one rule T-34 added. A `display: none` left behind - in a rule or in a
    // comment that still names the id - is the same wrong answer as the rule itself.
    const treeCss = readCss();
    assert.equal(treeCss.includes('_lbMobileCalendar'), false,
        '57-mobile-tree.css still names the calendar launcher: T-53 DoD 1 removed the rule that hid it ' +
        'and the comment that went with it');
    assert.doesNotMatch(treeCss, /#launcher-pane[^{]*\{[^}]*display:\s*none/i,
        'a rule still hides something inside the launcher pane');

    // The layout stylesheet is the other place a launcher rule could live; it must not hide it either.
    const layoutCss = readFileSync(layoutCssPath, 'utf8');
    assert.equal(layoutCss.includes('_lbMobileCalendar'), false,
        '50-mobile-layout.css names the calendar launcher, so something there may still be sizing or ' +
        'hiding an entry that upstream owns');
    assert.doesNotMatch(stripComments(layoutCss), /#launcher-pane[^{]*\{[^}]*display:\s*none/i,
        'the layout overlay still hides something inside the launcher pane');

    // A control for the two assertions above: a file gutted down to nothing would satisfy them, and it
    // would also stop being the tree stylesheet. The tree rows have to still be there.
    assert.match(treeCss, /body\.mobile \.tn-tree-rows\s*\{/, 'the tree stylesheet no longer styles the rows');
});

test('bar: the overlay adds no floor - upstream\'s calc(54 - 2 * 8) = 38 sizes the buttons', () => {
    // T-53 DoD 3 deleted T-42/T-50's `min-width`/`min-height` floors along with the 48/40 rows. What is
    // left has to be upstream's pair and nothing standing between it and the button box. The pair is
    // `tokens.json`'s (`bottombar.pane-size` / `bottombar.button-margin`) since CRD 0008, so each
    // declaration has to be that token's `var()` and the length it resolves to has to be the table's.
    const layoutCode = stripComments(readFileSync(layoutCssPath, 'utf8'));
    const barRule = /body\.mobile #mobile-bottom-bar\s*\{([^}]*)\}/.exec(layoutCode);
    assert.ok(barRule, '50-mobile-layout.css no longer carries the bar\'s own rule (body.mobile #mobile-bottom-bar)');
    const rowDecl = new RegExp('--launcher-pane-horiz-size:\\s*var\\(\\s*' + token('bottombar.pane-size').cssVar + '\\s*\\)');
    assert.match(barRule[1], rowDecl,
        'the bar row must read `var(--tn-bottombar-pane-size)` - upstream\'s 54px, held in tokens.json - ' +
        '(tokens-spec v8 section 4, row 14; T-53 DoD 3 / CRD 0024), found:\n' + barRule[1].trim());
    const marginDecl = new RegExp('--launcher-pane-horiz-button-margin:\\s*var\\(\\s*' +
        token('bottombar.button-margin').cssVar + '\\s*\\)');
    assert.match(barRule[1], marginDecl,
        'the button margin upstream subtracts twice must read `var(--tn-bottombar-button-margin)` - ' +
        'upstream\'s 8px, held in tokens.json - (tokens-spec v8 section 4, row 15; T-53 DoD 3 / CRD 0024), ' +
        'found:\n' + barRule[1].trim());

    // And what those two declarations resolve to, read back through the same table: the pair upstream
    // computes its box from has to be the pair the table holds.
    const rowValue = /--launcher-pane-horiz-size:\s*([^;}]+)/.exec(barRule[1])?.[1];
    const marginValue = /--launcher-pane-horiz-button-margin:\s*([^;}]+)/.exec(barRule[1])?.[1];
    assert.equal(lengthPx(rowValue), BAR_ROW,
        'the bar row resolves to ' + BAR_ROW + 'px through tokens.json, found ' + rowValue);
    assert.equal(lengthPx(marginValue), BAR_BUTTON_MARGIN,
        'the button margin resolves to ' + BAR_BUTTON_MARGIN + 'px through tokens.json, found ' + marginValue);

    // No minimum of ours on the buttons: upstream's `width`/`height` own the box with `!important`, so a
    // `min-width` here could only lift the painted box off the 38px the pair computes.
    const floors = [];
    for (const match of layoutCode.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
        const selectors = match[1];
        if (!/#mobile-bottom-bar/.test(selectors) || !/\.(launcher-button|global-menu)\b/.test(selectors)) {
            continue;
        }
        for (const part of match[2].split(';')) {
            if (/^\s*min-(width|height|block-size|inline-size)\s*:/.test(part)) {
                floors.push(part.trim() + ' on ' + selectors.trim());
            }
        }
    }
    assert.deepEqual(floors, [],
        'the overlay still floors a bottom-bar button: T-53 DoD 3 leaves the box to upstream\'s ' +
        'calc(54 - 2 * 8) = 38, so any minimum here is a number upstream does not have: ' + floors.join(' | '));

    assert.equal(BAR_BUTTON, 38,
        'the arithmetic this case pins, against the device reading: ' + BAR_ROW + ' - 2 * ' +
        BAR_BUTTON_MARGIN + ' = 38 (a 114 physical px button at density 3)');
});

// ---------------------------------------------------------------------------
// No toolbar row on the tree screen
// ---------------------------------------------------------------------------

test('no toolbar: the stylesheet carries no toolbar rule, for the toolbar or its breadcrumb line', () => {
    const css = readCss();
    // Whole text, comments included: a rule left in a comment is a rule someone will restore.
    for (const gone of ['tn-tree-toolbar', 'tn-tree-crumbs', 'tn-sync-host']) {
        assert.equal(css.includes(gone), false,
            '57-mobile-tree.css still mentions ' + JSON.stringify(gone) + ': the tree screen has no ' +
            'toolbar row since CRD 0011, and a rule for one would be dead code nobody dares delete');
    }
});

test('no toolbar: the injected tree renders none, and goes straight from the root into the tree', () => {
    requireEntry();
    for (const gone of ['tn-tree-toolbar', 'tn-tree-crumbs', 'mobile-navigator-toolbar']) {
        assert.equal(replaceText.includes(gone), false,
            'the tree still renders ' + JSON.stringify(gone) + ': the first thing under the search ' +
            'row has to be the tree\'s own first row');
    }
    assert.match(replaceText, /<div className="mobile-note-navigator">\s*<div\s+ref=\{scrollRef\}\s+className="mobile-navigator-scroll"/,
        'the tree screen is the navigator root and then its scroll container, with no row in ' +
        'between: that is the whole "no toolbar" claim in the markup');
});

// ---------------------------------------------------------------------------
// The mount point T-30 mounts the status row against
// ---------------------------------------------------------------------------

test('mount point: the navigator root still holds the scroll container as its direct child', () => {
    requireEntry();
    for (const [needle, why] of [
        ['mobile-note-navigator', 'the root class T-30 looks the mount inside'],
        ['mobile-navigator-scroll', 'the scroll container T-30 inserts the status row before']
    ]) {
        assert.equal(replaceText.includes(needle), true,
            'the replacement never mentions ' + JSON.stringify(needle) + ': ' + why);
    }

    // `insertBefore(row, scrollEl)` puts the status row where the scroll container is, so the scroll
    // container must be the navigator root's direct child: one layer deeper and the row would land
    // above that layer instead, which on screen is still above the tree but no longer the row T-30
    // measures against.
    assert.match(replaceText,
        /<div className="mobile-note-navigator">\s*<div\s+ref=\{scrollRef\}\s+className="mobile-navigator-scroll"/,
        'the scroll container must be the first child of .mobile-note-navigator, not a grandchild ' +
        'behind a wrapper element');

    // The tree lives inside that scroll container, so "before the scroll container" is also "above
    // the tree" - the row lands between the quick search row and the tree, which is where the ADR
    // puts it.
    const scrollAt = replaceText.indexOf('className="mobile-navigator-scroll"');
    const rowsAt = replaceText.indexOf('className="tn-tree-rows"');
    assert.ok(rowsAt > scrollAt,
        'the tree rows must be rendered inside the scroll container: found the rows before the ' +
        'container they belong to, so inserting before the container would not be inserting above ' +
        'the tree');
});

// ---------------------------------------------------------------------------
// Nothing floats over the list
// ---------------------------------------------------------------------------

test('floating: this stylesheet adds no fixed-position control of its own', () => {
    const rules = styleRules(readCss());
    const fixed = [];
    for (const rule of rules) {
        for (const [property, value] of declarations(rule)) {
            if (property === 'position' && /^(fixed|sticky)$/.test(value)) {
                fixed.push(rule.selectors.join(', ') + ' -> ' + value);
            }
        }
    }
    assert.deepEqual(fixed, [],
        'the tree screen keeps every control in the document flow: ' + fixed.join(' | ') + '. The one ' +
        'fixed element still on the screen is #tn-pick-image, which T-31\'s DoD 7 closes and T-32\'s ' +
        'DoD 5 re-checks; this file must not add a second one');
});

// ---------------------------------------------------------------------------
// The stylesheet contract (unchanged from T-33, re-asserted here because this task edits the file)
// ---------------------------------------------------------------------------

/** The stylesheet as text, so a missing file is one clear failure instead of five confusing ones. */
function readCss() {
    const text = readFileSync(cssPath, 'utf8');
    assert.ok(text.trim().length > 0, 'compatibility/overlay/standalone/57-mobile-tree.css is empty');
    return text;
}

function stripComments(css) {
    return css.replace(/\/\*[\s\S]*?\*\//g, ' ');
}

/** Every style rule of the file as `{ selectors, declarations }`; at-rules are refused, not skipped. */
function styleRules(css) {
    const code = stripComments(css);
    assert.equal(/@(media|supports|layer|container)\b/.test(code), false,
        'this file holds flat rules only, so every selector in it can be checked by machine');
    const rules = [];
    for (const match of code.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
        rules.push({
            selectors: match[1].split(',').map((selector) => selector.trim()).filter(Boolean),
            declarations: match[2]
        });
    }
    return rules;
}

/** The declarations of one rule body as `[property, value]` pairs. */
function declarations(rule) {
    return rule.declarations
        .split(';')
        .map((part) => part.trim())
        .filter(Boolean)
        .map((part) => {
            const colon = part.indexOf(':');
            return [part.slice(0, colon).trim(), part.slice(colon + 1).trim()];
        });
}

test('css: every selector is phone-scoped, and no bare env() or !important is used', () => {
    const css = readCss();
    const rules = styleRules(css);
    assert.ok(rules.length >= 7, 'expected a real stylesheet, got ' + rules.length + ' rule(s)');

    const unscoped = [];
    for (const rule of rules) {
        for (const selector of rule.selectors) {
            if (!/^body\.mobile(?![-\w])/.test(selector)) {
                unscoped.push(selector);
            }
        }
    }
    assert.deepEqual(unscoped, [],
        'these selectors would reach the desktop layout too: ' + unscoped.join(' | '));

    assert.equal(stripComments(css).includes('env('), false,
        'a bare env() reads the engine\'s inset and ignores the value the host injects; this file ' +
        'needs no inset at all, so it must read none');

    const codeLines = css.replace(/\/\*[\s\S]*?\*\//g, (comment) => comment.replace(/[^\n]/g, ' '))
        .split(/\r?\n/);
    const rawLines = css.split(/\r?\n/);
    const important = codeLines
        .map((line, index) => (line.includes('!important') ? rawLines[index].trim() : null))
        .filter((line) => line !== null);
    assert.deepEqual(important, [],
        'this file beats upstream by naming classes upstream never emits, so it needs no !important: ' +
        important.join(' | '));
});

test('css: at least three touch targets reach 44px, and the tree\'s own ones are among them', () => {
    const rules = styleRules(readCss());
    const bigTargets = new Set();
    for (const rule of rules) {
        for (const [property, value] of declarations(rule)) {
            if (!['min-width', 'min-height', 'width', 'height', 'flex'].includes(property)) continue;
            // The lengths are read through `tokens.json` since CRD 0008: the row and the handle are
            // `var(--tn-tree-row-height)` / `var(--tn-tree-toggle-size)` now, and the fingertip floor is
            // `tree.toggle-size`'s own value (44), not a number copied into this case.
            for (const size of lengthsIn(value)) {
                if (size >= tokenPx('tree.toggle-size')) {
                    for (const selector of rule.selectors) bigTargets.add(selector);
                }
            }
        }
    }
    assert.equal(bigTargets.size >= 3, true,
        'the PRD measures a fingertip at 44vp - the value `tree.toggle-size` holds in tokens.json - so ' +
        'the rows and the expand handle have to clear it: only ' + bigTargets.size + ' selector(s) do - ' +
        [...bigTargets].join(' | '));
    for (const selector of ['body.mobile .tn-tree-row', 'body.mobile .tn-tree-toggle']) {
        assert.equal(bigTargets.has(selector), true,
            selector + ' is a tap target on this screen and must be at least ' + tokenPx('tree.toggle-size') +
            'px in one dimension');
    }
});
