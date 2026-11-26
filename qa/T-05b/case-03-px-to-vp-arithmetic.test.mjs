// QA case T-05-3 (plan `M2-plan.md`, line 16).
// Traceability: T-05 DoD item 5 — "1 CSS px is 1 vp (measured, not taken from T-06)".
//
// What this proves, in one line: every step of the arithmetic in `docs/evidence/M2/T-05-touch.md` §1
// holds, and the numbers it starts from are still the numbers the stylesheet declares.
//
// Why this one matters more than it looks: T-21 and T-22 both turn a measured box height back into a
// font size, and a measured block boundary back into a CSS width, using the density established here.
// Get 1 CSS px = 1 vp wrong once and every later geometry claim is wrong by the same factor while each
// of them still looks internally consistent. So the identity is checked on its own, and it is checked
// against the stylesheet rather than against a transcription of it.
//
// The device figures are constants from the evidence file (the file lives in the job folder, which is
// not part of the repository's history). When it is reachable the case re-reads it and confirms the
// constants are the numbers recorded there; when it is not, the case says so out loud instead of
// pretending, and keeps binding the arithmetic to the stylesheet.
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
 * T-04 moved the bar row, the button margin and the gesture reserve into
 * `compatibility/spec/tokens.json` as `bottombar.pane-size`, `bottombar.button-margin` and
 * `bottombar.offset` (plus the derived `bottombar.height`), and the stylesheet reads them as
 * `var(--tn-*)` (tokens-spec v8 section 4, rows 13-15). CRD 0008 moved this case off the literals: the
 * arithmetic below still has to land on the numbers the device evidence recorded, but it now takes the
 * lengths out of the table instead of copying them, and it requires the declaration to be that token's
 * `var()` - so a literal left behind, or the wrong token, is still red.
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
    assert.notEqual(number, null, '`' + name + '` must be a length for the arithmetic below to be one, found ' +
        JSON.stringify(value));
    return Number(number[1]);
}

/** `var(--tn-<name>)`, the exact declaration value the stylesheet has to carry. */
function varOf(name) {
    return 'var(' + token(name).cssVar + ')';
}

/**
 * A declaration value as a px number: `var(--tn-x)` and `calc(var(--tn-x) * N)` resolve through
 * `tokens.json`, and a plain `Npx` is itself. Anything else is `null` - the same "not a length" the old
 * `px()` reported, now with the table in the middle.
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

// `hidumper -s DisplayManagerService -a '-a'`, quoted in the evidence §1.1.
const WIDTH_PHYSICAL = 1320;
const HEIGHT_PHYSICAL = 2232;
const VIRTUAL_WIDTH = 440;
const VIRTUAL_HEIGHT = 744;
const REPORTED_DENSITY = 3;

// Screenshot readings, evidence §1.2. Every value is a physical pixel count.
const WINDOW_TOP = 93;
const PAGE_BOTTOM = 2148;
const TITLE_ROW_MEASURED = 156;
// The bottom bar is the one reading the bar changes moved: `207` was counted while the icon row was
// still 56px (`1 + 56 + 12 = 69` CSS px). T-42 cut the row to 48 and T-50 to 40 with the margin at 0
// (CRD 0022), then T-53 put upstream's own pair back - 54px row, 8px margin (CRD 0024,
// `docs/tasks/tasks.md` v71 `## T-53` DoD 3) - so the declared height is 67 CSS px and `207` is a
// **pre-change** reading, not the current one. It stays here under its own name instead of being
// deleted: the arithmetic that produced it must keep reproducing it, or the evidence's number would
// silently stop meaning anything.
const BOTTOM_BAR_ROW_BEFORE = 56;
const BOTTOM_BAR_MEASURED_BEFORE = 207;
// What the current bar measures: 67 × 3 = 201 physical px. This is a **real-device** reading from the
// T-53 run: `docs/evidence/M5/T-53-bar-source.md` §4.2 records `#mobile-bottom-bar` at
// `[0,1947][1320,2148]` (201 physical) with the row at 162 physical (54 CSS) and each button 114×114
// (38×38, `calc(54 - 2 * 8)`). The constant keeps its `EXPECTED` name from the days when the
// arithmetic was the only witness.
const BOTTOM_BAR_EXPECTED_AFTER = 201;
const TREE_ROW_MEASURED = 154;
const TREE_ROW_SEPARATOR = 3;

// `env()` as reported by this device, evidence §1.3. The reserve's floor is not this device's number:
// it is `bottombar.offset` in `tokens.json`, so it is read from there (CRD 0008) and the arithmetic
// below checks that the table still carries the value the 207/201 readings were taken with.
const SAFE_AREA_TOP = 8;
const SAFE_AREA_BOTTOM = 0;
const BOTTOM_RESERVE_FLOOR = tokenPx('bottombar.offset');

function readOverlay() {
    assert.ok(existsSync(OVERLAY_PATH), 'the overlay is missing: ' + OVERLAY_PATH);
    return readFileSync(OVERLAY_PATH, 'utf8');
}

function stripComments(css) {
    return css.replace(/\/\*[\s\S]*?\*\//g, ' ');
}

/** The px number inside a value that is exactly `Npx`, or null. */
function px(value) {
    const match = /^(\d+(?:\.\d+)?)px$/.exec((value ?? '').trim());
    return match ? Number(match[1]) : null;
}

/**
 * Every rule body whose selector list contains `selector` exactly, in file order.
 *
 * A list rather than one body on purpose: `body.mobile #root-widget` appears twice in the file — once
 * in a two-selector rule that sets `--mobile-bottom-offset`, and once in its own rule that sets the
 * padding. Taking only the first would read the wrong rule and report the padding as missing.
 */
function ruleBodies(css, selector) {
    const code = stripComments(css);
    const bodies = [];
    for (const match of code.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
        const selectors = match[1].split(',').map((s) => s.trim());
        if (selectors.includes(selector)) {
            bodies.push(match[2]);
        }
    }
    return bodies;
}

/** One declaration's value across those bodies; the last declaration in the file wins. */
function valueOf(bodies, property) {
    for (let index = bodies.length - 1; index >= 0; index--) {
        for (const part of bodies[index].split(';')) {
            const colon = part.indexOf(':');
            if (colon === -1) {
                continue;
            }
            if (part.slice(0, colon).trim() === property) {
                return part.slice(colon + 1).trim();
            }
        }
    }
    return undefined;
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
    // The job's own record of where its documents live (`qa/T-20` uses the same convention).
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
        // No job folder in this tree.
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
 * The evidence file's text, or a failure naming every path tried.
 *
 * It fails rather than skips: `qa/gaps.md` G4 records that this job's evidence lives in the job folder,
 * which is not part of the repository's history, and that the cases reading it are **red** once it is
 * gone. A green here after the folder was dropped would claim a measurement nobody can make again.
 */
function readEvidenceOrFail(name) {
    const tried = evidencePaths().map((dir) => join(dir, name));
    for (const path of tried) {
        if (existsSync(path)) {
            return readFileSync(path, 'utf8');
        }
    }
    assert.fail('cannot find ' + name + '. Tried: ' + tried.join(' | ') +
        '. The device figures live in the job folder, which is not part of the repository history; ' +
        'set QA_DOCS_HOME to that docs home to run this case again (qa/gaps.md G4 records this gap)');
}

test('DoD 5: the reported density is 3 in both directions, so 1 vp is 3 physical px', () => {
    assert.equal(WIDTH_PHYSICAL / VIRTUAL_WIDTH, REPORTED_DENSITY,
        WIDTH_PHYSICAL + ' physical / ' + VIRTUAL_WIDTH + ' vp must equal the reported density');
    assert.equal(HEIGHT_PHYSICAL / VIRTUAL_HEIGHT, REPORTED_DENSITY,
        HEIGHT_PHYSICAL + ' physical / ' + VIRTUAL_HEIGHT + ' vp must equal the reported density');
});

test('DoD 5: the lengths the evidence measured are the lengths the stylesheet declares', () => {
    const css = readOverlay();

    // The two known lengths §1.1 uses as rulers, read out of the stylesheet rather than copied.
    const titleRow = ruleBodies(css, 'body.mobile #detail-container .title-row');
    const titleHeight = px(valueOf(titleRow, 'height'));
    assert.equal(titleHeight, 52,
        'the evidence measures the title bar as a 52px ruler; the stylesheet now says ' +
        (titleHeight === null ? 'nothing' : titleHeight + 'px'));

    // The bottom bar no longer matches the length the evidence measured it at, and that is the point
    // of T-42, T-50 and T-53: `T-05-touch.md` §1.2 measured a 56px row, the stylesheet now declares
    // upstream's 54px row with its 8px margin. Both are tokens since T-04 (`bottombar.pane-size`,
    // `bottombar.button-margin`), so the declaration must be that token's `var()` and the length it
    // resolves to must be the table's value; the 56 is kept beside them so a later reader can see which
    // of the two readings the measurement belongs to.
    const barBody = ruleBodies(css, 'body.mobile #mobile-bottom-bar');
    const barRowValue = valueOf(barBody, '--launcher-pane-horiz-size');
    const barMarginValue = valueOf(barBody, '--launcher-pane-horiz-button-margin');
    const barRow = lengthPx(barRowValue);
    const barMargin = lengthPx(barMarginValue);
    assert.equal(barRowValue, varOf('bottombar.pane-size'),
        'the bar row must read `var(--tn-bottombar-pane-size)` (tokens-spec v8 section 4, row 14); the ' +
        'stylesheet says ' + barRowValue);
    assert.equal(barMarginValue, varOf('bottombar.button-margin'),
        'the button margin must read `var(--tn-bottombar-button-margin)` (tokens-spec v8 section 4, row 15); ' +
        'the stylesheet says ' + barMarginValue);
    assert.equal(barRow, tokenPx('bottombar.pane-size'),
        'T-53 DoD 3 / CRD 0024 set the bar row to upstream\'s 54px, which is the value ' +
        '`bottombar.pane-size` holds in tokens.json; the stylesheet resolves to ' + barRow + '. The evidence ' +
        'measured this row at ' + BOTTOM_BAR_ROW_BEFORE + 'px, which is the pre-change value');
    assert.equal(barMargin, tokenPx('bottombar.button-margin'),
        'the button margin the bar computes from must be the 8px `bottombar.button-margin` holds ' +
        '(CRD 0024); the stylesheet resolves to ' + barMargin);

    const rowBody = ruleBodies(css, 'body.mobile #mobile-sidebar-wrapper .mobile-navigator-row');
    const rowMin = px(valueOf(rowBody, 'min-height'));
    assert.equal(rowMin, 52, 'the evidence measures a tree row as a 52px ruler; the stylesheet says ' + rowMin);
});

test('DoD 5: 52px is 156 physical px, and the bar the screenshot counted at 207 is the 54px row of today', () => {
    // Title bar: 52px declared, 156 counted. Exact.
    assert.equal(52 * REPORTED_DENSITY, 156, '52px at density 3');
    assert.equal(TITLE_ROW_MEASURED, 156,
        'the title bar fill was counted as ' + TITLE_ROW_MEASURED + ' physical px');

    // Bottom bar, pre-change: 1px border + 56px row + 12px reserve = 69px; 69 * 3 = 207. The reading
    // recorded in `T-05-touch.md` §1.2 must keep adding up to itself, or the number the evidence states
    // no longer means what it says.
    assert.equal(1 + BOTTOM_BAR_ROW_BEFORE + BOTTOM_RESERVE_FLOOR, 69, 'the bar height the evidence adds up');
    assert.equal(69 * REPORTED_DENSITY, 207, '69px at density 3');
    assert.equal(BOTTOM_BAR_MEASURED_BEFORE, 207,
        'the bottom bar was counted as ' + BOTTOM_BAR_MEASURED_BEFORE + ' physical px before T-42');

    // Bottom bar, current: the same 1px border and the same reserve, over the row upstream's pair sets
    // (T-53 DoD 3). The row and the reserve are tokens since T-04 (CRD 0008), so the sum the stylesheet
    // adds up to is compared with `bottombar.height` - the token whose own note is exactly this sum.
    const barBody = ruleBodies(readOverlay(), 'body.mobile #mobile-bottom-bar');
    const barRow = lengthPx(valueOf(barBody, '--launcher-pane-horiz-size'));
    assert.equal(barRow, tokenPx('bottombar.pane-size'), 'the row the current bar height is computed from');
    assert.equal(1 + barRow + BOTTOM_RESERVE_FLOOR, tokenPx('bottombar.height'),
        'the bar height the current stylesheet adds up to must be the one `bottombar.height` declares');
    const barHeightNow = 1 + barRow + BOTTOM_RESERVE_FLOOR;
    assert.equal(barHeightNow * REPORTED_DENSITY, BOTTOM_BAR_EXPECTED_AFTER,
        'the bar height at density 3 is the ' + BOTTOM_BAR_EXPECTED_AFTER + ' physical px the real device read');

    // And the two are not the same number: the reserve did not move (T-42 DoD 2, and T-50 and T-53 left
    // it too), so the whole 6 physical px of difference is the row, 56 -> 54 = 2 CSS px. This is what
    // makes the pair above a check rather than two unrelated sums - 201 was measured after 207, on a
    // device of the same density, and the difference is exactly the row upstream's pair changed.
    assert.equal(BOTTOM_BAR_MEASURED_BEFORE - BOTTOM_BAR_EXPECTED_AFTER, 6,
        '207 - 201 must equal 2 CSS px of row at density 3');
    assert.equal((BOTTOM_BAR_MEASURED_BEFORE - BOTTOM_BAR_EXPECTED_AFTER) / REPORTED_DENSITY,
        BOTTOM_BAR_ROW_BEFORE - barRow, 'the difference in CSS px must be the row height the changes removed');

    // Tree row: 52px declared, 154 counted with the separator line (+3) on top. 156 would be exact;
    // the gap of 2 is inside one CSS px, and the evidence records it as "154 (+3 分隔线)" rather than
    // rounding 154 up to 156. The plan's `52×3+3 === 154+3` does not hold as written (159 ≠ 157) —
    // the honest statement is the tolerance one below.
    assert.equal(52 * REPORTED_DENSITY, 156, '52px at density 3');
    assert.ok(Math.abs(TREE_ROW_MEASURED - 156) <= REPORTED_DENSITY,
        'a tree row was counted as ' + TREE_ROW_MEASURED + ' physical px, more than one CSS px away from the ' +
        '156 that 52px predicts');
    assert.equal(TREE_ROW_MEASURED + TREE_ROW_SEPARATOR, 157,
        'the row plus its 3px separator is what the y-range 958…1112 spans');
});

test('DoD 5: the page is 440 x 685 CSS px, and 440 is exactly the reported virtual width', () => {
    const pageHeightPhysical = PAGE_BOTTOM - WINDOW_TOP;
    assert.equal(pageHeightPhysical, 2055,
        'the web surface runs from y=' + WINDOW_TOP + ' to y=' + PAGE_BOTTOM);
    assert.equal(pageHeightPhysical / REPORTED_DENSITY, 685, '2055 physical / 3 is the CSS height');

    // 440 CSS px wide, and the system says the window is 440 vp wide: this is the step that makes
    // "1 CSS px = 1 vp" a measurement rather than an assumption.
    assert.equal(WIDTH_PHYSICAL / REPORTED_DENSITY, 440, 'the CSS width');
    assert.equal(WIDTH_PHYSICAL / REPORTED_DENSITY, VIRTUAL_WIDTH,
        'the page width in CSS px must equal the reported VirtualWidth, or 1 CSS px is not 1 vp on this device');
});

test('DoD 5: the 24px gap above the title bar is the 8px top inset, and the bottom reserve is the 12px floor', () => {
    // Window top y=93, title bar top y=117: #root-widget's own padding, which the overlay sets from
    // the injected `--safe-area-inset-top`.
    assert.equal(117 - WINDOW_TOP, 24, 'the measured gap above the title bar');
    assert.equal((117 - WINDOW_TOP) / REPORTED_DENSITY, SAFE_AREA_TOP,
        'the gap in CSS px must equal the top inset the evidence recorded (' + SAFE_AREA_TOP + 'px)');

    const rootBody = ruleBodies(readOverlay(), 'body.mobile #root-widget');
    const paddingTop = valueOf(rootBody, 'padding-top');
    assert.ok(/^max\(var\(--safe-area-inset-top,\s*env\(safe-area-inset-top\)\),\s*0px\)$/.test((paddingTop ?? '').replace(/\s+/g, ' ').replace(/, /g, ', ')),
        'the root must take its top padding from the injected inset, floored at 0px: ' + paddingTop);

    // The bottom inset on this device is 0, so the whole reserve the bar keeps comes from the overlay's
    // own floor. That is the reasoning §1.3 states, and it must stay stated in the CSS: the floor is the
    // token `bottombar.offset` since T-04 (tokens-spec v8 section 4, row 13), so the pattern asks for
    // that token's `var()` and the value it resolves to is the token's, not a copy of the number here.
    assert.equal(SAFE_AREA_BOTTOM, 0, 'the evidence records a bottom inset of 0 on this device');
    assert.equal(BOTTOM_RESERVE_FLOOR, 12,
        'so the floor alone has to carry the reserve the evidence recorded - 12px, the value ' +
        '`bottombar.offset` must still hold in tokens.json');
    assert.ok(new RegExp('--mobile-bottom-offset:\\s*max\\(var\\(--safe-area-inset-bottom,\\s*' +
        'env\\(safe-area-inset-bottom\\)\\),\\s*var\\(' + token('bottombar.offset').cssVar + '\\)\\)')
        .test(stripComments(readOverlay())),
        'without the floored reserve the bottom reserve would be 0 on exactly this device');
});

test('DoD 5: the constants above are the numbers written in the evidence (§1.1, §1.2)', () => {
    const text = readEvidenceOrFail('T-05-touch.md');
    const probes = [
        '1320 / 440 = 3',
        '2232 / 744 = 3',
        'VirtualWidth: 440',
        '1320×2055',
        '440×685',
        'y=93'
    ];
    for (const probe of probes) {
        assert.equal(text.includes(probe), true,
            'the evidence no longer carries «' + probe + '», so the figures this case adds up are not the ' +
            'ones that were measured');
    }
});
