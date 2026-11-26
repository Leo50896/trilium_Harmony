#!/usr/bin/env node
/**
 * Build the Trilium standalone web bundle and pack it into the HarmonyOS app.
 *
 * Task T-20 owns the minimal entry point (run the upstream build, check that the
 * files the runtime cannot boot without are there, copy the result into
 * `rawfile/standalone/`). T-02 extends it into the full pipeline the rest of M2
 * and M3 build on (ADR 0003). T-03 adds the two token products and the line-ending
 * rule of ADR 0006:
 *
 *   1. check the build inputs in `compatibility/build/upstream.json` - upstream
 *      version and tag, Node and pnpm, the three environment variables that
 *      change what upstream's config emits, and every anchor;
 *   2. generate `compatibility/overlay/standalone/05-tokens.css` from
 *      `compatibility/spec/tokens.json`, before the build, because the overlay
 *      plugin turns a directory listing into `<link>` tags;
 *   3. build with `compatibility/build/vite.harmony.config.mts`, which is
 *      upstream's own config plus the anchor and overlay plugins;
 *   4. copy `compatibility/overlay/standalone/` into `dist/overlay/`, normalizing
 *      every text file to LF (ADR 0006) and copying the rest byte for byte;
 *   5. copy `compatibility/spec/tokens.json` into `dist/spec/tokens.json`, so the
 *      host reads the same table the stylesheet was generated from;
 *   6. drop the source-only files upstream hands over with its stylesheets (`*.spec.ts` - nothing
 *      loads them, so they are not in a store package), before the tree is measured or copied;
 *   7. verify the output, then replace `entry/src/main/resources/rawfile/standalone/`;
 *   8. write `compatibility/dist-manifest.sha256`, which is the reviewable record
 *      of what was packed and of the upstream bytes it came from.
 *
 * Two rules this script exists to enforce:
 *
 * 1. The upstream tree is read-only (`.gitignore` keeps it out of git, and
 *    tasks.md forbids editing it). Our changes reach the bundle through
 *    in-memory anchors, and the only thing the build writes inside the upstream
 *    tree is `apps/standalone/dist`, which is build output.
 * 2. The output is replaced, never merged: a stale chunk left behind by an older
 *    build would still be served, and `index.html`'s hashed references would
 *    disagree with what is on disk in a way nothing at runtime reports.
 *
 * Usage, from anywhere:
 *   node compatibility/build/build-standalone.mjs
 *   node compatibility/build/build-standalone.mjs --skip-build
 *
 * `--skip-build` reuses an existing `dist` as it stands: nothing is regenerated or copied into it -
 * not the token stylesheet, not the table - and `verifyDist()` is what decides whether that dist is
 * complete enough to pack. That is also how T-03's "a missing product is named" rule is exercised:
 * delete one product from `dist/` and the run stops naming it.
 *
 * The caller supplies the toolchain: Node 24 (upstream's `.nvmrc`) and pnpm 12 on
 * PATH. This script checks both and says what is missing instead of failing deep
 * inside the build with an error nobody can act on.
 */
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

import { OVERLAY_DIRECTORY, countHits, normalizeText } from './inject.mjs';
import { readTokens, tokenCss } from './tokens.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, '..', '..');
const upstreamRoot = join(repoRoot, 'Trilium-0.107.0', 'Trilium-0.107.0');
const distDir = join(upstreamRoot, 'apps', 'standalone', 'dist');
const targetDir = join(repoRoot, 'entry', 'src', 'main', 'resources', 'rawfile', 'standalone');
const overlaySourceDir = join(repoRoot, ...OVERLAY_DIRECTORY.split('/'));
const upstreamJsonPath = join(here, 'upstream.json');
const harmonyConfigPath = join(here, 'vite.harmony.config.mts');
/**
 * The token table and the two products this build makes out of it (`tokens-spec.md`):
 * `05-tokens.css` (generated into the overlay, so the Vite plugin's directory listing turns it
 * into the first `<link>`) and `spec/tokens.json` (the table itself, packed so the host can read
 * the same numbers the page is styled with).
 */
const specSourcePath = join(repoRoot, 'compatibility', 'spec', 'tokens.json');
const TOKENS_CSS_NAME = '05-tokens.css';
const SPEC_TOKENS_RELATIVE = 'spec/tokens.json';
/**
 * Where the record of "which bytes went into the phone" lives. The dist itself is
 * git-ignored (105 MB of build output); this manifest is not, so a review can ask
 * "is the bundle in the last release the one this source builds?" and answer it
 * without the bundle.
 */
const manifestPath = join(repoRoot, 'compatibility', 'dist-manifest.sha256');

const HELD_BACK_BUILD_ENV = { NODE_OPTIONS: '--max-old-space-size=4096' };
const skipBuild = process.argv.includes('--skip-build');

function fail(message) {
    console.error('build-standalone: ' + message);
    process.exit(1);
}

function step(message) {
    console.log('build-standalone: ' + message);
}

// ---------------------------------------------------------------------------
// 1. build inputs (compatibility/build/upstream.json)
// ---------------------------------------------------------------------------

/**
 * Every check below is a hard failure. A message here names the value in
 * `upstream.json` and the value in the tree, because the reader has to decide
 * which of the two moved.
 */
function readUpstreamManifest() {
    if (!existsSync(upstreamJsonPath)) {
        fail('no build manifest at ' + upstreamJsonPath);
    }
    const manifest = JSON.parse(readFileSync(upstreamJsonPath, 'utf8'));
    if (manifest.upstream === undefined || manifest.upstream.version === undefined) {
        fail(upstreamJsonPath + ' has no upstream.version');
    }
    return manifest;
}

function checkUpstreamIdentity(manifest) {
    const packagePath = join(upstreamRoot, 'package.json');
    if (!existsSync(packagePath)) {
        fail('upstream tree not found at ' + upstreamRoot);
    }
    const pinned = manifest.upstream.version;
    const actual = JSON.parse(readFileSync(packagePath, 'utf8')).version;
    if (actual !== pinned) {
        fail('upstream version is ' + actual + ' but ' + upstreamJsonPath + ' pins ' + pinned +
            ' - the tree and the anchors were written against a different upstream than the one on disk');
    }
    if (manifest.upstream.tag !== 'v' + pinned) {
        fail('upstream tag is ' + manifest.upstream.tag + ', which does not name version ' + pinned);
    }
    step('upstream ' + manifest.upstream.repository + '@' + manifest.upstream.tag + ' (package.json version ' + actual + ')');
}

function checkToolchain(manifest) {
    const nvmrcPath = join(upstreamRoot, '.nvmrc');
    if (!existsSync(nvmrcPath)) {
        fail('upstream .nvmrc not found at ' + nvmrcPath);
    }
    const pinnedNode = readFileSync(nvmrcPath, 'utf8').trim();
    const manifestNode = manifest.toolchain.node;
    if (pinnedNode !== manifestNode.version) {
        fail('the tree\'s .nvmrc says Node ' + pinnedNode + ' but ' + upstreamJsonPath + ' pins ' + manifestNode.version);
    }

    const actualNode = process.versions.node;
    if (manifestNode.enforce === 'major') {
        const pinnedMajor = pinnedNode.split('.')[0];
        const actualMajor = actualNode.split('.')[0];
        if (actualMajor !== pinnedMajor) {
            fail('upstream needs Node ' + pinnedMajor + '.x (see .nvmrc: ' + pinnedNode + '); this is ' + actualNode +
                '. DevEco ships one at "D:\\Huawei\\DevEco Studio\\tools\\node" - put that folder first on PATH.');
        }
        if (actualNode !== pinnedNode) {
            step('node ' + actualNode + ' matches the pinned major line ' + pinnedMajor + '.x (exact pin is ' +
                pinnedNode + '); the version actually used is recorded in the manifest');
        } else {
            step('node ' + actualNode + ' (exactly the pinned version)');
        }
    } else if (actualNode !== pinnedNode) {
        fail('upstream pins Node ' + pinnedNode + ' exactly; this is ' + actualNode);
    }
}

function checkPnpm(manifest) {
    // The package manager only matters to a build; `--skip-build` reuses a dist.
    const pinned = manifest.toolchain.pnpm.version;
    const pnpm = spawnSync('pnpm', ['--version'], { encoding: 'utf8', shell: true });
    if (pnpm.status !== 0) {
        fail('no pnpm on PATH (upstream pins pnpm ' + pinned + '): ' + (pnpm.error?.message ?? pnpm.stderr ?? ''));
    }
    const actual = (pnpm.stdout ?? '').trim();
    if (actual !== pinned) {
        fail('upstream pins pnpm ' + pinned + ' (' + manifest.toolchain.pnpm.source + '); this is ' + actual +
            ' - a different pnpm resolves the lockfile differently');
    }
    step('pnpm ' + actual);
}

/**
 * The three variables that change what upstream's config emits rather than how
 * it builds - a dev-mode or codecov-carrying bundle would look right and behave
 * differently. The rules are data (`upstream.json`) so the reason sits next to
 * the check.
 */
function checkEnvironment(manifest) {
    for (const rule of manifest.environment) {
        const actual = process.env[rule.name];
        if (rule.rule === 'unset') {
            if (actual !== undefined) {
                fail(rule.name + ' is set (' + JSON.stringify(actual) + '); ' + rule.why);
            }
        } else if (rule.rule === 'not-equal') {
            if (actual === rule.value) {
                fail(rule.name + ' is ' + JSON.stringify(rule.value) + '; ' + rule.why);
            }
        } else {
            fail('unknown environment rule "' + rule.rule + '" for ' + rule.name + ' in ' + upstreamJsonPath);
        }
        step('env ' + rule.name + ' ok (' + rule.rule + (rule.value === undefined ? '' : ' ' + rule.value) + ')');
    }
}

/** The upstream files this build reads; their hashes go into the manifest. */
function checkUpstreamInputs(manifest) {
    const hashes = [];
    for (const relativePath of manifest.upstream.inputs) {
        const path = join(upstreamRoot, relativePath);
        if (!existsSync(path) || !statSync(path).isFile()) {
            fail('pinned upstream input is missing: ' + relativePath + ' (under ' + upstreamRoot + ')');
        }
        hashes.push({ path: relativePath, sha256: sha256OfFile(path) });
    }
    step('upstream inputs pinned: ' + hashes.length + ' file(s)');
    return hashes;
}

/**
 * Anchors are checked whether they are enabled or not: a disabled anchor still
 * carries the text it will replace, and finding out that it drifted in the task
 * that enables it - rather than here - costs that task a round. Enabled ones are
 * applied by the Vite plugin, so this is a second reading of the same rule, made
 * before a 45-second build starts.
 */
function checkAnchors(manifest) {
    for (const entry of manifest.injections) {
        const path = join(upstreamRoot, entry.file);
        if (!existsSync(path)) {
            fail('anchor "' + entry.id + '" targets ' + entry.file + ', which does not exist upstream');
        }
        const source = readFileSync(path, 'utf8');
        const finds = Array.isArray(entry.find) ? entry.find : [entry.find];
        for (const [position, find] of finds.entries()) {
            const hits = countHits(source, find);
            if (hits !== 1) {
                fail('anchor "' + entry.id + '" block ' + (position + 1) + ' hits ' + hits + ' time(s) in ' +
                    entry.file + ', expected exactly 1. The text it was written against is:\n' +
                    JSON.stringify(normalizeText(find)));
            }
        }
        step('anchor ' + entry.id + ' (' + (entry.enabled === true ? 'enabled' : 'disabled') + '): ' +
            finds.length + ' block(s) hit exactly once in ' + entry.file);
    }
}

// ---------------------------------------------------------------------------
// 2. the token products (before and after the build)
// ---------------------------------------------------------------------------

/**
 * Generates `compatibility/overlay/standalone/05-tokens.css` from the token table.
 *
 * This runs BEFORE the build, and the order is not cosmetic: the Vite plugin turns a listing of
 * the overlay directory into `<link>` tags, so a stylesheet written after the build would be copied
 * into `dist/overlay/` and never asked for - a file nothing loads, which is the exact failure the
 * reverse check in `verifyDist()` was written against. `T-04` then styles the overlay with
 * `var(--tn-*)`, and those names have to be declared before the page paints.
 *
 * `readTokens()` validates as it reads (`ADR 0007` §3), so a table that breaks a rule of
 * `tokens-spec.md` stops the build here, with every finding listed, instead of shipping a
 * stylesheet with a hole in it. The file is rewritten unconditionally - there is no "up to date"
 * check, because a stale generated file is the one kind of staleness nothing else notices.
 */
export function writeTokensCss(specPath, outputPath) {
    const css = tokenCss(readTokens(specPath));
    writeFileSync(outputPath, css, 'utf8');
    return css;
}

/**
 * Packs `compatibility/spec/tokens.json` itself into `dist/spec/tokens.json`.
 *
 * The table is a product, not an input the host can be given at runtime: the host reads
 * `rawfile/standalone/spec/tokens.json` (`tokens-spec.md` §Style, consumer "宿主读数"), and the
 * page it serves is styled by the CSS generated from that same file. So the two have to travel
 * together, in the same bundle, byte for byte - a re-serialized copy would be a second rendering of
 * the same numbers, which is exactly what `tokens-spec.md` §Why rules out.
 *
 * `cpSync` and not a read/parse/write: the packed bytes must equal the source bytes
 * (`tokens-spec.md` §Data and consistency), and this file is not subject to the overlay's LF
 * normalization (`ADR 0006` covers the overlay; the table is already LF in the repository, and
 * rewriting it here would be a second opinion about its bytes).
 */
export function copySpecTokens(specPath, distDirectory) {
    const destination = join(distDirectory, ...SPEC_TOKENS_RELATIVE.split('/'));
    mkdirSync(dirname(destination), { recursive: true });
    cpSync(specPath, destination);
    return SPEC_TOKENS_RELATIVE;
}

// ---------------------------------------------------------------------------
// 3. build
// ---------------------------------------------------------------------------

function build() {
    if (!existsSync(join(upstreamRoot, 'node_modules'))) {
        fail('upstream dependencies are not installed: run "pnpm install" in ' + upstreamRoot + ' first');
    }
    step('pnpm --filter standalone exec vite build --config compatibility/build/vite.harmony.config.mts');
    const result = spawnSync('pnpm', ['--filter', 'standalone', 'exec', 'vite', 'build', '--config', harmonyConfigPath], {
        cwd: upstreamRoot,
        stdio: 'inherit',
        shell: true,
        env: { ...process.env, ...HELD_BACK_BUILD_ENV }
    });
    if (result.status !== 0) {
        fail('the build failed with exit code ' + result.status + ' (see the output above)');
    }
}

/**
 * Which overlay files are text and therefore normalized on the way into `dist/overlay/`
 * (`ADR 0006` v3 option A): `*.css`, `*.js`, `*.json` and `*.md`. Everything else - an image, a
 * font, a `.wasm` - is copied byte for byte, because applying a text rule to binary data would
 * corrupt it.
 */
const TEXT_EXTENSIONS = ['.css', '.js', '.json', '.md'];

/** Every regular file in `dir`, by name, ascending - the load order and the copy order. */
function overlayFileNames(dir) {
    return readdirSync(dir, { withFileTypes: true })
        .filter((entry) => entry.isFile())
        .map((entry) => entry.name)
        .sort();
}

/**
 * Copies one overlay directory into `destinationDir`: text files through `inject.mjs`'s
 * `normalizeText`, everything else verbatim. Returns the names it copied, ascending.
 *
 * The normalization is the whole point (`ADR 0006`): a checkout with CRLF, an editor that re-saved a
 * file, a copy taken out of a zip - each of them would otherwise change the bytes
 * `dist-manifest.sha256` hashes, and the same source would produce different manifests on two
 * machines. It is `applyInjections`'s function, not a second copy of the rule, so "what counts as
 * text" means one thing in this repository. Its other effect - dropping trailing whitespace per
 * line - comes with it and is not this step's to change: the anchors' matching depends on it.
 */
export function copyOverlayTree(sourceDir, destinationDir) {
    const names = overlayFileNames(sourceDir);
    mkdirSync(destinationDir, { recursive: true });
    for (const name of names) {
        const source = join(sourceDir, name);
        const destination = join(destinationDir, name);
        if (TEXT_EXTENSIONS.some((extension) => name.endsWith(extension))) {
            writeFileSync(destination, normalizeText(readFileSync(source, 'utf8')), 'utf8');
        } else {
            cpSync(source, destination);
        }
    }
    return names;
}

/**
 * The overlay is copied AFTER the build, not into `src/`: upstream's Vite `root`
 * is `apps/standalone/src`, so an `<link href="overlay/x.css">` in index.html
 * would be resolved as an entry relative to that root and fail the build. The
 * injected tags point at the runtime URL `overlay/x.css`, and this is the copy
 * that makes those URLs resolve.
 */
function copyOverlay() {
    if (!existsSync(overlaySourceDir)) {
        step('overlay: no compatibility/overlay/standalone/ yet, nothing to copy');
        return [];
    }
    const names = overlayFileNames(overlaySourceDir);
    if (names.length === 0) {
        step('overlay: compatibility/overlay/standalone/ is empty, nothing to copy');
        return [];
    }
    copyOverlayTree(overlaySourceDir, join(distDir, 'overlay'));
    step('overlay: ' + names.length + ' file(s) -> dist/overlay/ (' + names.join(', ') + ')');
    return names;
}

// ---------------------------------------------------------------------------
// 4. verify the output
// ---------------------------------------------------------------------------

/**
 * Everything wrong with a dist tree, in one list - `verifyDist()` turns a non-empty list into a hard
 * failure, and the test suite calls this directly on a synthetic tree, because a check that can only
 * be exercised by a 30-second build is a check nobody exercises (`qa/gaps.md` G6).
 *
 * `overlayNames` is what `copyOverlay()` took out of the overlay directory this run.
 */
export function collectDistProblems(distDirectory, overlayNames) {
    const problems = [];
    for (const relative of ['index.html', 'sw.js']) {
        const path = join(distDirectory, relative);
        if (!existsSync(path) || !statSync(path).isFile()) {
            problems.push(relative + ' is missing');
        } else if (statSync(path).size === 0) {
            problems.push(relative + ' is empty');
        }
    }
    const srcDir = join(distDirectory, 'src');
    const chunks = existsSync(srcDir)
        ? readdirSync(srcDir, { withFileTypes: true }).filter((entry) => entry.isFile() && entry.name.endsWith('.js'))
        : [];
    if (chunks.length === 0) {
        problems.push('src/ holds no .js chunk');
    }
    const wasm = join(distDirectory, 'assets', 'sqlite3.wasm');
    if (!existsSync(wasm)) {
        // Not in the DoD list, but the app cannot open its database without it, and
        // the symptom of its absence at runtime is an opaque init failure.
        problems.push('assets/sqlite3.wasm is missing');
    }
    // The two products this build generates from the token table, named HERE and not left to the
    // reference check below. `05-tokens.css` is the case that makes the difference: its `<link>` is
    // produced from a listing of the overlay directory, so a stylesheet that was never generated
    // also never gets a tag - "index.html references something that is missing" has nothing to look
    // at, and the file would quietly not ship. `spec/tokens.json` is asked for by the host, not by
    // the page, so `index.html` never mentions it at all.
    for (const relative of ['overlay/' + TOKENS_CSS_NAME, SPEC_TOKENS_RELATIVE]) {
        if (!existsSync(join(distDirectory, ...relative.split('/')))) {
            problems.push(relative + ' is missing');
        }
    }
    // Every overlay URL index.html asks for must resolve in the packed tree, and
    // every overlay file copied in must be asked for: a tag whose file is missing
    // 404s silently, and a copied file nothing references is a task that thinks
    // its CSS shipped.
    const indexPath = join(distDirectory, 'index.html');
    const referenced = existsSync(indexPath) ? overlayReferences(readFileSync(indexPath, 'utf8')) : [];
    for (const reference of referenced) {
        const name = reference.substring('overlay/'.length);
        if (!existsSync(join(distDirectory, 'overlay', name))) {
            problems.push('index.html references ' + reference + ' but dist/overlay/' + name + ' is missing');
        }
    }
    for (const name of overlayNames) {
        if (!referenced.includes('overlay/' + name)) {
            problems.push('dist/overlay/' + name + ' came from the overlay but index.html never references it');
        }
    }
    return problems;
}

/** The files the runtime asks for first; a build missing any of them cannot boot. */
function verifyDist(overlayNames) {
    const problems = collectDistProblems(distDir, overlayNames);
    if (problems.length > 0) {
        fail('the build output is incomplete: ' + problems.join('; '));
    }
}

/** The `overlay/...` URLs an index.html would fetch. */
function overlayReferences(html) {
    const found = [];
    const pattern = /(?:src|href)\s*=\s*["']([^"']*overlay\/[^"']*)["']/g;
    let match = pattern.exec(html);
    while (match !== null) {
        found.push(match[1].replace(/^\.?\//, ''));
        match = pattern.exec(html);
    }
    return found;
}

function treeSize(dir) {
    let bytes = 0;
    let files = 0;
    for (const entry of readdirSync(dir, { recursive: true, withFileTypes: true })) {
        if (entry.isFile()) {
            files++;
            bytes += statSync(join(entry.parentPath ?? entry.path, entry.name)).size;
        }
    }
    return { bytes, files };
}

/** Every file under `dir`, as a forward-slash path relative to it, sorted. */
function listFiles(dir) {
    const out = [];
    for (const entry of readdirSync(dir, { recursive: true, withFileTypes: true })) {
        if (!entry.isFile()) {
            continue;
        }
        const absolute = join(entry.parentPath ?? entry.path, entry.name);
        out.push(relative(dir, absolute).split(sep).join('/'));
    }
    return out.sort();
}

/**
 * Is this packed path upstream source that no runtime ever loads?
 *
 * Upstream's standalone bundle carries four `*.spec.ts` files under `stylesheets/` - its own test
 * sources, handed to the phone because the build copies that directory wholesale. Nothing imports
 * them at runtime, and a store package should not carry its dependencies' test sources: they are
 * counted in `packed-files` and read by an audit as "source code shipped".
 *
 * The rule is the suffix and nothing else, which is what makes it a pure function over a path: this
 * repository's tests call it directly rather than building a 110 MB bundle to find out (`qa/gaps.md`
 * G6). A future exception has to be argued for here, in the open, and not quietly in a walk.
 */
export function isSourceFileWeDoNotShip(relativePath) {
    return /\.spec\.ts$/.test(relativePath);
}

/**
 * Deletes every file `isSourceFileWeDoNotShip()` accepts from a dist tree and returns the paths it
 * removed - forward slashes, sorted, relative to `distDirectory` - because the build prints them: a
 * prune that only says "done" gives a reviewer no way to see what left the package.
 *
 * It runs on the dist BEFORE `treeSize()` measures it and before the copy into `rawfile/`, and that
 * order is load-bearing, not cosmetic: the packed count is compared with the source count below
 * (`copy is incomplete`), so a prune that happened after the measurement would report a copy that is
 * not incomplete - and silencing that comparison is not an option.
 */
export function pruneUnshippable(distDirectory) {
    const removed = listFiles(distDirectory).filter(isSourceFileWeDoNotShip);
    for (const relativePath of removed) {
        rmSync(join(distDirectory, ...relativePath.split('/')));
    }
    return removed;
}

function sha256OfFile(path) {
    return createHash('sha256').update(readFileSync(path)).digest('hex');
}

/**
 * The upstream tree is a source archive, not a git checkout, so there is no
 * commit to read. Recorded as `unknown` together with the reason, and the
 * manifest's `upstream-input` lines carry the hashes of the exact upstream files
 * the build reads - claiming a commit we cannot read would make this record worse
 * than no record.
 */
function upstreamIdentity() {
    const gitDir = join(upstreamRoot, '.git');
    if (existsSync(gitDir)) {
        const head = spawnSync('git', ['-C', upstreamRoot, 'rev-parse', 'HEAD'], { encoding: 'utf8' });
        if (head.status === 0) {
            return (head.stdout ?? '').trim();
        }
        return 'unknown (git rev-parse failed)';
    }
    return 'unknown (the upstream tree is a source archive, not a git checkout)';
}

/**
 * Writes the manifest that says exactly which bytes were packed, and which
 * upstream bytes they were built from. The list is of the PACKED tree (what
 * ships), and its own sha256 is printed so this file's contents can be quoted in
 * a commit message or a release note.
 *
 * The header names "the web bundle", not "what was packed into the HAP" (T-23):
 * this record covers `rawfile/standalone/` and nothing else. The host's own ArkTS,
 * `module.json5`, the permissions and the signing are not in it, and a header that
 * claimed them was a claim this file cannot back. `compatibility/README.md` says
 * the same in words, because the generator alone changes nothing a reader sees.
 *
 * The format is two kinds of line: `upstream-input <path> <sha256>` for the
 * pinned upstream files, and `<sha256>  <path>` (two spaces, the sha256sum
 * convention) for every packed file, sorted by path. Anything else is a header
 * line, which is what `verify-dist-manifest.mjs` relies on.
 */
function writeManifest(packed, manifest, upstreamInputs) {
    const files = listFiles(targetDir);
    const pnpmProbe = spawnSync('pnpm', ['--version'], { encoding: 'utf8', shell: true });
    const pnpmVersion = pnpmProbe.status === 0 ? (pnpmProbe.stdout ?? '').trim() : 'unknown';

    const lines = [
        '# Trilium web bundle - what is packed into rawfile/standalone/',
        '# Generated by compatibility/build/build-standalone.mjs - do not edit by hand.',
        '# Verify the checkout against it with: node compatibility/build/verify-dist-manifest.mjs',
        'upstream-version ' + manifest.upstream.version,
        'upstream-source ' + manifest.upstream.repository + '@' + manifest.upstream.tag,
        'upstream-commit ' + upstreamIdentity(),
        'upstream-inputs ' + upstreamInputs.length,
        ...upstreamInputs.map((input) => 'upstream-input ' + input.path + ' ' + input.sha256),
        'built-with node ' + process.versions.node + ' pnpm ' + pnpmVersion,
        'packed-files ' + packed.files,
        'packed-bytes ' + packed.bytes,
        'target entry/src/main/resources/rawfile/standalone/',
        ''
    ];
    for (const relativePath of files) {
        lines.push(sha256OfFile(join(targetDir, relativePath)) + '  ' + relativePath);
    }
    const text = lines.join('\n') + '\n';
    writeFileSync(manifestPath, text, 'utf8');
    const digest = createHash('sha256').update(text).digest('hex');
    step('manifest -> compatibility/dist-manifest.sha256 (' + files.length + ' file(s), manifest sha256 ' + digest + ')');
}

// ---------------------------------------------------------------------------
// 5. the pipeline, in order
// ---------------------------------------------------------------------------

export function runPipeline() {
    const manifest = readUpstreamManifest();
    checkUpstreamIdentity(manifest);
    checkToolchain(manifest);
    if (!skipBuild) {
        checkPnpm(manifest);
    }
    checkEnvironment(manifest);
    const upstreamInputs = checkUpstreamInputs(manifest);
    checkAnchors(manifest);

    if (skipBuild) {
        step('--skip-build: reusing the existing dist at ' + distDir);
        if (!existsSync(distDir)) {
            fail('no build output at ' + distDir);
        }
    } else {
        // The generated stylesheet goes into the overlay BEFORE the build: the Vite plugin turns a
        // listing of that directory into `<link>` tags, so a file written after the build would be
        // copied into `dist/overlay/` and never asked for.
        const tokensCss = writeTokensCss(specSourcePath, join(overlaySourceDir, TOKENS_CSS_NAME));
        step('tokens: ' + TOKENS_CSS_NAME + ' generated from compatibility/spec/tokens.json (' +
            Buffer.byteLength(tokensCss, 'utf8') + ' bytes)');
        build();
    }

    if (!existsSync(distDir)) {
        fail('no build output at ' + distDir);
    }
    const overlayNames = copyOverlay();
    if (!skipBuild) {
        step('tokens: ' + copySpecTokens(specSourcePath, distDir) + ' packed from compatibility/spec/tokens.json');
    }
    // The prune sits here, after everything that adds files to the dist (the build, the overlay, the
    // token table) and before `verifyDist()` measures it or the copy takes it: the packed count is
    // checked against the source count further down, so pruning afterwards would make that check
    // report a copy that is not incomplete. See `pruneUnshippable()`.
    const pruned = pruneUnshippable(distDir);
    step('prune: ' + pruned.length + ' file(s) no runtime loads dropped'
        + (pruned.length === 0 ? '' : ' (' + pruned.join(', ') + ')'));
    verifyDist(overlayNames);
    const source = treeSize(distDir);
    step('dist ok: ' + source.files + ' file(s), ' + (source.bytes / 1048576).toFixed(1) + ' MB');

    rmSync(targetDir, { recursive: true, force: true });
    cpSync(distDir, targetDir, { recursive: true });

    // Read the copy back rather than trusting the copy: this directory is what ships.
    const packed = treeSize(targetDir);
    if (packed.files !== source.files) {
        fail('copy is incomplete: ' + packed.files + ' file(s) packed, ' + source.files + ' in dist');
    }
    for (const relative of ['index.html', 'sw.js']) {
        if (!existsSync(join(targetDir, relative))) {
            fail('the packed copy lost ' + relative);
        }
    }
    step('packed ' + packed.files + ' file(s), ' + (packed.bytes / 1048576).toFixed(1) + ' MB -> ' +
        'entry/src/main/resources/rawfile/standalone/');
    writeManifest(packed, manifest, upstreamInputs);
    step('next: build the HAP and install it');
}

/**
 * Is this file the one `node` was started with?
 *
 * The pipeline below is side-effecting - it replaces `rawfile/standalone/` and spawns a build - and
 * the project's test command must never start one (`qa/gaps.md` G6). So the steps that can be pure
 * are exported and tested on their own, and the pipeline only runs when this file is the entry
 * point. `pathToFileURL(process.argv[1]).href === import.meta.url` is the usual spelling and is
 * wrong on Windows, where the drive letter's case can differ between the two strings.
 */
function isMainModule() {
    const entry = process.argv[1];
    if (entry === undefined || entry === '') {
        return false;
    }
    const self = fileURLToPath(import.meta.url);
    return process.platform === 'win32'
        ? resolve(entry).toLowerCase() === resolve(self).toLowerCase()
        : resolve(entry) === resolve(self);
}

if (isMainModule()) {
    runPipeline();
}
