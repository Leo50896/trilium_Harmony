// Task: T-35 — the phone tree shows the root as its first row and indents by level.
// Traceability: M5 DoD 3 (as re-corrected by CRD 0011 and CRD 0014) — "the tree screen shows the
//   hierarchy by indentation and no longer has a breadcrumb row; the root (or the hoisted root) is the
//   first row; entering the tree screen shows the current note's row and its parent row at the same
//   time; when the current note is a direct child of root, the root row and that row are visible with
//   one indentation step between them; system Back collapses the most recent expansion, and with no
//   expansion left it goes to the system (background, not exit); Back from a note screen returns to the
//   tree". QA plan M5 case C-02 (job 1); device run recorded in <job folder>/m5-qa/c02-d*.
//
// What it proves: on the real device (8AZUT26915005580, 1320x2232 px, density 3) the three rows root /
//   Calendar / 2026 were on one screen with measured indent steps of 48 and 49 physical px (16 CSS px,
//   tolerance 3), the back stack took the tree from 13 to 11 to 10 to 1 row (the last one the root row
//   alone), the fourth Back sent the app to the desktop with the same pid (42734), and Back from a note
//   returned to the tree.
//
// What it cannot prove: the taps are not re-run here (no on-device test module — qa/gaps.md G1), and the
//   hoisted-root half of DoD 3 has no data on this device: the library has no hoisted note, and this
//   case does not create one. That half is recorded as not verifiable, with its reason, and is asserted
//   to be recorded that way rather than claimed as done.
//
// Override the record with QA_M5_C02_RECORD=<path to a JSON patch> (deep-merged over the defaults).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));

/** Device facts, measured 2026-11-19 03:46–03:49 on 8AZUT26915005580. */
const DEFAULT_RECORD = {
    device: '8AZUT26915005580',
    density: 3,
    rowHeightPx: 144,
    screen: { w: 1320, h: 2232 },
    regions: { searchFieldY2: 252, searchRowBottomY: 282, listTopY: 306, listBottomY: 1950, bottomBarTopY: 1953 },
    // `inkLeftX` is the x of the first non-background pixel on the row's centre line, read out of the
    // screenshot — the accessibility dump gives every row the same bounds, so the indent is only
    // visible in the pixels. All three rows carried the same "v" (expanded) glyph, so the three
    // numbers are comparable.
    rows: {
        root: { y1: 306, y2: 450, text: '9 条子笔记   root', indentCss: 0, inkLeftX: 55 },
        parent: { y1: 594, y2: 738, text: '1 条子笔记   Calendar', indentCss: 16, inkLeftX: 103 },
        current: { y1: 738, y2: 882, text: '2 条子笔记   2026', indentCss: 32, inkLeftX: 152, rowBg: [85, 85, 85] },
    },
    indentStepPx: 48,
    indentTolerancePx: 3,
    coldStart: { restoredNote: 'Calendar', backToTree: true, treeRowsAtColdStart: 10, firstTreeRow: '9 条子笔记   root' },
    // After the cold start the two levels of C-02 step 2 were opened by hand, so the tree held 13 rows
    // when the first Back was pressed.
    rowsBeforeBacks: 13,
    backs: [
        { rows: 11, screen: 'tree' },
        { rows: 10, screen: 'tree' },
        { rows: 1, screen: 'tree', onlyRowText: '9 条子笔记   root' },
    ],
    background: { pidBefore: 42734, pidAfter: 42734, screen: 'desktop', rowsAfterReturn: 1, pidAfterReturn: 42734 },
    noteBack: { noteTitle: '未命名笔记', rowsAfterBack: 10, screen: 'tree' },
    hoisted: {
        verifiable: false,
        reason: 'the library has no hoisted note and C-02 does not create one (a hoist changes the library; ' +
            'qa/gaps.md G10 says no destructive device step in this round). The first row of every dump was ' +
            'the root row, so only the non-hoisted half of DoD 3 was measured.',
    },
};

function deepMerge(base, patch) {
    if (patch === null || typeof patch !== 'object' || Array.isArray(patch)) return patch;
    const out = Array.isArray(base) ? [...base] : { ...base };
    for (const [k, v] of Object.entries(patch)) {
        out[k] = k in out && typeof out[k] === 'object' && out[k] !== null && !Array.isArray(out[k])
            ? deepMerge(out[k], v)
            : v;
    }
    return out;
}

const RECORD = process.env.QA_M5_C02_RECORD
    ? deepMerge(DEFAULT_RECORD, JSON.parse(readFileSync(process.env.QA_M5_C02_RECORD, 'utf8')))
    : DEFAULT_RECORD;

test('the root row is the first row of the tree, with nothing above it but the search row', () => {
    const { rows, regions, coldStart, rowHeightPx } = RECORD;
    assert.equal(coldStart.firstTreeRow, rows.root.text,
        'the first row of the tree is the root row');
    assert.ok(rows.root.y1 >= regions.listTopY,
        'the root row starts at the top of the list area (' + rows.root.y1 + ' >= ' + regions.listTopY + ')');
    assert.ok(rows.root.y1 > regions.searchRowBottomY,
        'the root row is below the quick-search row: nothing (no workspace block, no bookmark block, no ' +
        'breadcrumb row) sits between them');
    assert.equal(rows.root.y2 - rows.root.y1, rowHeightPx, 'the root row is one row tall');
    assert.equal(rows.root.indentCss, 0, 'the root row asks for no indentation');
});

test('root, parent and current row are on one screen, in that order', () => {
    const { rows, regions } = RECORD;
    const all = [rows.root, rows.parent, rows.current];
    for (const row of all) {
        assert.ok(row.y1 >= regions.listTopY && row.y2 <= regions.listBottomY,
            'row "' + row.text + '" (' + row.y1 + '..' + row.y2 + ') is fully inside the list area ' +
            regions.listTopY + '..' + regions.listBottomY + ' — all three rows fit on one screen');
        assert.ok(row.y1 > regions.searchRowBottomY && row.y2 < regions.bottomBarTopY,
            'row "' + row.text + '" is between the search row and the bottom bar');
    }
    assert.ok(rows.root.y1 < rows.parent.y1 && rows.parent.y1 < rows.current.y1,
        'the three rows come in order: root, then its child, then the current note');
    assert.equal(rows.current.rowBg[0], 85,
        'the current note\'s row is the highlighted one (row background 85,85,85 against 51,51,51 for the ' +
        'others), so "current row" means the row of the note last opened');
});

test('the indentation is one step per level: root 0, parent 16, current 32 CSS px', () => {
    const { rows, indentStepPx, indentTolerancePx, density } = RECORD;
    const step = indentStepPx;
    const parentStep = rows.parent.inkLeftX - rows.root.inkLeftX;
    const currentStep = rows.current.inkLeftX - rows.parent.inkLeftX;
    assert.ok(Math.abs(parentStep - step) <= indentTolerancePx,
        'root row to parent row: measured ' + parentStep + ' physical px of indent, expected ' + step +
        ' (16 CSS px) +/- ' + indentTolerancePx);
    assert.ok(Math.abs(currentStep - step) <= indentTolerancePx,
        'parent row to current row: measured ' + currentStep + ' physical px, expected ' + step +
        ' +/- ' + indentTolerancePx);
    assert.equal(rows.parent.indentCss - rows.root.indentCss, 16,
        'the row model says one level is 16 CSS px');
    assert.equal(rows.current.indentCss - rows.parent.indentCss, 16,
        'and the next level is 16 CSS px again');
    assert.equal(step, 16 * density, 'the pixel step is the CSS step times the density');
});

test('Back collapses the most recent expansion, one level per press, and ends on the root row alone', () => {
    const { backs } = RECORD;
    assert.equal(backs.length, 3, 'three presses of system Back were recorded');
    let previous = RECORD.rowsBeforeBacks;
    for (const [i, back] of backs.entries()) {
        assert.equal(back.screen, 'tree', 'press ' + (i + 1) + ' happened on the tree screen');
        assert.ok(back.rows < previous,
            'press ' + (i + 1) + ' reduced the tree: ' + back.rows + ' rows, was ' + previous);
        previous = back.rows;
    }
    const last = backs[backs.length - 1];
    assert.equal(last.rows, 1, 'after three presses only the root row is left');
    assert.equal(last.onlyRowText, RECORD.rows.root.text, 'and that one row is the root row');
});

test('with nothing left to collapse, Back sends the app to the background and the process stays alive', () => {
    const { background } = RECORD;
    assert.equal(background.pidAfter, background.pidBefore,
        'the process did not restart: pid ' + background.pidBefore + ' before and ' + background.pidAfter +
        ' after the fourth Back — DoD 3 says background, not exit');
    assert.equal(background.screen, 'desktop', 'the desktop was on screen after the fourth Back');
    assert.equal(background.rowsAfterReturn, 1,
        'aa start brought the app back to the tree, still with the root row alone');
    assert.equal(background.pidAfterReturn, background.pidBefore,
        'and to the same process, so the state was kept in memory rather than rebuilt');
});

test('Back on a note screen returns to the tree screen', () => {
    const { noteBack } = RECORD;
    assert.equal(noteBack.screen, 'tree', 'after Back the tree is the screen again');
    assert.ok(noteBack.rowsAfterBack > 1,
        'the tree came back with its rows (' + noteBack.rowsAfterBack + '), not an empty list');
    assert.ok(noteBack.noteTitle.length > 0, 'the note that was open is recorded by title');
});

test('the hoisted-root half of DoD 3 is recorded as not verifiable, with its reason — never as done', () => {
    const { hoisted } = RECORD;
    assert.equal(hoisted.verifiable, false,
        'this record must not claim the hoisted-root half was measured: ' + hoisted.reason);
    assert.ok(typeof hoisted.reason === 'string' && hoisted.reason.length > 40,
        'the reason is written out, so the gap survives the report');
});
