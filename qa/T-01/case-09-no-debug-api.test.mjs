// QA case C-09 - task T-01, DoD item 7 ("不新增外部可达面：grep -rn
// "setWebDebuggingAccess\|webDebug\|devtools" entry/src/main/ets 零命中"), wording in
// `docs/tasks/tasks.md` T-01's DoD section.
// Proves: `entry/src/main/ets` contains no reference to ArkWeb's remote debugging API, in any case
// spelling - the measurement reads computed styles through `runJavaScriptExt`, not through a
// debugging channel (ADR 0001), and a debug socket would be an externally reachable surface the
// M0 gate forbids.
//
// The DoD names one grep; this case walks the same directory from Node so it also works on a
// machine without `grep`, and it runs the pattern twice - once as written, once case-insensitively
// - because `webDebug`/`WebDebug`/`DEVTOOLS` are the same API to a reader and only one of them is
// caught by a case-sensitive search.
//
// Read-only: no device, no build, no network, nothing written.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, '..', '..');
const ETS_ROOT = resolve(repoRoot, 'entry', 'src', 'main', 'ets');

/** The pattern the DoD writes, with each alternative kept separate so a hit can be named. */
const AS_WRITTEN = /setWebDebuggingAccess|webDebug|devtools/;
const ANY_CASE = /setWebDebuggingAccess|webDebug|devtools/gi;

function walk(dir) {
    const files = [];
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const full = join(dir, entry.name);
        if (entry.isDirectory()) {
            files.push(...walk(full));
        } else if (entry.isFile()) {
            files.push(full);
        }
    }
    return files;
}

function hitsFor(pattern) {
    const hits = [];
    for (const file of walk(ETS_ROOT)) {
        const text = readFileSync(file, 'utf8');
        const lines = text.split(/\r?\n/);
        lines.forEach((line, index) => {
            pattern.lastIndex = 0;
            if (pattern.test(line)) {
                hits.push(relative(repoRoot, file).replace(/\\/g, '/') + ':' + (index + 1) + ': ' + line.trim());
            }
        });
    }
    return hits;
}

test('T-01 DoD 7: no remote-debugging API is referenced from entry/src/main/ets', () => {
    assert.ok(statSync(ETS_ROOT).isDirectory(), 'the directory the DoD names exists: ' + ETS_ROOT);

    const files = walk(ETS_ROOT);
    // A scan that read no file would pass for the wrong reason; T-01's own task row names four of
    // the files that must be there.
    assert.ok(files.length >= 20, 'the scan really read the tree, got ' + files.length + ' file(s)');
    for (const name of ['core/page-report.ts', 'host/PageReport.ets', 'host/HostRuntime.ets']) {
        assert.ok(files.some((file) => relative(repoRoot, file).replace(/\\/g, '/').endsWith('ets/' + name)),
            'the scan reached entry/src/main/ets/' + name);
    }

    const exact = hitsFor(AS_WRITTEN);
    assert.deepEqual(exact, [], 'setWebDebuggingAccess / webDebug / devtools, as the DoD writes them: zero hits.'
        + '\n' + exact.join('\n'));

    const anyCase = hitsFor(ANY_CASE);
    assert.deepEqual(anyCase, [], 'and zero hits again with the case ignored (WebDebug, DEVTOOLS, ...).'
        + '\n' + anyCase.join('\n'));

    console.log('# T-01 DoD 7 scan: ' + files.length + ' file(s) under entry/src/main/ets, 0 hit(s) in both spellings');
});
