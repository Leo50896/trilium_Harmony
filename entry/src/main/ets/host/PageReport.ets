import { webview } from '@kit.ArkWeb';
import { common, bundleManager } from '@kit.AbilityKit';
import { BusinessError } from '@kit.BasicServicesKit';
import { fileIo } from '@kit.CoreFileKit';
import { util, process } from '@kit.ArkTS';

import {
    buildMeasureScript,
    checkRowFor,
    CheckRow,
    GATE_BUDGET_MS,
    GateFacts,
    gateFactsOf,
    MeasureReport,
    PageFacts,
    pageOf,
    pageReady,
    parseMeasureAnswer,
    renderGateTimeout,
    renderGateTimeoutDiag,
    renderMeasureLines,
    RunReading,
    SelfChecks,
    selfChecks,
    TokenSpec
} from '../core/page-report';

/**
 * Publishes one page load's measurements (task T-01).
 *
 * Boundary contract: `docs/design/api/host-events.md` - this class IS the publisher of both device
 * sides: the `[MEASURE]` lines in the log (carrier 1) and `<filesDir>/page-report.json` (carrier 2).
 * The lines are the only channel the PC has (measured: `hdc` runs as `uid=2000(shell)` and cannot
 * read the app's private directory); the file is the only channel `ohosTest` has, because it cannot
 * read hilog. Both carry the same `slots` and the same four self checks, and neither is allowed to
 * grow a field the contract does not name.
 *
 * Three things this class is careful about, each of which was a plausible way to be wrong:
 *
 *  - **Order.** `Insets.apply()` writes the four `--safe-area-inset-*` variables through its own
 *    asynchronous `runJavaScript` call, so it can still be in flight when `HostRuntime.onPageEnd`
 *    reaches this class. `tasks.md` T-01 DoD 1 requires the measurement to run after all four are
 *    written, so the readiness gate waits for them - and it waits for `body.mobile` and the tree too,
 *    because at `onPageEnd` the page is not yet the one the user sees. The budget is 20 seconds; a
 *    gate that never opens measures nothing and publishes one `check=page ok=false detail=gate-timeout`
 *    line (`host-events.md` v8, ADR 0008).
 *  - **Two passes, one script.** The same script text is run twice back to back. `run=1` and
 *    `run=2` have to be identical character for character, which is R1's second half; anything else
 *    means the page moved between the passes and the judging side says so.
 *  - **Values are published raw.** No unit conversion, no rounding, no comparison: only the spaces
 *    go (`host-events.md` §Format). Comparing is `compatibility/measure/judge.mjs`'s job, and it is
 *    the only place the normalisation order lives.
 *
 * A failure of the private file does not stop the log lines: the contract asks for the lines and
 * two extra `check=host ok=false detail=report-write` rows instead, and for the file to keep its
 * previous contents. The write therefore goes to a temporary name and is renamed into place, so a
 * half-written file can never be what the device test reads.
 */
export const MEASURE_TOKENS_RAWFILE: string = 'standalone/spec/tokens.json';
export const PAGE_REPORT_FILE: string = 'page-report.json';

/**
 * The one page global the page-side phase recorder publishes
 * (`compatibility/overlay/standalone/95-page-phases.js`), and the version of the answer it hands
 * back. Two spellings of one handle is a measurement that silently reports nothing, so the name is
 * written once here and once there, and `qa/T-01/page-phases-page-side.test.mjs` pins the two.
 */
const PAGE_PHASES_GLOBAL: string = '__tnPagePhases';
const PAGE_PHASES_VERSION: number = 1;

/** How many times a pass is re-run while the page is not ready to be measured. */
const GATE_PROBE_MS: number = 500;

/** The token table as `compatibility/spec/tokens.json` holds it. */
interface TokenTable {
    schema: number;
    unit: string;
    tokens: TokenSpec[];
}

/** The `[MEASURE]` lines and the file carry the same facts; this is one slot in the file. */
interface ReportSlot {
    value?: string;
    unit?: string;
    state?: string;
    reason?: string;
    hits?: number;
}

/** One pass in the file. */
interface ReportRun {
    run: number;
    slots: Record<string, ReportSlot>;
}

/** The four self checks in the file. */
interface ReportChecks {
    host: boolean;
    page: boolean;
    overlay: boolean;
    safearea: boolean;
}

/** The gate in the file: five keys, `ok` first (host-events.md v8 §Format, carrier 2). */
interface ReportGate {
    ok: boolean;
    safeAreaReady: boolean;
    bodyMobile: boolean;
    overlayRows: number;
    waitedMs: number;
}

/** What one open-gate attempt came back with. */
interface GateWait {
    opened: boolean;
    /** A newer page load took over, so this one publishes nothing at all. */
    superseded: boolean;
    facts: GateFacts;
    reading: RunReading | null;
}

/** What the bundle is, so a reader of the file knows which build produced it. */
interface ReportBuild {
    versionName: string;
    bundleName: string;
    pid: number;
}

/** `<filesDir>/page-report.json`, exactly the keys `host-events.md` §Format, carrier 2 lists. */
interface PageReportDocument {
    schema: number;
    launch: number;
    at: string;
    page: string;
    gate: ReportGate;
    runs: ReportRun[];
    checks: ReportChecks;
    build: ReportBuild;
}

/** The answer `95-page-phases.js` hands back: the format version and the finished lines. */
interface PhaseAnswer {
    v?: number;
    page?: string;
    lines?: string[];
}

/**
 * The script that asks the page for its phase table.
 *
 * It asks one question and answers nothing itself: `report(page)` returns the finished
 * `[MEASURE-PHASE]` lines as a JSON document, built by the overlay from the moments it recorded. The
 * page argument is the same `pageOf(url)` the `[MEASURE]` lines of this load carry, so the two
 * families of line name one page the same way.
 */
function buildPhaseScript(page: string): string {
    return '(function () {'
        + 'var recorder = window.' + PAGE_PHASES_GLOBAL + ';'
        + 'if (!recorder || typeof recorder.report !== "function") { return ""; }'
        + 'return recorder.report(' + JSON.stringify(page) + ');'
        + '})();';
}

export class PageReport {
    private static shared: PageReport = new PageReport();
    private controller: webview.WebviewController | null = null;
    private context: common.UIAbilityContext | null = null;
    private tokens: TokenSpec[] = [];
    /** Process attach time; the `launch` field of the file, and what the device test compares. */
    private launchMs: number = 0;
    /**
     * How many page loads have asked to be measured. A finished load that is superseded by the next
     * one (the `Web` component reloads once when the service worker takes control) stops at its next
     * checkpoint instead of publishing a set taken from a document that is already gone.
     */
    private generation: number = 0;

    static instance(): PageReport {
        return PageReport.shared;
    }

    attach(controller: webview.WebviewController, context: common.UIAbilityContext): void {
        this.controller = controller;
        this.context = context;
        this.launchMs = Date.now();
        this.loadTokens(context);
    }

    /**
     * Reads the table out of `rawfile/standalone/spec/tokens.json` - the same bytes the page can
     * fetch at `spec/tokens.json` (E-09). `schema` is the gate (`tokens-spec.md` §Rules): a table
     * this build does not understand is not guessed at, it is refused.
     */
    private loadTokens(context: common.UIAbilityContext): void {
        this.tokens = [];
        let text: string = '';
        try {
            const bytes: Uint8Array = context.resourceManager.getRawFileContentSync(MEASURE_TOKENS_RAWFILE);
            const decoder: util.TextDecoder = util.TextDecoder.create('utf-8', { ignoreBOM: true });
            text = decoder.decodeToString(bytes);
        } catch (error) {
            const err = error as BusinessError;
            console.error('[MEASURE-ERROR] stage=read-tokens rawfile=' + MEASURE_TOKENS_RAWFILE +
                ' code=' + err.code + ' msg=' + err.message);
            return;
        }
        try {
            const table: TokenTable = JSON.parse(text) as TokenTable;
            if (table.schema !== 1) {
                console.error('[MEASURE-ERROR] stage=tokens-schema schema=' + table.schema);
                return;
            }
            this.tokens = table.tokens;
            // NOT the `[MEASURE] ` marker: that marker is reserved for the 35-line set one page load
            // publishes, and a reader counting lines must not have to guess which of them are the
            // set. This is a host diagnostic, like `[MEASURE-DIAG]`, and never reaches the evidence.
            console.info('[MEASURE-TOKENS] loaded count=' + this.tokens.length +
                ' rawfile=' + MEASURE_TOKENS_RAWFILE);
        } catch (error) {
            const err = error as BusinessError;
            console.error('[MEASURE-ERROR] stage=parse-tokens code=' + err.code + ' msg=' + err.message);
        }
    }

    /**
     * Measures the finished page twice and publishes it.
     *
     * Called from `HostRuntime.onPageEnd` after `Insets.apply()` and after the sync-origin refresh, so
     * that nothing else in a page load waits behind a measurement - the readiness gate can hold this
     * for seconds. Never throws: a page that cannot be measured leaves a `[MEASURE-ERROR]` line
     * (which no reader mistakes for a reading) and the console shows why.
     */
    async report(pageUrl: string): Promise<void> {
        const mine: number = ++this.generation;
        try {
            if (this.tokens.length === 0) {
                // `check=host` means "attached and usable" (host-events.md v6), so a missing table is
                // not reported there. It is a precondition of measuring at all: one line here, and
                // the PC's E_NO_MARKER plus this line are what a reader needs to see.
                console.error('[MEASURE-ERROR] stage=no-tokens rawfile=' + MEASURE_TOKENS_RAWFILE);
            } else {
                await this.measureAndPublish(pageUrl, mine);
            }
        } catch (error) {
            const err = error as BusinessError;
            console.error('[MEASURE-ERROR] stage=report code=' + err.code + ' msg=' + err.message);
        }
        // The page's own phase moments, sampled once, after the measurement - and after either of the
        // two paths above, because a gate that never opened makes the phase table MORE interesting,
        // not less. A load that a newer one has taken over publishes nothing at all, so one launch
        // leaves one set of phase lines for a parser to read.
        //
        // Its own `try`, rather than the one above: `HostRuntime.onPageEnd` calls `observeAppPage`
        // without `await`, so anything escaping `report()` becomes an unhandled rejection with no line
        // in hilog at all - and a reader would then see "this build records no phases" instead of the
        // failure. Named for what failed (`stage=page-phases`), because "the measurement broke" and
        // "the phase sampling broke" are two different things to go and look at.
        if (this.generation === mine) {
            try {
                await this.publishPagePhases(pageUrl);
            } catch (error) {
                const err = error as BusinessError;
                console.error('[MEASURE-ERROR] stage=page-phases code=' + err.code + ' msg=' + err.message);
            }
        }
    }

    /**
     * Publishes the page's own phase moments.
     *
     * The moments come from `compatibility/overlay/standalone/95-page-phases.js`, which records them
     * against `performance.now()` (origin = the navigation start) and answers the finished lines when
     * asked. This method is the carrier and nothing else: it asks once and logs what came back
     * character for character. Every decision about the shape - which names exist, what an unobserved
     * one says - lives in that file, where `qa/T-01/page-phases-page-side.test.mjs` drives it without
     * a device, exactly as `buildMeasureScript`'s line shapes live in `core/page-report.ts`.
     *
     * Why the sample is taken here and not at `onPageEnd`: the phases bound the stretch between "the
     * page finished loading" and "the tree was usable", so anything sampled before the gate opened
     * would report every phase still ahead of it as absent. The page clock is the page's own; this
     * method adds no time of its own to any of the numbers it logs.
     *
     * `[MEASURE-PHASE]` is deliberately not the `[MEASURE] ` marker: that one is reserved for the
     * 35-line set one load publishes, and a reader counting those lines must not have to guess which
     * of them are the set. It is also not `[MEASURE-DIAG]`, which is a human clue and never evidence.
     */
    private async publishPagePhases(pageUrl: string): Promise<void> {
        const controller: webview.WebviewController | null = this.controller;
        if (controller === null) {
            return;
        }
        const page: string = pageOf(pageUrl);
        let answer: string = '';
        try {
            answer = await PageReport.answerOf(controller, buildPhaseScript(page));
        } catch (error) {
            const err = error as BusinessError;
            console.error('[MEASURE-ERROR] stage=page-phases code=' + err.code + ' msg=' + err.message);
            return;
        }
        const lines: string[] = PageReport.phaseLinesOf(answer);
        if (lines.length === 0) {
            // Silence here would look exactly like a page that has no phases: one names the failure,
            // and it is a `[MEASURE-ERROR]`, which no reader mistakes for a reading.
            console.error('[MEASURE-ERROR] stage=page-phases reason=no-answer page=' + page);
            return;
        }
        for (const line of lines) {
            console.info(line);
        }
    }

    /** The lines of one phase answer, or an empty list when it is not an answer this host knows. */
    private static phaseLinesOf(answer: string): string[] {
        const text: string = answer === undefined || answer === null ? '' : answer.trim();
        if (text.length === 0) {
            return [];
        }
        try {
            const parsed: PhaseAnswer = JSON.parse(text) as PhaseAnswer;
            if (parsed.v !== PAGE_PHASES_VERSION) {
                console.error('[MEASURE-ERROR] stage=page-phases reason=version v=' + parsed.v);
                return [];
            }
            return parsed.lines === undefined ? [] : parsed.lines;
        } catch (error) {
            return [];
        }
    }

    private async measureAndPublish(pageUrl: string, mine: number): Promise<void> {
        const startedAt: number = Date.now();
        const gate: GateWait = await this.openGate(startedAt, mine);
        if (gate.superseded) {
            return;
        }
        if (!gate.opened) {
            this.publishTimeout(pageUrl, gate);
            return;
        }
        // The gate is open: measure once, two passes back to back, no waiting between them
        // (`host-events.md` v6: "门开之后只量一次（两遍 run=1/run=2 在同一同步脚本里连跑）").
        const first: RunReading | null = await this.measurePass(1);
        if (first === null) {
            return;
        }
        const second: RunReading | null = await this.measurePass(2);
        if (second === null) {
            return;
        }
        const firstFacts: PageFacts = PageReport.factsFor(first);
        const secondFacts: PageFacts = PageReport.factsFor(second);
        const checks: CheckRow[] = [
            checkRowFor(first, selfChecks(firstFacts)),
            checkRowFor(second, selfChecks(secondFacts))
        ];
        const report: MeasureReport = {
            page: pageOf(pageUrl),
            gate: gate.facts,
            runs: [first, second],
            checks: checks,
            elapsedMs: Date.now() - startedAt
        };
        const written: boolean = this.writeReport(report);
        if (!written) {
            for (const row of checks) {
                row.extraFailures.push('report-write');
            }
        }
        for (const line of renderMeasureLines(report)) {
            console.info(line);
        }
    }

    /**
     * Waits for the readiness gate: `safeAreaReady && body.mobile && overlayRows > 0`, within
     * `GATE_BUDGET_MS` of `onPageEnd`.
     *
     * Measured on the emulator, at `onPageEnd` the page is not the one the user sees: `body.mobile`
     * is still missing (upstream adds it once its database is initialised) and the tree renders 6-11
     * seconds later. A set taken then describes a page nobody was looking at - all eleven slots
     * answered `value=` empty on the first real run.
     *
     * Probing uses the same script a pass uses, so "the gate is open" and "the pass would measure
     * something" cannot drift apart. The budget is a failure, not a longer wait: the caller writes
     * one `check=page ok=false detail=gate-timeout` line and measures nothing.
     */
    private async openGate(startedAt: number, mine: number): Promise<GateWait> {
        const controller: webview.WebviewController | null = this.controller;
        const last: GateWait = {
            opened: false,
            superseded: controller === null,
            facts: { ok: false, safeAreaReady: false, bodyMobile: false, overlayRows: 0, waitedMs: 0 },
            reading: null
        };
        if (controller === null) {
            return last;
        }
        const script: string = buildMeasureScript(this.tokens, 1);
        let reading: RunReading | null = null;
        while (Date.now() - startedAt < GATE_BUDGET_MS) {
            if (this.generation !== mine) {
                console.info('[MEASURE-DIAG] superseded stage=gate');
                last.superseded = true;
                return last;
            }
            try {
                const answer: string = await PageReport.answerOf(controller, script);
                reading = parseMeasureAnswer(answer, this.tokens);
            } catch (error) {
                const err = error as BusinessError;
                console.error('[MEASURE-ERROR] stage=gate code=' + err.code + ' msg=' + err.message);
                return last;
            }
            const facts: GateFacts = gateFactsOf(reading, Date.now() - startedAt);
            last.facts = facts;
            last.reading = reading;
            if (pageReady(reading)) {
                last.opened = true;
                console.info('[MEASURE-DIAG] gate open waitedMs=' + facts.waitedMs +
                    ' overlayRows=' + facts.overlayRows);
                return last;
            }
            await PageReport.sleep(GATE_PROBE_MS);
        }
        console.info(renderGateTimeoutDiag(last.facts));
        return last;
    }

    /**
     * What one load publishes when the gate never opened: one line, no slot, and a private file whose
     * `checks.page` and `gate` say why (`host-events.md` v6, `E_GATE_TIMEOUT`).
     */
    private publishTimeout(pageUrl: string, gate: GateWait): void {
        const reading: RunReading | null = gate.reading;
        const facts: PageFacts = {
            attached: this.controller !== null,
            bodyMobile: gate.facts.bodyMobile,
            overlayRows: gate.facts.overlayRows,
            safeAreaVars: reading === null ? [] : reading.safeAreaVars
        };
        const checks: SelfChecks = selfChecks(facts);
        const report: MeasureReport = {
            page: pageOf(pageUrl),
            gate: gate.facts,
            runs: [],
            checks: [{ run: 1, checks: checks, extraFailures: [] }],
            elapsedMs: gate.facts.waitedMs
        };
        this.writeReport(report);
        console.info(renderGateTimeout());
    }

    /** The facts one pass reports about the page, for the four self checks. */
    private static factsFor(reading: RunReading): PageFacts {
        return {
            attached: true,
            bodyMobile: reading.bodyMobile,
            overlayRows: reading.overlayRows,
            safeAreaVars: reading.safeAreaVars
        };
    }

    /**
     * One pass: one synchronous script, no waiting.
     *
     * The gate has already opened, so this does not re-check it - two passes back to back are what
     * R1 compares. Returns `null` when the script could not be read at all, so a half set is never
     * published: a reader takes "the last complete set", and a set of 20 lines is not one.
     */
    private async measurePass(run: number): Promise<RunReading | null> {
        const controller: webview.WebviewController | null = this.controller;
        if (controller === null) {
            return null;
        }
        try {
            const answer: string = await PageReport.answerOf(controller, buildMeasureScript(this.tokens, run));
            return parseMeasureAnswer(answer, this.tokens);
        } catch (error) {
            const err = error as BusinessError;
            console.error('[MEASURE-ERROR] stage=run-' + run + ' code=' + err.code + ' msg=' + err.message);
            return null;
        }
    }

    /** Runs a script in the page and unwraps the bridge's JSON quoting, as `HostRuntime` does. */
    private static async answerOf(controller: webview.WebviewController, script: string): Promise<string> {
        const message = await controller.runJavaScriptExt(script);
        if (message.getType() !== webview.JsMessageType.STRING) {
            throw new Error('measure script answered type=' + message.getType() + ', not a string');
        }
        const raw: string = message.getString();
        if (raw.length >= 2 && raw.startsWith('"') && raw.endsWith('"')) {
            return JSON.parse(raw) as string;
        }
        return raw;
    }

    private static sleep(ms: number): Promise<void> {
        return new Promise<void>((resolve: () => void): void => {
            setTimeout((): void => {
                resolve();
            }, ms);
        });
    }

    /**
     * Writes `<filesDir>/page-report.json`, whole file, through a temporary name.
     *
     * The rename is what makes "a failed write leaves the previous report untouched" true: a reader
     * either sees the whole new file or the whole old one, never half of either.
     */
    private writeReport(report: MeasureReport): boolean {
        const context: common.UIAbilityContext | null = this.context;
        if (context === null) {
            return false;
        }
        const runs: ReportRun[] = [];
        for (const reading of report.runs) {
            runs.push(PageReport.runDocument(reading));
        }
        const document: PageReportDocument = {
            schema: 1,
            launch: this.launchMs,
            at: new Date().toISOString(),
            page: report.page,
            gate: {
                // Five keys in the contract's order; `ok` comes from `gateFactsOf`, which takes it
                // from `gateOpened()` - the same decision `check=page` makes.
                ok: report.gate.ok,
                safeAreaReady: report.gate.safeAreaReady,
                bodyMobile: report.gate.bodyMobile,
                overlayRows: report.gate.overlayRows,
                waitedMs: Math.round(report.gate.waitedMs)
            },
            // Empty on the gate-timeout path: "门没开就不量" means there is no pass to record, and the
            // `gate` and `checks` are what say why.
            runs: runs,
            checks: PageReport.checksOf(report),
            build: PageReport.buildInfo()
        };
        const target: string = context.filesDir + '/' + PAGE_REPORT_FILE;
        const temporary: string = target + '.tmp';
        try {
            const text: string = JSON.stringify(document);
            const file = fileIo.openSync(temporary,
                fileIo.OpenMode.CREATE | fileIo.OpenMode.READ_WRITE | fileIo.OpenMode.TRUNC);
            try {
                fileIo.writeSync(file.fd, text);
            } finally {
                fileIo.closeSync(file);
            }
            fileIo.renameSync(temporary, target);
            return true;
        } catch (error) {
            const err = error as BusinessError;
            console.error('[MEASURE-ERROR] stage=write-report path=' + PAGE_REPORT_FILE +
                ' code=' + err.code + ' msg=' + err.message);
            return false;
        }
    }

    private static runDocument(reading: RunReading): ReportRun {
        const slots: Record<string, ReportSlot> = {};
        for (const slot of reading.slots) {
            slots[slot.name] = { value: slot.value, unit: slot.unit };
        }
        for (const slot of reading.absent) {
            slots[slot.name] = { state: 'absent', reason: slot.reason };
        }
        for (const slot of reading.present) {
            slots[slot.name] = { state: 'present', hits: slot.hits };
        }
        return { run: reading.run, slots: slots };
    }

    /** `checks` is the SECOND pass's result (`host-events.md` §Format, carrier 2). */
    private static checksOf(report: MeasureReport): ReportChecks {
        const row: CheckRow | undefined = report.checks.length > 0
            ? report.checks[report.checks.length - 1]
            : undefined;
        if (row === undefined) {
            // Unreachable: `measureAndPublish` always builds two rows. Reported as all-false rather
            // than guessed at, because a device test reading `true` from a missing pass is the one
            // answer that cannot be discovered afterwards.
            return { host: false, page: false, overlay: false, safearea: false };
        }
        return row.checks;
    }

    private static buildInfo(): ReportBuild {
        try {
            const info = bundleManager.getBundleInfoForSelfSync(
                bundleManager.BundleFlag.GET_BUNDLE_INFO_WITH_APPLICATION);
            return { versionName: info.versionName, bundleName: info.name, pid: process.pid };
        } catch (error) {
            const err = error as BusinessError;
            console.error('[MEASURE-ERROR] stage=bundle-info code=' + err.code + ' msg=' + err.message);
            return { versionName: '', bundleName: '', pid: process.pid };
        }
    }
}
