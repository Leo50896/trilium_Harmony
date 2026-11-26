// QA case T-02 - the anchor mechanism and the overlay load order.
//
// The pipeline's whole safety argument is one sentence from ADR 0003: the
// upstream tree is read-only, and our changes reach the bundle by finding an
// exact piece of upstream text and replacing it in memory. That sentence is only
// true while three rules hold, so each of them is pinned here:
//
//   1. `find` hits exactly once. Zero hits means the anchor drifted and the
//      replacement silently does nothing; two hits means upstream has two
//      candidates and the wrong one may be rewritten. Both are hard failures.
//   2. Source text and anchor are normalized the same way before comparing
//      (line endings to LF, trailing whitespace dropped), and the normalized
//      text is what reaches the bundler.
//   3. `enabled: false` means "not applied, not validated" - that is how a
//      manifest entry can be born before the task that fills it in (T-03's
//      `main-host-hook`) without breaking every build in between.
//
// The overlay half is the other half of ADR 0003: our own CSS and glue scripts
// are plain files under `compatibility/overlay/standalone/`, and the number
// prefix *is* the load order. A wrong order is not visible in a unit test of a
// CSS file - it is visible as a stylesheet that loses to another one - so the
// ordering rule itself is what this case tests, against a temporary directory
// the test writes itself.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, '..', '..');
const injectPath = pathToFileURL(join(repoRoot, 'compatibility', 'build', 'inject.mjs')).href;
const upstreamJsonPath = join(repoRoot, 'compatibility', 'build', 'upstream.json');

// Imported dynamically so that a missing module fails this suite on its own
// terms instead of breaking the import of the whole file.
const inject = await import(injectPath);
const { applyInjections, countHits, normalizeText, overlayTags, loadInjections } = inject;

/** One enabled anchor, as the manifest's `injections` entry looks after loading. */
function anchor(overrides) {
    return {
        id: 'demo-anchor',
        file: 'apps/demo/src/main.ts',
        find: ['const value = 1;'],
        replace: ['const value = 2;'],
        enabled: true,
        ...overrides
    };
}

function tempDir(prefix) {
    return mkdtempSync(join(tmpdir(), prefix));
}

/**
 * The upstream source one anchor rewrites, resolved through the manifest's own `upstream.directory`.
 *
 * Anchors are read against THEIR OWN file, not against one fixed path: `upstream.json` is one manifest
 * shared by every task that rewrites a piece of upstream (T-02's `main.ts`, T-33's `MobileNoteNavigator.tsx`),
 * so a case that pipes every anchor through `main.ts` starts failing the day the second file's anchor lands -
 * and it fails for the wrong reason, naming a drift where the real change is "this anchor belongs elsewhere".
 */
function upstreamTextFor(relativePath) {
    const manifest = JSON.parse(readFileSync(upstreamJsonPath, 'utf8'));
    return readFileSync(join(repoRoot, manifest.upstream.directory, relativePath), 'utf8');
}

// ---------------------------------------------------------------------------
// Rule 1 - exactly one hit, or the build stops
// ---------------------------------------------------------------------------

test('anchor: a find that hits once is replaced, by literal text', () => {
    const source = ['const a = 0;', 'const value = 1;', 'const b = 3;', ''].join('\n');
    const result = applyInjections(source, [anchor({})]);
    assert.equal(result, ['const a = 0;', 'const value = 2;', 'const b = 3;', ''].join('\n'));
});

test('anchor: a replacement containing $ is inserted literally, not as a capture reference', () => {
    // `String.prototype.replace` would read `$&` as "the matched text". An
    // anchor whose replacement happens to contain `$` (a template literal in the
    // injected glue, for instance) would then be spliced in mangled.
    const source = 'const value = 1;\n';
    const result = applyInjections(source, [anchor({ replace: ['const value = "$&$1";'] })]);
    assert.equal(result, 'const value = "$&$1";\n');
});

test('anchor: zero hits is a hard failure that names the anchor id and its text', () => {
    assert.throws(() => applyInjections('const other = 0;\n', [anchor({})]), (error) => {
        assert.match(error.message, /demo-anchor/);
        assert.ok(error.message.includes('const value = 1;'),
            'the failure must quote the anchor text so a drifted anchor can be found:\n' + error.message);
        assert.match(error.message, /0 time/);
        return true;
    });
});

test('anchor: two hits is a hard failure, because the wrong one might be rewritten', () => {
    const source = ['const value = 1;', 'const value = 1;', ''].join('\n');
    assert.throws(() => applyInjections(source, [anchor({})]), (error) => {
        assert.match(error.message, /demo-anchor/);
        assert.ok(error.message.includes('const value = 1;'));
        assert.match(error.message, /2 time/);
        return true;
    });
});

test('anchor: countHits counts non-overlapping occurrences the same way applyInjections does', () => {
    assert.equal(countHits('aaaa', 'aa'), 2);
    assert.equal(countHits('const value = 1;\n', 'const value = 1;'), 1);
    assert.equal(countHits('nothing here\n', 'const value = 1;'), 0);
});

// ---------------------------------------------------------------------------
// Rule 2 - both sides are normalized before comparing
// ---------------------------------------------------------------------------

test('anchor: CRLF source matches an LF anchor, and the result is LF', () => {
    const source = 'const a = 0;\r\nconst value = 1;\r\nconst b = 3;\r\n';
    const result = applyInjections(source, [anchor({})]);
    assert.equal(result.includes('\r'), false, 'the bundler must receive LF only');
    assert.equal(result, 'const a = 0;\nconst value = 2;\nconst b = 3;\n');
});

test('anchor: trailing whitespace on a source line does not defeat the anchor', () => {
    const source = 'const value = 1;   \nnext();\t\n';
    const result = applyInjections(source, [anchor({})]);
    assert.equal(result, 'const value = 2;\nnext();\n');
});

test('anchor: an anchor copied with CRLF and trailing spaces still matches', () => {
    // The other direction of the same rule: it is the ANCHOR that arrives with a
    // CRLF line ending and a stray trailing space, which is what happens when it
    // is copied out of an editor or a checkout that normalizes differently from
    // the one the build reads.
    const source = 'const value = 1;\r\nnext();\r\n';
    const result = applyInjections(source, [anchor({
        find: ['const value = 1;  \r\nnext();'],
        replace: ['const value = 2;\nnext();']
    })]);
    assert.equal(result, 'const value = 2;\nnext();\n');
    assert.equal(normalizeText('a\r\nb  \r\n'), 'a\nb\n');
});

// ---------------------------------------------------------------------------
// Rule 3 - a disabled anchor is neither applied nor validated
// ---------------------------------------------------------------------------

test('anchor: enabled:false is not applied, and its text need not be present', () => {
    const source = 'const untouched = true;\n';
    const result = applyInjections(source, [anchor({ enabled: false, find: ['text that is not there'] })]);
    assert.equal(result, 'const untouched = true;\n');
});

test('anchor: a disabled anchor next to an enabled one is skipped, not applied', () => {
    const source = ['const value = 1;', 'const other = 9;', ''].join('\n');
    const result = applyInjections(source, [
        anchor({ id: 'disabled-one', enabled: false, find: ['const other = 9;'], replace: ['const other = 0;'] }),
        anchor({})
    ]);
    assert.equal(result, ['const value = 2;', 'const other = 9;', ''].join('\n'));
});

// ---------------------------------------------------------------------------
// The overlay - the number prefix is the load order
// ---------------------------------------------------------------------------

test('overlay: CSS by name, then NN-*.js by name, every tag before the entry script', () => {
    const tags = overlayTags([
        '70-sync-status.js',
        '50-mobile-layout.css',
        '10-host-core.js',
        '99-ignored.js.txt',
        'README.md',
        '52-mobile-setup.css'
    ]);
    assert.deepEqual(tags, [
        { tag: 'link', attrs: { rel: 'stylesheet', href: 'overlay/50-mobile-layout.css' }, injectTo: 'head-prepend' },
        { tag: 'link', attrs: { rel: 'stylesheet', href: 'overlay/52-mobile-setup.css' }, injectTo: 'head-prepend' },
        { tag: 'script', attrs: { type: 'module', src: 'overlay/10-host-core.js' }, injectTo: 'head-prepend' },
        { tag: 'script', attrs: { type: 'module', src: 'overlay/70-sync-status.js' }, injectTo: 'head-prepend' }
    ]);
    // The upstream entry script lives in <body>; anything injected into <head>
    // therefore runs before it. That is the whole reason for head-prepend.
    for (const tag of tags) {
        assert.equal(tag.injectTo, 'head-prepend', 'a tag that lands after the entry script would run too late');
    }
});

test('overlay: an empty overlay directory adds nothing at all', () => {
    assert.deepEqual(overlayTags([]), []);
});

test('overlay: a real directory is read in the same order the manifest will be injected in', () => {
    // The repository's overlay directory may hold no files yet (the CSS and glue
    // arrive with T-05 and T-07), so this builds one: the ordering rule is what
    // later tasks depend on, and it has to hold on real directory listing order,
    // which is not sorted by the filesystem.
    const dir = tempDir('t02-overlay-');
    try {
        for (const name of ['60-defaults.js', '50-mobile-layout.css', '30-bridge-http.js', '52-mobile-setup.css']) {
            writeFileSync(join(dir, name), '/* t02 */\n', 'utf8');
        }
        assert.deepEqual(overlayTags(readdirSync(dir)).map((tag) => tag.attrs.href ?? tag.attrs.src), [
            'overlay/50-mobile-layout.css',
            'overlay/52-mobile-setup.css',
            'overlay/30-bridge-http.js',
            'overlay/60-defaults.js'
        ]);
    } finally {
        rmSync(dir, { recursive: true, force: true });
    }
});

// ---------------------------------------------------------------------------
// The real manifest this repository ships
// ---------------------------------------------------------------------------

test('manifest: the main-host-hook anchor is present, enabled, and shaped as two blocks', async () => {
    const injections = await loadInjections(upstreamJsonPath);

    // (1) The anchor T-02 shipped is still in the manifest, under its own id. The count is no longer
    // pinned to one: `upstream.json` is one manifest shared by every task that rewrites upstream, and
    // T-33 added the second one (`mobile-navigator-tree`, on another file). "Exactly one anchor" was a
    // claim about that day's work, not about this anchor - what this case guards is the entry itself,
    // and `qa/T-02b/case-02-anchor-drift.test.mjs` reads the rest of the manifest against its own files.
    const hook = injections.find((entry) => entry.id === 'main-host-hook');
    assert.ok(hook, 'upstream.json must still carry an entry with id "main-host-hook"');
    assert.equal(hook.file, 'apps/standalone/src/main.ts');

    // (2) The entry is ON. T-02 shipped it disabled so the pipeline could be
    // exercised before the hook existed; M2's T-03 is the task that flips it, and
    // after T-03 it must stay on - a hook nothing applies changes nothing, and the
    // build would silently pack upstream main.ts unchanged. The `find`/`replace`
    // pairing is checked by `loadInjections` above, so an entry that lost its hook
    // module fails there rather than here.
    //
    // Traceability: T-03's DoD item 7 names this assertion. T-03 changed the fact
    // it asserted on purpose (the entry went from off to on), so QA rewrites the
    // assertion in the same commit and the engineer leaves it alone.
    assert.equal(hook.enabled, true,
        'main-host-hook must be enabled since T-03: with it off, the build packs upstream main.ts ' +
        'unchanged and main.ts takes the Capacitor branch (ADR 0006 v4). If a later change turned it ' +
        'back off, that change is what this assertion stops.');

    // (3) `find` is two disjoint blocks, and each still hits the real upstream
    // main.ts exactly once. Read from the JSON and not from the loader: the loader
    // turns a lone string into a one-element list, so a manifest that lost one of
    // its two blocks would still look well-formed there.
    const rawEntry = JSON.parse(readFileSync(upstreamJsonPath, 'utf8'))
        .injections.filter((entry) => entry.id === 'main-host-hook')[0];
    assert.ok(rawEntry, 'upstream.json must still carry an entry with id "main-host-hook"');
    assert.equal(Array.isArray(rawEntry.find), true, '"find" must be a list, one block per replacement block');
    assert.equal(rawEntry.find.length, 2, 'upstream main.ts has two anchored blocks, so "find" holds two');
    const source = upstreamTextFor(rawEntry.file);
    for (const [position, find] of rawEntry.find.entries()) {
        assert.equal(countHits(source, find), 1,
            'find block ' + (position + 1) + ' must appear exactly once in upstream main.ts - zero means ' +
            'the anchor drifted and the build would silently change nothing, two means the wrong block ' +
            'might be rewritten:\n' + JSON.stringify(find));
    }
});

test('manifest: every anchor\'s find already hits its own upstream file exactly once', () => {
    // The find of an anchor is checked here as well as at build time, because an anchor that is
    // disabled - or not yet switched on - is one `applyInjections` never validates, and a typo in it
    // is then discovered a task too late.
    //
    // Each entry is read against ITS OWN file: the manifest is shared by every task that rewrites
    // upstream (T-02's main.ts, T-33's MobileNoteNavigator.tsx), so checking every find against one
    // file turns the second anchor into a red that says "drifted" while nothing drifted at all.
    const entries = rawAnchorFinds();
    assert.equal(entries.length >= 1, true, 'the manifest carries at least one anchor');
    for (const entry of entries) {
        const source = upstreamTextFor(entry.file);
        for (const [position, find] of entry.finds.entries()) {
            assert.equal(countHits(source, find), 1,
                'anchor "' + entry.id + '" block ' + (position + 1) + ' must appear exactly once in ' +
                entry.file + ':\n' + JSON.stringify(find));
        }
    }
});

test('manifest: the hook module shape T-03 fills in resolves into replacement blocks', async () => {
    const dir = tempDir('t02-hook-');
    try {
        mkdirSync(join(dir, 'hooks'));
        writeFileSync(join(dir, 'hooks', '0001-demo.mjs'),
            'export const replace = [\n    "const value = 2;",\n    "const answered = false;"\n];\n', 'utf8');
        const manifestPath = join(dir, 'upstream.json');
        writeFileSync(manifestPath, JSON.stringify({
            injections: [{
                id: 'demo',
                file: 'apps/demo/src/main.ts',
                find: ['const value = 1;', 'const answered = maybe();'],
                replace: { hook: 'hooks/0001-demo.mjs' },
                enabled: true
            }]
        }), 'utf8');

        const [entry] = await loadInjections(manifestPath);
        assert.deepEqual(entry.replace, ['const value = 2;', 'const answered = false;']);

        const source = ['const value = 1;', 'const answered = maybe();', ''].join('\n');
        assert.equal(applyInjections(source, [entry]),
            ['const value = 2;', 'const answered = false;', ''].join('\n'));
    } finally {
        rmSync(dir, { recursive: true, force: true });
    }
});

test('manifest: a find and a replace of different lengths is refused, not silently zipped short', async () => {
    const dir = tempDir('t02-mismatch-');
    try {
        const manifestPath = join(dir, 'upstream.json');
        writeFileSync(manifestPath, JSON.stringify({
            injections: [{
                id: 'half',
                file: 'apps/demo/src/main.ts',
                find: ['a();', 'b();'],
                replace: ['c();'],
                enabled: true
            }]
        }), 'utf8');
        await assert.rejects(() => loadInjections(manifestPath), /find.*replace|replace.*find/i);
    } finally {
        rmSync(dir, { recursive: true, force: true });
    }
});

/**
 * Reads the raw manifest without resolving hooks: every entry's `find` blocks, paired with the file
 * they belong to. A disabled entry has no hook to resolve, and that is exactly why its finds are worth
 * reading straight out of the JSON.
 */
function rawAnchorFinds() {
    const manifest = JSON.parse(readFileSync(upstreamJsonPath, 'utf8'));
    return manifest.injections.map((entry) => ({
        id: entry.id,
        file: entry.file,
        finds: Array.isArray(entry.find) ? entry.find : [entry.find]
    }));
}
