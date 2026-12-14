/**
 * The pure half of the host's answer to a page's `<input type="file">` (task T-14).
 *
 * Boundary contract: `docs/design/api/web-nativekit.md` (cited by rule name, never by document
 * version), §Calls **C0a**: "页面的 `<input type="file">` 由宿主接管：`onShowFileSelector` →
 * `DocumentViewPicker.select()` → `FileSelectorResult.handleFileList([uri])`。取消 → 空列表；
 * picker 抛错 → 空列表 + hilog 一行。"
 *
 * What is here is everything about one file selection that can be decided without a device: what the
 * page's `accept` list and its `multiple` flag become on a system file picker, what a cancel is, and
 * the one log line a failure produces. The picker itself is `host/FileSelector.ets`; the attribute
 * that starts a selection is on the `Web` component.
 *
 * This file is loaded by plain Node with its types stripped, which is how the cases reach it - so no
 * `@ohos.*` import, no `enum`, no `namespace`, no default export, exactly like the other `core/`
 * files. It imports nothing from another `core/` module either: each one is loaded on its own.
 */

/** One file, when the page's input carries no `multiple` attribute (§C0a: one selection, one answer). */
export const SINGLE_SELECT_NUMBER: number = 1;

/**
 * The most files one selection may hand back when the page asked for several.
 *
 * The platform's own cap for `DocumentSelectOptions.maxSelectNumber` is 500 on API 22 and earlier
 * (SDK `@ohos.file.picker.d.ts`), and it is also the value the platform uses when the field is left
 * out - so 500 is "as many as this API offers", not a number invented here. A `web` page that asks
 * for `multiple` gets exactly that ceiling.
 */
export const MAX_MULTI_SELECT_NUMBER: number = 500;

/**
 * `FileSelectorMode.FileOpenMultipleMode`, as the SDK numbers it (`component/web.d.ts`:
 * 0 open one, 1 open many, 2 open a folder, 3 save).
 *
 * The page's `<input type="file" multiple>` reaches the host as this mode and never as a boolean, so
 * this constant plus `isMultiSelectMode` is the whole translation from one to the other.
 */
export const FILE_SELECTOR_MODE_OPEN_MULTIPLE: number = 1;

/**
 * Whether the platform's file-selector mode means "the page asked for several files".
 *
 * Anything that is not that one number - a missing mode, a string, a mode a newer SDK adds - is
 * single-select. That direction is the safe one: a single-file picker cannot silently drop files the
 * user believes they chose, while a multi-file answer the page did not ask for arrives as an
 * unexpected list.
 */
export function isMultiSelectMode(mode: number): boolean {
    return typeof mode === 'number' && mode === FILE_SELECTOR_MODE_OPEN_MULTIPLE;
}

/**
 * What one selection asks the system file picker for.
 *
 * Two fields and no third: `DocumentSelectOptions` has a dozen optional ones, and every one this
 * host does not set is a policy the page never asked for. An EMPTY `fileSuffixFilters` is the
 * important case - it means "no filter", which is what a page whose input has no `accept` attribute
 * must get (§C0a "空→不限").
 */
export interface FileSelectOptions {
    /** 1 for a plain input, `MAX_MULTI_SELECT_NUMBER` for one with `multiple`. */
    maxSelectNumber: number;
    /** The picker's `fileSuffixFilters`; `[]` means every file is offered. */
    fileSuffixFilters: string[];
}

/**
 * The picker's options for one `onShowFileSelector` request.
 *
 * `acceptTypes` is the page's `accept` attribute as ArkWeb reports it (`FileSelectorParam
 * .getAcceptType()`): a list of MIME types (`image/*`, `application/pdf`) and bare extensions
 * (`.png`). `multiSelect` is whether that input carries `multiple`, which the platform reports as
 * `FileSelectorMode.FileOpenMultipleMode`.
 *
 * Three mappings, and they are the whole of this task's first DoD item:
 * empty -> no filter; `[".png"]` -> an image filter; `multiSelect` -> `maxSelectNumber`.
 */
export function fileSelectOptions(acceptTypes: string[], multiSelect: boolean): FileSelectOptions {
    return {
        maxSelectNumber: multiSelect === true ? MAX_MULTI_SELECT_NUMBER : SINGLE_SELECT_NUMBER,
        fileSuffixFilters: suffixFiltersFor(acceptTypes)
    };
}

/**
 * One row of the picker's suffix list, keyed by the tokens a page may put in `accept`.
 *
 * The picker's own format is `"<description>|<suffix>,<suffix>"` (SDK `@ohos.file.picker.d.ts`,
 * `DocumentSelectOptions.fileSuffixFilters`), and a description is optional. The description is kept
 * because the filter is a row a user taps: `.jpeg` alone says nothing to a person looking for photos.
 */
interface SuffixGroup {
    /** Every `accept` token that means this group, lower case. */
    tokens: string[];
    description: string;
    suffixes: string;
}

/**
 * The types this host can put in front of a picker, in no particular order.
 *
 * Deliberately a table rather than a rule ("strip the `image/` prefix"): the picker filters on the
 * file's SUFFIX, and a MIME type does not name one - `image/jpeg` is `.jpg` or `.jpeg`, and neither
 * is derivable. A type missing from this table is not a filter at all (see `suffixFiltersFor`).
 */
const SUFFIX_GROUPS: SuffixGroup[] = [
    {
        tokens: ['image/*'],
        description: 'Images',
        suffixes: '.png,.jpg,.jpeg,.webp,.heic,.heif,.gif,.bmp'
    },
    { tokens: ['image/png'], description: 'Images', suffixes: '.png' },
    { tokens: ['image/jpeg'], description: 'Images', suffixes: '.jpg,.jpeg' },
    { tokens: ['image/webp'], description: 'Images', suffixes: '.webp' },
    { tokens: ['image/gif'], description: 'Images', suffixes: '.gif' },
    { tokens: ['image/heic'], description: 'Images', suffixes: '.heic' },
    { tokens: ['image/heif'], description: 'Images', suffixes: '.heif' },
    { tokens: ['image/bmp'], description: 'Images', suffixes: '.bmp' },
    { tokens: ['application/pdf'], description: 'Documents', suffixes: '.pdf' },
    { tokens: ['application/zip', 'application/x-zip-compressed'], description: 'Archives', suffixes: '.zip' },
    { tokens: ['application/json'], description: 'Data', suffixes: '.json' },
    { tokens: ['text/plain'], description: 'Text', suffixes: '.txt' },
    { tokens: ['text/markdown'], description: 'Text', suffixes: '.md' },
    { tokens: ['text/html'], description: 'Web pages', suffixes: '.html,.htm' },
    { tokens: ['text/*'], description: 'Text', suffixes: '.txt,.md,.csv,.html,.htm,.json' }
];

/** The group whose `accept` token this is, or `null`. */
function groupForToken(token: string): SuffixGroup | null {
    for (const group of SUFFIX_GROUPS) {
        for (const known of group.tokens) {
            if (known === token) {
                return group;
            }
        }
    }
    return null;
}

/** The group that offers this bare extension (`.png`), or `null`. */
function groupForSuffix(token: string): SuffixGroup | null {
    for (const group of SUFFIX_GROUPS) {
        const parts: string[] = group.suffixes.split(',');
        for (const part of parts) {
            if (part === token) {
                return group;
            }
        }
    }
    return null;
}

/**
 * The picker's `fileSuffixFilters` for one page's `accept` list.
 *
 * Three rules, each one a decision the user can feel:
 *
 * - **Nothing mappable is no filter.** A page that names a type this table does not know, or names
 *   nothing at all, gets every file offered. The alternative - an empty picker - would look like
 *   "this app cannot open files", and the page still validates what it receives.
 * - **A wildcard accept is no filter too.** It is the same request as an empty list, spelled out.
 * - **One requested type is one row, in the page's order**, and the same suffix set asked for twice
 *   is one row: a picker showing "Images" twice is a bug the user has to look at.
 */
export function suffixFiltersFor(acceptTypes: string[]): string[] {
    const filters: string[] = [];
    if (acceptTypes === undefined || acceptTypes === null) {
        return filters;
    }
    for (const given of acceptTypes) {
        const token: string = typeof given === 'string' ? given.trim().toLowerCase() : '';
        if (token.length === 0 || token === '*/*') {
            continue;
        }
        const entry: string = entryFor(token);
        if (entry.length > 0 && filters.indexOf(entry) < 0) {
            filters.push(entry);
        }
    }
    return filters;
}

/** One picker filter entry for one `accept` token, or `''` when this host cannot map it. */
function entryFor(token: string): string {
    if (token.startsWith('.')) {
        // A bare extension is a whole request of its own: the page asked for that one suffix, so the
        // group it belongs to only lends its name.
        const group: SuffixGroup | null = groupForSuffix(token);
        return group === null ? '' : group.description + '|' + token;
    }
    const group: SuffixGroup | null = groupForToken(token);
    return group === null ? '' : group.description + '|' + group.suffixes;
}
/**
 * The list the page is answered with, from whatever the file picker handed back (§C0a).
 *
 * `DocumentViewPicker.select()` answers `Array<string>`, or nothing at all when the user closed it -
 * and a closed picker is a CANCEL, not a failure (§C0a: "取消 → 空列表"). The page's `<input
 * type="file">` is waiting for one answer and has no other channel, so this never throws and never
 * answers `null`: an empty list means "the user chose nothing", which is what the browser itself does.
 *
 * Blank and non-string entries are dropped rather than passed on. They cannot name a file, and a page
 * handed `''` would try to open one.
 */
export function pickedUriList(answer: string[]): string[] {
    const list: string[] = [];
    if (answer === undefined || answer === null) {
        return list;
    }
    for (const entry of answer) {
        if (typeof entry === 'string' && entry.trim().length > 0) {
            list.push(entry);
        }
    }
    return list;
}
/** How much of one untrusted string may reach a log line (web-network.md, host rule 11). */
export const LOG_TEXT_MAX: number = 200;

/**
 * Flattens untrusted text so it cannot forge a second log line.
 *
 * A message that arrives from the system picker is not ours, and this project reads its own DoD
 * evidence out of hilog by marker: one `\r\n` inside a message appends a line that looks real. Same
 * rule and same 200-character bound as `core/serve-plan.ts`'s `safeLogText` - a unit case runs both
 * over the same strings and fails if they ever disagree.
 */
export function logText(text: string): string {
    const raw: string = text === undefined || text === null ? '' : String(text);
    let out: string = '';
    const limit: number = raw.length < LOG_TEXT_MAX ? raw.length : LOG_TEXT_MAX;
    let i: number = 0;
    while (i < limit) {
        const code: number = raw.charCodeAt(i);
        out += (code < 0x20 || code === 0x7f) ? '?' : raw.charAt(i);
        i++;
    }
    return out;
}

/**
 * The one line a failed selection writes, before the page is answered with an empty list (§C0a).
 *
 * **Exactly one line, and it carries no URI and no file content**: this project's evidence is grepped
 * out of hilog, so the marker is part of the shape, and a picked file is the user's - its path is not
 * written down here. `stage` says which step failed (`event`, `context`, `picker`, `answer`), `code`
 * is the platform's own number, `msg` is the platform's sentence flattened by `logText`.
 */
export function pickerFailureLine(stage: string, code: number, detail: string): string {
    const where: string = logText(stage).length > 0 ? logText(stage) : 'unknown';
    const platformCode: number = typeof code === 'number' ? code : -1;
    return '[FILESEL-ERROR] stage=' + where + ' code=' + platformCode + ' msg=' + logText(detail);
}