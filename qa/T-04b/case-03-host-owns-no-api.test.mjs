// QA case T-04b/03 - task T-04, DoD 4 ("无 [HTTP] sw-missing" / "no [HTTP] sw-missing"), from the
// code side: the host must not answer channel A, and must say so in exactly one place.
//
// Traceability: T-04 DoD item 4 (the `[HTTP] sw-missing` diagnostic of contract §Rules 8).
//
// What it proves: `AssetHttpServer` asks "is this channel A?" exactly once, that single ask sits in
// the branch that has ALREADY refused the request, the diagnostic it writes exists exactly once in
// the whole host, the server holds no `/api` literal of its own (so the two copies cannot drift),
// and the request mapping is called from exactly one place.
//
// Why the placement matters and not just the count. `isChannelAPath` answers "should this be named
// in hilog", never "how should this be answered". A second call would be a branch of its own - the
// shape where the host starts answering `/api/...` itself - and the visible symptom is not an error
// but a page that looks perfect with every image broken. One call, in the 404 guard, cannot become
// that by accident.
//
// The `[HTTP] request` line is checked too, because T-04's DoD 3 and 4 are counted in hilog: if that
// line stopped carrying `status=` and `path=`, the counts in the evidence file would be counting
// nothing.
//
// Point QA_SUBJECT_ROOT at a copy of the repository to watch this case fail on a broken copy.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, '..', '..');
/** The subject tree: this repository, or a copy of it handed in by QA_SUBJECT_ROOT. */
const subjectRoot = process.env.QA_SUBJECT_ROOT ? resolve(process.env.QA_SUBJECT_ROOT) : repoRoot;

const hostDir = join(subjectRoot, 'entry', 'src', 'main', 'ets');
const serverPath = join(hostDir, 'host', 'AssetHttpServer.ets');

/**
 * Removes comments, leaving string and template literals alone.
 *
 * A plain regex cannot do this here: the server holds URLs and hilog formats in strings, and a strip
 * that starts at a `//` inside one deletes real code - which is how a source-reading check gets a
 * hole no reviewer sees.
 */
function stripComments(text) {
    let out = '';
    let quote = '';
    let i = 0;
    while (i < text.length) {
        const ch = text.charAt(i);
        const next = i + 1 < text.length ? text.charAt(i + 1) : '';
        if (quote !== '') {
            out += ch;
            if (ch === '\\') {
                out += next;
                i += 2;
                continue;
            }
            if (ch === quote) {
                quote = '';
            }
            i++;
            continue;
        }
        if (ch === '"' || ch === "'" || ch === '`') {
            quote = ch;
            out += ch;
            i++;
            continue;
        }
        if (ch === '/' && next === '/') {
            while (i < text.length && text.charAt(i) !== '\n') {
                i++;
            }
            continue;
        }
        if (ch === '/' && next === '*') {
            i += 2;
            while (i < text.length && !(text.charAt(i) === '*' && text.charAt(i + 1) === '/')) {
                if (text.charAt(i) === '\n') {
                    out += '\n';
                }
                i++;
            }
            i += 2;
            continue;
        }
        out += ch;
        i++;
    }
    return out;
}

/** The `{ ... }` block that starts at `openIndex`, braces balanced, string literals skipped. */
function blockAt(text, openIndex) {
    assert.equal(text.charAt(openIndex), '{', 'blockAt was not given an opening brace');
    let depth = 0;
    let quote = '';
    for (let i = openIndex; i < text.length; i++) {
        const ch = text.charAt(i);
        if (quote !== '') {
            if (ch === '\\') {
                i++;
            } else if (ch === quote) {
                quote = '';
            }
            continue;
        }
        if (ch === '"' || ch === "'" || ch === '`') {
            quote = ch;
            continue;
        }
        if (ch === '{') {
            depth++;
        } else if (ch === '}') {
            depth--;
            if (depth === 0) {
                return text.substring(openIndex, i + 1);
            }
        }
    }
    assert.fail('the block starting at offset ' + openIndex + ' never closes');
}

function serverCode() {
    assert.ok(existsSync(serverPath), 'the loopback server is missing: ' + serverPath);
    const raw = readFileSync(serverPath, 'utf8');
    assert.ok(raw.length > 1000, 'the loopback server looks truncated: ' + serverPath);
    return stripComments(raw);
}

/** Every `.ts` / `.ets` file of the host, skipping build output. */
function hostSources() {
    const out = [];
    const walk = (dir) => {
        if (!existsSync(dir)) {
            return;
        }
        for (const entry of readdirSync(dir, { withFileTypes: true })) {
            const full = join(dir, entry.name);
            if (entry.isDirectory()) {
                if (entry.name !== 'node_modules' && entry.name !== 'build' && entry.name !== '.hvigor') {
                    walk(full);
                }
            } else if (/\.(ts|ets)$/.test(entry.name) && statSync(full).size < 4 * 1024 * 1024) {
                out.push(full);
            }
        }
    };
    walk(hostDir);
    return out;
}

// ---------------------------------------------------------------------------
// The one ask, in the guard that has already refused the request
// ---------------------------------------------------------------------------

test('T-04 DoD 4: isChannelAPath() is called exactly once in the whole server', () => {
    const code = serverCode();
    const calls = [...code.matchAll(/isChannelAPath\s*\(/g)];
    assert.equal(calls.length, 1,
        'the server asks "is this channel A?" ' + calls.length + ' time(s). It must ask once, where it '
        + 'writes the [HTTP] sw-missing diagnostic: a second ask is a branch of its own, which is the '
        + 'shape in which the host starts answering /api/... itself. Answering it looks like a working '
        + 'page and breaks every image.');
});

test('T-04 DoD 4: that one ask sits inside the plan.status === STATUS_NOT_FOUND guard', () => {
    const code = serverCode();

    // The whole condition, matched as one statement so "somewhere nearby" cannot pass.
    const guard = /if\s*\(\s*plan\s*\.\s*status\s*===\s*STATUS_NOT_FOUND\s*&&\s*isChannelAPath\s*\(\s*target\s*\)\s*\)\s*\{/;
    const match = guard.exec(code);
    assert.ok(match !== null,
        'the single isChannelAPath() call is not the statement '
        + '`if (plan.status === STATUS_NOT_FOUND && isChannelAPath(target))`. It may describe a request '
        + 'the host has ALREADY refused, and nothing else - otherwise the diagnostic can appear beside '
        + 'a request that was served.');

    const body = blockAt(code, match.index + match[0].length - 1);
    assert.match(body, /sw-missing/,
        'the guarded block does not write the [HTTP] sw-missing line: ' + body.trim());
    assert.match(body, /console\s*\.\s*error/,
        'the [HTTP] sw-missing line must be an error-level log, because that is the level the evidence '
        + 'file greps: ' + body.trim());
    assert.match(body, /safeLogText\s*\(/,
        'the target is written into hilog without safeLogText(): a CR/LF in the request line would '
        + 'forge a second hilog line, and the sw-missing count is part of this task\'s evidence.');
});

test('T-04 DoD 4: the diagnostic exists exactly once in the whole host, and the server holds no /api literal', () => {
    const code = serverCode();

    const inServer = [...code.matchAll(/sw-missing/g)].length;
    assert.equal(inServer, 1,
        'AssetHttpServer holds ' + inServer + ' [HTTP] sw-missing mention(s). Exactly one: that line '
        + 'is the machine clue DoD 4 counts in hilog, so a second copy (or none) makes the count '
        + 'meaningless.');

    const everywhere = [];
    for (const file of hostSources()) {
        const text = stripComments(readFileSync(file, 'utf8'));
        const hits = [...text.matchAll(/sw-missing/g)].length;
        if (hits > 0) {
            everywhere.push(relative(subjectRoot, file).replace(/\\/g, '/') + ':' + hits);
        }
    }
    assert.deepEqual(everywhere, ['entry/src/main/ets/host/AssetHttpServer.ets:1'],
        'the [HTTP] sw-missing diagnostic must live in one file, once: ' + JSON.stringify(everywhere));

    const literals = [...code.matchAll(/["']\/api/g)];
    assert.equal(literals.length, 0,
        'the server holds its own "/api" literal: ' + literals.map((m) => m[0]).join(', ') + '. The '
        + 'path test lives in serve-plan.ts (isChannelAPath) so that the answer and the diagnostic '
        + 'cannot drift apart.');
});

test('T-04 DoD 4: the request mapping is called from exactly one place', () => {
    const code = serverCode();
    const calls = [...code.matchAll(/planServe\s*\(/g)];
    assert.equal(calls.length, 1,
        'planServe() is called ' + calls.length + ' time(s). One copy of the mapping rules: a second '
        + 'call site is a second set of answers to the same question.');
});

// ---------------------------------------------------------------------------
// The measurement the hilog counts stand on
// ---------------------------------------------------------------------------

test('T-04 DoD 3/4: the [HTTP] request line carries the path and the status the counts are taken from', () => {
    const code = serverCode();

    // The one line the evidence file greps to answer "did any /api request reach the host, and was
    // any of them a 404". If it stops carrying `path=` or `status=`, the count in hilog silently
    // becomes "0 because nobody can see anything".
    assert.match(code, /\[HTTP\]\s*request\b/,
        'the server no longer writes an [HTTP] request line at all');
    assert.match(code, /'\[HTTP\] request n='/,
        'the [HTTP] request line changed shape: the evidence file greps "[HTTP] request"');
    assert.match(code, /path='\s*\+/,
        'the [HTTP] request line no longer writes `path=`: "no /api request reached the host" would '
        + 'then be unfalsifiable');
    assert.match(code, /status='\s*\+/,
        'the [HTTP] request line no longer writes `status=`: "no 404 for /api" would then be '
        + 'unfalsifiable');

    // And the answer itself reaches the network as the planned status, not as a fixed one.
    const sends = [...code.matchAll(/sendBytes\s*\(\s*connection\s*,\s*method\s*,\s*plan\s*\.\s*status/g)];
    assert.equal(sends.length, 1,
        'the response must be sent with plan.status (found ' + sends.length + ' such call). A fixed '
        + 'status would make every plan above decorative.');
});
