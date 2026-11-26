// QA case C-07 — task T-01, DoD item 3, read as corrected by CRD 0003 (G) in `docs/tasks/tasks.md`
// v4: "`KIT_METHOD_AUTHENTICATE`, `E_LOCKED_OUT`, `E_AUTH_FAILED`, `E_TIMEOUT` … as CODE zero hits",
// and "a comment that records that the capability was withdrawn is allowed (this repository's own
// convention), but it must carry the task id (`T-01`)".
//
// Proves: in `entry/src/main/ets/core/kit-shape.ts` the four names `KIT_METHOD_AUTHENTICATE`,
// `E_LOCKED_OUT`, `E_AUTH_FAILED` and `E_TIMEOUT` appear as CODE nowhere, and `authenticate` appears
// as CODE nowhere in that file nor in `compatibility/overlay/standalone/40-bridge-kit.js` —
// declarations, imports, list items, property names and dispatch branches included. Since tasks.md v7
// the same item also covers `KitCall.subtitle`, the field that existed only for `authenticate`: it is
// not code in `kit-shape.ts` either.
//
// Why "code, not text", both ways round:
//   - A bare grep for `authenticate` is RED on a correct tree: both files still carry a withdrawal
//     comment that spells the name (the same convention as the `E_PERMISSION` comment in
//     `kit-shape.ts`, which explains why that name left with `readClipboard`). Treating that prose as
//     a hit punishes the very habit this repository documents.
//   - Narrowing the check to "not in the KIT_METHODS / METHODS array literal" is GREEN on a tree that
//     left the constant, the three error names, the `KitCall.subtitle` field or the dispatch branch
//     behind. DoD 3 asks for the name gone from the code, not for one line gone from one array.
// So the measurement is: mask the comments, search what is left, and then hold the two withdrawal
// comments to the allowance they claim — each one must name `T-01`, so "it is only a comment" cannot
// become a place for a live capability to hide.
//
// The masker is measured too, because a masker bug is a silent green: it must keep the code that has
// to survive, drop prose that must not count, and the SAME predicate must be RED on the pre-change
// file (`2ed2ef9`, the state the task row's `Inputs` names). That last test is what makes this file
// trustworthy: a check nobody has ever seen fail is not a check.
//
// Read-only: the subjects are read as text (never imported, so a deleted export cannot turn this
// into an import-time error), plus one `git show` of a historical blob. No build, no device, no
// network, nothing written.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, '..', '..');

/** The pre-change state, as the T-01 task row's `Inputs` names it. Used only by the anti-vacuity test. */
const BASELINE_COMMIT = '2ed2ef9';

/** The task id a withdrawal comment has to carry before it may keep naming a withdrawn identifier. */
const TASK_ID = /\bT-01\b/;

/**
 * The two files this case measures, and what each one has to show.
 *
 * `guarded` is what may not be code. `mustSurviveAsCode` is the anti-vacuity control for the masker:
 * if a future masker (or an accidental "strip everything after a `/`") swallows the file, those
 * strings disappear and the case goes red instead of passing on an empty page. `mustNotSurviveAsCode`
 * is the other direction: it is comment prose that is in the file today, so a masker that stopped
 * masking would leave it in the code view and this case would notice.
 */
const SUBJECTS = [
    {
        rel: 'entry/src/main/ets/core/kit-shape.ts',
        // `subtitle` is on this list too (tasks.md v7, DoD 3: `KitCall` may not carry it any more - it
        // only ever existed so `authenticate` could pass a second line through). It belongs here and
        // not only in its own test, because the two rules that read this list are the ones that make
        // the absence mean something: a comment that still names it has to carry the task id, and the
        // pre-change blob is where the predicate has to be seen catching it.
        guarded: ['KIT_METHOD_AUTHENTICATE', 'E_LOCKED_OUT', 'E_AUTH_FAILED', 'E_TIMEOUT', 'authenticate', 'subtitle'],
        mustSurviveAsCode: [
            'export const KIT_METHODS: string[]',
            'export function parseKitCall',
            'export const E_CANCELLED: string',
            'KIT_METHOD_PICK_IMAGE',
            'E_INVALID_REQUEST'
        ],
        mustNotSurviveAsCode: [
            'The pure half of channel C',
            'Two vocabularies left with the capabilities'
        ]
    },
    {
        rel: 'compatibility/overlay/standalone/40-bridge-kit.js',
        guarded: ['authenticate'],
        mustSurviveAsCode: [
            "const METHODS = ['pickImage'",
            'export const kit = {',
            "pickImage: (request) => call('pickImage', request)",
            'E_UNAVAILABLE'
        ],
        mustNotSurviveAsCode: [
            'Page-side glue for the native-capability channel',
            'clipboard, so the host refuses the name'
        ]
    }
];

/**
 * The source with every comment blanked out to spaces, its newlines kept, plus the comments found.
 *
 * Character-by-character on purpose. The one-liner regex form —
 * `source.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/\/\/.*$/gm, '')` — is wrong on the very files
 * this case reads: `40-bridge-kit.js` and `kit-shape.ts` both write URLs inside strings and comments
 * (`'http'`, `127.0.0.1`), and a `//` that is not a comment start would begin one under that regex.
 * Here a `//` or `/*` only opens a comment in code state, never inside a string.
 *
 * Known limit, stated rather than hidden: a JavaScript regex literal is not modelled (neither
 * subject contains one, and a regex literal can only hide a `//` if it contains two slashes in a
 * row). A `//` inside a template literal's `${}` is treated as string text, which is what it is.
 *
 * @param {string} source the file's text
 * @returns {{ masked: string, comments: {kind: string, startLine: number, start: number, text: string}[] }}
 */
function maskComments(source) {
    const chars = source.split('');
    const comments = [];
    let state = 'code';
    let quote = '';
    let open = null;
    let line = 1;
    let i = 0;

    /** Consumes one character of an open comment: keeps it in the record, blanks it in the copy. */
    const eatCommentChar = () => {
        const ch = chars[i];
        open.text += ch;
        if (ch === '\n') {
            line++;
        } else {
            chars[i] = ' ';
        }
        i++;
    };

    const openComment = (kind) => {
        open = { kind: kind, startLine: line, start: i, text: '' };
        // The two-character delimiter belongs to the comment too, so `source.slice(start, end)` and
        // the recorded text agree character for character.
        eatCommentChar();
        eatCommentChar();
    };

    const closeComment = () => {
        comments.push(open);
        open = null;
    };

    while (i < source.length) {
        const ch = source[i];
        const next = source[i + 1];

        if (state === 'code') {
            if (ch === '/' && next === '/') {
                openComment('line');
                state = 'line-comment';
                continue;
            }
            if (ch === '/' && next === '*') {
                openComment('block-comment');
                state = 'block-comment';
                continue;
            }
            if (ch === '"' || ch === "'" || ch === '`') {
                quote = ch;
                state = ch === '`' ? 'template' : 'string';
                i++;
                continue;
            }
            if (ch === '\n') {
                line++;
            }
            i++;
            continue;
        }

        if (state === 'line-comment') {
            if (ch === '\n') {
                // The newline is not part of the comment: leaving it alone keeps the line numbers of
                // the masked copy equal to the source's.
                closeComment();
                state = 'code';
                continue;
            }
            eatCommentChar();
            continue;
        }

        if (state === 'block-comment') {
            if (ch === '*' && next === '/') {
                eatCommentChar();
                eatCommentChar();
                closeComment();
                state = 'code';
                continue;
            }
            eatCommentChar();
            continue;
        }

        // A string: its text is CODE (the value a method is called by lives in one), so it stays in
        // the masked copy untouched; only its delimiters and escapes have to be stepped over.
        if (ch === '\\') {
            i += 2;
            continue;
        }
        if (ch === quote) {
            state = 'code';
            i++;
            continue;
        }
        if (ch === '\n') {
            line++;
            // A quoted string cannot legally span a line; if one does, the scanner stops treating the
            // rest of the file as string text rather than swallowing it.
            if (state === 'string') {
                state = 'code';
            }
            i++;
            continue;
        }
        i++;
    }

    // An unterminated block comment at end of file: keep what was read so the caller can see it.
    if (open !== null) {
        closeComment();
    }

    return { masked: chars.join(''), comments: comments };
}

/** 1-based line number of an offset, counted in the masked copy (same newlines as the source). */
function lineOf(text, offset) {
    let line = 1;
    for (let i = 0; i < offset; i++) {
        if (text[i] === '\n') {
            line++;
        }
    }
    return line;
}

/** Every occurrence of `needle`, case ignored, with its line — the needle is a name, not a pattern. */
function occurrencesIn(masked, needle) {
    const haystack = masked.toLowerCase();
    const lowered = needle.toLowerCase();
    const hits = [];
    let from = 0;
    for (;;) {
        const at = haystack.indexOf(lowered, from);
        if (at < 0) {
            return hits;
        }
        hits.push({ offset: at, line: lineOf(masked, at) });
        from = at + lowered.length;
    }
}

/** The source line, trimmed, for a hit — so a red report names the line a reader can open. */
function sourceLineAt(source, lineNumber) {
    const lines = source.split(/\r?\n/);
    const text = lines[lineNumber - 1];
    return typeof text === 'string' ? text.trim() : '';
}

/** Every mention of any guarded name inside one comment, so the allowance check can be per mention. */
function namesInComment(text, names) {
    const found = [];
    for (const name of names) {
        const loweredText = text.toLowerCase();
        const loweredName = name.toLowerCase();
        let from = 0;
        let count = 0;
        for (;;) {
            const at = loweredText.indexOf(loweredName, from);
            if (at < 0) {
                break;
            }
            count++;
            from = at + loweredName.length;
        }
        if (count > 0) {
            found.push({ name: name, count: count });
        }
    }
    return found;
}

/** A subject read once: the text, the masked copy and the comments it carries. */
function readSubject(subject) {
    const absolute = join(repoRoot, subject.rel);
    assert.ok(existsSync(absolute), 'the file this DoD item is about is missing: ' + absolute);
    const source = readFileSync(absolute, 'utf8');
    const scanned = maskComments(source);
    return { source: source, masked: scanned.masked, comments: scanned.comments };
}

/** The same subject, but its text taken from the pre-change commit. */
function readSubjectAtBaseline(subject) {
    let source;
    try {
        source = execFileSync('git', ['show', BASELINE_COMMIT + ':' + subject.rel], {
            cwd: repoRoot,
            encoding: 'utf8',
            maxBuffer: 64 * 1024 * 1024
        });
    } catch (error) {
        assert.fail('this case needs the pre-change blob `git show ' + BASELINE_COMMIT + ':' + subject.rel +
            '` and could not read it. The anti-vacuity half of C-07 lives there - without it nothing ' +
            'here has been shown to be able to fail. Original error: ' + String(error && error.message));
    }
    const scanned = maskComments(source);
    return { source: source, masked: scanned.masked, comments: scanned.comments };
}

const subjects = new Map(SUBJECTS.map((subject) => [subject.rel, readSubject(subject)]));

// ---------------------------------------------------------------------------
// The masker itself: it must keep code, drop prose, and lose nothing
// ---------------------------------------------------------------------------

test('T-01 DoD 3: the comment masker keeps the code and drops the prose (so "code only" means something)', () => {
    for (const subject of SUBJECTS) {
        const read = subjects.get(subject.rel);
        assert.equal(read.masked.length, read.source.length,
            'the masked copy has to be the same length as the source, or nothing lines up: ' + subject.rel);
        assert.equal(read.masked.split('\n').length, read.source.split('\n').length,
            'and it has to keep the same line count: ' + subject.rel);

        // Nothing lost, nothing invented: every comment is a contiguous slice of the source, the
        // slices do not overlap, and they are in order.
        let previousEnd = 0;
        for (const comment of read.comments) {
            assert.equal(read.source.slice(comment.start, comment.start + comment.text.length), comment.text,
                'the comment recorded at ' + subject.rel + ':' + comment.startLine + ' is not a slice of the source');
            assert.ok(comment.start >= previousEnd,
                'the comments at ' + subject.rel + ' overlap or are out of order near line ' + comment.startLine);
            previousEnd = comment.start + comment.text.length;
        }
        assert.ok(read.comments.length > 0, 'the masker found no comment at all in ' + subject.rel +
            ', which means it is not reading this file the way the file is written');

        for (const needle of subject.mustSurviveAsCode) {
            assert.ok(read.masked.includes(needle),
                'the masked code of ' + subject.rel + ' no longer contains ' + JSON.stringify(needle) +
                '. Either the deletion took something it must not (DoD 6), or the masker is eating code ' +
                'along with the prose - and a masker that eats code makes every absence below pass for ' +
                'the wrong reason.');
        }
        for (const needle of subject.mustNotSurviveAsCode) {
            assert.equal(read.masked.includes(needle), false,
                'the masked code of ' + subject.rel + ' still contains ' + JSON.stringify(needle) +
                ', which is comment prose. The masker is not masking; a comment mention would then be ' +
                'counted as code.');
            assert.ok(read.source.includes(needle),
                'the control text ' + JSON.stringify(needle) + ' is not in ' + subject.rel + ' at all any ' +
                'more, so it can no longer prove that masking happens. Pick a sentence the file still has.');
        }
    }

    console.log('# C-07 masker: ' + SUBJECTS.map((subject) => {
        const read = subjects.get(subject.rel);
        return subject.rel + ' -> ' + read.comments.length + ' comment(s)';
    }).join('; '));
});

// ---------------------------------------------------------------------------
// DoD 3 (CRD 0003, first half) - the four names are not in the code of kit-shape.ts
// ---------------------------------------------------------------------------

test('T-01 DoD 3: KIT_METHOD_AUTHENTICATE, E_LOCKED_OUT, E_AUTH_FAILED and E_TIMEOUT are not code in core/kit-shape.ts', () => {
    const subject = SUBJECTS[0];
    const read = subjects.get(subject.rel);
    const FOUR = ['KIT_METHOD_AUTHENTICATE', 'E_LOCKED_OUT', 'E_AUTH_FAILED', 'E_TIMEOUT'];
    const problems = [];
    for (const name of FOUR) {
        for (const hit of occurrencesIn(read.masked, name)) {
            problems.push(subject.rel + ':' + hit.line + ': ' + sourceLineAt(read.source, hit.line));
        }
    }
    assert.deepEqual(problems, [],
        'these four names are the vocabulary of the withdrawn `authenticate` capability (its constant, ' +
        'its three failures). One of them is still CODE here - a declaration, an import, a list item, a ' +
        'property name or a branch. Removing only the array item would leave a name a page can still ' +
        'read out of the channel, so DoD 3 asks for all of them gone:\n' + problems.join('\n'));

    console.log('# C-07: 0 code hit(s) for the four names in ' + subject.rel);
});

// ---------------------------------------------------------------------------
// DoD 3 (tasks.md v7) - `KitCall` carries no `subtitle` field
// ---------------------------------------------------------------------------

test('T-01 DoD 3: `subtitle` is not code in core/kit-shape.ts, so `KitCall` has no such field', () => {
    const subject = SUBJECTS[0];
    const read = subjects.get(subject.rel);
    const hits = occurrencesIn(read.masked, 'subtitle');
    const rendered = hits.map((hit) => subject.rel + ':' + hit.line + ': ' + sourceLineAt(read.source, hit.line));
    // Two shapes are both a failure, and the pre-change file had both: the field inside the interface
    // (`subtitle?: string;`) and the §C5 parse branch that filled it (`const subtitle` / `call.subtitle`).
    // DoD 3 v7 names the field; an occurrence as code is that field or the code that reads it, and
    // `Files it owns` deletes both, so the assertion is the absence of the name from the code.
    assert.deepEqual(rendered, [],
        '`subtitle` existed only so `authenticate` could pass a second line through, and DoD 3 (tasks.md ' +
        'v7) now says `KitCall` may not carry that field. A name left behind in the code of ' + subject.rel +
        ' is either the field itself or a branch that still fills it - both are the withdrawn capability ' +
        'wearing a name the four identifiers do not spell. Case ignored, like the others:\n' + rendered.join('\n'));

    // The allowance, checked here as well as in the shared test: a comment may keep the record - with
    // the task id - and this is the one name where the record is likely to survive, because the field
    // left as part of `authenticate`'s vocabulary (tasks.md v7, DoD 3).
    for (const comment of read.comments) {
        const mentions = namesInComment(comment.text, ['subtitle']);
        if (mentions.length === 0) {
            continue;
        }
        assert.ok(TASK_ID.test(comment.text),
            'the comment at ' + subject.rel + ':' + comment.startLine + ' still names `subtitle` but does not ' +
            'say which task withdrew it. A withdrawal record is allowed (DoD 3, CRD 0003 G), an unsigned one ' +
            'is not: it is indistinguishable from a note left by whoever was about to put the field back.');
        console.log('# C-07 comment mention ALLOWED (carries T-01): ' + subject.rel + ':' + comment.startLine +
            ' subtitle x' + mentions[0].count);
    }

    console.log('# C-07: 0 code hit(s) for `subtitle` in ' + subject.rel);
});

// ---------------------------------------------------------------------------
// DoD 3 (CRD 0003, first half) - `authenticate` is not in the code of either file
// ---------------------------------------------------------------------------

test('T-01 DoD 3: `authenticate` is not code in core/kit-shape.ts nor in overlay/standalone/40-bridge-kit.js', () => {
    for (const subject of SUBJECTS) {
        const read = subjects.get(subject.rel);
        const hits = occurrencesIn(read.masked, 'authenticate');
        const rendered = hits.map((hit) => subject.rel + ':' + hit.line + ': ' + sourceLineAt(read.source, hit.line));
        assert.deepEqual(rendered, [],
            'the `authenticate` capability was withdrawn, so its name may not stay in the code of ' +
            subject.rel + ' - not as `KIT_METHOD_AUTHENTICATE`, not as `authenticate:`, not as the string ' +
            'a dispatch reads, not as a leftover `subtitle` comment-less branch. Case ignored on purpose: ' +
            '`AUTHENTICATE` and `authenticate` are the same capability to a page:\n' + rendered.join('\n'));
        console.log('# C-07: 0 code hit(s) for `authenticate` in ' + subject.rel);
    }
});

// ---------------------------------------------------------------------------
// The allowance, held to its own condition: a comment may name it only with the task id
// ---------------------------------------------------------------------------

test('T-01 DoD 3: every comment that still names a withdrawn identifier carries the task id T-01', () => {
    const classified = [];
    for (const subject of SUBJECTS) {
        const read = subjects.get(subject.rel);
        for (const comment of read.comments) {
            const names = namesInComment(comment.text, subject.guarded);
            if (names.length === 0) {
                continue;
            }
            const carriesTaskId = TASK_ID.test(comment.text);
            const label = subject.rel + ':' + comment.startLine + '-' + (comment.start + comment.text.length > 0
                ? lineOf(read.source, comment.start + comment.text.length - 1)
                : comment.startLine);
            for (const name of names) {
                classified.push({
                    where: label + ' ' + name.name + ' x' + name.count,
                    allowed: carriesTaskId,
                    kind: comment.kind
                });
            }
        }
    }

    const rejected = classified.filter((entry) => entry.allowed === false);
    assert.deepEqual(rejected.map((entry) => entry.where), [],
        'a comment that still spells a withdrawn identifier has to say which task withdrew it (DoD 3, ' +
        'CRD 0003 G: "必须带 task id `T-01`"). Without the task id the allowance is not a record of a ' +
        'withdrawal any more - it is a place where a live name can hide and no check will say a word. ' +
        'Either add `T-01` to that comment, or take the name out of it:\n' +
        classified.map((entry) => (entry.allowed ? 'ALLOWED  ' : 'REJECTED ') + entry.where).join('\n'));

    for (const entry of classified) {
        console.log('# C-07 comment mention ' + (entry.allowed ? 'ALLOWED (carries T-01): ' : 'REJECTED (no task id): ') +
            entry.where + ' [' + entry.kind + ']');
    }
    if (classified.length === 0) {
        console.log('# C-07: no comment mentions a withdrawn identifier today - the history was deleted. ' +
            'That is permitted by DoD 3 (the allowance is optional, the task id is what makes it safe), ' +
            'and the absence assertions above do not depend on it.');
    }
});

// ---------------------------------------------------------------------------
// Anti-vacuity: the same predicate, on the file as it was before the deletion
// ---------------------------------------------------------------------------

test('T-01 DoD 3: the same predicate is RED on the pre-change file, so these absences can fail', () => {
    const evidence = [];
    for (const subject of SUBJECTS) {
        const before = readSubjectAtBaseline(subject);
        const found = [];
        for (const name of subject.guarded) {
            for (const hit of occurrencesIn(before.masked, name)) {
                found.push(BASELINE_COMMIT + ':' + subject.rel + ':' + hit.line + '  [' + name + ']  ' +
                    sourceLineAt(before.source, hit.line));
                evidence.push(BASELINE_COMMIT + ':' + subject.rel + ':' + hit.line + '  [' + name + ']  ' +
                    sourceLineAt(before.source, hit.line));
            }
        }
        assert.ok(found.length > 0,
            'the predicate found nothing in ' + BASELINE_COMMIT + ':' + subject.rel + ', where every one ' +
            'of ' + JSON.stringify(subject.guarded) + ' was in the code. A search that cannot see them ' +
            'there cannot be trusted to say they are gone here.');
        for (const name of subject.guarded) {
            assert.ok(found.some((entry) => entry.includes('[' + name + ']')),
                'the predicate missed ' + name + ' in the pre-change ' + subject.rel + ', so its absence ' +
                'today proves nothing about ' + name);
        }
    }

    // The RED above must come from CODE, not from the prose the old file also carried. The old
    // `kit-shape.ts` explains its own vocabulary in a comment; that sentence must be masked away, or
    // "red on the old file" would only mean "the old file mentioned it in a comment".
    const before = readSubjectAtBaseline(SUBJECTS[0]);
    assert.ok(before.source.includes('the four `E_AUTH_*`'),
        'the pre-change kit-shape.ts no longer explains its vocabulary in the comment this control reads; ' +
        'pick another sentence from that blob');
    assert.equal(before.masked.includes('the four `E_AUTH_*`'), false,
        'the pre-change file\'s comment prose survived masking, so the RED below is not a code hit');
    assert.ok(before.masked.includes("export const KIT_METHOD_AUTHENTICATE: string = 'authenticate';"),
        'the pre-change file\'s own declaration has to be visible in the masked copy - this is the code ' +
        'hit the predicate is supposed to catch');

    console.log('# C-07 anti-vacuity: the same predicate is RED on ' + BASELINE_COMMIT + ' (pre-change), '
        + evidence.length + ' code hit(s):');
    for (const entry of evidence) {
        console.log('#   RED ' + entry);
    }
});
