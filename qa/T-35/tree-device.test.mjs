// QA case T-35-1
// Traceability: T-35 DoD items 1-8 (`docs/tasks/tasks.md` v52, the `## T-35` row; PRD v13 §4 M5
// DoD 2/3/8; ADR 0011 v6 sub-decision 8; HLD v17 §13.5 and §13.9).
//
// Proves: the on-device measurement record `docs/evidence/M5/T-35-tree.md` really exists, really
// holds one filled row per item T-35 owes, and its numbers survive being recomputed here — the
// eight-row budget from the measured viewport, the three indent steps, the 130% margins, and the
// WCAG ratios against the thresholds the DoD names. The screenshots it cites must exist beside it,
// because a picture nobody can open is not evidence.
//
// Read-only: markdown plus the evidence folder's own image files. No `entry/` source and no device.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import assert from 'node:assert/strict';

const CASE_DIR = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(CASE_DIR, '..', '..');

const EVIDENCE_NAME = 'T-35-tree.md';

// A cell holding one of these says "not recorded yet", which is what DoD 8 rules out.
const PLACEHOLDERS = new Set(['', '-', '–', '—', '?', 'tbd', 'tbc', '待定', '待补', 'n/a', 'todo']);

// The items whose row must appear in the summary table, keyed the way the DoD numbers them.
const SUMMARY_ITEMS = ['DoD 2', 'DoD 3', 'DoD 4', 'DoD 5', 'DoD 6', 'DoD 7'];

// Device pixels per CSS pixel, measured once for this handset and reused by every row (T-05 §1).
const PHYSICAL_PER_CSS_PX = 3;

// The evidence lives in the job's docs home (outside the repository), so it is looked up in a fixed
// order of absolute candidates instead of being derived from the cwd — same three steps as
// `qa/T-01/case-3`, which is the pattern the task row names.
function evidenceDirCandidates() {
    const candidates = [];
    if (process.env.QA_EVIDENCE_DIR) candidates.push(process.env.QA_EVIDENCE_DIR);
    candidates.push(path.join(REPO_ROOT, 'docs', 'evidence', 'M5'));

    const crewRoot = path.join(os.tmpdir(), 'dsh-crew');
    const repoBase = path.basename(REPO_ROOT);
    try {
        for (const repoDir of fs.readdirSync(crewRoot)) {
            if (!repoDir.includes(repoBase)) continue;
            const repoPath = path.join(crewRoot, repoDir);
            for (const jobDir of fs.readdirSync(repoPath)) {
                candidates.push(path.join(repoPath, jobDir, 'docs', 'evidence', 'M5'));
            }
        }
    } catch {
        // No docs home on this machine: the assertion below reports every candidate it tried.
    }
    return candidates;
}

function readEvidence() {
    const candidates = evidenceDirCandidates();
    const dir = candidates.find((candidate) => fs.existsSync(path.join(candidate, EVIDENCE_NAME)));
    assert.ok(
        dir,
        `T-35's evidence file ${EVIDENCE_NAME} was not found; tried every one of:\n  ${candidates.join('\n  ')}\n` +
            '(QA_EVIDENCE_DIR can point at the folder holding it)'
    );

    const markdown = fs.readFileSync(path.join(dir, EVIDENCE_NAME), 'utf8');
    return { dir, markdown, tables: parseTables(markdown) };
}

function stripMarkdown(text) {
    return text.replace(/\*\*/g, '').replace(/`/g, '').trim();
}

function splitRow(line) {
    const inner = line.trim().replace(/^\|/, '').replace(/\|$/, '');
    return inner.split(/(?<!\\)\|/).map((cell) => cell.replace(/\\\|/g, '|').trim());
}

function isSeparatorRow(line) {
    const cells = splitRow(line);
    return cells.length > 0 && cells.every((cell) => /^:?-{2,}:?$/.test(cell));
}

// Groups contiguous markdown table lines into { header, rows } blocks.
function parseTables(markdown) {
    const blocks = [];
    let current = null;
    for (const line of markdown.split(/\r?\n/)) {
        if (/^\s*\|.*\|\s*$/.test(line)) {
            if (!current) {
                current = { lines: [] };
                blocks.push(current);
            }
            current.lines.push(line);
        } else {
            current = null;
        }
    }
    return blocks
        .filter((block) => block.lines.length >= 2 && isSeparatorRow(block.lines[1]))
        .map((block) => ({
            header: splitRow(block.lines[0]),
            rows: block.lines.slice(2).map(splitRow)
        }));
}

// The table whose header starts with the given cell names, in order.
function tableWithHeader(tables, wanted) {
    return tables.find((table) => wanted.every((title, index) => stripMarkdown(table.header[index] ?? '') === title));
}

// Turns a table's first column into a lookup of the cells to its right, so a row is addressed by
// its metric id rather than by its position.
function keyedRows(table) {
    const map = new Map();
    for (const row of table.rows) {
        const key = stripMarkdown(row[0] ?? '');
        if (key) map.set(key, row.slice(1).map(stripMarkdown));
    }
    return map;
}

function numberFrom(value) {
    const match = /-?\d+(?:\.\d+)?/.exec(value ?? '');
    assert.ok(match, `no number in ${JSON.stringify(value)}`);
    return Number(match[0]);
}

function rectFrom(value) {
    const match = /\[(-?\d+),(-?\d+)\]\[(-?\d+),(-?\d+)\]/.exec(value ?? '');
    assert.ok(match, `no pixel rectangle in ${JSON.stringify(value)}`);
    const [x0, y0, x1, y1] = match.slice(1).map(Number);
    return { x0, y0, x1, y1 };
}

test('T-35 DoD 1 and 8: the evidence file is found and every owed item has a filled row', () => {
    const { dir, tables } = readEvidence();

    const summary = tableWithHeader(tables, ['DoD', 'Item', 'Result']);
    assert.ok(
        summary,
        'the evidence has no summary table headed `| DoD | Item | Result |`, so nothing states which items are recorded'
    );

    const byDoD = new Map(summary.rows.map((row) => [stripMarkdown(row[0]), row]));
    for (const item of SUMMARY_ITEMS) {
        const row = byDoD.get(item);
        assert.ok(row, `the summary table has no row for ${item}`);

        const label = stripMarkdown(row[1] ?? '');
        assert.ok(label.length > 0, `${item}'s row has no item text`);

        // Every cell to the right of the item text is a result and must carry a real one.
        for (const [index, cell] of row.entries()) {
            if (index < 2) continue;
            const value = stripMarkdown(cell);
            assert.ok(
                !PLACEHOLDERS.has(value.toLowerCase()),
                `${item} (${label}) has an empty or placeholder result cell: ${JSON.stringify(cell)}`
            );
        }
    }

    console.log(`# T-35 evidence: ${path.join(dir, EVIDENCE_NAME)} — ${summary.rows.length} summary row(s)`);
});

test('T-35 DoD 2: eight whole rows on the first screen, recomputed from the measured viewport', () => {
    const { tables } = readEvidence();

    const table = tableWithHeader(tables, ['Metric', 'Measured', 'Unit']);
    assert.ok(table, 'the evidence has no `| Metric | Measured | Unit |` table for the first-screen budget');
    const metrics = keyedRows(table);

    for (const key of [
        'viewport-height',
        'safe-area-inset-top',
        'quick-search-region',
        'bottom-bar',
        'tree-row-height',
        'first-screen-rows',
        'row-budget-nominal',
        'row-budget-measured',
        'threshold-normal',
        'threshold-abnormal'
    ]) {
        assert.ok(metrics.has(key), `the first-screen table has no \`${key}\` row`);
    }

    const viewport = numberFrom(metrics.get('viewport-height')[0]);
    const safeTop = numberFrom(metrics.get('safe-area-inset-top')[0]);
    const search = numberFrom(metrics.get('quick-search-region')[0]);
    const bottomBar = numberFrom(metrics.get('bottom-bar')[0]);
    const rowHeight = numberFrom(metrics.get('tree-row-height')[0]);
    const firstScreenRows = numberFrom(metrics.get('first-screen-rows')[0]);
    const nominalBudget = numberFrom(metrics.get('row-budget-nominal')[0]);
    const measuredBudget = numberFrom(metrics.get('row-budget-measured')[0]);
    const thresholdNormal = numberFrom(metrics.get('threshold-normal')[0]);
    const thresholdAbnormal = numberFrom(metrics.get('threshold-abnormal')[0]);

    // The two budgets the DoD states, both recomputed here from the measured numbers rather than
    // taken on trust: `floor((viewport - 116) / 48)` and `floor((viewport - chrome) / rowHeight)`.
    assert.equal(
        nominalBudget,
        Math.floor((viewport - 116) / 48),
        `floor((${viewport} - 116) / 48) is not ${nominalBudget}`
    );
    assert.equal(
        measuredBudget,
        Math.floor((viewport - (safeTop + search + bottomBar)) / rowHeight),
        `floor((${viewport} - (${safeTop} + ${search} + ${bottomBar})) / ${rowHeight}) is not ${measuredBudget}`
    );

    // The thresholds belong to the row height, so they move with it instead of being constants.
    assert.equal(thresholdNormal, 8 * rowHeight + 116, 'the normal-state threshold is not 8 rows plus the chrome');
    assert.equal(thresholdAbnormal, thresholdNormal + 44, 'the abnormal-state threshold is not one 44px row more');

    assert.ok(viewport >= thresholdAbnormal, `the measured viewport ${viewport} is below the abnormal-state threshold ${thresholdAbnormal}`);
    assert.ok(nominalBudget >= 8, `the nominal budget says only ${nominalBudget} rows fit, so eight whole rows cannot be shown`);
    assert.ok(measuredBudget >= 8, `the measured budget says only ${measuredBudget} rows fit`);
    assert.ok(
        firstScreenRows >= 8,
        `the first screen held ${firstScreenRows} whole rows, and DoD 2 asks for eight including the root row`
    );

    // The eight rows must include the root row, which is the tree's first row.
    const firstRow = metrics.get('first-row');
    assert.ok(firstRow, 'the first-screen table does not say what the tree\'s first row is');
    assert.match(firstRow[0], /root/i, `the tree's first row is recorded as ${JSON.stringify(firstRow[0])}, not the root row`);
});

test('T-35 DoD 3: root 0, its child 16, the current row 32 — all three rows inside the viewport', () => {
    const { tables } = readEvidence();

    const table = tableWithHeader(tables, ['Row', 'Depth', 'Rect (physical px)', 'First ink x (physical px)', 'padding-inline-start (vp)', 'In viewport']);
    assert.ok(
        table,
        'the evidence has no indent table headed `| Row | Depth | Rect (physical px) | First ink x (physical px) | padding-inline-start (vp) | In viewport |`'
    );

    const rows = table.rows.map((row) => ({
        name: stripMarkdown(row[0]),
        depth: numberFrom(row[1]),
        rect: rectFrom(row[2]),
        ink: numberFrom(row[3]),
        padding: numberFrom(row[4]),
        inViewport: stripMarkdown(row[5])
    }));

    assert.ok(rows.length >= 3, `the indent table has ${rows.length} row(s); DoD 3 needs the root, its child and the current row`);

    const depths = rows.map((row) => row.depth);
    for (const wanted of [0, 1, 2]) {
        assert.ok(depths.includes(wanted), `the indent table has no row at depth ${wanted}`);
    }

    const byDepth = new Map(rows.map((row) => [row.depth, row]));

    // Root row: no indent at all.
    assert.equal(byDepth.get(0).padding, 0, `the root row reports padding-inline-start ${byDepth.get(0).padding}, not 0`);

    // The next two levels step by exactly one indent unit each, and the measured ink column has to
    // step with them by the same amount — that is what makes the 16/32 a measurement and not a copy
    // of the stylesheet.
    const unit = byDepth.get(1).padding - byDepth.get(0).padding;
    assert.equal(unit, 16, `the measured indent unit is ${unit} vp, and the tree draws 16`);
    assert.equal(byDepth.get(2).padding, 32, `the depth-2 row reports ${byDepth.get(2).padding} vp, not 32`);

    for (const [depth, row] of byDepth) {
        const stepInk = row.ink - byDepth.get(0).ink;
        assert.equal(
            stepInk,
            depth * unit * PHYSICAL_PER_CSS_PX,
            `row ${row.name} (depth ${depth}) starts its ink ${stepInk} physical px right of the root row, ` +
                `but ${depth} × ${unit} vp is ${depth * unit * PHYSICAL_PER_CSS_PX} physical px`
        );
    }

    // All three measured rows must be whole and inside the WebView, which is where the DoD's
    // "同屏" comes from.
    const viewportTop = numberFrom(keyedRows(tableWithHeader(tables, ['Metric', 'Measured', 'Unit'])).get('viewport-top')[0]);
    const viewportBottom = numberFrom(keyedRows(tableWithHeader(tables, ['Metric', 'Measured', 'Unit'])).get('viewport-bottom')[0]);
    for (const row of rows) {
        assert.match(row.inViewport, /^(yes|是)$/i, `row ${row.name} is recorded as ${JSON.stringify(row.inViewport)} in-viewport`);
        assert.ok(row.rect.y0 >= viewportTop, `row ${row.name} starts at y=${row.rect.y0}, above the viewport top ${viewportTop}`);
        assert.ok(row.rect.y1 <= viewportBottom, `row ${row.name} ends at y=${row.rect.y1}, below the viewport bottom ${viewportBottom}`);
    }
});

test('T-35 DoD 4: 130% grows the title, keeps it inside its row, and leaves the rows apart', () => {
    const { tables } = readEvidence();

    const table = tableWithHeader(tables, ['Metric', 'At 100%', 'At 130%', 'Note']);
    assert.ok(table, 'the evidence has no `| Metric | At 100% | At 130% | Note |` table for the font-size measurement');
    const metrics = keyedRows(table);

    for (const key of [
        'title-ink-height',
        'row-height',
        'row-pitch',
        'ink-clearance-above',
        'ink-clearance-below',
        'adjacent-ink-gap',
        'tree-font-size-effect'
    ]) {
        assert.ok(metrics.has(key), `the font-size table has no \`${key}\` row`);
    }

    const at100 = (key) => numberFrom(metrics.get(key)[0]);
    const at130 = (key) => numberFrom(metrics.get(key)[1]);

    // The same title, same row, same theme: its ink is the font made visible, so the ratio is the
    // font ratio. 16.00 -> 21.33 vp is 1.333.
    const growth = at130('title-ink-height') / at100('title-ink-height');
    assert.ok(
        growth >= 1.3,
        `the title grew ${growth.toFixed(3)}× (${at100('title-ink-height')} -> ${at130('title-ink-height')} vp), and 130% is 1.3×`
    );

    // `scrollHeight <= clientHeight` cannot be read without a devtools channel (no
    // `setWebDebuggingAccess` on this shell), so the evidence measures its rendered equivalent: the
    // glyphs have to sit strictly inside the row with room above and below them.
    assert.ok(at130('ink-clearance-above') > 0, `at 130% the ink clears the row's top edge by ${at130('ink-clearance-above')} vp`);
    assert.ok(at130('ink-clearance-below') > 0, `at 130% the ink clears the row's bottom edge by ${at130('ink-clearance-below')} vp`);

    // Adjacent rows: the tops step by the row pitch, and the ink of one row never reaches the next.
    assert.ok(at130('row-pitch') >= 48, `at 130% the rows step by ${at130('row-pitch')} vp, under the 48px the CSS asks for`);
    assert.ok(at130('adjacent-ink-gap') > 0, `at 130% two adjacent rows' glyphs are ${at130('adjacent-ink-gap')} vp apart, so they overlap`);

    // The setting the PRD calls "tree font size" was tried and did nothing to this screen; the
    // evidence must record that rather than quietly measuring the other one.
    assert.equal(
        at100('tree-font-size-effect'),
        at130('tree-font-size-effect'),
        'the tree-font-size row must record the same row height at 100% and 130%, because that setting does not reach the mobile tree'
    );
});

test('T-35 DoD 5: both themes clear 4.5:1 for the titles and 3:1 for the glyphs', () => {
    const { tables } = readEvidence();

    const contrastTables = tables.filter((table) => {
        const header = table.header.map(stripMarkdown);
        return header[0] === 'Item' && header.includes('WCAG ratio') && header.includes('Threshold');
    });
    assert.equal(contrastTables.length, 2, `expected one contrast table per theme, found ${contrastTables.length}`);

    const themes = new Set();
    for (const table of contrastTables) {
        const rows = keyedRows(table);
        themes.add(rows.has('tree-row-title') ? 'has-title' : 'no-title');

        const titleRows = [...rows].filter(([key]) => key.startsWith('tree-row-title'));
        assert.ok(titleRows.length >= 1, 'a contrast table has no tree-row-title row');

        let sawArrow = false;
        let sawChip = false;
        for (const [key, cells] of rows) {
            const background = cells[0];
            const foreground = cells[1];
            const ratio = numberFrom(cells[2]);
            const threshold = numberFrom(cells[3]);

            assert.match(background, /^#[0-9a-f]{6}$/i, `${key}: ${JSON.stringify(background)} is not a measured colour`);
            assert.match(foreground, /^#[0-9a-f]{6}$/i, `${key}: ${JSON.stringify(foreground)} is not a measured colour`);

            const isText = key.startsWith('tree-row-title');
            if (isText) {
                assert.equal(threshold, 4.5, `${key} is body text, so its threshold is 4.5:1, not ${threshold}`);
            } else {
                assert.equal(threshold, 3, `${key} is a glyph, so its threshold is 3:1, not ${threshold}`);
            }
            assert.ok(ratio >= threshold, `${key}: ${foreground} on ${background} is ${ratio}:1, under ${threshold}:1`);

            if (key.startsWith('toggle-arrow')) sawArrow = true;
            if (key.startsWith('sync-chip')) sawChip = true;
        }

        assert.ok(sawArrow, 'a contrast table has no toggle-arrow row');
        assert.ok(sawChip, 'a contrast table has no sync-chip row');
    }

    // One table per theme, and the themes must really differ — two copies of the same colours would
    // mean one of them was never measured.
    assert.ok(themes.has('has-title'));
    const [first, second] = contrastTables.map((table) => keyedRows(table).get('tree-row-title').slice(0, 2).join('/'));
    assert.notEqual(first, second, `both contrast tables report the same title colours (${first}), so only one theme was measured`);
});

test('T-35 DoD 6: the large expansion is recorded with a verdict, or with what blocked it', () => {
    const { tables } = readEvidence();

    const table = tableWithHeader(tables, ['Metric', 'Measured', 'Verdict']);
    assert.ok(table, 'the evidence has no `| Metric | Measured | Verdict |` table for the large-expansion run');
    const metrics = keyedRows(table);

    assert.ok(metrics.has('expanded-rows'), 'the large-expansion table has no `expanded-rows` row');
    const verdict = metrics.get('scroll-verdict')?.[1] ?? '';
    assert.ok(verdict.length > 0, 'the large-expansion table has no `scroll-verdict` row');
    assert.ok(!PLACEHOLDERS.has(verdict.toLowerCase()), `the scroll verdict is a placeholder: ${JSON.stringify(verdict)}`);

    const expandedRows = numberFrom(metrics.get('expanded-rows')[0]);
    if (/^(not verified|未在真机验证)/i.test(verdict)) {
        // The DoD wants 300 rows on the device. Anything short of that has to say, in the record,
        // what was tried and what it would take — never "达成" and never a blank.
        assert.ok(
            expandedRows < 300,
            `the verdict says the run was not verified, but ${expandedRows} rows were expanded`
        );
        const tried = stripMarkdown(metrics.get('what-was-tried')?.[0] ?? '');
        assert.ok(
            tried.length >= 120,
            `the record must say what was tried: ${tried.length} characters is too short to be evidence`
        );
        const needed = stripMarkdown(metrics.get('what-would-be-needed')?.[0] ?? '');
        assert.ok(needed.length >= 40, 'the record must say what it would take to run this for real');

        console.log(`# T-35 DoD 6: not verified on device (${expandedRows} rows expanded); the reason is in the record`);
        return;
    }

    assert.ok(expandedRows >= 300, `only ${expandedRows} rows were expanded, and DoD 6 asks for at least 300`);
    assert.match(verdict, /(acceptable|可接受|unacceptable|不可接受)/i, `the scroll verdict says ${JSON.stringify(verdict)}`);
});

test('T-35 DoD 7: the four screenshots it cites exist, and the normal-state chip shot is among them', () => {
    const { dir, tables } = readEvidence();

    const table = tableWithHeader(tables, ['Shot', 'File', 'What it shows', 'Result']);
    assert.ok(table, 'the evidence has no `| Shot | File | What it shows | Result |` table for the full-screen shots');

    const files = table.rows.map((row) => {
        const file = stripMarkdown(row[1] ?? '');
        const result = stripMarkdown(row[3] ?? '');
        assert.match(file, /^T-35-\d+-.+\.(jpeg|jpg|png)$/i, `${stripMarkdown(row[0])}: ${JSON.stringify(file)} is not an evidence file name`);
        assert.ok(!PLACEHOLDERS.has(result.toLowerCase()), `${file} has no result`);
        assert.ok(fs.existsSync(path.join(dir, file)), `the evidence cites ${file}, but it is not in ${dir}`);
        return file;
    });

    // The composite frame must show the tree, the status row and the bottom bar together, and the
    // normal-state frame must show the chip at the right end of the search row — the shot T-34 could
    // not take.
    const shots = table.rows.map((row) => stripMarkdown(row[0]).toLowerCase()).join(' | ');
    assert.match(shots, /(tree|树)/, 'no shot is described as the tree screen');
    assert.match(shots, /(status row|state row|状态行)/, 'no shot is described as the sync status row');
    assert.match(shots, /(bottom bar|底栏)/, 'no shot is described as the bottom bar');
    assert.match(shots, /(pick|camera|拍照)/, 'no shot is described as the camera entry');
    assert.match(shots, /(chip|✓)/, 'no shot is described as the normal-state chip');

    assert.ok(files.length >= 4, `the shot table lists ${files.length} file(s); DoD 7 asks for tree, status row, bottom bar and the pick entry`);
});
