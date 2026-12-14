# `web/` — how to move it to a newer upstream tag

`web/` is the upstream closure this bundle is built from (see `CLOSURE.md`), and it is our own copy of it:
our source lives in `web/apps/client/src/harmony/` and in `MobileNoteNavigator.tsx`, it is committed as
source, and there is no patch log and no overlay. Moving the tree to a newer `TriliumNext/Trilium` tag is
therefore a **hand comparison and a hand merge**: fetch the tag's archive, check it against the closure,
lay the closure out beside `web/`, measure the delta, and merge it by hand.

**The tool that used to do it is retired.** `compatibility/build/sync-vendor.mjs` downloaded a tag,
unpacked it, copied the closure into `vendor/<tag>/` and printed how that tree compared with `web/`. It was
retired because it rewrote `web/` wholesale, and `web/` is now the one place our own edits live
(`docs/jobs/back-gesture/decisions/crd/0003-retire-sync-vendor.md`). Its four guards went with it, and so
did the five-class comparison the conflict surface used to be read from; step 2 says where each of them now
has to be a line in your own procedure.

The five steps below are the gates in `docs/jobs/fork-web-client/design/closed-loop-plan-2026-12-01.md`
§3.5, in the order they run, with that plan's second and third step — "lay the tag down with the tool" and
"merge the tree the tool produced" — collapsed into one hand step, because the tree the merge consumed was
the tool's product. **S6 is only done when all five pass on a tag strictly newer than the one
`compatibility/build/upstream.json` names.** When upstream has no such tag there is no drill to run any
more — the drill was a mode of the retired tool — so S6 stays open, and nothing in this file closes it.

Two preconditions, from plan §7.2, apply to steps 3 and 5 and not to the others: Node 24 (the major
version `web/.nvmrc` names) and pnpm 12.22.0 (`web/package.json#packageManager`). `build-hap.mjs` checks
both and stops before it builds anything; do not work around them by editing the pins.

## 1. Find the tag, and decide whether this is an upgrade at all

```sh
git ls-remote --tags https://github.com/TriliumNext/Trilium.git
node -e "console.log(require('./compatibility/build/upstream.json').upstream.tag)"
```

The tag you take has to be **strictly newer** than the second line. A downgrade has a different conflict
shape and would mislead the next upgrade, and laying the tag we already vendor down again changes nothing
while looking like work. **Nothing enforces that rule for you now**: the retired tool refused both cases by
itself. The judgement is yours, and step 2 is where a wrong one shows.

**If it fails:** no network is not a reason to guess — the tag list is also on the repository's releases
page, and step 2 takes a tarball that a machine with network carried over. If the newest tag is the
vendored one, stop here, write that down, and leave S6 open: there is no drill left, and calling an
exercise an upgrade is the one thing this file has always refused to do.

## 2. Take the archive, check it against the closure, and merge the delta by hand

Run these from a scratch directory **outside** the checkout. Nothing under `vendor/` is committed, and an
untracked upstream tree inside the working copy is residue the commit gate refuses (`qa/T-07/case-33`).
`<checkout>` below is this repository's working copy.

```sh
curl -L -o trilium-vX.Y.Z.tar.gz https://codeload.github.com/TriliumNext/Trilium/tar.gz/refs/tags/vX.Y.Z
tar -xzf trilium-vX.Y.Z.tar.gz          # produces one directory, Trilium-X.Y.Z/
mkdir -p vendor/vX.Y.Z
# copy the paths CLOSURE.md names out of Trilium-X.Y.Z/ into vendor/vX.Y.Z/, then compare one path:
git --no-pager diff --no-index --stat Trilium-X.Y.Z/apps/client "<checkout>/web/apps/client"
```

**Before you copy anything, check the archive against `CLOSURE.md` entry by entry: its 11 table rows (ten
directories and `contributors.json`) and its 13 root files all have to be in `Trilium-X.Y.Z/`.** That check
used to be the tool's, and it is the one whose loss costs the most: an archive short of an entry is either
not the tag it says it is or not the closure we build from, and a person who copies out of it without
looking commits a tree with a hole in it that still looks like a tree.

**Four guards left with the tool.** Each one is now a line in your own procedure:

- **No member check.** The tool refused an archive member that would unpack outside the directory it was
  unpacked into — a `..` segment, an absolute path, or a name holding a backslash (a path separator to
  Windows `tar`) — before it unpacked anything. `tar -xzf` checks none of that: unpack into a scratch
  directory, never into `web/`, and list the archive with `tar -tzf` first when it did not come straight
  from the tag URL.
- **No redirect refusal.** The tool required the archive to arrive over https with no hop but its own
  (`redirect: 'error'`), because a redirect can drop the download to `http`. `curl -L` follows a redirect
  wherever it goes: drop the `-L` if you would rather see the 302, and do not commit a tree that arrived
  that way without saying so.
- **No listing of what the archive lacks.** The tool compared the archive against the closure and exited
  **2**, naming every missing entry, before anything was written. Nothing does that now; the hand check
  above is what replaced it.
- **No `edited by us` list.** The tool printed five classes — `same`, `edited by us`, `ours only`,
  `neither upstream's nor ours`, `not taken`. `git diff --no-index` answers one of them: how a path of the
  archive differs from ours. It cannot tell an upstream change from our own edit, it knows nothing about
  the closure, and it cannot see a file of ours that the archive has no counterpart for at all (that last
  class is where the two `.s6bak` backups sat, and the `v0.108.1` round deleted them: no *loose* file of ours
  is left outside upstream's tree. Our own source files do sit outside it — by construction, not as this
  class; the paragraph below names them). Read the diff file by file and decide each hunk yourself.

**Then merge by hand.** For every path the diff names, read upstream's version and ours and write the
merged file into `web/`: take upstream's version when our edit was a workaround upstream has since fixed,
keep ours when it is our own feature, take both when they are about different things. This is the one part
of an upgrade that a machine cannot do, which is why there is no command for it below.

`web/apps/client/src/harmony/`, `web/CLOSURE.md`, `web/UPGRADING.md` and `web/tsconfig.typecheck.json`
exist in our tree and nowhere upstream: they are ours by construction, a hand merge never touches them, and
a diff that claims otherwise means **abort and investigate** — the archive is not the tag it says it is.

**If it fails:** `curl` exiting 6/35/60 is the network, not the tag — see step 1. `tar: Not found in
archive`, or an unpack that does not produce exactly one `Trilium-X.Y.Z/`, means the tarball is not that
tag's source archive: get it again from the tag URL rather than unpacking it by hand. A member name holding
a backslash or a `..` segment means the archive is not a source tarball at all — do not unpack it. And if a
closure entry is missing, stop before copying: the tree you would commit has a hole in it, and no merge
reports that hole as a conflict.

## 3. Typecheck

```sh
node compatibility/build/typecheck.mjs
```

It prints the diagnostics it allows (the pinned baseline in `compatibility/build/typecheck-baseline.txt`)
and exits non-zero for anything new.

**If it fails:** a new error is either our source disagreeing with an upstream type that moved (fix our
file) or an upstream error the baseline does not carry (record it in the baseline only if it is upstream's
own and reproduces on a clean checkout of the tag). Do not widen the baseline to make a failure disappear.

## 4. The full suite, and the known-red ledger

The build has to have run at least once before this (step 5), or the cases that read the packed bundle are
red for a reason that has nothing to do with the upgrade.

```sh
powershell -NoProfile -ExecutionPolicy Bypass -File qa/run-all.ps1 *> .dsh-crew/run-all-upgrade.txt
node qa/fork-web-client/red-diff.mjs .dsh-crew/run-all-upgrade.txt
```

`red-diff` compares the run against `qa/fork-web-client/red-baseline.json` and prints one line per
movement. `new` is a red the ledger does not carry, and the ledger may grow only by editing the JSON and
saying so in the report. `fixed` is a red that healed, and its entry is deleted in the same commit. `same`
is the clean answer, and it exits 0.

**If it fails:** `new` means the upgrade broke something — fix it, or edit the ledger with a sentence
saying which entry is new and who owns it. `fixed` means the ledger is behind the tree: delete those
entries in the same commit. A suite with a non-zero exit and no failing case ran no assertion at all; that
is its own entry class, and it cannot be called green.

## 5. Build, record the new baseline, and run the seven integration checks

```sh
node compatibility/build/build-hap.mjs
node compatibility/build/verify-dist-manifest.mjs --quick
```

Move `compatibility/build/upstream.json`'s `upstream.version`, `upstream.tag` and the two `toolchain`
numbers to the new tree **before** the build, so the manifest's header describes the tree it packed.
`build-standalone.mjs` hard-fails when `web/package.json`'s `version` is not `upstream.version`, or when
`upstream.tag` is not `v<version>` — and with no tool comparing the tree against a tag any more, that
failure is the only thing in this repository that notices the tree moved at all.

The build prints the HAP path, `packed-files`, `packed-bytes` and the manifest's sha256; the new baseline
is recorded in two places — the header of `compatibility/dist-manifest.sha256` (`:14-15`, written by the
build) and `web/CLOSURE.md` (written by hand, same digits) — and `qa/fork-web-client/T-13/case-02`
compares them.

Then CRD 0001 §3's seven cross-version checks against the target server — sign-in, pull, push, conflict,
offline, attachment download, search — and their evidence goes into
`docs/jobs/fork-web-client/evidence/upgrade-<tag>.md` together with the conflict table from step 2.

**If it fails:** `build-hap.mjs` stops before building when the toolchain is not Node 24 / pnpm 12.22.0
(plan §7.2) — fix the environment, never the pins. A `verify-dist-manifest --quick` mismatch after a
successful build means the manifest was not rewritten by this build: rebuild rather than editing the
numbers. If any of the seven checks fails, S6 is not done: the fork builds, but it does not talk to the
server, and that is the one thing the upgrade is for.

## The `v0.108.1` round (2026-12-13)

The first real run of the recipe above after the tool was retired, recorded so the next upgrade knows
what this one met. It is a record of one round, not a promise that the next one has the same shape. The
evidence for this round is this section: there is no separate
`docs/jobs/fork-web-client/evidence/upgrade-<tag>.md` file, because the seven cross-version checks of
step 5 were not run.

**The five steps, in order.** 1) `v0.108.1` was strictly newer than the vendored `v0.108.0`; its release
page and the `v0.108.0...v0.108.1` compare API were read before anything was fetched. 2) The archive was
checked against `CLOSURE.md` entry by entry (11 table rows and 13 root files, all present) and the 59
closure paths that differ from ours were laid out by class: **49 upstream-only changes** taken verbatim
(each one's `git hash-object` equals the tag's blob), **2 new files** —
`apps/server/src/services/sqlite_binding.ts` and its spec — **8 both-changed files** merged by hand (the
table below), and **2 `.s6bak` backups of ours deleted**. 3) The typecheck
(`node compatibility/build/typecheck.mjs`) printed the one known baseline error and no new one. 4) The
suite ran: `bash qa/run-all.sh` on the tree at HEAD `095a6cc` printed `run-all: 432 suite(s), 2705 case(s)
passed, 98 case(s) failed, 44 suite(s) with a non-zero exit`. `node qa/fork-web-client/red-diff.mjs` ran
too and printed `new 113 / fixed 0 / same 0`, exit 1 — its ledger
`qa/fork-web-client/red-baseline.json` describes another job's tree and its `cases` list is empty, so all
113 are this tree's existing failures and none of them has been classified yet. Only the Windows command
`powershell … qa/run-all.ps1` was `not run — environment`. The affected specs were also run directly with
the `vitest` the tree already carries, on Node 26.15.0 rather than the pinned 24.22.3 (a deviation,
recorded here rather than hidden). 5) The HAP build and the seven cross-version checks were
**not run** here either (`not run — environment`: no HarmonyOS SDK, no device). The bundle and the
manifest half of this step — `dist-manifest.sha256` and `web/CLOSURE.md` — is the same job's `T-02`,
built with the pinned toolchain in `.dsh-crew/toolchain/`.

**The eight both-changed files, and what each one got.** The rule was the same for all of them: upstream's
fix and our own feature both stay.

| File | What upstream changed | What we kept | How the two were merged |
| --- | --- | --- | --- |
| `packages/trilium-core/src/services/sync_update.ts` | `isStubOfLocalBlob()` and its guard in `updateNormalEntity` | `PullContext`, `updateEntities(..., maxIdAtPullStart?)`, `keepReplacedVersion` | the guard sits before `preProcessContent` and before `keepReplacedVersion`, so a copy is kept only when a version really was replaced |
| `packages/trilium-core/src/services/sync.ts` | `EMPTY_BLOB_ID`, `getSyncStubIds()`, stubs filtered out before a push | the `maxIdAtPullStart` snapshot and `setLastSyncedPush(..., markPushedAt)` | the push filter keeps our own instance's changes and drops only stub blobs (`blobs && stubIds.has(id)`) |
| `packages/trilium-core/src/services/sync_update.spec.ts` | one new case, "keeps the content of a blob that a sync stub of it would replace" | our 20 sync cases and their helpers | the new case sits where upstream has it, with its helper's signature widened |
| `packages/trilium-core/src/services/sync.spec.ts` | `onTestFinished` import and "never pushes a sync stub…" | our 57 sync cases | the new case sits after the previous one and before the comment that describes its own case |
| `apps/client/src/widgets/mobile_widgets/MobileNoteNavigator.tsx` | the `+` button passes the parent note's `isProtected` | the whole file is our own mobile-tree rewrite | only those three lines were transplanted |
| `apps/client/src/widgets/mobile_widgets/MobileNoteNavigator.spec.tsx` | the `CurrentNoteActions` case | our spec | the case was added; upstream's `BookmarkList` cases were **not** brought in, because this fork's mobile tree has no `BookmarkList` (CRD 0002, `keep-our-mobile-tree`) |
| `apps/client/src/widgets/mobile_widgets/mobile_detail_menu.tsx` | "Insert child note" passes `isProtected` | our removal of `leadingViewActions` | only upstream's three lines; our removal stays |
| `apps/client/src/translations/en/translation.json` | one new key, `revisions.diff_too_large` | our `revisions.source_description_conflict` and `mobile_note_navigator.no_bookmarks` | union of both, no duplicate key |

**What reddened the suite was not this round.** On this machine the specs of the tree already needed
packages `web/node_modules` does not have (`archiver@8`, `yauzl`, `jimp`, `lodash`), Playwright's
Chromium, and an `eslint.config.*` file the tree does not carry. Every package that fails those specs was
already missing before this round — all **seven** changed `package.json` files (the root, `apps/client`,
`apps/server`, `apps/standalone`, `packages/commons`, `packages/pdfjs-viewer` and `packages/trilium-core`)
differ from `v0.108.0` in the `version` line only. Check those four before reading a red run in step 4 as
this upgrade's fault.
