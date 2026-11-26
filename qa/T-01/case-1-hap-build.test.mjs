// QA case T-01-1
// Traceability: T-01 DoD item 1 (case list `.dsh-crew/jobs/trilium-harmony-web/M1-plan.md`, T-01 #1;
//               DoD wording in `docs/tasks/tasks.md` T-01 DoD 1).
// Proves: `entry/build/default/outputs/default/` holds at least one `*.hap` whose byte size is above
// zero, and that HAP was written *after* the newest file that feeds it —
// `entry/src/main/ets/**/*.ets`, `entry/src/main/ets/**/*.ts`, `entry/src/main/module.json5`,
// `build-profile.json5`, `AppScope/app.json5`.
//
// What this case deliberately does NOT do: run the build.
// `hvigorw.bat --mode module -p product=default assembleHap` is the command named by task T-01 DoD 1
// itself, and running it is the task's job, not the shared suite's. Spawning it here made the gate slow
// (~2 minutes green, and measured runs that hung for 16+ minutes and left two hvigor daemons behind
// that had to be killed by hand), so a stuck build and a broken product looked identical to whoever was
// watching. The two checks are now two things: the build is DoD 1's command, and the suite judges only
// "the artifact is on disk and is not stale".
//
// The staleness half is what keeps "a HAP exists" honest: a plain existence check stays green forever on
// yesterday's artifact, so the HAP must be newer than every source file that goes into it. When it is
// not, this case goes red and says to run the build.
//
// This case spawns no process, needs no toolchain on PATH, hardcodes no DevEco Studio path, and imports
// no `entry/` source: it only reads file sizes and modification times.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import assert from 'node:assert/strict';

// Resolved from this file, never from the cwd: the shared runner may be started anywhere.
const CASE_DIR = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(CASE_DIR, '..', '..');

const OUT_DIR = path.join(REPO_ROOT, 'entry', 'build', 'default', 'outputs', 'default');
const ETS_ROOT = path.join(REPO_ROOT, 'entry', 'src', 'main', 'ets');
const SOURCE_EXTENSIONS = new Set(['.ets', '.ts']);

// Files that feed the HAP but do not sit under `entry/src/main/ets/`. All three are compared, so the
// case fails loudly when one of them is missing rather than quietly comparing against a shorter set.
const CONFIG_SOURCES = [
    'entry/src/main/module.json5',
    'build-profile.json5',
    'AppScope/app.json5'
].map((relative) => ({ relative, full: path.join(REPO_ROOT, ...relative.split('/')) }));

const BUILD_HINT = 'the HAP is older than the newest source file; run hvigorw assembleHap';

function collectSources(dir, found) {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) {
            collectSources(full, found);
        } else if (entry.isFile() && SOURCE_EXTENSIONS.has(path.extname(entry.name).toLowerCase())) {
            found.push(full);
        }
    }
    return found;
}

function stamp(ms) {
    return new Date(ms).toISOString();
}

test('T-01 DoD 1: a non-empty HAP exists and is newer than every source file that feeds it', { timeout: 120_000 }, () => {
    // ---- the artifact side ----
    assert.ok(
        fs.existsSync(OUT_DIR),
        `产物目录不存在：${OUT_DIR} — ${BUILD_HINT}`
    );

    const entries = fs.readdirSync(OUT_DIR);
    const haps = entries
        .filter((name) => name.toLowerCase().endsWith('.hap'))
        .map((name) => {
            const stat = fs.statSync(path.join(OUT_DIR, name));
            return { name, size: stat.size, mtimeMs: stat.mtimeMs };
        });

    assert.ok(
        haps.length > 0,
        `${OUT_DIR} 下没有 *.hap；实际内容：${entries.length ? entries.join(', ') : '（空目录）'} — ${BUILD_HINT}`
    );

    const nonEmpty = haps.filter((hap) => hap.size > 0);
    assert.ok(
        nonEmpty.length > 0,
        `以下 HAP 字节数为 0，不能算编出来了：${haps.map((hap) => `${hap.name} (${hap.size} bytes)`).join(', ')} — ${BUILD_HINT}`
    );

    // ---- the source side ----
    assert.ok(fs.existsSync(ETS_ROOT), `源码目录不存在：${ETS_ROOT}，无法判断产物是否过期`);
    const sourceFiles = collectSources(ETS_ROOT, []);
    assert.ok(
        sourceFiles.length > 0,
        `${ETS_ROOT} 下没有任何 *.ets / *.ts 源文件，无法判断产物是否过期；实际内容：${
            fs.readdirSync(ETS_ROOT).join(', ') || '（空目录）'
        }`
    );
    for (const source of CONFIG_SOURCES) {
        assert.ok(
            fs.existsSync(source.full),
            `参与比较的源文件不存在：${source.relative} — 产物新旧无法判定，先修好仓库再重跑`
        );
        sourceFiles.push(source.full);
    }

    let newestSource = null;
    for (const full of sourceFiles) {
        const stat = fs.statSync(full);
        if (newestSource === null || stat.mtimeMs > newestSource.stat.mtimeMs) {
            newestSource = { full, stat };
        }
    }

    let newestHap = nonEmpty[0];
    for (const hap of nonEmpty) {
        if (hap.mtimeMs > newestHap.mtimeMs) {
            newestHap = hap;
        }
    }

    // ---- the comparison the DoD item asks for ----
    assert.ok(
        newestHap.mtimeMs > newestSource.stat.mtimeMs,
        `${BUILD_HINT}\n` +
            `  newest HAP:    ${path.join(OUT_DIR, newestHap.name)} (${newestHap.size} bytes, ${stamp(newestHap.mtimeMs)})\n` +
            `  newest source: ${path.relative(REPO_ROOT, newestSource.full)} (${stamp(newestSource.stat.mtimeMs)})\n` +
            `  比较范围：${sourceFiles.length} 个源文件（entry/src/main/ets 下的 *.ets/*.ts，加 ${CONFIG_SOURCES.map((s) => s.relative).join('、')}）`
    );

    console.log(
        `# T-01 DoD 1 实测：产物 ${path.join(OUT_DIR, newestHap.name)} (${newestHap.size} bytes, ${stamp(newestHap.mtimeMs)}) ` +
            `晚于最新源文件 ${path.relative(REPO_ROOT, newestSource.full)} (${stamp(newestSource.stat.mtimeMs)})；` +
            `共比对 ${sourceFiles.length} 个源文件。构建本身由 T-01 DoD 1 的命令负责，不在本套件内运行。`
    );
});
