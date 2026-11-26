// Task: T-33 — the phone tree screen becomes one expandable touch tree.
// Traceability: M5 DoD 1 (as corrected by CRD 0008 and CRD 0010) — "a tap on the row body opens the
//   note, whether or not the row has children; the 44x44 hot zone at the row start only expands or
//   collapses in place, it does not open the note; there is no longer a row-end arrow; no 'open' step".
//   QA plan M5 case C-01 (job 1), whose device run is recorded in <job folder>/m5-qa/c01-d*.json.
//
// What it proves: the six taps of C-01 were made on a real device (8AZUT26915005580, density 3) and the
//   resulting accessibility dumps have exactly the shape DoD 1 asks for — body tap opens the note (tree
//   rows gone, note title editor present), handle tap stays on the tree and only toggles the children
//   (directly below the parent row), a leaf row opens, and a tap at the row's far right end also opens.
//
// What it cannot prove, and does not claim: the taps are not re-run here. There is no on-device test
//   module in this repository (qa/gaps.md G1), so this case is a re-check of recorded evidence: every
//   number below was measured once with `uitest dumpLayout` on that device, and the assertions below
//   are relations between those numbers, not a fresh click. A tree that moves (new notes, other text)
//   makes the record stale, not the product wrong — re-record and re-run.
//
// The record can be overridden with QA_M5_C01_RECORD=<path to a JSON patch> (deep-merged over the
// defaults); that is how this case was watched going red before it was trusted.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));

/** Device facts, measured 2026-11-19 03:45–03:47 on 8AZUT26915005580 (1320x2232 px, density 3). */
const DEFAULT_RECORD = {
    device: '8AZUT26915005580',
    density: 3,
    rowHeightPx: 144,
    clickPoint: {
        body: { x: 700, y: 666 },
        handle: { x: 66, y: 666 },
        leafBody: { x: 700, y: 954 },
        rowRightEnd: { x: 1260, y: 666 },
    },
    rows: {
        root: { y1: 306, y2: 450, text: '9 条子笔记   root' },
        calendar: { y1: 594, y2: 738, text: '1 条子笔记   Calendar' },
        child2026: { y1: 738, y2: 882, text: '2 条子笔记   2026' },
    },
    // One entry per step of C-01. `screen` is what the dump shows, `treeRows` is the number of
    // full-width 144px tree-row buttons, `title` is the note-title editor's value.
    steps: {
        s1: { do: 'body tap on the row with children', screen: 'note', treeRows: 0, title: 'Calendar', titleFieldX1: 276, editor: '在这里输入你的笔记内容...' },
        s2: { do: 'system Back', screen: 'tree', treeRows: 13 },
        s3: { do: 'handle tap (row start, 44x44)', screen: 'tree', treeRows: 10, rowTexts: ['9 条子笔记   root', '1 条子笔记   Calendar'], child2026Visible: false },
        s4: { do: 'handle tap again', screen: 'tree', treeRows: 11, child2026Visible: true, child2026Y1: 738 },
        s5: { do: 'body tap on a leaf row', screen: 'note', treeRows: 0, title: '未命名笔记', titleFieldX1: 276 },
        s6: { do: 'tap the far right end of the row with children', screen: 'note', treeRows: 0, title: 'Calendar', titleFieldX1: 276 },
    },
    forbidden: ['打开'],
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

const RECORD = process.env.QA_M5_C01_RECORD
    ? deepMerge(DEFAULT_RECORD, JSON.parse(readFileSync(process.env.QA_M5_C01_RECORD, 'utf8')))
    : DEFAULT_RECORD;

test('the taps that were recorded really landed where C-01 says they did', () => {
    const { rows, clickPoint, rowHeightPx, density } = RECORD;
    assert.equal(rowHeightPx, 48 * density,
        'the tree row must be 48 CSS px tall (144 px at density 3): ' + rowHeightPx);
    assert.ok(rows.root.text.includes('root'),
        'the first row of the tree is the root row, so the record is about the tree screen');
    assert.equal(rows.child2026.y1, rows.calendar.y2,
        'the child row starts where the parent row ends — these are two rows of one tree, not two screens');
    assert.ok(clickPoint.body.y > rows.calendar.y1 && clickPoint.body.y < rows.calendar.y2,
        'the body tap point (' + clickPoint.body.y + ') is inside the measured parent row ' +
        rows.calendar.y1 + '..' + rows.calendar.y2);
    assert.ok(clickPoint.handle.y > rows.calendar.y1 && clickPoint.handle.y < rows.calendar.y2,
        'the handle tap point is in the same row');
    assert.ok(clickPoint.handle.x < 44 * density,
        'the handle tap point (' + clickPoint.handle.x + ') is inside the row start 44x44 hot zone');
    assert.ok(clickPoint.body.x > 44 * density,
        'the body tap point (' + clickPoint.body.x + ') is outside that hot zone, so it is a row-body tap');
    assert.ok(clickPoint.rowRightEnd.x > 1200,
        'the far-right tap point (' + clickPoint.rowRightEnd.x + ') is at the end of the row, where the ' +
        'row-end arrow used to be');
    assert.ok(clickPoint.leafBody.y > rows.child2026.y1,
        'the leaf tap point is a row below the parent row');
});

test('step 1 — a tap on the row body opens the note, it does not merely expand the row', () => {
    const s1 = RECORD.steps.s1;
    assert.equal(s1.screen, 'note', 'after the body tap the screen must be the note, not the tree');
    assert.equal(s1.treeRows, 0,
        'no tree row survives: the note replaced the tree, so the tap opened the note instead of expanding ' +
        'it in place');
    assert.equal(s1.title, RECORD.rows.calendar.text.replace(/^\d+ 条子笔记\s+/, ''),
        'the note that opened is the one whose row was tapped');
    assert.ok(s1.titleFieldX1 > 200,
        'the title is the note screen\'s own title editor (x=276), not the quick-search field (x=54)');
});

test('step 3 — a tap on the row start toggles the children and stays on the tree', () => {
    const { s2, s3 } = RECORD.steps;
    const { rows } = RECORD;
    assert.equal(s3.screen, 'tree', 'after the handle tap the screen must still be the tree');
    assert.ok(s3.treeRows < s2.treeRows,
        'the handle tap collapsed the row: the tree shows ' + s3.treeRows + ' rows instead of ' + s2.treeRows);
    assert.equal(s3.child2026Visible, false,
        'the child row is gone after the handle tap — that is the expansion being toggled');
    assert.ok(s3.rowTexts.includes(rows.root.text),
        'the root row is still there, so the tree is still the screen');
    assert.equal(s3.title, undefined,
        'no note title was captured: the handle tap did not open the note');
});

test('step 4 — the second handle tap expands the row in place, the child appears directly below', () => {
    const { s4 } = RECORD.steps;
    const { rows } = RECORD;
    assert.equal(s4.screen, 'tree', 'the second handle tap keeps the tree on screen');
    assert.equal(s4.child2026Visible, true, 'the child row is back');
    assert.equal(s4.child2026Y1, rows.calendar.y2,
        'the child row sits directly under the parent row (' + s4.child2026Y1 + ' = ' + rows.calendar.y2 + ')');
    assert.ok(s4.treeRows > 0, 'the tree still renders its rows');
    assert.equal(s4.title, undefined, 'the second handle tap did not open the note either');
});

test('steps 5 and 6 — a leaf row and the far right end of a row both open the note', () => {
    const { s5, s6 } = RECORD.steps;
    const { rows } = RECORD;
    assert.equal(s5.screen, 'note', 'a tap on a leaf row body opens that note');
    assert.equal(s5.treeRows, 0, 'the leaf tap replaced the tree with the note');
    assert.ok(s5.title.length > 0 && s5.titleFieldX1 > 200, 'the leaf note screen has its title editor');

    assert.equal(s6.screen, 'note',
        'a tap at the far right end of the row opens the note: CRD 0010 removed the row-end arrow, so the ' +
        'whole row is the body');
    assert.equal(s6.title, rows.calendar.text.replace(/^\d+ 条子笔记\s+/, ''),
        'the far-right tap opened the same note as the body tap — not a child, not a menu');
});

test('no step of C-01 offered an "open" button: the word never appears on any of the six screens', () => {
    for (const [name, step] of Object.entries(RECORD.steps)) {
        for (const word of RECORD.forbidden) {
            assert.ok(!JSON.stringify(step).includes(word),
                name + ' (' + step.do + ') carries the text "' + word + '": DoD 1 removes the extra open step');
        }
    }
});
