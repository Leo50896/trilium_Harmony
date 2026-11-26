// T-07 DoD 9,10 — the packaged standalone bundle really carries the About overlay, and the
// committed manifest records exactly that change and nothing beside it.
//
// The two DoD items this file answers, from the T-07 row (`docs/tasks/tasks.md` v18):
//
//   DoD 9  - the packed `rawfile/standalone/overlay/` holds the three new files PLUS
//   `60-about-privacy.js`, and `index.html` carries their four tags. Read off the PACKED tree, not
//   off the sources under `compatibility/overlay/standalone/`: a source file that never got copied
//   into the bundle is exactly the defect this item exists to catch, and the source tree cannot see
//   it. The fourth file is T-06's shared policy module, created in T-06's commit and packed for the
//   first time by this task's rebuild - which is why it belongs in this set and not in T-06's case.
//
//   DoD 10 - "`packed-files` is four more than after T-04, four new `overlay/...` entries, no other
//   entry; `verify-dist-manifest.mjs` exits 0". The comparison is a DELTA: the manifest of T-07's
//   commit against the manifest of its parent. This file writes no absolute packed count anywhere
//   (M2-plan section 3, R1): T-04 removed four files and T-07 added four back, so any single number
//   is true only in a window between two commits and goes red for a correct bundle at the end of the
//   milestone. Today's count is read out of `compatibility/dist-manifest.sha256` itself and held
//   against what the verifier prints; the only hard number here is the delta, +4.
//
// What each assertion reads, and why it is not the engineer's own reading a second time:
//
//   - the four names come from `readdirSync` of the PACKED overlay directory, and the About set is
//     "every name in that directory that mentions about", so a leftover `63-about-old.js` is red even
//     though the four expected names are all there;
//   - the four tags are parsed out of the packed `index.html` as tags with their attributes, so
//     `type="module"` and `rel="stylesheet"` are judged, not the word "about" appearing somewhere;
//   - the four hashes are recomputed here from the packaged bytes and compared with the manifest's
//     own lines: that is the one place where "the bundle on disk" and "the record we commit" meet;
//   - the commit delta comes from `git show <commit>:compatibility/dist-manifest.sha256` on both
//     sides, so two COMMITTED states are compared, not today's file against a memory of yesterday's.
//
// Where the two commits come from. This history already carries `(crew T-07)` and `(crew T-04)`
// subjects from earlier jobs, so the tag alone is not an identity. Each commit is therefore selected
// by the distinctive thing it did to the manifest, exactly as `qa/store-ready/T-04/case-03` selects
// T-04's: T-07's is the tagged commit whose manifest diff ADDS `overlay/62-about.js`, and T-04's is
// the tagged commit whose manifest diff DELETES a `*.spec.ts` entry. Exactly one is allowed to match
// on either side; if a second ever does, which commit is measured becomes a guess, so the case stops
// instead of guessing. Neither selector presupposes the numbers asserted below.
//
// How the red run works without touching the repository. Two environment variables point this file
// at copies; unset, as in every real run, it reads the repository:
//
//   QA_PACKAGED_DIR     a directory holding `overlay/` and `index.html`, instead of
//                       `entry/src/main/resources/rawfile/standalone/`
//   QA_DIST_MANIFEST    the manifest file to read, instead of `compatibility/dist-manifest.sha256`
//
// So the proof that this case can fail adds a fifth `overlay/...` line to a copy of the manifest and
// drops one of the four tags from a copy of the index: both reds happen in a temporary directory,
// and the repository is not written to. The commit comparison and the verifier deliberately do NOT
// read those variables - they judge the real history and the real manifest, and a case that let a
// copy into them would be a case that could be talked out of its own evidence.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, '..', '..', '..');

/** The four files DoD 9 names: the three of this task plus T-06's shared policy module. */
const ABOUT_FILES = [
    '60-about-meta.js',
    '60-about-privacy.js',
    '61-about.css',
    '62-about.js',
];

const ABOUT_SCRIPTS = ['60-about-meta.js', '60-about-privacy.js', '62-about.js'];
const ABOUT_STYLES = ['61-about.css'];
const ABOUT_OVERLAY_PATHS = ABOUT_FILES.map((name) => 'overlay/' + name).sort();

/** The one manifest line this task, and no other, brings into being. */
const T07_MARKER = 'overlay/62-about.js';

const REPO_PACKED_DIR = join(repoRoot, 'entry', 'src', 'main', 'resources', 'rawfile', 'standalone');
const REPO_MANIFEST = join(repoRoot, 'compatibility', 'dist-manifest.sha256');

const packedDir = process.env.QA_PACKAGED_DIR || REPO_PACKED_DIR;
const manifestPath = process.env.QA_DIST_MANIFEST || REPO_MANIFEST;

const MANIFEST_IN_GIT = 'compatibility/dist-manifest.sha256';
const VERIFY_SCRIPT = join('compatibility', 'build', 'verify-dist-manifest.mjs');

function sha256(buffer) {
    return createHash('sha256').update(buffer).digest('hex');
}

function exists(filePath) {
    try {
        statSync(filePath);
        return true;
    } catch {
        return false;
    }
}

function readPacked(relativePath) {
    const filePath = join(packedDir, relativePath);
    assert.ok(
        exists(filePath),
        'the packaged bundle has no ' + relativePath + ' at ' + filePath +
            ' - there is nothing to judge until the build has run',
    );
    return readFileSync(filePath);
}

/**
 * Splits a `dist-manifest.sha256` into the hash lines and the `key value` header lines, and returns
 * the entry count too, so a test can hold the header against the body it heads.
 */
function parseManifest(text, label) {
    const entries = new Map();
    const headers = new Map();
    let entryLines = 0;

    for (const line of text.split(/\r?\n/)) {
        if (line.trim() === '' || line.startsWith('#')) {
            continue;
        }
        const entry = /^([0-9a-f]{64})[ \t]+(.+)$/.exec(line);
        if (entry !== null) {
            entryLines += 1;
            assert.equal(
                entries.has(entry[2]),
                false,
                label + ' lists ' + entry[2] + ' twice - the manifest is not a set',
            );
            entries.set(entry[2], entry[1]);
            continue;
        }
        const header = /^([A-Za-z][A-Za-z0-9._-]*)[ \t]+(.*)$/.exec(line);
        if (header !== null) {
            headers.set(header[1], header[2].trim());
        }
    }

    assert.ok(entryLines > 0, label + ' holds no hash lines at all');
    return { entries, headers, entryLines };
}

function numericHeader(manifest, key, label) {
    const raw = manifest.headers.get(key);
    assert.ok(raw !== undefined, label + ' has no `' + key + '` line');
    assert.match(raw, /^\d+$/, label + ' says `' + key + ' ' + raw + '`, which is not a number');
    return Number(raw);
}

function git(args) {
    return spawnSync('git', args, { cwd: repoRoot, encoding: 'utf8' });
}

function gitOk(args, what) {
    const run = git(args);
    assert.equal(
        run.status,
        0,
        what + ' failed: `git ' + args.join(' ') + '` exited ' + run.status + '\n' +
            String(run.stderr || run.error || '').trim(),
    );
    return run.stdout;
}

function overlayPaths(manifest) {
    return [...manifest.entries.keys()].filter((path) => path.startsWith('overlay/')).sort();
}

function sorted(values) {
    return [...values].sort();
}

function difference(left, right) {
    return [...left].filter((value) => !right.has(value));
}

function addedPaths(before, after) {
    return difference(after.entries.keys(), before.entries).sort();
}

function removedPaths(before, after) {
    return difference(before.entries.keys(), after.entries).sort();
}

/** Every commit whose subject carries `(crew <taskId>)`, newest first. Null when git failed. */
function taggedCommits(taskId) {
    const run = git(['log', '--no-color', '--format=%H%x09%s']);
    if (run.status !== 0) {
        return null;
    }
    const tag = '(crew ' + taskId + ')';
    const commits = [];
    for (const line of String(run.stdout).split('\n')) {
        if (line.trim() === '') {
            continue;
        }
        const tab = line.indexOf('\t');
        if (tab === -1) {
            continue;
        }
        const subject = line.slice(tab + 1);
        if (subject.includes(tag)) {
            commits.push({ sha: line.slice(0, tab), subject });
        }
    }
    return commits;
}

/** The manifest a commit ships, or null when that commit has none (or git could not read it). */
function manifestAt(commit, label) {
    const run = git(['show', commit + ':' + MANIFEST_IN_GIT]);
    if (run.status !== 0) {
        return null;
    }
    return parseManifest(String(run.stdout), label);
}

let t07Found = null;
let t04Found = null;

/**
 * T-07's own commit: the `(crew T-07)` commit whose manifest diff brings `overlay/62-about.js`
 * into being. Exactly one must match - see the header for why the tag alone is not enough.
 */
function t07Commit() {
    if (t07Found !== null) {
        return t07Found;
    }

    const tagged = taggedCommits('T-07');
    assert.notEqual(tagged, null, '`git log` failed, so T-07\'s commit cannot be found');
    assert.notEqual(
        tagged.length,
        0,
        'no commit in this history ends its subject with `(crew T-07)`, so this task never landed',
    );

    const matches = [];
    for (const candidate of tagged) {
        const after = manifestAt(candidate.sha, 'the manifest of ' + candidate.sha);
        if (after === null) {
            continue;
        }
        const parentSha = gitOk(['rev-parse', candidate.sha + '^'], '`git rev-parse ' + candidate.sha + '^`').trim();
        const before = manifestAt(parentSha, 'the manifest of ' + parentSha);
        if (before === null) {
            continue;
        }
        if (addedPaths(before, after).includes(T07_MARKER)) {
            matches.push({ ...candidate, parentSha, before, after });
        }
    }

    assert.equal(
        matches.length,
        1,
        'T-07\'s commit is the `(crew T-07)` commit whose ' + MANIFEST_IN_GIT + ' diff adds ' +
            T07_MARKER + '; expected exactly 1, found ' + matches.length + ' - ' +
            JSON.stringify(tagged.map((commit) => commit.sha.slice(0, 7) + ' ' + commit.subject)),
    );

    t07Found = matches[0];
    return t07Found;
}

/**
 * T-04's own commit: the `(crew T-04)` commit whose manifest diff deletes a `*.spec.ts` entry. Same
 * selector as `qa/store-ready/T-04/case-03` uses, repeated here so this case stands alone.
 */
function t04Commit() {
    if (t04Found !== null) {
        return t04Found;
    }

    const tagged = taggedCommits('T-04');
    assert.notEqual(tagged, null, '`git log` failed, so T-04\'s commit cannot be found');
    assert.notEqual(
        tagged.length,
        0,
        'no commit in this history ends its subject with `(crew T-04)`, so the base of the delta is missing',
    );

    const matches = [];
    for (const candidate of tagged) {
        const after = manifestAt(candidate.sha, 'the manifest of ' + candidate.sha);
        if (after === null) {
            continue;
        }
        const parentSha = gitOk(['rev-parse', candidate.sha + '^'], '`git rev-parse ' + candidate.sha + '^`').trim();
        const before = manifestAt(parentSha, 'the manifest of ' + parentSha);
        if (before === null) {
            continue;
        }
        if (removedPaths(before, after).some((path) => path.endsWith('.spec.ts'))) {
            matches.push({ ...candidate, parentSha, before, after });
        }
    }

    assert.equal(
        matches.length,
        1,
        'T-04\'s commit is the `(crew T-04)` commit whose ' + MANIFEST_IN_GIT + ' diff deletes a ' +
            '`*.spec.ts` entry; expected exactly 1, found ' + matches.length + ' - ' +
            JSON.stringify(tagged.map((commit) => commit.sha.slice(0, 7) + ' ' + commit.subject)),
    );

    t04Found = matches[0];
    return t04Found;
}

test('the packaged overlay directory carries exactly the four About files', () => {
    const overlayDir = join(packedDir, 'overlay');
    assert.ok(
        exists(overlayDir) && statSync(overlayDir).isDirectory(),
        'no packaged overlay directory at ' + overlayDir,
    );

    const names = readdirSync(overlayDir).filter((name) => statSync(join(overlayDir, name)).isFile());

    for (const name of ABOUT_FILES) {
        const filePath = join(overlayDir, name);
        assert.ok(exists(filePath), 'the packaged overlay has no ' + name + ' (in ' + overlayDir + ')');
        assert.ok(
            statSync(filePath).size > 0,
            'the packaged overlay holds an empty ' + name + ' - copied, but never written',
        );
    }

    // "every name that mentions about", not "the four are present": a fifth About file left over
    // from an earlier attempt also reaches the page, and must be red here.
    const aboutNames = sorted(names.filter((name) => /about/i.test(name)));
    assert.deepEqual(
        aboutNames,
        sorted(ABOUT_FILES),
        'the packaged overlay holds ' + aboutNames.length + ' About file(s): ' +
            JSON.stringify(aboutNames) + ' - DoD 9 names exactly four',
    );
});

test('the packaged index.html carries the four tags: one stylesheet link and three module scripts', () => {
    const html = readPacked('index.html').toString('utf8');

    const tags = [];
    for (const match of html.matchAll(/<(link|script)\b([^>]*)>/gi)) {
        const attrs = new Map();
        for (const attr of match[2].matchAll(/([A-Za-z_:][A-Za-z0-9_.:-]*)\s*=\s*"([^"]*)"/g)) {
            attrs.set(attr[1].toLowerCase(), attr[2]);
        }
        tags.push({ name: match[1].toLowerCase(), attrs });
    }

    // Every tag whose target mentions about, whatever its prefix: a tag pointing at `about.js`
    // outside `overlay/` is a tag this bundle cannot serve, and a check that only ever looks at
    // `overlay/`-prefixed URLs would let it through.
    const aboutRefs = tags
        .map((tag) => ({ tag, target: tag.attrs.get('href') || tag.attrs.get('src') || '' }))
        .filter((ref) => /about/i.test(ref.target));

    assert.deepEqual(
        sorted(aboutRefs.map((ref) => ref.target)),
        ABOUT_OVERLAY_PATHS,
        'the packaged index.html asks for these About targets: ' +
            JSON.stringify(aboutRefs.map((ref) => ref.target)),
    );

    const links = aboutRefs.filter((ref) => ref.tag.name === 'link');
    assert.equal(links.length, 1, 'expected exactly one About <link>, found ' + links.length);
    assert.equal(
        links[0].target,
        'overlay/' + ABOUT_STYLES[0],
        'the About stylesheet tag points somewhere else',
    );
    assert.equal(
        links[0].tag.attrs.get('rel'),
        'stylesheet',
        'the About <link> is not rel="stylesheet"',
    );

    const scripts = aboutRefs.filter((ref) => ref.tag.name === 'script');
    assert.deepEqual(
        sorted(scripts.map((ref) => ref.target)),
        sorted(ABOUT_SCRIPTS.map((name) => 'overlay/' + name)),
        'the packaged index.html does not carry the three About <script> tags',
    );
    for (const script of scripts) {
        assert.equal(
            script.tag.attrs.get('type'),
            'module',
            script.target + ' is loaded without type="module", so its `import` would not resolve',
        );
    }
});

test('the packaged bytes are the bytes the manifest records, for the four files and index.html', () => {
    const manifest = parseManifest(readFileSync(manifestPath, 'utf8'), manifestPath);

    for (const name of ABOUT_FILES) {
        const path = 'overlay/' + name;
        const recorded = manifest.entries.get(path);
        assert.ok(recorded !== undefined, manifestPath + ' has no line for ' + path);
        assert.equal(
            sha256(readPacked(path)),
            recorded,
            'the packaged ' + path + ' is not the file the manifest records - the bundle was not ' +
                'rebuilt after the manifest was written, or the two came from different builds',
        );
    }

    const recordedIndex = manifest.entries.get('index.html');
    assert.ok(recordedIndex !== undefined, manifestPath + ' has no line for index.html');
    assert.equal(
        sha256(readPacked('index.html')),
        recordedIndex,
        'the packaged index.html is not the file the manifest records',
    );
});

test("T-07's commit adds exactly four overlay lines and re-hashes nothing but index.html", () => {
    const { parentSha, before, after } = t07Commit();

    const added = addedPaths(before, after);
    const removed = removedPaths(before, after);
    const changed = [...before.entries.keys()]
        .filter((path) => after.entries.has(path) && after.entries.get(path) !== before.entries.get(path))
        .sort();

    assert.deepEqual(
        added,
        ABOUT_OVERLAY_PATHS,
        'the lines T-07\'s commit adds are not exactly the four About overlay entries: ' +
            JSON.stringify(added),
    );
    assert.deepEqual(
        removed,
        [],
        'the commit removes manifest lines: ' + JSON.stringify(removed),
    );
    assert.deepEqual(
        changed,
        ['index.html'],
        'the only file re-hashed between ' + parentSha.slice(0, 7) + ' and T-07\'s commit must be ' +
            'index.html, whose four new tags changed it; found: ' + JSON.stringify(changed),
    );

    // The delta, never the literal: T-04 took four away and this task put four back, so the only
    // number that stays true for a correct bundle is "+4 against the parent".
    const packedBefore = numericHeader(before, 'packed-files', 'the manifest of ' + parentSha);
    const packedAfter = numericHeader(after, 'packed-files', "the manifest of T-07's commit");
    assert.equal(
        packedAfter - packedBefore,
        4,
        '`packed-files` moved by ' + (packedAfter - packedBefore) + ' against the parent, not by the ' +
            '+4 of the four overlay files',
    );
    assert.equal(
        packedAfter,
        after.entryLines,
        "T-07's manifest declares packed-files " + packedAfter + ' but lists ' + after.entryLines +
            ' files - the header and the body disagree',
    );

    const overlayBefore = overlayPaths(before);
    const overlayAfter = overlayPaths(after);
    assert.equal(
        overlayAfter.length - overlayBefore.length,
        4,
        'the overlay entry set grew by ' + (overlayAfter.length - overlayBefore.length) + ', not by 4',
    );
    assert.deepEqual(
        difference(overlayAfter, new Set(overlayBefore)),
        ABOUT_OVERLAY_PATHS,
        'the overlay entries T-07\'s commit adds are not the four About files',
    );
});

test("the overlay set is T-04's set plus those four, and today's manifest still holds it", () => {
    const t04 = t04Commit();
    const { parentSha, before, after } = t07Commit();

    const t04Overlay = overlayPaths(t04.after);
    const parentOverlay = overlayPaths(before);
    const t07Overlay = overlayPaths(after);

    // T-02 and T-06 sit between the two commits, and both said they would not touch the manifest.
    // If one of them did, "T-04's set plus four" would be arithmetic over the wrong base.
    assert.deepEqual(
        parentOverlay,
        t04Overlay,
        'the overlay set changed between T-04\'s commit and T-07\'s parent (' + parentSha.slice(0, 7) +
            '), so "T-04 plus four" has no base to stand on',
    );

    assert.deepEqual(
        t07Overlay,
        sorted([...t04Overlay, ...ABOUT_OVERLAY_PATHS]),
        'T-07\'s overlay set is not T-04\'s set plus exactly those four files',
    );

    const today = parseManifest(readFileSync(manifestPath, 'utf8'), manifestPath);
    assert.deepEqual(
        overlayPaths(today),
        t07Overlay,
        'the manifest in the tree today does not hold the overlay set T-07\'s commit wrote - either ' +
            'a later change added or dropped an entry, or this manifest is not the one that describes ' +
            'the packaged bundle beside it',
    );
});

test('verify-dist-manifest exits 0 and its own count is the count today\'s manifest declares', () => {
    // Deliberately the REPOSITORY manifest and bundle, never the QA_ overrides: the verifier has to
    // judge the real pair, and a run that the environment can redirect proves nothing.
    const declared = numericHeader(
        parseManifest(readFileSync(REPO_MANIFEST, 'utf8'), REPO_MANIFEST),
        'packed-files',
        REPO_MANIFEST,
    );

    const run = spawnSync(process.execPath, [VERIFY_SCRIPT], {
        cwd: repoRoot,
        encoding: 'utf8',
        env: { ...process.env, VERIFY_DIST_MANIFEST: '', VERIFY_DIST_MANIFEST_TARGET: '' },
    });
    const output = (String(run.stdout || '') + String(run.stderr || '')).trim();

    assert.equal(
        run.status,
        0,
        VERIFY_SCRIPT + ' exited ' + run.status + ' instead of 0:\n' + output,
    );

    const matched = /OK\s*-\s*(\d+)\s+file\(s\)\s+match/.exec(output);
    assert.ok(
        matched !== null,
        'the verifier printed no "OK - N file(s) match" line, so nothing was verified:\n' + output,
    );

    // Today's count comes out of the file; the assertion is that the verifier and the manifest agree,
    // not that either of them says a number this case remembers from yesterday.
    assert.equal(
        Number(matched[1]),
        declared,
        'the verifier matched ' + matched[1] + ' file(s) but ' + REPO_MANIFEST + ' declares ' + declared,
    );
});
