import { socket } from '@kit.NetworkKit';
import { common } from '@kit.AbilityKit';
import { BusinessError } from '@kit.BasicServicesKit';
import { process, util } from '@kit.ArkTS';

import { ServePlan, planServe, isChannelAPath, mayAcceptConnection, safeLogText, hostHeaderAccepted, hostHeaderValue, loopbackHostHeader, HOST_FORBIDDEN_BODY, STATUS_NOT_FOUND, STATUS_BAD_REQUEST, STATUS_FORBIDDEN, STATUS_READ_FAILED, MAX_REQUEST_HEAD_BYTES, CONNECTION_IDLE_TIMEOUT_MS, MAX_CONNECTIONS, CACHE_NO_CACHE } from '../core/serve-plan';
import { ServeQueue, SERVE_CONCURRENCY_LIMIT } from '../core/serve-queue';
import { HttpSession, SessionRequest } from '../core/http-session';

/**
 * The listener's port must be FIXED, never system-chosen (`port: 0`).
 *
 * `http://127.0.0.1:<port>` is the page's ORIGIN, and the port is part of an
 * origin. OPFS - where the engine keeps its SQLite database - plus IndexedDB,
 * localStorage and the Service Worker registration are all keyed by that origin.
 * With an ephemeral port every cold start was a brand-new origin: the database
 * the user had just written was still on disk and unreachable, so the app opened
 * its first-run wizard again.
 *
 * T-20 measured it twice before this constant existed (`docs/evidence/M1/loopback-runtime.md`):
 * the port was 35151 on one launch and 33133 on the next, and - the signal that
 * cannot be explained any other way - the service worker REGISTERED AGAIN on the
 * second launch ("Waiting for service worker to take control...") where a stable
 * origin would have logged "already controlling" and not reloaded the page.
 *
 * If this port cannot be bound, the server reports the failure and the run fails
 * (contract C1's 500 path, reported by the caller). It must never fall back to
 * another port: a different port is a different origin, which is the same as
 * silently throwing the user's database away.
 *
 * Exported since T-25: `pages/Index.ets` gives the JavaScript proxy a `permission` string that names
 * this origin, and the review that asked for it named this constant as the only place the port may
 * come from. A second copy of `19281` in the page would be a second answer to "which origin is the
 * app's own".
 */
export const LOOPBACK_PORT: number = 19281;

/**
 * The loopback page loader of route (b): a read-only HTTP/1.1 server on
 * `http://127.0.0.1:<port>` (task T-19; boundary contract
 * docs/design/api/web-host.md, call C1 - cited by rule name, never by document
 * version - answered over HTTP instead of over the `trilium://` scheme handler).
 *
 * Deliberate limits, all of them from the contract:
 * - only `GET` and `HEAD`;
 * - no range requests, and one answer at a time on one connection - but the connection
 *   is now REUSED for the requests behind that one (T-62, ADR 0001), so a page that asks
 *   for 153 chunks over its own 6-connection pool keeps those 6 sockets instead of opening
 *   153. `core/http-session.ts` is that loop: framing, the keep-alive decision, the body
 *   skip and the idle deadline; this file owns the answers and nothing about them changed;
 * - the mapping, MIME table and cache headers are `serve-plan.ts`'s, which the
 *   T-19 test cross-checks against T-01's `asset-map.ts`;
 * - one socket write carries at most 1 MB (contract §Rules 4 and 5).
 *
 * T-20 (chain-1 ring 3) packs the real Trilium bundle into
 * `rawfile/standalone/**` and serves it from here, entry at the root of the URL
 * space (`/index.html?mobile`). The `standalone` field below is the one switch
 * that changed: with it on, `/`, `/standalone/**` and every other root-relative
 * path (`/sw.js`, `/src/**`, `/assets/**`) reach the same dist tree (contract C1).
 *
 * This server deliberately does NOT answer channel A: `/api/...` belongs to the
 * page's own Service Worker (ADR 0009), so such a request here means the worker
 * never registered - it is answered 404 and named in hilog (contract §Rules 8).
 *
 * Hardening (security review of T-20, blocking finding). A loopback listener is
 * reachable by every process on the device, so it must survive a hostile local
 * client: request heads are capped at 8 KB and scanned incrementally, at most 32
 * connections are kept, an idle one is dropped after 10 s, and every closed
 * connection is removed from the table (it used to leak until the process died).
 */

/**
 * `getRawFileContentSync(path)` documents exactly two failures: `401` (parameter
 * error) and `9001005` ("Invalid relative path" - which is also what an absent
 * rawfile reports). Anything else is a genuine read failure and escalates to the
 * contract's 500 row, which until now was unreachable on the device because every
 * exception was swallowed as "file not found".
 */
const RAW_FILE_INVALID_PATH: number = 9001005;

/** How often idle connections are swept. Well under the 10 s timeout. */
const IDLE_SWEEP_INTERVAL_MS: number = 1000;
export class AssetHttpServer {
    private context: common.UIAbilityContext;
    private server: socket.TCPSocketServer | null = null;
    private portNumber: number = 0;
    private requests: number = 0;
    private connections: Array<socket.TCPSocketConnection> = [];
    /**
     * One request loop per open connection (T-62).
     *
     * It owns what this class used to keep by hand: the head buffer, the scan position, the idle
     * clock, and - new - the boundary between one request and the next on the same socket. Keeping
     * any of those here as well would be two owners of one connection's buffer, which is how a
     * request gets served twice or lost.
     */
    private sessions: Map<number, HttpSession> = new Map<number, HttpSession>();
    private sweeper: number = 0;
    /**
     * How the answers are ordered and how many may be in flight at once (T-60).
     *
     * This replaces the single promise chain that answered one request at a time. The
     * key is the connection id, so one connection is still answered one request at a
     * time - two interleaved writes on one socket would be a corrupt response - while
     * different connections proceed together. `SERVE_CONCURRENCY_LIMIT` bounds the
     * whole server; `qa/T-60/case-01-serve-queue.test.mjs` pins it and the three other
     * properties (per-key serialisation, FIFO, a failure does not jam the queue).
     */
    private serveQueue: ServeQueue = new ServeQueue(SERVE_CONCURRENCY_LIMIT);
    /** T-20: the real dist bundle is packed into `rawfile/standalone/`, so it is served. */
    private standalone: boolean = true;

    constructor(context: common.UIAbilityContext) {
        this.context = context;
    }

    /**
     * Binds `127.0.0.1` on `LOOPBACK_PORT` and starts answering. Returns the port,
     * or 0 when the server could not start - the caller must report that as a
     * failed measurement, never as "the origin does not work".
     */
    async start(): Promise<number> {
        let server: socket.TCPSocketServer | null = null;
        try {
            server = socket.constructTCPSocketServerInstance();
        } catch (error) {
            this.reportFailure('construct', error);
            return 0;
        }
        try {
            server.on('connect', (connection: socket.TCPSocketConnection) => {
                this.onConnection(connection);
            });
            await server.listen({
                address: '127.0.0.1',
                family: 1,
                port: LOOPBACK_PORT
            });
            const address: socket.NetAddress = await server.getLocalAddress();
            this.server = server;
            this.portNumber = address.port ?? 0;
            if (this.portNumber !== LOOPBACK_PORT) {
                // A different port would be a different origin, i.e. a different,
                // empty database. Refuse it instead of losing the user's notes.
                console.error('[HTTP-ERROR] stage=listen code=-1 msg=asked for port ' + LOOPBACK_PORT +
                    ' but the system bound ' + this.portNumber + ' - a different port is a different origin');
                this.server = null;
                this.portNumber = 0;
                try {
                    await server.close();
                } catch (ignored) {
                    // Nothing usable was listening.
                }
                return 0;
            }
            console.info('[HTTP] listening pid=' + process.pid + ' uptime=' + process.uptime() +
                ' address=' + address.address + ' port=' + this.portNumber);
            this.startIdleSweep();
            return this.portNumber;
        } catch (error) {
            try {
                await server.close();
            } catch (ignored) {
                // Nothing was listening, so there is nothing to release.
            }
            this.reportFailure('listen', error);
            return 0;
        }
    }

    port(): number {
        return this.portNumber;
    }

    requestCount(): number {
        return this.requests;
    }

    async stop(): Promise<void> {
        this.stopIdleSweep();
        const open: Array<socket.TCPSocketConnection> = this.connections;
        this.connections = [];
        for (const connection of open) {
            try {
                await connection.close();
            } catch (ignored) {
                // Already closed by the peer.
            }
        }
        this.sessions.clear();
        const server = this.server;
        this.server = null;
        if (server !== null) {
            try {
                await server.close();
                console.info('[HTTP] stopped requests=' + this.requests);
            } catch (error) {
                this.reportFailure('stop', error);
            }
        }
    }

    private onConnection(connection: socket.TCPSocketConnection): void {
        if (!mayAcceptConnection(this.connections.length)) {
            // Contract §Rules 10: a 33rd connection is closed immediately, so a
            // local client cannot exhaust the app by opening sockets in a loop.
            console.error('[HTTP-ERROR] stage=accept code=-1 msg=connection refused, ' +
                this.connections.length + ' already open (limit ' + MAX_CONNECTIONS + ')');
            try {
                connection.close();
            } catch (ignored) {
                // Never established far enough to close.
            }
            return;
        }
        this.connections.push(connection);
        const id: number = connection.clientId;
        // One session per connection, built from the contract's own two numbers: the head cap and
        // the 10 s idle rule live in `serve-plan.ts` and are never repeated as literals here.
        this.sessions.set(id, new HttpSession(Date.now(), {
            maxHeadBytes: MAX_REQUEST_HEAD_BYTES,
            idleMs: CONNECTION_IDLE_TIMEOUT_MS
        }));
        console.info('[HTTP] connection state=open id=' + id + ' open=' + this.connections.length);
        connection.on('message', (info: socket.SocketMessageInfo) => {
            this.onMessage(connection, info);
        });
        // The table used to keep dead connections forever: every request path that
        // ended here leaked one entry plus its buffer. Both callbacks now release it.
        connection.on('close', () => {
            this.forget(connection, 'peer');
        });
        connection.on('error', (error: BusinessError) => {
            console.error('[HTTP-ERROR] connection code=' + error.code + ' msg=' + safeLogText(error.message));
            this.forget(connection, 'error');
        });
    }

    /**
     * Drops every trace of one connection: table entry, request loop, idle clock.
     *
     * `reason` is what the connection log says ended it, and the request count is the number this
     * task's evidence reads to answer "how many requests did one connection carry". The call is
     * idempotent: closing a socket ourselves makes the platform fire `close` afterwards, and a
     * second `state=close` line for one connection would double every count in that evidence.
     */
    private forget(connection: socket.TCPSocketConnection, reason: string): void {
        const id: number = connection.clientId;
        const session: HttpSession | undefined = this.sessions.get(id);
        const index: number = this.connections.indexOf(connection);
        if (index >= 0) {
            this.connections.splice(index, 1);
        }
        if (session === undefined) {
            return;
        }
        this.sessions.delete(id);
        console.info('[HTTP] connection state=close id=' + id + ' requests=' + session.served() +
            ' open=' + this.connections.length + ' reason=' + reason);
    }

    private startIdleSweep(): void {
        this.stopIdleSweep();
        this.sweeper = setInterval(() => {
            this.sweepIdle();
        }, IDLE_SWEEP_INTERVAL_MS);
    }

    private stopIdleSweep(): void {
        if (this.sweeper !== 0) {
            clearInterval(this.sweeper);
            this.sweeper = 0;
        }
    }

    /**
     * Contract §Rules 10: an idle connection is dropped after 10 seconds.
     *
     * The clock is the session's, so "idle" means the same thing on a connection that has answered
     * ten requests as on one that has answered none: no bytes and no finished answer for 10 s.
     */
    private sweepIdle(): void {
        const now: number = Date.now();
        const stale: Array<socket.TCPSocketConnection> = [];
        for (const connection of this.connections) {
            const session: HttpSession | undefined = this.sessions.get(connection.clientId);
            if (session === undefined || session.idleExpired(now)) {
                stale.push(connection);
            }
        }
        for (const connection of stale) {
            console.info('[HTTP] idle timeout, closing connection id=' + connection.clientId);
            this.release(connection, 'idle');
        }
    }

    /**
     * Feeds one connection's bytes to its request loop, then serves whatever that loop has ready.
     *
     * The loop owns the buffer, the scan position and the body skip (T-62); this method only
     * decodes and pumps. Request heads are ASCII, so decoding each chunk on its own is safe, and a
     * body is never read as a body - the loop skips it by `Content-Length`.
     */
    private onMessage(connection: socket.TCPSocketConnection, info: socket.SocketMessageInfo): void {
        const session: HttpSession | undefined = this.sessions.get(connection.clientId);
        if (session === undefined) {
            return;
        }
        let chunk: string = '';
        try {
            const decoder: util.TextDecoder = util.TextDecoder.create('utf-8', { ignoreBOM: true });
            chunk = decoder.decodeToString(new Uint8Array(info.message));
        } catch (error) {
            this.reportFailure('decode', error);
            this.release(connection, 'decode');
            return;
        }
        session.feed(chunk, Date.now());
        // `claimTooLarge()` and not a flag to read: the request loop caps a head at 8 KB, and the
        // 400 for it must be written EXACTLY ONCE per connection. Claiming closes the loop, so a
        // chunk that arrives while that 400 is itself being written says `false` here - otherwise it
        // would start a second answer beside the one in flight, which is two responses interleaved
        // on one socket and a 400 storm from one abusive client (review finding).
        if (session.claimTooLarge()) {
            // Contract §Rules 10, unchanged: the head is capped at 8 KB. There is no request to
            // answer and no boundary to resume from, so this answer closes the connection.
            console.error('[HTTP-ERROR] stage=head code=400 msg=request head over ' +
                MAX_REQUEST_HEAD_BYTES + ' bytes');
            const body: Uint8Array = new util.TextEncoder().encodeInto('bad request: request head too large');
            this.sendBytes(connection, 'GET', STATUS_BAD_REQUEST, 'text/plain; charset=utf-8',
                CACHE_NO_CACHE, body, false);
            return;
        }
        this.pump(connection);
    }

    /**
     * Serves every request the connection's loop has ready, one at a time.
     *
     * The loop refuses to hand out a second request while the first answer is unwritten, so this is
     * a loop that usually runs once: it takes one request, enqueues it under this connection's key,
     * and is called again from `answerWritten()` when that answer is done. A pipelined request may
     * already be sitting in the loop's buffer at that point, which is why the call exists at all.
     */
    private pump(connection: socket.TCPSocketConnection): void {
        const session: HttpSession | undefined = this.sessions.get(connection.clientId);
        if (session === undefined) {
            return;
        }
        const request: SessionRequest | null = session.next(Date.now());
        if (request !== null) {
            this.enqueue(connection, request);
            return;
        }
        if (session.closed()) {
            // The loop ended the connection itself (a body whose declared length cannot be framed).
            this.release(connection, 'framing');
        }
    }

    /**
     * Hands one complete request head to the scheduler (T-60).
     *
     * The serialisation key is the CONNECTION id, never the request: see
     * `ServeQueue` for why the old "one serial queue per server" was replaced. An
     * error a plan or a write lets escape is logged here, in the same shape the old
     * promise chain logged it, so a failing request is still visible in hilog even
     * though it no longer breaks the queue behind it.
     */
    private enqueue(connection: socket.TCPSocketConnection, request: SessionRequest): void {
        const key: string = '' + connection.clientId;
        this.serveQueue.run(key, (): Promise<void> => {
            return this.respond(connection, request);
        }).catch((error: Object) => {
            const err = error as BusinessError;
            console.error('[HTTP-ERROR] queue code=' + err.code + ' msg=' + err.message);
        });
    }

    private async respond(connection: socket.TCPSocketConnection, request: SessionRequest): Promise<void> {
        const requestText: string = request.head;
        const requestLine: string = AssetHttpServer.firstLine(requestText);
        const method: string = AssetHttpServer.partOf(requestLine, 0);
        const target: string = AssetHttpServer.partOf(requestLine, 1);
        // Same shape as the scheme route's log, so the two routes' evidence can
        // be compared line by line (contract §Threading). Everything that came off
        // the wire is flattened first: a request line carrying CR/LF would
        // otherwise append a second, forged hilog line - and the `sw-missing` count
        // is part of this task's evidence.
        // `conn=` is the connection id the request arrived on: it is what turns this log into
        // "how many requests did one connection carry" (T-62's evidence), and it is written before
        // `method=` so `url=` stays the last field every existing parser expects.
        console.info('[HTTP] start pid=' + process.pid + ' uptime=' + process.uptime() +
            ' ts=' + Date.now() + ' conn=' + connection.clientId +
            ' method=' + safeLogText(method) + ' url=' + safeLogText(target));
        if (method === '' || target === '') {
            console.error('[HTTP-ERROR] unparsable request line=' + safeLogText(requestLine));
            this.release(connection, 'unparsable');
            return;
        }
        // Whether this connection may carry another request after this answer. The loop resolved
        // the client's side of it (a `Connection: close`, HTTP/1.0, an unframeable body); the answer
        // adds only its own: an answer this server could not produce normally closes the
        // connection, which is the old `Connection: close` rule keeping its meaning on every error
        // path. Only a 200 is repeated on - the response is delimited by `Content-Length`.
        const repeatable: boolean = request.keepAlive;

        // Contract C1 `403 bad host`. A page on another origin that resolves its own
        // name to 127.0.0.1 still sends its own name in `Host` (DNS rebinding), so
        // the header must be exactly the origin this process writes. Compared
        // character for character on purpose: `127.0.0.1:19281,evil.example` is
        // refused rather than "repaired" into a match by a parser.
        if (!hostHeaderAccepted(requestText, loopbackHostHeader(this.portNumber))) {
            console.error('[HTTP] bad host, refusing request: ' + safeLogText(hostHeaderValue(requestText)));
            const rejected: Uint8Array = new util.TextEncoder().encodeInto(HOST_FORBIDDEN_BODY);
            await this.sendBytes(connection, method, STATUS_FORBIDDEN, 'text/plain; charset=utf-8',
                CACHE_NO_CACHE, rejected, false);
            return;
        }

        const bytesCache: Map<string, Uint8Array> = new Map<string, Uint8Array>();
        const exists = (rawfilePath: string): boolean => {
            try {
                const bytes: Uint8Array = this.context.resourceManager.getRawFileContentSync(rawfilePath);
                bytesCache.set(rawfilePath, bytes);
                return true;
            } catch (error) {
                const err = error as BusinessError;
                if (err.code === RAW_FILE_INVALID_PATH) {
                    // The only documented "absent" answer for this overload.
                    return false;
                }
                // Anything else is a real read failure and must reach the contract's
                // 500 row. Swallowing it here made that row dead code on the device.
                throw new Error('rawfile read failed with code ' + err.code);
            }
        };
        const plan: ServePlan = planServe(target, method, {
            standalone: this.standalone,
            exists: exists,
            // The product never serves the probe subtree on its own origin, so a
            // probe service worker cannot take the product's requests over
            // (contract §Rules 9).
            probeServed: !this.standalone
        });
        this.requests++;
        console.info('[HTTP] request n=' + this.requests + ' method=' + safeLogText(method) + ' path=' +
            safeLogText(AssetHttpServer.pathOf(target)) + ' status=' + plan.status +
            ' file=' + plan.rawfilePath + ' bytes=' + (bytesCache.get(plan.rawfilePath)?.length ?? 0));
        if (plan.status === STATUS_NOT_FOUND && isChannelAPath(target)) {
            // Contract §Rules 8 / ADR 0009: channel A is the page's Service Worker's
            // to answer. Reaching this line means that worker is not registered - the
            // page itself can still look perfect while every image and font is
            // broken, so this line is the only thing pointing at the real cause.
            console.error('[HTTP] sw-missing ' + safeLogText(target));
        }

        let body: Uint8Array = new Uint8Array(0);
        if (plan.status === STATUS_READ_FAILED) {
            // The contract's `<message>` is not allowed to carry an internal path
            // back to the caller; `plan.body` is built from the thrown message,
            // which is already path-free.
            body = new util.TextEncoder().encodeInto(plan.body);
            await this.sendBytes(connection, method, STATUS_READ_FAILED, plan.mimeType, plan.cacheControl,
                body, false);
            return;
        }
        if (plan.status === 200) {
            const bytes: Uint8Array | undefined = bytesCache.get(plan.rawfilePath);
            if (bytes === undefined) {
                // The map said readable but the bytes are gone: that is the 500 case.
                await this.sendText(connection, method, STATUS_READ_FAILED, 'text/plain; charset=utf-8',
                    'read failed: rawfile bytes unavailable');
                return;
            }
            body = bytes;
        } else {
            body = new util.TextEncoder().encodeInto(plan.body);
        }
        const contentType: string = plan.status === 200 ? plan.mimeType
            : (plan.mimeType.length > 0 ? plan.mimeType : 'text/plain; charset=utf-8');
        await this.sendBytes(connection, method, plan.status, contentType, plan.cacheControl, body,
            repeatable && plan.status === 200);
    }

    private async sendText(connection: socket.TCPSocketConnection, method: string, status: number,
                           contentType: string, body: string): Promise<void> {
        const bytes: Uint8Array = new util.TextEncoder().encodeInto(body);
        await this.sendBytes(connection, method, status, contentType, 'no-cache', bytes, false);
    }

    /**
     * Writes one answer, and then decides what the connection does next.
     *
     * `keepAlive` is the one thing about a response this task may change: it becomes the
     * `Connection` header value AND the state of the connection's request loop, so the header and
     * the behaviour cannot disagree. Every other byte of the head and the body is the same bytes
     * this method wrote before T-62 (DoD 3).
     */
    private async sendBytes(connection: socket.TCPSocketConnection, method: string, status: number,
                            contentType: string, cacheControl: string, body: Uint8Array,
                            keepAlive: boolean): Promise<void> {
        const head: string = 'HTTP/1.1 ' + status + ' ' + AssetHttpServer.reasonOf(status) + '\r\n' +
            'Content-Type: ' + contentType + '\r\n' +
            'Content-Length: ' + body.length + '\r\n' +
            'Cache-Control: ' + cacheControl + '\r\n' +
            'Connection: ' + (keepAlive ? 'keep-alive' : 'close') + '\r\n\r\n';
        const headBytes: Uint8Array = new util.TextEncoder().encodeInto(head);
        let written: boolean = true;
        try {
            if (method.toUpperCase() === 'HEAD' || body.length === 0) {
                await connection.send({ data: AssetHttpServer.exact(headBytes, 0, headBytes.length) });
            } else if (headBytes.length + body.length <= AssetHttpServer.maxChunk()) {
                // Head and body in ONE write, and the reason is measured rather than tidy (T-62).
                //
                // On a REUSED connection, writing them as two sends cost ~41 ms per request: the
                // T-62 cold starts show a median of 41 ms between one request entering `respond()`
                // and the next request arriving on the same socket (255 of 318 gaps between 30 and
                // 70 ms), where the same measure was 2 ms with `Connection: close`. That is Nagle's
                // algorithm holding the body because the head was still unacknowledged, against the
                // peer's delayed ACK - a delay a closed socket never shows, because the FIN flushes
                // the buffer. One write per answer has nothing for Nagle to hold, and the client's
                // next request carries the ACK that the next answer needs.
                //
                // The bytes are the same bytes, in the same order, in one write (contract §Rules 5
                // still holds: `whole` is allocated at exactly this length, so `whole.buffer` is
                // exactly the answer and nothing behind it).
                const whole: Uint8Array = new Uint8Array(headBytes.length + body.length);
                whole.set(headBytes, 0);
                whole.set(body, headBytes.length);
                await connection.send({ data: whole.buffer });
            } else {
                // Past the 1 MB single-write cap, the answer keeps the two-step shape: one write
                // for the head, then full-cap writes of the body.
                await connection.send({ data: AssetHttpServer.exact(headBytes, 0, headBytes.length) });
                let offset: number = 0;
                while (offset < body.length) {
                    const length: number = Math.min(AssetHttpServer.maxChunk(), body.length - offset);
                    // Exactly `length` bytes: subarray().buffer would hand out the
                    // whole underlying buffer (contract §Rules 5).
                    await connection.send({ data: AssetHttpServer.exact(body, offset, length) });
                    offset += length;
                }
            }
        } catch (error) {
            written = false;
            const err = error as BusinessError;
            console.error('[HTTP-ERROR] send code=' + err.code + ' msg=' + err.message + ' status=' + status);
        }
        // A write that failed leaves the client with half an answer: the connection is not reusable,
        // whatever the header already said.
        this.answerWritten(connection, keepAlive && written);
    }

    /**
     * The answer is on the wire: tell the request loop, then serve whatever came in behind it.
     *
     * This is the single place that ends a connection or keeps it. Keeping it is what T-62 is for;
     * ending it is the old `Connection: close` behaviour, now reached only when the answer or the
     * client says so.
     */
    private answerWritten(connection: socket.TCPSocketConnection, keepAlive: boolean): void {
        const session: HttpSession | undefined = this.sessions.get(connection.clientId);
        if (session === undefined) {
            return;
        }
        session.answered(Date.now(), keepAlive);
        if (!keepAlive || session.closed()) {
            this.release(connection, keepAlive ? 'loop-closed' : 'answered-close');
            return;
        }
        this.pump(connection);
    }

    /**
     * Releases a connection: the table entry and its request loop first, then the socket.
     *
     * `reason` goes into the `state=close` line, which is how T-62's evidence says why a connection
     * ended. A peer that has already gone is not a failure - the table entry was the part that
     * mattered, and it is gone by the time the socket close is attempted.
     */
    private release(connection: socket.TCPSocketConnection, reason: string): void {
        this.forget(connection, reason);
        try {
            connection.close().catch((): void => {
                // The peer closed first; the response (if any) was already written.
            });
        } catch (ignored) {
            // Never established far enough to close.
        }
    }

    private reportFailure(stage: string, error: Object): void {
        const err = error as BusinessError;
        console.error('[HTTP-ERROR] stage=' + stage + ' code=' + err.code + ' msg=' +
            safeLogText(err.message ?? String(error)));
    }

    private static maxChunk(): number {
        return 1024 * 1024;
    }

    private static reasonOf(status: number): string {
        if (status === 200) {
            return 'OK';
        }
        if (status === 400) {
            return 'Bad Request';
        }
        if (status === 403) {
            return 'Forbidden';
        }
        if (status === 404) {
            return 'Not Found';
        }
        if (status === 405) {
            return 'Method Not Allowed';
        }
        return 'Internal Server Error';
    }

    private static firstLine(requestText: string): string {
        const end: number = requestText.indexOf('\r\n');
        return end < 0 ? requestText : requestText.substring(0, end);
    }

    /** `GET /probe/index.html?mobile HTTP/1.1` -> "GET" / "/probe/index.html?mobile". */
    private static partOf(requestLine: string, index: number): string {
        const parts: string[] = requestLine.split(' ');
        if (index >= parts.length) {
            return '';
        }
        return parts[index];
    }

    private static pathOf(target: string): string {
        const query: number = target.indexOf('?');
        return query < 0 ? target : target.substring(0, query);
    }

    /**
     * Exactly `length` bytes, in the form contract §Rules 5 writes out verbatim.
     * `subarray().buffer` would hand the engine the whole underlying buffer.
     */
    private static exact(bytes: Uint8Array, offset: number, length: number): ArrayBuffer {
        return new Uint8Array(bytes.buffer, bytes.byteOffset + offset, length).slice().buffer;
    }
}
