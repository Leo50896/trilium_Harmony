// QA case T-20-1 — traces to T-20 DoD item 1 in tasks.md v10
// ("`dist` 来自自建构建，且产物非空").
//
// It proves: the packed bundle really sits at
// `entry/src/main/resources/rawfile/standalone/`, that the two files the runtime boots
// from (`index.html`, `sw.js`) are there and are not empty, and that the tree really
// holds executable code (`.js`) and the SQLite engine (`.wasm`).
//
// It deliberately does NOT assert a file count or a byte total. `2551` files /
// `105.7 MB` / the `106.4 MB` HAP are the measured values of ONE build; tasks.md v10
// DoD 1 rules that they be *recorded* and never used as a criterion (QC finding D-4,
// M1-plan.md item T-20-1 asked for exact counts). The measured values are printed as
// diagnostics instead, so a different machine or a different upstream tree cannot turn
// this case red for a reason that is not a defect.
//
// Paths are resolved from this file's own location, so the working directory is
// irrelevant: `qa/T-20/` -> up two levels -> repository root.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, '..', '..');
const DIST_REL = 'entry/src/main/resources/rawfile/standalone';
const distDir = join(repoRoot, 'entry', 'src', 'main', 'resources', 'rawfile', 'standalone');
const indexPath = join(distDir, 'index.html');
const swPath = join(distDir, 'sw.js');

const MISSING_DIST = [
    'no dist at ' + indexPath + '.',
    'T-20 DoD 1 says the bundle comes from our own build and is non-empty;',
    'if it is absent the build did not run or was not copied into rawfile/.',
    'This case fails on purpose instead of skipping - a skipped presence check',
    'reports green while proving nothing.'
].join(' ');

function filesUnder(dir) {
    if (!existsSync(dir)) {
        return [];
    }
    return readdirSync(dir, { recursive: true, withFileTypes: true })
        .filter((entry) => entry.isFile())
        .map((entry) => join(entry.parentPath ?? entry.path, entry.name));
}

test('DoD 1: index.html is packed into rawfile/standalone/ and is not empty', () => {
    assert.ok(existsSync(indexPath), MISSING_DIST);
    assert.ok(statSync(indexPath).isFile(), indexPath + ' exists but is not a regular file');
    assert.ok(statSync(indexPath).size > 0, indexPath + ' is 0 bytes - a packed entry point that is empty cannot boot');
});

test('DoD 1: sw.js is packed into rawfile/standalone/ and is not empty', () => {
    assert.ok(existsSync(indexPath), MISSING_DIST);
    assert.ok(existsSync(swPath),
        swPath + ' is missing. The page registers "./sw.js" with scope "/", so a bundle without it '
        + 'loads but every /api/... request goes to a worker that does not exist (contract web-host.md C1).');
    assert.ok(statSync(swPath).size > 0, swPath + ' is 0 bytes');
});

test('DoD 1: the bundle really holds code (.js) and the SQLite engine (.wasm)', (t) => {
    assert.ok(existsSync(indexPath), MISSING_DIST);
    const files = filesUnder(distDir);
    assert.ok(files.length > 0, 'rawfile/standalone/ holds no file at all: ' + distDir);

    const js = files.filter((file) => file.endsWith('.js'));
    const wasm = files.filter((file) => file.endsWith('.wasm'));
    assert.ok(js.length > 0, 'the bundle emits no .js chunk - the page has nothing to run');
    assert.ok(wasm.length > 0, 'the bundle holds no .wasm - the database (sqlite3.wasm) cannot open without it');

    // Informational only, never asserted: see the header comment and tasks.md v10 DoD 1.
    const bytes = files.reduce((sum, file) => sum + statSync(file).size, 0);
    t.diagnostic(DIST_REL + ': ' + files.length + ' file(s), ' + bytes + ' byte(s) = '
        + (bytes / (1024 * 1024)).toFixed(1) + ' MiB (.js: ' + js.length + ', .wasm: ' + wasm.length + ')'
        + ' - recorded, not asserted');
});
