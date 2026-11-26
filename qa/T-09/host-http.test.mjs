// Unit case T-09 - the page side of channel B: `compatibility/overlay/standalone/30-bridge-http.js`.
//
// Boundary contract: docs/design/api/web-network.md, channel B (cited by rule name, never by document
// version). This file is the caller side of B0.1/B0.3: the glue creates `window.__triliumHostApi`,
// whose `http` is an object-in/object-out function that calls the host's `httpRequest(text)` proxy
// method and parses the answer. T-08 (`core/http-shape.ts`, `host/NativeHttp.ets`) is the callee.
//
// Three layers are in play, and the case says which one it is talking about every time:
//
//   - the engine (worker) - sends `{type:"HTTP_REQUEST", id, request}`; not ours, not driven here;
//   - upstream `apps/standalone/src/local-bridge.ts:599-616` - the relay between them. It is OTHER
//     PEOPLE'S CODE, so it is copied into `relay()` below rather than imported: the glue's contract is
//     to hand that relay something it can turn into `{type:"HTTP_RESPONSE", id, ...}`;
//   - our glue and the host proxy - what every case here measures, against a fake proxy.
//
// Red first. When this file was written, `30-bridge-http.js` did not exist, so the first case failed
// with "the bridge is missing" / an import error. That is the expected red and it is in the report.
//
// The task row's DoD item each case belongs to is named in the test title.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, '..', '..');
const overlayDir = join(repoRoot, 'compatibility', 'overlay', 'standalone');
const bridgePath = join(overlayDir, '30-bridge-http.js');
const runtimePath = join(repoRoot, 'entry', 'src', 'main', 'ets', 'host', 'HostRuntime.ets');

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

/**
 * A stand-in for the host's proxy object (`window.__triliumHost`, created by the `javaScriptProxy`
 * attribute in `pages/Index.ets`).
 *
 * `calls` is the point of the fake: it records the exact text the glue handed the proxy, so "the
 * request shape matches field by field" and "there is no retry" are counted rather than inferred.
 * `answer` is the text the native side would return - B2 on success, B3's `{"error":...}` on failure.
 */
function fakeProxy(answer = '{"status":200,"headers":{},"body":""}') {
    const calls = [];
    const host = {
        httpRequest(requestId, requestJson) {
            calls.push({ id: requestId, text: requestJson });
            if (answer !== null) {
                // The host answers by calling into the page, which is what `runJavaScriptExt` does -
                // `__triliumHostDeliver` is the shared delivery point the host calls (B0.2 v5).
                queueMicrotask(() => {
                    const page = globalThis.window;
                    if (page !== undefined && page.__triliumHostApi !== undefined) {
                        page.__triliumHostDeliver(requestId, answer);
                    }
                });
            }
            // What ArkWeb really returns for an async proxy method on this device: a dispatch code, not
            // a Promise. The answer never travels through this value, so the glue must not read it.
            return 0;
        }
    };
    return { calls, host };
}

/**
 * Upstream's relay, copied from `apps/standalone/src/local-bridge.ts:599-616`.
 *
 * The real one is `nativeHttpHandler(request).then(response => postMessage({type:"HTTP_RESPONSE", id,
 * ...response})).catch(err => postMessage({type:"HTTP_RESPONSE", id, error: err.message}))`. The
 * promise chain is written as `try`/`catch` here because both spellings answer identically for these
 * cases; what must stay identical is WHERE the spread and the `error` field sit, because that is what
 * the worker reads.
 */
async function relay(httpFunction, message) {
    const { id, request } = message;
    try {
        const response = await httpFunction(request);
        return { type: 'HTTP_RESPONSE', id, ...response };
    } catch (error) {
        return { type: 'HTTP_RESPONSE', id, error: error instanceof Error ? error.message : String(error) };
    }
}

/**
 * Runs `run` with `page` standing in for the page's `window`, and removes it afterwards.
 *
 * The glue reads `window` at call time on purpose (the host proxy is installed by the host, not by
 * us), so a case has to hold the window up for the whole scenario - install, call, assert - not only
 * while installing.
 */
async function withPage(page, run) {
    globalThis.window = page;
    try {
        return await run();
    } finally {
        delete globalThis.window;
    }
}

/** The overlay module, loaded by path so a missing file fails the case that needs it, not the run. */
async function loadBridge() {
    assert.ok(existsSync(bridgePath), 'the outbound HTTP glue is missing: ' + bridgePath);
    return await import(pathToFileURL(bridgePath).href);
}

/** A B1 request, the shape the engine hands the relay (`bridged_request_provider.ts`). */
function request(overrides = {}) {
    return {
        method: 'POST',
        url: 'https://notes.example.com/bundle/login',
        headers: { 'Content-Type': 'application/json', Cookie: 'trilium.sid=abc' },
        body: '{"username":"alice","password":"secret"}',
        responseType: 'text',
        ...overrides
    };
}

// ---------------------------------------------------------------------------
// A module, not a script: this file must stay loadable under Node
// ---------------------------------------------------------------------------

test('source: 30-bridge-http.js is an ES module Node can import, and importing it creates no page global', async () => {
    // Node has no `window`, so a top-level touch of it throws at import - which is the same failure a
    // browser would produce if this ran before there were a document. The overlay scripts are ES
    // modules injected into `<head>` (compatibility/README.md), and the build packs them by listing the
    // directory, so "importable" is the only shape that also stays testable here.
    assert.equal('window' in globalThis, false, 'precondition: no window is up while the module is imported');
    const bridge = await loadBridge();
    assert.equal(typeof bridge.install, 'function', 'the glue must export install()');
    assert.equal(typeof bridge.http, 'function', 'the glue must export the transport it puts on the api');
    assert.equal('__triliumHostApi' in globalThis, false,
        'importing the module must not create a page global; install() is what does that, when there is a window');
});

// ---------------------------------------------------------------------------
// DoD 1 - the request shape, field by field
// ---------------------------------------------------------------------------

test('DoD 1: HTTP_REQUEST in -> the same method/url/headers/body/responseType out to the proxy', async () => {
    const { calls, host } = fakeProxy();
    const page = { __triliumHost: host };
    const sent = request();

    await withPage(page, async () => {
        const api = (await loadBridge()).install();
        // The relay is what upstream will run: the message is the worker's, the glue sees `msg.request`.
        const message = await relay(api.http, { type: 'HTTP_REQUEST', id: 7, request: sent });
        assert.equal(message.type, 'HTTP_RESPONSE');
        assert.equal(message.id, 7);
        assert.equal(message.status, 200, 'a B2 answer must reach the worker: ' + JSON.stringify(message));
    });

    assert.equal(calls.length, 1, 'one request is sent to the native proxy exactly once');
    const received = JSON.parse(calls[0].text);
    for (const field of ['method', 'url', 'headers', 'body', 'responseType']) {
        assert.deepEqual(received[field], sent[field],
            'field "' + field + '" came out of the glue different from how it went in: ' + calls[0].text);
    }
    // The body travels as it is: the engine already serialised it, and a second JSON.stringify would
    // hand the server a quoted string instead of the object it posted.
    assert.equal(typeof received.body, 'string', 'body must stay a string');
    assert.equal(received.body, sent.body, 'body must be passed through untouched');
    assert.notEqual(received.body, JSON.stringify(sent.body), 'body must not be serialised a second time');
});

test('DoD 1: a request with no responseType reaches the proxy with the documented default "text"', async () => {
    const { calls, host } = fakeProxy();
    const page = { __triliumHost: host };

    await withPage(page, async () => {
        const api = (await loadBridge()).install();
        await api.http({ method: 'GET', url: 'https://notes.example.com/api/sync/stats', headers: {} });
    });

    const received = JSON.parse(calls[0].text);
    assert.equal(received.responseType, 'text', 'B1 defaults responseType to "text", and native is told so explicitly');
    assert.equal(received.method, 'GET');
    assert.equal(received.url, 'https://notes.example.com/api/sync/stats');
    assert.deepEqual(received.headers, {});
    assert.equal('body' in received, false,
        'a request with no body must not grow an empty one: B1 makes body optional, and an invented "" ' +
        'would send a body on a GET');
});

test('DoD 1: "arraybuffer" is passed through as the request asked for it', async () => {
    const { calls, host } = fakeProxy('{"status":200,"headers":{},"body":"AAEC"}');
    const page = { __triliumHost: host };

    await withPage(page, async () => {
        const api = (await loadBridge()).install();
        const response = await api.http(request({ method: 'GET', responseType: 'arraybuffer', body: undefined }));
        assert.equal(response.body, 'AAEC', 'B2 keeps a binary body as base64 in `body`');
    });

    assert.equal(JSON.parse(calls[0].text).responseType, 'arraybuffer',
        'the glue must not rewrite a response type the engine chose');
});

// ---------------------------------------------------------------------------
// DoD 2 - a named error becomes a thrown Error, and reaches the worker as a string
// ---------------------------------------------------------------------------

test('DoD 2: {"error":"E_NETWORK: down"} becomes Error("E_NETWORK: down") and a string `error` at the worker', async () => {
    const { calls, host } = fakeProxy('{"error":"E_NETWORK: down"}');
    const page = { __triliumHost: host };

    await withPage(page, async () => {
        const api = (await loadBridge()).install();

        // First: the glue itself. B3 - the host does not reject, the glue throws.
        await assert.rejects(() => api.http(request()), (error) => {
            assert.equal(error instanceof Error, true, 'the glue must throw an Error');
            assert.equal(error.name, 'Error', 'a plain Error is what B3 names');
            assert.equal(error.message, 'E_NETWORK: down', 'the message is the code and detail, unchanged');
            return true;
        }, 'the glue must turn {"error":...} into a thrown Error');

        // Then: what the worker actually receives, through upstream's own catch.
        const message = await relay(api.http, { type: 'HTTP_REQUEST', id: 7, request: request() });
        assert.deepEqual(message, { type: 'HTTP_RESPONSE', id: 7, error: 'E_NETWORK: down' });
        assert.equal(typeof message.error, 'string',
            'the worker reads `error` as a string; an Error object would cross the postMessage as {}');
        assert.equal(message.error instanceof Error, false);
    });

    assert.equal(calls.length, 2, 'the two calls above are two requests, not a retry');
});

// ---------------------------------------------------------------------------
// The rest of the caller side of the contract: B2 passes through unchanged
// ---------------------------------------------------------------------------

test('contract: a B2 answer reaches the worker unchanged, with `data` already parsed', async () => {
    const answer = '{"status":200,"headers":{"content-type":"application/json","set-cookie":"trilium.sid=abc"},' +
        '"data":{"auth":{"ok":true},"token":"t"}}';
    const { host } = fakeProxy(answer);
    const page = { __triliumHost: host };

    await withPage(page, async () => {
        const api = (await loadBridge()).install();
        const message = await relay(api.http, { type: 'HTTP_REQUEST', id: 7, request: request() });
        assert.deepEqual(message, {
            type: 'HTTP_RESPONSE',
            id: 7,
            status: 200,
            headers: { 'content-type': 'application/json', 'set-cookie': 'trilium.sid=abc' },
            data: { auth: { ok: true }, token: 't' }
        });
        assert.equal(typeof message.data, 'object',
            'B2 puts an already-parsed object in `data`; the glue must hand it on without parsing or ' +
            're-serialising it (bridged_request_provider.ts:106-113)');
        assert.equal('body' in message, false, 'a JSON answer carries `data`, not `body`');
    });
});

// ---------------------------------------------------------------------------
// DoD 4 - no retry
// ---------------------------------------------------------------------------

test('DoD 4: one call reaches the proxy once, two calls reach it twice - never a third', async () => {
    const { calls, host } = fakeProxy();
    const page = { __triliumHost: host };

    await withPage(page, async () => {
        const api = (await loadBridge()).install();
        await api.http(request());
        assert.equal(calls.length, 1,
            'a single request must reach the native proxy exactly once: a push to the sync server is ' +
            'not idempotent, so a silent second attempt applies the same change twice (B, Delivery)');
        await api.http(request());
        assert.equal(calls.length, 2, 'the second call is a second request, not a retry of the first');
        assert.equal(calls[0].text, calls[1].text, 'both calls send the same request text - nothing is rewritten between them');
    });

    // An answer that failed must not be sent again either: that is the case a retry loop is written for.
    const failing = fakeProxy('{"error":"E_NETWORK: down"}');
    const failingPage = { __triliumHost: failing.host };
    await withPage(failingPage, async () => {
        const api = (await loadBridge()).install();
        await assert.rejects(() => api.http(request()));
    });
    assert.equal(failing.calls.length, 1, 'a failed request is reported, not retried');
});

// ---------------------------------------------------------------------------
// DoD 5 - a missing bridge is a named error, never a TypeError
// ---------------------------------------------------------------------------

test('DoD 5: with window.__triliumHost undefined the glue answers E_UNAVAILABLE and throws no TypeError', async () => {
    const page = { __triliumHost: undefined };

    await withPage(page, async () => {
        const api = (await loadBridge()).install();

        let answer;
        try {
            answer = await api.http(request());
        } catch (error) {
            assert.equal(error instanceof TypeError, false,
                'the glue threw a TypeError (' + error.message + ') instead of answering: reading ' +
                '`window.__triliumHost.httpRequest` on an undefined host is exactly this failure');
            assert.fail('the glue threw ' + error + ' instead of answering {"error":"E_UNAVAILABLE: ..."}');
        }
        assert.equal(typeof answer, 'object', 'the answer is an object, like every other answer of this transport');
        assert.match(answer.error, /^E_UNAVAILABLE: /, 'B3 has no name for "no transport"; the caller side uses this one');
        assert.equal(typeof answer.error, 'string');

        // And the worker gets the same named error, through upstream's own catch.
        const message = await relay(api.http, { type: 'HTTP_REQUEST', id: 7, request: request() });
        assert.deepEqual(message, { type: 'HTTP_RESPONSE', id: 7, error: answer.error });
        assert.equal(typeof message.error, 'string');
    });
});

test('DoD 5: a host object without httpRequest is the same named error, not a TypeError', async () => {
    const page = { __triliumHost: {} };

    await withPage(page, async () => {
        const api = (await loadBridge()).install();
        const answer = await api.http(request());
        assert.match(answer.error, /^E_UNAVAILABLE: /);
    });
});

test('DoD 5: called with no window at all, the transport still answers instead of throwing', async () => {
    // The browser always has a window; this is the Node-side shape of the same branch, and it keeps
    // the "never a TypeError" promise true even if the glue is reached before the page exists.
    assert.equal('window' in globalThis, false, 'precondition: no window is up');
    const api = await loadBridge();
    const answer = await api.http(request());
    assert.match(answer.error, /^E_UNAVAILABLE: /);
});

// ---------------------------------------------------------------------------
// DoD 3 - ownership, as the source states it
// ---------------------------------------------------------------------------

/** Comment text may name the two globals this file must not create; code may not. */
function stripComments(source) {
    return source
        .replace(/\/\*[\s\S]*?\*\//g, ' ')
        .replace(/(^|[^:\\])\/\/.*$/gm, '$1');
}

/** `window.__x = 鈥, `globalThis.__x = 鈥, `self["__x"] = 鈥 - the shapes that CREATE a page global. */
function assignmentTo(name) {
    return new RegExp('(?:window|globalThis|self)\\s*(?:\\.\\s*' + name + '|\\[\\s*[\'"]' + name +
        '[\'"]\\s*\\])\\s*=(?!=)');
}

/**
 * The `{ ... }` block starting at `openIndex`, braces balanced, string literals skipped.
 *
 * Copied from the other host-wiring cases (`qa/T-06b/case-05-back-wiring.test.mjs`) so the four cases
 * that read ArkTS text agree on what "the body of this method" means.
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

test('DoD 3: the file creates window.__triliumHostApi and creates neither name that belongs to somebody else', () => {
    const source = readFileSync(bridgePath, 'utf8');
    const code = stripComments(source);

    assert.match(code, assignmentTo('__triliumHostApi'),
        '30-bridge-http.js is the one file that creates window.__triliumHostApi (web-network.md B0.2). ' +
        'Without it upstream main.ts finds no transport and the sync engine stays on fetch()');

    // `window.__triliumHost` is the host's: the `javaScriptProxy` attribute in `pages/Index.ets` creates
    // it. This file may read it (it has to, to call `httpRequest`) and must never assign to it.
    assert.equal(assignmentTo('__triliumHost').test(code), false,
        '30-bridge-http.js assigns to window.__triliumHost. That global is created by the host\'s ' +
        'javaScriptProxy attribute; a page-side copy would be a second, fake transport');

    // `triliumRequestBridge` must not be created by anyone (ADR 0006 v4): upstream main.ts reads it to
    // choose the native request bridge, which unregisters the service worker that answers the local
    // API prefix. Its absence is what keeps channel A alive.
    assert.equal(/\btriliumRequestBridge\b/.test(code), false,
        '30-bridge-http.js mentions triliumRequestBridge in code. Creating it ends the service worker ' +
        '(ADR 0006 v4, ADR 0009); naming it in a comment is fine, in code it is not');

    // The only other name it may touch under __triliumHost* is the api object it owns.
    for (const match of code.matchAll(/\b__triliumHost\w*/g)) {
        assert.ok(['__triliumHost', '__triliumHostApi', '__triliumHostDeliver'].includes(match[0]),
            '30-bridge-http.js mentions ' + match[0] + ', which is not one of the three names B0.2 gives it');
    }
});

test('DoD 3: install() appends the http field to an existing api object instead of replacing it', async () => {
    // The empty-page case first: nothing exists, so the glue is the creator.
    const empty = {};
    await withPage(empty, async () => {
        const api = (await loadBridge()).install();
        assert.equal(empty.__triliumHostApi, api, 'install() must answer the api object it created');
        assert.equal(typeof api.http, 'function', 'install() must put the transport on the api it created');
    });

    // Now the case the task row names: `10-host-core.js` (or any later script) already made the object,
    // or already put its own field on it. Appending is allowed; a whole-object reassignment would throw
    // away every other field - the kit transport T-12 adds lives here too.
    const kit = () => ({ status: 'kit' });
    const existing = { kit };
    const page = { __triliumHostApi: existing };
    await withPage(page, async () => {
        const api = (await loadBridge()).install();
        assert.equal(page.__triliumHostApi, existing,
            'window.__triliumHostApi must stay the same object: nobody may reassign it wholesale (B0.2)');
        assert.equal(api, existing, 'install() answers the object it appended to');
        assert.equal(page.__triliumHostApi.kit, kit, 'a field somebody else put there must survive');
        assert.equal(typeof page.__triliumHostApi.http, 'function', 'http is added to the existing object');
    });
});

// ---------------------------------------------------------------------------
// The host end of the chain - the `httpRequest` proxy method on HostRuntime
// ---------------------------------------------------------------------------

test('wiring: HostRuntime.httpRequest sends the request, then hands the answer to the page by id', () => {
    assert.ok(existsSync(runtimePath), 'the host runtime is missing: ' + runtimePath);
    const code = stripComments(readFileSync(runtimePath, 'utf8'));

    // `httpRequest` is the name the page calls; `handleHttpRequest` is the function behind it. ADR 0008
    // section 5 keeps the two apart on purpose: `handleHttpRequest` is never registered anywhere.
    assert.match(code, /import\s*\{[^}]*\bhandleHttpRequest\b[^}]*\}\s*from\s*['"]\.\/NativeHttp['"]/,
        'HostRuntime must import handleHttpRequest from ./NativeHttp: it is the T-08 callee, and the '
        + 'proxy method wraps it - not a second implementation');

    const declarations = [...code.matchAll(/\bhttpRequest\s*\(/g)];
    assert.equal(declarations.length, 1,
        'HostRuntime declares httpRequest ' + declarations.length + ' time(s). The proxy is registered by '
        + 'name, so a second declaration is a second answer about who sends the request');

    // The signature is the contract's: an id the page chose, the B1 request text, and NO return value
    // the page could read - ArkWeb hands the page a dispatch code instead of a Promise on this device.
    const signature = /httpRequest\s*\(\s*requestId\s*:\s*string\s*,\s*requestJson\s*:\s*string\s*\)\s*:\s*void\s*\{/.exec(code);
    assert.ok(signature !== null,
        'HostRuntime.httpRequest must be `(requestId: number, requestJson: string): Promise<void>` '
        + '(web-network.md v5 B0.1). It answers through `runJavaScriptExt`, not through its return value');

    const body = blockAt(code, signature.index + signature[0].length - 1);
    assert.ok(body.includes('answer(requestId, requestJson)'),
        'the request must be handed to the answer path together with its id: ' + body.trim());
    const answerSignature = /private\s+async\s+answer\s*\(\s*requestId\s*:\s*string\s*,\s*requestJson\s*:\s*string\s*\)\s*:\s*Promise<void>\s*\{/.exec(code);
    assert.ok(answerSignature !== null, 'HostRuntime needs one `answer(requestId, requestJson)` behind the proxy method');
    const answerBody = blockAt(code, answerSignature.index + answerSignature[0].length - 1);
    assert.ok(answerBody.includes('deliver('),
        'the answer must be handed back through the delivery path: ' + answerBody.trim());
    assert.ok(answerBody.includes('MAX_DELIVER_CHARS') && answerBody.includes('E_TOO_LARGE'),
        'an answer above the cap must be refused by name (E_TOO_LARGE), not truncated: ' + answerBody.trim());
    // The callee itself: one place calls handleHttpRequest, and a rejection (which the T-08 contract says
    // never happens) still leaves the page with a named failure instead of a promise nobody settles.
    const ask = /private\s+async\s+ask\s*\(\s*requestJson\s*:\s*string\s*\)\s*:\s*Promise<PreparedAnswer>\s*\{/.exec(code);
    assert.ok(ask !== null, 'HostRuntime needs one `ask(requestJson)` that calls the native transport');
    const askBody = blockAt(code, ask.index + ask[0].length - 1);
    assert.ok(askBody.includes('handleHttpRequest(requestJson)'),
        'ask() must hand the request text to handleHttpRequest unchanged: ' + askBody.trim());
    assert.ok(askBody.includes('catch') && askBody.includes('E_INTERNAL'),
        'a rejection from the transport must become a named E_INTERNAL answer, not a page left waiting: '
        + askBody.trim());

    // Above this many characters the answer is refused rather than embedded in a script string: the
    // transport's own body ceiling is 100 MB and the answer travels base64-encoded inside a script.
    const cap = /MAX_DELIVER_CHARS\s*:\s*number\s*=\s*16\s*\*\s*1024\s*\*\s*1024\s*;/.exec(code);
    assert.ok(cap !== null,
        'MAX_DELIVER_CHARS must be 16 * 1024 * 1024: one injected answer is one script string, and a '
        + 'bigger one is a contract change (chunking), not a constant');
    const deliver = /private\s+async\s+deliver\s*\(\s*requestId\s*:\s*string\s*,\s*answerJson\s*:\s*string\s*\)\s*:\s*Promise<void>\s*\{/.exec(code);
    assert.ok(deliver !== null, 'HostRuntime needs one `deliver(requestId, answerJson)` that does the injecting');
    const deliverBody = blockAt(code, deliver.index + deliver[0].length - 1);
    assert.ok(deliverBody.includes('runJavaScriptExt'),
        'the answer reaches the page through runJavaScriptExt: ' + deliverBody.trim());
    assert.ok(deliverBody.includes('__triliumHostDeliver('),
        'the injected script must call the shared delivery point the page publishes: ' + deliverBody.trim());
    assert.ok(deliverBody.includes('JSON.stringify(requestId)'),
        'the id must be embedded as a JSON string literal too, never concatenated raw: ' + deliverBody.trim());
    assert.ok(deliverBody.includes('JSON.stringify(answerJson)'),
        'the answer must be embedded as a JSON string literal, never by concatenating it into code: '
        + deliverBody.trim());
    assert.ok(deliverBody.includes('catch'),
        'a failed injection must be caught: an unhandled rejection here leaves nobody told');
    assert.equal(/for\s*\(|while\s*\(/.test(deliverBody), false,
        'the delivery path must not loop: no retry, and no queue. A sync push is not idempotent '
        + '(web-network.md, Delivery)');
});

// ---------------------------------------------------------------------------
// Registration sites - the host must actually register the page's proxy objects,
// one creator each, in the shape each contract pins
//
// Two page proxies exist in this app and they are registered by two different
// ArkWeb mechanisms, both named by their own contracts:
//
//   - `window.__triliumHost` (channel B, `web-network.md` B0.1) by the `Web`
//     component's `.javaScriptProxy({...})` ATTRIBUTE in `pages/Index.ets`;
//   - `window.__kitProxy` (channel C, `web-nativekit.md` §Style) by
//     `controller.registerJavaScriptProxy(this, '__kitProxy', [], ['call'], …)`
//     inside `host/KitRouter.ets`.
//
// The cases below count each mechanism separately and never one by substring of
// the other, because `javaScriptProxy` is a substring of `registerJavaScriptProxy`
// and a `includes()` test cannot tell the two apart - which is exactly how the
// first version of this section came to forbid the kit channel's registration.
// ---------------------------------------------------------------------------

/** Every `.ets` / `.ts` file of the host tree, skipping build output. */
function hostSources() {
    const out = [];
    const walk = (dir) => {
        if (!existsSync(dir)) {
            return;
        }
        for (const entry of readdirSync(dir, { withFileTypes: true })) {
            const full = join(dir, entry.name);
            if (entry.isDirectory()) {
                if (entry.name !== 'node_modules' && entry.name !== 'build' && entry.name !== '.hvigor') {
                    walk(full);
                }
            } else if (/\.(ts|ets)$/.test(entry.name) && statSync(full).size < 4 * 1024 * 1024) {
                out.push(full);
            }
        }
    };
    walk(join(repoRoot, 'entry', 'src', 'main', 'ets'));
    return out;
}

/** A path under the repository, with `/` separators so a comparison is not platform-dependent. */
function repoRelative(path) {
    return path.substring(repoRoot.length + 1).replace(/\\/g, '/');
}

/**
 * Every call of `name(...)` in `code`, as `{ index, args }`.
 *
 * `args` is the text between the parentheses, matched by counting them - so a nested call or an inline
 * object literal inside the arguments does not end the call early. The whole list rather than the first
 * hit, because "exactly once" has to be counted, not hoped for.
 */
function callsNamed(code, name) {
    const calls = [];
    const pattern = new RegExp('\\b' + name + '\\s*\\(', 'g');
    let match;
    while ((match = pattern.exec(code)) !== null) {
        const open = match.index + match[0].length - 1;
        let depth = 0;
        let quote = '';
        for (let i = open; i < code.length; i++) {
            const ch = code.charAt(i);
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
            if (ch === '(') {
                depth++;
            } else if (ch === ')') {
                depth--;
                if (depth === 0) {
                    calls.push({ index: match.index, args: code.substring(open + 1, i) });
                    break;
                }
            }
        }
    }
    return calls;
}

/**
 * Only the calls of `name` that are MEMBER calls - the callee is preceded by a `.`.
 *
 * That one character is what separates the `Web` component's `.javaScriptProxy(...)` attribute from a
 * bare function call of the same name, and it is the reason this section no longer confuses the two.
 */
function memberCalls(code, name) {
    return callsNamed(code, name).filter((call) =>
        code.substring(0, call.index).replace(/\s+$/, '').endsWith('.'));
}

/**
 * The top-level arguments of an argument list, split on the commas that are not nested.
 *
 * `registerJavaScriptProxy(object, name, methodList, asyncMethodList, permission)` is positional, so a
 * name in the wrong slot is a different registration; reading the slots apart is what catches it.
 */
function splitArguments(args) {
    const out = [];
    let depth = 0;
    let start = 0;
    let quote = '';
    for (let i = 0; i < args.length; i++) {
        const ch = args.charAt(i);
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
        if (ch === '(' || ch === '[' || ch === '{') {
            depth++;
        } else if (ch === ')' || ch === ']' || ch === '}') {
            depth--;
        } else if (ch === ',' && depth === 0) {
            out.push(args.substring(start, i).trim());
            start = i + 1;
        }
    }
    const last = args.substring(start).trim();
    if (last !== '' || out.length > 0) {
        out.push(last);
    }
    return out;
}

/** A single string literal's value, or null when the argument is anything else (a call, an identifier). */
function quotedValue(argument) {
    const match = /^\s*(['"])([^'"]*)\1\s*$/.exec(argument === undefined ? '' : argument);
    return match === null ? null : match[2];
}

/** The entries of an inline array literal, unquoted: `[]` -> [], `['call']` -> ['call']. */
function listEntries(argument) {
    const match = /^\s*\[([\s\S]*)\]\s*$/.exec(argument === undefined ? '' : argument);
    assert.ok(match !== null, 'not an inline array literal: ' + argument);
    return match[1].split(',').map((part) => part.trim()).filter((part) => part !== '')
        .map((part) => {
            const value = quotedValue(part);
            return value === null ? part : value;
        });
}

test('DoD 6 dependency: the Web component registers window.__triliumHost once, with httpRequest in the async table', () => {
    // Traceability: **T-09 DoD item 1** - "注册走 `Index.ets`、不走 `HostRuntime.ets`；被注入方法在
    // 异步方法表里". "DoD 6" in the title is the number this case has carried since M3, when the table
    // ordered its items differently; the shape it pins is the one item 1 words.
    //
    // `window.__triliumHost` is created by the attribute and by nothing else (B0.1). Until T-09 it was
    // created NOWHERE, so every request the glue made answered E_UNAVAILABLE while the screen looked
    // healthy - a failure that reads as "the server address is wrong".
    //
    // Channel B uses the `Web` component's ATTRIBUTE, not `controller.registerJavaScriptProxy`: measured
    // on the device, the controller call dispatched the async method and handed the page a number
    // instead of a Promise, so the answer never arrived. This case counts the attribute only. The two
    // cases below count the controller call, which channel C's own contract names for `__kitProxy`.
    const attributed = hostSources()
        .map((file) => ({ file, code: stripComments(readFileSync(file, 'utf8')) }))
        .map((entry) => ({ ...entry, calls: memberCalls(entry.code, 'javaScriptProxy') }))
        .filter((entry) => entry.calls.length > 0);

    const places = [];
    for (const entry of attributed) {
        for (const call of entry.calls) {
            places.push(repoRelative(entry.file));
        }
    }
    assert.deepEqual(places, ['entry/src/main/ets/pages/Index.ets'],
        'the attribute may be applied in exactly one place, and that place is the `Web({...})` builder ' +
        'Index.ets owns. Two would be two transports for one name, and the page would hold whichever ' +
        'registered last. Got: ' + (places.length === 0 ? 'nowhere' : places.join(', ')));

    const registration = attributed[0];
    const args = registration.calls[0].args;
    const flat = args.replace(/\s+/g, ' ').trim();

    assert.match(args, /object\s*:\s*HostRuntime\s*\.\s*instance\s*\(\s*\)/,
        'the registered object must be the host runtime singleton: it is where `httpRequest` lives. Got: ' + flat);
    assert.match(args, /name\s*:\s*(['"])__triliumHost\1/,
        'the proxy must be named "__triliumHost": that is the name the glue reads and the name the '
        + 'contract pins (B0.1). Got: ' + flat);
    assert.match(args, /(?<!async)methodList\s*:\s*\[\s*\]/,
        'the synchronous method table must be empty: a synchronous entry cannot return a value across the '
        + 'bridge, and `httpRequest` must not be reachable that way (B0.1). Got: ' + flat);
    assert.match(args, /asyncMethodList\s*:\s*\[\s*(['"])httpRequest\1\s*\]/,
        '`httpRequest` must be in the ASYNC method list: the page calls it and awaits the answer (B0.1). '
        + 'Got: ' + flat);
    assert.match(args, /controller\s*:\s*this\s*\.\s*controller/,
        'the attribute needs the component\'s own controller; without it the object is registered nowhere. '
        + 'Got: ' + flat);
    assert.equal(/rawPost/.test(args), false,
        'rawPost is not registered. Its method exists nowhere in the host, the contract says nobody calls '
        + 'it, and a method list naming a function the object does not have is a registration that can '
        + 'fail as a whole. Removing it for real is a contract change, not this file\'s decision.');

    // The attribute is applied while the component is built, so it is in place before the first page
    // load - which is what B0.1 requires (the object only reaches the NEXT page load).
    const webAt = registration.code.indexOf('Web({');
    assert.ok(webAt >= 0, 'Index.ets no longer builds a Web component');
    assert.ok(registration.calls[0].index > webAt,
        'javaScriptProxy must be applied to the Web component builder, not somewhere else in the page');
});

test('DoD 1 dependency: the kit proxy __kitProxy is registered once, in host/KitRouter.ets, with "call" as its one async method', () => {
    // Traceability: **T-12 DoD item 1** (the callee side of channel C), read from T-09's file because the
    // two channels share one delivery point - a missing or doubled kit proxy is a channel-B failure too.
    // The contract `web-nativekit.md` v5 §Style pins the shape: `registerJavaScriptProxy(kitObject,
    // "__kitProxy", [], ["call"])`, synchronous table empty, `call` in the async one, and a permission
    // that limits the object to the loopback origin.
    //
    // Why the controller call here and the attribute there: they register two different objects under two
    // different names. The attribute belongs to the `Web` component, which `pages/Index.ets` owns, and
    // B0.1 gives that page `__triliumHost` and nothing else. The kit object is registered by the router
    // that implements it, with the call its own contract names.
    const found = [];
    for (const file of hostSources()) {
        for (const call of callsNamed(stripComments(readFileSync(file, 'utf8')), 'registerJavaScriptProxy')) {
            found.push({ file, call });
        }
    }

    const kit = found.filter((entry) => quotedValue(splitArguments(entry.call.args)[1]) === '__kitProxy');
    assert.equal(kit.length, 1,
        '__kitProxy must be registered exactly once in the host tree, got ' + kit.length + '. ' +
        'The page glue reads `window.__kitProxy`; without the registration every capability call answers ' +
        'E_UNAVAILABLE, and with two of them the page holds whichever registered last. Controller ' +
        'registrations found: ' + (found.map((entry) =>
            repoRelative(entry.file) + ' -> ' + splitArguments(entry.call.args)[1]).join(' | ') || 'none'));

    assert.equal(repoRelative(kit[0].file), 'entry/src/main/ets/host/KitRouter.ets',
        'the kit proxy is registered by the router that owns it: `HostRuntime.ets` is T-09 DoD item 1\'s ' +
        'negative half, and `Index.ets` carries `__triliumHost` and nothing else. Got: ' +
        repoRelative(kit[0].file));

    const parts = splitArguments(kit[0].call.args);
    const flat = kit[0].call.args.replace(/\s+/g, ' ').trim();
    assert.ok(parts.length >= 5,
        'registerJavaScriptProxy takes five arguments in this call - object, name, methodList, ' +
        'asyncMethodList, permission - and the contract requires the permission. Got: ' + flat);
    assert.equal(parts[0].trim(), 'this',
        'the registered object is the router itself, because `call` is a method on it: ' + flat);
    assert.equal(quotedValue(parts[1]), '__kitProxy',
        'the registered name is pinned by the contract: the page glue reads `window.__kitProxy`. Got: ' + flat);
    assert.deepEqual(listEntries(parts[2]), [],
        'the synchronous method table must be empty: a synchronous method cannot carry an answer across ' +
        'the bridge: ' + flat);
    assert.deepEqual(listEntries(parts[3]), ['call'],
        '"call" is the one method the page calls, and it must be in the ASYNC table: ' + flat);
    assert.notEqual(parts[4].trim(), '',
        'the permission argument must not be empty: without it ArkWeb hands `__kitProxy` to every document ' +
        'the component loads, including a note\'s remote iframe. Got: ' + flat);
});

test('DoD 1: the controller API registers no page proxy of its own - the http one does not come back through it', () => {
    // The negative half of T-09 DoD item 1: "`HostRuntime.ets` 里 `registerJavaScriptProxy` 0 次".
    //
    // This case used to demand zero hits in the WHOLE host tree. That was true when it was written and
    // became false the day T-12 registered `__kitProxy` with the very call `web-nativekit.md` §Style names
    // for it - so the demand was too wide, not the code wrong: it forbade a name, not a mechanism. The
    // rule underneath is narrower and just as sharp, and it is what this case now holds:
    //
    //   1. the runtime that owns `httpRequest` calls the old API zero times (the DoD item's own words);
    //   2. the page that carries the attribute calls it zero times;
    //   3. every remaining call in the tree registers `__kitProxy` and nothing else.
    //
    // Point 3 is what a regression has to break: putting `__triliumHost` back into `registerJavaScriptProxy`
    // is the one thing the attribute was adopted to stop, because on this device the controller call hands
    // the page a dispatch code instead of the answer (measured twice, `tasks.md` v34).
    const problems = [];

    const runtimeLines = stripComments(readFileSync(runtimePath, 'utf8')).split(/\r?\n/);
    runtimeLines.forEach((line, index) => {
        if (line.includes('registerJavaScriptProxy')) {
            problems.push('HostRuntime.ets:' + (index + 1) + ' calls the old API: ' + line.trim());
        }
    });

    for (const file of hostSources()) {
        const relative = repoRelative(file);
        const code = stripComments(readFileSync(file, 'utf8'));
        for (const call of callsNamed(code, 'registerJavaScriptProxy')) {
            const line = code.substring(0, call.index).split(/\r?\n/).length;
            const name = quotedValue(splitArguments(call.args)[1]);
            if (name !== '__kitProxy') {
                problems.push(relative + ':' + line + ' registers ' +
                    (name === null ? 'a name this case cannot read (' + call.args.trim().slice(0, 60) + ')' : '"' + name + '"'));
            }
            if (relative === 'entry/src/main/ets/pages/Index.ets') {
                problems.push(relative + ':' + line + ' registers a proxy with the old controller API');
            }
        }
    }

    assert.deepEqual([...new Set(problems)], [],
        'the page proxies are created by the attribute in `Index.ets` (channel B) and by ' +
        '`KitRouter.ets`\'s one controller call for `__kitProxy` (channel C). Anything else is a second ' +
        'creator of one name, or channel B going back to the API it replaced. Got: ' + problems.join(' | '));
});

// ---------------------------------------------------------------------------
// The delivery path - the host answers by calling into the page, never by returning
// ---------------------------------------------------------------------------

test('delivery: the answer arrives when the host calls the deliver hook, not from the return value', async () => {
    const { calls, host } = fakeProxy(null);          // this proxy never answers by itself
    const page = { __triliumHost: host };

    await withPage(page, async () => {
        const api = (await loadBridge()).install();
        const answer = api.http(request());
        assert.equal(typeof answer.then, 'function',
            'http() must return a thenable - that is the whole outward shape upstream relies on');

        let settled = false;
        answer.then(() => { settled = true; }, () => { settled = true; });
        await new Promise((resolve) => setImmediate(resolve));
        assert.equal(settled, false,
            'the request stays pending until the host delivers the answer; a bridge whose return value '
            + 'is only a dispatch code cannot settle it');

        page.__triliumHostDeliver(calls[0].id, '{"status":200,"headers":{},"data":{"ok":true}}');
        assert.deepEqual(await answer, { status: 200, headers: {}, data: { ok: true } });
    });

    assert.match(String(calls[0].id), /^http-\d+$/, 'ids carry the channel prefix the shared delivery point dispatches on');
    assert.equal(typeof calls[0].text, 'string', 'and the request text stays a string for the proxy');
});

test('delivery: an error answer rejects with a named Error, so the worker gets a string', async () => {
    const { calls, host } = fakeProxy(null);
    const page = { __triliumHost: host };

    await withPage(page, async () => {
        const api = (await loadBridge()).install();
        const failing = api.http(request());
        page.__triliumHostDeliver(calls[0].id, '{"error":"E_TIMEOUT: no answer from the server in 120s"}');
        await assert.rejects(() => failing, (error) => {
            assert.equal(error instanceof Error, true);
            assert.equal(error.message, 'E_TIMEOUT: no answer from the server in 120s',
                'the host\'s "E_...: detail" text is the message, unchanged');
            return true;
        });
    });
});

test('delivery: an unknown id is ignored and logged, and it settles nobody', async () => {
    const { calls, host } = fakeProxy(null);
    const page = { __triliumHost: host };

    await withPage(page, async () => {
        const api = (await loadBridge()).install();
        const open = api.http(request());

        const logged = [];
        const original = console.info;
        console.info = (line) => logged.push(String(line));
        try {
            page.__triliumHostDeliver('http-9999', '{"status":500,"headers":{}}');
        } finally {
            console.info = original;
        }
        assert.ok(logged.some((line) => line.includes('9999')),
            'an answer nobody is waiting for must be named in a log line, not silently swallowed: '
            + JSON.stringify(logged));

        // Still open, so its own id is what settles it.
        page.__triliumHostDeliver(calls[0].id, '{"status":200,"headers":{},"body":""}');
        assert.deepEqual(await open, { status: 200, headers: {}, body: '' });
    });
});

test('delivery: two requests in flight settle with their own answers, in the order the host answers', async () => {
    const { calls, host } = fakeProxy(null);
    const page = { __triliumHost: host };

    await withPage(page, async () => {
        const api = (await loadBridge()).install();
        const first = api.http(request());
        const second = api.http(request({ method: 'GET', url: 'https://notes.example.com/api/sync/stats', body: undefined }));
        assert.notEqual(calls[0].id, calls[1].id, 'two requests get two ids');

        // Out of order on purpose: the pairing is by id, not by arrival order.
        page.__triliumHostDeliver(calls[1].id, '{"status":201,"headers":{},"body":"second"}');
        page.__triliumHostDeliver(calls[0].id, '{"status":200,"headers":{},"body":"first"}');

        assert.equal((await first).body, 'first');
        assert.equal((await second).body, 'second');
    });
});

// ---------------------------------------------------------------------------
// The shared delivery point (B0.2 v5) and the two rules that live on this side
// ---------------------------------------------------------------------------

test('delivery point: this script creates __triliumHostDeliver once and never replaces it', async () => {
    const page = { __triliumHost: fakeProxy(null).host };
    await withPage(page, async () => {
        const bridge = await loadBridge();
        const first = bridge.install();
        const deliverPoint = page.__triliumHostDeliver;
        assert.equal(typeof deliverPoint, 'function',
            'the host calls window.__triliumHostDeliver(id, jsonText): the script must create it');
        // A second install (a reload of this module, or a later script calling install()) must not
        // replace it: B0.2 says nobody may reassign that global, and the host may be mid-delivery.
        bridge.install();
        assert.equal(page.__triliumHostDeliver, deliverPoint, 'the delivery point must stay the same function');
        assert.equal(page.__triliumHostApi, first, 'and the api object must stay the same object');
    });
});

test('delivery point: an answer for another channel\'s id goes to that channel, not to this one', async () => {
    const core = await import(pathToFileURL(join(overlayDir, '10-host-core.js')).href);
    const received = [];
    core.register('kit', (id, jsonText) => received.push([id, jsonText]));

    const { host } = fakeProxy(null);
    const page = { __triliumHost: host };
    await withPage(page, async () => {
        (await loadBridge()).install();
        page.__triliumHostDeliver('kit-3', '{"ok":true}');
        assert.deepEqual(received, [['kit-3', '{"ok":true}']],
            'the delivery point dispatches on the id prefix, so one M4 handler serves kit answers');
    });

    // An id of a kind nobody registered is one log line and nothing else.
    const logged = [];
    const original = console.info;
    console.info = (line) => logged.push(String(line));
    try {
        await withPage(page, async () => {
            (await loadBridge()).install();
            page.__triliumHostDeliver('nobody-1', '{}');
        });
    } finally {
        console.info = original;
    }
    assert.ok(logged.some((line) => line.includes('unknown id') && line.includes('nobody-1')),
        'an unknown kind is reported, not thrown: ' + JSON.stringify(logged));
});

test('delivery point: an answer above 16 MB is refused by name, not parsed', async () => {
    const { calls, host } = fakeProxy(null);
    const page = { __triliumHost: host };

    await withPage(page, async () => {
        const api = (await loadBridge()).install();
        const open = api.http(request());
        page.__triliumHostDeliver(calls[0].id, 'x'.repeat(16 * 1024 * 1024 + 1));
        await assert.rejects(() => open, (error) => {
            assert.match(error.message, /^E_TOO_LARGE: deliver \d+$/,
                'the refusal must name the rule and the size it saw, got: ' + error.message);
            return true;
        });
    });
});

test('the proxy return value is ignored: a wrong value cannot settle the request', async () => {
    // The proxy answers with something that would be a perfectly good response object if anyone read
    // it. Nothing does - ArkWeb sends a dispatch code here, so the only way in is the delivery point.
    const calls = [];
    const host = {
        httpRequest(requestId, requestJson) {
            calls.push({ id: requestId, text: requestJson });
            return '{"status":200,"headers":{},"body":"from the return value"}';
        }
    };
    const page = { __triliumHost: host };

    await withPage(page, async () => {
        const api = (await loadBridge()).install();
        const open = api.http(request());
        let settled = false;
        open.then(() => { settled = true; }, () => { settled = true; });
        await new Promise((resolve) => setImmediate(resolve));
        assert.equal(settled, false, 'the return value must not settle anything');
        page.__triliumHostDeliver(calls[0].id, '{"status":200,"headers":{},"body":"delivered"}');
        assert.equal((await open).body, 'delivered');
    });
});
