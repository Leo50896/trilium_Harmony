import { readFileSync } from "node:fs";
import { join } from "node:path";

import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type Component from "../../components/component";
import FBranch from "../../entities/fbranch";
import type FNote from "../../entities/fnote";
import content_renderer from "../../services/content_renderer";
import froca from "../../services/froca";
import type LoadResults from "../../services/load_results";
import note_create from "../../services/note_create";
import search from "../../services/search";
import { buildNote, buildNotes } from "../../test/easy-froca";
import { renderInto } from "../../test/render";
import { ParentComponent } from "../react/react_utils";
import { CurrentNoteActions, ForwardToNoteButton, getChevronIcon, getListedChildCount, getPreviewNoteIds, OpenNoteFooter, PreviewSlot, TitleWithIndicators, UnhoistButton, WorkspaceCards } from "./MobileNoteNavigator";

const treeContextMenu = vi.hoisted(() => ({ loaded: false }));
vi.mock("../../menus/tree_context_menu", async (importOriginal) => {
    treeContextMenu.loaded = true;
    return await importOriginal<typeof import("../../menus/tree_context_menu")>();
});

vi.mock("../../services/i18n", () => ({
    t: (key: string, options?: object) => (options ? `${key} ${JSON.stringify(options)}` : key),
    translationsInitializedPromise: Promise.resolve()
}));

/** A parent component that collects the `entitiesReloaded` handlers, and fires them with the `LoadResults` methods given. */
function reloadingParent(extra: object = {}) {
    const handlers: ((data: unknown) => void)[] = [];
    const parent = {
        componentId: "cid",
        registerHandler: (name: string, callback: (data: unknown) => void) => {
            if (name === "entitiesReloaded") handlers.push(callback);
        },
        removeHandler: () => {},
        ...extra
    } as unknown as Component;
    const reload = (loadResults: object) => act(() => {
        for (const handler of handlers) handler({ loadResults });
    });
    return { parent, reload };
}

describe("MobileNoteNavigator", () => {
    it("loads the tree's context menu only once a note is long pressed, not with the navigator", () => {
        expect(treeContextMenu.loaded).toBe(false);
    });
});

describe("getListedChildCount", () => {
    buildNotes([
        { id: "parent", title: "Parent", children: [
            { id: "plain", title: "Plain" },
            { id: "archived", title: "Archived", "#archived": "" },
            { id: "_hidden", title: "Hidden" }
        ] }
    ]);
    const parent = froca.getNoteFromCache("parent");
    parent?.children.push("notLoaded");

    it("counts the children the navigator lists", () => {
        expect(parent).toBeDefined();
        if (!parent) return;

        expect(getListedChildCount(parent, true)).toBe(2);
        expect(getListedChildCount(parent, false)).toBe(3);
    });
});

describe("getChevronIcon", () => {
    it("points back toward the leading edge and forward toward the trailing one", () => {
        const { isRtl } = glob;
        try {
            glob.isRtl = false;
            expect([ getChevronIcon("back"), getChevronIcon("forward") ]).toEqual([ "bx bx-chevron-left", "bx bx-chevron-right" ]);
            glob.isRtl = true;
            expect([ getChevronIcon("back"), getChevronIcon("forward") ]).toEqual([ "bx bx-chevron-right", "bx bx-chevron-left" ]);
        } finally {
            glob.isRtl = isRtl;
        }
    });
});

describe("getPreviewNoteIds", () => {
    it("keeps the previews of the columns shown last, and the one about to be shown", () => {
        expect(getPreviewNoteIds([], "a")).toEqual([ "a" ]);
        expect(getPreviewNoteIds([ "a", "b" ], "b")).toEqual([ "b", "a" ]);
        expect(getPreviewNoteIds([ "a", "b", "c", "d", "e" ], "f")).toEqual([ "f", "a", "b", "c", "d" ]);
        expect(getPreviewNoteIds([ "a", "b", "c", "d", "e" ], "a", "f")).toEqual([ "a", "f", "b", "c", "d" ]);
        expect(getPreviewNoteIds([ "a" ], undefined)).toEqual([ "a" ]);
    });
});

describe("TitleWithIndicators", () => {
    function addParent(parent: FNote, child: FNote) {
        const branchId = `${parent.noteId}_${child.noteId}`;
        froca.branches[branchId] = new FBranch(froca, {
            branchId, noteId: child.noteId, parentNoteId: parent.noteId, notePosition: 0, fromSearchNote: false
        });
        parent.addChild(child.noteId, branchId, false);
        child.addParent(parent.noteId, branchId, false);
    }

    /** Renders the title under a parent component that collects the reload handlers. */
    function mount(note: FNote, parentNoteId?: string) {
        const handlers: ((data: unknown) => void)[] = [];
        const parent = {
            componentId: "cid",
            registerHandler: (name: string, callback: (data: unknown) => void) => {
                if (name === "entitiesReloaded") handlers.push(callback);
            },
            removeHandler: () => {}
        } as unknown as Component;
        let container = document.body;
        act(() => {
            container = renderInto(
                <ParentComponent.Provider value={parent}>
                    <TitleWithIndicators note={note} parentNoteId={parentNoteId} title={note.title} className="title" />
                </ParentComponent.Provider>
            );
        });
        const reloadBranchOf = (noteId: string) => {
            const loadResults = { getBranchRows: () => [ { noteId } ] } as unknown as LoadResults;
            act(() => {
                for (const handler of handlers) handler({ loadResults });
            });
        };
        return { container, reloadBranchOf };
    }

    it("marks a clone and a shared note, and follows a clone made elsewhere", () => {
        buildNote({ title: "First", children: [ { id: "indicated", title: "Indicated" } ] });
        const note = froca.notes["indicated"];
        if (!note) throw new Error("expected the note");

        const { container, reloadBranchOf } = mount(note);
        expect(container.querySelector(".title")?.textContent).toBe("Indicated");
        expect(container.querySelector(".clone-indicator")).toBeNull();
        expect(container.querySelector(".shared-indicator")).toBeNull();

        addParent(buildNote({ title: "Second" }), note);
        addParent(buildNote({ id: "_share", title: "Share" }), note);
        reloadBranchOf(note.noteId);

        const clone = container.querySelector(".clone-indicator");
        expect(clone).not.toBeNull();
        expect(clone?.getAttribute("aria-label")).toContain("Second");
        expect(container.querySelector(".shared-indicator")).not.toBeNull();
    });

    it("replaces a protected note's title but not its prefix while the protected session is closed", () => {
        buildNote({ id: "vault", title: "Vault", children: [ { id: "secret", title: "Secret" } ] });
        const note = froca.notes["secret"];
        const branch = froca.branches[note?.parentToBranch["vault"] ?? ""];
        if (!note || !branch) throw new Error("expected the note and its branch");
        note.isProtected = true;
        const { isProtectedSessionAvailable } = glob;
        try {
            glob.isProtectedSessionAvailable = false;
            const locked = mount(note).container.querySelector(".title");
            expect(locked?.textContent).toBe("protected_session.locked_note_title");
            expect(locked?.querySelector(".is-locked")).not.toBeNull();

            branch.prefix = "2024";
            expect(mount(note, "vault").container.querySelector(".title")?.textContent)
                .toBe("2024 - protected_session.locked_note_title");

            glob.isProtectedSessionAvailable = true;
            const unlocked = mount(note).container.querySelector(".title");
            expect(unlocked?.textContent).toBe("Secret");
            expect(unlocked?.querySelector(".is-locked")).toBeNull();
        } finally {
            glob.isProtectedSessionAvailable = isProtectedSessionAvailable;
        }
    });
});

describe("the tree row's title", () => {
    // The tree screen's rows put the clone and share marks right after the note's name, as the
    // desktop's left pane does (`stylesheets/tree.css:124-127`: the indicator follows the title with
    // 4px). The order is already the DOM's - `TitleWithIndicators` renders the marks after the
    // title - so this position lives in two declarations in two stylesheets: the title must not
    // grow, or it eats the row and pushes the marks out to the row's trailing edge; and the group
    // around it must still fill the row, so the row's trailing space is still measured inside it.
    // Read as stylesheet text: happy-dom loads no stylesheet of its own, and the device reading is
    // `.dsh-crew/jobs/row-marks-inline/evidence/T-01-inline-marks.md`.
    const treeCss = readFileSync(join(__dirname, "../../harmony/mobile-tree.css"), "utf-8");
    const navigatorCss = readFileSync(join(__dirname, "MobileNoteNavigator.css"), "utf-8");

    /** The declarations of the one rule whose selector list carries `selector`, comments stripped. */
    function declarationsOf(css: string, selector: string): Map<string, string> {
        const code = css.replace(/\/\*[\s\S]*?\*\//g, "");
        for (const match of code.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
            const selectors = match[1].split(",").map((part) => part.trim());
            if (!selectors.includes(selector)) continue;
            const declarations = match[2].split(";").map((part) => part.trim()).filter(Boolean);
            return new Map(declarations.map((declaration) => {
                const colon = declaration.indexOf(":");
                return [ declaration.slice(0, colon).trim(), declaration.slice(colon + 1).trim() ];
            }));
        }
        throw new Error(`no rule for «${selector}»`);
    }

    it("takes its own text's width, so the marks follow it instead of sitting at the row's edge", () => {
        const title = declarationsOf(treeCss, "body.mobile .tn-tree-title");
        // `flex: <grow> <shrink> <basis>`. Grow 0 is the whole position: at grow 1 the title eats
        // every free pixel of the row and the marks land on the row's trailing edge.
        expect(title.get("flex")).toBe("0 1 auto");
        // Still shrinkable and still one line with an ellipsis, so a long name ends in `…` before
        // its marks rather than pushing them out of the row.
        expect(title.get("overflow")).toBe("hidden");
        expect(title.get("text-overflow")).toBe("ellipsis");
        expect(title.get("white-space")).toBe("nowrap");
    });

    it("keeps the group filling the row, so the row's trailing space stays inside its tap target", () => {
        const group = declarationsOf(navigatorCss, ".mobile-navigator-title-group");
        expect(group.get("display")).toBe("flex");
        // The group is still the row's one flexible child; the title and the marks left-align in it
        // and the free space stays after them, at the row's end.
        expect(group.get("flex")).toBe("1 1 auto");
        expect(group.get("gap")).toBe("6px");
        // Nothing re-aligns the group to the trailing edge, which would take the space from after
        // the marks back and put the marks where they used to be.
        expect(group.get("justify-content")).toBeUndefined();
    });
});

describe("WorkspaceCards", () => {
    it("lists the workspaces and enters the one tapped", async () => {
        const workspace = buildNote({
            title: "Work", "#workspace": "", "#workspaceIconClass": "bx bx-briefcase", "#workspaceTabBackgroundColor": "#1e3a8a"
        });
        const plain = buildNote({ title: "Plain", "#workspace": "" });
        const searchForNotes = vi.spyOn(search, "searchForNotes").mockResolvedValue([ workspace, plain ]);
        const onEnter = vi.fn();
        const parent = {
            componentId: "cid", registerHandler: () => {}, removeHandler: () => {}
        } as unknown as Component;

        let container = document.body;
        await act(async () => {
            container = renderInto(
                <ParentComponent.Provider value={parent}>
                    <WorkspaceCards onEnter={onEnter} />
                </ParentComponent.Provider>
            );
        });

        // The search resolves after the effect that starts it.
        await act(async () => {});
        expect(searchForNotes).toHaveBeenCalledWith("#workspace #!template");
        expect(container.querySelector(".mobile-navigator-workspaces-label")?.textContent).toBe("mobile_note_navigator.workspaces");
        const cards = [ ...container.querySelectorAll(".mobile-navigator-workspaces .mobile-navigator-workspace") ];
        expect(cards.map((card) => card.textContent)).toEqual([ "Work", "Plain" ]);
        expect(cards[0]?.tagName).toBe("BUTTON");
        // The workspace color tints the icon, with its lightness limited per theme, and fills nothing.
        const icon = cards[0]?.querySelector(".mobile-navigator-workspace-icon.bx-briefcase");
        expect(icon?.classList.contains("use-note-color")).toBe(true);
        expect(icon?.classList.contains("color-1E3A8A")).toBe(true);
        expect(icon?.getAttribute("style")).toBeNull();
        expect(cards[1]?.querySelector(".mobile-navigator-workspace-icon")?.classList.contains("use-note-color")).toBe(false);

        (cards[0] as HTMLElement | undefined)?.click();
        expect(onEnter).toHaveBeenCalledWith(workspace.noteId);
    });
});

describe("UnhoistButton", () => {
    afterEach(() => vi.restoreAllMocks());

    it("shows an exit with the hoisted note's title in the workspace color, and unhoists on a tap", () => {
        const unhoist = vi.fn();
        const workspace = buildNote({
            title: "Work", "#workspace": "", "#workspaceIconClass": "bx bx-briefcase", "#iconClass": "bx bx-folder",
            "#workspaceTabBackgroundColor": "#1e3a8a"
        });
        const plain = buildNote({ title: "Plain", "#iconClass": "bx bx-book" });

        const button = renderInto(<UnhoistButton hoistedNoteId={workspace.noteId} onUnhoist={unhoist} />).querySelector("button");
        expect(button?.getAttribute("aria-label")).toBe("note_tree.unhoist");
        // The exit alone, its arrow toward the leading edge as the back chevron points.
        expect(button?.querySelectorAll(".bx").length).toBe(1);
        expect(button?.querySelector(".bx.bx-exit.bx-flip-horizontal.mobile-navigator-unhoist-icon")).not.toBeNull();
        expect(button?.textContent).toBe("Work");
        // The color class limits the lightness per theme, as a note's `#color` does in the tree.
        expect(button?.classList.contains("use-note-color")).toBe(true);
        expect(button?.classList.contains("color-1E3A8A")).toBe(true);
        expect(button?.getAttribute("style")).toBeNull();
        button?.click();
        expect(unhoist).toHaveBeenCalledTimes(1);

        const plainButton = renderInto(<UnhoistButton hoistedNoteId={plain.noteId} onUnhoist={unhoist} />).querySelector("button");
        expect(plainButton?.textContent).toBe("Plain");
        expect(plainButton?.classList.contains("use-note-color")).toBe(false);
    });

    it("points the exit toward the leading edge in a right-to-left language as well", () => {
        const note = buildNote({ title: "Work" });
        const { isRtl } = glob;
        glob.isRtl = true;
        try {
            const icon = renderInto(<UnhoistButton hoistedNoteId={note.noteId} onUnhoist={() => {}} />).querySelector(".bx-exit");
            expect(icon).not.toBeNull();
            expect(icon?.classList.contains("bx-flip-horizontal")).toBe(false);
        } finally {
            glob.isRtl = isRtl;
        }
    });
});

describe("ForwardToNoteButton", () => {
    it("shows the open note's title before a forward chevron, and brings the note back on a tap", () => {
        buildNote({ id: "root", title: "root", children: [
            { id: "fwdFolder", title: "Folder", children: [ { id: "fwdLeaf", title: "Leaf" } ] }
        ] });
        const triggerCommand = vi.fn();
        const parent = {
            componentId: "cid", registerHandler: () => {}, removeHandler: () => {}, triggerCommand
        } as unknown as Component;

        const button = renderInto(
            <ParentComponent.Provider value={parent}>
                <ForwardToNoteButton notePath="root/fwdFolder/fwdLeaf" />
            </ParentComponent.Provider>
        ).querySelector("button");
        expect(button?.getAttribute("aria-label")).toBe("mobile_note_navigator.forward");
        expect(button?.textContent).toBe("Leaf");
        // The chevron follows the title, pointing toward the trailing edge.
        expect(button?.lastElementChild?.matches(".bx.bx-chevron-right")).toBe(true);

        button?.click();
        expect(triggerCommand).toHaveBeenCalledWith("setActiveScreen", { screen: "detail" });
    });
});

describe("CurrentNoteActions", () => {
    afterEach(() => vi.restoreAllMocks());

    it("adds a protected child to a protected note, and an unprotected one elsewhere", () => {
        const createNote = vi.spyOn(note_create, "createNote").mockResolvedValue({ note: null, branch: undefined });
        const locked = buildNote({ title: "Locked" });
        locked.isProtected = true;
        const plain = buildNote({ title: "Plain" });
        for (const note of [ locked, plain ]) {
            const notePath = `root/${note.noteId}`;
            const add = renderInto(<CurrentNoteActions notePath={notePath} onMoreActions={() => {}} />)
                .querySelector<HTMLButtonElement>("button.bx-plus");
            expect(add).toBeInstanceOf(HTMLButtonElement);
            add?.click();
            expect(createNote).toHaveBeenLastCalledWith(notePath, { isProtected: note.isProtected });
        }
        expect(createNote).toHaveBeenCalledTimes(2);
    });
});

describe("OpenNoteFooter", () => {
    it("labels the tile as opening its note, with a forward chevron after the label", () => {
        const footer = renderInto(<OpenNoteFooter />).querySelector(".mobile-navigator-current-open");
        expect(footer?.textContent).toBe("mobile_note_navigator.open");
        expect(footer?.lastElementChild?.matches(".bx.bx-chevron-right")).toBe(true);
    });
});

describe("PreviewSlot", () => {
    afterEach(() => {
        vi.restoreAllMocks();
    });

    it("renders the preview again once the note's content changes, keeping the old one until then", async () => {
        const note = buildNote({ title: "Previewed" });
        let finishRender = () => {};
        let version = 1;
        const getRenderedContent = vi.spyOn(content_renderer, "getRenderedContent").mockImplementation(() => {
            const $renderedContent = $("<div>").text(`Version ${version}`);
            const rendered = { $renderedContent, type: "text" };
            if (version === 1) return Promise.resolve(rendered);
            return new Promise((resolve) => {
                finishRender = () => resolve(rendered);
            });
        });
        const onReady = vi.fn();
        const { parent, reload } = reloadingParent();

        let container = document.body;
        await act(async () => {
            container = renderInto(
                <ParentComponent.Provider value={parent}>
                    <PreviewSlot note={note} shown hideArchived onReady={onReady} />
                </ParentComponent.Provider>
            );
        });
        const shownText = () => [ ...container.querySelectorAll(".mobile-navigator-preview-slot:not([hidden]) > .note-book-content") ]
            .map((content) => content.textContent);
        await vi.waitFor(() => expect(shownText()).toEqual([ "Version 1" ]));
        expect(onReady).toHaveBeenLastCalledWith(note.noteId, true);

        version = 2;
        reload({ isNoteContentReloaded: (noteId: string) => noteId === "other" });
        expect(getRenderedContent).toHaveBeenCalledTimes(1);
        reload({ isNoteContentReloaded: (noteId: string) => noteId === note.noteId });
        await vi.waitFor(() => expect(getRenderedContent).toHaveBeenCalledTimes(2));
        expect(shownText()).toEqual([ "Version 1" ]);
        expect(onReady).toHaveBeenLastCalledWith(note.noteId, false);

        await act(async () => finishRender());
        await vi.waitFor(() => expect(shownText()).toEqual([ "Version 2" ]));
        expect(onReady).toHaveBeenLastCalledWith(note.noteId, true);
    });
});
