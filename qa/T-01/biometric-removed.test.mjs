// Unit case T-01 - the biometric lock is gone (job `remove-biometric-lock`).
//
// This is a DELETION, so almost every assertion here says that something is NOT there any more. That
// is the whole reason the file exists: a check that merely stops asserting a capability leaves nothing
// behind, and the capability can come back without a red anywhere.
//
// What the user decided (PRD v1, goal 1-3): the app opens straight into the note library (the
// last-opened note, or the tree), it no longer asks the system for `ohos.permission.ACCESS_BIOMETRIC`,
// and the page<->host channel no longer carries an `authenticate` capability. The three remaining
// capabilities - `pickImage`, `writeClipboard`, `share` - stay exactly as they were.
//
// Two layers are measured, the same two every other channel case measures:
//   - the pure half, `entry/src/main/ets/core/kit-shape.ts`, imported by plain Node with the types
//     stripped (see `qa/T-12/kit-shape.test.mjs`);
//   - the page-side mirror, `compatibility/overlay/standalone/40-bridge-kit.js`, imported under Node
//     where `install()` changes nothing without a `window` (see `qa/T-28/bridge-kit-narrowing.test.mjs`).
// Text files that plain Node cannot load (`host/KitRouter.ets`, `module.json5`) are read as text and
// asserted on, which is how this suite checks host wiring (`qa/T-09/host-http.test.mjs`).
//
// Red first: when this case was written `authenticate` was still in both closed sets, the four product
// files still existed, and `module.json5` still requested the biometric permission - so the cases below
// reported exactly those facts. The DoD item each case belongs to is named in its title.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import * as shape from '../../entry/src/main/ets/core/kit-shape.ts';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, '..', '..');
const etsRoot = join(repoRoot, 'entry', 'src', 'main', 'ets');
const kitShapePath = join(etsRoot, 'core', 'kit-shape.ts');
const routerPath = join(etsRoot, 'host', 'KitRouter.ets');
const gluePath = join(repoRoot, 'compatibility', 'overlay', 'standalone', '40-bridge-kit.js');
const moduleJsonPath = join(repoRoot, 'entry', 'src', 'main', 'module.json5');
const stringJsonPath = join(repoRoot, 'entry', 'src', 'main', 'resources', 'base', 'element', 'string.json');

/** The four product files the deletion takes away entirely, by the path each one is known by. */
const RETIRED_FILES = [
    join(etsRoot, 'core', 'auth-gate.ts'),
    join(etsRoot, 'host', 'kit', 'UserAuth.ets'),
    join(repoRoot, 'compatibility', 'overlay', 'standalone', '80-auth-gate.js'),
    join(repoRoot, 'compatibility', 'overlay', 'standalone', '81-auth-gate.css')
];

/** The three capabilities that stay, in each file's own order. `authenticate` is not one of them. */
const SURVIVING_METHODS = ['pickImage', 'writeClipboard', 'share'];

/** Comment text may name things the code may not, so every source assertion strips comments first. */
function stripComments(source) {
    return source
        .replace(/\/\*[\s\S]*?\*\//g, ' ')
        .replace(/(^|[^:\\])\/\/.*$/gm, '$1');
}

/**
 * `module.json5` as an object: block comments and `//` lines stripped, which is what JSON5 wants here.
 *
 * The manifest keeps its history in comments, so a case that matched inside one would count a sentence
 * as a declaration. Where the raw text matters it is read separately below.
 */
function manifest() {
    assert.ok(existsSync(moduleJsonPath), 'the manifest is missing: ' + moduleJsonPath);
    return JSON.parse(stripComments(readFileSync(moduleJsonPath, 'utf8')));
}

let glue = null;

/** The page glue, imported once. Importing it must not touch a page (that is T-12's own case). */
async function loadGlue() {
    if (glue === null) {
        glue = await import(pathToFileURL(gluePath).href);
    }
    return glue;
}

// ---------------------------------------------------------------------------
// DoD 4 - the page cannot ask for `authenticate` any more
// ---------------------------------------------------------------------------

test('DoD 4: `authenticate` is refused by name, and refused as E_INVALID_REQUEST', () => {
    let thrown = null;
    try {
        shape.parseKitCall('authenticate', '{"title":"x"}');
    } catch (error) {
        thrown = error;
    }
    assert.notEqual(thrown, null,
        'parseKitCall still ACCEPTED an `authenticate` call: the capability has to leave the closed ' +
        'set, not merely stop being dispatched, or a page keeps a name the host once honoured');
    assert.match(thrown.message, /^E_INVALID_REQUEST: /,
        'a name the channel never had is E_INVALID_REQUEST (§C-notes: "never existed" is not ' +
        '"not built yet"), never E_UNAVAILABLE and never E_TIMEOUT: ' + thrown.message);
    assert.equal(/E_UNAVAILABLE|E_TIMEOUT/.test(thrown.message), false,
        'the refusal must not borrow another capability\'s vocabulary: ' + thrown.message);
});

// ---------------------------------------------------------------------------
// DoD 3 - the two closed sets converge on the same three names
// ---------------------------------------------------------------------------

test('DoD 3: the host closed set is exactly the three surviving capabilities', () => {
    assert.deepEqual([...shape.KIT_METHODS], SURVIVING_METHODS,
        'KIT_METHODS is what `parseKitCall` dispatches on; a fourth name here is a capability that ' +
        'still reaches an implementation');
});

test('DoD 3: the page closed set is the same three, and the page glue offers no sixth entry', async () => {
    const overlay = await loadGlue();
    assert.deepEqual([...overlay.METHODS], SURVIVING_METHODS,
        'the page side is a mirror of `KIT_METHODS` (two copies, one closed set): the two lists must ' +
        'be equal name for name, in the same order');
    assert.deepEqual([...overlay.METHODS], [...shape.KIT_METHODS],
        'the two copies have to agree with each other, not only with this case');
    assert.equal('authenticate' in overlay.kit, false,
        'a method on the page that can only ever answer a refusal is a capability that looks present ' +
        'and is not');
    for (const method of SURVIVING_METHODS) {
        assert.equal(typeof overlay.kit[method], 'function',
            method + ' must stay a callable property: the deletion takes one capability, not the channel');
    }
});

// ---------------------------------------------------------------------------
// DoD 5 - the four product files are really gone
// ---------------------------------------------------------------------------

test('DoD 5: the four files the lock lived in no longer exist', () => {
    for (const path of RETIRED_FILES) {
        assert.equal(existsSync(path), false,
            'this file is the biometric lock (the pure gate, the system prompt, the panel and its ' +
            'stylesheet) and has to be deleted, not emptied: ' + path);
    }
});

// ---------------------------------------------------------------------------
// DoD 2 - the permission is not in the bundle
// ---------------------------------------------------------------------------

test('DoD 2: the manifest requests the network and nothing else', () => {
    const requested = manifest().module.requestPermissions.map((entry) => entry.name);
    assert.deepEqual(requested, ['ohos.permission.INTERNET'],
        'sync needs the network; the biometric permission existed only for the lock that is gone, and ' +
        'it is granted at install time, so leaving it declared keeps it in the bundle\'s install info');
});

test('DoD 2: neither the permission name nor its reason resource survives', () => {
    const moduleRaw = readFileSync(moduleJsonPath, 'utf8');
    for (const name of ['ACCESS_BIOMETRIC', 'permission_access_biometric_reason']) {
        assert.equal(moduleRaw.includes(name), false,
            '"' + name + '" still appears in module.json5 - in the declaration or in the comment that ' +
            'explains it. Both go: a comment that keeps the story is how a withdrawn declaration looks ' +
            'present to the next reader');
    }
    // The module's own string resource file goes with the reason it held. Both an empty array and an
    // empty object are refused by the resource compiler - `11203005 The array or object node 'string'
    // cannot be empty`, `11203006 The node 'root' ... can only have one member` - while an absent
    // file builds (measured; ADR 0001 and the correction on this task row). So "file present, empty"
    // is not a state this app can be in, and the assertion is that the file is gone.
    assert.equal(existsSync(stringJsonPath), false,
        'the module string resource file still exists: ' + stringJsonPath + '. Its only entry was the ' +
        'biometric reason, and an empty one does not compile, so it has to be deleted');
});

// ---------------------------------------------------------------------------
// DoD 6 - what the channel still needs is still there
// ---------------------------------------------------------------------------

test('DoD 6: the names that survive the deletion still exist', () => {
    assert.equal(shape.E_CANCELLED, 'E_CANCELLED',
        'E_CANCELLED is NOT part of the lock\'s vocabulary: `host/kit/PickImage.ets` answers a closed ' +
        'picker with it, so withdrawing it would break a capability that stays');
    assert.equal(typeof shape.proxyPermission, 'function',
        'the proxy permission is what keeps `__kitProxy` off any document but the loopback origin');
    assert.equal(typeof shape.firstAnswerBounded, 'function', 'one answer per call is still the rule');
    assert.equal(typeof shape.MAX_ANSWERED_IDS, 'number', 'and the answer book is still bounded');
    assert.equal(typeof shape.MAX_ANSWER_CHARS, 'number', 'and an answer still has a ceiling');
    const source = readFileSync(kitShapePath, 'utf8');
    assert.match(source, /export interface AnswerBook/,
        'the bounded answer book is a declared interface; plain Node cannot see a type, so this is a ' +
        'source assertion');
});

test('DoD 6: the router still dispatches the three capabilities and still refuses an unknown name', () => {
    assert.ok(existsSync(routerPath), 'the router is missing: ' + routerPath);
    const code = stripComments(readFileSync(routerPath, 'utf8'));
    const dispatched = [...code.matchAll(/call\.method === KIT_METHOD_[A-Z_]+/g)].map((each) => each[0]);
    assert.deepEqual(dispatched,
        ['call.method === KIT_METHOD_WRITE_CLIPBOARD', 'call.method === KIT_METHOD_PICK_IMAGE',
            'call.method === KIT_METHOD_SHARE'],
        'three branches, one per surviving capability, and no branch for the deleted one');
    assert.match(code, /E_UNAVAILABLE, 'no implementation for "/,
        'the fallback for a name the parser let through has to stay: it is what makes a drift between ' +
        'the two closed sets visible instead of silent');
});

// ---------------------------------------------------------------------------
// The deletion did not leave a second copy of the decision behind
// ---------------------------------------------------------------------------

test('DoD 2/5: the page glue and the router do not import the files that were deleted', async () => {
    // The one import that would keep the lock alive without a single failing assertion elsewhere: an
    // overlay script still injected into the page, or a host file still importing the gate.
    const glueSource = readFileSync(gluePath, 'utf8');
    for (const name of ['auth-gate', '/UserAuth']) {
        assert.equal(glueSource.includes(name), false,
            'the page glue still names "' + name + '": it would keep a door open to the panel that ' +
            'was deleted');
    }
    const routerCode = stripComments(readFileSync(routerPath, 'utf8'));
    assert.equal(routerCode.includes('UserAuth'), false,
        'the router still imports the deleted `host/kit/UserAuth.ets`, which does not compile');
});
