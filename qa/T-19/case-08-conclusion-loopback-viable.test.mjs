// T-19 DoD item 4 (case list item 8) — proves: the conclusion recorded in
// `docs/evidence/M1/loopback-matrix.md` is exactly `回环可行`.
//
// tasks.md v10 defines three legal conclusion values (回环可行 / 回环不可行 /
// 取证失败), so the value is checked twice: it must be exactly `回环可行`, and it
// must be one of those three - a fourth invented label, or a sentence that merely
// mentions the words, is not a conclusion.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { tmpdir } from 'node:os';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, '..', '..');
const MATRIX_NAME = 'loopback-matrix.md';

/** tasks.md v10, T-19 DoD 4 - the only three values this field may take. */
const LEGAL_CONCLUSIONS = ['回环可行', '回环不可行', '取证失败'];
const EXPECTED = '回环可行';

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

/** The value written after `结论：` / `结论:`, with markdown emphasis removed. */
function conclusionValue(line) {
    return String(line)
        .replace(/^\s*结论\s*[:：]/, '')
        .replace(/[`*]/g, '')
        .replace(/[\s\u3002.。]+$/, '')
        .trim();
}

const located = locateMatrix();
const text = located.file === '' ? '' : readFileSync(located.file, 'utf8');

/** Only the stand-alone conclusion lines count; prose that says "结论" does not. */
const conclusionLines = text
    .split(/\r?\n/)
    .filter((line) => /^\s*结论\s*[:：]/.test(line));
const values = conclusionLines.map(conclusionValue);

const FILE_HELP = 'Looked for ' + MATRIX_NAME + ' at: ' + located.tried.join(' | ')
    + '. If the job keeps its documents elsewhere, point QA_DOCS_HOME at that docs home '
    + '(it must contain docs/evidence/M1).';

test('DoD 4: the evidence file records a conclusion line', () => {
    assert.notEqual(located.file, '', 'evidence file not found. ' + FILE_HELP);
    assert.ok(values.length > 0,
        'no line of ' + MATRIX_NAME + ' starts with "结论：" - the value DoD 4 is judged on is missing');
});

test('DoD 4: the conclusion is exactly 回环可行', () => {
    assert.notEqual(located.file, '', 'evidence file not found. ' + FILE_HELP);
    assert.ok(values.length > 0, 'no conclusion line to judge (see the previous test)');
    for (const value of values) {
        assert.equal(value, EXPECTED,
            'the recorded conclusion is ' + JSON.stringify(value) + ', expected exactly ' + JSON.stringify(EXPECTED));
    }
});

test('DoD 4: the conclusion is one of the three defined values', () => {
    assert.notEqual(located.file, '', 'evidence file not found. ' + FILE_HELP);
    assert.ok(values.length > 0, 'no conclusion line to judge (see the first test)');
    for (const value of values) {
        assert.ok(LEGAL_CONCLUSIONS.includes(value),
            JSON.stringify(value) + ' is not one of the three defined conclusions ('
            + LEGAL_CONCLUSIONS.join(' / ') + ')');
    }
});
