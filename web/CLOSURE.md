# `web/` — the closure this build is made of

`web/` is our own copy of the upstream source the HarmonyOS bundle is built from: fetched once from
`TriliumNext/Trilium@v0.108.1` (T-01) and vendored here as committed source, so a checkout builds
without a download and a reviewer diffs our source instead of a tarball. `upstream.json` names this
directory and `build-standalone.mjs` reads the same value, so the tree the checks read, the tree the
build reads and the tree a review diffs are one thing.

## The packed baseline: what this tree puts in the bundle

`compatibility/dist-manifest.sha256` is the record of what a build of this tree packs. The two numbers
that move when `web/` moves are, today:

    packed-files 3062
    packed-bytes 120980977

**They are comparable with nothing but this checkout's own manifest.** The overlay layer was deleted in
T-10a and its 22 files no longer exist, so every earlier figure counts files this tree does not have:
`3087 / 121283153` and `3086 / 121283336` — the pair measured before and after T-12 — both included the
layer, and neither is a target to get back to. What moved between them and the numbers above is not a
property of our source: it is those 22 files leaving, plus every later source change. The 2026-12-05
`tree-desktop-parity` T-01 pass moved it by 415 B: the tree stylesheet lost the depth rail's gradient and
gained the selected row's inset box. T-02 moved it by 166 B: the tree's surface moved from its rows up to
the sidebar pane, so the rows rule lost the card's four declarations and gained the 18 vp leading inset.
T-02's pane selector then took its second id (`#mobile-rest-container > #mobile-sidebar-wrapper`, ADR
0007) and moved the pack once more, by 23 B: the rule that paints the pane never won the cascade without
it, and only the device frame said so.
T-03 moved it by -149 B: the row's one `gap` became the desktop's two margins, the icon gained a fixed
box and the handle a 5 vp trailing margin, and the three weight rules plus the two selected-row and
expanded-handle rules left the sheet - a net deletion, because one `gap` and four state rules are more
text than the four declarations that replaced them.
T-04 moved it by +122 B: `tree.indent-step` went 16 -> 10 (the desktop's value), which changes no
byte of the two stylesheets - the six class names are the same width and the comments are not packed -
but the `note` in `compatibility/spec/tokens.json` was re-written, and that file is packed **byte for
byte** (`rawfile/standalone/spec/tokens.json`, qa/T-03/case-16).
T-05 moved it by +971 B: the indent ladder went from six rungs to twenty, so `mobile-tree.css` gained
fourteen `.tn-indent-N` rules (60 ... 190), lost the `⋯` marker's one rule, and `MobileNoteNavigator.tsx`
lost the `deepMarker` function and its `<span>` while `indentPx`'s clamp moved from five to the ladder's
top - a net addition, because fourteen short rules are more text than the one rule and the one span
they replaced; both the stylesheet and the component are minified into the bundle, so the +683 B is a measured total, not a source-byte count.
T-06 moved it by +53 B: the `tree.indent-step` note in `compatibility/spec/tokens.json` still said the
ladder was six rungs after T-05 made it twenty, and that file is packed byte for byte. The note is the
only product text T-06 changes - the close-out's own reading found nothing else to move, and no stylesheet
or component byte changed with it.
The 2026-12-06 `bookmarks-in-bar` T-01 pass moved it by +316 B from the pair above: `_lbMobileBookmarks`
became the fifth id of the phone bottom bar's fixed list (`harmony/mobile-bottom-bar.ts`), which the bundle
packs as source. That +316 B is the whole tree at that build, not T-01 alone - the same working tree also
held T-02's in-flight edits to `BookmarkButtons.tsx` (the popup's header and empty-state rows), so the two
tasks' bytes are not separable here; T-05 rebuilds after every task lands and is where the final pair is
read.
The 2026-12-06 close-out build then moved it by -1 863 B from that pair, to `3061 / 120937317`. The move is
T-03's and T-04's deletions - `MobileNoteNavigator.tsx` lost the card's render block and the `BookmarkList`
component with its `Bookmark` interface, and `mobile-tree.css` lost the `.mobile-navigator-list` rule, the
`.tn-tree-empty` rule and the `--order-empty-size` declaration - and the two are not separable byte for
byte: both the stylesheet and the component are minified into the bundle, so the -1 863 B is a measured total
with the split unmeasured. T-05 itself moves no packed byte: its files are two READMEs, a
gap register, QA cases and this document, none of which the bundle packs.
The 2026-12-06 `row-marks-inline` T-01 pass moved it by +2 B, from `3061 / 120937317` to
`3061 / 120937319`: `mobile-tree.css`'s row title changed from `flex: 1 1 auto` to `flex: 0 1 auto`, so
the tree's clone and share marks follow the note's name instead of sitting at the row's trailing edge.
The minifier writes the old pair as `flex:auto` and the new one as `flex:0 auto`, which is the whole +2 B;
the comment that explains the change in the source is not packed.
The 2026-12-06 `release-1-0-4` T-07 build (the 1.0.4 release package) moved it by 0 B: `about-meta.ts`'s
version went `1.0.3` -> `1.0.4`, the same width, so four bundle files changed their digests (three of them
also their chunk names: `src/about-*`, `src/main-*`, `src/print-export-*`) while `packed-files` and
`packed-bytes` came out at the pair above. A manifest with a new sha256 and this same pair is that build,
not a stale manifest.
The 2026-12-07 `status-bar-immersive` T-01 build moved it by +350 B, from `3061 / 120937319` to
`3061 / 120937669`: `harmony/mobile-layout.css` gained three rules in each theme - the note screen's
title row now pays for the status bar strip out of its own top padding, the tree pane pays for the same
strip on the same phone gate, and a phone-only rule zeroes `#root-widget`'s own reservation, which
upstream's `stylesheets/style.css` also sets on that selector and which would otherwise pay for the strip
a second time. The move is the status bar strip leaving the root and becoming the two screens' own top
blocks' padding (ADR 0001), so the strip is the same colour as the block under it; the comments that
explain it in the source are not packed, and the sheet is minified into the bundle, so the +350 B is a
measured total of the added selectors and declarations, not a source-byte count.
The 2026-12-07 `tree-row-alignment` T-01 build moved it by +683 B, from `3061 / 120937669` to
`3061 / 120938352`: `harmony/mobile-tree.css` is the only product file that task touches, and it moved
the tree's two left edges and the handle's place in the line. The search field's box takes an 8 vp
`margin-inline` (`--order-search-margin`) on top of the page gutter, so the field and the tree's
selected row share both of their edges (20 and 20 from either side); the tree's rows gained a trailing
inset on the same `--order-root-inset` the leading one reads; the collapse handle is ordered to the
row's trailing end (`order: 1` on the handle and on the leaf's empty box) instead of taking 44 vp of
leading width; and the desktop's two gaps - 5 vp after the handle and 7 vp before the title - are 0
here, so a level-1 title starts 37.2 vp from the pane instead of 93.2. The sheet is minified into the
bundle and its comments are not packed, so the +971 B is a measured total of the declarations that
changed, not a source-byte count. The layout went through five shapes inside that one task - the key
at the row's end, then the reference shot's key-first rows with a leaf taking no key width, then that
leaf keeping the key's slot, then a trailing padding on the key, a 2 vp offset on the content, and the row's own trailing padding on the collapse key
line - and this pair is the last build's. The earlier pairs of the same day (`120937902`, `120937795`,
`120937962`, `120937979`, `120938302`, `120938303`, `120938343`, `120938480`, `120938640`, `120938622`, `120938700`) are intermediate builds and are not
targets to get back to.
The 2026-12-07 `title-row-tone` T-01 build moved it by +119 B, from `3061 / 120938352` to
`3061 / 120938471`: `harmony/mobile-layout.css` is the only product file that task touches, and three
declarations changed over four rounds of the user's own numbers. The note screen's `.title-row` and
`#mobile-bottom-bar` both take `--left-pane-background-color` (the tone the tree screen paints its chrome
with, #1F1F1F in dark and #F2F2F2 in light, so the phone's top and bottom now agree with the tree), and
`body.mobile #detail-container`, which painted nothing at all before, paints the note's own surface as
`color-mix(in srgb, var(--card-background-color) 39%, transparent)` - 42 in dark, 250 in light. No size,
padding or border moved. The card colour reaches that surface through `color-mix`, so the arithmetic
survives a theme change; the comments that record every number the user tried are not packed, so this is
a measured total of those three declarations and the minifier's output around them.

## What is in it, and why the boundary is where it is

The boundary is decided by the build, not by a taste: anything `pnpm install --frozen-lockfile` and
the `vite`/`standalone` build read has to be here. That is why the list holds three things a
narrower reading of "the client" would leave out.

The counts below are the files git tracks under each path (`git ls-files <path> | wc -l`), so an
installed `node_modules` or a build's `dist` adds nothing to them, and the bytes are those same files'
sizes. The last row counts the root files that came from upstream only: `CLOSURE.md`, `UPGRADING.md` and
`tsconfig.typecheck.json` are ours, and the 13 named there are the ones step 2 of `UPGRADING.md` checks
against an archive.

| directory | files | bytes | why it is here |
|---|---:|---:|---|
| `apps/client` | 2 192 | 26.4 MB | the client the bundle renders |
| `apps/standalone` | 105 | 0.9 MB | the standalone shell and its `vite.config.mts`, which our build imports |
| `apps/server` | 458 | 8.9 MB | the root `package.json` declares `@triliumnext/server: workspace:*`; with `--frozen-lockfile` either the package exists or the lockfile has to be regenerated, and the lockfile is a pin |
| `apps/web-clipper` | 38 | 0.4 MB | the root `prepare` script runs `--filter web-clipper postinstall` |
| `apps/desktop/electron-forge/app-icon` | 25 | 0.8 MB | **only this subtree of `apps/desktop`**: `build-icons.mjs` derives the app icon from `app-icon/png/1024x1024.png`, and the store-ready icon cases check that derivation |
| `packages/*` (10 packages) | 2 118 | 39.1 MB | `ckeditor5`, `codemirror`, `commons`, `highlightjs`, `pdfjs-viewer`, `share-theme`, `splitjs`, `trilium-backup-container`, `trilium-core`, `turndown-plugin-gfm` — the workspace closure of the two apps above |
| `docs/User Guide` | 501 | 22.8 MB | upstream's `trilium-copy-help-assets` plugin copies it into the bundle (`vite.config.mts`: `HELP_ASSETS_SOURCE`), so the in-app help ships with its pictures |
| `contributors.json` | 1 | 1.2 KB | `apps/client/src/widgets/dialogs/about.tsx` imports it five levels up |
| `patches/` | 5 | 0.9 MB | `pnpm-workspace.yaml` names them in `patchedDependencies`; a frozen install verifies them |
| `scripts/` | 57 | 0.4 MB | the build-side scripts the root `package.json` names |
| 13 root files | 13 | 0.9 MB | `package.json`, `pnpm-lock.yaml` (the pin), `pnpm-workspace.yaml`, `.npmrc`, `.nvmrc`, `tsconfig*.json`, `vitest.config.ts`, `.gitignore`, `.gitattributes`, `.editorconfig`, `README.md`, `LICENSE` |
| **total** | **5 513** | **~101.6 MB** | |

Nothing else of the upstream monorepo is here: no `docs/` beyond the User Guide, no `.github/`,
`.claude/`, `.changelog/`, `apps/desktop` source, `apps/mobile`, `apps/website`, `apps/edit-docs`,
`apps/build-docs`, `packages/trilium-e2e`.

## What is *not* source, and stays out of git

`node_modules/` and every `dist/` are ignored by the `web/.gitignore` that came with the tree
(`:5 dist`, `:10 node_modules`), and `web/apps/web-clipper/.wxt` by that app's own `.gitignore`. The
build's output (`apps/standalone/dist`, `packages/pdfjs-viewer/dist`) lives under those rules, so
nothing this build generates has to be added to the repository's own `.gitignore`.

## Where our own changes live

`MobileNoteNavigator.tsx` (`apps/client/src/widgets/mobile_widgets/`) is ours: the single expandable
touch tree is source in it, not a patch spliced in at build time. Everything else this build adds is a
module or a stylesheet under `apps/client/src/harmony/`, reached through the bundle's own module graph,
with `harmony/boot.ts` as the one place their load order is written down — including which stylesheet
comes first.

Nothing else needs a place to live, because neither of the two older mechanisms survived: there is no
patch table (`compatibility/build/upstream.json` carries no `injections` key at all) and no layer of
injected `<script>`/`<link>` tags copied into the bundle. Both were deleted with the layer in T-10a, and
what they used to hold is `harmony/` source now.

The app icon products (`AppScope/resources/base/media/{foreground,startIcon,app_icon}.png`,
`docs/store/icon-{1024,216}.png`) are **derived** from `web/apps/desktop/electron-forge/app-icon/png/1024x1024.png`
by `node compatibility/build/build-icons.mjs`. Regenerating them is expected whenever that art moves,
not drift: `build-icons.mjs --check` is what says whether they were.

The 2026-12-07 `title-row-tone` T-01 pass moved it by +37 B, from `3061 / 120938424` to
`3061 / 120938461`: `.title-row` now paints `--main-background-color` and `#detail-container` paints the
card tone thinned to 39% over the page (`color-mix`), so the note screen's chrome and its paper are two
different fills. The comment that explains the split is not packed; the two declarations are.

The 2026-12-08 `theme-system` pass moved it by +31 B, from `3061 / 120938471` to `3061 / 120938502`:
`desktop-only.css` reads the page role first (T-01) and `about.css` drops the rgba wash from the package
card (T-02), so both stylesheets lose their hard-coded colours. The comments that explain the roles are
not packed; the declarations are.

The 2026-12-08 `first-run-sync-hang` pass moved it by +24 286 B, from `3061 / 120938502` to
`3061 / 120962788`: the first-run "sync in progress" screen got a way out that is always there, the
server stopped calling a half-built database a resumed sync, and the screen learned to say that
nothing has arrived. Three files carry it, all of them source in `web/` and all of them packed:
`apps/client/src/setup.tsx` (the `onBack` that asks before leaving, the notice under the progress
steps and the `try`/`catch` around the poll that counts failed answers), the new
`apps/client/src/services/sync_progress.ts` (the step machine moved out of `setup.tsx`, plus the
three thresholds the notice is decided by) and the new
`packages/trilium-core/src/services/sync_resume.ts` (the criterion `syncInProgress` now delegates
to). The three tasks are separable here only because each one's build was read: T-01's was +6 946 B,
T-03's +17 382 B more, and this close-out's -42 B - the last one is the reworded comment above
`syncInProgress` in `bootstrap_utils.ts`, which is smaller than the sentence it replaced and which
the bundled server chunk carries as text, so a comment in that file is not free either. The host
shell's `entry/src/main/ets/pages/Index.ets` moved in the same pass and is NOT part of this pair: it
compiles into the ArkTS bytecode, so it changes the HAP and leaves `rawfile/standalone/` alone.

The 2026-12-08 `note-colour-in-tree` pass moved it by +152 B, from `3061 / 120962788` to
`3061 / 120962940`: `mobile-tree.css` learned to paint the note's own colour label on the row's
title, which is the first rule there that reads the injected `--custom-color` variables. The comment
that explains the cascade is not packed; the declaration is.

The 2026-12-08 `note-colour-in-tree` T-02 pass moved it by +289 B, from `3061 / 120962940` to
`3061 / 120963229`: the row icon reads the note's colour chain, and a selected coloured row mixes that
colour into its fill. Two declarations and their comments; only the declarations are packed.

The 2026-12-08 `note-colour-in-tree` T-03 pass moved it by +183 B, from `3061 / 120963229` to
`3061 / 120963412`: a selected coloured row now paints its own colour mixed toward the selected text
colour, so the one row being looked at is no longer the one row without its label colour.

The 2026-12-08 `note-colour-in-tree` T-04 pass moved it by +111 B, from `3061 / 120963412` to
`3061 / 120963523`: the two marks in a selected coloured row take the selected text colour, so that one
row reads as one row. (They never inherited the note colour - upstream paints them muted - so this is a
consistency fix, not a fix of an inheritance bug.)

The 2026-12-08 `note-colour-in-tree` T-05 pass moved it by +249 B, from `3061 / 120963523` to
`3061 / 120963772`: the two marks in a coloured row take the title's own colour in both states, which is
what the desktop gets for free by painting one colour per row and letting the mark inherit it.

The 2026-12-08 `remove-wizard-privacy-line` pass moved it by -1 573 B, from `3061 / 120963772` to
`3061 / 120962199`: the wizard's privacy row, its observer, its two rules and the exports only it used
are gone. This is the first time the pair went down, and the drop is the measure of the removal.

The 2026-12-13 `upgrade-108-1` pass to `v0.108.1` moved it by +7 513 B, from `3061 / 120962199` to
`3061 / 120969712`: 59 upstream files changed in that release - 49 taken verbatim, 2 that upstream adds
(`apps/server/src/services/sqlite_binding.ts` and its spec), and 8 that both sides had edited and that
were merged by hand (`sync.ts`, `sync_update.ts` and their specs, `MobileNoteNavigator.tsx` and its spec,
`mobile_detail_menu.tsx`, `translation.json`) - and the 2 `*.s6bak` files this tree was carrying were
deleted with it. `packed-files` did not move, and the manifest says why: the 461 paths that left and the
461 that arrived are the same 3 061-file set under new content hashes, with two exceptions that are not
hash renames at all - six upstream icons moved out of `assets/v0.108.0/images/` and into
`assets/v0.108.1/images/`, because upstream names that directory after the release, so the version bump
itself moves those six paths; and one chunk changed its own module name, `assets/request-*.js` to
`assets/binary-*.js`. Nothing entered or left the count, so the +7 513 B is only the merged source
reaching the bundle's minified text, not a change in what is packed. The two deleted `*.s6bak` files are
in neither manifest - they were never packed - so they move no byte of this pair.

The 2026-12-14 `protect-note-mobile` T-01 pass moved it by +323 B, from `3061 / 120969712` to
`3061 / 120970035`: `MobileLayout.tsx` now mounts the "password not set" dialog the desktop layout
already mounts, so a phone whose note is protected without a protected session password gets that
dialog instead of nothing at all. The dialog itself was packed before this pass - the desktop's
`LazyDialog` loads it - so the +323 B is the mount, its lazy import and the two constants it names
in the mobile layout's own chunk, not a second copy of the dialog. `packed-files` did not move: the
mount adds no file to the pack, it takes one already there.

The 2026-12-14 `in-app-password` T-01 pass moved it by +6 761 B and, for the first time since T-10a,
by +1 file: from `3061 / 120970035` to `3062 / 120976796`. The source behind it is one new module of the
layer, `harmony/set-protected-password.ts` - a dialog that asks for the new protected-session password
twice and then does the four calls a set password needs (`password/change` -> `options` ->
`login/protected` -> `notes/<id>/protect/1?subtree=0`) - mounted by `harmony/boot.ts`, plus the one
button in `widgets/dialogs/password_not_set.tsx` that now opens it (falling back to `showOptions` where
the layer is not installed, which is every build that is not this shell), plus the two translation
entries for that button's new words (`en`, `cn`). The file that entered the count is that module's own
lazy chunk, `src/set-protected-password-*.js` (6 124 B on disk): the dialog of the previous pass was
already packed because the desktop layout loads it, and this one is new source that nothing packed
before. The rest of the manifest is churn of the ordinary kind - 455 paths left and 456 arrived, and
every pair but the new chunk is the same module under a new content hash, because a chunk's name carries
its hash and each importer's text embeds the names it imports, so one new chunk renames its importers
and theirs in turn. Nineteen paths keep their name and change their hash: the three fixed-name entry
files (`index.html`, `src/scripts.js`, `src/share_theme.json`) list the renamed chunks, and sixteen
`translations/*/translation.json` move with that button's words - `en` and `cn` because their value was
edited, and fourteen others (`en-GB` among them) because they never carried
`password_not_set.go_to_password_options` and the build fills it from `en`. The 24 catalogues that do
carry their own wording keep it - they still say "go to the password options", which is now a stale
sentence in those languages; that inconsistency is known and is recorded in the job's T-01 report
rather than fixed here.

The same 2026-12-14 `in-app-password` T-01 pass moved it once more on the review round: by -134 B, from
`3062 / 120976796` to `3062 / 120976662`, with `packed-files` unchanged. The four fixes behind the move
are all in the dialog's own module and the two app files it rides on: the note to protect and its scope
now travel on `showPasswordNotSet` (`components/main_tree_executors.ts` -> `components/app_context.ts`'s
payload type -> `widgets/dialogs/password_not_set.tsx` -> the dialog), so the tree menu's "protect
subtree" protects the row it was opened on instead of whichever note is on screen; a `200` that carries
`{ success: false }` is read as a refusal; a rejected request's body is opened as the JSON envelope it is,
so the dialog shows the sentence and not `{"message": ...}`; and the local length rule measures the
trimmed value, since the server's `setPassword` checks no length at all. The dialog also stopped printing
its own "protecting finished" toast - the app already shows that sentence when the protect task
succeeds (`routes/api/notes.ts:394-398`), so the copy was a duplicate; that removal, with the two lazy
imports it carried and the word-table entry that went with it, is the largest part of the -134 B, and
the rest is the `session` sentence getting two characters shorter (25 -> 23) - the target plumbing and
the three new checks add bytes back in the other direction. Removing the duplicate toast is the only
part of this pass that is not added code.

The same pass moved it once more on the security RE-review: by +3 837 B, from `3062 / 120976662` to
`3062 / 120980499`, `packed-files` unchanged. Two hardening items are behind it. The note id a tap names
is now checked against `/^[A-Za-z0-9_-]{1,32}$/` before it can reach a URL (an id that does not look
like one is treated as "nothing named", and the segment is percent-encoded as well), and the tree menu's
"unprotect subtree" no longer enters the set-a-password flow when no password is set - it says one
sentence instead, because that flow can only protect and would have done the opposite of the tap. Most
of the +3 837 B is that sentence: a new key in `en` and `cn` (`protected_session.nothing_to_unprotect`)
that the build fills into all 40 packed catalogues from `en`, plus the shape check and the branch.

The same pass moved it once more when the device showed a second defect (T-03): by +30 B, from
`3062 / 120980499` to `3062 / 120980529`, `packed-files` unchanged. On a phone the note menu is
`z-index: 3000 !important` (`stylesheets/menus.css:213`) and it stays up behind whatever it opened, so
the "password not set" dialog - drawn at Bootstrap's default - was rendered underneath the menu and the
tap looked like nothing happened. `widgets/dialogs/password_not_set.tsx` now passes `zIndex` to
`Modal` (`ABOVE_MOBILE_MENU_Z_INDEX`, one above the menu), and the set-password dialog's own overlay
sits one above that. The menu's value is untouched; +30 B is those two numbers reaching the bundle.

The same pass moved it once more for the two dialogs the note menu opens when a password IS already set
(T-04): by +179 B, from `3062 / 120980529` to `3062 / 120980708`, `packed-files` unchanged. The fix is
the same number that T-03 brought in: `widgets/dialogs/protected_session_password.tsx` (the
"protected session" prompt that "protect note" opens through `protected_session.ts:40-47`) and
`widgets/dialogs/protect_subtree.tsx` (what "protect subtree" opens) now pass `zIndex` =
`ABOVE_MOBILE_MENU_Z_INDEX` to `Modal` as well - at the default they were drawn under the phone's note
menu (`z-index: 3000 !important`) exactly as the other dialog was. No menu level moved, and no other
dialog was touched; the +179 B is those two props in two chunks.

The 2026-12-14 `backup-save-location` T-01 pass moved it by +269 B, from `3062 / 120980708` to
`3062 / 120980977`, with the file count unchanged. The source behind it is `harmony/download-status.ts`:
the backup banner now tells a cancelled save from a failed one and shows the host's named failure
detail, so the packed client bundle carries those extra bytes. The host's ArkTS
`DownloadDelegate.ets` - the system save picker and the copy to the chosen URI - compiles into the
HAP's bytecode and does not move `rawfile/standalone/`, so the pair above is the page-side half alone.
