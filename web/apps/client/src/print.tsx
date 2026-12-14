import { render } from "preact";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";

import Component from "./components/component";
import FNote from "./entities/fnote";
import content_renderer from "./services/content_renderer";
import { createFontStylesheet } from "./services/font";
import froca from "./services/froca";
import { waitForPendingRenders } from "./services/pending_renders";
import { isElectron } from "./services/utils";
import { CustomNoteList, useNoteViewType } from "./widgets/collections/NoteList";
import { ParentComponent } from "./widgets/react/react_utils";

interface RendererProps {
    note: FNote;
    onReady: (data: PrintReport) => void;
    onProgressChanged?: (progress: number) => void;
}

export type PrintReport = {
    type: "single-note";
} | {
    type: "collection";
    ignoredNoteIds: string[];
} | {
    type: "error";
    message: string;
    stack?: string;
};

/**
 * The note path the print view is being asked for, read from the URL **now**.
 *
 * A function on purpose, not a constant: this module evaluates once per document, and the document
 * outlives one request for a note - `renderInto()` may be asked for a different note than the one
 * `main()` loaded. "Which note" is a question to ask at each use, never a value to remember.
 */
function requestedNotePath(): string {
    return window.location.hash.substring(1);
}

/** The note id of the last segment of a note path - the note a print request names. */
function noteIdOf(notePath: string): string | undefined {
    return notePath.split("/").at(-1);
}

export async function main() {
    const notePath = requestedNotePath();
    const noteId = noteIdOf(notePath);
    // `console.info` on purpose (temporary, S6): the shell forwards info and error to the JSAPP log but
  // debug is filtered, and this line is how a device pass tells "the mount ran" from "it did not".
  console.info("[print] Rendering the print page for", notePath || "(no note path)");
    if (!noteId) return;

    await import("./print.css");

    // Nothing is injected here on purpose: the `@page` rule and the font stylesheet have to hold on
    // **every** mount, so they live in `preparePrintDocument()`, which `renderInto()` calls. `main()`
    // keeps only what is document-level and once-only (the stylesheet import above), and it ends in
    // `renderInto()` - so the prepare has one road in, not two.
    await loadNote(noteId);

    const bodyWrapper = document.createElement("div");
    bodyWrapper.id = "print-root";
    const printRoot = document.getElementById("print-root") ?? document.body.appendChild(bodyWrapper);
    renderInto(printRoot);
    // A `?print` boot has no `#print-root` in the page, so one is appended here and rendered into;
    // a document that already carries one is rendered into instead of into a second copy. The id is
    // not decoration: `print.css` keys its rules off `#print-root`, and `App` looks the node up by it
    // to write `data-note-type`.
}

/** One note loaded for printing: what it is, and which note id it was loaded for. */
type LoadedNote = { note: FNote | null | undefined; noteId: string };

/**
 * Loads the note to print and makes it the one `renderInto()` renders.
 *
 * Kept apart from `main()` because it is the part a later mount repeats: `main()` runs once per
 * document, while a second mount in the same app process asks for another note and has to load it
 * through `renderInto()`. Everything here is per-note - the lookup, `document.title` (that is what
 * `printToPDF()` names the file after) and the failure report - so it happens again for the new note
 * instead of the first note's title and body being reused.
 */
async function loadNote(noteId: string): Promise<LoadedNote> {
    const note = await froca.getNote(noteId);
    console.debug("[print] Note loaded:", noteId, note?.type);

    // printToPDF() and the browser print dialog name the document after document.title. Re-done for
    // every note loaded, or the second print would be saved under the first note's name. Known
    // boundary, left as it was: leaving print does not restore the app's own title (`releasePrint`
    // does not touch it), so the app document keeps the last printed note's title.
    if (note?.title) {
        document.title = note.title;
    }

    if (!note) {
        reportPrintError(new Error(`The note to print (${noteId}) could not be loaded.`));
    }

    const entry: LoadedNote = { note, noteId };
    loaded = entry;
    return entry;
}

/**
 * The note `renderInto()` last rendered, kept **with the note id it was loaded for**.
 *
 * This module evaluates **once** per document, so the first mount is served by `main()` running as a
 * side effect of that evaluation and every later mount finds the module cached. `renderInto` is the
 * re-runnable entry, and the note id is what makes it safe: the app process is never unmounted, so a
 * second `mountPrint()` for another note arrives here with `loaded` still holding the *first* note.
 * Rendering that would print the previous note again, so the id is compared with the URL before the
 * cache is used (see `renderInto`).
 */
let loaded: LoadedNote | null = null;

/**
 * Puts the document back in the state a print view needs, on **every** mount.
 *
 * The granularity is the point. A second request for a note in the same document needs the state the
 * first one had, and these injections used to happen only in `main()`, which runs once per document -
 * so the second print lost the 2 cm margins the first one had and ran to the paper edge. The print
 * page is the thing that carries `@page { margin: 25mm }`
 * (`qa/mobile-print/T-01/case-01-export-pdf-shape.test.mjs:282`).
 *
 * **Idempotent**, and the only place these two injections happen: `renderInto()` calls it, and `main()`
 * ends in `renderInto()`, so a boot and a second mount prepare the document the same way.
 */
function preparePrintDocument(): void {
    // Browser printing relies on @page margins since there's no programmatic control.
    // Electron uses printToPDF() margins instead, so we only inject this for the browser path.
    if (!isElectron() && !document.querySelector("style[data-print-page]")) {
        const style = document.createElement("style");
        // Marked so the node can be found by name and taken off again: an unmarked `<style>` that
        // only affects printing is still a leftover.
        style.dataset.printPage = "";
        style.textContent = "@page { margin: 25mm; }";
        document.head.appendChild(style);
    }

    // The font options declare `--detail-font-family`, which the printed content is drawn in. One
    // stylesheet for the document, never one per mount: `applyFontCss()` updates only the **first**
    // match (`services/font.ts:27-34`), so the copy appended by a second mount is the one that goes
    // stale the moment the font option changes. And it is NOT rebuilt from `window.glob.fontCss`: in
    // this same-document route that stylesheet belongs to the app (`index.ts:193`), not to the print
    // view, and `window.glob.fontCss` is the boot snapshot - rebuilding it would fall back to the boot
    // font after a font change made in this session. Sharing the live one is what keeps the printed
    // page in the font the user picked; a `?print` boot has no app to add one, so it gets it from here.
    const marked = Array.from(document.head.querySelectorAll<HTMLStyleElement>("style[data-font-stylesheet]"));
    for (const duplicate of marked.slice(1)) {
        duplicate.remove();
    }
    if (marked.length === 0) {
        document.head.appendChild(createFontStylesheet(window.glob.fontCss ?? ""));
    }
}

/**
 * Renders the print view into `container`; answers `{ unmount() }`, which is preact's `render(null, …)`.
 *
 * The note rendered is the one the **current** URL names, not whatever `loaded` happens to hold: the
 * module outlives one request, so `loaded` is only a cache for the note of the same id (a second
 * request for the same note, or `main()`'s own call right after it loaded that note). A different id -
 * a second print in one document - loads that note first, exactly as the first request did.
 *
 * Returns synchronously (a caller keeps `renderInto`'s answer as the handle to unmount with), so the
 * load runs on and paints when it answers. **Never throws**: no note in the URL, or a note the
 * cache does not have, is reported and drawn as the error page; a lookup that rejects is reported the
 * same way and left blank, as before.
 */
export function renderInto(container: HTMLElement): { unmount(): void } {
    const noteId = noteIdOf(requestedNotePath());

    // Before anything is drawn: whatever a previous pass took back out has to come back, or the
    // second print is the one without page margins.
    preparePrintDocument();

    // Nothing to print - the URL names no note. Answered the way an unloadable note is answered
    // (`loadNote` reports it and the view says so), never by raising: every caller runs this with no
    // `try` around it (the print arm's `main()` chain ends in a bare call), so an exception here would
    // end as an unhandled rejection - no view and no `note-ready` at all, which is a print page that
    // never prints and never leaves.
    if (!noteId) {
        reportPrintError(new Error("The print page was opened without a note to print."));
        return renderPrintView(container, { note: null, noteId: "" });
    }

    let unmounted = false;
    let painted: { unmount(): void } | null = null;
    const paint = (entry: LoadedNote) => {
        // A release while the note was loading wins: nothing is drawn into a container that is gone.
        if (unmounted) return;
        painted = renderPrintView(container, entry);
    };

    if (loaded?.noteId === noteId) {
        paint(loaded);
    } else {
        // The `void` is deliberate: the entry point is synchronous and its caller keeps the returned
        // handle straight away, and the first request shows the same blank interval while `main()`
        // runs the very same lookup.
        void loadNote(noteId).then(paint, (error: unknown) => {
            console.error("[print] Loading the note to print failed:", error);
            reportPrintError(error);
        });
    }

    return {
        unmount() {
            unmounted = true;
            painted?.unmount();
        }
    };
}

/** Draws one loaded note into `container`; the JSX lives here so `renderInto`'s decision stays plain. */
function renderPrintView(container: HTMLElement, { note, noteId }: LoadedNote): { unmount(): void } {
    render(<App note={note} noteId={noteId} />, container);
    return {
        unmount() {
            render(null, container);
        }
    };
}

export function App({ note, noteId }: { note: FNote | null | undefined, noteId: string }) {
    const sentReadyEvent = useRef(false);
    const onProgressChanged = useCallback((progress: number) => {
        if (window.electronApi) {
            window.electronApi.printing.sendPrintProgress(progress);
        } else {
            window.dispatchEvent(new CustomEvent("note-load-progress", { detail: { progress } }));
        }
    }, []);
    const onReady = useCallback((printReport: PrintReport) => {
        if (sentReadyEvent.current) return;
        window.dispatchEvent(new CustomEvent("note-ready", {
            detail: printReport
        }));
        window._noteReady = printReport;
        sentReadyEvent.current = true;
    }, []);
    const props: RendererProps | undefined | null = note && { note, onReady, onProgressChanged };

    // Keep this hook above the early return so hook order stays stable across renders.
    useLayoutEffect(() => {
        if (note) {
            // On the print root, not on the app's <body>: the attribute stays in the document after
            // release, and the scoped rule `#print-root[data-note-type=...]` needs it there anyway.
            document.getElementById("print-root")?.setAttribute("data-note-type", note.type);
        }
    }, [ note ]);

    if (!note || !props) return <Error404 noteId={noteId} />;

    return (
        <>
            {note.type === "book" || note.type === "search"
                ? <CollectionRenderer {...props} />
                : <SingleNoteRenderer {...props} />
            }
        </>
    );
}

/**
 * The blocks that draw something on the sheet even when they hold no text: a table of empty cells, a
 * code block, a picture, a rule, a canvas, an embed. `<hr>` is on the list because it draws a line.
 */
const PRINTABLE_BLOCKS = "img, svg, table, pre, hr, canvas, iframe";

/** The class `print.css:446-449` puts `break-after: always` on: a page break the user inserted. */
const PAGE_BREAK_CLASS = "page-break";

/** Whether a run of characters puts no ink on the sheet: empty, or nothing but non-breaking spaces. */
function printsNoText(text: string | null | undefined): boolean {
    return (text ?? "").replace(/\u00A0/g, "").trim() === "";
}

/** The text carried directly by `element`, ignoring what its children hold. */
function ownText(element: Element): string {
    let text = "";
    for (const node of Array.from(element.childNodes ?? [])) {
        // `#text` rather than `Node.TEXT_NODE`: the print page's unit cases hand this view its DOM
        // through a small stub, and they provide no `Node` global.
        if (node.nodeName === "#text") {
            text += node.textContent ?? "";
        }
    }
    return text;
}

/**
 * Drops the blocks at the END of the rendered copy that put nothing on the sheet, and stops at the
 * first one that does.
 *
 * Why this exists: a note whose content ends in a long run of empty paragraphs exports with a page per
 * run of them instead of one page. The note that produced the two blank pages ends in 56
 * `<p>&nbsp;</p>`, which grew `#print-root` to about 2.46 sheets, and pages 2-3 then held nothing but
 * its white background (`docs/jobs/system-print-export/T-20-device.md` §5). Those paragraphs carry no
 * meaning on paper, so trimming them cannot change what the sheet shows.
 *
 * Four boundaries, all of them load-bearing:
 *  - Only the TAIL. A blank paragraph in the middle is an empty line the user can see, and it stays.
 *  - A `.page-break` is never removed, and the walk stops at one: it is the user's own forced break,
 *    and deleting what is in front of it would be trimming the middle, not the tail.
 *  - "Nothing on the sheet" means no text of its own (a non-breaking space is not text) and no block
 *    from `PRINTABLE_BLOCKS` anywhere inside it - an empty table is still content.
 *  - Only the printed copy. This runs on the DOM built for this page, so the note's own source and
 *    `utcDateModified` are untouched.
 */
function trimEmptyTail(node: Element): void {
    for (;;) {
        const children = node.children;
        const last: Element | undefined = children[children.length - 1];
        if (!last || last.classList.contains(PAGE_BREAK_CLASS) || last.matches(PRINTABLE_BLOCKS)
            || !printsNoText(ownText(last))) {
            return;
        }

        if (last.children.length > 0) {
            // A container of blocks (`.ck-content`, a list, a tab panel): its own tail decides, and it
            // is only dropped once nothing is left in it.
            trimEmptyTail(last);
            if (last.children.length > 0) {
                return;
            }
        }
        last.remove();
    }
}

export function SingleNoteRenderer({ note, onReady }: RendererProps) {
    const containerRef = useRef<HTMLDivElement>(null);

    useLayoutEffect(() => {
        async function load() {
            const container = containerRef.current;
            /* v8 ignore next -- @preserve: ref is always attached by the time this layout effect runs */
            if (!container) return;

            if (note.type === "spreadsheet") {
                // Render spreadsheet as HTML tables instead of an image.
                const { renderSpreadsheetToHtml } = await import("@triliumnext/commons/src/lib/spreadsheet/render_to_html");
                const blob = await note.getBlob();
                const html = renderSpreadsheetToHtml(blob?.content ?? "");
                container.innerHTML = html;
            } else {
                if (note.type === "text") {
                    await import("@triliumnext/ckeditor5/src/theme/ck-content.css");
                    await import("@triliumnext/ckeditor5/src/theme/multicolumn.css");
                    await import("@triliumnext/ckeditor5/src/theme/aside.css");
                }
                // Printing preserves full embed nesting (see expandNestedEmbeds). The print page has
                // no component tree, so a JSX render note mounts under a bare root `Component`.
                const { $renderedContent } = await content_renderer.getRenderedContent(note, {
                    noChildrenList: true,
                    expandNestedEmbeds: true,
                    mediaEnvironment: "native",
                    parentComponent: new Component()
                });
                container.replaceChildren(...$renderedContent);

                // A tail of empty paragraphs is not content: on paper it is only blank pages (see
                // `trimEmptyTail`). Done before the render passes below so they work on what is left.
                trimEmptyTail(container);

                // Note types rendered as a mounted component (an AI chat) start their transform
                // passes — mermaid, syntax highlighting, embedded notes — in a layout effect that
                // getRenderedContent does not await. Printing snapshots the page, so wait for those
                // to settle first; otherwise they land after the capture and are missing from the PDF.
                await waitForPendingRenders(container);

                // Wait for all images to load. A lazy image, such as a link embed's favicon, never
                // scrolls into the print window's viewport, so it would fire neither `load` nor `error`.
                const images = Array.from(container.querySelectorAll("img"));
                for (const img of images) {
                    img.loading = "eager";
                }
                await Promise.all(
                    images.map(img => {
                        if (img.complete) return Promise.resolve();
                        return new Promise<void>(resolve => {
                            img.addEventListener("load", () => resolve(), { once: true });
                            img.addEventListener("error", () => resolve(), { once: true });
                        });
                    })
                );
            }

            // Check custom CSS.
            await loadCustomCss(note);

            // Wait for all fonts (including those from custom CSS) to finish loading.
            await document.fonts.ready;
        }

        let cancelled = false;
        load().then(() => requestAnimationFrame(() => {
            if (!cancelled) onReady({ type: "single-note" });
        })).catch((error: unknown) => {
            if (cancelled) return;
            console.error("[print] Rendering the note failed:", error);
            onReady({
                type: "error",
                message: error instanceof Error ? error.message : String(error),
                stack: error instanceof Error ? error.stack : undefined
            });
        });
        return () => {
            cancelled = true;
        };
    }, [ note ]);

    return <>
        <h1>{note.title}</h1>
        <main ref={containerRef} />
    </>;
}

export function CollectionRenderer({ note, onReady, onProgressChanged }: RendererProps) {
    const viewType = useNoteViewType(note);
    // A saved search holds its results as virtual children only once it has run server-side.
    const [ ready, setReady ] = useState(note.type !== "search");
    // The print page has no component tree, so the view's hooks get a bare root `Component`.
    const [ rootComponent ] = useState(() => new Component());

    useEffect(() => {
        if (note.type !== "search") {
            return;
        }

        let cancelled = false;
        console.debug("[print] Running the saved search…");
        void froca.loadSearchNote(note.noteId)
            .then((result) => {
                if (cancelled) return;

                // The query's own errors come back resolved, in `error`.
                if (result?.error) {
                    console.warn("[print] The saved search failed:", result.error);
                    onReady({ type: "error", message: result.error });
                    return;
                }

                console.debug("[print] The saved search run finished.");
                setReady(true);
            })
            .catch((e: unknown) => {
                if (cancelled) return;

                console.warn("[print] Unable to run the saved search being printed:", e);
                onReady({
                    type: "error",
                    message: e instanceof Error ? e.message : String(e),
                    stack: e instanceof Error ? e.stack : undefined
                });
            });
        return () => {
            cancelled = true;
        };
    }, [ note, onReady ]);

    if (!ready) return null;

    return (
        <ParentComponent.Provider value={rootComponent}>
            <CustomNoteList
                viewType={viewType}
                isEnabled
                note={note}
                notePath={note.getBestNotePath().join("/")}
                ntxId="print"
                highlightedTokens={null}
                media="print"
                onReady={async (data: PrintReport) => {
                    await loadCustomCss(note);
                    await document.fonts.ready;
                    onReady(data);
                }}
                onProgressChanged={onProgressChanged}
            />
        </ParentComponent.Provider>
    );
}

export function Error404({ noteId }: { noteId: string }) {
    return (
        <main>
            <p>The note you are trying to print could not be found.</p>
            <small>{noteId}</small>
        </main>
    );
}

export async function loadCustomCss(note: FNote) {
    const printCssNotes = await note.getRelationTargets("printCss");
    const loadPromises: JQueryPromise<void>[] = [];

    for (const printCssNote of printCssNotes) {
        if (!printCssNote || (printCssNote.type !== "code" && printCssNote.mime !== "text/css")) continue;

        const linkEl = document.createElement("link");
        // Relative like the fonts link above, so it resolves under a subpath deployment
        linkEl.href = `api/notes/${printCssNote.noteId}/download`;
        linkEl.rel = "stylesheet";

        const promise = $.Deferred();
        loadPromises.push(promise.promise());
        linkEl.onload = () => promise.resolve();
        linkEl.onerror = () => {
            console.warn(`Unable to load the print stylesheet ${printCssNote.noteId}; printing without it.`);
            promise.resolve();
        };

        document.head.appendChild(linkEl);
    }

    await Promise.allSettled(loadPromises);
}

/** index.ts holds the splash up until the note has rendered. */
window.addEventListener("error", (e) => console.error("[print] Uncaught error in the print page:", e.error ?? e.message));
window.addEventListener("unhandledrejection", (e) => console.error("[print] Unhandled rejection in the print page:", e.reason));

export const ready = main().catch((error: unknown) => {
    console.error("[print] The print page failed to render:", error);
    reportPrintError(error);
});

/**
 * Tells the window that opened the print page that it should not wait for a render any longer, so a
 * failure shows as the print report rather than as a print that never starts.
 */
function reportPrintError(error: unknown) {
    const message = error instanceof Error ? error.message : String(error);
    const stack = error instanceof Error ? error.stack : undefined;
    window.dispatchEvent(new CustomEvent("note-ready", { detail: { type: "error", message, stack } }));
}
