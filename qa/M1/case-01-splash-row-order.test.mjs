// M1 (milestone) DoD item 3, and T-60 **DoD item 4** - the "界面、闪屏、树行内容与改前一样" half that a
// capture can carry: the splash disappears AFTER the first tree row, and how long after it disappears did
// not move between the two builds.
//
// Traceability: `docs/tasks/tasks.md` v1, **M1 DoD item 3** ("打开应用、切后台再回来，与改前一样" - this case
// judges only its cold-start half) and **T-60 DoD item 4** ("界面、闪屏、树行内容与改前一样（用户会在评审上
// 自己看）"). The case list is `M1-plan.md` case **M1-01** in the job folder.
//
// What this case proves, in one line: in all thirteen captures the page writes `phase=first-tree-row`
// BEFORE it writes `phase=splash-hidden`, the gap `splash-hidden − first-tree-row` is in `(0, 5] ms` in
// every single one of them, and the median gap of the three pre-change baselines and the median gap of the
// other ten captures differ by at most 2 ms - so the splash is still hidden just after the first row, and
// it is hidden just as long after it as it was before the change.
//
// Where the numbers come from: EVERY number is parsed out of that capture's own `[MEASURE-PHASE]` line -
// the line that says `phase=splash-hidden ms=…` and the line that says `phase=first-tree-row ms=…`. No
// number from `server-README.md`, from `loaf-README.md` or from this file's comments is used as a source;
// the two moments are read once, from the file, and the gap is their difference. A table quoting other
// numbers cannot make this case green.
//
// The thirteen captures (5 + 5 + 3, one device, one instrument):
//   * `loaf-1..5.txt`   - the T-59 LoAF runs,
//   * `server-1..5.txt` - the T-60 runs taken after the concurrent asset server,
//   * `server-base-1..3.txt` - the T-60 baselines taken BEFORE that change (the "改前" side).
//
// What this case cannot prove, on purpose (recorded as a gap for `qa/gaps.md`, not papered over here):
//   * That the splash was visible on screen until the moment it was hidden. `splash-hidden` is one write on
//     the page clock; the DOM node could have been faded, moved or repainted at another moment and this
//     repository would read the same thirteen numbers. Only a screen recording (or a second channel on the
//     device) can say the user saw the splash that whole time - see `qa/gaps.md` G69.
//   * Which "改前" M1 DoD item 3 means. The five `cold-*.txt` captures of the T-58 build sit 32.0-34.5 ms
//     after the first row, this thirteen 2.6-3.5 ms, and no document explains the ~30 ms. This case
//     therefore judges only the thirteen captures of the same instrument and does NOT pull `cold-*` in: it
//     would go red for a reason that is not a product regression. The gap is `qa/gaps.md` G69.
//   * That the tree row's CONTENT is unchanged ("树行内容与改前一样"). This case reads two timestamps; the
//     content half stays with T-60 DoD item 4's user review.
//
// `SPLIT600_EVIDENCE_DIR` points this case at a COPY of the evidence folder. That is how the red run
// recorded in the job folder's `red-M1-01.md` shows this case failing: one capture's `splash-hidden`
// moment moved before the first tree row inside a throwaway copy under `%TEMP%`, and another copy's moved
// 25 ms after it - never by editing this repository. Read through that variable; never write through it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, '..', '..');

/** The folder the thirteen captures live in. */
const DEFAULT_EVIDENCE_DIR = join(repoRoot, 'docs', 'evidence', 'split-600');
const EVIDENCE_DIR = process.env.SPLIT600_EVIDENCE_DIR || DEFAULT_EVIDENCE_DIR;

/** The three captures taken BEFORE the T-60 change - the "改前" side of the spacing comparison. */
const BEFORE = ['server-base-1.txt', 'server-base-2.txt', 'server-base-3.txt'];

/** The ten captures taken after it: T-59's five LoAF runs and T-60's five server runs. */
const AFTER = [
    'loaf-1.txt',
    'loaf-2.txt',
    'loaf-3.txt',
    'loaf-4.txt',
    'loaf-5.txt',
    'server-1.txt',
    'server-2.txt',
    'server-3.txt',
    'server-4.txt',
    'server-5.txt'
];

const CAPTURES = [...BEFORE, ...AFTER];

/** The moments are written with one decimal, so two writings of one number may differ by half of the
 *  last digit and by no more than that. */
const MS_TOL = 0.1;

/** The ceiling the case list set for the spacing, in ms. Above it the splash is no longer "just after"
 *  the first row - the user would see a gap where nothing happens. */
const MAX_GAP_MS = 5;

/** How far the two groups' medians may sit apart, in ms, and still be "the spacing did not move". */
const MAX_MEDIAN_SHIFT_MS = 2;

const PHASE_MARKER = '[MEASURE-PHASE]';

/** One decimal, the way the page writes its numbers - so `1577.6 - 1574.7` is reported as `2.9` and not
 *  as `2.9000000000000909`. */
function r1(value) {
    return Math.round(value * 10) / 10;
}

/** The non-empty lines of one capture, CR stripped. A missing capture is a failed case, never a case that
 *  quietly judged an empty list. */
function readLines(fileName) {
    const path = join(EVIDENCE_DIR, fileName);
    assert.equal(existsSync(path), true,
        'capture is missing: ' + path + ' (folder: ' + EVIDENCE_DIR + '; default: ' +
        DEFAULT_EVIDENCE_DIR + '; override with SPLIT600_EVIDENCE_DIR=<dir>). M1 DoD item 3 is judged on ' +
        'these thirteen captures, and a capture that is not there means this run measured nothing - ' +
        'which is a red, not a pass');
    return readFileSync(path, 'utf8')
        .split('\n')
        .map((line) => line.replace(/\r$/, ''))
        .filter((line) => line.trim() !== '');
}

/** The fields of one `k=v` line, as an object - the eleven phase names and the summary line are told
 *  apart by `phase=`, not by position, so a line moving inside the file changes nothing here. */
function fieldsOf(line) {
    const out = {};
    for (const token of line.split(' ')) {
        const at = token.indexOf('=');
        if (at > 0) {
            out[token.substring(0, at)] = token.substring(at + 1);
        }
    }
    return out;
}

/** The one `[MEASURE-PHASE]` line of this capture that names `phase`. */
function phaseLineOf(fileName, phase) {
    const lines = readLines(fileName);
    const found = lines.filter((line) =>
        line.startsWith(PHASE_MARKER) && line.includes(' phase=' + phase + ' '));
    assert.equal(found.length, 1,
        fileName + ' holds ' + found.length + ' `' + PHASE_MARKER + ' phase=' + phase + '` line(s), not ' +
        'exactly one: ' + (found.length === 0 ? '(none)' : found.join(' | ')) + '. The page writes each of ' +
        'the ten phase names once; zero of them is a moment this case would have to invent, and two of ' +
        'them is a moment measured twice - either way the gap below is not one run\'s spacing');
    return found[0];
}

/** One moment of this capture, in page-clock ms, taken from its own phase line. */
function momentOf(fileName, phase) {
    const line = phaseLineOf(fileName, phase);
    const fields = fieldsOf(line);

    // A missed moment is written `state=absent reason=<why>` and carries no `ms=` (that is the shape
    // T-55/T-56 use for every unread moment). If the splash were never reached, a parser that defaulted
    // to 0 would turn "not observable" into "0 ms after the first row" - the one reading that looks like
    // a perfect result.
    assert.notEqual(fields.state, 'absent',
        fileName + ': phase ' + phase + ' is written `state=absent` (' + line + '). The splash was not ' +
        'reached in this capture, so there is no spacing to compare, and a 0 typed into its place would ' +
        'read as the best possible answer');

    assert.notEqual(fields.ms, undefined,
        fileName + ': the phase=' + phase + ' line carries no `ms=` field: ' + line);
    const value = Number(fields.ms);
    assert.equal(Number.isFinite(value), true,
        fileName + ': phase=' + phase + ' has ms=' + fields.ms + ', which is not a number: ' + line);
    assert.equal(value > 0,
        true,
        fileName + ': phase=' + phase + ' is ' + value + ' ms. A page-clock moment of 0 is not a ' +
        'measurement of the start of the page, it is a moment nobody read: ' + line);

    assert.equal(fields.v, '1',
        fileName + ': the phase line is not v=1 (' + line + '). The line format this case parses is the ' +
        'v=1 format');

    return { value, line, fields };
}

/**
 * One capture's spacing: the two moments, read from its own two phase lines, and their difference.
 *
 * Both moments must come from the same page (`page=` equal) - otherwise a capture that glued two runs
 * together would answer a gap that is the sum of two page loads.
 */
function gapOf(fileName) {
    const first = momentOf(fileName, 'first-tree-row');
    const splash = momentOf(fileName, 'splash-hidden');

    assert.notEqual(first.fields.page, undefined,
        fileName + ': the first-tree-row line carries no page= field: ' + first.line);
    assert.equal(first.fields.page, splash.fields.page,
        fileName + ': the two moments name different pages (' + first.fields.page + ' for first-tree-row, ' +
        splash.fields.page + ' for splash-hidden). Two pages in one capture means the gap below adds one ' +
        'page load to another');

    return {
        fileName,
        first: first.value,
        splash: splash.value,
        gap: r1(splash.value - first.value),
        firstLine: first.line,
        splashLine: splash.line
    };
}

/** The median of a list of numbers, the way the case list defines it: odd counts take the middle value,
 *  even counts average the middle two. */
function median(values) {
    const sorted = [...values].sort((a, b) => a - b);
    const middle = Math.floor(sorted.length / 2);
    return sorted.length % 2 === 1 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

/** `2.6–3.5`, for the diagnostic lines. */
function span(values) {
    return Math.min(...values).toFixed(1) + '–' + Math.max(...values).toFixed(1);
}

// ---------------------------------------------------------------------------------------------------
// 1. The order the two moments are written in. M1 DoD item 3 / T-60 DoD item 4.
// ---------------------------------------------------------------------------------------------------

test('M1 DoD 3 + T-60 DoD 4: in all thirteen captures the first tree row is written BEFORE the splash is hidden',
    async (t) => {
        const rows = CAPTURES.map(gapOf);

        for (const row of rows) {
            assert.equal(row.gap > 0,
                true,
                row.fileName + ': splash-hidden (' + row.splash + ') is not after first-tree-row (' +
                row.first + ') - the gap is ' + row.gap + ' ms. The splash is hidden only once the first ' +
                'tree row exists; when these two are in this order the splash went away before the tree ' +
                'was on screen, and the user sees the tree pop in over an empty page.\n' +
                '    ' + row.firstLine + '\n    ' + row.splashLine);
        }

        // Thirteen captures are thirteen runs, not one file copied thirteen times. The page clock at the
        // first tree row is a fresh number every cold start; if it repeats, this case is holding one
        // measurement thirteen times and the "every capture" below means nothing.
        const firsts = rows.map((row) => String(row.first));
        assert.equal(new Set(firsts).size, CAPTURES.length,
            'the thirteen captures answer only ' + new Set(firsts).size + ' distinct first-tree-row ' +
            'moment(s) (' + firsts.join(', ') + '). Each cold start reads the page clock once, so thirteen ' +
            'runs answer thirteen different moments; fewer means a capture was copied and the counts in ' +
            'this case are one run wearing several names');

        for (const row of rows) {
            t.diagnostic(row.fileName + ': first-tree-row=' + row.first.toFixed(1) + ' splash-hidden=' +
                row.splash.toFixed(1) + ' gap=' + row.gap.toFixed(1) + ' ms');
        }
    });

// ---------------------------------------------------------------------------------------------------
// 2. The spacing is small. M1 DoD item 3 / T-60 DoD item 4.
// ---------------------------------------------------------------------------------------------------

test('M1 DoD 3 + T-60 DoD 4: every one of the thirteen gaps is at most 5 ms', async (t) => {
    for (const fileName of CAPTURES) {
        const row = gapOf(fileName);

        // Stated again here, and not left to the test above: this test has to stand on its own, and a gap
        // of -3 ms is below the ceiling too - the ceiling alone would call it a pass.
        assert.equal(row.gap > 0,
            true,
            fileName + ': the gap is ' + row.gap + ' ms, not a positive duration; the ceiling below ' +
            'cannot judge a gap whose sign is wrong');

        assert.equal(row.gap <= MAX_GAP_MS,
            true,
            fileName + ': the splash is hidden ' + row.gap + ' ms after the first tree row, above the ' +
            MAX_GAP_MS + ' ms the case list allows. Up to ' + MAX_GAP_MS + ' ms the splash is still ' +
            '"just after" the first row; past it the user is looking at a finished tree behind a splash ' +
            'that will not go away.\n' +
            '    ' + row.firstLine + '\n    ' + row.splashLine);

        t.diagnostic(fileName + ': gap=' + row.gap.toFixed(1) + ' ms (' + MAX_GAP_MS + ' allowed)');
    }

    t.diagnostic('gaps: ' + CAPTURES.map((fileName) => gapOf(fileName).gap.toFixed(1)).join(', '));
});

// ---------------------------------------------------------------------------------------------------
// 3. The spacing did not move between the two builds. M1 DoD item 3 / T-60 DoD item 4.
// ---------------------------------------------------------------------------------------------------

test('M1 DoD 3 + T-60 DoD 4: the median gap of the three baselines and of the other ten differ by at most 2 ms',
    async (t) => {
        // Both groups are read from the same thirteen files as the tests above; no number here is typed.
        const before = BEFORE.map(gapOf);
        const after = AFTER.map(gapOf);

        const beforeGaps = before.map((row) => row.gap);
        const afterGaps = after.map((row) => row.gap);
        const beforeMedian = r1(median(beforeGaps));
        const afterMedian = r1(median(afterGaps));
        const shift = r1(Math.abs(afterMedian - beforeMedian));

        assert.equal(shift <= MAX_MEDIAN_SHIFT_MS,
            true,
            'the median gap is ' + beforeMedian + ' ms on the ' + BEFORE.length +
            ' pre-change baselines (' + span(beforeGaps) + ') and ' + afterMedian + ' ms on the ' +
            AFTER.length + ' captures taken after (' + span(afterGaps) + ') - a shift of ' + shift +
            ' ms, above the ' + MAX_MEDIAN_SHIFT_MS + ' ms the case list allows. The change was not ' +
            'supposed to touch the splash, so how long it stays after the first row has to come out the ' +
            'same on both sides');

        // A shift of 0 ms is only believable if both medians are themselves inside the window; otherwise
        // two equally broken builds would answer "the spacing did not move" and pass.
        for (const [label, values, medianValue] of [
            ['before', beforeGaps, beforeMedian],
            ['after', afterGaps, afterMedian]
        ]) {
            assert.equal(medianValue > 0 && medianValue <= MAX_GAP_MS,
                true,
                'the ' + label + ' median is ' + medianValue + ' ms (' + span(values) +
                '), outside (0, ' + MAX_GAP_MS + ']. Two groups agreeing on a spacing outside the window ' +
                'is two builds agreeing on the same defect, not a spacing that did not move');
        }

        t.diagnostic('before (n=' + BEFORE.length + '): gaps ' + beforeGaps.map((v) => v.toFixed(1)).join(', ') +
            ' | median ' + beforeMedian.toFixed(1) + ' ms');
        t.diagnostic('after  (n=' + AFTER.length + '): gaps ' + afterGaps.map((v) => v.toFixed(1)).join(', ') +
            ' | median ' + afterMedian.toFixed(1) + ' ms');
        t.diagnostic('median shift: ' + shift.toFixed(1) + ' ms (tolerance ' + MS_TOL + ' is the writing ' +
            'of one number; the judgement here is against a ' + MAX_MEDIAN_SHIFT_MS + ' ms window)');
    });
