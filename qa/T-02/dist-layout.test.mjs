// QA case T-02 - the packed bundle and the manifest that describes it.
//
// T-20 proved that the upstream dist reaches the phone and boots. This case is
// about the pipeline that produces it (ADR 0003 v5, T-02 DoD ⑩):
//
//   * the packed tree really holds the files the runtime boots from;
//   * `index.html` asks for them by relative URL, because the app is served from
//     a loopback origin at an unknown-to-Vite path;
//   * every overlay file we ship is asked for by index.html, in load order, and
//     before the upstream entry script - the failure this catches is a stylesheet
//     that silently loses to the app's own CSS because it arrived later;
//   * `compatibility/dist-manifest.sha256` is a real fingerprint: the upstream
//     bytes the build came from, the file count, and one path + SHA-256 per
//     packed file, sorted by path, with a sample recomputed from the tree;
//   * the dist is not in git, and the manifest is.
//
// A red here is the pipeline saying the phone would receive something other than
// what the manifest claims.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, '..', '..');
const distDir = join(repoRoot, 'entry', 'src', 'main', 'resources', 'rawfile', 'standalone');
const manifestPath = join(repoRoot, 'compatibility', 'dist-manifest.sha256');
const upstreamJsonPath = join(repoRoot, 'compatibility', 'build', 'upstream.json');
const overlaySourceDir = join(repoRoot, 'compatibility', 'overlay', 'standalone');
const upstreamRoot = join(repoRoot, 'Trilium-0.107.0', 'Trilium-0.107.0');

const MISSING_DIST = [
    'no dist to check: ' + join(distDir, 'index.html') + ' does not exist.',
    'Run "node compatibility/build/build-standalone.mjs" first.',
    'This case fails on purpose instead of skipping - a skipped layout check',
    'reports green while proving nothing.'
].join(' ');

function filesUnder(dir) {
    if (!existsSync(dir)) {
        return [];
    }
    return readdirSync(dir, { recursive: true, withFileTypes: true })
        .filter((entry) => entry.isFile())
        .map((entry) => join(entry.parentPath ?? entry.path, entry.name));
}

function sha256Of(path) {
    return createHash('sha256').update(readFileSync(path)).digest('hex');
}

/** `index.html`'s static references, as written. */
function staticReferences(html) {
    const found = [];
    const pattern = /(?:src|href)\s*=\s*(?:"([^"]+)"|'([^']+)')/g;
    let match = pattern.exec(html);
    while (match !== null) {
        const value = (match[1] ?? match[2] ?? '').trim();
        if (value.length > 0
            && !value.startsWith('#')
            && !value.startsWith('data:')
            && !value.startsWith('http://')
            && !value.startsWith('https://')
            && !value.startsWith('//')
            && !value.startsWith('?')
            && !value.startsWith('mailto:')) {
            found.push(value);
        }
        match = pattern.exec(html);
    }
    return found;
}

/**
 * The manifest, split the way `verify-dist-manifest.mjs` splits it: header lines
 * of any shape, and `<sha256>  <path>` lines for the packed files.
 */
function readManifest() {
    assert.ok(existsSync(manifestPath), 'no manifest at ' + manifestPath);
    const header = new Map();
    const entries = [];
    for (const line of readFileSync(manifestPath, 'utf8').split(/\r?\n/)) {
        if (line.length === 0) {
            continue;
        }
        const packed = /^([0-9a-f]{64}) {2}(.+)$/.exec(line);
        if (packed !== null) {
            entries.push({ sha256: packed[1], path: packed[2] });
            continue;
        }
        if (line.startsWith('#')) {
            continue;
        }
        const separator = line.indexOf(' ');
        if (separator === -1) {
            continue;
        }
        // Values may hold spaces (`upstream-commit unknown (...)`); keep them whole.
        header.set(line.substring(0, separator), line.substring(separator + 1));
    }
    return { header, entries };
}

// ---------------------------------------------------------------------------
// DoD ①/②/⑩ - the packed tree is complete and reachable by relative URL
// ---------------------------------------------------------------------------

test('DoD 1: the packed tree holds the files the runtime boots from', () => {
    assert.ok(existsSync(join(distDir, 'index.html')), MISSING_DIST);
    for (const relative of ['index.html', 'sw.js', 'assets/sqlite3.wasm']) {
        const path = join(distDir, relative);
        assert.ok(existsSync(path), relative + ' is missing from the packed tree');
        assert.ok(statSync(path).size > 0, relative + ' is empty');
    }
    const chunks = filesUnder(join(distDir, 'src')).filter((file) => file.endsWith('.js'));
    assert.ok(chunks.length > 0, 'no src/*.js chunk: the build emitted nothing to boot from');
    assert.ok(chunks.every((file) => statSync(file).size > 0), 'a src/*.js chunk is empty');
});

test('DoD 2: index.html references everything by relative URL', () => {
    assert.ok(existsSync(join(distDir, 'index.html')), MISSING_DIST);
    const absolute = staticReferences(readFileSync(join(distDir, 'index.html'), 'utf8'))
        .filter((reference) => reference.startsWith('/'));
    assert.deepEqual(absolute, [],
        'the app is served from a loopback origin at a path Vite cannot know, so no reference may ' +
        'start with "/":\n' + absolute.join('\n'));
});

test('DoD 2: every relative reference of index.html resolves inside the packed tree', () => {
    assert.ok(existsSync(join(distDir, 'index.html')), MISSING_DIST);
    const missing = [];
    for (const reference of staticReferences(readFileSync(join(distDir, 'index.html'), 'utf8'))) {
        const path = reference.split('?')[0].split('#')[0].replace(/^\.\//, '');
        if (!existsSync(join(distDir, path))) {
            missing.push(reference);
        }
    }
    assert.deepEqual(missing, [], 'these references of index.html are not in the bundle:\n' + missing.join('\n'));
});

// ---------------------------------------------------------------------------
// DoD ⑧ (the half a test can reach) - the overlay ships, in load order
// ---------------------------------------------------------------------------

test('overlay: what is in compatibility/overlay/standalone/ is packed at dist/overlay/', () => {
    const sources = existsSync(overlaySourceDir)
        ? readdirSync(overlaySourceDir, { withFileTypes: true }).filter((entry) => entry.isFile()).map((entry) => entry.name).sort()
        : [];
    const packed = existsSync(join(distDir, 'overlay'))
        ? readdirSync(join(distDir, 'overlay'), { withFileTypes: true }).filter((entry) => entry.isFile()).map((entry) => entry.name).sort()
        : [];
    assert.deepEqual(packed, sources,
        'dist/overlay/ must hold exactly the overlay sources, byte for byte; a file here that has no ' +
        'source is a leftover of an older build, and a source missing here was never shipped');
    for (const name of sources) {
        assert.equal(sha256Of(join(distDir, 'overlay', name)), sha256Of(join(overlaySourceDir, name)),
            name + ' was copied differently from its source (the overlay is copied verbatim)');
    }
});

test('overlay: index.html asks for every overlay file, CSS first, then NN-*.js, before the entry script', () => {
    assert.ok(existsSync(join(distDir, 'index.html')), MISSING_DIST);
    const html = readFileSync(join(distDir, 'index.html'), 'utf8');
    const sources = existsSync(overlaySourceDir)
        ? readdirSync(overlaySourceDir, { withFileTypes: true }).filter((entry) => entry.isFile()).map((entry) => entry.name).sort()
        : [];
    const css = sources.filter((name) => name.endsWith('.css'));
    const scripts = sources.filter((name) => /^\d+-[^/]*\.js$/.test(name));

    if (sources.length === 0) {
        // Nothing added yet (the M2 CSS and glue arrive with T-05 and T-07). The
        // assertion still has teeth: the page must not ask for an overlay that is
        // not there, which is what a stale index.html would do.
        assert.equal(html.includes('overlay/'), false,
            'index.html references an overlay file but compatibility/overlay/standalone/ is empty');
        return;
    }

    const positions = [];
    for (const name of css) {
        const href = 'href="overlay/' + name + '"';
        assert.ok(html.includes(href), 'index.html does not load overlay/' + name + ' (' + href + ' is absent)');
        assert.ok(/<link[^>]*rel="stylesheet"[^>]*overlay\//.test(html) || html.includes('<link rel="stylesheet" href="overlay/'),
            'the overlay stylesheet must arrive as a <link rel="stylesheet">');
        positions.push({ name, at: html.indexOf('overlay/' + name) });
    }
    for (const name of scripts) {
        const src = 'src="overlay/' + name + '"';
        assert.ok(html.includes(src), 'index.html does not run overlay/' + name + ' (' + src + ' is absent)');
        assert.ok(html.includes('<script type="module" src="overlay/' + name + '"') ||
            /<script[^>]*type="module"[^>]*overlay\//.test(html),
            'the overlay glue must arrive as <script type="module">, so it runs after the parser but before the entry');
        positions.push({ name, at: html.indexOf('overlay/' + name) });
    }
    // By name: the number prefix is the load order (task table, "注入顺序约定").
    const order = positions.map((position) => position.at);
    assert.deepEqual([...order].sort((left, right) => left - right), order,
        'overlay files are injected in a different order than their names sort in: ' +
        positions.map((position) => position.name).join(', '));

    // And all of them before the entry script, which sits in <body>.
    const entry = /<script[^>]*src="(?!overlay\/)[^"]*"/.exec(html);
    assert.notEqual(entry, null, 'index.html has no entry script at all');
    for (const position of positions) {
        assert.ok(position.at < entry.index, position.name +
            ' is injected after the entry script, so it would load after the application starts');
    }
});

test('overlay: the server mapping types and reaches overlay/ files', async () => {
    // The overlay lands under `rawfile/standalone/overlay/`, which the loopback
    // server reaches through its `/standalone/...` and root-relative rules. A
    // missing MIME row here is the failure that looks like "the CSS did nothing".
    const { mimeTypeFor } = await import('../../entry/src/main/ets/core/serve-plan.ts');
    assert.equal(mimeTypeFor('standalone/overlay/50-mobile-layout.css'), 'text/css; charset=utf-8');
    assert.equal(mimeTypeFor('standalone/overlay/10-host-core.js'), 'text/javascript; charset=utf-8');
});

// ---------------------------------------------------------------------------
// DoD ⑩ - the manifest is a real fingerprint, and it is the part git keeps
// ---------------------------------------------------------------------------

test('DoD 10: the manifest names the upstream build inputs it came from', () => {
    const { header } = readManifest();
    const pinned = JSON.parse(readFileSync(upstreamJsonPath, 'utf8'));

    assert.equal(header.get('upstream-version'), pinned.upstream.version,
        'the manifest must name the upstream version the dist was built from');
    assert.equal(header.get('upstream-source'), pinned.upstream.repository + '@' + pinned.upstream.tag,
        'the manifest must name the upstream source (repository@tag), so a dist can be rebuilt from it');

    // ADR 0003 asks for the upstream commit SHA. The tree here is a source
    // archive with no `.git`, so the commit cannot be read; the equivalent
    // credential is the hash of every upstream file the build actually read.
    const commit = header.get('upstream-commit') ?? '';
    const inputs = [];
    for (const line of readFileSync(manifestPath, 'utf8').split(/\r?\n/)) {
        const match = /^upstream-input (\S+) ([0-9a-f]{64})$/.exec(line);
        if (match !== null) {
            inputs.push({ path: match[1], sha256: match[2] });
        }
    }
    if (commit.startsWith('unknown')) {
        assert.ok(inputs.length >= 3,
            'with no readable upstream commit, the manifest must pin the upstream build inputs instead; ' +
            'it lists ' + inputs.length);
        assert.equal(Number(header.get('upstream-inputs')), inputs.length,
            'the "upstream-inputs" count must match the number of "upstream-input" lines');
        for (const pinnedPath of pinned.upstream.inputs) {
            assert.ok(inputs.some((input) => input.path === pinnedPath),
                'the manifest does not pin ' + pinnedPath + ', which the build reads');
        }
        // Recomputed, not trusted: two of them, from the real upstream tree.
        for (const input of inputs.slice(0, 2)) {
            assert.equal(sha256Of(join(upstreamRoot, input.path)), input.sha256,
                input.path + ' has changed since the manifest was written - this dist does not describe ' +
                'the upstream tree in this checkout');
        }
    } else {
        assert.match(commit, /^[0-9a-f]{40}$/, 'upstream-commit must be a git SHA when one is readable');
    }
});

test('DoD 10: the manifest lists every packed file, sorted by path, with its SHA-256', () => {
    const { header, entries } = readManifest();

    assert.equal(Number(header.get('packed-files')), entries.length,
        'the "packed-files" count must equal the number of manifest lines (that is the self-check)');

    const paths = entries.map((entry) => entry.path);
    assert.deepEqual([...paths].sort(), paths, 'the manifest must be sorted by path');
    assert.equal(new Set(paths).size, paths.length, 'the manifest lists a file twice');

    const packed = filesUnder(distDir).map((file) => file.substring(distDir.length + 1).split(sep).join('/')).sort();
    assert.deepEqual(paths, packed,
        'the manifest and the packed tree disagree: a file that shipped without a manifest line is a file ' +
        'nobody can verify, and a manifest line with no file is a claim about bytes that are not there');
});

test('DoD 10: a sample of at least 5 packed files recomputes to the manifest hashes', () => {
    const { entries } = readManifest();
    assert.ok(entries.length >= 5, 'the packed tree holds fewer than 5 files; something went very wrong');

    // Deterministic sample: the entry point, the worker, the wasm and the first and
    // last chunk - plus two from the middle, so the whole range is covered rather
    // than just the alphabet's ends.
    const required = ['index.html', 'sw.js', 'assets/sqlite3.wasm'];
    const chunks = entries.filter((entry) => /^src\/.*\.js$/.test(entry.path));
    assert.ok(chunks.length > 0, 'the manifest lists no src/*.js chunk');
    const sample = new Map();
    for (const path of required) {
        const entry = entries.find((candidate) => candidate.path === path);
        assert.notEqual(entry, undefined, path + ' is not in the manifest');
        sample.set(path, entry.sha256);
    }
    for (const index of [0, Math.floor(entries.length / 2), entries.length - 1]) {
        sample.set(entries[index].path, entries[index].sha256);
    }
    assert.ok(sample.size >= 5, 'the sample is smaller than the 5 files the DoD asks for');

    const mismatched = [];
    for (const [path, expected] of sample) {
        const actual = sha256Of(join(distDir, path.split('/').join(sep)));
        if (actual !== expected) {
            mismatched.push(path + ': manifest ' + expected.substring(0, 12) + '..., file ' + actual.substring(0, 12) + '...');
        }
    }
    assert.deepEqual(mismatched, [],
        'the manifest does not describe the bytes in this checkout:\n' + mismatched.join('\n') +
        '\n(a dist rebuilt after the manifest was written looks exactly like this)');
});

test('DoD 7/10: the dist stays out of git, the manifest goes in', () => {
    const checkIgnore = (path) => spawnSync('git', ['check-ignore', '-q', '--', path], { cwd: repoRoot }).status === 0;

    assert.ok(checkIgnore('entry/src/main/resources/rawfile/standalone/index.html'),
        '.gitignore lost "entry/src/main/resources/rawfile/standalone/" - the 105 MB bundle must never be committed');
    assert.ok(checkIgnore('Trilium-0.107.0/Trilium-0.107.0/apps/standalone/dist/index.html'),
        '.gitignore must keep the upstream tree (and its build output) out of git');

    assert.equal(checkIgnore('compatibility/dist-manifest.sha256'), false,
        'the manifest must be committed, so it must not be ignored');
    const tracked = spawnSync('git', ['ls-files', '--error-unmatch', 'compatibility/dist-manifest.sha256'], { cwd: repoRoot });
    assert.equal(tracked.status, 0, 'compatibility/dist-manifest.sha256 is not tracked by git');

    const status = spawnSync('git', ['status', '--porcelain', '--', 'entry/src/main/resources/rawfile/standalone'],
        { cwd: repoRoot, encoding: 'utf8' });
    assert.equal(status.status, 0, 'git status failed: ' + (status.stderr ?? ''));
    assert.equal((status.stdout ?? '').trim(), '', 'git reports files under the packed dist:\n' + status.stdout);
});
