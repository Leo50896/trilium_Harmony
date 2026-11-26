// QA case T-01 DoD item 2 (first half) - "the manifest asks for exactly one permission, and that
// permission is `ohos.permission.INTERNET`".
//
// Task: T-01 (remove the biometric lock), `docs/tasks/tasks.md` v4, `## T-01` DoD item 2:
//   > 权限不在包里：`entry/src/main/module.json5` 的 `requestPermissions` 只剩
//   > `ohos.permission.INTERNET`；源码树里搜 `ACCESS_BIOMETRIC` 与
//   > `permission_access_biometric_reason` 都是零命中。
// This file proves the manifest half of that sentence (the repository-wide search is case C-05):
//   1. `module.requestPermissions` parsed out of the file holds exactly one entry, and that entry's
//      `name` is `ohos.permission.INTERNET`;
//   2. the whole file text - comments included - contains neither `ACCESS_BIOMETRIC` nor
//      `permission_access_biometric_reason`.
//
// Why both layers, and why they are read differently: this manifest keeps its history in `//`
// comments, so a sentence that names the old permission is not a declaration, and a declaration is
// not a sentence. Counting therefore happens on a parsed object, absence on the raw text. Both must
// hold; either one alone can be satisfied by a file that still asks for the permission.
//
// No ArkTS import and no build: the file is read as text, and only as much JSON5 as this manifest
// uses is removed (comments, trailing commas) before `JSON.parse`.
//
// Red first: against the pre-change tree (`git cat-file blob 2ed2ef9:entry/src/main/module.json5`,
// two entries - INTERNET and `ACCESS_BIOMETRIC` with `$string:permission_access_biometric_reason`)
// both tests below fail. See the QA report for the paste of that red run.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, '..', '..');
const moduleJsonPath = join(repoRoot, 'entry', 'src', 'main', 'module.json5');

const KEPT_PERMISSION = 'ohos.permission.INTERNET';
const WITHDRAWN_PERMISSION = 'ohos.permission.ACCESS_BIOMETRIC';
const WITHDRAWN_REASON = 'permission_access_biometric_reason';

/** The manifest as it sits on disk, without a byte-order mark (which `JSON.parse` rejects). */
function readManifestText() {
    assert.ok(existsSync(moduleJsonPath), 'module.json5 is missing at ' + moduleJsonPath);
    return readFileSync(moduleJsonPath, 'utf8').replace(/^\uFEFF/, '');
}

/**
 * JSON5 -> JSON for the subset this manifest uses: `//` comments, block comments and trailing commas
 * go, everything else is already JSON.
 *
 * This walks the text character by character instead of using regular expressions on purpose. A
 * regex cannot tell a comment from the `//` inside a string, and this file quotes error codes and
 * paths; the day somebody puts a URL in it, a regex-based stripper starts eating the data and the
 * parsed object silently loses an entry - which is exactly the mistake that would make a counting
 * case pass on the wrong file.
 */
function stripJson5(text) {
    let out = '';
    let inString = false;
    let i = 0;
    while (i < text.length) {
        const ch = text[i];
        if (inString) {
            out += ch;
            if (ch === '\\') {
                out += text[i + 1] ?? '';
                i += 2;
                continue;
            }
            if (ch === '"') inString = false;
            i += 1;
            continue;
        }
        if (ch === '"') {
            inString = true;
            out += ch;
            i += 1;
            continue;
        }
        if (ch === '/' && text[i + 1] === '/') {
            const newline = text.indexOf('\n', i);
            i = newline < 0 ? text.length : newline;
            continue;
        }
        if (ch === '/' && text[i + 1] === '*') {
            const end = text.indexOf('*/', i + 2);
            i = end < 0 ? text.length : end + 2;
            continue;
        }
        if (ch === ',') {
            let j = i + 1;
            while (j < text.length && /\s/.test(text[j])) j += 1;
            if (text[j] === '}' || text[j] === ']') {
                i += 1; // trailing comma: dropped, JSON has no place for it
                continue;
            }
        }
        out += ch;
        i += 1;
    }
    assert.equal(inString, false, 'module.json5 ends inside a string literal - it cannot be read');
    return out;
}

function parsedManifest() {
    const raw = readManifestText();
    try {
        return JSON.parse(stripJson5(raw));
    } catch (error) {
        assert.fail('module.json5 could not be parsed after removing JSON5 comments and trailing ' +
            'commas: ' + error.message);
    }
}

function countOccurrences(haystack, needle) {
    let count = 0;
    let at = haystack.indexOf(needle);
    while (at !== -1) {
        count += 1;
        at = haystack.indexOf(needle, at + needle.length);
    }
    return count;
}

// ---------------------------------------------------------------------------
// 1. The array: exactly one entry, and it is the network permission
// ---------------------------------------------------------------------------

test('T-01 DoD 2: requestPermissions holds exactly one entry, and it is ohos.permission.INTERNET', () => {
    const manifest = parsedManifest();
    const requested = manifest?.module?.requestPermissions;

    assert.ok(Array.isArray(requested),
        'module.requestPermissions is not an array in module.json5, so the permission set cannot ' +
        'be read at all');

    const names = requested.map((entry, index) => {
        assert.equal(typeof entry, 'object', `requestPermissions[${index}] is not an object`);
        assert.equal(typeof entry.name, 'string',
            `requestPermissions[${index}] has no string \`name\``);
        return entry.name;
    });
    console.log('[T-01/C-04] requestPermissions names on disk: ' + JSON.stringify(names));

    assert.equal(names.length, 1,
        'the manifest must request exactly one permission after the biometric lock was removed; ' +
        'it requests ' + names.length + ': ' + JSON.stringify(names));

    assert.equal(names[0], KEPT_PERMISSION,
        'the one remaining permission has to be the network permission - sync cannot work without ' +
        'it, and nothing else was kept; found ' + JSON.stringify(names[0]));

    // The withdrawn permission must not be hiding as a second entry under a different spelling of
    // the same array: the count above already rules that out, this names the failure when it is the
    // one that comes back.
    assert.equal(names.includes(WITHDRAWN_PERMISSION), false,
        `${WITHDRAWN_PERMISSION} is still requested`);
});

// ---------------------------------------------------------------------------
// 2. The text: neither the permission name nor its reason resource survives anywhere in the file
// ---------------------------------------------------------------------------

test('T-01 DoD 2: no ACCESS_BIOMETRIC and no permission_access_biometric_reason anywhere in the file', () => {
    const raw = readManifestText();
    const permissionHits = countOccurrences(raw, WITHDRAWN_PERMISSION);
    const reasonHits = countOccurrences(raw, WITHDRAWN_REASON);
    console.log(`[T-01/C-04] raw-text occurrences - ${WITHDRAWN_PERMISSION}: ${permissionHits}, ` +
        `${WITHDRAWN_REASON}: ${reasonHits}`);

    assert.equal(permissionHits, 0,
        `${WITHDRAWN_PERMISSION} still appears in module.json5 (${permissionHits}x). The whole file ` +
        'is searched, comments included: a declaration left behind in a comment is how the next ' +
        'reader is told a permission is still requested, and the resource it names would come back ' +
        'with it');

    assert.equal(reasonHits, 0,
        `${WITHDRAWN_REASON} still appears in module.json5 (${reasonHits}x). That name is the ` +
        '$string resource the declaration pointed at; the resource file is deleted, so a reference ' +
        'to it left in the manifest is a dangling name');
});
