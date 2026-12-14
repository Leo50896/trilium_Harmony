/**
 * The two places the app offers a feature only the desktop build can run, and the one sentence that says
 * so instead of sending a request (task T-17, load order 64). ADR 0024 v2 is the decision; it replaced
 * v1's "recognise these two entries by their words" after the measurements below, so read the comment
 * before changing a single label.
 *
 * What the reviewer saw, and what this file refuses to let happen again. AppGallery tapped 更多 → 帮助 →
 * 网格/列表/设置/更多 and 更多 → 高级 → 共享笔记 → 导入文件 → Microsoft OneNote, and both showed
 * 「与服务器通讯错误」 - upstream's one generic failure toast for any request that did not succeed
 * (`services/server.ts:544-547`, the string itself at `translations/cn/translation.json:2921`). Neither
 * entry can work in this build, and neither has to fail:
 *
 *   - **Microsoft OneNote**, in the import dialog: a card that asks upstream's backend importer for an
 *     OAuth session. Tapping it sends `GET /api/onenote-import/status`, which this build answers **404**
 *     (measured on the phone). This file takes the tap: the card's own handler never runs, so nothing is
 *     sent, and the sentence appears.
 *   - **the write controls of the built-in help page**: `_help` and everything under it are VIRTUAL notes
 *     (`packages/trilium-core/src/services/virtual_notes.ts`), and a virtual note refuses every attribute
 *     write. Choosing a view type sends `PUT notes/_help/set-attribute` with `viewType`; flipping
 *     「隐藏树中的子笔记」 sends the same call with `subtreeHidden` for the note it belongs to. Both answer
 *     **500** (`attributes of virtual notes cannot be modified`), measured on the phone against `_help`
 *     and `_help_Otzi9La2YAUX`.
 *
 * Two rules, and the second one is the whole reason this file is not four lines long:
 *
 *   1. **The OneNote card is identified by its own markup and its own name.** Upstream draws every import
 *      source with `SelectableCard` (`widgets/react/SelectableCard.tsx:31-38`):
 *        button.selectable-card > span.selectable-card-text > span.selectable-card-name      "Microsoft OneNote"
 *                                                               > span.selectable-card-description  "连接到您的账户"
 *                                                                                                   "Connects to your account"
 *      The name is identical in both catalogues; the two descriptions are both matched so a reworded or
 *      localised name cannot quietly fall back to the 404.
 *
 *   2. **The help page's rows are identified by their words AND by the note they are drawn on.** Their
 *      words are the problem: `网格`/`列表`/… and 「隐藏树中的子笔记」/「展示归档笔记」 are drawn on EVERY
 *      collection, character for character, and a card in the ordinary note tree switches its view the
 *      same way. Intercepting those words everywhere would break a working feature on every note (DoD 3),
 *      which is worse than the bug. So the rows are taken over **only while the page's own address says
 *      the current note is `_help`**, and the address is read from `window.location.hash`, which upstream
 *      keeps current (`components/tab_manager.ts:190-207` rewrites it on every note switch) in the shape
 *      `#root/<noteId>[?ntxId=…]` (`services/link.ts:261-310`).
 *
 *      **A missed interception is acceptable; a mis-hit is not.** An address in any other shape, an empty
 *      hash, or a note id that only looks like the help subtree all answer "not a help note", and the tap
 *      is left alone. The cost of that choice is a help page that goes back to answering 500 - the bug
 *      this task fixes, on one page - while the cost of the other choice would be every collection in
 *      the app.
 *
 * The rows themselves, as measured on the phone (`8AZUT26915005580`, Chinese UI) and as the catalogues
 * spell them (`apps/client/src/translations/{cn,en}/translation.json`, keys in brackets):
 *
 *   view type switcher (`CollectionProperties.tsx:211-255`, `[book_properties.*]`):
 *     网格 Grid · 列表 List · 日历 Calendar · 表格 Table · 地理地图 Geo Map · 看板 Board · 演示 Presentation
 *     · 仪表板 Dashboard · 搜索预览 Search preview.
 *   the settings gear (`CollectionProperties.tsx:257-290`, `bx bx-cog`):
 *     隐藏树中的子笔记 Hide child notes in tree `[book_properties.hide_child_notes]` ·
 *     展示归档笔记 Show archived notes `[book_properties.include_archived_notes]`
 *
 * The dashboard row, and why a row's words are read with `rowWords()` rather than with its own
 * `textContent` (`CollectionProperties.tsx:231`, `FormList.tsx:420-431`):
 *
 *     li.dropdown-item > span > span.tn-menu-gap, "仪表板", span.badge "Beta"
 *     the row's textContent: "仪表板Beta" (the page draws the badge in capitals: "BETA")
 *
 * The label and the badge are two siblings with no separator, so a rule that reads the whole row sees
 * `仪表板Beta` and refuses it. That was the state of this file when the reviewer's own path
 * (更多 → 帮助 → 网格 → 仪表板) still answered 500 on the installed build while 列表 and the gear's two
 * toggles - no badge - were taken over in the same session.
 *
 * What is deliberately NOT taken over: the 帮助 row of the global menu. It works - it opens the built-in
 * help note and its content renders - so replacing it with a sentence would remove something usable,
 * which is the opposite of what the user chose (ADR 0024 v2 §3). The help page's own 笔记信息 / 导出笔记
 * rows are left alone too: they were not part of the report and they do not write to the virtual note.
 *
 * Two consequences worth knowing before editing. The sentence is `DESKTOP_ONLY_MESSAGE` (Chinese) and
 * `DESKTOP_ONLY_MESSAGE_EN`, chosen from `document.body.lang`, which upstream sets to the current locale
 * (`index.ts:240`); both are declared here and nowhere else. The notice is drawn by this file rather than
 * handed to Trilium's own toast service, because that service is a module singleton inside the app's
 * bundle and an overlay injected into `<head>` cannot import it - so it is a small panel styled from the
 * same tokens as `61-about.css`.
 *
 * Upstream moving any of this breaks it quietly, and `qa/gaps.md` carries that residue: a renamed card
 * class, a reworded label, a badge drawn outside `span.badge`, or a different address shape and the
 * entry answers the 500 again. The case under `qa/store-ready/T-17/` reads this file's label tables and
 * the badge class, so a reworded catalogue or a moved badge turns it red instead of leaving a rule
 * nobody recognises.
 *
 * This file is an ES module the bundle loads through `boot.ts`, which reaches it before the
 * application's entry script runs; it is also imported by that case under Node. Nothing at the top level touches `window`
 * or `document`: the DOM work waits in `install()`.
 */

/**
 * The sentence the user chose, in the language the app is being read in (CRD 0009, ADR 0024 §4).
 *
 * The Chinese is the exact wording the CRD proposed and the AGC review information repeats; the English
 * is its mirror. These two constants are the only copy of either sentence in this repository.
 */
export const DESKTOP_ONLY_MESSAGE = '此功能需要在桌面端 Trilium 使用';
export const DESKTOP_ONLY_MESSAGE_EN = 'This feature needs Trilium on the desktop';

/**
 * The class the notice is rooted at, and the only entry this file has into its stylesheet.
 *
 * `62-desktop-only.css` roots every rule at this class, for the reason `61-about.css` does: the file is
 * injected into the head of every screen, so a rule reaching `body` or a bare element would repaint the
 * note underneath as well.
 */
export const DESKTOP_ONLY_NOTICE_CLASS = 'tn-desktop-only';

/** The card's brand name, identical in both catalogues (`onenote_import.name`). */
export const ONENOTE_CARD_NAME = 'Microsoft OneNote';

/** The two descriptions beside it (`onenote_import.description`), Chinese and English. */
export const ONENOTE_CARD_DESCRIPTIONS = ['连接到您的账户', 'Connects to your account'];

/**
 * The row labels of the collection view-type switcher, both catalogues (`book_properties.*`).
 *
 * Ordered as the app draws them: the two basic views first, then the richer ones. The case under
 * `qa/store-ready/T-17/` reads this table, so a reworded catalogue entry turns it red.
 */
export const VIEW_TYPE_LABELS = [
    '网格', '列表', '日历', '表格', '地理地图', '看板', '演示', '仪表板', '搜索预览',
    'Grid', 'List', 'Calendar', 'Table', 'Geo Map', 'Board', 'Presentation', 'Dashboard', 'Search preview'
];

/**
 * The two rows of the collection settings gear (`book_properties.hide_child_notes`,
 * `book_properties.include_archived_notes`), both catalogues. Each one writes an attribute.
 */
export const NOTE_SETTINGS_LABELS = [
    '隐藏树中的子笔记', '展示归档笔记',
    'Hide child notes in tree', 'Show archived notes'
];

/** The prefix of every note in the built-in help subtree: `_help` itself and each `_help_…` child. */
export const HELP_NOTE_PREFIX = '_help';

/**
 * The class the app gives a badge it draws beside a row's own words.
 *
 * `FormListContent` (`widgets/react/FormList.tsx:420-431`) renders the row's children and then, for
 * each badge, `<span class="badge">{text}</span>` - two siblings with no separator between them. A
 * row is recognised by its words, so this class is what tells the decoration from the name.
 */
export const BADGE_CLASS = 'badge';

/**
 * How long the notice stays on screen. Long enough to read one short sentence over a page the user is
 * looking at, short enough that it does not become furniture.
 */
export const NOTICE_TIMEOUT_MS = 4000;

/** The page's `window`, or `null` where there is none (under Node, and before there is a document). */
function pageWindow() {
    return typeof window === 'undefined' ? null : window;
}

/** One node's class list, or `null` for a node that has none (a text node, or a mock). */
function classesOf(node) {
    const classes = node ? node.classList : null;
    return classes && typeof classes.contains === 'function' ? classes : null;
}

/** Whitespace collapsed, so markup padding and wrapping do not change a row's identity. */
function collapse(text) {
    return typeof text === 'string' ? text.replace(/\s+/gu, ' ').trim() : '';
}

/**
 * The active note's id, read from the page's own address, or `null` where there is no id to read.
 *
 * Upstream keeps `#root/<notePath>[?params]` up to date on every note switch
 * (`components/tab_manager.ts:190-207`), and a note path ends in the note that is open
 * (`services/link.ts:261-310`). A hash in any other shape - empty, not starting at `root/`, or absent
 * altogether - answers `null`, and a `null` is what makes the help rows left alone.
 */
export function currentNoteId(win) {
    const hash = win && win.location ? win.location.hash : undefined;
    if (typeof hash !== 'string' || !hash.startsWith('#')) {
        return null;
    }
    const path = hash.slice(1).split('?')[0];
    const segments = path.split('/').filter((segment) => segment.length > 0);
    if (segments.length < 2 || segments[0] !== 'root') {
        return null;
    }
    return segments[segments.length - 1];
}

/**
 * Whether the note on screen is one of the built-in help notes - the only page whose view-type rows and
 * settings toggles cannot be answered.
 *
 * `_help` is upstream's own deterministic id for the help subtree root
 * (`packages/trilium-core/src/services/hidden_subtree.ts`), and every note below it is a virtual note of
 * the same kind, so the whole prefix is one page for this purpose. Measured: the gear's write went to
 * `_help_Otzi9La2YAUX`, a child.
 */
export function isHelpNote(win) {
    const id = currentNoteId(win);
    return typeof id === 'string' && (id === HELP_NOTE_PREFIX || id.startsWith(HELP_NOTE_PREFIX + '_'));
}

/**
 * Whether `text` is one of `labels`, or one of them followed by more words.
 *
 * The second half stays for the day a row spells its label and something else separated by a space; the
 * dashboard row's badge is not that case - it carries no separator at all, and `rowWords()` is what takes
 * it out of the row's words instead.
 */
export function labelMatches(text, labels) {
    const words = collapse(text);
    if (words.length === 0) {
        return false;
    }
    for (const label of labels) {
        if (words === label || words.startsWith(label + ' ')) {
            return true;
        }
    }
    return false;
}

/**
 * The nearest node at or above `node` whose class list holds `name`, or `null`.
 *
 * A tap lands on whatever the finger covered - a `<span>` inside the row, the switch of a toggle - so
 * every rule here is about the row it landed in, not about the node itself.
 */
function closestWithClass(node, name) {
    for (let current = node; current; current = current.parentElement) {
        const classes = classesOf(current);
        if (classes && classes.contains(name)) {
            return current;
        }
    }
    return null;
}

/** The `button.selectable-card` a tap landed in, or `null`. */
function selectableCardOf(node) {
    const card = closestWithClass(node, 'selectable-card');
    const classes = classesOf(card);
    return classes && String(card.tagName).toUpperCase() === 'BUTTON' ? card : null;
}

/** One row of a dropdown or a bottom sheet: `FormListItem`'s `li.dropdown-item`, or `null`. */
function menuRowOf(node) {
    return closestWithClass(node, 'dropdown-item');
}

/** The collapsed text of the first descendant carrying `name`, or `''`. */
function textInside(node, name) {
    if (!node) {
        return '';
    }
    const own = classesOf(node);
    if (own && own.contains(name)) {
        return collapse(node.textContent);
    }
    const children = node.childNodes ? node.childNodes : (node.children || []);
    for (const child of children) {
        const found = textInside(child, name);
        if (found.length > 0) {
            return found;
        }
    }
    return '';
}

/**
 * The words a row shows for itself, with every badge the app draws beside them left out.
 *
 * The dashboard row is drawn as `仪表板` followed immediately by `span.badge` holding `Beta`
 * (`note_types.beta-feature`), so the row's `textContent` reads `仪表板Beta` - measured on the phone,
 * and the reason the reviewer's own path (更多 → 帮助 → 网格 → 仪表板) kept answering 500 while the
 * rows without a badge were taken over. The badge is dropped by its class, not by its letters: a row
 * whose *label* ends in the same letters is another row, and a mis-hit costs a working collection its
 * view switcher.
 */
export function rowWords(node) {
    return collapse(wordsOf(node));
}

/**
 * `rowWords()` without the last collapse: a separator sitting between two elements survives this walk,
 * so `网格` + ` ` + `Beta` reads as two words rather than as `网格Beta`.
 */
function wordsOf(node) {
    if (!node) {
        return '';
    }
    const children = node.childNodes ? node.childNodes : (node.children || []);
    let text = '';
    for (const child of children) {
        const classes = classesOf(child);
        if (classes && classes.contains(BADGE_CLASS)) {
            continue;
        }
        const below = child.childNodes ? child.childNodes : child.children;
        text += below && below.length > 0
            ? wordsOf(child)
            : (typeof child.textContent === 'string' ? child.textContent : '');
    }
    return text;
}

/**
 * Whether `card` is the Microsoft OneNote import source.
 *
 * Either half is enough: the brand name is the same in every catalogue, and the two descriptions catch
 * the day somebody localises the name.
 */
export function isOneNoteCard(card) {
    if (!card) {
        return false;
    }
    if (textInside(card, 'selectable-card-name') === ONENOTE_CARD_NAME) {
        return true;
    }
    return ONENOTE_CARD_DESCRIPTIONS.includes(textInside(card, 'selectable-card-description'));
}

/**
 * The sentence for the language the app is being read in.
 *
 * `document.body.lang` is where upstream records the current locale (`index.ts:240`); anything that is
 * not English gets the Chinese sentence, which is the one the CRD and the AGC review information quote.
 */
export function messageFor(doc) {
    const lang = doc && doc.body ? doc.body.lang : '';
    return typeof lang === 'string' && lang.toLowerCase().startsWith('en')
        ? DESKTOP_ONLY_MESSAGE_EN
        : DESKTOP_ONLY_MESSAGE;
}

/**
 * Wires this file into a page, and returns `{ destroy }`.
 *
 * Every dependency a unit case has to stand in for arrives through `deps` - the `install(deps: any = {})` shape
 * `62-about.js`, `85-download-status.js` and `95-page-phases.js` all use - so a case can drive a page
 * whose address and language it chose. With no window there is nothing to listen on and nothing happens.
 *
 * **The click listener is on `document` in the capture phase**, for the same reason `62-about.js` puts
 * its own there: the card and the row belong to the app, their handlers run on the way down, and a
 * cancellation made after them would come too late to stop the request.
 */
export function install(deps: any = {}) {
    const win = 'window' in deps ? deps.window : pageWindow();
    const doc = win && (deps.document ?? win.document);
    if (!win || !doc || typeof doc.addEventListener !== 'function') {
        return { destroy() { } };
    }

    /** The notice on screen, or `null`. Its presence is the idempotence: a second tap adds nothing. */
    let notice: HTMLElement | null = null;
    // `ReturnType<typeof setTimeout>`: Node types the handle `Timeout`, the DOM types it `number`, and this
// file should not care which lib typings win. `null` is the "not armed" sentinel.
let timer: ReturnType<typeof setTimeout> | null = null;

    const setTimer = typeof win.setTimeout === 'function' ? win.setTimeout.bind(win)
        : (typeof setTimeout === 'function' ? setTimeout : null);
    const clearTimer = typeof win.clearTimeout === 'function' ? win.clearTimeout.bind(win)
        : (typeof clearTimeout === 'function' ? clearTimeout : null);

    /** Takes the notice off the screen. Answers whether anything was there. */
    function hideNotice() {
        if (timer !== null && clearTimer) {
            clearTimer(timer);
            timer = null;
        }
        const root = notice;
        notice = null;
        if (!root) {
            return false;
        }
        if (root.parentNode && typeof root.parentNode.removeChild === 'function') {
            root.parentNode.removeChild(root);
        }
        return true;
    }

    /**
     * Puts the one sentence on the body, or leaves the one already there.
     *
     * The panel takes no pointer events (`62-desktop-only.css`), so it cannot stand between the user and
     * the page under it while it is up.
     */
    function showNotice() {
        if (notice) {
            return notice;
        }
        const body = doc.body;
        if (!body || typeof body.appendChild !== 'function' || typeof doc.createElement !== 'function') {
            return null;
        }
        const root = doc.createElement('div');
        root.className = DESKTOP_ONLY_NOTICE_CLASS;
        if (typeof root.setAttribute === 'function') {
            root.setAttribute('role', 'status');
        }
        const text = doc.createElement('div');
        text.className = DESKTOP_ONLY_NOTICE_CLASS + '-text';
        text.textContent = messageFor(doc);
        root.appendChild(text);
        body.appendChild(root);
        notice = root;
        if (setTimer) {
            timer = setTimer(() => {
                timer = null;
                hideNotice();
            }, NOTICE_TIMEOUT_MS);
        }
        return root;
    }

    /** Cancels the tap and answers it with the sentence. Sends nothing, and touches no other row. */
    function takeOver(event) {
        if (typeof event.preventDefault === 'function') {
            event.preventDefault();
        }
        if (typeof event.stopPropagation === 'function') {
            event.stopPropagation();
        }
        showNotice();
    }

    /**
     * The one decision: is this tap one of the two entries?
     *
     * The order matters for the reader rather than the machine: the card is recognised by its own markup
     * on any note, while the help rows need the page's address, which is read once and only when the tap
     * was not a card.
     */
    function onClick(event) {
        const target = event ? event.target : null;
        if (!target) {
            return;
        }

        const card = selectableCardOf(target);
        if (card && isOneNoteCard(card)) {
            takeOver(event);
            return;
        }

        // Everything below is the built-in help page, and nothing else. A note whose address cannot be
        // read is not that page (rule 2 at the top of this file).
        if (!isHelpNote(win)) {
            return;
        }

        const row = menuRowOf(target);
        if (!row) {
            return;
        }
        const words = rowWords(row);
        if (labelMatches(words, VIEW_TYPE_LABELS) || labelMatches(words, NOTE_SETTINGS_LABELS)) {
            takeOver(event);
        }
    }

    const options = { capture: true };
    doc.addEventListener('click', onClick, options);

    return {
        destroy() {
            if (typeof doc.removeEventListener === 'function') {
                doc.removeEventListener('click', onClick, options);
            }
            hideNotice();
        }
    };
}

/**
 * The start-up call, at module evaluation time.
 *
 * These scripts are injected into `<head>`, so the document exists but `<body>` may not yet; nothing here
 * needs a body until a tap arrives, long after the application has drawn its menus.
 */
// Its own marker, for the reason pick-image has one: `install()` does DOM work at evaluation, and
// a second copy would gate the same document twice. The job is its own, so the marker is.
if (typeof window !== 'undefined' && typeof document !== 'undefined' && !window.__triliumHarmonyDesktopOnly) {
    window.__triliumHarmonyDesktopOnly = true;
    install();
}
