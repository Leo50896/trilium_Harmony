// QA case T-21-5 (plan `M2-plan.md`, line 33).
// Traceability: T-21 DoD item 6 — "name the QA font-size assertion that has to be relaxed".
//
// What this proves, in one line: the assertion was relaxed to *accept one new shape*, not switched off.
// It accepts both legal shapes and still refuses the two shapes that lose the 15px floor.
//
// Why this is the case that matters after a relaxation: a relaxation is the moment a check stops
// biting, and it stops biting silently. Four stylesheets go through the existing contract suite below —
// the shape T-21 introduced, the absolute shape it replaced, a `max()` whose floor is under 15px, and a
// bare `var()` with no floor at all. The last two are the ones the user's own setting could drive down
// to 12px or to whatever a theme says, which is exactly the readable-text floor the DoD is about.
//
// Each run copies two named files — the contract suite and a broken stylesheet — into a folder
// `mkdtempSync` made, and deletes that folder whether the run passed or threw. The repository is never
// written to.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, '..', '..');
const OVERLAY_REL = join('compatibility', 'overlay', 'standalone', '50-mobile-layout.css');
const OVERLAY_PATH = join(repoRoot, OVERLAY_REL);
const CONTRACT_SUITE = join(repoRoot, 'qa', 'T-05', 'overlay-css-contract.test.mjs');

/** The declaration the whole case is about, as the stylesheet has it today. */
const SHIPPED = 'max(var(--main-font-size, 16px), 15px)';

function readOverlay() {
    assert.ok(existsSync(OVERLAY_PATH), 'the overlay is missing: ' + OVERLAY_PATH);
    return readFileSync(OVERLAY_PATH, 'utf8');
}

/** The stylesheet with the base font-size replaced by `value`. Asserts the replacement happened. */
function withBaseFontSize(css, value) {
    const pattern = /(body\.mobile\s*\{[\s\S]*?font-size:\s*)[^;]+;/;
    assert.match(css, pattern, 'the `body.mobile` rule must carry a `font-size` for this case to rewrite');
    const out = css.replace(pattern, (matched, head) => head + value + ';');
    // The rewrite may legitimately be a no-op when `value` is what the file already says (the control
    // below does exactly that), so the check is that the declaration now reads `value` — not that the
    // text changed.
    assert.equal(out.includes('font-size: ' + value + ';'), true,
        'the rewrite of the base font-size did not land, so the run would prove nothing: ' + value);
    return out;
}

/** Runs the existing contract suite against a copy of the stylesheet in a throwaway tree. */
function runContractOn(cssText) {
    const dir = mkdtempSync(join(tmpdir(), 'qa-t21b-'));
    assert.ok(dir && dir.length > 0, 'mkdtempSync returned nothing usable, so every path below would be wrong');
    try {
        const suiteDir = join(dir, 'qa', 'T-05');
        mkdirSync(suiteDir, { recursive: true });
        mkdirSync(join(dir, 'compatibility', 'overlay', 'standalone'), { recursive: true });
        const suiteCopy = join(suiteDir, basename(CONTRACT_SUITE));
        copyFileSync(CONTRACT_SUITE, suiteCopy);
        writeFileSync(join(dir, OVERLAY_REL), cssText, 'utf8');
        const run = spawnSync(process.execPath, [suiteCopy], { encoding: 'utf8' });
        return { status: run.status, output: (run.stdout ?? '') + (run.stderr ?? '') };
    } finally {
        rmSync(dir, { recursive: true, force: true });
    }
}

function tail(output) {
    return output.trim().split(/\r?\n/).slice(-14).join('\n');
}

test('DoD 6: the stylesheet ships the relaxed shape this case is built around', () => {
    const css = readOverlay();
    assert.equal(css.includes(SHIPPED), true,
        'the base font-size is no longer `' + SHIPPED + '`, so the four shapes below are no longer the ' +
        'four shapes this case was written to separate. Re-read T-21 DoD item 6 before changing it');
});

test('DoD 6: the new max() shape is accepted', () => {
    const run = runContractOn(withBaseFontSize(readOverlay(), SHIPPED));
    assert.equal(run.status, 0,
        'the shape T-21 introduced must pass the relaxed assertion; a red here means the relaxation was ' +
        'undone:\n' + tail(run.output));
});

test('DoD 6: the old absolute shape is still accepted, not judged dead', () => {
    // T-21 DoD item 6's own wording: `max(var(--main-font-size…), <N>px)` **or** an absolute value of
    // 15px or more. Refusing the absolute form would make a future theme's plain `16px` illegal.
    const run = runContractOn(withBaseFontSize(readOverlay(), '15px'));
    assert.equal(run.status, 0,
        'an absolute 15px is a legal shape under the relaxed assertion; a red here means the relaxation ' +
        'narrowed to only the new form:\n' + tail(run.output));
});

test('DoD 6: a max() whose floor is under 15px is still refused', () => {
    const run = runContractOn(withBaseFontSize(readOverlay(), 'max(var(--main-font-size, 16px), 12px)'));
    assert.notEqual(run.status, 0,
        'the relaxed assertion accepted a 12px floor. The floor exists so the smallest theme setting ' +
        'cannot take the note text under 15px, and 12px is exactly what it is there to stop:\n' + tail(run.output));
});

test('DoD 6: a bare var() with no floor at all is still refused', () => {
    const run = runContractOn(withBaseFontSize(readOverlay(), 'var(--main-font-size)'));
    assert.notEqual(run.status, 0,
        'the relaxed assertion accepted `var(--main-font-size)` with no floor. That is the T-21 defect in ' +
        'the other direction: a theme shipping `--main-font-size: small` would shrink the tree, the title ' +
        'bar and the editor together, and no screenshot would show which rule did it:\n' + tail(run.output));
});
