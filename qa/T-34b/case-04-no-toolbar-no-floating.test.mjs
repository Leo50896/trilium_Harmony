// QA case C-04 of the M5 round — plan `.dsh-crew/jobs/trilium-harmony-web/M5-plan.md`, item 4.
// Traceability: **T-34 DoD item 4** (`docs/tasks/tasks.md`, T-34 §DoD 4), which carries **M5 DoD 4**
//   of the PRD as corrected by CRD 0010 (the top path bar is gone) and CRD 0011 (the whole toolbar
//   row above the tree is gone): "除了底栏，树屏上没有任何悬浮控件（浮按钮、气泡、横幅）压在列表上".
//
// What this proves, in one line: the tree screen that actually ships has no floating control of its
// own — the two M5 stylesheets inside the HAP are the same bytes as the ones in the source tree, and
// not one of them *declares* `position: fixed` or `position: sticky` — and the evidence file records
// both halves of DoD 4 that no stylesheet can show, with numbers and with the instrument it used said
// out loud: the first thing under the search row is the tree's first row (the root), and the
// `position: fixed` count other than `#tn-pick-image` is zero.
//
// What moved, and why this file is not weaker for it: T-01 removed the two pick entries from the
// editor's toolbar island, and `46-pick-image.css` dressed exactly those entries. The sheet keeps its
// slot in the overlay (the build injects it by file name) and is now prose from top to bottom, so
// "no rule of it floats" became "it holds no rule at all" — a stronger statement, not a wider one.
// A count of zero is only evidence when the scan is known not to be blind, so the ② test now shows
// what the scan read out of the sheet that still has rules, and the `scan:` test above is the
// positive control for the counter itself.
//
// Why "the same bytes" is part of DoD 4 at all: `entry/src/main/resources/rawfile/standalone/` is a
// copy the build writes from `compatibility/overlay/standalone/`. Every later assertion about "the
// stylesheet" is only an assertion about *this* build if the copy is the source. If it is not, the
// first test says so in one line and names the stale build as the finding — a stale copy is not a
// reason to read the other tests as a stack of defects (qa/gaps.md G14: the suite never builds).
//
// Why the evidence is asserted rather than trusted: this machine has no CDP. The app never calls
// `setWebDebuggingAccess`, `param set web.debug.devtools true` is refused with `errNum 1001`
// (qa/gaps.md G9, `docs/evidence/M5/T-34-tree.md` §0末段), so `document.querySelectorAll("*")` cannot
// be run and the in-page fixed count cannot be read. The evidence file may therefore report the
// count as *not measured*, with the reason and a substitute — that is the honest form and it passes
// here. What it may not do is print a device-side number it had no way to read (`qa/T-22b/case-04`
// refuses the same forgery for `scrollWidth`), or leave the claim out, or hedge it.
//
// The plan's C-04 ④ is here too, added at the PM's word: `docs/evidence/M5/T-32-regression.md` §3 is
// the independent re-verification of the same item — both screens scrolled to each end, the last row
// "fully visible and clickable", and "`#tn-pick-image` is no longer on the tree screen". It is what
// closes the half that §4 of the T-34 file hands on, so it is read the same way: the sentence has to
// be there, with the numbers and the row it names.
//
// Read-only: three stylesheets, one markdown file, and the tree root. No device, no network, and
// nothing is written outside a folder the caller made with `mktemp -d` / `fs.mkdtempSync`.
//
// Two environment variables let the same assertions run against a throwaway copy (this is how the
// case was seen to go red, and it is also how a future reader re-runs that proof):
//   QA_STANDALONE_ROOT — tree root holding `entry/…/standalone/overlay/` and `compatibility/overlay/standalone/`
//   QA_EVIDENCE_DIR / QA_DOCS_HOME — where `T-34-tree.md` lives (qa/gaps.md G4)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, '..', '..');

/** Root of the tree whose two overlay directories are compared; a throwaway copy for the red proof. */
const treeRoot = process.env.QA_STANDALONE_ROOT
    ? resolve(process.env.QA_STANDALONE_ROOT)
    : repoRoot;

const PACKED_DIR = join(treeRoot, 'entry', 'src', 'main', 'resources', 'rawfile', 'standalone', 'overlay');
const SOURCE_DIR = join(treeRoot, 'compatibility', 'overlay', 'standalone');

/** The M5 stylesheets that still ship; the plan's C-04 ①② named three, and T-51 (2026-11-19) deleted
 *  the third (`71-sync-status.css`) together with the sync status UI it styled. */
const M5_CSS = ['57-mobile-tree.css', '46-pick-image.css'];

const EVIDENCE_NAME = 'T-34-tree.md';
const REGRESSION_EVIDENCE_NAME = 'T-32-regression.md';

// ---------------------------------------------------------------------------
// The two overlay directories
// ---------------------------------------------------------------------------

function sha256(buffer) {
    return createHash('sha256').update(buffer).digest('hex');
}

function readOrFail(dir, name, what) {
    const path = join(dir, name);
    assert.ok(
        existsSync(path),
        `${what} is missing: ${path}\n` +
            'DoD 4 is judged on the stylesheet that ships, so a missing one is red rather than skipped.'
    );
    const bytes = readFileSync(path);
    assert.ok(bytes.length > 0, `${what} is empty: ${path}`);
    return { path, bytes };
}

// ---------------------------------------------------------------------------
// The evidence file
// ---------------------------------------------------------------------------

/**
 * Where `T-34-tree.md` may be, in the order qa/gaps.md G4 records: the case list's own three-step
 * lookup (`QA_EVIDENCE_DIR` → the repository's `docs/evidence/` → the crew's temporary docs home),
 * with `QA_DOCS_HOME` and the job's `state.json` `docsHome` as the two conveniences the earlier
 * evidence-reading cases (`qa/T-22b/case-04`) added.
 */
function evidenceCandidates(name) {
    const candidates = [];
    const add = (dir) => {
        candidates.push(join(dir, name));
    };

    if (process.env.QA_EVIDENCE_DIR) {
        const dir = process.env.QA_EVIDENCE_DIR;
        add(dir);
        add(join(dir, 'M5'));
        add(join(dir, 'docs', 'evidence', 'M5'));
    }
    if (process.env.QA_DOCS_HOME) {
        const dir = process.env.QA_DOCS_HOME;
        add(join(dir, 'docs', 'evidence', 'M5'));
        add(join(dir, 'evidence', 'M5'));
    }
    add(join(repoRoot, 'docs', 'evidence', 'M5'));

    // The job's own record of where its documents live.
    try {
        const jobsDir = join(repoRoot, '.dsh-crew', 'jobs');
        for (const slug of readdirSync(jobsDir)) {
            const statePath = join(jobsDir, slug, 'state.json');
            if (!existsSync(statePath)) {
                continue;
            }
            const state = JSON.parse(readFileSync(statePath, 'utf8'));
            if (typeof state.docsHome === 'string' && state.docsHome.length > 0) {
                add(join(state.docsHome, 'docs', 'evidence', 'M5'));
            }
        }
    } catch (error) {
        // No job folder in this tree.
    }

    // Last resort: the crew's default temporary location, `<tmp>/dsh-crew/<repo>/<job>/docs/evidence/M5`.
    try {
        const crewRoot = join(tmpdir(), 'dsh-crew');
        const repoBase = repoRoot.split(/[\\/]/).filter(Boolean).pop() ?? '';
        for (const repoDir of readdirSync(crewRoot)) {
            if (repoBase.length === 0 || !repoDir.includes(repoBase)) {
                continue;
            }
            const repoPath = join(crewRoot, repoDir);
            for (const jobDir of readdirSync(repoPath)) {
                add(join(repoPath, jobDir, 'docs', 'evidence', 'M5'));
            }
        }
    } catch (error) {
        // No temporary docs home on this machine; the failure below lists every path tried.
    }
    return candidates;
}

/**
 * The evidence file's text, or a failure naming every path tried.
 *
 * It fails rather than skips: this job's evidence lives in the job's docs home, which is not part of
 * the repository's history, and qa/gaps.md G4 records that the cases reading it are **red** once it is
 * gone. A green from a case that never opened the document would be exactly the silence this file
 * exists to prevent.
 */
function readEvidence(name = EVIDENCE_NAME) {
    const tried = evidenceCandidates(name);
    const hit = tried.find((path) => existsSync(path));
    assert.ok(
        hit,
        `cannot find ${name}; tried:\n  ${tried.join('\n  ')}\n` +
            'It lives in the job docs home (qa/gaps.md G4); set QA_DOCS_HOME or QA_EVIDENCE_DIR to that ' +
            'docs home to run this case again.'
    );
    const text = readFileSync(hit, 'utf8');
    assert.ok(text.trim().length > 0, `${hit} is empty`);
    return { path: hit, text };
}

/** The `## N. title` sections of the evidence, as `{ title, body }`. `###` sub-headings stay in a body. */
function sections(markdown) {
    const chunks = markdown.split(/^##(?!#)\s+/m).slice(1);
    return chunks.map((chunk) => {
        const newline = chunk.indexOf('\n');
        const title = (newline === -1 ? chunk : chunk.slice(0, newline)).trim();
        const body = newline === -1 ? '' : chunk.slice(newline + 1);
        return { title, body };
    });
}

function findSection(markdown, needle) {
    const found = sections(markdown).filter((section) => section.title.includes(needle));
    assert.equal(
        found.length,
        1,
        `the evidence must keep exactly one section whose heading contains ${JSON.stringify(needle)}; ` +
            `found ${found.length} (headings: ${sections(markdown).map((s) => s.title).join(' | ')})`
    );
    return found[0];
}

/** Substantive lines of a section: no empty lines, no table separator rows. */
function substantiveLines(body) {
    return body
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter((line) => line.length > 0 && !/^\|[\s:|-]+\|$/.test(line));
}

/** The markdown tables of a section as `{ header, rows }`, cells trimmed, separator rows dropped. */
function parseTables(body) {
    const tables = [];
    let current = null;
    for (const line of body.split(/\r?\n/)) {
        if (/^\s*\|.*\|\s*$/.test(line)) {
            if (!current) {
                current = [];
                tables.push(current);
            }
            current.push(line);
        } else {
            current = null;
        }
    }
    const cells = (row) => row.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map((cell) => cell.trim());
    return tables
        .map((rows) => ({
            header: cells(rows[0]),
            rows: rows.slice(1).filter((row) => !/^\|[\s:|-]+\|$/.test(row)).map(cells)
        }))
        .filter((table) => table.rows.length > 0);
}

/**
 * Wording that reports a guess where a measurement belongs. The plan's C-04 ③ rules these out:
 * "证据 … 写「应该没有」这类话 → 红".
 */
const HEDGES = /(应该没有|应该不会有|应该是没有|似乎|大概|估计|可能有|可能没有|看起来没有|看着没有|应该能|应该就是)/;

// ---------------------------------------------------------------------------
// The stylesheet scan
// ---------------------------------------------------------------------------

/** A comment is text, not a declaration: 46-pick-image.css mentions `position: fixed` in prose. */
function stripCssComments(css) {
    return css.replace(/\/\*[\s\S]*?\*\//g, (comment) => comment.replace(/[^\n]/g, ' '));
}

/** Every style rule as `{ selectors, declarations }`, at-rules keeping the rules nested in them. */
function styleRules(css) {
    const text = stripCssComments(css);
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
                const rule = {
                    selectors: head.split(',').map((selector) => selector.trim()).filter(Boolean),
                    declarations: ''
                };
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

/**
 * Every `position: fixed` / `position: sticky` declaration in a stylesheet, plus how much the scan
 * actually read — how many rules and how many declarations of any property it saw. A count of zero
 * is only evidence if the scan was not blind, and since T-01 emptied `46-pick-image.css` (its rules
 * dressed the two toolbar entries, and the entries are gone) the real M5 files no longer contain a
 * `position` declaration to prove the scan with. The proof is therefore taken on the parser itself:
 * this counter reports what it read, and the caller shows it read the other sheet.
 */
function floatingDeclarations(css) {
    const found = [];
    let positionDeclarations = 0;
    let declarationCount = 0;
    const rules = styleRules(css);
    for (const rule of rules) {
        for (const [property, value] of declarations(rule)) {
            declarationCount += 1;
            if (!/^position$/i.test(property)) {
                continue;
            }
            positionDeclarations += 1;
            const keyword = (value.split(/\s+/)[0] ?? '').toLowerCase();
            if (keyword === 'fixed' || keyword === 'sticky') {
                found.push({
                    selectors: rule.selectors.join(', '),
                    value
                });
            }
        }
    }
    return { found, positionDeclarations, declarationCount, ruleCount: rules.length };
}

// ---------------------------------------------------------------------------
// 0. The scan itself
// ---------------------------------------------------------------------------

test('scan: the floating-position counter reads declarations and ignores prose in comments', () => {
    // A zero found by a blind scan is not a zero. This self-check is the positive control for the
    // assertion below, and it does not depend on any product file staying the way it is today.
    const sample = [
        '/* a comment saying position: fixed is not a declaration */',
        'body.mobile .a { color: red; position : sticky ; }',
        'body.mobile .b { position: absolute; }',
        'body.mobile .c { position: fixed !important; }'
    ].join('\n');
    const { found, positionDeclarations } = floatingDeclarations(sample);
    assert.equal(positionDeclarations, 3, 'the scan must see all three `position` declarations');
    assert.deepEqual(
        found.map((hit) => hit.value),
        ['sticky', 'fixed !important'],
        'a spaced colon, a trailing space and `!important` are still declarations the scan must catch'
    );
    assert.equal(
        floatingDeclarations('/* position: fixed */ body.mobile .z { position: relative; }').found.length,
        0,
        'prose inside a comment is not a declaration'
    );
});

// ---------------------------------------------------------------------------
// ① The packaged copy is the source (DoD 4 is judged on what ships)
// ---------------------------------------------------------------------------

test('packed copy: the M5 stylesheets inside the HAP are byte-identical to their source', () => {
    const differing = [];
    for (const name of M5_CSS) {
        const source = readOrFail(SOURCE_DIR, name, 'the source stylesheet');
        const packed = readOrFail(PACKED_DIR, name, 'the packaged stylesheet');

        const same = source.bytes.equals(packed.bytes);
        if (!same) {
            differing.push(
                `${name}\n` +
                    `      source  ${source.bytes.length} bytes  sha256 ${sha256(source.bytes)}\n` +
                    `      packed  ${packed.bytes.length} bytes  sha256 ${sha256(packed.bytes)}`
            );
        }
        console.log(
            `# ${name}: packed ${packed.bytes.length} bytes, sha256 ${sha256(packed.bytes).slice(0, 16)}…, ` +
                (same ? 'identical to the source' : 'DIFFERS from the source')
        );
    }

    assert.deepEqual(
        differing,
        [],
        'the packaged overlay is not the source overlay for:\n  ' +
            differing.join('\n  ') +
            '\nThis is a stale build (qa/gaps.md G14: the suite never builds). Report "the build output is ' +
            'older than the source" and re-run `node compatibility/build/build-standalone.mjs`; do not read ' +
            'the tests below as a stack of defects until this line is green.'
    );
});

// ---------------------------------------------------------------------------
// ② No floating control of its own in any M5 stylesheet
// ---------------------------------------------------------------------------

test('no floating control: no M5 stylesheet declares position: fixed or sticky, and 46-pick-image.css declares nothing at all', () => {
    const offenders = [];
    let rulesSeen = 0;
    let declarationsSeen = 0;
    const perSheet = [];
    for (const name of M5_CSS) {
        const packed = readOrFail(PACKED_DIR, name, 'the packaged stylesheet');
        const scan = floatingDeclarations(packed.bytes.toString('utf8'));
        rulesSeen += scan.ruleCount;
        declarationsSeen += scan.declarationCount;
        perSheet.push({ name, scan });
        for (const hit of scan.found) {
            offenders.push(`${name}: ${hit.selectors || '(no selector)'} { position: ${hit.value} }`);
        }
        console.log(
            `# ${name}: ${scan.ruleCount} rule(s), ${scan.declarationCount} declaration(s), ` +
                `${scan.positionDeclarations} position declaration(s), ${scan.found.length} fixed/sticky`
        );
    }

    // The scan must have had something to read: a zero found by a blind scan is not a zero. It read
    // real rules and real declarations out of `57-mobile-tree.css`, and the `scan:` test above is the
    // positive control that teaches the same counter to catch `sticky`, `fixed !important` and a
    // spaced colon - and to ignore prose in a comment. T-01 emptied the second sheet, so the proof is
    // taken on the parser and on the sheet that still has teeth, never on the empty one.
    assert.ok(
        rulesSeen > 0 && declarationsSeen > 0,
        `the scan read ${rulesSeen} rule(s) and ${declarationsSeen} declaration(s) across ` +
            `${M5_CSS.join(', ')}, so the zero below would mean nothing: check the scan before reading ` +
            'this as a pass'
    );

    // What this item covers after T-01, in so many words: the pick entries are no longer a floating
    // control of their own, because they are no longer a control at all. `46-pick-image.css` keeps its
    // slot in the overlay (the build injects it by file name) and is prose from top to bottom - it
    // holds no rule, so it can place nothing, and in particular it no longer reserves the rail
    // (`--tn-pick-rail`) or shifts the editor's toolbar (`inset-inline-start`).
    const empty = perSheet.find((sheet) => sheet.name === '46-pick-image.css');
    assert.ok(empty, 'the scan never read 46-pick-image.css');
    assert.equal(
        empty.scan.ruleCount,
        0,
        '46-pick-image.css holds ' + empty.scan.ruleCount + ' style rule(s) again: the file is expected ' +
            'to be comments only since the toolbar entries it dressed were removed (T-01). A rule that ' +
            'comes back here dresses no control, and this item - "no floating entry above the tree list" - ' +
            'would then be measuring a stylesheet nobody can see'
    );
    assert.equal(
        empty.scan.positionDeclarations,
        0,
        '46-pick-image.css declares `position` again, ' + empty.scan.positionDeclarations + ' time(s): ' +
            'nothing in this file may place a control, floating or not'
    );
    const css46 = stripCssComments(readFileSync(join(PACKED_DIR, '46-pick-image.css'), 'utf8'));
    assert.equal(
        /--tn-pick-rail|inset-inline-start|#tn-pick/.test(css46),
        false,
        'the pack\'s 46-pick-image.css still names the entries\' rail, offset or id: ' +
            JSON.stringify(css46.trim().slice(0, 200))
    );

    assert.deepEqual(
        offenders,
        [],
        'DoD 4 says that apart from the bottom bar nothing floats over the tree list (浮按钮、气泡、横幅), ' +
            'and a `position: fixed` / `sticky` in these sheets is exactly such a control. Found: ' +
            offenders.join(' | ')
    );
});

// ---------------------------------------------------------------------------
// ③ Evidence §2: the first thing under the search row is the tree's first row
// ---------------------------------------------------------------------------

test('evidence §2: the search row is followed directly by the tree\'s first row, with numbers', () => {
    const evidence = readEvidence();
    const section = findSection(evidence.text, '没有工具条');
    const lines = substantiveLines(section.body);

    // The claim, in words the DoD uses ("搜索行下面第一件事就是树的第一行（根）").
    const claims = lines.filter(
        (line) => /搜索/.test(line) && /(第一件事|第一条|第一行)/.test(line) && /根/.test(line)
    );
    assert.ok(
        claims.length >= 1,
        `§「${section.title}」must record, in so many words, that the first thing under the search row is ` +
            'the tree\'s first row (the root): the tree screen carrying no toolbar row is DoD 4 and ' +
            'DoD 7 of M5, and a screenshot alone does not record it. Lines read:\n  ' +
            lines.join('\n  ')
    );

    const claim = claims[0];
    const numbers = claim.match(/\d+/g) ?? [];
    assert.ok(
        numbers.length >= 2,
        `the claim must carry the measured numbers it rests on (the search row's edge and the root row's ` +
            `edge), not only a picture: ${JSON.stringify(claim)}`
    );

    assert.match(
        section.body,
        /\[-?\d+,-?\d+\]\[-?\d+,-?\d+\]/,
        `§「${section.title}」must give at least one node's \`uitest dumpLayout\` bounds, which is the only ` +
            'channel this machine has for geometry (qa/gaps.md G9)'
    );

    console.log(`# §2 claim: ${claim}`);
});

// ---------------------------------------------------------------------------
// ④ Evidence §4: the fixed count apart from #tn-pick-image is zero — and how it knows
// ---------------------------------------------------------------------------

test('evidence §4: no fixed-position control but #tn-pick-image, and the instrument is declared', () => {
    const evidence = readEvidence();
    const section = findSection(evidence.text, '无悬浮控件');
    const lines = substantiveLines(section.body);
    const title = `§「${section.title}」`;

    // (a) The count, apart from `#tn-pick-image`, is zero. T-34 DoD 4 words it exactly that way.
    // Equivalent wordings are accepted ("is the only one", "none other", "count = 0 apart from"), because
    // what has to hold is the fact, not the sentence: the excluded id has to be named, and the rest of
    // the count has to be zero.
    const exclusivity = lines.filter(
        (line) =>
            /position\s*:\s*fixed/i.test(line) &&
            /#tn-pick-image/.test(line) &&
            /(唯一|只有|仅|only|为\s*0|为0|=\s*0|计数)/.test(line)
    );
    assert.ok(
        exclusivity.length >= 1,
        `${title} must record that \`#tn-pick-image\` is the only \`position: fixed\` container on the tree ` +
            'screen — i.e. the count other than it is 0 (T-34 DoD 4). Lines read:\n  ' + lines.join('\n  ')
    );

    // (b) Numbers, not only screenshots: the plan's C-04 ③ fails a section that shows a picture and no value.
    assert.match(
        section.body,
        /\[-?\d+,-?\d+\]\[-?\d+,-?\d+\]/,
        `${title} must give the bounds of what it counted, not only a screenshot`
    );
    assert.match(
        section.body,
        /\d+\s*(个|nodes?|条)/,
        `${title} must give how many nodes it counted, which is what makes "only these two" checkable`
    );

    // (c) The instrument. This machine has no CDP (qa/gaps.md G9), so either the evidence says the
    //     in-page count was not run and why, or it quotes the device output it really got. What it may
    //     not do is report a device-side count nobody could read — qa/T-22b/case-04 refuses the same
    //     forgery for `scrollWidth`.
    const discloses = lines.filter(
        (line) =>
            /(没跑|未跑|没有跑|未执行|跑不了|无法|不能)/.test(line) &&
            /(devtools|debug|调试|querySelectorAll|页面内|in-page|JS)/i.test(line)
    );
    const quotesDevice = lines.filter(
        (line) => /(ARKWEB-CONSOLE|hilog|hdc\s+shell)/i.test(line) && /position/i.test(line)
    );
    assert.ok(
        discloses.length >= 1 || quotesDevice.length >= 1,
        `${title} must say how the fixed count was obtained: either that the in-page ` +
            '`document.querySelectorAll("*")` count could not be run here and why (this app has no devtools ' +
            'channel, qa/gaps.md G9), or the device output that produced it. A number with no instrument ' +
            'behind it is the one thing this assertion exists to refuse.'
    );
    console.log(
        discloses.length >= 1
            ? `# §4 instrument: declared not run — ${discloses[0]}`
            : `# §4 instrument: device output quoted — ${quotesDevice[0]}`
    );

    // (d) The half that belongs to another task must be handed on, not silently dropped:
    //     T-34 DoD 4 requires the evidence to name T-31 DoD 7 (which removes the pick entries from the
    //     tree screen) and T-32 DoD 5 (which re-verifies it).
    assert.ok(
        /#tn-pick-image/.test(section.body) && /T-31/.test(section.body) && /T-32/.test(section.body),
        `${title} must say that the \`#tn-pick-image\` half is closed by T-31 DoD 7 and re-verified by ` +
            'T-32 DoD 5 (T-34 DoD 4 requires that sentence), so a reader knows this task did not leave a ' +
            'floating control behind unowned'
    );
});

// ---------------------------------------------------------------------------
// ⑤ Evidence T-32 §3: the independent re-verification, both screens at both ends
// ---------------------------------------------------------------------------

test('evidence T-32 §3: two screens scrolled to both ends, last row clickable, pick entries gone', () => {
    const evidence = readEvidence(REGRESSION_EVIDENCE_NAME);
    const section = findSection(evidence.text, 'DoD 4 的整体复验');
    const body = section.body;
    // Wrapped lines: the sentence a DoD asks for is often split across two source lines, so the
    // "one sentence" reads below run on the section with every run of whitespace flattened — the same
    // reason the PM's own rule counts a command twice, once flattened and once line by line.
    const flat = body.replace(/\s+/g, ' ');
    const title = `§「${section.title}」`;

    // (a) The re-verification really covers two screens, each scrolled to each end. A row per
    //     (screen, end) is what makes "scrolled to top and bottom, twice" checkable.
    const table = parseTables(body).find(
        (candidate) => candidate.header.includes('Screen') && candidate.header.includes('Scroll')
    );
    assert.ok(
        table,
        `${title} must show the re-verification as a table with a Screen column and a Scroll column, ` +
            'so both screens and both ends can be counted'
    );
    const column = (name) => table.header.indexOf(name);
    const runs = table.rows.map((row) => `${row[column('Screen')]}|${row[column('Scroll')]}`);
    const missing = [];
    for (const screen of ['tree', 'note']) {
        for (const end of ['top', 'bottom']) {
            if (!runs.includes(`${screen}|${end}`)) {
                missing.push(`${screen} / ${end}`);
            }
        }
    }
    assert.deepEqual(
        missing,
        [],
        `${title} must record a run for each of tree-top, tree-bottom, note-top and note-bottom; missing: ` +
            missing.join(', ') + ` (rows read: ${runs.join(', ')})`
    );

    // (b) On the tree screen, the floating-control count at each end is zero — that is DoD 4's own
    //     sentence, and a non-zero here is the very regression this item exists to catch.
    const floatingColumn = column('Floating controls');
    if (floatingColumn >= 0) {
        const counts = table.rows
            .filter((row) => row[column('Screen')] === 'tree')
            .map((row) => row[floatingColumn].replace(/[*\s]/g, ''));
        assert.deepEqual(
            counts,
            ['0', '0'],
            `${title} must count 0 floating controls on the tree screen at both ends, got ${counts.join(', ')}`
        );
    }

    // (c) At the bottom, the last row may not be reported as still off-screen: DoD 4 says it is fully
    //     visible there. (At the top it legitimately is off-screen.)
    const lastRowColumn = column('Last row');
    if (lastRowColumn >= 0) {
        for (const row of table.rows.filter((candidate) => candidate[column('Scroll')] === 'bottom')) {
            assert.equal(
                /off-screen/i.test(row[lastRowColumn]),
                false,
                `${title}: scrolling to the bottom of the ${row[column('Screen')]} screen still reports the ` +
                    `last row as ${JSON.stringify(row[lastRowColumn])}, so DoD 4's "滚到底时最后一条完整可见" ` +
                    'was not reached there'
            );
        }
    }

    // (d) The last row is named, is fully visible, is clickable, and carries the bounds it was read from.
    assert.match(
        flat,
        /最后一行[^。]{0,300}?完整可见/,
        `${title} must say in so many words that the last row is fully visible once scrolled to the bottom ` +
            '(DoD 4: "滚到底时最后一条完整可见")'
    );
    assert.match(
        flat,
        /完整可见[^。]{0,120}?clickable\s*=\s*true/,
        `${title} must also record that the last row can still be tapped (DoD 4: "可点")`
    );
    assert.match(
        flat,
        /最后一行[^。]{0,120}?\d/,
        `${title} must name the last row and give the numbers it was measured from, not only a picture`
    );

    // (e) The half T-34 §4 hands on is closed here: `#tn-pick-image` is no longer on the tree screen,
    //     and the two entries count 0.
    assert.match(
        flat,
        /#tn-pick-image[^。]{0,80}?不在树屏/,
        `${title} must record that \`#tn-pick-image\` is no longer on the tree screen — that is what closes ` +
            'the half T-34 §4 handed to T-31 DoD 7 and this re-verification'
    );
    assert.match(
        flat,
        /拍照[\s`*]{0,3}0[^。]{0,40}?相册[\s`*]{0,3}0/,
        `${title} must give the count of the two entries on the tree screen (拍照 0、相册 0), not only ` +
            'the absence of the container'
    );

    // (f) Numbers, not only screenshots — the plan's C-04 fails a section that shows a picture and no value.
    assert.match(
        body,
        /\[-?\d+,-?\d+\]\[-?\d+,-?\d+\]/,
        `${title} must give the bounds its \`uitest dumpLayout\` reads came from`
    );

    console.log(`# T-32 §3 runs: ${runs.join(', ')}`);
});

// ---------------------------------------------------------------------------
// No hedging anywhere in the sections that carry DoD 4
// ---------------------------------------------------------------------------

test('evidence: none of the three DoD 4 sections hedges a measurement', () => {
    const hedged = [];
    for (const { name, needle } of [
        { name: EVIDENCE_NAME, needle: '没有工具条' },
        { name: EVIDENCE_NAME, needle: '无悬浮控件' },
        { name: REGRESSION_EVIDENCE_NAME, needle: 'DoD 4 的整体复验' }
    ]) {
        const evidence = readEvidence(name);
        const section = findSection(evidence.text, needle);
        for (const line of substantiveLines(section.body)) {
            const hit = HEDGES.exec(line);
            if (hit) {
                hedged.push(`${name} §「${section.title}」: ${JSON.stringify(hit[0])} in: ${line}`);
            }
        }
    }
    assert.deepEqual(
        hedged,
        [],
        'the plan\'s C-04 ③ fails a line that says "应该没有" where a measurement belongs: ' +
            hedged.join('\n  ')
    );
});
