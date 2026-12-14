// Service worker used by row 5 of the M1 judgement table in SEGMENT 2 only
// (task T-01, ADR 0007: segment 1a is someone else's origin and segment 1b does
// not register a service worker).
//
// It is deliberately passive: no skipWaiting(), no clients.claim(). The packaged
// Trilium app registers its own sw.js at scope "/" and, in M1, that service worker
// IS the local API channel - a replacement that took control would break the very
// interface segment 2 is meant to prove. So this worker is registered, its
// registration is recorded, and probe.js unregisters it immediately.
self.addEventListener('install', function () {
    // No self.skipWaiting(): stay in "waiting" until the page's own SW decides.
});

self.addEventListener('activate', function () {
    // No clients.claim(): never take the page over from the app's own worker.
});

self.addEventListener('fetch', function () {
    // Never answer anything; this worker exists only to prove registration works.
});
