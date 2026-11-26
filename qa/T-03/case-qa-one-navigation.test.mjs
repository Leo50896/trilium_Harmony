// Task: T-03 of the cold-start job - removing the navigation that `about:blank` stole.
//
// Traceability (docs/tasks/tasks.md v4, `## T-03`):
//   - T-03 DoD 1: the first navigation IS the real page - the `Web` component starts on no document,
//     so `loadUrl attempt=1` is the first navigation and nothing commits over it. The judgement the
//     DoD names is `T-01`'s parser answering "1 navigation, 1 finished load" on the new capture.
//   - T-03 DoD 2: the retry path is still there and, more than that, still WIRED:
//     `MAX_LOOPBACK_NAVIGATIONS`, `LOOPBACK_RENAVIGATE_DELAY_MS`, `scheduleLoopbackNavigation` and
//     `onPageEnd`'s decision. "The names appear in the file" is not the claim being tested here.
//   - T-03 DoD 3: the before/after device captures re-derived independently, with the same parser.
//   - T-03 DoD 4: the log's half of "the page stayed on screen" - after the load finished, nothing
//     navigated again and no second finished load happened.
//   - ADR 0002 route 2 (decided, and the shape this case pins): `src` is the EMPTY STRING. Route 1
//     (`src` = the loopback URL) was rejected, and the old shape (`src` = `about:blank`) is the bug.
//
// What this case proves, in one line: the shell starts on nothing, nothing left in the two files
// still expects a real initial document, and the platform-slips-in-a-page recovery is reachable
// end to end from `onPageEnd` rather than merely spelled.
//
// How it is written, and why it is not a copy of the task's own unit test
// (`qa/T-03/no-blank-navigation.test.mjs`, which was NOT read while writing this): the first half is
// a source-shape trace done by PARSING the two files - block by block, brace-matched, comments
// stripped - so it can follow a call chain and say where a name is used rather than whether it
// occurs. The second half does not trust any report's table: it runs `core/boot-timeline.ts` over the
// raw `hilog` dumps the task left behind and re-derives the numbers the DoD is judged on.
//
// Scope of the third assertion ("nothing else still depends on the initial document being a real
// one"): `pages/Index.ets` and `host/HostRuntime.ets` (the two files T-03 owns), plus the two other
// files on the startup/interception path that name a blank document at all - `host/Insets.ets` and
// `host/KitRouter.ets`. A comment may say `about:blank` as often as it likes; a branch may not branch
// on it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { parseBootTimeline } from '../../entry/src/main/ets/core/boot-timeline.ts';

const HERE = dirname(fileURLToPath(import.meta.url));
/** `qa/T-03` -> the repository root. Also correct inside a throwaway copy of this tree. */
const REPO = join(HERE, '..', '..');

const INDEX_ETS = join(REPO, 'entry', 'src', 'main', 'ets', 'pages', 'Index.ets');
const HOST_ETS = join(REPO, 'entry', 'src', 'main', 'ets', 'host', 'HostRuntime.ets');
/** The two other files on the start path that mention a blank document (comments only, per this case). */
const INSETS_ETS = join(REPO, 'entry', 'src', 'main', 'ets', 'host', 'Insets.ets');
const KIT_ROUTER_ETS = join(REPO, 'entry', 'src', 'main', 'ets', 'host', 'KitRouter.ets');

/**
 * The job folder, by absolute path from the repository root. The captures live there because they
 * are device evidence, not repository content - see the gap this case reports about that.
 */
const JOB = join(REPO, '.dsh-crew', 'jobs', 'cold-start');
const AFTER_CAPTURE = join(JOB, 'T-03-nav', 'hilog-coldstart.txt');
const BEFORE_CAPTURE = join(JOB, 'T-02-white', 'hilog-coldstart-light2.txt');

// ---------------------------------------------------------------------------------------------
// Reading source as shape, not as text
// ---------------------------------------------------------------------------------------------

/**
 * The source with every comment blanked out, character for character.
 *
 * Length-preserving on purpose: an index found in the stripped text is the same index in the file,
 * so a failure message can quote the reader's own line. String literals are left INTACT - the checks
 * below need their values (`src: string = ''` is the whole point), and a scanner that did not skip
 * them would treat a `//` inside `'http://127.0.0.1:'` as the start of a comment.
 */
function stripComments(source) {
    const out = source.split('');
    let i = 0;
    while (i < source.length) {
        const c = source.charAt(i);
        const d = source.charAt(i + 1);
        if (c === '/' && d === '/') {
            while (i < source.length && source.charAt(i) !== '\n') {
                out[i] = ' ';
                i++;
            }
            continue;
        }
        if (c === '/' && d === '*') {
            const close = source.indexOf('*/', i + 2);
            const stop = close < 0 ? source.length : close + 2;
            for (let k = i; k < stop; k++) {
                if (source.charAt(k) !== '\n') {
                    out[k] = ' ';
                }
            }
            i = stop;
            continue;
        }
        if (c === '\'' || c === '"' || c === '`') {
            i = skipString(source, i);
            continue;
        }
        i++;
    }
    return out.join('');
}

/** The index just past the string literal that opens at `quoteIndex`. */
function skipString(text, quoteIndex) {
    const quote = text.charAt(quoteIndex);
    let i = quoteIndex + 1;
    while (i < text.length) {
        const c = text.charAt(i);
        if (c === '\\') {
            i += 2;
            continue;
        }
        if (c === quote) {
            return i + 1;
        }
        i++;
    }
    throw new Error('unterminated string literal at index ' + quoteIndex);
}

/** The index of the bracket that closes the one at `openIndex`, skipping strings and comments. */
function matchDelimiter(text, openIndex, open, close) {
    if (openIndex < 0) {
        throw new Error('no opening "' + open + '" to match');
    }
    let depth = 0;
    let i = openIndex;
    while (i < text.length) {
        const c = text.charAt(i);
        const d = text.charAt(i + 1);
        if (c === '/' && d === '/') {
            const nl = text.indexOf('\n', i);
            i = nl < 0 ? text.length : nl + 1;
            continue;
        }
        if (c === '/' && d === '*') {
            const end = text.indexOf('*/', i + 2);
            i = end < 0 ? text.length : end + 2;
            continue;
        }
        if (c === '\'' || c === '"' || c === '`') {
            i = skipString(text, i);
            continue;
        }
        if (c === open) {
            depth++;
        }
        if (c === close) {
            depth--;
            if (depth === 0) {
                return i;
            }
        }
        i++;
    }
    throw new Error('unbalanced "' + open + '" starting at index ' + openIndex);
}

/**
 * The body of the function whose declaration starts with `signature`, without its outer braces.
 *
 * `signature` stops BEFORE the opening brace (`'onPageEnd(): void'`), so the brace this function
 * matches is the function's own and not the first one inside it.
 *
 * `signature` is matched literally, so a rename makes this throw with the needle in the message
 * rather than quietly passing - a trace that cannot find the function has not traced anything.
 */
function functionBody(text, signature) {
    const at = text.indexOf(signature);
    assert.notEqual(at, -1,
        'host/HostRuntime.ets no longer declares `' + signature + '`. T-03 DoD 2 keeps the retry path, ' +
        'and this case traces it as a call chain, so the function it is made of has to be findable.');
    const open = text.indexOf('{', at + signature.length);
    assert.notEqual(open, -1,
        'no body follows `' + signature + '` in host/HostRuntime.ets');
    const close = matchDelimiter(text, open, '{', '}');
    return text.substring(open + 1, close);
}

/** How many times `needle` occurs in `text`; 0 for an empty needle. */
function countOf(text, needle) {
    if (needle === '') {
        return 0;
    }
    return text.split(needle).length - 1;
}

// ---------------------------------------------------------------------------------------------
// DoD 1 - the shell starts on NO document
// ---------------------------------------------------------------------------------------------

test('DoD 1: the `Web` component\'s initial `src` is the empty string', () => {
    const source = stripComments(readFileSync(INDEX_ETS, 'utf8'));

    // The field, and the value the component is actually constructed with. `Web({ src: this.src })`
    // is checked below, because a field nothing reads would make this whole case meaningless.
    const declaration = /(^|\n)\s*src\s*:\s*string\s*=\s*(['"])([\s\S]*?)\2\s*;/.exec(source);
    assert.ok(declaration !== null,
        'pages/Index.ets no longer declares the shell\'s `src` as a typed string field ' +
        '(`src: string = ...;`). T-03 DoD 1 / ADR 0002 route 2 fix the INITIAL VALUE of that field, ' +
        'so this case can only judge it while it is one literal field with one literal value.');

    const initial = declaration[3];
    assert.equal(initial, '',
        'T-03 DoD 1 / ADR 0002 route 2: the shell must start on NO document at all, so `src` must be ' +
        'the empty string. It is ' + JSON.stringify(initial) + '. A non-empty initial value is a ' +
        'document the engine loads by itself before any of our code runs, which is the thing that ' +
        'committed over the host\'s first navigation and cost the cold start a whole extra navigation ' +
        '(T-03-nav.md section 1; the old value was "about:blank").');

    assert.match(source, /Web\(\{\s*src:\s*this\.src\b/,
        'the `Web` component must be constructed with `src: this.src`; otherwise the field above is ' +
        'not the initial value anything loads, and DoD 1 would be pinned on a dead field.');

    // ADR 0002 rejected route 3 (`@State src` filled in later from the host's address). If somebody
    // brings that shape back, `src` stops being assigned once and this case should say so rather
    // than measure a field that is rewritten at runtime.
    const assignments = source.match(/\b(?:this\.)?src\s*=(?!=)/g) || [];
    assert.deepStrictEqual(assignments, [],
        'pages/Index.ets assigns `src` after construction (' + assignments.join(', ') + '). ' +
        'ADR 0002 route 2 has ONE owner of the navigation - the host - and the empty initial value ' +
        'is only meaningful while nothing rewrites it (route 3, rejected, is the shape that does).');
});

test('DoD 1: the initial value is neither `about:blank` nor a loopback URL', () => {
    const source = stripComments(readFileSync(INDEX_ETS, 'utf8'));
    const declaration = /(^|\n)\s*src\s*:\s*string\s*=\s*(['"])([\s\S]*?)\2\s*;/.exec(source);
    assert.ok(declaration !== null, 'pages/Index.ets has no `src: string = ...;` field to judge');
    const initial = declaration[3];

    // The old shape. Named separately from the empty-string check so a failure says WHICH of the two
    // wrong values came back: "some other literal" is a different bug from "the old one returned".
    assert.ok(!/^about:/i.test(initial),
        'the initial `src` is ' + JSON.stringify(initial) + ': that is the OLD shape (T-03 DoD 1, ' +
        '`about:blank` is the document that won the race), not ADR 0002 route 2.');

    // Route 1, the rejected alternative: `'http://127.0.0.1:' + LOOPBACK_PORT + ENTRY_PATH`. ADR 0002
    // rejects it because the component asks for that URL ~137 ms before the loopback server listens.
    assert.ok(!/^[a-z][a-z0-9+.-]*:\/\//i.test(initial),
        'the initial `src` is ' + JSON.stringify(initial) + ': a URL with a scheme is ADR 0002 ' +
        'route 1 (rejected), not route 2. The component would request it before the loopback server ' +
        'is listening, and the first frame would be the engine\'s error page.');
    assert.equal(initial.indexOf('127.0.0.1'), -1,
        'the initial `src` carries a loopback address (' + JSON.stringify(initial) + '): that is ' +
        'ADR 0002 route 1, rejected on measured grounds (the port does not exist yet when the ' +
        'component starts fetching).');
});

// ---------------------------------------------------------------------------------------------
// DoD 2 - the retry is present AND wired
// ---------------------------------------------------------------------------------------------

test('DoD 2: `onPageEnd` -> `scheduleLoopbackNavigation` -> `setTimeout` -> `navigateLoopback` -> `loadUrl` is a real chain', () => {
    const host = stripComments(readFileSync(HOST_ETS, 'utf8'));
    const onPageEnd = functionBody(host, 'onPageEnd(): void');

    // (1) `onPageEnd` decides on the URL it is handed: is this our product page or not?
    const decisionAt = onPageEnd.indexOf('isLoopbackUrl(');
    assert.notEqual(decisionAt, -1,
        '`onPageEnd` no longer asks `isLoopbackUrl(...)`. DoD 2 keeps "`onPageEnd` 鐨勫垽瀹? - without ' +
        'that question there is no non-loopback branch, so there is nothing for the retry to answer.');

    const loopbackBlockOpen = onPageEnd.indexOf('{', decisionAt);
    const loopbackBlockEnd = matchDelimiter(onPageEnd, loopbackBlockOpen, '{', '}');
    const loopbackBlock = onPageEnd.substring(loopbackBlockOpen + 1, loopbackBlockEnd);

    // (2) The product-page branch must END the handler. If it fell through, the retry below would run
    // on a page that is already correct - the retry would fire on every cold start, forever.
    assert.match(loopbackBlock, /\breturn\b/,
        'the loopback (product page) branch of `onPageEnd` no longer returns. Then the handler would ' +
        'fall through to the re-navigation on a page that is already the right one: every cold start ' +
        'would navigate twice by construction, which is the bug this task removes.');

    // (3) The call is on the NON-loopback path - after that branch has returned.
    const scheduleAt = onPageEnd.indexOf('this.scheduleLoopbackNavigation(');
    assert.notEqual(scheduleAt, -1,
        '`onPageEnd` no longer calls `scheduleLoopbackNavigation(...)`. DoD 2 keeps the retry PATH, ' +
        'and a scheduler nothing schedules is a name, not a path.');
    assert.equal(countOf(onPageEnd, 'this.scheduleLoopbackNavigation('), 1,
        '`onPageEnd` calls `scheduleLoopbackNavigation` more than once; expected exactly one call, on ' +
        'the branch where the finished load is NOT the product page.');
    assert.ok(scheduleAt > loopbackBlockEnd,
        'the call to `scheduleLoopbackNavigation(...)` sits INSIDE the loopback branch of `onPageEnd` ' +
        '(or before it). DoD 2 keeps the recovery for "something else won the page", so it must be ' +
        'reachable only when the finished load is not the product page.');

    // (4) It is called with a reason - the log text the route is identified by on the device.
    const callOpen = onPageEnd.indexOf('(', scheduleAt);
    const callClose = matchDelimiter(onPageEnd, callOpen, '(', ')');
    const callArgs = onPageEnd.substring(callOpen + 1, callClose);
    assert.match(callArgs, /^\s*'[^']+'\s*$/,
        '`scheduleLoopbackNavigation` is called with ' + JSON.stringify(callArgs.trim()) + ' instead ' +
        'of one non-empty string literal. The reason is what `[HTTP] loopback navigation scheduled ' +
        '(<reason>)` prints on the device, and that line is how a reader tells which branch fired.');

    // (5) The scheduler really schedules, and what it schedules is the re-navigation.
    const sched = functionBody(host, 'scheduleLoopbackNavigation(reason: string): void');
    const timerAt = sched.indexOf('setTimeout(');
    assert.notEqual(timerAt, -1,
        '`scheduleLoopbackNavigation` no longer calls `setTimeout(`. The 500 ms delay is part of DoD ' +
        '2 ("500 ms 鐨勯噸鏂板鑸矾寰?), and a delay that is not passed to a timer is a constant nothing ' +
        'waits on.');
    const timerOpen = sched.indexOf('(', timerAt);
    const timerClose = matchDelimiter(sched, timerOpen, '(', ')');
    const timerArgs = sched.substring(timerOpen + 1, timerClose);

    assert.ok(timerArgs.indexOf('LOOPBACK_RENAVIGATE_DELAY_MS') >= 0,
        'the `setTimeout` inside `scheduleLoopbackNavigation` does not use ' +
        '`LOOPBACK_RENAVIGATE_DELAY_MS` as its delay (the call is: ' + timerArgs.trim() + '). DoD 2 ' +
        'keeps the 500 ms re-navigation path, and this is the one place that duration does anything.');
    assert.ok(timerArgs.indexOf('this.navigateLoopback(') >= 0,
        'the `setTimeout` callback inside `scheduleLoopbackNavigation` does not call ' +
        '`this.navigateLoopback()`. Then the retry fires and navigates nowhere: the name is wired to ' +
        'nothing, and DoD 2\'s "鍏滃簳鐓ф棫宸ヤ綔" would be false while every name still appeared in the file.');

    // (6) `navigateLoopback` is what actually loads the product page - reachable, and doing the load.
    const navigate = functionBody(host, 'navigateLoopback(): void');
    assert.match(navigate, /this\.loopbackNavigations\s*(\+\+|\+=\s*1)/,
        '`navigateLoopback` no longer counts the navigation. The count is what the ceiling below ' +
        'compares against and what `[HTTP] loadUrl attempt=N` prints, so a navigation that does not ' +
        'count makes the ceiling compare against a number that never moves.');
    assert.match(navigate, /\.loadUrl\(\s*this\.loopbackUrl\s*\)/,
        '`navigateLoopback` no longer calls `loadUrl(this.loopbackUrl)`. DoD 2 keeps the path that ' +
        'gets the product page back, and this is the load at the end of it.');

    // (7) Two callers: the normal path (the host's own first navigation) and the retry above.
    const callers = countOf(host, 'this.navigateLoopback()');
    assert.ok(callers >= 2,
        '`this.navigateLoopback()` is called ' + callers + ' time(s) in host/HostRuntime.ets; expected ' +
        'at least 2 (the normal path after the port is bound, and the retry inside ' +
        '`scheduleLoopbackNavigation`). ADR 0002 route 2 leaves the normal path unchanged, so if only ' +
        'one caller is left, either the cold start does not navigate at all or the retry is dead.');
    const schedCalls = countOf(sched, 'this.navigateLoopback()');
    assert.ok(schedCalls >= 1, '`scheduleLoopbackNavigation` no longer calls `this.navigateLoopback()`');
    assert.ok(callers > schedCalls,
        'every call to `this.navigateLoopback()` in host/HostRuntime.ets is inside ' +
        '`scheduleLoopbackNavigation`. Then the retry is the ONLY navigation, i.e. the cold start ' +
        'waits for something else to load a page before it loads the product page: the normal path ' +
        'must still navigate (ADR 0002 route 2 changes no timing at all).');
});

test('DoD 2: the ceiling really guards the retry and the 500 ms delay really is 500', () => {
    const host = stripComments(readFileSync(HOST_ETS, 'utf8'));

    const maxDecl = /const\s+MAX_LOOPBACK_NAVIGATIONS\s*:\s*number\s*=\s*(\d+)\s*;/.exec(host);
    assert.ok(maxDecl !== null,
        'host/HostRuntime.ets no longer declares `const MAX_LOOPBACK_NAVIGATIONS: number = <n>;`. ' +
        'DoD 2 keeps it by name, and it is the ceiling that stops a recovery becoming a loop.');
    const maxValue = Number(maxDecl[1]);
    assert.ok(Number.isInteger(maxValue) && maxValue >= 2,
        'MAX_LOOPBACK_NAVIGATIONS is ' + maxValue + '. After the first navigation the counter is ' +
        'already 1, so a ceiling below 2 refuses the retry before it is ever scheduled: the path ' +
        'would still exist by name and could never run.');

    const sched = functionBody(host, 'scheduleLoopbackNavigation(reason: string): void');
    const guardAt = sched.indexOf('MAX_LOOPBACK_NAVIGATIONS');
    assert.notEqual(guardAt, -1,
        '`scheduleLoopbackNavigation` no longer mentions `MAX_LOOPBACK_NAVIGATIONS`. DoD 2 keeps the ' +
        'ceiling; a constant that is declared and never read is exactly the "the name is in the ' +
        'file" state this case refuses to accept.');

    // The guard must be an `if` that ends before the timer is armed: a ceiling printed or recorded
    // after the retry is already scheduled would not guard anything.
    const guardIfAt = sched.lastIndexOf('if (', guardAt);
    assert.notEqual(guardIfAt, -1,
        '`MAX_LOOPBACK_NAVIGATIONS` in `scheduleLoopbackNavigation` is not inside an `if (...)`. It ' +
        'has to decide whether the retry is scheduled, not merely be mentioned.');
    const guardBlockEnd = matchDelimiter(sched, sched.indexOf('{', guardIfAt), '{', '}');
    const timerAt = sched.indexOf('setTimeout(');
    assert.ok(timerAt > guardBlockEnd,
        'the `setTimeout` that arms the retry sits INSIDE the `MAX_LOOPBACK_NAVIGATIONS` guard ' +
        '(or before it). A ceiling that only covers part of the recovery does not stop the loop it ' +
        'exists to stop.');

    const delayDecl = /const\s+LOOPBACK_RENAVIGATE_DELAY_MS\s*:\s*number\s*=\s*(\d+)\s*;/.exec(host);
    assert.ok(delayDecl !== null,
        'host/HostRuntime.ets no longer declares `const LOOPBACK_RENAVIGATE_DELAY_MS: number = <n>;`. ' +
        'DoD 2 names this constant, and it is the delay the retry waits before re-navigating.');
    assert.equal(Number(delayDecl[1]), 500,
        'LOOPBACK_RENAVIGATE_DELAY_MS is ' + delayDecl[1] + ' ms, not 500. T-03 DoD 2 keeps "500 ms ' +
        '鐨勯噸鏂板鑸矾寰? as it is, and the cold-start timeline\'s third segment is measured against it.');
});

// ---------------------------------------------------------------------------------------------
// The initial document is gone - nothing may still need it
// ---------------------------------------------------------------------------------------------

test('nothing else still depends on the initial document being a real one', () => {
    const index = stripComments(readFileSync(INDEX_ETS, 'utf8'));
    const host = stripComments(readFileSync(HOST_ETS, 'utf8'));

    // The page itself: with `src` empty there is no initial document, and no branch on this screen
    // may still special-case one. (Its comments do talk about `about:blank` at length - that is the
    // record of the bug, and `stripComments` has already removed them.)
    assert.equal(countOf(index, 'about:'), 0,
        'pages/Index.ets still names a blank document outside a comment. With `src` empty (ADR 0002 ' +
        'route 2) the component starts on nothing, so code that recognises `about:blank` here is code ' +
        'that expects a document the task removed. Update this assertion only with a document that ' +
        'says the blank start page is back.');

    // The host: exactly one place may mention it, and only to PERMIT it. `allowsNavigation` answers
    // `onLoadIntercept`, where `false` means "the component may load this in place"; listing
    // `about:blank` there is tolerance, not dependence. Anywhere else in the file - a branch, a
    // default, a decision - it is the old assumption coming back.
    const allowed = functionBody(host, 'allowsNavigation(url: string): boolean');
    const total = countOf(host, 'about:');
    const inAllowed = countOf(allowed, 'about:');
    assert.equal(total - inAllowed, 0,
        'host/HostRuntime.ets mentions a blank document ' + total + ' time(s) outside comments and ' +
        inAllowed + ' of those are inside `allowsNavigation` (the `onLoadIntercept` permission list). ' +
        'The rest are in ' + (total - inAllowed) + ' place(s) that this case did not expect: with the ' +
        'shell starting on no document, a branch anywhere else that keys on `about:` is a branch ' +
        'that still expects the initial document the task removed.');

    // `onPageEnd` in particular must decide on `isLoopbackUrl` alone - that is the branch DoD 1 and
    // DoD 2 are both about, and it is where a surviving `about:blank` assumption would hide.
    const onPageEnd = functionBody(host, 'onPageEnd(): void');
    assert.equal(countOf(onPageEnd, 'about:'), 0,
        '`onPageEnd` still tests for a blank document. Its branch must be "is this the loopback page ' +
        'or not" (`isLoopbackUrl`), because on a normal cold start the non-loopback case is no longer ' +
        '`about:blank` - it is "the platform put some document of its own in front of ours".');

    // The two other files on the start path that name a blank document at all. Both did so only in
    // comments when this case was written; the assertion keeps it that way.
    for (const [path, label] of [[INSETS_ETS, 'host/Insets.ets'], [KIT_ROUTER_ETS, 'host/KitRouter.ets']]) {
        if (!existsSync(path)) {
            continue;
        }
        const source = stripComments(readFileSync(path, 'utf8'));
        assert.equal(countOf(source, 'about:'), 0,
            label + ' still names a blank document outside a comment. It is on the startup / ' +
            'interception path, so code here that keys on a blank document is a second place that ' +
            'expects an initial document the task removed (see the case header for the scope).');
    }
});

// ---------------------------------------------------------------------------------------------
// The DoD's own evidence, re-derived: the captures and T-01's parser
// ---------------------------------------------------------------------------------------------

/** Parse one capture with the task's own pure parser. */
function parseCapture(path, what) {
    assert.ok(existsSync(path),
        'the capture this case re-derives DoD 1 from is not there: ' + path + ' (' + what + '). ' +
        'T-03 DoD 1 and DoD 3 are judged on a real cold start, and this case reads the raw dump ' +
        'rather than trusting a table. The file lives in the job folder, which is not part of the ' +
        'repository history - see the gap reported with this case.');
    const text = readFileSync(path, 'utf8');
    return { text: text, timeline: parseBootTimeline(text.split(/\r?\n/)) };
}

test('DoD 1 + DoD 3: the AFTER capture re-derives to 1 navigation and 1 finished load', () => {
    const after = parseCapture(AFTER_CAPTURE, 'the cold start on the fixed build');
    const t = after.timeline;

    assert.equal(t.navigationAttempts, 1,
        'the fixed build\'s cold start made ' + t.navigationAttempts + ' navigation attempt(s), not 1 ' +
        '(the lines are: ' + JSON.stringify(t.navigations) + '). T-03 DoD 1: `loadUrl attempt=1` must ' +
        'be the FIRST navigation, with nothing committing over it and nothing re-navigating after it.');
    assert.equal(t.pageLoads, 1,
        'the entry page finished loading ' + t.pageLoads + ' time(s) in the fixed build\'s cold start ' +
        '(' + JSON.stringify(t.loads) + '), not 1. DoD 1 asks for "1 navigation, 1 finished load".');

    // The bug's own fingerprint, in the text rather than in a derived number: the document that used
    // to win the race must not be in this capture at all.
    assert.equal(countOf(after.text, 'about:blank'), 0,
        '`about:blank` appears ' + countOf(after.text, 'about:blank') + ' time(s) in the fixed ' +
        'build\'s capture. ADR 0002 route 2 is false if the engine still commits its own initial ' +
        'document - the ADR says so itself ("鑻ヤ細锛屽洖鍒颁粖澶╃殑鐘舵€?), and then this task stops and ' +
        'reports rather than being graded met.');
    assert.equal(countOf(after.text, '[HTTP] page end ignored'), 0,
        'the fixed build\'s capture still has a finished load that was NOT the product page ' +
        '(`[HTTP] page end ignored`), i.e. `onPageEnd` took the non-loopback branch on a normal cold ' +
        'start. DoD 1 is about exactly that no longer happening.');
    assert.equal(countOf(after.text, '[HTTP] loopback navigation scheduled'), 0,
        'the retry was SCHEDULED during the fixed build\'s cold start. DoD 2 keeps the retry for the ' +
        'case where something else wins the page; DoD 1 says it is not needed here, and if it fired ' +
        'the timeline would not be a 1-navigation cold start.');

    // The first finished load must be the loopback page - the DoD names that as the shape.
    const firstPageEnd = /\[PROBE\] page end (\S+)/.exec(after.text);
    assert.ok(firstPageEnd !== null,
        'the fixed build\'s capture has no `[PROBE] page end <url>` line; the third timeline segment ' +
        'is defined by it.');
    assert.ok(firstPageEnd[1].startsWith('http://127.0.0.1:'),
        'the first `onPageEnd` in the fixed build\'s cold start landed on ' + firstPageEnd[1] +
        ', not on the loopback page. T-03 DoD 1: `onPageEnd` must land on the loopback URL "鑰屼笉鏄厛' +
        '钀藉湪 about:blank 涓婂啀閲嶆潵".');

    // DoD 3's table, re-derived instead of quoted. The numbers are the ones `T-03-nav.md` section 3
    // prints for this capture; a disagreement means the report and its own evidence disagree.
    assert.deepStrictEqual(t.durationsMs, {
        processToWindowMs: 178,
        windowToFirstNavigationMs: 155,
        firstNavigationToLoadCompleteMs: 309,
        loadCompleteToTreeUsableMs: 1554
    }, 'the four segments re-derived from ' + AFTER_CAPTURE + ' are ' +
        JSON.stringify(t.durationsMs) + ', not 178 / 155 / 309 / 1554 as T-03-nav.md section 3 ' +
        'reports for this capture.');
    assert.equal(t.totalMs, 2196,
        'the total re-derived from the fixed build\'s capture is ' + t.totalMs + ' ms, not 2196 ms ' +
        '(T-03-nav.md section 3, first run after the change).');
    assert.equal(t.clockSkewMs, 0,
        'the hilog prefix and the app\'s own `Date.now()` disagree by ' + t.clockSkewMs + ' ms in ' +
        'this capture; every duration above assumes they agree (T-03-nav.md reports 0 for all four ' +
        'captures of this job).');
});

test('DoD 1 + DoD 3: the BEFORE capture is the old 2-navigation shape (the comparison is real)', () => {
    const before = parseCapture(BEFORE_CAPTURE, 'the cold start on the build before this task');
    const t = before.timeline;

    assert.equal(t.navigationAttempts, 2,
        'the pre-change cold start made ' + t.navigationAttempts + ' navigation attempt(s), not 2. ' +
        'T-03 DoD 3 compares the two builds, and this capture is the "before" side: the old shape is ' +
        '`loadUrl attempt=1` being lost to `about:blank`, then `attempt=2` after the 500 ms retry.');
    assert.equal(t.pageLoads, 1,
        'the pre-change cold start finished loading the entry page ' + t.pageLoads + ' time(s), not ' +
        '1. One navigation of the old shape was thrown away, so two attempts produced one load.');

    // The shape itself, in the text: this is what makes "2 -> 1" a real change and not a coincidence
    // between two captures taken on different days.
    assert.ok(countOf(before.text, '[PROBE] page end about:blank') >= 1,
        'the "before" capture has no `[PROBE] page end about:blank` line, so it is NOT the old shape ' +
        'this comparison is against. Either the wrong file is being read or the pre-change evidence ' +
        'is not what the report describes.');
    assert.ok(countOf(before.text, '[HTTP] loopback navigation scheduled') >= 1,
        'the "before" capture never scheduled the retry, yet it navigated twice - so the second ' +
        'navigation did not come from the path DoD 2 preserves. The comparison would then be between ' +
        'two different mechanisms rather than between the two shapes of one.');

    assert.deepStrictEqual(t.durationsMs, {
        processToWindowMs: 177,
        windowToFirstNavigationMs: 138,
        firstNavigationToLoadCompleteMs: 819,
        loadCompleteToTreeUsableMs: 2031
    }, 'the four segments re-derived from ' + BEFORE_CAPTURE + ' are ' +
        JSON.stringify(t.durationsMs) + ', not 177 / 138 / 819 / 2031 as T-03-nav.md section 3 ' +
        'reports for this capture.');
    assert.equal(t.totalMs, 3165,
        'the total re-derived from the "before" capture is ' + t.totalMs + ' ms, not 3165 ms. The ' +
        'gain T-03 claims is the difference to the after-capture\'s 2196 ms.');
    assert.equal(t.clockSkewMs, 0,
        'the hilog prefix and the app\'s own `Date.now()` disagree by ' + t.clockSkewMs + ' ms in ' +
        'the "before" capture; T-03-nav.md reports 0 for it.');
});

test('DoD 4: after the load finished, nothing was stolen again (the log\'s half)', () => {
    const after = parseCapture(AFTER_CAPTURE, 'the cold start on the fixed build');
    const t = after.timeline;

    const lastLoad = t.loads[t.loads.length - 1];
    const later = t.navigations.filter((n) => n.atMs > lastLoad.atMs);
    assert.deepStrictEqual(later, [],
        'the fixed build navigated again AFTER the entry page finished loading (' +
        JSON.stringify(later) + '). T-03 DoD 4: 椤甸潰鏈€缁堢暀鍦ㄥ睆骞曚笂, `onPageEnd` 涔嬪悗浠嶆槸鍥炵幆 URL, and ' +
        'the log\'s way of failing that is a `loadUrl` after the load.');

    const pageEnds = [...after.text.matchAll(/\[PROBE\] page end (\S+)/g)].map((m) => m[1]);
    assert.ok(pageEnds.length > 0, 'the fixed build\'s capture has no `[PROBE] page end` line');
    assert.ok(pageEnds[pageEnds.length - 1].startsWith('http://127.0.0.1:'),
        'the LAST finished load in the fixed build\'s cold start landed on ' +
        pageEnds[pageEnds.length - 1] + ', not on the loopback page. DoD 4 is "the page stayed on ' +
        'screen": the product page must be the LAST navigation, and the log says which page it was.');

    assert.equal(countOf(after.text, '[APP] page n=2'), 0,
        'the fixed build finished loading the page a second time (`[APP] page n=2`). On this job\'s ' +
        'captures that line means the page was loaded twice, which DoD 1 (1 finished load) and DoD 4 ' +
        '(nothing replaced it afterwards) both refuse.');
});
