// T-07 DoD 3,4,5 — the trigger is upstream's own 关于 row: only a `li.dropdown-item` inside
// `.tn-dropdown-menu` opens the page (by either translated label, or by `bx bx-info-circle` alone), and
// the menu's `Escape` keydown is dispatched BEFORE the page element is created.
//
// What this file is. T-07 builds one full-page overlay whose entry point is a row the app already
// draws in its global menu. ADR 0016 pinned the rule for recognising that row, and the three DoD items
// this file traces to are the three parts a fake page CAN judge:
//
//   3. the menu is told to close (one `Escape` keydown) before the page is built - the row's own click
//      handler is what normally closes the menu, and this page cancels exactly that event, so a page
//      built first would sit on top of a still-open, still-dimmed menu. Only the ORDER is judged here:
//      the backdrop really going away is the app's own reaction, and a fake document cannot run
//      `useBodyClass` (the DoD says so itself; the device item owns that half).
//   4. the row must be inside the app's own menu container. `li.dropdown-item` is drawn all over this
//      app - note menus, editor dropdowns, our own screens - so "the words are right" alone would take
//      over somebody else's row. The case therefore builds the IDENTICAL row twice and puts one inside
//      `.tn-dropdown-menu` and one inside a plain `<div>`: only the first may answer.
//   5. the language-free signal: a row carrying only `bx bx-info-circle` - whose words are a third
//      language this shell does not pin - still opens the page.
//
// How it observes, and why that is a different observation from the unit case the engineer wrote.
// Nothing is imported but the shipped module: the fake `document` and `window` below are written here,
// so an assumption baked into somebody else's fixture cannot make this green. Two details differ on
// purpose. The icon case taps the `<i>` element itself, not the row's text - in the app that is what a
// finger lands on, and `event.target` is what `isAboutRow` walks up from. And the order case records
// every element CREATED by `document.createElement`, not just what reached the body: "the Escape comes
// before the page element is created" is the DoD's own wording, and a build that ran before the Escape
// but appended after it would slip past a log that only watched appends.
//
// What it deliberately does not do. It asserts nothing about the fake body's `backdrop-open` class (the
// DoD excludes it: a fake document cannot run `useBodyClass`), it builds nothing, touches no device and
// reads no other file in the repository. That last point is what lets the same file be run against a
// copy of `62-about.js` in a temp folder with one line broken, which is how the red proof was taken.
//
// One array, `doc.log`, holds both kinds of entry in the order they happened:
//   { kind: 'create', tagName }             - `document.createElement` was called
//   { kind: 'dispatch', target, event }     - a node was told to dispatch an event
// So "which came first" is a question about one array, not about two clocks.
import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
    ABOUT_ROW_ICON_CLASS,
    ABOUT_ROW_LABELS,
    install,
    isAboutRow
} from '../../../compatibility/overlay/standalone/62-about.js';

// ---------------------------------------------------------------------------
// The row that is the trigger, and the row that must not be
// ---------------------------------------------------------------------------

test('the label table this case drives with is real: two distinct, non-empty words', () => {
    // A guard, not a DoD item. If the table came back empty or with one entry, every "only this row
    // opens the page" assertion below would be comparing nothing with nothing and still print green.
    assert.ok(Array.isArray(ABOUT_ROW_LABELS), 'ABOUT_ROW_LABELS is the table of the row\'s words');
    assert.ok(ABOUT_ROW_LABELS.length >= 2,
        'the row is recognised in both languages this shell is pinned to, so the table holds at least two');
    for (const label of ABOUT_ROW_LABELS) {
        assert.equal(typeof label, 'string', 'every entry is a string');
        assert.ok(label.trim().length > 0, 'an empty label would make every row on the page match');
    }
    assert.notEqual(ABOUT_ROW_LABELS[0], ABOUT_ROW_LABELS[1],
        'the same words twice is not two languages');
});

test('each translated label opens the page from inside the menu, and the identical row outside it opens nothing', () => {
    for (const label of ABOUT_ROW_LABELS) {
        const { doc, handle } = pageUnderTest();

        // The same row twice. Only the wrapper differs: `menuRow` gives both the same tag, the same
        // `dropdown-item` class and the same words.
        const outside = menuRow(doc, { label: label, container: 'div' });
        const inside = menuRow(doc, { label: label });

        assert.equal(outside.item.className, inside.item.className,
            'the two rows are the same row: same `li.dropdown-item`');
        assert.equal(outside.item.textContent, inside.item.textContent,
            'and the same words, character for character - otherwise "outside" would be a different row ' +
            'and this case would prove nothing about the container');
        assert.equal(textOf(outside.wrapper), textOf(inside.wrapper), 'the words alone are identical');

        doc.body.appendChild(outside.wrapper);
        doc.log.length = 0; // from here the log holds only what a tap did

        const outsideTap = tap(doc, outside.text);

        assert.equal(outsideTap.prevented, 0,
            '"' + label + '" inside a plain <div> is somebody else\'s row (a note menu, an editor ' +
            'dropdown): its own click handler has to keep running, so this page must not cancel the tap');
        assert.deepEqual(pagesOnScreen(doc), [],
            'and no page may appear for it - this app draws `li.dropdown-item` in many places, and only ' +
            'the one in the global menu is 关于');
        assert.deepEqual(doc.log, [],
            'nothing was built and no menu was told to close: the tap was not recognised at all');

        // The positive control, in the same document and through the same listener: without it, "the
        // outside row opens nothing" would also pass on a page where nothing opens anything.
        doc.body.appendChild(inside.wrapper);
        doc.log.length = 0;
        tap(doc, inside.text);

        assert.equal(pagesOnScreen(doc).length, 1,
            'the same words inside `.tn-dropdown-menu` ARE the app\'s 关于 row, and the page opens');
        const dispatches = doc.log.filter((entry) => entry.kind === 'dispatch');
        assert.equal(dispatches.length, 1,
            'and exactly one event was dispatched - the Escape that closes the menu');
        assert.equal(dispatches[0].event.type, 'keydown', 'that event is a keydown');
        assert.equal(dispatches[0].event.key, 'Escape', 'for the Escape key');
        assert.equal(dispatches[0].target, inside.wrapper,
            'and it is dispatched at the menu the row sits in - the node the app\'s own Menu watches');

        // The same action twice: the page is already up, so a second tap must not stack another one.
        tap(doc, inside.text);
        assert.equal(pagesOnScreen(doc).length, 1,
            'tapping the same upstream row again leaves one page on screen, not two');

        handle.destroy();
    }
});

test('the menu container alone is not the rule: a node in it that is not a `li.dropdown-item` opens nothing', () => {
    const { doc, handle } = pageUnderTest();

    // Two ways to sit inside `.tn-dropdown-menu` without being one of its rows. Both are negative
    // controls for the same item: the walk has to find the container AND a `li.dropdown-item` on the
    // way up, and neither half is optional.
    const menuOnly = menuRow(doc, { label: ABOUT_ROW_LABELS[0], row: 'none' });
    const real = menuRow(doc, { label: ABOUT_ROW_LABELS[1] });
    doc.body.appendChild(menuOnly.wrapper);
    doc.body.appendChild(real.wrapper);
    doc.log.length = 0;

    tap(doc, menuOnly.wrapper);
    assert.equal(pagesOnScreen(doc).length, 0,
        'a tap on the menu\'s own padding is not a tap on 关于: no row was walked to');
    assert.equal(doc.log.filter((entry) => entry.kind === 'dispatch').length, 0,
        'and no menu was closed for it');

    tap(doc, menuOnly.text);
    assert.equal(pagesOnScreen(doc).length, 0,
        'the right words directly in the menu, with no `li.dropdown-item` above them, are still not the row');
    assert.equal(doc.log.filter((entry) => entry.kind === 'dispatch').length, 0);

    // Positive control: the real row in the same menu, same document, same listener.
    tap(doc, real.text);
    assert.equal(pagesOnScreen(doc).length, 1,
        'while the actual `li.dropdown-item` in that same menu does open the page');

    handle.destroy();
});

// ---------------------------------------------------------------------------
// The language-free signal
// ---------------------------------------------------------------------------

test('a row with only `bx bx-info-circle` opens the page, and only inside the menu', () => {
    const { doc, handle } = pageUnderTest();

    // The app ships forty-odd catalogues; this shell is pinned to two. A row drawn in a third language
    // carries none of the two labels, and the icon is what still says 关于.
    const thirdLanguage = 'Acerca de Trilium Notes';
    assert.equal(ABOUT_ROW_LABELS.includes(thirdLanguage), false,
        'the words of the row below are deliberately NOT one of the two labels');

    const outside = menuRow(doc, {
        label: thirdLanguage,
        iconClass: ABOUT_ROW_ICON_CLASS,
        container: 'div'
    });
    const inside = menuRow(doc, { label: thirdLanguage, iconClass: ABOUT_ROW_ICON_CLASS });

    assert.ok(inside.icon, 'the row carries an <i> element, as `MenuItem icon="bx bx-info-circle"` draws it');
    assert.ok(String(inside.icon.className).split(/\s+/).includes('bx'),
        'the icon carries the icon font\'s own class as well, which is how the app writes it');
    assert.equal(inside.item.textContent, thirdLanguage,
        'the row\'s words are the third language and nothing else');
    assert.equal(isAboutRow(outside.icon), null,
        'the icon alone, outside the app\'s menu, is still somebody else\'s row');

    doc.body.appendChild(outside.wrapper);
    doc.log.length = 0;

    // A finger lands on the icon, not on the `li`: `event.target` is the `<i>`, and the walk up has to
    // find the row from there.
    tap(doc, outside.icon);
    assert.equal(pagesOnScreen(doc).length, 0, 'so the same icon outside the menu opens nothing');
    assert.deepEqual(doc.log, [], 'and nothing was built or dispatched for it');

    doc.body.appendChild(inside.wrapper);
    doc.log.length = 0;
    tap(doc, inside.icon);

    assert.equal(pagesOnScreen(doc).length, 1,
        'a row whose words this shell cannot read, recognised by `bx bx-info-circle` alone, opens the page');
    const hit = isAboutRow(inside.icon);
    assert.ok(hit, 'and the walk from the icon reaches a row');
    assert.equal(hit.signal, 'icon',
        'it matched by the icon - not by the words, which are not one of the two labels');
    assert.equal(hit.menu, inside.wrapper, 'and it names the menu the icon\'s row sits in');
    const dispatches = doc.log.filter((entry) => entry.kind === 'dispatch');
    assert.equal(dispatches.length, 1, 'the menu is closed with exactly one Escape, exactly as by the words');
    assert.equal(dispatches[0].target, inside.wrapper);

    handle.destroy();
});

// ---------------------------------------------------------------------------
// The order: the menu first, the page second
// ---------------------------------------------------------------------------

test('the menu\'s Escape keydown is dispatched before the page element is created', () => {
    const { doc, handle } = pageUnderTest();

    const row = menuRow(doc, { label: ABOUT_ROW_LABELS[1] });
    doc.body.appendChild(row.wrapper);
    // Building the menu above called `createElement` a few times; the timeline this case is about
    // starts at the tap.
    doc.log.length = 0;

    tap(doc, row.text);

    const escapes = doc.log.filter(
        (entry) => entry.kind === 'dispatch' && entry.event.type === 'keydown' && entry.event.key === 'Escape');
    assert.equal(escapes.length, 1, 'the menu is told to close once, with one Escape keydown, not a burst');
    const escapeAt = doc.log.indexOf(escapes[0]);
    assert.equal(escapes[0].target, row.wrapper, 'and it is dispatched at that menu, not at the document');

    const firstCreateAt = doc.log.findIndex((entry) => entry.kind === 'create');
    assert.notEqual(firstCreateAt, -1,
        'the tap really did start building the page - otherwise "the Escape came first" would be true of ' +
        'a page that was never built');
    assert.ok(firstCreateAt > escapeAt,
        'the first element of the page is created at log entry ' + firstCreateAt + ', the Escape is ' +
        'dispatched at entry ' + escapeAt + ': the menu has to be told to close BEFORE the page is built, ' +
        'because this handler cancelled the row\'s own click - which is what used to close the menu - and ' +
        'a page built first would sit on top of a still-open, still-dimmed menu (ADR 0016 §1)');

    const pages = pagesOnScreen(doc);
    assert.equal(pages.length, 1, 'and the page it then built is on the body, not built and dropped');
    assert.equal(pages[0].tagName, 'DIV', 'the root of that page is the overlay div');

    handle.destroy();
});

// ---------------------------------------------------------------------------
// A page small enough to drive from a unit case: the fake document, its log, and a tap
// ---------------------------------------------------------------------------

/** A page with the shipped `install()` wired to this file's own fake `document` and `window`. */
function pageUnderTest() {
    const doc = fakeDocument();
    const win = fakeWindow(doc);
    const handle = install({ window: win, document: doc });
    return { doc, win, handle };
}

/** The whole text of a node, as a reader of it would collect it. */
function textOf(node) {
    return node ? node.textContent : '';
}

/** A text node: nothing but its characters, which is all `textContent` needs. */
class FakeText {
    constructor(ownerDocument, text) {
        this.nodeType = 3;
        this.ownerDocument = ownerDocument;
        this.data = String(text);
        this.parentNode = null;
    }

    get textContent() {
        return this.data;
    }

    set textContent(value) {
        this.data = String(value);
    }
}

/**
 * One element of the fake page, with exactly the surface the overlay and this case use.
 *
 * `parentElement` is the walk up to the menu; `classList.contains` is the app's own way of naming a row;
 * `textContent` is what a person reads; `appendChild`/`removeChild` keep the tree; and `dispatchEvent`
 * writes into the document's one log, so "what happened first" is answerable without guessing.
 */
class FakeElement {
    constructor(ownerDocument, tagName) {
        this.ownerDocument = ownerDocument;
        this.tagName = String(tagName).toUpperCase();
        this.className = '';
        this.childNodes = [];
        this.parentNode = null;
    }

    get parentElement() {
        return this.parentNode;
    }

    get classList() {
        const node = this;
        return {
            contains(name) {
                return String(node.className).split(/\s+/).includes(name);
            }
        };
    }

    get textContent() {
        return this.childNodes.map((child) => child.textContent).join('');
    }

    set textContent(value) {
        this.childNodes = [];
        const text = String(value);
        if (text !== '') {
            this.childNodes.push(new FakeText(this.ownerDocument, text));
        }
    }

    appendChild(child) {
        child.parentNode = this;
        this.childNodes.push(child);
        return child;
    }

    removeChild(child) {
        const at = this.childNodes.indexOf(child);
        if (at !== -1) {
            this.childNodes.splice(at, 1);
            child.parentNode = null;
        }
        return child;
    }

    dispatchEvent(event) {
        this.ownerDocument.log.push({ kind: 'dispatch', target: this, event: event });
        return true;
    }
}

/**
 * A document that keeps its listeners and one log.
 *
 * `readyState: 'complete'` so `install()` takes the back key at once: that property is not what this
 * case judges (the back key has its own item), and leaving a `DOMContentLoaded` load step in the way
 * would only make every test fire one more event.
 */
function fakeDocument() {
    const doc = {
        readyState: 'complete',
        listeners: [],
        /** One array, in order: `create` for every `createElement`, `dispatch` for every event sent. */
        log: []
    };
    doc.createElement = (tagName) => {
        doc.log.push({ kind: 'create', tagName: String(tagName) });
        return new FakeElement(doc, tagName);
    };
    doc.body = new FakeElement(doc, 'body');
    doc.addEventListener = (type, handler, options) => {
        doc.listeners.push({ type: type, handler: handler, options: options });
    };
    doc.removeEventListener = (type, handler) => {
        doc.listeners = doc.listeners.filter(
            (each) => each.type !== type || each.handler !== handler);
    };
    return doc;
}

/** A window over `doc`, with the one constructor `dismissMenu` makes a key event from. */
function fakeWindow(doc) {
    return {
        document: doc,
        KeyboardEvent: class FakeKeyboardEvent {
            constructor(type, init) {
                this.type = type;
                Object.assign(this, init ?? {});
            }
        }
    };
}

/**
 * One row as the app draws it: a `li.dropdown-item` holding an optional icon and the row's words.
 *
 * `container: 'menu'` puts it inside `.tn-dropdown-menu` - the app's own global menu. `container: 'div'`
 * puts the SAME row inside a plain `<div>`, which is what a note menu or an editor dropdown looks like;
 * the two differ in nothing but that wrapper. `row: 'none'` leaves the words directly in the container
 * without the `li.dropdown-item`, the other half of the same rule.
 */
function menuRow(doc, { label, iconClass = '', container = 'menu', row = 'li' } = {}) {
    const wrapper = doc.createElement(container === 'menu' ? 'ul' : 'div');
    if (container === 'menu') {
        wrapper.className = 'tn-dropdown-menu';
    }

    let item = null;
    let icon = null;
    let text = null;

    if (row === 'li') {
        item = doc.createElement('li');
        item.className = 'dropdown-item';
        wrapper.appendChild(item);
        if (iconClass) {
            icon = doc.createElement('i');
            icon.className = 'bx ' + iconClass;
            item.appendChild(icon);
        }
        text = doc.createElement('span');
        text.className = 'dropdown-item-text';
        text.textContent = label;
        item.appendChild(text);
    } else {
        text = doc.createElement('span');
        text.className = 'dropdown-item-text';
        text.textContent = label;
        wrapper.appendChild(text);
    }

    return { wrapper: wrapper, item: item, icon: icon, text: text };
}

/**
 * One tap at `target`, delivered to every click listener the overlay put on the document.
 *
 * The overlay listens in the capture phase, so this is the point in the real event flow where its
 * handler runs: before the row's own handler would, which is why cancelling here keeps upstream's
 * dialog from opening.
 */
function tap(doc, target) {
    const event = {
        type: 'click',
        target: target,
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
}

/** The pages on screen: the overlay's root is the one carrying `tn-about`. */
function pagesOnScreen(doc) {
    return doc.body.childNodes.filter((child) => child instanceof FakeElement
        && String(child.className).split(/\s+/).includes('tn-about'));
}
