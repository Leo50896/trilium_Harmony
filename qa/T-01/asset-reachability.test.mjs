// QA case T-01 - caller side of the boundary contract
// docs/design/api/web-host.md, call C1 (cited by rule name, never by document
// version) - the `web` half of it.
//
// It proves: every relative URL that `index.html` references statically can be
// resolved by asset-map and does not fall into the `application/octet-stream`
// MIME hole, against the real `dist` that is packed into `rawfile/standalone/`.
//
// It does NOT prove: worker scripts, dynamic `import()`, `.wasm` files, or paths
// assembled at runtime - a static scan cannot see those. Segment 2 ("the interface
// really comes up, a note really persists") is what proves them.
//
// Per tasks.md T-01 DoD 8 this case MUST fail when there is no `dist` (never
// skipped): a silently skipped reachability check is a green run that checked less
// than it says. Only when segment 1 is falsified does the task record it as
// `not run - 段 1 证伪，没有 dist`, and that is written in the evidence file, not
// here.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { MIME_FALLBACK, resolveAsset } from '../../entry/src/main/ets/core/asset-map.ts';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, '..', '..');
const rawfileDir = join(repoRoot, 'entry', 'src', 'main', 'resources', 'rawfile');
const distDir = join(rawfileDir, 'standalone');
const indexPath = join(distDir, 'index.html');

const MISSING_DIST = [
    'no dist to check: ' + indexPath + ' does not exist.',
    'Build the standalone bundle and copy it into entry/src/main/resources/rawfile/standalone/',
    '(T-02 does that automatically; for the M1 probe it is done by hand).',
    'This case fails on purpose instead of skipping - a skipped reachability check',
    'reports green while proving nothing.'
].join(' ');

/** Every static reference of index.html, normalized to an absolute URL path. */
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

test('the dist entry point exists (this case is never skipped)', () => {
    assert.ok(existsSync(indexPath), MISSING_DIST);
    assert.ok(statSync(indexPath).isFile(), MISSING_DIST);
});

test('index.html references at least one relative asset', () => {
    assert.ok(existsSync(indexPath), MISSING_DIST);
    const html = readFileSync(indexPath, 'utf8');
    const references = staticReferences(html);
    assert.ok(references.length > 0, 'index.html references no static asset at all: ' + references.join(', '));
});

test('every static reference of index.html resolves and has a real MIME type', () => {
    assert.ok(existsSync(indexPath), MISSING_DIST);
    const html = readFileSync(indexPath, 'utf8');
    const references = staticReferences(html);
    const exists = (rawfilePath) => existsSync(join(rawfileDir, rawfilePath));

    const problems = [];
    for (const reference of references) {
        const urlPath = toUrlPath(reference);
        const resolution = resolveAsset(urlPath, 'GET', exists);
        if (resolution.status !== 200) {
            problems.push(`${reference} -> status ${resolution.status} (${resolution.body})`);
            continue;
        }
        if (resolution.mimeType === MIME_FALLBACK) {
            problems.push(`${reference} -> ${resolution.rawfilePath} has no MIME entry (application/octet-stream)`);
            continue;
        }
        if (!existsSync(join(rawfileDir, resolution.rawfilePath))) {
            problems.push(`${reference} -> ${resolution.rawfilePath} is not in rawfile/`);
        }
    }
    assert.deepEqual(problems, [], 'these references would not be served by the scheme handler:\n' + problems.join('\n'));
});

test('the dist entry point is served as HTML and is not cached', () => {
    assert.ok(existsSync(indexPath), MISSING_DIST);
    const exists = (rawfilePath) => existsSync(join(rawfileDir, rawfilePath));
    const resolution = resolveAsset('/', 'GET', exists);
    assert.equal(resolution.status, 200);
    assert.equal(resolution.rawfilePath, 'standalone/index.html');
    assert.equal(resolution.mimeType, 'text/html; charset=utf-8');
    assert.equal(resolution.cacheControl, 'no-cache');
});
