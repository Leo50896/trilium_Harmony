// Unit case T-14 - the host's answer to a page's `<input type="file">`.
//
// Boundary contract: `docs/design/api/web-nativekit.md` (cited by rule name, never by document
// version), §C0a: the page's file input is handled by the host - `onShowFileSelector` ->
// `DocumentViewPicker.select()` -> `FileSelectorResult.handleFileList([uri])` - and a cancel answers
// an empty list while a picker that throws answers an empty list plus one log line.
//
// Task T-14 owns three files and this case measures all three:
//
//   - `entry/src/main/ets/core/file-select-shape.ts` - the pure half: what the page's `accept` list
//     and its multi-select flag become on a system file picker, what a cancel is, and the one log
//     line a failure produces. Plain Node loads it with the types stripped, the same way
//     `qa/T-13/pick-image-shape.test.mjs` loads `pick-image-shape.ts`.
//   - `entry/src/main/ets/host/FileSelector.ets` - the host half: one `handle(event)` and one guarded
//     answer. Plain Node cannot load an ArkTS file that imports `@ohos.*`, so it is read as text and
//     asserted on, the way `qa/T-13` checks `kit/PickImage.ets`.
//   - the DoD item each case belongs to is named in the test title.
//
// Red first: when this file was written the pure module did not exist, so the import below stopped
// the run with ERR_MODULE_NOT_FOUND - that is the first red in the report.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
    MAX_MULTI_SELECT_NUMBER,
    SINGLE_SELECT_NUMBER,
    fileSelectOptions,
    isMultiSelectMode,
    LOG_TEXT_MAX,
    logText,
    pickedUriList,
    pickerFailureLine
} from '../../entry/src/main/ets/core/file-select-shape.ts';
import { safeLogText } from '../../entry/src/main/ets/core/serve-plan.ts';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, '..', '..');
const etsRoot = join(repoRoot, 'entry', 'src', 'main', 'ets');
const shapePath = join(etsRoot, 'core', 'file-select-shape.ts');
const hostPath = join(etsRoot, 'host', 'FileSelector.ets');

/** Comment text may name things the code may not; every source assertion strips comments first. */
function stripComments(source) {
    return source
        .replace(/\/\*[\s\S]*?\*\//g, ' ')
        .replace(/(^|[^:\\])\/\/.*$/gm, '$1');
}

/** One file, comments stripped, with a named assertion when it is not there yet. */
function code(path) {
    assert.ok(existsSync(path), 'the file is missing: ' + path);
    return stripComments(readFileSync(path, 'utf8'));
}

// ---------------------------------------------------------------------------
// DoD 1 - the selection parameters: `accept` empty means no filter at all
// ---------------------------------------------------------------------------

test('DoD 1: an input with no accept list filters nothing and offers one file', () => {
    const options = fileSelectOptions([], false);

    assert.equal(SINGLE_SELECT_NUMBER, 1, 'one file when the page did not ask for many');
    assert.equal(options.maxSelectNumber, SINGLE_SELECT_NUMBER);
    assert.deepEqual(options.fileSuffixFilters, [],
        '"empty -> unlimited" means NO suffix filter: the picker then offers every file, which is ' +
        'what a page that named no type asked for');
});
/** The suffix part of one picker filter entry: everything after the first `|`, or the whole entry. */
function suffixesOf(entry) {
    const bar = entry.indexOf('|');
    return bar < 0 ? entry : entry.substring(bar + 1);
}

/** The description part of one picker filter entry (`''` when it carries none). */
function descriptionOf(entry) {
    const bar = entry.indexOf('|');
    return bar < 0 ? '' : entry.substring(0, bar);
}

// ---------------------------------------------------------------------------
// DoD 1 - `[".png"]` becomes a filter the picker understands
// ---------------------------------------------------------------------------

test('DoD 1: accept=[".png"] becomes one image filter naming .png and nothing else', () => {
    const options = fileSelectOptions(['.png'], false);

    assert.equal(options.fileSuffixFilters.length, 1, 'one requested type, one filter entry');
    const entry = options.fileSuffixFilters[0];
    assert.equal(suffixesOf(entry), '.png', 'the picker filters on the suffix the page named');
    assert.match(descriptionOf(entry), /image/i,
        'and the row a user reads says it is an image, not "' + entry + '"');
});

test('DoD 1: accept=[".PNG"] is the same request as [".png"]', () => {
    assert.deepEqual(fileSelectOptions(['.PNG'], false).fileSuffixFilters,
        fileSelectOptions(['.png'], false).fileSuffixFilters,
        'a page may write an extension in either case; the picker matches the stored one');
});

test('DoD 1: accept=["image/*"] offers the image suffixes, and accept=["application/pdf"] the pdf one', () => {
    const images = fileSelectOptions(['image/*'], false).fileSuffixFilters;
    assert.equal(images.length, 1);
    const suffixes = suffixesOf(images[0]).split(',').map((suffix) => suffix.trim());
    for (const needed of ['.png', '.jpg', '.jpeg', '.webp', '.heic', '.gif']) {
        assert.ok(suffixes.includes(needed),
            'a wildcard image input must offer ' + needed + ', got: ' + images[0]);
    }
    assert.match(descriptionOf(images[0]), /image/i);

    const pdf = fileSelectOptions(['application/pdf'], false).fileSuffixFilters;
    assert.equal(pdf.length, 1);
    assert.equal(suffixesOf(pdf[0]), '.pdf');
});

test('DoD 1: two requested types become two filters, in the page\'s own order', () => {
    const filters = fileSelectOptions(['.pdf', '.png'], false).fileSuffixFilters;
    assert.equal(filters.length, 2, 'the user must be able to switch between the two');
    assert.equal(suffixesOf(filters[0]), '.pdf', 'the order is the page\'s, not sorted by this side');
    assert.equal(suffixesOf(filters[1]), '.png');
});

test('DoD 1: one type asked twice is one filter, and a wildcard asks for no filter', () => {
    assert.equal(fileSelectOptions(['.png', 'image/png'], false).fileSuffixFilters.length, 1,
        'the same suffix set twice is one row in the picker, not two identical ones');
    assert.deepEqual(fileSelectOptions(['*/*'], false).fileSuffixFilters, [],
        '"any file" is the empty filter, not a filter listing every suffix');
});

test('DoD 1: a type this host cannot map is "no filter", never a filter that hides every file', () => {
    assert.deepEqual(fileSelectOptions(['application/x-no-such-type'], false).fileSuffixFilters, [],
        'an unmappable accept list must not leave the user looking at an empty picker');
    assert.deepEqual(fileSelectOptions(['', '   '], false).fileSuffixFilters, [],
        'blank entries are not types');
});
// ---------------------------------------------------------------------------
// DoD 1 - `multiple` on the input becomes `maxSelectNumber` on the picker
// ---------------------------------------------------------------------------

test('DoD 1: multiSelect asks the picker for many files, single for exactly one', () => {
    assert.equal(MAX_MULTI_SELECT_NUMBER, 500,
        'the platform caps one selection at 500 on this API level; asking for more changes nothing');

    const many = fileSelectOptions(['.png'], true);
    const one = fileSelectOptions(['.png'], false);
    assert.equal(many.maxSelectNumber, MAX_MULTI_SELECT_NUMBER);
    assert.equal(one.maxSelectNumber, SINGLE_SELECT_NUMBER,
        'without `multiple` a user must not be able to pick two files and lose one');
    assert.deepEqual(many.fileSuffixFilters, one.fileSuffixFilters,
        'how many files may be picked says nothing about which types may be picked');
});

test('DoD 1: multiSelect with no accept list is "many files, any type"', () => {
    const options = fileSelectOptions([], true);
    assert.equal(options.maxSelectNumber, MAX_MULTI_SELECT_NUMBER);
    assert.deepEqual(options.fileSuffixFilters, []);
});

test('DoD 1: the platform\'s multi-select mode is the only mode that means `multiple`', () => {
    assert.equal(isMultiSelectMode(1), true,
        'FileSelectorMode.FileOpenMultipleMode is 1 in the SDK, and it is what `multiple` becomes');
    for (const mode of [0, 2, 3]) {
        assert.equal(isMultiSelectMode(mode), false,
            'mode ' + mode + ' is single-file, folder or save - not a multi-file selection');
    }
});

test('DoD 1: a mode that is missing or not a number is single-select, never a crash', () => {
    for (const mode of [undefined, null, '1', 1.5, NaN]) {
        assert.equal(isMultiSelectMode(mode), false,
            'mode ' + String(mode) + ' is not a mode this host recognizes; one file is the safe answer');
    }
});

test('DoD 1: every option set asks for at least one file', () => {
    for (const multi of [true, false]) {
        const options = fileSelectOptions(['.png'], multi);
        assert.equal(Number.isInteger(options.maxSelectNumber), true);
        assert.ok(options.maxSelectNumber >= 1,
            'a picker told to accept 0 files would show nothing to tap');
    }
});
// ---------------------------------------------------------------------------
// DoD 2 - a cancelled selection is an empty list, not an error and not a crash
// ---------------------------------------------------------------------------

test('DoD 2: a picker that answered nothing is the empty list the page gets', () => {
    for (const answer of [[], null, undefined]) {
        const list = pickedUriList(answer);
        assert.deepEqual(list, [], 'the picker reporting ' + JSON.stringify(answer) + ' means the user cancelled');
    }
});

test('DoD 2: the answer is a list of URIs whatever the picker hands over, and nothing is thrown', () => {
    const answered = ['file://docs/a.png', 'file://docs/b.pdf'];
    const list = pickedUriList(answered);
    assert.equal(Array.isArray(list), true);
    assert.deepEqual(list, answered, 'what the user chose is what the page is told, in that order');

    const mixed = ['file://docs/a.png', '', '   ', 3, null, undefined, 'file://docs/b.pdf'];
    assert.deepEqual(pickedUriList(mixed), ['file://docs/a.png', 'file://docs/b.pdf'],
        'a blank or non-string entry is not a file; it is dropped rather than handed to the page');
});

test('DoD 2: a cancel gives the page an empty list rather than a closed dialogue', () => {
    assert.equal(new Set(pickedUriList([])).size, 0);
    assert.equal(pickedUriList(['file://one']).length, 1);
    assert.notEqual(pickedUriList([]), null,
        'the page is waiting for a list; null would leave its input stuck on "loading"');
});
// ---------------------------------------------------------------------------
// DoD 3 - a picker that throws leaves exactly one log line and an empty list
// ---------------------------------------------------------------------------

test('DoD 3: one failure is one log line, whatever the exception says', () => {
    const line = pickerFailureLine('picker', 13900001, 'The user closed the dialogue\r\n[FILESEL] forged line');

    assert.equal(typeof line, 'string');
    assert.equal(line.includes('\n'), false, 'a second line in the log is a forged evidence line');
    assert.equal(line.includes('\r'), false);
    assert.match(line, /stage=picker/, 'the line says which step failed');
    assert.match(line, /code=13900001/, 'and carries the platform code the reader needs');
    assert.equal(line.includes('forged line'), true, 'the message survives, flattened onto the one line');
});

test('DoD 3: the message is sanitised the way the contract demands before it reaches hilog', () => {
    const dirty = 'a\tb\u0000c\u001fd\u007f';
    assert.equal(logText(dirty), 'a?b?c?d?',
        'control characters become "?" and never a newline (web-network.md, host rule 11)');
    for (const [text] of [[dirty], ['a\r\nb'], ['plain']]) {
        assert.equal(logText(text), safeLogText(text),
            'the pure half must sanitise exactly like core/serve-plan.ts, or two log lines disagree ' +
            'about what the same failure looks like');
    }
});

test('DoD 3: a long message is cut at the contract\'s 200 characters', () => {
    const long = 'x'.repeat(1000);
    assert.equal(logText(long).length, 200, 'the log line stays bounded, so a stack never becomes the log');
    assert.equal(pickerFailureLine('picker', -1, long).includes('x'.repeat(201)), false);
});

test('DoD 3: a failure with no message and no code still produces a readable line', () => {
    for (const bad of [null, undefined, '']) {
        const line = pickerFailureLine('context', -1, bad);
        assert.equal(typeof line, 'string');
        assert.equal(line.includes('undefined'), false, 'the log must not print "undefined"');
        assert.equal(line.includes('null'), false);
        assert.equal(line.includes('\n'), false);
        assert.match(line, /stage=context/, 'and still names the step that failed');
    }
});

test('DoD 3: the line starts with the marker this project greps evidence by', () => {
    assert.match(pickerFailureLine('picker', 1, 'boom'), /^\[FILESEL-ERROR\]/,
        'evidence is read out of hilog by marker, so the marker is part of the DoD');
    assert.match(pickerFailureLine('picker', 1, 'boom'), /stage=picker/);
});
// ---------------------------------------------------------------------------
// DoD 1/2/3 - the host half: one entry, one mapping call, one answer site
// ---------------------------------------------------------------------------

/** The slice of a source file between `from` and the first `to` after it (`''` when absent). */
function sliceBetween(source, from, to) {
    const start = source.indexOf(from);
    if (start < 0) {
        return '';
    }
    const end = source.indexOf(to, start + from.length);
    return end < 0 ? source.substring(start) : source.substring(start, end);
}

/** How many times `needle` occurs in `source`. */
function countOf(source, needle) {
    return source.split(needle).length - 1;
}

test('DoD 1: the host half exists and asks the pure half for the options', () => {
    const host = code(hostPath);
    assert.match(host, /import\s*\{[^}]*fileSelectOptions[^}]*\}\s*from\s*'\.\.\/core\/file-select-shape'/,
        'the accept -> filter mapping must not be written a second time in the host');
    assert.equal(countOf(host, 'fileSelectOptions('), 1);
    assert.equal(countOf(host, 'isMultiSelectMode('), 1,
        '"multiple" is decided by the pinned rule, not by comparing against a number typed here');
});

test('DoD 1: the options the pure half computed are the ones the picker is given', () => {
    const host = code(hostPath);
    assert.match(host, /maxSelectNumber\s*=\s*options\.maxSelectNumber/,
        'a computed ceiling that never reaches the picker is a dead branch');
    assert.match(host, /fileSuffixFilters\s*=\s*options\.fileSuffixFilters/);
    assert.match(host, /new\s+picker\.DocumentViewPicker\(/,
        'the system file picker is the only way a file may be chosen (§C0a)');
    assert.match(host, /\.select\(/, 'and it is asked with those options');
});

test('DoD 2: the page is answered through exactly one call site, and that site cannot throw', () => {
    const host = code(hostPath);
    assert.equal(countOf(host, 'handleFileList('), 1,
        'one answer site: a second one is how a page receives two answers for one input');

    const answerFn = sliceBetween(host, 'function answer(', '\n}');
    assert.notEqual(answerFn, '', 'the answer must go through a named function, so it can be guarded');
    assert.match(answerFn, /try\s*\{/);
    assert.match(answerFn, /catch\s*\(/,
        'handleFileList on a page that is gone throws; an unguarded call would take the host down ' +
        'with it, which is exactly the "does not crash" half of DoD 6');
    assert.match(answerFn, /pickedUriList|list/);
});

test('DoD 2: a cancel is answered with the empty list, on the resolved branch too', () => {
    const host = code(hostPath);
    const thenBranch = sliceBetween(host, '.then(', '.catch(');
    assert.match(thenBranch, /pickedUriList\(/,
        'the picker answers nothing on a cancel, and `pickedUriList` is the one rule that turns that ' +
        'into the empty list the page expects');
    assert.match(thenBranch, /answer\(/, 'and the page is still answered');
});

test('DoD 3: the picker\'s own failure is one log line and an empty list', () => {
    const host = code(hostPath);
    const catchBranch = sliceBetween(host, '.catch(', '\n        }');
    assert.notEqual(catchBranch, '', 'the promise the picker returns must be caught');
    assert.equal(countOf(catchBranch, 'console.error('), 1,
        'one failure is one line: this project reads its evidence out of hilog');
    assert.match(catchBranch, /pickerFailureLine\(/,
        'and the line is built by the pinned sanitizer, not by string concatenation at the call site');
    assert.match(catchBranch, /answer\([^)]*\[\]|answer\(result, \[\]\)/,
        'a thrown picker must still answer the page, with the empty list');
});

test('DoD 4/5: the file-selector handler is the synchronous attribute callback it has to be', () => {
    const host = code(hostPath);
    assert.match(host, /handle\(event: OnShowFileSelectorEvent\): boolean/,
        'the `Web` attribute takes `Callback<OnShowFileSelectorEvent, boolean>`; an async handler ' +
        'would answer a Promise and the component would never open the picker');
    assert.match(host, /return true/, 'the host takes the request over from the browser');
});

test('DoD 4/5: choosing a file needs no permission of its own, and no bytes cross this file', () => {
    const host = code(hostPath);
    for (const forbidden of ['requestPermissionsFromUser', 'abilityAccessCtrl', 'fileIo', 'base64']) {
        assert.equal(host.includes(forbidden), false,
            hostPath + ' must not mention ' + forbidden + ': §Permissions says the picker needs no ' +
            'permission, and §Rules say file content never travels through this channel');
    }
});
// ---------------------------------------------------------------------------
// DoD 6 - several files and no files both come back whole (invariants)
// ---------------------------------------------------------------------------

test('DoD 6: a multi-select answer keeps every file the user chose, in order', () => {
    const chosen = ['file://docs/1.png', 'file://docs/2.pdf', 'file://docs/3.zip', 'file://docs/4.md'];
    const list = pickedUriList(chosen);
    assert.equal(list.length, chosen.length, 'none of the chosen files may be dropped on the way back');
    assert.deepEqual(list, chosen);
    assert.equal(fileSelectOptions([], true).maxSelectNumber >= chosen.length, true,
        'the picker must be allowed to hand over at least as many files as this test can pass on');
});

test('DoD 6: an empty answer and a many-file answer go through the same rule without throwing', () => {
    for (const answer of [[], ['file://one'], ['file://one', 'file://two'], null]) {
        const list = pickedUriList(answer);
        assert.equal(Array.isArray(list), true, 'JSON ' + JSON.stringify(answer) + ' must still answer a list');
    }
});

// ---------------------------------------------------------------------------
// The `core/` file rules this project applies to every pure half (preamble rule 6)
// ---------------------------------------------------------------------------

test('the pure half stays loadable by plain Node: no @ohos import, no enum, no namespace, no default export', () => {
    const shape = code(shapePath);
    assert.equal(/from\s+'@ohos/.test(shape), false, 'a device import would make the case unloadable');
    assert.equal(/from\s+'@kit\./.test(shape), false);
    assert.equal(/^\s*(export\s+)?enum\s/m.test(shape), false, 'ArkTS-and-Node: no enum');
    assert.equal(/^\s*(export\s+)?namespace\s/m.test(shape), false, 'no namespace');
    assert.equal(/export\s+default/.test(shape), false, 'no default export');
    assert.equal(/from\s+'\.\/.+'/.test(shape), false,
        'no core/ module imports another: each pure half is loaded on its own by its case');
    assert.equal(LOG_TEXT_MAX, 200, 'the 200-character log bound is the contract\'s, and it is pinned here');
});

test('the host half logs only through the two pinned builders', () => {
    const host = code(hostPath);
    const lines = host.split('\n').filter((line) => line.includes('console.'));
    assert.ok(lines.length >= 3, 'this file does log, so the check has something to look at');
    for (const line of lines) {
        assert.ok(line.includes('pickerFailureLine(') || line.includes("'[FILESEL]"),
            'every log line is either a pinned failure line or a marked info line, never a ' +
            'hand-built sentence: ' + line.trim());
    }
});