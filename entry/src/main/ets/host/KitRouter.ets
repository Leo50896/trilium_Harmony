import { webview } from '@kit.ArkWeb';
import { common } from '@kit.AbilityKit';
import { BusinessError } from '@kit.BasicServicesKit';

import { writeClipboard } from './kit/Clipboard';
import { printPdf } from './kit/PrintFile';
import { pickImage } from './kit/PickImage';
import { share } from './kit/Share';
import { LOOPBACK_PORT } from './AssetHttpServer';
import { safeLogText } from '../core/serve-plan';
import {
    KitCall,
    KIT_METHODS,
    KIT_METHOD_PRINT_PDF,
    KIT_METHOD_PICK_IMAGE,
    KIT_METHOD_WRITE_CLIPBOARD,
    KIT_METHOD_SHARE,
    MAX_ANSWERED_IDS,
    MAX_ANSWER_CHARS,
    AnswerBook,
    E_BUSY,
    E_INTERNAL,
    E_INVALID_REQUEST,
    E_TOO_LARGE,
    E_UNAVAILABLE,
    parseKitCall,
    proxyPermission,
    toKitError,
    beginCall,
    endCall,
    firstAnswerBounded
} from '../core/kit-shape';

/**
 * The host end of channel C: the native-capability bridge (task T-12).
 *
 * Boundary contract: `docs/design/api/web-nativekit.md` (cited by rule name, never by document
 * version). One method crosses the bridge - `call(method, requestId, requestJson)` - and it answers
 * nothing: ArkWeb fills the page-facing return value with a dispatch code, so the answer leaves the
 * same way channel B's does, through `__triliumHostDeliver` (task T-09's delivery point). This class
 * never builds that call itself; it is handed `HostRuntime.deliver` and uses it. One delivery path,
 * one place that caps the text and sanities the log line.
 *
 * Why the proxy is registered HERE and not on the `Web` component (where channel B's is registered):
 * `pages/Index.ets` registers `__triliumHost` and is task T-25's file, and the contract for channel B
 * puts `__triliumHost` and nothing else there. This channel's object has its own name, its own
 * permission and its own error vocabulary, so it is registered by its own owner - with
 * `registerJavaScriptProxy`, which is the call the contract names for it. Only `call` goes into the
 * ASYNC method table; the synchronous one stays empty, because a synchronous method cannot carry an
 * answer across the bridge.
 *
 * `readClipboard` used to be one of the capabilities dispatched below. It is gone (task T-28): the
 * user decided this app does not read the clipboard, so the branch, its import and the permission that
 * only it needed went together. `authenticate` went the same way (task T-01): the user decided the
 * biometric lock goes, so the app opens straight into the note library - the last-opened note, or the
 * tree when there is none - and the branch, its import and the biometric permission left with it.
 *
 * The two rules that are easiest to break and worst to break:
 *
 * - **`permission`.** Without it ArkWeb hands `__kitProxy` to every document the component loads, and
 *   a Trilium note can embed any page in an iframe. `core/kit-shape.ts`'s `proxyPermission` pins it to
 *   the loopback origin this app serves itself - the port comes from `AssetHttpServer.LOOPBACK_PORT`,
 *   never from a literal typed twice. **It is not a closed boundary, and the sentence above it used to
 *   imply that it was.** Measured on the device (evidence `docs/evidence/M4/T-12-clipboard.md` §2.4): a
 *   frame that INHERITS the parent page's URL - `srcdoc`, and the `about:blank` kind - matches the
 *   list, because ArkWeb records the frame's URL as the parent's, and a `srcdoc` frame with
 *   `sandbox="allow-scripts"` really did reach `__kitProxy.call`. A remote `src` document is
 *   UNVERIFIED - this device has no second HTTP server to serve one, so that half stays an inference.
 *   So a note's iframe is inside this boundary, and what the list keeps out is a document whose URL
 *   it does not match.
 * - **One answer per call.** `firstAnswerBounded` is consulted before every delivery, so a second
 *   answer for an id - from a bug, or from a forged one - never reaches the page's promise. The book it
 *   keeps is capped (`MAX_ANSWERED_IDS`), so a page that keeps calling cannot grow it for ever.
 */
export class KitRouter {
    private static shared: KitRouter = new KitRouter();

    /**
     * The controller the page is rendered in, and the UIAbility context it may open a picker in.
     *
     * STATIC, because `run` is static (`qa/T-01/case-11` pins that signature) and a static method
     * cannot see an instance field. `null` before `attach`: the two capabilities that arrive through
     * this class without touching them never read them, and `printPdf` answers `E_UNAVAILABLE` for a
     * host that was never attached rather than printing a file it cannot name.
     */
    private static controller: webview.WebviewController | null = null;
    private static abilityContext: common.UIAbilityContext | null = null;

    /** How an answer gets back to the page. Set by `HostRuntime.attach`; `null` before that. */
    private deliverFn: KitDeliver | null = null;

    /** Capabilities with a call in flight (§Rules 3: one per capability, second is `E_BUSY`). */
    private inFlight: Record<string, boolean> = {};

    /**
     * Ids already answered (§Rules 1), oldest first and capped at `MAX_ANSWERED_IDS`.
     *
     * A bounded FIFO rather than a record of every id this process ever answered (task T-28): the
     * record grew by one entry per call and had no ceiling at all.
     */
    private answered: AnswerBook = { ids: [] };

    static instance(): KitRouter {
        return KitRouter.shared;
    }

    /**
     * Registers `__kitProxy` and gives the capabilities what they need.
     *
     * Called from `HostRuntime.attach`, after the controller is bound and before the entry page is
     * navigated to: a proxy reaches the page at its NEXT load, so registering after the first
     * `loadUrl` would leave the product page without a kit channel until something reloaded it.
     *
     * `context` stays in the signature although the clipboard no longer asks for a permission: it is
     * the UIAbility context the contract says every capability is called in (§Rules 2), `HostRuntime`
     * passes it here, and the capability that needs it next must not have to change its caller.
     */
    attach(controller: webview.WebviewController, context: common.UIAbilityContext,
        deliver: KitDeliver): void {
        this.deliverFn = deliver;
        // The two things a capability cannot get for itself: which document is on screen, and the
        // context a system dialogue needs. Kept statically because `run` is static - see the field
        // comment above.
        KitRouter.controller = controller;
        KitRouter.abilityContext = context;
        try {
            controller.registerJavaScriptProxy(this, '__kitProxy', [], ['call'],
                proxyPermission(LOOPBACK_PORT));
            console.info('[KIT] proxy registered name=__kitProxy async=[call] origin=http://127.0.0.1:' +
                LOOPBACK_PORT);
        } catch (error) {
            const err = error as BusinessError;
            console.error('[KIT-ERROR] proxy registration failed code=' + err.code +
                ' msg=' + safeLogText(err.message));
        }
    }

    /**
     * The one proxy method the page calls (§Style).
     *
     * The three arguments are the contract's, and the naming of the middle one matters: it is the
     * PAGE's id, echoed back untouched, because it is the only thing that tells the page which promise
     * the answer belongs to. The return value is deliberately empty.
     */
    call(method: string, requestId: string, requestJson: string): void {
        this.answer(method, requestId, requestJson);
    }

    /**
     * One call: validate, take the capability, run it, answer once.
     *
     * Nothing here can throw at the caller: the call has already been dispatched by ArkWeb, so a
     * failure has to arrive as an answer. A request that does not parse is answered `E_INVALID_REQUEST`
     * without touching a capability - and without taking the single-flight slot, because a refused
     * request never ran anything.
     */
    private async answer(method: string, requestId: string, requestJson: string): Promise<void> {
        const name: string = typeof method === 'string' ? method : '';
        let call: KitCall;
        try {
            call = parseKitCall(name, requestJson);
        } catch (error) {
            this.finish(requestId, KitRouter.named(KitRouter.messageOf(error), E_INVALID_REQUEST));
            return;
        }
        if (!beginCall(this.inFlight, name)) {
            // §Rules 3. Not queued: the refused call is answered now, so the page's promise settles
            // while the user is still looking at the button they pressed.
            this.finish(requestId, JSON.stringify(toKitError(E_BUSY,
                name + ' is already running: one call at a time per capability')));
            return;
        }
        let text: string = '';
        try {
            text = await KitRouter.run(call);
        } finally {
            // A capability is freed by its answer, whatever the answer was. Leaving it taken is how a
            // single failed read turns every later read into E_BUSY.
            endCall(this.inFlight, name);
        }
        this.finish(requestId, text);
    }

    /**
     * One capability, once.
     *
     * `kit-shape.ts` has already decided that this method name exists and that its fields are the
     * ones the contract requires; what is left is the device work. A capability that throws is turned
     * into `E_INTERNAL` rather than an exception with nobody to catch it - the contract's "the host
     * does not reject" promise belongs to every channel.
     */
    private static async run(call: KitCall): Promise<string> {
        try {
            if (call.method === KIT_METHOD_WRITE_CLIPBOARD) {
                return await writeClipboard(call);
            }
            if (call.method === KIT_METHOD_PICK_IMAGE) {
                return await pickImage(call);
            }
            if (call.method === KIT_METHOD_SHARE) {
                return await share(call);
            }
            if (call.method === KIT_METHOD_PRINT_PDF) {
                return await printPdf(call, KitRouter.controller, KitRouter.abilityContext);
            }
            // parseKitCall refuses an unknown name, so this is only reachable if the two lists drift.
            // Saying so by name beats answering nothing.
            return JSON.stringify(toKitError(E_UNAVAILABLE, 'no implementation for "' + call.method + '"'));
        } catch (error) {
            const message: string = KitRouter.messageOf(error);
            console.error('[KIT-ERROR] capability threw method=' + call.method + ' msg=' + safeLogText(message));
            return JSON.stringify(toKitError(E_INTERNAL, 'the capability threw: ' + safeLogText(message)));
        }
    }

    /**
     * The answer, delivered once, through the shared point.
     *
     * The ceiling is the same 8 MB channel B uses and for the same reason: an answer crosses into the
     * page as one string literal inside one injected script. An answer that large is refused by name
     * with its size rather than truncated - a truncated JSON is worse than a named refusal.
     */
    private finish(requestId: string, text: string): void {
        if (!firstAnswerBounded(this.answered, requestId, MAX_ANSWERED_IDS)) {
            console.info('[KIT] second answer dropped id=' + safeLogText(String(requestId)));
            return;
        }
        const answer: string = text.length > MAX_ANSWER_CHARS
            ? JSON.stringify(toKitError(E_TOO_LARGE, 'deliver ' + text.length + ' chars'))
            : text;
        const deliver: KitDeliver | null = this.deliverFn;
        if (deliver === null) {
            // No delivery point yet: logged and dropped, never queued (§Rules 6). A page that is not
            // there to take an answer cannot be told one later.
            console.error('[KIT-ERROR] no delivery point id=' + safeLogText(String(requestId)));
            return;
        }
        deliver(requestId, answer);
    }

    /** `<code>: <detail>` in, `{"error": ...}` out; anything without a name is `E_INTERNAL`. */
    private static named(message: string, fallbackCode: string): string {
        const colon: number = message.indexOf(': ');
        if (colon <= 0) {
            return JSON.stringify(toKitError(fallbackCode, message));
        }
        const code: string = message.substring(0, colon);
        const detail: string = message.substring(colon + 2);
        return JSON.stringify(toKitError(code.startsWith('E_') ? code : fallbackCode, detail));
    }

    /** An exception as the one sentence that may be logged. */
    private static messageOf(error: Object): string {
        const err = error as BusinessError;
        if (err.message !== null && err.message !== undefined && err.message.length > 0) {
            return err.message;
        }
        return String(error);
    }
}

/**
 * How an answer gets back to the page: `HostRuntime.deliver`, which is the only place that builds the
 * `__triliumHostDeliver` call. A function type, not an interface, because it is one thing: an id and
 * the answer text.
 */
export type KitDeliver = (id: string, text: string) => void;

/** The dispatchable names, so the host's own log and the router's switch cannot drift apart. */
export function kitMethods(): string[] {
    return KIT_METHODS.slice(0);
}
