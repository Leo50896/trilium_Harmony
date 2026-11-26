// Task: T-56 (job `resume-chunks`) - the `[MEASURE-MARK]` channel, DoD item 1, second half.
//
// Traceability: `docs/tasks/tasks.md` v5, **T-56 DoD item 1, second half** - a duplicate name, a name
// nobody declared, another version, and a `state=absent` line that also carries `ms=` are all refused,
// and the refusal names the offending line. (The first half of the same item - one line per declared
// mark, `ms=`/`src=` when observed, `state=absent reason=<why>` when not - is `T-56-02`.)
//
// What this case proves: for each of those four malformed shapes, spliced one at a time into a capture
// that otherwise parses (`docs/evidence/resume-chunks/cold-1.txt`, whose own mark line is removed and
// replaced by one legal mark line), `parsePageTimeline` REFUSES the capture rather than answering a
// timeline that adopted the bad line, and the refusal quotes that line and says what is wrong with it.
// Every case therefore checks three things at once: refused, that line named, and the good capture -
// the same one, minus the bad line - still answered as exactly one mark.
//
// On the plan's wording: `M1-plan.md`'s line `T-56-05-rejects-four` asked that `marks` be left holding
// only the legal entry (length 1) *after* the refusal. This parser answers no timeline at all for such
// a capture - it refuses the capture, not the one line - and that is the stricter reading of "拒". So
// the "length 1" half is asserted on the capture WITHOUT the bad line, which is what makes the refusal
// attributable to the bad line alone instead of to the shared fixture. Written up in the report.
//
// What this case does NOT prove: that the page side (`compatibility/overlay/standalone/95-page-phases.js`)
// never writes one of these four shapes on a real device. The four lines below are hand-built; none of
// the committed captures carries a malformed mark line, and this suite has no device (qa/gaps.md G1).
//
// Read-only: it imports the parser and reads one committed capture. It writes nothing, anywhere.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
    MARK_ANSWER_VERSION,
    MARK_NAMES,
    parsePageTimeline
} from '../../entry/src/main/ets/core/page-phases.ts';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, '..', '..');

/** One real cold start of this job: the capture every case below splices its bad line into. */
const CAPTURE = join(repoRoot, 'docs', 'evidence', 'resume-chunks', 'cold-1.txt');

/** The page the host asks about; every line of one load carries it. */
const PAGE = 'http://127.0.0.1:19281/index.html';

/** The one mark this job declares, and the one the DoD item under test names. */
const MARK = 'app-chunks-fetched';

/** A legal mark line, in the shape DoD item 1's first half asks for: `v=1`, `ms=`, `src=`. */
const LEGAL = '[MEASURE-MARK] v=' + MARK_ANSWER_VERSION + ' page=' + PAGE + ' name=' + MARK +
    ' ms=1112.1 src=resource-timing';

/**
 * The phase lines of the real capture, and nothing else.
 *
 * A capture needs every declared phase and the summary line to parse, and the page's own mark line is
 * dropped here so each case controls the whole mark channel: one legal line plus exactly one bad one.
 * A missing or unreadable capture fails here rather than turning into a green run over a stub.
 */
function phaseLinesOf(path) {
    assert.equal(existsSync(path), true,
        'the capture this case splices into is missing: ' + path +
        '. Every case below needs a boot that really parses, not a hand-made stand-in');
    const out = [];
    for (const raw of readFileSync(path, 'utf8').split('\n')) {
        const line = raw.trim();
        if (line.startsWith('[MEASURE-PHASE] ')) {
            out.push(line);
        }
    }
    return out;
}

const BASE = phaseLinesOf(CAPTURE);

/** The one legal mark line on its own: one declared mark, answered. */
const GOOD_CAPTURE = BASE.concat([LEGAL]);

/**
 * The message of the refusal `lines` earns, or `null` when the parser answered instead.
 *
 * The refusal IS the answer under test, so the message is read rather than only counted: "refused" and
 * "refused, and the reader can see which line" are different results and only the second one is what
 * DoD item 1 asks for.
 */
function refusalOf(lines) {
    try {
        parsePageTimeline(lines);
    } catch (error) {
        return String(error && error.message ? error.message : error);
    }
    return null;
}

/**
 * The four shapes DoD item 1's second half names, one bad line each.
 *
 * `says` holds the fragments the refusal has to carry about that line: the duplicate has to say it is
 * a duplicate, the unknown name has to appear, the other version has to appear, and `absent` with a
 * moment has to be called out on both halves. `quotes` is asserted on top of that for every case: the
 * refusal has to print the offending line itself.
 */
const REFUSALS = [
    {
        what: 'the same declared name on two lines',
        line: '[MEASURE-MARK] v=' + MARK_ANSWER_VERSION + ' page=' + PAGE + ' name=' + MARK +
            ' ms=1204.0 src=resource-timing',
        says: [MARK, 'appears twice']
    },
    {
        what: 'a name nobody declared',
        line: '[MEASURE-MARK] v=' + MARK_ANSWER_VERSION + ' page=' + PAGE +
            ' name=not-a-declared-mark ms=1112.1 src=resource-timing',
        says: ['not-a-declared-mark', 'is not one of the declared marks']
    },
    {
        what: 'another version of the mark line',
        line: '[MEASURE-MARK] v=2 page=' + PAGE + ' name=' + MARK + ' ms=1112.1 src=resource-timing',
        says: ['v=2', 'reads v=' + MARK_ANSWER_VERSION]
    },
    {
        what: 'state=absent together with ms=',
        line: '[MEASURE-MARK] v=' + MARK_ANSWER_VERSION + ' page=' + PAGE + ' name=' + MARK +
            ' state=absent reason=not-observed ms=1112.1',
        says: [MARK + ' mark says state=absent', 'carries ms=1112.1']
    }
];

// The preconditions the four cases rest on. Each one is a way the four cases could pass while proving
// nothing, so each one fails loudly instead.
test('T-56 DoD 1: the fixture is a real boot, and one legal mark line is answered as one mark', () => {
    assert.deepEqual(MARK_NAMES.indexOf(MARK) >= 0, true,
        'the DoD item under test is about ' + MARK + ', which this parser does not declare: ' +
        MARK_NAMES.join(', '));
    assert.equal(MARK_ANSWER_VERSION, 1,
        'the legal line above is written with v=1, the version DoD item 1 names; the parser now reads v=' +
        MARK_ANSWER_VERSION + ', so the legal line is no longer the shape the DoD describes');
    assert.equal('2' === String(MARK_ANSWER_VERSION), false,
        'the "another version" case needs a version other than the one the parser reads, and both are ' +
        MARK_ANSWER_VERSION + ' - the third case would then be testing a legal line');

    // The capture parses without any mark line: no line at all answers an EMPTY list (that is the
    // pre-job capture case, T-56-03), and it proves every declared phase and the summary line are here.
    const bare = parsePageTimeline(BASE);
    assert.deepEqual(bare.marks, [],
        'a capture with no mark line must answer an empty mark list, not [' + bare.marks.length + ']');

    // One legal line, and the answer is exactly one mark with the number the line carries.
    const answer = parsePageTimeline(GOOD_CAPTURE);
    assert.equal(answer.marks.length, 1,
        'one declared mark, one line: the answer must hold exactly one mark, not ' + answer.marks.length);
    assert.equal(answer.marks[0].name, MARK,
        'the one mark answered must be ' + MARK + ', not ' + answer.marks[0].name);
    assert.equal(answer.marks[0].ms, 1112.1,
        'the mark must carry the ms= its line says (1112.1), not ' + answer.marks[0].ms);
    assert.equal(answer.marks[0].absentReason, '',
        'an observed mark carries no absent reason, but this one carries "' +
        answer.marks[0].absentReason + '"');
});

for (const refusal of REFUSALS) {
    test('T-56 DoD 1: ' + refusal.what + ' is refused, and the refusal names it', () => {
        const message = refusalOf(BASE.concat([LEGAL, refusal.line]));
        assert.notEqual(message, null,
            'the parser answered a capture that holds ' + refusal.line + '. A mark line that says ' +
            'two things at once (or names a mark nobody declared) has to be refused, because adopting ' +
            'it puts a moment into the timeline that no reader can count');

        for (const fragment of refusal.says) {
            assert.equal(message.indexOf(fragment) >= 0, true,
                'the refusal must say "' + fragment + '", because DoD item 1 asks for a refusal that ' +
                'names what is wrong. The whole message was: ' + message);
        }

        assert.equal(message.indexOf(refusal.line) >= 0, true,
            'the refusal must quote the offending line so a reader can open it. The line was: ' +
            refusal.line + '. The whole message was: ' + message);

        // The same capture without that one line is still answered as exactly one mark, so the
        // difference between green and refused is the bad line and nothing else in the fixture.
        const answer = parsePageTimeline(GOOD_CAPTURE);
        assert.equal(answer.marks.length, 1,
            'the legal mark line must still be the only mark answered - the bad line is refused, not ' +
            'adopted and not counted: the answer holds ' + answer.marks.length + ' marks');
        assert.equal(answer.marks[0].name, MARK,
            'the only mark answered must still be ' + MARK + ', not ' + answer.marks[0].name);
    });
}
