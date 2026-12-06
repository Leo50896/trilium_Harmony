// @vitest-environment happy-dom
/**
 * Guards what `custom.css` does to the viewer's toolbar.
 *
 * pdf.js gives us no switch for this: the `PdfView` component takes five properties and all five
 * are about page layout, none about chrome (`@hms.officeservice.PdfView.d.ets:1384-1434`), and the
 * vendored viewer has no `showToolbar`/`readOnly` of its own. So a toolbar control we do not want is
 * hidden by a rule in this stylesheet and nowhere else - which makes the stylesheet the thing to
 * test, not an afterthought.
 *
 * Why happy-dom instead of comparing the file's text: the claim being made is "this control does not
 * render". The cascade decides that, so the test renders the stylesheet into a document and reads
 * the computed style back. A rule that a later block overrides, a declaration swallowed by a nested
 * block, and a selector that hides the neighbouring control all fail here; a selector that merely
 * appears in a comment does not pass here.
 *
 * The markup is the slice of `viewer/viewer.html` these assertions need, trimmed to the controls
 * named below; the Playwright suite covers the real document.
 */
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";

import { Window } from "happy-dom";
import { describe, expect, it } from "vitest";

/**
 * Locates `src/custom.css`, walking up from the working directory so the suite runs the same from
 * the package directory and from the monorepo root (as `test/viewer_bundle.ts` does for the bundle).
 */
function resolveStylesheet(): string {
    const relative = join("src", "custom.css");
    let dir = process.cwd();
    for (;;) {
        for (const candidate of [ join(dir, relative), join(dir, "packages", "pdfjs-viewer", relative) ]) {
            try {
                readFileSync(candidate);
                return candidate;
            } catch {
                // Keep walking: a miss here only means this directory is not the package root.
            }
        }
        const parent = dirname(dir);
        if (parent === dir) {
            throw new Error("Could not locate src/custom.css");
        }
        dir = parent;
    }
}

/**
 * The computed `display` the browser gives each control, with the stylesheet applied.
 *
 * The toolbar the controls sit in is the viewer's own two-level wrapper (`#toolbarContainer` >
 * `#toolbarViewer`), because rules in the stylesheet are written against that ancestry and an
 * element tested outside it would be tested against a different cascade.
 */
function computedDisplays(ids: string[]): Map<string, string> {
    const window = new Window();
    const controls = ids.map((id) => `<div id="${id}" class="toolbarButtonWithContainer"></div>`).join("");
    window.document.write(
        `<style>${readFileSync(resolveStylesheet(), "utf8")}</style>`
        + `<div id="toolbarContainer"><div id="toolbarViewer">${controls}</div></div>`
    );

    const displays = new Map<string, string>();
    for (const id of ids) {
        const element = window.document.getElementById(id);
        expect(element, `the test's own markup has no #${id}`).not.toBeNull();
        displays.set(id, window.getComputedStyle(element!).display);
    }
    return displays;
}

describe("the secondary toolbar toggle", () => {
    it("is hidden", () => {
        // `»` opens print, presentation mode, page navigation, rotation, cursor and scroll mode, and
        // document properties. None of that is annotation, but the user named it on 2026-12-02 as
        // part of the same toolbar noise the read-only rendering removed (see `file/Pdf.tsx`), and
        // pdf.js offers no way to remove it short of this rule.
        expect(computedDisplays([ "secondaryToolbarToggle" ]).get("secondaryToolbarToggle")).toBe("none");
    });
});

describe("the browsing controls", () => {
    it("stay on the toolbar", () => {
        // Hiding the toggle must not take its neighbours with it: find, the page number box and the
        // zoom pair are what the read-only rendering keeps (PRD §2.2).
        const displays = computedDisplays([ "viewFindButton", "pageNumber", "zoomOutButton", "zoomInButton" ]);

        for (const [ id, display ] of displays) {
            expect(display, `#${id} is hidden - hiding the secondary toolbar toggle took a browsing control with it`)
                .not.toBe("none");
        }
    });
});
