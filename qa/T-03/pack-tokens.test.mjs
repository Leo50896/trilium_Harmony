// Unit tests for the packing steps T-03 adds to `compatibility/build/build-standalone.mjs`.
//
// Traceability - every test below is one line of T-03's DoD section (`docs/tasks/tasks.md`)
// or one sentence of the documents those lines point at:
//
//   `docs/design/api/tokens-spec.md` v8 §"Data and consistency" - the generated
//     `compatibility/overlay/standalone/05-tokens.css` is `tokenCss(readTokens(spec))`, computed
//     fresh in the test rather than copied as a literal, and the packed
//     `spec/tokens.json` is byte-identical to the source file.
//   `docs/decisions/adr/0006-repeatable-build.md` v3 option A - the overlay copy normalizes every
//     text file to LF (`*.css` / `*.js` / `*.json` / `*.md`) and copies the rest byte for byte, so
//     the manifest's hashes do not follow the checkout's line endings.
//   T-03 DoD 5 - `verifyDist()` hard-fails and names the missing file. The two generated products
//     are named by hand, not inferred from `index.html`: a missing `05-tokens.css` never gets a
//     `<link>` either (the tags come from a directory listing), so "referenced but absent" can
//     never see it.
//
// Why the packing steps are pure functions with arguments instead of top-level code: the project's
// test command must never run a build (`qa/gaps.md` G6, HLD §9.3 "套件禁忌"). A module that starts
// a 30-second build the moment it is imported cannot be unit-tested at all, which is why the first
// test below is about the import itself.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import * as build from '../../compatibility/build/build-standalone.mjs';
import { normalizeText } from '../../compatibility/build/inject.mjs';
import { readTokens, tokenCss } from '../../compatibility/build/tokens.mjs';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const specPath = join(repoRoot, 'compatibility', 'spec', 'tokens.json');

/** A fresh temporary directory per test, removed afterwards even when the test fails. */
function withTempDir(prefix, body) {
    const dir = mkdtempSync(join(tmpdir(), prefix));
    try {
        return body(dir);
    } finally {
        rmSync(dir, { recursive: true, force: true });
    }
}

// ---------------------------------------------------------------------------
// the module can be imported without running the build
// ---------------------------------------------------------------------------

test('the pipeline is exported and importing the script does not run it', () => {
    // When this line is reached, the expensive half of the test has already passed: `import` above
    // did not start the pipeline. A top-level pipeline would have replaced `rawfile/standalone/`,
    // taken tens of seconds, and - on a Node that is not the pinned major - exited the process
    // before a single test could register (which is exactly how this test first failed).
    assert.equal(typeof build.runPipeline, 'function',
        'build-standalone.mjs must export its pipeline, so the top level can start it only when it is ' +
        'the entry point (the suite must never trigger a build: qa/gaps.md G6)');
    assert.equal(existsSync(resolve(repoRoot, 'compatibility', 'build', 'build-standalone.mjs')), true);
});

// ---------------------------------------------------------------------------
// 05-tokens.css: the generated stylesheet
// ---------------------------------------------------------------------------

test('writeTokensCss writes tokenCss(readTokens(spec)) and rewrites a stale file', () => {
    withTempDir('tn-tokens-css-', (dir) => {
        const outputPath = join(dir, '05-tokens.css');
        // The expected text is computed here, from the table, at assertion time - never copied out
        // of the generated file and never spelled as a literal (`tokens-spec.md` §Rules: a test may
        // not write these numbers down a second time).
        const expected = tokenCss(readTokens(specPath));

        const written = build.writeTokensCss(specPath, outputPath);
        assert.equal(written, expected, 'the text returned must be the contract\'s rendering verbatim');
        assert.equal(readFileSync(outputPath, 'utf8'), expected,
            'and that is the text on disk, UTF-8, no BOM');
        assert.equal(/\r/.test(written), false, 'LF only, never CR (ADR 0006)');
        assert.equal(written.endsWith('\n') && written.endsWith('\n\n') === false, true,
            'exactly one final newline, no blank line at the end (ADR 0007 §4)');

        // "Generated on every build, unconditionally": a file left over from an older table must be
        // replaced, not kept because it exists.
        writeFileSync(outputPath, 'stale\r\nfrom an older build\r\n', 'utf8');
        build.writeTokensCss(specPath, outputPath);
        assert.equal(readFileSync(outputPath, 'utf8'), expected,
            'an existing 05-tokens.css is overwritten with the current table\'s rendering');
    });
});

// ---------------------------------------------------------------------------
// the overlay copy: text normalized to LF, binary untouched
// ---------------------------------------------------------------------------

test('copyOverlayTree normalizes every text file to LF, with the same function the anchors use', () => {
    withTempDir('tn-overlay-text-', (dir) => {
        const sourceDir = join(dir, 'standalone');
        const destinationDir = join(dir, 'dist', 'overlay');
        mkdirSync(sourceDir, { recursive: true });
        // A copy of an overlay file re-saved by an editor that writes CRLF - the accident ADR 0006
        // was written about. The trailing spaces are the second thing `normalizeText` does, and this
        // task may use it but not change it, so the assertion is against the function itself.
        writeFileSync(join(sourceDir, '50-mobile-layout.css'),
            '/* re-saved with CRLF */\r\n.a {\r\n    color: red;   \r\n}\r\n', 'utf8');
        writeFileSync(join(sourceDir, '10-host-core.js'), 'export const a = 1;\r\n', 'utf8');
        writeFileSync(join(sourceDir, 'note.md'), '# a note\r\n\r\nsecond line\r\n', 'utf8');
        writeFileSync(join(sourceDir, 'table.json'), '{\r\n    "a": 1\r\n}\r\n', 'utf8');
        const names = ['10-host-core.js', '50-mobile-layout.css', 'note.md', 'table.json'];

        const copied = build.copyOverlayTree(sourceDir, destinationDir);

        assert.deepEqual(copied, names, 'every file of the directory is copied, in name order');
        for (const name of names) {
            const source = readFileSync(join(sourceDir, name), 'utf8');
            const packed = readFileSync(join(destinationDir, name), 'utf8');
            assert.equal(/\r/.test(packed), false, name + ' reached dist/overlay/ with a CR in it');
            assert.equal(packed, normalizeText(source),
                name + ' must be exactly what inject.mjs normalizeText() makes of the source: one rule ' +
                'for "text" in this repository, not a second copy of it');
        }
        const css = readFileSync(join(destinationDir, '50-mobile-layout.css'), 'utf8');
        assert.equal(css.includes('red;   '), false,
            'normalizeText also drops trailing whitespace per line - a documented side effect of the ' +
            'shared function (ADR 0006 v3 "以后会疼"), not something this step adds or removes');
        assert.equal(css.endsWith('}\n'), true, 'the file still ends with one LF, not with CRLF');
    });
});

test('copyOverlayTree copies a binary file byte for byte', () => {
    withTempDir('tn-overlay-binary-', (dir) => {
        const sourceDir = join(dir, 'standalone');
        const destinationDir = join(dir, 'dist', 'overlay');
        mkdirSync(sourceDir, { recursive: true });
        // A PNG signature and a byte that is not valid UTF-8, with `0d 0a` in the middle: a text
        // rule applied here would either rewrite those two bytes or fail on the decode.
        const binary = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0xff, 0x00, 0x0d]);
        writeFileSync(join(sourceDir, 'sprite.png'), binary);

        build.copyOverlayTree(sourceDir, destinationDir);

        const packed = readFileSync(join(destinationDir, 'sprite.png'));
        assert.deepEqual([...packed], [...binary], 'a non-text file must arrive byte for byte');
        assert.equal(packed.includes(0x0d), true,
            'its CR bytes are data here, not line endings: nothing may normalize them away');
    });
});

// ---------------------------------------------------------------------------
// spec/tokens.json: the table itself, packed
// ---------------------------------------------------------------------------

test('copySpecTokens packs the table byte for byte at spec/tokens.json', () => {
    withTempDir('tn-spec-copy-', (dir) => {
        const destinationRoot = join(dir, 'dist');
        mkdirSync(destinationRoot, { recursive: true });

        const written = build.copySpecTokens(specPath, destinationRoot);

        assert.equal(written, 'spec/tokens.json', 'the packed path, relative to the bundle root');
        const packedPath = join(destinationRoot, 'spec', 'tokens.json');
        assert.deepEqual(readFileSync(packedPath), readFileSync(specPath),
            'the packed table must be the source file byte for byte (`tokens-spec.md` §Data and ' +
            'consistency: "T-03 用 cpSync"): a re-serialized copy would silently change what the host reads');
        // The host parses this file with the same contract the build validated, so the copy has to
        // still be a table - not merely the same bytes as something that is not one.
        assert.equal(readTokens(packedPath).tokens.length, readTokens(specPath).tokens.length,
            'the packed copy is still the table tokens.mjs accepts');
    });
});

// ---------------------------------------------------------------------------
// verifyDist: the two generated products are named, not inferred
// ---------------------------------------------------------------------------

/**
 * A dist tree complete enough for `collectDistProblems` to have an opinion: the files the runtime
 * boots from, one chunk, the wasm, and whatever `options` says about the two T-03 products.
 *
 * `overlayReferences` is the list of `overlay/...` URLs the fake index.html asks for. The point of
 * the two missing-file tests below is that the products are named by hand: a `05-tokens.css` that
 * was never generated gets no `<link>` either, so a check written as "every reference resolves"
 * would look at a page with no reference and stay silent.
 */
function fakeDist(dir, { tokensCss = true, tokensSpec = true, overlayReferences = [] } = {}) {
    const distDirectory = join(dir, 'dist');
    for (const sub of ['src', 'assets', 'overlay']) {
        mkdirSync(join(distDirectory, sub), { recursive: true });
    }
    const tags = overlayReferences
        .map((reference) => '<link rel="stylesheet" href="' + reference + '">')
        .join('\n');
    writeFileSync(join(distDirectory, 'index.html'),
        '<!doctype html><html><head>\n' + tags + '\n</head><body><script src="./src/main-abc.js"></script></body></html>', 'utf8');
    writeFileSync(join(distDirectory, 'sw.js'), 'self.addEventListener("fetch", () => {});\n', 'utf8');
    writeFileSync(join(distDirectory, 'src', 'main-abc.js'), 'export {};\n', 'utf8');
    writeFileSync(join(distDirectory, 'assets', 'sqlite3.wasm'), Buffer.from([0x00, 0x61, 0x73, 0x6d]));
    writeFileSync(join(distDirectory, 'overlay', '50-mobile-layout.css'), '.a {\n    color: red;\n}\n', 'utf8');
    if (tokensCss) {
        writeFileSync(join(distDirectory, 'overlay', '05-tokens.css'), ':root {\n}\n', 'utf8');
    }
    if (tokensSpec) {
        mkdirSync(join(distDirectory, 'spec'), { recursive: true });
        writeFileSync(join(distDirectory, 'spec', 'tokens.json'), '{}\n', 'utf8');
    }
    return distDirectory;
}

test('collectDistProblems says nothing about a complete dist', () => {
    withTempDir('tn-dist-ok-', (dir) => {
        const distDirectory = fakeDist(dir, {
            overlayReferences: ['overlay/05-tokens.css', 'overlay/50-mobile-layout.css']
        });
        const problems = build.collectDistProblems(distDirectory, ['05-tokens.css', '50-mobile-layout.css']);
        assert.deepEqual(problems, [],
            'a clean tree must produce no problems, or every assertion below is a sentence that can ' +
            'never be wrong: ' + problems.join('; '));
    });
});

test('collectDistProblems names a missing spec/tokens.json and nothing else', () => {
    withTempDir('tn-dist-no-spec-', (dir) => {
        const distDirectory = fakeDist(dir, {
            tokensSpec: false,
            overlayReferences: ['overlay/05-tokens.css', 'overlay/50-mobile-layout.css']
        });
        const problems = build.collectDistProblems(distDirectory, ['05-tokens.css', '50-mobile-layout.css']);
        // The exact sentence, because T-03's DoD quotes it: whoever reads a red build has to be told
        // which file to look for, and "the build output is incomplete" alone sends them nowhere.
        assert.deepEqual(problems, ['spec/tokens.json is missing']);
    });
});

test('collectDistProblems names a missing overlay/05-tokens.css even though nothing references it', () => {
    withTempDir('tn-dist-no-tokens-css-', (dir) => {
        // The page asks for the overlay file only, because the CSS was never generated: the Vite
        // plugin builds its tags from the directory listing, so a missing stylesheet is missing from
        // `<head>` as well. A check phrased as "every reference resolves" would have no reference to
        // fail on - this is why the name is written down in collectDistProblems() by hand.
        const distDirectory = fakeDist(dir, {
            tokensCss: false,
            overlayReferences: ['overlay/50-mobile-layout.css']
        });
        const problems = build.collectDistProblems(distDirectory, ['50-mobile-layout.css']);
        assert.deepEqual(problems, ['overlay/05-tokens.css is missing']);
    });
});
