// Dedicated worker for rows 1 and 3 of the M1 judgement table (task T-01, ADR 0007).
//
// Row 3 must be measured HERE and nowhere else: `createSyncAccessHandle()` does
// not exist on the window side at all, so a window-side check would report "not
// supported" for a platform that supports it perfectly. Row 1 (a worker that
// answers) is measured on the same worker, because a worker that cannot talk is
// not evidence for row 3 either.
//
// probe.js builds a worker from a Blob URL (ADR 0007: never depend on a file
// existing on someone else's origin - the 1a mirror is not ours), so this file is
// the readable copy of the worker body. probe.js fetches it first when the page is
// on our own origin and falls back to its inline copy otherwise; keep the two in
// sync.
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
