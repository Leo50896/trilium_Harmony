// Task: T-39 - a fresh install runs the modern theme, so the first-run defaults overlay that turned
// upstream's `#theme = "next"` into `"auto"` is gone (CRD 0018, ADR 0013, reversing ADR 0004 v4).
// Traceability: CRD 0018 (user, 2026-11-19) + ADR 0013 (chosen option (b): delete the overlay and keep
//   upstream's factory default) + ADR 0004 v4 (the reversed decision) + T-39's DoD items in
//   docs/tasks/tasks.md v60.
//
// Why this shape: nothing in the application code changes here. Upstream already ships
// `createNotSyncedOption("theme", "next")` (packages/trilium-core/src/services/options_init.ts:71), and
// ADR 0004 v4's default was applied only by our own overlay script writing the option once per profile.
// So the behaviour this task changes lives in two places that both fail silently on the device:
//
//   1. the injected bundle - if `60-defaults.js` is still packed and still tagged in `index.html`, the
//      rewrite still runs and a fresh install still comes up on the legacy palette; and
//   2. the factory default itself - if anybody changed the default, or wrote it from another overlay,
//      the theme would move for reasons no test was watching.
//
// It proves:
//   1. `compatibility/overlay/standalone/60-defaults.js` no longer exists (source level);
//   2. the built `rawfile/standalone/index.html` carries no `<script>` for it, while still carrying the
//      overlays that remain - so the assertion cannot pass on an empty or unavailable page;
//   3. the build packs no copy of it into `rawfile/standalone/overlay/`, while still packing overlays;
//   4. upstream's factory default for `#theme` is still `"next"` and not `"auto"`;
//   5. no overlay script - source or packed - writes the `theme` option or carries the one-time rewrite
//      marker (`tn-theme-auto-applied`), so nothing turns `"next"` into `"auto"` any more; and
//   6. that last rule bites on the copies it exists for. A guard that only knew the old file's spelling
//      was the first draft of this case: `const OPTION = 'theme'; api.setOption(OPTION, 'auto')` and
//      `fetch(url, { method: 'PUT', body: JSON.stringify({ theme: 'auto' }) })` both passed it, and one
//      of them is exactly "the rewrite came back under another name". So the scan carries four
//      detectors - the marker, an option-channel write, a `theme` entry in a body, and a write verb
//      near the options endpoint - and the last case feeds it those two copies (as text and as real
//      files in a temporary directory) plus the one legitimate shape it must NOT flag: a plain
//      `GET` of `/api/options`, which `70-sync-status.js` really does.
//
// What this file cannot prove: that an install with no database starts on the modern theme and shows the
// note map's unset dots in grey (`--note-icon-background-color: #444444`). That is T-39's device DoD item,
// recorded in docs/evidence/M5/T-39-default-theme.md. A new install's own default is proven here and by
// the build, because the device in hand already stores `next-light` (not `auto`, which ADR 0013 assumed;
// see docs/evidence/M5/T-39-default-theme.md §3.1) and is not wiped.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, '..', '..');
const overlayDir = join(repoRoot, 'compatibility', 'overlay', 'standalone');
const defaultsName = '60-defaults.js';
const defaultsPath = join(overlayDir, defaultsName);

const rawfileDir = join(repoRoot, 'entry', 'src', 'main', 'resources', 'rawfile', 'standalone');
const indexPath = join(rawfileDir, 'index.html');
const packedOverlayDir = join(rawfileDir, 'overlay');

const upstreamJsonPath = join(repoRoot, 'compatibility', 'build', 'upstream.json');
const optionsInitRelPath = join('packages', 'trilium-core', 'src', 'services', 'options_init.ts');

/** The marker the deleted overlay left in `localStorage`; nothing may carry it any more. */
const REWRITE_MARKER = 'tn-theme-auto-applied';

/**
 * How close a write verb and the options endpoint must be to count as one request, in characters.
 *
 * 200 is wide enough for a `fetch(url, { method: 'PUT', body: ... })` written across a few lines, and
 * narrow enough to stay clear of the one overlay that legitimately has both tokens in one file:
 * `70-sync-status.js` `POST`s to `/api/sync/now` and `GET`s `/api/options`, and the nearest write verb
 * sits **2539** characters away from the nearest options endpoint (measured, not guessed).
 */
const REQUEST_WINDOW = 200;

/** The options endpoint, in any spelling an overlay could reach it by (`'options'`, `/api/options`). */
const OPTIONS_ENDPOINT = /OPTIONS_ENDPOINT|api\/options|['"`]\/?(?:api\/)?options['"`]/;
/** A request that changes something. `GET` is deliberately absent - reading the options is allowed. */
const WRITE_VERB = /\b(?:PUT|POST)\b/;

/**
 * Every way an overlay script could still move the theme, one detector per way, each with the reason it
 * is here. All of them must stay quiet on the real overlay; case 6 proves they do not stay quiet on the
 * two renamed copies they exist for.
 *
 * The option-channel detector does not name `'theme'`: the deleted overlay kept its option name in a
 * constant (`OPTIONS_ENDPOINT`, `FACTORY_THEME`), so a name-only rule is beaten by a rename - which is
 * what the first draft of this file did. No overlay of ours may write an option at all; if one ever must,
 * that is a decision with its own ADR, and this case is narrowed on purpose, not quietly.
 */
const REWRITE_DETECTORS = [
    ['the one-time rewrite marker (' + REWRITE_MARKER + ')',
        (text) => text.includes(REWRITE_MARKER)],
    ['a write through the page\'s option channel',
        (text) => /setOption\s*\(/.test(text) || /\.save\s*\([^)]*['"`]theme['"`]/.test(text)],
    ['a "theme" entry in a request body or an object literal',
        (text) => /['"`]theme['"`]\s*:/.test(text) || /\btheme\s*:\s*['"`]/.test(text)],
    ['a write to the options endpoint',
        (text) => optionsEndpointWrite(text)]
];

/** Whether one script writes to the options endpoint - the endpoint and a write verb in one request. */
function optionsEndpointWrite(text) {
    const endpoint = OPTIONS_ENDPOINT.source;
    const verb = WRITE_VERB.source;
    const forward = new RegExp('(?:' + endpoint + ')[\\s\\S]{0,' + REQUEST_WINDOW + '}?' + verb);
    const backward = new RegExp(verb + '[\\s\\S]{0,' + REQUEST_WINDOW + '}?(?:' + endpoint + ')');
    return forward.test(text) || backward.test(text);
}

/** Everything wrong with one script, as `where - why` lines; empty when the script writes no theme. */
function findRewrites(scripts) {
    const found = [];
    for (const { where, text } of scripts) {
        for (const [why, bites] of REWRITE_DETECTORS) {
            if (bites(text)) {
                found.push(where + ' - ' + why);
            }
        }
    }
    return found;
}

const MISSING_BUNDLE = (path) => [
    'no built bundle to check: ' + path + ' does not exist.',
    'Run `node compatibility/build/build-standalone.mjs`, which packs the overlay into',
    'entry/src/main/resources/rawfile/standalone/. This case fails on purpose instead of skipping -',
    'a skipped check reports green while proving nothing.'
].join(' ');

/** Reads a file this case needs, failing with what to do instead of an ENOENT stack. */
function readOrFail(path, why) {
    assert.ok(existsSync(path), why + ': ' + path + ' does not exist');
    return readFileSync(path, 'utf8');
}

/**
 * Every `*.js` file of a directory, with its text, so one scan can cover the whole load order.
 *
 * `label` says which of the two directories a hit came from - the overlay sources or the packed copy -
 * because a failure that names only the file name cannot tell those two apart.
 */
function readScripts(dir, label) {
    if (!existsSync(dir)) {
        return [];
    }
    return readdirSync(dir, { withFileTypes: true })
        .filter((entry) => entry.isFile() && entry.name.endsWith('.js'))
        .map((entry) => ({
            where: label + '/' + entry.name,
            text: readFileSync(join(dir, entry.name), 'utf8')
        }));
}

// ---------------------------------------------------------------------------
// DoD 1 - the overlay is deleted (source level)
// ---------------------------------------------------------------------------

test('DoD 1: the first-run defaults overlay is deleted', () => {
    assert.equal(existsSync(defaultsPath), false,
        'compatibility/overlay/standalone/' + defaultsName + ' still exists; ADR 0013 deletes it, because ' +
        'it rewrote upstream\'s "next" into "auto" on a fresh install');

    // The rest of the load order stays: this case is about one file, not about what it sat beside.
    assert.ok(readScripts(overlayDir, 'source').length > 0,
        'the overlay directory holds no scripts at all; the deletion took the whole load order with it');
});

// ---------------------------------------------------------------------------
// DoD 1 - the built page carries no script for it
// ---------------------------------------------------------------------------

test('DoD 1: the built index.html injects no <script> for the deleted overlay', () => {
    const html = readOrFail(indexPath, MISSING_BUNDLE(indexPath));

    assert.equal(html.includes(defaultsName), false,
        'the built index.html still references ' + defaultsName + '; the overlay is injected by file ' +
        'name, so a stale tag means the delete did not reach the packed page (rebuild it)');

    // And it is still a page with overlays on it - an index.html that lost every tag would pass above.
    const injected = html.match(/<script[^>]+src="overlay\//g) ?? [];
    assert.ok(injected.length > 0,
        'the built index.html injects no overlay script at all; the tag check above would pass vacuously');
});

// ---------------------------------------------------------------------------
// DoD 1 - the build packs no copy of it
// ---------------------------------------------------------------------------

test('DoD 1: the build packs no copy of the deleted overlay', () => {
    assert.ok(existsSync(packedOverlayDir), MISSING_BUNDLE(packedOverlayDir));

    const packed = readdirSync(packedOverlayDir);
    assert.equal(packed.includes(defaultsName), false,
        'entry/src/main/resources/rawfile/standalone/overlay/ still holds ' + defaultsName +
        '; the pack step copies the overlay directory, so this is a stale dist (rebuild it)');

    // The other overlays are still packed, so the absence above is a deletion and not a broken copy step.
    assert.ok(packed.some((name) => name.endsWith('.js')),
        'the packed overlay directory holds no script at all; the copy step did not run');
});

// ---------------------------------------------------------------------------
// DoD 2 - the factory default is upstream's "next"
// ---------------------------------------------------------------------------

test('DoD 2: the factory default for #theme is still "next"', () => {
    const manifest = JSON.parse(readOrFail(upstreamJsonPath, 'the build manifest is missing'));
    const upstreamRoot = join(repoRoot, manifest.upstream.directory);
    const optionsInitPath = join(upstreamRoot, optionsInitRelPath);
    const source = readOrFail(optionsInitPath,
        'the read-only upstream tree is missing (it is gitignored; the build needs it too)');

    const shipped = source.match(/createNotSyncedOption\(\s*"theme"\s*,\s*"([^"]+)"\s*\)/);
    assert.notEqual(shipped, null,
        'options_init.ts no longer creates the "theme" option in the shape this case reads; ' +
        'the factory default is what a fresh install runs on, so check it by hand before changing this');

    assert.equal(shipped[1], 'next',
        'the factory default for #theme became ' + JSON.stringify(shipped[1]) + '; ADR 0013 keeps ' +
        'upstream\'s "next" (the modern family, colour scheme following the system)');
});

// ---------------------------------------------------------------------------
// DoD 2 - nothing rewrites "next" into "auto" any more
// ---------------------------------------------------------------------------

test('DoD 2: no overlay script turns "next" into "auto"', () => {
    const scripts = [
        ...readScripts(overlayDir, 'source'),
        ...readScripts(packedOverlayDir, 'packed')
    ];
    assert.ok(scripts.length > 0, 'no overlay script to scan; the overlay directory is empty');

    const offenders = findRewrites(scripts);

    assert.deepEqual(offenders, [],
        'these overlay scripts still write the theme or carry the one-time rewrite marker ' +
        '(' + REWRITE_MARKER + '): ' + offenders.join(' | ') + '; ADR 0013 removes the rewrite ' +
        'completely, and a renamed copy would put a fresh install back on "auto"');
});

// ---------------------------------------------------------------------------
// DoD 2 - the guard bites on the copies it exists for
// ---------------------------------------------------------------------------

/**
 * The two renamed copies the security review named, plus one legitimate shape that must stay quiet.
 *
 * The first keeps the option name in a variable, so a rule that looks for `setOption('theme', ...)` sees
 * nothing. The second writes the option straight through the HTTP channel, so a rule that only knows the
 * client's own `setOption` sees nothing either. Both put a fresh install back on `"auto"`; neither is a
 * hypothetical, because the deleted overlay was itself "the rewrite, applied a different way".
 */
const COPIES = [
    ['renamed-name.js', [
        '// the option name lives in a constant and the write goes through the client\'s own channel',
        "const OPTION = 'theme';",
        "export async function install(api) {",
        "    await api.setOption(OPTION, 'auto');",
        '}'
    ].join('\n')],
    ['direct-put.js', [
        '// the option is written straight to the endpoint, with no client API in the way',
        "const url = new URL(glob.baseApiUrl + 'options', document.baseURI);",
        'await fetch(url.href, {',
        "    method: 'PUT',",
        "    headers: { 'content-type': 'application/json' },",
        "    body: JSON.stringify({ theme: 'auto' })",
        '});'
    ].join('\n')]
];

/** The one legitimate shape: `70-sync-status.js` reads the options and never writes them. */
const LEGITIMATE_READ = [
    'const init = { method: \'GET\', headers: {} };',
    "const url = new URL(glob.baseApiUrl + OPTIONS_ENDPOINT, doc.baseURI);",
    'const response = await fetch(url.href, init);'
].join('\n');

test('DoD 2: the scan flags the two renamed copies, and not the legitimate options read', () => {
    const flagged = findRewrites(COPIES.map(([name, text]) => ({ where: 'synthetic/' + name, text })));

    for (const [name] of COPIES) {
        assert.ok(flagged.some((line) => line.startsWith('synthetic/' + name + ' - ')),
            'the scan let ' + name + ' through, and it writes the theme: ' + flagged.join(' | '));
    }
    assert.deepEqual(findRewrites([{ where: 'synthetic/read-only.js', text: LEGITIMATE_READ }]), [],
        'the scan flags a plain GET of the options endpoint; reading the options is allowed, ' +
        'writing them is not');
});

test('DoD 2: the scan flags the copies when they sit on disk under any file name', () => {
    // The real overlay is a directory, so the proof that matters is one the scanner reads from disk:
    // a file named nothing like the deleted one, dropped in beside the scripts it would run with.
    const dir = mkdtempSync(join(tmpdir(), 't39-copies-'));
    try {
        for (const [name, text] of COPIES) {
            writeFileSync(join(dir, name), text, 'utf8');
        }
        writeFileSync(join(dir, 'read-only.js'), LEGITIMATE_READ, 'utf8');

        const flagged = findRewrites(readScripts(dir, 'copies'));

        // One copy can trip more than one detector (the direct write trips two: the `theme: 'auto'`
        // entry and the `PUT` on the endpoint), so count the files caught, not the lines.
        const caught = new Set(flagged.map((line) => line.split(' - ')[0]));
        assert.deepEqual([...caught].sort(),
            COPIES.map(([name]) => 'copies/' + name).sort(),
            'the copies on disk were not all flagged: ' + (flagged.join(' | ') || 'none'));
        assert.equal(flagged.some((line) => line.startsWith('copies/read-only.js')), false,
            'the legitimate options read was flagged: ' + flagged.join(' | '));
    } finally {
        rmSync(dir, { recursive: true, force: true });
    }
});
