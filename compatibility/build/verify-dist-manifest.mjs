#!/usr/bin/env node
/**
 * Checks the bundle in `rawfile/standalone/` against `compatibility/dist-manifest.sha256`.
 *
 * The dist is 105 MB of build output and is not in git; the manifest is. That is
 * what makes "is the bundle in this checkout the one the manifest describes?"
 * answerable - after a rebuild, after a `git clean`, or when someone wants to know
 * whether what they are looking at is what was packed into a release.
 * Security review of T-20, item 9.
 *
 * Usage (from anywhere):
 *   node compatibility/build/verify-dist-manifest.mjs          # verify every file
 *   node compatibility/build/verify-dist-manifest.mjs --list   # also list the header
 *   node compatibility/build/verify-dist-manifest.mjs --quick  # seconds-level preflight
 *
 * `--quick` is the check the default test command runs (PRD R7, task T-08): the manifest header,
 * the five pinned `upstream-input` hashes, the packed file count and byte total, and a
 * deterministic sample of sixteen files. It leaves out "does every single file hash match", the
 * one part of the full mode that costs real time - hashing 2.5k files - so the whole tree is still
 * covered by the full mode, on demand, and never by the suite.
 *
 * Three environment variables move the three inputs, which is how `qa/T-08/preflight.test.mjs`
 * proves the check can go red without touching the real 110 MB bundle:
 *   VERIFY_DIST_MANIFEST           the manifest file
 *   VERIFY_DIST_MANIFEST_TARGET    the packed bundle directory
 *   VERIFY_DIST_MANIFEST_UPSTREAM  the root the upstream source tree hangs under
 *
 * Exit code 0 = the check passed, 1 = it did not (with the differences printed).
 */
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

import { verifyInputs } from './upstream-inputs.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, '..', '..');
const upstreamJsonPath = join(here, 'upstream.json');
const manifestPath = process.env.VERIFY_DIST_MANIFEST
    || join(repoRoot, 'compatibility', 'dist-manifest.sha256');
const targetDir = process.env.VERIFY_DIST_MANIFEST_TARGET
    || join(repoRoot, 'entry', 'src', 'main', 'resources', 'rawfile', 'standalone');
const showList = process.argv.includes('--list');
const quick = process.argv.includes('--quick');

/** How many files `--quick` re-hashes: sixteen, the floor task T-08 sets. */
const QUICK_SAMPLE_SIZE = 16;

/**
 * The seed of the `--quick` sample. A constant, not a clock: the same tree must pick the same
 * sixteen files on every run, or a green run would say nothing about what the next run sees.
 */
const QUICK_SAMPLE_SEED = 0x5408;

if (!existsSync(manifestPath)) {
    console.error('verify-dist-manifest: no manifest at ' + manifestPath);
    console.error('  run: node compatibility/build/build-standalone.mjs');
    process.exit(1);
}
if (!existsSync(targetDir)) {
    console.error('verify-dist-manifest: no bundle at ' + targetDir);
    console.error('  run: node compatibility/build/build-standalone.mjs');
    process.exit(1);
}

function sha256OfFile(file) {
    return createHash('sha256').update(readFileSync(file)).digest('hex');
}

const header = [];
const headerFields = new Map();
const expected = new Map();
for (const line of readFileSync(manifestPath, 'utf8').split(/\r?\n/)) {
    if (line.length === 0) {
        continue;
    }
    if (line.startsWith('#')) {
        header.push(line);
        continue;
    }
    const match = /^([0-9a-f]{64}) {2}(.+)$/.exec(line);
    if (match === null) {
        header.push(line); // "upstream-version ..." and friends
        const field = /^(\S+) (.+)$/.exec(line);
        if (field !== null) {
            headerFields.set(field[1], field[2]);
        }
        continue;
    }
    expected.set(match[2], match[1]);
}

// The full mode hashes every file. The quick mode only counts them and leaves the hashing to its
// sample, because hashing 2.5k files is the whole cost `--quick` exists to avoid.
const actual = new Map();
const actualPaths = new Set();
let actualBytes = 0;
for (const entry of readdirSync(targetDir, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile()) {
        continue;
    }
    const absolute = join(entry.parentPath ?? entry.path, entry.name);
    const path = relative(targetDir, absolute).split(sep).join('/');
    actualPaths.add(path);
    if (quick) {
        actualBytes += statSync(absolute).size;
    } else {
        actual.set(path, sha256OfFile(absolute));
    }
}

if (showList) {
    for (const line of header) {
        console.log(line);
    }
    console.log('manifest files: ' + expected.size);
    console.log('');
}

if (quick) {
    // The sample is printed before the checks so a failing run still shows which files it looked
    // at: "the sample disagreed" is only useful next to the list that disagreed.
    const sample = quickSample([...expected.keys()]);
    for (const path of sample) {
        console.log('sample: ' + path);
    }
    const result = checkQuick(sample);
    if (result.problems.length === 0) {
        console.log('verify-dist-manifest --quick: OK - header, ' + result.inputCount
            + ' upstream input(s), ' + actualPaths.size + ' file(s) / ' + actualBytes
            + ' byte(s), ' + sample.length + ' sampled file(s) hashed');
        process.exit(0);
    }
    console.error('verify-dist-manifest --quick: MISMATCH');
    for (const problem of result.problems) {
        console.error('  ' + problem);
    }
    process.exit(1);
}

const missing = [...expected.keys()].filter((path) => !actual.has(path));
const extra = [...actual.keys()].filter((path) => !expected.has(path));
const changed = [...expected.keys()].filter((path) => actual.has(path) && actual.get(path) !== expected.get(path));

if (missing.length === 0 && extra.length === 0 && changed.length === 0) {
    console.log('verify-dist-manifest: OK - ' + expected.size + ' file(s) match the manifest');
    process.exit(0);
}
console.error('verify-dist-manifest: MISMATCH');
for (const path of missing) {
    console.error('  missing: ' + path);
}
for (const path of extra) {
    console.error('  unexpected: ' + path);
}
for (const path of changed) {
    console.error('  changed: ' + path);
}
process.exit(1);

/**
 * The `--quick` sample: `QUICK_SAMPLE_SIZE` paths out of a sorted list, chosen by a fixed seed.
 *
 * The selection is one linear congruential pass (the Numerical Recipes constants) over the sorted
 * indices, written out here rather than taken from a library so the batch can be reproduced by
 * hand: same file list, same sixteen files, on any machine and any Node. The output is sorted so a
 * reader compares two lists, not two orderings.
 */
function quickSample(paths) {
    const sorted = [...paths].sort();
    const indices = sorted.map((value, index) => index);
    let state = QUICK_SAMPLE_SEED >>> 0;
    for (let i = indices.length - 1; i > 0; i -= 1) {
        state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
        const j = state % (i + 1);
        const swap = indices[i];
        indices[i] = indices[j];
        indices[j] = swap;
    }
    return indices.slice(0, Math.min(QUICK_SAMPLE_SIZE, sorted.length))
        .map((index) => sorted[index])
        .sort();
}

/**
 * The `--quick` checks: the header against `upstream.json`, the five pinned upstream inputs, the
 * packed file count and byte total, and the hashes of the sample.
 *
 * Every problem is one line naming the file or the field it is about, because the reader of this
 * output is someone asking "which part of the checkout is not the one the manifest describes".
 * Returns `{ problems, inputCount }`; `inputCount` is what the success line reports.
 */
function checkQuick(sample) {
    const problems = [];
    const upstream = JSON.parse(readFileSync(upstreamJsonPath, 'utf8')).upstream;
    if (typeof upstream?.version !== 'string' || typeof upstream?.directory !== 'string'
        || !Array.isArray(upstream?.inputs) || upstream.inputs.length === 0) {
        return {
            problems: ['compatibility/build/upstream.json has no usable upstream.version/inputs/directory'],
            inputCount: 0
        };
    }
    const inputCount = upstream.inputs.length;

    // 1. The header, against `upstream.json`: a manifest naming another version is describing
    //    another build, and the sample below would then be the wrong sixteen files.
    const version = headerFields.get('upstream-version');
    if (version !== upstream.version) {
        problems.push('header "upstream-version" is ' + JSON.stringify(version)
            + ', upstream.json says ' + JSON.stringify(upstream.version));
    }
    const expectedSource = upstream.repository + '@' + upstream.tag;
    const source = headerFields.get('upstream-source');
    if (source !== expectedSource) {
        problems.push('header "upstream-source" is ' + JSON.stringify(source)
            + ', upstream.json says ' + JSON.stringify(expectedSource));
    }
    const declaredInputs = headerFields.get('upstream-inputs');
    if (declaredInputs !== String(inputCount)) {
        problems.push('header "upstream-inputs" is ' + JSON.stringify(declaredInputs)
            + ', upstream.json lists ' + inputCount + ' input(s)');
    }
    if (!headerFields.has('target')) {
        problems.push('header has no "target" line');
    }

    // 2. The five pinned upstream inputs, checked against the source tree. A missing tree is the
    //    one failure with a command that fixes it, so it prints that command.
    const pinned = new Map();
    for (const line of header) {
        const match = /^upstream-input (\S+) ([0-9a-f]{64})$/.exec(line);
        if (match !== null) {
            pinned.set(match[1], match[2]);
        }
    }
    const unpinned = upstream.inputs.filter((path) => !pinned.has(path));
    if (unpinned.length !== 0) {
        problems.push('manifest pins no hash for ' + unpinned.join(', ') + ' (upstream-input lines)');
    }
    const unknownPinned = [...pinned.keys()].filter((path) => !upstream.inputs.includes(path));
    if (unknownPinned.length !== 0) {
        problems.push('manifest pins upstream-input lines upstream.json does not list: '
            + unknownPinned.join(', '));
    }
    if (unpinned.length === 0) {
        const upstreamRoot = process.env.VERIFY_DIST_MANIFEST_UPSTREAM
            ? resolve(process.env.VERIFY_DIST_MANIFEST_UPSTREAM)
            : join(repoRoot, ...upstream.directory.split('/'));
        if (!existsSync(upstreamRoot)) {
            problems.push('no upstream source at ' + upstreamRoot
                + ' - the five pinned inputs cannot be checked');
            problems.push('run: node compatibility/build/build-standalone.mjs');
        } else {
            const inputs = upstream.inputs.map((path) => ({ path, sha256: pinned.get(path) }));
            const verified = verifyInputs(upstreamRoot, inputs);
            for (const problem of verified.problems) {
                problems.push('upstream-input ' + problem.reason + ': ' + problem.path
                    + ' (manifest ' + problem.expected + ', file ' + (problem.actual ?? 'unreadable') + ')');
            }
            if (verified.problems.some((problem) => problem.reason === 'missing')) {
                problems.push('run: node compatibility/build/build-standalone.mjs');
            }
        }
    }

    // 3. The packed counts: a manifest naming 2561 files while the tree holds 2560 is describing
    //    another tree, and the sample alone would not notice.
    const packedFiles = headerFields.get('packed-files');
    if (packedFiles === undefined || !/^\d+$/.test(packedFiles)) {
        problems.push('header "packed-files" is missing or not a number: ' + JSON.stringify(packedFiles));
    } else if (Number(packedFiles) !== actualPaths.size) {
        problems.push('packed-files: manifest says ' + packedFiles
            + ', the tree holds ' + actualPaths.size + ' file(s)');
    }
    const packedBytes = headerFields.get('packed-bytes');
    if (packedBytes === undefined || !/^\d+$/.test(packedBytes)) {
        problems.push('header "packed-bytes" is missing or not a number: ' + JSON.stringify(packedBytes));
    } else if (Number(packedBytes) !== actualBytes) {
        problems.push('packed-bytes: manifest says ' + packedBytes
            + ', the tree holds ' + actualBytes + ' byte(s)');
    }

    // 4. The sample's hashes.
    for (const path of sample) {
        if (!actualPaths.has(path)) {
            problems.push('sample missing: ' + path);
            continue;
        }
        const actualHash = sha256OfFile(join(targetDir, ...path.split('/')));
        if (actualHash !== expected.get(path)) {
            problems.push('sample changed: ' + path
                + ' (manifest ' + expected.get(path) + ', file ' + actualHash + ')');
        }
    }

    return { problems, inputCount };
}
