# Changelog

All user-visible changes, newest first. `1.0.0` is the first release prepared for
AppGallery. It ships as a release-signed `.app`, the store's own package format.
A phone never installs that file; it installs the HAP built beside it.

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






