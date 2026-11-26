// Unit case T-01 - the two picture rows of the editor's attach menu.
//
// Task row: `docs/tasks/tasks.md`, T-01 (M1 DoD 1/2/3/5). The task owns three files and this case
// measures all three:
//
//   - `compatibility/overlay/standalone/45-pick-image.js`: the rows the overlay answers on, and the
//     fact that it no longer mounts anything into the toolbar island. Driven through
//     `installMenuBridge(deps)` with a fake document, the way `qa/T-31/pick-entry.test.mjs` drives
//     `install(deps)`.
//   - `compatibility/overlay/standalone/46-pick-image.css`: the rail and the toolbar's offset, both
//     gone. Read as text.
//   - this file.
//
// Three facts shape this case.
//
// 1. **The rows are named by their words, not by their DOM.** Upstream builds the attach menu from
//    `packages/ckeditor5/src/plugins/mobile_toolbar_items.ts` (`createAttachDropdown`), and the app
//    draws it as rows carrying `t("Image")` and `t("Camera")` (`toolbar_group_menu.tsx`, `MenuRows`).
//    The camera row is a `ButtonView` whose element holds `<input type="file" capture="environment">`
//    - but that element is never in the menu, so identifying a row by it would identify nothing.
//    `pictureRequestFor(text)` therefore reads words, and the case pins both the mapping and the
//    absence of any file-input lookup.
//
// 2. **The tap is caught before the row can run itself.** Left alone, a tap on the camera row runs
//    the `ButtonView`, which clicks its file input: the host answers that through
//    `onShowFileSelector`, and the device opens a file browser with no camera behind it. The tap is
//    therefore stopped in the capture phase, and the case drives the listener directly to prove both
//    `preventDefault` and `stopPropagation` happen.
//
// 3. **A cancel is not an error** (T-13 DoD 5, unchanged): closing the system picker inserts nothing
//    and says nothing. That is DoD 6, and `pickIntoNote` is the function that already answers it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { SOURCE_ALBUM, SOURCE_CAMERA } from '../../entry/src/main/ets/core/kit-shape.ts';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, '..', '..');
const overlayRoot = join(repoRoot, 'compatibility', 'overlay', 'standalone');
const gluePath = join(overlayRoot, '45-pick-image.js');
const cssPath = join(overlayRoot, '46-pick-image.css');

/** A `data:`-free base64 alphabet: `'QUJD'` is three bytes (0x41 0x42 0x43). */
const THREE_BYTES = 'QUJD';

/** The class the app draws a menu row's own label in (`toolbar_group_menu.tsx`, `MenuRows`). */
const LABEL_CLASS = 'toolbar-group-menu-label';

/** The class the app draws the whole menu with (`Menu`, `portalClassName="tn-dropdown-portal"`). */
const MENU_CLASS = 'tn-dropdown-menu';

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

/** The stylesheet as text; a missing file is one clear failure instead of three confusing ones. */
function readCss() {
    assert.ok(existsSync(cssPath), 'the stylesheet is missing: ' + cssPath);
    const text = readFileSync(cssPath, 'utf8');
    assert.ok(text.trim().length > 0, 'the stylesheet is empty: ' + cssPath);
    return text;
}

/** The stylesheet with its comments stripped: a comment is text, not a declaration. */
function cssCode() {
    return stripComments(readCss());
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

// ---------------------------------------------------------------------------
// DoD 1/2 - the mapping from a row's words to the source the host is asked for
// ---------------------------------------------------------------------------

test('DoD 1/2: the image row asks for the album, the camera row for the camera', () => {
    assert.equal(overlay.pictureRequestFor('图像'), 'album');
    assert.equal(overlay.pictureRequestFor('相机'), 'camera');
    assert.equal(overlay.pictureRequestFor('Image'), 'album', 'the same two rows in English');
    assert.equal(overlay.pictureRequestFor('Camera'), 'camera');
});

test('DoD 1/2: the two sources are the contract\'s own names, compared with kit-shape.ts', () => {
    // A WebView cannot import an ArkTS module, so the page half carries a second copy of the two
    // names. A copy nobody compares is how the two halves of one channel start disagreeing.
    assert.equal(overlay.pictureRequestFor('相机'), SOURCE_CAMERA,
        'the camera row must ask for the source the host accepts');
    assert.equal(overlay.pictureRequestFor('图像'), SOURCE_ALBUM,
        'and the image row for the album one');
    assert.notEqual(SOURCE_CAMERA, SOURCE_ALBUM, 'precondition: the contract names two sources');
});

test('DoD 5: a wrapped or padded label is still the same row', () => {
    // The label arrives as `textContent`, which keeps whatever whitespace the markup put in it: a
    // label that wraps, or one rendered by a different build, must not become a row nobody answers.
    for (const text of [' 相机 ', '\n相机\n', '相 机', 'Camera ']) {
        assert.notEqual(overlay.pictureRequestFor(text), '',
            JSON.stringify(text) + ' is the camera row with whitespace around or inside it');
    }
    assert.equal(overlay.pictureRequestFor('相机\n'), 'camera');
});

test('DoD 5: the menu\'s other two rows, and anything else, are not picture rows', () => {
    for (const text of [
        '附加并嵌入文件', '以链接形式附加文件', 'Attach and embed file', 'Attach file as a link',
        '拍照', '相册', '附件', '', '   ', 'image', 'Image and text'
    ]) {
        assert.equal(overlay.pictureRequestFor(text), '',
            JSON.stringify(text) + ' is not one of the two picture rows, so nothing may pick for it');
    }
    for (const value of [null, undefined, 3, {}]) {
        assert.equal(overlay.pictureRequestFor(value), '', 'a missing label is no picture row either');
    }
});

// ---------------------------------------------------------------------------
// DoD 5 - the row is identified by its words, never by upstream's file input
// ---------------------------------------------------------------------------

test('DoD 5: the row holding upstream\'s capture="environment" input is not identified by it', () => {
    // `createAttachDropdown` gives the camera row a file input with `capture="environment"` on it.
    // That element is not in the menu the user taps - the app draws its own rows - so a lookup of it
    // would find nothing, and a row found that way would be the wrong row: the file browser T-01
    // removes. The words are the identity, and the source says so.
    const source = code(gluePath);

    assert.equal(/input\[type\s*=\s*['"]?file/i.test(source), false,
        'the glue must not look for a file input: the menu the user taps holds none');
    assert.equal(/getAttribute\(\s*['"]capture['"]\s*\)/.test(source), false,
        'and must not read a capture attribute to decide what a row is');
    assert.equal(/environment/i.test(source), false,
        'nor name the value it carries');
    assert.equal(/\.click\(\s*\)/.test(source), false,
        'and must never click an input of its own: the host answers that with a file browser');
    assert.match(source, /pictureRequestFor\(/, 'the decision is the pinned words table, not a DOM shape');
});

// ---------------------------------------------------------------------------
// DoD 1/2 - a tap on each row is caught, stopped, and turned into one pick
// ---------------------------------------------------------------------------

test('DoD 1/2: the listener is on the document, in the capture phase, so the row cannot run itself', () => {
    const doc = fakeDocument();
    const handle = overlay.installMenuBridge({ window: makeWindow(doc), document: doc, ...silentRouting() });
    const registered = doc.listeners.filter((listener) => listener.type === 'click');

    assert.equal(registered.length, 1, 'one click listener, one place a tap is answered');
    assert.equal(registered[0].options?.capture, true,
        'a bubble-phase listener runs after the row\'s own, which would already have opened the file input');
    handle.destroy();
});

test('DoD 1: a tap on the camera row asks for the camera and stops the tap dead', async () => {
    const doc = fakeDocument();
    const asks = [];
    const handle = overlay.installMenuBridge({
        window: makeWindow(doc),
        document: doc,
        kit: { pickImage: async (request) => { asks.push(request); return emptyAnswer(); } },
        insert: async () => { },
        log: silentLog
    });

    const event = doc.tap(rowFor('相机').label);

    assert.equal(event.prevented, 1, 'the tap\'s default action must be cancelled');
    assert.equal(event.stopped, 1,
        'and the tap must not reach the row: that is what used to click the capture="environment" input');
    await settle();
    assert.deepEqual(asks, [{ source: 'camera' }], 'one tap, one pick, through the host\'s own kit');
    handle.destroy();
});

test('DoD 2: a tap on the image row asks for the album', async () => {
    const doc = fakeDocument();
    const asks = [];
    const handle = overlay.installMenuBridge({
        window: makeWindow(doc),
        document: doc,
        kit: { pickImage: async (request) => { asks.push(request); return emptyAnswer(); } },
        insert: async () => { },
        log: silentLog
    });

    doc.tap(rowFor('图像').label);
    await settle();

    assert.deepEqual(asks, [{ source: 'album' }]);
    handle.destroy();
});

test('DoD 1/2: the menu the row was tapped in is dismissed, so the picker is not behind it', () => {
    // Stopping the tap keeps the row's own handler from running the file input - and that handler is
    // also what closes the menu, so the picture row has to close it. Escape is the menu's own way out:
    // the app listens for keys at the window, in the capture phase, and acts on the one whose target
    // is the menu itself. Clicked at the menu rather than at CKEditor's internals, so a change there
    // cannot leave a menu hanging over the camera.
    for (const label of ['相机', '图像']) {
        const doc = fakeDocument();
        const handle = overlay.installMenuBridge({
            window: makeWindow(doc), document: doc, ...silentRouting()
        });
        const row = rowFor(label);

        doc.tap(row.label);

        assert.equal(row.menu.events.length, 1,
            JSON.stringify(label) + ' dismissed the menu ' + row.menu.events.length + ' time(s); a tap on ' +
            'a picture row must close it exactly once, or the camera opens behind it');
        const [event] = row.menu.events;
        assert.equal(event.type, 'keydown', 'a key event is what the menu takes');
        assert.equal(event.key, 'Escape', 'and Escape is the key it takes for "close me"');
        handle.destroy();
    }
});

test('DoD 5: a tap on "attach and embed file" or "attach file as a link" is left alone', async () => {
    const doc = fakeDocument();
    const asks = [];
    const handle = overlay.installMenuBridge({
        window: makeWindow(doc),
        document: doc,
        kit: { pickImage: async (request) => { asks.push(request); return emptyAnswer(); } },
        insert: async () => { },
        log: silentLog
    });

    for (const label of ['附加并嵌入文件', '以链接形式附加文件', 'Attach and embed file']) {
        const row = rowFor(label);
        const event = doc.tap(row.label);
        assert.equal(event.prevented, 0, JSON.stringify(label) + ' keeps its own file browser');
        assert.equal(event.stopped, 0, 'and its own click handling');
        assert.equal(row.menu.events.length, 0,
            'the row\'s own handler closes the menu itself, so this file must not close it a second time');
    }
    await settle();
    assert.deepEqual(asks, [], 'neither row may reach pickImage');
    handle.destroy();
});

test('DoD 7: a tap outside the menu, and any tap on a desktop page, is left alone', async () => {
    const doc = fakeDocument();
    const asks = [];
    const handle = overlay.installMenuBridge({
        window: makeWindow(doc),
        document: doc,
        kit: { pickImage: async (request) => { asks.push(request); return emptyAnswer(); } },
        insert: async () => { },
        log: silentLog
    });

    const outside = fakeNode({ className: 'toolbar-group-menu-label', textContent: '相机' });
    const event = doc.tap(outside);
    assert.equal(event.prevented, 0, 'a label of that class outside the menu is not a menu row');

    doc.mobile = false;
    const desktop = doc.tap(rowFor('相机').label);
    assert.equal(desktop.prevented, 0, 'the phone pickers are the phone layout\'s, and only its own');

    await settle();
    assert.deepEqual(asks, [], 'nothing was picked for either tap');
    handle.destroy();
});

test('DoD 6: closing the system picker inserts nothing and says nothing', async () => {
    const doc = fakeDocument();
    const inserted = [];
    const said = [];
    const handle = overlay.installMenuBridge({
        window: makeWindow(doc),
        document: doc,
        kit: { pickImage: async () => { throw new Error('E_CANCELLED: the user closed the album picker'); } },
        insert: async (file) => { inserted.push(file); },
        log: { info: (line) => said.push(line), error() { }, warn() { } }
    });

    const event = doc.tap(rowFor('图像').label);
    await settle();

    assert.equal(event.prevented, 1, 'precondition: the tap was the picture row\'s');
    assert.equal(inserted.length, 0, 'a cancel puts nothing in the note');
    for (const line of said) {
        assert.equal(/E_CANCELLED|failed|could not/i.test(line), false,
            'and a cancel is not reported: ' + line);
    }
    handle.destroy();
});

test('DoD 3: destroy() takes the click listener off', () => {
    const doc = fakeDocument();
    const handle = overlay.installMenuBridge({ window: makeWindow(doc), document: doc, ...silentRouting() });
    assert.equal(doc.listeners.filter((listener) => listener.type === 'click').length, 1,
        'precondition: the bridge added its listener');
    handle.destroy();

    assert.equal(doc.listeners.filter((listener) => listener.type === 'click').length, 0,
        'destroy() must remove the listener it added');
});

// ---------------------------------------------------------------------------
// DoD 3/4 - the two toolbar entries and the rail they reserved are gone
// ---------------------------------------------------------------------------

test('DoD 3: the glue names none of the three ids, and mounts nothing at all', () => {
    const source = code(gluePath);

    for (const id of ['tn-pick-camera', 'tn-pick-album', 'tn-pick-image']) {
        assert.equal(source.includes(id), false,
            '#' + id + ' names an entry T-01 removed; it may not survive as an id the page never shows');
    }
    assert.equal(/classic-toolbar-island/.test(source), false,
        'the editor\'s toolbar island is no longer a home for anything this file draws');
    assert.equal(/createElement\(|appendChild\(|insertBefore\(/.test(source), false,
        'and it writes no node into the page: the two rows it answers are the menu\'s own');
});

test('DoD 3: installing the glue creates nothing on the page', () => {
    const doc = fakeDocument();
    const handle = overlay.install({ window: makeWindow(doc), document: doc, ...silentRouting() });

    assert.deepEqual(doc.created, [],
        'the overlay created ' + doc.created.length + ' node(s); the row it used to mount is gone');
    assert.equal(typeof handle.destroy, 'function', 'and it can still be taken off again');
    handle.destroy();
});

test('DoD 3: the stylesheet no longer carries the rail, nor a rule for the removed entries', () => {
    const css = cssCode();

    assert.equal(/--tn-pick-rail/.test(css), false,
        'the rail was the 96 px slot the two entries held; with them gone it is a hole in the toolbar');
    for (const id of ['tn-pick-camera', 'tn-pick-album', 'tn-pick-image']) {
        assert.equal(css.includes(id), false, '#' + id + ' has no rule any more: nothing carries that id');
    }
});

test('DoD 4: no rule moves the editor\'s toolbar, so it starts at the island\'s left edge', () => {
    // The toolbar widget upstream pins to `inset-inline-start: 0` is what a rail offset used to push
    // right by 96 px. Any rule left here that touches it, or its inset, is the empty gap on screen.
    const css = cssCode();

    assert.equal(/inset-inline-start/.test(css), false,
        'no offset of ours is left: the toolbar\'s own inset-inline-start: 0 is what puts it at the edge');
    assert.equal(/classic-toolbar-widget|classic-toolbar-island/.test(css), false,
        'and this file no longer reaches into the editor\'s toolbar at all');
    assert.equal(styleRules(readCss()).length, 0,
        'every rule this file had dressed the row of the two removed entries; those rules are gone ' +
        'with them, and a rule added back here would be a rule nobody asked for');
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

/** The routing a case that only reads the listener needs: nothing is picked. */
function silentRouting() {
    return { kit: { pickImage: async () => emptyAnswer() }, insert: async () => { }, log: silentLog };
}

/** A window over `doc`, with the one constructor the overlay builds a key event from. */
function makeWindow(doc) {
    return {
        document: doc,
        KeyboardEvent: class {
            constructor(type, init) {
                this.type = type;
                Object.assign(this, init);
            }
        }
    };
}

/** The answer the host gives for one picked picture (`web-nativekit.md` §C1). */
function emptyAnswer() {
    return { mimeType: 'image/png', fileName: 'p.png', base64: THREE_BYTES };
}

/**
 * One node of the host menu, as `toolbar_group_menu.tsx` lays it out: `<li>` rows inside the menu,
 * each row holding `<span class="toolbar-group-menu-label">`.
 *
 * The overlay reaches the menu by walking `parentElement` and asking each class list what it holds,
 * so that walk - and a `dispatchEvent` that records what the menu was told - is all a node needs.
 */
function fakeNode({ className = '', textContent = '', parent = null } = {}) {
    const node = {
        className,
        textContent,
        parentElement: parent,
        /** Everything dispatched at this node - how a case sees the menu being told to close. */
        events: [],
        classList: {
            contains(name) {
                return String(node.className).split(/\s+/).includes(name);
            }
        },
        dispatchEvent(event) {
            node.events.push(event);
            return true;
        }
    };
    return node;
}

/**
 * One row of the attach menu: the menu, the row, and the row's label.
 *
 * The tap is delivered on the label, which is where a fingertip lands and where the text is. The menu
 * comes back with it, because a case has to ask what the tap did to the menu it was tapped in.
 */
function rowFor(label) {
    const menu = fakeNode({ className: 'tn-dropdown-menu' });
    const row = fakeNode({ className: 'dropdown-item', parent: menu });
    const labelNode = fakeNode({ className: LABEL_CLASS, textContent: label, parent: row });
    return { label: labelNode, row, menu };
}

/** A document that keeps its listeners, so a case can fire the one the overlay added. */
function fakeDocument() {
    const doc = {
        mobile: true,
        listeners: [],
        /** Every node the overlay created on the page - the row that is gone created three. */
        created: [],
        addEventListener(type, handler, options) {
            this.listeners.push({ type, handler, options });
        },
        removeEventListener(type, handler) {
            this.listeners = this.listeners.filter((known) => known.type !== type || known.handler !== handler);
        },
        createElement(tag) {
            doc.created.push(tag);
            return { tagName: String(tag).toUpperCase(), hidden: false, setAttribute() { }, appendChild() { } };
        }
    };
    doc.body = {
        classList: {
            contains(name) {
                return name === 'mobile' && doc.mobile;
            }
        }
    };
    /** Fires one tap at `target` and answers with whether the page was allowed to act on it. */
    doc.tap = (target) => {
        const event = {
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
    };
    return doc;
}
