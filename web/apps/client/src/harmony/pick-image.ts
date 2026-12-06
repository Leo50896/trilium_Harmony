/**
 * The attach menu's two picture rows, and what happens after a picture arrives (task T-01, load
 * order 45). The toolbar entries this file used to mount are gone.
 *
 * Boundary contract: `docs/design/api/web-nativekit.md` (cited by rule name, never by document
 * version), §C1 `pickImage`. This file is the page half of that call:
 *
 *   图像 / 相机 (the attach menu's two picture rows)
 *                    → window.__triliumHostApi.kit.pickImage({ source })
 *                    → host: system camera picker or system photo picker
 *                    → answer { mimeType, fileName, base64 }
 *                    → a File, handed to the open note's own image upload
 *
 * Four decisions are worth knowing before reading further.
 *
 * 1. **Why this overlay exists at all.** The editor's attach menu already has a camera row
 *    (`packages/ckeditor5/src/plugins/mobile_toolbar_items.ts`, `createAttachDropdown`), and on this
 *    shell it does nothing: it is a `ButtonView` whose element holds a file input with
 *    `capture="environment"`, and the host answers that input through `onShowFileSelector`, which
 *    opens a file browser with no camera behind it - the phone's album may be empty, too. The two
 *    system pickers behind `pickImage` do not share that path: `cameraPicker` is the system camera app
 *    taking the photograph for this app, and `PhotoViewPicker` is the system gallery.
 *
 * 2. **The two rows are named by their words.** The app draws the menu itself
 *    (`apps/client/src/widgets/type_widgets/text/toolbar_group_menu.tsx`, `MenuRows`), so the file
 *    input of decision 1 is not in the page at all: what a tap lands on is a row carrying
 *    `t("Image")` / `t("Camera")`. `pictureRequestFor()` is that table, and it is the whole of the
 *    identity - nothing here looks at an input, an attribute or a DOM shape.
 *
 * 3. **The picture is not kept, in either form** (§Rules: "图片 base64 拿回后立刻转 Blob，
 *    不长期持有"). The answer's payload is read once, inside the one function that turns it into a
 *    `File`, and there is no module-level `let` anywhere in this file for it to be parked in. The
 *    `File` goes straight to the editor's `uploadImage` command, which stores it as an attachment of
 *    the note and inserts the reference - so the picture survives a restart because it is part of the
 *    note, not because this script remembers it.
 *
 * 4. **A cancel is not an error** (§Rules 5). The host answers `E_CANCELLED` and this file turns it
 *    into "nothing happened": no attachment, no banner, no exception.
 *
 * This file is an ES module the build injects into `<head>` before the application's entry script
 * (`compatibility/README.md`), and it is also imported by the unit cases under `qa/` with Node.
 * Nothing at the top level touches `window` or `document`: the DOM work waits in `install()`.
 */

import { base64ToBlob } from './bridge-kit.ts';

/** The page's `window`, or `null` where there is none (under Node, and before there is a document). */
function pageWindow() {
    return typeof window === 'undefined' ? null : window;
}

/**
 * The class the app draws a menu row's own label in (`toolbar_group_menu.tsx`, `MenuRows`).
 *
 * `FormListItem` gives the row itself Bootstrap's `dropdown-item`; the span inside it is the one
 * that holds the words.
 */
const MENU_LABEL_CLASS = 'toolbar-group-menu-label';

/** The class the app draws the whole menu with (`Menu`, `portalClassName="tn-dropdown-portal"`). */
const MENU_CLASS = 'tn-dropdown-menu';

/** The class of one row of that menu (`FormListItem`'s `li`). */
const MENU_ROW_CLASS = 'dropdown-item';

/**
 * The two picture rows of the attach menu, and the source each asks for (§C1: `camera` | `album`).
 *
 * The words are the menu's own, in the languages this shell runs in: `t("Image")` and `t("Camera")`
 * of `mobile_toolbar_items.ts` (`createAttachDropdown`), rendered by the app's `MenuRows`. The other
 * two rows of the same menu - "Attach and embed file" and "Attach file as a link" - are deliberately
 * absent: they open the file browser themselves and keep it.
 *
 * A second copy of `kit-shape.ts`'s two source names, on purpose: a WebView cannot import an ArkTS
 * module. `qa/T-01/pick-menu.test.mjs` compares this table with `kit-shape.ts`'s constants, so the
 * two cannot drift without a case failing.
 */
const PICTURE_ROWS = [
    { source: 'camera', labels: ['相机', 'Camera'] },
    { source: 'album', labels: ['图像', 'Image'] }
];

/**
 * The contract's source for one row of the attach menu, by the row's own words - or `''` for a row
 * this file does not answer for.
 *
 * Whitespace is dropped before the comparison, because the label arrives as `textContent`: a label
 * that wraps differently, or is padded by the markup, is still the same row and must not become a row
 * nobody answers. Nothing else is forgiven - a row whose words are not in the table asks for nothing,
 * which is what keeps "attach and embed file" and "attach file as a link" out of this path.
 */
export function pictureRequestFor(text) {
    const label = typeof text === 'string' ? text.replace(/\s+/gu, '') : '';
    if (label.length === 0) {
        return '';
    }
    for (const row of PICTURE_ROWS) {
        for (const known of row.labels) {
            if (known === label) {
                return row.source;
            }
        }
    }
    return '';
}

/**
 * The attach menu row a tap landed on, as `{ menu, text }`, or `null` where the tap was not one.
 *
 * A tap can land on the label's own span, on an icon inside the row, or on the row's padding, so the
 * walk collects either one on the way up - and only answers if it reaches the menu the app drew. A
 * node of that label class outside the menu (a toolbar label, a settings row) is therefore not a menu
 * row, and a tap on a divider or a heading is not one either. The menu comes out with the words
 * because the menu is what has to be closed afterwards.
 */
function pictureRowOf(node) {
    let labelText = null;
    let rowText = '';
    for (let current = node; current; current = current.parentElement) {
        const classes = current.classList;
        if (!classes || typeof classes.contains !== 'function') {
            return null;
        }
        if (labelText === null && classes.contains(MENU_LABEL_CLASS)) {
            labelText = typeof current.textContent === 'string' ? current.textContent : '';
        } else if (rowText.length === 0 && classes.contains(MENU_ROW_CLASS)) {
            rowText = typeof current.textContent === 'string' ? current.textContent : '';
        }
        if (classes.contains(MENU_CLASS)) {
            return { menu: current, text: labelText !== null ? labelText : rowText };
        }
    }
    return null;
}

/**
 * Closes `menu` the way the menu itself closes: an `Escape` key at the menu.
 *
 * The tap on a picture row is stopped before the row can run, and running is also what closes the
 * menu - so without this the system picker opens behind a menu that stays up until something else is
 * tapped. The app's `Menu` listens for keys at the window in the capture phase and acts on the one
 * whose target is the menu (`apps/client/src/widgets/react/Menu.tsx`), and Escape there closes it
 * through the same `onClose` a click on a row uses. A key event is a choice, not a habit: the menu is
 * the app's own component, and nothing here reaches into CKEditor to flip a dropdown's state.
 *
 * A menu that has a submenu open closes one level per Escape; the attach menu has no submenus, so the
 * first Escape is the whole menu.
 */
function dismissMenu(menu, win) {
    const Keyboard = win ? win.KeyboardEvent : undefined;
    if (!menu || typeof menu.dispatchEvent !== 'function' || typeof Keyboard !== 'function') {
        return;
    }
    menu.dispatchEvent(new Keyboard('keydown', { key: 'Escape', bubbles: true }));
}

/** Whether this page is the phone layout - the one surface these entries belong to. */
function isMobileSurface(body) {
    return !!body && !!body.classList && typeof body.classList.contains === 'function'
        && body.classList.contains('mobile');
}

/**
 * One picture: ask the host, turn the answer into a `File`, let the note have it.
 *
 * The return value is the whole outcome, so a caller (the tap, or a unit case) never has to look at
 * a DOM node to know what happened:
 *
 *   - `{ inserted: true, cancelled: false, reason: '' }` - the note has the picture;
 *   - `{ inserted: false, cancelled: true, reason: '' }` - the user closed the picker (§Rules 5);
 *   - `{ inserted: false, cancelled: false, reason: 'E_...: ...' }` - a failure, named.
 *
 * It never throws and never rejects: a tap on a button that throws is a tap that leaves a page with
 * nothing to show.
 */
export async function pickIntoNote(source, deps: any = {}) {
    const log = deps.log ?? console;
    const kit = deps.kit ?? pageKit('window' in deps ? deps.window : pageWindow());

    let answer;
    try {
        answer = await kit.pickImage({ source: source });
    } catch (error) {
        const text = messageOf(error);
        if (isCancelledText(text)) {
            log.info('[pick-image] ' + source + ' was cancelled, nothing inserted');
            return outcome(false, true, '');
        }
        log.info('[pick-image] ' + source + ' failed: ' + safePageText(text, 200));
        return outcome(false, false, text);
    }

    // The one place the payload is read, and it stops being a string here.
    let file;
    try {
        file = fileFromAnswer(answer);
    } catch (error) {
        return outcome(false, false, messageOf(error));
    }

    try {
        const insert = deps.insert ?? ((picked) => insertViaEditor(picked, deps));
        await insert(file);
    } catch (error) {
        const text = messageOf(error);
        log.info('[pick-image] ' + source + ' could not be inserted: ' + safePageText(text, 200));
        return outcome(false, false, text);
    }
    log.info('[pick-image] ' + source + ' inserted ' + safePageText(file.name, 80) + ' (' + file.size + ' bytes)');
    return outcome(true, false, '');
}

/**
 * One answer as a `File`, and the only read of its payload in this file.
 *
 * A `Blob` rather than the base64 string for two reasons: the editor's upload takes a `File`, and a
 * string of that size would otherwise stay in the page's memory for as long as anything pointed at
 * it. The answer's own media type and name are carried through - the host named the file from the
 * picker's URI, and inventing a different name here would make the attachment unrecognisable.
 */
function fileFromAnswer(answer) {
    const given = answer !== null && answer !== undefined ? answer : {};
    const mimeType = textOf(given.mimeType);
    const fileName = textOf(given.fileName);
    const payload = textOf(given.base64);
    if (mimeType.length === 0 || fileName.length === 0 || payload.length === 0) {
        // The host guarantees all three (§C1); an answer without them is a broken channel, not a
        // picture a user could be shown.
        throw new Error('E_INTERNAL: the answer carried no picture (mimeType, fileName and base64 are required)');
    }
    return new File([base64ToBlob(payload, mimeType)], fileName, { type: mimeType });
}

/** One answer field as text; anything that is not a string counts as absent. */
function textOf(value) {
    return typeof value === 'string' ? value : '';
}

/**
 * The picture into the open note, through the editor's own image upload.
 *
 * `uploadImage` is the editor's command for exactly this: it stores the file as an attachment of the
 * note the editor holds and inserts the image reference at the caret, and the note's normal save
 * makes it part of the note. Anything this file did by hand - writing an attachment, then editing the
 * note's content - would have to keep the editor's model and the stored content in step, and would
 * lose the picture the first time the editor saved over it.
 */
async function insertViaEditor(file, deps) {
    const editor = await activeEditor('window' in deps ? deps.window : pageWindow());
    if (!editor) {
        throw new Error('E_UNAVAILABLE: no text note is open to put the picture in');
    }
    editor.execute('uploadImage', { file: [file] });
}

/** The editor of the note on screen, or `null` where there is none (a tree screen, a code note, …). */
async function activeEditor(win) {
    const glob = win ? win.glob : undefined;
    const manager = glob && glob.appContext ? glob.appContext.tabManager : undefined;
    if (!manager || typeof manager.getActiveContext !== 'function') {
        return null;
    }
    const context = manager.getActiveContext();
    if (!context || typeof context.getTextEditor !== 'function') {
        return null;
    }
    try {
        return await context.getTextEditor();
    } catch (error) {
        // The app answers a timeout when the active note has no text editor; the caller reports it.
        return null;
    }
}

/** The page's kit transport (`40-bridge-kit.js`), or a named refusal where there is none. */
function pageKit(win) {
    const api = win ? win.__triliumHostApi : undefined;
    const kit = api && api.kit ? api.kit : undefined;
    if (kit && typeof kit.pickImage === 'function') {
        return kit;
    }
    return {
        pickImage: () => Promise.reject(new Error(
            'E_UNAVAILABLE: the page has no native kit, so no picture can be taken or picked'))
    };
}

/**
 * Answers the attach menu's two picture rows, and returns `{ destroy }`.
 *
 * Every dependency a unit case has to stand in for arrives through `deps`: the `install(deps: any = {})`
 * shape of `85-download-status.js` (`window`, `document`, `log`), and this file's own two more,
 * `kit` and `insert`. With no document there is nothing to listen on, and the call changes nothing.
 *
 * **The listener is on `document` in the capture phase**, and that is the whole of the mechanism. The
 * row belongs to a `ButtonView` whose own click handler runs the file input of decision 1; a listener
 * added on the row, or one that lets the event bubble, would run after it and the file browser would
 * already be open. `stopPropagation()` at the document keeps the tap from ever reaching the row, and
 * `preventDefault()` cancels the default action behind it.
 *
 * Stopping the tap also stops the row's handler from closing the menu, so the menu is closed here, by
 * `dismissMenu()`, before the picker opens.
 *
 * Only the two rows of `PICTURE_ROWS` are answered. Every other tap in the page - the menu's other
 * two rows above all - is left exactly as it was: no `preventDefault`, no `stopPropagation`, no call,
 * and their own handler still closes the menu.
 */
export function installMenuBridge(deps: any = {}) {
    const win = 'window' in deps ? deps.window : pageWindow();
    const doc = win && (deps.document ?? win.document);
    if (!win || !doc || typeof doc.addEventListener !== 'function') {
        return { destroy() { } };
    }

    function onClick(event) {
        // The native pickers are the phone layout's; a desktop page keeps upstream's file input.
        if (!isMobileSurface(doc.body)) {
            return;
        }
        const row = pictureRowOf(event.target);
        // The same judgement the ternary made: no row, no picture request. Written as a guard so the
        // narrowing reaches the dismissMenu(row.menu, …) below - TypeScript does not carry it across.
        if (!row) {
            return;
        }
        const source = pictureRequestFor(row.text);
        if (source.length === 0) {
            return;
        }
        if (typeof event.preventDefault === 'function') {
            event.preventDefault();
        }
        if (typeof event.stopPropagation === 'function') {
            event.stopPropagation();
        }
        // The row's own handler is what closed the menu; nothing runs it now, so the menu is closed
        // here instead - before the picker opens, so nothing sits on top of it.
        dismissMenu(row.menu, win);
        void pickIntoNote(source, deps);
    }

    const options = { capture: true };
    doc.addEventListener('click', onClick, options);

    return {
        destroy() {
            if (typeof doc.removeEventListener === 'function') {
                doc.removeEventListener('click', onClick, options);
            }
        }
    };
}

/**
 * Wires this file into a page, and returns `{ destroy }`.
 *
 * There is nothing to mount: the two rows are the menu's own, and the entries that used to sit in the
 * editor's toolbar island are gone. What is left is the listener of `installMenuBridge()`.
 */
export function install(deps: any = {}) {
    return installMenuBridge(deps);
}

/** Whether a delivered failure is the contract's cancel (§Rules 5). */
function isCancelledText(text) {
    return typeof text === 'string' && text.startsWith('E_CANCELLED');
}

/** One outcome, so the three cases are one shape rather than three return types. */
function outcome(inserted, cancelled, reason) {
    return { inserted: inserted, cancelled: cancelled, reason: reason };
}

function messageOf(error) {
    if (error instanceof Error) {
        return error.message;
    }
    return typeof error === 'string' ? error : String(error);
}

/**
 * The same rule as the host's `safeLogText`, written again here because a WebView cannot import an
 * ArkTS module: control characters become `?` and the text is cut at `max`.
 *
 * It matters for the same reason it does in `85-download-status.js`: a failure's words are the host's own
 * and reach `console.info`, where a newline would end the line and everything after it would look
 * like a line this file never wrote.
 */
function safePageText(text, max) {
    const raw = typeof text === 'string' ? text : (text === null || text === undefined ? '' : String(text));
    let out = '';
    const limit = raw.length < max ? raw.length : max;
    for (let index = 0; index < limit; index++) {
        const code = raw.charCodeAt(index);
        out += code < 0x20 || code === 0x7f ? '?' : raw.charAt(index);
    }
    return out;
}

/**
 * The start-up call, at module evaluation time.
 *
 * These scripts are injected into `<head>`, so the document exists but `<body>` does not yet. Only the
 * document is needed: the listener is on it, and the tap handler reads `body.mobile` when a tap
 * arrives, long after the application has written that class.
 */
// The start-up call. Unlike the host plumbing, this one is not idempotent by construction:
// `install()` adds a `click` listener to the document (through `installMenuBridge()`), so a second
// evaluation would answer the same tap twice. The marker is its own, because the job is its own.
if (typeof window !== 'undefined' && typeof document !== 'undefined' && !window.__triliumHarmonyPickImage) {
    window.__triliumHarmonyPickImage = true;
    install();
}
