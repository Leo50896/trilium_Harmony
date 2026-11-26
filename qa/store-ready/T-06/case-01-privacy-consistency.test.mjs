// Case T-06 - one written policy, two renderings that cannot drift apart.
//
// PRD v4 MH6 asks for a single Chinese privacy text that produces BOTH the full text inside the app AND
// a static HTML page AGC can point at ("无登录、无跳转、可被自动分析"). ADR 0017 chose the shape this
// case checks: `compatibility/overlay/standalone/60-about-privacy.js` is the ONLY source, and
// `compatibility/build/build-store-docs.mjs` renders `docs/store/privacy-policy.html` from it.
//
// What this case asserts, and why each piece is here:
//
//   1. the source exists, is shaped the way ADR 0017 pins it (one title string, an ordered section
//      list of heading + paragraphs), and its FILE NAME is one the overlay injector will actually pick
//      up. The name rule is not restated from memory: `overlayTags()` from `inject.mjs` is asked, so a
//      rename that stops matching `^\d+-[^/]*\.js$` turns this red instead of silently shipping an
//      overlay file that the page never loads (`build-standalone.mjs:431` makes that a build error);
//   2. the generated page is self-contained - one file that can be published as-is: a doctype, a
//      charset, `<html lang="zh-CN">`, styles inline, and none of `<script>`, `<link>`, `<form>`,
//      `refresh` or a remote image, all of which would make "the published address" depend on
//      something the reviewer's analyser cannot see;
//   3. the committed HTML really is what the generator writes today (byte for byte, no BOM, no CR) -
//      "generated, then committed" rather than "hand-written next to a generator";
//   4. the ADR 0017 comparison - rules 1, 1b, 2-7 - passes between the source and the committed HTML.
//      This file implements those rules ITSELF (its own element scan, its own entity decoder, its own
//      whitespace collapse) instead of calling the generator's copy of them, because a check that asks
//      the thing under test whether it agrees with itself proves only that it is self-consistent;
//   5. the three meanings the row's DoD names are each their OWN paragraph, asserted by PARAGRAPH
//      POSITION - not by "the phrase appears somewhere in the page", which a page of one long run-on
//      paragraph would also satisfy;
//   6. `--check` exits 0 on the committed tree, and - the half that is easy to forget - it can go RED:
//      one character changed and an extra piece of body text are refused (rule 1b), while a change that
//      the ADR rules are defined to look past (indentation inside a paragraph, a character written as
//      a numeric entity) still passes. That pair is what distinguishes "compares by the rules" from
//      "compares bytes", and a byte comparison would be the wrong check: it would red a harmless
//      re-indent and it would not know that `&#26412;` is the same character as `本`.
//
// What this case deliberately does NOT prove: that the page inside the app shows the same paragraphs -
// that is T-07's case (`renderAboutPage()`), and it runs against the very same source module; nor that
// AGC's form holds the same words, which is typed in by hand from this HTML (ADR 0017 §"三处一致，第三
// 处是手填的"). It also builds nothing: qa/gaps.md G6 keeps builds out of the shared suite, and T-06
// does not hold the build token.
//
// Why the two modules are loaded through `importIfPresent` rather than by a top-level named import: a
// named import of an export that does not exist yet, or of a file that does not exist yet, is a
// link-time error, so the first run would die on the loader and prove nothing about the missing
// behaviour. Binding what is there and asserting on it keeps the red inside the assertion that names
// what has to exist.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { OVERLAY_DIRECTORY, overlayTags } from '../../../compatibility/build/inject.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, '..', '..', '..');

/** The one source of the policy text (ADR 0017 §选择), named as the row's file list names it. */
const SOURCE_FILE_NAME = '60-about-privacy.js';
const sourcePath = join(repoRoot, ...OVERLAY_DIRECTORY.split('/'), SOURCE_FILE_NAME);

/** The published page AGC points at (`docs/store/`, next to the market icon T-02 wrote). */
const htmlPath = join(repoRoot, 'docs', 'store', 'privacy-policy.html');

async function importIfPresent(specifier) {
    try {
        return { module: await import(specifier) };
    } catch (error) {
        return { error };
    }
}

const privacyBinding = await importIfPresent(
    '../../../compatibility/overlay/standalone/60-about-privacy.js');
const generatorBinding = await importIfPresent('../../../compatibility/build/build-store-docs.mjs');
// The About page's data (T-07's file, read-only here): `APP_META.agplSourceUrl` is the ONE owner of the
// corresponding-source address, and the licence paragraph below has to name the same string.
const metaBinding = await importIfPresent(
    '../../../compatibility/overlay/standalone/60-about-meta.js');

const upstreamJsonPath = join(repoRoot, 'compatibility', 'build', 'upstream.json');

function load(binding, what) {
    if (binding.error !== undefined) {
        assert.fail(what + ' could not be loaded: ' + binding.error.message);
    }
    return binding.module;
}

function privacySource() {
    return load(privacyBinding, 'the unique source ' + sourcePath);
}

function generator() {
    return load(generatorBinding, 'the generator compatibility/build/build-store-docs.mjs');
}

function committedHtml() {
    assert.equal(existsSync(htmlPath), true,
        'docs/store/privacy-policy.html does not exist. ADR 0017 has the generator write it and this '
        + 'task commit it; run `node compatibility/build/build-store-docs.mjs` from the repository root');
    return readFileSync(htmlPath, 'utf8');
}

// ---------------------------------------------------------------------------
// ADR 0017's comparison rules, implemented here on purpose
//
// Rules 1, 1b, 2-7. The generator has its own copy; this one is written from the ADR text so that
// "the generator says it matches" is not the evidence for "it matches".
// ---------------------------------------------------------------------------

/**
 * Rule 1b under the row's stricter wording. The ADR says visible text may only come from `h1`/`h2`/`p`
 * (besides `<style>` and comments); the row's DoD says no other TEXT NODE at all. The committed page
 * satisfies the stricter reading - it carries no whitespace between the elements of `<body>` - so the
 * check here is the stricter one, and QA reading the row cannot fail it on a technicality.
 */
const BLOCK_PATTERN = /<(h1|h2|p)\b[^>]*>([\s\S]*?)<\/\1\s*>/gi;

const NAMED_ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: '\u00a0' };

/** Rule 2: `&amp;` `&lt;` `&gt;` `&nbsp;` `&#…` `&#x…` back to characters. */
function decodeEntities(text) {
    return String(text).replace(/&(#[0-9]+|#[xX][0-9a-fA-F]+|[a-zA-Z][a-zA-Z0-9]*);/g, (whole, body) => {
        if (body.charAt(0) === '#') {
            const hexadecimal = body.charAt(1) === 'x' || body.charAt(1) === 'X';
            const code = Number.parseInt(hexadecimal ? body.slice(2) : body.slice(1), hexadecimal ? 16 : 10);
            const isSurrogate = code >= 0xd800 && code <= 0xdfff;
            if (!Number.isFinite(code) || code <= 0 || code > 0x10ffff || isSurrogate) {
                return whole;
            }
            return String.fromCodePoint(code);
        }
        const named = NAMED_ENTITIES[body.toLowerCase()];
        return named === undefined ? whole : named;
    });
}

/** Rules 2-5 applied to one block of text: decode, unify newlines, collapse whitespace, trim. */
function normalizeBlock(text) {
    return decodeEntities(text)
        .replace(/\r\n/g, '\n')
        .replace(/\r/g, '\n')
        .replace(/\s+/g, ' ')
        .trim();
}

function bodyOf(html) {
    const match = /<body\b[^>]*>([\s\S]*?)<\/body\s*>/i.exec(html);
    return match === null ? null : match[1];
}

/** Rule 1: the `h1`/`h2`/`p` text contents, in document order. */
function htmlBlocks(html) {
    const body = bodyOf(html);
    assert.notEqual(body, null,
        'the page has no <body> element, so there is no text to compare against the source');
    const blocks = [];
    const pattern = new RegExp(BLOCK_PATTERN.source, 'gi');
    let match;
    while ((match = pattern.exec(body)) !== null) {
        blocks.push({ tag: match[1].toLowerCase(), text: match[2] });
    }
    return { body, blocks };
}

/** Rule 1b: whatever text is left in `<body>` once the three tags, comments and `<style>` are gone. */
function foreignBodyText(body) {
    return body
        .replace(/<(h1|h2|p)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, '')
        .replace(/<!--[\s\S]*?-->/g, '')
        .replace(/<style\b[^>]*>[\s\S]*?<\/style\s*>/gi, '')
        .replace(/<![^>]*>/g, '')
        .replace(/<\/?[a-zA-Z][^>]*>/g, '');
}

/** Rule 6: the source side - title, then each section's heading followed by its paragraphs. */
function sourceBlocks(title, sections) {
    const blocks = [{ tag: 'h1', text: title }];
    for (const section of sections) {
        blocks.push({ tag: 'h2', text: section.heading });
        for (const paragraph of section.paragraphs) {
            blocks.push({ tag: 'p', text: paragraph });
        }
    }
    return blocks;
}

function normalized(blocks) {
    return blocks
        .map((block) => ({ tag: block.tag, text: normalizeBlock(block.text) }))
        .filter((block) => block.text !== '');
}

/** Rules 1-7 over the committed page, returning the normalised blocks for the position assertions. */
function compareSourceAndPage(title, sections, html) {
    const { body, blocks } = htmlBlocks(html);
    assert.equal(foreignBodyText(body), '',
        'rule 1b: <body> carries text that does not come from an <h1>, <h2> or <p>. A note hand-written '
        + 'into the page is invisible to a comparison that only collects those three tags, and it is '
        + 'plainly visible to whoever reads the published policy');

    const actual = normalized(blocks);
    const expected = normalized(sourceBlocks(title, sections));

    assert.equal(actual.length, expected.length,
        'rule 7: the page renders ' + actual.length + ' block(s) but the source holds ' + expected.length
        + '. Expected, in order:\n' + expected.map((block) => '  <' + block.tag + '> ' + block.text).join('\n')
        + '\nGot:\n' + actual.map((block) => '  <' + block.tag + '> ' + block.text).join('\n'));

    for (let index = 0; index < expected.length; index++) {
        assert.equal(actual[index].tag, expected[index].tag,
            'rule 7: block ' + index + ' is a <' + actual[index].tag + '> in the page and a <'
            + expected[index].tag + '> in the source');
        assert.equal(actual[index].text, expected[index].text,
            'rule 7: block ' + index + ' differs character for character.\n  source: '
            + JSON.stringify(expected[index].text) + '\n  page:   ' + JSON.stringify(actual[index].text));
    }
    return actual;
}

/** Where a (section, paragraph) pair lands in the flat block list - the row asks for a POSITION. */
function blockPosition(sections, sectionIndex, paragraphIndex) {
    let position = 1;
    for (let index = 0; index < sectionIndex; index++) {
        position += 1 + sections[index].paragraphs.length;
    }
    return position + 1 + paragraphIndex;
}

/** `https://github.com/TriliumNext/Trilium.git/` -> `github.com/triliumnext/trilium`. */
function repositoryKey(address) {
    let parsed;
    try {
        parsed = new URL(address);
    } catch {
        return '';
    }
    const path = parsed.pathname.replace(/\/+$/, '').replace(/\.git$/i, '');
    return (parsed.host + path).toLowerCase();
}

/**
 * Whether `address` points at the project this app is a modified build OF, rather than at this build.
 *
 * The upstream repository is read from `compatibility/build/upstream.json` instead of being written
 * again here: the manifest already pins which upstream tree the build fetches and verifies, and a second
 * copy of that name is a second thing to keep right (ADR 0016 §5).
 */
function isUpstreamRepository(address) {
    const manifest = JSON.parse(readFileSync(upstreamJsonPath, 'utf8'));
    const repository = manifest?.upstream?.repository;
    assert.equal(typeof repository, 'string',
        'compatibility/build/upstream.json no longer names `upstream.repository`, so "is this address the '
        + 'upstream project or this build?" cannot be answered from the repository');
    return repositoryKey(address) === repositoryKey('https://github.com/' + repository);
}

// ---------------------------------------------------------------------------
// fixtures: a temporary directory holding one page, for `--check` to be pointed at
// ---------------------------------------------------------------------------

/** Runs `--check` against `htmlText` in a throwaway checkout and returns what it said. */
function checkOn(htmlText) {
    const build = generator();
    const root = mkdtempSync(join(tmpdir(), 'crew-T-06-check-'));
    try {
        const layout = build.storeDocsLayout(root);
        mkdirSync(dirname(layout.htmlPath), { recursive: true });
        writeFileSync(layout.htmlPath, htmlText, 'utf8');

        const lines = [];
        const code = build.main({
            argv: ['--check'],
            layout,
            log: (line) => lines.push(String(line)),
            warn: (line) => lines.push(String(line)),
        });
        return { code, lines, onDisk: readFileSync(layout.htmlPath, 'utf8') };
    } finally {
        rmSync(root, { recursive: true, force: true });
    }
}

/** The first paragraph of the policy, as the source writes it (the fixture edits below aim at it). */
function firstParagraph() {
    const privacy = privacySource();
    const paragraph = privacy.PRIVACY_SECTIONS[0]?.paragraphs?.[0];
    assert.equal(typeof paragraph, 'string',
        'PRIVACY_SECTIONS[0].paragraphs[0] is not a string, so the fixtures below have nothing to edit');
    return paragraph;
}

// ---------------------------------------------------------------------------
// the source
// ---------------------------------------------------------------------------

test('T-06: the unique source exists and is shaped the way ADR 0017 pins', () => {
    assert.equal(existsSync(sourcePath), true,
        'there is no ' + sourcePath + '. ADR 0017 §选择 makes this file the ONE source of the policy '
        + 'text: the app renders it and the generator copies it, so without it both the in-app page and '
        + 'the published HTML have nothing to say');

    const privacy = privacySource();

    assert.equal(typeof privacy.PRIVACY_TITLE, 'string',
        'the source exports no `PRIVACY_TITLE` string');
    assert.notEqual(privacy.PRIVACY_TITLE.trim(), '',
        '`PRIVACY_TITLE` is empty; the page would have no title and the AGC form no name to paste');

    assert.equal(Array.isArray(privacy.PRIVACY_SECTIONS), true,
        'the source exports no `PRIVACY_SECTIONS` array; ADR 0017 §选择 pins the shape as one title plus '
        + 'an ORDERED list of { id, heading, paragraphs }, because the order is half of what the '
        + 'comparison in T-07 and in `--check` asserts');

    assert.ok(privacy.PRIVACY_SECTIONS.length >= 4,
        '`PRIVACY_SECTIONS` holds ' + privacy.PRIVACY_SECTIONS.length + ' section(s); PRD MH6 needs at '
        + 'least: what is processed, the INTERNET permission, the AGPL-3.0 / source route, and the '
        + 'reader\'s rights - each as its own section, not one run-on block');

    const seen = new Set();
    for (const [index, section] of privacy.PRIVACY_SECTIONS.entries()) {
        assert.equal(typeof section?.id, 'string',
            'PRIVACY_SECTIONS[' + index + '] has no string `id`');
        assert.match(section.id, /^[a-z0-9][a-z0-9-]*$/,
            'PRIVACY_SECTIONS[' + index + '].id is ' + JSON.stringify(section.id) + '; it becomes the '
            + 'anchor id of the section heading in the published page, so it has to be a plain slug');
        assert.equal(seen.has(section.id), false,
            'two sections share the id ' + JSON.stringify(section.id) + '; the page would carry a '
            + 'duplicate anchor');
        seen.add(section.id);
        assert.equal(typeof section.heading, 'string',
            'PRIVACY_SECTIONS[' + index + '] (' + section.id + ') has no string `heading`');
        assert.notEqual(section.heading.trim(), '',
            'PRIVACY_SECTIONS[' + index + '] (' + section.id + ') has an empty heading');
        assert.equal(Array.isArray(section.paragraphs), true,
            'PRIVACY_SECTIONS[' + index + '] (' + section.id + ') has no `paragraphs` array');
        assert.ok(section.paragraphs.length >= 1,
            'PRIVACY_SECTIONS[' + index + '] (' + section.id + ') has no paragraph; a heading with '
            + 'nothing under it is a section that says nothing');
        for (const [position, paragraph] of section.paragraphs.entries()) {
            assert.equal(typeof paragraph, 'string',
                'PRIVACY_SECTIONS[' + index + '].paragraphs[' + position + '] is not a string');
            assert.notEqual(paragraph.trim(), '',
                'PRIVACY_SECTIONS[' + index + '].paragraphs[' + position + '] is empty');
        }
    }
});

test('T-06 DoD: the source file name is one the overlay injector picks up', () => {
    assert.match(SOURCE_FILE_NAME, /^\d+-[^/]*\.js$/,
        'the case names the source ' + SOURCE_FILE_NAME + ', which does not match the injector\'s '
        + '`/^\\d+-[^/]*\\.js$/`; the file name itself is part of the task, so this is an edit to the case');

    // Not a restatement of the rule: the real table the page is built from.
    const tags = overlayTags([SOURCE_FILE_NAME]);
    assert.deepEqual(tags, [{ tag: 'script', attrs: { type: 'module', src: 'overlay/' + SOURCE_FILE_NAME }, injectTo: 'head-prepend' }],
        'inject.mjs does not inject ' + SOURCE_FILE_NAME + ' into the page. The number prefix IS the '
        + 'load order and only `NN-*.js` is injected; a file that reaches `dist/overlay/` without being '
        + 'referenced is a build error (`build-standalone.mjs:431`), so this name is not cosmetic');

    assert.equal(existsSync(sourcePath), true,
        'the source does not live in ' + OVERLAY_DIRECTORY + ', the one directory the build copies into '
        + 'the bundle (`inject.mjs:42`); the app reads the policy from the bundle, so a copy kept '
        + 'elsewhere is a second source by definition');
});

// ---------------------------------------------------------------------------
// the generated page
// ---------------------------------------------------------------------------

test('T-06 DoD: the generator renders one self-contained page', () => {
    const build = generator();
    assert.equal(typeof build.renderPrivacyHtml, 'function',
        'build-store-docs.mjs exports no `renderPrivacyHtml(...)`. ADR 0017 §选择 makes this module the '
        + 'generator: the policy is written once and rendered to a page, and `--check` re-renders to '
        + 'compare');
    assert.equal(typeof build.renderPrivacyText, 'function',
        'build-store-docs.mjs exports no `renderPrivacyText(...)`; the row\'s Outputs name it, and it is '
        + 'what the AGC form is copied from when the form wants text instead of an address (ADR 0017 '
        + '§"三处一致，第三处是手填的")');
    assert.equal(typeof build.storeDocsLayout, 'function',
        'build-store-docs.mjs exports no `storeDocsLayout(root)`; the output path has to be a function '
        + 'of a root so `--check` can be pointed at a throwaway copy instead of the committed file');

    const layout = build.storeDocsLayout(repoRoot);
    assert.equal(layout.htmlPath, htmlPath,
        'storeDocsLayout() points at ' + JSON.stringify(layout.htmlPath) + ' instead of '
        + 'docs/store/privacy-policy.html, the path AGC\'s public address is meant to name');

    const html = build.renderPrivacyHtml();

    assert.equal(html.startsWith('<!DOCTYPE html>'), true,
        'the page does not start with `<!DOCTYPE html>`, so a browser renders it in quirks mode');
    assert.equal(/<meta\s+charset=/i.test(html), true,
        'the page has no `<meta charset>`; a page published with Chinese text and no declared encoding '
        + 'is decoded by guesswork');
    assert.equal(/<html\s+lang="zh-CN"/i.test(html), true,
        'the page does not declare `<html lang="zh-CN">`; the text is Chinese and the reviewer\'s tools '
        + 'read that attribute');
    assert.equal(/<style[\s>]/i.test(html), true,
        'the page carries no inline `<style>`; "self-contained" means the published file is the whole '
        + 'page, so the styling has to be inside it');

    assert.equal(html.includes('<script'), false,
        'the page contains `<script`. The policy is static text and the row forbids scripts: a script '
        + 'in a published policy is exactly what a reviewer\'s analyser is looking for');
    assert.equal(html.includes('<link'), false,
        'the page contains `<link`, an external reference. Pointed at a stylesheet it makes the page '
        + 'depend on a URL that has to keep answering, and at a canonical/alternate it silently changes '
        + 'what the page claims to be');
    assert.equal(/<img\s+src="http/i.test(html), false,
        'the page loads an image from a remote address; a published policy that phones somewhere else '
        + 'contradicts "no network beyond what the app declares"');
    assert.equal(/refresh/i.test(html), false,
        'the page contains `refresh` (a `<meta http-equiv="refresh">` is a redirect, and the row forbids '
        + 'one: the published address must be the page itself)');
    assert.equal(html.includes('<form'), false,
        'the page contains `<form`; the policy is read, not filled in - a form on a policy page is a '
        + 'way to collect something, which is the one thing this policy says it does not do');
});

test('T-06 DoD: the committed HTML is what the generator writes today, and only that', () => {
    const build = generator();
    const root = mkdtempSync(join(tmpdir(), 'crew-T-06-write-'));
    try {
        const layout = build.storeDocsLayout(root);
        const lines = [];
        const code = build.main({
            argv: [],
            layout,
            log: (line) => lines.push(String(line)),
            warn: (line) => lines.push(String(line)),
        });

        assert.equal(code, 0,
            '`node compatibility/build/build-store-docs.mjs` returned ' + code + ' instead of 0. It '
            + 'said:\n' + lines.join('\n'));
        assert.equal(existsSync(layout.htmlPath), true,
            'the generator reported success but wrote nothing at ' + layout.htmlPath);

        const written = readFileSync(layout.htmlPath);
        const onDisk = existsSync(htmlPath) ? readFileSync(htmlPath) : null;
        assert.notEqual(onDisk, null,
            'docs/store/privacy-policy.html does not exist; the generator writes it, and the task '
            + 'commits the result so the published page has a reviewable history');

        assert.equal(onDisk.equals(written), true,
            'the committed docs/store/privacy-policy.html is NOT what the generator writes today. '
            + 'Either it was edited by hand - in which case the page and the source have already '
            + 'drifted, which is the failure ADR 0017 option A is built to prevent - or the source '
            + 'changed and the page was not regenerated. Run '
            + '`node compatibility/build/build-store-docs.mjs` and commit the result');

        const text = written.toString('utf8');
        assert.equal(text.charCodeAt(0) === 0xfeff, false,
            'the generated page starts with a UTF-8 BOM; the repository writes UTF-8 without one, and '
            + 'a BOM leaks into the first bytes of the published document');
        assert.equal(text.includes('\r'), false,
            'the generated page contains a CR; the repository keeps text files LF, and a CRLF page '
            + 'changes bytes for no reader');
        assert.ok(written.length > 1000,
            'the generated page is ' + written.length + ' bytes, which cannot hold the policy text');
    } finally {
        rmSync(root, { recursive: true, force: true });
    }
});

// ---------------------------------------------------------------------------
// ADR 0017 rules 1, 1b, 2-7
// ---------------------------------------------------------------------------

test('T-06 DoD: ADR 0017 rules 1, 1b, 2-7 hold between the source and the committed page', () => {
    const privacy = privacySource();
    const blocks = compareSourceAndPage(privacy.PRIVACY_TITLE, privacy.PRIVACY_SECTIONS, committedHtml());

    assert.ok(blocks.length > 1,
        'the comparison collected ' + blocks.length + ' block(s); an empty page trivially "matches" an '
        + 'empty source, so the count is asserted too');
    assert.equal(blocks[0].tag, 'h1',
        'the first block of the page is a <' + blocks[0].tag + '>, not the <h1> title');
});

test('T-06 DoD: the three meanings are three separate paragraphs, asserted by position', () => {
    const privacy = privacySource();
    const sections = privacy.PRIVACY_SECTIONS;
    const blocks = compareSourceAndPage(privacy.PRIVACY_TITLE, sections, committedHtml());

    const paragraphs = blocks.filter((block) => block.tag === 'p').map((block) => block.text);
    const countOf = (needle) => paragraphs.filter((text) => text.includes(needle)).length;

    // --- (1) "no personal information is collected" ------------------------------------------------
    const collectBlock = blocks[blockPosition(sections, 1, 0)];
    assert.equal(collectBlock.tag, 'p',
        'the paragraph at position (section 1, paragraph 0) is a <' + collectBlock.tag + '>; the row '
        + 'pins the "no personal information" statement by position, so this position must hold a <p>');
    assert.ok(collectBlock.text.includes('不收集个人信息'),
        'the paragraph at (section 1, paragraph 0) does not say that no personal information is '
        + 'collected. It says: ' + JSON.stringify(collectBlock.text));
    assert.equal(collectBlock.text.includes('AGPL'), false,
        'the "no personal information" paragraph also talks about AGPL; the row asks for the three '
        + 'meanings to be three separate paragraphs, so that a reader - and an analyser - finds each '
        + 'one on its own');
    assert.equal(collectBlock.text.includes('INTERNET'), false,
        'the "no personal information" paragraph also mentions INTERNET; that is the second meaning and '
        + 'it belongs in its own paragraph');
    assert.equal(countOf('不收集个人信息'), 1,
        'the phrase "不收集个人信息" appears in ' + countOf('不收集个人信息') + ' paragraphs; the statement '
        + 'is made once, in its own paragraph, so that "where does the policy say this" has one answer');

    // --- (2) the INTERNET permission is only for the server the user fills in ---------------------
    const networkBlock = blocks[blockPosition(sections, 2, 1)];
    assert.equal(networkBlock.tag, 'p',
        'the paragraph at position (section 2, paragraph 1) is a <' + networkBlock.tag + '>');
    assert.ok(networkBlock.text.includes('ohos.permission.INTERNET'),
        'the paragraph at (section 2, paragraph 1) does not name `ohos.permission.INTERNET`. It says: '
        + JSON.stringify(networkBlock.text));
    assert.ok(networkBlock.text.includes('服务器'),
        'that paragraph does not say what the permission is for: PRD MH6 requires the policy to state '
        + 'that INTERNET is used only for the server the user fills in. It says: '
        + JSON.stringify(networkBlock.text));
    assert.ok(networkBlock.text.includes('你自己填写'),
        'that paragraph does not say the server address is one the USER fills in. This is the meaning '
        + 'PRD MH6 and R5 put in the policy: the app has no developer server, so the only server a note '
        + 'can reach is the one its owner typed in. It says: ' + JSON.stringify(networkBlock.text));
    assert.ok(networkBlock.text.includes('127.0.0.1'),
        'that paragraph does not mention the app\'s own loopback address. It is the honest half of the '
        + 'same sentence: the page\'s assets arrive over `http://127.0.0.1:<port>` '
        + '(`entry/src/main/ets/host/HostRuntime.ets`), which is not a server anybody else runs');
    assert.equal(networkBlock.text.includes('AGPL'), false,
        'the permission paragraph also talks about AGPL; keep the three meanings apart');

    // --- (3) Trilium under AGPL-3.0, and where the corresponding source is -------------------------
    const licenceBlock = blocks[blockPosition(sections, 3, 0)];
    assert.equal(licenceBlock.tag, 'p',
        'the paragraph at position (section 3, paragraph 0) is a <' + licenceBlock.tag + '>');
    assert.ok(licenceBlock.text.includes('AGPL-3.0'),
        'the paragraph at (section 3, paragraph 0) does not name the licence. It says: '
        + JSON.stringify(licenceBlock.text));
    assert.ok(licenceBlock.text.includes('Trilium'),
        'that paragraph does not name Trilium, so "modified build of what" has no answer');

    // The address itself. The user decided it on 2026-11-27 (`https://github.com/Leo50896/trilium_Harmony`),
    // so the paragraph names it instead of pointing at the undecided-address document. Three things are
    // asserted, and the middle one is the point: the VERSION this case must not do is pin its own copy of
    // the string, because the address has exactly one owner (`APP_META.agplSourceUrl`) and the About page
    // shows that one. Two copies of an address are two addresses.
    const pageUrls = licenceBlock.text.match(/https?:\/\/\S+?(?=[\s，。、；：）]|$)/gi) ?? [];
    assert.equal(pageUrls.length, 1,
        'the licence paragraph names ' + pageUrls.length + ' web address(es) ('
        + JSON.stringify(pageUrls) + '). ADR 0016 §5 makes the corresponding source ONE address, and the '
        + 'paragraph has to carry it: ' + JSON.stringify(licenceBlock.text));

    const meta = load(metaBinding, 'the About page data compatibility/overlay/standalone/60-about-meta.js');
    const agplSourceUrl = meta.APP_META?.agplSourceUrl;
    assert.equal(typeof agplSourceUrl, 'string',
        '60-about-meta.js exports no APP_META.agplSourceUrl string, so there is nothing for the policy\'s '
        + 'licence paragraph to agree with');
    assert.equal(pageUrls[0], agplSourceUrl,
        'the policy names ' + JSON.stringify(pageUrls[0]) + ' but the About page shows '
        + JSON.stringify(agplSourceUrl) + ' (`APP_META.agplSourceUrl` in '
        + 'compatibility/overlay/standalone/60-about-meta.js). The corresponding source has ONE address: '
        + 'the README, docs/store/source-offer.md and this page are entries to the same string, not three '
        + 'opinions (ADR 0016 §5). One of the two moved without the other');

    assert.equal(isUpstreamRepository(pageUrls[0]), false,
        'the licence paragraph points at ' + JSON.stringify(pageUrls[0]) + ', which is upstream\'s own '
        + 'repository. Upstream is the UNMODIFIED Trilium; what AGPL-3.0 entitles the holder of this build '
        + 'to is the source of THIS build - upstream + `compatibility/` + `entry/` (ADR 0016 §5). Pointing '
        + 'at upstream tells a reviewer they can rebuild a binary they cannot rebuild');

    assert.equal(countOf('AGPL-3.0'), 1,
        'the licence name appears in ' + countOf('AGPL-3.0') + ' paragraphs; the row asks for one '
        + 'paragraph carrying this meaning, and a second mention is how a policy ends up stating the '
        + 'same thing twice in different words');

    // The three blocks are three different paragraphs.
    const three = [collectBlock.text, networkBlock.text, licenceBlock.text];
    assert.equal(new Set(three).size, 3,
        'two of the three asserted positions hold the same text: the three meanings must be three '
        + 'paragraphs');
});

// ---------------------------------------------------------------------------
// `--check`, and the half that is easy to forget: it can go red
// ---------------------------------------------------------------------------

test('T-06 DoD: `--check` accepts the committed page and writes nothing', () => {
    const build = generator();
    const before = existsSync(htmlPath) ? readFileSync(htmlPath) : null;
    assert.notEqual(before, null, 'docs/store/privacy-policy.html does not exist');

    const lines = [];
    const code = build.main({
        argv: ['--check'],
        log: (line) => lines.push(String(line)),
        warn: (line) => lines.push(String(line)),
    });

    assert.equal(code, 0,
        '`node compatibility/build/build-store-docs.mjs --check` returned ' + code + ' on the committed '
        + 'tree instead of 0. It said:\n' + lines.join('\n'));
    assert.equal(readFileSync(htmlPath).equals(before), true,
        '`--check` rewrote docs/store/privacy-policy.html; it is the read-only half of the command and '
        + 'writing during a check is how a review ends up looking at bytes nobody generated');
});

test('T-06 DoD: `--check` goes red when one character of the page differs', () => {
    const html = committedHtml();
    const edited = html.replace('本政策适用于', '本政策不使用');
    assert.notEqual(edited, html,
        'the fixture did not change anything: the page no longer contains the text this test edits');

    const result = checkOn(edited);
    assert.equal(result.code, 1,
        '`--check` accepted a page whose first paragraph says "本政策不使用" instead of "本政策适用于". '
        + 'A check that cannot go red is not a check. It said:\n' + result.lines.join('\n'));
    assert.equal(result.onDisk, edited,
        '`--check` changed the file it was checking; it must only read');
});

test('T-06 DoD: rule 1b - text added to <body> outside the three tags is refused', () => {
    const html = committedHtml();
    const withExtraText = html.replace('<body>', '<body><div>另外补充一句：本政策随时可能调整。</div>');
    assert.notEqual(withExtraText, html,
        'the fixture did not change anything: the page has no plain `<body>` tag to insert after');

    const result = checkOn(withExtraText);
    assert.equal(result.code, 1,
        '`--check` accepted a page carrying a sentence that is not in the source. Rules 1 and 7 alone '
        + 'never see it - it is not inside an h1, h2 or p - and yet it is the first thing a reader of '
        + 'the published policy sees. It said:\n' + result.lines.join('\n'));
});

test('T-06 DoD: `--check` compares by ADR 0017 rules, not byte for byte', () => {
    const paragraph = firstParagraph();
    const html = committedHtml();
    assert.ok(html.includes('<p>' + paragraph + '</p>'),
        'the committed page does not hold the first paragraph as `<p>' + paragraph + '</p>`, so the two '
        + 'fixtures below cannot be built');

    // Rule 3-4: leading/trailing whitespace inside a paragraph collapses away, so a re-indent is not a
    // content change. A byte comparison would refuse this page; the rules are defined to accept it.
    const indented = html.replace('<p>' + paragraph + '</p>',
        '<p>\n        ' + paragraph + '\n    </p>');
    const indentedResult = checkOn(indented);
    assert.equal(indentedResult.code, 0,
        '`--check` refused a page that only re-indented a paragraph. Rules 3 and 4 exist so that the '
        + 'comparison is about the text and not about the layout of the file. It said:\n'
        + indentedResult.lines.join('\n'));

    // Rule 2: an entity is the same character. `本` is `&#26412;`, and the page must still match.
    const withEntity = html.replace('<p>' + paragraph + '</p>',
        '<p>' + paragraph.replace('本', '&#26412;') + '</p>');
    assert.notEqual(withEntity, indented,
        'the entity fixture did not change the bytes, so it proves nothing');
    const entityResult = checkOn(withEntity);
    assert.equal(entityResult.code, 0,
        '`--check` treated `&#26412;` as different from `本`. Rule 2 decodes entities before comparing, '
        + 'and a comparison that skips it calls a correct page wrong. It said:\n'
        + entityResult.lines.join('\n'));
});

// ---------------------------------------------------------------------------
// the text rendering the AGC form is copied from
// ---------------------------------------------------------------------------

test('T-06: renderPrivacyText carries the same title, headings and paragraphs, in order', () => {
    const build = generator();
    const privacy = privacySource();
    const text = build.renderPrivacyText();

    const lines = text.split('\n').filter((line) => line.trim() !== '');
    const expected = [privacy.PRIVACY_TITLE];
    for (const section of privacy.PRIVACY_SECTIONS) {
        expected.push(section.heading);
        expected.push(...section.paragraphs);
    }

    assert.deepEqual(lines, expected,
        'the plain-text rendering is not the source, one block per line. It is what a person copies into '
        + 'AGC\'s form when the form wants text, so a difference here is a difference in the third place '
        + 'ADR 0017 says no machine can check');
});
