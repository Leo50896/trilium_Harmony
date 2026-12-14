/**
 * The pure half of `pickImage` - the camera and the photo album (task T-13).
 *
 * Boundary contract: `docs/design/api/web-nativekit.md` (cited by rule name, never by document
 * version), §C1: `source` is `"camera"` or `"album"`; the answer carries `mimeType`, `fileName` and
 * `base64`, and one picture above 16 MB is `E_TOO_LARGE` with the size it saw.
 *
 * What is here is everything about a picked picture that can be decided without a device: which
 * media type a picker's URI names, what to call the file when the URI names nothing, whether an
 * empty selection is a cancel, and the answer itself. The two pickers are `host/kit/PickImage.ets`;
 * the two entries and the tap are `overlay/standalone/45-pick-image.js`, which carries a second copy
 * of the small lookups below because a WebView cannot import an ArkTS module (the same reason
 * `70-sync-status.js` carries a copy of `core/sync-status.ts`, and `qa/T-13` fails on any
 * difference between the two).
 *
 * This file is loaded by plain Node with its types stripped, which is how the cases reach it - so no
 * `@ohos.*` import, no `enum`, no `namespace`, no default export, exactly like the other `core/`
 * files.
 */

/**
 * The contract's ceiling on one picture, in base64 characters (§C1: "≤ 16 MB").
 *
 * The same number `core/kit-shape.ts` pins for the clipboard, repeated here because no `core/` module
 * imports another - each one is loaded on its own by a unit case, and this project writes its pure
 * halves self-contained. A case in `qa/T-13` compares the two copies and fails if they drift.
 */
export const MAX_PICK_BASE64_CHARS: number = 16 * 1024 * 1024;

/**
 * One picked picture, as the page reads it (§C1).
 *
 * Three fields and no fourth: the page turns `base64` into a `Blob` immediately and hands it to the
 * note as an attachment, so a width, a rotation or a thumbnail would be a field nobody reads. The
 * picture's own media type is carried through rather than converted - the contract fixes PNG for the
 * clipboard (§Format) and says nothing of the sort here, and a phone photograph is a JPEG.
 */
export interface PickImageAnswer {
    mimeType: string;
    fileName: string;
    base64: string;
}

export const MIME_JPEG: string = 'image/jpeg';
export const MIME_PNG: string = 'image/png';
export const MIME_WEBP: string = 'image/webp';
export const MIME_HEIC: string = 'image/heic';
export const MIME_HEIF: string = 'image/heif';
export const MIME_BMP: string = 'image/bmp';
export const MIME_GIF: string = 'image/gif';

/**
 * The media type used when a picker hands over a file whose name names no format.
 *
 * Both system pickers on this platform write a JPEG when the user takes a photograph, and the answer
 * has to carry a media type (§C1). The alternative - refusing the picture - would lose a photograph
 * the user just took over a missing file extension.
 */
export const MIME_FALLBACK: string = MIME_JPEG;

/**
 * One answer, as the JSON text that goes back through the shared delivery point.
 *
 * Every way this can be wrong has a name, and the name is the contract's: a blank field is
 * `E_INVALID_REQUEST` naming that field (the page has to know which field it built wrong), and a
 * payload over the ceiling is `E_TOO_LARGE` carrying both the decoded size and the base64 length
 * (§C1: "带实际大小"). Nothing else is thrown, so the router's one catch is the whole story.
 */
export function pickImageAnswer(mimeType: string, fileName: string, base64: string): string {
    const answer: PickImageAnswer = {
        mimeType: requiredField(mimeType, 'mimeType'),
        fileName: requiredField(fileName, 'fileName'),
        base64: requiredPayload(base64)
    };
    return JSON.stringify(answer);
}

/**
 * Whether a picker that answered with this many files means the user cancelled (§Rules 5).
 *
 * Both pickers report a cancel the same way - by answering with nothing - and the difference between
 * "chose nothing" (`E_CANCELLED`) and "something went wrong" (`E_INTERNAL`) is exactly what the page
 * shows the user, so it is decided here rather than twice, in two branches, differently.
 */
export function isCancelledSelection(count: number): boolean {
    return !(typeof count === 'number' && count > 0);
}

/**
 * The media type a picker's URI names, or `''` when its file name carries no format.
 *
 * The pickers answer with a URI, not with a media type, and `fileIo` has to be told how to open a
 * file rather than what it holds. `''` is an honest answer here and `MIME_FALLBACK` is applied by the
 * host, so a caller can still tell "no format in the name" from "the name said JPEG".
 */
export function mimeTypeForPath(path: string): string {
    const extension: string = extensionInSegment(fileNameForPath(path));
    if (extension === 'jpg' || extension === 'jpeg') {
        return MIME_JPEG;
    }
    if (extension === 'png') {
        return MIME_PNG;
    }
    if (extension === 'webp') {
        return MIME_WEBP;
    }
    if (extension === 'heic') {
        return MIME_HEIC;
    }
    if (extension === 'heif') {
        return MIME_HEIF;
    }
    if (extension === 'bmp') {
        return MIME_BMP;
    }
    if (extension === 'gif') {
        return MIME_GIF;
    }
    return '';
}

/**
 * The extension a file name ends in, lower case, or `''`.
 *
 * A leading dot (`.hidden`) is not an extension and neither is a trailing one (`IMG_0042.`), which is
 * why both are refused here rather than being read as an empty format by the callers.
 */
function extensionInSegment(name: string): string {
    const dot: number = name.lastIndexOf('.');
    if (dot <= 0 || dot === name.length - 1) {
        return '';
    }
    return name.substring(dot + 1).toLowerCase();
}

/** The file name a picker's URI ends in, or `''`. The query and fragment are not part of it. */
export function fileNameForPath(path: string): string {
    const text: string = typeof path === 'string' ? path : '';
    let end: number = text.length;
    const query: number = text.indexOf('?');
    if (query >= 0 && query < end) {
        end = query;
    }
    const hash: number = text.indexOf('#');
    if (hash >= 0 && hash < end) {
        end = hash;
    }
    // A URI naming a folder (`.../IMG_0042/`) still names something: the folder the camera wrote the
    // photograph into, which is the best name available when the file's own name is empty.
    while (end > 0 && text.charAt(end - 1) === '/') {
        end--;
    }
    const trimmed: string = text.substring(0, end);
    const slash: number = trimmed.lastIndexOf('/');
    return slash >= 0 ? trimmed.substring(slash + 1) : trimmed;
}

/**
 * The extension for one of the image formats this channel carries, or `''` for anything else.
 *
 * The name an answer carries is what the note's attachment is called, so a picture with no format in
 * its URI is named from its media type instead of being given a made-up extension.
 */
export function extensionForMime(mimeType: string): string {
    const type: string = typeof mimeType === 'string' ? mimeType.trim().toLowerCase() : '';
    if (type === MIME_JPEG) {
        return 'jpg';
    }
    if (type === MIME_PNG) {
        return 'png';
    }
    if (type === MIME_WEBP) {
        return 'webp';
    }
    if (type === MIME_HEIC) {
        return 'heic';
    }
    if (type === MIME_HEIF) {
        return 'heif';
    }
    if (type === MIME_BMP) {
        return 'bmp';
    }
    if (type === MIME_GIF) {
        return 'gif';
    }
    return '';
}

/**
 * The name an answer carries when the URI named nothing usable.
 *
 * `stamp` is a number the caller chose (the host passes `Date.now()`), so this stays a pure function
 * and two pictures taken in the same session do not end up with one name - the attachment route
 * matches by title, and a shared name would overwrite the earlier photograph.
 */
export function pickedFileName(source: string, mimeType: string, stamp: number): string {
    const extension: string = extensionForMime(mimeType);
    const base: string = 'pick-' + String(source) + '-' + String(stamp);
    return extension.length === 0 ? base : base + '.' + extension;
}

/** A field the answer cannot be built without: present, text, and not blank. */
function requiredField(value: string, field: string): string {
    const text: string = typeof value === 'string' ? value.trim() : '';
    if (text.length === 0) {
        throw new Error('E_INVALID_REQUEST: "' + field + '" is required');
    }
    return text;
}

/**
 * The payload, checked against the contract's ceiling before it is put in an answer.
 *
 * The base text is returned as it arrived - base64 is compared and decoded elsewhere, and trimming a
 * payload would silently change the picture.
 */
function requiredPayload(value: string): string {
    const text: string = typeof value === 'string' ? value : '';
    if (text.trim().length === 0) {
        throw new Error('E_INVALID_REQUEST: "base64" is required');
    }
    if (text.length > MAX_PICK_BASE64_CHARS) {
        throw new Error('E_TOO_LARGE: ' + decodedByteLength(text) + ' bytes (base64 ' +
            text.length + ' chars)');
    }
    return text;
}

/**
 * The bytes a base64 string decodes to: `floor(chars * 3 / 4)` less one per pad character.
 *
 * The same rule `core/kit-shape.ts` applies, repeated here for the reason written at
 * `MAX_PICK_BASE64_CHARS`. `qa/T-13` runs one table of payloads through both and fails on any
 * difference, so the two cannot drift while both are in use.
 */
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
    return Math.floor(base64.length * 3 / 4) - padding;
}
