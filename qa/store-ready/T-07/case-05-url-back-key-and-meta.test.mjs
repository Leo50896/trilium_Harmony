// T-07 DoD 6,7,8 — the licence section offers `APP_META.agplSourceUrl` itself (never upstream's
// repository), the back key answers `true` and closes the page without ever reaching the app while the
// page is open and forwards the press unchanged when it is closed, and `60-about-meta.js`'s `version`
// and `appNameEn` are the two manifests' values character for character.
//
// Where each half comes from, and why this case is at this level:
//
//   DoD 6 - the address.  ADR 0016 §5 makes the address of the corresponding source of THIS modified
//   build a different thing from the unmodified upstream project, and PRD R4 leaves the public place
//   for it undecided, so the page prints the offer document's own string. Two readings are checked
//   here and neither can stand in for the other: (a) the element the reader copies is
//   `APP_META.agplSourceUrl` byte for byte, and it is not upstream's repository; (b) the element takes
//   that value from the data the page is rendered with - so a URL typed into the template, which would
//   pass (a) on the day it happened to match, fails (b), and an empty value stays empty instead of
//   falling back to somebody's address.
//
//   DoD 7 - the back key.  `wrapHandleBack` is the page side of `host/BackKey.ets:72-80`: the host
//   reads `true` as "the page handled the press". This case drives the exported wrapper with its OWN
//   fake `window` - a plain object, no DOM in it, because the property the host reads is the whole of
//   what the wrapper touches. What that buys is the ability to count: the app's own handler is asked
//   zero times while the page is open, and exactly the arguments and the answer it gave come back when
//   it is closed. `install()`'s wiring of its own `isOpen`/`close` into this wrapper is the
//   engineer's `case-01` (and DoD 1's path); the closure-removes-the-page half below is observed on a
//   real tree, through a document small enough to read.
//
//   DoD 8 - the two numbers.  The page must not invent its version or its name: `AppScope/app.json5`
//   owns the version, `AppScope/resources/base/element/string.json` owns the name the store listing
//   shows. Both files are read here from the repository, parsed by this case, and compared to the
//   module's own constants - byte for byte, so an NBSP or a full-width digit where an ASCII one belongs
//   is a red and not a "looks the same".
//
// No native `document` and no device is involved anywhere here: this case builds nothing, runs no
// `hdc` command and touches no build output (qa/gaps.md G1/G6 keep those out of the shared suite).
// Nothing is written: every folder the case needs is in memory.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { renderAboutPage, wrapHandleBack } from '../../../compatibility/overlay/standalone/62-about.js';
import { APP_META } from '../../../compatibility/overlay/standalone/60-about-meta.js';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, '..', '..', '..');

/** Upstream's own repository. It is the unmodified project, and never this build's corresponding source. */
const UPSTREAM_REPOSITORY = 'https://github.com/TriliumNext/Trilium';

// ---------------------------------------------------------------------------
// A document small enough to read
// ---------------------------------------------------------------------------

/**
 * The least a document needs to be for `renderAboutPage` to build into it: `createElement`,
 * `appendChild`, `removeChild`, `parentNode`, `className`, and a `textContent` that behaves like the
 * DOM's - a container says its children's text, joined, so "what the licence section says" is what a
 * reader sees rather than a field somebody set.
 */
function fakeDocument() {
    function makeNode(tagName) {
        let ownText = null;
        const node = {
            tagName: String(tagName).toUpperCase(),
            className: '',
            childNodes: [],
            parentNode: null,
            appendChild(child) {
                if (child.parentNode) {
                    child.parentNode.removeChild(child);
                }
                child.parentNode = node;
                node.childNodes.push(child);
                return child;
            },
            removeChild(child) {
                const at = node.childNodes.indexOf(child);
                if (at < 0) {
                    throw new Error('removeChild: not a child of this node');
                }
                node.childNodes.splice(at, 1);
                child.parentNode = null;
                return child;
            }
        };
        Object.defineProperty(node, 'textContent', {
            enumerable: true,
            get() {
                if (ownText !== null) {
                    return ownText;
                }
                return node.childNodes.map((child) => child.textContent).join('');
            },
            set(value) {
                ownText = value === null || value === undefined ? '' : String(value);
                node.childNodes.length = 0;
            }
        });
        return node;
    }
    return { createElement: (tagName) => makeNode(tagName), body: makeNode('body') };
}

/** Every node of the tree, root first - the page is a tree of elements and no text nodes. */
function eachNode(root, visit) {
    visit(root);
    for (const child of root.childNodes) {
        eachNode(child, visit);
    }
}

/** The class list of a node as words, so `'tn-about-source'` matches and `'tn-about-source-x'` does not. */
function classesOf(node) {
    return typeof node.className === 'string' ? node.className.split(/\s+/u).filter(Boolean) : [];
}

/** Every node at or below `root` carrying `name` in its class list. */
function nodesWithClass(root, name) {
    const found = [];
    eachNode(root, (node) => {
        if (classesOf(node).includes(name)) {
            found.push(node);
        }
    });
    return found;
}

// ---------------------------------------------------------------------------
// "Character for character", said in a way that can fail
// ---------------------------------------------------------------------------

/** The value as the bytes a file would hold, so a look-alike character cannot pass for the real one. */
function utf8(value) {
    return Buffer.from(String(value), 'utf8');
}

/**
 * Asserts `actual` is `expected`, and does it in the order that shows what was checked: same number of
 * characters, same UTF-8 bytes, then the strings themselves. A comparison that stopped at the string
 * would still be right; this one also says an NBSP is not a space.
 */
function assertCharacterForCharacter(actual, expected, what) {
    assert.equal(typeof actual, 'string', what + ' — the value under test is a string');
    assert.equal(typeof expected, 'string', what + ' — the value it must equal is a string');
    assert.ok(expected.length > 0, what + ' — an empty expected value would make this comparison vacuous');
    assert.equal([...actual].length, [...expected].length,
        what + ' — the two hold the same number of characters (' + [...actual].length + ' vs '
        + [...expected].length + ')');
    assert.ok(utf8(actual).equals(utf8(expected)),
        what + ' — the two are the same bytes in UTF-8, so no full-width or unwrapped character is '
        + 'standing in for the real one');
    assert.equal(actual, expected, what + ' — character for character');
}

// ---------------------------------------------------------------------------
// The manifests, read by this case rather than by the product's reader
// ---------------------------------------------------------------------------

/**
 * Strips `//` and block comments outside strings, so a manifest that gains a comment is still read
 * instead of failing to parse. String-aware on purpose: a `//` inside a value is part of the value.
 */
function stripComments(text) {
    let out = '';
    let inString = false;
    let quote = '"';
    for (let at = 0; at < text.length; at += 1) {
        const ch = text[at];
        if (inString) {
            out += ch;
            if (ch === '\\') {
                at += 1;
                out += text[at] ?? '';
            } else if (ch === quote) {
                inString = false;
            }
            continue;
        }
        if (ch === '"' || ch === '\'') {
            inString = true;
            quote = ch;
            out += ch;
            continue;
        }
        if (ch === '/' && text[at + 1] === '/') {
            while (at < text.length && text[at] !== '\n') {
                at += 1;
            }
            out += '\n';
            continue;
        }
        if (ch === '/' && text[at + 1] === '*') {
            at += 2;
            while (at < text.length && !(text[at] === '*' && text[at + 1] === '/')) {
                at += 1;
            }
            at += 1;
            out += ' ';
            continue;
        }
        out += ch;
    }
    return out;
}

/** One manifest, as its bytes and as its value - the bytes are what makes "it is in the file" checkable. */
function readManifest(relativePath) {
    const absolutePath = join(repoRoot, ...relativePath.split('/'));
    let text;
    try {
        text = readFileSync(absolutePath, 'utf8');
    } catch (error) {
        assert.fail(relativePath + ' cannot be read: ' + error.message);
    }
    let parsed;
    try {
        parsed = JSON.parse(text);
    } catch {
        try {
            parsed = JSON.parse(stripComments(text).replace(/,\s*([}\]])/gu, '$1'));
        } catch (error) {
            assert.fail(relativePath + ' is not readable JSON/JSON5: ' + error.message);
        }
    }
    return { relativePath, text, parsed };
}

/** `string[] → { name: 'app_name', value }` out of a HarmonyOS `string.json`. */
function resourceValue(manifest, name) {
    const entries = Array.isArray(manifest.parsed.string) ? manifest.parsed.string : [];
    const hit = entries.find((entry) => entry && entry.name === name);
    assert.ok(hit, manifest.relativePath + ' has no `string` entry named `' + name + '`');
    return hit.value;
}

// ---------------------------------------------------------------------------
// DoD 6 - the address of the corresponding source
// ---------------------------------------------------------------------------

test('the licence section offers `APP_META.agplSourceUrl` itself, character for character, and not upstream\'s repository', () => {
    const doc = fakeDocument();
    const root = renderAboutPage(doc); // the real default data: no `data` argument, as the app calls it

    const sections = nodesWithClass(root, 'tn-about-licence');
    assert.ok(sections.length >= 1,
        'the page has a licence section (`tn-about-licence`), so "the address is in it" is a statement '
        + 'about a place rather than about the page as a whole');

    assert.equal(typeof APP_META.agplSourceUrl, 'string', '`APP_META.agplSourceUrl` is a string');
    assert.ok(APP_META.agplSourceUrl.length > 0, 'an empty address is not an offer of anything');
    assert.notEqual(APP_META.agplSourceUrl, UPSTREAM_REPOSITORY,
        'the value the page copies is not `' + UPSTREAM_REPOSITORY + '`: that address is the '
        + 'UNMODIFIED project, and what AGPL-3.0 entitles a user of this build to is THIS build\'s '
        + 'source (ADR 0016 §5)');

    for (const section of sections) {
        const addresses = nodesWithClass(section, 'tn-about-source');
        assert.ok(addresses.length >= 1,
            'the address is an element of its own (`tn-about-source`), so "the page shows it" is a '
            + 'claim about a node and a reader can copy exactly it');

        for (const address of addresses) {
            assertCharacterForCharacter(address.textContent, APP_META.agplSourceUrl,
                'the licence section\'s address against `APP_META.agplSourceUrl`');
            assert.equal(address.childNodes.length, 0,
                'nothing else is in that element: no label, no second address, no markup around it');
            assert.notEqual(address.textContent, UPSTREAM_REPOSITORY,
                'and the address element does not hold upstream\'s repository in its place');
        }

        assert.equal(section.textContent.includes(UPSTREAM_REPOSITORY), false,
            'the licence section never presents upstream\'s own repository as this build\'s '
            + 'corresponding source - not in the address element and not in the prose around it');
    }
});

test('the address comes from the data the page is rendered with, so a URL typed into the template cannot pass for it', () => {
    const doc = fakeDocument();

    // A value nothing could be hard-coded to match. If the element's text were a URL written into
    // `62-about.js` rather than `data.agplSourceUrl`, this is where that shows.
    const sentinel = 'urn:qa:M2-19:the-source-of-this-build';
    const withSentinel = nodesWithClass(renderAboutPage(doc, { ...APP_META, agplSourceUrl: sentinel }),
        'tn-about-source');
    assert.ok(withSentinel.length >= 1, 'the address element is still built when the data says something else');
    for (const address of withSentinel) {
        assertCharacterForCharacter(address.textContent, sentinel,
            'the address element against an `agplSourceUrl` this case chose');
    }

    // And an empty value stays empty: a `data.agplSourceUrl || <some url>` fallback is the other way a
    // URL can be offered without anybody deciding to offer it.
    const withBlank = nodesWithClass(renderAboutPage(doc, { ...APP_META, agplSourceUrl: '' }),
        'tn-about-source');
    assert.ok(withBlank.length >= 1, 'the address element exists even when the value is empty');
    for (const address of withBlank) {
        assert.equal(address.textContent, '',
            'an empty `agplSourceUrl` renders as nothing at all, not as a fallback address: whatever '
            + 'the page offers, somebody decided to offer it');
    }
});

// ---------------------------------------------------------------------------
// DoD 7 - the back key
// ---------------------------------------------------------------------------

test('while the page is open, a back press answers `true`, takes the page off the document and never reaches the app', () => {
    const doc = fakeDocument();
    let page = renderAboutPage(doc);
    doc.body.appendChild(page);

    const win = {}; // my own window: a plain object holding the one property the host reads
    const appCalls = [];
    const appHandler = (...args) => {
        appCalls.push(args);
        return 'the app answered';
    };
    win.__triliumHandleBack = appHandler;

    const asTheAppLeftIt = Object.getOwnPropertyDescriptor(win, '__triliumHandleBack');
    assert.equal(typeof asTheAppLeftIt.get, 'undefined',
        'before the wrap the property is a plain data property, as the app assigned it');
    assert.equal(asTheAppLeftIt.value, appHandler, 'and it holds the app\'s own function');

    const closes = [];
    wrapHandleBack(win, () => page !== null, () => {
        closes.push('close');
        doc.body.removeChild(page);
        page = null;
    });

    // "It answers" alone would also be satisfied by a wrapper that was never installed, so the
    // replacement itself is asserted first, and asserted as an accessor: the getter is what the host
    // reads, the setter is what keeps a handler the app installs later (`glob.ts` runs after an
    // `await`) from pushing the page out of the way with no visible symptom.
    const asThePageLeftIt = Object.getOwnPropertyDescriptor(win, '__triliumHandleBack');
    assert.equal(typeof asThePageLeftIt.get, 'function', 'the property is now an accessor with a getter');
    assert.equal(typeof asThePageLeftIt.set, 'function', 'and with a setter, so a later assignment lands instead of replacing');
    assert.equal(asThePageLeftIt.configurable, true, 'and it can be put back (`restore()`, and the next wrap)');
    assert.equal(typeof win.__triliumHandleBack, 'function', 'reading it gives a function');
    assert.notEqual(win.__triliumHandleBack, appHandler,
        'and not the app\'s function: without this, every assertion below would be about the app '
        + 'rather than about the page');

    assert.equal(win.__triliumHandleBack(), true,
        'the press is answered exactly `true` - the host reads `true` as "handled" (`BackKey.ets:72-80`) '
        + 'and anything else falls through to the note underneath');
    assert.deepEqual(closes, ['close'], 'the page is closed - once - and only the page is closed');
    assert.equal(page, null, 'the page is off the screen');
    assert.equal(doc.body.childNodes.length, 0, 'and nothing of it is left behind in the document');
    assert.deepEqual(appCalls, [],
        'the app\'s own handler is not called at all while the page is open: the press belonged to the '
        + 'page the user was looking at');

    // The same action a second time, now with the page closed: the press is the app's again.
    assert.equal(win.__triliumHandleBack('second press'), 'the app answered',
        'with the page closed the press is forwarded and the app\'s answer comes back');
    assert.deepEqual(appCalls, [['second press']], 'the app received the press unchanged');
    assert.deepEqual(closes, ['close'], 'and no second close happened');
});

test('with the page closed the press is forwarded unchanged: the same arguments, the same answer', () => {
    const win = {};
    const heard = [];
    const token = Symbol('press');
    const payload = { source: 'hardware key' };
    const answer = { handled: false };

    const appHandler = function appHandler() {
        heard.push([...arguments]);
        return answer;
    };
    win.__triliumHandleBack = appHandler;

    let asked = 0;
    wrapHandleBack(win, () => {
        asked += 1;
        return false;
    }, () => {
        throw new Error('close() must not run while the page is closed: there is nothing to close');
    });

    assert.notEqual(win.__triliumHandleBack, appHandler, 'the wrapper really is in front of the app');

    assert.equal(win.__triliumHandleBack(token, payload), answer,
        'the answer is handed back as it came - the same object, not a copy and not a `true`/`false` '
        + 'summary of it ("原样转发")');
    assert.equal(heard.length, 1, 'the app was called, once');
    assert.equal(heard[0][0], token, 'the first argument is the same symbol');
    assert.equal(heard[0][1], payload, 'the second is the same object');
    assert.equal(asked, 1, 'and the page was asked, once, whether it is open');

    // The second press asks again rather than remembering the answer: the page can open between two
    // presses, and a cached `false` would trap the user inside the note.
    assert.equal(win.__triliumHandleBack(), answer, 'a second press is forwarded too');
    assert.equal(heard.length, 2, 'the app was called a second time');
    assert.equal(asked, 2, 'and the page was asked again, so "is the page open" is read per press');
});

test('with no app handler installed the press is never answered `handled`', () => {
    const win = {}; // nothing to forward to: the app has not installed its handler yet
    let open = true;

    wrapHandleBack(win, () => open, () => {
        assert.equal(open, true, 'close() runs while the page is open, and only then');
        open = false;
    });

    assert.equal(win.__triliumHandleBack(), true, 'while the page is open the page answers, handler or not');
    assert.equal(open, false, 'and it closes the page');

    let answer;
    assert.doesNotThrow(() => {
        answer = win.__triliumHandleBack();
    }, 'a press with nothing to forward to must not throw through the host\'s call');
    assert.notEqual(answer, true,
        'and it must not be reported as handled: a `true` the page does not own swallows the back key '
        + 'at the tree root and traps the user in whatever is on screen');
});

test('an app handler installed after the wrap is the one that answers, and the page still answers first while it is open', () => {
    const win = {};
    let open = false;
    wrapHandleBack(win, () => open, () => {
        open = false;
    });

    // `apps/client/src/desktop.ts` calls `glob.setupGlobs()` after an `await`, so the real app can
    // install its handler after this page has taken the property.
    const late = (first, second) => 'late:' + first + second;
    win.__triliumHandleBack = late;

    assert.notEqual(win.__triliumHandleBack, late,
        'the late assignment landed in the wrapper instead of replacing it: a plain reassignment here '
        + 'would silently stop the page answering the back key');
    assert.equal(win.__triliumHandleBack('a', 'b'), 'late:ab',
        'with the page closed the late handler answers, with its arguments and its answer unchanged');

    open = true;
    assert.equal(win.__triliumHandleBack('a', 'b'), true,
        'and while the page is open the page still answers first, having closed itself');
    assert.equal(open, false, 'the page was closed by that press');
});

test('no window at all: the wrapper is inert instead of throwing', () => {
    for (const win of [null, undefined]) {
        let wrapped;
        assert.doesNotThrow(() => {
            wrapped = wrapHandleBack(win, () => true, () => { });
        }, 'there is no window under Node, and asking for the wrapper must not be an error');
        assert.equal(wrapped.handle, null, 'with no window there is no handler to hand back');
        assert.equal(typeof wrapped.restore, 'function', 'and a restore that can be called on nothing');
        assert.doesNotThrow(() => wrapped.restore(), 'which does nothing rather than throwing');
    }
});

// ---------------------------------------------------------------------------
// DoD 8 - the two values the page copies out of the manifests
// ---------------------------------------------------------------------------

test('`60-about-meta.js` copies the version and the English name from the two manifests, character for character', () => {
    const app = readManifest('AppScope/app.json5');
    const base = readManifest('AppScope/resources/base/element/string.json');

    assert.ok(app.parsed.app, 'AppScope/app.json5 has an `app` block');
    assert.equal(typeof app.parsed.app.versionName, 'string',
        'AppScope/app.json5 → `app.versionName` is a string');

    const baseName = resourceValue(base, 'app_name');
    assert.equal(typeof baseName, 'string', 'the `base` catalogue\'s `app_name` is a string');

    // The value compared is the value in the file, not something this case assembled: if the reader
    // above went looking in the wrong place, this is where that shows.
    assert.ok(app.text.includes(app.parsed.app.versionName),
        'the version compared is a value that is really in AppScope/app.json5');
    assert.ok(base.text.includes(baseName),
        'the name compared is a value that is really in AppScope/resources/base/element/string.json');

    assertCharacterForCharacter(APP_META.version, app.parsed.app.versionName,
        '`APP_META.version` against `AppScope/app.json5` → `app.versionName` - a page that disagrees '
        + 'with the manifest is the first thing a store reviewer notices');
    assertCharacterForCharacter(APP_META.appNameEn, baseName,
        '`APP_META.appNameEn` against `AppScope/resources/base/element/string.json` → `app_name` - '
        + 'this is the name the store listing shows');

    // Look-alike characters are the reason "character for character" is said byte for byte above; the
    // two values a reader copies also carry no padding that would survive a copy and paste.
    for (const [label, value] of [['APP_META.version', APP_META.version],
        ['APP_META.appNameEn', APP_META.appNameEn]]) {
        assert.equal(/[\u00A0\u200B\uFEFF\u3000]/u.test(value), false,
            label + ' carries no no-break space, zero-width space, byte-order mark or ideographic space');
        assert.equal(value, value.trim(), label + ' has no leading or trailing whitespace');
        assert.ok(value.length > 0, label + ' is not empty');
    }
});
