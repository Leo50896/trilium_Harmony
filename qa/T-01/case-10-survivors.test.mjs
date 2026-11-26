// QA case C-10 - task T-01, DoD item 6 (first half), wording in `docs/tasks/tasks.md` T-01's DoD
// section: "该留的都还在：`core/kit-shape.ts` 仍导出 `E_CANCELLED`；`proxyPermission`、`AnswerBook`、
// `firstAnswerBounded`、`MAX_ANSWERED_IDS`、`MAX_ANSWER_CHARS` 一个不少".
// Proves: the six names the biometric-lock removal had to leave alone are still declared as exports
// of `entry/src/main/ets/core/kit-shape.ts`, read out of the file's text as its export surface - not
// "it imports fine", and not "the name appears somewhere in the file".
//
// Why `E_CANCELLED` must survive (this is the one that is easy to get wrong): it is `pickImage`'s
// error name, not the lock's. `host/kit/PickImage.ets:12` imports it and `:98` answers with it when
// the user closes the camera or album picker without a picture. It is NOT `share`'s and it has
// nothing to do with `authenticate`; an earlier version of a document said otherwise.
//
// Why the export surface and not a substring: `E_CANCELLED`, `AnswerBook` and `firstAnswerBounded`
// all appear in this file's own prose as well as in its code (the header comment names
// `E_CANCELLED` while explaining what left the vocabulary). A `text.includes(name)` check would
// therefore stay green with the declaration deleted. The scan below is anchored on `export`, so a
// name that survives only inside a comment is red.
//
// This is a "still there" case: green before the deletion and after it, because what it guards is
// deleting too much. So it carries its own non-vacuity proof - the last test deletes each of the six
// declarations from an in-memory copy and requires the scan to lose exactly that name. A report that
// only ever shows this file green has not shown it can be red; that test is what makes the green mean
// something on every run, not only on the day the mutilated copy was checked by hand.
//
// Scope note: this case proves "still there", never "still right". The behaviours behind these
// names are `qa/T-13/`, `qa/T-43/` and `qa/T-31/` (and `qa/T-12/` after its DoD 9 edits).
//
// Reads one file as text. No device, no build, no network, no file written anywhere.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, '..', '..');
const SHAPE_PATH = resolve(repoRoot, 'entry', 'src', 'main', 'ets', 'core', 'kit-shape.ts');

/** One declaration: what kind it is and which line it is on, for a readable failure message. */
const DECLARATION = /^export\s+(?:declare\s+)?(?:async\s+)?(const|let|var|function|class|interface|type|enum)\s+([A-Za-z_$][\w$]*)/;

/** `export { a, b as c }` - rare here, but a real export form and cheap to honour. */
const EXPORT_LIST = /^export\s*\{([^}]*)\}/;

/**
 * The export surface of one TypeScript source, read from its text.
 *
 * Line-anchored on `export`, so a name quoted inside a `//` or block comment is never an export.
 * Returns `Map<name, { kind, line }>`; a later declaration of the same name overwrites an earlier
 * one, which is right - the surface is what a caller can reach today.
 */
function exportSurfaceOf(source) {
    const surface = new Map();
    const lines = source.split(/\r?\n/);
    lines.forEach((raw, index) => {
        const line = raw.trimStart();
        const declaration = DECLARATION.exec(line);
        if (declaration !== null) {
            surface.set(declaration[2], { kind: declaration[1], line: index + 1 });
            return;
        }
        const list = EXPORT_LIST.exec(line);
        if (list !== null) {
            for (const entry of list[1].split(',')) {
                const parts = entry.trim().split(/\s+as\s+/);
                const exported = parts[parts.length - 1].trim();
                if (/^[A-Za-z_$][\w$]*$/.test(exported) && !surface.has(exported)) {
                    surface.set(exported, { kind: 're-export', line: index + 1 });
                }
            }
        }
    });
    return surface;
}

/**
 * The six survivors, with the kind each one has to be.
 *
 * The kind is asserted on purpose: a `const AnswerBook` or a `let proxyPermission` is a different
 * thing from the declared `interface AnswerBook` / `function proxyPermission` that the rest of the
 * code reads, so a same-named stub of another kind must not satisfy "it is still there". No value
 * and no body is asserted - that half is the behaviour of the names, which is not this case.
 */
const SURVIVORS = [
    { name: 'E_CANCELLED', kind: 'const', why: "`pickImage`'s error name (`host/kit/PickImage.ets:12,98`), not the lock's" },
    { name: 'proxyPermission', kind: 'function', why: "`registerJavaScriptProxy`'s permission argument (T-25/T-28)" },
    { name: 'AnswerBook', kind: 'interface', why: 'the one-answer-per-id book' },
    { name: 'firstAnswerBounded', kind: 'function', why: 'the bounded answer book (T-28)' },
    { name: 'MAX_ANSWERED_IDS', kind: 'const', why: "the book's ceiling" },
    { name: 'MAX_ANSWER_CHARS', kind: 'const', why: 'the largest one answer, and where the image ceiling is derived from' }
];

/** A parse that found fewer than this did not read the file's export list, however green it looks. */
const MINIMUM_PLAUSIBLE_SURFACE = 20;

function readSubject() {
    assert.ok(existsSync(SHAPE_PATH), 'the file under test is gone: ' + SHAPE_PATH);
    const source = readFileSync(SHAPE_PATH, 'utf8');
    assert.ok(source.length > 1000, 'kit-shape.ts read back as ' + source.length + ' characters - not the file');
    return source;
}

function surfaceOrFail(source) {
    const surface = exportSurfaceOf(source);
    // Extractor self-check: kit-shape.ts exports far more than the six survivors (its vocabulary is
    // ~32 names). Fewer than 20 means the scan, not the file, is what changed - and six lucky hits
    // out of a broken parse would be a quiet pass on nothing.
    assert.ok(surface.size >= MINIMUM_PLAUSIBLE_SURFACE,
        'the export scan found only ' + surface.size + ' exports in kit-shape.ts; it is not reading the file'
        + '\nfound: ' + [...surface.keys()].join(', '));
    return surface;
}

test('T-01 DoD 6: the six surviving names are still exports of core/kit-shape.ts, with their kinds', () => {
    const surface = surfaceOrFail(readSubject());

    for (const survivor of SURVIVORS) {
        const found = surface.get(survivor.name);
        assert.ok(found !== undefined,
            'core/kit-shape.ts no longer exports `' + survivor.name + '` - ' + survivor.why
            + '\nexport surface it does have: ' + [...surface.keys()].join(', '));
        assert.equal(found.kind, survivor.kind,
            '`' + survivor.name + '` is exported as `' + found.kind + '` on line ' + found.line
            + ', expected `' + survivor.kind + '` - a same-named stub of another kind is not the export'
            + ' the rest of the code reads');
    }
});

test('T-01 DoD 6: E_CANCELLED is exported by a declaration, not only named in the prose', () => {
    const source = readSubject();
    const surface = surfaceOrFail(source);

    // The trap this closes: the file's own comments mention `E_CANCELLED` while explaining which
    // names left the vocabulary. Those mentions must not be able to stand in for the export.
    const mentions = source.split(/\r?\n/)
        .map((line, index) => ({ line: index + 1, text: line }))
        .filter((entry) => entry.text.includes('E_CANCELLED'));
    assert.ok(mentions.length >= 1, 'the source no longer mentions E_CANCELLED at all');

    const declaration = mentions.find((entry) => DECLARATION.test(entry.text.trimStart()));
    assert.ok(declaration !== undefined,
        'E_CANCELLED is mentioned on ' + mentions.map((entry) => 'line ' + entry.line).join(', ')
        + ' but none of those lines is an export - the name survives in text only');
    assert.equal(surface.get('E_CANCELLED').line, declaration.line,
        'the export scan and the line walk disagree about where E_CANCELLED is declared');
});

test('T-01 DoD 6: deleting any one of the six declarations makes this case red for that name', () => {
    const source = readSubject();
    const whole = surfaceOrFail(source);

    // This check deletes one declaration at a time and requires the other five to survive, so it is
    // only meaningful on a file that still has all six. Without this guard a file that lost one of
    // them would make the independence check report the wrong cause.
    const missing = SURVIVORS.filter((survivor) => !whole.has(survivor.name)).map((survivor) => survivor.name);
    assert.deepEqual(missing, [],
        'this check needs all six declarations present before it can delete them one at a time;'
        + ' missing from the export surface: ' + missing.join(', '));

    for (const survivor of SURVIVORS) {
        const declared = whole.get(survivor.name);
        assert.ok(declared !== undefined, 'cannot mutilate a name the file does not export: ' + survivor.name);

        const lines = source.split(/\r?\n/);
        lines[declared.line - 1] = '// ' + survivor.name + ' deleted for the non-vacuity check';
        const mutilated = exportSurfaceOf(lines.join('\n'));

        // The name must be gone from the surface...
        assert.equal(mutilated.has(survivor.name), false,
            'deleting the declaration of `' + survivor.name + '` on line ' + declared.line
            + ' still left it in the export surface - this case could never go red for it');
        // ...while its prose mentions stay behind, which is the whole reason a substring check is
        // not enough. The mutilated text still says "E_CANCELLED" (and "AnswerBook",
        // "firstAnswerBounded") in comments; only the surface knows the difference.
        assert.equal(lines.join('\n').includes(survivor.name), true,
            'the mutilation removed every occurrence of `' + survivor.name + '`; it was meant to remove'
            + ' the declaration only, so this check proves less than it claims');
        // ...and it takes nothing else with it: five survivors remain.
        for (const other of SURVIVORS) {
            if (other.name === survivor.name) {
                continue;
            }
            assert.equal(mutilated.has(other.name), true,
                'deleting `' + survivor.name + '` also lost `' + other.name + '`; the six are not'
                + ' independent declarations');
        }
    }
});
