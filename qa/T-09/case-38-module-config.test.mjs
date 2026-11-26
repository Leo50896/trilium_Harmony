// T-09 / C-38 - t09-module-config. Case of M0-plan section 4 ("### T-09 — 设备端测试模块").
// Traceability: docs/tasks/tasks.md v11 T-09 DoD item 2 ("`entry/build-profile.json5` 的 `targets` 含
// `{"name": "ohosTest"}`；`entry/oh-package.json5` 只多 `@ohos/hypium` 一个 devDependency") and item 7
// ("`ohpm install` 成功并把 `entry/oh-package-lock.json5` 提交"), together with the two facts DoD
// item 3's second command needs from this module (`-m entry_test`, and a `List.test.ets` that reaches
// the suite); case C-38 of M0-plan.
//
// What this case proves, in one line: the device test module is a declared module of `entry` - its
// `module.json5` is the five keys DevEco's `ohosTest` template writes and is named `entry_test`, its
// `List.test.ets` reaches `Entry.test.ets`, `build-profile.json5` carries an `ohosTest` target, and
// the module adds exactly one dependency whose version is the same in `oh-package.json5`, in the
// committed lock file, and in the package this working tree resolved.
//
// What it does not prove: that `aa test` then runs that suite (that is the device run: C-40 and its
// sealed evidence), and that the five keys are exactly today's DevEco template (a person compares the
// template at the path the module's own comment names).
//
// The knob: `QA_T09_ENTRY_DIR` points the case at another `entry/` directory. It exists so that a red
// proof can be produced without writing this repository: copy the six files into a `mkdtemp` root,
// break one, run the case with the knob set, and watch it go red.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { dirname, isAbsolute, join, resolve, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, '..', '..');

/** The `entry/` module this case reads. See the knob above. */
const entryDir = process.env.QA_T09_ENTRY_DIR ? resolve(process.env.QA_T09_ENTRY_DIR) : join(repoRoot, 'entry');

/** The six files item 2 and item 7 are about, as paths under `entry/`. */
const MODULE_FILES = {
    moduleManifest: 'src/ohosTest/module.json5',
    listTest: 'src/ohosTest/ets/test/List.test.ets',
    entryTest: 'src/ohosTest/ets/test/Entry.test.ets',
    buildProfile: 'build-profile.json5',
    ohPackage: 'oh-package.json5',
    ohPackageLock: 'oh-package-lock.json5'
};

const modulePath = (key) => join(entryDir, MODULE_FILES[key]);
const moduleText = (key) => readFileSync(modulePath(key), 'utf8');

/**
 * A JSON5 document, as far as these four files need it: `//` and block comments, plus trailing
 * commas. The lock file carries `https://...` inside a string, so the comment stripper walks the
 * text and only drops `//` outside a string - a regular expression would eat the URL and the case
 * would then fail on a file that is fine.
 */
function parseJson5(text, what) {
    let out = '';
    let quote = '';
    let i = 0;
    while (i < text.length) {
        const ch = text[i];
        const next = text[i + 1];
        if (quote !== '') {
            out += ch;
            if (ch === '\\') {
                out += next === undefined ? '' : next;
                i += 2;
                continue;
            }
            if (ch === quote) quote = '';
            i += 1;
            continue;
        }
        if (ch === '"' || ch === "'") {
            quote = ch;
            out += ch;
            i += 1;
            continue;
        }
        if (ch === '/' && next === '/') {
            while (i < text.length && text[i] !== '\n') i += 1;
            continue;
        }
        if (ch === '/' && next === '*') {
            i += 2;
            while (i < text.length && !(text[i] === '*' && text[i + 1] === '/')) i += 1;
            i += 2;
            continue;
        }
        out += ch;
        i += 1;
    }
    out = out.replace(/,\s*([}\]])/g, '$1');
    try {
        return JSON.parse(out);
    } catch (error) {
        assert.fail('`' + what + '` is not readable as JSON5: ' + error.message);
    }
}

/** Whether git tracks the file, asked of git itself rather than of a guess about `.gitignore`. */
function gitTracks(absolutePath) {
    const rel = relative(repoRoot, absolutePath);
    if (rel.startsWith('..') || isAbsolute(rel)) {
        return { tracked: false, why: 'not inside the repository (' + absolutePath + ')' };
    }
    const child = spawnSync('git', ['ls-files', '--error-unmatch', '--', rel], { cwd: repoRoot, encoding: 'utf8' });
    if (child.error !== undefined && child.error !== null) {
        return { tracked: false, why: 'git could not be run: ' + child.error.message };
    }
    return {
        tracked: child.status === 0,
        why: child.status === 0 ? '' : '`git ls-files --error-unmatch ' + rel + '` exited ' + child.status +
            (child.stderr ? ': ' + String(child.stderr).trim() : '')
    };
}

test('C-38: the device test module exists as files, not as a plan', () => {
    const missing = [];
    for (const key of Object.keys(MODULE_FILES)) {
        const path = modulePath(key);
        if (!existsSync(path)) {
            missing.push(MODULE_FILES[key] + ' (expected at ' + path + ')');
            continue;
        }
        const size = statSync(path).size;
        if (size === 0) missing.push(MODULE_FILES[key] + ' is empty');
    }
    assert.deepEqual(
        missing,
        [],
        'T-09 DoD 2/7 name these files under `entry/`; they are missing or empty:\n  ' + missing.join('\n  ')
    );
    console.log('C-38: read ' + Object.keys(MODULE_FILES).length + ' module file(s) under ' + entryDir);
});

test('C-38: module.json5 is the five-key test module named entry_test', () => {
    const document = parseJson5(moduleText('moduleManifest'), MODULE_FILES.moduleManifest);
    assert.ok(
        document.module !== undefined && typeof document.module === 'object',
        '`' + MODULE_FILES.moduleManifest + '` has no `module` object'
    );

    // The five keys, and nothing else: the file's own comment says DevEco's `ohosTest` template is
    // exactly these five (`name`, `type`, `deviceTypes`, `deliveryWithInstall`, `installationFree`).
    // A sixth key would mean an ability or a resource this task does not own.
    const EXPECTED_KEYS = ['name', 'type', 'deviceTypes', 'deliveryWithInstall', 'installationFree'];
    const actualKeys = Object.keys(document.module).sort();
    assert.deepEqual(
        actualKeys,
        EXPECTED_KEYS.slice().sort(),
        'the `module` object of `' + MODULE_FILES.moduleManifest + '` must carry exactly the five template keys ' +
            JSON.stringify(EXPECTED_KEYS) + '; it carries ' + JSON.stringify(actualKeys)
    );

    // `entry_test` is not decoration: DoD item 3's second command runs `-m entry_test`, and the sealed
    // device run in `docs/evidence/M0/device-test.json` records that same module name.
    assert.equal(
        document.module.name,
        'entry_test',
        'the module name must be `entry_test` (T-09 DoD 3 runs `aa test ... -m entry_test`); it is ' +
            JSON.stringify(document.module.name)
    );
    assert.equal(document.module.type, 'feature', 'a test module of another module is of type `feature`; it is ' +
        JSON.stringify(document.module.type));
    assert.ok(
        Array.isArray(document.module.deviceTypes) && document.module.deviceTypes.length > 0,
        '`deviceTypes` must name at least one device type; it is ' + JSON.stringify(document.module.deviceTypes)
    );
    console.log('C-38: module.json5 -> name=' + document.module.name + ' deviceTypes=' +
        JSON.stringify(document.module.deviceTypes));
});

test('C-38: List.test.ets reaches Entry.test.ets, so the suite is the one the DoD names', () => {
    const text = moduleText('listTest');
    const imported = /\bimport\s+([A-Za-z_$][\w$]*)\s+from\s+['"]\.\/Entry\.test['"]/.exec(text);
    assert.ok(
        imported !== null,
        '`' + MODULE_FILES.listTest + '` does not import the suite from `./Entry.test`; the device run would then ' +
            'report a suite this task did not write. Its text is:\n' + text
    );
    const suiteName = imported[1];
    assert.match(
        text,
        new RegExp('\\b' + suiteName + '\\s*\\(\\s*\\)'),
        '`' + MODULE_FILES.listTest + '` imports `' + suiteName + '` from `./Entry.test` but never calls it, so the ' +
            'hypium runner would run an empty suite'
    );
});

test('C-38: build-profile.json5 declares an ohosTest target beside default', () => {
    const profile = parseJson5(moduleText('buildProfile'), MODULE_FILES.buildProfile);
    assert.ok(Array.isArray(profile.targets), '`' + MODULE_FILES.buildProfile + '` has no `targets` array');
    const names = profile.targets.map((target) => (target === null || typeof target !== 'object' ? null : target.name));
    const ohosTest = names.filter((name) => name === 'ohosTest');
    assert.equal(
        ohosTest.length,
        1,
        'T-09 DoD 2 says the `targets` array holds `{"name": "ohosTest"}`; the array names ' + JSON.stringify(names)
    );
    assert.ok(
        names.includes('default'),
        'the app\'s own `default` target must stay beside `ohosTest`, otherwise the app build loses its target; ' +
            'the array names ' + JSON.stringify(names)
    );
    // `hvigorw -p module=entry@ohosTest` selects the target by this very name, and an entry that also
    // set `applyToProducts` would build the test module into a product's HAP.
    const entry = profile.targets.find((target) => target.name === 'ohosTest');
    assert.equal(
        entry.applyToProducts,
        undefined,
        'the `ohosTest` target must not be applied to a product (the root `build-profile.json5` lists only ' +
            '`default`); it carries ' + JSON.stringify(entry)
    );
    console.log('C-38: targets -> ' + JSON.stringify(names));
});

test('C-38: oh-package.json5 adds exactly one dependency, @ohos/hypium', () => {
    const pkg = parseJson5(moduleText('ohPackage'), MODULE_FILES.ohPackage);
    const dependencies = pkg.dependencies === undefined ? {} : pkg.dependencies;
    const devDependencies = pkg.devDependencies === undefined ? {} : pkg.devDependencies;
    const dynamicDependencies = pkg.dynamicDependencies === undefined ? {} : pkg.dynamicDependencies;
    const all = [].concat(Object.keys(dependencies), Object.keys(devDependencies), Object.keys(dynamicDependencies));

    assert.deepEqual(
        all,
        ['@ohos/hypium'],
        'T-09 DoD 2 says the module adds exactly one devDependency, `@ohos/hypium` (the file\'s own comment says ' +
            '`@ohos.UiTest` is an SDK capability and is deliberately not declared); the module declares ' +
            JSON.stringify(all)
    );
    const version = devDependencies['@ohos/hypium'];
    assert.equal(
        version,
        '1.0.30',
        '`@ohos/hypium` must be pinned to `1.0.30` (the version the committed lock file resolves and this tree ' +
            'installed); it is pinned to ' + JSON.stringify(version)
    );
    console.log('C-38: declared -> ' + JSON.stringify(all) + ' ' + version);
});

test('C-38: the committed lock file pins the same version, and records a real fetch', () => {
    const lockPath = modulePath('ohPackageLock');
    const tracked = gitTracks(lockPath);
    assert.ok(
        tracked.tracked,
        'T-09 DoD 7 says `ohpm install` succeeded and `' + MODULE_FILES.ohPackageLock + '` was committed; git does ' +
            'not track it: ' + tracked.why
    );

    const lock = parseJson5(moduleText('ohPackageLock'), MODULE_FILES.ohPackageLock);
    const packages = lock.packages === undefined ? {} : lock.packages;
    const keys = Object.keys(packages);
    assert.deepEqual(
        keys,
        ['@ohos/hypium@1.0.30'],
        'the lock file must resolve exactly `@ohos/hypium@1.0.30`; it resolves ' + JSON.stringify(keys)
    );
    const resolved = packages['@ohos/hypium@1.0.30'];
    assert.equal(resolved.name, '@ohos/hypium', 'the lock entry\'s `name` is ' + JSON.stringify(resolved.name));
    assert.equal(
        resolved.version,
        '1.0.30',
        'the lock file must pin `1.0.30`, the same version `oh-package.json5` declares; it pins ' +
            JSON.stringify(resolved.version)
    );
    // A lock entry without an integrity hash is a lock file that would accept any bytes: the fetch is
    // what DoD item 7 is evidence of, and `integrity` + `resolved` are its record.
    assert.match(
        String(resolved.integrity),
        /^sha512-[A-Za-z0-9+/=]+$/,
        'the lock entry for `@ohos/hypium` carries no `sha512-` integrity hash; it carries ' +
            JSON.stringify(resolved.integrity)
    );
    assert.match(
        String(resolved.resolved),
        /^https:\/\/\S+@ohos\/hypium\/-\/hypium-1\.0\.30\.har$/,
        'the lock entry for `@ohos/hypium` does not record where the package was fetched from; it records ' +
            JSON.stringify(resolved.resolved)
    );
    console.log('C-38: lock -> ' + keys[0] + ' from ' + resolved.resolved);
});

test('C-38: the package this working tree resolved is that same 1.0.30', () => {
    // `oh_modules/` is git-ignored, so a clean checkout has no installed package until `ohpm install`
    // runs (the README's build step, G31). The durable proof is the committed lock, asserted above;
    // this assertion is about the tree the suite is running in, and it is strict when it is there.
    const installed = join(entryDir, 'oh_modules', '@ohos', 'hypium', 'oh-package.json5');
    if (!existsSync(installed)) {
        console.log('C-38: printed, not asserted - this tree has no installed `@ohos/hypium` (' + installed +
            '); run `ohpm install` (or the build) before a device run. The committed lock is the durable ' +
            'evidence and it was asserted above.');
        return;
    }
    const pkg = parseJson5(readFileSync(installed, 'utf8'), installed);
    assert.equal(pkg.name, '@ohos/hypium', 'the installed package at `' + installed + '` is not `@ohos/hypium`');
    assert.equal(
        pkg.version,
        '1.0.30',
        'the installed `@ohos/hypium` must be the version the lock file pins (`1.0.30`); it is ' +
            JSON.stringify(pkg.version)
    );
    console.log('C-38: installed -> @ohos/hypium ' + pkg.version);
});
