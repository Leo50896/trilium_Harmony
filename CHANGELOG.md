# Changelog

All user-visible changes, newest first.
`1.0.0` is the first release prepared for AppGallery.
`1.0.3` is the build that carries offline drafting, conflict copies and the print-preview fix.
`1.0.4` is the build that brings the desktop-parity tree, the bookmarks sheet and system print/export.
`1.0.5` is the build whose status strip is each screen's own top bar and whose first-run cover leaves however long the privacy policy was read.
`1.0.6` is the build that moves the bundled web tree to Trilium 0.108.1, lets the phone set its protected-session password, and saves a backup where you choose.
It fixes a sync fault that could empty a large file on the server.
It ships as a release-signed `.app`, the store's own package format. A phone never installs that file; it installs the HAP built beside it.

Version numbers in this file are the app's own `versionName`; repository tags are not releases.

## 1.0.6 — 2026-12-13

This build is made by `node compatibility/build/build-app.mjs`, which prints the release-signed
`.app` (and the HAP beside it, the file a phone installs). The app is called **Trilium 笔记** in
every system language, and it reports version `1.0.6` (`versionCode 5`).

It moves the web tree the app is built from to Trilium 0.108.1. This is a maintenance release of
upstream, so no screen gained a feature. Two of the seven fixes below are security faults. The rest are
faults you meet while syncing, editing a note, or moving around the tree.

- **You can set the protected-session password in the app now.** Until this build the phone had no
  way to create one: the settings page that owns it is hidden in this app, so tapping "protect note"
  led to a dialog that pointed nowhere. That button now opens a two-field form, and the note you were
  protecting is protected as soon as the password is set. This app cannot change or reset the
  password afterwards; setting the first one is all it does.

- **A sync no longer empties a large file on the server.** A device that never downloaded every
  attachment carries a short placeholder for each file it does not hold. "Repair sync
  inconsistency" on such a device used to send those placeholders to the server. The server's copy
  of the file then lost its content. A pull now keeps the local copy when the incoming change is
  only a placeholder of it. A push no longer sends a placeholder at all, so a large file's content
  survives on the server.
- **A sync password with accented letters works.** A password holding `é` or `č` was refused when
  a sync server was set up. It is accepted now.
- **A child of a protected note is protected too.** The tree row's `+` and the note menu's "Insert
  child note" now pass the parent's protected state to the new note. A note created inside a
  protected note is protected as well.
- **Three screens that used to lock up answer again.** One was the tree after you expanded a
  subtree and then reloaded. One was the revisions of a large code note. One was a calendar, board
  or map collection that a saved search below it matched.
- **A list keeps its style when the note is saved.** Making a list, removing one, or turning one
  into a to-do list and saving used to lose the styling. It stays now.
- **A Safe import no longer reaches outside the archive.** Safe import is the import option that
  turns off a `.zip` export's scripts. It used to follow a `~template` or `~inherit` relation to a
  note that is not in the archive. Those two relations pass the target note's attributes to the
  imported note, `#run` among them, and the target's attributes are not checked. Safe import now
  rejects such a relation unless the target is one of the archive's own notes or a system note.
- **A protected share no longer shows a snippet's output without the password.** A `~shareHtml` or
  `~shareTemplate` note is a code note whose output the shared page inserts. The share's password
  check used to skip those two; it covers them now.

- **A dialog opened from the note menu is no longer drawn behind it.** The phone keeps its note
  menu open while an action runs, and the menu sits above every dialog. The set-a-password form,
  the protected-session password prompt and the protect-subtree confirmation now clear it, so
  "protect note" no longer looks like a tap that did nothing.
- **A backup is saved where you choose.** The backup page's download now finishes by opening
  the system save dialog, and the `.tnbackup` lands at the location you pick — the Files app
  can see it, and the restore step can pick it again. Dismissing the save dialog leaves no
  public file and reports the backup as not saved; a write that ends short is reported as a
  failure too.

## 1.0.5 — 2026-12-07

This build is made by `node compatibility/build/build-app.mjs`, which prints the release-signed
`.app` (and the HAP beside it, the file a phone installs). The app is called **Trilium 笔记** in
every system language, and it reports version `1.0.5` (`versionCode 4`).

It fixes the two things a person meets before the first note.

- **The strip under the clock is the top bar's own colour.** It used to be the page's background, so the
  note screen showed a dark band above its lighter title row and the tree screen had a band of its own
  shade above the search field. Each screen's top bar now reserves that strip itself, so the two are one
  colour, in the light theme as well as the dark one. Nothing moved: the title row still starts where it
  started.
- **The first-run wizard can always be left.** Its sync-progress screen used to be
  entered whenever a half-written database existed, and it had neither a way back nor a way to
  fail — a fresh install could sit there at 0% for good. The screen now has a Back from its first
  frame (with a confirmation), and only a database that really has a sync server configured is
  treated as an interrupted sync. A sync that never receives its first batch, stops moving for
  five minutes, or cannot reach the app's own service says so and offers a retry, without leaving
  the screen or stopping the sync.
- **The first-run cover leaves, however long the policy is read.** The privacy prompt sits above the same
  cover, and the cover's 8 s fallback called a dismissal that refuses to run while the prompt is up — and
  a timer fires once, so that launch had no way out left: the wizard renders no note rows, so the cover's
  other trigger never came either. Reading the policy for longer than those 8 s and then agreeing left the
  app on its splash. The fallback now waits instead of being spent, and agreeing to the policy arms a
  fresh one.

## 1.0.4 — 2026-12-06

This build is made by `node compatibility/build/build-app.mjs`, which prints the release-signed
`.app` (and the HAP beside it, the file a phone installs). The app is called **Trilium 笔记** in
every system language, and it reports version `1.0.4`.

The tree screen now looks like the desktop's left pane. Bookmarks live in the bottom bar. Exporting
a note now opens the system print panel.

- **The tree screen is the desktop's left pane.** The selected note is a box set in from the row's
  edges, instead of a full-width highlight with a guide line per level. A level indents 10 vp (the
  screen unit HarmonyOS uses) instead of 16 vp. The indent ladder runs to level 19, so the `⋯`
  that stood for deeper levels is gone. Each row puts the 44 vp handle first, then the note's icon
  and its name, at the desktop's own spacing; the clone and share marks follow the name instead of
  sitting at the row's trailing edge.
- **Bookmarks are a sheet above the bottom bar.** The bookmarks key sits right of the calendar.
  Tapping it opens the list above the bar, and tapping a bookmark opens that note. An empty list
  says so in one line.
- **Exporting a note uses the system print panel.** The app's own preview screens are gone. A
  hidden browser component renders the page, so the note you are reading stays on screen. A small
  card sits over the note while the panel is prepared, and it says so in one sentence if the export
  fails. Printing a PDF takes the same road, and a printed copy stops at the last block with ink
  instead of trailing blank pages.
- **A PDF note opens read-only**, without the annotation tools. It shows the pages the file
  carries, and you can turn, zoom and search them.
- **The app now asks the system for the print permission.** `ohos.permission.PRINT` is granted at
  install and is used only when you export a note; nothing asks you again.
- **The import dialog offers the file import only**, and always names the note it will import into.
- **The back key steps back instead of folding.** On a hoisted tree (the subtree you focused the tree on)
  it leaves the hoist instead of the app. On a note it steps up the trail (the notes you opened to
  get here). At the tree root it goes to the background. A swipe inside a note selects nothing, so
  neither a keyboard nor the toolbar of the element you touched appears.
- **The search page draws its form in the first frame**, and on a phone the field waits for a tap,
  so the keyboard does not rise over the page.
- **The note menu no longer offers "Upload a new revision…" or "Download"**, and the note-info row
  no longer opens the About page.
- **The bottom bar has six keys** — sync status, note map, search, calendar, bookmarks, then the
  menu — centred as one row.

## 1.0.3 — 2026-12-02

This build is made by `node compatibility/build/build-app.mjs`, which prints the release-signed
`.app` (and the HAP beside it, the file a phone installs). The app is called **Trilium 笔记** in
every system language, and it reports version `1.0.3`.

Two things a phone could not do before: leave the app without losing what you typed, and print
the note you actually asked for.

- **Text typed but not yet saved survives leaving the app.** When the app goes to the background,
  the buffer is stored as a draft version of that note: it is in the note's version history, it syncs
  like any other version, and killing the app from the task list does not lose it. Nothing is shown
  while you leave.
- **A sync that replaces a note this device changed and had not pushed yet keeps the replaced
  version** as a revision of that note, so the text that lost is still in the note's history on every
  device. One exception: if the arriving change is the one that protects the note, no copy is kept -
  a copy written then would be in the clear and nothing would ever encrypt it afterwards.
- **Bodies and attachments above 20 MiB are no longer pulled in full on the phone**; the note shows
  an "open on the server" placeholder. The app already had this limit for its mobile builds; this
  host was not recognised as one.
- **`GET /api/sync/pending`** reports how many local changes are waiting to be pushed and when the
  last push went through. That timestamp is `null` until a push has succeeded.
- **The print preview shows the note you asked for.** Printing note A, going back and printing note B
  used to preview A again; every mount now looks up the note its URL names.
- **The second print in one session has its page margins again**, and the print page no longer
  accumulates a stale copy of the font stylesheet.

## 1.0.0 — 2026-11-27

The first release prepared for AppGallery.

- The app is called **Trilium 笔记** in every system language — one name, not a
  per-language pair — and it reports version `1.0.0`. It declares phones only: no
  tablet or 2-in-1 target.
- New: an **About** page, reached from the global menu — the row upstream labels
  "About Trilium Notes". It shows the name, the version, the licence (`AGPL-3.0`),
  the address where the corresponding source of this build is obtained, the
  complete list of the open-source packages the bundled pages carry with each one's
  licence, and the full privacy policy. It reads with no network connection; the
  system back key closes it and you are back on the note you had open, unchanged.
- The icon is the Trilium clover: a layered icon with the clover on a white
  background, and a launch window that is the clover alone on the theme's own
  background - so a launch in dark mode no longer flashes a white square.
- The package no longer carries four upstream `*.spec.ts` files that were shipped
  by accident and were never run.
- The release package is built by one command,
  `node compatibility/build/build-app.mjs`, which prints the `.app`, the HAP
  beside it and the package's sha256. It does not install the upstream
  dependencies - on a checkout that has never been built, `node
  compatibility/build/build-hap.mjs` runs first.
- Nothing about notes, sync, the tree, the editor, the camera or the album
  changed in this release. It installs over an existing install and keeps your
  notes, your sync server address and your session.
- Not tried on a phone after these changes: editing and saving, sync against a
  server, the camera, the album, file import, clipboard, backup and restore. What
  the phone runs did check: the name and the version in the system settings; the
  two icons and both launch cases, light and dark; installing over an existing
  install with the notes still there; and the About page read with the network
  off and closed with the system back key.

## 2026-11-25 — the unlock screen is gone

- The unlock screen is gone. Starting the app no longer asks for a fingerprint,
  your face or the device PIN. It goes straight into your library, on the note
  you had open last, or on the tree screen if you had nothing open.
- Fingerprint, face and device-PIN unlock were removed together. The app no
  longer asks the system for permission to use a fingerprint or a face: its
  install information lists network access only.
- Upgrading keeps your notes, your sync server address and your session: no
  re-login and no re-setup.
- Nothing else changed - this release only removes the lock. On a phone with a
  real library, notes still opened, text and table notes still displayed, and
  search still worked.
- Not tried on a phone after this change: editing and saving, sync, the camera,
  the album, file import, clipboard, backup and restore. Code, PDF and map notes
  were not in that library either, so they were not seen. This entry claims
  nothing beyond the three things above.

## M5 — 2026-11-19

- The phone tree screen is now one expandable tree that starts at `root`,
  replacing the "current note" card and the one-column-per-level navigator:
  rows are 48 vp, each level adds 16 vp of indent (up to five levels; deeper
  rows show a `⋯` instead of indenting further), a row tap opens the note, and
  a 44 vp handle at the start of the row expands or folds it in place. The top
  toolbar row with the old `＋`/`⋯` buttons is gone. Long-press a row for the
  note menu; "Insert child note" there is now the only way to add one, and the
  bottom bar no longer has a jump-to entry (its slot is the note map).
- The system back key folds the most recent expansion, then goes to the
  background at the root instead of exiting; each tab remembers its own
  expansion and scroll position, and a hoist change resets that tab's tree.
- A note cloned into two parents appears once under each parent, and each row
  opens that same note through its own parent (so the title it inherits stays
  with that parent). A note marked `#subtreeHidden` shows only the single child
  that leads to the note you have open; its other children stay hidden.
- Sync state is a small glyph at the right end of the search row in the normal
  state, and a single icon-plus-word row on both screens while syncing or after
  a failure; tapping it opens one panel with the last success time and retry.
  The always-on sync strip is gone.
- The camera and album entries moved into the editor toolbar island; the tree
  screen no longer has floating buttons.
- The bottom bar has five entries (back, forward, note map, tabs, menu); the
  calendar slot is hidden, and the Calendar note (its title follows the app
  language) is reached from the tree.
- New installs default to the modern theme (its colour scheme follows the
  system). Existing installs keep the theme they already have.
- The first sync of a large library now passes: one answer can carry up to
  16 MB (the three places that enforced 8 MB changed together), and a big
  backup download is no longer dropped. Anything larger than 16 MB now goes
  through the chunked delivery this release adds (next entry), so the old
  16 MB ceiling no longer stops a large library.
- The bottom bar is 8 CSS px shorter (48 instead of 56), with the same 44 px
  targets.
- The sync path now carries one answer in 4 MiB frames, so a large answer no
  longer hits the old 8 MB ceiling. On the emulator the four tiers (12.4 MB,
  60 MB JSON, 60 MB raw, 500 MB in 63 responses) were carried with no size
  error, and a 12.4 MB answer completed a sync against a real server. The
  platform's own response limit is 100 MB and nothing at that size was
  exercised; the synthetic server has no real data, so those runs ended on the
  sync-failed page - what they prove is the delivery path, not a finished
  library.
- Changing the sync server in settings takes effect in the same session; the
  app no longer needs a restart or a data wipe to switch.
- The sync clock stops throwing on Trilium's locale ids (the panel showed the
  time, but the console logged an invalid-language-tag error).
- The system status bar and the gesture strip at the bottom follow the theme:
  dark bars with light icons on a dark theme and light bars with dark icons on a light theme, and
  they update when the theme changes without reloading the page.






