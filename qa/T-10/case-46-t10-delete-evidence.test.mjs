// T-10 DoD item 5 -- deleting any one of the four sealed evidence files has to make the suite red,
// and the red has to print EVERY path that was tried, not only the first one.
//
// What this proves, in one line: the reader of `docs/evidence/M0/` loads all four files, and when any
// one of them is gone it throws one error that names that file and every path it looked at -- and
// when all four are gone it names all four, so the red is never "the first thing that broke".
//
// Traceability: `T-10` DoD item 5 of `docs/tasks/tasks.md` --
//   "删任意一份证据 → 用例红并打印**全部**尝试路径。"
// M0 DoD 6 is the milestone item this backs ("删掉证据必须红").
//
// The negative half runs in a directory `mkdtempSync` made, with copies of the four files and
// exactly one left out of each copy. The sealed originals are never moved, renamed or edited: they
// are the job's evidence, and a case that proves "deleting them is red" by deleting them would be
// the one case that must never run twice.
//
// Nothing here touches a device, starts a build, or goes to the network (qa/gaps.md G6).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, '..', '..');

/** The directory the four files live in, and the four names `T-10`'s file list gives them. */
const EVIDENCE_REL = 'docs/evidence/M0';
const EVIDENCE_NAMES = ['measure.json', 'measure-raw.txt', 'device-test.json', 'rebuild.txt'];

/**
 * The directories the evidence may sit in: the checkout this case belongs to, and the directory the
 * command was started from. They are the same in the normal run and differ when somebody runs the
 * file from elsewhere -- the case that used to need a second guess about where it looked.
 */
function evidenceRoots(roots) {
    const list = roots === undefined || roots === null
        ? [resolve(repoRoot, EVIDENCE_REL), resolve(process.cwd(), EVIDENCE_REL)]
        : roots.map((root) => resolve(root));
    return [...new Set(list)];
}

/**
 * Every path this reader tries for one file: the absolute form under each root, then the form
 * relative to the current directory when it is shorter to read. All of them are listed on a red,
 * because the reader's first question is where the case looked.
 */
function candidatePaths(name, roots) {
    const paths = [];
    for (const root of evidenceRoots(roots)) {
        const absolute = join(root, name);
        paths.push(absolute);
        const shown = relative(process.cwd(), absolute);
        if (shown !== '' && !shown.startsWith('..')) {
            paths.push(shown);
        }
    }
    return [...new Set(paths)];
}

/**
 * Finds what is there and reports everything that is not, in ONE pass over all four files.
 *
 * The single pass is the requirement, not an optimisation: a loader that throws on the first file it
 * cannot find turns "one was deleted" and "three were deleted" into the same red, and the person who
 * deleted one is told about one while the other two stay missing.
 */
function findEvidence(roots) {
    const found = {};
    const missing = [];
    for (const name of EVIDENCE_NAMES) {
        const tried = candidatePaths(name, roots);
        const hit = tried.find((candidate) => existsSync(candidate));
        if (hit === undefined) {
            missing.push({ name: name, tried: tried });
        } else {
            found[name] = hit;
        }
    }
    return { found: found, missing: missing };
}

/** The red: how many are gone, each one named, and every path that was tried for it. */
function missingReport(missing) {
    const lines = ['evidence: ' + missing.length + ' of ' + EVIDENCE_NAMES.length
        + ' file(s) are not where this case looked; if one was deleted, put it back - the suite reads '
        + 'all four:'];
    for (const entry of missing) {
        lines.push('  missing ' + entry.name + '; every path tried:');
        for (const path of entry.tried) {
            lines.push('    ' + path);
        }
    }
    return lines.join('\n');
}

/**
 * The four files, or a throw. Never a partial map and never a skip: a case that quietly reads three
 * of four files is a case that passes on evidence nobody can find.
 */
function requireEvidence(roots) {
    const result = findEvidence(roots);
    if (result.missing.length > 0) {
        throw new Error(missingReport(result.missing));
    }
    return result.found;
}

// ---------------------------------------------------------------------------
// the four are there
// ---------------------------------------------------------------------------

test('T-10 DoD 5: the reader loads all four sealed files from the repository', () => {
    const found = requireEvidence();
    assert.deepEqual(Object.keys(found).sort(), [...EVIDENCE_NAMES].sort(),
        'all four files have to be readable; this case found ' + JSON.stringify(Object.keys(found)));
    for (const [name, path] of Object.entries(found)) {
        assert.ok(readFileSync(path).length > 0, name + ' is not an empty file (' + path + ')');
    }
});

// ---------------------------------------------------------------------------
// one deleted at a time: red, and the red names that file and every path tried for it
// ---------------------------------------------------------------------------

test('T-10 DoD 5: deleting any ONE of the four is red, and the red prints every path tried for it', () => {
    const found = requireEvidence();

    for (const victim of EVIDENCE_NAMES) {
        const sandbox = mkdtempSync(join(tmpdir(), 't10-delete-'));
        try {
            // The copy holds every file but the victim: exactly the state after somebody deletes one.
            for (const name of EVIDENCE_NAMES) {
                if (name !== victim) {
                    copyFileSync(found[name], join(sandbox, name));
                }
            }

            const result = findEvidence([sandbox]);
            assert.equal(result.missing.length, 1,
                'deleting ' + victim + ' has to leave exactly one file missing, the reader reports '
                + JSON.stringify(result.missing.map((entry) => entry.name)));
            assert.equal(result.missing[0].name, victim,
                'the missing file is the one that was deleted (' + victim + '), the reader reports '
                + result.missing[0].name);

            // Every path, not the first: both forms the reader tries are on the red.
            const tried = candidatePaths(victim, [sandbox]);
            assert.ok(tried.length >= 1, 'the reader tries at least one path for ' + victim);
            for (const path of tried) {
                assert.ok(result.missing[0].tried.includes(path),
                    'the red has to print every path it tried; ' + path + ' is missing from '
                    + JSON.stringify(result.missing[0].tried));
            }

            // And the red text itself carries them, so a reader who only sees the failure output
            // knows where to look.
            const text = missingReport(result.missing);
            assert.ok(text.includes(victim), 'the red names ' + victim + ':\n' + text);
            for (const path of tried) {
                assert.ok(text.includes(path), 'the red prints ' + path + ':\n' + text);
            }
            for (const present of EVIDENCE_NAMES) {
                if (present !== victim) {
                    assert.equal(text.includes('missing ' + present + ';'), false,
                        'the red does not claim ' + present + ' is missing - it is there:\n' + text);
                }
            }
        } finally {
            rmSync(sandbox, { recursive: true, force: true });
        }
    }
});

// ---------------------------------------------------------------------------
// all four gone: every one named, and every path tried for every one of them
// ---------------------------------------------------------------------------

test('T-10 DoD 5: with all four gone the red names all four, not only the first one', () => {
    const sandbox = mkdtempSync(join(tmpdir(), 't10-allgone-'));
    const alternative = mkdtempSync(join(tmpdir(), 't10-altroot-'));
    try {
        mkdirSync(join(sandbox, EVIDENCE_REL), { recursive: true });
        // Two roots, so each file has more than one path to print: the proof that the red is "every
        // path", not "the first path".
        const roots = [join(sandbox, EVIDENCE_REL), join(alternative, EVIDENCE_REL)];

        const result = findEvidence(roots);
        assert.deepEqual(result.missing.map((entry) => entry.name), EVIDENCE_NAMES,
            'all four have to be reported, in the order the task row lists them');
        assert.deepEqual(Object.keys(result.found), [], 'nothing was found in an empty tree');

        const text = missingReport(result.missing);
        let printed = 0;
        for (const name of EVIDENCE_NAMES) {
            assert.ok(text.includes('missing ' + name + ';'), 'the red names ' + name + ':\n' + text);
            for (const path of candidatePaths(name, roots)) {
                assert.ok(text.includes(path), 'the red prints ' + path + ':\n' + text);
                printed++;
            }
        }
        assert.ok(printed >= EVIDENCE_NAMES.length * 2,
            'the red prints every path for every missing file (two roots, so at least eight); it '
            + 'printed ' + printed);

        // Not a skip: the same call that reports the four has to throw, and it may never return a
        // partial map on the way.
        let returned;
        let thrown;
        try {
            returned = requireEvidence(roots);
        } catch (error) {
            thrown = error;
        }
        assert.equal(returned, undefined, 'a reader that cannot find the evidence must not return a '
            + 'partial map: it returned ' + JSON.stringify(returned));
        assert.ok(thrown instanceof Error, 'a missing evidence file is an error, never a skip');
        for (const name of EVIDENCE_NAMES) {
            assert.ok(thrown.message.includes(name), 'the thrown red names ' + name + ':\n' + thrown.message);
        }
    } finally {
        rmSync(sandbox, { recursive: true, force: true });
        rmSync(alternative, { recursive: true, force: true });
    }
});
