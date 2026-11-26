// Task: T-35 — the phone tree fits eight whole rows on one screen.
// Traceability: M5 DoD 2 (as corrected by CRD 0010 and CRD 0011, and with the height budget corrected
//   twice more by CRD 0014 and CRD 0015) — "on this device, default font size, dark mode, a parent note
//   with at least 8 child notes shows 8 whole rows on the first screen, a half-covered row does not
//   count; row height 48 CSS px, no breadcrumb row; the eight rows include the root row; the list must
//   be at least ~500 CSS px tall (544 when a 44 px status line is on screen)". QA plan M5 case C-03
//   (job 1); device run recorded in <job folder>/m5-qa/c03-d*.
//
// What it proves: in dark mode on 8AZUT26915005580 the list area was 306..1950 px (548 CSS px tall) and
//   held 11 whole 144 px rows (48 CSS px each), the first of them the root row; the last two rows were
//   clipped by the bottom of the list and were therefore not counted; and the height budget of DoD 2 is
//   met under both the 500 (tasks v52 / CRD 0015) and the 544 (PRD, exceptional state) number.
//
// What it cannot prove: the taps are not re-run here (qa/gaps.md G1), and "default font size" is the
//   device's own setting — this run recorded it as 100 % and unchanged, but a case cannot prove that
//   every default font size on every device keeps the eight rows. Dark mode was the app's state at the
//   time (scheme 跟随系统 with a dark system, exactly the state T-35 §4 measured as 深色 — row
//   background 51,51,51); no setting was changed for this case.
//
// Override the record with QA_M5_C03_RECORD=<path to a JSON patch> (deep-merged over the defaults).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));

/** Device facts, measured 2026-11-19 03:49 on 8AZUT26915005580 (tree scrolled to the top). */
const DEFAULT_RECORD = {
    device: '8AZUT26915005580',
    density: 3,
    screen: { w: 1320, h: 2232 },
    viewportCss: 744,
    theme: {
        scheme: '跟随系统',
        renderedDark: true,
        rowBg: [51, 51, 51],
        evidenceMatch: 'docs/evidence/M5/T-35-tree.md §4 measured the dark row background as #333333 = 51,51,51',
    },
    layout: {
        searchFieldY1: 180,
        searchFieldY2: 252,
        searchRowBottomY: 282,
        listTopY: 306,
        listBottomY: 1950,
        bottomBarTopY: 1953,
        rowHeightPx: 144,
        fontScalePercent: 100,
    },
    // Every tree row the dump carried, in screen order. `whole` is what the case counts: the row's
    // bounds lie entirely between the top and the bottom of the list area.
    rows: [
        { y1: 306, y2: 450, text: '9 条子笔记   root' },
        { y1: 450, y2: 594, text: 'T-14-file-import-test' },
        { y1: 594, y2: 738, text: '1 条子笔记   Calendar' },
        { y1: 738, y2: 882, text: '2 条子笔记   2026' },
        { y1: 882, y2: 1026, text: '1 条子笔记   11 - 十一月' },
        { y1: 1026, y2: 1170, text: 'T-14-file-import-test' },
        { y1: 1170, y2: 1314, text: '未命名笔记' },
        { y1: 1314, y2: 1458, text: '未命名笔记' },
        { y1: 1458, y2: 1602, text: '1 条子笔记   未命名笔记' },
        { y1: 1602, y2: 1746, text: '1 条子笔记   M3-pull-from-server' },
        { y1: 1746, y2: 1890, text: '1 条子笔记   M3-push-from-phone' },
        { y1: 1890, y2: 2034, text: '1 条子笔记   M3-T11-concurrent' },
        { y1: 2034, y2: 2148, text: '新建笔记' },
    ],
    thresholds: {
        used: 500,
        usedSource: 'docs/tasks/tasks.md v52 T-35 DoD 2: floor((viewport - 116) / 48) >= 8; CRD 0015 took the ' +
            'height budget from 544 back to 500 after CRD 0011 removed the 44 px toolbar row',
        prdExceptional: 544,
        prdCorrection: 'PRD v15 §4 M5 DoD 2 corrections: 544 -> 500 (CRD 0015); 544 stays only for the exceptional ' +
            'state where a 44 px sync status line is on screen',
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

const RECORD = process.env.QA_M5_C03_RECORD
    ? deepMerge(DEFAULT_RECORD, JSON.parse(readFileSync(process.env.QA_M5_C03_RECORD, 'utf8')))
    : DEFAULT_RECORD;

const wholeRows = RECORD.rows.filter((r) => r.y1 >= RECORD.layout.listTopY && r.y2 <= RECORD.layout.listBottomY);

test('at least eight whole rows fit on the first screen, and the root row is one of them', () => {
    assert.ok(wholeRows.length >= 8,
        'a whole row is one whose bounds are entirely inside the list area ' + RECORD.layout.listTopY + '..' +
        RECORD.layout.listBottomY + '; this screen held ' + wholeRows.length);
    assert.equal(wholeRows[0].y1, RECORD.layout.listTopY,
        'the first whole row starts at the top of the list, so nothing is cut off above it');
    assert.ok(wholeRows[0].text.includes('root'),
        'the first whole row is the root row, so the eight (eleven) rows include it: "' + wholeRows[0].text + '"');
    assert.equal(wholeRows.filter((r) => r.text.includes('root')).length, 1,
        'the root row appears once');
});

test('no clipped row is counted, and none of the counted rows was squeezed below 48 CSS px', () => {
    const { rows, layout, density } = RECORD;
    for (const row of wholeRows) {
        assert.ok(row.y2 <= layout.listBottomY,
            'row "' + row.text + '" ends at ' + row.y2 + ', inside the list bottom ' + layout.listBottomY);
        assert.equal(row.y2 - row.y1, layout.rowHeightPx,
            'row "' + row.text + '" is ' + layout.rowHeightPx + ' px tall');
    }
    assert.equal(layout.rowHeightPx, 48 * density,
        'the row is 48 CSS px: that is DoD 2\'s own number, and it is not bought back by shrinking the row');
    const clipped = rows.filter((r) => r.y2 > layout.listBottomY);
    assert.ok(clipped.length >= 1,
        'the record must show that the list really was full — at least one row was cut off by the bottom of ' +
        'the list and left out of the count');
    for (const row of clipped) {
        assert.ok(!wholeRows.includes(row),
            'the clipped row "' + row.text + '" must not be counted among the whole rows');
    }
});

test('the height budget of DoD 2 is met, under the threshold the documents now use', () => {
    const { layout, viewportCss, density, thresholds } = RECORD;
    const listVisibleCss = (layout.listBottomY - layout.listTopY) / density;
    const rowsByListHeight = Math.floor(listVisibleCss / 48);
    const rowsByTaskFormula = Math.floor((viewportCss - 116) / 48);

    assert.equal(thresholds.used, 500,
        'the threshold in force is 500 CSS px (tasks v52 T-35 DoD 2 / CRD 0015), not the older 544');
    assert.ok(typeof thresholds.usedSource === 'string' && thresholds.usedSource.length > 30,
        'the record names which document the threshold comes from');

    assert.equal(listVisibleCss, 548,
        'the list area measured ' + listVisibleCss + ' CSS px tall (306..1950 px at density 3)');
    assert.ok(listVisibleCss >= thresholds.used,
        'the list is taller than the ' + thresholds.used + ' CSS px the case list wants for the eight rows');
    assert.ok(listVisibleCss >= thresholds.prdExceptional,
        'and it also clears the PRD\'s older 544, so the two disagreeing numbers both pass on this device — ' +
        'that disagreement is a document finding for the PM, not a device result');

    assert.ok(rowsByListHeight >= 8,
        'floor(list height / 48) = floor(' + listVisibleCss + ' / 48) = ' + rowsByListHeight + ' >= 8');
    assert.ok(rowsByTaskFormula >= 8,
        'the task row\'s own formula floor((viewport - 116) / 48) = floor((' + viewportCss + ' - 116) / 48) = ' +
        rowsByTaskFormula + ' >= 8');
    assert.equal(rowsByListHeight, wholeRows.length,
        'the formula and the count agree: the count is the formula applied to the measured list bounds');
});

test('the screen really is in dark mode, and it is the same dark the evidence measured', () => {
    const { theme, layout } = RECORD;
    assert.equal(theme.renderedDark, true,
        'the screen was rendered dark; the scheme is "' + theme.scheme + '", which is the state T-35 §4 ' +
        'measured as 深色 (no setting was changed for this case)');
    assert.deepEqual(theme.rowBg, [51, 51, 51],
        'the row background is #333333, the dark tree row background T-35 §4 recorded: ' + theme.evidenceMatch);
    assert.equal(layout.fontScalePercent, 100,
        'the rows were measured at the default font size (100 %), because DoD 2 counts eight rows only at ' +
        'the default size');
    const backgroundLuma = 0.2126 * theme.rowBg[0] + 0.7152 * theme.rowBg[1] + 0.0722 * theme.rowBg[2];
    assert.ok(backgroundLuma < 60,
        'the background luminance (' + backgroundLuma.toFixed(1) + ') is dark, so this is a dark-mode capture ' +
        'and not a light one mislabelled');
});
