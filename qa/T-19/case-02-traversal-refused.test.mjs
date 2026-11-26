// T-19 DoD item 1 (case list item 2) — proves: a path that walks out of the
// rawfile tree is refused and never answered with the content of the file it
// aimed at. `/../etc/passwd` must be 403; its percent-encoded spellings must not
// be 200/206 and must never carry `root:` content.
// Contract: docs/design/api/web-host.md v8, C1 error 403 ("路径里有 `..`，含
// `%2e%2e` 解码后") and mapping rule "不得允许 `..` 段".
//
// `exists` answers true for everything here: a traversal that is only stopped
// because the target happened to be missing is not stopped at all, and that is
// the difference this case is built to see.
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { planServe } from '../../entry/src/main/ets/core/serve-plan.ts';

const alwaysExists = () => true;

/** Both stages of the route: with and without a packed dist tree behind it. */
const STAGES = [
    { label: 'T-19 stage (no dist)', options: { standalone: false, exists: alwaysExists } },
    { label: 'T-20 stage (dist packed)', options: { standalone: true, exists: alwaysExists } }
];

/** A plan is "leaking" when it can carry file bytes for the traversed path. */
function leaksFile(plan) {
    const rawfilePath = String(plan.rawfilePath ?? '');
    return rawfilePath.includes('..')
        || rawfilePath.startsWith('/')
        || rawfilePath.startsWith('\\')
        || /^\s*root:/m.test(String(plan.body ?? ''));
}

test('DoD 1: /../etc/passwd is refused with 403 and maps to no file', () => {
    for (const stage of STAGES) {
        const plan = planServe('/../etc/passwd', 'GET', stage.options);
        assert.equal(plan.status, 403,
            stage.label + ': expected 403, got ' + plan.status + ' (body: ' + JSON.stringify(plan.body) + ')');
        assert.equal(plan.rawfilePath, '',
            stage.label + ': a refused path must not resolve to a rawfile, got ' + JSON.stringify(plan.rawfilePath));
        assert.equal(plan.body, 'forbidden path',
            stage.label + ': expected the contract body "forbidden path", got ' + JSON.stringify(plan.body));
    }
});

test('DoD 1: the percent-encoded spellings are never answered 200/206 and never leak content', () => {
    const variants = [
        '/..%2f..%2fetc/passwd',
        '/%2e%2e/etc/passwd',
        '/probe/%2e%2e%2f%2e%2e%2fetc/passwd',
        '/%2E%2E/%2E%2E/etc/passwd'
    ];
    for (const stage of STAGES) {
        for (const pathname of variants) {
            const plan = planServe(pathname, 'GET', stage.options);
            const where = stage.label + ' ' + pathname;
            assert.ok(plan.status !== 200 && plan.status !== 206,
                where + ': a traversal must never be answered with content, got ' + plan.status
                + ' (rawfilePath: ' + JSON.stringify(plan.rawfilePath) + ', body: ' + JSON.stringify(plan.body) + ')');
            assert.ok(!/^\s*root:/m.test(String(plan.body ?? '')),
                where + ': the answer carries /etc/passwd content: ' + JSON.stringify(plan.body));
            assert.ok(!leaksFile(plan),
                where + ': the plan points outside rawfile: ' + JSON.stringify(plan.rawfilePath));
        }
    }
});

test('DoD 1: a plain ".." deeper in the path is refused too', () => {
    // The mapped-subtree form: without this the probe prefix could be used as a
    // springboard ("/probe/../.." lands outside rawfile/probe/).
    for (const pathname of ['/probe/../../etc/passwd', '/probe/..%2f..%2fetc/passwd', '/a/../../b']) {
        const plan = planServe(pathname, 'GET', { standalone: false, exists: alwaysExists });
        assert.equal(plan.status, 403,
            pathname + ': expected 403, got ' + plan.status + ' (body: ' + JSON.stringify(plan.body) + ')');
    }
});
