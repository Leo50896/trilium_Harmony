// QA case T-04b/01 - task T-04, DoD 1 ("SW 控制着页面" / "the page's Service Worker controls it").
//
// Traceability: T-04 DoD item 1.
//
// What it proves: the worker the page registers is served from the ORIGIN ROOT under exactly the
// name the page asks for, it is registered exactly once, and the entry document reaches every asset
// through a relative path - which is what `scope: "/"` stands on.
//
// Why all three and not just "the file exists". A worker's default scope ceiling is its own
// directory, so each of the three fails alone and silently: `sw.js` one directory deeper makes the
// registration throw a `SecurityError` that only the console shows; a second registration replaces
// the first worker for the same scope; one absolute (`src="/x"`, `href="/x"`) or one `../` reference
// moves the document base, and `./sw.js` then resolves somewhere the worker does not live. In all
// three cases the page still renders and every image and font under `/api/...` breaks, which is the
// failure mode ADR 0009 exists to prevent.
//
// The packed tree under `entry/src/main/resources/rawfile/standalone/` is build output
// (`node compatibility/build/build-standalone.mjs`); this case FAILS with the path it tried when it
// is absent, never skips: a skipped presence check is green while proving nothing.
//
// Point QA_SUBJECT_ROOT at a copy of the repository (the few files this case reads, named one by
// one) to watch it fail: the copy is the only place a red is allowed to exist. Never edit the
// repository to make a case go red.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, '..', '..');
/** The subject tree: this repository, or a copy of it handed in by QA_SUBJECT_ROOT. */
const subjectRoot = process.env.QA_SUBJECT_ROOT ? resolve(process.env.QA_SUBJECT_ROOT) : repoRoot;

const distDir = join(subjectRoot, 'entry', 'src', 'main', 'resources', 'rawfile', 'standalone');
const swPath = join(distDir, 'sw.js');
const indexPath = join(distDir, 'index.html');
const srcDir = join(distDir, 'src');

/**
 * Nothing under the packed tree is skipped, and that is a decision rather than an oversight.
 *
 * The tree carries a vendored `node_modules/` (234 files, 13 MB) and a `pdfjs/` subtree, so the walk
 * costs a second or two - and both are read anyway, because "no second worker anywhere the page can
 * reach" is worth more than the second. A vendored `sw.js` would be dead weight at best and, at
 * worst, a worker somebody registered later; a registration inside a vendored library is the same
 * hazard.
 */
function mustRead(path, what) {
    assert.ok(existsSync(path),
        what + ' is missing: ' + path + ' (build it with '
        + '`node compatibility/build/build-standalone.mjs`, then reload this case)');
    const text = readFileSync(path, 'utf8');
    assert.ok(text.length > 0, what + ' is 0 bytes: ' + path);
    return text;
}

/** Every regular file under `root`, at any depth. */
function walkFiles(root) {
    const out = [];
    if (!existsSync(root)) {
        return out;
    }
    const walk = (dir) => {
        for (const entry of readdirSync(dir, { withFileTypes: true })) {
            const full = join(dir, entry.name);
            if (entry.isDirectory()) {
                walk(full);
            } else if (entry.isFile()) {
                out.push(full);
            }
        }
    };
    walk(root);
    return out;
}

// ---------------------------------------------------------------------------
// The worker sits at the origin root and carries a body
// ---------------------------------------------------------------------------

test('T-04 DoD 1: sw.js is served from the origin root, as a real worker script', () => {
    assert.ok(existsSync(swPath),
        'the packed tree has no sw.js at the origin root: ' + swPath + '. The page registers '
        + '"./sw.js" with scope "/", and a worker\'s default scope ceiling is its own directory - one '
        + 'directory deeper and the registration is refused (ADR 0009), which leaves the page looking '
        + 'fine and every /api/... asset broken.');

    const stat = statSync(swPath);
    assert.equal(stat.isFile(), true, swPath + ' exists but is not a regular file');
    assert.ok(stat.size > 200,
        swPath + ' is only ' + stat.size + ' byte(s). A worker script with an empty body registers and '
        + 'then answers nothing: channel A would still fall through to the host.');

    const sw = readFileSync(swPath, 'utf8');
    // A registration that succeeds but installs no handler is the quiet version of "no worker":
    // `addEventListener('install', ...)` is what `clients.claim()` runs inside.
    assert.match(sw, /addEventListener\s*\(\s*[`'"]install[`'"]/,
        'sw.js carries no install handler: ' + sw.slice(0, 120) + '...');
    assert.match(sw, /clients\s*\.\s*claim\s*\(/,
        'sw.js never calls clients.claim(), so it activates without taking the page over');
});

test('T-04 DoD 1: no second copy of the worker sits anywhere the page could reach', () => {
    const nested = walkFiles(distDir)
        .filter((file) => file !== swPath)
        .filter((file) => file.replace(/\\/g, '/').endsWith('/sw.js'));

    assert.deepEqual(nested, [],
        'a second sw.js was packed inside the served tree: ' + nested.join(', ') + '. It can never '
        + 'claim the page (the page asks for "./sw.js", which is the root one), so it is either dead '
        + 'weight or evidence that the build started packing the tree at two depths.');
});

// ---------------------------------------------------------------------------
// Exactly one registration, asking for exactly ./sw.js with scope "/"
// ---------------------------------------------------------------------------

/** The specifier and scope of one `serviceWorker.register('<script>', { scope: '<scope>' })`. */
function registrationShape(text) {
    const pattern = /serviceWorker\s*\.\s*register\s*\(\s*([`'"])([^`'"]*)\1\s*,\s*\{([^}]*)\}/g;
    const found = [];
    for (const match of text.matchAll(pattern)) {
        const options = match[3];
        const scope = /scope\s*:\s*([`'"])([^`'"]*)\1/.exec(options);
        found.push({ script: match[2], scope: scope ? scope[2] : null, options: options.trim() });
    }
    return found;
}

test('T-04 DoD 1: the bundle registers the worker exactly once, as "./sw.js" with scope "/"', () => {
    assert.ok(existsSync(srcDir), 'the packed bundle has no src/ directory: ' + srcDir);

    const callSites = [];
    const shapes = [];
    let scanned = 0;
    for (const file of walkFiles(distDir)) {
        if (!/\.(js|html)$/.test(file)) {
            continue;
        }
        // `index.html` is included on purpose: a second registration written inline in the entry
        // document is exactly as real as one in a chunk.
        scanned++;
        const text = readFileSync(file, 'utf8');
        const calls = text.match(/serviceWorker\s*\.\s*register\s*\(/g);
        if (calls) {
            callSites.push({ file, count: calls.length });
        }
        for (const shape of registrationShape(text)) {
            shapes.push({ file, ...shape });
        }
    }

    assert.ok(scanned >= 2, 'the scan read ' + scanned + ' script(s); it was meant to read the entry '
        + 'document and the bundle beside it');
    assert.equal(callSites.length, 1,
        'expected exactly one service worker registration in the packed tree, found ' + callSites.length
        + ': ' + JSON.stringify(callSites) + '. Two registrations for one scope replace each other, '
        + 'and which one wins depends on load order.');

    // The registration must be in a chunk of the bundle, not inline in the entry document and not
    // somewhere the build put it by accident.
    assert.ok(callSites[0].file.startsWith(srcDir),
        'the registration was found in ' + callSites[0].file + ', which is not a chunk under the '
        + 'bundle\'s src/ directory. The page registration belongs to the app bundle, where the '
        + 'injection and the build both know about it.');

    assert.equal(shapes.length, 1,
        'the registration was found but not in the shape this case can read (script + { scope }): '
        + JSON.stringify(shapes) + '. If the call was rewritten, the two assertions below have nothing '
        + 'to check, so this is a failure and not a skip.');

    const [shape] = shapes;
    assert.equal(shape.script, './sw.js',
        'the worker must be asked for as "./sw.js" - relative to a document at the origin root. '
        + 'Any other specifier resolves outside the root and caps the scope there: ' + shape.script);

    assert.equal(shape.scope, '/',
        'the registration must ask for scope "/". A narrower scope means the worker only answers '
        + '/api/... for subresources that happen to fall under it, and the rest reaches the host, '
        + 'which answers 404 (contract §Rules 8): ' + shape.options);
});

// ---------------------------------------------------------------------------
// The entry document keeps the base at the origin root
// ---------------------------------------------------------------------------

test('T-04 DoD 1: the entry document references nothing absolutely, upward, or by sub-directory', () => {
    const html = mustRead(indexPath, 'the entry document');

    const references = [];
    for (const match of html.matchAll(/(?:src|href)\s*=\s*(["'])([^"']*)\1/g)) {
        references.push(match[2]);
    }
    assert.ok(references.length > 0,
        'the entry document references no script, stylesheet or manifest at all: ' + indexPath);

    const offenders = [];
    for (const reference of references) {
        if (reference.startsWith('/')) {
            offenders.push(reference + ' (absolute: the document base stops being the origin root)');
        } else if (reference.startsWith('../')) {
            offenders.push(reference + ' (upward: resolves outside the served tree)');
        } else if (reference.startsWith('standalone/')) {
            offenders.push(reference + ' (names the dist directory: the document would be served from '
                + 'the root but fetch from a second level)');
        } else if (reference.includes('://')) {
            offenders.push(reference + ' (absolute origin: breaks the moment the loopback port changes)');
        }
    }

    assert.deepEqual(offenders, [],
        'these references move the base off the origin root, so "./sw.js" no longer resolves to '
        + '/sw.js and scope "/" fails: ' + offenders.join('; '));
});
