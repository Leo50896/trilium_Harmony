// Unit case T-47 - the page half of chunked delivery (channel B's caller side).
//
// Boundary contract: `docs/design/api/web-network.md` (cited by rule name, never by document version):
// §4.2 (frame format), §4.3 (the page-side state machine), §4.4 (the page's two timers and its ceilings),
// §4.5 (the three-way dispatch), §4.6 (why the page parses and the host does not) and Rules 19-24.
//
// The files under measurement are two:
//
//   - `compatibility/overlay/standalone/31-deliver-chunks.js` - NEW. It owns the one page global
//     `window.__triliumHostDeliverChunk(id, seq, total, text)`, the per-id assembly slots and the two
//     timers. It does not deliver anything by itself: when an answer is complete it hands the head frame
//     and the joined body to the other file.
//   - `compatibility/overlay/standalone/30-bridge-http.js` - the settle path that file calls,
//     `settleChunked(id, headJson, bodyText)`. That file is T-09's and already owns `pending`,
//     `deliverHttp()` and the shared delivery point; T-47 adds three things to it and nothing else.
//
// Red first, per DoD item. The case below was written before either file could do what it asks; the
// first run failed with "the chunk assembler is missing: ...\31-deliver-chunks.js", and each later
// group of cases failed on the behaviour it names before the code that answers it existed. The failing
// output of every step is in the report, in the order it happened.
//
// What this file deliberately does NOT do: it never loads `entry/src/main/ets/**` (plain Node cannot),
// and it never asserts a number that belongs to the host half (`core/deliver-plan.ts`'s
// `MAX_CHUNK_CHARS`/`MAX_ANSWER_CHARS` are T-46's, and a fact about somebody else's file must not make
// this file red while that half is being written). The two sides are compared by the contract's own
// text and by `qa/T-46` (the host half's own case), not by importing each other.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, '..', '..');
const overlayDir = join(repoRoot, 'compatibility', 'overlay', 'standalone');
const chunksPath = join(overlayDir, '31-deliver-chunks.js');
const bridgePath = join(overlayDir, '30-bridge-http.js');

/** §4.4: `chars` may not exceed this; the host refuses a body above it without sending any frame. */
const MAX_ANSWER_CHARS = 128 * 1024 * 1024;

/** §4.1/Rules 24: the host cuts a body into pieces no bigger than this (one character more is legal
 *  when a cut would split a surrogate pair, so this file does not enforce it - it pins the number). */
const MAX_CHUNK_CHARS = 4 * 1024 * 1024;

/** §4.4: the two timers, in milliseconds. */
const CHUNK_GAP_MS = 30000;
const CHUNK_TOTAL_MS = 300000;

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

/**
 * The overlay module under test, loaded by path so a missing file fails the case that needs it.
 *
 * Loaded WITHOUT a query string on purpose: `31-deliver-chunks.js` imports `./30-bridge-http.js`, and a
 * numbered copy here would be a second module instance with a second `pending` map - the two halves
 * would then disagree about who is waiting, and every case below would fail for a reason that has
 * nothing to do with the behaviour it names.
 */
async function loadChunks() {
    assert.ok(existsSync(chunksPath), 'the chunk assembler is missing: ' + chunksPath);
    return await import(pathToFileURL(chunksPath).href);
}

/** The outbound HTTP glue: the settle path the assembler calls, and the object the request lives in. */
async function loadBridge() {
    assert.ok(existsSync(bridgePath), 'the outbound HTTP glue is missing: ' + bridgePath);
    return await import(pathToFileURL(bridgePath).href);
}

/**
 * A stand-in for the host's proxy object: it records the request and never answers by itself.
 *
 * That is the whole point - a frame is the only way an answer can arrive on this path, so a case that
 * forgets to inject one gets "not settled" instead of a lucky pass.
 */
function fakeHost() {
    const calls = [];
    return {
        calls,
        host: {
            httpRequest(requestId, requestJson) {
                calls.push({ id: requestId, text: requestJson });
                // What ArkWeb really returns for an async proxy method on this device: a dispatch code.
                return 0;
            }
        }
    };
}

/**
 * Runs `run` with a page holding a fake native host, both overlay modules installed.
 *
 * The page object is a plain object rather than a stub class: the modules read `window` at call time
 * (the host is registered by the host, possibly after these scripts), so a case has to hold it up for
 * the whole scenario.
 */
async function withPage(run) {
    const { calls, host } = fakeHost();
    const page = { __triliumHost: host };
    globalThis.window = page;
    try {
        const bridge = await loadBridge();
        bridge.install();
        const chunks = await loadChunks();
        chunks.install();
        return await run({ page, calls, bridge, chunks });
    } finally {
        delete globalThis.window;
    }
}

/** One B1 request, the shape the engine hands the relay. */
function request(overrides = {}) {
    return {
        method: 'GET',
        url: 'https://notes.example.test/api/sync/changed',
        headers: { Cookie: 'trilium.sid=abc' },
        responseType: 'text',
        ...overrides
    };
}

/** The head frame's text, exactly as §4.2 spells it: `status`, `headers`, `chars`. */
function headFrameText(status, headers, chars) {
    return JSON.stringify({ status, headers, chars });
}

/** `body` cut into `count` pieces of equal size, ignoring surrogate pairs on purpose (see the DoD 5 case). */
function cut(body, count) {
    // An empty body still needs ONE frame: §4.1/§4.2 make a chunked answer at least two frames, so
    // "the body is empty" is a body frame that carries zero characters, not the absence of frames.
    if (body.length === 0) {
        return [''];
    }
    const size = Math.ceil(body.length / count);
    const out = [];
    for (let at = 0; at < body.length; at += size) {
        out.push(body.substring(at, at + size));
    }
    return out;
}

/**
 * Wait until `promise` settles, or one macrotask passes - whichever is first.
 *
 * Every case below reads this object instead of awaiting the promise directly. A case that EXPECTS a
 * settlement which never comes then fails with its own sentence, instead of hanging the whole suite,
 * which in a suite shared by a dozen tasks would look like somebody else's problem.
 */
async function outcome(promise) {
    const state = { settled: false, value: undefined, error: undefined };
    promise.then((value) => { state.settled = true; state.value = value; },
        (error) => { state.settled = true; state.error = error; });
    await new Promise((done) => setImmediate(done));
    return state;
}

/** Collects `console.info` lines while `run` runs - the page's log is part of several DoD items. */
async function captureLogs(run) {
    const lines = [];
    const info = console.info;
    console.info = (line) => lines.push(String(line));
    try {
        await run(lines);
    } finally {
        console.info = info;
    }
    return lines;
}

/**
 * The named failure `name`, in full: the contract's error names are literal strings that reach the
 * engine, so a case may not accept them by prefix of a longer word or let one become `E_INTERNAL`.
 */
function assertNamedFailure(error, name, what) {
    assert.ok(error instanceof Error, what + ': expected an Error, got ' + String(error));
    const message = error.message;
    assert.equal(message.substring(0, name.length), name,
        what + ': the name must be exactly "' + name + '", got: ' + message);
    assert.equal(message.charAt(name.length), ':',
        what + ': the name is followed by ": " in every contract line, got: ' + message);
    assert.equal(message.includes('E_INTERNAL'), false,
        what + ': the named failure was swallowed into E_INTERNAL (Rules 23), got: ' + message);
}

/** Comment text may name a global; a line of code may not (the same split `qa/T-09` uses). */
function stripComments(source) {
    return source
        .replace(/\/\*[\s\S]*?\*\//g, ' ')
        .replace(/(^|[^:\\])\/\/.*$/gm, '$1');
}

/** `window.__x = …`, `globalThis.__x = …`, `self["__x"] = …` - the shapes that CREATE a page global. */
function assignmentTo(name) {
    return new RegExp('(?:window|globalThis|self)\\s*(?:\\.\\s*' + name + '|\\[\\s*[\'"]' + name +
        '[\'"]\\s*\\])\\s*=(?!=)');
}

// ---------------------------------------------------------------------------
// DoD 1 - the shape of the new page global
// ---------------------------------------------------------------------------

test('DoD 1: 31-deliver-chunks.js is an ES module Node can import, and importing it creates no page global', async () => {
    assert.equal('window' in globalThis, false,
        'precondition: no window is up while the module is imported - otherwise this case cannot tell ' +
        'an import-time touch of `window` from an ordinary read');
    const chunks = await loadChunks();
    assert.equal(typeof chunks.install, 'function', 'the assembler must export install()');
    assert.equal(typeof chunks.deliverChunk, 'function',
        'and the function it publishes on the page, so the page global and the module agree');
    assert.equal('__triliumHostDeliverChunk' in globalThis, false,
        'importing the module must not create a page global: install() is what does that, and only when ' +
        'there is a window (the same discipline as 30-bridge-http.js and 85-download-status.js)');
});

test('DoD 1: install() creates __triliumHostDeliverChunk once and leaves __triliumHostDeliver alone', async () => {
    await withPage(async ({ page, chunks }) => {
        const created = page.__triliumHostDeliverChunk;
        assert.equal(typeof created, 'function',
            'the host calls window.__triliumHostDeliverChunk(id, seq, total, text): this file must ' +
            'create it (§B0.2)');

        // A second install (a module reload, or a later script calling install()) must not replace it:
        // the host may be in the middle of a 26-frame answer, and a replaced entry would strand it.
        chunks.install();
        assert.equal(page.__triliumHostDeliverChunk, created,
            'the chunk entry must stay the same function: nobody may reassign it wholesale, this file ' +
            'included (Rules 19)');

        // And it is not a second delivery point: the single-answer entry keeps its own owner.
        assert.equal(typeof page.__triliumHostDeliver, 'function',
            'the single-answer delivery point must still be there: this file does not replace it');
        assert.equal(page.__triliumHostDeliver, (await loadBridge()).deliver,
            'window.__triliumHostDeliver must still be 30-bridge-http.js\'s own function (§B0.2: this ' +
            'file does not replace it)');
    });
});

test('DoD 1: an id of another channel (kit- / download-) is one log line and a discard', async () => {
    await withPage(async ({ page, chunks }) => {
        const lines = await captureLogs(async () => {
            page.__triliumHostDeliverChunk('kit-1234', 0, 2, headFrameText(200, {}, 0));
            page.__triliumHostDeliverChunk('download-9876', 0, 2, headFrameText(200, {}, 0));
            page.__triliumHostDeliverChunk('nobody-1', 1, 2, 'x');
        });
        assert.equal(lines.length >= 2, true,
            'a frame for an id this file does not serve must be named in the log, not swallowed: ' +
            JSON.stringify(lines));
        const opened = chunks.openSlotIds();
        for (const foreign of ['kit-1234', 'download-9876', 'nobody-1']) {
            assert.equal(opened.includes(foreign), false,
                'a frame for ' + foreign + ' must not open a slot: this is not a second delivery point ' +
                '(Rules 19)');
        }
    });
});

test('DoD 1: the source creates the global once, inside install(), and never touches the other entry', () => {
    const source = readFileSync(chunksPath, 'utf8');
    const code = stripComments(source);

    const assignments = [...code.matchAll(new RegExp(assignmentTo('__triliumHostDeliverChunk').source, 'g'))];
    assert.equal(assignments.length, 1,
        '31-deliver-chunks.js assigns window.__triliumHostDeliverChunk ' + assignments.length + ' time(s); ' +
        'Rules 19 allows exactly one, and it must be the guarded creation inside install()');

    const installAt = code.indexOf('export function install');
    assert.notEqual(installAt, -1, 'the file must export install()');
    assert.equal(assignments[0].index > installAt, true,
        'the global is created outside install(); at module evaluation time `<head>` has no page yet ' +
        '(the same reason 30-bridge-http.js keeps its globals inside install())');

    assert.equal(assignmentTo('__triliumHostDeliver').test(code), false,
        '31-deliver-chunks.js assigns window.__triliumHostDeliver. That entry belongs to T-09\'s file and ' +
        'the single-answer path still goes through it (§B0.2, Rules 19)');

    // The negative half in the shape `qa/T-09` uses for the other file: of the `__triliumHost*` names,
    // this file may mention only the one it creates.
    for (const match of code.matchAll(/\b__triliumHost\w*/g)) {
        assert.ok(['__triliumHost', '__triliumHostDeliverChunk'].includes(match[0]),
            '31-deliver-chunks.js mentions ' + match[0] + ' in code, which is not a name B0.2 gives it');
    }
});

// ---------------------------------------------------------------------------
// DoD 2 - order, out-of-order, duplicates, two answers in flight
// ---------------------------------------------------------------------------

test('DoD 2 (1): frames arriving in order resolve the request with the answer they spell', async () => {
    const original = { entities: [{ entityId: 'a', n: 1 }, { entityId: 'b', n: 2 }] };
    const body = JSON.stringify(original);
    const headers = { 'content-type': 'application/json', 'set-cookie': 'trilium.sid=abc' };
    const segments = cut(body, 2);

    const state = await withPage(async ({ page, calls, bridge }) => {
        const settled = bridge.http(request());
        const id = calls[0].id;
        assert.match(id, /^http-\d+$/, 'frames are addressed by the id the request was given: ' + id);

        page.__triliumHostDeliverChunk(id, 0, 3, headFrameText(200, headers, body.length));
        page.__triliumHostDeliverChunk(id, 1, 3, segments[0]);
        page.__triliumHostDeliverChunk(id, 2, 3, segments[1]);
        return { answer: await outcome(settled), id };
    });

    assert.equal(state.answer.settled, true,
        'the request must settle when the last body frame arrives; it is still waiting, so the answer ' +
        'never reached the engine');
    assert.equal(state.answer.error, undefined,
        'and it must settle as an answer, not a failure: ' + state.answer.error);
    assert.equal(state.answer.value.status, 200);
    assert.deepEqual(state.answer.value.headers, headers,
        'the head frame\'s headers are the answer\'s headers, unchanged (§4.2)');
    assert.deepEqual(state.answer.value.data, original,
        'the joined body parses into the object the server sent');
    assert.equal('body' in state.answer.value, false, 'a JSON body carries `data`, not `body` (§4.5)');

    const chunks = await loadChunks();
    assert.equal(chunks.openSlotIds().includes(state.id), false,
        'this answer\'s slot is gone once it is settled: a slot nobody deletes is a body held for the ' +
        'life of the page');
});

test('DoD 2 (2): the frames may arrive out of order and the answer is the same', async () => {
    const original = { rows: ['first', 'second', 'third', 'fourth'] };
    const body = JSON.stringify(original);
    const segments = cut(body, 4);           // five frames in all: the head plus four pieces

    const state = await withPage(async ({ page, calls, bridge }) => {
        const settled = bridge.http(request());
        const id = calls[0].id;
        const total = segments.length + 1;

        // The head opens the slot and must come first (§4.3: a body frame arriving before the head is
        // an illegal frame, and DoD 4 below measures that separately). The BODY frames are shuffled,
        // which is what "order is not promised" means here - the host injects in `seq` order (§4.4) and
        // the page may not depend on it (§4.3 "顺序").
        const order = [3, 1, 4, 2];
        page.__triliumHostDeliverChunk(id, 0, total, headFrameText(200, {}, body.length));
        for (const seq of order) {
            page.__triliumHostDeliverChunk(id, seq, total, segments[seq - 1]);
        }
        return await outcome(settled);
    });

    assert.equal(state.settled, true,
        'a complete set of frames must assemble whatever order it arrived in; the request is still waiting');
    assert.equal(state.error, undefined,
        'and it must not fail: an out-of-order arrival is normal delivery, not an illegal frame. Got: ' +
        (state.error === undefined ? '' : state.error.message));
    assert.deepEqual(state.value.data, original, 'the pieces go back together by `seq`, not by arrival');
});

test('DoD 2 (3): a repeated seq keeps the first frame, logs one line, and does not fail the answer', async () => {
    const original = { note: 'the first copy of a frame is the one that counts' };
    const body = JSON.stringify(original);
    const segments = cut(body, 2);

    const { state, lines } = await withPage(async ({ page, calls, bridge }) => {
        const settled = bridge.http(request());
        const id = calls[0].id;
        let logged = [];
        await captureLogs(async (captured) => {
            page.__triliumHostDeliverChunk(id, 0, 3, headFrameText(200, {}, body.length));
            page.__triliumHostDeliverChunk(id, 1, 3, segments[0]);
            // The same frame again, with different content: a repeated delivery is normal traffic, and
            // the copy that arrived first is the one that holds the answer's place.
            page.__triliumHostDeliverChunk(id, 1, 3, 'x'.repeat(segments[0].length));
            page.__triliumHostDeliverChunk(id, 2, 3, segments[1]);
            logged = captured.slice();
        });
        return { state: await outcome(settled), lines: logged };
    });

    assert.equal(state.settled, true, 'the answer must still complete - a duplicate is not a missing frame');
    assert.equal(state.error, undefined,
        'a duplicate must not be turned into a failure: "repeated" is not "wrong" (§4.3). Got: ' +
        (state.error === undefined ? '' : state.error.message));
    assert.deepEqual(state.value.data, original,
        'the first copy of the frame must be the one that is kept; the second one was dropped');

    const duplicateLines = lines.filter((line) => line.includes('duplicate frame'));
    assert.equal(duplicateLines.length, 1,
        'exactly one line for the one duplicate, in the shape §4.3 spells: ' + JSON.stringify(lines));
    assert.match(duplicateLines[0], /\[HOSTDELIVER\] duplicate frame id=\S+ seq=1\b/,
        'the line must name the id and the seq, so the log says which frame came twice: ' + duplicateLines[0]);
});

test('DoD 2 (4): two answers in flight at once assemble separately - the engine prefetches, so this is normal', async () => {
    // `packages/trilium-core/src/services/sync.ts` fetches the next chunk while the current one applies,
    // so two `http-…` answers really are in the air together (contract §Delivery). One slot for "the
    // answer being assembled" would mix them.
    const firstOriginal = { chunk: 'first', rows: [1, 2, 3] };
    const secondOriginal = { chunk: 'second', rows: [4, 5, 6] };
    const firstBody = JSON.stringify(firstOriginal);
    const secondBody = JSON.stringify(secondOriginal);
    const firstSegments = cut(firstBody, 2);
    const secondSegments = cut(secondBody, 2);

    const state = await withPage(async ({ page, calls, bridge }) => {
        const first = bridge.http(request());
        const second = bridge.http(request({ url: 'https://notes.example.test/api/sync/changed?page=2' }));
        const firstId = calls[0].id;
        const secondId = calls[1].id;
        assert.notEqual(firstId, secondId, 'two requests are two ids, and frames are addressed by id');

        page.__triliumHostDeliverChunk(firstId, 0, 3, headFrameText(200, {}, firstBody.length));
        page.__triliumHostDeliverChunk(secondId, 0, 3, headFrameText(201, {}, secondBody.length));
        page.__triliumHostDeliverChunk(firstId, 1, 3, firstSegments[0]);
        page.__triliumHostDeliverChunk(secondId, 1, 3, secondSegments[0]);
        page.__triliumHostDeliverChunk(firstId, 2, 3, firstSegments[1]);
        page.__triliumHostDeliverChunk(secondId, 2, 3, secondSegments[1]);
        return { first: await outcome(first), second: await outcome(second) };
    });

    assert.equal(state.first.settled, true, 'the first answer must settle');
    assert.equal(state.second.settled, true, 'the second answer must settle');
    assert.equal(state.first.error, undefined, 'and neither may fail: ' + state.first.error);
    assert.equal(state.second.error, undefined, 'and neither may fail: ' + state.second.error);
    assert.deepEqual(state.first.value.data, firstOriginal,
        'the first answer must carry only its own frames');
    assert.deepEqual(state.second.value.data, secondOriginal,
        'and the second answer its own - the state machine is per id, not "the one being assembled"');
    assert.equal(state.first.value.status, 200);
    assert.equal(state.second.value.status, 201,
        'each answer keeps its own head frame\'s status: two answers do not share a head');
});

// ---------------------------------------------------------------------------
// DoD 4 - the illegal frames, one name at a time (§4.3, §4.4; Rules 23)
// ---------------------------------------------------------------------------

/**
 * Runs one illegal-frame scenario and answers the failure the request got.
 *
 * Every case in this group uses it, so all three assertions a named failure needs are in one place:
 * the request is settled at all (a frame that is quietly ignored leaves the engine waiting for the
 * 300-second timer, which is a different bug), the settlement is a rejection, and its name is exact.
 */
async function failureOf(scenario, name, what) {
    const state = await withPage(async ({ page, calls, bridge }) => {
        const settled = bridge.http(request());
        const id = calls[0].id;
        scenario({ page, id });
        return await outcome(settled);
    });
    assert.equal(state.settled, true,
        what + ': the request must be settled by the named failure as soon as the frame is refused; it ' +
        'is still waiting, so the engine would sit there until the timeout');
    assertNamedFailure(state.error, name, what);
    return state.error;
}

test('DoD 4: a body frame before the head frame is E_CHUNK_BAD', async () => {
    await failureOf(({ page, id }) => {
        page.__triliumHostDeliverChunk(id, 1, 3, 'a body frame nobody asked for');
    }, 'E_CHUNK_BAD', 'a body frame with no head frame');
});

test('DoD 4: a second head frame for one answer is E_CHUNK_BAD', async () => {
    await failureOf(({ page, id }) => {
        page.__triliumHostDeliverChunk(id, 0, 3, headFrameText(200, {}, 6));
        page.__triliumHostDeliverChunk(id, 0, 3, headFrameText(200, {}, 6));
    }, 'E_CHUNK_BAD', 'a second head frame');
});

test('DoD 4: total below 2 is E_CHUNK_BAD - a "chunked" answer is never one frame', async () => {
    const error = await failureOf(({ page, id }) => {
        page.__triliumHostDeliverChunk(id, 0, 1, headFrameText(200, {}, 0));
    }, 'E_CHUNK_BAD', 'total = 1');
    assert.match(error.message, /total 1\b/,
        'the detail must say which total was refused (§4.4 spells it `total <n>`): ' + error.message);
});

test('DoD 4: total above 1024 is E_CHUNK_BAD - a bad host may not open a huge table', async () => {
    const error = await failureOf(({ page, id }) => {
        page.__triliumHostDeliverChunk(id, 0, 1025, headFrameText(200, {}, 0));
    }, 'E_CHUNK_BAD', 'total = 1025');
    assert.match(error.message, /total 1025\b/, 'the detail carries the refused total: ' + error.message);
});

test('DoD 4: a head frame that is not JSON is E_CHUNK_BAD', async () => {
    await failureOf(({ page, id }) => {
        page.__triliumHostDeliverChunk(id, 0, 3, 'not json at all');
    }, 'E_CHUNK_BAD', 'a head frame that is not JSON');
});

test('DoD 4: a complete set of frames whose lengths do not add up is E_CHUNK_BAD', async () => {
    // The construction matters: every `seq` from 1 to total-1 IS here, so the frame count is complete
    // and the "all frames arrived" path is taken. What is wrong is the total length - one character
    // short. That is the only shape that proves this check catches something the frame count does not
    // (a missing frame is DoD 3's case, and a missing frame never reaches this path at all).
    const error = await failureOf(({ page, id }) => {
        page.__triliumHostDeliverChunk(id, 0, 3, headFrameText(200, {}, 6));
        page.__triliumHostDeliverChunk(id, 1, 3, 'abcd');
        page.__triliumHostDeliverChunk(id, 2, 3, 'e');
    }, 'E_CHUNK_BAD', 'six declared characters, five delivered');
    assert.match(error.message, /assembled 5 of 6\b/,
        'the detail must say what was assembled and what was promised (§4.4 `assembled <n> of <chars>`), ' +
        'because that is the only place the mismatch is visible: ' + error.message);
});

test('DoD 4: chars above 128 MiB is E_TOO_LARGE, not E_CHUNK_BAD', async () => {
    const error = await failureOf(({ page, id }) => {
        page.__triliumHostDeliverChunk(id, 0, 3, headFrameText(200, {}, MAX_ANSWER_CHARS + 1));
    }, 'E_TOO_LARGE', 'a head frame declaring more than 128 MiB');
    assert.equal(error.message.includes(String(MAX_ANSWER_CHARS + 1)), true,
        'the refusal carries the number it saw (B3: `E_TOO_LARGE` is always refused by size): ' +
        error.message);
});

test('DoD 4: a seq outside 1..total-1 is E_CHUNK_BAD, and no `undefined` is spliced into the body', async () => {
    // The construction that makes "count the frames" insufficient: two body frames arrive for a 3-frame
    // answer, so "every frame is in" is true by COUNT - but one of them is seq 9, which the join never
    // reads (`pieces.get(seq)` for seq 1..total-1), and seq 2 is missing. Without the range check the
    // assembled text is `"ab" + undefined` - eleven characters, exactly the `chars` this head claims - so
    // the request would RESOLVE with `abundefined` in the body instead of failing.
    const state = await withPage(async ({ page, calls, bridge, chunks }) => {
        const settled = bridge.http(request({ responseType: 'arraybuffer' }));
        const id = calls[0].id;
        page.__triliumHostDeliverChunk(id, 0, 3, headFrameText(200, {}, 11));
        page.__triliumHostDeliverChunk(id, 1, 3, 'ab');
        page.__triliumHostDeliverChunk(id, 9, 3, 'zz');
        return { answer: await outcome(settled), chunks, id };
    });

    assert.equal(state.answer.settled, true,
        'an out-of-range frame must settle the request at once: it is an illegal frame, not something to ' +
        'sit on until the 300-second timer');
    assert.equal(state.answer.value, undefined,
        'a frame number outside 1..total-1 must not produce an answer at all - its text is not part of ' +
        'this body, and the missing place would be read as `undefined`: ' +
        JSON.stringify(state.answer.value));
    assertNamedFailure(state.answer.error, 'E_CHUNK_BAD', 'an out-of-range seq');
    assert.match(state.answer.error.message, /seq 9\b/,
        'the detail must name the seq that was refused: ' + state.answer.error.message);
    assert.equal(state.chunks.openSlotIds().includes(state.id), false,
        'and the slot goes with it: the frames already held belong to an answer nobody can finish');
});

test('DoD 4: a seq below 1, or a seq that is not an integer, is E_CHUNK_BAD too', async () => {
    const below = await failureOf(({ page, id }) => {
        page.__triliumHostDeliverChunk(id, 0, 3, headFrameText(200, {}, 6));
        page.__triliumHostDeliverChunk(id, -1, 3, 'abcdef');
    }, 'E_CHUNK_BAD', 'seq = -1');
    assert.match(below.message, /seq -1\b/, 'the detail names the refused seq: ' + below.message);

    const fractional = await failureOf(({ page, id }) => {
        page.__triliumHostDeliverChunk(id, 0, 3, headFrameText(200, {}, 6));
        page.__triliumHostDeliverChunk(id, 1.5, 3, 'abcdef');
    }, 'E_CHUNK_BAD', 'seq = 1.5');
    assert.match(fractional.message, /seq 1\.5\b/, 'the detail names the refused seq: ' + fractional.message);
});

test('DoD 4: exactly 128 MiB is legal - the ceiling refuses above it, not at it', async () => {
    // A boundary case has to be decided by the code under test: the head is accepted (it is exactly the
    // ceiling), and the failure that follows is about the LENGTH of what arrived, not about its size.
    const state = await withPage(async ({ page, calls, bridge }) => {
        const settled = bridge.http(request());
        const id = calls[0].id;
        page.__triliumHostDeliverChunk(id, 0, 2, headFrameText(200, {}, MAX_ANSWER_CHARS));
        page.__triliumHostDeliverChunk(id, 1, 2, '');
        return await outcome(settled);
    });
    assert.equal(state.settled, true, 'the head at exactly the ceiling must be accepted and assembled');
    assertNamedFailure(state.error, 'E_CHUNK_BAD', 'a head at exactly 128 MiB');
    assert.equal(state.error.message.includes('E_TOO_LARGE'), false,
        'a body of exactly ' + MAX_ANSWER_CHARS + ' characters is inside the ceiling; only a body ABOVE ' +
        'it is E_TOO_LARGE: ' + state.error.message);
});

test('DoD 4: this half speaks only its three names - E_INTERNAL appears nowhere', () => {
    const code = stripComments(readFileSync(chunksPath, 'utf8'));
    assert.equal(/E_INTERNAL/.test(code), false,
        '31-deliver-chunks.js mentions E_INTERNAL in code. Rules 23: a chunked answer that failed must ' +
        'reach the user as "the chunked answer did not finish", never as "an internal error"');
    for (const name of ['E_CHUNK_BAD', 'E_CHUNK_INCOMPLETE', 'E_TOO_LARGE']) {
        assert.equal(code.includes(name), true,
            'the file must speak ' + name + ' by name: it is the string the engine shows the user');
    }
});

// ---------------------------------------------------------------------------
// DoD 5 - the text comes back character for character
// ---------------------------------------------------------------------------

test('DoD 5: quotes, backslashes, a newline, an emoji and a cut between surrogate halves all survive', async () => {
    // The body is a JSON text, so it can be both compared character by character AND parsed back into
    // the object it came from. `JSON.stringify` already puts raw `"` and `\` escapes in it; the real
    // newline and tab are inserted between tokens, which JSON allows, so the delivery path cannot
    // normalise them away. The emoji is left in the text as two surrogate halves.
    const original = {
        quote: 'he said "hi"',
        backslash: 'C:\\notes\\a.txt',
        newline: 'line\nbreak',
        emoji: '😀'
    };
    const body = JSON.stringify(original).replace('"backslash"', '\n\t"backslash"');
    assert.equal(body.includes('"'), true, 'precondition: the fixture carries a quote');
    assert.equal(body.includes('\\'), true, 'precondition: the fixture carries a backslash');
    assert.equal(body.includes('\n'), true, 'precondition: the fixture carries a real newline');
    assert.equal(body.includes('😀'), true, 'precondition: the fixture carries an emoji');

    // The cut that splits the emoji: one character before the low surrogate, so the first frame ENDS on
    // a lone high surrogate. That is the shape §4.2 asks the HOST not to produce; the page must still
    // rejoin it, because a page that "repairs" a lone surrogate turns one emoji into two.
    const emojiAt = body.indexOf('😀');
    const cutAt = emojiAt + 1;
    const firstSegment = body.substring(0, cutAt);
    const secondSegment = body.substring(cutAt);
    const high = firstSegment.charCodeAt(firstSegment.length - 1);
    assert.equal(high >= 0xd800 && high <= 0xdbff, true,
        'precondition: the first segment must end on a HIGH surrogate, got 0x' + high.toString(16));

    const state = await withPage(async ({ page, calls, bridge }) => {
        // `arraybuffer` is used on purpose: §4.5 keeps such a body in `body`, verbatim, so this case can
        // compare the assembled TEXT instead of the object it parses into.
        const settled = bridge.http(request({ responseType: 'arraybuffer' }));
        const id = calls[0].id;
        page.__triliumHostDeliverChunk(id, 0, 3, headFrameText(200, {}, body.length));
        page.__triliumHostDeliverChunk(id, 1, 3, firstSegment);
        page.__triliumHostDeliverChunk(id, 2, 3, secondSegment);
        return await outcome(settled);
    });

    assert.equal(state.settled, true, 'the answer must settle');
    assert.equal(state.error, undefined, 'and not fail: ' + state.error);
    const assembled = state.value.body;
    assert.equal(assembled === body, true,
        'the joined body must equal the original character for character; it does not, so a segment ' +
        'was rewritten somewhere on the way through');
    assert.equal(assembled.length, body.length, 'and its length must be the same (UTF-16 units)');
    assert.deepEqual(JSON.parse(assembled), original,
        'and parsing it back must give the original object - the proof that the escapes were not touched');
});

// ---------------------------------------------------------------------------
// DoD 3 - missing frames, and the two timers that end the wait (§4.4)
// ---------------------------------------------------------------------------

/**
 * A clock the case drives, injected into the module through `setClock()`.
 *
 * The two timers are 30 seconds and 300 seconds (§4.4). Waiting for either one for real would make this
 * file the slowest thing in the repository, so the module asks for its timers through one indirection
 * and a case hands it this instead: `advance()` moves time forward and fires what is due, in order.
 */
function fakeClock() {
    let current = 0;
    let nextHandle = 1;
    const timers = new Map();
    return {
        now: () => current,
        setTimeout(callback, ms) {
            const handle = nextHandle++;
            timers.set(handle, { due: current + Math.max(0, Number(ms) || 0), callback });
            return handle;
        },
        clearTimeout(handle) {
            timers.delete(handle);
        },
        /** Moves time forward by `ms`, running every timer that becomes due, earliest first. */
        advance(ms) {
            const target = current + ms;
            for (;;) {
                let due = null;
                for (const [handle, timer] of timers) {
                    if (timer.due > target) {
                        continue;
                    }
                    if (due === null || timer.due < due.timer.due) {
                        due = { handle, timer };
                    }
                }
                if (due === null) {
                    break;
                }
                timers.delete(due.handle);
                current = due.timer.due;
                due.timer.callback();
            }
            current = target;
        },
        pendingTimers: () => timers.size
    };
}

test('DoD 3 (1): 30 seconds with no new frame rejects E_CHUNK_INCOMPLETE with what has arrived', async () => {
    const body = 'abcdef';
    const segments = cut(body, 2);
    const clock = fakeClock();

    const { chunks, state, id } = await withPage(async ({ page, calls, bridge, chunks: loaded }) => {
        loaded.setClock(clock);
        try {
            const settled = bridge.http(request({ responseType: 'arraybuffer' }));
            const requestId = calls[0].id;
            page.__triliumHostDeliverChunk(requestId, 0, 3, headFrameText(200, {}, body.length));
            page.__triliumHostDeliverChunk(requestId, 1, 3, segments[0]);

            clock.advance(CHUNK_GAP_MS - 1);
            const early = await outcome(settled);
            assert.equal(early.settled, false,
                'one millisecond short of the gap is not a missing frame: the timer must not fire early');

            clock.advance(1);
            return { chunks: loaded, state: await outcome(settled), id: requestId };
        } finally {
            loaded.setClock(null);
        }
    });

    assert.equal(state.settled, true, 'the gap timer must end the wait, or the engine waits for ever');
    assertNamedFailure(state.error, 'E_CHUNK_INCOMPLETE', 'a 30-second gap');
    assert.match(state.error.message, /deliver 1\/3\b/,
        'the detail must say how much arrived and how much was promised (§4.4: `<arrived>/<total>`, ' +
        'where the arrived count is the body frames this side holds): ' + state.error.message);
    assert.equal(chunks.openSlotIds().includes(id), false,
        'the slot is deleted with the failure: the partly assembled body is thrown away, not kept for ' +
        'a request that is already settled');
});

test('DoD 3 (2): a frame every 20 seconds that never finishes hits the 300-second total timer', async () => {
    // The construction that tells the two timers apart: each frame re-arms the 30-second gap timer, so
    // "no new frame" never happens - only the whole-answer deadline can end this. An implementation with
    // the gap timer alone would wait here for ever; one with the total timer alone would give up at
    // 30 seconds in the case above (§4.4 says why both are needed).
    const body = 'x'.repeat(64);
    const segments = cut(body, 16);            // 17 frames in all: head + 16 pieces
    const total = segments.length + 1;
    const clock = fakeClock();

    const { state } = await withPage(async ({ page, calls, bridge, chunks: loaded }) => {
        loaded.setClock(clock);
        try {
            const settled = bridge.http(request({ responseType: 'arraybuffer' }));
            const id = calls[0].id;
            page.__triliumHostDeliverChunk(id, 0, total, headFrameText(200, {}, body.length));
            // Frames 1..15 arrive 20 seconds apart; frame 16 never does.
            for (let seq = 1; seq <= total - 2; seq++) {
                page.__triliumHostDeliverChunk(id, seq, total, segments[seq - 1]);
                const soFar = await outcome(settled);
                assert.equal(soFar.settled, false,
                    'the answer must still be waiting after frame ' + seq + ': a steady trickle of frames ' +
                    'is not a gap');
                clock.advance(20000);
            }
            assert.equal(clock.now(), CHUNK_TOTAL_MS,
                'precondition: the last frame landed at 280 s and this step ends exactly on the deadline');
            return { state: await outcome(settled) };
        } finally {
            loaded.setClock(null);
        }
    });

    assert.equal(state.settled, true,
        'the 300-second total timer must end an answer that keeps trickling but never finishes; the ' +
        'request is still waiting, so only the gap timer exists');
    assertNamedFailure(state.error, 'E_CHUNK_INCOMPLETE', 'a 300-second total');
    assert.match(state.error.message, /deliver 15\/17\b/,
        'the detail counts the body frames held against the promised total: ' + state.error.message);
});

test('DoD 3 (3): after a timeout the assembled text is dropped with the slot', async () => {
    const body = 'y'.repeat(32);
    const clock = fakeClock();

    const { chunks, state, id } = await withPage(async ({ page, calls, bridge, chunks: loaded }) => {
        loaded.setClock(clock);
        try {
            const settled = bridge.http(request({ responseType: 'arraybuffer' }));
            const requestId = calls[0].id;
            page.__triliumHostDeliverChunk(requestId, 0, 3, headFrameText(200, {}, body.length));
            page.__triliumHostDeliverChunk(requestId, 1, 3, body.substring(0, 16));
            clock.advance(CHUNK_TOTAL_MS);
            const failed = await outcome(settled);

            // A frame that arrives after the failure must not resurrect the answer: the id is gone from
            // this module's table, and the request was settled by the timeout above.
            page.__triliumHostDeliverChunk(requestId, 2, 3, body.substring(16));
            return { chunks: loaded, state: failed, id: requestId };
        } finally {
            loaded.setClock(null);
        }
    });

    assertNamedFailure(state.error, 'E_CHUNK_INCOMPLETE', 'a timeout');
    assert.equal(chunks.openSlotIds().includes(id), false,
        'no slot may survive the timeout: the 16 characters already held would be a body nobody reads, ' +
        'kept for the life of the page (§4.3 "并丢掉已拼的正文")');
});

// ---------------------------------------------------------------------------
// DoD 6 - the three-way dispatch, measured against the single route (§4.5)
// ---------------------------------------------------------------------------

/**
 * What the HOST makes of `body` - the single route's delivered answer text.
 *
 * Taken from `entry/src/main/ets/core/http-shape.ts`'s `toContractResponse()` (ADR 0008 §4): an
 * `arraybuffer` body keeps the base64 in `body`; text that trims to nothing stays in `body` as it is;
 * text that parses becomes `data`; anything else is the text. This is the other half of the comparison
 * below, so it is written out rather than assumed: "the same rule on both sides" is exactly what the
 * case has to be able to see.
 */
function hostAnswerText(responseType, status, headers, body) {
    if (responseType === 'arraybuffer') {
        return JSON.stringify({ status: status, headers: headers, body: body });
    }
    if (body.trim().length === 0) {
        return JSON.stringify({ status: status, headers: headers, body: body });
    }
    try {
        return JSON.stringify({ status: status, headers: headers, data: JSON.parse(body) });
    } catch (error) {
        return JSON.stringify({ status: status, headers: headers, body: body });
    }
}

/**
 * The same body through both routes: the single one (one answer text the host prepared) and the chunked
 * one (a head frame plus body frames). Both answers come back, so a case can compare them field by field.
 */
async function bothRoutes({ body, responseType = 'text', status = 200, headers = {} }) {
    const segments = cut(body, 2);
    return await withPage(async ({ page, calls, bridge }) => {
        const singleSettled = bridge.http(request({ responseType: responseType }));
        const singleId = calls[0].id;
        page.__triliumHostDeliver(singleId, hostAnswerText(responseType, status, headers, body));

        const chunkedSettled = bridge.http(request({ responseType: responseType }));
        const chunkedId = calls[1].id;
        const total = segments.length + 1;
        page.__triliumHostDeliverChunk(chunkedId, 0, total, headFrameText(status, headers, body.length));
        segments.forEach((segment, index) => {
            page.__triliumHostDeliverChunk(chunkedId, index + 1, total, segment);
        });

        return { single: await outcome(singleSettled), chunked: await outcome(chunkedSettled) };
    });
}

test('DoD 6 (1): a JSON body - `data` on both routes, same keys, and no `body` beside it', async () => {
    const original = { auth: { ok: true }, token: 't', list: [1, 2, 3] };
    const body = JSON.stringify(original);
    const headers = { 'content-type': 'application/json' };
    const state = await bothRoutes({ body: body, headers: headers });

    assert.equal(state.single.settled, true, 'precondition: the single route answers');
    assert.equal(state.chunked.settled, true, 'the chunked route must answer too: ' + state.chunked.error);
    assert.equal(typeof state.chunked.value.data, 'object',
        'a JSON body becomes `data`, and `data` is the parsed object (B2 / §4.5)');
    assert.deepEqual(state.chunked.value.data, original, 'with the fields the body spelled');
    assert.equal('body' in state.chunked.value, false, '`data` and `body` are alternatives, never both');
    assert.deepEqual(state.chunked.value, state.single.value,
        'the two routes must produce the same answer object, field for field - this is the assertion ' +
        'that says the dispatch rule exists only once');
});

test('DoD 6 (2): an arraybuffer body stays in `body`, verbatim, and is never parsed into `data`', async () => {
    // The base64 the platform hands back for a binary attachment, at a size and shape a real one has.
    const base64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg';
    const state = await bothRoutes({ body: base64, responseType: 'arraybuffer' });

    assert.equal(state.chunked.settled, true, 'the chunked route must answer: ' + state.chunked.error);
    assert.equal(state.chunked.value.body, base64,
        'the body must come out exactly as it went in: this side neither decodes it nor "fixes" its ' +
        'padding (§4.5 rule 1)');
    assert.equal('data' in state.chunked.value, false,
        'a binary body is not JSON and may not be parsed into `data`');
    assert.deepEqual(state.chunked.value, state.single.value,
        'and the answer must match the single route\'s, which puts the same base64 in `body`');

    // The half that makes the rule *necessary* rather than merely observed: a body that happens to parse
    // as JSON must still stay in `body` when the request asked for `arraybuffer`, because `arraybuffer`
    // is decided FIRST. (Real base64 never looks like this; the page is not the one decoding it, so the
    // rule - not the payload - is what decides.)
    const jsonish = '{"bytes":"AAEC"}';
    const binary = await bothRoutes({ body: jsonish, responseType: 'arraybuffer' });
    assert.equal(binary.chunked.value.body, jsonish,
        'under `arraybuffer` a JSON-looking body belongs in `body`, verbatim');
    assert.equal('data' in binary.chunked.value, false,
        'and it must not be parsed into `data`: the dispatch is decided by `responseType` first');
    assert.deepEqual(binary.chunked.value, binary.single.value,
        'and the single route agrees, because the host applies the same order');
});

test('DoD 6 (3): an empty body is `body: ""`; a body of whitespace is `body`, verbatim, not ""', async () => {
    const state = await bothRoutes({ body: '' });
    assert.equal(state.chunked.settled, true, 'the chunked route must answer: ' + state.chunked.error);
    assert.equal(state.chunked.value.body, '',
        'a body of length 0 is `body: ""` (§4.5 rule 2). What is NOT in that rule is a body that merely ' +
        'trims to nothing');
    assert.equal('data' in state.chunked.value, false, 'and it is not parsed into `data`');
    assert.deepEqual(state.chunked.value, state.single.value, 'the two routes agree, field for field');

    // The one cell where the two routes used to give two different answers (contract v12). `body` in this
    // contract means the RAW text: a body that only holds whitespace fails `JSON.parse` and travels
    // verbatim, exactly as the host's `toContractResponse()` does with `body: text` (§B2 "只有空白字符的
    // 正文"). A side that trims makes the same body settle differently depending on which route carried
    // it, and no side may normalise a body (Rules 22, §B2 "不许再反过来对齐").
    const blanks = '  \n\t ';
    const whitespace = await bothRoutes({ body: blanks });
    assert.equal(whitespace.chunked.settled, true,
        'the chunked route must answer a whitespace body: ' + whitespace.chunked.error);
    assert.equal(whitespace.chunked.value.body, blanks,
        'a whitespace-only body is `body` character for character - it is not "empty", and the page may ' +
        'not trim it into "": ' + JSON.stringify(whitespace.chunked.value.body));
    assert.equal('data' in whitespace.chunked.value, false,
        'and it is still not JSON, so it stays out of `data`');
    assert.deepEqual(whitespace.chunked.value, whitespace.single.value,
        'nor may the two routes disagree about it: this is the one cell where a trim on either side ' +
        'turns one body into two answers');
});

test('DoD 6 (4): a non-JSON body is `body` as it arrived', async () => {
    const body = 'plain text, not json: {broken';
    const state = await bothRoutes({ body: body });

    assert.equal(state.chunked.settled, true, 'the chunked route must answer: ' + state.chunked.error);
    assert.equal(state.chunked.value.body, body, 'the text arrives unchanged, in `body`');
    assert.equal('data' in state.chunked.value, false,
        'a body that does not parse is not `data` - and the failure to parse is not an error either');
    assert.deepEqual(state.chunked.value, state.single.value,
        'the two routes agree, field for field, on the unparsed text');
});

test('DoD 6: the dispatch rule is one piece of code, not two copies', () => {
    // §4.6's trade is that this rule now exists on both sides of the boundary (host and page) - but not
    // twice inside one side. The chunked route calls into the same answer-building place the single one
    // uses, so a change to "empty is `body: ""`" cannot be made on one path only.
    const code = stripComments(readFileSync(bridgePath, 'utf8'));
    const dispatchSites = [...code.matchAll(/\bdata:\s*JSON\.parse\(/g)];
    assert.equal(dispatchSites.length, 1,
        '30-bridge-http.js builds a parsed `data` in ' + dispatchSites.length + ' place(s). The single ' +
        'route receives `data` already parsed from the host, so exactly one place here may parse a body: ' +
        'the chunked dispatch');
    assert.equal([...code.matchAll(/\.trim\(\)/g)].length, 0,
        '30-bridge-http.js trims a body. §4.5 rule 2 (v12) and §B2\'s "只有空白字符的正文" both say `body` ' +
        'is the raw text: a trim on either side makes the same body settle differently depending on which ' +
        'route carried it, and §B2 says no side may normalise one');
    assert.equal([...code.matchAll(/body\.length === 0/g)].length, 1,
        'the empty-body rule must be the contract\'s: `length === 0`, decided in exactly one place');
});

// ---------------------------------------------------------------------------
// DoD 7 - the `set-cookie` line, once per answer, from one piece of code (§4.5, Rules 22)
// ---------------------------------------------------------------------------

test('DoD 7: a chunked answer logs the cookie ONCE for the whole answer, by length only', async () => {
    const body = JSON.stringify({ ok: true, rows: ['a', 'b', 'c'] });
    const headers = { 'set-cookie': 'trilium.sid=s3cr3t-value; Path=/; HttpOnly' };

    const lines = await withPage(async ({ page, calls, bridge }) => {
        return await captureLogs(async (captured) => {
            const settled = bridge.http(request());
            const id = calls[0].id;
            const segments = cut(body, 3);
            const total = segments.length + 1;
            page.__triliumHostDeliverChunk(id, 0, total, headFrameText(200, headers, body.length));
            segments.forEach((segment, index) => {
                page.__triliumHostDeliverChunk(id, index + 1, total, segment);
            });
            const state = await outcome(settled);
            assert.equal(state.settled, true, 'the answer must settle for the log to be worth reading');
            captured.push('--settled--');
        });
    });

    const cookieLines = lines.filter((line) => line.includes('[HTTP] set-cookie'));
    assert.equal(cookieLines.length, 1,
        'one line per settled answer - not one per frame, and not none. Got: ' + JSON.stringify(lines));
    assert.equal(cookieLines[0], '[HTTP] set-cookie seen chars=' + headers['set-cookie'].length,
        'the line carries the length and nothing else: a cookie value is a credential (Rules 18/22), and ' +
        'this line is the evidence M3 counts');
    assert.equal(lines.some((line) => line.includes('s3cr3t-value')), false,
        'the cookie VALUE must never reach the log: ' + JSON.stringify(lines));
});

test('DoD 7: an answer with no cookie says so, in the same words the single route uses', async () => {
    const body = JSON.stringify({ ok: true });
    const lines = await withPage(async ({ page, calls, bridge }) => {
        return await captureLogs(async (captured) => {
            const chunked = bridge.http(request());
            const chunkedId = calls[0].id;
            page.__triliumHostDeliverChunk(chunkedId, 0, 2, headFrameText(200, {}, body.length));
            page.__triliumHostDeliverChunk(chunkedId, 1, 2, body);
            await outcome(chunked);

            const single = bridge.http(request());
            page.__triliumHostDeliver(calls[1].id, JSON.stringify({ status: 200, headers: {}, data: { ok: true } }));
            await outcome(single);
            captured.push('--settled--');
        });
    });

    const noCookie = lines.filter((line) => line.includes('[HTTP] no set-cookie'));
    assert.equal(noCookie.length, 2,
        'the chunked route and the single route must both say it, in the same words: ' + JSON.stringify(lines));
});

test('DoD 7: both routes reach that line through one piece of code', () => {
    const source = readFileSync(bridgePath, 'utf8');
    const code = stripComments(source);

    assert.equal([...code.matchAll(/\[HTTP\] set-cookie seen chars=/g)].length, 1,
        'the cookie line is written in more than one place: the single route and the chunked route must ' +
        'share one, or the evidence can say "no cookie" and "cookie seen" for the same answer');
    assert.equal([...code.matchAll(/\[HTTP\] no set-cookie/g)].length, 1,
        'and so must the empty half of it');

    // `settleAnswer(` appears once as its declaration and once per route. Three is the whole count; a
    // second logging site beside one of those calls is what this number catches.
    assert.equal([...code.matchAll(/settleAnswer\s*\(/g)].length, 3,
        'expected one shared settle function and exactly one call from each route (single and chunked)');
    const deliverHttpAt = code.indexOf('export function deliverHttp');
    const settleChunkedAt = code.indexOf('export function settleChunked');
    assert.notEqual(deliverHttpAt, -1, 'deliverHttp() must still exist - the single route is unchanged');
    assert.notEqual(settleChunkedAt, -1,
        'settleChunked() must exist: it is the one place the chunked route hands its answer over');
    const between = code.substring(deliverHttpAt, settleChunkedAt);
    assert.ok(between.includes('settleAnswer('),
        'deliverHttp() must call the shared settle function rather than logging and resolving itself');
});

// ---------------------------------------------------------------------------
// DoD 8 - a small answer does not move to the new route
// ---------------------------------------------------------------------------

test('DoD 8: a body well under 4 MiB still arrives through the single route, one delivery and no frames', async () => {
    // The page never chooses the route: §4.1 gives that decision to the host, and a page that ALSO had
    // an opinion about size would be a second place for the two to disagree. What this case holds is the
    // page-side half of "nothing small moved": one `__triliumHostDeliver` settles the answer, the chunk
    // entry stays out of it, and the answer keeps the shape it always had.
    const original = { changed: [], lastEntityChangeId: 42, note: 'small' };
    const body = JSON.stringify(original);
    assert.equal(body.length < MAX_CHUNK_CHARS, true, 'precondition: this body is far below one frame');

    const state = await withPage(async ({ page, calls, bridge, chunks }) => {
        const settled = bridge.http(request());
        const id = calls[0].id;
        const before = chunks.openSlotIds().includes(id);
        page.__triliumHostDeliver(id, hostAnswerText('text', 200, { 'content-type': 'application/json' }, body));
        const answer = await outcome(settled);
        return { answer, before, after: chunks.openSlotIds().includes(id), deliveries: calls.length };
    });

    assert.equal(state.answer.settled, true, 'the single route must still settle a small answer');
    assert.deepEqual(state.answer.value.data, original, 'with its `data` parsed by the host, as before');
    assert.equal(state.before, false, 'and no chunk slot is ever opened for it');
    assert.equal(state.after, false, 'not even after it settles');
    assert.equal(state.deliveries, 1,
        'one request, one delivery: the single route is one `__triliumHostDeliver` call and no frames ' +
        '(§4.1, and T-43\'s page-side assertions stay green)');
});
