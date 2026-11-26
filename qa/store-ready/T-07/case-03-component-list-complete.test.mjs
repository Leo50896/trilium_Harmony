// T-07 DoD 1 — the open-source component list is the WHOLE bundle, not a sample: every runtime
// dependency the shipped apps declare upstream, each carrying a name, the version and the licence the
// upstream manifest gives it, and the project this build is made of standing at the head of it.
//
// The DoD item this file answers, in the task row's words (`docs/tasks/tasks.md` v18, T-07, DoD 1):
//
//   "假 `document` 点「关于」那一行：`install()` 拦下它、建出整页；页面文字里能找到：应用名、
//    `1.0.0`、**`AGPL-3.0` 这个字面**、整套开源组件清单."
//
// "整套" is the load-bearing word, and it is the one a green run of everything else cannot see. A list
// that lost one package, or invented one, still renders: the page is one line shorter and nobody
// notices until a store reviewer asks why a shipped library is missing from the licence notice. So the
// missing/invented check below is a SET comparison, not "the list is not empty".
//
// Where the expected set comes from, and why it is not the page and not `APP_META` itself:
//
//   - the expected names, versions and licences are read OFF DISK from the upstream tree the build is
//     made of (`Trilium-0.107.0/Trilium-0.107.0/`), never from `60-about-meta.js`. A case that compares
//     the list with itself is green by construction;
//   - the shipped bundle is TWO packages, not one: `apps/standalone` (the app) and `apps/client` (the
//     UI it imports - `apps/standalone/src/desktop.ts` re-exports `../../client/src/desktop`). Both
//     `dependencies` and `optionalDependencies` of both are runtime dependencies of the bundle;
//   - the upstream ROOT `package.json` is also read, and today it declares NO `dependencies` and NO
//     `optionalDependencies` at all: it is a pnpm workspace root whose `devDependencies` are the whole
//     of its own list. A root-only expected set is therefore EMPTY, and an empty expected set is the
//     one kind of assertion that cannot go red - it would pass on a list of nothing. The expected set
//     here is the union of the root manifest's runtime dependencies and both apps', which is the same
//     requirement, satisfied on a set large enough to lose a member. (Reported to the PM: the plan's
//     `M2-17` wording names the root manifest only.)
//
// Two derivation rules, both taken from `60-about-meta.js`'s own header so that this case judges the
// documented rule and not an opinion of its own:
//
//   1. a `workspace:*` dependency is the in-repo package of that name, so its expected version is that
//      package's own `version` field, NOT the literal string `workspace:*`;
//   2. a package that declares no `license` field of its own is listed under the project licence its
//      repository declares - the root `package.json`'s `license` (AGPL-3.0-or-later).
//
// What this case deliberately does NOT do, so that it is one observation face and not a second copy of
// its neighbours: it builds no fake `document` and renders no page (that is `case-02` and the engineer's
// `case-01`); it does not run a build and touches no device (`qa/gaps.md` G6). The exact licence STRING
// of an npm package is not in any manifest this repository holds - it lives in the package's own
// `package.json` under `node_modules/`, which is what the engineer's `case-01` reads. Here every entry
// must carry a licence that is a real licence token and not a placeholder, and for the in-repo
// packages - the only ones whose licence this repository can derive from a manifest - the string must
// equal what the rule above says it is.
//
// `Trilium-0.107.0/` is git-ignored, so it can be absent on a fresh checkout. This case DEPENDS on it
// (the expected set has no other source) and therefore FAILS when it is missing, naming the tree - it
// does not skip. A skipped case prints green in the shared total, and this is exactly the case whose
// being skipped would hide a component list that no longer matches the bundle.
//
// `QA_REPO_ROOT` exists for one purpose: to point this case at a COPY of the upstream manifests and of
// `60-about-meta.js` under a temporary directory, so the red run that proves this case can fail happens
// there and never in the repository. Left unset - as it is in every real run - the case reads the
// repository it lives in. The copy holds manifest files only, never `.git`, never `node_modules`.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

/** Where this case lives, and the repository (or temporary copy) it reads. */
const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = (process.env.QA_REPO_ROOT ?? '') !== ''
    ? resolve(process.env.QA_REPO_ROOT)
    : resolve(here, '..', '..', '..');

/** The read-only upstream tree the build is made of, at the path the task row and the overlay name. */
const UPSTREAM_TREE = ['Trilium-0.107.0', 'Trilium-0.107.0'];
const upstreamRoot = join(repoRoot, ...UPSTREAM_TREE);

/** The page's data module: imported, never edited, and the only product file this case reads. */
const META_MODULE = join(repoRoot, 'compatibility', 'overlay', 'standalone', '60-about-meta.js');

/** The manifest whose `dependencies` + `optionalDependencies` are the expected set's first part. */
const ROOT_MANIFEST = 'package.json';

/** The two packages whose code actually ships, in the order the overlay's header names them. */
const SHIPPED_MANIFESTS = [
    'apps/standalone/package.json',
    'apps/client/package.json'
];

/** A `workspace:*` spec: the dependency is an in-repo package, named in this dependency list. */
const WORKSPACE_SPEC = /^workspace:/;

/** An exact pin, the only kind of spec whose version can be read straight out of the manifest. */
const EXACT_VERSION = /^\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.+-]+)?$/;

/** The two licence identifiers `M2-17` accepts for the project this build is made of. */
const AGPL_3 = ['AGPL-3.0', 'AGPL-3.0-or-later'];

/** Words that are not a licence, whatever column they sit in. */
const NOT_A_LICENCE = new Set(['', '-', '?', 'n/a', 'na', 'none', 'null', 'undefined', 'unknown',
    'todo', 'tbd', 'proprietary-unknown']);

// ---------------------------------------------------------------------------
// Reading the repository
// ---------------------------------------------------------------------------

/** One JSON file, with the BOM some editors leave at the front taken off, and a red that names it. */
function readJson(path, what) {
    if (!existsSync(path)) {
        assert.fail(what + ' is missing: ' + path);
    }
    const raw = readFileSync(path, 'utf8').replace(/^\uFEFF/, '');
    try {
        return JSON.parse(raw);
    } catch (error) {
        assert.fail(what + ' is not valid JSON: ' + path + ' - ' + error.message);
    }
}

/** The page's data module, loaded once. */
let metaBinding = null;

async function meta() {
    if (metaBinding === null) {
        if (!existsSync(META_MODULE)) {
            assert.fail('the page data this case judges is missing: ' + META_MODULE);
        }
        metaBinding = import(pathToFileURL(META_MODULE).href);
    }
    const module = await metaBinding;
    assert.ok(module.APP_META && typeof module.APP_META === 'object',
        META_MODULE + ' must export APP_META as an object: it is what the 关于 page prints');
    return module.APP_META;
}

/**
 * Every package the shipped bundle depends on at runtime, by name, with every spec that declares it.
 *
 * The root manifest is read first and the two apps after it, so that a name declared twice is still one
 * entry here and the disagreement (a different version in each app) can be named as a disagreement
 * rather than silently resolved by whichever file was read last.
 */
function declaredRuntimeDependencies() {
    const declared = new Map();
    const manifestOf = (relative) => readJson(
        join(upstreamRoot, ...relative.split('/')),
        'the upstream manifest ' + relative + ' (inside ' + join(...UPSTREAM_TREE) + ')');

    const root = manifestOf(ROOT_MANIFEST);
    const add = (manifest, source) => {
        for (const field of ['dependencies', 'optionalDependencies']) {
            for (const [name, spec] of Object.entries(manifest[field] ?? {})) {
                const entry = declared.get(name) ?? { specs: new Set(), from: new Set() };
                entry.specs.add(String(spec));
                entry.from.add(source + ' -> ' + field);
                declared.set(name, entry);
            }
        }
    };

    add(root, ROOT_MANIFEST);
    for (const relative of SHIPPED_MANIFESTS) {
        add(manifestOf(relative), relative);
    }

    return { root, declared };
}

/**
 * The upstream workspace's own packages, by name: what a `workspace:*` dependency resolves to.
 *
 * Read by the name each manifest DECLARES rather than by its folder, because the two differ:
 * `@triliumnext/backup-container` lives in `packages/trilium-backup-container/`.
 */
function workspacePackages() {
    const found = new Map();
    for (const parent of ['apps', 'packages']) {
        const directory = join(upstreamRoot, parent);
        if (!existsSync(directory)) {
            continue;
        }
        for (const entry of readdirSync(directory, { withFileTypes: true })) {
            if (!entry.isDirectory()) {
                continue;
            }
            const path = join(directory, entry.name, 'package.json');
            if (!existsSync(path)) {
                continue;
            }
            const manifest = readJson(path, 'the in-repo manifest ' + parent + '/' + entry.name +
                '/package.json');
            if (typeof manifest.name === 'string') {
                found.set(manifest.name, manifest);
            }
        }
    }
    return found;
}

/** What the upstream tree says the components are: the expected set, derived from disk alone. */
function expectedComponents() {
    const { root, declared } = declaredRuntimeDependencies();
    const workspace = workspacePackages();

    const entries = new Map();
    for (const [name, { specs, from }] of declared) {
        const spec = [...specs];
        assert.equal(spec.length, 1,
            'the upstream manifests disagree about ' + name + ': ' + spec.join(' and ') + ' (declared in ' +
            [...from].join(', ') + '). Both packages ship in the bundle, so one of the two versions is ' +
            'wrong to print, and this case will not guess which');

        const one = spec[0];
        if (WORKSPACE_SPEC.test(one)) {
            const own = workspace.get(name);
            assert.ok(own,
                name + ' is declared as `' + one + '`, so it must be an in-repo package under ' +
                join(...UPSTREAM_TREE) + '/apps or /packages - and no manifest there declares that name. ' +
                'Without it the version the page has to print cannot be derived at all');
            entries.set(name, {
                manifest: own,
                version: own.version,
                licence: own.license ?? root.license,
                from: [...from],
                spec: one
            });
            continue;
        }

        entries.set(name, {
            manifest: null,
            version: EXACT_VERSION.test(one) ? one : null,
            licence: null,
            from: [...from],
            spec: one
        });
    }

    return { root, entries };
}

// ---------------------------------------------------------------------------
// The list itself
// ---------------------------------------------------------------------------

test('the upstream tree and the page data this case judges are both on disk', async () => {
    const treeNames = (() => {
        try {
            return readdirSync(repoRoot).filter((name) => /^Trilium-/i.test(name));
        } catch {
            return [];
        }
    })();

    assert.ok(existsSync(upstreamRoot),
        'the tree the expected component list is derived from is missing: ' + upstreamRoot + '. ' +
        '`Trilium-0.107.0/` is git-ignored, so a fresh checkout does not have it - fetch/unpack it before ' +
        'this case can say anything about the list. What the repository does hold at ' + repoRoot + ': ' +
        (treeNames.length > 0 ? treeNames.join(', ') : 'no `Trilium-*` directory at all') + '. ' +
        'This case FAILS rather than skips: a skipped case prints green in the shared total, and a list ' +
        'that has drifted from the bundle would then never be reported');

    for (const relative of [ROOT_MANIFEST, ...SHIPPED_MANIFESTS]) {
        const path = join(upstreamRoot, ...relative.split('/'));
        assert.ok(existsSync(path), 'the upstream manifest ' + relative + ' is missing from ' +
            upstreamRoot + ', so the expected set cannot be derived');
    }

    assert.ok(existsSync(META_MODULE), 'the page data this case judges is missing: ' + META_MODULE);

    const { root, declared } = declaredRuntimeDependencies();
    assert.equal(root.version, '0.107.0',
        'the tree at ' + upstreamRoot + ' declares version ' + root.version + ', and the folder it was ' +
        'unpacked from is named for 0.107.0: a tree that was re-synced under the old folder name would ' +
        'have every version below read from the wrong release');

    assert.ok(declared.size > 0,
        'the union of ' + ROOT_MANIFEST + ' + ' + SHIPPED_MANIFESTS.join(' + ') + ' declares no runtime ' +
        'dependency at all, which cannot be true of a bundle this size - the manifests were read wrong ' +
        'or the tree is not the one this build was made from');
});

test('every runtime dependency of the shipped bundle is in the list, and nothing is invented', async () => {
    const data = await meta();
    const listed = Array.isArray(data.components) ? data.components : null;
    assert.ok(listed, 'APP_META.components must be an array: it is the list the page renders');

    const { entries } = expectedComponents();
    const have = new Set(listed.map((each) => each?.name));

    const missing = [...entries.keys()].filter((name) => !have.has(name));
    assert.deepEqual(missing, [],
        missing.length + ' runtime dependenc(ies) of the shipped bundle are not in `APP_META.components`, ' +
        'so the page omits ' + missing.length + ' of the ' + entries.size + ' packages its own code ' +
        'carries: ' + missing.join(', '));

    const invented = [...have].filter((name) => !entries.has(name));
    assert.deepEqual(invented, [],
        invented.length + ' entr(ies) name a package no shipped manifest declares: ' + invented.join(', ') +
        '. A component list that credits packages the bundle does not carry is as wrong as one that ' +
        'drops packages it does - both are a false statement about a licence');

    assert.equal(listed.length, entries.size,
        'the page lists ' + listed.length + ' component(s) and the shipped manifests declare ' +
        entries.size + ' runtime dependenc(ies). With nothing missing and nothing invented the two ' +
        'counts have to be the same number, so a duplicate entry is the only thing left that can make ' +
        'them differ');
});

test('each component carries the name, the version and the licence the upstream manifest gives it', async () => {
    const data = await meta();
    const { entries } = expectedComponents();
    const byName = new Map(data.components.map((each) => [each?.name, each]));

    const faults = [];
    for (const [name, want] of entries) {
        const got = byName.get(name);
        if (!got) {
            continue; // named as missing by the test above; one red per defect, not two
        }

        if (typeof got.name !== 'string' || got.name.trim() === '') {
            faults.push(name + ': no name');
            continue;
        }
        if (typeof got.version !== 'string' || got.version.trim() === '') {
            faults.push(name + ': listed without a version, which is not a component record');
            continue;
        }
        if (typeof got.licence !== 'string') {
            faults.push(name + ': listed without a licence field');
            continue;
        }
        const licence = got.licence.trim();
        if (NOT_A_LICENCE.has(licence.toLowerCase())) {
            faults.push(name + ': the licence "' + got.licence + '" is a placeholder, not a licence');
            continue;
        }
        if (WORKSPACE_SPEC.test(got.version) || got.version.includes('workspace')) {
            faults.push(name + ': the version is the manifest\'s `' + got.version + '` literal; the page ' +
                'has to print the version the in-repo package actually is');
            continue;
        }
        if (licence === got.version) {
            faults.push(name + ': the licence column holds the version again ("' + licence + '")');
            continue;
        }

        if (want.version !== null && got.version !== want.version) {
            faults.push(name + ': the page says version ' + got.version + ' and ' +
                (want.manifest ? 'the in-repo package ' + want.manifest.name + ' declares ' + want.version
                    : 'the upstream manifest pins ' + want.version) + ' (' + want.from.join(', ') + ')');
            continue;
        }

        // Only the in-repo packages have a licence this repository can derive from a manifest: their
        // own `license` field, or - when they declare none - the project licence the root manifest
        // declares. An npm package's licence lives in its installed `package.json`, which is the
        // engineer's case, so here it only has to be a licence rather than an empty column.
        if (want.licence !== null && licence !== want.licence) {
            faults.push(name + ': the page says licence "' + licence + '" and the upstream tree says "' +
                want.licence + '" (' + (want.manifest.license
                    ? 'its own `license` field'
                    : 'no `license` field of its own, so the root manifest\'s project licence') + ')');
        }
    }

    assert.deepEqual(faults, [],
        faults.length + ' of the ' + entries.size + ' component entr(ies) do not carry the three fields ' +
        'the page has to print, or carry values the upstream tree contradicts');
});

test('no package is listed twice', async () => {
    const data = await meta();
    const names = data.components.map((each) => each?.name);
    const seen = new Set();
    const repeated = [];
    for (const name of names) {
        if (seen.has(name)) {
            repeated.push(name);
        }
        seen.add(name);
    }
    assert.deepEqual(repeated, [], 'the list names ' + repeated.length + ' package(s) more than once: ' +
        repeated.join(', ') + '. A doubled line is a line the reader cannot trust the rest of');
});

test('the list opens with the project this build is made of: Trilium, the upstream version, AGPL-3.0',
    async () => {
        const data = await meta();
        const { root } = declaredRuntimeDependencies();
        const upstream = data.upstream;

        assert.ok(upstream && typeof upstream === 'object',
            'APP_META.upstream must say which project this build is a modified build of, and at which ' +
            'version: a reader has to be able to find the code their licence entitles them to');
        assert.equal(upstream.name, 'Trilium', 'the project is named on the page as `Trilium`');
        assert.equal(upstream.version, root.version,
            'the page says the build is made of version ' + upstream.version + ' and the upstream tree ' +
            'declares ' + root.version + '. A page that names the wrong version of the code it is made of ' +
            'is the first thing a reviewer checks against the listing');

        assert.ok(existsSync(upstreamRoot), 'the upstream tree is missing: ' + upstreamRoot);
        assert.equal(upstreamRoot.split(/[\\/]/).pop(), 'Trilium-' + root.version,
            'the upstream tree is unpacked from a folder named for the release it holds; a tree whose ' +
            'folder and manifest disagree is a half-finished re-sync, and every version read from it is ' +
            'from the wrong release');

        assert.ok(AGPL_3.includes(upstream.licence),
            'the project licence is printed as "' + upstream.licence + '"; the two identifiers this ' +
            'build may use are ' + AGPL_3.join(' or ') + ' (ADR 0016 - the SPDX string, not a bare "AGPL")');
    });
