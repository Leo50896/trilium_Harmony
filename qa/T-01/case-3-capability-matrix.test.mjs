// QA case T-01-3
// Traceability: T-01 DoD item 3 (case list `.dsh-crew/jobs/trilium-harmony-web/M1-plan.md`, T-01 #3;
//               DoD wording in `docs/tasks/tasks.md` T-01 DoD 3).
// Proves: segment 1's capability matrix really is a measured table — the 12-row verdict table has
// exactly 12 data rows and every result/value cell is filled with something other than a
// placeholder — and that segment 1 actually ran both halves of the probe, i.e.
// `docs/evidence/M1/hilog-seg1*.txt` holds at least one `[PROBE:1a]` line and at least one
// `[PROBE:1b]` line.
//
// Read-only: markdown + log text. No `entry/` source and no device.
//
// Note on wording: the case list says "the first table" of capability-matrix.md. In the file as it
// stands the *first* table is the three-row header block (`表头三项`); the twelve-row table the DoD
// means is the one whose last column is `判定`. This case therefore selects the table by its
// `判定` column, not by its position — that is the same item, and it does not hinge on table order.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import assert from 'node:assert/strict';

const CASE_DIR = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(CASE_DIR, '..', '..');

const MATRIX_NAME = 'capability-matrix.md';
const EXPECTED_ROWS = 12;

// Placeholders the DoD is meant to exclude: a cell holding one of these says "not measured yet".
const PLACEHOLDERS = new Set(['', '-', '–', '—', '?', 'tbd', 'tbc', '待定', '待补', 'n/a']);

// The M1 evidence lives in the job's docs home (outside the repository) in this job, so it is
// looked up in a fixed order of absolute candidates instead of being derived from the cwd.
function evidenceDirCandidates() {
    const candidates = [];
    if (process.env.QA_EVIDENCE_DIR) candidates.push(process.env.QA_EVIDENCE_DIR);
    candidates.push(path.join(REPO_ROOT, 'docs', 'evidence', 'M1'));

    const crewRoot = path.join(os.tmpdir(), 'dsh-crew');
    const repoBase = path.basename(REPO_ROOT);
    try {
        for (const repoDir of fs.readdirSync(crewRoot)) {
            if (!repoDir.includes(repoBase)) continue;
            const repoPath = path.join(crewRoot, repoDir);
            for (const jobDir of fs.readdirSync(repoPath)) {
                candidates.push(path.join(repoPath, jobDir, 'docs', 'evidence', 'M1'));
            }
        }
    } catch {
        // No docs home on this machine: the assertion below reports every candidate it tried.
    }
    return candidates;
}

function requireEvidenceDir() {
    const candidates = evidenceDirCandidates();
    const hit = candidates.find((dir) => fs.existsSync(dir));
    assert.ok(
        hit,
        `找不到 M1 证据目录；试过：\n  ${candidates.join('\n  ')}\n（可用 QA_EVIDENCE_DIR 指定）`
    );
    return hit;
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
    const tables = [];
    let current = null;
    for (const line of markdown.split(/\r?\n/)) {
        if (/^\s*\|.*\|\s*$/.test(line)) {
            if (!current) {
                current = { lines: [] };
                tables.push(current);
            }
            current.lines.push(line);
        } else {
            current = null;
        }
    }
    return tables
        .filter((table) => table.lines.length >= 2 && isSeparatorRow(table.lines[1]))
        .map((table) => ({
            header: splitRow(table.lines[0]),
            rows: table.lines.slice(2).map(splitRow)
        }));
}

test('T-01 DoD 3: the 12-row verdict table has 12 filled rows, both probe markers in seg1 logs', () => {
    const evidenceDir = requireEvidenceDir();

    const matrixPath = path.join(evidenceDir, MATRIX_NAME);
    assert.ok(fs.existsSync(matrixPath), `证据文件不存在：${matrixPath}`);
    const markdown = fs.readFileSync(matrixPath, 'utf8');

    const tables = parseTables(markdown);
    const verdictTables = tables.filter((table) => table.header.includes('判定'));
    assert.equal(
        verdictTables.length,
        1,
        `${MATRIX_NAME} 里带「判定」列的表格应有且只有 1 张，实际 ${verdictTables.length} 张` +
            `（共解析出 ${tables.length} 张表）`
    );

    const table = verdictTables[0];
    assert.equal(
        table.rows.length,
        EXPECTED_ROWS,
        `判定表数据行应为 ${EXPECTED_ROWS} 行，实际 ${table.rows.length} 行`
    );

    // The item-name column is the one headed `项`; every other column to its right is a
    // result/value column and must carry a real measurement.
    const itemColumn = table.header.indexOf('项');
    assert.ok(itemColumn >= 0, '判定表缺少「项」列，无法区分条目名与实测值');

    const resultColumns = table.header
        .map((title, index) => ({ title, index }))
        .filter(({ title, index }) => index > itemColumn && title.length > 0);

    assert.ok(
        resultColumns.length >= 2,
        `判定表的实测值列不足：只找到 ${resultColumns.map((c) => c.title).join(' | ')}`
    );

    const seenItems = new Set();
    table.rows.forEach((row, rowIndex) => {
        const label = `${rowIndex + 1} 行（${stripMarkdown(row[itemColumn] ?? '暂无条目名')}）`;
        assert.ok(
            stripMarkdown(row[itemColumn] ?? '').length > 0,
            `判定表${label}没有条目名`
        );
        seenItems.add(stripMarkdown(row[itemColumn]));

        for (const { title, index } of resultColumns) {
            const value = stripMarkdown(row[index] ?? '');
            assert.ok(
                !PLACEHOLDERS.has(value.toLowerCase()),
                `判定表${label}的「${title}」列是空值或占位符（${JSON.stringify(row[index] ?? '')}）`
            );
        }
    });

    assert.equal(
        seenItems.size,
        EXPECTED_ROWS,
        `判定表的条目名出现重复：${EXPECTED_ROWS} 行里只有 ${seenItems.size} 个不同的条目名`
    );

    // Both halves of segment 1 must have really run: their markers come from the page itself.
    const logFiles = fs
        .readdirSync(evidenceDir)
        .filter((name) => name.startsWith('hilog-seg1') && name.toLowerCase().endsWith('.txt'));
    assert.ok(
        logFiles.length > 0,
        `${evidenceDir} 下没有 hilog-seg1*.txt，段 1 的原始日志缺失`
    );

    const hits = { '[PROBE:1a]': 0, '[PROBE:1b]': 0 };
    for (const name of logFiles) {
        for (const line of fs.readFileSync(path.join(evidenceDir, name), 'utf8').split(/\r?\n/)) {
            for (const marker of Object.keys(hits)) {
                if (line.includes(marker)) hits[marker] += 1;
            }
        }
    }

    for (const [marker, count] of Object.entries(hits)) {
        assert.ok(
            count >= 1,
            `hilog-seg1*.txt（${logFiles.join(', ')}）里 ${marker} 出现 ${count} 行，要求至少 1 行`
        );
    }

    console.log(
        `# T-01 DoD 3 实测：判定表 ${table.rows.length} 行、${resultColumns.length} 个实测列均有值；` +
            `[PROBE:1a] ${hits['[PROBE:1a]']} 行、[PROBE:1b] ${hits['[PROBE:1b]']} 行（${logFiles.length} 个日志文件）`
    );
});
