// T-01 / rules-three. Case of the job `rules-three`: `docs/tasks/tasks.md` v1, row T-01, of
// `docs/design/prd-2026-11-25-rules-three.md` v1.
// Traceability: T-01 DoD item 1 ("`CONTRIBUTING.md` 的顶层段从四个变五个，前四个一字未动，第五段是这三条规则；
// 「证据」段仍恰好两个子段（不许把规则塞进去）"), item 2 ("三条规则的文字与 draft.md 逐字相同（复制，不是重述）")
// and item 4 ("它能抓真错：...把第五段删掉、把某个顶层段改名、把规则塞进证据段（变成三个子段），三种破坏各自会红").
//
// What this case proves, in one line: `CONTRIBUTING.md` holds exactly five top-level (`#`) sections - the
// four rules it already carried, unchanged and in their order, and, fifth, the three rules (R1/R2/R3, each
// named once, each stating the mistake it prevents and how to notice it coming back) - the rules' text is
// the draft's text copied and not retold, and the evidence section still holds exactly its two `##`
// sub-sections.
//
// Why that shape, and not "a section exists". The first attempt at these three rules appended them INSIDE
// the evidence section as a third `##` sub-section; `qa/T-11/case-49-contributing-rules.test.mjs` went red
// for exactly that ("the evidence section holds exactly two sub-sections") and the commit was reverted
// (`04fd592`). The rules are a section beside the four, never a sub-section of one, and both halves of that
// sentence are asserted below - which is also why this case goes red on the shape the revert removed.
//
// Why the draft's text is pinned here, in full. The draft lives in the job folder, and the job folder is
// dropped when the job ends - that is R2's own point, and this task must not break its own rule. A case
// that read the draft there would be green today and prove nothing tomorrow, so the draft's words are
// copied into `DRAFT_BODY_LINES` below and this file becomes the copy of record: a changed word in
// `CONTRIBUTING.md` is red here, and re-editing the rules on purpose means editing that constant in the
// same change (a rules change, not a typo).
//
// The half only a person can judge: whether each rule really prevents the mistake it names (R1's
// compressed quote still called "verbatim", R2's red run that lived only in a terminal, R3's change with
// no control package). This case knows only that each rule is there once, that it says what it prevents
// and how to see it come back, and that its words are the draft's words.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, '..', '..');

const CONTRIBUTING = 'CONTRIBUTING.md';
const repoPath = (relative) => join(repoRoot, relative);

/** The fifth section's heading, exactly as the draft writes it (it is `##` there; a top-level section is `#`). */
const RULES_TITLE = '三条从真错里长出来的规矩（2026-11-25）';

/**
 * The four headings `CONTRIBUTING.md` already carried before this task, in their order. That file is their
 * file and T-01 adds a section beside them: after the change the old four must read the same, or the change
 * edited a rule instead of adding one.
 */
const OLD_HEADINGS = [
    '编码 —— 中文只经 Node 或编辑器的手',
    '换行 —— 换行是构建输入的一部分',
    '构建 —— 一条命令、`--no-daemon`、不靠人的 PATH',
    '证据 —— 结论必须落成仓库里的文件'
];

/**
 * The three rules, each with the marker that names it and the mistake it exists for. The mistake is here so
 * a failure says which rule stopped carrying its own reason, not only which marker went missing.
 */
const RULES = [
    { marker: 'R1', what: 'a quote that was compressed and still called "verbatim"' },
    { marker: 'R2', what: 'the red half of test-first kept in a terminal instead of the commit message' },
    { marker: 'R3', what: 'a change that makes A earlier, with no control package to separate B\'s cost' }
];

/**
 * The three bullets the draft gives every rule: what mistake it prevents, what the rule is, and how to
 * notice the mistake coming back. M1 DoD item 1 asks for the first and the third of those in words.
 */
const RULE_BULLETS = ['**它防的错**', '**规则**', '**怎么看出来**'];

/**
 * The draft's own words, line for line: the body under its `## 三条从真错里长出来的规矩（2026-11-25）` heading,
 * copied out of the job's `draft.md`. `''` is a blank line of the draft, kept so a reader can put this array
 * beside the draft and compare without guessing. The heading itself is `##` in the draft and `#` here,
 * because in `CONTRIBUTING.md` it is a top-level section; that one marker is the only difference, and the
 * breakage test at the bottom of this file shows a changed word is still caught. No word here may be edited
 * to make `CONTRIBUTING.md` pass: that would turn the copy of record into a second draft.
 */
const DRAFT_BODY_LINES = [
    '',
    '每一条都对应一次**已经发生的错**，并各自带一个能把同类错误一眼看出来的办法。规则再多一条，被读到的概率就低一分，所以只写这三条。',
    '',
    '### R1 — 引用执行者原话的段落只能「复制」，不能「手打」',
    '',
    '- **它防的错**：ADR 里写着「逐字引自 `Q-03`」，实际是压缩改写的四条路，还把最能打动决策者的那一句整段删了。抓到它的是文档评审的逐行比对——也就是说，写的人自己是看不出来的。',
    '- **规则**：ADR / CRD 里凡引用执行者原话的段落，必须**从原文件整段复制**得来，不许重述、不许精简；段首写一行来源（例：`引文来源：inbox/Q-03.md §3，第 49–95 行`）。**「逐字」这两个字只有在做过逐行比对之后才许出现**，否则写「摘录」。',
    '- **怎么看出来**：文档评审的第一件事，是拿来源文件与引文逐行比。来源文件在作业目录里、会随之消失，所以来源行号必须写在引文旁边。',
    '',
    '### R2 — 红的那一次输出进 **commit message**，不是进作业目录',
    '',
    '- **它防的错**：DoD 写着「先红后绿，两段输出都贴」，红的那次只活在当时的终端与给 PM 的消息里。作业目录里的 `.md` 看似补上了，可**作业目录随作业消失**——换一个人、换一天，就只剩一句「据说先红过」。同一个毛病在两个作业里各犯一次（`qa/gaps.md` G49）。',
    '- **规则**：先红后绿的两段输出，绿的那段放作业目录，**红的必须进 commit message**（截取断言消息那几行就够）。commit message 是唯一跟着代码走的记录。',
    '- **怎么看出来**：`git log` 里每一条声称「先红后绿」的任务提交，正文必须含 `RED` 字样与至少一条断言消息。可以 grep。',
    '',
    '### R3 — 「A 早一点、B 不许变晚」的改动必须带**对照包**',
    '',
    '- **它防的错**：一个改动换来「闪屏早 230 ms、笔记晚 250 ms」。这个结论之所以可信，是因为执行者自己想到做了一个**对照包**（同样多一个文件、规则写成原值等于没改）；没有它，那 250 ms 会被误记成「多一个文件的成本」，结论就是错的。',
    '- **规则**：任何 DoD 里有「X 不得变差」的改动，DoD 必须同时要求一个**同形、无效果的对照包**，用它把「改动本身的代价」与「多一个文件 / 多一次请求的代价」分开。成本是一次额外构建。',
    '- **怎么看出来**：DoD 里没有对照包的这类任务，评审直接判「结论不可信」，而不是判「代码不对」。',
    '',
];

const DRAFT_BODY = DRAFT_BODY_LINES.join('\n');

function contributingText() {
    assert.ok(existsSync(repoPath(CONTRIBUTING)), '`' + CONTRIBUTING + '` does not exist; T-01 DoD 1 has nothing to read');
    const bytes = statSync(repoPath(CONTRIBUTING)).size;
    assert.ok(bytes > 0, '`' + CONTRIBUTING + '` is empty (' + bytes + ' bytes)');
    return readFileSync(repoPath(CONTRIBUTING), 'utf8');
}

/** Every heading of a markdown file, outside fenced code: `{ level, text, line }`, `line` 0-based. */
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

/** A heading's own title: the words before the dash that introduces the explanation after it. */
const titleOf = (heading) => heading.split(/——|—|:|：/)[0].trim();

/**
 * One heading's body: the lines after it, up to the next heading at the same level or a higher one.
 * `{ start, end, lines, text }`; `start` and `end` are 0-based line numbers, `end` exclusive.
 */
function sectionOf(markdown, heading) {
    const lines = markdown.replace(/\r\n/g, '\n').split('\n');
    const next = headingsOf(markdown).find((other) => other.line > heading.line && other.level <= heading.level);
    const start = heading.line + 1;
    const end = next === undefined ? lines.length : next.line;
    return { start, end, lines: lines.slice(start, end), text: lines.slice(start, end).join('\n') };
}

const levelOneOf = (markdown) => headingsOf(markdown).filter((heading) => heading.level === 1);

/** The rules section's heading, or undefined when the file does not carry that section at top level. */
const rulesHeadingOf = (markdown) => levelOneOf(markdown).find((heading) => titleOf(heading.text) === RULES_TITLE);

/** The evidence section's heading, or undefined when the file has no such top-level section. */
const evidenceHeadingOf = (markdown) =>
    levelOneOf(markdown).find((heading) => /(证据|evidence)/i.test(titleOf(heading.text)));

/**
 * A markdown text as its paragraphs: blocks separated by a blank line, each block's lines joined by one
 * space. Comparing two texts this way tolerates what is formatting - a re-wrapped line, an extra blank
 * line - and catches what is not formatting: one changed word changes its block.
 */
function blocksOf(markdown) {
    return markdown
        .replace(/\r\n/g, '\n')
        .split(/\n(?:[ \t]*\n)+/)
        .map((block) =>
            block
                .split('\n')
                .map((line) => line.trim())
                .filter((line) => line !== '')
                .join(' ')
        )
        .filter((block) => block !== '');
}

/** The first place two strings differ, with a little of both around it, for a readable failure. */
function differenceAt(here, draft) {
    const limit = Math.min(here.length, draft.length);
    let index = 0;
    while (index < limit && here[index] === draft[index]) index++;
    const from = Math.max(0, index - 24);
    return (
        'first difference at character ' + (index + 1) + ':\n'
        + '      draft: ...' + JSON.stringify(draft.slice(from, index + 24)) + '\n'
        + '      here:  ...' + JSON.stringify(here.slice(from, index + 24))
    );
}

/** Problems with the file's five-section shape: how many, in which order, and what the fifth one is. */
function shapeProblems(markdown) {
    const problems = [];
    const levelOne = levelOneOf(markdown);
    if (levelOne.length !== 5) {
        problems.push(
            'CONTRIBUTING.md must hold five top-level (`#`) sections - the four rules it already had, plus the '
            + 'rules section T-01 adds as the fifth; it holds ' + levelOne.length + ': '
            + JSON.stringify(levelOne.map((heading) => heading.text))
        );
    }
    const expected = OLD_HEADINGS.concat([RULES_TITLE]);
    const actual = levelOne.map((heading) => heading.text);
    for (let index = 0; index < Math.max(expected.length, actual.length); index++) {
        if (actual[index] === expected[index]) continue;
        problems.push(
            'top-level section ' + (index + 1) + ' is ' + JSON.stringify(actual[index] === undefined ? null : actual[index])
            + ', not ' + JSON.stringify(expected[index] === undefined ? null : expected[index])
            + (index < OLD_HEADINGS.length
                ? ' (the four rules that were already there read the same afterwards; a section renamed or moved is a rule edited, not a section added)'
                : ' (the fifth section is the three rules, at the end, beside 证据)')
        );
    }
    return problems;
}

/** Problems with the three rules themselves: each named once, in the rules section, with its own reasons. */
function markerProblems(markdown) {
    const problems = [];
    const headings = headingsOf(markdown);
    const rulesHeading = rulesHeadingOf(markdown);
    const rulesSection = rulesHeading === undefined ? undefined : sectionOf(markdown, rulesHeading);

    for (const rule of RULES) {
        // `\bR1\b` and not a plain `R1` search: the file already says `R10` (the frozen-QA-plan sub-section),
        // and a substring search would count that as an R1 that is not there.
        const occurrences = markdown.match(new RegExp('\\b' + rule.marker + '\\b', 'g')) ?? [];
        if (occurrences.length !== 1) {
            problems.push(
                rule.marker + ' (' + rule.what + ') is named ' + occurrences.length + ' times in CONTRIBUTING.md; the '
                + 'rules section names each of its three rules exactly once - a rule named twice is a rule read past'
            );
        }
        const heads = headings.filter((heading) => titleOf(heading.text) === rule.marker);
        if (heads.length !== 1) {
            problems.push(
                rule.marker + ' has ' + heads.length + ' headings of its own (' + JSON.stringify(heads.map((heading) => heading.text))
                + '); each rule is one `### ' + rule.marker + ' - ...` heading, so a reader can find it'
            );
            continue;
        }
        if (rulesSection !== undefined && (heads[0].line < rulesSection.start || heads[0].line >= rulesSection.end)) {
            problems.push(
                rule.marker + ' (line ' + (heads[0].line + 1) + ') sits outside the rules section: the three rules live '
                + 'in the fifth top-level section, not in one of the four rules that were already there'
            );
        }
        const body = sectionOf(markdown, heads[0]).text;
        const missing = RULE_BULLETS.filter((bullet) => !body.includes(bullet));
        if (missing.length !== 0) {
            problems.push(
                rule.marker + ' does not state ' + missing.join(' / ') + '; M1 DoD item 1 asks each rule to say which '
                + 'mistake it prevents and how to notice it coming back, and a rule that says neither is a habit'
            );
        }
    }
    return problems;
}

/** Problems with the evidence section: the rules must not be a third sub-section of it. */
function evidenceProblems(markdown) {
    const problems = [];
    const evidenceHeading = evidenceHeadingOf(markdown);
    if (evidenceHeading === undefined) {
        return ['CONTRIBUTING.md has no top-level evidence section, so "the rules are not a sub-section of it" cannot be checked'];
    }
    const evidence = sectionOf(markdown, evidenceHeading);
    const subSections = headingsOf(markdown).filter(
        (heading) => heading.level === 2 && heading.line >= evidence.start && heading.line < evidence.end
    );
    if (subSections.length !== 2) {
        problems.push(
            'the evidence section holds exactly two `##` sub-sections (the frozen-QA-plan rule and the case-table '
            + 'template); it holds ' + subSections.length + ': ' + JSON.stringify(subSections.map((heading) => heading.text))
            + ' - a rule pushed in here becomes a sub-section of 证据, which is the shape `04fd592` reverted'
        );
    }
    if (evidence.text.includes(RULES_TITLE)) {
        problems.push(
            'the rules section\'s heading appears inside the evidence section\'s body; the three rules are a top-level '
            + 'section beside 证据, not part of it'
        );
    }
    return problems;
}

/** Problems with the rules' text itself: it must be the draft's words, copied and not retold (R1's own rule). */
function textProblems(markdown) {
    const rulesHeading = rulesHeadingOf(markdown);
    if (rulesHeading === undefined) {
        return [
            'CONTRIBUTING.md has no top-level section titled ' + JSON.stringify(RULES_TITLE)
            + ', so there is no rules text to compare with the draft'
        ];
    }
    const here = blocksOf(sectionOf(markdown, rulesHeading).text);
    const draft = blocksOf(DRAFT_BODY);
    const problems = [];
    for (let index = 0; index < Math.max(draft.length, here.length); index++) {
        if (here[index] === draft[index]) continue;
        problems.push(
            'paragraph ' + (index + 1) + ' of the rules section ' + (here[index] === undefined ? 'is missing' : 'is not the draft\'s paragraph ' + (index + 1))
            + '; the rules are copied from the draft, not retold (R1, and T-01 DoD 2 says so for these three rules too).\n'
            + '    ' + (here[index] === undefined
                ? 'draft has: ' + JSON.stringify(draft[index])
                : differenceAt(here[index], draft[index] ?? ''))
        );
    }
    return problems;
}

function expectNoProblems(problems, what) {
    assert.deepEqual(problems, [], what + '\n  ' + problems.join('\n  '));
}

test('T-01 DoD 1: five top-level sections - the old four unchanged, the rules as the fifth', () => {
    expectNoProblems(shapeProblems(contributingText()), 'CONTRIBUTING.md is not the four old rule sections plus the rules section as the fifth:');
});

test('T-01 DoD 1: R1, R2 and R3 are each named once, in the rules section, saying what they prevent', () => {
    expectNoProblems(markerProblems(contributingText()), 'the three rules are not each present and complete:');
});

test('T-01 DoD 2: the rules\' text is the draft\'s text, copied and not retold', () => {
    const problems = textProblems(contributingText());
    expectNoProblems(problems, 'the rules section is not the draft, word for word:');
    console.log('T-01: the rules section reads as the draft\'s ' + blocksOf(DRAFT_BODY).length + ' paragraph(s)');
});

test('T-01 DoD 1: the rules are a section beside 证据, not a third sub-section inside it', () => {
    expectNoProblems(evidenceProblems(contributingText()), 'the rules were pushed into the evidence section:');
});

test('T-01 DoD 4: this case bites - section deleted, section renamed, rules pushed into 证据, one word changed', () => {
    const lines = contributingText().replace(/\r\n/g, '\n').split('\n');
    const rulesLine = lines.findIndex((line) => line.trim() === '# ' + RULES_TITLE);
    assert.notEqual(
        rulesLine,
        -1,
        'no line reads `# ' + RULES_TITLE + '`, so the breakage test below has no section to break'
    );

    const breakages = [
        {
            name: 'the fifth section deleted',
            text: lines.slice(0, rulesLine).join('\n'),
            caught: [
                ['shapeProblems', 'it holds 4'],
                ['shapeProblems', 'top-level section 5 is null']
            ]
        },
        {
            name: 'a top-level section renamed',
            text: lines.map((line) => (line.trim() === '# ' + OLD_HEADINGS[0] ? '# 约定 —— 中文只经 Node 或编辑器的手' : line)).join('\n'),
            caught: [['shapeProblems', 'top-level section 1 is']]
        },
        {
            name: 'the rules pushed into the evidence section',
            text: lines.map((line) => (line.trim() === '# ' + RULES_TITLE ? '## ' + RULES_TITLE : line)).join('\n'),
            caught: [
                ['evidenceProblems', 'it holds 3'],
                ['shapeProblems', 'it holds 4']
            ]
        },
        {
            name: 'one word of the rules changed (230 ms -> 320 ms)',
            text: lines.map((line) => line.replace('230 ms', '320 ms')).join('\n'),
            caught: [['textProblems', 'is not the draft\'s paragraph']]
        }
    ];

    for (const breakage of breakages) {
        const found = []
            .concat(shapeProblems(breakage.text).map((problem) => ['shapeProblems', problem]))
            .concat(markerProblems(breakage.text).map((problem) => ['markerProblems', problem]))
            .concat(evidenceProblems(breakage.text).map((problem) => ['evidenceProblems', problem]))
            .concat(textProblems(breakage.text).map((problem) => ['textProblems', problem]));

        assert.ok(
            found.length > 0,
            'the case did not notice "' + breakage.name + '": every check stayed green on a broken file, so none of '
            + 'them is evidence for the file being right'
        );
        for (const [check, needle] of breakage.caught) {
            assert.ok(
                found.some(([where, problem]) => where === check && problem.includes(needle)),
                'the case noticed "' + breakage.name + '" but not through ' + check + ' saying ' + JSON.stringify(needle)
                + '; it said:\n  ' + found.map(([where, problem]) => where + ': ' + problem).join('\n  ')
            );
        }
    }
    console.log('T-01: the case bites - ' + breakages.length + ' of ' + breakages.length + ' breakages caught');
});
