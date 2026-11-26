// Task: T-54 (job `boot-segments`) — case 19 of the case list (`T-54-plan.md`).
//
// Traceability: `docs/tasks/tasks.md` v3, T-54's DoD 7 — "every start's `phases=` reports the same
//   absence count it had before the job (`upstream-mounted` is still absent), the `summary`'s
//   `phases=` does not move" — read through the same row's `Corrections` block, which records that
//   count as `phases=9/10 absent=1` — plus the clause that opens the item: "do not change the phase
//   set". The fourth item of this case checks the run count DoD 6 asks for (3-5 cold starts), because
//   a phase set proved on two captures is a phase set nobody asked for.
//
// What this case proves, in one line: the phase SET of the committed cold starts is still exactly the
// ten names `PAGE_PHASE_NAMES` declares, written once each, its single absence is still
// `upstream-mounted` / `not-observable`, and that set is the one the pre-job capture
// `qa/T-02/page-boot.fixture.txt` still parses to — no phase was added, dropped or renamed.
//
// The four items, in the frozen list's order:
//   1. the phase name set is exactly the ten declared names — one line per name, no extras, no
//      duplicates, nothing missing, every name one of the ten (a typo is an eleventh name, not a
//      smaller table);
//   2. the one and only absent phase line is `phase=upstream-mounted state=absent
//      reason=not-observable` — an absence that borrowed a moment from somewhere else, and a second
//      absence, are both red here;
//   3. the ten names are item-by-item the set the PRE-JOB capture parses to. This is the item that
//      makes item 1 mean something: `PAGE_PHASE_NAMES` is imported from the parser, so a set that was
//      renamed in the declared list and in the captures together would agree with itself and pass
//      item 1 all day. The pre-job capture was taken before this job existed and cannot be re-cut, so
//      it is the anchor: a rename either shows up as an extra + a missing name here, or the old
//      capture stops parsing against the new closed set and this case fails naming the capture;
//   4. the captures number 3-5, and every file named `run-*.txt` is a numbered `run-<n>.txt`.
//
// WHAT THIS CASE DOES NOT PROVE, on purpose:
//   - the NUMBER `phases=9/10 absent=1`, and that the `summary` line agrees with the lines it
//     summarizes. The frozen list hands that number to `case-18-evidence-recompute` (item 5) and says
//     in as many words that the two cases must not be merged: case 18 judges the number, this case
//     judges the ten NAMES. Nothing here reads the count.
//   - nothing about the SEGMENTS (`[MEASURE-SEGMENT]`): those are `case-16` / `case-18`. This file
//     never looks at a segment line.
//   - that these captures were really printed by a cold start on the phone. A log line carries no
//     offline signature (`qa/gaps.md` G1), so "the four files exist and hold the same ten names" is
//     as far as a Node case can go.
//   - that the phase lines keep their declared ORDER. The item being judged is the SET ("do not change
//     the phase set"); an order change would not move a single name into or out of the set, so
//     asserting order here would fail a run for something this DoD does not ask about. (The order was
//     also unchanged in all four captures as they stand, which the run output of this case reports.)
//
// `QA_BOOT_SEGMENTS_EVIDENCE` — an optional directory to read the captures from instead of the
// repository's own, the same hook `case-16` uses. It exists for one thing only: the crew's rule that
// a deliberate red is produced inside a throwaway copy (`mktemp -d`), never by breaking a file in the
// working tree. Nothing in a normal run sets it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { PAGE_PHASE_NAMES, parsePageTimeline } from '../../entry/src/main/ets/core/page-phases.ts';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, '..', '..');

const EVIDENCE = process.env.QA_BOOT_SEGMENTS_EVIDENCE
    ? resolve(process.env.QA_BOOT_SEGMENTS_EVIDENCE)
    : join(repoRoot, 'docs', 'evidence', 'boot-segments');

/** The capture the previous job left behind: taken before T-54 existed, so it cannot be re-cut. */
const PRE_JOB_CAPTURE = join(repoRoot, 'qa', 'T-02', 'page-boot.fixture.txt');

/** A committed capture, by name. Anything under `run-*.txt` must be one of these. */
const RUN_FILE = /^run-([0-9]+)\.txt$/;

/** The marker a phase line, and the `summary` line, carry. */
const MARKER = '[MEASURE-PHASE]';

/**
 * One marker line, cut down to the part this case compares: the hilog prefix (epoch, pid, tag) and
 * the page URL are dropped, because the phase table is about the ten names, not about which of the
 * runs shouted them or which URL they came from.
 */
const MARKER_LINE = new RegExp('^\\' + MARKER + ' v=1 page=\\S+ (.*)$');

/** `phase=<name> ms=<number>` — a phase this run observed. The `ms=` token is anchored at the end. */
const REST_OBSERVED = /^phase=([a-z0-9-]+) ms=[0-9]+(?:\.[0-9]+)?$/;

/** `phase=<name> state=absent reason=<slug>` — a phase this run could not observe. */
const REST_ABSENT = /^phase=([a-z0-9-]+) state=absent reason=([a-z-]+)$/;

/** The page's own bookkeeping line. It carries no phase name and is not part of the set. */
const REST_SUMMARY = /^summary .+$/;

/**
 * The four captures, read once and cached.
 *
 * A capture is parsed into its three kinds of marker line and nothing else: a line under the marker
 * that is neither an observed phase, an absent phase nor the summary is collected in `unreadable`
 * instead of being skipped, because a phase line this case silently drops is a phase the set check
 * would then report as "missing" for the wrong reason.
 */
let cache = null;

function captures() {
    if (cache !== null) {
        return cache;
    }
    assert.equal(existsSync(EVIDENCE), true,
        'the captures are not there: ' + EVIDENCE + '. T-54 DoD 6 puts the whitelist-filtered runs of ' +
        '3-5 cold starts under docs/evidence/boot-segments/; without them there is no phase set to judge');

    cache = runFiles().map((file) => {
        const path = join(EVIDENCE, file);
        const lines = readFileSync(path, 'utf8').split(/\r?\n/).filter((line) => line.length > 0);
        const entries = [];
        const summaries = [];
        const unreadable = [];
        for (const line of lines) {
            const at = line.indexOf(MARKER);
            if (at < 0) {
                continue;
            }
            const head = MARKER_LINE.exec(line.substring(at).trim());
            assert.notEqual(head, null,
                file + ': this case cannot read a phase line it was handed, so it cannot judge the set: ' +
                line.substring(at).trim());
            const rest = head[1];
            if (REST_SUMMARY.test(rest)) {
                summaries.push(rest);
                continue;
            }
            const absent = REST_ABSENT.exec(rest);
            if (absent !== null) {
                entries.push({ kind: 'absent', name: absent[1], reason: absent[2], text: rest });
                continue;
            }
            const observed = REST_OBSERVED.exec(rest);
            if (observed !== null) {
                entries.push({ kind: 'observed', name: observed[1], text: rest });
                continue;
            }
            unreadable.push(rest);
        }
        return { file, entries, summaries, unreadable };
    });
    return cache;
}

/**
 * The committed captures, by name, in run order.
 *
 * Two rules here, and the second is the one that keeps `run-<n>.txt` from becoming a comment: every
 * file that starts with `run-` and ends with `.txt` has to BE a `run-<n>.txt`, so a stray
 * `run-old.txt` is named and refused rather than counted as one of the cold starts.
 */
function runFiles() {
    const candidates = readdirSync(EVIDENCE, { withFileTypes: true })
        .filter((entry) => entry.isFile() && /^run-.*\.txt$/i.test(entry.name))
        .map((entry) => entry.name);

    const problems = [];
    const numbered = [];
    for (const name of candidates) {
        const match = RUN_FILE.exec(name);
        if (match === null) {
            problems.push('`' + name + '` is not named `run-<n>.txt`');
            continue;
        }
        numbered.push({ name, n: Number(match[1]) });
    }
    if (problems.length > 0) {
        assert.fail(EVIDENCE + ': the run files do not have the shape of cold starts:\n  - ' +
            problems.join('\n  - '));
    }
    numbered.sort((a, b) => a.n - b.n);
    return numbered.map((run) => run.name);
}

/**
 * Compare two name collections as SETS and say, name by name, what moved.
 *
 * `actual` may hold a name more than once: a name written twice is two page loads in one buffer (or
 * a duplicated run), and it is reported as such instead of being collapsed by a `Set`.
 */
function setProblems(actual, expected) {
    const problems = [];
    const seen = new Map();
    for (const name of actual) {
        seen.set(name, (seen.get(name) ?? 0) + 1);
    }
    for (const [name, count] of seen) {
        if (count > 1) {
            problems.push('`' + name + '` is written ' + count + ' times');
        }
        if (!expected.includes(name)) {
            problems.push('`' + name + '` is not in the expected set (added or renamed)');
        }
    }
    for (const name of expected) {
        if (!seen.has(name)) {
            problems.push('`' + name + '` is in the expected set and has no line here (dropped or renamed)');
        }
    }
    return problems;
}

/** The names of one capture, in file order. A duplicate stays a duplicate. */
function namesOf(capture) {
    return capture.entries.map((entry) => entry.name);
}

/** A `run-` list as a failure message should say it. */
function sayRuns(files) {
    return files.length === 0 ? 'none' : files.join(', ');
}

// ---------------------------------------------------------------------------------------------------
// 1. The set. DoD 7, "do not change the phase set".
// ---------------------------------------------------------------------------------------------------

test('DoD 7: every capture writes exactly the ten declared phase names, one line each', () => {
    for (const capture of captures()) {
        if (capture.unreadable.length > 0) {
            assert.fail(capture.file + ': ' + capture.unreadable.length + ' phase line(s) are neither an ' +
                'observed phase nor an absence, so the set this case would compare is not the set the ' +
                'capture holds:\n  - ' + capture.unreadable.join('\n  - '));
        }

        const names = namesOf(capture);
        const problems = setProblems(names, PAGE_PHASE_NAMES);
        if (problems.length > 0) {
            assert.fail(capture.file + ': the phase set moved. Expected the ' + PAGE_PHASE_NAMES.length +
                ' declared names (' + PAGE_PHASE_NAMES.join(', ') + '); the capture carries ' + names.length +
                ' phase line(s):\n  - ' + problems.join('\n  - '));
        }

        // The set identity above already implies the count; stating it separates "a name is wrong" from
        // "a line is extra or missing", which is the difference a reader needs in the message.
        assert.equal(names.length, PAGE_PHASE_NAMES.length,
            capture.file + ': ' + names.length + ' phase lines for ' + PAGE_PHASE_NAMES.length +
            ' declared phases; a table with a line too many or too few is not the same table');
    }

    assert.equal(captures().length > 0, true, 'there is no capture to judge under ' + EVIDENCE);
});

// ---------------------------------------------------------------------------------------------------
// 2. The one absence. DoD 7, "`upstream-mounted` is still absent".
// ---------------------------------------------------------------------------------------------------

test('DoD 7: the only absent phase line is upstream-mounted / not-observable, and it claims no moment', () => {
    const EXPECTED = 'phase=upstream-mounted state=absent reason=not-observable';

    for (const capture of captures()) {
        const absent = capture.entries.filter((entry) => entry.kind === 'absent');

        if (absent.length !== 1) {
            assert.fail(capture.file + ': ' + absent.length + ' absent phase line(s), expected exactly 1 (' +
                EXPECTED + '). An absence that appeared or disappeared is the absence COUNT moving, which ' +
                'is the thing this item guards. What the capture says:\n  - ' +
                (absent.length === 0 ? 'nothing is absent' : absent.map((entry) => entry.text).join('\n  - ')));
        }

        assert.equal(absent[0].text, EXPECTED,
            capture.file + ': the one absent phase line is `' + absent[0].text + '`, expected `' + EXPECTED +
            '`. A phase absent for another reason, or one that borrowed a moment from the line beside it, ' +
            'is not the same boot');
    }
});

// ---------------------------------------------------------------------------------------------------
// 3. The same set as the capture taken before this job. DoD 7, "no phase added, dropped or renamed".
// ---------------------------------------------------------------------------------------------------

test('DoD 7: the ten names are the set the pre-job capture still parses to', () => {
    assert.equal(existsSync(PRE_JOB_CAPTURE), true,
        'the pre-job capture is missing: ' + PRE_JOB_CAPTURE + '. It is the only witness of the phase set ' +
        'as it stood before this job; without it "the set did not move" has nothing to be compared with');

    const lines = readFileSync(PRE_JOB_CAPTURE, 'utf8').split(/\r?\n/).filter((line) => line.length > 0);

    // A refusal here is an ANSWER, not an accident: the parser's closed set is what refuses a capture
    // holding a name it does not declare, so a rename in `PAGE_PHASE_NAMES` makes this capture
    // unreadable. Report it as the phase set moving, naming the capture.
    let before;
    try {
        before = parsePageTimeline(lines);
    } catch (error) {
        assert.fail('the pre-job capture ' + PRE_JOB_CAPTURE + ' no longer parses against the current ' +
            'closed phase set: ' + error.message + '. That is what a renamed, dropped or added phase looks ' +
            'like from here - the capture was taken before this job and cannot be re-cut');
    }

    const beforeNames = [...before.phases.map((phase) => phase.name), ...before.absent.map((missing) => missing.name)];
    const againstDeclared = setProblems(beforeNames, PAGE_PHASE_NAMES);
    if (againstDeclared.length > 0) {
        assert.fail('the pre-job capture parses to ' + beforeNames.length + ' names that are not the ' +
            PAGE_PHASE_NAMES.length + ' names the parser declares, item by item:\n  - ' +
            againstDeclared.join('\n  - '));
    }
    assert.equal(beforeNames.length, PAGE_PHASE_NAMES.length,
        'the pre-job capture yields ' + beforeNames.length + ' phase names for ' + PAGE_PHASE_NAMES.length +
        ' declared phases');

    // And every capture of THIS job must carry that same set. Compared item by item against the names
    // the pre-job capture produced - not against the parser's declaration, which item 1 already did, so
    // that the two sides of the comparison are a capture taken before and a capture taken after.
    for (const capture of captures()) {
        const problems = setProblems(namesOf(capture), beforeNames);
        if (problems.length > 0) {
            assert.fail(capture.file + ': its phase set is not the pre-job set (' + beforeNames.join(', ') +
                '):\n  - ' + problems.join('\n  - '));
        }
    }
});

// ---------------------------------------------------------------------------------------------------
// 4. How many cold starts were committed. DoD 6 asks for 3-5; a set proved on two is not that.
// ---------------------------------------------------------------------------------------------------

test('DoD 7: the committed cold starts number between three and five', () => {
    assert.equal(existsSync(EVIDENCE), true, 'the evidence folder is missing: ' + EVIDENCE);

    const files = runFiles();
    assert.equal(files.length >= 3 && files.length <= 5, true,
        EVIDENCE + ': ' + files.length + ' cold start(s) committed (' + sayRuns(files) + '). T-54 DoD 6 asks ' +
        'for 3-5; "the phase set did not move" proved on fewer runs than that is a claim about fewer ' +
        'starts than the job measured, and more than five is a capture set nobody asked to keep');
});
