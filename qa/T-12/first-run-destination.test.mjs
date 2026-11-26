// Unit case T-12 - the first-run destination rule: the setup wizard's own server address.
//
// The bug it fixes (measured on the device, `docs/evidence/M4/T-12-clipboard.md` §1.0e and Q-25):
// `E_HOST_NOT_ALLOWED: not a destination this app may reach: https://notes.xinlin93.top/api/setup/sync-seed`.
// Channel B's allowlist was seeded once per LAUNCH from the page's `syncServerHost` option, and on a
// first run that option does not exist yet - the user types the address into the wizard and the
// wizard's very next request goes to it. So the request was judged against a list that could not
// contain it.
//
// The rule (PM, to be written into `docs/design/api/web-network.md`):
//   - while NO origin is stored, the host may adopt the page's report at the moment of a request;
//   - once an origin IS stored, `__tnSyncHost` goes back to read-only (T-25's behaviour).
//
// Two sides are measured here, and each case says which one it is talking about:
//   - the host's decision, `core/http-destination.ts` -> `shouldAdoptReportedOrigin` (plain Node);
//   - the page's half, `overlay/standalone/72-sync-destination.js` -> `watchSetupDestination` /
//     `originFromInputs` (a stand-in document, as T-11's cases do). T-51 moved this half out of
//     `70-sync-status.js`, which it deleted with the sync status UI: the file name changed, the code
//     and this case's assertions did not.
//
// Red first: when this file was written `shouldAdoptReportedOrigin`, `watchSetupDestination` and
// `originFromInputs` did not exist - the run failed with "is not a function". That red is in the report.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { shouldAdoptReportedOrigin } from '../../entry/src/main/ets/core/http-destination.ts';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, '..', '..');
const overlayPath = join(repoRoot, 'compatibility', 'overlay', 'standalone', '72-sync-destination.js');
const runtimePath = join(repoRoot, 'entry', 'src', 'main', 'ets', 'host', 'HostRuntime.ets');

/** The page module, loaded by path (a missing file fails the case that needs it, not the run). */
async function loadOverlay() {
    assert.ok(existsSync(overlayPath), 'the sync-destination overlay is missing: ' + overlayPath);
    return await import(pathToFileURL(overlayPath).href);
}

/** Comments stripped before any source assertion: the files quote the rule they implement. */
function stripComments(source) {
    return source
        .replace(/\/\*[\s\S]*?\*\//g, ' ')
        .replace(/(^|[^:\\])\/\/.*$/gm, '$1');
}

/** A stand-in document that records its listeners, so a case can fire them by hand. */
function fakeDocument(inputs) {
    const listeners = [];
    return {
        listeners,
        querySelectorAll(selector) {
            assert.equal(selector, 'input', 'only inputs are read');
            return inputs;
        },
        addEventListener(type, handler, capture) {
            listeners.push({ type, handler, capture });
        },
        fire(type, event) {
            for (const listener of listeners) {
                if (listener.type === type) {
                    listener.handler(event === undefined ? { key: 'x' } : event);
                }
            }
        }
    };
}

// ---------------------------------------------------------------------------
// The host's decision
// ---------------------------------------------------------------------------

test('DoD patch 1: with nothing stored, the page-reported destination is adopted', () => {
    assert.equal(shouldAdoptReportedOrigin('', 'https://notes.xinlin93.top'), true,
        'a fresh install has no database and no session: adopting the address the user just typed is ' +
        'the whole point of the patch');
    assert.equal(shouldAdoptReportedOrigin('', 'http://192.168.1.10:8080'), true);
});

test('DoD patch 2: once an origin is stored, nothing the page reports is adopted', () => {
    assert.equal(shouldAdoptReportedOrigin('https://notes.xinlin93.top', 'https://evil.example'), false,
        'a stored origin means the database exists: from then on __tnSyncHost is read-only (T-25)');
    assert.equal(shouldAdoptReportedOrigin('https://notes.xinlin93.top', 'https://notes.xinlin93.top'), false,
        'even the same address is not re-adopted: the stored one is the authority');
});

test('DoD patch: a report that is not an origin is never adopted', () => {
    assert.equal(shouldAdoptReportedOrigin('', ''), false);
    assert.equal(shouldAdoptReportedOrigin('', 'notes.xinlin93.top'), false, 'no scheme is not an origin');
    assert.equal(shouldAdoptReportedOrigin('', 'javascript://x/'), false);
    assert.equal(shouldAdoptReportedOrigin('', 'http://'), false);
});

// ---------------------------------------------------------------------------
// The page's half: the wizard's field has to be published before the request
// ---------------------------------------------------------------------------

test('DoD patch 1: typing the server address publishes it on window.__tnSyncHost', async () => {
    const overlay = await loadOverlay();
    assert.equal(typeof overlay.watchSetupDestination, 'function',
        'the overlay must export watchSetupDestination(deps)');
    const page = { __tnSyncHost: '' };
    const doc = fakeDocument([{ type: 'text', value: 'https://notes.xinlin93.top' }]);
    const logged = [];
    const installed = overlay.watchSetupDestination({
        window: page,
        document: doc,
        log: { info: (line) => logged.push(String(line)) }
    });
    assert.equal(installed, true);
    assert.equal(page.__tnSyncHost, '', 'nothing is published until something is typed');

    doc.fire('input');
    assert.equal(page.__tnSyncHost, 'https://notes.xinlin93.top',
        'the host reads this global while it judges the request, so it must be there first');
    assert.ok(logged.some((line) => line.includes('setup destination published')),
        'the publish is logged: ' + JSON.stringify(logged));
});

test('DoD patch 1: the listeners are registered in the CAPTURE phase', async () => {
    const overlay = await loadOverlay();
    const page = {};
    const doc = fakeDocument([]);
    overlay.watchSetupDestination({ window: page, document: doc, log: { info: () => {} } });
    const types = doc.listeners.map((listener) => listener.type);
    for (const type of ['input', 'change', 'click', 'keydown']) {
        assert.ok(types.includes(type), 'listening for "' + type + '" as well: ' + JSON.stringify(types));
    }
    for (const listener of doc.listeners) {
        assert.equal(listener.capture, true,
            'capture phase: the app\'s own handler runs on the bubble, so the host has the value first');
    }
});

test('DoD patch: a bare host is accepted the way the app accepts it, and a password field is never read', async () => {
    const overlay = await loadOverlay();
    const doc = fakeDocument([
        { type: 'password', value: 'hunter2' },
        { type: 'text', value: 'notes.xinlin93.top' }
    ]);
    assert.equal(overlay.originFromInputs(doc), 'https://notes.xinlin93.top',
        'the app assumes https for a bare host; the password field beside it must be ignored');

    const onlyPassword = fakeDocument([{ type: 'password', value: 'https://evil.example' }]);
    assert.equal(overlay.originFromInputs(onlyPassword), '',
        'a value in a password field is a credential, never a destination');
    assert.equal(overlay.originFromInputs(fakeDocument([{ type: 'text', value: 'hello' }])), '');
    assert.equal(overlay.originFromInputs(null), '', 'no document means nothing to publish');
});

test('DoD patch: pressing Enter publishes too, so a form submit is covered', async () => {
    const overlay = await loadOverlay();
    const page = {};
    const doc = fakeDocument([{ type: 'text', value: 'notes.xinlin93.top' }]);
    overlay.watchSetupDestination({ window: page, document: doc, log: { info: () => {} } });
    doc.fire('keydown', { key: 'Enter' });
    assert.equal(page.__tnSyncHost, 'https://notes.xinlin93.top');
});

// ---------------------------------------------------------------------------
// The host's wiring, as the source states it
// ---------------------------------------------------------------------------

test('DoD patch 1/2: the request path adopts only while nothing is stored, and persists what it takes', () => {
    const code = stripComments(readFileSync(runtimePath, 'utf8'));

    assert.match(code, /private\s+syncOriginStored\s*:\s*boolean\s*=/,
        'the host needs the flag the rule is written in terms of');
    assert.match(code, /this\.syncOriginStored\s*=\s*origin\s*!==\s*''/,
        'the flag must be set from the stored value, twice: on load and after a successful write');

    const adopt = /private\s+async\s+adoptFirstRunDestination\s*\(\s*\)\s*:\s*Promise<void>\s*\{/.exec(code);
    assert.ok(adopt !== null, 'HostRuntime must have one adoptFirstRunDestination()');
    const body = code.substring(adopt.index, code.indexOf('\n    }', adopt.index));
    assert.ok(body.includes('shouldAdoptReportedOrigin('),
        'the decision is the pinned pure helper, not a comparison typed here: ' + body);
    assert.ok(body.includes('rememberSyncOrigin('),
        'an adopted origin is persisted, so the window closes on the first adoption: ' + body);

    const answer = /private\s+async\s+answer\s*\(\s*requestId\s*:\s*string\s*,\s*requestJson\s*:\s*string\s*\)\s*:\s*Promise<void>\s*\{/.exec(code);
    assert.ok(answer !== null, 'HostRuntime must keep its answer(requestId, requestJson)');
    const answerBody = code.substring(answer.index, code.indexOf('await this.ask(', answer.index));
    assert.ok(answerBody.includes('adoptFirstRunDestination()'),
        'the adoption must happen BEFORE the request is handed to the transport: ' + answerBody);

    assert.equal(/runJavaScriptExt/.test(body), false,
        'the adoption goes through evalString like every other page read, not a second raw call');
});
