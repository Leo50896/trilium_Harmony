// The M1 probe (task T-01, ADR 0007 "取证"). It collects one [PROBE:<segment>]
// document with the 12 rows of the judgement table and leaves it on
// window.__probeResults; the host reads it back with
// runJavaScriptExt("JSON.stringify(window.__probeResults)") and logs it.
//
// The host writes window.__probeConfig first:
//   { segment: "1a"|"1b"|"2", attempt: n, loopbackPort: <port or 0>,
//     loopbackListen: { status, port, errorCode, errorMessage } }
// Row 10a is reported here, but it was measured by the host. That measuring tool
// (`LoopbackProbe.ets`) was removed from the product in T-20: the measurement is
// finished and written down in docs/evidence/M1/loopback-matrix.md. Row 10b is
// measured by this page, because what matters is whether the PAGE can
// reach that port, not whether the host could listen.
//
// Every status is one of: pass | fail | unsupported | untested. "untested" is
// never turned into "unsupported" anywhere in this file (ADR 0007, row 1 note).
(function () {
    'use strict';

    var WORKER_TIMEOUT_MS = 5000;
    var SAW_TIMEOUT_MS = 10000;
    var FETCH_TIMEOUT_MS = 8000;
    var started = false;

    function item(id, status, raw) {
        var text = '';
        try {
            text = JSON.stringify(raw);
        } catch (error) {
            text = String(raw);
        }
        return { id: id, status: status, raw: text };
    }

    function errorOf(error) {
        return {
            errorName: (error && error.name) || 'Error',
            error: String((error && error.message) || error)
        };
    }

    // ---------------------------------------------------------------- worker
    // Inline copy of rawfile/probe/worker-probe.js, used when the page cannot
    // fetch that file (segment 1a lives on someone else's origin). Keep in sync.
    function workerMain() {
        self.onmessage = function (event) {
            var message = event.data || {};
            if (message.cmd === 'ping') {
                var hasMethod = false;
                try {
                    hasMethod = typeof FileSystemFileHandle !== 'undefined' &&
                        typeof FileSystemFileHandle.prototype.createSyncAccessHandle === 'function';
                } catch (error) {
                    hasMethod = false;
                }
                self.postMessage({
                    cmd: 'pong',
                    worker: 'alive',
                    hasStorage: typeof navigator !== 'undefined' && !!navigator.storage,
                    hasCreateSyncAccessHandle: hasMethod
                });
                return;
            }
            if (message.cmd === 'saw') {
                var result = {
                    cmd: 'saw-result',
                    ok: false,
                    stage: 'start',
                    hasMethod: false,
                    wrote: -1,
                    read: -1,
                    bytes: [],
                    errorName: '',
                    error: ''
                };
                (async function () {
                    try {
                        result.stage = 'getDirectory';
                        var root = await navigator.storage.getDirectory();
                        result.stage = 'getFileHandle';
                        var handle = await root.getFileHandle('probe-saw.txt', { create: true });
                        result.stage = 'method-check';
                        result.hasMethod = typeof handle.createSyncAccessHandle === 'function';
                        if (!result.hasMethod) {
                            result.stage = 'no-method';
                            self.postMessage(result);
                            return;
                        }
                        result.stage = 'createSyncAccessHandle';
                        var access = await handle.createSyncAccessHandle();
                        result.stage = 'write';
                        result.wrote = access.write(new Uint8Array([65, 66, 67, 68]), { at: 0 });
                        if (typeof access.flush === 'function') {
                            access.flush();
                        }
                        result.stage = 'read';
                        var back = new Uint8Array(4);
                        result.read = access.read(back, { at: 0 });
                        access.close();
                        result.bytes = Array.prototype.slice.call(back);
                        result.ok = result.bytes.join(',') === '65,66,67,68';
                        result.stage = 'done';
                        self.postMessage(result);
                    } catch (error) {
                        result.stage = result.stage + ':error';
                        result.errorName = (error && error.name) || 'Error';
                        result.error = String((error && error.message) || error);
                        self.postMessage(result);
                    }
                })();
                return;
            }
            self.postMessage({ cmd: 'unknown-command' });
        };
    }

    async function loadWorkerSource() {
        try {
            var response = await fetch('./worker-probe.js', { cache: 'no-store' });
            if (response && response.ok) {
                var text = await response.text();
                if (text && text.indexOf('self.onmessage') >= 0) {
                    return { text: text, from: 'rawfile/probe/worker-probe.js', fetched: true };
                }
            }
            return { text: '(' + workerMain.toString() + ')();', from: 'inline copy in probe.js', fetched: false };
        } catch (error) {
            return { text: '(' + workerMain.toString() + ')();', from: 'inline copy in probe.js', fetched: false };
        }
    }

    function askWorker(worker, message, timeoutMs) {
        return new Promise(function (resolve) {
            var settled = false;
            var timer = setTimeout(function () {
                if (settled) {
                    return;
                }
                settled = true;
                worker.onmessage = null;
                resolve({ answered: false, reason: 'no reply in ' + timeoutMs + 'ms' });
            }, timeoutMs);
            worker.onmessage = function (event) {
                if (settled) {
                    return;
                }
                settled = true;
                clearTimeout(timer);
                worker.onmessage = null;
                resolve({ answered: true, data: event.data });
            };
            worker.onerror = function (event) {
                if (settled) {
                    return;
                }
                settled = true;
                clearTimeout(timer);
                resolve({
                    answered: false,
                    reason: 'worker onerror: ' + ((event && event.message) || 'unknown')
                });
            };
            worker.postMessage(message);
        });
    }

    // Row 1: a dedicated worker built from a Blob URL answers a message.
    // 5 s without an answer counts as "untested" and is retried once (ADR 0007).
    async function probeWorker() {
        var raw = { attempts: [], blobUrlUsed: true };
        if (typeof Worker === 'undefined' || typeof URL === 'undefined' || typeof URL.createObjectURL !== 'function') {
            raw.why = 'Worker or URL.createObjectURL is not available';
            return { row: item('1', 'unsupported', raw), worker: null };
        }
        var source = await loadWorkerSource();
        raw.sourceFrom = source.from;
        raw.sourceFetched = source.fetched;
        for (var attempt = 1; attempt <= 2; attempt++) {
            var worker = null;
            var url = '';
            try {
                url = URL.createObjectURL(new Blob([source.text], { type: 'text/javascript' }));
                worker = new Worker(url);
            } catch (error) {
                raw.attempts.push({ attempt: attempt, constructed: false, error: errorOf(error) });
                return { row: item('1', 'unsupported', raw), worker: null };
            }
            var reply = await askWorker(worker, { cmd: 'ping' }, WORKER_TIMEOUT_MS);
            raw.attempts.push({
                attempt: attempt,
                constructed: true,
                answered: reply.answered,
                data: reply.data || null,
                reason: reply.reason || ''
            });
            if (reply.answered) {
                return { row: item('1', 'pass', raw), worker: worker };
            }
            try {
                worker.terminate();
                URL.revokeObjectURL(url);
            } catch (error) {
                // Nothing left to release.
            }
        }
        return { row: item('1', 'untested', raw), worker: null };
    }

    // Row 3: createSyncAccessHandle() inside that same worker - write 4 bytes,
    // read them back, close.
    async function probeSyncAccessHandle(worker, workerStatus) {
        if (!worker) {
            return item('3', 'untested', { why: 'row 1 left no live worker', row1: workerStatus });
        }
        var reply = await askWorker(worker, { cmd: 'saw' }, SAW_TIMEOUT_MS);
        if (!reply.answered) {
            return item('3', 'untested', { why: reply.reason });
        }
        var data = reply.data || {};
        if (data.stage === 'no-method' || data.hasMethod === false) {
            return item('3', 'unsupported', data);
        }
        return item('3', data.ok ? 'pass' : 'fail', data);
    }

    // Row 2: OPFS itself.
    async function probeOpfs() {
        var storage = typeof navigator !== 'undefined' ? navigator.storage : null;
        if (!storage || typeof storage.getDirectory !== 'function') {
            return item('2', 'unsupported', {
                hasNavigatorStorage: !!storage,
                hasGetDirectory: !!storage && typeof storage.getDirectory === 'function'
            });
        }
        try {
            var root = await storage.getDirectory();
            return item('2', 'pass', {
                returned: 'FileSystemDirectoryHandle',
                name: root && root.name,
                kind: root && root.kind
            });
        } catch (error) {
            return item('2', 'fail', errorOf(error));
        }
    }

    // Row 4: Web Locks - presence plus one real acquisition.
    async function probeWebLocks() {
        var locks = navigator.locks;
        if (!locks || typeof locks.request !== 'function') {
            return item('4', 'unsupported', { hasNavigatorLocks: !!locks, hasRequest: false });
        }
        try {
            var result = await locks.request('trilium-probe-lock', { mode: 'exclusive' }, function () {
                return 'held';
            });
            return item('4', 'pass', { request: 'function', acquired: true, result: String(result) });
        } catch (error) {
            return item('4', 'unsupported', errorOf(error));
        }
    }

    // Row 5: service worker. Deliberately untested in segments 1a and 1b
    // (ADR 0007); measured in segment 2 and unregistered immediately, because the
    // app's own sw.js is the local API channel in M1 and must not be replaced.
    async function probeServiceWorker(segment) {
        if (segment !== '2') {
            return item('5', 'untested', {
                why: segment === '1a'
                    ? 'the https mirror is not our origin, our sw-probe.js cannot be placed there'
                    : 'segment 1b does not register a service worker (ADR 0007); row 5 belongs to segment 2'
            });
        }
        if (typeof navigator === 'undefined' || !navigator.serviceWorker) {
            return item('5', 'unsupported', { hasServiceWorker: false });
        }
        try {
            var registration = await navigator.serviceWorker.register('/probe/sw-probe.js', { scope: '/' });
            var info = {
                registered: true,
                scope: registration.scope,
                installing: !!registration.installing,
                waiting: !!registration.waiting,
                active: !!registration.active,
                controllerPresent: !!navigator.serviceWorker.controller,
                swProbeIsPassive: true,
                unregistered: false
            };
            try {
                info.unregistered = await registration.unregister();
            } catch (error) {
                info.unregisterError = errorOf(error);
            }
            return item('5', 'pass', info);
        } catch (error) {
            return item('5', 'fail', errorOf(error));
        }
    }

    // Row 6: WebAssembly - instantiate the smallest legal module.
    async function probeWasm() {
        if (typeof WebAssembly === 'undefined' || typeof WebAssembly.instantiate !== 'function') {
            return item('6', 'unsupported', { hasWebAssembly: typeof WebAssembly !== 'undefined' });
        }
        try {
            var outcome = await WebAssembly.instantiate(new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0]));
            return item('6', 'pass', {
                gotInstance: !!(outcome && outcome.instance),
                exportKeys: Object.keys((outcome && outcome.instance && outcome.instance.exports) || {})
            });
        } catch (error) {
            return item('6', 'fail', errorOf(error));
        }
    }

    // Row 7: persist(). Not fatal, but it is what keeps the database from being
    // collected as "best effort" storage.
    async function probePersist() {
        var storage = typeof navigator !== 'undefined' ? navigator.storage : null;
        if (!storage || typeof storage.persist !== 'function') {
            return item('7', 'unsupported', { hasPersist: false });
        }
        try {
            var persisted = await storage.persist();
            var raw = { persistReturned: persisted };
            try {
                raw.persistedFlag = typeof storage.persisted === 'function' ? await storage.persisted() : null;
            } catch (error) {
                raw.persistedFlag = 'error: ' + errorOf(error).error;
            }
            try {
                raw.estimate = await storage.estimate();
            } catch (error) {
                raw.estimate = 'error: ' + errorOf(error).error;
            }
            return item('7', persisted === true ? 'pass' : 'fail', raw);
        } catch (error) {
            return item('7', 'unsupported', errorOf(error));
        }
    }

    // Row 8: secure context, the switch that decides route (b) at all.
    function probeSecureContext() {
        var raw = {
            isSecureContext: !!self.isSecureContext,
            protocol: location.protocol,
            origin: location.origin,
            host: location.host,
            href: location.href,
            hasCryptoSubtle: !!(self.crypto && self.crypto.subtle),
            navigatorStorage: typeof navigator !== 'undefined' && !!navigator.storage,
            serviceWorkerAvailable: typeof navigator !== 'undefined' && !!navigator.serviceWorker
        };
        return item('8', raw.isSecureContext ? 'pass' : 'fail', raw);
    }

    // Row 9: what the phone layout (T-05 / T-06) will have to key on.
    function probeMobileLayout() {
        var raw = {
            pointerCoarse: null,
            pointerFine: null,
            prefersDark: null,
            devicePixelRatio: self.devicePixelRatio,
            innerWidth: self.innerWidth,
            innerHeight: self.innerHeight
        };
        try {
            raw.pointerCoarse = matchMedia('(pointer: coarse)').matches;
            raw.pointerFine = matchMedia('(pointer: fine)').matches;
            raw.prefersDark = matchMedia('(prefers-color-scheme: dark)').matches;
        } catch (error) {
            raw.matchMediaError = errorOf(error);
        }
        return item('9', 'pass', raw);
    }

    // Row 10b: can the PAGE reach the port the host opened on 127.0.0.1?
    async function probeLoopbackFetch(config) {
        var port = config.loopbackPort || 0;
        if (!port) {
            return item('10b', 'untested', {
                why: 'the host reported no listening loopback port, so there was nothing to reach',
                row10a: config.loopbackListen || null
            });
        }
        var url = 'http://127.0.0.1:' + port + '/probe';
        var raw = { url: url };
        try {
            var controller = typeof AbortController === 'function' ? new AbortController() : null;
            var timer = controller ? setTimeout(function () {
                controller.abort();
            }, FETCH_TIMEOUT_MS) : null;
            var response = await fetch(url, controller ? { signal: controller.signal, cache: 'no-store' } : { cache: 'no-store' });
            if (timer) {
                clearTimeout(timer);
            }
            var body = await response.text();
            raw.corsFetch = { reached: true, status: response.status, body: body };
            return item('10b', 'pass', raw);
        } catch (error) {
            raw.corsFetch = errorOf(error);
        }
        // An opaque request still proves reachability when only CORS blocks reading.
        try {
            var opaque = await fetch(url, { mode: 'no-cors', cache: 'no-store' });
            raw.noCorsFetch = { reached: true, type: opaque.type, status: opaque.status };
            return item('10b', 'pass', raw);
        } catch (error) {
            raw.noCorsFetch = errorOf(error);
        }
        return item('10b', 'fail', raw);
    }

    // Row 11: which build the public mirror serves right now.
    function probeMirrorVersion() {
        var entryScript = '';
        var count = 0;
        try {
            var scripts = document.getElementsByTagName('script');
            count = scripts.length;
            for (var i = 0; i < scripts.length; i++) {
                var src = scripts[i].getAttribute('src') || '';
                if (/main-[A-Za-z0-9_-]+\.js/.test(src)) {
                    entryScript = src;
                    break;
                }
            }
        } catch (error) {
            entryScript = 'error: ' + errorOf(error).error;
        }
        return item('11', 'pass', {
            entryScript: entryScript,
            scriptCount: count,
            timeOrigin: (self.performance && self.performance.timeOrigin) || null,
            title: document.title
        });
    }

    function appendLog(text) {
        try {
            var element = document.getElementById('log');
            if (element) {
                element.textContent = element.textContent + '\n' + text;
            }
        } catch (error) {
            // No log element on someone else's page; hilog is the record anyway.
        }
    }

    async function runRow(id, work) {
        try {
            return await work();
        } catch (error) {
            return item(id, 'untested', { why: 'the probe row threw before it could measure', error: errorOf(error) });
        }
    }

    async function start() {
        if (started) {
            console.info('[PROBE] start() ignored: this page already ran the probe once');
            return;
        }
        started = true;
        var config = self.__probeConfig || { segment: 'unknown', loopbackPort: 0, loopbackListen: null };
        console.info('[PROBE] start segment=' + config.segment + ' origin=' + location.origin);

        var workerOutcome = await runRow('1', probeWorker);
        var items = {};
        items.worker = workerOutcome.row;
        items.opfs = await runRow('2', probeOpfs);
        items.syncAccessHandle = await runRow('3', function () {
            return probeSyncAccessHandle(workerOutcome.worker, workerOutcome.row.status);
        });
        items.webLocks = await runRow('4', probeWebLocks);
        items.serviceWorker = await runRow('5', function () {
            return probeServiceWorker(config.segment);
        });
        items.wasm = await runRow('6', probeWasm);
        items.persist = await runRow('7', probePersist);
        items.secureContext = await runRow('8', function () {
            return probeSecureContext();
        });
        items.mobileLayout = await runRow('9', function () {
            return probeMobileLayout();
        });
        items.loopbackListen = item('10a',
            (config.loopbackListen && config.loopbackListen.status) || 'untested',
            config.loopbackListen || { why: 'the host did not report a loopback listen result' });
        items.loopbackFetch = await runRow('10b', function () {
            return probeLoopbackFetch(config);
        });
        items.mirrorVersion = await runRow('11', function () {
            return probeMirrorVersion();
        });

        self.__probeResults = {
            meta: {
                segment: config.segment,
                attempt: config.attempt || 0,
                url: location.href,
                origin: location.origin,
                protocol: location.protocol,
                isSecureContext: !!self.isSecureContext,
                ua: navigator.userAgent,
                ts: new Date().toISOString()
            },
            items: items
        };
        var summary = '';
        for (var key in items) {
            if (Object.prototype.hasOwnProperty.call(items, key)) {
                summary = summary + items[key].id + '=' + items[key].status + ' ';
            }
        }
        appendLog(summary);
        console.info('[PROBE] results ready segment=' + config.segment + ' ' + summary);
    }

    self.__triliumProbe = { start: start };
})();
