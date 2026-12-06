/**
 * The page-side globals the host plumbing reads and writes.
 *
 * The host owns them through a JSBridge proxy (`registerJavaScriptProxy` / `runJavaScriptExt`), so
 * they are declared `any` rather than given a shape: `web-network.md` and `web-nativekit.md` are the
 * contracts, and a second shape here would be a copy of them that drifts.
 */
declare global {
    interface Window {
        /** Created by the host before the page runs (`registerJavaScriptProxy`). */
        __triliumHost?: any;
        /** Created by `harmony/bridge-http.ts` - the object upstream hands to `registerNativeHttpHandler`. */
        __triliumHostApi?: any;
        /** The shared delivery point, created by `harmony/bridge-http.ts`. */
        __triliumHostDeliver?: any;
        /** The chunked half of that delivery point, created by `harmony/deliver-chunks.ts`. */
        __triliumHostDeliverChunk?: any;
        /** The native capability proxy the host creates; `harmony/bridge-kit.ts` calls it. */
        __kitProxy?: any;
        /**
         * Set by whichever copy of the plumbing installs first. The overlay may hold it during the
         * migration; after the overlay is deleted the bundle takes it.
         */
        __triliumHarmonyPlumbing?: boolean;
        /**
         * The same discipline for the picture menu: `install()` adds a document listener, so only
         * one copy may run it. The overlay may hold it during the migration; the bundle takes it after.
         */
        __triliumHarmonyPickImage?: boolean;
        /** The same discipline for the desktop-only gate: `install()` does DOM work at evaluation. */
        __triliumHarmonyDesktopOnly?: boolean;
        /** The print guile's marker: both copies evaluate in the print document during the migration. */
        __triliumHarmonyPrintExport?: boolean;
        /** The sync-destination watch: it observes the setup field on evaluation. */
        __triliumHarmonySyncDestination?: boolean;
        /** The download banner: it draws on evaluation. */
        __triliumHarmonyDownloadStatus?: boolean;
    }
}

export {};
