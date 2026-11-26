// Task: T-02 — token module (paired: A writes the unit tests, B writes the product code).
// Traceability: M0 plan case `C-12` -> T-02 DoD item 2 ("each of the eight bad-table classes in ADR 0007
//   §5 throws TokenSchemaError: err.name verbatim, err.message === err.findings.join('; '), and the
//   order is (root) first, then schema -> unit -> tokens inside the root, then the tokens array order,
//   then classes 1 -> 8 inside one token").
// Expectation source: docs/decisions/adr/0007-tokens-module-interface.md v5, section 5 (the eight
//   classes, the finding text `tokens: <name> <field>: <reason>`, and the frozen order).
// It proves: every one of the eight classes is rejected — not just the first one the parser trips over —
//   with the frozen finding shape, and that one throw carries all findings in the frozen order.
//
// The bad tables are built by mutating one field of a token that is otherwise valid; the first test pins
// that baseline as valid, so a red below cannot come from a shape this case got wrong by accident.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { validateTokens } from '../../compatibility/build/tokens.mjs';

// ADR 0007 §5: every finding's full text is `tokens: <name> <field>: <reason>`.
const FIELDS = ['measure.reason', 'measure', 'cssVar', 'schema', 'unit', 'tokens', 'name', 'kind', 'value', 'note'];
const FINDING_PATTERN = new RegExp('^tokens: (.+?) (' + FIELDS.join('|') + '): (.+)$');

function token(overrides = {}) {
    return Object.assign(
        {
            name: 'tree.row-height',
            cssVar: '--tn-tree-row-height',
            value: '48px',
            kind: 'length',
            measure: { selector: 'body.mobile .tn-tree-row', property: 'min-height', expect: 'equals' },
            note: '树行高度',
        },
        overrides,
    );
}

function table(tokens, root = {}) {
    return Object.assign({ schema: 1, unit: 'css-px', tokens }, root);
}

function capture(fn) {
    try {
        fn();
    } catch (err) {
        return err;
    }
    return undefined;
}

function schemaError(raw, label) {
    const err = capture(() => validateTokens(raw));
    assert.ok(err !== undefined,
        label + ': validateTokens accepted this table. ADR 0007 §5 makes it an error, and a build that ' +
            'accepts it ships a wrong token table silently.');
    assert.ok(err instanceof Error, label + ': the throw must be an Error instance');
    assert.equal(err.name, 'TokenSchemaError',
        label + ': err.name must be TokenSchemaError verbatim (ADR 0007 §5)');
    assert.ok(Array.isArray(err.findings), label + ': err.findings must be an array');
    assert.ok(err.findings.length > 0, label + ': err.findings must hold at least one finding');
    for (const finding of err.findings) {
        assert.equal(typeof finding, 'string', label + ': every finding is a string');
        assert.equal(finding.includes('\n'), false, label + ': every finding is single-line: ' + finding);
    }
    assert.equal(err.message, err.findings.join('; '),
        label + ': err.message must be exactly err.findings.join("; ") (ADR 0007 §5)');
    return err;
}

/** Findings as [name, field] pairs, asserting the frozen text shape on the way through. */
function pairs(err, label) {
    return err.findings.map((finding) => {
        const match = FINDING_PATTERN.exec(finding);
        assert.ok(match,
            label + ': every finding reads `tokens: <name> <field>: <reason>` (ADR 0007 §5). Got: ' + finding);
        assert.ok(match[3].trim().length > 0, label + ': the reason after the colon must not be empty: ' + finding);
        return [match[1], match[2]];
    });
}

function hasPair(err, name, field, label) {
    const found = pairs(err, label);
    assert.ok(
        found.some((pair) => pair[0] === name && pair[1] === field),
        label + ': expected a finding for `' + name + '` on field `' + field + '`; got ' +
            JSON.stringify(found) + '. Findings: ' + err.message,
    );
}

test('control: the baseline table this case mutates is valid, and tokens: [] is legal', () => {
    assert.doesNotThrow(() => validateTokens(table([token()])),
        'the baseline token must be valid, otherwise every red below is this case\'s own mistake');
    assert.doesNotThrow(() => validateTokens(table([])),
        'ADR 0007 §4: an empty tokens array is legal — it is the "no tokens yet" state of the table');
});

test('class 1 (root): schema, then unit, then tokens, and the root comes first', () => {
    const notAnObject = schemaError('not-a-table', 'class 1 / top level is a string');
    assert.deepEqual(
        pairs(notAnObject, 'class 1 / top level is a string').map((pair) => pair[0]),
        pairs(notAnObject, 'class 1 / top level is a string').map(() => '(root)'),
        'every root-level finding is named `(root)` (ADR 0007 §5)',
    );

    const err = schemaError(
        table([token()], { schema: 2, unit: 'em', tokens: 'not-an-array' }),
        'class 1 / schema + unit + tokens all wrong',
    );
    assert.deepEqual(
        pairs(err, 'class 1 / schema + unit + tokens all wrong'),
        [['(root)', 'schema'], ['(root)', 'unit'], ['(root)', 'tokens']],
        'ADR 0007 §5 freezes the root order as schema -> unit -> tokens, and one throw reports all three',
    );
});

test('class 2 (name): missing, not a string, and duplicated', () => {
    const missing = schemaError(table([token({ name: undefined })]), 'class 2 / name missing');
    hasPair(missing, '(unknown)', 'name', 'class 2 / name missing');

    const notString = schemaError(table([token({ name: 42 })]), 'class 2 / name is a number');
    hasPair(notString, '(unknown)', 'name', 'class 2 / name is a number');

    const duplicated = schemaError(
        table([
            token(),
            token({ name: 'tree.row-height', cssVar: '--tn-tree-row-height-copy' }),
        ]),
        'class 2 / duplicate name',
    );
    hasPair(duplicated, 'tree.row-height', 'name', 'class 2 / duplicate name');
});

test('class 3 (cssVar): missing prefix, wrong derivation, and the -floor rule', () => {
    const noPrefix = schemaError(table([token({ cssVar: 'tn-tree-row-height' })]), 'class 3 / no --tn- prefix');
    hasPair(noPrefix, 'tree.row-height', 'cssVar', 'class 3 / no --tn- prefix');

    const mismatch = schemaError(table([token({ cssVar: '--tn-tree-row-height-2' })]), 'class 3 / wrong derivation');
    hasPair(mismatch, 'tree.row-height', 'cssVar', 'class 3 / wrong derivation');

    const equalsWithFloor = schemaError(
        table([token({ cssVar: '--tn-tree-row-height-floor' })]),
        'class 3 / equals slot ending in -floor',
    );
    hasPair(equalsWithFloor, 'tree.row-height', 'cssVar', 'class 3 / equals slot ending in -floor');

    const atLeastWithoutFloor = schemaError(
        table([
            token({
                name: 'bottombar.offset',
                cssVar: '--tn-bottombar-offset',
                value: '12px',
                measure: { selector: 'body.mobile #mobile-bottom-bar', property: 'padding-bottom', expect: 'at-least' },
            }),
        ]),
        'class 3 / at-least slot without -floor',
    );
    hasPair(atLeastWithoutFloor, 'bottombar.offset', 'cssVar', 'class 3 / at-least slot without -floor');

    const duplicatedVar = schemaError(
        table([token(), token({ name: 'tree.toggle-size', cssVar: '--tn-tree-row-height' })]),
        'class 3 / duplicate cssVar',
    );
    hasPair(duplicatedVar, 'tree.toggle-size', 'cssVar', 'class 3 / duplicate cssVar');
});

test('class 4 (kind): a kind outside length | color', () => {
    const err = schemaError(table([token({ kind: 'ratio' })]), 'class 4 / kind ratio');
    hasPair(err, 'tree.row-height', 'kind', 'class 4 / kind ratio');
});

test('class 5 (measure): missing, none of the four shapes, and via without property', () => {
    const missing = schemaError(table([token({ measure: undefined })]), 'class 5 / measure missing');
    hasPair(missing, 'tree.row-height', 'measure', 'class 5 / measure missing');

    const shapeless = schemaError(table([token({ measure: { selector: 'body.mobile' } })]), 'class 5 / no shape matches');
    hasPair(shapeless, 'tree.row-height', 'measure', 'class 5 / no shape matches');

    const viaWithoutProperty = schemaError(
        table([token({ kind: 'color', value: '#cccccc', measure: { selector: 'body.mobile', via: '--main-text-color', expect: 'equals' } })]),
        'class 5 / via without property',
    );
    hasPair(viaWithoutProperty, 'tree.row-height', 'measure', 'class 5 / via without property (ADR 0007 v2 added it)');
});

test('class 6 (measure.reason): absent without a reason, blank, bad shape, or present on a non-absent slot', () => {
    const absentToken = (measure) =>
        token({
            name: 'home.segment-row',
            cssVar: '--tn-home-segment-row',
            value: '46px',
            measure: Object.assign({ selector: 'body.mobile .tn-home-tabs', rect: 'height', expect: 'absent' }, measure),
        });

    const noReason = schemaError(table([absentToken({})]), 'class 6 / absent without reason');
    hasPair(noReason, 'home.segment-row', 'measure.reason', 'class 6 / absent without reason');

    const blankReason = schemaError(table([absentToken({ reason: '' })]), 'class 6 / absent with blank reason');
    hasPair(blankReason, 'home.segment-row', 'measure.reason', 'class 6 / absent with blank reason');

    const badShape = schemaError(table([absentToken({ reason: 'Not_At_V0_1_0' })]), 'class 6 / reason breaks ^[a-z0-9-]+$');
    hasPair(badShape, 'home.segment-row', 'measure.reason', 'class 6 / reason breaks ^[a-z0-9-]+$');

    const reasonOnEquals = schemaError(
        table([
            token({
                measure: { selector: 'body.mobile .tn-tree-row', property: 'min-height', expect: 'equals', reason: 'not-at-v0-1-0' },
            }),
        ]),
        'class 6 / reason on a non-absent slot',
    );
    hasPair(reasonOnEquals, 'tree.row-height', 'measure.reason', 'class 6 / reason on a non-absent slot');
});

test('class 7 (value): an empty value', () => {
    const err = schemaError(table([token({ value: '' })]), 'class 7 / empty value');
    hasPair(err, 'tree.row-height', 'value', 'class 7 / empty value');
});

test('class 8 (note): an empty note', () => {
    const err = schemaError(table([token({ note: '' })]), 'class 8 / empty note');
    hasPair(err, 'tree.row-height', 'note', 'class 8 / empty note');
});

test('order: root first, then the tokens array order, then classes 1 -> 8 inside a token', () => {
    // Built so each finding is unambiguous: `kind` is class 4 and `value` is class 7 on the same token
    // (so the in-token order is visible), and the root error must still come first.
    const err = schemaError(
        table(
            [
                token({ name: 'alpha.one', cssVar: '--tn-alpha-one', value: '', kind: 'ratio' }),
                token({ name: 'alpha.two', cssVar: '--tn-alpha-two', value: '1px', note: '' }),
            ],
            { schema: 2 },
        ),
        'order / root + two tokens',
    );

    assert.deepEqual(
        pairs(err, 'order / root + two tokens'),
        [
            ['(root)', 'schema'],
            ['alpha.one', 'kind'],
            ['alpha.one', 'value'],
            ['alpha.two', 'note'],
        ],
        'ADR 0007 §5: (root) first, then the tokens array order, then 1 -> 8 inside one token. One throw ' +
            'carries every finding it can see, not the first one it meets.',
    );

    assert.equal(err.findings.length, 4,
        'the count is frozen too: three field errors plus the root schema error, and no duplicate ' +
            'report of the same field');
});
