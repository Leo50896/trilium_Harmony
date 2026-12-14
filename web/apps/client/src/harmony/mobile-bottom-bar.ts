/**
 * The launchers a phone's bottom bar shows, left to right, fixed by this file rather than by what
 * the database holds.
 *
 * The first four ids and their order come from the user's screenshot of the bar (2026-12-02, PRD §1).
 * The fifth, `_lbMobileBookmarks`, comes from job `bookmarks-in-bar`, plan §5 (2026-12-06): the user
 * asked for a bookmarks key right of the calendar and left of the hamburger, so the bar goes from
 * four entries to five, the first four keeping their places. Nothing else in the render path changed
 * for it — the id resolves like the other four and draws through the existing
 * `builtinWidget: "bookmarks"` branch, which on a phone is one key plus the sheet above the bar.
 * Only ids live here, on purpose: the first four keys take their icon and title from the launcher
 * note in the database; the fifth's are `BookmarkButtons.tsx`'s own constants (its bookmark glyph
 * and the `bookmark_buttons.bookmarks` tooltip), so this file keeps no copy of either.
 *
 * The module sits in `harmony/`, our own layer, so that an upgrade to the vendored frontend cannot
 * conflict on it (`docs/jobs/fork-web-client/design/hld-2026-12-01-fork-web-client.md:172-177`).
 *
 * Fixing the bar at the render layer is what keeps the server out of it: the page reads these
 * notes and writes nothing at all, so there is no `entity_changes` row for a sync to push
 * (`web/packages/trilium-core/src/services/sync.ts:497-501`).
 */
export const MOBILE_BOTTOM_BAR = [
    "_lbMobileSyncStatus",
    "_lbNoteMap",
    "_lbMobileSearchNotes",
    "_lbMobileCalendar",
    "_lbMobileBookmarks",
] as const;
