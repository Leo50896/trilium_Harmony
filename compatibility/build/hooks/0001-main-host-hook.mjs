/**
 * The `main-host-hook` anchor's replacement text (ADR 0006 v4, option A).
 *
 * Two disjoint blocks of upstream `apps/standalone/src/main.ts` are rewritten in
 * memory by the build; the file on disk stays upstream's (ADR 0003). `find` and
 * `replace` are paired by position, so this array has exactly one entry per
 * `find` block in `compatibility/build/upstream.json`.
 *
 * Both blocks are plain JavaScript statements with no type-only syntax and no
 * `await`, so `qa/T-03/main-host-hook.test.mjs` can execute the shipped text
 * itself instead of testing a copy of it.
 *
 * Block 1 (upstream `main.ts:101-111`) used to import the Capacitor HTTP and
 * download modules and wire them into `standaloneApi`. It now hands the host's
 * own transport to `registerNativeHttpHandler()` - the outbound sync channel of
 * M3, which has nothing to do with the local API prefix - and does nothing at
 * all until `window.__triliumHostApi` exists, because a page without it is still
 * a working local-only library and must not fail to start.
 *
 * Block 2 (upstream `main.ts:133-134`) used to ask whether it runs inside a
 * Capacitor shell and install the native request bridge. It is `false`
 * unconditionally: the very next statement after that branch,
 * `removeStaleServiceWorkers()`, unregisters every service worker this origin
 * has registered - and the service worker is what answers the local API prefix
 * (ADR 0009). The page must land on the other branch,
 * `attachServiceWorkerBridge()` + `waitForServiceWorkerControl()`.
 */

export const replace = [
    `        // The HarmonyOS host injects a native HTTP transport at
        // \`window.__triliumHostApi\`; sync reaches the user's server through it.
        // Until that object exists the page is a local-only library, so this
        // block is skipped rather than failing startup.
        const hostHttp = window.__triliumHostApi?.http;
        if (hostHttp) {
            registerNativeHttpHandler(hostHttp);
        }`,

    `        // The local API prefix belongs to the service worker (channel A), and the
        // host injects no \`triliumRequestBridge\`. Installing the native request
        // bridge here would reach \`removeStaleServiceWorkers()\` below and
        // unregister that worker.
        const answeredNatively = false;`
];
