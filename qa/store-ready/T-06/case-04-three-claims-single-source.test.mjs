// T-06 DoD 4,5,6,7 — three meanings as three paragraphs at known positions, a name the injector takes, one source, and a commit that packed nothing
//
// T-06 DoD 4: the policy body states three meanings, each as a paragraph OF ITS OWN, asserted BY PARAGRAPH
// POSITION — ① no personal information is collected, ② `ohos.permission.INTERNET` is used only for the
// user's own server, ③ the app is a modified Trilium under AGPL-3.0 and where the corresponding source
// is obtained. T-06 DoD 5: the overlay file's name matches `/^\d+-[^/]*\.js$/`, or the injector never
// puts it in the page. T-06 DoD 6: the third place is not a third FILE — the store form copies this
// HTML — so the repository holds exactly one source of the body text. T-06 DoD 7: this task rebuilds
// nothing, so the packed-content manifest did not change in its commit; if it did, that was a concurrent
// build and must be reported, not absorbed.
//
// WHY EACH OF THE FOUR IS MEASURED THE WAY IT IS
//
//   * DoD 4 is about a DOCUMENT SHAPE, not about a phrase. "The words `不收集个人信息` appear somewhere in
//     the page" is satisfied by one long run-on paragraph that also swallows the permission sentence and
//     the licence sentence — and that page is a different promise: a reader cannot point at the line that
//     answers "do you collect anything?". So the three meanings are located as PARAGRAPHS, the location
//     is PINNED (which section, which paragraph inside it), the three pins must be three different
//     paragraphs, and no pinned paragraph may carry another claim's own token. That last clause is the
//     one that catches a merge directly: merge ① into ② and the paragraph at ②'s pin now says both.
//     A meaning sitting in an `<h2>` or the `<h1>` is refused too — a heading is not a paragraph.
//   * Both sides are measured: the committed page (`docs/store/privacy-policy.html`, a `<p>` that is not
//     an `<h2>`) and the one source module (`compatibility/overlay/standalone/60-about-privacy.js`). The
//     page is what AGC publishes; the module is what the app renders. Each is parsed by this case's OWN
//     scanner — a small state machine for the module's string literals, a tag scan for the page — and the
//     same checker runs on both, so "three paragraphs" has to be true of both, not of whichever one the
//     engineer happened to look at. Neither `renderPrivacyHtml()` nor the module is imported: what is
//     checked is the bytes on disk, and an import would also stop this file from being a check of a file.
//   * DoD 5's pattern is the ROW'S pattern, copied literally (`/^\d+-[^/]*\.js$/`), and the case first
//     proves the pattern is alive by feeding it names it must take and names it must refuse. A pattern
//     with a typo in it refuses everything, and "the name matches" would then be green while the injector
//     drops the file. Which file to test is not hard-coded: the case finds the file that exports
//     `PRIVACY_SECTIONS`, because a rename is exactly the mutation being guarded against.
//   * DoD 6 is measured against what git TRACKS. "A third copy exists" means a third copy is in the
//     repository, which is what a commit carries. Reading tracked files also keeps this case honest while
//     the round is in flight: untracked case files of other tasks quote the policy text to compare against
//     it, and a scan of the working directory would red on them for no reason. `qa/` is excluded as well,
//     for the same reason — a case that quotes a sentence to check it is a check, not a source — and that
//     exclusion is stated here rather than left implicit, because it is the one place this case could
//     miss something.
//   * DoD 7 is measured on the commit itself, not on today's manifest. `packed-files` moves by design in
//     this milestone (T-04 removed 4 files, T-07 added 4), so any literal count is wrong at some other
//     moment; what must hold forever is that T-06's own commit left
//     `compatibility/dist-manifest.sha256` at the parent's blob. The commit is identified by the file it
//     created, not by its subject alone: five landed commits in this branch carry `(crew T-06)` from an
//     earlier job, so the subject is ambiguous and the subject is then required as a second condition.
//
// `QA_REPO_ROOT` exists for exactly one purpose: pointing this case at a throwaway tree so the "this case
// can go red" proof is run without writing in the repository. Unset — which is how the suite runs it — the
// root is always the real tree, resolved from this file's own location, and the override weakens nothing:
// every assertion reads whatever root it is given.
//
// Read-only: file reads, directory listings and three `git` reads (`log`, `rev-parse`, `show`). No build,
// no generator run, no device, no network, nothing written, no temporary folder of its own.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
/** The repository root this file sits in: `qa/store-ready/T-06/` -> three levels up. */
const repoRoot = resolve(here, '..', '..', '..');

/** True only when a red run points this case at a throwaway tree. */
const overridden = (process.env.QA_REPO_ROOT ?? '') !== '';
const root = overridden ? resolve(process.env.QA_REPO_ROOT) : repoRoot;

/** The published page and the one source, as the row's file list and ADR 0017 name them. */
const HTML_RELATIVE = 'docs/store/privacy-policy.html';
const OVERLAY_DIR_RELATIVE = 'compatibility/overlay/standalone';
const SOURCE_BASENAME = '60-about-privacy.js';
const SOURCE_RELATIVE = OVERLAY_DIR_RELATIVE + '/' + SOURCE_BASENAME;

/** The packed-content fingerprint DoD 7 is about. */
const MANIFEST_RELATIVE = 'compatibility/dist-manifest.sha256';

/** DoD 5's rule, verbatim from the row. Not rewritten, not loosened. */
const OVERLAY_NAME_PATTERN = /^\d+-[^/]*\.js$/;

const htmlPath = join(root, ...HTML_RELATIVE.split('/'));
const overlayDir = join(root, ...OVERLAY_DIR_RELATIVE.split('/'));

function git(args) {
    return spawnSync('git', args, { cwd: root, encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 });
}

function mustGit(args, what) {
    const child = git(args);
    const detail = child.error !== undefined
        ? 'git could not be started: ' + String(child.error)
        : 'git ' + args.join(' ') + ' exited ' + child.status + ': ' + String(child.stderr ?? '').trim();
    assert.equal(child.status, 0, 'could not ' + what + ' in ' + root + ' — ' + detail);
    return String(child.stdout ?? '');
}

// ---------------------------------------------------------------------------
// the text normalisation both sides go through, and the three claims
// ---------------------------------------------------------------------------

/**
 * ADR 0017 rules 2–5, as this case reads them: decode entities, unify newlines, collapse runs of
 * whitespace, trim. Applied to both the page and the module so the two sides are compared as text
 * rather than as source code.
 */
function normalize(text) {
    return String(text)
        .replace(/&nbsp;/gi, ' ')
        .replace(/&lt;/gi, '<')
        .replace(/&gt;/gi, '>')
        .replace(/&quot;/gi, '"')
        .replace(/&apos;/gi, "'")
        .replace(/&amp;/gi, '&')
        .replace(/&#x([0-9a-f]+);/gi, (_, hex) => String.fromCodePoint(parseInt(hex, 16)))
        .replace(/&#(\d+);/g, (_, dec) => String.fromCodePoint(Number(dec)))
        .replace(/\r\n?/g, '\n')
        .replace(/\s+/g, ' ')
        .trim();
}

/**
 * The three meanings, each with the position this task pins it to.
 *
 * `matches` asks whether a paragraph STATES the meaning — not whether the sentence the module happens to
 * carry today is reproduced. Wording is a copywriting job (ADR 0017: "改一个字是文案工作，改一条意思是
 * 范围变更"), so a re-phrased paragraph that still says the thing must stay green; what must not stay
 * green is a paragraph that stops saying it, or starts saying two of them.
 *
 * `exclusiveToken` is the one string that tells this claim's paragraph apart from the other two, used to
 * refuse a paragraph that carries two meanings. It is an identifier, not wording: `ohos.permission.INTERNET`
 * identifies the permission paragraph, and the fact that the same name also appears in
 * `entry/src/main/module.json5` is the permission being declared, not a copy of the policy. That is why the
 * "third copy" scan in DoD 6 does NOT count these tokens — it takes a run of the paragraph's own words,
 * cut from the paragraph at run time, so a re-worded paragraph keeps its probe and a copied one is found.
 */
const CLAIMS = [
    {
        id: 'C1',
        means: 'no personal information is collected',
        section: 'data',
        paragraph: 0,
        exclusiveToken: '不收集个人信息',
        matches: (text) => /不收集个人信息|不收集任何个人信息|没有收集个人信息/.test(text),
    },
    {
        id: 'C2',
        means: '`ohos.permission.INTERNET` is used only for the server the user fills in',
        section: 'permission',
        paragraph: 1,
        exclusiveToken: 'ohos.permission.INTERNET',
        matches: (text) => /ohos\.permission\.INTERNET/i.test(text)
            && /(只|仅)(用于|为|是)/.test(text)
            && /同步服务器/.test(text)
            && /(你|用户)(自己)?(填写|填|提供)/.test(text),
    },
    {
        id: 'C3',
        means: 'a modified Trilium under AGPL-3.0, and where the corresponding source is obtained',
        section: 'licence',
        paragraph: 0,
        exclusiveToken: 'AGPL-3.0',
        // Both ideas, and only both: the licence, and a way to OBTAIN the corresponding source. The way
        // may be written as the public URL (today's form, the user decided the address on 2026-11-27) or
        // as the `source-offer.md` path (the form while the address was still open) — the dated
        // correction under T-06 DoD ③ says either satisfies this meaning and that the assertion must not
        // pin one of them. What is still refused is a licence paragraph that names AGPL-3.0 and never
        // says where the source is obtained: "AGPL-3.0" alone is a licence name, not an offer of source.
        matches: (text) => /AGPL-3\.0/i.test(text)
            && /对应源码/.test(text)
            && /(?:https?:\/\/|source-offer\.md)/.test(text),
    },
];

/** How a position is written in a message: 1-based, because a reader counts paragraphs from 1. */
function where(claim) {
    return 'paragraph ' + (claim.paragraph + 1) + ' of the "' + claim.section + '" section';
}

/**
 * The document model: an ordered list of blocks. `h1` is the title, `h2` opens a section, `p` is a
 * paragraph carrying the section it belongs to and its ordinal inside that section.
 */
function buildBlocks(title, sections) {
    const blocks = [{ kind: 'h1', text: title, sectionId: null, paragraphIndex: null }];
    for (const section of sections) {
        blocks.push({ kind: 'h2', text: section.heading, sectionId: section.id, paragraphIndex: null });
        section.paragraphs.forEach((text, index) => {
            blocks.push({ kind: 'p', text, sectionId: section.id, paragraphIndex: index });
        });
    }
    return blocks;
}

/**
 * Everything DoD 4 asks, as a list of problems — one function, run on the page's blocks and on the
 * module's blocks.
 *
 * Returns `[]` when the three meanings are three paragraphs of their own, at the three pinned positions,
 * none of them carrying another claim. Anything else comes back as a sentence naming what is wrong.
 */
function analyzeClaims(blocks) {
    const problems = [];
    const paragraphs = blocks.filter((block) => block.kind === 'p');
    const headings = blocks.filter((block) => block.kind !== 'p');
    const pinnedParagraph = (claim) => paragraphs.find(
        (block) => block.sectionId === claim.section && block.paragraphIndex === claim.paragraph);
    const hits = new Map();

    for (const claim of CLAIMS) {
        // (a) A heading is not a paragraph. A page whose only statement of a meaning is an <h2> would
        //     render the sentence and state nothing, and a checker that searched the whole text would
        //     take it.
        for (const heading of headings) {
            if (claim.matches(heading.text)) {
                problems.push(claim.id + ' (' + claim.means + ') is stated in a ' + (heading.kind === 'h1'
                    ? 'title (<h1>)' : 'section heading (<h2>, "' + heading.sectionId + '")')
                    + ' rather than in a paragraph of its own: ' + JSON.stringify(heading.text.slice(0, 120)));
            }
        }

        // (b) Exactly one paragraph may state it. Zero is missing; two means the meaning was split
        //     across the text, so a reader cannot point at the one paragraph that answers for it.
        const matched = paragraphs.filter((block) => claim.matches(block.text));
        if (matched.length === 0) {
            problems.push(claim.id + ' (' + claim.means + ') is stated in NO paragraph of the body.'
                + ' DoD 4 requires it as an independent paragraph, at ' + where(claim));
            continue;
        }
        if (matched.length > 1) {
            const spread = matched.map((block) => '"' + block.sectionId + '" paragraph '
                + (block.paragraphIndex + 1)).join(', ');
            problems.push(claim.id + ' (' + claim.means + ') is spread over ' + matched.length
                + ' paragraphs (' + spread + '); DoD 4 requires it in one paragraph of its own, at '
                + where(claim));
        }
        hits.set(claim.id, matched[0]);

        // (c) The position is pinned. A meaning that drifts to another section, or to another paragraph
        //     inside its section, is a different document: the order of the three answers is part of what
        //     this policy promises the reader.
        const hit = matched[0];
        if (hit.sectionId !== claim.section || hit.paragraphIndex !== claim.paragraph) {
            problems.push(claim.id + ' (' + claim.means + ') sits at "' + hit.sectionId + '" paragraph '
                + (hit.paragraphIndex + 1) + ' but DoD 4 pins it to ' + where(claim)
                + '. A paragraph inserted before it, or the sentence moved into another section, is what '
                + 'this catches: ' + JSON.stringify(hit.text.slice(0, 140)));
        }

        // (d) The paragraph at the pin must not also carry another claim's own token. This is the clause
        //     that catches the cheap merge — one paragraph that says "we collect nothing, and the
        //     INTERNET permission is only for your server" satisfies two `matches` and still looks
        //     reasonable to read.
        const atPin = pinnedParagraph(claim);
        if (atPin !== undefined) {
            for (const other of CLAIMS) {
                if (other === claim) {
                    continue;
                }
                if (atPin.text.includes(other.exclusiveToken)) {
                    problems.push(claim.id + "'s paragraph (" + where(claim) + ') also carries '
                        + other.id + "'s own words " + JSON.stringify(other.exclusiveToken)
                        + ' — the two meanings were merged into one paragraph, and DoD 4 requires each as '
                        + 'a paragraph of its own: ' + JSON.stringify(atPin.text.slice(0, 200)));
                }
            }
        }
    }

    // (e) Three paragraphs, not two. Redundant with (c) unless the pins themselves were edited to
    //     collide, which is exactly the edit a hurried fix makes.
    const positions = new Set([...hits.values()].map((block) => block.sectionId + '#' + block.paragraphIndex));
    if (hits.size === CLAIMS.length && positions.size !== CLAIMS.length) {
        problems.push('two of the three meanings resolve to the same paragraph ('
            + [...positions].join(', ') + '), so at least one of them is not an independent paragraph');
    }

    return problems;
}

/** A paragraph of a page or a module, trimmed for a failure message. */
function short(text) {
    const oneLine = String(text).replace(/\s+/g, ' ').trim();
    return oneLine.length > 160 ? oneLine.slice(0, 157) + '…' : oneLine;
}

/**
 * A fingerprint of one paragraph's own words, for the "no third copy" scan.
 *
 * Cut at run time rather than pinned in this file, for two reasons. The wording of the policy is a
 * copywriting job (ADR 0017), so a pinned sentence would red a paragraph that was re-worded and still says
 * the same thing — a false red, and the worst kind, because it points at the wrong file. And the run has to
 * survive the two renderings unchanged: the page escapes `& < > " '`, the module holds them literally, so
 * the fingerprint is taken from a stretch that carries none of those characters.
 *
 * 24 characters of Chinese policy text is long enough not to occur by chance and short enough to be inside
 * any paragraph this policy could reasonably have.
 */
function fingerprintOf(text) {
    const runs = String(text).split(/[&<>"']/).map((run) => run.trim());
    const longest = runs.reduce((best, run) => (run.length > best.length ? run : best), '');
    if (longest.length < 24) {
        return null;
    }
    const start = Math.floor((longest.length - 24) / 2);
    return longest.slice(start, start + 24).trim();
}

/**
 * The fingerprint as a pattern, so the search does not depend on where the two renderings put their spaces.
 *
 * The page writes the paragraph as one run of text; the module writes it as a quoted literal inside an
 * array. Their characters are the same and their spacing is not, so every character of the fingerprint is
 * required in order with any amount of whitespace allowed between two of them — and every character is
 * escaped, so the dots in `127.0.0.1` match a dot and not any character.
 */
function fingerprintPattern(probe) {
    return new RegExp(probe.split('').map((character) => character.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
        .join('\\s*'));
}

// ---------------------------------------------------------------------------
// reading the committed page: its own tag scan
// ---------------------------------------------------------------------------

/**
 * The page as `{ title, sections }`, read from the bytes on disk.
 *
 * A tag scan rather than a DOM: the file is generated, flat and small, and the case must also run in a
 * throwaway copy with no parser installed. Only `h1` / `h2` / `p` matter, and each must close; an
 * unclosed tag is a red of its own rather than a silently shorter text.
 */
function readPageBlocks(text) {
    const blocksProblem = [];
    let title = null;
    const sections = [];
    let current = null;

    const tagPattern = /<(h1|h2|p)\b([^>]*)>([\s\S]*?)<\/\1\s*>/gi;
    let match;
    while ((match = tagPattern.exec(text)) !== null) {
        const [, tag, attrs, inner] = match;
        const value = normalize(inner.replace(/<[^>]*>/g, ''));
        if (tag.toLowerCase() === 'h1') {
            if (title !== null) {
                blocksProblem.push('the page carries a second <h1> (' + JSON.stringify(short(value)) + ')');
            } else {
                title = value;
            }
            continue;
        }
        if (tag.toLowerCase() === 'h2') {
            const idMatch = /\bid\s*=\s*["']([^"']*)["']/i.exec(attrs);
            current = { id: idMatch === null ? '(no id attribute)' : idMatch[1], heading: value, paragraphs: [] };
            sections.push(current);
            continue;
        }
        if (current === null) {
            blocksProblem.push('a paragraph appears before the first <h2>, so it belongs to no section ('
                + JSON.stringify(short(value)) + ')');
            continue;
        }
        current.paragraphs.push(value);
    }

    return { title, sections, blocks: buildBlocks(title, sections), problems: blocksProblem };
}

// ---------------------------------------------------------------------------
// reading the one source module: its own string scanner
// ---------------------------------------------------------------------------

/**
 * The module's code with comments blanked out, keeping every index in place.
 *
 * The header comment of the module names `ohos.permission.INTERNET` while explaining the three meanings.
 * A scan that counted that occurrence as a paragraph would refuse the merge clause (d) for the wrong
 * reason, so comments are removed before anything is parsed — by a state machine that knows strings, so a
 * `//` inside a string (a URL, a path) is not mistaken for a comment.
 */
function blankComments(source) {
    const out = source.split('');
    let state = 'code';
    for (let i = 0; i < source.length; i++) {
        const c = source[i];
        const next = source[i + 1];
        if (state === 'code') {
            if (c === '/' && next === '/') { state = 'line'; out[i] = ' '; out[i + 1] = ' '; i++; continue; }
            if (c === '/' && next === '*') { state = 'block'; out[i] = ' '; out[i + 1] = ' '; i++; continue; }
            if (c === "'" || c === '"' || c === '`') { state = c; }
            continue;
        }
        if (state === 'line') {
            if (c === '\n') { state = 'code'; continue; }
            out[i] = ' ';
            continue;
        }
        if (state === 'block') {
            if (c === '*' && next === '/') { out[i] = ' '; out[i + 1] = ' '; i++; state = 'code'; continue; }
            if (c !== '\n') { out[i] = ' '; }
            continue;
        }
        // inside a string: keep it, but notice the closing quote and honour a backslash escape
        if (c === '\\') { i++; continue; }
        if (c === state) { state = 'code'; }
    }
    return out.join('');
}

/** Read one quoted literal starting at `at`; returns `{ value, end }` or null. */
function readLiteral(code, at) {
    const quote = code[at];
    if (quote !== "'" && quote !== '"' && quote !== '`') {
        return null;
    }
    let value = '';
    for (let i = at + 1; i < code.length; i++) {
        const c = code[i];
        if (c === '\\') {
            const next = code[i + 1];
            value += next === 'n' ? '\n' : next === 't' ? '\t' : next;
            i++;
            continue;
        }
        if (c === quote) {
            return { value, end: i + 1 };
        }
        value += c;
    }
    return null;
}

/**
 * The module as `{ title, sections }`, read from the bytes on disk with a scanner of this case's own.
 *
 * ADR 0017 pins the shape: one `PRIVACY_TITLE` string and an ordered `PRIVACY_SECTIONS` array of
 * `{ id, heading, paragraphs }`. Property order is not assumed — the properties are picked up as they
 * come and grouped into sections — so a reformatting is not a red, while a paragraph moving between
 * sections is.
 */
function readModulePolicy(source) {
    const code = blankComments(source);
    const problems = [];

    const titleMatch = /PRIVACY_TITLE\s*=\s*(['"`])/.exec(code);
    let title = null;
    if (titleMatch === null) {
        problems.push('the module has no `PRIVACY_TITLE = …` assignment, so there is no title to render');
    } else {
        const literal = readLiteral(code, titleMatch.index + titleMatch[0].length - 1);
        if (literal === null) {
            problems.push('`PRIVACY_TITLE` is not followed by a complete string literal');
        } else {
            title = normalize(literal.value);
        }
    }

    const sections = [];
    const hasSections = /PRIVACY_SECTIONS\s*=/.test(code);
    if (!hasSections) {
        problems.push('the module has no `PRIVACY_SECTIONS = …` assignment');
    }

    const propertyPattern = /\b(id|heading|paragraphs)\s*:\s*/g;
    let property;
    while ((property = propertyPattern.exec(code)) !== null) {
        const name = property[1];
        const valueAt = propertyPattern.lastIndex;
        if (name === 'paragraphs') {
            if (code[valueAt] !== '[') {
                problems.push('`paragraphs` is not followed by an array literal');
                continue;
            }
            const paragraphs = [];
            let i = valueAt + 1;
            while (i < code.length && code[i] !== ']') {
                if (code[i] === "'" || code[i] === '"' || code[i] === '`') {
                    const literal = readLiteral(code, i);
                    if (literal === null) {
                        problems.push('a paragraph string is not closed');
                        break;
                    }
                    paragraphs.push(normalize(literal.value));
                    i = literal.end;
                    continue;
                }
                i++;
            }
            const section = sections[sections.length - 1];
            if (section === undefined) {
                problems.push('a `paragraphs` array appears before any section `id`');
            } else if (section.paragraphs !== null) {
                problems.push('section "' + section.id + '" carries two `paragraphs` arrays');
            } else {
                section.paragraphs = paragraphs;
            }
            continue;
        }
        if (code[valueAt] !== "'" && code[valueAt] !== '"' && code[valueAt] !== '`') {
            problems.push('`' + name + '` is not followed by a string literal');
            continue;
        }
        const literal = readLiteral(code, valueAt);
        if (literal === null) {
            problems.push('a `' + name + '` string is not closed');
            continue;
        }
        if (name === 'id') {
            sections.push({ id: literal.value.trim(), heading: null, paragraphs: null });
        } else {
            const section = sections[sections.length - 1];
            if (section === undefined) {
                problems.push('a `heading` appears before any section `id`');
            } else if (section.heading !== null) {
                problems.push('section "' + section.id + '" carries two `heading` values');
            } else {
                section.heading = normalize(literal.value);
            }
        }
    }

    for (const section of sections) {
        if (section.heading === null) {
            problems.push('section "' + section.id + '" has no `heading`');
            section.heading = '(no heading)';
        }
        if (section.paragraphs === null) {
            problems.push('section "' + section.id + '" has no `paragraphs` array');
            section.paragraphs = [];
        }
        if (section.paragraphs.length === 0) {
            problems.push('section "' + section.id + '" has an empty `paragraphs` array');
        }
    }

    return { title, sections, blocks: buildBlocks(title, sections), problems };
}

function readText(absolutePath, what) {
    assert.equal(existsSync(absolutePath), true,
        'there is no ' + what + ' at ' + absolutePath + '. T-06 DoD 4 asks for the policy body, and the '
        + 'body it is about lives in exactly these two files');
    return readFileSync(absolutePath, 'utf8');
}

/**
 * The overlay files that DECLARE the policy — `export const PRIVACY_TITLE` and `export const
 * PRIVACY_SECTIONS` — whichever name they carry.
 *
 * Found by content rather than by name on purpose: DoD 5 is the rule that the name matters, so a case that
 * looked the module up by its expected name could never notice the rename it exists to catch (it would
 * report "file missing" instead of "this name is one the injector drops"). "Declares", not "mentions":
 * `62-about.js` (T-07) renders these exports and names both of them, and counting that as a second source
 * would red the correct repository.
 */
function privacyModules() {
    assert.equal(existsSync(overlayDir), true,
        'there is no ' + OVERLAY_DIR_RELATIVE + ' directory at ' + overlayDir + ', so the overlay the app '
        + 'renders the policy from is missing');
    return readdirSync(overlayDir, { withFileTypes: true })
        .filter((entry) => entry.isFile())
        .map((entry) => entry.name)
        .filter((name) => {
            const text = readFileSync(join(overlayDir, name), 'utf8');
            return /export\s+const\s+PRIVACY_SECTIONS\b/.test(text)
                && /export\s+const\s+PRIVACY_TITLE\b/.test(text);
        })
        .sort();
}

// ---------------------------------------------------------------------------
// DoD 4 — three meanings, three paragraphs, at three pinned positions
// ---------------------------------------------------------------------------

test('T-06 DoD 4: each of the three meanings is its own paragraph at a pinned position, on the page and in the source', () => {
    // (0) The checker itself has to be able to say no. Four fabricated documents are fed through the same
    //     `analyzeClaims` the real ones go through: a correctly shaped one (no problem), one with ① and ②
    //     merged into a single paragraph, one with ① stated twice, and one where ① was demoted to an
    //     <h2>. A checker that cannot reject those would pass the real page for no reason at all.
    const shape = (overrides = {}) => buildBlocks('Trilium 笔记 隐私政策', [
        { id: 'scope', heading: '适用范围', paragraphs: ['本政策适用于「Trilium 笔记」这个鸿蒙应用。', overrides.scopeExtra ?? '本应用由使用者安装在自己的设备上使用。'].filter(Boolean) },
        { id: 'data', heading: '我们处理什么数据', paragraphs: overrides.data ?? ['本应用不收集个人信息：没有账号，没有统计与埋点。'] },
        {
            id: 'permission',
            heading: '权限',
            paragraphs: overrides.permission ?? [
                '本应用在应用清单里只声明一个权限：网络访问。',
                '这个权限就是 ohos.permission.INTERNET，只用于两处：设备本机地址 127.0.0.1，以及你自己填写的同步服务器。',
            ],
        },
        { id: 'licence', heading: '第三方与开源许可', paragraphs: overrides.licence ?? ['本应用基于 Trilium 修改而来，按 AGPL-3.0 许可分发，对应源码的获取方式见 docs/store/source-offer.md。'] },
        { id: 'rights', heading: '你的权利', paragraphs: ['开发者手里没有你的任何数据。'] },
    ]);

    assert.deepEqual(analyzeClaims(shape()), [],
        'the checker refused a document shaped exactly as DoD 4 asks for, so it would red a correct policy '
        + 'and prove nothing about the real one');

    const merged = analyzeClaims(shape({
        data: ['笔记保存在应用自己的本地存储里。'],
        permission: [
            '本应用在应用清单里只声明一个权限：网络访问。',
            '本应用不收集个人信息；这个权限就是 ohos.permission.INTERNET，只用于你自己填写的同步服务器。',
        ],
    }));
    assert.ok(merged.some((problem) => /merged into one paragraph/.test(problem)),
        'the checker accepted a document where ① and ② are the SAME paragraph, and did not even name the '
        + 'merge. DoD 4 requires each meaning as an independent paragraph, and this is the exact shape a '
        + 'hurried edit produces. What it said instead: ' + JSON.stringify(merged));

    const duplicated = analyzeClaims(shape({
        data: ['本应用不收集个人信息：没有账号。'],
        licence: ['本应用不收集个人信息。本应用基于 Trilium 修改而来，按 AGPL-3.0 许可分发，对应源码的获取方式见 docs/store/source-offer.md。'],
    }));
    assert.ok(duplicated.some((problem) => /spread over/.test(problem)),
        'the checker accepted ① stated twice in two different paragraphs, and did not name it as spread. '
        + 'A meaning with two homes is the drift DoD 6 is about, one commit before it happens. What it '
        + 'said instead: ' + JSON.stringify(duplicated));

    const inHeading = analyzeClaims(buildBlocks('Trilium 笔记 隐私政策', [
        { id: 'data', heading: '本应用不收集个人信息', paragraphs: ['笔记保存在本地。'] },
        { id: 'permission', heading: '权限', paragraphs: ['本应用只声明一个权限。', '这个权限就是 ohos.permission.INTERNET，只用于两处：本机地址，以及你自己填写的同步服务器。'] },
        { id: 'licence', heading: '许可', paragraphs: ['按 AGPL-3.0 许可分发，对应源码的获取方式见 docs/store/source-offer.md。'] },
    ]));
    assert.ok(inHeading.some((problem) => /section heading \(<h2>/.test(problem)),
        'the checker accepted a meaning stated only as a section heading, and did not name the heading. A '
        + 'heading renders the sentence and says nothing: DoD 4 asks for a paragraph. What it said '
        + 'instead: ' + JSON.stringify(inHeading));

    // (1) The committed page.
    const page = readPageBlocks(readText(htmlPath, HTML_RELATIVE));
    assert.deepEqual(page.problems, [], 'the page\'s own structure is broken: ' + page.problems.join('; '));
    assert.notEqual(page.title, null, 'the page has no <h1>, so there is no title block');
    assert.ok(page.sections.length >= 3,
        'the page has ' + page.sections.length + ' <h2> section(s); the policy needs at least the three '
        + 'sections that carry the three meanings ("data", "permission", "licence")');

    const pageProblems = analyzeClaims(page.blocks);
    assert.deepEqual(pageProblems, [],
        'the committed ' + HTML_RELATIVE + ' does not state the three meanings as three paragraphs at the '
        + 'positions T-06 DoD 4 pins:\n  - ' + pageProblems.join('\n  - ')
        + '\nThis is the page AGC publishes. A reader who wants the answer to "do you collect anything?" '
        + 'has to be able to point at one paragraph, and the permission and licence answers have to be '
        + 'paragraphs of their own, in that order');

    // (2) The one source module, through the same checker. Looked up by what it declares, so the name rule
    //     stays where DoD 5 puts it: a renamed module still has to state the three meanings, and DoD 5 says
    //     whether the name is one the injector takes.
    const modules = privacyModules();
    assert.ok(modules.length >= 1,
        'no file under ' + OVERLAY_DIR_RELATIVE + ' declares `export const PRIVACY_TITLE` and '
        + '`export const PRIVACY_SECTIONS`, so there is no source of the policy text for the app to render');
    const moduleName = modules[0];
    const modulePolicy = readModulePolicy(readText(join(overlayDir, moduleName), OVERLAY_DIR_RELATIVE + '/' + moduleName));
    assert.deepEqual(modulePolicy.problems, [],
        'the source module ' + OVERLAY_DIR_RELATIVE + '/' + moduleName + ' could not be read as the '
        + 'shape ADR 0017 pins (one title string, an ordered array of { id, heading, paragraphs }):\n  - '
        + modulePolicy.problems.join('\n  - '));

    const moduleProblems = analyzeClaims(modulePolicy.blocks);
    assert.deepEqual(moduleProblems, [],
        'the one source of the policy text does not state the three meanings as three paragraphs at the '
        + 'positions T-06 DoD 4 pins:\n  - ' + moduleProblems.join('\n  - ')
        + '\nThe page above is checked separately; this is the module the app renders, so both have to '
        + 'hold or "one text, two places" is two texts');

    // (3) The two readings have to be the same document, or "the same three paragraphs" would be being
    //     asserted about two different documents. Counts and section ids only — the paragraph-by-paragraph
    //     comparison is T-06's case-03, and re-doing it here would be the same check twice.
    const pageParagraphs = page.sections.reduce((sum, section) => sum + section.paragraphs.length, 0);
    const moduleParagraphs = modulePolicy.sections.reduce((sum, section) => sum + section.paragraphs.length, 0);
    assert.equal(moduleParagraphs, pageParagraphs,
        'the page carries ' + pageParagraphs + ' paragraph(s) and the module carries ' + moduleParagraphs
        + '. The two are read by two different scanners in this case, so a difference means either the '
        + 'page was not regenerated from this module or one of the two structures moved');
    assert.deepEqual(modulePolicy.sections.map((section) => section.id), page.sections.map((section) => section.id),
        'the module\'s section ids and the page\'s <h2> ids are not the same list in the same order; the '
        + 'pinned positions below are expressed in those ids, so they would not mean the same thing on '
        + 'both sides (module: ' + modulePolicy.sections.map((section) => section.id).join(', ')
        + ' — page: ' + page.sections.map((section) => section.id).join(', ') + ')');

    console.log('# T-06 DoD 4: 3 meanings as 3 paragraphs at pinned positions on both sides — '
        + CLAIMS.map((claim) => claim.id + ' @ "' + claim.section + '" p' + (claim.paragraph + 1)).join(', ')
        + '; ' + moduleParagraphs + ' paragraphs in ' + modulePolicy.sections.length + ' sections');
});

// ---------------------------------------------------------------------------
// DoD 5 — the overlay file name is one the injector takes
// ---------------------------------------------------------------------------

test('T-06 DoD 5: the privacy overlay\'s file name is one the injector picks up', () => {
    // The pattern is shown alive first: names it must take, names it must refuse. A pattern with a typo
    // refuses every name, and "the real name matches" would then be green while the injector drops the
    // file and `build-standalone.mjs:431` turns the build red instead.
    for (const accepted of ['60-about-privacy.js', '1-a.js', '99-about-privacy-v2.js', '60-a.b.js']) {
        assert.equal(OVERLAY_NAME_PATTERN.test(accepted), true,
            'DoD 5\'s pattern refused ' + JSON.stringify(accepted) + ', which is a name the injector takes '
            + '(one or more digits, a dash, anything without a slash, then .js). The pattern is wrong, not '
            + 'the file');
    }
    for (const refused of ['about-privacy.js', 'privacy-policy.js', '60-about-privacy.mjs', '60-about-privacy.ts', 'sub/60-about-privacy.js', 'a60-about-privacy.js']) {
        assert.equal(OVERLAY_NAME_PATTERN.test(refused), false,
            'DoD 5\'s pattern accepted ' + JSON.stringify(refused) + ', which the injector does NOT take: '
            + 'without a leading number the file is never put in the page, and a slash would put it outside '
            + 'the overlay directory. A pattern that accepts these cannot catch the rename it exists for');
    }

    // Which file to test is not hard-coded: the module is found by what it DECLARES, because a rename is
    // precisely the mutation this test guards against. How many such files there are is DoD 6's question
    // ("one source"); DoD 5 asks whether every one of them has a name the injector takes.
    const candidates = privacyModules();
    assert.ok(candidates.length >= 1,
        'no file under ' + OVERLAY_DIR_RELATIVE + ' declares PRIVACY_TITLE and PRIVACY_SECTIONS, so there '
        + 'is no privacy overlay to name. DoD 5 is about the name of the file that carries the policy');

    for (const found of candidates) {
        assert.equal(OVERLAY_NAME_PATTERN.test(found), true,
            'the privacy overlay file is named ' + JSON.stringify(found) + ', which does not match DoD 5\'s '
            + '/^\\d+-[^/]*\\.js$/. The injector only puts a file into the page when its name starts with '
            + 'digits and a dash (inject.mjs), so this file is never loaded: the About page would render an '
            + 'empty policy, and build-standalone.mjs:431 would report the unreferenced overlay as a build '
            + 'error. Expected the name to be ' + JSON.stringify(SOURCE_BASENAME));
    }

    // And the file the rest of this case reads is that one, so "the name is fine" is being said about the
    // module the app really renders.
    assert.equal(candidates.includes(SOURCE_BASENAME), true,
        'the policy is declared by ' + JSON.stringify(candidates.join(', ')) + ' but not by '
        + JSON.stringify(SOURCE_BASENAME) + ', the name the task row and ADR 0017 give it. A rename that '
        + 'still matches the injector\'s pattern would load, but nothing else in this repository — the row, '
        + 'the ADR, the cases — would be describing the file that exists');

    console.log('# T-06 DoD 5: ' + JSON.stringify(candidates.join(', ')) + ' matches '
        + OVERLAY_NAME_PATTERN + '; the pattern took 4 real-shaped names and refused 6 it must refuse');
});

// ---------------------------------------------------------------------------
// DoD 6 — one source, one published page, no third copy
// ---------------------------------------------------------------------------

test('T-06 DoD 6: the policy body has exactly one source and exactly one published page', () => {
    // (0) ONE source module. A second file declaring the same title and sections is a second source the
    //     moment somebody edits it, and nothing else in this repository would notice.
    const modules = privacyModules();
    assert.equal(modules.length, 1,
        'expected exactly one file under ' + OVERLAY_DIR_RELATIVE + ' to declare `export const PRIVACY_TITLE` '
        + 'and `export const PRIVACY_SECTIONS`, found ' + modules.length + ': '
        + (modules.length === 0 ? '(none)' : modules.join(', '))
        + '. DoD 6 says the body has ONE source — the app renders it and the page is generated from it. '
        + 'Two declaring files are two sources, and they drift apart in the minutes before a submission; '
        + 'none means the app has no policy to render');

    // (1) `docs/store` holds one privacy file. This is DoD 6 read the narrow way the row writes it: the
    //     third place is the AGC form copied from this page, not another file in the store folder.
    const storeDir = join(root, 'docs', 'store');
    assert.equal(existsSync(storeDir), true, 'there is no docs/store directory at ' + storeDir);
    const storePrivacyFiles = readdirSync(storeDir, { withFileTypes: true })
        .filter((entry) => entry.isFile() && /privacy/i.test(entry.name))
        .map((entry) => entry.name);
    assert.deepEqual(storePrivacyFiles, ['privacy-policy.html'],
        'docs/store carries ' + storePrivacyFiles.length + ' privacy file(s): '
        + (storePrivacyFiles.length === 0 ? '(none)' : storePrivacyFiles.join(', '))
        + '. T-06 DoD 6 says the third place is the SAME page (the store form copies it), so this folder '
        + 'must hold exactly one privacy file, the generated page. A second one — a PDF, a .md copy, a '
        + '"privacy-policy-zh.html" — is a second source, and the two drift apart in the minutes before a '
        + 'submission');

    // (2) No third copy of the text in the repository. "In the repository" is read as "tracked by git",
    //     which is what a commit carries; that also keeps this scan still while the round is in flight,
    //     because the untracked case files of other tasks quote these sentences to compare against them.
    const tracked = mustGit(['ls-files', '-z'], 'list the files git tracks')
        .split('\0')
        .filter((path) => path !== '');

    const allowed = [OVERLAY_DIR_RELATIVE + '/' + modules[0], HTML_RELATIVE];

    // The scan is only worth running if the list it runs over is the repository's and contains the two
    // files that are supposed to carry the text. An empty or broken `git ls-files` would otherwise come
    // back as "zero other copies", which is the one answer that must never be produced by accident.
    for (const path of allowed) {
        assert.equal(tracked.includes(path), true,
            'git ls-files in ' + root + ' does not list ' + path + ' (it listed ' + tracked.length
            + ' file(s)), so the scan for a third copy would not have seen the file that is supposed to '
            + 'carry the text. Nothing below this point can be trusted until the file is tracked');
    }

    // A case that quotes a sentence in order to check it is a check, not a source. Stated rather than
    // hidden, because it is the one hole in this scan: a copy hidden inside qa/ would not be found.
    const scanned = tracked.filter((path) => !path.startsWith('qa/'));

    // (2b) What to look for: one run of each claim paragraph's own words, cut from the paragraph as it
    //      stands today. Read from the module, so a re-wording moves the fingerprint with it instead of
    //      reddening this case for a change ADR 0017 explicitly allows.
    const modulePolicy = readModulePolicy(readText(join(overlayDir, modules[0]), OVERLAY_DIR_RELATIVE + '/' + modules[0]));
    assert.deepEqual(modulePolicy.problems, [],
        'the source module ' + OVERLAY_DIR_RELATIVE + '/' + modules[0] + ' could not be read, so the '
        + '"no third copy" scan has no text to look for:\n  - ' + modulePolicy.problems.join('\n  - '));
    const moduleParagraphs = modulePolicy.blocks.filter((block) => block.kind === 'p');

    const probes = CLAIMS.map((claim) => {
        const paragraph = moduleParagraphs.find((block) => block.sectionId === claim.section
            && block.paragraphIndex === claim.paragraph);
        assert.notEqual(paragraph, undefined,
            'the source module has no "' + claim.section + '" paragraph ' + (claim.paragraph + 1) + ', so '
            + 'there is no text for ' + claim.id + ' to trace copies of');
        const probe = fingerprintOf(paragraph.text);
        assert.notEqual(probe, null,
            'the ' + claim.id + ' paragraph cannot be fingerprinted: it has no run of 24 characters free of '
            + '& < > " and \', so its words could not be searched for in a page that escapes those '
            + 'characters. Paragraph: ' + short(paragraph.text));
        return { claim, probe, pattern: fingerprintPattern(probe) };
    });

    const unreadable = [];
    const found = new Map();
    for (const path of scanned) {
        let text;
        try {
            text = readFileSync(join(root, ...path.split('/')), 'utf8');
        } catch (error) {
            unreadable.push(path + ': ' + String(error.message ?? error));
            continue;
        }
        for (const { probe, pattern } of probes) {
            if (pattern.test(text)) {
                found.set(probe, [...(found.get(probe) ?? []), path]);
            }
        }
    }
    assert.deepEqual(unreadable, [],
        'these tracked files could not be read, so the "no third copy" scan was incomplete: '
        + unreadable.join('; '));

    for (const { claim, probe } of probes) {
        const carriers = (found.get(probe) ?? []).sort();
        assert.deepEqual(carriers, [...allowed].sort(),
            'the words of the ' + claim.id + ' paragraph (' + claim.means + ') — the run ' + JSON.stringify(probe)
            + ' — appear in ' + carriers.length + ' tracked file(s): '
            + (carriers.length === 0 ? '(none)' : carriers.join(', '))
            + '.\nDoD 6 says the body has ONE source (' + allowed[0] + ') and ONE published page ('
            + allowed[1] + '); the store form copies that page. Any other carrier is a third copy, and a '
            + 'third copy is how the app, the published page and the store listing stop saying the same thing');
    }

    console.log('# T-06 DoD 6: 1 privacy file in docs/store; 1 overlay declaring the policy; scanned '
        + scanned.length + ' tracked file(s) (qa/ excluded: cases quote the text to check it) and each of the '
        + '3 paragraph fingerprints is carried by exactly the 2 allowed files (' + probes.map((entry) => entry.claim.id
        + ' ' + JSON.stringify(entry.probe)).join(', ') + ')');
});

// ---------------------------------------------------------------------------
// DoD 7 — T-06's commit packed nothing
// ---------------------------------------------------------------------------

test('T-06 DoD 7: the commit that landed T-06 changed no byte of the packed-content manifest', () => {
    // Which commit. Keying on the subject alone would be wrong: five landed commits in this branch carry
    // `(crew T-06)` from an earlier job. The file that did not exist before this task is the unambiguous
    // key, and the subject is then required as a second condition.
    const created = mustGit(
        ['log', '--diff-filter=A', '--format=%H', '--', SOURCE_RELATIVE],
        'find the commit that created ' + SOURCE_RELATIVE)
        .split('\n').map((line) => line.trim()).filter((line) => line !== '');
    assert.equal(created.length, 1,
        'expected exactly one commit to have created ' + SOURCE_RELATIVE
        + ', found ' + created.length + ' (' + created.join(', ') + '). Without one commit this check has '
        + 'no subject, and DoD 7 is about that commit');

    const commit = created[0];
    const subject = mustGit(['log', '-1', '--format=%s', commit], 'read the subject of ' + commit).trim();
    assert.match(subject, /\(crew T-06\)\s*$/,
        'the commit that created the privacy module (' + commit.slice(0, 12) + ') has the subject '
        + JSON.stringify(subject) + ', which does not name "(crew T-06)". The file may have been created '
        + 'by another task, in which case this check is looking at the wrong commit');

    // The changed-file list of that commit. The manifest is the packed-content fingerprint: if this task
    // had rebuilt anything, the manifest would be in here.
    const changed = mustGit(['show', '--name-only', '--format=', commit], 'list the files changed by ' + commit)
        .split('\n').map((line) => line.trim()).filter((line) => line !== '');
    assert.ok(changed.length > 0, 'git reports no changed file for ' + commit + ', so there is nothing to judge');
    assert.equal(changed.includes(MANIFEST_RELATIVE), false,
        'T-06\'s commit (' + commit.slice(0, 12) + ', ' + JSON.stringify(subject) + ') changed '
        + MANIFEST_RELATIVE + '. DoD 7 says this task does not rebuild the bundle and the manifest must '
        + 'not move; a manifest change in this commit means a concurrent build was picked up, which the '
        + 'row says to stop and report rather than absorb. Changed files:\n  ' + changed.join('\n  '));

    // The stronger half: the blob itself is the parent's. A manifest that was rewritten with the same
    // numbers, or touched and reverted in an intermediate commit, escapes the name check but not this one.
    const parent = mustGit(['rev-parse', commit + '^'], 'read the parent of ' + commit).trim();
    const atParent = git(['rev-parse', parent + ':' + MANIFEST_RELATIVE]);
    const atCommit = git(['rev-parse', commit + ':' + MANIFEST_RELATIVE]);
    assert.equal(atParent.status, 0,
        'the parent commit ' + parent.slice(0, 12) + ' has no ' + MANIFEST_RELATIVE + ' (git rev-parse '
        + 'exited ' + atParent.status + ': ' + String(atParent.stderr ?? '').trim() + '), so "the manifest '
        + 'did not change" cannot be checked across this commit');
    assert.equal(atCommit.status, 0,
        'the T-06 commit ' + commit.slice(0, 12) + ' has no ' + MANIFEST_RELATIVE + ' (git rev-parse exited '
        + atCommit.status + ': ' + String(atCommit.stderr ?? '').trim() + ')');
    assert.equal(String(atCommit.stdout).trim(), String(atParent.stdout).trim(),
        MANIFEST_RELATIVE + ' is a different blob in T-06\'s commit (' + commit.slice(0, 12) + ') and in its '
        + 'parent (' + parent.slice(0, 12) + '): ' + String(atCommit.stdout).trim().slice(0, 12) + ' vs '
        + String(atParent.stdout).trim().slice(0, 12) + '.\nDoD 7: this task adds a policy page and a '
        + 'generator, packs nothing, so the packed-content fingerprint must be the parent\'s byte for byte. '
        + 'If it is not, a concurrent task\'s build landed inside this task\'s commit and the attribution '
        + 'is wrong');

    // Sanity: the commit found is the one that brought the policy in. Otherwise the two files above would
    // have been "unchanged" in a commit about something else, and the green would be about nothing.
    assert.ok(changed.includes(SOURCE_RELATIVE),
        'the commit that created ' + SOURCE_RELATIVE + ' does not list that file among the files it '
        + 'changed (' + changed.join(', ') + '). DoD 7 would then be judging some other commit');
    assert.ok(changed.includes(HTML_RELATIVE),
        'the commit that created ' + SOURCE_RELATIVE + ' does not list ' + HTML_RELATIVE + ' among the '
        + 'files it changed (' + changed.join(', ') + '), so it is not the commit that landed T-06\'s '
        + 'policy page');

    console.log('# T-06 DoD 7: ' + commit.slice(0, 12) + ' ' + JSON.stringify(subject) + ' changed '
        + changed.length + ' file(s) and left ' + MANIFEST_RELATIVE + ' at the parent\'s blob ('
        + String(atCommit.stdout).trim().slice(0, 12) + ')');
});
