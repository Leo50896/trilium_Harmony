/**
 * The four device-side assertions of M0 (task T-09; ADR 0004 option A).
 *
 * Boundary contract: `docs/design/api/host-events.md` - this file is the reader of carrier 2,
 * `<filesDir>/page-report.json`. The publisher is `entry/src/main/ets/host/PageReport.ets`.
 *
 * Nothing here reads the app's log: `@ohos.hilog` is write-only on the device, so the file is the
 * only channel a test has (`host-events.md` §Style, carrier 2). What the file carries is the app's
 * own self checks, and three of the four assertions are one `check` each. `boot` is the exception:
 * `@ohos.UiTest` judges it and it does not read the report at all, so a device whose app never
 * managed to publish still has one assertion that can tell "the app is up" from "the app is not".
 *
 * The test is also the only thing that starts the app: the run installs nothing and starts nothing
 * (`aa test`, see `ensureAppStarted` below), so each case that needs the app asks for it, once per
 * run, and the run waits for the app to publish.
 *
 * Two rules from the contract are implemented literally, because both are about the report being
 * **this** launch's report and not a left-over:
 *
 *  - `launch` is compared with the moment this test started the app, on the same clock and with no
 *    tolerance; a mismatch is retried once after 500 ms and then fails printing both numbers.
 *  - a report that cannot be read makes `page`/`overlay`/`safearea` fail together. That is one
 *    finding ("the reader has no report"), not three, and each failure message says so.
 */
import { describe, it, expect } from '@ohos/hypium';
import { abilityDelegatorRegistry, Driver, ON, Component } from '@kit.TestKit';
import { Want } from '@kit.AbilityKit';
import { fileIo } from '@kit.CoreFileKit';

/** The app under test; `AppScope/app.json5`. */
const BUNDLE_NAME: string = 'com.leo50896.triliumnotes';
/** Its ability; `entry/src/main/module.json5`. */
const ABILITY_NAME: string = 'EntryAbility';
/** Carrier 2 of the contract. */
const REPORT_FILE: string = 'page-report.json';

/**
 * How long the app is given to come up and publish, counted from `startAbility`.
 *
 * The page cannot be measured before its own ready gate opens, and the gate's budget alone is 20 s
 * (`host-events.md` §The gate); a cold start on this emulator has been measured at 40 s and more
 * because the upstream app has a database to open first. Two minutes is that, with room to spare,
 * and it is still a bound: a run that hangs here fails rather than passes quietly.
 */
const REPORT_WAIT_MS: number = 120000;
/** How often the file is looked for while waiting. */
const POLL_MS: number = 1000;
/** `host-events.md` §Rules: one retry, 500 ms later, before the `launch` mismatch is a failure. */
const LAUNCH_RETRY_MS: number = 500;
/** Per-case ceiling (hypium's own default is 5 s, which no case here can honour). */
const CASE_TIMEOUT_MS: number = 180000;

/** The four self checks the file carries (`host-events.md` §Format, carrier 2). */
interface ReportChecks {
    host: boolean;
    page: boolean;
    overlay: boolean;
    safearea: boolean;
}

/**
 * The readiness gate, as the private file carries it and only there (`host-events.md` v8 §The gate).
 *
 * `ok` is the verdict: `safeAreaReady && bodyMobile && overlayRows > 0` inside the 20 s budget. It is
 * the same fact `check=page` reports, which is why `gate-1` below asserts that the two agree - one
 * of them is written by the same code that opened the gate, and a reader that never looks at `gate`
 * cannot tell "the page was measured" from "the gate timed out and nothing was measured".
 *
 * `ok` is marked optional here for one reason only: a `page-report.json` written by a build from
 * before v8 has the four other keys and no `ok`, and the reader must report that as
 * `gate.ok=undefined` instead of crashing on a field the file does not have. The contract pins the
 * field; a file without it is a stale publisher, not a shape this reader accepts.
 */
interface ReportGate {
    ok?: boolean;
    safeAreaReady: boolean;
    bodyMobile: boolean;
    overlayRows: number;
    waitedMs: number;
}

/** What the bundle is, as the contract's document carries it (`build` in carrier 2). */
interface ReportBuild {
    versionName: string;
    bundleName: string;
    pid: number;
}

/** The part of the contract's document shape this reader uses; nothing here is invented. */
interface PageReportFile {
    schema: number;
    launch: number;
    at: string;
    page: string;
    gate?: ReportGate;
    checks: ReportChecks;
    build: ReportBuild;
}

/** One absolute path the reader tries, and the reason that path is on the list. */
interface ReportLocation {
    path: string;
    why: string;
}

/** What the reader came back with: the report, or why there is none. */
interface ReportRead {
    report: PageReportFile | null;
    foundAt: string;
    tried: string[];
    why: string;
}

/** The one launch this run performed, and the clock value its report has to be at or after. */
interface LaunchState {
    attempted: boolean;
    at: number;
}

let launch: LaunchState = { attempted: false, at: 0 };
/** The report this run decided to judge, once it has been waited for. */
let published: ReportRead | null = null;

/** `getAppContext().filesDir` - the CRD 0005 path, and the only directory an `ohosTest` knows by name. */
function appFilesDir(): string {
    return abilityDelegatorRegistry.getAbilityDelegator().getAppContext().filesDir;
}

function sleep(ms: number): Promise<void> {
    return new Promise<void>((resolve: () => void): void => {
        setTimeout((): void => {
            resolve();
        }, ms);
    });
}

/**
 * The absolute paths the report can be at, in the order they are tried.
 *
 * The first is what CRD 0005 named: `getAppContext().filesDir`. The second is the directory a
 * `UIAbilityContext` owns - on this platform `<sandbox>/base/haps/<module>/files`, whose parent is
 * the parent of the application-level `filesDir`; the publisher writes there (`PageReport.ets`
 * through `UIAbilityContext.filesDir`). Which of the two really holds the file is the question
 * `probe-1` answers on the device, and it prints both absolute paths so the answer is on the record
 * either way. Both are inside this bundle's own sandbox, so neither is a guess about a location
 * outside it.
 */
function reportLocations(): ReportLocation[] {
    const appDir: string = appFilesDir();
    const base: string = appDir.substring(0, appDir.lastIndexOf('/'));
    return [
        { path: appDir + '/' + REPORT_FILE, why: 'getAppContext().filesDir (CRD 0005)' },
        {
            path: base + '/haps/entry/files/' + REPORT_FILE,
            why: 'the module context the host writes through (UIAbilityContext.filesDir)'
        }
    ];
}

/** The file's text, or `null` when it is not there - never an exception the caller has to expect. */
function readTextOrNull(path: string): string | null {
    try {
        if (!fileIo.accessSync(path)) {
            return null;
        }
        return fileIo.readTextSync(path);
    } catch (error) {
        const bare = error as Error;
        console.info('[T09] read-failed path=' + path + ' msg=' + bare.message);
        return null;
    }
}

/**
 * Reads the report once, printing every path it tried.
 *
 * No retrying here: waiting for the app to publish belongs to `waitForFreshReport`, and the one
 * retry the contract asks for is on the `launch` comparison, not on file existence.
 */
function readReport(): ReportRead {
    const tried: string[] = [];
    for (const location of reportLocations()) {
        tried.push(location.path);
        const text: string | null = readTextOrNull(location.path);
        if (text === null) {
            console.info('[T09] report absent at ' + location.path + ' (' + location.why + ')');
            continue;
        }
        try {
            const report: PageReportFile = JSON.parse(text) as PageReportFile;
            console.info('[T09] report read at ' + location.path + ' launch=' + report.launch +
                ' page=' + report.page);
            return { report: report, foundAt: location.path, tried: tried, why: '' };
        } catch (error) {
            const bare = error as Error;
            console.info('[T09] report unparsable at ' + location.path + ' msg=' + bare.message);
        }
    }
    return { report: null, foundAt: '', tried: tried, why: 'no readable ' + REPORT_FILE };
}

/**
 * Starts the app under test, once per run, and remembers the clock value its report must not be
 * earlier than.
 *
 * **There is no `aa force-stop` here, and that was measured rather than assumed.** The test module
 * is a module of the same bundle as the app, so `aa force-stop <bundle>` stops the test process as
 * well: the run of 2026-11-24 02:48:16 printed this file's first line, called the force-stop, and
 * the platform reported `OnProcessDied pid 25483` for the test itself 230 ms later - the whole suite
 * then ended green with no case having run. `process.ProcessManager.kill` is no way out either: its
 * own documentation says "Only the current process can be terminated".
 *
 * Nothing needs to be stopped, because `aa test` runs the suite in a **new process of the bundle**
 * on every invocation: the ability therefore attaches fresh, `launch` is this run's clock value, and
 * two runs back to back both pass (measured 03:10 and 03:11). The previous report is printed first,
 * so a run that did *not* get a fresh process names the launch it kept.
 *
 * What the run must not do is **reinstall**: `hvigorw ... onDeviceTest` runs `hdc uninstall` before
 * `bm install` (`@ohos/coverage/lib/src/commandLine/ohosTest/executeOhosTest.js`), and an uninstall
 * takes the app's own data with it - which is why the app went back to its first-run wizard on every
 * `onDeviceTest` and `check=overlay` could never turn true. The device test is therefore run as the
 * `aa test` call that command itself makes, against the HAPs already installed:
 *
 *   hdc shell aa test -b com.leo50896.triliumnotes -m entry_test -s unittest \
 *       /ets/testrunner/OpenHarmonyTestRunner -s timeout 15000 -s coverage false
 */
async function ensureAppStarted(): Promise<LaunchState> {
    if (launch.attempted) {
        return launch;
    }
    launch.attempted = true;
    const previous: ReportRead = readReport();
    if (previous.report !== null) {
        console.info('[T09] start: report on disk before starting has launch=' + previous.report.launch +
            ' pid=' + previous.report.build.pid);
    }
    const before: number = Date.now();
    try {
        const want: Want = { bundleName: BUNDLE_NAME, abilityName: ABILITY_NAME };
        await abilityDelegatorRegistry.getAbilityDelegator().startAbility(want);
        launch.at = before;
        console.info('[T09] start ability ok at=' + before);
    } catch (error) {
        const bare = error as Error;
        console.info('[T09] start ability failed msg=' + bare.message);
    }
    return launch;
}

/** Whether a report is one this run can judge: present, readable, and not from an earlier launch. */
function isFresh(read: ReportRead): boolean {
    return read.report !== null && read.report.launch >= launch.at;
}

/**
 * Waits for a report this run can judge, then applies the contract's `launch` rule.
 *
 * While the app is starting, the file on disk is whatever the *previous* launch left there: the
 * publisher overwrites it when it has something to say, and it has nothing to say until the page's
 * ready gate opens. That is why the waiting loop is on `launch`, not on existence.
 *
 * When the wait is over and the report is still from an earlier launch, the contract asks for one
 * more read 500 ms later and then a failure that prints both numbers, so the log says which two
 * clocks disagreed instead of "stale".
 */
async function waitForFreshReport(): Promise<ReportRead> {
    const deadline: number = Date.now() + REPORT_WAIT_MS;
    let read: ReportRead = readReport();
    while (!isFresh(read) && Date.now() < deadline) {
        await sleep(POLL_MS);
        read = readReport();
    }
    if (isFresh(read)) {
        return read;
    }
    await sleep(LAUNCH_RETRY_MS);
    const again: ReportRead = readReport();
    console.info('[T09] still not this launch: report=' + launchOf(again) + ' this-launch=' + launch.at);
    return again;
}

/** The `launch` of a read, or `-1` when there is no report to read one from. */
function launchOf(read: ReportRead): number {
    return read.report === null ? -1 : read.report.launch;
}

/** The report every case judges: the first case to ask starts the app and waits for it. */
async function freshReport(): Promise<ReportRead> {
    if (published !== null) {
        return published;
    }
    await ensureAppStarted();
    published = await waitForFreshReport();
    return published;
}

/** The four check names, spelled once so a message can never name a check that does not exist. */
function checkValue(report: PageReportFile, name: string): boolean {
    if (name === 'page') {
        return report.checks.page === true;
    }
    if (name === 'overlay') {
        return report.checks.overlay === true;
    }
    return report.checks.safearea === true;
}

/** The whole `checks` map on one line, so a red says what else was false in the same report. */
function describeChecks(report: PageReportFile): string {
    return 'host=' + report.checks.host + ' page=' + report.checks.page +
        ' overlay=' + report.checks.overlay + ' safearea=' + report.checks.safearea;
}

/** The gate on one line: its verdict (or `undefined` on a pre-v8 file) and the three conditions. */
function describeGate(report: PageReportFile): string {
    const gate: ReportGate | undefined = report.gate;
    if (gate === undefined) {
        return 'gate=<absent>';
    }
    return 'gate.ok=' + gate.ok + ' safeAreaReady=' + gate.safeAreaReady + ' bodyMobile=' + gate.bodyMobile +
        ' overlayRows=' + gate.overlayRows + ' waitedMs=' + gate.waitedMs;
}

/**
 * Why this report cannot judge anything, or `''` when it can.
 *
 * The two answers are kept apart on purpose: "there is no report" is one finding shared by three
 * checks, while "the report is from an earlier launch" is a different one - and the second prints
 * both clock values, which is what `host-events.md` §Rules asks a device test to do.
 */
function unusableReason(read: ReportRead): string {
    if (read.report === null) {
        return 'no ' + REPORT_FILE + ' to read (tried ' + read.tried.join(' | ') + ')';
    }
    if (read.report.launch < launch.at) {
        return 'report is from an earlier launch: launch=' + read.report.launch +
            ' this-launch=' + launch.at;
    }
    return '';
}

/**
 * Asserts one `check` of the report, and says which one when it fails.
 *
 * The assertion is on a text line rather than on a bare boolean on purpose: hypium prints the
 * actual value of a failed expectation, so a red run carries the check name **and** the whole map -
 * "page failed and overlay failed too" is a different bug from "page failed alone", and the reader
 * of the log should not have to run the test again to tell them apart.
 */
async function assertCheck(name: string): Promise<void> {
    const read: ReportRead = await freshReport();
    const reason: string = unusableReason(read);
    if (reason !== '') {
        console.info('[T09] ' + name + ' not judged: ' + reason);
        expect(name + ' not judged: ' + reason).assertContain(name + ' ok=true');
        return;
    }
    const report: PageReportFile = read.report as PageReportFile;
    const ok: boolean = checkValue(report, name);
    console.info('[T09] ' + name + ' ok=' + ok + ' [' + describeChecks(report) + '] from ' + read.foundAt);
    expect('check=' + name + ' ok=' + ok + ' [' + describeChecks(report) + ']').assertContain('ok=true');
}

export default function entryTest() {
    describe('TriliumDeviceTest', () => {
        /**
         * CRD 0005's first question, and the one this whole file rests on: can an `ohosTest` read a
         * file the app under test wrote into its own private directory? Both absolute paths are
         * printed, so "readable" and "not readable" are both evidence and neither is a claim.
         */
        it('probe-1-the-report-the-host-writes-is-readable', 0, async () => {
            console.info('[T09] probe test-side=' + appFilesDir());
            const read: ReportRead = await freshReport();
            if (read.report !== null) {
                console.info('[T09] probe host-side=' + read.foundAt);
                console.info('[T09] probe checks ' + describeChecks(read.report));
            }
            console.info('[T09] probe tried=' + read.tried.join(' | '));
            // The needle is the found path's own prefix, which the "tried" list cannot satisfy:
            // a probe that passed because a *candidate* path contains the file name would be a
            // test of the string, not of the file.
            expect('probe host-side=' + read.foundAt + ' for this launch').assertContain('host-side=/data/');
        }, CASE_TIMEOUT_MS);

        /**
         * `boot`: judged by `@ohos.UiTest` alone, and it does not read the report.
         *
         * Two facts, both observable from outside the app's own code: the platform says the top
         * ability is `EntryAbility`, and the window it is showing contains a `Web` component. That
         * is the thinnest thing that means "the app is up and it is showing a web page" without
         * asking the app what it thinks.
         */
        it('boot-1-entry-ability-is-on-top-with-a-web-view', 0, async () => {
            await ensureAppStarted();
            const delegator = abilityDelegatorRegistry.getAbilityDelegator();
            let topName: string = '';
            try {
                const top = await delegator.getCurrentTopAbility();
                topName = top.context.abilityInfo.name;
                console.info('[T09] boot top-ability=' + topName + ' host-filesDir=' + top.context.filesDir);
            } catch (error) {
                const bare = error as Error;
                console.info('[T09] boot top-ability failed msg=' + bare.message);
            }
            let webs: number = 0;
            let uiTestNote: string = '';
            try {
                const driver: Driver = Driver.create();
                // `findComponents` answers `null`, not `[]`, when nothing matches (measured on the
                // emulator: "Cannot read property length of null"); both are "no Web component".
                const components: Component[] | null = await driver.findComponents(ON.type('Web'));
                webs = components === null ? 0 : components.length;
            } catch (error) {
                const bare = error as Error;
                uiTestNote = ' ui-test-error=' + bare.message;
                console.info('[T09] boot ui-test failed msg=' + bare.message);
            }
            console.info('[T09] boot web-components=' + webs + uiTestNote);
            expect('top=' + topName).assertContain('top=' + ABILITY_NAME);
            expect('webs=' + webs + (webs > 0 ? ' present' : ' absent')).assertContain('present');
        }, CASE_TIMEOUT_MS);

        /**
         * `page`: the host's ready gate opened - `safeAreaReady && body.mobile && overlayRows > 0`
         * inside the 20 s budget (`host-events.md` §The gate). A false here is the gate timing out,
         * which is what a loopback page that never finished loading looks like.
         */
        it('page-1-the-ready-gate-opened', 0, async () => {
            await assertCheck('page');
        }, CASE_TIMEOUT_MS);

        /**
         * `gate-1`: the gate's own verdict and `check=page` say the same thing.
         *
         * They are the same fact written twice in one file - `check=page` in the log's four self
         * checks and `gate.ok` in the private file (`host-events.md` v8 §The gate) - and a reader
         * that only ever looks at `checks.page` cannot tell "the page was measured" from "the gate
         * timed out and nothing was measured": on a timeout the two disagree, and that disagreement
         * is exactly what this case exists to catch. On this emulator a timeout is what a
         * freshly-installed app produces (it sits in its own first-run wizard), so the pair has been
         * seen on both sides of the answer: `page=true overlay=true` with `gate.ok=true` after the
         * wizard, and `page`/`overlay` false before it.
         *
         * A file written by a build from before v8 has no `gate.ok` at all; then the value is
         * `undefined`, which agrees with neither `true` nor `false`, and the failure message says so
         * by printing both sides.
         */
        it('gate-1-the-gate-verdict-agrees-with-check-page', 0, async () => {
            const read: ReportRead = await freshReport();
            const reason: string = unusableReason(read);
            if (reason !== '') {
                console.info('[T09] gate not judged: ' + reason);
                expect('gate not judged: ' + reason).assertContain('gate ok=true');
                return;
            }
            const report: PageReportFile = read.report as PageReportFile;
            const gate: ReportGate | undefined = report.gate;
            const gateOk: boolean | undefined = gate === undefined ? undefined : gate.ok;
            const pageOk: boolean = report.checks.page === true;
            const agrees: boolean = gateOk === pageOk;
            console.info('[T09] gate agree=' + agrees + ' ' + describeGate(report) +
                ' checks.page=' + pageOk + ' [' + describeChecks(report) + ']');
            // The needle is `agree=true`, not `agree`: the failure text ends in `agree=false`, and a
            // needle of `agree` would be a substring of it, so a disagreeing pair would pass.
            expect(describeGate(report) + ' checks.page=' + pageOk + ' agree=' + agrees)
                .assertContain('agree=true');
        }, CASE_TIMEOUT_MS);

        /**
         * `overlay`: the page carries rows of the overlay (`.tn-tree-row`). Upstream's own product
         * has no such class, so this is the one check that says the injected overlay is really on
         * screen rather than merely packaged.
         *
         * **This check depends on the app having been through its own first run, and that is the
         * whole of its history on this emulator** (2026-11-24, measured): a freshly installed app
         * opens on the language / "new knowledge base or connect a server" wizard, and a page that
         * is still in the wizard never carries a tree row. Two runs of the same suite tell the
         * difference and both are in the log: with the app at the wizard the host spends its 20 s
         * gate and publishes `overlay=false` (02:51, 02:58, 03:03, 03:05); with the app set up once
         * and the HAPs left installed, the same suite publishes `overlay=true` (03:10, 03:11).
         * `hvigorw ... onDeviceTest` uninstalls before installing, and that is what put the app back
         * in the wizard every time - see `ensureAppStarted` for the run that avoids it.
         */
        it('overlay-1-the-overlay-rows-are-in-the-page', 0, async () => {
            await assertCheck('overlay');
        }, CASE_TIMEOUT_MS);

        /**
         * `safearea`: the four `--safe-area-inset-*` variables are on `documentElement`. `0px`
         * passes - the point is that `Insets.apply()` ran, not that the emulator has a notch.
         */
        it('safearea-1-the-inset-variables-are-set', 0, async () => {
            await assertCheck('safearea');
        }, CASE_TIMEOUT_MS);
    });
}
