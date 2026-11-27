# Trilium Harmony

**Trilium 笔记** is a HarmonyOS app that runs the
[Trilium](https://github.com/zadam/trilium) 0.107.0 standalone web build inside an
ArkWeb view and adapts the phone experience for touch. That is the app's name in
**every** system language — one name, not a per-language pair. Where this file
names `Trilium` on its own it means upstream's project, never this app. The
upstream tree lives in `Trilium-0.107.0/` and is **never edited**: every change
lives in `compatibility/` and is applied in memory at build time.

## What it changes on the phone

- The phone tree screen is one expandable tree, not one column per level: it
  starts at `root` (or the hoisted root), indents 16 vp per level with rows
  48 vp high (up to five levels; deeper rows show a `⋯` instead of indenting
  further), opens a note on a row tap and expands in place from a 44 vp handle
  at the start of the row.
- The system back key folds the most recent expansion; at the root it falls
  through to the system (the app goes to the background, it does not exit).
- Each tab remembers which rows were open and where it was scrolled; a note
  cloned into two parents shows as two rows, one under each; a note marked
  `#subtreeHidden` does not show its children.
- The sync state is a 44 vp glyph at the right end of the search row when
  everything is fine, and one inline icon-plus-word row on each screen while a
  sync runs or after it fails; tapping it opens the same panel with the last
  success time and retry.
- A picture comes from the editor's own attach menu: its *Camera* row opens the system camera and its *Image* row the system photo album. The toolbar island holds no picture button, and nothing floats over the tree.
- The bottom bar has five entries: back, forward, note map, tabs, menu.
- The sync path carries one answer in 4 MiB frames, so a large answer no
  longer hits the old 8 MB ceiling. On the emulator, answers of 12.4 MB, 60 MB
  (JSON and raw) and a 500 MB library in 63 responses were all carried with no
  size error, and a 12.4 MB answer also completed a sync against a real
  server. The platform's own response limit is 100 MB; nothing at that size
  was exercised.
- Changing the sync server in settings takes effect in the same session; the
  app no longer needs a restart (or a data wipe) to switch servers.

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
- **pnpm 12.18.0**, the version upstream's `packageManager` pins
  (`compatibility/build/upstream.json` refuses any other: a different pnpm
  resolves the lockfile differently). It is what a first build installs the
  upstream dependencies with, so it has to be findable by name.
- **A first build does its own first-time work, and that work needs the
  network.** With no upstream tree on disk the command downloads upstream's
  source archive (59.1 MB) and checks five pinned hashes; with no `node_modules`
  in that tree it then runs `pnpm install --frozen-lockfile` there, once.
  `github.com` does not answer from this machine and the URL used is
  `codeload.github.com`, which does (`qa/gaps.md` G28): budget **4 minutes** for
  the first build on this link. Once the source and its dependencies are in
  place a build installs nothing and does not touch the network — and a
  `--skip-bundle` build does neither.
- **`hdc`**, from the SDK's toolchains, for the device steps, and a device or the
  emulator whose app has already been through its first-run wizard — see
  *Run the device test* below.

## Build

```sh
node compatibility/build/build-hap.mjs
```

That is the whole build: it resolves the toolchain, takes the upstream source if
this checkout has none, installs the upstream dependencies if that tree has none
(`pnpm install --frozen-lockfile`, once), packs the bundle, runs hvigor, and then
prints the HAP, `packed-files`, `packed-bytes` and the manifest's sha256 (lower
case — the number two rebuilds are compared on, ADR 0006). `--skip-bundle`
reuses the bundle already in `entry/src/main/resources/rawfile/standalone/` and
runs hvigor only: no source, no install, no bundle. That is what an edit on the
HarmonyOS side needs.

The standalone bundle lands in `entry/src/main/resources/rawfile/standalone/`
and is pinned by `compatibility/dist-manifest.sha256`; check the files on disk
against it with:

```sh
node compatibility/build/verify-dist-manifest.mjs
```

`compatibility/build/upstream.json` holds the anchors that patch the upstream
source in memory. Every find must hit exactly once or the build fails; the trees
in `Trilium-0.107.0/` stay byte-identical. How an anchor is added, and what each
build failure means, is in [`compatibility/README.md`](compatibility/README.md).

## Build the release package

The package AppGallery receives is a second, single command:
`node compatibility/build/build-app.mjs`. It refreshes the page bundle, then runs
`hvigorw assembleApp -p product=default -p buildMode=release --no-daemon` with the
toolchain environment assembled inside the command.

It closes with three lines you can copy out of a long log: the package, the signed
HAP that run left in the output directory, and the package's lower-case sha256.
The package is the one **this run** wrote — a `.app` an earlier build left behind
is never reported as this build's. The artifact is
`build/outputs/default/Trilium_Harmony_web-default-signed.app`, and the HAP it
wraps is `entry/build/default/outputs/default/entry-default-signed.hap`.

- **On a clean checkout, one command comes first.** `build-app.mjs` does not take
  the upstream source and does not run `pnpm install`: that bookkeeping stayed in
  `build-hap.mjs`. With no `node_modules` under `Trilium-0.107.0/Trilium-0.107.0`,
  run `node compatibility/build/build-hap.mjs` once, and only then
  `node compatibility/build/build-app.mjs`. Do not copy those two steps into the
  release command: a checkout that has neither fails at the bundle step and says
  so.
- **The `.app` cannot be sideloaded.** It is the upload format, not an install
  format: `hdc install` refuses it with `code:9568320` ("no signature file"). What
  a phone installs is the signed HAP that run left in that directory — the same
  build, though nothing binds the two files by digest (`qa/gaps.md` G77).
- **The material this repository carries for the submission is in `docs/store/`**:
  the listing copy (`listing.md`), the screenshot list and the three shots it
  names (`screenshots.md`, `screenshots/`), the release signing manual
  (`signing.md`), the AGPL source offer (`source-offer.md`), the privacy policy
  (`privacy-policy.html`), and the checklist that puts them in order
  (`submission-checklist.md`). That checklist also carries four items nobody but
  the owner can tick — the AGPL source address, the name-availability check, the
  release certificate, and a public address for the privacy policy. Those four are
  not files in this repository.

## Install on a device

```sh
hdc install -r entry/build/default/outputs/default/entry-default-signed.hap
```

That is the signed HAP a release build leaves beside the `.app`
(`build-app: HAP …`). It is not the file that is uploaded, nothing binds the two
by digest (`qa/gaps.md` G77), and a phone never installs the `.app` itself.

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

## Tests

The default suite — every `qa/**/*.test.mjs`, no build, no device:

```sh
powershell -NoProfile -ExecutionPolicy Bypass -File qa/run-all.ps1
```

Upstream's own client suite (the repository root has no `package.json`):

```sh
cd Trilium-0.107.0/Trilium-0.107.0
pnpm --filter client test
pnpm typecheck
```

Six upstream client cases fail on this machine for reasons that have nothing to
do with this repository (`qa/gaps.md` G7). Build once before running the default
suite: `node compatibility/build/build-hap.mjs`. Some cases read the build output
and are red on a checkout that has never been built (`qa/M0/case-01`, and the pack
and manifest cases listed in `qa/gaps.md` G31).

On a built checkout the default suite is green, with one exception that is neither a
build nor a product problem: `qa/T-32/m5-regression.test.mjs` reads the previous
job's `docs/evidence/M5/` — its sealed M5 regression record — which is not in this
repository (`qa/gaps.md` G24 and G43; the M0 job's PRD records this case as its one
known red, as C-3). Where that docs home is absent the case is
red for the missing evidence and prints every path it tried; where it is present,
the three snapshot numbers it quotes (`manifest-files`, `bundle-files-actual`,
`manifest-sha256`) are recorded and printed, never compared with today's build — a
manifest summary is one build's snapshot (G24).

## Evidence

Device evidence is committed **in this repository**, under `docs/evidence/M0/`:

- `measure.json` — the readings, their verdicts against the token table, and the
  manifest the bundle was built from;
- `measure-raw.txt` — the device-log lines behind those readings, filtered to a
  closed whitelist (diagnostic lines stay out);
- `device-test.json` — the `aa test` runs, and what the artifact scan found
  inside the HAP;
- `rebuild.txt` — two builds, back to back, so a reader can compare the manifest
  digests.

Every one of them except `measure-raw.txt` opens with a header carrying the
`command` that produced it, the time (`at`) and the `git` commit
(`measure.json` also records the manifest it was measured against);
`measure-raw.txt` is the filtered lines alone, with no header. A case that needs
evidence turns **red** when a file is missing and prints every path it tried; it
never skips, because "no evidence" and "the evidence says it is wrong" have to
look different.

## Layout

- `compatibility/` — the overlay: anchors (`build/upstream.json`), hooks
  (`build/hooks/`), the CSS/JS injected into the page (`overlay/standalone/`),
  the token table (`spec/tokens.json`), and the build and measure commands
  (`build/`, `measure/`).
- `entry/` — the HarmonyOS entry module (ArkTS host, web bridge).
- `entry/src/ohosTest/` — the device test module (`aa test` runs it).
- `qa/` — the QA cases and `run-all.ps1`; `qa/gaps.md` lists what the crew could
  not verify and why.
- `docs/evidence/M0/` — the device evidence described above.
- `docs/store/` — the AppGallery material: listing copy, screenshot list, signing
  manual, the AGPL source offer, the privacy policy and the submission
  checklist. `privacy-policy.html` is generated from the page's own text by
  `node compatibility/build/build-store-docs.mjs`.
- `Trilium-0.107.0/` — the unmodified upstream source, used only as the build
  input.

## Licence

This app is a **modified build of Trilium 0.107.0**, from the TriliumNext
project, whose source tree is `AGPL-3.0-or-later`. Upstream's code sits in
`Trilium-0.107.0/` and is never edited: the page changes are applied in memory at
build time, and everything this app adds lives in `compatibility/` and in the
HarmonyOS module `entry/`.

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
