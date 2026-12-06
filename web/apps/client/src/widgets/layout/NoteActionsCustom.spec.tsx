import { describe, expect, it, vi } from "vitest";

import appContext from "../../components/app_context";
import Component from "../../components/component";
import NoteContext from "../../components/note_context";
import { ViewScope } from "../../services/link";
import { buildNote } from "../../test/easy-froca";
import { renderInto } from "../../test/render";
import { ParentComponent } from "../react/react_utils";
import NoteActionsCustom from "./NoteActionsCustom";

describe("NoteActionsCustom", () => {
    it("offers to copy an image reference only for content it can show, in the note's own view", async () => {
        // The button loads the image service with the first note that offers it.
        const first = renderCopyButton({});
        await vi.waitFor(() => expect(first.querySelector("button.bx-copy")).not.toBeNull());
        expect(renderCopyButton({}).querySelector("button.bx-copy")).not.toBeNull();
        expect(renderCopyButton({ isProtected: true }).querySelector("button.bx-copy")).toBeNull();
        expect(renderCopyButton({}, { viewMode: "attachments" }).querySelector("button.bx-copy")).toBeNull();
    });

    it("opens the note type's help over the quick edit popup it stands in", () => {
        const triggerCommand = vi.spyOn(appContext, "triggerCommand").mockResolvedValue(undefined);
        const note = buildNote({ title: "Diagram", type: "mermaid" });
        const container = renderInto(
            <ParentComponent.Provider value={new Component()}>
                <NoteActionsCustom note={note} ntxId="_popup-editor" noteContext={{ viewScope: { viewMode: "default" } } as NoteContext} />
            </ParentComponent.Provider>
        );

        const helpButton = container.querySelector<HTMLElement>("button.bx-help-circle");
        expect(helpButton).not.toBeNull();
        helpButton?.click();
        expect(triggerCommand).toHaveBeenCalledWith("openInNestedPopup", { noteIdOrPath: "_help_s1aBHPd79XYj" });
        triggerCommand.mockRestore();
    });

    it("focuses its first button on the File and Image Properties shortcuts only for its own note context", async () => {
        const note = buildNote({ title: "Diagram", type: "mermaid" });
        const parent = new Component();
        const container = renderInto(
            <ParentComponent.Provider value={parent}>
                <NoteActionsCustom note={note} ntxId="ntx-split-2" noteContext={{ viewScope: { viewMode: "default" } } as NoteContext} />
            </ParentComponent.Provider>
        );
        const firstButton = container.querySelector(".note-actions-custom")?.firstElementChild;
        expect(firstButton).toBeTruthy();

        for (const eventName of [ "toggleRibbonTabFileProperties", "toggleRibbonTabImageProperties" ] as const) {
            (document.activeElement as HTMLElement | null)?.blur();
            await parent.handleEvent(eventName, { ntxId: "ntx-split-1" });
            expect(document.activeElement).not.toBe(firstButton);

            await parent.handleEvent(eventName, { ntxId: "ntx-split-2" });
            expect(document.activeElement).toBe(firstButton);
        }
    });

    // The upload item (`bx-folder-open`) and the download item (`bx-download`) are gone from every
    // note type; what each type keeps is drawn in the order below and loses nothing else.
    it("leaves the upload-a-revision and the download items out of a file note's menu", () => {
        expect(menuIcons({ type: "file", mime: "application/pdf" })).toEqual([ "bx-link-external" ]);
    });

    it("leaves the upload-a-revision and the download items out of an image note's menu", () => {
        expect(menuIcons({ type: "image", mime: "image/png" })).toEqual([ "bx-link-external", "bx-collapse-alt" ]);
    });

    it("leaves the download item out of the backend log's menu", () => {
        expect(menuIcons({ id: "_backendLog", type: "render", mime: "text/html" })).toEqual([ "bx-refresh" ]);
    });

    /**
     * The icon of each button the custom menu draws for the given note, in order. The copy-reference
     * item is left out: it comes from the image service, which loads on first use and so shows up a
     * turn later than the rest. Its own case above is what holds it in place.
     */
    function menuIcons(noteDef: Parameters<typeof buildNote>[0]) {
        const note = buildNote({ title: "Attachments", ...noteDef });
        const container = renderInto(
            <ParentComponent.Provider value={new Component()}>
                <NoteActionsCustom note={note} ntxId="ntx" noteContext={{ viewScope: { viewMode: "default" } } as NoteContext} />
            </ParentComponent.Provider>
        );
        return [ ...container.querySelectorAll<HTMLButtonElement>(".note-actions-custom button") ]
            .flatMap((button) => [ ...button.classList ].filter((className) => className.startsWith("bx-") && className !== "bx-copy"));
    }

    function renderCopyButton({ isProtected = false }: { isProtected?: boolean }, viewScope: ViewScope = { viewMode: "default" }) {
        const note = buildNote({ title: "Diagram", type: "mermaid" });
        note.isProtected = isProtected;
        const noteContext = { viewScope } as NoteContext;

        const container = renderInto(
            <ParentComponent.Provider value={new Component()}>
                <NoteActionsCustom note={note} ntxId="ntx" noteContext={noteContext} />
            </ParentComponent.Provider>
        );
        return container;
    }
});
