// Task: T-02 — 可重复构建流水线.
// Traceability: M2 plan case `T-02-4` -> T-02 DoD 9-10 ("dist-manifest.sha256 合格…文件总数、每文件
//   路径+SHA-256；按路径排序；抽样 ≥5 个重算比对") + contribution of `packed-files` / `packed-bytes`
//   from compatibility/README.md §"产物与清单".
// It proves: compatibility/dist-manifest.sha256 describes the bundle in entry/.../rawfile/standalone/
//   exactly - same file set, same count, same byte total, same hashes - and the project's own
//   verify-dist-manifest.mjs agrees.
//
// Why the file *set* and not only the hashes: the expensive failure is a stale chunk left behind by an
// earlier build still sitting in the directory and still being served. Every hash in the manifest can be
// right while one extra file is wrong, and every hash check passes.
//
// Why this case does not rebuild twice to prove reproducibility (T-02 DoD 2 wants exactly that):
//   * a build here is ~2 minutes and writes 105 MB into rawfile/standalone/ - the very tree the other
//     cases in this round assert on, and qa/gaps.md G6 forbids minute-level commands inside the shared
//     suite;
//   * the reproducible part of the manifest is checkable without building: nothing in its header may be
//     a timestamp, and the generator may not write one. A manifest that records "built at 12:41" can
//     never be identical to the previous one, so those two assertions are what a second build would
//     establish, at a cost the suite can afford. Whether two builds really agree is T-02 DoD 2's own
//     verification command plus docs/evidence/M2 (plan case T-02-6, an evidence review).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, '..', '..');
const manifestPath = join(repoRoot, 'compatibility', 'dist-manifest.sha256');
const verifyScript = join(repoRoot, 'compatibility', 'build', 'verify-dist-manifest.mjs');
const targetDir = join(repoRoot, 'entry', 'src', 'main', 'resources', 'rawfile', 'standalone');

/** Header pairs and the per-file lines, keeping the order the manifest wrote them in. */
function readManifest() {
    const header = [];
    const entries = [];
    for (const line of readFileSync(manifestPath, 'utf8').split(/\r?\n/)) {
        if (line.length === 0) {
            continue;
        }
        const fileLine = /^([0-9a-f]{64}) {2}(.+)$/.exec(line);
        if (fileLine !== null) {
            entries.push({ sha256: fileLine[1], path: fileLine[2] });
            continue;
        }
        // The `#` lines are generated comments, not data, but they are still part of what a second build
        // would have to reproduce - so they go into the header and the timestamp check looks at them too.
        if (line.startsWith('#')) {
            header.push({ key: '#', value: line.slice(1).trim() });
            continue;
        }
        const pair = /^([A-Za-z0-9._-]+)(?: (.*))?$/.exec(line);
        assert.notEqual(pair, null, 'an unparseable line in the manifest: ' + JSON.stringify(line));
        header.push({ key: pair[1], value: pair[2] ?? '' });
    }
    return { header, entries };
}

function headerValue(header, key) {
    const found = header.filter((line) => line.key === key).map((line) => line.value);
    assert.equal(found.length, 1, 'the manifest must carry exactly one "' + key + '" line');
    return found[0];
}

/** Every file under the bundle, path relative to it with "/" separators, plus its hash and size. */
function readBundle() {
    const files = new Map();
    for (const entry of readdirSync(targetDir, { recursive: true, withFileTypes: true })) {
        if (!entry.isFile()) {
            continue;
        }
        const absolute = join(entry.parentPath ?? entry.path, entry.name);
        const bytes = readFileSync(absolute);
        files.set(relative(targetDir, absolute).split(sep).join('/'), {
            sha256: createHash('sha256').update(bytes).digest('hex'),
            bytes: bytes.length
        });
    }
    return files;
}

/** A fixed-seed pick, so "random 3" is the same 3 on every run (a case must be repeatable). */
function seededPick(items, count, seed = 20261117) {
    let state = seed >>> 0;
    const next = () => {
        state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
        return state;
    };
    const pool = [...items];
    const picked = [];
    while (picked.length < count && pool.length > 0) {
        picked.push(pool.splice(next() % pool.length, 1)[0]);
    }
    return picked;
}

const { header, entries } = readManifest();
const bundle = readBundle();

test('manifest: the file set is exactly the bundle - nothing missing, nothing left over', () => {
    const declared = new Set(entries.map((entry) => entry.path));
    const actual = new Set(bundle.keys());
    const missing = [...declared].filter((path) => !actual.has(path));
    const extra = [...actual].filter((path) => !declared.has(path));

    assert.deepEqual(missing.slice(0, 5), [],
        missing.length + ' file(s) the manifest promises are not in the bundle (first 5 shown)');
    assert.deepEqual(extra.slice(0, 5), [],
        extra.length + ' file(s) are in the bundle but not in the manifest (first 5 shown). A stale chunk ' +
        'from an earlier build is served as if it were part of this one, and the manifest cannot describe ' +
        'what the phone is actually running');
    assert.equal(declared.size, entries.length, 'the manifest lists no path twice');
});

test('manifest: packed-files and packed-bytes agree with the bundle and with the per-file lines', () => {
    const declaredCount = Number(headerValue(header, 'packed-files'));
    const declaredBytes = Number(headerValue(header, 'packed-bytes'));
    const actualBytes = [...bundle.values()].reduce((sum, file) => sum + file.bytes, 0);

    assert.equal(Number.isInteger(declaredCount), true, 'packed-files must be an integer');
    assert.equal(declaredCount, entries.length,
        'packed-files (' + declaredCount + ') disagrees with the number of per-file lines (' + entries.length + ')');
    assert.equal(declaredCount, bundle.size,
        'packed-files (' + declaredCount + ') disagrees with the ' + bundle.size + ' files actually in the tree');
    assert.equal(declaredBytes, actualBytes,
        'packed-bytes (' + declaredBytes + ') disagrees with the ' + actualBytes + ' bytes on disk; the ' +
        'manifest was not written by the build that produced this tree');
});

test('manifest: per-file lines are sorted by path, so a diff of two manifests is readable', () => {
    const paths = entries.map((entry) => entry.path);
    const sorted = [...paths].sort();
    const firstDifference = paths.findIndex((path, index) => path !== sorted[index]);
    assert.equal(firstDifference, -1,
        'the manifest must be sorted by path (README §"产物与清单"); first out-of-order line is ' +
        (firstDifference === -1 ? '' : JSON.stringify(paths[firstDifference])));
});

test('manifest: a sample recomputes - first, last, every overlay file, and three seeded picks', () => {
    const paths = entries.map((entry) => entry.path);
    const overlay = paths.filter((path) => path.startsWith('overlay/'));
    assert.equal(overlay.length > 0, true, 'the bundle must still carry the overlay/ half');

    const sample = [
        paths[0],
        paths[paths.length - 1],
        ...overlay,
        ...seededPick(paths, 3)
    ].filter((path, index, list) => list.indexOf(path) === index);
    assert.equal(sample.length >= 5, true, 'T-02 DoD 10 requires at least five samples, got ' + sample.length);

    const byPath = new Map(entries.map((entry) => [entry.path, entry.sha256]));
    for (const path of sample) {
        assert.equal(bundle.has(path), true, 'sample path is not in the bundle: ' + path);
        assert.equal(byPath.get(path), bundle.get(path).sha256,
            'recomputed SHA-256 of ' + path + ' does not match the manifest');
    }
});

test('manifest: the project\'s own verify-dist-manifest.mjs exits 0 and says it matches', () => {
    const result = spawnSync(process.execPath, [verifyScript], { cwd: repoRoot, encoding: 'utf8' });
    assert.equal(result.error, undefined, 'could not run ' + verifyScript + ': ' + String(result.error));
    assert.equal(result.status, 0,
        'verify-dist-manifest.mjs must exit 0 on this checkout.\n  stdout: ' + (result.stdout ?? '') +
        '\n  stderr: ' + (result.stderr ?? ''));
    assert.match(result.stdout ?? '', /match the manifest/,
        'the verify script must say the tree matches, not merely exit without complaining');
});

test('reproducibility: the manifest carries no timestamp, and the generator writes none', () => {
    // A timestamp in the header is exactly what makes two builds of one source differ. This is the
    // affordable half of "两次构建产物一致": see the header comment for why the build is not run twice.
    const clockLike = /(^|\s)(date|time|timestamp|built[-_]?at|generated[-_]?at|mtime|created)(\s|:)/i;
    for (const { key, value } of header) {
        assert.equal(clockLike.test(key + ' ' + value), false,
            'the manifest header carries something clock-shaped ("' + key + ' ' + value + '"): two builds ' +
            'of the same source would then never be identical, and "reproducible" would be untestable');
        assert.equal(/\d{4}-\d{2}-\d{2}|\d{2}:\d{2}:\d{2}/.test(value), false,
            'the manifest header carries a date or a time: ' + JSON.stringify(key + ' ' + value));
    }

    const generator = readFileSync(join(repoRoot, 'compatibility', 'build', 'build-standalone.mjs'), 'utf8')
        .replace(/\/\*[\s\S]*?\*\//g, ' ')
        .replace(/(^|[^:\\])\/\/.*$/gm, '$1');
    for (const pattern of [/new Date\b/, /\bDate\.now\b/, /toISOString\b/, /toLocaleString\b/]) {
        assert.equal(pattern.test(generator), false,
            'the build script writes a clock value (' + pattern + '); the manifest it produces could never ' +
            'be identical to the previous build\'s');
    }
});
