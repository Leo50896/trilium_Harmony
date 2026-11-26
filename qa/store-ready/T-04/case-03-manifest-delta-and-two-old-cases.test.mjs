// T-04 DoD 3,5 — T-04's own commit drops exactly four manifest entries, and the two cases DoD 5 names are green today.
// Traceability: task T-04 (`docs/tasks/tasks.md`, section "T-04 — 包里不再夹带上游 `*.spec.ts`"),
//   DoD item 3 ("`Select-String -Path compatibility/dist-manifest.sha256 -Pattern '\.spec\.ts$'` finds
//   nothing; `packed-files` goes from 2562 to 2558; `git diff --stat` shows those four deletions plus
//   the two `packed-files` / `packed-bytes` lines and nothing else") and DoD item 5 ("two existing cases
//   go red on purpose and are updated in the same commit, both landing on the new count:
//   `qa/T-03/case-17` and `qa/M0/case-01`"). It also serves PRD v4 MH2 ("the package no longer carries
//   upstream `.spec.ts` source files") through the record of what was packed, and M2-plan §3 R1, which
//   is the reason this case is written as a diff and not as a literal.
// It proves: take T-04's own commit and its parent out of git history and diff the two manifest bodies —
//   exactly four hash lines disappear, all four are `stylesheets/*.spec.ts` upstream test sources, no
//   entry is added, every surviving line is identical and in the same order, and the only header lines
//   that move are `packed-files` and `packed-bytes` (the count moves by exactly the four entries).
//   Then it runs the two cases DoD 5 names as child processes and requires exit 0 — "green as they
//   stand today", not "green because they say 2558".
//
// Why this case never writes down 2558 (or 2562): T-04 moves the count down by four and task T-07 moves
//   it up by four again, so a literal is only true between those two commits and is red at the end of
//   the milestone while the package is exactly right (`M2-plan` §3 R1; measured today: `packed-files
//   2562`). The only number this file writes down is the DELTA — four entries out, none in.
//
// Why the working-tree manifest is not read here: today's file is not T-04's commit. Task T-07 added
//   four `overlay/…` entries and commit c877570 re-hashed three overlay files, so the checkout carries a
//   manifest T-04 never saw. The subject of this case is the commit, so the texts come from
//   `git show <rev>:compatibility/dist-manifest.sha256` — read-only, no build, no checkout, no writes.
//
// The four mutations at the bottom are the proof that this case can fail: they copy the two texts into a
//   `mktemp -d` folder, add a line, remove a line, change a line, and change the count by three, and
//   require the very same assertion to throw each time. The repository is never written to.
//
// Known dependency, reported and not hidden: `qa/M0/case-01` needs the built packed tree, so on a
//   checkout that has never been built this case goes red for the same reason that case does
//   (`qa/gaps.md` G31 — the bundle is not in git). That is the checkout's state, not a defect in T-04.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, '..', '..', '..');

const MANIFEST = 'compatibility/dist-manifest.sha256';
/** Every commit of job `store-ready` task T-04 ends its subject with this tag. */
const TASK_TAG = '(crew T-04)';
/** The two cases T-04 DoD 5 names, run as they stand today. */
const TWO_OLD_CASES = [
    'qa/T-03/case-17-manifest-two-lines.test.mjs',
    'qa/M0/case-01-build-clean-checkout.test.mjs',
];

/** `<64 hex>  <path>` — the only kind of line in the manifest that records a packed file. */
const ENTRY = /^([0-9a-f]{64}) {2}(.+)$/;
// The counters are read from a whole manifest body, so these two carry `m`: without it `^`/`$` would
// only match the ends of the file and every manifest would look like it had no count at all.
const PACKED_FILES = /^packed-files (\d+)$/m;
const PACKED_BYTES = /^packed-bytes (\d+)$/m;
/** What T-04 removes, and only that: a source-only upstream test file directly under `stylesheets/`. */
const PRUNED_ENTRY = /^stylesheets\/[^/]+\.spec\.ts$/;

/** Run git read-only against the repository this checkout is. */
function git(args) {
    const result = spawnSync('git', args, {
        cwd: repoRoot,
        encoding: 'utf8',
        maxBuffer: 64 * 1024 * 1024,
        windowsHide: true,
    });
    if (result.error !== undefined) {
        assert.fail('git could not be started, and this case reads the manifest out of history with it: '
            + String(result.error));
    }
    return result;
}

/** The manifest body at one revision, or `null` when that revision or that path does not exist. */
function manifestAt(rev) {
    const result = git(['show', rev + ':' + MANIFEST]);
    return result.status === 0 ? result.stdout : null;
}

/** Every packed entry of a manifest body, as `Map<path, sha256>`. */
function entries(text) {
    const byPath = new Map();
    for (const line of text.split('\n')) {
        const match = ENTRY.exec(line);
        if (match === null) continue;
        if (byPath.has(match[2])) {
            assert.fail('the manifest lists ' + JSON.stringify(match[2]) + ' twice, so two versions of it '
                + 'cannot be diffed meaningfully');
        }
        byPath.set(match[2], match[1]);
    }
    return byPath;
}

/** Paths a manifest body carries and the next one does not, sorted. */
function disappearedPaths(parentText, commitText) {
    const before = entries(parentText);
    const after = entries(commitText);
    return [...before.keys()].filter((path) => !after.has(path)).sort();
}

/** Paths the next manifest body carries and the previous one did not, sorted. */
function appearedPaths(parentText, commitText) {
    const before = entries(parentText);
    const after = entries(commitText);
    return [...after.keys()].filter((path) => !before.has(path)).sort();
}

/** The number on the `packed-files <n>` line, or `null`. */
function packedFiles(text) {
    const match = PACKED_FILES.exec(text);
    return match === null ? null : Number(match[1]);
}

/** The number on the `packed-bytes <n>` line, or `null`. */
function packedBytes(text) {
    const match = PACKED_BYTES.exec(text);
    return match === null ? null : Number(match[1]);
}

/**
 * The assertion this whole case is for: what T-04's commit does to the manifest, given the two bodies.
 *
 * It is a function of two texts on purpose. The real pair comes out of git; the four mutations at the
 * bottom feed it edited copies, which is how the case proves it can fail.
 */
function assertT04ManifestDelta(parentText, commitText) {
    const gone = disappearedPaths(parentText, commitText);
    const came = appearedPaths(parentText, commitText);

    assert.equal(gone.length, 4,
        'T-04 prunes four source-only test files from the bundle, so exactly four hash lines must '
        + 'disappear between T-04\'s commit and its parent; this diff drops ' + gone.length + ': '
        + JSON.stringify(gone));

    assert.deepEqual(came, [],
        'T-04 only removes files from the bundle, so no entry may be ADDED between T-04\'s commit and '
        + 'its parent; this diff adds ' + came.length + ': ' + JSON.stringify(came)
        + '. An added entry at this point means the commit packed something else as well, and the four '
        + 'deletions then no longer describe the change.');

    for (const path of gone) {
        assert.match(path, PRUNED_ENTRY,
            'every entry T-04 removes must be an upstream `stylesheets/*.spec.ts` test source - nothing '
            + 'the page loads and nothing anyone meant to ship. This diff also removes ' + JSON.stringify(path)
            + ', which is a different kind of file, so the prune took something else with it.');
    }

    // "no line other than packed-files / packed-bytes changed": strip the four pruned entries and the two
    // counters from both sides and the rest must be the same bytes in the same order. A moved line, a
    // re-hashed entry or a re-ordered block all fall out here, because this compares sequences, not sets.
    const isCounter = (line) => PACKED_FILES.test(line) || PACKED_BYTES.test(line);
    const strip = (text) => text.split('\n').filter((line) => {
        if (isCounter(line)) return false;
        const match = ENTRY.exec(line);
        return !(match !== null && gone.includes(match[2]));
    });
    assert.deepEqual(strip(commitText), strip(parentText),
        'apart from the four pruned `*.spec.ts` entries and the two `packed-files` / `packed-bytes` lines, '
        + 'the manifest must come out of T-04 byte-identical and in the same order. Any other difference '
        + 'means the commit changed something else in the record of what was packed.');

    const oldCount = packedFiles(parentText);
    const newCount = packedFiles(commitText);
    assert.notEqual(oldCount, null, 'the parent manifest has no `packed-files <n>` line, so its count '
        + 'cannot be compared with T-04\'s');
    assert.notEqual(newCount, null, 'T-04\'s manifest has no `packed-files <n>` line');
    assert.equal(newCount, oldCount - gone.length,
        '`packed-files` must move by exactly the number of entries the commit drops - four: it goes '
        + oldCount + ' -> ' + newCount + ' while ' + gone.length + ' entries disappear. A count that '
        + 'moved by a different amount is the record disagreeing with its own file list.');

    const oldBytes = packedBytes(parentText);
    const newBytes = packedBytes(commitText);
    assert.notEqual(oldBytes, null, 'the parent manifest has no `packed-bytes <n>` line');
    assert.notEqual(newBytes, null, 'T-04\'s manifest has no `packed-bytes <n>` line');
    assert.equal(newBytes < oldBytes, true,
        'four files left the bundle, so `packed-bytes` must go down: it goes ' + oldBytes + ' -> '
        + newBytes + '. A total that stayed or grew means those four files are still in there.');
}

let discovered = null;

/**
 * T-04's own commit, found from the history rather than written down as a sha.
 *
 * Several commits of this job carry `(crew T-04)` in the subject, and only one of them is the prune: the
 * one whose manifest diff deletes a `*.spec.ts` entry. Exactly one is allowed to match - if a second
 * ever does, which commit the case measures becomes a guess, so it stops instead.
 */
function t04Commit() {
    if (discovered !== null) return discovered;

    const log = git(['log', '--no-color', '--format=%H%x09%s']);
    assert.equal(log.status, 0, '`git log` failed, so T-04\'s own commit cannot be found:\n' + log.stderr);

    const tagged = [];
    for (const line of log.stdout.split('\n')) {
        if (line.trim() === '') continue;
        const tab = line.indexOf('\t');
        assert.notEqual(tab, -1, 'unexpected `git log --format=%H%x09%s` line: ' + JSON.stringify(line));
        const sha = line.slice(0, tab);
        const subject = line.slice(tab + 1);
        if (subject.includes(TASK_TAG)) tagged.push({ sha, subject });
    }
    assert.notEqual(tagged.length, 0,
        'no commit in this history has ' + JSON.stringify(TASK_TAG) + ' in its subject, so T-04 never '
        + 'landed and there is no commit to diff the manifest against');

    const pruners = [];
    for (const candidate of tagged) {
        const parentText = manifestAt(candidate.sha + '^');
        const commitText = manifestAt(candidate.sha);
        if (parentText === null || commitText === null) continue;
        if (disappearedPaths(parentText, commitText).some((path) => path.endsWith('.spec.ts'))) {
            pruners.push({ ...candidate, parentText, commitText });
        }
    }
    assert.equal(pruners.length, 1,
        'T-04\'s own commit is the one ' + TASK_TAG + ' commit whose ' + MANIFEST + ' diff deletes a '
        + '`*.spec.ts` entry; expected exactly 1, found ' + pruners.length + ' - '
        + JSON.stringify(tagged.map((commit) => commit.sha.slice(0, 7) + ' ' + commit.subject)));

    const parentRev = git(['rev-parse', pruners[0].sha + '^']);
    assert.equal(parentRev.status, 0, 'the commit ' + pruners[0].sha + ' has no parent to diff against');
    discovered = { ...pruners[0], parentSha: parentRev.stdout.trim() };
    return discovered;
}

/** One child process running one case file, exactly as the shared runner does it. */
function runCase(absolutePath) {
    return spawnSync(process.execPath, ['--test', '--test-reporter=spec', absolutePath], {
        cwd: repoRoot,
        encoding: 'utf8',
        maxBuffer: 64 * 1024 * 1024,
        windowsHide: true,
        env: { ...process.env, NO_COLOR: '1' },
    });
}

/** The last lines of a child's output, for a failure message that shows the real red. */
function outputTail(result) {
    const lines = ((result.stdout ?? '') + (result.stderr ?? '')).trim().split('\n');
    return lines.slice(-25).join('\n');
}

/** A child run counts as green only when it exited 0 AND reported no failed test. */
function assertCaseGreen(label, result) {
    assert.equal(result.error, undefined, label + ' could not be started as a child process: '
        + String(result.error));
    assert.equal(result.status, 0, label + ' is not green as it stands today: exit status '
        + result.status + '. Output tail:\n' + outputTail(result));

    const failed = /(?:^|\n)[^\n]*fail (\d+)/.exec(result.stdout);
    const passed = /(?:^|\n)[^\n]*pass (\d+)/.exec(result.stdout);
    assert.notEqual(failed, null, label + ' exited 0 but printed no `fail <n>` line, so "green" cannot be '
        + 'read off it at all. Output tail:\n' + outputTail(result));
    assert.equal(Number(failed[1]), 0, label + ' exited 0 while reporting ' + failed[1] + ' failed '
        + 'test(s). Output tail:\n' + outputTail(result));
    assert.notEqual(passed, null, label + ' printed no `pass <n>` line. Output tail:\n' + outputTail(result));
    assert.equal(Number(passed[1]) > 0, true, label + ' reported 0 passing tests, so it proved nothing and '
        + '"green" would be a guess. Output tail:\n' + outputTail(result));

    return { passed: Number(passed[1]), failed: Number(failed[1]) };
}

/** Run a function that must throw, and print the assertion's own message when it does. */
function expectRed(label, run, pattern) {
    let message = null;
    try {
        run();
    } catch (error) {
        message = error instanceof Error ? error.message : String(error);
    }
    assert.notEqual(message, null, label + ': the assertion did NOT fail on input that is wrong, so this '
        + 'case would pass a manifest that is not what T-04 did - it is not measuring anything');
    assert.match(message, pattern, label + ': the assertion failed, but not for the reason this mutation '
        + 'is about. It said: ' + message);
    console.log('RED as designed - ' + label + ': ' + message.split('\n')[0]);
}

test('T-04 DoD 3: T-04\'s own commit drops exactly the four stylesheets/*.spec.ts entries and moves nothing else', () => {
    const commit = t04Commit();
    const before = entries(commit.parentText);
    const after = entries(commit.commitText);

    assertT04ManifestDelta(commit.parentText, commit.commitText);

    console.log('T-04 commit ' + commit.sha.slice(0, 7) + ' "' + commit.subject + '", parent '
        + commit.parentSha.slice(0, 7));
    console.log('packed entries: ' + before.size + ' -> ' + after.size + ' (none added)');
    for (const path of disappearedPaths(commit.parentText, commit.commitText)) {
        console.log('  pruned: ' + path);
    }
    console.log('packed-files: ' + packedFiles(commit.parentText) + ' -> ' + packedFiles(commit.commitText)
        + ' (delta ' + (packedFiles(commit.commitText) - packedFiles(commit.parentText)) + ')');
    console.log('packed-bytes: ' + packedBytes(commit.parentText) + ' -> ' + packedBytes(commit.commitText));
    console.log('read from git, not from the working tree: today\'s manifest also carries T-07\'s four '
        + 'overlay entries, so it is not this commit');
});

test('T-04 DoD 5: qa/T-03/case-17 and qa/M0/case-01 are green as they stand today', () => {
    for (const relative of TWO_OLD_CASES) {
        const result = runCase(join(repoRoot, ...relative.split('/')));
        const counts = assertCaseGreen(relative, result);
        console.log(relative + ': exit 0, pass ' + counts.passed + ', fail ' + counts.failed
            + ' - read off the file, not compared with 2558: the count T-04 left behind is not the count '
            + 'the milestone ends on');
    }
});

test('T-04 DoD 3,5: the assertions above fail on a wrong manifest and on a red child run (temp copy only)', () => {
    const commit = t04Commit();
    const dir = mkdtempSync(join(tmpdir(), 'crew-T-04-delta-'));
    try {
        // "a temp copy of the manifest": both bodies written out as real files and read back, so the
        // mutations below are edits to a copy and the repository is not involved at all.
        const parentCopy = join(dir, 'parent.sha256');
        const commitCopy = join(dir, 'commit.sha256');
        writeFileSync(parentCopy, commit.parentText, 'utf8');
        writeFileSync(commitCopy, commit.commitText, 'utf8');
        const parentText = readFileSync(parentCopy, 'utf8');
        const commitText = readFileSync(commitCopy, 'utf8');

        // The copies are faithful: on unedited input the assertion passes.
        assertT04ManifestDelta(parentText, commitText);

        const lines = (text) => text.split('\n');
        const firstEntryLine = lines(commitText).find((line) => ENTRY.test(line));
        assert.notEqual(firstEntryLine, undefined, 'the commit manifest has no entry line to edit');

        const withLineAdded = commitText + '0'.repeat(64) + '  stylesheets/not-really-there.spec.ts\n';
        writeFileSync(join(dir, 'commit-plus-a-line.sha256'), withLineAdded, 'utf8');
        expectRed('one line added to the commit side',
            () => assertT04ManifestDelta(parentText, readFileSync(join(dir, 'commit-plus-a-line.sha256'), 'utf8')),
            /no entry may be ADDED/);

        const withLineRemoved = lines(commitText).filter((line) => line !== firstEntryLine).join('\n');
        writeFileSync(join(dir, 'commit-minus-a-line.sha256'), withLineRemoved, 'utf8');
        expectRed('one line removed from the commit side',
            () => assertT04ManifestDelta(parentText, readFileSync(join(dir, 'commit-minus-a-line.sha256'), 'utf8')),
            /exactly four hash lines must disappear/);

        const withHashChanged = commitText.replace(firstEntryLine, firstEntryLine.replace(/^[0-9a-f]{64}/, 'f'.repeat(64)));
        writeFileSync(join(dir, 'commit-rehashed.sha256'), withHashChanged, 'utf8');
        expectRed('one entry re-hashed instead of left alone',
            () => assertT04ManifestDelta(parentText, readFileSync(join(dir, 'commit-rehashed.sha256'), 'utf8')),
            /apart from the four pruned/);

        const count = packedFiles(commitText);
        const withWrongCount = commitText.replace('packed-files ' + count, 'packed-files ' + (count - 3));
        writeFileSync(join(dir, 'commit-wrong-count.sha256'), withWrongCount, 'utf8');
        expectRed('packed-files moved by three instead of four',
            () => assertT04ManifestDelta(parentText, readFileSync(join(dir, 'commit-wrong-count.sha256'), 'utf8')),
            /must move by exactly the number of entries/);

        // And the other half of DoD 5: a child run that is not green must not be able to read as green.
        const redChild = join(dir, 'case-99-deliberately-red.test.mjs');
        writeFileSync(redChild, [
            "import { test } from 'node:test';",
            "import assert from 'node:assert/strict';",
            '',
            "test('deliberately red', () => {",
            "    assert.fail('this file exists only to prove the child-run check can go red');",
            '});',
            '',
        ].join('\n'), 'utf8');
        const redResult = runCase(redChild);
        expectRed('a child case that fails', () => assertCaseGreen('the deliberately red temp case', redResult),
            /is not green as it stands today/);
    } finally {
        rmSync(dir, { recursive: true, force: true });
    }
});
