// QA case T-09b-08 (M3 round).
// Traceability: **T-09 DoD item 1** — "**注册走 `Index.ets`、不走 `HostRuntime.ets`**：`Index.ets` 有
//   `javaScriptProxy(...)`（对象名 `__triliumHost`）；`HostRuntime.ets` 里 `registerJavaScriptProxy`
//   **0 次**；被注入方法在**异步方法表**里"; contract basis `web-network.md` B0.1 (the proxy reaches the
//   page at its NEXT load, so it must be in place before the entry page is navigated to).
//
// What this proves, in one line: the page's `window.__triliumHost` is created by the `.javaScriptProxy({…})`
// attribute in `Index.ets`, it is named `__triliumHost`, `httpRequest` sits in `asyncMethodList` (not in
// the synchronous `methodList`), and it is wired to the runtime's own object.
//
// Why the async table specifically: only an async method may return a value, and the glue needs the host
// to be able to call back into the page at all. Put `httpRequest` in `methodList` and the page's call is
// dispatched synchronously, the answer never comes back, and the sync engine waits for a Promise that
// is never settled — which is exactly the mechanism change `tasks.md` v34 records, measured twice on the
// device as `0` / `then=false`. The negative half (no `registerJavaScriptProxy` in `HostRuntime.ets`) is
// asserted at the end of case-07.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, '..', '..');
const INDEX_PATH = join(repoRoot, 'entry', 'src', 'main', 'ets', 'pages', 'Index.ets');
const RUNTIME_PATH = join(repoRoot, 'entry', 'src', 'main', 'ets', 'host', 'HostRuntime.ets');

function source(path) {
    assert.ok(existsSync(path), 'the file is missing: ' + path);
    return readFileSync(path, 'utf8');
}

function codeOnly(text) {
    return text.replace(/\/\*[\s\S]*?\*\//g, (comment) => comment.replace(/[^\n]/g, ' '))
        .split(/\r?\n/)
        .map((line) => {
            const at = line.indexOf('//');
            return at < 0 ? line : line.slice(0, at);
        })
        .join('\n');
}

/** The `.javaScriptProxy({…})` argument list, braces matched from the opening one. */
function proxyArgument() {
    const code = codeOnly(source(INDEX_PATH));
    const at = code.indexOf('.javaScriptProxy(');
    assert.notEqual(at, -1,
        'Index.ets has no `.javaScriptProxy(...)` at all: the page then has no window.__triliumHost, the ' +
        'glue answers E_UNAVAILABLE on every request, and nothing syncs');
    const open = code.indexOf('{', at);
    assert.notEqual(open, -1, '`.javaScriptProxy(` without an object argument');
    let depth = 0;
    for (let index = open; index < code.length; index++) {
        const ch = code[index];
        if (ch === '{') {
            depth++;
        } else if (ch === '}') {
            depth--;
            if (depth === 0) {
                return code.slice(open, index + 1);
            }
        }
    }
    assert.fail('the `.javaScriptProxy({...})` argument never closes');
}

test('T-09 DoD 1: the proxy is registered by the attribute, with the object name B0.1 pins', () => {
    const argument = proxyArgument();
    assert.match(argument, /name:\s*'__triliumHost'/,
        'the page calls `window.__triliumHost.httpRequest` (B0.1, and 30-bridge-http.js reads exactly ' +
        'that name), so the attribute has to register under it: ' + argument);
    assert.match(argument, /object:\s*HostRuntime\.instance\(\)/,
        'and the object has to be the runtime that owns httpRequest: ' + argument);
    assert.match(argument, /controller:\s*this\.controller/,
        'the registration is bound to the component\'s controller, which is what makes it reach the ' +
        'page on the next load: ' + argument);
});

test('T-09 DoD 1: `httpRequest` is in the async method table, and not in the sync one', () => {
    const argument = proxyArgument();
    const asyncList = /asyncMethodList:\s*\[([^\]]*)\]/.exec(argument);
    assert.ok(asyncList, 'the attribute has no `asyncMethodList`: ' + argument);
    assert.deepEqual(asyncList[1].split(',').map((name) => name.trim().replace(/^['"]|['"]$/g, '')).filter(Boolean),
        ['httpRequest'],
        'httpRequest is the one method the page calls; it has to be the one async method: ' + asyncList[0]);

    const syncList = /(?<!async)methodList:\s*\[([^\]]*)\]/.exec(argument);
    assert.ok(syncList, 'the attribute has no `methodList`: ' + argument);
    assert.deepEqual(syncList[1].split(',').map((name) => name.trim()).filter(Boolean), [],
        'a synchronous `httpRequest` dispatches without an answer — the mechanism change in tasks.md v34 ' +
        'exists because that was measured twice: ' + syncList[0]);
});

test('T-09 DoD 1: the runtime really owns `httpRequest`, with the two-argument signature', () => {
    const code = codeOnly(source(RUNTIME_PATH));
    const match = /httpRequest\s*\(\s*([^)]*)\)\s*:\s*void/.exec(code);
    assert.ok(match,
        'HostRuntime.ets has no `httpRequest(requestId, requestJson): void`. An async proxy method ' +
        'answers through runJavaScriptExt, so it returns nothing to the page — a Promise-returning ' +
        '`httpRequest` would be a second, unmeasured mechanism');
    const params = match[1].split(',').map((part) => part.split(':')[0].trim()).filter(Boolean);
    assert.deepEqual(params, ['requestId', 'requestJson'],
        'the id first (the answer is addressed by it) and the B1 text second: ' + match[0]);
});

test('T-09 DoD 1: the answer is injected through runJavaScriptExt, and that call is guarded', () => {
    const code = codeOnly(source(RUNTIME_PATH));
    assert.equal(code.includes('__triliumHostDeliver'), true,
        'the host answers by calling into the page; the name it calls is the shared delivery point');
    assert.match(code, /runJavaScriptExt\s*\(/,
        'and it does it through runJavaScriptExt — the only channel that reaches the page after the ' +
        'proxy has dispatched');
    // `runJavaScriptExt` can fail (the page navigated away mid-request). The contract's Rules 2 has the
    // host log and discard, never retry — so the call has to be inside a try.
    const window = code.slice(Math.max(0, code.indexOf('runJavaScriptExt') - 1200), code.indexOf('runJavaScriptExt'));
    assert.equal(/try\s*\{/.test(window), true,
        'the injection has to be inside a try: a rejected runJavaScriptExt would otherwise escape ' +
        'httpRequest and the caller has nowhere to catch it');
});
