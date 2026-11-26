// QA case T-19 - callee side of boundary contract docs/design/api/web-host.md v6
// (call C1, now answered by the loopback HTTP server instead of the scheme handler).
//
// It proves: `serve-plan.ts` maps a URL path onto the same table T-01's
// `asset-map.ts` maps onto - the MIME table, the `/probe/**` subtree, the `..`
// refusal, the method refusal, the path-based cache headers - and that
// `/standalone/**` is refused while this task has no `dist` (contract v6: the
// standalone mapping belongs to T-20).
//
// It imports the app's pure-logic sources directly (no `@ohos.*`), which is why
// `qa/run-all.ps1` can run it on Node.
//
// **`probeServed` changed meaning in T-23 - do not read this file as "omitted
// means served" any more.** T-23 made the flag fail-closed: only an explicit
// `probeServed: true` serves `/probe/**`, and an omitted value answers 404 like
// the product does (the product never serves the probe subtree). Every assertion
// below that needs the probe subtree to be served therefore passes the flag
// explicitly; the one assertion that pins the DEFAULT is the fail-closed case at
// the top of the probe section.
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { planServe } from '../../entry/src/main/ets/core/serve-plan.ts';
import { mimeTypeFor as schemeMime, cacheControlFor as schemeCache } from '../../entry/src/main/ets/core/asset-map.ts';

const alwaysExists = () => true;
const neverExists = () => false;
/** The T-19 stage: no dist, and the probe subtree served on purpose (T-23). */
const probeOnly = { standalone: false, probeServed: true, exists: alwaysExists };

test('C1 (T-23): /probe/** is NOT served when `probeServed` is omitted - fail-closed default', () => {
    // T-23：默认 fail-closed，产品路径永远不服务探针子树。
    // Before T-23 this exact call answered 200, because an omitted flag meant
    // "serve it". The product never wants that (a probe service worker on the
    // product's origin is how "the page looks fine and every image is broken"
    // happens), so the default has to be the safe side: a caller that forgets the
    // flag must get the contract's 404, not the probe subtree.
    const plan = planServe('/probe/index.html', 'GET', { standalone: true });
    assert.equal(plan.status, 404, 'an omitted probeServed must answer 404, got ' + plan.status);
    assert.equal(plan.rawfilePath, '', 'nothing may be mapped out of the probe subtree');
    assert.equal(plan.body, 'not found: /probe/index.html', 'and the 404 must name the path');
});

test('C1: /probe/index.html is served from rawfile/probe/ with the contract MIME', () => {
    const plan = planServe('/probe/index.html', 'GET', probeOnly);
    assert.equal(plan.status, 200);
    assert.equal(plan.rawfilePath, 'probe/index.html');
    assert.equal(plan.mimeType, 'text/html; charset=utf-8');
    assert.equal(plan.cacheControl, 'no-cache');
    assert.equal(plan.body, '');
});

test('C1: /probe/probe.js is served as text/javascript (a wrong MIME breaks module loading)', () => {
    const plan = planServe('/probe/probe.js', 'GET', probeOnly);
    assert.equal(plan.status, 200);
    assert.equal(plan.rawfilePath, 'probe/probe.js');
    assert.equal(plan.mimeType, 'text/javascript; charset=utf-8');
    assert.equal(plan.cacheControl, 'no-cache');
});

test('C1: a ".." segment is refused with 403, also once percent-decoded', () => {
    for (const pathname of ['/../etc/passwd', '/probe/../../etc/passwd', '/%2e%2e/etc/passwd']) {
        const plan = planServe(pathname, 'GET', neverExists);
        assert.equal(plan.status, 403, pathname);
        assert.equal(plan.mimeType, 'text/plain; charset=utf-8');
        assert.equal(plan.body, 'forbidden path', pathname);
        assert.equal(plan.rawfilePath, '');
    }
});

test('C1: a missing rawfile answers 404 with the path named (never an internal error)', () => {
    // `probeServed: true` on purpose: without it the probe branch answers 404 by
    // itself and `exists` is never called, so this would pass for a reason that
    // has nothing to do with a missing file (T-23).
    const plan = planServe('/probe/nope.js', 'GET', { standalone: false, probeServed: true, exists: neverExists });
    assert.equal(plan.status, 404);
    assert.equal(plan.mimeType, 'text/plain; charset=utf-8');
    assert.equal(plan.body, 'not found: /probe/nope.js');
    assert.equal(plan.rawfilePath, '');
});

test('C1 (T-19 stage): every /standalone/** path answers 404 while no dist is packed in', () => {
    for (const pathname of ['/standalone/index.html', '/standalone/sw.js', '/index.html', '/']) {
        const plan = planServe(pathname, 'GET', probeOnly);
        assert.equal(plan.status, 404, pathname);
        assert.equal(plan.mimeType, 'text/plain; charset=utf-8');
        assert.equal(plan.body, 'not found: ' + pathname, pathname);
        assert.equal(plan.rawfilePath, '', pathname);
    }
});

test('C1: only GET and HEAD are accepted; HEAD keeps the same mapping and no body', () => {
    const post = planServe('/probe/index.html', 'POST', probeOnly);
    assert.equal(post.status, 405);
    assert.equal(post.body, 'method not allowed: POST');
    assert.equal(post.mimeType, 'text/plain; charset=utf-8');

    const head = planServe('/probe/index.html', 'HEAD', probeOnly);
    assert.equal(head.status, 200);
    assert.equal(head.rawfilePath, 'probe/index.html');
    assert.equal(head.body, '');
});

test('C1 (T-20 flips one switch): with standalone enabled the dist tree is mapped too', () => {
    // `probeServed: true` is what keeps the probe rows below comparable, and it
    // must stay explicit: an omitted flag is a 404 since T-23.
    const dist = { standalone: true, probeServed: true, exists: alwaysExists };
    const entry = planServe('/standalone/index.html', 'GET', dist);
    assert.equal(entry.status, 200);
    assert.equal(entry.rawfilePath, 'standalone/index.html');
    assert.equal(entry.mimeType, 'text/html; charset=utf-8');

    const root = planServe('/', 'GET', dist);
    assert.equal(root.status, 200);
    assert.equal(root.rawfilePath, 'standalone/index.html');

    const asset = planServe('/assets/main-BKag2YOD.js', 'GET', dist);
    assert.equal(asset.status, 200);
    assert.equal(asset.rawfilePath, 'standalone/assets/main-BKag2YOD.js');
    assert.equal(asset.mimeType, 'text/javascript; charset=utf-8');
    assert.equal(asset.cacheControl, 'max-age=31536000, immutable');

    const wasm = planServe('/standalone/assets/sqlite.wasm', 'GET', dist);
    assert.equal(wasm.mimeType, 'application/wasm');
});

test('C1: an internal read failure answers 500 with a named body', () => {
    const plan = planServe('/probe/index.html', 'GET', {
        standalone: false,
        probeServed: true,
        exists: () => {
            throw new Error('boom');
        }
    });
    assert.equal(plan.status, 500);
    assert.equal(plan.body, 'read failed: boom');
});

test('C1: the HTTP route and the scheme route answer the same MIME and cache table', () => {
    // The contract keeps one table for both routes ("路径部分与映射完全相同");
    // the two copies must not drift, so every row is compared against T-01's
    // asset-map.ts here, with the /probe/** row served the same way on both.
    const rows = [
        'probe/index.html',
        'probe/probe.js',
        'probe/worker-probe.js',
        'probe/sw-probe.js',
        'standalone/index.html',
        'standalone/sw.js',
        'standalone/assets/main-BKag2YOD.js',
        // `.mjs` is in both tables; listed here so that dropping the row from only
        // one of the two copies is caught (security/code review of T-20).
        'standalone/assets/a.mjs',
        'standalone/assets/x.css',
        'standalone/assets/sqlite.wasm',
        'standalone/assets/a.json',
        'standalone/assets/a.map',
        'standalone/assets/a.svg',
        'standalone/assets/a.png',
        'standalone/assets/a.jpg',
        'standalone/assets/a.jpeg',
        'standalone/assets/a.gif',
        'standalone/assets/a.webp',
        'standalone/assets/a.avif',
        'standalone/assets/a.woff',
        'standalone/assets/a.woff2',
        'standalone/assets/a.ttf',
        'standalone/assets/a.otf',
        'standalone/assets/a.mp3',
        'standalone/assets/a.mp4',
        'standalone/assets/a.webm',
        'standalone/assets/a.pdf',
        'standalone/assets/a.xyz'
    ];
    // T-23: the probe rows in this list are the T-19 stage's own use of the
    // mapping, so the flag is passed explicitly - the product's default is 404.
    const dist = { standalone: true, probeServed: true, exists: alwaysExists };
    for (const rawfilePath of rows) {
        const pathname = '/' + rawfilePath;
        const plan = planServe(pathname, 'GET', dist);
        assert.equal(plan.status, 200, pathname);
        assert.equal(plan.rawfilePath, rawfilePath, pathname);
        assert.equal(plan.mimeType, schemeMime(rawfilePath), `mime for ${rawfilePath}`);
        assert.equal(plan.cacheControl, schemeCache(rawfilePath), `cache for ${rawfilePath}`);
    }
});
