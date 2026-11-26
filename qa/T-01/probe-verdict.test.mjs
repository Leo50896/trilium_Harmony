// QA case T-01 - the verdict rule tree of ADR 0007 v3 (判定规则), applied to a
// [PROBE] JSON document.
//
// It proves: the decision tree hands back the label the evidence file must carry,
// and that "untested" is never turned into "unsupported" (a missed measurement is
// not a falsification), and that a mirror-sourced `dist` can only reach
// "通过（构建未验证）".
//
// The last case feeds the two real [PROBE] lines captured from the device and
// asserts they produce the same conclusion as docs/evidence/M1/capability-matrix.md.
import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
    VERDICT_FALSIFIED,
    VERDICT_PASS,
    VERDICT_PASS_UNVERIFIED_BUILD,
    VERDICT_ROUTE_B,
    VERDICT_ROUTE_B_UNVERIFIED,
    VERDICT_NO_EVIDENCE,
    decideVerdict
} from '../../entry/src/main/ets/core/asset-map.ts';

/** The 12 rows of the judgement table, in the order the table lists them. */
const ROWS = [
    ['worker', '1'],
    ['opfs', '2'],
    ['syncAccessHandle', '3'],
    ['webLocks', '4'],
    ['serviceWorker', '5'],
    ['wasm', '6'],
    ['persist', '7'],
    ['secureContext', '8'],
    ['mobileLayout', '9'],
    ['loopbackListen', '10a'],
    ['loopbackFetch', '10b'],
    ['mirrorVersion', '11']
];

/** Builds one segment's [PROBE] document; `overrides` changes single rows. */
function probe(segment, overrides = {}) {
    const items = {};
    for (const [field, id] of ROWS) {
        items[field] = { id, status: 'pass', raw: `{"segment":"${segment}","row":"${id}"}` };
    }
    items.serviceWorker = { id: '5', status: 'untested', raw: '{"why":"segment 1 cannot host our sw.js"}' };
    for (const [field, status] of Object.entries(overrides)) {
        items[field] = { id: items[field].id, status, raw: `{"overridden":"${status}"}` };
    }
    return {
        meta: {
            segment,
            url: segment === '1a' ? 'https://trilium-app.pages.dev/' : 'trilium://localhost/probe/index.html',
            origin: segment === '1a' ? 'https://trilium-app.pages.dev' : 'trilium://localhost',
            protocol: segment === '1a' ? 'https:' : 'trilium:',
            isSecureContext: items.secureContext.status === 'pass',
            ua: 'probe-test',
            ts: '2026-11-17T00:00:00.000Z'
        },
        items
    };
}

function input(segments, distSource = 'none', checks = null, probeError = false) {
    return { segments, distSource, checks, probeError };
}

const ALL_CHECKS = { noteCreated: true, survivedRestart: true, cleanAfterReinstall: true };

test('the five labels of the evidence file are the ones the rule tree returns', () => {
    const labels = [
        VERDICT_PASS,
        VERDICT_PASS_UNVERIFIED_BUILD,
        VERDICT_ROUTE_B,
        VERDICT_ROUTE_B_UNVERIFIED,
        VERDICT_FALSIFIED
    ];
    assert.deepEqual(labels, ['通过', '通过（构建未验证）', '换路线 (b)', '换路线未验证', '证伪']);
    assert.equal(VERDICT_NO_EVIDENCE, '取证失败');
});

test('① segment 1a green, ② segment 1b green, ③ segment 2 with self-built dist -> 通过', () => {
    const result = decideVerdict(input([probe('1a'), probe('1b'), probe('2')], 'self', ALL_CHECKS));
    assert.equal(result.verdict, VERDICT_PASS);
    assert.ok(result.reason.length > 0);
});

test('③ a mirror-sourced dist can only reach 通过（构建未验证）', () => {
    const result = decideVerdict(input([probe('1a'), probe('1b'), probe('2')], 'mirror', ALL_CHECKS));
    assert.equal(result.verdict, VERDICT_PASS_UNVERIFIED_BUILD);
    assert.match(result.reason, /mirror|镜像/);
});

test('① Worker/SAW/WASM/OPFS unsupported on 1a -> 证伪', () => {
    for (const row of ['wasm', 'worker', 'syncAccessHandle', 'opfs']) {
        const result = decideVerdict(input([probe('1a', { [row]: 'unsupported' }), probe('1b')]));
        assert.equal(result.verdict, VERDICT_FALSIFIED, row);
    }
});

test('① a failed OPFS/SAW on 1a is a falsification too, not a fallback', () => {
    for (const row of ['opfs', 'syncAccessHandle']) {
        const result = decideVerdict(input([probe('1a', { [row]: 'fail' }), probe('1b')]));
        assert.equal(result.verdict, VERDICT_FALSIFIED, row);
    }
});

test('① "untested" is evidence failure, never 证伪', () => {
    for (const row of ['worker', 'syncAccessHandle', 'wasm']) {
        const result = decideVerdict(input([probe('1a', { [row]: 'untested' }), probe('1b')]));
        assert.equal(result.verdict, VERDICT_NO_EVIDENCE, row);
        assert.match(result.reason, /untested|未测/, row);
    }
});

test('② OPFS/SAW lost between 1a and 1b, loopback reachable -> 换路线 (b)', () => {
    const result = decideVerdict(input([
        probe('1a'),
        probe('1b', { opfs: 'fail', syncAccessHandle: 'unsupported' })
    ]));
    assert.equal(result.verdict, VERDICT_ROUTE_B);
});

test('② OPFS/SAW lost between 1a and 1b, loopback untested -> 换路线未验证', () => {
    const result = decideVerdict(input([
        probe('1a'),
        probe('1b', { syncAccessHandle: 'fail', loopbackFetch: 'untested' })
    ]));
    assert.equal(result.verdict, VERDICT_ROUTE_B_UNVERIFIED);
});

test('② no secure context on trilium:// and loopback reachable -> 换路线 (b)', () => {
    const result = decideVerdict(input([probe('1a'), probe('1b', { secureContext: 'fail' })]));
    assert.equal(result.verdict, VERDICT_ROUTE_B);
});

test('② no secure context on trilium:// and loopback unreachable -> 证伪', () => {
    const result = decideVerdict(input([probe('1a'), probe('1b', { secureContext: 'fail', loopbackFetch: 'fail' })]));
    assert.equal(result.verdict, VERDICT_FALSIFIED);
});

test('② no secure context and loopback untested -> 换路线未验证, never 换路线 (b)', () => {
    const result = decideVerdict(input([probe('1a'), probe('1b', { secureContext: 'fail', loopbackFetch: 'untested' })]));
    assert.equal(result.verdict, VERDICT_ROUTE_B_UNVERIFIED);
});

test('a [PROBE-ERROR] line means evidence failure, not a falsification', () => {
    const result = decideVerdict(input([probe('1a'), probe('1b')], 'none', null, true));
    assert.equal(result.verdict, VERDICT_NO_EVIDENCE);
    assert.match(result.reason, /PROBE-ERROR|evidence/);
});

test('a missing segment line means evidence failure, not a falsification', () => {
    assert.equal(decideVerdict(input([probe('1a')])).verdict, VERDICT_NO_EVIDENCE);
    assert.equal(decideVerdict(input([probe('1b')])).verdict, VERDICT_NO_EVIDENCE);
    assert.equal(decideVerdict(input([])).verdict, VERDICT_NO_EVIDENCE);
});

test('③ remembered OPFS/SAW loss on the real bundle -> 证伪', () => {
    const result = decideVerdict(input([probe('1a'), probe('1b'), probe('2', { syncAccessHandle: 'fail' })], 'self', ALL_CHECKS));
    assert.equal(result.verdict, VERDICT_FALSIFIED);
});

test('③ segment 2 not run yet is evidence failure, never 通过', () => {
    assert.equal(decideVerdict(input([probe('1a'), probe('1b')], 'self')).verdict, VERDICT_NO_EVIDENCE);
});

test('③ probe green but the note/restart/reinstall checks incomplete -> evidence failure', () => {
    const half = { noteCreated: true, survivedRestart: false, cleanAfterReinstall: true };
    assert.equal(decideVerdict(input([probe('1a'), probe('1b'), probe('2')], 'self', half)).verdict, VERDICT_NO_EVIDENCE);
    assert.equal(decideVerdict(input([probe('1a'), probe('1b'), probe('2')], 'self', null)).verdict, VERDICT_NO_EVIDENCE);
});

test('every verdict handed back is one of the six labels', () => {
    const allowed = new Set([
        VERDICT_PASS,
        VERDICT_PASS_UNVERIFIED_BUILD,
        VERDICT_ROUTE_B,
        VERDICT_ROUTE_B_UNVERIFIED,
        VERDICT_FALSIFIED,
        VERDICT_NO_EVIDENCE
    ]);
    const inputs = [
        input([probe('1a'), probe('1b'), probe('2')], 'self', ALL_CHECKS),
        input([probe('1a', { wasm: 'unsupported' }), probe('1b')]),
        input([probe('1a'), probe('1b', { secureContext: 'fail' })]),
        input([probe('1a')]),
        input([], 'none', null, true)
    ];
    for (const one of inputs) {
        assert.ok(allowed.has(decideVerdict(one).verdict), decideVerdict(one).verdict);
    }
});

// --- the real device run -------------------------------------------------------------
// These are the two [PROBE] lines this job actually captured on the emulator
// (docs/evidence/M1/hilog-seg1.txt, section 1: isSecure=true, 2026-11-17 00:47).
// They are pasted verbatim so this case asserts the SAME conclusion the evidence
// file carries, instead of only the shape of the rule tree.
const REAL_1A = String.raw`{"meta":{"segment":"1a","attempt":1,"url":"https://trilium-app.pages.dev/","origin":"https://trilium-app.pages.dev","protocol":"https:","isSecureContext":true,"ua":"Mozilla/5.0 (Phone; OpenHarmony 7.0) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/144.0.0.0 Safari/537.36  ArkWeb/7.0.0.105 Mobile","ts":"2026-11-16T16:47:25.530Z"},"items":{"worker":{"id":"1","status":"pass","raw":"{\"attempts\":[{\"attempt\":1,\"constructed\":true,\"answered\":true,\"data\":{\"cmd\":\"pong\",\"worker\":\"alive\",\"hasStorage\":true,\"hasCreateSyncAccessHandle\":true},\"reason\":\"\"}],\"blobUrlUsed\":true,\"sourceFrom\":\"inline copy in probe.js\",\"sourceFetched\":false}"},"opfs":{"id":"2","status":"pass","raw":"{\"returned\":\"FileSystemDirectoryHandle\",\"name\":\"\",\"kind\":\"directory\"}"},"syncAccessHandle":{"id":"3","status":"pass","raw":"{\"cmd\":\"saw-result\",\"ok\":true,\"stage\":\"done\",\"hasMethod\":true,\"wrote\":4,\"read\":4,\"bytes\":[65,66,67,68],\"errorName\":\"\",\"error\":\"\"}"},"webLocks":{"id":"4","status":"pass","raw":"{\"request\":\"function\",\"acquired\":true,\"result\":\"held\"}"},"serviceWorker":{"id":"5","status":"untested","raw":"{\"why\":\"the https mirror is not our origin, our sw-probe.js cannot be placed there\"}"},"wasm":{"id":"6","status":"pass","raw":"{\"gotInstance\":true,\"exportKeys\":[]}"},"persist":{"id":"7","status":"fail","raw":"{\"persistReturned\":false,\"persistedFlag\":false,\"estimate\":{\"quota\":3673699122,\"usage\":31904,\"usageDetails\":{\"fileSystem\":27186,\"serviceWorkerRegistrations\":4718}}}"},"secureContext":{"id":"8","status":"pass","raw":"{\"isSecureContext\":true,\"protocol\":\"https:\",\"origin\":\"https://trilium-app.pages.dev\",\"host\":\"trilium-app.pages.dev\",\"href\":\"https://trilium-app.pages.dev/\",\"hasCryptoSubtle\":true,\"navigatorStorage\":true,\"serviceWorkerAvailable\":true}"},"mobileLayout":{"id":"9","status":"pass","raw":"{\"pointerCoarse\":true,\"pointerFine\":false,\"prefersDark\":false,\"devicePixelRatio\":3,\"innerWidth\":440,\"innerHeight\":622}"},"loopbackListen":{"id":"10a","status":"pass","raw":"{\"status\":\"pass\",\"port\":46259,\"errorCode\":0,\"errorMessage\":\"\"}"},"loopbackFetch":{"id":"10b","status":"pass","raw":"{\"url\":\"http://127.0.0.1:34407/probe\",\"corsFetch\":{\"reached\":true,\"status\":200,\"body\":\"loopback-ok\"}}"},"mirrorVersion":{"id":"11","status":"pass","raw":"{\"entryScript\":\"./src/main-BKag2YOD.js\",\"scriptCount\":2,\"timeOrigin\":1794847642692.7,\"title\":\"Trilium Notes\"}"}}}`;

const REAL_1B = String.raw`{"meta":{"segment":"1b","attempt":1,"url":"trilium://localhost/probe/index.html","origin":"trilium://localhost","protocol":"trilium:","isSecureContext":true,"ua":"Mozilla/5.0 (Phone; OpenHarmony 7.0) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/144.0.0.0 Safari/537.36  ArkWeb/7.0.0.105 Mobile","ts":"2026-11-16T16:47:26.416Z"},"items":{"worker":{"id":"1","status":"pass","raw":"{\"attempts\":[{\"attempt\":1,\"constructed\":true,\"answered\":true,\"data\":{\"cmd\":\"pong\",\"worker\":\"alive\",\"hasStorage\":true,\"hasCreateSyncAccessHandle\":true},\"reason\":\"\"}],\"blobUrlUsed\":true,\"sourceFrom\":\"rawfile/probe/worker-probe.js\",\"sourceFetched\":true}"},"opfs":{"id":"2","status":"fail","raw":"{\"errorName\":\"SecurityError\",\"error\":\"It was determined that certain files are unsafe for access within a Web application, or that too many calls are being made on file resources.\"}"},"syncAccessHandle":{"id":"3","status":"unsupported","raw":"{\"cmd\":\"saw-result\",\"ok\":false,\"stage\":\"getDirectory:error\",\"hasMethod\":false,\"wrote\":-1,\"read\":-1,\"bytes\":[],\"errorName\":\"SecurityError\",\"error\":\"It was determined that certain files are unsafe for access within a Web application, or that too many calls are being made on file resources.\"}"},"webLocks":{"id":"4","status":"pass","raw":"{\"request\":\"function\",\"acquired\":true,\"result\":\"held\"}"},"serviceWorker":{"id":"5","status":"untested","raw":"{\"why\":\"segment 1b does not register a service worker (ADR 0007); row 5 belongs to segment 2\"}"},"wasm":{"id":"6","status":"pass","raw":"{\"gotInstance\":true,\"exportKeys\":[]}"},"persist":{"id":"7","status":"fail","raw":"{\"persistReturned\":false,\"persistedFlag\":false,\"estimate\":{\"quota\":3673699122,\"usage\":0,\"usageDetails\":{}}}"},"secureContext":{"id":"8","status":"pass","raw":"{\"isSecureContext\":true,\"protocol\":\"trilium:\",\"origin\":\"trilium://localhost\",\"host\":\"localhost\",\"href\":\"trilium://localhost/probe/index.html\",\"hasCryptoSubtle\":true,\"navigatorStorage\":true,\"serviceWorkerAvailable\":true}"},"mobileLayout":{"id":"9","status":"pass","raw":"{\"pointerCoarse\":true,\"pointerFine\":false,\"prefersDark\":false,\"devicePixelRatio\":3,\"innerWidth\":980,\"innerHeight\":1385}"},"loopbackListen":{"id":"10a","status":"pass","raw":"{\"status\":\"pass\",\"port\":33995,\"errorCode\":0,\"errorMessage\":\"\"}"},"loopbackFetch":{"id":"10b","status":"pass","raw":"{\"url\":\"http://127.0.0.1:45701/probe\",\"corsFetch\":{\"reached\":true,\"status\":200,\"body\":\"loopback-ok\"}}"},"mirrorVersion":{"id":"11","status":"pass","raw":"{\"entryScript\":\"\",\"scriptCount\":0,\"timeOrigin\":1794847646020.4,\"title\":\"\"}"}}}`;

test('the two real device lines produce the conclusion recorded in capability-matrix.md', () => {
    const segments = [JSON.parse(REAL_1A), JSON.parse(REAL_1B)];

    // What the device really answered, row by row where it decided anything.
    assert.equal(segments[0].meta.segment, '1a');
    assert.equal(segments[0].items.worker.status, 'pass');
    assert.equal(segments[0].items.opfs.status, 'pass');
    assert.equal(segments[0].items.syncAccessHandle.status, 'pass');
    assert.equal(segments[0].items.wasm.status, 'pass');

    assert.equal(segments[1].meta.segment, '1b');
    assert.equal(segments[1].meta.origin, 'trilium://localhost');
    assert.equal(segments[1].meta.isSecureContext, true);
    assert.equal(segments[1].items.opfs.status, 'fail');
    assert.match(JSON.parse(segments[1].items.opfs.raw).errorName, /SecurityError/);
    assert.equal(segments[1].items.loopbackFetch.status, 'pass');

    // ② OPFS/SAW pass on https, fail on trilium://, and row 10b passed -> route (b).
    const result = decideVerdict(input(segments, 'none', null));
    assert.equal(result.verdict, VERDICT_ROUTE_B);
    assert.match(result.reason, /OPFS/);
});