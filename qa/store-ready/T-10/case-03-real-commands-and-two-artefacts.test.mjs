// T-10 DoD 2,4 — the manual's command and key names are this repository's own, and its two artifacts never swap roles.
//
// T-10 DoD 2 puts seven steps in `docs/store/signing.md`; the fifth fills `signingConfigs` and the sixth runs
// the packaging command. T-10 DoD 4 then pins what those steps point at: the packaging command is
// `node compatibility/build/build-app.mjs`, debug signing is not release signing, `.app` cannot sideload
// (`code:9568320`), and the HAP tried on the device is not the `.app` that is uploaded.
//
// Both items fail the same way while looking finished: every word of the manual can be true of *some* signing
// setup and false of this repository. An invented key in step 5, a command naming a path no checkout has, an
// artifact name hvigor does not produce, the two artifacts given each other's sentences — each reads perfectly
// and hands the reader the wrong file an hour later, in the AGC console.
//
// So this case cross-checks the manual against the repository's own files, and that is the only observation it
// makes. What it deliberately does NOT repeat from `case-01`:
//   * `case-01` counts the seven step headings, the three labels per step, the absence of secret material and
//     the presence of the required sentences. It asserts that words are there.
//   * this case asserts *identity*: the keys step 5 shows are the keys `build-profile.json5` has; each of the
//     file's two blocks is printed with that block's own three files and alias; the command names a file that
//     exists; both artifact paths are the ones `build-app.mjs` writes for this product; and no sentence gives
//     an artifact the other one's role.
//   * where the two touch — `code:9568320` — the claim differs. `case-01` asks whether the code is written
//     down. This case asks whether the command carrying it targets the real `.app`: a manual that pasted the
//     error text but aimed it at the HAP would be worse than one that omitted it.
//
// The file carries two `signingConfigs` blocks (`default` for debug material, `release` for release material)
// and `products[0].signingConfig` names which one signs. So the block this case compares the manual against is
// the one that name selects — never `signingConfigs[0]`, which is the debug block.
//
// Traceability, one line per assertion group: DoD 2 → tests 1 and 2 (the command, the seven `signingConfigs`
// keys, both blocks the file has, and the `signingConfig` name that selects one of them); DoD 4 → tests 3 and 4
// (both artifact paths, and the two roles).
//
// Scope: `docs/store/signing.md` only, T-10's own product. Whether *other* M3 documents repeat the two roles
// wrongly is the submission checklist's job (M3-07 / T-12), not this file's; naming that here keeps this case
// from going red on a document another task is still writing.
//
// Nothing here runs a build: qa/gaps.md G6 keeps builds out of the shared suite, and T-10 holds no build token.
// The two pure functions `buildAppArgs()` and `repositoryLayout()` come from `compatibility/build/build-app.mjs`
// the same way T-01's cases import them — no spawn, no probe, no write. Everything else is text.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { basename, dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, '..', '..', '..');

/** The one document this case is about (T-10's `Files it owns`). */
const manualPath = join(repoRoot, 'docs', 'store', 'signing.md');

/** The file step 5 tells the reader to edit, and the file it tells them not to. */
const rootProfilePath = join(repoRoot, 'build-profile.json5');
const entryProfilePath = join(repoRoot, 'entry', 'build-profile.json5');

/** The command steps 0 and 6 are about, and the pure functions that name its product and its directories. */
const buildAppPath = join(repoRoot, 'compatibility', 'build', 'build-app.mjs');

// ---------------------------------------------------------------------------
// reading, and the one normalisation every path comparison needs
// ---------------------------------------------------------------------------

/**
 * A path or a path written in the manual, with the separator question removed.
 *
 * The manual is written for Windows, so it mixes the two: `build\outputs\default\` in a PowerShell transcript,
 * `D:/trilium_key/trilium_release.cer` in a form a reader can paste. Two strings that differ only in separator
 * name the same file, and a case that reddened on that would be teaching the reader to distrust a correct
 * document.
 */
function normalize(path) {
    return path.replace(/\\/g, '/');
}

/**
 * `normalize` for a value that may be missing.
 *
 * The per-block comparison walks keys the manual is not guaranteed to have printed, and `normalize(undefined)`
 * is a `TypeError` — a crash that names no block, no key and no file. A missing value stays missing here and is
 * compared as missing, so the failure says "the manual gives this as undefined" instead.
 */
function normalizeValue(value) {
    return typeof value === 'string' ? normalize(value) : value;
}

/** A repository file as UTF-8 text, with a message that says which file and why it is needed. */
function readText(path, what) {
    assert.equal(existsSync(path), true,
        what + ' does not exist: ' + normalize(relative(repoRoot, path)) + '. '
        + 'The task row puts it in this repository, and the manual is read against it');
    return readFileSync(path, 'utf8');
}

/**
 * The subset of JSON5 the two `build-profile.json5` files and the manual's step-5 block actually use:
 * `//` and `/* *\/` comments, unquoted keys, trailing commas.
 *
 * A scanner rather than a regular expression, because `//` inside a string is not a comment and one of the two
 * files in this repository carries a `//` comment between two array entries. The rest is three replaces over a
 * comment-free string, which is safe here: nothing in these files has `",}"` or `'{'` inside a value.
 */
function stripJson5Comments(text) {
    let out = '';
    let inString = false;
    let escaped = false;
    for (let index = 0; index < text.length; index++) {
        const char = text[index];
        if (inString) {
            out += char;
            if (escaped) {
                escaped = false;
            } else if (char === '\\') {
                escaped = true;
            } else if (char === '"') {
                inString = false;
            }
            continue;
        }
        if (char === '"') {
            inString = true;
            out += char;
            continue;
        }
        if (char === '/' && text[index + 1] === '/') {
            while (index < text.length && text[index] !== '\n') {
                index++;
            }
            out += '\n';
            continue;
        }
        if (char === '/' && text[index + 1] === '*') {
            index += 2;
            while (index < text.length && !(text[index] === '*' && text[index + 1] === '/')) {
                index++;
            }
            index++;
            continue;
        }
        out += char;
    }
    return out;
}

/** One JSON5 object as a JavaScript value. */
function readJson5(text, what) {
    const body = stripJson5Comments(text)
        .trim()
        .replace(/([,{[]\s*)([A-Za-z_$][\w$]*)(\s*:)/g, '$1"$2"$3')
        .replace(/,(\s*[}\]])/g, '$1');
    try {
        return JSON.parse(body);
    } catch (error) {
        assert.fail(what + ' is not readable as the JSON5 subset this case parses ('
            + (error?.message ?? String(error)) + '). The manual\'s key names are compared against this file, '
            + 'so a file the case cannot read is a red rather than a pass it did not earn');
    }
}

/** The manual, as text. Its BOM/LF hygiene is `case-01`'s assertion; here it only has to be readable. */
function manualText() {
    return readText(manualPath, 'docs/store/signing.md');
}

/** Every fenced block in the manual, in document order, without the fence lines. */
function fencedBlocks(text) {
    return [...text.matchAll(/```[a-zA-Z0-9]*\r?\n([\s\S]*?)```/g)].map((match) => match[1]);
}

/** `compatibility/build/build-app.mjs` loaded as a module, once. */
let buildAppModule = null;
async function loadBuildApp() {
    if (buildAppModule === null) {
        assert.equal(existsSync(buildAppPath), true,
            'compatibility/build/build-app.mjs does not exist, so the command the manual pins as the only way '
            + 'to a release `.app` names nothing. T-10 DoD 4 makes that command the manual\'s subject');
        buildAppModule = await import(pathToFileURL(buildAppPath).href);
    }
    return buildAppModule;
}

// ---------------------------------------------------------------------------
// 1. the packaging command is this repository's, spelled the one way it has
// ---------------------------------------------------------------------------

test('T-10 DoD 2: the packaging command is the real file, and no other spelling of it appears', () => {
    const text = manualText();
    const flat = text.replace(/\s+/g, ' ');

    // --- a) the command, verbatim, on a line of its own so it can be copied out of the page ----------------
    const verbatim = text.split('\n').filter((line) => line.trim() === 'node compatibility/build/build-app.mjs');
    assert.ok(verbatim.length >= 1,
        'docs/store/signing.md has no line that is exactly `node compatibility/build/build-app.mjs`. The row '
        + 'pins that command as the one that produces the package (DoD 4), and step 6 is the step that runs it. '
        + 'A command welded into a sentence is one the reader retypes, and the two ways to retype it wrong '
        + '(a missing directory, the wrong extension) are exactly what the next two assertions watch');

    // --- b) every `node <file>.mjs` in the manual names a file this checkout has ---------------------------
    const nodeCommands = [...text.matchAll(/\bnode\s+([A-Za-z0-9_./\\-]+\.mjs)/g)].map((match) => match[1]);
    assert.ok(nodeCommands.length >= 3,
        'the manual only spells ' + nodeCommands.length + ' `node …mjs` command(s) ('
        + JSON.stringify(nodeCommands) + '). The manual is built on three of them — the prerequisite, the '
        + 'packaging command, and the package check — and a manual that names fewer is one where a step has '
        + 'lost its command');
    for (const command of nodeCommands) {
        assert.equal(existsSync(join(repoRoot, command)), true,
            'the manual tells the reader to run `node ' + command + '`, and this checkout has no '
            + normalize(command) + '. A documented command whose path does not exist is worse than no command: '
            + 'the reader retries it, greps for the file, and concludes their checkout is broken');
    }

    // --- c) no phantom spelling of build-app: wrong directory, or wrong extension ---------------------------
    // A bare `build-app.mjs` in prose is fine (the manual is about that file). A *path* prefix must be the real
    // one, and the extension must be `.mjs`, because `build-app.js` next to a real `build-app.mjs` is a command
    // that runs nothing.
    for (const match of text.matchAll(/([A-Za-z0-9_./\\-]*)(build-app)\.([A-Za-z0-9]+)/g)) {
        const prefix = normalize(match[1]);
        assert.equal(match[3], 'mjs',
            'the manual writes `build-app.' + match[3] + '`. The command is `node compatibility/build/'
            + 'build-app.mjs`; every other extension names a file this repository does not have');
        assert.ok(prefix === '' || prefix === 'compatibility/build/',
            'the manual writes `' + prefix + 'build-app.mjs`. The file is `compatibility/build/build-app.mjs`, '
            + 'and a prefix that is not that one sends the reader to a path this checkout does not have. '
            + 'Found at: ' + JSON.stringify(prefix + 'build-app.mjs'));
    }

    // --- d) the point of the command is still stated: it packages, and the check is a different command ----
    assert.ok(flat.includes('node compatibility/build/inspect-package.mjs'),
        'the manual does not send the reader to `node compatibility/build/inspect-package.mjs` after the '
        + 'packaging command. DoD 4 is about which of the two a reader runs for which question: the build '
        + 'produces the package, the check judges it, and confusing the two is how "it built" becomes "it works"');
});

// ---------------------------------------------------------------------------
// 2. the seven signing keys are the seven this repository really has
// ---------------------------------------------------------------------------

test('T-10 DoD 2: step 5 prints both `signingConfigs` blocks this file has, with each block\'s own paths, and the name `products` selects', () => {
    const text = manualText();
    const flat = text.replace(/\s+/g, ' ');

    // --- the repository's own signing block, and which of its blocks the product selects -------------------
    const profile = readJson5(readText(rootProfilePath, 'build-profile.json5'), 'build-profile.json5');
    assert.equal(Array.isArray(profile?.app?.signingConfigs), true,
        'build-profile.json5 has no `app.signingConfigs` array. Step 5 tells the reader to edit that block, so '
        + 'the manual would be pointing at a key this file does not carry');
    const signingConfigs = profile.app.signingConfigs;
    const productRow = profile?.app?.products?.[0];
    assert.equal(typeof productRow, 'object',
        'build-profile.json5 has no `app.products[0]`. The manual says `products` keeps pointing at the signing '
        + 'config\'s name, and that sentence needs a product row to be true of');
    assert.equal(typeof productRow.signingConfig, 'string',
        'build-profile.json5 `products[0].signingConfig` is ' + JSON.stringify(productRow.signingConfig) + ', '
        + 'not a name. That field is the one line step 5 says decides which block signs, so a file without it '
        + 'has no answer to "which block is this build using"');

    // Which block signs is the product's choice, not the array's first element. The file carries `default`
    // (debug material) and `release` (release material), and `products[0].signingConfig` is `"release"`, so
    // reading element 0 here would hold the manual's release block against the debug material and call every
    // correct path in it wrong. Selecting by name is what the manual tells the reader the build does.
    const signingConfig = signingConfigs.find((entry) => entry?.name === productRow.signingConfig);
    assert.equal(typeof signingConfig, 'object',
        'build-profile.json5 `products[0].signingConfig` names ' + JSON.stringify(productRow.signingConfig)
        + ', and no `signingConfigs` entry carries that name. The entries are '
        + JSON.stringify(signingConfigs.map((entry) => entry?.name)) + ', so the build is pointed at a block '
        + 'that is not in the file: nothing it selects can be signed, and the manual has no block this file '
        + 'agrees with to be compared against');
    const material = signingConfig.material;
    assert.equal(typeof material, 'object',
        'the ' + JSON.stringify(signingConfig.name) + ' entry of build-profile.json5 `signingConfigs` — the one '
        + '`products[0].signingConfig` selects — has no `material` object. Step 5 shows the reader a `material` '
        + 'block; if the selected entry has none, the shape the manual teaches is not this repository\'s shape');

    // --- the manual's step-5 block, parsed the same way ----------------------------------------------------
    const block = fencedBlocks(text).find((candidate) => candidate.includes('"signingConfigs"'));
    assert.ok(block !== undefined,
        'docs/store/signing.md has no fenced block containing `"signingConfigs"`. Step 5 has to show the real '
        + 'shape of this repository\'s signing config — the row asks for the key names, and a prose list of '
        + 'three paths is not the file the reader is about to edit');
    const snippet = readJson5('{' + block + '}', 'the manual\'s step-5 `signingConfigs` block');
    assert.equal(Array.isArray(snippet?.signingConfigs), true,
        'the manual\'s step-5 block does not parse as a `signingConfigs` array, so the reader cannot copy it '
        + 'into build-profile.json5');
    // --- a) the manual shows the same blocks the file has, and the selected one is among them --------------
    // Step 5 now documents two blocks side by side, and its whole safety argument is that switching signature
    // is one line in `products` and neither block's values move. That is only checkable while the manual's list
    // of block names is the file's list: a name the manual omits is a block the reader never learns sits beside
    // the one they just filled, and a name it invents is a block they will paste in beside the two real ones.
    const realNames = signingConfigs.map((entry) => entry?.name).sort();
    const shownNames = snippet.signingConfigs.map((entry) => entry?.name).sort();
    assert.deepEqual(shownNames, realNames,
        'the manual\'s step-5 block names ' + JSON.stringify(shownNames) + ', and build-profile.json5 has '
        + JSON.stringify(realNames) + '. The manual tells the reader the file carries these blocks and that the '
        + 'build picks one of them by name; a name in only one of the two lists is a block they cannot fill '
        + '(the manual has it, the build never reads it) or cannot find (the file has it, the page never '
        + 'mentions it)');
    const shown = snippet.signingConfigs.find((entry) => entry?.name === productRow.signingConfig);
    assert.equal(typeof shown, 'object',
        'the manual\'s step-5 block has no `signingConfigs` entry named '
        + JSON.stringify(productRow.signingConfig) + ' — the name `products[0].signingConfig` selects. The '
        + 'manual shows ' + JSON.stringify(shownNames) + ', and the block that actually signs this build is the '
        + 'one the reader has to get right, so it is the one that has to be on the page');
    const shownMaterial = shown.material;
    assert.equal(typeof shownMaterial, 'object',
        'the manual\'s ' + JSON.stringify(shown.name) + ' block has no `material` object — the block a reader '
        + 'copies has to be the block this repository has');

    // --- b) same keys, both directions --------------------------------------------------------------------
    const realKeys = Object.keys(material).sort();
    const shownKeys = Object.keys(shownMaterial).sort();
    const missing = realKeys.filter((key) => !shownKeys.includes(key));
    const phantom = shownKeys.filter((key) => !realKeys.includes(key));
    assert.deepEqual({ missing, phantom }, { missing: [], phantom: [] },
        'the keys in step 5 are not the keys in build-profile.json5: missing '
        + JSON.stringify(missing) + ', not in the file ' + JSON.stringify(phantom) + '. '
        + 'The repository has ' + JSON.stringify(realKeys) + ' and the manual shows '
        + JSON.stringify(shownKeys) + '. A missing key is one the reader never fills (and hvigor then signs '
        + 'with an empty one); a phantom key is one the reader hunts for and cannot find, which is how a '
        + 'correct file gets edited into a broken one');

    // --- c) the shape a reader copies, and the name `products` must keep pointing at ----------------------
    // The block each side is about was already fixed by the two `find`s above (both keyed on
    // `products[0].signingConfig`), so what is left to compare here is the rest of the shape, and the prose
    // that tells the reader which block the build is using.
    assert.equal(shown.type, signingConfig.type,
        'the manual\'s block says `"type": ' + JSON.stringify(shown.type) + '` and this repository\'s says '
        + JSON.stringify(signingConfig.type) + '. The row asks the manual to show the real shape, and the type '
        + 'is part of the shape a reader copies');
    assert.equal(shownMaterial.signAlg, material.signAlg,
        'the manual shows `"signAlg": ' + JSON.stringify(shownMaterial.signAlg) + '` and build-profile.json5 '
        + 'carries ' + JSON.stringify(material.signAlg) + '. The algorithm decides which kind of key the reader '
        + 'has to make in step 4 (an EC key, P-256); a manual that changes it here sends the reader back to '
        + 'the keystore step with the wrong key type and no error that names the cause');

    const productsMention = /products`?\s*[^。；\n]{0,24}?"([^"]+)"/.exec(flat);
    assert.ok(productsMention !== null,
        'the manual never says what `products` points at. Step 5 changes only the `material` block, and the '
        + 'sentence that makes that safe is the one saying `products` keeps naming the same config — without it '
        + 'the reader is editing a block they were not told the build still uses');
    assert.equal(productsMention[1], productRow.signingConfig,
        'the manual says `products` points at ' + JSON.stringify(productsMention[1]) + ', and build-profile.json5 '
        + 'selects ' + JSON.stringify(productRow.signingConfig) + '. These are the same name or the release '
        + 'build signs with the debug block and says `buildMode=release` while doing it');

    // --- d) every block the file has is printed with that block's own three files and alias ----------------
    // Step 5 keeps both blocks in the file at once and says switching signature is one line in `products`, not
    // a value moved from one block to the other. That is only safe while each block the manual prints carries
    // that block's own paths: the two blocks' files have the same names in two directories (`debug/` and
    // `release/`), so the debug `storeFile` pasted into the release block copies without complaint, signs with
    // the debug keystore, and fails at the signing step with a message about the certificate that never names
    // this line. Iterating the file's entries rather than the manual's is deliberate: a block the manual drops
    // entirely is (a)'s finding, and this one is about the blocks the reader is actually handed.
    const shownBlocksByName = new Map(snippet.signingConfigs.map((entry) => [entry?.name, entry]));
    for (const [index, realBlock] of signingConfigs.entries()) {
        const shownBlock = shownBlocksByName.get(realBlock?.name);
        assert.equal(typeof shownBlock, 'object',
            'the manual\'s step-5 block carries no `signingConfigs` entry named ' + JSON.stringify(realBlock?.name)
            + ' (build-profile.json5 entry ' + index + ', `type` ' + JSON.stringify(realBlock?.type) + '). The '
            + 'manual shows ' + JSON.stringify([...shownBlocksByName.keys()]) + '; a block of this file with no '
            + 'counterpart on the page is one the reader cannot check and will not know to keep in step');
        const realMaterial = realBlock?.material ?? {};
        const shownBlockMaterial = shownBlock?.material ?? {};
        for (const key of ['certpath', 'profile', 'storeFile', 'keyAlias']) {
            assert.equal(normalizeValue(shownBlockMaterial[key]), normalizeValue(realMaterial[key]),
                'the manual\'s ' + JSON.stringify(realBlock?.name) + ' block gives `' + key + '` as '
                + JSON.stringify(shownBlockMaterial[key]) + ', and build-profile.json5\'s '
                + JSON.stringify(realBlock?.name) + ' block holds ' + JSON.stringify(realMaterial[key]) + '. '
                + 'Each block names its own certificate, profile, keystore and alias: one of the other block\'s '
                + 'values reads perfectly and signs with the wrong material, and the build fails at signing with '
                + 'a message about the certificate, never about this line');
        }
    }

    // --- e) the block's values are the files step 2, 3 and 4 produce -------------------------------------
    // One alias, one keystore, two keytool commands: the manual says the alias in `signingConfigs` must be the
    // alias the keystore was made with, or the certificate AGC signs will not match the private key.
    const aliases = [...text.matchAll(/-alias\s+([^\s`]+)/g)].map((match) => match[1]);
    assert.ok(aliases.length >= 2,
        'the manual has ' + aliases.length + ' `-alias` in its keytool command(s). Step 4 needs two — the '
        + 'keystore and the certificate request on the same alias — and both are what `keyAlias` has to name');
    for (const alias of aliases) {
        assert.equal(alias, shownMaterial.keyAlias,
            'the keytool command uses `-alias ' + alias + '` and the `signingConfigs` block gives `keyAlias` '
            + JSON.stringify(shownMaterial.keyAlias) + '. When the two differ, the `.cer` AGC signs does not '
            + 'match the private key in the `.p12`, and the build fails at signing with a message about the '
            + 'certificate, not about this line');
    }
    const keystores = [...text.matchAll(/-keystore\s+([^\s`]+)/g)].map((match) => normalize(match[1]));
    assert.ok(keystores.length >= 2,
        'the manual has ' + keystores.length + ' `-keystore` in its keytool command(s). Step 4 needs the '
        + 'keystore named on both commands, and `storeFile` has to be that file');
    for (const keystore of keystores) {
        assert.equal(keystore, normalize(shownMaterial.storeFile),
            'the keytool command writes the keystore at ' + JSON.stringify(keystore) + ' and `storeFile` names '
            + JSON.stringify(shownMaterial.storeFile) + '. The release build reads `storeFile`; a mismatch '
            + 'means it signs with a keystore the reader never made');
    }

    // --- f) the file step 5 sends the reader to is the one that carries the block -------------------------
    // The manual says "仓库根的 build-profile.json5（不是 entry/build-profile.json5）". Both files exist, so the
    // parenthetical is a real fork in the road, and the root one is right only because it is the one with
    // `signingConfigs` in it.
    const entryProfile = readJson5(readText(entryProfilePath, 'entry/build-profile.json5'),
        'entry/build-profile.json5');
    assert.equal(Object.prototype.hasOwnProperty.call(entryProfile, 'signingConfigs'), false,
        'entry/build-profile.json5 carries a `signingConfigs` key. The manual tells the reader to edit the root '
        + 'file and says the entry one is not it; if both had signing configs, that sentence would be a coin '
        + 'flip the reader loses half the time');
});

// ---------------------------------------------------------------------------
// 3. both artifact paths are the ones this build writes, for this product
// ---------------------------------------------------------------------------

test('T-10 DoD 4: the `.app` and the HAP are at the paths this repository\'s build writes them to', async () => {
    const { buildAppArgs, repositoryLayout } = await loadBuildApp();
    const profile = readJson5(readText(rootProfilePath, 'build-profile.json5'), 'build-profile.json5');

    // --- where the build puts them, from the build's own code -------------------------------------------
    const layout = repositoryLayout();
    const appDirectory = normalize(relative(repoRoot, layout.appDirectory));
    const hapDirectory = normalize(relative(repoRoot, layout.hapDirectory));
    assert.ok(!appDirectory.startsWith('..') && !hapDirectory.startsWith('..'),
        'repositoryLayout() put an output directory outside this checkout (' + appDirectory + ', '
        + hapDirectory + '), so the paths cannot be compared with a relative path in this repository');

    // --- which product, from the argv and from the profile ----------------------------------------------
    const productArg = buildAppArgs().find((argument) => argument.startsWith('product='));
    assert.ok(productArg !== undefined,
        'buildAppArgs() carries no `-p product=…`. The artifact names below are built from the product, so '
        + 'without it there is no name to check the manual against');
    const product = productArg.slice('product='.length);
    const profileProduct = profile?.app?.products?.[0]?.name;
    assert.equal(product, profileProduct,
        'the release build packages `' + product + '` and build-profile.json5 declares the product '
        + JSON.stringify(profileProduct) + '. hvigor writes the outputs under the product it was given, so the '
        + 'two names have to be one name');

    // --- the two names the build produces ---------------------------------------------------------------
    // The `.app` is named after the project directory and the product (hvigor's AppPack); the HAP after the
    // module and the product. Nothing below copies those names from the manual: they are computed from the
    // checkout and the two repository files, and then looked for in the manual.
    const moduleName = profile?.modules?.[0]?.name;
    assert.equal(typeof moduleName, 'string',
        'build-profile.json5 declares no `modules[0].name`, so the HAP\'s own name has no source here');
    const appName = basename(repoRoot) + '-' + product + '-signed.app';
    const hapName = moduleName + '-' + product + '-signed.hap';
    const appPath = appDirectory + '/' + appName;
    const hapPath = hapDirectory + '/' + hapName;

    const normalizedManual = normalize(manualText());

    // --- a) the `.app` path ------------------------------------------------------------------------------
    assert.ok(normalizedManual.includes(appPath),
        'the manual never contains the `.app` path this build writes: `' + appPath + '`. '
        + 'It is `' + appDirectory + '/` + the project directory name + the product + `-signed.app`, and '
        + 'DoD 4 is about the reader ending up with the right file — a path that is close is a path they will '
        + 'not find, and step 7 uploads whatever they do find');
    assert.ok(normalizedManual.includes(appName),
        'the manual never names the `.app` file `' + appName + '`. The unsigned package sits beside it under a '
        + 'similar name (`…-unsigned.app`), and choosing that one is a silent failure: it has no signature, so '
        + 'AGC rejects it after the upload rather than before');

    // --- b) the HAP path, which is what the device installs -----------------------------------------------
    assert.ok(normalizedManual.includes(hapPath),
        'the manual never contains the HAP path this build writes: `' + hapPath + '`. The HAP is the file the '
        + 'device installs (DoD 4), so its path is not decoration: without it the reader either installs the '
        + '`.app` (and gets `code:9568320`) or installs a HAP left by an older build and believes they tested '
        + 'this one');
    assert.ok(normalizedManual.includes(hapDirectory + '/'),
        'the manual never names the HAP\'s directory `' + hapDirectory + '/`. The two artifacts live in two '
        + 'different trees (`' + appDirectory + '/` and `' + hapDirectory + '/`); a manual that shows them '
        + 'side by side without the trees is one where the reader cannot tell which file is where');

    // --- c) the two paths are two paths, and neither is the other's --------------------------------------
    assert.notEqual(appPath, hapPath,
        'the `.app` and the HAP resolve to the same path (' + appPath + '). This assertion can only fail if '
        + 'the two directories or the two names collapse, which is the one confusion DoD 4 is written against');
    assert.equal(appPath.startsWith(hapDirectory + '/'), false,
        'the `.app` path is inside the HAP\'s directory (both under ' + hapDirectory + '/). The package wraps '
        + 'the HAP; putting them in one directory is how "the file I tested" becomes "the file I uploaded"');
    assert.equal(hapPath.startsWith(appDirectory + '/'), false,
        'the HAP path is inside the `.app`\'s directory (both under ' + appDirectory + '/), which would leave '
        + 'the reader installing the package directory');
});

// ---------------------------------------------------------------------------
// 4. the two roles are never handed to the other artifact
// ---------------------------------------------------------------------------

test('T-10 DoD 4: `.app` is the uploaded one and cannot sideload; the HAP is the one a phone installs', async () => {
    const text = manualText();
    const lines = text.split('\n');

    /** A line that gives an artifact an install role. Words that mean "packed into", like 装进, are not here. */
    const installVerb = /(hdc[^\n]*\binstall\b|\binstall\s+-r\b|安装|装到|侧载|sideload)/;
    /**
     * Something that says the sentence is about the failure, or that it must not be done.
     *
     * Deliberately the line's own words, not its neighbours': "不能" two rows down in a table is a fact about
     * something else, and letting it vouch for the row above is how a swapped table cell passes. The one
     * neighbour exception is a PowerShell transcript, whose error output is printed under its command.
     */
    const negation = /(不能|不允许|不装|不要|别(?!的)|装不到|不是|失败|报错|交给\s*AGC|code:9568320)/;
    /** The error output of a transcript. It is allowed to sit on the line under the command it belongs to. */
    const errorOutput = /(code:9568320|no signature file|msg:error|\berror:)/;

    /** The artifact an install command in this line targets, with separators normalised. */
    function installTarget(line) {
        const match = /\binstall\s+(?:-\S+\s+)*([^\s`]+)/.exec(line);
        return match === null ? null : normalize(match[1]);
    }

    // --- a) `.app` cannot sideload, and the transcript that proves it is about the real `.app` -------------
    // The code appears twice in a good manual: once in the section heading, once in the error output. The one
    // that matters here is the transcript line, so a heading does not answer this question.
    const codeLine = lines.findIndex((line) => line.includes('code:9568320') && !/^#{1,6}\s/.test(line));
    assert.notEqual(codeLine, -1,
        'the manual does not carry `code:9568320` outside a heading. That is the error a `.app` sideload really '
        + 'produces on this device, and the row asks for it by name: it is the one line that ends "why will my '
        + 'package not install" without the reader reinstalling DevEco');
    const transcriptCommand = [lines[codeLine - 1], lines[codeLine - 2], lines[codeLine - 3]]
        .find((line) => line !== undefined && /\binstall\b/.test(line));
    assert.ok(transcriptCommand !== undefined,
        'the error code on line ' + (codeLine + 1) + ' has no `install` command above it. A pasted error without '
        + 'the command that produced it is a fact the reader cannot reproduce, and reproducing it is what stops '
        + 'them from retrying it');
    const failedTarget = installTarget(transcriptCommand);
    assert.ok(failedTarget !== null && failedTarget.endsWith('.app'),
        'the error transcript installs ' + JSON.stringify(failedTarget) + ', which is not a `.app`. The whole '
        + 'point of the transcript is that the PACKAGE is the file that will not install; if the command names '
        + 'a HAP, the reader learns the opposite lesson — that the HAP will not install — and the HAP is the '
        + 'one they need');
    // ...and it is the artifact this build writes, not some other package.
    const { buildAppArgs, repositoryLayout } = await loadBuildApp();
    const profile = readJson5(readText(rootProfilePath, 'build-profile.json5'), 'build-profile.json5');
    const productArg = buildAppArgs().find((argument) => argument.startsWith('product='));
    assert.ok(productArg !== undefined,
        'buildAppArgs() carries no `-p product=…`, so the artifact names in this test have no source');
    const product = productArg.slice('product='.length);
    const realAppPath = normalize(relative(repoRoot, repositoryLayout().appDirectory)) + '/'
        + basename(repoRoot) + '-' + product + '-signed.app';
    assert.equal(failedTarget, realAppPath,
        'the sideload transcript installs ' + JSON.stringify(failedTarget) + ', and the `.app` this build writes '
        + 'is ' + JSON.stringify(realAppPath) + '. A transcript of some other file proves nothing about the '
        + 'file the reader is holding');

    // --- b) the HAP is what a phone installs, and it is the real HAP ----------------------------------
    const hapTargets = lines.map((line) => (/\binstall\b/.test(line) ? installTarget(line) : null))
        .filter((target) => target !== null && target.endsWith('.hap'));
    assert.ok(hapTargets.length >= 1,
        'no install command in the manual targets a `.hap`. DoD 4 says the HAP is what the device installs, '
        + 'and that sentence is empty unless there is a command a reader can run');
    const moduleName = profile.modules?.[0]?.name;
    assert.equal(typeof moduleName, 'string',
        'build-profile.json5 declares no `modules[0].name`, so the HAP\'s own name has no source here');
    const realHapPath = normalize(relative(repoRoot, repositoryLayout().hapDirectory)) + '/'
        + moduleName + '-' + product + '-signed.hap';
    assert.ok(hapTargets.includes(realHapPath),
        'the manual\'s install command(s) target ' + JSON.stringify(hapTargets) + ', and the signed HAP this '
        + 'build writes is ' + JSON.stringify(realHapPath) + '. Installing a HAP from an older build and '
        + 'calling it verification is the exact substitution DoD 4\'s "not the same file" paragraph exists to '
        + 'prevent');

    // --- c) the negative scan: no sentence gives a phone the `.app` -----------------------------------
    // The manual may show the failure (that is assertion a) and may say it in words ("装不到手机上"). What it
    // may not do is say it with neither. The negation has to be the line's own, except under a transcript,
    // where the error output is printed on the line below its command.
    const offenders = [];
    for (const [index, line] of lines.entries()) {
        if (!/\.app\b/.test(line) || !installVerb.test(line)) {
            continue;
        }
        if (negation.test(line)) {
            continue;
        }
        if (errorOutput.test(lines.slice(index + 1, index + 3).join('\n'))) {
            continue;
        }
        offenders.push('line ' + (index + 1) + ': ' + line.trim());
    }
    assert.deepEqual(offenders, [],
        'the manual says an `.app` is installed and nothing on that line says it fails or that it must not be '
        + 'done:\n  ' + offenders.join('\n  ') + '\n'
        + 'A phone installs the HAP. The `.app` is a package for AGC, and a sentence that hands it to a device is '
        + 'the confusion this whole DoD item is about');

    // --- d) the negative scan for the upload side: `.hap` is never the thing uploaded -------------------
    const uploadOffenders = [];
    for (const [index, line] of lines.entries()) {
        if (!/\.hap\b/.test(line) || !/(上传|upload)/i.test(line)) {
            continue;
        }
        if (negation.test(line)) {
            continue;
        }
        uploadOffenders.push('line ' + (index + 1) + ': ' + line.trim());
    }
    assert.deepEqual(uploadOffenders, [],
        'the manual says a `.hap` is uploaded, with nothing correcting it:\n  ' + uploadOffenders.join('\n  ')
        + '\nAGC is given the `.app`. A manual that uploads the HAP ships a package AGC cannot accept, and the '
        + 'error comes back hours later');

    // --- e) the HAP the device installs and the `.app` that is uploaded are stated to be different files --
    // The row's sentence. It is here, at the end, because it is the summary of a, b, c and d: two paths, two
    // roles, and the only claim that ties them together is that they are not one file.
    const flat = text.replace(/\s+/g, ' ');
    assert.ok(flat.includes('不是同一个文件'),
        'the manual does not say the HAP verified on the device and the `.app` uploaded to AGC are not the same '
        + 'file (DoD 4, verbatim). Without it, "I tried it on my phone" reads as "the package was verified", and '
        + 'the two artifacts this case just separated are merged again in the reader\'s head');
});
