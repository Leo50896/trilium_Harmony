// T-13 DoD 2,3 — a HAP is signed only behind a separator, and the choice must not depend on the
// order a directory happens to answer in; the export's signature is unchanged.
//
// Why this case exists, next to the engineer's case-01 and the four `findHap` assertions in
// `qa/T-05/build-hap.test.mjs`. Those two answer "which file is preferred on this machine" and
// "with only the unsigned one on disk, name it". Neither of them puts the two HAPs through the
// order that is *not* what NTFS gives here, in both directions, and neither pins the name shape at
// the string's start. That is the whole defect CRD 0003 records: `/signed\.hap$/i` was a suffix
// test, so `entry-default-unsigned.hap` passed it too, and the answer came down to `readdir`
// order — which nothing promises. NTFS lists `signed` before `unsigned`, so on this machine the
// bug is invisible; an injected `list` is the only seam that can show it (findHap has taken
// `list = readdirSync` since it was written, so this case introduces no parameter).
//
// DoD 2 is `/(?:^|[-_.])signed\.hap$/i`: the three separators named there, or the start of the
// string, and nothing else. DoD 3 names the hostile order `['x-unsigned.hap','x-signed.hap']`, the
// only-unsigned case, and `null` for "no .hap" and for a directory that was never built. This case
// adds the boundaries DoD 3 does not spell out: the reverse order, the string-start name, the
// DO-NOT-SELECT-the-unsigned invariant stated as an assertion of its own, and the export's declared
// parameter list (HLD §4 item 4: the fix is one regular expression, so the signature must not move).
//
// What this case deliberately does NOT prove: that `assembleHap` really writes both HAPs where
// `findHap` looks, and that the printed path reaches a device. Only a build can show that, and
// qa/gaps.md G6 keeps builds out of the suite; T-01's case guards the printed HAP line end to end.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, '..', '..', '..');
const buildHapPath = join(repoRoot, 'compatibility', 'build', 'build-hap.mjs');

async function loadFindHap() {
    assert.ok(existsSync(buildHapPath),
        'compatibility/build/build-hap.mjs does not exist: there is no HAP finder to judge');
    const module = await import(pathToFileURL(buildHapPath).href);
    assert.equal(typeof module.findHap, 'function',
        'build-hap.mjs still exports `findHap` by that name: build-standalone.mjs and this suite '
        + 'both call it');
    return module.findHap;
}

// The directory `assembleHap` writes into (`build-hap.mjs:59`). Every assertion below uses an
// injected `list`, which is deliberately a list of names only, so this directory does not have to
// exist for them to run - and it must not be created by a test.
const outputsDir = join(repoRoot, 'entry', 'build', 'default', 'outputs', 'default');

test('the signed HAP wins in BOTH orders, and a signed file is never traded for the unsigned one', async () => {
    const findHap = await loadFindHap();

    const signedPath = join(outputsDir, 'x-signed.hap');
    const unsignedPath = join(outputsDir, 'x-unsigned.hap');

    // DoD 3's named pair, in the order hostile to the preference...
    assert.equal(findHap(outputsDir, () => ['x-unsigned.hap', 'x-signed.hap']), signedPath,
        'listed unsigned-first, `x-signed.hap` is still the one reported; got '
        + JSON.stringify(findHap(outputsDir, () => ['x-unsigned.hap', 'x-signed.hap'])));

    // ... and the same pair the other way round. The engineer's case-01 pins only the hostile
    // direction, so a rule that happened to special-case "signed when it is listed second" would
    // still pass there. Both directions are the statement "order does not decide".
    assert.equal(findHap(outputsDir, () => ['x-signed.hap', 'x-unsigned.hap']), signedPath,
        'listed signed-first, `x-signed.hap` is still the one reported; got '
        + JSON.stringify(findHap(outputsDir, () => ['x-signed.hap', 'x-unsigned.hap'])));

    // The invariant said on its own, because "the answer was the signed path" and "the answer was
    // never the unsigned path" are the same claim only while the two paths differ - which they do,
    // and a case that stops asserting it is the case that lets someone "simplify" the regex back to
    // a suffix test, where the order decides and the unsigned HAP wins half the time.
    const hostileOrders = [
        ['entry-default-unsigned.hap', 'entry-default-signed.hap'],
        ['entry-default-signed.hap', 'entry-default-unsigned.hap'],
        ['pack.info', 'entry-default-unsigned.hap', 'mapping', 'entry-default-signed.hap'],
        ['x-unsigned.hap', 'y-unsigned.hap', 'z-signed.hap'],
        ['a.hap', 'b-unsigned.hap', 'c_signed.hap']
    ];
    for (const order of hostileOrders) {
        const chosen = findHap(outputsDir, () => order);
        assert.notEqual(chosen, join(outputsDir, order.find((name) => /unsigned\.hap$/i.test(name))),
            'with a signed HAP in the list, the unsigned one is never selected; order '
            + JSON.stringify(order) + ' got ' + JSON.stringify(chosen));
        assert.equal(chosen, join(outputsDir, order.find((name) => /(?:^|[-_.])signed\.hap$/i.test(name))),
            'with a signed HAP in the list, it is the one selected; order '
            + JSON.stringify(order) + ' got ' + JSON.stringify(chosen));
    }

    // Only the unsigned HAP: it cannot be installed, but it is the only answer there is, and naming
    // it beats reporting nothing (`findHap`'s comment says the same). DoD 3 names this one.
    assert.equal(findHap(outputsDir, () => ['x-unsigned.hap']), unsignedPath,
        'with no signed HAP at all, the unsigned one is named rather than silently dropped; got '
        + JSON.stringify(findHap(outputsDir, () => ['x-unsigned.hap'])));
    assert.equal(findHap(outputsDir, () => ['x-unsigned.hap', 'x-unsigned.hap']), unsignedPath,
        'the same file listed twice is still just the unsigned answer, not a signed one');

    // The other two candidates that are not HAPs must not be mistaken for the answer, and the
    // signed one must still be found across them.
    assert.equal(findHap(outputsDir, () => ['pack.info', 'mapping', 'x-signed.hap', 'x-unsigned.hap']),
        signedPath,
        'entries that are not .hap are filtered before the preference is applied; got '
        + JSON.stringify(findHap(outputsDir, () => ['pack.info', 'mapping', 'x-signed.hap', 'x-unsigned.hap'])));
});

test('only a separator (or the string start) makes a HAP signed, "nothing" is null, and the signature did not move', async () => {
    const findHap = await loadFindHap();

    // DoD 2: `(?:^|[-_.])` - the start of the string is a boundary too, so a file that is *called*
    // `signed.hap` is a signed artifact. Nothing else in this suite checks the `^` branch: drop it
    // and `signed.hap` stops being recognised, silently, because the real outputs name is
    // `entry-default-signed.hap`.
    assert.equal(findHap(outputsDir, () => ['signed.hap', 'x-unsigned.hap']),
        join(outputsDir, 'signed.hap'),
        '`signed.hap` at the start of the string is a signed HAP; got '
        + JSON.stringify(findHap(outputsDir, () => ['signed.hap', 'x-unsigned.hap'])));
    assert.equal(findHap(outputsDir, () => ['x-unsigned.hap', 'signed.hap']),
        join(outputsDir, 'signed.hap'),
        'and it wins even when it is listed second; got '
        + JSON.stringify(findHap(outputsDir, () => ['x-unsigned.hap', 'signed.hap'])));

    // The `i` flag DoD 2 writes is load-bearing: the candidates are lower-cased for the `.hap`
    // filter, but the name itself is not, so a store script that upper-cases a build product must
    // still be recognised as signed.
    assert.equal(findHap(outputsDir, () => ['x-UNSIGNED.HAP', 'x-SIGNED.HAP']),
        join(outputsDir, 'x-SIGNED.HAP'),
        'the `i` in the DoD\'s regex means an upper-case name is still a signed HAP; got '
        + JSON.stringify(findHap(outputsDir, () => ['x-UNSIGNED.HAP', 'x-SIGNED.HAP'])));

    // A name that carries the letters but not the delimiter is not signed. With no signed HAP in
    // the list, the first candidate stands - and a bare suffix test would hand back `xsigned.hap`
    // from this order instead. (`x_signed.hap` and `x.signed.hap` are the two separators DoD 2
    // adds on top of the hyphen; both must reach the signed branch.)
    assert.equal(findHap(outputsDir, () => ['x-unsigned.hap', 'xsigned.hap']),
        join(outputsDir, 'x-unsigned.hap'),
        '`xsigned.hap` has no separator before `signed`, so it is not signed; got '
        + JSON.stringify(findHap(outputsDir, () => ['x-unsigned.hap', 'xsigned.hap'])));
    assert.equal(findHap(outputsDir, () => ['x_unsigned.hap', 'x_signed.hap']),
        join(outputsDir, 'x_signed.hap'),
        '`_` is one of the separators DoD 2 names; got '
        + JSON.stringify(findHap(outputsDir, () => ['x_unsigned.hap', 'x_signed.hap'])));
    assert.equal(findHap(outputsDir, () => ['x.unsigned.hap', 'x.signed.hap']),
        join(outputsDir, 'x.signed.hap'),
        '`.` is one of the separators DoD 2 names; got '
        + JSON.stringify(findHap(outputsDir, () => ['x.unsigned.hap', 'x.signed.hap'])));

    // "Nothing to report" is `null` in both shapes, and a directory that was never built is one of
    // them - that is what a first checkout looks like, and DoD 3 says so. Both go through the
    // DEFAULT reader here, so they also prove the default is still `readdirSync` and that it is
    // still caught rather than thrown.
    assert.equal(findHap(join(repoRoot, 'entry', 'build', 'default', 'outputs', 'no-such-build')), null,
        'a checkout that has never been built has no outputs directory, and that is null, not a '
        + 'stack trace');

    const outputs = mkdtempSync(join(tmpdir(), 'tn-find-hap-boundary-'));
    try {
        mkdirSync(join(outputs, 'mapping'));
        writeFileSync(join(outputs, 'pack.info'), '{}');
        assert.equal(findHap(outputs), null,
            'a real outputs directory holding no .hap reports none; got '
            + JSON.stringify(findHap(outputs)));
        assert.deepEqual(readdirSync(outputs).sort(), ['mapping', 'pack.info'],
            'and it reports none without deleting or creating anything while it looks');
    } finally {
        rmSync(outputs, { recursive: true, force: true });
    }

    // HLD §4 item 4 / DoD 2: the fix is one regular expression. The signature is checked as the
    // parameter LIST, not only as `Function.length`, because `length` counts the parameters before
    // the first default: `findHap(directory, list = readdirSync)` has two declared parameters and
    // `findHap.length === 1`. Both are asserted so that neither way of moving the seam passes -
    // a third parameter, or a default that disappears (which would raise `length` to 2 and break
    // every caller that relies on the injected reader being optional).
    const declared = /^function\s*findHap\s*\(([^)]*)\)/.exec(findHap.toString());
    assert.ok(declared, 'findHap is still a named function declaration, so its parameter list can '
        + 'be read: got ' + JSON.stringify(findHap.toString().slice(0, 80)));
    assert.deepEqual(declared[1].split(',').map((parameter) => parameter.trim()), ['directory', 'list = readdirSync'],
        'the signature is unchanged - still `findHap(directory, list = readdirSync)`; got '
        + JSON.stringify(declared[1]));
    assert.equal(findHap.length, 1,
        'one parameter before the first default, so `findHap.length` is 1 - a second required '
        + 'parameter would raise it to 2 and break every caller that injects no reader');
});
