/**
 * The print page's own glue: once the page has rendered the note, it raises the system's print panel
 * and then returns to the note. One panel, one way out.
 *
 * Load order 65 (task T-01 of job `mobile-print`). Job `system-print-export` T-01 took the screen out
 * of this file: there is no floating bar, no sheet, no measured page count and no host export call
 * any more, because the user's preview IS the system's panel and its own "save as PDF" is the export
 * (PRD v2 §2.1 / §2.3). What is left is one trigger, one blocking call and one navigation.
 *
 * **This file is the ordinary note's route, and only that.** A note that IS a PDF does not reach this
 * document: it is handed to the same panel by the host's `printPdf` capability, started from the
 * application page, because rendering a PDF note through this page only ever produced a picture of
 * the reader around it.
 *
 * How the page gets here: the phone navigates the MAIN frame to `?print#<notePath>`
 * (`widgets/NoteDetail.tsx`), the `?print` arm of `index.ts` boots this document and installs this
 * glue, and `print.tsx` renders the note and announces it. Nothing is mounted into the application
 * document - which is the point of the navigation: the app's own stylesheets, and its
 * `body { position: fixed; height: 100vh }`, are not loaded into the document that gets printed, and
 * a full-screen body is one of the two ways a note grew a blank second page.
 *
 * The three gates, and none of them is a `device` test:
 *
 * 1. **top document** (`window === window.top`) - a hidden iframe is not this page. The desktop and
 *    browser path loads the print page in one and calls `printWindow.print()` itself; that path must
 *    not reach the panel from here (PRD §2.7: the desktop and the browser change in no way at all).
 * 2. **a `?print` document** - a note's script can dispatch a `note-ready` of its own on any page, and
 *    printing the application screen looks like a success and is wrong.
 * 3. **`window.__kitProxy` exists** - the only signal that this is the shell rather than a desktop
 *    browser. A desktop browser opening `?print#…` in a tab satisfies the first two gates; it has no
 *    proxy, so not one line of this file runs there.
 *
 * What it does when all three hold, written around the fact that `window.print()` BLOCKS until the
 * panel closes (measured on the device, 2026-12-03; HLD v1 §5):
 *
 *   - a NON-ERROR `note-ready` takes `#splash` out (`display:none`), sets the fence, waits ONE
 *     `requestAnimationFrame` and then calls `window.print()`. The frame keeps the blocking call out
 *     of the event handler, so the other listeners of `note-ready` are not starved while the panel is
 *     up.
 *   - `window.print()` returns when the panel closes - printed, saved as a PDF, or cancelled, and
 *     there is no way to tell which: this file reads no result, because the system reports none.
 *     Every one of those outcomes ends in `history.back()`, exactly once.
 *   - a throw from `window.print()` (no print service, no declared permission, an engine that cannot
 *     print) is one `[PRINT]` error line and the same `history.back()`. No retry, and nothing on
 *     screen: PRD §2.6 wants silence for the user and a prefixed line in the log.
 *   - a `note-ready` carrying `type:'error'` prints nothing and goes back: an error page is not
 *     something the user may be handed to save.
 *   - the hardware back key is wrapped so that on this page it is that same `history.back()`, or the
 *     host would move the whole app to the background.
 *   - a `note-ready` that arrived BEFORE this glue was installed is caught up once, from
 *     `window._noteReady` - `print.tsx` parks the report there right after dispatching it, and the
 *     `?print` arm's import and `print.tsx`'s own `ready` chain are two parallel promises, so that
 *     order really happens.
 *
 * `install(deps)` keeps the shape the `?print` arm already calls: it answers `{ destroy() }`, and
 * every dependency a unit case has to stand in for arrives through `deps` (`window`, `document`).
 * A page without a window, and a document the three gates exclude, get a `destroy()` that does
 * nothing.
 */

import { wrapHandleBack } from './about.ts';

/** The start-up screen the panel must not print. */
const SPLASH_ID = 'splash';

/** One line per outcome, so a hilog/webview log reader can follow one print. */
const PREFIX = '[PRINT]';

/**
 * The page's `window`, or `null` where there is none (under Node, and before there is a document).
 */
function pageWindow() {
    return typeof window === 'undefined' ? null : window;
}

/**
 * Whether this document is the print page (`?print`, with or without a value).
 *
 * The same question upstream asks in `getDevice()` (`urlParams.has("print")`, `index.ts:153`): the
 * parameter is parsed, not searched for, because the note path lives in the fragment and may spell
 * any word at all.
 */
function isPrintPage(location) {
    const search = location && typeof location.search === 'string' ? location.search : '';
    if (search.length === 0) {
        return false;
    }
    try {
        return new URLSearchParams(search).has('print');
    } catch (error) {
        return false;
    }
}

/** Whether this window is the top document. A frame's `top` is a different window object. */
function isTopDocument(win) {
    return win.top === undefined || win.top === win;
}

/** Whether the shell registered its native bridge on this document. */
function hasKitProxy(win) {
    return win.__kitProxy !== undefined && win.__kitProxy !== null;
}

/** Takes the start-up screen out of the page: `display:none`, not a grey-out. */
function hideSplash(doc) {
    if (doc === undefined || doc === null || typeof doc.getElementById !== 'function') {
        return;
    }
    const splash = doc.getElementById(SPLASH_ID);
    if (splash === null || splash === undefined || splash.style === undefined || splash.style === null) {
        return;
    }
    // `display:none` takes the element out of the layout flow, so it cannot leave an empty box on the
    // printed page. `63-page-splash-hidden.css` covers the shell's own marker and upstream covers
    // `@media print`; this is the page's last line of defence, and the only one that runs while the
    // panel is being prepared.
    splash.style.display = 'none';
}

/**
 * Wires this file into one document, and answers `{ destroy() }`.
 *
 * Everything a unit case has to stand in for arrives through `deps` (`window`, `document`), the shape
 * `85-download-status.js` and `62-about.js` already use. With no window, or on a document the three
 * gates above exclude, nothing is registered and the answer is a destroy that does nothing.
 */
export function install(deps: any = {}) {
    const win = 'window' in deps ? deps.window : pageWindow();
    const doc = win && (deps.document ?? win.document);
    const nothing = { destroy() { } };
    if (!win || !doc) {
        return nothing;
    }
    const isTop = isTopDocument(win);
    const isPrint = isPrintPage(win.location);
    const hasKit = hasKitProxy(win);
    if (!isTop || !isPrint || !hasKit) {
        console.info(PREFIX + ' glue not installed: '
            + (!isTop ? 'not-top-document' : !isPrint ? 'not-a-print-url' : 'no-kit-proxy'));
        return nothing;
    }

    /** Set by the first attempt: this document raises the panel at most once. */
    let printed = false;
    /** Set by the first navigation that went through: a second `history.back()` would overstep. */
    let wentBack = false;

    /**
     * Returns the page to the note it came from, once.
     *
     * Once, because two `history.back()` calls would step past the note into whatever was open before
     * it. This is also what the back-key wrapper calls, so the hardware key and a settled panel are
     * the same navigation, and a print document that failed to render is not a dead end either.
     */
    function goBack() {
        if (wentBack) {
            return true;
        }
        try {
            win.history.back();
            // The latch goes behind a successful navigation: a failed one has to leave the back key
            // live, otherwise the first failed press converts it into a no-op that still answers
            // "handled".
            wentBack = true;
        } catch (error) {
            console.error(PREFIX + ' history.back() threw: ' + error);
        }
        return true;
    }

    /**
     * Raises the system's print panel, once - and then returns to the note, whatever the panel did.
     *
     * The fence is set before the call, not after it: `window.print()` does not return until the panel
     * closes, so anything that arrives while the user is still choosing has to find the gate shut.
     * Nothing here reads a result; `window.print()` has none, and the system does not say which
     * printer or which "save as PDF" the user picked.
     */
    function printOnce() {
        if (printed) {
            return;
        }
        printed = true;
        hideSplash(doc);
        const raise = () => {
            try {
                win.print();
            } catch (error) {
                console.error(PREFIX + ' window.print threw: ' + error);
            }
            goBack();
        };
        // One frame, never a direct call from the handler: `window.print()` blocks the page's thread,
        // and a `note-ready` listener that blocks it starves every later listener of the same dispatch.
        // `setTimeout` is the fallback for a page with no frame scheduler - without it the print page
        // would simply stay open, which on this screen looks like the app hanging.
        if (typeof win.requestAnimationFrame === 'function') {
            win.requestAnimationFrame(raise);
        } else {
            setTimeout(raise, 0);
        }
    }

    /**
     * Upstream's readiness signal (`print.tsx:236-243`); there is no other one, and this is not a poll.
     *
     * An error report is the one case that does not print: a page that failed to render is not a note.
     */
    function onNoteReady(event) {
        const report = event === undefined || event === null ? undefined : event.detail;
        if (report !== undefined && report !== null && report.type === 'error') {
            console.error(PREFIX + ' the print page reported an error: ' +
                (typeof report.message === 'string' ? report.message : 'no message'));
            goBack();
            return;
        }
        printOnce();
    }

    win.addEventListener('note-ready', onNoteReady);

    // The catch-up for a page that reported before this listener existed: the report `print.tsx` parks
    // in `window._noteReady` is the same one the event carried, so it goes through the same handler -
    // one decision table, and `printOnce`'s fence keeps it to a single panel.
    const late = win._noteReady;
    if (late !== undefined && late !== null) {
        onNoteReady({ detail: late });
    }

    // The hardware back key: the host asks this function whether the page handled the press, and "no"
    // moves the app to the background (`BackKey.ets:152-157`). On the print page the honest answer is
    // always yes, and the handling is the same `history.back()` the answers use - which, before the
    // panel opens, is a cancel: nothing is printed and nothing is written.
    const backKey = wrapHandleBack(win, () => true, goBack);

    return {
        destroy() {
            win.removeEventListener('note-ready', onNoteReady);
            backKey.restore();
        }
    };
}

// No self-install: the glue is installed by whoever boots the document, which is the `?print` arm in
// `index.ts`. A self-install beside that would mean two `__triliumHandleBack` wraps over one page.
