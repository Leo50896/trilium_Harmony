// QA case 14 — task T-54 (job `boot-segments`), case 14 of this round's plan
//   (`<job folder>/T-54-plan.md`, the `case-14-table-equals-artifact` row).
//
// Traceability: `docs/tasks/tasks.md` v2, T-54's **DoD item 3** — "影射钉在上游产物上: ... overlay 的影射表
//   与它们逐条相等。上游改了字，用例红并点名是哪一条漂了——不许静默错标成别的段".
//
// What this case proves, and it is the second half of DoD 3 (case-13 owns the first half):
//
//   the overlay's own mapping table (`SEGMENT_TABLE`: segment name -> the upstream splash status string
//   that marks the moment that segment started) is not just *spelled like* the nine strings the packed
//   artifact carries — it is bound to them **one for one, in the artifact's own order**. Every status
//   string of the table is found in the packed entry script, and the position where each one first
//   appears is **strictly increasing** when the table is read top to bottom.
//
// Why the order is the assertion, and not a nicety. `install()` records a segment when the MutationObserver
//   on `#splash-status` sees a text that `segmentOfStatus()` matched against this very table, and the
//   clock reading is the moment THAT text was written. If two entries swap strings, or one entry is
//   spelled with a later segment's text, the milliseconds are still produced, still plausible, still
//   printed nine lines — and they are attributed to the wrong step. Upstream writes the nine statuses in
//   one fixed order, so the table's order and the artifact's order are the same order or one of them is
//   lying. A strictly-increasing sequence of first appearances is the smallest check that sees it, and it
//   names the row that broke it.
//
// Where the table comes from, and why it is not copied into this file. The table is read from the module
//   the page actually runs (`compatibility/overlay/standalone/95-page-phases.js`, via `import`), because
//   that is the object `segmentOfStatus()` and `install()` consult — a transcription of the nine pairs
//   into this file would be a second copy, and the day the two drift this case would be measuring its own
//   copy instead of the page's map. Pinning the table to the *document* is case-12's job (DoD 2), and
//   pinning the artifact to the document is case-13's (DoD 3, first half); this case is the joint that
//   neither of those two can be: it compares the code's map against a different artifact on disk, so it
//   cannot be satisfied by the code agreeing with itself.
//
// What this case can NOT prove, and no wording of it can:
//
//   - that the nine strings still SAY what PRD §1 says. If upstream rewords a status and the table, the
//     artifact and the document are all changed to the new wording together, this case stays green: the
//     table still equals the artifact. That is case-12 (`case-12-one-segment-table`) and, for the `…`
//     character in particular, case-13.
//   - that this artifact was built from the source tree it sits in. The file name carries a build-chosen
//     hash, not a source digest, and re-running the build inside the suite is forbidden (`qa/gaps.md`
//     G6). "This bundle came from these sources" belongs to `compatibility/dist-manifest.sha256` and its
//     recomputation (`qa/T-02b/case-04-manifest-recompute.test.mjs` recomputes the list against the
//     bundle; `qa/T-03/case-20` and `qa/T-07/case-33` only check that the build left the working tree
//     clean).
//   - that a run on the phone reached these segments. This is a static comparison of two files on disk;
//     the device half is `docs/evidence/boot-segments/` (case-18/case-19) and `qa/gaps.md` G1.
//   - that a first appearance is the only appearance. A tenth copy of a string somewhere else in the
//     bundle does not make a segment mis-attributed — the page writes the text, not the bundle's own copy
//     of it — so it is reported nowhere here; "spelled exactly once" is about the overlay source and is
//     case-12's fourth part.
//
// Two environment knobs, both for the "can this case fail at all" proof and both unset in the suite:
//
//   QA_T54_PACKED_SRC        a throwaway folder holding a hand-broken copy of `main-<hash>.js` (the same
//                            knob case-13 uses, so one broken copy demonstrates both halves of DoD 3).
//   QA_T54_SEGMENT_OVERLAY   a throwaway copy of the overlay with two entries' strings swapped (name it
//                            `*.mjs` — a `.js` outside the repository has no `"type": "module"` beside it
//                            and Node would read it as CommonJS).
//
//   Neither knob weakens an assertion: every check below is red or green on the content of whatever it is
//   pointed at. Unset, both resolve from this file's own location, which is how the suite runs it.
//
// Read-only and repeatable: one folder listing, one file read, one module import. No build, no child
// process, no network, no device, nothing written anywhere, and nothing in the repository is touched. Run
// it twice in a row and the answer is the same, because nothing it reads moves.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
/** The repository root this file sits in: `qa/T-54/` -> two levels up. */
const repoRoot = resolve(here, '..', '..');

const OVERLAY_FILE = '95-page-phases.js';
const REPO_OVERLAY = join(repoRoot, 'compatibility', 'overlay', 'standalone', OVERLAY_FILE);

/** The overlay whose table is read: the repository's own, unless a throwaway copy is named. */
const OVERLAY_PATH = (process.env.QA_T54_SEGMENT_OVERLAY ?? '') !== ''
    ? resolve(process.env.QA_T54_SEGMENT_OVERLAY)
    : REPO_OVERLAY;

/** Where the build writes the standalone bundle: the folder the DoD means by "打包后的 ...". */
const DEFAULT_PACKED_SRC = join(
    repoRoot, 'entry', 'src', 'main', 'resources', 'rawfile', 'standalone', 'src'
);

/** The folder holding the packed entry script: the real one, unless a throwaway copy is named. */
const PACKED_SRC = (process.env.QA_T54_PACKED_SRC ?? '') !== ''
    ? resolve(process.env.QA_T54_PACKED_SRC)
    : DEFAULT_PACKED_SRC;

/** The command that produces the folder above, quoted in every "it is not there" message. */
const BUILD = 'node compatibility/build/build-hap.mjs';

/**
 * One string as a failure message can carry it: quoted, with the code points of its last three
 * characters.
 *
 * The tail is what a "looks identical in a terminal" reword changes: U+2026 (`…`) is one character and
 * three ASCII periods are three, and the two are indistinguishable in a console font. A message that
 * prints only the text would send the reader looking at the artifact for a difference it cannot see.
 */
function spell(text) {
    const chars = Array.from(String(text));
    const tail = chars.slice(-3)
        .map((ch) => 'U+' + ch.codePointAt(0).toString(16).toUpperCase().padStart(4, '0'))
        .join(' ');
    return JSON.stringify(String(text)) + ' (ends with ' + tail + '; ' + chars.length + ' chars)';
}

/** The same string spelled the way a hand reword usually gets it wrong: `…` replaced by three periods. */
function withAsciiDots(text) {
    return String(text).endsWith('\u2026')
        ? String(text).slice(0, -1) + '...'
        : String(text) + '...';
}

/**
 * The overlay's mapping table, as the page uses it: `SEGMENT_TABLE`, imported from the module itself.
 *
 * Loaded once and shared by the three tests below, so the three answers are about one table. The query
 * string on the import specifier is the pattern `qa/T-01` and `case-01` use to get a fresh module
 * instance; it also keeps this case's import out of any other case's cache slot.
 */
let tablePromise = null;
function loadTable() {
    if (tablePromise === null) {
        tablePromise = (async () => {
            assert.equal(existsSync(OVERLAY_PATH), true,
                'the overlay is missing: ' + OVERLAY_PATH + '. It holds the segment mapping table this ' +
                'case compares against the packed artifact — without it there is nothing to compare, ' +
                'and a run that cannot find the map is not a run that found the map correct');

            const page = await import(
                pathToFileURL(OVERLAY_PATH).href + '?case=table-equals-artifact'
            );

            assert.equal(Array.isArray(page.SEGMENT_TABLE), true,
                OVERLAY_FILE + ' must export SEGMENT_TABLE (an array of { name, status }): the nine ' +
                'segments and the nine splash status strings they are cut by are the map this whole ' +
                'measurement rests on. Without the export there is no table to hold against the ' +
                'artifact, and a green here would be a statement about nothing');

            return page.SEGMENT_TABLE.map((entry, index) => ({
                index,
                name: entry === null || entry === undefined ? undefined : entry.name,
                status: entry === null || entry === undefined ? undefined : entry.status
            }));
        })();
    }
    return tablePromise;
}

/**
 * The packed entry chunk and its text: `main-<hash>.js` under the standalone bundle's `src/`.
 *
 * The hash is chosen by the build, so the file is found by pattern and "found exactly once" is asserted:
 * the DoD pins the map on *the* artifact the phone loads, and a folder holding two of them no longer
 * answers which bundle that is. Picking one of two would be a guess that reads green either way.
 */
function packedEntry() {
    assert.equal(existsSync(PACKED_SRC), true,
        'the packed standalone bundle is not on disk: ' + PACKED_SRC + ' does not exist. This case reads ' +
        'the artifact the phone actually loads, so the folder has to be there — build it first: ' + BUILD);

    const found = readdirSync(PACKED_SRC).filter((name) => /^main-.*\.js$/.test(name)).sort();

    assert.notEqual(found.length, 0,
        'there is no packed entry script (main-<hash>.js) in ' + PACKED_SRC + ', so the mapping table ' +
        'cannot be held against the artifact at all. This is a missing build, not a missing behavior — ' +
        'build the HAP first: ' + BUILD);

    assert.equal(found.length, 1,
        'expected exactly one packed entry script (main-<hash>.js) in ' + PACKED_SRC + ', found ' +
        found.length + ': ' + found.join(', ') + '. The nine status strings are pinned on the one bundle ' +
        'the phone loads; with two of them here this case could read the stale one and still be green, so ' +
        'it refuses to guess. Rebuild (the build replaces the folder): ' + BUILD);

    const path = join(PACKED_SRC, found[0]);
    const text = readFileSync(path, 'utf8');
    assert.equal(text.length > 0, true,
        'the packed entry script ' + path + ' is empty (' + text.length + ' characters), so it is not the ' +
        'artifact the phone loads. Rebuild it: ' + BUILD);
    return { name: found[0], path, text };
}

/** The whole sequence as one line: what a reader needs to see the order without re-running the case. */
function sequence(placed) {
    return placed
        .map((entry) => entry.name + '@' + entry.at)
        .join(' < ');
}

// ---------------------------------------------------------------------------------------------------
// 0. The exam's own guard: the table read here is the shape the comparison needs.
//    A table of another length, or an entry whose fields are not strings, would make every position
//    below a position of the wrong thing — so it is asserted once, before anything is measured.
// ---------------------------------------------------------------------------------------------------

test('DoD 3: the table compared here is nine named entries, each with one status string', async () => {
    const table = await loadTable();

    assert.equal(table.length, 9,
        'SEGMENT_TABLE holds ' + table.length + ' entr' + (table.length === 1 ? 'y' : 'ies') + ', not nine' +
        (table.length === 0 ? '' : ': ' + table.map((entry) => String(entry.name)).join(', ')) + '. The ' +
        'count is DoD item 2\'s (case-12 owns it); it is asserted here because this case\'s statement is ' +
        'about the nine positions, and a table of another length would compare a different set of ' +
        'strings while reading exactly like a comparison of the nine');

    for (const entry of table) {
        const at = 'entry ' + (entry.index + 1) + ' of SEGMENT_TABLE';
        assert.equal(typeof entry.name === 'string' && entry.name.length > 0, true,
            at + ' has no usable `name` (' + JSON.stringify(entry.name) + '). A segment row without a name ' +
            'is a position in the artifact that cannot be attributed to any step');
        assert.equal(typeof entry.status === 'string' && entry.status.length > 0, true,
            at + ' (' + entry.name + ') has no usable `status` (' + JSON.stringify(entry.status) + '). The ' +
            'status string is the only thing that ties a row to the moment upstream wrote it; without a ' +
            'string there is nothing to look for in the artifact');
    }
});

// ---------------------------------------------------------------------------------------------------
// 1. Every status string of the table really is in the packed artifact.
//    This is DoD 3's "九条串逐条出现", seen from the table's side: a row whose string the bundle does not
//    carry is a segment the page can never mark, or marks at another step's text.
// ---------------------------------------------------------------------------------------------------

test('DoD 3: every status string in the table occurs in the packed artifact', async () => {
    const table = await loadTable();
    const artifact = packedEntry();

    for (const entry of table) {
        const at = artifact.text.indexOf(entry.status);
        if (at >= 0) {
            continue;
        }
        const asciiDots = withAsciiDots(entry.status);
        const looksLikeThreeDots = artifact.text.includes(asciiDots);
        assert.fail(
            'the table maps ' + entry.name + ' to ' + spell(entry.status) + ', and the packed entry ' +
            'script ' + artifact.name + ' does not contain that string at all (0 occurrences), so this ' +
            'segment can never be marked on the phone — or, worse, is marked at whatever other text ' +
            'happens to be compared. ' +
            (looksLikeThreeDots
                ? 'The artifact DOES contain ' + spell(asciiDots) + ' — the same words spelled with three ' +
                  'ASCII periods instead of the single U+2026 ellipsis. The table and the bundle are not ' +
                  'spelling the string the same way, so the comparison between them is already broken. '
                : 'Either upstream reworded its splash text and the table still carries the old wording, ' +
                  'or this bundle was built from other sources than the table describes. ') +
            'If the wording really changed upstream, the table has to be updated to the new wording on ' +
            'purpose (a change request), not loosened here: a table pinned on a string nobody writes ' +
            'silently reports "not reached" for a step that happened.'
        );
    }
});

// ---------------------------------------------------------------------------------------------------
// 2. The artifact writes the nine strings in the table's order.
//    This is DoD 3's "不许静默错标成别的段", made checkable: the table's row order and the order the
//    bundle spells the strings in are the same order, or one of the two rows is pointing at another
//    step's moment.
// ---------------------------------------------------------------------------------------------------

test('DoD 3: the artifact spells the nine strings in table order — first occurrences strictly increasing', async () => {
    const table = await loadTable();
    const artifact = packedEntry();

    const placed = table.map((entry) => ({ ...entry, at: artifact.text.indexOf(entry.status) }));

    // A string that is not in the bundle has no position, and comparing "no position" against a real one
    // would report an ordering problem where the real problem is a missing string. Say which it is.
    const missing = placed.find((entry) => entry.at < 0);
    if (missing !== undefined) {
        assert.fail(
            'the position of ' + missing.name + ' cannot be compared, because its status string ' +
            spell(missing.status) + ' is not in the packed entry script ' + artifact.name + '. A missing ' +
            'string is reported by the found-check above; it is repeated here so that the ordering ' +
            'assertion below is never read as an ordering problem when it is a missing-wording problem'
        );
    }

    for (let index = 1; index < placed.length; index++) {
        const previous = placed[index - 1];
        const current = placed[index];

        if (current.at === previous.at) {
            assert.fail(
                'rows ' + index + ' (' + previous.name + ') and ' + (index + 1) + ' (' + current.name + ') ' +
                'both first appear at 0-based character offset ' + current.at + ' of ' + artifact.name +
                '. One text cannot mark two segments: either the two rows carry the same status string — ' +
                'in which case one splash text starts two segments and the second one gets the first ' +
                'one\'s milliseconds — or one string is a prefix of the other and the shorter one found ' +
                'the longer one\'s text. Either way one of the two names is bound to another step\'s ' +
                'moment, and nothing else in the job would notice. Offsets, in table order: ' +
                sequence(placed)
            );
        }

        if (current.at < previous.at) {
            assert.fail(
                'the table\'s order and the artifact\'s order disagree at row ' + (index + 1) + ' (' +
                current.name + '): its status string ' + spell(current.status) + ' first appears at ' +
                '0-based character offset ' + current.at + ' of ' + artifact.name + ', which is BEFORE ' +
                'offset ' + previous.at + ' where row ' + index + ' (' + previous.name + ', ' +
                spell(previous.status) + ') first appears. Upstream writes the nine statuses in one fixed ' +
                'order, so a row whose string sits earlier in the bundle than the row above it is bound to ' +
                'another step\'s text — the milliseconds it records are real and are attributed to the ' +
                'wrong segment, and the report would still print nine plausible lines. Offsets, in table ' +
                'order: ' + sequence(placed)
            );
        }
    }
});
