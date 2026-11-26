// Task: T-02 — 可重复构建流水线.
// Traceability: M2 plan case `T-02-3` -> T-02 DoD 8 ("装机后界面仍能起来；空 overlay/ 也算一致") and the
//   overlay half of ADR 0003 + compatibility/README.md §"overlay 的命名约定".
// It proves: the number prefix in compatibility/overlay/standalone/ is the load order the built
//   index.html actually uses - every CSS first, then every NN-*.js, all before the upstream entry
//   script - and that everything in that directory is really in the bundle.
//
// Read against the *packed* index.html, not the Vite config: the config describes an intention, the
// bundle is what the phone loads. A tag that never made it into the head is invisible to every
// intention.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, '..', '..');
const buildDir = join(repoRoot, 'compatibility', 'build');
const { overlayTags, OVERLAY_DIRECTORY } = await import(pathToFileURL(join(buildDir, 'inject.mjs')).href);

const overlaySourceDir = join(repoRoot, OVERLAY_DIRECTORY);
const packedRoot = join(repoRoot, 'entry', 'src', 'main', 'resources', 'rawfile', 'standalone');
const packedHtmlPath = join(packedRoot, 'index.html');
const packedOverlayDir = join(packedRoot, 'overlay');

const sourceNames = readdirSync(overlaySourceDir, { withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => entry.name)
    .sort();
const html = readFileSync(packedHtmlPath, 'utf8');

/** css first (by name), then NN-*.js (by name) - the rule `overlayTags` implements. */
const injectable = [
    ...sourceNames.filter((name) => name.endsWith('.css')),
    ...sourceNames.filter((name) => /^\d+-[^/]*\.js$/.test(name))
];

/** Every `<link href="overlay/...">` and `<script src="overlay/...">`, in document order. */
function overlayTagsInDocument() {
    const found = [];
    for (const match of html.matchAll(/<(link|script)\b[^>]*?(?:href|src)="([^"]*overlay\/[^"]*)"/gi)) {
        const tag = match[1].toLowerCase();
        const attribute = tag === 'link' ? 'href' : 'src';
        const url = new RegExp(attribute + '="([^"]+)"', 'i').exec(match[0]);
        found.push({ tag, url: url[1], index: match.index, raw: match[0] });
    }
    return found;
}

const documentTags = overlayTagsInDocument();

test('overlay: the packed index.html injects exactly the CSS and NN-*.js files that are in the directory', () => {
    for (const name of sourceNames) {
        const isCss = name.endsWith('.css');
        const isScript = /^\d+-[^/]*\.js$/.test(name);
        const injected = documentTags.some((tag) => tag.url === 'overlay/' + name);
        if (isCss || isScript) {
            assert.equal(injected, true,
                name + ' is a file load order applies to ("' + (isCss ? '*.css' : 'NN-*.js') + '") but the ' +
                'packed index.html never asks for it: it sits in the bundle and nothing loads it');
        }
    }
    assert.deepEqual(documentTags.map((tag) => tag.url.replace(/^overlay\//, '')).sort(), [...injectable].sort(),
        'the packed page must ask for every injectable file and for no other overlay file');
});

test('overlay: CSS comes first and each group ascends by file name - the prefix is the load order', () => {
    const order = documentTags.map((tag) => tag.url.replace(/^overlay\//, ''));
    assert.deepEqual(order, injectable,
        'the injected order must be exactly "every *.css by name, then every NN-*.js by name".\n' +
        '  expected: ' + JSON.stringify(injectable) + '\n  in page: ' + JSON.stringify(order));

    for (const tag of documentTags) {
        if (tag.tag === 'link') {
            assert.match(tag.raw, /rel="stylesheet"/i,
                'an overlay <link> must declare rel="stylesheet": ' + tag.raw);
        } else {
            assert.match(tag.raw, /type="module"/i,
                'an overlay <script> must be type="module": a classic script cannot import ' +
                '10-host-core.js, and the siblings share one module instance precisely because they are ' +
                'modules. Got: ' + tag.raw);
        }
    }
});

test('overlay: every tag is relative, sits in <head>, and comes before the upstream entry script', () => {
    assert.equal(documentTags.length, injectable.length,
        'one tag per injectable file: ' + documentTags.length + ' vs ' + injectable.length);
    for (const tag of documentTags) {
        assert.match(tag.url, /^overlay\/[A-Za-z0-9._-]+$/,
            'overlay URLs are relative and never start with "/": the page is served from a loopback ' +
            'origin and an absolute path would work here and break under any other mount. Got: ' + tag.url);
    }

    const headMatch = /<head\b[^>]*>[\s\S]*?<\/head>/i.exec(html);
    assert.notEqual(headMatch, null, 'index.html must still have a <head>');
    const headEnd = headMatch.index + headMatch[0].length;
    const entry = /<script\b[^>]*src="\.\/src\/main-[^"]+\.js"/i.exec(html);
    assert.notEqual(entry, null,
        'the packed index.html must still name the upstream entry script ("./src/main-*.js") - without it ' +
        'this case has nothing to order the overlay against');

    for (const tag of documentTags) {
        assert.equal(tag.index < headEnd, true,
            'overlay tag ' + tag.url + ' must be inside <head>: a stylesheet arriving after the body is ' +
            'already painting, or a glue module after the app has booted, runs too late');
        assert.equal(tag.index < entry.index, true,
            'overlay tag ' + tag.url + ' must come before the upstream entry script, or the app boots ' +
            'before the glue that is supposed to shape it');
    }
});

test('overlay: the generator and the bundle agree, file for file', () => {
    const tags = overlayTags(sourceNames);
    assert.equal(OVERLAY_DIRECTORY, 'compatibility/overlay/standalone',
        'the directory both the Vite config and the copy step resolve is pinned here, so they cannot drift apart');
    assert.deepEqual(tags.map((tag) => tag.tag + ' ' + (tag.attrs.href ?? tag.attrs.src)),
        documentTags.map((tag) => tag.tag + ' ' + tag.url),
        'what the generator would inject and what the bundle did inject must be the same list');
    for (const tag of tags) {
        assert.equal(tag.injectTo, 'head-prepend', 'every overlay tag is injected into <head>');
    }
    assert.equal(overlayTags([]).length, 0,
        'an empty overlay directory adds nothing at all - DoD 8 says an empty overlay must still count as ' +
        'consistent, so this must stay 0 rather than throwing');
});

test('overlay: the packed overlay/ directory holds exactly the source directory, extra files included', () => {
    assert.equal(existsSync(packedOverlayDir), true,
        'the bundle has no overlay/ directory: ' + packedOverlayDir);
    const packedNames = readdirSync(packedOverlayDir, { withFileTypes: true })
        .filter((entry) => entry.isFile())
        .map((entry) => entry.name)
        .sort();

    // Both directions. A file that is in the source but not the bundle is a file the running app cannot
    // load; a file in the bundle but not the source is a stale copy that the next rebuild will not
    // explain. Files that are copied but not injected (a .md note, a draft) are part of this set on
    // purpose - they must arrive too, they just do not get a tag.
    assert.deepEqual(packedNames, sourceNames,
        'packed overlay/ and compatibility/overlay/standalone/ must hold the same files.\n' +
        '  only in source: ' + JSON.stringify(sourceNames.filter((name) => !packedNames.includes(name))) + '\n' +
        '  only in bundle: ' + JSON.stringify(packedNames.filter((name) => !sourceNames.includes(name))));

    for (const name of packedNames) {
        const sourceBytes = readFileSync(join(overlaySourceDir, name));
        const packedBytes = readFileSync(join(packedOverlayDir, name));
        assert.equal(packedBytes.equals(sourceBytes), true,
            name + ' in the bundle differs from the source file: the app is running an older copy');
    }
});
