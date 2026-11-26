// QA case T-56-06 (job `resume-chunks`) - the five cold-start captures in the repository, each one
// whitelisted, each one carrying the three moments that cut the old 705-792 ms block, and each one
// with those moments in the only order that makes the cut mean anything.
//
// Traceability: `docs/tasks/tasks.md` v5, **T-56 DoD items 4 and 5**:
//   4. 3-5 real-device cold starts, and for every run `splash-application -> app-chunks-fetched` and
//      `app-chunks-fetched -> splash-notes` both have a value, with the two parts plus the seam
//      coming back to the block they cut, within 1 ms. (When ArkWeb offers no module-level resource
//      entry the run says `state=absent reason=no-resource-entries` and the block stays whole; that
//      counts as done, not as a failure - see "what it does NOT prove" below.)
//   5. the evidence is in the repository: `docs/evidence/resume-chunks/`, a README and `cold-<n>.txt`,
//      whitelisted lines only, and nothing else.
// This file is case `T-56-06-cold-five` of the round's case list (`M1-plan.md`, list A).
//
// What this case proves: for EACH of the five captures - each one, never "one of them is enough" -
//   1. every non-blank line starts with one of the six whitelisted markers, so this directory holds
//      measured lines and nothing else (DoD 5);
//   2. the answer's table is whole: 11 `[MEASURE-PHASE]` lines (ten named phases plus one summary),
//      9 `[MEASURE-SEGMENT]` lines, exactly 1 `[MEASURE-MARK]` line, and the summary's own count
//      agrees with the phase lines beside it;
//   3. the three moments are read out of THAT FILE'S OWN LINES - never out of the evidence README,
//      whose table is a second copy - and they are STRICTLY ordered `splash-application <
//      app-chunks-fetched < splash-notes`, so the mark really falls inside the block (DoD 4).
//
// Why the ordering is the assertion and the identity is not: `(mark - app) + (notes - mark)` equals
// `notes - app` for ANY three numbers, including a mark that sits before the block or after it. The
// round's own case list says so (`M1-plan.md` R4). So "the two parts add up to the whole" is checked
// here because DoD 4 asks for it, but it can never be the thing that goes red. What can go red, and
// is: the strict ordering, the line counts, and the demand that ALL FIVE captures hold.
//
// What it does NOT prove, said here rather than left to be discovered (it is reported as a gap line
// too):
//   - that five cold starts were really taken on a device. These files are the whitelist's output;
//     nothing in them, and nothing in Node, can tell a real capture from a hand-written one. This
//     case proves the captures are internally coherent and mutually consistent - not that they
//     happened, and not that the whitelist dropped no line or reordered one.
//   - the absent branch of DoD 4. A run ArkWeb gives no module-level resource entry to is supposed to
//     say `state=absent reason=no-resource-entries` and still count as done; a case that demanded a
//     numeric mark in all five captures would call that run a failure. The line SHAPE of that absent
//     branch is pinned by `qa/T-56/case-02-mark-line-and-absent.test.mjs`; here all five captures
//     carry a value, so this case pins the branch the evidence actually took.
//   - how the block splits inside "fetch + compile". That share stays unresolved, as the evidence
//     README says itself; this case only proves the mark falls inside the block.
//   - anything source-level, and anything about the page that produced these lines.
//
// `QA_T56_EVIDENCE` points this case at a copy of the evidence directory. That is how the two red
// runs recorded in the job folder's `red-T-56-06.md` broke a copy under %TEMP% instead of editing
// this repository to show a red: a red is only worth something if somebody saw it. Unset - which is
// what the runner does - the case reads `docs/evidence/resume-chunks/`.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, '..', '..');

/** Where the five captures live. Overridable only so a red run can use a throwaway copy. */
const EVIDENCE_DIR = process.env.QA_T56_EVIDENCE || join(repoRoot, 'docs', 'evidence', 'resume-chunks');

/** The five cold starts DoD 4 asks for. Every one of them has to hold on its own. */
const RUNS = [1, 2, 3, 4, 5];

/** The only line kinds this directory may hold (DoD 5, and the evidence README's own list). */
const WHITELIST = [
    '[MEASURE-PHASE]',
    '[MEASURE-SEGMENT]',
    '[MEASURE-MARK]',
    '[MEASURE-FETCH]',
    '[MEASURE-DIAG] gate open',
    '[PROBE] page end'
];

/** One decimal at least, as the page side writes it; `ms=0` would be a value nobody measured. */
const NUM = '\\d+(?:\\.\\d+)?';

// The three shapes a `[MEASURE-PHASE]` line may take: a phase with a moment, a phase this run could
// not observe, and the one summary line that closes the table.
const PHASE_VALUE = new RegExp(`^\\[MEASURE-PHASE\\] v=1 page=(\\S+) phase=([a-z0-9-]+) ms=(${NUM})$`);
const PHASE_ABSENT = /^\[MEASURE-PHASE\] v=1 page=(\S+) phase=([a-z0-9-]+) state=absent reason=([a-z-]+)$/;
const PHASE_SUMMARY = new RegExp(
    `^\\[MEASURE-PHASE\\] v=1 page=(\\S+) summary phases=(\\d+)/(\\d+) absent=(\\d+) sampled=(${NUM})$`
);

// A segment either has its moment or says why it does not; both shapes are legal for the nine.
const SEGMENT_VALUE = new RegExp(`^\\[MEASURE-SEGMENT\\] v=1 page=(\\S+) name=([a-z0-9-]+) ms=(${NUM})$`);
const SEGMENT_ABSENT = /^\[MEASURE-SEGMENT\] v=1 page=(\S+) name=([a-z0-9-]+) state=absent reason=([a-z-]+)$/;

// The mark channel: one line per declared mark, with the moment and where it came from (DoD 1).
const MARK = new RegExp(
    `^\\[MEASURE-MARK\\] v=1 page=(\\S+) name=([a-z0-9-]+) ms=(${NUM}) src=([a-z0-9-]+)$`
);

/**
 * One capture's non-blank lines. Blank lines are allowed - DoD 5 asks about the lines that are
 * there, and a trailing newline is not a line - so they are dropped before anything is counted.
 */
function readCapture(run) {
    const file = join(EVIDENCE_DIR, `cold-${run}.txt`);
    assert.equal(
        existsSync(file),
        true,
        `${file} is missing. DoD 4 asks for 3-5 cold-start captures in docs/evidence/resume-chunks/, ` +
            `and DoD 5 asks for them in the repository; this case needs cold-1..cold-5.txt.`
    );
    const text = readFileSync(file, 'utf8');
    const lines = text.split(/\r?\n/).filter((line) => line.trim() !== '');
    return { file, lines };
}

/**
 * The `ms=` a capture gives one segment, read out of that capture's own `[MEASURE-SEGMENT]` lines.
 * Exactly one line may carry it: two lines for one name is an answer nobody can read, zero lines
 * means the run did not measure the moment this case is about.
 */
function segmentMs(file, segments, name) {
    const hits = segments.filter((line) => {
        const match = line.match(SEGMENT_VALUE);
        return match !== null && match[2] === name;
    });
    if (hits.length === 1) {
        return Number(hits[0].match(SEGMENT_VALUE)[3]);
    }
    const absent = segments.filter((line) => {
        const match = line.match(SEGMENT_ABSENT);
        return match !== null && match[2] === name;
    });
    const why =
        absent.length > 0
            ? `The capture has ${absent.length} line(s) for it with state=absent instead, so this run ` +
              `has no moment for ${name}: ${absent.join(' | ')}`
            : `No line names ${name} at all.`;
    assert.equal(
        hits.length,
        1,
        `${file}: expected exactly one [MEASURE-SEGMENT] line carrying a ms= for name=${name}, ` +
            `found ${hits.length}. ${why}`
    );
    return Number.NaN; // unreachable; keeps the shape of the function obvious.
}

for (const run of RUNS) {
    test(`cold-${run}.txt: whitelisted only, 11 phases + 9 segments + 1 mark, and splash-application < app-chunks-fetched < splash-notes`, () => {
        const { file, lines } = readCapture(run);

        // --- DoD 5: this directory holds measured, whitelisted lines and nothing else --------------
        const stray = lines.filter((line) => !WHITELIST.some((prefix) => line.startsWith(prefix)));
        assert.deepEqual(
            stray,
            [],
            `${file}: these ${stray.length} non-blank line(s) start with none of the six whitelisted ` +
                `markers (${WHITELIST.join(', ')}), so either the capture was not filtered or a line ` +
                `was added from somewhere else:\n  ${stray.join('\n  ')}`
        );

        // --- the capture is one page load, not lines stitched from several ------------------------
        const pages = new Set(
            lines
                .map((line) => line.match(/ page=(\S+)/))
                .filter((match) => match !== null)
                .map((match) => match[1])
        );
        assert.equal(
            pages.size,
            1,
            `${file}: the capture carries ${pages.size} distinct page= values ` +
                `(${[...pages].join(', ')}), so its lines cannot be one page load - and three moments ` +
                `taken from different loads do not measure one block.`
        );

        const phases = lines.filter((line) => line.startsWith('[MEASURE-PHASE]'));
        const segments = lines.filter((line) => line.startsWith('[MEASURE-SEGMENT]'));
        const marks = lines.filter((line) => line.startsWith('[MEASURE-MARK]'));

        // --- the phase table: ten named phases plus one summary, which is the 11 of the case list --
        assert.equal(
            phases.length,
            11,
            `${file}: expected 11 [MEASURE-PHASE] lines (ten named phases plus one summary), ` +
                `found ${phases.length}:\n  ${phases.join('\n  ')}`
        );
        const unparsedPhases = phases.filter(
            (line) => !PHASE_VALUE.test(line) && !PHASE_ABSENT.test(line) && !PHASE_SUMMARY.test(line)
        );
        assert.deepEqual(
            unparsedPhases,
            [],
            `${file}: these [MEASURE-PHASE] line(s) are in none of the three shapes ` +
                `(phase with ms=, phase with state=absent, summary):\n  ${unparsedPhases.join('\n  ')}`
        );

        const namedPhases = phases.filter((line) => PHASE_VALUE.test(line) || PHASE_ABSENT.test(line));
        const summaries = phases.filter((line) => PHASE_SUMMARY.test(line));
        assert.equal(
            namedPhases.length,
            10,
            `${file}: expected 10 named phase lines beside the summary, found ${namedPhases.length}:\n  ` +
                namedPhases.join('\n  ')
        );
        assert.equal(
            summaries.length,
            1,
            `${file}: expected exactly one summary line ("summary phases=x/y absent=n sampled=..."), ` +
                `found ${summaries.length}:\n  ${summaries.join('\n  ')}`
        );

        const phaseNames = namedPhases.map((line) => {
            const withValue = line.match(PHASE_VALUE);
            return withValue ? withValue[2] : line.match(PHASE_ABSENT)[2];
        });
        assert.equal(
            new Set(phaseNames).size,
            phaseNames.length,
            `${file}: a phase is listed twice (${phaseNames.join(', ')}); one phase, one line.`
        );

        // The summary is the table's own arithmetic: it must count the ten named phases beside it,
        // not some other table. This is what stops a summary line from being carried over from
        // another run.
        const summary = summaries[0].match(PHASE_SUMMARY);
        const declaredPhases = Number(summary[3]);
        const countedPhases = Number(summary[2]);
        const claimedAbsent = Number(summary[4]);
        const actualAbsent = namedPhases.filter((line) => PHASE_ABSENT.test(line)).length;
        assert.equal(
            declaredPhases,
            10,
            `${file}: the summary says "phases=${countedPhases}/${declaredPhases}", but this job's phase ` +
                `set is ten names (T-56 DoD 3: the phase set did not move).`
        );
        assert.equal(
            countedPhases,
            declaredPhases - claimedAbsent,
            `${file}: the summary is not self-consistent - phases=${countedPhases}/${declaredPhases} ` +
                `with absent=${claimedAbsent} does not add up: ${summaries[0]}`
        );
        assert.equal(
            claimedAbsent,
            actualAbsent,
            `${file}: the summary claims absent=${claimedAbsent} but ${actualAbsent} phase line(s) ` +
                `below it carry state=absent.`
        );

        // --- the nine segments: one line per segment name, 9 of them (T-56 DoD 3) -----------------
        assert.equal(
            segments.length,
            9,
            `${file}: expected 9 [MEASURE-SEGMENT] lines (one per segment, T-56 DoD 3), found ` +
                `${segments.length}:\n  ${segments.join('\n  ')}`
        );
        const unparsedSegments = segments.filter(
            (line) => !SEGMENT_VALUE.test(line) && !SEGMENT_ABSENT.test(line)
        );
        assert.deepEqual(
            unparsedSegments,
            [],
            `${file}: these [MEASURE-SEGMENT] line(s) are in neither legal shape ` +
                `(name with ms=, or name with state=absent reason=):\n  ${unparsedSegments.join('\n  ')}`
        );
        const segmentNames = segments.map((line) => {
            const withValue = line.match(SEGMENT_VALUE);
            return withValue ? withValue[2] : line.match(SEGMENT_ABSENT)[2];
        });
        assert.equal(
            new Set(segmentNames).size,
            9,
            `${file}: the nine segment lines do not carry nine distinct names ` +
                `(${segmentNames.join(', ')}); one segment, one line.`
        );

        // --- the mark: exactly one line, the declared mark, with its moment (DoD 1's shape) ------
        assert.equal(
            marks.length,
            1,
            `${file}: expected exactly one [MEASURE-MARK] line, found ${marks.length}:\n  ` +
                marks.join('\n  ')
        );
        const mark = marks[0].match(MARK);
        assert.notEqual(
            mark,
            null,
            `${file}: the one [MEASURE-MARK] line is not in the declared shape ` +
                `"[MEASURE-MARK] v=1 page=<url> name=<name> ms=<number> src=<source>": ${marks[0]}`
        );
        assert.equal(
            mark[2],
            'app-chunks-fetched',
            `${file}: the mark line names "${mark[2]}"; this job declares one mark, ` +
                `app-chunks-fetched (T-56 DoD 1).`
        );
        assert.equal(
            mark[4],
            'resource-timing',
            `${file}: the mark came from "${mark[4]}"; DoD 2 says it is the Resource Timing ` +
                `responseEnd of the entry module's batch, so its src= is resource-timing.`
        );

        // --- the three moments, out of THIS capture's own lines (never the README's table) --------
        const applicationMs = segmentMs(file, segments, 'splash-application');
        const notesMs = segmentMs(file, segments, 'splash-notes');
        const markMs = Number(mark[3]);

        for (const [name, value] of [
            ['splash-application', applicationMs],
            ['app-chunks-fetched', markMs],
            ['splash-notes', notesMs]
        ]) {
            assert.ok(
                Number.isFinite(value) && value > 0,
                `${file}: ${name} reads as ${value}; a moment on the page clock has to be a positive ` +
                    `number, and DoD 4 says every run has a value for both parts of the block.`
            );
        }

        // --- the ordering: the mark falls INSIDE the block, strictly ------------------------------
        assert.ok(
            applicationMs < markMs,
            `${file}: splash-application (${applicationMs} ms) is not strictly before ` +
                `app-chunks-fetched (${markMs} ms). A mark at or before the block's start cuts ` +
                `nothing: the first part would be zero or negative (DoD 4).`
        );
        assert.ok(
            markMs < notesMs,
            `${file}: app-chunks-fetched (${markMs} ms) is not strictly before splash-notes ` +
                `(${notesMs} ms). A mark at or after the block's end cuts nothing: the second part ` +
                `would be zero or negative (DoD 4).`
        );

        // --- DoD 4's own arithmetic: both parts plus the seam are the block, within 1 ms ----------
        // Kept because the DoD asks for it. It cannot fail on its own (see the header), which is
        // exactly why the two assertions above it are here.
        const fetchPart = markMs - applicationMs;
        const evaluatePart = notesMs - markMs;
        const block = notesMs - applicationMs;
        assert.ok(
            Math.abs(fetchPart + evaluatePart - block) <= 1,
            `${file}: ${fetchPart} + ${evaluatePart} does not come back to the block ${block} ` +
                `within 1 ms (difference ${Math.abs(fetchPart + evaluatePart - block)}).`
        );
    });
}
