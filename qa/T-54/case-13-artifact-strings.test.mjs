// QA case 13 — task T-54 (job `boot-segments`), DoD item 3.
// Traceability: `docs/tasks/tasks.md` v2, T-54's **DoD 3** ("影射钉在上游产物上"): the nine segment
//   names are each cut by one of the nine splash status strings upstream itself writes, and the case
//   reads the **packed** artifact the phone loads — `entry/src/main/resources/rawfile/standalone/
//   src/main-*.js` — to assert those nine strings are really there.
// Proves: the packed entry script that is on disk right now carries all nine status strings of PRD §1
//   §"要切成的段" table, verbatim, with U+2026 (`…`) as the ellipsis. A reworded upstream splash string
//   is red here **naming the segment it belongs to**, so the mapping table cannot silently drift onto
//   another step's text and re-attribute every millisecond to the wrong place.
//
// What this case can NOT prove, and no wording of it can: that this artifact was built from the source
//   tree it sits in. The file name carries a content hash chosen by the build, not a source digest, and
//   nothing here re-runs the build (a build in the suite is forbidden — `qa/gaps.md` G6). "This bundle
//   came from these sources" is the job of `compatibility/dist-manifest.sha256` and its recomputation
//   (`qa/T-02b/case-04-manifest-recompute.test.mjs` recomputes the list against the bundle,
//   `qa/T-02b/case-01-upstream-pins.test.mjs` checks the upstream inputs, and `qa/T-03/case-20` /
//   `qa/T-07/case-33` check that the build left the working tree clean), not of this case.
//
// Why the "exactly one" half is an assertion and not a convenience. The status strings live in the
//   packed entry chunk, whose file name embeds a hash that changes on every build, so the file is
//   found by pattern. Zero matches is a tree with no build in it — not a pass, not a skip — and the
//   message says which command produces the file. Two or more matches means the pattern no longer
//   identifies one artifact, and picking one of them would be a guess about which bundle the phone
//   loads: it goes red and says how many it found, by name.
//
// Both halves of DoD 3 are in this folder on purpose. `case-14-table-equals-artifact` compares the
//   overlay's table against this artifact's strings; this case owns the artifact half alone, so its
//   red is about the bundle and about nothing else, and neither case needs the other to have run.
//
// `QA_T54_PACKED_SRC` exists for exactly one purpose: pointing the case at a throwaway `src` folder
//   holding a hand-broken copy of the entry script, so the "this check can fail" proof runs without
//   writing anywhere in the repository. Unset — how it runs in the suite and how it ran green for this
//   report — it is always the real folder resolved from this file's own location. The override
//   weakens nothing: every assertion below reads whatever folder it is given, and is red or green on
//   that folder's own content. It is also what makes the "no file" and "two files" branches
//   demonstrable without touching the tree.
//
// Read-only: one folder listing and one file read. No build, no child process, no network, no device,
// no temporary folder written, nothing in the repository changed. Repeatable: run it twice in a row
// and the answer is the same, because nothing it reads moves.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
/** The repository root this file sits in: `qa/T-54/` -> two levels up. */
const repoRoot = resolve(here, '..', '..');

/** Where the build writes the standalone bundle, and the one folder the DoD names. */
const DEFAULT_PACKED_SRC = join(
    repoRoot, 'entry', 'src', 'main', 'resources', 'rawfile', 'standalone', 'src'
);

/** The throwaway folder of the "can it fail at all" run; unset in the suite. */
const PACKED_SRC = (process.env.QA_T54_PACKED_SRC ?? '') !== ''
    ? resolve(process.env.QA_T54_PACKED_SRC)
    : DEFAULT_PACKED_SRC;

/** The command that produces the folder above, quoted in every "it is not there" message. */
const BUILD = 'node compatibility/build/build-hap.mjs';

/**
 * The nine segments and the upstream splash status string each one is cut by, in boot order, copied
 * from PRD §1's table (and from `apps/standalone/src/main.ts`'s `STANDALONE_STARTUP_PHASES`).
 *
 * The literals are the point of the case: an upstream reword has to be a red that names the segment,
 * not a table that quietly points at nothing. The ellipsis is U+2026 (`…`), one character — the
 * `threeAsciiDots` variant below is what a "looks the same in a terminal" rewrite produces, and it is
 * named in the failure message so that red says which of the two mistakes happened.
 */
const SEGMENTS = [
    { name: 'splash-service-worker', status: 'Setting up offline support…' },
    { name: 'splash-worker-modules', status: 'Starting up…' },
    { name: 'splash-sqlite', status: 'Loading the database engine…' },
    { name: 'splash-database', status: 'Opening the database…' },
    { name: 'splash-core', status: 'Loading Trilium…' },
    { name: 'splash-becca', status: 'Reading your notes…' },
    { name: 'splash-application', status: 'Loading the application…' },
    { name: 'splash-interface', status: 'Building the interface…' },
    { name: 'splash-notes', status: 'Loading the note tree…' }
];

/** The last character of every status string: one U+2026, never three ASCII periods. */
const ELLIPSIS = '\u2026';

/**
 * The packed entry chunk: `main-<hash>.js`. The hash is chosen by the build, so the file is found
 * rather than named — and "found exactly once" is itself asserted, because the DoD points at *the*
 * artifact and a folder holding two of them no longer answers which bundle the phone loads.
 */
function packedEntry() {
    assert.equal(existsSync(PACKED_SRC), true,
        'the packed standalone bundle is not on disk: ' + PACKED_SRC + ' does not exist. This case ' +
        'reads the artifact the phone actually loads, so the folder has to be there — build it first: ' +
        BUILD);

    const found = readdirSync(PACKED_SRC).filter((name) => /^main-.*\.js$/.test(name)).sort();

    assert.notEqual(found.length, 0,
        'there is no packed entry script (main-<hash>.js) in ' + PACKED_SRC + ', so the nine splash ' +
        'status strings cannot be checked against the artifact at all. This is a missing build, not a ' +
        'missing behavior — build the HAP first: ' + BUILD);

    assert.equal(found.length, 1,
        'expected exactly one packed entry script (main-<hash>.js) in ' + PACKED_SRC + ', found ' +
        found.length + ': ' + found.join(', ') + '. The status strings are pinned on the one bundle the ' +
        'phone loads; with two of them here this case could read the stale one and still be green, so ' +
        'it refuses to guess. Rebuild (the build replaces the folder): ' + BUILD);

    const path = join(PACKED_SRC, found[0]);
    const text = readFileSync(path, 'utf8');
    assert.equal(text.length > 0, true,
        'the packed entry script ' + path + ' is empty (' + text.length + ' characters), so it is not ' +
        'the artifact the phone loads. Rebuild it: ' + BUILD);
    return { name: found[0], path, text };
}

/** How many times one literal occurs in a text, counted without a regular expression. */
function count(text, needle) {
    let total = 0;
    let at = text.indexOf(needle);
    while (at >= 0) {
        total++;
        at = text.indexOf(needle, at + needle.length);
    }
    return total;
}

test('DoD 3: the packed artifact carries all nine splash status strings, verbatim', () => {
    const entry = packedEntry();

    // One message per string, so a red names the segment, the string that was looked for, and what the
    // artifact has instead — the DoD's "点名是哪一条漂了" read literally.
    for (const segment of SEGMENTS) {
        const hits = count(entry.text, segment.status);
        if (hits > 0) {
            continue;
        }
        const asciiDots = segment.status.substring(0, segment.status.length - 1) + '...';
        const looksLikeThreeDots = entry.text.includes(asciiDots);
        assert.fail(
            'segment ' + segment.name + ' is cut by the upstream splash status "' + segment.status + '", ' +
            'and the packed entry script ' + entry.name + ' does not contain it (' + hits + ' occurrences). ' +
            (looksLikeThreeDots
                ? 'The artifact does contain "' + asciiDots + '" — the same text spelled with three ASCII ' +
                  'periods instead of the single U+2026 ellipsis, so the literal here and the literal ' +
                  'upstream are not the same string anymore. '
                : 'Upstream reworded its splash text, or this bundle was built from other sources. ') +
            'A mapping table pinned on a string the artifact does not contain would mark this segment at ' +
            'another step\'s moment, or never mark it at all, and nothing else in the job would notice. ' +
            'If the wording really changed upstream, this case has to be updated to the new wording on ' +
            'purpose (a CRD), not loosened.'
        );
    }

    // No silent duplicate: every one of the nine is its own string in the artifact as well as in the
    // table, so a single observed text cannot stand for two segments.
    const seen = new Map();
    for (const segment of SEGMENTS) {
        const previous = seen.get(segment.status);
        assert.equal(previous, undefined,
            'segments ' + previous + ' and ' + segment.name + ' are cut by the same status string "' +
            segment.status + '". One text in the artifact would then mark both segments at one moment, ' +
            'and the second half of the boot would have no measurement of its own');
        seen.set(segment.status, segment.name);
    }
});

test('DoD 3: the nine literals this case looks for are the PRD\'s, with one U+2026 each', () => {
    // Guards the case against its own silent drift. If someone "tidies" a literal below into three
    // ASCII periods, the assertion above would go red and blame the artifact for a typo that is in this
    // file — this test is the one that says where the mistake really is.
    assert.equal(SEGMENTS.length, 9,
        'PRD 1 declares nine segments; this case holds ' + SEGMENTS.length + ' of them, so it would ' +
        'leave a segment unpinned without saying so');

    for (const segment of SEGMENTS) {
        assert.equal(segment.status.endsWith(ELLIPSIS), true,
            'the literal for ' + segment.name + ' must end with one U+2026 ellipsis, as upstream\'s ' +
            'splash text does. This is a defect in this case file, not in the artifact');
        assert.equal(segment.status.endsWith('...'), false,
            'the literal for ' + segment.name + ' ends with three ASCII periods; upstream writes U+2026, ' +
            'so a three-dot literal would never match the artifact and would fail for the wrong reason');
        assert.equal(segment.status.includes('\u2026') && segment.status.indexOf('\u2026') ===
            segment.status.length - 1, true,
            'the only U+2026 of ' + segment.name + '\'s status string is the last character; a second one ' +
            'inside the text is not what upstream writes');
    }

    assert.deepEqual(SEGMENTS.map((segment) => segment.name), [
        'splash-service-worker', 'splash-worker-modules', 'splash-sqlite', 'splash-database',
        'splash-core', 'splash-becca', 'splash-application', 'splash-interface', 'splash-notes'
    ], 'the nine names, in PRD 1\'s boot order: the order is what lets a reader see a segment missing ' +
        'rather than merely a different set');
});
