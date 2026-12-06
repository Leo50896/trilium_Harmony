# Trilium Harmony

**Trilium 笔记** is a HarmonyOS app that runs the
[Trilium](https://github.com/zadam/trilium) 0.108.0 standalone web build inside an
ArkWeb view and adapts the phone experience for touch. That is the app's name in
**every** system language — one name, not a per-language pair. Where this file
names `Trilium` on its own it means upstream's project, never this app. The
upstream tree is vendored in `web/` and is **never edited**: our page changes are
source modules of their own in `web/apps/client/src/harmony/`, nothing in
`compatibility/` patches them in at build time.

## What it changes on the phone

- The phone tree screen is one expandable tree, not one column per level: it
  starts at `root`, or at the hoisted note — *Hoist note* in a tree row's own
  menu (long press) makes that note the tree's root — and indents 10 vp per
  level with rows 48 vp high (a vp is the phone's density-independent pixel: in
  this shell 1 CSS px is 1 vp). Its indent ladder runs to level 19 - twenty
  steps - because that is where a title still keeps one character and its
  ellipsis; a row deeper than that shares the twentieth step instead of growing
  a twenty-first, and no placeholder mark stands in for anything deeper. A row
  tap opens the note, and the 44 vp handle at the start of the row expands it in
  place.
- Nothing is painted down a level's leading edge: the desktop draws no guide
  lines between levels, and neither does this screen. The open note is the
  desktop's own inset box - a filled, rounded box set in from every edge of the
  row, with the selected text colour above it - and a press is the desktop's
  hover colour (`--order-hover`) across the whole row. The selected row's title
  keeps the weight of every other row: the box and the brighter text are what
  say "you are here".
- Bookmarks live in the bottom bar now: the bookmarks key sits right of the
  calendar and opens a sheet above the bar instead of a note; tapping a bookmark
  opens that note and tapping the space around the sheet closes it. When the
  bookmark list is really empty that sheet says so in one quiet line; while the
  bookmarks note itself has not arrived yet, the line is not drawn at all, so
  the sheet never claims "no bookmarks" before it knows. The tree screen has no
  bookmarks card any more.
- The bottom bar's sync entry keeps the icon its own `SyncStatus` widget gives
  it (`bx-wifi` when connected, `bx-wifi-off` when disconnected, a spinner
  while a sync runs); the other four action entries keep their plain icons, and the
  new bookmarks key draws the widget's own `bx bx-bookmark`.
- The system back key goes back instead of collapsing the tree: on a note it
  returns to the note that opened it, one step at a time, and from the first of
  those to the tree; on the tree of a hoisted note it leaves the hoist and stays
  on the tree, whose root becomes the main tree; on the main tree it answers
  "this is the root", so the app goes to the background without exiting - and
  without touching the tree's expansion. A menu or a dialog that is open closes
  first.
- Printing a note is one row in that note's own menu, and the app draws no
  preview of its own: the note goes straight to the system print panel, whose
  own "save as PDF" is the export. While the panel is being prepared a small
  card sits over the note; when the panel closes the reader is on the same note
  at the same scroll position, and no print document was ever on screen. A PDF
  note reaches the same panel from its own file, so a saved PDF keeps the text
  layer the original had. If the panel cannot be raised, the card says so in one
  line and goes away.
- A PDF note opens read-only in the PDF reader the page carries: it renders the
  pages, and you can turn them, zoom and search the document's text. The
  annotation and editing toolbar is not there at all - the viewer starts with
  its annotation editor disabled, so nothing on this screen can write an
  annotation into the file.
- Import takes a file: on a phone the import dialog offers the local file
  source alone, so the third-party sources the desktop dialog lists are not
  drawn there, and the file itself is chosen in the system file picker, whose
  answer is the only thing the page gets.
- Each tab remembers which rows were open and where it was scrolled; a note
  cloned into two parents shows as two rows, one under each; a note marked
  `#subtreeHidden` does not show its children.
- The sync state is a 44 vp glyph at the right end of the search row when
  everything is fine, and one inline icon-plus-word row on each screen while a
  sync runs or after it fails; tapping it opens the same panel with the last
  success time and retry.
- A picture comes from the editor's own attach menu: its *Camera* row opens the system camera and its *Image* row the system photo album. The toolbar island holds no picture button, and nothing floats over the tree.
- The bottom bar has six keys: sync status, note map, search, calendar and
  bookmarks, then the hamburger menu.
- The sync path carries one answer in 4 MiB frames, so a large answer no
  longer hits the old 8 MB ceiling. On the emulator, answers of 12.4 MB, 60 MB
  (JSON and raw) and a 500 MB library in 63 responses were all carried with no
  size error, and a 12.4 MB answer also completed a sync against a real
  server. The platform's own response limit is 100 MB; nothing at that size
  was exercised.
- Changing the sync server in settings takes effect in the same session; the
  app no longer needs a restart (or a data wipe) to switch servers.
- Text you have typed but not yet saved is safe to leave unsaved: when the app
  goes to the background, that buffer is stored as a draft version of the note
  first, so killing the app from the task list does not lose it. It shows up in
  that note's version history, syncs like any other version, and nothing pops up
  while you leave. (It is written only when the page still holds unsaved text;
  the app has saved it a second later, and then there is nothing to keep.)
- When a sync is about to replace a note this device changed and had not pushed
  yet, the version being replaced is kept as a revision of that note before the
  newer one lands - so the text that lost is still in that note's history, on
  every device. One exception: if the arriving change is the one that *protects*
  the note, no copy is kept, because a copy written at that moment would hold
  the text in the clear and nothing would ever encrypt it afterwards.
- On this phone, a body or an attachment above 20 MiB is not pulled in full by
  sync: the note shows an "open on the server" placeholder instead. That is the
  app's own mobile limit; this build now applies it too, where before the phone
  was mistaken for a desktop and pulled everything.
- The pending depth is readable: `GET /api/sync/pending` answers how many local
  changes are waiting to be pushed and when the last push really went through.
  That timestamp is `null` until a push has succeeded, so "nothing has been
  pushed yet" cannot read as "everything is pushed".

## Requirements

- **DevEco Studio with the HarmonyOS SDK.** The build finds it by itself:
  `compatibility/build/toolchain.mjs` reads `DEVECO_SDK_HOME`, then a `hvigorw`
  on `PATH`, then the DevEco install path this machine is known to use — and
  says so, in its output, when it falls back to that last one. You set none of
  this up yourself: no variable to export, no tool to add to a search path. The
  build command assembles `DEVECO_SDK_HOME`, `PATH` and `JAVA_HOME` for hvigor
  itself. What it uses is DevEco's own Node 24.14.1, its JBR, and
  `<DevEco>/tools/hvigor/bin/hvigorw`.
- **Any Node on `PATH` to start the commands.** This machine's is newer than 24
  and that is fine: the command itself runs on it, and every build step runs on
  DevEco's Node.
- **pnpm 12.22.0**, the version upstream's `packageManager` pins
  (`compatibility/build/upstream.json` refuses any other: a different pnpm
  resolves the lockfile differently). It is what a first build installs the
  upstream dependencies with, so it has to be findable by name.
- **The upstream source comes with the repository; what a first build fetches
  is the dependencies, once.** `web/` is committed, so nothing downloads it — a
  checkout that lacks it is incomplete, and the build says so instead of
  fetching. With no `node_modules` in that tree the build runs
  `pnpm install --frozen-lockfile` there, once, and that install is the only
  step of a build that reaches the network. Once the dependencies are in place
  a build installs nothing — and a `--skip-bundle` build skips the install too.
- **`hdc`**, from the SDK's toolchains, for the device steps, and a device or the
  emulator whose app has already been through its first-run wizard — see
  *Run the device test* below.

## Build

```sh
node compatibility/build/build-hap.mjs
```

That is the whole build: it resolves the toolchain, checks that the vendored
upstream source is there, installs the upstream dependencies if that tree has
none (`pnpm install --frozen-lockfile`, once), packs the bundle, runs hvigor,
and then prints the HAP, `packed-files`, `packed-bytes` and the manifest's
sha256 (lower case — the number two rebuilds are compared on, ADR 0006).
`--skip-bundle` reuses the bundle already in
`entry/src/main/resources/rawfile/standalone/` and runs hvigor only: no source
check, no install, no bundle. That is what an edit on the HarmonyOS side needs.

The standalone bundle lands in `entry/src/main/resources/rawfile/standalone/`
and is pinned by `compatibility/dist-manifest.sha256`; check the files on disk
against it with:

```sh
node compatibility/build/verify-dist-manifest.mjs
```

`compatibility/build/upstream.json` pins the upstream version and the five files
the build reads, and the manifest records their sha256. There is no patch table:
upstream's tree in `web/` is never edited, and what this build adds is source of
its own in `web/apps/client/src/harmony/`. What each build failure means is in
[`compatibility/README.md`](compatibility/README.md).

## Build the release package

The package AppGallery receives is a second, single command:
`node compatibility/build/build-app.mjs`. It refreshes the page bundle, then runs
`hvigorw assembleApp -p product=release -p buildMode=release --no-daemon` with the
toolchain environment assembled inside the command.

It closes with three lines you can copy out of a long log: the package, the signed
HAP that run left in the output directory, and the package's lower-case sha256.
The package is the one **this run** wrote — a `.app` an earlier build left behind
is never reported as this build's. The artifact is
`build/outputs/release/Trilium_Harmony_web-release-signed.app`, and the HAP it
wraps is `entry/build/release/outputs/default/entry-default-signed.hap`.

- **On a clean checkout, one command comes first.** `build-app.mjs` does not take
  the upstream source and does not run `pnpm install`: that bookkeeping stayed in
  `build-hap.mjs`. With no `node_modules` under `web/`,
  run `node compatibility/build/build-hap.mjs` once, and only then
  `node compatibility/build/build-app.mjs`. Do not copy those two steps into the
  release command: a checkout that has neither fails at the bundle step and says
  so.
- **The `.app` cannot be sideloaded.** It is the upload format, not an install
  format: `hdc install` refuses it with `code:9568320` ("no signature file"). What
  a phone installs is `entry/build/default/outputs/default/entry-default-signed.hap` —
  the debug build `node compatibility/build/build-hap.mjs` writes; it is not the
  same build as the package, and nothing binds the two files by digest.
- **The material this repository carries for the submission is in `docs/store/`**:
  the pricing model (`pricing.md`), the listing copy (`listing.md`), the
  screenshot list and the three shots it names (`screenshots.md`,
  `screenshots/`), the release signing manual (`signing.md`), the AGPL source
  offer (`source-offer.md`), the privacy policy (`privacy-policy.html`), and the
  checklist that puts them in order (`submission-checklist.md`). That checklist
  also carries four items nobody but the owner can tick — the AGPL source
  address, the name-availability check, the release certificate, and a public
  address for the privacy policy. Those four are not files in this repository.

## Install on a device

```sh
hdc install -r entry/build/default/outputs/default/entry-default-signed.hap
```

That is the debug HAP `node compatibility/build/build-hap.mjs` writes — not the
HAP inside the `.app`, and not the file that is uploaded; nothing binds the two
by digest, and a phone never installs the `.app` itself.

`-r` replaces the app in place. Never `hdc uninstall` to get a clean start: an
uninstall takes the app's own data with it — the wizard state and the notes —
and everything measured on the device afterwards is measured against a first-run
screen instead of the tree.

## Run the device test

The test module is `entry/src/ohosTest`; its four assertions are `boot`, `page`,
`overlay` and `safearea`. It runs in **two** commands, and the split is on
purpose:

```sh
hvigorw --mode module -p module=entry@ohosTest -p product=default assembleHap --no-daemon
hdc install -r entry/build/default/outputs/default/entry-default-signed.hap
hdc install -r entry/build/default/outputs/ohosTest/entry-ohosTest-signed.hap
```

```sh
hdc shell aa test -b com.leo50896.triliumnotes -m entry_test -s unittest /ets/testrunner/OpenHarmonyTestRunner -s timeout 15000 -s coverage false
```

- **Before the test, the app must have been through its first-run wizard once
  and be left on the tree screen.** `overlay` measures the tree rows; a fresh
  install sits on the wizard, where there are no rows, so the assertion is red
  for a reason that is not a defect.
- **Install with `-r`, never uninstall.** `-r` keeps the app's data, which is
  exactly the state the test needs.
- **Do not use `onDeviceTest` to call this green.** `hvigorw … onDeviceTest`
  runs `hdc uninstall` before it installs, so every run wipes the app's private
  data including the wizard state — the app returns to the wizard and `overlay`
  can never pass (measured four times before the split). Its output also buries
  the case results. Green means the `aa test` run printed
  `OHOS_REPORT_RESULT: … Failure: 0` and no `ERROR: Error in <case name>` line.
  **The exit code is not the criterion**: `hvigorw` prints `BUILD SUCCESSFUL` on a
  red run.
- The `entry_test` HAP is the one thing a person has to type by hand: it needs
  `-p module=entry@ohosTest`, which `build-hap.mjs` does not build (it builds
  the app HAP). Run that line by its full path —
  `<DevEco>/tools/hvigor/bin/hvigorw --mode module …` — because nothing in this
  repository asks you to add anything to a search path (see Requirements).

## Measure the page on a device

```sh
node compatibility/measure/measure-device.mjs
```

It force-stops the app, starts it, dumps the device log, and judges the
`[MEASURE]` lines against `compatibility/spec/tokens.json`: exit code 0 means
every slot matched the table, 1 means at least one did not (the rows are
printed). `--device <serial>` picks a device and `--write <path>` writes the
evidence file. It needs the app installed and past its first-run wizard, same as
the device test.

Set the device's display mode to **dark** before measuring: the three colour slots
are dark-theme readings (`#cccccc` / `#242424` / `#454545`), so a light-themed
device turns them red. Nothing changes the device's theme for you.

## Layout

- `compatibility/` — the build and the checks around it: the packing pipeline and
  the manifest it writes (`build/`), the token table (`spec/tokens.json`), and the
  device measure command (`measure/`). The page source the bundle is built from is
  `web/`, and our own page-side layer inside it is
  `web/apps/client/src/harmony/` — modules and stylesheets that reach the page
  through the bundle's own module graph, with `boot.ts` as the one place their load
  order is written down. The two older mechanisms are both gone (T-10a): there is
  no patch table and no injected `<script>`/`<link>` tag — what they used to hold
  is source in that layer now.
- `entry/` — the HarmonyOS entry module (ArkTS host, web bridge).
- `entry/src/ohosTest/` — the device test module (`aa test` runs it).
- `docs/store/` — the AppGallery material: listing copy, screenshot list, signing
  manual, the AGPL source offer, the privacy policy and the submission
  checklist. `privacy-policy.html` is generated from the page's own text by
  `node compatibility/build/build-store-docs.mjs`.
- `web/` — the upstream tree, vendored here as committed source (T-01), so a
  checkout builds without downloading anything. It is used only as the build
  input and is never edited.

## Licence

This app is a **modified build of Trilium 0.108.0**, from the TriliumNext
project, whose source tree is `AGPL-3.0-or-later`. Upstream's code is the
unmodified tree in `web/` and is never edited: our page changes are source of
their own in `web/apps/client/src/harmony/`, nothing is patched into upstream at
build time, and the build-and-check machinery lives in `compatibility/` beside
the HarmonyOS module `entry/`.

The app itself is distributed under **`AGPL-3.0`**. Using this build entitles you
to the source of *this* build: the repository plus those changes.
[`docs/store/source-offer.md`](docs/store/source-offer.md) tells you how to obtain
it. The address in that file is the same string the in-app About page shows — one
value, written once, referenced everywhere else. Upstream's own repository is not
that address; it holds the unmodified project.

The third-party packages the bundled pages carry, each with its own licence, are
listed on the About page, which needs no network connection to read.

## Contributing

Read [`CONTRIBUTING.md`](CONTRIBUTING.md) before your first change: four rules —
encoding, line endings, the build, evidence — each one written down with the
incident this repository already paid for, plus the rule that a QA plan is
frozen before the first case is written and the template that plan uses.
