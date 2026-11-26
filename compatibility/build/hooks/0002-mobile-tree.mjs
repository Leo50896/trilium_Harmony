/**
 * The anchor `mobile-navigator-tree`, as a hook module: `upstream.json` names this file as the
 * replacement for one 258-line block of the upstream phone tree, and the build splices the text
 * below into `MobileNoteNavigator.tsx` in memory (ADR 0003).
 *
 * What it does (ADR 0011, option A2): the phone tree screen stops being "one column at a time" and
 * becomes the desktop tree's shape - one screen, the whole expanded tree, levels shown by indent,
 * expanding in place. The tree's own root is its first row, so the screen reads "search, root, its
 * children, ...". The block it replaces runs from `const scrollRef` to the component's closing brace,
 * so the replacement is the tail of that component: its own hooks open it, its own JSX closes it, and
 * everything the module already had above the block - `froca`, `noteContext`, the hoisted note, the
 * system-back registration, `buildNoteContextMenu`, the workspace cards - is reused untouched.
 *
 * The tree screen has no toolbar row of its own: creating a child note is the launch bar's job, and
 * the long press on a row opens the same tree menu the desktop tree shows. That leaves the search
 * row, the optional workspace/bookmark blocks and the tree, and nothing fixed over it.
 *
 * Two consequences worth knowing before reading the block:
 *
 *   - a few declarations above the block lose their only reader (`previewReady`, `bodyVisible`, the
 *     preview state). They stay, because removing them would need a second anchor for no behaviour
 *     (ADR 0011, "explicitly not doing"); the new code must not reuse their names;
 *   - the tree owns its rendering and its local state, not its data. Children, titles, icons, the
 *     long-press menu and hoisting all still come from `froca` and from the upstream components.
 *
 * The pure helpers below - `indentPx`, `deepMarker`, `flatten`, `collapseLast`, `restoreExpansion` -
 * are the parts that can be checked without a browser, so `qa/T-33/mobile-tree.test.mjs` imports them
 * and drives them directly. The same functions are spliced into the component: `HELPERS` is built
 * from their own source, so the injected copy and the tested copy cannot drift apart.
 */

/** The left inset of a row, in px: 16 per level, five levels deep at most. */
export function indentPx(depth) {
    return Math.min(Math.max(depth, 0), 5) * 16;
}

/**
 * What a row says when its depth is past what the indent can show: the indent stops at five levels,
 * so without this mark a sixth-level note would look like a fifth-level one.
 */
export function deepMarker(depth) {
    return depth > 5 ? "⋯" : "";
}

/**
 * The tree as a flat list of rows, depth first, starting with the tree's own root.
 *
 * The root is a row like any other - it has an icon, a title and an expand handle - so a collapsed
 * tree is not an empty screen. `childrenOf` answers with the child note ids of a note, in the order
 * the tree shows them; each row carries its own note path (a note cloned into two parents is two rows
 * with two paths), how deep it is, which note it hangs from, and how many children a handle would
 * open.
 */
export function flatten({ rootId, childrenOf, expanded }) {
    const rootChildIds = childrenOf(rootId);
    const rows = [ {
        noteId: rootId,
        path: rootId,
        parentNoteId: undefined,
        depth: 0,
        hasChildren: rootChildIds.length > 0,
        childCount: rootChildIds.length
    } ];
    const walk = (parentNoteId, parentPath, depth) => {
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
 * The children a note lists in the tree.
 *
 * A note marked `#subtreeHidden` keeps its children out of the tree - that is what the label means -
 * with one exception: the child on the path of the note the tab shows. That child has to stay, or the
 * note being read has no row to come back to; every other child stays hidden. This is the rule the
 * upstream navigator applies when it builds a column.
 */
export function listedChildren({ childNoteIds, isSubtreeHidden, spotlightedNoteId }) {
    if (!isSubtreeHidden) {
        return childNoteIds;
    }
    if (!spotlightedNoteId) {
        return [];
    }
    return childNoteIds.filter((noteId) => noteId === spotlightedNoteId);
}

/**
 * Pops the note that was opened last out of `order` and returns it, or `null` when nothing is open.
 *
 * This is the system back key on the tree screen (ADR 0011, sub-decision 4): back closes the level
 * the user opened last, as a file manager does, instead of moving up a stack of levels - the tree has
 * no levels. `null` is the answer that tells the handler to hand the key back to upstream, which at
 * the root sends the app to the background rather than exiting it (T-06).
 */
export function collapseLast(order) {
    const noteId = order.pop();
    return noteId === undefined ? null : noteId;
}

/**
 * The expansion a tab starts on: every ancestor of the note it shows, open and in order, so the
 * active note's own row - and its parent's - are on screen at first paint (that is what replaces the
 * old "current path" line, ADR 0011 sub-decision 2). The tree's root is part of that path: it is a
 * row that can be opened and folded like any other.
 */
export function restoreExpansion(ancestorIds) {
    return { expanded: new Set(ancestorIds), order: [ ...ancestorIds ] };
}

/**
 * Drops a note and everything inside it from the expansion, so the back stack only ever holds what
 * is on screen.
 *
 * Folding a note hides its whole subtree, but those notes were still recorded as "opened"; without
 * this the next back presses would close something nobody can see and appear to do nothing, which is
 * exactly how a back key stops being trusted. `pathOf` answers with a note's path in the tree, whose
 * segments are the note ids of its ancestors, so "inside this note" is a prefix test.
 */
export function pruneCollapsedSubtree({ noteId, order, expanded, pathOf }) {
    const insidePrefix = (pathOf(noteId) || noteId) + "/";
    const inside = (openNoteId) => openNoteId === noteId || (pathOf(openNoteId) || "").startsWith(insidePrefix);
    return {
        expanded: new Set([ ...expanded ].filter((openNoteId) => !inside(openNoteId))),
        order: order.filter((openNoteId) => !inside(openNoteId))
    };
}

/**
 * The memory a tab shows its tree with: the one it already has when it was kept for this root, and a
 * fresh one otherwise.
 *
 * The memory is keyed by tab, but which tree a tab shows depends on that tab's own hoisted note, so
 * the root belongs *inside* the entry. Remembering "whatever root was rendered last" outside the map
 * would compare two tabs' states against each other and drop the memory of whichever tab was not
 * rendered last - a hoisted tab and a root tab would wipe each other on every switch.
 */
export function memoryForRoot({ memory, rootId, create }) {
    if (!memory || memory.rootId !== rootId) {
        return create();
    }
    return memory;
}

/**
 * The helpers as source text, spliced into the component after it. Built from the functions
 * themselves, so the spliced copy is the tested copy; each one is self-contained, which is what keeps
 * the splice pointing at nothing outside itself.
 */
const HELPERS = [ indentPx, deepMarker, flatten, listedChildren, collapseLast, restoreExpansion, pruneCollapsedSubtree, memoryForRoot ]
    .map((helper) => helper.toString())
    .join("\n\n");

/**
 * The replacement block. One block, paired by position with the one `find` in `upstream.json`.
 *
 * It opens on `useRef` and `useState` because that is the whole reason the anchor starts as early as
 * `const scrollRef`: the expansion state of a tree cannot be declared below the JSX that reads it.
 * Everything below the component's closing brace is module scope, which is where the helpers go.
 */
export const replace = [ `    // ---- the tree (ADR 0011 option A2: one screen, expanded in place) ----
    type TreeMemory = { rootId: string; expanded: Set<string>; order: string[]; scrollTop: number };
    const scrollRef = useRef<HTMLDivElement>(null);
    // One entry per tab: the root it was built for, the notes that are open, the order they were
    // opened in (the system back key pops that order) and where the list was scrolled to. A ref, so a
    // tap can change it without a state copy; treeVersion is the counter that asks for the render
    // afterwards. The root is part of the entry, because two tabs can show two different trees.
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

    // Folding a note also forgets everything inside it, so the back stack only holds what the screen
    // shows and a back press never closes something invisible.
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

    // The handler is registered once, so a menu or dialog opened over the tree answers the key first.
    // It starts from the screen the component mounted on: the tree is the phone's first screen, and a
    // handler that waited for the next activeScreenChanged would ignore the first back press.
    const isTreeShown = useRef(activeScreen !== "detail");
    useTriliumEvent("activeScreenChanged", ({ activeScreen: nextScreen }) => {
        isTreeShown.current = nextScreen === "tree";
        setActiveScreen(nextScreen);
    });

    const goBackOnSystemBack = useRef<SystemBackHandler>(() => false);
    goBackOnSystemBack.current = () => {
        if (!isTreeShown.current) return false;
        const collapsedNoteId = collapseLast(treeMemory.order);
        if (!collapsedNoteId) return false;
        collapseWithDescendants(collapsedNoteId);
        rerenderTree();
        return true;
    };
    useEffect(() => onSystemBack(() => goBackOnSystemBack.current()), []);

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
                className="mobile-navigator-scroll"
                onScroll={(event) => {
                    treeMemory.scrollTop = (event.currentTarget as HTMLDivElement).scrollTop;
                }}
            >
                {!isHoisted && <WorkspaceCards onEnter={enterWorkspace} />}
                {!isHoisted && (
                    <BookmarkList
                        renderRow={({ note, notePath, parentNoteId }) => (
                            <div
                                key={note.noteId}
                                className={clsx("tn-tree-row", note.getColorClass(), {
                                    "is-active": note.noteId === activeNoteId,
                                    "is-archived": note.isArchived
                                })}
                                role="button"
                                tabIndex={0}
                                onClick={() => void openNotePath(notePath)}
                            >
                                <span className="tn-tree-toggle-spacer" aria-hidden="true" />
                                <Icon icon={note.getIcon()} className="tn-tree-row-icon" />
                                <TitleWithIndicators
                                    note={note}
                                    parentNoteId={parentNoteId}
                                    title={note.title}
                                    className="tn-tree-title"
                                />
                            </div>
                        )}
                    />
                )}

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
                                {deepMarker(row.depth) !== "" && (
                                    <span className="tn-tree-deep" aria-hidden="true">{deepMarker(row.depth)}</span>
                                )}
                            </div>
                        );
                    })}
                </div>
            </div>
        </div>
    );
}

${HELPERS}
` ];
