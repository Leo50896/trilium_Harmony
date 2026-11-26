// Task: T-03 - the packing step: generated token CSS, the packed token table, LF normalization.
// Traceability: T-03 DoD 5 ("`verifyDist()` fails hard when a product is missing, and names it").
//   Contract: `docs/design/api/tokens-spec.md` v8; `qa/gaps.md` G6 (the suite must never build) and
//   G31 (a checkout that has not been built is red for a known reason).
// It proves: the bundle check is a gate, not a report - a dist with `spec/tokens.json` taken out of it
//   stops a green-looking run and prints the path that is missing, so "the products are there" cannot
//   be satisfied by an `existsSync` that nobody reads.
//
// Which entry point this uses, and why. T-03's task row names two commands:
// `node compatibility/build/build-standalone.mjs` and `node compatibility/build/verify-dist-manifest.mjs`.
// The second one is the check that can be pointed at a throwaway dist without repacking - the three
// environment variables `VERIFY_DIST_MANIFEST`, `VERIFY_DIST_MANIFEST_TARGET` and
// `VERIFY_DIST_MANIFEST_UPSTREAM` exist for exactly that (they are how `qa/T-08/preflight.test.mjs`
// exercises `--quick`, which is why this case uses the FULL mode instead: the full mode is the branch
// that prints `missing: <path>`, and the two cases must not be the same test).
//
// `verifyDist()` itself is a five-line wrapper around the exported `collectDistProblems()` that turns a
// non-empty list into `fail()`, and `build-standalone.mjs` gives it no way to be pointed at another
// dist. Running `--skip-build` to reach it would repack and then `rmSync` the real 105 MB bundle, which
// a test case may not do (`qa/gaps.md` G6). So the exit-code half is asserted against the shipped CLI
// (which does the same job on the same manifest format), and the wrapper is asserted by its shape.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { collectDistProblems } from '../../compatibility/build/build-standalone.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, '..', '..');
const scriptPath = join(repoRoot, 'compatibility', 'build', 'verify-dist-manifest.mjs');
const buildScriptPath = join(repoRoot, 'compatibility', 'build', 'build-standalone.mjs');
const realManifestPath = join(repoRoot, 'compatibility', 'dist-manifest.sha256');

/** The product whose absence DoD 5 is about. */
const MISSING_PRODUCT = 'spec/tokens.json';

/** One `verify-dist-manifest.mjs` run (full mode) with the three inputs pointed wherever asked. */
function runVerify(paths) {
    const environment = { ...process.env };
    if (paths !== undefined) {
        environment.VERIFY_DIST_MANIFEST = paths.manifestFile;
        environment.VERIFY_DIST_MANIFEST_TARGET = paths.bundleDir;
        environment.VERIFY_DIST_MANIFEST_UPSTREAM = paths.upstreamDir;
    }
    const child = spawnSync(process.execPath, [scriptPath], { cwd: repoRoot, encoding: 'utf8', env: environment });
    assert.equal(child.error, undefined, 'node could not be started: ' + String(child.error));
    return {
        status: child.status,
        stdout: child.stdout ?? '',
        stderr: child.stderr ?? '',
        output: (child.stdout ?? '') + (child.stderr ?? '')
    };
}

/** The `missing: <path>` lines the run printed - the lines that make a red actionable. */
function missingLines(output) {
    return output.split(/\r?\n/)
        .filter((line) => line.trimStart().startsWith('missing: '))
        .map((line) => line.trim().slice('missing: '.length));
}

/**
 * A small bundle with a manifest that matches it exactly, written by this case.
 *
 * It exists for two reasons: to show that the entry point can be green at all (so the red below is not
 * a checker that always fails), and to make "the manifest lists `spec/tokens.json` and the tree does not
 * have it" the only difference between the green and the red run - with the real 2 563-entry manifest
 * every run is red for 2 562 other reasons, which would let a broken `missing:` line hide in the noise.
 *
 * `writeProductFile: false` writes the manifest unchanged and leaves the file out - the exact shape of
 * a build that generated the stylesheet and forgot the table.
 */
function makeSyntheticDist(root, { writeProductFile = true } = {}) {
    const bundleDir = join(root, 'bundle');
    const files = [
        { path: 'index.html', body: '<!doctype html><html></html>\n' },
        { path: 'overlay/05-tokens.css', body: ':root {\n    --tn-tree-row-height: 48px;\n}\n' },
        { path: MISSING_PRODUCT, body: '{"schema":1,"unit":"px","tokens":[]}\n' }
    ];
    const lines = ['# synthetic manifest written by qa/T-03/case-19-verify-dist-hard-fail.test.mjs'];
    for (const file of files) {
        const bytes = Buffer.from(file.body, 'utf8');
        lines.push(createHash('sha256').update(bytes).digest('hex') + '  ' + file.path);
        if (file.path === MISSING_PRODUCT && writeProductFile === false) {
            continue;
        }
        const absolute = join(bundleDir, ...file.path.split('/'));
        mkdirSync(dirname(absolute), { recursive: true });
        writeFileSync(absolute, bytes);
    }
    const manifestFile = join(root, 'dist-manifest.sha256');
    writeFileSync(manifestFile, lines.join('\n') + '\n', 'utf8');
    return { manifestFile, bundleDir, upstreamDir: join(root, 'upstream') };
}

test('DoD 5: the real manifest against a dist without spec/tokens.json is red and names it', () => {
    assert.equal(existsSync(scriptPath), true, 'no entry point at ' + scriptPath);
    assert.equal(existsSync(realManifestPath), true,
        'no manifest at ' + realManifestPath + '; the real-record half of this case needs it');

    const dir = mkdtempSync(join(tmpdir(), 'qa-t03-verify-real-'));
    try {
        assert.ok(dir.length > 0, 'mkdtempSync returned nothing usable');
        // The throwaway dist holds one file that the real manifest lists, and no spec/tokens.json.
        // Pointing the target here is the whole of the fixture: the manifest and the entry point are
        // the real ones, so what fails is the real check, not a copy of it.
        const bundleDir = join(dir, 'bundle');
        mkdirSync(join(bundleDir, 'overlay'), { recursive: true });
        writeFileSync(join(bundleDir, 'overlay', '05-tokens.css'), ':root {\n}\n', 'utf8');
        assert.equal(existsSync(join(bundleDir, ...MISSING_PRODUCT.split('/'))), false,
            'the fixture is supposed to be missing ' + MISSING_PRODUCT);

        const result = runVerify({
            manifestFile: realManifestPath,
            bundleDir,
            upstreamDir: join(dir, 'upstream')
        });

        assert.notEqual(result.status, 0,
            'a dist without ' + MISSING_PRODUCT + ' exited 0. The bundle check has to stop the run, or '
            + 'the build packs whatever it happens to have and nobody is told:\n'
            + result.output.slice(0, 2000));
        assert.doesNotMatch(result.output, /verify-dist-manifest: OK/,
            'the run printed the OK line, which is the silent pass DoD 5 forbids');

        const missing = missingLines(result.output);
        assert.ok(missing.includes(MISSING_PRODUCT),
            'the red run must name ' + MISSING_PRODUCT + ' among the missing paths. It named '
            + missing.length + ' path(s); ' + MISSING_PRODUCT + ' was not one of them:\n'
            + result.output.slice(0, 2000));

        console.log('real manifest + dist without ' + MISSING_PRODUCT + ': exit ' + result.status
            + ', ' + missing.length + ' missing path(s) named, "' + MISSING_PRODUCT + '" among them');
    } finally {
        rmSync(dir, { recursive: true, force: true });
    }
});

test('DoD 5: the check can be green, and taking one product out turns exactly that file red', () => {
    const dir = mkdtempSync(join(tmpdir(), 'qa-t03-verify-synthetic-'));
    try {
        assert.ok(dir.length > 0, 'mkdtempSync returned nothing usable');

        // Green first: without this, a red below says nothing (a check that always fails names every
        // path it was given, including the one that is present).
        const complete = makeSyntheticDist(join(dir, 'complete'), { writeProductFile: true });
        const green = runVerify(complete);
        assert.equal(green.status, 0,
            'a bundle that matches its manifest exited ' + green.status + '. The red below would then be '
            + 'a property of the checker and not of the missing file:\n' + green.output.slice(0, 2000));
        assert.match(green.stdout, /verify-dist-manifest: OK - 3 file\(s\) match the manifest/,
            'the green run must say what it matched:\n' + green.output.slice(0, 2000));

        // Red: the same manifest, byte for byte, over a tree where the table was never written.
        const missingProduct = makeSyntheticDist(join(dir, 'missing-product'), { writeProductFile: false });
        assert.equal(existsSync(join(missingProduct.bundleDir, ...MISSING_PRODUCT.split('/'))), false,
            'the fixture is supposed to be missing ' + MISSING_PRODUCT);
        const red = runVerify(missingProduct);
        assert.equal(red.status, 1,
            'a manifest that lists ' + MISSING_PRODUCT + ' above a tree without it must exit 1:\n'
            + red.output.slice(0, 2000));
        assert.deepEqual(missingLines(red.output), [MISSING_PRODUCT],
            'the red run must name exactly the one missing path, got '
            + JSON.stringify(missingLines(red.output)));
        assert.doesNotMatch(red.output, /verify-dist-manifest: OK/,
            'the red run printed the OK line as well:\n' + red.output.slice(0, 2000));

        console.log('synthetic pair: complete -> exit ' + green.status + '; without ' + MISSING_PRODUCT
            + ' -> exit ' + red.status + ' naming "' + MISSING_PRODUCT + '"');
    } finally {
        rmSync(dir, { recursive: true, force: true });
    }
});

test('DoD 5: verifyDist() turns a named problem into a hard failure, not a warning', async () => {
    // The exported half, called on a tree that has the two products taken out: this is what DoD 5 means
    // by "names it", and it is the same list `verifyDist()` fails on.
    const dir = mkdtempSync(join(tmpdir(), 'qa-t03-verifydist-'));
    try {
        assert.ok(dir.length > 0, 'mkdtempSync returned nothing usable');
        const bundleDir = join(dir, 'bundle');
        mkdirSync(join(bundleDir, 'src'), { recursive: true });
        mkdirSync(join(bundleDir, 'assets'), { recursive: true });
        mkdirSync(join(bundleDir, 'overlay'), { recursive: true });
        writeFileSync(join(bundleDir, 'index.html'), '<!doctype html><html></html>\n', 'utf8');
        writeFileSync(join(bundleDir, 'sw.js'), 'self.addEventListener("fetch", () => {});\n', 'utf8');
        writeFileSync(join(bundleDir, 'src', 'main-abc.js'), 'export {};\n', 'utf8');
        writeFileSync(join(bundleDir, 'assets', 'sqlite3.wasm'), Buffer.from([0x00, 0x61, 0x73, 0x6d]));

        const problems = collectDistProblems(bundleDir, []);
        assert.ok(problems.includes(MISSING_PRODUCT + ' is missing'),
            'collectDistProblems must name ' + MISSING_PRODUCT + '; it listed: '
            + (problems.length === 0 ? '(nothing)' : problems.join('; ')));

        // The wrapper `verifyDist()` is not exported, so its shape is the only thing a case outside the
        // module can check: it must consume `collectDistProblems()` and must turn a non-empty result
        // into `fail(...)` - a `console.warn`, a `return`, or an early exit 0 would all be the "silent"
        // half of DoD 5 that this case exists to prevent.
        const source = readFileSync(buildScriptPath, 'utf8');
        const wrapper = /function verifyDist\([^)]*\)\s*\{([\s\S]*?)\n\}/.exec(source);
        assert.notEqual(wrapper, null,
            'build-standalone.mjs no longer defines `verifyDist(...)`; T-03 DoD 5 names that function and '
            + 'this case cannot check a shape that is not there');
        const body = wrapper[1];
        assert.match(body, /collectDistProblems\(/,
            'verifyDist() must decide from collectDistProblems(), the exported list: ' + body.trim());
        assert.match(body, /problems\.length\s*>\s*0/,
            'verifyDist() must branch on a non-empty problem list: ' + body.trim());
        assert.match(body, /fail\(/,
            'verifyDist() must call fail() - the "hard failure" of DoD 5 - and not warn or return: '
            + body.trim());
        assert.match(body, /problems\.join\(/,
            'the failure message must carry the problem list, or the red build says "incomplete" and '
            + 'names nothing: ' + body.trim());
        // And it has to be on the path: a wrapper nobody calls is a gate that is not a gate.
        assert.match(source, /verifyDist\(overlayNames\)/,
            'runPipeline() must call verifyDist(), otherwise the check exists and nothing runs it');

        console.log('collectDistProblems: ' + problems.join('; '));
        console.log('verifyDist(): fails through fail() with problems.join(...), and runPipeline() calls it');
    } finally {
        rmSync(dir, { recursive: true, force: true });
    }
});
