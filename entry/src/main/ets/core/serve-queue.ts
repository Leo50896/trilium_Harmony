/**
 * Bounded concurrency scheduling for the loopback HTTP server (task T-60).
 *
 * The server used to chain every request onto ONE promise (`AssetHttpServer.enqueue`,
 * "Contract §Threading: one serial queue per server"), so it answered exactly one
 * request at a time. Measured on the device, that single queue is the whole of the
 * cold start's silent middle: the page asks for 153 layout chunks (1285 KiB) within
 * 29 ms and they are answered one after another from 1217 to 1808 ms page time -
 * 613.8 ms of span, 4.0 ms of service per chunk, while the page's main thread sits
 * idle (`docs/evidence/split-600/loaf-README.md`).
 *
 * ADR 0001 (`docs/decisions/adr/0001-concurrent-asset-server.md`) replaces that queue
 * with this one, and the constraints it writes down are the four properties below.
 *
 * **One request at a time per KEY, several keys at once.** A key is one connection. A
 * connection's next answer may not begin before its previous one has finished writing,
 * because two writes interleaved on one socket are a corrupt response. Different
 * connections are independent, so they proceed together - which is the fix.
 *
 * **A fixed global ceiling.** `SERVE_CONCURRENCY_LIMIT` bounds how many answers are in
 * flight, and therefore how many rawfile reads and open sockets the server holds at
 * once. It is a named constant with a test, never a number chosen at the call site.
 *
 * **FIFO, and nothing dropped.** A request that arrives while the ceiling is full waits
 * and is started later, in the order it arrived. "Order" is read the only way a bounded
 * scheduler can read it: among the tasks that are free to start. A queued task whose own
 * key is still busy is skipped over, not treated as a wall - holding everything behind it
 * would put the server back to one answer at a time, which is the bug this file removes.
 *
 * **A failing task frees its slot.** Whatever a task throws, the ceiling it occupied is
 * released and the queue drains; the failure reaches the caller that queued the task, and
 * is not reported by this file (it has no opinion about logging).
 *
 * Pure TypeScript on purpose: `qa/T-60/case-01-serve-queue.test.mjs` imports this file
 * directly under Node, so the four properties are pinned without a device. No `@ohos.*`,
 * no `enum`, no `namespace`, no constructor parameter properties - the same rule
 * `serve-plan.ts` follows, and the one Node's type stripping needs.
 */

/**
 * How many requests the server may answer at the same time.
 *
 * Two answers to keep apart: the **band** a legal value must sit in is **6-32**, and the
 * **value chosen inside it is 16**. Both ends of the band have a reason:
 * - **below 6 is not enough.** The page fetches 153 chunks over its own connection pool,
 *   and an HTTP/1.1 client keeps about 6 connections per origin. A ceiling under that
 *   would still serialise most of the batch.
 * - **above 32 can never be reached.** `MAX_CONNECTIONS` (serve-plan.ts) closes the 33rd
 *   socket, so a larger ceiling would be a number that bounds nothing.
 *
 * 16 is the chosen value, not the band: comfortably above the browser's pool, comfortably
 * below the socket table. A later task may move it inside 6-32 without touching anything
 * else in this file, as long as `qa/T-60/case-01` is moved with it.
 */
export const SERVE_CONCURRENCY_LIMIT: number = 16;

/** One task waiting for a slot. */
interface QueuedTask {
    /** The serialisation key: everything sharing a key runs one at a time. */
    key: string;
    job: () => Promise<void>;
    resolve: () => void;
    reject: (error: Object) => void;
}

/**
 * A FIFO queue with a ceiling and per-key serialisation.
 *
 * One instance per server. `run()` never rejects on the scheduler's own account: the
 * returned promise settles with the task it was given.
 */
export class ServeQueue {
    private ceiling: number;
    /** Tasks not started yet, in arrival order. */
    private waiting: Array<QueuedTask> = [];
    /** Keys with a task in flight. A key is in here at most once, which is the serialisation. */
    private busy: Map<string, boolean> = new Map<string, boolean>();
    private active: number = 0;

    constructor(ceiling: number = SERVE_CONCURRENCY_LIMIT) {
        // A ceiling of 0 would accept work and never run it; the clamp keeps a bad
        // argument a slow server rather than a silent one.
        this.ceiling = ceiling > 0 ? ceiling : 1;
    }

    /**
     * Runs `job` after every earlier task with the same `key`, and after earlier tasks
     * generally while the ceiling is full. Resolves when the job resolves, rejects with
     * the job's own reason when it rejects - and the slot is released either way.
     */
    run(key: string, job: () => Promise<void>): Promise<void> {
        return new Promise<void>((resolve: () => void, reject: (error: Object) => void): void => {
            const task: QueuedTask = {
                key: key,
                job: job,
                resolve: resolve,
                reject: reject
            };
            this.waiting.push(task);
            this.pump();
        });
    }

    /**
     * Starts whatever can start now: scanned in arrival order, so release order is
     * enqueue order among the tasks that are free to run.
     *
     * Re-entrant on purpose - a job that throws synchronously finishes itself before
     * `start` returns, and its `finish` calls `pump` again. That is safe because a task
     * is spliced out of `waiting` before it starts, so no task can be started twice.
     */
    private pump(): void {
        let index: number = 0;
        while (this.active < this.ceiling && index < this.waiting.length) {
            const task: QueuedTask = this.waiting[index];
            if (this.busy.get(task.key) === true) {
                // This key is still being answered: leave the task where it is, and look
                // at the ones behind it - they may be free to go.
                index++;
                continue;
            }
            this.waiting.splice(index, 1);
            this.start(task);
        }
    }

    private start(task: QueuedTask): void {
        this.active++;
        this.busy.set(task.key, true);
        let running: Promise<void>;
        try {
            running = task.job();
        } catch (error) {
            this.finish(task, true, error as Object);
            return;
        }
        running.then((): void => {
            this.finish(task, false, undefined);
        }, (error: Object): void => {
            this.finish(task, true, error);
        });
    }

    private finish(task: QueuedTask, failed: boolean, error: Object | undefined): void {
        this.active--;
        // Only now may the next task of this key start: the write of this one is over.
        this.busy.delete(task.key);
        if (failed) {
            task.reject(error === undefined ? new Error('serve task failed') : error);
        } else {
            task.resolve();
        }
        this.pump();
    }
}
