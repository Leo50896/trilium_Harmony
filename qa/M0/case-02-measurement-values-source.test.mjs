// M0 / C-02 - measurement-values-source. Milestone-level case (qa/M0).
// Traceability: PRD v4 M0 DoD 2 (the measuring command gives the exact values, not a pixel
// reverse-engineering, "and says where each value comes from") together with its Corrections C-1
// (13 slots: 11 numeric + 2 `expect: absent` guards); case C-02 of M0-plan, section 4.
//
// What this case proves, in one line: the readings sealed in `docs/evidence/M0/measure.json` are
// computed-style literals - a length as a px literal read with `getComputedStyle`, a colour as
// `rgb(...)`, a box side as the bare number `getBoundingClientRect()` returns - rounded to whole
// px, and NOT the accessibility rectangles `uitest dumpLayout` prints; and every one of the 13
// slots records its own source (the selector plus the CSS property or the rect side it reads) in
// `compatibility/spec/tokens.json`, the table `tokens-spec.md` v8 publishes row by row.
//
// The half only a person can judge: that each recorded selector/property pair is the element and
// the property a human would really point at on the emulator. Look at section "v1 的 token 表" of
// `docs/design/api/tokens-spec.md` (13 rows: selector + property) beside the `slots` block of
// `docs/evidence/M0/measure.json` and the `[MEASURE]` lines of `docs/evidence/M0/measure-raw.txt`;
// a green run of this file prints the same 13 statements so the comparison is one screen.
// That spec lives in this job's docs home, outside the repository and gone when the job ends, so
// this case pins the in-repo half only - the same source statement, in the data file that ships.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, '..', '..');

const TOKENS_FILE = 'compatibility/spec/tokens.json';
const EVIDENCE_FILE = 'docs/evidence/M0/measure.json';

const repoPath = (relative) => join(repoRoot, relative);
const repoText = (relative) => readFileSync(repoPath(relative), 'utf8');

const tokensJson = JSON.parse(repoText(TOKENS_FILE));
const evidence = JSON.parse(repoText(EVIDENCE_FILE));
const tokens = tokensJson.tokens;

// The `[MEASURE]` family of host-events.md v9, line by line. A slot line and a check line do not
// carry the same fields, and the second run closes with one summary line; each shape is its own
// regex so a change in one of them cannot hide inside a looser pattern.
const SLOT_LINE = /^\[MEASURE\] v=(\d+) run=(\d+) page=(\S+) slot=(\S+) (?:value=(\S+) unit=(\S+)|state=(\S+) reason=(\S+))$/;
const CHECK_LINE = /^\[MEASURE\] v=(\d+) run=(\d+) check=(\S+) ok=(true|false) detail=(\S+)$/;
const SUMMARY_LINE = /^\[MEASURE\] v=(\d+) run=(\d+) page=(\S+) summary slots=(\S+) absent=(\d+) paged=(\d+) ms=(\d+)$/;

/** Every raw line of the sealed evidence, tagged with the shape it matched. */
const rawLines = evidence.raw.map((line) => {
    const slot = SLOT_LINE.exec(line);
    if (slot !== null) {
        return {
            line,
            kind: 'slot',
            run: slot[2],
            slot: slot[4],
            value: slot[5],
            unit: slot[6],
            state: slot[7],
            reason: slot[8],
        };
    }
    const check = CHECK_LINE.exec(line);
    if (check !== null) return { line, kind: 'check', run: check[2], check: check[3], ok: check[4], detail: check[5] };
    const summary = SUMMARY_LINE.exec(line);
    if (summary !== null) return { line, kind: 'summary', run: summary[2], slots: summary[4], absent: Number(summary[5]) };
    return { line, kind: 'unknown' };
});

const valueLinesOfFirstRun = rawLines.filter((entry) => entry.kind === 'slot' && entry.run === '1' && entry.value !== undefined);
const stateLinesOfFirstRun = rawLines.filter((entry) => entry.kind === 'slot' && entry.run === '1' && entry.state !== undefined);

/** What a `length` reads like when the value came out of getComputedStyle. */
const PX_PROPERTY = /^\d+(?:\.\d+)?px$/;
/** What a `rect` side reads like: the bare number getBoundingClientRect() returns. */
const BARE_NUMBER = /^\d+(?:\.\d+)?$/;
/** What a colour reads like after the normalisation tokens-spec.md writes down: rgb(r,g,b). */
const RGB = /^rgb\(\d+,\d+,\d+\)$/;

test('C-02: the token table states, for each of the 13 slots, where its value is read from', () => {
    assert.equal(tokensJson.schema, 1, 'the token table is not `schema: 1`');
    assert.equal(tokensJson.unit, 'css-px', 'the table default unit is not `css-px`');
    assert.equal(tokens.length, 13, 'M0 DoD 2 with Corrections C-1 covers 13 slots, the table holds ' + tokens.length);

    const names = tokens.map((token) => token.name);
    assert.equal(new Set(names).size, names.length, 'two slots share a name: ' + JSON.stringify(names));

    const absent = tokens.filter((token) => token.measure?.expect === 'absent');
    assert.equal(
        absent.length,
        2,
        'Corrections C-1 says 11 numeric slots plus 2 `expect: absent` guards; the table has ' + absent.length + ' guards'
    );

    const problems = [];
    for (const token of tokens) {
        const measure = token.measure ?? {};
        if (typeof measure.selector !== 'string' || measure.selector.trim() === '') {
            problems.push(token.name + ': no `measure.selector` - the value has no stated source');
        }
        const sides = ['property', 'rect'].filter((key) => typeof measure[key] === 'string' && measure[key].trim() !== '');
        if (sides.length !== 1) {
            problems.push(
                token.name + ': `measure` names ' + sides.length + ' of `property` / `rect` (' + JSON.stringify(sides) +
                    '); a slot reads exactly one side'
            );
        }
        if (typeof measure.expect !== 'string' || !['equals', 'at-least', 'absent'].includes(measure.expect)) {
            problems.push(token.name + ': `measure.expect` is ' + JSON.stringify(measure.expect));
        }
        if (measure.expect === 'absent' && !/^[a-z0-9-]+$/.test(String(measure.reason ?? ''))) {
            problems.push(token.name + ': an `absent` guard must carry a `reason` matching ^[a-z0-9-]+$');
        }
        if (typeof token.note !== 'string' || token.note.trim() === '') {
            problems.push(token.name + ': no `note` - tokens-spec.md makes it required');
        }
        if (!['length', 'color'].includes(token.kind)) {
            problems.push(token.name + ': `kind` is ' + JSON.stringify(token.kind));
        }
    }
    assert.deepEqual(problems, [], 'the slot sources are not all stated:\n  ' + problems.join('\n  '));

    // The same 13 statements, printed once, so a reader of a green run can see where each value
    // comes from without opening the table.
    const summary = tokens.map((token) => {
        const measure = token.measure;
        const readFrom = measure.rect !== undefined ? 'rect.' + measure.rect : 'property ' + measure.property;
        return '  ' + token.name.padEnd(24) + measure.selector + ' -> ' + readFrom + ' (' + measure.expect + ')';
    });
    console.log('C-02: 13 slots and the source each one states:\n' + summary.join('\n'));
});

test('C-02: the evidence has one reading per slot, and only the numeric slots carry a value', () => {
    const unparsable = rawLines.filter((entry) => entry.kind === 'unknown').map((entry) => entry.line);
    assert.deepEqual(unparsable, [], 'raw lines outside the [MEASURE] family shapes this case knows:\n  ' + unparsable.join('\n  '));

    const slotNames = Object.keys(evidence.slots ?? {});
    assert.deepEqual(
        [...slotNames].sort(),
        tokens.map((token) => token.name).sort(),
        'the sealed evidence and the token table do not cover the same 13 slots'
    );

    const numeric = tokens.filter((token) => token.measure.expect !== 'absent');
    assert.equal(numeric.length, 11, '11 numeric slots expected, the table has ' + numeric.length);
    assert.equal(
        valueLinesOfFirstRun.length,
        11,
        'run=1 carries ' + valueLinesOfFirstRun.length + ' `value=` lines; M0 DoD 2 with C-1 expects 11'
    );
    assert.equal(
        stateLinesOfFirstRun.length,
        2,
        'run=1 carries ' + stateLinesOfFirstRun.length + ' `state=` lines; C-1 expects 2 (the absent guards)'
    );

    const summaries = rawLines.filter((entry) => entry.kind === 'summary');
    assert.equal(summaries.length, 1, 'the evidence carries ' + summaries.length + ' `summary` lines; one session is one summary');
    assert.equal(summaries[0].slots, '13/13', 'the summary line counts ' + summaries[0].slots + ' slots');
    assert.equal(summaries[0].absent, 2, 'the summary line counts ' + summaries[0].absent + ' absent guards');

    // A slot with `expect: absent` never publishes a value - it publishes a state.
    const stateSlots = stateLinesOfFirstRun.map((entry) => entry.slot);
    for (const token of tokens.filter((candidate) => candidate.measure.expect === 'absent')) {
        assert.ok(stateSlots.includes(token.name), token.name + ' has `expect: absent` but run=1 published no `state=` line for it');
        assert.ok(
            !valueLinesOfFirstRun.some((entry) => entry.slot === token.name),
            token.name + ' has `expect: absent` but run=1 published a `value=` line for it'
        );
    }
});

test('C-02: each value is a computed-style literal, not a layout dump', () => {
    const problems = [];
    for (const token of tokens.filter((candidate) => candidate.measure.expect !== 'absent')) {
        const reading = valueLinesOfFirstRun.find((entry) => entry.slot === token.name);
        if (reading === undefined) {
            problems.push(token.name + ': no `value=` line in run=1');
            continue;
        }
        const value = reading.value;
        const measure = token.measure;
        const isColor = token.kind === 'color';
        const isRect = measure.rect !== undefined;
        const expectedUnit = isColor ? 'rgb' : 'css-px';
        if (reading.unit !== expectedUnit) {
            problems.push(token.name + ': published unit=' + reading.unit + ', but kind ' + token.kind + ' reads as ' + expectedUnit);
        }

        // The shape is the whole point of the item: a layout dump prints an accessibility rectangle
        // (`[0,0][720,1280]`), a computed style prints the CSS value itself.
        const shape = isColor ? RGB : isRect ? BARE_NUMBER : PX_PROPERTY;
        if (!shape.test(value)) {
            problems.push(
                token.name + ': value=' + value + ' is not ' +
                    (isColor ? 'the rgb(r,g,b) shape' : isRect ? 'the bare number a rect side returns' : 'a px literal') +
                    '; the table reads it from ' + measure.selector + ' -> ' + (isRect ? 'rect.' + measure.rect : measure.property)
            );
        }
        if (!isColor && /[[\]]/.test(value)) {
            problems.push(token.name + ': value=' + value + ' looks like an element bound, not a computed style');
        }
        if (!isColor && !Number.isInteger(Number.parseFloat(value))) {
            problems.push(
                token.name + ': value=' + value + ' is not rounded to a whole px; tokens-spec.md normalises a reading ' +
                    'with Number() then Math.round before it is compared'
            );
        }

        // The sealed `slots` block must agree with the raw line it was built from, and must be
        // judged against the table row that documents it.
        const slot = evidence.slots[token.name];
        if (slot.value !== value) {
            problems.push(token.name + ': slots.value=' + slot.value + ' disagrees with the raw line value=' + value);
        }
        if (slot.expect !== token.value) {
            problems.push(token.name + ': slots.expect=' + slot.expect + ' is not the table value ' + token.value);
        }
        if (slot.ok !== true) {
            problems.push(token.name + ': slots.ok is ' + JSON.stringify(slot.ok) + ', not true');
        }
    }
    assert.deepEqual(problems, [], 'a reading is not a computed-style value from the row that documents it:\n  ' + problems.join('\n  '));
});

test('C-02: an absent guard publishes its reason, and no slot publishes a selector', () => {
    const problems = [];
    for (const token of tokens.filter((candidate) => candidate.measure.expect === 'absent')) {
        const reading = stateLinesOfFirstRun.find((entry) => entry.slot === token.name);
        if (reading === undefined) {
            problems.push(token.name + ': no `state=` line in run=1');
            continue;
        }
        if (reading.reason !== token.measure.reason) {
            problems.push(
                token.name + ': the guard published reason=' + reading.reason + ' but the table says reason=' +
                    token.measure.reason
            );
        }
        const slot = evidence.slots[token.name];
        const expected = 'state=absent reason=' + token.measure.reason;
        if (slot.expect !== expected) {
            problems.push(token.name + ': slots.expect=' + slot.expect + ' is not ' + expected);
        }
    }
    // tokens-spec.md: a guard line never prints `selector=`; the wire format has no such field, and
    // a `selector=` on a line would leak the page structure into the evidence.
    const withSelector = rawLines.filter((entry) => /(^|\s)selector=/.test(entry.line)).map((entry) => entry.line);
    assert.deepEqual(withSelector, [], 'a [MEASURE] line publishes `selector=`: ' + withSelector.join('\n  '));
    assert.deepEqual(problems, [], 'an absent guard is not published as the table states it:\n  ' + problems.join('\n  '));
});
