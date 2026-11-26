import { webview } from '@kit.ArkWeb';
import { common, Want } from '@kit.AbilityKit';
import { BusinessError } from '@kit.BasicServicesKit';

import { HostRuntime } from '../host/HostRuntime';
import { LOOPBACK_PORT } from '../host/AssetHttpServer';
import { FileSelector } from '../host/FileSelector';
import { DownloadDelegate } from '../host/DownloadDelegate';

/**
 * The only origin whose documents may call the proxy methods (task T-25).
 *
 * Without it, `javaScriptProxy` hands `window.__triliumHost` to EVERY document this component loads -
 * and a Trilium "web view" note renders an `<iframe>` pointing wherever the note says, so a remote
 * page could call `__triliumHost.httpRequest` directly, with the app's identity and its privileges,
 * from an origin nobody vetted. The `permission` field of the registration takes the answer as a JSON
 * policy string (`JavaScriptProxy.permission`, `@since 12`): an object-level URL list, so the transport
 * exists only for the loopback page the product actually runs on.
 *
 * The port is not written here. It comes from `AssetHttpServer.LOOPBACK_PORT`, the constant the review
 * named, because two answers to "which origin is the app's own" is how an allowlist quietly stops
 * matching the app it protects.
 */
const PROXY_PERMISSION: string = '{"javascriptProxyPermission":{"urlPermissionList":['
    + '{"scheme":"http","host":"127.0.0.1","port":"' + LOOPBACK_PORT + '","path":""}]}}';

/**
 * The app's only page: a `Web` component that `HostRuntime` points at the loopback
 * server. Task T-01 built it as a probe shell with 1a/1b/2 buttons; task T-20
 * removed them (the probe is not part of the product) and closed the container
 * down to what the product needs.
 *
 * The container is deliberately narrow (security review of T-20, item 4):
 * - `fileAccess(false)`: every asset arrives over `http://127.0.0.1`, so nothing
 *   in the page may read `file://`;
 * - `mixedMode(MixedMode.None)`: the page is `http`, so its own requests are never
 *   "mixed content", and an `https` page pulled in through a note cannot silently
 *   downgrade;
 * - `onLoadIntercept`: only the loopback page and the blank start page load in
 *   place. Anything else - a link in a note, a redirect - is handed to the system
 *   browser instead of turning the app into a browser.
 */
@Entry
@Component
struct Index {
    controller: webview.WebviewController = new webview.WebviewController();
    /**
     * EMPTY on purpose: the shell starts on NO document at all (task T-03, ADR 0002).
     *
     * This component loads its initial `src` by itself, before any of our code runs. While that value
     * was `about:blank` the engine committed that document ~215 ms AFTER the host's first navigation
     * and took the entry request away: the cold start navigated TWICE for one page load, and the user
     * watched an empty WebView for the 862 ms between the window and the real page beginning to load
     * (`<job folder>/T-03-nav.md`, `T-01-boot.md` section 4).
     *
     * An empty string asks the engine for no document, so the host's first `loadUrl`
     * (`HostRuntime.attach` -> `beginLoopback` -> `navigateLoopback`) IS the first navigation and there
     * is nothing left to commit over it. Two values that look tidier are both wrong here: `about:blank`
     * is the document that won, and the loopback URL is a document the engine would request ~137 ms
     * before the loopback server is listening (measured: `[HTTP] listening` 8323.222 vs
     * `[BOOT] loadContent pages/Index ok` 8323.085). This field is not assigned again either - the host
     * owns the navigation, and one owner is what makes the cold start's timeline readable.
     */
    src: string = '';

    /**
     * The system back gesture and key. Answers `true` synchronously on every press - answering
     * nothing here means "the system may handle it", and the system leaves the app - and lets the
     * page decide from there (task T-06, `host/BackKey.ets`).
     */
    onBackPress(): boolean {
        return HostRuntime.instance().handleBackPress();
    }

    /** Opens a URL outside the app, so note links cannot navigate the container. */
    private openExternally(url: string): void {
        const context = getContext(this) as common.UIAbilityContext;
        const want: Want = {
            action: 'ohos.want.action.viewData',
            entities: ['entity.system.browsable'],
            uri: url
        };
        context.startAbility(want).then((): void => {
            console.info('[WEB] opened outside the app url=' + url);
        }, (error: BusinessError): void => {
            console.error('[WEB-ERROR] cannot open url=' + url + ' code=' + error.code +
                ' msg=' + error.message);
        });
    }

    build() {
        Column() {
            Web({ src: this.src, controller: this.controller })
                .javaScriptAccess(true)
                .domStorageAccess(true)
                .fileAccess(false)
                .mixedMode(MixedMode.None)
                .darkMode(WebDarkMode.Auto)
                .forceDarkAccess(false)
                // The page's outbound HTTP transport (boundary contract `docs/design/api/web-network.md`
                // B0.1). `window.__triliumHost.httpRequest` is the one method the page calls, and the
                // runtime is the object that holds it.
                //
                // The ATTRIBUTE registers it, not `controller.registerJavaScriptProxy`. Both are ArkWeb
                // APIs, but measured on the device the controller call dispatched the async method and
                // handed the page a number instead of a Promise: the request went out, the server
                // answered, and the answer never reached the page. `asyncMethodList` is where
                // `httpRequest` belongs either way, because only an async method may return a value;
                // `rawPost` is deliberately absent - the object has no such method and the contract says
                // nobody calls it.
                //
                // The attribute is applied while the component is built, which is also the timing B0.1
                // requires: a proxy reaches the page at its NEXT load, so it must be in place before the
                // entry page is navigated to.
                .javaScriptProxy({
                    object: HostRuntime.instance(),
                    name: '__triliumHost',
                    methodList: [],
                    asyncMethodList: ['httpRequest'],
                    // T-25: only the loopback page may call the methods above. See `PROXY_PERMISSION`.
                    permission: PROXY_PERMISSION,
                    controller: this.controller
                })
                .onControllerAttached(() => {
                    const context = getContext(this) as common.UIAbilityContext;
                    HostRuntime.instance().attach(this.controller, context);
                    // T-26: the page's backups arrive as a Web download, and a Web download with no
                    // delegate registered is cancelled by the engine before a byte is written.
                    // Registered here because `setDownloadDelegate` throws 17100001 until the
                    // controller is attached to this component.
                    DownloadDelegate.instance().attach(this.controller, context);
                    console.info('[PROBE] controller attached');
                })
                .onShowFileSelector((event) => FileSelector.instance().handle(event))
                .onLoadIntercept((event) => {
                    const url: string = event !== undefined && event.data !== undefined
                        ? event.data.getRequestUrl() : '';
                    if (url === '' || HostRuntime.instance().allowsNavigation(url)) {
                        // Hand it back to the component: it is our own page.
                        return false;
                    }
                    console.info('[WEB] navigation handed to the system browser url=' + url);
                    this.openExternally(url);
                    // `true` means "the app took care of it", so the component does
                    // not load the URL itself.
                    return true;
                })
                .onPageEnd((event) => {
                    console.info('[PROBE] page end ' + event.url);
                    HostRuntime.instance().onPageEnd();
                })
                .onErrorReceive((event) => {
                    if (event !== undefined) {
                        console.error('[PROBE-PAGE] resource load failed code=' + event.error.getErrorCode() +
                            ' desc=' + event.error.getErrorInfo() + ' url=' + event.request.getRequestUrl());
                    }
                })
                // Before the page paints, this component is the whole screen, and its canvas
                // defaults to WHITE - the middle of the dark-white-dark flash the user reported on
                // cold start (task T-02). The colour is not written here: it is the resource the
                // system start window is painted with (`$color:start_window_background` in
                // `module.json5`), so the two surfaces cannot drift apart, and the platform picks the
                // light or the dark value from the system colour mode (ADR 0001).
                .backgroundColor($r('app.color.start_window_background'))
                .width('100%')
                .layoutWeight(1)
        }
        // The container as well as the canvas: while the component above is being created there is
        // no `Web` on screen yet, and an untinted container shows the window's own background through
        // it. Same resource, so this costs one line and adds no second colour.
        .backgroundColor($r('app.color.start_window_background'))
        .width('100%')
        .height('100%')
    }
}
