// T-19 DoD item 3 (case list item 6) — proves: `isSecureContext`, OPFS, SAW and
// SW are each listed on their OWN row of `docs/evidence/M1/loopback-matrix.md`
// and every one of them carries a decidable value - no blank cell, no `TBD`/`?`/
// `-` placeholder.
//
// "On its own row" is what makes this different from the generic 12-row table:
// those four are the only rows this task is judged on, and a matrix that merely
// buries `isSecureContext` inside row 8's JSON has not answered DoD 3. So the
// match is on the row's FIRST cell, which is exactly where the 12-row table keeps
// its row number - the generic rows can never satisfy this case.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { tmpdir } from 'node:os';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, '..', '..');
const MATRIX_NAME = 'loopback-matrix.md';

/**
 * Locate `docs/evidence/M1/loopback-matrix.md` without depending on the working
 * directory. The crew keeps a job's documents outside the repository, so the
 * in-tree path is only the first of several candidates; failing to find the file
 * is a red, never a skip.
 */
function locateMatrix() {
    const tried = [];
    const candidates = [];
    const home = process.env.QA_DOCS_HOME;
    if (home) {
        candidates.push(join(home, 'docs', 'evidence', 'M1', MATRIX_NAME));
        candidates.push(join(home, 'evidence', 'M1', MATRIX_NAME));
    }
    candidates.push(join(repoRoot, 'docs', 'evidence', 'M1', MATRIX_NAME));
    const repoKey = repoRoot
        .replace(/[\\/]+$/, '')
        .replace(/:/g, '')
        .replace(/^[\\/]+/, '')
        .replace(/[\\/]+/g, '-');
    const jobsRoot = join(tmpdir(), 'dsh-crew', repoKey);
    if (existsSync(jobsRoot)) {
        for (const job of readdirSync(jobsRoot)) {
            candidates.push(join(jobsRoot, job, 'docs', 'evidence', 'M1', MATRIX_NAME));
        }
    }
    for (const file of candidates) {
        tried.push(file);
        if (existsSync(file)) {
            return { file, tried };
        }
    }
    return { file: '', tried };
}

/** Every markdown table row of the file, as trimmed cell arrays (separator rows dropped). */
function tableRows(text) {
    const rows = [];
    for (const line of text.split(/\r?\n/)) {
        const trimmed = line.trim();
        if (!trimmed.startsWith('|') || !trimmed.endsWith('|')) {
            continue;
        }
        const cells = trimmed
            .substring(1, trimmed.length - 1)
            .split('|')
            .map((cell) => cell.trim());
        // "| --- | --- |" and "|:---|---:|" style separator rows
        if (cells.every((cell) => /^:?-{2,}:?$/.test(cell.replace(/\s/g, '')))) {
            continue;
        }
        rows.push(cells);
    }
    return rows;
}

/** A cell counts as a value only when it is neither empty nor a placeholder. */
const PLACEHOLDERS = new Set(['', '-', '—', '?', '??', 'tbd', 'todo', 'n/a', 'na', '待定', '未定', '未知', 'none', 'null', 'undefined']);

function isDecidable(cell) {
    const plain = String(cell)
        .replace(/[`*]/g, '')
        .replace(/\s+/g, ' ')
        .trim()
        .toLowerCase();
    return !PLACEHOLDERS.has(plain);
}

const ITEMS = [
    { label: 'isSecureContext', matches: (firstCell) => /\bisSecureContext\b/.test(firstCell) },
    { label: 'OPFS', matches: (firstCell) => /OPFS/.test(firstCell) },
    { label: 'SAW', matches: (firstCell) => /\bSAW\b/.test(firstCell) },
    // \bSW\b would also fire inside "SAW", so the letters around it are checked.
    { label: 'SW', matches: (firstCell) => /(^|[^A-Za-z])SW([^A-Za-z]|$)/.test(firstCell) }
];

const located = locateMatrix();
const text = located.file === '' ? '' : readFileSync(located.file, 'utf8');
const rows = tableRows(text);

const FILE_HELP = 'Looked for ' + MATRIX_NAME + ' at: ' + located.tried.join(' | ')
    + '. If the job keeps its documents elsewhere, point QA_DOCS_HOME at that docs home '
    + '(it must contain docs/evidence/M1).';

test('DoD 3: the four fields each sit on their own row of loopback-matrix.md', () => {
    assert.notEqual(located.file, '', 'evidence file not found. ' + FILE_HELP);

    const missing = [];
    for (const item of ITEMS) {
        const matched = rows.filter((cells) => cells.length >= 2 && item.matches(cells[0]));
        if (matched.length === 0) {
            missing.push(item.label + ': no table row has it in the first cell (it is not listed on its own)');
        }
    }
    assert.deepEqual(missing, [],
        'these four must be listed one per row, not folded into the generic table:\n' + missing.join('\n'));
});

test('DoD 3: every one of the four carries a decidable value, never a placeholder', () => {
    assert.notEqual(located.file, '', 'evidence file not found. ' + FILE_HELP);

    const problems = [];
    for (const item of ITEMS) {
        const matched = rows.filter((cells) => cells.length >= 2 && item.matches(cells[0]));
        if (matched.length === 0) {
            problems.push(item.label + ': no row of its own');
            continue;
        }
        // A row must carry at least a raw value and one more column (expected or
        // result); with only the name there is nothing to decide.
        const usable = matched.filter((cells) => cells.length >= 3);
        if (usable.length === 0) {
            problems.push(item.label + ': its row carries no value column (cells: '
                + JSON.stringify(matched[0]) + ')');
            continue;
        }
        for (const cells of usable) {
            const values = cells.slice(1);
            const bad = values.filter((cell) => !isDecidable(cell));
            if (bad.length > 0) {
                problems.push(item.label + ': empty or placeholder value(s) ' + JSON.stringify(bad)
                    + ' in row ' + JSON.stringify(cells));
            }
        }
    }
    assert.deepEqual(problems, [], 'the four fields need a decided value each:\n' + problems.join('\n'));
});
