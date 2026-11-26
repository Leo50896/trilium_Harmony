// QA case T-05-2 (plan `M2-plan.md`, line 15).
// Traceability: T-05 DoD item 4a — "at least three 44px-level minimum sizes" (the fingertip target),
// read together with PRD v6 §3 usability: "touch targets are 44 vp or more".
//
// What this proves, in one line: the sizes the overlay *declares* are the sizes that were *measured*
// on the device — a declaration and a measurement that have drifted apart mean the thing measured was
// not the thing declared, and the 44px claim is then true only on paper.
//
// Where the measured numbers come from: `docs/evidence/M2/T-05-touch.md` §1.2, §2.1 and §2.2 (the
// file lives in the job folder while the job runs). Device: 1320×2232 physical, `Density: 3`, so
// 1 CSS px = 3 physical px (§1 measured exactly that). When that file is reachable from this tree the
// case re-reads it and checks that the constants below are the numbers written there; when it is not
// (the job folder is dropped when the job ends) the constants stay, and the case still binds the
// stylesheet to them — it only says so out loud instead of pretending it re-read the evidence.
//
// One pair in that evidence is now historical, and the case says so instead of comparing it with the
// current stylesheet. `T-05-touch.md` §1.2 counted the bottom bar at **207** physical px while the icon
// row was still 56px (1 + 56 + 12 = 69 CSS px). T-42 cut the row to 48 and T-50 to 40 with the margin at
// 0 (CRD 0022), readings the real device confirmed at 183 and 159 physical px. T-53 then put the bar
// back on upstream's own pair - `--launcher-pane-horiz-size: 54px` and
// `--launcher-pane-horiz-button-margin: 8px` (CRD 0024, `docs/tasks/tasks.md` v71 `## T-53` DoD 3) - so
// the bar is 67 CSS px and the same 1320×2232 real device reads **201** physical px:
// `docs/evidence/M5/T-53-bar-source.md` §4.2 records `#mobile-bottom-bar` at `[0,1947][1320,2148]` (201
// physical) with the row at 162 physical (54 CSS) and each button 114×114 (38×38, `calc(54 - 2 * 8)`).
// 207 - 201 = 6 physical = 2 CSS = 56 - 54, and the reserve never moved.
//
// The current figure, 201, is a reading from the T-53 device run, not from the T-05 screenshots; it is
// named where it is used for that reason. The T-50 reading (53 CSS / 159 physical) is kept only as
// history in this comment: it describes a row that is no longer in the stylesheet.
//
// The three regions that still carry a 44px floor are checked separately on purpose. ">= 3 minimums"
// is satisfied by three declarations piled onto one selector, and that is not what the item is for: the
// title bar, the editor toolbar and a tree row are three different places a thumb lands. The bottom bar
// left this set with T-53 DoD 3 (upstream's box is 38, and the overlay adds no floor), so its own
// check is the "no minimum, upstream's calc" one below - not a fourth region.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { findToken, readTokens } from '../../compatibility/build/tokens.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, '..', '..');
const OVERLAY_PATH = join(repoRoot, 'compatibility', 'overlay', 'standalone', '50-mobile-layout.css');

/**
 * The one table the bar's sizes live in now (`docs/design/api/tokens-spec.md` v8).
 *
 * T-04 moved `--launcher-pane-horiz-size: 54px` and `--launcher-pane-horiz-button-margin: 8px` into
 * `compatibility/spec/tokens.json` as `bottombar.pane-size` and `bottombar.button-margin`, and the
 * stylesheet reads them as `var(--tn-*)` (tokens-spec v8 section 4, rows 14 and 15). CRD 0008 moved
 * this case off the literals for that reason: the assertions below still land on 54 and 8, but they
 * read them out of the table instead of copying them, and they also require the declaration to be that
 * token's `var()` - so a literal left behind, or the wrong token, is still red.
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
    assert.notEqual(number, null, '`' + name + '` must be a length for the bar to be one, found ' +
        JSON.stringify(value));
    return Number(number[1]);
}

/** `var(--tn-<name>)`, the exact declaration value the stylesheet has to carry. */
function varOf(name) {
    return 'var(' + token(name).cssVar + ')';
}

/**
 * A declaration value as a px number: `var(--tn-x)` and `calc(var(--tn-x) * N)` resolve through
 * `tokens.json`, and a plain `Npx` is itself (`N`). Anything else is `null` - the same "not a length"
 * the old `px()` reported, now with the table in the middle.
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

/** §1 of the evidence: `1320 / 440 = 3`, `2232 / 744 = 3` — one CSS px is three physical pixels. */
const DENSITY = 3;

/** The evidence's own tolerance: one CSS px. A measured value may differ by at most one CSS px. */
const TOLERANCE_PHYSICAL = DENSITY;

/**
 * The four measurements from `T-05-touch.md` that T-42, T-50 and T-53 did not move, in physical pixels, each
 * against the length the overlay declares for it. `measured` is what the screenshot or
 * `uitest dumpLayout` showed.
 *
 * The bottom bar's own box is **not** in this list any more. T-42 shrank its icon row from 56 to 48,
 * T-50 to 40, and T-53 restored upstream's 54 with an 8px margin, so the `69px ↔ 207` pair the evidence
 * recorded no longer describes the declaration on disk, and neither does the 44px pressed-state box
 * §2.1 counted: that box is the bar button's own minimum scaled by upstream's `:active`, and T-53 leaves
 * the box to upstream's `calc(54 - 2 * 8) = 38`. The bar's pair is checked on its own below, and its
 * button box is the last entry here - a 38px box read against a real-device `uitest dumpLayout` from
 * the T-53 run rather than against `T-05-touch.md`.
 */
const MEASUREMENTS = [
    { what: 'the title bar fill (52px, 1px bottom border included)', declared: 52, measured: 156, where: '§1.2' },
    { what: 'a tree row (min-height 52px, separator line excluded)', declared: 52, measured: 154, where: '§1.2' },
    { what: 'the pressed-state box of a title-bar button (44px)', declared: 44, measured: 129, where: '§2.2' },
    { what: 'a bottom-bar button box (38px, upstream calc(54 - 2 * 8), CRD 0024)', declared: 38, measured: 114, where: 't53-run/tree-final.json §4.2' }
];

/**
 * The bottom bar's height, as the evidence counted it and as the stylesheet now declares it.
 *
 * `before` is `T-05-touch.md` §1.2: 1px border + 56px row + 12px reserve = 69 CSS px = **207** physical,
 * counted on the device. `after` is T-53's state, as the real device read it: the same border and the
 * same reserve over the row upstream's `--launcher-pane-horiz-size` sets (CRD 0024,
 * `docs/tasks/tasks.md` v71 `## T-53` DoD 3) = 67 CSS px = **201** physical px -
 * `docs/evidence/M5/T-53-bar-source.md` §4.2 (`#mobile-bottom-bar` `[0,1947][1320,2148]`, row 162
 * physical = 54 CSS, both 1320×2232 at density 3). The T-42/T-50 readings (61/183 and 53/159) are
 * history in the case's header; they describe rows no longer in the stylesheet. The field is still
 * named `expected` because that is what it was while the arithmetic was the only witness.
 *
 * The row, the margin and the reserve are read from `tokens.json` since CRD 0008 (`bottombar.pane-size`,
 * `bottombar.button-margin`, `bottombar.offset`): the readings 201 and 207 were taken with those
 * values, so the case keeps binding the evidence to the table rather than to a copy of the numbers.
 */
const BOTTOM_BAR = {
    before: { row: 56, border: 1, reserve: tokenPx('bottombar.offset'), measured: 207 },
    after: { row: tokenPx('bottombar.pane-size'), border: 1, reserve: tokenPx('bottombar.offset'), expected: 201 }
};

/**
 * The three 44px regions of DoD 4a, each with the selector that has to carry its own minimum.
 *
 * T-05 DoD 4a asks for "at least three 44px-level minimum sizes". The bottom bar used to be one of the
 * four; CRD 0022 cut it to 40 and CRD 0024 then took the whole bar back to upstream, which sizes each
 * button `calc(54 - 2 * 8) = 38` (T-53 DoD 3) and whose overlay carries no minimum at all. So the bar
 * is no longer a region this item can count, the other three stay at 44, and the bar's box is checked
 * against upstream's own arithmetic below - not against a floor that no longer exists.
 *
 * The plan's line names "语言列表行" as another region; that row lives in `52-mobile-setup.css` and is
 * checked by the T-07 skin case, not here. The three regions of *this* stylesheet are the title bar,
 * the toolbar and the tree row.
 */
const REGION_FLOOR = 44;
// The bar's own pair, from `tokens.json` (CRD 0008). `BOTTOM_BAR_BOX` is the arithmetic upstream's
// `!important` `calc(size - 2 * margin)` performs, and the 38 it has to land on is a device reading
// (`MEASUREMENTS`, 114 physical / density 3), not a value out of the table.
const BOTTOM_BAR_ROW = tokenPx('bottombar.pane-size');
const BOTTOM_BAR_MARGIN = tokenPx('bottombar.button-margin');
const BOTTOM_BAR_BOX = BOTTOM_BAR_ROW - 2 * BOTTOM_BAR_MARGIN; // 38, upstream's `calc`

const REGIONS = [
    { what: 'the title bar buttons', floor: REGION_FLOOR, match: (sel) => /\.title-row/.test(sel) && /\.icon-action\b/.test(sel) },
    { what: 'the editor toolbar island', floor: REGION_FLOOR, match: (sel) => /\.classic-toolbar-island\b/.test(sel) },
    { what: 'a tree screen row', floor: REGION_FLOOR, match: (sel) => /\.mobile-navigator-row\b/.test(sel) }
];

function readOverlay() {
    assert.ok(existsSync(OVERLAY_PATH), 'the overlay is missing: ' + OVERLAY_PATH);
    return readFileSync(OVERLAY_PATH, 'utf8');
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

/** The px number inside a value that is exactly `Npx`, or null. */
function px(value) {
    const match = /^(\d+(?:\.\d+)?)px$/.exec(value);
    return match ? Number(match[1]) : null;
}

/** Where the evidence file may be, in order. Reading only; nothing is written. */
function evidencePaths() {
    const paths = [];
    if (process.env.QA_EVIDENCE_DIR) {
        paths.push(process.env.QA_EVIDENCE_DIR);
    }
    if (process.env.QA_DOCS_HOME) {
        paths.push(join(process.env.QA_DOCS_HOME, 'docs', 'evidence', 'M2'));
        paths.push(join(process.env.QA_DOCS_HOME, 'evidence', 'M2'));
    }
    paths.push(join(repoRoot, 'docs', 'evidence', 'M2'));
    // The job's own record of where its documents live (`.dsh-crew/jobs/<slug>/state.json`), which is
    // the convention `qa/T-20` already uses.
    try {
        const jobsDir = join(repoRoot, '.dsh-crew', 'jobs');
        for (const slug of readdirSync(jobsDir)) {
            const statePath = join(jobsDir, slug, 'state.json');
            if (!existsSync(statePath)) {
                continue;
            }
            const state = JSON.parse(readFileSync(statePath, 'utf8'));
            if (typeof state.docsHome === 'string' && state.docsHome.length > 0) {
                paths.push(join(state.docsHome, 'docs', 'evidence', 'M2'));
            }
        }
    } catch (error) {
        // No job folder in this tree; the candidates above are all there is.
    }
    // Last resort: the crew's default temporary location for a job's docs home.
    try {
        const slug = repoRoot.replace(/:/g, '').replace(/[\\/]+/g, '-').replace(/^-+/, '');
        const base = join(tmpdir(), 'dsh-crew', slug);
        for (const job of readdirSync(base)) {
            paths.push(join(base, job, 'docs', 'evidence', 'M2'));
        }
    } catch (error) {
        // Same as above.
    }
    return paths;
}

/**
 * The evidence file's text, or a failure that names every path tried.
 *
 * It fails rather than skips on purpose: `qa/gaps.md` G4 records that the evidence for this job lives
 * in the job folder, which is not part of the repository's history, and that the cases reading it are
 * **red** once it is gone — not green, and not silently skipped. A green here after the job folder was
 * dropped would claim a measurement nobody could make any more.
 */
function readEvidenceOrFail(name) {
    const tried = evidencePaths().map((dir) => join(dir, name));
    for (const path of tried) {
        if (existsSync(path)) {
            return readFileSync(path, 'utf8');
        }
    }
    assert.fail('cannot find ' + name + '. Tried: ' + tried.join(' | ') +
        '. The measured values live in the job folder, which is not part of the repository history; ' +
        'set QA_DOCS_HOME to that docs home to run this case again (qa/gaps.md G4 records this gap)');
}

test('DoD 4a: the three 44px regions each carry their own minimum, and the bar\'s box is upstream\'s 38', () => {
    const rules = styleRules(readOverlay());
    const covered = [];
    const atFortyFour = [];
    for (const region of REGIONS) {
        const hits = [];
        for (const rule of rules) {
            if (!rule.selectors.some((selector) => region.match(selector))) {
                continue;
            }
            for (const [property, value] of declarations(rule)) {
                if (!/^min-(height|width|block-size|inline-size)$/.test(property)) {
                    continue;
                }
                const size = px(value);
                if (size !== null && size >= region.floor) {
                    hits.push(property + ': ' + value + ' on ' + rule.selectors.join(', '));
                }
            }
        }
        assert.ok(hits.length > 0,
            'no ' + region.floor + 'px-level minimum reaches ' + region.what + '; that target is under the ' +
            'size this region is held to and no screenshot would ever show it: ' + covered.join(' | '));
        covered.push(region.what + ' -> ' + hits[0]);
        if (region.floor >= REGION_FLOOR) {
            atFortyFour.push(region.what);
        }
    }
    assert.equal(covered.length, REGIONS.length,
        'every one of the three regions needs its own minimum, not three piled onto one selector: ' +
        covered.join(' | '));

    // The other half of DoD 4a: "at least three 44px-level minimum sizes". The bar used to be the
    // fourth region; T-53 DoD 3 took it back to upstream's `calc(54 - 2 * 8) = 38` and deleted the
    // overlay's floor, so the three that carry the item are the title bar, the toolbar and the tree row.
    // A second region dropping would leave the item with two, and this catches it.
    assert.ok(atFortyFour.length >= 3,
        'DoD 4a asks for at least three regions at 44px or more, and only ' + atFortyFour.length +
        ' are: ' + atFortyFour.join(', '));

    // The bar is no longer one of the three, and it must not be floored back up to one: a minimum of
    // ours would lift the painted box off upstream's arithmetic. The box itself is checked against the
    // pair in the next case; this is the "no floor" half.
    const barFloors = [];
    for (const rule of rules) {
        if (!rule.selectors.some((selector) => /#mobile-bottom-bar/.test(selector) &&
            /\.(launcher-button|global-menu)\b/.test(selector))) {
            continue;
        }
        for (const [property, value] of declarations(rule)) {
            if (/^min-(height|width|block-size|inline-size)$/.test(property)) {
                barFloors.push(property + ': ' + value + ' on ' + rule.selectors.join(', '));
            }
        }
    }
    assert.deepEqual(barFloors, [],
        'the overlay must carry no minimum for the bottom-bar buttons any more: T-53 DoD 3 puts the bar ' +
        'back on upstream\'s pair, which sizes a button calc(54 - 2 * 8) = 38, and a floor here could ' +
        'only lift the painted box off that arithmetic: ' + barFloors.join(' | '));
});

test('DoD 4a: upstream computes 38px from the 54px row and the 8px margin, and the overlay adds no minimum', () => {
    const rules = styleRules(readOverlay());
    const bars = rules.filter((rule) => rule.selectors.some((selector) => /#mobile-bottom-bar/.test(selector)));
    assert.ok(bars.length > 0, 'no rule reaches #mobile-bottom-bar at all');

    const found = new Map();
    for (const rule of bars) {
        for (const [property, value] of declarations(rule)) {
            if (property === '--launcher-pane-horiz-size' || property === '--launcher-pane-horiz-button-margin') {
                found.set(property, value);
            }
        }
    }
    // Upstream pins the bar's height and each button's width/height with `!important`, computed from
    // these two values. Overriding the properties would need an `!important` of our own; overriding
    // the variables does not, which is why the file has none.
    const barSize = lengthPx(found.get('--launcher-pane-horiz-size') ?? '');
    const margin = lengthPx(found.get('--launcher-pane-horiz-button-margin') ?? '');
    assert.notEqual(barSize, null, 'the bottom bar must set --launcher-pane-horiz-size to a length (its own ' +
        'token, `var(--tn-bottombar-pane-size)`), found ' + found.get('--launcher-pane-horiz-size'));
    assert.notEqual(margin, null, 'the bottom bar must set --launcher-pane-horiz-button-margin to a length ' +
        '(its own token, `var(--tn-bottombar-button-margin)`), found ' + found.get('--launcher-pane-horiz-button-margin'));

    // The values come from `tokens.json` now (CRD 0008), so the declaration also has to name the token
    // it comes from: a literal left behind, or the other bar token, is red here even when it happens to
    // resolve to the same number today.
    assert.equal(found.get('--launcher-pane-horiz-size'), varOf('bottombar.pane-size'),
        'the row must read `var(--tn-bottombar-pane-size)` (tokens-spec v8 section 4, row 14), not ' +
        found.get('--launcher-pane-horiz-size'));
    assert.equal(found.get('--launcher-pane-horiz-button-margin'), varOf('bottombar.button-margin'),
        'the margin must read `var(--tn-bottombar-button-margin)` (tokens-spec v8 section 4, row 15), not ' +
        found.get('--launcher-pane-horiz-button-margin'));

    // T-53 DoD 3 / CRD 0024 put upstream's own pair back: 54px row, 8px margin, so upstream computes
    // `54 - 2 * 8 = 38` for a button. The overlay carries no minimum any more - the floor T-05/T-42
    // carried held the box at 44 while the row shrank, and with upstream's pair back there is nothing
    // to hold up. Change the row, the margin or add a floor and one of the assertions below stops.
    const upstreamBox = barSize - 2 * margin;
    assert.equal(barSize, BOTTOM_BAR_ROW,
        'T-53 DoD 3 / CRD 0024 sets the icon row to upstream\'s ' + BOTTOM_BAR_ROW + 'px, which is the value ' +
        '`bottombar.pane-size` holds in tokens.json; the stylesheet says ' + barSize);
    assert.equal(margin, BOTTOM_BAR_MARGIN,
        'T-53 DoD 3 / CRD 0024 sets the button margin to upstream\'s ' + BOTTOM_BAR_MARGIN + 'px, which is the ' +
        'value `bottombar.button-margin` holds in tokens.json; the stylesheet says ' + margin);
    assert.equal(upstreamBox, BOTTOM_BAR_BOX,
        'the button size upstream computes from the bar is size - 2 * margin, which must land on ' +
        BOTTOM_BAR_BOX + 'px (CRD 0024, `calc(54 - 2 * 8)`); ' + barSize + ' - 2 * ' + margin + ' = ' + upstreamBox);
    assert.equal(BOTTOM_BAR_BOX, 38, 'the arithmetic CRD 0024 fixes, against the device reading: 54 - 2 * 8 = 38 ' +
        '(a 114 physical px button at density 3)');
    assert.ok(barSize >= BOTTOM_BAR_BOX,
        'the row itself must fit the ' + BOTTOM_BAR_BOX + 'px box, or it would overflow the bar it sits in: ' + barSize);

    // The other half: the overlay does not floor the buttons. A `min-width`/`min-height` of ours would
    // lift the painted box off the pair above, which is exactly what T-53 DoD 3 deleted.
    const buttonMinimums = new Map();
    for (const rule of rules) {
        if (!rule.selectors.some((selector) => /#mobile-bottom-bar/.test(selector) && /\.(launcher-button|global-menu)\b/.test(selector))) {
            continue;
        }
        for (const [property, value] of declarations(rule)) {
            if (property === 'min-width' || property === 'min-height') {
                buttonMinimums.set(property, lengthPx(value) ?? value);
            }
        }
    }
    assert.equal(buttonMinimums.get('min-width'), undefined,
        'the bottom-bar buttons must carry no min-width of ours: T-53 DoD 3 leaves the box to ' +
        'upstream\'s calc(54 - 2 * 8) = 38, found ' + buttonMinimums.get('min-width'));
    assert.equal(buttonMinimums.get('min-height'), undefined,
        'the bottom-bar buttons must carry no min-height of ours, same reason: ' +
        buttonMinimums.get('min-height'));

    // And nothing may set width/height on those buttons directly: upstream's own `!important` wins
    // that fight, so a direct width here would be dead code that reads as a fix.
    for (const rule of rules) {
        if (!rule.selectors.some((selector) => /\.(launcher-button|global-menu)\b/.test(selector))) {
            continue;
        }
        for (const [property, value] of declarations(rule)) {
            assert.equal(/^(width|height)$/.test(property), false,
                'upstream pins ' + property + ' on ' + rule.selectors.join(', ') + ' with !important, so ' +
                '`' + property + ': ' + value + '` here changes nothing; go through the bar variables instead');
        }
    }
});

test('DoD 4a: the bar is 67px high today, from 1px border + 54px row + 12px reserve, and the recorded 207 was the 69px bar', () => {
    const css = stripComments(readOverlay());
    // The floor of the reserve is the token `bottombar.offset` (tokens-spec v8 section 4, row 13), so
    // the pattern asks for that token's `var()` and not for the `12px` this case used to spell out.
    const offsetRule = new RegExp('--mobile-bottom-offset:\\s*max\\(var\\(--safe-area-inset-bottom,\\s*' +
        'env\\(safe-area-inset-bottom\\)\\),\\s*var\\(' + token('bottombar.offset').cssVar + '\\)\\)');
    assert.ok(offsetRule.test(css),
        'the bottom reserve must floor the reported inset at the token `bottombar.offset`: ArkWeb reports ' +
        '0 (the evidence §1.3), so without the floor the bar sits on top of the gesture strip. Found no ' +
        offsetRule.source);

    const barRule = styleRules(readOverlay()).find((rule) =>
        rule.selectors.some((selector) => /#mobile-bottom-bar\b/.test(selector)) &&
        declarations(rule).some(([property]) => property === 'border-top'));
    assert.ok(barRule, 'the bottom bar rule must declare its own top border');
    const props = new Map(declarations(barRule));
    assert.match(props.get('border-top') ?? '', /^1px\b/,
        'the bar height the evidence measured as 69px counts 1px of top border, and T-53 leaves that border ' +
        'alone: ' + props.get('border-top'));
    assert.equal(props.get('padding-bottom'), 'var(--mobile-bottom-offset)',
        'the bar must reserve the gesture strip through --mobile-bottom-offset, not a number of its own');

    // The reserve and the border are the halves T-42 DoD 2 froze and T-50 left where they were, so they
    // must still be the same 1px and the same floored reserve the 207 reading was taken with — otherwise
    // the 6 physical px difference below would have more than one cause and neither would be provable.
    assert.equal(BOTTOM_BAR.before.border, BOTTOM_BAR.after.border,
        'neither cut may move the bar top border: the row changed, the border did not');
    assert.equal(BOTTOM_BAR.before.reserve, BOTTOM_BAR.after.reserve,
        'neither cut may move the gesture reserve: the row changed, the reserve did not');

    // The row the current stylesheet declares, read out of it rather than assumed. The last
    // declaration wins, as it does in the cascade for rules of equal specificity.
    const rows = [];
    for (const rule of styleRules(readOverlay())) {
        if (!rule.selectors.some((selector) => /#mobile-bottom-bar\b/.test(selector))) {
            continue;
        }
        for (const [property, value] of declarations(rule)) {
            if (property === '--launcher-pane-horiz-size') {
                const size = lengthPx(value);
                assert.notEqual(size, null,
                    'the bar row must resolve to a length through tokens.json (`var(--tn-bottombar-pane-size)` ' +
                    'or a px value), found ' + value);
                rows.push(size);
            }
        }
    }
    assert.ok(rows.length > 0, 'the bottom bar must declare --launcher-pane-horiz-size');
    const rowNow = rows[rows.length - 1];
    assert.equal(rowNow, BOTTOM_BAR.after.row,
        'T-53 DoD 3 / CRD 0024 sets the icon row to upstream\'s 54px, the value `bottombar.pane-size` ' +
        'holds in tokens.json; the stylesheet resolves to ' + rowNow);

    // Pre-change, as the evidence counted it: 1 + 56 + 12 = 69 CSS px = 207 physical px.
    assert.equal(BOTTOM_BAR.before.border + BOTTOM_BAR.before.row + BOTTOM_BAR.before.reserve, 69,
        'the arithmetic the evidence uses for the bar height it measured');
    assert.equal(69 * DENSITY, BOTTOM_BAR.before.measured, '69 CSS px at density 3 is the 207 that was counted');

    // Today, as the current stylesheet declares it: 1 + 54 + 12 = 67 CSS px, and the real device read
    // exactly that - `docs/evidence/M5/T-53-bar-source.md` §4.2 puts #mobile-bottom-bar at
    // 1947..2148 = 201 physical px, with the row at 162 physical = 54 CSS. Declaration, arithmetic and
    // reading agree. The 67 is not restated here: it is the token `bottombar.height`, whose own note is
    // this same sum, so the case checks that tokens.json and the stylesheet still say the same thing.
    const barHeightNow = BOTTOM_BAR.before.border + rowNow + BOTTOM_BAR.after.reserve;
    assert.equal(barHeightNow, tokenPx('bottombar.height'),
        'the bar height the current stylesheet adds up to must be the one `bottombar.height` declares');
    assert.equal(barHeightNow * DENSITY, BOTTOM_BAR.after.expected,
        'the bar height at density 3 is the ' + BOTTOM_BAR.after.expected + ' physical px the device showed');
    assert.equal(BOTTOM_BAR.before.measured - BOTTOM_BAR.after.expected, 6,
        'the bar should lose 2 CSS px = 6 physical px: upstream\'s row is 54 where the T-05-era bar was 56, ' +
        'with the border and the reserve untouched');
});

test('DoD 4a: every declared size and the size measured on the device agree within one CSS px', () => {
    for (const item of MEASUREMENTS) {
        const expected = item.declared * DENSITY;
        const difference = Math.abs(item.measured - expected);
        assert.ok(difference <= TOLERANCE_PHYSICAL,
            item.what + ': ' + item.declared + 'px at density ' + DENSITY + ' is ' + expected +
            ' physical px, but ' + item.measured + ' was measured (' + item.where + '); a difference of ' +
            difference + ' physical px is more than one CSS px, so the size measured and the size declared ' +
            'are not the same thing');
    }
});

test('DoD 4a: the stylesheet still declares the sizes the evidence measured', () => {
    // Whatever happens to the evidence file, the stylesheet still has to hold the sizes those numbers
    // came from, or the case is comparing a measurement with a file that has since moved.
    const css = stripComments(readOverlay());
    assert.ok(/\.title-row\s*\{[^}]*height:\s*52px/.test(css),
        'the 52px title bar the evidence measured must still be declared');
    assert.ok(/\.mobile-navigator-row\s*\{[^}]*min-height:\s*52px/.test(css),
        'the 52px tree row the evidence measured must still be declared');
    assert.ok(/--mobile-toolbar-button-size:\s*44px/.test(css),
        'the 44px toolbar button the evidence measured must still be declared');
});

test('DoD 4a: the recorded numbers are the ones written in the evidence (§2.1, §2.2, §1.2)', () => {
    const text = readEvidenceOrFail('T-05-touch.md');
    for (const probe of ['Density: 3', '133 物理 px', '129 物理 px', '→ **207**', '→ **156**']) {
        assert.equal(text.includes(probe), true,
            'the evidence no longer carries «' + probe + '», so the measured values this case ' +
            'compares against are not the ones that were recorded');
    }
});
