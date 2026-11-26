// QA case C-07 - task T-01, DoD item 3 ("11 个有数值的槽位与 tokens.json 逐条判绿（先按 unit、
// 再 Number()、再 Math.round）；把 tree.row-height 改成 47px 后退出码 1 并打印「槽位、期望、实测」"),
// wording in `docs/tasks/tasks.md` T-01's DoD section.
// Proves: the readings sealed in `docs/evidence/M0/measure.json` judge green against the CURRENT
// `compatibility/spec/tokens.json`, slot by slot, through the unit -> Number() -> Math.round order;
// and that one changed expectation in a temporary copy of the table goes red while printing the
// slot, the expectation and the reading together.
//
// The end-to-end exit code 1 belongs to `qa/T-01/page-report.test.mjs` (the publisher's own case)
// and to a controlled demo by the PM; this case judges the same readings the command judged, so a
// table that drifts under the evidence is caught here without a device (qa/gaps.md G6).
//
// Nothing is written inside the repository: the changed table lives in a folder `mkdtempSync` made,
// and that one folder is removed again even when an assertion throws.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { judge, parseLines } from '../../compatibility/measure/judge.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, '..', '..');
const TABLE_PATH = resolve(repoRoot, 'compatibility', 'spec', 'tokens.json');
const EVIDENCE_PATH = resolve(repoRoot, 'docs', 'evidence', 'M0', 'measure.json');

const tokens = JSON.parse(readFileSync(TABLE_PATH, 'utf8')).tokens;
const evidence = JSON.parse(readFileSync(EVIDENCE_PATH, 'utf8'));
const RAW = evidence.raw.join('\n');

/** The one fact a red row has to print: this slot, this expectation, this reading. */
function factsOf(finding) {
    return 'slot=' + finding.slot + ' expect=' + finding.expect + ' actual=' + finding.actual;
}

/** A copy of the sealed readings with one slot's published value replaced, for the rounding checks. */
function rawWith(slot, value) {
    return evidence.raw
        .map((line) => (line.includes('slot=' + slot + ' value=')
            ? line.replace(/ value=\S+/, () => ' value=' + value)
            : line))
        .join('\n');
}

test('T-01 DoD 3: the sealed readings judge green against the current table, slot by slot', () => {
    const readings = parseLines(RAW);
    assert.equal(readings.count, 35, 'the sealed set is 35 [MEASURE] lines, not a fragment of one');

    const verdict = judge(readings, tokens);
    assert.deepEqual(verdict.findings, [], 'no slot disagrees with the current table');
    assert.equal(verdict.ok, true, 'the sealed readings are green against compatibility/spec/tokens.json');
    assert.equal(verdict.runsIdentical, true, 'run=1 and run=2 agree, so the whole set is comparable');
    assert.equal(verdict.rows.length, tokens.length, 'every token has a row, ' + tokens.length + ' in all');

    const measured = tokens.filter((token) => token.measure.expect !== 'absent');
    assert.equal(measured.length, 11, 'eleven tokens carry a value (the other two are guards)');
    for (const token of measured) {
        const row = verdict.rows.find((entry) => entry.slot === token.name);
        assert.ok(row !== undefined, 'the verdict has a row for ' + token.name);
        assert.equal(row.ok, true, token.name + ' is judged green: ' + JSON.stringify(row));
        assert.equal(row.expect, token.value, token.name + ': the expectation comes from the table');
    }

    // "先按 unit、再 Number()、再 Math.round": `bottombar.height` publishes `value=67` with
    // `unit=css-px` while the table says `67px`. Take the value before the unit and `Number('67px')`
    // is NaN, so this row is the one that proves the order.
    const height = verdict.rows.find((entry) => entry.slot === 'bottombar.height');
    assert.equal(height.expect, '67px', 'the table expects 67px');
    assert.equal(height.actual, '67', 'the page published 67 with unit=css-px');
    assert.equal(height.ok, true, 'unit first, then Number(), then Math.round: 67 against 67px');

    for (const guard of tokens.filter((token) => token.measure.expect === 'absent')) {
        const reading = readings.runs[1].absent[guard.name];
        assert.ok(reading !== undefined, guard.name + ' is absent in run=2, as the table says');
    }
});

test('T-01 DoD 3: Math.round is applied after the unit is taken off (not before, not instead)', () => {
    // 48.4 and 47.6 both round to 48 and stay green; 47.4 rounds to 47 and is red. A judge that
    // compared the raw string, or that rounded the expectation instead of the reading, cannot
    // produce these three answers.
    for (const value of ['48.4px', '47.6px']) {
        const verdict = judge(parseLines(rawWith('tree.row-height', value)), tokens);
        const row = verdict.rows.find((entry) => entry.slot === 'tree.row-height');
        assert.equal(row.ok, true, 'value=' + value + ' rounds to 48 and is green: ' + JSON.stringify(row));
        assert.equal(row.actual, value, 'the row prints the reading as it arrived: ' + value);
    }

    const below = judge(parseLines(rawWith('tree.row-height', '47.4px')), tokens);
    const row = below.rows.find((entry) => entry.slot === 'tree.row-height');
    assert.equal(below.ok, false, 'value=47.4px rounds to 47, so the set is red');
    assert.equal(row.ok, false, 'the row for tree.row-height is red');
    console.log('# T-01 DoD 3 red row: ' + factsOf({ slot: row.slot, expect: row.expect, actual: row.actual }));
});

test('T-01 DoD 3: a table whose tree.row-height says 47px reddens and prints slot, expectation and reading', () => {
    const dir = mkdtempSync(join(tmpdir(), 'qa-t01-c07-'));
    try {
        const copyPath = join(dir, 'tokens.json');
        const copy = JSON.parse(readFileSync(TABLE_PATH, 'utf8'));
        const row = copy.tokens.find((token) => token.name === 'tree.row-height');
        assert.ok(row !== undefined, 'the copy holds the token this case changes');
        row.value = '47px';
        writeFileSync(copyPath, JSON.stringify(copy, null, 2) + '\n', 'utf8');

        const drifted = JSON.parse(readFileSync(copyPath, 'utf8')).tokens;
        const verdict = judge(parseLines(RAW), drifted);

        assert.equal(verdict.ok, false, 'one changed expectation makes the whole set red');
        const finding = verdict.findings.find((entry) => entry.slot === 'tree.row-height');
        assert.ok(finding !== undefined, 'the finding names the slot whose expectation moved');
        assert.equal(finding.code, 'E_TOKEN_MISMATCH', 'the finding is a value mismatch');
        assert.equal(finding.expect, '47px', 'the expectation is the changed table value');
        assert.equal(finding.actual, '48px', 'the reading is the sealed device value');

        console.log('# T-01 DoD 3 changed table: ' + factsOf(finding));
    } finally {
        rmSync(dir, { recursive: true, force: true });
    }
});
