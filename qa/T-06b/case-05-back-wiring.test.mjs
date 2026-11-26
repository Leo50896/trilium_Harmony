// QA case T-06b/05 - task T-06, DoD 7's wiring: the system back press reaches the page, and the host
// answers it synchronously; and the two `Web` settings DoD 6 depends on.
//
// Traceability: T-06 DoD items 6 and 7 (the mechanism; the three on-device cases are separate).
//
// What it proves:
//
//  1. `pages/Index.ets` declares `onBackPress(): boolean` exactly once, and its body is ONE
//     synchronous `return` that forwards to the host. Not `async`, not `await`, not a promise: the
//     page cannot be asked in time, so the answer has to be synchronous - returning nothing (or
//     `false`) means "the system may take it", and the system's answer is to leave the app before
//     the page said anything. That single equality is what makes case A (note screen -> tree screen)
//     possible at all;
//  2. every return in `BackKey.handleBackPress()` is `true`;
//  3. leaving the app is `moveAbilityToBackground()`, never `terminateSelf` - the loopback server and
//     the open database live in this process, and killing it turns "went back one screen too far"
//     into a cold start;
//  4. `decide()` compares the page's verdict EXACTLY. It used to use `indexOf`, which found a token
//     anywhere inside the answer - and the failure answer is `back-failed:<page-controlled message>`,
//     so a message that merely mentioned a verdict changed the verdict (T-23's defect);
//  5. `BACK_FAILURE_LIMIT` exists, is not zero, and is what decide() counts against - one throwing
//     script must not eject the user, and a script that always throws must not trap them either;
//  6. the `Web` component still asks for `darkMode(WebDarkMode.Auto)` with `forceDarkAccess(false)`
//     (DoD 6 depends on the engine reporting `prefers-color-scheme`), and `keyboardAvoidMode(` is not
//     set anywhere in the host (the default `RESIZE_CONTENT` is what the measured arithmetic in
//     DoD 5 assumes).
//
// Point QA_SUBJECT_ROOT at a copy of the repository to watch this case fail on a broken copy.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, '..', '..');
/** The subject tree: this repository, or a copy of it handed in by QA_SUBJECT_ROOT. */
const subjectRoot = process.env.QA_SUBJECT_ROOT ? resolve(process.env.QA_SUBJECT_ROOT) : repoRoot;

const hostDir = join(subjectRoot, 'entry', 'src', 'main', 'ets');
const indexPath = join(hostDir, 'pages', 'Index.ets');
const runtimePath = join(hostDir, 'host', 'HostRuntime.ets');
const backKeyPath = join(hostDir, 'host', 'BackKey.ets');

/** The same comment stripper the other cases use; every count below runs on code, not prose. */
function stripComments(text) {
    let out = '';
    let quote = '';
    let i = 0;
    while (i < text.length) {
        const ch = text.charAt(i);
        const next = i + 1 < text.length ? text.charAt(i + 1) : '';
        if (quote !== '') {
            out += ch;
            if (ch === '\\') {
                out += next;
                i += 2;
                continue;
            }
            if (ch === quote) {
                quote = '';
            }
            i++;
            continue;
        }
        if (ch === '"' || ch === "'" || ch === '`') {
            quote = ch;
            out += ch;
            i++;
            continue;
        }
        if (ch === '/' && next === '/') {
            while (i < text.length && text.charAt(i) !== '\n') {
                i++;
            }
            continue;
        }
        if (ch === '/' && next === '*') {
            i += 2;
            while (i < text.length && !(text.charAt(i) === '*' && text.charAt(i + 1) === '/')) {
                if (text.charAt(i) === '\n') {
                    out += '\n';
                }
                i++;
            }
            i += 2;
            continue;
        }
        out += ch;
        i++;
    }
    return out;
}

/** The `{ ... }` block starting at `openIndex`, braces balanced, string literals skipped. */
function blockAt(text, openIndex) {
    assert.equal(text.charAt(openIndex), '{', 'blockAt was not given an opening brace');
    let depth = 0;
    let quote = '';
    for (let i = openIndex; i < text.length; i++) {
        const ch = text.charAt(i);
        if (quote !== '') {
            if (ch === '\\') {
                i++;
            } else if (ch === quote) {
                quote = '';
            }
            continue;
        }
        if (ch === '"' || ch === "'" || ch === '`') {
            quote = ch;
            continue;
        }
        if (ch === '{') {
            depth++;
        } else if (ch === '}') {
            depth--;
            if (depth === 0) {
                return text.substring(openIndex, i + 1);
            }
        }
    }
    assert.fail('the block starting at offset ' + openIndex + ' never closes');
}

function mustRead(path, what) {
    assert.ok(existsSync(path), what + ' is missing: ' + path);
    const text = readFileSync(path, 'utf8');
    assert.ok(text.length > 200, what + ' looks truncated: ' + path);
    return text;
}

/** The body of `onBackPress(): boolean { ... }` in the page, or null when it is not there. */
function onBackPressBody(indexCode) {
    const signature = /onBackPress\s*\(\s*\)\s*:\s*boolean\s*\{/.exec(indexCode);
    if (signature === null) {
        return null;
    }
    const open = signature.index + signature[0].length - 1;
    return { body: blockAt(indexCode, open), open };
}

/** What is wrong with the page's back-press wiring. Empty means correct. */
function onBackPressProblems(indexText) {
    const code = stripComments(indexText);
    const problems = [];
    const found = onBackPressBody(code);
    if (found === null) {
        problems.push('the page declares no `onBackPress(): boolean` - without it the system handles '
            + 'the press before the page is asked, and the note screen cannot step back to the tree');
        return problems;
    }
    if (/async\s+onBackPress/.test(code)) {
        problems.push('onBackPress is declared async: the answer arrives after the system has already '
            + 'decided');
    }
    // One synchronous return, nothing else. A body that awaits, that calls .then(), or that returns
    // a promise is the same failure seen from three spellings.
    if (!/^\{\s*return\s+[^;{}]+;\s*\}$/.test(found.body)) {
        problems.push('the body is not exactly one synchronous `return ...;`: ' + found.body.trim());
    }
    if (/\bawait\b|\.then\s*\(/.test(found.body)) {
        problems.push('the body awaits or chains a promise: ' + found.body.trim());
    }
    if (!/return\s+HostRuntime\s*\.\s*instance\s*\(\s*\)\s*\.\s*handleBackPress\s*\(\s*\)\s*;/.test(found.body)) {
        problems.push('the body does not forward to HostRuntime.handleBackPress(): ' + found.body.trim());
    }
    return problems;
}

/** What is wrong with `BackKey.handleBackPress()`'s answers. Empty means correct. */
function backKeyReturnProblems(backKeyText) {
    const code = stripComments(backKeyText);
    const problems = [];
    const signature = /handleBackPress\s*\(\s*\)\s*:\s*boolean\s*\{/.exec(code);
    if (signature === null) {
        problems.push('BackKey has no `handleBackPress(): boolean`');
        return problems;
    }
    const open = signature.index + signature[0].length - 1;
    const body = blockAt(code, open);
    const returns = [...body.matchAll(/\breturn\b([^;]*);/g)].map((match) => match[1].trim());
    if (returns.length === 0) {
        problems.push('handleBackPress has no return statement at all, so it answers undefined - and '
            + 'the system reads that as "you did not handle it"');
    }
    for (const value of returns) {
        if (value !== 'true') {
            problems.push('handleBackPress returns `' + value + '` somewhere. Every press must answer '
                + '`true` synchronously; `false` hands the press back to the system, which leaves the '
                + 'app before the page was asked.');
        }
    }
    // Deliberately NOT an "no .then() in the body" rule: asking the page IS a promise, and the whole
    // point of this method is that the boolean is returned first and the page is asked afterwards.
    // What must never happen is that the boolean IS the promise, and that is what the returns above
    // check.
    return problems;
}

// ---------------------------------------------------------------------------
// DoD 7 - the page's side of the wiring
// ---------------------------------------------------------------------------

test('T-06 DoD 7: Index.ets declares onBackPress() exactly once and forwards it synchronously', () => {
    const indexText = mustRead(indexPath, 'the app page');
    const code = stripComments(indexText);

    const declarations = [...code.matchAll(/onBackPress\s*\(/g)];
    assert.equal(declarations.length, 1,
        'the page mentions onBackPress ' + declarations.length + ' time(s). One declaration: a second '
        + 'one is either dead code or a second opinion about who answers the press.');

    assert.deepEqual(onBackPressProblems(indexText), [],
        onBackPressProblems(indexText).join(' | '));

    // The return type is part of the wiring: a page that returns void never claims the press.
    assert.match(code, /onBackPress\s*\(\s*\)\s*:\s*boolean\s*\{/,
        'onBackPress must be declared `(): boolean`, or the framework has no answer to read');
});

test('T-06 DoD 7: the host runtime forwards the press to BackKey unchanged', () => {
    const code = stripComments(mustRead(runtimePath, 'the host runtime'));
    assert.match(code, /handleBackPress\s*\(\s*\)\s*:\s*boolean\s*\{/,
        'HostRuntime.handleBackPress must be declared `(): boolean`');
    assert.match(code, /return\s+BackKey\s*\.\s*instance\s*\(\s*\)\s*\.\s*handleBackPress\s*\(\s*\)\s*;/,
        'HostRuntime.handleBackPress must return BackKey\'s answer unchanged - a wrapper that decides '
        + 'here is a second place the rule lives');
});

test('T-06 DoD 7: every return in BackKey.handleBackPress() is true', () => {
    const backKeyText = mustRead(backKeyPath, 'the back-key host');
    assert.deepEqual(backKeyReturnProblems(backKeyText), [],
        backKeyReturnProblems(backKeyText).join(' | '));
});

test('T-06 DoD 7: leaving the app moves the ability to the background, and nothing terminates it', () => {
    const code = stripComments(mustRead(backKeyPath, 'the back-key host'));
    assert.match(code, /moveAbilityToBackground\s*\(/,
        'BackKey must leave the app with moveAbilityToBackground(job T-23/DoD 7: the loopback server '
        + 'and the open database belong to this process)');

    const offenders = [];
    for (const file of hostSources()) {
        const text = stripComments(readFileSync(file, 'utf8'));
        if (text.includes('terminateSelf')) {
            offenders.push(file);
        }
    }
    assert.deepEqual(offenders, [],
        'the host calls terminateSelf in: ' + offenders.join(', ') + '. That kills the process behind '
        + 'the loopback origin - the user\'s "back" becomes a cold start.');
});

test('T-06 DoD 7: decide() compares the verdict exactly, and has a failure limit that is not zero', () => {
    const code = stripComments(mustRead(backKeyPath, 'the back-key host'));

    assert.equal([...code.matchAll(/indexOf\s*\(/g)].length, 0,
        'BackKey uses indexOf(). It used to find the verdict ANYWHERE inside the answer, and the '
        + 'failure answer is `back-failed:<message>` where the message is page-controlled text - so a '
        + 'message that merely mentioned a verdict changed the verdict (T-23).');

    for (const token of ['BACK_HANDLED', 'BACK_AT_ROOT', 'BACK_ABSENT']) {
        const exact = new RegExp('verdict\\s*===\\s*' + token + '\\b');
        assert.match(code, exact,
            'decide() must compare verdict === ' + token + ' exactly');
    }

    const limit = /BACK_FAILURE_LIMIT\s*:\s*number\s*=\s*(\d+)\s*;/.exec(code);
    assert.ok(limit !== null, 'BACK_FAILURE_LIMIT is not declared as a number');
    const value = Number(limit[1]);
    assert.ok(value > 0,
        'BACK_FAILURE_LIMIT is ' + value + ': a single throwing handler would then eject the user on '
        + 'every press, which is the defect T-23 fixed');
    assert.match(code, /consecutiveFailures\s*<\s*BACK_FAILURE_LIMIT/,
        'decide() must compare the running failure count against BACK_FAILURE_LIMIT, or the constant '
        + 'decorates a decision made somewhere else');
});

// ---------------------------------------------------------------------------
// DoD 6 - the engine setting dark mode follows
// ---------------------------------------------------------------------------

test('T-06 DoD 6: the Web component still asks for Auto dark mode with force-dark off', () => {
    const code = stripComments(mustRead(indexPath, 'the app page'));

    const builderAt = code.indexOf('Web({');
    assert.ok(builderAt >= 0, 'Index.ets no longer builds a Web component');
    // The builder chain runs to the next `.on` method after the block; 2500 characters is enough to
    // cover the declared chain and short enough that a second, unrelated component cannot satisfy it.
    const builder = code.substring(builderAt, Math.min(code.length, builderAt + 2500));

    assert.match(builder, /\.darkMode\(\s*WebDarkMode\.Auto\s*\)/,
        'the Web component must ask for WebDarkMode.Auto: DoD 6 is the engine reporting '
        + '`prefers-color-scheme`, and without this setting it always reports light');
    assert.match(builder, /\.forceDarkAccess\(\s*false\s*\)/,
        'forceDarkAccess must stay false: forcing dark access rewrites the page\'s own colours and '
        + 'breaks the overlays\' contrast');
});

test('T-06 DoD 5: no host file sets keyboardAvoidMode', () => {
    const offenders = [];
    for (const file of hostSources()) {
        const text = stripComments(readFileSync(file, 'utf8'));
        if (text.includes('keyboardAvoidMode(')) {
            offenders.push(file);
        }
    }
    assert.deepEqual(offenders, [],
        'a host file calls keyboardAvoidMode(: ' + offenders.join(', ') + '. The measured arithmetic in '
        + 'DoD 5 (both viewports shrink together under RESIZE_CONTENT) holds only for the default '
        + 'mode; OVERLAYS_CONTENT would change what the page measures.');
});

// ---------------------------------------------------------------------------
// The three ways this wiring breaks, on copies of the real text
// ---------------------------------------------------------------------------

test('T-06 DoD 7: a page that answers false is caught (mutation)', () => {
    const real = mustRead(backKeyPath, 'the back-key host');
    assert.deepEqual(backKeyReturnProblems(real), [],
        'precondition: the real BackKey must answer true on every path');

    const mutated = real.replace('return true;', 'return false;');
    assert.notEqual(mutated, real, 'the mutation did not apply: the anchor return changed shape');
    assert.ok(backKeyReturnProblems(mutated).length >= 1,
        'the check did NOT catch handleBackPress answering false');
});

test('T-06 DoD 7: an async or non-synchronous onBackPress is caught (mutation)', () => {
    const real = mustRead(indexPath, 'the app page');
    assert.deepEqual(onBackPressProblems(real), [],
        'precondition: the real Index.ets must answer synchronously');

    const asyncPage = real.replace('onBackPress(): boolean {', 'async onBackPress(): boolean {');
    assert.notEqual(asyncPage, real, 'the async mutation did not apply');
    assert.ok(onBackPressProblems(asyncPage).length >= 1,
        'the check did NOT catch onBackPress being declared async');

    const awaited = real.replace(
        'return HostRuntime.instance().handleBackPress();',
        'return await Promise.resolve(HostRuntime.instance().handleBackPress());'
    );
    assert.notEqual(awaited, real, 'the await mutation did not apply');
    assert.ok(onBackPressProblems(awaited).length >= 1,
        'the check did NOT catch the return value being awaited');
});

test('T-06 DoD 7: decide() going back to indexOf is caught (mutation)', () => {
    const real = mustRead(backKeyPath, 'the back-key host');
    const mutated = real.replace('verdict === BACK_HANDLED', 'answer.indexOf(BACK_HANDLED) >= 0');
    assert.notEqual(mutated, real, 'the mutation did not apply: the anchor comparison changed shape');

    const code = stripComments(mutated);
    assert.ok([...code.matchAll(/indexOf\s*\(/g)].length > 0,
        'the exact-comparison check did NOT see indexOf() come back into BackKey');
});

/** Every `.ts` / `.ets` file of the host, skipping build output. */
function hostSources() {
    const out = [];
    const walk = (dir) => {
        if (!existsSync(dir)) {
            return;
        }
        for (const entry of readdirSync(dir, { withFileTypes: true })) {
            const full = join(dir, entry.name);
            if (entry.isDirectory()) {
                if (entry.name !== 'node_modules' && entry.name !== 'build' && entry.name !== '.hvigor') {
                    walk(full);
                }
            } else if (/\.(ts|ets)$/.test(entry.name) && statSync(full).size < 4 * 1024 * 1024) {
                out.push(full);
            }
        }
    };
    walk(hostDir);
    return out;
}
