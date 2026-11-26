// T-11 / C-49 - t11-contributing. Case of M0-plan section 4 ("### T-11 — 规则文件与三份 README").
// Traceability: docs/tasks/tasks.md v11 T-11 DoD item 1 ("`CONTRIBUTING.md` 恰好四个一级规则节；每节写出
// 本仓库踩过的那个具体事故") and item 2 ("「证据」节下两个二级节：QA 计划冻结规则与用例表模板"),
// together with PRD v4 M0 DoD 8 ("a newcomer only reads the README"); case C-49 of M0-plan.
// Amended 2026-11-25 by the job `rules-three`, docs/tasks/tasks.md v1 T-01 DoD item 5 ("QA 改它：接受五个顶层
// 段，且第五个必须是这条规则段（点名制，不是把 4 改成 5）；「证据段恰好两个子段」保持不动；并且它必须仍然能红"):
// the first test below now accepts five top-level sections and pins the fifth BY NAME. Only that count/shape
// half moved; the evidence sub-section half and every other assertion are the ones T-11 DoD 2 stands on.
//
// What this case proves, in one line: `CONTRIBUTING.md` holds the four top-level rule sections of T-11 DoD 1
// - each still carried by exactly one such section, each naming the concrete incident this repository already
// paid for - plus, as the fifth, the three-rules section T-01 adds (pinned by its title, so a fifth section
// called anything else is red); the evidence section holds exactly the two sub-sections the DoD names (the
// frozen-QA-plan rule and the case-table template); and all three READMEs link back to that file.
//
// The half only a person can judge: whether each section's incident is really the incident that
// happened (the numbers, the paths, the commands). This case checks that the section names a concrete
// artifact (`qa/run-all.ps1:18-26`, `ADR 0006`, `G24`, a byte count) and at least one keyword of the
// incident family; that the story is the true one is read by a person against `qa/gaps.md` and the
// ADRs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, '..', '..');

const CONTRIBUTING = 'CONTRIBUTING.md';
/** The three READMEs: the file path, and the directory a relative link inside it resolves against. */
const READMES = ['README.md', 'README-zh.md', 'compatibility/README.md'];

const repoPath = (relative) => join(repoRoot, relative);
const repoText = (relative) => readFileSync(repoPath(relative), 'utf8');

/** Every heading of a markdown file, outside fenced code: `{ level, text, line }`. */
function headingsOf(markdown) {
    const lines = markdown.split('\n');
    const headings = [];
    let inFence = false;
    lines.forEach((line, index) => {
        if (/^\s*```/.test(line)) {
            inFence = !inFence;
            return;
        }
        if (inFence) return;
        const match = /^(#{1,6})\s+(.*)$/.exec(line);
        if (match !== null) headings.push({ level: match[1].length, text: match[2].trim(), line: index });
    });
    return headings;
}

/** The heading's own title, before the dash that introduces the explanation after it. */
const titleOf = (heading) => heading.split(/——|—|:|：/)[0].trim();

/** The body of a heading: its lines up to the next heading at the same level or higher. */
function bodyOf(markdown, heading) {
    const lines = markdown.split('\n');
    const next = headingsOf(markdown).find((other) => other.line > heading.line && other.level <= heading.level);
    return lines.slice(heading.line + 1, next === undefined ? lines.length : next.line).join('\n');
}

/**
 * The title of the fifth top-level section, exactly as T-01 DoD item 1 writes it (`docs/tasks/tasks.md` v1:
 * "第五段是这三条规则", holding `### R1` / `### R2` / `### R3`). The first test below pins the fifth section by
 * this NAME: a count of five would pass a file whose fifth section is anything at all.
 */
const RULES_TITLE = '三条从真错里长出来的规矩（2026-11-25）';

/**
 * The four rules DoD item 1 names, each with the heading words that name it and the incident words
 * this repository's incident really left behind (CONTRIBUTING.md tells each story once; these are
 * the words that story cannot lose without losing the incident itself).
 */
const RULES = [
    {
        name: 'encoding',
        heading: /(编码|encoding)/i,
        incident: [/PowerShell 5\.1/i, /\bANSI\b/i, /U\+FFFD/i, /\bBOM\b/i],
        what: 'the PowerShell 5.1 / ANSI / U+FFFD incident (a non-ASCII literal written through a code page)',
    },
    {
        name: 'line endings',
        heading: /(换行|line[ -]?ending)/i,
        incident: [/autocrlf/i, /\bCRLF\b/i, /\b267\b/],
        what: 'the core.autocrlf / CRLF incident (same source, two manifests, 267 bytes apart)',
    },
    {
        name: 'build',
        heading: /(构建|build)/i,
        incident: [/守护进程/, /\bdaemon\b/i, /DEVECO_SDK_HOME/],
        what: 'the hvigor daemon / DEVECO_SDK_HOME incident (a build that succeeds on a dead toolchain)',
    },
    {
        name: 'evidence',
        heading: /(证据|evidence)/i,
        incident: [/\bG12\b/, /\bG24\b/, /docs\/evidence/, /qa\/gaps\.md/],
        what: 'the evidence incident (a dump never written down, and evidence that expires)',
    },
];

const contributing = repoText(CONTRIBUTING);
const levelOne = headingsOf(contributing).filter((heading) => heading.level === 1);
/** The three-rules section's heading, when the file carries it at top level; `undefined` when it does not. */
const rulesHeading = levelOne.find((heading) => titleOf(heading.text) === RULES_TITLE);

test('C-49: CONTRIBUTING.md is five top-level sections - the four rules, plus the three-rules section beside them', () => {
    assert.ok(existsSync(repoPath(CONTRIBUTING)), '`' + CONTRIBUTING + '` does not exist; T-11 DoD 1 has nothing to read');
    assert.ok(
        statSync(repoPath(CONTRIBUTING)).size > 0,
        '`' + CONTRIBUTING + '` is empty (' + statSync(repoPath(CONTRIBUTING)).size + ' bytes)'
    );

    assert.equal(
        levelOne.length,
        5,
        'T-11 DoD 1 says `CONTRIBUTING.md` holds exactly four top-level (`#`) rule sections, and T-01 DoD 1 adds ' +
            'the three-rules section as the fifth beside them; it holds ' + levelOne.length + ': ' +
            JSON.stringify(levelOne.map((heading) => heading.text))
    );

    // The fifth is pinned by NAME, not by the count. "Five top-level sections" alone would pass a file whose
    // fifth section says anything at all, so the count above only opens the door: this is the assertion that
    // says which section was added.
    assert.ok(
        rulesHeading !== undefined,
        'no top-level (`#`) section is titled ' + JSON.stringify(RULES_TITLE) + '; T-01 DoD 1 says the fifth ' +
            'section is that rules section, and the top-level sections are: ' +
            JSON.stringify(levelOne.map((heading) => heading.text))
    );
    assert.equal(
        levelOne.indexOf(rulesHeading),
        4,
        'the three-rules section ' + JSON.stringify(rulesHeading.text) + ' is top-level section ' +
            (levelOne.indexOf(rulesHeading) + 1) + ', not the fifth; T-01 DoD 1 puts it beside the four old rules, ' +
            'and the first four are the four rules T-11 DoD 1 names, unchanged'
    );

    // Each of the four headings must be the heading of one of the four named rules, and no two
    // headings may claim the same rule - a fifth heading renamed into one of the four would leave a
    // rule without a section while the count still read five. The scan runs over all five sections,
    // the rules section included: it may carry none of the four names, and a title that claimed one
    // would redden the rule it claimed instead of being skipped.
    const unmatchedHeadings = [];
    const unmatchedRules = [];
    const claimed = new Map();
    for (const rule of RULES) {
        const matches = levelOne.filter((heading) => rule.heading.test(titleOf(heading.text)));
        if (matches.length !== 1) {
            unmatchedRules.push(rule.name + ' -> ' + matches.length + ' heading(s): ' + JSON.stringify(matches.map((match) => match.text)));
            continue;
        }
        claimed.set(matches[0].text, rule.name);
    }
    for (const heading of levelOne) {
        if (claimed.has(heading.text)) continue;
        // The three-rules section is the fifth and carries none of the four rules - that is exactly what
        // `unmatchedRules` above just checked. Every other unclaimed section is an extra rule section, which
        // is the thing this half exists to catch.
        if (heading === rulesHeading) continue;
        unmatchedHeadings.push(heading.text);
    }
    assert.deepEqual(
        unmatchedRules,
        [],
        'a rule named by T-11 DoD 1 (encoding / line endings / build / evidence) is not carried by exactly one top-level section:\n  ' +
            unmatchedRules.join('\n  ')
    );
    assert.deepEqual(
        unmatchedHeadings,
        [],
        'these top-level sections carry none of the four rules (a rule counts only when its title says which rule it is), ' +
            'and they are not the three-rules section either: ' + JSON.stringify(unmatchedHeadings)
    );
});

test('C-49: every rule section names the concrete incident this repository paid for', () => {
    const problems = [];
    for (const rule of RULES) {
        const heading = levelOne.find((candidate) => rule.heading.test(titleOf(candidate.text)));
        if (heading === undefined) {
            problems.push(rule.name + ': no top-level section (already reported by the count above)');
            continue;
        }
        const body = bodyOf(contributing, heading);

        // A rule section tells the incident first, then states the rule. The incident is the half the
        // DoD is about, so the keywords are looked for before the rules start - a "how to notice it came
        // back" line further down does not tell the story of what happened.
        const parts = body.split(/\*\*规则/);
        if (parts.length < 2) {
            problems.push(heading.text + ': the section has no `**规则**` part, so it is not rule + incident');
        }
        const incident = parts[0];

        const words = [].concat(rule.incident);
        const hit = words.some((word) => (word instanceof RegExp ? word.test(incident) : incident.includes(word)));
        if (!hit) {
            problems.push(
                heading.text + ': the incident it exists for (' + rule.what + ') is not told; none of ' +
                    words.map(String).join(' / ') + ' appears before the rules start'
            );
        }

        // An incident is a thing that happened here, so the section names a thing that exists here:
        // a file, a script line, an ADR, a gap id, a byte count. "Be careful" is not an incident.
        const artifact = /`[^`\n]+`|\bADR \d{4}\b|\bG\d{2}\b|\b\d+\s*(?:bytes|字节)\b/.exec(incident);
        if (artifact === null) {
            problems.push(
                heading.text + ': the incident carries no concrete reference (no path, ADR id, G-id or byte count); ' +
                    'T-11 DoD 1 asks for the incident, not a habit'
            );
        } else {
            console.log('C-49: ' + heading.text + ' -> ' + artifact[0]);
        }
    }
    assert.deepEqual(problems, [], 'a rule section does not carry its incident:\n  ' + problems.join('\n  '));
});

test('C-49: the evidence section holds exactly the two sub-sections T-11 DoD 2 names', () => {
    const evidenceRule = RULES.find((rule) => rule.name === 'evidence');
    const evidenceHeading = levelOne.find((heading) => evidenceRule.heading.test(titleOf(heading.text)));
    assert.ok(evidenceHeading !== undefined, '`' + CONTRIBUTING + '` has no top-level evidence section');

    const body = bodyOf(contributing, evidenceHeading);
    const evidenceEnd = evidenceHeading.line + body.split('\n').length;
    const subSections = headingsOf(contributing).filter(
        (heading) => heading.level === 2 && heading.line > evidenceHeading.line && heading.line <= evidenceEnd
    );

    assert.equal(
        subSections.length,
        2,
        'T-11 DoD 2 says the evidence section holds exactly two `##` sub-sections (the frozen-QA-plan rule and ' +
            'the case-table template); it holds ' + subSections.length + ': ' + JSON.stringify(subSections.map((heading) => heading.text))
    );

    const freeze = subSections.filter((heading) => /(计划|plan)/i.test(heading.text) && /(冻结|freeze)/i.test(heading.text));
    const template = subSections.filter((heading) => /(用例表|模板|template|table)/i.test(heading.text));
    assert.equal(freeze.length, 1, 'no single sub-section states the "QA plan is frozen before the first case" rule: ' +
        JSON.stringify(subSections.map((heading) => heading.text)));
    assert.equal(template.length, 1, 'no single sub-section is the case-table template: ' +
        JSON.stringify(subSections.map((heading) => heading.text)));

    // The freeze rule is a rule about a moment, so the moment has to be in it: before the first case.
    const freezeBody = bodyOf(contributing, freeze[0]);
    assert.match(
        freezeBody,
        /第一个用例|首条用例|before the first case/i,
        'the frozen-plan sub-section never says the plan is frozen before the first case is written'
    );

    // The template is a table, and the columns of that table are what a reader fills in: which task,
    // which case, which DoD item, which criterion, which command.
    const tableLines = bodyOf(contributing, template[0])
        .split('\n')
        .map((line) => line.trim())
        .filter((line) => line.startsWith('|'));
    assert.ok(tableLines.length >= 2, 'the case-table template holds no table (no `| ... |` rows)');
    const header = tableLines[0]
        .split('|')
        .map((cell) => cell.trim())
        .filter((cell) => cell !== '');
    const columns = [
        { what: 'task id', pattern: /task\s*id/i },
        { what: 'case id', pattern: /case\s*id/i },
        { what: 'DoD item', pattern: /DoD/i },
        { what: 'criterion', pattern: /判据|criteri|expected/i },
        { what: 'command', pattern: /命令|command/i },
    ];
    const missing = columns.filter((column) => !header.some((cell) => column.pattern.test(cell))).map((column) => column.what);
    assert.deepEqual(missing, [], 'the case-table template has no column for: ' + missing.join(', ') + '; header is ' + JSON.stringify(header));
    console.log('C-49: case-table columns -> ' + JSON.stringify(header));
});

test('C-49: all three READMEs link to that same CONTRIBUTING.md', () => {
    const problems = [];
    for (const readme of READMES) {
        const text = repoText(readme);
        // A link, not a mention: the target has to resolve - from the README's own directory - to
        // this repository's CONTRIBUTING.md. A relative link written in compatibility/README.md is
        // `../CONTRIBUTING.md`, and a link that resolves somewhere else points nowhere.
        const targets = [...text.matchAll(/\]\(([^)\s]*CONTRIBUTING\.md(?:#[^)\s]*)?)\)/g)].map((match) => match[1].split('#')[0]);
        if (targets.length === 0) {
            problems.push(readme + ': no markdown link to `CONTRIBUTING.md`');
            continue;
        }
        const resolved = targets.map((target) => resolve(repoRoot, dirname(readme), target));
        const expected = repoPath(CONTRIBUTING);
        if (!resolved.includes(expected)) {
            problems.push(
                readme + ': the link target(s) ' + JSON.stringify(targets) + ' resolve to ' + JSON.stringify(resolved) +
                    ', not to ' + expected
            );
            continue;
        }
        if (!existsSync(expected)) problems.push(readme + ': the link resolves to a file that does not exist');
    }
    assert.deepEqual(problems, [], 'a README does not point at the repository rules:\n  ' + problems.join('\n  '));
});
