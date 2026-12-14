/**
 * One connection's request loop for the loopback HTTP server (task T-62).
 *
 * Until this file, the server answered one request per connection and closed it
 * (`Connection: close`), so the page opened a fresh TCP connection for almost every one of its
 * 153 layout chunks: 276-334 ms for that batch, 1.9-2.2 ms per chunk, of which `[HTTP] start ->
 * write` was 0-1 ms (`qa/gaps.md` G66). ADR 0001 (`docs/decisions/adr/0001-keep-alive.md`) decides
 * HTTP/1.1 persistent connections instead: one connection carries several requests, **one at a
 * time**, each answered and then followed by the next.
 *
 * What this file owns, and nothing else does:
 *
 * - **Framing.** Bytes arrive in chunks that do not respect message boundaries, so a request head
 *   is complete only when its blank line has arrived. The scan resumes where it stopped, so an
 *   endless head costs one linear pass per chunk and at most `maxHeadBytes` of memory.
 * - **Delimiting by `Content-Length`.** A request that declares a body has that body skipped by
 *   byte count. Without it the body's bytes stay in the buffer and the next scan reads them as a
 *   request line: one request with a body would poison every request behind it on a connection
 *   that now carries several.
 * - **The keep-alive decision.** A request head says whether the client wants the connection to
 *   end (`Connection: close`), whether it is HTTP/1.0 (where persistence is opt-in), and whether
 *   its body can be framed at all (a chunked body cannot be skipped by a byte count).
 * - **One answer at a time.** `next()` hands out nothing while an answer is in flight, even when
 *   the next request is already on the wire. Two writes interleaved on one socket are a corrupt
 *   response; this is the constraint that makes reuse safe, and it is the one the ADR's risk
 *   paragraph names.
 * - **The idle deadline.** A connection that has been quiet for `idleMs` is the sweep's to close.
 *
 * **Pure TypeScript on purpose.** `qa/T-62/case-01-http-session.test.mjs` loads this file directly
 * under Node, so all of the above is pinned without a device. No `@ohos.*`, no `enum`, no
 * `namespace`, no constructor parameter properties - the same rule `serve-plan.ts` and
 * `serve-queue.ts` follow, and the one Node's type stripping needs.
 *
 * **Why the two limits are arguments and not imports.** `serve-plan.ts` holds
 * `MAX_REQUEST_HEAD_BYTES` and `CONNECTION_IDLE_TIMEOUT_MS`, and they are the contract's numbers.
 * This file cannot import them: Node loads `serve-plan.ts` through a full specifier
 * (`./serve-plan.ts`) and the ArkTS build does not accept one, which is the wall `serve-plan.ts`
 * itself hit with its MIME table. So the numbers are **passed in** by the host, and the host is
 * where "the contract's own numbers are used" is pinned. This file holds no copy of either, which
 * is why it has no default: a session built without them is a compile error, not a second answer.
 */

/** A complete request head, and whether the connection may carry another one after this answer. */
export interface SessionRequest {
    /** The head exactly as it arrived: request line, headers, and the blank line. */
    head: string;
    /**
     * May this connection carry another request once this one is answered?
     *
     * This is the CLIENT's side of the decision - `Connection: close`, an HTTP/1.0 request that
     * did not opt in, or a body the loop cannot frame. The host adds its own side (an answer it
     * could not produce normally closes the connection too) and hands the result back to
     * `answered()`, so the header it writes and the state kept here cannot disagree.
     */
    keepAlive: boolean;
}

/** The two contract limits this loop is built with. Both come from `serve-plan.ts`. */
export interface HttpSessionOptions {
    /** Longest request head accepted; past this `claimTooLarge()` refuses the connection once. */
    maxHeadBytes: number;
    /** How long the connection may sit still before `idleExpired()` says to close it. */
    idleMs: number;
}

const HEAD_TERMINATOR: string = '\r\n\r\n';
const HEADER_CONNECTION: string = 'connection';
const HEADER_CONTENT_LENGTH: string = 'content-length';
const HEADER_TRANSFER_ENCODING: string = 'transfer-encoding';
const VERSION_1_1: string = 'HTTP/1.1';

/** The request loop of one connection. One instance per accepted socket. */
export class HttpSession {
    /** Bytes that have arrived and are not part of a head handed out yet. */
    private buffer: string = '';
    /** Where the next terminator search resumes: no full re-scan per arriving chunk. */
    private scanFrom: number = 0;
    /** A complete head sits at the start of `buffer`; `headEnd` is where its blank line begins. */
    private headAt: number = -1;
    /** Bytes of the current request's body that still have to be skipped. */
    private bodyRemaining: number = 0;
    /** A request was handed out by `next()` and its answer has not been written yet. */
    private inFlight: boolean = false;
    /** The connection is over: nothing more is served on it. */
    private closedFlag: boolean = false;
    /** A head grew past `maxHeadBytes`: the host answers 400 and closes. */
    private tooLargeFlag: boolean = false;
    /** Last time this connection did anything, for the idle deadline. */
    private lastAt: number = 0;
    /** How many requests this connection has carried. The evidence counts this per connection. */
    private servedCount: number = 0;
    private maxHeadBytes: number;
    private idleMs: number;

    /**
     * `now` is the session's first activity, so a connection that is accepted and then says nothing
     * is idle after `idleMs` - the same clock the accept path started before this file existed.
     */
    constructor(now: number, options: HttpSessionOptions) {
        this.lastAt = now;
        this.maxHeadBytes = options.maxHeadBytes;
        this.idleMs = options.idleMs;
    }

    /** One chunk from the socket, already decoded to text (request heads are ASCII). */
    feed(chunk: string, now: number): void {
        if (this.closedFlag) {
            return;
        }
        this.lastAt = now;
        if (chunk.length > 0) {
            this.buffer += chunk;
        }
        // While an answer is in flight nothing is scanned and nothing is handed out, so this is the
        // one window in which the buffer had no bound at all (review finding): the head cap lives in
        // the scan, and the scan does not run. The listener is on 127.0.0.1, where every process on
        // the device can reach it, and a >1 MB answer keeps that window open for a while.
        //
        // What may legitimately sit here while an answer is written: this request's unread body,
        // plus the requests the client pipelined behind it. Beyond that the connection ends WITHOUT
        // an answer - the 400 path cannot be used here, because it would have to be written beside
        // the answer already in flight, and two writes on one socket are a corrupt response.
        if (this.inFlight && this.buffer.length > this.bodyRemaining + 2 * this.maxHeadBytes) {
            this.close();
            return;
        }
        this.advance(now);
    }

    /**
     * The next complete request, or `null` when there is nothing to serve: not enough bytes yet, an
     * answer still being written, or a connection that is over.
     *
     * A request handed out here is **in flight** until `answered()` is called, and nothing else is
     * handed out before that - including a request the client has already put on the wire.
     */
    next(now: number): SessionRequest | null {
        this.advance(now);
        if (this.closedFlag || this.inFlight || this.headAt < 0) {
            return null;
        }
        const end: number = this.headAt;
        const head: string = this.buffer.substring(0, end + HEAD_TERMINATOR.length);
        this.buffer = this.buffer.substring(end + HEAD_TERMINATOR.length);
        this.headAt = -1;
        this.scanFrom = 0;
        this.inFlight = true;
        this.lastAt = now;
        this.servedCount++;

        this.bodyRemaining = declaredBodyBytes(head);
        let keepAlive: boolean = keepsAlive(head);
        if (this.bodyRemaining < 0 || this.bodyRemaining > this.maxHeadBytes) {
            // Either the length cannot be known (chunked) or it is larger than this loop will ever
            // buffer: this server answers GET and HEAD only, so a body is skipped purely to keep the
            // framing, and skipping it must not hand a peer a licence to declare 10^9 bytes and then
            // send them while an answer is being written. Answer this request and close - which is
            // exactly what the build before T-62 did with EVERY answer, so nothing that worked
            // before stops working here.
            this.bodyRemaining = 0;
            keepAlive = false;
        }
        return { head: head, keepAlive: keepAlive };
    }

    /**
     * The answer for the request `next()` handed out has been written.
     *
     * `keepAlive` is what the host actually wrote in the response's `Connection` header: the same
     * value drives both, so a connection can never be kept open under a `close` header or the
     * other way round.
     */
    answered(now: number, keepAlive: boolean): void {
        if (this.closedFlag) {
            return;
        }
        this.inFlight = false;
        this.lastAt = now;
        if (!keepAlive) {
            this.close();
            return;
        }
        // A pipelined request may already be in the buffer: find it now rather than on the next read,
        // because there may be no next read.
        this.advance(now);
    }

    /** Ends the connection's loop. Idempotent: a peer that closed first calls it too. */
    close(): void {
        this.closedFlag = true;
        this.buffer = '';
        this.headAt = -1;
        this.bodyRemaining = 0;
        this.inFlight = false;
    }

    closed(): boolean {
        return this.closedFlag;
    }

    /**
     * The one answer this loop owes on its own: a head past `maxHeadBytes` cannot be framed, so the
     * connection is over before any request exists to hand out - and the host is told to write the
     * 400 **exactly once**.
     *
     * Claiming closes the session, so every chunk still arriving on that socket says `false` here
     * instead of starting a second answer beside the one already being written. That is why this is
     * a claim and not a flag to read: with `tooLarge()` the host had to guess, and a chunk arriving
     * while the 400 itself was in flight passed the guess and wrote a second response.
     */
    claimTooLarge(): boolean {
        if (!this.tooLargeFlag || this.closedFlag) {
            return false;
        }
        this.close();
        return true;
    }

    /**
     * Has this connection been quiet for `idleMs`?
     *
     * `>=` at the boundary, which is the rule serve-plan.ts states for the sweep
     * (`idleTimedOut`), and the reason the case asserts the two agree.
     */
    idleExpired(now: number): boolean {
        return !this.closedFlag && (now - this.lastAt) >= this.idleMs;
    }

    /** How many requests this connection has carried. Logged when the connection closes. */
    served(): number {
        return this.servedCount;
    }

    /**
     * Moves the loop as far forward as the buffered bytes allow, without handing anything out.
     *
     * Order matters and is the whole of the framing: a body declared by the previous request is
     * skipped BEFORE the next head is searched for, and nothing is scanned while an answer is in
     * flight or after the head is already found.
     */
    private advance(now: number): void {
        if (this.closedFlag || this.inFlight) {
            return;
        }
        if (this.bodyRemaining > 0) {
            this.skipBody();
            if (this.closedFlag || this.bodyRemaining > 0) {
                return;
            }
        }
        if (this.headAt >= 0 || this.tooLargeFlag) {
            return;
        }
        const end: number = this.buffer.indexOf(HEAD_TERMINATOR, this.scanFrom);
        if (end >= 0) {
            this.headAt = end;
            return;
        }
        if (this.buffer.length > this.maxHeadBytes) {
            this.tooLargeFlag = true;
            return;
        }
        // Backed off by `terminator length - 1`, so a terminator split across two chunks is found.
        const overlap: number = HEAD_TERMINATOR.length - 1;
        this.scanFrom = this.buffer.length > overlap ? this.buffer.length - overlap : 0;
    }

    /**
     * Skips the body the previous request declared, by BYTE count.
     *
     * `Content-Length` counts bytes, and this buffer holds text, so each character's UTF-8 length is
     * added up. A length that ends inside a character cannot be framed: the connection is closed
     * rather than rounded, because a guessed boundary would serve everything behind it from the
     * wrong offset - the one failure mode that turns connection reuse into corrupt responses.
     */
    private skipBody(): void {
        let chars: number = 0;
        let bytes: number = 0;
        while (chars < this.buffer.length && bytes < this.bodyRemaining) {
            const code: number = this.buffer.charCodeAt(chars);
            if (code < 0x80) {
                bytes += 1;
                chars += 1;
            } else if (code < 0x800) {
                bytes += 2;
                chars += 1;
            } else if (code >= 0xd800 && code <= 0xdbff) {
                if (chars + 1 >= this.buffer.length) {
                    // The other half of the pair has not arrived: wait for it rather than count it wrong.
                    break;
                }
                bytes += 4;
                chars += 2;
            } else {
                bytes += 3;
                chars += 1;
            }
        }
        if (bytes > this.bodyRemaining) {
            this.close();
            return;
        }
        this.bodyRemaining -= bytes;
        this.buffer = this.buffer.substring(chars);
    }
}

/**
 * May the connection carry another request after this one is answered?
 *
 * Three answers, in the order a client's own words decide them:
 * - a `close` token anywhere in `Connection` says no. It wins over a `keep-alive` beside it:
 *   closing a connection nobody wants costs one connect, and keeping one open that asked to end
 *   hands the next request to a socket the client is about to drop;
 * - HTTP/1.0 says no unless the client opted in with `Connection: keep-alive`. This server always
 *   writes `Content-Length`, so an opted-in 1.0 connection is delimited and safe to reuse;
 * - anything else - the HTTP/1.1 default - says yes.
 */
function keepsAlive(head: string): boolean {
    const tokens: Array<string> = connectionTokens(head);
    if (tokens.indexOf('close') >= 0) {
        return false;
    }
    if (versionOf(head) === VERSION_1_1) {
        return true;
    }
    return tokens.indexOf('keep-alive') >= 0;
}

/**
 * How many bytes of request body follow this head, or `-1` when the loop cannot know.
 *
 * `-1` for a `Transfer-Encoding` (a chunked body is not a byte count) and for a `Content-Length`
 * that is not a single number, including two headers that disagree - the request-smuggling shape
 * two parsers read two ways. A request answered with `-1` closes the connection.
 */
function declaredBodyBytes(head: string): number {
    if (headerValues(head, HEADER_TRANSFER_ENCODING).length > 0) {
        return -1;
    }
    const values: Array<string> = headerValues(head, HEADER_CONTENT_LENGTH);
    if (values.length === 0) {
        return 0;
    }
    const length: number = digitsOnly(values[0]);
    if (length < 0) {
        return -1;
    }
    let i: number = 1;
    while (i < values.length) {
        if (digitsOnly(values[i]) !== length) {
            return -1;
        }
        i++;
    }
    return length;
}

/** The number a header value spells, or `-1` when it is not a plain run of digits. */
function digitsOnly(text: string): number {
    if (text.length === 0) {
        return -1;
    }
    let i: number = 0;
    while (i < text.length) {
        const code: number = text.charCodeAt(i);
        if (code < 0x30 || code > 0x39) {
            return -1;
        }
        i++;
    }
    return Number(text);
}

/** The lower-cased tokens of every `Connection` header, in order. */
function connectionTokens(head: string): Array<string> {
    const out: Array<string> = [];
    for (const value of headerValues(head, HEADER_CONNECTION)) {
        for (const token of value.split(',')) {
            const trimmed: string = token.trim().toLowerCase();
            if (trimmed.length > 0) {
                out.push(trimmed);
            }
        }
    }
    return out;
}

/**
 * Every value of the header `name` in one request head, in order.
 *
 * Line 0 is the request line, so the scan starts at 1, and the blank line ends the headers - the
 * same walk `serve-plan.ts` does for `Host`, which is the header that has to be exactly right.
 */
function headerValues(head: string, name: string): Array<string> {
    const out: Array<string> = [];
    const lines: Array<string> = head.split('\r\n');
    let i: number = 1;
    while (i < lines.length) {
        const line: string = lines[i];
        if (line.length === 0) {
            break;
        }
        const colon: number = line.indexOf(':');
        if (colon > 0) {
            if (line.substring(0, colon).trim().toLowerCase() === name) {
                out.push(line.substring(colon + 1).trim());
            }
        }
        i++;
    }
    return out;
}

/** `GET /x HTTP/1.1` -> `HTTP/1.1`; `''` when the request line does not carry one. */
function versionOf(head: string): string {
    const end: number = head.indexOf('\r\n');
    const line: string = end < 0 ? head : head.substring(0, end);
    const parts: Array<string> = line.split(' ');
    return parts.length >= 3 ? parts[2].trim().toUpperCase() : '';
}
