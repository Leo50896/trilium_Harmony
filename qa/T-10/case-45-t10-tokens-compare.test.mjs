// T-10 DoD item 4 -- the eleven measured numbers in `measure.json` against the token table as it is
// on disk right now, recorded twice in one load, with no `gate` key and no non-whitelisted raw line.
//
// What this proves, in one line: every value the device published equals what
// `compatibility/spec/tokens.json` demands today, run 1 and run 2 agree slot for slot, the seal has
// no `gate` key, and its `raw` array holds the 35 whitelisted `[MEASURE]` lines and nothing else.
//
// Traceability: `T-10` DoD item 4 of `docs/tasks/tasks.md` --
//   "用例把读数与当前 `tokens.json` 逐条比；在 `mkdtemp` 的表上改一个期望值 → 红并打印槽位、期望、实测。"
// and DoD item 2's "`raw` 是**行数组**，`raw_file` 可选，**无 `gate` 键**", and DoD item 3's closed
// whitelist. M0 DoD 4 is the milestone item this backs.
//
// The comparison here is written from `docs/design/api/tokens-spec.md` and is deliberately NOT a
// call into `compatibility/measure/judge.mjs`: the engineer's own case already drives the judge, and
// a second reader that reuses the judge would pass for the same reason the judge does. The rules are
// the contract's, restated: a length is compared after `unit` first, then `Number()`, then rounding;
// a colour is normalised to `rgb(r,g,b)` and compared as that string; an `absent` guard is green only
// when its `reason` is the one the table names.
//
// Nothing here touches a device, starts a build, or goes to the network (qa/gaps.md G6).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { copyFileSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, '..', '..');

/** The sealed measurement, and the table it is judged against, both relative to the repository. */
const MEASURE_REL = 'docs/evidence/M0/measure.json';
const TOKENS_REL = 'compatibility/spec/tokens.json';

/** The whitelist's one family for this file, and the three families that never enter it. */
const WHITELIST_PREFIX = '[MEASURE] ';
const NEVER_IN_EVIDENCE = ['[MEASURE-DIAG]', '[MEASURE-TOKENS]', '[MEASURE-ERROR]'];

/** One load is measured twice, and one set is 13 slots + 4 checks per pass + 1 summary line. */
const TOKENS_PER_PASS = 13;
const CHECKS_PER_PASS = 4;
const ONE_SET = 2 * (TOKENS_PER_PASS + CHECKS_PER_PASS) + 1;

function readJson(relativePath) {
    const path = resolve(repoRoot, relativePath);
    assert.equal(existsSync(path), true, relativePath + ' has to be readable at ' + path);
    return JSON.parse(readFileSync(path, 'utf8'));
}

/** `#rrggbb`, `rgb(r, g, b)` and `rgba(...)` all come out as one `rgb(r,g,b)` string. */
function rgbOf(raw) {
    const text = String(raw === undefined || raw === null ? '' : raw).replace(/\s+/g, '');
    const hex = /^#([0-9a-f]{6})$/i.exec(text);
    if (hex !== null) {
        const value = Number.parseInt(hex[1], 16);
        return 'rgb(' + ((value >> 16) & 0xff) + ',' + ((value >> 8) & 0xff) + ',' + (value & 0xff) + ')';
    }
    const fn = /^rgba?\(([^)]*)\)$/i.exec(text);
    if (fn !== null) {
        const parts = fn[1].split(',');
        if (parts.length >= 3) {
            return 'rgb(' + parts[0] + ',' + parts[1] + ',' + parts[2] + ')';
        }
    }
    return text;
}

/** A length as a number: the unit goes first, then `Number()`. `Number('48px')` is `NaN`. */
function numberOf(raw) {
    const text = String(raw === undefined || raw === null ? '' : raw).trim();
    return Number(text.endsWith('px') ? text.slice(0, text.length - 2) : text);
}

/**
 * Compares the recorded slots with the table and returns `{ rows, findings }`.
 *
 * A row carries the three facts the DoD asks a red run to print -- the slot, the expectation, the
 * reading -- so a reader needs no debugger and no second file. `findings` is those rows that did not
 * hold, plus the ones the seal got wrong about itself.
 */
function compareSlots(measure, tokens) {
    const rows = [];
    const findings = [];
    const slots = measure === null || typeof measure !== 'object' || measure.slots === undefined
        || measure.slots === null ? {} : measure.slots;

    for (const token of tokens) {
        const spec = token.measure === undefined ? {} : token.measure;
        const expect = spec.expect === undefined ? 'equals' : spec.expect;
        const tolerance = spec.tolerancePx === undefined ? 0 : spec.tolerancePx;
        const recorded = slots[token.name];

        if (expect === 'absent') {
            // A guard slot is a state, not a number: green means "this element is not on the page,
            // for the reason the table gives" (PRD v4 C-1).
            const wanted = 'state=absent reason=' + (spec.reason === undefined ? '' : spec.reason);
            const actual = recorded === undefined ? '(no slot)' : String(recorded.value);
            const ok = actual === wanted;
            rows.push({ slot: token.name, expect: wanted, actual: actual, ok: ok });
            if (!ok) {
                findings.push({ code: 'E_ABSENT_GUARD', slot: token.name, expect: wanted, actual: actual });
            }
            continue;
        }

        const wanted = token.value;
        const actual = recorded === undefined ? '(no slot)' : String(recorded.value);
        let ok;
        if (token.kind === 'color') {
            ok = rgbOf(actual) === rgbOf(wanted);
        } else {
            const read = numberOf(actual);
            const want = numberOf(wanted);
            ok = Number.isFinite(read) && Number.isFinite(want)
                && (expect === 'at-least'
                    ? Math.round(read) >= Math.round(want) - tolerance
                    : Math.abs(Math.round(read) - Math.round(want)) <= tolerance);
        }
        rows.push({ slot: token.name, expect: wanted, actual: actual, ok: ok });
        if (!ok) {
            findings.push({ code: 'E_TOKEN_MISMATCH', slot: token.name, expect: wanted, actual: actual });
        }
    }

    // The seal also records its own verdict per slot; a slot whose recorded `ok`/`expect` disagrees
    // with the table is a seal that was judged against a different table than this one.
    for (const row of rows) {
        const recorded = slots[row.slot];
        if (recorded === undefined) {
            continue;
        }
        if (recorded.expect !== row.expect) {
            findings.push({ code: 'E_SEAL_EXPECT', slot: row.slot, expect: row.expect,
                actual: String(recorded.expect) });
        }
        if (recorded.ok !== row.ok) {
            findings.push({ code: 'E_SEAL_VERDICT', slot: row.slot, expect: String(row.ok),
                actual: String(recorded.ok) });
        }
    }

    return { rows: rows, findings: findings };
}

/** The rows and findings as one block a reader can act on without opening anything else. */
function report(rows, findings) {
    const lines = ['slot                          expect                            actual                            result'];
    for (const row of rows) {
        lines.push(String(row.slot).padEnd(30) + String(row.expect).padEnd(34)
            + String(row.actual).padEnd(34) + (row.ok ? 'ok' : 'MISMATCH'));
    }
    for (const finding of findings) {
        lines.push(finding.code + ' slot=' + finding.slot + ' expect=' + finding.expect
            + ' actual=' + finding.actual);
    }
    return lines.join('\n');
}

/** One `[MEASURE]` line split into its `k=v` fields, at each token's FIRST `=` (contract's rule). */
function fieldsOf(line) {
    const fields = {};
    const at = line.indexOf(WHITELIST_PREFIX);
    const body = at < 0 ? line : line.substring(at + WHITELIST_PREFIX.length);
    for (const token of body.split(/\s+/)) {
        if (token === '') {
            continue;
        }
        const split = token.indexOf('=');
        if (split > 0) {
            fields[token.substring(0, split)] = token.substring(split + 1);
        } else if (split < 0) {
            fields[token] = '';
        }
    }
    return fields;
}

/** `raw` grouped by `run=`, each group as `{ slots, checks, summary }`. */
function byRun(raw) {
    const runs = new Map();
    for (const line of raw) {
        const fields = fieldsOf(line);
        const number = Number(fields.run);
        if (!Number.isFinite(number)) {
            continue;
        }
        if (!runs.has(number)) {
            runs.set(number, { run: number, slots: {}, checks: 0, summary: null });
        }
        const run = runs.get(number);
        if (typeof fields.slot === 'string') {
            run.slots[fields.slot] = fields.value !== undefined
                ? String(fields.value)
                : 'state=' + String(fields.state) + (fields.reason === undefined ? '' : ' reason=' + fields.reason);
        } else if (typeof fields.check === 'string') {
            run.checks++;
        } else if (Object.hasOwn(fields, 'summary')) {
            run.summary = fields;
        }
    }
    return [...runs.values()].sort((left, right) => left.run - right.run);
}

// ---------------------------------------------------------------------------
// the eleven numbers, the two guards, and the two passes
// ---------------------------------------------------------------------------

test('T-10 DoD 4: every recorded reading matches the current tokens.json, slot by slot', () => {
    const measure = readJson(MEASURE_REL);
    const table = readJson(TOKENS_REL);
    assert.equal(table.schema, 1, 'the table this case judges against is schema 1 (tokens-spec.md §Rules)');

    const tokens = table.tokens;
    const lengths = tokens.filter((token) => (token.measure === undefined ? 'equals' : token.measure.expect) !== 'absent');
    assert.equal(lengths.length, 11, 'the table defines eleven measurable slots, it defines ' + lengths.length);
    assert.equal(tokens.length, TOKENS_PER_PASS, 'the table defines thirteen slots in total (eleven values, '
        + 'two absent guards), it defines ' + tokens.length);

    assert.deepEqual(Object.keys(measure.slots).sort(), tokens.map((token) => token.name).sort(),
        'the seal has one slot per token and no slot the table does not define');

    const { rows, findings } = compareSlots(measure, tokens);
    assert.deepEqual(findings, [], 'the sealed readings are not the current table:\n' + report(rows, findings));
    assert.equal(rows.length, tokens.length, 'the comparison has one row per token');
});

test('T-10 DoD 4: the two passes of one load agree slot for slot', () => {
    const measure = readJson(MEASURE_REL);
    const raw = measure.raw;
    const runs = byRun(raw);
    assert.deepEqual(runs.map((run) => run.run), [1, 2],
        'one load is measured twice (host-events.md §Format); the seal has run(s) '
        + JSON.stringify(runs.map((run) => run.run)));

    const [first, second] = runs;
    const names = new Set([...Object.keys(first.slots), ...Object.keys(second.slots)]);
    const differing = [];
    for (const name of [...names].sort()) {
        if (first.slots[name] !== second.slots[name]) {
            differing.push({ slot: name, expect: String(first.slots[name]), actual: String(second.slots[name]) });
        }
    }
    assert.deepEqual(differing, [], 'run 1 and run 2 disagree; the page moved between the passes:\n'
        + report([], differing.map((entry) => ({ ...entry, code: 'E_RUNS_DIFFER' }))));

    assert.equal(measure.runs_identical, true,
        'the seal records runs_identical, and it says ' + JSON.stringify(measure.runs_identical));

    // The recorded slot and its raw line are the same reading: a slot edited by hand shows here.
    for (const token of readJson(TOKENS_REL).tokens) {
        const recorded = measure.slots[token.name];
        const fromLines = second.slots[token.name];
        assert.equal(String(recorded.value), String(fromLines),
            'measure.json recorded ' + token.name + '=' + recorded.value + ', the sealed lines say '
            + fromLines);
    }
});

// ---------------------------------------------------------------------------
// no gate, and the closed whitelist
// ---------------------------------------------------------------------------

test('T-10 DoD 2: measure.json has no gate key, and raw is the whitelisted lines only', () => {
    const measure = readJson(MEASURE_REL);

    // `gate` lives in the app's private page-report.json only (host-events.md v8 §Format). The PC
    // cannot read that file, so evidence carrying a `gate` would be evidence of a channel that does
    // not exist.
    assert.equal(Object.hasOwn(measure, 'gate'), false,
        'measure.json must have no `gate` key - it lives in the private page-report.json only');
    const nested = [];
    for (const [key, value] of Object.entries(measure)) {
        if (value !== null && typeof value === 'object' && !Array.isArray(value)
            && Object.hasOwn(value, 'gate')) {
            nested.push('measure.json.' + key + '.gate');
        }
    }
    for (const slot of Object.values(measure.slots)) {
        if (slot !== null && typeof slot === 'object' && Object.hasOwn(slot, 'gate')) {
            nested.push('a slot carries gate');
        }
    }
    assert.deepEqual([...new Set(nested)], [], 'no nested object carries a `gate` key either');

    assert.ok(Array.isArray(measure.raw), 'raw is a line array, not a path (CRD 0006)');
    const offenders = [];
    measure.raw.forEach((line, index) => {
        assert.equal(typeof line, 'string', 'raw[' + index + '] is a line of text');
        assert.equal(line.includes('\n'), false, 'raw is split into lines, one per element');
        if (!line.startsWith(WHITELIST_PREFIX)) {
            offenders.push('line ' + (index + 1) + ': not a [MEASURE] line: ' + line.slice(0, 120));
        }
        for (const family of NEVER_IN_EVIDENCE) {
            if (line.includes(family)) {
                offenders.push('line ' + (index + 1) + ': carries ' + family);
            }
        }
    });
    assert.deepEqual(offenders, [], 'raw holds lines outside the closed whitelist:\n  '
        + offenders.join('\n  '));

    // One set of 35 lines: two passes of thirteen slots and four checks, then one summary.
    assert.equal(measure.raw.length, ONE_SET, 'one load writes one set of ' + ONE_SET + ' [MEASURE] '
        + 'lines (host-events.md §Data and consistency); the seal holds ' + measure.raw.length);
    const runs = byRun(measure.raw);
    for (const run of runs) {
        assert.equal(Object.keys(run.slots).length, TOKENS_PER_PASS,
            'run ' + run.run + ' carries one line per slot (' + TOKENS_PER_PASS + '), it carries '
            + Object.keys(run.slots).length);
        assert.equal(run.checks, CHECKS_PER_PASS,
            'run ' + run.run + ' carries ' + CHECKS_PER_PASS + ' check lines, it carries ' + run.checks);
    }
    assert.equal(runs.filter((run) => run.summary !== null).length, 1,
        'exactly one summary line closes the set');
});

// ---------------------------------------------------------------------------
// the negative half: one changed expectation in a temporary table has to be red
// ---------------------------------------------------------------------------

test('T-10 DoD 4: one changed expectation in a temporary table is red, naming slot, expect, actual', () => {
    const measure = readJson(MEASURE_REL);
    const table = readJson(TOKENS_REL);

    // The token to move is one judged by equality on a length, so the change is a difference and not
    // a tolerance question. Its new expectation is computed FROM the recorded reading, so no number
    // of the v1 table is written into this case (tokens-spec.md §Rules).
    const index = table.tokens.findIndex((token) => token.kind === 'length'
        && (token.measure === undefined || token.measure.expect === undefined
            || token.measure.expect === 'equals'));
    assert.notEqual(index, -1, 'the table has at least one length token judged by equality');
    const token = table.tokens[index];
    const reading = String(measure.slots[token.name].value);
    const moved = numberOf(reading) + 10;
    assert.notEqual(moved, numberOf(token.value),
        'the case needs a value that really differs from the table');
    const expectation = moved + 'px';
    token.value = expectation;

    // The temporary table is a real file on disk, not an object in memory: a reader restores it, and
    // a comparison that only ever sees a JS object would not prove the file is what is read.
    const sandbox = mkdtempSync(join(tmpdir(), 't10-tokens-'));
    try {
        const tablePath = join(sandbox, 'tokens.json');
        copyFileSync(resolve(repoRoot, TOKENS_REL), tablePath);
        writeFileSync(tablePath, JSON.stringify(table, null, 2) + '\n', 'utf8');
        const changed = JSON.parse(readFileSync(tablePath, 'utf8'));

        const { rows, findings } = compareSlots(measure, changed.tokens);
        const text = report(rows, findings);
        assert.ok(findings.length > 0, 'moving ' + token.name + '\'s expectation has to be red:\n' + text);

        const hit = findings.find((finding) => finding.slot === token.name);
        assert.ok(hit !== undefined, 'the red names the slot that moved (' + token.name + '):\n' + text);
        assert.equal(hit.expect, expectation, 'the red carries the NEW expectation:\n' + text);
        assert.equal(hit.actual, reading, 'the red carries the measured value:\n' + text);

        // All three facts on one line, which is the whole point of the red.
        for (const fact of [token.name, expectation, reading]) {
            assert.ok(text.includes(fact), 'the red report prints ' + fact + ':\n' + text);
        }
    } finally {
        rmSync(sandbox, { recursive: true, force: true });
    }
});
