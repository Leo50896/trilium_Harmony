// T-26 case 4 — the host's download handler, the thing that was missing.
//
// Measured before it existed (`case-03`, evidence §2): ArkWeb starts the download, reads the
// container header, finds no download handler registered, and cancels it —
// `download_handler_for_browser_context not set` / `find download_handler_per_context failed, cancel download.`
// The service worker's stream and the worker's page reads were fine; only the sink was missing.
//
// What this case measures is the sink, in the two files T-26 now owns:
//
//   - `entry/src/main/ets/host/DownloadDelegate.ets` — registers a `WebDownloadDelegate`, answers
//     `onBeforeDownload` with `WebDownloadItem.start(<filesDir>/backup/<name>)`, names one log line
//     for the outcome, and reports it to the page through the delivery point T-09 and T-12 share.
//   - `entry/src/main/ets/pages/Index.ets` — mounts it once the controller is attached.
//
// Plain Node cannot load an ArkTS file that imports `@ohos.*`, so the `.ets` is read as text and
// asserted on — the same way `qa/T-13/pick-image-shape.test.mjs` checks `kit/PickImage.ets` and
// `qa/T-14/file-select-shape.test.mjs` checks `host/FileSelector.ets`. The executable proof of the
// whole chain is the device run the task's DoD 1/2 asks for, recorded in the evidence file; this
// case is what stops the handler from quietly losing one of the five things it must do:
// start inside the callback, stay inside `filesDir/backup`, name the file from the response,
// log one named line, and tell the page once.
//
// Red first: when this file was written neither `DownloadDelegate.ets` nor the mount in
// `Index.ets` existed, so every test below failed with "the file is missing".
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, '..', '..');
const etsRoot = join(repoRoot, 'entry', 'src', 'main', 'ets');
const delegatePath = join(etsRoot, 'host', 'DownloadDelegate.ets');
const indexPath = join(etsRoot, 'pages', 'Index.ets');

/** Comment text may name things the code may not; every source assertion strips comments first. */
function stripComments(source) {
    return source
        .replace(/\/\*[\s\S]*?\*\//g, ' ')
        .replace(/(^|[^:\\])\/\/.*$/gm, '$1');
}

function code(path) {
    assert.ok(existsSync(path), 'the file is missing: ' + path);
    return stripComments(readFileSync(path, 'utf8'));
}

/**
 * The balanced-brace block that follows the first `marker` in `source`.
 *
 * Used to prove WHERE a call sits, not merely that it exists: the SDK requires
 * `WebDownloadItem.start()` to be called from `onBeforeDownload`, and a `start()` that drifted into
 * `attach()` would keep compiling while never being reached.
 */
function blockAfter(source, marker) {
    const at = source.indexOf(marker);
    assert.ok(at >= 0, 'the source holds no ' + marker);
    const open = source.indexOf('{', at);
    assert.ok(open >= 0, 'the block after ' + marker + ' never opens');

    let depth = 0;
    for (let i = open; i < source.length; i++) {
        if (source[i] === '{') {
            depth++;
        } else if (source[i] === '}') {
            depth--;
            if (depth === 0) {
                return source.slice(open, i + 1);
            }
        }
    }
    assert.fail('the block after ' + marker + ' never closes');
}

// ---------------------------------------------------------------------------
// The handler exists, and it is the kind the platform asks for
// ---------------------------------------------------------------------------

test('DoD 1: the host registers a WebDownloadDelegate on the page controller', () => {
    const source = code(delegatePath);

    assert.match(source, /import\s*\{\s*webview\s*\}\s*from\s*'@kit\.ArkWeb'/,
        'the delegate is ArkWeb\'s own type, not a lookalike');
    assert.match(source, /setDownloadDelegate\(/, 'the controller is told about the delegate');
    assert.match(source, /new\s+webview\.WebDownloadDelegate\(\)|:\s*webview\.WebDownloadDelegate/,
        'a WebDownloadDelegate is constructed');
});

test('DoD 1: the app mounts it, and only once the controller is attached', () => {
    const source = code(indexPath);

    assert.match(source, /DownloadDelegate/, 'Index.ets names the handler');
    assert.match(source, /setDownloadDelegate\(|DownloadDelegate\.instance\(\)\.attach\(/,
        'the mount calls into it');

    // `setDownloadDelegate` throws 17100001 (Init error) unless the controller is attached, so the
    // mount has to sit in `onControllerAttached`, where `HostRuntime.attach()` already runs.
    const attached = blockAfter(source, 'onControllerAttached');
    assert.match(attached, /DownloadDelegate/,
        'the mount belongs in onControllerAttached: setDownloadDelegate throws before that');
});

// ---------------------------------------------------------------------------
// Where the file goes, and what it is called
// ---------------------------------------------------------------------------

test('DoD 1/3: the file lands in filesDir/backup — no public folder, no permission needed', () => {
    const source = code(delegatePath);

    assert.match(source, /filesDir/, 'the sandbox files directory is the root');
    assert.match(source, /['"`]\/backup['"`]|\/\s*['"`]backup['"`]|'backup'/, 'a backup subdirectory is used');
    assert.doesNotMatch(source, /Documents|Download\/|Download['"]/,
        'a public folder would need a permission or a picker; filesDir needs neither');
    assert.match(source, /fileIo\.(mkdirSync|accessSync)/,
        'the directory is created before start(), which cannot create it');
});

test('DoD 1: the name comes from the response, and is made safe before it touches the path', () => {
    const source = code(delegatePath);
    const before = blockAfter(source, 'onBeforeDownload');

    // `Content-Disposition: attachment; filename="…"` is what the engine parses into the suggested
    // name; `WebDownloadItem` exposes no raw header, so this is the response's own answer. The name
    // is decided by the helper the callback calls, which is why these rules are asserted on the file
    // rather than inside the callback block — what stays positional is `start()`, above.
    assert.match(before, /nameFor\(/, 'the callback takes its name from the one rule below');
    assert.match(source, /getSuggestedFileName\(\)/,
        'the name the response asked for is the one used');
    assert.match(source, /\.replace\(\/\[/, 'the name is sanitised before it becomes a path');
    assert.match(source, /\\r\\n/, 'quotes and line breaks are the characters sw.ts also strips');
    assert.match(source, /new Date\(\)|Date\(/, 'an empty suggestion falls back to a timestamped name');
});

// ---------------------------------------------------------------------------
// The outcome is named in the log, and told to the page
// ---------------------------------------------------------------------------

test('DoD 1: done and failed each produce the one named line the brief asks for', () => {
    const source = code(delegatePath);

    // T-28 renamed the success line's field from `path=` to `name=`: what the line carries is the
    // file's last segment, because an absolute `filesDir` in hilog says where the app's sandbox is on
    // the device while telling a reader of a download nothing. The path still reaches the page, in the
    // payload below, where it is the app's own document.
    assert.match(source, /'\[DOWNLOAD\] done name='/, 'the success line is named exactly');
    assert.match(source, /'\[DOWNLOAD\] failed code='/, 'the failure line is named exactly');
    assert.match(source, /\[DOWNLOAD\] done name='[\s\S]{0,200}bytes=/, 'the success line carries the byte count');
    assert.match(source, /\[DOWNLOAD\] failed code='[\s\S]{0,200}name=/, 'the failure line names the file');

    // The rename has to be complete: a `done path=` left behind would be either a second log line or
    // a rename applied to one of the two sites, and both keep leaking the sandbox path.
    assert.equal(/\[DOWNLOAD\] done path=/.test(source), false,
        'the pre-T-28 `done path=` line must be gone, not merely joined by a new one');

    // Both carry page- or response-derived text, so both go through the project's sanitiser.
    const doneLine = source.slice(source.indexOf("'[DOWNLOAD] done name='"));
    assert.match(doneLine.slice(0, 400), /safeLogText\(/, 'the done line is sanitised');
    const failLine = source.slice(source.indexOf("'[DOWNLOAD] failed code='"));
    assert.match(failLine.slice(0, 400), /safeLogText\(/, 'the failed line is sanitised');
});

test('DoD 1: the outcome is delivered to the page exactly once, through the shared point', () => {
    const source = code(delegatePath);

    assert.match(source, /'download-'/, 'the id carries the kind prefix the page dispatches on');
    assert.match(source, /__triliumHostDeliver/, 'the page is told through the delivery point T-09/T-12 share');
    // The guard lives inside one injected script string, so its quotes are escaped in the source.
    assert.match(source, /typeof window\.__triliumHostDeliver\s*===\s*\\?'function\\?'/,
        'a page without the delivery point is a log line, not a throw');
    assert.match(source, /JSON\.stringify\(/, 'the id and the payload are escaped, never concatenated');
    assert.match(source, /reported/, 'a guard keeps a second answer from reaching the page');
    assert.match(source, /runJavaScriptExt\(/, 'the delivery is one injected call');
});

/**
 * The one statement that builds the payload delivered to the page.
 *
 * The payload is assembled by concatenation, so the honest way to judge "does the page get this
 * field" is to read that statement and look for the QUOTED key inside it. The three assertions this
 * replaced matched the bare word instead (`/path:\s*|'path'/`, the same for `bytes` and `code`), and
 * any type annotation in the file satisfies that: `private static baseName(path: string)`,
 * `let bytes: number`, `const code: number`. All three were green whatever the payload said - a check
 * that cannot fail is not a check, and this is the one place in the file where that mattered.
 */
function payloadStatement(source) {
    const at = source.indexOf('const payload');
    assert.ok(at >= 0, 'the delivered payload must be one named string this case can read');
    const end = source.indexOf(';', at);
    assert.ok(end > at, 'the payload statement never terminates');
    return source.slice(at, end + 1);
}

test('DoD 1: the delivery is built from the same facts the log line states', () => {
    const payload = payloadStatement(code(delegatePath));

    // A JSON key needs its closing double quote. The source writes them inside single-quoted
    // literals (`'{"status":' + …`), so the quoted form is really in the statement - and the bare
    // word form the old assertions used cannot match it by accident.
    for (const field of ['status', 'path', 'bytes', 'code', 'name']) {
        assert.match(payload, new RegExp('"' + field + '":'),
            'the payload must carry the "' + field + '" key, or the page cannot read that fact; the ' +
            'statement is: ' + payload);
    }

    // The values, not only the keys. `path` and `name` are page- or response-derived text and go
    // through JSON.stringify, so a quote in a file name cannot break the injected script; `bytes` and
    // `code` are numbers appended as numbers, which is what lets the page compare and branch on them.
    assert.match(payload, /"path":'\s*\+\s*JSON\.stringify\(\s*path\s*\)/,
        'the path is escaped into the JSON text, never concatenated raw: ' + payload);
    assert.match(payload, /"name":'\s*\+\s*JSON\.stringify\(\s*name\s*\)/,
        'the file name is escaped the same way: ' + payload);
    assert.match(payload, /"bytes":'\s*\+\s*bytes\b/,
        'the byte count is appended as a number, not as quoted text: ' + payload);
    assert.match(payload, /"code":'\s*\+\s*code\b/,
        'the platform code is appended as a number, so the page can branch on it: ' + payload);

    // The distinction T-28 drew, asserted in one place: the LOG names the file, the PAYLOAD carries
    // the path. Both facts are still available; only the one that leaks the sandbox left the log.
    assert.match(payload, /"path":/, 'the page is still told the path, where it is the app\'s own document');
});
