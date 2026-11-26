import { webview } from '@kit.ArkWeb';
import { common } from '@kit.AbilityKit';
import { fileIo } from '@kit.CoreFileKit';
import { BusinessError } from '@kit.BasicServicesKit';

import { safeLogText } from '../core/serve-plan';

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
 * Where the file goes is `filesDir/backup/`, inside the app's own sandbox. A public folder would need
 * a permission or a system picker; this needs neither, and `hdc file recv` reads it on a debug build,
 * which is what makes the backup checkable at all.
 *
 * What it is called comes from the response: the service worker answers `/local-backup-download` with
 * `Content-Disposition: attachment; filename="…"`, and the engine parses that into the item's
 * suggested file name (`WebDownloadItem` exposes no raw header). A name is sanitised before it becomes
 * a path, because a suggestion is page-influenced text: quotes, backslashes, line breaks and slashes
 * all become `-`, and an empty or unusable result falls back to a timestamped name.
 *
 * `WebDownloadItem.start()` must be called from `onBeforeDownload` — the SDK says a download whose
 * `start` never runs stays PENDING in a temporary directory — so the path is decided there, not when
 * the delegate is built.
 *
 * The outcome is one named log line plus one delivery to the page through
 * `window.__triliumHostDeliver`, the point T-09 and T-12 already share. Until a page-side listener
 * exists for the `download-` kind, that delivery lands as a single `[HOSTDELIVER] unknown id …` line
 * in the page's console; it is the honest signal, and it is why the log line is the primary record.
 */
export class DownloadDelegate {

    private static shared: DownloadDelegate | null = null;

    private controller: webview.WebviewController | null = null;

    /** `<filesDir>/backup`, created when the controller attaches. */
    private backupDir: string = '';

    /** Downloads already reported to the page, by guid, so one download answers once. */
    private reported: Set<string> = new Set<string>();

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
        this.backupDir = context.filesDir + '/backup';
        this.ensureBackupDir();

        const delegate: webview.WebDownloadDelegate = new webview.WebDownloadDelegate();

        // The one place `start()` may be called. The path is decided here because a download that
        // never reaches `start` is dropped into a temporary directory instead of the target file.
        delegate.onBeforeDownload((item: webview.WebDownloadItem): void => {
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
     * header, plus `/` and `\` so a suggestion cannot name a directory outside `backup/`. A name that
     * is nothing but dots names a directory rather than a file, so it is refused too.
     */
    private static safeFileName(raw: string): string {
        const flattened: string = raw.replace(/["\\\r\n/]/g, '-').trim();
        if (flattened.length === 0 || flattened === '.' || flattened === '..' || flattened === '-') {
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
        const guid: string = item.getGuid();
        if (this.reported.has(guid)) {
            return;
        }
        this.reported.add(guid);

        const path: string = item.getFullPath();
        const name: string = DownloadDelegate.baseName(path);
        let bytes: number = item.getReceivedBytes();
        try {
            bytes = fileIo.statSync(path).size;
        } catch (err) {
            const failure = err as BusinessError;
            console.error('[DOWNLOAD] stat failed name=' + safeLogText(name) +
                ' code=' + failure.code + ' msg=' + safeLogText(failure.message));
        }

        console.info('[DOWNLOAD] done name=' + safeLogText(name) + ' bytes=' + bytes);
        await this.deliver('done', path, bytes, 0, DownloadDelegate.safeFileName(item.getSuggestedFileName()));
    }

    /** One line, then one answer: what stopped it, by the platform's own codes. */
    private async reportFailed(item: webview.WebDownloadItem): Promise<void> {
        const guid: string = item.getGuid();
        if (this.reported.has(guid)) {
            return;
        }
        this.reported.add(guid);

        const code: number = item.getLastErrorCode();
        const name: string = DownloadDelegate.safeFileName(item.getSuggestedFileName());
        console.error('[DOWNLOAD] failed code=' + code + ' name=' + safeLogText(name));
        await this.deliver('failed', item.getFullPath(), item.getReceivedBytes(), code, name);
    }

    /**
     * Tells the page, once, through the point T-09's HTTP channel and T-12's kit channel share.
     *
     * A single injected call, with both the id and the payload passed through `JSON.stringify` so no
     * response-derived text can break the script. A page that has no delivery point is a log line and
     * nothing more — the same rule the page-side `deliver()` already follows for ids nobody claims.
     */
    private async deliver(status: string, path: string, bytes: number, code: number, name: string): Promise<void> {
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
            ',"name":' + JSON.stringify(name) + '}';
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
