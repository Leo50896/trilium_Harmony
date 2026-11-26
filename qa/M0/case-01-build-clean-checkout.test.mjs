// M0 / C-01 - build-clean-checkout. Milestone-level case (qa/M0).
// Traceability: PRD v4 M0 DoD 1 (a clean checkout reaches an installable HAP from the README alone;
// the home screen is unchanged) and M0 DoD 8's "a newcomer only reads the README"; case C-01 of
// M0-plan, section 4.
//
// What this case proves, in one line: the build every README gives is the ONE command
// `node compatibility/build/build-hap.mjs`, nothing manual sits in front of it, and the sealed
// evidence still counts the same files as the committed manifest.
//
// The other two numbers the evidence records - `packed-bytes` and the manifest's own sha256 - are
// **recorded and never asserted**, because of qa/gaps.md G24: "清单摘要是快照，只记录、不断言". A
// digest is one build's fingerprint. Rebuild the bundle and it moves while nothing about the build
// is wrong, so an equality against it is a red that says only "someone rebuilt" - the case prints
// the sealed and the current value instead of pinning either. The file count is different in kind:
// it is decided by the file set the bundle packs, so the snapshot's number must still be accounted
// for, and it is asserted below - as an arithmetic, because task T-01 (2026-11-25) deleted two
// overlay files after that snapshot was sealed, job page-boot's T-01 (2026-11-25) added one
// (`overlay/95-page-phases.js`, the page-side boot-phase recorder), job store-ready's T-04
// (2026-11-27) pruned four upstream `stylesheets/*.spec.ts` test sources, and job store-ready's T-07
// (2026-11-27) then added the About page's four overlay files (`60-about-meta.js`,
// `60-about-privacy.js`, `61-about.css`, `62-about.js`), so the count moved by minus one:
// 2563 - 2 + 1 - 4 + 4 = 2562.
// `compatibility/build/verify-dist-manifest.mjs` and `qa/T-02b/case-04` keep the separate,
// runnable "manifest <-> bundle" consistency check that G24 asks for.
//
// The end-to-end half of DoD 1 was run for real by the PM, not here - a temporary clone with no
// upstream tree and no node_modules, one `node compatibility/build/build-hap.mjs`, exit 0 after
// 7 minutes 30 seconds, packing 2563 files / 110947174 bytes, manifest sha256 4808f678...61ba.
// Those three numbers are that run's snapshot (G24) and the bundle has been rebuilt since; the run's
// output lives in the PM's report, not in this repository. The parts of it a machine can re-check
// from the checkout are pinned below.
//
// The half only a person can judge, and where to look for it: `hdc install -r <that HAP>` exits 0,
// the cold start stops on the tree screen, and the home screen matches the v0.1.0 home screen side
// by side (M0 DoD 1's "the home screen is the same as now"). There is no automation for that
// comparison: this shell has no computed-style reader over CDP (qa/gaps.md G9), so it is by eye on
// two screenshots. That gap is reported for qa/gaps.md; it is not silently skipped here.
//
// The build artifact below (the signed HAP) is not in git, so on a checkout that has never been
// built this case is red until `node compatibility/build/build-hap.mjs` has run once. That is the
// order README.md documents and the known gap G31 - not a defect.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, '..', '..');

const BUILD_COMMAND = 'node compatibility/build/build-hap.mjs';
const BUILD_SCRIPT = 'compatibility/build/build-hap.mjs';
const MANIFEST = 'compatibility/dist-manifest.sha256';
const EVIDENCE = 'docs/evidence/M0/measure.json';
const READMES = ['README.md', 'README-zh.md', 'compatibility/README.md'];

const repoPath = (relative) => join(repoRoot, relative);
const repoText = (relative) => readFileSync(repoPath(relative), 'utf8');

/** Every fenced code block of a markdown file, as `{ fence, lines }`. */
function fencedBlocks(markdown) {
    const blocks = [];
    let current = null;
    for (const line of markdown.split('\n')) {
        if (current === null) {
            if (/^\s*```/.test(line)) current = { fence: line.trim(), lines: [] };
            continue;
        }
        if (/^\s*```\s*$/.test(line)) {
            blocks.push(current);
            current = null;
            continue;
        }
        current.lines.push(line);
    }
    if (current !== null) blocks.push(current);
    return blocks;
}

/** The commands a reader is meant to type: the block's lines, minus blanks and shell comments. */
function commandLines(block) {
    return block.lines.map((line) => line.trim()).filter((line) => line !== '' && !line.startsWith('#'));
}

/** A `## Heading` section of a markdown file, from that heading to the next `## ` one. */
function section(markdown, heading) {
    const lines = markdown.split('\n');
    const start = lines.findIndex((line) => line.trim() === heading);
    if (start < 0) return null;
    let end = lines.length;
    for (let index = start + 1; index < lines.length; index += 1) {
        if (/^##\s/.test(lines[index])) {
            end = index;
            break;
        }
    }
    return lines.slice(start, end).join('\n');
}

test('C-01: the README Build section is one command, and it is build-hap.mjs', () => {
    const readme = repoText('README.md');
    const buildSection = section(readme, '## Build');
    assert.ok(buildSection !== null, 'README.md has no `## Build` section, so DoD 1 has no documented path');

    const singleCommandBlocks = fencedBlocks(buildSection)
        .map(commandLines)
        .filter((commands) => commands.length === 1);
    const commands = singleCommandBlocks.map((single) => single[0]);
    assert.ok(
        commands.includes(BUILD_COMMAND),
        'the `## Build` section of README.md must show exactly one command, `' + BUILD_COMMAND +
            '`; it shows: ' + JSON.stringify(commands)
    );

    // The hvigor wrapper is the documented exception for the device-test HAP only. If it appears in
    // the build section, the build has become two commands again (what Q-04 was about).
    assert.ok(
        !/hvigorw/.test(buildSection),
        'the `## Build` section tells the reader to run `hvigorw` by hand; the only documented manual ' +
            'hvigorw line belongs to the device test (the entry_test HAP that build-hap.mjs does not build)'
    );

    // And the command builds something: the script is there.
    assert.ok(existsSync(repoPath(BUILD_SCRIPT)), '`' + BUILD_SCRIPT + '` does not exist');

    // It prints the three numbers the evidence seals - README.md says so, so the script must.
    const buildScript = repoText(BUILD_SCRIPT);
    for (const printed of ['packed-files', 'packed-bytes', 'manifest sha256']) {
        assert.ok(
            buildScript.includes(printed),
            '`' + BUILD_SCRIPT + '` does not print `' + printed + '`, but README.md says the build command prints it'
        );
    }
});

test('C-01: all three READMEs give the same one build command', () => {
    const missing = [];
    for (const readme of READMES) {
        const blocks = fencedBlocks(repoText(readme));
        const found = blocks
            .map(commandLines)
            .some((commands) => commands.length === 1 && commands[0] === BUILD_COMMAND);
        if (!found) missing.push(readme);
    }
    assert.deepEqual(
        missing,
        [],
        'these READMEs do not show `' + BUILD_COMMAND + '` as a one-line fenced block: ' + missing.join(', ')
    );
});

test('C-01: no README puts a manual step in front of the build', () => {
    // Each entry is one of the manual prerequisites this repository has already paid for. Q-04's
    // hand-run `pnpm install` is the newest of them; CONTRIBUTING.md's build rule forbids the
    // PATH/DEVECO_SDK_HOME ones by name.
    const forbidden = [
        {
            why: 'installs the upstream dependencies by hand (the build does that itself, CRD 0013)',
            matches: (line) => /^pnpm\s+install\b/.test(line),
        },
        {
            why: 'exports DEVECO_SDK_HOME by hand (toolchain.mjs resolves it)',
            matches: (line) =>
                /\$env:DEVECO_SDK_HOME\s*=/.test(line) || /^(export|set|setx)\b[^=]*DEVECO_SDK_HOME/.test(line),
        },
        {
            why: 'puts a tool on PATH by hand (the build assembles PATH and JAVA_HOME for hvigor)',
            matches: (line) => /\$env:PATH\s*=/.test(line) || /^(export|set|setx)\b[^=]*\bPATH\b/.test(line),
        },
        {
            why: 'runs the packing pipeline as the build command (that is the two-step build)',
            matches: (line) => /^node\s+\S*build-standalone\.mjs\b/.test(line),
        },
    ];

    const offenders = [];
    for (const readme of READMES) {
        for (const block of fencedBlocks(repoText(readme))) {
            for (const command of commandLines(block)) {
                for (const rule of forbidden) {
                    if (rule.matches(command)) offenders.push(readme + ': `' + command + '` - ' + rule.why);
                }
            }
        }
    }
    assert.deepEqual(offenders, [], 'a README asks for a manual step before the build:\n  ' + offenders.join('\n  '));
});

test('C-01: the HAP the sealed evidence names exists', () => {
    const evidence = JSON.parse(repoText(EVIDENCE));
    const hap = evidence.hap;
    assert.equal(
        hap,
        'entry/build/default/outputs/default/entry-default-signed.hap',
        'the sealed evidence names a HAP path this case does not expect: ' + JSON.stringify(hap)
    );
    assert.ok(
        existsSync(repoPath(hap)),
        '`' + hap + '` does not exist. Build it with `' + BUILD_COMMAND + '` (README.md order; qa/gaps.md G31)'
    );
    const size = statSync(repoPath(hap)).size;
    assert.ok(size > 0, '`' + hap + '` is empty (' + size + ' bytes)');
});

test('C-01: the evidence\'s file count still adds up once the two files T-01 deleted are taken out, the one file page-boot\'s T-01 added is put back, the four files store-ready\'s T-04 pruned are taken out again and the four files store-ready\'s T-07 added are put back; the byte total and the digest are recorded, not asserted (G24)', () => {
    const manifestBytes = readFileSync(repoPath(MANIFEST));
    const manifest = manifestBytes.toString('utf8');
    const evidence = JSON.parse(repoText(EVIDENCE));

    const packedFiles = /^packed-files (\d+)$/m.exec(manifest);
    const packedBytes = /^packed-bytes (\d+)$/m.exec(manifest);
    assert.ok(packedFiles !== null, '`' + MANIFEST + '` carries no `packed-files` line');
    assert.ok(packedBytes !== null, '`' + MANIFEST + '` carries no `packed-bytes` line');

    // The header must not lie about the body it heads: one `<sha256>  <path>` line per packed file.
    const fileLines = manifest.split('\n').filter((line) => /^[0-9a-f]{64} {2}\S/.test(line)).length;
    assert.equal(
        fileLines,
        Number(packedFiles[1]),
        '`packed-files` says ' + packedFiles[1] + ' but the manifest lists ' + fileLines + ' files'
    );

    // The file count is decided by the file set the bundle packs, so the sealed number still has to be
    // accounted for. It can no longer be compared with the current count directly: the sealed run
    // packed 2563 files, task T-01 (2026-11-25) then deleted two overlay sources from the tree, job
    // page-boot's T-01 (2026-11-25) added one - `overlay/95-page-phases.js`, so the page can record its
    // own boot phases - job store-ready's T-04 (2026-11-27) pruned four upstream `*.spec.ts` test
    // sources out of `stylesheets/`, and job store-ready's T-07 (2026-11-27) added the About page's four
    // overlay files - so the same bundle packs one fewer than the sealed run
    // (2563 - 2 + 1 - 4 + 4 = 2562). What has to hold is that arithmetic - the sealed count minus those
    // two files, plus the one page-boot added, minus the four store-ready pruned, plus the four
    // store-ready added, equals the count the manifest carries today - named one file at a time, so it
    // cannot quietly become "the manifest compared with itself", which would be true whatever was
    // packed.
    const REMOVED_BY_T01 = [
        'compatibility/overlay/standalone/80-auth-gate.js',
        'compatibility/overlay/standalone/81-auth-gate.css',
    ];
    // page-boot's T-01 put one page-side file back into the bundle: the boot-phase recorder.
    const ADDED_BY_PAGE_BOOT = [
        'compatibility/overlay/standalone/95-page-phases.js',
    ];
    // store-ready's T-04 took four files back out. Upstream hands its own `*.spec.ts` test sources over
    // inside `stylesheets/`, nothing at runtime loads them, and a store package must not carry its
    // dependencies' test sources. Named one at a time here, like the two lists above it.
    const PRUNED_BY_STORE_READY_T04 = [
        'stylesheets/ckeditor_tokens.spec.ts',
        'stylesheets/css_invalidation.spec.ts',
        'stylesheets/scroll_driven_animations.spec.ts',
        'stylesheets/theme_next_canvas.spec.ts',
    ];
    // store-ready's T-07 then put four files back in: the About page's metadata, the privacy text it
    // renders, its stylesheet and its script - the full-page overlay the app opens from its own menu.
    // Named one at a time here, like the lists above it.
    const ADDED_BY_STORE_READY_T07 = [
        'compatibility/overlay/standalone/60-about-meta.js',
        'compatibility/overlay/standalone/60-about-privacy.js',
        'compatibility/overlay/standalone/61-about.css',
        'compatibility/overlay/standalone/62-about.js',
    ];
    const expectedFiles = evidence.manifest['packed-files'] - REMOVED_BY_T01.length
        + ADDED_BY_PAGE_BOOT.length - PRUNED_BY_STORE_READY_T04.length
        + ADDED_BY_STORE_READY_T07.length;

    // A second, independent pin, so the landing point does not hang on the arithmetic alone. The
    // arithmetic above reads its starting number from `docs/evidence/M0/measure.json`, which is an
    // editable evidence file: an edit to its `packed-files` would move the expectation with it and the
    // comparison below would still be green. This literal does not move with that file. The sealed
    // snapshot packed 2563 files; page-boot's T-01 added `overlay/95-page-phases.js` (the boot-phase
    // recorder) on top of the two T-01 had already deleted, store-ready's T-04 then pruned the four
    // `stylesheets/*.spec.ts` test sources, and store-ready's T-07 added the About page's four overlay
    // files, so the bundle packs 2562 files (2563 - 2 + 1 - 4 + 4).
    assert.equal(
        expectedFiles,
        2562,
        'the arithmetic lands on ' + expectedFiles + ', not on the literal this assertion pins. The '
            + 'sealed snapshot packed 2563 files, and minus the two T-01 deleted, plus '
            + '`overlay/95-page-phases.js` added by job page-boot\'s T-01, minus the four upstream '
            + '`*.spec.ts` test sources job store-ready\'s T-04 pruned, plus the About page\'s four '
            + 'overlay files job store-ready\'s T-07 added, the bundle must pack the one '
            + 'number written here. If `docs/evidence/M0/measure.json` carries a different `packed-files` '
            + 'than it was sealed with, that edit is what moved this number - the arithmetic is anchored '
            + 'to a literal for exactly that reason.'
    );

    assert.equal(
        Number(packedFiles[1]),
        expectedFiles,
        'the evidence sealed packed-files ' + evidence.manifest['packed-files'] + ', and T-01 deleted '
            + REMOVED_BY_T01.length + ' overlay files (' + REMOVED_BY_T01.join(', ') + '), and job '
            + 'page-boot\'s T-01 added ' + ADDED_BY_PAGE_BOOT.length + ' ('
            + ADDED_BY_PAGE_BOOT.join(', ') + '), and job store-ready\'s T-04 pruned '
            + PRUNED_BY_STORE_READY_T04.length + ' upstream test sources ('
            + PRUNED_BY_STORE_READY_T04.join(', ') + '), and job store-ready\'s T-07 added '
            + ADDED_BY_STORE_READY_T07.length + ' About page overlay files ('
            + ADDED_BY_STORE_READY_T07.join(', ') + '), so the manifest must say ' + expectedFiles
            + '; it says ' + packedFiles[1] + '. A difference '
            + 'here is a real difference in what the bundle packs - not a rebuild (qa/gaps.md G24 draws '
            + 'that line at the byte total and the digest only).'
    );

    // G24: the byte total and the manifest's own digest are one build's fingerprint. They are kept
    // as a record - present, and of the right type - and are never compared with the current value.
    assert.equal(
        typeof evidence.manifest['packed-bytes'],
        'number',
        'the evidence no longer records a `packed-bytes` number: ' +
            JSON.stringify(evidence.manifest['packed-bytes'])
    );
    assert.match(
        evidence.manifest.sha256,
        /^[0-9a-f]{64}$/,
        'the sealed manifest sha256 is not a lower-case hex digest: ' +
            JSON.stringify(evidence.manifest.sha256)
    );

    const digest = createHash('sha256').update(manifestBytes).digest('hex');
    console.log(
        '# evidence sealed: packed-files ' + evidence.manifest['packed-files'] +
            ', packed-bytes ' + evidence.manifest['packed-bytes'] +
            ', manifest sha256 ' + evidence.manifest.sha256.slice(0, 16) + '…'
    );
    console.log(
        '# on disk now:     packed-files ' + packedFiles[1] +
            ', packed-bytes ' + packedBytes[1] +
            ', manifest sha256 ' + digest.slice(0, 16) + '…'
    );
    if (Number(packedBytes[1]) !== evidence.manifest['packed-bytes'] || digest !== evidence.manifest.sha256) {
        console.log(
            '# the two fingerprints differ from the sealed snapshot, which is what G24 records: a rebuild ' +
                'moves the byte total and the digest, and the count above is the part that still has to agree.'
        );
    }
});
