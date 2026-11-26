// Unit case T-23 - what the host does with the page's answer to the system back gesture
// (`entry/src/main/ets/host/BackKey.ets`, T-06's file, taken over by T-23).
//
// What this case is for. `BackKey.decide()` is the one place where a *page-side* answer decides
// whether the user leaves the app. Two defects lived there (security review, T-23):
//
//  - the answer was classified with `indexOf`, so any token appearing anywhere inside it counted.
//    A failed handler answers `back-failed:<message>`, and a message is page-controlled text;
//  - every `back-failed` answer called `moveAbilityToBackground()`. So one note script that throws
//    inside its own `__triliumHandleBack` ejected the user from the app on EVERY back press.
//
// The policy this case pins (and that `BackKey.ets` states in its own comment): an answer is
// compared exactly, after the controller's JSON quoting is removed; `back-failed` never leaves the
// app on its own; only a handler that keeps failing - `BACK_FAILURE_LIMIT` presses in a row -
// finally does, because a handler that always throws would otherwise trap the user inside the app.
//
// How ArkTS can be driven from Node at all. `BackKey.ets` cannot be imported directly: Node has no
// `.ets` loader, and its first three lines import `@kit.*` modules that only exist on the device.
// So this case takes the real source file, runs Node's own TypeScript stripper over it, drops the
// three device-only import lines, and imports the result as a data: module. What runs below is
// therefore the file that ships, not a copy of its logic - and `decide()` is reachable because
// TypeScript's `private` is a compile-time word that the stripper removes.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, '..', '..');
const backKeyPath = join(repoRoot, 'entry', 'src', 'main', 'ets', 'host', 'BackKey.ets');

/**
 * The real `.ets` file, as a module Node can run: types stripped, device-only imports dropped.
 *
 * The default `stripTypeScriptTypes` mode is used on purpose, with no `mode` argument. This
 * machine has two Nodes on it (the system's 26.x, which is what `qa/run-all.ps1` uses, and
 * DevEco's 24.x, which the HAP build uses), and `mode: 'transform'` exists in neither of the
 * forms both of them accept: 26 rejects it outright (`options.mode must be one of: 'strip'`).
 * Strip-only is all this file needs - `BackKey.ets` has no `enum`, no `namespace` and no
 * constructor parameter properties, the three things strip-only cannot rewrite.
 *
 * The import lines are removed only after stripping, because two of the three names
 * (`BusinessError`, `webview.WebviewController`) are used in type positions that have already
 * been erased by then - what is left is a module that needs no device runtime.
 */
async function loadBackKey() {
    assert.ok(existsSync(backKeyPath), 'the back-key host module is missing: ' + backKeyPath);
    const source = readFileSync(backKeyPath, 'utf8');
    const stripped = stripTypeScriptTypes(source);
    const code = stripped
        .split(/\r?\n/)
        .filter((line) => !/^\s*import\s/.test(line))
        .join('\n');
    const url = 'data:text/javascript;base64,' + Buffer.from(code, 'utf8').toString('base64');
    return await import(url);
}

/**
 * A `BackKey` wired to a fake ability context, so "did the host leave the app?" is a list here
 * rather than a screen going blank.
 *
 * `attach()` is the real entry point (the host calls it when the controller is ready), so the case
 * goes through it rather than writing the private field. The console lines the class writes are
 * captured for the duration of each press: they are the only record of *why* a verdict was taken,
 * and they must not turn a green suite into a wall of hilog-shaped text.
 */
async function sandbox() {
    const { BackKey } = await loadBackKey();
    const backgrounds = [];
    const lines = [];
    const context = {
        moveAbilityToBackground() {
            backgrounds.push('moveAbilityToBackground');
            return Promise.resolve();
        }
    };
    const key = new BackKey();
    key.attach({}, context);

    const press = async (answer) => {
        const saved = { info: console.info, error: console.error, warn: console.warn, log: console.log };
        console.info = (...args) => lines.push(args.join(' '));
        console.error = (...args) => lines.push(args.join(' '));
        console.warn = (...args) => lines.push(args.join(' '));
        console.log = (...args) => lines.push(args.join(' '));
        try {
            key.decide(answer);
            // The class reports the background move from a `.then` callback, one microtask after
            // the verdict. Flushing here keeps that line inside the capture instead of dropping it
            // into the suite's own output.
            await new Promise((done) => setImmediate(done));
        } finally {
            console.info = saved.info;
            console.error = saved.error;
            console.warn = saved.warn;
            console.log = saved.log;
        }
    };

    return { key, backgrounds, lines, press };
}

// ---------------------------------------------------------------------------
// DoD 3 - the three answers the task row names: "true", "false", and an error
// ---------------------------------------------------------------------------

test('DoD 3: the page answering "true" is handled and never leaves the app', async () => {
    const { backgrounds, press } = await sandbox();

    await press('"true"');

    assert.deepEqual(backgrounds, [],
        'a page that handled the press itself must not be thrown into the background');
});

test('DoD 3: the page answering "false" is at its root and leaves the app', async () => {
    const { backgrounds, press } = await sandbox();

    await press('"false"');

    assert.deepEqual(backgrounds, ['moveAbilityToBackground'],
        'an answer of "false" means nothing is left to step back to: the app must leave');
});

test('DoD 3: one thrown handler does not throw the user out of the app', async () => {
    const { backgrounds, press } = await sandbox();

    await press('"back-failed:TypeError: boom"');

    assert.deepEqual(backgrounds, [],
        'a note script that throws on one press must not eject the user: that was the defect');
});

test('DoD 3: a handler that keeps throwing finally leaves the app on the second press', async () => {
    const { backgrounds, press } = await sandbox();

    await press('"back-failed:TypeError: boom"');
    assert.deepEqual(backgrounds, [], 'the first failure is tolerated');

    await press('"back-failed:TypeError: boom"');
    assert.deepEqual(backgrounds, ['moveAbilityToBackground'],
        'a handler that fails every time would otherwise trap the user inside the app');
});

test('DoD 3: the failure count starts over as soon as the page answers anything else', async () => {
    const { backgrounds, press } = await sandbox();

    await press('"back-failed:boom"');
    await press('"back-handled"');
    await press('"back-failed:boom"');

    assert.deepEqual(backgrounds, [],
        'two failures that are not consecutive are not a broken handler');
});

test('DoD 3: the failure count belongs to one page, and a fresh page starts over', async () => {
    const { key, backgrounds, press } = await sandbox();

    await press('"back-failed:boom"');
    key.attach({}, key.context);
    await press('"back-failed:boom"');

    assert.deepEqual(backgrounds, [],
        're-attaching means a new document; the old page\'s failures must not carry into it');
});

// ---------------------------------------------------------------------------
// DoD 3 - exact comparison, not substring search
// ---------------------------------------------------------------------------

test('DoD 3: a verdict token inside an error message is not read as that verdict', async () => {
    const { backgrounds, press } = await sandbox();

    // The answer is a failure whose message happens to name another verdict. With `indexOf` this
    // was read as "handled" and the press was swallowed; the count must still treat it as a failure.
    await press('"back-failed:back-handled is broken in this note"');
    assert.deepEqual(backgrounds, [], 'a failure is tolerated once, whatever the message says');

    await press('"back-failed:back-handled is broken in this note"');
    assert.deepEqual(backgrounds, ['moveAbilityToBackground'],
        'the message text must not change the verdict: two failures in a row still leave the app');
});

test('DoD 3: an answer wrapped in the controller\'s JSON quotes is compared exactly', async () => {
    const { backgrounds, press } = await sandbox();

    // The controller hands the script's result back JSON-quoted. `"back-handled"` - quotes included -
    // is the shape that actually arrives, and it must reach the handled branch.
    await press('"back-handled"');

    assert.deepEqual(backgrounds, [],
        'the JSON quoting is transport, not part of the answer: it must be removed before comparing');
});

test('DoD 3: an unquoted answer is read the same way as a quoted one', async () => {
    const { backgrounds, press } = await sandbox();

    // `runJavaScript` quoting is an implementation detail of the controller; an answer that arrives
    // without quotes must not be classified differently.
    await press('back-at-root');

    assert.deepEqual(backgrounds, ['moveAbilityToBackground'],
        'an unquoted back-at-root answer still means "nothing left to step back to"');
});

test('DoD 3: a JSON object answer is a page fault, not an absent handler', async () => {
    const { backgrounds, press } = await sandbox();

    // An answer the host does not recognise is the page misbehaving. Leaving the app on it is what
    // the old fallback did, and it is how one broken handler ejected the user.
    await press('{"error":"boom"}');

    assert.deepEqual(backgrounds, [], 'an unrecognised answer is treated as a failure, not as "no handler"');
});

test('DoD 3: a page with no back handler at all still leaves the app on one press', async () => {
    const { backgrounds, press } = await sandbox();

    // `back-absent` is the host's own token for "the page carries no handler" - the one case where
    // leaving immediately is right, because the page can never handle the gesture.
    await press('"back-absent"');

    assert.deepEqual(backgrounds, ['moveAbilityToBackground'],
        'a page that cannot handle the gesture must let the user leave at once');
});
