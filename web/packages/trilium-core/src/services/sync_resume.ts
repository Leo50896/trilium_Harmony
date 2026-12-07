/**
 * Whether a database that exists but was never initialized is a sync that was interrupted.
 *
 * The wizard opens on the "sync in progress" screen when the answer here is yes, and that screen
 * finishes only when the server reports an initialized database or a failed sync attempt. A schema
 * on its own is not evidence that a sync was running: `saveSyncSeed()` (the desktop's "push this
 * database to that phone") creates the same schema, and writes no server address at all when it was
 * given none. Sending that instance into the progress screen leaves it with nothing to wait for and
 * no way out, which is what this predicate exists to stop.
 *
 * The two facts about the sync server are read exactly the way `sync_options.ts` reads them for
 * "is sync configured" (`isSyncSetup()`): a missing option row, an empty value and the special
 * `"disabled"` value all mean "no sync on this instance".
 *
 * Kept apart from `bootstrap_utils.ts` for one reason: that file reaches a real database, and its
 * spec stops at `Error: Crypto not initialized.` on this host, so this decision would have no
 * machine-run check at all. In a file of its own it is executed by
 * `qa/first-run-sync-hang/T-02/`.
 *
 * This file imports nothing, on purpose -- see above. Keep it that way.
 */

/** Everything the answer depends on, handed in by the caller that can reach the database. */
export interface ResumeFacts {
    /** Whether the database the server opened is initialized. */
    dbInitialized: boolean;
    /** Whether this instance was asked to boot into setup (`setup_mode.ts`). */
    setupRequested: boolean;
    /** Whether an `options` table is already there, which the sync seed of another instance also creates. */
    schemaExists: boolean;
    /** The `syncServerHost` option: absent, `null`, `""` and `"disabled"` all mean "no sync here". */
    syncServerHost: string | null | undefined;
}

/**
 * Whether the wizard should resume an initial sync instead of starting the setup from the top.
 *
 * A sync that was interrupted leaves exactly this: the schema of a database that was being built,
 * and the address of the server that was building it. Anything else that leaves a schema behind --
 * a seed pushed from another computer without a server, a disabled sync -- is not a sync to resume.
 */
export function isResumedInitialSync(facts: ResumeFacts): boolean {
    return !facts.dbInitialized
        && !facts.setupRequested
        && facts.schemaExists
        && !!facts.syncServerHost
        && facts.syncServerHost !== "disabled";
}
