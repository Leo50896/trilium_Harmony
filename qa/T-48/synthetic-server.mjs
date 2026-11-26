#!/usr/bin/env node
// Synthetic sync server for T-48 (`docs/tasks/tasks.md` v66, the `## T-48` row; design
// `docs/design/delivery-chunking-2026-11-19.md` §14.8.1).
//
// What it is for: the bridge, not the sync protocol. It answers just enough of `/api/*` that the
// engine's pull loop will ask for `/api/sync/changed` and keep asking, so the host has big answers
// to deliver in 4 MiB frames and the page has bodies to reassemble. Everything it serves is made of
// one verifiable shape, so a body that arrives with a segment missing, repeated or out of order is
// visible in the body itself and not only in its length.
//
// The body: consecutive 8-character hex words, each one the next index of the stream
// (`00000000`, `00000001`, …). One response's words continue where the request before it stopped, and
// the first index of every response is stamped in `x-synthetic-word0` and in the log line.
//
// Two shapes:
//   --shape json  one JSON object shaped like the engine's own changes response: `entityChanges`
//                 (erase changes only, so the apply step writes no entity row), `lastEntityChangeId`,
//                 `outstandingPullCount`, and the bulk inside each record's `entity.content` — the
//                 field the engine's own batch budget reads, so a real pull applies one batch at a
//                 time instead of 60 responses at once.
//   --shape raw   the hex stream alone, which is what the bridge hands the page as `body`.
//
// What it does NOT do, and the evidence says so: it never writes an entity, so nothing applies into
// the library (`apply` is the upstream engine's job and is out of this task's reach); it has no
// schema of its own, no push conflict resolution, and no content-hash sectors.
//
// Zero dependencies, Node only. Usage:
//   node qa/T-48/synthetic-server.mjs --port 8099 --mode single --bytes 60000000 --shape json
//   node qa/T-48/synthetic-server.mjs --port 8099 --mode multi --total 500000000 --chunk 8000000
//
// Flags: --port (0 lets the OS pick, the bound port is printed), --mode single|multi, --bytes (single
// mode body size), --total (multi mode total bytes), --chunk (multi mode bytes per response),
// --shape json|raw, --sync-version (the protocol version the client insists on).

import http from 'node:http';
import { createHash, randomBytes } from 'node:crypto';

const MIB = 1024 * 1024;
const ENTRY_MAX_CHARS = MIB;

function parseArgs(argv) {
    const args = {
        port: 8099,
        mode: 'single',
        bytes: 60000000,
        total: 500000000,
        chunk: 8000000,
        shape: 'json',
        syncVersion: 41
    };
    for (let index = 0; index < argv.length; index++) {
        const flag = argv[index];
        const value = argv[index + 1];
        switch (flag) {
            case '--port': args.port = Number(value); index++; break;
            case '--mode': args.mode = value; index++; break;
            case '--bytes': args.bytes = Number(value); index++; break;
            case '--total': args.total = Number(value); index++; break;
            case '--chunk': args.chunk = Number(value); index++; break;
            case '--shape': args.shape = value; index++; break;
            case '--sync-version': args.syncVersion = Number(value); index++; break;
            case '--help':
                console.log('usage: synthetic-server.mjs [--port n] [--mode single|multi] [--bytes n] '
                    + '[--total n] [--chunk n] [--shape json|raw] [--sync-version n]');
                process.exit(0);
                break;
            default:
                console.error(`[synthetic-server] unknown flag: ${flag}`);
                process.exit(2);
        }
    }
    if (args.mode !== 'single' && args.mode !== 'multi') {
        console.error(`[synthetic-server] --mode must be single or multi, not ${args.mode}`);
        process.exit(2);
    }
    if (args.shape !== 'json' && args.shape !== 'raw') {
        console.error(`[synthetic-server] --shape must be json or raw, not ${args.shape}`);
        process.exit(2);
    }
    for (const key of ['bytes', 'total', 'chunk']) {
        if (!Number.isFinite(args[key]) || args[key] <= 0) {
            console.error(`[synthetic-server] --${key} must be a positive number`);
            process.exit(2);
        }
    }
    return args;
}

const args = parseArgs(process.argv.slice(2));

/** `plan` is the multi-mode arithmetic, printed once at startup so a reader can check the DoD numbers. */
const plan = args.mode === 'multi'
    ? {
        responses: Math.ceil(args.total / args.chunk),
        chunk: args.chunk,
        last: args.total - args.chunk * (Math.ceil(args.total / args.chunk) - 1)
    }
    : { responses: 1, chunk: args.bytes, last: args.bytes };

/**
 * One 8-character hex word of the verifiable stream.
 *
 * The index is taken modulo 2^32 so a very long run keeps producing eight digits: at 8 characters a
 * word, any real run stays far inside that range, and wrapping is still detectable because the value
 * stops being one higher than the word before it.
 */
function hexWord(index) {
    return (index >>> 0).toString(16).padStart(8, '0');
}

/**
 * `length` characters of the stream, starting at word `word0`, as consecutive hex words.
 *
 * A partial last word is cut, not padded: the reader checks the whole words and the first index, and
 * the two are enough to see a segment that is missing, repeated or out of order.
 */
function streamText(word0, length) {
    const words = [];
    let filled = 0;
    let index = word0;
    while (filled < length) {
        const word = hexWord(index++);
        words.push(word);
        filled += word.length;
    }
    return words.join('').slice(0, length);
}

/** The state one server run carries across requests. */
const state = {
    /** The index the next response's first word gets. Advanced by every body actually served. */
    word0: 0,
    /** Bytes of body served in multi mode, against `--total`. */
    served: 0,
    /** The largest `lastEntityChangeId` any answer has carried. `/api/sync/check` reports it. */
    lastReturnedCursor: 0,
    /** The client's cursor as of the last `/api/sync/changed`. */
    cursor: 0,
    requests: 0
};

/**
 * The `entityChanges` records of a JSON body: one per `ENTRY_MAX_CHARS` of padding, every one an erase.
 *
 * An erase carries no entity row to write, so the apply step of the engine deletes a note id that never
 * existed and moves on — the pull still walks its cursor and batches by size, which is what this server
 * is here to exercise, while the library stays untouched.
 */
function buildChangesResponse(totalChars, word0, cursor, outstanding) {
    const entryCount = Math.max(1, Math.ceil((totalChars - 512) / (ENTRY_MAX_CHARS + 320)));
    const entries = [];
    for (let index = 0; index < entryCount; index++) {
        const id = `synthetic-${cursor}-${index}`;
        entries.push({
            entityChange: {
                entityName: 'notes',
                entityId: id,
                hash: createHash('sha1').update(id).digest('hex'),
                isErased: true,
                utcDateChanged: '2026-11-20 00:00:00.000Z',
                changeId: id,
                componentId: 'NA',
                instanceId: 'synthetic-server',
                isSynced: true
            },
            entity: { noteId: id, content: '' }
        });
    }

    const shell = { entityChanges: entries, lastEntityChangeId: cursor, outstandingPullCount: outstanding };

    // The wrapper is measured with empty contents and the padding is what is left, so the response text
    // is exactly `totalChars` characters: the frame count the evidence records is that number's. Hex
    // needs no escaping, so the size of the filled body follows from that measurement alone.
    const overhead = JSON.stringify(shell).length;
    const paddingTotal = totalChars - overhead;
    if (paddingTotal <= 0) {
        throw new Error(`a JSON body of ${totalChars} characters cannot hold the wrapper (${overhead})`);
    }

    // Every record but the last holds whole words, so a reader can check any record on its own; the last
    // one takes the remainder and its final word may be cut in half.
    const perEntry = Math.floor(paddingTotal / entryCount / 8) * 8;
    let assigned = 0;
    let text = '';
    let word = word0;
    for (const [index, entry] of entries.entries()) {
        const length = index === entries.length - 1 ? paddingTotal - assigned : perEntry;
        entry.entity.content = streamText(word, length);
        word += Math.floor(length / 8);
        assigned += length;
        text += entry.entity.content;
    }

    const body = JSON.stringify(shell);
    if (body.length !== totalChars) {
        throw new Error(`the JSON body is ${body.length} characters, not the ${totalChars} asked for`);
    }
    return { body, padding: text };
}

function sendJson(response, status, value, headers = {}) {
    const body = JSON.stringify(value);
    response.writeHead(status, {
        'content-type': 'application/json',
        'content-length': Buffer.byteLength(body),
        ...headers
    });
    response.end(body);
}

/** One `/api/sync/changed` answer, in whichever mode the run was started with. */
function serveChanged(request, response, url) {
    const cursor = Number(url.searchParams.get('lastEntityChangeId') ?? 0) || 0;
    state.cursor = cursor;

    let totalChars;
    let lastCursor;
    let outstanding;
    if (args.mode === 'single') {
        totalChars = args.bytes;
        lastCursor = cursor;
        outstanding = 0;
    } else {
        const remaining = args.total - state.served;
        totalChars = Math.min(args.chunk, remaining);
        lastCursor = cursor + 1;
        outstanding = Math.max(0, Math.ceil(remaining / args.chunk) - 1);
    }

    // An empty answer is what tells the engine's pull loop it is caught up: in multi mode once the
    // announced total is spent, and in single mode after the one big body (that mode's whole point is
    // one response, so repeating it would only measure the same thing twice).
    const spent = args.mode === 'multi' ? state.served >= args.total : state.served > 0;
    if (spent) {
        console.log(`[synthetic-server] #${state.requests} catch-up lastEntityChangeId=${cursor}`);
        sendJson(response, 200, { entityChanges: [], lastEntityChangeId: cursor, outstandingPullCount: 0 });
        return;
    }

    const word0 = state.word0;
    let body;
    let paddingChars;
    if (args.shape === 'json') {
        const built = buildChangesResponse(totalChars, word0, lastCursor, outstanding);
        body = built.body;
        paddingChars = built.padding.length;
    } else {
        body = streamText(word0, totalChars);
        paddingChars = body.length;
    }

    state.word0 += Math.floor(paddingChars / 8);
    state.served += totalChars;
    state.lastReturnedCursor = lastCursor;

    const digest = createHash('sha256').update(body).digest('hex');
    console.log(`[synthetic-server] #${state.requests} GET /api/sync/changed chars=${body.length} `
        + `padding=${paddingChars} word0=${word0} lastEntityChangeId=${lastCursor} sha256=${digest}`);
    response.writeHead(200, {
        'content-type': args.shape === 'json' ? 'application/json' : 'text/plain',
        'content-length': Buffer.byteLength(body),
        'x-synthetic-bytes': String(body.length),
        'x-synthetic-padding': String(paddingChars),
        'x-synthetic-word0': String(word0),
        'x-synthetic-sha256': digest
    });
    response.end(body);
}

const server = http.createServer((request, response) => {
    state.requests++;
    const url = new URL(request.url, `http://127.0.0.1:${args.port}`);
    const route = url.pathname.replace(/\/+$/, '') || '/';

    if (request.method === 'GET' && route === '/api/setup/status') {
        console.log(`[synthetic-server] #${state.requests} GET /api/setup/status`);
        sendJson(response, 200, { isInitialized: true, schemaExists: true, syncVersion: args.syncVersion });
        return;
    }
    if (route === '/api/setup/sync-seed') {
        // Only reached when a client decides its server has no seed; a fresh client database asks for
        // it, and any answer that carries the two options lets the wizard past this step.
        console.log(`[synthetic-server] #${state.requests} ${request.method} /api/setup/sync-seed`);
        sendJson(response, request.method === 'GET' ? 200 : 204, {
            syncVersion: args.syncVersion,
            options: [
                { name: 'documentId', value: 'syntheticDocumentId' },
                { name: 'documentSecret', value: randomBytes(32).toString('hex') }
            ]
        });
        return;
    }
    if (route === '/api/login/sync') {
        console.log(`[synthetic-server] #${state.requests} POST /api/login/sync`);
        sendJson(response, 200, {
            instanceId: 'synthetic-server-instance',
            maxEntityChangeId: state.lastReturnedCursor
        }, { 'set-cookie': 'trilium.sid=synthetic; Path=/; HttpOnly' });
        return;
    }
    if (route === '/api/sync/changed') {
        serveChanged(request, response, url);
        return;
    }
    if (route === '/api/sync/check') {
        // Every sector agrees, and the server holds nothing the client has not pulled: the content check
        // then has nothing to re-queue and the sync run ends instead of looping another round.
        console.log(`[synthetic-server] #${state.requests} GET /api/sync/check`);
        sendJson(response, 200, { maxEntityChangeId: state.lastReturnedCursor, entityHashes: {} });
        return;
    }
    if (route === '/api/sync/update') {
        console.log(`[synthetic-server] #${state.requests} PUT /api/sync/update`);
        sendJson(response, 200, {});
        return;
    }
    if (route === '/api/sync/finished' || route.startsWith('/api/sync/queue-sector') || route === '/api/sync/check-entity-changes') {
        console.log(`[synthetic-server] #${state.requests} ${request.method} ${route}`);
        response.writeHead(204);
        response.end();
        return;
    }
    if (route === '/') {
        sendJson(response, 200, { service: 'synthetic-server', mode: args.mode, shape: args.shape });
        return;
    }

    console.log(`[synthetic-server] #${state.requests} ${request.method} ${route} -> 200 {}`);
    sendJson(response, 200, {});
});

server.listen(args.port, '127.0.0.1', () => {
    console.log(`[synthetic-server] listening port=${server.address().port} mode=${args.mode} shape=${args.shape} `
        + `bytes=${args.bytes} total=${args.total} chunk=${args.chunk} syncVersion=${args.syncVersion}`);
    if (args.mode === 'multi') {
        console.log(`[synthetic-server] plan responses=${plan.responses} chunk=${plan.chunk} last=${plan.last}`);
    }
});
