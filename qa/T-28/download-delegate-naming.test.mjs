// Unit case T-28 - the download sink's two cheap fixes (M4 security review, optional items):
// `entry/src/main/ets/host/DownloadDelegate.ets`.
//
// Both are about one file name and one log line:
//
//   1. **Two downloads with the same suggested name overwrote each other.** `onBeforeDownload` joined
//      `filesDir/backup/` with the response's name and called `start(path)`; a second backup taken the
//      same day carried the same `Content-Disposition` name, so the second file replaced the first
//      without a word. The reader sees one backup where there were two. A taken name now gets ` (2)`,
//      ` (3)`, … - the shape a desktop file manager uses, and the shape a user can recognise.
//   2. **The sandbox's absolute path was in hilog.** `filesDir` is `/data/storage/el2/base/haps/…`,
//      which says more about the device than a log line needs to. The file NAME stays in the log (that
//      is what a reader compares against); the absolute path stays in the page's payload, which is
//      delivered into the app's own document and is where the page has to know where the file went.
//
// Plain Node cannot load an ArkTS file that imports `@ohos.*`, so this file is read as text and asserted
// on - the same split `qa/T-26/case-04-download-handler.test.mjs` uses for the same file.
//
// Red first: when this case was written the path was joined straight onto `backupDir` and every log line
// carried it, so both cases below reported what they found.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, '..', '..');
const delegatePath = join(repoRoot, 'entry', 'src', 'main', 'ets', 'host', 'DownloadDelegate.ets');

/** Comment text may name things the code may not; every source assertion strips comments first. */
function stripComments(source) {
    return source
        .replace(/\/\*[\s\S]*?\*\//g, ' ')
        .replace(/(^|[^:\\])\/\/.*$/gm, '$1');
}

const source = stripComments(readFileSync(delegatePath, 'utf8'));

/** The balanced `{ ... }` block that follows the first `marker`. */
function blockAfter(text, marker) {
    const at = text.indexOf(marker);
    assert.ok(at >= 0, 'the source holds no ' + marker);
    const open = text.indexOf('{', at);
    assert.ok(open >= 0, 'the block after ' + marker + ' never opens');
    let depth = 0;
    for (let index = open; index < text.length; index++) {
        if (text[index] === '{') {
            depth++;
        } else if (text[index] === '}') {
            depth--;
            if (depth === 0) {
                return text.slice(open, index + 1);
            }
        }
    }
    assert.fail('the block after ' + marker + ' never closes');
}

/** Every `console.info(...)` / `console.error(...)` in the file, as its argument text. */
function logLines(text) {
    return [...text.matchAll(/console\.(?:info|error|warn)\s*\(([\s\S]{0,400}?)\);/g)].map((hit) => hit[1]);
}

// ---------------------------------------------------------------------------
// 1. A taken file name gets a numbered suffix instead of replacing a backup
// ---------------------------------------------------------------------------

test('T-28 §4: the target path is resolved for a free name before start() is given it', () => {
    const before = blockAfter(source, 'onBeforeDownload');
    assert.match(before, /uniquePath\s*\(|freePath\s*\(|nextFreePath\s*\(/,
        'the callback has to ask a rule for a path: the naive join it used is what overwrote a backup');
    assert.equal(/this\.backupDir\s*\+\s*'\/'\s*\+\s*name/.test(before), false,
        'the path may not be the plain join of the directory and the suggested name');
    assert.match(before, /item\.start\s*\(/,
        'and start() still runs inside onBeforeDownload, which is the only place it may run');
});

test('T-28 §4: a name that is already taken gets " (2)", and the probe is the filesystem', () => {
    const helper = blockAfter(source, 'private uniquePath');
    assert.ok(helper.length > 0, 'the file must carry the rule that resolves a taken name');
    // `statSync`, measured on the device: `accessSync` answered without throwing for a path that was
    // not there, so every candidate looked taken and no backup ever got its plain name. The probe has
    // to be a call that really throws for a missing file.
    assert.match(source, /statSync\s*\(/,
        'the filesystem is what says whether a name is taken: guessing from this process\'s own ' +
        'history would still overwrite a file an earlier run left behind');
    assert.match(helper, /taken\s*\(/,
        'and the rule asks that question, twice over: once for the plain name, once per candidate');
    assert.match(helper, /'\s*\(\s*'\s*\+/,
        'the suffix is built as " (" + the counter, so the name stays recognisable');
    assert.match(helper, /'\s*\)\s*'/, 'and closed with ")"');
    assert.match(helper, /lastIndexOf\s*\(\s*'\.'\s*\)/,
        'the suffix goes before the extension, not after it: "backup (2).tnbackup", not "backup.tnbackup (2)"');
});

// ---------------------------------------------------------------------------
// 2. The sandbox's absolute path stays out of hilog
// ---------------------------------------------------------------------------

test('T-28 §4: no log line carries the sandbox path', () => {
    const lines = logLines(source);
    assert.ok(lines.length >= 4, 'this file logs the download\'s progress, so the rule is measurable: ' +
        lines.length + ' line(s)');
    for (const line of lines) {
        const readable = line.replace(/\s+/g, ' ').trim();
        assert.equal(/this\.backupDir|filesDir|getFullPath/.test(line), false,
            'a log line still reads the absolute location: ' + readable);
        // A full path may only reach a log line through the helper that cuts it down to its last
        // segment - a bare `path` handed to `safeLogText` is the whole `/data/storage/el2/…` again.
        for (const hit of line.matchAll(/\bpath\b/g)) {
            const before = line.slice(Math.max(0, hit.index - 14), hit.index);
            assert.match(before, /baseName\s*\(\s*$/,
                'a log line passes the path itself, not the file name: ' + readable);
        }
    }
});

test('T-28 §4: the file name is what the log says, and the path is still what the page is told', () => {
    assert.match(source, /\[DOWNLOAD\] done name=/,
        'the success line names the file, which is what a reader can match against a screenshot');
    assert.match(source, /\[DOWNLOAD\] failed code=/,
        'the failure line keeps its code - that is the platform\'s own reason');
    assert.match(source, /getFullPath\s*\(/,
        'the payload still carries where the file went: the page has to know, and it is delivered into ' +
        'the app\'s own document rather than into the log');
});
