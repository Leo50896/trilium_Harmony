/**
 * The pure half of channel C - the native-capability bridge (task T-12).
 *
 * Boundary contract: `docs/design/api/web-nativekit.md` (cited by rule name, never by document
 * version). This task opens the chain `T-12 -> T-13 -> T-14 -> T-15 -> T-16 -> T-17` on this file,
 * so what is here is the part every later capability shares: the method names, the request
 * validation each of them needs, the named failures, the base64 ceilings and the two small state
 * machines the contract's Rules ask for (one call at a time per capability, one answer per id).
 *
 * **`printPdf` is the fourth name (task T-02 of job `system-print-export`).** Which file is printed is
 * the host's decision for the route without a note path (contract §C7), so that request carries no
 * field at all and the page has nothing to say about it - not a path, not a paper size, not a file
 * name: the page calls it and then triggers the note's own download, and the host hands the file it
 * landed to the system print panel. It took the fourth slot from the capability job `mobile-print`
 * built there, whose render-into-a-picked-file chain and native preview screen retired together
 * (PRD §2.3 / §2.5).
 *
 * **v19 of that section added ONE optional field, `notePath` (task T-02 of job `print-stay-on-note`).**
 * A request that carries it names the note the HOST must render itself: the host opens its own
 * invisible `Web` component on `?print#<notePath>`, takes the paper with `createPdf`, writes it and
 * opens the panel - so the page neither navigates to that document nor fires a download for it. The
 * field is validated HERE rather than in the host, because a request the parser accepts has to be a URL
 * the engine will load: one alphabet, two doors (`NOTE_PATH_SHAPE` in `host/kit/PrintEngine.ets` is the
 * other door, and `qa/print-stay-on-note/T-02` compiles this file's verdict against it).
 *
 * **`readClipboard` is gone (task T-28).** The user decided this app does not read the system
 * clipboard: the only way to hold `ohos.permission.READ_PASTEBOARD` is a signing-profile ACL, and
 * without one the installer refuses the whole bundle. So the method left the table and the
 * vocabulary only it spoke - its request branch, `E_PERMISSION`, the permission-grant helper and the
 * `empty` kind - left with it. Writing stays: `pasteboard.setData` needs no permission at all.
 *
 * What is deliberately NOT here: anything that touches the device. Writing the system clipboard is
 * `host/kit/Clipboard.ets`; registering the proxy and answering a call is `host/KitRouter.ets`. This
 * file is loaded by plain Node with its types stripped, which is how the contract test reaches it -
 * so no `@ohos.*` import, no `enum`, no `namespace`, no default export, exactly like the other
 * `core/` files.
 *
 * Two shapes are worth knowing before reading further:
 *
 * - A call is `(method, requestId, requestJson)` (contract §Style). The request text is JSON, the
 *   answer is JSON text, and the answer travels back through `__triliumHostDeliver` - never through
 *   the proxy method's return value, which ArkWeb fills with a dispatch code.
 * - A failure is `{"error": "E_...: detail"}`. There is no exception on the wire: the page glue
 *   turns it into an `Error` on its side, where a page can `catch` it.
 */

/** The method names this channel dispatches, each one a capability of its own task. */
export const KIT_METHOD_PICK_IMAGE: string = 'pickImage';
export const KIT_METHOD_WRITE_CLIPBOARD: string = 'writeClipboard';
export const KIT_METHOD_SHARE: string = 'share';

/**
 * `printPdf` - the phone's one "print / export as PDF…" (contract §C7, task T-02 of job
 * `system-print-export`).
 *
 * It is appended LAST in `KIT_METHODS`, and `40-bridge-kit.js`'s `METHODS` mirrors that order: the
 * two lists are one closed set written down twice, and a name that is in one and not the other is a
 * call refused on the side that does not know it. The position is the retired name's position: the
 * method did not move, it changed what it does, and the rows that follow this one only rename the
 * constant.
 */
export const KIT_METHOD_PRINT_PDF: string = 'printPdf';

/**
 * The alphabet a `printPdf` request's `notePath` may use (§C7 v19): `root/<noteId>`, and nothing else.
 *
 * It is a whitelist, like the engine's own copy of it, and the source text is deliberately the same:
 * `#`, `?`, whitespace, a `%` and any non-ASCII character are the shapes that would change what the URL
 * `?print#<notePath>` means, and a whitelist refuses them without a list to keep in step with the
 * platform. The leading `/` and the empty string are refused in the branch below rather than in the
 * pattern, because a character class cannot say "not at the first position" - and `engineNotePath`
 * (`host/kit/PrintEngine.ets`) draws the same two lines in the same order.
 */
const PRINT_NOTE_PATH_SHAPE: RegExp = /^[A-Za-z0-9_\-/]+$/;

/**
 * Every dispatchable name, in the contract's order.
 *
 * `printPdf` (task T-02 of job `system-print-export`) is the fourth and last entry, and the only one
 * whose request is empty: which file is printed is the host's decision, so the page has nothing to
 * tell it beyond "go".
 *
 * A name that is not in this list is `E_INVALID_REQUEST` and never reaches an implementation: the
 * channel is opened by one task and filled in by three more, so the difference between "not built
 * yet" (`E_UNAVAILABLE`, from a stub) and "never existed" (a typo in the page) has to stay visible.
 *
 * Three names left this list, each with the capability behind it, and none of them is "unused" - each
 * is **absent**, so a page that still calls one is refused the same way a typo is, which is the
 * honest answer for a capability that is not there to be called:
 *
 * - `readClipboard` (task T-28): the user decided this app does not read the clipboard.
 * - `authenticate` (task T-01): the user decided the biometric lock goes, so the app opens straight
 *   into the note library - the last-opened note, or the tree when there is none. Withdrawing the name
 *   is what makes a page that still calls it get a refusal instead of a system fingerprint prompt.
 * - the capability job `mobile-print` put in this slot (task T-02 of job `system-print-export`): the
 *   user decided the system print panel is the preview and the export, so the
 *   render-and-pick-a-place capability went with our own preview (PRD §2.3 / §2.5) and `printPdf`
 *   took its slot - the name is withdrawn, so a page that still calls it is refused like a typo.
 */
export const KIT_METHODS: string[] = [
    KIT_METHOD_PICK_IMAGE,
    KIT_METHOD_WRITE_CLIPBOARD,
    KIT_METHOD_SHARE,
    KIT_METHOD_PRINT_PDF
];

/**
 * The failure names. Four of them are the surviving methods' own per-method error lists (§C1 and
 * §C3); `E_CANCELLED` is the user closing a system dialogue (`pickImage`), and `E_INTERNAL` is the
 * catch-all both channels share.
 *
 * Two vocabularies left with the capabilities that spoke them, and buying them back would mean buying
 * the capability back: `E_PERMISSION` was §C2's refused read (task T-28), and `E_LOCKED_OUT`,
 * `E_AUTH_FAILED` and `E_TIMEOUT` were §C5's `authenticate` (task T-01). Channel B keeps its own
 * `E_TIMEOUT` - `host/NativeHttp.ets` spells that name itself - so nothing outside this file loses a
 * name it used.
 */
export const E_INVALID_REQUEST: string = 'E_INVALID_REQUEST';
export const E_BUSY: string = 'E_BUSY';
export const E_TOO_LARGE: string = 'E_TOO_LARGE';
export const E_UNAVAILABLE: string = 'E_UNAVAILABLE';
export const E_CANCELLED: string = 'E_CANCELLED';
export const E_INTERNAL: string = 'E_INTERNAL';

/**
 * The contract's ceiling on one image, in base64 characters (§C1/§C3: "base64 ≤ 16 MB").
 *
 * It is measured on the base64 TEXT, which is what crosses the bridge and what the contract writes
 * down; the decoded size is only ever reported back. It is the outer limit; the one that actually
 * bites on an image going INTO the host is `maxRequestImageBytes` below, because the request is also
 * one string the bridge has to carry.
 */
export const MAX_BASE64_CHARS: number = 16 * 1024 * 1024;

/**
 * The most characters one answer may carry into the page (§Format, and §Rules 4).
 *
 * Same number as channel B's `MAX_DELIVER_CHARS` in `HostRuntime.ets`, and for the same reason: an
 * answer reaches the page inside one `runJavaScriptExt` script, as one string literal. It is also the
 * size of one request handed to the proxy, which is why the image ceiling below is derived from it.
 */
export const MAX_ANSWER_CHARS: number = 8 * 1024 * 1024;

/**
 * The base64 length a byte count occupies, padding included: `ceil(bytes / 3) * 4`.
 *
 * The inverse of `decodedByteLength` below, and here for the same reason: a ceiling expressed in
 * characters has to be turned into bytes (and back) in one place, or two files disagree by a pad.
 */
export function base64LengthForBytes(bytes: number): number {
    if (typeof bytes !== 'number' || bytes <= 0) {
        return 0;
    }
    return Math.ceil(bytes / 3) * 4;
}

/**
 * The largest image, in decoded bytes, whose base64 still fits one bridge string.
 *
 * Derived from `MAX_ANSWER_CHARS` rather than typed: a request is one string handed to
 * `__kitProxy.call`, so a payload above this cannot arrive at all - and a write that decodes it into a
 * pixel map first spends the memory and then fails anyway.
 */
export function maxRequestImageBytes(): number {
    return Math.floor(MAX_ANSWER_CHARS / 4) * 3;
}

/**
 * Why one image payload cannot cross the bridge, or `''` when it can.
 *
 * The detail only, without the `E_...` name: the caller knows which failure it is answering with
 * (`E_TOO_LARGE`), and this function is also called from the host file that does the decode. Returning
 * `''` for "fine" keeps the caller to one branch instead of a boolean beside an out-parameter.
 */
export function requestImageTooLarge(base64: string): string {
    if (typeof base64 !== 'string') {
        return '';
    }
    const allowed: number = base64LengthForBytes(maxRequestImageBytes());
    if (base64.length <= allowed) {
        return '';
    }
    return decodedByteLength(base64) + ' bytes (base64 ' + base64.length + ' chars) is above the ' +
        allowed + ' characters one request can carry';
}

/** The only image format the channel carries, in both directions (§Format: PNG in, PNG out). */
export const IMAGE_PNG: string = 'image/png';

/** `pickImage`'s two sources (§C1). */
export const SOURCE_CAMERA: string = 'camera';
export const SOURCE_ALBUM: string = 'album';

/**
 * `writeClipboard`'s two kinds (§C3). The third kind, `empty`, left with `readClipboard` (T-28).
 */
export const KIND_TEXT: string = 'text';
export const KIND_IMAGE: string = 'image';

/**
 * One named failure, as the answer JSON's only field.
 *
 * A declared interface rather than an inline `{ error: string }`: ArkTS refuses an object literal used
 * as a type (`arkts-no-obj-literals-as-types`), and every host file that builds a refusal needs one
 * name for it.
 */
export interface KitError {
    error: string;
}

/**
 * One parsed call: the method's name plus whatever fields that method requires.
 *
 * Every capability of channel C is described by this one interface. That is a deliberate flattening:
 * the request text is small and the fields are few, and a per-method interface would make the router
 * branch on the type of its own argument.
 */
export interface KitCall {
    method: string;
    /** `pickImage`: `camera` | `album`. */
    source?: string;
    /** `writeClipboard`: `text` | `image`. */
    kind?: string;
    /** `writeClipboard` kind=text, `share` text. */
    text?: string;
    /** `writeClipboard` kind=image: `image/png`, and nothing else. */
    mimeType?: string;
    /** The image itself, base64, standard alphabet with padding (§Format). */
    base64?: string;
    /** `share`: the line the user reads. */
    title?: string;
    /** `share`: an already-picked file, `file://…`. */
    fileUri?: string;
    /**
     * `printPdf` (contract §C7 v19): the note the HOST renders, as the print page's `#` fragment -
     * `root/<noteId>`. Absent means the page's download is what gets printed.
     */
    notePath?: string;
}

/**
 * One named failure, as the answer JSON's only field.
 *
 * A failure with no name is `E_INTERNAL`: the page has to be able to branch on the first word of
 * this string, and an empty name would make every refusal look the same.
 */
export function toKitError(code: string, detail: string): KitError {
    const name: string = typeof code === 'string' && code.length > 0 ? code : E_INTERNAL;
    const text: string = typeof detail === 'string' ? detail : String(detail);
    return { error: name + ': ' + text };
}

/**
 * `registerJavaScriptProxy`'s `permission` argument, as the SDK wants it: a JSON string naming the
 * URLs whose documents may reach the proxy (`JavaScriptProxy.permission`, `@since 12`).
 *
 * Why this exists at all (and why it is a parameterised function rather than a literal at the call
 * site): without it, ArkWeb hands the proxy to EVERY document the component loads, and a Trilium note
 * may embed any remote page in an iframe. Its port is `AssetHttpServer.LOOPBACK_PORT` - passed in,
 * never typed twice, for the same reason `pages/Index.ets` takes it from there (task T-25).
 *
 * **What the device measured, and what it did not (T-28).** This list is NOT the closed boundary the
 * sentence above it used to imply. Measured on the target device
 * (`docs/evidence/M4/T-12-clipboard.md` §2.4): a frame that INHERITS the parent page's URL - a
 * `srcdoc` frame, and the `about:blank` kind - matches `http://127.0.0.1:19281`, because ArkWeb
 * records the frame's URL as the parent's, and a `srcdoc` frame with `sandbox="allow-scripts"`
 * really did get `__kitProxy` and `call`. A frame pointed at a remote `src` document is
 * UNVERIFIED: this device has no second HTTP server to point one at, and a third party would not run
 * the probe. So the honest claim is "the list keeps out documents whose URL it does not match, and
 * frames inherit the parent's URL" - an iframe of a note is inside this boundary, not outside it.
 *
 * The surrounding object is the SDK's own shape (`javascriptProxyPermission.urlPermissionList`).
 * `web-network.md` B0.1 prints a shorter `{origin: ...}` spelling while this project's registration
 * - shipped and device-verified by T-25 in `Index.ets` - uses this one; the contract's requirement
 * is "the value written as an object string naming that origin", and the two must not diverge by
 * being written differently in the two places that register a proxy.
 */
export function proxyPermission(port: number): string {
    const portText: string = String(port);
    return '{"javascriptProxyPermission":{"urlPermissionList":['
        + '{"scheme":"http","host":"127.0.0.1","port":"' + portText + '","path":""}]}}';
}

/** The bytes a base64 string decodes to: `floor(chars * 3 / 4)` less one per pad character. */
export function decodedByteLength(base64: string): number {
    if (typeof base64 !== 'string' || base64.length === 0) {
        return 0;
    }
    let padding: number = 0;
    let end: number = base64.length - 1;
    while (end >= 0 && base64.charAt(end) === '=') {
        padding++;
        end--;
    }
    const whole: number = Math.floor(base64.length * 3 / 4);
    return whole - padding;
}

/** Whether one image's base64 text is above the contract's 16 MB ceiling. */
export function isBase64TooLarge(base64: string): boolean {
    return typeof base64 === 'string' && base64.length > MAX_BASE64_CHARS;
}

/**
 * The request text of one call, parsed and validated for the method it was sent to.
 *
 * Throws `E_INVALID_REQUEST` (or `E_TOO_LARGE`) with the contract's `E_...: detail` prefix; the
 * router turns a thrown message straight into the answer, so nothing here may throw anything else.
 * Validation is per method because each method's required fields are the contract's, not a shared
 * guess: `share` without a `title`, or `writeClipboard` with `kind=image` and a `image/jpeg`
 * mimeType, is refused here rather than half-executed on the device.
 *
 * `requestJson` may not be missing, `null`, an array or a bare string, because a call always arrives
 * as an object. What it MAY be is an object with nothing in it: `printPdf`'s request with no note path
 * IS `{}` (§C7 - which file is printed is the host's decision, so there is no field to read and none to
 * default), and that is a branch of its own below rather than a hole - the object rule still runs first,
 * so a blank or malformed request text is refused for `printPdf` exactly as for every other method. The
 * same branch reads v19's optional `notePath` and refuses a value the engine's URL could not carry.
 */
export function parseKitCall(method: string, requestJson: string): KitCall {
    const name: string = typeof method === 'string' ? method : '';
    if (KIT_METHODS.indexOf(name) < 0) {
        throw new Error(E_INVALID_REQUEST + ': unknown method "' + name + '"');
    }
    const given: Record<string, Object> = parseObject(requestJson);
    const call: KitCall = { method: name };
    if (name === KIT_METHOD_PRINT_PDF) {
        // §C7: without `notePath` the request is `{}` - no field, no default. A field a page still sends
        // from the retired shape (`{"source":"attachment"}`) is IGNORED rather than refused: ignoring a
        // field the method does not read is this channel's existing behaviour, and refusing here would
        // make an old page fail on a field that no longer means anything.
        //
        // §C7 v19: WITH `notePath` the host renders that note itself, and the value is pasted after the
        // `#` of a URL this app then loads - so it is validated here, where a bad request gets the
        // contract's own name for one, and never reaches the engine's door with a different answer.
        const present: boolean = given['notePath'] !== undefined;
        if (!present) {
            return call;
        }
        const value: Object = given['notePath'];
        if (typeof value !== 'string') {
            throw new Error(E_INVALID_REQUEST + ': "notePath" must be a string, got ' + typeof value);
        }
        const notePath: string = value as string;
        if (notePath.length === 0 || notePath.charAt(0) === '/' || !PRINT_NOTE_PATH_SHAPE.test(notePath)) {
            throw new Error(E_INVALID_REQUEST + ': "notePath" is not a note path - it must look like '
                + '"root/<noteId>", with no leading "/", no "#", no "?", no whitespace and no character '
                + 'outside [A-Za-z0-9_-/]');
        }
        call.notePath = notePath;
        return call;
    }
    if (name === KIT_METHOD_PICK_IMAGE) {
        const source: string = requiredString(given, 'source');
        if (source !== SOURCE_CAMERA && source !== SOURCE_ALBUM) {
            throw new Error(E_INVALID_REQUEST + ': source must be "' + SOURCE_CAMERA + '" or "' + SOURCE_ALBUM +
                '", got "' + source + '"');
        }
        call.source = source;
        return call;
    }
    if (name === KIT_METHOD_WRITE_CLIPBOARD) {
        const kind: string = requiredString(given, 'kind');
        if (kind !== KIND_TEXT && kind !== KIND_IMAGE) {
            throw new Error(E_INVALID_REQUEST + ': kind must be "' + KIND_TEXT + '" or "' + KIND_IMAGE +
                '", got "' + kind + '"');
        }
        call.kind = kind;
        if (kind === KIND_TEXT) {
            call.text = requiredString(given, 'text');
            return call;
        }
        // An image is one format and one format only (§Format): this side does not convert.
        const mimeType: string = requiredString(given, 'mimeType');
        if (mimeType !== IMAGE_PNG) {
            throw new Error(E_INVALID_REQUEST + ': the only image format this channel carries is ' + IMAGE_PNG +
                ', got "' + mimeType + '"');
        }
        call.mimeType = mimeType;
        const base64: string = requiredString(given, 'base64');
        refuseOversize(base64);
        call.base64 = base64;
        return call;
    }
    if (name === KIT_METHOD_SHARE) {
        call.title = requiredString(given, 'title');
        const text: string = optionalString(given, 'text');
        const fileUri: string = optionalString(given, 'fileUri');
        if (text.length === 0 && fileUri.length === 0) {
            throw new Error(E_INVALID_REQUEST + ': share needs "text" or "fileUri" beside the title');
        }
        if (text.length > 0) {
            call.text = text;
        }
        if (fileUri.length > 0) {
            call.fileUri = fileUri;
        }
        return call;
    }
    // Unreachable: the guard at the top of this function throws for any name that is not in
    // `KIT_METHODS`, and every name in that list is handled above. It is written out because
    // TypeScript cannot follow that guard into a table it reads at run time - the same reason
    // `KitRouter.run` keeps its "no implementation for" fallback.
    throw new Error(E_INVALID_REQUEST + ': unknown method "' + name + '"');
}

/** The request text as an object, or `E_INVALID_REQUEST`. Arrays and `null` are not requests. */
function parseObject(requestJson: string): Record<string, Object> {
    const text: string = typeof requestJson === 'string' ? requestJson : '';
    if (text.length === 0) {
        throw new Error(E_INVALID_REQUEST + ': the request text is empty');
    }
    let parsed: Object;
    try {
        parsed = JSON.parse(text) as Object;
    } catch (error) {
        throw new Error(E_INVALID_REQUEST + ': the request text is not JSON');
    }
    if (parsed === null || parsed === undefined || typeof parsed !== 'object' || Array.isArray(parsed)) {
        throw new Error(E_INVALID_REQUEST + ': the request must be a JSON object');
    }
    return parsed as Record<string, Object>;
}

/** A field the method cannot run without: present, a string, and not blank. */
function requiredString(given: Record<string, Object>, field: string): string {
    const value: string = optionalString(given, field);
    if (value.length === 0) {
        throw new Error(E_INVALID_REQUEST + ': "' + field + '" is required');
    }
    return value;
}

/** A field that may be absent, as text; anything that is not a string counts as absent. */
function optionalString(given: Record<string, Object>, field: string): string {
    const value: Object = given[field];
    return typeof value === 'string' ? (value as string) : '';
}

/** `E_TOO_LARGE` with the size it saw, so the page can tell the user what to do about it. */
function refuseOversize(base64: string): void {
    if (!isBase64TooLarge(base64)) {
        return;
    }
    throw new Error(E_TOO_LARGE + ': ' + decodedByteLength(base64) + ' bytes (base64 ' + base64.length + ' chars)');
}

/**
 * Claims one capability for one call, or says it is taken (§Rules 3: "同一能力同时只能有一个进行中的
 * 调用，第二次 → `E_BUSY`").
 *
 * Single-flight is per capability, not per channel: writing the clipboard and picking an image at the
 * same time are two different system dialogues, and refusing the second would be a bug of ours. It is
 * also not a queue - the refused call is answered `E_BUSY` immediately, because a page that waits for
 * a picker the user abandoned is a page with a button that does nothing.
 *
 * The table is a plain record the caller owns, not module state: one channel, one table, and a unit
 * case can build a second one without touching the first.
 */
export function beginCall(inFlight: Record<string, boolean>, method: string): boolean {
    if (inFlight[method] === true) {
        return false;
    }
    inFlight[method] = true;
    return true;
}

/** Frees a capability again. Called in the `finally` of a call, so a failure frees it too. */
export function endCall(inFlight: Record<string, boolean>, method: string): void {
    inFlight[method] = false;
}

/**
 * Whether this is the first answer for `id` - the callee's half of §Rules 1 ("每个方法只回投一次").
 *
 * The page has exactly one promise behind an id. A second answer for the same id can only come from
 * a bug or from a forged delivery, and either way it must not reach the page: dropping it keeps the
 * one-answer-per-call promise true even when the host is wrong.
 *
 * **The book is bounded (task T-28).** It used to be a record that grew by one entry per call for the
 * life of the process, which is a leak with no ceiling on a page that keeps calling. It is now a FIFO
 * of the last `MAX_ANSWERED_IDS` ids: past that, the oldest is forgotten. What that trades away is
 * exact: an id evicted from memory can be "answered" again - and 256 calls later the page has long
 * dropped the promise behind it, so there is nothing left to protect.
 */
export const MAX_ANSWERED_IDS: number = 256;

/**
 * The ids already answered, oldest first.
 *
 * A declared interface with one array field rather than a `Record`: a record cannot be shrunk without
 * deleting a property, and the order is the whole point of a FIFO. The caller owns it - one channel,
 * one book - so a unit case can build a second one without touching the first.
 */
export interface AnswerBook {
    ids: string[];
}

/** Whether this is the first answer for `id`, remembering it and forgetting the oldest past `limit`. */
export function firstAnswerBounded(answered: AnswerBook, id: string,
    limit: number = MAX_ANSWERED_IDS): boolean {
    if (answered.ids.indexOf(id) >= 0) {
        return false;
    }
    answered.ids.push(id);
    const ceiling: number = limit > 0 ? limit : 1;
    const overflow: number = answered.ids.length - ceiling;
    if (overflow > 0) {
        answered.ids.splice(0, overflow);
    }
    return true;
}
