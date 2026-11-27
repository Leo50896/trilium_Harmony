// T-12 - the AGC submission checklist, and the one-value-each scan over the material this job wrote.
//
// Traceability. PRD M3, correction CRD 0002 (2026-11-27):
//
//   DoD 1 - "the checklist covers: create the app -> release certificate/Profile -> build the package
//   -> upload -> legality check -> store self-check -> privacy statement/privacy label -> APP filing
//   -> e-copyright certificate -> submit for review". The task row turns that into eleven numbered
//   steps, each with the same three columns (who / where / what to prepare), because a step a reader
//   cannot act on is a step that gets skipped. The order is part of the answer: filing and the
//   certificate gate the upload, and the upload gates both AGC checks. CRD 0005 (2026-11-27,
//   user-decided) adds a twelfth, ⑫ 付费设置, and a fifth blocking item - the app ships as a paid
//   download with no trial, so the price and the "paid" flag belong to the version being submitted.
//
//   DoD 5 (narrowed) - "no contradiction among the documents this job produced and the two READMEs,
//   `README-zh.md` and `CHANGELOG.md`: the app name (zh/en), the version `1.0.0`, the bundle name and
//   the address of the corresponding source each have ONE definition and are referenced everywhere
//   else; documents unrelated to the store are not touched." The task row adds the closed scan list
//   (this job's documents + both READMEs + CHANGELOG + `app.json5` + both `string.json` +
//   `60-about-meta.js`) and one more rule: no scoped file may still say `0.1.0`.
//
// Why the scan is shaped the way it is. "One definition, referenced everywhere else" cannot be
// asserted as "the value appears in one file only" - these documents are *about* those values, and
// every one of them restates the name, the version or the bundle name in the sentence where the
// reader needs it. What CAN be asserted is that no second, different value exists: every place that
// presents one of the four as a value - a labelled field, a quoted span, a version claim, a
// bundle-name-looking token - says the same thing, and that one thing is what the file that owns the
// value says. `app.json5` owns the version and the bundle name, the two `string.json` files own the
// two names, and `APP_META.agplSourceUrl` is the one address of this build's corresponding source
// (ADR 0016 §5). So each class is judged against a definition read from its owning file, and the
// failure message names both files - the definition and the file that disagrees with it.
//
// "As a value" means: not prose. A sentence may talk about an upstream project, a pnpm version or a
// Trilium server without claiming anything about this app's identity; `listing.md` says "you have a
// Trilium server" in the middle of its copy. So names are read from labelled fields (`中文：`,
// `应用名 |`) and from quoted spans (backticks, 「」, `**bold**`), version claims from the shapes a
// version is actually written in (`版本：`, a `版本 |` cell, `版本Name`/`version`, a changelog
// heading), and the bundle name only from a `com.…` token, which is a package name and nothing else.
//
// The red run this case can be shown with (task row): copy the scoped material aside, change
// `listing.md`'s `版本：1.0.0` to `1.1.0` in the copy, and point `T12_ROOT` at it. The version test
// goes red and names `docs/store/listing.md` and `AppScope/app.json5`. `T12_ROOT` exists for exactly
// that and for nothing else: the case reads the tree it is pointed at, and reads the same files a
// reader reads.
//
// No build, no device, no network (qa/gaps.md G1/G6). Nothing is written.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));

/**
 * The tree this case reads. `T12_ROOT` repoints it at a copy - see the header for the red run.
 *
 * A staged copy has to hold the whole scoped material, `docs/store/screenshots/` included: the case
 * checks that the three shots the checklist promises are really on disk, so a copy missing them is
 * red for a reason that says nothing about the document being tested.
 */
const root = process.env.T12_ROOT ? resolve(process.env.T12_ROOT) : resolve(here, '..', '..', '..');

const CHECKLIST = 'docs/store/submission-checklist.md';
const STORE_DIR = 'docs/store';
const APP_JSON = 'AppScope/app.json5';
const STRING_EN = 'AppScope/resources/base/element/string.json';
const STRING_ZH = 'AppScope/resources/zh_CN/element/string.json';
const META = 'compatibility/overlay/standalone/60-about-meta.js';
const SOURCE_OFFER = 'docs/store/source-offer.md';
const SCREENSHOTS = 'docs/store/screenshots.md';
/** The one source of the privacy text; the committed page is rendered from it (ADR 0017, T-06). */
const PRIVACY_SOURCE = 'compatibility/overlay/standalone/60-about-privacy.js';
/** The three 1080×1920 shots the upload step takes (T-09), named once so a message can quote them. */
const SHOT_TREE = 'docs/store/screenshots/01-tree.png';
const SHOT_NOTE = 'docs/store/screenshots/02-note.png';
const SHOT_ABOUT = 'docs/store/screenshots/03-about.png';
const PRIVACY_HTML = 'docs/store/privacy-policy.html';

/**
 * Where the privacy policy is published: GitHub Pages, serving the public source repository at the
 * same path the material is committed under.
 *
 * **This value has no definition inside the repository** - it lives in the hosting configuration, not
 * in a manifest or a module - so it is written down once, here, with its evidence: verified from this
 * machine on 2026-11-27, HTTP 200, 4,132 bytes, `sha256 a6f38ae6…9355`, byte for byte the committed
 * `docs/store/privacy-policy.html` (same digest), carrying the current text including the AGPL source
 * URL. It is a place the policy is *served from*, never an address of the corresponding source. If the
 * page moves, this constant and blocker 4 in the checklist move together; nothing else repeats it.
 */
const PRIVACY_PUBLISHED_URL =
    'https://leo50896.github.io/trilium_Harmony/store/privacy-policy.html';
const README_EN = 'README.md';
const README_ZH = 'README-zh.md';
const CHANGELOG = 'CHANGELOG.md';

/** Upstream's own repository: the unmodified project, and never this build's corresponding source. */
const UPSTREAM_REPOSITORY = 'https://github.com/TriliumNext/Trilium';
/** Upstream's older home, which the READMEs credit as the origin - also not this build's source. */
const UPSTREAM_CREDIT = 'github.com/zadam/trilium';

/** The one command that walks from a checkout to the release package (ADR 0015), spelled once. */
const RELEASE_COMMAND = 'node compatibility/build/build-app.mjs';
/** The local self-check that answers the six package questions before AGC ever sees the file (T-05). */
const INSPECT_COMMAND = 'node compatibility/build/inspect-package.mjs';
/** What the release command writes (T-01's evidence), and the HAP a phone installs from that run. */
const ARTIFACT = 'build/outputs/default/Trilium_Harmony_web-default-signed.app';
const SIGNED_HAP = 'entry/build/default/outputs/default/entry-default-signed.hap';

// ---------------------------------------------------------------------------
// Reading the tree
// ---------------------------------------------------------------------------

const repoPath = (relative) => join(root, ...relative.split('/'));

function repoText(relative) {
    try {
        return readFileSync(repoPath(relative), 'utf8');
    } catch (error) {
        return assert.fail(relative + ' cannot be read: ' + error.message);
    }
}

/** `file:line` for a needle, so a failure message points a reader at the line instead of the file. */
function where(relative, text, needle) {
    const at = text.indexOf(needle);
    const line = at < 0 ? 0 : text.slice(0, at).split('\n').length;
    return relative + ':' + line;
}

/** A quoted slice of a line, for a failure message that has to stay readable. */
function excerpt(text, at, length = 90) {
    const from = Math.max(0, at - Math.floor(length / 3));
    return text.slice(from, from + length).replace(/\s+/gu, ' ').trim();
}

/** Every `## ` section of a markdown file, as `{ heading, body }`, in file order. */
function sectionsOf(markdown) {
    const sections = [];
    let current = null;
    for (const line of markdown.split('\n')) {
        const heading = /^##\s+(.*)$/u.exec(line);
        if (heading !== null) {
            if (current !== null) sections.push(current);
            current = { heading: heading[1].trim(), body: [] };
            continue;
        }
        if (current !== null) current.body.push(line);
    }
    if (current !== null) sections.push(current);
    return sections.map((section) => ({ heading: section.heading, body: section.body.join('\n') }));
}

/**
 * Every readable unit of a markdown file - a paragraph, a bullet, a table row, a heading - each on
 * its own with line breaks flattened to single spaces.
 *
 * A bullet is the unit and not the block of bullets: "the four blockers are listed somewhere in this
 * file" is a different claim from "each blocker is one line you can tick", and only the second is
 * worth asserting.
 */
function unitsOf(markdown) {
    const units = [];
    let current = [];
    const flush = () => {
        const text = current.join(' ').replace(/\s+/gu, ' ').trim();
        if (text !== '') units.push(text);
        current = [];
    };
    for (const line of markdown.split('\n')) {
        if (line.trim() === '') {
            flush();
            continue;
        }
        if (/^\s*(?:[-*]|\d+\.)\s+/u.test(line) || /^#{1,6}\s/u.test(line) || /^\s*\|/u.test(line)) {
            flush();
            current.push(line.trim());
            continue;
        }
        current.push(line.trim());
    }
    flush();
    return units;
}

/** The units of `markdown` that name `needle`. */
function unitsNaming(markdown, needle) {
    return unitsOf(markdown).filter((unit) => unit.includes(needle));
}

// ---------------------------------------------------------------------------
// The four definitions, each read from the file that owns it
// ---------------------------------------------------------------------------

const { APP_META } = await import(pathToFileURL(repoPath(META)).href);

const appJson5 = repoText(APP_JSON);
const VERSION = fieldOf(appJson5, /"versionName"\s*:\s*"([^"]+)"/u, 'versionName', APP_JSON);
const BUNDLE_NAME = fieldOf(appJson5, /"bundleName"\s*:\s*"([^"]+)"/u, 'bundleName', APP_JSON);
const APP_NAME_EN = appNameOf(STRING_EN);
const APP_NAME_ZH = appNameOf(STRING_ZH);

function fieldOf(text, pattern, field, relative) {
    const match = pattern.exec(text);
    assert.ok(match !== null,
        relative + ' has no ' + field + ' - the file that owns that value no longer states it');
    return match[1];
}

/** `app_name` out of one of the two `string.json` files, or a failure naming the file. */
function appNameOf(relative) {
    const parsed = JSON.parse(repoText(relative));
    const entry = (parsed.string ?? []).find((item) => item.name === 'app_name');
    assert.ok(entry !== undefined, relative + ' has no `app_name` string');
    return entry.value;
}

/** The two names and the version, as `APP_META` states them - the copy the About page prints. */
function metaClaims() {
    return [
        { file: META, line: 0, value: APP_META.appNameZh, what: '`APP_META.appNameZh`' },
        { file: META, line: 0, value: APP_META.appNameEn, what: '`APP_META.appNameEn`' },
        { file: META, line: 0, value: APP_META.version, what: '`APP_META.version`' },
        { file: META, line: 0, value: APP_META.packageName, what: '`APP_META.packageName`' }
    ];
}

// ---------------------------------------------------------------------------
// The closed scan list (task row), and the value shapes it is read for
// ---------------------------------------------------------------------------

/**
 * Every file the scan reads: this job's documents, both READMEs, the changelog, the two manifest
 * files and the two string tables, and the About page's data module. Nothing else - a document this
 * job did not write is not this job's contradiction (PRD M3 DoD 5, narrowed).
 */
function scanFiles() {
    const store = readdirSync(repoPath(STORE_DIR))
        .filter((name) => name.endsWith('.md') || name.endsWith('.html'))
        .sort()
        .map((name) => STORE_DIR + '/' + name);
    return [...store, README_EN, README_ZH, CHANGELOG, APP_JSON, STRING_EN, STRING_ZH, META];
}

/**
 * The shapes a claim about this app's identity is written in. Each pattern captures the claimed
 * value; a matching line contributes one claim.
 *
 * They are deliberately shaped, not "any semver in any file": these documents are full of versions
 * that belong to somebody else - pnpm `12.18.0`, the upstream tree `0.107.0`, every entry on the
 * About page's component list - and a case that read those as claims about this app would be red on
 * a correct tree.
 */
const VERSION_CLAIMS = [
    /版本\s*[:：]\s*`?(\d+\.\d+\.\d+)/gu,
    /版本\s*\|\s*`?(\d+\.\d+\.\d+)`?\s*\|/gu,
    /版本\s*`\s*(\d+\.\d+\.\d+)\s*`/gu,
    /版本(?:与|是|为)\s*`?(\d+\.\d+\.\d+)/gu,
    /versionName[`"'\s]*(?:是|为|is|[:：=])?[`"'\s]*(\d+\.\d+\.\d+)/giu,
    /\bversion\b[`"'\s]*(?:是|为|is|reports|[:：=])?[`"'\s]*(\d+\.\d+\.\d+)/giu,
    /^##\s+(\d+\.\d+\.\d+)\b/gmu
];

/**
 * The one version claim `60-about-meta.js` may make about THIS app: the top-level `version` of
 * `APP_META`, four spaces in. Everything else in that module that looks like a version belongs to a
 * component or to upstream (`version: '0.107.0'` under `upstream:`), and reading those as claims
 * about the release would be red on a correct tree.
 */
const META_VERSION_CLAIM = /^\s{2,6}version:\s*'([^']+)'/u;

/** Labelled fields that carry a name, and the quoted spans a name is presented in. */
const NAME_LABELS = [
    /(?:中文|英文)\s*[:：]\s*([^|\n]+)/gu,
    /(?:应用名|应用名称|软件名)\s*[:：|]\s*([^|\n]+)/gu
];
const NAME_QUOTES = [
    /`([^`\n]+)`/gu,
    /「([^「」\n]+)」/gu,
    /\*\*([^*\n]+)\*\*/gu
];

/**
 * The shape of a name, inside whatever span it was quoted in: `Trilium` immediately followed by the
 * Chinese name, or by `Notes`. "Upstream is a **Trilium 0.107.0 的修改版**" is a sentence about
 * upstream and not a claim about this app, so the shape - and not "the span contains Trilium" - is
 * what decides.
 */
const NAME_SHAPE_ZH = /Trilium[\s\u00a0]*[\u3400-\u4DBF\u4E00-\u9FFF\uF900-\uFAFF]{1,}/gu;
const NAME_SHAPE_EN = /Trilium[\s\u00a0]+Notes?\b/gu;
/** Any Han character at all: the cheapest honest reading of "this text is Chinese". */
const HAN = /[\u3400-\u4DBF\u4E00-\u9FFF\uF900-\uFAFF]/u;

/**
 * The name-shaped parts of a quoted span (or of a labelled field), whitespace collapsed.
 *
 * A quoted span is a claim about the name only when the name is **what the span is**: 「Trilium 笔记」
 * and `` `Trilium 笔记` `` claim a name, while 「自建 Trilium 服务器 + 手机端」 (`pricing.md`, in a
 * sentence about what the store page has to explain) is prose that happens to contain the word. So a
 * match counts only if nothing else Han-shaped is left in the span beside it - a longer quoted
 * sentence therefore yields no candidate at all, and the case says so rather than inventing a name
 * claim nobody made.
 */
function namesIn(value) {
    const found = [];
    const shapes = [NAME_SHAPE_ZH, NAME_SHAPE_EN];
    for (const shape of shapes) {
        for (const match of value.matchAll(shape)) {
            const rest = value.slice(0, match.index) + value.slice(match.index + match[0].length);
            if (HAN.test(rest)) continue;
            const name = match[0].replace(/\s+/gu, ' ').trim();
            if (!found.includes(name)) found.push(name);
        }
    }
    return found;
}

/** A bundle name is a package name and nothing else: `com.<something>.<something>`. */
const BUNDLE_TOKEN = /com\.[A-Za-z0-9_]+\.[A-Za-z0-9_.]*[A-Za-z0-9_]/gu;

/** Every `line` of `text` that begins a markdown heading-shaped run - see `unitsOf`. */
function linesOf(relative) {
    return repoText(relative).split('\n');
}

/** Collect `{file, line, value, what, text}` for one class of claim, over every scoped file. */
function claimsOf(pick) {
    const claims = [];
    for (const relative of scanFiles()) {
        const lines = linesOf(relative);
        lines.forEach((line, index) => {
            for (const claim of pick(line, relative)) {
                claims.push({ file: relative, line: index + 1, text: line.trim(), ...claim });
            }
        });
    }
    return claims;
}

/** The distinct values among `claims`, each with where it was found. */
function distinctValues(claims) {
    const byValue = new Map();
    for (const claim of claims) {
        if (!byValue.has(claim.value)) byValue.set(claim.value, []);
        byValue.get(claim.value).push(claim);
    }
    return byValue;
}

/** One line per (file, line, value), so a duplicated pattern cannot inflate a count. */
function dedupe(claims) {
    const seen = new Set();
    return claims.filter((claim) => {
        const key = claim.file + ':' + claim.line + ':' + claim.value;
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
    });
}

function describe(claim) {
    return (claim.line > 0 ? claim.file + ':' + claim.line : claim.file)
        + ' says ' + JSON.stringify(claim.value) + ' (' + claim.what + ')';
}

/**
 * The shared body of the four classes: a definition, the claims found, and one failure per value
 * that is not the definition's. The message names the definition's file and every disagreeing one.
 */
function assertOneValue(className, definition, claims) {
    const scoped = dedupe(claims).filter((claim) => claim.value !== undefined && claim.value !== null);
    assert.ok(scoped.length > 0,
        'no ' + className + ' is stated anywhere in the scanned material (' + scanFiles().length
        + ' files): the value exists in the code but the documents a reader has no longer name it, '
        + 'so there is nothing to be consistent with');

    const found = distinctValues(scoped);
    if (found.size === 1 && found.has(definition.value)) return;

    const lines = [];
    lines.push('the ' + className + ' is not one value.');
    lines.push('  definition: ' + definition.where + ' says ' + JSON.stringify(definition.value)
        + ' (read from ' + definition.owner + ')');
    for (const [value, claimsAt] of found) {
        if (value === definition.value) {
            lines.push('  also ' + JSON.stringify(value) + ' in ' + claimsAt.length + ' place(s), '
                + 'first at ' + claimAt(claimsAt[0]));
            continue;
        }
        for (const claim of claimsAt) {
            lines.push('  disagreeing: ' + describe(claim) + ' in "' + excerpt(claim.text, 0, 120) + '"');
        }
    }
    assert.fail(lines.join('\n'));
}

function claimAt(claim) {
    return claim.line > 0 ? claim.file + ':' + claim.line : claim.file;
}

// ---------------------------------------------------------------------------
// The twelve steps, the five blockers, and the answers the checklist has to carry
// ---------------------------------------------------------------------------

/**
 * The steps in the order they are pinned, each with what its heading has to name and what its body has
 * to contain. `body` entries are the facts a reader would otherwise have to reconstruct: the Profile
 * follows the certificate, the bundle name is filed and typed into AGC, the e-copyright certificate
 * uses the Chinese name, and the paid model is set up from the price list this repository defines.
 *
 * The first eleven are the task row's own; the twelfth is CRD 0005 (2026-11-27, user-decided): the app
 * ships as a **paid download with no trial**, so the price and the "paid" flag are part of the version
 * the operator submits, and a step that leaves them out ships the app for free.
 */
const STEPS = [
    { mark: '①', title: /名称可用性/u, body: [] },
    { mark: '②', title: /建应用/u, body: [/com\.leo50896\.triliumnotes/u] },
    { mark: '③', title: /证书/u, body: [/\.cer/u, /Profile/u] },
    { mark: '④', title: /出包/u, body: [/node compatibility\/build\/build-app\.mjs/u] },
    { mark: '⑤', title: /上传/u, body: [/\.app/u] },
    { mark: '⑥', title: /合法性检测/u, body: [] },
    { mark: '⑦', title: /上架自检/u, body: [] },
    { mark: '⑧', title: /隐私声明/u, body: [/隐私标签/u] },
    { mark: '⑨', title: /备案/u, body: [/鸿蒙/u, /com\.leo50896\.triliumnotes/u] },
    { mark: '⑩', title: /电子版权证书/u, body: [/Trilium 笔记/u] },
    { mark: '⑪', title: /提交审核/u, body: [] },
    { mark: '⑫', title: /付费|价格/u, body: [/docs\/store\/pricing\.md/u, /付费/u] }
];

/** The three columns every step carries, and the two parties who can be named in the first one. */
const COLUMNS = [
    { name: '谁做', pattern: /^[-*]\s+\*\*谁做\*\*\s*[:：]\s*(.+)$/u },
    { name: '在哪做', pattern: /^[-*]\s+\*\*在哪做\*\*\s*[:：]\s*(.+)$/u },
    { name: '要准备什么', pattern: /^[-*]\s+\*\*要准备什么\*\*\s*[:：]\s*(.+)$/u }
];

/**
 * The five blocking items, in the order the checklist lists them, each with the state of its box and
 * the words that make it act-able rather than a box somebody ticked.
 *
 * Two are cleared, both by decisions taken outside this repository on 2026-11-27: the public place of
 * this build's corresponding source (`APP_META.agplSourceUrl`) and the public place of the privacy
 * policy (`PRIVACY_PUBLISHED_URL`). Three cannot be cleared from here: the AGC account the name is
 * checked in, the release certificate AGC issues, and the merchant service plus
 * 《华为数字商品及联运服务协议》 that paid download depends on (CRD 0005) - the repository cannot see
 * whether that agreement is signed, so the item has to name the agreement itself.
 */
const BLOCKERS = [
    { label: 'AGPL 地址已填', box: 'x', needs: [APP_META.agplSourceUrl], extra: /不是上游地址/u },
    { label: '名称可用性已查', box: ' ', needs: [] },
    { label: '发布证书已就位', box: ' ', needs: [] },
    { label: '隐私政策已发布到公开地址', box: 'x', needs: [PRIVACY_PUBLISHED_URL] },
    {
        label: '商户服务已开通、《华为数字商品及联运服务协议》已签',
        box: ' ',
        needs: ['商户服务', '《华为数字商品及联运服务协议》']
    }
];

/** The `### ① ...` step sections of the checklist, in file order. */
function stepSections(markdown) {
    const sections = [];
    let current = null;
    for (const line of markdown.split('\n')) {
        const step = /^###\s+([①②③④⑤⑥⑦⑧⑨⑩⑪⑫])\s*(.*)$/u.exec(line);
        if (step !== null) {
            if (current !== null) sections.push(current);
            current = { mark: step[1], title: step[2].trim(), body: [] };
            continue;
        }
        if (/^##\s/u.test(line)) {
            if (current !== null) sections.push(current);
            current = null;
            continue;
        }
        if (current !== null) current.body.push(line);
    }
    if (current !== null) sections.push(current);
    return sections.map((section) => ({
        mark: section.mark,
        title: section.title,
        body: section.body.join('\n')
    }));
}

// ---------------------------------------------------------------------------
// DoD 1 - twelve steps, each with the same three columns
// ---------------------------------------------------------------------------

test('the checklist exists and carries the twelve steps, in order, each with 谁做 / 在哪做 / 要准备什么', () => {
    assert.ok(existsSync(repoPath(CHECKLIST)),
        CHECKLIST + ' does not exist - the AGC runbook is what PRD MH9 asks this job for');
    const markdown = repoText(CHECKLIST);
    const sections = stepSections(markdown);

    assert.equal(sections.length, STEPS.length,
        'the checklist has ' + sections.length + ' numbered step(s), the task row pins '
        + STEPS.length + '. Steps found: ' + JSON.stringify(sections.map((s) => s.mark + ' ' + s.title)));

    sections.forEach((section, index) => {
        const expected = STEPS[index];
        assert.equal(section.mark, expected.mark,
            'step ' + (index + 1) + ' is ' + JSON.stringify(section.mark + ' ' + section.title)
            + ', expected ' + JSON.stringify(expected.mark) + ' - the steps are in the order the task '
            + 'row pins, and a reordering hides a dependency (filing and the certificate gate the '
            + 'upload)');
        assert.match(section.title, expected.title,
            'step ' + expected.mark + ' is titled ' + JSON.stringify(section.title) + ', which does not '
            + 'name ' + String(expected.title) + ' - a step whose heading does not say what it is '
            + 'cannot be followed');

        for (const column of COLUMNS) {
            const matches = section.body.split('\n')
                .map((line) => column.pattern.exec(line.trim()))
                .filter((match) => match !== null);
            assert.equal(matches.length, 1,
                'step ' + expected.mark + ' (' + section.title + ') has ' + matches.length
                + ' "**' + column.name + '**" line(s); every step carries the same three columns, '
                + 'once each, so a reader can find the same thing in the same place:\n  '
                + JSON.stringify(section.body.split('\n').filter((l) => l.trim() !== '').slice(0, 12)));
            const value = matches[0][1].trim();
            assert.notEqual(value, '',
                'step ' + expected.mark + ' has an empty "' + column.name + '"');
            if (column.name === '谁做') {
                assert.match(value, /^(?:你|我)(?:\s*[+＋、和]\s*(?:你|我))?$/u,
                    'step ' + expected.mark + ' says "谁做：' + value + '"; the only parties are 你 (the '
                    + 'account holder) and 我 (the repository side), because a step nobody owns is a '
                    + 'step nobody does');
            }
        }

        for (const pattern of expected.body) {
            assert.match(section.body, pattern,
                'step ' + expected.mark + ' (' + section.title + ') never names ' + String(pattern)
                + '\n  step body:\n  ' + section.body.split('\n').filter((l) => l.trim() !== '').join('\n  '));
        }
    });
});

test('the checklist names the real commands and paths of this repository, not a generic runbook', () => {
    const text = repoText(CHECKLIST);

    for (const [needle, why] of [
        [RELEASE_COMMAND, 'the one command that writes the release package (ADR 0015)'],
        [INSPECT_COMMAND, 'the package self-check that answers the six judgements before AGC does (T-05)'],
        [ARTIFACT, 'the package this run writes - AGC takes this file and not a `.hap`'],
        [SIGNED_HAP, 'the HAP of the same run, the only installable file a phone gets (M1 DoD 2)'],
        ['code:9568320', 'the refusal `hdc install` answers for a `.app` - it is not a failure'],
        ['docs/store/privacy-policy.html', 'the one privacy text, and the page AGC links to'],
        ['docs/store/listing.md', 'the copy that is pasted into the store form'],
        ['docs/store/pricing.md', 'the price list the paid model is defined in (CRD 0005)']
    ]) {
        assert.ok(text.includes(needle),
            CHECKLIST + ' never names ' + JSON.stringify(needle) + ' (' + why + '). An operator '
            + 'following a runbook that does not name the file cannot reach it');
    }
});

// ---------------------------------------------------------------------------
// DoD 2 - the privacy label, and where the privacy statement actually goes
// ---------------------------------------------------------------------------

test('the checklist answers the privacy label with 「不涉及个人信息收集」 and a reason', () => {
    const text = repoText(CHECKLIST);
    assert.ok(text.includes('不涉及个人信息收集'),
        CHECKLIST + ' never states the privacy-label answer 「不涉及个人信息收集」 (PRD R5, MH8): AGC '
        + 'asks the question and this is the answer, in the words the store form uses');

    const reason = unitsOf(text).filter(
        (unit) => unit.includes('理由') && unit.includes('不收集')
            && (unit.includes('账号') || unit.includes('埋点') || unit.includes('遥测')
                || unit.includes('上报'))
    );
    assert.ok(reason.length >= 1,
        CHECKLIST + ' states 「不涉及个人信息收集」 without a reason. The label is a statement about '
        + 'what the app does, and it has to say which facts make it true (no account, no analytics, '
        + 'no crash reporting, no telemetry):\n  '
        + JSON.stringify(unitsNaming(text, '不涉及个人信息收集')));
});

test('the checklist says AGC\'s privacy statement is this HTML published at a public address, and the text is copied from it', () => {
    const text = repoText(CHECKLIST);
    const units = unitsOf(text);
    const publish = units.filter(
        (unit) => unit.includes(PRIVACY_HTML) && unit.includes('公开地址')
    );
    assert.ok(publish.length >= 1,
        CHECKLIST + ' does not say that the AGC side is ' + PRIVACY_HTML + ' published at a public '
        + 'address (PRD M2 DoD 4\'s third place, T-06: "the third place is not a third file"). Units '
        + 'naming the HTML:\n  ' + JSON.stringify(unitsNaming(text, PRIVACY_HTML)));

    const copy = units.filter(
        (unit) => /复制/u.test(unit)
            && (unit.includes('HTML') || unit.includes(PRIVACY_HTML) || unit.includes('这份'))
    );
    assert.ok(copy.length >= 1,
        CHECKLIST + ' does not say what to do if the AGC form wants the declaration as text: copy it '
        + 'from that page rather than write a second version (a second version is a second truth, '
        + 'and the two drift). Units that say "复制":\n  ' + JSON.stringify(unitsNaming(text, '复制')));

    // The state the checklist reports about the policy has to be the state the policy is in. The M3
    // consistency pass found this stale once (C-16): the checklist still told the operator to wait for
    // a correction that had already landed, so a reader would have sat on a fixed page and the one
    // action left - publishing it - would never have been taken. The sentence below is the one that
    // was wrong, in the words it was wrong in; it belongs to neither the source nor the page now.
    const WRONG_SENTENCE = '不提供笔记的导出或下载功能';
    const source = repoText(PRIVACY_SOURCE);
    assert.equal(source.includes(WRONG_SENTENCE), false,
        PRIVACY_SOURCE + ' is back to saying the app does not export anything (' + JSON.stringify(
            WRONG_SENTENCE) + '). The library exports a `.tnbackup` backup into the app\'s own directory '
        + '(`docs/store/listing.md`), so that sentence is false and the checklist describes it as '
        + 'corrected - the two cannot both stand');
    assert.equal(repoText(PRIVACY_HTML).includes(WRONG_SENTENCE), false,
        PRIVACY_HTML + ' still carries the sentence the source no longer has (' + JSON.stringify(
            WRONG_SENTENCE) + '): the page was not regenerated after the correction. '
        + '`node compatibility/build/build-store-docs.mjs` writes it from ' + PRIVACY_SOURCE);

    // And the other direction: a checklist that still asks for a correction which has landed sends the
    // reader back to work that is done, while the only remaining action - publishing - is not taken.
    const stale = unitsOf(text).filter(
        (unit) => unit.includes('待 T-06') || unit.includes('要先修') || unit.includes('由 T-06 的工程师')
    );
    assert.deepEqual(stale, [],
        CHECKLIST + ' still asks for the policy correction as if it were pending (' + JSON.stringify(stale)
        + '). The source says 「导出与备份都由你自己发起」 and the page has been regenerated; the '
        + 'remaining action is publishing it, and a stale instruction hides that');
});

// ---------------------------------------------------------------------------
// DoD 3 - the five blocking items (the fifth is CRD 0005's merchant item)
// ---------------------------------------------------------------------------

test('the checklist lists exactly the five blocking items: the two decided ones ticked, the other three open', () => {
    const markdown = repoText(CHECKLIST);
    const section = sectionsOf(markdown).find((candidate) => /阻塞项/u.test(candidate.heading));
    assert.ok(section !== undefined,
        CHECKLIST + ' has no `## ` section headed 阻塞项. The five items are the difference between '
        + '"the material is written" and "the material can be submitted", and a reader has to be able '
        + 'to find that list without reading the whole file. Sections: '
        + JSON.stringify(sectionsOf(markdown).map((s) => s.heading)));

    const items = section.body.split('\n')
        .map((line) => /^\s*[-*]\s+\[( |x|X)\]\s+(.*)$/u.exec(line))
        .filter((match) => match !== null);

    assert.equal(items.length, BLOCKERS.length,
        'the 阻塞项 section has ' + items.length + ' checklist item(s), the checklist pins '
        + BLOCKERS.length + ' (the fifth is CRD 0005\'s merchant item):\n  '
        + JSON.stringify(items.map((m) => m[2])));

    items.forEach((item, index) => {
        const expected = BLOCKERS[index];
        const body = item[2].trim();
        assert.ok(body.includes(expected.label),
            'blocking item ' + (index + 1) + ' is "' + body + '", which does not name '
            + JSON.stringify(expected.label) + ' - the five items keep the order and the wording they '
            + 'are pinned in');

        assert.equal(item[1], expected.box,
            expected.box === 'x'
                ? 'blocking item ' + (index + 1) + ' (' + expected.label + ') is not ticked. This one '
                    + 'was cleared outside this repository on 2026-11-27 and the thing that clears it is '
                    + 'named in the item; a document that leaves the box open tells the operator the '
                    + 'material is still missing'
                : 'blocking item ' + (index + 1) + ' (' + expected.label + ') is ticked. This one cannot '
                    + 'be cleared from inside this repository: it needs the AGC account the name is '
                    + 'checked in, the release certificate AGC issues, or the merchant service and its '
                    + 'agreement. A ticked box says the material is ready when it is not');

        for (const need of expected.needs) {
            // The AGPL address is read from the module that owns it; the published policy URL has no
            // in-repo owner and is one constant at the top of this file. A literal copy of the first
            // would be a second definition; the second is all there is. The merchant agreement is a
            // name, not a value: it is asserted as written because the repository cannot see its state.
            assert.ok(body.includes(need),
                'blocking item ' + (index + 1) + ' (' + expected.label + ') never names '
                + JSON.stringify(need) + ', which is the thing that clears it or the thing it is about. '
                + 'A blocker whose reader cannot tell what to produce is a box somebody ticks by feel:\n  '
                + JSON.stringify(body.slice(0, 200)));
        }
        if (expected.extra) {
            assert.match(body, expected.extra,
                'blocking item ' + (index + 1) + ' has to say the address is not upstream\'s: an offer '
                + 'that points at the unmodified project offers the wrong source with the right words '
                + 'around it (ADR 0016 §5)');
        }
    });
});

test('the checklist says where the AGPL address stands today, and that the three screenshots are in the repository', () => {
    const text = repoText(CHECKLIST);

    assert.ok(text.includes(APP_META.agplSourceUrl),
        CHECKLIST + ' never gives today\'s value of `APP_META.agplSourceUrl` ('
        + JSON.stringify(APP_META.agplSourceUrl) + '). The blocker "AGPL 地址已填" only tells an '
        + 'operator what to check once it names the value that has to change (T-11 §2: the public '
        + 'location is undecided)');

    // The three shots exist and are what the shot list promised (T-09). The files are checked here so
    // the checklist's sentence can be false in only one direction: a shot deleted from the repository
    // makes this case red rather than leaving a runbook that sends an operator to a missing file.
    for (const [shot, why] of [
        [SHOT_TREE, 'the tree screen'],
        [SHOT_NOTE, 'an open note'],
        [SHOT_ABOUT, 'the About page']
    ]) {
        assert.ok(existsSync(repoPath(shot)),
            CHECKLIST + ' says the three screenshots are in the repository, but ' + shot + ' ('
            + why + ') is not there');
    }

    const named = unitsOf(text).filter(
        (unit) => unit.includes(SHOT_TREE) && unit.includes(SHOT_NOTE) && unit.includes(SHOT_ABOUT)
    );
    assert.ok(named.length >= 1,
        CHECKLIST + ' never names the three screenshot files together ('
        + [SHOT_TREE, SHOT_NOTE, SHOT_ABOUT].map((shot) => JSON.stringify(shot)).join(', ')
        + '). The material set is complete, and the runbook has to say which three files the upload '
        + 'step takes - "the screenshots" is not a file an operator can find. Units naming '
        + '`screenshots.md`:\n  ' + JSON.stringify(unitsNaming(text, SCREENSHOTS)));

    const taken = named.filter((unit) => unit.includes('已拍好') && unit.includes('1080×1920'));
    assert.ok(taken.length >= 1,
        CHECKLIST + ' names the three screenshot files without saying they are taken and what their '
        + 'size is ("三张图已拍好…1080×1920"). T-09 delivered them at that size; a runbook that leaves '
        + 'their state open sends an operator to re-shoot what is already committed:\n  '
        + JSON.stringify(named));

    const pending = unitsOf(text).filter((unit) => unit.includes('待拍'));
    assert.deepEqual(pending, [],
        CHECKLIST + ' still says a screenshot is waiting to be taken (' + JSON.stringify(pending)
        + '); all three are in the repository, and a stale "待拍" in the one document an operator acts '
        + 'on is exactly the kind of sentence this job is meant to remove');
});

// ---------------------------------------------------------------------------
// DoD 4 - four values, one definition each
// ---------------------------------------------------------------------------

/**
 * The app's label: ONE name, in every system language.
 *
 * CRD 0005 (2026-11-27, user-decided) fixed the label to 「Trilium 笔记」 for the English fallback too,
 * so `base` and `zh_CN` carry the same `app_name` and the About page copies it into both of its name
 * fields. Before CRD 0005 this case judged two classes - a Chinese name and an English name - and that
 * split is now the wrong shape: with one label the "English" class would have no claim left to check,
 * and an empty class is not a passing class. So the two string tables are compared against each other,
 * and every name-shaped value anywhere in the material is compared against the one label.
 *
 * What is not judged here: a document that wants to *talk about* an older name (`CHANGELOG.md` does
 * when a rename is recorded). It must not present it as this app's name - in a label, in backticks, in
 * 「」 or in bold - and this case is the reason to write such a sentence as prose instead.
 */
test('the app has one name in every language, and `base`, `zh_CN` and the About page all carry it', () => {
    const claims = dedupe([
        ...metaClaims().filter((claim) => claim.what.includes('appName')),
        ...claimsOf((line) => {
            const found = [];
            const push = (value) => {
                for (const name of namesIn(value)) {
                    found.push({ value: name, what: 'a name presented as a value' });
                }
            };
            for (const pattern of NAME_QUOTES) {
                for (const match of line.matchAll(pattern)) push(match[1]);
            }
            for (const label of NAME_LABELS) {
                for (const match of line.matchAll(label)) push(match[1]);
            }
            return found;
        })
    ]);

    assert.equal(APP_NAME_EN, APP_NAME_ZH,
        'the two string tables disagree about the app label: ' + STRING_EN + ' says '
        + JSON.stringify(APP_NAME_EN) + ' and ' + STRING_ZH + ' says ' + JSON.stringify(APP_NAME_ZH)
        + '. CRD 0005 fixed one label for every system language, so an English phone falling back to '
        + '`base` would show a different name from a Chinese one - which is what the user decided '
        + 'against');
    assert.equal(APP_META.appNameZh, APP_NAME_ZH,
        'the About page and `zh_CN` disagree about the name: ' + JSON.stringify(APP_META.appNameZh)
        + ' (' + META + ') vs ' + JSON.stringify(APP_NAME_ZH) + ' (' + STRING_ZH + ')');
    assert.equal(APP_META.appNameEn, APP_NAME_ZH,
        'the About page\'s `appNameEn` is ' + JSON.stringify(APP_META.appNameEn) + ' and the label is '
        + JSON.stringify(APP_NAME_ZH) + '. CRD 0005 keeps both fields so the page can print the store '
        + 'name per language; both carry the one label');

    assertOneValue('app name', {
        value: APP_NAME_ZH,
        owner: STRING_ZH + ' and ' + STRING_EN,
        where: where(STRING_ZH, repoText(STRING_ZH), APP_NAME_ZH)
    }, claims);
});

test('the version is one value: `1.0.0`, as `AppScope/app.json5` defines it', () => {
    const claims = dedupe([
        ...metaClaims().filter((claim) => claim.what.includes('version')),
        ...claimsOf((line, relative) => {
            const found = [];
            if (relative === META) {
                const claim = META_VERSION_CLAIM.exec(line);
                if (claim !== null) found.push({ value: claim[1], what: 'a version claim' });
                return found;
            }
            for (const pattern of VERSION_CLAIMS) {
                for (const match of line.matchAll(pattern)) {
                    found.push({ value: match[1], what: 'a version claim' });
                }
            }
            return found;
        })
    ]);

    assertOneValue('release version', {
        value: VERSION,
        owner: APP_JSON,
        where: where(APP_JSON, appJson5, VERSION)
    }, claims);
});

test('the bundle name is one value: the one `AppScope/app.json5` declares', () => {
    const claims = dedupe([
        ...metaClaims().filter((claim) => claim.what.includes('packageName')),
        ...claimsOf((line) => [...line.matchAll(BUNDLE_TOKEN)]
            .map((match) => ({ value: match[0], what: 'a bundle name' })))
    ]);

    assertOneValue('bundle name', {
        value: BUNDLE_NAME,
        owner: APP_JSON,
        where: where(APP_JSON, appJson5, BUNDLE_NAME)
    }, claims);
});

test('the AGPL source address is one value, published identically, and it is not upstream\'s', () => {
    assert.equal(typeof APP_META.agplSourceUrl, 'string', '`APP_META.agplSourceUrl` is a string');
    assert.ok(APP_META.agplSourceUrl.trim().length > 0,
        '`APP_META.agplSourceUrl` is empty: an empty address is not an offer of anything, and the '
        + 'About page would print nothing where the licence says where the source is');
    assert.notEqual(APP_META.agplSourceUrl, UPSTREAM_REPOSITORY,
        '`APP_META.agplSourceUrl` is upstream\'s repository: that address holds the UNMODIFIED project, '
        + 'and what AGPL-3.0 entitles a user of this build to is THIS build\'s source (ADR 0016 §5)');
    assert.equal(APP_META.agplSourceUrl.includes(UPSTREAM_CREDIT), false,
        '`APP_META.agplSourceUrl` points into upstream\'s own repository (' + UPSTREAM_CREDIT + '): '
        + 'same error as above, in the other spelling');

    // One value, published by the offer document as a line of its own (T-11's half of ADR 0016 §5).
    const offer = repoText(SOURCE_OFFER);
    const published = offer.split('\n')
        .map((line) => line.replace(/`/gu, '').trim())
        .filter((line) => line === APP_META.agplSourceUrl);
    assert.ok(published.length >= 1,
        SOURCE_OFFER + ' never gives ' + JSON.stringify(APP_META.agplSourceUrl) + ' as a value of its '
        + 'own, so the offer and the page carry two different answers to the same question');

    // The blocker an operator acts on: the checklist has to carry the same value, and the value it
    // carries must be the one the page prints - not a second address.
    const checklist = repoText(CHECKLIST);
    assert.ok(checklist.includes(APP_META.agplSourceUrl),
        CHECKLIST + ' never names the address the About page prints ('
        + JSON.stringify(APP_META.agplSourceUrl) + '), so its blocker points at a check with no value '
        + 'to check');

    // And no scoped file may carry a DIFFERENT address for the same thing: the second address a
    // reviewer meets is the one that makes the About page a liar.
    const others = scanFiles().filter((relative) => {
        if (relative === META) return false;
        const text = repoText(relative);
        return text.includes(UPSTREAM_REPOSITORY);
    });
    assert.deepEqual(others, [],
        'these files carry ' + UPSTREAM_REPOSITORY + ', upstream\'s own repository, where the address '
        + 'of THIS build\'s corresponding source belongs (' + JSON.stringify(APP_META.agplSourceUrl)
        + '): ' + JSON.stringify(others));

    // A URL token ends where quoting, markup or sentence punctuation begins. Without that, the meta
    // module's own `agplSourceUrl: 'https://…',` would read as `https://…',` - a different string,
    // red on a correct tree for a reason that is about punctuation and not about the address.
    const urls = claimsOf((line) => [...line.matchAll(/https?:\/\/[^\s)）`'"[\]<>,;]+/gu)]
        .map((match) => ({ value: match[0], what: 'a URL' })));
    const allowed = new Set([
        'https://github.com/zadam/trilium',       // the upstream project, credited as the origin
        'https://github.com/TriliumNext/Trilium', // upstream's repository: never this build's source
        APP_META.agplSourceUrl,                   // this build's corresponding source
        PRIVACY_PUBLISHED_URL                     // where the policy is served: a place, not an address
                                                  // of source - allowed here so the runbook can name it
    ]);
    const stray = dedupe(urls).filter((claim) => !allowed.has(claim.value.replace(/[.,;]+$/u, '')));
    assert.deepEqual(stray.map(describe), [],
        'a scoped document carries a URL that is not this build\'s source address and not upstream\'s '
        + 'credit. An address nobody published is a promise the reader cannot keep - and if it is '
        + 'meant to be the source, it is a second definition of the one address:\n  '
        + stray.map(describe).join('\n  '));
});

test('no scoped file still says `0.1.0`', () => {
    const offenders = [];
    for (const relative of scanFiles()) {
        repoText(relative).split('\n').forEach((line, index) => {
            if (line.includes('0.1.0')) {
                offenders.push(relative + ':' + (index + 1) + ': ' + line.trim().slice(0, 160));
            }
        });
    }
    assert.deepEqual(offenders, [],
        'the previous version `0.1.0` is still in the material this job delivers. Every reader - the '
        + 'reviewer, the person who reads the source offer, the phone\'s own application info page - '
        + 'would be told a version that is not the one being submitted:\n  ' + offenders.join('\n  '));
});
