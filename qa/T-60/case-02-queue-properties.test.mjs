// Task: T-60 (job `split-600`) — the loopback asset server stops answering one request at a
// time and answers a bounded number of CONNECTIONS at once.
//
// Traceability: `docs/tasks/tasks.md` v1, T-60 DoD items 1 and 2 (item 2's per-connection
// rule; the wiring of `enqueue()` itself is not reachable from Node and is reported as a gap).
// What this file proves, in one line: hand-made task sequences driven through `ServeQueue`
// never exceed the global ceiling, never overlap two tasks of one key, release tasks in
// enqueue order when the ceiling is full, keep running after a task fails, and the ceiling
// constant is a whole number inside the 6-32 band ADR 0001 reasons out.
//
// How the properties are observed: from OUTSIDE the queue, through the tasks it starts. Each
// task records its own start, awaits a gate this file opens by hand, then records its end. So
// "how many were in flight" and "did two of one key overlap" are facts about this file's own
// log, not numbers the module reports about itself. Nothing here sleeps: every wait is a
// promise this file resolves, so a loaded machine cannot change the answer.
//
// Independence: `qa/T-60/case-01-serve-queue.test.mjs` is the engineer's own test file. This
// one was written from the DoD section before reading that file, uses a different workload
// (10 tasks / 5 keys / ceiling 3, 3 tasks on one key, one reject plus one synchronous throw,
// 153 tasks / 6 keys, 40 keys against the default ceiling) and asserts a different band for
// the constant (6-32, as the task's DoD and the plan word it) than case-01 does.
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { ServeQueue, SERVE_CONCURRENCY_LIMIT } from '../../entry/src/main/ets/core/serve-queue.ts';

/** A gate this file opens by hand: a task that awaits `wait` cannot finish until `open()`. */
function gate() {
    let open;
    const wait = new Promise((resolve) => {
        open = resolve;
    });
    return { wait, open };
}

/** A latch that a task trips the moment it starts, so "has not started yet" is a real reading. */
function latch() {
    let trip;
    const promise = new Promise((resolve) => {
        trip = resolve;
    });
    return { promise, trip };
}

/** Every id in `list` from 0 to n-1, each exactly once, compared without depending on order. */
function assertEachOnce(list, n, what) {
    const sorted = [...list].sort((a, b) => a - b);
    const expected = Array.from({ length: n }, (_unused, index) => index);
    assert.deepEqual(sorted, expected, what + ', got ' + JSON.stringify(list));
}

// ---------------------------------------------------------------------------
// DoD 2: the ceiling is a named constant, and it sits inside the band ADR 0001 argues for.
// ---------------------------------------------------------------------------

test('DoD 1/2: SERVE_CONCURRENCY_LIMIT is a whole number inside the 6-32 band', () => {
    // Both ends have a reason, and neither is a taste: below 6 is under the ~6 connections an
    // HTTP/1.1 client keeps per origin, so the batch would still be mostly serialised; above 32
    // can never be reached because `MAX_CONNECTIONS` closes the 33rd socket (serve-plan.ts), so
    // a larger number would bound nothing. This case pins the band, not one value: which number
    // inside the band is the engineer's call, and `qa/T-60/case-01` pins the value it chose.
    assert.equal(typeof SERVE_CONCURRENCY_LIMIT, 'number',
        'the ceiling must be a named number, got ' + typeof SERVE_CONCURRENCY_LIMIT);
    assert.equal(Number.isFinite(SERVE_CONCURRENCY_LIMIT), true,
        'the ceiling must be finite, got ' + SERVE_CONCURRENCY_LIMIT);
    assert.equal(Number.isInteger(SERVE_CONCURRENCY_LIMIT), true,
        'the ceiling must be a whole number, got ' + SERVE_CONCURRENCY_LIMIT);
    assert.equal(SERVE_CONCURRENCY_LIMIT >= 6 && SERVE_CONCURRENCY_LIMIT <= 32, true,
        'the ceiling must be within 6-32 (browser pool below, MAX_CONNECTIONS above), got ' +
        SERVE_CONCURRENCY_LIMIT);
});

// ---------------------------------------------------------------------------
// DoD 1: the global ceiling, on a workload of this file's own making.
// ---------------------------------------------------------------------------

test('DoD 1: ten tasks over five keys with a ceiling of three never put a fourth in flight, and none is lost', async () => {
    const hold = gate();
    let inFlight = 0;
    let peak = 0;
    const started = [];
    const finished = [];

    const queue = new ServeQueue(3);
    const runs = [];
    for (let i = 0; i < 10; i++) {
        // Five connections, two requests each: the shape of the real batch at a size a person
        // can read in a failure message.
        const key = 'conn-' + (i % 5);
        runs.push(queue.run(key, async () => {
            started.push(i);
            inFlight += 1;
            peak = Math.max(peak, inFlight);
            await hold.wait;
            inFlight -= 1;
            finished.push(i);
        }));
    }

    // Nothing has finished yet, so what is in `started` is exactly what the ceiling allowed to
    // begin: three tasks, and the seven behind them are waiting, not dropped.
    assert.deepEqual(started, [0, 1, 2],
        'a ceiling of 3 must start exactly three of ten tasks and hold the rest, got ' + started);
    assert.equal(peak, 3, 'the in-flight peak so far must be the ceiling exactly, got ' + peak);

    hold.open();
    await Promise.all(runs);

    assertEachOnce(started, 10, 'every one of the ten tasks must run exactly once');
    assertEachOnce(finished, 10, 'every one of the ten tasks must also finish');
    assert.equal(peak, 3, 'the ceiling still held while the queue drained, got peak ' + peak);
});

// ---------------------------------------------------------------------------
// DoD 1 + item 2's per-connection rule: one key is serialised, three deep.
// ---------------------------------------------------------------------------

test('DoD 1: three tasks on one key run strictly one after another', async () => {
    const gates = [gate(), gate(), gate()];
    const began = [latch(), latch(), latch()];
    const log = [];
    let liveOnKey = 0;
    let peakOnKey = 0;

    const queue = new ServeQueue(4);
    const runs = [];
    for (let i = 0; i < 3; i++) {
        runs.push(queue.run('conn-7', async () => {
            log.push('start-' + i);
            liveOnKey += 1;
            peakOnKey = Math.max(peakOnKey, liveOnKey);
            began[i].trip();
            await gates[i].wait;
            liveOnKey -= 1;
            log.push('end-' + i);
        }));
    }

    await began[0].promise;
    assert.deepEqual(log, ['start-0'],
        'the second and third request of one stalled connection must not start, got ' + log);
    assert.equal(peakOnKey, 1, 'one connection had two answers in flight, got ' + peakOnKey);

    gates[0].open();
    await began[1].promise;
    assert.deepEqual(log, ['start-0', 'end-0', 'start-1'],
        'the second request may start only after the first one has ended, got ' + log);
    assert.equal(peakOnKey, 1, 'one connection had two answers in flight, got ' + peakOnKey);

    gates[1].open();
    await began[2].promise;
    assert.deepEqual(log, ['start-0', 'end-0', 'start-1', 'end-1', 'start-2'],
        'the third request may start only after the second one has ended, got ' + log);
    assert.equal(peakOnKey, 1, 'one connection had two answers in flight, got ' + peakOnKey);

    gates[2].open();
    await Promise.all(runs);
    assert.deepEqual(log, ['start-0', 'end-0', 'start-1', 'end-1', 'start-2', 'end-2'],
        'all three requests of the key ran, each after its predecessor, got ' + log);
    assert.equal(peakOnKey, 1, 'no moment had two answers on one connection, got ' + peakOnKey);
});

// ---------------------------------------------------------------------------
// DoD 1: the property that makes the change a change — a busy key is not a wall.
// ---------------------------------------------------------------------------

test('DoD 1: a stalled key does not hold up a different key', async () => {
    // Without this one, a scheduler that went back to answering one request at a time (the bug
    // ADR 0001 removes) would still pass the ceiling, the per-key and the FIFO cases above.
    const held = gate();
    const log = [];

    const queue = new ServeQueue(2);
    const a = queue.run('conn-a', async () => {
        log.push('a-start');
        await held.wait;
        log.push('a-end');
    });
    // Queued behind a busy key, so a head-of-line-blocking scheduler would sit on it.
    const a2 = queue.run('conn-a', async () => {
        log.push('a2-start');
    });
    const other = queue.run('conn-b', async () => {
        log.push('b-start');
    });

    assert.deepEqual(log, ['a-start', 'b-start'],
        'a free connection must start even though a busy connection has a request queued ahead ' +
        'of it, got ' + log);

    held.open();
    await Promise.all([a, a2, other]);
    assert.deepEqual(log, ['a-start', 'b-start', 'a-end', 'a2-start'],
        'and the busy key still stays serialised behind its own request, got ' + log);
});

// ---------------------------------------------------------------------------
// DoD 1: FIFO once the ceiling is full — release order is enqueue order.
// ---------------------------------------------------------------------------

test('DoD 1: with one slot, five tasks on five free keys are released in exactly the order they were queued', async () => {
    const order = [];
    let inFlight = 0;
    let peak = 0;

    const queue = new ServeQueue(1);
    const runs = [];
    for (let i = 0; i < 5; i++) {
        runs.push(queue.run('conn-' + i, async () => {
            order.push(i);
            inFlight += 1;
            peak = Math.max(peak, inFlight);
            // A microtask turn between start and end, so a scheduler that released out of order
            // (a stack instead of a queue) is caught doing it rather than merely being fast.
            await Promise.resolve();
            inFlight -= 1;
        }));
    }
    await Promise.all(runs);

    assert.deepEqual(order, [0, 1, 2, 3, 4],
        'one slot must release the five tasks in enqueue order, got ' + order);
    assert.equal(peak, 1, 'one slot must mean one task in flight, got peak ' + peak);
});

// ---------------------------------------------------------------------------
// DoD 1: a failing task frees its slot, and the failure reaches its own caller.
// ---------------------------------------------------------------------------

test('DoD 1: a rejected task and a synchronously throwing task both free their slot, and each failure reaches its caller', async () => {
    const order = [];
    const queue = new ServeQueue(1);

    const runs = [];
    runs.push(queue.run('conn-0', async () => {
        order.push('a');
    }));
    runs.push(queue.run('conn-1', async () => {
        order.push('b');
        throw new Error('rawfile read failed');
    }));
    // `respond()` is async, so this shape is rare in production - but a slot leaked by a
    // synchronous throw would never come back, and the server would go quiet for good.
    runs.push(queue.run('conn-2', () => {
        order.push('c');
        throw new Error('sync boom');
    }));
    runs.push(queue.run('conn-3', async () => {
        order.push('d');
    }));
    runs.push(queue.run('conn-4', async () => {
        order.push('e');
    }));

    const results = await Promise.allSettled(runs);

    assert.deepEqual(order, ['a', 'b', 'c', 'd', 'e'],
        'every request queued after the two failures must still run, in order, got ' + order);
    assert.deepEqual(results.map((result) => result.status),
        ['fulfilled', 'rejected', 'rejected', 'fulfilled', 'fulfilled'],
        'the two failures must reach their own callers and be neither swallowed nor invented, got ' +
        JSON.stringify(results.map((result) => result.status)));
    assert.equal(/rawfile read failed/.test(String(results[1].reason && results[1].reason.message)), true,
        'the rejected task\'s own reason must reach its caller, got ' + String(results[1].reason));
    assert.equal(/sync boom/.test(String(results[2].reason && results[2].reason.message)), true,
        'the synchronously thrown reason must reach its caller, got ' + String(results[2].reason));
});

// ---------------------------------------------------------------------------
// DoD 1: the batch the change exists for — 153 chunks over 6 connections, default ceiling.
// ---------------------------------------------------------------------------

test('DoD 1: 153 requests over 6 keys run each exactly once, one per key, and the default queue stays under the named ceiling', async () => {
    const queue = new ServeQueue();
    const seen = new Map();
    const liveOnKey = new Map();
    let inFlight = 0;
    let peak = 0;
    let peakOnKey = 0;

    const runs = [];
    for (let i = 0; i < 153; i++) {
        const key = 'conn-' + (i % 6);
        runs.push(queue.run(key, async () => {
            seen.set(i, (seen.get(i) || 0) + 1);
            inFlight += 1;
            peak = Math.max(peak, inFlight);
            const now = (liveOnKey.get(key) || 0) + 1;
            liveOnKey.set(key, now);
            peakOnKey = Math.max(peakOnKey, now);
            await Promise.resolve();
            liveOnKey.set(key, liveOnKey.get(key) - 1);
            inFlight -= 1;
        }));
    }
    await Promise.all(runs);

    assert.equal(seen.size, 153, 'all 153 requests must run, got ' + seen.size);
    assert.equal([...seen.values()].every((times) => times === 1), true,
        'and each of them exactly once, got ' + JSON.stringify([...seen.entries()].filter((entry) => entry[1] !== 1)));
    assert.equal(peak <= SERVE_CONCURRENCY_LIMIT, true,
        'the in-flight peak (' + peak + ') may not exceed the named ceiling (' +
        SERVE_CONCURRENCY_LIMIT + ')');
    // Six distinct connections with 153 requests behind them must actually overlap; a queue
    // that went back to one request at a time would report a peak of 1 and otherwise pass.
    assert.equal(peak >= 2, true,
        'six free connections must proceed together, got peak ' + peak);
    assert.equal(peakOnKey, 1,
        'no connection may ever be answered twice at once (that is what keeps two writes off ' +
        'one socket), got ' + peakOnKey);
});

test('DoD 1: the default queue cannot exceed the named ceiling when there are more free connections than it allows', async () => {
    // The 6-key batch above cannot see the ceiling at all (six keys bound it below the limit),
    // so this is the reading that says the default queue is bounded by the named constant rather
    // than by a number chosen at the call site.
    const hold = gate();
    let inFlight = 0;
    let peak = 0;

    const queue = new ServeQueue();
    const runs = [];
    for (let i = 0; i < 40; i++) {
        runs.push(queue.run('conn-' + i, async () => {
            inFlight += 1;
            peak = Math.max(peak, inFlight);
            await hold.wait;
            inFlight -= 1;
        }));
    }

    assert.equal(inFlight <= SERVE_CONCURRENCY_LIMIT, true,
        'forty free connections must not put more than ' + SERVE_CONCURRENCY_LIMIT +
        ' tasks in flight, got ' + inFlight);
    assert.equal(inFlight >= 2, true,
        'the default queue must let more than one connection proceed, got ' + inFlight);

    hold.open();
    await Promise.all(runs);
    assert.equal(peak <= SERVE_CONCURRENCY_LIMIT, true,
        'the ceiling held while all forty drained, got peak ' + peak);
});
