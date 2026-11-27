// QA case C-05 - task T-01, DoD item 2 (second half).
//
// DoD 2, verbatim from `docs/tasks/tasks.md` v7 (the DoD section of the `## T-01` row):
//   权限不在包里：`entry/src/main/module.json5` 的 `requestPermissions` 只剩 `ohos.permission.INTERNET`；
//   源码树里搜 `ACCESS_BIOMETRIC` 与 `permission_access_biometric_reason` 都是零命中。命令在仓库根目录运行：
//   powershell -NoProfile -Command "Select-String -Path (Get-ChildItem -Path . -Recurse -File
//     -Include *.json5,*.json,*.ts,*.ets,*.js,*.mjs -ErrorAction SilentlyContinue | Where-Object {
//     $_.FullName -notmatch 'node_modules|rawfile|Trilium-0\.107\.0|\.dsh-crew|\\qa\\|entry\\build\\|entry\\\.test\\'
//     }).FullName -Pattern 'ACCESS_BIOMETRIC|permission_access_biometric_reason'"  —— 应无输出；
//   被排除的 `entry/build`、`entry/.test`（git 忽略的构建缓存）里的命中数要单独打出来。
//   (CRD 0002 added `\qa\`; CRD 0005 added the two build caches and `-ErrorAction SilentlyContinue`;
//    CRD 0006 gave both of them a trailing separator - `entry\build` without one also matched the
//    tracked module config `entry/build-profile.json5`.)
//
// Why the two build directories are excluded, so that nobody reads this as a loophole: they are
// git-ignored incremental build caches (`.gitignore:12` and `:17`), not shipped and not in the bundle -
// the incremental build simply kept the deleted sources' compiled copies. CRD 0005 decided that, and
// made the price of the exclusion this case pays below: their hits are counted and printed, never
// silently dropped. CRD 0006's trailing separator is what keeps the exclusion on the directory itself:
// `entry/build-profile.json5` is a tracked product file and stays inside the measured tree.
//
// What this case proves:
//   1. the walk is real - it visits the product files this job edits, so a zero-hit result is a
//      measurement and not an empty scan;
//   2. with exactly DoD 2 v7's exclusion set and exactly its six file extensions, the source tree holds
//      neither name;
//   3. the exclusion set does work, and only on the seven folders the DoD names - `qa/` is expected to
//      hold hits (that is why CRD 0002 added it);
//   4. whichever of the two build caches CRD 0005 excludes is on disk today is counted twice and the two
//      counts agree: once through the exclusion bucket, once by walking that folder directly - both its
//      hits and the files the DoD's `-Include` list opened. Every file filed under them really lives
//      inside one of them, and `entry/build-profile.json5` is not filed under either, so the exclusion
//      cannot be a hiding place. A cache that is NOT on disk is reported as absent and is not a
//      failure: DoD 2 excludes both folders by name, so a tree whose build wrote only one of them has
//      nothing there to exclude. (2026-11-27: this tree's release build wrote `entry/build` and not
//      `entry/.test`, which is what made the earlier "both must exist" assertion red on a sound tree.)
//   5. because today's caches can hold zero hits, the counting is proven where it can be proven: on a
//      synthetic copy this case writes itself, a cache holding a stale compiled copy is counted and
//      printed; the same copy with that cache deleted stays green, files nothing under it, and says so.
//      That is the assertion that must not weaken: a cache which exists and is not counted is a hole;
//      a cache which does not exist is not.
//   6. the very same predicate comes out RED on the pre-change tree (commit `2ed2ef9`), so the green
//      of test 2 is a green that can go red.
//
// The exclusion set is NOT wider than DoD 2 v7's seven entries, and the case asserts that its own
// pattern still spells exactly those seven alternatives. No device, no build, no network, and nothing
// written inside the repository: the red-proof writes only inside one directory `mkdtempSync` made, and
// deletes that one directory again.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, extname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, '..', '..');

/**
 * DoD 2 v7's exclusion pattern, character for character (`-notmatch` is case-insensitive in PowerShell).
 * `entry\build\` and `entry\.test\` are the git-ignored build caches of CRD 0005 - excluded because they
 * are generated output that is neither committed nor shipped, not because anything about them is
 * untested: the test below counts their hits and prints them. The trailing separator, added by CRD 0006,
 * keeps the exclusion on the directories themselves: without it `entry\build` also matched the tracked
 * `entry/build-profile.json5`.
 */
const EXCLUSION = /node_modules|rawfile|Trilium-0\.107\.0|\.dsh-crew|\\qa\\|entry\\build\\|entry\\\.test\\/i;

/** The seven alternatives of that pattern, in the DoD's own order, for the per-folder tally. */
const EXCLUSION_GROUPS = [
    { name: 'node_modules', pattern: /node_modules/i },
    { name: 'rawfile', pattern: /rawfile/i },
    { name: 'Trilium-0.107.0', pattern: /Trilium-0\.107\.0/i },
    { name: '.dsh-crew', pattern: /\.dsh-crew/i },
    { name: 'qa', pattern: /\\qa\\/i },
    { name: 'entry/build', pattern: /entry\\build\\/i },
    { name: 'entry/.test', pattern: /entry\\\.test\\/i }
];

/** The two build caches CRD 0005 excludes; their hits are printed separately, never dropped. */
const BUILD_CACHE_GROUPS = ['entry/build', 'entry/.test'];

/** DoD 2's `-Include` list: the only files its command opens. */
const EXTENSIONS = new Set(['.json5', '.json', '.ts', '.ets', '.js', '.mjs']);

/** The two names DoD 2 says must have zero hits. */
const NAMES = ['ACCESS_BIOMETRIC', 'permission_access_biometric_reason'];

/** The pre-change commit the task row names as this job's `Inputs`. */
const BASELINE = '2ed2ef9:entry/src/main/module.json5';

/**
 * A folder is content-read only while it stays small. `Trilium-0.107.0` (134 000 files, 1.9 GB) and
 * the three `rawfile/` copies of the built web bundle are counted and not opened; both are excluded by
 * the DoD for exactly that reason. The count and the decision are printed either way, so nothing that
 * was not read can pass for something that was.
 */
const CONTENT_SCAN_FILE_CAP = 5000;

/** DoD 2's command runs on Windows, so paths are compared the way `$_.FullName` looks there. */
function windowsPath(absolute) {
    return absolute.replace(/\//g, '\\');
}

function isExcluded(absolute) {
    return EXCLUSION.test(windowsPath(absolute));
}

/** Which of the seven alternatives swallowed this path (the leftmost match wins, as in PowerShell). */
function exclusionGroupOf(absolute) {
    const match = EXCLUSION.exec(windowsPath(absolute));
    if (match === null) {
        return null;
    }
    for (const group of EXCLUSION_GROUPS) {
        if (group.pattern.test(match[0])) {
            return group.name;
        }
    }
    return null;
}

function relativeLabel(path) {
    const rel = relative(repoRoot, path);
    return (rel.startsWith('..') ? path : rel).replace(/\\/g, '/');
}

/** Every line of `text` that names one of the two strings, as a human would read it. */
function lineHitsIn(text) {
    const hits = [];
    const lines = text.split(/\r?\n/);
    for (let index = 0; index < lines.length; index += 1) {
        for (const name of NAMES) {
            if (lines[index].includes(name)) {
                hits.push({ line: index + 1, name: name, text: lines[index].trim().slice(0, 160) });
            }
        }
    }
    return hits;
}

function readIfPossible(path) {
    try {
        return readFileSync(path, 'utf8');
    } catch (error) {
        return null;
    }
}

/**
 * One pass of DoD 2's predicate over `root`.
 *
 * The tree is walked once, carrying down which of the seven alternatives already matched an ancestor,
 * so every excluded file lands in the bucket of the outermost folder that swallowed it - that is what
 * the per-folder hit tally reports, and what keeps the exclusion from becoming a hiding place.
 */
function scanTree(root) {
    const result = {
        visited: 0,
        links: 0,
        unreadable: [],
        product: { files: 0, hits: [], seen: new Set() },
        excluded: new Map()
    };
    // `Get-ChildItem -Recurse` follows directory links and counts the same real folder once per link
    // path, so this walk does too; the chain of real paths on the current branch is what stops a loop.
    const stack = [{
        directory: root,
        excludedGroup: exclusionGroupOf(root),
        chain: [safeRealPath(root)]
    }];

    while (stack.length > 0) {
        const current = stack.pop();
        let entries;
        try {
            entries = readdirSync(current.directory, { withFileTypes: true });
        } catch (error) {
            result.unreadable.push(relativeLabel(current.directory) + ' (' + String(error && error.message) + ')');
            continue;
        }
        for (const entry of entries) {
            const absolute = join(current.directory, entry.name);
            let isDirectory = entry.isDirectory();
            let chain = current.chain;
            if (entry.isSymbolicLink()) {
                if (current.excludedGroup !== null) {
                    // Inside an excluded folder a link adds no new product file, and following the link
                    // farms of the vendored tree only repeats the same bytes: count it, do not walk it.
                    continue;
                }
                result.links += 1;
                let target = null;
                try {
                    target = statSync(absolute);
                } catch (error) {
                    continue;
                }
                if (target.isDirectory() === false) {
                    continue;
                }
                const real = safeRealPath(absolute);
                if (current.chain.includes(real)) {
                    continue;
                }
                chain = current.chain.concat([real]);
                isDirectory = true;
            }
            if (isDirectory) {
                const excludedGroup = current.excludedGroup !== null
                    ? current.excludedGroup
                    : exclusionGroupOf(absolute);
                stack.push({ directory: absolute, excludedGroup: excludedGroup, chain: chain });
                continue;
            }
            if (entry.isFile() === false && entry.isSymbolicLink() === false) {
                continue;
            }
            result.visited += 1;
            if (EXTENSIONS.has(extname(absolute).toLowerCase()) === false) {
                continue;
            }
            const group = current.excludedGroup !== null
                ? current.excludedGroup
                : exclusionGroupOf(absolute);
            if (group !== null) {
                if (result.excluded.has(group) === false) {
                    result.excluded.set(group, { group: group, files: [], hits: [], scanned: true });
                }
                result.excluded.get(group).files.push(absolute);
                continue;
            }
            result.product.files += 1;
            result.product.seen.add(relativeLabel(absolute));
            const text = readIfPossible(absolute);
            if (text === null) {
                result.unreadable.push(relativeLabel(absolute) + ' (unreadable file)');
                continue;
            }
            for (const hit of lineHitsIn(text)) {
                result.product.hits.push({ path: absolute, ...hit });
            }
        }
    }

    for (const bucket of result.excluded.values()) {
        if (bucket.files.length > CONTENT_SCAN_FILE_CAP) {
            bucket.scanned = false;
            continue;
        }
        for (const file of bucket.files) {
            const text = readIfPossible(file);
            if (text === null) {
                continue;
            }
            for (const hit of lineHitsIn(text)) {
                bucket.hits.push({ path: file, ...hit });
            }
        }
    }
    return result;
}

/**
 * A second, independent reading of one folder: walk it directly, apply the same extension list and the
 * same two names, and return the hits. Used to check the exclusion bucket's number against the folder
 * itself, so the printed build-cache count cannot be a number the tally made up.
 */
function scanDirectoryAlone(directory) {
    const hits = [];
    const stack = [directory];
    while (stack.length > 0) {
        const current = stack.pop();
        let entries;
        try {
            entries = readdirSync(current, { withFileTypes: true });
        } catch (error) {
            continue;
        }
        for (const entry of entries) {
            const absolute = join(current, entry.name);
            if (entry.isDirectory()) {
                stack.push(absolute);
                continue;
            }
            if (entry.isFile() === false || EXTENSIONS.has(extname(absolute).toLowerCase()) === false) {
                continue;
            }
            const text = readIfPossible(absolute);
            if (text === null) {
                continue;
            }
            for (const hit of lineHitsIn(text)) {
                hits.push({ path: absolute, ...hit });
            }
        }
    }
    return hits;
}

function safeRealPath(path) {
    try {
        return realpathSync(path).toLowerCase();
    } catch (error) {
        return path.toLowerCase();
    }
}

/**
 * Is this path a folder right now? Used only to decide whether one of the DoD-excluded build caches is
 * present in the tree being measured - a question that has an answer, and is not a verdict: see test 4.
 */
function isDirectory(path) {
    try {
        return statSync(path).isDirectory();
    } catch (error) {
        return false;
    }
}

/**
 * How many files the DoD's `-Include` list would open inside `directory`, counted by walking it
 * directly - the same second reading `scanDirectoryAlone` gives for hits, applied to the file tally.
 * It is here because a cache can legitimately hold zero hits today: without it, a tally that silently
 * lost the whole folder would look exactly like a folder that is clean.
 */
function countCandidateFiles(directory) {
    let count = 0;
    const stack = [directory];
    while (stack.length > 0) {
        const current = stack.pop();
        let entries;
        try {
            entries = readdirSync(current, { withFileTypes: true });
        } catch (error) {
            continue;
        }
        for (const entry of entries) {
            const absolute = join(current, entry.name);
            if (entry.isDirectory()) {
                stack.push(absolute);
                continue;
            }
            if (entry.isFile() === false || EXTENSIONS.has(extname(absolute).toLowerCase()) === false) {
                continue;
            }
            count += 1;
        }
    }
    return count;
}

function describeHits(hits) {
    return hits.map((hit) => relativeLabel(hit.path) + ':' + hit.line + ' [' + hit.name + '] ' + hit.text);
}

function describeExcluded(result) {
    return [...result.excluded.values()].map((bucket) => {
        const state = bucket.scanned
            ? bucket.hits.length + ' hit(s)'
            : 'content not read (' + bucket.files.length + ' files is over the ' + CONTENT_SCAN_FILE_CAP
                + '-file cap; counted only)';
        return bucket.group + ': ' + bucket.files.length + ' file(s), ' + state;
    });
}

/** Scan once: the whole-repository walk costs a couple of seconds, and several tests read one result. */
let cachedScan = null;
function repositoryScan() {
    if (cachedScan === null) {
        cachedScan = scanTree(repoRoot);
    }
    return cachedScan;
}

// ---------------------------------------------------------------------------
// 0. The exclusion set is the DoD's, alternative for alternative
// ---------------------------------------------------------------------------

test('T-01 DoD 2: the exclusion pattern still spells exactly the seven folders of DoD 2 v7', () => {
    const spelled = EXCLUSION_GROUPS.map((group) => group.pattern.source);
    assert.equal(EXCLUSION.source, spelled.join('|'),
        'the pattern this case applies and the seven named alternatives have to be the same regex, or '
        + 'the per-folder tally and the search would be measuring two different things');
    const v7 = 'node_modules|rawfile|Trilium-0\\.107\\.0|\\.dsh-crew|\\\\qa\\\\|entry\\\\build\\\\|entry\\\\\\.test\\\\';
    assert.equal(EXCLUSION.source, v7,
        'DoD 2 v7\'s `-notmatch` argument, character for character: ' + v7);
});

// ---------------------------------------------------------------------------
// 1. The walk is real
// ---------------------------------------------------------------------------

test('T-01 DoD 2: the scan walks the product tree, so a zero-hit result is a measurement', () => {
    assert.equal(isExcluded(repoRoot), false,
        'the repository root itself must not match the exclusion pattern, or every file would be '
        + 'skipped and the scan would always come back empty: ' + windowsPath(repoRoot));

    const result = repositoryScan();
    console.log('[C-05] repository root: ' + windowsPath(repoRoot));
    console.log('[C-05] files walked with the DoD extensions: ' + result.product.files
        + ' of ' + result.visited + ' files visited (' + result.links + ' linked director(ies) followed)');
    console.log('[C-05] excluded folders: ' + (describeExcluded(result).join(' | ') || '(none)'));

    assert.ok(result.visited > 1000,
        'the walk has to cover the tree; it visited only ' + result.visited + ' file(s)');
    assert.ok(result.product.files > 100,
        'the walk has to cover the product tree, not a corner of it; it walked only '
        + result.product.files + ' file(s) with the DoD extensions');

    // Named, not only counted: the files this job edits must be among the ones the predicate looked in,
    // and so must `entry/build-profile.json5` - a tracked product config that CRD 0006's separator is
    // what keeps out of the build-cache exclusion.
    for (const expected of [
        'entry/src/main/module.json5',
        'entry/src/main/ets/core/kit-shape.ts',
        'entry/src/main/ets/host/KitRouter.ets',
        'compatibility/overlay/standalone/40-bridge-kit.js',
        'entry/build-profile.json5'
    ]) {
        assert.ok(result.product.seen.has(expected),
            'the walk never looked inside ' + expected + ', so "zero hits" would say nothing about it');
    }
    console.log('[C-05] files the walk did look inside: 5/5 (the four this job edits plus '
        + 'entry/build-profile.json5, the tracked config CRD 0006 keeps in the measured tree)');
    assert.deepEqual(result.unreadable, [],
        'every folder of the walk has to be readable, or a hit could hide behind the failure');
});

// ---------------------------------------------------------------------------
// 2. DoD 2, second half: neither name survives in the source tree
// ---------------------------------------------------------------------------

test('T-01 DoD 2: neither name has a hit outside the DoD\'s exclusion set', () => {
    const result = repositoryScan();
    const lines = describeHits(result.product.hits);
    assert.deepEqual(lines, [],
        'DoD 2 v7 says that command prints nothing. It printed ' + lines.length + ' hit(s) over '
        + result.product.files + ' walked file(s) - and these are hits outside all seven excluded '
        + 'folders, so no exclusion is hiding them:\n  ' + (lines.join('\n  ') || '(none)')); 
});

// ---------------------------------------------------------------------------
// 3. The exclusion set does work, and only where the DoD says it may
// ---------------------------------------------------------------------------

test('T-01 DoD 2: the excluded folders hold both names, and they are the seven the DoD names', () => {
    const result = repositoryScan();
    for (const group of result.excluded.keys()) {
        assert.ok(EXCLUSION_GROUPS.some((known) => known.name === group),
            'the exclusion set swallowed a folder the DoD does not name, so it is hiding part of the '
            + 'product tree: ' + group + ' (all buckets: ' + [...result.excluded.keys()].join(', ') + ')');
    }

    const qa = result.excluded.get('qa');
    assert.ok(qa !== undefined,
        'qa/ has to be one of the excluded folders; the walk found: ' + describeExcluded(result).join(' | '));
    assert.ok(qa.files.length > 0,
        'qa/ holds the cases themselves, yet the walk found no candidate file there');
    assert.ok(qa.hits.length > 0,
        'the cases must spell both names to assert their absence, so qa/ should hold hits. Zero hits '
        + 'there means the scan is not opening file contents at all, or the pattern eats more than the '
        + 'DoD asked for');

    const excludedHits = [...result.excluded.values()].reduce((sum, bucket) => sum + bucket.hits.length, 0);
    console.log('[C-05] hits inside the excluded folders: ' + excludedHits
        + '; hits in the product tree: ' + result.product.hits.length);
    console.log('[C-05] excluded folders and their hits: ' + describeExcluded(result).join(' | '));
});

// ---------------------------------------------------------------------------
// 4. The excluded build caches that exist are counted, not hidden - and one that does not exist is
//    reported as absent, not treated as a failure
// ---------------------------------------------------------------------------

test('T-01 DoD 2: the excluded build caches\' hits are counted and printed, and the count is real', () => {
    const result = repositoryScan();

    // Which of the two git-ignored caches this tree has on disk right now. A cache that is not there is
    // not a hole in the measurement: DoD 2 excludes both folders BY NAME, so on a tree whose build never
    // wrote one of them there is nothing under that name to exclude, and saying so is the honest report.
    // The direction that must never pass is the other one - a cache that IS on disk and is not counted.
    // That is asserted below, and test 5 proves the counting fires when a cache really holds a hit.
    const presence = BUILD_CACHE_GROUPS.map((group) => {
        const directory = join(repoRoot, group);
        return { group: group, directory: directory, exists: isDirectory(directory) };
    });

    for (const cache of presence) {
        console.log('[C-05] ' + cache.group + ': ' + (cache.exists
            ? 'present on disk - hits and walked files are counted and printed below'
            : 'ABSENT today - DoD 2 excludes this folder by name, so a tree with no such build cache has '
                + 'nothing there to exclude. Not a failure, and no hits are being reported for it'));
    }
    const absent = presence.filter((cache) => cache.exists === false).map((cache) => cache.group);
    console.log('[C-05] build caches absent today: ' + (absent.join(', ') || '(none)') + ' of '
        + BUILD_CACHE_GROUPS.join(', '));

    // Every cache that exists has to be entered, content-read, and printed with the folder's OWN numbers:
    // both the hits and the files the DoD's `-Include` list would open in it. The file tally is checked
    // too, because a cache can hold zero hits today and still has to prove the walk went through it.
    for (const cache of presence) {
        const bucket = result.excluded.get(cache.group);

        if (cache.exists === false) {
            assert.equal(bucket, undefined,
                cache.group + ' is not on disk, yet the walk filed file(s) under it. Nothing can live in '
                + 'a folder that does not exist, so the exclusion pattern is matching a path that is not '
                + 'that folder - exactly the prefix-match defect CRD 0006 was written for.');
            continue;
        }

        assert.ok(bucket !== undefined,
            cache.group + ' is on disk, yet the walk never entered it, so its hits would be neither '
            + 'printed nor counted. That is a real hole in the measurement - unlike a cache that is '
            + 'simply absent, which is reported above and is not a failure. The walk found: '
            + describeExcluded(result).join(' | '));
        assert.equal(bucket.scanned, true,
            cache.group + ' has to be content-read, not merely counted: its hit count is what the DoD '
            + 'asks to be printed');

        const directHits = scanDirectoryAlone(cache.directory);
        const directFiles = countCandidateFiles(cache.directory);
        console.log('[C-05] ' + cache.group + ': ' + bucket.files.length + ' walked file(s), '
            + bucket.hits.length + ' hit(s) - the same folder walked directly: ' + directFiles
            + ' file(s), ' + directHits.length + ' hit(s)');

        assert.equal(bucket.hits.length, directHits.length,
            'the printed hit count for ' + cache.group + ' has to be that folder\'s own count: the '
            + 'bucket says ' + bucket.hits.length + ', a direct walk says ' + directHits.length + ':\n  '
            + (describeHits(directHits).join('\n  ') || '(none)'));
        assert.equal(bucket.files.length, directFiles,
            'the walk has to open every file of ' + cache.group + ' that the DoD\'s `-Include` list names: '
            + 'the bucket counted ' + bucket.files.length + ' file(s), a direct walk counts ' + directFiles
            + '. A cache with zero hits still proves the counting is real this way, and a tally that lost '
            + 'the whole folder cannot pass for a clean one.');
    }

    const buckets = BUILD_CACHE_GROUPS
        .map((group) => result.excluded.get(group))
        .filter((bucket) => bucket !== undefined);
    const cacheHits = buckets.flatMap((bucket) => bucket.hits);
    const cacheFiles = buckets.flatMap((bucket) => bucket.files);
    console.log('[C-05] build-cache hits (the caches of ' + BUILD_CACHE_GROUPS.join(' + ')
        + ' that exist, excluded by CRD 0005): ' + cacheHits.length);
    console.log('[C-05] build-cache hit lines:\n  ' + (describeHits(cacheHits).join('\n  ') || '(none)'));

    // Every one of those hits is a stale compiled copy inside the two git-ignored caches; a hit that
    // lives anywhere else can never be filed here, because the two directories are the only ones this
    // bucket covers. A hit in the product source shows up in test 2 and reddens there - unless the
    // pattern swallows a source file on its way past, which is exactly what this loop is here to catch.
    const prefixes = BUILD_CACHE_GROUPS.map((group) => join(repoRoot, group) + sep);
    const strays = cacheFiles.filter((file) => prefixes.some(
        (prefix) => file.toLowerCase().startsWith(prefix.toLowerCase())) === false);
    assert.deepEqual(strays.map(relativeLabel), [],
        'the exclusion set filed file(s) under the two build caches that do not live in either of them:\n  '
        + strays.map(relativeLabel).join('\n  ')
        + '\nBoth alternatives of DoD 2 v7 end with a path separator, so the only paths they may catch '
        + 'are files inside those two directories. A file outside them means the pattern went back to a '
        + 'prefix match (CRD 0006 was written for exactly that: `entry\\build` also matched the tracked '
        + '`entry/build-profile.json5`), so it is a correction to DoD 2 - the PM\'s decision. This case '
        + 'may not widen or narrow the pattern on its own, and it may not stay green over a source file '
        + 'the exclusion hides.');

    // The one tracked file CRD 0006 was written for: it must be in the measured tree, in no bucket.
    const trackedConfig = join(repoRoot, 'entry', 'build-profile.json5');
    for (const bucket of result.excluded.values()) {
        assert.equal(bucket.files.some((file) => file.toLowerCase() === trackedConfig.toLowerCase()), false,
            'entry/build-profile.json5 is a tracked product file and must not be filed under the '
            + 'excluded folder ' + bucket.group);
    }
    assert.ok(result.product.seen.has('entry/build-profile.json5'),
        'entry/build-profile.json5 is a tracked product file: the walk has to look inside it');
    console.log('[C-05] entry/build-profile.json5: walked and checked, in no excluded bucket');

    // Independent cross-check: every other excluded folder this case content-reads is walked a second
    // time, directly, and the two counts have to agree. The printed bucket numbers are therefore the
    // folders' own numbers, not a tally that could quietly lose a hit.
    for (const bucket of result.excluded.values()) {
        if (bucket.scanned === false || BUILD_CACHE_GROUPS.includes(bucket.group)) {
            continue;
        }
        const folder = join(repoRoot, bucket.group);
        const direct = scanDirectoryAlone(folder);
        assert.equal(direct.length, bucket.hits.length,
            'the printed count for ' + bucket.group + ' has to be that folder\'s own count: the bucket '
            + 'says ' + bucket.hits.length + ', a direct walk says ' + direct.length + '\n  '
            + describeHits(direct).join('\n  '));
    }

    // A printed account of the whole run, not an assertion: the checks that can fail are the two
    // re-walks above - the build caches against their own folders, and the other excluded folders
    // against theirs - plus test 2, which reddens on any product hit. An assertion that the printed
    // numbers add up would be a tautology: these totals are summed from the same buckets it compares.
    const excludedHits = [...result.excluded.values()].reduce((sum, bucket) => sum + bucket.hits.length, 0);
    console.log('[C-05] accounted for: product hits ' + result.product.hits.length + ' + excluded hits '
        + excludedHits + ' (of which ' + cacheHits.length + ' are the build caches that exist today: '
        + (buckets.map((bucket) => bucket.group).join(', ') || 'none') + '); caches absent today: '
        + (absent.join(', ') || 'none') + '; folders not content-read: ' + [...result.excluded.values()]
            .filter((bucket) => bucket.scanned === false)
            .map((bucket) => bucket.group + ' (' + bucket.files.length + ')').join(', '));
});

// ---------------------------------------------------------------------------
// 5. The counting is real: a cache that holds a hit is counted, a cache that is gone is no failure
// ---------------------------------------------------------------------------
//
// Test 4 measures the tree as it is today, and today that tree's build produced no stale copy naming
// either permission: `entry/build` exists with zero hits and `entry/.test` does not exist at all. A
// zero-hit cache proves the walk went through it, but it cannot prove that a hit inside it WOULD be
// counted - and printing zero for ever is exactly the silence CRD 0005 refused. So the counting is
// proven on a copy this case writes itself, in one directory `mkdtempSync` made, deleted in `finally`:
// nothing is written inside the repository.

test('T-01 DoD 2: a build cache holding a hit is counted and printed, and one that is absent is no failure', () => {
    const scratch = mkdtempSync(join(tmpdir(), 'qa-t01-c05-cache-'));
    try {
        // The scratch root itself must not match the exclusion pattern, or every path under it would be
        // filed away and the copy would "pass" without anything being counted.
        assert.equal(isExcluded(scratch), false,
            'the throwaway folder must not match the DoD\'s exclusion pattern, or the synthetic copy '
            + 'would measure nothing: ' + windowsPath(scratch));

        // The shape this case measures, with the two caches known: one clean product file, and in each
        // cache one stale compiled copy that names the permission - the kind of file G46 describes, which
        // an incremental build leaves behind after the source it came from is deleted.
        const clean = join(scratch, 'entry', 'src', 'main', 'module.json5');
        mkdirSync(dirname(clean), { recursive: true });
        writeFileSync(clean,
            '{ "requestPermissions": [ { "name": "ohos.permission.INTERNET" } ] }\n', 'utf8');

        const staleInBuild = join(scratch, 'entry', 'build', 'default', 'intermediates', 'stale.ts');
        mkdirSync(dirname(staleInBuild), { recursive: true });
        writeFileSync(staleInBuild,
            '// const permission = "ohos.permission.ACCESS_BIOMETRIC"; // stale compiled copy\n', 'utf8');

        const staleInTest = join(scratch, 'entry', '.test', 'cache', 'stale.ts');
        mkdirSync(dirname(staleInTest), { recursive: true });
        writeFileSync(staleInTest,
            '// reason: "$string:permission_access_biometric_reason" // stale compiled copy\n', 'utf8');

        const withBoth = scanTree(scratch);
        console.log('[C-05] synthetic copy, both caches present: ' + describeExcluded(withBoth).join(' | '));

        assert.equal(withBoth.product.files, 1,
            'the synthetic copy holds one clean product file, and the walk has to reach it, or this test '
            + 'is measuring the caches against a tree whose product side it never looked at');
        assert.deepEqual(describeHits(withBoth.product.hits), [],
            'the clean product file names no permission, so no hit may be reported outside the caches - '
            + 'the counting must not leak out of an excluded folder in either direction');

        const expected = [
            { group: 'entry/build', name: 'ACCESS_BIOMETRIC' },
            { group: 'entry/.test', name: 'permission_access_biometric_reason' }
        ];
        for (const subject of expected) {
            const bucket = withBoth.excluded.get(subject.group);
            assert.ok(bucket !== undefined,
                'the synthetic tree holds a stale copy naming ' + subject.name + ' inside '
                + subject.group + ', yet the walk filed nothing under it. A cache that exists and is not '
                + 'counted is the hole CRD 0005 was written to close: its hits would be neither printed '
                + 'nor counted. The walk found: ' + describeExcluded(withBoth).join(' | '));
            assert.equal(bucket.scanned, true,
                subject.group + ' has to be content-read in the synthetic copy, not merely counted');
            assert.ok(bucket.hits.length >= 1,
                'the stale copy inside ' + subject.group + ' names ' + subject.name + ' and the reduction '
                + 'over that folder saw ' + bucket.hits.length + ' hit(s)');
            assert.ok(bucket.hits.some((hit) => hit.name === subject.name),
                'the hit counted inside ' + subject.group + ' has to be ' + subject.name + ', not the '
                + 'other name: ' + (describeHits(bucket.hits).join('; ') || '(none)'));
            assert.equal(bucket.files.length, countCandidateFiles(join(scratch, subject.group)),
                'the printed file count for ' + subject.group + ' has to be the folder\'s own count');
            assert.equal(bucket.hits.length, scanDirectoryAlone(join(scratch, subject.group)).length,
                'the printed hit count for ' + subject.group + ' has to be the folder\'s own count');
        }
        const bothHits = [...withBoth.excluded.values()].reduce((sum, bucket) => sum + bucket.hits.length, 0);
        console.log('[C-05] synthetic copy, both caches present: ' + bothHits
            + ' hit(s) inside the caches, printed above and counted, 0 outside them');

        // The same copy with one cache deleted. This is the situation the real tree is in today for
        // `entry/.test`, and it has to stay green: DoD 2 excludes that folder by name, a tree with no
        // such cache has nothing there to exclude, and the remaining cache is still counted.
        rmSync(join(scratch, 'entry', '.test'), { recursive: true, force: true });
        const withoutTest = scanTree(scratch);
        console.log('[C-05] synthetic copy, entry/.test removed: '
            + describeExcluded(withoutTest).join(' | '));

        assert.equal(withoutTest.excluded.get('entry/.test'), undefined,
            'entry/.test is gone, so nothing can be filed under it - a bucket for a folder that does not '
            + 'exist would mean the pattern is matching something that is not that folder');
        const stillCounted = withoutTest.excluded.get('entry/build');
        assert.ok(stillCounted !== undefined && stillCounted.hits.length >= 1,
            'with entry/.test gone, the cache that is still on disk has to keep being counted: the '
            + 'absence of one cache may not switch the counting off for the other. The walk found: '
            + describeExcluded(withoutTest).join(' | '));
        assert.deepEqual(describeHits(withoutTest.product.hits), [],
            'removing a cache may not move its hits into the product tree');
        console.log('[C-05] synthetic copy, entry/.test removed: green - the absent cache is reported '
            + 'and the present one is still counted (' + stillCounted.hits.length + ' hit(s))');
    } finally {
        rmSync(scratch, { recursive: true, force: true });
    }
});

// ---------------------------------------------------------------------------
// 6. The same predicate is red on the pre-change tree
// ---------------------------------------------------------------------------

test('T-01 DoD 2: the same predicate reports both names on the pre-change tree (2ed2ef9)', () => {
    let oldManifest;
    try {
        oldManifest = execFileSync('git', ['show', BASELINE], {
            cwd: repoRoot,
            encoding: 'utf8',
            maxBuffer: 32 * 1024 * 1024,
            stdio: ['ignore', 'pipe', 'pipe']
        });
    } catch (error) {
        assert.fail('the red-proof needs the pre-change manifest `' + BASELINE + '` from this repository\'s '
            + 'own history, and git could not produce it: ' + String(error && error.message));
    }

    const scratch = mkdtempSync(join(tmpdir(), 'qa-t01-c05-'));
    try {
        // The old tree, in the shape this case reads: the same relative path, the old bytes.
        const oldPath = join(scratch, 'entry', 'src', 'main', 'module.json5');
        mkdirSync(dirname(oldPath), { recursive: true });
        writeFileSync(oldPath, oldManifest, 'utf8');

        const red = scanTree(scratch);
        const lines = describeHits(red.product.hits);
        console.log('[C-05] red-proof copy: ' + red.product.files + ' walked file(s), '
            + red.product.hits.length + ' hit(s) on the pre-change manifest');
        console.log('[C-05] red-proof hits:\n  ' + (lines.join('\n  ') || '(none)'));

        assert.equal(red.product.files, 1,
            'the red-proof copy has to hold exactly the one file it claims to hold, and the walk has to '
            + 'reach it');
        assert.ok(red.product.hits.length >= 2,
            'the predicate must fire on the old tree; it found ' + red.product.hits.length
            + ' hit(s):\n  ' + (lines.join('\n  ') || '(none)'));
        for (const name of NAMES) {
            assert.ok(red.product.hits.some((hit) => hit.name === name),
                'the old manifest named ' + name + ' and the predicate did not see it, so this case '
                + 'could never have gone red');
        }
    } finally {
        rmSync(scratch, { recursive: true, force: true });
    }
});
