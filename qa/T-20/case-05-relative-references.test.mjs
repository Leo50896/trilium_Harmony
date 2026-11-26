// QA case T-20-5 — traces to T-20 DoD item 2 in tasks.md v10
// ("`index.html` 相对路径不以 `/` 开头").
//
// It proves: none of the static references `index.html` makes starts with `/`. Under the
// loopback server a leading `/` does not mean "next to this page", it means "the root of
// this origin" - and the root is the whole dist tree, not `rawfile/standalone/` - so a
// `/src/...` reference reaches the server as a path it resolves elsewhere and the asset
// 404s. The page still renders; it renders broken. `http(s)://`, `data:` and `#` are not
// paths on this origin, so they are not counted.
//
// This is the same extraction as case T-20-3, applied to a different question on purpose:
// one case asks "is it there", this one asks "is it spelled so the server can find it".
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, '..', '..');
const indexPath = join(repoRoot, 'entry', 'src', 'main', 'resources', 'rawfile', 'standalone', 'index.html');

const MISSING_DIST = 'no dist entry point at ' + indexPath
    + ' - T-20 DoD 2 cannot be checked without the packed bundle (this case fails instead of skipping)';

const IGNORED_PREFIXES = ['http:', 'https:', 'data:', '#'];

function staticReferences(html) {
    const found = [];
    const pattern = /(?:src|href)\s*=\s*(?:"([^"]+)"|'([^']+)')/g;
    let match = pattern.exec(html);
    while (match !== null) {
        const value = (match[1] ?? match[2] ?? '').trim();
        if (value.length > 0 && !IGNORED_PREFIXES.some((prefix) => value.startsWith(prefix))) {
            found.push(value);
        }
        match = pattern.exec(html);
    }
    return found;
}

test('DoD 2: no static reference of index.html starts with "/"', (t) => {
    assert.ok(existsSync(indexPath), MISSING_DIST);

    const references = staticReferences(readFileSync(indexPath, 'utf8'));
    assert.ok(references.length > 0,
        'index.html makes no static reference at all - with an empty set this case would pass '
        + 'without testing anything, so it fails instead');

    const absolute = references.filter((reference) => reference.startsWith('/'));
    t.diagnostic('checked ' + references.length + ' reference(s); absolute: ' + absolute.length);
    assert.deepEqual(absolute, [],
        'index.html must reference its assets with relative paths only; these start with "/" and would be '
        + 'resolved from the server root instead of rawfile/standalone/:\n' + absolute.join('\n'));
});
