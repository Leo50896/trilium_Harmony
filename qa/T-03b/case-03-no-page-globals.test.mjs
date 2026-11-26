// Task: T-03 — 注入宿主钩子.
// Traceability: M2 plan case `T-03-3` -> T-03 DoD 3 ("`10-host-core.js` 归属正确（不含三个全局的 `=`；
//   `install()` 后 `postMessage` 到达假 proxy）" — the ownership half; the postMessage half is the
//   engineer's unit case qa/T-03/main-host-hook.test.mjs and is not repeated here).
// It proves: compatibility/overlay/standalone/10-host-core.js creates none of the three page globals that
//   belong to somebody else, and its register/registered surface rejects what it says it rejects.
//
// Two layers, because either one alone is a check that can be satisfied by accident:
//   * the name must not appear in code - but it *must* be allowed in comments, because the next reader
//     needs to know why it is missing, so the comment is stripped before the name check;
//   * no `window.x =` / `globalThis['x'] =` assignment may exist - a substring search misses
//     `self["triliumRequestBridge"] = ...` entirely, and a regex over the whole file hits the comments.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, '..', '..');
const hostCorePath = join(repoRoot, 'compatibility', 'overlay', 'standalone', '10-host-core.js');

/** The three page globals no overlay script may create (docs/design/api/web-network.md B0.2). */
const FORBIDDEN_GLOBALS = ['__triliumHost', '__triliumHostApi', 'triliumRequestBridge'];

function stripComments(source) {
    return source
        .replace(/\/\*[\s\S]*?\*\//g, ' ')
        .replace(/(^|[^:\\])\/\/.*$/gm, '$1');
}

/**
 * `window.__x = …`, `globalThis.__x = …`, `self["__x"] = …`, `window['__x'] = …` - the shapes that
 * publish a global. `==`/`===` are comparisons, not assignments, hence `=(?!=)`.
 */
function assignmentPattern() {
    return /(?:window|globalThis|self)\s*(?:\.\s*[A-Za-z_$][\w$]*|\[\s*['"][^'"]+['"]\s*\])\s*=(?!=)/;
}

test('code (comments stripped): none of the three names is mentioned at all', () => {
    const code = stripComments(readFileSync(hostCorePath, 'utf8'));
    for (const name of FORBIDDEN_GLOBALS) {
        assert.equal(new RegExp('\\b' + name + '\\b').test(code), false,
            '10-host-core.js must not mention ' + name + ' in code. Each of the three belongs to somebody ' +
            'else: __triliumHost to the host\'s registerJavaScriptProxy, __triliumHostApi to the M4 bridge ' +
            'glue, and triliumRequestBridge to nobody - reading it is what sends upstream main.ts down the ' +
            'native request bridge that unregisters the service worker (ADR 0006 v4, ADR 0009).\n' + code);
    }
});

test('raw source: nothing is published on window / globalThis / self', () => {
    const raw = readFileSync(hostCorePath, 'utf8');
    const hit = assignmentPattern().exec(raw);
    assert.equal(hit, null,
        '10-host-core.js publishes a global: ' + (hit === null ? '' : JSON.stringify(hit[0])) +
        '. A transport kept on the window is a transport a later script can overwrite, and one of the ' +
        'three forbidden names taken this way is exactly the routing bug ADR 0009 closed');
});

test('importing it creates no page global, and Node can import it at all', async () => {
    const before = new Set(Object.keys(globalThis));
    const module = await import(pathToFileURL(hostCorePath).href);
    assert.equal(typeof module.register, 'function', '10-host-core.js must export register(kind, fn)');
    assert.equal(typeof module.registered, 'function', 'it must export registered(kind) so a later script can ask');
    assert.equal(typeof module.install, 'function', 'it must export install(), the DOM-side entry point');

    for (const name of FORBIDDEN_GLOBALS) {
        assert.equal(name in globalThis, false, 'importing 10-host-core.js created the global ' + name);
    }
    const added = Object.keys(globalThis).filter((key) => !before.has(key));
    assert.deepEqual(added, [],
        'importing an overlay module must not add anything to the global object at all; it added ' +
        JSON.stringify(added) + '. These scripts run in <head>, before <body> exists, and a global created ' +
        'there is one nobody agreed to own');
});

test('register: exactly the two known kinds, only a function, and only in the module closure', async () => {
    // A fresh module instance, so this test does not depend on what another test registered (cases must
    // not depend on each other's order).
    const module = await import(pathToFileURL(hostCorePath).href + '?independent=1');

    assert.equal(module.registered('http'), undefined, 'nothing is registered before somebody registers it');
    assert.equal(module.registered('kit'), undefined);

    const http = async () => ({ status: 200 });
    const kit = () => ({});
    assert.equal(module.register('http', http), http, 'register returns the function it stored');
    assert.equal(module.registered('http'), http, 'and the module can read it back');
    module.register('kit', kit);
    assert.equal(module.registered('kit'), kit);

    for (const name of FORBIDDEN_GLOBALS) {
        assert.equal(name in globalThis, false,
            'registering a transport created the page global ' + name + ': the transport is meant to live ' +
            'in this module\'s own closure');
    }

    assert.throws(() => module.register('other', http), TypeError,
        'an unknown kind must be refused here, not at the first request where the stack no longer says ' +
        'who registered it');
    assert.throws(() => module.register('http', 'not a function'), TypeError,
        'a non-function transport must be refused at registration time');
});

test('install: with a document stub present it mounts something and still creates no page global', async () => {
    const module = await import(pathToFileURL(hostCorePath).href + '?independent=2');
    const windowStub = { location: { href: 'http://127.0.0.1:19281/index.html?mobile' } };
    globalThis.window = windowStub;
    globalThis.document = { documentElement: {}, addEventListener() {} };
    try {
        module.install();
        for (const name of FORBIDDEN_GLOBALS) {
            assert.equal(name in globalThis, false, 'install() created the global ' + name);
            assert.equal(name in windowStub, false, 'install() created window.' + name);
        }
    } finally {
        delete globalThis.window;
        delete globalThis.document;
    }
});
