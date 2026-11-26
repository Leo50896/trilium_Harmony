// QA case T-20 - callee side of boundary contract docs/design/api/web-host.md,
// call C1 (cited by rule name, never by document version)
// (call C1 answered over HTTP by `AssetHttpServer`), plus the product fact T-20's
// DoD 2 asks for: the real Trilium `dist` really is packed into
// `entry/src/main/resources/rawfile/standalone/`, and the server's mapping really
// does reach every file the interface boots from.
//
// This case is what proves the difference between "a page came up" and "the app
// came up": a served HTML file whose `sw.js` is missing, or whose hashed chunk
// sits at a path the mapping cannot reach, still renders - it just renders
// broken. So the assertions are about the paths the runtime will really request.
//
// Contract facts being pinned (v7):
//   - C1 mapping, in order: `/probe/...`, `/standalone/...`, `/` or empty,
//     then any other root-relative path -> `standalone/<path>`.
//   - `sw.js` must sit at the root, unhashed, and arrive `Cache-Control: no-cache`
//     (v7 C1 "sw.js 的三条硬要求"). Root placement is what makes upstream's
//     `register("./sw.js", { scope: "/" })` legal without a
//     `Service-Worker-Allowed` header - the one thing T-19 proved was missing.
//   - Rules 8: `/api/...` belongs to the page's Service Worker, so the server
//     answers 404 and logs `[HTTP] sw-missing <url>`.
//
// `favicon.ico` and `manifest.webmanifest` are the two static references of
// index.html the contract's closed MIME table has no row for; see the note in the
// "code assets" test below.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

import { planServe } from '../../entry/src/main/ets/core/serve-plan.ts';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, '..', '..');
const rawfileDir = join(repoRoot, 'entry', 'src', 'main', 'resources', 'rawfile');
const distDir = join(rawfileDir, 'standalone');
const indexPath = join(distDir, 'index.html');
const swPath = join(distDir, 'sw.js');
const STANDALONE_REL = 'entry/src/main/resources/rawfile/standalone';

/** Every assertion below depends on the bundle being in place; naming it once keeps the reason short. */
const MISSING_DIST = [
    'no dist to check: ' + indexPath + ' does not exist.',
    'Run compatibility/build/build-standalone.mjs (pnpm --filter standalone build',
    'followed by a copy into entry/src/main/resources/rawfile/standalone/).',
    'This case fails on purpose instead of skipping - a skipped layout check',
    'reports green while proving nothing.'
].join(' ');

/** The mapping the running server uses once the bundle is packed in (C1, T-20 stage). */
const distOptions = () => ({ standalone: true, exists: (rawfilePath) => existsSync(join(rawfileDir, rawfilePath)) });

/** Every static reference of index.html, as written in the file. */
function staticReferences(html) {
    const found = [];
    const pattern = /(?:src|href)\s*=\s*(?:"([^"]+)"|'([^']+)')/g;
    let match = pattern.exec(html);
    while (match !== null) {
        const value = (match[1] ?? match[2] ?? '').trim();
        if (value.length > 0
            && !value.startsWith('#')
            && !value.startsWith('data:')
            && !value.startsWith('http://')
            && !value.startsWith('https://')
            && !value.startsWith('//')
            && !value.startsWith('?')
            && !value.startsWith('mailto:')) {
            found.push(value);
        }
        match = pattern.exec(html);
    }
    return found;
}

function toUrlPath(reference) {
    let path = reference;
    while (path.startsWith('./')) {
        path = path.substring(2);
    }
    if (!path.startsWith('/')) {
        path = '/' + path;
    }
    return path;
}

function filesUnder(dir) {
    if (!existsSync(dir)) {
        return [];
    }
    return readdirSync(dir, { recursive: true, withFileTypes: true })
        .filter((entry) => entry.isFile())
        .map((entry) => join(entry.parentPath ?? entry.path, entry.name));
}

// ---------------------------------------------------------------------------
// DoD 2 - the product is really there, in the shape the runtime needs
// ---------------------------------------------------------------------------

test('DoD 2: the dist entry point is packed into rawfile/standalone/', () => {
    assert.ok(existsSync(indexPath), MISSING_DIST);
    assert.ok(statSync(indexPath).isFile(), MISSING_DIST);
    assert.ok(readFileSync(indexPath, 'utf8').includes('<html'), 'index.html is not an HTML document');
});

test('v7 C1 sw.js ①②: sw.js sits at the dist ROOT and is not content-hashed', () => {
    assert.ok(existsSync(indexPath), MISSING_DIST);
    // ① at the root: `/sw.js` must map onto a file that really exists there.
    assert.ok(existsSync(swPath), 'sw.js is not at the dist root: ' + swPath +
        ' (upstream registers "./sw.js" with scope "/", so a sw.js under assets/ or src/ ' +
        'would cap the scope below "/" and the service worker would never register)');
    // ② unhashed: a hash here would orphan the previously registered worker.
    const hashed = filesUnder(distDir).filter((file) => /[\\/]sw[-.][^\\/]*\.js$/.test(file) && file !== swPath);
    assert.deepEqual(hashed.map((file) => file.substring(distDir.length + 1)), [],
        'sw.js must not be emitted under a hashed name');
});

test('DoD 2: the bundle emits hashed JS chunks under src/', () => {
    assert.ok(existsSync(indexPath), MISSING_DIST);
    const chunks = filesUnder(join(distDir, 'src')).filter((file) => file.endsWith('.js'));
    assert.ok(chunks.length > 0,
        'no src/*.js chunk: upstream\'s output.chunkFileNames is "src/[name]-[hash].js", so an empty ' +
        'src/ means either the build did not run or the copy dropped it');
});

test('DoD 2: the SQLite wasm the database runs on is inside the tree', () => {
    assert.ok(existsSync(indexPath), MISSING_DIST);
    // upstream's vite config copies it to assets/ under its unhashed name, because
    // the sqlite-wasm library resolves it by convention from inside the worker.
    const wasm = join(distDir, 'assets', 'sqlite3.wasm');
    assert.ok(existsSync(wasm), 'assets/sqlite3.wasm is missing - the database cannot open without it');
    assert.ok(statSync(wasm).size > 0, 'assets/sqlite3.wasm is empty');
});

test('DoD 2: every reference of index.html is relative (never a leading "/")', () => {
    assert.ok(existsSync(indexPath), MISSING_DIST);
    const absolute = staticReferences(readFileSync(indexPath, 'utf8')).filter((ref) => ref.startsWith('/'));
    assert.deepEqual(absolute, [],
        'index.html must use relative paths only (contract: web 必须只用相对路径); these start with "/"');
});

test('v7 C1 ④: every reference of index.html is reachable through the server mapping', () => {
    assert.ok(existsSync(indexPath), MISSING_DIST);
    const options = distOptions();
    const problems = [];
    for (const reference of staticReferences(readFileSync(indexPath, 'utf8'))) {
        const plan = planServe(toUrlPath(reference), 'GET', options);
        if (plan.status !== 200) {
            problems.push(reference + ' -> status ' + plan.status + ' (' + plan.body + ')');
        }
    }
    assert.deepEqual(problems, [], 'these references would 404 on the running server:\n' + problems.join('\n'));
});

test('v7 C1 MIME table: the code assets of index.html keep a real MIME type', () => {
    assert.ok(existsSync(indexPath), MISSING_DIST);
    const options = distOptions();
    // Every extension index.html actually references. `.ico` and `.webmanifest`
    // are in this list because the contract's table was extended to cover them
    // (Q-04 item 2): `favicon.ico` and `manifest.webmanifest` were arriving as
    // application/octet-stream, which made T-01's caller-side case red for a
    // reason that had nothing to do with the dist being in the wrong place.
    const CODE_EXTENSIONS = [
        '.js', '.mjs', '.css', '.wasm', '.json', '.woff', '.woff2', '.ttf', '.otf', '.svg', '.png',
        '.ico', '.webmanifest'
    ];
    const problems = [];
    for (const reference of staticReferences(readFileSync(indexPath, 'utf8'))) {
        const lower = reference.toLowerCase();
        if (!CODE_EXTENSIONS.some((extension) => lower.endsWith(extension))) {
            continue;
        }
        const plan = planServe(toUrlPath(reference), 'GET', options);
        if (plan.status !== 200) {
            continue; // already reported by the reachability test above
        }
        if (plan.mimeType === 'application/octet-stream') {
            problems.push(reference + ' -> ' + plan.rawfilePath + ' has no MIME entry');
        }
    }
    assert.deepEqual(problems, [], problems.join('\n'));
});

test('C1: the two copies of the MIME table agree on every extension index.html uses', async () => {
    // The contract keeps ONE table for both routes, and there are two copies of it
    // (`asset-map.ts` for the scheme route, `serve-plan.ts` for HTTP). A row added
    // to one and not the other is invisible until a file is served by the wrong
    // route - so the two are compared here directly, on the rows this task added.
    assert.ok(existsSync(indexPath), MISSING_DIST);
    const { mimeTypeFor: httpMime } = await import('../../entry/src/main/ets/core/serve-plan.ts');
    const { mimeTypeFor: schemeMime } = await import('../../entry/src/main/ets/core/asset-map.ts');

    assert.equal(httpMime('standalone/favicon.ico'), 'image/x-icon');
    assert.equal(httpMime('standalone/manifest.webmanifest'), 'application/manifest+json');

    for (const rawfilePath of ['standalone/favicon.ico', 'standalone/manifest.webmanifest',
        'standalone/index.html', 'standalone/sw.js', 'standalone/assets/sqlite3.wasm']) {
        assert.equal(schemeMime(rawfilePath), httpMime(rawfilePath),
            'the scheme route and the HTTP route disagree on ' + rawfilePath);
    }
});

test('C1: no file shipped in the bundle falls into the octet-stream hole', () => {
    assert.ok(existsSync(indexPath), MISSING_DIST);
    // A served-but-untyped file is the failure this catches: it loads (200) and the
    // engine refuses it. Only the files the page actually boots from are checked,
    // because the bundle also ships data files whose type is irrelevant (`.txt`,
    // `.csv`, `.md` samples inside the demo content).
    const options = distOptions();
    const wanted = ['/favicon.ico', '/manifest.webmanifest', '/sw.js', '/index.html'];
    const problems = [];
    for (const url of wanted) {
        const plan = planServe(url, 'GET', options);
        if (plan.status !== 200) {
            problems.push(url + ' -> status ' + plan.status);
            continue;
        }
        if (plan.mimeType === 'application/octet-stream') {
            problems.push(url + ' -> application/octet-stream (no MIME entry)');
        }
    }
    assert.deepEqual(problems, [], problems.join('\n'));
});

// ---------------------------------------------------------------------------
// v7 C2 - the entry is at the ROOT, which is what makes scope "/" legal
// ---------------------------------------------------------------------------

test('v7 C2: the root entry URL maps to standalone/index.html and is never cached', async () => {
    assert.ok(existsSync(indexPath), MISSING_DIST);
    for (const url of ['/index.html?mobile', '/index.html', '/', '']) {
        const plan = planServe(url === '' ? '/' : url, 'GET', distOptions());
        assert.equal(plan.status, 200, url);
        assert.equal(plan.rawfilePath, 'standalone/index.html', url);
        assert.equal(plan.mimeType, 'text/html; charset=utf-8', url);
        assert.equal(plan.cacheControl, 'no-cache', url);
    }

    // The host navigates to this one path, so it lives beside the mapping that has
    // to understand it - one source of truth instead of a literal in the .ets file
    // and a second one here. Its exact spelling is contract C2's.
    const { ENTRY_PATH } = await import('../../entry/src/main/ets/core/serve-plan.ts');
    assert.equal(ENTRY_PATH, '/index.html?mobile', 'contract C2 pins the entry at http://127.0.0.1:<port>/index.html?mobile');
    const entry = planServe(ENTRY_PATH, 'GET', distOptions());
    assert.equal(entry.status, 200);
    assert.equal(entry.rawfilePath, 'standalone/index.html');
});

test('v7 C1 sw.js ③: /sw.js is served as JS and is never cached', () => {
    assert.ok(existsSync(indexPath), MISSING_DIST);
    const plan = planServe('/sw.js', 'GET', distOptions());
    assert.equal(plan.status, 200);
    assert.equal(plan.rawfilePath, 'standalone/sw.js');
    assert.equal(plan.mimeType, 'text/javascript; charset=utf-8');
    // A cached sw.js would keep an outdated worker in control after an update.
    assert.equal(plan.cacheControl, 'no-cache');
});

test('v7 C1 ②④: /standalone/... and root-relative paths reach the same tree', () => {
    assert.ok(existsSync(indexPath), MISSING_DIST);
    const options = distOptions();
    const prefixed = planServe('/standalone/index.html', 'GET', options);
    const rooted = planServe('/index.html', 'GET', options);
    assert.equal(prefixed.status, 200);
    assert.equal(rooted.status, 200);
    assert.equal(prefixed.rawfilePath, rooted.rawfilePath);

    // A real hashed chunk, by the name the build actually emitted.
    const chunk = filesUnder(join(distDir, 'src')).filter((file) => file.endsWith('.js'))[0];
    const chunkUrl = '/src/' + chunk.substring(join(distDir, 'src').length + 1);
    const chunkPlan = planServe(chunkUrl, 'GET', options);
    assert.equal(chunkPlan.status, 200, chunkUrl);
    assert.equal(chunkPlan.mimeType, 'text/javascript; charset=utf-8', chunkUrl);
    assert.equal(chunkPlan.cacheControl, 'no-cache', chunkUrl);

    // The wasm must be application/wasm or the engine refuses to instantiate it.
    const wasmPlan = planServe('/assets/sqlite3.wasm', 'GET', options);
    assert.equal(wasmPlan.status, 200);
    assert.equal(wasmPlan.mimeType, 'application/wasm');
    // assets/ is the one immutable subtree (C1 cache rule).
    assert.equal(wasmPlan.cacheControl, 'max-age=31536000, immutable');
});

// ---------------------------------------------------------------------------
// v7 Rules 8 - /api/... belongs to the page's Service Worker, not to the server
// ---------------------------------------------------------------------------

test('v7 Rules 8: /api/... is channel A - the server answers 404 and names it sw-missing', async () => {
    assert.ok(existsSync(indexPath), MISSING_DIST);
    // Imported inside the test on purpose: the predicate is the one addition T-20
    // makes to serve-plan.ts, and a module-level import would turn its absence into
    // "the whole file failed to load" instead of "this behaviour is missing".
    const { isChannelAPath } = await import('../../entry/src/main/ets/core/serve-plan.ts');
    assert.equal(typeof isChannelAPath, 'function', 'serve-plan must export isChannelAPath');

    for (const url of ['/api/notes/root', '/api/fonts', '/api', '/api/bootstrap?x=1']) {
        assert.equal(isChannelAPath(url), true, url);
    }
    for (const url of ['/index.html', '/sw.js', '/src/main-abc.js', '/probe/index.html', '/assets/sqlite3.wasm']) {
        assert.equal(isChannelAPath(url), false, url);
    }

    // And the server still answers the contract's plain 404 - it never answers for
    // channel A, it only makes the failure findable in hilog.
    const plan = planServe('/api/notes/root', 'GET', distOptions());
    assert.equal(plan.status, 404);
    assert.equal(plan.body, 'not found: /api/notes/root');
});

// ---------------------------------------------------------------------------
// DoD 2 - the build output never enters git
// ---------------------------------------------------------------------------

test('DoD 2: the packed dist is ignored by git', () => {
    const gitignore = readFileSync(join(repoRoot, '.gitignore'), 'utf8');
    assert.ok(gitignore.split(/\r?\n/).some((line) => line.trim() === STANDALONE_REL + '/'),
        '.gitignore lost its "' + STANDALONE_REL + '/" line');

    const status = spawnSync('git', ['status', '--porcelain', '--', STANDALONE_REL], { cwd: repoRoot, encoding: 'utf8' });
    assert.equal(status.status, 0, 'git status failed: ' + (status.stderr ?? ''));
    assert.equal((status.stdout ?? '').trim(), '',
        'git reports files under ' + STANDALONE_REL + ' - the built bundle must never be committed:\n' + status.stdout);
});
