// Case T-03 - the first navigation of a cold start is the real page, and the safety net that used to
// cover for it is still there.
//
// What this case is for. Measured on the device (`<job folder>/T-01-boot.md` section 4, and again on
// the T-02 binary in `T-02-white/hilog-coldstart-light2.txt`), a cold start navigated TWICE and loaded
// the entry page ONCE: the host handed the loopback URL to the `Web` component, the request really was
// served (`request n=1`), and 18 ms later the component's own initial document committed over it and
// the answer was dropped. 500 ms after that the host navigated again, and only the second navigation
// became a page. The cause is not that something was taken away - it is that the host navigated 215 ms
// BEFORE the shell's initial document committed.
//
// What the shell does instead (task T-03, ADR 0002 "route 2 - the initial `src` is empty"): the page
// starts on NOTHING (`src: string = ''`), so the component has no document of its own to commit, and
// the host's first `loadUrl attempt=1` is the first navigation there is. The retry path in
// `host/HostRuntime.ets` stays exactly as it was - it is now the safety net for a platform that still
// takes a navigation away, not the normal path. Two halves, and this case pins both:
//
//   - DoD 1: the shell's initial `src` is empty - not `about:blank` (the state this task removes) and
//     not the loopback URL (which is route 1 of `Q-03`, rejected because the port is not bound yet
//     when the component is created), and the first navigation is the host's `loadUrl`.
//   - DoD 2: `MAX_LOOPBACK_NAVIGATIONS`, `LOOPBACK_RENAVIGATE_DELAY_MS`, `scheduleLoopbackNavigation`
//     and the `onPageEnd` decision still exist, BY NAME and wired to each other, so no later reader can
//     "clean up" the safety net without a red case.
//
// Why this case reads source text. The ArkTS side cannot be executed here (no on-device test module,
// `qa/gaps.md` G1) and the `Web` engine cannot be run here at all, so what a case CAN pin is the shape
// a reader would check: one owner of the first navigation, an initial `src` that holds no document,
// and a retry path that is still connected end to end. Whether the engine really honours an empty
// `src` is a device fact and is judged in `<job folder>/T-03-nav.md` - not pretended to here.
//
// The assertions name things, never line numbers: a comment above them may grow or shrink without
// reddening this file, and the code they protect cannot move without it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, '..', '..');
const etsRoot = join(repoRoot, 'entry', 'src', 'main', 'ets');
const indexEtsPath = join(etsRoot, 'pages', 'Index.ets');
const hostRuntimePath = join(etsRoot, 'host', 'HostRuntime.ets');

/** A file's text, or a failure that names the missing file instead of a resolver stack. */
function readText(path, what) {
    assert.ok(existsSync(path), what + ' is missing: ' + path);
    return readFileSync(path, 'utf8');
}

/**
 * A source file with its comments taken out.
 *
 * Every scan below is about CODE. "The page's `src` is `about:blank`" is a claim about an initialiser,
 * not about a sentence, and a case that counted a comment would fail on a later reader's good note -
 * `Index.ets` discusses `about:blank` in prose legitimately (`allowsNavigation`'s contract). Whole-line
 * `//` comments and block comments go; a trailing `//` after code stays, and no URL appears on the
 * lines this case reads as code except the permission string, which is not a navigation.
 */
function codeOnly(source) {
    return source
        .replace(/\/\*[\s\S]*?\*\//g, '')
        .replace(/^[ \t]*\/\/.*$/gm, '');
}

/**
 * One function's or method's body, by brace matching from its signature.
 *
 * Scoping an assertion to the body keeps it from being satisfied by a mention somewhere else in the
 * same file - the mistake task T-40's review found in its own ordering case, where a call site
 * elsewhere in the file satisfied an assertion about this one.
 */
function bodyOf(source, signature) {
    const start = source.indexOf(signature);
    assert.ok(start >= 0, 'the source must still carry ' + signature);
    const open = source.indexOf('{', start + signature.length);
    assert.ok(open >= 0, 'no body found for ' + signature);
    let depth = 0;
    for (let i = open; i < source.length; i++) {
        const ch = source.charAt(i);
        if (ch === '{') {
            depth++;
        } else if (ch === '}') {
            depth--;
            if (depth === 0) {
                return source.substring(open, i + 1);
            }
        }
    }
    return assert.fail('unbalanced braces after ' + signature);
}

// ---------------------------------------------------------------------------
// DoD 1 - the shell starts on nothing
//
// This is the change itself. The component's initial document is loaded by the ENGINE, before any of
// our code runs, and it was what took the host's first navigation away. An empty `src` is the only
// value that asks the engine for no document at all: `about:blank` is a document (the one that won),
// and the loopback URL is a document the engine would request ~137 ms before the loopback server is
// listening (measured: `[HTTP] listening` 8323.222 vs `[BOOT] loadContent ok` 8323.085), which is
// route 1 of `Q-03` and was rejected for that reason.
//
// The assertion is on the initialiser, and then on the whole file: no `about:blank` / `about:srcdoc`
// literal may be left as the shell's start page, and the page may never assign `src` afterwards -
// assigning it is route 3's shape (the page owns the URL), and one owner is what keeps the timeline
// readable.
// ---------------------------------------------------------------------------

test('DoD 1: the shell starts on nothing, not on a document the engine will load', () => {
    const page = readText(indexEtsPath, 'the only page');
    const code = codeOnly(page);

    const declaration = /\bsrc:\s*string\s*=\s*'([^']*)'\s*;/.exec(code);
    assert.ok(declaration !== null,
        'the page must still declare its initial `src` in one place, as `src: string = \'…\';`');

    const initial = declaration[1];
    // This ONE assertion is also the guard for ADR 0002's route 1, which is why no separate "not a
    // URL" assertion stands beside it: `''` is not `about:blank`, is not the loopback URL, and is not
    // any future `trilium://…` either - the engine is given no document at all, so there is nothing of
    // its own to load and nothing to commit over the host's first navigation. Any other value fails
    // here, and a tautology after it would fail nowhere.
    assert.equal(initial, '',
        'the shell must start on NO document (ADR 0002 route 2): an initial `src` of ' +
        JSON.stringify(initial) + ' is a document the engine loads by itself, and that load is what ' +
        'committed over the host\'s first navigation and cost the cold start a whole extra navigation');

    // The declaration is the ONLY place `src` takes a value: the host owns the navigation from here.
    assert.equal(/(^|[^.\w])src\s*=\s*[^;]/m.test(code.replace(/\bsrc:\s*string\s*=\s*'[^']*'\s*;/, '')),
        false, 'the page must not assign `src` a second time: one initial value, and the host owns the ' +
        'navigation from there');
    assert.equal(/this\.src\s*=/.test(code), false,
        'the page must not re-point `src` at a URL later: that is route 3 of Q-03 (the page owns the ' +
        'address) and it was not the decision');

    // And a blank document may not creep back in by its other spelling either.
    for (const blank of ['about:blank', 'about:srcdoc']) {
        assert.equal(code.includes("'" + blank + "'"), false,
            'the page must not name ' + blank + ' as a literal: the shell starting on a blank document ' +
            'is exactly what made the first navigation disappear');
    }
});

// ---------------------------------------------------------------------------
// DoD 1 - the first navigation is the host's, and it is one line
//
// With the shell starting on nothing, the host's `loadUrl attempt=1` IS the first navigation of the
// cold start. Two things follow and both are checked here: the host still issues it through one
// function that logs the marker T-01's parser reads (`[HTTP] loadUrl attempt=`), and the page does not
// navigate on its own - one owner, or the next timeline has two first navigations and nobody can say
// which one loaded the page.
// ---------------------------------------------------------------------------

test('DoD 1: the first navigation is the host\'s `loadUrl attempt=1`', () => {
    const host = readText(hostRuntimePath, 'the host runtime');
    const page = readText(indexEtsPath, 'the only page');

    const navigate = bodyOf(host, 'private navigateLoopback(');
    assert.match(navigate, /console\.info\('\[HTTP\] loadUrl attempt='/,
        'the navigation must still announce itself under the marker T-01\'s parser reads by name ' +
        '(core/boot-timeline.ts, `[HTTP] loadUrl attempt=`): the timeline of the fixed cold start is ' +
        'measured with that same parser, and a silently issued navigation cannot be timed');
    assert.match(navigate, /controller\.loadUrl\(this\.loopbackUrl\)/,
        'the host must be the one that hands the loopback URL to the component');

    // The hand-off order: the port is bound and the URL exists before the navigation is issued.
    const begin = bodyOf(host, 'private async beginLoopback(');
    assert.match(begin, /this\.loopbackPort = port;/,
        'the server\'s port must be recorded before anything is navigated to it');
    assert.match(begin, /this\.navigateLoopback\(\);/, 'attach() reaches the navigation through this');
    assert.ok(begin.indexOf('this.loopbackPort = port;') < begin.indexOf('this.navigateLoopback();'),
        'the first navigation must come AFTER the port is bound: navigating earlier is what the ' +
        'rejected route 1 did, and the engine answers it with a refused connection');

    const attach = bodyOf(host, 'attach(controller: webview.WebviewController');
    assert.ok(attach.indexOf('this.beginLoopback(context)') >= 0,
        'the controller attach is still what starts the loopback run, and the run still ends in the ' +
        'first navigation');

    // The page does not navigate behind the host's back.
    assert.equal(codeOnly(page).includes('loadUrl'), false,
        'the page must not call `loadUrl` itself: with an empty initial `src` the host\'s first ' +
        'navigation is the first navigation, and a second issuer would make that untrue');

    // The other end of the same hand-off: the page still reports the finished load, which is both the
    // parser's load-complete marker and what makes `onPageEnd` decide in the host.
    const pageCode = codeOnly(page);
    assert.match(pageCode, /console\.info\('\[PROBE\] page end ' \+ event\.url\)/,
        'the page must still print `[PROBE] page end <url>`: T-01\'s parser reads the finished load ' +
        'from that line, and "the page loaded once" is judged on it');
    assert.match(pageCode, /HostRuntime\.instance\(\)\.onPageEnd\(\)/,
        'and it must still forward the event, or the host never learns that a load finished');
});

// ---------------------------------------------------------------------------
// DoD 2 - the safety net survives, by name
//
// The retry path is not dead code: on some platform, or after a real navigation away, the product page
// can still lose its place, and these four pieces are the only way back. They are pinned by NAME and
// by the wiring between them, because the failure this case prevents is a tidy-up - someone reading
// "the first navigation is the real page now" and deleting the branch that was the answer when it is
// not. `about:blank` disappearing from the normal path must not take the way back with it.
// ---------------------------------------------------------------------------

test('DoD 2: the retry path that gets the page back survives, by name and wired end to end', () => {
    const host = readText(hostRuntimePath, 'the host runtime');
    const code = codeOnly(host);

    assert.match(code, /const MAX_LOOPBACK_NAVIGATIONS: number = 3;/,
        'MAX_LOOPBACK_NAVIGATIONS must stay, with its value: it is the ceiling that stops a runaway ' +
        're-navigation loop, and the device evidence was measured against three');
    assert.match(code, /const LOOPBACK_RENAVIGATE_DELAY_MS: number = 500;/,
        'LOOPBACK_RENAVIGATE_DELAY_MS must stay, with its value: 500 ms is the wait the device run ' +
        'was measured with, and a different number is a different cold start');

    const schedule = bodyOf(host, 'private scheduleLoopbackNavigation(');
    assert.match(schedule, /this\.loopbackNavigations >= MAX_LOOPBACK_NAVIGATIONS/,
        'the ceiling must still be ASKED, not merely declared: a constant nobody compares against is ' +
        'a comment');
    assert.match(schedule, /}, LOOPBACK_RENAVIGATE_DELAY_MS\);/,
        'the scheduled retry must still wait the named delay');
    assert.match(schedule, /this\.navigateLoopback\(\)/,
        'and what it schedules must still be the navigation itself, not a log line');

    // The decision that reaches it: `onPageEnd` asks whether this load was the product page.
    const pageEnd = bodyOf(host, 'onPageEnd(): void');
    assert.match(pageEnd, /isLoopbackUrl\(url, this\.loopbackPort\)/,
        'onPageEnd must still ask whether the finished load is the loopback page - that question is ' +
        'the whole decision');
    assert.match(pageEnd, /this\.observeAppPage\(url\)/,
        'the product page must still be observed (this is the finished-load count T-01 reads)');
    assert.match(pageEnd, /this\.scheduleLoopbackNavigation\(/,
        'and a load that is NOT the product page must still schedule the way back: that branch is the ' +
        'safety net this task keeps');
    assert.ok(pageEnd.indexOf('this.scheduleLoopbackNavigation(') >
        pageEnd.indexOf('this.observeAppPage(url)'),
        'the retry must sit on the "not our page" side of the decision, not be reached for the page ' +
        'that already loaded');
});
