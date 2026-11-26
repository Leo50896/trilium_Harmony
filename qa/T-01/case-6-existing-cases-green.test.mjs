// QA case T-01-6
// Traceability: T-01 DoD item 8 (case list `.dsh-crew/jobs/trilium-harmony-web/M1-plan.md`, T-01 #6;
//               DoD wording in `docs/tasks/tasks.md` T-01 DoD 8).
// Proves: the two unit cases T-01 shipped are still green — `qa/T-01/asset-map.test.mjs` and
// `qa/T-01/probe-verdict.test.mjs` each exit 0 today. A non-zero exit here is a regression and is
// reported as one; this case never edits those files and never weakens their assertions.
//
// It spawns the two files as child processes instead of importing them, for two reasons: a red
// child then shows up as a red *of the child*, not as an import error of this file, and two
// independent child processes keep the cases from sharing any test-runner state.
//
// Which command runs them is probed rather than assumed: `node --test <file>` first, then plain
// `node <file>` (that is what `qa/run-all.ps1` does). A file counts as green only when one of the
// two exits 0; if both fail, both outputs are reported and this case is red.

import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import assert from 'node:assert/strict';

const CASE_DIR = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(CASE_DIR, '..', '..');

const TARGETS = ['asset-map.test.mjs', 'probe-verdict.test.mjs'];
const CHILD_TIMEOUT_MS = 3 * 60 * 1000;

// qa/run-all.ps1 reads every child's output for "pass <n>" / "fail <n>" to build its totals, so
// quoted child text is rewritten: one child's numbers must not be counted as this case's results.
function quote(text) {
    return String(text ?? '').replace(/\b(pass|fail) (\d+)/g, '$1(child) $2');
}

function tailOf(text, lines = 30) {
    return quote(
        String(text ?? '')
            .split(/\r?\n/)
            .filter((line) => line.length > 0)
            .slice(-lines)
            .join('\n')
    );
}

function runNode(args) {
    const relative = args.map((arg) => (arg.startsWith('-') ? arg : path.relative(REPO_ROOT, arg)));
    const run = spawnSync(process.execPath, relative, {
        cwd: REPO_ROOT,
        encoding: 'utf8',
        timeout: CHILD_TIMEOUT_MS,
        maxBuffer: 16 * 1024 * 1024,
        windowsHide: true
    });
    return { run, output: `${run.stdout ?? ''}${run.stderr ?? ''}` };
}

// Probes the two invocation styles and returns the one that exits 0, or null with both failures.
function runCaseFile(targetPath) {
    const withTestRunner = runNode(['--test', targetPath]);
    if (!withTestRunner.run.error && withTestRunner.run.status === 0) {
        return { ok: true, mode: 'node --test', attempts: [withTestRunner] };
    }

    const plain = runNode([targetPath]);
    if (!plain.run.error && plain.run.status === 0) {
        return { ok: true, mode: 'node', attempts: [withTestRunner, plain] };
    }

    return { ok: false, mode: null, attempts: [withTestRunner, plain] };
}

for (const target of TARGETS) {
    test(`T-01 DoD 8: qa/T-01/${target} still exits 0`, { timeout: CHILD_TIMEOUT_MS + 30_000 }, () => {
        const targetPath = path.join(CASE_DIR, target);
        assert.ok(fs.existsSync(targetPath), `用例文件不存在：${targetPath}`);

        const result = runCaseFile(targetPath);

        if (!result.ok) {
            const report = result.attempts
                .map((attempt, index) => {
                    const label = index === 0 ? 'node --test' : 'node';
                    const status = attempt.run.error
                        ? `进程错误 ${attempt.run.error.code ?? attempt.run.error.message}`
                        : `退出码 ${attempt.run.status}`;
                    return `--- ${label} → ${status} ---\n${tailOf(attempt.output)}`;
                })
                .join('\n');
            assert.fail(
                `回归：qa/T-01/${target} 现在不是绿的（两种跑法都失败）。这是 T-01 DoD 8 的回归，` +
                    `两个断言都不许被改动。\n${report}`
            );
        }

        console.log(`# T-01 DoD 8 实测：qa/T-01/${target} 退出码 0（用 ${result.mode} 跑通）`);
    });
}
