// T-07 DoD 2 (and 1) — the 关于 page's `<h1>`/`<h2>`/`<p>` sequence IS the privacy source's, tag for
// tag, count for count, character for character, in the source's own order; and the same page text
// carries the app name, the version `1.0.0` and the SPDX literal `AGPL-3.0`.
//
// The two DoD items this file answers, in the task row's words (`docs/tasks/tasks.md` v18, T-07):
//
//   DoD 2 — "`renderAboutPage()` 产出的 `h1`/`h2`/`p` 文本与 `PRIVACY_TITLE` + `PRIVACY_SECTIONS`
//   条数与顺序都相等、逐条逐字符相同。**不是「每段都能找到」**." A page that dropped a paragraph,
//   merged two, swapped two sections, or turned a heading into a paragraph while keeping every word,
//   satisfies "every paragraph appears somewhere". None of them satisfies this case — which is why the
//   comparison below carries the TAG with the words, and why the headings/paragraphs are compared
//   position by position instead of searched for.
//
//   DoD 1 — the half of it a page can be asked about without a device: "页面文字里能找到：应用名、
//   `1.0.0`、`AGPL-3.0` 这个字面". The fourth item of DoD 1, the whole open-source component list, is
//   `M2-17` (`case-03-component-list-complete.test.mjs`); the licence section's source address is DoD 5
//   (`M2-19`, `case-05`). Neither is judged here, and this file is not a second copy of them.
//
// Where the expected values come from — that is the whole point of the case:
//
//   - the policy's words are read out of `60-about-privacy.js`, the ONE source (ADR 0017). A second
//     copy of the words inside this case would be a copy that drifts exactly when it matters;
//   - the app's names are read out of `AppScope/resources/{base,zh_CN}/element/string.json`, the
//     identity T-03 wrote — NOT out of `60-about-meta.js`. A page that quietly stopped agreeing with
//     the manifest is exactly the defect a store reviewer would catch first;
//   - `1.0.0` and `AGPL-3.0` are literals, because DoD 1 pins them as literals. The version and the
//     licence are also read off the page's own identity rows rather than found "somewhere in the text":
//     `1.0.0` occurs in the component list too (`@triliumnext/backup-container 1.0.0`), so a plain
//     "the page contains 1.0.0" could be green on a page that had lost its version row entirely. The
//     row assertion is the load-bearing one; the whole-text one is the DoD's own wording, kept beside it.
//
// How this differs from the engineer's `case-01-about-page.test.mjs`, which is why both exist. That
// case drives the page through `install()` and a fake DOM of its own and compares one flat list of
// texts. This case builds a SECOND, much smaller fake page — `createElement`, `className`,
// `textContent`, `appendChild`, nothing else, because `renderAboutPage` asks for nothing else — walks
// the tree with its own iterative traverser, and compares a list of (tag, text) pairs. So a heading
// demoted to a paragraph is red here while the words are unchanged; the counts are per tag; the names
// come from the manifests rather than from the page data. Two independent readings of one document,
// not one reading twice.
//
// `QA_ABOUT_OVERLAY_DIR` exists for one purpose: to point this case at a COPY of the three overlay
// modules under a temporary directory, so that the red run proving this case can fail happens there and
// never in the repository. Left unset — as it is in every real run — the case reads
// `compatibility/overlay/standalone/`.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

/** Where this case lives, and the repository it belongs to. */
const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, '..', '..', '..');

const PRIVACY_JS = '60-about-privacy.js';
const ABOUT_JS = '62-about.js';

/** The directory the overlay modules are read from (see `QA_ABOUT_OVERLAY_DIR` above). */
const overlayDir = (process.env.QA_ABOUT_OVERLAY_DIR ?? '') !== ''
    ? resolve(process.env.QA_ABOUT_OVERLAY_DIR)
    : join(repoRoot, 'compatibility', 'overlay', 'standalone');

/** Each module is loaded once; a file that is missing or unloadable fails the test that asks for it. */
const modules = new Map();

/** One overlay module, as a module namespace, imported from the directory under test. */
function overlayModule(fileName) {
    if (!modules.has(fileName)) {
        const path = join(overlayDir, fileName);
        if (!existsSync(path)) {
            assert.fail('the module under test is missing: ' + path);
        }
        modules.set(fileName, import(pathToFileURL(path).href));
    }
    return modules.get(fileName);
}

// ---------------------------------------------------------------------------
// The page, and the policy it has to repeat
// ---------------------------------------------------------------------------

/** The whole 关于 page as one detached node, built by the module under test with no help from us. */
async function renderDefaultPage() {
    const about = await overlayModule(ABOUT_JS);
    assert.equal(typeof about.renderAboutPage, 'function',
        ABOUT_JS + ' must export renderAboutPage(doc, data): the whole page as one detached node');
    return about.renderAboutPage(fakeDocument());
}

/**
 * The policy source, with its shape checked first.
 *
 * The expected list below is derived from these arrays; if a shape ever changed, the derivation would
 * silently compare the page with `undefined` and the failure would read like a page defect. So the
 * source is validated, and a broken source is named as a broken source.
 */
async function policy() {
    const source = await overlayModule(PRIVACY_JS);
    assert.equal(typeof source.PRIVACY_TITLE, 'string', PRIVACY_JS + ' must export PRIVACY_TITLE as a string');
    assert.ok(Array.isArray(source.PRIVACY_SECTIONS) && source.PRIVACY_SECTIONS.length > 0,
        PRIVACY_JS + ' must export PRIVACY_SECTIONS as a non-empty array: an empty policy would make ' +
        'every assertion below true for the wrong reason');
    for (const [index, section] of source.PRIVACY_SECTIONS.entries()) {
        assert.equal(typeof section.heading, 'string',
            'section ' + index + ' of the policy has no `heading` string');
        assert.ok(Array.isArray(section.paragraphs) && section.paragraphs.length > 0,
            'section ' + index + ' of the policy has no non-empty `paragraphs` array');
        for (const paragraph of section.paragraphs) {
            assert.equal(typeof paragraph, 'string',
                'section ' + index + ' of the policy holds a paragraph that is not a string');
        }
    }
    return source;
}

// ---------------------------------------------------------------------------
// DoD 2: the page's headings and paragraphs are the policy's, position by position
// ---------------------------------------------------------------------------

test('the page\'s h1/h2/p are the policy\'s, tag for tag, in the policy\'s order, character for character', async () => {
    const root = await renderDefaultPage();
    const { PRIVACY_TITLE, PRIVACY_SECTIONS } = await policy();

    const expected = blocksFromPolicy(PRIVACY_TITLE, PRIVACY_SECTIONS);
    const actual = blocksInDocumentOrder(root);

    assert.equal(actual.length, expected.length,
        'the page shows ' + actual.length + ' heading(s)/paragraph(s); the policy has ' + expected.length +
        '. A page that dropped one, or merged two into one, is not the policy whatever words it keeps');

    for (let index = 0; index < expected.length; index += 1) {
        const want = expected[index];
        const got = actual[index];
        const where = 'block ' + (index + 1) + ' of ' + expected.length + ' (' + positionOf(index) + ')';

        assert.equal(got.tag, want.tag,
            where + ' is a <' + got.tag + '> on the page and a <' + want.tag + '> in the policy: "' +
            preview(want.text) + '". The tags carry the policy\'s structure — its title is the only h1, a ' +
            'section heading is an h2, a paragraph is a p — so a heading demoted to a paragraph is red ' +
            'here even when not one character of the words changed');

        assert.equal(got.text, want.text,
            where + ' (<' + want.tag + '>, "' + preview(want.text) + '") ' + describeDifference(got.text,
                want.text) + '. DoD 2 asks for the policy character for character, not for "every ' +
            'paragraph can be found somewhere" — a page that shuffled its sections satisfies the second ' +
            'and fails this one');
    }
});

test('the page\'s block counts are the policy\'s counts: one h1, one h2 per section, one p per paragraph', async () => {
    const root = await renderDefaultPage();
    const { PRIVACY_SECTIONS } = await policy();

    const blocks = blocksInDocumentOrder(root);
    const countOf = (tag) => blocks.filter((each) => each.tag === tag).length;
    const paragraphs = PRIVACY_SECTIONS.reduce((sum, section) => sum + section.paragraphs.length, 0);

    assert.equal(countOf('h1'), 1,
        'the page has ' + countOf('h1') + ' <h1>; the policy has exactly one title. The 关于 material around ' +
        'the policy is div/section/ul/li on purpose, so the page\'s h1/h2/p ARE the policy and nothing else');

    assert.equal(countOf('h2'), PRIVACY_SECTIONS.length,
        'the page has ' + countOf('h2') + ' <h2> and the policy has ' + PRIVACY_SECTIONS.length +
        ' section headings: one heading per section, or a section lost its heading');

    assert.equal(countOf('p'), paragraphs,
        'the page has ' + countOf('p') + ' <p> and the policy has ' + paragraphs + ' paragraphs');

    assert.equal(blocks.length, 1 + PRIVACY_SECTIONS.length + paragraphs,
        'the page\'s headings and paragraphs together are ' + blocks.length + ', the policy\'s are ' +
        (1 + PRIVACY_SECTIONS.length + paragraphs) + ': a tag this case does not collect holding a ' +
        'third kind of block would show up here as a count that cannot be explained');
});

// ---------------------------------------------------------------------------
// DoD 1: the app name, the version, the licence identifier
// ---------------------------------------------------------------------------

test('the page text carries the app name, the version 1.0.0 and the SPDX literal AGPL-3.0', async () => {
    const root = await renderDefaultPage();
    const text = root.textContent;

    const names = manifestNames();
    // CRD 0005 (user-decided) made one name for every system language, so these two resource files may
    // now declare the same string. That takes nothing away from what this case asks of the PAGE: the
    // requirement is "the page carries the name the manifests declare", read out of the manifests and
    // never out of the page's own data. What is gone is the old precondition that the two differ - a
    // fact about the manifests, not a requirement on the page.
    for (const [which, name] of [['zh_CN', names.zh], ['base', names.en]]) {
        assert.ok(text.includes(name),
            'the page must carry the app\'s name "' + name + '" from ' +
            '`AppScope/resources/' + which + '/element/string.json` — that is the name on the phone and ' +
            'on the store listing, and it comes from the manifest, not from the page\'s own data');
    }

    // DoD 1 pins the version as the literal string, and the identity row is where a reader reads it.
    assert.equal(rowValue(root, '版本'), '1.0.0',
        'the page\'s 版本 row must read `1.0.0` (DoD 1\'s literal, and `AppScope/app.json5` versionName). ' +
        'This is read off the row, not searched for in the text: `1.0.0` also occurs in the component ' +
        'list, so "the page contains 1.0.0" can stay green on a page whose version row has gone');
    assert.ok(hasLiteralToken(text, '1.0.0'),
        'and the page text really does carry `1.0.0` — the same page, read the way DoD 1 words it');

    assert.equal(rowValue(root, '许可'), 'AGPL-3.0',
        'the page\'s 许可 row must read the SPDX identifier `AGPL-3.0` (ADR 0016 §5): a bare "AGPL", or ' +
        'nothing at all, is not the licence statement a store reviewer is looking for');

    // The matcher itself is checked: `AGPL-3.0-or-later` is a different identifier and IS on the page
    // legitimately, in the component list. A plain `includes('AGPL-3.0')` would be satisfied by it.
    assert.equal(hasLiteralToken('Trilium 0.107.0 · AGPL-3.0-or-later', 'AGPL-3.0'), false,
        'the token matcher must not accept `AGPL-3.0-or-later` as `AGPL-3.0`; a matcher that matches ' +
        'everything would make the assertion below worthless');

    assert.ok(hasLiteralToken(text, 'AGPL-3.0'),
        'the page text must carry `AGPL-3.0` as a literal of its own (DoD 1), not only as part of the ' +
        '`-or-later` identifier the upstream component line uses');
});

// ---------------------------------------------------------------------------
// The expected sequence, the actual one, and the comparison between them
// ---------------------------------------------------------------------------

const BLOCK_TAGS = new Set(['H1', 'H2', 'P']);

/** The policy as (tag, text) pairs: the title is the only h1, a section heading an h2, a paragraph a p. */
function blocksFromPolicy(title, sections) {
    const expected = [{ tag: 'h1', text: title }];
    for (const section of sections) {
        expected.push({ tag: 'h2', text: section.heading });
        for (const paragraph of section.paragraphs) {
            expected.push({ tag: 'p', text: paragraph });
        }
    }
    return expected;
}

/** The page's headings and paragraphs, as (tag, text) pairs, in the order a reader meets them. */
function blocksInDocumentOrder(root) {
    return elementsOf(root)
        .filter((node) => BLOCK_TAGS.has(node.tagName))
        .map((node) => ({ tag: node.tagName.toLowerCase(), text: node.textContent }));
}

/** Every element below `root`, depth first in document order, text nodes skipped. */
function elementsOf(root) {
    const found = [];
    const stack = [root];
    while (stack.length > 0) {
        const node = stack.pop();
        if (node !== root) {
            found.push(node);
        }
        for (let index = node.childNodes.length - 1; index >= 0; index -= 1) {
            stack.push(node.childNodes[index]);
        }
    }
    return found;
}

/** The value of the identity row whose label is `label`, or `null` where the page has no such row. */
function rowValue(root, label) {
    for (const node of elementsOf(root)) {
        if (!hasClass(node, 'tn-about-key') || node.textContent !== label) {
            continue;
        }
        const row = node.parentNode;
        const value = row ? row.childNodes.find((child) => hasClass(child, 'tn-about-value')) : null;
        return value ? value.textContent : null;
    }
    return null;
}

function hasClass(node, name) {
    return String(node.className ?? '').split(/\s+/).includes(name);
}

/** Whether `token` occurs in `text` as a whole token, not as a piece of a longer identifier. */
function hasLiteralToken(text, token) {
    const escaped = token.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');
    return new RegExp('(?:^|[^A-Za-z0-9.+\\-])' + escaped + '(?:$|[^A-Za-z0-9.+\\-])', 'u').test(text);
}

/** Where in the policy a block sits, so a mismatch can be found without counting by hand. */
function positionOf(index) {
    return 'position ' + index + ', counting from 0';
}

/** The start of a long paragraph, so a failure message stays readable. */
function preview(text) {
    const whole = String(text ?? '');
    return whole.length <= 48 ? whole : whole.slice(0, 48) + '…';
}

/** The first place two strings part, said in code points, or how their lengths differ. */
function describeDifference(got, want) {
    const actual = Array.from(String(got ?? ''));
    const expected = Array.from(String(want ?? ''));
    const common = Math.min(actual.length, expected.length);
    for (let index = 0; index < common; index += 1) {
        if (actual[index] !== expected[index]) {
            return 'differs from the policy at code point ' + index + ': the page has ' +
                showCodePoint(actual[index]) + ', the policy has ' + showCodePoint(expected[index]);
        }
    }
    if (actual.length > expected.length) {
        return 'carries ' + (actual.length - expected.length) + ' extra code point(s) after the ' +
            'policy\'s text ends';
    }
    return 'is missing the last ' + (expected.length - actual.length) + ' code point(s) of the ' +
        'policy\'s text';
}

function showCodePoint(character) {
    const point = character.codePointAt(0).toString(16).toUpperCase().padStart(4, '0');
    return 'U+' + point + ' ' + JSON.stringify(character);
}

// ---------------------------------------------------------------------------
// The app's names, from the two `string.json` files the phone and the listing read
// ---------------------------------------------------------------------------

function manifestNames() {
    return {
        en: resourceName('AppScope/resources/base/element/string.json'),
        zh: resourceName('AppScope/resources/zh_CN/element/string.json')
    };
}

function resourceName(relativePath) {
    const path = join(repoRoot, ...relativePath.split('/'));
    assert.ok(existsSync(path),
        'the identity manifest ' + path + ' is missing, so the page\'s app name has nothing to agree with');
    let manifest = null;
    try {
        manifest = JSON.parse(readFileSync(path, 'utf8').replace(/^\uFEFF/, ''));
    } catch (error) {
        assert.fail(relativePath + ' could not be parsed: ' + error.message);
    }
    const entry = (manifest.string ?? []).find((each) => each.name === 'app_name');
    assert.ok(entry, relativePath + ' declares no `app_name` resource');
    assert.equal(typeof entry.value, 'string',
        relativePath + ' declares `app_name` without a string value');
    return entry.value;
}

// ---------------------------------------------------------------------------
// A fake page: four members of `document`, and nothing else
// ---------------------------------------------------------------------------

/**
 * One node of the fake page.
 *
 * `renderAboutPage` uses exactly four things — `document.createElement`, `node.className`,
 * `node.textContent` and `node.appendChild` — so this node has exactly those, plus `childNodes`,
 * `parentNode` and `parentElement` so the case can read the finished tree back. No classList, no
 * attributes, no event system: a fake that grows parts nothing calls stops being a fake and starts
 * being a DOM library, and then it has its own bugs to be wrong about.
 */
class FakeNode {
    constructor(tagName) {
        this.tagName = String(tagName).toUpperCase();
        this.className = '';
        this.childNodes = [];
        this.parentNode = null;
        this.ownText = '';
    }

    get parentElement() {
        return this.parentNode;
    }

    get textContent() {
        if (this.childNodes.length === 0) {
            return this.ownText;
        }
        return this.childNodes.map((child) => child.textContent).join('');
    }

    set textContent(value) {
        this.ownText = String(value);
        this.childNodes = [];
    }

    appendChild(child) {
        child.parentNode = this;
        this.childNodes.push(child);
        return child;
    }
}

/** A document with `createElement` and nothing else: the page builder asks for nothing else. */
function fakeDocument() {
    return {
        createElement(tagName) {
            return new FakeNode(tagName);
        }
    };
}
