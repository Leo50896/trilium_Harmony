/**
 * Pure half of the host's measurement outlet (task T-01).
 *
 * Boundary contract: `docs/design/api/host-events.md` (the publisher side of carrier 1, the
 * `[MEASURE]` log lines) and `docs/design/api/tokens-spec.md` (the table this file reads and the
 * `measure` block inside it). Both are frozen; this file renders exactly what they describe.
 *
 * Why it is a separate file: `PageReport.ets` needs `@ohos.*` and cannot be imported by Node, and
 * `qa/T-01/page-report.test.mjs` has to prove the line shapes without a device. Everything that can
 * be decided from strings lives here - the script the page runs, the answer it hands back, the
 * lines that are logged, and the four self checks - so the test can drive all four against a
 * stand-in DOM.
 *
 * No `@ohos.*`, no `enum`, no `namespace`, no constructor parameter properties, and no import from
 * a sibling `core/` file (tasks.md "pure logic file rule"). The last one is not style: ArkTS
 * resolves `./insets` and Node needs `./insets.ts`, so a `core/` file that imports another
 * `core/` file cannot be both compiled and tested. The two things this file would otherwise have
 * imported are therefore restated here, and the test pins each restatement against its original:
 * the four safe-area names against `core/insets.ts`'s `SAFE_AREA_CSS_VARS`, and the loopback
 * origin test against `core/serve-plan.ts`'s `isLoopbackUrl`.
 */

/** The marker every reader filters hilog on. `v` is 1; a change to it is a contract change. */
export const MEASURE_MARKER: string = '[MEASURE]';
export const MEASURE_SCHEMA_VERSION: number = 1;

/**
 * The four safe-area variables `Insets.apply()` writes into `documentElement`, clockwise from the
 * top. The `safearea` self check is "all four are readable and not empty", so this list is what the
 * check counts; `core/insets.ts` is the writer and `qa/T-01` asserts the two lists are identical.
 */
export const SAFE_AREA_VAR_NAMES: string[] = [
    '--safe-area-inset-top',
    '--safe-area-inset-right',
    '--safe-area-inset-bottom',
    '--safe-area-inset-left'
];


/**
 * The class the overlay puts on every tree row, and what the `overlay` self check counts.
 *
 * It is a host constant, not a token: it is the one class name that proves the overlay was
 * injected at all (`host-events.md` §Format, the four-item table). It is the same string
 * `57-mobile-tree.css` and `50-mobile-layout.css` style, and `tokens.json`'s `tree.row-height`
 * selector is built on it.
 */
export const OVERLAY_PROBE_SELECTOR: string = '.tn-tree-row';

/**
 * The class upstream puts on `body` for the phone layout, and the readiness signal the measurement
 * waits for.
 *
 * `setBodyAttributes()` in `apps/client/src/index.ts` adds `glob.device` - `mobile` on this shell -
 * and returns early until `dbInitialized`. Every selector in the table is written `body.mobile …`,
 * so before that class lands there is nothing to measure.
 */
export const MOBILE_BODY_CLASS: string = 'mobile';

/**
 * How the table spells the root element: `safearea.bottom`'s selector is the literal
 * `document.documentElement`, because the variable it measures is written on the root.
 *
 * It is not a CSS selector - no page has an element matching it - so `document.querySelector` on it
 * answers `null` and the slot publishes an empty value. On the emulator that empty value even judged
 * green (the floor is `0px`), which is exactly the sort of quiet wrong answer this constant is here
 * to prevent.
 */
export const ROOT_SELECTOR: string = 'document.documentElement';

/** One token's `measure` block, as `tokens-spec.md` writes it. */
export interface MeasureSpec {
    selector: string;
    property?: string;
    rect?: string;
    via?: string;
    expect?: string;
    tolerancePx?: number;
    reason?: string;
}

/** One token, as `tokens-spec.md` writes it. */
export interface TokenSpec {
    name: string;
    cssVar: string;
    value: string;
    kind: string;
    measure: MeasureSpec;
    note: string;
}

/** A slot that answered with a value: the raw string plus the unit the table decided. */
export interface SlotValue {
    name: string;
    value: string;
    unit: string;
}

/** An `expect: absent` slot that matched nothing. */
export interface AbsentSlot {
    name: string;
    reason: string;
}

/** An `expect: absent` slot that matched something - a guard that has to be answered by a token. */
export interface PresentSlot {
    name: string;
    hits: number;
}

/** One pass over the page. */
export interface RunReading {
    run: number;
    slots: SlotValue[];
    absent: AbsentSlot[];
    present: PresentSlot[];
    probeFailed: boolean;
    overlayRows: number;
    safeAreaVars: string[];
    /**
     * Whether `document.body` carried the mobile class when this pass ran.
     *
     * Not decoration, and not the `page` self check: upstream's `setBodyAttributes()` adds the
     * device class to `body` only once its database is initialised (`apps/client/src/index.ts`),
     * and every selector in the table starts with `body.mobile`. A pass taken at `onPageEnd` on the
     * emulator answered `value=` empty for all eleven slots for exactly this reason - the document
     * had loaded and the app had not booted. The gate below is what turns "measured too early" into
     * "measured again".
     */
    bodyMobile: boolean;
}

/** The four self checks of `host-events.md` §Format. */
export interface SelfChecks {
    host: boolean;
    page: boolean;
    overlay: boolean;
    safearea: boolean;
}

/**
 * How long the host waits for the readiness gate before it calls the load a failure.
 *
 * `host-events.md` v6 §量测的就绪门 fixes it at 20 seconds, counted from `onPageEnd`: the measured
 * wait on the emulator is 6-11 s (the tree), and 20 s leaves about a twofold margin while staying
 * under the PC command's own wait. A gate that never opens is a **failure**, not "measure anyway":
 * a set taken then describes the desktop layout of a page whose tree has not rendered.
 */
export const GATE_BUDGET_MS: number = 20000;

/**
 * The three conditions of the readiness gate.
 *
 * `host-events.md` v6: `safeAreaReady && body.mobile && overlayRows > 0`. Each condition is
 * observable on its own and each can fail for its own reason, which is the whole point of a gate
 * rather than a sleep (`ADR 0008`).
 */
export interface GateConditions {
    safeAreaReady: boolean;
    bodyMobile: boolean;
    overlayRows: number;
}

/**
 * The gate as the private report records it: whether it opened, the three conditions, and how long
 * they took.
 *
 * `host-events.md` v8 §Format (carrier 2) pins the five keys in this order:
 * `{ ok, safeAreaReady, bodyMobile, overlayRows, waitedMs }`. `ok` is not a second opinion about the
 * gate - it is `gateOpened()` of the other three, and `buildGateFacts` is the only place that builds
 * the object, so it cannot drift from `check=page` or from the wait loop.
 *
 * This object lives in `<filesDir>/page-report.json` only. It is **not** in the evidence (carrier 3
 * has no `gate` key): the PC cannot read the private file, so `judge`/`T-10` must not require it.
 */
export interface GateFacts {
    ok: boolean;
    safeAreaReady: boolean;
    bodyMobile: boolean;
    overlayRows: number;
    waitedMs: number;
}

/**
 * Whether the readiness gate is open.
 *
 * One implementation for every caller - the host's wait loop, the four self checks and `gate.ok` -
 * because `check=page`, `gate.ok` and the gate itself must never disagree: the whole defect this
 * replaced was a `page` check that proved something else.
 */
export function gateOpened(conditions: GateConditions): boolean {
    return conditions.safeAreaReady === true && conditions.bodyMobile === true &&
        Number(conditions.overlayRows) > 0;
}

/**
 * The `gate` object for one load, built from the reading that closed (or timed out of) the wait.
 *
 * `waitedMs` is how long the gate took, counted from `onPageEnd`.
 */
export function gateFactsOf(reading: RunReading, waitedMs: number): GateFacts {
    const safeAreaReadyValue: boolean = safeAreaReady(reading.safeAreaVars);
    const overlayRows: number = Number(reading.overlayRows);
    return {
        ok: gateOpened({
            safeAreaReady: safeAreaReadyValue,
            bodyMobile: reading.bodyMobile,
            overlayRows: overlayRows
        }),
        safeAreaReady: safeAreaReadyValue,
        bodyMobile: reading.bodyMobile === true,
        overlayRows: overlayRows,
        waitedMs: Math.round(waitedMs)
    };
}

/**
 * The line one load publishes when the gate never opened, and nothing else.
 *
 * `host-events.md` v8: "20 秒内门没开就**不量**" - so no `slot=` line and no `summary`, only this.
 * One line is also what makes `E_GATE_TIMEOUT` findable: a reader sees the cause instead of thirteen
 * slots with no line.
 */
export function renderGateTimeout(): string {
    return MEASURE_MARKER + ' v=' + MEASURE_SCHEMA_VERSION + ' run=1 check=page ok=false detail=gate-timeout';
}

/**
 * The diagnostic line that says *which* of the three conditions held when the gate timed out.
 *
 * `host-events.md` v8 §Format pins this shape, because the `[MEASURE]` line above can only carry a
 * slug (`detail` is `^[a-z0-9-]+$`, no spaces). It is deliberately **not** a `[MEASURE]` line: it is
 * a clue for a human and for `E_GATE_TIMEOUT`, and it never enters the evidence.
 */
export function renderGateTimeoutDiag(facts: GateFacts): string {
    return '[MEASURE-DIAG] gate timeout safeAreaReady=' + (facts.safeAreaReady ? 'true' : 'false') +
        ' bodyMobile=' + (facts.bodyMobile ? 'true' : 'false') +
        ' overlayRows=' + Math.round(facts.overlayRows) +
        ' waitedMs=' + Math.round(facts.waitedMs);
}

/**
 * What the host knows about the page outside the measurement, per pass.
 *
 * `attached` is "HostRuntime attached and the controller is usable" (`check=host`); `page` is the
 * readiness gate, computed from the other three fields - not from the page's URL.
 */
export interface PageFacts {
    attached: boolean;
    bodyMobile: boolean;
    overlayRows: number;
    safeAreaVars: string[];
}

/** One pass's four checks, plus the extra failure lines the contract allows. */
export interface CheckRow {
    run: number;
    checks: SelfChecks;
    extraFailures: string[];
}

/** One finished page load: what `renderMeasureLines` turns into the 35 lines. */
export interface MeasureReport {
    page: string;
    gate: GateFacts;
    runs: RunReading[];
    checks: CheckRow[];
    elapsedMs: number;
}

/**
 * The wire unit of a token kind: `length` is measured in CSS px, `color` in `rgb(...)`.
 *
 * The two-level vocabulary is the contract's own (`host-events.md` §Format): `kind` is the table's
 * classification, `unit` is what the line carries. There is no `ratio`.
 */
export function unitFor(kind: string): string {
    if (kind === 'length') {
        return 'css-px';
    }
    if (kind === 'color') {
        return 'rgb';
    }
    throw new Error('unknown token kind: ' + kind);
}

/**
 * The `page=` value: origin plus path, and nothing after the `?`.
 *
 * `ENTRY_PATH` carries `?mobile`, and the contract's sample line has no query in it, so the query
 * is dropped here rather than at each call site. A fragment goes too: it is not part of the page
 * either.
 */
export function pageOf(url: string): string {
    const text: string = url === undefined || url === null ? '' : url;
    const schemeAt: number = text.indexOf('://');
    if (schemeAt < 0) {
        return withoutQuery(text);
    }
    const rest: string = text.substring(schemeAt + 3);
    const slashAt: number = rest.indexOf('/');
    if (slashAt < 0) {
        return text.substring(0, schemeAt + 3) + withoutQuery(rest);
    }
    return text.substring(0, schemeAt + 3) + withoutQuery(rest.substring(0, slashAt)) +
        withoutQuery(rest.substring(slashAt));
}

/** Everything before the first `?` or `#`. */
function withoutQuery(text: string): string {
    let cut: number = text.length;
    const queryAt: number = text.indexOf('?');
    if (queryAt >= 0 && queryAt < cut) {
        cut = queryAt;
    }
    const fragmentAt: number = text.indexOf('#');
    if (fragmentAt >= 0 && fragmentAt < cut) {
        cut = fragmentAt;
    }
    return text.substring(0, cut);
}

/** A JavaScript string literal, so a selector or a property name can never break out of the script. */
function literal(text: string): string {
    return JSON.stringify(text);
}

/** The measure blocks the page needs, one per token, with the unit already resolved. */
interface ScriptEntry {
    name: string;
    selector: string;
    property: string;
    rect: string;
    via: string;
    expect: string;
    reason: string;
    unit: string;
}

function scriptEntries(tokens: TokenSpec[]): ScriptEntry[] {
    const entries: ScriptEntry[] = [];
    for (const token of tokens) {
        const measure: MeasureSpec = token.measure;
        entries.push({
            name: token.name,
            selector: measure.selector,
            property: measure.property === undefined ? '' : measure.property,
            rect: measure.rect === undefined ? '' : measure.rect,
            via: measure.via === undefined ? '' : measure.via,
            expect: measure.expect === undefined ? 'equals' : measure.expect,
            reason: measure.reason === undefined ? '' : measure.reason,
            unit: unitFor(token.kind)
        });
    }
    return entries;
}

/**
 * The one synchronous script one pass runs inside the page.
 *
 * Everything it needs is inlined: the summary of every token's `measure` block, the run number, and
 * the four safe-area variable names. It answers ONE string (a JSON document) because the bridge
 * hands a string back and a second parse is cheaper to trust than a second call.
 *
 * Why one script and not one per slot: the contract asks for two passes "in the same synchronous
 * script", and a measurement that awaits between slots could straddle a relayout. The caller runs
 * this same script text twice, back to back, which is what makes `run=1` and `run=2` comparable
 * character for character.
 *
 * The colour probe is the `via` half of `tokens-spec.md`: a `var(--x)` is resolved by writing it
 * onto a probe element attached to `document.body` and reading the computed `color` back, then the
 * probe is removed. A probe that disagrees with the element's own property is reported as
 * `probeFailed`, and the measured value is still published as it is - the judging side decides,
 * never the publisher.
 */
export function buildMeasureScript(tokens: TokenSpec[], run: number): string {
    const entries: ScriptEntry[] = scriptEntries(tokens);
    const safeAreaNames: string[] = SAFE_AREA_VAR_NAMES;
    return '(function () {'
        + 'var entries = ' + JSON.stringify(entries) + ';'
        + 'var out = {run: ' + Math.round(run) + ', slots: [], absent: [], present: [],'
        + ' probeFailed: false, overlayRows: 0, safeAreaVars: []};'
        + 'function clean(text) { return String(text === undefined || text === null ? "" : text)'
        + '    .replace(/\\s+/g, ""); }'
        + 'function elementFor(selector) {'
        + '  if (selector === ' + literal(ROOT_SELECTOR) + ') { return document.documentElement; }'
        + '  return document.querySelector(selector);'
        + '}'
        + 'var probe = null;'
        + 'function probeColour(via) {'
        + '  if (probe === null) {'
        + '    probe = document.createElement("span");'
        + '    probe.style.position = "absolute";'
        + '    probe.style.opacity = "0";'
        + '    var host = document.body ? document.body : document.documentElement;'
        + '    if (host && host.appendChild) { host.appendChild(probe); }'
        + '  }'
        + '  probe.style.color = "";'
        + '  probe.style.color = "var(" + via + ")";'
        + '  return clean(getComputedStyle(probe).color);'
        + '}'
        + 'for (var i = 0; i < entries.length; i++) {'
        + '  var entry = entries[i];'
        + '  if (entry.expect === "absent") {'
        + '    var matches = document.querySelectorAll(entry.selector);'
        + '    var hits = matches ? matches.length : 0;'
        + '    if (hits > 0) { out.present.push({name: entry.name, hits: hits}); }'
        + '    else { out.absent.push({name: entry.name, reason: entry.reason}); }'
        + '    continue;'
        + '  }'
        + '  var element = elementFor(entry.selector);'
        + '  var value = "";'
        + '  if (element) {'
        + '    if (entry.rect !== "") {'
        + '      var box = element.getBoundingClientRect();'
        + '      value = box ? String(box[entry.rect]) : "";'
        + '    } else {'
        + '      value = getComputedStyle(element).getPropertyValue(entry.property);'
        + '    }'
        + '    if (entry.via !== "") {'
        + '      var resolved = probeColour(entry.via);'
        + '      if (resolved !== clean(value)) { out.probeFailed = true; }'
        + '    }'
        + '  }'
        + '  out.slots.push({name: entry.name, value: clean(value), unit: entry.unit});'
        + '}'
        + 'var rows = document.querySelectorAll(' + literal(OVERLAY_PROBE_SELECTOR) + ');'
        + 'out.overlayRows = rows ? rows.length : 0;'
        + 'out.bodyMobile = !!(document.body && document.body.classList'
        + '    && document.body.classList.contains(' + literal(MOBILE_BODY_CLASS) + '));'
        + 'var names = ' + JSON.stringify(safeAreaNames) + ';'
        + 'var root = getComputedStyle(document.documentElement);'
        + 'for (var j = 0; j < names.length; j++) {'
        + '  out.safeAreaVars.push(String(root.getPropertyValue(names[j]) === undefined'
        + '      ? "" : root.getPropertyValue(names[j])).trim());'
        + '}'
        + 'if (probe !== null && probe.parentNode) { probe.parentNode.removeChild(probe); }'
        + 'return JSON.stringify(out);'
        + '})();';
}

/** One entry of the answer, as the page wrote it. */
interface AnswerSlot {
    name?: string;
    value?: string;
    unit?: string;
}

interface AnswerAbsent {
    name?: string;
    reason?: string;
}

interface AnswerPresent {
    name?: string;
    hits?: number;
}

interface AnswerDocument {
    run?: number;
    slots?: AnswerSlot[];
    absent?: AnswerAbsent[];
    present?: AnswerPresent[];
    probeFailed?: boolean;
    overlayRows?: number;
    safeAreaVars?: string[];
    bodyMobile?: boolean;
}

/**
 * Turns the page's answer into one pass's reading, completed against the table.
 *
 * Two things are decided here rather than trusted from the page:
 *  - the `unit` comes from the token's `kind` (`tokens-spec.md`: `kind` decides the wire unit), so a
 *    page that answers the wrong unit cannot make a length look like a colour;
 *  - every token gets an answer. A value slot the page could not read is published with an empty
 *    `value=`, which the judge reddens; dropping the line instead would make the 35-line shape
 *    depend on what the page managed to answer, and a reader counting lines would see a short set
 *    and not know why.
 *
 * The answer arrives JSON-quoted when it comes back through ArkWeb's bridge (`"{\"run\":1...}"`),
 * so a quoted string is unwrapped before the parse.
 */
export function parseMeasureAnswer(raw: string, tokens: TokenSpec[]): RunReading {
    const text: string = raw === undefined || raw === null ? '' : raw.trim();
    let body: string = text;
    if (text.length > 1 && text.startsWith('"') && text.endsWith('"')) {
        try {
            body = JSON.parse(text) as string;
        } catch (error) {
            body = text;
        }
    }
    let answer: AnswerDocument = {};
    try {
        answer = JSON.parse(body) as AnswerDocument;
    } catch (error) {
        answer = {};
    }

    const readings: Map<string, SlotValue> = new Map<string, SlotValue>();
    for (const slot of answer.slots === undefined ? [] : answer.slots) {
        const name: string = slot.name === undefined ? '' : slot.name;
        if (name === '') {
            continue;
        }
        readings.set(name, { name: name, value: stripSpaces(slot.value === undefined ? '' : slot.value),
            unit: '' });
    }
    const absentNames: Map<string, string> = new Map<string, string>();
    for (const slot of answer.absent === undefined ? [] : answer.absent) {
        const name: string = slot.name === undefined ? '' : slot.name;
        if (name !== '') {
            absentNames.set(name, slot.reason === undefined ? '' : slot.reason);
        }
    }
    const presentNames: Map<string, number> = new Map<string, number>();
    for (const slot of answer.present === undefined ? [] : answer.present) {
        const name: string = slot.name === undefined ? '' : slot.name;
        if (name !== '') {
            const hits: number = Number(slot.hits);
            presentNames.set(name, Number.isFinite(hits) ? hits : 0);
        }
    }

    const slots: SlotValue[] = [];
    const absent: AbsentSlot[] = [];
    const present: PresentSlot[] = [];
    for (const token of tokens) {
        const unit: string = unitFor(token.kind);
        const expect: string = token.measure.expect === undefined ? 'equals' : token.measure.expect;
        if (expect === 'absent') {
            const hits: number | undefined = presentNames.get(token.name);
            if (hits !== undefined) {
                present.push({ name: token.name, hits: hits });
                continue;
            }
            // No fallback to the table's own `reason`: a page that answered nothing measured nothing,
            // and answering for it would turn "the script threw" into two green guards. An empty
            // reason is what the judging side reddens as `E_ABSENT_GUARD`.
            const reason: string | undefined = absentNames.get(token.name);
            absent.push({ name: token.name, reason: reason === undefined ? '' : reason });
            continue;
        }
        const reading: SlotValue | undefined = readings.get(token.name);
        slots.push({ name: token.name, value: reading === undefined ? '' : reading.value, unit: unit });
    }

    return {
        run: answer.run === undefined ? 0 : Number(answer.run),
        slots: slots,
        absent: absent,
        present: present,
        probeFailed: answer.probeFailed === true,
        overlayRows: answer.overlayRows === undefined ? 0 : Number(answer.overlayRows),
        safeAreaVars: answer.safeAreaVars === undefined ? [] : answer.safeAreaVars,
        bodyMobile: answer.bodyMobile === true
    };
}

/** The one processing the contract allows on a measured value: the spaces go. */
function stripSpaces(value: string): string {
    return String(value === undefined || value === null ? '' : value).replace(/\s+/g, '');
}

/**
 * Whether the four safe-area variables are all readable and non-empty.
 *
 * `0px` passes - a written zero is a written value. An empty string is what "`Insets.apply()` has
 * not run yet" looks like (`host-events.md` §Format, the `safearea` row), so it does not.
 */
export function safeAreaReady(values: string[]): boolean {
    if (values === undefined || values === null) {
        return false;
    }
    const names: string[] = SAFE_AREA_VAR_NAMES;
    if (values.length !== names.length) {
        return false;
    }
    for (const value of values) {
        if (String(value === undefined || value === null ? '' : value).trim() === '') {
            return false;
        }
    }
    return true;
}

/**
 * The four self checks, computed from what the host and the page reported.
 *
 * The two that were once wrong, and are now the contract's words (`host-events.md` v6 §Format):
 *  - `host` is "HostRuntime attached and the controller is usable" - nothing about the token table.
 *    A host that cannot read its table is a different failure, reported by `[MEASURE-ERROR]`, and
 *    saying "the app never started" would be a lie about it;
 *  - `page` is the **readiness gate** (`gateOpened`), not "this URL is the loopback page". The old
 *    meaning answered `true` for a page that had not rendered its tree yet - the check proved
 *    something other than its name, which is exactly what T-09 caught on the device.
 */
export function selfChecks(facts: PageFacts): SelfChecks {
    return {
        host: facts.attached === true,
        page: gateOpened({
            safeAreaReady: safeAreaReady(facts.safeAreaVars),
            bodyMobile: facts.bodyMobile,
            overlayRows: facts.overlayRows
        }),
        overlay: Number(facts.overlayRows) > 0,
        safearea: safeAreaReady(facts.safeAreaVars)
    };
}

/**
 * Whether this reading describes a page worth publishing: the same gate, read off a pass.
 *
 * Kept as one function with `selfChecks`'s `page` item on purpose (`gateOpened` is the shared body),
 * because the defect this replaced was two answers to one question. A reading that fails it is not
 * published at all - the host writes `renderGateTimeout()` and measures nothing.
 */
export function pageReady(reading: RunReading): boolean {
    return gateOpened({
        safeAreaReady: safeAreaReady(reading.safeAreaVars),
        bodyMobile: reading.bodyMobile,
        overlayRows: reading.overlayRows
    });
}

/**
 * One pass's check row: the four items, plus the extra failure lines the contract allows.
 *
 * The only two extras `host-events.md` names are `color-probe` (`tokens-spec.md`: the `via` probe
 * and the element disagreed) and `report-write` (the private file could not be written, and the log
 * lines are still written). A probe failure belongs to the pass that measured it, so it is decided
 * here rather than at the call site.
 */
export function checkRowFor(reading: RunReading, checks: SelfChecks): CheckRow {
    const extraFailures: string[] = [];
    if (reading.probeFailed === true) {
        extraFailures.push('color-probe');
    }
    return { run: reading.run, checks: checks, extraFailures: extraFailures };
}

/**
 * The `detail` slug of each check, for a passing and for a failing answer.
 *
 * `host-events.md` v6 pins `gate-timeout` as the failing `page` slug (`E_GATE_TIMEOUT` is found by
 * it); the others are short labels a reader must not match on (`report-write`, `color-probe` and
 * `gate-timeout` are the three the contract names).
 */
const CHECK_DETAILS: string[][] = [
    ['host', 'attach', 'no-controller'],
    ['page', 'gate-open', 'gate-timeout'],
    ['overlay', 'tree-rows', 'no-tree-rows'],
    ['safearea', 'insets', 'safearea-missing']
];

function checkValue(checks: SelfChecks, item: string): boolean {
    if (item === 'host') {
        return checks.host;
    }
    if (item === 'page') {
        return checks.page;
    }
    if (item === 'overlay') {
        return checks.overlay;
    }
    return checks.safearea;
}

/**
 * One finished load as the lines that reach hilog: 13 slots and 4 checks per pass, then one summary.
 *
 * The order inside a pass is the table's order, so a reader comparing two passes reads the same
 * sequence, and a pass is finished before the next one starts - which is what `tasks.md` T-01 DoD 1
 * describes ("each pass writes its own lines; the summary comes after both") and what lets someone
 * reading hilog tell one pass from the other without a parser.
 *
 * The summary is written once, carries `run=2`, and counts ONE pass (`host-events.md` §Format): it
 * is a statement about the load, not a total over the two passes. Its `slots=<ok>/<total>` counts
 * what the publisher could answer - a slot with an empty value is still an answered slot, because
 * judging a value is the PC's job and not the host's.
 */
export function renderMeasureLines(report: MeasureReport): string[] {
    const lines: string[] = [];
    const page: string = report.page;
    const rows: Map<number, CheckRow> = new Map<number, CheckRow>();
    for (const row of report.checks) {
        rows.set(row.run, row);
    }
    for (const reading of report.runs) {
        const run: number = reading.run;
        const head: string = MEASURE_MARKER + ' v=' + MEASURE_SCHEMA_VERSION + ' run=' + run +
            ' page=' + page + ' ';
        for (const slot of reading.slots) {
            lines.push(head + 'slot=' + slot.name + ' value=' + slot.value + ' unit=' + slot.unit);
        }
        for (const slot of reading.absent) {
            lines.push(head + 'slot=' + slot.name + ' state=absent reason=' + slot.reason);
        }
        for (const slot of reading.present) {
            lines.push(head + 'slot=' + slot.name + ' state=present hits=' + slot.hits);
        }
        const row: CheckRow | undefined = rows.get(run);
        if (row === undefined) {
            continue;
        }
        const prefix: string = MEASURE_MARKER + ' v=' + MEASURE_SCHEMA_VERSION + ' run=' + run + ' ';
        for (const detail of CHECK_DETAILS) {
            const ok: boolean = checkValue(row.checks, detail[0]);
            lines.push(prefix + 'check=' + detail[0] + ' ok=' + (ok ? 'true' : 'false') +
                ' detail=' + (ok ? detail[1] : detail[2]));
        }
        for (const extra of row.extraFailures) {
            lines.push(prefix + 'check=host ok=false detail=' + extra);
        }
    }
    const last: RunReading | undefined = report.runs.length < 1
        ? undefined
        : report.runs[report.runs.length - 1];
    const answered: number = last === undefined ? 0 : last.slots.length + last.absent.length;
    const total: number = last === undefined
        ? 0
        : last.slots.length + last.absent.length + last.present.length;
    const absent: number = last === undefined ? 0 : last.absent.length;
    const presented: number = last === undefined ? 0 : last.present.length;
    lines.push(MEASURE_MARKER + ' v=' + MEASURE_SCHEMA_VERSION + ' run=2 page=' + page +
        ' summary slots=' + answered + '/' + total + ' absent=' + absent +
        ' paged=' + presented + ' ms=' + Math.round(report.elapsedMs));
    return lines;
}
