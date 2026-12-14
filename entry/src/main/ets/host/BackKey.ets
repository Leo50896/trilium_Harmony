import { webview } from '@kit.ArkWeb';
import { common } from '@kit.AbilityKit';
import { BusinessError } from '@kit.BasicServicesKit';

/**
 * The system back gesture and key, handed to the page (task T-06).
 *
 * The page already owns the decision. Upstream exposes `window.__triliumHandleBack`, which runs
 * the newest registered handler that has something to step back from - a dialog or a menu closes,
 * the note screen returns to the tree - and answers `true` when one did, `false` when the screen is
 * already at its root (`apps/client/src/services/system_back.ts`). So this class asks the page and
 * then does the one thing the page cannot do for itself: leave the app.
 *
 * Why the answer must be synchronous. `onBackPress` returning `false` (or nothing) means "the
 * system may handle this", and the system's own answer is to leave the app - before the page has
 * been asked anything. So the call returns `true` first, always, and the page decides a moment
 * later. Returning the page's verdict instead would be a race the app loses on the note screen:
 * the app would be gone before the page could say it had a screen to go back to.
 *
 * Leaving the app is `moveAbilityToBackground`, not `terminateSelf`: the loopback server and the
 * open database belong to this process, and killing it would turn "went back one screen too far"
 * into a cold start.
 *
 * When the host leaves, and when it does not (T-23). Leaving is the answer to "the page cannot step
 * back": no page attached, no handler on the page, or the page says it is at its root. A page whose
 * handler THROWS is not that case - see `BACK_FAILURE_LIMIT` - because a single throwing script
 * used to eject the user on every press.
 */

/** The page handled the press: a dialog closed, or the note screen returned to the tree. */
const BACK_HANDLED: string = 'back-handled';
/** The page is already at its root screen; nothing left to step back to. */
const BACK_AT_ROOT: string = 'back-at-root';
/** No page, or a page that does not carry the upstream back-button entry point. */
const BACK_ABSENT: string = 'back-absent';
/** The page's handler threw. The script appends `:<message>`, so only the prefix is the token. */
const BACK_FAILED: string = 'back-failed';
/**
 * The handler's own `true`/`false`, in case an answer arrives that way.
 *
 * `__triliumHandleBack` answers a boolean (`apps/client/src/services/system_back.ts`), and the
 * script in this file maps it to a token before returning. Both spellings are understood here so a
 * page that answers the boolean directly - or a script that is later simplified to return it - is
 * still read correctly instead of falling through to "no handler".
 */
const ANSWER_TRUE: string = 'true';
const ANSWER_FALSE: string = 'false';

/**
 * How many presses in a row the page's back handler may fail before the host treats the page as
 * unable to step back and leaves the app.
 *
 * Two is the choice, and both halves of it are load-bearing:
 *
 * - **not zero** - a failure never leaves the app on its own. A note script that throws inside its
 *   own `__triliumHandleBack` used to eject the user on EVERY press, which is the defect T-23 fixes.
 *   One throw is a defect in one script, never a reason to lose the screen the user was reading.
 * - **not never** - a handler that throws on every press would trap the user inside the app with a
 *   back gesture that does nothing. After `BACK_FAILURE_LIMIT` failures in a row the handler is
 *   broken rather than unlucky, and the system's own answer - leave - is the only way out.
 *
 * Any answer that is not a failure starts the count over, and so does `attach()`: a reloaded page
 * is a new document.
 */
const BACK_FAILURE_LIMIT: number = 2;

/**
 * One round trip into the page. It answers a fixed token rather than a boolean, because the
 * controller hands a string result back JSON-quoted (`"back-at-root"`), and a token survives that
 * quoting while `true`/`false` would have to be parsed out of it.
 */
const HANDLE_BACK_SCRIPT: string = '(function () {'
    + 'var handler = window.__triliumHandleBack;'
    + 'if (typeof handler !== "function") { return "' + BACK_ABSENT + '"; }'
    + 'try {'
    + '  return handler() === true ? "' + BACK_HANDLED + '" : "' + BACK_AT_ROOT + '";'
    + '} catch (error) {'
    + '  return "' + BACK_FAILED + ':" + String(error && error.message ? error.message : error);'
    + '}'
    + '})();';

export class BackKey {
    private static shared: BackKey = new BackKey();
    private controller: webview.WebviewController | null = null;
    private context: common.UIAbilityContext | null = null;
    /** Presses in a row the page's handler failed; see `BACK_FAILURE_LIMIT`. */
    private consecutiveFailures: number = 0;

    static instance(): BackKey {
        return BackKey.shared;
    }

    attach(controller: webview.WebviewController, context: common.UIAbilityContext): void {
        this.controller = controller;
        this.context = context;
        // A new controller is a new document: the last page's failures do not carry into this one.
        this.consecutiveFailures = 0;
    }

    /**
     * Called from the page's `onBackPress`. Returns `true` on every press - see the class comment -
     * and asks the page afterwards.
     */
    handleBackPress(): boolean {
        const controller: webview.WebviewController | null = this.controller;
        if (controller === null) {
            // No controller means no page was ever loaded: nothing on screen claimed the press.
            console.info('[BACK] press verdict=none reason=no-controller');
            this.toBackground('no page was ever attached');
            return true;
        }
        try {
            controller.runJavaScript(HANDLE_BACK_SCRIPT).then((answer: string): void => {
                this.decide(answer);
            }, (error: BusinessError): void => {
                console.error('[BACK] press verdict=none stage=runJavaScript code=' + error.code +
                    ' msg=' + error.message);
                this.toBackground('the page did not answer');
            });
        } catch (error) {
            // A synchronous throw here would escape `onBackPress`, which must always answer.
            const err = error as BusinessError;
            console.error('[BACK] press verdict=none stage=runJavaScript code=' + err.code +
                ' msg=' + err.message);
            this.toBackground('the page could not be asked');
        }
        return true;
    }

    /**
     * Reads the page's token and acts on it.
     *
     * The comparison is exact, on purpose. This used to be `indexOf`, which found the token
     * ANYWHERE inside the answer - and the failure answer is `back-failed:<message>`, where the
     * message is page-controlled text. A message that merely mentioned a verdict changed the
     * verdict.
     */
    private decide(answer: string): void {
        const verdict: string = BackKey.stripQuotes(answer);

        if (verdict === BACK_HANDLED || verdict === ANSWER_TRUE) {
            this.consecutiveFailures = 0;
            console.info('[BACK] press verdict=handled action=none');
            return;
        }
        if (verdict === BACK_AT_ROOT || verdict === ANSWER_FALSE) {
            this.consecutiveFailures = 0;
            console.info('[BACK] press verdict=at-root action=move-to-background');
            this.toBackground('the page is at its root screen');
            return;
        }
        if (verdict === BACK_ABSENT) {
            this.consecutiveFailures = 0;
            console.info('[BACK] press verdict=absent action=move-to-background');
            this.toBackground('the page carries no back handler');
            return;
        }

        // Everything else is the page failing: the explicit `back-failed:<message>` the script
        // returns when the handler throws, and any answer the host does not recognise at all (a
        // page that answers JSON, an empty answer). An unrecognised answer is NOT "no handler" -
        // reading it as one is exactly how a broken handler ejected the user.
        this.consecutiveFailures++;
        const seen: string = 'failures=' + this.consecutiveFailures + '/' + BACK_FAILURE_LIMIT;
        if (this.consecutiveFailures < BACK_FAILURE_LIMIT) {
            console.error('[BACK] press verdict=failed ' + seen + ' action=none answer=' + verdict);
            return;
        }
        console.error('[BACK] press verdict=failed ' + seen + ' action=move-to-background answer=' + verdict);
        this.toBackground('the page back handler failed ' + this.consecutiveFailures +
            ' presses in a row');
    }

    /**
     * The page's answer without the controller's JSON quoting (`"back-at-root"` -> `back-at-root`).
     *
     * Only the surrounding pair of quotes is removed. The message after `back-failed:` is never
     * decoded: nothing here reads its contents, and a half-decoded string is worse than a quoted
     * one. An answer that arrives without quotes is handed back unchanged, because the quoting is
     * the controller's habit rather than part of the protocol.
     */
    private static stripQuotes(answer: string): string {
        const raw: string = answer === undefined || answer === null ? '' : answer;
        const text: string = raw.trim();
        if (text.length >= 2 && text.charAt(0) === '"' && text.charAt(text.length - 1) === '"') {
            return text.substring(1, text.length - 1);
        }
        return text;
    }

    private toBackground(reason: string): void {
        const context: common.UIAbilityContext | null = this.context;
        if (context === null) {
            console.error('[BACK-ERROR] stage=toBackground code=-1 msg=no ability context (' + reason + ')');
            return;
        }
        try {
            context.moveAbilityToBackground().then((): void => {
                console.info('[BACK] moved to background (' + reason + ')');
            }, (error: BusinessError): void => {
                console.error('[BACK-ERROR] stage=toBackground code=' + error.code + ' msg=' + error.message);
            });
        } catch (error) {
            const err = error as BusinessError;
            console.error('[BACK-ERROR] stage=toBackground code=' + err.code + ' msg=' + err.message);
        }
    }
}
