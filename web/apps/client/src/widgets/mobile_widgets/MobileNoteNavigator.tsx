import "./MobileNoteNavigator.css";

import clsx from "clsx";
import {
    useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState
} from "preact/hooks";

import type Component from "../../components/component";
import type { Screen } from "../../components/mobile_screen_switcher";
import type FNote from "../../entities/fnote";
import contextMenu from "../../menus/context_menu";
import cssClassManager from "../../services/css_class_manager";
import froca from "../../services/froca";
import hoisted_note from "../../services/hoisted_note";
import { t } from "../../services/i18n";
import note_create from "../../services/note_create";
import search from "../../services/search";
import tree from "../../services/tree";
import utils, { isIOS } from "../../services/utils";
import { NoteContent } from "../collections/legacy/NoteContent";
import { useShareState } from "../layout/NoteBadges";
import ActionButton from "../react/ActionButton";
import { useTriliumEvent } from "../react/hooks/events";
import { useLongPressContextMenu } from "../react/hooks/dom";
import {
    useNote, useNoteColorClass, useNoteIcon, useNoteLabel, useNoteLabelBoolean
} from "../react/hooks/note";
import { useTriliumOptionBool } from "../react/hooks/options";
import { useActiveNoteContext, useNoteTitle } from "../react/hooks/tree";
import Icon from "../react/Icon";
import NoItems from "../react/NoItems";
import { ParentComponent } from "../react/react_utils";
import {
    enterHoistedNote, getLastSegment, getParentStack, getSpotlightedNoteId, getTreeStack,
    isSameStack, leaveHoistedNote, opensColumnNoteOnBack, setTabTree, useNavigatorChildren
} from "./tab_navigation";

/**
 * A touch-native replacement for the Fancytree-based note tree on mobile. Shows one
 * "column" of children at a time (iOS Files / macOS Finder style): the column's
 * current note is rendered at the top with a content preview and opens on tap,
 * while tapping child rows drills deeper without navigating.
 */
export default function MobileNoteNavigator() {
    const { notePath: activeNotePath, hoistedNoteId, noteContext, parentComponent } = useActiveNoteContext();
    const [hideArchived] = useTriliumOptionBool("hideArchivedNotes_main");

    const effectiveHoistedId = hoistedNoteId ?? "root";
    const [stack, setStack] = useState<string[]>([effectiveHoistedId]);
    // When set, a stack we want to navigate to. We render a hidden NoteContent for its
    // target to preload the preview, then commit the stack once the preview is ready.
    // This keeps the previously-committed view visible during drill/back transitions
    // so there's no placeholder flash.
    const [nextStack, setNextStack] = useState<string[] | null>(null);

    // Each tab keeps the column its tree was left on, until the tab opens another note or hoists. A
    // phone reaches the tree back from the note, so while the note shows, the tree stands on the
    // column listing it.
    const [activeScreen, setActiveScreen] = useState<Screen>();
    // With the tree docked, as on a tablet, the note sits next to it: there is nothing to bring
    // back, entering a folder or going back to one opens it there as well, the column needs no
    // tile with the folder's preview, and the root lists no bookmarks, which the launch bar's
    // Bookmarks launcher holds.
    const [ isStacked, setStacked ] = useState(utils.isTreeStacked);
    useEffect(() => utils.onTreeStackedChange(() => setStacked(utils.isTreeStacked())), []);
    const tabId = noteContext?.getMainContext().ntxId;
    const treeOwnerRef = useRef({ tabId, notePath: activeNotePath, hoistedNoteId: effectiveHoistedId });
    treeOwnerRef.current = { tabId, notePath: activeNotePath, hoistedNoteId: effectiveHoistedId };
    const commitStack = useCallback((newStack: string[]) => {
        setStack(newStack);
        const { tabId, ...owner } = treeOwnerRef.current;
        if (tabId) setTabTree(tabId, { ...owner, stack: newStack });
    }, []);

    const nextStackRef = useRef(nextStack);
    nextStackRef.current = nextStack;
    useEffect(() => {
        const isNoteShown = utils.isTreeStacked() && activeScreen !== "tree";
        const target = isNoteShown
            ? getParentStack(activeNotePath, effectiveHoistedId)
            : getTreeStack(tabId, activeNotePath, effectiveHoistedId);
        // With the tree docked, `drillInto()` and `goBack()` open the folder they move to, and
        // commit that column themselves once its subtree is in.
        if (nextStackRef.current && isSameStack(nextStackRef.current, target)) return;
        commitStack(target);
        setNextStack(null);
    }, [tabId, activeNotePath, effectiveHoistedId, activeScreen, commitStack]);

    // Rebuild when Froca reports structural changes that could affect the current column.
    // `useNavigatorChildren` is responsible for loading any newly-added child notes asynchronously.
    useTriliumEvent("entitiesReloaded", ({ loadResults }) => {
        const parentPath = stack[stack.length - 1];
        const parentNoteId = getLastSegment(parentPath);
        if (loadResults.getBranchRows().some((b) => b.parentNoteId === parentNoteId)) {
            setStack((prev) => [...prev]);
        }
    });

    const currentParentPath = stack[stack.length - 1];
    const currentParentId = getLastSegment(currentParentPath);
    const grandparentId = stack.length >= 2 ? getLastSegment(stack[stack.length - 2]) : undefined;
    const parentNote = useNote(currentParentId);
    const parentIcon = useNoteIcon(parentNote);
    const parentColorClass = useNoteColorClass(parentNote);
    const parentTitle = useNoteTitle(currentParentId, grandparentId);
    const [isParentSubtreeHidden] = useNoteLabelBoolean(parentNote, "subtreeHidden");
    const activeNoteId = activeNotePath ? getLastSegment(activeNotePath) : undefined;

    const pendingPath = nextStack?.[nextStack.length - 1];
    const pendingId = pendingPath ? getLastSegment(pendingPath) : undefined;
    const pendingChildId = nextStack && nextStack.length > stack.length ? pendingId : undefined;
    const pendingPop = !!nextStack && nextStack.length < stack.length;

    // Froca's initial `tree` response only returns the top of the tree; deeper levels are
    // normally pulled in by Fancytree's lazy-load. The navigator doesn't use Fancytree,
    // so we pull the subtree ourselves whenever the current parent changes. A tablet shows no
    // preview to wait for, so it pulls the pending column's subtree too and commits once it is in.
    const [loadedParents, setLoadedParents] = useState<Set<string>>(() => new Set());
    const loadParent = useCallback((parentId: string | undefined) => {
        if (!parentId || loadedParents.has(parentId)) return;
        let cancelled = false;
        froca.loadSubTree(parentId).then(() => {
            if (cancelled) return;
            setLoadedParents((prev) => {
                if (prev.has(parentId)) return prev;
                const next = new Set(prev);
                next.add(parentId);
                return next;
            });
        });
        return () => {
            cancelled = true;
        };
    }, [loadedParents]);
    useEffect(() => loadParent(currentParentId), [currentParentId, loadParent]);
    useEffect(() => (isStacked ? undefined : loadParent(pendingId)), [isStacked, pendingId, loadParent]);

    const isLoaded = !!currentParentId && loadedParents.has(currentParentId);
    const spotlightedNoteId = getSpotlightedNoteId(currentParentPath, activeNotePath);
    const children = useNavigatorChildren(parentNote, hideArchived, isLoaded, isParentSubtreeHidden, spotlightedNoteId);
    const canGoBack = stack.length > 1;
    const backOpensColumnNote = opensColumnNoteOnBack({ isStacked, stack, activeNoteId, spotlightedNoteId });
    const backTargetId = canGoBack ? getLastSegment(stack[stack.length - 2]) : undefined;
    const backTargetParentId = stack.length >= 3 ? getLastSegment(stack[stack.length - 3]) : undefined;
    const backTargetTitle = useNoteTitle(backTargetId, backTargetParentId);
    const backTitle = backOpensColumnNote ? parentTitle : backTargetTitle;

    // The columns shown last keep their rendered preview, so going back to one (in another tab,
    // or a step back) shows it laid out at once. The pending column renders its preview hidden,
    // and the stack commits once it is ready.
    const [previewIds, setPreviewIds] = useState<string[]>([]);
    useEffect(() => {
        if (currentParentId) setPreviewIds((prev) => getPreviewNoteIds(prev, currentParentId));
    }, [currentParentId]);
    const [readyPreviewIds, setReadyPreviewIds] = useState<ReadonlySet<string>>(() => new Set());
    const setPreviewReady = useCallback((noteId: string, ready: boolean) => {
        setReadyPreviewIds((prev) => {
            if (prev.has(noteId) === ready) return prev;
            const next = new Set(prev);
            if (ready) next.add(noteId);
            else next.delete(noteId);
            return next;
        });
    }, []);

    // Gate the visible body on the content preview being ready to avoid a layout shift
    // when the preview finishes rendering.
    const previewReady = !isStacked || (!!currentParentId && readyPreviewIds.has(currentParentId));
    const bodyVisible = previewReady && isLoaded;

    // Full-screen spinner only for the very first render — once a body has been shown,
    // subsequent navigations swap views without a global placeholder.
    const hasCommittedOnceRef = useRef(false);
    if (bodyVisible) hasCommittedOnceRef.current = true;
    const showInitialLoader = !bodyVisible && !hasCommittedOnceRef.current;

    // ---- the tree (ADR 0011 option A2: one screen, expanded in place) ----
    const scrollRef = useRef<HTMLDivElement>(null);
    // Whether the list sits at its own end. The screen fades the rows out at the scroll's bottom
    // edge (`.mobile-navigator-scroll`'s mask in `harmony/mobile-tree.css`), so the row the bottom
    // bar would cut is never a hard edge - but that same fade would dim the last card's bottom
    // edge, so at the end the mask loses its bottom half. A ref mirrors the state, so a scroll that
    // never crosses the boundary costs no render.
    const [ atListEnd, setAtListEnd ] = useState(false);
    const atListEndRef = useRef(false);
    const syncListEnd = () => {
        const element = scrollRef.current;
        if (!element) return;
        const atEnd = element.scrollHeight - element.scrollTop - element.clientHeight <= 1;
        if (atEnd === atListEndRef.current) return;
        atListEndRef.current = atEnd;
        setAtListEnd(atEnd);
    };
    // One entry per tab: the root it was built for, the notes that are open, the order they were
    // opened in, and where the list was scrolled to. A ref, so a tap can change it without a state
    // copy; treeVersion is the counter that asks for the render afterwards. The root is part of the
    // entry, because two tabs can show two different trees.
    const treeMemoryRef = useRef(new Map<string, TreeMemory>(new Map()));
    const [ treeVersion, setTreeVersion ] = useState(0);
    const loadedSubtreeRef = useRef(new Set<string>());
    const pressedRowPathRef = useRef("");

    const treeRootId = effectiveHoistedId;
    const treeMemoryKey = tabId ?? "";
    const createTreeMemory = (): TreeMemory => {
        const initial = restoreExpansion(
            getParentStack(activeNotePath, effectiveHoistedId).map((notePath) => getLastSegment(notePath))
        );
        return { rootId: treeRootId, expanded: initial.expanded, order: initial.order, scrollTop: 0 };
    };
    // Hoisting moves a tree's root, so the entry that was kept for another root is not this tab's tree
    // any more: it is replaced, and the new tree opens along the active note's own path instead of
    // showing whichever notes happened to share an id with the old one (ADR 0011 sub-decision 3, R5).
    const treeMemory = memoryForRoot({
        memory: treeMemoryRef.current.get(treeMemoryKey),
        rootId: treeRootId,
        create: createTreeMemory
    });
    if (treeMemoryRef.current.get(treeMemoryKey) !== treeMemory) {
        treeMemoryRef.current.set(treeMemoryKey, treeMemory);
    }
    const rerenderTree = () => setTreeVersion((version) => version + 1);

    // The children the tree lists: the three skips the upstream navigator makes, then its rule for a
    // note marked subtreeHidden - only the child on the open note's path survives.
    const childrenOf = (parentNoteId: string): string[] => {
        const parentNote = froca.getNoteFromCache(parentNoteId);
        if (!parentNote) return [];
        const childNoteIds: string[] = [];
        for (const branch of parentNote.getChildBranches()) {
            if (!branch || branch.noteId === "_hidden") continue;
            const childNote = froca.getNoteFromCache(branch.noteId);
            if (hideArchived && childNote?.isArchived) continue;
            childNoteIds.push(branch.noteId);
        }
        return listedChildren({
            childNoteIds,
            isSubtreeHidden: parentNote.isLabelTruthy("subtreeHidden"),
            spotlightedNoteId: getSpotlightedNoteId(parentNoteId, activeNotePath)
        });
    };

    const rows = flatten({ rootId: treeRootId, childrenOf, expanded: treeMemory.expanded });

    // The path of each row, by note id, for the one caller that works on ids rather than rows: folding
    // a note drops everything inside it, and "inside" is a path prefix.
    const rowPaths = new Map<string, string>();
    for (const row of rows) {
        rowPaths.set(row.noteId, row.path);
    }

    // Upstream reloads entities for the whole database. The tree only has to repaint when a branch
    // under a note it lists changed - a new child, a rename, a move - so the check runs against the
    // notes on screen rather than every branch that arrived.
    useTriliumEvent("entitiesReloaded", ({ loadResults }) => {
        const visibleNoteIds = [ treeRootId, ...treeMemory.expanded ];
        if (loadResults.getBranchRows().some((branch) => branch.parentNoteId && visibleNoteIds.includes(branch.parentNoteId))) {
            rerenderTree();
        }
    });

    // The note a tab shows can be reached from search, a bookmark or a link, so it can sit in a branch
    // nobody opened. When that note changes, its ancestors are opened, so its row and its parent's are
    // on screen - not only on the first frame (ADR 0011 sub-decision 2). It runs on that change alone:
    // tying it to the screen change would reopen an ancestor the user folded by hand every time the
    // tree came back, and the sub-decision says the manual fold wins.
    useEffect(() => {
        const memory = treeMemoryRef.current.get(treeMemoryKey);
        if (!memory) return;
        let opened = false;
        for (const notePath of getParentStack(activeNotePath, effectiveHoistedId)) {
            const ancestorId = getLastSegment(notePath);
            if (memory.expanded.has(ancestorId)) continue;
            memory.expanded.add(ancestorId);
            memory.order.push(ancestorId);
            opened = true;
        }
        if (opened) rerenderTree();
    }, [ activeNotePath ]);

    // froca loads only the top of the tree, so every open note has to be pulled once. Children that
    // are not in the cache yet (a note just created elsewhere) come with getNotes, which loads them.
    const expandedIdsKey = [ treeRootId, ...treeMemory.expanded ].join(",");
    useEffect(() => {
        const pending = expandedIdsKey.split(",").filter((noteId) => !!noteId && !loadedSubtreeRef.current.has(noteId));
        if (pending.length === 0) return;
        for (const noteId of pending) loadedSubtreeRef.current.add(noteId);
        let cancelled = false;
        void Promise.all(pending.map(async (noteId) => {
            await froca.loadSubTree(noteId);
            const parentNote = froca.getNoteFromCache(noteId);
            const childNoteIds = parentNote ? parentNote.getChildNoteIds() : [];
            if (childNoteIds.length > 0) await froca.getNotes(childNoteIds, true);
        })).then(() => {
            if (!cancelled) rerenderTree();
        }).catch(() => {
            // Leave the rows as they are and let the next expand try again.
            for (const noteId of pending) loadedSubtreeRef.current.delete(noteId);
        });
        return () => {
            cancelled = true;
        };
    }, [ expandedIdsKey, treeVersion ]);

    // Coming back from a note must land where the list was left, not at the top.
    useEffect(() => {
        const element = scrollRef.current;
        if (element) element.scrollTop = treeMemory.scrollTop;
        syncListEnd();
    }, [ treeMemoryKey, treeVersion, activeScreen ]);

    const openNotePath = useCallback(
        async (notePath: string) => {
            await noteContext?.setNote(notePath);
            parentComponent?.triggerCommand("setActiveScreen", { screen: "detail" });
        },
        [ noteContext, parentComponent ]
    );

    const unhoist = useCallback(() => {
        if (tabId) leaveHoistedNote(tabId, activeNotePath, effectiveHoistedId);
        void hoisted_note.unhoist();
    }, [ tabId, activeNotePath, effectiveHoistedId ]);

    const enterWorkspace = useCallback((noteId: string) => {
        if (tabId) enterHoistedNote(tabId, activeNotePath, noteId);
        void parentComponent?.triggerCommand("hoistNote", { noteId });
    }, [ tabId, activeNotePath, parentComponent ]);

    // Folding a note also forgets everything inside it, so the expansion only holds what the screen
    // shows and folding a note on screen never closes something invisible.
    const collapseWithDescendants = (noteId: string) => {
        const pruned = pruneCollapsedSubtree({
            noteId,
            order: treeMemory.order,
            expanded: treeMemory.expanded,
            pathOf: (openNoteId: string) => rowPaths.get(openNoteId) ?? ""
        });
        treeMemory.expanded = pruned.expanded;
        treeMemory.order = pruned.order;
    };

    // The screen the tab shows, which decides whether the tree stands on the note's own column or on
    // the one listing it. The layout announces it after the first paint, so it starts unset.
    useTriliumEvent("activeScreenChanged", ({ activeScreen: nextScreen }) => {
        setActiveScreen(nextScreen);
    });

    const setExpanded = (noteId: string, expanded: boolean) => {
        if (expanded) {
            if (!treeMemory.expanded.has(noteId)) {
                treeMemory.expanded.add(noteId);
                treeMemory.order.push(noteId);
            }
        } else {
            collapseWithDescendants(noteId);
        }
        rerenderTree();
    };

    // A long press on any row opens that row's tree menu, the same one the desktop tree shows. The
    // row under the finger is remembered on the way down, because one handler serves every row.
    const rowContextHandler = useCallback((event: MouseEvent) => {
        const notePath = pressedRowPathRef.current;
        if (!notePath) return;
        void buildNoteContextMenu(notePath, parentComponent)(event);
    }, [ parentComponent ]);
    const rowContextProps = useLongPressContextMenu(rowContextHandler);

    const isHoisted = effectiveHoistedId !== "root";
    const treeLoaded = loadedSubtreeRef.current.has(treeRootId);

    return (
        <div className="mobile-note-navigator">
            <div
                ref={scrollRef}
                className={clsx("mobile-navigator-scroll", atListEnd && "is-at-end")}
                onScroll={(event) => {
                    treeMemory.scrollTop = (event.currentTarget as HTMLDivElement).scrollTop;
                    syncListEnd();
                }}
            >
                {!isHoisted && <WorkspaceCards onEnter={enterWorkspace} />}

                {!treeLoaded && (
                    <div className="tn-tree-loading">
                        <span className="bx bx-loader bx-spin" />
                        <span className="tn-tree-loading-text">{t("mobile_note_navigator.loading")}</span>
                    </div>
                )}

                <div className="tn-tree-rows">
                    {rows.map((row) => {
                        const note = froca.getNoteFromCache(row.noteId);
                        if (!note) return null;
                        const isExpanded = treeMemory.expanded.has(row.noteId);
                        return (
                            <div
                                key={row.path}
                                className={clsx(
                                    "tn-tree-row",
                                    "tn-indent-" + indentPx(row.depth),
                                    {
                                        "tn-tree-root": row.noteId === treeRootId,
                                        "is-active": note.noteId === activeNoteId,
                                        "is-archived": note.isArchived
                                    },
                                    note.getColorClass()
                                )}
                                role="button"
                                tabIndex={0}
                                onClick={() => void openNotePath(row.path)}
                                onPointerDown={() => {
                                    pressedRowPathRef.current = row.path;
                                }}
                                {...rowContextProps}
                            >
                                {row.hasChildren ? (
                                    <button
                                        type="button"
                                        className="tn-tree-toggle"
                                        aria-expanded={isExpanded}
                                        aria-label={t("mobile_note_navigator.children_count", { count: row.childCount })}
                                        onClick={(event) => {
                                            event.stopPropagation();
                                            setExpanded(row.noteId, !isExpanded);
                                        }}
                                    >
                                        <Icon icon={isExpanded ? "bx bx-chevron-down" : "bx bx-chevron-right"} />
                                    </button>
                                ) : (
                                    <span className="tn-tree-toggle-spacer" aria-hidden="true" />
                                )}
                                <Icon icon={note.getIcon()} className="tn-tree-row-icon" />
                                <TitleWithIndicators
                                    note={note}
                                    parentNoteId={row.parentNoteId}
                                    title={note.title}
                                    className="tn-tree-title"
                                />
                            </div>
                        );
                    })}
                </div>
            </div>
        </div>
    );
}

/** What one tab's tree remembers: the root it was built for, the open notes and their order. */
type TreeMemory = { rootId: string; expanded: Set<string>; order: string[]; scrollTop: number };

/** One row of the flat tree, root first, depth first. */
type TreeRow = {
    noteId: string;
    path: string;
    parentNoteId: string | undefined;
    depth: number;
    hasChildren: boolean;
    childCount: number;
};

/**
 * The left inset of a row, in px: 10 per level, nineteen levels deep at most.
 *
 * The clamp is the stylesheet ladder's top, not a taste of its own (HLD §8): `mobile-tree.css` has a
 * `.tn-indent-N` rung for every level 0..19, and a depth past 19 shares the top rung. Nineteen is
 * where a row stops leaving room for a title - 39 vp left at that depth, 29 one level further (HLD §7,
 * ADR 0003). Deeper rows used to be marked with a `⋯`; that mark retired with the ladder.
 */
function indentPx(depth: number) {
    return Math.min(Math.max(depth, 0), 19) * 10;
}

/**
 * The tree as a flat list of rows, depth first, starting with the tree's own root. `childrenOf`
 * answers with the child note ids of a note, in the order the tree shows them; each row carries its
 * own note path (a note cloned into two parents is two rows with two paths), how deep it is, which
 * note it hangs from, and how many children a handle would open.
 */
function flatten({ rootId, childrenOf, expanded }: {
    rootId: string;
    childrenOf: (noteId: string) => string[];
    expanded: ReadonlySet<string>;
}): TreeRow[] {
    const rootChildIds = childrenOf(rootId);
    const rows: TreeRow[] = [ {
        noteId: rootId,
        path: rootId,
        parentNoteId: undefined,
        depth: 0,
        hasChildren: rootChildIds.length > 0,
        childCount: rootChildIds.length
    } ];
    const walk = (parentNoteId: string, parentPath: string, depth: number) => {
        for (const noteId of childrenOf(parentNoteId)) {
            const path = parentPath + "/" + noteId;
            const childNoteIds = childrenOf(noteId);
            rows.push({
                noteId,
                path,
                parentNoteId,
                depth,
                hasChildren: childNoteIds.length > 0,
                childCount: childNoteIds.length
            });
            if (expanded.has(noteId)) {
                walk(noteId, path, depth + 1);
            }
        }
    };
    if (expanded.has(rootId)) {
        walk(rootId, rootId, 1);
    }
    return rows;
}

/**
 * The children a note lists in the tree. A note marked `#subtreeHidden` keeps its children out of
 * the tree - that is what the label means - with one exception: the child on the path of the note
 * the tab shows, which has to stay or the note being read has no row to come back to.
 */
function listedChildren({ childNoteIds, isSubtreeHidden, spotlightedNoteId }: {
    childNoteIds: string[];
    isSubtreeHidden: boolean;
    spotlightedNoteId: string | undefined;
}) {
    if (!isSubtreeHidden) {
        return childNoteIds;
    }
    if (!spotlightedNoteId) {
        return [];
    }
    return childNoteIds.filter((noteId) => noteId === spotlightedNoteId);
}

/**
 * The expansion a tab starts on: every ancestor of the note it shows, open and in order, so the
 * active note's own row - and its parent's - are on screen at first paint.
 */
function restoreExpansion(ancestorIds: string[]): { expanded: Set<string>; order: string[] } {
    return { expanded: new Set(ancestorIds), order: [ ...ancestorIds ] };
}

/**
 * Drops a note and everything inside it from the expansion, so the expansion only ever holds what
 * is on screen. `pathOf` answers with a note's path in the tree, whose segments are the note ids of
 * its ancestors, so "inside this note" is a prefix test.
 */
function pruneCollapsedSubtree({ noteId, order, expanded, pathOf }: {
    noteId: string;
    order: string[];
    expanded: ReadonlySet<string>;
    pathOf: (noteId: string) => string | undefined;
}): { expanded: Set<string>; order: string[] } {
    const insidePrefix = (pathOf(noteId) || noteId) + "/";
    const inside = (openNoteId: string) => openNoteId === noteId || (pathOf(openNoteId) || "").startsWith(insidePrefix);
    return {
        expanded: new Set([ ...expanded ].filter((openNoteId) => !inside(openNoteId))),
        order: order.filter((openNoteId) => !inside(openNoteId))
    };
}

/**
 * The memory a tab shows its tree with: the one it already has when it was kept for this root, and a
 * fresh one otherwise. The root lives inside the entry because which tree a tab shows depends on
 * that tab's own hoisted note.
 */
function memoryForRoot({ memory, rootId, create }: {
    memory: TreeMemory | undefined;
    rootId: string;
    create: () => TreeMemory;
}): TreeMemory {
    if (!memory || memory.rootId !== rootId) {
        return create();
    }
    return memory;
}

/** How many columns keep their rendered preview. */
const PREVIEW_CACHE_SIZE = 5;

/**
 * The columns whose preview stays rendered: the current one, the pending one and those shown
 * last, most recent first.
 */
export function getPreviewNoteIds(recentIds: string[], currentId: string | undefined, pendingId?: string) {
    const ids = [ currentId, pendingId, ...recentIds ].filter((id): id is string => !!id);
    return [ ...new Set(ids) ].slice(0, PREVIEW_CACHE_SIZE);
}

/** Notes in a stable order, so a preview keeps its place in the DOM as the recency changes. */
function getPreviewNotes(noteIds: string[]) {
    return [ ...noteIds ].sort()
        .map((noteId) => froca.getNoteFromCache(noteId))
        .filter((note): note is FNote => !!note);
}

export function PreviewSlot({ note, shown, hideArchived, onReady }: {
    note: FNote;
    shown: boolean;
    hideArchived: boolean;
    onReady: (noteId: string, ready: boolean) => void;
}) {
    const { noteId } = note;
    useEffect(() => () => onReady(noteId, false), [ noteId, onReady ]);
    // `NoteContent` renders again only for another note, and froca updates this one in place, so
    // a content change mounts a new one, hidden until it is ready.
    const [ versions, setVersions ] = useState({ shown: 0, latest: 0 });
    useTriliumEvent("entitiesReloaded", ({ loadResults }) => {
        if (!loadResults.isNoteContentReloaded(noteId)) return;
        onReady(noteId, false);
        setVersions(({ shown, latest }) => ({ shown, latest: latest + 1 }));
    });
    const renderedVersions = versions.shown === versions.latest
        ? [ versions.shown ]
        : [ versions.shown, versions.latest ];

    return (
        <>
            {renderedVersions.map((version) => (
                <div key={version} className="mobile-navigator-preview-slot" hidden={!shown || version !== versions.shown}>
                    <NoteContent
                        note={note}
                        trim
                        noChildrenList
                        highlightedTokens={null}
                        includeArchivedNotes={!hideArchived}
                        onReady={() => {
                            if (version !== versions.latest) return;
                            setVersions((prev) => prev.shown === version ? prev : { shown: version, latest: version });
                            onReady(noteId, true);
                        }}
                    />
                </div>
            ))}
        </>
    );
}

/**
 * The back button at the top of a hoisted tree, where there is no level left to go up to: an exit
 * pointing toward the leading edge, as the back chevron does, then the hoisted note's title.
 * Tapping it unhoists the tab.
 */
export function UnhoistButton({ hoistedNoteId, onUnhoist }: { hoistedNoteId: string, onUnhoist: () => void }) {
    const hoistedNote = useNote(hoistedNoteId);
    const hoistedTitle = useNoteTitle(hoistedNoteId, undefined);
    const [ workspaceColor ] = useNoteLabel(hoistedNote, "workspaceTabBackgroundColor");

    return (
        <button
            type="button"
            className={clsx(
                "mobile-navigator-toolbar-button mobile-navigator-unhoist",
                cssClassManager.createClassForColor(workspaceColor ?? null)
            )}
            onClick={onUnhoist}
            aria-label={t("note_tree.unhoist")}
        >
            <Icon
                icon="bx bx-exit"
                className={clsx("mobile-navigator-unhoist-icon", !glob.isRtl && "bx-flip-horizontal")}
            />
            <span className="mobile-navigator-toolbar-title">
                {hoistedTitle ?? hoistedNote?.title ?? ""}
            </span>
        </button>
    );
}

/**
 * The label at the foot of the column's tile, which tells that a tap on the tile opens its note. The
 * tile itself runs the tap, so the label is not a button of its own.
 */
export function OpenNoteFooter() {
    return (
        <span className="mobile-navigator-current-open">
            {t("mobile_note_navigator.open")}
            <Icon icon={getChevronIcon("forward")} />
        </span>
    );
}

/**
 * The buttons that add a child to the column's note at `notePath` and open its menu: in the column's
 * tile on a phone, at the trailing end of the toolbar on a tablet. They stop the tap, so the tile
 * does not also open the note.
 */
export function CurrentNoteActions({ notePath, onMoreActions }: {
    notePath: string | undefined;
    onMoreActions: (e: MouseEvent) => void;
}) {
    return (
        <>
            <ActionButton
                className="mobile-navigator-current-action"
                icon="bx bx-plus"
                text={t("mobile_note_navigator.add_child")}
                noTooltipOnTouch
                onClick={(e) => {
                    e.stopPropagation();
                    if (!notePath) return;
                    const isProtected = froca.getNoteFromCache(tree.getNoteIdFromUrl(notePath) ?? "")?.isProtected;
                    note_create.createNote(notePath, { isProtected });
                }}
            />
            <ActionButton
                className="mobile-navigator-current-action"
                icon="bx bx-dots-horizontal-rounded"
                text={t("mobile_note_navigator.more_actions")}
                noTooltipOnTouch
                onClick={(e) => {
                    e.stopPropagation();
                    onMoreActions(e as unknown as MouseEvent);
                }}
            />
        </>
    );
}

/**
 * The button at the trailing end of the tree's toolbar that brings back the note at `notePath`,
 * the one the tab shows, wherever the tree has moved: the note's title, then a chevron pointing
 * forward, mirroring the back button.
 */
export function ForwardToNoteButton({ notePath }: { notePath: string }) {
    const parentComponent = useContext(ParentComponent);
    const noteIds = notePath.split("/");
    const note = useNote(noteIds.at(-1));
    const title = useNoteTitle(noteIds.at(-1), noteIds.at(-2));

    return (
        <button
            type="button"
            className="mobile-navigator-toolbar-button mobile-navigator-forward"
            onClick={() => void parentComponent?.triggerCommand("setActiveScreen", { screen: "detail" })}
            aria-label={t("mobile_note_navigator.forward")}
        >
            <span className="mobile-navigator-toolbar-title">{title ?? note?.title ?? ""}</span>
            <Icon icon={getChevronIcon("forward")} className="mobile-navigator-toolbar-icon" />
        </button>
    );
}

/**
 * The workspace notes, as the empty tab lists them, for the root column of a tab that is not
 * hoisted: a heading and a grid of cards, each with the workspace's icon over its title.
 * Tapping one calls `onEnter` with its note ID.
 */
export function WorkspaceCards({ onEnter }: { onEnter: (noteId: string) => void }) {
    const [ workspaceNotes, setWorkspaceNotes ] = useState<FNote[]>([]);

    const refresh = useCallback(() => {
        search.searchForNotes("#workspace #!template").then(setWorkspaceNotes);
    }, []);
    useEffect(refresh, [ refresh ]);
    useTriliumEvent("entitiesReloaded", ({ loadResults }) => {
        if (loadResults.getAttributeRows().some((attr) => attr.name === "workspace")) refresh();
    });

    if (!workspaceNotes.length) return null;

    return (
        <>
            <div className="mobile-navigator-children-label mobile-navigator-workspaces-label">
                {t("mobile_note_navigator.workspaces")}
            </div>
            <div className="mobile-navigator-workspaces">
                {workspaceNotes.map((workspaceNote) => (
                    <WorkspaceCard
                        key={workspaceNote.noteId}
                        note={workspaceNote}
                        onClick={() => onEnter(workspaceNote.noteId)}
                    />
                ))}
            </div>
        </>
    );
}

function WorkspaceCard({ note, onClick }: { note: FNote, onClick: () => void }) {
    const icon = useNoteIcon(note);
    const [ workspaceIconClass ] = useNoteLabel(note, "workspaceIconClass");
    const [ workspaceColor ] = useNoteLabel(note, "workspaceTabBackgroundColor");
    const title = useNoteTitle(note.noteId, undefined);

    return (
        <button type="button" className="mobile-navigator-workspace" onClick={onClick}>
            <Icon
                icon={workspaceIconClass || icon}
                className={clsx(
                    "mobile-navigator-workspace-icon",
                    cssClassManager.createClassForColor(workspaceColor ?? null)
                )}
            />
            <span className="mobile-navigator-workspace-title">{title ?? note.title}</span>
        </button>
    );
}

interface NavigatorRowProps {
    note: FNote;
    parentNoteId: string | undefined;
    childNotePath: string;
    isActive: boolean;
    isPending: boolean;
    isSpotlighted: boolean;
    hideArchived: boolean;
    onDrill: (notePath: string) => void;
    onOpen: (notePath: string) => void;
    parentComponent: Component | null;
}

function NavigatorRow({ note, parentNoteId, childNotePath, isActive, isPending, isSpotlighted, hideArchived, onDrill, onOpen, parentComponent }: NavigatorRowProps) {
    const icon = useNoteIcon(note);
    const [isSubtreeHidden] = useNoteLabelBoolean(note, "subtreeHidden");
    const rawChildCount = note.getChildNoteIds().length;
    // Notes marked with `#subtreeHidden` hide their children from the tree, so
    // the navigator treats them as leaves (open-on-tap) and shows a badge with
    // the hidden count instead of the drill-in chevron.
    const hasChildren = note.hasChildren() && !isSubtreeHidden;
    const showHiddenBadge = isSubtreeHidden && rawChildCount > 0;
    const colorClass = useNoteColorClass(note);
    const title = useNoteTitle(note.noteId, parentNoteId) ?? note.title;
    const contextHandler = useMemo(
        () => buildNoteContextMenu(childNotePath, parentComponent),
        [childNotePath, parentComponent]
    );
    const contextProps = useLongPressContextMenu(contextHandler);

    return (
        <div
            className={clsx("mobile-navigator-row", colorClass, {
                "is-active": isActive,
                "is-archived": note.isArchived,
                "is-pending": isPending,
                "is-spotlighted": isSpotlighted,
                "has-children": hasChildren
            })}
            role="button"
            tabIndex={0}
            onClick={isPending ? undefined : () => (hasChildren ? onDrill(childNotePath) : onOpen(childNotePath))}
            {...contextProps}
        >
            <Icon
                icon={icon ?? "bx bx-note"}
                className={clsx("mobile-navigator-row-icon", note.isProtected && "is-protected")}
            />
            <TitleWithIndicators note={note} parentNoteId={parentNoteId} title={title} className="mobile-navigator-row-title" />
            {showHiddenBadge && (
                <span
                    className="mobile-navigator-row-hidden-badge"
                    title={t("note_tree.subtree-hidden-tooltip", { count: rawChildCount })}
                >
                    {rawChildCount}
                </span>
            )}
            {hasChildren && isIOS() && (
                <span className="mobile-navigator-row-count">{getListedChildCount(note, hideArchived)}</span>
            )}
            {isPending ? (
                <Icon icon="bx bx-loader bx-spin" className="mobile-navigator-row-chevron" />
            ) : hasChildren ? (
                <Icon icon={getChevronIcon("forward")} className="mobile-navigator-row-chevron" />
            ) : null}
        </div>
    );
}

/**
 * A note's title followed by the clone and share icons the desktop tree shows. The title
 * shortens with an ellipsis, so the icons stay visible next to it. Until the protected session
 * starts, a protected note shows a placeholder after its branch prefix instead of its title.
 */
export function TitleWithIndicators({ note, parentNoteId, title, className }: {
    note: FNote,
    parentNoteId: string | undefined,
    title: string,
    className: string
}) {
    const [ isShared ] = useShareState(note);
    const realParents = useRealParentNotes(note);

    return (
        <span className="mobile-navigator-title-group">
            <span className={className}>
                {note.isContentAvailable() ? title : <LockedTitle note={note} parentNoteId={parentNoteId} />}
            </span>
            {realParents.length > 1 && (
                <Icon
                    icon="bx bxs-directions"
                    className="mobile-navigator-indicator clone-indicator"
                    role="img"
                    aria-label={tree.getCloneIndicatorTooltip(realParents)}
                />
            )}
            {isShared && (
                <Icon
                    icon="bx bx-share-alt"
                    className="mobile-navigator-indicator shared-indicator"
                    role="img"
                    aria-label={t("note_tree.shared-indicator-tooltip")}
                />
            )}
        </span>
    );
}

function LockedTitle({ note, parentNoteId }: { note: FNote, parentNoteId: string | undefined }) {
    const prefix = parentNoteId ? froca.getBranch(note.parentToBranch[parentNoteId], true)?.prefix : undefined;
    return (
        <>
            {prefix && `${prefix} - `}
            <span className="is-locked">{t("protected_session.locked_note_title")}</span>
        </>
    );
}

/** The real parents of `note`, read again when one of its branches changes. */
function useRealParentNotes(note: FNote) {
    const [ realParents, setRealParents ] = useState(() => note.getRealParentNotes());
    useEffect(() => setRealParents(note.getRealParentNotes()), [ note ]);
    useTriliumEvent("entitiesReloaded", ({ loadResults }) => {
        if (loadResults.getBranchRows().some((b) => b.noteId === note.noteId)) {
            setRealParents(note.getRealParentNotes());
        }
    });
    return realParents;
}

/**
 * Counts the children that `useNavigatorChildren()` lists for `note`. A child that is not in
 * froca yet counts as listed, since its archived state is unknown until it loads.
 */
export function getListedChildCount(note: FNote, hideArchived: boolean) {
    let count = 0;
    for (const childNoteId of note.getChildNoteIds()) {
        if (childNoteId === "_hidden") continue;
        if (hideArchived && froca.getNoteFromCache(childNoteId)?.isArchived) continue;
        count++;
    }
    return count;
}

/**
 * Builds the same rich tree context menu as Fancytree's `TreeContextMenu`, but
 * sourced from a note path so it can be used from the mobile navigator. The
 * heavy lifting (item construction, command dispatch) lives in
 * `tree_context_menu.ts`, which loads with the first menu; this function just resolves `notePath`
 * into the shared `TreeContextMenuContext` and wires up the `contextMenu.show(...)` boilerplate.
 */
function buildNoteContextMenu(notePath: string, parentComponent: Component | null) {
    return async (e: MouseEvent) => {
        e.preventDefault();

        if (!parentComponent) return;

        const segments = notePath.split("/");
        const noteId = segments[segments.length - 1];
        if (!noteId) return;
        // If the path has no parent segment (top of a hoisted column), fall back to one of
        // the note's actual parents so the menu still works for hoisted roots. Root itself
        // resolves through the special "none_root" branch and needs no parent.
        const parentNoteId = segments.length >= 2
            ? segments[segments.length - 2]
            : froca.getNoteFromCache(noteId)?.getParentNoteIds()[0];
        if (noteId !== "root" && !parentNoteId) return;

        const branchId = await froca.getBranchId(parentNoteId ?? "", noteId);
        if (!branchId) return;
        const branch = froca.getBranch(branchId);
        if (!branch) return;

        const note = await branch.getNote();
        if (!note) return;

        const ctx = {
            note,
            branch,
            notePath,
            component: parentComponent,
            target: "mobile" as const,
            onRevealNote: () => {
                if (utils.isMobile()) {
                    parentComponent.triggerCommand("setActiveScreen", { screen: "detail" });
                }
            }
        };

        const { buildTreeContextMenuItems, handleTreeContextMenuSelect } = await import("../../menus/tree_context_menu");
        await contextMenu.show({
            x: e.pageX,
            y: e.pageY,
            items: await buildTreeContextMenuItems(ctx),
            selectMenuItemHandler: (item) => handleTreeContextMenuSelect(item, ctx)
        });
    };
}

/**
 * The chevron pointing `back` toward the leading edge of the reading direction, or `forward`
 * toward the trailing one.
 */
export function getChevronIcon(direction: "back" | "forward") {
    const pointsLeft = (direction === "back") !== !!glob.isRtl;
    return pointsLeft ? "bx bx-chevron-left" : "bx bx-chevron-right";
}
