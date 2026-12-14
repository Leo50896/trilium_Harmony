import { webview } from '@kit.ArkWeb';
import { common } from '@kit.AbilityKit';
import { fileIo } from '@kit.CoreFileKit';
import { BusinessError } from '@kit.BasicServicesKit';

import { LOOPBACK_PORT } from '../AssetHttpServer';
import { ENTRY_PATH, safeLogText } from '../../core/serve-plan';
import { E_BUSY, E_CANCELLED, E_INTERNAL, E_INVALID_REQUEST, E_UNAVAILABLE } from '../../core/kit-shape';
import { PanelOutcome, failureOf, printFile, printedAnswer, removeTempFile, tempPathOf } from './PrintFile';

/**
 * The invisible print engine: the host's own `Web` component, its document, and the bytes it produces
 * (task T-01 of job `print-stay-on-note`; walking skeleton of M1).
 *
 * Why this file exists at all. Until this task the host had never opened a `Web` component of its own -
 * `pages/Index.ets` is the only page and `HostRuntime` owns its controller - and the print document was
 * reached by NAVIGATING the application to it, which is the screen the user complained about (PRD §1).
 * This class is the other half of `pages/Index.ets`: the page draws one `Web` component for it, and
 * everything else about that component lives here - its controller, the URL it loads, the poll that says
 * when it has rendered, `createPdf`, the file the bytes land in, the 10 s fence, and the single flight.
 *
 * The four facts a reader needs before touching it:
 *
 * 1. **It gets no proxy.** The document's state is read with `runJavaScript`, which is the one-way
 *    read-only band the boundary contract draws (`docs/jobs/print-stay-on-note/design/api/
 *    host-printdoc.md`, calls C-ENG1 and C-ENG2, both scripts written down there verbatim). Nothing here
 *    is callable from the page, nothing here may be.
 * 2. **It is invisible by layer order, not by opacity** (ADR 0001): the page puts its component behind
 *    the application's own, whole-screen and unshrunk, so the printed page is laid out at the viewport
 *    every earlier measurement was taken at.
 * 3. **Its life ends when the bytes exist.** The layer goes, the controller is replaced, and only then
 *    does the file reach the panel (HLD §3: the process holds one client, not two, while a panel is up).
 * 4. **One fence, one exit.** `ENGINE_TOTAL_BOUND_MS` is a single timer armed at the start, `finished` is
 *    the flag every `await` is followed by, and `finish()` is the only body that takes the engine down.
 *    HLD §4.7 asked for exactly this shape because one number is what a user feels, and several numbers
 *    only make "which one timed out" a guess.
 *
 * The engine's entry is contract §C7 v19 and nothing else: a tap on "print / export as PDF…" for a text
 * note reaches `host/kit/PrintFile.ets` as `printPdf({ notePath })`, which hands the note path to
 * `PrintEngine.instance().start(…)`. The shell-parameter probe that was M1's only door (the ability read a
 * want parameter, validated it with `engineNotePath` below, and left it in `AppStorage` for the page to start
 * this engine) was deleted by task T-07, together with the page's half of that road; `engineNotePath` itself
 * stays, because `start()` is still the one door a note path comes in through (ADR 0012 v3 A1).
 *
 * The engine also owns the answer text. With the page no longer navigating, a text note has no second
 * road to fall back on, so every way out of `start()` is §C7's answer - `printedAnswer()` or a named
 * failure - and never a silent `return;` (ADR 0006 §4 item 5).
 */

/**
 * The print document's own entry path: the application's `ENTRY_PATH` with the device query swapped
 * (HLD §4.2). Derived rather than written again, because two answers to "which file is the page's entry"
 * is how a print URL quietly starts pointing at a path the loopback server does not serve.
 */
const PRINT_ENTRY_PATH: string = ENTRY_PATH.replace('?mobile', '?print');

/**
 * The note path's alphabet (row T-01, "external input"): `root/<noteId>`, and nothing else.
 *
 * It is a whitelist and not a blacklist on purpose. The value arrives from OUTSIDE (`aa start --ps …`
 * today, a kit request in M2) and is pasted after the `#` of a URL this app then loads, so `#`, `?`,
 * whitespace and a leading `/` are the shapes that would change what that URL means - and a whitelist
 * refuses them without having to enumerate them.
 */
const NOTE_PATH_SHAPE: RegExp = /^[A-Za-z0-9_\-/]+$/;

/**
 * The contract's script 1, character for character (`host-printdoc.md` §Format): `1` rendered, `2` the
 * page reported an error, `0` not yet.
 *
 * Numbers rather than strings because whether `runJavaScript`'s answer arrives quoted has never been
 * measured, and a comparison against `'1'` survives both spellings of a number and neither spelling of a
 * word. Template literals because the script's own text is full of `'`: escaping it would make the text
 * on this line differ from the text in the contract, which is the one thing this constant must not do.
 */
const READ_NOTE_READY_SCRIPT: string = `(function(){var r=window._noteReady;if(!r||!r.type)return 0;`
    + `return r.type==='error'?2:1;})()`;

/**
 * The contract's script 2, character for character (`host-printdoc.md` §Format): takes the document's own
 * start-up screen out of the DOM before `createPdf` runs.
 *
 * `index.html` inlines `#splash` (`web/apps/client/src/services/splash.ts:2-3`), and the print document's
 * own `hideSplash()` waits for `bootstrap()` (`web/apps/client/src/index.ts:57`) - while the file's glue,
 * which normally covers that gap, is not installed in this document at all (it needs a proxy). Without
 * this line a screen of the semi-transparent clover can be printed into the paper.
 */
const REMOVE_SPLASH_SCRIPT: string = `(function(){var s=document.getElementById('splash');`
    + `if(s&&s.parentNode)s.parentNode.removeChild(s);return 1;})()`;

/**
 * How often the host asks the document whether it has rendered (host-printdoc.md §Rules 2: at least
 * 100 ms). One number, one declaration: every wait in this file reads it.
 */
const POLL_INTERVAL_MS: number = 100;

/**
 * From the engine going up to `print.print` being called (PRD §6.3, HLD §4.7) - the single fence.
 *
 * What it has to cover: a second client's cold start (measured 873-1088 ms on this device,
 * `docs/arkweb-capability-notes.md:10`) plus the print page's own wait for pending renders, fonts and
 * images (`web/apps/client/src/print.tsx:373-397`) plus `createPdf`. What it does NOT cover is how long
 * the panel stays up - that is `PANEL_ANSWER_BOUND_MS`'s business in `PrintFile.ets`, and HLD §7 keeps
 * the two numbers apart on purpose.
 */
export const ENGINE_TOTAL_BOUND_MS: number = 10000;

/** What `readNoteReady` answers once the page says it is done (`host-printdoc.md` §Format). */
const READY_RENDERED: string = '1';
const READY_FAILED: string = '2';

/**
 * `17100001` is `Init error` (`@ohos.web.webview.d.ts:3464-3466`): the controller is not associated with
 * a component yet.
 *
 * The device meets it on every single run - the component is created by a render pass and the controller
 * is attached a frame later - so it is "not ready", never a failure (host-printdoc.md §Calls C-ENG1 and
 * §Rules 4). Reporting it would turn every export into an error line before the first poll.
 */
const INIT_ERROR_CODE: number = 17100001;

/**
 * The note path a probe parameter is allowed to carry, or `''` when it is not a note path at all.
 *
 * The one implementation of the shape check: `EntryAbility.onCreate` uses it before it logs or stores the
 * shell parameter, and `start()` uses it again on the way in. M2's `notePath` field reuses it as well -
 * one door, one alphabet (row T-01 `Outputs`).
 */
export function engineNotePath(text: string): string {
    const path: string = text === undefined || text === null ? '' : text;
    if (path.length === 0 || path.charAt(0) === '/') {
        return '';
    }
    if (!NOTE_PATH_SHAPE.test(path)) {
        return '';
    }
    return path;
}

/**
 * The URL the engine's document loads: this app's own loopback origin, the print entry, the note in the
 * fragment (HLD §4.2).
 *
 * The port is `AssetHttpServer.LOOPBACK_PORT` and the path is derived from `core/serve-plan.ts` - neither
 * is written a second time here. The fragment is `print.tsx:38-40`'s own `window.location.hash`, and the
 * `?print` query is what `getDevice()` (`web/apps/client/src/index.ts:145-159`) reads to decide that this
 * document is the print page.
 */
export function printDocUrl(notePath: string): string {
    return 'http://127.0.0.1:' + LOOPBACK_PORT + PRINT_ENTRY_PATH + '#' + notePath;
}

/** One second of nothing, so the poll loop does not spin while the document loads. */
function sleep(ms: number): Promise<void> {
    return new Promise<void>((resolve: () => void): void => {
        setTimeout((): void => {
            resolve();
        }, ms);
    });
}

/** The platform's code, or `-1` where the failure carried none. */
function codeOf(err: BusinessError): number {
    return err !== undefined && err !== null && typeof err.code === 'number' ? err.code : -1;
}

/**
 * The engine. One instance per page, one run per export.
 *
 * `pages/Index.ets` owns the instance and hands it two things: the state change that puts its layer into
 * the layout (`onLayer`) and, per run, the note path to render and the callback that receives the file.
 * Nothing else about the page is visible from here - the class holds a controller, not a page.
 */
export class PrintEngine {
    /**
     * The one engine this process has (task T-02).
     *
     * One object, not one per producer: the single-flight latch (`engineBusy`), the layer callback and
     * the loading-layer callback are all state on THIS object, so a second instance would mean a second
     * busy latch - i.e. two engines and two splash raises - which is exactly what PRD §2.7 forbids
     * ("一次点击只出一层"). `pages/Index.ets` owns the page half and builds the object here; the kit
     * road (`PrintFile.printPdf`) reaches the same one.
     */
    private static shared: PrintEngine | null = null;

    /** The process's engine, created on first use. */
    static instance(): PrintEngine {
        if (PrintEngine.shared === null) {
            PrintEngine.shared = new PrintEngine();
        }
        return PrintEngine.shared;
    }

    /**
     * The controller the page's `Web` component is built with.
     *
     * A fresh one per run, because a `WebviewController` is bound to the component that ArkWeb associated
     * it with: the layer leaves the layout at the end of every run, so the next run cannot reuse it.
     */
    controller: webview.WebviewController = new webview.WebviewController();

    /**
     * How the layout is told about the engine's layer: `true` puts it up around `notePath`, `false` takes
     * it down.
     *
     * Assigned by `pages/Index.ets` in `aboutToAppear`; a silent no-op until then, so a test or a future
     * caller cannot make this class throw.
     */
    onLayer: (visible: boolean, notePath: string) => void = (): void => { };

    /**
     * How the page is told to cover the wait with its own start-up screen - and to take that cover away
     * again (task T-02, ADR 0007 option A).
     *
     * `true` raises the layer, `false` lowers it. The page owns the drawing (`showPrintLoading` /
     * `hidePrintLoading` in `pages/Index.ets`); this class owns the two moments: the first line of a
     * claimed export, and the moment the system panel really opened - or the export failed, which is
     * `finish()`'s duty. Same shape as `onLayer` on purpose: two callbacks, two things the page draws.
     *
     * Assigned by `pages/Index.ets` in `aboutToAppear`; a silent no-op until then, for the same reason
     * as `onLayer` - a test or a future caller cannot make this class throw.
     */
    onLoading: (visible: boolean) => void = (): void => { };

    /**
     * How the page is told that this export did NOT produce a print (task T-05, ADR 0010 option A1).
     *
     * The third signal, with the same shape as the two above: the engine owns the MOMENT ("this run
     * failed"), the page owns what is drawn. Until T-05 there were only two - raise and lower - and the
     * page could not tell "the panel opened, drop the cover" from "it failed, drop the cover", because
     * both arrived as `onLoading(false)`. That is why a failed export used to take the card away without
     * a word (PRD §2.3's silence).
     *
     * `reason` is the stage that ended the run - the same word `finish()` logs (`render`, `pdf`, `write`,
     * `bound`, `internal`), and the panel exits in `PrintFile.ets` pass their own stage. It is a LOG word
     * and never reaches the screen: the user is shown ONE sentence for all of them (ADR 0010 B1).
     *
     * Assigned by `pages/Index.ets` in `aboutToAppear`; a silent no-op until then, for the same reason as
     * the two above - a test or a future caller cannot make this class throw.
     */
    onFailed: (reason: string) => void = (): void => { };

    /**
     * The single flight PRD §2.7 asks for: a second export while one is running is one log line, not a
     * second engine (and never a second loading layer).
     */
    private engineBusy: boolean = false;

    /** The fence: `true` from the moment `finish()` has run, i.e. from the moment nothing here may go on. */
    private finished: boolean = true;

    /** The bound's timer, so `finish()` can take it out; `-1` when none is armed. */
    private boundTimer: number = -1;

    /**
     * The last thing the document answered, kept for the bound's error line.
     *
     * The contract asks for the raw text of the last read on a timeout (§Rules 4): when a render never
     * finishes, "what did it say?" is the only question a reader has, and it is gone by the time anybody
     * looks.
     */
    private lastAnswer: string = '';

    /**
     * Renders `notePath` with a document nobody can see, takes its PDF, writes it to `cacheDir`, gives the
     * engine up, and hands the path to the panel - and answers §C7's text on the way out.
     *
     * The order below IS the row's DoD 6 and HLD §3: the loading layer goes up, then the engine's own
     * layer, the poll runs, `#splash` is taken out of that document only after it has rendered,
     * `createPdf` is awaited (never guessed at with a `setTimeout`), the bytes are written, the engine is
     * taken down, and only then does `printFile` open the system panel. Every `await` is followed by a
     * look at `finished`, because the bound's timer can fire in the middle of any of them and a
     * half-rendered page must not reach a printer.
     *
     * **Every way out is an answer** (task T-02, row DoD 10). The page no longer navigates to the print
     * document, so a text note has no second road: a silent `return;` here would be a tapped button that
     * does nothing and says nothing. The five names are §C7's own (`E_BUSY`, `E_UNAVAILABLE`,
     * `E_INTERNAL`, `E_CANCELLED`, `printedAnswer()`), and each cause gets its own sentence -
     * `E_UNAVAILABLE` is "no context" and "no render in time", `E_INTERNAL` is "the page failed", "no
     * paper" and "no file".
     */
    async start(notePath: string, context: common.UIAbilityContext | null,
        onFile?: (path: string) => void): Promise<string> {
        const path: string = engineNotePath(notePath);
        if (path === '') {
            // This is the one input the host still takes from outside (§C7's `notePath`, via `printPdf`),
            // so a refusal is evidence and not a silent return - the sentence has been the same since
            // T-01, when it was written at both doors (task T-07 left one door standing).
            // `E_INVALID_REQUEST` is §C7's name for it (`parseKitCall` refuses the same shapes one
            // layer up, with the same alphabet).
            console.info('[ENGINE] probe refused: notePath shape');
            return failureOf(E_INVALID_REQUEST, 'the note path is not a note path');
        }
        if (this.engineBusy) {
            console.info('[ENGINE] busy, one export at a time');
            return failureOf(E_BUSY, 'one export at a time');
        }
        if (context === null || context === undefined) {
            console.error('[ENGINE-ERROR] stage=start name=' + E_UNAVAILABLE
                + ' detail=no UIAbility context: there is no cacheDir to write the bytes into');
            return failureOf(E_UNAVAILABLE, 'no UIAbility context: the bytes have nowhere to go');
        }

        // The loading layer goes up BEFORE this engine's own component can enter the layout (ADR 0007
        // option A item 1): the engine's document is behind the application's, but a frame in which the
        // cover has not been raised yet is a frame of "nothing happened" after a tap - the sixth grid.
        // Why not the method's very first statement: a REFUSED export (a bad shape, a second tap, no
        // context) must not raise a cover that only `finish(` can take down, and before the engine is
        // claimed `finish(` has nothing to take down.
        this.onLoading(true);
        this.engineBusy = true;
        this.finished = false;
        this.lastAnswer = '';
        this.controller = new webview.WebviewController();
        // Armed before anything can await, and it is the ONLY bound: `finished` below is what stops the
        // steps that are already in flight when it fires.
        this.boundTimer = setTimeout((): void => {
            if (!this.finished) {
                console.error('[ENGINE-ERROR] stage=bound name=' + E_UNAVAILABLE + ' detail=no render within '
                    + ENGINE_TOTAL_BOUND_MS + 'ms last=' + safeLogText(this.lastAnswer));
                this.finish('bound');
            }
        }, ENGINE_TOTAL_BOUND_MS);

        try {
            const startedAt: number = Date.now();
            this.onLayer(true, path);
            const state: string = await this.waitForRender(startedAt);
            if (this.finished) {
                // The bound took the engine down while the poll was in flight and has already written its
                // own line. The caller still needs §C7's text, and "it did not finish in time" is the
                // honest name - the bound IS this method's timeout.
                return failureOf(E_UNAVAILABLE, 'the print page did not render within '
                    + ENGINE_TOTAL_BOUND_MS + 'ms');
            }
            if (state !== READY_RENDERED) {
                console.error('[ENGINE-ERROR] stage=render name=' + E_INTERNAL
                    + ' detail=the print page reported an error of its own');
                this.finish('render');
                return failureOf(E_INTERNAL, 'the print page reported an error of its own');
            }

            // Script 2, after the page says it has rendered and before the paper is taken (contract
            // §Format, "when to call it"). This is a cleanup, not a judgement: a document that refuses it
            // only risks printing its own start-up screen, which the export's readings then catch.
            try {
                await this.controller.runJavaScript(REMOVE_SPLASH_SCRIPT).then((): void => {
                }, (error: BusinessError): void => {
                    console.info('[ENGINE] splash not removed code=' + codeOf(error));
                });
            } catch (error) {
                console.info('[ENGINE] splash not removed code=' + codeOf(error as BusinessError));
            }
            if (this.finished) {
                return failureOf(E_UNAVAILABLE, 'the export was stopped before the paper was taken');
            }

            const bytes: Uint8Array | null = await this.takePdf();
            if (this.finished) {
                return failureOf(E_UNAVAILABLE, 'the export was stopped after the paper was taken');
            }
            if (bytes === null || bytes.byteLength === 0) {
                // An empty stream is the one failure `createPdf` can hand back instead of throwing, and it
                // is the same defect as a refusal: there is no paper to print.
                console.error('[ENGINE-ERROR] stage=pdf name=' + E_INTERNAL + ' detail=createPdf produced '
                    + (bytes === null ? 'no stream' : 'an empty stream'));
                this.finish('pdf');
                return failureOf(E_INTERNAL, 'createPdf produced '
                    + (bytes === null ? 'no stream' : 'an empty stream'));
            }

            const file: string = this.writeBytes(context, bytes);
            if (this.finished) {
                return failureOf(E_UNAVAILABLE, 'the export was stopped before the panel opened');
            }
            if (file === '') {
                console.error('[ENGINE-ERROR] stage=write name=' + E_INTERNAL
                    + ' detail=the bytes could not be written into cacheDir');
                this.finish('write');
                return failureOf(E_INTERNAL, 'the bytes could not be written into cacheDir');
            }
            console.info('[ENGINE] bytes n=' + bytes.byteLength + ' elapsed=' + (Date.now() - startedAt) + 'ms');
            if (onFile !== undefined && onFile !== null) {
                onFile(file);
            }
            // The engine's life ends here (HLD §3): the engine's layer goes, the busy flag clears, and
            // the one client in this process is the application's again while the panel is up. The
            // LOADING layer stays up through this call - see `finish()` - because the panel cannot be
            // open yet.
            this.finish('printed');

            // The third argument is ADR 0007 option A item 2: the panel really opened, so the cover may
            // go. It is deliberately not the panel's CLOSE (`panel` below) - the user is looking at the
            // panel for the whole time it is up.
            const panel: PanelOutcome = await printFile(file, context, (): void => {
                this.panelSettled();
            });
            // Through the one panel exit, and the same deletion rule every other producer follows: the
            // file goes only when the outcome KNOWS the panel has left the window (`PrintFile.ets`'s
            // `gone`, task T-15).
            if (panel.gone) {
                removeTempFile(file);
            }
            console.info('[ENGINE] panel event=' + (panel.event === '' ? 'refused' : panel.event));
            if (panel.event === 'succeed') {
                return printedAnswer();
            }
            if (panel.event === 'cancel') {
                // A user closing the panel is a normal answer (§Rules 5), answered with the contract's
                // cancel name - never as a success, never as an error.
                return failureOf(E_CANCELLED, 'the print panel was closed without printing');
            }
            // No panel was opened (the print entry refused), so nothing replaced the cover and the
            // callback above never ran: this failure exit lands it.
            this.panelSettled();
            return failureOf(panel.name, panel.detail);
        } catch (error) {
            const err = error as BusinessError;
            console.error('[ENGINE-ERROR] stage=internal name=' + E_INTERNAL + ' code=' + codeOf(err));
            this.finish('internal');
            // `finish(` lands the cover on every failure reason except `printed`; the one window left is
            // a throw AFTER the engine went down (the panel half), and it lands here.
            this.panelSettled();
            return failureOf(E_INTERNAL, 'the export failed (code ' + codeOf(err) + ')');
        }
    }

    /**
     * The one exit: takes the engine's layer down, clears the single-flight latch, stops the bound, and
     * says so.
     *
     * Idempotent by the flag it sets first - the bound's timer, a failure branch and the success branch
     * can all reach it, and the first one wins. The order inside is the row's DoD 6: the layout loses the
     * component BEFORE a second export could be admitted.
     *
     * **The cover's failure landing point** (ADR 0007 option A item 3). Every reason except `printed`
     * lands the loading layer here, because every one of them is a failed export and nothing else will
     * take the cover away. `printed` is the one reason that does NOT: `print.print` comes after this
     * call, and dropping the cover here would leave the measured ~197 ms between the engine going down
     * and the panel covering the window as an empty screen - the defect ADR 0007 option C was rejected
     * for. The success path lands it at the panel instead (`panelSettled` below).
     *
     * **And the sentence** (task T-05, ADR 0010 option A1). The failure branch tells the page first, and
     * asks it to drop the cover second - the order is half the mechanism, not a detail: `onFailed` is what
     * turns the card into its failure state and arms the 1.2 s hold, and the page's `hidePrintLoading`
     * ignores a request for exactly that window. Swapped, the sentence would be cut to a frame or two by
     * the engine's own exit.
     */
    private finish(reason: string): void {
        if (this.finished) {
            return;
        }
        this.finished = true;
        if (this.boundTimer >= 0) {
            clearTimeout(this.boundTimer);
            this.boundTimer = -1;
        }
        this.onLayer(false, '');
        this.engineBusy = false;
        if (reason !== 'printed') {
            this.onFailed(reason);
            this.onLoading(false);
        }
        console.info('[ENGINE] engine off reason=' + reason);
    }

    /**
     * The cover's other landing point: the panel half is over.
     *
     * Two callers, one meaning - "from here the user is looking at the panel, or at an export that has
     * already failed". The first is `printFile`'s `onOpened` callback, which runs the instant
     * `print.print` answered a `PrintTask` (ADR 0007 option A item 2); the second is the refusal exit,
     * where no panel ever opened and this method is the only thing that can take the cover away.
     *
     * Landing it twice is harmless on purpose: the page's `hidePrintLoading` goes through
     * `dismissSplash`, whose first test is `splashVisible`.
     */
    private panelSettled(): void {
        this.onLoading(false);
    }

    /**
     * Polls the document's own `window._noteReady` until it answers, the fence stops it, or the page says
     * it failed.
     *
     * Answers `'1'` (rendered), `'2'` (the page reported an error) or `''` (the engine was taken down
     * under it - by the bound, which has already written its own line). The bound is NOT checked here:
     * it is one timer, armed in `start()`, and a second "are we out of time" arithmetic in this loop would
     * be the second number HLD §7 forbids.
     */
    private async waitForRender(startedAt: number): Promise<string> {
        let polls: number = 0;
        let first: string = '';
        // The first answer the DOCUMENT gave, i.e. the first read that was not "the controller is not
        // attached yet". Row DoD 9 needs it on the device: the first answer of a run has to be `0`, or the
        // poll calls a page rendered before it has rendered anything (a "false positive", and the one way
        // this whole road produces a white page that looks like success).
        let firstRead: string = '';
        while (!this.finished) {
            const answer: string = await this.readNoteReady();
            polls += 1;
            const value: string = answer.trim();
            if (polls === 1) {
                first = value;
            }
            if (value.length > 0 && firstRead.length === 0) {
                firstRead = value;
            }
            if (value === READY_RENDERED || value === READY_FAILED) {
                // The device evidence for DoD 9: `first poll` is the very first attempt (`none` when the
                // component was not attached yet - measured on this device), `first read` is the document's
                // own first answer, and `polls`/`elapsed` say how long the wait really was.
                console.info('[ENGINE] first poll=' + (first.length === 0 ? 'none' : first) + ' first read='
                    + (firstRead.length === 0 ? 'none' : firstRead) + ' polls=' + polls
                    + ' elapsed=' + (Date.now() - startedAt) + 'ms');
                return value;
            }
            this.lastAnswer = value;
            await sleep(POLL_INTERVAL_MS);
        }
        return '';
    }

    /**
     * One read of the contract's script 1, and the only place `17100001` is judged.
     *
     * Everything that is not a definitive answer is "not ready": an empty answer, a throw, and the
     * not-yet-attached controller alike (host-printdoc.md §Calls C-ENG1). The raw text is kept for the
     * bound's line - `''` would erase the one reading a timeout wants to show.
     */
    private async readNoteReady(): Promise<string> {
        try {
            return await this.controller.runJavaScript(READ_NOTE_READY_SCRIPT);
        } catch (error) {
            const err = error as BusinessError;
            if (err.code === INIT_ERROR_CODE) {
                return '';
            }
            console.info('[ENGINE] read not ready code=' + codeOf(err));
        }
        return '';
    }

    /**
     * `createPdf` on the engine's own controller, and the bytes it answers with.
     *
     * The arguments are the row's, and each one has a reason: A4 in inches is the platform's own
     * recommended pair (`@ohos.web.webview.d.ts:494`/`:506`); the four margins are ZERO because the
     * paper's 25 mm come from the print page's own `@page` rule (`print.tsx:133-140`), and sending a
     * second set of margins would either double them or override the rule nobody may change (HLD §4.4);
     * backgrounds stay on because a table's shading is content (`print.css` gives `th` a fill).
     *
     * `pdfArrayBuffer()` is awaited rather than raced with a timer: a guess at the duration writes an
     * empty file, and an empty file prints an empty page.
     */
    private async takePdf(): Promise<Uint8Array | null> {
        const configuration: webview.PdfConfiguration = {
            width: 8.27,
            height: 11.69,
            marginTop: 0,
            marginBottom: 0,
            marginLeft: 0,
            marginRight: 0,
            shouldPrintBackground: true
        };
        try {
            const data: webview.PdfData = await this.controller.createPdf(configuration);
            return data.pdfArrayBuffer();
        } catch (error) {
            const err = error as BusinessError;
            // The platform's message stays out of hilog (the same rule `PrintFile.ets` follows): it is not
            // redacted, and what it carries is a sandbox path. The code names the refusal.
            console.error('[ENGINE-ERROR] stage=pdf name=' + E_INTERNAL + ' code=' + codeOf(err));
            return null;
        }
    }

    /**
     * Writes the bytes into this call's own temporary file and answers its absolute path - or `''`.
     *
     * The name comes from `PrintFile.ets`'s `tempPathOf`, so the engine's file follows the same
     * `trilium-print-<stamp>.pdf` convention the panel path has used since task T-02, and the sweep that
     * collects a silent panel's leftovers (`sweepStalePrintFiles`) collects this one too. The write itself
     * is `PageReport.ets:546-553`'s shape: `CREATE | READ_WRITE | TRUNC`, write, close in a `finally`.
     */
    private writeBytes(context: common.UIAbilityContext, bytes: Uint8Array): string {
        const path: string = tempPathOf(context);
        // A copy into a fresh buffer rather than `bytes.buffer`: the platform's view may carry an offset,
        // and writing the whole of its backing store would append whatever sits beside the PDF.
        const buffer: ArrayBuffer = new ArrayBuffer(bytes.byteLength);
        new Uint8Array(buffer).set(bytes);
        try {
            const file = fileIo.openSync(path,
                fileIo.OpenMode.CREATE | fileIo.OpenMode.READ_WRITE | fileIo.OpenMode.TRUNC);
            try {
                fileIo.writeSync(file.fd, buffer);
            } finally {
                fileIo.closeSync(file);
            }
            return path;
        } catch (error) {
            const err = error as BusinessError;
            console.error('[ENGINE-ERROR] stage=write name=' + E_INTERNAL + ' code=' + codeOf(err));
            return '';
        }
    }
}
