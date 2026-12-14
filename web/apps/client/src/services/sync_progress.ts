/**
 * What the "sync in progress" screen has to say, decided without a DOM.
 *
 * Kept apart from `setup.tsx` for one reason: the screen is TSX over a request layer, so no plain
 * node process can import it, and this is the only part of that screen that decides anything. In a
 * file of its own it can be executed by `qa/first-run-sync-hang/T-01/`, which is what makes the
 * decision checkable at all.
 *
 * This file imports nothing, on purpose — see above. Keep it that way.
 */

/** The three steps the screen draws, in the order it draws them. */
export type SyncStep = "connecting" | "syncing" | "finalizing";

/**
 * One answer of `GET /api/sync/stats`, as the screen reads it.
 *
 * Every field may be absent: the route answers `{}` while the `options` table does not exist, and the
 * boundary contract (`docs/design/api/web-core.md` §4, §6 rule 1) says an absent field means "none",
 * never `0` and never `false`.
 */
export interface SyncStats {
    outstandingPullCount?: number;
    totalPullCount?: number | null;
    initialized?: boolean;
    lastSyncError?: string | null;
}

/**
 * Which step the screen is on.
 *
 * Same three answers as the wizard has always given, with one reading tightened: an absent
 * `totalPullCount` or `outstandingPullCount` now means "not known yet" instead of being compared as
 * a number, because `undefined` treated as a count would claim a pull had finished when nothing had
 * been reported at all (contract §4, §6 rule 1). Every value the screen actually passes is defined,
 * so nothing the screen shows today changes.
 */
export function getSyncStep(stats: SyncStats): SyncStep {
    if (stats.initialized) {
        return "finalizing"; // will reload momentarily
    }
    const total = stats.totalPullCount;
    const outstanding = stats.outstandingPullCount;
    if (total != null && outstanding != null) {
        return outstanding > 0 ? "syncing" : "finalizing";
    }
    return "connecting";
}

/**
 * What the screen says when the sync is not visibly moving.
 *
 * `"none"` is the ordinary state and the one a working pull is in; the other three are one sentence
 * each, and they are three *different* conditions rather than one timer with three notches (ADR
 * 0002, "why the three numbers do not overlap"):
 *
 * - `"never-started"` — no total has ever been reported, so no pull has begun;
 * - `"stalled"` — a total exists, and nothing about it has changed for five minutes;
 * - `"no-answer"` — this app cannot reach its own service, so what is on screen may be stale.
 */
export type SyncNotice = "none" | "never-started" | "stalled" | "no-answer";

/**
 * Everything the decision needs, with the clock read by the caller.
 *
 * No `Date.now()` in here on purpose: durations arrive as arguments, which is what makes the whole
 * decision a table in a test and its answer the same every time it is asked.
 */
export interface NoticeFacts {
    stats: SyncStats;
    /** How long this screen has been up, in milliseconds. */
    elapsedMs: number;
    /** How long since any reported number last changed, in milliseconds. */
    msSinceMovement: number;
    /** How many polls in a row have failed to get an answer at all. */
    pollFailures: number;
}

/**
 * 20 s with no total ever reported. A real first sync writes the total on its first batch, the
 * smallest request it makes; this is twenty times that round-trip's usual cost (ADR 0002).
 */
export const NEVER_STARTED_MS = 20_000;

/**
 * 5 min with the outstanding count unchanged. One round-trip is capped at 120 s, so five minutes of
 * stillness means at least two requests changed nothing — the pull loop is not running. A pull that
 * is merely large and slow keeps subtracting, so it never reaches this (ADR 0002).
 */
export const STALLED_MS = 300_000;

/** 5 failed polls in a row (one a second). This is about the local service, not the network. */
export const NO_ANSWER_POLLS = 5;

/**
 * Which sentence, if any, the progress screen adds under its steps.
 *
 * The order matters, and it is the order of how much each one knows:
 *
 * 1. no answer at all wins, because without one nothing else on screen can be trusted;
 * 2. then a recorded sync error, which is the failure screen's business, not this one's — saying it
 *    twice in two different words is how a screen starts contradicting itself;
 * 3. then "nothing has arrived", which needs the total to be absent;
 * 4. then "stalled", which needs it to be present.
 *
 * 3 and 4 cannot both hold, so the screen never shows two of these at once.
 */
export function decideSyncNotice(facts: NoticeFacts): SyncNotice {
    const { stats } = facts;

    if (facts.pollFailures >= NO_ANSWER_POLLS) {
        return "no-answer";
    }
    if (stats.lastSyncError) {
        return "none";
    }
    if (stats.totalPullCount == null) {
        const arrived = stats.initialized === true;
        return !arrived && facts.elapsedMs >= NEVER_STARTED_MS ? "never-started" : "none";
    }
    return facts.msSinceMovement >= STALLED_MS ? "stalled" : "none";
}
