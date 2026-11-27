// Case T-03 - the app's identity: two names (Chinese/English), one version, readable descriptions,
// and a device list that no longer claims a tablet nobody has ever tested.
//
// Why this case exists. PRD MH3 asks for the store identity: the Chinese name "Trilium 笔记",
// `versionName 1.0.0`, and descriptions that no longer read "M1 probe shell". CRD 0005 then took the
// English fallback away: the user chose ONE name, "Trilium 笔记", for every system language, so `base`
// and `zh_CN` now carry the same value and the store listing keeps both name fields on the AGC side.
// PRD §7 also decided the device list is `phone` only - a declared `tablet` is a device the reviewer
// may hold the app to, and this project has no tablet evidence (PRD §7, MH3).
//
// What is asserted here, and what is deliberately somebody else's:
//
//   - the three files that hold the identity values are read as text, comments and all, and parsed
//     the way JSON5 is meant to be read (`//` lines are load-bearing in `module.json5`: the clipboard
//     decision lives in them and must survive);
//   - the three icon references are asserted to be what T-02 wired: `$media:layered_image` on the app
//     and on the ability, `$media:startIcon` for the start window. T-02 owns those fields and moved
//     them; this case keeps asserting them, so a later edit that quietly points one of them back at
//     the placeholder still reddens something. Two tasks share `app.json5` and `module.json5`, and the
//     shared file is what makes "I only touched my fields" checkable at all;
//   - nothing here runs a build, installs anything or talks to a device. A build is a task DoD command
//     and its output goes to the evidence file, and qa/gaps.md G6 keeps builds out of the shared suite
//     (this checkout has one build tree and one build token).
//
// What this case deliberately does NOT prove: that the device shows the name in the language the
// system is set to. That is a device reading (the task's DoD has one, recorded in the evidence file);
// a Node case can only prove the resources that make it possible exist and carry the right values.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, '..', '..', '..');

const appJsonPath = join(repoRoot, 'AppScope', 'app.json5');
const baseStringsPath = join(repoRoot, 'AppScope', 'resources', 'base', 'element', 'string.json');
const zhStringsPath = join(repoRoot, 'AppScope', 'resources', 'zh_CN', 'element', 'string.json');
const moduleJsonPath = join(repoRoot, 'entry', 'src', 'main', 'module.json5');

/**
 * JSON5 -> JSON for the subset these three files use: `//` comments, block comments and trailing
 * commas go, everything else is already JSON.
 *
 * Walked character by character instead of with a regular expression, because a regex cannot tell a
 * comment from a `//` inside a string - and `module.json5` quotes error codes and paths in its
 * comments, so the day one of them holds a URL a regex-based stripper starts eating data and the
 * parsed manifest quietly loses a field. That failure looks exactly like a passing case.
 */
function stripJson5(text, label) {
    let out = '';
    let inString = false;
    let i = 0;
    while (i < text.length) {
        const ch = text[i];
        if (inString) {
            out += ch;
            if (ch === '\\') {
                out += text[i + 1] ?? '';
                i += 2;
                continue;
            }
            if (ch === '"') inString = false;
            i += 1;
            continue;
        }
        if (ch === '"') {
            inString = true;
            out += ch;
            i += 1;
            continue;
        }
        if (ch === '/' && text[i + 1] === '/') {
            const newline = text.indexOf('\n', i);
            i = newline < 0 ? text.length : newline;
            continue;
        }
        if (ch === '/' && text[i + 1] === '*') {
            const end = text.indexOf('*/', i + 2);
            i = end < 0 ? text.length : end + 2;
            continue;
        }
        if (ch === ',') {
            let j = i + 1;
            while (j < text.length && /\s/.test(text[j])) j += 1;
            if (text[j] === '}' || text[j] === ']') {
                i += 1; // trailing comma: dropped, JSON has no place for it
                continue;
            }
        }
        out += ch;
        i += 1;
    }
    assert.equal(inString, false, label + ' ends inside a string literal - it cannot be read');
    return out;
}

/** The file's text, without a byte-order mark (which `JSON.parse` rejects). */
function readText(path, what) {
    assert.ok(existsSync(path), what + ' is missing: ' + path);
    return readFileSync(path, 'utf8').replace(/^\uFEFF/, '');
}

function readJson5(path, what) {
    const raw = readText(path, what);
    try {
        return JSON.parse(stripJson5(raw, what));
    } catch (error) {
        assert.fail(what + ' could not be parsed after removing JSON5 comments and trailing commas: '
            + error.message);
    }
}

// ---------------------------------------------------------------------------
// 1. The identity `app.json5` carries: one version, one label, and the icon as T-02 wired it
// ---------------------------------------------------------------------------

test('T-03 DoD 1: app.json5 declares version 1.0.0 / code 1, labels itself $string:app_name, and pins the icon T-02 wired', () => {
    const manifest = readJson5(appJsonPath, 'AppScope/app.json5');
    const app = manifest?.app;
    assert.ok(app !== undefined && typeof app === 'object',
        'AppScope/app.json5 has no `app` object, so there is no identity to read');

    // PRD §7: the version is `1.0.0` with `versionCode 1` - the first store upload. The code is an
    // integer to AGC and a string to nobody: asserted as a number, because `"1"` is a different value
    // to the packer and the mistake only shows up in the upload console.
    assert.equal(app.versionCode, 1,
        'versionCode must be the integer 1 (PRD §7: first release), got ' + JSON.stringify(app.versionCode));
    assert.equal(typeof app.versionCode, 'number',
        'versionCode must be a number, not a string: got ' + JSON.stringify(app.versionCode));
    assert.equal(app.versionName, '1.0.0',
        'versionName must be "1.0.0" (PRD §7, MH3), got ' + JSON.stringify(app.versionName));

    // The label is not the name: it is the pointer at the name. Keeping it a `$string:` reference is
    // what lets the launcher read a different value per system language, which is the whole of the
    // DoD's "the name follows the system language".
    assert.equal(app.label, '$string:app_name',
        'the app label must stay the resource reference "$string:app_name" - a literal name here would '
        + 'freeze the launcher in one language, got ' + JSON.stringify(app.label));

    // The icon is T-02's field, not this task's. T-02's DoD section (the four-wire item, item 6) moved
    // it to the layered icon, and this case pins what T-02 left: `$media:app_icon` is the 192x192
    // placeholder blue square, so a wire that drifts back to it is a launcher showing the placeholder
    // again. The assertion stays here even though the field belongs to somebody else - that is what
    // makes "only T-02 touched it" checkable after T-02 has landed.
    assert.equal(app.icon, '$media:layered_image',
        'T-02 moved app.json5\'s icon to "$media:layered_image"; this case pins it so a later edit that '
        + 'points it back at the placeholder reddens here, got ' + JSON.stringify(app.icon));

    // The bundle name is identity too, and it is frozen by the HLD (§4): changing it makes the store
    // entry a different application and orphans every installed copy.
    assert.equal(app.bundleName, 'com.leo50896.triliumnotes',
        'the bundle name is frozen by the HLD §4, got ' + JSON.stringify(app.bundleName));
});

// ---------------------------------------------------------------------------
// 2. The name: ONE value, carried by `base` and by `zh_CN` (CRD 0005)
// ---------------------------------------------------------------------------

/** The `value` of one string resource, by name, or a failed assertion that says which file is short. */
function stringResource(path, what, name) {
    const document = readJson5(path, what);
    assert.ok(Array.isArray(document?.string),
        what + ' has no `string` array, so no name can be read from it');
    const entry = document.string.find((candidate) => candidate?.name === name);
    assert.ok(entry !== undefined,
        what + ' declares no resource named "' + name + '"; it declares '
        + JSON.stringify(document.string.map((candidate) => candidate?.name)));
    return entry.value;
}

test('T-03 DoD 2: app_name is "Trilium 笔记" in base and in zh_CN (CRD 0005)', () => {
    // CRD 0005, decided by the user: the app is called "Trilium 笔记" on every system language. The old
    // design had a per-language pair - an English fallback in `base` and Chinese in `zh_CN` - and that
    // is exactly what the decision overruled, so this case no longer asks the two files to differ.
    const CHOSEN_NAME = 'Trilium 笔记';
    const baseName = stringResource(baseStringsPath, 'AppScope/resources/base/element/string.json', 'app_name');
    const zhName = stringResource(zhStringsPath, 'AppScope/resources/zh_CN/element/string.json', 'app_name');

    assert.equal(baseName, CHOSEN_NAME,
        'base app_name must be the name the user chose for every system language, "Trilium 笔记" '
        + '(CRD 0005). `base` is the fallback every language without a file of its own reads, so an '
        + 'English device shows exactly this string, got ' + JSON.stringify(baseName));
    assert.equal(zhName, CHOSEN_NAME,
        'zh_CN app_name must be the same chosen name "Trilium 笔记" (CRD 0005): it is the name the '
        + 'reviewer reads on a Chinese device, and the name the copyright certificate is filed under, '
        + 'got ' + JSON.stringify(zhName));

    // What replaces the old "the two values differ" assertion. Asserting that they still differ would
    // keep asserting the design the user overruled, so the pair is checked for the two things the new
    // decision actually needs: both files carry the chosen name, and the old English fallback is in
    // neither. The second one is the load-bearing half - a leftover "Trilium Notes" in `base` is the
    // one string every device with no file of its own would show, and it would still look like a
    // correctly localised pair.
    for (const [what, value] of [['base', baseName], ['zh_CN', zhName]]) {
        assert.equal(value, CHOSEN_NAME,
            what + ' must carry the one chosen name (CRD 0005), got ' + JSON.stringify(value));
        assert.equal(value.includes('Trilium Notes'), false,
            what + ' still carries the old English fallback "Trilium Notes" (CRD 0005): a device whose '
            + 'language has no file of its own would show it, got ' + JSON.stringify(value));
    }

    // Two files, one resource name: the qualifier directory only ever overrides by name, so a `zh_CN`
    // entry for a name `base` does not declare is a string nothing can resolve.
    const base = readJson5(baseStringsPath, 'AppScope/resources/base/element/string.json').string;
    const zh = readJson5(zhStringsPath, 'AppScope/resources/zh_CN/element/string.json').string;
    const baseNames = base.map((entry) => entry.name).sort();
    assert.deepEqual(zh.map((entry) => entry.name).sort(), baseNames,
        'the zh_CN file must override exactly the names base declares - a name only one of the two '
        + 'files has is a resource that cannot resolve in the other language');

    // The qualifier is the language, so the folder name is part of the contract: `zh_CN` is a language
    // plus a region and HarmonyOS reads it by that spelling. The path is built at the top of this file
    // from exactly that, and this assertion says so out loud for the reader.
    assert.ok(zhStringsPath.includes(join('resources', 'zh_CN', 'element', 'string.json')),
        'the Chinese resources live under the zh_CN qualifier, got ' + zhStringsPath);

    // A resource file the packer accepts is a file DevEco can read: UTF-8, no BOM, no CRLF. The three
    // are asserted because this file was written on Windows, where two of them go wrong silently and
    // the resource compiler then answers with a message about a line nobody can find.
    const zhBytes = readFileSync(zhStringsPath);
    assert.notEqual([zhBytes[0], zhBytes[1], zhBytes[2]].join(','), '239,187,191',
        'zh_CN/element/string.json must be UTF-8 without a BOM');
    assert.equal(zhBytes.includes(13), false,
        'zh_CN/element/string.json must use LF line endings, like the rest of the repository');
    // And it really is UTF-8: the Chinese name has to survive the file, or the launcher shows mojibake.
    assert.equal(zhBytes.toString('utf8'), readFileSync(zhStringsPath, 'utf8'),
        'zh_CN/element/string.json is not valid UTF-8 - the Chinese name would be mangled on device');
});

// ---------------------------------------------------------------------------
// 3. `module.json5`: one device type, two readable descriptions, the two icons as T-02 wired them
// ---------------------------------------------------------------------------

test('T-03 DoD 3: module.json5 declares only the phone, describes itself in readable English, and pins the two icons T-02 wired', () => {
    const raw = readText(moduleJsonPath, 'entry/src/main/module.json5');
    const manifest = readJson5(moduleJsonPath, 'entry/src/main/module.json5');
    const module = manifest?.module;
    assert.ok(module !== undefined && typeof module === 'object',
        'entry/src/main/module.json5 has no `module` object, so its identity cannot be read');

    // PRD §7: `phone` only. The list is asserted as the whole array, not as "contains phone": a
    // declared device type is a device the reviewer may hold the app to, and nothing here has ever
    // been run on a tablet (PRD MH3). `deepEqual` on the array is what makes the leftover `tablet`
    // visible instead of merely present.
    assert.deepEqual(module.deviceTypes, ['phone'],
        'deviceTypes must be exactly ["phone"] - a declared device nobody tested is a review finding '
        + '(PRD §7, MH3); it is ' + JSON.stringify(module.deviceTypes));

    const abilities = module.abilities;
    assert.ok(Array.isArray(abilities) && abilities.length === 1,
        'module.json5 must still declare exactly one ability, got '
        + JSON.stringify(Array.isArray(abilities) ? abilities.length : abilities));
    const ability = abilities[0];

    // Two descriptions, both of them read by a person: the module's shows up in application info, the
    // ability's on the launch details. "M1 probe shell" was an honest label for a probe and is a
    // review finding in a store package (PRD MH3, M2 DoD 1).
    for (const [where, value] of [['module.description', module.description],
        ['abilities[0].description', ability.description]]) {
        assert.equal(typeof value, 'string', where + ' is not a string: ' + JSON.stringify(value));
        const text = value.trim();
        assert.ok(text.length >= 8,
            where + ' must be a readable description, not an empty or stub value: ' + JSON.stringify(value));
        assert.doesNotMatch(text, /probe/i,
            where + ' must no longer describe a probe shell (PRD MH3, M2 DoD 1): ' + JSON.stringify(value));
        assert.doesNotMatch(text, /\bM1\b/,
            where + ' must not name the M1 milestone: it ships as 1.0.0 (PRD §7): ' + JSON.stringify(value));
        // Readable English: printable ASCII. A CJK description here would be untranslated text on an
        // English device, and a control character would be a broken file.
        assert.match(text, /^[\x20-\x7E]+$/,
            where + ' must be plain printable English: ' + JSON.stringify(value));
        assert.match(text, /^[A-Z]/,
            where + ' should read as a sentence - an upper-case first letter: ' + JSON.stringify(value));
    }
    assert.notEqual(module.description.trim(), ability.description.trim(),
        'the module and the ability describe two different things; two identical sentences are one '
        + 'description copied, and a copy drifts from whatever it was copied from');

    // Two icon wires live in this file, and both belong to T-02: the ability's own icon and the
    // start-window icon (the other two wires are `app.json5`'s `icon` and `layered_image.json` - T-02's
    // DoD section, the four-wire item). T-02 moved them to the layered icon and the start icon; this
    // case pins what it left, so a later edit that points one back at the placeholder still reddens.
    assert.equal(ability.icon, '$media:layered_image',
        'T-02 moved abilities[0].icon to "$media:layered_image"; this case pins it so a later edit back '
        + 'to the placeholder reddens here, got ' + JSON.stringify(ability.icon));
    assert.equal(ability.startWindowIcon, '$media:startIcon',
        'T-02 moved abilities[0].startWindowIcon to "$media:startIcon" - the transparent derived start '
        + 'icon (CRD 0004); this case pins it, got ' + JSON.stringify(ability.startWindowIcon));
    assert.equal(ability.label, '$string:app_name',
        'the ability label points at the same name resource as the app label, got '
        + JSON.stringify(ability.label));

    // The rest of the manifest is not this task's either. It is a shared file with a load-bearing
    // comment block - the clipboard decision - and a rewrite that drops it silently un-decides T-28.
    assert.equal(module.name, 'entry', 'module.name is not part of this task, got ' + JSON.stringify(module.name));
    assert.equal(module.type, 'entry', 'module.type is not part of this task, got ' + JSON.stringify(module.type));
    assert.equal(module.mainElement, 'EntryAbility',
        'module.mainElement is not part of this task, got ' + JSON.stringify(module.mainElement));
    assert.equal(ability.name, 'EntryAbility',
        'abilities[0].name is not part of this task, got ' + JSON.stringify(ability.name));
    assert.equal(ability.srcEntry, './ets/entryability/EntryAbility.ets',
        'abilities[0].srcEntry is not part of this task, got ' + JSON.stringify(ability.srcEntry));

    // The comment block that carries a decision, checked on the raw text: a JSON5 edit that rewrites
    // the object and re-emits it drops every comment, and the file still parses. Three phrases, one
    // per paragraph of it, so a partial loss is visible too.
    assert.match(raw, /WRITE-ONLY/,
        'the clipboard comment block must survive this task\'s edit: it carries the decision that the '
        + 'app does not read the clipboard (T-28)');
    assert.match(raw, /9568289/, 'and it still names the install error that decided it');
    assert.match(raw, /docs\/evidence\/M4\/T-12-clipboard\.md/, 'and still cites where the evidence lives');

    // The permission set is untouched, and it is one line of `requestPermissions` away from a bundle
    // the installer refuses (the comment block above says so). Named here because this file's whole
    // risk is "somebody edited a shared manifest and took something else with it".
    assert.deepEqual((module.requestPermissions ?? []).map((entry) => entry.name), ['ohos.permission.INTERNET'],
        'requestPermissions must still be exactly the network permission: '
        + JSON.stringify((module.requestPermissions ?? []).map((entry) => entry.name)));
});
