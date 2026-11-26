// Unit case T-51 - the sync-state UI T-30 drew beside the quick search is gone, and the search box
// is upstream's own row again (`compatibility/overlay/standalone/70-sync-status.js` and
// `71-sync-status.css`, both deleted by this task).
// Traceability: T-51's own DoD items in docs/tasks/tasks.md (v69), and the user's screenshot of
//   2026-11-19 that red-boxed the green check mark at the right end of the search field.
//
// What was there, and what this case proves is no longer:
//
//   * the 44px `#tn-sync-chip` in a `#tn-sync-host` at the end of the quick-search row - the check
//     mark in the screenshot (ok / unknown / testing);
//   * the two single-line `#tn-sync-row` / `#tn-sync-row-note` surfaces - one per screen, while a
//     sync runs or fails;
//   * the `#tn-sync-status` panel those three opened, with the last-sync time and the retry.
//
// Every one of those is invisible on a device when it is gone for a reason nobody wrote down: a
// stylesheet left behind is a rule matching nothing, a glue script left behind mounts its surfaces
// into a row that no longer has room for them, and an `index.html` that still asks for both is a
// page that runs the deleted code. So each of the three places is checked separately: the overlay
// sources, the list the build turns into tags, and the packed page and overlay directory that
// actually ship in the HAP.
//
// The two source-level scans are what make "the search box is restored" more than "the file is
// gone": after this task no overlay file at all names `.quick-search`, and none names a `tn-sync-*`
// id. The quick-search row is therefore the upstream one - input and magnifier, nothing added - and
// no rule of ours can give it a second slot.
//
// DoD 3 - "sync itself is not affected" - has a source half, and it lives here too. The file this
// task deletes was not only UI: it also published `window.__tnSyncHost`, the origin the host reads
// once per launch to seed the native transport's allowlist (T-25), and it watched the setup wizard's
// own field so a first run could be reached at all (T-12). Both moved to `72-sync-destination.js`
// unchanged, and the two cases at the bottom run them against a stand-in page: the option's origin
// really does land on `window.__tnSyncHost`, and a typed address really does land on it before the
// wizard posts. What protects "sync still works" on the phone, though, is the device run in
// docs/evidence/M5/T-51-search-restored.md - a page that publishes correctly can still be refused by
// the host, and only the `[SYNC-HOST]` lines of a real sync say which happened.
//
// What this case cannot prove, and does not claim: no browser runs here. That the check mark is
// really off the screen, that the two status rows are absent on both screens, that the panel cannot
// be opened and that the row heights did not move are device facts - T-51's device DoD item, recorded
// in that same evidence file.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { overlayTags } from '../../compatibility/build/inject.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, '..', '..');

/** Where our own CSS and glue live, and where the build copies them for the HAP. */
const OVERLAY_DIR = join(repoRoot, 'compatibility', 'overlay', 'standalone');
const PACKED_DIR = join(repoRoot, 'entry', 'src', 'main', 'resources', 'rawfile', 'standalone');
const PACKED_OVERLAY_DIR = join(PACKED_DIR, 'overlay');
const PACKED_INDEX = join(PACKED_DIR, 'index.html');

/** The pair T-30's UI was, and the only files this task deletes. */
const SYNC_JS = '70-sync-status.js';
const SYNC_CSS = '71-sync-status.css';

/**
 * Where the half of `70-sync-status.js` that was never UI went (T-51, the PM's answer to Q-45): the
 * page still has to report the sync server's origin to the host, and that report is what T-25's
 * allowlist, T-12's first-run wizard and T-49's server switch all read.
 */
const DESTINATION_JS = '72-sync-destination.js';

/**
 * Every id and class of the UI that was removed. The dotted forms are what a script would query or
 * mount and what a stylesheet would style; the bare `tn-sync-` prefix is caught by the same test
 * because a hit at `tn-sync-` plus any word is still a piece of the deleted UI.
 */
const SYNC_SURFACE = /tn-sync-(?:chip|host|row|row-note|status)/;

/** The row the check mark was mounted into - upstream's own, and nothing of ours may touch it. */
const SEARCH_ROW = /quick-search/;

/** The list the build turns into `<link>`/`<script>` tags: `overlayTags` is the real one. */
function injectedTags() {
    assert.ok(existsSync(OVERLAY_DIR), 'the overlay directory is missing: ' + OVERLAY_DIR);
    return overlayTags(readdirSync(OVERLAY_DIR));
}

/** The file names of one directory, or `[]` when it is not there yet. */
function names(dir) {
    return existsSync(dir) ? readdirSync(dir, { withFileTypes: true }).filter((e) => e.isFile()).map((e) => e.name) : [];
}

/** Every `*.js` and `*.css` of a directory with its text; `label` says which directory a hit came from. */
function readOverlayFiles(dir, label) {
    return names(dir)
        .filter((name) => name.endsWith('.js') || name.endsWith('.css'))
        .map((name) => ({ where: label + '/' + name, text: readFileSync(join(dir, name), 'utf8') }));
}

const MISSING_BUNDLE = (path) => [
    'no built bundle to check: ' + path + ' does not exist.',
    'Run `node compatibility/build/build-standalone.mjs`, which packs the overlay into',
    'entry/src/main/resources/rawfile/standalone/. This case fails on purpose instead of skipping -',
    'a skipped check reports green while proving nothing.'
].join(' ');

/** A log the two publisher cases can run through without printing during `run-all`. */
const SILENT_LOG = { info() {} };

/**
 * A stand-in product page: the publisher asks it for `glob.baseApiUrl`, its own `location.origin`,
 * `document.baseURI` and one `fetch` of `/api/options`. Nothing else of a page is needed, which is
 * also why the two cases below can run them under Node at all.
 */
function fakePage({ origin = 'http://127.0.0.1:19281', options = {} } = {}) {
    const document = { baseURI: origin + '/index.html?mobile' };
    const win = {
        glob: { baseApiUrl: '/api/', dbInitialized: true },
        location: { origin },
        document,
        requested: [],
        async fetch(url) {
            win.requested.push(String(url));
            return { ok: true, async json() { return options; } };
        }
    };
    return win;
}

/** A stand-in wizard page: an input holding `text`, and the four listeners the watcher installs. */
function fakeWizardPage(text) {
    const listeners = new Map();
    const document = {
        baseURI: 'http://127.0.0.1:19281/index.html?mobile',
        addEventListener(type, handler) {
            listeners.set(type, handler);
        },
        querySelectorAll() {
            return [{ value: text, type: 'text' }];
        }
    };
    const win = {
        glob: { baseApiUrl: '/api/', dbInitialized: true },
        location: { origin: 'http://127.0.0.1:19281' },
        document,
        listeners
    };
    return win;
}

/** The overlay module as Node sees it - the same file the build injects into the packed page. */
async function loadOverlayModule(name) {
    const path = join(OVERLAY_DIR, name);
    assert.ok(existsSync(path), 'the overlay file is missing: ' + path);
    return import(pathToFileURL(path).href);
}

// ---------------------------------------------------------------------------
// DoD 2 - the two files are deleted (source level)
// ---------------------------------------------------------------------------

test('DoD 2: the two sync-status overlay files are deleted', () => {
    assert.equal(existsSync(join(OVERLAY_DIR, SYNC_JS)), false,
        'compatibility/overlay/standalone/' + SYNC_JS + ' still exists; it is the whole implementation of ' +
        'the check mark, the two status rows and the panel the user asked to remove');
    assert.equal(existsSync(join(OVERLAY_DIR, SYNC_CSS)), false,
        'compatibility/overlay/standalone/' + SYNC_CSS + ' still exists; its rules style nothing once the ' +
        'surfaces above are gone, and an injected stylesheet that matches no element is the leftover ' +
        'this task exists to take out');

    // The rest of the load order stays: this task removes two files, not the overlay.
    const remaining = names(OVERLAY_DIR);
    assert.ok(remaining.some((name) => name.endsWith('.js')),
        'the overlay directory holds no script at all; the deletion took the whole load order with it');
    assert.ok(remaining.some((name) => name.endsWith('.css')),
        'the overlay directory holds no stylesheet at all; the deletion took the whole load order with it');
});

// ---------------------------------------------------------------------------
// DoD 2 - the build no longer injects them
// ---------------------------------------------------------------------------

test('DoD 2: the build\'s injection list names neither file, and still names every remaining one', () => {
    const tags = injectedTags();
    const references = tags.map((tag) => tag.attrs.href ?? tag.attrs.src);

    for (const name of [SYNC_JS, SYNC_CSS]) {
        assert.equal(references.includes('overlay/' + name), false,
            'overlayTags() still turns ' + name + ' into a tag; the build injects this list verbatim, so ' +
            'the packed page would keep requesting the deleted file');
    }

    // An empty list would pass the loop above while proving nothing: every file on disk has to be
    // injected exactly once, which is also what the build itself verifies before it packs.
    const expected = names(OVERLAY_DIR)
        .filter((name) => name.endsWith('.css') || /^\d+-[^/]*\.js$/.test(name))
        .map((name) => 'overlay/' + name);
    assert.deepEqual([...references].sort(), expected.sort(),
        'the injected list and the overlay directory disagree; a file on disk with no tag never runs, ' +
        'and a tag with no file 404s silently');
});

// ---------------------------------------------------------------------------
// DoD 2 - the page that ships carries no tag for them
// ---------------------------------------------------------------------------

test('DoD 2: the built index.html injects no tag for the deleted pair', () => {
    assert.ok(existsSync(PACKED_INDEX), MISSING_BUNDLE(PACKED_INDEX));
    const html = readFileSync(PACKED_INDEX, 'utf8');

    for (const name of [SYNC_JS, SYNC_CSS]) {
        assert.equal(html.includes(name), false,
            'the built index.html still references ' + name + '; the overlay is injected by file name, so a ' +
            'stale tag means the delete did not reach the packed page (rebuild it)');
    }

    // And it is still a page with overlays on it - a page that lost every tag would pass above.
    const injected = html.match(/(?:src|href)="overlay\//g) ?? [];
    assert.ok(injected.length > 0,
        'the built index.html injects no overlay file at all; the check above would pass vacuously');
});

// ---------------------------------------------------------------------------
// DoD 3 - the non-UI half moved here, and the build injects it
// ---------------------------------------------------------------------------

test('DoD 3: the page-side sync destination lives on in ' + DESTINATION_JS + ', and the build injects it', () => {
    const path = join(OVERLAY_DIR, DESTINATION_JS);
    assert.ok(existsSync(path),
        'compatibility/overlay/standalone/' + DESTINATION_JS + ' is missing; the host reads the sync ' +
        'server\'s origin off the page (`window.__tnSyncHost`), and this is the file that publishes it');

    const references = injectedTags().map((tag) => tag.attrs.href ?? tag.attrs.src);
    assert.ok(references.includes('overlay/' + DESTINATION_JS),
        'the build does not inject ' + DESTINATION_JS + '; a publisher the page never loads publishes nothing');

    // A module nobody calls is the same silence with a better file name: both start-up calls have to
    // be in it, behind the guard that keeps Node quiet.
    const source = readFileSync(path, 'utf8');
    assert.match(source, /whenAppReady\(window, \(\) => \{[\s\S]*?reportSyncDestination\(\)/,
        DESTINATION_JS + ' no longer calls reportSyncDestination() at start-up, so the option is never ' +
        'read and the host has no origin to seed its allowlist with (T-25)');
    assert.match(source, /^\s*watchSetupDestination\(\);/m,
        DESTINATION_JS + ' no longer calls watchSetupDestination(), so a first run cannot publish the ' +
        'address the user types before the wizard posts it (T-12)');
});

test('DoD 3: reportSyncDestination still parks the configured origin on window.__tnSyncHost', async () => {
    const module = await loadOverlayModule(DESTINATION_JS);
    assert.equal(typeof module.reportSyncDestination, 'function',
        DESTINATION_JS + ' does not export reportSyncDestination');

    // The option carries a path and a trailing slash; what is published is the ORIGIN, because a
    // destination is scheme, host and port and the option may carry credentials.
    const win = fakePage({ options: { effectiveSyncServerHost: 'https://notes.example.com/trilium/' } });
    const result = await module.reportSyncDestination({ window: win, document: win.document, log: SILENT_LOG });

    assert.deepEqual(result, { reported: true, origin: 'https://notes.example.com' });
    assert.equal(win.__tnSyncHost, 'https://notes.example.com',
        'the host reads window.__tnSyncHost; a value that never lands there leaves the allowlist holding ' +
        'the loopback page only, and every sync request answers E_HOST_NOT_ALLOWED');
    assert.deepEqual(win.requested, ['http://127.0.0.1:19281/api/options'],
        'the option must be read from this page\'s own origin and nowhere else');
});

test('DoD 3: watchSetupDestination still publishes the typed address before the wizard posts', async () => {
    const module = await loadOverlayModule(DESTINATION_JS);
    assert.equal(typeof module.watchSetupDestination, 'function',
        DESTINATION_JS + ' does not export watchSetupDestination');

    // A first run has no database and so no option yet: the wizard's own field is the only place the
    // address exists, and the wizard's first POST goes out before anything could read an option.
    const win = fakeWizardPage('notes.example.com');
    assert.equal(module.watchSetupDestination({ window: win, document: win.document, log: SILENT_LOG }), true,
        'the watcher refused to install on a page that can hold it');

    const onInput = win.listeners.get('input');
    assert.equal(typeof onInput, 'function', 'no input listener was installed on the wizard page');
    onInput({});
    assert.equal(win.__tnSyncHost, 'https://notes.example.com',
        'a typed `host[:port]` has to land on window.__tnSyncHost the way the app\'s own option accepts ' +
        'it (https assumed), or the wizard\'s first request is refused and a fresh install cannot sync');

    // A value that is not a destination publishes nothing: a search box holding words is not a server.
    const other = fakeWizardPage('hello');
    module.watchSetupDestination({ window: other, document: other.document, log: SILENT_LOG });
    other.listeners.get('input')({});
    assert.equal(other.__tnSyncHost, undefined,
        'text that is not an address was published as a destination');
});

// ---------------------------------------------------------------------------
// DoD 2 - the build packs no copy of them
// ---------------------------------------------------------------------------

test('DoD 2: the packed bundle ships neither file, and does ship the replacement', () => {
    assert.ok(existsSync(PACKED_OVERLAY_DIR), MISSING_BUNDLE(PACKED_OVERLAY_DIR));
    const packed = names(PACKED_OVERLAY_DIR);

    for (const name of [SYNC_JS, SYNC_CSS]) {
        assert.equal(packed.includes(name), false,
            'entry/src/main/resources/rawfile/standalone/overlay/ still holds ' + name + '; the pack step ' +
            'copies the overlay directory, so this is a stale dist (rebuild it)');
    }

    assert.ok(packed.includes(DESTINATION_JS),
        'the packed overlay does not hold ' + DESTINATION_JS + '; the packed page asks for it, so this is ' +
        'a stale dist (rebuild it)');
    assert.ok(packed.some((name) => name.endsWith('.js')),
        'the packed overlay directory holds no script at all; the copy step did not run');
});

// ---------------------------------------------------------------------------
// DoD 1 and 2 - nothing of ours mounts or styles a sync surface any more
// ---------------------------------------------------------------------------

test('DoD 2: no overlay file - source or packed - names a sync surface', () => {
    const files = [
        ...readOverlayFiles(OVERLAY_DIR, 'source'),
        ...readOverlayFiles(PACKED_OVERLAY_DIR, 'packed')
    ];
    assert.ok(files.length > 0, 'no overlay file to scan at all: ' + OVERLAY_DIR);

    const hits = files
        .filter((file) => SYNC_SURFACE.test(file.text))
        .map((file) => file.where);
    assert.deepEqual(hits, [],
        'these files still name a piece of the removed sync UI: ' + hits.join(', ') + '. The chip, the two ' +
        'status rows and the panel are not reachable from any page once their only mount and their only ' +
        'styles are gone');
});

// ---------------------------------------------------------------------------
// DoD 1 - the quick-search row is upstream's again
// ---------------------------------------------------------------------------

test('DoD 1: no overlay file touches the quick-search row', () => {
    const files = readOverlayFiles(OVERLAY_DIR, 'source');
    assert.ok(files.length > 0, 'no overlay file to scan at all: ' + OVERLAY_DIR);

    const hits = files.filter((file) => SEARCH_ROW.test(file.text)).map((file) => file.where);
    assert.deepEqual(hits, [],
        'these files still mention .quick-search: ' + hits.join(', ') + '. T-30 put its 44px slot inside that ' +
        'row; with this task the row is upstream\'s own - the input and the magnifier, nothing added, and no ' +
        'rule of ours that widens it, pads it or reserves a slot in it');
});
