// Task: T-62 (job `keep-alive`) - the loopback HTTP server sent `Connection: close` on every
// answer and closed the socket, so the page opened a fresh TCP connection for almost every one of
// its 153 layout chunks: 276-334 ms for the batch, 1.9-2.2 ms per chunk, of which `[HTTP] start ->
// write` is only 0-1 ms (`qa/gaps.md` G66). ADR 0001 (`docs/decisions/adr/0001-keep-alive.md`)
// decides HTTP/1.1 persistent connections: one connection carries several requests, one at a time,
// delimited by `Content-Length`, closed after 10 s idle.
//
// Traceability: `docs/tasks/tasks.md` v1, T-62's DoD section:
//   1. the request loop is unit-testable as a pure module and this case pins: two requests on one
//      connection each get one answer in order, `Content-Length` delimits, the second request never
//      starts before the first answer is written, `Connection: keep-alive` keeps the connection,
//      the idle deadline closes it, and a client `Connection: close` closes it after the answer;
//   2. the server is wired to that loop.
//
// The loop is observed from OUTSIDE, the way T-60's scheduler case observes its queue: the case
// feeds bytes in and reads what `next()` hands back, and the only thing it ever tells the loop is
// "this answer is written, and this is whether the connection may stay open". Nothing here reads a
// private field, so the test cannot agree with the implementation about a lie.
//
// Two things this case cannot do, and says so instead of pretending:
//   - it cannot show a browser reusing a connection. That is DoD 4's device evidence
//     (`docs/evidence/keep-alive/README.md`, the `conn=` counts), because it is the WebView's
//     connection pool and not this repository.
//   - `new HttpSession(now, { ... })` takes its two limits as ARGUMENTS rather than importing
//     `serve-plan.ts`. Reason: `serve-plan.ts` is loaded by Node through a full specifier and by
//     ArkTS without one, so a pure module cannot import it and stay loadable from both - the same
//     wall `serve-plan.ts` hit with its MIME table. That makes "the server passes the contract's
//     own numbers" a property of the CALL SITE, so the last cases read it as source text, and this
//     file passes the same two constants in when it builds a session.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { HttpSession } from '../../entry/src/main/ets/core/http-session.ts';
import {
    CONNECTION_IDLE_TIMEOUT_MS,
    HEAD_COMPLETE,
    MAX_REQUEST_HEAD_BYTES,
    idleTimedOut,
    scanHead,
} from '../../entry/src/main/ets/core/serve-plan.ts';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, '..', '..');
const SERVER = join(repoRoot, 'entry', 'src', 'main', 'ets', 'host', 'AssetHttpServer.ets');

const HOST = 'Host: 127.0.0.1:19281\r\n';

/** The two limits a production session is built from. Nothing below invents its own numbers. */
function sessionAt(now, overrides = {}) {
    return new HttpSession(now, {
        maxHeadBytes: overrides.maxHeadBytes ?? MAX_REQUEST_HEAD_BYTES,
        idleMs: overrides.idleMs ?? CONNECTION_IDLE_TIMEOUT_MS,
    });
}

/**
 * One request head, exactly as it arrives on the wire.
 *
 * `extra` is written as a real header line, so a case that asks for `Connection: close` asks for
 * it in the one place a client would say it.
 */
function head(method, target, extra = '', version = 'HTTP/1.1') {
    return method + ' ' + target + ' ' + version + '\r\n' + HOST + extra + '\r\n';
}

/** How many times `needle` occurs in `text`. A count, because "one place" is the property. */
function occurrences(text, needle) {
    let count = 0;
    let from = 0;
    for (;;) {
        const at = text.indexOf(needle, from);
        if (at < 0) {
            return count;
        }
        count++;
        from = at + needle.length;
    }
}

// ---------------------------------------------------------------------------
// DoD 1: two requests on one connection, each answered in order.
// ---------------------------------------------------------------------------

test('DoD 1: two requests on one connection each get exactly one answer, in the order they arrived', () => {
    const now = 1000;
    const session = sessionAt(now);
    const a = head('GET', '/src/a.js');
    const b = head('GET', '/src/b.css');

    session.feed(a, now);
    const first = session.next(now);
    assert.notEqual(first, null, 'the first request never came back out of the loop');
    assert.equal(first.head, a, 'the first answer must be the first request, byte for byte');
    assert.equal(first.keepAlive, true, 'a plain HTTP/1.1 request may leave the connection open');
    session.answered(now + 1, true);

    session.feed(b, now + 2);
    const second = session.next(now + 2);
    assert.notEqual(second, null, 'the second request was never served: a connection that carries one request is the bug');
    assert.equal(second.head, b, 'the second answer must be the second request, and not a re-run of the first');
    assert.equal(session.served(), 2, 'the loop counts two requests served on this connection, got ' + session.served());
});

test('DoD 1: a pipelined second request is held until the first answer is written', () => {
    // This is the ordering half of the contract, and the half two interleaved writes would break:
    // a browser may put request 2 on the wire while answer 1 is still being written, and the loop
    // must not hand it out yet.
    const now = 2000;
    const session = sessionAt(now);
    const a = head('GET', '/src/a.js');
    const b = head('GET', '/src/b.css');
    session.feed(a + b, now);

    const first = session.next(now);
    assert.equal(first.head, a, 'the first request must be answered first');
    assert.equal(session.next(now), null,
        'request 2 was handed out while answer 1 was still in flight: two writes would interleave on one socket');
    assert.equal(session.next(now), null, 'and asking again does not change that');

    session.answered(now + 3, true);
    const second = session.next(now + 3);
    assert.notEqual(second, null, 'once answer 1 is written, the request already on the wire must be served');
    assert.equal(second.head, b, 'and it must be request 2, still byte for byte');
    assert.equal(session.next(now + 4), null, 'and there is nothing behind it');
    assert.equal(session.served(), 2, 'exactly two requests were served, got ' + session.served());
});

test('DoD 1: a request is delimited by its blank line, not by the chunk it arrived in', () => {
    // The head arrives in pieces. The loop may not answer half a head, and it may not lose the
    // second piece either - `pending`/`scanned` used to do this ad hoc in the host file.
    const now = 3000;
    const session = sessionAt(now);
    const whole = head('GET', '/src/rendering.js');
    const cut = 20;

    session.feed(whole.substring(0, cut), now);
    assert.equal(session.next(now), null, 'half a request head must not be answered');

    session.feed(whole.substring(cut), now + 1);
    const request = session.next(now + 1);
    assert.notEqual(request, null, 'the rest of the head arrived and it was never completed');
    assert.equal(request.head, whole, 'the request must be reassembled exactly, not partially');
});

// ---------------------------------------------------------------------------
// DoD 1: `Content-Length` delimits - the request's own body included.
// ---------------------------------------------------------------------------

test('DoD 1: a request that declares a body is skipped by Content-Length, so the next request parses', () => {
    // Without this the body's bytes sit in the buffer and the next scan reads them as a request
    // line: on a connection that now carries several requests, one request with a body would poison
    // every request behind it.
    const now = 4000;
    const session = sessionAt(now);
    const withBody = head('GET', '/src/a.js', 'Content-Length: 5\r\n');
    const body = 'HELLO';
    const next = head('GET', '/src/b.css');
    session.feed(withBody + body + next, now);

    const first = session.next(now);
    assert.equal(first.head, withBody, 'the request head itself must not include its body');
    session.answered(now + 1, true);

    const second = session.next(now + 1);
    assert.notEqual(second, null, 'the request after a body was lost: the body was read as a request line');
    assert.equal(second.head, next, 'the body bytes must be skipped exactly, by Content-Length');
});

test('DoD 1: a body length that cuts a character in half closes the connection instead of guessing', () => {
    // `Content-Length` counts BYTES. A length that ends inside a multi-byte character cannot be
    // framed, and a guessed boundary would serve the rest of the connection from the wrong offset.
    const now = 5000;
    const session = sessionAt(now);
    // U+00E9 is two bytes of UTF-8; the declared body is one, so the boundary lands inside it.
    session.feed(head('GET', '/src/a.js', 'Content-Length: 1\r\n') + '\u00e9', now);
    assert.notEqual(session.next(now), null, 'the head itself is intact and must be answered');
    session.answered(now + 1, true);
    assert.equal(session.closed(), true,
        'a body length that splits a two-byte character must close the connection, not be rounded');
});

// ---------------------------------------------------------------------------
// DoD 1: keep-alive, and the two ways a connection ends.
// ---------------------------------------------------------------------------

test('DoD 1: a keep-alive answer leaves the connection open and able to serve another request', () => {
    const now = 6000;
    const session = sessionAt(now);
    session.feed(head('GET', '/src/a.js'), now);
    const request = session.next(now);
    assert.equal(request.keepAlive, true, 'HTTP/1.1 without a Connection header is persistent');
    session.answered(now + 1, true);
    assert.equal(session.closed(), false, 'answering keep-alive must not close the connection');
    assert.equal(session.idleExpired(now + 1), false, 'a connection that just answered is not idle');

    session.feed(head('GET', '/src/b.js'), now + 2);
    assert.notEqual(session.next(now + 2), null, 'the connection is still usable after a keep-alive answer');
});

test('DoD 1: a client that says Connection: close gets its answer and then the connection ends', () => {
    const now = 7000;
    const session = sessionAt(now);
    const a = head('GET', '/src/a.js', 'Connection: close\r\n');
    session.feed(a, now);
    const request = session.next(now);
    assert.notEqual(request, null, 'the request must still be answered');
    assert.equal(request.keepAlive, false,
        'the client asked for the connection to end, so the loop must not offer another request');

    session.answered(now + 1, false);
    assert.equal(session.closed(), true, 'the connection must be closed once that answer is written');

    session.feed(head('GET', '/src/b.js'), now + 2);
    assert.equal(session.next(now + 2), null, 'a closed connection must serve nothing more');
});

test('DoD 1: Connection: close is found whatever its case or position, and HTTP/1.0 defaults to closing', () => {
    // The four spellings a real client produces. The first `close` wins over a `keep-alive` beside
    // it: closing a connection nobody is using costs nothing, keeping one open that asked to end
    // would hand the next request to a socket the client is about to drop.
    const now = 8000;
    const cases = [
        ['Connection: Close\r\n', false, 'capitalised'],
        ['Connection: foo, close\r\n', false, 'last in a token list'],
        ['Connection: keep-alive\r\n', true, 'asked to stay'],
    ];
    for (const [extra, expected, why] of cases) {
        const session = sessionAt(now);
        session.feed(head('GET', '/src/a.js', extra), now);
        assert.equal(session.next(now).keepAlive, expected, 'Connection header ' + why + ' (' + extra.trim() + ')');
    }

    const legacy = 'GET /src/a.js HTTP/1.0\r\n' + HOST + '\r\n';
    const plain = sessionAt(now);
    plain.feed(legacy, now);
    assert.equal(plain.next(now).keepAlive, false,
        'HTTP/1.0 defaults to closing: persistence is opt-in on that version');

    const optedIn = 'GET /src/a.js HTTP/1.0\r\n' + HOST + 'Connection: keep-alive\r\n\r\n';
    const asking = sessionAt(now);
    asking.feed(optedIn, now);
    assert.equal(asking.next(now).keepAlive, true,
        'HTTP/1.0 that opts in stays open: every answer here carries Content-Length, so it is delimited');
});

test('DoD 1: a request body the loop cannot frame (chunked) closes the connection after the answer', () => {
    const now = 8500;
    const session = sessionAt(now);
    session.feed(head('GET', '/src/a.js', 'Transfer-Encoding: chunked\r\n') + '0\r\n\r\n', now);
    const request = session.next(now);
    assert.notEqual(request, null, 'such a request is still answered - it is the framing that is refused');
    assert.equal(request.keepAlive, false,
        'a chunked body cannot be skipped by Content-Length, so the connection must not be reused');
});

test('DoD 1: a declared body larger than the head cap closes the connection after the answer', () => {
    // The buffer bound has to be a number this loop owns, not one the client types. A declared
    // `Content-Length` of 10^9 would otherwise be a licence to send 10^9 bytes while an answer is
    // being written - the same unbounded-growth shape, with the bound chosen by the peer.
    //
    // This server never reads a body (GET/HEAD only), so it skips at most a head's worth of it.
    // A request that declares more is answered and then closed, which is exactly what the build
    // before T-62 did with EVERY answer - so no working request changes behaviour here.
    const now = 8600;
    const cap = 64;
    const session = sessionAt(now, { maxHeadBytes: cap });
    const declared = cap * 4;
    const first = head('POST', '/src/upload', 'Content-Length: ' + declared + '\r\n');
    const second = head('GET', '/src/after.css');

    session.feed(first + 'u'.repeat(declared) + second, now);
    const request = session.next(now);
    assert.notEqual(request, null, 'a body too large to skip is still an answerable request');
    assert.equal(request.keepAlive, false,
        'the loop will not hang on to more body than it will ever read, so the connection must close after this answer');

    session.answered(now + 1, false);
    assert.equal(session.closed(), true, 'and once the answer is written the connection is closed');
    assert.equal(session.next(now + 2), null,
        'the request behind an unskipped body must not be handed out from the wrong offset');
    assert.equal(session.served(), 1, 'exactly one request was served, got ' + session.served());
});

test('DoD 1: a four-byte character in a request body is skipped by its byte count', () => {
    // `Content-Length` counts BYTES while the buffer holds UTF-16 code units, so the skip has to
    // walk characters. A four-byte character is TWO code units, and it is the only case where the
    // two numbers can be 4 and 2 at once: a loop that counted it as 3+3 bytes, or as one character,
    // would mis-place the next request's start by as much as a whole character.
    const now = 8700;
    const session = sessionAt(now);
    const emoji = '\ud83d\ude00'; // U+1F600: 4 bytes of UTF-8, 2 UTF-16 code units
    assert.equal(emoji.length, 2, 'the case needs a character that is two code units, not one');
    assert.equal(Buffer.byteLength(emoji, 'utf8'), 4, 'and four bytes of UTF-8');

    const first = head('POST', '/src/echo', 'Content-Length: 4\r\n');
    const second = head('GET', '/src/after-emoji.css');
    session.feed(first + emoji + second, now);

    const request = session.next(now);
    assert.equal(request.head, first, 'the head must stop at its own blank line, before the body');
    session.answered(now + 1, true);

    assert.equal(session.closed(), false,
        'a four-byte character skipped by its byte count is a well-framed body: nothing here justifies closing');
    const after = session.next(now + 2);
    assert.notEqual(after, null, 'the request after a four-byte body was lost: the skip did not count the emoji as 4 bytes');
    assert.equal(after.head, second, 'and it must be the real next request, byte for byte');
});

// ---------------------------------------------------------------------------
// DoD 1: the idle deadline.
// ---------------------------------------------------------------------------

test('DoD 1: the idle deadline closes the connection, and activity pushes it out', () => {
    // The deadline is a boundary, not a direction: one millisecond short is still open, the exact
    // millisecond closes. This is the same `>=` rule as serve-plan's `idleTimedOut`, asserted here
    // against the same constant so the two cannot drift.
    const idleMs = CONNECTION_IDLE_TIMEOUT_MS;
    const now = 9000;
    const session = sessionAt(now);
    session.feed(head('GET', '/src/a.js'), now);
    session.next(now);
    session.answered(now, true);

    assert.equal(session.idleExpired(now + idleMs - 1), false,
        'one millisecond before the deadline the connection is still open');
    assert.equal(session.idleExpired(now + idleMs), true,
        'at the deadline the connection is idle: ' + idleMs + ' ms must close it');
    // Both sides of the boundary, because the comparison has to be able to disagree with
    // serve-plan.ts: with `now + idleMs` on the left and `idleMs` on the right, BOTH sides are
    // the constant `true`, and the assertion would pass against any rule at all (review finding).
    assert.equal(session.idleExpired(now + idleMs - 1), idleTimedOut(idleMs - 1),
        'one millisecond short of the deadline, the loop and serve-plan.ts must both say "not idle"');
    assert.equal(session.idleExpired(now + idleMs), idleTimedOut(idleMs),
        'and at the deadline both must say "idle"');
    assert.equal(session.idleExpired(now + idleMs + 1), true, 'and past it, of course');

    // Activity resets the clock: a connection serving a request every second is never idle, which
    // is the whole point of reusing it.
    const busy = sessionAt(now, { idleMs: 50 });
    busy.feed(head('GET', '/src/a.js'), now);
    busy.next(now);
    busy.answered(now + 10, true);
    assert.equal(busy.idleExpired(now + 59), false, 'the clock restarts when the answer is written');
    assert.equal(busy.idleExpired(now + 60), true, 'and runs from there');
});

// ---------------------------------------------------------------------------
// DoD 1: the hardening bound survives - an endless head still costs at most the cap.
// ---------------------------------------------------------------------------

test('DoD 1: a head past the byte cap is refused exactly once, and a head at the cap is still read', () => {
    // The cap used to be a flag the host read; a chunk arriving while the 400 itself was being
    // written read the same flag and started a second answer beside the first (review finding).
    // It is a claim now: the first caller gets `true` and the loop closes, every later chunk gets
    // `false`, so one connection can never be answered twice for one over-long head.
    const now = 10000;
    const cap = 128;
    const endless = sessionAt(now, { maxHeadBytes: cap });
    endless.feed('GET /src/a.js HTTP/1.1\r\n' + 'X'.repeat(cap * 2), now);
    assert.equal(endless.claimTooLarge(), true,
        'a head past the cap must be refused once, not buffered forever');
    assert.equal(endless.closed(), true,
        'refusing it ends the connection: there is no boundary to resume from on that socket');
    assert.equal(endless.claimTooLarge(), false,
        'a second chunk on the same connection must not ask for a second 400');
    assert.equal(endless.next(now), null, 'and it must not be answered as a request');

    // The bound is on the head, not on the connection: a head that fits is read exactly as before.
    const fits = sessionAt(now, { maxHeadBytes: cap });
    const whole = head('GET', '/a.js');
    assert.equal(whole.length <= cap, true, 'the case built a head that does not fit; fix the case, not the cap');
    fits.feed(whole, now);
    assert.equal(fits.claimTooLarge(), false, 'a head inside the cap is never refused');
    assert.equal(fits.next(now).head, whole, 'and it is served');
});

test('DoD 1: while an answer is in flight the buffer is bounded - an abusive burst closes the connection, a pipelined pair does not', () => {
    // The head cap above is checked inside the scan, and the scan does not run while an answer is
    // being written (the loop must not hand out or frame anything then). So without a bound of its
    // own, the in-flight window is the one place a peer can grow this buffer without limit: the
    // loop listens on 127.0.0.1, where every process on the device can reach it, and a >1 MB answer
    // (the bundle has one at 3.5 MB and one at 6.5 MB) keeps that window open for a while.
    //
    // What may legitimately sit in the buffer while an answer is in flight: this request's unread
    // body, plus the requests the client pipelined behind it. The bound therefore is
    // `bodyRemaining + 2 * maxHeadBytes`, and past it the connection ends - NOT the 400 path,
    // because that answer would have to be written beside the one already in flight.
    const now = 10500;
    const cap = 128;
    const session = sessionAt(now, { maxHeadBytes: cap });
    const first = head('GET', '/src/a.js');
    session.feed(first, now);
    assert.notEqual(session.next(now), null, 'the first request must be handed out');

    // A normal pipelined burst: two heads behind the answer, well inside the bound. The loop must
    // NOT close on these - a bound that fires on ordinary pipelining would break keep-alive.
    const second = head('GET', '/src/b.css');
    const third = head('GET', '/src/c.js');
    session.feed(second + third, now + 1);
    assert.equal(session.closed(), false,
        'two pipelined heads behind an in-flight answer are ordinary traffic and must not close the connection');
    assert.equal(session.next(now + 1), null, 'and they may still not be handed out while answer 1 is unwritten');

    // Then the burst that is not framing: bytes past the bound, sent while the answer is in flight.
    session.feed('x'.repeat(cap * 3), now + 2);
    assert.equal(session.closed(), true,
        'bytes past bodyRemaining + 2 * maxHeadBytes while an answer is in flight must end the connection');
    assert.equal(session.next(now + 2), null, 'a closed connection hands out nothing');

    // The host still finishes the answer it had already started, so it will call `answered()` once
    // more. That must not resurrect the connection, hand out a request, or produce a second answer.
    session.answered(now + 3, true);
    assert.equal(session.closed(), true, 'answering on a closed connection leaves it closed');
    assert.equal(session.next(now + 3), null,
        'the buffered burst must never become a request, even once the in-flight answer is written');
    assert.equal(session.served(), 1, 'exactly one request was served on this connection, got ' + session.served());
});

test('DoD 1: the loop reads the same head boundaries serve-plan.ts scans for', () => {
    // The loop carries its own scan because a pure module cannot import `serve-plan.ts` (see the
    // header). That copy is only safe while it agrees with the original, so the agreement is
    // pinned here: for every prefix of one real head, "is a complete head here yet" is the same
    // answer from both.
    const now = 11000;
    const whole = head('GET', '/src/rendering.js');
    for (let cut = 0; cut <= whole.length; cut++) {
        const prefix = whole.substring(0, cut);
        const scanned = scanHead(prefix, 0);
        const session = sessionAt(now);
        session.feed(prefix, now);
        const loopSaysComplete = session.next(now) !== null;
        assert.equal(loopSaysComplete, scanned.status === HEAD_COMPLETE,
            'at cut ' + cut + ' the loop and serve-plan disagree about whether the head is complete');
    }
});

// ---------------------------------------------------------------------------
// DoD 2: the server is wired to the loop.
//
// Checked as source text, the precedent `qa/T-60/case-01` set and for the same reason: a host
// file has no unit test of its own, and the device log cannot show whether a connection was
// reused for the next request. What the device run does show - the `conn=` counts in
// `docs/evidence/keep-alive/README.md` - is what this section is the code side of.
// ---------------------------------------------------------------------------

function serverSource() {
    return readFileSync(SERVER, 'utf8');
}

test('DoD 2: one session is built per connection, from the contract\'s own two limits', () => {
    const text = serverSource();

    assert.equal(occurrences(text, "from '../core/http-session'"), 1,
        'the host must take the request loop from the one module that holds it, got ' +
        occurrences(text, "from '../core/http-session'") + ' imports');
    assert.equal(occurrences(text, 'new HttpSession('), 1,
        'exactly one place builds a session - the accept path - got ' +
        occurrences(text, 'new HttpSession('));

    // The limits are NAMED constants passed in, never literals: `8192` and `10000` written again
    // here would be a second answer to "how long may a head be, how long may a connection sit".
    assert.match(text, /maxHeadBytes:\s*MAX_REQUEST_HEAD_BYTES/,
        'the session must be given serve-plan.ts\'s MAX_REQUEST_HEAD_BYTES, not a literal');
    assert.match(text, /idleMs:\s*CONNECTION_IDLE_TIMEOUT_MS/,
        'the session must be given serve-plan.ts\'s CONNECTION_IDLE_TIMEOUT_MS, not a literal');
    assert.equal(/idleMs:\s*\d/.test(text), false,
        'a numeric idle timeout in the host file is a second copy of the 10 s contract rule');
});

test('DoD 2: the connection header is the one thing the response decides, and the old constant is gone', () => {
    const text = serverSource();

    assert.equal(occurrences(text, "'Connection: '"), 1,
        'exactly one place may compose a Connection header, got ' + occurrences(text, "'Connection: '"));
    assert.match(text, /'Connection: '\s*\+\s*\(\s*keepAlive\s*\?\s*'keep-alive'\s*:\s*'close'\s*\)/,
        'the Connection value must come from the keep-alive decision, one of exactly two words');
    assert.equal(text.includes("'Connection: close\\r\\n\\r\\n'"),
        false,
        'the old fixed `Connection: close` in the response head is still there: that is the bug this task removes');
    // Nothing else in the response head may have moved: the other three headers are the contract's.
    for (const header of ["'Content-Type: '", "'Content-Length: '", "'Cache-Control: '"]) {
        assert.equal(occurrences(text, header), 1, header + ' must still be written exactly once');
    }
});

test('DoD 2: the answer tells the loop it is written, and only then may the next request start', () => {
    const text = serverSource();

    assert.equal(occurrences(text, 'session.next('), 1,
        'the loop must be pulled from exactly one place (the pump), got ' + occurrences(text, 'session.next('));
    assert.equal(occurrences(text, 'session.answered('), 1,
        'and told "the answer is written" from exactly one place, got ' + occurrences(text, 'session.answered('));

    // The per-connection buffers the host used to keep for itself are the loop's now. Two owners of
    // one connection's buffer is how a request gets answered twice or lost.
    assert.equal(occurrences(text, 'this.pending'), 0,
        'the host still keeps its own head buffer (`this.pending`): that is the loop\'s job now');
    assert.equal(occurrences(text, 'this.scanned'), 0,
        'the host still keeps its own scan position (`this.scanned`): that is the loop\'s job now');
    assert.equal(occurrences(text, 'this.lastActivity'), 0,
        'the host still keeps its own idle clock (`this.lastActivity`): the session owns it now');
});

test('DoD 2: the hard limits this task must not move are still in force', () => {
    const text = serverSource();

    // Host check, channel A ownership, the connection cap and the 1 MB single write: each is one
    // call or one constant, and each is what "the response did not change" means in code.
    assert.equal(occurrences(text, 'hostHeaderAccepted('), 1,
        'the Host check must still run exactly once per request');
    assert.equal(occurrences(text, 'mayAcceptConnection('), 1,
        'the connection table bound must still be enforced on accept');
    assert.match(text, /return\s+1024\s*\*\s*1024;/,
        'the 1 MB single-write cap (contract §Rules 5) must still be 1 MB');
    // A quoted `Connection: close` would be a second place that decides the header, beside the one
    // the ternary above builds. Comments that name the old rule are not occurrences: they document
    // it, and one of them is why the next reader knows what "answered-close" means.
    assert.equal(text.includes("'Connection: close'"), false,
        'a quoted `\'Connection: close\'` literal survives: keep-alive would be half done');
    assert.equal(text.includes('"Connection: close"'), false,
        'a quoted `"Connection: close"` literal survives: keep-alive would be half done');
});
