// Case T-13 - `findHap` must call a HAP "signed" only when `signed.hap` stands behind a separator.
//
// Why this case exists. `findHap` (build-hap.mjs:384-398) picks the HAP that `build-hap.mjs` and
// `build-app.mjs` print, and only the signed one can be installed. Its preference was written as
//
//     /signed\.hap$/i
//
// which is a suffix test, not a name test: `entry-default-unsigned.hap` ends with `signed.hap` too,
// so BOTH files pass the filter and the answer is whichever one `readdir` happened to list first.
// On this machine that is the signed one, because NTFS answers in directory-index order and `signed`
// sorts before `unsigned` - so the defect is invisible here and real everywhere else, where a
// directory's order is not promised by anything. The same shape was already caught once in
// `findApp`, by handing it a directory order that is hostile to the preference; that is exactly the
// seam this case uses (`findHap` has taken `list = readdirSync` since it was written, so no new
// parameter is introduced and no other line of the file moves). CRD 0003.
//
// What this case deliberately does NOT prove: that a real `assembleHap` writes both HAPs, and that
// the printed line reaches somebody's device. Only a build can show that (qa/gaps.md G6 keeps builds
// out of the suite), and T-01's case already guards the printed HAP line end to end.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, '..', '..', '..');
const buildHapPath = join(repoRoot, 'compatibility', 'build', 'build-hap.mjs');

async function loadBuildHap() {
    assert.ok(existsSync(buildHapPath),
        'compatibility/build/build-hap.mjs does not exist: there is no HAP finder to judge');
    return import(pathToFileURL(buildHapPath).href);
}

test('findHap prefers the signed HAP on a hostile order, and only a separator makes a HAP signed', async () => {
    const { findHap } = await loadBuildHap();

    // The export's shape is part of what this task must not change (HLD §4 item 4): the reader is
    // already a parameter with a default, so the fix is one regular expression and nothing else.
    // `Function.length` counts the parameters before the first default - one of them, `directory`.
    assert.equal(findHap.length, 1,
        'the export is still `findHap(directory, list = readdirSync)` - the fix adds no parameter and '
        + 'removes none');

    const outputs = mkdtempSync(join(tmpdir(), 'tn-find-hap-'));
    try {
        // The directory `assembleHap` really leaves behind: two HAPs, and things that are not HAPs.
        mkdirSync(join(outputs, 'mapping'));
        writeFileSync(join(outputs, 'pack.info'), '{}');
        writeFileSync(join(outputs, 'entry-default-unsigned.hap'), 'unsigned bytes');
        writeFileSync(join(outputs, 'entry-default-signed.hap'), 'signed bytes');

        assert.equal(findHap(outputs), join(outputs, 'entry-default-signed.hap'),
            'on this machine\'s directory order the signed HAP is the one reported');

        // ... and that line alone proves nothing about the preference: NTFS lists `signed` before
        // `unsigned`, so a `findHap` that simply took `candidates[0]` would also pass it, and so does
        // the suffix match this case exists to catch. The order is what decides, so it is injected.
        const hostile = () => ['entry-default-unsigned.hap', 'entry-default-signed.hap'];
        assert.equal(findHap(outputs, hostile), join(outputs, 'entry-default-signed.hap'),
            'the signed HAP wins on its own merit, not because the filesystem listed it first; got '
            + JSON.stringify(findHap(outputs, hostile)));

        // The task row's own pair of names, in the order that is hostile to the preference.
        assert.equal(findHap(outputs, () => ['x-unsigned.hap', 'x-signed.hap']), join(outputs, 'x-signed.hap'),
            'with `x-unsigned.hap` listed first, `x-signed.hap` is still the one reported; got '
            + JSON.stringify(findHap(outputs, () => ['x-unsigned.hap', 'x-signed.hap'])));

        // Only the unsigned HAP: it cannot be installed, but it is the only answer there is, and
        // naming it beats reporting nothing (the comment above `findHap` says the same).
        assert.equal(findHap(outputs, () => ['x-unsigned.hap']), join(outputs, 'x-unsigned.hap'),
            'with no signed HAP on disk the unsigned one is named rather than silently dropped');

        // The separator is the whole point: `xsigned.hap` carries the letters but not the delimiter,
        // so it is not a signed artifact. With neither name signed, the first candidate stands - and
        // a name-only suffix test would hand back `xsigned.hap` from this order instead.
        assert.equal(findHap(outputs, () => ['x-unsigned.hap', 'xsigned.hap']), join(outputs, 'x-unsigned.hap'),
            '`xsigned.hap` has no separator before `signed`, so it is not preferred over the file '
            + 'listed before it; got ' + JSON.stringify(findHap(outputs, () => ['x-unsigned.hap', 'xsigned.hap'])));

        // Nothing to report, said as `null` in both shapes: no `.hap` at all, and no directory yet.
        assert.equal(findHap(outputs, () => ['pack.info', 'mapping']), null,
            'a directory holding no .hap reports none, whatever else is lying there');
        assert.equal(findHap(join(outputs, 'no-such-directory')), null,
            'a checkout that has never been built has no outputs directory, and that is not a stack trace');
    } finally {
        rmSync(outputs, { recursive: true, force: true });
    }
});
