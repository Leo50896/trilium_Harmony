// Task: T-03 - the packing step: generated token CSS, the packed token table, LF normalization.
// Traceability: T-03 DoD 3 ("the manifest has those two lines, and `packed-files` is two more than
//   v0.1.0's"). Contract: `docs/design/api/tokens-spec.md` v8; ADR 0006 v3 option A (the manifest is
//   the reviewable record of what was packed); `compatibility/README.md` ("the HAP itself is not
//   repeatable; `dist-manifest.sha256` is").
// It proves: the two new products are really *in the record*, and the record's own count is exactly the
//   baseline tag's count plus the delta this case expects - so a build that copied the products into the
//   bundle but forgot to list them, or one that listed them twice, is caught by the arithmetic instead of
//   by a reader noticing. That delta is **+1**: T-03's pair is packed (+2), task T-01 (2026-11-25) then
//   deleted the lock's pair (-2), job page-boot's T-01 (2026-11-25) added one page-side file,
//   `overlay/95-page-phases.js`, so the page can record its own boot phases (+1), job `store-ready`'s
//   T-04 (2026-11-27) pruned the four upstream `*.spec.ts` sources the packing step had been copying into
//   `stylesheets/` (-4) - upstream's own test sources, which nothing in the page loads and which a store
//   package must not carry - and job `store-ready`'s T-07 (2026-11-27) added the About page's four overlay
//   files, `60-about-meta.js`, `60-about-privacy.js`, `61-about.css` and `62-about.js`, so the page can be
//   opened from inside the app (+4). +2 - 2 + 1 - 4 + 4 = +1. Nothing here is a written-down expected
//   count.
//
// Baseline: `git show v0.1.0:compatibility/dist-manifest.sha256` prints `packed-files 2561`; T-03's two
//   products and T-01's two deletions cancel out, page-boot's T-01 added one
//   (`overlay/95-page-phases.js`), store-ready's T-04 pruned four (`stylesheets/*.spec.ts`) and
//   store-ready's T-07 added the About page's four overlay files, so the expected delta is **+1** and the
//   count today is 2562 (2561 + 1). The
//   baseline is read from the tag at assertion time, never written down here as the expected number: the
//   tag is the source of "what it was before T-03", and a literal would go stale the moment anything else
//   is packed. The only number this file writes down is the DELTA.
//
// This case reads the manifest and the packed tree; it does not build. On a checkout that has not been
// built, the packed-tree half is red for the qa/gaps.md G31 reason and the message says so.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, '..', '..');
const manifestPath = join(repoRoot, 'compatibility', 'dist-manifest.sha256');
const packedRoot = join(repoRoot, 'entry', 'src', 'main', 'resources', 'rawfile', 'standalone');

/** The two products T-03 adds to the bundle; both must appear as hash lines. */
const PRODUCTS = ['spec/tokens.json', 'overlay/05-tokens.css'];
/**
 * How much `packed-files` must have moved since the baseline tag - the expected delta, and the only
 * number this file writes down.
 *
 * It was 2 while T-03's two products were the whole story. Task T-01 (2026-11-25) then deleted the two
 * `auth-gate` overlay sources (`80-auth-gate.js`, `81-auth-gate.css`), which took the same number back
 * out of the bundle (-2). Job page-boot's T-01 (2026-11-25) then added one file - `overlay/95-page-phases.js`,
 * the page-side boot-phase recorder, so the page can record the phases of its own load (+1). Job
 * store-ready's T-04 (2026-11-27) then pruned the four upstream `*.spec.ts` test sources the packing step
 * had been copying into `stylesheets/` - `ckeditor_tokens`, `css_invalidation`, `scroll_driven_animations`,
 * `theme_next_canvas`, none of which anything at runtime loads (-4). Job store-ready's T-07 (2026-11-27)
 * then added the About page's four overlay files - `60-about-meta.js`, `60-about-privacy.js`,
 * `61-about.css`, `62-about.js` - the page's own metadata, privacy text, dress and script, so the page can
 * be opened from inside the app (+4). +2 - 2 + 1 - 4 + 4 = +1: the count is the tag's own plus one. It
 * stays a delta: the expected count is still `baseline + ADDED`, read from the tag at assertion time,
 * never a literal.
 */
const ADDED = 1;
const BASELINE_TAG = 'v0.1.0';
const MANIFEST_IN_TAG = 'compatibility/dist-manifest.sha256';

/** `git show <rev>:<path>`, or `undefined` when that revision or that path does not exist. */
function gitShow(spec) {
    const result = spawnSync('git', ['show', spec], { cwd: repoRoot, encoding: 'utf8' });
    if (result.error !== undefined) {
        assert.fail('git could not be started; this case needs it to read the baseline: '
            + String(result.error));
    }
    if (result.status !== 0) {
        return undefined;
    }
    return result.stdout ?? '';
}

/**
 * The `packed-files` the manifest carries, from its header. The header is every line that is not a
 * `<sha256>  <path>` hash line, and `verify-dist-manifest.mjs` reads it the same way, so this is not a
 * second parser with its own opinions - it is the same two kinds of line.
 */
function headerField(text, name) {
    const pattern = new RegExp('^' + name + ' (.+)$', 'm');
    const match = pattern.exec(text);
    return match === null ? undefined : match[1];
}

/** The manifest's hash lines, as a Map of forward-slash path -> sha256. */
function hashLines(text) {
    const out = new Map();
    for (const line of text.split(/\r?\n/)) {
        const match = /^([0-9a-f]{64}) {2}(.+)$/.exec(line);
        if (match !== null) {
            out.set(match[2], match[1]);
        }
    }
    return out;
}

test('T-03 DoD 3: the manifest lists both products, with the hashes they really have', () => {
    assert.equal(existsSync(manifestPath), true,
        'no manifest at ' + manifestPath + '; it is generated by '
        + '`node compatibility/build/build-standalone.mjs`');
    const text = readFileSync(manifestPath, 'utf8');
    const packed = hashLines(text);

    for (const product of PRODUCTS) {
        const recorded = packed.get(product);
        assert.notEqual(recorded, undefined,
            'compatibility/dist-manifest.sha256 has no hash line for ' + product + '. The products are '
            + 'the point of T-03: a bundle with the files in it and no record of them cannot be '
            + 'reviewed, and `verify-dist-manifest.mjs` would call the packed tree "unexpected"');

        // "There is a line" is not worth much if the line records the wrong bytes: the manifest's one
        // job is to say which bytes went in. Hash the packed file here rather than trusting the file
        // to be a snapshot of a build that no longer exists on disk.
        const onDisk = join(packedRoot, ...product.split('/'));
        assert.equal(existsSync(onDisk), true,
            'the manifest lists ' + product + ' but the packed tree has no such file at ' + onDisk
            + ' - the record and the tree disagree. This is the qa/gaps.md G31 "not built" red when '
            + 'the checkout has never been built; otherwise the build and its own manifest disagree');
        const actual = createHash('sha256').update(readFileSync(onDisk)).digest('hex');
        assert.equal(actual, recorded,
            'the manifest records ' + recorded + ' for ' + product + ' but the packed file hashes to '
            + actual + '. A manifest that names the wrong bytes describes a bundle nobody has');

        console.log('manifest line: ' + product + ' ' + recorded + ' (packed file hashes the same)');
    }
});

test('T-03 DoD 3: packed-files equals v0.1.0 plus the expected delta (+1: page-boot\'s T-01 added one, store-ready\'s T-04 pruned four, store-ready\'s T-07 added four)', () => {
    const current = headerField(readFileSync(manifestPath, 'utf8'), 'packed-files');
    assert.notEqual(current, undefined, 'compatibility/dist-manifest.sha256 has no "packed-files" line');
    assert.match(current, /^\d+$/, '"packed-files" is not a number: ' + JSON.stringify(current));

    // The baseline comes from the tag, not from a literal in this file. `git show v0.1.0:<path>` is the
    // form the plan names; the fall back resolves the tag to its commit first, because a tag object
    // and a commit are both spellable as `v0.1.0` and only one of them is a tree to read.
    let baselineText = gitShow(BASELINE_TAG + ':' + MANIFEST_IN_TAG);
    if (baselineText === undefined) {
        const resolved = spawnSync('git', ['rev-parse', BASELINE_TAG + '^{commit}'],
            { cwd: repoRoot, encoding: 'utf8' });
        assert.equal(resolved.status, 0,
            'cannot read ' + MANIFEST_IN_TAG + ' at ' + BASELINE_TAG + ', so "two more than the '
            + 'baseline" has no baseline. Either the tag is missing from this clone or the file was '
            + 'not tracked at it');
        baselineText = gitShow((resolved.stdout ?? '').trim() + ':' + MANIFEST_IN_TAG);
        assert.notEqual(baselineText, undefined,
            BASELINE_TAG + ' resolves, but ' + MANIFEST_IN_TAG + ' is not in that commit');
    }

    const baseline = headerField(baselineText, 'packed-files');
    assert.notEqual(baseline, undefined,
        'the manifest at ' + BASELINE_TAG + ' has no "packed-files" line, so the baseline cannot be read');
    assert.match(baseline, /^\d+$/, 'the ' + BASELINE_TAG + ' "packed-files" is not a number: ' + baseline);

    const expected = Number(baseline) + ADDED;
    assert.equal(Number(current), expected,
        'packed-files is ' + current + '; ' + BASELINE_TAG + ' had ' + baseline + ' and the expected '
        + 'delta since that tag is ' + ADDED + ', so it must be ' + expected + '. T-03 added two products '
        + '(spec/tokens.json and overlay/05-tokens.css), task T-01 then deleted two overlay sources '
        + '(80-auth-gate.js and 81-auth-gate.css), job page-boot\'s T-01 added one page-side boot-phase '
        + 'recorder (overlay/95-page-phases.js), job store-ready\'s T-04 pruned four upstream '
        + '*.spec.ts test sources out of stylesheets/, and job store-ready\'s T-07 added the About '
        + 'page\'s four overlay files (overlay/60-about-meta.js, overlay/60-about-privacy.js, '
        + 'overlay/61-about.css, overlay/62-about.js), which is why the delta is +1. One more means '
        + 'something else was packed with them; one less means a product is not in the record at all');

    // The count and the list must describe the same file set: a header saying 2562 above 2561 hash
    // lines is a manifest that disagrees with itself, and every later "2562 vs 2561" red starts here
    // (qa/gaps.md G24 is about the sha256 of this file, not about this - the count is stable).
    const lines = hashLines(readFileSync(manifestPath, 'utf8'));
    assert.equal(lines.size, Number(current),
        'the header says packed-files ' + current + ' but the manifest carries ' + lines.size
        + ' hash line(s); the count and the list have to describe the same bytes');

    console.log('packed-files: ' + baseline + ' at ' + BASELINE_TAG + ' -> ' + current + ' now (delta '
        + (Number(current) - Number(baseline)) + ', expected ' + ADDED + ')');
});
