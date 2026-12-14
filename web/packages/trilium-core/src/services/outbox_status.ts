import type { SqlService } from "./sql/sql.js";

/**
 * What `/api/sync/pending` reports: how many local changes are still waiting to go up, and when the
 * last successful push happened.
 *
 * `pending` is counted with the same predicate the push loop selects its rows with
 * (`services/sync.ts`, `WHERE isSynced = 1 AND id > ?`), because any other predicate makes the two
 * numbers disagree.
 */
export interface OutboxStats {
    pending: number;
    lastPushAt: string | null;
}

/**
 * Reads the outbox state of the given database.
 *
 * `lastPushAt` is the `utcDateModified` of the `lastSyncedPush` option row, but only while the cursor
 * is above zero: that row exists from the moment the database is created (created with the value
 * "0"), so "the row is there" does not mean "a push happened" — a fresh instance would report its
 * creation time. A cursor of zero is the real "nothing has been pushed yet" signal, and it is also
 * what `POST /api/sync/force-full-sync` leaves behind.
 */
export function getOutboxStats(sql: SqlService): OutboxStats {
    const lastSyncedPush = Number.parseInt(sql.getValue<string | null>("SELECT value FROM options WHERE name = 'lastSyncedPush'") ?? "0", 10) || 0;

    const pending = sql.getValue<number>("SELECT COUNT(1) FROM entity_changes WHERE isSynced = 1 AND id > ?", [lastSyncedPush]);

    const lastPushAt = lastSyncedPush > 0
        ? (sql.getValue<string | null>("SELECT utcDateModified FROM options WHERE name = 'lastSyncedPush'") ?? null)
        : null;

    return { pending, lastPushAt };
}

/**
 * One short sentence for the given stats, for logs. The three states it tells apart are "changes are
 * waiting", "everything is up", and "nothing has been pushed yet" — the last one also covers a batch
 * that only ever consisted of this instance's own rows: those are skipped without a request, so they
 * leave `lastPushAt` empty.
 */
export function describePending(stats: OutboxStats): string {
    if (stats.pending > 0) {
        return `${stats.pending} change${stats.pending === 1 ? "" : "s"} waiting to be pushed`;
    }

    if (stats.lastPushAt === null) {
        return "Nothing has been pushed yet";
    }

    return "All local changes are pushed";
}
