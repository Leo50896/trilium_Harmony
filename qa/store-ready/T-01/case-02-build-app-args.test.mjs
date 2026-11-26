// QA case T-01-02 (plan `T-01-plan.md`, line 100).
// Traceability: T-01 DoD item 2a — "命令行必须是 project 模式的 `assembleApp` + `-p product=default` +
// `-p buildMode=release` + `--no-daemon`" (`docs/tasks/tasks.md` v11, second DoD bullet of `## T-01`).
//
// What this proves, in one line: `buildAppArgs()` is the project-mode packaging invocation —
// `assembleApp` over the whole project in release — and not the module-mode `assembleHap` invocation
// the build command next door uses.
//
// Why this deserves its own file: `assembleHap` and `assembleApp` differ by three characters and by
// everything else. `assembleHap` builds one module's HAP in debug (`build-hap.mjs:82-84`); only
// `assembleApp` writes the `.app` the store is given, and only `buildMode=release` makes it a release
// package instead of a debug one. An implementation that quietly reuses `hvigorArgs()` still exits 0
// and still prints a path, so nothing else in the suite would ask which of the two ran. These
// assertions are the only place the two invocations are told apart.
//
// What it does not check: that the returned list is the list the process really receives. That is
// `case-03`, on a different layer (a recording fake `spawn`); here only the function's own answer is
// read, so a helper that exists and is never called is green here and red there.
//
// Priority: 2 (the plan's case numbers are the priorities).
import { test } from 'node:test';
import assert from 'node:assert/strict';

import * as appBuild from '../../../compatibility/build/build-app.mjs';

const MODULE_PATH = 'compatibility/build/build-app.mjs';

/**
 * The arguments as one line, every run of whitespace flattened to one space.
 *
 * The DoD names the flags as text, not as a token layout: `-p product=default` is one token in some
 * conventions and two in others, and both say the same thing to hvigor. Flattening is what lets the
 * case judge the words without also freezing the spacing convention (plan assumption A2).
 */
function oneLine(args) {
    return args.join(' ').replace(/\s+/g, ' ').trim();
}

/** `buildAppArgs()` itself, with the missing-export case turned into a readable failure. */
function argsOrFail() {
    assert.equal(typeof appBuild.buildAppArgs, 'function',
        MODULE_PATH + ' exports no `buildAppArgs` function, so the packaging arguments have no name to '
        + 'check any more (T-01 Outputs pins it). Exports seen: ' + Object.keys(appBuild).join(', '));
    return appBuild.buildAppArgs();
}

test('the module exports the three names the task row pins', () => {
    for (const name of ['main', 'buildAppArgs', 'findApp']) {
        assert.equal(typeof appBuild[name], 'function',
            MODULE_PATH + ' must export `' + name + '` as a function (T-01 Outputs); it currently '
            + 'exports: ' + Object.keys(appBuild).join(', '));
    }
});

test('buildAppArgs() returns a list of non-empty strings', () => {
    const args = argsOrFail();
    assert.ok(Array.isArray(args), 'buildAppArgs() must return an array; it returned ' + typeof args);
    assert.ok(args.length >= 4,
        'a project-mode release invocation is the task plus three flags even when every flag is a '
        + 'single token, so at least four arguments; got ' + JSON.stringify(args));
    args.forEach((token, index) => {
        assert.equal(typeof token, 'string',
            'argument ' + index + ' is not a string: ' + JSON.stringify(token));
        assert.notEqual(token.trim(), '',
            'argument ' + index + ' is empty or blank, which hvigor reads as a value that was never given');
    });
});

test('the invocation is the project task `assembleApp` in release, with no daemon', () => {
    const line = oneLine(argsOrFail());

    // Red on a plausible wrong implementation: handing back `hvigorArgs()` from build-hap.mjs, which
    // is `--mode module -p product=default assembleHap --no-daemon`. That build exits 0, prints a
    // path, and packages a debug HAP instead of a release `.app` — so the three presences and the two
    // absences below are the whole difference between the two commands.
    assert.ok(line.includes('assembleApp'),
        'the project packaging task `assembleApp` is not in the invocation, so this cannot produce a '
        + '`.app`. The invocation is: ' + line);
    assert.ok(line.includes('-p product=default'),
        '`-p product=default` is missing; `default` is the only product this repository declares, so '
        + 'without it hvigor has no product to package. The invocation is: ' + line);
    assert.ok(line.includes('-p buildMode=release'),
        '`-p buildMode=release` is missing, so whatever is packaged would be a debug package rather '
        + 'than the release one the store is given. The invocation is: ' + line);
    assert.ok(line.includes('--no-daemon'),
        '`--no-daemon` is missing; an already-running hvigor daemon keeps the environment it was '
        + 'started with, so the build can succeed against a toolchain that is no longer there '
        + '(ADR 0005). The invocation is: ' + line);
});

test('no module-mode invocation is left in it', () => {
    const line = oneLine(argsOrFail());

    assert.ok(!line.includes('assembleHap'),
        'the invocation still names `assembleHap`, which builds the HAP of one module in debug and does '
        + 'not write the `.app` this task is about — a release command that reuses the module task is '
        + 'the exact drift ADR 0015 ruled out. The invocation is: ' + line);
    assert.ok(!line.includes('--mode module'),
        'the invocation still says `--mode module`, which is the module-mode form of the build; a '
        + '`.app` is the project-mode `assembleApp`. The invocation is: ' + line);
});

test('`--no-daemon` is the last argument', () => {
    const args = argsOrFail();
    assert.equal(args[args.length - 1], '--no-daemon',
        '`--no-daemon` is documented as the last argument on purpose (build-app.mjs header, '
        + '"`--no-daemon` is last on purpose": the daemon decision is the last thing read before the '
        + 'task runs). Last argument is ' + JSON.stringify(args[args.length - 1]) + '; the invocation '
        + 'is: ' + oneLine(args));
});

test('two calls agree — no clock, no random, no accumulation', () => {
    const first = argsOrFail();
    const second = argsOrFail();
    assert.deepEqual(second, first,
        'buildAppArgs() answered differently on two consecutive calls, so the arguments depend on '
        + 'state rather than on the task: ' + JSON.stringify(first) + ' then ' + JSON.stringify(second));
});
