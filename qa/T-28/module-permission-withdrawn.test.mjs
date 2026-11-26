// Unit case T-28 - the manifest after `readClipboard` was dropped (M4 security review).
//
// `entry/src/main/module.json5` and `resources/base/element/string.json` are shared files: T-01
// declared INTERNET, T-12 added `READ_PASTEBOARD`, T-17 added `ACCESS_BIOMETRIC`. This case was written
// when one entry had to go and two had to stay; both of the ones it watched have since gone, in two
// separate decisions, and INTERNET is the name left.
//
// Why the first goes: `ohos.permission.READ_PASTEBOARD` is `user_grant` at `system_basic` level, so a
// normal-APL app can only hold it through a signing-profile ACL - and with the declaration in place and
// no ACL the installer refused the WHOLE bundle (`code:9568289 … PermissionName:
// ohos.permission.READ_PASTEBOARD`). The user decided the app does not read the clipboard, so the
// declaration, its `reason` resource and the three-round narrative that kept it alive all left together.
// What stayed then was INTERNET (sync cannot work without it) and `ACCESS_BIOMETRIC` (system_grant, no
// ACL, declared with reason + usedScene).
//
// Then T-01 removed the second of those (2026-11-25): the biometric lock itself is gone, so the
// declaration went with it, and the reason it pointed at - `permission_access_biometric_reason`, the last
// entry `string.json` held - took the file with it (ADR 0001: `{"string": []}` is refused by the resource
// compiler with `11203005` and `{}` with `11203006`, while a missing file builds). `requestPermissions`
// is one name now.
//
// Red first: when this case was written the declaration was still in the file, its reason resource was
// still in `string.json`, and the comment above it still said DoD 6 was met.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, '..', '..');
const moduleJsonPath = join(repoRoot, 'entry', 'src', 'main', 'module.json5');
const stringJsonPath = join(repoRoot, 'entry', 'src', 'main', 'resources', 'base', 'element', 'string.json');

/**
 * `module.json5` as an object: block comments and `//` lines stripped, which is what JSON5 wants here.
 *
 * The manifest keeps its history in comments, and a case that matched inside a comment would count a
 * sentence as a declaration - so the two are read separately below.
 */
function manifest() {
    assert.ok(existsSync(moduleJsonPath), 'module.json5 is missing');
    const withoutBlocks = readFileSync(moduleJsonPath, 'utf8').replace(/\/\*[\s\S]*?\*\//g, ' ');
    const withoutLines = withoutBlocks.split('\n')
        .map((line) => {
            const at = line.indexOf('//');
            return at < 0 ? line : line.slice(0, at);
        })
        .join('\n');
    return JSON.parse(withoutLines);
}

/**
 * `string.json` as an object, or `null` when the file is not there at all.
 *
 * It used to have to exist, and this helper said so. It must NOT exist now: ADR 0001 (T-01) deleted it,
 * because `permission_access_biometric_reason` was the last entry it held and neither empty form
 * compiles (`{"string": []}` is refused with `11203005`, `{}` with `11203006`). So "the reason is not
 * declared" has two shapes - no file, and a file that does not name it - and the helper reports the
 * first as `null` instead of turning a file that must be absent into a red for the wrong reason.
 */
function stringBook() {
    if (existsSync(stringJsonPath) === false) {
        return null;
    }
    return JSON.parse(readFileSync(stringJsonPath, 'utf8'));
}

// ---------------------------------------------------------------------------
// The withdrawn permission
// ---------------------------------------------------------------------------

test('T-28 §1: READ_PASTEBOARD is no longer requested, and nothing asks for it by name', () => {
    const requested = manifest().module.requestPermissions.map((entry) => entry.name);
    assert.equal(requested.includes('ohos.permission.READ_PASTEBOARD'), false,
        'the user decided the app does not read the clipboard: requesting the permission it needs is ' +
        'what made the installer refuse the whole bundle without an ACL');
    assert.deepEqual(requested.slice(0).sort(), ['ohos.permission.INTERNET'],
        'exactly the one the app still uses: sync needs the network, and the lock that needed the ' +
        'authenticator is gone with T-01');
});

test('T-28 §1: the read\'s reason is gone, and so is the biometric reason it shared the file with', () => {
    // Two decisions in one file. T-28 withdrew the read, so its reason resource left. T-01 then deleted
    // `string.json` altogether (ADR 0001): `permission_access_biometric_reason` was its only remaining
    // entry, and once the lock was gone the reason explained nothing - while an emptied file is refused
    // by the resource compiler (`11203005` for `{"string": []}`, `11203006` for `{}`), so the file itself
    // is the thing that had to go.
    //
    // This case used to assert the OPPOSITE about that second reason: it had to STAY, because the prompt
    // the user read was built from it (T-17 DoD 6). The prompt is gone with the lock, so a reason
    // resource left behind is now a declaration waiting for someone to point at it again - and the file
    // it lived in is what makes it possible to point at anything.
    const book = stringBook();
    const names = book === null ? [] : book.string.map((entry) => entry.name);
    assert.equal(names.includes('permission_read_pasteboard_reason'), false,
        'a $string that no declaration references is the leftover of a permission nobody asks for');
    assert.equal(names.includes('permission_access_biometric_reason'), false,
        'the biometric reason must be GONE since T-01, not kept: the lock it was shown for no longer ' +
        'exists, and a reason resource left behind is how the permission gets re-declared');
    assert.equal(book, null,
        'and the file itself must not exist: ADR 0001 deleted `string.json` because neither empty form ' +
        'compiles, so "no reason left to declare" and "no file" are the same decision - restoring the ' +
        'file is the option the ADR rejected, and `{"string": []}` does not build (`11203005`)');
});

test('T-28 §1: the manifest comment records the decision as a conclusion, not as a status', () => {
    const raw = readFileSync(moduleJsonPath, 'utf8');
    // A sentence in this file wraps across three comment lines, so the text is flattened first: a
    // match that only works on one line is how a check quietly stops matching what it was written for.
    const flat = raw.replace(/\/\/|\r?\n/g, ' ').replace(/\s+/g, ' ');
    // The comment is where the next reader learns why the permission is not there. It has to carry the
    // decision, the level that made it impossible, and the failure that proved it.
    assert.match(flat, /(does not read the clipboard|不做读剪贴板)/i,
        'the comment must say the read is a decision, not a gap');
    assert.match(flat, /system_basic/, 'and why: the permission is not one a normal-APL app can hold');
    assert.match(flat, /ACL/,
        'and that the only way to hold it is a signing-profile ACL');
    assert.match(flat, /(9568289|refus\w* the WHOLE bundle|整包装不)/i,
        'and what happened when it was declared without one');
    assert.equal(/STATUS: met/.test(flat), false,
        'the old "DoD 6 is met" line has to go with the permission: nothing is met any more, and a ' +
        'status line that says so over a withdrawn declaration is how a reader trusts the wrong file');
    // The line this case used to end with said the biometric declaration STAYS, and that is the half
    // T-01 inverted: the lock is gone, so the declaration is gone, and the reason resource it pointed at
    // was the last entry in `string.json` (ADR 0001). It is asserted on the parsed manifest rather than
    // on the comment text: a comment that records the removal is history and may stay, while a
    // declaration that still pointed at a deleted `$string` would not even build.
    assert.equal(manifest().module.requestPermissions
        .some((entry) => entry.name === 'ohos.permission.ACCESS_BIOMETRIC'), false,
        'the biometric declaration must be gone with the lock (T-01 DoD 2): the reason resource that ' +
        'explained it no longer exists, so a declaration here would reference a $string nobody can ' +
        'resolve - and the permission itself has nothing left to be asked for');
});
