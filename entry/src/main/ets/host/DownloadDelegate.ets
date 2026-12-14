import { webview } from '@kit.ArkWeb';
import { common } from '@kit.AbilityKit';
import { fileIo, picker } from '@kit.CoreFileKit';
import { BusinessError } from '@kit.BasicServicesKit';

import { safeLogText } from '../core/serve-plan';

/** How long an armed export waits for its download to start - §C6 "下载失败、或 60 秒内没有开始". */
const ARM_START_TIMEOUT_MS: number = 60000;

/**
 * What one armed export ended as, in the platform's terms.
 *
 * A plain answer rather than a throw: the caller (`ExportPdf.ets`) turns it into the contract's
 * `{"error":"E_…: …"}`, and a failure it can read is one it can also name.
 */
export interface DownloadOutcome {
    /** Whether the file landed. */
    ok: boolean;
    /** The platform's code for a failure; `0` when it worked. */
    code: number;
    /** The bytes the file holds; `0` when it never landed. */
    bytes: number;
    /** One sentence for the refusal's detail, never a path. */
    detail: string;
}

/**
 * One armed export: where the next download must land, and how it is answered.
 *
 * `settled` is what keeps one download from being answered twice - the arm timer and the finish
 * callback can both reach the same object, and the contract's "each method answers once" is a rule
 * about the promise as much as about the bridge.
 */
interface ArmedExport {
    /** The `cacheDir` path `start()` is given. */
    path: string;
    /** The guid of the download that claimed this arm; `''` until one does. */
    guid: string;
    /** Whether `arm()`'s promise has already been settled. */
    settled: boolean;
    /** Settles that promise; called once. */
    settle: (outcome: DownloadOutcome) => void;
    /** The "no download has started yet" timer, or `-1` once it has been cleared. */
    timer: number;
}

/**
 * The host's download handler (task T-26).
 *
 * Before this file existed, a backup was streamed by the service worker and then thrown away: the
 * Web component starts the download, finds no handler registered, and cancels it —
 * `download_handler_for_browser_context not set` / `find download_handler_per_context failed, cancel download.`
 * The page meanwhile had already reported success, because all it can see is the worker finishing the
 * stream. So the sink is this file's whole subject: the page keeps producing bytes, and this writes
 * them to the device.
 *
 * Where the file goes has two stages (task T-01, job `backup-save-location`): the downloaded bytes
 * first land in `filesDir/backup/`, inside the app's own sandbox, because `start()` needs a file path
 * and must be called synchronously in `onBeforeDownload`. Once the download finishes, the user picks a
 * public destination through the system save picker (`DocumentViewPicker.save`) and the landed bytes
 * are copied to that URI. Success is delivered only after the copy completes with the expected byte
 * count (`done`); a cancelled picker removes the temporary sandbox copy and delivers `cancelled`; a
 * picker, write or integrity failure removes the temporary copy and any partial target, then delivers
 * `failed` with a named detail.
 *
 * What it is called comes from the response: the service worker answers `/local-backup-download` with
 * `Content-Disposition: attachment; filename="…"`, and the engine parses that into the item's
 * suggested file name (`WebDownloadItem` exposes no raw header). A name is sanitised before it becomes
 * a path, because a suggestion is page-influenced text: quotes, backslashes, line breaks, slashes,
 * control characters and bidi controls all become `-`, and a name that is empty, starts with `.`, or is
 * otherwise unusable falls back to a timestamped name.
 *
 * `WebDownloadItem.start()` must be called from `onBeforeDownload` — the SDK says a download whose
 * `start` never runs stays PENDING in a temporary directory — so the path is decided there, not when
 * the delegate is built.
 *
 * The outcome is one named log line plus one delivery to the page through
 * `window.__triliumHostDeliver`, the point T-09 and T-12 already share. Until a page-side listener
 * exists for the `download-` kind, that delivery lands as a single `[HOSTDELIVER] unknown id …` line
 * in the page's console; it is the honest signal, and it is why the log line is the primary record.
 *
 * **A second use of the same sink (task T-03): an export, not a backup.** A PDF note's 保存 copies the
 * note's own file out to a place the user picks, and the bytes reach the device the same way a backup
 * does - as a `WebDownloadItem` the engine hands to this delegate. What differs is only where the file
 * goes: `arm(path)` names a `cacheDir` file, the next download lands there instead of in `backup/`, and
 * its finish answers a promise instead of delivering a `download-` payload (the kit channel carries the
 * export's one answer). Everything the backup path does is what it was: `arm` is the ONE new entry, and
 * a download that arrives while nothing is armed takes the same route, the same name rule and the same
 * payload it took before.
 */
export class DownloadDelegate {

    private static shared: DownloadDelegate | null = null;

    private controller: webview.WebviewController | null = null;

    /** The ability context the save picker needs; set when the controller attaches. */
    private uiContext: common.UIAbilityContext | null = null;

    /** `<filesDir>/backup`, created when the controller attaches. */
    private backupDir: string = '';

    /** Downloads already reported to the page, by guid, so one download answers once. */
    private reported: Set<string> = new Set<string>();

    /**
     * The export waiting for its download, or `null` when no export is in flight (task T-03).
     *
     * The object outlives its own answer on purpose: a download that has already been `start()`ed can
     * still finish after the arm timer fired, and that finish has to be recognised as the export's -
     * not delivered to the page as a backup nobody took.
     */
    private armed: ArmedExport | null = null;

    static instance(): DownloadDelegate {
        if (DownloadDelegate.shared === null) {
            DownloadDelegate.shared = new DownloadDelegate();
        }
        return DownloadDelegate.shared;
    }

    /**
     * Attaches to the page and registers the delegate.
     *
     * Called from `onControllerAttached`: `setDownloadDelegate` throws 17100001 (Init error) before
     * the controller is associated with a `Web` component, so this cannot run any earlier.
     */
    attach(controller: webview.WebviewController, context: common.UIAbilityContext): void {
        this.controller = controller;
        this.uiContext = context;
        this.backupDir = context.filesDir + '/backup';
        this.ensureBackupDir();

        const delegate: webview.WebDownloadDelegate = new webview.WebDownloadDelegate();

        // The one place `start()` may be called. The path is decided here because a download that
        // never reaches `start` is dropped into a temporary directory instead of the target file.
        delegate.onBeforeDownload((item: webview.WebDownloadItem): void => {
            // An export's download (task T-03): `arm()` already named the path, and this is the only
            // place that may hand it to `start()`. Nothing about the backup path below changes.
            const armed: ArmedExport | null = this.armedFor(item);
            if (armed !== null) {
                // The NAME, for the same reason the backup branch below logs one (task T-28): a full
                // path in hilog says where this app's sandbox is on the device.
                const exported: string = DownloadDelegate.baseName(armed.path);
                console.info('[DOWNLOAD] export start name=' + safeLogText(exported));
                item.start(armed.path);
                return;
            }
            const name: string = this.nameFor(item);
            const path: string = this.uniquePath(name);
            // The NAME, never the absolute path: `filesDir` is `/data/storage/el2/base/haps/…`, which
            // tells a log reader more about the device than a download needs to (task T-28). The path
            // still reaches the page in the payload below, where it is the app's own document.
            console.info('[DOWNLOAD] start name=' + safeLogText(DownloadDelegate.baseName(path)));
            item.start(path);
        });

        delegate.onDownloadFinish((item: webview.WebDownloadItem): void => {
            this.reportFinished(item);
        });

        delegate.onDownloadFailed((item: webview.WebDownloadItem): void => {
            this.reportFailed(item);
        });

        controller.setDownloadDelegate(delegate);
        // No directory in this line (task T-28): an absolute `filesDir` in hilog says where the app's
        // sandbox is on this device, which no reader of a download log needs.
        console.info('[DOWNLOAD] delegate attached');
    }

    /**
     * Arms the next download: it lands at `path`, and its outcome settles this promise (task T-03).
     *
     * This is the whole of what the export needs from the sink, and it is the only new entry on this
     * class. The path is `ExportPdf.ets`'s decision - a `cacheDir` file, because `start()` wants a file
     * PATH while the picker answers a content URI, and because §C6 allows exactly one temporary file
     * for the `"attachment"` source (ADR 0002's "no temporary file" binds `"document"` only).
     *
     * **The timer measures one thing: the wait for the download to START.** §C6: "下载失败、或 60 秒内
     * 没有开始 → E_INTERNAL". Once `onBeforeDownload` has claimed the arm, the engine owns the transfer
     * and the only honest signals left are `onDownloadFinish` and `onDownloadFailed` - a second timer
     * there would delete a file under a download that is still writing it.
     *
     * An arm that is replaced settles its predecessor as a failure: two exports at once cannot happen
     * (the router answers `E_BUSY`), so this is the shape a bug takes, and a promise nobody settles
     * would hold the page's answer for ever.
     */
    arm(path: string): Promise<DownloadOutcome> {
        const previous: ArmedExport | null = this.armed;
        if (previous !== null && !previous.settled) {
            this.settleArmed(previous, {
                ok: false,
                code: -1,
                bytes: 0,
                detail: 'a second export replaced this one before its download started'
            });
        }
        return new Promise<DownloadOutcome>((resolve: (outcome: DownloadOutcome) => void): void => {
            const armed: ArmedExport = { path: path, guid: '', settled: false, settle: resolve, timer: -1 };
            this.armed = armed;
            armed.timer = setTimeout(() => {
                this.settleArmed(armed, {
                    ok: false,
                    code: -1,
                    bytes: 0,
                    detail: 'no download started within ' + (ARM_START_TIMEOUT_MS / 1000) + ' seconds'
                });
            }, ARM_START_TIMEOUT_MS);
            console.info('[DOWNLOAD] export armed name=' + safeLogText(DownloadDelegate.baseName(path)));
        });
    }

    /**
     * Claims the next download for the armed export, or answers `null` when this one is a backup.
     *
     * Claiming happens once per arm: the guid it records is what tells `reportFinished` and
     * `reportFailed` that this download is the export's, so its size answers a promise instead of
     * becoming a `download-done` payload.
     */
    private armedFor(item: webview.WebDownloadItem): ArmedExport | null {
        const armed: ArmedExport | null = this.armed;
        if (armed === null || armed.settled || armed.guid.length > 0) {
            return null;
        }
        armed.guid = item.getGuid();
        DownloadDelegate.clearTimer(armed);
        return armed;
    }

    /** Whether this finished (or failed) download is the armed export's own. */
    private isArmedItem(item: webview.WebDownloadItem): ArmedExport | null {
        const armed: ArmedExport | null = this.armed;
        if (armed === null || armed.guid.length === 0 || armed.guid !== item.getGuid()) {
            return null;
        }
        return armed;
    }

    /** Stops the arm timer; `-1` means it is already stopped. */
    private static clearTimer(armed: ArmedExport): void {
        if (armed.timer >= 0) {
            clearTimeout(armed.timer);
            armed.timer = -1;
        }
    }

    /**
     * Answers the export, once.
     *
     * Two things can reach this (the arm timer and the download's own finish), and only the first may
     * settle the promise: a second answer is the same failure the contract refuses on the bridge, one
     * layer down.
     */
    private settleArmed(armed: ArmedExport, outcome: DownloadOutcome): void {
        if (armed.settled) {
            return;
        }
        armed.settled = true;
        DownloadDelegate.clearTimer(armed);
        console.info('[DOWNLOAD] export done ok=' + outcome.ok + ' bytes=' + outcome.bytes +
            ' code=' + outcome.code);
        armed.settle(outcome);
    }

    /** The bytes that really landed: the file's own size, or what the engine reported. */
    private static fileSizeOf(path: string, reported: number): number {
        try {
            return fileIo.statSync(path).size;
        } catch (error) {
            return reported;
        }
    }

    /** The directory `start()` writes into; `start` cannot create it. */
    private ensureBackupDir(): void {
        try {
            fileIo.accessSync(this.backupDir);
        } catch (err) {
            try {
                fileIo.mkdirSync(this.backupDir);
            } catch (mkdirError) {
                const failure = mkdirError as BusinessError;
                console.error('[DOWNLOAD] backup dir failed code=' + failure.code +
                    ' msg=' + safeLogText(failure.message));
            }
        }
    }

    /**
     * The path to write, with a free name.
     *
     * A name that is already there gets ` (2)`, ` (3)`, … before its extension: the shape a desktop file
     * manager uses, and the shape a user can recognise. Before this, two backups taken the same day
     * carried the same `Content-Disposition` name and the second replaced the first silently - the
     * user was left with one backup believing there were two (task T-28).
     *
     * The question "is this name taken" is asked of the filesystem, not of this process's own history:
     * an earlier run of the app left files that are just as real.
     */
    private uniquePath(name: string): string {
        const direct: string = this.backupDir + '/' + name;
        if (!DownloadDelegate.taken(direct)) {
            return direct;
        }
        const dot: number = name.lastIndexOf('.');
        const stem: string = dot > 0 ? name.substring(0, dot) : name;
        const extension: string = dot > 0 ? name.substring(dot) : '';
        for (let index = 2; index < 1000; index++) {
            const candidate: string = this.backupDir + '/' + stem + ' (' + index + ')' + extension;
            if (!DownloadDelegate.taken(candidate)) {
                return candidate;
            }
        }
        // A thousand files with one name is not a download any more; the timestamp keeps the write
        // from replacing something rather than giving up.
        return this.backupDir + '/' + stem + ' (' + Date.now() + ')' + extension;
    }

    /**
     * Whether a path already exists.
     *
     * `statSync`, not `accessSync`: measured on the device (`[DOWNLOAD] start name=… (1794941163427)…`),
     * `fileIo.accessSync` answered without throwing for a path that was not there, so every candidate
     * looked taken and the name fell through to the timestamp. `statSync` is the call that really
     * throws for a missing file - `reportFinished` below relies on the same behaviour for the size.
     */
    private static taken(path: string): boolean {
        try {
            fileIo.statSync(path);
            return true;
        } catch (err) {
            return false;
        }
    }

    /** The last segment of a path: what a log line says instead of the absolute location. */
    private static baseName(path: string): string {
        const cut: number = path.lastIndexOf('/');
        return cut < 0 ? path : path.substring(cut + 1);
    }

    /** The file name the response asked for, made safe for a path, or a timestamped default. */
    private nameFor(item: webview.WebDownloadItem): string {
        const suggested: string = DownloadDelegate.safeFileName(item.getSuggestedFileName());
        if (suggested.length > 0) {
            return suggested;
        }
        return DownloadDelegate.defaultFileName(new Date());
    }

    /**
     * A suggestion turned into a file name.
     *
     * The characters removed are the ones `apps/standalone/src/sw.ts` already removes from the same
     * header, plus `/`, `\`, control characters (`< 0x20` and `0x7f`) and Unicode bidi controls
     * (U+202A-U+202E, U+2066-U+2069) so a suggestion cannot hide a path traversal or spoof its display
     * name. A name that is empty, nothing but dashes, or starts with `.` (which also covers `.` and
     * `..`) is refused and falls back to the timestamped default.
     */
    private static safeFileName(raw: string): string {
        const flattened: string = raw.replace(/["\\\r\n/\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g, '-').trim();
        if (flattened.length === 0 || flattened === '-' || flattened.startsWith('.')) {
            return '';
        }
        return flattened.slice(0, 120);
    }

    /** `Trilium data (2026-11-18 01-26-14).tnbackup`, the shape upstream pre-fills its name field with. */
    private static defaultFileName(at: Date): string {
        const pad: (value: number) => string = (value: number): string => {
            return value < 10 ? '0' + value : String(value);
        };
        const stamp: string = at.getFullYear() + '-' + pad(at.getMonth() + 1) + '-' + pad(at.getDate()) +
            ' ' + pad(at.getHours()) + '-' + pad(at.getMinutes()) + '-' + pad(at.getSeconds());
        return 'Trilium data (' + stamp + ').tnbackup';
    }

    /** One line, then one answer: a finished download's size is read off the file that landed. */
    private async reportFinished(item: webview.WebDownloadItem): Promise<void> {
        // An export's download (task T-03): its size settles the promise `arm()` answered, and nothing
        // is delivered to the page - the kit channel carries the export's one answer, and a second
        // `download-done` payload would announce a backup the user never took.
        const armed: ArmedExport | null = this.isArmedItem(item);
        if (armed !== null) {
            this.settleArmed(armed, {
                ok: true,
                code: 0,
                bytes: DownloadDelegate.fileSizeOf(armed.path, item.getReceivedBytes()),
                detail: ''
            });
            return;
        }

        const guid: string = item.getGuid();
        if (this.reported.has(guid)) {
            return;
        }
        this.reported.add(guid);

        const path: string = item.getFullPath();
        const name: string = DownloadDelegate.baseName(path);
        const suggested: string = DownloadDelegate.safeFileName(item.getSuggestedFileName());
        const displayName: string = suggested.length > 0 ? suggested : name;
        let bytes: number = item.getReceivedBytes();
        try {
            bytes = fileIo.statSync(path).size;
        } catch (err) {
            const failure = err as BusinessError;
            console.error('[DOWNLOAD] stat failed name=' + safeLogText(name) +
                ' code=' + failure.code + ' msg=' + safeLogText(failure.message));
        }

        console.info('[DOWNLOAD] done name=' + safeLogText(name) + ' bytes=' + bytes);
        await this.saveToDestination(path, displayName, bytes);
    }

    /**
     * Lets the user pick where the finished backup goes, copies the bytes there, and only then
     * reports success. Cancelling leaves no public file and answers `cancelled`; a picker or write
     * failure answers `failed` with the platform's code and a named detail.
     */
    private async saveToDestination(source: string, name: string, bytes: number): Promise<void> {
        const context: common.UIAbilityContext | null = this.uiContext;
        if (context === null) {
            console.error('[DOWNLOAD] save no-context name=' + safeLogText(name));
            this.removeTemp(source);
            await this.deliver('failed', source, bytes, -1, name, '无法打开保存选择器：没有界面上下文');
            return;
        }

        let picked: string[] = [];
        try {
            const options: picker.DocumentSaveOptions = new picker.DocumentSaveOptions();
            options.newFileNames = [name];
            const dialog: picker.DocumentViewPicker = new picker.DocumentViewPicker(context);
            picked = await dialog.save(options);
        } catch (error) {
            const failure = error as BusinessError;
            const code: number = DownloadDelegate.errorCodeOf(failure);
            console.error('[DOWNLOAD] save picker failed code=' + code + ' name=' + safeLogText(name));
            this.removeTemp(source);
            await this.deliver('failed', source, bytes, code, name,
                '无法打开保存选择器（错误码 ' + code + '）');
            return;
        }

        const target: string = picked !== undefined && picked !== null && picked.length > 0 ? picked[0] : '';
        if (target.length === 0) {
            console.info('[DOWNLOAD] save cancelled name=' + safeLogText(name));
            this.removeTemp(source);
            await this.deliver('cancelled', '', 0, 0, name, '');
            return;
        }

        let written: number = 0;
        try {
            written = DownloadDelegate.copyToUri(source, target);
        } catch (error) {
            const failure = error as BusinessError;
            const code: number = DownloadDelegate.errorCodeOf(failure);
            console.error('[DOWNLOAD] save write failed code=' + code + ' name=' + safeLogText(name));
            this.removeTarget(target);
            this.removeTemp(source);
            await this.deliver('failed', source, bytes, code, name,
                '写入所选位置失败（错误码 ' + code + '）');
            return;
        }

        if (written !== bytes) {
            console.error('[DOWNLOAD] save incomplete name=' + safeLogText(name) +
                ' bytes=' + written + ' expected=' + bytes);
            this.removeTarget(target);
            this.removeTemp(source);
            await this.deliver('failed', target, written, -1, name,
                '写入所选位置不完整（写入 ' + written + ' 字节，应为 ' + bytes + ' 字节）');
            return;
        }

        console.info('[DOWNLOAD] saved name=' + safeLogText(name) + ' bytes=' + written);
        this.removeTemp(source);
        await this.deliver('done', target, written, 0, name, '');
    }

    /** Copies the landed bytes into the URI the user chose and returns the size that really landed. */
    private static copyToUri(source: string, target: string): number {
        let input: fileIo.File | null = null;
        let output: fileIo.File | null = null;
        try {
            input = fileIo.openSync(source, fileIo.OpenMode.READ_ONLY);
            output = fileIo.openSync(target,
                fileIo.OpenMode.WRITE_ONLY | fileIo.OpenMode.CREATE | fileIo.OpenMode.TRUNC);
            const buffer: ArrayBuffer = new ArrayBuffer(65536);
            let read: number = 1;
            while (read > 0) {
                read = fileIo.readSync(input.fd, buffer);
                if (read <= 0) {
                    break;
                }
                let written: number = 0;
                while (written < read) {
                    const chunk: ArrayBuffer = buffer.slice(written, read);
                    const step: number = fileIo.writeSync(output.fd, chunk);
                    if (step <= 0) {
                        throw new Error('write returned no bytes');
                    }
                    written += step;
                }
            }
            return fileIo.statSync(output.fd).size;
        } finally {
            if (input !== null) {
                try {
                    fileIo.closeSync(input);
                } catch (ignored) {
                }
            }
            if (output !== null) {
                try {
                    fileIo.closeSync(output);
                } catch (ignored) {
                }
            }
        }
    }

    /** Removes the sandbox copy once it is no longer needed; a failure here is only a log line. */
    private removeTemp(path: string): void {
        if (path === undefined || path === null || path.length === 0) {
            return;
        }
        try {
            fileIo.unlinkSync(path);
        } catch (error) {
            const failure = error as BusinessError;
            console.error('[DOWNLOAD] cleanup failed name=' + safeLogText(DownloadDelegate.baseName(path)) +
                ' code=' + DownloadDelegate.errorCodeOf(failure));
        }
    }

    /** Best-effort removal of a partial file left at the user's chosen URI; logs only the code. */
    private removeTarget(target: string): void {
        if (target === undefined || target === null || target.length === 0) {
            return;
        }
        try {
            fileIo.unlinkSync(target);
        } catch (error) {
            const failure = error as BusinessError;
            console.error('[DOWNLOAD] target cleanup failed code=' + DownloadDelegate.errorCodeOf(failure));
        }
    }

    /** The platform's code, or `-1` when the failure carried none. */
    private static errorCodeOf(failure: BusinessError): number {
        return failure !== undefined && failure !== null && typeof failure.code === 'number' ? failure.code : -1;
    }

    /** One line, then one answer: what stopped it, by the platform's own codes. */
    private async reportFailed(item: webview.WebDownloadItem): Promise<void> {
        // An export's download (task T-03): the platform's code is the detail §C6 asks for, and the
        // answer is the promise - not a `download-failed` payload.
        const armed: ArmedExport | null = this.isArmedItem(item);
        if (armed !== null) {
            const exportCode: number = item.getLastErrorCode();
            this.settleArmed(armed, {
                ok: false,
                code: exportCode,
                bytes: item.getReceivedBytes(),
                detail: 'the note file could not be downloaded (code ' + exportCode + ')'
            });
            return;
        }

        const guid: string = item.getGuid();
        if (this.reported.has(guid)) {
            return;
        }
        this.reported.add(guid);

        const code: number = item.getLastErrorCode();
        const name: string = DownloadDelegate.safeFileName(item.getSuggestedFileName());
        console.error('[DOWNLOAD] failed code=' + code + ' name=' + safeLogText(name));
        this.removeTemp(item.getFullPath());
        await this.deliver('failed', item.getFullPath(), item.getReceivedBytes(), code, name, '');
    }

    /**
     * Tells the page, once, through the point T-09's HTTP channel and T-12's kit channel share.
     *
     * A single injected call, with both the id and the payload passed through `JSON.stringify` so no
     * response-derived text can break the script. A page that has no delivery point is a log line and
     * nothing more — the same rule the page-side `deliver()` already follows for ids nobody claims.
     */
    private async deliver(status: string, path: string, bytes: number, code: number, name: string,
        detail: string): Promise<void> {
        const controller: webview.WebviewController | null = this.controller;
        if (controller === null) {
            console.error('[DOWNLOAD] delivered no-controller status=' + status);
            return;
        }

        const id: string = 'download-' + Date.now().toString(36) + '-' + Math.floor(Math.random() * 1e6).toString(36);
        const payload: string = '{"status":' + JSON.stringify(status) +
            ',"path":' + JSON.stringify(path) +
            ',"bytes":' + bytes +
            ',"code":' + code +
            ',"name":' + JSON.stringify(name) +
            ',"detail":' + JSON.stringify(detail) + '}';
        const script: string = 'if (typeof window.__triliumHostDeliver === \'function\') {' +
            ' window.__triliumHostDeliver(' + JSON.stringify(id) + ', ' + JSON.stringify(payload) + '); }';

        try {
            await controller.runJavaScriptExt(script);
            console.info('[DOWNLOAD] delivered id=' + safeLogText(id) + ' status=' + status);
        } catch (err) {
            const failure = err as BusinessError;
            console.error('[DOWNLOAD] delivered failed id=' + safeLogText(id) +
                ' code=' + failure.code + ' msg=' + safeLogText(failure.message));
        }
    }
}
