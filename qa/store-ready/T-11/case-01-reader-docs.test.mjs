// T-11 DoD 1,2,3,4,5 - the two READMEs, the changelog and the AGPL source offer a reader outside
// this repository (a store reviewer, or somebody who was handed the HAP) reaches for.
//
// Traceability. PRD M3, correction CRD 0002 (2026-11-27):
//
//   DoD 6 (MH11) - "two READMEs drop '商店上架包已由用户取消 / The store package was cancelled…' and the
//   half-sentence '用签名的 HAP 装在手机上', and replace both with the release build and the store
//   steps this job leaves behind; `CHANGELOG.md` has a `1.0.0` section." Those two sentences are what
//   a reader was told when the store package had been called off. One is now false (a release build
//   exists: `compatibility/build/build-app.mjs`, ADR 0015) and the other is half false (the `.app` is
//   never installed on a phone at all - `hdc install` answers `code:9568320`, recorded in
//   `<job folder>/evidence/device-app-sideload.txt`). A README that keeps either of them tells the
//   next reader, and the reviewer, something the work has moved past.
//
//   DoD 7 (MH10) - "the way to obtain the corresponding source is a document of its own
//   (`docs/store/source-offer.md`); the in-app About page's licence section points at it; both
//   READMEs state AGPL-3.0 and where the upstream came from." AGPL-0016 §5 pins the address to ONE
//   value, `APP_META.agplSourceUrl`, shared by this document and the page; PRD R4 leaves the public
//   location undecided, so the value today is this document's own path and the document says so.
//
//   The task row's own items - the clean-checkout prerequisite (`C-04`, ADR 0015's closing note:
//   `build-app.mjs` takes no source and runs no `pnpm install`) and the artifact path - are the two
//   pieces of the release path a reader has to know in advance and would otherwise learn from a
//   failed build.
//
// Why these checks are at this level. Every one of them is a statement about a file's text, and a
// statement about text is only worth making if the case reads the text the reader reads: the files
// are read here, parsed here, and compared here. Nothing is imported from the product except
// `APP_META`, which is the *other* side of the one shared string. What this case cannot judge is
// whether the text is true - that is what the release build, the device evidence and the reviewer
// are for; what it can judge is that the sentences the job retired are gone, that the sentences it
// added are present, and that the two languages say the same thing rather than drifting apart.
//
// No build, no device, no network (qa/gaps.md G1/G6). Nothing is written.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { APP_META } from '../../../compatibility/overlay/standalone/60-about-meta.js';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, '..', '..', '..');

const README_EN = 'README.md';
const README_ZH = 'README-zh.md';
const CHANGELOG = 'CHANGELOG.md';
const SOURCE_OFFER = 'docs/store/source-offer.md';

/** Upstream's own repository: the unmodified project, and never this build's corresponding source. */
const UPSTREAM_REPOSITORY = 'https://github.com/TriliumNext/Trilium';

/** The one command that walks from a checkout to the release package (ADR 0015), spelled once here. */
const RELEASE_COMMAND = 'node compatibility/build/build-app.mjs';
/** The command a clean checkout has to run first (C-04): it takes the source and installs it. */
const PREREQUISITE_COMMAND = 'node compatibility/build/build-hap.mjs';
/** What the release command writes, as it stood when this case was written (T-01's evidence). */
const ARTIFACT = 'build/outputs/default/Trilium_Harmony_web-default-signed.app';
/** The HAP the release command prints beside that package, and the file a phone installs. */
const SIGNED_HAP = 'entry/build/default/outputs/default/entry-default-signed.hap';
/** `hdc install` on a `.app`: the refusal this repository measured on a phone (HLD X1). */
const SIDELOAD_REFUSAL = 'code:9568320';
/**
 * The app's name - one name, in every system language (CRD 0005, user-decided). It is a literal here
 * rather than read out of `string.json` because it is a decision, not a derivation: the whole point of
 * the CRD is that the two catalogues no longer differ, and a case that read one of them would go green
 * on a tree where the other still said something else.
 */
const APP_NAME = 'Trilium 笔记';

// ---------------------------------------------------------------------------
// Reading a markdown file the way a reader meets it
// ---------------------------------------------------------------------------

const repoPath = (relative) => join(repoRoot, ...relative.split('/'));

function repoText(relative) {
    const absolute = repoPath(relative);
    try {
        return readFileSync(absolute, 'utf8');
    } catch (error) {
        return assert.fail(relative + ' cannot be read: ' + error.message);
    }
}

/**
 * Every readable unit of a markdown file - a paragraph, a bullet, a numbered item, a heading, a table
 * row - each on its own with its own line breaks flattened into single spaces.
 *
 * A bullet is the unit and not the block of bullets: "the release build's prerequisite is written
 * down somewhere in this list of three" is a different claim from "it is written down, in one place,
 * as one thing to do", and only the second one is worth asserting.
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

/** The `## ...` sections of a markdown file, as `{ heading, body }`, in file order. */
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

/** The prose in front of the first `## ` heading - where a file says what it is. */
function preambleOf(markdown) {
    const at = markdown.split('\n').findIndex((line) => /^##\s/u.test(line));
    return at < 0 ? markdown : markdown.split('\n').slice(0, at).join('\n');
}

/** Whether a string carries any Han character at all - the cheapest honest reading of "which language". */
function hasHan(text) {
    return /[\u3400-\u4DBF\u4E00-\u9FFF\uF900-\uFAFF]/u.test(text);
}

/** The units of `markdown` that name `needle`, so a message can quote the one that does instead of all. */
function unitsNaming(markdown, needle) {
    return unitsOf(markdown).filter((unit) => unit.includes(needle));
}

/** Every line of `markdown` whose text, code-span backticks removed, is exactly `value`. */
function linesEqualTo(markdown, value) {
    return markdown
        .split('\n')
        .map((line) => line.replace(/`/gu, '').trim())
        .filter((line) => line === value);
}

/** Collapsed, backtick-free text - so a phrase written across a line break is still one phrase. */
function flattened(markdown) {
    return markdown.replace(/`/gu, '').replace(/\s+/gu, ' ').trim();
}

// ---------------------------------------------------------------------------
// DoD 6 - the two retired sentences
// ---------------------------------------------------------------------------

/**
 * The sentences PRD M3 DoD 6 retires, each with the file it was written in and why it is gone.
 *
 * They are matched as phrases rather than as lines on purpose: a reader searches for the claim, not
 * for the sentence's position in the file, and rewording the sentence around the claim is exactly
 * how a retired claim comes back.
 */
const RETIRED_CLAIMS = [
    {
        file: README_EN,
        phrase: 'The store package was cancelled by the owner',
        why: 'the release package is built by ' + RELEASE_COMMAND + ' and is what AppGallery receives (ADR 0015)'
    },
    {
        file: README_EN,
        phrase: 'installed from the signed HAP on a phone',
        why: 'half true at best: a phone does install the HAP of the same build, but the `.app` is what '
            + 'is shipped, and it never installs at all (' + SIDELOAD_REFUSAL + ')'
    },
    {
        file: README_ZH,
        phrase: '商店上架包已由用户取消',
        why: '发布包由 ' + RELEASE_COMMAND + ' 一条命令产出，它就是提交给应用市场的那个包（ADR 0015）'
    },
    {
        file: README_ZH,
        phrase: '这个应用是用签名的 HAP 装在手机上的',
        why: '只对一半：手机装的是同一次构建的 HAP，但交付物是 `.app`，而 `.app` 根本装不上（'
            + SIDELOAD_REFUSAL + '）'
    }
];

test('the retired "store package was cancelled" and "installed from a signed HAP" sentences are gone', () => {
    const offenders = [];
    for (const claim of RETIRED_CLAIMS) {
        const text = repoText(claim.file);
        if (text.includes(claim.phrase)) {
            const unit = unitsNaming(text, claim.phrase)[0] ?? claim.phrase;
            offenders.push(claim.file + ': still says "' + claim.phrase + '" - ' + claim.why
                + '\n      in: "' + unit.slice(0, 180) + '"');
        }
    }
    assert.deepEqual(offenders, [],
        'a README still carries a sentence PRD M3 DoD 6 retires (CRD 0002):\n  ' + offenders.join('\n  '));
});

// ---------------------------------------------------------------------------
// DoD 1 - the release path a reader has to know before running anything
// ---------------------------------------------------------------------------

test('README.md gives the release build as one command and names the artifact it writes', () => {
    const text = repoText(README_EN);

    assert.ok(text.includes(RELEASE_COMMAND),
        README_EN + ' never names the release command ' + JSON.stringify(RELEASE_COMMAND)
        + ' - a reader with a release signing setup has no way from this file to the `.app`');
    assert.ok(text.includes(ARTIFACT),
        README_EN + ' never names the package the release command writes ('
        + JSON.stringify(ARTIFACT) + '), so "where did it go" is answered by opening the output directory');
    assert.ok(text.includes(SIGNED_HAP),
        README_EN + ' never names the signed HAP the same run writes ('
        + JSON.stringify(SIGNED_HAP) + '); it is the file a phone installs and the one the device '
        + 'sections below install');
});

test('README.md says the `.app` cannot be sideloaded, and that the HAP it installs is the one that run left', () => {
    const text = repoText(README_EN);

    const refusal = unitsNaming(text, SIDELOAD_REFUSAL);
    assert.equal(refusal.length, 1,
        README_EN + ' names ' + JSON.stringify(SIDELOAD_REFUSAL) + ' in ' + refusal.length
        + ' unit(s); the refusal belongs in one place, next to the sentence that tells a reader what '
        + 'to do with the `.app` instead:\n  ' + JSON.stringify(refusal));
    assert.ok(/sideload/iu.test(refusal[0]),
        'the unit that names the refusal does not say the `.app` cannot be sideloaded: "'
        + refusal[0].slice(0, 200) + '"');
    assert.ok(refusal[0].includes('.app'),
        'the unit that names the refusal does not say which file is refused: "' + refusal[0].slice(0, 200) + '"');

    // The two files are not interchangeable. A reader who verifies on a phone has to know that the HAP
    // is the one that run left behind - otherwise "verified on the device" is a claim about a different
    // build. What the README may NOT claim, and build-app.mjs's own header is the reason, is that the
    // HAP is a proven product of that run: the command prints the directory's current signed HAP, and
    // no digest binds it to the package (qa/gaps.md G77). So both halves are asserted here - the file
    // pair is named in one unit, and the caveat with G77 is written down - because the honest sentence
    // is the one that has both.
    const bothFiles = unitsOf(text).filter(
        (unit) => unit.includes('.app') && unit.includes(SIGNED_HAP)
    );
    assert.equal(bothFiles.length, 1,
        README_EN + ' has ' + bothFiles.length + ' unit(s) naming the package and the signed HAP it '
        + 'wraps; a reader has to meet both files and learn which one a phone takes:\n  '
        + JSON.stringify(unitsOf(text).filter((unit) => unit.includes(SIGNED_HAP))));

    const ties = unitsOf(text).filter(
        (unit) => unit.includes(SIGNED_HAP) || unit.includes('that run') || unit.includes('same build')
    ).filter((unit) => /(?:that|same|one) (?:build|run)/iu.test(unit) && unit.includes('G77'));
    assert.ok(ties.length >= 1,
        README_EN + ' never ties the installed HAP to the run that wrote the package without '
        + 'over-claiming: expected a unit that says the HAP is the one that run left (or "the same '
        + 'build") AND names `qa/gaps.md` G77 as the reason nothing binds the two files by digest. '
        + 'Units about the HAP:\n  '
        + JSON.stringify(unitsOf(text).filter((unit) => /HAP/u.test(unit)).map((unit) => unit.slice(0, 180))));
});

test('README.md points at `docs/store/` and names the material that is in it', () => {
    const text = repoText(README_EN);
    const materials = ['listing.md', 'screenshots.md', 'signing.md', 'source-offer.md',
        'submission-checklist.md', 'privacy-policy.html'];

    assert.ok(text.includes('docs/store/'),
        README_EN + ' never names `docs/store/`, so nothing tells a reader where the AppGallery '
        + 'material lives (PRD M3 DoD 6: 材料在 `docs/store/`)');

    const unit = unitsOf(text).find((candidate) => candidate.includes('docs/store/')
        && materials.filter((name) => candidate.includes(name)).length >= 3);
    assert.ok(unit !== undefined,
        'no unit of ' + README_EN + ' names `docs/store/` and at least three of its files. Units that '
        + 'name the directory:\n  ' + JSON.stringify(unitsNaming(text, 'docs/store/'))
        + '\nthe files looked for: ' + JSON.stringify(materials));
});

// ---------------------------------------------------------------------------
// DoD 2 - the clean checkout's first step (C-04)
// ---------------------------------------------------------------------------

/**
 * The prerequisite sentence, in the shape both READMEs must carry it: the source-and-dependencies
 * command first, the release command second, and the condition that makes the order matter.
 *
 * ADR 0015's closing note is the reason it cannot be dropped: `build-app.mjs` refreshes the page
 * bundle but takes no upstream source and runs no `pnpm install`, so on a checkout that has neither
 * it fails at the bundle step. A reader who runs the release command first is told "run build-hap
 * first" by a build failure instead of by the file they are reading.
 */
function assertPrerequisite(relative) {
    const text = repoText(relative);
    const units = unitsOf(text).filter(
        (unit) => unit.includes(PREREQUISITE_COMMAND) && unit.includes(RELEASE_COMMAND)
    );
    assert.equal(units.length, 1,
        relative + ' has ' + units.length + ' unit(s) that name both '
        + JSON.stringify(PREREQUISITE_COMMAND) + ' and ' + JSON.stringify(RELEASE_COMMAND)
        + '. The clean-checkout order (C-04) has to be one thing to read, not two commands in '
        + 'separate sections:\n  ' + JSON.stringify(units));

    const unit = units[0];
    assert.ok(unit.indexOf(PREREQUISITE_COMMAND) < unit.indexOf(RELEASE_COMMAND),
        'in ' + relative + ' the release command is named before the command it depends on: "'
        + unit.slice(0, 240) + '"');
    assert.ok(unit.includes('node_modules'),
        'the unit in ' + relative + ' does not say what is missing that makes the first command '
        + 'necessary (`node_modules`): "' + unit.slice(0, 240) + '"');
    assert.ok(/(?:no |without |没有|缺少)/iu.test(unit),
        'the unit in ' + relative + ' does not say the first command is for a checkout that has no '
        + '`node_modules`: "' + unit.slice(0, 240) + '"');
}

test('both READMEs carry the clean-checkout prerequisite: `build-hap.mjs` first, then `build-app.mjs`', () => {
    assertPrerequisite(README_EN);
    assertPrerequisite(README_ZH);
});

// ---------------------------------------------------------------------------
// DoD 3 - the two READMEs say the same thing, in their own languages
// ---------------------------------------------------------------------------

/**
 * The values a reader copies out of a README and expects to be identical in the other one: commands,
 * the artifact, the HAP, the refusal code, the directory, the licence, the upstream tree, the one
 * shared address. A path that drifts between the two files is a path one of the two languages gets
 * wrong, and the reader has no way to tell which.
 */
const SHARED_LITERALS = [
    RELEASE_COMMAND,
    PREREQUISITE_COMMAND,
    ARTIFACT,
    SIGNED_HAP,
    SIDELOAD_REFUSAL,
    'docs/store/',
    'docs/store/source-offer.md',
    'submission-checklist.md',
    'AGPL-3.0',
    'Trilium-0.107.0',
    'node_modules'
];

test('README-zh.md says what README.md says: the same commands, paths, licence and address', () => {
    const en = repoText(README_EN);
    const zh = repoText(README_ZH);

    const missing = [];
    for (const literal of SHARED_LITERALS) {
        const lacks = [[README_EN, en], [README_ZH, zh]]
            .filter(([, text]) => !text.includes(literal))
            .map(([file]) => file);
        if (lacks.length > 0) {
            missing.push(JSON.stringify(literal) + ' is missing from ' + lacks.join(' and ')
                + (lacks.length === 1 ? ' (the other one carries it)' : ' (neither carries it)'));
        }
    }
    assert.deepEqual(missing, [],
        'the two READMEs do not carry the same values - one language would send a reader to a path '
        + 'the other does not name, or to nothing:\n  ' + missing.join('\n  '));

    // Same document, two languages: the sections have to line up one for one, or one file has grown a
    // part of the story the other never tells.
    const enHeadings = sectionsOf(en).map((section) => section.heading);
    const zhHeadings = sectionsOf(zh).map((section) => section.heading);
    assert.equal(zhHeadings.length, enHeadings.length,
        README_ZH + ' has ' + zhHeadings.length + ' `##` section(s), ' + README_EN + ' has '
        + enHeadings.length + ':\n  ' + README_EN + ': ' + JSON.stringify(enHeadings)
        + '\n  ' + README_ZH + ': ' + JSON.stringify(zhHeadings));
});

test('README.md is English and README-zh.md is Chinese', () => {
    const en = repoText(README_EN);
    const zh = repoText(README_ZH);

    // English file, with one exception that is a value rather than prose: the app's name. CRD 0005
    // settled one name for every system language, `Trilium 笔记`, so an English file has to carry those
    // Han characters to say what the app is called at all.
    const withoutNames = en.split(APP_NAME).join('').split(APP_META.appNameZh).join('');
    assert.equal(hasHan(withoutNames), false,
        README_EN + ' is the English file and has to stay English (PRD §6) outside the app\'s own '
        + 'name (' + JSON.stringify(APP_NAME) + '); the first Han characters are in: "'
        + (withoutNames.match(/.{0,40}[\u4E00-\u9FFF].{0,40}/u) ?? [''])[0] + '"');
    assert.ok(en.includes(APP_NAME),
        README_EN + ' never names the app: CRD 0005 gives it one name in every system language, '
        + JSON.stringify(APP_NAME) + ', and a README that does not print it leaves a reader with no '
        + 'way to recognise the app they installed');
    assert.ok(hasHan(zh),
        README_ZH + ' carries no Han character at all - a Chinese README that is not in Chinese is a '
        + 'copy of the English one under another name');
});

test('both READMEs state `AGPL-3.0` and where the upstream came from, and point at the one source offer', () => {
    for (const [relative, upstreamWord] of [[README_EN, 'upstream'], [README_ZH, '上游']]) {
        const text = repoText(relative);
        assert.ok(text.includes('AGPL-3.0'),
            relative + ' never states the licence as the SPDX identifier `AGPL-3.0` (PRD M3 DoD 7, '
            + 'ADR 0016 §5 - not a bare "AGPL")');

        // The README points at the offer document, not at the address itself: the address is written
        // down in exactly one place (`APP_META.agplSourceUrl`, ADR 0016 §5) and the offer is the one
        // document that publishes it, so a README that copied the URL would be a second definition of a
        // value that has one. What the README owes a reader is the licence, the origin, and the way to
        // the offer - and the offer carries the value (asserted two tests down).
        const licenceUnit = unitsOf(text).find(
            (unit) => unit.includes('AGPL-3.0') && unit.includes(SOURCE_OFFER)
        );
        assert.ok(licenceUnit !== undefined,
            'no unit of ' + relative + ' states the licence and points at the one source offer '
            + '(' + JSON.stringify(SOURCE_OFFER) + ') together; that document is where '
            + '`APP_META.agplSourceUrl` is published, so it is the one place a README may send a '
            + 'reader for the corresponding source. Units naming the licence:\n  '
            + JSON.stringify(unitsNaming(text, 'AGPL-3.0')));

        assert.ok(text.includes(upstreamWord),
            relative + ' never says where the app came from (no "' + upstreamWord + '"): PRD M3 DoD 7 '
            + 'asks both READMEs for the licence and the upstream origin');
        assert.ok(text.includes('Trilium-0.107.0'),
            relative + ' never names the upstream tree the build reads (`Trilium-0.107.0/`), so '
            + '"upstream" is a word without a place');
    }
});

// ---------------------------------------------------------------------------
// DoD 4 - the changelog
// ---------------------------------------------------------------------------

test('CHANGELOG.md opens with the `1.0.0` section and its header no longer says there is no store release', () => {
    const text = repoText(CHANGELOG);

    assert.equal(/no store release/iu.test(preambleOf(text)), false,
        CHANGELOG + '\'s header still says there is no store release; `1.0.0` is the release this job '
        + 'prepares. Header: "' + flattened(preambleOf(text)).slice(0, 240) + '"');

    const sections = sectionsOf(text);
    assert.ok(sections.length > 0, CHANGELOG + ' has no `##` section at all');
    assert.match(sections[0].heading, /^1\.0\.0\b/u,
        'the newest section is ' + JSON.stringify(sections[0].heading) + ', not `1.0.0`: the file is '
        + 'newest first, so the release this job prepares is the one at the top');

    const oneZero = sections[0];
    assert.ok(oneZero.body.includes(RELEASE_COMMAND),
        'the `1.0.0` section does not name the one release command ' + JSON.stringify(RELEASE_COMMAND)
        + ' - a user-visible change ("there is a release package now") with no way to produce it');
    assert.ok(oneZero.body.includes('.app'),
        'the `1.0.0` section never mentions the `.app`; the package is the release');

    // English file, with one exception that is a value rather than prose: the app's name, which is
    // `Trilium 笔记` in every system language (CRD 0005) and therefore has to be quotable here.
    const prose = text.split(APP_NAME).join('').split(APP_META.appNameZh).join('');
    assert.equal(hasHan(prose), false,
        CHANGELOG + ' is an English file (PRD §6) and carries Han characters outside the app\'s own '
        + 'name (' + JSON.stringify(APP_NAME) + '): "'
        + (prose.match(/.{0,40}[\u4E00-\u9FFF].{0,40}/u) ?? [''])[0] + '"');
    assert.ok(oneZero.body.includes(APP_NAME),
        'the `1.0.0` section never names the app (' + JSON.stringify(APP_NAME) + '): CRD 0005 settled '
        + 'one name for every system language, and a changelog that does not print it leaves the reader '
        + 'guessing which app the release is');
});

// ---------------------------------------------------------------------------
// DoD 5 - the offer of the corresponding source
// ---------------------------------------------------------------------------

test('`docs/store/source-offer.md` exists and offers the address that is `APP_META.agplSourceUrl` itself', () => {
    assert.equal(typeof APP_META.agplSourceUrl, 'string', '`APP_META.agplSourceUrl` is a string');
    assert.ok(APP_META.agplSourceUrl.length > 0, 'an empty address is not an offer of anything');
    assert.notEqual(APP_META.agplSourceUrl, UPSTREAM_REPOSITORY,
        '`APP_META.agplSourceUrl` is upstream\'s repository: that address is the UNMODIFIED project, '
        + 'and what AGPL-3.0 entitles a user of this build to is THIS build\'s source (ADR 0016 §5)');
    assert.ok(existsSync(repoPath(SOURCE_OFFER)),
        SOURCE_OFFER + ' does not exist - PRD M3 DoD 7 puts the source offer in a document of its own, '
        + 'and the About page points at it by this exact path');

    const offer = repoText(SOURCE_OFFER);
    const addresses = linesEqualTo(offer, APP_META.agplSourceUrl);
    assert.ok(addresses.length >= 1,
        SOURCE_OFFER + ' never gives ' + JSON.stringify(APP_META.agplSourceUrl) + ' as a value of its '
        + 'own. The offer and the app have to carry the SAME string (ADR 0016 §5) - the day the public '
        + 'location is decided, one edit changes both. Lines in the file:\n  '
        + JSON.stringify(offer.split('\n').map((line) => line.trim()).filter((line) => line !== '').slice(0, 40)));
    assert.equal(offer.includes(UPSTREAM_REPOSITORY), false,
        SOURCE_OFFER + ' carries ' + UPSTREAM_REPOSITORY + ' somewhere: that is the unmodified '
        + 'upstream project, and an offer that points there offers the wrong source with the right '
        + 'words around it');
});

test('`docs/store/source-offer.md` says how to obtain the modified source, in whichever state the address is in', () => {
    const offer = repoText(SOURCE_OFFER);
    const text = flattened(offer);

    // Two states, and the offer has to say which one it is in. While the public location is open the
    // task row pins one sentence saying so; once `APP_META.agplSourceUrl` is an absolute URL the address
    // is published, and the same sentence becomes a false statement a reader cannot check against the
    // app. Which state it is in is read from the value, never assumed here - `qa/store-ready/T-11/
    // case-03-agpl-address-one-state.test.mjs` owns the full cross-document state machine; this case
    // owns only that the offer does not lie about its own state.
    const blocker = '地址待填，见 submission-checklist.md 的阻塞项';
    const published = /^https?:\/\/\S+$/u.test(APP_META.agplSourceUrl);
    if (published) {
        assert.equal(text.includes(blocker), false,
            SOURCE_OFFER + ' still says the address is undecided (' + JSON.stringify(blocker) + ') while '
            + '`APP_META.agplSourceUrl` is already the public URL ' + JSON.stringify(APP_META.agplSourceUrl)
            + ': the app prints an address and the offer beside it says there is none');
    } else {
        assert.ok(text.includes(blocker),
            SOURCE_OFFER + ' does not say the address is undecided, in the words the task row pins: '
            + JSON.stringify(blocker) + '. Today\'s value is ' + JSON.stringify(APP_META.agplSourceUrl)
            + ', a path rather than an address a user can reach, and a silence about that reads as an '
            + 'address that exists. The offer says:\n  ' + JSON.stringify(text.slice(0, 400)));
    }

    // "How to obtain" is not "here is a URL": what has to be obtainable is the MODIFIED source, so the
    // local changes have to be named. Without them, a reader clones upstream and gets a different app.
    for (const [path, what] of [
        ['compatibility/', 'the overlay, the build and the anchors this app adds'],
        ['entry/', 'the HarmonyOS host module'],
        ['git clone', 'the command that gets a copy of the source']
    ]) {
        assert.ok(offer.includes(path),
            SOURCE_OFFER + ' never names ' + JSON.stringify(path) + ' (' + what + '), so what it '
            + 'offers is not the source of THIS build');
    }

    assert.ok(offer.includes('AGPL-3.0'),
        SOURCE_OFFER + ' never states the licence the offer is made under (`AGPL-3.0`)');
    // One name, every system language (CRD 0005). The offer used to give a per-language pair; a reader
    // of the offer has to be told which app the source belongs to, and there is exactly one answer.
    assert.ok(offer.includes(APP_NAME),
        SOURCE_OFFER + ' never names the app the offer is about (' + JSON.stringify(APP_NAME) + ')');
    assert.equal(/Trilium Notes/u.test(offer), false,
        SOURCE_OFFER + ' still names the app "Trilium Notes": CRD 0005 retired that English display '
        + 'name, so the offer would be offering the source of an app that no longer exists by that name');
});
