// Unit case T-23 - what the dist manifest's own header claims, and where the claim is written down.
//
// Why this exists. The manifest `compatibility/dist-manifest.sha256` used to open with
// "what was packed into the HAP", which is more than the file covers: it lists
// `entry/src/main/resources/rawfile/standalone/` and nothing else - not the host's ArkTS,
// `module.json5`, the permissions or the signing (T-23). A header is a claim, and this one was
// claiming things nobody had hashed.
//
// Two places write it down, and that is the whole point of the case: the generator
// (`compatibility/build/build-standalone.mjs`) and the document a reader opens first
// (`compatibility/README.md`). Changing only the README leaves the generated file saying the old
// thing, and changing only the generator leaves the explanation disagreeing with it. So both are
// asserted against the same three facts, and the manifest is read as generated - not as written.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, '..', '..');
const manifestPath = join(repoRoot, 'compatibility', 'dist-manifest.sha256');
const generatorPath = join(repoRoot, 'compatibility', 'build', 'build-standalone.mjs');
const readmePath = join(repoRoot, 'compatibility', 'README.md');

/** What the header must say the record is about. */
const CLAIM = 'web bundle';
/** The claim this file used to make, and may never make again: it describes more than the list. */
const REFUSED_CLAIM = 'packed into the HAP';
/** What the record actually covers, and the one directory it may name as its target. */
const COVERED = 'rawfile/standalone/';

function read(path, what) {
    assert.ok(existsSync(path), 'the ' + what + ' is missing: ' + path);
    return readFileSync(path, 'utf8');
}

/** The `#` lines at the top of the manifest - the header, which `verify-dist-manifest.mjs` skips. */
function manifestHeader() {
    const lines = read(manifestPath, 'dist manifest').split(/\r?\n/);
    const header = [];
    for (const line of lines) {
        if (line.length === 0 || !line.startsWith('#')) {
            break;
        }
        header.push(line);
    }
    return header.join('\n');
}

// ---------------------------------------------------------------------------
// DoD 1 - the header says the web bundle, in all three places
// ---------------------------------------------------------------------------

test('DoD 1: the generated manifest header names the web bundle and never claims the HAP', () => {
    const header = manifestHeader();

    assert.equal(header.includes(CLAIM), true,
        'the manifest header must say what it is: "' + CLAIM + '". Header was:\n' + header);
    assert.equal(header.includes(REFUSED_CLAIM), false,
        'the manifest does not cover the HAP - it covers one rawfile directory - so its header may ' +
        'not claim the HAP. Header was:\n' + header);
    assert.equal(header.includes(COVERED), true,
        'the header must name the directory the list actually covers (' + COVERED + '). Header was:\n' + header);
});

test('DoD 1: the generator writes that same header, so the next build keeps it', () => {
    // The manifest is a build product: a case that only reads it passes until somebody rebuilds.
    // The wording has to live in the generator as well, or the next `build-standalone.mjs` run
    // silently puts the old claim back.
    //
    // Only the header LITERALS are judged - the lines that start a `'# Trilium …'` string. The
    // generator's own comment explains what the header used to say and why it moved, and naming
    // the old wording there is the opposite of a defect.
    const generator = read(generatorPath, 'manifest generator');
    const literals = generator
        .split(/\r?\n/)
        .filter((line) => line.includes("'# Trilium "));

    assert.equal(literals.length >= 1, true,
        'build-standalone.mjs must write the manifest header itself, in the same words');
    assert.equal(literals[0].includes(CLAIM), true,
        'the generated header must name "' + CLAIM + '". It reads: ' + literals[0].trim());
    for (const literal of literals) {
        assert.equal(literal.includes(REFUSED_CLAIM), false,
            'a generated header still claims the HAP: ' + literal.trim());
    }
});

test('DoD 1: the README says the same thing as the generated header', () => {
    // The README is the human-readable half. The reason the task changes both is exactly this:
    // a reader who opens the document must not be told something the file beside it denies.
    const readme = read(readmePath, 'compatibility README');

    assert.equal(readme.includes(CLAIM), true,
        'compatibility/README.md must name the record as "' + CLAIM + '", the same words the manifest uses');
    assert.equal(readme.includes(COVERED), true,
        'compatibility/README.md must say what the record covers (' + COVERED + ')');
    assert.equal(readme.includes('.ets'), true,
        'compatibility/README.md must say what the record does NOT cover - the host\'s .ets among it');
});
