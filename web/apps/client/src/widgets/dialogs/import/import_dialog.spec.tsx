import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import Component from "../../../components/component";
import { renderInto } from "../../../test/render";
import { ParentComponent } from "../../react/react_utils";
import ImportDialog from "./import_dialog";

// `t` answers with the key, so a card is recognised by the catalogue entry it draws and an entry that
// is gone cannot hide behind reworded text.
vi.mock("../../../services/i18n", () => ({ t: (key: string) => key }));
vi.mock("../../../services/tree", () => ({
    default: {
        getNoteTitle: async () => "root"
    }
}));
// Raises the modal at once, so that it has the Bootstrap instance it closes through.
vi.mock("../../../services/dialog", () => ({
    openDialog: async (dialog: JQuery<HTMLElement>) => dialog
}));

/** The picker's entries, top to bottom, by the catalogue key each card draws. */
const cardNames = (container: HTMLElement) => [ ...container.querySelectorAll(".selectable-card-name") ].map((name) => name.textContent);

/** The six third-party sources, in the order the registry lists them. */
const THIRD_PARTY_SOURCES = [ "onenote_import.name", "notion_import.name", "keep_import.name", "evernote_import.name", "anytype_import.name", "obsidian_import.name" ];

/** The modal's own title, as drawn. `t` answers with the key, so the generic and the resolved title differ. */
const title = (container: HTMLElement) => container.querySelector(".modal-title")?.textContent;

/** The footer's Cancel button, by the key it draws. A Button keeps room for a shortcut, hence the trim. */
const cancelButton = (container: HTMLElement) => [ ...container.querySelectorAll("button") ]
    .find((button) => button.textContent?.trim() === "modal.cancel");

/** Reports the platform the way the app does — `window.glob.device`, which `isMobile()` reads first. */
function setPlatform(device: "mobile" | "desktop") {
    const host = window as unknown as { glob?: Record<string, unknown> };
    host.glob = { ...host.glob, device };
}

describe("ImportDialog", () => {
    let host: Component;
    let container: HTMLElement;
    let platformBefore: unknown;

    beforeEach(() => {
        platformBefore = (window as unknown as { glob?: unknown }).glob;
    });

    afterEach(() => {
        (window as unknown as { glob?: unknown }).glob = platformBefore;
    });

    async function open(device: "mobile" | "desktop") {
        setPlatform(device);
        host = new Component();
        container = renderInto(
            <ParentComponent.Provider value={host}>
                <ImportDialog />
            </ParentComponent.Provider>
        );
        await act(async () => {
            void host.handleEventInChildren("showImportDialog", { noteId: "root" });
        });
    }

    describe("on a phone", () => {
        beforeEach(async () => {
            await open("mobile");
        });

        it("offers the file import as its only source", () => {
            expect(cardNames(container)).toStrictEqual([ "import.cardName" ]);
        });

        it("draws no services grid, not even an empty one", () => {
            expect(container.querySelector(".selectable-card-grid")).toBeNull();
        });

        it("offers none of the six third-party sources", () => {
            const shown = cardNames(container);

            expect(THIRD_PARTY_SOURCES.filter((key) => shown.includes(key))).toStrictEqual([]);
        });
    });

    describe("on the desktop", () => {
        beforeEach(async () => {
            await open("desktop");
        });

        it("still offers the file import and all six third-party sources", () => {
            expect(cardNames(container)).toStrictEqual([ ...THIRD_PARTY_SOURCES, "import.cardName" ]);
        });

        it("draws the six in the services grid above the file import", () => {
            expect(container.querySelector(".selectable-card-grid")).not.toBeNull();
        });
    });

    it("keeps the file picker, with Import waiting for a file to be chosen", async () => {
        await open("mobile");
        expect(container.querySelector(".file-drop-zone")).not.toBeNull();

        // A button draws its label with the room for a keyboard shortcut after it, hence the trim.
        const importButton = [ ...container.querySelectorAll("button") ]
            .find((button) => button.textContent?.trim() === "import.import");
        expect(importButton).toBeDefined();
        expect(importButton?.disabled).toBe(true);
    });

    it("names the note it imports into every time it is opened, even for the same note", async () => {
        await open("mobile");
        expect(title(container)).toBe("import.importIntoNoteNamed");

        // Close it the way a person does and open it again for the very same note. The second opening
        // has to ask for that note's title again: it is cleared on every show, so a resolution keyed on
        // the note id alone would leave the dialog named generically from the second time on.
        await act(async () => {
            cancelButton(container)?.click();
        });
        await act(async () => {
            void host.handleEventInChildren("showImportDialog", { noteId: "root" });
        });

        // The title comes out of a promise, and this show is not the one that mounted the dialog: its
        // resolution lands one flush later. Without a re-resolution it never lands at all.
        await act(async () => {});
        expect(title(container)).toBe("import.importIntoNoteNamed");
    });
});
