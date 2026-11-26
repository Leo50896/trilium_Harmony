// Unit case T-28 - the clipboard host file after `readClipboard` was dropped:
// `entry/src/main/ets/host/kit/Clipboard.ets`.
//
// The user decided the app does not read the system clipboard, because
// `ohos.permission.READ_PASTEBOARD` is `user_grant` at `system_basic` level and can only be held through
// a signing-profile ACL - and without the ACL the installer refuses the WHOLE bundle
// (`9568289 … PermissionName: ohos.permission.READ_PASTEBOARD`). So the read path has to be gone from
// this file, not merely unused: a reader must not find a permission request, an encoder or a
// `E_PERMISSION` branch here and think the read still exists.
//
// Writing stays, and it keeps its own two rules: PNG in, no format conversion, and no base64 in a log
// line. One new rule comes from the review: the payload is measured against the one bridge string it
// has to cross BEFORE it is decoded, because a decode that can never be answered only costs memory.
//
// Plain Node cannot load an ArkTS file that imports `@ohos.*`, so this file is read as text and
// asserted on - the split `qa/T-13/pick-image-shape.test.mjs` and `qa/T-26` already use.
//
// Red first: when this case was written the read path was still in place, so the four red cases below
// reported the permission request, the encoder and the `E_PERMISSION` name they still found.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, '..', '..');
const clipboardPath = join(repoRoot, 'entry', 'src', 'main', 'ets', 'host', 'kit', 'Clipboard.ets');

/** Comment text may name things the code may not; every source assertion strips comments first. */
function stripComments(source) {
    return source
        .replace(/\/\*[\s\S]*?\*\//g, ' ')
        .replace(/(^|[^:\\])\/\/.*$/gm, '$1');
}

const raw = readFileSync(clipboardPath, 'utf8');
const code = stripComments(raw);

/** The balanced `{ ... }` block that follows the first `marker`, or the empty string. */
function blockAfter(source, marker) {
    const at = source.indexOf(marker);
    if (at < 0) {
        return '';
    }
    const open = source.indexOf('{', at);
    assert.ok(open >= 0, 'the block after ' + marker + ' never opens');
    let depth = 0;
    for (let index = open; index < source.length; index++) {
        if (source[index] === '{') {
            depth++;
        } else if (source[index] === '}') {
            depth--;
            if (depth === 0) {
                return source.slice(open, index + 1);
            }
        }
    }
    assert.fail('the block after ' + marker + ' never closes');
}

// ---------------------------------------------------------------------------
// The read path is gone
// ---------------------------------------------------------------------------

test('T-28 §1: Clipboard.ets has no read entry point any more', () => {
    assert.equal(/export\s+async\s+function\s+readClipboard/.test(code), false,
        'the read has no caller left in the channel, so the function must go with it');
    assert.equal(/readClipboard/.test(code), false, 'nothing in this file may still name the read');
});

test('T-28 §1: no permission request, and no permission name, survives in this file', () => {
    assert.equal(/requestPermissionsFromUser\s*\(/.test(code), false,
        'the read was the only thing that asked for a permission: the request must be gone with it');
    assert.equal(/READ_PASTEBOARD/.test(code), false,
        'the permission is not declared in module.json5 any more, so a code path naming it is dead');
    assert.equal(/abilityAccessCtrl|AtManager/.test(code), false,
        'the AT manager was reached only to ask for that permission');
    assert.equal(/abilityContext|attach\s*\(/.test(code), false,
        'the UIAbility context was handed here for the permission request only');
});

test('T-28 §1: no PNG encoder, no E_PERMISSION and no empty answer - all of them read-only', () => {
    assert.equal(/ImagePacker|createImagePacker|packing\s*\(/.test(code), false,
        'the encoder existed to turn a read pixel map into base64: the read is gone');
    assert.equal(/encodePng/.test(code), false, 'and so is the function that wrapped it');
    assert.equal(/E_PERMISSION/.test(code), false,
        'E_PERMISSION was the refused-read name (kit-shape.ts no longer exports it)');
    assert.equal(/KIND_EMPTY|'empty'/.test(code), false,
        'only readClipboard could answer kind=empty');
});

// ---------------------------------------------------------------------------
// The write path stays, unchanged in what it does
// ---------------------------------------------------------------------------

test('T-28 §1: writing text and PNG is still the whole job of this file', () => {
    assert.match(code, /export\s+async\s+function\s+writeClipboard\s*\(/,
        'the write entry point is what remains, and it keeps its name');
    assert.match(code, /\.setData\s*\(/, 'the write goes to the system pasteboard');
    assert.match(code, /MIMETYPE_TEXT_PLAIN/, 'text is written as a plain-text record');
    assert.match(code, /MIMETYPE_PIXELMAP/,
        'an image is written as a pixel-map record - measured on this device: createData refuses any ' +
        'other pairing for a pixel map');
    // The format is pinned one layer up, where the request is validated (`kit-shape.ts` refuses any
    // mimeType but IMAGE_PNG). What this layer must not do is grow a second format of its own, which a
    // literal would be the first sign of.
    assert.equal(/'image\/jpeg'|"image\/jpeg"/.test(code), false,
        'no second image format is offered: the contract pins PNG in, PNG out');
});

test('T-28 §1: no base64 reaches a log line - the contract forbids it by name', () => {
    const logged = [...code.matchAll(/console\.(?:info|error|warn)\s*\(([\s\S]{0,300}?)\)\s*;/g)]
        .map((hit) => hit[1]);
    assert.ok(logged.length > 0, 'this file does log, so the rule is measurable here');
    // The SIZE of a payload is fine ("bytes=70"); the payload itself is what the contract forbids.
    // So every mention of `base64` in a log line has to be part of a size, never the string itself.
    for (const line of logged) {
        for (const hit of line.matchAll(/base64/g)) {
            const around = line.slice(Math.max(0, hit.index - 40), hit.index + 40);
            assert.match(around, /decodedByteLength\s*\(\s*base64\s*\)|base64\s*\.\s*length/,
                'a log line carries the payload itself, not just its size: ' + line.replace(/\s+/g, ' ').trim());
        }
    }
});

// ---------------------------------------------------------------------------
// §4 of the task - the bridge ceiling, applied before the decode allocates
// ---------------------------------------------------------------------------

test('T-28 §4: the image is measured against the bridge ceiling before it is decoded', () => {
    assert.match(code, /requestImageTooLarge\s*\(/,
        'the ceiling is the shape\'s own conversion (MAX_ANSWER_CHARS in bytes), not a number typed here');
    const body = blockAfter(code, 'export async function writeClipboard');
    assert.ok(body.length > 0, 'the write entry point must have a body this case can read');
    const guard = body.indexOf('requestImageTooLarge');
    const decode = body.indexOf('decodeSync');
    assert.ok(guard >= 0, 'the write path measures the payload before any work');
    assert.ok(decode >= 0, 'the write path still decodes the base64 it was given');
    assert.ok(guard < decode,
        'the measurement has to come before the decode: a payload over the ceiling must not be ' +
        'decoded into a pixel map first');
    assert.match(body, /E_TOO_LARGE/, 'and the refusal it produces is the contract\'s name for it');
});
