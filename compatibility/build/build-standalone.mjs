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
 *      version and tag, Node and pnpm, and the three environment variables that
 *      change what upstream's config emits;
 *   2. check the committed token stylesheet against `compatibility/spec/tokens.json`
 *      (`tokens.mjs --check`): `web/apps/client/src/harmony/tokens.css` is source, and this
 *      build never writes it (T-10a);
 *   3. typecheck the flat project (`compatibility/build/typecheck.mjs`, T-02) - before the build, so
 *      a type error is reported as a type error instead of as a bundle that misbehaves at runtime;
 *   4. build with `compatibility/build/vite.harmony.config.mts`, which is upstream's own config
 *      with nothing added to it (T-10a deleted both plugins: the anchor table is empty, and the
 *      page-side files this repository used to inject are now modules inside the bundle);
 *   5. copy `compatibility/spec/tokens.json` into `dist/spec/tokens.json`, so the
 *      host reads the same table the stylesheet was compiled from;
 *   6. drop the source-only files upstream hands over with its stylesheets (`*.spec.ts` - nothing
 *      loads them, so they are not in a store package), before the tree is measured or copied;
 *   7. verify the output, then replace `entry/src/main/resources/rawfile/standalone/`;
 *   8. write `compatibility/dist-manifest.sha256`, which is the reviewable record
 *      of what was packed and of the upstream bytes it came from.
 *
 * Two rules this script exists to enforce:
 *
 * 1. The upstream tree is read-only (`.gitignore` keeps it out of git, and
 *    tasks.md forbids editing it). Our changes are source in `web/` itself - the
 *    page-side files live in `web/apps/client/src/harmony/` and reach the bundle
 *    through the module graph - and the only thing the build writes inside the
 *    upstream tree is `apps/standalone/dist`, which is build output.
 * 2. The output is replaced, never merged: a stale chunk left behind by an older
 *    build would still be served, and `index.html`'s hashed references would
 *    disagree with what is on disk in a way nothing at runtime reports.
 *
 * Usage, from anywhere:
 *   node compatibility/build/build-standalone.mjs
 *   node compatibility/build/build-standalone.mjs --skip-build
 *
 * `--skip-build` reuses an existing `dist` as it stands: nothing is regenerated or copied into it -
 * not the token table - and `verifyDist()` is what decides whether that dist is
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

import { readTokens, tokenCss } from './tokens.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, '..', '..');
// The vendored closure (T-01): our own copy of the source, in this repository and under version
// control. `upstream.json` names the same directory, so the tree the checks read, the tree the build
// reads and the tree a reviewer diffs are one value.
const upstreamRoot = join(repoRoot, 'web');
const distDir = join(upstreamRoot, 'apps', 'standalone', 'dist');
const targetDir = join(repoRoot, 'entry', 'src', 'main', 'resources', 'rawfile', 'standalone');
const upstreamJsonPath = join(here, 'upstream.json');
const harmonyConfigPath = join(here, 'vite.harmony.config.mts');
/**
 * The token table and the one product this build makes out of it (`tokens-spec.md`): `spec/tokens.json`,
 * the table itself, packed so the host can read the same numbers the page is styled with.
 *
 * The stylesheet is NOT a product any more (T-10a): `web/apps/client/src/harmony/tokens.css` is source,
 * it reaches the page through the module graph like every other absorbed stylesheet, and
 * `checkCommittedTokensCss()` is what keeps it equal to this table. There is nothing here to generate,
 * and nothing to copy into a dist subdirectory.
 */
const specSourcePath = join(repoRoot, 'compatibility', 'spec', 'tokens.json');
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
            ' - the tree on disk is a different upstream than the one this repository is pinned to');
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

// ---------------------------------------------------------------------------
// 2. the token products (before and after the build)
// ---------------------------------------------------------------------------

/**
 * The committed stylesheet has to agree with the spec, and the build must not write it (S5):
 * `web/apps/client/src/harmony/tokens.css` is source, `compatibility/spec/tokens.json` is the only
 * table. `tokens.mjs --check` is that comparison, so there is one rule and one message.
 */
function checkCommittedTokensCss() {
    const result = spawnSync(process.execPath, [join(here, "tokens.mjs"), "--check", COMMITTED_TOKENS_CSS],
        { encoding: "utf8" });
    if (result.status !== 0) {
        fail("the committed token stylesheet disagrees with compatibility/spec/tokens.json: "
            + ((result.stderr ?? "").trim() || ("tokens.mjs exited " + result.status)));
    }
    step("tokens: " + COMMITTED_TOKENS_CSS + " matches the spec");
}

/** Where the committed stylesheet lives, relative to the repository root. */
const COMMITTED_TOKENS_CSS = "web/apps/client/src/harmony/tokens.css";

/**
 * Turns the token table into the stylesheet text and writes it to `outputPath`.
 *
 * The build no longer calls this: since S5 the stylesheet is committed source and
 * `checkCommittedTokensCss()` is the gate that keeps it equal to the table, so there is no path in
 * the build that may write it. It stays exported because it is the one function that renders the
 * table as text, and the table's own product is checked against it (`qa/T-03/pack-tokens`).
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
 * (`tokens-spec.md` §Data and consistency). The table is already LF in the repository, and
 * rewriting it here would be a second opinion about its bytes (`ADR 0006`).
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

/**
 * The typecheck gate (T-02), in its own process: `typecheck.mjs` runs upstream's own compiler on the
 * flat project and subtracts its known-error ledger, so the "green" decision lives in one place and
 * this step only relays the verdict. It sits before the build because a type error is far cheaper to
 * read here than as a bundle that misbehaves at runtime - nothing upstream ships is type-checked by
 * `vite build`, which strips types with esbuild and never looks at them.
 */
function typecheck() {
    step('typecheck: upstream tsc on web/tsconfig.typecheck.json');
    const result = spawnSync(process.execPath, [join(here, 'typecheck.mjs')], {
        cwd: repoRoot,
        stdio: 'inherit'
    });
    if (result.status !== 0) {
        fail('the typecheck gate failed with exit code ' + result.status + ' (see its output above)');
    }
}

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

// ---------------------------------------------------------------------------
// 4. verify the output
// ---------------------------------------------------------------------------

/**
 * Everything wrong with a dist tree, in one list - `verifyDist()` turns a non-empty list into a hard
 * failure, and the test suite calls this directly on a synthetic tree, because a check that can only
 * be exercised by a 30-second build is a check nobody exercises (`qa/gaps.md` G6).
 */
export function collectDistProblems(distDirectory) {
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
    // The one product this build generates from the token table, named HERE rather than left to a
    // reference check: `index.html` never mentions it (the host asks for it), so "the page references
    // something that is missing" has nothing to look at and the file would quietly not ship.
    //
    // The stylesheet used to be the second entry in this list. It is not a product any more (T-10a):
    // it is source in `web/apps/client/src/harmony/`, the bundler emits it under `src/` with a hash,
    // and `checkCommittedTokensCss()` is what keeps it equal to the table.
    if (!existsSync(join(distDirectory, ...SPEC_TOKENS_RELATIVE.split('/')))) {
        problems.push(SPEC_TOKENS_RELATIVE + ' is missing');
    }
    return problems;
}

/** The files the runtime asks for first; a build missing any of them cannot boot. */
function verifyDist() {
    const problems = collectDistProblems(distDir);
    if (problems.length > 0) {
        fail('the build output is incomplete: ' + problems.join('; '));
    }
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

    if (skipBuild) {
        step('--skip-build: reusing the existing dist at ' + distDir);
        if (!existsSync(distDir)) {
            fail('no build output at ' + distDir);
        }
    } else {
        checkCommittedTokensCss();
        step('tokens: ' + COMMITTED_TOKENS_CSS + ' is the committed stylesheet; this build never writes it');
        typecheck();
        build();
    }

    if (!existsSync(distDir)) {
        fail('no build output at ' + distDir);
    }
    if (!skipBuild) {
        step('tokens: ' + copySpecTokens(specSourcePath, distDir) + ' packed from compatibility/spec/tokens.json');
    }
    // The prune sits here, after everything that adds files to the dist (the build, the token table)
    // and before `verifyDist()` measures it or the copy takes it: the packed count is
    // checked against the source count further down, so pruning afterwards would make that check
    // report a copy that is not incomplete. See `pruneUnshippable()`.
    const pruned = pruneUnshippable(distDir);
    step('prune: ' + pruned.length + ' file(s) no runtime loads dropped'
        + (pruned.length === 0 ? '' : ' (' + pruned.join(', ') + ')'));
    verifyDist();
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
