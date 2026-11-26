// QA case T-04b/02 - task T-04, DoD 3 ("/api/fonts 无 404" / "no 404 on /api/fonts") and DoD 4
// ("无 [HTTP] sw-missing" / "no [HTTP] sw-missing"), from the side where the decision is made.
//
// Traceability: T-04 DoD items 3 and 4.
//
// What it proves: whatever the page sends under `/api/...`, the host's mapping turns it into a 404
// that streams no file and never into the page entry; the candidate rawfile it probes lives under
// `standalone/api...`, so the request is refused for being absent rather than for being owned; the
// worker the page registers claims `/api/`; and the worker script itself is served `no-cache` from
// the root. That is the whole of "channel A does not reach the host" that can be decided without a
// device: if any of it drifts, `/api/fonts` answers 404, the code note is rendered in a monospace
// fallback, and the screen says nothing about it.
//
// `isChannelAPath` is the host's only `/api` knowledge, and it is what the `[HTTP] sw-missing` line
// is counted by (T-04 DoD 4's hilog half). Both halves are pinned here so the count in hilog keeps
// meaning what the evidence file says it means.
//
// Point QA_SUBJECT_ROOT at a copy of the repository to watch this case fail on a broken copy.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, '..', '..');
/** The subject tree: this repository, or a copy of it handed in by QA_SUBJECT_ROOT. */
const subjectRoot = process.env.QA_SUBJECT_ROOT ? resolve(process.env.QA_SUBJECT_ROOT) : repoRoot;

const servePlanPath = join(subjectRoot, 'entry', 'src', 'main', 'ets', 'core', 'serve-plan.ts');
const distDir = join(subjectRoot, 'entry', 'src', 'main', 'resources', 'rawfile', 'standalone');
const swPath = join(distDir, 'sw.js');

/** Loads the pure mapping module by path, so a missing file fails with a sentence, not a stack. */
async function loadServePlan() {
    assert.ok(existsSync(servePlanPath), 'the serve mapping module is missing: ' + servePlanPath);
    return await import(pathToFileURL(servePlanPath).href);
}

/** The option set the running product passes (`AssetHttpServer.respond`). */
function productMapping(filesPresent = false) {
    const probed = [];
    return {
        probed,
        options: {
            standalone: true,
            probeServed: false,
            exists: (rawfilePath) => {
                probed.push(rawfilePath);
                return filesPresent;
            }
        }
    };
}

/**
 * Every request a page under `/api/...` can actually produce.
 *
 * The last entry is not invented: the upstream font stylesheet is loaded through a relative
 * specifier, and the browser sends the target of a `<link>` exactly as the page wrote it, so a
 * target may arrive without a leading slash (upstream `font.ts`).
 */
const CHANNEL_A_TARGETS = [
    '/api',
    '/api/',
    '/api/fonts',
    '/api/fonts?v=1',
    '/api/notes/abc123/attachments/image.png',
    '/api/image/xyz?type=png',
    'http://127.0.0.1:19281/api/fonts',
    'api/fonts'
];

// ---------------------------------------------------------------------------
// DoD 3 - an /api request is refused, and refused as "absent", never as a file
// ---------------------------------------------------------------------------

test('T-04 DoD 3: every /api target is planned as 404 with no file to stream', async () => {
    const { planServe } = await loadServePlan();

    for (const target of CHANNEL_A_TARGETS) {
        const { options } = productMapping();
        const plan = planServe(target, 'GET', options);

        assert.equal(plan.status, 404,
            target + ' answered ' + plan.status + '. The host answers channel A with nothing at all '
            + '(contract §Rules 8): a 200 here means a file in the bundle is shadowing the worker, '
            + 'and the worker never sees the request.');
        assert.equal(plan.rawfilePath, '',
            target + ' names a rawfile to stream (' + plan.rawfilePath + '). Nothing under the dist '
            + 'tree may ever answer channel A.');
        assert.ok(plan.body.startsWith('not found: /api'),
            target + ': the 404 body must name the request path, because the "not found: ..." string '
            + 'and the [HTTP] sw-missing line beside it are the only two traces a user\'s broken '
            + 'images leave: ' + plan.body);
    }
});

test('T-04 DoD 3: the candidate the host probes for an /api target is standalone/api...', async () => {
    const { planServe } = await loadServePlan();

    for (const target of CHANNEL_A_TARGETS) {
        const { options, probed } = productMapping();
        planServe(target, 'GET', options);

        assert.equal(probed.length, 1,
            target + ' was probed as ' + probed.length + ' candidate(s). One path, one read attempt: '
            + JSON.stringify(probed));
        assert.ok(probed[0].startsWith('standalone/api'),
            target + ' was mapped to ' + probed[0] + ', which is not under the dist tree\'s own api/ '
            + 'area. The request must be looked for where it would live if the bundle shipped it - '
            + 'not somewhere else, where "absent" would mean nothing.');
        assert.notEqual(probed[0], 'standalone/index.html',
            target + ' was probed as the page entry, i.e. it would have been answered with the app '
            + 'shell and a 200: a broken image whose only symptom is a blank frame.');
    }
});

test('T-04 DoD 3: the page-entry fallback never answers an /api path', async () => {
    const { planServe } = await loadServePlan();

    // The packed tree as it really is: the entry document exists and nothing else does. An `exists`
    // that says yes to everything would answer 200 for any path and prove nothing.
    const packedTree = {
        standalone: true,
        probeServed: false,
        exists: (path) => path === 'standalone/index.html'
    };

    for (const target of ['/api', '/api/fonts']) {
        const plan = planServe(target, 'GET', packedTree);
        assert.notEqual(plan.rawfilePath, 'standalone/index.html',
            target + ' was answered with the page entry');
        assert.equal(plan.status, 404,
            target + ' answered ' + plan.status + ' although the tree holds no such file');
    }

    // The same option set DOES answer the entry, so the two assertions above are not simply "nothing
    // is ever served" - they are about the fallback specifically.
    const entry = planServe('/', 'GET', packedTree);
    assert.equal(entry.status, 200, '/ must still reach the entry document');
    assert.equal(entry.rawfilePath, 'standalone/index.html');
});

test('T-04 DoD 3: only the /api and /api/ prefixes are channel A', async () => {
    const { isChannelAPath } = await loadServePlan();

    for (const target of ['/api', '/api/', '/api/fonts', '/api/fonts?v=1',
        'http://127.0.0.1:19281/api/fonts', 'api/fonts']) {
        assert.equal(isChannelAPath(target), true,
            target + ' is channel A; a 404 for it must be named in hilog or the real cause is invisible');
    }
    for (const target of ['/apiary', '/v1/api/fonts', '/share/api/x', '/API/fonts', '/ap', '/',
        '/assets/api/fonts']) {
        assert.equal(isChannelAPath(target), false,
            target + ' is not channel A. Counting it would bury the one line that names the real '
            + 'cause under false ones.');
    }
});

test('T-04 DoD 3: the packed tree ships no api/ subtree, so nothing can shadow the worker', () => {
    const apiDir = join(distDir, 'api');
    assert.equal(existsSync(apiDir), false,
        'the bundle now ships an api/ subtree (' + apiDir + '). Every unprefixed path maps into '
        + 'standalone/**, so such a file would be served with a 200 and the worker would never see '
        + 'that request.');
});

// ---------------------------------------------------------------------------
// DoD 4 - the worker script is served, from the root, and never cached
// ---------------------------------------------------------------------------

test('T-04 DoD 4: /sw.js is served from the dist root as a script and answered no-cache', async () => {
    const { planServe } = await loadServePlan();

    assert.ok(existsSync(swPath), 'the packed tree has no sw.js: ' + swPath);
    assert.ok(readFileSync(swPath, 'utf8').length > 200, 'the packed sw.js is (nearly) empty: ' + swPath);

    const plan = planServe('/sw.js', 'GET',
        { standalone: true, probeServed: false, exists: (path) => path === 'standalone/sw.js' });
    assert.equal(plan.status, 200, '/sw.js must be served; without it the registration has no script');
    assert.equal(plan.rawfilePath, 'standalone/sw.js', '/sw.js must map into the dist tree unchanged');
    assert.equal(plan.mimeType, 'text/javascript; charset=utf-8',
        'a worker script served with another MIME type is refused by the engine: ' + plan.mimeType);
    assert.equal(plan.cacheControl, 'no-cache',
        'the worker must never be cached. A stale sw.js keeps answering after the bundle changed, '
        + 'and nothing on screen says so (ADR 0009 obligation 2).');

    const entry = planServe('/index.html?mobile', 'GET',
        { standalone: true, probeServed: false, exists: (path) => path.endsWith('index.html') });
    assert.equal(entry.cacheControl, 'no-cache', 'the entry document must not be cached either');

    const hashed = planServe('/assets/main-abc123.js', 'GET',
        { standalone: true, probeServed: false, exists: (path) => path.endsWith('main-abc123.js') });
    assert.equal(hashed.cacheControl, 'max-age=31536000, immutable',
        'content-hashed assets stay cacheable; only the boot files are no-cache: ' + hashed.cacheControl);
});

test('T-04 DoD 4: the worker claims /api/ - the prefix table is still upstream\'s', () => {
    const sw = readFileSync(swPath, 'utf8');

    for (const prefix of ['/bootstrap', '/api/', '/sync/', '/search/', '/custom/']) {
        assert.ok(sw.includes('`' + prefix + '`') || sw.includes('"' + prefix + '"')
            || sw.includes("'" + prefix + "'"),
            'the packed worker no longer claims ' + prefix + '. Every request under it would then be '
            + 'passed through to the host, which answers 404 (contract §Rules 8) - and a table row '
            + 'dropped by accident breaks one kind of asset only, which looks like a rendering bug.');
    }
    assert.ok(sw.includes('/share/assets/'),
        'the packed worker lost its /share/assets/ exclusion: those are files the bundle ships, and '
        + 'the worker must pass them through to the host instead of answering them itself.');
});

test('T-04 DoD 4: the worker file is the only place an /api file could come from', () => {
    // Cheap structural check beside the planning ones: the dist tree has no directory named `api`
    // at any depth. A nested one would be unreachable anyway (`/api` maps to `standalone/api`), but
    // its presence would mean the build is packing something the host must not serve.
    const offenders = [];
    const walk = (dir, depth) => {
        if (depth > 3 || !existsSync(dir)) {
            return;
        }
        for (const entry of readdirSync(dir, { withFileTypes: true })) {
            if (entry.isDirectory()) {
                if (entry.name === 'api') {
                    offenders.push(join(dir, entry.name));
                }
                if (entry.name !== 'node_modules') {
                    walk(join(dir, entry.name), depth + 1);
                }
            }
        }
    };
    walk(distDir, 0);
    assert.deepEqual(offenders, [], 'the packed tree holds an api/ directory: ' + offenders.join(', '));
});
