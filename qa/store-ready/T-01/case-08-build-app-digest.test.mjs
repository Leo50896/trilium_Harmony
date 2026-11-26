// QA case T-01-08 (plan `T-01-plan.md`, case 08).
// Traceability: T-01 DoD item 1 — the one command exits 0 and "能从输出里抄出 `.app` 路径与小写 sha256"
// (`docs/tasks/tasks.md` v11, `## T-01`, first DoD bullet; PRD v3 §4 M1 DoD 1: "`node
// compatibility/build/build-app.mjs` 一条命令成功，打印 `.app` 路径与 sha256").
//
// What this proves, in one line: the value on the `build-app: sha256` line is the digest of the `.app`
// that same run reported — not the HAP's — in the 64-lower-case-hex form somebody pastes into a release
// record, and the same bytes give the same value on a second run.
//
// Why it needs its own expected value. This case never asks the command what its digest means. It writes
// two real files with deliberately different bytes, remembers `createHash('sha256')` of each itself, and
// compares the printed value against both. So a digest of the wrong file, a digest of the *path string*
// rather than of the bytes, a truncated digest, an upper-case one, or one carrying the clock all fail
// here — while the command still exits 0 and still prints something 64 hex characters wide. Nothing else
// in the suite recomputes this number from the package, so this is the only place a digest of "some file
// in the output directory" is told apart from a digest of the package AGC is given.
//
// How this file can fail — a red was seen before it was handed over: in a throwaway copy of the three
// build modules (`build-app.mjs`, `build-hap.mjs`, `toolchain.mjs`) plus this file, inside a folder
// `mktemp -d`-style `mkdtempSync` made, `sha256OfFile(app)` was changed to `sha256OfFile(hap)`. This case
// went red on "the printed digest is the HAP's digest", which is exactly the mistake it exists to catch.
// The repository was never written to and that copy was deleted.
//
// Fixture: a `mkdtempSync` tree holding a real `.app` and a real `.hap` whose bytes differ, with the two
// outward seams faked — `probe` says the toolchain is there, and `spawn` **writes** the two artifacts
// instead of running hvigor. Nothing is placed in the output directories beforehand, on purpose: `main`
// photographs the output directory before the packaging step and accepts only a package *this run* wrote
// (`findAppSince`), which is plan case 06 and assumption A5 — a pre-placed `.app` is rightly reported as
// "no package written". No build, no device, no network (qa/gaps.md G6 keeps those out of the shared
// suite). The temp directory is removed in `finally`, so a throwing assertion still leaves nothing.
//
// Updated 2026-11-27, after that freshness rule landed: the fixture used to pre-place the two files, so
// the run correctly refused to report them and this case reddened on its own stale fixture instead of on
// the digest. The four digest assertions are unchanged; only *when* the fixture writes its bytes changed,
// plus a precondition that both files are absent before the run, so this cannot drift back.
//
// Not checked here, on purpose: the shape and the order of the three closing lines, and that the two paths
// are real files. That is case 07; duplicating it would make one DoD item fail in two files for one
// mistake. This case reads the `APP` line only to bind the digest to a file.
//
// Priority: 8 (the plan's case numbers are the priorities).
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { test } from 'node:test';
import assert from 'node:assert/strict';

import * as appBuild from '../../../compatibility/build/build-app.mjs';

const MODULE_PATH = 'compatibility/build/build-app.mjs';

/** What a person would compute with `Get-FileHash` and lower-case, per ADR 0006. */
function digestOfBytes(bytes) {
    return createHash('sha256').update(bytes).digest('hex');
}

/** Everything a run printed, for a failure message that does not make the reader re-run anything. */
function formatted(run) {
    return '\n  exit code: ' + run.code
        + '\n  log lines: ' + JSON.stringify(run.lines, null, 2)
        + '\n  warning lines: ' + JSON.stringify(run.warnings, null, 2);
}

/**
 * One whole `main()` run with every outward seam faked.
 *
 * `--skip-bundle` is passed so the run makes exactly one `spawn` call — the packaging one. The bundle
 * step is a different DoD item and a different case; here it would only add a second thing that can
 * change between two runs for reasons this case does not measure.
 */
function runOnce(fixture) {
    const lines = [];
    const warnings = [];
    const code = appBuild.main({
        argv: ['--skip-bundle'],
        env: {
            // One stated install root is all `resolveToolchain` needs; `probe` below says the three paths
            // under it exist, so the run reaches step 4 instead of the missing-toolchain branch.
            DEVECO_SDK_HOME: join(fixture.dir, 'deveco', 'sdk'),
            PATH: join(fixture.dir, 'caller-path')
        },
        probe: () => true,
        spawn: () => {
            // hvigor's only job for this case: leave behind the two artifacts it would have produced —
            // written *during* the packaging call, never before it, because `main` only accepts a `.app`
            // whose stamp moved during this run (`findAppSince`; plan case 06 / assumption A5).
            writeFileSync(fixture.appFile, fixture.appBytes);
            writeFileSync(fixture.hapFile, fixture.hapBytes);
            // A rebuild overwrites the same name with the same bytes, so the size cannot carry "this run
            // wrote it" and the stamp has to. Nudge it strictly forward: two writes inside one filesystem
            // timestamp tick would otherwise tie, which is the very reason the product compares stamps
            // instead of `mtime >= the start`. Without this, run 2 below would tie with run 1 and be
            // refused — a red about the clock, not about the digest.
            fixture.run += 1;
            const stamp = new Date(Date.now() + fixture.run);
            utimesSync(fixture.appFile, stamp, stamp);
            utimesSync(fixture.hapFile, stamp, stamp);
            return { status: 0, stdout: 'BUILD SUCCESSFUL', stderr: '' };
        },
        log: (line) => lines.push(String(line)),
        warn: (line) => warnings.push(String(line)),
        layout: {
            root: fixture.dir,
            buildStandalone: join(fixture.dir, 'compatibility', 'build', 'build-standalone.mjs'),
            appDirectory: fixture.appDir,
            hapDirectory: fixture.hapDir
        }
    });
    return { code, lines, warnings };
}

/**
 * The one path the run said it packaged.
 *
 * Read only to bind the digest to a file: "the `.app`'s digest" is a claim about *that* package, and a
 * digest compared against a file nothing in the output names would be a comparison with no subject.
 */
function printedApp(run) {
    const hits = run.lines.filter((line) => /^build-app: APP(\s|$)/.test(line));
    assert.equal(hits.length, 1,
        'run printed ' + hits.length + ' line(s) starting `build-app: APP`, so the digest line has no '
        + 'package to belong to (T-01 Outputs pins `build-app: APP <路径>`).' + formatted(run));
    return hits[0].replace(/^build-app: APP/, '').trim();
}

/** The value on the digest line, with the padding convention left to case 07. */
function printedDigest(run, runName) {
    const hits = run.lines.filter((line) => /^build-app: sha256(\s|$)/.test(line));
    assert.equal(hits.length, 1,
        'run ' + runName + ' printed ' + hits.length + ' line(s) starting `build-app: sha256`; the task '
        + 'row pins exactly one ("退出 0 时末三行打印 … `build-app: sha256 <64 位小写>`", T-01 Outputs).'
        + formatted(run));
    return hits[0].replace(/^build-app: sha256/, '').trim();
}

/** The three closing lines, for the "byte for byte" half of the stability claim. */
function closingLines(run) {
    return run.lines.slice(-3);
}

test('the printed sha256 is the .app digest, 64 lower-case hex, and stable across two runs', () => {
    const dir = mkdtempSync(join(tmpdir(), 'qa-t01-c08-'));
    const appDir = join(dir, 'build', 'outputs', 'default');
    const hapDir = join(dir, 'entry', 'build', 'default', 'outputs', 'default');
    try {
        mkdirSync(appDir, { recursive: true });
        mkdirSync(hapDir, { recursive: true });

        // Two real files whose bytes differ, so "the digest of the `.app`" and "the digest of the HAP"
        // are two different 64-hex answers. If the fixture's bytes ever came out equal, the assertion
        // below says so instead of letting the "not the HAP's" check pass for the wrong reason.
        const appBytes = Buffer.from('release package bytes\n' + 'a'.repeat(512) + '\n', 'utf8');
        const hapBytes = Buffer.from('signed hap bytes\n' + 'h'.repeat(768) + '\n', 'utf8');
        const appFile = join(appDir, 'Trilium_Harmony_web-default-signed.app');
        const hapFile = join(hapDir, 'entry-default-signed.hap');
        const fixture = { dir, appDir, hapDir, appFile, hapFile, appBytes, hapBytes, run: 0 };

        // The directories are empty until the packaging call writes into them. Asserted rather than
        // assumed, because pre-placing these two files is exactly how this fixture went stale once: the
        // run then reports "no package written" and this case would be red about its own fixture.
        assert.equal(existsSync(appFile), false,
            'fixture precondition: the `.app` must not exist before the run, or `main` correctly refuses '
            + 'to report it as this run\'s package (findAppSince; plan case 06 / assumption A5): ' + appFile);
        assert.equal(existsSync(hapFile), false,
            'fixture precondition: the HAP must be written by the packaging call like the `.app`: '
            + hapFile);

        const expectedApp = digestOfBytes(appBytes);
        const expectedHap = digestOfBytes(hapBytes);
        assert.notEqual(expectedApp, expectedHap,
            'fixture check: this case wrote two files with identical bytes, so it could not tell the '
            + 'package digest from the HAP digest. Fix the fixture; do not relax the assertions below.');

        // ---------------------------------------------------------------- run 1
        const first = runOnce(fixture);
        assert.equal(first.code, 0,
            'the command exited ' + first.code + ' instead of 0, so it never reached the line that '
            + 'reports a digest and there is nothing to compare. This is DoD item 1 ("一次成功（退出码 0）").'
            + formatted(first));

        const reportedApp = printedApp(first);
        assert.equal(resolve(reportedApp), resolve(appFile),
            'the run reported the package `' + reportedApp + '`, but the only `.app` in this checkout is '
            + '`' + appFile + '`. The digest below is compared against that file, so a digest line that '
            + 'names anything else is bound to nothing.' + formatted(first));

        const printed1 = printedDigest(first, '1');

        // The form somebody copies into a release record: exactly 64 characters, lower case.
        assert.equal(printed1.length, 64,
            'the printed digest is ' + printed1.length + ' characters, not 64: "' + printed1 + '". A '
            + 'sha256 in hex is 64; a base64 digest is 44, and a truncated one cannot be checked by '
            + 'anybody else. DoD item 1 says "小写 sha256".' + formatted(first));
        assert.match(printed1, /^[0-9a-f]{64}$/,
            'the printed digest is not 64 lower-case hex characters: "' + printed1 + '". `digest("hex")` '
            + 'is already lower case; upper case here would not match the lower-cased `Get-FileHash` '
            + 'result ADR 0006 compares against (build-hap.mjs:400-407 says the same for the manifest).'
            + formatted(first));

        // The sharper of the two: this one names the wrong file directly.
        assert.notEqual(printed1, expectedHap,
            'the printed digest ' + printed1 + ' is the HAP\'s digest, not the package\'s. The HAP is the '
            + 'file the device installs; the `.app` is the file the store is given (HLD X1), so the two '
            + 'are not interchangeable and a release record that carried this number would name the '
            + 'wrong artifact. DoD item 1 says the printed sha256 belongs to the `.app`.'
            + formatted(first));

        assert.equal(printed1, expectedApp,
            'the printed digest is not the digest of the package this run produced.\n'
            + '  printed:          ' + printed1 + '\n'
            + '  `.app` digest:    ' + expectedApp + '  (' + appFile + ')\n'
            + '  HAP digest:       ' + expectedHap + '  (' + hapFile + ')\n'
            + 'The digest is computed over the file\'s bytes, read after packaging — a digest over the '
            + 'path string, over the build log, or over a file that was not the one reported all land '
            + 'here. DoD item 1 pins "小写 sha256" of the `.app`.' + formatted(first));

        // ---------------------------------------------------------------- run 2
        const second = runOnce(fixture);
        assert.equal(second.code, 0,
            'the second run over the same unchanged files exited ' + second.code + ' instead of 0, so '
            + 'the command is not repeatable and its digest cannot be compared with the first run\'s.'
            + formatted(second));

        const printed2 = printedDigest(second, '2');
        assert.equal(printed2, printed1,
            'two runs over the same package printed different digests:\n'
            + '  run 1: ' + printed1 + '\n'
            + '  run 2: ' + printed2 + '\n'
            + 'Nothing about the package changed between them, so the value depends on something else — '
            + 'a timestamp, a run counter, or a digest over a path or a log that moved. The point of the '
            + 'number is that somebody else can recompute it from the package.' + formatted(second));

        assert.deepEqual(closingLines(second), closingLines(first),
            'the three closing lines are not byte-for-byte identical across two runs over the same '
            + 'files:\n  run 1: ' + JSON.stringify(closingLines(first), null, 2)
            + '\n  run 2: ' + JSON.stringify(closingLines(second), null, 2)
            + '\nThe digest is compared above on its own; this one says the whole report is repeatable, '
            + 'so a reader can diff two release records and see only real changes.' + formatted(second));
    } finally {
        // The one path `mkdtempSync` printed, and nothing else.
        rmSync(dir, { recursive: true, force: true });
    }
});

test('the module still exports `main`, which is the seam this case drives', () => {
    assert.equal(typeof appBuild.main, 'function',
        MODULE_PATH + ' exports no `main` function, so the digest line cannot be observed without '
        + 'running the CLI as a child process (T-01 Outputs pins `main({argv, env, probe, spawn, log, '
        + 'warn, layout})`). Exports seen: ' + Object.keys(appBuild).join(', '));
});
