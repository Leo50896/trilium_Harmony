// Unit case T-12 - the `kit` side of channel C: `entry/src/main/ets/core/kit-shape.ts` and the host
// files around it.
//
// Boundary contract: `docs/design/api/web-nativekit.md` (cited by rule name, never by document
// version). This file is the callee side of the contract: the request parser and validator, the
// method names, the named errors, the base64 ceiling, the single-flight state machine, and the
// two host facts the contract pins about the registration itself (`__kitProxy`, the async method
// table, the `permission` that limits it to the loopback origin).
//
// T-28 changed what "done" means for four of those items, and this file follows the documents rather
// than the old text: the user decided the app does not read the clipboard, so `readClipboard` left the
// method table, `READ_PASTEBOARD` left `module.json5`, and the vocabulary only the read produced
// (`E_PERMISSION`, `isPermissionGranted`, `KIND_EMPTY`) is gone with it. `answered` also became a
// bounded FIFO. Each case below that used to assert the read now asserts its ABSENCE - a deleted
// capability has to stay deleted, and an assertion that is merely removed asserts nothing at all.
// Authority: rule 12 of `docs/tasks/tasks.md` (QA changes an old case this job reddens); the decision
// itself is recorded in `docs/evidence/M4/T-12-clipboard.md` (T-28 corrections and §10).
//
// Task T-01 then deleted the biometric lock itself (2026-11-25): `authenticate` left the method table
// with `host/kit/UserAuth.ets` and `core/auth-gate.ts`, and `resources/base/element/string.json` - which
// held the prompt's reason - was deleted rather than emptied, because neither empty form compiles
// (ADR 0001). The same treatment follows here: the case that only measured C5's positive side (its
// title, its optional subtitle) had nothing left to measure and is gone, the `built` list that read
// `UserAuth.ets` lost that entry, and the two places that asserted the state of `string.json` and of the
// method table now assert three names and an absent file.
//
// The caller side is `qa/T-12/kit-client.test.mjs`. The split is the contract's own: §"Contract
// tests" gives one file per side.
//
// Two layers are measured here, and every case says which one:
//   - the pure half, `core/kit-shape.ts`, imported by plain Node with the types stripped - the same
//     way every other `core/` file is tested (`qa/T-08/http-shape.test.mjs`);
//   - the host half, `host/KitRouter.ets` and `host/kit/*.ets`, read as text and asserted on - the
//     way the host wiring is checked elsewhere in this suite (`qa/T-09/host-http.test.mjs`), because
//     plain Node cannot load an ArkTS file that imports `@ohos.*`.
//
// Red first. When this file was written neither file existed, so node stopped at the import below
// with ERR_MODULE_NOT_FOUND; the host cases failed with "the file is missing". Both reds are in the
// report. The task row's DoD item each case belongs to is named in the test title.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import {
    KIT_METHODS,
    MAX_BASE64_CHARS,
    MAX_ANSWER_CHARS,
    toKitError,
    parseKitCall,
    proxyPermission,
    decodedByteLength,
    isBase64TooLarge
} from '../../entry/src/main/ets/core/kit-shape.ts';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, '..', '..');
const etsRoot = join(repoRoot, 'entry', 'src', 'main', 'ets');
const kitShapePath = join(etsRoot, 'core', 'kit-shape.ts');
const kitShapeUrl = pathToFileURL(kitShapePath).href;
const routerPath = join(etsRoot, 'host', 'KitRouter.ets');
const clipboardPath = join(etsRoot, 'host', 'kit', 'Clipboard.ets');
const pickImagePath = join(etsRoot, 'host', 'kit', 'PickImage.ets');
const sharePath = join(etsRoot, 'host', 'kit', 'Share.ets');
const runtimePath = join(etsRoot, 'host', 'HostRuntime.ets');
const moduleJsonPath = join(repoRoot, 'entry', 'src', 'main', 'module.json5');
const stringJsonPath = join(repoRoot, 'entry', 'src', 'main', 'resources', 'base', 'element', 'string.json');

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

/** Comment text may name things the code may not; every source assertion strips comments first. */
function stripComments(source) {
    return source
        .replace(/\/\*[\s\S]*?\*\//g, ' ')
        .replace(/(^|[^:\\])\/\/.*$/gm, '$1');
}

/** One host file, comments stripped, with a named assertion when it is not there yet. */
function hostCode(path) {
    assert.ok(existsSync(path), 'the host file is missing: ' + path);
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

/** The `{ ... }` block starting at `openIndex`, braces balanced, string literals skipped. */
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

/**
 * The `{ ... }` body of the exported function named `name`, in `code`.
 *
 * The parameter list is skipped by counting parentheses before the body's brace is looked for, so a
 * destructured parameter could never be mistaken for the body. The return type sits between the two
 * and carries no brace, which is what makes "the first `{` after the parameter list" the body.
 */
function exportedBody(code, name) {
    const head = new RegExp('export\\s+async\\s+function\\s+' + name + '\\s*\\(').exec(code);
    assert.ok(head !== null, name + ' must still be exported as one async entry point');
    let depth = 0;
    let at = head.index + head[0].length - 1;      // on the opening parenthesis
    for (; at < code.length; at++) {
        const ch = code.charAt(at);
        if (ch === '(') {
            depth++;
        } else if (ch === ')') {
            depth--;
            if (depth === 0) {
                at++;
                break;
            }
        }
    }
    const open = code.indexOf('{', at);
    assert.notEqual(open, -1, 'the body of ' + name + ' never opens');
    return blockAt(code, open);
}

// ---------------------------------------------------------------------------
// Contract §Calls - the three method names that remain, and the errors that belong to them
// ---------------------------------------------------------------------------

test('DoD 3: the channel carries exactly the three methods that are still built', () => {
    // web-nativekit.md §Calls named five: C1 pickImage, C2 readClipboard, C3 writeClipboard, C4 share,
    // C5 authenticate. Task T-28 withdrew C2 - the user decided this app does not read the clipboard,
    // which is also why `READ_PASTEBOARD` left the manifest (its ACL made the whole bundle refuse to
    // install). Task T-01 then withdrew C5 with the biometric lock itself: `UserAuth.ets`,
    // `core/auth-gate.ts` and the `ACCESS_BIOMETRIC` declaration all left with it. So this case asserts
    // the whole of that narrowing, in both directions: deleting an entry is the change a dispatch table
    // can make in silence, and "the five are still five" was the assertion that would have hidden it.
    assert.deepEqual([...KIT_METHODS].sort(), ['pickImage', 'share', 'writeClipboard'],
        'the three methods that remain, and nothing else may be dispatchable');
    assert.equal(KIT_METHODS.length, 3, 'three methods, no more');
    assert.equal(KIT_METHODS.includes('readClipboard'), false,
        'readClipboard was withdrawn by T-28: it may not return without a decision that also restores ' +
        'the READ_PASTEBOARD declaration the installer refused');
    assert.equal(KIT_METHODS.includes('authenticate'), false,
        'authenticate was withdrawn by T-01 with the biometric lock: it may not return without a ' +
        'decision that also brings back the prompt, its manifest permission and its reason resource');
});

test('DoD 3: an unknown method is E_INVALID_REQUEST, not a silent success', () => {
    assert.throws(() => parseKitCall('rawPost', '{}'), namedError(/^E_INVALID_REQUEST: /));
    assert.throws(() => parseKitCall('', '{}'), namedError(/^E_INVALID_REQUEST: /));
    assert.throws(() => parseKitCall('constructor', '{}'), namedError(/^E_INVALID_REQUEST: /));
});

test('DoD 3: request text that is not a JSON object is E_INVALID_REQUEST', () => {
    // The method used to be `readClipboard`, and T-28 made that a case that passed for the WRONG
    // reason: parseKitCall checks the method name before it looks at the request text, so a withdrawn
    // name answers "unknown method" whatever the text is, and the object check below was never
    // reached. A live method is what puts the JSON rule back under measurement - and the detail is
    // asserted too, so a field refusal ("kind is required") cannot stand in for the object refusal.
    for (const broken of ['', 'not json', '[]', 'null', '"text"', 'null']) {
        assert.throws(() => parseKitCall('writeClipboard', broken), (error) => {
            assert.match(error.message, /^E_INVALID_REQUEST: /);
            assert.match(error.message, /the request (text|must be)/,
                'the refusal must be about the request text, not about a field of it, got: ' +
                error.message + ' for ' + JSON.stringify(broken));
            return true;
        }, 'this request text must be refused: ' + JSON.stringify(broken));
    }
});

test('DoD 3 / C2: readClipboard is refused by name, because C2 is no longer a capability', () => {
    // This case used to parse `readClipboard` and assert it kept its method name - the positive half
    // of C2. T-28 withdrew C2, so the half that survives is the refusal: a page still written against
    // the old contract must be told the name is unknown, and told WHICH name, rather than reaching a
    // path nobody maintains or hanging on a promise nothing will settle.
    assert.throws(() => parseKitCall('readClipboard', '{}'), (error) => {
        assert.match(error.message, /^E_INVALID_REQUEST: /,
            'an unknown method is named E_INVALID_REQUEST, got: ' + error.message);
        assert.match(error.message, /readClipboard/,
            'the refusal has to name the method it refused, or the page cannot tell a typo from a ' +
            'capability that was withdrawn');
        return true;
    });
});

test('DoD 3 / C1: pickImage requires a source, and only "camera" or "album"', () => {
    assert.throws(() => parseKitCall('pickImage', '{}'), namedError(/^E_INVALID_REQUEST: /),
        'source is mandatory: without it the host would have to guess which picker to open');
    assert.throws(() => parseKitCall('pickImage', '{"source":"screen"}'), namedError(/^E_INVALID_REQUEST: /));
    assert.equal(parseKitCall('pickImage', '{"source":"camera"}').source, 'camera');
    assert.equal(parseKitCall('pickImage', '{"source":"album"}').source, 'album');
});

test('DoD 3 / C3: writeClipboard requires kind, and the field that kind needs', () => {
    assert.throws(() => parseKitCall('writeClipboard', '{}'), namedError(/^E_INVALID_REQUEST: /),
        'kind is mandatory: a write with no kind cannot choose between text and image');
    assert.throws(() => parseKitCall('writeClipboard', '{"kind":"html"}'), namedError(/^E_INVALID_REQUEST: /));
    // kind=text owns its own field.
    assert.throws(() => parseKitCall('writeClipboard', '{"kind":"text"}'), namedError(/^E_INVALID_REQUEST: /));
    // kind=image owns two, and the format is pinned: the contract says PNG in, PNG out, no conversion.
    assert.throws(() => parseKitCall('writeClipboard', '{"kind":"image","base64":"AAEC"}'),
        namedError(/^E_INVALID_REQUEST: /), 'mimeType is mandatory for an image');
    assert.throws(
        () => parseKitCall('writeClipboard', '{"kind":"image","mimeType":"image/jpeg","base64":"AAEC"}'),
        namedError(/^E_INVALID_REQUEST: /), 'only image/png is accepted - no format conversion in the kit');
    assert.throws(() => parseKitCall('writeClipboard', '{"kind":"image","mimeType":"image/png"}'),
        namedError(/^E_INVALID_REQUEST: /), 'base64 is mandatory for an image');

    const text = parseKitCall('writeClipboard', '{"kind":"text","text":"hello"}');
    assert.equal(text.kind, 'text');
    assert.equal(text.text, 'hello');
    const image = parseKitCall('writeClipboard', '{"kind":"image","mimeType":"image/png","base64":"AAEC"}');
    assert.equal(image.kind, 'image');
    assert.equal(image.mimeType, 'image/png');
});

test('DoD 3 / C4: share requires a title, and text or fileUri', () => {
    assert.throws(() => parseKitCall('share', '{}'), namedError(/^E_INVALID_REQUEST: /));
    assert.throws(() => parseKitCall('share', '{"text":"body"}'), namedError(/^E_INVALID_REQUEST: /),
        'title is mandatory');
    assert.throws(() => parseKitCall('share', '{"title":"T"}'), namedError(/^E_INVALID_REQUEST: /),
        'a share with nothing to share is not a share');
    assert.equal(parseKitCall('share', '{"title":"T","text":"body"}').text, 'body');
    assert.equal(parseKitCall('share', '{"title":"T","fileUri":"file://x"}').fileUri, 'file://x');
});

// ---------------------------------------------------------------------------
// Contract §Format - base64, the 16 MB ceiling, and the 8 MB answer ceiling
// ---------------------------------------------------------------------------

test('DoD 5: base64 above 16 MB is E_TOO_LARGE and the answer carries the real byte count', () => {
    assert.equal(MAX_BASE64_CHARS, 16 * 1024 * 1024, 'the contract pins 16 MB for one image');
    const tooMany = 'A'.repeat(MAX_BASE64_CHARS + 4);
    let message = '';
    try {
        parseKitCall('writeClipboard', JSON.stringify({ kind: 'image', mimeType: 'image/png', base64: tooMany }));
        assert.fail('a base64 above 16 MB must be refused, not written to the system clipboard');
    } catch (error) {
        message = error.message;
    }
    assert.match(message, /^E_TOO_LARGE: /, 'the refusal must be named, got: ' + message);
    // The size it saw, not a rounded label: the page shows this to decide whether to downscale.
    assert.ok(message.includes(String(decodedByteLength(tooMany))),
        'the detail must carry the decoded byte count (' + decodedByteLength(tooMany) + '), got: ' + message);
});

test('DoD 5: decodedByteLength is exact for all four base64 remainders', () => {
    assert.equal(decodedByteLength(''), 0);
    assert.equal(decodedByteLength('AAEC'), 3);      // no padding
    assert.equal(decodedByteLength('AAA='), 2);      // one pad byte
    assert.equal(decodedByteLength('AA=='), 1);      // two pad bytes
    assert.equal(isBase64TooLarge('AAEC'), false);
    assert.equal(isBase64TooLarge('A'.repeat(MAX_BASE64_CHARS + 1)), true);
});

test('contract §Format: one answer may not exceed 8 MB, the same ceiling channel B has', () => {
    assert.equal(MAX_ANSWER_CHARS, 8 * 1024 * 1024);
});

test('contract §Format: toKitError keeps the "E_...: detail" shape and never loses the name', () => {
    // The sample name is a live one: `E_PERMISSION` was the refused-read name, and T-28 removed it
    // together with the read. A case that keeps quoting a name the shape no longer exports would keep
    // that vocabulary alive in the suite, which is the one place it must not linger.
    assert.deepEqual(toKitError('E_CANCELLED', 'the user closed the picker'),
        { error: 'E_CANCELLED: the user closed the picker' });
    assert.deepEqual(toKitError('', 'no name'), { error: 'E_INTERNAL: no name' },
        'a failure with no name is E_INTERNAL, never a bare sentence the page cannot branch on');
    assert.deepEqual(toKitError('E_BUSY', ''), { error: 'E_BUSY: ' });
});

// ---------------------------------------------------------------------------
// Contract §Rules 3 - one call at a time per capability
// ---------------------------------------------------------------------------

test('DoD 4: a capability is single-flight, and a finished call frees it again', async () => {
    const shape = await import(kitShapeUrl);
    assert.equal(typeof shape.beginCall, 'function',
        'kit-shape must provide beginCall(inFlight, method): the rule has to live where a unit case can reach it');
    assert.equal(typeof shape.endCall, 'function', 'kit-shape must provide endCall(inFlight, method)');
    // The capability named here is a live one. It used to be `readClipboard`, which still exercised
    // the rule (the two helpers are string-keyed) but taught the suite that a withdrawn name is a
    // capability - the one thing T-28 said it is not.
    const inFlight = {};
    assert.equal(shape.beginCall(inFlight, 'writeClipboard'), true, 'the first call owns the capability');
    assert.equal(shape.beginCall(inFlight, 'writeClipboard'), false,
        'a second call while the first is running must be refused with E_BUSY (contract §Rules 3)');
    shape.endCall(inFlight, 'writeClipboard');
    assert.equal(shape.beginCall(inFlight, 'writeClipboard'), true, 'after the end the capability is free again');
});

test('DoD 4: single-flight is per capability, not per channel', async () => {
    const shape = await import(kitShapeUrl);
    const inFlight = {};
    // The capability named here is a live one. It used to be `authenticate`, which T-01 removed with
    // the biometric lock (2026-11-25); `share` is the third name that still dispatches - a stub that
    // answers E_UNAVAILABLE, but a capability of this channel all the same, which is all the rule
    // needs. Naming a withdrawn method would keep teaching the suite that it exists.
    assert.equal(shape.beginCall(inFlight, 'share'), true);
    assert.equal(shape.beginCall(inFlight, 'writeClipboard'), true,
        'a write while a share is up is a different capability and must not be refused');
    assert.equal(shape.beginCall(inFlight, 'pickImage'), true);
    shape.endCall(inFlight, 'share');
    assert.equal(shape.beginCall(inFlight, 'share'), true);
});

// ---------------------------------------------------------------------------
// Contract §Rules 1 - each call is answered once
// ---------------------------------------------------------------------------

test('contract §Rules 1: one id is answered once; a second answer for it is dropped', async () => {
    // The rule is unchanged; the table that remembers it is. `firstAnswer(answered, id)` kept an entry
    // per call for the life of the process - an unbounded leak on a page that keeps calling - so T-28
    // replaced it with `firstAnswerBounded(book, id, limit)`, a FIFO of the last `MAX_ANSWERED_IDS`
    // ids. The one-answer promise is still what this case measures; what it no longer pretends is that
    // the book grows for ever.
    const shape = await import(kitShapeUrl);
    assert.equal(typeof shape.firstAnswerBounded, 'function',
        'kit-shape must provide firstAnswerBounded(answered, id, limit): "only answered once" is a ' +
        'rule of the callee, and it has to be reachable from a unit case');
    assert.equal(typeof shape.firstAnswer, 'undefined',
        'the unbounded firstAnswer must be gone, not kept beside the bounded one: two books is two ' +
        'answers to "was this id already answered"');

    const book = { ids: [] };
    assert.equal(shape.firstAnswerBounded(book, 'kit-42-1'), true, 'the first answer for an id is the answer');
    assert.equal(shape.firstAnswerBounded(book, 'kit-42-1'), false,
        'a second answer for the same id must be dropped: the promise is already settled');
    assert.equal(shape.firstAnswerBounded(book, 'kit-42-2'), true, 'a different id has its own answer');
});

test('contract §Rules 1: the answer book is a bounded FIFO, so it cannot grow unbounded', async () => {
    // The other half of §Rules 1: "answered once" is only safe to remember for as long as it can be
    // remembered. The limit is a parameter so the ceiling can be measured without 256 calls, and the
    // eviction is what proves it is a FIFO and not a record that silently stops recording.
    const shape = await import(kitShapeUrl);
    const book = { ids: [] };
    for (let index = 0; index < 4; index++) {
        assert.equal(shape.firstAnswerBounded(book, 'kit-9-' + index, 3), true,
            'each new id is a first answer while the book has room: ' + index);
    }
    assert.equal(book.ids.length, 3, 'the book stops at the limit it was given, got: ' + JSON.stringify(book.ids));
    assert.equal(shape.firstAnswerBounded(book, 'kit-9-3', 3), false, 'the newest id is still remembered');
    assert.equal(shape.firstAnswerBounded(book, 'kit-9-0', 3), true,
        'the oldest id was evicted, so it is no longer remembered - that is what a bounded book trades ' +
        'away, and it is why the limit may not become small enough for a live promise to be forgotten');
    assert.equal(book.ids.length, 3, 'and the book is still bounded after the eviction');
});

// ---------------------------------------------------------------------------
// DoD 1 - what the host registers, and the origin it is limited to
// ---------------------------------------------------------------------------

test('DoD 1: the permission policy pins the proxy to http://127.0.0.1:19281 and nothing else', () => {
    const policy = JSON.parse(proxyPermission(19281));
    const list = policy.javascriptProxyPermission.urlPermissionList;
    assert.equal(Array.isArray(list), true, 'the policy must be the SDK shape with a URL list, got: ' + JSON.stringify(policy));
    assert.deepEqual(list, [{ scheme: 'http', host: '127.0.0.1', port: '19281', path: '' }],
        'exactly one URL may reach the proxy, and it is the page this app serves itself');
    // The port is a parameter, never a second constant: two answers to "which origin is ours" is how
    // a boundary quietly stops matching the app it protects.
    assert.equal(JSON.parse(proxyPermission(4242)).javascriptProxyPermission.urlPermissionList[0].port, '4242');
});

test('DoD 1: KitRouter registers __kitProxy, with "call" in the async table and the loopback permission', () => {
    const code = hostCode(routerPath);

    const registration = /registerJavaScriptProxy\s*\(/.exec(code);
    assert.ok(registration !== null,
        'KitRouter must register the kit proxy with registerJavaScriptProxy: the contract names that call ' +
        '(web-nativekit.md §Style), and the Web component attribute in Index.ets belongs to the HTTP proxy');
    assert.match(code, /(['"])__kitProxy\1/,
        'the registered name is pinned by the contract: the page glue reads window.__kitProxy');

    const args = /registerJavaScriptProxy\s*\(([\s\S]*?)\)\s*;/.exec(code);
    assert.ok(args !== null, 'the registration call must be one statement this case can read');
    const flat = args[1].replace(/\s+/g, ' ');
    assert.match(flat, /\[\s*\]\s*,/, 'the synchronous method table must be empty: ' + flat);
    assert.match(flat, /\[\s*(['"])call\1\s*\]/, '"call" must be in the ASYNC method table: ' + flat);
    assert.match(flat, /proxyPermission\s*\(\s*LOOPBACK_PORT\s*\)/,
        'the permission comes from the contract-pinned policy built on the loopback port, not from a ' +
        'literal typed next to the call: ' + flat);
    assert.equal(/registerJavaScriptProxy\s*\([^)]*,\s*(['"])httpRequest\1/.test(code), false,
        'the kit proxy must not re-register the HTTP method: one name per channel');
});

test('DoD 1: the proxy method takes three parameters - method, requestId, requestJson - and returns nothing', () => {
    const code = hostCode(routerPath);
    const signature = /\bcall\s*\(\s*method\s*:\s*string\s*,\s*requestId\s*:\s*string\s*,\s*requestJson\s*:\s*string\s*\)\s*:\s*void\s*\{/.exec(code);
    assert.ok(signature !== null,
        'call must be `(method: string, requestId: string, requestJson: string): void` - the contract pins ' +
        'both the three parameters and the fact that the return value carries nothing');
});

// ---------------------------------------------------------------------------
// DoD 2 - the answer leaves through the ONE shared delivery point
// ---------------------------------------------------------------------------

test('DoD 2: the kit answer does not build its own injecting path', () => {
    const code = hostCode(routerPath);
    assert.equal(/runJavaScriptExt/.test(code), false,
        'KitRouter must not call runJavaScriptExt itself: channel C answers through the same delivery ' +
        'point channel B uses (web-nativekit.md §"与 B2 共用的送达点")');
    assert.equal(/__triliumHostDeliver\s*\(/.test(code), false,
        'KitRouter must not build the injected script: HostRuntime owns that string, and a second copy ' +
        'is a second delivery path to keep secure');
});

test('DoD 2: the one delivery point still lives in HostRuntime, and the kit callback reaches it', () => {
    const runtime = hostCode(runtimePath);
    const hits = [...runtime.matchAll(/__triliumHostDeliver\s*\(/g)];
    assert.equal(hits.length, 1, 'HostRuntime builds the delivered call exactly once, got ' + hits.length);
    const call = /KitRouter\s*\.\s*instance\s*\(\s*\)\s*\.\s*attach\s*\(([\s\S]*?)\)\s*;/.exec(runtime);
    assert.ok(call !== null, 'HostRuntime.attach must wire the kit router in');
    assert.ok(call[1].includes('deliver('),
        'the kit callback must hand its answer to HostRuntime.deliver - the same cap, the same log ' +
        'sanitising and the same __triliumHostDeliver call as channel B: ' + call[1]);
});

// ---------------------------------------------------------------------------
// DoD 9 / DoD 10 - the clipboard's own rules, and the one stub that stays
// ---------------------------------------------------------------------------

test('DoD 9: the clipboard host asks for no permission at all, because nothing is refused any more', () => {
    // DoD 9 read "没权限 → E_PERMISSION，不崩" - a rule about the READ, which was the only half that
    // needed `READ_PASTEBOARD` (`user_grant`, `system_basic`, and only held through an ACL that made
    // the installer refuse the whole bundle). T-28 withdrew the read, so the branch this item named
    // cannot happen. What is asserted is the whole of that narrowing, in both directions: the request
    // is gone, the permission name is gone, and the error name the refusal produced is gone too -
    // otherwise the next reader finds an `E_PERMISSION` branch and concludes the read still exists.
    const code = hostCode(clipboardPath);
    assert.equal(/requestPermissionsFromUser\s*\(/.test(code), false,
        'with no read there is nothing to grant: the clipboard host must not ask for a permission');
    assert.equal(/READ_PASTEBOARD/.test(code), false,
        'the withdrawn permission may not survive even as a name in this file');
    assert.equal(/E_PERMISSION/.test(code), false,
        'E_PERMISSION was the refused-read answer; kit-shape.ts no longer exports it, so a branch ' +
        'that still produced it would answer a name the page cannot match');
});

test('DoD 9 / C2: the clipboard host writes only, and keeps no read-side encoder', () => {
    // This case used to assert the PNG encoder the READ needed (`IMAGE_PNG`, `packing(`/`packToData(`).
    // With C2 gone there is no encoder here: a pixel map is written as one, and the PNG pin is
    // enforced where every request is parsed instead of in a second place.
    const code = hostCode(clipboardPath);
    assert.equal(/\bIMAGE_PNG\b/.test(code), false,
        'the read encoder used IMAGE_PNG; the write path takes a PixelMap, so the constant has no ' +
        'business here any more');
    assert.equal(/packing\s*\(|packToData\s*\(/.test(code), false,
        'packing a PixelMap into PNG bytes is what the read answered with: no read, no encoder');
    assert.match(code, /MIMETYPE_PIXELMAP/,
        'the write still puts a PixelMap on the clipboard - getting this file down to "text only" ' +
        'would drop the half of DoD 9 that survives');
    assert.equal(/'image\/jpeg'/.test(code), false, 'no second image format is offered: the contract pins PNG');

    // Where the PNG rule lives now: the parser refuses every other type, so the one place that decides
    // the format is the place both directions read.
    assert.throws(
        () => parseKitCall('writeClipboard', '{"kind":"image","mimeType":"image/jpeg","base64":"AAEC"}'),
        namedError(/^E_INVALID_REQUEST: /), 'only image/png is carried, and the parser is what says so');
});

test('DoD 10: share answers E_UNAVAILABLE and names why - the one stub that is the final answer', () => {
    // DoD 10 was written when THREE capabilities were stubs: PickImage.ets, Share.ets and UserAuth.ets.
    // Two of them have since been built (task T-13 reads the camera and the album, task T-17 shows the
    // system prompt), so `share` is the only one left, and it is not "not built yet" either: the user
    // cancelled system share in CRD 0006 ("T-16 分享不做"), together with the `systemShare` third-party
    // kit dependency it would have needed. That decision makes this stub the FINAL shape of this file,
    // not a placeholder waiting for its task - so the case asserts the thing that stays true forever:
    // the page is told the capability is unavailable, by the name it branches on, and told why.
    const code = hostCode(sharePath);
    assert.match(code, /E_UNAVAILABLE/,
        'share must answer E_UNAVAILABLE: the page branches on that name, and a success it cannot ' +
        'produce would be a share panel that never appears');
    assert.match(code, /export\s+async\s+function\s+\w+\s*\(/,
        'the file keeps one async entry point, so a future decision can replace a body and not a shape');

    // The detail is what a reader (and the page) sees, so it has to carry where the decision lives:
    // the task that owned the capability, or the fact that it was cancelled. A bare "unavailable"
    // leaves the next reader unable to tell "wait for it" from "stop asking".
    assert.match(code, /E_UNAVAILABLE[\s\S]{0,200}?(T-16|cancel|Cancel|取消)/,
        'the E_UNAVAILABLE detail must name the follow-up task or the cancellation (CRD 0006): ' +
        'without it nobody can tell a cancelled capability from an unfinished one');

    // CRD 0006 cancelled T-16 AND the dependency it needed. A platform kit import reappearing here
    // would be the cancelled capability being built without the approval a new dependency needs -
    // the one place that shows up is this file, so this is where it is caught.
    assert.equal(/from\s+['"]@(ohos|kit)\./.test(code), false,
        'the system share kit was cancelled with T-16 (CRD 0006): it must not come back without the ' +
        'PM approving a new dependency first');
});

test('DoD 10: pickImage no longer answers E_UNAVAILABLE as an unbuilt capability', () => {
    // The same item read from the other side, and the half this case got wrong before. A string check
    // ("E_UNAVAILABLE appears in the file") cannot tell an unfinished capability from a finished one:
    // it stayed green on PickImage.ets for the wrong reason - that file answers E_UNAVAILABLE when the
    // device has no picker to open - and it went red on UserAuth.ets for a capability that works. That
    // second half is history now: task T-01 deleted `authenticate` with the biometric lock (2026-11-25),
    // so `pickImage` is the one built capability this item can still be read against, and the list below
    // is one entry long instead of two.
    //
    // So what is asserted is the shape and the reason, not the presence of a string:
    //   1. the entry point must not OPEN with the stub's answer - a capability that is not built
    //      answers E_UNAVAILABLE before it asks the platform for anything, and that is its first return;
    //   2. no E_UNAVAILABLE in the body may say "not built" or name the task that was going to build it;
    //   3. the platform's own call must really be there, because that is what makes any remaining
    //      E_UNAVAILABLE a device fact ("this device has no picker") instead of a missing feature.
    const built = [
        {
            path: pickImagePath,
            entry: 'pickImage',
            task: 'T-13',
            // What "the capability exists" means here, in the platform's own names.
            platform: [
                [/cameraPicker\.pick\s*\(/, 'the system camera picker'],
                [/PhotoViewPicker/, 'the system photo picker']
            ]
        }
    ];

    for (const capability of built) {
        const code = hostCode(capability.path);
        const body = exportedBody(code, capability.entry);

        // 1. The stub's signature: E_UNAVAILABLE is the whole answer, reachable before any device work.
        const firstReturn = /\breturn\b([\s\S]{0,200}?);/.exec(body);
        assert.ok(firstReturn !== null, capability.entry + ' must answer with a return');
        assert.equal(/E_UNAVAILABLE/.test(firstReturn[1]), false,
            capability.entry + ' still opens with the stub answer ("' + firstReturn[1].trim() +
            '"): the first thing a built capability returns cannot be "this does not exist"');

        // 2. The stub's reason: E_UNAVAILABLE may stay where it is a device fact, never as "not built".
        for (const hit of body.matchAll(/E_UNAVAILABLE/g)) {
            const after = body.substring(hit.index, hit.index + 200);
            assert.equal(/not implemented|not built|尚未|未实现|T-\d\d/.test(after), false,
                capability.entry + ' still refuses this capability as unbuilt (task ' + capability.task +
                ' built it): ' + after.replace(/\s+/g, ' '));
        }

        // 3. The real capability, in the platform's own call names.
        for (const [pattern, what] of capability.platform) {
            assert.match(code, pattern,
                capability.entry + ' must still call ' + what + ': without it the capability would ' +
                'have nothing to answer with but E_UNAVAILABLE');
        }
    }
});

// ---------------------------------------------------------------------------
// DoD 6 - the permission is declared where the installer reads it
// ---------------------------------------------------------------------------

test('DoD 6: READ_PASTEBOARD is not declared at all, and INTERNET survives', () => {
    // DoD 6 asked for the declaration with a `reason` resource and a `usedScene`, and it spent three
    // device rounds BLOCKED on the ACL (evidence `docs/evidence/M4/T-12-clipboard.md` §1): the
    // permission is `user_grant` at `system_basic`, and with the declaration in place the installer
    // refused the whole bundle (`9568289 … PermissionName: ohos.permission.READ_PASTEBOARD`). The ACL
    // was granted, the declaration went back in, and then T-28 withdrew the read altogether - so the
    // entry must now be absent. This case is the guard on the absent state, including the two ways it
    // can half-come-back: a dangling `$string:` reference, and a reason resource left behind.
    assert.ok(existsSync(moduleJsonPath), 'module.json5 is missing');
    // Comments stripped: the file records the whole history by quoting the entry, and a case that
    // matched inside that record would count a comment as a declaration.
    const source = stripComments(readFileSync(moduleJsonPath, 'utf8'));
    const declarations = [...source.matchAll(/"name"\s*:\s*"ohos\.permission\.READ_PASTEBOARD"/g)];
    assert.equal(declarations.length, 0,
        'READ_PASTEBOARD was withdrawn by T-28: a declaration here makes the bundle uninstallable ' +
        '(9568289), which is a failure nobody sees until the device round trip');
    assert.equal(/permission_read_pasteboard_reason/.test(source), false,
        'no declaration may reference the read\'s reason resource: a $string: name with nothing ' +
        'behind it fails at install time');

    // The permission the app already had must survive: T-01 declared it and sync cannot work without it.
    assert.match(source, /"name"\s*:\s*"ohos\.permission\.INTERNET"/, 'INTERNET must stay declared');

    // And the reason resource itself is gone, so it cannot be re-declared by pointing at it again.
    // This used to assert that `string.json` still existed and that the read's reason was not the one
    // inside it. Task T-01 deleted the file outright (ADR 0001): the biometric reason
    // `permission_access_biometric_reason` was its only entry, and once the lock went there was nothing
    // left to put in it - an emptied `{"string": []}` is refused by the resource compiler (`11203005`)
    // and `{}` by `11203006`, while a missing file builds. So the resource is absent in the strongest
    // available sense: there is no file left to declare from, and that is what this asserts. The
    // assertion is on existence, not on contents, because a case that reads a file it has just said
    // must not be there would be red for the wrong reason.
    assert.equal(existsSync(stringJsonPath), false,
        'the string resource file must not exist any more: ' + stringJsonPath + ' (ADR 0001 - the ' +
        'read\'s reason and the lock\'s reason were what it held, and neither empty form compiles, so ' +
        'a file here is either a reason kept alive or a build that cannot run)');
});

test('DoD 9: the read\'s grant helper is gone, and nothing decides a permission in this file', async () => {
    // `isPermissionGranted(authResults)` existed to keep the read's refusal branch testable without a
    // device. With the read withdrawn there is no branch to keep testable, and a helper kept "just in
    // case" is exactly how a withdrawn capability gets re-wired without a decision.
    const shape = await import(kitShapeUrl);
    assert.equal(typeof shape.isPermissionGranted, 'undefined',
        'the grant helper must be gone with the read: kit-shape.ts no longer exports it');
    assert.equal(shape.AUTH_RESULT_GRANTED, undefined,
        'and so is the platform code it compared against');

    const code = hostCode(clipboardPath);
    assert.equal(/isPermissionGranted\s*\(/.test(code), false,
        'Clipboard.ets must not call a decision helper that no longer exists - the write path asks ' +
        'the platform for nothing');
});

// ---------------------------------------------------------------------------
// The repository's own rules for a pure-logic file
// ---------------------------------------------------------------------------

test('rules: kit-shape.ts stays loadable by plain Node - no @ohos, no enum, no namespace, no default export', () => {
    const source = readFileSync(kitShapePath, 'utf8');
    const code = stripComments(source);
    assert.equal(/from\s+['"]@(ohos|kit)\./.test(code), false,
        'core/ files may not import a platform module: the unit case loads this file with plain Node');
    assert.equal(/\benum\s+\w/.test(code), false, 'no enum (arkts has enough trouble with them)');
    assert.equal(/\bnamespace\s+\w/.test(code), false, 'no namespace');
    assert.equal(/export\s+default\b/.test(code), false, 'no default export: the names are imported by name');
});
