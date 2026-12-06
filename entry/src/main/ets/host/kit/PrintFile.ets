import { webview } from '@kit.ArkWeb';
import { common } from '@kit.AbilityKit';
import { fileIo } from '@kit.CoreFileKit';
import { BusinessError, print } from '@kit.BasicServicesKit';
import { window } from '@kit.ArkUI';

import {
    KitCall,
    E_CANCELLED,
    E_INTERNAL,
    E_UNAVAILABLE,
    toKitError
} from '../../core/kit-shape';
import { safeLogText } from '../../core/serve-plan';
import { DownloadDelegate, DownloadOutcome } from '../DownloadDelegate';
import { PrintEngine } from './PrintEngine';

/**
 * `printPdf` - hand ONE file inside this app's sandbox to the system print panel (task T-02 of job
 * `system-print-export`; contract `docs/jobs/trilium-harmony-web/design/api/web-nativekit.md` §C7,
 * cited by rule name and never by document version).
 *
 * This is the phone's whole "print / export as PDF…" for a note that IS a file. The system panel is
 * both the preview and the "save as PDF", so this file draws nothing and writes nothing into a place
 * the user picked: PRD §2.2 / §2.3 took our own preview away, and PRD §2.5 took the render-and-save
 * chain with it.
 *
 * The five steps are §C7's, in its order, and each one is a place the flow can end:
 *
 * 1. **Name the sink.** One `cacheDir` file, `trilium-print-<stamp>.pdf`. It is named BEFORE anything
 *    is asked of the page, because the page fires its `GET /api/notes/<id>/download` the instant this
 *    call leaves the bridge and `DownloadDelegate` has to know where the engine's bytes go.
 * 2. **Wait for the download.** `DownloadDelegate.arm` answers on `onDownloadFinish`/`onDownloadFailed`,
 *    or after its own 60-second "never started" bound. A failure is `E_INTERNAL` with the platform's
 *    code (§C7). The temporary file goes either way.
 * 3. **Hand it to the panel.** The platform's print entry takes an ARRAY of `file://` URIs plus the
 *    UIAbility context, and answers a `PrintTask`. The URI is the sandbox one the device measured:
 *    `file://<bundleName>/<absolute path>` (HLD §12 risk 4). A refused call is `E_UNAVAILABLE`.
 * 4. **Wait for the panel to settle.** Three facts end this wait, and the first of them to arrive is
 *    the answer (§C7 "the three ways out"): one of `succeed` / `fail` / `cancel`; or THIS app's own
 *    window saying the panel stopped covering it (`uiExtensionSecureLimitChange` going from `true` to
 *    `false` - the device measured that flip landing in the same millisecond as the spooler's own
 *    `onBackground`; task T-15, ADR 0004); or `PANEL_ANSWER_BOUND_MS` running out. A panel the user
 *    closes delivers NONE of the three print events on this platform (task T-13;
 *    `T-03-device.md:126-146`), which is why the other two exist: with only the bound, the user who
 *    closed a panel waits 73 to 77 seconds for a slot he already freed and sees his next export do
 *    nothing at all.
 * 5. **Delete and answer.** The file goes before the answer, on every way out that KNOWS the panel has
 *    left the window - a page that reads `{"status":"printed"}` is a page whose second copy of the
 *    document no longer exists. The bound's way out is the one exception: it deletes nothing, because
 *    at that moment the panel may still be reading the file (the device measured 35.06 s of exactly
 *    that; task T-15), and the next call's sweep collects what was left behind.
 *
 * Three things that are easy to get wrong, and are here on purpose:
 *
 * - **Two roads share this method (contract §C7 v19, task T-02 of job `print-stay-on-note`).** A
 *   request WITHOUT `notePath` is the download road described above. A request WITH it names the note
 *   the user tapped export on, and the host renders that note itself (`PrintEngine`, one invisible
 *   `Web` component) instead of waiting for a file the page would have to download - so that branch
 *   runs the sweep, then hands the request to the engine, and the download half below it is untouched
 *   (PRD §2.2). What the two roads must not have two of is the panel (`printFile` below, ADR 0003).
 * - **The controller is delivered but not read.** `KitRouter.run` is static and its signature is
 *   frozen, so it hands every capability the controller and the context; this one judges no document
 *   and therefore answers nothing about a missing controller (§C7: a missing controller is not this
 *   method's failure condition). The context IS required: without it there is no `cacheDir` and no
 *   system dialogue.
 * - **Nothing here throws.** A throw would become `E_INTERNAL` in the router and the page would lose
 *   the name it branches on, so every outcome leaves as the contract's answer text.
 */

/** §C7's success answer: the panel closed, and nothing else - no path, no byte count, no page count. */
interface PrintedAnswer {
    status: string;
}

/**
 * What the system panel said, once it said it.
 *
 * `event` is one of the three event names, or `''` when the panel never opened (the print entry was
 * refused) - a case that is a refusal, never a cancel.
 *
 * Exported since task T-01 of job `print-stay-on-note`: a second producer of the file (the invisible
 * engine's `createPdf`, `host/kit/PrintEngine.ets`) reads the same four fields through `printFile` below,
 * so the shape that says "the panel has left the window" has one spelling. Internal to this app's host -
 * it is not on the kit channel and never reaches the page.
 */
export interface PanelOutcome {
    /** `succeed` / `fail` / `cancel`; `''` when the panel never opened. */
    event: string;
    /** One of the contract's failure names for the two failures; `''` on a success or a cancel. */
    name: string;
    /** One sentence for the refusal's detail; `''` when there is nothing to report. */
    detail: string;
    /**
     * Does this outcome KNOW that the panel has left this app's window (task T-15, ADR 0004)?
     *
     * `true` from the three print events and from the window event, `false` from the bound alone -
     * the bound is the one way out that only GUESSES. The caller turns this into "may the temporary
     * file go": a panel that is merely silent may still be on screen reading it.
     */
    gone: boolean;
}

/**
 * One `printPdf` call: name the file, wait for it, hand it to the panel, wait for the panel, delete.
 *
 * The parameters are the router's frozen three (`qa/T-01/case-11` pins that dispatch): the parsed
 * call, the controller and the UIAbility context. `controller` is not read - see the class comment -
 * and `call` carries §C7's optional `notePath` beside its method name.
 */
export async function printPdf(call: KitCall, controller: webview.WebviewController | null,
    context: common.UIAbilityContext | null): Promise<string> {
    console.info('[KIT] printPdf start method=' + safeLogText(call.method));

    // Before this call names its OWN file (task T-13): a panel that was closed without an event left
    // its `trilium-print-<stamp>.pdf` behind, and the bound in `settleOf` only stops new ones from
    // piling up - it cannot clean up the ones already there.
    sweepStalePrintFiles(context);
    // §C7 v19 (task T-02 of job `print-stay-on-note`): the request names the note, so the HOST renders
    // it - one invisible component, `createPdf`, a file, the panel - and the page neither navigated
    // nor downloaded anything. The engine answers §C7's text itself, every way out (row DoD 10), so
    // this branch is a hand-over and not a second answer table. It sits AFTER the sweep because both
    // roads want it, and BEFORE `tempPathOf` because the engine names its own file.
    if (call.notePath !== undefined && call.notePath.length > 0) {
        return await PrintEngine.instance().start(call.notePath, context);
    }
    // The card, raised here and lowered on every way out (task T-04 of job `print-stay-on-note`;
    // ADR 0011 §2 A1/B1/C1). It is the SAME hook the page registered in its `aboutToAppear`
    // (`PrintEngine.instance().onLoading`), so there is one card on screen and one rule about the two
    // moments: the page owns what is drawn, the engine owns the moments of a note IT renders, and this
    // download road owns the moments of a file IT hands over. A second card for this road was rejected
    // because two drawings age apart, and a module for two booleans with it.
    //
    // `raised` is the whole of "one raise, one lower". The page's `hidePrintLoading` is NOT idempotent - a
    // second request writes a second `[LOADING] gone` line for one appearance, and T-03's DoD 2/13 reads
    // that log - so every exit below calls `coverDown()`, which lowers exactly when this call raised. The
    // row names three of those exits (the download failed, the panel printed, the panel did not); the
    // no-context guard below is a fourth, because it returns before anything is named and a card raised
    // above it would have nothing to lower it.
    let raised: boolean = false;
    const coverDown: () => void = (): void => {
        if (raised) {
            raised = false;
            PrintEngine.instance().onLoading(false);
        }
    };
    raised = true;
    PrintEngine.instance().onLoading(true);
    const tempPath: string = tempPathOf(context);
    if (context === null || context === undefined) {
        // No context is no `cacheDir`, so `tempPath` is `''` and there is nothing to name and nothing
        // to delete: the deletion is still called, and answers that there is nothing to do, so every
        // exit of this function reads the same way.
        // The sentence first, the lower request second (task T-05, ADR 0010 A1): swapped, the page would
        // schedule the leave before it knew there was a failure to report.
        PrintEngine.instance().onFailed('start');
        coverDown();
        removeTempFile(tempPath);
        console.error('[KIT-ERROR] printPdf stage=start name=' + E_UNAVAILABLE +
            ' detail=no UIAbility context');
        return failureOf(E_UNAVAILABLE, 'no UIAbility context: the system print panel cannot be opened');
    }

    const outcome: DownloadOutcome = await DownloadDelegate.instance().arm(tempPath);
    if (!outcome.ok) {
        PrintEngine.instance().onFailed('download');
        coverDown();
        removeTempFile(tempPath);
        console.error('[KIT-ERROR] printPdf stage=download name=' + E_INTERNAL +
            ' detail=' + safeLogText(outcome.detail));
        return failureOf(E_INTERNAL, outcome.detail);
    }

    // The third argument IS the lowering (ADR 0011 §2 B1): `printFile` calls it at the instant
    // `print.print` answers a `PrintTask`, i.e. the instant the panel really covers this app. Lowering any
    // earlier - at the tap, or when the bytes arrive - shows the frame the previous round rejected: no
    // card, no panel (~197 ms).
    const panel: PanelOutcome = await printFile(tempPath, context, coverDown);
    if (panel.event === 'succeed') {
        coverDown();
        removeTempFile(tempPath);
        console.info('[KIT] printPdf printed');
        return printedAnswer();
    }
    if (panel.event === 'cancel') {
        // A user closing the panel is a normal answer (§Rules 5), logged at info level: the page turns
        // it into a quiet no-op, and a hilog reader must not see a failure for a change of mind.
        //
        // The file is deleted only when this outcome KNOWS the panel is gone (task T-15, ADR 0004):
        // the three print events and the window event know it, the bound only guesses it - and the
        // guess is the one the device caught deleting the file 35.06 seconds before the panel's own
        // session ended, i.e. while the panel could still be reading it.
        coverDown();
        if (panel.gone) {
            removeTempFile(tempPath);
        }
        console.info('[KIT] printPdf cancelled by the user');
        return failureOf(E_CANCELLED, 'the print panel was closed without printing');
    }
    PrintEngine.instance().onFailed('print');
    coverDown();
    removeTempFile(tempPath);
    console.error('[KIT-ERROR] printPdf stage=print name=' + panel.name +
        ' detail=' + safeLogText(panel.detail));
    return failureOf(panel.name, panel.detail);
}

/**
 * Opens the system print panel on `tempPath` and answers when it closes - the ONE panel exit (task T-01 of
 * job `print-stay-on-note`, ADR 0003 option 1).
 *
 * Two producers hand a file to the same panel: the page's download (`printPdf` above, unchanged since
 * task T-02) and the host's own invisible engine (`host/kit/PrintEngine.ets`, task T-01). What they must
 * not have two of is everything in here, because it is the part three device rounds paid for: the
 * subscription to this app's window (`uiExtensionSecureLimitChange`) BEFORE the panel is asked for, the
 * three ways out, the `covered` latch that makes "saw `true`, then saw `false`" mean what it says, and
 * `PANEL_ANSWER_BOUND_MS` as the last resort when the window event is not available at all (tasks T-13
 * and T-15; ADR 0004).
 *
 * What it deliberately does NOT do is delete the file or speak the contract's answer text: those are the
 * caller's, because whether the file may go depends on `gone` reaching the caller and because the answer
 * words are pinned on `printPdf`'s own body by `qa/system-print-export/T-13` and `T-15`. `PrintEngine`'s
 * caller applies the same one-line rule (`if (panel.gone)`), so the policy has one meaning even though
 * its two call sites are written out.
 *
 * The call itself is the measured shape: an array with one `file://` URI and the UIAbility context
 * (`file://com.leo50896.triliumnotes/…/cache/trilium-print-….pdf` in the probe's own log). The URI is
 * the sandbox one rather than the bare path, because the panel opens a URI, not a filesystem entry.
 *
 * A refusal here is `E_UNAVAILABLE` (§C7: the device has no print service, or the platform refused),
 * with the platform's code in the detail and in the log line - "this device cannot print" is not a bug
 * of ours.
 */
export async function printFile(tempPath: string, context: common.UIAbilityContext,
    onOpened?: () => void): Promise<PanelOutcome> {
    // The file handed to the panel is exactly the one the caller produced (the caller keeps its own copy of
    // the path, so the entry deleted on the way out is still the one this call was given). Nothing is
    // substituted here any more: the `panel` fault value that pointed the URI at a file that was not there
    // was scaffolding for T-05's device cell, and task T-07 deleted it with the other two probes (ADR 0012 v3
    // A1) - so this door has ONE shape, the one `qa/system-print-export/T-02` pins character for character.
    // The window is looked up BEFORE the panel is asked for (task T-15): the panel starts covering the
    // window a measured 197 ms after `CreatePrintTask`, so the subscription has to be ready on the
    // other side of this call, not found afterwards.
    const win: window.Window | null = await hostWindowOf(context);
    let task: print.PrintTask;
    try {
        task = await print.print(['file://' + context.applicationInfo.name + tempPath], context);
    } catch (error) {
        const err = error as BusinessError;
        // The platform's own message stays out of hilog (task-table v7, security review item 5): it is
        // not redacted, and a sandbox path is exactly what it carries. The code says which refusal
        // this was; the detail sentence below still names it for the page.
        console.error('[KIT-ERROR] printPdf stage=print name=' + E_UNAVAILABLE + ' code=' + codeOf(err));
        // And the card says the one sentence (task T-05, ADR 0010 B1). It is done HERE, in the panel's one
        // door, because this is the only place both producers pass through: the engine road has already
        // run its own `finish('printed')` by the time a panel is asked for - the bytes exist and the export
        // "succeeded" - so no engine exit can land this failure, and the download road's own exit is a
        // few lines below in `printPdf`. Announcing it here means the two roads cannot disagree about what
        // a refused panel says. `onOpened` below is what does NOT run on this path, so without this call
        // the cover would be lowered silently and the user would see nothing at all.
        PrintEngine.instance().onFailed('print');
        return panelFailure(E_UNAVAILABLE,
            'the system print panel could not be opened (code ' + codeOf(err) + ')');
    }
    // The panel really opened: `print.print` answered a `PrintTask` (ADR 0007 option A item 2). That
    // instant - not "the bytes exist", and not the panel's later close - is what lets the layer covering
    // the app go, because from here on the panel is what the user is looking at.
    if (onOpened !== undefined && onOpened !== null) {
        onOpened();
    }
    return await settleOf(task, win);
}

/**
 * This app's own window, or `null` when it cannot be had (task T-15).
 *
 * The panel's covering of our window is a WINDOW fact, not a `PrintTask` one: the three print events
 * are silent when the user closes the panel, while the window's `uiExtensionSecureLimitChange` flips
 * `true -> false` in the same millisecond as the spooler's own `onBackground` (measured three times;
 * ADR 0004 §4). That is the signal this call ends on - and it is a nice-to-have, never a reason for
 * an export to fail:
 *
 * - the event is `@since 20` and this app supports API 17, so subscribing on an older device throws
 *   `801`; here it is the LOOKUP that can throw first (`1300002` when there is no window yet);
 * - one info line, no answer, no deletion: without a window the bound is still the way out, which is
 *   exactly today's behaviour and never worse (ADR 0004 risk 2).
 */
async function hostWindowOf(context: common.UIAbilityContext): Promise<window.Window | null> {
    try {
        const win: window.Window = await window.getLastWindow(context);
        return win;
    } catch (error) {
        console.info('[KIT] printPdf window event unavailable');
        return null;
    }
}

/**
 * How long one panel may stay SILENT before this call stops waiting for it (task T-13; a fallback
 * since task T-15).
 *
 * It is not a guess at how long a user needs to pick a printer. It says what a silent panel means: it
 * delivered no event for this long, so it will never deliver one (`T-03-device.md:126-146` - the only
 * line a closed panel left was the spooler's own `OnRelease … releaseCode = 0`). Waiting longer only
 * holds the page's answer, the `E_BUSY` slot and the `cacheDir` copy open.
 *
 * T-15 did NOT shorten it (ADR 0004 option C: the number is not the defect, "the number is the only
 * way out" was). The window event now ends the wait in about a tenth of a second, and this bound is
 * what is left when that event cannot be had at all - an API 17 device, or a spooler version that
 * does not cover the window.
 */
const PANEL_ANSWER_BOUND_MS: number = 90000;

/**
 * Waits for the FIRST of the three facts that end a panel - a print event, the window no longer being
 * covered, or the bound above - then takes every listener off.
 *
 * The three print events (`succeed` / `fail` / `cancel`) are the contract's own answer and the first
 * one is the whole answer; the `answered` flag keeps a second one from settling a promise that is
 * already settled - the same "one answer per call" rule the bridge follows one layer up.
 *
 * **The window event is the one this row adds, and it is the fast one.** The user closing the panel
 * delivers none of the three print events on this platform, but it does uncover this app's window:
 * `uiExtensionSecureLimitChange` goes `true -> false`, measured in the same millisecond as the
 * spooler's own `onBackground` on all three runs (ADR 0004 §4), so the page gets its answer in about
 * a tenth of a second instead of waiting out the bound. Two details are load-bearing:
 *
 * - **"Saw `true`, then saw `false`"** - `false` means NO extension in this window covers it any
 *   more (SDK wording), and "save as pdf" opens a file picker on top of the panel: without the
 *   `covered` bit, another extension closing its door would end this export while the panel is
 *   still up.
 * - **The subscription is best effort.** `@since 20` against an app that supports API 17: the call
 *   throws `801` on an older device, and then the bound is the only way out, exactly as before.
 *
 * **Both silent ways out answer a CANCEL**, because a panel that went away without printing is a
 * change of mind, never a success - but only the window event KNOWS the panel left (it passes
 * `gone: true`); the bound guesses, so it passes `gone: false` and `printPdf` then keeps the file.
 */
function settleOf(task: print.PrintTask, win: window.Window | null): Promise<PanelOutcome> {
    return new Promise<PanelOutcome>((settle: (outcome: PanelOutcome) => void): void => {
        let answered: boolean = false;
        let timer: number = -1;
        // Only "saw true, then saw false" is "the panel left" - see the comment above.
        let covered: boolean = false;
        const onSecureLimit = (limited: boolean): void => {
            if (limited) {
                if (!covered) {
                    console.info('[KIT] printPdf panel covered the window');
                }
                covered = true;
                return;
            }
            if (!covered) {
                return;
            }
            console.info('[KIT] printPdf panel left the window');
            answer('cancel', '', 'the panel left the window', true);
        };
        const answer: (event: string, name: string, detail: string, gone: boolean) => void =
            (event: string, name: string, detail: string, gone: boolean): void => {
                if (answered) {
                    return;
                }
                answered = true;
                if (timer >= 0) {
                    clearTimeout(timer);
                    timer = -1;
                }
                task.off('succeed');
                task.off('fail');
                task.off('cancel');
                if (win !== null) {
                    win.off('uiExtensionSecureLimitChange', onSecureLimit);
                }
                settle(panelOutcome(event, name, detail, gone));
            };
        // Armed BEFORE the listeners: a platform that delivers an event synchronously from a
        // subscription then still finds a timer to clear, instead of leaving one armed to fire into a
        // settled promise.
        timer = setTimeout((): void => {
            // Info, not `[KIT-ERROR]`: the user closed a panel, which is a change of mind and not a
            // failure of this app (the same reason the cancel exit is info).
            console.info('[KIT] printPdf panel released without an event');
            answer('cancel', '', 'the panel released without an event', false);
        }, PANEL_ANSWER_BOUND_MS);
        // Subscribed right here, i.e. before the print events and right after the timer: the panel
        // starts covering the window a measured 197 ms after `CreatePrintTask`, so the earlier this
        // lands the smaller the chance of missing the `true` that makes the `false` mean anything.
        // No window (an older device, or one that would not hand it over) is not a failure: the bound
        // above is still a way out, exactly as it was before this row.
        if (win !== null) {
            try {
                win.on('uiExtensionSecureLimitChange', onSecureLimit);
            } catch (error) {
                console.info('[KIT] printPdf window event unavailable');
            }
        }
        task.on('succeed', (): void => {
            answer('succeed', '', '', true);
        });
        task.on('fail', (): void => {
            // The platform started the job and could not finish it (a printer error, a queue that
            // refused). That is not a refusal to open, so it is `E_INTERNAL` rather than
            // `E_UNAVAILABLE` - both are names the contract allows.
            answer('fail', E_INTERNAL, 'the print job failed on the platform', true);
        });
        task.on('cancel', (): void => {
            answer('cancel', '', 'the user closed the print panel', true);
        });
    });
}

/**
 * The one `cacheDir` file a call owns, or `''` when there is no context to name it with.
 *
 * `cacheDir`, not `filesDir`: the file is this call's scratch, not the user's document, and §C7
 * allows exactly one of them. The stamp keeps two calls from naming one file; the `.pdf` extension is
 * what makes the panel's own "save as PDF" offer a sensible name.
 *
 * `''` is "there is no context", and the caller answers `E_UNAVAILABLE` for it: a path invented
 * without a `cacheDir` would be a file this app cannot write.
 *
 * Exported since task T-01 of job `print-stay-on-note`, for the reason above and only that reason: the
 * invisible engine writes the bytes of its own PDF export to a file the panel reads, and that file must
 * follow the SAME name - the one `sweepStalePrintFiles` below collects. Two spellings of the name would
 * leave one of the two uncollected.
 */
export function tempPathOf(context: common.UIAbilityContext | null): string {
    if (context === null || context === undefined) {
        return '';
    }
    return context.cacheDir + '/trilium-print-' + Date.now() + '.pdf';
}

/**
 * Deletes the `trilium-print-*.pdf` files an earlier call left in `cacheDir` (task T-13).
 *
 * This is the other half of the bound in `settleOf`: the bound stops a silent panel from holding a
 * call open, and this stops the files those calls already left from accumulating. `T-03`'s three runs
 * left three of them, and nothing else in this app ever removes them.
 *
 * Three facts make deleting them safe, and all three are somebody else's guarantee - drop one and
 * this loop is a bug:
 *
 * 1. One `printPdf` runs at a time (§Rules 3's single flight), so there is no sibling call whose file
 *    this could be.
 * 2. The panel is MODAL and covers this app's window: a user who can reach our export button again
 *    has already closed the previous panel.
 * 3. Every name deleted here existed before this call started; this call's own file is named after
 *    the sweep has returned (`tempPathOf` runs below it).
 *
 * One log line, carrying the COUNT and never a path - the same reason `removeTempFile` logs no path:
 * a path in hilog says where this app's sandbox is on the device.
 */
function sweepStalePrintFiles(context: common.UIAbilityContext | null): void {
    if (context === null || context === undefined) {
        // No context is no `cacheDir`, and the caller answers `E_UNAVAILABLE` for that in a moment:
        // there is nothing to sweep and nothing to say about it.
        return;
    }
    let names: string[] = [];
    try {
        names = fileIo.listFileSync(context.cacheDir);
    } catch (error) {
        // A `cacheDir` the platform will not list is not this call's failure: it still has its own
        // file to name, and a failed sweep would fail an export that has not started yet.
        return;
    }
    let swept: number = 0;
    for (const name of names) {
        if (!name.startsWith('trilium-print-') || !name.endsWith('.pdf')) {
            continue;
        }
        try {
            fileIo.unlinkSync(context.cacheDir + '/' + name);
            swept += 1;
        } catch (error) {
            // Already gone, or not a file this process may remove: the count reports what really
            // went, and nothing else here has anything to answer.
        }
    }
    console.info('[KIT] printPdf swept ' + swept + ' stale temporary file(s)');
}

/**
 * Deletes the temporary file, best effort.
 *
 * Called on EVERY way out of `printPdf` - that is the promise §C7 makes, and the reason it is one
 * small function rather than a line at each exit. `''` means the request never reached a file, and the
 * call still happens so that every exit reads the same: name it, delete it, answer.
 *
 * A file that is not there (the download failed before the engine created it) is not a failure of its
 * own, and no path is logged: a path in hilog says where this app's sandbox is on the device.
 *
 * Exported since task T-01 of job `print-stay-on-note`: the invisible engine's caller deletes its own
 * file by the same rule and through the same body, rather than growing a second `unlinkSync` that would
 * one day forget the log line or the guard.
 */
export function removeTempFile(path: string): void {
    if (path.length === 0) {
        return;
    }
    try {
        fileIo.unlinkSync(path);
        console.info('[KIT] printPdf temporary file removed');
    } catch (error) {
        // Nothing to remove, or the platform refused: the answer already carries what went wrong.
    }
}

/**
 * §C7's success answer, built in one place so the one field name is spelled once.
 *
 * Exported since task T-02 of job `print-stay-on-note`: the invisible engine produces the same file and
 * answers the same contract text, and a second spelling of `{"status":"printed"}` is a second thing the
 * page would have to tolerate.
 */
export function printedAnswer(): string {
    const answer: PrintedAnswer = { status: 'printed' };
    return JSON.stringify(answer);
}

/** One panel outcome, as the one shape the caller reads. */
function panelOutcome(event: string, name: string, detail: string, gone: boolean): PanelOutcome {
    return { event: event, name: name, detail: detail, gone: gone };
}

/**
 * A panel that never opened, and why - the caller answers `E_UNAVAILABLE` for it.
 *
 * `gone: true` is the honest value here and nowhere else: a panel that was refused does not exist,
 * so nothing can be reading the file this call downloaded, and the refusal exit deletes it.
 */
function panelFailure(name: string, detail: string): PanelOutcome {
    return { event: '', name: name, detail: detail, gone: true };
}

/**
 * One named failure as the answer text the router delivers.
 *
 * Exported since task T-02 of job `print-stay-on-note`, for the same reason as `printedAnswer` above:
 * the engine answers §C7's text too, and two spellings of `{"error": "E_...: …"}` would be two shapes
 * the page has to branch on.
 */
export function failureOf(code: string, detail: string): string {
    return JSON.stringify(toKitError(code, detail));
}

/** The platform's code, or `-1` where the failure carried none. */
function codeOf(err: BusinessError): number {
    return err !== undefined && err !== null && typeof err.code === 'number' ? err.code : -1;
}
