// Task: T-02 — 可重复构建流水线.
// Traceability: M2 plan case `T-02-1` -> T-02 DoD 1-5 (upstream pins) + DoD 10 (a qualified
//   dist-manifest.sha256) + compatibility/README.md §"构建前校验什么" items 1-5 and §"产物与清单".
// It proves: the tree the bundle is built from is still upstream 0.107.0 exactly, and the five
//   `upstream-input` SHA-256 pins in compatibility/dist-manifest.sha256 still describe its bytes.
//
// Why this is not the build script's own check: the build refuses to start when a pin disagrees with
// the tree (upstream.json §environment / §toolchain). That check never runs on a machine that does not
// build, and it cannot notice a manifest edited by hand, because the manifest is written *after* the
// pins are read. This case recomputes the pins from the bytes on disk, so it fails on both of the two
// expensive mistakes: a hand-edited manifest, and a swapped upstream tree still labelled 0.107.0.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, '..', '..');
const buildDir = join(repoRoot, 'compatibility', 'build');
const upstreamJsonPath = join(buildDir, 'upstream.json');
const manifestPath = join(repoRoot, 'compatibility', 'dist-manifest.sha256');

const manifest = JSON.parse(readFileSync(upstreamJsonPath, 'utf8'));
const upstreamRoot = join(repoRoot, manifest.upstream.directory);

/** The manifest's header lines, split into "key value" pairs and its per-file lines. */
function readManifest() {
    const header = [];
    const files = [];
    for (const line of readFileSync(manifestPath, 'utf8').split(/\r?\n/)) {
        if (line.length === 0) {
            continue;
        }
        const fileLine = /^([0-9a-f]{64}) {2}(.+)$/.exec(line);
        if (fileLine !== null) {
            files.push({ sha256: fileLine[1], path: fileLine[2] });
            continue;
        }
        const pair = /^([A-Za-z0-9._-]+)(?: (.*))?$/.exec(line);
        if (pair !== null) {
            header.push({ key: pair[1], value: pair[2] ?? '' });
        }
    }
    return { header, files };
}

function headerValue(header, key) {
    const found = header.filter((line) => line.key === key);
    assert.equal(found.length, 1, 'the manifest must carry exactly one "' + key + '" line; found ' + found.length);
    return found[0].value;
}

function sha256(path) {
    return createHash('sha256').update(readFileSync(path)).digest('hex');
}

const { header, files } = readManifest();

test('T-02 DoD 1-2: upstream.json points at an existing tree of upstream 0.107.0', () => {
    assert.equal(existsSync(upstreamRoot), true,
        'the upstream tree named by upstream.json is not on disk: ' + upstreamRoot);
    assert.equal(statSync(upstreamRoot).isDirectory(), true);

    const packageJson = JSON.parse(readFileSync(join(upstreamRoot, 'package.json'), 'utf8'));
    assert.equal(packageJson.version, manifest.upstream.version,
        'the tree on disk is not the version upstream.json names - a rebuild from a different tree would ' +
        'still claim ' + manifest.upstream.version);
    assert.equal(packageJson.version, '0.107.0', 'the pinned upstream version is 0.107.0');
    assert.equal(manifest.upstream.tag, 'v' + packageJson.version,
        'the tag and the version must be the same release, or the manifest names two different things');
    assert.equal(packageJson.repository.url.includes(manifest.upstream.repository), true,
        'upstream.json names a different repository than the tree on disk');
});

test('T-02 DoD 2: .nvmrc and the pinned toolchain are one number', () => {
    const nvmrcPath = join(upstreamRoot, '.nvmrc');
    assert.equal(existsSync(nvmrcPath), true, '.nvmrc is the file upstream.json names as the Node source');
    const nvmrc = readFileSync(nvmrcPath, 'utf8').trim();
    assert.equal(nvmrc, manifest.toolchain.node.version,
        'upstream .nvmrc says ' + nvmrc + ' but upstream.json pins ' + manifest.toolchain.node.version +
        ' - the Node the build enforces is not the Node upstream asked for');
    assert.equal(manifest.toolchain.node.source, '.nvmrc', 'the pin must name where it came from');
    const pnpm = JSON.parse(readFileSync(join(upstreamRoot, 'package.json'), 'utf8')).packageManager ?? '';
    assert.equal(pnpm.startsWith('pnpm@'), true, 'upstream package.json must still carry a packageManager field');
    assert.equal(pnpm.slice('pnpm@'.length).split('+')[0], manifest.toolchain.pnpm.version,
        'pnpm pin disagrees with upstream package.json: ' + pnpm);
});

test('T-02 DoD 10: the manifest names the upstream release it came from, and its commit honestly', () => {
    assert.equal(headerValue(header, 'upstream-version'), manifest.upstream.version);
    assert.equal(headerValue(header, 'upstream-source'),
        manifest.upstream.repository + '@' + manifest.upstream.tag,
        'upstream-source must be <repository>@<tag>');

    const commit = headerValue(header, 'upstream-commit');
    assert.match(commit, /not a git checkout|source archive/,
        'the archive carries no git commit, and the manifest has to say so instead of leaving a ' +
        'sha256-shaped value that nobody can check: ' + JSON.stringify(commit));
    assert.equal(/^[0-9a-f]{7,40}$/.test(commit.trim()), false,
        'upstream-commit must not be a bare hex string: this job never had a git checkout to read one from');
});

test('T-02 DoD 5 + DoD 10: all five upstream-input SHA-256 pins recompute from the tree on disk', () => {
    const declared = header.filter((line) => line.key === 'upstream-input');
    assert.equal(Number(headerValue(header, 'upstream-inputs')), manifest.upstream.inputs.length,
        'the header count must equal the number of input paths');
    assert.equal(declared.length, manifest.upstream.inputs.length,
        'the manifest must carry one upstream-input line per input path, in the manifest\'s order');

    for (const [position, relativePath] of manifest.upstream.inputs.entries()) {
        const filePath = join(upstreamRoot, relativePath);
        assert.equal(existsSync(filePath), true, 'upstream input is missing on disk: ' + relativePath);

        const line = declared[position];
        const parts = line.value.split(' ');
        assert.equal(parts.length, 2, 'an upstream-input line is "<path> <sha256>": ' + JSON.stringify(line.value));
        assert.equal(parts[0], relativePath,
            'the manifest lists the inputs in a different order than upstream.json, so line ' + (position + 1) +
            ' pins ' + parts[0] + ' while upstream.json expects ' + relativePath);
        assert.equal(sha256(filePath), parts[1],
            'the pinned bytes of ' + relativePath + ' no longer match the tree on disk (' + parts[1] +
            ' -> ' + sha256(filePath) + '): the bundle was built from a different upstream tree than the ' +
            'one in this checkout, and every packed file is now pinned to a source nobody can reproduce');
        // The value is pulled out again so the assertion above cannot pass on an empty string.
        assert.equal(parts[1].length, 64);
    }

    assert.equal(declared.length, 5, 'T-02 pins exactly five upstream inputs');
    assert.equal(files.length > 0, true, 'the manifest carries per-file lines as well as the header');
});
