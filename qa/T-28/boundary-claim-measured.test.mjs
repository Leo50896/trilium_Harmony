// Unit case T-28 - the boundary claim the code was making, after the device measured it (M4 review).
//
// `docs/design/api/web-nativekit.md` §Security says the proxy is limited to
// `http://127.0.0.1:19281`, and both files that build that limit described it as a boundary a remote
// iframe cannot cross ("the loopback origin is the only document this app serves itself"). The device
// said something narrower, and the evidence file `docs/evidence/M4/T-12-clipboard.md` §2.4 recorded it:
//
//   - a `srcdoc` frame with `sandbox="allow-scripts"` (an opaque origin by the spec) DID get
//     `__kitProxy` and `call`, because ArkWeb records the frame's URL as the parent page's and so the
//     frame matched the list;
//   - a frame that inherits the parent's URL - `srcdoc` / `about:blank` - is therefore NOT outside the
//     boundary;
//   - a real remote `src` document was never measured on this device: there is no second HTTP server on
//     it and no third-party page would run our probe.
//
// So the comments may not claim the boundary holds. They have to carry the measured conclusion, in the
// two files a reader of this code opens: `core/kit-shape.ts` (where the permission string is built) and
// `host/KitRouter.ets` (where it is handed to `registerJavaScriptProxy`). An over-claim in a comment is
// how the next reviewer signs off a hole.
//
// The comments are English, like every other comment in the code, and this case looks for the facts
// rather than for a sentence: the two frame kinds, and the admission that the remote document is
// unverified.
//
// Red first: neither file mentioned `srcdoc` or `about:blank`, and `kit-shape.ts` still said the
// loopback origin was "the only document this app serves itself".
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, '..', '..');
const etsRoot = join(repoRoot, 'entry', 'src', 'main', 'ets');
const kitShapePath = join(etsRoot, 'core', 'kit-shape.ts');
const routerPath = join(etsRoot, 'host', 'KitRouter.ets');

/** The two files, as they are written - comments and all, because the comment IS the subject here. */
const kitShape = readFileSync(kitShapePath, 'utf8');
const router = readFileSync(routerPath, 'utf8');

/** Whether one file states what the device measured. */
function assertMeasuredConclusion(text, where) {
    assert.match(text, /srcdoc/, where + ' must name the frame kind the device watched get the proxy');
    assert.match(text, /about:blank/, where + ' must name the other frame that inherits the parent URL');
    assert.match(text, /(inherit|inherits|parent page's URL)/i,
        where + ' must say WHY those frames match: they inherit the parent page\'s URL');
    assert.match(text, /(unverified|not verified|未验证)/i,
        where + ' must say the remote document was not measured - that half is an inference, not a result');
}

test('T-28 §3: kit-shape.ts states the measured conclusion, and stops claiming a closed boundary', () => {
    assertMeasuredConclusion(kitShape, 'core/kit-shape.ts');
    assert.equal(/only document this app serves itself/i.test(kitShape), false,
        'the old sentence claimed the loopback origin was the only document that could reach the proxy: ' +
        'the device measured a srcdoc frame reaching it, so that claim has to go');
});

test('T-28 §3: KitRouter.ets states the same measured conclusion at the call site', () => {
    assertMeasuredConclusion(router, 'host/KitRouter.ets');
});

test('T-28 §3: the permission itself is unchanged - a comment is not a policy', () => {
    // The fix for the review is the words, not the list: narrowing the list to fewer documents would
    // break the app (its own page is the one that must reach the proxy), and nothing on the device said
    // where to draw a tighter line. The string stays one loopback entry, built from the port.
    assert.match(kitShape, /javascriptProxyPermission/, 'the SDK shape is still the one shipped');
    assert.match(kitShape, /"127\.0\.0\.1"/, 'the host is still the loopback address');
    assert.match(router, /proxyPermission\s*\(\s*LOOPBACK_PORT\s*\)/,
        'and the router still builds it from the loopback port, not from a literal');
});
