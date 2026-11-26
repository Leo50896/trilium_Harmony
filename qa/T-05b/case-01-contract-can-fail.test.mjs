// QA case T-05-1 (plan `M2-plan.md`, line 14).
// Traceability: T-05 DoD items 1, 3 and 4a — "every selector starts with `body.mobile`", "no bare
// `env(`", "at least three 44px-level minimum sizes".
//
// What this proves, in one line: the contract suite that guards those three items is not spinning in
// place — break the stylesheet and it really goes red.
//
// Why a mutation at all: `qa/T-05/overlay-css-contract.test.mjs` is a text check. A text check that
// has never been seen red can only prove that a grep ran, not that the grep would notice the defect
// it was written for. The three breakages below are the three ways the file can be wrong while the
// suite still looks green:
//
//   1. a selector inside the `@media` block loses its `body.mobile` prefix, so the rule leaks into the
//      desktop layout;
//   2. a safe-area read degrades to a bare `env()`, which silently ignores the value the host injects
//      (web-host.md C2, written by T-06);
//   3. every 44px-level minimum drops under the fingertip size, which no screenshot ever shows.
//
// How the breakage happens without writing in the repository: the contract suite resolves its own
// repository root from its own file location (`resolve(here, '..', '..')`). So a throwaway tree of
// three named files — the suite, and the stylesheet — is enough: copy both into a folder
// `mkdtempSync` made for this case, run the copy of the suite against the broken copy of the
// stylesheet, and delete that one folder in a `finally`. The repository is never opened for writing,
// and no other agent's working tree is touched.
//
// The bottom-inset guard's floor used to be the literal `12px` in this file's copy of the value. T-04
// moved it into `compatibility/spec/tokens.json` as `bottombar.offset`, so the stylesheet now reads
// `var(--tn-bottombar-offset-floor)` (tokens-spec v8 section 4, row 13) and the guarded form below is
// assembled from that token's own `cssVar`. The token's value is not restated here: `qa/T-04`'s own
// case pins `token.value` to the `v0.1.0` literal (DoD 4, zero visual change), and CRD 0008 is what
// moved this case onto the table.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { findToken, readTokens } from '../../compatibility/build/tokens.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, '..', '..');

/** The one table the sizes live in now (`docs/design/api/tokens-spec.md` v8). Read, never copied. */
const TOKENS = readTokens(join(repoRoot, 'compatibility', 'spec', 'tokens.json'));

/** The `cssVar` of the token named `name`; a slot that is gone is a failure, not a silent skip. */
function cssVarOf(name) {
    const token = findToken(TOKENS, name);
    assert.ok(token, 'tokens.json declares no `' + name + '`, so the value the overlay reads has no home ' +
        '(E_UNKNOWN_SLOT, tokens-spec v8 section Rules)');
    return token.cssVar;
}

/** The suite under test. It is copied, never modified, and never run from its own folder here. */
const CONTRACT_SUITE = join(repoRoot, 'qa', 'T-05', 'overlay-css-contract.test.mjs');

/** The stylesheet that suite reads, relative to the repository root. */
const OVERLAY_REL = join('compatibility', 'overlay', 'standalone', '50-mobile-layout.css');

const OVERLAY_PATH = join(repoRoot, OVERLAY_REL);

function readOverlay() {
    const text = readFileSync(OVERLAY_PATH, 'utf8');
    assert.ok(text.trim().length > 0, 'the overlay is empty: ' + OVERLAY_PATH);
    return text;
}

/**
 * Runs the *existing* contract suite against a copy of the stylesheet in a throwaway tree.
 *
 * Returns `{ status, output }`. `status === 0` means the suite passed on that stylesheet text;
 * anything else means it refused it. Every file the suite needs is named here, one by one: the suite
 * itself and the stylesheet. Nothing else is copied, `.git` and `node_modules` are never touched, and
 * the folder is the one `mkdtempSync` printed — never a path assembled by hand.
 */
function runContractOn(cssText) {
    const dir = mkdtempSync(join(tmpdir(), 'qa-t05b-'));
    assert.ok(dir && dir.length > 0, 'mkdtempSync returned nothing usable, so every path below would be wrong');
    try {
        const suiteDir = join(dir, 'qa', 'T-05');
        const overlayDir = join(dir, 'compatibility', 'overlay', 'standalone');
        mkdirSync(suiteDir, { recursive: true });
        mkdirSync(overlayDir, { recursive: true });
        const suiteCopy = join(suiteDir, basename(CONTRACT_SUITE));
        copyFileSync(CONTRACT_SUITE, suiteCopy);
        writeFileSync(join(dir, OVERLAY_REL), cssText, 'utf8');

        const run = spawnSync(process.execPath, [suiteCopy], { encoding: 'utf8' });
        return {
            status: run.status,
            output: (run.stdout ?? '') + (run.stderr ?? '')
        };
    } finally {
        rmSync(dir, { recursive: true, force: true });
    }
}

/** The last few lines of a failing run, so a red shows which assertion fired. */
function tail(output) {
    return output.trim().split(/\r?\n/).slice(-14).join('\n');
}

test('control: the unbroken stylesheet passes the contract suite, so a red below means the breakage', () => {
    const css = readOverlay();
    const run = runContractOn(css);
    assert.equal(run.status, 0,
        'the contract suite must pass on the stylesheet as committed; without this control a broken ' +
        'copy of the suite would make every mutation below look red for the wrong reason:\n' + tail(run.output));
});

test('DoD 1: dropping `body.mobile ` from a selector inside @media makes the suite red', () => {
    const css = readOverlay();
    // The rule T-22 added, which lives inside `@media (max-width: 991px)`. It is chosen on purpose:
    // if the suite only scanned top-level rules, this breakage would slip through and the check would
    // be green on a file whose rule has already leaked into the 992px-and-up tablet layout.
    const broken = css.replace('body.mobile .ck-content .table {', '.ck-content .table {');
    assert.notEqual(broken, css,
        'the mutation did not apply: `body.mobile .ck-content .table {` must exist in the overlay, or ' +
        'this case can no longer prove anything');

    const run = runContractOn(broken);
    assert.notEqual(run.status, 0,
        'the contract suite stayed green on a selector that does not start with `body.mobile`, so DoD 1 ' +
        'is not actually enforced (a rule inside @media may not be scanned):\n' + tail(run.output));
});

test('DoD 3: a bare env() makes the suite red', () => {
    const css = readOverlay();
    // The bottom reserve: the one place the overlay reads the gesture strip's inset. Reading `env()`
    // on its own ignores `--safe-area-inset-bottom`, which is the value T-06 actually writes. Its floor
    // is the token `bottombar.offset` (tokens-spec v8 section 4, row 13), so the guarded form is built
    // from that token's `cssVar` rather than from the `12px` this case used to spell out.
    const guarded = 'max(var(--safe-area-inset-bottom, env(safe-area-inset-bottom)), var(' +
        cssVarOf('bottombar.offset') + '))';
    const occurrences = css.split(guarded).length - 1;
    assert.ok(occurrences >= 1, 'the guarded bottom-inset form is not in the overlay any more: ' + guarded);

    const broken = css.replace(guarded, 'env(safe-area-inset-bottom)');
    assert.notEqual(broken, css, 'the mutation did not apply');

    const run = runContractOn(broken);
    assert.notEqual(run.status, 0,
        'the contract suite stayed green on a bare `env()`, so DoD 3 is not actually enforced:\n' + tail(run.output));
});

test('DoD 4a: dropping every 44px-level minimum under 44px makes the suite red', () => {
    const css = readOverlay();
    const minimums = css.match(/min-(?:width|height): 44px/g) ?? [];
    // More than one: a single edit would leave the count above three and the suite would be right to
    // stay green. The defect this item exists for is "no 44px target is left", so all of them go.
    assert.ok(minimums.length >= 3,
        'expected at least three `min-(width|height): 44px` declarations in the overlay, found ' +
        minimums.length + ' — either the sizes changed or this case can no longer break them');

    const broken = css.replace(/min-(width|height): 44px/g, 'min-$1: 38px');
    assert.notEqual(broken, css, 'the mutation did not apply');

    const run = runContractOn(broken);
    assert.notEqual(run.status, 0,
        'the contract suite stayed green with every touch target under 44px, so DoD 4a is not actually ' +
        'enforced:\n' + tail(run.output));
});
