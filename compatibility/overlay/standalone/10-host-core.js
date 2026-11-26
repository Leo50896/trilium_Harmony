/**
 * Page-side host glue, load order 10 - the seam every later overlay script
 * reaches its neighbours through.
 *
 * These are ES modules loaded from `<head>` before upstream's entry script, so
 * the number prefix in the file name is the load order (compatibility/README.md).
 * A sibling script gets at the functions below with
 * `import { register } from './10-host-core.js'`: both are loaded from the same
 * URL, so they share one module instance.
 *
 * Three names are deliberately not created here, because each belongs to
 * somebody else and creating one of them breaks the routing (ADR 0006 v4,
 * `docs/design/api/web-network.md` B0.2):
 *
 *   - `window.__triliumHost` is injected by the host's `registerJavaScriptProxy`;
 *   - `window.__triliumHostApi` is created by T-09's `30-bridge-http.js`;
 *   - `window.triliumRequestBridge` is created by nobody. Upstream `main.ts`
 *     reads it to choose the native request bridge, and that path calls
 *     `removeStaleServiceWorkers()`, which unregisters the service worker that
 *     answers the local API prefix (ADR 0009).
 *
 * The transports later scripts provide therefore live in this module's own
 * closure. Nothing here touches `window` or `document` while the module is being
 * imported - these scripts run before `<body>` exists - so anything that needs
 * the DOM waits in `install()`.
 */

/** The transport kinds the page side knows about. */
const KINDS = ['http', 'kit', 'download'];

/** kind -> the function a later script registered for it. */
const transports = new Map();

/**
 * Registers the transport a later overlay script provides.
 *
 * `"http"` is the outbound sync transport (channel B) and `"kit"` the native
 * capability channel (M4). An unknown kind or a non-function is refused here
 * rather than at the first request, where the stack no longer says who
 * registered it.
 */
export function register(kind, fn) {
    if (!KINDS.includes(kind)) {
        throw new TypeError('register: kind must be one of ' + KINDS.join(', ') + '; got ' + JSON.stringify(kind));
    }
    if (typeof fn !== 'function') {
        throw new TypeError('register: the transport for "' + kind + '" must be a function; got ' + typeof fn);
    }
    transports.set(kind, fn);
    return fn;
}

/** The transport registered for `kind`, or `undefined` when nobody registered one. */
export function registered(kind) {
    return transports.get(kind);
}

/**
 * The DOM-side entry point, for whatever this glue has to mount once the
 * document exists.
 *
 * It has nothing to mount yet: the page-side transports arrive with T-09
 * (`http`) and T-12 (`kit`), and the stylesheet that needs a mount point with
 * T-05. It exists now so that those tasks add their DOM work to a hook that is
 * already wired, instead of touching `document` at import time.
 */
export function install() {
}
