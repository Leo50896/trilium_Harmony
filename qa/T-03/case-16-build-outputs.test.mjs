// Task: T-03 - the packing step: generated token CSS, the packed token table, LF normalization.
// Traceability: T-03 DoD 1 ("after a build, `rawfile/standalone/spec/tokens.json` is byte-for-byte the
//   source file") and T-03 DoD 2 ("after a build, `overlay/05-tokens.css` is the verbatim result of
//   `tokenCss(readTokens(...))`"). Contract: `docs/design/api/tokens-spec.md` v8, "Data and
//   consistency"; HLD §9.3.
// It proves: the two products this task generates really reach the tree that ships, as the same bytes
//   and the same text - not a re-serialized copy of the table and not a stylesheet someone hand-edited
//   after the generator ran.
//
// This case reads the packed tree; it does not build it. What has to be stacked before it can be green
// is a build: `node compatibility/build/build-hap.mjs` runs `build-standalone.mjs` as its first step.
// On a clean checkout that has not been built yet, this case is red - that is `qa/gaps.md` G31, a known
// red and not a new one, and the message below says which command fixes it. Building inside a test case
// is forbidden (`qa/gaps.md` G6): it takes minutes and rewrites the 105 MB bundle under whoever else is
// running.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { readTokens, tokenCss } from '../../compatibility/build/tokens.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, '..', '..');

/** The table the build reads, and the two products it makes out of it (`tokens-spec.md` v8). */
const specPath = join(repoRoot, 'compatibility', 'spec', 'tokens.json');
const packedRoot = join(repoRoot, 'entry', 'src', 'main', 'resources', 'rawfile', 'standalone');
const packedSpecPath = join(packedRoot, 'spec', 'tokens.json');
const packedCssPath = join(packedRoot, 'overlay', '05-tokens.css');

const REBUILD = 'run `node compatibility/build/build-hap.mjs` (its first step is '
    + '`build-standalone.mjs`), then re-run this case - qa/gaps.md G31';

function sha256(bytes) {
    return createHash('sha256').update(bytes).digest('hex');
}

/** Fail on the missing product naming the command, instead of on an ENOENT with no way forward. */
function requireProduct(path) {
    assert.equal(existsSync(path), true,
        'the packed tree has no ' + path + '; this is the "not built yet" red of qa/gaps.md G31 - '
        + REBUILD);
    assert.ok(statSync(path).isFile(), path + ' is not a regular file');
    assert.ok(statSync(path).size > 0, path + ' is empty, so "the bytes match" would be a sentence '
        + 'about nothing');
}

test('T-03 DoD 1: the packed token table is the source table byte for byte', () => {
    requireProduct(packedSpecPath);

    const source = readFileSync(specPath);
    const packed = readFileSync(packedSpecPath);

    // The DoD says "byte for byte", so the comparison is on the bytes and not on the parsed JSON: a
    // re-serialized copy (reordered keys, different indentation, a BOM) parses to the same table and
    // is a different file, which is exactly what `tokens-spec.md` "Data and consistency" rules out
    // ("`cpSync`, not a read/parse/write").
    assert.equal(packed.equals(source), true,
        'the packed table differs from compatibility/spec/tokens.json - source sha256 ' + sha256(source)
        + ' (' + source.length + ' bytes), packed sha256 ' + sha256(packed) + ' (' + packed.length
        + ' bytes). The host reads the packed file and the stylesheet is generated from the source '
        + 'one; two different files means two different sets of numbers');
    assert.equal(sha256(packed), sha256(source),
        'the two files must hash the same, which is the form the manifest records');

    // A copy can be byte-identical and still not be a table if the source stopped being one, and the
    // host parses this file at runtime. Cheap, and it keeps "byte-identical" from being the only
    // thing said about a file that ships.
    const parsedSource = readTokens(specPath);
    const parsedPacked = readTokens(packedSpecPath);
    assert.equal(parsedPacked.tokens.length, parsedSource.tokens.length,
        'the packed copy must be the same table tokens.mjs accepts: ' + parsedPacked.tokens.length
        + ' token(s) packed vs ' + parsedSource.tokens.length + ' in the source');

    console.log('spec/tokens.json: ' + packed.length + ' bytes, sha256 ' + sha256(packed)
        + ' - identical to the source table');
});

test('T-03 DoD 2: the packed 05-tokens.css is tokenCss(readTokens(spec)) verbatim', () => {
    requireProduct(packedCssPath);

    // Computed here, at assertion time, from the table - never copied out of the generated file and
    // never spelled as a literal (`tokens-spec.md` "Rules": a second copy of these numbers is the
    // thing the whole task exists to remove).
    const expected = tokenCss(readTokens(specPath));
    const actual = readFileSync(packedCssPath, 'utf8');

    assert.equal(actual, expected,
        'overlay/05-tokens.css in the packed tree is not what the generator makes of the current '
        + 'table. Expected ' + expected.length + ' character(s), found ' + actual.length + '. A '
        + 'stylesheet that drifted from the table is a page styled with numbers nobody wrote down, '
        + 'and the red-measurement task (T-01) would then be comparing against the wrong values');

    // The one property ADR 0006 adds on the way in, asserted here because this is the file that
    // reaches the phone: the text rule must not have been skipped for the generated file.
    assert.equal(/\r/.test(actual), false,
        'the packed stylesheet carries a CR; ADR 0006 normalizes every overlay text file to LF');

    // `:root` with exactly one declaration per token is what `tokenCss` promises; counting the
    // declarations catches a truncated copy that still starts with the right header comment.
    const declarations = actual.match(/^\s+--tn-[a-z0-9-]+:/gm) ?? [];
    assert.equal(declarations.length, readTokens(specPath).tokens.length,
        'the packed stylesheet declares ' + declarations.length + ' var(s) but the table holds '
        + readTokens(specPath).tokens.length + ' token(s)');

    console.log('overlay/05-tokens.css: ' + actual.length + ' character(s), '
        + declarations.length + ' declaration(s) - equal to tokenCss(readTokens(tokens.json))');
});
