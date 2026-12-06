/**
 * Sync status, as the phone can see it (T-11) - the pure mapping from one WebSocket message to
 * the state the banner shows.
 *
 * Where the input comes from: the standalone build runs `@triliumnext/core` in a page-side worker,
 * and every outbound message it broadcasts is re-dispatched to the page as a
 * `trilium:ws-message` CustomEvent (`apps/standalone/src/local-bridge.ts:44`, received by
 * `apps/client/src/services/ws.ts`). Four of those messages describe a sync run:
 *
 *     sync-pull-in-progress  a pull started (may carry {pulled, total})
 *     sync-push-in-progress  a push started
 *     sync-finished          the run converged - everything pushed, everything pulled, hashes checked
 *     sync-failed            the run stopped with an error
 *
 * `packages/trilium-core/src/services/ws.ts` builds them. Each also carries the `lastSyncedPush`
 * counter, and the tempting next step is to compare it with the sync ids this page knows and call
 * the difference "changes not pushed yet" - that is what the desktop launcher's star does
 * (`apps/client/src/widgets/launch_bar/SyncStatus.tsx`). It is not done here, because on this
 * database the answer is wrong: `lastSyncedPush` only advances for rows this instance itself
 * pushed, while every change pulled from the server arrives with a higher id, so the two differ
 * after a perfectly clean sync and stay different for good (measured on the device, see
 * `docs/evidence/M3/T-11-sync-status.md` §3.5, item 2). The banner shows what the engine itself says a
 * `sync-finished` means - everything pushed, everything pulled, content hashes verified - and says
 * nothing about a difference it cannot explain.
 *
 * What is deliberately NOT an input: the `lastSyncError` field of `GET /api/sync/stats`. It is only
 * present while the database is still initializing
 * (`packages/trilium-core/src/routes/api/sync.ts`, the conditional spread in `getStats`), i.e. never
 * on the device this task exists for. A banner built on it would show nothing at all - a silent
 * failure of exactly the kind this task is about. So the state comes from the events above, and the
 * words of a failure come from the answer to the retry that asked for one.
 *
 * This module is also the specification the page-side copy in
 * `compatibility/overlay/standalone/70-sync-status.js` has to match: a WebView cannot import an
 * ArkTS module, so that file carries the same mapping, and `qa/T-11/sync-status.test.mjs` runs one
 * table of messages through both and demands identical results.
 */

/** What the banner is telling the user right now. */
export type SyncPhase = 'unknown' | 'testing' | 'syncing' | 'ok' | 'failed';

/** How far a pull has got, as the banner shows it. */
export interface SyncProgress {
    pulled: number;
    total: number;
    /** `pulled / total`, rounded, 0..100 - never NaN (see `applySyncMessage`). */
    percent: number;
}

/** Everything the banner needs to know, in one value. */
export interface SyncStatusState {
    phase: SyncPhase;
    /** The pull's progress while `phase` is `syncing`, else null. */
    progress: SyncProgress | null;
    /** When the last successful sync finished, in milliseconds since the epoch, or null. */
    lastSuccessAt: number | null;
    /** The words of the last failure, when something was able to name them. */
    reason: string | null;
    /** What set the current phase: a `sync-*` event type, `retry`, or `test-button`. */
    litBy: string;
}

/**
 * The parts of a WebSocket message this module reads.
 *
 * `lastSyncedPush` is part of every `sync-*` payload and is listed so the shape is complete, but it
 * is deliberately not read: see the header for why its difference from the sync ids this page knows
 * says nothing the user can trust.
 */
export interface SyncWireMessage {
    type?: string;
    lastSyncedPush?: number;
    progress?: { pulled?: number; total?: number };
}

/** What `POST /api/sync/now` answers (`packages/trilium-core/src/services/sync.ts`, the `sync()` result). */
export interface SyncRetryResult {
    success?: boolean;
    message?: string;
    errorCode?: string;
}

/** What the banner shows: the words, the tone, and whether the retry is offered. */
export interface SyncStatusView {
    label: string;
    detail: string;
    tone: 'neutral' | 'busy' | 'ok' | 'error';
    retry: boolean;
    /** The retry button's own label, so the two copies of this table cannot drift on it either. */
    retryLabel: string;
    /** Which event lit the phase - the line the device evidence quotes. */
    litBy: string;
}

/**
 * How much of a failure message the banner keeps.
 *
 * The same limit upstream applies before it shows a sync error in a toast
 * (`apps/client/src/services/sync.ts`), so the two surfaces cannot disagree about how much of an
 * error is worth reading.
 */
export const MAX_REASON_CHARS = 200;

/** The state before anything has happened: no claim, no time, no reason. */
export function initialSyncStatus(): SyncStatusState {
    return {
        phase: 'unknown',
        progress: null,
        lastSuccessAt: null,
        reason: null,
        litBy: 'none'
    };
}

/**
 * The state after one WebSocket message.
 *
 * `now` is the instant the message arrived - injected rather than read here, so "the last success
 * time" is a value a test can compare.
 *
 * A message of any other type changes nothing: the page receives pings, entity updates and toasts
 * on the same channel, and none of them says anything about syncing.
 */
export function applySyncMessage(state: SyncStatusState, message: SyncWireMessage, now: number): SyncStatusState {
    const type = message.type;

    if (type === 'sync-pull-in-progress') {
        return {
            ...state,
            phase: 'syncing',
            progress: toProgress(message.progress),
            reason: null,
            litBy: 'sync-pull-in-progress'
        };
    }

    if (type === 'sync-push-in-progress') {
        return {
            ...state,
            phase: 'syncing',
            progress: null,
            reason: null,
            litBy: 'sync-push-in-progress'
        };
    }

    if (type === 'sync-finished') {
        return {
            ...state,
            phase: 'ok',
            progress: null,
            lastSuccessAt: now,
            reason: null,
            litBy: 'sync-finished'
        };
    }

    if (type === 'sync-failed') {
        // A failure says nothing about the last success - erasing it would tell the user "never
        // synced" about a database that synced a minute ago. It cannot name itself either: the
        // event carries only the push counter, so `reason` keeps whatever a retry last named. A
        // repeat failure therefore shows the cause already known instead of throwing it away -
        // measured on the device, where the timer's next failure erased the retry's answer 20 s
        // after the user had read it (docs/evidence/M3/T-11-sync-status.md §3.5, item 3). Only a new
        // attempt (`sync-pull-in-progress`, `sync-push-in-progress`, `startRetry`) clears it.
        return {
            ...state,
            phase: 'failed',
            progress: null,
            reason: state.reason,
            litBy: 'sync-failed'
        };
    }

    return state;
}

/**
 * The state a tap on "retry" produces, before the worker has said anything.
 *
 * The retry posts `/api/sync/now`, and that route does not answer until the whole run is over -
 * which offline is the platform's DNS timeout, measured at 20.3 s in `T-10-sync-page.md` §7. So the
 * tap is answered here, at once, instead of leaving the banner unchanged until the run ends.
 */
export function startRetry(state: SyncStatusState): SyncStatusState {
    return {
        ...state,
        phase: 'syncing',
        progress: null,
        reason: null,
        litBy: 'retry'
    };
}

/**
 * The state after the retry's own answer.
 *
 * This is where a failure's words come from. The `sync-failed` event cannot carry them - it is
 * built from the push counter alone (`packages/trilium-core/src/services/ws.ts`) - so a background
 * failure can only be reported as "sync failed", while a failure the user asked for can also say
 * why. Long answers are cut the way upstream cuts them in its own toast (200 characters) so the
 * banner cannot grow a wall of text over the note.
 */
export function finishRetry(state: SyncStatusState, result: SyncRetryResult | null | undefined, now: number): SyncStatusState {
    if (result && result.success === true) {
        return {
            ...state,
            phase: 'ok',
            progress: null,
            lastSuccessAt: now,
            reason: null,
            litBy: 'retry'
        };
    }

    return {
        ...state,
        phase: 'failed',
        progress: null,
        reason: reasonOf(result),
        litBy: 'retry'
    };
}

/**
 * The state a tap on the settings page's "Test now" button produces.
 *
 * That button posts `/api/sync/test`, which logs in to the sync server before it answers - offline
 * the same 20 s. It is not a sync run, so the phase is its own: the banner says "testing the
 * connection" rather than claiming a sync nobody started.
 */
export function startTesting(state: SyncStatusState): SyncStatusState {
    return {
        ...state,
        phase: 'testing',
        progress: null,
        reason: null,
        litBy: 'test-button'
    };
}

/**
 * What the banner shows for a state: the words, the tone, and whether it offers the retry.
 *
 * `lang` is the page's own language (`document.body.lang`, which upstream sets from the user's
 * choice), and `formatTime` turns the success instant into the clock time the banner prints -
 * injected, so the unit case compares a value instead of whatever the machine's clock says.
 */
export function describeSyncStatus(state: SyncStatusState, lang: string, formatTime: (ms: number, lang: string) => string = formatClock): SyncStatusView {
    const words = wordsFor(lang);

    switch (state.phase) {
        case 'testing':
            return { label: words.testing, detail: '', tone: 'busy', retry: false, retryLabel: words.retry, litBy: state.litBy };
        case 'syncing':
            return {
                label: words.syncing,
                detail: state.progress ? state.progress.pulled + '/' + state.progress.total : '',
                tone: 'busy',
                retry: false,
                retryLabel: words.retry,
                litBy: state.litBy
            };
        case 'ok':
            return {
                label: state.lastSuccessAt === null ? words.ok : words.ok + ' ' + formatTime(state.lastSuccessAt, lang),
                detail: '',
                tone: 'ok',
                retry: false,
                retryLabel: words.retry,
                litBy: state.litBy
            };
        case 'failed':
            return {
                label: words.failed,
                detail: state.reason === null ? words.noReason : state.reason,
                tone: 'error',
                retry: true,
                retryLabel: words.retry,
                litBy: state.litBy
            };
        default:
            return { label: words.unknown, detail: '', tone: 'neutral', retry: false, retryLabel: words.retry, litBy: state.litBy };
    }
}

/** `pulled / total` as a percentage, or null where there is no total to divide by. */
function toProgress(progress: { pulled?: number; total?: number } | undefined): SyncProgress | null {
    if (!progress) {
        return null;
    }
    const pulled = typeof progress.pulled === 'number' ? progress.pulled : 0;
    const total = typeof progress.total === 'number' ? progress.total : 0;
    if (!(total > 0)) {
        return null;
    }
    return { pulled, total, percent: Math.min(100, Math.max(0, Math.round((pulled / total) * 100))) };
}

/**
 * The words of a failed retry, cut to `MAX_REASON_CHARS`, or null when it named no cause.
 */
function reasonOf(result: SyncRetryResult | null | undefined): string | null {
    const message = result && typeof result.message === 'string' ? result.message.trim() : '';
    if (message.length === 0) {
        return null;
    }
    return message.length > MAX_REASON_CHARS ? message.slice(0, MAX_REASON_CHARS) + '…' : message;
}

/** The two languages the banner speaks, chosen by the page's own `lang`. */
const TEXT = {
    zh: {
        unknown: '同步状态未知',
        testing: '正在测试连接…',
        syncing: '同步中…',
        ok: '已同步',
        failed: '同步失败',
        noReason: '（这次失败没有给出原因）',
        retry: '重试'
    },
    en: {
        unknown: 'Sync status unknown',
        testing: 'Testing the connection…',
        syncing: 'Syncing…',
        ok: 'Synced',
        failed: 'Sync failed',
        noReason: '(this failure carried no reason)',
        retry: 'Retry'
    }
};

/**
 * The word set for a `lang`, defaulting to English for anything that is not Chinese.
 *
 * `document.body.lang` holds Trilium's own locale id, not a BCP 47 tag: upstream sets it from the
 * user's choice, and that table's Chinese entries are `cn` and `tw`
 * (`packages/commons/src/lib/i18n.ts`, `UNSORTED_LOCALES`). Reading only a `zh` prefix therefore
 * showed an English strip on a Chinese page - measured on the device, see
 * `docs/evidence/M3/T-11-sync-status.md` §3.5, item 1.
 */
function wordsFor(lang: string): typeof TEXT.zh {
    return isChinese(lang) ? TEXT.zh : TEXT.en;
}

/** Whether a page locale is one of the two Chinese catalogues upstream ships. */
function isChinese(lang: string): boolean {
    if (typeof lang !== 'string') {
        return false;
    }
    const id = lang.toLowerCase();
    return id.startsWith('zh') || id === 'cn' || id === 'tw'
        || id.startsWith('cn-') || id.startsWith('tw-');
}

/** The success instant as a clock time in the page's own locale - the default `formatTime`. */
function formatClock(ms: number, lang: string): string {
    return new Date(ms).toLocaleTimeString(lang, { hour: '2-digit', minute: '2-digit' });
}
