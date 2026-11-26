// Task: T-03 - the packing step: generated token CSS, the packed token table, LF normalization.
// Traceability: T-03 DoD 4 ("put a CRLF copy into the overlay (temporary tree) and the product has no
//   `\r`"). Contract: ADR 0006 v3 option A - every overlay text file (`*.css` / `*.js` / `*.json` /
//   `*.md`) is normalized through `inject.mjs`'s `normalizeText` on the way into `dist/overlay/`, and
//   everything else is copied byte for byte.
// It proves: the line-ending rule is applied by the copy step and not by luck of this checkout - a CRLF
//   checkout packs the same bytes as an LF one - and that the assertion would notice if it stopped.
//
// How the "this can go red" half is manufactured without writing in the repository: the three files the
//   packing step is built from (`inject.mjs`, `tokens.mjs`, `build-standalone.mjs`) and the table are
//   copied into a folder `mkdtempSync` made, `normalizeText` is turned into the identity in that copy,
//   and the same `copyOverlayTree` call is made there. The break lives in the throwaway copy, the
//   repository is never written to, and the folder is removed in a `finally` whether the case passes or
//   throws. That proves the green above is not a property of the assertion being unable to see a CR.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
    copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { copyOverlayTree } from '../../compatibility/build/build-standalone.mjs';
import { normalizeText } from '../../compatibility/build/inject.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, '..', '..');
const overlaySourceDir = join(repoRoot, 'compatibility', 'overlay', 'standalone');
const packedOverlayDir = join(
    repoRoot, 'entry', 'src', 'main', 'resources', 'rawfile', 'standalone', 'overlay'
);
const manifestPath = join(repoRoot, 'compatibility', 'dist-manifest.sha256');

/** Which overlay files count as text and are therefore normalized (ADR 0006, same list as the build). */
const TEXT_EXTENSIONS = ['.css', '.js', '.json', '.md'];

/** Every regular file under `dir`, as forward-slash paths relative to it, sorted. */
function listFiles(dir) {
    const out = [];
    for (const entry of readdirSync(dir, { recursive: true, withFileTypes: true })) {
        if (!entry.isFile()) {
            continue;
        }
        const absolute = join(entry.parentPath ?? entry.path, entry.name);
        out.push(absolute.slice(dir.length + 1).split('\\').join('/'));
    }
    return out.sort();
}

/**
 * The paths of the text files under `dir` that still contain a carriage return.
 *
 * This is the whole judgement of DoD 4 written as a function, so the negative proof below can point at
 * it: a check that cannot list a CR has nothing to say about a build that stopped normalizing.
 */
function filesWithCr(dir) {
    const offenders = [];
    for (const relativePath of listFiles(dir)) {
        if (!TEXT_EXTENSIONS.some((extension) => relativePath.endsWith(extension))) {
            continue;
        }
        if (readFileSync(join(dir, ...relativePath.split('/'))).includes(0x0d)) {
            offenders.push(relativePath);
        }
    }
    return offenders;
}

/** A CRLF re-save of `text` - what an editor, a zip, or a Windows checkout does to a file. */
function toCrlf(text) {
    return text.split('\n').join('\r\n');
}

test('DoD 4: normalizeText turns a CRLF line into an LF line, verbatim', () => {
    // The DoD names this exact string. `'a\r\nb' -> 'a\nb'` is the smallest statement of the rule; the
    // tree-level assertions below are the same rule applied to files, and this pins the function they
    // all lean on.
    assert.equal(normalizeText('a\r\nb'), 'a\nb');
    assert.equal(normalizeText('a\rb'), 'a\nb', 'a lone CR is a line ending too, not data');
    assert.equal(normalizeText('a\nb'), 'a\nb', 'and an LF file is left alone');
});

test('DoD 4: a CRLF overlay packs to the same bytes as an LF one, with no CR left', () => {
    // Real overlay files, so the assertion is about the files that ship rather than about a fixture.
    // `05-tokens.css` is skipped on purpose: it is generated from the table before the build, so there
    // is no hand-edited copy of it to re-save.
    const victims = readdirSync(overlaySourceDir)
        .filter((name) => TEXT_EXTENSIONS.some((extension) => name.endsWith(extension)))
        .filter((name) => name !== '05-tokens.css')
        .sort()
        .slice(0, 4);
    assert.ok(victims.length >= 3,
        'compatibility/overlay/standalone/ must hold at least three text files to re-save; found '
        + victims.length);

    const dir = mkdtempSync(join(tmpdir(), 'qa-t03-crlf-'));
    try {
        assert.ok(dir.length > 0, 'mkdtempSync returned nothing usable, so every path below would be wrong');
        const sourceDir = join(dir, 'standalone');
        const distDir = join(dir, 'dist', 'overlay');
        mkdirSync(sourceDir, { recursive: true });

        for (const name of victims) {
            const original = readFileSync(join(overlaySourceDir, name), 'utf8');
            writeFileSync(join(sourceDir, name), toCrlf(original), 'utf8');
            // The fixture has to actually be CRLF, or the assertion below would be about an LF file.
            assert.equal(readFileSync(join(sourceDir, name), 'utf8').includes('\r\n'), true,
                name + ' was not re-saved with CRLF, so this run would prove nothing');
        }

        copyOverlayTree(sourceDir, distDir);

        const offenders = filesWithCr(distDir);
        assert.deepEqual(offenders, [],
            'the packing step let CR through for: ' + offenders.join(', ') + '. Every overlay text file '
            + 'is normalized by ADR 0006; a CRLF checkout would otherwise produce a different '
            + 'dist-manifest.sha256 on every machine');

        for (const name of victims) {
            const packed = readFileSync(join(distDir, name), 'utf8');
            const fromLfCheckout = normalizeText(readFileSync(join(overlaySourceDir, name), 'utf8'));
            assert.equal(packed, fromLfCheckout,
                name + ' packed from a CRLF copy differs from the same file packed from this LF '
                + 'checkout. That is the whole rule of ADR 0006: the manifest must not follow the '
                + "checkout's line endings");
        }
        console.log('CRLF re-save of ' + victims.length + ' overlay file(s) -> 0 file(s) with CR');
    } finally {
        rmSync(dir, { recursive: true, force: true });
    }
});

test('DoD 4: the packed bundle and the manifest carry no CR at all', () => {
    assert.equal(existsSync(packedOverlayDir), true,
        'no packed overlay at ' + packedOverlayDir + '; this is the "not built" red of qa/gaps.md G31 - '
        + 'run `node compatibility/build/build-hap.mjs`, then re-run this case');

    const packedOffenders = filesWithCr(packedOverlayDir);
    assert.deepEqual(packedOffenders, [],
        'the packed bundle has CR in: ' + packedOffenders.join(', ') + '. These are the bytes that ship '
        + 'and the bytes the manifest hashes');

    assert.equal(existsSync(manifestPath), true, 'no manifest at ' + manifestPath);
    assert.equal(readFileSync(manifestPath).includes(0x0d), false,
        'compatibility/dist-manifest.sha256 contains a CR; it is written by the build with LF and is '
        + 'checked by .gitattributes as `*.sha256 text eol=lf` (T-07)');

    console.log('packed overlay: ' + listFiles(packedOverlayDir).length + ' file(s), 0 with CR; '
        + 'manifest: 0 CR');
});

test('DoD 4 can fail: with normalization turned off, the same check reports the CR', async () => {
    // The throwaway copy. Only the four things the packing step reads are copied, by name: the two
    // modules `build-standalone.mjs` imports, itself, and the token table. No `.git`, no
    // `node_modules`, no `.env` - and nothing from `qa/`, so the copy cannot recurse into this case.
    const dir = mkdtempSync(join(tmpdir(), 'qa-t03-crlf-broken-'));
    try {
        assert.ok(dir.length > 0, 'mkdtempSync returned nothing usable');
        const buildDir = join(dir, 'compatibility', 'build');
        mkdirSync(buildDir, { recursive: true });
        mkdirSync(join(dir, 'compatibility', 'spec'), { recursive: true });
        copyFileSync(join(repoRoot, 'compatibility', 'build', 'inject.mjs'), join(buildDir, 'inject.mjs'));
        copyFileSync(join(repoRoot, 'compatibility', 'build', 'tokens.mjs'), join(buildDir, 'tokens.mjs'));
        copyFileSync(join(repoRoot, 'compatibility', 'build', 'build-standalone.mjs'),
            join(buildDir, 'build-standalone.mjs'));
        copyFileSync(join(repoRoot, 'compatibility', 'spec', 'tokens.json'),
            join(dir, 'compatibility', 'spec', 'tokens.json'));

        // Break the copy's `normalizeText` into the identity. The anchor is the function's own
        // declaration line; if it has moved, this case says so instead of silently proving nothing.
        const injectCopyPath = join(buildDir, 'inject.mjs');
        const source = readFileSync(injectCopyPath, 'utf8');
        const start = source.indexOf('export function normalizeText(text) {');
        assert.ok(start >= 0,
            'inject.mjs no longer declares `export function normalizeText(text) {`, so this case cannot '
            + 'build the broken copy it needs. The function is the packing step\'s whole line-ending rule '
            + '- if it was renamed, this case has to be updated rather than left green');
        const end = source.indexOf('\n}\n', start);
        assert.ok(end > start, 'could not find the end of normalizeText() in the copied inject.mjs');
        const patched = source.slice(0, start)
            + 'export function normalizeText(text) {\n    return text;\n}\n'
            + source.slice(end + '\n}\n'.length);
        assert.notEqual(patched, source, 'the patched copy is identical to the original');
        writeFileSync(injectCopyPath, patched, 'utf8');

        const broken = await import(pathToFileURL(join(buildDir, 'build-standalone.mjs')).href
            + '?broken-normalize=' + Date.now());
        const brokenInject = await import(pathToFileURL(injectCopyPath).href
            + '?broken-normalize=' + Date.now());
        assert.equal(brokenInject.normalizeText('a\r\nb'), 'a\r\nb',
            'the copied normalizeText is still normalizing, so the broken run below would be green for '
            + 'the wrong reason');

        const sourceDir = join(dir, 'standalone');
        const distDir = join(dir, 'dist', 'overlay');
        mkdirSync(sourceDir, { recursive: true });
        writeFileSync(join(sourceDir, '50-mobile-layout.css'), 'a {\r\n    color: red;\r\n}\r\n', 'utf8');
        broken.copyOverlayTree(sourceDir, distDir);

        const offenders = filesWithCr(distDir);
        assert.deepEqual(offenders, ['50-mobile-layout.css'],
            'with normalization turned off the packing step must leave a CR that this case\'s own check '
            + 'lists - otherwise the green assertions above are green because the check is blind. Got: '
            + JSON.stringify(offenders));
        console.log('normalization turned off in the throwaway copy -> check reports '
            + offenders.join(', ') + ' (so the green runs above really depend on the rule)');
    } finally {
        rmSync(dir, { recursive: true, force: true });
    }
});
