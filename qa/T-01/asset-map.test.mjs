// QA case T-01 - callee side of the boundary contract
// docs/design/api/web-host.md, call C1 (cited by rule name, never by document
// version) - `GET|HEAD <path>` mapped onto `rawfile/`.
//
// It proves: the host maps a URL path onto this contract's table, one entry at a
// time - the MIME table, the `/` -> standalone/index.html rule, the `/probe/**`
// subtree, the `..` refusal, the method refusal, the path-based cache headers, and
// that a B2 path never falls into C1.
//
// It imports the app's pure-logic source directly (no `@ohos.*`), which is why
// `bash qa/run-all.sh` / `qa/run-all.ps1` can run it on Node.
import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
    CACHE_IMMUTABLE,
    CACHE_NO_CACHE,
    MIME_FALLBACK,
    classifyRequest,
    resolveAsset
} from '../../entry/src/main/ets/core/asset-map.ts';

const alwaysExists = () => true;
const neverExists = () => false;

test('C1: "/" and the empty path both land on standalone/index.html', () => {
    for (const pathname of ['/', '']) {
        const res = resolveAsset(pathname, 'GET', alwaysExists);
        assert.equal(res.status, 200, `status for ${JSON.stringify(pathname)}`);
        assert.equal(res.rawfilePath, 'standalone/index.html');
        assert.equal(res.mimeType, 'text/html; charset=utf-8');
        assert.equal(res.cacheControl, CACHE_NO_CACHE);
    }
});

test('C1: ordinary paths land under standalone/', () => {
    const res = resolveAsset('/index.html', 'GET', alwaysExists);
    assert.equal(res.status, 200);
    assert.equal(res.rawfilePath, 'standalone/index.html');
    assert.equal(res.mimeType, 'text/html; charset=utf-8');

    const js = resolveAsset('/assets/main-BKag2YOD.js', 'GET', alwaysExists);
    assert.equal(js.rawfilePath, 'standalone/assets/main-BKag2YOD.js');
    assert.equal(js.mimeType, 'text/javascript; charset=utf-8');
});

test('C1: /probe/** is mapped onto the probe subtree, not onto standalone/', () => {
    const cases = [
        ['/probe/index.html', 'probe/index.html', 'text/html; charset=utf-8'],
        ['/probe/probe.js', 'probe/probe.js', 'text/javascript; charset=utf-8'],
        ['/probe/worker-probe.js', 'probe/worker-probe.js', 'text/javascript; charset=utf-8'],
        ['/probe/sw-probe.js', 'probe/sw-probe.js', 'text/javascript; charset=utf-8']
    ];
    for (const [pathname, rawfilePath, mime] of cases) {
        const res = resolveAsset(pathname, 'GET', alwaysExists);
        assert.equal(res.status, 200, `status for ${pathname}`);
        assert.equal(res.rawfilePath, rawfilePath, `rawfile mapping for ${pathname}`);
        assert.equal(res.mimeType, mime, `mime for ${pathname}`);
        assert.equal(res.cacheControl, CACHE_NO_CACHE, `cache for ${pathname}`);
    }
});

test('C1: the MIME table is closed and each listed extension is exact', () => {
    const table = [
        ['/a.html', 'text/html; charset=utf-8'],
        ['/a.js', 'text/javascript; charset=utf-8'],
        ['/a.mjs', 'text/javascript; charset=utf-8'],
        ['/a.css', 'text/css; charset=utf-8'],
        ['/a.json', 'application/json; charset=utf-8'],
        ['/a.map', 'application/json; charset=utf-8'],
        ['/a.wasm', 'application/wasm'],
        ['/a.svg', 'image/svg+xml'],
        ['/a.png', 'image/png'],
        ['/a.jpg', 'image/jpeg'],
        ['/a.jpeg', 'image/jpeg'],
        ['/a.gif', 'image/gif'],
        ['/a.webp', 'image/webp'],
        ['/a.avif', 'image/avif'],
        ['/a.woff', 'font/woff'],
        ['/a.woff2', 'font/woff2'],
        ['/a.ttf', 'font/ttf'],
        ['/a.otf', 'font/otf'],
        ['/a.mp3', 'audio/mpeg'],
        ['/a.mp4', 'video/mp4'],
        ['/a.webm', 'video/webm'],
        ['/a.pdf', 'application/pdf']
    ];
    for (const [pathname, mime] of table) {
        assert.equal(resolveAsset(pathname, 'GET', alwaysExists).mimeType, mime, pathname);
    }
});

test('C1: an unknown extension falls back to application/octet-stream', () => {
    assert.equal(MIME_FALLBACK, 'application/octet-stream');
    assert.equal(resolveAsset('/a.xyz', 'GET', alwaysExists).mimeType, MIME_FALLBACK);
    assert.equal(resolveAsset('/no-extension', 'GET', alwaysExists).mimeType, MIME_FALLBACK);
});

test('C1: cache headers follow the path rule, never the file name', () => {
    assert.equal(resolveAsset('/index.html', 'GET', alwaysExists).cacheControl, CACHE_NO_CACHE);
    assert.equal(resolveAsset('/sw.js', 'GET', alwaysExists).cacheControl, CACHE_NO_CACHE);
    assert.equal(resolveAsset('/overlay/10-host-core.js', 'GET', alwaysExists).cacheControl, CACHE_NO_CACHE);
    assert.equal(resolveAsset('/assets/main-BKag2YOD.js', 'GET', alwaysExists).cacheControl, CACHE_IMMUTABLE);
    assert.equal(resolveAsset('/assets/sub/x.woff2', 'GET', alwaysExists).cacheControl, CACHE_IMMUTABLE);
    assert.equal(CACHE_IMMUTABLE, 'max-age=31536000, immutable');
    assert.equal(CACHE_NO_CACHE, 'no-cache');
});

test('C1: a missing rawfile answers 404 (never didFail)', () => {
    const res = resolveAsset('/nope.js', 'GET', neverExists);
    assert.equal(res.status, 404);
    assert.equal(res.mimeType, 'text/plain; charset=utf-8');
    assert.equal(res.body, 'not found: /nope.js');
    assert.equal(res.rawfilePath, '');
});

test('C1: a ".." segment is refused with 403, also once percent-decoded', () => {
    for (const pathname of ['/../etc/passwd', '/a/../../b', '/%2e%2e/etc/passwd', '/a/%2E%2E/b', '/probe/../../etc/passwd',
        // Backslashes that only appear AFTER decoding. This was a real bypass: the
        // decoded form `/..\..\etc\passwd` splits on `/` into segments with no
        // `..`, so the shape test used to call it safe (security review of T-20).
        '/%2e%2e%5c%2e%2e%5cetc%5cpasswd']) {
        const res = resolveAsset(pathname, 'GET', alwaysExists);
        assert.equal(res.status, 403, pathname);
        assert.equal(res.mimeType, 'text/plain; charset=utf-8');
        assert.equal(res.body, 'forbidden path', pathname);
    }
});

test('C1: only GET and HEAD are accepted; HEAD keeps the same mapping', () => {
    const post = resolveAsset('/index.html', 'POST', alwaysExists);
    assert.equal(post.status, 405);
    assert.equal(post.mimeType, 'text/plain; charset=utf-8');
    assert.equal(post.body, 'method not allowed: POST');

    const head = resolveAsset('/index.html', 'HEAD', alwaysExists);
    assert.equal(head.status, 200);
    assert.equal(head.rawfilePath, 'standalone/index.html');
});

test('C1: an internal read failure answers 500 with a named body', () => {
    const res = resolveAsset('/index.html', 'GET', () => {
        throw new Error('boom');
    });
    assert.equal(res.status, 500);
    assert.equal(res.mimeType, 'text/plain; charset=utf-8');
    assert.equal(res.body, 'read failed: boom');
});

test('dispatch order: the six B2 prefixes never fall into C1', () => {
    const b2 = ['/bootstrap', '/api/x', '/sync/x', '/search/x', '/custom/x', '/share', '/share/x'];
    for (const pathname of b2) {
        assert.equal(classifyRequest(pathname, 'GET'), 'b2', pathname);
        assert.equal(classifyRequest(pathname, 'HEAD'), 'b2', pathname);
    }
    const c1 = ['/share/assets/x.css', '/src/x.js', '/', '/probe/probe.js', '/assets/a.js', '/index.html'];
    for (const pathname of c1) {
        assert.equal(classifyRequest(pathname, 'GET'), 'c1', pathname);
    }
});

test('dispatch order: a non-GET/HEAD request on a B2 path is not intercepted by B2', () => {
    assert.equal(classifyRequest('/api/x', 'POST'), 'c1');
    assert.equal(resolveAsset('/api/x', 'POST', alwaysExists).status, 405);
});
