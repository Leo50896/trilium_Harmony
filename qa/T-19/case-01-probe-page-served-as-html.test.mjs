// T-19 DoD item 1 (case list item 1) — proves: the loopback server's request
// planning maps `/probe/index.html` onto `rawfile/probe/index.html` and answers
// `200` with a `text/html` Content-Type, so the probe page can really be loaded
// over loopback. Contract: docs/design/api/web-host.md v8, C1 mapping rule ① and
// the MIME table (`.html` -> `text/html; charset=utf-8`).
//
// The `exists` callback is wired to the real rawfile tree on purpose: a planning
// function that maps correctly but whose target file is absent would answer 404
// here, and "maps to a file that is not shipped" is exactly the defect this row
// has to catch.
//
// **T-23 changed the default of `probeServed` - this file must not be read as
// "omitted means served".** The flag is fail-closed now: the product never serves
// `/probe/**`, so only an explicit `true` serves it. The T-19 stage is the one
// caller that says so on purpose, which is why `probeStage()` passes it below.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { planServe } from '../../entry/src/main/ets/core/serve-plan.ts';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, '..', '..');
const rawfileDir = join(repoRoot, 'entry', 'src', 'main', 'resources', 'rawfile');

/** The T-19 stage: no dist is packed in yet, the probe subtree is all there is. */
function probeStage() {
    return {
        standalone: false,
        // T-23：默认 fail-closed，只有显式 true 才服务探针子树。T-19 阶段就是那个显式请求者。
        probeServed: true,
        exists: (rawfilePath) => existsSync(join(rawfileDir, rawfilePath))
    };
}

test('DoD 1: /probe/index.html answers 200 with a text/html Content-Type', () => {
    const plan = planServe('/probe/index.html', 'GET', probeStage());

    assert.equal(plan.status, 200,
        'expected 200 for /probe/index.html, got ' + plan.status + ' (body: ' + JSON.stringify(plan.body) + ')');

    // The plan says "contains text/html"; the contract row fixes the whole string.
    // Both are checked, because a Content-Type of "text/htmlx" would pass a loose
    // "contains" and still break the page.
    assert.match(String(plan.mimeType), /text\/html/,
        'Content-Type must be text/html, got ' + JSON.stringify(plan.mimeType));
    assert.match(String(plan.mimeType), /^text\/html(;\s*charset=utf-8)?$/,
        'Content-Type must be exactly "text/html" or "text/html; charset=utf-8", got ' + JSON.stringify(plan.mimeType));
});

test('DoD 1: the mapping lands in the probe subtree, not in the dist tree', () => {
    const plan = planServe('/probe/index.html', 'GET', probeStage());
    // C1 rule ① comes before every dist rule, so probe assets keep being served
    // from rawfile/probe/ once T-20 packs a standalone/ tree beside them.
    assert.equal(plan.rawfilePath, 'probe/index.html',
        'expected rawfilePath "probe/index.html", got ' + JSON.stringify(plan.rawfilePath));
    assert.equal(plan.body, '', 'a 200 answer streams the file, so its body must stay empty');
});

test('DoD 1: a query string does not change the answer', () => {
    // The host navigates with "?mobile"; C1 says the query string is ignored, so
    // a mapping that compared the raw target would 404 on the real entry URL.
    const plain = planServe('/probe/index.html', 'GET', probeStage());
    const queried = planServe('/probe/index.html?mobile', 'GET', probeStage());
    assert.equal(queried.status, plain.status, 'status changed once a query string was appended');
    assert.equal(queried.status, 200);
    assert.equal(queried.rawfilePath, plain.rawfilePath);
    assert.equal(queried.mimeType, plain.mimeType);
});
