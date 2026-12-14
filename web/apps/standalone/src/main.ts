// The host plumbing registers on `window` before anything below runs, and before
// registerNativeHttpHandler(hostHttp) hands its transport to the client.
import "../../client/src/harmony/boot";
import type { StandaloneApi } from "@triliumnext/commons";

import {
    initSplashProgress, reportSplashPhase, type SplashPhase
} from "../../client/src/services/splash.js";
import { showErrorOverlay } from "./error-overlay.js";
import { claimLeadership } from "./leader_election.js";
import { announceLeadership, attachServiceWorkerBridge, downloadDatabase, localFetch, localUpload, registerNativeHttpHandler, restoreBackup, saveDatabase, startLocalServerWorker } from "./local-bridge.js";
import { createSecurityApi } from "./security_gate.js";

/**
 * What a cold standalone start passes through, drawn as the splash's progress bar. Weights are
 * the relative cost of each step on a first visit, where the two large downloads — the SQLite
 * WASM binary and the core bundle — dominate; a warm start runs the same sequence from cache.
 *
 * The worker reports the middle of this sequence over `STARTUP_PROGRESS` (see local-bridge.ts),
 * and the client reports `application` once `/bootstrap` has answered, while it loads and renders
 * its entry point. A follower tab has no worker of its own, so it sits on the first phase until
 * the leader answers its `/bootstrap`.
 */
const STANDALONE_STARTUP_PHASES: SplashPhase[] = [
    { id: "service-worker", weight: 1, status: "Setting up offline support…" },
    { id: "worker-modules", weight: 1, status: "Starting up…" },
    { id: "sqlite", weight: 3, status: "Loading the database engine…" },
    { id: "database", weight: 2, status: "Opening the database…" },
    { id: "core", weight: 4, status: "Loading Trilium…" },
    { id: "becca", weight: 2, status: "Reading your notes…" },
    { id: "application", weight: 4, status: "Loading the application…" }
];

async function waitForServiceWorkerControl(): Promise<void> {
    if (!("serviceWorker" in navigator) || !navigator.serviceWorker) {
        const isSecure = location.protocol === "https:" || location.hostname === "localhost" || location.hostname === "127.0.0.1";
        const hints: string[] = [];
        if (!isSecure) {
            hints.push(`The page is served over ${location.protocol}//${location.hostname} which is not a secure context. Service workers require HTTPS (or localhost).`);
        }
        if (window.isSecureContext === false) {
            hints.push("The browser reports this is not a secure context.");
        }
        throw new Error(
            "Service workers are not available in this browser.\n\n" +
            "Trilium standalone mode requires service workers to function.\n" +
            (hints.length ? "\nPossible cause:\n- " + hints.join("\n- ") + "\n" : "") +
            "\nTo fix this, access the application over HTTPS or via localhost."
        );
    }

    if (navigator.serviceWorker.controller) {
        console.log("[Bootstrap] Service worker already controlling");
        return;
    }

    console.log("[Bootstrap] Waiting for service worker to take control...");
    reportSplashPhase("service-worker");

    await navigator.serviceWorker.register("./sw.js", { scope: "/" });
    await navigator.serviceWorker.ready;

    if (navigator.serviceWorker.controller) {
        console.log("[Bootstrap] Service worker now controlling");
        return;
    }

    console.log("[Bootstrap] Service worker installed but not controlling yet - reloading page");
    await new Promise(resolve => setTimeout(resolve, 100));
    window.location.reload();
    throw new Error("Reloading for service worker activation");
}

async function bootstrap() {
    /* fixes https://github.com/webpack/webpack/issues/10035 */
    window.global = globalThis;

    // Claimed before the client loads, so standalone's longer sequence is the one the bar shows
    // rather than the two client-side phases index.ts would otherwise install.
    initSplashProgress(STANDALONE_STARTUP_PHASES);

    // The client's way to the worker for the few things that carry a file, which the request path
    // would serialise whole and time out on. The desktop's `window.electronApi` is the same idea.
    const standaloneApi: StandaloneApi = {
        restore: { importBackup: restoreBackup },
        backup: { downloadDatabase }
    };
    window.standaloneApi = standaloneApi;

    // Never awaited: the verdict changes nothing about how startup proceeds, and the browser is
    // free to take its time reaching one.
    void requestPersistentStorage();

    try {
        // The HarmonyOS host injects a native HTTP transport at
        // `window.__triliumHostApi`; sync reaches the user's server through it.
        // Until that object exists the page is a local-only library, so this
        // block is skipped rather than failing startup.
        const hostHttp = window.__triliumHostApi?.http;
        if (hostHttp) {
            registerNativeHttpHandler(hostHttp);
        }

        // 1) Start the local worker ASAP (so /bootstrap is fast) — but only in
        // the tab that wins the database lock. A second worker cannot open the
        // OPFS database at all; before this gate it silently fell back to an
        // empty in-memory one. Other tabs reach this worker through the service
        // worker instead. See leader_election.ts.
        claimLeadership(() => {
            startLocalServerWorker();
            // The leader answers API requests from its own worker, so the client's server.ts
            // can skip the service-worker round trip.
            standaloneApi.localFetch = localFetch;
            standaloneApi.localUpload = localUpload;
            // Its worker is also the one holding the lock on the security settings file, so it is
            // the only tab that can change what this instance is allowed to run. See security_gate.ts.
            standaloneApi.security = createSecurityApi();
            announceLeadership();
        });

        // The local API prefix belongs to the service worker (channel A), and the
        // host injects no `triliumRequestBridge`. Installing the native request
        // bridge here would reach `removeStaleServiceWorkers()` below and
        // unregister that worker.
        const answeredNatively = false;
        if (answeredNatively) {
            await removeStaleServiceWorkers();
        } else {
            attachServiceWorkerBridge();
            await waitForServiceWorkerControl();
        }

        await loadScripts();
    } catch (err) {
        if (err instanceof Error && err.message.includes("Reloading")) {
            return;
        }

        console.error("[Bootstrap] Fatal error:", err);
        showErrorOverlay(
            "Failed to Initialize",
            err instanceof Error ? err.message : String(err)
        );
    }
}

/**
 * Unregisters the service worker an older Android build installed. While it controls the page,
 * engine-initiated requests (stylesheets, images, fonts) go to it instead of the native request
 * bridge, and nothing answers them, so a controlled page reloads once the worker is gone.
 */
async function removeStaleServiceWorkers() {
    try {
        const registrations = await navigator.serviceWorker?.getRegistrations() ?? [];
        let removed = false;
        for (const registration of registrations) {
            removed = await registration.unregister() || removed;
        }

        if (removed && navigator.serviceWorker?.controller) {
            console.log("[Bootstrap] Removed a stale service worker - reloading page");
            window.location.reload();
            throw new Error("Reloading without the stale service worker");
        }
    } catch (err) {
        if (err instanceof Error && err.message.startsWith("Reloading")) {
            throw err;
        }
        console.warn("[Bootstrap] Could not remove a stale service worker:", err);
    }
}

/**
 * Asks the browser to keep the storage the database lives in. Without the grant that storage is
 * best-effort: WebKit drops it after about a week without a visit and Chromium evicts it under
 * pressure, taking the whole database with it.
 *
 * The browser answers from its own heuristics — how installed the site looks — and a page can
 * neither prompt for it nor appeal it, so this reports the verdict and carries on. It runs here
 * rather than beside the OPFS code because `StorageManager.persist()` is exposed on the window
 * only; a worker can read `persisted()` but cannot ask.
 *
 * `navigator.storage` is absent outside a secure context, which standalone already refuses to
 * start in.
 */
async function requestPersistentStorage() {
    if (!navigator.storage?.persist) {
        return;
    }

    try {
        const granted = await navigator.storage.persist();
        console.log(granted
            ? "[Bootstrap] Storage is persistent"
            : "[Bootstrap] Storage is best-effort, so the browser can evict the database");
    } catch (err) {
        console.warn("[Bootstrap] Could not ask for persistent storage:", err);
    }
}

async function loadScripts() {
    await import("../../client/src/index.js");
}

bootstrap();
