// Task: T-02 — token module (paired: A writes the unit tests, B writes the product code).
// Traceability: M0 plan case `C-14` -> T-02 DoD item 5 ("findToken returns the token it hits and
//   undefined on a miss; readTokens throws ENOENT / SyntaxError, unwrapped").
// Expectation source: docs/decisions/adr/0007-tokens-module-interface.md v5, section 3 (readTokens reads
//   and parses by itself; a missing file or a parse failure is rethrown as-is, never wrapped as a
//   TokenSchemaError — "表错" and "文件不在" are two different things) and section 4 (`name` is the key).
// It proves: a lookup answers with the table's own object and answers `undefined` on a miss without
//   throwing, and that the two file-level failures keep their native identity, while a well-formed file
//   holding a bad table still comes back as the schema error — three different failures, three different
//   errors.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { findToken, readTokens } from '../../compatibility/build/tokens.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, '..', '..');
const SPEC_PATH = resolve(repoRoot, 'compatibility/spec/tokens.json');

function capture(fn) {
    try {
        fn();
    } catch (err) {
        return err;
    }
    return undefined;
}

/** A private scratch directory; the case deletes exactly the path mktemp handed it. */
function scratch() {
    const dir = mkdtempSync(join(tmpdir(), 'qa-t02-case14-'));
    assert.ok(dir, 'mkdtempSync returned no path, so the rest of this case would point at nothing');
    return dir;
}

function isUnwrappedFileError(err, label) {
    assert.ok(err instanceof Error, label + ': expected an Error instance');
    assert.notEqual(err.name, 'TokenSchemaError',
        label + ': ADR 0007 §3 forbids wrapping a file-level failure as TokenSchemaError — the wrap sends ' +
            'the reader to the table when the table was never read');
    assert.equal(Array.isArray(err.findings), false,
        label + ': an unwrapped file error carries no findings array, so a caller can tell it apart from ' +
            'a schema error by shape alone');
}

test('findToken: every slot in the real table is found by its name', () => {
    const table = readTokens(SPEC_PATH);
    assert.ok(Array.isArray(table.tokens) && table.tokens.length > 0, 'the real table must hold tokens');

    for (const expected of table.tokens) {
        const hit = findToken(table, expected.name);
        assert.ok(hit !== undefined, 'findToken missed the slot `' + expected.name + '` that the table holds');
        assert.deepEqual(hit, expected,
            'findToken must hand back the table\'s own token for `' + expected.name + '` — same fields, ' +
                'same values, no copy that has dropped a key');
    }
});

test('findToken: a hit is deep-equal to the entry the table holds, and the miss is undefined', () => {
    const table = readTokens(SPEC_PATH);
    const hit = findToken(table, 'tree.row-height');
    assert.deepEqual(hit, table.tokens.find((token) => token.name === 'tree.row-height'));
    assert.equal(hit.name, 'tree.row-height');
    assert.equal(hit.cssVar, '--tn-tree-row-height');
    assert.equal(hit.value, '48px');

    for (const miss of ['no.such.slot', '', 'tree.row-height ', 'TREE.ROW-HEIGHT', 'tokens.length']) {
        const answer = capture(() => findToken(table, miss));
        assert.equal(answer, undefined,
            'findToken(' + JSON.stringify(miss) + ') must return undefined and not throw (ADR 0007 §3): ' +
                '"the caller does not know this slot" is the caller\'s error to report as E_UNKNOWN_SLOT, ' +
                'not an exception from the lookup');
    }
});

test('readTokens: a missing file throws ENOENT, unwrapped', () => {
    const dir = scratch();
    try {
        const missing = join(dir, 'no-such-table.json');
        const err = capture(() => readTokens(missing));
        assert.ok(err !== undefined, 'readTokens must throw for a path that does not exist');
        isUnwrappedFileError(err, 'readTokens / missing file');
        assert.equal(err.code, 'ENOENT',
            'the native ENOENT code must survive: a caller branches on it to say "the token table is not ' +
                'where the build expects it". Got: ' + err.message);
    } finally {
        rmSync(dir, { recursive: true, force: true });
    }
});

test('readTokens: malformed JSON throws SyntaxError, unwrapped', () => {
    const dir = scratch();
    try {
        const broken = join(dir, 'broken.json');
        writeFileSync(broken, '{ "schema": 1, "unit": "css-px", "tokens": [ ', 'utf8');
        const err = capture(() => readTokens(broken));
        assert.ok(err !== undefined, 'readTokens must throw for a file that is not JSON');
        isUnwrappedFileError(err, 'readTokens / malformed JSON');
        assert.ok(err instanceof SyntaxError,
            'JSON.parse\'s SyntaxError must reach the caller as a SyntaxError (ADR 0007 §3): ' + err.message);
        assert.equal(err.name, 'SyntaxError', 'and it keeps its own name');
    } finally {
        rmSync(dir, { recursive: true, force: true });
    }
});

test('readTokens: a well-formed file with a bad table is still a schema error', () => {
    // The contrast that gives the two tests above their meaning: the same entry point, three different
    // failures, and only this one is a TokenSchemaError.
    const dir = scratch();
    try {
        const bad = join(dir, 'bad-table.json');
        writeFileSync(bad, JSON.stringify({ schema: 2, unit: 'css-px', tokens: [] }), 'utf8');
        const err = capture(() => readTokens(bad));
        assert.ok(err !== undefined, 'readTokens must reject a table whose schema is not 1');
        assert.equal(err.name, 'TokenSchemaError',
            'ADR 0007 §3: readTokens is validateTokens(JSON.parse(readFileSync(...))), so a bad table comes ' +
                'back as the schema error and a caller knows the file was read');
        assert.ok(Array.isArray(err.findings) && err.findings.length > 0,
            'the schema error carries findings naming the field');
        assert.equal(err.message, err.findings.join('; '));
    } finally {
        rmSync(dir, { recursive: true, force: true });
    }
});

test('readTokens: the real table comes back whole and in file order', () => {
    const raw = JSON.parse(readFileSync(SPEC_PATH, 'utf8'));
    const table = readTokens(SPEC_PATH);
    assert.equal(table.tokens.length, raw.tokens.length,
        'no token may be dropped on the way through validation');
    assert.deepEqual(table.tokens.map((token) => token.name), raw.tokens.map((token) => token.name),
        'the tokens array keeps the file order — tokenCss and the evidence both read it in that order');
});
