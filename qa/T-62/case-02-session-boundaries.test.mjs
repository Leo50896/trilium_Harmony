// Task: T-62 (job `keep-alive`).
//
// Traceability: `docs/tasks/tasks.md` v1, T-62 **DoD item 1** - "the request loop is unit-testable
// as a pure module, and a case pins: two requests on one connection each get one answer in order,
// `Content-Length` delimits, the second request never starts before the first answer is written,
// `Connection: keep-alive` keeps the connection open, past the idle deadline it closes, and a
// client `Connection: close` closes it once answered" - together with the constraint paragraph of
// ADR 0001 (`docs/decisions/adr/0001-keep-alive.md`, "约束（必须不变）"): one answer at a time and
// nothing else about the response may move.
//
// What this case proves, in one line: a connection whose bytes are chopped into single characters,
// whose request body contains a blank line of its own, or which an HTTP/1.0 client asked to keep
// open, still hands out exactly one request per answer, byte for byte, in the order it arrived.
//
// Why a second case exists beside `case-01-http-session.test.mjs`, which already pins DoD 1 at a
// coarser grain. Each of the five assertions below walks around something case-01 leaves open, and
// the case comment says which; this is not a re-run of case-01 with other numbers:
//   1. case-01 cuts one head at ONE offset (20) and asks "is a head complete yet" on a FRESH
//      session per prefix, so the resumed scan never runs across many appends on one instance.
//      Assertion 1 feeds one character per `feed()` call, on one session, and counts hand-outs.
//   2. case-01's body is `HELLO`, five ASCII bytes with no line break, so no byte of it could be
//      mistaken for the next head. Assertion 2's body CONTAINS `\r\n\r\n` - the exact mis-framing
//      ADR 0001 names as this change's risk.
//   3. case-01 checks `keepAlive === false` for a chunked body but never asks whether the
//      connection is then really CLOSED. Assertion 3 answers it and asks.
//   4. case-01 checks `keepAlive === true` for an HTTP/1.0 opt-in but never answers it, so it does
//      not show the connection stays usable afterwards. Assertion 4 answers it and serves a
//      second request, in both spellings a client uses.
//   5. case-01 skips ONE body. Assertion 5 skips three requests' worth, two bodies multi-byte, so a
//      byte count that drifts by a single byte cannot hide behind a one-request-per-feed setup.
//
// Observed from the outside, the way case-01 observes it: bytes go in through `feed()`, requests
// come out of `next()`, and the only thing ever told back is "this answer is written, and this is
// whether the connection may stay open". No private field is read, so the case cannot agree with
// the implementation about a lie.
//
// What it cannot prove, said here instead of pretended:
//   - that a browser (or the ArkWeb WebView) reuses one connection. That is DoD 4's device evidence
//     (`docs/evidence/keep-alive/README.md` §4, the `conn=` counts): the connection pool belongs to
//     the WebView, not to this repository.
//   - that the host calls `answered()` only AFTER `sendBytes()` resolves. Here `answered()` is this
//     case's own call, so the ordering on a real socket is the host's - pinned only as source text
//     by case-01, and unreachable from a Node case (a gap line is reported for it).
//   - whether one write per answer really removes the ~41 ms Nagle/delayed-ACK stall the evidence
//     README §6 measures. That is a timing fact about a kernel and a peer, not about this loop.
//
// No device, no network, no file of the repository is read or written: the two limits come from
// `serve-plan.ts` (the contract's numbers) and are passed in, exactly as the host passes them.
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { HttpSession } from '../../entry/src/main/ets/core/http-session.ts';
import {
    CONNECTION_IDLE_TIMEOUT_MS,
    MAX_REQUEST_HEAD_BYTES,
} from '../../entry/src/main/ets/core/serve-plan.ts';

const HOST = 'Host: 127.0.0.1:19281\r\n';

/** A session built from the two contract limits, the way the host builds one. */
function sessionAt(now, overrides = {}) {
    return new HttpSession(now, {
        maxHeadBytes: overrides.maxHeadBytes ?? MAX_REQUEST_HEAD_BYTES,
        idleMs: overrides.idleMs ?? CONNECTION_IDLE_TIMEOUT_MS,
    });
}

/** One request head exactly as it arrives on the wire: request line, headers, blank line. */
function head(method, target, extra = '', version = 'HTTP/1.1') {
    return method + ' ' + target + ' ' + version + '\r\n' + HOST + extra + '\r\n';
}

/** The unit `Content-Length` counts in: the UTF-8 byte length of a JS string. */
function utf8Bytes(text) {
    return Buffer.byteLength(text, 'utf8');
}

// ---------------------------------------------------------------------------
// 1. Framing across chunks: the terminator may be split, and it may be split everywhere.
// ---------------------------------------------------------------------------

test('DoD 1: a head fed one character per chunk is handed out exactly once, on the character that completes it', () => {
    // Every boundary in this head is crossed: the `\r\n` of the request line, the header line, and
    // the `\r\n\r\n` that ends it. The scan resumes where it stopped, so a terminator split across
    // two chunks still has to be found - and a chunk that is not a head must never be answered.
    const now = 1000;
    const session = sessionAt(now);
    const first = head('GET', '/src/a.js');
    const second = head('GET', '/src/b.css');

    const handed = [];
    for (let i = 0; i < first.length; i++) {
        session.feed(first[i], now + i);
        const request = session.next(now + i);
        if (request !== null) {
            handed.push({ at: i, head: request.head, keepAlive: request.keepAlive });
        }
        if (i < first.length - 1) {
            assert.equal(request, null,
                'after character ' + i + ' of ' + first.length + ' the head is not complete, yet the loop answered a piece of it');
        }
    }
    assert.equal(handed.length, 1,
        'a head fed in single characters must be handed out exactly once, got ' + handed.length + ' hand-outs');
    assert.equal(handed[0].at, first.length - 1,
        'it must be handed out on the character that completes the blank line, not earlier and not later than that');
    assert.equal(handed[0].head, first, 'the reassembled head must be the one that was fed, byte for byte');
    assert.equal(handed[0].keepAlive, true, 'a plain HTTP/1.1 request may leave the connection open');
    assert.equal(session.served(), 1, 'exactly one request was served, got ' + session.served());

    session.answered(now + first.length, true);
    assert.equal(session.closed(), false,
        'answering one request must not close a connection that was not asked to close');

    // The same connection, one character per chunk again: framing cannot depend on the feed size.
    let secondOut = null;
    for (let i = 0; i < second.length; i++) {
        session.feed(second[i], now + 100 + i);
        const request = session.next(now + 100 + i);
        if (request !== null) {
            assert.equal(secondOut, null, 'the second request was handed out twice');
            secondOut = request;
        }
    }
    assert.notEqual(secondOut, null,
        'a connection that carried one request character by character carried no second one: reuse is not conditional on chunking');
    assert.equal(secondOut.head, second, 'and the second request is byte for byte the second one that was fed');
    assert.equal(session.served(), 2, 'two requests served on one connection, got ' + session.served());
});

// ---------------------------------------------------------------------------
// 2. `Content-Length` delimits - including a body that looks like the end of a head.
// ---------------------------------------------------------------------------

test('DoD 1: a blank line inside a Content-Length body is not the next head, and the next request still waits for the answer', () => {
    // ADR 0001's risk paragraph, made concrete: a body containing `\r\n\r\n` is, byte for byte, an
    // end-of-head. Only skipping the declared body first keeps the boundary where it belongs, and a
    // loop that got this wrong would serve the rest of the connection from the wrong offset.
    const now = 2000;
    const session = sessionAt(now);
    const body = 'alpha\r\n\r\nbeta\r\n';
    const first = head('POST', '/src/echo', 'Content-Length: ' + utf8Bytes(body) + '\r\n');
    const second = head('GET', '/src/second.css');

    session.feed(first + body + second, now);

    const out = session.next(now);
    assert.notEqual(out, null, 'the first head is complete and must be answered');
    assert.equal(out.head, first, 'the head handed out must stop at its own blank line, not run on into the body');
    assert.equal(out.keepAlive, true, 'this request said nothing about closing, so plain HTTP/1.1 keeps the connection');

    assert.equal(session.next(now), null,
        'request 2 was handed out while answer 1 was still in flight: two writes would interleave on one socket');
    assert.equal(session.served(), 1, 'nothing behind request 1 may be consumed before its answer is written');

    session.answered(now + 1, true);
    const nextRequest = session.next(now + 1);
    assert.notEqual(nextRequest, null,
        'the request behind a body was lost: the blank line inside the body was read as the next head');
    assert.equal(nextRequest.head, second, 'the second head must be the real second request, byte for byte');
    assert.equal(session.served(), 2, 'exactly two requests were served, got ' + session.served());

    session.answered(now + 2, true);
    assert.equal(session.next(now + 2), null, 'nothing else was on the wire, so nothing else may be handed out');
});

// ---------------------------------------------------------------------------
// 3. A body the loop cannot frame ends the connection - really ends it.
// ---------------------------------------------------------------------------

test('DoD 1: a chunked body closes the connection after the answer, not merely flags it non-reusable', () => {
    // `keepAlive: false` is an instruction to the host; `closed()` is the loop's own state. A host
    // told "do not reuse" that then keeps the session alive would answer a request whose start it
    // cannot find - so the two must agree, and this is the half case-01 does not ask.
    const now = 3000;
    const session = sessionAt(now);
    const chunked = head('POST', '/src/upload', 'Transfer-Encoding: chunked\r\n') + '4\r\nJUNK\r\n0\r\n\r\n';

    session.feed(chunked, now);
    const request = session.next(now);
    assert.notEqual(request, null, 'the request itself is answerable - only the framing of what follows cannot be known');
    assert.equal(request.keepAlive, false,
        'where the next request starts is unknown, so the connection must not be offered for reuse');

    session.answered(now + 1, false);
    assert.equal(session.closed(), true,
        'once that answer is written the connection must be closed, not left open with a flag nobody enforces');

    session.feed(head('GET', '/src/b.js'), now + 2);
    assert.equal(session.next(now + 2), null, 'a closed connection must serve nothing, even when more bytes arrive');
    assert.equal(session.served(), 1, 'one request was served on this connection, got ' + session.served());
});

// ---------------------------------------------------------------------------
// 4. HTTP/1.0 opts in - in both spellings - and the connection is then really reusable.
// ---------------------------------------------------------------------------

test('DoD 1: HTTP/1.0 that asks for keep-alive stays open in both spellings and serves a second request', () => {
    // On HTTP/1.0 persistence is opt-in, and a client may write the token capitalised or inside a
    // list. The value of the decision is not the flag but the next request: it is only worth keeping
    // a connection open if the loop can frame what comes next on it.
    const now = 4000;
    const spellings = [
        ['Connection: Keep-Alive\r\n', 'capitalised'],
        ['Connection: foo, keep-alive\r\n', 'second in a token list'],
    ];
    for (const [extra, why] of spellings) {
        const session = sessionAt(now);
        const first = head('GET', '/src/a.js', extra, 'HTTP/1.0');
        session.feed(first, now);
        const request = session.next(now);
        assert.notEqual(request, null, 'the HTTP/1.0 request (' + why + ') was never handed out');
        assert.equal(request.keepAlive, true,
            'HTTP/1.0 opted in with ' + why + ' (' + extra.trim() + '), so the connection may stay open');

        session.answered(now + 1, true);
        assert.equal(session.closed(), false,
            'answering keep-alive on an opted-in HTTP/1.0 connection must not close it (' + why + ')');

        const second = head('GET', '/src/b.css', extra, 'HTTP/1.0');
        session.feed(second, now + 2);
        const again = session.next(now + 2);
        assert.notEqual(again, null, 'the connection was kept open and then served nothing: ' + why);
        assert.equal(again.head, second, 'and the second request is byte for byte the second one fed: ' + why);
        assert.equal(session.served(), 2, 'two requests served with ' + why + ', got ' + session.served());
    }
});

// ---------------------------------------------------------------------------
// 5. Several bodies in one feed: the byte count must be exact, not approximately right.
// ---------------------------------------------------------------------------

test('DoD 1: three requests with bodies in one feed are each skipped by exact byte count, so no boundary drifts', () => {
    // One byte too many or too few in the skip moves every later request's start, and the drift
    // compounds: a one-request-per-feed case would still pass with a counter that is wrong by one.
    // Two bodies here are multi-byte, so a character count and a byte count disagree and only the
    // byte count keeps the boundaries.
    const now = 5000;
    const session = sessionAt(now);
    const bodies = ['\u00e9', '\u65e5\u672c\u8a9e']; // 2 bytes and 9 bytes, 1 and 3 characters
    const requests = [
        head('POST', '/src/one', 'Content-Length: ' + utf8Bytes(bodies[0]) + '\r\n'),
        head('POST', '/src/two', 'Content-Length: ' + utf8Bytes(bodies[1]) + '\r\n'),
        head('GET', '/src/three'),
    ];
    assert.notEqual(utf8Bytes(bodies[0]), bodies[0].length,
        'the first body must be multi-byte, otherwise a character count would pass this case too');
    assert.notEqual(utf8Bytes(bodies[1]), bodies[1].length,
        'the second body must be multi-byte, otherwise a character count would pass this case too');

    session.feed(requests[0] + bodies[0] + requests[1] + bodies[1] + requests[2], now);

    for (let i = 0; i < requests.length; i++) {
        const request = session.next(now + i * 2);
        assert.notEqual(request, null,
            'request ' + (i + 1) + ' of 3 was lost: the body in front of it was not skipped by its byte count');
        assert.equal(request.head, requests[i],
            'request ' + (i + 1) + ' of 3 must be byte for byte the one that was fed, so no boundary has drifted');
        assert.equal(request.keepAlive, true, 'request ' + (i + 1) + ' of 3 says nothing about closing');
        session.answered(now + i * 2 + 1, true);
    }

    assert.equal(session.next(now + 20), null, 'exactly three requests were on the wire, so a fourth may not exist');
    assert.equal(session.served(), 3, 'three requests served on one connection, got ' + session.served());
    assert.equal(session.closed(), false, 'and the connection is still usable after three answers');
});
