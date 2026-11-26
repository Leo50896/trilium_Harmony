import { cameraPicker, camera } from '@kit.CameraKit';
import { photoAccessHelper } from '@kit.MediaLibraryKit';
import { fileIo } from '@kit.CoreFileKit';
import { util } from '@kit.ArkTS';
import { common } from '@kit.AbilityKit';
import { BusinessError } from '@kit.BasicServicesKit';

import {
    KitCall,
    SOURCE_ALBUM,
    SOURCE_CAMERA,
    E_CANCELLED,
    E_INTERNAL,
    E_TOO_LARGE,
    E_UNAVAILABLE,
    toKitError
} from '../../core/kit-shape';
import {
    MIME_FALLBACK,
    MAX_PICK_BASE64_CHARS,
    fileNameForPath,
    isCancelledSelection,
    mimeTypeForPath,
    pickImageAnswer,
    pickedFileName
} from '../../core/pick-image-shape';
import { safeLogText } from '../../core/serve-plan';

/**
 * `pickImage` - the camera and the photo album (task T-13; contract `docs/design/api/web-nativekit.md`
 * §C1, cited by rule name and never by document version).
 *
 * Two system pickers, and neither needs a permission: `cameraPicker.pick()` lets the system camera app
 * take the photograph on this app's behalf, and `photoAccessHelper.PhotoViewPicker` lets the user hand
 * one picture over (§Permissions). What this file therefore spends its care on is everything that can
 * go wrong between "the picker opened" and "an answer exists":
 *
 * - **A cancel is a cancel (§Rules 5).** Both pickers report one the same way - by answering with
 *   nothing - and `core/pick-image-shape.ts` decides that, so `E_CANCELLED` is produced in one place.
 *   A cancel swallowed as an error would put a failure banner in front of a user who simply changed
 *   their mind; one reported as success would insert an empty picture.
 * - **One picture, in the format it already has (§C1).** The answer carries the media type and the
 *   name the picker's URI gives, so a phone's JPEG stays a JPEG. The page converts it to a `Blob` and
 *   the note stores it as an attachment; nothing here re-encodes, and nothing here keeps a copy.
 * - **The payload never reaches a log** (§Rules: "hilog 里出现 base64 就是安全问题"). A log line here
 *   carries a source, a byte count, a media type and an error code.
 *
 * The picture is read through `fileIo` because the picker answers with a URI, not with bytes. The
 * ceiling is checked on the file's size BEFORE it is read: a 200 MB video the picker should not have
 * offered would otherwise be read only to be refused.
 */

/** One picker's answer, as the URIs it handed over. Empty means the user chose nothing. */
interface PickedPictures {
    uris: string[];
}

/** What reading one picked file produced: the bytes, or the contract's name for the failure. */
interface ReadResult {
    bytes: Uint8Array;
    /** `''` when the read succeeded; one of the contract's names otherwise. */
    errorName: string;
    detail: string;
}

/**
 * One `pickImage` call: pick, read, answer.
 *
 * `core/kit-shape.ts` has already refused a `source` that is neither `camera` nor `album` and the
 * router has already taken the single-flight slot, so what is left is the device work. Nothing here
 * throws at the caller: the picker's own failure is `E_UNAVAILABLE` (this build, or this device, has
 * no camera to give), a file that cannot be read is `E_INTERNAL`, and both are named rather than
 * guessed at.
 */
export async function pickImage(call: KitCall): Promise<string> {
    const source: string = call.source === undefined ? '' : call.source;
    if (source !== SOURCE_CAMERA && source !== SOURCE_ALBUM) {
        // The parser refuses this before it reaches here; answering by name beats answering nothing
        // if the two ever drift.
        return failureOf(E_INTERNAL, 'pickImage arrived without a usable source, got "' + source + '"');
    }

    let picked: PickedPictures;
    try {
        picked = source === SOURCE_CAMERA ? await pickWithCamera() : await pickWithAlbum();
    } catch (error) {
        const err = error as BusinessError;
        const code: number = codeOf(err);
        console.error('[KIT-ERROR] pickImage stage=picker source=' + source + ' code=' + code +
            ' msg=' + safeLogText(messageOf(err)));
        return failureOf(E_UNAVAILABLE, 'the ' + source + ' picker could not be opened on this device (code ' +
            code + ')');
    }

    // §Rules 5, decided by the pinned rule rather than by a comparison typed here.
    if (isCancelledSelection(picked.uris.length)) {
        console.info('[KIT] pickImage cancelled source=' + source);
        return failureOf(E_CANCELLED, 'the ' + source + ' picker was closed without a picture');
    }

    const uri: string = picked.uris[0];
    const read: ReadResult = readPickedBytes(uri);
    if (read.errorName.length > 0) {
        console.error('[KIT-ERROR] pickImage stage=read source=' + source + ' name=' + read.errorName +
            ' detail=' + safeLogText(read.detail));
        return failureOf(read.errorName, read.detail);
    }

    const named: string = fileNameForPath(uri);
    const mimeType: string = mimeTypeForPath(uri).length > 0 ? mimeTypeForPath(uri) : MIME_FALLBACK;
    const fileName: string = named.length > 0 ? named : pickedFileName(source, mimeType, Date.now());

    let answer: string;
    try {
        // The payload lives exactly as long as this expression: it is encoded, put into the answer
        // text and dropped. Nothing in this file holds it in a variable that outlives the answer.
        answer = pickImageAnswer(mimeType, fileName, new util.Base64Helper().encodeToStringSync(read.bytes));
    } catch (error) {
        // `pickImageAnswer` refuses a blank field or an oversized picture with its own name, and that
        // name is what the page needs - the router's `E_INTERNAL` would throw it away.
        const named2: string = messageOf(error);
        console.error('[KIT-ERROR] pickImage stage=answer source=' + source + ' msg=' + safeLogText(named2));
        return namedOf(named2);
    }

    console.info('[KIT] pickImage source=' + source + ' mime=' + mimeType + ' name=' +
        safeLogText(fileName) + ' bytes=' + read.bytes.length + ' chars=' + answer.length);
    return answer;
}

/**
 * The camera, through the system camera app (§Permissions: no permission of ours).
 *
 * `saveUri` is deliberately not set: the contract's answer is the picture itself, and the platform's
 * default - save the photograph to the media library and hand back its URI - is what makes it
 * possible to pick that same photograph from the album afterwards. That is exactly how the album
 * path gets anything to select on a device whose album starts empty.
 */
async function pickWithCamera(): Promise<PickedPictures> {
    const context: common.UIAbilityContext | null = abilityContext();
    if (context === null) {
        throw new Error('no UIAbility context: the camera picker cannot be started without one');
    }
    // A literal rather than `new` plus a property write: the runtime's `PickerProfile` answers
    // "Cannot assign to read only property" to the write, which is what the first build of this file
    // hit on the device. The literal is the shape the platform's own samples use.
    const profile: cameraPicker.PickerProfile = {
        cameraPosition: camera.CameraPosition.CAMERA_POSITION_BACK
    };
    const result: cameraPicker.PickerResult =
        await cameraPicker.pick(context, [cameraPicker.PickerMediaType.PHOTO], profile);
    const code: number = typeof result.resultCode === 'number' ? result.resultCode : -1;
    const uri: string = typeof result.resultUri === 'string' ? result.resultUri : '';
    const uris: string[] = uri.length > 0 ? [uri] : [];
    console.info('[KIT] camera picker code=' + code + ' picked=' + uris.length +
        ' name=' + safeLogText(fileNameForPath(uri)));
    return { uris: uris };
}

/**
 * The album, through the system photo picker (§Permissions: no permission of ours).
 *
 * One picture, pictures only: the answer carries one image, and a picker told to hand over five would
 * leave four of them selected and unaccounted for.
 */
async function pickWithAlbum(): Promise<PickedPictures> {
    const options: photoAccessHelper.PhotoSelectOptions = new photoAccessHelper.PhotoSelectOptions();
    options.MIMEType = photoAccessHelper.PhotoViewMIMETypes.IMAGE_TYPE;
    options.maxSelectNumber = 1;
    const picker: photoAccessHelper.PhotoViewPicker = new photoAccessHelper.PhotoViewPicker();
    const result: photoAccessHelper.PhotoSelectResult = await picker.select(options);
    const found: string[] = result.photoUris === undefined || result.photoUris === null
        ? []
        : result.photoUris;
    console.info('[KIT] album picker picked=' + found.length +
        ' name=' + safeLogText(fileNameForPath(found.length > 0 ? found[0] : '')));
    return { uris: found };
}

/**
 * The UIAbility context both system pickers need (§Rules 2).
 *
 * This module has no context handed to it: `KitRouter.attach` gives one to the clipboard, which asks
 * the user for a permission, and this capability is called long after that attachment. `getContext()`
 * resolves the context of the page the call came from, and this call arrives from ArkWeb's proxy
 * dispatch rather than from a component, so a build that cannot resolve one says so by name instead
 * of opening a picker nobody will see.
 */
function abilityContext(): common.UIAbilityContext | null {
    try {
        const context = getContext() as common.UIAbilityContext;
        if (context === undefined || context === null) {
            console.error('[KIT-ERROR] pickImage: getContext() resolved no UIAbility context');
            return null;
        }
        return context;
    } catch (error) {
        const err = error as BusinessError;
        console.error('[KIT-ERROR] pickImage: getContext() threw code=' + codeOf(err) +
            ' msg=' + safeLogText(messageOf(err)));
        return null;
    }
}

/**
 * One picked file, read as bytes.
 *
 * The size is checked first, on the file's own stat: reading a file no answer could ever carry and
 * then refusing it costs exactly the memory the refusal was meant to save. This gate is on the FILE's
 * bytes and is deliberately loose - the contract's ceiling is on the base64 text (§C1) and is applied
 * by `pickImageAnswer` afterwards, which reports the two sizes it saw. The read loops because a short
 * read is a real answer from this platform, and a buffer whose tail was never filled would decode as a
 * picture with garbage at the bottom rather than as an error.
 *
 * An empty answer here - bytes, or a name and a detail - keeps every failure in the caller's hands:
 * this function does not throw, so no refusal can be turned into the router's `E_INTERNAL` by
 * accident.
 */
function readPickedBytes(uri: string): ReadResult {
    let file: fileIo.File | null = null;
    try {
        file = fileIo.openSync(uri, fileIo.OpenMode.READ_ONLY);
        const size: number = fileIo.statSync(file.fd).size;
        if (size <= 0) {
            return failureRead(E_INTERNAL, 'the picked picture is empty (0 bytes)');
        }
        if (size > MAX_PICK_BASE64_CHARS) {
            return failureRead(E_TOO_LARGE, size + ' bytes, far past anything one answer can carry');
        }
        const chunks: Uint8Array[] = [];
        let read: number = 0;
        while (read < size) {
            const chunk: ArrayBuffer = new ArrayBuffer(size - read);
            const got: number = fileIo.readSync(file.fd, chunk, { offset: read });
            if (got <= 0) {
                break;
            }
            chunks.push(new Uint8Array(chunk, 0, got));
            read += got;
        }
        if (read !== size) {
            return failureRead(E_INTERNAL, 'read ' + read + ' of ' + size + ' bytes');
        }
        return { bytes: concatenate(chunks, size), errorName: '', detail: '' };
    } catch (error) {
        const err = error as BusinessError;
        return failureRead(E_INTERNAL, 'the picked picture could not be read (code ' + codeOf(err) + ')');
    } finally {
        if (file !== null) {
            try {
                fileIo.closeSync(file);
            } catch (error) {
                // Closing a handle whose file is already gone changes nothing for the answer.
            }
        }
    }
}

/** The chunks one read produced, as one buffer of the size the file claimed. */
function concatenate(chunks: Uint8Array[], size: number): Uint8Array {
    if (chunks.length === 1) {
        return chunks[0];
    }
    const bytes: Uint8Array = new Uint8Array(size);
    let at: number = 0;
    for (const chunk of chunks) {
        bytes.set(chunk, at);
        at += chunk.length;
    }
    return bytes;
}

/** A read that produced no bytes, with the name of what went wrong. */
function failureRead(errorName: string, detail: string): ReadResult {
    return { bytes: new Uint8Array(0), errorName: errorName, detail: detail };
}

/** `<code>: <detail>` in, `{"error": ...}` out; a message without a name keeps the fallback. */
function namedOf(message: string): string {
    const colon: number = message.indexOf(': ');
    if (colon <= 0) {
        return failureOf(E_INTERNAL, message);
    }
    const code: string = message.substring(0, colon);
    const detail: string = message.substring(colon + 2);
    return failureOf(code.startsWith('E_') ? code : E_INTERNAL, detail);
}

/** One named failure as the answer text the router delivers. */
function failureOf(code: string, detail: string): string {
    return JSON.stringify(toKitError(code, detail));
}

/** The platform's code, or `-1` where the failure carried none. */
function codeOf(err: BusinessError): number {
    return err !== undefined && err !== null && typeof err.code === 'number' ? err.code : -1;
}

/** An exception as the one sentence that may be logged or answered. */
function messageOf(error: Object): string {
    const err = error as BusinessError;
    if (err !== undefined && err !== null && err.message !== undefined && err.message !== null
        && err.message.length > 0) {
        return err.message;
    }
    return String(error);
}
