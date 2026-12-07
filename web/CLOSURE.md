# `web/` — the closure this build is made of

`web/` is our own copy of the upstream source the HarmonyOS bundle is built from: fetched once from
`TriliumNext/Trilium@v0.108.0` (T-01) and vendored here as committed source, so a checkout builds
without a download and a reviewer diffs our source instead of a tarball. `upstream.json` names this
directory and `build-standalone.mjs` reads the same value, so the tree the checks read, the tree the
build reads and the tree a review diffs are one thing.

## The packed baseline: what this tree puts in the bundle

`compatibility/dist-manifest.sha256` is the record of what a build of this tree packs. The two numbers
that move when `web/` moves are, today:

    packed-files 3061
    packed-bytes 120962199

**They are comparable with nothing but this checkout's own manifest.** The overlay layer was deleted in
T-10a and its 22 files no longer exist, so every earlier figure counts files this tree does not have:
`3087 / 121283153` and `3086 / 121283336` — the pair measured before and after T-12 — both included the
layer, and neither is a target to get back to. What moved between them and the numbers above is not a
property of our source: it is those 22 files leaving, plus every later source change (this pair is 1 769 B
below the `120940949` pack and 798 B below `120939978`). The 2026-12-05 `tree-desktop-parity` T-01 pass
moved it by 415 B: the tree stylesheet lost the depth rail's gradient and gained the selected row's inset
box. T-02 moved it by 166 B: the tree's surface moved from its rows up to the sidebar pane, so the rows
rule lost the card's four declarations and gained the 18 vp leading inset. T-02's pane selector then took
its second id (`#mobile-rest-container > #mobile-sidebar-wrapper`, ADR 0007) and moved the pack once more,
by 23 B: the rule that paints the pane never won the cascade without it, and only the device frame said so.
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

| directory | files | bytes | why it is here |
|---|---:|---:|---|
| `apps/client` | 2 165 | 28.2 MB | the client the bundle renders |
| `apps/standalone` | 222 | 1.5 MB | the standalone shell and its `vite.config.mts`, which our build imports |
| `apps/server` | 1 061 | 10.0 MB | the root `package.json` declares `@triliumnext/server: workspace:*`; with `--frozen-lockfile` either the package exists or the lockfile has to be regenerated, and the lockfile is a pin |
| `apps/web-clipper` | 48 | 0.9 MB | the root `prepare` script runs `--filter web-clipper postinstall` |
| `apps/desktop/electron-forge/app-icon` | 25 | 0.8 MB | **only this subtree of `apps/desktop`**: `build-icons.mjs` derives the app icon from `app-icon/png/1024x1024.png`, and the store-ready icon cases check that derivation |
| `packages/*` (10 packages) | 3 268 | 40.7 MB | `ckeditor5`, `codemirror`, `commons`, `highlightjs`, `pdfjs-viewer`, `share-theme`, `splitjs`, `trilium-backup-container`, `trilium-core`, `turndown-plugin-gfm` — the workspace closure of the two apps above |
| `docs/User Guide` | 501 | 22.8 MB | upstream's `trilium-copy-help-assets` plugin copies it into the bundle (`vite.config.mts`: `HELP_ASSETS_SOURCE`), so the in-app help ships with its pictures |
| `contributors.json` | 1 | 1.2 KB | `apps/client/src/widgets/dialogs/about.tsx` imports it five levels up |
| `patches/` | 5 | 0.9 MB | `pnpm-workspace.yaml` names them in `patchedDependencies`; a frozen install verifies them |
| `scripts/` | 57 | 0.4 MB | the build-side scripts the root `package.json` names |
| 13 root files | 13 | 0.9 MB | `package.json`, `pnpm-lock.yaml` (the pin), `pnpm-workspace.yaml`, `.npmrc`, `.nvmrc`, `tsconfig*.json`, `vitest.config.ts`, `.gitignore`, `.gitattributes`, `.editorconfig`, `README.md`, `LICENSE` |
| **total** | **7 357** | **~106.9 MB** | |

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
