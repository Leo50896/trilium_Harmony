// T-03 DoD 1,2,3 — the identity block is self-consistent: version `1.0.0` / code `1`, a `$string:app_name`
// label this file follows into BOTH language bundles, each of which must resolve to `Trilium 笔记` (CRD
// 0005, 2026-11-27: the app shows that one Chinese name on every system language), `["phone"]` and
// nothing else, and two descriptions that are non-empty, different from each other, and name neither a
// probe nor M1.
//
// Why this case exists, and why it is read from the DoD section instead of from the engineer's case.
// T-03's items 1-3 are one claim in three parts: the identity the store reads holds together. Five facts
// in three files only mean anything together, and each of them alone looks right while the block is not:
//
//   - `versionName "1.0.0"` with `versionCode 1` is the first upload's pair (PRD §7). Either number alone
//     is a digit nobody compares; the store compares the pair, and a `versionCode` that is the string
//     `"1"` is a different value to the packer while looking identical in every editor;
//   - `label "$string:app_name"` is NOT a name. It is a pointer AT a name, and the resource it points at
//     lives in a different file: `$string:app_name` in `app.json5` plus a bundle that has no resource of
//     that name is a label that resolves to nothing, and each of the two files on its own looks perfectly
//     fine. So the reference is followed here, by this file's own reader, into every bundle under
//     `AppScope/resources` that declares an `app_name` — today `base` and `zh_CN`. The reference's own
//     name is read out of the manifest, never hard-coded: the manifest is the thing saying which resource
//     it wants, so the case follows what it says rather than checking a name the case already knows;
//   - **the value it must resolve to, and it is the one value this file writes down.** CRD 0005
//     (2026-11-27) fixed the app's label as Chinese on every system language, so `base` — the fallback
//     every untranslated language lands on — and `zh_CN` must hold the SAME text. The old assertion here
//     was the opposite ("the two must not hold the same text"), and it had to go: it was true only while
//     `base` was the English name. What it used to catch — a device falling back to another language's
//     name — is now caught by holding both bundles to a value written down in this file, because a case
//     that took `base` as its standard would call two bundles that both drifted back to `Trilium Notes` a
//     pass. The constant is `APP_NAME`, and its comment carries the same reasoning at the place it lives;
//   - `deviceTypes` is asserted as the whole array, not as "contains phone". A declared device type is a
//     device the reviewer may hold the package to, and this project has never run on a tablet (PRD §7,
//     the row's DoD item 3);
//   - the two descriptions are read by a person — `module.description` in application info, the entry
//     ability's on the launch details — so "no longer `M1 probe shell`" is checked as a POSITIVE shape:
//     non-empty, and different from each other. "Not equal to the old string" alone passes on `""`, on
//     `" "`, and on the old sentence with one letter changed; and it passes on one sentence pasted into
//     both fields, which is how the ability's description would silently start describing the module.
//
// What this case deliberately does NOT prove, and who owns each instead:
//
//   - **the icon references.** `app.json5`'s `icon`, and `module.json5`'s `abilities[0].icon` and
//     `startWindowIcon`, are T-02's fields (its DoD item 6 pins all four wires, and M2-09 is the case
//     that judges them). That split is not tidiness: T-03's own green moment is BEFORE T-02 runs, and a
//     case that also judged the icons could not be green until T-02 had landed — the dated correction on
//     the T-03 row says exactly this. No icon value is read below;
//   - **that the device really shows this name, in every system language.** That is a device reading (the
//     row's DoD items 4-5, recorded in `<job folder>/evidence/T-03-identity.md`). A Node case can prove
//     the resources that make it possible; which one the launcher picked is qa/gaps.md G1;
//   - **anything about the build.** No build, no `hdc`, no install: this checkout has one build tree
//     under one token, and qa/gaps.md G6 keeps builds out of the shared suite.
//
// How the three files are read: the JSON5 manifests are parsed HERE, by this file's own comment-stripping
// reader, and the `$string:` reference is resolved HERE, by this file's own bundle lookup. Importing a
// helper that T-03's own case also imports would make two cases fail together for one cause, and would
// turn "the reference resolves" into "the helper says it resolves".
//
// The one hook into the environment, `QA_REPO_ROOT`, exists so this file can be pointed at a throwaway
// broken copy and seen to go red (the QA round's rule: a case nobody has seen fail is not evidence). With
// the variable unset — which is how the shared runner runs it — the root is this checkout.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = (process.env.QA_REPO_ROOT ?? '') !== ''
    ? resolve(process.env.QA_REPO_ROOT)
    : resolve(here, '..', '..', '..');

const APP_MANIFEST = join(repoRoot, 'AppScope', 'app.json5');
const MODULE_MANIFEST = join(repoRoot, 'entry', 'src', 'main', 'module.json5');

/**
 * Text of `path`, or a failed assertion that names the file rather than throwing ENOENT from a line
 * nobody can read. The BOM is dropped because `JSON.parse` refuses one and a BOM is invisible in the
 * editor the next reader will open.
 */
function readText(path, what) {
    assert.ok(existsSync(path), what + ' is missing: ' + path);
    return readFileSync(path, 'utf8').replace(/^\uFEFF/, '');
}

/**
 * The JSON5 additions these manifests actually use: `//` and block comments, and trailing commas.
 *
 * Comments are blanked rather than deleted, so the character offsets — and therefore the line numbers a
 * parse error reports — still match the file a human opens. Every comment in `module.json5` is
 * load-bearing (the clipboard decision lives in it), and it quotes error codes, a permission name and a
 * path inside backticks: none of that is allowed to reach `JSON.parse`, and none of it is allowed to be
 * misread as code either. The walk is character by character, in-string aware, because a regular
 * expression cannot tell a `//` inside a quoted string from a comment — and the day a comment quotes a
 * URL, a regex-based stripper starts eating the manifest and the case reports a missing field.
 */
function withoutComments(text) {
    const chars = [...text];
    let inString = false;
    let quote = '';
    let i = 0;
    while (i < chars.length) {
        const ch = chars[i];
        if (inString) {
            if (ch === '\\') {
                i += 2;
                continue;
            }
            if (ch === quote) inString = false;
            i += 1;
            continue;
        }
        if (ch === '"' || ch === "'") {
            inString = true;
            quote = ch;
            i += 1;
            continue;
        }
        if (ch === '/' && chars[i + 1] === '/') {
            while (i < chars.length && chars[i] !== '\n') {
                chars[i] = ' ';
                i += 1;
            }
            continue;
        }
        if (ch === '/' && chars[i + 1] === '*') {
            chars[i] = ' ';
            chars[i + 1] = ' ';
            i += 2;
            while (i < chars.length && !(chars[i] === '*' && chars[i + 1] === '/')) {
                if (chars[i] !== '\n') chars[i] = ' ';
                i += 1;
            }
            if (i < chars.length) {
                chars[i] = ' ';
                chars[i + 1] = ' ';
                i += 2;
            }
            continue;
        }
        i += 1;
    }
    return chars.join('');
}

/**
 * `{"a": 1,}` -> `{"a": 1 }`, again in-string aware: `",]"` inside a quoted description must survive, and
 * `,)` is the thing being removed. Run after the comments, so the lookahead sees blanks where a comment
 * used to be and `[ "phone" , // only the phone\n ]` is still recognised as a trailing comma.
 */
function withoutTrailingCommas(text) {
    const chars = [...text];
    let inString = false;
    let quote = '';
    let i = 0;
    while (i < chars.length) {
        const ch = chars[i];
        if (inString) {
            if (ch === '\\') {
                i += 2;
                continue;
            }
            if (ch === quote) inString = false;
            i += 1;
            continue;
        }
        if (ch === '"' || ch === "'") {
            inString = true;
            quote = ch;
            i += 1;
            continue;
        }
        if (ch === ',') {
            let j = i + 1;
            while (j < chars.length && /\s/.test(chars[j])) j += 1;
            if (chars[j] === '}' || chars[j] === ']') chars[i] = ' ';
        }
        i += 1;
    }
    return chars.join('');
}

function readJson5(path, what) {
    const text = withoutTrailingCommas(withoutComments(readText(path, what)));
    try {
        return JSON.parse(text);
    } catch (error) {
        const at = /position (\d+)/.exec(error.message);
        const where = at === null
            ? ''
            : ' (line ' + text.slice(0, Number(at[1])).split('\n').length + ')';
        assert.fail(what + ' is not readable JSON5' + where + ': ' + error.message);
    }
    return undefined; // `assert.fail` throws; this line only keeps the shape obvious to a reader
}

// ---------------------------------------------------------------------------
// Following a `$string:` reference into one language bundle
// ---------------------------------------------------------------------------

/**
 * The language-qualified resource folders this case resolves against, by the directory HarmonyOS reads:
 * `base` is the bundle every untranslated language falls back to, and `zh_CN` is the one language bundle
 * this build ships.
 */
const QUALIFIERS = ['base', 'zh_CN'];

/**
 * The one name the app answers to, on every system language (CRD 0005, 2026-11-27).
 *
 * This is the value the file writes down instead of reading, and the only one. It has to be written
 * somewhere: a case whose expected name comes out of `base` can only ever compare two bundles to each
 * other, and "both read `Trilium Notes`" then passes — which is the exact regression this constant exists
 * to catch. The standard belongs in the case, the bundles are held to it, and the store page's separate
 * per-language name fields are not this label (the label is what the launcher and application info show).
 */
const APP_NAME = 'Trilium 笔记';

function stringBundlePath(qualifier) {
    return join(repoRoot, 'AppScope', 'resources', qualifier, 'element', 'string.json');
}

/**
 * Every qualifier folder under `AppScope/resources` that ships an `element/string.json`, sorted — today
 * `base` and `zh_CN`.
 *
 * Listed by reading the directory, not by repeating the two names above: a qualifier folder is consulted
 * before `base` for the language it names, so a bundle nobody enumerated is one system language where the
 * launcher can read a different name, and no case that only ever looks at `base` and `zh_CN` would see it.
 * A folder with no `element/string.json` (a colour-mode qualifier, say) holds no name and is skipped.
 */
function languageBundles() {
    const root = join(repoRoot, 'AppScope', 'resources');
    if (!existsSync(root)) return [];
    return readdirSync(root, { withFileTypes: true })
        .filter((entry) => entry.isDirectory())
        .map((entry) => entry.name)
        .filter((qualifier) => existsSync(stringBundlePath(qualifier)))
        .sort();
}

/**
 * One bundle as a name -> value map. Read through `readJson5` like any other resource file, and the map
 * is what makes "declared twice" visible: a duplicated name resolves to whichever entry the resource
 * compiler keeps, which is not the entry the reviewer reads in the diff.
 */
function readStringBundle(qualifier) {
    const what = 'AppScope/resources/' + qualifier + '/element/string.json';
    const document = readJson5(stringBundlePath(qualifier), what);
    assert.ok(Array.isArray(document?.string),
        what + ' has no `string` array, so no name in it can resolve; it holds '
        + JSON.stringify(Object.keys(document ?? {})));
    const values = new Map();
    for (const entry of document.string) {
        assert.ok(entry !== null && typeof entry === 'object',
            what + ' holds an entry that is not an object: ' + JSON.stringify(entry));
        assert.equal(typeof entry.name, 'string',
            what + ' holds an entry with no string `name`: ' + JSON.stringify(entry));
        assert.equal(values.has(entry.name), false,
            what + ' declares "' + entry.name + '" twice; the compiler keeps one of them and the other '
            + 'is a value nobody sees');
        assert.equal(typeof entry.value, 'string',
            what + ' declares "' + entry.name + '" with a non-string value: ' + JSON.stringify(entry.value));
        values.set(entry.name, entry.value);
    }
    return values;
}

/** `$string:app_name` -> `app_name`. HarmonyOS resource names are `[A-Za-z][A-Za-z0-9_]*`. */
const STRING_REFERENCE = /^\$string:([A-Za-z_][A-Za-z0-9_]*)$/;

/**
 * The value `reference` resolves to in `qualifier`, or a failed assertion that says which half is short.
 *
 * The name comes out of the REFERENCE, not out of this file: a manifest that starts pointing at a
 * different resource is a manifest this case follows, and the red then lands on "that name is not in the
 * `zh_CN` bundle" — which is the defect — instead of on a stale expectation held here.
 */
function resolveStringReference(reference, qualifier) {
    const match = STRING_REFERENCE.exec(typeof reference === 'string' ? reference : '');
    assert.ok(match !== null,
        'the app label must be a "$string:<name>" resource reference — a literal name here is one name '
        + 'frozen in every language — got ' + JSON.stringify(reference));
    const name = match[1];
    const bundle = readStringBundle(qualifier);
    assert.ok(bundle.has(name),
        'the app label points at $string:' + name + ', and AppScope/resources/' + qualifier
        + '/element/string.json declares no resource of that name. A qualifier folder only overrides by '
        + 'NAME, so this is the language where the label resolves to nothing. It declares '
        + JSON.stringify([...bundle.keys()]));
    return bundle.get(name);
}

/** The `app` object of `AppScope/app.json5`, or a failure that says so. */
function readApp(what) {
    const manifest = readJson5(APP_MANIFEST, 'AppScope/app.json5');
    const app = manifest?.app;
    assert.ok(app !== null && typeof app === 'object' && !Array.isArray(app),
        'AppScope/app.json5 has no `app` object (for ' + what + '), so there is no identity in it: '
        + JSON.stringify(Object.keys(manifest ?? {})));
    return app;
}

/** The `module` object of `entry/src/main/module.json5`, or a failure that says so. */
function readModule(what) {
    const manifest = readJson5(MODULE_MANIFEST, 'entry/src/main/module.json5');
    const module = manifest?.module;
    assert.ok(module !== null && typeof module === 'object' && !Array.isArray(module),
        'entry/src/main/module.json5 has no `module` object (for ' + what + '), so its identity cannot '
        + 'be read: ' + JSON.stringify(Object.keys(manifest ?? {})));
    return module;
}

// ---------------------------------------------------------------------------
// 1. DoD item 1: the version pair and the label pointer
// ---------------------------------------------------------------------------

test('T-03 DoD 1: app.json5 pins versionCode 1, versionName "1.0.0", and a $string:app_name label', () => {
    const app = readApp('DoD item 1');

    // PRD §7: the first store upload is `1.0.0` with code `1`. Asserted as a number, because `"1"` is a
    // different value to the packer and the mismatch only surfaces in the upload console, days later.
    assert.equal(app.versionCode, 1,
        'versionCode must be 1 — this is the first upload (PRD §7) — got ' + JSON.stringify(app.versionCode));
    assert.equal(typeof app.versionCode, 'number',
        'versionCode must be the number 1, not the string "1": JSON5 would accept either and the packer '
        + 'does not. Got ' + JSON.stringify(app.versionCode));

    assert.equal(app.versionName, '1.0.0',
        'versionName must be "1.0.0", the version on every store page and in application info (PRD §7), '
        + 'got ' + JSON.stringify(app.versionName));

    // The label is the pointer, not the name. A literal here would freeze the launcher in whichever
    // language it was typed in, and DoD item 2 is the value behind this pointer in each bundle.
    assert.equal(app.label, '$string:app_name',
        'the app label must stay the resource reference "$string:app_name" — a literal name here is one '
        + 'language for every device — got ' + JSON.stringify(app.label));
});

// ---------------------------------------------------------------------------
// 2. DoD item 2: the pointer really resolves — one name, in every language bundle
// ---------------------------------------------------------------------------

test('T-03 DoD 2: the label resolves to "Trilium 笔记" in base and in zh_CN — one name, every system language', () => {
    // The name being followed is the one the manifest asks for, read here rather than written here.
    const reference = readApp('DoD item 2').label;

    const resolved = {};
    for (const qualifier of QUALIFIERS) {
        resolved[qualifier] = resolveStringReference(reference, qualifier);
    }

    const resourceName = String(reference).replace(/^\$string:/, '');

    assert.equal(resolved.base, APP_NAME,
        'base is the bundle every language without an entry of its own falls back to, and this app keeps '
        + 'one Chinese name on every system language (CRD 0005, 2026-11-27), so base carries '
        + JSON.stringify(APP_NAME) + ' too. A "Trilium Notes" here is the name drifting back to English '
        + 'for every language this build does not translate. $string:' + resourceName + ' resolves to '
        + JSON.stringify(resolved.base));

    assert.equal(resolved.zh_CN, APP_NAME,
        'zh_CN is the name a Chinese device shows in the launcher and in application info, and the name '
        + 'the copyright certificate is filed under: ' + JSON.stringify(APP_NAME) + '. $string:'
        + resourceName + ' resolves to ' + JSON.stringify(resolved.zh_CN));

    // The assertion that used to sit here was the reverse — "zh_CN and base must not hold the same text" —
    // and CRD 0005 (2026-11-27) is what retired it: the user decided the app shows one Chinese name
    // everywhere, so the two bundles now have to agree. What that assertion caught (a device showing
    // another language's name) is caught instead by holding every bundle to `APP_NAME`, and the sweep
    // below is the same claim for a qualifier folder that does not exist yet.
    const drifted = [];
    for (const qualifier of languageBundles()) {
        const bundle = readStringBundle(qualifier);
        if (!bundle.has(resourceName)) continue;
        const value = bundle.get(resourceName);
        if (value !== APP_NAME) drifted.push(qualifier + ' = ' + JSON.stringify(value));
    }
    assert.deepEqual(drifted, [],
        'every bundle under AppScope/resources that overrides $string:' + resourceName + ' must give it '
        + JSON.stringify(APP_NAME) + ', and these do not: ' + JSON.stringify(drifted) + '. A qualifier '
        + 'folder is consulted before base for the language it names, so one bundle holding another name '
        + 'is one system language where the launcher shows that other name — and a case that reads only '
        + 'base and zh_CN would never see it');
});

// ---------------------------------------------------------------------------
// 3. DoD item 3a: one device type, and it is the phone
// ---------------------------------------------------------------------------

test('T-03 DoD 3: module.json5 declares deviceTypes exactly ["phone"]', () => {
    const module = readModule('DoD item 3');

    assert.ok(Array.isArray(module.deviceTypes),
        'module.deviceTypes must be an array, got ' + JSON.stringify(module.deviceTypes));
    // The whole array, not "contains phone". A declared device type is a device the store may hold this
    // package to, and nothing in this project has ever been run on a tablet (PRD §7): a leftover `tablet`
    // is a review finding, so it has to be visible as a difference and not merely as a listed item.
    assert.deepEqual(module.deviceTypes, ['phone'],
        'deviceTypes must be exactly ["phone"] — a second entry declares a device nobody has tested '
        + '(PRD §7) — got ' + JSON.stringify(module.deviceTypes));
});

// ---------------------------------------------------------------------------
// 4. DoD item 3b: two descriptions, readable, and not one sentence twice
// ---------------------------------------------------------------------------

test('T-03 DoD 3: both descriptions are non-empty, different from each other, and name neither a probe nor M1', () => {
    const module = readModule('DoD item 3');

    const abilities = module.abilities;
    assert.ok(Array.isArray(abilities) && abilities.length > 0,
        'module.json5 declares no ability, so the launch details have no description to read: '
        + JSON.stringify(abilities));
    // The entry ability is the one `module.mainElement` names; falling back to the only ability keeps the
    // case readable if that pointer is ever dropped, without silently picking one of several.
    const ability = abilities.find((candidate) => candidate?.name === module.mainElement) ?? abilities[0];

    const descriptions = [
        ['module.description', module.description],
        ['abilities[' + JSON.stringify(ability?.name) + '].description', ability?.description],
    ];

    for (const [where, value] of descriptions) {
        assert.equal(typeof value, 'string',
            where + ' must be a string — this is the sentence a person reads in application info, and a '
            + 'missing one is not an empty sentence, it is a field that is not there — got '
            + JSON.stringify(value));
        const text = value.trim();
        // "Non-empty" is the positive half of the DoD's "no longer `M1 probe shell`": whitespace is what a
        // hurried replacement leaves behind, and it satisfies "different from the old string" perfectly.
        assert.ok(text.length > 0,
            where + ' must not be empty or whitespace: ' + JSON.stringify(value));
        assert.doesNotMatch(text, /probe/i,
            where + ' must no longer describe a probe shell (PRD MH3, M2 DoD 1): ' + JSON.stringify(value));
        assert.doesNotMatch(text, /\bM1\b/i,
            where + ' must not name the M1 milestone — this package ships as 1.0.0 (PRD §7): '
            + JSON.stringify(value));
    }

    // Two fields, two sentences. One description copied into the other is how the ability ends up
    // describing the module, and it is the one way both strings stay "readable" while the page is wrong.
    assert.notEqual(descriptions[0][1].trim(), descriptions[1][1].trim(),
        'the module and the entry ability describe two different things (application info vs the launch '
        + 'details), so they cannot be the same sentence: both are '
        + JSON.stringify(descriptions[0][1].trim()));
});
