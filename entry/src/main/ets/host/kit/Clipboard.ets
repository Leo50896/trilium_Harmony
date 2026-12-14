import { pasteboard } from '@kit.BasicServicesKit';
import { BusinessError } from '@kit.BasicServicesKit';
import { image } from '@kit.ImageKit';
import { util } from '@kit.ArkTS';

import {
    KitCall,
    KIND_TEXT,
    E_BUSY,
    E_TOO_LARGE,
    E_INTERNAL,
    toKitError,
    decodedByteLength,
    requestImageTooLarge
} from '../../core/kit-shape';
import { safeLogText } from '../../core/serve-plan';

/**
 * The system clipboard, behind channel C (task T-12; contract `docs/design/api/web-nativekit.md`
 * §C3, cited by rule name and never by document version).
 *
 * **Writing only (task T-28).** This file used to read the clipboard too. The user decided the app
 * does not read it: `ohos.permission.READ_PASTEBOARD` is `user_grant` at `system_basic` level, so the
 * only way a normal-APL app can hold it is a signing-profile ACL - and with the declaration in place
 * and no ACL the installer refused the whole bundle (`9568289 … PermissionName:
 * ohos.permission.READ_PASTEBOARD`). The permission request, the PNG encoder and the `E_PERMISSION`
 * branch are gone with it: a reader must not find a read path here and think one exists.
 *
 * What stays is one rule from the contract and one from the review:
 *
 * - **Images are PNG in and PNG out.** Writing accepts only `image/png` and refuses anything else,
 *   because this channel does not convert formats (the contract says so by name, and a second format
 *   would be a decision nobody made).
 * - **The payload is measured against the bridge before it is decoded** (task T-28). One request is
 *   one string handed to `__kitProxy.call`, so `MAX_ANSWER_CHARS` is its ceiling; a payload above it
 *   cannot arrive at all, and decoding it into a pixel map first would spend the memory and then fail.
 *
 * Nothing here persists anything: the clipboard belongs to the system, and a base64 string lives only
 * as long as the request being served. The base64 never reaches hilog - a rendered image in a log line
 * is the security failure the contract's §Rules names. Only its SIZE is logged.
 */

/** The platform's error code for "another copy owns the board" (`@ohos.pasteboard`). */
const CODE_COPY_BUSY: number = 27787277;

/** One answer, as the page reads it: `{"ok": true}` for a write. */
interface ClipboardAnswer {
    ok?: boolean;
}

/**
 * Writes the system clipboard (§C3).
 *
 * `kind` and its fields were validated by `core/kit-shape.ts` before this was called, so the only
 * work here is the write itself: text becomes a plain-text record, an image is decoded from base64
 * and stored as a `MIMETYPE_PIXELMAP` record. Both answer `{"ok":true}` - the contract's answer for a
 * write. No permission is involved: `pasteboard.setData` needs none.
 */
export async function writeClipboard(call: KitCall): Promise<string> {
    // Which step threw. An ArkTS failure can arrive without a `code` at all (`code -1`), and "the
    // clipboard could not be written" with no step named is a sentence that cannot be acted on.
    let stage: string = 'board';
    try {
        const board: pasteboard.SystemPasteboard = pasteboard.getSystemPasteboard();
        if (call.kind === KIND_TEXT) {
            const text: string = call.text === undefined ? '' : call.text;
            stage = 'createData-text';
            const data: pasteboard.PasteData = pasteboard.createData(pasteboard.MIMETYPE_TEXT_PLAIN, text);
            stage = 'setData-text';
            await board.setData(data);
            console.info('[KIT] clipboard write kind=text chars=' + text.length);
            return JSON.stringify(okAnswer());
        }
        const base64: string = call.base64 === undefined ? '' : call.base64;
        // Before the decode, not after: the ceiling is what one request can carry across the bridge,
        // and a payload over it would be decoded into a pixel map only to fail on the way back.
        const tooLarge: string = requestImageTooLarge(base64);
        if (tooLarge.length > 0) {
            console.error('[KIT-ERROR] clipboard write image above the request ceiling bytes=' +
                decodedByteLength(base64));
            return failureOf(E_TOO_LARGE, tooLarge);
        }
        stage = 'decode';
        const bytes: Uint8Array = new util.Base64Helper().decodeSync(base64);
        stage = 'createImageSource';
        const source: image.ImageSource = image.createImageSource(bytes.buffer as ArrayBuffer);
        let pixel: image.PixelMap;
        try {
            stage = 'createPixelMap';
            pixel = await source.createPixelMap();
        } finally {
            source.release().then(() => {
            }, () => {
            });
        }
        stage = 'createData-image';
        // The record's own type, not the request's format: `createData` pairs `MIMETYPE_PIXELMAP` with
        // a pixel map, and answers `Parameter error. The mimeType is not an arraybuffer.` for any other
        // pairing - measured on this device. The contract's `image/png` is the FORMAT of the request
        // and of every answer this channel produces; it is not the pasteboard record's label.
        const data: pasteboard.PasteData = pasteboard.createData(pasteboard.MIMETYPE_PIXELMAP, pixel);
        stage = 'setData-image';
        await board.setData(data);
        console.info('[KIT] clipboard write kind=image bytes=' + bytes.length);
        return JSON.stringify(okAnswer());
    } catch (error) {
        const err: BusinessError = error as BusinessError;
        const code: number = typeof err.code === 'number' ? err.code : -1;
        const name: string = nameOf(code);
        console.error('[KIT-ERROR] clipboard write stage=' + stage + ' code=' + code + ' name=' + name +
            ' msg=' + safeLogText(err.message));
        return failureOf(name, 'the clipboard could not be written at ' + stage + ' (code ' + code + ')');
    }
}

/**
 * §C3's names, from the only thing that distinguishes them: the platform's code.
 *
 * `E_PERMISSION` is not among them any more. With no read there is no permission to refuse, and a
 * refused *write* is a platform failure - §C3 lists `E_INVALID_REQUEST`/`E_BUSY`/`E_INTERNAL` and
 * nothing else, so a code this file does not recognise is `E_INTERNAL` with the code in the detail.
 */
function nameOf(code: number): string {
    if (code === CODE_COPY_BUSY) {
        return E_BUSY;
    }
    return E_INTERNAL;
}

function okAnswer(): ClipboardAnswer {
    const answer: ClipboardAnswer = {};
    answer.ok = true;
    return answer;
}

/** One named failure as the answer text the router delivers. */
function failureOf(code: string, detail: string): string {
    return JSON.stringify(toKitError(code, detail));
}
