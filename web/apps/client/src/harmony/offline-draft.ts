/**
 * Offline draft, load order 96 (task T-01 of job `offline-sync`, milestone M1 - the walking skeleton).
 *
 * The problem this file is for, in one sentence: the characters an editor has not saved yet live in
 * memory only (the editor's own buffer, and the client's one-second queue above it), so a process
 * that the system kills - or that the user swipes away - takes the last few seconds of typing with
 * it, and a save that has stopped to ask the user a question can hold that text for as long as the
 * dialog is left open.
 *
 * What this file adds is a MOMENT, not a mechanism (ADR 0003, accepted as option A): the page is
 * hidden (the app went to the background, or the tab is going away), so whatever an editor holds and
 * has not saved is written through the draft channel 0.108 already has -
 * `POST /api/notes/:noteId/revisions/draft`, which keeps it as a row of the note's `revisions` with
 * `source = 'draft'`. That row syncs like any other row, so it survives the process, appears in the
 * note's version history on every device, and can be restored from there.
 *
 * Three things this file deliberately does NOT do:
 *
 *  - it never calls `NoteSaver.keepDraft()`. That function is the one existing caller of the same
 *    endpoint, and its success path shows a 15-second toast - a toast on every switch to the
 *    background is how a feature like this gets switched off by the user, and it would change what
 *    the screen shows (the PRD's "layout unchanged"). The endpoint is called directly instead, and
 *    nothing is visible to the user either way;
 *  - it draws nothing: no element, no class, no stylesheet. The only thing it produces besides the
 *    revision itself is a line of the page log, which reaches the device log under the console tag;
 *  - it does not decide what is "unsaved": that is asked of the savers of the page's editors
 *    (`services/note_save.ts`'s `pageDurability()`), which is also where "is this save waiting for
 *    the user?" lives (`NoteSaver.onPausedForDurability`, fired right before the conflict question
 *    is shown).
 *
 * And one thing it must never do, learned on the device (2026-12-02, first HAP with this module):
 * **it must not load the editor stack before the application has published `window.glob`.**
 * `services/note_save.ts` imports `services/utils.ts`, and that module ends with
 * `export const isStandalone = window.glob.isStandalone;` - read when the module is EVALUATED, not
 * when it is used. `window.glob` is created by `apps/client/src/index.ts`'s `setupGlob()`
 * (`index.ts:110`), which waits for the database worker's `/bootstrap` answer. The first version of
 * this file reached for `note_save` from `installOfflineDraft()` itself, so the import ran before
 * that answer, `utils.ts` threw `TypeError: Cannot read properties of undefined (reading
 * 'isStandalone')`, and the whole application died with "Trilium failed to start" - with every
 * machine-side DoD green. Hence {@link whenAppReady}: the editors are reached only once the
 * application says it is up, and a flush that arrives before that gives up instead of importing.
 *
 * The ID of a draft is worked out FROM THE TEXT, not drawn: the endpoint answers a repeated
 * `revisionId` out of the row that already exists and does not refresh its content
 * (`routes/api/revisions.ts:249-258`), so a random ID would add a revision on every retry, and a
 * reused one would silently drop the text typed since. ADR 0003 condition 4 asks for exactly this.
 *
 * Nothing at the top level of this module touches `window` or `document`: it is imported by unit
 * cases under plain `node` as well as by `harmony/boot.ts` in the page, the same shape
 * `harmony/sync-destination.ts` has.
 *
 * WHERE THIS WRITE PATH MAY RUN - read this before copying its shape into anything else: the request
 * carries no `x-csrf-token` and no `trilium-component-id`, and it is only allowed to work because
 * this layer is shipped in the STANDALONE page, whose fetch goes to the in-page worker's own route
 * table (`apps/standalone/src/main.ts:3` is the only place that imports `harmony/boot`), where every
 * middleware is dropped (`apps/standalone/src/lightweight/browser_routes.ts:96-107`). The same
 * request against a server-served page would be refused as unauthenticated - correctly. So a second
 * caller of an `/api/...` route from this layer must carry whatever credentials the route it reaches
 * actually requires, instead of imitating this one.
 */

/**
 * How long the module waits for the application's page globals, and how often it asks while it
 * waits. Both numbers are `harmony/sync-destination.ts`'s own (`STARTUP_TIMEOUT_MS`,
 * `STARTUP_POLL_MS`): the same wait, in the same layer, for the same moment.
 */
const STARTUP_TIMEOUT_MS = 20000;
const STARTUP_POLL_MS = 200;

/** How long one note waits between two drafts: at most one per note per five seconds (ADR 0003). */
export const DRAFT_THROTTLE_MS = 5000;

/**
 * The outcome of one flush, as the task row names it.
 *
 * `kept` - the note keeps versions and the draft is a row of it now; `not-versioned` - the note has
 * versioning off (or its snapshot limit is zero), so the text is NOT protected and the caller is
 * told so instead of being told it was kept; `no-buffer` - nothing was sent: the editor holds no
 * change, or this note was flushed less than {@link DRAFT_THROTTLE_MS} ago; `failed` - the request
 * did not get an answer.
 */
export type FlushOutcome = 'kept' | 'not-versioned' | 'no-buffer' | 'failed';

/**
 * What the savers of the page's editors offer this module (implemented by
 * `services/note_save.ts`'s `pageDurability()`, faked by this task's unit case).
 *
 * `getLatestData()` is upstream's own read and is typed to answer synchronously OR as a promise, so
 * everything here is awaited.
 */
export interface DraftSource {
    /** The notes whose editor holds changes that are not saved. */
    pendingNoteIds(): string[] | Promise<string[]>;
    /** The changes that the editor of `noteId` holds now, or `undefined` once it holds none. */
    getPendingBuffer(noteId: string): DraftBuffer | undefined | Promise<DraftBuffer | undefined>;
    /** The version the editor's content is based on: what the draft is written against. */
    getBase(noteId: string): DraftBase | undefined | Promise<DraftBase | undefined>;
    /** Whether a save of `noteId` waits for the user, or for its own draft to be kept. */
    isPaused?(noteId: string): boolean;
    /** Registers the hook a save of some note calls when it stops to ask the user. */
    onPausedForDurability?(listener: (noteId: string) => void): void;
}

/** The changes an editor holds: its content, and the attachment rows it changed. */
export interface DraftBuffer {
    content: string;
    attachments?: unknown[];
}

/** The version an editor's content is based on - the three fields a draft request needs of it. */
export interface DraftBase {
    blobId: string;
    type: string;
    mime: string;
    /** The text the note holds under `blobId`, where the editor knows it: the thing to compare to. */
    content?: string;
}

/** What a flush reads from the page, all of it injectable so a case can drive it under `node`. */
export interface OfflineDraftDeps {
    window?: any;
    document?: any;
    fetch?: (request: any) => Promise<any>;
    log?: { info(line: string): void };
    /** The clock a case controls; milliseconds, as `Date.now()` counts them. */
    now?: () => number;
    /** Where the buffers come from; defaults to the page's own editors. */
    source?: DraftSource;
    /**
     * How long to wait for the application's page globals, and how often to ask. Defaults to the
     * two constants below; a case passes its own so it can observe a wait in milliseconds instead
     * of depending on a poll interval, and so no pending timer outlives it.
     */
    startup?: { timeoutMs?: number; pollMs?: number };
}

/** The page's own `window`, or `undefined` under `node`. */
function pageWindow() {
    return typeof window === 'undefined' ? undefined : window;
}

/**
 * The page's editors, reached LATE and once.
 *
 * Late, for two reasons. A static import of `services/note_save.ts` would drag the editor stack -
 * Preact components, the toast layer, the whole transport - into every page that evaluates the
 * layer, and it would also make this module unimportable under plain `node`, which is where its
 * unit case runs it (no bundler, no loader flags). The promise is kept so a page that is hidden
 * twice does not import twice.
 */
let pageSourcePromise: Promise<DraftSource> | undefined;

function pageSource() {
    if (!pageSourcePromise) {
        pageSourcePromise = import("../services/note_save").then((module) => module.pageDurability());
    }
    return pageSourcePromise;
}

/** The clock, with no start-up cost: `now()` is called once per flush, never in a loop. */
function nowOf(deps: OfflineDraftDeps) {
    return deps.now ?? (() => Date.now());
}

/** Whether the application has published its page globals yet: `setupGlob()` in `index.ts`. */
function hasGlob(win: any) {
    return !!(win && win.glob);
}

/**
 * Runs `run` once the application has published `window.glob`, and gives up after
 * {@link STARTUP_TIMEOUT_MS} with one log line.
 *
 * Why a wait for a FACT and not `setTimeout(run, N)`: a fixed delay is a guess that happens to work
 * on the machine it was measured on. This waits for the condition itself, re-asked until it holds -
 * the same shape, with the same two numbers, that `harmony/sync-destination.ts` uses to wait for the
 * very same moment (`whenAppReady` there, which is what `window.glob` being complete means).
 */
function whenAppReady(win: any, deps: OfflineDraftDeps, run: () => void) {
    const log = logOf(deps);
    const timeoutMs = deps.startup?.timeoutMs ?? STARTUP_TIMEOUT_MS;
    const pollMs = deps.startup?.pollMs ?? STARTUP_POLL_MS;
    const deadline = Date.now() + timeoutMs;
    const tick = () => {
        if (hasGlob(win)) {
            run();
            return;
        }
        if (Date.now() >= deadline) {
            log.info('[offline-draft] the application never published its globals - no drafts');
            return;
        }
        setTimeout(tick, pollMs);
    };
    tick();
}

/** The log line of one flush, on one line, so the device log stays greppable. */
function logOf(deps: OfflineDraftDeps) {
    return deps.log ?? console;
}

/** The API root of the page's own requests (`glob.baseApiUrl`), or upstream's default. */
function apiRootOf(win: any) {
    const glob = win && win.glob;
    return glob && typeof glob.baseApiUrl === 'string' ? glob.baseApiUrl : 'api/';
}

/** The draft endpoint of one note, resolved against the page that is running. */
function draftUrlOf(win: any, doc: any, noteId: string) {
    const base = doc && typeof doc.baseURI === 'string'
        ? doc.baseURI
        : (win && win.location ? win.location.href : undefined);
    return new URL(
        apiRootOf(win) + 'notes/' + encodeURIComponent(noteId) + '/revisions/draft', base).href;
}

/** The origin of the page this module is running in, or `'none'` when it cannot be read. */
function pageOrigin(win: any) {
    try {
        const here = win && win.location;
        return here && typeof here.origin === 'string' && here.origin.length > 0 ? here.origin : 'none';
    } catch (error) {
        return 'none';
    }
}

/** The origin of an address, or `'none'` when it has none this code can name. */
function originOf(href: string) {
    try {
        return new URL(href).origin;
    } catch (error) {
        return 'none';
    }
}

/**
 * The page's transport: the app's own, so the request goes wherever the application's requests go
 * (`standaloneApi.localFetch` on the phone, `fetch` on a page served by a server). The same two
 * branches `harmony/sync-destination.ts` takes when it reads an option.
 */
function pageFetch(win: any) {
    return async (request: any) => {
        const localFetch = win && win.standaloneApi ? win.standaloneApi.localFetch : undefined;
        return typeof localFetch === 'function' ? await localFetch(request) : await win.fetch(request);
    };
}

/**
 * The ID of the draft of one buffer.
 *
 * Worked out from `noteId + base blobId + content`, so that the same text under the same base is the
 * same revision (a retry writes nothing new: `routes/api/revisions.ts:249-258` answers an existing
 * ID out of its row and does not refresh its content) while changed text or a changed base is a new
 * one (and is therefore never dropped as "already kept"). ADR 0003 condition 4.
 *
 * What it is, stated without optimism: an UNSALTED FNV-1a pair (two offset bases) over those three
 * inputs, cut to twelve base-36 characters. The first seven carry the first pass exactly (32 bits,
 * its leading digit partial); the next five are the most significant digits of the second pass, about
 * 26 bits - so roughly **58 bits**, not the ~62 that twelve unconstrained base-36 digits would hold.
 * Twelve characters is the width upstream's own revision IDs use (`randomString(12)`) and it is
 * inside the endpoint's `^[a-zA-Z0-9_]{1,32}$`.
 *
 * It is not a fingerprint the system did not already have, and it is not a secret: `blobId` is a
 * content hash of the same body (`abstract_becca_entity.ts:260`), and for a protected note that hash
 * is already over the plaintext. What this ID must do is change whenever the CONTENT changes - it is
 * a revision's identity, not an authorisation. Nothing here is logged, and no line of any log carries
 * the text (see {@link reasonOf} for the one place foreign text is printed at all).
 */
function draftIdOf(noteId: string, blobId: string, content: string) {
    const text = noteId + '\u0000' + blobId + '\u0000' + content;
    const first = fnv1a(text, 0x811c9dc5);
    const second = fnv1a(text, 0x01000193);
    return (pad7(first) + pad7(second)).slice(0, 12);
}

/** One FNV-1a pass over the UTF-16 code units of `text`, as an unsigned 32-bit number. */
function fnv1a(text: string, offsetBasis: number) {
    let hash = offsetBasis >>> 0;
    for (let index = 0; index < text.length; index++) {
        const code = text.charCodeAt(index);
        hash = (hash ^ (code & 0xff)) >>> 0;
        hash = Math.imul(hash, 0x01000193) >>> 0;
        hash = (hash ^ (code >>> 8)) >>> 0;
        hash = Math.imul(hash, 0x01000193) >>> 0;
    }
    return hash >>> 0;
}

/** An unsigned 32-bit number in base 36, at least seven characters wide - the widest it needs. */
function pad7(value: number) {
    return value.toString(36).padStart(7, '0');
}

/**
 * What went wrong, in one line, with the page-breaking characters taken out: this text is a
 * transport's own words, and a newline in `console.info` would make one log line look like two.
 */
function reasonOf(error: unknown) {
    const text = error instanceof Error ? error.message : String(error);
    return text.replace(/[\u0000-\u001f\u007f]+/g, '?').slice(0, 120);
}

/** The body of one draft: the whole note, in the format its base was read in. */
function draftRequestOf(noteId: string, base: DraftBase, buffer: DraftBuffer) {
    const request: Record<string, unknown> = {
        revisionId: draftIdOf(noteId, base.blobId, buffer.content),
        type: base.type,
        mime: base.mime,
        content: buffer.content
    };
    if (buffer.attachments && buffer.attachments.length > 0) {
        request.attachments = buffer.attachments;
    }
    return request;
}

/**
 * Keeps the changes that the editor of `noteId` holds as a revision of that note, unless there are
 * none, or this note was kept less than {@link DRAFT_THROTTLE_MS} ago.
 *
 * The endpoint is idempotent BY `revisionId` (`routes/api/revisions.ts:249-258`), so a repeated
 * flush of the same text answers `kept` a second time without writing anything - that is the
 * endpoint's own contract, not this module's bookkeeping.
 */
export async function flushDraft(deps: OfflineDraftDeps, noteId: string): Promise<FlushOutcome> {
    const log = logOf(deps);
    const source = await sourceOf(deps);
    if (!source) {
        return 'failed';
    }
    const now = nowOf(deps)();

    const buffer = await source.getPendingBuffer(noteId);
    if (!buffer || typeof buffer.content !== 'string') {
        return 'no-buffer';
    }
    const base = await source.getBase(noteId);
    if (!base) {
        return 'no-buffer';
    }
    // An editor reports its text as its latest data even right after a save, so the base's own text
    // is what tells "changed" from "nothing to keep". Where the base cannot say what it holds, the
    // draft is written: keeping a needless revision is recoverable, losing the text is not.
    if (typeof base.content === 'string' && base.content === buffer.content) {
        return 'no-buffer';
    }
    // ADR 0003 condition 1: one write per note per five seconds. A note inside the window is not
    // sent, and the caller is told the only thing this module can honestly say about it - nothing
    // went out. False here is the difference between "a large note writes a revision per glance at
    // another app" and "a large note writes one per minute".
    const lastKept = lastFlushedAt.get(noteId);
    if (typeof lastKept === 'number' && now - lastKept < DRAFT_THROTTLE_MS) {
        return 'no-buffer';
    }

    const win = 'window' in deps ? deps.window : pageWindow();
    const doc = deps.document ?? (win && win.document);
    const send = deps.fetch ?? pageFetch(win);
    const url = draftUrlOf(win, doc, noteId);
    // The address is a relative path resolved against the page's `baseURI`, which the page can
    // change (`<base href>`). Nothing about this module's write path may leave the page it belongs
    // to, so the address is held to the same rule `harmony/sync-destination.ts` holds its own to
    // (`isThisPageOrigin`, `:335-338`): same origin as the page, or nothing is sent at all. Today the
    // base is the loopback page, which is exactly why this costs one comparison.
    const own = pageOrigin(win);
    if (own === 'none' || originOf(url) !== own) {
        log.info('[offline-draft] refused note=' + noteId + ' origin=' + originOf(url));
        return 'failed';
    }
    const request = draftRequestOf(noteId, base, buffer);

    let answer: any;
    try {
        const response = await send(new Request(url, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(request)
        }));
        if (!response || response.ok === false) {
            // The endpoint answered, and the answer is not a draft. The page says so and stops:
            // there is nothing a retry of the same bytes would do differently.
            log.info('[offline-draft] failed note=' + noteId + ' status='
                + (response ? response.status : 'none'));
            return 'failed';
        }
        answer = await response.json();
    } catch (error) {
        log.info('[offline-draft] failed note=' + noteId + ' reason=' + reasonOf(error));
        return 'failed';
    }

    // The window counts ANSWERED flushes only: a request that failed carries no mark, so the next
    // hide tries again instead of waiting a whole period out on a network that already recovered.
    lastFlushedAt.set(noteId, now);
    if (answer && answer.isKept === true) {
        return 'kept';
    }
    // The note keeps no versions, so the text is NOT protected - and this is the one place the
    // difference has to reach somebody: one line, at the page's own log level, in the wording ADR
    // 0003 condition 3 asks for. Nothing is drawn and nothing is thrown: the user is not told, and
    // the caller is told the truth instead.
    log.info('[offline-draft] not-versioned note=' + noteId);
    return 'not-versioned';
}

/** The revision IDs of the drafts this page already kept, and when: the throttle window's memory. */
const lastFlushedAt = new Map<string, number>();

/**
 * Where a flush reads its buffers from: the page's editors, unless a case handed it a fake.
 *
 * The page path is gated on {@link hasGlob}, and that gate is the fix for the crash described at the
 * top of this file: reaching the editors loads `services/note_save.ts` -> `services/utils.ts`, which
 * reads `window.glob` while it is being evaluated. Before the application published its globals,
 * this gives up - a page that is hidden while it is still starting has nothing unsaved to keep.
 */
async function sourceOf(deps: OfflineDraftDeps): Promise<DraftSource | undefined> {
    if (deps.source) {
        return deps.source;
    }
    const win = 'window' in deps ? deps.window : pageWindow();
    if (!hasGlob(win)) {
        logOf(deps).info('[offline-draft] the page is still starting - no flush');
        return undefined;
    }
    try {
        return await pageSource();
    } catch (error) {
        logOf(deps).info('[offline-draft] the page\'s editors are not reachable reason='
            + reasonOf(error));
        return undefined;
    }
}

/** Whether the page is off screen: the platform's own answer, either way it is spelled. */
function isHidden(doc: any) {
    return doc.visibilityState === 'hidden' || doc.hidden === true;
}

/**
 * Flushes every note whose editor holds changes, and writes one line with the count of each
 * outcome - the line the device record reads to see that the moment was reached at all.
 *
 * Never rejects: it runs from a page event, and a rejected promise there is an unhandled rejection
 * in the one place nobody is watching.
 */
async function flushPending(deps: OfflineDraftDeps, reason: string) {
    const log = logOf(deps);
    try {
        const source = await sourceOf(deps);
        if (!source) {
            return;
        }
        const noteIds = await source.pendingNoteIds();
        const counts: Record<string, number> = {
            'no-buffer': 0, kept: 0, 'not-versioned': 0, failed: 0
        };
        for (const noteId of noteIds) {
            const outcome = await flushDraft({ ...deps, source }, noteId);
            counts[outcome] += 1;
        }
        log.info('[offline-draft] ' + reason + ' notes=' + noteIds.length
            + ' kept=' + counts.kept + ' not-versioned=' + counts['not-versioned']
            + ' no-buffer=' + counts['no-buffer'] + ' failed=' + counts.failed);
    } catch (error) {
        // Same shape as the other two failure lines in this file: the trigger's own name, and the
        // cause. A record that greps `reason=` finds every way a draft can fail to be written.
        log.info('[offline-draft] ' + reason + ' failed to read the editors reason=' + reasonOf(error));
    }
}

/**
 * Listens for the two moments a page goes away, and flushes what the editors hold at that moment.
 *
 * The first of them is the one that matters: this WebView does deliver `visibilitychange` (the
 * phase recorder in `harmony/page-phases.ts` already listens to it), and a process killed from the
 * background fires nothing else at all. `pagehide` is a pure addition - the note-saving path of
 * 0.108 never listens to it (ADR 0003) - and costs one listener.
 *
 * Nothing here is a self-install marker: `harmony/boot.ts` is evaluated once per document and calls
 * this once, which is the whole guard this module needs.
 */
export function installOfflineDraft(deps: OfflineDraftDeps = {}): void {
    const win = 'window' in deps ? deps.window : pageWindow();
    const doc = deps.document ?? (win && win.document);
    const log = logOf(deps);
    if (!win || !doc || typeof doc.addEventListener !== 'function') {
        return;
    }

    doc.addEventListener('visibilitychange', () => {
        if (!isHidden(doc)) {
            return;
        }
        void flushPending(deps, 'hidden');
    });
    if (typeof win.addEventListener === 'function') {
        win.addEventListener('pagehide', () => {
            void flushPending(deps, 'pagehide');
        });
    }
    // The moment the ADR names first: a save that has stopped to ask which version to keep can hold
    // the text for as long as the question is left open. `note_save.ts` fires this right before the
    // question is shown, and this module answers it with the same flush - the same path, the same
    // five-second window, the same endpoint.
    //
    // Registered only once the application is up, never at install time: reaching the savers loads
    // the editor stack, and that stack reads `window.glob` while it is evaluated (the crash at the
    // top of this file). `boot.ts` calls this before the application exists, so the wait is the
    // difference between a draft and a dead app.
    whenAppReady(win, deps, () => {
        void sourceOf(deps).then((source) => {
            if (typeof source?.onPausedForDurability !== 'function') {
                // `sourceOf()` has already said why (still starting / not reachable); nothing to add.
                return;
            }
            source.onPausedForDurability((noteId: string) => {
                // The one call in this file with nothing above it to catch: a paused save calls
                // straight in from `note_save.ts`, so an editor whose read throws would otherwise be
                // an unhandled rejection - in the module whose header promises it never throws.
                void flushDraft({ ...deps, source }, noteId).catch((error) => {
                    log.info('[offline-draft] paused flush failed note=' + noteId
                        + ' reason=' + reasonOf(error));
                });
            });
            // A positive line, so a device log can tell "the hook is on" from "it never got there":
            // without it the only evidence is the negative line the wait writes twenty seconds
            // later, and an absence is not something a record can quote.
            log.info('[offline-draft] pause hook registered');
        }).catch((error) => {
            // Reaching the savers is the one step whose failure is not already logged below it.
            log.info('[offline-draft] the page\'s editors are not reachable reason=' + reasonOf(error));
        });
    });

    log.info('[offline-draft] installed');
}
