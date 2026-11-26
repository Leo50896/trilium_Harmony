// Task: T-02 — token module (paired: A writes the unit tests, B writes the product code).
// Traceability: M0 plan case `C-11` -> T-02 DoD item 1 ("only those five names are exported, no
//   `default`, no `TokenSchemaError`; arity, order and optionality exactly as written") and DoD item 3
//   ("the guard expression is `Array.isArray(tokens?.tokens)` and `typeof (tokens?.tokens)`; `null` /
//   `undefined` print `undefined`").
// Expectation source: docs/decisions/adr/0007-tokens-module-interface.md v5, sections 2 (export names),
//   3 (signatures) and 5 (the one guard, with the message text frozen verbatim).
// It proves: the module's export surface is exactly the five frozen names with the frozen arity, the
//   schema version is the literal 1, and a missing token array comes back as a `TokenSchemaError` whose
//   message says `undefined` — never as a bare `TypeError` and never as the word `object`.
//
// Scope, said out loud because the M0 plan says it more broadly than the ADR does: ADR 0007 §5 freezes
// the `实际 <typeof>` wording for the *guard* of `tokenCss` / `findToken` only. For `validateTokens` the
// document freezes the error's shape (name, findings, `message === findings.join('; ')`) and, in class 1,
// the `(root)` field names — not the prose. The last test below therefore asserts exactly that much and
// no more; asking `validateTokens` for `实际 undefined` would be testing the plan, not the contract.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as tokenModule from '../../compatibility/build/tokens.mjs';

// ADR 0007 v5 section 2. Sorted, because the key order of an ES module namespace object is not part of
// the contract — the set of names is.
const EXPORTED_NAMES = ['TOKEN_SCHEMA_VERSION', 'findToken', 'readTokens', 'tokenCss', 'validateTokens'];

// ADR 0007 v5 section 5, the frozen guard message. The trailing token is `typeof (tokens?.tokens)`.
const GUARD_PREFIX = 'tokens: (root) tokens: 期望数组，实际 ';

function capture(fn) {
    try {
        fn();
    } catch (err) {
        return err;
    }
    return undefined;
}

test('exports: exactly the five frozen names, no default, no TokenSchemaError', () => {
    assert.deepEqual(
        Object.keys(tokenModule).sort(),
        [...EXPORTED_NAMES].sort(),
        'ADR 0007 §2 freezes the export list: one name more or one name less is a merge clash, not a ' +
            'style question. `default` and `TokenSchemaError` must not be exported at all.',
    );
    assert.equal('default' in tokenModule, false,
        'no default export (ADR 0007 §2): `import tokens from ...` must not resolve');
    assert.equal('TokenSchemaError' in tokenModule, false,
        '`TokenSchemaError` is the thrown error\'s `name`, never an exported binding (ADR 0007 §2), so ' +
            'copying the class into another module stays impossible');
});

test('exports: the schema version is the number 1', () => {
    assert.equal(typeof tokenModule.TOKEN_SCHEMA_VERSION, 'number',
        'ADR 0007 §2 types TOKEN_SCHEMA_VERSION as a number');
    assert.equal(tokenModule.TOKEN_SCHEMA_VERSION, 1,
        'ADR 0007 §2: the value is always 1 — it is the gate every reader checks first');
});

test('exports: arity matches the frozen signatures', () => {
    // `.length` counts the parameters before the first default or rest parameter, so it is exactly the
    // "does this function take an options object / a callback" question ADR 0007 §3 answers.
    assert.equal(typeof tokenModule.readTokens, 'function');
    assert.equal(typeof tokenModule.validateTokens, 'function');
    assert.equal(typeof tokenModule.tokenCss, 'function');
    assert.equal(typeof tokenModule.findToken, 'function');

    assert.equal(tokenModule.readTokens.length, 1,
        'readTokens(filePath) takes one parameter and no options object (ADR 0007 §3)');
    assert.equal(tokenModule.validateTokens.length, 1,
        'validateTokens(raw) takes one parameter (ADR 0007 §3)');
    assert.equal(tokenModule.tokenCss.length, 1,
        'tokenCss(tokens) takes one parameter (ADR 0007 §3)');
    assert.equal(tokenModule.findToken.length, 2,
        'findToken(tokens, name) takes two parameters, in that order (ADR 0007 §3)');
});

test('guard: tokenCss and findToken report a missing token array as a TokenSchemaError saying undefined', () => {
    const calls = [
        ['tokenCss(null)', () => tokenModule.tokenCss(null)],
        ['tokenCss(undefined)', () => tokenModule.tokenCss(undefined)],
        ['tokenCss({})', () => tokenModule.tokenCss({})],
        ['findToken(null, "tree.row-height")', () => tokenModule.findToken(null, 'tree.row-height')],
        ['findToken(undefined, "tree.row-height")', () => tokenModule.findToken(undefined, 'tree.row-height')],
        ['findToken({}, "tree.row-height")', () => tokenModule.findToken({}, 'tree.row-height')],
    ];

    for (const [label, call] of calls) {
        const err = capture(call);
        assert.ok(err !== undefined,
            label + ' must throw: the guard is the only check these two functions do (ADR 0007 §5)');
        assert.ok(err instanceof Error,
            label + ' must throw an Error, not return an error object (ADR 0007 §5): got ' +
                Object.prototype.toString.call(err));
        assert.equal(err instanceof TypeError, false,
            label + ' let a bare TypeError escape. ADR 0007 §5 forbids reading `tokens.tokens` before ' +
                'the guard: a TypeError carries no findings and no reader can tell it from a crash.');
        assert.equal(err.name, 'TokenSchemaError',
            label + ': the thrown error must be named TokenSchemaError (ADR 0007 §5)');
        assert.ok(Array.isArray(err.findings),
            label + ': findings must be an array of strings (ADR 0007 §5)');
        assert.equal(err.findings.length, 1,
            label + ': the guard throws exactly one finding (ADR 0007 §5), got ' +
                JSON.stringify(err.findings));
        assert.equal(err.findings[0], GUARD_PREFIX + 'undefined',
            label + ': v5 fixed this exact text — `typeof (tokens?.tokens)` prints `undefined` for a ' +
                'null, an undefined and an empty object alike');
        assert.equal(err.message, err.findings.join('; '),
            label + ': message must be findings.join("; ") (ADR 0007 §5)');
    }
});

test('guard: a non-array token array prints its own typeof, not undefined', () => {
    const err = capture(() => tokenModule.tokenCss({ tokens: 5 }));
    assert.ok(err !== undefined, 'tokenCss({ tokens: 5 }) must throw');
    assert.equal(err.name, 'TokenSchemaError');
    assert.equal(err.findings.length, 1,
        'the guard has exactly one finding to report, so a second one means more than the guard ran');
    assert.equal(err.findings[0], GUARD_PREFIX + 'number',
        'the printed type is `typeof (tokens?.tokens)`, so a number prints `number` (ADR 0007 §5)');

    const bad = capture(() => tokenModule.findToken({ tokens: 'nope' }, 'tree.row-height'));
    assert.ok(bad !== undefined, 'findToken({ tokens: "nope" }, ...) must throw');
    assert.equal(bad.findings[0], GUARD_PREFIX + 'string');
});

test('validateTokens: a null or empty input is a schema error with printable root findings', () => {
    // What the document freezes for these inputs is the *shape* of the failure, not its prose: §5 types
    // the thrown object (name / findings / message === findings.join) and class 1 says a top level that
    // is not an object, or that lacks `schema`, `unit` or `tokens`, is reported against `(root)` with
    // those field names. The exact `实际 undefined` wording of §5 belongs to the tokenCss/findToken
    // guard, which the test above covers; no version of the ADR asks validateTokens to print a typeof.
    const cases = [
        [null, ['schema', 'unit', 'tokens']],
        [undefined, ['schema', 'unit', 'tokens']],
        [{}, ['schema', 'unit', 'tokens']],
        ['not-a-table', ['schema']],
    ];
    for (const [raw, expectedFields] of cases) {
        const label = 'validateTokens(' + JSON.stringify(raw) + ')';
        const err = capture(() => tokenModule.validateTokens(raw));
        assert.ok(err !== undefined, label + ' must throw: an empty table is not a valid table');
        assert.equal(err instanceof TypeError, false,
            label + ' threw a TypeError. §5 puts `typeof (tokens?.tokens)` in front of the read for ' +
                'exactly this input, so a caller must get findings it can print, not a crash.');
        assert.equal(err.name, 'TokenSchemaError', label + ': the error must be named TokenSchemaError');
        assert.ok(Array.isArray(err.findings) && err.findings.length > 0,
            label + ': findings must be a non-empty array (ADR 0007 §5)');
        assert.equal(err.message, err.findings.join('; '),
            label + ': message must be findings.join("; ") and stay on one line');
        assert.equal(err.message.includes('\n'), false,
            label + ': the message must never span two lines (every finding is single-line)');
        for (const field of expectedFields) {
            assert.match(err.message, new RegExp('\\(root\\) ' + field + ': '),
                label + ': class 1 reports its root findings as `tokens: (root) <field>: <reason>` ' +
                    '(ADR 0007 §5), and the missing / mistyped `' + field + '` is one of them. Got: ' +
                    err.message);
        }
    }
});
