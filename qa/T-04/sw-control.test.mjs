// QA case T-04 - channel A (`/api/...`) is answered by the page's own Service Worker.
//
// ADR 0009 decided that channel A needs no interceptor of ours: upstream's worker
// already answers every `/api/...` subresource (images, fonts, media, iframes), and
// the host's only obligations are the three written in `web-host.md` C1 -
// the page entry sits at the ROOT of the origin, `sw.js` sits at the ROOT and is
// served `no-cache`, and root-relative asset paths reach `rawfile/standalone/**`.
// So this task writes no product code and this file has nothing to make pass; what
// it pins instead are the four ways the arrangement breaks SILENTLY on the device:
//
//  - `sw.js` missing, or reached through a subdirectory: a worker's default scope
//    ceiling is its own directory, so `scope:"/"` is refused with a `SecurityError`
//    that only the console shows, and the page keeps working while every image breaks.
//  - The entry document carrying a leading-slash or `../` reference: the document
//    base stops being the dist root, and `./sw.js` resolves somewhere else.
//  - `/api/...` falling into the dist mapping: the server would answer it itself -
//    either as a 200 (an `/api/...` file in the bundle shadowing the worker) or via
//    the SPA entry fallback (index.html served for an image request). Both look like
//    a normal page and a broken note.
//  - `/sw.js` arriving cacheable: the browser keeps answering with an old worker
//    after the bundle changed, and nothing on screen says why.
//
// The server side of the last one is `AssetHttpServer.ets`: it must NOT answer
// channel A, and its only `/api` knowledge is the `[HTTP] sw-missing` diagnostic
// (contract §Rules 8), which is what DoD 4 counts in hilog.
//
// Everything here reads files and pure logic, so `qa/run-all.ps1` runs it on Node.
// The packed tree at `entry/src/main/resources/rawfile/standalone/` is build output
// (git-ignored, `node compatibility/build/build-standalone.mjs` produces it); these
// cases fail loudly when it is absent rather than skipping, for the reason T-20's
// first case gives: a skipped presence check reports green while proving nothing.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { planServe, isChannelAPath, cacheControlFor, ENTRY_PATH } from '../../entry/src/main/ets/core/serve-plan.ts';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, '..', '..');
const distDir = join(repoRoot, 'entry', 'src', 'main', 'resources', 'rawfile', 'standalone');
const swPath = join(distDir, 'sw.js');
const indexPath = join(distDir, 'index.html');
const srcDir = join(distDir, 'src');
const serverSourcePath = join(repoRoot, 'entry', 'src', 'main', 'ets', 'host', 'AssetHttpServer.ets');

function mustRead(path) {
    assert.ok(existsSync(path), 'missing file: ' + path + ' (run node compatibility/build/build-standalone.mjs first)');
    const text = readFileSync(path, 'utf8');
    assert.ok(text.length > 0, 'empty file: ' + path);
    return text;
}

/** The `.js` chunks of the packed bundle. */
function bundleChunks() {
    assert.ok(existsSync(srcDir), 'the packed bundle has no src/ directory: ' + srcDir);
    return readdirSync(srcDir)
        .filter((name) => name.endsWith('.js'))
        .map((name) => ({ name, path: join(srcDir, name) }));
}

/**
 * Removes `//` and block comments, leaving string and template literals alone.
 *
 * A plain regex cannot do this job on a source file: ArkTS code carries URLs and
 * log formats in strings, and stripping from a `//` inside one would delete real
 * code - which is exactly the kind of quiet hole a source-reading check falls into.
 */
function stripComments(text) {
    let out = '';
    let quote = '';
    let i = 0;
    while (i < text.length) {
        const ch = text.charAt(i);
        const next = i + 1 < text.length ? text.charAt(i + 1) : '';
        if (quote !== '') {
            out += ch;
            if (ch === '\\') {
                out += next;
                i += 2;
                continue;
            }
            if (ch === quote) {
                quote = '';
            }
            i++;
            continue;
        }
        if (ch === '"' || ch === "'" || ch === '`') {
            quote = ch;
            out += ch;
            i++;
            continue;
        }
        if (ch === '/' && next === '/') {
            while (i < text.length && text.charAt(i) !== '\n') {
                i++;
            }
            continue;
        }
        if (ch === '/' && next === '*') {
            i += 2;
            while (i < text.length && !(text.charAt(i) === '*' && text.charAt(i + 1) === '/')) {
                if (text.charAt(i) === '\n') {
                    out += '\n';
                }
                i++;
            }
            i += 2;
            continue;
        }
        out += ch;
        i++;
    }
    return out;
}

/** The mapping the running product asks `planServe` with (`AssetHttpServer.respond`). */
function productMapping(filesPresent = false) {
    const probed = [];
    return {
        probed,
        options: {
            standalone: true,
            probeServed: false,
            exists: (rawfilePath) => {
                probed.push(rawfilePath);
                return filesPresent;
            }
        }
    };
}

test('root: the worker the page registers is packed at the root of the served tree', () => {
    assert.ok(existsSync(indexPath), 'the packed tree has no entry document: ' + indexPath);
    assert.ok(existsSync(swPath),
        'the packed tree has no sw.js. The page registers "./sw.js" with scope "/", and a worker\'s default '
        + 'scope ceiling is its own directory - one directory deeper and the registration is refused, which '
        + 'leaves the page looking fine and every image broken (ADR 0009).');
    assert.ok(statSync(swPath).isFile(), swPath + ' exists but is not a regular file');
    assert.ok(statSync(swPath).size > 0, swPath + ' is 0 bytes - a worker script with no body registers nothing');
});

test('root: the page registers that worker as "./sw.js" with scope "/"', () => {
    const pattern = /serviceWorker\.register\(\s*`([^`]*)`\s*,\s*\{\s*scope:\s*`([^`]*)`/g;
    const found = [];
    for (const chunk of bundleChunks()) {
        const text = readFileSync(chunk.path, 'utf8');
        for (const match of text.matchAll(pattern)) {
            found.push({ chunk: chunk.name, script: match[1], scope: match[2] });
        }
    }
    assert.equal(found.length, 1,
        'expected exactly one service worker registration in the bundle, found ' + found.length + ': '
        + JSON.stringify(found) + '. A second one would register a second worker for the same scope.');
    assert.equal(found[0].script, './sw.js',
        'the worker script must be "./sw.js" - relative to the document at the root of the origin. '
        + 'Any other specifier resolves outside the root and caps the scope there: ' + found[0].script);
    assert.equal(found[0].scope, '/',
        'the registration must ask for scope "/", or channel A is answered only under a subdirectory: '
        + found[0].scope);
});

test('root: the entry document asks for nothing through a subdirectory or an absolute path', () => {
    const html = mustRead(indexPath);
    const references = [...html.matchAll(/(?:src|href)\s*=\s*"([^"]*)"/g)].map((match) => match[1]);
    assert.ok(references.length > 0, 'the entry document references no script or stylesheet at all');
    const offenders = [];
    for (const reference of references) {
        if (reference.startsWith('/') || reference.startsWith('../') || reference.startsWith('standalone/')) {
            offenders.push(reference);
        }
    }
    assert.deepEqual(offenders, [],
        'these references move the document base off the dist root, so "./sw.js" no longer resolves to '
        + '/sw.js and scope "/" fails: ' + offenders.join(', '));
});

test('root: the worker claims channel A\'s prefixes, copied from upstream\'s own table', () => {
    const sw = mustRead(swPath);
    // The list the worker matches a request against. Dropping a row here is how
    // channel A breaks for one kind of asset only - an empty page with broken images,
    // or a code note whose highlighting font 404s (contract "前缀表必须与上游一致",
    // upstream `sw.ts` / `local-bridge.ts`).
    const required = ['/bootstrap', '/api/', '/sync/', '/search/', '/custom/'];
    for (const prefix of required) {
        assert.ok(sw.includes('`' + prefix + '`'),
            'the packed worker no longer claims ' + prefix + ' - every request under it would be passed '
            + 'through to the host, which does not answer it (contract §Rules 8)');
    }
    assert.ok(sw.includes('/share/assets/'),
        'the packed worker lost its /share/assets/ exclusion: those are files the build ships, and the '
        + 'worker must pass them through to the host instead of answering them itself');
});

test('channel A: the packed tree holds no file under api/, so nothing can shadow the worker', () => {
    const apiDir = join(distDir, 'api');
    assert.equal(existsSync(apiDir), false,
        'the bundle now ships an api/ subtree (' + apiDir + '). The dist mapping maps every unprefixed path '
        + 'into standalone/**, so such a file would be served by the host with a 200 and the worker would '
        + 'never see that request.');
});

test('channel A: an /api request is planned as 404 with the path named, never as a file', () => {
    const targets = [
        '/api',
        '/api/',
        '/api/fonts',
        '/api/fonts?v=1',
        '/api/notes/abc123/attachments/image.png',
        '/api/image/xyz?type=png',
        // A browser sends the target of a link element exactly as written; the page's
        // own font stylesheet link is the relative "api/fonts" (upstream font.ts).
        'http://127.0.0.1:19281/api/fonts'
    ];
    for (const target of targets) {
        const { options, probed } = productMapping();
        const plan = planServe(target, 'GET', options);
        assert.equal(plan.status, 404, target + ' must answer 404 (the host does not answer channel A)');
        assert.equal(plan.rawfilePath, '', target + ' must not name a rawfile to stream');
        assert.ok(plan.body.startsWith('not found: /api'),
            target + ': the 404 body must name the request path, which is what the [HTTP] sw-missing line '
            + 'beside it points at: ' + plan.body);
        assert.equal(probed.length, 1, target + ' should be probed as exactly one candidate rawfile');
        assert.ok(probed[0].startsWith('standalone/api'),
            target + ' was probed as ' + probed[0] + ', which is outside the dist tree');
        assert.notEqual(probed[0], 'standalone/index.html', target + ' must not fall back to the page entry');
    }
});

test('channel A: the page entry fallback never answers an /api path', () => {
    // "/" and "" map to the dist entry (contract C1). If that fallback ever ran for
    // /api/..., the request would get a 200 carrying index.html: a broken image with
    // nothing in hilog to explain it.
    // The option set models the packed tree as it is: the entry document exists and
    // nothing else does. (An `exists` that says yes to everything would make the
    // mapping answer 200 for any path, which says nothing about /api.)
    const packedTree = { standalone: true, probeServed: false, exists: (path) => path === 'standalone/index.html' };
    for (const target of ['/api', '/api/fonts']) {
        const plan = planServe(target, 'GET', packedTree);
        assert.notEqual(plan.rawfilePath, 'standalone/index.html', target + ' was answered with the page entry');
        assert.equal(plan.status, 404, target + ' answered ' + plan.status + ' although the host owns no such file');
    }
    // The same options DO answer the entry itself, so the two cases above are not
    // simply a statement that nothing is ever served.
    const entry = planServe('/', 'GET', packedTree);
    assert.equal(entry.status, 200);
    assert.equal(entry.rawfilePath, 'standalone/index.html');
    // ADR 0009 obligation 1: the entry must stay at the ROOT of the origin.
    assert.equal(ENTRY_PATH, '/index.html?mobile',
        'the entry path must stay at the origin root; serving it from /standalone/ would cap the worker '
        + 'scope at /standalone/ (ADR 0009)');
});

test('channel A: only the /api/ prefix counts, not a name that merely starts with "api"', () => {
    const channelA = ['/api', '/api/', '/api/fonts', '/api/fonts?v=1', 'http://127.0.0.1:19281/api/fonts'];
    for (const target of channelA) {
        assert.equal(isChannelAPath(target), true, target + ' is channel A and must be named in hilog when 404');
    }
    const notChannelA = ['/apiary', '/v1/api/fonts', '/share/api/x', '/API/fonts', '/ap', '/'];
    for (const target of notChannelA) {
        assert.equal(isChannelAPath(target), false,
            target + ' is not channel A; reporting it as missing would bury the real line in false ones');
    }
});

test('server: AssetHttpServer does not answer channel A itself, it only names the miss', () => {
    const code = stripComments(mustRead(serverSourcePath));

    const queries = [...code.matchAll(/isChannelAPath\s*\(/g)];
    assert.equal(queries.length, 1,
        'the server must ask "is this channel A?" exactly once - where it writes the [HTTP] sw-missing '
        + 'diagnostic. Found ' + queries.length + ' call(s), which means a branch of its own exists.');

    // The first occurrence in the file is the import list; the call is the match.
    const useAt = queries[0].index;
    const guard = code.slice(Math.max(0, useAt - 400), useAt);
    assert.ok(/STATUS_NOT_FOUND/.test(guard) && /plan\.status/.test(guard),
        'the single isChannelAPath() must sit in the plan.status === STATUS_NOT_FOUND test, so it can only '
        + 'ever describe a request the host has already refused. Guard seen: ' + guard.trim());

    const literals = [...code.matchAll(/["']\/api/g)];
    assert.equal(literals.length, 0,
        'the server holds a "/api" literal in code: ' + literals.map((m) => m[0]).join(', ')
        + '. The path test lives in serve-plan.ts (isChannelAPath) so the two cannot drift.');

    const missing = [...code.matchAll(/sw-missing/g)];
    assert.equal(missing.length, 1,
        'exactly one [HTTP] sw-missing log line - it is the machine clue DoD 4 counts in hilog, so a second '
        + 'one (or a missing one) makes that count meaningless. Found ' + missing.length + '.');

    const mappings = [...code.matchAll(/planServe\s*\(/g)];
    assert.equal(mappings.length, 1,
        'the request mapping must be called from exactly one place, so there is one copy of the rules: '
        + mappings.length + ' call(s) found');
});

test('ADR 0009 obligation 2: /sw.js is served from the dist root, no-cache, as a worker script', () => {
    const plan = planServe('/sw.js', 'GET', { standalone: true, exists: (path) => path === 'standalone/sw.js' });
    assert.equal(plan.status, 200, '/sw.js must be served; without it the registration has no script');
    assert.equal(plan.rawfilePath, 'standalone/sw.js', '/sw.js must map into the dist tree unchanged');
    assert.equal(plan.mimeType, 'text/javascript; charset=utf-8',
        'a worker script served with any other MIME type is refused by the browser');
    assert.equal(plan.cacheControl, 'no-cache',
        'the worker must never be cached: a stale sw.js keeps answering after the bundle changed, and '
        + 'nothing on screen says so (ADR 0009 obligation 2)');
    assert.equal(cacheControlFor('standalone/index.html'), 'no-cache', 'the entry document must not be cached either');
    assert.equal(cacheControlFor('standalone/assets/main-abc123.js'), 'max-age=31536000, immutable',
        'content-hashed assets stay cacheable; only the boot files are no-cache');
});
