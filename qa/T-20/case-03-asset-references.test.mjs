// QA case T-20-3 — traces to T-20 DoD item 2 in tasks.md v10
// ("产物齐全": every static asset `index.html` references is really in the dist).
//
// It proves: every `src=` / `href=` value of the packed `index.html` (ignoring `http:`,
// `https:`, `data:` and `#`) resolves to an existing file under
// `entry/src/main/resources/rawfile/standalone/`. A missing file here is the difference
// between "a page came up" and "the app came up": ArkWeb renders the HTML and silently
// fails the one chunk that is not there.
//
// The extraction rule is the one M1-plan.md T-20-3 names, kept literal on purpose - the
// set of references this case resolves is not widened or narrowed by this file.
//
// Paths come from this file's own location, so the working directory is irrelevant.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, '..', '..');
const DIST_REL = 'entry/src/main/resources/rawfile/standalone';
const distDir = join(repoRoot, 'entry', 'src', 'main', 'resources', 'rawfile', 'standalone');
const indexPath = join(distDir, 'index.html');

const MISSING_DIST = 'no dist entry point at ' + indexPath
    + ' - T-20 DoD 2 cannot be checked without the packed bundle (this case fails instead of skipping)';

const IGNORED_PREFIXES = ['http:', 'https:', 'data:', '#'];

/** Every static reference `index.html` makes, in the order it makes them. */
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

/** The reference without its query string or fragment, which do not name a file. */
function filePart(reference) {
    return reference.split('#')[0].split('?')[0];
}

test('DoD 2: every static reference of index.html exists in rawfile/standalone/', (t) => {
    assert.ok(existsSync(indexPath), MISSING_DIST);

    const references = staticReferences(readFileSync(indexPath, 'utf8'));
    assert.ok(references.length > 0,
        'index.html makes no static reference at all - the extraction found nothing to check, '
        + 'which means this case would pass without testing anything');

    const missing = [];
    for (const reference of references) {
        const target = resolve(distDir, filePart(reference));
        const inside = !relative(distDir, target).startsWith('..');
        if (!inside) {
            missing.push(reference + ' -> escapes ' + DIST_REL + ' (' + target + ')');
            continue;
        }
        if (!existsSync(target)) {
            missing.push(reference + ' -> ' + relative(repoRoot, target) + ' does not exist');
        }
    }

    t.diagnostic('checked ' + references.length + ' reference(s) of index.html: ' + references.join(', '));
    assert.deepEqual(missing, [],
        'these references of index.html would 404 on the running server:\n' + missing.join('\n'));
});
