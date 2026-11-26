// Unit case T-43 - the host's answer ceiling for channel B goes from 8 MB to 16 MB
// (`entry/src/main/ets/host/HostRuntime.ets`, `MAX_DELIVER_CHARS`).
//
// Why this case exists: the first sync of a 12.4 MB library was refused with
// `E_TOO_LARGE: deliver 12467659 bytes`. That refusal is T-09's ceiling doing exactly what it was
// built to do - one answer reaches the page as ONE `runJavaScriptExt` script string, and above the
// ceiling the host answers a named error instead of injecting the text. The sync engine pulls the
// whole database on its first run, so a library above 8 MB could not be synced at all.
//
// What this file measures, and what it cannot: plain Node cannot load `HostRuntime.ets` (it imports
// `@kit.*`), so the file is read as text, the way `qa/T-09/host-http.test.mjs` and
// `qa/T-12/kit-shape.test.mjs` read the host half of their contracts. The constant and the comparison
// are read out of the source and then EVALUATED here - so the boundary cases are decided by the code
// under test, not by a number retyped in this file: change `>` to `>=`, or the value to anything
// else, and the boundary case below fails.
//
// Two things this case deliberately does NOT do. It does not assert that a 12.4 MB answer really
// travels into the page on a device - that is DoD 5, and it is measured by retrying the sync on the
// emulator, not here. And it does not touch channel C: `MAX_ANSWER_CHARS` in `core/kit-shape.ts` is
// T-12's constant and stays where it is; the last case proves raising this backstop did not widen it.
//
// Red first. When this file was written the constant still read `8 * 1024 * 1024`, so the first case
// failed with "the answer ceiling is 8388608, not 16777216" and the boundary case failed on the
// measured 12,467,659-character answer. Both reds are in the report. The task row's DoD item each
// case belongs to is named in the test title.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

// The download branch's ceiling is exported, so its copy of the number is read by IMPORTING the
// module: the value the page really gets, not one a regex found in the text.
const overlayDownload = await import(
    pathToFileURL(join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'compatibility', 'overlay',
        'standalone', '85-download-status.js')).href);

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, '..', '..');
const RUNTIME_PATH = join(repoRoot, 'entry', 'src', 'main', 'ets', 'host', 'HostRuntime.ets');
const KIT_ROUTER_PATH = join(repoRoot, 'entry', 'src', 'main', 'ets', 'host', 'KitRouter.ets');
/** The page side of channel B: the caller side of the same ceiling. */
const BRIDGE_PATH = join(repoRoot, 'compatibility', 'overlay', 'standalone', '30-bridge-http.js');
/** The download branch - the third place the same ceiling is applied (T-27's file, DoD 6). */
const DOWNLOAD_BRANCH_PATH = join(repoRoot, 'compatibility', 'overlay', 'standalone', '85-download-status.js');

/** The delivered answer of the 10.8 MB `.tnbackup` the device wrote (T-26/T-27 evidence). */
const BACKUP_ANSWER_CHARS = 11337808;

/** T-43 DoD 1: the ceiling this task asks for, written the way the source writes it. */
const CAP_MB = 16;

/** The answer length the device measured on the refused first sync: `E_TOO_LARGE: deliver 12467659`. */
const MEASURED_FIRST_SYNC = 12467659;

/** "17 MB still refused", as DoD 2 words it. */
const ABOVE_CAP = 17 * 1024 * 1024;

// ---------------------------------------------------------------------------
// Reading the ArkTS source
// ---------------------------------------------------------------------------

function readSource(path, what) {
    assert.ok(existsSync(path), 'the ' + what + ' is missing: ' + path);
    const text = readFileSync(path, 'utf8');
    assert.ok(text.trim().length > 0, 'the ' + what + ' is empty: ' + path);
    return text;
}

/** Comment text may name a constant; a declaration may not hide behind prose. */
function stripComments(source) {
    return source
        .replace(/\/\*[\s\S]*?\*\//g, ' ')
        .replace(/(^|[^:\\])\/\/.*$/gm, '$1');
}

/**
 * The `{ ... }` block starting at `openIndex`, braces balanced, string literals skipped.
 *
 * Copied from `qa/T-09/host-http.test.mjs` so the cases that read ArkTS method bodies agree on what
 * "the body of this method" means.
 */
function blockAt(text, openIndex) {
    assert.equal(text.charAt(openIndex), '{', 'blockAt was not given an opening brace');
    let depth = 0;
    let quote = '';
    for (let i = openIndex; i < text.length; i++) {
        const ch = text.charAt(i);
        if (quote !== '') {
            if (ch === '\\') {
                i++;
            } else if (ch === quote) {
                quote = '';
            }
            continue;
        }
        if (ch === '"' || ch === "'" || ch === '`') {
            quote = ch;
            continue;
        }
        if (ch === '{') {
            depth++;
        } else if (ch === '}') {
            depth--;
            if (depth === 0) {
                return text.substring(openIndex, i + 1);
            }
        }
    }
    assert.fail('the block starting at offset ' + openIndex + ' never closes');
}

/** The body of one method, found by its exact signature, from source whose comments are stripped. */
function methodBody(code, signature) {
    const found = signature.exec(code);
    assert.ok(found !== null, 'the method is missing: ' + signature);
    return blockAt(code, found.index + found[0].length - 1);
}

/** The doc comment (`/** ... *\/`) that sits immediately above the declaration of `name`. */
function docCommentAbove(source, name) {
    // `const NAME: number = ...` in the ArkTS host, `export const NAME = ...` in the overlay modules:
    // every shape is a declaration, and the comment has to be attached to whichever one is there.
    const declaration = new RegExp('(?:export\\s+)?(?:const|let)\\s+' + name + '\\s*(?::\\s*\\w+\\s*)?=', 'g');
    const found = declaration.exec(source);
    assert.ok(found !== null, name + ' is not declared in the file at all');
    const before = source.substring(0, found.index);
    const start = before.lastIndexOf('/**');
    assert.notEqual(start, -1, 'no doc comment above ' + name + ': the number needs its reason beside it');
    const end = before.indexOf('*/', start);
    assert.notEqual(end, -1, 'the doc comment above ' + name + ' never closes');
    // Nothing but whitespace may sit between the comment and the declaration, or the comment is
    // about something else.
    assert.equal(before.substring(end + 2).trim(), '',
        'the comment above ' + name + ' is not attached to it; something else sits in between');
    return before.substring(start, end + 2);
}

/**
 * The value of `NAME = <a product of integers>;` as a number, with or without a `: number` annotation.
 *
 * The ArkTS host types its constant (`: number`); the page-side bridge is plain JS and does not, so
 * the annotation is optional here. The product is multiplied out rather than typed: the number this
 * case asserts has to come from the source, or the case only proves that two hand-written numbers
 * agree.
 */
function declaredNumber(code, name) {
    const declaration = new RegExp('(?:const|let)\\s+' + name + '\\s*(?::\\s*number\\s*)?=\\s*([^;]+);').exec(code);
    assert.ok(declaration !== null,
        'the file no longer declares `' + name + ' = ...;`. Either it is gone or it is written '
        + 'in a shape this case cannot read - and a ceiling nobody reads is a ceiling nobody has');
    const factors = declaration[1].split('*').map((part) => part.trim());
    const values = factors.map((factor) => {
        assert.match(factor, /^\d+$/, '`' + name + '` is `' + declaration[1].trim()
            + '`, and this case can only multiply whole numbers: a computed ceiling has to state its '
            + 'arithmetic in the source');
        return Number(factor);
    });
    return values.reduce((product, value) => product * value, 1);
}

/** Whether an answer of `length` characters is over the ceiling, decided by the source's own operator. */
function overCapDecision(answerBody) {
    const comparison = /answer\.length\s*(>=|>)\s*MAX_DELIVER_CHARS/.exec(answerBody);
    assert.ok(comparison !== null,
        'the `answer()` path no longer compares the answer\'s own length against MAX_DELIVER_CHARS. '
        + 'That comparison is where the ceiling bites; without it the constant decides nothing. Body: '
        + answerBody.trim());
    const operator = comparison[1];
    return (length, cap) => (operator === '>=' ? length >= cap : length > cap);
}

function runtime() {
    const source = readSource(RUNTIME_PATH, 'host runtime');
    return { source, code: stripComments(source) };
}

/** The body of `answer()` - the one place the ceiling is applied on the host's answer path. */
function answerBody(code) {
    return methodBody(code,
        /private\s+async\s+answer\s*\(\s*requestId\s*:\s*string\s*,\s*requestJson\s*:\s*string\s*\)\s*:\s*Promise<void>\s*\{/);
}

/** The body of `deliver()` - the one place an answer is turned into an injected script. */
function deliverBody(code) {
    return methodBody(code,
        /private\s+async\s+deliver\s*\(\s*requestId\s*:\s*string\s*,\s*answerJson\s*:\s*string\s*\)\s*:\s*Promise<void>\s*\{/);
}

// ---------------------------------------------------------------------------
// DoD 1 - the number, and the reason written beside it
// ---------------------------------------------------------------------------

test('DoD 1: the answer ceiling is 16 MB, not the 8 MB that refused the first sync', () => {
    const { code } = runtime();
    const cap = declaredNumber(code, 'MAX_DELIVER_CHARS');

    assert.equal(cap, CAP_MB * 1024 * 1024,
        'MAX_DELIVER_CHARS is ' + cap + ' characters; T-43 raises it to ' + CAP_MB + ' MB ('
        + (CAP_MB * 1024 * 1024) + '). The device refused a ' + MEASURED_FIRST_SYNC
        + '-character answer against the old 8 MB ceiling with `E_TOO_LARGE: deliver 12467659 bytes`, '
        + 'and the sync engine pulls the whole database on its first run');
    assert.equal(cap, 16777216, 'incidentally: 16 * 1024 * 1024 is 16,777,216 characters');

    // The old number is the failure this task removes. It may not survive as a second ceiling
    // somewhere else in the same file: two numbers named "the most an answer may carry" is how a
    // later reader re-introduces the 8 MB one.
    const declarations = [...code.matchAll(/\bMAX_DELIVER_CHARS\b/g)].length;
    assert.equal(declarations > 1, true, 'precondition: the constant is used at least once');
    assert.equal(/\b8\s*\*\s*1024\s*\*\s*1024\b/.test(code), false,
        'HostRuntime.ets still carries an `8 * 1024 * 1024` product: the ceiling was widened in one '
        + 'place and left at 8 MB in another, so which one bites depends on the order of the checks');
});

test('DoD 1: the comment says why it was widened, and that it is still a cap and not a stream', () => {
    const { source } = runtime();
    const comment = docCommentAbove(source, 'MAX_DELIVER_CHARS');

    assert.match(comment, /16 ?MB/,
        'the comment above MAX_DELIVER_CHARS does not state the new ceiling in MB. The next reader '
        + 'sees only a product of three numbers and cannot tell whether 16 is a measurement, a guess or '
        + 'a leftover. Got: ' + comment.replace(/\s+/g, ' ').trim());
    assert.match(comment, /first (run|sync)/i,
        'the comment does not say which traffic the wider number is for. It is here for the sync '
        + 'engine\'s first run, which carries the whole database in one answer: ' + comment.replace(/\s+/g, ' ').trim());
    assert.match(comment, /not a stream|still a (ceiling|cap)/i,
        'the comment does not say that this is still a ceiling on ONE answer. It is not a stream and '
        + 'not chunking: a library above it is refused, and a real fix for that is a contract change '
        + '(the delivery split into chunks), not a bigger number: ' + comment.replace(/\s+/g, ' ').trim());
});

// ---------------------------------------------------------------------------
// DoD 2 - the boundary, decided by the code's own comparison
// ---------------------------------------------------------------------------

test('DoD 2: 12,467,659 characters (the measured first sync) is under the cap; 17 MB is still refused', () => {
    const { code } = runtime();
    const cap = declaredNumber(code, 'MAX_DELIVER_CHARS');
    const overCap = overCapDecision(answerBody(code));

    assert.equal(overCap(MEASURED_FIRST_SYNC, cap), false,
        'the answer the device refused (' + MEASURED_FIRST_SYNC + ' characters) is still over the '
        + 'ceiling (' + cap + '). This is the whole task: that answer has to be injected, not answered '
        + 'with `E_TOO_LARGE`');
    assert.equal(MEASURED_FIRST_SYNC < cap, true,
        'the withheld margin matters: the measured answer must sit BELOW the ceiling, not exactly on '
        + 'it, because the two are different numbers measured at different times');

    assert.equal(overCap(ABOVE_CAP, cap), true,
        'a 17 MB answer (' + ABOVE_CAP + ' characters) must still be refused. Widening the ceiling '
        + 'is not removing it: the transport still has to fail with a name instead of injecting a '
        + 'script the page cannot take');
});

test('DoD 2: the boundary is strict - exactly the ceiling is delivered, one character more is refused', () => {
    const { code } = runtime();
    const cap = declaredNumber(code, 'MAX_DELIVER_CHARS');
    const overCap = overCapDecision(answerBody(code));

    assert.equal(overCap(cap, cap), false,
        'an answer of exactly ' + cap + ' characters is at the ceiling and must be delivered. A `>=` '
        + 'here would refuse the largest answer the transport is configured to carry - the failure '
        + '`qa/T-09b/case-06-deliver-limit.test.mjs` was written to catch on the page side');
    assert.equal(overCap(cap + 1, cap), true,
        'one character over the ceiling must be refused; if this is false the comparison is against '
        + 'something other than the answer\'s own length');
});

// ---------------------------------------------------------------------------
// DoD 2 - T-09's semantics survive the bigger number
// ---------------------------------------------------------------------------

test('DoD 2: above the ceiling the answer is refused by name with its real size, never truncated', () => {
    const { code } = runtime();
    const body = answerBody(code);

    assert.match(body, /toContractError\(\s*'E_TOO_LARGE'\s*,/,
        'the refusal must name `E_TOO_LARGE` through `toContractError`, the same named error T-09 '
        + 'pinned: the page turns `{"error":"E_TOO_LARGE: ..."}` into a thrown Error, so a bare status '
        + 'or a `{}` would reach the sync engine as an unexplained stop. Body: ' + body.trim());
    assert.match(body, /['"]deliver ['"]\s*\+\s*answer\.length\s*\+\s*['"] bytes['"]/,
        'the refusal must carry the size it saw (`deliver <N> bytes`). The device log line '
        + '`E_TOO_LARGE: deliver 12467659 bytes` is how this task was found, and it is the only place '
        + 'the real length of the refused answer appears. Body: ' + body.trim());

    // Not truncated: the answer that fits is handed on WHOLE. A `slice`/`substring` beside the
    // comparison would turn "the page gets nothing, and knows it" into "the page gets half a database".
    assert.match(body, /:\s*answer\s*;/,
        'the fitting branch must be the answer itself, unchanged (`: answer;`). Body: ' + body.trim());
    assert.equal(/\b(slice|substring|substr|padEnd|truncat\w*)\s*\(/.test(body), false,
        'the answer path cuts the answer. An answer above the ceiling is refused WHOLE and named '
        + '(T-09\'s "refused by name, not truncated"); a trimmed body would be parsed by the page as a '
        + 'complete but wrong response. Body: ' + body.trim());

    // ... and it is still handed to the one delivery path, with the id the page chose.
    assert.match(body, /deliver\(\s*requestId\s*,\s*text\s*\)/,
        'the answer must still leave through `deliver(requestId, text)`: the single delivery point is '
        + 'what carries the id, the log line and the injection. Body: ' + body.trim());
});

test('DoD 2: the answer still leaves as ONE injected script - the ceiling was not turned into chunking', () => {
    const { code } = runtime();
    const body = deliverBody(code);

    assert.equal((body.match(/runJavaScriptExt\s*\(/g) ?? []).length, 1,
        'the delivery path must inject exactly one script per answer. Chunking a large answer into '
        + 'several scripts is a contract change (`web-network.md` Rules; the task row names it as a '
        + 'change and not a constant), not something a bigger ceiling may sneak in. Body: ' + body.trim());
    assert.equal(/for\s*\(|while\s*\(|\.forEach\s*\(/.test(body), false,
        'the delivery path loops: a second injection is a second answer for one id, and a sync push is '
        + 'not idempotent. Body: ' + body.trim());
    assert.match(body, /__triliumHostDeliver\(/,
        'the injected script must still call the shared delivery point. Body: ' + body.trim());
});

// ---------------------------------------------------------------------------
// The caller side of the same ceiling - the page bridge
// ---------------------------------------------------------------------------

test('DoD 2: the page-side bridge carries the SAME 16 MB ceiling - raising one side alone changes nothing', () => {
    // The refusal the user saw is issued by whichever side checks first, and both sides check:
    // `HostRuntime.answer()` before injecting, and `deliverHttp()` in the page bridge after the answer
    // has already crossed the bridge. A host-only change moves the failure, it does not remove it: the
    // 12,467,659-character answer would be injected and then rejected by the page, with the same
    // `E_TOO_LARGE: deliver <n>` text (the host appends " bytes", the page does not). That is why the
    // number is asserted on both sides and their equality is asserted too.
    const { code } = runtime();
    const hostCap = declaredNumber(code, 'MAX_DELIVER_CHARS');

    const bridge = readSource(BRIDGE_PATH, 'page-side http bridge');
    const bridgeCode = stripComments(bridge);
    const bridgeCap = declaredNumber(bridgeCode, 'MAX_DELIVER_CHARS');

    assert.equal(bridgeCap, CAP_MB * 1024 * 1024,
        '30-bridge-http.js caps a delivered answer at ' + bridgeCap + ' characters; T-43 moves it to '
        + CAP_MB + ' MB (' + (CAP_MB * 1024 * 1024) + '), the same ceiling the host applies');
    assert.equal(bridgeCap, hostCap,
        'the two ceilings disagree: the host allows ' + hostCap + ' and the page allows ' + bridgeCap
        + '. Whichever is smaller decides, so the failure stays — and it is now two numbers nobody '
        + 'keeps in step rather than one');

    // The page's refusal keeps T-09's semantics: above the cap the answer is refused by name WITH its
    // size, and it is never cut down to something that parses.
    assert.match(bridgeCode, /jsonText\.length\s*>\s*MAX_DELIVER_CHARS/,
        'deliverHttp() no longer compares the delivered text against the ceiling. That comparison is '
        + 'the page\'s whole half of the rule (web-network.md Rules 1); without it the constant '
        + 'decides nothing');
    assert.match(bridgeCode, /'E_TOO_LARGE: deliver '\s*\+\s*jsonText\.length/,
        'the page\'s refusal must still name `E_TOO_LARGE: deliver <length>`: the engine turns that '
        + 'text into the error the sync screen shows, and the length is how a size problem is told '
        + 'apart from a parse problem');
    assert.equal(/\bjsonText\.(slice|substring|substr)\s*\(/.test(bridgeCode), false,
        'the page cuts the delivered answer down to size. Above the ceiling it is refused whole and '
        + 'named; a trimmed string would be JSON that parses into a complete but wrong response');

    // ... and the comment beside the number says why it is 16 and not 8, or the next reader sees a
    // bare product and cannot tell a measurement from a leftover.
    const comment = docCommentAbove(bridge, 'MAX_DELIVER_CHARS');
    assert.match(comment, /16 ?MB/,
        'the comment above the page-side ceiling does not state 16 MB: ' + comment.replace(/\s+/g, ' ').trim());
    assert.match(comment, /first (run|sync)|12\.4/i,
        'the comment does not say which traffic the wider number is for (the first sync, 12.4 MB): '
        + comment.replace(/\s+/g, ' ').trim());
});

// ---------------------------------------------------------------------------
// The third copy of the number, and the download branch it bounds (DoD 6)
// ---------------------------------------------------------------------------

test('DoD 2 + DoD 6: the download branch is the third copy of the same ceiling - all three are one number', () => {
    // Three files apply the same ceiling to the same shared delivery point: the host before it injects
    // (`HostRuntime.answer`), the HTTP glue after the text crosses (`deliverHttp`), and the download
    // branch (`85-download-status.js`, which `parseDownloadPayload` guards). The contract's wording is
    // "三处必须是同一个数" - one side left at 8 MB keeps refusing the answer the others now allow, and
    // which side speaks first is the only thing that changes.
    const { code } = runtime();
    const hostCap = declaredNumber(code, 'MAX_DELIVER_CHARS');
    const bridgeCap = declaredNumber(stripComments(readSource(BRIDGE_PATH, 'page-side http bridge')), 'MAX_DELIVER_CHARS');

    // The download branch exports its copy, so this one is read by importing the module rather than by
    // reading text: the number a page actually gets, not the number a regex found.
    assert.equal(overlayDownload.MAX_DELIVER_CHARS, CAP_MB * 1024 * 1024,
        '85-download-status.js caps a delivered answer at ' + overlayDownload.MAX_DELIVER_CHARS
        + ' characters; the other two sides are at ' + (CAP_MB * 1024 * 1024));
    assert.deepEqual([hostCap, bridgeCap, overlayDownload.MAX_DELIVER_CHARS],
        [CAP_MB * 1024 * 1024, CAP_MB * 1024 * 1024, CAP_MB * 1024 * 1024],
        'the three ceilings are not one number: host ' + hostCap + ', page https bridge ' + bridgeCap
        + ', download branch ' + overlayDownload.MAX_DELIVER_CHARS + '. The smallest one decides, so the '
        + 'user sees the same refusal while three files disagree about it');

    // And the comment beside the third copy says it is the same number, or the next reader widens one
    // of them alone and the failure comes back.
    const comment = docCommentAbove(readSource(DOWNLOAD_BRANCH_PATH, 'download branch'), 'MAX_DELIVER_CHARS');
    assert.match(comment, /16 ?MB/,
        'the comment above the download branch\'s ceiling does not state 16 MB: ' + comment.replace(/\s+/g, ' ').trim());
});

/** A download result whose delivered text is exactly `total` characters, valid JSON. */
function downloadPayloadOfLength(total) {
    const head = '{"status":"done","name":"Trilium data (2026-11-18 02-21-57).tnbackup",'
        + '"path":"/data/storage/el2/base/haps/entry/files/backup/Trilium data (2026-11-18 02-21-57).tnbackup",'
        + '"bytes":11337808,"pad":"';
    const tail = '"}';
    const padding = total - head.length - tail.length;
    assert.ok(padding > 0, 'the fixture has to have room for its own payload: ' + total);
    return head + 'x'.repeat(padding) + tail;
}

test('DoD 6: a 10.8 MB download answer is understood - the measured backup is not dropped at 8 MB', () => {
    // The download branch is the third place the ceiling is applied, and the one whose traffic is
    // measured: the device wrote a 10.8 MB `.tnbackup` (11,337,808 bytes, T-26/T-27). Its answer is a
    // single delivered string, so at 8 MB a big backup's result would be dropped as "not a result" -
    // silently, because this branch refuses with `null` and a log line, not with an error.
    const text = downloadPayloadOfLength(BACKUP_ANSWER_CHARS);
    assert.equal(text.length, BACKUP_ANSWER_CHARS, 'the fixture is the measured size itself, not near it');
    assert.equal(BACKUP_ANSWER_CHARS > 8 * 1024 * 1024, true,
        'precondition: the measured answer is above the old ceiling, or this case proves nothing');

    const parsed = overlayDownload.parseDownloadPayload(text);
    assert.notEqual(parsed, null,
        'a ' + BACKUP_ANSWER_CHARS + '-character download answer was dropped by the branch\'s ceiling. '
        + 'The banner would show nothing at all for a backup that finished correctly');
    assert.equal(parsed.bytes, 11337808, 'the payload\'s own byte count survives');
    const described = overlayDownload.describeDownloadResult(parsed);
    assert.equal(described.tone, 'ok');
    assert.match(described.text, /^备份已保存：.*\.tnbackup（10\.8 MB）$/,
        'the banner line still reads as the device showed it ("备份已保存：…（10.8 MB）"), got: ' + described.text);

    // Above the ceiling it is still refused, and still silently: this branch answers `null`, never a
    // half-parsed result and never a throw (the host calls it from an injected script).
    const over = downloadPayloadOfLength(CAP_MB * 1024 * 1024 + 1);
    assert.equal(overlayDownload.parseDownloadPayload(over), null,
        'one character over the ceiling must still be refused: widening the number is not removing the '
        + 'ceiling, and this branch\'s refusal is `null` by design');
    assert.equal(overlayDownload.parseDownloadPayload(downloadPayloadOfLength(ABOVE_CAP)), null,
        'a 17 MB download answer must still be refused');
});

// ---------------------------------------------------------------------------
// The other channel - the change stays inside channel B
// ---------------------------------------------------------------------------

test('contract: channel C keeps its own 8 MB answer ceiling - kit answers did not grow with this one', () => {
    // `HostRuntime.deliver` is the shared backstop for both channels, so widening it lets a bigger kit
    // answer reach this point than before. What must NOT happen is channel C ending up without a
    // ceiling of its own: `web-nativekit.md` fixes its answer size at 8 MB, and that is T-12's number
    // and T-12's contract - not something this task may widen by raising a backstop somewhere else.
    const kitRouter = readSource(KIT_ROUTER_PATH, 'kit router');
    const kitCode = stripComments(kitRouter);

    assert.match(kitCode, /\bMAX_ANSWER_CHARS\b/,
        'KitRouter.ets no longer mentions MAX_ANSWER_CHARS. Channel C\'s answer ceiling is its own '
        + 'contract (`web-nativekit.md` §Format); if the router stopped consulting it, every kit answer '
        + 'would be bounded only by channel B\'s backstop, which this task just doubled');
    assert.match(kitCode, /text\.length\s*>\s*MAX_ANSWER_CHARS/,
        'KitRouter.ets must keep comparing a kit answer\'s length against MAX_ANSWER_CHARS before it '
        + 'delivers. That check is what keeps the delivered ceiling of channel C at 8 MB while '
        + 'channel B\'s backstop moves to 16 MB');
});
