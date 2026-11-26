// Unit case T-31 - the camera and the album belong to the attach menu, and to nothing else.
//
// Task row: `docs/tasks/tasks.md`, T-31 (M5 DoD 4/5/8/9). The task owns three files and this case
// measures all three:
//
//   - `compatibility/overlay/standalone/45-pick-image.js` (T-13's page half): which of the app's own
//     attach-menu rows ask for a picture, what a tap on one does, and what a failure says. Driven
//     through `install(deps)` with a fake page that draws the menu, the way
//     `qa/T-13/pick-image-shape.test.mjs` drives it.
//   - `compatibility/overlay/standalone/46-pick-image.css`: the file kept its slot in the overlay (the
//     build injects it by name) and, since T-01 removed the two entries it dressed, holds no style
//     rule at all. Read as text, because "no rule" is the claim, and a stylesheet read is what can
//     prove it.
//   - this file.
//
// Three facts make this case's shape what it is, and the first two are the ones T-01 changed.
//
// 1. **There is no control of our own any more.** T-13 mounted two entries and T-31 moved them into
//    the head of the editor's toolbar island (`.classic-toolbar-island`), which upstream renders only
//    while a *text* note is being edited; the tree screen had no entry because it had no island. T-01
//    removed both entries outright: the editor's attach menu already draws a "相机"/"Camera" row and
//    an "图像"/"Image" row (`mobile_toolbar_items.ts`, `createAttachDropdown`), and this overlay
//    answers those rows instead of mounting anything. So DoD 5's first half - "the tree screen offers
//    no camera and no album" - is now true for a stronger reason than an island being absent: this
//    file creates no node at all, in any page, on any layout.
//
// 2. **Nothing waits for anything.** The row used to be built once and wait, hidden, for the island a
//    text note would bring, which needed a `MutationObserver` over the whole subtree - and a render
//    that wrote into the page fed that observer, which is how the phone once stopped painting. With no
//    row to mount there is no observer and no render, so that failure cannot come back.
//
// 3. **A cancel is still not a failure** (T-13 DoD 5): a cancel puts nothing in the note and reports
//    nothing, and a failure carries the host's own `E_…` name to the page's log. That is DoD 4, and it
//    is the one place where this file can be wrong without looking wrong.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, '..', '..');
const overlayRoot = join(repoRoot, 'compatibility', 'overlay', 'standalone');
const gluePath = join(overlayRoot, '45-pick-image.js');
const cssPath = join(overlayRoot, '46-pick-image.css');
/** The stylesheet next to it, which still dresses a screen: the positive control for the CSS reader. */
const siblingCssPath = join(overlayRoot, '57-mobile-tree.css');

/** The class upstream puts on the island (`packages/.../text/mobile_editor_toolbar.tsx`), now unused. */
const ISLAND_CLASS = 'classic-toolbar-island';

/** A `data:`-free base64 alphabet: `'QUJD'` is three bytes (0x41 0x42 0x43). */
const THREE_BYTES = 'QUJD';

/** Comment text may name things the code may not; every source assertion strips comments first. */
function stripComments(source) {
    return source
        .replace(/\/\*[\s\S]*?\*\//g, ' ')
        .replace(/(^|[^:\\])\/\/.*$/gm, '$1');
}

/** One file, comments stripped, with a named assertion when it is not there yet. */
function code(path) {
    assert.ok(existsSync(path), 'the file is missing: ' + path);
    return stripComments(readFileSync(path, 'utf8'));
}

async function loadOverlay() {
    assert.ok(existsSync(gluePath), 'the pick-image glue is missing: ' + gluePath);
    return await import(pathToFileURL(gluePath).href);
}

const overlay = await loadOverlay();

// ---------------------------------------------------------------------------
// DoD 1 - nothing is mounted: no entry, no island, no observer
// ---------------------------------------------------------------------------

test('DoD 1: the file mounts nothing - it names no pick entry, no island and no way to create a node', () => {
    const source = code(gluePath);

    assert.equal(/tn-pick/.test(source), false,
        'the code names a #tn-pick-* id: those ids were the two toolbar entries, and T-01 deleted them');
    assert.equal(/createElement|appendChild|insertBefore|innerHTML/.test(source), false,
        'the code can create a DOM node: the two picture rows are the attach menu\'s own, and this ' +
        'file contributes no element to any page');
    assert.equal(/querySelector/.test(source), false,
        'the code looks a node up by selector: there is nothing to find and nowhere to put it');
    assert.equal(new RegExp(ISLAND_CLASS).test(source), false,
        'the code still names ' + ISLAND_CLASS + ': the row that lived in the island is gone, so the ' +
        'island is no longer this file\'s business');

    // "Only in a comment" is the honest boundary: prose may still explain where the entries used to
    // be, because prose mounts nothing. The count is printed so a reader can tell the two apart.
    const inProse = (readFileSync(gluePath, 'utf8').match(new RegExp(ISLAND_CLASS, 'g')) ?? []).length;
    console.log('# ' + ISLAND_CLASS + ': ' + inProse + ' occurrence(s) in the file, 0 in the code');
});

test('DoD 1: install() creates no element and writes nothing into the page - one listener is its whole surface', () => {
    const page = makeMenuPage({ rows: ['相机', '图像'] });
    const handle = overlay.install({
        window: makeWindow(page),
        document: page,
        kit: { pickImage: async () => emptyAnswer() },
        insert: async () => { },
        log: silentLog
    });

    assert.ok(page.writes() > 0,
        'precondition: this page counts writes, so a zero below means the glue wrote nothing rather ' +
        'than the counter being blind');
    assert.equal(page.created, 0,
        'install() asked the document for ' + page.created + ' element(s): mounting a row would start here');
    assert.equal(page.writes(), page.baseline(),
        'install() wrote ' + (page.writes() - page.baseline()) + ' time(s) into the page: nothing ' +
        'about a menu row needs the DOM touched, and a write here would wake any observer a later ' +
        'change installs');
    assert.equal(page.getElementById('tn-pick-camera'), null, 'and no #tn-pick-camera exists to find');
    assert.equal(page.getElementById('tn-pick-album'), null, 'nor a #tn-pick-album');

    assert.equal(page.listenerCount(), 1,
        'install() left ' + page.listenerCount() + ' listener(s): the whole surface of this file is one ' +
        'capturing click listener on the document');
    assert.equal(typeof handle.destroy, 'function', 'install() hands back the one thing it made');
    handle.destroy();
    assert.equal(page.listenerCount(), 0, 'and destroy() takes it away again');
});

test('DoD 1: nothing observes the page, so no render can feed itself', () => {
    const page = makeMenuPage({ rows: ['相机'] });
    const win = makeWindow(page);
    const handle = overlay.install({
        window: win,
        document: page,
        kit: { pickImage: async () => emptyAnswer() },
        insert: async () => { },
        log: silentLog
    });

    assert.equal(win.observers, 0,
        'install() constructed ' + win.observers + ' MutationObserver(s): the observer existed to notice ' +
        'the toolbar island arriving, and there is no row to mount when it does. A render that wrote ' +
        'into the page used to wake that observer, which is how the phone once stopped painting');
    assert.equal(/MutationObserver/.test(code(gluePath)), false,
        'the code still mentions MutationObserver, so something may still be watching the whole subtree');

    // The counter is not blind: one construction is what install() would have been counted for.
    new win.MutationObserver(() => { });
    assert.equal(win.observers, 1,
        'the fixture counts MutationObserver constructions, so the zero read above is a real zero');
    handle.destroy();
});

// ---------------------------------------------------------------------------
// DoD 2 - no inline style: this file writes no style at all
// ---------------------------------------------------------------------------

test('DoD 2: the glue writes no inline style at all', () => {
    const source = code(gluePath);

    assert.equal(/container\.style\.position\s*=\s*'fixed'/.test(source), false,
        'the row must not be a fixed overlay again: that is what put a camera on the tree screen');
    assert.equal(/notice\.style\.position\s*=\s*'fixed'/.test(source), false,
        'and neither must the failure notice');
    assert.equal(/\.style\b/.test(source), false,
        'every declaration this file used to need lived in 46-pick-image.css; a style written here ' +
        'would beat a stylesheet and would be the one place no stylesheet contract can see');

    // The two colours T-13 pinned in the page, which T-31 DoD 11 replaced with theme variables.
    assert.equal(/rgba\(\s*255,\s*255,\s*255/.test(source), false,
        'the hard-coded light background came back: it painted a white pill on a dark theme');
    assert.equal(/#111\b/.test(source), false, 'and so did the hard-coded dark text');
});

// ---------------------------------------------------------------------------
// DoD 3 - the menu's two rows ask for the two sources, and only for those
// ---------------------------------------------------------------------------

test('DoD 3: the two picture rows name the contract\'s two sources and nothing else', () => {
    assert.equal(overlay.pictureRequestFor('相机'), 'camera');
    assert.equal(overlay.pictureRequestFor('图像'), 'album');
    assert.equal(overlay.pictureRequestFor('Camera'), 'camera');
    assert.equal(overlay.pictureRequestFor('Image'), 'album');
    assert.equal(overlay.pictureRequestFor(' 相 机\n'), 'camera',
        'the label arrives as textContent, so a padded or wrapped label is the same row');
    for (const other of ['tn-something-else', '附加并嵌入文件', 'Attach and embed file', '', '   ', null]) {
        assert.equal(overlay.pictureRequestFor(other), '',
            JSON.stringify(other) + ' must ask for no picture: only the two rows of §C1 do');
    }
});

test('DoD 3: a tap on each picture row asks the host for that row\'s own source', async () => {
    const page = makeMenuPage({ rows: ['相机', '图像'] });
    const asks = [];
    const inserted = [];
    const handle = overlay.install({
        window: makeWindow(page),
        document: page,
        kit: {
            pickImage: async (request) => {
                asks.push(request);
                return emptyAnswer();
            }
        },
        insert: async (file) => { inserted.push(file); },
        log: silentLog
    });

    const cameraTap = page.tap(page.rows['相机'].span);
    await settle();
    const albumTap = page.tap(page.rows['图像'].span);
    await settle();

    assert.deepEqual(asks, [{ source: 'camera' }, { source: 'album' }],
        'each row asks for its own source, in the contract\'s spelling, and nothing beside it');
    assert.equal(cameraTap.prevented, 1,
        'the tap is claimed, so the file input behind the menu row never opens the file browser');
    assert.equal(cameraTap.stopped, 1, 'and it goes no further: the row\'s own handler must not see it');
    assert.equal(albumTap.prevented, 1, 'the album row too');
    assert.equal(albumTap.stopped, 1);
    assert.equal(inserted.length, 2, 'and both pictures reached the note');
    handle.destroy();
});

// ---------------------------------------------------------------------------
// DoD 4 - a failure is said by its own name, and a cancel is not a failure
// ---------------------------------------------------------------------------

test('DoD 4: a failure is carried by its own code, and does not take the other row with it', async () => {
    const page = makeMenuPage({ rows: ['相机', '图像'] });
    const lines = [];
    const inserted = [];
    const answers = [
        () => { throw new Error('E_UNAVAILABLE: no camera on this build'); },
        () => emptyAnswer()
    ];
    const handle = overlay.install({
        window: makeWindow(page),
        document: page,
        kit: { pickImage: async () => answers.shift()() },
        insert: async (file) => { inserted.push(file); },
        log: {
            info: (text) => { lines.push(String(text)); },
            error: (text) => { lines.push(String(text)); },
            warn: (text) => { lines.push(String(text)); }
        }
    });

    page.tap(page.rows['相机'].span);
    await settle();

    const said = lines.find((line) => /failed/.test(line)) ?? '';
    assert.match(said, /E_UNAVAILABLE/,
        'the page carries the host\'s own error code, so the reader can act on it; got: ' +
            JSON.stringify(lines));
    assert.equal(inserted.length, 0, 'a failed pick puts nothing in the note');
    assert.equal(overlay.pictureRequestFor('相机'), 'camera',
        'the row is not redefined by a failure: the table is static, and the next tap asks again');

    // The row that failed is not retired, and the other row was never at risk: both still answer.
    page.tap(page.rows['图像'].span);
    await settle();
    assert.equal(inserted.length, 1, 'the album row still works after the camera row failed');
    handle.destroy();
});

test('DoD 4: a cancel puts nothing in the note and says nothing at all', async () => {
    const page = makeMenuPage({ rows: ['相机', '图像'] });
    const lines = [];
    const inserted = [];
    const answers = [
        () => { throw new Error('E_UNAVAILABLE: the camera is not available here'); },
        () => { throw new Error('E_CANCELLED: the user closed the album picker'); }
    ];
    const handle = overlay.install({
        window: makeWindow(page),
        document: page,
        kit: { pickImage: async () => answers.shift()() },
        insert: async (file) => { inserted.push(file); },
        log: {
            info: (text) => { lines.push(String(text)); },
            error: (text) => { lines.push(String(text)); },
            warn: (text) => { lines.push(String(text)); }
        }
    });

    page.tap(page.rows['相机'].span);
    await settle();
    assert.equal(lines.filter((line) => /failed/.test(line)).length, 1,
        'precondition: the first tap was a failure and was reported');

    page.tap(page.rows['图像'].span);
    await settle();

    assert.equal(lines.filter((line) => /failed/.test(line)).length, 1,
        'a cancel is not an error: the second tap added no failure line; got: ' + JSON.stringify(lines));
    assert.equal(inserted.length, 0, 'and a cancel inserts nothing');
    assert.match(lines[lines.length - 1] ?? '', /cancelled/,
        'the one line it does write says the row was cancelled; got: ' + JSON.stringify(lines));
    handle.destroy();
});

test('DoD 4: a picture that reaches the note leaves the page quiet', async () => {
    const page = makeMenuPage({ rows: ['图像'] });
    const lines = [];
    const inserted = [];
    const handle = overlay.install({
        window: makeWindow(page),
        document: page,
        kit: { pickImage: async () => emptyAnswer() },
        insert: async (file) => { inserted.push(file); },
        log: {
            info: (text) => { lines.push(String(text)); },
            error: (text) => { lines.push(String(text)); },
            warn: (text) => { lines.push(String(text)); }
        }
    });

    page.tap(page.rows['图像'].span);
    await settle();

    assert.equal(inserted.length, 1, 'the picture reached the note');
    assert.deepEqual(lines.filter((line) => /failed|E_/.test(line)), [],
        'a success needs no words: nothing that reads like a failure; got: ' + JSON.stringify(lines));
    assert.equal(page.writes(), page.baseline(), 'and a success writes nothing into the page either');
    handle.destroy();
});

// ---------------------------------------------------------------------------
// DoD 5 - the discipline T-13 pinned: no module-level state, one read of the payload
// ---------------------------------------------------------------------------

test('DoD 5: the glue keeps no module-level state, and reads the payload in exactly one place', () => {
    const source = code(gluePath);

    assert.equal(/^(?:let|var)\s/m.test(source), false,
        'a module-scope `let`/`var` is where a base64 would survive the call that received it; ' +
        'this file has none');
    const mentions = source.match(/\.base64/g) ?? [];
    assert.equal(mentions.length, 1,
        'the answer\'s base64 is read in exactly one place - the conversion to a Blob; found ' +
        mentions.length + ' place(s)');
    assert.match(source, /base64ToBlob\(/, 'and that one place uses the shared helper of 40-bridge-kit.js');
});

// ---------------------------------------------------------------------------
// DoD 6 - the stylesheet: the slot stays, the rules do not
// ---------------------------------------------------------------------------
//
// T-31 wrote three tests here: every rule phone-scoped and one step more specific than upstream's, the
// 96px rail as a variable of its own, and both entries as 44px targets in the theme's own colours.
// Every one of them dressed the two entries, and T-01 removed the entries: the file keeps its slot in
// the overlay (the build injects it by file name) and holds nothing but the comment that says so. The
// three items are asserted in the shape they now have - no rule to scope, no rail to reserve, no
// target to size - and the reader of the file is proved on a sheet that still has rules, so a "no
// rule" answer is not the answer of a blind reader.

/** The stylesheet as text; a missing file is one clear failure instead of three confusing ones. */
function readCss(path = cssPath) {
    assert.ok(existsSync(path), 'the stylesheet is missing: ' + path);
    const text = readFileSync(path, 'utf8');
    assert.ok(text.trim().length > 0, 'the stylesheet is empty: ' + path);
    return text;
}

/** Every style rule as `{ selector, body }`, one entry per selector of a comma list. */
function styleRules(css) {
    const withoutComments = css.replace(/\/\*[\s\S]*?\*\//g, ' ');
    const rules = [];
    for (const match of withoutComments.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
        for (const selector of match[1].split(',')) {
            rules.push({ selector: selector.trim().replace(/\s+/g, ' '), body: match[2] });
        }
    }
    return rules;
}

test('DoD 6: the stylesheet holds no style rule at all, and the reader is proved on one that does', () => {
    // The reader itself, on a sample of the file's own former shape: if this returns nothing, the
    // assertion below would be a green produced by a blind reader rather than by an empty file.
    const sample = [
        '/* the rail that used to hold the entries */',
        'body.mobile #tn-pick-camera { min-width: 44px; }',
        'body.mobile #tn-pick-camera:hover, body.mobile #tn-pick-album:hover { color: var(--main-text-color); }'
    ].join('\n');
    assert.equal(styleRules(sample).length, 3,
        'the CSS reader cannot see three rules in a three-rule sample, so "no rules" below would be ' +
        'the reader swallowing them, not the file being empty');

    // And on the sheet beside it, which still dresses a screen: this is the real-file half of the
    // proof, taken on a file nobody in this change touched.
    const sibling = styleRules(readCss(siblingCssPath));
    assert.ok(sibling.length > 0,
        'the reader found no rule in ' + siblingCssPath + ' either, so it is not the empty file that ' +
        'this test is measuring');

    const rules = styleRules(readCss());
    assert.deepEqual(rules, [],
        '46-pick-image.css holds ' + rules.length + ' style rule(s) again. The file is expected to be ' +
        'the comment that explains why it is empty: every rule it had dressed one of the two toolbar ' +
        'entries, and T-01 removed them');
});

test('DoD 6: no rail and no offset - the editor\'s toolbar starts at the island\'s own left edge again', () => {
    const css = readCss();
    const codeOnly = stripComments(css);

    assert.equal(/--tn-pick-rail/.test(codeOnly), false,
        '46-pick-image.css defines --tn-pick-rail again: the 96px rail held the two entries, and a rail ' +
        'with nothing in it is a hole in the editor\'s toolbar');
    assert.equal(/inset-inline-start/.test(codeOnly), false,
        '46-pick-image.css shifts the toolbar with inset-inline-start again: that offset existed only ' +
        'to keep the editor\'s own buttons clear of the entries');
    assert.equal(/#tn-pick/.test(codeOnly), false,
        '46-pick-image.css names a #tn-pick-* id again, and no such element exists in any page');
});

test('DoD 6: no rule sizes or colours an entry, because there is no entry to size', () => {
    const rules = styleRules(readCss());

    const dressed = rules.filter((rule) => /#tn-pick|pick-image|pick-rail/.test(rule.selector));
    assert.deepEqual(dressed.map((rule) => rule.selector), [],
        'a rule dresses a pick entry: ' + dressed.map((rule) => rule.selector).join(' | '));

    // The three properties the two entries needed - a 44px target, a theme background and colour -
    // cannot appear anywhere in this file, because nothing in it is a rule (proved above) and the
    // declarations the entries carried were the whole of it.
    const declarations = rules.flatMap((rule) => rule.body.split(';').map((part) => part.trim()));
    for (const property of ['min-width', 'min-height', 'background', 'color', 'border']) {
        assert.equal(
            declarations.some((part) => part.startsWith(property + ':')),
            false,
            '46-pick-image.css declares `' + property + '` again: the two 44px entries it dressed are gone'
        );
    }
});

// ---------------------------------------------------------------------------
// A page small enough to drive from a unit case
// ---------------------------------------------------------------------------

/** Waits for the microtask queue to drain, so a fire-and-forget tap handler has finished. */
function settle() {
    return new Promise((done) => setImmediate(done));
}

/** A logger that says nothing, so a passing run stays readable. */
const silentLog = { info() { }, error() { }, warn() { } };

/** The answer the host gives for one picked picture (`web-nativekit.md` §C1). */
function emptyAnswer() {
    return { mimeType: 'image/png', fileName: 'p.png', base64: THREE_BYTES };
}

/**
 * One node of the app's own attach menu (`toolbar_group_menu.tsx`: `Menu` + `MenuRows`), carrying the
 * three things the glue's `pictureRowOf()` reads - `classList.contains`, `textContent`,
 * `parentElement` - and counting every write, so a mount or a re-render would show up in `writes()`.
 */
function menuNode(classes, text, counter) {
    const node = {
        className: classes,
        textContent: text,
        children: [],
        parentElement: null,
        classList: { contains: (name) => String(node.className).split(/\s+/).includes(name) },
        getAttribute(name) {
            return name === 'id' ? (node.id ?? null) : null;
        },
        appendChild(child) {
            counter.writes += 1;
            child.parentElement = node;
            node.children.push(child);
            return child;
        }
    };
    return node;
}

/** One row of that menu as upstream draws it: `div.tn-dropdown-menu > li.dropdown-item > span.…label`. */
function menuRow(label, counter) {
    const menu = menuNode('tn-dropdown-menu', '', counter);
    const row = menuNode('dropdown-item', label, counter);
    const span = menuNode('toolbar-group-menu-label', label, counter);
    menu.appendChild(row);
    row.appendChild(span);
    return { menu, row, span };
}

/**
 * A page carrying the attach menu, and a document that keeps the listeners `install()` adds so a tap
 * can be handed to them by hand.
 *
 * `writes()` counts every mutation the fixture sees, and `baseline()` is the count once the menu is
 * built: the difference is what the glue wrote, and a precondition in the DoD 1 test proves the
 * counter is not blind.
 */
function makeMenuPage({ mobile = true, rows = ['相机', '图像'] } = {}) {
    const counter = { writes: 0 };
    const listeners = [];
    const doc = {
        baseURI: 'http://127.0.0.1:19281/index.html',
        rows: {},
        created: 0,
        writes: () => counter.writes,
        listenerCount: () => listeners.length,
        addEventListener(type, handler, options) { listeners.push({ type, handler, options }); },
        removeEventListener(type, handler) {
            const at = listeners.findIndex((known) => known.type === type && known.handler === handler);
            if (at !== -1) {
                listeners.splice(at, 1);
            }
        },
        createElement() {
            doc.created += 1;
            counter.writes += 1;
            return menuNode('', '', counter);
        },
        getElementById: (id) => findById(doc.body, id),
        /** Hands one tap to every click listener `install()` added - capture phase and all. */
        tap(target) {
            const event = {
                target,
                prevented: 0,
                stopped: 0,
                preventDefault() { this.prevented += 1; },
                stopPropagation() { this.stopped += 1; }
            };
            for (const known of [...listeners].filter((candidate) => candidate.type === 'click')) {
                known.handler(event);
            }
            return event;
        }
    };
    doc.body = menuNode('body', '', counter);
    doc.body.classList = { contains: (name) => name === 'mobile' && mobile };
    for (const label of rows) {
        doc.rows[label] = menuRow(label, counter);
    }
    doc.baseline = () => counter.writes;
    return doc;
}

/** Depth-first search for an id, which is what `getElementById` does for the nodes we mount. */
function findById(node, id) {
    if (node.getAttribute && node.getAttribute('id') === id) {
        return node;
    }
    for (const child of node.children ?? []) {
        const found = findById(child, id);
        if (found) {
            return found;
        }
    }
    return null;
}

/** A window whose `MutationObserver` counts its own constructions, so "nothing observes" is checkable. */
function makeWindow(page) {
    const win = {
        document: page,
        location: { origin: 'http://127.0.0.1:19281' },
        glob: {},
        observers: 0,
        addEventListener() { },
        removeEventListener() { },
        MutationObserver: class {
            constructor(handler) {
                win.observers += 1;
                this.handlers = [handler];
            }

            observe() { }

            disconnect() {
                this.handlers = [];
            }
        }
    };
    return win;
}
