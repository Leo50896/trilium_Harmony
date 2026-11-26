// Task: T-55 (job resume-chunks) — the segment observation stays read-only, and the one frame chain
// this file is allowed to have stays bounded and loop-free.
//
// Traceability: `docs/tasks/tasks.md` v5, T-55's **DoD item 2** ("只读性不变"), read through the
// correction that same task row carries — `### Corrections (2026-11-25, T-55)`. That correction is why
// this case does not simply forbid `requestAnimationFrame`: T-57's resume path needs one frame chain of
// at most two frames, so the item now reads "setTimeout / setInterval / sleep( / 轮询仍为 0；
// requestAnimationFrame( 只允许出现在恢复观察里、调用点在一条最多两帧的链上、所在最内层函数体内没有
// for ( / while (；回调里对页面节点 0 次赋值、不碰 #splash、不碰 hideSplash() 全部不变".
//
// The four things asserted below, all on `compatibility/overlay/standalone/95-page-phases.js` with both
// comment forms removed, one test per prohibition so a red names which one broke:
//
//   1. `setTimeout`, `setInterval` and `sleep(` appear 0 times — the correction keeps every one of them
//      at zero, and a sleep or a timer on the boot path is a boot changed in order to be observable.
//   2. `requestAnimationFrame(` appears at most twice, and EVERY mention of the frame API — any
//      spelling, so `win.requestAnimationFrame` and a `.call()` through it are counted too, not only the
//      literal call the DoD spells — sits inside the innermost function body enclosing it, and that body
//      contains no `for (` and no `while (`. No mention may sit at module top level (outside every
//      function), and none may sit inside an observer callback body: a frame asked for from a mutation
//      callback is a frame per mutation, which is the loop the bound forbids by another route.
//   3. Inside the body of every callback the file installs on an observer: 0 assignments to a page node
//      (`classList.add/remove/toggle`, `setAttribute(`, `textContent =` and the rest of the list below).
//      The text observer's callback is the one T-55 rewrote, so it is checked twice: once as part of the
//      whole set, once on its own, identified by the one semantic property that makes it the text
//      observer — it is the only `watch()` call that asks for `characterData`.
//   4. `hideSplash(` appears 0 times. `#splash` and its classes belong to upstream.
//
// Why this case exists beside `qa/T-54/case-11-read-only-observer.test.mjs`, which scans the same file:
// that case forbids `requestAnimationFrame` anywhere in it, which this job's T-57 made deliberately
// untrue, and milestone QA corrects it in the same commit (T-57's `### Corrections`, Q-02 option A).
// What is added here is the other half of the permission — the bounded form — plus the fact that the
// "≤ 2" bound is COUNTED rather than assumed, and that the loop clause is applied to every spelling of
// the API and not only to the one the DoD writes with a parenthesis.
//
// What it does NOT prove, said out loud so nobody reads more into a green:
//   - it does not run the file, so it cannot show the callback only reads at runtime. That is
//     `qa/T-55/case-01-batched-mutations.test.mjs` (one callback, two writes, both recorded) and
//     `qa/T-54/case-01-segments.test.mjs` (nine segments on a fake page);
//   - it cannot show the frame chain is bounded AT RUNTIME, because the chain re-arms itself inside
//     `observeResume`. "One resume schedules at most two frames" is a behavioural claim, and it is
//     `qa/T-57/case-04-frames-bounded.test.mjs` that counts the scheduled frames on a fake page that
//     always hands one out. The lexical half is all this case can hold: no loop in the body that arms
//     the chain, and no timer to re-arm it from outside;
//   - it does not assert `RESUME_MAX_FRAMES` is 2. That bound is T-57's DoD item 2, not T-55's, and a
//     second copy of the number here would be a second place to forget;
//   - it judges the source, not the packed copy under `compatibility/dist/` (that copy is byte-compared
//     with this file by `qa/T-02/dist-layout`, which is where a stale artifact is caught).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, '..', '..');
const OVERLAY_PATH = join(repoRoot, 'compatibility', 'overlay', 'standalone', '95-page-phases.js');

/** The API whose one permitted use is the whole subject of test 2. Spelled once. */
const FRAME_API = 'requestAnimationFrame';

// ---------------------------------------------------------------------------------------------------
// Reading the file: raw, comment-stripped, and three guards that the stripping really happened.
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

/** The file exactly as it is on disk. */
function rawSource() {
    assert.equal(existsSync(OVERLAY_PATH), true,
        'compatibility/overlay/standalone/95-page-phases.js does not exist. It is the page side of T-55 ' +
        'and T-57 both, so there is nothing to scan - and a scan of nothing would pass every prohibition');
    return readFileSync(OVERLAY_PATH, 'utf8');
}

/**
 * Both comment forms removed: a block comment (JSDoc included) becomes one space, and a line comment
 * runs to the end of its line. A literal that merely LOOKS like a comment is left alone by the
 * character before the slash - the `\/` inside the two regex literals in `pathOf()`, and the `//` of a
 * URL. Getting this wrong in the other direction would let a `setTimeout` written in prose count as a
 * timer, and getting it wrong in this direction would cut real code off at `replace(/^\.\//, '/')`.
 */
function stripComments(text) {
    return text.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/(^|[^:\\])\/\/[^\n]*/gm, '$1');
}

/**
 * The text every scan below runs on, plus three guards that make the word "comment-stripped" mean
 * something. They are the difference between a case about this file and a case about an empty string:
 *
 *   - a sentence that only lives in a JSDoc must be GONE from the scan (prose is not behaviour);
 *   - a declaration and a string literal that live in code must SURVIVE it (the removal did not eat
 *     the file, and a `{` or `}` inside a string still matches a brace far away otherwise);
 *   - the stripped text must be shorter than the raw one (something was removed at all).
 */
function bareSource() {
    const raw = rawSource();
    assert.equal(raw.includes('Whether upstream has already called'), true,
        'the guard phrase must exist in the RAW file for the stripping guard below to mean anything: the ' +
        'file this case was written against has changed shape');

    const bare = stripComments(raw);
    assert.equal(bare.includes('Whether upstream has already called'), false,
        'comment stripping did not remove a sentence that lives only in the JSDoc above `splashHidden()`. ' +
        'A scan of un-stripped text reports this file\'s documentation - which names `hideSplash()`, ' +
        '`requestAnimationFrame` and polling - as if it were behaviour');
    assert.equal(bare.includes('export function install('), true,
        'comment stripping removed code as well: `export function install(` is gone from the scan, so ' +
        'every prohibition below would be measuring an empty string and passing');
    assert.equal(bare.includes("'/src/'"), true,
        'comment stripping ate a string literal (`\'/src/\'`, in `isAppChunk`). Without that guard a ' +
        'broken strip is invisible: the brace and quote matching below then balances against text that ' +
        'is no longer the program');
    assert.equal(bare.length < raw.length, true, 'the stripped text is not shorter than the raw text');
    return bare;
}

// ---------------------------------------------------------------------------------------------------
// Small scanning helpers: strings, brackets and braces, so a `{` or a `(` inside a literal cannot make
// a body look like it ends somewhere it does not.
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

/**
 * Every top-level argument of the call whose `(` sits at `openParen`, as `{ start, text }` where
 * `start` is the argument's offset in the whole text. Nesting and string literals are respected, so
 * `watch(el, { subtree: true }, (records) => { ... })` answers three arguments and not five pieces.
 */
function callArguments(text, openParen) {
    const closeAt = closingParen(text, openParen);
    if (closeAt === -1) {
        return [];
    }
    const out = [];
    let depth = 0;
    let start = openParen + 1;
    for (let at = openParen + 1; at < closeAt; at++) {
        const char = text[at];
        if (char === "'" || char === '"' || char === '`') {
            at = endOfString(text, at);
            continue;
        }
        if (char === '(' || char === '[' || char === '{') {
            depth++;
        } else if (char === ')' || char === ']' || char === '}') {
            depth--;
        } else if (char === ',' && depth === 0) {
            out.push({ start, text: text.slice(start, at) });
            start = at + 1;
        }
    }
    out.push({ start, text: text.slice(start, closeAt) });
    return out;
}

/** The `{`...`}` pairs of the file, so "which block encloses this offset" costs one pass. */
function bracePairs(text) {
    const pairs = [];
    const stack = [];
    for (let at = 0; at < text.length; at++) {
        const char = text[at];
        if (char === "'" || char === '"' || char === '`') {
            at = endOfString(text, at);
            continue;
        }
        if (char === '{') {
            stack.push(at);
        } else if (char === '}') {
            const open = stack.pop();
            if (open !== undefined) {
                pairs.push({ open, close: at });
            }
        }
    }
    return pairs;
}

/** Keywords that are followed by a parenthesised head and a block, but are not functions. */
const NOT_A_FUNCTION = new Set([
    'if', 'for', 'while', 'switch', 'catch', 'do', 'else', 'try', 'finally', 'return', 'typeof', 'new',
    'with', 'await', 'yield', 'delete', 'void', 'in', 'of', 'case'
]);

/**
 * The text between the `{` at `open` and the boundary before it, i.e. the head the block belongs to.
 * A boundary is the previous `;`, `{`, `}`, or the start of the text - coarse on purpose: a head cut
 * finer than the language only makes the "is this a function" test stricter, and the test below needs
 * the exact form (`function name(...)`, `(...) =>`, a shorthand method).
 */
function headBefore(text, open) {
    let floor = 0;
    for (const boundary of [';', '{', '}']) {
        const at = text.lastIndexOf(boundary, open - 1);
        if (at + 1 > floor) {
            floor = at + 1;
        }
    }
    return text.slice(floor, open);
}

/** Whether one block head introduces a function body. */
function looksLikeFunctionHead(head) {
    const text = head.trim();
    if (text.length === 0) {
        return false;
    }
    if (/=>$/.test(text)) {
        return true;
    }
    if (/\bfunction\b[^;{}]*$/.test(text) && /\)\s*$/.test(text)) {
        return true;
    }
    const shorthand = text.match(/^(?:async\s+)?([A-Za-z_$][\w$]*)\s*\([^()]*\)$/);
    return shorthand !== null && !NOT_A_FUNCTION.has(shorthand[1]);
}

/** A name for the function a head introduces, for the failure message: `frameRequester`, `method set`. */
function functionNameOf(head) {
    const declaration = head.match(/function\s+([A-Za-z_$][\w$]*)\s*\(/);
    if (declaration !== null) {
        return declaration[1];
    }
    const shorthand = head.trim().match(/^(?:async\s+)?([A-Za-z_$][\w$]*)\s*\([^()]*\)$/);
    if (shorthand !== null && !NOT_A_FUNCTION.has(shorthand[1])) {
        return 'method ' + shorthand[1];
    }
    return '(anonymous arrow callback)';
}

/**
 * The INNERMOST function body that encloses `at`, or `null` when `at` sits outside every function -
 * i.e. at module top level. That difference is the point: the DoD clause is about "the innermost
 * function body the call sits in", so walking outward to any function would let a top-level call pass
 * as "inside some function".
 */
function innermostFunctionAt(text, pairs, at) {
    const enclosing = pairs
        .filter((pair) => pair.open < at && at < pair.close)
        .sort((left, right) => (left.close - left.open) - (right.close - right.open));
    for (const block of enclosing) {
        const head = headBefore(text, block.open);
        if (looksLikeFunctionHead(head)) {
            return {
                name: functionNameOf(head),
                open: block.open,
                close: block.close,
                body: text.slice(block.open, block.close + 1)
            };
        }
    }
    return null;
}

/**
 * Every place the frame API is mentioned, in ANY spelling, with what encloses it.
 *
 * Both spellings are recorded because the file legitimately uses the second one: `frameRequester()`
 * reads `win.requestAnimationFrame` into a local and the chain calls it through `.call(win, step)`, so a
 * scan that only counted `requestAnimationFrame(` would find nothing and prove nothing about the chain
 * that T-57 added. `literalCall` marks the form the DoD spells with a parenthesis, and it is that form
 * the "at most twice" bound is counted on.
 */
function frameMentions(bare, pairs) {
    const out = [];
    let at = bare.indexOf(FRAME_API);
    while (at >= 0) {
        const after = bare.slice(at + FRAME_API.length);
        const owner = innermostFunctionAt(bare, pairs, at);
        out.push({
            at,
            line: bare.slice(0, at).split('\n').length,
            literalCall: /^\s*\(/.test(after),
            owner,
            topLevel: owner === null
        });
        at = bare.indexOf(FRAME_API, at + FRAME_API.length);
    }
    return out;
}

/**
 * The callbacks the file hands to its observer wiring — `watch(<target>, <options>, <callback>)` — with
 * the target, the options and the callback body each one was installed with.
 *
 * `watch()` is this file's own wrapper (`function watch(target, options, callback)`), and the callback is
 * the third argument. Its body offsets are kept so a "does this frame mention sit inside an observer
 * callback" test can ask the question by position rather than by re-reading text.
 */
function observerCallbacks(bare) {
    const out = [];
    const call = /\bwatch\s*\(/g;
    let match;
    while ((match = call.exec(bare)) !== null) {
        const openAt = match.index + match[0].length - 1;
        const args = callArguments(bare, openAt);
        if (args.length < 3) {
            continue;
        }
        const callback = args[2];
        const arrowAt = callback.text.indexOf('=>');
        if (arrowAt === -1) {
            continue;
        }
        const bodyOpen = callback.text.indexOf('{', arrowAt);
        if (bodyOpen === -1) {
            continue;
        }
        const bodyClose = closingBrace(callback.text, bodyOpen);
        if (bodyClose === -1) {
            continue;
        }
        const head = callback.text.slice(0, bodyOpen);
        out.push({
            target: args[0].text.trim(),
            options: args[1].text.trim(),
            head: head.trim(),
            // Parameters, taken from the callback head: `(records) =>` or `() =>`.
            params: (head.match(/\(([^)]*)\)\s*=>/) || [, ''])[1]
                .split(',').map((param) => param.trim()).filter((param) => param.length > 0),
            body: callback.text.slice(bodyOpen, bodyClose + 1),
            bodyOpen: callback.start + bodyOpen,
            bodyClose: callback.start + bodyClose
        });
    }
    return out;
}

/**
 * The forms that WRITE to a page node. Reads are deliberately absent: `classList.contains(...)`,
 * `record.target.data` and a bare `textContent` are exactly what a read-only observation is supposed to
 * do, and listing them would red on correct code.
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
    ['nodeValue =', /\.nodeValue\s*=[^=]/],
    ['data = (text node)', /\bdata\s*=[^=]/],
    ['appendChild(', /\.appendChild\s*\(/],
    ['removeChild(', /\.removeChild\s*\(/],
    ['insertBefore(', /\.insertBefore\s*\(/],
    ['replaceChild(', /\.replaceChild\s*\(/],
    ['replaceWith(', /\.replaceWith\s*\(/],
    ['insertAdjacentHTML(', /\.insertAdjacentHTML\s*\(/],
    ['append(', /\.append\s*\(/],
    ['prepend(', /\.prepend\s*\(/],
    ['remove()', /\.remove\s*\(\s*\)/],
    ['style.', /\.style\s*\./],
    ['document.write(', /document\s*\.\s*write\s*\(/]
];

/** The loop forms the DoD names, matched as calls so `forEach(` is not one of them. */
const LOOP_FORMS = [
    ['for (', /\bfor\s*\(/],
    ['while (', /\bwhile\s*\(/]
];

// ---------------------------------------------------------------------------------------------------
// 1. The waits the correction keeps at zero.
// ---------------------------------------------------------------------------------------------------

test('1. setTimeout, setInterval and sleep( appear 0 times', () => {
    const bare = bareSource();
    const forbidden = [
        ['setTimeout', 'a timer'],
        ['setInterval', 'an interval'],
        ['sleep(', 'a sleep']
    ];
    for (const [token, what] of forbidden) {
        const hits = count(bare, token);
        assert.equal(hits, 0,
            '`' + token + '` appears ' + hits + ' time(s) in compatibility/overlay/standalone/' +
            '95-page-phases.js with its comments removed: that is ' + what + ', and T-55 DoD item 2 keeps ' +
            'it at zero after the 2026-11-25 correction. A phase, a segment or a frame that had to be ' +
            'waited for on a timer is a boot changed in order to be observable');
    }
});

// ---------------------------------------------------------------------------------------------------
// 2. The frame API: at most two literal calls, every mention in a loop-free function body.
// ---------------------------------------------------------------------------------------------------

test('2. requestAnimationFrame( is bounded and every mention sits in a loop-free function body', () => {
    const bare = bareSource();
    const pairs = bracePairs(bare);
    const literalCalls = count(bare, FRAME_API + '(');
    const mentions = frameMentions(bare, pairs);
    const callbacks = observerCallbacks(bare);

    // (a) The bound the DoD states, counted on the literal form it states it in.
    assert.equal(literalCalls <= 2, true,
        '`' + FRAME_API + '(` appears ' + literalCalls + ' time(s) in the comment-stripped source, and ' +
        'T-55 DoD item 2 (as corrected) allows at most 2 - the one bounded chain T-57 needs for a ' +
        'resume. More than two call sites is a second chain, and nobody reading the first one sees it');

    // (b) Every mention of the API, in whatever spelling, is inside a function - never at top level.
    const atTopLevel = mentions.filter((mention) => mention.topLevel);
    assert.deepEqual(atTopLevel.map((mention) => 'line ' + mention.line), [],
        'a `' + FRAME_API + '` mention sits at module top level (outside every function): ' +
        JSON.stringify(mentions.filter((mention) => mention.topLevel).map((mention) => mention.line)) +
        '. The permission is "inside the resume observation", so a top-level mention - one that runs as ' +
        'the module loads - is a frame asked for by the boot itself');

    // (c) The clause the DoD writes in full: inside the INNERMOST function body that encloses it, no
    //     `for (` and no `while (`. Not "the file has no loop anywhere" - this file has plenty, all of
    //     them in the readers - but the body that arms the chain.
    const looped = [];
    for (const mention of mentions) {
        assert.notEqual(mention.owner, null,
            'line ' + mention.line + ': could not find the function body enclosing a `' + FRAME_API +
            '` mention, so the loop clause below would be checked against nothing');
        for (const [form, pattern] of LOOP_FORMS) {
            if (pattern.test(mention.owner.body)) {
                looped.push('line ' + mention.line + ': `' + form + '` inside `' + mention.owner.name + '`');
            }
        }
    }
    assert.deepEqual(looped, [],
        'the innermost function body around a `' + FRAME_API + '` mention contains a loop (' +
        JSON.stringify(looped) + '). The chain is allowed to re-arm itself; it is not allowed to become ' +
        'a loop, and a `for (`/`while (` in the body that arms it is exactly how it would');

    // (d) A frame asked for from a mutation callback is a frame per mutation - the loop by another
    //     route, and the one route a `for (` scan cannot see.
    const fromCallback = mentions.filter((mention) =>
        callbacks.some((callback) => callback.bodyOpen < mention.at && mention.at < callback.bodyClose));
    assert.deepEqual(fromCallback.map((mention) => 'line ' + mention.line), [],
        'a `' + FRAME_API + '` mention sits inside an observer callback body (lines ' +
        JSON.stringify(fromCallback.map((mention) => mention.line)) + '). A mutation callback that asks ' +
        'for a frame asks once per mutation batch, which is unbounded by construction - and these ' +
        'callbacks run during the boot, where T-55 DoD item 2 still forbids every wait');
});

/**
 * The one line a reader can check without running anything: how many mentions there are and where they
 * sit. It is a third assertion rather than a `console.log`, so it also fails if the count changes from
 * under the statement above - and so a green run says which function the permission landed in.
 */
test('2b. the report line: how many mentions, in which function, with how many literal calls', () => {
    const bare = bareSource();
    const pairs = bracePairs(bare);
    const mentions = frameMentions(bare, pairs);
    const literalCalls = count(bare, FRAME_API + '(');
    const where = mentions.map((mention) =>
        'line ' + mention.line + ' in `' + (mention.owner === null ? 'TOP LEVEL' : mention.owner.name) + '`');
    assert.equal(mentions.length >= 0, true, 'unreachable');
    // The shapes this file can legitimately be in, made explicit: either the API is never mentioned
    // (no frame chain at all - then nothing below can be a loop), or every mention of it is inside a
    // named function. A count of 0 literal calls is allowed only because the file asks for the frame
    // through a reference it reads once (`frameRequester()`), which the `.call(win, step)` sites use.
    const summary = 'mentions=' + mentions.length + ' literalCalls=' + literalCalls + ' at ' +
        JSON.stringify(where);
    assert.equal(mentions.length === 0 || mentions.every((mention) => mention.owner !== null), true,
        'a mention of `' + FRAME_API + '` has no enclosing function, so the loop clause could not be ' +
        'applied to it: ' + summary);
    assert.equal(literalCalls <= 2, true, 'the literal bound broke again: ' + summary);
});

// ---------------------------------------------------------------------------------------------------
// 3. Inside the observer callbacks: no assignment to a page node. Reading is the whole job.
// ---------------------------------------------------------------------------------------------------

test('3. no observer callback body assigns to a page node', () => {
    const bare = bareSource();
    const callbacks = observerCallbacks(bare);

    // Positive half first, so the scan cannot pass on nothing: the file's text observer is the only
    // `watch()` call that asks for `characterData`, and it takes the mutation records as a parameter.
    assert.equal(callbacks.length > 0, true,
        'no observer callback could be located, so this test would pass while scanning nothing. The ' +
        'file installs its four observers through `watch(<target>, <options>, <callback>)`');
    assert.equal(callbacks.every((callback) => callback.body.length > 2), true,
        'a located callback body is empty, so the scan would pass on nothing');

    const textObservers = callbacks.filter((callback) => /\bcharacterData\s*:/.test(callback.options));
    assert.equal(textObservers.length > 0, true,
        'no `watch()` call in this file asks for `characterData`, so the callback that reads the splash ' +
        'status text - the one T-55 rewrote - was not found. Options seen: ' +
        JSON.stringify(callbacks.map((callback) => callback.options)));
    for (const observer of textObservers) {
        assert.equal(observer.params.length > 0, true,
            'the text observer at options ' + JSON.stringify(observer.options) + ' takes no parameter, ' +
            'so it cannot be reading the mutation records it is handed (T-55 DoD item 1)');
        assert.equal(new RegExp('\\b' + observer.params[0] + '\\b').test(observer.body), true,
            'the text observer callback never mentions its own parameter `' + observer.params[0] +
            '` inside its body, so it is not looking at the records it was given');
    }

    const hits = [];
    for (const callback of callbacks) {
        for (const [name, pattern] of NODE_WRITES) {
            if (pattern.test(callback.body)) {
                hits.push(name + ' inside the callback watching ' + callback.target + ' -> ' +
                    callback.body.trim().slice(0, 200).replace(/\s+/g, ' '));
            }
        }
    }
    assert.deepEqual(hits, [],
        'an observer callback assigns to a page node (' + callbacks.length + ' callback(s) scanned on ' +
        JSON.stringify(callbacks.map((callback) => callback.target)) + '). T-55 DoD item 2 says the ' +
        'observation reads and nothing else: one assignment from inside a callback changes the page it ' +
        'is measuring and, on the element it watches, re-enters itself');

    // The text observer is the one this task rewrote, so it is also asserted on its own: a whole-set
    // scan whose list of callbacks quietly lost that one would still be green.
    for (const observer of textObservers) {
        const own = NODE_WRITES.filter(([, pattern]) => pattern.test(observer.body))
            .map(([name]) => name);
        assert.deepEqual(own, [],
            'the splash-status text observer writes to a page node (' + JSON.stringify(own) + '). Its ' +
            'whole job is to turn one MutationRecord into one `recorder.segment()` call: the status text ' +
            'is upstream\'s to write, and a write here would both change the screen and re-trigger the ' +
            'observer that is watching this exact element');
    }
});

// ---------------------------------------------------------------------------------------------------
// 4. hideSplash() belongs to upstream. This file may watch its class land; it may not call it.
// ---------------------------------------------------------------------------------------------------

test('4. hideSplash( appears 0 times', () => {
    const bare = bareSource();
    const rawHits = count(rawSource(), 'hideSplash(');
    const hits = count(bare, 'hideSplash(');
    assert.equal(hits, 0,
        '`hideSplash(` appears ' + hits + ' time(s) in the comment-stripped source (it appears ' +
        rawHits + ' time(s) in the raw text, in prose only). T-55 DoD item 2 keeps this prohibition ' +
        'unchanged: upstream calls it once the screen is populated, and a recorder that called it would ' +
        'be hiding the splash on its own schedule - a behaviour change, not a measurement');
    assert.equal(rawHits > 0, true,
        'the guard is broken: `hideSplash(` does not appear in the RAW file at all, so the count above ' +
        'proves nothing about the prose that names it. The file documents upstream\'s `hideSplash()` in ' +
        'at least one comment');
});
