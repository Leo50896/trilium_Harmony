// Case T-07 - the in-app 关于 page: where the entry is, what the page says, and the back key.
//
// PRD v4 MH5 asks for an in-app 关于 page carrying the version, the FULL privacy text, the AGPL-3.0
// statement with how to obtain the corresponding source, and the open-source component list - readable
// offline, reachable from inside the app, and leaving the note the user came from untouched. ADR 0016
// chose the shape and pinned five hard requirements; this case is the half of them a fake `document`
// can judge:
//
//   1. the row is recognised by its two translated words OR by its `bx bx-info-circle` icon, and only
//      when it sits inside the app's own menu container (`.tn-dropdown-menu`) - `li.dropdown-item`
//      exists all over this page, so "the words are right" alone would fire on somebody else's row;
//   2. the menu is closed BEFORE the page is built: the app's row closes the menu in its own click
//      handler, and a tap we cancel never reaches it, so the background would stay dimmed over the new
//      page. What the fake page can see is the ORDER - an `Escape` keydown at the menu, then the
//      page's root entering the body. (The backdrop really disappearing is the app's own reaction and
//      only a device run can say so; ADR 0016 v4 moved that half out of here on purpose, because an
//      assertion the fake page can never make fail is an assertion that proves nothing.);
//   3. the page's headings and paragraphs are the privacy source's, one for one, in order, character
//      for character - not "every paragraph appears somewhere", which a page that shuffled them would
//      also satisfy;
//   4. the licence section points at `APP_META.agplSourceUrl`, and that value is not upstream's own
//      repository: the address of the CORRESPONDING source of THIS modified build is a different
//      thing from the unmodified project (ADR 0016 §5);
//   5. the back key closes the page and then gets out of the way: `window.__triliumHandleBack` is the
//      page side of `BackKey.ets:72-80`, and while the page is open it answers `true` (handled);
//      otherwise it forwards to whatever the app installed, unchanged.
//
// Two things this case deliberately does NOT do. It builds nothing and it touches no device: qa/gaps.md
// G6 keeps builds, installs and `hdc` out of the shared suite, so the packed overlay, the manifest and
// the airplane-mode run are the row's DoD commands plus its evidence file. And it does not restate the
// privacy words: they are read from `60-about-privacy.js` itself, so this case cannot pass by holding
// a second copy that has drifted.
//
// Why the overlay modules are loaded through `importIfPresent` rather than by a top-level named
// import: a named import of a file that does not exist yet is a link-time error, so the first run
// would die in the loader and say nothing about what is missing. Binding what is there keeps the red
// inside the assertion that names the missing behaviour.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { OVERLAY_DIRECTORY, overlayTags } from '../../../compatibility/build/inject.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, '..', '..', '..');

/** The overlay directory, resolved from the build's own constant so a move cannot drift. */
const overlayDir = join(repoRoot, ...OVERLAY_DIRECTORY.split('/'));

/** The three files this task writes, plus the privacy source T-06 owns (read here, never written). */
const ABOUT_JS = '62-about.js';
const ABOUT_CSS = '61-about.css';
const ABOUT_META_JS = '60-about-meta.js';
const PRIVACY_JS = '60-about-privacy.js';

const translationsRoot = join(repoRoot, 'Trilium-0.107.0', 'Trilium-0.107.0', 'apps', 'client', 'src',
    'translations');

async function importIfPresent(specifier) {
    try {
        return { module: await import(specifier) };
    } catch (error) {
        return { error };
    }
}

const aboutBinding = await importIfPresent('../../../compatibility/overlay/standalone/62-about.js');
const metaBinding = await importIfPresent('../../../compatibility/overlay/standalone/60-about-meta.js');
const privacyBinding = await importIfPresent(
    '../../../compatibility/overlay/standalone/60-about-privacy.js');

function load(binding, what) {
    if (binding.error !== undefined) {
        assert.fail(what + ' could not be loaded: ' + binding.error.message);
    }
    return binding.module;
}

function about() {
    return load(aboutBinding, 'the page module ' + join(overlayDir, ABOUT_JS));
}

function meta() {
    return load(metaBinding, 'the page data ' + join(overlayDir, ABOUT_META_JS));
}

function privacy() {
    return load(privacyBinding, 'the privacy source ' + join(overlayDir, PRIVACY_JS));
}

/** The page text of one node: what a reader of the screen would find there. */
function textOfPage(node) {
    return node ? node.textContent : '';
}

/** The read-only upstream tree the component table is copied from (git-ignored, present after a fetch). */
const upstreamRoot = join(repoRoot, 'Trilium-0.107.0', 'Trilium-0.107.0');

/** Every `<h1>`, `<h2>` and `<p>` below `node`, in document order, as their text. */
function blocksOf(node) {
    const found = [];
    for (const each of nodesOf(node)) {
        if (each.tagName === 'H1' || each.tagName === 'H2' || each.tagName === 'P') {
            found.push(each.textContent);
        }
    }
    return found;
}

/** Every element below `node` (and `node` itself) whose class list holds `name`, in document order. */
function nodesWithClass(node, name) {
    const all = [node, ...nodesOf(node)];
    return all.filter((each) => String(each.className ?? '').split(/\s+/).includes(name));
}

/** Every element below `node`, depth first. */
function nodesOf(node) {
    const found = [];
    const walk = (current) => {
        for (const child of current.childNodes ?? []) {
            if (typeof child.tagName === 'string') {
                found.push(child);
                walk(child);
            }
        }
    };
    walk(node);
    return found;
}

/** One resource by name, from an element `string.json`. */
function resourceValue(manifest, name) {
    const entry = (manifest.string ?? []).find((each) => each.name === name);
    assert.ok(entry, 'the resource `' + name + '` is not declared in that element/string.json');
    return entry.value;
}

/**
 * JSON5 -> JSON for the subset these manifests use: `//` comments, block comments and trailing commas
 * go, everything else is already JSON.
 *
 * Walked character by character rather than with a regular expression, because a regex cannot tell a
 * comment from a `//` inside a string, and `module.json5` quotes paths and codes inside its comments.
 */
function stripJson5(text, label) {
    let out = '';
    let inString = false;
    let index = 0;
    while (index < text.length) {
        const ch = text[index];
        if (inString) {
            out += ch;
            if (ch === '\\') {
                out += text[index + 1] ?? '';
                index += 2;
                continue;
            }
            if (ch === '"') inString = false;
            index += 1;
            continue;
        }
        if (ch === '"') {
            inString = true;
            out += ch;
            index += 1;
            continue;
        }
        if (ch === '/' && text[index + 1] === '/') {
            const newline = text.indexOf('\n', index);
            index = newline < 0 ? text.length : newline;
            continue;
        }
        if (ch === '/' && text[index + 1] === '*') {
            const end = text.indexOf('*/', index + 2);
            index = end < 0 ? text.length : end + 2;
            continue;
        }
        if (ch === ',') {
            let next = index + 1;
            while (next < text.length && /\s/.test(text[next])) next += 1;
            if (text[next] === '}' || text[next] === ']') {
                index += 1;
                continue;
            }
        }
        out += ch;
        index += 1;
    }
    assert.equal(inString, false, label + ' ends inside a string literal - it cannot be read');
    return out;
}

function readJson5(path, what) {
    assert.ok(existsSync(path), what + ' is missing: ' + path);
    const raw = readFileSync(path, 'utf8').replace(/^\uFEFF/, '');
    try {
        return JSON.parse(stripJson5(raw, what));
    } catch (error) {
        assert.fail(what + ' could not be parsed after removing JSON5 comments and trailing commas: '
            + error.message);
    }
}

/** The upstream workspace's own packages, by name: what a `workspace:*` dependency resolves to. */
function workspacePackages() {
    const found = new Map();
    for (const directory of ['apps', 'packages']) {
        const root = join(upstreamRoot, directory);
        if (!existsSync(root)) {
            continue;
        }
        for (const entry of readdirSync(root, { withFileTypes: true })) {
            if (!entry.isDirectory()) {
                continue;
            }
            const path = join(root, entry.name, 'package.json');
            if (!existsSync(path)) {
                continue;
            }
            const manifest = JSON.parse(readFileSync(path, 'utf8').replace(/^\uFEFF/, ''));
            found.set(manifest.name, manifest);
        }
    }
    return found;
}

/** The version and licence an installed package declares, which is what the page has to repeat. */
function installedPackage(name) {
    const path = join(upstreamRoot, 'node_modules', name, 'package.json');
    if (!existsSync(path)) {
        return null;
    }
    return JSON.parse(readFileSync(path, 'utf8').replace(/^\uFEFF/, ''));
}

/**
 * Every selector of a stylesheet, at-rules left out.
 *
 * Comments go first (a comment holding a brace would confuse the scan), then every `{` is taken with
 * the text since the last brace: that text is either a selector list or an at-rule's prelude, and only
 * the selectors are interesting here.
 */
function selectorsOf(css) {
    const text = css.replace(/\/\*[\s\S]*?\*\//g, '');
    const found = [];
    for (const match of text.matchAll(/([^{}]*)\{/g)) {
        const prelude = match[1].trim();
        if (prelude.length === 0 || prelude.startsWith('@')) {
            continue;
        }
        for (const each of prelude.split(',')) {
            const selector = each.trim();
            if (selector.length > 0) {
                found.push(selector);
            }
        }
    }
    return found;
}

// ---------------------------------------------------------------------------
// The row that opens the page
// ---------------------------------------------------------------------------

test('the two words the row is recognised by are the app\'s own translations, and the icon is the app\'s', () => {
    const { ABOUT_ROW_LABELS, ABOUT_ROW_ICON_CLASS } = about();

    assert.deepEqual(ABOUT_ROW_LABELS, ['关于 TriliumNext 笔记', 'About Trilium Notes'],
        'the row carries `t("global_menu.about")`; these are the two languages this shell is pinned to');

    // Read from the upstream tree rather than restated, so a translation change here is a red case and
    // not a row that silently stops being recognised.
    if (existsSync(translationsRoot)) {
        for (const [language, expected] of [['cn', ABOUT_ROW_LABELS[0]], ['en', ABOUT_ROW_LABELS[1]]]) {
            const catalogue = JSON.parse(
                readFileSync(join(translationsRoot, language, 'translation.json'), 'utf8'));
            assert.equal(catalogue.global_menu.about, expected,
                language + ' says the row is "' + catalogue.global_menu.about + '", so the label table ' +
                'has to say the same thing');
        }
    }

    assert.equal(ABOUT_ROW_ICON_CLASS, 'bx-info-circle',
        'the icon is the language-free signal (ADR 0016 §3): `global_menu.tsx:92` draws the row with it');
});

test('the row is recognised only inside the app\'s own menu container', () => {
    const { isAboutRow } = about();
    const doc = fakeDocument();

    const inMenu = rowsFor(doc, { label: '关于 TriliumNext 笔记' });
    const outside = rowsFor(doc, { label: '关于 TriliumNext 笔记', container: 'div' });

    const hit = isAboutRow(inMenu.span);
    assert.ok(hit, 'the row inside `.tn-dropdown-menu` is the app\'s 关于 row');
    assert.equal(hit.menu, inMenu.menu, 'and the menu comes back with it, because the menu has to be closed');

    assert.equal(isAboutRow(outside.span), null,
        'the same words outside a `.tn-dropdown-menu` are another `li.dropdown-item` - a note menu, an ' +
        'editor dropdown - and this page must not answer for it');
    assert.equal(isAboutRow(outside.menu), null,
        'nor is the wrapper itself a row: a tap on the menu\'s padding opens nothing');
});

test('the icon alone is enough, for the languages this shell is not pinned to', () => {
    const { isAboutRow } = about();
    const doc = fakeDocument();

    const iconOnly = rowsFor(doc, { label: 'Über Trilium Notes', iconClass: 'bx-info-circle' });
    const hit = isAboutRow(iconOnly.icon);
    assert.ok(hit, 'a row whose words are translated into a third language is still the 关于 row');
    assert.equal(hit.signal, 'icon', 'and the case can see which signal matched');

    const byWords = rowsFor(doc, { label: 'About Trilium Notes', iconClass: 'bx-info-circle' });
    assert.equal(isAboutRow(byWords.span).signal, 'label',
        'the words are the first signal when they are there');

    const otherIcon = rowsFor(doc, { label: 'Settings', iconClass: 'bx-cog' });
    assert.equal(isAboutRow(otherIcon.span), null,
        'and a row with another icon and other words is not this row');
});

// ---------------------------------------------------------------------------
// Taking the tap over
// ---------------------------------------------------------------------------

test('a tap on the row closes the menu first, then builds the whole page', () => {
    const doc = fakeDocument();
    const win = makeWindow(doc);
    const handle = about().install({ window: win, document: doc, log: silentLog() });

    const row = rowsFor(doc, { label: 'About Trilium Notes' });
    doc.body.appendChild(row.menu);
    // The menu going up on screen is not what this case is about: from here on, the timeline holds
    // only what the tap did.
    doc.timeline.length = 0;

    const event = tap(doc, row.span);

    assert.equal(event.prevented, 1, 'the row\'s own handler must not run: it would open upstream\'s dialog');
    assert.equal(event.stopped, 1, 'and the tap must not bubble to the handlers above it');

    const escapes = row.menu.events.filter((each) => each.type === 'keydown' && each.key === 'Escape');
    assert.equal(escapes.length, 1, 'the menu is told to close once, with an Escape of our own');

    const order = doc.timeline.map((each) => each.kind);
    assert.deepEqual(order, ['escape', 'append'],
        'the Escape comes BEFORE the page is put on screen; the other order leaves the dimmed backdrop ' +
        'of the open menu sitting under the new page (ADR 0016 §1)');

    const page = pageOnScreen(doc);
    assert.ok(page, 'and the page really is on the body, not built and dropped');
    assert.ok(textOfPage(page).includes('1.0.0'), 'the page a user gets carries the version');

    handle.destroy();
});

test('a tap on any other row of the same menu is left exactly as it was', () => {
    const doc = fakeDocument();
    const win = makeWindow(doc);
    const handle = about().install({ window: win, document: doc, log: silentLog() });

    const row = rowsFor(doc, { label: 'Settings' });
    doc.body.appendChild(row.menu);

    const event = tap(doc, row.span);

    assert.equal(event.prevented, 0, 'this page answers one row, not every tap in the menu');
    assert.equal(event.stopped, 0);
    assert.equal(row.menu.events.length, 0, 'and it closes nothing: the row\'s own handler keeps doing that');
    assert.equal(pageOnScreen(doc), null, 'no page appears for a row that is not 关于');

    handle.destroy();
});

test('a tap on the same words outside the menu opens nothing either', () => {
    const doc = fakeDocument();
    const win = makeWindow(doc);
    const handle = about().install({ window: win, document: doc, log: silentLog() });

    const row = rowsFor(doc, { label: '关于 TriliumNext 笔记', container: 'div' });
    doc.body.appendChild(row.menu);

    const event = tap(doc, row.span);

    assert.equal(event.prevented, 0, 'nothing outside the app\'s menu is taken over');
    assert.equal(pageOnScreen(doc), null);
    handle.destroy();
});

test('the page carries the app name, the version and the licence as AGPL-3.0 - the SPDX string', () => {
    const doc = fakeDocument();
    const root = about().renderAboutPage(doc);
    const text = textOfPage(root);
    const data = meta().APP_META;

    assert.ok(text.includes(data.appNameZh), 'the Chinese name of the app is on the page');
    assert.ok(text.includes(data.appNameEn), 'and the English one, which is what the store lists');
    assert.ok(text.includes(data.version), 'the version a reviewer checks against the listing');
    assert.ok(text.includes('AGPL-3.0'),
        'the licence is written as the SPDX identifier `AGPL-3.0` (ADR 0016), not a bare "AGPL"');
    assert.ok(text.includes(data.packageName), 'the bundle name, so a reader can match the listing');
});

test('the second name line is there when it IS a second name, and only then (CRD 0005)', () => {
    const doc = fakeDocument();
    const data = meta().APP_META;

    // Today's data names the app once for every language (CRD 0005), so the page must print it once:
    // two identical lines under one another is not "both names", it is one name twice.
    const single = about().renderAboutPage(doc);
    assert.equal(nodesWithClass(single, 'tn-about-app-name').length, 1,
        'the page has one name line; `appNameZh` and `appNameEn` are the same string today');
    assert.equal(nodesWithClass(single, 'tn-about-app-name-en').length, 0,
        'and no second line repeating it');

    // A locale that ever names the app differently gets that line back. This half is what keeps the
    // two-line branch alive: with one name in the manifests, nothing else in the suite would notice if
    // the `tn-about-app-name-en` line were deleted outright.
    const differing = { ...data, appNameEn: 'Trilium Notes' };
    const two = about().renderAboutPage(doc, differing);

    const chinese = nodesWithClass(two, 'tn-about-app-name');
    const english = nodesWithClass(two, 'tn-about-app-name-en');
    assert.equal(chinese.length, 1, 'the first line is still the Chinese resource');
    assert.equal(chinese[0].textContent, differing.appNameZh, 'and it says what `appNameZh` says');
    assert.equal(english.length, 1,
        'when `appNameEn` differs it gets its own line - the branch the one-name decision must not delete');
    assert.equal(english[0].textContent, differing.appNameEn, 'and it says what `appNameEn` says');
    assert.ok(textOfPage(two).includes(differing.appNameEn),
        'so the English name a store listing would show is on the page after all');
});

// ---------------------------------------------------------------------------
// The privacy text on the page: the same blocks, in the same order
// ---------------------------------------------------------------------------

test('the page\'s headings and paragraphs are the policy\'s, one for one and in order', () => {
    const doc = fakeDocument();
    const root = about().renderAboutPage(doc);
    const { PRIVACY_TITLE, PRIVACY_SECTIONS } = privacy();

    const expected = [PRIVACY_TITLE];
    for (const section of PRIVACY_SECTIONS) {
        expected.push(section.heading);
        for (const paragraph of section.paragraphs) {
            expected.push(paragraph);
        }
    }

    const actual = blocksOf(root);

    assert.equal(actual.length, expected.length,
        'the page has ' + actual.length + ' heading(s)/paragraph(s) and the policy has ' + expected.length +
        '; a page that dropped or merged one is not the policy, whatever its text contains');
    assert.deepEqual(actual, expected,
        'and they are the policy\'s own blocks, in the policy\'s own order, character for character. ' +
        '"Every paragraph can be found somewhere" is not this check: a page that shuffled its sections ' +
        'would satisfy that one');
});

test('the policy block is where the headings and paragraphs live, and the 关于 material adds none', () => {
    const doc = fakeDocument();
    const root = about().renderAboutPage(doc);

    const block = nodesWithClass(root, 'tn-about-privacy')[0];
    assert.ok(block, 'the policy is one block of the page, so it can be found as a block');
    assert.equal(blocksOf(block).length, blocksOf(root).length,
        'every heading and paragraph on the page is inside that block: the 关于 material around it is ' +
        'div/section/ul/li, which is what keeps the h1/h2/p of the page equal to the policy rather than a ' +
        'melange of the policy and our own prose');
});

// ---------------------------------------------------------------------------
// The address of the corresponding source
// ---------------------------------------------------------------------------

test('the licence section names the corresponding source, and it is not upstream\'s repository', () => {
    const doc = fakeDocument();
    const root = about().renderAboutPage(doc);
    const data = meta().APP_META;

    const licence = nodesWithClass(root, 'tn-about-licence')[0];
    assert.ok(licence, 'the page has a licence section, and the address lives inside it');

    const source = nodesWithClass(licence, 'tn-about-source')[0];
    assert.ok(source, 'the address is an element of its own, so "the page shows it" is about a node');
    assert.equal(source.textContent, data.agplSourceUrl,
        'and it is `APP_META.agplSourceUrl` verbatim - one value, the same one `docs/store/source-offer.md` ' +
        'publishes (ADR 0016 §5)');

    const upstreamUrl = 'https://github.com/TriliumNext/Trilium';
    assert.notEqual(data.agplSourceUrl, upstreamUrl,
        'upstream\'s repository is the UNMODIFIED project; the source a user of this build is entitled ' +
        'to is this build\'s, and that is a different address');
    assert.equal(licence.textContent.includes(upstreamUrl), false,
        'and the licence section must not offer upstream\'s repository as if it were that source');

    assert.ok(licence.textContent.includes('AGPL-3.0'), 'the licence is named there as AGPL-3.0');
});

// ---------------------------------------------------------------------------
// The component list: the whole bundle, not a sample
// ---------------------------------------------------------------------------

test('the component list is the bundle\'s runtime dependencies, each with its version and licence', (t) => {
    const doc = fakeDocument();
    const root = about().renderAboutPage(doc);
    const data = meta().APP_META;

    const listed = nodesWithClass(root, 'tn-about-component').map((node) => node.textContent);

    assert.ok(data.components.length > 1, 'an empty list is not a list (CRD 0002 §MH5)');
    for (const component of data.components) {
        assert.equal(typeof component.name, 'string', 'every component has a name');
        assert.ok(component.version && component.version.length > 0,
            component.name + ' is listed without a version, which is not a component record');
        assert.ok(component.licence && component.licence.length > 0,
            component.name + ' is listed without a licence');
        assert.ok(listed.includes(component.name + ' ' + component.version + ' · ' + component.licence),
            component.name + ' is not on the page as "' + component.name + ' ' + component.version + ' · ' +
            component.licence + '": a list a reader scrolls past has to carry all three fields on one line');
    }

    assert.ok(textOfPage(root).includes(data.upstream.name + ' ' + data.upstream.version),
        'and the project this build is made of leads the list, with the version it was forked from');

    if (!existsSync(upstreamRoot)) {
        t.skip('Trilium-0.107.0/ is not present, so the completeness half (reading the two package.json ' +
            'files this table is copied from) cannot run here');
        return;
    }

    // The two packages the bundle is built from: the app, and the UI it imports. Every runtime
    // dependency of both has to be in the table, with the version and licence that package declares.
    const rootManifest = readJson5(join(upstreamRoot, 'package.json'), 'the upstream root package.json');
    const workspace = workspacePackages();
    const expected = new Map();
    for (const packagePath of ['apps/standalone/package.json', 'apps/client/package.json']) {
        const manifest = readJson5(join(upstreamRoot, ...packagePath.split('/')), packagePath);
        for (const [name, spec] of Object.entries(manifest.dependencies ?? {})) {
            const own = workspace.get(name);
            const installed = own ? null : installedPackage(name);
            const version = own ? own.version : (installed ? installed.version : spec);
            const licence = (own ? own.license : installed?.license) ?? rootManifest.license;
            assert.ok(licence, name + ' declares no licence and the project root declares none either');
            expected.set(name, { version: version, licence: licence });
        }
    }

    const have = new Map(data.components.map((each) => [each.name, each]));
    const missing = [...expected.keys()].filter((name) => !have.has(name));
    assert.deepEqual(missing, [],
        missing.length + ' runtime dependenc(ies) of the shipped bundle are not in `APP_META.components`');

    const wrong = [];
    for (const [name, want] of expected) {
        const got = have.get(name);
        if (got && (got.version !== want.version || got.licence !== want.licence)) {
            wrong.push(name + ': page says ' + got.version + ' ' + got.licence + ', ' + 'the package says '
                + want.version + ' ' + want.licence);
        }
    }
    assert.deepEqual(wrong, [], 'a licence line that has drifted from the package it describes is a false ' +
        'statement on a store page');
});

// ---------------------------------------------------------------------------
// The page's numbers are the manifests' numbers
// ---------------------------------------------------------------------------

test('the page\'s version and names are `app.json5` and the two `string.json` files, character for character', () => {
    const data = meta().APP_META;

    const app = readJson5(join(repoRoot, 'AppScope', 'app.json5'), 'AppScope/app.json5').app;
    assert.equal(data.version, app.versionName,
        'the page shows version ' + data.version + '; the manifest declares ' + app.versionName + '. A page ' +
        'that disagrees with the manifest is the first thing a reviewer notices');
    assert.equal(data.packageName, app.bundleName, 'and the bundle name is the manifest\'s');

    const base = readJson5(join(repoRoot, 'AppScope', 'resources', 'base', 'element', 'string.json'),
        'AppScope/resources/base/element/string.json');
    const zh = readJson5(join(repoRoot, 'AppScope', 'resources', 'zh_CN', 'element', 'string.json'),
        'AppScope/resources/zh_CN/element/string.json');
    assert.equal(data.appNameEn, resourceValue(base, 'app_name'),
        '`appNameEn` is the `base` resource the store listing shows');
    assert.equal(data.appNameZh, resourceValue(zh, 'app_name'),
        'and `appNameZh` is the `zh_CN` one the phone shows on a Chinese device');
});

// ---------------------------------------------------------------------------
// The back key
// ---------------------------------------------------------------------------

test('while the page is open the back key closes it and answers "handled"', () => {
    const doc = fakeDocument();
    const win = makeWindow(doc);
    const asked = [];
    win.__triliumHandleBack = () => {
        asked.push('upstream');
        return false;
    };

    const handle = about().install({ window: win, document: doc, log: silentLog() });
    doc.fireDomContentLoaded();

    const row = rowsFor(doc, { label: '关于 TriliumNext 笔记' });
    doc.body.appendChild(row.menu);
    tap(doc, row.span);
    assert.ok(pageOnScreen(doc), 'the page is open before the key is pressed');

    assert.equal(win.__triliumHandleBack(), true,
        'the host reads `true` as "the page handled it" (`BackKey.ets:72-80`); anything else and the press ' +
        'falls through to the note underneath');
    assert.equal(pageOnScreen(doc), null, 'and the page is off the screen');
    assert.deepEqual(asked, [],
        'the app\'s own handler is not asked at all: the press belonged to the page that was on screen');

    handle.destroy();
});

test('with no page open the back key is the app\'s again, forwarded unchanged', () => {
    const doc = fakeDocument();
    const win = makeWindow(doc);
    const original = (first, second) => 'upstream:' + first + second;
    win.__triliumHandleBack = original;

    const handle = about().install({ window: win, document: doc, log: silentLog() });
    doc.fireDomContentLoaded();

    assert.notEqual(win.__triliumHandleBack, original,
        'the page really did take the property - without this, "it forwards" would be satisfied by a ' +
        'wrapper that was never installed at all');
    assert.equal(win.__triliumHandleBack('a', 'b'), 'upstream:ab',
        'the arguments and the answer both pass through: this wrapper is a door, not a filter');

    handle.destroy();
    assert.equal(win.__triliumHandleBack('a', 'b'), 'upstream:ab',
        'and taking the overlay off the page puts the app\'s handler back where it was');
});

test('an app that installs its handler after us is still the one that answers', () => {
    const doc = fakeDocument();
    const win = makeWindow(doc);

    const handle = about().install({ window: win, document: doc, log: silentLog() });
    doc.fireDomContentLoaded();

    const row = rowsFor(doc, { label: '关于 TriliumNext 笔记' });
    doc.body.appendChild(row.menu);
    tap(doc, row.span);
    assert.ok(pageOnScreen(doc), 'the page is open');

    // `apps/client/src/desktop.ts` calls `glob.setupGlobs()` after an `await`, so the app's handler can
    // land after this page has already taken the property. A wrapper installed by plain reassignment
    // would be overwritten here and the page would stop answering the back key with no visible symptom.
    win.__triliumHandleBack = () => 'the app';

    assert.equal(win.__triliumHandleBack(), true,
        'the page still answers first: the app\'s late assignment did not push it out of the way');
    assert.equal(pageOnScreen(doc), null, 'and the press closed the page');
    assert.equal(win.__triliumHandleBack(), 'the app',
        'and with the page closed the app\'s handler is the one that answers');

    handle.destroy();
});

test('the page waits for DOMContentLoaded before it takes the back key', () => {
    const doc = fakeDocument(); // readyState: 'loading'
    const win = makeWindow(doc);

    const handle = about().install({ window: win, document: doc, log: silentLog() });
    assert.equal(win.__triliumHandleBack, undefined,
        'ADR 0016 §4: the wrap happens after DOMContentLoaded, so the app has had its own chance to install');

    doc.fireDomContentLoaded();
    assert.equal(typeof win.__triliumHandleBack, 'function', 'and after that the page is in front');
    handle.destroy();
});

// ---------------------------------------------------------------------------
// The files the build will pack, and the reach of the stylesheet
// ---------------------------------------------------------------------------

test('the four overlay files are the ones the injection rule picks up', () => {
    const names = readdirSync(overlayDir);
    for (const name of [ABOUT_META_JS, ABOUT_CSS, PRIVACY_JS, ABOUT_JS]) {
        assert.ok(names.includes(name), name + ' is not in ' + overlayDir);
    }

    // The rule from `inject.mjs`: every `*.css`, then every `NN-*.js`, both by name. Asking the build's
    // own function means a rename that stops matching turns this red instead of shipping a file the page
    // never loads.
    const injected = overlayTags(names).map((tag) => tag.attrs.href ?? tag.attrs.src);
    for (const name of [ABOUT_META_JS, PRIVACY_JS, ABOUT_CSS, ABOUT_JS]) {
        assert.ok(injected.includes('overlay/' + name), 'overlay/' + name + ' is not injected into the page');
    }

    const at = (name) => injected.indexOf('overlay/' + name);
    assert.ok(at(ABOUT_META_JS) < at(ABOUT_JS), 'the page data is loaded before the page that reads it');
    assert.ok(at(PRIVACY_JS) < at(ABOUT_JS), 'and so is the policy text');

    const stylesheet = overlayTags(names).find((tag) => (tag.attrs.href ?? '') === 'overlay/' + ABOUT_CSS);
    assert.equal(stylesheet.tag, 'link', 'the stylesheet arrives as a link, not as a script');
    assert.equal(stylesheet.attrs.rel, 'stylesheet');
});

test('the stylesheet can only reach its own page: every selector starts at `.tn-about`', () => {
    const path = join(overlayDir, ABOUT_CSS);
    assert.ok(existsSync(path), 'the page has a stylesheet of its own: ' + path);

    const selectors = selectorsOf(readFileSync(path, 'utf8'));
    assert.ok(selectors.length > 0, 'the stylesheet has rules; an empty file means the page is undressed');

    for (const selector of selectors) {
        assert.ok(selector.startsWith('.tn-about'),
            'the selector `' + selector + '` is not rooted at `.tn-about`: this file is injected into every ' +
            'screen of the app, so an unscoped rule here reaches the note and the tree');
    }
});

// ---------------------------------------------------------------------------
// A page small enough to drive from a unit case
// ---------------------------------------------------------------------------

/** A logger that says nothing, so a passing run stays readable. */
function silentLog() {
    return { info() { }, error() { }, warn() { } };
}

/**
 * A window over `doc`, with the one constructor the page makes a key event from.
 *
 * `__triliumHandleBack` is left unset: the app installs it, and the cases that care about the back key
 * install their own.
 */
function makeWindow(doc) {
    return {
        document: doc,
        KeyboardEvent: class FakeKeyboardEvent {
            constructor(type, init) {
                this.type = type;
                Object.assign(this, init);
            }
        }
    };
}

/** One text node: nothing but the characters, which is all `textContent` needs. */
class FakeText {
    constructor(text, ownerDocument, parent) {
        this.nodeType = 3;
        this.data = String(text);
        this.ownerDocument = ownerDocument;
        this.parentNode = parent;
    }

    get textContent() {
        return this.data;
    }

    set textContent(value) {
        this.data = String(value);
    }
}

/**
 * One element of the fake page.
 *
 * Only what the overlay and its cases use: children and `textContent` (so a case can read the page the
 * way a person would), `classList.contains` (the app's own way of naming a row and its menu), a
 * `dispatchEvent` that records what a node was told, and `parentElement` for the walk up to the menu.
 */
class FakeElement {
    constructor(ownerDocument, tagName) {
        this.ownerDocument = ownerDocument;
        this.tagName = String(tagName).toUpperCase();
        this.childNodes = [];
        this.parentNode = null;
        this.attributes = {};
        this.className = '';
        this.events = [];
    }

    get parentElement() {
        return this.parentNode;
    }

    get classList() {
        const node = this;
        return {
            contains(name) {
                return String(node.className).split(/\s+/).includes(name);
            },
            add(name) {
                if (!String(node.className).split(/\s+/).includes(name)) {
                    node.className = (node.className + ' ' + name).trim();
                }
            }
        };
    }

    get textContent() {
        return this.childNodes.map((child) => child.textContent).join('');
    }

    set textContent(value) {
        this.childNodes = [];
        if (value !== '') {
            this.childNodes.push(new FakeText(value, this.ownerDocument, this));
        }
    }

    setAttribute(name, value) {
        this.attributes[name] = String(value);
    }

    getAttribute(name) {
        return Object.prototype.hasOwnProperty.call(this.attributes, name) ? this.attributes[name] : null;
    }

    appendChild(child) {
        child.parentNode = this;
        this.childNodes.push(child);
        if (this === this.ownerDocument.body) {
            this.ownerDocument.timeline.push({ kind: 'append', node: child });
        }
        return child;
    }

    removeChild(child) {
        const at = this.childNodes.indexOf(child);
        if (at !== -1) {
            this.childNodes.splice(at, 1);
            child.parentNode = null;
        }
        return child;
    }

    remove() {
        if (this.parentNode) {
            this.parentNode.removeChild(this);
        }
    }

    addEventListener(type, handler) {
        this.ownerDocument.listeners.push({ target: this, type, handler });
    }

    removeEventListener(type, handler) {
        this.ownerDocument.listeners = this.ownerDocument.listeners.filter(
            (each) => each.target !== this || each.type !== type || each.handler !== handler);
    }

    dispatchEvent(event) {
        this.events.push(event);
        if (this === this.ownerDocument.body) {
            this.ownerDocument.timeline.push({ kind: 'event', event });
        } else {
            this.ownerDocument.timeline.push({ kind: 'escape' });
        }
        return true;
    }

    /** Everything below this node, depth first, as a list a case can filter. */
    descendants() {
        const found = [];
        const walk = (node) => {
            for (const child of node.childNodes) {
                if (child instanceof FakeElement) {
                    found.push(child);
                    walk(child);
                }
            }
        };
        walk(this);
        return found;
    }
}

/** A document that keeps its listeners, so a case can fire the one the overlay added. */
function fakeDocument() {
    const doc = {
        readyState: 'loading',
        listeners: [],
        /** What happened, in order: `escape` when a menu is told to close, `append` when a node enters the body. */
        timeline: []
    };
    doc.body = new FakeElement(doc, 'body');
    doc.createElement = (tagName) => new FakeElement(doc, tagName);
    doc.addEventListener = (type, handler, options) => {
        doc.listeners.push({ target: doc, type, handler, options });
    };
    doc.removeEventListener = (type, handler) => {
        doc.listeners = doc.listeners.filter((each) => each.type !== type || each.handler !== handler);
    };
    /** Fires DOMContentLoaded at everything listening for it - the boot the page waits for. */
    doc.fireDomContentLoaded = () => {
        doc.readyState = 'complete';
        for (const listener of [...doc.listeners]) {
            if (listener.type === 'DOMContentLoaded') {
                listener.handler({ type: 'DOMContentLoaded' });
            }
        }
    };
    doc.body.ownerDocument = doc;
    return doc;
}

/**
 * One row of the app's global menu: a `li.dropdown-item` inside `.tn-dropdown-menu` (or inside a plain
 * `div`, for the case that proves the container matters), holding an icon and the row's words.
 */
function rowsFor(doc, { label, iconClass = '', container = 'menu' } = {}) {
    const menu = doc.createElement(container === 'menu' ? 'ul' : 'div');
    if (container === 'menu') {
        menu.className = 'tn-dropdown-menu';
    }
    const row = doc.createElement('li');
    row.className = 'dropdown-item';
    menu.appendChild(row);

    let icon = null;
    if (iconClass) {
        icon = doc.createElement('i');
        icon.className = 'bx ' + iconClass;
        row.appendChild(icon);
    }
    const span = doc.createElement('span');
    span.className = 'dropdown-item-text';
    span.textContent = label;
    row.appendChild(span);

    return { menu, row, span, icon };
}

/** Fires one tap at `target` and answers with the event, so a case can see what was cancelled. */
function tap(doc, target) {
    const event = {
        type: 'click',
        target,
        prevented: 0,
        stopped: 0,
        preventDefault() {
            this.prevented += 1;
        },
        stopPropagation() {
            this.stopped += 1;
        }
    };
    for (const listener of [...doc.listeners]) {
        if (listener.type === 'click') {
            listener.handler(event);
        }
    }
    return event;
}

/** The page on screen, or `null`: the root this overlay builds is the one carrying `tn-about`. */
function pageOnScreen(doc) {
    for (const child of doc.body.childNodes) {
        if (child instanceof FakeElement && String(child.className).split(/\s+/).includes('tn-about')) {
            return child;
        }
    }
    return null;
}
