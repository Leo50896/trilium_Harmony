import { webview, WebNetErrorList } from '@kit.ArkWeb';
import { common } from '@kit.AbilityKit';
import { BusinessError } from '@kit.BasicServicesKit';
import { process, util } from '@kit.ArkTS';

import { AssetResolution, classifyRequest, resolveAsset } from '../core/asset-map';

/**
 * **已否决（T-19/T-20 实测），保留作对照：路线 A** —— 产品用的是回环路线
 * （`serve-plan.ts` + `AssetHttpServer`）。本文件仍是 C1 映射表在 scheme 路线上的实现，
 * T-01 的段 1a/1b 探针仍需要它。
 *
 * The one handler on the `trilium` scheme (boundary contract
 * docs/design/api/web-host.md, call C1 - cited by rule name, never by version).
 *
 * `isSecure` is flipped by hand for the comparison run the contract demands
 * (§Style, row 8 of the judgement table): rebuild once with `true`, capture
 * `[PROBE:1b]`, flip to `false`, rebuild, capture again, and keep both lines in
 * docs/evidence/M1/capability-matrix.md. It cannot be changed at runtime because
 * `customizeSchemes` is process-wide and must run before the first Web component.
 */
const SCHEME_IS_SECURE: boolean = true;

const SCHEME_NAME: string = 'trilium';
const MAX_BODY_CHUNK: number = 1024 * 1024;

/** One queued answer; the handler never answers two requests at once. */
class PendingRequest {
    url: string;
    method: string;
    resourceHandler: webview.WebResourceHandler;

    constructor(url: string, method: string, resourceHandler: webview.WebResourceHandler) {
        this.url = url;
        this.method = method;
        this.resourceHandler = resourceHandler;
    }
}

export class SchemeServer {
    private context: common.UIAbilityContext;
    private handler: webview.WebSchemeHandler = new webview.WebSchemeHandler();
    private serviceWorkerHandler: webview.WebSchemeHandler = new webview.WebSchemeHandler();
    private chain: Promise<void> = Promise.resolve();

    constructor(context: common.UIAbilityContext) {
        this.context = context;
    }

    static isSecure(): boolean {
        return SCHEME_IS_SECURE;
    }

    /**
     * `setWebSchemeHandler` is an instance method: the controller must already be
     * bound to a Web component, otherwise it throws 17100001.
     */
    install(controller: webview.WebviewController): void {
        this.handler.onRequestStart((request: webview.WebSchemeHandlerRequest,
                                      resourceHandler: webview.WebResourceHandler): boolean => {
            const url: string = request.getRequestUrl();
            const method: string = request.getRequestMethod();
            // Contract §Threading: before the thread question is settled the
            // callback does pure in-memory work only - read the URL, decide,
            // return. No I/O, no rawfile read, no runJavaScript.
            if (!url.startsWith('trilium://')) {
                return false;
            }
            // API 26 on this machine has no process.getTid()/isMainThread(), so the
            // thread is recorded as pid + uptime + timestamp; the contract's real
            // question (may I do I/O inside this callback?) is answered by doing none.
            console.info('[SCHEME] start pid=' + process.pid + ' uptime=' + process.uptime() +
                ' ts=' + Date.now() + ' method=' + method + ' url=' + url);
            this.enqueue(new PendingRequest(url, method, resourceHandler));
            return true;
        });
        this.serviceWorkerHandler.onRequestStart((request: webview.WebSchemeHandlerRequest,
                                                  resourceHandler: webview.WebResourceHandler): boolean => {
            const url: string = request.getRequestUrl();
            if (!url.startsWith('trilium://')) {
                return false;
            }
            console.info('[SCHEME-SW] start method=' + request.getRequestMethod() + ' url=' + url);
            this.enqueue(new PendingRequest(url, request.getRequestMethod(), resourceHandler));
            return true;
        });
        try {
            controller.setWebSchemeHandler(SCHEME_NAME, this.handler);
            webview.WebviewController.setServiceWorkerWebSchemeHandler(SCHEME_NAME, this.serviceWorkerHandler);
            console.info('[SCHEME] handler registered for scheme=' + SCHEME_NAME);
        } catch (error) {
            const err = error as BusinessError;
            console.error('[SCHEME-ERROR] register code=' + err.code + ' msg=' + err.message);
        }
    }

    /** One serial queue per handler: two requests on it never run at once. */
    private enqueue(pending: PendingRequest): void {
        this.chain = this.chain.then((): Promise<void> => {
            this.respond(pending);
            return Promise.resolve();
        }).catch((error: Object) => {
            const err = error as BusinessError;
            console.error('[SCHEME-ERROR] queue code=' + err.code + ' msg=' + err.message);
        });
    }

    private respond(pending: PendingRequest): void {
        const url: string = pending.url;
        const method: string = pending.method;
        try {
            const pathname: string = pathOf(url);
            if (classifyRequest(pathname, method) === 'b2') {
                // The local API channel is boundary B2 (web-network.md) and is built
                // by T-04. M1 answers it as not found and says so, instead of quietly
                // serving it from the static tree.
                console.info('[SCHEME] b2 path is not served in M1: ' + pathname);
                this.sendText(pending.resourceHandler, 404, 'text/plain; charset=utf-8', 'not found: ' + pathname);
                return;
            }
            const bytesCache: Map<string, Uint8Array> = new Map<string, Uint8Array>();
            const exists = (rawfilePath: string): boolean => {
                try {
                    const bytes: Uint8Array = this.context.resourceManager.getRawFileContentSync(rawfilePath);
                    bytesCache.set(rawfilePath, bytes);
                    return true;
                } catch (error) {
                    return false;
                }
            };
            const resolution: AssetResolution = resolveAsset(pathname, method, exists);
            if (resolution.status !== 200) {
                this.sendText(pending.resourceHandler, resolution.status, resolution.mimeType, resolution.body);
                return;
            }
            const bytes: Uint8Array | undefined = bytesCache.get(resolution.rawfilePath);
            if (bytes === undefined) {
                this.sendText(pending.resourceHandler, 404, 'text/plain; charset=utf-8',
                    'not found: ' + pathname);
                return;
            }
            this.sendBytes(pending.resourceHandler, method, resolution, bytes);
        } catch (error) {
            const err = error as BusinessError;
            console.error('[PROBE-ERROR] scheme stage=respond code=' + err.code + ' msg=' + err.message +
                ' url=' + url);
            this.fail(pending.resourceHandler);
        }
    }

    private sendBytes(resourceHandler: webview.WebResourceHandler, method: string, resolution: AssetResolution,
                      bytes: Uint8Array): void {
        const response: webview.WebSchemeHandlerResponse = new webview.WebSchemeHandlerResponse();
        response.setStatus(resolution.status);
        response.setMimeType(resolution.mimeType);
        response.setHeaderByName('Content-Type', resolution.mimeType, true);
        response.setHeaderByName('Cache-Control', resolution.cacheControl, true);
        resourceHandler.didReceiveResponse(response);
        if (method.toUpperCase() === 'HEAD') {
            resourceHandler.didFinish();
            return;
        }
        let offset: number = 0;
        while (offset < bytes.length) {
            const length: number = Math.min(MAX_BODY_CHUNK, bytes.length - offset);
            // Exactly `length` bytes: subarray().buffer would hand out the whole
            // underlying buffer and break the 1 MB rule (contract §Rules 4 and 5).
            const chunk: ArrayBuffer = new ArrayBuffer(length);
            const view: Uint8Array = new Uint8Array(chunk);
            let index: number = 0;
            while (index < length) {
                view[index] = bytes[bytes.byteOffset + offset + index];
                index++;
            }
            resourceHandler.didReceiveResponseBody(chunk);
            offset += length;
        }
        resourceHandler.didFinish();
    }

    private sendText(resourceHandler: webview.WebResourceHandler, status: number, mimeType: string,
                     body: string): void {
        const response: webview.WebSchemeHandlerResponse = new webview.WebSchemeHandlerResponse();
        response.setStatus(status);
        response.setMimeType(mimeType);
        response.setHeaderByName('Content-Type', mimeType, true);
        response.setHeaderByName('Cache-Control', 'no-cache', true);
        resourceHandler.didReceiveResponse(response);
        const bytes: Uint8Array = new util.TextEncoder().encodeInto(body);
        if (bytes.length > 0) {
            resourceHandler.didReceiveResponseBody(bytes.buffer);
        }
        resourceHandler.didFinish();
    }

    private fail(resourceHandler: webview.WebResourceHandler): void {
        try {
            resourceHandler.didFail(WebNetErrorList.ERR_FAILED);
        } catch (error) {
            const err = error as BusinessError;
            console.error('[SCHEME-ERROR] didFail code=' + err.code + ' msg=' + err.message);
        }
    }
}

/** `trilium://localhost/path?query` -> `/path` (query string dropped). */
function pathOf(url: string): string {
    const scheme: string = 'trilium://';
    let rest: string = url.startsWith(scheme) ? url.substring(scheme.length) : url;
    const slash: number = rest.indexOf('/');
    rest = slash < 0 ? '/' : rest.substring(slash);
    const query: number = rest.indexOf('?');
    if (query >= 0) {
        rest = rest.substring(0, query);
    }
    const fragment: number = rest.indexOf('#');
    if (fragment >= 0) {
        rest = rest.substring(0, fragment);
    }
    return rest.length === 0 ? '/' : rest;
}
