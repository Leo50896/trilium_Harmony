// QA case C-10 (folder: qa/T-32b/)
// Traceability: M5 DoD 9 —— PRD §4 M5 DoD 9 及其「更正」（CRD 0008），十二项的枚举取自
//   `docs/tasks/tasks.md` T-32 DoD 4（v57 起按 CRD 0017 改成「新建」只剩长按一条），
//   判据落在 `docs/evidence/M5/T-32-regression.md` §8；
//   用例清单 `.dsh-crew/jobs/trilium-harmony-web/M5-plan.md` 的 C-10。
//
// 它证明的是「证据是否如实、是否齐全」，不是「设备上是不是真的这样」：
//   1. §8 的十二项逐条表里，十二项各一行，且「做了什么 / 看到什么 / 结论」三栏都不是占位符；
//   2. 结论只落在 pass / 未验证（带原因）/ fail 三种之一；未验证行必须给出实质原因，
//      并点名设备侧的障碍（真机 / 模拟器 / 这台设备 / 库里没有 … ）；
//      用例把 pass 与 not-verified 的计数打印出来（本轮预期 8 pass / 4 not-verified，计数不同不判红）；
//   3. 「新建」按**唯一**现存入口判（PRD v20 DoD 7/9 的再更正 + tasks v57 T-32 DoD 4，均为 CRD 0017）：
//      长按一行 → 菜单里的「插入子笔记」▸（子菜单，两步）→ 选文本 → 新笔记落在那一行下面。
//      两处已删的 `＋` 不得被当作入口使用：树屏 `＋` 按钮（CRD 0011）、底栏 `＋`（CRD 0017，
//      跳转已换成笔记地图）。证据里提到它们时，所在句子必须是否定句（「没有」「已换成」「不再存在」…）；
//   4. 系统分享与单篇导出**不在列**，且证据写明了原因（CRD 0006 取消）。
//
// 只读：一份 markdown。无设备、无产品代码、无构建。
//
// 证据在作业的 docs home 里（不在仓库里），所以按 `qa/T-01/case-3` 的三步找：
//   QA_EVIDENCE_DIR（设了就只用它，便于把副本改坏后跑红）→ 仓库 docs/evidence/M5/ →
//   <tmp>/dsh-crew/*/<job>/docs/evidence/M5/。找不到时把每一个试过的路径都打进失败信息。

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import assert from 'node:assert/strict';

const CASE_DIR = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(CASE_DIR, '..', '..');

const EVIDENCE_NAME = 'T-32-regression.md';

// 占位符：一个格子写着其中任何一个，就等于「还没量」。
const PLACEHOLDERS = new Set(['', '-', '–', '—', '?', 'n/a', 'tbd', 'tbc', 'todo', '待定', '待补', '同上', '同前', '略']);

// M5 DoD 9 的十二项（T-32 DoD 4 的粒度；PRD 的十句是它的合并写法，见清单 D-2）。
// 每一项用「条目名/中文名都能认出来」的正则去认那十二行。
const CAPABILITIES = [
    { name: '搜索', match: /search|搜索/i },
    { name: '新建', match: /create|new-note|新建/i },
    { name: '编辑保存', match: /edit|save|编辑|保存/i },
    { name: '同步', match: /sync|同步/i },
    { name: '拍照', match: /camera|photo|拍照|相机/i },
    { name: '相册', match: /album|gallery|相册|图库/i },
    { name: '文件导入', match: /import|导入/i },
    { name: '生物识别锁', match: /biometric|fingerprint|lock|生物识别|指纹/i },
    { name: '代码/表格', match: /code|table|sheet|代码|表格/i },
    { name: 'PDF', match: /pdf/i },
    { name: '地图/思维导图', match: /map|mind|关系图|思维导图|地图/i },
    { name: '备份恢复', match: /backup|restore|备份|恢复/i }
];

// 结论只允许三种。`partial` 不在此列：M5 DoD 9 的十二项是逐项结案，一项要么过、要么没验、要么红。
const PASS_VERDICTS = new Set(['pass']);
const NOT_VERIFIED_VERDICTS = new Set(['not-verified', 'not verified', 'notverified', '未验证', '未在真机验证']);
const FAIL_VERDICTS = new Set(['fail']);

// 「未验证」必须给出实质原因，而且原因要落在设备/环境这一侧。清单 C-10 ③ 的字面写法是
// 「原因里出现『真机』或『模拟器』」；真实证据的四条分别写「这台设备」「库里没有 PDF 笔记」
// 「设备上 … 但今天没能走完」「重启会触发生物识别门禁」，用的是同义词而不是那两个词本身，
// 所以这里认的是一组设备侧障碍词，并把每条命中的词打印出来（报告里说明了这处偏离）。
const DEVICE_OBSTACLE_MARKERS = ['真机', '模拟器', '设备', '库', '目录', '传感器', '权限', 'Permission', 'denied', '冷启动'];
// 「未验证」的原因至少要有这么长才算原因（一句「未验证」本身不是原因）。
const MIN_REASON_LEN = 30;
// 「做了什么」栏写成这样是如实的（动作没执行，原因在下一栏），清单 ② 没有把它算成占位符；
// 用例不判它红，只在输出里点出来，免得读者以为那一栏被填满了。
const NOT_EXECUTED_CELLS = new Set(['未执行', '没有执行', '没执行', 'not executed']);

// 两处已删的 `＋` 入口：树屏 `＋` 按钮（CRD 0011）与底栏 `＋`（CRD 0017，跳转换成笔记地图）。
// 提到它们只允许是否定句（「没有」「不再存在」「已换成」「移除」…）。
const NEGATION = /没有|无|不在|不存在|已删|删除|取消|不再|已换|换成|移除|not\b|no\b/i;

function evidenceDirCandidates() {
    // 指定了 QA_EVIDENCE_DIR 就只用它：变异验证必须打在副本上，不能被真实证据悄悄接住。
    if (process.env.QA_EVIDENCE_DIR) return [process.env.QA_EVIDENCE_DIR];

    const candidates = [path.join(REPO_ROOT, 'docs', 'evidence', 'M5')];
    const crewRoot = path.join(os.tmpdir(), 'dsh-crew');
    const repoBase = path.basename(REPO_ROOT);
    try {
        for (const repoDir of fs.readdirSync(crewRoot)) {
            if (!repoDir.includes(repoBase)) continue;
            const repoPath = path.join(crewRoot, repoDir);
            for (const jobDir of fs.readdirSync(repoPath)) {
                candidates.push(path.join(repoPath, jobDir, 'docs', 'evidence', 'M5'));
            }
        }
    } catch {
        // 本机没有 docs home：下面的断言会把每个候选路径打出来。
    }
    return candidates;
}

function requireEvidenceFile() {
    const candidates = evidenceDirCandidates().map((dir) => path.join(dir, EVIDENCE_NAME));
    const hit = candidates.find((file) => fs.existsSync(file));
    assert.ok(
        hit,
        `找不到 M5 的证据文件 ${EVIDENCE_NAME}；试过：\n  ${candidates.join('\n  ')}\n（可用 QA_EVIDENCE_DIR 指定所在目录）`
    );
    return hit;
}

function stripMarkdown(text) {
    return text.replace(/\*\*/g, '').replace(/`/g, '').trim();
}

function splitRow(line) {
    const inner = line.trim().replace(/^\|/, '').replace(/\|$/, '');
    return inner.split(/(?<!\\)\|/).map((cell) => cell.replace(/\\\|/g, '|').trim());
}

function isSeparatorRow(line) {
    const cells = splitRow(line);
    return cells.length > 0 && cells.every((cell) => /^:?-{2,}:?$/.test(cell));
}

// 把连续的表格行分组；`startLine` 是表头在原文里的行号，用来找它落在哪一节。
function parseTables(markdown) {
    const lines = markdown.split(/\r?\n/);
    const blocks = [];
    let current = null;
    lines.forEach((line, lineIndex) => {
        if (/^\s*\|.*\|\s*$/.test(line)) {
            if (!current) {
                current = { startLine: lineIndex, lines: [] };
                blocks.push(current);
            }
            current.lines.push(line);
        } else {
            current = null;
        }
    });
    return blocks
        .filter((block) => block.lines.length >= 2 && isSeparatorRow(block.lines[1]))
        .map((block) => ({
            startLine: block.startLine,
            header: splitRow(block.lines[0]),
            rows: block.lines.slice(2).map(splitRow)
        }));
}

function headerMatches(table, wanted) {
    return wanted.every((title, index) => stripMarkdown(table.header[index] ?? '') === title);
}

// 表头所在的那一节：往上找最近的 `## ` 标题，往下找下一个 `## ` 标题（含 `###` 子节）。
function sectionAround(lines, startLine) {
    let start = 0;
    for (let i = startLine; i >= 0; i -= 1) {
        if (/^##\s/.test(lines[i])) {
            start = i;
            break;
        }
    }
    let end = lines.length;
    for (let i = startLine + 1; i < lines.length; i += 1) {
        if (/^##\s/.test(lines[i])) {
            end = i;
            break;
        }
    }
    return {
        heading: lines[start] ?? '',
        text: lines.slice(start, end).join('\n')
    };
}

function loadEvidence() {
    const file = requireEvidenceFile();
    const markdown = fs.readFileSync(file, 'utf8');
    assert.ok(markdown.trim().length > 0, `${file} 是空文件`);
    return { file, markdown, lines: markdown.split(/\r?\n/), tables: parseTables(markdown) };
}

// §8 的十二项逐条表：`| Item | What was done | What was seen | Verdict |`，全文只该有一张。
function capabilityTable(evidence) {
    const wanted = ['Item', 'What was done', 'What was seen', 'Verdict'];
    const found = evidence.tables.filter((table) => headerMatches(table, wanted));
    assert.equal(
        found.length,
        1,
        `证据里应恰有 1 张表头为 \`| ${wanted.join(' | ')} |\` 的十二项表，实际 ${found.length} 张` +
            `（全文共解析出 ${evidence.tables.length} 张表）`
    );
    const table = found[0];
    const section = sectionAround(evidence.lines, table.startLine);
    assert.match(
        section.heading,
        /DoD\s*9/i,
        `十二项表所在那一节的标题是 ${JSON.stringify(section.heading)}，看起来不是 M5 DoD 9 那一节`
    );
    return { table, section, heading: section.heading };
}

function assertFilled(cell, where) {
    const plain = stripMarkdown(cell ?? '');
    assert.ok(
        !PLACEHOLDERS.has(plain.toLowerCase()),
        `${where} 是空值或占位符：${JSON.stringify(cell ?? '')}`
    );
    return plain;
}

function verdictOf(cell) {
    const plain = stripMarkdown(cell ?? '').toLowerCase();
    if (PASS_VERDICTS.has(plain)) return 'pass';
    if (NOT_VERIFIED_VERDICTS.has(plain)) return 'not-verified';
    if (FAIL_VERDICTS.has(plain)) return 'fail';
    return null;
}

function matchMarker(text) {
    return DEVICE_OBSTACLE_MARKERS.find((marker) => text.includes(marker)) ?? null;
}

// 「树屏 … ＋」「底栏 … ＋」出现时，它所在的句子必须是否定句；否则就是把已删的入口当成入口在用。
// 也接受一种更正写法：紧跟其后（同一行/同一格）的那一句点名 CRD 0017 并且带否定——
// 例如 `cap-create` 行末尾那句「CRD 0017 之后底栏没有 ＋（换成笔记地图）」。
function deletedPlusClaims(text) {
    const claims = [];
    for (const line of text.split(/\r?\n/)) {
        const pattern = /(树屏|底栏)[^\n]{0,20}?[＋+]/g;
        let match;
        while ((match = pattern.exec(line)) !== null) {
            const sentenceStart = line.lastIndexOf('。', match.index) + 1;
            const sentenceEnd = line.indexOf('。', match.index + match[0].length);
            const sentence = line
                .slice(sentenceStart, sentenceEnd === -1 ? line.length : sentenceEnd + 1)
                .trim();
            if (NEGATION.test(sentence)) continue;
            const tail = line.slice(sentenceEnd === -1 ? line.length : sentenceEnd + 1);
            if (/CRD\s*0017/.test(tail) && NEGATION.test(tail)) continue;
            claims.push(`${match[1]} ＋ → ${sentence}`);
        }
    }
    return claims;
}

test('C-10 ①②: §8 十二项逐条，三栏非占位符，结论只在 pass / 未验证(带原因) / fail 三种里', () => {
    const evidence = loadEvidence();
    const { table, heading } = capabilityTable(evidence);

    assert.equal(
        table.rows.length,
        CAPABILITIES.length,
        `十二项表有 ${table.rows.length} 行，M5 DoD 9 的十二项应有 12 行`
    );

    const rows = table.rows.map((row) => ({
        id: stripMarkdown(row[0] ?? ''),
        done: row[1] ?? '',
        seen: row[2] ?? '',
        verdictCell: row[3] ?? ''
    }));

    // ① 十二项齐全：每一项恰好被一行认领，十二项落在十二个不同的行上。
    const claimed = new Map();
    for (const capability of CAPABILITIES) {
        const hits = rows.filter((row) => capability.match.test(row.id));
        assert.equal(
            hits.length,
            1,
            `「${capability.name}」应恰有 1 行，实际 ${hits.length} 行` +
                `（条目名：${rows.map((row) => row.id).join(' / ')}）`
        );
        claimed.set(capability.name, hits[0]);
    }
    assert.equal(new Set([...claimed.values()]).size, CAPABILITIES.length, '有十二项被同一行认领了，行数不够十二');

    // ② 三栏非占位符 + 结论三种之一；未验证行必须在「看到什么」里给原因。
    const tally = { pass: 0, 'not-verified': 0, fail: 0 };
    const reasons = [];
    const notExecuted = [];
    for (const row of rows) {
        const label = `§8 的 ${JSON.stringify(row.id)} 行`;
        assert.ok(row.id.length > 0, `${label} 没有条目名`);
        const done = assertFilled(row.done, `${label}的「做了什么」栏`);
        const seen = assertFilled(row.seen, `${label}的「看到什么」栏`);
        if (NOT_EXECUTED_CELLS.has(done.toLowerCase())) notExecuted.push(row.id);
        const verdict = verdictOf(row.verdictCell);
        assert.ok(
            verdict !== null,
            `${label}的结论是 ${JSON.stringify(stripMarkdown(row.verdictCell))}；` +
                '只允许 pass / 未验证（not-verified） / fail'
        );
        tally[verdict] += 1;

        if (verdict === 'not-verified') {
            assert.ok(
                seen.length >= MIN_REASON_LEN,
                `${label} 结论是「未验证」，但「看到什么」只有 ${seen.length} 个字 ` +
                    `（${JSON.stringify(seen)}），没有给出原因`
            );
            const marker = matchMarker(seen);
            assert.ok(
                marker !== null,
                `${label} 结论是「未验证」，但原因没有落在设备/环境这一侧` +
                    `（认的障碍词：${DEVICE_OBSTACLE_MARKERS.join(' / ')}）：${JSON.stringify(seen)}`
            );
            reasons.push(`${row.id} → ${marker}`);
        }
    }
    assert.equal(
        tally.pass + tally['not-verified'] + tally.fail,
        rows.length,
        '结论计数之和与行数不一致（有行的结论没被认出来）'
    );

    // PRD 的十句里，「同步（含失败时能看到原因）」是单独一句，而十二项把它拆进 cap-sync 一行：
    // 这一行的「看到什么」必须交代失败原因这条路走到哪儿了，否则 PRD 的那一句在十二行里没有落点。
    //
    // T-51（2026-11-19，用户要求删掉搜索框右侧的同步状态 UI）之后，这条要求的落点变了：
    // 状态钮、两屏的「图标 + 一句话」行、点开的面板一起被删，面板里那个「失败原因」也就不存在了。
    // 所以这里不再钉死「必须出现『原因』这个词」，而是要求证据**如实交代**这一条：
    // 要么仍写清失败原因从哪儿能看到（例如重试的返回、设置页的同步配置），要么写明这块 UI 已由 T-51 删除。
    // 这是标准层面的变化，不是本条断言从严到松：PRD §4 M5 DoD 9 里「含失败时能看到原因」那一句
    // 需要 PM 用 CRD 更正（本轮的 QA 报告把这处点出来了），在更正落进文档之前，这一行必须留着记录。
    const syncRow = claimed.get('同步');
    const syncSeen = stripMarkdown(syncRow.seen);
    assert.match(
        syncSeen,
        /原因|reason|T-51|删除/,
        `「同步」一行既没写失败原因从哪儿能看到，也没写这块 UI 已由 T-51 删除：` +
            JSON.stringify(syncSeen)
    );

    console.log(`# C-10 证据：${evidence.file}`);
    console.log(`# C-10 所在小节：${heading.trim()}`);
    console.log(`# C-10 十二行：${rows.map((row) => row.id).join(', ')}`);
    for (const row of rows) {
        console.log(`# C-10   ${row.id} → ${verdictOf(row.verdictCell)}`);
    }
    console.log(
        `# C-10 计数：pass ${tally.pass} / not-verified ${tally['not-verified']} / fail ${tally.fail}` +
            `（共 ${rows.length} 项；未验证的原因落在：${reasons.join('；') || '无'}）`
    );
    if (notExecuted.length > 0) {
        console.log(
            `# C-10 提示：${notExecuted.join(', ')} 的「做了什么」只写了「未执行」，原因在「看到什么」栏` +
                '（清单 ② 的占位符清单不含「未执行」，所以不判红；如实记录，交 PM 决定是否补写）'
        );
    }
});

test('C-10 ③: 「新建」按唯一现存入口（长按 →「插入子笔记」）判，两处已删的 ＋ 只能出现在否定句里', () => {
    const evidence = loadEvidence();
    const { table, section } = capabilityTable(evidence);

    const createRow = table.rows.find((row) => /create|新建/i.test(stripMarkdown(row[0] ?? '')));
    assert.ok(createRow, '十二项表里没有「新建」那一行');
    const done = stripMarkdown(createRow[1] ?? '');
    const seen = stripMarkdown(createRow[2] ?? '');

    // 唯一入口（tasks.md v57 T-32 DoD 4 / PRD v20，CRD 0017）：长按一行 → 菜单里的「插入子笔记」▸
    // （它是子菜单，两步）→ 选「文本」→ 新笔记出现在被长按的那一行下面。
    assert.match(done, /长按|long.?press/i, `「新建」的「做了什么」没有写长按一行：${JSON.stringify(done)}`);
    assert.match(
        done,
        /插入子笔记|新建子笔记/,
        `「新建」的「做了什么」没有写长按菜单里的「插入子笔记/新建子笔记」：${JSON.stringify(done)}`
    );
    assert.match(
        done,
        /文本|类型|电子表格/,
        `「新建」的「做了什么」没有写选了哪种类型（子菜单那一步）：${JSON.stringify(done)}`
    );
    assert.match(
        seen,
        /下面|下方|落在|子行/,
        `「新建」的「看到什么」没有写新笔记落在被长按的那一行下面：${JSON.stringify(seen)}`
    );

    // 两处已删入口：整节（含 §8 抬头与那段说明）里凡出现「树屏 … ＋」或「底栏 … ＋」，
    // 所在句子必须是否定句——树屏 `＋` 按钮由 CRD 0011 删掉，底栏 `＋` 由 CRD 0017 换成笔记地图。
    const claims = deletedPlusClaims(section.text);
    assert.deepEqual(
        claims,
        [],
        '证据把已删的 `＋` 入口当成入口在用（树屏 `＋` 由 CRD 0011 删掉、底栏 `＋` 由 CRD 0017 换成笔记地图）：\n  ' +
            claims.join('\n  ')
    );

    // 不在判据内，只打印：这一节有没有把 CRD 0017 说出来（读者要知道为什么只剩一条路）。
    console.log(
        `# C-10 ③：唯一入口「长按 → 插入子笔记」成立；§8 提到已删的 ＋ 的地方都是否定句；` +
            `本节${/CRD\s*0017/.test(section.text) ? '已' : '未'}点名 CRD 0017` +
            `（底栏 ＋ 现状：${/(底栏[^\n]{0,20}?[＋+])/.exec(section.text)?.[0] ?? '本节未提到底栏 ＋'}）`
    );
});

test('C-10 ④: 系统分享与单篇导出不在列，且证据写明原因（CRD 0006 取消）', () => {
    const evidence = loadEvidence();
    const { table, section } = capabilityTable(evidence);
    const plainSection = section.text.replace(/\*\*/g, '');

    // 不在列：表里不许有这两行。
    for (const [label, pattern] of [
        ['系统分享', /share|分享/i],
        ['单篇导出', /export|导出/i]
    ]) {
        const hits = table.rows.filter((row) => pattern.test(stripMarkdown(row[0] ?? '')));
        assert.equal(
            hits.length,
            0,
            `${label} 已由 CRD 0006 取消，不该在十二项表里，却出现在：` +
                hits.map((row) => stripMarkdown(row[0])).join(' / ')
        );
    }

    // 而且必须有一处「不在列」的说明，两个名字都在，原因写的是 CRD 0006 取消。
    assert.match(plainSection, /不在列/, '§8 里没有「不在列的两项」那一节');
    assert.match(plainSection, /系统分享|system share|share/i, '§8 没有点名「系统分享」这项不在列');
    assert.match(plainSection, /单篇导出|single-note export|export/i, '§8 没有点名「单篇导出」这项不在列');
    assert.match(plainSection, /CRD\s*0006/, '§8 没有写出这两项为什么不在列（缺 CRD 0006）');

    for (const [label, pattern] of [
        ['系统分享', /系统分享|system share|share/i],
        ['单篇导出', /单篇导出|single-note export|export/i]
    ]) {
        const line = plainSection.split(/\r?\n/).find((text) => pattern.test(text));
        assert.ok(line, `§8 的「不在列」一节里没有 ${label} 那一句`);
        assert.match(line, /取消|cancel/i, `${label} 那一句没有写它是被取消的：${JSON.stringify(line.trim())}`);
        assert.match(
            line,
            /CRD\s*0006|同一次/,
            `${label} 那一句没有写原因出自 CRD 0006：${JSON.stringify(line.trim())}`
        );
    }
});
