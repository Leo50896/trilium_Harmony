// QA case T-20-7 — traces to T-20 DoD item 8 in tasks.md v10
// ("这次转绿同时抓出了 MIME 表缺 `.ico` / `.webmanifest` 两行，已在 web-host.md v8 与
// `serve-plan.ts` 补上").
//
// It proves: the HTTP route's MIME table really answers `.ico` with an icon type
// (`image/x-icon`, or the older `image/vnd.microsoft.icon`) and `.webmanifest` with
// `application/manifest+json`. Those are the two rows whose absence made the T-01
// cross-check red: `index.html` references `favicon.ico` and `manifest.webmanifest`, and
// without a row both arrive as `application/octet-stream` — served with status 200, which
// is why nothing looks wrong.
//
// MIME source: contract `docs/design/api/web-host.md` v8 (the closed table), answered by
// `entry/src/main/ets/core/serve-plan.ts` — the file the contract test imports.
//
// The case reads the table through the exported function instead of scanning the source
// text, so a table that is present but not reached by the lookup still fails here.
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { mimeTypeFor } from '../../entry/src/main/ets/core/serve-plan.ts';

const FALLBACK = 'application/octet-stream';
const ICON_TYPES = ['image/x-icon', 'image/vnd.microsoft.icon'];

test('DoD 8: the MIME table maps .ico to an icon type', () => {
    const mime = mimeTypeFor('standalone/favicon.ico');
    assert.notEqual(mime, FALLBACK,
        '.ico falls into the octet-stream hole: index.html references favicon.ico, and a 200 answer with '
        + 'application/octet-stream is the failure T-01\'s cross-check caught (contract web-host.md v8 added this row)');
    assert.ok(ICON_TYPES.some((type) => mime.includes(type)),
        '.ico is mapped to "' + mime + '", which is neither image/x-icon nor image/vnd.microsoft.icon');
});

test('DoD 8: the MIME table maps .webmanifest to application/manifest+json', () => {
    const mime = mimeTypeFor('standalone/manifest.webmanifest');
    assert.notEqual(mime, FALLBACK,
        '.webmanifest falls into the octet-stream hole: index.html references manifest.webmanifest, and the '
        + 'browser then ignores the manifest silently (contract web-host.md v8 added this row)');
    assert.ok(mime.includes('application/manifest+json'),
        '.webmanifest is mapped to "' + mime + '", which is not application/manifest+json');
});
