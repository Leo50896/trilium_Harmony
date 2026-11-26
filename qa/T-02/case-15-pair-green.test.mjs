// Task: T-02 — token module (paired: A writes `qa/T-02/tokens.test.mjs`, B writes
//   `compatibility/build/tokens.mjs`; neither half can see the other while writing).
// Traceability: M0 plan case `C-15` -> T-02 DoD item 6 ("the two halves together: A's tests are green on
//   B's code; B alone exits 0") and DoD item 7 ("commands: node qa/T-02/tokens.test.mjs / the full suite";
//   the half that is not automatable here is the rest of item 6 — the report's red-then-green pair, and
//   the "each commit touched only its own file" boundary — see the note at the bottom).
// Expectation source: docs/tasks/tasks.md v11, T-02's DoD; docs/decisions/adr/0007-tokens-module-interface.md v5 §7.
// It proves: on this tree the paired unit-test half really runs against the product half and passes with a
//   non-zero number of assertions — the green total comes from assertions that ran, not from a file that
//   registered nothing — and that the product module is importable on its own without side effects.
//
// What this case cannot prove, and says so instead of implying otherwise: DoD item 6 also asks for two
// recorded runs (red before B's code, green after) and for a history proof that each half touched only its
// own file. Both live in a report and in git history, not in the tree, so they are human-judged (M0 plan
// §7 item 4 asks the PM to record this in qa/gaps.md). Nothing here can resurrect a run that was never kept.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, '..', '..');

const PAIR_TEST_FILE = 'qa/T-02/tokens.test.mjs';
const PRODUCT_FILE = 'compatibility/build/tokens.mjs';

function runNode(args) {
    const result = spawnSync(process.execPath, args, {
        cwd: repoRoot,
        encoding: 'utf8',
        timeout: 120000,
    });
    assert.equal(result.error, undefined,
        'node could not be started for `node ' + args.join(' ') + '` (' + String(result.error) + ')');
    return result;
}

function tail(text, lines = 25) {
    return String(text).split(/\r?\n/).slice(-lines).join('\n');
}

/** The last `pass N` / `fail N` counter node's reporter printed, or undefined. */
function counter(output, name) {
    const matches = [...String(output).matchAll(new RegExp('(?:^|[^a-z])' + name + ' (\\d+)', 'gm'))];
    return matches.length > 0 ? Number(matches[matches.length - 1][1]) : undefined;
}

test('pair: the unit-test half runs green on the product half, with assertions that ran', () => {
    assert.ok(existsSync(resolve(repoRoot, PAIR_TEST_FILE)),
        PAIR_TEST_FILE + ' is the A half of the pair and must exist; without it the "two independent ' +
            'readings" check has one reading only');

    const result = runNode([PAIR_TEST_FILE]);
    const output = String(result.stdout || '') + String(result.stderr || '');

    assert.equal(result.status, 0,
        '`node ' + PAIR_TEST_FILE + '` exited with ' + result.status + '. ADR 0007 §7 makes this the ' +
            'first place the two halves meet, so a red here is a disagreement between them, not noise:\n' +
            tail(output));

    assert.equal(/^\s*not ok /m.test(output), false,
        'the reporter printed a failing test even though the process exited 0:\n' + tail(output));

    const passed = counter(output, 'pass');
    assert.ok(passed !== undefined,
        'the run printed no `pass N` counter, so this case cannot tell "all tests passed" from "no test ' +
            'ran at all":\n' + tail(output));
    assert.ok(passed > 0,
        'the paired test file must register at least one assertion; a suite that runs zero assertions ' +
            'exits 0 while proving nothing (qa/run-all.ps1 refuses that same shape):\n' + tail(output));

    const failed = counter(output, 'fail');
    if (failed !== undefined) {
        assert.equal(failed, 0, 'the run reported ' + failed + ' failing test(s):\n' + tail(output));
    }
});

test('pair: the product half is importable on its own and exits 0', () => {
    // DoD item 6's second half. A module that only works when a test module drives it is not a module a
    // build step can `import`.
    assert.ok(existsSync(resolve(repoRoot, PRODUCT_FILE)), PRODUCT_FILE + ' must exist');
    const result = runNode([PRODUCT_FILE]);
    assert.equal(result.status, 0,
        '`node ' + PRODUCT_FILE + '` exited with ' + result.status + '; the module must load without the ' +
            'test file beside it:\n' + tail(String(result.stderr || '')));
});
