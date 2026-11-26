// Unit case T-28 - the `kit` side after the M4 security review: `entry/src/main/ets/core/kit-shape.ts`.
//
// Two things the review asked for are measured here, because both are pure logic and both are what a
// page can reach:
//
//   - `readClipboard` is gone. The user decided not to read the clipboard at all (its permission,
//     `ohos.permission.READ_PASTEBOARD`, is `system_basic` + ACL: without the ACL the whole bundle
//     refuses to install). A method that is no longer on the channel must be REFUSED by name, not left
//     half-wired, and the vocabulary only the read used (its method constant, `E_PERMISSION`, the
//     permission-grant helper, the `empty` kind) must not linger as a name nobody produces.
//   - the tables the router keeps are bounded. `answered` grew by one entry per call for the life of
//     the process, and an image write was accepted at 16 MB of base64 although one bridge string is
//     8 MB - a decode that cannot ever be answered.
//
// The host files (`KitRouter.ets`, `kit/Clipboard.ets`) are read as text and asserted on: plain Node
// cannot load an ArkTS file that imports `@ohos.*`, which is the same split `qa/T-12` uses.
//
// Red first: this file was written before any of it existed, so the bounded-table and bridge-ceiling
// cases failed with "is not a function" and the name cases counted a method that was still there.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import {
    KIT_METHODS,
    MAX_ANSWER_CHARS,
    MAX_BASE64_CHARS,
    parseKitCall,
    decodedByteLength
} from '../../entry/src/main/ets/core/kit-shape.ts';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, '..', '..');
const etsRoot = join(repoRoot, 'entry', 'src', 'main', 'ets');
const kitShapePath = join(etsRoot, 'core', 'kit-shape.ts');
const kitShapeUrl = pathToFileURL(kitShapePath).href;
const routerPath = join(etsRoot, 'host', 'KitRouter.ets');

/** Comment text may name things the code may not; every source assertion strips comments first. */
function stripComments(source) {
    return source
        .replace(/\/\*[\s\S]*?\*\//g, ' ')
        .replace(/(^|[^:\\])\/\/.*$/gm, '$1');
}

/** One host file, comments stripped. */
function hostCode(path) {
    return stripComments(readFileSync(path, 'utf8'));
}

/** `/^E_...: /` - the one shape every named failure has on both sides of every channel here. */
function namedError(pattern) {
    return (error) => {
        assert.equal(error instanceof Error, true, 'a named failure must be an Error, got: ' + error);
        assert.match(error.message, pattern);
        return true;
    };
}

// ---------------------------------------------------------------------------
// §1 of the task - `readClipboard` is not on the channel any more
// ---------------------------------------------------------------------------

test('T-28 §1: the method table carries the three remaining methods, and readClipboard is not one', () => {
    // Two withdrawals left three names. T-28 took C2 `readClipboard` (the message below), and T-01 then
    // took C5 `authenticate` with the biometric lock itself - so the list is the same list minus that
    // name, and the count it is compared with is three.
    assert.deepEqual([...KIT_METHODS].sort(), ['pickImage', 'share', 'writeClipboard'],
        'the user decided the app does not read the clipboard: the name must leave the table, so a page ' +
        'that still calls it is refused instead of reaching a path nobody maintains. `authenticate` left ' +
        'the same way with the lock (T-01), so three names remain');
    assert.equal(KIT_METHODS.includes('readClipboard'), false, 'no read on this channel');
    assert.equal(KIT_METHODS.length, 3, 'three methods, no more');
});

test('T-28 §1: a page that still calls readClipboard is refused by name, not half-executed', () => {
    assert.throws(() => parseKitCall('readClipboard', '{}'), namedError(/^E_INVALID_REQUEST: /),
        'the method has to be refused exactly like any other unknown name');
    // The detail has to name what was asked for: "unknown method" with no name is a sentence nobody
    // can act on when the page and the host have drifted apart.
    try {
        parseKitCall('readClipboard', '{}');
        assert.fail('readClipboard must be refused');
    } catch (error) {
        assert.match(error.message, /readClipboard/, 'the refusal names the method it refused');
    }
});

test('T-28 §1: the read-only vocabulary is gone from the shape, so nothing can produce it again', async () => {
    const shape = await import(kitShapeUrl);
    // The method constant itself, the permission answer, and the `empty` kind existed for the read
    // only. A name kept "just in case" is a name a later task re-wires without a decision.
    assert.equal(shape.KIT_METHOD_READ_CLIPBOARD, undefined, 'the method constant must be gone');
    assert.equal(shape.E_PERMISSION, undefined,
        'E_PERMISSION was the refused-read name; with no read there is nothing to refuse');
    assert.equal(shape.isPermissionGranted, undefined,
        'the grant helper existed to keep the read\'s refusal branch testable; the read is gone');
    assert.equal(shape.AUTH_RESULT_GRANTED, undefined, 'and so is the platform code it compared against');
    assert.equal(shape.KIND_EMPTY, undefined,
        'readClipboard was the only method that could answer kind=empty');
});

// ---------------------------------------------------------------------------
// §1 - what stays: the write half, untouched, and its contract ceiling
// ---------------------------------------------------------------------------

test('T-28 §1: writeClipboard is untouched - text and PNG both still parse', () => {
    const text = parseKitCall('writeClipboard', '{"kind":"text","text":"hello"}');
    assert.equal(text.kind, 'text');
    assert.equal(text.text, 'hello');

    const image = parseKitCall('writeClipboard', '{"kind":"image","mimeType":"image/png","base64":"AAEC"}');
    assert.equal(image.kind, 'image');
    assert.equal(image.mimeType, 'image/png');
    assert.equal(image.base64, 'AAEC');
});

test('T-28 §1: the contract\'s 16 MB ceiling on one image still bites first, with the real byte count', () => {
    const tooMany = 'A'.repeat(MAX_BASE64_CHARS + 4);
    let message = '';
    try {
        parseKitCall('writeClipboard', JSON.stringify({ kind: 'image', mimeType: 'image/png', base64: tooMany }));
        assert.fail('an image above the contract ceiling must still be refused');
    } catch (error) {
        message = error.message;
    }
    assert.match(message, /^E_TOO_LARGE: /);
    assert.ok(message.includes(String(decodedByteLength(tooMany))),
        'the detail still carries the decoded byte count, got: ' + message);
});

// ---------------------------------------------------------------------------
// §4 of the task - the bridge ceiling on one image write, and the bounded table
// ---------------------------------------------------------------------------

test('T-28 §4: base64 and bytes convert both ways, so the ceiling can be computed rather than typed', async () => {
    const shape = await import(kitShapeUrl);
    assert.equal(typeof shape.base64LengthForBytes, 'function',
        'the ceiling is a conversion, and the conversion has to be one function both sides read');
    assert.equal(shape.base64LengthForBytes(0), 0);
    assert.equal(shape.base64LengthForBytes(1), 4, 'one byte is four base64 characters, padded');
    assert.equal(shape.base64LengthForBytes(3), 4);
    assert.equal(shape.base64LengthForBytes(4), 8);
    assert.equal(shape.base64LengthForBytes(shape.maxRequestImageBytes()), MAX_ANSWER_CHARS,
        'the byte ceiling is exactly the 8 MB one bridge string the answer ceiling also names');
    assert.equal(shape.maxRequestImageBytes(), Math.floor(MAX_ANSWER_CHARS / 4) * 3,
        'derived from MAX_ANSWER_CHARS, never a second number typed beside it');
});

test('T-28 §4: an image whose base64 cannot fit one bridge string is refused before any decode', async () => {
    const shape = await import(kitShapeUrl);
    assert.equal(typeof shape.requestImageTooLarge, 'function',
        'the refusal has to be one named answer the write path can hand back, not a silent truncation');
    // One character over the ceiling one bridge string carries.
    const over = 'A'.repeat(MAX_ANSWER_CHARS + 4);
    const detail = shape.requestImageTooLarge(over);
    assert.ok(detail.length > 0, 'an image that cannot cross the bridge must be refused');
    assert.ok(detail.includes(String(decodedByteLength(over))),
        'the refusal carries the real size, so the page can tell the user what to do: ' + detail);

    const atCeiling = 'A'.repeat(MAX_ANSWER_CHARS);
    assert.equal(shape.requestImageTooLarge(atCeiling), '',
        'an image that exactly fits is still written: the ceiling may not become one byte shorter');
    assert.equal(shape.requestImageTooLarge(''), '', 'an empty payload is not a size problem');
});

test('T-28 §4: the answered table is a bounded FIFO, so a long session cannot grow for ever', async () => {
    const shape = await import(kitShapeUrl);
    assert.equal(shape.MAX_ANSWERED_IDS, 256, 'the review asked for a ceiling, and 256 is the number');
    assert.equal(typeof shape.firstAnswerBounded, 'function',
        'kit-shape has to own the bounded answer rule where a unit case can reach it');

    const book = { ids: [] };
    assert.equal(shape.firstAnswerBounded(book, 'kit-42-1'), true, 'the first answer for an id is the answer');
    assert.equal(shape.firstAnswerBounded(book, 'kit-42-1'), false,
        'a second answer for the same id is still dropped - the page\'s promise is already settled');

    for (let index = 0; index < shape.MAX_ANSWERED_IDS + 44; index++) {
        shape.firstAnswerBounded(book, 'kit-7-' + index);
    }
    assert.equal(book.ids.length, shape.MAX_ANSWERED_IDS,
        'the table stops at its ceiling instead of remembering every id this process ever answered');
    assert.equal(shape.firstAnswerBounded(book, 'kit-7-' + (shape.MAX_ANSWERED_IDS + 43)), false,
        'the newest id is still remembered');
    assert.equal(shape.firstAnswerBounded(book, 'kit-42-1'), true,
        'the oldest id was evicted, and an evicted id is not remembered any more - that is what a ' +
        'bounded table trades away, and 256 calls is far longer than one page\'s promise lives');
    assert.equal(book.ids.length, shape.MAX_ANSWERED_IDS, 'and the table is still bounded after that');
});

test('T-28 §4: KitRouter keeps that bounded book, not a record that grows per call', () => {
    const code = hostCode(routerPath);
    assert.match(code, /firstAnswerBounded\s*\(/,
        'the router has to use the bounded rule: an unbounded record is the defect the review found');
    assert.match(code, /MAX_ANSWERED_IDS/, 'the ceiling comes from the shape, not from a literal typed here');
    assert.match(code, /AnswerBook/,
        'the field is the shape\'s own type, so "bounded" is what the declaration says');
    assert.equal(/answered\s*:\s*Record<string,\s*boolean>/.test(code), false,
        'the old unbounded `answered: Record<string, boolean>` must be gone');
});
