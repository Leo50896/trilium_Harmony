// Task: T-02 — 可重复构建流水线.
// Traceability: M2 plan case `T-02-2` -> T-02 DoD 3 ("锚点与开关语义正确（0/2/1 次；enabled:false 不应用；
//   \r\n 也命中）") + compatibility/README.md §"锚点怎么加" (three hard rules) and §"构建前校验" item 6.
// It proves: every anchor in compatibility/build/upstream.json still hits its upstream file exactly once,
//   and that a drifted anchor stops the build loudly instead of quietly doing nothing.
//
// The two halves that matter, and why both are here:
//   * zero hits  - the upstream text moved, so the replacement silently does nothing;
//   * two hits   - upstream holds two identical blocks, so "the anchor" no longer names one place and a
//                  build could rewrite the wrong one. A test that only proves the first half cannot
//                  notice the second, and the second is the one that survives a review.
// Disabled entries (`enabled: false`) are checked too. The loader skips them on purpose (a disabled
// anchor's hook may not exist yet), but their `find` text is still a claim about upstream: left
// unchecked it drifts in silence and the day it is switched on is the day the build first reads it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, '..', '..');
const buildDir = join(repoRoot, 'compatibility', 'build');
const upstreamJsonPath = join(buildDir, 'upstream.json');

const { applyInjections, countHits, loadInjections, normalizeText } =
    await import(pathToFileURL(join(buildDir, 'inject.mjs')).href);

const plainManifest = JSON.parse(readFileSync(upstreamJsonPath, 'utf8'));
const upstreamRoot = join(repoRoot, plainManifest.upstream.directory);

/** The `replace` of a raw manifest entry, resolved the way `loadInjections` would (hook included). */
async function rawReplaceOf(entry) {
    if (typeof entry.replace === 'string') {
        return [entry.replace];
    }
    if (Array.isArray(entry.replace)) {
        return entry.replace;
    }
    assert.equal(typeof entry.replace?.hook, 'string', 'anchor "' + entry.id + '" has no usable replace');
    const module = await import(pathToFileURL(resolve(buildDir, entry.replace.hook)).href);
    return Array.isArray(module.replace) ? module.replace : [module.replace];
}

function upstreamText(relativePath) {
    return readFileSync(join(upstreamRoot, relativePath), 'utf8');
}

test('every anchor - disabled ones included - hits its upstream file exactly once', async () => {
    assert.equal(plainManifest.injections.length >= 1, true, 'the manifest carries at least one anchor');

    for (const entry of plainManifest.injections) {
        const finds = Array.isArray(entry.find) ? entry.find : [entry.find];
        assert.equal(finds.length >= 1, true, 'anchor "' + entry.id + '" has no find block');
        const replaces = await rawReplaceOf(entry);
        assert.equal(finds.length, replaces.length,
            'anchor "' + entry.id + '" pairs find and replace by position, so the counts must match');

        const source = upstreamText(entry.file);
        for (const [position, find] of finds.entries()) {
            const hits = countHits(source, find);
            assert.equal(hits, 1,
                'anchor "' + entry.id + '" block ' + (position + 1) + ' hits ' + hits + ' time(s) in ' +
                entry.file + ', expected exactly 1. ' + (hits === 0
                    ? 'The upstream text it was written against is gone.'
                    : 'Upstream now holds more than one candidate and the wrong one may be rewritten.') +
                '\n  enabled: ' + String(entry.enabled));
        }
    }
});

test('a drifted anchor stops the build, naming the anchor id, the file and the upstream text', async () => {
    const loaded = await loadInjections(upstreamJsonPath);
    const enabled = loaded.filter((entry) => entry.enabled === true);
    assert.equal(enabled.length >= 1, true, 'at least one anchor is on; a manifest with none applies nothing');

    // Every block of every enabled anchor: change one byte inside it and the build must refuse. One
    // byte is the point - a real upstream edit is usually larger, but the mechanism is a string match,
    // so if one byte does not move it the check is not really comparing the text.
    //
    // The source is read per `entry.file`, because the manifest now carries anchors on more than one
    // upstream file (T-33 added `mobile-navigator-tree` on `MobileNoteNavigator.tsx`). One source for all
    // of them would raise the error for "the anchor hits nothing in THIS file" - the wrong reason - and
    // the drift the case is about would go unproven.
    for (const entry of enabled) {
        const source = upstreamText(entry.file);
        for (const [position, find] of entry.find.entries()) {
            const middle = Math.floor(find.length / 2);
            const spaceAt = find.indexOf(' ', middle);
            const cut = spaceAt === -1 ? middle : spaceAt;
            const replacementChar = find[cut] === ' ' ? '\t' : ' ';
            const mutated = entry.find.map((block, index) =>
                index === position ? block.slice(0, cut) + replacementChar + block.slice(cut + 1) : block);
            assert.equal(mutated[position].length, find.length, 'the byte change must keep the length');
            assert.notEqual(mutated[position], find, 'this case is worthless if the block was not changed');

            const injections = [{ id: entry.id, file: entry.file, find: mutated, replace: entry.replace, enabled: true }];
            assert.throws(() => applyInjections(source, injections), (error) => {
                assert.match(error.message, new RegExp(entry.id), 'the failure must name the anchor id');
                assert.ok(error.message.includes(entry.file), 'the failure must name the file:\n' + error.message);
                const firstLine = normalizeText(find).split('\n')[0].trim();
                assert.ok(error.message.includes(firstLine),
                    'the failure must quote the upstream text the anchor was written against, so the reader ' +
                    'of the red build knows what moved:\n' + error.message);
                assert.match(error.message, /0 time/, 'and it must say zero hits');
                return true;
            });
        }
    }
});

test('an anchor that would hit twice is a hard failure, not "the first one"', () => {
    const relativePath = plainManifest.injections[0].file;
    const source = readFileSync(join(upstreamRoot, relativePath), 'utf8');

    // Pick a real line of upstream that occurs exactly twice. Derived at run time rather than hard-coded,
    // so a future upstream edit that makes the line unique turns this into a loud failure instead of a
    // quiet pass on a stale constant.
    const seen = new Map();
    for (const line of source.split('\n')) {
        const trimmed = line.trim();
        if (trimmed.length >= 10) {
            seen.set(trimmed, (seen.get(trimmed) ?? 0) + 1);
        }
    }
    const twice = [...seen].filter(([, count]) => count === 2).map(([line]) => line);
    assert.equal(twice.length > 0, true,
        'upstream ' + relativePath + ' must still contain a line that occurs twice; without one this case ' +
        'cannot exercise the two-hit rule: ' + JSON.stringify(twice.slice(0, 3)));
    const ambiguous = twice[0];
    assert.equal(countHits(source, ambiguous), 2, 'the chosen line occurs exactly twice');

    const injections = [{ id: 'ambiguous', file: relativePath, find: [ambiguous], replace: ['/* rewritten */'], enabled: true }];
    assert.throws(() => applyInjections(source, injections), (error) => {
        assert.match(error.message, /hits 2 time/,
            'two hits must be refused as loudly as zero hits; the message was:\n' + error.message);
        assert.ok(error.message.includes(ambiguous), 'the failure must quote the ambiguous text');
        assert.match(error.message, /too short|add enough context/,
            'the message must tell the reader how to fix it: make the anchor unique');
        return true;
    });
});

test('normalization: a CRLF anchor with trailing spaces still hits exactly once, and the result is LF', async () => {
    const loaded = await loadInjections(upstreamJsonPath);

    for (const entry of loaded.filter((item) => item.enabled === true)) {
        // Read per `entry.file`: the manifest carries anchors on more than one upstream file since T-33
        // (`mobile-navigator-tree` lives in `MobileNoteNavigator.tsx`), so one source for every anchor
        // would test the second one against a file it was never written for.
        const source = upstreamText(entry.file);
        for (const [position, find] of entry.find.entries()) {
            // What a contributor's editor does to the JSON when they paste an anchor copied out of a
            // checkout with CRLF endings and trailing spaces: invisible in the editor, fatal to a
            // naive string search.
            const variant = find.split('\n').map((line) => line + '   ').join('\r\n');
            assert.equal(countHits(source, variant), 1,
                'a CRLF + trailing-space copy of anchor "' + entry.id + '" block ' + (position + 1) +
                ' must still hit once; the normalization rule (#2 in inject.mjs) is what makes it');

            const injections = [{
                id: entry.id + '-crlf',
                file: entry.file,
                find: entry.find.map((block, index) => (index === position ? variant : block)),
                replace: entry.replace,
                enabled: true
            }];
            const result = applyInjections(source, injections);
            assert.equal(result.includes('\r'), false,
                'the text handed to the bundler is normalized: no CR may survive into the bundle');
            assert.equal(countHits(source, find), 1, 'and the plain LF form still hits one place');
        }
    }
});
