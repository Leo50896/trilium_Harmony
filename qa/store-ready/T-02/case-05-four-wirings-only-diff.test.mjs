// T-02 DoD 6 (T-03 correction) — the four icon wirings are in place in the two manifests, and a
// field-level diff against T-03's own commit shows those three references changed and nothing else.
//
// Traceability: task T-02 (`docs/tasks/tasks.md` v17, section "T-02 — 四张图与四处接线"), DoD item 6
// ("四处接线全到位：`layered_image.json` 内容正确；`app.json5` 的 `icon` == `"$media:layered_image"`；
// `module.json5` 的 `abilities[0].icon` == `"$media:layered_image"`；`module.json5` 的
// `abilities[0].startWindowIcon` == `"$media:startIcon"`。其余字段与 `T-03` 交付时逐字相同"), read together
// with T-03's dated correction ("那三处接线 ... 归 `T-02` 改 ... 用例钉的是这三处的终值") and T-03 DoD 1
// (which is why T-03's commit is recognisable by `versionName "1.0.0"`). Milestone case M2-09 of the
// `M2-plan` case list, whose risk R2 is the reason this file pins the *final* icon values instead of
// leaving them to `M2-01`.
//
// It proves, from the manifest texts alone:
//   1. `AppScope/resources/base/media/layered_image.json` names `$media:background` / `$media:foreground`;
//   2. `AppScope/app.json5` -> `app.icon` is `"$media:layered_image"`;
//   3. `entry/src/main/module.json5` -> `module.abilities[0].icon` is `"$media:layered_image"`;
//   4. `module.abilities[0].startWindowIcon` is `"$media:startIcon"`;
//   5. and a field-level diff of the two manifests against T-03's own commit, both sides parsed by the
//      JSON5 reader below, changes at exactly those three leaf paths and at no other leaf.
//
// Why this case parses instead of grepping. DoD 6 ends with "every other field identical to what T-03
// delivered" - a statement about FIELDS, not about lines. A line diff would go red on a re-indent, a
// reordered key or a comment, and a `grep` for the four strings would go green on a file that also lost
// `requestPermissions`. So both sides are parsed (comments and formatting are not fields, by
// construction), the three reference paths are deleted from two deep copies, and what is left must be
// equal. The set of differing leaf paths is checked as well, so a fourth field that moved is named in
// the failure message instead of hiding behind "objects are not deeply equal".
//
// Why the baseline is T-03's own commit. T-03 and T-02 share the two manifest files (`tasks.md`, T-02's
// "Files it owns" line) and T-03 landed first. "Nothing else moved" therefore has exactly one meaning:
// the two files must still be the files T-03 delivered, except for the three references. Diffing
// against T-03's parent, or against today's HEAD, would answer a different question.
//
// Why the commit is found by its content, not by a sha or by the tag alone. Four commits in this
// repository carry `(crew T-03)` in the subject - three belong to earlier jobs in the same repository.
// The tag therefore narrows the search; what identifies *this* T-03 is T-03 DoD 1: it is the `(crew
// T-03)` commit that brings `app.json5` to `versionName "1.0.0"` from something else. Exactly one
// commit may match, and if a second ever does, which commit this case measures would become a guess, so
// it stops instead of picking one.
//
// What this case does NOT prove: that the device draws these icons (T-02 DoD 7 and 8 - four screenshots
// in `evidence/T-02-icons.md`), that the launcher resolves a layered image at all, or what AGC shows.
// Those need a device or an account, not a repository (`qa/gaps.md` G1, G4). It also does not run a
// build: these are manifests, and the build's own effect on `dist-manifest.sha256` is T-02 DoD 9.
//
// The red proof at the bottom needs no fixture folder and writes nothing, anywhere: the two mutations
// are made on `structuredClone` copies in memory, and the very same assertion functions are required to
// throw. A third mutation rewrites comments only and must stay green - that is the control which says
// the comparison is field-level rather than line-level.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(HERE, '..', '..', '..');

const LAYERED_IMAGE = 'AppScope/resources/base/media/layered_image.json';
const APP_MANIFEST = 'AppScope/app.json5';
const MODULE_MANIFEST = 'entry/src/main/module.json5';

/** Every commit of this repository whose subject says it belongs to a task T-03. */
const TASK_TAG = '(crew T-03)';
/** T-03 DoD 1: the identity commit is the one that brings `app.json5` to this version name. */
const T03_VERSION_NAME = '1.0.0';

/**
 * The three reference fields T-02 is allowed to move, with the value each must hold today
 * (`required`) and the placeholder T-03's delivery carried (`beforeT03`).
 *
 * `leaf` is a dotted path with array indices: the same string is used to read the value, to delete the
 * field before the deep comparison, and to say which field went wrong in a failure message.
 */
const WIRES = [
    {
        file: APP_MANIFEST,
        leaf: 'app.icon',
        required: '$media:layered_image',
        beforeT03: '$media:app_icon',
    },
    {
        file: MODULE_MANIFEST,
        leaf: 'module.abilities[0].icon',
        required: '$media:layered_image',
        beforeT03: '$media:app_icon',
    },
    {
        file: MODULE_MANIFEST,
        leaf: 'module.abilities[0].startWindowIcon',
        required: '$media:startIcon',
        beforeT03: '$media:app_icon',
    },
];

/** What `layered_image.json` must say: the two layer names, and no third layer. */
const LAYERED_IMAGE_VALUE = {
    'layered-image': {
        background: '$media:background',
        foreground: '$media:foreground',
    },
};

/** The label this case uses for one leaf of one manifest, e.g. `AppScope/app.json5 app.icon`. */
function wireLabel(file, leaf) {
    return file + ' ' + leaf;
}

/** Run git read-only against the repository this checkout is. */
function git(args) {
    const result = spawnSync('git', args, {
        cwd: REPO_ROOT,
        encoding: 'utf8',
        maxBuffer: 64 * 1024 * 1024,
        windowsHide: true,
    });
    if (result.error !== undefined) {
        assert.fail('git could not be started, and this case reads the manifests out of history with '
            + 'it: ' + String(result.error));
    }
    return result;
}

/** A tracked file as it stands in the working tree (the text a build would read). */
function readText(relative) {
    return readFileSync(join(REPO_ROOT, ...relative.split('/')), 'utf8');
}

/** A tracked file as it is at one revision, or `null` when that revision or that path has no file. */
function textAt(rev, relative) {
    const result = git(['show', rev + ':' + relative]);
    return result.status === 0 ? result.stdout : null;
}

/**
 * A JSON5 reader for the subset these manifests use, written here on purpose.
 *
 * `JSON.parse` cannot read either manifest: `module.json5` carries `//` comments, and JSON5 also allows
 * block comments, trailing commas, single-quoted strings, unquoted keys, `+`-signed and hexadecimal
 * numbers, `.5`, `5.` and the line continuations inside strings. The reader below accepts all of that
 * and returns plain JSON values. What it refuses is what a manifest must never contain: a comment that
 * is never closed, a string across a line break, a value it does not know, leftover text after the
 * top-level value, and the same key twice in one object (a loader would keep only the last one, so a
 * duplicate is a real hazard and this case will not silently pick a winner).
 *
 * Comments are dropped and formatting is not represented at all: that is what makes the comparison
 * below a comparison of FIELDS. A line-level diff would call a rewritten comment a change.
 */
function parseJson5(text, label) {
    let i = 0;
    const n = text.length;

    function fail(message) {
        const before = text.slice(0, i);
        const line = before.split('\n').length;
        const column = i - before.lastIndexOf('\n');
        assert.fail(label + ' JSON5: ' + message + ' (line ' + line + ', column ' + column + ')');
    }

    function skipSpaceAndComments() {
        for (;;) {
            while (i < n && /\s/.test(text[i])) i++;
            if (text.startsWith('//', i)) {
                while (i < n && text[i] !== '\n') i++;
                continue;
            }
            if (text.startsWith('/*', i)) {
                const end = text.indexOf('*/', i + 2);
                if (end === -1) fail('a `/* ... ` comment is never closed');
                i = end + 2;
                continue;
            }
            return;
        }
    }

    function parseString() {
        const quote = text[i];
        i++;
        let out = '';
        while (i < n) {
            const ch = text[i];
            if (ch === quote) {
                i++;
                return out;
            }
            if (ch === '\\') {
                i++;
                if (i >= n) fail('a string ends with a lone backslash');
                const esc = text[i];
                i++;
                if (esc === 'n') out += '\n';
                else if (esc === 't') out += '\t';
                else if (esc === 'r') out += '\r';
                else if (esc === 'b') out += '\b';
                else if (esc === 'f') out += '\f';
                else if (esc === 'v') out += '\v';
                else if (esc === '0') out += '\0';
                else if (esc === 'x') {
                    const hex = text.slice(i, i + 2);
                    if (!/^[0-9a-fA-F]{2}$/.test(hex)) fail('`\\x` is not followed by two hex digits');
                    out += String.fromCharCode(parseInt(hex, 16));
                    i += 2;
                } else if (esc === 'u') {
                    if (text[i] === '{') {
                        const end = text.indexOf('}', i);
                        if (end === -1) fail('`\\u{` is never closed');
                        const hex = text.slice(i + 1, end);
                        if (!/^[0-9a-fA-F]{1,6}$/.test(hex)) fail('`\\u{...}` is not 1-6 hex digits');
                        out += String.fromCodePoint(parseInt(hex, 16));
                        i = end + 1;
                    } else {
                        const hex = text.slice(i, i + 4);
                        if (!/^[0-9a-fA-F]{4}$/.test(hex)) fail('`\\u` is not followed by four hex digits');
                        out += String.fromCharCode(parseInt(hex, 16));
                        i += 4;
                    }
                } else if (esc === '\n' || esc === '\r') {
                    // A JSON5 line continuation inside a string: nothing is appended.
                    if (esc === '\r' && text[i] === '\n') i++;
                } else {
                    // `\'`, `\"`, `\\`, `\/` and the like stand for the character itself.
                    out += esc;
                }
                continue;
            }
            if (ch === '\n' || ch === '\r') {
                fail('a string runs across a line break without an escape, which no JSON5 loader accepts');
            }
            out += ch;
            i++;
        }
        fail('a string is never closed');
    }

    function parseNumber() {
        const match = /^[+-]?(?:0[xX][0-9a-fA-F]+|Infinity|NaN|(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?)/
            .exec(text.slice(i));
        if (match === null) {
            fail('a value starts with ' + JSON.stringify(text[i]) + ', which is not a JSON5 value');
        }
        i += match[0].length;
        const raw = match[0];
        const sign = raw.startsWith('-') ? -1 : 1;
        const body = raw.replace(/^[+-]/, '');
        if (body === 'Infinity') return sign * Infinity;
        if (body === 'NaN') return NaN;
        if (/^0[xX]/.test(body)) return sign * parseInt(body.slice(2), 16);
        return sign * Number(body);
    }

    function parseIdentifier() {
        const match = /^[A-Za-z_$][A-Za-z0-9_$]*/.exec(text.slice(i));
        if (match === null) fail('a key is not a string and not an identifier');
        i += match[0].length;
        return match[0];
    }

    function parseObject() {
        i++; // '{'
        const out = {};
        skipSpaceAndComments();
        if (text[i] === '}') {
            i++;
            return out;
        }
        for (;;) {
            skipSpaceAndComments();
            const key = text[i] === '"' || text[i] === "'" ? parseString() : parseIdentifier();
            skipSpaceAndComments();
            if (text[i] !== ':') fail('after the key ' + JSON.stringify(key) + ' a `:` must follow');
            i++;
            const value = parseValue();
            if (Object.prototype.hasOwnProperty.call(out, key)) {
                fail('the key ' + JSON.stringify(key) + ' appears twice in one object; a loader keeps only '
                    + 'the last one, so this case refuses to guess which one is meant');
            }
            out[key] = value;
            skipSpaceAndComments();
            if (text[i] === ',') {
                i++;
                skipSpaceAndComments();
                if (text[i] === '}') { // trailing comma
                    i++;
                    return out;
                }
                continue;
            }
            if (text[i] === '}') {
                i++;
                return out;
            }
            fail('expected `,` or `}` after the value of ' + JSON.stringify(key));
        }
    }

    function parseArray() {
        i++; // '['
        const out = [];
        skipSpaceAndComments();
        if (text[i] === ']') {
            i++;
            return out;
        }
        for (;;) {
            out.push(parseValue());
            skipSpaceAndComments();
            if (text[i] === ',') {
                i++;
                skipSpaceAndComments();
                if (text[i] === ']') { // trailing comma
                    i++;
                    return out;
                }
                continue;
            }
            if (text[i] === ']') {
                i++;
                return out;
            }
            fail('expected `,` or `]` after array element ' + (out.length - 1));
        }
    }

    function parseValue() {
        skipSpaceAndComments();
        const ch = text[i];
        if (ch === '{') return parseObject();
        if (ch === '[') return parseArray();
        if (ch === '"' || ch === "'") return parseString();
        if (ch === undefined) fail('the text ends where a value was expected');
        if (ch === '-' || ch === '+' || ch === '.' || (ch >= '0' && ch <= '9')) return parseNumber();
        const word = parseIdentifier();
        if (word === 'true') return true;
        if (word === 'false') return false;
        if (word === 'null') return null;
        if (word === 'Infinity') return Infinity;
        if (word === 'NaN') return NaN;
        fail('the bare word ' + JSON.stringify(word) + ' is not a JSON5 value');
    }

    skipSpaceAndComments();
    const value = parseValue();
    skipSpaceAndComments();
    if (i !== n) {
        fail('text is left over after the top-level value: ' + JSON.stringify(text.slice(i, i + 24)));
    }
    return value;
}

/** The value at a dotted path such as `module.abilities[0].icon`, or `undefined`. */
function readPath(doc, dotted) {
    let node = doc;
    for (const step of dotted.split('.')) {
        const match = /^([A-Za-z_$][A-Za-z0-9_$]*)((?:\[\d+\])*)$/.exec(step);
        assert.notEqual(match, null, 'this case has a malformed path step ' + JSON.stringify(step));
        node = node === null || node === undefined ? undefined : node[match[1]];
        for (const index of match[2].match(/\d+/g) ?? []) {
            node = node === null || node === undefined ? undefined : node[Number(index)];
        }
    }
    return node;
}

/**
 * Every leaf of a document as `Map<path, value>`, where a leaf is a string, number, boolean or null.
 * An empty object or array is a leaf too, so replacing `{}` with `[]` is still visible as a change.
 */
function leafEntries(value, prefix, into) {
    if (Array.isArray(value)) {
        if (value.length === 0) into.set(prefix, 'an empty array');
        else value.forEach((item, index) => leafEntries(item, prefix + '[' + index + ']', into));
        return into;
    }
    if (value !== null && typeof value === 'object') {
        const keys = Object.keys(value);
        if (keys.length === 0) into.set(prefix, 'an empty object');
        for (const key of keys) leafEntries(value[key], prefix === '' ? key : prefix + '.' + key, into);
        return into;
    }
    into.set(prefix, value);
    return into;
}

/** Every leaf path on which two documents differ, as `{ path, change, detail }`, sorted by path. */
function fieldDiff(before, after) {
    const oldLeaves = leafEntries(before, '', new Map());
    const newLeaves = leafEntries(after, '', new Map());
    const changes = [];
    for (const [path, value] of newLeaves) {
        if (!oldLeaves.has(path)) {
            changes.push({ path, change: 'added', detail: JSON.stringify(value) });
        } else if (!Object.is(oldLeaves.get(path), value)) {
            changes.push({
                path,
                change: 'changed',
                detail: JSON.stringify(oldLeaves.get(path)) + ' -> ' + JSON.stringify(value),
            });
        }
    }
    for (const [path, value] of oldLeaves) {
        if (!newLeaves.has(path)) {
            changes.push({ path, change: 'removed', detail: 'was ' + JSON.stringify(value) });
        }
    }
    changes.sort((left, right) => (left.path < right.path ? -1 : left.path > right.path ? 1 : 0));
    return changes;
}

/**
 * A copy of the two manifests with the three reference fields removed.
 *
 * Each field must be present before it is deleted: if one is missing, "delete it from both sides and
 * compare" would compare two absent fields and prove nothing, so that case is refused up front.
 */
function withoutWireFields(app, module) {
    const appCopy = structuredClone(app);
    const moduleCopy = structuredClone(module);

    assert.equal(Object.prototype.hasOwnProperty.call(appCopy?.app ?? {}, 'icon'), true,
        APP_MANIFEST + ' has no `app.icon`, so the reference T-02 DoD 6 pins is missing (there is '
        + 'nothing to compare against T-03\'s delivery either)');

    const abilities = moduleCopy?.module?.abilities;
    assert.equal(Array.isArray(abilities) && abilities.length >= 1, true,
        MODULE_MANIFEST + ' has no `module.abilities[0]`, so the two ability-level references T-02 DoD 6 '
        + 'pins are missing');
    for (const field of ['icon', 'startWindowIcon']) {
        assert.equal(Object.prototype.hasOwnProperty.call(abilities[0], field), true,
            MODULE_MANIFEST + ' has no `module.abilities[0].' + field + '`, so that reference T-02 DoD 6 '
            + 'pins is missing');
        delete abilities[0][field];
    }
    delete appCopy.app.icon;

    return { app: appCopy, module: moduleCopy };
}

/** Assertion 1: the four wirings, each read from the parsed manifest it belongs to. */
function assertFourWirings(layeredImage, app, module, label) {
    assert.deepEqual(layeredImage, LAYERED_IMAGE_VALUE,
        label + ': ' + LAYERED_IMAGE + ' must name exactly the two layers T-02 DoD 6 pins - '
        + '`background` "$media:background" and `foreground` "$media:foreground" - because a layered '
        + 'icon whose manifest names a layer that does not exist falls back to the plain icon. Read: '
        + JSON.stringify(layeredImage));

    const documents = new Map([
        [APP_MANIFEST, app],
        [MODULE_MANIFEST, module],
    ]);
    for (const wire of WIRES) {
        const actual = readPath(documents.get(wire.file), wire.leaf);
        assert.equal(actual, wire.required,
            label + ': T-02 DoD 6 requires `' + wire.leaf + '` of ' + wire.file + ' to be '
            + JSON.stringify(wire.required) + ' (wire ' + (WIRES.indexOf(wire) + 2) + ' of the four), '
            + 'and it reads ' + JSON.stringify(actual) + '. A different value here means that wire was '
            + 'never thrown, was thrown twice, or drifted back to the placeholder - and then the layer '
            + 'or the transparent start icon it names is not the one the task built.');
    }
}

/** Assertion 2: nothing moved since T-03's delivery except exactly those three reference fields. */
function assertOnlyWireFieldsChanged(t03App, t03Module, app, module, label) {
    // (a) The three fields really are the ones that moved, and they moved off T-03's placeholder.
    const before03 = new Map([
        [APP_MANIFEST, t03App],
        [MODULE_MANIFEST, t03Module],
    ]);
    for (const wire of WIRES) {
        const actual = readPath(before03.get(wire.file), wire.leaf);
        assert.equal(actual, wire.beforeT03,
            label + ': at T-03\'s own commit, `' + wire.leaf + '` of ' + wire.file + ' must still be '
            + 'T-03\'s placeholder ' + JSON.stringify(wire.beforeT03) + ' - T-02 is the task that moves '
            + 'it (`tasks.md`, T-03\'s dated correction). It reads ' + JSON.stringify(actual) + ', so '
            + 'this case is diffing against the wrong side, or T-03 changed a field it said it left alone.');
    }

    // (b) Name every leaf that differs, so "only those three" is a checked set and not a hope. This
    //     runs before the deep comparison on purpose: when a fourth field moved, the failure has to say
    //     which field, in which file, and not only "objects are not deeply equal".
    const changes = [
        ...fieldDiff(t03App, app).map((change) => ({ ...change, label: wireLabel(APP_MANIFEST, change.path) })),
        ...fieldDiff(t03Module, module).map((change) => ({ ...change, label: wireLabel(MODULE_MANIFEST, change.path) })),
    ];
    const expected = WIRES.map((wire) => wireLabel(wire.file, wire.leaf)).sort();
    const actualLabels = changes.map((change) => change.label).sort();
    const described = changes.map((change) => change.label + ' ' + change.change + ' (' + change.detail + ')');

    const missing = expected.filter((path) => !actualLabels.includes(path));
    const extra = actualLabels.filter((path) => !expected.includes(path));
    assert.equal(actualLabels.length, expected.length,
        label + ': between T-03\'s own commit and today, exactly ' + expected.length + ' leaf(es) may '
        + 'differ - the three icon references - and this diff has ' + actualLabels.length + ': '
        + JSON.stringify(described) + '. Extra: ' + JSON.stringify(extra) + ' (a field T-02 was not '
        + 'allowed to touch). Missing: ' + JSON.stringify(missing) + ' (a reference that is no longer '
        + 'T-02\'s - it went back to what T-03 delivered, so the wire was undone).');

    for (const path of expected) {
        assert.equal(actualLabels.includes(path), true,
            label + ': the diff must include ' + path + ', because that is one of the three references '
            + 'T-02 moved. This diff reads: ' + JSON.stringify(described));
    }

    // (c) Field-level: delete exactly those three paths from both sides; the rest must be equal. This is
    //     the DoD sentence itself, checked structurally: the two documents must be the doc T-03
    //     delivered, not merely "differ in a naming way that a path list happens to cover".
    const left = withoutWireFields(t03App, t03Module);
    const right = withoutWireFields(app, module);

    assert.deepEqual(right.app, left.app,
        label + ': apart from `app.icon`, ' + APP_MANIFEST + ' must still be the file T-03 delivered '
        + '(T-02 DoD 6: "every other field identical to what T-03 delivered"). It is not, so T-02\'s '
        + 'commit changed something beyond its three references.');

    assert.deepEqual(right.module, left.module,
        label + ': apart from `module.abilities[0].icon` and `module.abilities[0].startWindowIcon`, '
        + MODULE_MANIFEST + ' must still be the file T-03 delivered (T-02 DoD 6). It is not, so T-02\'s '
        + 'commit changed something beyond its three references.');

    return { changes: described, expected };
}

let discovered = null;

/**
 * T-03's own commit: the one tagged `(crew T-03)` whose `app.json5` brings `versionName` to `1.0.0`.
 *
 * The tag alone is not enough - three earlier jobs in this repository also have a task T-03 - and a sha
 * written down here would be a copy that drifts. T-03 DoD 1 is the identity of that commit: it is the
 * commit that sets `versionName "1.0.0"` (its parent does not carry it yet). Exactly one commit may
 * match; if a second ever does, this case stops rather than choosing which T-03 to measure.
 */
function t03Commit() {
    if (discovered !== null) return discovered;

    const log = git(['log', '--no-color', '--format=%H%x09%s']);
    assert.equal(log.status, 0, '`git log` failed, so T-03\'s own commit cannot be found:\n' + log.stderr);

    const tagged = [];
    for (const line of log.stdout.split('\n')) {
        if (line.trim() === '') continue;
        const tab = line.indexOf('\t');
        assert.notEqual(tab, -1, 'unexpected `git log --format=%H%x09%s` line: ' + JSON.stringify(line));
        const sha = line.slice(0, tab);
        const subject = line.slice(tab + 1);
        if (subject.includes(TASK_TAG)) tagged.push({ sha, subject });
    }
    assert.notEqual(tagged.length, 0,
        'no commit in this history has ' + JSON.stringify(TASK_TAG) + ' in its subject, so T-03 never '
        + 'landed and there is no delivery to diff the manifests against');

    const landings = [];
    for (const candidate of tagged) {
        const appText = textAt(candidate.sha, APP_MANIFEST);
        if (appText === null) continue;
        // Cheap filter first: only a commit whose text could say 1.0.0 is parsed at all, so an
        // unrelated job's manifest is never fed to the reader just to be rejected.
        if (!/"versionName"\s*:\s*"1\.0\.0"/.test(appText)) continue;

        const shortSha = candidate.sha.slice(0, 7);
        const app = parseJson5(appText, APP_MANIFEST + ' at ' + shortSha);
        if (app?.app?.versionName !== T03_VERSION_NAME) continue;

        const parentText = textAt(candidate.sha + '^', APP_MANIFEST);
        const parentApp = parentText === null
            ? null
            : parseJson5(parentText, APP_MANIFEST + ' at ' + shortSha + '^');
        if (parentApp?.app?.versionName === T03_VERSION_NAME) {
            // An identically versioned re-commit of T-03 is not the landing of the identity; the case
            // would then have two possible left-hand sides.
            continue;
        }

        landings.push({ ...candidate, appText, parentAppText: parentText });
    }

    assert.equal(landings.length, 1,
        'T-03 is the one ' + TASK_TAG + ' commit that brings ' + APP_MANIFEST + ' to versionName '
        + JSON.stringify(T03_VERSION_NAME) + ' (T-03 DoD 1); expected exactly 1, found ' + landings.length
        + '. Tagged commits seen: '
        + JSON.stringify(tagged.map((commit) => commit.sha.slice(0, 7) + ' ' + commit.subject)));

    const landing = landings[0];
    const moduleText = textAt(landing.sha, MODULE_MANIFEST);
    assert.notEqual(moduleText, null,
        'T-03\'s commit has no ' + MODULE_MANIFEST + ', so the two ability references cannot be diffed '
        + 'against what T-03 delivered');

    const parentRev = git(['rev-parse', landing.sha + '^']);
    assert.equal(parentRev.status, 0, 'the commit ' + landing.sha + ' has no parent to diff against');

    discovered = {
        sha: landing.sha,
        subject: landing.subject,
        parentSha: parentRev.stdout.trim(),
        appText: landing.appText,
        moduleText,
    };
    return discovered;
}

/** Run a function that must throw, and print the assertion's own message when it does. */
function expectRed(label, run, pattern) {
    let message = null;
    try {
        run();
    } catch (error) {
        message = error instanceof Error ? error.message : String(error);
    }
    assert.notEqual(message, null, label + ': the assertion did NOT fail on input that is wrong, so this '
        + 'case would pass a manifest that does not hold T-02 DoD 6 - it is not measuring anything');
    assert.match(message, pattern, label + ': the assertion failed, but not for the reason this mutation '
        + 'is about. It said: ' + message);
    console.log('RED as designed - ' + label + ': ' + message.split('\n')[0]);
}

test('T-02 DoD 6: the four icon wirings are in place in the three manifest files', () => {
    const layeredImage = parseJson5(readText(LAYERED_IMAGE), LAYERED_IMAGE);
    const app = parseJson5(readText(APP_MANIFEST), APP_MANIFEST);
    const module = parseJson5(readText(MODULE_MANIFEST), MODULE_MANIFEST);

    assertFourWirings(layeredImage, app, module, 'working tree');

    console.log('wire 1  ' + LAYERED_IMAGE + ': background ' + JSON.stringify(layeredImage['layered-image'].background)
        + ', foreground ' + JSON.stringify(layeredImage['layered-image'].foreground));
    for (const wire of WIRES) {
        const document = wire.file === APP_MANIFEST ? app : module;
        console.log('wire ' + (WIRES.indexOf(wire) + 2) + '  ' + wire.file + ' ' + wire.leaf + ': '
            + JSON.stringify(readPath(document, wire.leaf)));
    }
    console.log('read from the working tree, with this case\'s own JSON5 reader (comments are not fields)');
});

test('T-02 DoD 6 + T-03 correction: only those three references changed since T-03\'s own commit', () => {
    const commit = t03Commit();
    const t03App = parseJson5(commit.appText, APP_MANIFEST + ' at ' + commit.sha.slice(0, 7));
    const t03Module = parseJson5(commit.moduleText, MODULE_MANIFEST + ' at ' + commit.sha.slice(0, 7));
    const app = parseJson5(readText(APP_MANIFEST), APP_MANIFEST);
    const module = parseJson5(readText(MODULE_MANIFEST), MODULE_MANIFEST);

    const summary = assertOnlyWireFieldsChanged(t03App, t03Module, app, module, 'T-03 -> today');

    // The fourth wire is a file T-02 adds; at T-03 it did not exist at all, which is why the two
    // manifests' field diff is the whole of the change there.
    assert.equal(textAt(commit.sha, LAYERED_IMAGE), null,
        LAYERED_IMAGE + ' exists at T-03\'s commit (' + commit.sha.slice(0, 7) + '). T-02 owns that file '
        + '(its "Files it owns" line), so finding it already present means the baseline of this case is '
        + 'not the delivery T-02 started from, and "only the three references changed" is being measured '
        + 'against the wrong commit.');

    console.log('T-03 commit ' + commit.sha.slice(0, 7) + ' "' + commit.subject + '", parent '
        + commit.parentSha.slice(0, 7) + ' (found by tag + T-03 DoD 1, not by a written-down sha)');
    for (const wire of WIRES) {
        const document = wire.file === APP_MANIFEST ? t03App : t03Module;
        console.log('  ' + wire.file + ' ' + wire.leaf + ': ' + JSON.stringify(readPath(document, wire.leaf))
            + ' -> ' + JSON.stringify(wire.required));
    }
    console.log('differing leaf paths: exactly ' + summary.expected.length + ' - '
        + JSON.stringify(summary.expected));
    console.log('after deleting those three paths from both sides: the two manifests are field-for-field '
        + 'equal to what T-03 delivered');
    console.log(LAYERED_IMAGE + ' is absent at T-03, so the fourth wire is T-02\'s new file, not a '
        + 'manifest edit');
});

test('T-02 DoD 6: the JSON5 reader this case leans on reads the manifests\' dialect and refuses a duplicate key', () => {
    // The comparison below is only as good as the reader under it, so the reader gets a fixture whose
    // expected value is written out by hand. Comments, a trailing comma, single quotes, an unquoted key,
    // a `\u` escape, a line continuation inside a string and a hex number: every one of them appears in,
    // or is legal in, one of the two manifests.
    const sample = [
        '// a line comment',
        '/* and a block comment */',
        '{',
        "  unquoted: 'single quotes',",
        '  "quoted": "line \\u0041 continu\\',
        'ation",',
        '  list: [1, 2, 3,],',
        '  hex: 0x10,',
        '  yes: true,',
        '}',
    ].join('\n');
    assert.deepEqual(parseJson5(sample, 'reader self-check'), {
        unquoted: 'single quotes',
        quoted: 'line A continuation',
        list: [1, 2, 3],
        hex: 16,
        yes: true,
    }, 'the JSON5 reader must read this dialect and must not keep comments as data; if it does not, '
        + 'every comparison this case makes is about a document the product will never load');
    console.log('reader self-check: comments, trailing commas, single quotes, an unquoted key, a \\u escape, '
        + 'a line continuation and a hex number all read back as values, and no comment survives into the '
        + 'result');

    // A duplicate key is the one thing a manifest must never contain silently: a loader keeps the last
    // one, so "which value is wired" would depend on line order. The reader refuses instead of guessing.
    expectRed('a duplicate key in one object',
        () => parseJson5('{ "a": 1, "a": 2 }', 'duplicate-key sample'),
        /appears twice/);
    expectRed('text left over after the top-level value',
        () => parseJson5('{} trailing', 'trailing-garbage sample'),
        /left over after the top-level value/);
});

test('T-02 DoD 6: the assertions above go red on a drifted field and on a drifted wire (in memory only)', () => {
    const commit = t03Commit();
    const t03App = parseJson5(commit.appText, APP_MANIFEST + ' at ' + commit.sha.slice(0, 7));
    const t03Module = parseJson5(commit.moduleText, MODULE_MANIFEST + ' at ' + commit.sha.slice(0, 7));
    const nowAppText = readText(APP_MANIFEST);
    const nowModuleText = readText(MODULE_MANIFEST);
    const layeredImage = parseJson5(readText(LAYERED_IMAGE), LAYERED_IMAGE);
    const app = parseJson5(nowAppText, APP_MANIFEST);
    const module = parseJson5(nowModuleText, MODULE_MANIFEST);

    // The unedited documents pass both halves. Without this, every "it went red" below would be
    // consistent with an assertion that always throws.
    assertFourWirings(layeredImage, app, module, 'in-memory control');
    assertOnlyWireFieldsChanged(t03App, t03Module, app, module, 'in-memory control');

    // Mutation 1: a NON-icon field moves. Nothing in the four wirings would notice, so this is the
    // mutation only the diff half can catch. `versionName` is the field T-03 DoD 1 owns.
    const driftedVersion = structuredClone(app);
    driftedVersion.app.versionName = '0.1.0';
    expectRed('app.versionName put back to "0.1.0"',
        () => assertOnlyWireFieldsChanged(t03App, t03Module, driftedVersion, module, 'mutated'),
        /app\.versionName/);

    // Mutation 2: an ICON field drifts back to the placeholder T-03 delivered. The wiring half must
    // catch it; the diff half must also catch it, because a reference that no longer moved is no longer
    // one of "those three references changed".
    const driftedIcon = structuredClone(app);
    driftedIcon.app.icon = '$media:app_icon';
    expectRed('app.icon back to $media:app_icon',
        () => assertFourWirings(layeredImage, driftedIcon, module, 'mutated'),
        /app\.icon.*\$media:layered_image/s);
    expectRed('app.icon back to $media:app_icon, seen by the diff half',
        () => assertOnlyWireFieldsChanged(t03App, t03Module, driftedIcon, module, 'mutated'),
        /app\.icon/);

    // Mutation 2b: the same drift in the ability-level start window reference, which is the one the
    // dark start window depends on (the user rejected the opaque version - T-02 DoD 4/8).
    const driftedStart = structuredClone(module);
    driftedStart.module.abilities[0].startWindowIcon = '$media:foreground';
    expectRed('abilities[0].startWindowIcon pointing at the wrong picture',
        () => assertFourWirings(layeredImage, app, driftedStart, 'mutated'),
        /startWindowIcon/);

    // Control 3: comments and blank lines are not fields. A line-level diff would call this a change;
    // this case must not, which is the whole reason it parses both sides.
    const commented = '/* this block comment was not in the committed file */\n'
        + nowModuleText
        + '\n// and neither was this trailing comment\n';
    assertOnlyWireFieldsChanged(t03App, t03Module, app,
        parseJson5(commented, 're-commented ' + MODULE_MANIFEST), 'comments-only copy');
    console.log('control held: a copy with added comments only is still field-for-field T-03\'s file plus '
        + 'the three references');

    // And the repository was never touched: the copy the mutations ran on is the parsed object, not a
    // file, so there is nothing to clean up and no temp folder to delete.
});
