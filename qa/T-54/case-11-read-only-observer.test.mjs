// Task: T-54 (job boot-segments) — the page side observes, and only reads.
//
// Traceability: `docs/tasks/tasks.md` v5, T-54's **DoD item 1** (quoted as written, unchanged in v5):
//   "只读，不改行为：观察只由 MutationObserver 读 #splash-status 的文本；源码里不许出现 setTimeout /
//    setInterval / requestAnimationFrame / sleep / 任何轮询；不碰 #splash 的类、不碰 hideSplash()、
//    不改任何上游对象、不写 DOM（观察的回调里没有一次赋值到页面节点）。用例在源码层逐条断言这些禁止项。"
//
// One clause of that item no longer holds as written, and the task table records the correction instead
// of deleting the words: **T-57's `### Corrections` (Q-02, decision A)** in `docs/tasks/tasks.md` v5
// names this file and says what ② must assert instead - `requestAnimationFrame(` only in the resume
// observation, on a chain of at most two frames, with no `for (` / `while (` in the innermost function
// body around the call. T-55's `### Corrections` carries the same wording, and CRD
// `docs/decisions/crd/0001-resume-chunks-corrections.md` (item 4) applies it to these five old cases.
// Every other prohibition in the item is untouched by that correction.
//
// Proves, on `compatibility/overlay/standalone/95-page-phases.js` alone, and item by item so a red says
// which prohibition broke:
//
//   ① POSITIVE: the file really does construct a MutationObserver, and the element it hands to
//      `observe()` is the one it looked up by the id `splash-status`. This half is what stops the four
//      prohibitions below from passing on an empty file, on a file read wrong, or on a file that
//      quietly stopped measuring anything.
//   ② `setTimeout` / `setInterval` / `sleep(` each appear 0 times, and `requestAnimationFrame(` appears
//      at most twice, with no loop in the innermost function body that holds the call. That second half
//      is the one relaxation this case carries (T-57's resume chain), and it is bounded on purpose.
//   ③ `hideSplash(` appears 0 times.
//   ④ no statement writes to the splash node (`classList` / `setAttribute` / `removeAttribute` /
//      `.textContent =` in the same statement as `splash`).
//   ⑤ no observer callback body assigns to a page node.
//
// What it does NOT prove, said out loud so nobody reads more into a green:
//   - it does not prove the page behaves as promised at runtime. That is `qa/T-54/case-01-segments.test.mjs`,
//     which drives the module against a fake page; this case never executes the overlay;
//   - it does not prove the PACKED artifact carries the same code (that is case-13's job);
//   - ② judges the literal `requestAnimationFrame(`. This file reaches the engine as a PROPERTY
//     (`win.requestAnimationFrame`) and makes its one call through `request.call(win, step)`, so the
//     literal count is 0 today and both clauses of ②(b) hold without being exercised. The chain's real
//     bound - `RESUME_MAX_FRAMES = 2`, one request site, no second way to ask for a frame - is proven
//     against the module at runtime by `qa/T-57/case-01-resume-marks.test.mjs`, not here;
//   - it is a source scan, so it judges the file's text, not a compiled or minified form of it.
//
// Every scan runs on the file with BOTH comment forms removed. That is not tidiness: the file's prose
// says `hideSplash()` four times and talks about polling, so a scan of the raw text would go red on
// documentation instead of on behaviour - and, the other way round, a `setTimeout` written inside a
// comment would go red for the same wrong reason.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, '..', '..');
const OVERLAY_PATH = join(repoRoot, 'compatibility', 'overlay', 'standalone', '95-page-phases.js');

// ---------------------------------------------------------------------------------------------------
// Reading the file: raw, comment-stripped, and with two guards that the stripping really happened.
// ---------------------------------------------------------------------------------------------------

/** How many times one literal occurs: counted by hand, so no regular expression can be lenient. */
function count(text, needle) {
    let total = 0;
    let at = text.indexOf(needle);
    while (at >= 0) {
        total++;
        at = text.indexOf(needle, at + needle.length);
    }
    return total;
}

/** One literal made safe to put inside a regular expression. */
function escapeRegExp(text) {
    return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** The file exactly as it is on disk. */
function rawSource() {
    assert.equal(existsSync(OVERLAY_PATH), true,
        'compatibility/overlay/standalone/95-page-phases.js does not exist. It is the whole page side of ' +
        'T-54, so there is nothing to scan - and a scan of nothing would pass every prohibition below');
    return readFileSync(OVERLAY_PATH, 'utf8');
}

/**
 * Both comment forms removed: a block comment (JSDoc included) becomes one space, and a line comment
 * runs to the end of its line. A literal that merely LOOKS like a comment - the `\/\/` inside a
 * regular expression, or `://` in a URL - is left alone by the character before the slash.
 */
function stripComments(text) {
    return text.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/(^|[^:\\])\/\/[^\n]*/gm, '$1');
}

/**
 * The text every scan below runs on - and two guards that make the word "comment-stripped" mean
 * something. The first guard proves a comment-only sentence is gone from the scan; the second proves
 * the removal did not eat the code with it. Without them a broken strip would silently turn this whole
 * file into a case about an empty string.
 */
function bareSource() {
    const raw = rawSource();
    assert.equal(raw.includes('Whether upstream has already called'), true,
        'the guard phrase below must exist in the RAW file for the comment-stripping guard to mean ' +
        'anything: the file this case was written against has changed shape');
    const bare = stripComments(raw);
    assert.equal(bare.includes('Whether upstream has already called'), false,
        'comment stripping did not remove a sentence that only lives in a comment (the JSDoc above ' +
        '`splashHidden`). A scan of un-stripped text reports the documentation as behaviour');
    assert.equal(bare.includes('export function install('), true,
        'comment stripping removed the code as well as the comments: `export function install(` is gone ' +
        'from the scan, so everything below would be measuring an empty string');
    assert.equal(bare.length < raw.length, true, 'the stripped text is not shorter than the raw text');
    return bare;
}

// ---------------------------------------------------------------------------------------------------
// Small scanning helpers: matching brackets and string literals, so a `{` or a `)` inside a string
// cannot make a body look like it ends somewhere it does not.
// ---------------------------------------------------------------------------------------------------

/** The index of the quote that closes the string opened at `openAt`. */
function endOfString(text, openAt) {
    const quote = text[openAt];
    for (let at = openAt + 1; at < text.length; at++) {
        if (text[at] === '\\') {
            at++;
            continue;
        }
        if (text[at] === quote) {
            return at;
        }
    }
    return text.length - 1;
}

/** The index of the `)` closing the `(` at `openAt`, or -1. Quoted strings are skipped. */
function closingParen(text, openAt) {
    let depth = 0;
    for (let at = openAt; at < text.length; at++) {
        const char = text[at];
        if (char === "'" || char === '"' || char === '`') {
            at = endOfString(text, at);
            continue;
        }
        if (char === '(') {
            depth++;
        } else if (char === ')') {
            depth--;
            if (depth === 0) {
                return at;
            }
        }
    }
    return -1;
}

/** The index of the `}` closing the `{` at `openAt`, or -1. Quoted strings are skipped. */
function closingBrace(text, openAt) {
    let depth = 0;
    for (let at = openAt; at < text.length; at++) {
        const char = text[at];
        if (char === "'" || char === '"' || char === '`') {
            at = endOfString(text, at);
            continue;
        }
        if (char === '{') {
            depth++;
        } else if (char === '}') {
            depth--;
            if (depth === 0) {
                return at;
            }
        }
    }
    return -1;
}

/** The text of the first argument of a call whose `(` is just before `fromAt`. */
function firstArgumentAt(text, fromAt) {
    let depth = 0;
    for (let at = fromAt; at < text.length; at++) {
        const char = text[at];
        if (char === "'" || char === '"' || char === '`') {
            at = endOfString(text, at);
            continue;
        }
        if (char === '(' || char === '[' || char === '{') {
            depth++;
        } else if (char === ')' || char === ']' || char === '}') {
            if (depth === 0) {
                return text.slice(fromAt, at).trim();
            }
            depth--;
        } else if (char === ',' && depth === 0) {
            return text.slice(fromAt, at).trim();
        }
    }
    return text.slice(fromAt).trim();
}

/**
 * Every identifier the file binds to a `getElementById` of the status element, either by its own
 * literal id or through the constant that holds that id.
 */
function statusBindings(bare) {
    const found = new Set();
    const lookup = /(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=[^;]*?getElementById\s*\(\s*(?:'splash-status'|"splash-status"|SPLASH_STATUS_ID)\s*\)/g;
    let match;
    while ((match = lookup.exec(bare)) !== null) {
        found.add(match[1]);
    }
    return [...found];
}

/**
 * The `function name(params) {` whose body encloses `at`, or null. The innermost one wins, which is
 * what makes `watch()`'s own `observe()` call attributable to `watch()` and not to `install()`.
 */
function enclosingFunction(text, at) {
    const declaration = /function\s+([A-Za-z_$][\w$]*)\s*\(([^)]*)\)\s*\{/g;
    let found = null;
    let match;
    while ((match = declaration.exec(text)) !== null) {
        const bodyOpen = declaration.lastIndex - 1;
        const bodyClose = closingBrace(text, bodyOpen);
        if (bodyClose === -1) {
            continue;
        }
        if (bodyOpen < at && at < bodyClose) {
            found = {
                name: match[1],
                params: match[2].split(',').map((param) => param.trim()).filter((param) => param.length > 0),
                body: text.slice(bodyOpen, bodyClose + 1)
            };
        }
    }
    return found;
}

/** Whether some call `name(<first argument being one of idents>)` exists in the text. */
function isCalledWith(text, name, idents) {
    const call = new RegExp('\\b' + escapeRegExp(name) + '\\s*\\(', 'g');
    let match;
    while ((match = call.exec(text)) !== null) {
        const argument = firstArgumentAt(text, match.index + match[0].length);
        if (idents.includes(argument)) {
            return true;
        }
    }
    return false;
}

/**
 * The bodies of the callbacks the file hands to its observer wiring - `watch(<target>, <options>,
 * <callback>)` - with the target each one was installed on.
 *
 * The one call in this file is `X.observe(target, options)`, so the callback's `this`-level assignment
 * target is not the parameter name but the argument the wiring was called with. That is why the
 * recorded `target` is the call site's first argument, not `watch()`'s parameter.
 */
function observerCallbacks(bare) {
    const out = [];
    const call = /\bwatch\s*\(/g;
    let match;
    while ((match = call.exec(bare)) !== null) {
        const openAt = match.index + match[0].length - 1;
        const closeAt = closingParen(bare, openAt);
        if (closeAt === -1) {
            continue;
        }
        const args = bare.slice(openAt + 1, closeAt);
        const arrowAt = args.indexOf('=>');
        if (arrowAt === -1) {
            continue;
        }
        const bodyOpen = args.indexOf('{', arrowAt);
        if (bodyOpen === -1) {
            continue;
        }
        const bodyClose = closingBrace(args, bodyOpen);
        if (bodyClose === -1) {
            continue;
        }
        const commaAt = firstArgumentAt(args, 0);
        out.push({
            target: commaAt,
            body: args.slice(bodyOpen, bodyClose + 1)
        });
    }
    return out;
}

/**
 * The forms that WRITE to a page node. Reads are deliberately absent: `classList.contains(...)` and a
 * bare `textContent` are exactly what a read-only observation is supposed to do, and putting them here
 * would red on correct code.
 */
const NODE_WRITES = [
    ['classList.add/remove/toggle/replace', /\.classList\s*\.\s*(?:add|remove|toggle|replace)\s*\(/],
    ['classList =', /\.classList\s*=[^=]/],
    ['className =', /\.className\s*=[^=]/],
    ['setAttribute(', /\.setAttribute\s*\(/],
    ['removeAttribute(', /\.removeAttribute\s*\(/],
    ['toggleAttribute(', /\.toggleAttribute\s*\(/],
    ['textContent =', /\.textContent\s*=[^=]/],
    ['innerText =', /\.innerText\s*=[^=]/],
    ['innerHTML =', /\.innerHTML\s*=[^=]/],
    ['outerHTML =', /\.outerHTML\s*=[^=]/],
    ['appendChild(', /\.appendChild\s*\(/],
    ['removeChild(', /\.removeChild\s*\(/],
    ['insertBefore(', /\.insertBefore\s*\(/],
    ['replaceChild(', /\.replaceChild\s*\(/],
    ['remove()', /\.remove\s*\(\s*\)/],
    ['style.', /\.style\s*\./],
    ['document.write(', /document\s*\.\s*write\s*\(/]
];

// ---------------------------------------------------------------------------------------------------
// ① The positive half. Without it, ②-⑤ pass on any file that does nothing at all.
// ---------------------------------------------------------------------------------------------------

test('① the observation is a MutationObserver on #splash-status, wired to the recorder', () => {
    const bare = bareSource();

    // (a) A MutationObserver is constructed. The file reaches for it through a local alias
    //     (`const Engine = win.MutationObserver ...; new Engine(callback)`), so a literal grep for
    //     `new MutationObserver(` would red on correct code; what a timer cannot fake is a constructor
    //     call whose engine is provably a MutationObserver, directly or through an alias bound to it.
    const constructedDirectly = /new\s+(?:[A-Za-z_$][\w$]*\s*\.\s*)*MutationObserver\s*\(/.test(bare);
    const aliases = [];
    const aliasDeclaration = /(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=[^;]*?\bMutationObserver\b/g;
    let aliasMatch;
    while ((aliasMatch = aliasDeclaration.exec(bare)) !== null) {
        aliases.push(aliasMatch[1]);
    }
    const constructedThroughAlias = aliases.filter((name) =>
        new RegExp('new\\s+' + escapeRegExp(name) + '\\s*\\(').test(bare));
    assert.equal(constructedDirectly || constructedThroughAlias.length > 0, true,
        '① the file constructs no MutationObserver: no `new MutationObserver(...)`, `new win.MutationObserver(...)` ' +
        'and no local alias bound to MutationObserver that is then constructed. Found alias(es): ' +
        JSON.stringify(aliases) + '. Every prohibition below would still pass on a file that measured ' +
        'nothing at all, which is exactly why this positive half exists');

    // (b) The element really is the one the page serves as `#splash-status`.
    assert.equal(bare.includes('getElementById'), true,
        '① the file never looks an element up by id, so it cannot be observing #splash-status');
    assert.equal(/(?:export\s+)?const\s+SPLASH_STATUS_ID\s*=\s*['"]splash-status['"]/.test(bare), true,
        '① the id constant must be exactly \'splash-status\': a different id watches an element the page ' +
        'does not have, and the split never happens - silently, because nothing else names this string');
    assert.equal(/getElementById\s*\(\s*(?:SPLASH_STATUS_ID|'splash-status'|"splash-status")\s*\)/.test(bare), true,
        '① no element is looked up by the id `splash-status` (neither as a literal nor through ' +
        'SPLASH_STATUS_ID), so nothing in this file can be watching the one element upstream writes ' +
        'the splash status into');

    // (c) That element is the one handed to the observer wiring, and the wiring really calls `observe()`.
    const bindings = statusBindings(bare);
    assert.equal(bindings.length > 0, true,
        '① no identifier is bound to a `getElementById(...)` of `splash-status`, so the element is never ' +
        'held in a variable the observer could be pointed at');
    const observeCalls = [...bare.matchAll(/\.\s*observe\s*\(/g)];
    assert.equal(observeCalls.length > 0, true,
        '① the file never calls `.observe(`: a `new MutationObserver(...)` nobody observes anything with ' +
        'hears nothing');
    const wired = observeCalls.some((observeCall) => {
        const at = observeCall.index;
        const argumentAt = at + observeCall[0].length;
        const firstArgument = firstArgumentAt(bare, argumentAt);
        if (bindings.includes(firstArgument)) {
            return true;
        }
        const owner = enclosingFunction(bare, at);
        if (owner === null || owner.params[0] !== firstArgument) {
            return false;
        }
        return isCalledWith(bare, owner.name, bindings);
    });
    assert.equal(wired, true,
        '① no `.observe()` in this file takes the `splash-status` element as its target. Found ' +
        observeCalls.length + ' observe call(s) and the variable(s) holding the element: ' +
        JSON.stringify(bindings) + '. An observer pointed at anything else measures something this ' +
        'task does not claim to measure');
});

// ---------------------------------------------------------------------------------------------------
// ② No timer, no interval, no sleep - and the ONE wait this file may take: a bounded animation-frame
// chain. A timer, an interval, a sleep, or a frame asked for from inside a loop is a poll.
// ---------------------------------------------------------------------------------------------------

test('② no timer, no interval, no sleep; the frame chain is bounded', () => {
    const bare = bareSource();

    // (a) The three prohibitions the correction did not move. Still 0, still for the same reason: a
    //     segment that had to be waited for is a boot that was changed in order to be observable.
    const forbidden = [
        ['setTimeout', 'a timer'],
        ['setInterval', 'an interval'],
        ['sleep(', 'a sleep']
    ];
    for (const [token, what] of forbidden) {
        const hits = count(bare, token);
        assert.equal(hits, 0,
            '② `' + token + '` appears ' + hits + ' time(s) in ' + OVERLAY_PATH + ' with its comments ' +
            'removed: that is ' + what + ', and DoD 1 forbids it. A segment that had to be waited for is ' +
            'a boot that was changed in order to be observable');
    }

    // (b) The one wait this file may take, under the bound T-57's `### Corrections` (Q-02, decision A)
    //     states: `requestAnimationFrame(` on a chain of at most two frames, in a body that loops over
    //     nothing. Both halves are needed. One call site inside a `while` is a poll; three call sites in
    //     a row are a chain nobody bounded; and the pair is what separates "wait for the next frame,
    //     once" from "poll until something happens".
    const RAF_CALL = 'requestAnimationFrame(';
    const RAF_LIMIT = 2;
    const callSites = [];
    for (let at = bare.indexOf(RAF_CALL); at >= 0; at = bare.indexOf(RAF_CALL, at + RAF_CALL.length)) {
        callSites.push(at);
    }
    assert.equal(callSites.length <= RAF_LIMIT, true,
        '② `requestAnimationFrame(` appears ' + callSites.length + ' time(s) in ' + OVERLAY_PATH +
        ' with its comments removed; the correction allows at most ' + RAF_LIMIT + ' (one chain of at ' +
        'most two frames). More than that is a chain nobody bounded - the "no wait on the boot path" ' +
        'prohibition this test exists for');

    // The loop test runs on the innermost enclosing function body, and it is spelled as coarsely as the
    // language allows: `for(` without the space is the same loop as `for (`, so both are matched, and so
    // is `do { } while (`. String literals are blanked first, for the same reason the whole scan runs on
    // comment-stripped text: a log message that happens to contain `while (` is prose, not a loop.
    const withoutStrings = (text) => {
        let out = '';
        for (let at = 0; at < text.length; at++) {
            const char = text[at];
            if (char === "'" || char === '"' || char === '`') {
                const closeAt = endOfString(text, at);
                out += ' ';
                at = closeAt;
                continue;
            }
            out += char;
        }
        return out;
    };
    const LOOP = /\b(?:for|while)\s*\(/;
    const unbounded = [];
    const unattributed = [];
    for (const at of callSites) {
        const owner = enclosingFunction(bare, at);
        if (owner === null) {
            unattributed.push(bare.slice(Math.max(0, at - 60), at + RAF_CALL.length + 60));
            continue;
        }
        if (LOOP.test(withoutStrings(owner.body))) {
            unbounded.push(owner.name);
        }
    }
    assert.deepEqual(unattributed, [],
        '② a `requestAnimationFrame(` call sits outside every `function name(...) {` body, so the bound ' +
        'cannot be checked: with no enclosing function there is no body in which to see the chain stop. ' +
        'Context of the call(s): ' + JSON.stringify(unattributed));
    assert.deepEqual(unbounded, [],
        '② the innermost function body holding `requestAnimationFrame(` also contains a loop (' +
        JSON.stringify([...new Set(unbounded)]) + '). A frame asked for from inside a loop, or a `while` ' +
        'around the re-arm, is a poll with a frame-shaped face: the correction allows the frame, not the ' +
        'loop');
});

// ---------------------------------------------------------------------------------------------------
// ③ hideSplash() belongs to upstream. This file may watch its class land; it may not call it.
// ---------------------------------------------------------------------------------------------------

test('③ hideSplash() is never called', () => {
    const bare = bareSource();
    const rawHits = count(rawSource(), 'hideSplash(');
    const hits = count(bare, 'hideSplash(');
    assert.equal(hits, 0,
        '③ `hideSplash(` appears ' + hits + ' time(s) in the comment-stripped source (it appears ' +
        rawHits + ' time(s) in the raw text, in prose only). DoD 1 forbids touching it: upstream calls ' +
        'it once the screen is populated, and a recorder that called it would be hiding the splash on ' +
        'its own schedule - a behaviour change, not a measurement');
});

// ---------------------------------------------------------------------------------------------------
// ④ Nothing writes to the splash node: no class, no attribute, no text.
// ---------------------------------------------------------------------------------------------------

test('④ no statement writes to the splash node', () => {
    const bare = bareSource();
    // A statement boundary, as coarse as possible: a `;` or a line end. Splitting finer than the
    // language does only makes the "same statement" test stricter, never weaker.
    const fragments = bare.split(/[;\n]/);
    const hits = [];
    for (const fragment of fragments) {
        if (/splash/i.test(fragment) === false) {
            continue;
        }
        for (const [name, pattern] of NODE_WRITES) {
            if (pattern.test(fragment)) {
                hits.push(name + ' -> ' + fragment.trim().slice(0, 200));
            }
        }
    }
    assert.deepEqual(hits, [],
        '④ a statement that mentions the splash node also writes to a node. #splash and its classes ' +
        'belong to upstream\'s hideSplash(): a class written here would move the screen the measurement ' +
        'is about, and re-enter the observer that watches it');

    const splashMentioned = fragments.some((fragment) => /splash/i.test(fragment));
    assert.equal(splashMentioned, true,
        '④ the scan found no statement mentioning the splash node at all, so it proved nothing about ' +
        'writing to it. The file does name the splash element, its class and its status id');
});

// ---------------------------------------------------------------------------------------------------
// ⑤ Inside the observer callbacks: no assignment to a page node. Reading is the whole job.
// ---------------------------------------------------------------------------------------------------

test('⑤ no observer callback body assigns to a page node', () => {
    const bare = bareSource();
    const callbacks = observerCallbacks(bare);
    assert.equal(callbacks.length > 0, true,
        '⑤ no observer callback could be located, so this test would pass while scanning nothing. The ' +
        'file installs its observers through `watch(<target>, <options>, <callback>)`');
    assert.equal(callbacks.every((callback) => callback.body.length > 2), true,
        '⑤ a located callback body is empty: the scan would pass on nothing');

    const hits = [];
    for (const callback of callbacks) {
        for (const [name, pattern] of NODE_WRITES) {
            if (pattern.test(callback.body)) {
                hits.push(name + ' inside the callback watching ' + callback.target + ' -> ' +
                    callback.body.trim().slice(0, 200));
            }
        }
    }
    assert.deepEqual(hits, [],
        '⑤ an observer callback writes to a page node (' + callbacks.length + ' callback(s) scanned, on ' +
        JSON.stringify(callbacks.map((callback) => callback.target)) + '). DoD 1 says the observation ' +
        'reads and nothing else: one assignment from inside a callback changes the page it is measuring ' +
        'and, on the element it watches, re-enters itself');
});
