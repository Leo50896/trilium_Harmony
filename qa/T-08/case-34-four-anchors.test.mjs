// Task: T-08 - the seconds-level preflight in the default test command.
// Traceability: T-08 DoD item 1 ("each of the four anchors hits exactly once; a 0-hit or a 2-hit copy
//   is red and prints the anchor id and the file").
// It proves: the four `upstream.json` anchors are still written against text that exists in the
//   upstream tree exactly once - so no anchor silently does nothing and none can rewrite the wrong
//   candidate - and that the build's own guard is what turns 0 hits or 2 hits into a red run that
//   names both the anchor id and the file.
//
// Where the text is counted, and why not in the packed bundle. An anchor's `find` block is upstream
// source text (TypeScript / TSX). The build replaces it in memory before Vite ever sees it
// (`compatibility/build/inject.mjs`, ADR 0003), so by design the find text does not survive into
// `entry/src/main/resources/rawfile/standalone/` - measured on 2026-11-23: 0 hits for all five find
// blocks over all 2563 packed files. Counting the find text there would therefore assert the
// opposite of what the mechanism does. The authoritative copy of the text an anchor is written
// against is the upstream tree `Trilium-0.107.0/Trilium-0.107.0/` (`apps/`, `packages/`), and that is
// what this case counts - through the same loader (`loadInjections`) and the same counter
// (`countHits`) the build uses, so the case cannot disagree with the build about either.
//
// The red half needs no copy of the 110 MB tree: `applyInjections` is the product's own guard, and
// it throws on anything but exactly one hit. Feeding it three in-memory copies of one anchor's text
// (once, zero times, twice) shows the three outcomes without writing inside the repository.
//
// The upstream root follows `TRILIUM_FETCH_DIR` - the same variable `qa/T-08/preflight.test.mjs` reads
// - so a scratch checkout with its source outside the repository can still run this case, and so the
// 0-hit red below can be manufactured on a throwaway tree.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { applyInjections, countHits, loadInjections } from '../../compatibility/build/inject.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, '..', '..');
const upstreamJsonPath = join(repoRoot, 'compatibility', 'build', 'upstream.json');
const upstreamJson = JSON.parse(readFileSync(upstreamJsonPath, 'utf8'));
const upstreamRoot = join(
    process.env.TRILIUM_FETCH_DIR ? resolve(process.env.TRILIUM_FETCH_DIR) : repoRoot,
    ...upstreamJson.upstream.directory.split('/')
);

/** The per-case budget T-08 DoD item 3 sets for every preflight check. */
const CASE_BUDGET_MS = 5000;

/** The four anchor ids T-08 DoD item 1 names. Printed only - a rename must not silently lose one. */
const ANCHOR_COUNT_FLOOR = 4;

const injections = await loadInjections(upstreamJsonPath);
const enabled = injections.filter((entry) => entry.enabled === true);

/** The anchor text one entry block is written against, plus the entry narrowed to that block. */
function onlyBlock(entry, block) {
    return {
        id: entry.id,
        file: entry.file,
        enabled: true,
        find: [entry.find[block]],
        replace: [entry.replace[block]]
    };
}

test('T-08 DoD item 1: the four anchors hit exactly once in the upstream text they name', () => {
    const startedAt = Date.now();

    // A missing source tree is a red run with the command that fixes it - never a skip. Skipping here
    // is the failure the whole task exists to prevent: a preflight that has nothing to check would
    // print a green total and protect nothing.
    assert.ok(existsSync(upstreamRoot),
        'the upstream source tree is missing at ' + upstreamRoot + '; run `node compatibility/build/'
        + 'fetch-upstream.mjs` - this case does not skip and it does not pass without it');

    assert.ok(enabled.length >= ANCHOR_COUNT_FLOOR,
        'upstream.json must carry at least the four anchors T-08 names; it has ' + enabled.length
        + ' enabled (' + enabled.map((entry) => entry.id).join(', ') + ')');
    console.log('anchors: ' + enabled.map((entry) => entry.id).join(', '));

    const problems = [];
    let blocks = 0;
    for (const entry of enabled) {
        // `loadInjections` resolves the hook a `{"hook": "..."}` replacement points at, so an anchor
        // whose hook is missing or exports no `replace` fails here rather than in a build.
        assert.equal(entry.replace.length, entry.find.length,
            'anchor "' + entry.id + '" resolved ' + entry.replace.length + ' replacement block(s) for '
            + entry.find.length + ' find block(s); they are paired by position');

        const file = join(upstreamRoot, ...entry.file.split('/'));
        let source;
        try {
            source = readFileSync(file, 'utf8');
        } catch (error) {
            problems.push('anchor "' + entry.id + '": cannot read ' + entry.file + ' ('
                + (error.code ?? error.message) + ')');
            continue;
        }
        for (const [block, find] of entry.find.entries()) {
            const hits = countHits(source, find);
            blocks += 1;
            console.log('anchor "' + entry.id + '" block ' + block + ': ' + hits + ' hit(s) in ' + entry.file);
            if (hits !== 1) {
                // The pair "which anchor" + "which file" is what DoD item 1 asks the red to print: the
                // hit count alone does not say where to look, and the file alone does not say which of
                // the two blocks in `main.ts` drifted.
                problems.push('anchor "' + entry.id + '" block ' + block + ' hits ' + hits
                    + ' time(s) in ' + entry.file + ', expected exactly 1');
            }
        }
    }

    assert.deepEqual(problems, [],
        'every anchor block must hit exactly once:\n' + problems.join('\n'));
    console.log('anchor blocks checked: ' + blocks + ' over ' + enabled.length + ' anchor(s)');

    const elapsedMs = Date.now() - startedAt;
    console.log('anchor check: ' + elapsedMs + ' ms (budget ' + CASE_BUDGET_MS + ' ms)');
    assert.ok(elapsedMs <= CASE_BUDGET_MS,
        'the anchor check took ' + elapsedMs + ' ms, over the ' + CASE_BUDGET_MS + ' ms budget');
});

test('T-08 DoD item 1: the build transform replaces the anchor text instead of keeping both versions', () => {
    // One hit is only half the contract. The other half is that the replacement actually lands: a
    // guard that accepted one hit and then inserted nothing would still let the packed bundle keep
    // upstream's code, which is the silent no-op the anchor mechanism exists to rule out.
    const startedAt = Date.now();
    const byFile = new Map();
    for (const entry of enabled) {
        if (!byFile.has(entry.file)) {
            byFile.set(entry.file, []);
        }
        byFile.get(entry.file).push(entry);
    }

    for (const [file, entries] of byFile) {
        const source = readFileSync(join(upstreamRoot, ...file.split('/')), 'utf8');
        const transformed = applyInjections(source, entries);
        for (const entry of entries) {
            for (const [block, find] of entry.find.entries()) {
                assert.equal(countHits(transformed, find), 0,
                    'anchor "' + entry.id + '" block ' + block + ' is still in ' + file + ' after the '
                    + 'transform; the build would ship upstream\'s block as well as the replacement');
            }
            for (const [block, replacement] of entry.replace.entries()) {
                const landed = countHits(transformed, replacement);
                assert.ok(landed >= 1,
                    'anchor "' + entry.id + '" block ' + block + ' replaced nothing in ' + file
                    + ': the replacement text is not there after the transform');
                console.log('anchor "' + entry.id + '" block ' + block + ': find hits 0, replacement hits '
                    + landed + ' in ' + entry.file);
            }
        }
    }

    const elapsedMs = Date.now() - startedAt;
    console.log('transform check: ' + elapsedMs + ' ms (budget ' + CASE_BUDGET_MS + ' ms)');
    assert.ok(elapsedMs <= CASE_BUDGET_MS,
        'the transform check took ' + elapsedMs + ' ms, over the ' + CASE_BUDGET_MS + ' ms budget');
});

test('T-08 DoD item 1: 0 hits and 2 hits are red, and the failure names the anchor id and the file', () => {
    const startedAt = Date.now();

    // One single-block anchor stands in for the four: the guard is one code path, and a two-block
    // anchor would make the "which block" part of the message unreadable in the report.
    const single = enabled.find((entry) => entry.find.length === 1);
    assert.ok(single !== undefined, 'upstream.json must carry a single-block anchor to exercise the guard');
    const anchorText = single.find[0];

    // Exactly once: the transform runs, so the reds below are the guard's edge cases and not a
    // function that throws on everything.
    const onceSource = 'const before = 1;\n' + anchorText + '\nconst after = 2;\n';
    assert.equal(countHits(onceSource, anchorText), 1);
    const transformed = applyInjections(onceSource, [single]);
    assert.equal(countHits(transformed, anchorText), 0,
        'one hit must be replaced, leaving no copy of the anchor text behind');
    console.log('1 hit: the transform ran and left 0 copies of "' + single.id + '"');

    const zeroSource = 'const before = 1;\n// the anchor text is not here\nconst after = 2;\n';
    assert.equal(countHits(zeroSource, anchorText), 0);
    let zeroMessage = '';
    assert.throws(() => applyInjections(zeroSource, [single]), (error) => {
        zeroMessage = String(error.message);
        return true;
    }, '0 hits must throw; a guard that returns quietly is the silent no-op this task prevents');
    assert.ok(zeroMessage.includes('anchor "' + single.id + '"'),
        'the 0-hit failure must name the anchor id "' + single.id + '", got:\n' + zeroMessage);
    assert.ok(zeroMessage.includes('hits 0 time(s)'),
        'the 0-hit failure must say how many hits it found, got:\n' + zeroMessage);
    assert.ok(zeroMessage.includes('in ' + single.file),
        'the 0-hit failure must name the file ' + single.file + ', got:\n' + zeroMessage);
    console.log('0 hits -> ' + zeroMessage.split('\n')[0]);

    const twoSource = anchorText + '\n' + anchorText + '\n';
    assert.equal(countHits(twoSource, anchorText), 2);
    let twoMessage = '';
    assert.throws(() => applyInjections(twoSource, [single]), (error) => {
        twoMessage = String(error.message);
        return true;
    }, '2 hits must throw: two candidates mean the replacement might rewrite the wrong one');
    assert.ok(twoMessage.includes('anchor "' + single.id + '"'),
        'the 2-hit failure must name the anchor id "' + single.id + '", got:\n' + twoMessage);
    assert.ok(twoMessage.includes('hits 2 time(s)'),
        'the 2-hit failure must say how many hits it found, got:\n' + twoMessage);
    assert.ok(twoMessage.includes('in ' + single.file),
        'the 2-hit failure must name the file ' + single.file + ', got:\n' + twoMessage);
    console.log('2 hits -> ' + twoMessage.split('\n')[0]);

    const elapsedMs = Date.now() - startedAt;
    console.log('0/2-hit guard check: ' + elapsedMs + ' ms (budget ' + CASE_BUDGET_MS + ' ms)');
    assert.ok(elapsedMs <= CASE_BUDGET_MS,
        'the guard check took ' + elapsedMs + ' ms, over the ' + CASE_BUDGET_MS + ' ms budget');
});
