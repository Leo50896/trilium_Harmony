/**
 * The in-app 关于 page: the entry that opens it, the page itself, and the back key that closes it
 * (task T-07, load order 62). ADR 0016 chose this shape; the five hard requirements live here.
 *
 * What it is, in one sentence: a full-page overlay of our own, opened by taking over the 关于 row the
 * app's global menu already draws - no new menu row, no native screen, no change to the menu's geometry
 * (ADR 0016 §"被取代的上游对话框里，哪些信息是故意不在的").
 *
 *   用户点「关于」那一行
 *     → 捕获阶段认出它：文字命中 关于 TriliumNext 笔记 / About Trilium Notes，
 *                       或这一行带着我们自己的标记 tn-about-trigger，
 *                       并且它是 .tn-dropdown-menu 里的 li.dropdown-item
 *     → 取消这次点击（行自己的处理不再运行，上游的「关于」对话框因此不会出现）
 *     → 先给它所在的菜单派发一个 Escape（关掉菜单和它压暗屏幕的遮罩）
 *     → 再把整页建出来
 *   系统返回键
 *     → window.__triliumHandleBack 由这一页包住：页面开着就返回 true 并关掉页面，否则原样转发
 *
 * Four decisions worth knowing before reading further:
 *
 * 1. **Why the words AND the menu, and why a marker.** `li.dropdown-item` is everywhere on this page -
 *    note menus, editor dropdowns, our own screens - so the words alone would take over somebody else's
 *    row; the walk up to `.tn-dropdown-menu` is what says "this is one of the app's dropdowns"
 *    (`45-pick-image.js:120-131` does the same walk). That walk does NOT say "this is the global menu":
 *    every `Dropdown` puts the class on its own menu container (`widgets/react/Dropdown.tsx:411`), the note
 *    menu and the note autocomplete included. The words are also language-dependent: this shell is pinned
 *    to `cn`/`en` while the app ships forty-odd catalogues, so the row carries a class of OUR OWN -
 *    `tn-about-trigger`, written in `widgets/buttons/GlobalMenuItems.tsx:75` - as the language-free
 *    signal. The name is not the page's `tn-about-row` (ADR 0001 v2): that one is a row INSIDE the page.
 *    It used to be the row's `bx bx-info-circle` icon, and that was the defect: the 圆圈 i means
 *    "information", at least three menu rows wear it, so a tap on any of them opened this page
 *    (ADR 0001 of job `remove-upload-download-entries`).
 *
 * 2. **Why the menu is closed with an Escape instead of left to the row.** The row's own click handler
 *    is what closes the menu (`widgets/react/FormList.tsx:222-225`: it runs `menu?.close()` only while
 *    the event has not been cancelled), and this handler cancels exactly that event. Without closing it
 *    ourselves the menu stays up and - because the global menu passes `mobileBackdrop`
 *    (`widgets/react/Dropdown.tsx:205,210` puts `backdrop-open` on `<body>`) - the screen stays dimmed
 *    under the new page. A key event is the app's own way out of a menu (`Menu.tsx` listens on the
 *    window in the capture phase), and it is the same choice `45-pick-image.js:149-155` made.
 *
 * 3. **Why the back key is wrapped through a property, not by reassignment.** The host runs
 *    `window.__triliumHandleBack` and treats `true` as "handled" (`host/BackKey.ets:72-80`), and the app
 *    installs that function during boot - `glob.ts:24` inside `setupGlobs()`, which
 *    `apps/client/src/desktop.ts` calls after an `await`. A wrap done once at `DOMContentLoaded` could
 *    therefore be overwritten by the app a moment later and the page would stop answering the back key
 *    with no visible symptom. So the property itself is replaced, once, by an accessor that remembers
 *    whatever function the app assigns: the page answers first while it is open, and everything else
 *    reaches the app's own handler unchanged.
 *
 * 4. **Why the privacy text is somebody else's array.** `60-about-privacy.js` (T-06, ADR 0017) is the
 *    only copy of the policy words; this file renders `PRIVACY_TITLE` and `PRIVACY_SECTIONS` in their
 *    own order, and does not hold a second copy that could drift in the minutes before a submission.
 *    The surrounding 关于 material deliberately uses no `<h1>`, `<h2>` or `<p>` of its own, so the
 *    page's headings and paragraphs ARE the policy's - a reader (or a case) that collects them gets the
 *    source back, one for one, in order, with nothing interleaved.
 *
 * This file is an ES module the bundle loads through `boot.ts`, which reaches it before the
 * application's entry script runs; it is also imported by the unit case under `qa/store-ready/T-07/`. Nothing at the top
 * level touches `window` or `document`: the DOM work waits in `install()`. Its stylesheet is NOT
 * imported here but by `boot.ts`, which is what lets node import this module (T-12).
 */
import { PRIVACY_TITLE, PRIVACY_SECTIONS } from './about-privacy.ts';
import { APP_META } from './about-meta.ts';

/** The page's `window`, or `null` where there is none (under Node, and before there is a document). */
function pageWindow() {
    return typeof window === 'undefined' ? null : window;
}

/** The class the app draws its global menu with (`Menu`, `portalClassName="tn-dropdown-portal"`). */
const MENU_CLASS = 'tn-dropdown-menu';

/** The container all three screens put their form in. */
const CONSENT_CONTAINER_CLASS = 'setup-container';

/** The attribute that says "this row is ours", so a re-render does not stack copies. */
const CONSENT_ROW_ATTRIBUTE = 'data-tn-consent-link';

/** The label the row shows. A label, not policy text: the words live in the one source. */
const CONSENT_LABEL = '隐私保护';
const CONSENT_LINK_LABEL = '《隐私政策》';

/** How long after a mutation to look again. The app re-renders in bursts. */
const CONSENT_SETTLE_MS = 60;


/** The class of one row of that menu (`FormListItem`'s `li`). */
const MENU_ROW_CLASS = 'dropdown-item';

/**
 * The two words the 关于 row carries, as the app's own catalogues spell them
 * (`translations/{cn,en}/translation.json` → `global_menu.about`).
 *
 * The case compares this table with those two files, so a translation change turns the case red instead
 * of leaving a row nobody recognises.
 */
export const ABOUT_ROW_LABELS = ['关于 TriliumNext 笔记', 'About Trilium Notes'];

/**
 * The class that says "this row is 关于" - the whole of the row's language-free identity.
 *
 * It is ours, and it is put on that one row by hand (`widgets/buttons/GlobalMenuItems.tsx:75`:
 * `<MenuItem command="openAboutDialog" … className="tn-about-trigger" />`).
 *
 * **Not the page's `tn-about-row`.** That name was this constant's until ADR 0001 v2 (2026-12-04): it is
 * already the class of the page's own 包名/版本/许可 lines (`appendRow()` below, `about.css:79`), so one
 * string had two meanings - "the row that opens the page" and "a row inside the page". The identity of a
 * trigger has to be a name nothing else wears, which is the same rule that retired the icon.
 *
 * What it replaced was the row's `bx bx-info-circle` icon, and that was the defect this file's identity
 * rule was rewritten for (ADR 0001 of job `remove-upload-download-entries`): the 圆圈 i means
 * "information", and at least three menu rows in this app wear it - 「笔记信息」, the disabled
 * colour-scheme rows of the theme submenu, and the note autocomplete's "no results" row. A tap on any of
 * those opened this page instead of doing its own work. An identity has to be something only the
 * identified row has.
 */
export const ABOUT_ROW_MARKER_CLASS = 'tn-about-trigger';

/** The page's root class - the overlay's only entry into the stylesheet, and the case's way to find it. */
const ABOUT_PAGE_CLASS = 'tn-about';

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
 * The 关于 row a tap landed on, as `{ menu, signal }`, or `null` where the tap was not one.
 *
 * `signal` says which half of the identity matched - `'label'` for the two translated words, `'marker'`
 * for the row's own `tn-about-trigger` class - because the two are not equally strong evidence and the
 * device evidence has to say which one the shipped language actually used.
 *
 * Both halves of the rule from ADR 0016 §2 are here and neither is optional: the walk has to reach
 * `.tn-dropdown-menu` AND the row has to be a `li.dropdown-item` on the way up. A node of the same shape
 * outside that container is somebody else's row and answers `null`.
 *
 * The marker is read from the row ITSELF, not from anything below it: it is the identity of that `li`,
 * and looking inside would let a marker on some child of another row claim the row (ADR 0001 of job
 * `remove-upload-download-entries` - that is the same mistake the icon made, one level down).
 */
export function isAboutRow(node) {
    let menu: HTMLElement | null = null;
    let row: HTMLElement | null = null;
    for (let current = node; current; current = current.parentElement) {
        const classes = classesOf(current);
        if (!classes) {
            return null;
        }
        if (!row && classes.contains(MENU_ROW_CLASS)) {
            row = current;
        }
        if (classes.contains(MENU_CLASS)) {
            menu = current;
            break;
        }
    }
    if (!menu || !row) {
        return null;
    }

    const label = collapse(row.textContent);
    if (ABOUT_ROW_LABELS.includes(label)) {
        return { menu: menu, signal: 'label' };
    }
    const rowClasses = classesOf(row);
    if (rowClasses && rowClasses.contains(ABOUT_ROW_MARKER_CLASS)) {
        return { menu: menu, signal: 'marker' };
    }
    return null;
}

/**
 * Closes `menu` the way the menu itself closes: an `Escape` key at the menu, bubbling.
 *
 * It is dispatched at the menu rather than at the document because that is the node the app's own
 * `Menu` watches for (`widgets/react/Menu.tsx`, capture phase on the window, acting on the key whose
 * target is the menu). One Escape closes one level; the global menu has no submenu.
 */
export function dismissMenu(menu, win) {
    const Keyboard = win ? win.KeyboardEvent : undefined;
    if (!menu || typeof menu.dispatchEvent !== 'function' || typeof Keyboard !== 'function') {
        return;
    }
    menu.dispatchEvent(new Keyboard('keydown', { key: 'Escape', bubbles: true }));
}

/** One element with its class and its words - the whole of what this page builds. */
function element(doc, tagName, className, text?) {
    const node = doc.createElement(tagName);
    if (className) {
        node.className = className;
    }
    if (text !== undefined && text !== null) {
        node.textContent = text;
    }
    return node;
}

/** One identifying line of the header block: a label and its value. */
function appendRow(doc, parent, key, value) {
    const row = element(doc, 'div', 'tn-about-row');
    row.appendChild(element(doc, 'span', 'tn-about-key', key));
    row.appendChild(element(doc, 'span', 'tn-about-value', value));
    parent.appendChild(row);
}

/**
 * The licence block: what this app is, and where the source of THIS build is obtained.
 *
 * The address is its own element and nothing else is in it, so "the page shows the one address" is a
 * statement about a node rather than about a paragraph that happens to contain a URL. Upstream's own
 * repository is credited by name and version only - it is not this build's source (ADR 0016 §5).
 */
function licenceSection(doc, data) {
    const section = element(doc, 'section', 'tn-about-licence');
    section.appendChild(element(doc, 'div', 'tn-about-heading', '许可与对应源码'));
    section.appendChild(element(doc, 'div', 'tn-about-line',
        '本应用基于 ' + data.upstream.name + ' ' + data.upstream.version + ' 修改而来，按 ' + data.licence
        + ' 许可分发。'));
    section.appendChild(element(doc, 'div', 'tn-about-line',
        '对应源码（含本应用对前端所做的全部改动）的获取方式：'));
    section.appendChild(element(doc, 'div', 'tn-about-source', data.agplSourceUrl));
    section.appendChild(element(doc, 'div', 'tn-about-line',
        data.upstream.name + ' 的著作权归它的作者所有；本应用是使用者的个人修改版，与上游项目没有隶属关系。'));
    return section;
}

/**
 * The component list: one line per component, each with its name, its version and its licence.
 *
 * The upstream project leads the list, because it is the biggest thing in the bundle and the one the
 * licence is about; the rest are the runtime dependencies of the two packages the bundle is built from
 * (`60-about-meta.js` says which, and why a package with no `license` of its own is listed under the
 * project licence).
 */
function componentsSection(doc, data) {
    const section = element(doc, 'section', 'tn-about-components');
    section.appendChild(element(doc, 'div', 'tn-about-heading',
        '开源组件（' + (data.components.length + 1) + ' 项）'));
    section.appendChild(element(doc, 'div', 'tn-about-line',
        '随包分发的运行时依赖，逐条列出名称、版本与许可证：'));
    const list = element(doc, 'ul', 'tn-about-component-list');
    list.appendChild(element(doc, 'li', 'tn-about-component tn-about-component-upstream',
        data.upstream.name + ' ' + data.upstream.version + ' · ' + data.upstream.licence));
    for (const component of data.components) {
        list.appendChild(element(doc, 'li', 'tn-about-component',
            component.name + ' ' + component.version + ' · ' + component.licence));
    }
    section.appendChild(list);
    return section;
}

/**
 * The policy itself, in the source's own order.
 *
 * `<h1>` for the title, `<h2>` for each section's heading, `<p>` for each paragraph, and nothing of our
 * own in between: this block is the published policy, and it reads the same inside the app as on the
 * page AGC points at (`docs/store/privacy-policy.html`, rendered from the same arrays by T-06).
 */
function privacySection(doc) {
    const section = element(doc, 'section', 'tn-about-privacy');
    section.appendChild(element(doc, 'h1', 'tn-about-privacy-title', PRIVACY_TITLE));
    for (const each of PRIVACY_SECTIONS) {
        section.appendChild(element(doc, 'h2', 'tn-about-privacy-heading', each.heading));
        for (const paragraph of each.paragraphs) {
            section.appendChild(element(doc, 'p', 'tn-about-privacy-paragraph', paragraph));
        }
    }
    return section;
}

/**
 * The whole page, as one detached node.
 *
 * Every word is either `APP_META`'s or the privacy source's - this function invents no text of its own
 * beyond the Chinese labels of its own headings, which is what keeps the two sources checkable. The
 * privacy block uses the only `<h1>`/`<h2>`/`<p>` on the page; the 关于 material around it is `div`,
 * `section`, `ul` and `li`, so a reader that collects the page's headings and paragraphs gets the
 * policy back exactly.
 */
export function renderAboutPage(doc, data = APP_META) {
    const root = element(doc, 'div', ABOUT_PAGE_CLASS);

    const header = element(doc, 'div', 'tn-about-header');
    header.appendChild(element(doc, 'div', 'tn-about-app-name', data.appNameZh));
    // The second name line exists only when it IS a second name. CRD 0005 (user-decided) made one name
    // for every system language, so `appNameEn` and `appNameZh` are the same string and this page prints
    // it once; the two fields still come from two resource files, and a locale that ever names the app
    // differently gets its own line back without this page changing.
    if (data.appNameEn !== data.appNameZh) {
        header.appendChild(element(doc, 'div', 'tn-about-app-name-en', data.appNameEn));
    }
    root.appendChild(header);

    const rows = element(doc, 'div', 'tn-about-rows');
    appendRow(doc, rows, '包名', data.packageName);
    appendRow(doc, rows, '版本', data.version);
    appendRow(doc, rows, '许可', data.licence);
    root.appendChild(rows);

    root.appendChild(licenceSection(doc, data));
    root.appendChild(componentsSection(doc, data));
    root.appendChild(privacySection(doc));
    return root;
}

/**
 * Puts the page's back key in front of the app's own handler, and returns `{ handle, restore }`.
 *
 * - while `isOpen()` is true: the press is handled here - `close()`, answer `true`, and the app's
 *   handler is not called (the page is what the user is looking at, and the note underneath is not
 *   where the press should go);
 * - otherwise: the press is passed to the app's handler with the same arguments and its answer is
 *   returned unchanged - a page that swallowed the back key at the tree root would trap the user.
 *
 * The property is an accessor (decision 3 at the top of this file) because the app installs its handler
 * after an `await`: whatever it assigns lands in `upstream` and is called from there. `restore()` puts
 * the window back the way it was.
 */
export function wrapHandleBack(win, isOpen, close) {
    if (!win) {
        return { handle: null, restore() { } };
    }
    const had = Object.prototype.hasOwnProperty.call(win, '__triliumHandleBack');
    const previous = had ? Object.getOwnPropertyDescriptor(win, '__triliumHandleBack') : null;
    let upstream = typeof win.__triliumHandleBack === 'function' ? win.__triliumHandleBack : null;

    const handle = function handleBack() {
        if (isOpen()) {
            close();
            return true;
        }
        return typeof upstream === 'function' ? upstream.apply(win, arguments) : false;
    };

    Object.defineProperty(win, '__triliumHandleBack', {
        configurable: true,
        enumerable: true,
        get() {
            return handle;
        },
        set(value) {
            upstream = typeof value === 'function' ? value : null;
        }
    });

    return {
        handle: handle,
        restore() {
            if (previous) {
                Object.defineProperty(win, '__triliumHandleBack', previous);
            } else if (typeof upstream === 'function') {
                win.__triliumHandleBack = upstream;
            } else {
                delete win.__triliumHandleBack;
            }
        }
    };
}

/**
 * Wires this file into a page, and returns `{ destroy }`.
 *
 * Every dependency a unit case has to stand in for arrives through `deps`: the `install(deps: any = {})`
 * shape of `85-download-status.js` (`window`, `document`, `log`), plus `meta`, so a case can render a
 * page whose numbers it chose. With no window there is nothing to listen on and nothing happens.
 *
 * **The click listener is on `document` in the capture phase**, for the same reason
 * `45-pick-image.js` puts its own there: the row belongs to the app, its handler runs on the way down,
 * and cancelling a bubbling event after it has run would leave upstream's 关于 dialog opening behind
 * our page.
 */
export function install(deps: any = {}) {
    const win = 'window' in deps ? deps.window : pageWindow();
    const doc = win && (deps.document ?? win.document);
    if (!win || !doc || typeof doc.addEventListener !== 'function') {
        return { destroy() { } };
    }

    const meta = deps.meta ?? APP_META;
    let page: HTMLElement | null = null;
    let back: { handle: (() => any) | null; restore(): void } | null = null;

    /** Whether the page is on screen - the only state the back key asks about. */
    function isOpen() {
        return page !== null;
    }

    /** Builds the page and puts it on the body; answers the root, or `null` where there is no body. */
    function open() {
        if (page) {
            return page;
        }
        if (!doc.body || typeof doc.body.appendChild !== 'function') {
            return null;
        }
        const root = renderAboutPage(doc, meta);
        doc.body.appendChild(root);
        page = root;
        return root;
    }

    /** Takes the page off the screen. Answers whether anything was there. */
    function close() {
        const root = page;
        page = null;
        if (!root) {
            return false;
        }
        if (root.parentNode && typeof root.parentNode.removeChild === 'function') {
            root.parentNode.removeChild(root);
        }
        return true;
    }

    function onClick(event) {
        const row = isAboutRow(event.target);
        if (!row) {
            return;
        }
        if (typeof event.preventDefault === 'function') {
            event.preventDefault();
        }
        if (typeof event.stopPropagation === 'function') {
            event.stopPropagation();
        }
        // The row's own handler is what closed the menu, and it does not run now - so the menu is
        // closed here, before the page covers the screen it would have left dimmed.
        dismissMenu(row.menu, win);
        open();
    }

    const options = { capture: true };
    doc.addEventListener('click', onClick, options);

    // ADR 0016 §4: after DOMContentLoaded, so the app has had its own chance to install the handler.
    const installBackKey = () => {
        if (!back) {
            back = wrapHandleBack(win, isOpen, close);
        }
    };
    if (doc.readyState === 'loading') {
        doc.addEventListener('DOMContentLoaded', installBackKey, { once: true });
    } else {
        installBackKey();
    }

    return {
        // Exported through `openAboutPage` below, for `63-consent-link.js`: the setup/login screens need a
        // policy entry, and it must be THE SAME page rather than a second rendering of the text (ADR
        // 0017). One page, one entry point, no second copy.
        open,
        destroy() {
            if (typeof doc.removeEventListener === 'function') {
                doc.removeEventListener('click', onClick, options);
            }
            if (back) {
                back.restore();
                back = null;
            }
            close();
        }
    };
}

/**
 * The start-up call, at module evaluation time.
 *
 * These scripts are injected into `<head>`, so the document exists but `<body>` may not yet; nothing
 * here needs a body until a tap arrives, long after the application has drawn its menu.
 */
/**
 * Keeps the row on whichever of the three screens is showing.
 *
 * An observer rather than one insert: those screens are mounted after the app boots, they replace one
 * another, and the page is reloaded once by the service worker taking control - a single attempt at
 * DOMContentLoaded would miss every one of those.
 */
function watchConsentRow(doc, win, onOpen) {
    // `ReturnType<typeof setTimeout>` on purpose: Node types it `Timeout` and the DOM types it `number`,
// and this file should not have to care which lib typings win. `null` is the "not armed" sentinel.
let timer: ReturnType<typeof setTimeout> | null = null;
    const later = () => {
        if (timer !== null) {
            return;
        }
        timer = setTimeout(() => {
            timer = null;
            syncConsentRow(doc, onOpen);
        }, CONSENT_SETTLE_MS);
    };

    const Observer = win && win.MutationObserver
        ? win.MutationObserver
        : (typeof MutationObserver === 'undefined' ? null : MutationObserver);
    if (Observer === null || !doc.body || typeof doc.body === 'undefined') {
        return;
    }
    const observer = new Observer(later);
    if (typeof observer.observe === 'function') {
        observer.observe(doc.body, { childList: true, subtree: true });
    }
    // The screens may already be up when this module evaluates, and the observer only sees what comes
    // after it starts watching.
    syncConsentRow(doc, onOpen);
}

/** The controller this document installed, if any. */
// `install()` returns the destroy-only controller when there is no document, so `open` is optional:
let installed: { open?: () => any; destroy(): void } | null = null;

/**
 * Opens the About page, the same way the menu row does.
 *
 * Added for `63-consent-link.js` (privacy-consent, store review finding 1): the setup, login and
 * set-password screens are shown to a reader who has NOT been through the first-run gate - a returning
 * user who was signed out, and every fresh install once the gate is answered - and they carried no
 * policy entry at all until this existed.
 *
 * Answers `null` when there is no document or no controller, which is the same answer `open()` gives.
 */
export function openAboutPage() {
    return installed?.open?.() ?? null;
}

/**
 * Puts the privacy row on a setup screen, if one is showing, and keeps it there.
 *
 * Called by the start-up call below, so a page that loads this module gets the entry either way. Exported
 * so a case can drive it against a fake document.
 */
export function installConsentRow(doc, win) {
    watchConsentRow(doc, win, () => {
        openAboutPage();
    });
}

if (typeof window !== 'undefined' && typeof document !== 'undefined') {
    installed = install();
    installConsentRow(document, window);
}

// ---------------------------------------------------------------------------------------------------
// The privacy entry on the setup, login and set-password screens (privacy-consent/T-04)
// ---------------------------------------------------------------------------------------------------

/**
 * Why it exists. The store review's first finding named two places for the policy: first launch, or the
 * registration/login screens. The first-run gate (`pages/Index.ets`, ADR 0038) covers first launch. It
 * does NOT cover a returning reader who is signed out, or any fresh install once the gate is answered:
 * those land on one of upstream's three setup screens with no policy entry anywhere on it.
 *
 * What it is not. Not a second copy of the text and not a second consent. The link opens THIS page - the
 * one that renders `60-about-privacy.js`, pinned by ADR 0017 - so a reader who follows it reads the same
 * words the published page and the gate show, from the same array.
 *
 * It also says nothing about consent. The gate collects that before the page loads; a line here claiming
 * that continuing means agreeing would be consent the reader never gave.
 *
 * Which screens. Upstream builds all three as `.setup-outer-wrapper` holding a `.setup-container`; the
 * project's own `52-mobile-setup.css` styles the same two. Detecting the container rather than the URL
 * covers all three at once and survives a route rename.
 */


/**
 * Builds the row, or answers null when this document cannot make elements.
 *
 * A `button`, not an anchor: there is no URL to navigate to - the policy is a page this app draws - and an
 * anchor with `href="#"` would move the route the app is reading.
 */
export function renderConsentRow(doc, onOpen) {
    if (!doc || typeof doc.createElement !== 'function') {
        return null;
    }
    const row = doc.createElement('div');
    row.className = 'tn-consent-link';
    row.setAttribute(CONSENT_ROW_ATTRIBUTE, '');

    const label = doc.createElement('span');
    label.textContent = CONSENT_LABEL + '：';
    row.appendChild(label);

    const link = doc.createElement('button');
    link.type = 'button';
    link.className = 'tn-consent-link-open';
    link.textContent = CONSENT_LINK_LABEL;
    link.addEventListener('click', (event) => {
        if (typeof event.preventDefault === 'function') {
            event.preventDefault();
        }
        if (typeof event.stopPropagation === 'function') {
            event.stopPropagation();
        }
        onOpen();
    });
    row.appendChild(link);

    return row;
}

/**
 * Puts the row on the screen if one of the three screens is showing and the row is not there yet.
 *
 * Answers whether it inserted one, which is what a case can assert on without a running app.
 */
export function syncConsentRow(doc, onOpen) {
    if (!doc || typeof doc.querySelector !== 'function' || typeof onOpen !== 'function') {
        return false;
    }
    const existing = doc.querySelector('[' + CONSENT_ROW_ATTRIBUTE + ']');
    if (existing !== null && existing !== undefined) {
        // Already there, and still in the document - a replaced container would not be found by the query
        // above, so this branch means the row is current.
        if (typeof doc.body !== 'undefined' && doc.body !== null
            && typeof doc.body.contains === 'function' && doc.body.contains(existing)) {
            return false;
        }
    }

    const container = doc.querySelector('.' + CONSENT_CONTAINER_CLASS);
    if (container === null || container === undefined || typeof container.appendChild !== 'function') {
        return false;
    }
    const row = renderConsentRow(doc, onOpen);
    if (row === null) {
        return false;
    }
    container.appendChild(row);
    return true;
}
