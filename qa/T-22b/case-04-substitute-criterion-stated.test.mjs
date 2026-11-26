// QA case T-22-4 (plan `M2-plan.md`, line 40).
// Traceability: T-22 DoD item 2 — "the page itself still does not scroll sideways", whose own wording
// is the measured value `document.documentElement.scrollWidth <= clientWidth`.
//
// What this proves, in one line: the evidence says honestly that the direct criterion could not be
// read on this device, states the criterion it used instead, and reports what that substitute scan
// found — rather than quietly claiming to have read a value it never read.
//
// Why the honesty is the thing being tested, and not the geometry: this machine has no CDP. The app
// never calls `setWebDebuggingAccess`, `param get web.debug.devtools` answers `false`, and `param set`
// is refused without permission (`T-21-fontsize.md` §2.3 records the `errNum 1001`). So there is no
// page-side JS channel, and `scrollWidth` / `getComputedStyle` cannot be read at all. A document that
// prints a number for them anyway is not a document with a rounding error — it is a document that
// invented its evidence, and every later reader trusts it.
//
// The evidence file lives in the job folder, which is not part of the repository's history. When it is
// reachable the assertions below read it; when it is not, the case says so with a diagnostic and
// falls back to the one half of the claim that is still checkable from the repository — that nothing
// in the overlay declares a size on the page itself, which is what would make the page wider than the
// viewport in the first place.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, '..', '..');
const OVERLAY_DIR = join(repoRoot, 'compatibility', 'overlay', 'standalone');

/** Where the evidence file may be, in order. Reading only; nothing is written. */
function evidencePaths() {
    const paths = [];
    if (process.env.QA_EVIDENCE_DIR) {
        paths.push(process.env.QA_EVIDENCE_DIR);
    }
    if (process.env.QA_DOCS_HOME) {
        paths.push(join(process.env.QA_DOCS_HOME, 'docs', 'evidence', 'M2'));
        paths.push(join(process.env.QA_DOCS_HOME, 'evidence', 'M2'));
    }
    paths.push(join(repoRoot, 'docs', 'evidence', 'M2'));
    // The job's own record of where its documents live (`qa/T-20` uses the same convention).
    try {
        const jobsDir = join(repoRoot, '.dsh-crew', 'jobs');
        for (const slug of readdirSync(jobsDir)) {
            const statePath = join(jobsDir, slug, 'state.json');
            if (!existsSync(statePath)) {
                continue;
            }
            const state = JSON.parse(readFileSync(statePath, 'utf8'));
            if (typeof state.docsHome === 'string' && state.docsHome.length > 0) {
                paths.push(join(state.docsHome, 'docs', 'evidence', 'M2'));
            }
        }
    } catch (error) {
        // No job folder in this tree.
    }
    // Last resort: the crew's default temporary location for a job's docs home.
    try {
        const slug = repoRoot.replace(/:/g, '').replace(/[\\/]+/g, '-').replace(/^-+/, '');
        const base = join(tmpdir(), 'dsh-crew', slug);
        for (const job of readdirSync(base)) {
            paths.push(join(base, job, 'docs', 'evidence', 'M2'));
        }
    } catch (error) {
        // Same as above.
    }
    return paths;
}

/**
 * The evidence file's text, or a failure naming every path tried.
 *
 * It fails rather than skips: `qa/gaps.md` G4 records that this job's evidence lives in the job folder,
 * which is not part of the repository's history, and that the cases reading it are **red** once it is
 * gone. Here the skip would be worse than usual — this case's whole subject is the honesty of that
 * document, and a green from a case that never opened it would be the same silent weakening the
 * document is being checked for.
 */
function readEvidenceOrFail(name) {
    const tried = evidencePaths().map((dir) => join(dir, name));
    for (const path of tried) {
        if (existsSync(path)) {
            return readFileSync(path, 'utf8');
        }
    }
    assert.fail('cannot find ' + name + '. Tried: ' + tried.join(' | ') +
        '. The evidence lives in the job folder, which is not part of the repository history; ' +
        'set QA_DOCS_HOME to that docs home to run this case again (qa/gaps.md G4 records this gap)');
}

function stripComments(css) {
    return css.replace(/\/\*[\s\S]*?\*\//g, ' ');
}

/** Every style rule as `{ selectors, declarations }`. */
function styleRules(css) {
    const text = stripComments(css);
    const rules = [];
    const stack = [];
    let prelude = '';
    for (const ch of text) {
        if (ch === '{') {
            const head = prelude.trim();
            prelude = '';
            if (head.startsWith('@')) {
                stack.push({ kind: 'at' });
            } else {
                const rule = { selectors: head.split(',').map((s) => s.trim()).filter(Boolean), declarations: '' };
                rules.push(rule);
                stack.push({ kind: 'rule', rule });
            }
            continue;
        }
        if (ch === '}') {
            stack.pop();
            prelude = '';
            continue;
        }
        const top = stack.length > 0 ? stack[stack.length - 1] : null;
        if (top && top.kind === 'rule') {
            top.rule.declarations += ch;
        } else {
            prelude += ch;
        }
    }
    return rules;
}

/** `[property, value]` pairs of one rule body. */
function declarations(rule) {
    return rule.declarations
        .split(';')
        .map((part) => part.trim())
        .filter(Boolean)
        .map((part) => {
            const colon = part.indexOf(':');
            return colon === -1 ? [part, ''] : [part.slice(0, colon).trim(), part.slice(colon + 1).trim()];
        });
}

/** Selectors that are the page rather than a block on it. */
function isPageLevel(selector) {
    const compact = selector.replace(/\s+/g, ' ').trim();
    return /^(?:html|body)(?:\.mobile(?:\.setup)?)?$/.test(compact) ||
        /(?:^|\s)(?:#root-widget|#root|#app)$/.test(compact);
}

test('DoD 2: nothing in the overlay gives the page itself a size', () => {
    // The fallback half, and it is not a substitute for the evidence: a `width: 100vw` or a
    // `min-width` on the root is the one way this overlay could make the page wider than the viewport.
    const offenders = [];
    for (const name of readdirSync(OVERLAY_DIR).filter((entry) => entry.endsWith('.css'))) {
        const path = join(OVERLAY_DIR, name);
        if (!statSync(path).isFile()) {
            continue;
        }
        for (const rule of styleRules(readFileSync(path, 'utf8'))) {
            const pageLevel = rule.selectors.filter(isPageLevel);
            if (pageLevel.length === 0) {
                continue;
            }
            for (const [property, value] of declarations(rule)) {
                if (/^(width|min-width|max-width)$/.test(property)) {
                    offenders.push(name + ': ' + pageLevel.join(', ') + ' { ' + property + ': ' + value + ' }');
                }
            }
        }
    }
    assert.deepEqual(offenders, [],
        'a size on the page root is what makes the page wider than the viewport, which is the very ' +
        'thing T-22 DoD 2 says must not happen: ' + offenders.join(' | '));
});

test('DoD 2: the evidence states why the direct criterion could not be read', () => {
    const text = readEvidenceOrFail('T-22-table.md');
    const flat = text.replace(/\s+/g, ' ');

    assert.equal(flat.includes('web.debug.devtools'), true,
        'the evidence must name the setting that is closed, or a reader cannot tell why the direct ' +
        'criterion was not used');
    assert.equal(flat.includes('false'), true, 'and it must give that setting\'s value');
    assert.equal(/CDP/.test(flat), true,
        'and it must say the debugging channel itself is what is missing');
    assert.equal(/\u6ca1\u6709[^\u3002]{0,60}(scrollWidth|getComputedStyle)/.test(flat), true,
        'the evidence must say in so many words that it did NOT read `scrollWidth` / `getComputedStyle`. ' +
        'A document that measures geometry without a page-side channel and does not say so reads as if it ' +
        'had read the computed style');
});

test('DoD 2: the evidence states the substitute criterion, not only its result', () => {
    const text = readEvidenceOrFail('T-22-table.md');
    const flat = text.replace(/\s+/g, ' ');

    assert.equal(flat.includes('scrollWidth <= clientWidth'), true,
        'the criterion the DoD asks for has to be quoted, so the substitute can be read against it');
    assert.equal(/\u7b49\u4ef7\u7269/.test(flat), true,
        'and the evidence must call the substitute an equivalent of it, not present it as the criterion');
    assert.equal(flat.includes('clientWidth'), true, 'the comparison has to keep `clientWidth` in view');

    // The scan result: the page scroll container's own bounds, in physical px, and the CSS width derived
    // from it. Without both, "the page does not scroll sideways" is a claim with no measurement behind it.
    assert.equal(flat.includes('[0,0][1320,2148]'), true,
        'the evidence must give the page scroll container\'s bounds as dumped');
    assert.equal(flat.includes('440 CSS'), true,
        'and the CSS width those bounds work out to, which is what `clientWidth` would have returned');
});

test('DoD 2: the evidence reports what the substitute scan found, including what overflows', () => {
    const text = readEvidenceOrFail('T-22-table.md');
    const flat = text.replace(/\s+/g, ' ');

    assert.equal(flat.includes('0..1320'), true,
        'the scan result has to say which range nothing may leave');
    assert.equal(flat.includes('36..1266'), true,
        'and it has to name the blocks that do reach the edge, i.e. the table figures');
    assert.equal(flat.includes('410 CSS'), true,
        'and give their width in CSS px, so a reader can see they stop at the note\'s own width');
});

test('DoD 2: no number is printed for a value this machine cannot read', () => {
    const text = readEvidenceOrFail('T-22-table.md');
    // The forgery this catches: `scrollWidth = 1280` or `scrollWidth: 1280` — a reading of a value the
    // device had no way to produce. The criterion may be quoted (it is, as `scrollWidth <= clientWidth`,
    // which compares against a name, not a number); it may not be answered.
    const forged = /scrollWidth\s*(?:[=:\uff1a]|<=|>=|\u2264|\u2265)\s*-?\d/.exec(text);
    assert.equal(forged, null,
        'the evidence prints a number for `scrollWidth`, which this device cannot read at all (no CDP): ' +
        (forged ? forged[0] : ''));
});
