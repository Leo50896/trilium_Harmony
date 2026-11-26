// T-11 DoD 5 / T-12 DoD 3 — the AGPL source address sits in exactly ONE of the two states the task
// rows allow, and every document that carries it says the same string and the same state.
//
// Traceability. `docs/tasks/tasks.md` v20 (docs home, outside the repository):
//
//   T-11 DoD 5 — "`docs/store/source-offer.md` 写明对应源码怎么拿，地址与 `APP_META.agplSourceUrl`
//   **是同一个字符串**、且**不是** `https://github.com/TriliumNext/Trilium`；未定时写「地址待填，见
//   `submission-checklist.md` 的阻塞项」（该清单由 `T-12` 建）。"
//
//   T-12 DoD 3 — "**阻塞项**四项：AGPL 地址已填（且不是上游地址）、名称可用性已查、发布证书已就位、
//   隐私政策已发布到公开地址。"
//
// Two states, and only two. Either the public location is decided — `APP_META.agplSourceUrl` is an
// `http(s)` URL, the offer publishes that same URL, and the checklist's AGPL blocker is a fact that
// has been met — or it is not decided: the value is this document's own path
// (`docs/store/source-offer.md`), the offer says so in the words the row pins, and the checklist lists
// the AGPL address as an item still open. A third shape has no meaning: a made-up domain is not an
// offer, upstream's repository is the wrong source, and a path is not a public address.
//
// What this case adds to the two `case-01`s it sits beside, because a QA case that repeats another
// case's assertion costs a round and proves nothing. `qa/store-ready/T-11/case-01-reader-docs.test.mjs`
// asserts the value is *present* in the offer and that the offer carries the pinned "undecided"
// sentence; `qa/store-ready/T-12/case-01-checklist-and-consistency.test.mjs` asserts each of the four
// values appears in one definition and that the four blockers are unticked. Neither of them can fail
// when the *state* moves: if the URL is filled in tomorrow and the offer keeps saying "地址待填", both
// `case-01`s stay green (the old string is still in the file, the boxes are still unticked) while the
// two documents now tell a reader two different things. This case judges exactly that axis — which
// state the address is in, whether every carrier is in it, and whether the carriers agree byte equal.
// The About page's own rendering of `APP_META.agplSourceUrl` is T-07's (`case-01` item 4,
// `case-05`), so it is not re-run here; what is checked here is the licence paragraph of the privacy
// text (`60-about-privacy.js`), which is the fourth place the same string is written down, and the
// static page generated from it.
//
// The four carriers, and why they are these four. `APP_META.agplSourceUrl` is the one definition
// (ADR 0016 §5); the offer is the document a reviewer opens; the checklist's AGPL blocker is what an
// operator acts on the morning of the submission; and the privacy policy's "第三方与开源许可"
// paragraph states the same thing where AGC will link it, with `docs/store/privacy-policy.html`
// rendered from that source by `build-store-docs.mjs`. A stale generated page is the fifth failure
// mode this case catches, because the page has to carry the value too.
//
// On the checkbox: T-12 pins four blockers and none of them may be ticked from inside this repository
// today, because all four need the owner. That is a statement about the undecided state. Once the
// public address is a real URL, "AGPL 地址已填" is no longer an open item, and a document that keeps
// it unticked is a document telling the operator to fill in what is already filled — the two carriers
// disagree about the state. So the box is read as one more place the state is written down: unticked
// while undecided, ticked once the value is a URL.
//
// The red runs this case was shown with, and how to repeat them. `T11_ROOT` repoints the case at a
// copy of the five files it reads, so a copy can be broken without the working tree being touched.
// Each copy went into its own `fs.mkdtempSync` folder and was deleted afterwards; the repository was
// not written to at all. Five copies, five outcomes, and every assertion below failed in at least one:
//
//   A. `agplSourceUrl` set to `https://github.com/TriliumNext/Trilium`, everything else left as it is
//      (the offer still undecided) → 4/4 red, the first naming upstream's repository;
//   B. a URL filled into all five files but the checklist's AGPL box left unticked → only the
//      checklist test red: the two documents disagree about which state the address is in;
//   C. the same URL with the box ticked too → green, so the state machine is symmetric and this is
//      not a case that only knows how to say "state ②";
//   D. the URL everywhere but the generated page not regenerated → the page assertion red: a stale
//      `privacy-policy.html` is exactly what a hand-edited proposal to AGC looks like;
//   E. the URL in every carrier except the offer → the offer test red: a document that still says
//      "地址待填" beside an app that already prints the URL.
//
// Reproducing A by hand is one edit inside a copy: change the value, then
// `T11_ROOT=<copy> node qa/store-ready/T-11/case-03-agpl-address-one-state.test.mjs`.
//
// What this case cannot judge: whether that URL resolves, and whether the public address is the owner's
// to publish — no repository fact answers either (qa/gaps.md G42, M3-E5). It also cannot judge whether
// an address is *good*; it can only judge that one address exists, is not upstream's, and is written
// down identically everywhere it is claimed.
//
// No build, no device, no network (qa/gaps.md G1/G6). Nothing is written.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));

/**
 * The tree this case reads. `T11_ROOT` repoints it at a copy — see the header for the red run.
 *
 * The whole claim is about files, and a file's text is read here rather than imported for the two
 * documents; the two overlay modules are imported from the same root so that a copy's edited
 * `agplSourceUrl` is the value under test.
 */
const root = process.env.T11_ROOT ? resolve(process.env.T11_ROOT) : resolve(here, '..', '..', '..');

const SOURCE_OFFER = 'docs/store/source-offer.md';
const CHECKLIST = 'docs/store/submission-checklist.md';
const PRIVACY_HTML = 'docs/store/privacy-policy.html';
const META = 'compatibility/overlay/standalone/60-about-meta.js';
const PRIVACY_SOURCE = 'compatibility/overlay/standalone/60-about-privacy.js';

/** Upstream's own repository: the unmodified project, and never this build's corresponding source. */
const UPSTREAM_REPOSITORY = 'https://github.com/TriliumNext/Trilium';
/** Upstream's older home, credited by the READMEs as the origin — also not this build's source. */
const UPSTREAM_CREDIT = 'github.com/zadam/trilium';

/**
 * The undecided sentence the task row pins, in the flattened form it is compared in: the file writes
 * `submission-checklist.md` inside backticks, and a phrase spread over a line break is still one
 * phrase. Nothing else in either document is held to this wording.
 */
const UNDECIDED_SENTENCE = '地址待填，见 submission-checklist.md 的阻塞项';

/** The one path that means "undecided": the offer document itself, which is not a public address. */
const UNDECIDED_VALUE = SOURCE_OFFER;

/**
 * The shapes a public address is written in, and the shapes that only look like one. A made-up domain
 * is list HLD X4 forbids by name: the page would show a URL that resolves to nothing, which is worse
 * than a path a reader can at least follow inside the repository.
 */
const PUBLISHED_SHAPE = /^https?:\/\/[^\s]+$/u;
const PLACEHOLDER_MARKERS = [
    'example.com',
    'example.org',
    'example.net',
    'your-domain',
    'yourdomain',
    'placeholder',
    'changeme',
    'todo',
    'tbd',
    'xxx',
    'localhost',
    '127.0.0.1',
    '0.0.0.0',
    '待填',
    '待定',
    '…',
    '<',
    '>'
];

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

/** Every line of `markdown` whose text, backticks removed and whitespace trimmed, is exactly `value`. */
function linesEqualTo(markdown, value) {
    return markdown
        .split('\n')
        .map((line) => line.replace(/`/gu, '').trim())
        .filter((line) => line === value);
}

/** Collapsed, backtick-free text — so a phrase written across a line break is still one phrase. */
function flattened(markdown) {
    return markdown.replace(/`/gu, '').replace(/\s+/gu, ' ').trim();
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

/** The first line of `text` that carries `needle`, as `file:line`, or `file:0` when it is absent. */
function where(relative, text, needle) {
    const at = text.indexOf(needle);
    return relative + ':' + (at < 0 ? 0 : text.slice(0, at).split('\n').length);
}

/** A readable window around `at`, for a message that has to stay one screen wide. */
function excerpt(text, at, length = 140) {
    const from = Math.max(0, at - Math.floor(length / 4));
    return text.slice(from, from + length).replace(/\s+/gu, ' ').trim();
}

// ---------------------------------------------------------------------------
// The one definition, and which of the two states it is in
// ---------------------------------------------------------------------------

const { APP_META } = await import(pathToFileURL(repoPath(META)).href);
const { PRIVACY_SECTIONS } = await import(pathToFileURL(repoPath(PRIVACY_SOURCE)).href);

/** What `APP_META.agplSourceUrl` says — the value every other carrier is judged against. */
const ADDRESS = APP_META.agplSourceUrl;

/**
 * Which of the two allowed states `value` is in, or `invalid` when it is in neither.
 *
 * `undecided` is not "anything that is not a URL": it is this document's own path, exactly, because
 * that is what the About page prints while the public location is open, and a reader who copies it
 * gets a file inside the repository rather than an address that resolves to nothing.
 */
function stateOf(value) {
    if (typeof value !== 'string' || value.trim() === '') {
        return { state: 'invalid', why: 'it is ' + (typeof value === 'string' ? 'empty' : 'not a string') };
    }
    if (value === UNDECIDED_VALUE) return { state: 'undecided', why: 'it is the offer document\'s own path' };
    if (PUBLISHED_SHAPE.test(value)) return { state: 'published', why: 'it is an absolute http(s) URL' };
    return {
        state: 'invalid',
        why: 'it is neither an http(s) URL nor the offer document\'s path (' + JSON.stringify(value) + ')'
    };
}

const STATE = stateOf(ADDRESS);
const isPublished = STATE.state === 'published';

/** How a failure message names the state it expected, and the one it found. */
function stateLabel(state) {
    if (state === 'published') return 'state ①: the public address is filled in';
    if (state === 'undecided') return 'state ②: the public address is not decided yet';
    return 'neither of the two allowed states';
}

function stateSummary() {
    return 'state: ' + STATE.state + ' (' + STATE.why + '), value: ' + JSON.stringify(ADDRESS);
}

// ---------------------------------------------------------------------------
// The other three carriers
// ---------------------------------------------------------------------------

const offer = repoText(SOURCE_OFFER);
const checklist = repoText(CHECKLIST);
const privacyHtml = repoText(PRIVACY_HTML);

/**
 * The licence section of the in-app privacy text, taken from the module the page renders rather than
 * from a copy of its words. Matched by id or by heading, so renaming one does not make the case red
 * for a reason that is not about the address.
 */
function licenceSectionOfPrivacyText() {
    const sections = Array.isArray(PRIVACY_SECTIONS) ? PRIVACY_SECTIONS : [];
    const found = sections.filter((section) => section !== null && typeof section === 'object'
        && (section.id === 'licence' || /许可/u.test(String(section.heading ?? ''))));
    assert.equal(found.length, 1,
        PRIVACY_SOURCE + ' has ' + found.length + ' section(s) about licences (by id `licence` or a '
        + 'heading naming 许可); the licence paragraph is the fourth place the source address is '
        + 'written down, and a page without it offers the licence and hides the source. Section ids: '
        + JSON.stringify(sections.map((section) => section?.id ?? null)));
    const paragraphs = Array.isArray(found[0].paragraphs) ? found[0].paragraphs : [];
    assert.ok(paragraphs.length > 0,
        PRIVACY_SOURCE + '\'s licence section has no paragraphs, so it cannot state where the source is');
    return { heading: String(found[0].heading ?? ''), text: paragraphs.join('\n') };
}

/**
 * The same licence section, out of the generated page: from the `<h2>` whose text names 许可 to the
 * next `<h2>`, tags stripped. The page is generated from the module above, so a paragraph that changed
 * in one place and not the other is caught here rather than by a reviewer on the morning of a
 * submission.
 */
function licenceSectionOfPage() {
    const headings = [...privacyHtml.matchAll(/<h2\b[^>]*>([\s\S]*?)<\/h2>/gu)];
    const strip = (html) => html.replace(/<[^>]*>/gu, ' ');
    const index = headings.findIndex((heading) => /许可/u.test(strip(heading[1])));
    assert.notEqual(index, -1,
        PRIVACY_HTML + ' has no section about licences (no `<h2>` naming 许可). The published page and '
        + 'the page inside the app are one text rendered twice; headings found: '
        + JSON.stringify(headings.map((heading) => strip(heading[1]).trim())));
    const from = headings[index].index;
    const to = index + 1 < headings.length ? headings[index + 1].index : privacyHtml.length;
    return { heading: strip(headings[index][1]).trim(), text: strip(privacyHtml.slice(from, to)) };
}

/** The checklist's AGPL blocking item: `{ ticked, text }`, the one item whose subject is the address. */
function agplBlocker() {
    const section = sectionsOf(checklist).find((candidate) => /阻塞项/u.test(candidate.heading));
    assert.ok(section !== undefined,
        CHECKLIST + ' has no `## ` section headed 阻塞项, so the blocker this case reads does not '
        + 'exist. Sections: ' + JSON.stringify(sectionsOf(checklist).map((s) => s.heading)));

    const items = section.body.split('\n')
        .map((line) => /^\s*[-*]\s+\[( |x|X)\]\s+(.*)$/u.exec(line))
        .filter((match) => match !== null);
    const aboutAddress = items.filter((match) => /AGPL/iu.test(match[2]) && /地址/u.test(match[2]));

    assert.equal(aboutAddress.length, 1,
        'the 阻塞项 list has ' + aboutAddress.length + ' item(s) about the AGPL address; T-12 DoD 3 '
        + 'pins one ("AGPL 地址已填（且不是上游地址）"). Items: '
        + JSON.stringify(items.map((match) => match[2].trim().slice(0, 120))));
    return { ticked: aboutAddress[0][1] !== ' ', text: aboutAddress[0][2].trim() };
}

// ---------------------------------------------------------------------------
// 1. One of the two states, and never upstream's repository
// ---------------------------------------------------------------------------

test('`APP_META.agplSourceUrl` is in exactly one of the two allowed states, and never upstream\'s repository', () => {
    assert.notEqual(STATE.state, 'invalid',
        '`APP_META.agplSourceUrl` (' + META + ') is in neither allowed state: ' + STATE.why + '. The '
        + 'two shapes the task rows allow are an absolute `http(s)` URL (the public location is '
        + 'decided) or this offer document\'s path `' + UNDECIDED_VALUE + '` (it is not). Anything else '
        + 'is either a made-up address, which the page would print as a promise nobody can keep (HLD '
        + 'X4), or a path to something that is not this offer');

    assert.notEqual(ADDRESS, UPSTREAM_REPOSITORY,
        '`APP_META.agplSourceUrl` is upstream\'s repository (' + UPSTREAM_REPOSITORY + '). That address '
        + 'holds the UNMODIFIED project; AGPL-3.0 entitles a user of this build to the source of THIS '
        + 'build, and the About page would send every reader to the wrong tree (ADR 0016 §5)');
    assert.equal(ADDRESS.toLowerCase().includes(UPSTREAM_CREDIT.toLowerCase()), false,
        '`APP_META.agplSourceUrl` points into upstream\'s own repository (' + UPSTREAM_CREDIT + '): the '
        + 'same error as upstream\'s main repository, in the other spelling');

    if (isPublished) {
        const marker = PLACEHOLDER_MARKERS.find(
            (candidate) => ADDRESS.toLowerCase().includes(candidate.toLowerCase())
        );
        assert.equal(marker, undefined,
            '`APP_META.agplSourceUrl` is a URL but still carries the placeholder marker '
            + JSON.stringify(marker) + ': ' + JSON.stringify(ADDRESS) + '. A domain invented to fill '
            + 'the field resolves to nothing, and the page tells the reviewer it resolves — PRD R4 '
            + 'leaves the location open, and HLD X4 forbids closing it with a guess');
    }
});

// ---------------------------------------------------------------------------
// 2. The offer document publishes that value and the same state
// ---------------------------------------------------------------------------

test('`docs/store/source-offer.md` publishes `APP_META.agplSourceUrl` itself, and says the same state', () => {
    const published = linesEqualTo(offer, ADDRESS);
    assert.ok(published.length >= 1,
        SOURCE_OFFER + ' never gives ' + JSON.stringify(ADDRESS) + ' as a value of its own, so the '
        + 'offer and the page carry two different answers to one question (T-11 DoD 5: "地址与 '
        + '`APP_META.agplSourceUrl` 是同一个字符串"). ' + stateSummary() + '. Lines in the file:\n  '
        + JSON.stringify(offer.split('\n').map((line) => line.trim()).filter((line) => line !== '').slice(0, 24)));

    const text = flattened(offer);
    const saysUndecided = text.includes(UNDECIDED_SENTENCE);

    if (isPublished) {
        assert.equal(saysUndecided, false,
            SOURCE_OFFER + ' still says ' + JSON.stringify(UNDECIDED_SENTENCE) + ' while '
            + '`APP_META.agplSourceUrl` is already the public URL ' + JSON.stringify(ADDRESS) + '. '
            + 'The app would print that URL from the same build that ships this document — one of the '
            + 'two is out of date, and a reader cannot tell which. ' + stateSummary());
    } else {
        assert.ok(saysUndecided,
            SOURCE_OFFER + ' does not say the address is undecided, in the words T-11 DoD 5 pins: '
            + JSON.stringify(UNDECIDED_SENTENCE) + '. Today the value is a path inside the repository, '
            + 'and a silence about that reads as an address that resolves. ' + stateSummary());
    }

    assert.equal(offer.includes(UPSTREAM_REPOSITORY), false,
        SOURCE_OFFER + ' carries ' + UPSTREAM_REPOSITORY + ' at ' + where(SOURCE_OFFER, offer,
            UPSTREAM_REPOSITORY) + ': that is the unmodified upstream project, and an offer that points '
        + 'there offers the wrong source with the right words around it (ADR 0016 §5)');
});

// ---------------------------------------------------------------------------
// 3. The checklist's AGPL blocker carries the value and the same state
// ---------------------------------------------------------------------------

test('the checklist\'s AGPL blocker carries the same value, and its checkbox is in the state the value is in', () => {
    const blocker = agplBlocker();

    assert.ok(blocker.text.includes(ADDRESS),
        CHECKLIST + '\'s AGPL blocker never names ' + JSON.stringify(ADDRESS) + ' — the value '
        + '`APP_META.agplSourceUrl` actually holds. ' + stateSummary() + '. The item says: "'
        + blocker.text.slice(0, 240) + '"');

    if (isPublished) {
        assert.equal(blocker.ticked, true,
            CHECKLIST + '\'s AGPL blocker is still UNTICKED while `APP_META.agplSourceUrl` is the '
            + 'public URL ' + JSON.stringify(ADDRESS) + '. "AGPL 地址已填" is a statement about the '
            + 'value the app ships; the app ships a filled address and the runbook tells the operator to '
            + 'go and fill it. The two documents disagree about which state the address is in. '
            + stateSummary());
    } else {
        assert.equal(blocker.ticked, false,
            CHECKLIST + '\'s AGPL blocker is ticked while `APP_META.agplSourceUrl` is still '
            + JSON.stringify(ADDRESS) + ', a path inside this repository rather than an address a user '
            + 'or a reviewer can open. A ticked box says the material is ready to submit (T-12 DoD 3, '
            + 'PRD R4). ' + stateSummary());
    }

    assert.equal(blocker.text.includes(UPSTREAM_REPOSITORY), false,
        CHECKLIST + '\'s AGPL blocker offers ' + UPSTREAM_REPOSITORY + ': the blocker exists so the '
        + 'operator does NOT submit upstream\'s repository as the source of this build, and a blocker '
        + 'that hands them that address is worse than no blocker');
});

// ---------------------------------------------------------------------------
// 4. The licence paragraph of the in-app privacy text, and the page generated from it
// ---------------------------------------------------------------------------

test('the licence paragraph of the in-app privacy text, and the page generated from it, carry the same string', () => {
    const inApp = licenceSectionOfPrivacyText();
    const page = licenceSectionOfPage();

    // The paragraph inside the app (60-about-privacy.js renders it, T-07 puts it on the About page).
    assert.ok(inApp.text.includes(ADDRESS),
        PRIVACY_SOURCE + '\'s licence section never gives ' + JSON.stringify(ADDRESS) + ', the value '
        + '`APP_META.agplSourceUrl` holds. The site of the licence is the site of the source offer, so a '
        + 'page that names one and prints another is two answers to one question (T-11 DoD 5, PRD '
        + 'MH10). ' + stateSummary() + '. The paragraph says:\n  "'
        + inApp.text.slice(0, 320) + '"');

    // The published page, generated from that module. A page that was not regenerated after the
    // paragraph changed still says the old thing, and it is the copy AGC points at.
    assert.ok(page.text.includes(ADDRESS),
        PRIVACY_HTML + '\'s "第三方与开源许可" section never gives ' + JSON.stringify(ADDRESS) + ', the '
        + 'value the app prints. The page is rendered from ' + PRIVACY_SOURCE + ' by '
        + '`node compatibility/build/build-store-docs.mjs`, so either the paragraph changed and the '
        + 'page was not regenerated, or the page was edited by hand. ' + stateSummary()
        + '. The section says:\n  "' + page.text.replace(/\s+/gu, ' ').trim().slice(0, 320) + '"');

    // And the same never-upstream rule where the reader of the policy meets it. The licence paragraph
    // is where a reviewer checks the offer of source, so upstream's address there is the exact error
    // the whole state machine exists to prevent.
    for (const [where_, text] of [[PRIVACY_SOURCE, inApp.text], [PRIVACY_HTML, page.text]]) {
        assert.equal(text.includes(UPSTREAM_REPOSITORY), false,
            where_ + '\'s licence section carries ' + UPSTREAM_REPOSITORY + ': that is the unmodified '
            + 'project, not the source of this build (ADR 0016 §5)');
    }
});
