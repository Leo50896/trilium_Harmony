// Task: T-60 (job `split-600`) - the loopback HTTP server answers one request at a time
// because `enqueue()` chains every request onto one `this.queue`. ADR 0001 replaces that
// with a bounded scheduler: one request at a time PER CONNECTION, several connections at
// once, a fixed global ceiling, and nothing dropped when the ceiling is reached.
//
// Traceability: `docs/tasks/tasks.md` v1, T-60's DoD items 1 and 2:
//   1. the scheduler is unit-testable - a pure module Node can load - and this case pins the
//      four properties: the global ceiling (never more than N running at once), one key
//      serialised (a key's second task never starts before its first ends), FIFO (tasks wait
//      when the ceiling is full and are released in enqueue order), and one failing task does
//      not jam the queue;
//   2. the ceiling is a NAMED constant, and this case pins its value.
//
// The four properties are observed the only way a test can observe them honestly: from
// OUTSIDE the scheduler, through the tasks it starts. A task records that it started, then
// awaits a gate the case opens by hand, so "how many were running at once" is a fact about
// the case's own log rather than a number the module reports about itself.
//
// A note on the fourth property's shape: strict head-of-line order would deadlock the very
// thing this change exists for - a queued task whose own key is busy can never start until its
// predecessor ends, so holding everything behind it would restore the old one-at-a-time
// server. "FIFO" here therefore means what a bounded scheduler has to mean: among tasks that
// are free to start, release follows the enqueue order.
//
// **DoD 2 ("the server is wired to it") has no runtime witness, so it is checked as source text.**
// The scheduler can be perfect and still be attached to nothing: putting `enqueue()` back to
// `this.queue = this.queue.then(...)` left the whole suite green, because a host file has no unit
// test of its own and, as T-60's evidence document records, the device log cannot show two answers
// overlapping (`G67`). So the last two cases read `AssetHttpServer.ets` and pin the wiring - exactly
// one `this.serveQueue.run(`, inside `enqueue()`, keyed by the connection id, with `respond()` reached
// from there and nowhere else, and the old promise chain gone. The precedent is
// `qa/T-04b/case-03-host-owns-no-api.test.mjs`, which reads the same file for the same reason.
//
// `QA_T60_SERVER` points these two cases at a copy of the host file, so the red run recorded in
// `<job folder>/T-60-red.md` can hand them the OLD shape inside a throwaway copy under %TEMP%
// instead of editing this repository to show a red.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { ServeQueue, SERVE_CONCURRENCY_LIMIT } from '../../entry/src/main/ets/core/serve-queue.ts';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, '..', '..');

/** The host file under test: this repository's, or the copy `QA_T60_SERVER` hands in. */
const SERVER = process.env.QA_T60_SERVER
    ? resolve(process.env.QA_T60_SERVER)
    : join(repoRoot, 'entry', 'src', 'main', 'ets', 'host', 'AssetHttpServer.ets');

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

/**
 * The `{...}` body of the one method named `name`, found by counting braces from the opening one.
 *
 * A slice "from `enqueue(` to the next method" would have to guess what a method declaration looks
 * like; the brace count does not. It counts braces inside string literals too - `enqueue()` has none,
 * and if a later edit adds one this helper slices short and the assertions below fail loudly rather
 * than passing over a hole.
 */
function methodBody(text, name) {
    const at = text.indexOf('private ' + name + '(');
    assert.notEqual(at, -1, 'AssetHttpServer has no `private ' + name + '(` at all, so the wiring cannot be in it');
    const open = text.indexOf('{', at);
    assert.notEqual(open, -1, 'the declaration of ' + name + '() has no body');
    let depth = 0;
    for (let i = open; i < text.length; i++) {
        if (text[i] === '{') {
            depth++;
        } else if (text[i] === '}') {
            depth--;
            if (depth === 0) {
                return text.substring(open + 1, i);
            }
        }
    }
    throw new Error('the braces after ' + name + '() never closed');
}

/** Lets every pending microtask and one macrotask turn run, so "nothing else started" is a real reading. */
function tick() {
    return new Promise((resolve) => {
        setTimeout(resolve, 0);
    });
}

/** A gate the case opens by hand: `open()` releases every task waiting on it. */
function makeGate() {
    let open;
    const gate = new Promise((resolve) => {
        open = resolve;
    });
    return { gate, open };
}

// ---------------------------------------------------------------------------
// DoD 2: the ceiling is a named constant, and it is the one the ADR allows.
// ---------------------------------------------------------------------------

test('DoD 2: SERVE_CONCURRENCY_LIMIT is one named number inside the 6-32 band ADR 0001 allows, and it is 16', () => {
    // Two things are pinned, and they are not the same thing: the BAND a legal value must sit in
    // (6-32), and the VALUE chosen inside it (16).
    //
    // The band is not arbitrary. The page asks for 153 chunks over its own connection pool, which
    // an HTTP/1.1 client keeps at about 6 per origin, so a ceiling BELOW 6 would still serialise
    // the batch; a ceiling above MAX_CONNECTIONS (32, serve-plan.ts) could never be reached, which
    // would make the number a decoration instead of a bound.
    assert.equal(typeof SERVE_CONCURRENCY_LIMIT, 'number',
        'the ceiling must be a named number, got ' + typeof SERVE_CONCURRENCY_LIMIT);
    assert.equal(Number.isInteger(SERVE_CONCURRENCY_LIMIT), true,
        'the ceiling must be a whole number, got ' + SERVE_CONCURRENCY_LIMIT);
    assert.equal(SERVE_CONCURRENCY_LIMIT, 16,
        'the ceiling is 16, chosen inside the 6-32 band: above the browser\'s ~6 sockets per origin, ' +
        'below MAX_CONNECTIONS 32. Got ' + SERVE_CONCURRENCY_LIMIT);
});

// ---------------------------------------------------------------------------
// DoD 1a: the global ceiling - never more than N running at once.
// ---------------------------------------------------------------------------

test('DoD 1: the queue never runs more tasks at once than its ceiling, and none is dropped', async () => {
    const { gate, open } = makeGate();
    let running = 0;
    let peak = 0;
    const started = [];

    const queue = new ServeQueue(3);
    const runs = [];
    for (let i = 0; i < 8; i++) {
        runs.push(queue.run('k' + i, async () => {
            started.push(i);
            running++;
            peak = Math.max(peak, running);
            await gate;
            running--;
        }));
    }

    assert.deepEqual(started, [0, 1, 2],
        'with a ceiling of 3 exactly three tasks may be running before any of them ends, got ' + started);
    assert.equal(peak, 3, 'the peak must be the ceiling exactly, got ' + peak);

    open();
    await Promise.all(runs);

    assert.deepEqual(started, [0, 1, 2, 3, 4, 5, 6, 7],
        'every task runs exactly once, released in enqueue order, got ' + started);
    assert.equal(peak, 3, 'the ceiling still held after the queue refilled, got peak ' + peak);
});

// ---------------------------------------------------------------------------
// DoD 1b: one key is serialised - a connection is never answered twice at once.
// ---------------------------------------------------------------------------

test('DoD 1: a key\'s second task never starts before the first one ends', async () => {
    const first = makeGate();
    const log = [];

    const queue = new ServeQueue(4);
    const a = queue.run('c1', async () => {
        log.push('a-start');
        await first.gate;
        log.push('a-end');
    });
    const b = queue.run('c1', async () => {
        log.push('b-start');
    });

    await tick();
    assert.deepEqual(log, ['a-start'],
        'the second task of one key must not start while the first is running, got ' + log);

    first.open();
    await a;
    await b;
    assert.deepEqual(log, ['a-start', 'a-end', 'b-start'],
        'the second task starts only after the first ends, got ' + log);
});

test('DoD 1: a key whose task is running does not hold up a different key', async () => {
    // The reason the property above is per key and not per queue: 153 requests over a handful
    // of connections, and every one of them must be able to proceed while another connection
    // is being answered.
    const long = makeGate();
    const log = [];

    const queue = new ServeQueue(2);
    const a = queue.run('c1', async () => {
        log.push('a-start');
        await long.gate;
        log.push('a-end');
    });
    // Queued behind a busy key, and it must not become a wall for `c2`.
    const a2 = queue.run('c1', async () => {
        log.push('a2-start');
    });
    const other = queue.run('c2', async () => {
        log.push('c2-start');
    });

    await tick();
    assert.deepEqual(log, ['a-start', 'c2-start'],
        'a free key must start even though a busy key has a task queued ahead of it, got ' + log);

    long.open();
    await Promise.all([a, a2, other]);
    assert.deepEqual(log, ['a-start', 'c2-start', 'a-end', 'a2-start'],
        'and the busy key still stays serialised, got ' + log);
});

// ---------------------------------------------------------------------------
// DoD 1c: FIFO - a full ceiling queues, and release follows the enqueue order.
// ---------------------------------------------------------------------------

test('DoD 1: with one slot, tasks are released in exactly the order they were enqueued', async () => {
    const order = [];
    const queue = new ServeQueue(1);

    const runs = [];
    for (let i = 0; i < 6; i++) {
        runs.push(queue.run('k' + i, async () => {
            order.push(i);
            // A turn of the event loop between start and end, so a scheduler that swapped the
            // order could actually be caught doing it.
            await tick();
        }));
    }
    await Promise.all(runs);

    assert.deepEqual(order, [0, 1, 2, 3, 4, 5],
        'one slot means one task at a time, in enqueue order, got ' + order);
});

// ---------------------------------------------------------------------------
// DoD 1d: one failing task does not jam the queue.
// ---------------------------------------------------------------------------

test('DoD 1: a task that rejects frees its slot, and the caller is told it failed', async () => {
    const log = [];
    const queue = new ServeQueue(1);

    const failed = queue.run('c1', async () => {
        log.push('boom');
        throw new Error('read failed');
    });
    const after = queue.run('c2', async () => {
        log.push('after');
    });

    await assert.rejects(failed, /read failed/,
        'the failure must reach the caller that queued the task, not be swallowed by the queue');
    await after;
    assert.deepEqual(log, ['boom', 'after'],
        'the task after a failure must still run, got ' + log);
});

test('DoD 1: a task that throws synchronously frees its slot too', async () => {
    // `respond()` is async, so in production this shape is rare - but a slot leaked by a
    // synchronous throw would never be freed again, and the server would go quiet for good.
    const log = [];
    const queue = new ServeQueue(1);

    const failed = queue.run('c1', () => {
        log.push('throw');
        throw new Error('sync boom');
    });
    const after = queue.run('c2', async () => {
        log.push('after');
    });

    await assert.rejects(failed, /sync boom/);
    await after;
    assert.deepEqual(log, ['throw', 'after'],
        'a synchronous throw must not leak the slot, got ' + log);
});

// ---------------------------------------------------------------------------
// The workload the change exists for: 153 chunks over a handful of connections.
// ---------------------------------------------------------------------------

test('DoD 1: 153 tasks over 6 keys all run, none twice, and the ceiling still holds', async () => {
    let running = 0;
    let peak = 0;
    const seen = new Map();

    const queue = new ServeQueue(SERVE_CONCURRENCY_LIMIT);
    const runs = [];
    for (let i = 0; i < 153; i++) {
        const key = 'c' + (i % 6);
        runs.push(queue.run(key, async () => {
            running++;
            peak = Math.max(peak, running);
            seen.set(i, (seen.get(i) || 0) + 1);
            await tick();
            running--;
        }));
    }
    await Promise.all(runs);

    assert.equal(seen.size, 153, 'all 153 tasks ran, got ' + seen.size);
    assert.equal([...seen.values()].every((n) => n === 1), true, 'and each of them exactly once');
    assert.equal(peak <= SERVE_CONCURRENCY_LIMIT, true,
        'the peak (' + peak + ') may not exceed the named ceiling (' + SERVE_CONCURRENCY_LIMIT + ')');

    // Serialising one key is what keeps a single socket's writes from interleaving: the same
    // property the per-key case pins, at the size of the real batch.
    const perKeyMax = new Map();
    const queue2 = new ServeQueue(SERVE_CONCURRENCY_LIMIT);
    const live = new Map();
    const runs2 = [];
    for (let i = 0; i < 153; i++) {
        const key = 'c' + (i % 6);
        runs2.push(queue2.run(key, async () => {
            live.set(key, (live.get(key) || 0) + 1);
            perKeyMax.set(key, Math.max(perKeyMax.get(key) || 0, live.get(key)));
            await tick();
            live.set(key, live.get(key) - 1);
        }));
    }
    await Promise.all(runs2);
    assert.deepEqual([...perKeyMax.values()], [1, 1, 1, 1, 1, 1],
        'no key ever had two tasks running at once, got ' + JSON.stringify([...perKeyMax.entries()]));
});

// ---------------------------------------------------------------------------
// DoD 2: the server is actually wired to the scheduler.
//
// These two cases read the host file instead of running it, because nothing else can fall over:
// a host file has no unit test of its own, and the device log cannot show two answers overlapping
// (see `server-README.md`, "What this log cannot show"). Putting `enqueue()` back the way it was
// left the rest of this suite green - which is exactly the hole these two close.
// ---------------------------------------------------------------------------

test('DoD 2: every request reaches the scheduler exactly once, from enqueue(), keyed by the connection id', () => {
    const text = readFileSync(SERVER, 'utf8');

    assert.equal(occurrences(text, "from '../core/serve-queue'"), 1,
        'the host must take the scheduler from the one module that holds it, got ' +
        occurrences(text, "from '../core/serve-queue'") + ' imports');
    assert.match(text, /private\s+serveQueue\s*:\s*ServeQueue\s*=\s*new\s+ServeQueue\(\s*SERVE_CONCURRENCY_LIMIT\s*\)/,
        'the server must be built with the NAMED ceiling, not with a literal: a second copy of 16 in ' +
        'AssetHttpServer.ets would be a second answer to "how many at once"');

    assert.equal(occurrences(text, 'this.serveQueue.run('), 1,
        'the scheduler must be entered exactly once in the whole host, got ' +
        occurrences(text, 'this.serveQueue.run('));

    const body = methodBody(text, 'enqueue');

    assert.equal(occurrences(body, 'this.serveQueue.run('), 1,
        'and that one call must be inside enqueue() - the one method every complete request head ' +
        'goes through - not somewhere else in the class');

    // The key: the connection id, never the request. One connection is answered one request at a
    // time; that is the half of the contract two interleaved writes on one socket would break.
    assert.match(body, /const\s+key\s*:\s*string\s*=\s*[^;\n]*connection\.clientId/,
        'enqueue() must key the task by the CONNECTION id (`connection.clientId`), not by the ' +
        'request, the path or a counter');
    assert.match(body, /this\.serveQueue\.run\(\s*key\s*,/,
        'and it must hand that key to the scheduler as its first argument');

    // `respond()` may be reached only through the scheduler. A second call site - a `void this.respond(`
    // or a direct await - would answer a request beside the queue, unbounded and unserialised.
    assert.equal(occurrences(text, 'this.respond('), 1,
        'respond() must be reached from exactly one place, got ' + occurrences(text, 'this.respond('));
    assert.equal(occurrences(body, 'this.respond('), 1,
        'and that place must be inside enqueue(), the job handed to the scheduler');

    // A failing request must still be visible in hilog. The old chain logged it; a scheduler that
    // swallowed the rejection would trade a silent queue for a silent failure.
    assert.match(body, /\.catch\(/, 'enqueue() must still catch the rejection of one request');
    assert.match(body, /\[HTTP-ERROR\] queue/,
        'and log it in the shape the old promise chain used, so `[HTTP-ERROR] queue` lines in a ' +
        'capture still mean what they meant');
});

test('DoD 2: the serial promise chain is gone - no queue field and no this.queue assignment', () => {
    const text = readFileSync(SERVER, 'utf8');

    assert.equal(/private\s+queue\s*:\s*Promise\s*<\s*void\s*>/.test(text), false,
        'the one serial queue per server must be gone: `private queue: Promise<void>` is back in ' +
        'AssetHttpServer.ets, which is the bug ADR 0001 removes');
    assert.equal(text.includes('this.queue = this.queue.then'), false,
        'the chain that answered one request at a time must be gone: `this.queue = this.queue.then` ' +
        'is back');
    assert.equal(occurrences(text, 'this.queue'), 0,
        'and nothing may still read a `this.queue` the class no longer has, got ' +
        occurrences(text, 'this.queue') + ' reference(s)');
});
