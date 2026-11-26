// QA case T-09b-07 (M3 round).
// Traceability: **T-09 DoD item 2** — "**没有 `rawPost`**（两文件 `grep rawPost` 0 命中）", and DoD 8's
//   second half (「不含另两个全局的赋值」) — the ownership rule of `web-network.md` B0.2:
//   `window.__triliumHost` is the host's, `window.__triliumHostApi` is this file's, and
//   `window.triliumRequestBridge` belongs to nobody (ADR 0006 v4).
//
// What this proves, in one line: on the **code** side of the three files T-09 and T-08 touch, the name
// `rawPost` does not appear and the name `triliumRequestBridge` is never assigned — so the transport
// surface the contract pins is the only one there is.
//
// Why "on the code side" has to be said out loud: `Index.ets:73` mentions `rawPost` **in a comment**,
// explaining why it is absent. A literal `grep rawPost` over that file returns 1, so DoD 2's wording
// ("0 命中") is not literally achievable while that comment stands. This case strips comments first and
// says so, and the report raises the wording with the PM rather than editing the DoD item.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, '..', '..');

/** The three files this task's surface spans (its own row names the first two; `Index.ets` is shared). */
const FILES = {
    glue: join(repoRoot, 'compatibility', 'overlay', 'standalone', '30-bridge-http.js'),
    runtime: join(repoRoot, 'entry', 'src', 'main', 'ets', 'host', 'HostRuntime.ets'),
    page: join(repoRoot, 'entry', 'src', 'main', 'ets', 'pages', 'Index.ets')
};

function source(path) {
    assert.ok(existsSync(path), 'the file is missing: ' + path);
    return readFileSync(path, 'utf8');
}

/**
 * The same text with comments blanked out — `/* … *\/`, `// …`, and ArkTS's own doc comments, which are
 * the same two forms. Line structure is kept so a failure can still name a line.
 */
function codeOnly(text) {
    return text
        .replace(/\/\*[\s\S]*?\*\//g, (comment) => comment.replace(/[^\n]/g, ' '))
        .split(/\r?\n/)
        .map((line) => {
            const at = line.indexOf('//');
            // A `//` inside a string literal would be a false cut; none of the three files builds a URL
            // that way on a line whose code matters, and the assertions below are about absent names.
            return at < 0 ? line : line.slice(0, at);
        })
        .join('\n');
}

test('T-09 DoD 2: `rawPost` does not appear in the code of the three files', () => {
    const offenders = [];
    for (const [label, path] of Object.entries(FILES)) {
        const lines = codeOnly(source(path)).split(/\r?\n/);
        lines.forEach((line, index) => {
            if (line.includes('rawPost')) {
                offenders.push(label + ':' + (index + 1) + ' ' + line.trim());
            }
        });
    }
    assert.deepEqual(offenders, [],
        '`rawPost` is the method the contract says nobody calls; a call to it here would be a second ' +
        'transport with its own semantics: ' + offenders.join(' | '));
});

test('T-09 DoD 2: the comment that explains its absence is still there, so the check is not vacuous', () => {
    // This is the guard on the case above: if the explanation disappeared, the next reader would add
    // `rawPost` back without ever learning why it is not there. It also proves the comment-skipping
    // above is doing real work, because the raw file does contain the word.
    const raw = source(FILES.page);
    assert.equal(raw.includes('rawPost'), true,
        'Index.ets is expected to mention `rawPost` in a comment (line 73); if that changed, the ' +
        'comment-skipping above may now be hiding a real hit and this case must be re-read');
    assert.equal(codeOnly(raw).includes('rawPost'), false,
        'and never in its code');
});

test('T-09 DoD 8: `triliumRequestBridge` is never created or assigned', () => {
    // ADR 0006 v4: upstream `main.ts` reads this global to pick the native request bridge, and that path
    // calls `removeStaleServiceWorkers()`, which unregisters the service worker that answers the local
    // API prefix (ADR 0009). One assignment here and the whole app stops loading from the loopback.
    for (const [label, path] of Object.entries(FILES)) {
        const code = codeOnly(source(path));
        const assignments = code.split(/\r?\n/)
            .map((line, index) => ({ line: line, number: index + 1 }))
            .filter((entry) => /triliumRequestBridge\s*=(?!=)/.test(entry.line));
        assert.deepEqual(assignments.map((entry) => label + ':' + entry.number + ' ' + entry.line.trim()), [],
            label + ' assigns triliumRequestBridge; that name belongs to nobody, and creating it makes ' +
            'upstream take the removeStaleServiceWorkers() path, which unregisters the service worker ' +
            'that answers the local API prefix (ADR 0009)');
    }
});

test('T-09 DoD 8: the glue creates `__triliumHostApi` and does not create the host\'s own object', () => {
    const code = codeOnly(source(FILES.glue));
    assert.equal(/window\s*\.\s*__triliumHostApi\s*=/.test(code), true,
        'this file is the one that creates window.__triliumHostApi (B0.2)');
    assert.equal(/window\s*\.\s*__triliumHost\s*=[^=]/.test(code), false,
        'window.__triliumHost is injected by Index.ets\'s javaScriptProxy attribute; a second creator ' +
        'would race the host for the name');
    assert.equal(/window\s*\.\s*__triliumHostDeliver\s*=[^=]/.test(code), true,
        'and the shared delivery point is created here — once, guarded, never reassigned');
});

test('T-09 DoD 1: `HostRuntime.ets` never calls `registerJavaScriptProxy`', () => {
    // DoD 1's negative half. The positive half (the attribute in Index.ets) is case-08.
    const lines = codeOnly(source(FILES.runtime)).split(/\r?\n/);
    const offenders = [];
    lines.forEach((line, index) => {
        if (line.includes('registerJavaScriptProxy')) {
            offenders.push((index + 1) + ': ' + line.trim());
        }
    });
    assert.deepEqual(offenders, [],
        'the proxy is registered by the ATTRIBUTE in Index.ets; measured on the device the controller ' +
        'call dispatched the async method and handed the page a number instead of the answer ' +
        '(Index.ets:68-77). A second registration here is the defect that choice was made to avoid: ' +
        offenders.join(' | '));
});
