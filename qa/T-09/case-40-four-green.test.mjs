// T-09 / C-40 - t09-four-green. Case of M0-plan section 4 ("### T-09 — 设备端测试模块").
// Traceability: docs/tasks/tasks.md v11 T-09 DoD item 3 (the two commands of CRD 0012: build + install
// with `-r`, then the device run, and **not** the task that uninstalls first), item 4's green half
// ("四条断言在模拟器上真跑过：四条各贴一次绿运行的输出"), and item 5 ("在同一台设备的时钟上比 `launch >=
// 本次 startAbility 的时刻` ... `gate.ok === false` 时 `page` 红"); PRD v4 M0 DoD 9; case C-40 of M0-plan.
//
// What this case proves, in one line: the sealed device run really is the two commands, every case that
// ran in it passed, the four assertions of M0 (`boot`, `page`, `overlay`, `safearea`) are each green
// once in that run's own stdout, the run's trace shows the report's four self checks true, `page` is
// judged as the readiness gate and not as the loopback page's address, and the report the reader judged
// is this launch's and not an older one.
//
// What it does not prove, and where that is judged instead:
//  - the red direction of those assertions. `page` red and `overlay` red need a device whose app data
//    is cleared, which throws the first-run wizard and the note library away: C-41 of M0-plan is the
//    destructive half and a person runs it last. This case only reads the sealed green run.
//  - that the instant `at_source` quotes is the run's true start (a person reads the trace it quotes).
//
// The knob: `QA_T09_DEVICE_EVIDENCE` / `QA_T09_ENTRY_TEST` point the case at another record and another
// device suite. They exist so a red proof can be produced without writing this repository: copy those
// two files into a `mkdtemp` root, break one, run the case with the knobs set, watch it go red.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, '..', '..');

const EVIDENCE_PATH = process.env.QA_T09_DEVICE_EVIDENCE
    ? resolve(process.env.QA_T09_DEVICE_EVIDENCE)
    : join(repoRoot, 'docs', 'evidence', 'M0', 'device-test.json');
const DEVICE_SUITE_PATH = process.env.QA_T09_ENTRY_TEST
    ? resolve(process.env.QA_T09_ENTRY_TEST)
    : join(repoRoot, 'entry', 'src', 'ohosTest', 'ets', 'test', 'Entry.test.ets');

/** The four assertions of M0, in the order the DoD names them (`probe` is the fifth case, not one of them). */
const FOUR = ['boot', 'page', 'overlay', 'safearea'];

const evidenceText = readText(EVIDENCE_PATH, 'the sealed device record');
const evidence = parseJson(evidenceText, EVIDENCE_PATH);
const suiteText = readText(DEVICE_SUITE_PATH, 'the device suite');

function readText(path, what) {
    assert.ok(
        existsSync(path),
        what + ' is not there: ' + path + '. T-09 DoD 3/4 is judged from the record of the run (T-10 DoD 1 ' +
            'seals it under docs/evidence/M0/).'
    );
    return readFileSync(path, 'utf8');
}

function parseJson(text, path) {
    try {
        return JSON.parse(text);
    } catch (error) {
        assert.fail('`' + path + '` is not JSON: ' + error.message);
    }
}

/**
 * Every case the sealed `aa test` stdout names, with the codes it printed for it.
 *
 * `OHOS_REPORT_STATUS_CODE: 1` is the line the runner prints when a case starts, `0` when it finishes;
 * a case named twice with no code between the two names is the same block repeated, which is why the
 * codes are collected per name and not counted as cases.
 */
function casesIn(output) {
    const cases = [];
    const byName = new Map();
    let current = null;
    for (const line of output) {
        const started = /^OHOS_REPORT_STATUS: test=(\S+)/.exec(line);
        if (started !== null) {
            current = started[1];
            if (!byName.has(current)) {
                const entry = { name: current, codes: [] };
                byName.set(current, entry);
                cases.push(entry);
            }
            continue;
        }
        const code = /^OHOS_REPORT_STATUS_CODE: (\d+)/.exec(line);
        if (code !== null && current !== null) byName.get(current).codes.push(Number(code[1]));
    }
    return cases;
}

/** The cases that reached a finishing code (`0`) in the sealed stdout. */
function greenCases(output) {
    return casesIn(output).filter((item) => item.codes.includes(0)).map((item) => item.name);
}

test('C-40: the sealed run is the two commands of CRD 0012, and the uninstalling task is not it', () => {
    const command = evidence.command;
    assert.equal(typeof command, 'string', 'the sealed record carries no `command`; it is what says which two ' +
        'commands produced the result. Keys present: ' + JSON.stringify(Object.keys(evidence)));

    // Command (1): the test module is built and both HAPs are installed with `-r`.
    const needed = [
        { needle: '-p module=entry@ohosTest', what: 'the `ohosTest` module of `entry` is the one built' },
        { needle: 'assembleHap', what: 'it is built with `assembleHap`' },
        { needle: '--no-daemon', what: 'the build runs `--no-daemon` (a daemon build is the incident ADR 0006 left)' },
        { needle: 'install -r ', what: 'the HAPs are installed with `-r`, never uninstalled first' },
        { needle: 'entry-default-signed.hap', what: 'the app\'s own HAP is installed' },
        { needle: 'ohosTest/entry-ohosTest-signed.hap', what: 'the second HAP (`entry_test`) is installed too' },
        { needle: 'aa test', what: 'the device run is `aa test`, which is what judges the result (DoD item 3)' },
        { needle: '-b com.leo50896.triliumnotes', what: 'it runs against this bundle' },
        { needle: '-m entry_test', what: 'and against the test module `entry_test`' },
        { needle: '-s unittest /ets/testrunner/OpenHarmonyTestRunner', what: 'with the hypium runner the SDK ships' },
        { needle: '-s timeout 15000', what: 'with the 15 s per-case timeout CRD 0012 fixes' },
        { needle: '-s coverage false', what: 'and with coverage off (the run is a verdict, not a report)' }
    ];
    const missing = needed.filter((item) => !command.includes(item.needle)).map((item) => item.needle + ' (' + item.what + ')');
    assert.deepEqual(
        missing,
        [],
        'the sealed `command` is not the two commands T-09 DoD item 3 asks for; it is missing:\n  ' + missing.join('\n  ') +
            '\nrecorded command: ' + command
    );

    // Two installs, of two different HAPs: installing the app alone leaves `aa test` with no test module,
    // and installing the test module alone leaves it with no app to read.
    const installs = command.split('install -r ').length - 1;
    assert.equal(installs, 2, 'the command must install exactly two HAPs (`entry` and `entry_test`); it runs ' +
        installs + ' `install -r`: ' + command);

    // The whole reason the two commands exist: `onDeviceTest` uninstalls before it installs, which clears
    // the app's data and puts the app back in its first-run wizard, so `overlay` could never be true.
    assert.ok(
        !command.includes('onDeviceTest'),
        'the sealed run must not be the `onDeviceTest` task (it uninstalls first: DoD item 3 says it "只能用来' +
            '构建 + 安装", never to judge); the recorded command is ' + command
    );
    console.log('C-40: command -> ' + installs + ' install(s) of two HAPs, then `aa test`');
});

test('C-40: the run says every case that ran passed', () => {
    const summary = evidence.summary;
    assert.equal(typeof summary, 'string', 'the sealed record carries no `summary` line; DoD item 4 asks for the ' +
        'run\'s own result line. Keys present: ' + JSON.stringify(Object.keys(evidence)));

    const result = /^OHOS_REPORT_RESULT: stream=Tests run: (\d+), Failure: (\d+), Error: (\d+), Pass: (\d+), Ignore: (\d+)$/
        .exec(summary);
    assert.ok(result !== null, 'the `summary` is not an `OHOS_REPORT_RESULT` line of the documented shape; it is ' +
        JSON.stringify(summary));

    const [, run, failure, error, pass, ignore] = result.map(Number);
    assert.equal(failure, 0, 'the run reports ' + failure + ' failure(s); DoD item 4 is about a green run');
    assert.equal(error, 0, 'the run reports ' + error + ' error(s)');
    assert.equal(ignore, 0, 'the run reports ' + ignore + ' ignored case(s); an ignored case is a case that proved ' +
        'nothing');
    assert.equal(
        pass,
        run,
        'the run says ' + run + ' case(s) ran but only ' + pass + ' passed; a partial pass is not the green run ' +
            'DoD item 4 asks for'
    );
    // probe + the four assertions: fewer than five means the run is not this suite.
    assert.ok(
        run >= FOUR.length + 1,
        'the run has ' + run + ' case(s); the suite is at least the probe plus the four assertions (' +
            (FOUR.length + 1) + ')'
    );

    const output = Array.isArray(evidence.output) ? evidence.output : [];
    const cases = casesIn(output);
    const unfinished = cases.filter((item) => !item.codes.includes(0));
    assert.equal(
        cases.length,
        run,
        'the `summary` says ' + run + ' case(s) ran, but the stdout in this record names ' + cases.length +
            '; the two halves of the record disagree'
    );
    assert.deepEqual(
        unfinished.map((item) => item.name + ' codes=' + JSON.stringify(item.codes)),
        [],
        'these cases started in the stdout but never reached a finishing code (0):'
    );
    console.log('C-40: summary -> ' + summary.replace('OHOS_REPORT_RESULT: stream=', '') +
        ' (' + cases.length + ' case(s) in the stdout)');
});

test('C-40: the four assertions are each green exactly once, in the run\'s own stdout', () => {
    const assertions = evidence.assertions === undefined ? {} : evidence.assertions;
    const output = Array.isArray(evidence.output) ? evidence.output : [];
    const finished = greenCases(output);
    const problems = [];

    for (const name of FOUR) {
        const recorded = assertions[name];
        if (recorded === undefined) {
            problems.push('`assertions.' + name + '` is missing from the record');
            continue;
        }
        if (recorded.result !== 'pass') {
            problems.push('`assertions.' + name + '` is recorded as ' + JSON.stringify(recorded.result) + ', not `pass`');
        }
        // The record's case name and the name that ran must be the same string, or the `pass` belongs to
        // some other case: this is the trace from the verdict back to the run.
        const ranTimes = finished.filter((ran) => ran === recorded.case).length;
        if (ranTimes !== 1) {
            problems.push('the case `' + recorded.case + '` finished green ' + ranTimes + ' time(s) in the stdout, ' +
                'not exactly once');
        }
    }

    assert.deepEqual(
        problems,
        [],
        'T-09 DoD item 4 asks for one green run per assertion, and the record must tie each verdict to the case ' +
            'that ran:\n  ' + problems.join('\n  ')
    );

    // The probe is not one of the four, but DoD item 1 runs it first and the plan counts it: a run without
    // it would mean the report was judged without first proving it could be read.
    const probe = assertions.probe;
    assert.ok(probe !== undefined, 'the record has no `assertions.probe`; DoD item 1 runs it first');
    assert.ok(
        finished.includes(probe.case),
        'the probe (`' + probe.case + '`) did not finish in the sealed stdout; the cases that did: ' +
            JSON.stringify(finished)
    );
    console.log('C-40: four assertions -> ' + FOUR.map((name) => name + '=' + assertions[name].result).join(' '));
});

test('C-40: the report the run judged carried the four self checks true', () => {
    const atSource = evidence.at_source;
    assert.equal(typeof atSource, 'string', 'the sealed record carries no `at_source`, so the run\'s own trace — ' +
        'the only place the report\'s `checks` map is quoted — is missing');

    // The device suite prints the whole `checks` map on one line for exactly this reason (a red must say
    // what else was false); the trace quoted in `at_source` keeps it.
    const checks = /\[host=(true|false) page=(true|false) overlay=(true|false) safearea=(true|false)\]/.exec(atSource);
    assert.ok(
        checks !== null,
        'the quoted trace carries no `[host=... page=... overlay=... safearea=...]` line, so the record does not ' +
            'say what the report\'s four self checks were. Quoted trace: ' + atSource
    );
    const [, host, page, overlay, safearea] = checks;
    assert.deepEqual(
        { host, page, overlay, safearea },
        { host: 'true', page: 'true', overlay: 'true', safearea: 'true' },
        'the report the sealed run judged did not carry all four self checks true; the trace quotes ' + checks[0]
    );
    console.log('C-40: report checks -> ' + checks[0]);
});

test('C-40: `page` is the readiness gate, not the loopback page\'s address', () => {
    const assertions = evidence.assertions === undefined ? {} : evidence.assertions;
    const page = assertions.page;
    assert.ok(page !== undefined, 'the record has no `assertions.page`');

    // The gate, in the contract's words (`docs/design/api/host-events.md` v9, `checks` table): `page` is
    // "就绪门已打开（20 秒预算内）". The report's own `page` field is the page's URL, which on this app is a
    // loopback address; judging that field would pass for any page the app managed to publish, including
    // one that never opened its gate. The case name is what tells the two apart in the record.
    assert.match(
        String(page.case),
        /gate/i,
        'the `page` assertion must be the readiness gate (`page-1-the-ready-gate-opened` in the suite); the record ' +
            'names ' + JSON.stringify(page.case)
    );

    const criterion = JSON.stringify(assertions);
    assert.ok(
        !/127\.0\.0\.1|https?:\/\//.test(criterion),
        'no assertion is judged by a URL or by a loopback address: that would make `page` a statement about where ' +
            'the page is served from, not about whether it became ready. The recorded assertions are ' + criterion
    );
    assert.match(
        suiteText,
        /page-1-the-ready-gate-opened/,
        'the suite has no `page-1-the-ready-gate-opened` case, so `assertions.page` cannot be tracing to it'
    );
    console.log('C-40: page -> ' + page.case + ' (the gate, not a URL)');
});

test('C-40: the suite implements `gate.ok === checks.page`, and the sealed run is consistent with it', () => {
    // DoD item 5: "`gate.ok === false` 时 `page` 红". The rule has two halves. The green half is visible in
    // the sealed run (both are true together); the red half needs a device with a timed-out gate, which is
    // C-41's destructive run. What this case can check about the red half is that the delivered suite
    // really compares the two - otherwise the reader that only looks at `checks.page` could not tell "the
    // page was measured" from "the gate timed out and nothing was measured".
    assert.match(
        suiteText,
        /gate-1-the-gate-verdict-agrees-with-check-page/,
        'the device suite carries no `gate-1-the-gate-verdict-agrees-with-check-page` case; nothing on the device ' +
            'then compares the report\'s `gate.ok` with `checks.page`, and DoD item 5\'s red half has no reader'
    );
    assert.match(
        suiteText,
        /gate\.ok[\s\S]{0,400}checks\.page/,
        'the suite\'s `gate-1` case does not compare `gate.ok` with `checks.page`'
    );
    assert.match(
        suiteText,
        /agree=true/,
        'the suite\'s `gate-1` case does not require the agreement itself (`agree=true`), so two disagreeing ' +
            'values would still pass it'
    );

    // The green half of the rule, as the sealed run records it: `page` passed, and the same run's trace
    // says all four checks were true.
    const assertions = evidence.assertions === undefined ? {} : evidence.assertions;
    assert.equal(
        assertions.page === undefined ? undefined : assertions.page.result,
        'pass',
        '`page` is not green in the sealed run, so this record does not show the agreeing direction of DoD item 5'
    );
    const checks = /\[host=(true|false) page=(true|false) overlay=(true|false) safearea=(true|false)\]/
        .exec(String(evidence.at_source));
    assert.ok(checks !== null, 'the quoted trace carries no `checks` line, so the agreement cannot be read from ' +
        'this record');
    assert.equal(checks[2], 'true', '`page` is green in `assertions` but the report\'s `checks.page` was ' + checks[2] +
        '; a reader that sees only one of the two halves cannot tell which it read');

    // Named, so the record's own gap is visible instead of being read as covered: `gate-1` was added to the
    // suite after this run (commit e05c4e5), so the sealed 5-case run does not contain it.
    const output = Array.isArray(evidence.output) ? evidence.output : [];
    const ranGate = greenCases(output).some((name) => /^gate-1-/.test(name));
    console.log('C-40: gate.ok === checks.page -> implemented in the suite; the sealed run ' +
        (ranGate ? 'contains `gate-1`' : 'does NOT contain `gate-1` (it predates the case; the record\'s run has ' +
            casesIn(output).length + ' cases)') + ', and its `page` + `checks.page` are both true');
});

test('C-40: the report the reader judged is this launch\'s, not an older one', () => {
    // DoD item 5: "`launch >= 本次 startAbility 的时刻`", on one device clock, with one retry 500 ms later.
    // The suite implements both (asserted below); the sealed run's own trace is where the numbers are.
    const atSource = String(evidence.at_source === undefined ? '' : evidence.at_source);
    const started = /start ability ok at=(\d+)/.exec(atSource);
    assert.ok(
        started !== null,
        'the quoted trace carries no `[T09] start ability ok at=<epoch ms>` line, so the moment this run started ' +
            'the app - the left side of DoD item 5\'s comparison - is not on the record. Quoted trace: ' + atSource
    );
    const launches = [...atSource.matchAll(/launch=(\d+)/g)].map((match) => Number(match[1]));
    assert.ok(
        launches.length > 0,
        'the quoted trace records no `launch=<epoch ms>` of the report it judged, so the right side of the ' +
            'comparison is not on the record'
    );

    const startAt = Number(started[1]);
    const judged = launches[launches.length - 1];
    assert.ok(
        judged >= startAt,
        'DoD item 5 says the report\'s `launch` must be at or after the moment this run started the ability; the ' +
            'record has launch=' + judged + ' but startAbility at=' + startAt + ', so the run judged a report from ' +
            'an earlier launch'
    );

    // The two halves of the rule in the delivered suite: the comparison, and the one 500 ms retry.
    assert.match(
        suiteText,
        /launch\s*>=\s*launch\.at/,
        'the suite does not compare the report\'s `launch` with this launch\'s clock value (`launch >= launch.at`)'
    );
    assert.match(
        suiteText,
        /LAUNCH_RETRY_MS\s*(?::\s*number\s*)?=\s*500/,
        'the suite does not wait the 500 ms DoD item 5 asks for before it calls a stale report a failure'
    );
    console.log('C-40: launch rule -> launch=' + judged + ' >= startAbility=' + startAt +
        ' (+' + (judged - startAt) + ' ms)');
});
