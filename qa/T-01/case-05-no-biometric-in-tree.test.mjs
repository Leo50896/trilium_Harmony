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
//      hold hits (that is why CRD 0002 added it), and the two build caches are expected to hold the
//      stale copies CRD 0005 talks about;
//   4. those build-cache hits are counted twice and the two counts agree: once through the exclusion
//      bucket, once by walking `entry/build` and `entry/.test` directly. Every file filed under them
//      really lives inside one of them, and `entry/build-profile.json5` is not filed under either, so
//      the exclusion cannot be a hiding place;
//   5. the very same predicate comes out RED on the pre-change tree (commit `2ed2ef9`), so the green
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
// 4. The two excluded build caches are counted, not hidden
// ---------------------------------------------------------------------------

test('T-01 DoD 2: the excluded build caches\' hits are counted and printed, and the count is real', () => {
    const result = repositoryScan();

    const buckets = BUILD_CACHE_GROUPS.map((group) => result.excluded.get(group));
    for (let index = 0; index < BUILD_CACHE_GROUPS.length; index += 1) {
        assert.ok(buckets[index] !== undefined,
            'the walk never entered ' + BUILD_CACHE_GROUPS[index] + ', so its hits would be neither '
            + 'printed nor counted. If that folder does not exist, no build has run in this tree yet, and '
            + 'this case can only do its job after one (the same class as G31): run '
            + '`node compatibility/build/build-hap.mjs` first. The walk found: '
            + describeExcluded(result).join(' | '));
        assert.equal(buckets[index].scanned, true,
            BUILD_CACHE_GROUPS[index] + ' has to be content-read, not merely counted: its hit count is '
            + 'what the DoD asks to be printed');
    }

    const cacheHits = buckets.flatMap((bucket) => bucket.hits);
    const cacheFiles = buckets.flatMap((bucket) => bucket.files);
    console.log('[C-05] build-cache hits (entry/build + entry/.test, excluded by CRD 0005): '
        + cacheHits.length);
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

    // Independent cross-check: walk the two folders directly and compare the number with the bucket's.
    const direct = BUILD_CACHE_GROUPS.flatMap((group) => scanDirectoryAlone(join(repoRoot, group)));
    console.log('[C-05] the same two folders walked directly: ' + direct.length + ' hit(s)');
    assert.equal(direct.length, cacheHits.length,
        'the printed build-cache count has to be the folders\' own count; the bucket says '
        + cacheHits.length + ', a direct walk says ' + direct.length + ':\n  '
        + describeHits(direct).join('\n  '));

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
        + excludedHits + ' (of which ' + cacheHits.length + ' are the two build caches); folders not '
        + 'content-read: ' + [...result.excluded.values()]
            .filter((bucket) => bucket.scanned === false)
            .map((bucket) => bucket.group + ' (' + bucket.files.length + ')').join(', '));
});

// ---------------------------------------------------------------------------
// 5. The same predicate is red on the pre-change tree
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
