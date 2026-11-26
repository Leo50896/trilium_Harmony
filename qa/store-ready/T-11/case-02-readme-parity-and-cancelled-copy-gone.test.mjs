// T-11 DoD 1,3,4 — the two READMEs are one document in two languages, and the copy that called the
// store package off is gone from both of them and from the changelog.
//
// Traceability. Task row `## T-11` in `docs/tasks/tasks.md` (v20), items 1, 3 and 4:
//
//   DoD 1 — "`README.md` 里「The store package was cancelled by the owner」以及「用签名的 HAP 装在手机上」
//   这半句都删掉（PRD M3 DoD 6）". The claim is false in two directions now: a release package exists
//   (`node compatibility/build/build-app.mjs` writes
//   `build/outputs/default/Trilium_Harmony_web-default-signed.app`, ADR 0015), and a phone never
//   installs that package at all - `hdc install` answers `code:9568320`, and what a phone installs is
//   the signed HAP the same run left behind. A reader who meets either sentence is told something the
//   work has moved past, so the retirement is only real if the claim is gone in *every* wording and in
//   *every* one of the three reader-facing files - a claim put back into `CHANGELOG.md` instead of a
//   README is the same false claim.
//
//   DoD 3 — "`README-zh.md` 与 `README.md` 说同一件事；`README.md` 保持英文". "Say the same thing" is
//   not checkable against meaning without a translator in the loop, but it *is* checkable in the two
//   shapes that go wrong in practice: which sections exist and in which order (a section that one file
//   grew and the other never tells), and the commands and paths a reader copies out (those are never
//   translated - a command that drifts between the two files is a command one of the two languages
//   gets wrong, and the reader has no way to tell which).
//
//   DoD 4 — "`CHANGELOG.md` 加 `1.0.0` 一节，并改掉头部「there is no store release」".
//
// Which observation face this is, and why it is not `case-01`. `qa/store-ready/T-11/case-01-reader-docs.test.mjs`
// already asks whether four exact sentences are absent and whether the two files have the *same number*
// of `##` sections. This case asks the pair-level questions that a count cannot answer: the sections
// line up **position by position** (heading level, fenced blocks, the paths and commands named inside
// each one), the retired claim is swept for **by family across all three reader files** rather than by
// the four strings it used to be written with, and the changelog's newest section is bound to the
// version the app actually reports (`AppScope/app.json5`'s `versionName`) instead of to a literal typed
// here. Two files can have 13 sections each and still tell different stories in sections 4 through 7;
// that is the drift this case exists to make loud.
//
// Why these checks live at this level. Every one of them is a statement about bytes a reader meets, so
// the files are read here, parsed here and compared here, and nothing is imported from the product.
// The two values that stand for "which language is this" and "which name" are read from their single
// source (`AppScope/resources/{base,zh_CN}/element/string.json`, `AppScope/app.json5`) rather than
// copied into this file - a literal copied here would be one more copy to keep in step, which is the
// drift the case is about.
//
// What this case cannot judge: whether the text is *true* (that is the release build, the device
// evidence and the reviewer), and whether a Chinese sentence says what the English one says - a human
// reads that. What it can judge is that the two files hold the same shape, that the same commands and
// paths are named in the same places, and that the retired copy is nowhere.
//
// No build, no device, no network, nothing written (qa/gaps.md G1/G6).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
/** This file sits at `<root>/qa/store-ready/T-11/`, the way every QA case in this repository does. */
const repoRoot = resolve(here, '..', '..', '..');

const README_EN = 'README.md';
const README_ZH = 'README-zh.md';
const CHANGELOG = 'CHANGELOG.md';
/** The three files a reader outside this repository meets first, in the order they meet them. */
const READER_FILES = [README_EN, README_ZH, CHANGELOG];

/** Where the app's own two names are written down - the EN value in `base`, the ZH one in `zh_CN`. */
const STRING_EN = 'AppScope/resources/base/element/string.json';
const STRING_ZH = 'AppScope/resources/zh_CN/element/string.json';
/** The version this build reports: `versionName`. The changelog's newest section has to be that one. */
const APP_MANIFEST = 'AppScope/app.json5';

// ---------------------------------------------------------------------------
// Reading the files the way a reader meets them
// ---------------------------------------------------------------------------

const repoPath = (relative) => join(repoRoot, ...relative.split('/'));

function repoText(relative) {
    const absolute = repoPath(relative);
    if (!existsSync(absolute)) {
        assert.fail(relative + ' does not exist under ' + repoRoot + ' - a reader-facing file that is '
            + 'not there cannot say anything, and this case will not report a green for a missing file');
    }
    try {
        return readFileSync(absolute, 'utf8');
    } catch (error) {
        return assert.fail(relative + ' cannot be read: ' + error.message);
    }
}

/** One `name` out of a HarmonyOS `element/string.json`, as the system resource it is. */
function stringResource(relative, name) {
    let parsed;
    try {
        parsed = JSON.parse(repoText(relative));
    } catch (error) {
        return assert.fail(relative + ' is not readable JSON: ' + error.message);
    }
    const entry = (parsed.string ?? []).find((item) => item.name === name);
    assert.ok(entry !== undefined,
        relative + ' has no string resource named ' + JSON.stringify(name) + ' - the app name is read '
        + 'from here and not typed into this case, so an absent one is a finding about the resource table');
    return entry.value;
}

/** `versionName` out of `AppScope/app.json5` (a JSON5 file, read for the one key this case needs). */
function reportedVersion() {
    const manifest = repoText(APP_MANIFEST);
    const match = /"versionName"\s*:\s*"([^"]+)"/u.exec(manifest);
    assert.ok(match !== null,
        APP_MANIFEST + ' has no "versionName": the version the app reports is the only honest anchor '
        + 'for "the changelog opens with the release this job prepares"');
    return match[1];
}

/** Every ATX heading of a markdown file, in file order, as `{ level, text }`. */
function headingsOf(markdown) {
    const headings = [];
    for (const line of markdown.split('\n')) {
        const heading = /^(#{1,6})[ \t]+(.*)$/u.exec(line);
        if (heading !== null) headings.push({ level: heading[1].length, text: heading[2].trim() });
    }
    return headings;
}

/**
 * A markdown file cut at its headings: `{ level, heading, body }` in file order, with the text before
 * the first heading as a level-0 section called `(preamble)`. Level 0 is a real part of the document -
 * it is where `CHANGELOG.md` says what the file is - so it is a unit like any other here.
 */
function sectionsOf(markdown) {
    const sections = [];
    let current = { level: 0, heading: '(preamble)', body: [] };
    for (const line of markdown.split('\n')) {
        const heading = /^(#{1,6})[ \t]+(.*)$/u.exec(line);
        if (heading !== null) {
            current.body = current.body.join('\n');
            sections.push(current);
            current = { level: heading[1].length, heading: heading[2].trim(), body: [] };
            continue;
        }
        current.body.push(line);
    }
    current.body = current.body.join('\n');
    sections.push(current);
    return sections;
}

/**
 * The fenced code blocks of a chunk of markdown, in order, as `{ tag, text }`. `tag` is the language
 * marker after the opening fence (```` ```sh ````), and `text` is the block's lines joined with `\n`.
 *
 * A block is compared byte for byte because a command is the one thing in a README that must not be
 * translated: `node compatibility/build/build-hap.mjs` is the same string on an English phone and a
 * Chinese one, and the day one of them is "localised" the other language's reader runs a command that
 * does not exist.
 */
function fencedBlocks(markdown) {
    const blocks = [];
    let open = null;
    for (const line of markdown.split('\n')) {
        if (open === null) {
            const opening = /^```(\S*)$/u.exec(line);
            if (opening !== null) open = { tag: opening[1], lines: [] };
            continue;
        }
        if (/^```$/u.test(line)) {
            blocks.push({ tag: open.tag, text: open.lines.join('\n') });
            open = null;
            continue;
        }
        open.lines.push(line);
    }
    if (open !== null) blocks.push({ tag: open.tag, text: open.lines.join('\n'), unterminated: true });
    return blocks;
}

/** Every inline code span of a chunk of markdown, in order, backticked text only. */
function codeSpans(markdown) {
    const spans = [];
    const span = /`([^`\n]+)`/gu;
    let match;
    while ((match = span.exec(markdown)) !== null) spans.push(match[1].trim());
    return spans;
}

/**
 * The repository paths a chunk of markdown names in code spans: no whitespace, so not a command line,
 * and not an address, so what is left is a path in this repository. A path is a value a reader copies
 * out, so the two languages have to name the same ones - and the *set* rather than the list, because
 * one language naming a path twice is a matter of prose, not of what the reader ends up opening.
 */
function pathTokens(markdown) {
    const paths = new Set();
    for (const span of codeSpans(markdown)) {
        if (/\s/u.test(span)) continue;
        if (/^https?:/iu.test(span)) continue;
        if (!span.includes('/')) continue;
        paths.add(span);
    }
    return [...paths].sort();
}

/** Commands a reader copies out: a code span that starts with a command this repository uses. */
const COMMAND_SPAN = /^(?:node|pnpm|npm|hdc|hvigorw|powershell|cd|git)\b/u;

function commandTokens(markdown) {
    return [...new Set(codeSpans(markdown).filter((span) => COMMAND_SPAN.test(span)))].sort();
}

/** Whether a section carries a bullet or numbered list - a structural fact, and not a translated one. */
function hasList(body) {
    return body.split('\n').some((line) => /^\s*(?:[-*]|\d+\.)\s+/u.test(line));
}

/** A markdown file with its line breaks and code-span backticks flattened, so a phrase is one phrase. */
function flattened(text) {
    return text.replace(/`/gu, '').replace(/\s+/gu, ' ').trim();
}

/** The stretch of `text` around `index`, so a failure quotes the sentence that carries the claim. */
function around(text, index, width = 200) {
    const start = Math.max(0, index - Math.floor(width / 3));
    return (start > 0 ? '... ' : '') + text.slice(start, index + width) + ' ...';
}

/** A regular expression that matches `text` literally. */
function literal(text) {
    return text.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');
}

// ---------------------------------------------------------------------------
// DoD 1 - the retired copy, swept for by family and across all three reader files
// ---------------------------------------------------------------------------

/**
 * The claims PRD M3 DoD 6 retires, each as the family of wordings it comes back in.
 *
 * They are families and not the four sentences that happened to carry them, because a retired claim is
 * restored by writing it slightly differently: "the store package was cancelled" becomes "the store
 * package is no longer being prepared" one edit at a time, and the sentence-level check that only
 * knows the old wording goes green over a false statement. Each family is matched against the
 * *flattened* file, so a sentence wrapped over a line break - how these files are written - is still
 * one sentence.
 *
 * Every pattern is scanned against all three reader files, not against the file it used to live in: a
 * claim moved to `CHANGELOG.md` is the same claim, and a reader meets it there first.
 */
const RETIRED_CLAIMS = [
    {
        pattern: /\bstore package (?:was|is|has been|had been) cancel(?:l)?ed\b/iu,
        claim: '"the store package was cancelled"',
        why: 'a release package exists and is what AppGallery receives: `node compatibility/build/'
            + 'build-app.mjs` writes `build/outputs/default/Trilium_Harmony_web-default-signed.app` '
            + '(ADR 0015)'
    },
    {
        pattern: /\bpackage (?:was|is|has been|had been) cancel(?:l)?ed\b/iu,
        claim: '"the package was cancelled"',
        why: 'the same claim without the word "store": the package is built, not called off (ADR 0015)'
    },
    {
        pattern: /\bcancel(?:l)?ed by (?:the )?(?:owner|user)\b/iu,
        claim: '"cancelled by the owner"',
        why: 'nothing was cancelled - the package is built by one command, and the four items only the '
            + 'owner can tick live in `docs/store/submission-checklist.md`'
    },
    {
        pattern: /\binstall(?:s|ed|ing)?\b[^.]{0,40}\b(?:from|with) (?:an? |the )?signed HAP\b/iu,
        claim: '"installed from the signed HAP" as what this app *is*',
        why: 'half true at best: a phone does install a signed HAP, but the shipped artefact is the '
            + '`.app`, and `hdc install` refuses that file with `code:9568320` - so "the app is '
            + 'installed from a signed HAP" describes the device check, not the product'
    },
    {
        pattern: /\bsigned HAP (?:on|in) a phone\b/iu,
        claim: '"the signed HAP, on a phone" as the delivery',
        why: 'what a phone installs is the HAP of the same build; what is delivered is the `.app` '
            + '(`code:9568320`, qa/gaps.md G77)'
    },
    {
        pattern: /上架包[^。！？\n]{0,30}取消/u,
        claim: '"上架包…取消"',
        why: '发布包由 `node compatibility/build/build-app.mjs` 一条命令产出，它就是交给应用市场的那个包（ADR 0015）'
    },
    {
        pattern: /取消[^。！？\n]{0,30}上架包/u,
        claim: '"取消…上架包"',
        why: '同上：发布包存在，取消这件事没有发生过（ADR 0015）'
    },
    {
        pattern: /已由用户取消/u,
        claim: '"已由用户取消"',
        why: '用户的取消行为不是本应用的状态：包由一条命令产出，只有四项需要用户本人去 AGC / 公开地址完成'
    },
    {
        pattern: /用签名的\s*HAP\s*装/iu,
        claim: '"用签名的 HAP 装在手机上"',
        why: '只对一半：手机装的是同一次构建的 HAP，交付物是 `.app`，而 `.app` 根本装不上（`code:9568320`）'
    },
    {
        pattern: /签名的\s*HAP\s*装在手机/iu,
        claim: '"签名的 HAP 装在手机上"',
        why: '同上：`.app` 才是交付物，`hdc install` 拒绝它（`code:9568320`）'
    }
];

/**
 * The cancellation story in any wording at all: a "cancel" word in a sentence that is also about the
 * store, the package or the submission. This is the net under the families above - it does not know
 * what the sentence says, it knows that "cancelled" has no business in a sentence about the store
 * package, because the package is not cancelled.
 */
const STORE_CONTEXT = /store|package|appgallery|submission|listing|上架|商店|提交/iu;

test('the retired "store package was cancelled" copy is gone from both READMEs and from the changelog', () => {
    const offenders = [];
    for (const relative of READER_FILES) {
        const text = flattened(repoText(relative));
        for (const retired of RETIRED_CLAIMS) {
            const match = retired.pattern.exec(text);
            if (match === null) continue;
            offenders.push(relative + ': still says ' + retired.claim + '\n'
                + '      wrong because ' + retired.why + '\n'
                + '      in: "' + around(text, match.index) + '"');
        }
    }
    assert.deepEqual(offenders, [],
        'a reader-facing file still carries copy PRD M3 DoD 6 retires (task row T-11 DoD 1). The claim '
        + 'is false now, and a reader who meets it believes the store work was called off:\n  '
        + offenders.join('\n  '));
});

test('no sentence in the three reader files calls the store package off, in any wording', () => {
    const offenders = [];
    for (const relative of READER_FILES) {
        for (const [index, line] of repoText(relative).split('\n').entries()) {
            const text = line.replace(/`/gu, '');
            if (!/cancel/iu.test(text) || !STORE_CONTEXT.test(text)) continue;
            offenders.push(relative + ':' + (index + 1) + ': "' + text.trim().slice(0, 200) + '"');
        }
    }
    assert.deepEqual(offenders, [],
        'a reader-facing file carries a "cancel" word in a sentence about the store, the package or '
        + 'the submission (task row T-11 DoD 1). That is the shape the retired copy comes back in - '
        + 'rewritten, one word at a time - and the release package is not cancelled, so no sentence '
        + 'about it may say so:\n  ' + offenders.join('\n  '));
});

// ---------------------------------------------------------------------------
// DoD 3 - the two READMEs are one document in two languages, position by position
// ---------------------------------------------------------------------------

/**
 * What makes two READMEs "say the same thing", as the pair-level facts a machine can see:
 *
 *  - the same sections, in the same order - a count is not enough, because two files with thirteen
 *    sections each can disagree about sections four through seven;
 *  - under each section, the same fenced blocks, byte for byte, in the same order - commands and
 *    output are never translated;
 *  - under each section, the same paths and the same commands named in code spans - a path that
 *    drifts sends readers of one language to a file that is not there;
 *  - and the same shape: a section with a list on one side and prose on the other has grown a part of
 *    the story on one side only.
 *
 * The heading *text* is deliberately not compared: that is the translation, and comparing it would
 * mean carrying a translation table in this file (and being wrong the first time somebody improves a
 * heading). Correspondence is proved by the payload under each heading instead.
 */
function parityBreaks() {
    const en = repoText(README_EN);
    const zh = repoText(README_ZH);
    const enSections = sectionsOf(en);
    const zhSections = sectionsOf(zh);
    const breaks = [];

    const positions = Math.max(enSections.length, zhSections.length);
    for (let position = 0; position < positions; position += 1) {
        const a = enSections[position];
        const b = zhSections[position];
        const named = (a ?? b).heading;
        const where = 'section ' + position + ' "' + named + '"';
        if (a === undefined || b === undefined) {
            breaks.push(where + ' exists in only one file (' + (a === undefined ? README_ZH : README_EN)
                + ') - one language tells a part of the story the other never does');
            continue;
        }
        if (a.level !== b.level) {
            breaks.push(where + ': heading level ' + a.level + ' in ' + README_EN + ', ' + b.level
                + ' in ' + README_ZH + ' - the two files no longer meet at the same depth');
        }
        // The text in front of the first heading is a unit, but it is allowed to be empty: both files
        // open with their title on line 1, so there is no preamble to write.
        if (a.level >= 1 && (a.body.trim() === '' || b.body.trim() === '')) {
            breaks.push(where + ': the section is empty in '
                + (a.body.trim() === '' ? README_EN : README_ZH) + ' - a heading with nothing under it '
                + 'is a section that was dropped and left its title behind');
        }

        const enBlocks = fencedBlocks(a.body);
        const zhBlocks = fencedBlocks(b.body);
        if (JSON.stringify(enBlocks) !== JSON.stringify(zhBlocks)) {
            breaks.push(where + ': the fenced blocks differ.\n        ' + README_EN + ': '
                + JSON.stringify(enBlocks) + '\n        ' + README_ZH + ': ' + JSON.stringify(zhBlocks)
                + '\n        A command is the same string in both languages; a block that differs is a '
                + 'command one language gets wrong');
        }

        const enPaths = pathTokens(a.body);
        const zhPaths = pathTokens(b.body);
        if (JSON.stringify(enPaths) !== JSON.stringify(zhPaths)) {
            const missingEn = enPaths.filter((path) => !zhPaths.includes(path));
            const missingZh = zhPaths.filter((path) => !enPaths.includes(path));
            breaks.push(where + ': the paths differ - '
                + (missingEn.length === 0 ? '' : 'only ' + README_EN + ' names ' + JSON.stringify(missingEn) + '; ')
                + (missingZh.length === 0 ? '' : 'only ' + README_ZH + ' names ' + JSON.stringify(missingZh) + '; ')
                + 'the two files disagree about where a reader is being sent');
        }

        const enCommands = commandTokens(a.body);
        const zhCommands = commandTokens(b.body);
        if (JSON.stringify(enCommands) !== JSON.stringify(zhCommands)) {
            breaks.push(where + ': the commands named in prose differ.\n        ' + README_EN + ': '
                + JSON.stringify(enCommands) + '\n        ' + README_ZH + ': ' + JSON.stringify(zhCommands));
        }

        if (hasList(a.body) !== hasList(b.body)) {
            breaks.push(where + ': ' + (hasList(a.body) ? README_EN + ' has a list here, '
                + README_ZH + ' does not' : README_ZH + ' has a list here, ' + README_EN + ' does not')
                + ' - the two files are shaped differently under the same heading');
        }
    }
    return breaks;
}

test('the two READMEs hold the same sections, in the same order, with the same commands and paths in each', () => {
    const enHeadings = headingsOf(repoText(README_EN));
    const zhHeadings = headingsOf(repoText(README_ZH));

    assert.equal(zhHeadings.length, enHeadings.length,
        README_ZH + ' has ' + zhHeadings.length + ' heading(s), ' + README_EN + ' has '
        + enHeadings.length + ' - one file has a part of the story the other never tells:\n  '
        + README_EN + ': ' + JSON.stringify(enHeadings.map((heading) => heading.text)) + '\n  '
        + README_ZH + ': ' + JSON.stringify(zhHeadings.map((heading) => heading.text)));

    // One title each, and the same one: the file's own name is a value, not a translation, and the two
    // files are the same document under two names.
    for (const [relative, headings] of [[README_EN, enHeadings], [README_ZH, zhHeadings]]) {
        const titles = headings.filter((heading) => heading.level === 1);
        assert.equal(titles.length, 1,
            relative + ' has ' + titles.length + ' level-1 heading(s); a README has one title:\n  '
            + JSON.stringify(headings.map((heading) => heading.level + ' ' + heading.text)));
    }
    assert.equal(zhHeadings[0].text, enHeadings[0].text,
        'the two READMEs are titled differently (' + JSON.stringify(enHeadings[0].text) + ' vs '
        + JSON.stringify(zhHeadings[0].text) + '): the title is the document\'s own name, not prose');

    const breaks = parityBreaks();
    assert.deepEqual(breaks, [],
        'the two READMEs have drifted apart (task row T-11 DoD 3: "`README-zh.md` 与 `README.md` 说同一件'
        + '事"). Sections can line up in number and still tell different stories, which is what these '
        + 'say:\n  ' + breaks.join('\n  '));

    // The two values the task row names for both files, and the one place each of them is stated: the
    // licence under the licence heading, in the same position in both files.
    const en = repoText(README_EN);
    const zh = repoText(README_ZH);
    for (const [relative, text] of [[README_EN, en], [README_ZH, zh]]) {
        assert.ok(text.includes('AGPL-3.0'),
            relative + ' never states the licence as the SPDX identifier `AGPL-3.0` (task row T-11 '
            + 'DoD 3, PRD M3 DoD 7)');
        assert.ok(text.includes('Trilium'),
            relative + ' never names the upstream project (`Trilium`) - the licence sentence is about '
            + 'this build of it');
    }
    const enLicence = sectionsOf(en).findIndex((section) => section.body.includes('AGPL-3.0'));
    const zhLicence = sectionsOf(zh).findIndex((section) => section.body.includes('AGPL-3.0'));
    assert.equal(zhLicence, enLicence,
        'the licence is stated in section ' + enLicence + ' of ' + README_EN + ' and section ' + zhLicence
        + ' of ' + README_ZH + ': the same paragraph of the same document belongs in the same place in '
        + 'both languages');
});

// ---------------------------------------------------------------------------
// DoD 3 - which language each file is written in
// ---------------------------------------------------------------------------

/** Any Han character: the cheapest honest reading of "this prose is Chinese". */
const HAN = /[\u3400-\u4DBF\u4E00-\u9FFF\uF900-\uFAFF]/u;
/** CJK punctuation and full-width forms: an English file does not punctuate in these either. */
const CJK_PUNCTUATION = /[\u3000-\u303F\uFF00-\uFFEF]/u;

test('README.md is English outside the app\'s own Chinese name, and README-zh.md is Chinese', () => {
    const en = repoText(README_EN);
    const zh = repoText(README_ZH);

    // The one Chinese thing the English file may carry is the app's own name as a *value*, read from
    // the resource table so this case does not keep a second copy of it: a reader on an English phone
    // has to be able to recognise the app under the name a Chinese phone shows.
    const nameZh = stringResource(STRING_ZH, 'app_name');
    const nameEn = stringResource(STRING_EN, 'app_name');

    const prose = en.split(nameZh).join('');
    assert.equal(HAN.test(prose), false,
        README_EN + ' is the English file (PRD §6, task row T-11 DoD 3) and carries Han characters '
        + 'outside the app\'s own Chinese name ' + JSON.stringify(nameZh) + '. The first one is in: "'
        + (prose.match(/.{0,60}[\u3400-\u4DBF\u4E00-\u9FFF\uF900-\uFAFF].{0,60}/u) ?? [''])[0] + '"');
    assert.equal(CJK_PUNCTUATION.test(prose), false,
        README_EN + ' punctuates in CJK or full-width forms outside the app\'s Chinese name: "'
        + (prose.match(/.{0,60}[\u3000-\u303F\uFF00-\uFFEF].{0,60}/u) ?? [''])[0] + '"');

    assert.ok(en.includes(nameEn),
        README_EN + ' never names the app the way an English phone shows it (' + JSON.stringify(nameEn)
        + ', from ' + STRING_EN + ')');
    assert.ok(zh.includes(nameZh),
        README_ZH + ' never names the app the way a Chinese phone shows it (' + JSON.stringify(nameZh)
        + ', from ' + STRING_ZH + ')');
    assert.ok(HAN.test(zh),
        README_ZH + ' carries no Han character at all - a Chinese README that is not in Chinese is the '
        + 'English one under another name, and the parity above would then prove nothing');
    assert.notEqual(en, zh,
        README_EN + ' and ' + README_ZH + ' are the same bytes: one of the two languages is missing');
});

// ---------------------------------------------------------------------------
// DoD 4 - the changelog opens with the release this job prepares
// ---------------------------------------------------------------------------

test('CHANGELOG.md opens with the version the app reports, and its header no longer says there is no store release', () => {
    const version = reportedVersion();
    const text = repoText(CHANGELOG);
    const sections = sectionsOf(text);
    const newest = sections.find((section) => section.level === 2);

    assert.ok(newest !== undefined, CHANGELOG + ' has no `##` section at all');
    assert.match(newest.heading, new RegExp('^' + literal(version) + '(?:$|[\\s—-])', 'u'),
        'the newest section of ' + CHANGELOG + ' is ' + JSON.stringify(newest.heading) + ', but the app '
        + 'reports version ' + JSON.stringify(version) + ' (' + APP_MANIFEST + '). The file is newest '
        + 'first, so the release this job prepares is the one at the top (task row T-11 DoD 4)');

    // The header is the paragraph in front of that section - the first thing a reader of the changelog
    // meets, and the place the cancellation story lived.
    const preamble = sections[0].body;
    assert.equal(/no store release/iu.test(preamble), false,
        CHANGELOG + '\'s header still says there is no store release (task row T-11 DoD 4). A release '
        + 'package exists and is what this section is for. Header: "' + flattened(preamble).slice(0, 240)
        + '"');
    const cancelInHeader = /cancel/iu.exec(flattened(preamble));
    assert.equal(cancelInHeader, null,
        CHANGELOG + '\'s header carries a "cancel" word: "'
        + (cancelInHeader === null ? '' : around(flattened(preamble), cancelInHeader.index)) + '"');
});
