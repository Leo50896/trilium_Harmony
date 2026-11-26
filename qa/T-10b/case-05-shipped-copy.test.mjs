// QA case T-10b-05 (M3 round).
// Traceability: **T-10 DoD item 5** — "`run-all` 全绿" and, in the same breath, the reason the milestone
//   says the HAP is rebuilt: a stylesheet that is only correct in `compatibility/overlay/` reaches the
//   phone through `rawfile/standalone/overlay/`, which the build copies (`compatibility/README.md`,
//   `build-standalone.mjs`). DoD 3 ("能填完并提交") is measured on the device, and it is measured on the
//   copy, not on this source file.
//
// What this proves, in one line: for every overlay file T-10 adds to the page — and the one T-51 adds —
// the copy the HAP ships is byte-identical to the source it was built from, and the copy is present — so
// "the page looked right in the repository" and "the page looked right on the phone" cannot be two
// different facts. (T-51, 2026-11-19: the two files T-11 used to add here, `70-sync-status.js` and
// `71-sync-status.css`, were deleted with the sync status UI; the one non-UI half of the first moved to
// `72-sync-destination.js`, which is what this list now carries. Nothing else was dropped.)
//
// Why this is not the build, and not a repeat of `qa/T-01/case-1`: nothing here compiles, installs or
// spawns anything (`qa/gaps.md` G6). It compares two files that both already exist. What it catches is
// the ordinary mistake: edit the overlay, run the suite, see green, forget `build-standalone.mjs`, and
// then test the device against last week's CSS. The suite stays fast and the failure names the file.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, '..', '..');
const SOURCE_DIR = join(repoRoot, 'compatibility', 'overlay', 'standalone');
const SHIPPED_DIR = join(repoRoot, 'entry', 'src', 'main', 'resources', 'rawfile', 'standalone', 'overlay');

/** The files M3 adds to the page, and the task each one belongs to. */
const OVERLAYS = [
    { name: '55-mobile-sync.css', task: 'T-10' },
    { name: '72-sync-destination.js', task: 'T-51' },
    { name: '30-bridge-http.js', task: 'T-09' }
];

function sha256(path) {
    return createHash('sha256').update(readFileSync(path)).digest('hex');
}

test('T-10 DoD 5: each M3 overlay file is present in the shipped bundle', () => {
    const missing = OVERLAYS
        .filter((entry) => !existsSync(join(SHIPPED_DIR, entry.name)))
        .map((entry) => entry.task + ' / ' + entry.name + ' is not under ' + SHIPPED_DIR);
    assert.deepEqual(missing, [],
        'the page only ever loads what the HAP carries; a file that is missing here has no effect on ' +
        'the device no matter how correct it is: ' + missing.join(' | '));
});

test('T-10 DoD 5: the shipped copy is byte-identical to its source', () => {
    const drifted = [];
    for (const entry of OVERLAYS) {
        const sourcePath = join(SOURCE_DIR, entry.name);
        const shippedPath = join(SHIPPED_DIR, entry.name);
        assert.ok(existsSync(sourcePath), 'the source file is missing: ' + sourcePath);
        assert.ok(existsSync(shippedPath), 'the shipped copy is missing: ' + shippedPath);
        if (sha256(sourcePath) !== sha256(shippedPath)) {
            drifted.push(entry.task + ' / ' + entry.name + ' — source ' + sha256(sourcePath).slice(0, 12) +
                ' vs shipped ' + sha256(shippedPath).slice(0, 12));
        }
    }
    assert.deepEqual(drifted, [],
        'the bundle was not rebuilt after this file changed, so the device is being tested against the ' +
        'previous version: ' + drifted.join(' | '));
});

test('T-10 DoD 5: the shipped copy of the sync skin is the one the 44px rules are in', () => {
    // A narrower check than the hash, kept because it says *what* would be missing on the device if the
    // copies ever drift: the whole of DoD 2 lives in these declarations.
    const shipped = readFileSync(join(SHIPPED_DIR, '55-mobile-sync.css'), 'utf8');
    assert.ok((shipped.match(/min-height:\s*44px/g) || []).length >= 3,
        'the shipped stylesheet has fewer 44px rules than the source: the phone would draw the page ' +
        'at the sizes this task measured as unusable');
    assert.equal(shipped.includes('test-sync-button'), true,
        'and it still anchors on the page\'s submit button');
});

test('T-10 DoD 5: the injection order the page relies on still puts this skin after the layout one', () => {
    // `compatibility/README.md`: `*.css` under `overlay/standalone/` is injected in name order. T-10's
    // file is 55 and the layout skin is 50, so the sync page's rules come later and win ties; if the
    // number ever moved below 50 that assumption would silently reverse.
    const cssNames = OVERLAYS.map((entry) => entry.name).filter((name) => name.endsWith('.css'));
    for (const name of cssNames) {
        const prefix = Number.parseInt(name, 10);
        assert.equal(Number.isNaN(prefix), false, 'the load order is the number prefix: ' + name);
        assert.ok(prefix > 50,
            name + ' loads before 50-mobile-layout.css, which inverts the order this task assumed');
    }
    const js = OVERLAYS.map((entry) => entry.name).filter((name) => name.endsWith('.js'));
    for (const name of js) {
        assert.ok(Number.parseInt(name, 10) < 80,
            name + ' has to load before the bundle\'s entry script, which the overlay README pins');
    }
});
