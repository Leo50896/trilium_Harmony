#!/usr/bin/env node
/**
 * Renders the published privacy policy from the one source (task T-06, ADR 0017).
 *
 * PRD v4 MH6 asks for a single Chinese text that becomes BOTH the full text inside the app and a
 * static HTML page AGC can point at. ADR 0017 §选择 A answered with one source and one generator:
 * `web/apps/client/src/harmony/about-privacy.ts` holds the words, this file renders them into
 * `docs/store/privacy-policy.html`, and the page is committed so the published address has a reviewable
 * history. The AGC form's privacy declaration is then copied from that page by hand - it is the third
 * place, and no machine can read it (ADR 0017 §"三处一致，第三处是手填的").
 *
 * The source is a `.ts` module and is imported directly: Node 24 strips the types when it loads it, so
 * the words this page is rendered from and the words the app shows are the same file, with no generated
 * copy in between. Before T-10a the words lived in the layer's own copy beside the app; the layer is
 * gone, the words are source, and this is still the one generator.
 *
 * ## The page has to survive being published on its own
 *
 * It is one file with nothing to fetch: a doctype, a declared charset, `<html lang="zh-CN">` for the
 * Chinese text, and the styling inside a `<style>` block. No `<script>`, no `<link>`, no remote image,
 * no redirect and no `<form>` - each of those would make the page either depend on something that has
 * to keep answering, or able to collect something, which is the one thing the policy says this app
 * does not do.
 *
 * ## Why `<body>` carries no whitespace between its elements
 *
 * ADR 0017 rule 1b says `<body>` may hold no text except what is inside an `<h1>`, `<h2>` or `<p>`
 * (besides `<style>` and comments). The ADR's reason is visible text - a sentence hand-added as
 * `<div>…</div>` is invisible to a comparison that only collects those three tags, and plainly visible
 * to whoever reads the policy. The task row words the same rule as "no other TEXT NODE at all", which
 * is the stricter reading, and a page written by a program costs nothing to make satisfy it: the body
 * is emitted as one run of elements with no separator. So the file passes under either reading, and
 * `extractBlocks()` below holds the strict one.
 *
 * ## `--check` compares by the ADR rules, not byte for byte
 *
 * Rules 1, 1b, 2-7 of ADR 0017, in that order: collect the `h1`/`h2`/`p` text in document order, prove
 * nothing else in `<body>` holds text, decode entities, unify newlines, collapse whitespace, drop empty
 * blocks, do the same to the source, then compare title against `h1` and every heading/paragraph
 * against `h2`/`p` - count, order and character for character. A byte comparison would be both too
 * strict (it would red a harmless re-indent, and `&#26412;` is the character `本`) and too weak (it
 * would say nothing about what a reader sees); `qa/store-ready/T-06/case-01-privacy-consistency.test.mjs`
 * proves both directions by feeding `--check` an edited page and a re-indented one.
 *
 * ## The cost, said out loud
 *
 * Edit the policy and the page has to be regenerated and republished: `--check` and the case go red
 * immediately in the repository, but the copy already published somewhere only moves when a person
 * re-publishes it. That reminder is in the M3 submission checklist (ADR 0017 §"谁拥有这些话").
 *
 * Only `node:*` is imported: this pipeline adds no dependency (PRD §"Language and stack").
 *
 * Usage, from the repository root:
 *   node compatibility/build/build-store-docs.mjs            # write docs/store/privacy-policy.html
 *   node compatibility/build/build-store-docs.mjs --check     # re-render, compare, write nothing
 *
 * Exit code 0 = the page is the source, 1 = it is not, with what differs printed above.
 */
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { PRIVACY_SECTIONS, PRIVACY_SUMMARY, PRIVACY_TITLE, PRIVACY_VERSION } from '../../web/apps/client/src/harmony/about-privacy.ts';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, '..', '..');

/**
 * The page's whole stylesheet, inline. Readable on a phone (AGC's reviewer reads it there) and on a
 * desktop, and it follows the reader's light/dark preference - the app itself does the same.
 */
const STYLE_SHEET = `    :root { color-scheme: light dark; }
    body {
        margin: 0 auto;
        max-width: 46rem;
        padding: 1.5rem 1.25rem 4rem;
        font-family: -apple-system, "HarmonyOS Sans SC", "PingFang SC", "Microsoft YaHei", "Noto Sans SC", sans-serif;
        font-size: 16px;
        line-height: 1.75;
        color: #1a1a1a;
        background: #ffffff;
    }
    h1 { font-size: 1.5rem; line-height: 1.35; margin: 0 0 1.5rem; }
    h2 { font-size: 1.125rem; margin: 2rem 0 0.75rem; }
    p { margin: 0 0 1rem; }
    @media (prefers-color-scheme: dark) {
        body { color: #e6e6e6; background: #111111; }
    }`;

/**
 * Every path this command reads or writes, under one root. The root is a parameter so `--check` can be
 * pointed at a throwaway copy: the case feeds it an edited page without touching the committed one.
 *
 * Only `htmlPath` is read by `main()`; the source is a static import, which is the point of ADR 0017 -
 * there is exactly one source and no path to get wrong.
 */
export function storeDocsLayout(root = repoRoot) {
    return {
        root,
        htmlPath: join(root, 'docs', 'store', 'privacy-policy.html'),
        // The shell cannot read an ES module, and it must show the policy BEFORE the page loads (ADR
        // 0038), so the same source also renders a rawfile the gate parses at runtime. Generated, never
        // hand-edited: a JSON written by hand is the second copy ADR 0017 forbids.
        jsonPath: join(root, 'entry', 'src', 'main', 'resources', 'rawfile', 'privacy.json'),
    };
}

// ---------------------------------------------------------------------------
// the comparison ADR 0017 pins (rules 1, 1b, 2-7)
// ---------------------------------------------------------------------------

const BLOCK_PATTERN = /<(h1|h2|p)\b[^>]*>([\s\S]*?)<\/\1\s*>/gi;

/** The five named entities a page written by this generator could contain, plus the numeric forms. */
const NAMED_ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: '\u00a0' };

/** Rule 2: `&amp;` `&lt;` `&gt;` `&nbsp;` `&#…` `&#x…` back to characters. */
export function decodeHtmlEntities(text) {
    return String(text).replace(/&(#[0-9]+|#[xX][0-9a-fA-F]+|[a-zA-Z][a-zA-Z0-9]*);/g, (whole, body) => {
        if (body.charAt(0) === '#') {
            const hexadecimal = body.charAt(1) === 'x' || body.charAt(1) === 'X';
            const code = Number.parseInt(hexadecimal ? body.slice(2) : body.slice(1), hexadecimal ? 16 : 10);
            const isSurrogate = code >= 0xd800 && code <= 0xdfff;
            // A code point that cannot be a character is left as written rather than guessed at.
            if (!Number.isFinite(code) || code <= 0 || code > 0x10ffff || isSurrogate) {
                return whole;
            }
            return String.fromCodePoint(code);
        }
        const named = NAMED_ENTITIES[body.toLowerCase()];
        return named === undefined ? whole : named;
    });
}

/** Rules 2-5 for one block of text: decode entities, unify newlines, collapse whitespace, trim. */
export function normalizeBlockText(text) {
    return decodeHtmlEntities(text)
        .replace(/\r\n/g, '\n')
        .replace(/\r/g, '\n')
        .replace(/\s+/g, ' ')
        .trim();
}

function bodyOf(html) {
    const match = /<body\b[^>]*>([\s\S]*?)<\/body\s*>/i.exec(html);
    return match === null ? null : match[1];
}

/**
 * Rule 1 (the `h1`/`h2`/`p` text contents, in document order) and rule 1b (whatever text is left in
 * `<body>` once those three tags, comments and `<style>` are taken away).
 *
 * `strayText` is the raw residue, not a list of text nodes: the strict reading of rule 1b refuses any
 * residue at all, so one string that has to be empty is the whole check. The page this generator writes
 * has no whitespace between its elements, which is why the strict reading costs nothing here.
 */
export function extractBlocks(html) {
    const body = bodyOf(html);
    if (body === null) {
        return { blocks: [], strayText: [], missingBody: true };
    }

    const blocks = [];
    const pattern = new RegExp(BLOCK_PATTERN.source, 'gi');
    let match;
    while ((match = pattern.exec(body)) !== null) {
        blocks.push({ tag: match[1].toLowerCase(), text: match[2] });
    }

    const strayText = body
        .replace(/<(h1|h2|p)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, '')
        .replace(/<!--[\s\S]*?-->/g, '')
        .replace(/<style\b[^>]*>[\s\S]*?<\/style\s*>/gi, '')
        .replace(/<![^>]*>/g, '')
        .replace(/<\/?[a-zA-Z][^>]*>/g, '');

    return { blocks, strayText: strayText === '' ? [] : [strayText], missingBody: false };
}

/** Rule 6: the source side - the title, then each section's heading followed by its paragraphs. */
export function sourceBlocks({ title = PRIVACY_TITLE, sections = PRIVACY_SECTIONS } = {}) {
    const blocks = [{ tag: 'h1', text: title }];
    for (const section of sections) {
        blocks.push({ tag: 'h2', text: section.heading });
        for (const paragraph of section.paragraphs) {
            blocks.push({ tag: 'p', text: paragraph });
        }
    }
    return blocks;
}

/** Rules 2-5 over a block list, dropping what collapses to nothing (rule 5). */
function normalizedBlocks(blocks) {
    return blocks
        .map((block) => ({ tag: block.tag, text: normalizeBlockText(block.text) }))
        .filter((block) => block.text !== '');
}

/**
 * Every way `html` is not the page `source` renders, as sentences - empty means it is.
 *
 * A list rather than a boolean because the reader of a failed check needs to know WHICH block drifted:
 * a page that lost a paragraph and a page that gained one read very differently in a policy, and
 * "check failed" alone sends that person to diff two long files by eye.
 */
export function privacyProblems(html, source = { title: PRIVACY_TITLE, sections: PRIVACY_SECTIONS }) {
    const problems = [];
    const { blocks, strayText, missingBody } = extractBlocks(html);

    if (missingBody) {
        problems.push('the page has no <body> element, so there is no text to compare');
    }
    for (const stray of strayText) {
        problems.push('rule 1b: <body> holds text outside the <h1>, <h2> and <p> elements: '
            + JSON.stringify(stray) + ' - it is not in the source, and a reader of the published page '
            + 'still sees it');
    }

    const actual = normalizedBlocks(blocks);
    const expected = normalizedBlocks(sourceBlocks(source));

    if (actual.length !== expected.length) {
        problems.push('rule 7: the page renders ' + actual.length + ' block(s) of text but the source '
            + 'holds ' + expected.length);
        return problems;
    }

    for (let index = 0; index < expected.length; index++) {
        if (actual[index].tag !== expected[index].tag) {
            problems.push('rule 7: block ' + index + ' is a <' + actual[index].tag + '> in the page and a '
                + '<' + expected[index].tag + '> in the source');
            continue;
        }
        if (actual[index].text !== expected[index].text) {
            problems.push('rule 7: block ' + index + ' differs from the source.\n    source: '
                + JSON.stringify(expected[index].text) + '\n    page:   '
                + JSON.stringify(actual[index].text));
        }
    }
    return problems;
}

// ---------------------------------------------------------------------------
// the two renderings
// ---------------------------------------------------------------------------

/** The three characters that cannot appear raw in HTML text. */
export function escapeHtml(text) {
    return String(text)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;');
}

/**
 * The published page, as one self-contained document.
 *
 * The body is one run of elements with no separators: see the header - rule 1b under the strict
 * reading, and a generated file has no reason to carry whitespace a reader cannot see.
 */
export function renderPrivacyHtml({ title = PRIVACY_TITLE, sections = PRIVACY_SECTIONS } = {}) {
    const body = '<main>'
        + '<h1>' + escapeHtml(title) + '</h1>'
        + sections
            .map((section) => '<h2 id="' + escapeHtml(section.id) + '">' + escapeHtml(section.heading) + '</h2>'
                + section.paragraphs.map((paragraph) => '<p>' + escapeHtml(paragraph) + '</p>').join(''))
            .join('')
        + '</main>';

    return [
        '<!DOCTYPE html>',
        '<html lang="zh-CN">',
        '<head>',
        '<meta charset="utf-8">',
        '<meta name="viewport" content="width=device-width, initial-scale=1">',
        '<title>' + escapeHtml(title) + '</title>',
        '<style>',
        STYLE_SHEET,
        '</style>',
        '</head>',
        '<body>' + body + '</body>',
        '</html>',
        '',
    ].join('\n');
}

/**
 * The same policy as plain text - what a person pastes into AGC's form when the form asks for text
 * rather than for an address (ADR 0017 §"三处一致，第三处是手填的"). One block per line, sections
 * separated by a blank line, so the pasted version keeps the page's structure.
 */
export function renderPrivacyText({ title = PRIVACY_TITLE, sections = PRIVACY_SECTIONS } = {}) {
    const sectionTexts = sections.map((section) => [section.heading, ...section.paragraphs].join('\n'));
    return [title, ...sectionTexts].join('\n\n') + '\n';
}

/**
 * The shell's copy: version, title, one-sentence summary, and the sections in reading order.
 *
 * Deliberately a projection of the SAME arrays the page is rendered from - it adds nothing and
 * rephrase nothing, so a wording change reaches the gate through the rebuild rather than through
 * somebody remembering to edit a second file.
 */
export function renderPrivacyJson({
    version = PRIVACY_VERSION,
    title = PRIVACY_TITLE,
    summary = PRIVACY_SUMMARY,
    sections = PRIVACY_SECTIONS,
} = {}) {
    return JSON.stringify({
        version,
        title,
        summary,
        sections: sections.map((section) => ({
            id: section.id,
            heading: section.heading,
            paragraphs: [...section.paragraphs],
        })),
    }, null, 2) + '\n';
}

/**
 * What is wrong with a shell copy, as sentences. Empty means it is what the source renders.
 *
 * Compared structurally rather than byte for byte: the number of sections, each id and heading in
 * order, each paragraph count and text, and the version. A byte compare would fail on indentation
 * and pass on nothing useful.
 */
export function privacyJsonProblems(jsonText) {
    const problems = [];
    let parsed;
    try {
        parsed = JSON.parse(jsonText);
    } catch (error) {
        return ['the shell\'s copy is not valid JSON: ' + error.message];
    }

    if (parsed.version !== PRIVACY_VERSION) {
        problems.push('version: the copy says ' + JSON.stringify(parsed.version) + ', the source says '
            + JSON.stringify(PRIVACY_VERSION) + ' - bumping the version is how a revision re-asks every user');
    }
    if (parsed.title !== PRIVACY_TITLE) {
        problems.push('title: ' + JSON.stringify(parsed.title) + ' vs ' + JSON.stringify(PRIVACY_TITLE));
    }
    if (typeof parsed.summary !== 'string' || parsed.summary.length === 0) {
        problems.push('summary: missing or empty - the dialog has nothing to show');
    }

    const sections = Array.isArray(parsed.sections) ? parsed.sections : [];
    if (sections.length !== PRIVACY_SECTIONS.length) {
        problems.push('sections: the copy has ' + sections.length + ', the source has ' + PRIVACY_SECTIONS.length);
    }
    PRIVACY_SECTIONS.forEach((source, index) => {
        const copy = sections[index];
        if (copy === undefined) return;
        if (copy.id !== source.id) problems.push('section ' + (index + 1) + ' id: ' + copy.id + ' vs ' + source.id);
        if (copy.heading !== source.heading) problems.push('section ' + (index + 1) + ' heading differs');
        const paragraphs = Array.isArray(copy.paragraphs) ? copy.paragraphs : [];
        if (paragraphs.length !== source.paragraphs.length) {
            problems.push('section ' + (index + 1) + ' paragraph count: ' + paragraphs.length + ' vs ' + source.paragraphs.length);
        }
        source.paragraphs.forEach((paragraph, at) => {
            if (paragraphs[at] !== paragraph) problems.push('section ' + (index + 1) + ' paragraph ' + (at + 1) + ' differs');
        });
    });
    return problems;
}

function sha256(text) {
    return createHash('sha256').update(Buffer.from(text, 'utf8')).digest('hex');
}

// ---------------------------------------------------------------------------
// the command
// ---------------------------------------------------------------------------

/**
 * The whole command, with every side effect behind a parameter, returning the exit code.
 *
 * A return value rather than `process.exit`, so a failing run is something a case can look at and the
 * last line of the report is never lost. `--check` reads and never writes: a check that rewrites the
 * file it is checking would hide exactly the drift it exists to find.
 */
export function main({ argv = [], layout = storeDocsLayout(), log = console.log, warn = console.error } = {}) {
    const html = renderPrivacyHtml();

    if (!argv.includes('--check')) {
        mkdirSync(dirname(layout.htmlPath), { recursive: true });
        writeFileSync(layout.htmlPath, html, 'utf8');
        // The shell's copy, from the same source in the same run, so the two can never be built from
        // different wordings.
        const json = renderPrivacyJson();
        mkdirSync(dirname(layout.jsonPath), { recursive: true });
        writeFileSync(layout.jsonPath, json, 'utf8');
        log('build-store-docs: wrote ' + layout.jsonPath + ' ' + Buffer.byteLength(json, 'utf8')
            + ' bytes (version ' + PRIVACY_VERSION + ')');
        log('build-store-docs: wrote ' + layout.htmlPath + ' ' + Buffer.byteLength(html, 'utf8')
            + ' bytes sha256 ' + sha256(html));
        log('build-store-docs: ok - ' + PRIVACY_SECTIONS.length + ' sections from '
            + 'web/apps/client/src/harmony/about-privacy.ts, one file with nothing to fetch');
        return 0;
    }

    if (!existsSync(layout.htmlPath)) {
        warn('build-store-docs: FAIL ' + layout.htmlPath + ' is missing; run '
            + '`node compatibility/build/build-store-docs.mjs` to write it');
        return 1;
    }

    const onDisk = readFileSync(layout.htmlPath, 'utf8');
    const problems = privacyProblems(onDisk);
    if (problems.length > 0) {
        for (const problem of problems) {
            warn('build-store-docs: FAIL ' + problem);
        }
        warn('build-store-docs: check FAILED - ' + problems.length + ' difference(s) between the page and '
            + 'web/apps/client/src/harmony/about-privacy.ts. The page is generated: run `node compatibility/build/build-store-docs.mjs` '
            + 'and commit the result, and republish the published address (ADR 0017)');
        return 1;
    }

    // The shell's copy gets the same treatment: compared, not trusted.
    //
    // Conditional rather than mandatory, because a caller may hand in a layout of its own (a case, a
    // future command) that predates the shell's copy - comparing nothing is right there, the page being
    // the artifact that caller asked about. The committed layout always carries the path, so the real
    // check is never skipped by this branch.
    if (typeof layout.jsonPath === 'string') {
        if (!existsSync(layout.jsonPath)) {
            warn('build-store-docs: FAIL ' + layout.jsonPath + ' is missing; the consent gate has no text to show');
            return 1;
        }
        const jsonProblems = privacyJsonProblems(readFileSync(layout.jsonPath, 'utf8'));
        if (jsonProblems.length > 0) {
            for (const problem of jsonProblems) warn('build-store-docs: FAIL ' + problem);
            warn('build-store-docs: check FAILED - the shell\'s copy has drifted from web/apps/client/src/harmony/about-privacy.ts');
            return 1;
        }
    }

    log('build-store-docs: check ok - ' + layout.htmlPath + ' is the page web/apps/client/src/harmony/about-privacy.ts renders ('
        + normalizedBlocks(extractBlocks(onDisk).blocks).length + ' text blocks, compared by the ADR 0017 '
        + 'rules)');
    return 0;
}

// ---------------------------------------------------------------------------
// command line
// ---------------------------------------------------------------------------

const isEntryPoint = process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isEntryPoint) {
    // `main` returns the code; setting it here rather than exiting keeps the last line of output from
    // being lost - and the last line is the report somebody is copying into the evidence file.
    process.exitCode = main({ argv: process.argv.slice(2) });
}
