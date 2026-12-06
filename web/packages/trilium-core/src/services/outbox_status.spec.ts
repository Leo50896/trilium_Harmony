import { describe, expect, it } from "vitest";

import * as cls from "./context.js";
import options from "./options.js";
import { describePending, getOutboxStats } from "./outbox_status.js";
import { getSql } from "./sql/index.js";
import type { SqlService } from "./sql/sql.js";

/**
 * T-04 (job `offline-sync`) — `services/outbox_status.ts`, the read behind `GET /api/sync/pending`.
 *
 * Traces to the DoD of T-04 in `docs/jobs/offline-sync/tasks/tasks.md` (v14):
 *   - DoD 1 — `pending` is counted with the push loop's own predicate (`isSynced = 1 AND id > ?`),
 *     so the number the outbox reports and the rows a push selects can never disagree.
 *   - DoD 2 — once the cursor has reached the last entity change, nothing is pending.
 *   - DoD 3 — `describePending` tells its three states apart ("waiting", "all pushed", "never
 *     pushed"), which the DoD also phrases as 0 / 1..N / a batch that was only ever skipped.
 *   - DoD 5② — a database that never pushed reports *no* time, not the option row's creation time.
 *   - DoD 6 — `force-full-sync` puts it back to "no time".
 *
 * The other two halves of DoD 5 need a real sync round and live in `sync.spec.ts`, where the fake
 * sync server is: ① the stamp after a batch that was really sent, ③ the untouched stamp after a
 * round in which every row was filtered out and no request was sent.
 */

/** One inserted `entity_changes` row, placed at an id the test chooses. */
function putChange(
    sql: SqlService,
    id: number,
    entityId: string,
    { isSynced = 1, isErased = 0, instanceId = "T04_QA_INSTANCE" }: { isSynced?: number; isErased?: number; instanceId?: string } = {}
) {
    sql.execute(
        `INSERT INTO entity_changes (id, entityName, entityId, hash, isErased, changeId, componentId, instanceId, isSynced, utcDateChanged)
         VALUES (?, 'notes', ?, ?, ?, ?, 't04qa', ?, ?, '2000-01-01 00:00:00.000Z')`,
        [id, entityId, `hash-${entityId}`, isErased, `change-${entityId}`, instanceId, isSynced]
    );
}

/** The timestamp an outbox implementation would report if it trusted "the option row exists". */
function stampOfCursor(sql: SqlService) {
    return sql.getValue<string>("SELECT utcDateModified FROM options WHERE name = 'lastSyncedPush'");
}

describe("outbox_status", () => {
    it("counts pending with the push loop's own predicate: isSynced = 1 AND id > lastSyncedPush", () => {
        const sql = getSql();
        const cursor = Number(sql.getValue<number>("SELECT COALESCE(MAX(id), 0) FROM entity_changes")) + 10;

        cls.init(() => options.setOption("lastSyncedPush", String(cursor)));

        // Six rows around the cursor. Only the three above it that are syncable at all may be
        // counted; every neighbour is here to catch a predicate that differs from the push's
        // (`services/sync.ts:501`).
        putChange(sql, cursor - 1, "t04-below-cursor");                          // already pushed
        putChange(sql, cursor, "t04-at-cursor");                                 // `>` excludes the cursor itself
        putChange(sql, cursor + 1, "t04-above-plain");                           // pending
        putChange(sql, cursor + 2, "t04-above-erased", { isErased: 1 });         // pending: erased rows are pushed too
        putChange(sql, cursor + 3, "t04-above-local-only", { isSynced: 0 });     // never pushed, so never pending
        putChange(sql, cursor + 4, "t04-above-second");                          // pending

        const selectedByPush = Number(sql.getValue<number>(
            "SELECT COUNT(1) FROM entity_changes WHERE isSynced = 1 AND id > ?", [cursor]));

        expect(selectedByPush).toBe(3);
        expect(getOutboxStats(getSql()).pending).toBe(selectedByPush);

        // Each neighbouring predicate is a plausible "improvement", and each answers a different
        // number — so the equality above cannot hold by coincidence:
        expect(Number(sql.getValue<number>("SELECT COUNT(1) FROM entity_changes WHERE id > ?", [cursor])))
            .toBe(4); // dropped the isSynced filter
        expect(Number(sql.getValue<number>("SELECT COUNT(1) FROM entity_changes WHERE isSynced = 1 AND id >= ?", [cursor])))
            .toBe(4); // >= instead of >
        expect(Number(sql.getValue<number>("SELECT COUNT(1) FROM entity_changes WHERE isSynced = 1 AND isErased = 0 AND id > ?", [cursor])))
            .toBe(2); // skipped erased rows, which still have to be pushed
    });

    it("reports nothing pending once the cursor has reached the last entity change", () => {
        const sql = getSql();

        // Nothing pushed yet: every syncable row of the fixture is still waiting.
        cls.init(() => options.setOption("lastSyncedPush", "0"));
        const syncableRows = Number(sql.getValue<number>("SELECT COUNT(1) FROM entity_changes WHERE isSynced = 1"));
        expect(syncableRows).toBeGreaterThan(0);
        expect(getOutboxStats(sql).pending).toBe(syncableRows);

        // What a completed push leaves behind: the cursor at the last row (`services/sync.ts:543-547`).
        const lastEntityChangeId = Number(sql.getValue<number>("SELECT COALESCE(MAX(id), 0) FROM entity_changes"));
        cls.init(() => options.setOption("lastSyncedPush", String(lastEntityChangeId)));

        expect(getOutboxStats(sql).pending).toBe(0);
    });

    it("describes waiting / all-pushed / never-pushed as three different non-empty sentences", () => {
        const waiting = describePending({ pending: 3, lastPushAt: "2026-01-01 00:00:00.000Z" });
        const allPushed = describePending({ pending: 0, lastPushAt: "2026-01-01 00:00:00.000Z" });
        const neverPushed = describePending({ pending: 0, lastPushAt: null });

        for (const sentence of [waiting, allPushed, neverPushed]) {
            expect(typeof sentence).toBe("string");
            expect(sentence.trim()).not.toBe("");
        }

        // Three states, three sentences: whoever reads the log can tell them apart.
        expect(new Set([waiting, allPushed, neverPushed]).size).toBe(3);

        // The count belongs in the sentence: "1 waiting" and "2 waiting" may not read the same.
        expect(describePending({ pending: 1, lastPushAt: null }))
            .not.toBe(describePending({ pending: 2, lastPushAt: null }));
    });

    it("reports no last-push time on an instance that never pushed, instead of the option row's creation time", () => {
        const sql = getSql();

        // `options.lastSyncedPush` exists from the moment the database is created, holding "0"
        // (`services/options_init.ts:69`). So "the row is there, and it carries a timestamp" is not
        // evidence of a push: taking the row's `utcDateModified` there reports the creation time of
        // a fresh instance as its last successful push.
        cls.init(() => options.setOption("lastSyncedPush", "0"));

        expect(sql.getValue<string>("SELECT value FROM options WHERE name = 'lastSyncedPush'")).toBe("0");
        expect(stampOfCursor(sql)).toBeTruthy();
        expect(getOutboxStats(sql).lastPushAt).toBeNull();

        // The other side of the same branch, so the null above cannot come from "the column is
        // empty" or "the row is missing": above zero, that very row does supply the time.
        cls.init(() => options.setOption("lastSyncedPush", "4242"));
        expect(getOutboxStats(sql).lastPushAt).toBe(stampOfCursor(sql));
        expect(getOutboxStats(sql).lastPushAt).toBeTruthy();
    });

    it("reports no last-push time once force-full-sync has put the cursor back to zero", () => {
        const sql = getSql();

        // A pushed instance: the cursor is at the end, so there is a time to report.
        const lastEntityChangeId = Number(sql.getValue<number>("SELECT COALESCE(MAX(id), 0) FROM entity_changes"));
        cls.init(() => options.setOption("lastSyncedPush", String(lastEntityChangeId)));
        expect(getOutboxStats(sql).lastPushAt).not.toBeNull();

        // What `POST /api/sync/force-full-sync` does (`routes/api/sync.ts:96-104`): both cursors back
        // to 0. That the route really calls these two is asserted in `routes/api/sync.spec.ts`.
        cls.init(() => {
            options.setOption("lastSyncedPull", "0");
            options.setOption("lastSyncedPush", "0");
        });

        expect(getOutboxStats(sql).lastPushAt).toBeNull();
    });
});
