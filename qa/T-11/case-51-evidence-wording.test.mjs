// T-11 / C-51 - t11-evidence-wording. Case of M0-plan section 4 ("### T-11 — 规则文件与三份 README").
// Traceability: docs/tasks/tasks.md v11 T-11 DoD item 5 ("三份 README 都指向 `CONTRIBUTING.md`；「证据不入库」
// 那段改成「证据在仓库内 `docs/evidence/M0/`」") and item 3's command line (`powershell -NoProfile
// -ExecutionPolicy Bypass -File qa/run-all.ps1`); case C-51 of M0-plan.
//
// What this case proves, in one line: the default test command in the READMEs is the exact
// `powershell -NoProfile -ExecutionPolicy Bypass -File qa/run-all.ps1` the DoDs call, and the old
// "the evidence is not committed" claim is gone - replaced, in all three READMEs, by "the evidence is
// in this repository, under `docs/evidence/M0/`".
//
// The CONTRIBUTING.md pointer half of M0-plan's C-51 row is checked by C-49 (this round's briefing put
// it there); this file covers the default command and the evidence wording.
//
// The half only a person can judge: whether the four evidence files that sentence points at really
// answer "which build, when, with which command" (that is C-44's job) and whether the sentence is in
// the place a reader looks (The two main READMEs open an Evidence section; compatibility/README.md
// says it where it hands over `--write`).
//
// Change record - job `red-bookkeeping`, task T-01 (2026-11-24). WHY THE "T-32 IS RED BY DECISION"
// WORDING MOVED: `qa/T-32/m5-regression.test.mjs` is no longer red. `qa/gaps.md` G24 closed it on
// 2026-11-24 - the three snapshot numbers it quotes are recorded and printed, never compared with
// today's build - so the comments and the assertion message below now say "closed by G24" instead of
// "red by decision (PRD C-3)". Nothing was dropped: banning the sentence about `docs/evidence/M5/`
// would still be wrong, because that directory is where T-32 looks for its M5 regression record and a
// reader still has to be told where it is. PRD: `docs/design/prd-2026-11-24-red-bookkeeping.md`.
//
// Second change record, same job and task, from the code review of T-01: TWO GUARDS MOVED IN HERE.
// `qa/M0/case-04` used to assert that `docs/evidence/M5` does not exist and that T-32's source names
// it. Whichever side of the red they sat on, those two are what make the READMEs' sentence about M5
// TRUE rather than merely present, so deleting them with the live-red bookkeeping would have left the
// sentence unguarded - check `docs/evidence/M5/` in, and README.md would quietly say something false
// while every case stayed green. They now live in the third case below, as assertions and not as a
// new `test()`, so the suite's case count is unchanged.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, '..', '..');

const READMES = ['README.md', 'README-zh.md', 'compatibility/README.md'];

/** The default suite command, exactly as the task rows and PRD v4 spell it. */
const SUITE = 'powershell -NoProfile -ExecutionPolicy Bypass -File qa/run-all.ps1';
/** Where M0's device evidence lives, relative to the repository root. */
const EVIDENCE_DIR = 'docs/evidence/M0/';
/**
 * The previous job's evidence, which the READMEs say is NOT in this repository (it lives in that
 * job's docs home instead) and which `qa/T-32/m5-regression.test.mjs` reads for its M5 regression
 * record. Both halves of that sentence are checked below: the directory must stay absent here, and
 * T-32 must keep naming it.
 */
const M5_EVIDENCE_DIR = 'docs/evidence/M5/';
const M5_EVIDENCE_PATH = 'docs/evidence/M5';
const T32_CASE = 'qa/T-32/m5-regression.test.mjs';

/**
 * The old claim this DoD replaces, in the words it was actually written in (README.md and
 * README-zh.md at tag `v0.1.0`): "those need the job's evidence directory, which is not committed" /
 * "那些需要作业的证据目录，它不在仓库里". A README that says either again has reverted the DoD item.
 */
const OLD_WORDING = [
    { what: 'the old "the evidence is not committed" shorthand', pattern: /不(?:再)?入库/ },
    { what: 'the old English claim', pattern: /not committed/i },
    { what: "the old English claim about the evidence directory", pattern: /evidence directory, which is not/i },
    { what: 'the old Chinese claim', pattern: /它不在仓库里/ },
];

/** Whether a sentence says the evidence is *in* the repository (not merely "evidence exists"). */
const IN_REPO = /in this repository|in the repository|committed in this repo|进这个仓库|落在仓库内|在仓库内/;

const repoPath = (relative) => join(repoRoot, relative);
const repoText = (relative) => readFileSync(repoPath(relative), 'utf8');

/** Every fenced code block of a markdown file, as `{ fence, lines }`. */
function fencedBlocks(markdown) {
    const blocks = [];
    let current = null;
    for (const line of markdown.split('\n')) {
        if (current === null) {
            if (/^\s*```/.test(line)) current = { fence: line.trim(), lines: [] };
            continue;
        }
        if (/^\s*```\s*$/.test(line)) {
            blocks.push(current);
            current = null;
            continue;
        }
        current.lines.push(line);
    }
    if (current !== null) blocks.push(current);
    return blocks;
}

/** The commands a reader is meant to type: the block's lines, minus blanks and shell comments. */
function commandLines(block) {
    return block.lines.map((line) => line.trim()).filter((line) => line !== '' && !line.startsWith('#'));
}

/** A markdown file with its fenced code blanked out, so prose checks cannot read a command as prose. */
function proseOf(markdown) {
    let inFence = false;
    return markdown
        .split('\n')
        .map((line) => {
            if (/^\s*```/.test(line)) {
                inFence = !inFence;
                return '';
            }
            return inFence ? '' : line;
        })
        .join('\n');
}

/**
 * Every readable unit of a piece of markdown: a paragraph, a bullet, a numbered item, a heading or a
 * table row - each on its own, whitespace flattened. A bullet is the unit, not the block of bullets,
 * so "a sentence that names the evidence directory" is one sentence and not a list it sits in.
 */
function unitsOf(markdown) {
    const units = [];
    let current = [];
    const flush = () => {
        const text = current.join(' ').replace(/\s+/g, ' ').trim();
        if (text !== '') units.push(text);
        current = [];
    };
    for (const line of markdown.split('\n')) {
        if (line.trim() === '') {
            flush();
            continue;
        }
        if (/^\s*(?:[-*]|\d+\.)\s+/.test(line) || /^#{1,6}\s/.test(line) || /^\s*\|/.test(line)) {
            flush();
            current.push(line.trim());
            continue;
        }
        current.push(line.trim());
    }
    flush();
    return units;
}

/** The `## ...` sections of a markdown file, as `{ heading, body }`. */
function sectionsOf(markdown) {
    const lines = markdown.split('\n');
    const sections = [];
    let current = null;
    for (const line of lines) {
        const heading = /^##\s+(.*)$/.exec(line);
        if (heading !== null) {
            if (current !== null) sections.push(current);
            current = { heading: heading[1].trim(), body: [] };
            continue;
        }
        if (current !== null) current.body.push(line);
    }
    if (current !== null) sections.push(current);
    return sections.map((section) => ({ heading: section.heading, body: section.body.join('\n') }));
}

const readmes = new Map(READMES.map((readme) => [readme, repoText(readme)]));

test('C-51: every README gives the default suite as the exact DoD command', () => {
    const problems = [];
    for (const readme of READMES) {
        const blocks = fencedBlocks(readmes.get(readme)).map(commandLines).filter((commands) => commands.length > 0);

        const standalone = blocks.filter((commands) => commands.length === 1 && commands[0] === SUITE);
        if (standalone.length === 0) {
            const nearMisses = blocks.filter((commands) => commands.some((command) => /run-all\.ps1/.test(command)));
            problems.push(
                readme + ': no one-line code block carries exactly ' + JSON.stringify(SUITE) +
                    (nearMisses.length === 0 ? '' : '; what it carries instead: ' + JSON.stringify(nearMisses))
            );
        }

        // One spelling only: a second, slightly different invocation in the same file is a command the
        // next reader copies and the next DoD cannot name.
        const drift = blocks
            .flat()
            .filter((command) => /run-all\.ps1/.test(command) && command !== SUITE);
        if (drift.length > 0) {
            problems.push(readme + ': a second spelling of the suite command: ' + JSON.stringify(drift));
        }
        console.log('C-51: ' + readme + ' -> ' + SUITE);
    }
    assert.deepEqual(problems, [], 'the default test command is not the one the DoDs call:\n  ' + problems.join('\n  '));
});

test('C-51: all three READMEs say the evidence is in the repository, under docs/evidence/M0/', () => {
    const problems = [];
    for (const readme of READMES) {
        const units = unitsOf(proseOf(readmes.get(readme)));
        const naming = units.filter((unit) => unit.includes(EVIDENCE_DIR));
        if (naming.length === 0) {
            problems.push(readme + ': never names `' + EVIDENCE_DIR + '`');
            continue;
        }
        if (!naming.some((unit) => IN_REPO.test(unit))) {
            problems.push(
                readme + ': names `' + EVIDENCE_DIR + '` but never says it lives in this repository; the sentence(s): ' +
                    JSON.stringify(naming.map((unit) => unit.slice(0, 140)))
            );
        }
    }

    // The two main READMEs open a section of their own for it: that is where a reader looks, and where
    // the old "not committed" paragraph used to sit.
    const main = ['README.md', 'README-zh.md'];
    for (const readme of main) {
        const section = sectionsOf(readmes.get(readme)).find(
            (candidate) => /^(evidence|证据)/i.test(candidate.heading) && candidate.heading.split(/\s/).length <= 3
        );
        if (section === undefined) {
            problems.push(readme + ': no `## Evidence` / `## 证据` section of its own');
            continue;
        }
        const body = section.body;
        if (!body.includes(EVIDENCE_DIR)) problems.push(readme + ': its evidence section does not name `' + EVIDENCE_DIR + '`');
        if (!IN_REPO.test(unitsOf(body).join(' '))) {
            problems.push(readme + ': its evidence section does not say the evidence is in this repository');
        }
        // The four files the sentence promises. It is the same list the sealed evidence answers to (C-44);
        // here only that the README names them, so a reader can tell what "the evidence" is.
        for (const file of ['measure.json', 'measure-raw.txt', 'device-test.json', 'rebuild.txt']) {
            if (!body.includes(file)) problems.push(readme + ': its evidence section never names `' + file + '`');
        }
    }
    assert.deepEqual(problems, [], 'the evidence wording is not the one T-11 DoD 5 asks for:\n  ' + problems.join('\n  '));
});

test('C-51: the old "the evidence is not committed" claim is gone from all three READMEs, and the sentence about the previous job\'s evidence is still true', () => {
    const hits = [];
    for (const readme of READMES) {
        const text = readmes.get(readme);
        for (const old of OLD_WORDING) {
            if (old.pattern.test(text)) hits.push(readme + ': ' + old.what);
        }

        // The same claim written as a sentence about the evidence directory as a whole. The previous
        // job's evidence (`docs/evidence/M5/`) is absent from this repository and the README has to keep
        // saying so - it is where `qa/T-32` looks for its M5 regression record - so a unit that names M5
        // is read, not banned. `qa/T-32` itself is closed by `qa/gaps.md` G24 (2026-11-24: its snapshot
        // numbers are recorded and printed, not compared), so the absence no longer reddens anything;
        // the sentence that explains the absence is what still has to be there.
        for (const unit of unitsOf(proseOf(text))) {
            if (unit.includes('M5')) continue;
            if (!/docs\/evidence\//.test(unit)) continue;
            if (/(?:不在|不进)[^。.\n]{0,8}仓库|not in (?:this )?repo(?:sitory)?/i.test(unit)) {
                hits.push(readme + ': the evidence directory is still said to be outside the repository: "' + unit.slice(0, 140) + '"');
            }
        }
    }
    assert.deepEqual(
        hits,
        [],
        'a README still carries the claim T-11 DoD 5 replaces ("证据在仓库内 ' + EVIDENCE_DIR + '"):\n  ' + hits.join('\n  ')
    );

    // The neighbouring sentence about the *previous* job's evidence (`docs/evidence/M5/`) says it is not
    // in this repository, and that one is true and must stay: it is where `qa/T-32` looks for the M5
    // regression record, and T-32 is closed by `qa/gaps.md` G24 (2026-11-24) - its snapshot numbers are
    // recorded, not compared - not by that evidence reappearing. The sentence still has to say where the
    // evidence is, so a blanket ban would have deleted it: it is checked rather than banned.
    const mentionsM5 = READMES.filter((readme) => readmes.get(readme).includes(M5_EVIDENCE_DIR));
    assert.ok(
        mentionsM5.length > 0,
        'no README mentions `' + M5_EVIDENCE_DIR + '`: `qa/T-32` (closed by `qa/gaps.md` G24, 2026-11-24) reads that ' +
            'directory for its M5 regression record, and where it is would then be explained nowhere'
    );
    console.log('C-51: `' + M5_EVIDENCE_DIR + '` (the past job\'s evidence) still explained in: ' + mentionsM5.join(', '));

    // The two checks below are what make that sentence TRUE rather than merely present, so keeping the
    // words without them would leave the READMEs free to go quietly false. They moved here from
    // `qa/M0/case-04` with the code review of T-01 (see the change record at the top of this file); they
    // are assertions inside this case, not a case of their own, so the suite's count does not move.
    //
    // 1. The directory really is not in this repository. That is exactly the claim README.md and
    //    README-zh.md make ("which is not in this repository" / "那份证据不在本仓库里"), so this is the
    //    fact to check - not "`docs/evidence/` holds only `M0`", which a later job may make untrue for a
    //    reason that says nothing about the previous job's evidence.
    assert.equal(
        existsSync(join(repoRoot, M5_EVIDENCE_PATH)),
        false,
        '`' + M5_EVIDENCE_DIR + '` exists in this repository, so the sentence kept by ' + mentionsM5.join(', ') +
            ' is false: it says the previous job\'s evidence is not here, and now it is'
    );

    // 2. The case that sentence is about still reads that directory, so "it is where T-32 looks" is a
    //    statement about this tree and not about a directory nobody opens any more. Either spelling
    //    counts: the literal path, or the same path built segment by segment. The real loader builds it
    //    (`path.join(REPO_ROOT, 'docs', 'evidence', 'M5')`), so a check that accepted only the literal
    //    would call the case red the day somebody tidied its header comment while the code went on
    //    reading exactly that directory - a false red, and the one thing this guard must not be.
    const NAMES_OR_BUILDS_M5 = /docs\/evidence\/M5|['"]docs['"]\s*,\s*['"]evidence['"]\s*,\s*['"]M5['"]/;
    assert.match(
        repoText(T32_CASE),
        NAMES_OR_BUILDS_M5,
        '`' + T32_CASE + '` no longer names or builds `' + M5_EVIDENCE_PATH + '`, so the sentence the ' +
            'READMEs keep about it points at a directory the case does not read'
    );
});
