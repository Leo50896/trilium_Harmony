// T-06 DoD 1,2 — the committed docs/store/privacy-policy.html is one self-contained page with no live content
//
// T-06 DoD 1: `node compatibility/build/build-store-docs.mjs` writes `docs/store/privacy-policy.html`,
// and `--check` exits 0. T-06 DoD 2: that HTML is self-contained — `<!DOCTYPE html>`, `<meta charset>`,
// `<html lang="zh-CN">`, styles inline — and carries none of `<script`, an external `<link`, a remote
// `<img src="http`, `refresh`, or `<form`.
//
// WHY THIS CASE READS THE COMMITTED BYTES, AND NOT `renderPrivacyHtml()`'s RETURN VALUE
//
// The engineer's `case-01-privacy-consistency.test.mjs` already asks the generator what it renders
// (`build.renderPrivacyHtml()`) and compares that with the committed file byte for byte. That is the
// right check for "the file was generated and not hand-edited", but it is a check of a FUNCTION. The
// subject of DoD 1 and DoD 2 is a FILE: the page AGC points at, and the page a reviewer's analyser
// fetches. So everything here is measured on the bytes that are on disk — with the case's own
// patterns, written from the DoD text, never a call into the generator. A generator that stopped
// emitting `<meta charset>` and a committed page that was never regenerated after that change are two
// different defects, and only reading the artifact finds the second one on its own.
//
// WHY HEAD IS READ TOO
//
// "Wrote it and COMMITTED it" is what DoD 1 says. A page sitting on disk but not in HEAD is not what a
// review or a release holds, and a page in HEAD that differs from the working copy means the artifact
// under test is not the artifact that ships. `git cat-file blob HEAD:docs/store/privacy-policy.html` is
// the only way to read what HEAD really carries, so the bytes on disk are compared against it. This is
// also the one check in the case that a dirty working tree cannot satisfy by accident.
//
// WHY "ZERO MATCHES" GETS A FIXTURE OF ITS OWN
//
// Five assertions below are of the form "this pattern matches the page zero times", and a broken
// pattern matches everything zero times — so a typo in one of them would turn this case green while
// proving nothing. Every pattern is therefore first pointed at a fabricated page that plainly carries
// the thing it forbids ("TOOTH..."), and the remote-image pattern is also pointed at the two kinds of
// `<img>` that ARE self-contained (a `data:` URI and a relative path), because a pattern that reds
// every image would not be checking "external" at all.
//
// `QA_REPO_ROOT` exists for exactly one purpose: pointing the case at a throwaway copy so the
// "this case can go red" proof is run without writing in the repository. Unset — which is how the
// suite runs it — the root is always the real tree, resolved from this file's own location. The
// override does not weaken anything: every assertion below reads whatever root it is given.
//
// Read-only: two file reads, two child processes (`git cat-file` and the repository's own `--check`,
// never a build), nothing written, no temporary folder, no network, no device.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
/** The repository root this file sits in: `qa/store-ready/T-06/` -> three levels up. */
const repoRoot = resolve(here, '..', '..', '..');

/** True only when the red run in the report points this case at a throwaway tree. */
const overridden = (process.env.QA_REPO_ROOT ?? '') !== '';
const root = overridden ? resolve(process.env.QA_REPO_ROOT) : repoRoot;

/** The published page, as the row's file list and ADR 0017 name it. */
const HTML_RELATIVE = 'docs/store/privacy-policy.html';
const htmlPath = join(root, ...HTML_RELATIVE.split('/'));

/** DoD 1's command: the generator's own entry point, run the way the row writes it. */
const generatorRelative = 'compatibility/build/build-store-docs.mjs';
const generatorPath = join(root, ...generatorRelative.split('/'));

/**
 * The page's bytes, exactly as they are on disk. Everything in this case starts here: a string
 * decoded from elsewhere would be a different subject from the file AGC publishes.
 */
function pageBytes() {
    assert.equal(existsSync(htmlPath), true,
        'there is no ' + HTML_RELATIVE + ' at ' + htmlPath + '. T-06 DoD 1 has '
        + '`node compatibility/build/build-store-docs.mjs` write this page and the task commit it: it '
        + 'is the file the store listing points at, so without it the published policy address 404s');
    return readFileSync(htmlPath);
}

function pageText() {
    return pageBytes().toString('utf8');
}

/** A window of the page around a match, so a red names the thing it found and where. */
function around(text, index, radius = 70) {
    const from = Math.max(0, index - radius);
    const to = Math.min(text.length, index + radius);
    return (from > 0 ? '…' : '') + text.slice(from, to).replace(/\n/g, '\\n') + (to < text.length ? '…' : '');
}

/** Every match of `pattern` in `text`, as the matched text plus where it was. */
function matchesOf(text, pattern) {
    const found = [];
    const scan = new RegExp(pattern.source, pattern.flags.includes('g') ? pattern.flags : pattern.flags + 'g');
    let match;
    while ((match = scan.exec(text)) !== null) {
        found.push({ text: match[0], index: match.index });
        if (match.index === scan.lastIndex) {
            scan.lastIndex++;
        }
    }
    return found;
}

/**
 * The five things DoD 2 says the page must not carry, each with the reason it must not.
 *
 * The image pattern is the row's `<img src="http`, written as the thing that sentence is about: an
 * image whose source is fetched from somewhere else. `https` and a protocol-relative `//` address
 * fetch exactly as `http` does, and a pattern that only caught the lowercase `http` spelling would
 * pass a page that loads its logo over TLS.
 */
const FORBIDDEN = [
    {
        id: 'script',
        pattern: /<script\b/gi,
        why: 'a published privacy policy that runs code is live content: it can fetch, store and send, '
            + 'which is the opposite of the one sentence this policy exists to make. It is also the first '
            + 'thing a reviewer\'s analyser flags',
    },
    {
        id: 'link',
        pattern: /<link\b/gi,
        why: 'a <link> is an external reference by definition - a stylesheet, a canonical URL, a '
            + 'preconnect. Pointed at a stylesheet it makes "the published page" depend on an address that '
            + 'has to keep answering, so the file stops being self-contained',
    },
    {
        id: 'remote image',
        pattern: /<img\b[^>]*\bsrc\s*=\s*(?:"|')?\s*(?:https?:)?\/\//gi,
        why: 'an image loaded from http(s) or from a protocol-relative // address is a network fetch '
            + 'from the reader\'s browser, recorded on somebody\'s server, from a page that says no '
            + 'personal data is collected',
    },
    {
        id: 'refresh',
        pattern: /refresh/gi,
        why: 'a `<meta http-equiv="refresh">` is a redirect: the published address would stop being the '
            + 'page. The row forbids the token outright, so any spelling of it is a red',
    },
    {
        id: 'form',
        pattern: /<form\b/gi,
        why: 'a form is a way to collect something. This policy states that nothing is collected, and a '
            + 'form on it would contradict the page it sits on',
    }
];

// ---------------------------------------------------------------------------
// the artifact: it exists, and it is the committed one
// ---------------------------------------------------------------------------

test('T-06 DoD 1: docs/store/privacy-policy.html is a committed file, and HEAD carries these bytes', () => {
    const onDisk = pageBytes();

    const inHead = spawnSync('git', ['cat-file', 'blob', 'HEAD:' + HTML_RELATIVE],
        { cwd: root, maxBuffer: 8 * 1024 * 1024 });

    if (inHead.error !== undefined || inHead.status !== 0) {
        // Legal in one situation only: the red run points QA_REPO_ROOT at a throwaway copy that holds
        // the page and nothing else, and a copy is not a git checkout. In the suite the root is the
        // repository, where this has to work - a git that cannot answer means the "committed" half of
        // DoD 1 was not checked at all, and that must not pass silently.
        const detail = inHead.error !== undefined
            ? 'git could not be started: ' + String(inHead.error)
            : 'git cat-file exited ' + inHead.status + ': ' + String(inHead.stderr ?? '').trim();
        assert.equal(overridden, true,
            'could not read HEAD:' + HTML_RELATIVE + ' in ' + root + ' - ' + detail + '. T-06 DoD 1 says '
            + 'the generator WRITES this page and the task COMMITS it: a page that only exists in the '
            + 'working tree is not the artifact a review or a release holds');
        console.log('# T-06 DoD 1: ' + root + ' is a throwaway copy, not a git checkout, so the '
            + '"HEAD carries these bytes" half was not run in this invocation (QA_REPO_ROOT=' + root + ')');
        return;
    }

    const inHeadBytes = inHead.stdout;
    assert.ok(Buffer.isBuffer(inHeadBytes) && inHeadBytes.length > 0,
        'git cat-file blob printed nothing for HEAD:' + HTML_RELATIVE + ', so there is nothing to compare');

    assert.equal(onDisk.equals(inHeadBytes), true,
        'the working copy of ' + HTML_RELATIVE + ' is not the blob HEAD carries (' + onDisk.length
        + ' bytes on disk vs ' + inHeadBytes.length + ' in HEAD). Two possibilities, and both are the '
        + 'same defect for the published page: the generated page was edited after it was committed, or '
        + 'the committed page was not regenerated after the policy text moved. Either way the file the '
        + 'store listing points at is not the file this repository reviewed. Run '
        + '`node compatibility/build/build-store-docs.mjs`, commit the result, and republish the address');

    console.log('# T-06 DoD 1: ' + HTML_RELATIVE + ' is HEAD\'s blob, ' + onDisk.length + ' bytes');
});

// ---------------------------------------------------------------------------
// DoD 2, the positive half: the page declares itself
// ---------------------------------------------------------------------------

test('T-06 DoD 2: the page declares its doctype, its encoding, its language, and carries its styles inline', () => {
    const bytes = pageBytes();

    // The doctype, as the first bytes of the file. A leading byte-order mark or a blank line here is a
    // real defect, not a formatting taste: a browser that does not see the doctype renders in quirks
    // mode, and the first bytes are what a fetcher's sniffing looks at.
    assert.equal(bytes.subarray(0, 15).toString('latin1'), '<!DOCTYPE html>',
        'the first 15 bytes of ' + HTML_RELATIVE + ' are not `<!DOCTYPE html>` (they are '
        + JSON.stringify(bytes.subarray(0, 15).toString('latin1')) + '). Without the doctype first a '
        + 'browser falls back to quirks mode, and a UTF-8 BOM or a blank line before it is exactly what '
        + 'pushes it out of first place');

    const text = bytes.toString('utf8');

    // `<meta charset>`: present, and naming the encoding the bytes really are. The alternative spelling
    // (`http-equiv="content-type"`) is not needed by any target of a policy page published today; the
    // declaration is required, and it has to say UTF-8 because the bytes are UTF-8.
    const charset = /<meta\b[^>]*\bcharset\s*=\s*["']?\s*([a-z0-9_.:-]+)/i.exec(text);
    assert.notEqual(charset, null,
        'the page carries no `<meta charset>` declaration. The text is Chinese; a page published without '
        + 'a declared encoding is decoded by guesswork, and a wrong guess is mojibake in the one document '
        + 'whose job is to be read');
    assert.equal(charset[1].toLowerCase(), 'utf-8',
        'the page declares charset=' + JSON.stringify(charset[1]) + ', but the bytes on disk are UTF-8. A '
        + 'declaration that disagrees with the bytes is worse than none: the reader\'s browser decodes the '
        + 'Chinese text as something else');

    // `<html lang="zh-CN">`: the language sits on the <html> element itself, not on a wrapper, because
    // that attribute is what a reader's tools and a reviewer's analyser read.
    const htmlTag = /<html\b([^>]*)>/i.exec(text);
    assert.notEqual(htmlTag, null,
        'the page has no `<html>` start tag, so there is no element to carry the document language');
    assert.match(htmlTag[1], /\blang\s*=\s*["']zh-CN["']/i,
        'the `<html>` element does not carry `lang="zh-CN"` (its attributes are ' + JSON.stringify(htmlTag[1])
        + '). The policy text is Chinese and the row names `zh-CN`; a language declared on some inner '
        + 'element, or not at all, is not the declaration DoD 2 asks for');

    // Styles inline: a `<style>` element inside the file, carrying actual rules. An empty `<style></style>`
    // would satisfy "the tag is there" while the page rendered as unstyled text, so the rules are counted.
    const style = /<style\b[^>]*>([\s\S]*?)<\/style>/i.exec(text);
    assert.notEqual(style, null,
        'the page carries no `<style>` element. "Self-contained" means the published file is the whole '
        + 'page: with no inline styles the document depends on either a stylesheet it does not have or '
        + 'on the browser default, and the row asks for the styles to be inline');
    const rules = style[1].match(/[^{}\s][^{}]*\{[^}]*\}/g) ?? [];
    assert.ok(rules.length >= 3,
        'the inline `<style>` block holds ' + rules.length + ' CSS rule(s), which cannot be the page\'s '
        + 'styling:\n' + style[1].trim().slice(0, 400));
    assert.ok(/body\s*\{/.test(style[1]),
        'the inline `<style>` block has no `body { … }` rule, so it does not style the text the page is '
        + 'made of:\n' + style[1].trim().slice(0, 400));

    console.log('# T-06 DoD 2: doctype at byte 0, charset=' + charset[1].toLowerCase() + ', '
        + 'lang on <html>, ' + rules.length + ' inline CSS rule(s)');
});

// ---------------------------------------------------------------------------
// DoD 2, the negative half: nothing live, and the detectors are alive
// ---------------------------------------------------------------------------

test('T-06 DoD 2: each forbidden pattern catches the thing it names, and only that', () => {
    // A fabricated page per pattern. Not a copy of anything in the repository: this is what proves the
    // pattern is not dead, and it is why "zero matches" below is evidence rather than a tautology.
    const carries = {
        'script': '<!DOCTYPE html><html><body><script>window.track=1;</script></body></html>',
        'link': '<!DOCTYPE html><html><head><link rel="stylesheet" href="https://example.invalid/a.css">'
            + '</head><body></body></html>',
        'remote image': '<p><img src="http://example.invalid/pixel.png" alt=""></p>',
        'refresh': '<meta http-equiv="refresh" content="0;url=https://example.invalid/">',
        'form': '<form action="https://example.invalid/collect"><input name="e"></form>'
    };

    for (const { id, pattern } of FORBIDDEN) {
        const fixture = carries[id];
        assert.equal(typeof fixture, 'string',
            'the case has no fixture for the ' + id + ' pattern, so that pattern is never shown to work');
        assert.ok(matchesOf(fixture, pattern).length >= 1,
            'the ' + id + ' detector did not fire on a page that plainly carries it: ' + fixture);
    }

    // And the remote-image pattern must NOT fire on the two self-contained ways to put an image in a
    // page, or it would be a ban on images rather than a ban on fetching one.
    const IMAGE = FORBIDDEN.find((entry) => entry.id === 'remote image').pattern;
    for (const inline of [
        '<img src="data:image/png;base64,iVBORw0KGgo=">',
        '<img src="icon.png">',
        '<img src="/store/pixel.png">'
    ]) {
        assert.equal(matchesOf(inline, IMAGE).length, 0,
            'the remote-image detector fired on ' + inline + ', which fetches nothing: the rule is about '
            + 'an image that comes from another host, not about images');
    }

    console.log('# T-06 DoD 2: 5 forbidden patterns, each fired on its own fixture; the image pattern '
        + 'ignores data: and relative sources');
});

test('T-06 DoD 2: the committed page carries none of the five things it must not', () => {
    const text = pageText();
    assert.ok(text.length > 1000,
        'the page is ' + text.length + ' characters, which is too small to be the policy - "no <script> in '
        + 'it" is trivially true of a page that says nothing');

    for (const { id, pattern, why } of FORBIDDEN) {
        const found = matchesOf(text, pattern);
        const where = found.map((hit) => around(text, hit.index)).join('\n  ');
        assert.equal(found.length, 0,
            'the committed ' + HTML_RELATIVE + ' carries ' + found.length + ' match(es) of ' + id + ': '
            + JSON.stringify(found.map((hit) => hit.text)) + '\n  ' + where + '\n' + why);
    }

    console.log('# T-06 DoD 2: 0 matches for <script>, <link>, a remote <img src>, refresh and <form> in '
        + text.length + ' characters of the committed page');
});

// ---------------------------------------------------------------------------
// DoD 1, the command: `--check` exits 0, and it really checked this page
// ---------------------------------------------------------------------------

test('T-06 DoD 1: `node compatibility/build/build-store-docs.mjs --check` exits 0 and writes nothing', () => {
    if (!existsSync(generatorPath)) {
        // Same legitimate exception as the HEAD half: a throwaway copy holds the page, not the toolchain.
        assert.equal(overridden, true,
            'there is no ' + generatorRelative + ' at ' + generatorPath + ', and DoD 1 names that command '
            + 'as the check of "the committed page is the generated page"');
        console.log('# T-06 DoD 1: ' + generatorRelative + ' is not in this fixture tree, so the '
            + 'exit-code half was not run in this invocation (QA_REPO_ROOT=' + root + ')');
        return;
    }

    const before = pageBytes();

    // The row's command, spelled the way the row spells it, run as a child process: what CI and a
    // reader would run, not an in-process call to `main()` with the arguments this case chose.
    const child = spawnSync(process.execPath, [generatorPath, '--check'], { cwd: root, encoding: 'utf8' });
    assert.equal(child.error, undefined, 'node could not be started: ' + String(child.error));
    const output = (child.stdout ?? '') + (child.stderr ?? '');

    assert.equal(child.status, 0,
        '`node ' + generatorRelative + ' --check` exited ' + child.status + ' on ' + root + '. T-06 DoD 1 '
        + 'requires exit 0: the committed page is the one the source renders, by the ADR 0017 rules. '
        + 'It said:\n' + output.slice(0, 3000));

    // Exit 0 must be the check's own verdict, not a run that decided there was nothing to compare.
    assert.match(output, /build-store-docs: check ok/,
        'the command exited 0 but did not print its "check ok" line, so it is not evidence that the page '
        + 'was compared with anything:\n' + output.slice(0, 3000));

    assert.equal(pageBytes().equals(before), true,
        '`--check` rewrote ' + HTML_RELATIVE + '. It is the read-only half of the command: a check that '
        + 'rewrites the file it is checking hides exactly the drift it exists to find, and a review would '
        + 'be looking at bytes nobody generated');

    console.log('# T-06 DoD 1: --check exited 0 on ' + root + ' and ' + HTML_RELATIVE + ' is byte-identical '
        + 'afterwards (' + before.length + ' bytes)');
});
