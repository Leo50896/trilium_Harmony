// Case T-08 - the AppGallery listing: five fields a person pastes into AGC's form, and one
// privacy-label answer that says the same thing the policy page says.
//
// Why this case exists. PRD MH8 asks for the market copy - name, one-line summary, full description,
// keywords - plus the category and the privacy-label answer, and PRD R1/R5 decide what the copy is
// allowed to claim: the native capabilities this app really has (a local library, offline use, camera
// and file import, clipboard WRITE, backup export), no developer server, no personal-information
// collection - and **no biometric lock**, which was removed on 2026-11-25 (PRD §2 R1 correction,
// CHANGELOG's first section). A store listing that still advertises a fingerprint lock is a false
// statement to a reviewer, so the absence of that claim is asserted, not assumed.
//
// CRD 0005 (user-decided, 2026-11-27) added two things this case now guards: the app is a PAID download
// on AppGallery China (no free version, no trial, no in-app purchase, no subscription; the price is set
// in AGC, so the copy states the model and never an amount), and the app is named 「Trilium 笔记」on every
// system language - which is why `base` and `zh_CN` carry the same name and both name fields of the
// listing say it.
//
// What each group of assertions is for, and where its numbers come from:
//
//   - the identity values are NOT restated here: the names are read from the two `string.json` files
//     and the version from `AppScope/app.json5`, and the listing is required to carry them character
//     for character. A case that hard-codes "1.0.0" would stay green while the manifest moved on, and
//     then the review reads a listing for a build nobody uploaded;
//   - the one-line summary has to fit AGC's real 17-character field (the row's DoD says 80; 17 is what
//     the「准备提交」page accepts), counted as code points, and still carry the three ideas: local notes,
//     offline use, the user's own sync server;
//   - the full description must name each of six capabilities - 本地, 离线, 相机, 文件, 剪贴板, 备份 -
//     separately, because PRD R1's countermeasure against "it is just a website in a shell" is a
//     description that lists native work. The check is per word, in the 完整介绍 section only: a word
//     that appears in the privacy paragraph instead is not a capability claim;
//   - the paid model: the copy has to say "paid download, first pay then install" and name each thing
//     that is NOT on offer, with the denial attached to the word itself - a sentence that carries one
//     `没有` and three offers next to it reads as an offer list. The price is checked in the opposite
//     direction: named as AGC's, and no amount anywhere in the file;
//   - the privacy-label answer must say 不涉及个人信息收集 and give the reason PRD R5 gives (no account,
//     no analytics/telemetry, INTERNET only for the device's own loopback address and the server the
//     user fills in). It is also checked against the published policy page, so the label and the page
//     cannot drift into saying different things;
//   - the copy-paste fields must be plain text: no `**`, no backticks, no bullet marker. AGC's form is a
//     text box, and markdown pasted into it is markdown shown to every user;
//   - no placeholder anywhere. A listing that ships "待补" is a submission waiting to be refused.
//
// What this case deliberately does NOT prove: that the copy reads well, that the category exists in
// AGC's own category tree (the operator picks from the list on that page - the row asks for a field,
// not for a particular taxonomy), that the merchant agreement behind a paid app is signed, or that a
// reviewer accepts the app under review rule 3.5. Those are human readings; PRD R1 calls the last one
// the job's biggest uncertainty and this case does not soften it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, '..', '..', '..');

const listingPath = join(repoRoot, 'docs', 'store', 'listing.md');
const appJsonPath = join(repoRoot, 'AppScope', 'app.json5');
const baseStringsPath = join(repoRoot, 'AppScope', 'resources', 'base', 'element', 'string.json');
const zhStringsPath = join(repoRoot, 'AppScope', 'resources', 'zh_CN', 'element', 'string.json');
const policyPath = join(repoRoot, 'docs', 'store', 'privacy-policy.html');

/** The five field names the row lists, then the paragraph the row adds. Spelled as AGC spells them. */
const FIELD_HEADINGS = ['应用名称', '一句话简介', '完整介绍', '关键词', '应用分类'];
const PRIVACY_HEADING = '隐私标签答案';

/** PRD R1's six capabilities, each as the word the listing has to carry. */
const CAPABILITIES = ['本地', '离线', '相机', '文件', '剪贴板', '备份'];

/**
 * Claims this app must never make. The first five names the unlock screen that was deleted on
 * 2026-11-25; advertising it would be a functional claim about code that is not in the bundle.
 */
const FORBIDDEN_CLAIMS = [
    { pattern: /生物识别/, why: '生物识别 (biometric recognition) was removed with the unlock screen' },
    { pattern: /指纹/, why: '指纹 (fingerprint lock) was removed with the unlock screen' },
    { pattern: /人脸/, why: '人脸 (face lock) was removed with the unlock screen' },
    { pattern: /面容/, why: '面容 (face unlock) was removed with the unlock screen' },
    { pattern: /虹膜/, why: '虹膜 (iris) is not a capability this app has' },
    { pattern: /声纹/, why: '声纹 (voiceprint) is not a capability this app has' },
    { pattern: /\bbiometric/i, why: 'biometric unlock was removed with the unlock screen' },
    { pattern: /fingerprint/i, why: 'fingerprint unlock was removed with the unlock screen' }
];

/** Text that means somebody left the form for later. */
const PLACEHOLDERS = [
    /\bTBD\b/i, /\bTODO\b/i, /\bFIXME\b/i, /\bxxx\b/i, /\blorem\b/i,
    /待定/, /待补/, /待填/, /待完善/, /占位/, /此处填/, /示例文案/, /【[^】]*】/
];

// ---------------------------------------------------------------------------
// reading the files
// ---------------------------------------------------------------------------

/** One file's text, with a message that says which file is missing rather than "ENOENT". */
function readText(path, what) {
    assert.equal(existsSync(path), true, what + ' does not exist: ' + path);
    return readFileSync(path, 'utf8').replace(/^\uFEFF/, '');
}

/**
 * JSON5 -> JSON for the subset these manifests use: `//` and block comments, trailing commas.
 *
 * Walked character by character, because a regular expression cannot tell a comment from a `//` inside
 * a string, and `module.json5` quotes error codes in its comments - a string-eating stripper turns a
 * parseable manifest into "unexpected token" or, worse, into a shorter document that still parses.
 */
function stripJson5(text, label) {
    let out = '';
    let inString = false;
    let index = 0;
    while (index < text.length) {
        const character = text[index];
        if (inString) {
            out += character;
            if (character === '\\') {
                out += text[index + 1] ?? '';
                index += 2;
                continue;
            }
            if (character === '"') inString = false;
            index += 1;
            continue;
        }
        if (character === '"') {
            inString = true;
            out += character;
            index += 1;
            continue;
        }
        if (character === '/' && text[index + 1] === '/') {
            const newline = text.indexOf('\n', index);
            index = newline < 0 ? text.length : newline;
            continue;
        }
        if (character === '/' && text[index + 1] === '*') {
            const end = text.indexOf('*/', index + 2);
            index = end < 0 ? text.length : end + 2;
            continue;
        }
        if (character === ',') {
            let next = index + 1;
            while (next < text.length && /\s/.test(text[next])) next += 1;
            if (text[next] === '}' || text[next] === ']') {
                index += 1;
                continue;
            }
        }
        out += character;
        index += 1;
    }
    assert.equal(inString, false, label + ' ends inside a string literal - it cannot be read');
    return out;
}

function readJson5(path, what) {
    try {
        return JSON.parse(stripJson5(readText(path, what), what));
    } catch (error) {
        assert.fail(what + ' could not be parsed after removing JSON5 comments and trailing commas: '
            + error.message);
    }
}

function stringResource(path, what) {
    const document = readJson5(path, what);
    const entry = (document?.string ?? []).find((candidate) => candidate?.name === 'app_name');
    assert.ok(entry !== undefined,
        what + ' declares no `app_name` resource, so the listing has no name to agree with');
    return entry.value;
}

/**
 * The listing, split into its `## ` sections.
 *
 * Anything before the first `## ` is the preamble, which is where the version sits: it is an identity
 * value, not one of AGC's five fields, and pretending otherwise would put it in the wrong place.
 */
function parseListing() {
    const text = readText(listingPath, 'the store listing docs/store/listing.md');
    const preamble = [];
    const sections = new Map();
    let current = null;
    for (const line of text.split('\n')) {
        const heading = /^##\s+(.+?)\s*$/.exec(line);
        if (heading !== null) {
            current = heading[1];
            assert.equal(sections.has(current), false,
                'the listing has two `## ' + current + '` sections; AGC wants one value per field, and '
                + 'two sections with one name is two values nobody can tell apart');
            sections.set(current, []);
            continue;
        }
        if (/^#\s+/.test(line)) continue;
        if (current === null) {
            preamble.push(line);
        } else {
            sections.get(current).push(line);
        }
    }
    return { text, preamble, sections };
}

/** The lines of one required section, or a failure naming the missing heading. */
function sectionLines(name) {
    const { sections } = parseListing();
    assert.equal(sections.has(name), true,
        'the listing has no `## ' + name + '` section. MH8 asks for five fields plus the privacy-label '
        + 'answer, and this one is missing. Sections found: '
        + JSON.stringify([...sections.keys()]));
    return sections.get(name);
}

/** The non-empty, trimmed lines of one section - one entry per paragraph or bullet. */
function sectionItems(name) {
    return sectionLines(name).map((line) => line.trim()).filter((line) => line !== '');
}

/** The value after a `- <label>：` bullet, which has to appear exactly once in the section. */
function labelledValue(name, label) {
    const prefix = '- ' + label + '：';
    const found = sectionItems(name).filter((line) => line.startsWith(prefix));
    assert.equal(found.length, 1,
        'the `## ' + name + '` section must hold exactly one `' + prefix + '<value>` line; it holds '
        + found.length + '. Lines: ' + JSON.stringify(sectionItems(name)));
    const value = found[0].slice(prefix.length).trim();
    assert.notEqual(value, '', 'the `' + prefix + '` line is empty');
    return value;
}

/** Code points, which is what a person means by "字符" when they count a Chinese sentence. */
function characterCount(text) {
    return [...text].length;
}

// ---------------------------------------------------------------------------
// 1. the file
// ---------------------------------------------------------------------------

test('T-08 DoD: docs/store/listing.md exists and is a UTF-8, LF, BOM-free text file', () => {
    assert.equal(existsSync(listingPath), true,
        'there is no docs/store/listing.md. MH8 asks for the market copy as a file next to the policy '
        + 'page and the market icon, so that a reviewer can read what will be submitted without opening '
        + 'AGC; the row names this path');

    const bytes = readFileSync(listingPath);
    assert.notEqual([bytes[0], bytes[1], bytes[2]].join(','), '239,187,191',
        'docs/store/listing.md starts with a UTF-8 BOM. The repository writes UTF-8 without one, and the '
        + 'BOM becomes the first character of anything that copies this file');
    assert.equal(bytes.includes(13), false,
        'docs/store/listing.md contains a CR; the repository keeps text files LF');
    assert.equal(bytes.toString('utf8'), readFileSync(listingPath, 'utf8'),
        'docs/store/listing.md is not valid UTF-8, so the Chinese copy would be mangled wherever it is '
        + 'pasted');

    const text = bytes.toString('utf8');
    assert.ok(text.length > 400,
        'docs/store/listing.md is ' + text.length + ' characters long, which cannot hold five fields and '
        + 'the privacy-label answer');
    assert.equal(text.endsWith('\n'), true,
        'docs/store/listing.md does not end with a newline, so its last line is not a line');
});

// ---------------------------------------------------------------------------
// 2. the five fields, plus the privacy-label answer
// ---------------------------------------------------------------------------

test('T-08 DoD 1: all five fields are present, plus the privacy-label answer', () => {
    for (const heading of [...FIELD_HEADINGS, PRIVACY_HEADING]) {
        const items = sectionItems(heading);
        assert.equal(items.length > 0, true,
            'the `## ' + heading + '` section is empty; a heading with nothing under it is a field the '
            + 'operator has to invent at submission time');
    }
});

// ---------------------------------------------------------------------------
// 3. identity: one name in two language fields, and one version, read from the manifests
// ---------------------------------------------------------------------------

test('T-08 DoD 3: both name fields are the values in string.json, character for character', () => {
    const expectedZh = stringResource(zhStringsPath, 'AppScope/resources/zh_CN/element/string.json');
    const expectedEn = stringResource(baseStringsPath, 'AppScope/resources/base/element/string.json');

    // The values are asserted against the launcher's own resources, and then named once so that a
    // manifest drifting away from the decided name is reported here as well as in T-03's case.
    //
    // CRD 0005 (2026-11-27) is why BOTH files carry the Chinese name: the user decided the app shows
    // 「Trilium 笔记」on every system language, so `base` (the fallback an English device reads) is
    // Chinese too. The listing still has a Chinese and an English field - AGC fills a name per
    // language - and both fields carry that one name, because that is what the app really displays.
    assert.equal(expectedZh, 'Trilium 笔记',
        'zh_CN app_name is ' + JSON.stringify(expectedZh) + ' instead of "Trilium 笔记"; the listing '
        + 'copies this value, so fix the resource first (PRD §7, CRD 0005)');
    assert.equal(expectedEn, 'Trilium 笔记',
        'base app_name is ' + JSON.stringify(expectedEn) + ' instead of "Trilium 笔记". CRD 0005 changed '
        + 'the English fallback name to the Chinese one: an English device shows 「Trilium 笔记」too, and '
        + 'a listing whose English field still said otherwise would name a thing the app never shows');
    assert.equal(expectedEn, expectedZh,
        'base and zh_CN app_name disagree: ' + JSON.stringify(expectedEn) + ' vs '
        + JSON.stringify(expectedZh) + '. Two values are two names on two devices, which is exactly what '
        + 'CRD 0005 removed');

    const listedZh = labelledValue('应用名称', '中文');
    const listedEn = labelledValue('应用名称', '英文');
    assert.equal(listedZh, expectedZh,
        'the listing\'s Chinese name is ' + JSON.stringify(listedZh) + ' but zh_CN/element/string.json '
        + 'says ' + JSON.stringify(expectedZh) + '. The name on the store page and the name under the '
        + 'launcher icon have to be one value - the copyright certificate is filed under it');
    assert.equal(listedEn, expectedEn,
        'the listing\'s English name is ' + JSON.stringify(listedEn) + ' but base/element/string.json '
        + 'says ' + JSON.stringify(expectedEn) + ' (CRD 0005: the English fallback is the Chinese name)');
    assert.equal(listedEn, listedZh,
        'the two name fields in the listing disagree (' + JSON.stringify(listedEn) + ' vs '
        + JSON.stringify(listedZh) + '). AGC asks for a name per language, but this app displays one name '
        + 'in every language (CRD 0005), so both fields say the same thing');
});

test('T-08 DoD 3: the version is app.json5\'s versionName, character for character', () => {
    const manifest = readJson5(appJsonPath, 'AppScope/app.json5');
    const versionName = manifest?.app?.versionName;
    assert.equal(typeof versionName, 'string',
        'AppScope/app.json5 has no string `app.versionName`, so the listing has no version to agree with');

    const { preamble } = parseListing();
    const prefix = '- 版本：';
    const found = preamble.map((line) => line.trim()).filter((line) => line.startsWith(prefix));
    assert.equal(found.length, 1,
        'the listing must carry exactly one `' + prefix + '<version>` line above the first `## ` heading; '
        + 'it carries ' + found.length + '. This is the version AGC files the upload under, and the '
        + 'reviewer compares it with the About page and the package');

    const listedVersion = found[0].slice(prefix.length).trim();
    assert.equal(listedVersion, versionName,
        'the listing says version ' + JSON.stringify(listedVersion) + ' while AppScope/app.json5 says '
        + JSON.stringify(versionName) + '. One of the two is a listing for a build nobody uploaded. '
        + 'The manifest is the source: the packer stamps it into the package');
    assert.match(listedVersion, /^\d+\.\d+\.\d+$/,
        'the listed version is ' + JSON.stringify(listedVersion) + ', which is not a three-part version '
        + 'number; AGC reads the package\'s own version and a form that disagrees stops the upload');
});

// ---------------------------------------------------------------------------
// 4. the one-line summary
// ---------------------------------------------------------------------------

/**
 * AGC's real cap on 一句话简介, measured on the「准备提交」page: 17 characters.
 *
 * The row's DoD says 80 - that is the document's ceiling, and this is the field's. 17 is the binding
 * one: the form refuses a longer line, and what a form refuses is a field the operator has to rewrite
 * by hand at submission time. So the case asserts the smaller number.
 */
const SHORT_INTRO_CAP = 17;

test('T-08 DoD 2: the one-line summary fits AGC\'s 17-character field', () => {
    const summary = labelledValue('一句话简介', '文案');
    const count = characterCount(summary);

    assert.equal(count <= SHORT_INTRO_CAP, true,
        'the one-line summary is ' + count + ' characters; AGC\'s「准备提交」page accepts at most '
        + SHORT_INTRO_CAP + ' and refuses the field outright, so the operator would have to rewrite it by '
        + 'hand. It reads: ' + JSON.stringify(summary));
    assert.equal(count >= 10, true,
        'the one-line summary is ' + count + ' characters, which cannot say what the app is');

    // The three ideas the row asks this field to carry, each one its own assertion so a re-wording that
    // drops one is reported by name: what the app is (local notes), that it works offline, and that the
    // sync server is the user's own. A shorter line is allowed to say them in different words, not to
    // leave one out.
    assert.ok(summary.includes('本地'),
        'the one-line summary does not say the notes are LOCAL: ' + JSON.stringify(summary));
    assert.ok(summary.includes('离线'),
        'the one-line summary does not say the app works OFFLINE: ' + JSON.stringify(summary));
    assert.match(summary, /自建|自己的服务器|你自己的服务器/,
        'the one-line summary does not say the sync server is the user\'s OWN (自建 / 你自己的服务器). '
        + 'That is what separates this app from one with a vendor cloud, and it is the third of the three '
        + 'ideas this field has to carry (PRD R5). It reads: ' + JSON.stringify(summary));

    // Plain text: this value is pasted straight into a form that renders no markdown.
    assert.doesNotMatch(summary, /\*\*|__|`|^\s*[-*#>]/,
        'the one-line summary carries markdown (' + JSON.stringify(summary) + '); AGC\'s field is a text '
        + 'box, so the markers would be shown to every user');
    assert.equal(/[\r\n]/.test(summary), false,
        'the one-line summary contains a line break');

    // The cap is a fact about AGC, so the section has to record it beside the line: a later editor who
    // does not know the number will happily write 35 characters again.
    const section = sectionItems('一句话简介').join('\n');
    assert.match(section, /17/,
        'the 一句话简介 section does not record AGC\'s 17-character cap. The number is the reason this '
        + 'line is short; without it the next edit lengthens the line and the field refuses it at '
        + 'submission time. The section reads:\n' + section);

    console.log('# T-08: 一句话简介 是 ' + count + ' 个字符（AGC 上限 ' + SHORT_INTRO_CAP + '）');
});

// ---------------------------------------------------------------------------
// 5. the full description and the six native capabilities
// ---------------------------------------------------------------------------

test('T-08 DoD 2: the full description names all six native capabilities, each in its own claim', () => {
    const paragraphs = sectionItems('完整介绍');
    assert.equal(paragraphs.length >= 3,
        true,
        'the full description holds ' + paragraphs.length + ' paragraph(s); the row asks for six native '
        + 'capabilities to be described, and one run-on paragraph is what a reviewer reads past');

    const description = paragraphs.join('\n');
    const missing = CAPABILITIES.filter((word) => !description.includes(word));
    assert.deepEqual(missing, [],
        'the full description never mentions ' + JSON.stringify(missing) + '. PRD R1\'s answer to review '
        + 'rule 3.5 ("nothing but a website in a shell") is a description that names the native work this '
        + 'app does: ' + JSON.stringify(CAPABILITIES) + '. It reads:\n' + description);

    for (const paragraph of paragraphs) {
        assert.equal(characterCount(paragraph) >= 8, true,
            'one paragraph of the full description is only ' + characterCount(paragraph)
            + ' characters: ' + JSON.stringify(paragraph));
    }

    // "分别" is a shape, not only a presence: the six words have to be spread over the description's own
    // claims, not gathered into one sentence that lists them. Three paragraphs is the floor; the listing
    // as written uses five, and a later edit that pushes every capability into one run-on line reddens
    // here while all six words are still present.
    const carryingParagraphs = paragraphs.filter(
        (paragraph) => CAPABILITIES.some((word) => paragraph.includes(word)));
    assert.equal(carryingParagraphs.length >= 3, true,
        'the six capability words are carried by ' + carryingParagraphs.length + ' paragraph(s) of the '
        + 'full description; the row says 分别 (separately), so each capability is described in a '
        + 'sentence of its own rather than listed in one');

    // Plain text, same reason as the summary: this is pasted into AGC's description box.
    assert.doesNotMatch(description, /\*\*|__|`/,
        'the full description carries markdown markers; the AGC description field renders no markdown, '
        + 'so they would be shown as characters to every user');
});

test('T-08 DoD 2: no biometric, fingerprint or face lock is claimed anywhere in the listing', () => {
    const { text } = parseListing();
    for (const claim of FORBIDDEN_CLAIMS) {
        assert.doesNotMatch(text, claim.pattern,
            'the listing claims ' + claim.why + '. The unlock screen was deleted on 2026-11-25 '
            + '(CHANGELOG\'s first section, PRD §2 R1 correction): the bundle has no such code, the '
            + 'install information lists network access only, and advertising a lock a reviewer cannot '
            + 'find is a false functional claim');
    }
});

test('T-08: the clipboard is described as write-only, which is what the app does', () => {
    const description = sectionItems('完整介绍').join('\n');
    assert.ok(description.includes('剪贴板'),
        'the full description does not mention the clipboard at all; the row lists it as one of the six '
        + 'capabilities, and `entry/src/main/module.json5` requests no read permission for it');
    assert.ok(/写/.test(description),
        'the full description mentions the clipboard but never says "write"; the capability is '
        + '`pasteboard.setData` - the app puts text in, and never reads what is already there (T-28)');
    assert.doesNotMatch(description, /读取[^。]{0,6}剪贴板|读[^。]{0,4}剪贴板/,
        'the full description claims the app READS the clipboard. It does not: `READ_PASTEBOARD` is not '
        + 'requested at all (`entry/src/main/module.json5`), and a listing that promises the read is a '
        + 'permission the reviewer will look for and not find');
});

test('T-08: sync is described as the user\'s own server, with no developer server behind it', () => {
    const description = sectionItems('完整介绍').join('\n');
    assert.doesNotMatch(description, /官方服务器|云端同步|注册即用|开发者提供[^。]{0,8}服务器|我们[^。]{0,4}服务器/,
        'the full description implies a server the developer runs. PRD R1/R5 and the policy page say the '
        + 'opposite: there is no developer server, and the only server a note reaches is one its owner '
        + 'typed in');
    assert.match(description, /你自己[^。]{0,20}服务器|你的服务器/,
        'the full description does not say the sync server is the USER\'s own. That is the honest half of '
        + '"it syncs": the app has no account and no developer server, so the address is the one the user '
        + 'fills in (PRD R5, docs/store/privacy-policy.html)');
});

// ---------------------------------------------------------------------------
// 6. keywords and category
// ---------------------------------------------------------------------------

test('T-08 DoD 1: the keyword field holds separate keywords, and the category names a category', () => {
    const keywordText = sectionItems('关键词').join(' ');
    const keywords = keywordText.split(/[,，、;；\s]+/).filter((word) => word !== '');
    assert.equal(keywords.length >= 3, true,
        'the keyword field holds ' + keywords.length + ' keyword(s): ' + JSON.stringify(keywordText)
        + '. A store keyword field with one phrase in it is a field the search engine cannot use');
    assert.equal(new Set(keywords).size, keywords.length,
        'the keyword field repeats a keyword: ' + JSON.stringify(keywords));
    for (const keyword of keywords) {
        assert.equal(characterCount(keyword) >= 2, true,
            'the keyword ' + JSON.stringify(keyword) + ' is a single character; it cannot be searched for');
        assert.equal(characterCount(keyword) <= 30, true,
            'the keyword ' + JSON.stringify(keyword) + ' is ' + characterCount(keyword) + ' characters; a '
            + 'keyword is a word or a short phrase, not a sentence');
    }

    const category = sectionItems('应用分类').join(' ').trim();
    assert.notEqual(category, '', 'the category field is empty');
    assert.match(category, /应用|效率|工具|办公|学习|商务|实用|生产力/,
        'the category field says ' + JSON.stringify(category) + ', which names no category a reader could '
        + 'pick in AGC');
    assert.match(category, /效率|工具|办公|学习|商务|实用|生产力/,
        'the category field names no category below the top level: ' + JSON.stringify(category)
        + '. AGC asks for the branch the app belongs to, and "应用" alone is every app in the store');
});

// ---------------------------------------------------------------------------
// 7. the paid model (CRD 0005, user-decided 2026-11-27)
//
// The app is a PAID download in AppGallery China: pay on the store page, then install. No free
// version, no trial, no in-app purchase, no subscription - and the price is set in AGC, so the copy
// must not carry an amount of its own. The risk this group guards is quiet: a sentence that merely
// *mentions* one of those words without negating it reads as an offer ("free version available"),
// and a price written into the listing is a second price that drifts from the one in AGC.
// ---------------------------------------------------------------------------

/** Words that name something free. Every sentence carrying one of them has to deny THAT word. */
const PAID_WORDS = ['免费', '试用', '订阅', '应用内购买', '内购'];

/** One page of text as sentences, so a word can be judged by the sentence it sits in. */
function sentences(text) {
    return text
        .split(/[。！？\n]+/)
        .map((sentence) => sentence.trim())
        .filter((sentence) => sentence !== '');
}

/**
 * Whether ONE sentence denies ONE of those words - by the word's own grammar, not by containing a
 * negation somewhere.
 *
 * The distinction is the whole point of this group, and it took a mutation to find it: a check that
 * only asked "does the sentence contain 没有" accepted "另有免费版、没有试用期、没有应用内购买、没有订阅"
 * - one negation in a list of four excuses an offer sitting right next to it. So the negation has to
 * be attached to the word: `没有免费版`, `不含内购`, `订阅均无`, and nothing looser.
 */
function denies(sentence, word) {
    const escaped = word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const before = new RegExp('(没有|无|不含|不提供|不支持|不设|并非|均无)[^，。；、]{0,4}' + escaped);
    const after = new RegExp(escaped + '(下载|安装|获取|使用|版|期)?[^，。；、]{0,2}(均无|也没有|都没有|不存在|不提供|不支持)');
    return before.test(sentence) || after.test(sentence);
}

test('T-08 DoD (CRD 0005): the copy says the app is a paid download, with nothing free on offer', () => {
    const text = sectionItems('收费模式').join('\n');

    assert.match(text, /付费/,
        'the 收费模式 section never says the app is paid. CRD 0005 (user-decided) makes this a paid '
        + 'download, and the row\'s DoD now requires the copy to say so; a listing that stays silent '
        + 'about it is read as free by anyone who does not look at the price field');

    assert.match(text, /先付费|付费才能|付费后/,
        'the section does not say WHEN the payment happens. The model is "pay first, then download and '
        + 'install" - not a purchase inside the app - and that ordering is the whole of what the user '
        + 'decided');

    for (const word of PAID_WORDS) {
        assert.ok(text.includes(word),
            'the 收费模式 section does not mention ' + JSON.stringify(word) + '. CRD 0005 names four '
            + 'things that are NOT on offer (no free version, no trial, no in-app purchase, no '
            + 'subscription), and each of them has to be said out loud: a reader who is told nothing '
            + 'about trials assumes there is one');
    }

    // Every sentence that names one of them has to deny THAT word; "mentions" is not "denies".
    for (const word of PAID_WORDS) {
        const carrying = sentences(text).filter((sentence) => sentence.includes(word));
        assert.equal(carrying.length > 0, true,
            'no sentence of the 收费模式 section carries ' + JSON.stringify(word));
        const offering = carrying.filter((sentence) => !denies(sentence, word));
        assert.deepEqual(offering, [],
            'these sentences mention ' + JSON.stringify(word) + ' without denying it, so the copy reads '
            + 'as an offer: ' + JSON.stringify(offering));
    }
});

test('T-08 DoD (CRD 0005): the price belongs to AGC, and the copy carries no amount', () => {
    const text = sectionItems('收费模式').join('\n');

    assert.match(text, /AGC/,
        'the 收费模式 section does not say where the price is set. CRD 0005: the price is set in AGC, not '
        + 'in the copy - so the copy has to point at the place that holds it');
    assert.match(text, /价(格|定)/,
        'the section never uses the word for price, so "who sets it" has nothing to attach to');

    // A number with a currency is a second price, and a second price is the one that drifts. Checked on
    // the section and on the whole file, because the copy-paste fields must stay amount-free too.
    const AMOUNT = /[¥￥]|\d+\s*元|人民币|\bCNY\b|\bRMB\b/i;
    assert.doesNotMatch(text, AMOUNT,
        'the 收费模式 section writes an amount (' + JSON.stringify(AMOUNT.exec(text)?.[0]) + '). The price '
        + 'lives in AGC; a number here is a second source that nobody updates when the price changes');
    assert.doesNotMatch(parseListing().text, AMOUNT,
        'the listing writes an amount somewhere. The user decided the price is set in AGC and is shown on '
        + 'the store page; the copy states the model, never the number');
});

test('T-08 DoD (CRD 0005): nothing in the listing offers the app for free', () => {
    const { text } = parseListing();

    // The whole file, not only the paid section: the one-line summary and the full description are
    // pasted into the store, and "free" in either of them is the same false claim.
    for (const word of PAID_WORDS) {
        const offering = sentences(text)
            .filter((sentence) => sentence.includes(word))
            .filter((sentence) => !denies(sentence, word));
        assert.deepEqual(offering, [],
            'the listing mentions ' + JSON.stringify(word) + ' without denying it in these sentences: '
            + JSON.stringify(offering) + '. CRD 0005: paid download, no free version, no trial, no '
            + 'in-app purchase, no subscription');
    }

    assert.doesNotMatch(text, /免费(下载|安装|获取|使用)|永久免费|限时免费|免费试用|0\s*元/,
        'the listing offers a free download/trial/price of zero. The user decided a paid download on '
        + 'AppGallery China (CRD 0005); a "free" phrase anywhere in this file is a promise the store '
        + 'page cannot keep');
});

// ---------------------------------------------------------------------------
// 8. the privacy-label answer
// ---------------------------------------------------------------------------

test('T-08 DoD: the privacy-label answer says no personal information is collected, and why', () => {
    const answer = sectionItems(PRIVACY_HEADING).join('\n');

    assert.ok(answer.includes('不涉及个人信息收集'),
        'the privacy-label answer does not say 不涉及个人信息收集. PRD R5 decides that label: the app '
        + 'uploads nothing to a developer, so no category of personal information is collected. The '
        + 'answer reads:\n' + answer);

    // The reasons, one by one: no account, no analytics/telemetry, INTERNET for the loopback address
    // and for the server the user fills in. Each is a claim the policy page also makes, so the two
    // documents agree instead of one being a summary of the other.
    assert.match(answer, /没有账号|无账号|不设账号|账号体系/,
        'the answer gives no reason about accounts; the app has none, and that is the first half of why '
        + 'the label is what it is');
    assert.match(answer, /埋点|遥测|统计|上报/,
        'the answer gives no reason about analytics: the app has no analytics, no crash reporting and no '
        + 'telemetry, and PRD R5\'s label rests on that');
    assert.match(answer, /INTERNET/i,
        'the answer does not name the one permission the app declares; a privacy label that does not '
        + 'account for `ohos.permission.INTERNET` is the question a reviewer asks first');
    assert.match(answer, /127\.0\.0\.1|本机/,
        'the answer does not mention the device\'s own loopback address, which is one of the two uses of '
        + 'that permission (the app\'s own pages are served from 127.0.0.1)');
    assert.match(answer, /服务器/,
        'the answer does not mention the other use of the permission: the user\'s own sync server');

    // And the published page it has to agree with. Read from the policy, so a re-wording there that
    // drops the claim is caught here rather than in the review.
    const policy = readText(policyPath, 'the published policy docs/store/privacy-policy.html');
    assert.ok(policy.includes('不收集个人信息'),
        'docs/store/privacy-policy.html no longer states 不收集个人信息, so the label the listing chooses '
        + 'and the page AGC points at have stopped agreeing. The policy is T-06\'s file and the label '
        + 'follows it, not the other way round');
    assert.ok(policy.includes('127.0.0.1'),
        'docs/store/privacy-policy.html no longer names 127.0.0.1 as one use of the permission, which is '
        + 'the sentence the listing\'s privacy answer is built on');
});

// ---------------------------------------------------------------------------
// 9. no placeholder survives into a submission
// ---------------------------------------------------------------------------

test('T-08 DoD: the listing carries no placeholder text', () => {
    const { text } = parseListing();
    for (const pattern of PLACEHOLDERS) {
        const match = pattern.exec(text);
        assert.equal(match, null,
            'the listing contains placeholder text ' + JSON.stringify(match === null ? '' : match[0])
            + ' (' + pattern + '). The row forbids placeholders: this file is what gets pasted into AGC, '
            + 'and a "待补" that survives the paste is a submission refused for a field nobody filled');
    }
});
