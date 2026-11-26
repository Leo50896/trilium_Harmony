// QA case T-01-4
// Traceability: T-01 DoD item 4 (case list `.dsh-crew/jobs/trilium-harmony-web/M1-plan.md`, T-01 #4;
//               DoD wording in `docs/tasks/tasks.md` T-01 DoD 4).
// Proves: the capability matrix states exactly one conclusion, that conclusion is the literal
// `换路线 (b)`, that value is one of the five public labels, and the file points at a real M1
// evidence file — a conclusion label that no evidence file backs is not a conclusion.
//
// Read-only: markdown + the evidence directory. No `entry/` source and no device.
//
// The five public labels are fixed by `docs/tasks/tasks.md` (heading note):
// `通过 | 通过（构建未验证） | 换路线 (b) | 换路线未验证 | 证伪`.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import assert from 'node:assert/strict';

const CASE_DIR = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(CASE_DIR, '..', '..');

const MATRIX_NAME = 'capability-matrix.md';
const EXPECTED_CONCLUSION = '换路线 (b)';
const LEGAL_LABELS = ['通过', '通过（构建未验证）', '换路线 (b)', '换路线未验证', '证伪'];

// Extensions that mark a bare, backticked name as an evidence artifact rather than a design
// document such as `web-host.md`. A bare `.md` name is never treated as an evidence file here.
const ARTIFACT_EXTENSIONS = /\.(?:txt|jpe?g|png|json)$/i;

// The M1 evidence lives in the job's docs home (outside the repository) in this job, so it is
// looked up in a fixed order of absolute candidates instead of being derived from the cwd.
function evidenceDirCandidates() {
    const candidates = [];
    if (process.env.QA_EVIDENCE_DIR) candidates.push(process.env.QA_EVIDENCE_DIR);
    candidates.push(path.join(REPO_ROOT, 'docs', 'evidence', 'M1'));

    const crewRoot = path.join(os.tmpdir(), 'dsh-crew');
    const repoBase = path.basename(REPO_ROOT);
    try {
        for (const repoDir of fs.readdirSync(crewRoot)) {
            if (!repoDir.includes(repoBase)) continue;
            const repoPath = path.join(crewRoot, repoDir);
            for (const jobDir of fs.readdirSync(repoPath)) {
                candidates.push(path.join(repoPath, jobDir, 'docs', 'evidence', 'M1'));
            }
        }
    } catch {
        // No docs home on this machine: the assertion below reports every candidate it tried.
    }
    return candidates;
}

function requireEvidenceDir() {
    const candidates = evidenceDirCandidates();
    const hit = candidates.find((dir) => fs.existsSync(dir));
    assert.ok(
        hit,
        `找不到 M1 证据目录；试过：\n  ${candidates.join('\n  ')}\n（可用 QA_EVIDENCE_DIR 指定）`
    );
    return hit;
}

// Every line that states a conclusion, as `结论：<value>` (`**` and a leading list bullet
// tolerated). Prose that merely contains the word 结论 does not match: the line must start with it.
function conclusionValues(markdown) {
    const values = [];
    for (const rawLine of markdown.split(/\r?\n/)) {
        const line = rawLine.trim().replace(/^[-*]\s+/, '').replace(/\*\*/g, '');
        const match = /^结论\s*[:：]\s*(.+?)\s*$/.exec(line);
        if (match) values.push(match[1]);
    }
    return values;
}

// Two kinds of reference are counted:
//   * an explicit `docs/evidence/M1/<name>`;
//   * a bare backticked artifact name (`.txt`/`.jpeg`/`.png`/`.json`) such as
//     `hilog-seg1-raw-*.txt`, which the file introduces as "同目录".
// A `*` in a name is treated as a glob and must match at least one real file.
function evidenceReferences(markdown) {
    const names = new Set();
    for (const match of markdown.matchAll(/docs\/evidence\/M1\/([A-Za-z0-9._*-]+)/g)) {
        names.add(match[1]);
    }
    for (const match of markdown.matchAll(/`([A-Za-z0-9._*-]+)`/g)) {
        if (ARTIFACT_EXTENSIONS.test(match[1])) names.add(match[1]);
    }
    return [...names];
}

function globToRegExp(pattern) {
    const escaped = pattern.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*');
    return new RegExp(`^${escaped}$`);
}

function resolveReference(evidenceDir, name) {
    const entries = fs.readdirSync(evidenceDir);
    if (!name.includes('*')) return entries.includes(name) ? [name] : [];
    const re = globToRegExp(name);
    return entries.filter((entry) => re.test(entry));
}

test('T-01 DoD 4: the matrix conclusion is exactly `换路线 (b)`, a legal label, backed by real evidence', () => {
    const evidenceDir = requireEvidenceDir();

    const matrixPath = path.join(evidenceDir, MATRIX_NAME);
    assert.ok(fs.existsSync(matrixPath), `证据文件不存在：${matrixPath}`);
    const markdown = fs.readFileSync(matrixPath, 'utf8');

    const values = conclusionValues(markdown);
    assert.ok(
        values.length > 0,
        `${MATRIX_NAME} 里没有一行以「结论：」开头的结论；文件缺少结论就是没有判定`
    );

    const distinct = [...new Set(values)];
    assert.deepEqual(
        distinct,
        [EXPECTED_CONCLUSION],
        `${MATRIX_NAME} 的结论必须是且只是 ${JSON.stringify(EXPECTED_CONCLUSION)}；` +
            `实际读到 ${distinct.length} 个不同值：${JSON.stringify(distinct)}`
    );

    for (const value of distinct) {
        assert.ok(
            LEGAL_LABELS.includes(value),
            `结论 ${JSON.stringify(value)} 不属于五个合法标签：${LEGAL_LABELS.join(' | ')}`
        );
    }

    // A label with no evidence file behind it is a claim, not a measurement.
    const refs = evidenceReferences(markdown);
    assert.ok(
        refs.length > 0,
        `${MATRIX_NAME} 没有引用任何 docs/evidence/M1/ 下的证据文件（显式路径或同目录文件名都没有）`
    );

    const resolved = refs.map((name) => ({ name, matches: resolveReference(evidenceDir, name) }));
    const dangling = resolved.filter((ref) => ref.matches.length === 0);
    assert.deepEqual(
        dangling.map((ref) => ref.name),
        [],
        `以下证据文件名在 ${evidenceDir} 下找不到真实文件：${dangling.map((ref) => ref.name).join(', ')}`
    );

    console.log(
        `# T-01 DoD 4 实测：结论 = ${JSON.stringify(EXPECTED_CONCLUSION)}；` +
            `引用证据 ${resolved.map((ref) => `${ref.name} → ${ref.matches.length} 个文件`).join('；')}`
    );
});
