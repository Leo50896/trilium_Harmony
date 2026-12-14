import { isWidget, Plugin, Widget } from "ckeditor5";
import type { ViewDocumentMouseDownEvent, ViewElement } from "ckeditor5";

/**
 * Selects the widget a press lands on only when that press is a click, by taking the widget
 * selection off `Widget`'s `pointerdown` and putting it on `mousedown`.
 *
 * `pointerdown` makes a scroll show the keyboard and the widget toolbar: a finger that ends up
 * scrolling fires it the moment it touches the screen, before the browser knows what the gesture
 * is, and `Widget` selects and focuses the widget it landed on right there. A `mousedown` is the
 * browser's own verdict on the same gesture - a mouse fires it on a press, a finger fires it only
 * on a tap - and a scroll never fires it. So nothing here has to be cancelled, delayed or
 * replayed: the event this plugin acts on does not exist during a swipe.
 */
export default class WidgetPressSelection extends Plugin {

    static get pluginName() {
        return "WidgetPressSelection" as const;
    }

    static get requires() {
        return [Widget] as const;
    }

    afterInit() {
        const viewDocument = this.editor.editing.view.document;

        // `Widget` listens to `pointerdown` and to nothing else of the pointer events, so this takes
        // its whole press handling away without touching any other listener on the document.
        this.editor.plugins.get(Widget).stopListening(viewDocument, "pointerdown");

        // `high` so the selection is in the model before the handlers of `Widget` and of the
        // selection observer run for the same press.
        this.listenTo<ViewDocumentMouseDownEvent>(viewDocument, "mousedown", (_evt, data) => {
            this.selectPressed(data.target);
        }, { priority: "high" });
    }

    /** Focuses the editor and selects the widget the press landed on, if it landed on one. */
    private selectPressed(target: ViewElement | null) {
        const widget = target && findPressedWidget(target);
        const modelElement = widget && this.editor.editing.mapper.toModelElement(widget);
        if (!modelElement) {
            return;
        }

        this.editor.editing.view.focus();
        this.editor.model.enqueueChange({ isUndoable: false }, writer => {
            writer.setSelection(modelElement, "on");
        });
    }
}

/**
 * The widget that a press on `target` selects, or `null` when the press belongs to the text.
 *
 * It is the widget when `target` is one, or when the nearest ancestor that is a widget or an
 * editable is a widget. A press inside a nested editable - a table cell, the editor an embed holds -
 * meets that editable first and is left to the text, which is also where `Widget`'s own press
 * handler stops: a tap into a table cell puts the caret in the cell instead of selecting the whole
 * table around it, so no widget toolbar opens over the keyboard.
 */
function findPressedWidget(target: ViewElement): ViewElement | null {
    for (const node of [target, ...target.getAncestors()]) {
        if (node.is("element") && isWidget(node)) {
            return node;
        }
        if (node.is("editableElement")) {
            return null;
        }
    }
    /* v8 ignore next -- defensive: the walk ends at the editable root of the editor, which is always an ancestor */
    return null;
}

declare module "ckeditor5" {
    interface PluginsMap {
        [WidgetPressSelection.pluginName]: WidgetPressSelection;
    }
}
