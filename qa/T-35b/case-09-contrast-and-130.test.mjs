// QA case C-09 (case list `.dsh-crew/jobs/trilium-harmony-web/M5-plan.md`, item 9).
// Traceability: **M5 DoD 8** (PRD v15 §4) plus its two corrections — CRD 0008 (readability is
//   measurable) and CRD 0012 (the phone tree's text size comes from the **UI font**, `--main-font-size`,
//   not from the similarly named "tree font" setting). The machine-checkable halves of that item live on
//   the task row `docs/tasks/tasks.md` **T-35 DoD 4** (130% UI font) and **T-35 DoD 5** (contrast:
//   tree-row titles including the root row ≥ 4.5:1, toggle arrow and sync glyph ≥ 3:1, both themes).
//
// What this proves, in one line: the two numbers DoD 8 is made of survive an independent recomputation —
//   the WCAG ratios computed from the recorded colour values by this file's own implementation (the
//   evidence's own ratios are not trusted), and the 130% record really measures the **UI font** and really
//   keeps the title inside its row — and the stylesheets that carry those colours take every colour from
//   the theme and let a row grow instead of pinning its height.
//
// Why an independent implementation and not the evidence's numbers: the evidence file is written by the
//   engineer whose work it judges. A ratio copied from it proves nothing; a ratio recomputed from two
//   hex values proves the colour pair, and the 0.05 tolerance below catches a copied or prettified
//   number. This is the whole reason the item exists, and it is the gap the engineer's own case
//   (`qa/T-35/tree-device.test.mjs` DoD 5) leaves: it checks the recorded ratio against the threshold,
//   never recomputes the ratio from the colours. That overlap is reported, not hidden.
//
// Two readings of the plan's "证据里没有字面色值" (plan §9 ③), and which one this file implements:
//   - a colour written as a **declaration value** (`color: #fff`) is a hard-coded colour: it decides one
//     theme's readability from a constant and cannot follow the other theme. That is what DoD 8 forbids
//     and what this file fails on;
//   - a colour written as the **fallback of a theme variable** (`var(--tn-sync-ok-color, #2f9e44)`) is
//     not: it applies only when the theme does not define that variable, and `71-sync-status.css` pairs
//     each one with its own `body.mobile.dark-theme` rule. Read literally ("any #hex anywhere"), the plan
//     line would fail that file for a design the same file documents on purpose, so this file reports
//     those fallbacks (they are printed, with their line numbers) instead of failing on them.
//   If the PM wants the literal reading, the answer is the four values named in the report, and this test
//   is where the assertion would go — it is a judgement call about the plan, not a product defect.
//
// Read-only: `docs/evidence/M5/*.md` plus two stylesheets under `compatibility/overlay/standalone/`.
// No `entry/` source, no import of product code, no device, no network, no repository writes.
//
// The evidence lives outside the repository (this job's docs home, `qa/gaps.md` G4), so it is looked up
// in the same three steps `qa/T-01/case-3` established and the T-35 row names:
//   `QA_EVIDENCE_DIR` → `<repo>/docs/evidence/M5` → `<tmp>/dsh-crew/*/*/docs/evidence/M5`.
// `QA_OVERLAY_DIR` is the same idea for the stylesheets, and exists so the "make it red" run can point at
// a throwaway copy instead of editing the repository.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import assert from 'node:assert/strict';

const CASE_DIR = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(CASE_DIR, '..', '..');

const TREE_EVIDENCE = 'T-35-tree.md'; // T-35: the tree screen, on the device
const CLOSEOUT_EVIDENCE = 'T-32-regression.md'; // T-32: the same item, measured again at close-out

const OVERLAY_DIR = process.env.QA_OVERLAY_DIR
    ? path.resolve(process.env.QA_OVERLAY_DIR)
    : path.join(REPO_ROOT, 'compatibility', 'overlay', 'standalone');

// The stylesheet this case reads. The case list names three M5 stylesheets; the briefing for this case
// narrowed it to the two that carry the items DoD 8 measures (the tree rows and the sync glyph). T-51
// (2026-11-19) then deleted the second of those, `71-sync-status.css`, together with the sync status UI,
// so only the tree's sheet is left — and DoD 8's "sync glyph ≥ 3:1" half has no surface to measure.
const TREE_CSS = '57-mobile-tree.css';

// DoD 8's two bars, and the tolerance the case list puts on a copied ratio.
const TEXT_THRESHOLD = 4.5;
const GLYPH_THRESHOLD = 3;
const RATIO_TOLERANCE = 0.05; // "my ratio and the evidence's differ by more than this → red"
const NUMBER_TOLERANCE = 0.05; // recorded vp values: 16.00 / 21.33 / 48.33 are two-decimal numbers

// ---------------------------------------------------------------------------
// Finding the evidence (three steps, same as `qa/T-01/case-3`)
// ---------------------------------------------------------------------------

function evidenceDirCandidates() {
    const candidates = [];
    if (process.env.QA_EVIDENCE_DIR) candidates.push(path.resolve(process.env.QA_EVIDENCE_DIR));
    candidates.push(path.join(REPO_ROOT, 'docs', 'evidence', 'M5'));

    const crewRoot = path.join(os.tmpdir(), 'dsh-crew');
    const repoBase = path.basename(REPO_ROOT);
    try {
        for (const repoDir of fs.readdirSync(crewRoot)) {
            if (!repoDir.includes(repoBase)) continue;
            const repoPath = path.join(crewRoot, repoDir);
            for (const jobDir of fs.readdirSync(repoPath)) {
                candidates.push(path.join(repoPath, jobDir, 'docs', 'evidence', 'M5'));
            }
        }
    } catch {
        // No docs home on this machine: the assertion below names every candidate it tried.
    }
    return candidates;
}

function readEvidence(name) {
    const candidates = evidenceDirCandidates();
    const dir = candidates.find((candidate) => fs.existsSync(path.join(candidate, name)));
    assert.ok(
        dir,
        `M5 evidence file ${name} was not found; tried every one of:\n  ${candidates.join('\n  ')}\n` +
            '(QA_EVIDENCE_DIR can point at the folder holding it)'
    );
    return fs.readFileSync(path.join(dir, name), 'utf8');
}

// ---------------------------------------------------------------------------
// Reading the evidence's markdown tables
// ---------------------------------------------------------------------------

function stripMarkdown(text) {
    return text.replace(/\*\*/g, '').replace(/`/g, '').trim();
}

function splitRow(line) {
    const inner = line.trim().replace(/^\|/, '').replace(/\|$/, '');
    return inner.split(/(?<!\\)\|/).map((cell) => cell.replace(/\\\|/g, '|').trim());
}

function isSeparatorRow(line) {
    const cells = splitRow(line);
    return cells.length > 0 && cells.every((cell) => /^:?-{2,}:?$/.test(cell));
}

/** `## ` sections of one evidence file: `{ heading, body }`. */
function sections(markdown) {
    const result = [];
    let current = { heading: '(before the first heading)', body: [] };
    for (const line of markdown.split(/\r?\n/)) {
        if (/^##\s+\S/.test(line)) {
            result.push(current);
            current = { heading: stripMarkdown(line), body: [] };
            continue;
        }
        current.body.push(line);
    }
    result.push(current);
    return result.map((section) => ({ heading: section.heading, body: section.body.join('\n') }));
}

function sectionByNumber(markdown, numbers) {
    const all = sections(markdown);
    return all.find((section) => numbers.some((number) => section.heading.startsWith(`## ${number}.`)));
}

/**
 * Every markdown table in a piece of text, each carrying the last non-table line before it as its label
 * (that is how the evidence says which theme a table belongs to: "**深色（…）**：" above it).
 */
function tables(text) {
    const found = [];
    let lines = [];
    let label = '';
    const flush = () => {
        if (lines.length >= 2 && isSeparatorRow(lines[1])) {
            found.push({
                label,
                header: splitRow(lines[0]).map(stripMarkdown),
                rows: lines.slice(2).map(splitRow)
            });
        }
        lines = [];
    };
    for (const line of text.split(/\r?\n/)) {
        if (/^\s*\|.*\|\s*$/.test(line)) {
            lines.push(line);
            continue;
        }
        flush();
        if (line.trim().length > 0) {
            label = stripMarkdown(line);
        }
    }
    flush();
    return found;
}

function numberFrom(cell) {
    const match = String(cell ?? '').match(/-?\d+(?:\.\d+)?/);
    return match ? Number(match[0]) : NaN;
}

function colorOf(cell) {
    const match = String(cell ?? '').trim().match(/^#([0-9a-f]{6})$/i);
    assert.ok(match, `${JSON.stringify(String(cell ?? '').trim())} is not a measured colour (expected #rrggbb)`);
    return match[1].toLowerCase();
}

// ---------------------------------------------------------------------------
// WCAG 2.1 contrast, implemented here on purpose (product code is not imported, and the evidence's own
// ratios are not trusted)
// ---------------------------------------------------------------------------

function channel(byte) {
    const value = byte / 255;
    return value <= 0.04045 ? value / 12.92 : Math.pow((value + 0.055) / 1.055, 2.4);
}

function relativeLuminance(hex) {
    const r = channel(parseInt(hex.slice(0, 2), 16));
    const g = channel(parseInt(hex.slice(2, 4), 16));
    const b = channel(parseInt(hex.slice(4, 6), 16));
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrastRatio(background, foreground) {
    const bg = relativeLuminance(background);
    const fg = relativeLuminance(foreground);
    const [lighter, darker] = fg > bg ? [fg, bg] : [bg, fg];
    return (lighter + 0.05) / (darker + 0.05);
}

// ---------------------------------------------------------------------------
// Reading the stylesheets
// ---------------------------------------------------------------------------

function readStyleSheet(name) {
    const file = path.join(OVERLAY_DIR, name);
    assert.ok(fs.existsSync(file), `stylesheet missing: ${file}`);
    return fs.readFileSync(file, 'utf8');
}

function stripComments(css) {
    return css.replace(/\/\*[\s\S]*?\*\//g, ' ');
}

/** Every style rule as `{ selectors, declarations }`, descending into `@media`. */
function styleRules(css) {
    const text = stripComments(css);
    const rules = [];
    const stack = [];
    let prelude = '';
    for (const ch of text) {
        if (ch === '{') {
            const head = prelude.trim();
            prelude = '';
            if (head.startsWith('@')) {
                stack.push({ kind: 'at' });
            } else {
                const rule = { selectors: head.split(',').map((part) => part.trim()).filter(Boolean), body: '' };
                rules.push(rule);
                stack.push({ kind: 'rule', rule });
            }
            continue;
        }
        if (ch === '}') {
            stack.pop();
            prelude = '';
            continue;
        }
        const top = stack.length > 0 ? stack[stack.length - 1] : null;
        if (top && top.kind === 'rule') {
            top.rule.body += ch;
        } else {
            prelude += ch;
        }
    }
    return rules;
}

/** `[property, value]` pairs of one rule body, repeated properties dropped to the last one. */
function declarations(rule) {
    const pairs = rule.body
        .split(';')
        .map((part) => part.trim())
        .filter(Boolean)
        .map((part) => {
            const colon = part.indexOf(':');
            return colon === -1 ? [part, ''] : [part.slice(0, colon).trim(), part.slice(colon + 1).trim()];
        });
    const last = new Map();
    for (const [property, value] of pairs) {
        last.set(property, value);
    }
    return [...last.entries()];
}

/** Removes every balanced `var(…)` call, leaving whatever the value says without its variables. */
function stripVarCalls(value) {
    let out = '';
    let index = 0;
    while (index < value.length) {
        const start = value.indexOf('var(', index);
        if (start === -1) {
            out += value.slice(index);
            break;
        }
        out += value.slice(index, start);
        let depth = 0;
        let end = start;
        for (; end < value.length; end += 1) {
            if (value[end] === '(') depth += 1;
            else if (value[end] === ')') {
                depth -= 1;
                if (depth === 0) break;
            }
        }
        out += 'var';
        index = end + 1;
    }
    return out;
}

/** Every `var(--name, fallback)` the value uses, fallback possibly empty. */
function varCalls(value) {
    const calls = [];
    let index = 0;
    while (index < value.length) {
        const start = value.indexOf('var(', index);
        if (start === -1) break;
        let depth = 0;
        let end = start;
        for (; end < value.length; end += 1) {
            if (value[end] === '(') depth += 1;
            else if (value[end] === ')') {
                depth -= 1;
                if (depth === 0) break;
            }
        }
        const inner = value.slice(start + 'var('.length, end);
        const comma = inner.indexOf(',');
        const name = (comma === -1 ? inner : inner.slice(0, comma)).trim();
        const fallback = comma === -1 ? '' : inner.slice(comma + 1).trim();
        calls.push({ name, fallback });
        index = end + 1;
    }
    return calls;
}

const COLOR_LITERAL = /#[0-9a-f]{3,8}\b|rgba?\(|hsla?\(/i;

// ---------------------------------------------------------------------------
// Case 1 — the contrast ratios of T-35's §4, recomputed from the colours
// ---------------------------------------------------------------------------

test('M5 DoD 8 / T-35 DoD 5: T-35 §4 ratios recomputed from the recorded colours, both themes', () => {
    const markdown = readEvidence(TREE_EVIDENCE);
    const section = sectionByNumber(markdown, ['4']);
    assert.ok(section, `${TREE_EVIDENCE} has no §4 (the contrast section DoD 8 rests on)`);

    const contrastTables = tables(section.body).filter(
        (table) => table.header.includes('Background') && table.header.includes('Foreground') &&
            (table.header.includes('WCAG ratio') || table.header.includes('Ratio'))
    );
    assert.ok(
        contrastTables.length >= 2,
        `§4 must carry one contrast table per theme (light and dark); found ${contrastTables.length}`
    );

    const measured = new Map(); // theme -> { keys:Set, rows:[{key, ratio, threshold}] }
    const lines = [];

    for (const table of contrastTables) {
        const theme = /深色|dark/i.test(table.label)
            ? 'dark'
            : /浅色|light/i.test(table.label)
              ? 'light'
              : null;
        assert.ok(theme, `§4 has a contrast table whose label names no theme: ${JSON.stringify(table.label)}`);

        const column = (name) => table.header.indexOf(name);
        const itemColumn = column('Item');
        const bgColumn = column('Background');
        const fgColumn = column('Foreground');
        const ratioColumn = column('WCAG ratio') >= 0 ? column('WCAG ratio') : column('Ratio');
        const thresholdColumn = column('Threshold');
        assert.ok(itemColumn >= 0, `the ${theme} contrast table has no Item column`);

        const seen = measured.get(theme) ?? { keys: new Set(), rows: [] };
        for (const row of table.rows) {
            const key = stripMarkdown(row[itemColumn] ?? '');
            assert.ok(key.length > 0, `a ${theme} contrast row has no item name: ${JSON.stringify(row.join(' | '))}`);

            const background = `#${colorOf(row[bgColumn])}`;
            const foreground = `#${colorOf(row[fgColumn])}`;
            const recorded = numberFrom(row[ratioColumn]);
            assert.ok(
                Number.isFinite(recorded),
                `${theme}/${key}: the recorded WCAG ratio ${JSON.stringify(row[ratioColumn] ?? '')} is not a number`
            );

            const isText = key.startsWith('tree-row-title');
            const expectedThreshold = isText ? TEXT_THRESHOLD : GLYPH_THRESHOLD;
            if (thresholdColumn >= 0) {
                assert.equal(
                    numberFrom(row[thresholdColumn]),
                    expectedThreshold,
                    `${theme}/${key}: recorded threshold ${row[thresholdColumn]} is not ${expectedThreshold}:1 ` +
                        `(${isText ? 'body text' : 'a glyph'})`
                );
            }

            const recomputed = contrastRatio(background.slice(1), foreground.slice(1));
            assert.ok(
                Math.abs(recomputed - recorded) <= RATIO_TOLERANCE,
                `${theme}/${key}: ${foreground} on ${background} recomputes to ${recomputed.toFixed(3)}:1, ` +
                    `but §4 records ${recorded}:1 (a copied or prettified number)`
            );
            assert.ok(
                recomputed >= expectedThreshold,
                `${theme}/${key}: ${foreground} on ${background} is ${recomputed.toFixed(2)}:1, ` +
                    `under the ${expectedThreshold}:1 DoD 8 asks for`
            );

            seen.keys.add(key);
            seen.rows.push({ key, recomputed, threshold: expectedThreshold });
            lines.push(`  ${theme.padEnd(5)} ${key.padEnd(22)} ${foreground} on ${background} = ${recomputed.toFixed(2)}:1 (≥${expectedThreshold})`);
        }
        measured.set(theme, seen);
    }

    assert.deepEqual([...measured.keys()].sort(), ['dark', 'light'], '§4 must measure both themes');

    for (const [theme, { keys, rows }] of measured) {
        // The row whose title is the tree's root: DoD 8 says "including the root row", so the item that
        // measures the root has to be there, and the table has to say that is what it measured.
        const rootRows = [...rows].filter(({ key }) => key === 'tree-row-title');
        assert.equal(rootRows.length, 1, `${theme}: expected one tree-row-title row, found ${rootRows.length}`);
        assert.ok(
            [...keys].some((key) => key.startsWith('tree-row-title-child')),
            `${theme}: no child-row title was measured, so the row style was measured at exactly one place`
        );
        assert.ok(keys.has('toggle-arrow'), `${theme}: the expand handle's arrow (≥3:1) has no measured row`);
        // The sync glyph (≥3:1) was the third row here. T-51 (2026-11-19) deleted that surface at the
        // user's request, so there is nothing left for the bar to measure; the row is not required any
        // more, and if the evidence still carries it its ratio is recomputed by the loop above all the same.

        const ratios = rows.map(({ recomputed }) => recomputed);
        console.log(`# ${theme}: ${rows.length} rows, lowest recomputed ratio ${Math.min(...ratios).toFixed(2)}:1`);
    }

    // "including the root row" is a claim about what was measured; the note has to name it.
    const labels = contrastTables.map((table) => table.rows.map((row) => row.join(' ')).join(' ')).join(' ');
    assert.match(labels, /root/i, 'no contrast row says it measured the root row (`root`), which DoD 8 names explicitly');

    console.log(`# ${TREE_EVIDENCE} §4, recomputed independently:\n${lines.join('\n')}`);
});

// ---------------------------------------------------------------------------
// Case 2 — the same item measured a second time, in the close-out evidence
// ---------------------------------------------------------------------------

test('M5 DoD 8 / T-32 DoD 7: the close-out evidence measures the same item again, and agrees', () => {
    const markdown = readEvidence(CLOSEOUT_EVIDENCE);
    const section = sectionByNumber(markdown, ['5']);
    assert.ok(section, `${CLOSEOUT_EVIDENCE} has no §5 (the DoD 8 contrast rows)`);

    const table = tables(section.body).find(
        (candidate) => candidate.header.includes('Theme') && candidate.header.includes('Foreground') &&
            candidate.header.includes('Ratio')
    );
    assert.ok(table, `§5 of ${CLOSEOUT_EVIDENCE} has no ` + '`| Theme | Kind | Background | Foreground | Ratio | …` table');

    const column = (name) => table.header.indexOf(name);
    const seen = { dark: new Set(), light: new Set() };
    const printed = [];

    for (const row of table.rows) {
        const theme = stripMarkdown(row[column('Theme')] ?? '').toLowerCase();
        const kind = stripMarkdown(row[column('Kind')] ?? '').toLowerCase();
        assert.ok(theme === 'dark' || theme === 'light', `a §5 row has theme ${JSON.stringify(row[column('Theme')])}`);
        assert.ok(kind === 'text' || kind === 'glyph', `a §5 row has kind ${JSON.stringify(row[column('Kind')])}`);

        const background = `#${colorOf(row[column('Background')])}`;
        const foreground = `#${colorOf(row[column('Foreground')])}`;
        const recorded = numberFrom(row[column('Ratio')]);
        const threshold = kind === 'text' ? TEXT_THRESHOLD : GLYPH_THRESHOLD;
        if (column('Threshold') >= 0) {
            assert.equal(
                numberFrom(row[column('Threshold')]),
                threshold,
                `§5 ${theme}/${kind}: threshold ${row[column('Threshold')]} is not ${threshold}:1`
            );
        }

        const recomputed = contrastRatio(background.slice(1), foreground.slice(1));
        assert.ok(
            Math.abs(recomputed - recorded) <= RATIO_TOLERANCE,
            `§5 ${theme}/${kind}: ${foreground} on ${background} recomputes to ${recomputed.toFixed(3)}:1, ` +
                `but the close-out records ${recorded}:1`
        );
        assert.ok(
            recomputed >= threshold,
            `§5 ${theme}/${kind}: ${foreground} on ${background} is ${recomputed.toFixed(2)}:1, under ${threshold}:1`
        );

        if (column('Verdict') >= 0) {
            assert.match(
                stripMarkdown(row[column('Verdict')] ?? ''),
                /^(pass|通过|达成)$/i,
                `§5 ${theme}/${kind}: its own verdict is ${JSON.stringify(row[column('Verdict')])}`
            );
        }

        seen[theme].add(kind);
        printed.push(`  ${theme.padEnd(5)} ${kind.padEnd(5)} ${foreground} on ${background} = ${recomputed.toFixed(2)}:1 (≥${threshold})`);
    }

    for (const theme of ['dark', 'light']) {
        assert.deepEqual(
            [...seen[theme]].sort(),
            ['glyph', 'text'],
            `§5 has no ${theme} text and glyph pair, so one of DoD 8's two bars was not measured there`
        );
    }

    console.log(`# ${CLOSEOUT_EVIDENCE} §5, recomputed independently:\n${printed.join('\n')}`);
});

// ---------------------------------------------------------------------------
// Cases 3 and 4 — the 130% record: which setting was turned, and did the title stay in its row
// ---------------------------------------------------------------------------

test('M5 DoD 8 / T-35 DoD 4 / CRD 0012: 130% is the UI font, and the title still fits its row', () => {
    const markdown = readEvidence(TREE_EVIDENCE);
    const section = sectionByNumber(markdown, ['3']);
    assert.ok(section, `${TREE_EVIDENCE} has no §3 (the 130% section)`);
    const text = stripMarkdown(section.body);

    // CRD 0012: the phone tree reads `--main-font-size` (the "UI font" setting). If the evidence never
    // names it, the number could have been measured on the desktop-only "tree font" setting, which does
    // nothing on this screen — that is the exact trap the correction exists for.
    assert.match(text, /mainFontSize/, '§3 never names the `mainFontSize` setting, so it may have measured the wrong one (CRD 0012)');
    assert.match(text, /--main-font-size/, '§3 never names `--main-font-size`, the variable the phone tree actually reads (CRD 0012)');
    // …and it has to say the other one was tried and did nothing, or the reader cannot tell them apart.
    assert.match(text, /treeFontSize/, '§3 does not mention `treeFontSize`, the desktop-only setting it must be distinguished from');
    assert.match(
        text,
        /不生效|没变|没有变化|一行都没变|未生效/,
        '§3 does not record that the "tree font" setting had no effect on this screen, so the two settings read as one'
    );

    // The DoD's own words: `scrollHeight <= clientHeight`. The evidence cannot read those (no devtools
    // channel, `qa/gaps.md` G9) and measures the rendered equivalent instead — which is acceptable only
    // if it says so and names the criterion it substitutes for.
    assert.match(text, /scrollHeight/, '§3 does not name the `scrollHeight` criterion DoD 8 is written as');
    assert.match(text, /clientHeight/, '§3 does not name the `clientHeight` criterion DoD 8 is written as');
    assert.match(
        text,
        /等价物|读不到|不能按字面量|没有按字面量/,
        '§3 does not say that `scrollHeight`/`clientHeight` were substituted by a rendered equivalent, so the number reads as the literal criterion'
    );

    const table = tables(section.body).find(
        (candidate) => candidate.header.includes('At 100%') && candidate.header.includes('At 130%')
    );
    assert.ok(table, `§3 has no ` + '`| Metric | At 100% | At 130% |` table');

    const metrics = new Map();
    for (const row of table.rows) {
        const key = stripMarkdown(row[0] ?? '');
        if (key.length > 0) metrics.set(key, [numberFrom(row[1]), numberFrom(row[2])]);
    }
    for (const key of [
        'title-ink-height',
        'row-height',
        'row-pitch',
        'ink-clearance-above',
        'ink-clearance-below',
        'adjacent-ink-gap',
        'tree-font-size-effect'
    ]) {
        assert.ok(metrics.has(key), `§3's 130% table has no \`${key}\` row`);
    }

    const at = (key, index) => metrics.get(key)[index];

    // The two numbers the task row names: `--main-font-size` measured 16.00 → 21.33 vp.
    assert.ok(
        Math.abs(at('title-ink-height', 0) - 16.0) <= NUMBER_TOLERANCE,
        `§3 records the 100% title ink as ${at('title-ink-height', 0)} vp, not the 16.00 vp the row names`
    );
    assert.ok(
        Math.abs(at('title-ink-height', 1) - 21.33) <= NUMBER_TOLERANCE,
        `§3 records the 130% title ink as ${at('title-ink-height', 1)} vp, not the 21.33 vp the row names`
    );
    const growth = at('title-ink-height', 1) / at('title-ink-height', 0);
    assert.ok(
        growth >= 1.3,
        `at 130% the title grew ${growth.toFixed(3)}× (${at('title-ink-height', 0)} → ${at('title-ink-height', 1)} vp), and 130% is 1.3×`
    );

    // The rendered equivalent of `scrollHeight <= clientHeight`: the glyphs fit inside the row, with room
    // left on both sides, and the neighbouring row's glyphs never reach them.
    assert.ok(
        at('title-ink-height', 1) <= at('row-height', 1),
        `at 130% the title's ink is ${at('title-ink-height', 1)} vp inside a ${at('row-height', 1)} vp row — taller than its own row, which is the clipping DoD 8 forbids`
    );
    assert.ok(at('ink-clearance-above', 1) > 0, `at 130% the ink clears the row's top edge by ${at('ink-clearance-above', 1)} vp`);
    assert.ok(at('ink-clearance-below', 1) > 0, `at 130% the ink clears the row's bottom edge by ${at('ink-clearance-below', 1)} vp`);
    assert.ok(at('row-pitch', 1) >= 48, `at 130% the rows step by ${at('row-pitch', 1)} vp, under the 48 a row is`);
    assert.ok(at('adjacent-ink-gap', 1) > 0, `at 130% two adjacent rows' glyphs are ${at('adjacent-ink-gap', 1)} vp apart, so they overlap`);

    // The setting the PRD's original wording named moved nothing on this screen; the table has to keep
    // saying so, or the next reader will think it was the one measured.
    assert.equal(
        at('tree-font-size-effect', 0),
        at('tree-font-size-effect', 1),
        `§3 says the "tree font" setting moved the row height ${at('tree-font-size-effect', 0)} → ${at('tree-font-size-effect', 1)} vp, but that setting does not reach the phone tree (CRD 0012)`
    );

    console.log(
        `# ${TREE_EVIDENCE} §3: 界面字体 100% → 130% = title ink ${at('title-ink-height', 0)} → ${at('title-ink-height', 1)} vp ` +
            `(×${growth.toFixed(3)}), row ${at('row-height', 1)} vp, clearance ${at('ink-clearance-above', 1)}/${at('ink-clearance-below', 1)} vp, ` +
            `ink gap ${at('adjacent-ink-gap', 1)} vp`
    );
});

test('M5 DoD 8 / T-32 DoD 8: the close-out 130% record states the criterion as an inequality and passes it', () => {
    const markdown = readEvidence(CLOSEOUT_EVIDENCE);
    const section = sectionByNumber(markdown, ['6']);
    assert.ok(section, `${CLOSEOUT_EVIDENCE} has no §6 (the DoD 8 130% rows)`);
    const text = stripMarkdown(section.body);

    assert.match(text, /界面字体/, '§6 does not name the UI font, so its 130% number may come from the desktop-only tree font');
    assert.match(text, /CRD 0012|0012/, '§6 does not say it measured per CRD 0012 (UI font), so the setting it turned cannot be checked');

    const table = tables(section.body).find(
        (candidate) => candidate.header.includes('Check') && candidate.header.includes('At 100%') && candidate.header.includes('At 130%')
    );
    assert.ok(table, `§6 has no ` + '`| Check | At 100% | At 130% | …` table');

    const scrollRow = table.rows.find((row) => row.join(' ').includes('scrollHeight'));
    assert.ok(scrollRow, '§6 has no row for the `scrollHeight`/`clientHeight` criterion');
    assert.ok(scrollRow.join(' ').includes('clientHeight'), '§6 states `scrollHeight` without `clientHeight`, which is not the criterion');
    assert.ok(
        table.rows.some((row) => row.join(' ').includes('overlap')),
        '§6 has no row for "adjacent rows do not overlap"'
    );

    const columns = table.header.map(stripMarkdown);
    const checkColumn = columns.indexOf('Check');
    const at100 = columns.indexOf('At 100%');
    const at130 = columns.indexOf('At 130%');
    const verdictColumn = columns.indexOf('Verdict');

    const PLACEHOLDERS = new Set(['', '-', '–', '—', '?', 'tbd', 'tbc', '待定', '待补', 'n/a']);
    for (const row of table.rows) {
        const check = stripMarkdown(row[checkColumn] ?? '');
        assert.ok(check.length > 0, `a §6 row has no check name: ${JSON.stringify(row.join(' | '))}`);

        for (const [label, index] of [['100%', at100], ['130%', at130]]) {
            const cell = stripMarkdown(row[index] ?? '');
            assert.ok(
                !PLACEHOLDERS.has(cell.toLowerCase()),
                `§6/${check} at ${label} is a placeholder (${JSON.stringify(cell)}), so that reading was never measured`
            );

            if (check.includes('scrollHeight')) {
                // This row is the criterion itself: "content <= box", stated as an inequality.
                assert.match(
                    cell,
                    /^\d+(?:\.\d+)?\s*<=\s*\d+(?:\.\d+)?$/,
                    `§6/${check} at ${label} is ${JSON.stringify(cell)}, not the "\`content <= box\`" inequality the criterion is`
                );
                const [left, right] = cell.split('<=').map((part) => Number(part.trim()));
                assert.ok(
                    left <= right,
                    `§6/${check} at ${label} says ${left} <= ${right}, which is false — the title overflows its row`
                );
            }

            if (/overlap/i.test(check)) {
                // This row is the other half of DoD 8: two rows must not run into each other. The record
                // allows 1 physical px of overlap because a fractional row height rounds in the dump.
                const overlap = cell.match(/(\d+(?:\.\d+)?)\s*physical\s*px/i);
                assert.ok(
                    overlap,
                    `§6/${check} at ${label} is ${JSON.stringify(cell)}, not a measured pixel overlap — "no visible overlap" was never measured`
                );
                assert.ok(
                    Number(overlap[1]) <= 1,
                    `§6/${check} at ${label} overlaps by ${overlap[1]} physical px, past the 1px the dump's rounding explains`
                );
                const gap = cell.match(/ink\s*gap\s*(\d+(?:\.\d+)?)\s*vp/i);
                if (Number(overlap[1]) > 0) {
                    // A box overlap is only excusable when the glyphs inside those boxes are still apart;
                    // without the gap the record asks the reader to trust a rounding note instead.
                    assert.ok(gap, `§6/${check} at ${label} overlaps its box by ${overlap[1]} px and records no glyph-to-glyph gap`);
                }
                if (gap) {
                    assert.ok(Number(gap[1]) > 0, `§6/${check} at ${label} leaves the glyphs ${gap[1]} vp apart, i.e. touching`);
                }
            }
        }

        if (verdictColumn >= 0) {
            assert.match(stripMarkdown(row[verdictColumn] ?? ''), /^(pass|通过|达成)$/i,
                `§6/${check}: its own verdict is ${JSON.stringify(row[verdictColumn])}`);
        }
    }

    // The same measurement as §3 of T-35, so the two records have to agree on the two named numbers.
    // Left of each inequality is the title's ink, right is the row box: `scrollHeight <= clientHeight`.
    const [title100, row100] = stripMarkdown(scrollRow[at100] ?? '').split('<=').map((part) => Number(part.trim()));
    const [title130, row130] = stripMarkdown(scrollRow[at130] ?? '').split('<=').map((part) => Number(part.trim()));
    assert.ok(
        Math.abs(title100 - 16.0) <= NUMBER_TOLERANCE && Math.abs(title130 - 21.33) <= NUMBER_TOLERANCE,
        `§6 records the title as ${title100} → ${title130} vp; T-35 §3 and the task row name 16.00 → 21.33 vp`
    );
    assert.ok(
        title130 / title100 >= 1.3,
        `§6's 130% title is only ${(title130 / title100).toFixed(3)}× the 100% one, and 130% is 1.3×`
    );
    assert.ok(row100 >= title100 && row130 >= title130, '§6 pairs each title height with a row height smaller than it');

    console.log(`# ${CLOSEOUT_EVIDENCE} §6: 100% ${title100} <= ${row100} vp, 130% ${title130} <= ${row130} vp (×${(title130 / title100).toFixed(3)})`);
});

// ---------------------------------------------------------------------------
// Cases 5 and 6 — the stylesheets: a row grows instead of being pinned, and every colour is the theme's
// ---------------------------------------------------------------------------

test('M5 DoD 8 / T-35 DoD 4: the tree row grows with its text (min-height, no pinned height)', () => {
    const css = readStyleSheet(TREE_CSS);
    const rules = styleRules(css);

    const rowRule = rules.find((rule) => rule.selectors.includes('body.mobile .tn-tree-row'));
    assert.ok(rowRule, `no rule targets «body.mobile .tn-tree-row» in ${TREE_CSS}`);
    const row = new Map(declarations(rowRule));
    assert.ok(row.get('min-height'), `${TREE_CSS}'s row declares no \`min-height\`, so 130% text has nothing holding the row open`);
    assert.equal(
        row.has('height'),
        false,
        `${TREE_CSS}'s row pins \`height: ${row.get('height')}\`; a pinned height is exactly what clips a 130% title`
    );

    // Nothing anywhere in the M5 stylesheet(s) may pin a box height: the whole point of `min-height` here
    // is that a taller font grows the box. (`min-height`, `max-height`, `line-height` are different
    // properties and stay allowed.) T-51 deleted the second sheet this loop used to walk.
    for (const name of [TREE_CSS]) {
        for (const rule of styleRules(readStyleSheet(name))) {
            for (const [property, value] of declarations(rule)) {
                assert.notEqual(
                    property,
                    'height',
                    `${name}: ${rule.selectors.join(', ')} pins \`height: ${value}\`; at 130% the text would be clipped instead of the box growing`
                );
            }
        }
    }

    // DoD 8's own allowance — "one line, ending in an ellipsis, passes" — is a rule, not a hope.
    const titleRule = rules.find((rule) => rule.selectors.includes('body.mobile .tn-tree-title'));
    assert.ok(titleRule, `no rule targets «body.mobile .tn-tree-title» in ${TREE_CSS}`);
    const title = new Map(declarations(titleRule));
    assert.equal(title.get('white-space'), 'nowrap', `${TREE_CSS}'s title does not stay on one line (white-space: ${title.get('white-space')})`);
    assert.equal(title.get('text-overflow'), 'ellipsis', `${TREE_CSS}'s title does not end a long name in an ellipsis (text-overflow: ${title.get('text-overflow')})`);
});

test('M5 DoD 8 / T-35 DoD 5: every colour in the M5 stylesheet comes from the theme', () => {
    const codeByFile = new Map();
    for (const name of [TREE_CSS]) {
        codeByFile.set(name, stripComments(readStyleSheet(name)));
    }

    const hardCoded = [];
    const fallbacks = [];
    let colourDeclarations = 0;

    for (const [name, code] of codeByFile) {
        for (const rule of styleRules(code)) {
            for (const [property, value] of declarations(rule)) {
                const withoutVariables = stripVarCalls(value);
                if (COLOR_LITERAL.test(withoutVariables)) {
                    colourDeclarations += 1;
                    hardCoded.push(`${name}: ${rule.selectors.join(', ')} { ${property}: ${value} }`);
                } else if (/^(?:color|background|background-color|border|border-\w+|outline|fill|stroke|box-shadow)$/.test(property)) {
                    colourDeclarations += 1;
                }
                for (const call of varCalls(value)) {
                    if (COLOR_LITERAL.test(call.fallback)) {
                        fallbacks.push(`${name}: ${call.name} falls back to ${call.fallback}`);
                    }
                }
            }
        }
    }

    // A declaration that hard-codes a colour decides one theme's readability from a constant: on the other
    // theme it is whatever that constant happens to measure, and nothing in the file can follow along.
    // That is the failure DoD 8's "light and dark both" exists to prevent.
    assert.deepEqual(
        hardCoded,
        [],
        'these declarations hard-code a colour instead of taking it from the theme: ' + hardCoded.join(' | ')
    );

    // A `var(--name, #hex)` fallback is not that: it applies only when the theme does not define the
    // variable, and the file that has them pairs each with its own `body.mobile.dark-theme` rule. They are
    // named here so a reader can see exactly what the two readings of the plan amount to.
    assert.ok(colourDeclarations > 0, `no colour declaration at all was read from ${TREE_CSS}; the scan is broken`);

    // The two items DoD 8 measures must reach the theme's text colour rather than a fixed one.
    const treeRules = styleRules(codeByFile.get(TREE_CSS));
    for (const selector of ['body.mobile .tn-tree-row', 'body.mobile .tn-tree-toggle']) {
        const rule = treeRules.find((candidate) => candidate.selectors.includes(selector));
        assert.ok(rule, `no rule targets «${selector}» in ${TREE_CSS}`);
        assert.equal(
            new Map(declarations(rule)).get('color'),
            'var(--main-text-color)',
            `${selector} does not take its colour from \`--main-text-color\`, so it cannot follow the theme DoD 8 measures twice`
        );
    }

    const list = fallbacks.length > 0 ? fallbacks.join(' | ') : 'none';
    console.log(
        `# ${TREE_CSS}: ${colourDeclarations} colour declaration(s), 0 hard-coded, ` +
            `${fallbacks.length} theme-variable fallback(s): ${list}`
    );
});
