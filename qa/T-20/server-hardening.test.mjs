// QA case T-20 (security round) - the pure logic behind the loopback server's
// hardening, per the security review's blocking finding plus its optional items.
//
// What this case pins, and why each part is pure logic rather than device code:
//
//  1. The request head is bounded (8 KB) and the scan is incremental. Before this,
//     `pending` grew without limit and every chunk re-scanned the whole string, so
//     any process on the machine could exhaust the app by sending an endless header.
//  2. At most 32 connections are kept, and an idle one is dropped after 10 s.
//  3. A path is refused when it can escape the rawfile tree by any spelling:
//     `..`, `\` separators, a NUL byte, a protocol-relative `//` form, or a drive
//     letter as the second segment. Before this, only a literal `..` segment was seen.
//  4. Text that reaches hilog is flattened: a request line carrying CR/LF could
//     otherwise forge a second log line - and T-20's DoD literally counts
//     `[HTTP] sw-missing` lines.
//  5. A URL counts as "the loopback page" only when host AND port match exactly.
//     `http://127.0.0.1:19281@evil.com/` used to pass a `startsWith` test.
//  6. With a dist packed in, the probe subtree is not served at all, so a probe
//     service worker can never take over the product's origin.
import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
    planServe,
    scanHead,
    mayAcceptConnection,
    idleTimedOut,
    safeLogText,
    isLoopbackUrl,
    isUnsafePath,
    hostHeaderAccepted,
    hostHeaderValue,
    loopbackHostHeader,
    HOST_FORBIDDEN_BODY,
    MAX_REQUEST_HEAD_BYTES,
    MAX_CONNECTIONS,
    CONNECTION_IDLE_TIMEOUT_MS,
    LOG_TEXT_MAX,
    STATUS_BAD_REQUEST,
    HEAD_INCOMPLETE,
    HEAD_COMPLETE,
    HEAD_TOO_LARGE
} from '../../entry/src/main/ets/core/serve-plan.ts';

const alwaysExists = () => true;
const distStage = { standalone: true, exists: alwaysExists };
// The T-19 stage asks for the probe subtree explicitly: since T-23 `probeServed`
// is fail-closed, so an omitted flag is the product's 404, not "served".
const probeStage = { standalone: false, probeServed: true, exists: alwaysExists };

// ---------------------------------------------------------------------------
// 1. request head: bounded and scanned incrementally
// ---------------------------------------------------------------------------

test('head: an unterminated head is "incomplete" while it keeps moving forward', () => {
    const first = scanHead('GET /index.html HTTP/1.1\r\n', 0);
    assert.equal(first.status, HEAD_INCOMPLETE);
    assert.equal(first.end, -1);
    // The next scan must start near the end, not at 0: re-scanning the whole
    // buffer on every chunk is the other half of the blocking finding.
    assert.ok(first.nextScanFrom > 0,
        'the scan position did not advance, so every chunk re-scans the whole buffer');

    // A terminator that straddles two chunks must still be found, which is why
    // the resume point backs off by (terminator length - 1).
    const joined = 'GET /index.html HTTP/1.1\r\n' + 'Host: 127.0.0.1\r\n\r\n';
    const second = scanHead(joined, first.nextScanFrom);
    assert.equal(second.status, HEAD_COMPLETE);
    assert.equal(joined.substring(second.end, second.end + 4), '\r\n\r\n');
});

test('head: a complete head is reported with the terminator position', () => {
    const text = 'GET /sw.js HTTP/1.1\r\nHost: x\r\n\r\n';
    const scan = scanHead(text, 0);
    assert.equal(scan.status, HEAD_COMPLETE);
    assert.equal(text.substring(0, scan.end), 'GET /sw.js HTTP/1.1\r\nHost: x');
});

test('head: an unterminated head over 8 KB is refused, and the limit is inclusive', () => {
    assert.equal(MAX_REQUEST_HEAD_BYTES, 8 * 1024);
    assert.equal(STATUS_BAD_REQUEST, 400);

    // Exactly at the limit with no terminator: still accumulating.
    const atLimit = 'a'.repeat(MAX_REQUEST_HEAD_BYTES);
    assert.equal(scanHead(atLimit, 0).status, HEAD_INCOMPLETE);

    // One byte over: refused. This is the case a hostile local process exercises -
    // it sends megabytes with no `\r\n\r\n` and the app must stop reading long
    // before then (see the report: it answers 400 and closes at 8 KB).
    const overLimit = 'a'.repeat(MAX_REQUEST_HEAD_BYTES + 1);
    assert.equal(scanHead(overLimit, 0).status, HEAD_TOO_LARGE);

    // The 1 MB variant of the same attack, for the record.
    assert.equal(scanHead('a'.repeat(1024 * 1024), 0).status, HEAD_TOO_LARGE);
});

// ---------------------------------------------------------------------------
// 2. connection limits
// ---------------------------------------------------------------------------

test('connections: at most 32 are kept open', () => {
    assert.equal(MAX_CONNECTIONS, 32);
    assert.equal(mayAcceptConnection(0), true);
    assert.equal(mayAcceptConnection(31), true);
    assert.equal(mayAcceptConnection(32), false);
    assert.equal(mayAcceptConnection(33), false);
});

test('connections: an idle connection is dropped at 10 seconds', () => {
    assert.equal(CONNECTION_IDLE_TIMEOUT_MS, 10000);
    assert.equal(idleTimedOut(0), false);
    assert.equal(idleTimedOut(CONNECTION_IDLE_TIMEOUT_MS - 1), false);
    assert.equal(idleTimedOut(CONNECTION_IDLE_TIMEOUT_MS), true);
    assert.equal(idleTimedOut(CONNECTION_IDLE_TIMEOUT_MS + 1), true);
});

// ---------------------------------------------------------------------------
// 3. path hardening
// ---------------------------------------------------------------------------

test('path: every escape spelling is refused with 403', () => {
    const refused = [
        '/../etc/passwd',                 // plain
        '/%2e%2e/etc/passwd',             // percent-encoded
        '/\\..\\..\\etc\\passwd',         // backslashes instead of slashes
        // Backslashes that only appear AFTER decoding. Fixing this was a real
        // bypass: the decoded form `/..\..\etc\passwd` splits on `/` into segments
        // with no `..`, so the shape test used to call it safe.
        '/%2e%2e%5c%2e%2e%5cetc%5cpasswd',
        '/%2e%2e%5C%2e%2e%5Cetc%5Cpasswd', // upper-case hex, same thing
        '/index.html%00.png',             // NUL byte, the classic truncation trick
        '/index.html\u0000',              // a raw NUL, in case it arrives decoded
        '//server/share',                 // protocol-relative: a UNC path once mapped
        '/C:/Windows/system32/config/SAM' // drive letter as the second segment
    ];
    for (const pathname of refused) {
        const plan = planServe(pathname, 'GET', distStage);
        assert.equal(plan.status, 403, pathname + ': expected 403, got ' + plan.status);
        assert.equal(plan.body, 'forbidden path', pathname);
        assert.equal(plan.rawfilePath, '', pathname + ': a refused path must not map to a file');
        assert.equal(isUnsafePath(pathname), true, pathname);
    }
});

test('path: ordinary paths are still served (the refusal must not swallow the app)', () => {
    for (const pathname of ['/', '', '/index.html', '/sw.js', '/src/main-abc.js',
        '/assets/sqlite3.wasm', '/favicon.ico', '/manifest.webmanifest']) {
        const plan = planServe(pathname, 'GET', distStage);
        assert.equal(plan.status, 200, pathname + ': expected 200, got ' + plan.status);
        assert.equal(isUnsafePath(pathname), false, pathname);
    }
});

// ---------------------------------------------------------------------------
// 4. log flattening
// ---------------------------------------------------------------------------

test('log: CR/LF and control characters cannot forge a second hilog line', () => {
    assert.equal(LOG_TEXT_MAX, 200);

    const forged = '[HTTP] sw-missing 0\r\n11-17 01:00:00.000 1 1 I A03d00/JSAPP: [HTTP] sw-missing /api/fake';
    const flat = safeLogText(forged);

    assert.ok(!flat.includes('\r'), 'a carriage return survived: ' + JSON.stringify(flat));
    assert.ok(!flat.includes('\n'), 'a newline survived, which is a forgeable log line: ' + JSON.stringify(flat));
    assert.ok(!/[\u0000-\u001f\u007f]/.test(flat), 'a control character survived: ' + JSON.stringify(flat));
    // The payload itself stays readable - the point is to defang it, not to hide it.
    assert.ok(flat.startsWith('[HTTP] sw-missing 0'), flat);
});

test('log: long text is truncated to 200 characters', () => {
    const flat = safeLogText('x'.repeat(5000));
    assert.equal(flat.length, LOG_TEXT_MAX);
    assert.equal(safeLogText('short').length, 5);
});

// ---------------------------------------------------------------------------
// 5. "is this really the loopback page?" - host and port compared exactly
// ---------------------------------------------------------------------------

test('origin: only a real http+host+port match counts as the loopback page', () => {
    const port = 19281;
    assert.equal(isLoopbackUrl('http://127.0.0.1:19281/index.html?mobile', port), true);
    assert.equal(isLoopbackUrl('http://127.0.0.1:19281/', port), true);
    assert.equal(isLoopbackUrl('http://127.0.0.1:19281', port), true);

    // The one that a `startsWith` test waves through: userinfo before the host.
    assert.equal(isLoopbackUrl('http://127.0.0.1:19281@evil.com/', port), false,
        'userinfo trick accepted as the loopback page');
    assert.equal(isLoopbackUrl('http://127.0.0.1:19282/', port), false, 'wrong port accepted');
    assert.equal(isLoopbackUrl('http://127.0.0.1:192810/', port), false, 'port prefix accepted');
    assert.equal(isLoopbackUrl('https://127.0.0.1:19281/', port), false, 'wrong scheme accepted');
    assert.equal(isLoopbackUrl('http://localhost:19281/', port), false, 'a different host accepted');
    assert.equal(isLoopbackUrl('http://127.0.0.1:19281.evil.com/', port), false, 'host suffix accepted');
    assert.equal(isLoopbackUrl('about:blank', port), false);
    assert.equal(isLoopbackUrl('', port), false);
});

// ---------------------------------------------------------------------------
// 7. Host header: character-for-character, per contract C1's `403 bad host`
// ---------------------------------------------------------------------------

test('host: the four contract cases, compared character for character', () => {
    const expected = loopbackHostHeader(19281);
    assert.equal(expected, '127.0.0.1:19281');

    const head = (host) => 'GET /index.html HTTP/1.1\r\n' + host + '\r\n\r\n';

    // 200: exactly what the server itself writes.
    assert.equal(hostHeaderAccepted(head('Host: 127.0.0.1:19281'), expected), true);
    // 403: no port.
    assert.equal(hostHeaderAccepted(head('Host: 127.0.0.1'), expected), false);
    // 403: wrong port.
    assert.equal(hostHeaderAccepted(head('Host: 127.0.0.1:19282'), expected), false);
    // 403: another name entirely (the DNS-rebinding case).
    assert.equal(hostHeaderAccepted(head('Host: evil.example'), expected), false);
});

test('host: a malformed value is refused, never "repaired" into a match', () => {
    const expected = loopbackHostHeader(19281);
    const head = (host) => 'GET / HTTP/1.1\r\n' + host + '\r\n\r\n';

    // This is why the check is character equality and not a parse: a parser that
    // split on the comma would find a perfectly good host+port in there.
    assert.equal(hostHeaderAccepted(head('Host: 127.0.0.1:19281,evil.example'), expected), false);
    assert.equal(hostHeaderAccepted(head('Host: 127.0.0.1:192810'), expected), false);
    assert.equal(hostHeaderAccepted(head('Host: 127.0.0.1:19281@evil.example'), expected), false);
    assert.equal(hostHeaderAccepted(head('Host: 127.0.0.1:19281.example'), expected), false);
    assert.equal(hostHeaderAccepted(head('Host: [::1]:19281'), expected), false);
    // HTTP/1.1 requires Host; a request without one cannot have come from us.
    assert.equal(hostHeaderAccepted('GET / HTTP/1.1\r\n\r\n', expected), false);
    // The header name is case-insensitive and the value may have OWS around it.
    assert.equal(hostHeaderAccepted(head('host:   127.0.0.1:19281  '), expected), true);
    assert.equal(hostHeaderValue(head('Host: 127.0.0.1:19281')), '127.0.0.1:19281');
    assert.equal(hostHeaderValue('GET / HTTP/1.1\r\n\r\n'), '');
});

test('host: the 403 body is the contract\'s "bad host"', () => {
    assert.equal(HOST_FORBIDDEN_BODY, 'bad host');
});

// ---------------------------------------------------------------------------
// 8. the probe subtree must not be reachable from the product
//
// T-23 made `probeServed` fail-closed: an omitted flag is NOT served. The two
// tests below therefore spell both sides out - the product answers 404 with an
// explicit `false` (and would now answer 404 without it as well), and the T-19
// stage answers 200 only because it passes `true` on purpose.
// ---------------------------------------------------------------------------

test('product stage: /probe/** is not served, so a probe worker cannot take the product origin', () => {
    // The product passes `probeServed: false` (see AssetHttpServer). Kept as an
    // explicit option rather than implied by `standalone`, because the mapping
    // table itself is compared row by row against the scheme route in
    // qa/T-19/serve-plan.test.mjs, and that comparison must keep covering the
    // probe rows.
    const product = { standalone: true, probeServed: false, exists: alwaysExists };
    for (const pathname of ['/probe/index.html', '/probe/probe.js', '/probe/sw-probe.js', '/probe/worker-probe.js']) {
        const plan = planServe(pathname, 'GET', product);
        assert.equal(plan.status, 404, pathname + ': the product must not serve the probe subtree');
        assert.equal(plan.rawfilePath, '', pathname);
        assert.equal(plan.body, 'not found: ' + pathname, pathname);
    }
});

test('T-19 stage: /probe/** is still served, so the capability evidence stays reproducible', () => {
    const plan = planServe('/probe/index.html', 'GET', probeStage);
    assert.equal(plan.status, 200);
    assert.equal(plan.rawfilePath, 'probe/index.html');
    assert.equal(plan.mimeType, 'text/html; charset=utf-8');
});
