// T-19 DoD item 1 (case list item 3) — proves: a path that is not in the rawfile
// tree answers 404, not 200 and not 500. Contract: docs/design/api/web-host.md v8,
// C1 error 404 (`not found: <path>`, `text/plain; charset=utf-8`, never `didFail`).
//
// The name is random on purpose: a fixed one ("/nope.js") could start matching a
// real shipped file the day somebody adds it, and the case would go red for a
// reason that has nothing to do with the mapping. The same options are also run
// against a file that IS shipped, so "everything answers 404" cannot pass.
//
// **T-23 changed the default of `probeServed` - it is fail-closed now, and this
// file must not be read as "omitted means served".** Both the 404 checks and the
// control need the probe subtree to be mapped, otherwise "absent file" and
// "probe not served" become the same 404 and the case proves nothing; so the
// stage passes `probeServed: true` explicitly.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { planServe } from '../../entry/src/main/ets/core/serve-plan.ts';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, '..', '..');
const rawfileDir = join(repoRoot, 'entry', 'src', 'main', 'resources', 'rawfile');

/** One unique name per test run, so it can never collide with a shipped rawfile. */
const missingName = 'nope-qa-' + randomUUID() + '.js';
const missingPath = '/probe/' + missingName;

function realRawfileStage() {
    return {
        standalone: false,
        // T-23：默认 fail-closed，只有显式 true 才服务探针子树。
        probeServed: true,
        exists: (rawfilePath) => existsSync(join(rawfileDir, rawfilePath))
    };
}

test('DoD 1: a random missing path answers 404 and names it', () => {
    // Precondition: the name really is absent from the shipped tree, otherwise
    // this test would be asserting nothing.
    assert.equal(existsSync(join(rawfileDir, 'probe', missingName)), false,
        'the random name ' + missingName + ' unexpectedly exists in rawfile/probe/');

    const plan = planServe(missingPath, 'GET', realRawfileStage());
    assert.equal(plan.status, 404,
        'expected 404 for ' + missingPath + ', got ' + plan.status + ' (body: ' + JSON.stringify(plan.body) + ')');
    assert.equal(plan.body, 'not found: ' + missingPath,
        'the 404 body must name the requested path (contract C1 404 row), got ' + JSON.stringify(plan.body));
    assert.match(String(plan.mimeType), /^text\/plain/,
        'a 404 is text/plain, got ' + JSON.stringify(plan.mimeType));
    assert.equal(plan.rawfilePath, '', 'a 404 maps to no rawfile, got ' + JSON.stringify(plan.rawfilePath));
});

test('DoD 1: the missing-path answer is 404, never 200 and never 500', () => {
    // Spelled out separately from the equality above because 500 is the failure
    // that hurts: a mapping that throws on an absent file looks like an internal
    // error on the device and buries the real cause.
    const plan = planServe(missingPath, 'GET', realRawfileStage());
    assert.notEqual(plan.status, 200, 'a missing file must not be served: ' + JSON.stringify(plan.body));
    assert.notEqual(plan.status, 500, 'a missing file is not an internal error: ' + JSON.stringify(plan.body));
    assert.equal(plan.status, 404);
});

test('DoD 1 control: the same options do serve the probe page', () => {
    // Without this control, a mapping that answers 404 to everything would pass
    // the two tests above while the page is broken.
    const plan = planServe('/probe/index.html', 'GET', realRawfileStage());
    assert.equal(plan.status, 200,
        'the control path /probe/index.html answered ' + plan.status + ', so the 404 above proves nothing');
    assert.equal(plan.rawfilePath, 'probe/index.html');
});
