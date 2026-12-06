import { picker } from '@kit.CoreFileKit';
import { common } from '@kit.AbilityKit';
import { BusinessError } from '@kit.BasicServicesKit';

import {
    FileSelectOptions,
    fileSelectOptions,
    isMultiSelectMode,
    pickedUriList,
    pickerFailureLine
} from '../core/file-select-shape';
import { safeLogText } from '../core/serve-plan';

/**
 * The host's answer to a page's `<input type="file">` (task T-14).
 *
 * Boundary contract: `docs/design/api/web-nativekit.md`, §Calls **C0a** (cited by rule name, never by
 * document version): "页面的 `<input type="file">` 由宿主接管：`onShowFileSelector` →
 * `DocumentViewPicker.select()` → `FileSelectorResult.handleFileList([uri])`。取消 → 空列表；
 * picker 抛错 → 空列表 + hilog 一行。"
 *
 * Why this is a host obligation and not a bridge method: the browser core owns the `<input
 * type="file">` interaction, and ArkWeb exposes it as one component callback - the page never asks
 * this app for a file, the page's own element does. So there is no `kit` method here, no id, and no
 * delivery point: the answer travels back through the `FileSelectorResult` the component handed over.
 *
 * Three things are worth knowing before reading the code.
 *
 * 1. **The callback must answer synchronously.** `onShowFileSelector` takes
 *    `Callback<OnShowFileSelectorEvent, boolean>` and the `boolean` is "the host has taken this over".
 *    The dialogue itself is asynchronous, so `handle` returns `true` at once and finishes later. An
 *    `async` handler would hand the component a Promise, and the picker would never open.
 * 2. **Every path answers, and every path answers a list.** A cancel, a picker that throws, a build
 *    with no UIAbility context, a page that has gone away - all of them end in
 *    `handleFileList([])`. A page whose input is never answered stays on "loading" forever, which
 *    reads to the user as a dead button.
 * 3. **No bytes, no permission.** `DocumentViewPicker` hands back URIs (§Permissions: file
 *    selection needs no permission at all), the page fetches what it needs through the loopback
 *    origin, and this file never opens a file, never reads one and never logs a path.
 */

/** One page's file input, answered exactly once. */
export class FileSelector {
    private static shared: FileSelector = new FileSelector();

    static instance(): FileSelector {
        return FileSelector.shared;
    }

    /**
     * `Web`'s `onShowFileSelector` for the document container.
     *
     * Reads the request the browser passes over (the `accept` list and whether the input carries
     * `multiple`), turns it into picker options through `core/file-select-shape.ts`, and takes the
     * request over. The answer follows from the system picker; the page does not wait for it inside
     * this call.
     */
    handle(event: OnShowFileSelectorEvent): boolean {
        const result: FileSelectorResult | null = resultOf(event);
        if (result === null) {
            // Nothing to answer through: the component did not give this selection a result object,
            // so there is no list to fill. Decline the request rather than swallow it silently.
            console.error(pickerFailureLine('event', -1, 'the file selector event carried no result'));
            return false;
        }
        const param: FileSelectorParam | null = paramOf(event);
        const accepts: string[] = acceptTypesOf(param);
        const mode: number = modeOf(param);
        const options: FileSelectOptions = fileSelectOptions(accepts, isMultiSelectMode(mode));
        console.info('[FILESEL] open mode=' + mode + ' accepts=' + accepts.length +
            ' filters=' + options.fileSuffixFilters.length + ' max=' + options.maxSelectNumber);
        this.select(result, options);
        return true;
    }

    /**
     * Opens the system file picker and answers the page with what it produced.
     *
     * `fileSuffixFilters` is only set when it is non-empty: an empty array and an absent field are the
     * same request ("any file"), and assigning the empty array would hand the picker a filter list
     * that hides everything on some builds.
     */
    private select(result: FileSelectorResult, options: FileSelectOptions): void {
        const context: common.UIAbilityContext | null = abilityContext();
        if (context === null) {
            // §Rules for this channel: a picker needs a UIAbility context. Without one there is no
            // dialogue to show, so the page is told "nothing was chosen" instead of being left open.
            answer(result, []);
            return;
        }
        const selectOptions: picker.DocumentSelectOptions = new picker.DocumentSelectOptions();
        selectOptions.maxSelectNumber = options.maxSelectNumber;
        if (options.fileSuffixFilters.length > 0) {
            selectOptions.fileSuffixFilters = options.fileSuffixFilters;
        }
        const dialog: picker.DocumentViewPicker = new picker.DocumentViewPicker(context);
        dialog.select(selectOptions).then((picked: string[]): void => {
            const list: string[] = pickedUriList(picked);
            console.info('[FILESEL] picked=' + list.length);
            answer(result, list);
        }).catch((error: BusinessError): void => {
            // §C0a: a picker that throws is one log line and an empty list. The line carries the
            // stage and the platform's code, and no path: which file the user was looking at is not
            // this app's to write down.
            console.error(pickerFailureLine('picker', codeOf(error), messageOf(error)));
            answer(result, []);
        });
    }
}

/**
 * Hands the page its list, once.
 *
 * `handleFileList` on a document that has been navigated away throws, and an uncaught throw inside a
 * promise resolution would become an unhandled rejection in a place nobody is watching. A page that
 * can no longer be told anything is a log line, not a crash.
 */
function answer(result: FileSelectorResult, list: string[]): void {
    try {
        result.handleFileList(list);
    } catch (error) {
        const failed = error as BusinessError;
        console.error(pickerFailureLine('answer', codeOf(failed), messageOf(failed)));
    }
}

/** The result object a selection is answered through, or `null` when the event carried none. */
function resultOf(event: OnShowFileSelectorEvent): FileSelectorResult | null {
    if (event === undefined || event === null) {
        return null;
    }
    const result: FileSelectorResult = event.result;
    return result === undefined || result === null ? null : result;
}

/** The request the browser passed over, or `null`. */
function paramOf(event: OnShowFileSelectorEvent): FileSelectorParam | null {
    if (event === undefined || event === null) {
        return null;
    }
    const param: FileSelectorParam = event.fileSelector;
    return param === undefined || param === null ? null : param;
}

/**
 * The page's `accept` list as the strings the mapping table understands.
 *
 * `getAcceptType()` answers MIME types and bare extensions; a build that answers nothing at all is
 * the empty list, which means "any file" - the same answer as an input with no `accept` attribute.
 */
function acceptTypesOf(param: FileSelectorParam | null): string[] {
    const accepts: string[] = [];
    if (param === null) {
        return accepts;
    }
    try {
        const given: string[] = param.getAcceptType();
        if (given === undefined || given === null) {
            return accepts;
        }
        for (const entry of given) {
            if (typeof entry === 'string' && entry.trim().length > 0) {
                accepts.push(entry);
            }
        }
    } catch (error) {
        const failed = error as BusinessError;
        console.error(pickerFailureLine('accept', codeOf(failed), messageOf(failed)));
    }
    return accepts;
}

/** `FileSelectorMode` for this request, or `-1` where the platform did not say. */
function modeOf(param: FileSelectorParam | null): number {
    if (param === null) {
        return -1;
    }
    try {
        const mode: number = param.getMode();
        return typeof mode === 'number' ? mode : -1;
    } catch (error) {
        const failed = error as BusinessError;
        console.error(pickerFailureLine('mode', codeOf(failed), messageOf(failed)));
        return -1;
    }
}

/**
 * The UIAbility context the picker needs (§Rules 2).
 *
 * This call does not arrive from a component's own callback but from ArkWeb's file-selector dispatch,
 * so `getContext()` is the only way to reach the ability this page belongs to.
 */
function abilityContext(): common.UIAbilityContext | null {
    try {
        const context = getContext() as common.UIAbilityContext;
        if (context === undefined || context === null) {
            console.error(pickerFailureLine('context', -1, 'getContext() resolved no UIAbility context'));
            return null;
        }
        return context;
    } catch (error) {
        const failed = error as BusinessError;
        console.error(pickerFailureLine('context', codeOf(failed), messageOf(failed)));
        return null;
    }
}

/** The platform's code, or `-1` where the failure carried none. */
function codeOf(err: BusinessError): number {
    return err !== undefined && err !== null && typeof err.code === 'number' ? err.code : -1;
}

/** An exception as the one sentence that may be logged. */
function messageOf(error: Object): string {
    const err = error as BusinessError;
    if (err !== undefined && err !== null && err.message !== undefined && err.message !== null
        && err.message.length > 0) {
        return safeLogText(err.message);
    }
    return safeLogText(String(error));
}