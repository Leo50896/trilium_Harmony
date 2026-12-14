import { ClassicEditor, Essentials, Paragraph, Widget, _setModelData as setModelData } from "ckeditor5";
import type { ModelPosition } from "ckeditor5";
import { beforeEach, describe, expect, it } from "vitest";

import { createTestEditor } from "../../test/editor-kit.js";
import { TestBoxPlugin } from "../../test/fixture-plugins.js";
import WidgetPressSelection from "./widget_press_selection.js";

describe("WidgetPressSelection", () => {
    let editor: ClassicEditor;
    /** The `testBox` widget's own DOM element, the one a press lands on. */
    let widgetDom: HTMLElement;
    /** The paragraph after it, the one a press on the text lands on. */
    let paragraphDom: HTMLElement;

    beforeEach(async () => {
        editor = await createTestEditor([Essentials, Paragraph, TestBoxPlugin, WidgetPressSelection]);
        setModelData(editor.model, "<testBox></testBox><paragraph>text</paragraph>");

        const domRoot = editor.editing.view.getDomRoot();
        const widget = domRoot?.querySelector<HTMLElement>(".ck-widget");
        const paragraph = domRoot?.querySelector<HTMLElement>("p");
        if (!widget || !paragraph) {
            throw new Error("the test model did not render a widget and a paragraph");
        }
        widgetDom = widget;
        paragraphDom = paragraph;
        // The caret starts in the text, so a press that selects no widget can be seen to leave it be.
        putCaretInParagraph();
    });

    it("a swipe, which fires a pointerdown and no mousedown, selects and focuses nothing", () => {
        pressTouch(widgetDom);

        expect(selectedWidget()).toBeNull();
        expect(caretIsInParagraph()).toBe(true);
        expect(editor.editing.view.document.isFocused).toBe(false);
    });

    it("a pointerdown on a widget selects and focuses nothing", () => {
        // The same press as above, asserted on its own: this event is what a swipe starts with, and
        // the day `Widget` listens to it again - an upgrade that rebinds it, or a `stopListening()`
        // that silently stopped matching - the widget is selected here again and this goes red.
        pressTouch(widgetDom);

        expect(selectedWidget()).toBeNull();
        expect(editor.editing.view.document.isFocused).toBe(false);
    });

    it("a mousedown on a widget selects and focuses it", () => {
        pressMouseDown(widgetDom);

        expect(selectedWidget()).toBe("testBox");
        expect(editor.editing.view.document.isFocused).toBe(true);
    });

    it("a mousedown in the text leaves the selection to the editor", () => {
        const caret = editor.model.document.selection.getFirstPosition();

        pressMouseDown(paragraphDom);

        // Not "some other selection": the caret the press started with, untouched, because a press
        // in the text is the editor's own press and this plugin has no word in it.
        expect(editor.model.document.selection.isCollapsed).toBe(true);
        expect(editor.model.document.selection.getFirstPosition()?.isEqual(caret as ModelPosition)).toBe(true);
    });

    it("no longer listens to pointerdown on the view document, which is what a swipe would use", () => {
        const viewDocumentEvents = findViewDocumentEvents(editor.plugins.get(Widget));

        // Guards for the probe itself: CKEditor keeps `listenTo()` bookkeeping in a private
        // registry, so first prove the registry is readable and is the one of the view document
        // (`Widget` listens to `mousedown` there for a triple click). An upgrade that moves that
        // bookkeeping fails here by name instead of letting the last expectation pass silently.
        expect(viewDocumentEvents).not.toBeNull();
        expect(Object.keys(viewDocumentEvents ?? {})).toContain("mousedown");

        expect(Object.keys(viewDocumentEvents ?? {})).not.toContain("pointerdown");

        // The other half of the same upgrade: the press has to be handled by this plugin instead.
        expect(Object.keys(findViewDocumentEvents(editor.plugins.get(WidgetPressSelection)) ?? {}))
            .toContain("mousedown");
    });

    /** Puts the caret at the end of the paragraph of the test model. */
    function putCaretInParagraph() {
        const paragraph = editor.model.document.getRoot()?.getChild(1);
        if (!paragraph?.is("element")) {
            throw new Error("the test model did not render a paragraph");
        }
        editor.model.change((writer) => {
            writer.setSelection(writer.createPositionAt(paragraph, "end"));
        });
    }

    /** The name of the widget the model selection is on, or `null` for a selection in the text. */
    function selectedWidget() {
        return editor.model.document.selection.getSelectedElement()?.name ?? null;
    }

    /** Whether the model selection is still the caret in the paragraph. */
    function caretIsInParagraph() {
        return !!editor.model.document.selection.getFirstPosition()?.findAncestor("paragraph");
    }
});

/** A press of a finger, the start of a swipe: a `pointerdown`, which a scroll never follows up. */
function pressTouch(element: HTMLElement) {
    element.dispatchEvent(new PointerEvent("pointerdown", {
        bubbles: true, cancelable: true, pointerType: "touch", isPrimary: true
    }));
}

/**
 * A press the browser decided is a click: this event, and no other, is what a tap and a mouse press
 * both produce and what a swipe never produces.
 */
function pressMouseDown(element: HTMLElement) {
    element.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true }));
}

/**
 * The callbacks a plugin listens to on the view document, by event name, or `null` when the
 * registry cannot be read. `EventEmitter.listenTo()` records them in a private object keyed by a
 * module-private symbol - there is no public accessor - so the symbol is found by shape: the one
 * whose entries name an emitter and its callbacks.
 */
function findViewDocumentEvents(widgetPlugin: Widget) {
    const viewDocument = widgetPlugin.editor.editing.view.document;
    for (const symbol of Object.getOwnPropertySymbols(widgetPlugin)) {
        const registry = (widgetPlugin as unknown as Record<symbol, unknown>)[symbol];
        if (!registry || typeof registry !== "object") {
            continue;
        }
        for (const entry of Object.values(registry as Record<string, unknown>)) {
            const { emitter, callbacks } = entry as { emitter?: unknown; callbacks?: unknown };
            if (emitter === viewDocument && callbacks && typeof callbacks === "object") {
                return callbacks as Record<string, unknown>;
            }
        }
    }
    return null;
}
