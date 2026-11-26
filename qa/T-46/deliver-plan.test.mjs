// Unit case T-46 - the `net` half of chunked delivery: `core/deliver-plan.ts` decides whether an
// answer is sent in one script or in frames, and `host/NativeHttp.ets` + `host/HostRuntime.ets`
// carry that decision out.
//
// Boundary contract: `docs/design/api/web-network.md` v10, callee side. What is pinned here, and
// where the contract says it:
//   - §4.1  when an answer is split: body > `MAX_CHUNK_CHARS` (4 MiB) and <= `MAX_ANSWER_CHARS`
//           (128 MiB) goes in frames, above that it is refused by name (DoD 1, DoD 4);
//   - §4.2  the frame format: `seq 0` is the head frame `{status, headers, chars}`, `seq >= 1` is
//           the raw body, and a cut never splits a surrogate pair (DoD 2, DoD 4, DoD 5);
//   - §4.4  the host's half of the failure and ceiling table: one injection per frame, an injection
//           that fails abandons the whole answer, one success line (DoD 5, DoD 6);
//   - §4.6  the host does not parse a big body: it is carried through as the text it arrived as
//           (DoD 4);
//   - §B0.1 the host's own step changes shape: `handleHttpRequest` answers a `PreparedAnswer`
//           instead of the answer text, because "how big is the answer" has to be known BEFORE the
//           answer is built (DoD 3).
//
// Two layers, and every case says which one it is talking about:
//   - the pure half (`core/deliver-plan.ts`) is IMPORTED and called - Node can load it, and the
//     numbers below are the module's own, never ones this file retyped;
//   - the two ArkTS files cannot be loaded by Node at all (`@kit.*` imports), so they are read as
//     text and the shape is asserted on the source, the way `qa/T-09` and `qa/T-43` read the host
//     half of their contracts. Their pure logic is covered by the first layer; what the source
//     assertions add is only "the file really calls that logic, in that order".
//
// Red first. When this file was written `core/deliver-plan.ts` did not exist, so the import at the
// bottom stopped node with ERR_MODULE_NOT_FOUND - the module is the missing behaviour, and that is
// the red that is in the report. The source-assertion cases went red next, one for each host file
// that still had the v9 shape. Neither red was a typo: the first run of each is in the report.
//
// The task row's DoD item each case belongs to is named in the test title.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import * as delivery from '../../entry/src/main/ets/core/deliver-plan.ts';
import { toContractResponse } from '../../entry/src/main/ets/core/http-shape.ts';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, '..', '..');
const PLAN_PATH = join(repoRoot, 'entry', 'src', 'main', 'ets', 'core', 'deliver-plan.ts');
const NATIVE_HTTP_PATH = join(repoRoot, 'entry', 'src', 'main', 'ets', 'host', 'NativeHttp.ets');
const RUNTIME_PATH = join(repoRoot, 'entry', 'src', 'main', 'ets', 'host', 'HostRuntime.ets');

/** §4.1's two thresholds, written the way the contract writes them. */
const MIB = 1024 * 1024;
const CHUNK = 4 * MIB;
const ANSWER_CAP = 128 * MIB;

/** A body of exactly `length` characters that is NOT valid JSON - DoD 4's fixture. */
function filler(length, character = 'x') {
    return character.repeat(length);
}

// ---------------------------------------------------------------------------
// DoD 1 - the three constants, the three names, and the decision matrix
// ---------------------------------------------------------------------------

test('DoD 1: the module exports the pinned names, with 4 MiB and 128 MiB as whole numbers', () => {
    // Read by IMPORTING the module: the value the host really gets, not a number a regex found in
    // the text. The task row says so outright - "不许用正则去源码里捞数字".
    assert.equal(delivery.MAX_CHUNK_CHARS, CHUNK,
        'MAX_CHUNK_CHARS is ' + delivery.MAX_CHUNK_CHARS + '; contract §4.1 pins one frame at '
        + '4 * 1024 * 1024 = ' + CHUNK + ' characters');
    assert.equal(delivery.MAX_ANSWER_CHARS, ANSWER_CAP,
        'MAX_ANSWER_CHARS is ' + delivery.MAX_ANSWER_CHARS + '; contract §4.4 pins one answer at '
        + '128 * 1024 * 1024 = ' + ANSWER_CAP + ' characters, the same number the page keeps');

    assert.equal(delivery.DELIVERY_SINGLE, 'single', 'the three kind values are the contract\'s words');
    assert.equal(delivery.DELIVERY_CHUNKED, 'chunked');
    assert.equal(delivery.DELIVERY_REFUSE, 'refuse');

    assert.equal(typeof delivery.planDelivery, 'function', 'planDelivery is the one decision function');
    assert.equal(typeof delivery.headAnswerText, 'function', 'headAnswerText builds the seq 0 frame');

    // The five fields §B0.1 gives `PreparedAnswer`, plus `frames` - the frame count is what the
    // success log line carries (§4.4 Rules 17), and it is derived from `bounds`, so it travels with
    // the plan instead of being counted twice.
    const plan = delivery.planDelivery('{"ok":true}');
    for (const field of ['kind', 'text', 'body', 'chars', 'bounds', 'frames']) {
        assert.ok(field in plan, 'the PreparedAnswer is missing `' + field + '`: ' + JSON.stringify(Object.keys(plan)));
    }
    assert.equal(Array.isArray(plan.bounds), true, 'bounds is the list of cut offsets §B0.1 names');
});

test('DoD 1: the six lengths of §4.1 decide single / single / single / chunked / chunked / refuse', () => {
    const decided = (length) => delivery.planDelivery(filler(length)).kind;

    assert.equal(decided(0), 'single', 'an empty body has nothing to split: ' + 0 + ' characters');
    assert.equal(decided(1), 'single', 'one character is the smallest answer there is');
    assert.equal(decided(CHUNK), 'single',
        'a body of exactly MAX_CHUNK_CHARS still goes the v9 way: §4.1\'s table is "<= 4 MiB -> single", '
        + 'and a `>=` here would move the measured 12.4 MB answer to the wrong route at the ceiling');
    assert.equal(decided(CHUNK + 1), 'chunked',
        'one character over a frame is the first split answer. The threshold IS the frame size on '
        + 'purpose (§4.1): a split answer always has at least two body frames');
    assert.equal(decided(ANSWER_CAP), 'chunked',
        'the largest answer the contract allows is still carried, in frames');
    assert.equal(decided(ANSWER_CAP + 1), 'refuse',
        'one character over MAX_ANSWER_CHARS is refused by name - not truncated, not split further');
});

test('DoD 1: single and refuse carry no frames; a split answer\'s bounds span the whole body', () => {
    const single = delivery.planDelivery(filler(1024));
    assert.equal(single.frames, 0, 'a single answer is not a frame sequence: frames must be 0');
    assert.deepEqual(single.bounds, [], 'a single answer has no cut offsets at all');

    const refused = delivery.planDelivery(filler(ANSWER_CAP + 1));
    assert.equal(refused.kind, 'refuse');
    assert.equal(refused.frames, 0, 'a refused answer is never framed: frames must be 0');
    assert.deepEqual(refused.bounds, [], 'and it has no cut offsets');
    assert.equal(refused.chars, ANSWER_CAP + 1,
        'the refusal still carries the real length: `E_TOO_LARGE: deliver <chars> bytes` is how the '
        + 'user\'s report was found, and it is the only place the size appears');

    for (const length of [CHUNK + 1, CHUNK * 2, CHUNK * 3 + 7]) {
        const plan = delivery.planDelivery(filler(length));
        assert.equal(plan.kind, 'chunked', 'precondition for ' + length);
        assert.equal(plan.chars, length, 'chars is the body length, not a frame\'s length (§4.4)');
        assert.equal(plan.frames, 1 + (plan.bounds.length - 1),
            'frames = the head frame + one frame per segment (bounds has one more entry than the '
            + 'segment count). Got frames=' + plan.frames + ' for bounds ' + JSON.stringify(plan.bounds));
        assert.equal(plan.bounds[0], 0, 'the first cut is always offset 0');
        assert.equal(plan.bounds[plan.bounds.length - 1], plan.chars,
            'the last cut is the end of the body, so the segments cover it exactly');
        assert.ok(plan.frames >= 3,
            '§4.1: a split answer always has at least two body frames, so frames >= 3. Got ' + plan.frames);
    }
});

// ---------------------------------------------------------------------------
// DoD 2 - the cut points themselves, on a body built to be hard to cut
// ---------------------------------------------------------------------------

/**
 * A body whose FIRST cut falls exactly between the two halves of one emoji.
 *
 * `'a'.repeat(CHUNK - 1)` puts the high surrogate at index CHUNK-1 and the low surrogate at CHUNK,
 * so a cutter that slices at CHUNK produces two segments of illegal UTF-16 - the failure §4.2's
 * last bullet is written for. The rest of the body adds the characters a naive splitting test would
 * rather not meet (quotes, backslashes, newlines) and fills a second frame.
 */
function hardBody() {
    return 'a'.repeat(CHUNK - 1) + '\uD83D\uDE00' + '"\\\n'.repeat(2) + 'b'.repeat(CHUNK);
}

const HARD = hardBody();

function isHigh(code) {
    return code >= 0xd800 && code <= 0xdbff;
}

function isLow(code) {
    return code >= 0xdc00 && code <= 0xdfff;
}

test('DoD 2: the emoji at the cut stays whole - the cut moves one character later', () => {
    const plan = delivery.planDelivery(HARD);
    assert.equal(plan.kind, 'chunked', 'precondition: this body is above one frame');
    assert.equal(HARD.charCodeAt(CHUNK - 1) >= 0xd800 && HARD.charCodeAt(CHUNK - 1) <= 0xdbff, true,
        'precondition: the emoji\'s high half sits at CHUNK-1, so CHUNK is a bad cut');
    assert.equal(plan.bounds[1], CHUNK + 1,
        'the cut fell between the high and the low surrogate, so §4.2 moves it one character later: '
        + 'bounds[1] must be ' + (CHUNK + 1) + ', got ' + plan.bounds[1]);
    assert.equal(HARD.substring(CHUNK - 1, CHUNK + 1), '\uD83D\uDE00',
        'the pair those two offsets describe really is one emoji');
});

test('DoD 2: every segment is non-empty, and the segments in order are the body, character by character', () => {
    const plan = delivery.planDelivery(HARD);
    const segments = [];
    for (let index = 1; index < plan.bounds.length; index++) {
        segments.push(HARD.substring(plan.bounds[index - 1], plan.bounds[index]));
    }

    assert.equal(segments.length, plan.frames - 1,
        'the body is cut into `frames - 1` segments (the head frame carries no body)');
    for (const segment of segments) {
        assert.ok(segment.length > 0, 'a frame with no body in it is a frame the page has to explain');
    }
    assert.equal(segments.join(''), HARD,
        'the segments in seq order are the body, unchanged - this is what makes "the page puts it back '
        + 'together" possible at all');
    assert.equal(segments.reduce((total, segment) => total + segment.length, 0), HARD.length,
        'and their lengths add up to the body\'s own length');
});

test('DoD 2: no segment splits a surrogate pair, and the cut offsets only ever move forward', () => {
    const plan = delivery.planDelivery(HARD);
    for (let index = 1; index < plan.bounds.length; index++) {
        const segment = HARD.substring(plan.bounds[index - 1], plan.bounds[index]);
        assert.equal(isHigh(segment.charCodeAt(segment.length - 1)), false,
            'segment ' + (index - 1) + ' ends with a lone high surrogate: a frame that is not legal '
            + 'UTF-16 on its own is a frame some layer will "fix" into two question marks');
        assert.equal(isLow(segment.charCodeAt(0)), false,
            'segment ' + (index - 1) + ' starts with a lone low surrogate: the pair was cut, not moved');
    }
    for (let index = 1; index < plan.bounds.length; index++) {
        assert.ok(plan.bounds[index] > plan.bounds[index - 1],
            'bounds must increase strictly - moving a cut forward by one is still increasing, so this '
            + 'is the assertion that holds after §4.2\'s one-character shift. Got ' + JSON.stringify(plan.bounds));
    }
    assert.equal(plan.bounds[plan.bounds.length - 1], HARD.length, 'and the last offset is the end');
});

// ---------------------------------------------------------------------------
// DoD 4 - the host does not parse a big body, and the head frame is small and lowercase
// ---------------------------------------------------------------------------

test('DoD 4: a body over 4 MiB that is not JSON is carried through byte for byte', () => {
    // The failure this case exists for: "host parses the body, then wraps the parsed object in a new
    // answer". A body of 4 MiB + 1 'x' is not JSON, so that implementation either falls into the
    // `body` branch (and the plan says `single`) or builds an answer whose length is not `chars`.
    const big = filler(CHUNK + 1);
    const plan = delivery.planDelivery(big);

    assert.equal(plan.kind, 'chunked',
        'a ' + big.length + '-character non-JSON body must be split, not refused and not sent as one script');
    assert.equal(plan.body, big,
        'the body travels as the text it arrived as. Any parse-and-rebuild here costs the host a '
        + 'parsed object (2-4x the body) and a re-serialised answer of the same size again (§4.6)');
    assert.equal(plan.body.length, plan.chars, 'and `chars` is that body\'s own length, not a count of frames');
    assert.equal(plan.text, '',
        'planDelivery does not invent the head frame: `text` is filled by the host, which is the only '
        + 'place that knows the status and the headers');
});

test('DoD 4: headAnswerText writes status/headers/chars, lowercased, and nothing else', () => {
    const head = delivery.headAnswerText(200, { 'Content-Type': 'application/json', 'SET-COOKIE': 'trilium.sid=abc' }, 12345678);

    const parsed = JSON.parse(head);
    assert.deepEqual(Object.keys(parsed), ['status', 'headers', 'chars'],
        'the head frame carries exactly these three keys, in this order (§4.2). An answer that also '
        + 'carried `data`/`body` would hand the page the body twice');
    assert.equal(parsed.status, 200, 'the final status code');
    assert.equal(parsed.chars, 12345678, '`chars` is the body\'s total character count');
    assert.equal('data' in parsed, false, 'a head frame has no `data`');
    assert.equal('body' in parsed, false, 'and no `body`: the body is in the frames after it');

    assert.deepEqual(Object.keys(parsed.headers), ['content-type', 'set-cookie'],
        'header keys are lower case, exactly as B2 writes them - the page reads this object with the '
        + 'same code that reads a single answer\'s headers');
    assert.equal(parsed.headers['set-cookie'], 'trilium.sid=abc', 'the value is unchanged');
    assert.equal(parsed.headers['Content-Type'], undefined, 'the original casing does not survive as a second key');

    const big = filler(CHUNK + 1);
    const sized = JSON.parse(delivery.headAnswerText(206, {}, big.length));
    assert.equal(sized.chars, big.length, '`chars` equals the body length the frames will add up to');
    assert.ok(head.length < 512,
        'the head frame stays small on purpose (§4.2): the page must be able to know how big the '
        + 'answer is before it allocates anything. Got ' + head.length + ' characters');
});

// ---------------------------------------------------------------------------
// Reading the two ArkTS sources
// ---------------------------------------------------------------------------

function readSource(path, what) {
    assert.ok(existsSync(path), 'the ' + what + ' is missing: ' + path);
    const text = readFileSync(path, 'utf8');
    assert.ok(text.trim().length > 0, 'the ' + what + ' is empty: ' + path);
    return text;
}

/** Comment text may name a constant or a rule; code has to stand on its own. */
function stripComments(source) {
    return source
        .replace(/\/\*[\s\S]*?\*\//g, ' ')
        .replace(/(^|[^:\\])\/\/.*$/gm, '$1');
}

/**
 * The `{ ... }` block starting at `openIndex`, braces balanced, string literals skipped.
 *
 * Copied from `qa/T-09/host-http.test.mjs` and `qa/T-43/deliver-cap.test.mjs` so the three cases
 * that read ArkTS method bodies agree on what "the body of this method" means.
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

/** The body of one method, found by its signature, from source whose comments are stripped. */
function methodBody(code, signature, name) {
    const found = signature.exec(code);
    assert.ok(found !== null, 'the method is missing: ' + name);
    return blockAt(code, found.index + found[0].length - 1);
}

/** The body of a `catch (...)` block inside a method body. */
function catchBody(body) {
    const found = /catch\s*\([^)]*\)\s*\{/.exec(body);
    assert.ok(found !== null, 'the method has no catch block: ' + body.trim().slice(0, 200));
    return blockAt(body, found.index + found[0].length - 1);
}

// ---------------------------------------------------------------------------
// DoD 3 - `handleHttpRequest` answers a PreparedAnswer, and the decision comes first
// ---------------------------------------------------------------------------

test('DoD 3: the pure half is loadable by Node and free of the ArkTS-only shapes', () => {
    const code = stripComments(readSource(PLAN_PATH, 'delivery plan module'));
    assert.equal(/@ohos\.|@kit\./.test(code), false,
        'core/deliver-plan.ts imports a platform module. This file is imported by qa/T-46 in plain '
        + 'Node - one `@ohos.*` import and the case cannot run at all (the repository rule for every '
        + 'pure-logic file under core/)');
    assert.equal(/\benum\s+\w/.test(code), false,
        'an `enum` does not survive plain Node\'s type stripping: the three kind values are exported '
        + 'string constants (`DELIVERY_SINGLE` and friends)');
    assert.equal(/\bnamespace\s+\w/.test(code), false, 'no `namespace` in a pure-logic file');
    assert.equal(/export\s+default\b/.test(code), false,
        'no default export: the contract names the export, and a default would be a second way to '
        + 'reach the same function');
});

test('DoD 3: handleHttpRequest answers a PreparedAnswer - the plan is decided before the answer is built', () => {
    const code = stripComments(readSource(NATIVE_HTTP_PATH, 'native http transport'));

    const signature = /export\s+async\s+function\s+handleHttpRequest\s*\(\s*requestJson\s*:\s*string\s*\)\s*:\s*Promise<PreparedAnswer>\s*\{/;
    assert.ok(signature.test(code),
        'handleHttpRequest must answer `Promise<PreparedAnswer>` (contract §B0.1, ADR 0014, which '
        + 'replaces ADR 0008 §5.1 on this one point). Its name, its place and "never rejects" are '
        + 'unchanged - only the shape of what comes back is, because "how big is this answer" has to '
        + 'be known before the answer exists');

    const planAt = code.indexOf('planDelivery(');
    assert.ok(planAt >= 0, 'NativeHttp.ets never calls planDelivery: the split decision lives in '
        + 'core/deliver-plan.ts and this file is the only caller');
    const parseAt = code.indexOf('toContractResponse(');
    assert.ok(parseAt >= 0, 'NativeHttp.ets no longer builds a B2 answer through toContractResponse');
    assert.ok(planAt < parseAt,
        'the plan is decided AFTER the answer was assembled. That order is exactly the failure of '
        + '§4.6: `toContractResponse` parses the body as JSON, so a 60 MB body would be held three '
        + 'times over before anyone asked how big it was');

    // The single branch is v9, byte for byte: the same two calls in the same order.
    assert.match(code, /toContractResponse\(\s*raw\s*,\s*responseType\s*\)/,
        'the single branch must still build its answer with `toContractResponse(raw, responseType)`');
    assert.match(code, /text:\s*JSON\.stringify\(\s*answer\s*\)/,
        'and serialise it once, exactly as v9 did: `{"status":...,"headers":...,"data":...}` is what '
        + 'the page parses, and re-shaping it here would be a second answer format');
    assert.match(code, /body:\s*''\s*,\s*chars:\s*0/,
        '§B0.1: a single answer carries no body and no character count of its own - the answer text '
        + 'is the whole thing, and `chars` is only meaningful for a split or refused answer');
});

test('DoD 3: the split branch builds the head frame and carries the body through untouched', () => {
    const code = stripComments(readSource(NATIVE_HTTP_PATH, 'native http transport'));

    assert.match(code, /headAnswerText\(/,
        'the head frame must be built by core/deliver-plan.ts\'s headAnswerText, not by a JSON.stringify '
        + 'typed here: the page and the host agree on that shape (§4.2), so it has one author');
    assert.match(code, /body:\s*plan\.body/,
        'the body has to travel as the plan carries it - the raw text - otherwise §4.6 is broken again');
    assert.match(code, /chars:\s*plan\.chars/, 'the head frame\'s `chars` is the plan\'s body length');
    assert.match(code, /bounds:\s*plan\.bounds/, 'and the cut offsets travel with it, so the host does '
        + 'not recompute them at delivery time (two computations of one boundary is how a frame goes missing)');

    // The header half of B2 without the parse: §4.6's whole point. `arraybuffer` is the one
    // responseType that `toContractResponse` answers without touching `JSON.parse`.
    assert.match(code, /toContractResponse\(\s*raw\s*,\s*'arraybuffer'\s*\)/,
        'the split branch needs status and headers, and takes them with the responseType that cannot '
        + 'parse a body (`arraybuffer`). Taking them with `responseType` would parse the very body '
        + '§4.6 says must not be parsed');
    assert.equal(/JSON\.parse\(\s*(body|plan\.body|raw\.result)/.test(code), false,
        'the host parses the big body by hand. §4.6: the body is cut as text, exactly as it arrived');
});

// ---------------------------------------------------------------------------
// DoD 5 - deliverChunked(): one injection per frame, abandon on the first failure
// ---------------------------------------------------------------------------

const DELIVER_CHUNKED = /private\s+async\s+deliverChunked\s*\([^)]*\)\s*:\s*Promise<void>\s*\{/;

test('DoD 5: the method body injects one script per frame, in one loop, and the plan supplies the text', () => {
    const code = stripComments(readSource(RUNTIME_PATH, 'host runtime'));
    const body = methodBody(code, DELIVER_CHUNKED, 'deliverChunked()');

    assert.equal((body.match(/runJavaScriptExt\s*\(/g) ?? []).length, 1,
        'the method body must contain exactly ONE runJavaScriptExt call - the loop is in this method, '
        + 'one injection per frame (§4.4 Rules 13). A second call site would be a second delivery path '
        + 'nobody tests. Body: ' + body.trim());
    assert.match(body, /for\s*\(/,
        'and there is a loop: a split answer is several scripts, delivered by one method');
    assert.match(body, /seq\s*===\s*0/,
        'seq 0 is the head frame and every other seq is a body frame (§4.2)');
    assert.match(body, /prepared\.text/,
        'the seq 0 frame\'s text is the prepared head frame - the plan\'s `text`, which NativeHttp built');
    assert.match(body, /prepared\.bounds\[\s*seq\s*-\s*1\s*\]/,
        'a body frame is cut at bounds[seq-1]..bounds[seq]: that is what makes the frames add up to '
        + 'the body the plan decided on');
    assert.match(body, /prepared\.bounds\[\s*seq\s*\]/,
        'the end of the same segment. Taking it from anywhere else (a frame size, a second division) '
        + 'is how the last frame ends up short');
    assert.match(body, /__triliumHostDeliverChunk\(/,
        'the injected script calls the page global §B0.2 gives the frames');

    // §4.4 Rules 13: the four positional arguments, id and text embedded as JSON literals.
    assert.match(body, /__triliumHostDeliverChunk\('\s*\+\s*JSON\.stringify\(\s*requestId\s*\)/,
        'the id is embedded as a JSON string literal, exactly like the single-answer path: a body may '
        + 'contain anything, and an id is page text');
    assert.match(body, /JSON\.stringify\(\s*(payload|segment|text)\s*\)/,
        'the frame text is embedded as a JSON string literal too. Concatenating it into code would let '
        + 'a note\'s own content end the script and run whatever follows');
});

test('DoD 5: an injection that fails abandons the whole answer - no next frame, no retry', () => {
    const code = stripComments(readSource(RUNTIME_PATH, 'host runtime'));
    const body = methodBody(code, DELIVER_CHUNKED, 'deliverChunked()');
    const failed = catchBody(body);

    assert.match(failed, /\b(return|break)\b/,
        'the catch must leave the loop (§4.4 Rules 14): after a frame is lost the answer is already '
        + 'incomplete, and a half JSON is worse than none. Got: ' + failed.trim());
    assert.equal(/continue\s*;/.test(failed), false, 'the catch may not simply go on to the next frame');

    assert.match(failed, /'\[HOSTDELIVER\] chunk failed id='/,
        'a failed frame is named in the log with the pinned prefix, because that line is how a stuck '
        + 'sync is told apart from a slow one on the device');
    assert.match(failed, /seq=/, 'the line carries the frame number that failed');
    assert.match(failed, /total=/, 'and the total, so a reader knows how much of the answer is missing');
    assert.match(failed, /safeLogText\(/,
        'the id and the message go through the sanitiser before they reach hilog (Rules 11): a '
        + 'carriage return inside either would forge a whole extra evidence line');
});

test('DoD 5: deliver() is still ONE injection with no loop - the split lives in the new method only', () => {
    // The negative half of DoD 5, and the reason the split is a new method: `qa/T-43`'s assertion
    // "the ceiling was not turned into chunking" has to keep meaning what it says. That case is run
    // by the suite beside this one; this copy exists because this task is what could break it.
    const code = stripComments(readSource(RUNTIME_PATH, 'host runtime'));
    const body = methodBody(code,
        /private\s+async\s+deliver\s*\(\s*requestId\s*:\s*string\s*,\s*answerJson\s*:\s*string\s*\)\s*:\s*Promise<void>\s*\{/,
        'deliver()');

    assert.equal((body.match(/runJavaScriptExt\s*\(/g) ?? []).length, 1,
        'deliver() must still inject exactly one script. Body: ' + body.trim());
    assert.equal(/for\s*\(|while\s*\(|\.forEach\s*\(/.test(body), false,
        'deliver() must not loop: a second injection for one id is a second answer, and a sync push is '
        + 'not idempotent. Body: ' + body.trim());
    assert.match(body, /__triliumHostDeliver\(/, 'and it still calls the single-answer delivery point');
});

// ---------------------------------------------------------------------------
// DoD 6 - the one success line, and what it may contain
// ---------------------------------------------------------------------------

test('DoD 6: the success log is one line with chars/frames/ms, and the body never reaches hilog', () => {
    const code = stripComments(readSource(RUNTIME_PATH, 'host runtime'));
    const body = methodBody(code, DELIVER_CHUNKED, 'deliverChunked()');

    const lines = [...body.matchAll(/console\.info\(\s*'\[HOSTDELIVER\] id='[\s\S]*?\);/g)].map((match) => match[0]);
    assert.equal(lines.length, 1,
        'exactly one success line per delivered answer (§4.4 Rules 17). It is the device evidence T-48 '
        + 'counts, so a second one would double a frame count. Got ' + lines.length + ': ' + JSON.stringify(lines));

    const line = lines[0];
    assert.match(body, /safeLogText\(/,
        'the id is sanitised before it is logged: an id is page text, and a newline in it would forge '
        + 'a second evidence line (Rules 11, and the reason the M3 evidence is readable at all)');
    assert.match(line, /id='\s*\+\s*[A-Za-z_$][\w$]*/,
        'the line builds the id by concatenating the sanitised value it holds, not a literal');
    assert.match(body, /const\s+[\w$]+:\s*string\s*=\s*safeLogText\(/,
        'and that value is the sanitiser\'s output, computed once for every line this method writes');
    assert.match(line, /chars=/, 'and carries `chars` - the BODY\'s total characters, not a frame\'s size (§4.4)');
    assert.match(line, /frames=/, 'and `frames` - how many injections this answer took, which is how a '
        + 'reader tells the split route from the single one');
    assert.match(line, /ms=/, 'and `ms` - the host-side duration, because "how long did 26 frames take" '
        + 'is a question only the device can answer');
    assert.match(line, /prepared\.chars/, '`chars` must be the plan\'s body length');

    assert.equal(/\b(body|payload|segment)\b/.test(line), false,
        'the success line mentions the body or a frame\'s content. Rules 18: no body, no segment and '
        + 'no `data` object ever reaches hilog, whatever its size. Got: ' + line);
});
