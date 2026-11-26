// Contract test, T-01 - the publisher side of `docs/design/api/host-events.md` (carrier 1,
// the `[MEASURE]` log lines) and the data side of `docs/design/api/tokens-spec.md`
// (`compatibility/spec/tokens.json`).
//
// The contract names this file as the publisher-side test: the rendered lines must equal the sample
// line character for character, a missing value renders `state=absent reason=…`, a guard that
// matched renders `state=present hits=…`, and two passes that disagree are a failure. No device.
// So every assertion here is about the *text that reaches hilog* and about the token table that
// text is built from. Nothing here touches a device, starts a build, or connects anywhere: the
// whole suite is `qa/run-all.ps1` material (qa/gaps.md G6).
//
// Two things are load-bearing and were read straight out of the contract rather than invented:
//
//  - One finished page load writes ONE set of 35 lines: 13 slot lines x 2 passes + 4 self-check
//    lines x 2 passes + 1 summary (`host-events.md` §Delivery: one load, one set of 35).
//  - A `value=` never contains a space (`host-events.md` §Format), and an `expect: absent` slot
//    that matches something writes `state=present hits=<n>` and never `selector=` - printing
//    `absent` is not a green (PRD v4 C-1).
//
// The measured DOM is faked on purpose. `buildMeasureScript()` returns the exact JavaScript the
// host hands to `controller.runJavaScriptExt`, so running that script against a two-penny stand-in
// for `document`/`getComputedStyle` is what proves the two halves of the publisher agree: the
// script's answer, `parseMeasureAnswer`, and `renderMeasureLines` must produce the sample line of
// the contract character for character.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
    GATE_BUDGET_MS,
    MEASURE_MARKER,
    MEASURE_SCHEMA_VERSION,
    SAFE_AREA_VAR_NAMES,
    buildMeasureScript,
    checkRowFor,
    gateFactsOf,
    gateOpened,
    pageOf,
    pageReady,
    parseMeasureAnswer,
    renderGateTimeout,
    renderGateTimeoutDiag,
    renderMeasureLines,
    safeAreaReady,
    selfChecks,
    unitFor
} from '../../entry/src/main/ets/core/page-report.ts';
import { SAFE_AREA_CSS_VARS } from '../../entry/src/main/ets/core/insets.ts';
import { filterEvidenceLines, judge, parseLines } from '../../compatibility/measure/judge.mjs';
import {
    buildEvidence,
    bundleNameOf,
    checkoutProblemOf,
    dumpErrorOf,
    evidenceTimestamp,
    gateTimeoutOf,
    readManifestFacts
} from '../../compatibility/measure/measure-device.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, '..', '..');
const tokensPath = resolve(repoRoot, 'compatibility', 'spec', 'tokens.json');
const table = JSON.parse(readFileSync(tokensPath, 'utf8'));
const tokens = table.tokens;

const PAGE = 'http://127.0.0.1:19281/index.html';

// ---------------------------------------------------------------------------
// the token table (`tokens-spec.md` §Format and the v1 table)
// ---------------------------------------------------------------------------

test('tokens.json: schema 1, css-px default, 13 tokens, in the order the spec lists them', () => {
    assert.equal(table.schema, 1, 'the reader gates on schema 1 (tokens-spec.md §Rules)');
    assert.equal(table.unit, 'css-px', 'the top-level unit is the literal default, never derived');
    assert.equal(tokens.length, 13, '11 slots with a value + 2 expect: absent guards');
    assert.deepEqual(tokens.map((token) => token.name), [
        'tree.row-height',
        'tree.toggle-size',
        'tree.indent-step',
        'bottombar.pane-size',
        'bottombar.button-margin',
        'bottombar.offset',
        'bottombar.height',
        'color.text',
        'color.background',
        'color.border',
        'safearea.bottom',
        'home.segment-row',
        'home.count-band'
    ]);
});

test('tokens.json: every token carries the seven fields the writer must supply', () => {
    for (const token of tokens) {
        assert.match(token.name, /^[a-z0-9-]+(\.[a-z0-9-]+)+$/, token.name + ': dotted lowercase');
        assert.equal(token.cssVar,
            '--tn-' + token.name.replaceAll('.', '-') +
                (token.measure.expect === 'at-least' ? '-floor' : ''),
            token.name + ': cssVar derives from name, and the floors carry the -floor suffix');
        assert.ok(typeof token.value === 'string' && token.value.length > 0, token.name + ': value');
        assert.ok(token.kind === 'length' || token.kind === 'color', token.name + ': kind is length or color');
        assert.ok(typeof token.note === 'string' && token.note.length > 0, token.name + ': note is required');
        assert.ok(token.measure !== undefined && token.measure !== null, token.name + ': measure is required');
        assert.match(token.measure.selector, /^\S+( \S+)*$/, token.name + ': selector');
    }
});

test('tokens.json: the -floor suffix is a rule on expect, not a list of names', () => {
    const atLeast = tokens.filter((token) => token.measure.expect === 'at-least');
    const others = tokens.filter((token) => token.measure.expect !== 'at-least');
    assert.equal(atLeast.length, 3, 'the three floors: offset, height, safearea bottom');
    for (const token of atLeast) {
        assert.ok(token.cssVar.endsWith('-floor'), token.name + ': an at-least token ends in -floor');
    }
    for (const token of others) {
        assert.ok(!token.cssVar.endsWith('-floor'), token.name + ': only at-least tokens end in -floor');
    }
});

test('tokens.json: the two absent guards carry reason not-at-v0-1-0 and nothing else does', () => {
    const absent = tokens.filter((token) => token.measure.expect === 'absent');
    assert.deepEqual(absent.map((token) => token.name), ['home.segment-row', 'home.count-band']);
    for (const token of absent) {
        assert.equal(token.measure.reason, 'not-at-v0-1-0', token.name + ': the reason the line carries');
        assert.equal(token.measure.rect, 'height', token.name + ': absent guards measure a rect');
        assert.match(token.measure.reason, /^[a-z0-9-]+$/, token.name + ': reason is a short slug');
    }
    for (const token of tokens) {
        if (token.measure.expect !== 'absent') {
            assert.equal(token.measure.reason, undefined, token.name + ': reason exists only for absent');
        }
    }
});

test('tokens.json: a colour token is a CSS colour and measures through a via probe', () => {
    const colours = tokens.filter((token) => token.kind === 'color');
    assert.deepEqual(colours.map((token) => token.name), ['color.text', 'color.background', 'color.border']);
    for (const token of colours) {
        assert.match(token.value, /^#[0-9a-f]{6}$/, token.name + ': #rrggbb is the accepted colour form');
        assert.match(token.measure.via, /^--[a-z0-9-]+$/, token.name + ': a via token names a custom property');
        assert.ok(typeof token.measure.property === 'string', token.name + ': via comes with a property');
    }
});

// ---------------------------------------------------------------------------
// the line shapes: `host-events.md` §Format
// ---------------------------------------------------------------------------

test('MEASURE_MARKER is the marker every reader filters hilog on', () => {
    assert.equal(MEASURE_MARKER, '[MEASURE]');
    assert.equal(MEASURE_SCHEMA_VERSION, 1, 'v is 1; a change to it is a contract change');
});

test('unitFor maps kind to the wire unit: length -> css-px, color -> rgb, and nothing else', () => {
    assert.equal(unitFor('length'), 'css-px');
    assert.equal(unitFor('color'), 'rgb');
    assert.throws(() => unitFor('ratio'), /kind/, 'there is no ratio in v1');
});

test('pageOf keeps origin and path and drops everything after the question mark', () => {
    assert.equal(pageOf('http://127.0.0.1:19281/index.html?mobile'), PAGE);
    assert.equal(pageOf(PAGE), PAGE);
    assert.equal(pageOf('http://127.0.0.1:19281/index.html?mobile#note'), PAGE,
        'a fragment is not part of the page either');
});

// ---------------------------------------------------------------------------
// the measurement script, run for real against a stand-in DOM
// ---------------------------------------------------------------------------

/**
 * A two-penny stand-in for the small slice of the DOM the measurement script touches. It answers
 * with values *containing spaces* on purpose: the contract says the spaces must be gone from
 * `value=`, so a fixture without them would let a missing strip through.
 */
function fakePage(options) {
    const colours = {
        '--main-text-color': 'rgb(204, 204, 204)',
        '--main-background-color': 'rgb(36, 36, 36)',
        '--main-border-color': 'rgb(69, 69, 69)'
    };
    const elements = new Map();
    const define = (selector, props, rect, hits) => {
        const box = rect ?? { height: 0, width: 0 };
        elements.set(selector, {
            props: props,
            rect: box,
            hits: hits ?? 1,
            getBoundingClientRect() {
                return box;
            }
        });
    };
    define('body.mobile .tn-tree-row', { 'min-height': '48px' });
    define('body.mobile .tn-tree-toggle', { 'min-width': '44px' });
    define('body.mobile .tn-indent-16', { 'padding-inline-start': '16px' });
    define('body.mobile #mobile-bottom-bar', {
        '--launcher-pane-horiz-size': '54px',
        '--launcher-pane-horiz-button-margin': '8px',
        'padding-bottom': '12px',
        'border-top-color': colours['--main-border-color']
    }, { height: 67.328125, width: 390 });
    define('body.mobile', {
        color: colours['--main-text-color'],
        'background-color': colours['--main-background-color']
    });
    define('document.documentElement', { '--safe-area-inset-bottom': '0px' });
    define('body.mobile .tn-home-tabs', {}, { height: 0, width: 0 }, 0);
    define('body.mobile .tn-home-status', {}, { height: 0, width: 0 }, 0);
    // The overlay's own row class: a rendered tree, which is what the readiness gate waits for.
    define('.tn-tree-row', {}, { height: 48, width: 390 }, options?.overlayRows ?? 3);
    for (const [selector, hits] of Object.entries(options?.hits ?? {})) {
        const existing = elements.get(selector);
        elements.set(selector, { props: existing?.props ?? {}, rect: existing?.rect, hits: hits });
    }

    const root = { props: { '--safe-area-inset-top': '0px', '--safe-area-inset-right': '0px',
        '--safe-area-inset-bottom': '0px', '--safe-area-inset-left': '0px' } };
    const bodyClass = options?.bodyClass ?? 'mobile';
    // A real page answers nothing for a `body.mobile …` selector until upstream has put that class
    // on `body`, so the stand-in does the same. Without this the whole readiness case would be a
    // fixture that agrees with itself.
    const matchesBody = (selector) => bodyClass.split(' ').includes('mobile') ||
        !selector.startsWith('body.mobile');
    const document = {
        documentElement: root,
        body: {
            props: {},
            classList: {
                contains(name) {
                    return bodyClass.split(' ').includes(name);
                }
            }
        },
        querySelector(selector) {
            const element = elements.get(selector);
            return element === undefined || !matchesBody(selector) ? null : element;
        },
        querySelectorAll(selector) {
            const element = elements.get(selector);
            if (element === undefined || !matchesBody(selector)) {
                return { length: 0 };
            }
            return { length: element.hits ?? 1 };
        },
        createElement() {
            const probe = { props: {}, style: {}, rect: { height: 0, width: 0 } };
            Object.defineProperty(probe.style, 'color', {
                set(written) {
                    const via = /^var\((--[a-z0-9-]+)\)$/.exec(written);
                    probe.props.color = via === null ? written : (colours[via[1]] ?? '');
                },
                get() {
                    return probe.props.color ?? '';
                }
            });
            return probe;
        }
    };
    const getComputedStyle = (element) => {
        const props = element.props ?? {};
        return {
            getPropertyValue(name) {
                return props[name] ?? '';
            },
            get color() {
                return props.color ?? '';
            }
        };
    };
    return { document: document, getComputedStyle: getComputedStyle };
}

/** Runs one pass of the measure script in the stand-in page and returns its answer. */
function runScript(run, options) {
    const page = fakePage(options);
    const script = buildMeasureScript(tokens, run);
    assert.equal(typeof script, 'string', 'buildMeasureScript returns the script text');
    const body = 'return ' + script;
    const answer = new Function('document', 'getComputedStyle', body)(page.document, page.getComputedStyle);
    assert.equal(typeof answer, 'string', 'the script answers one string, never an object');
    return answer;
}

/** What the host knows about the page for one pass, for the four self checks. */
function factsOf(measured) {
    return {
        attached: true,
        bodyMobile: measured.bodyMobile,
        overlayRows: measured.overlayRows,
        safeAreaVars: measured.safeAreaVars
    };
}

/** A whole finished load: two passes of the same script, plus the four checks and the total. */
function reportFrom(port, options) {
    const first = parseMeasureAnswer(runScript(1, options), tokens);
    const second = parseMeasureAnswer(runScript(2, options), tokens);
    return {
        page: pageOf(PAGE + '?mobile'),
        gate: gateFactsOf(first, 0),
        runs: [first, second],
        checks: [
            checkRowFor(first, selfChecks(factsOf(first))),
            checkRowFor(second, selfChecks(factsOf(second)))
        ],
        elapsedMs: 42
    };
}

const SLOT_LINES = [
    'slot=tree.row-height value=48px unit=css-px',
    'slot=tree.toggle-size value=44px unit=css-px',
    'slot=tree.indent-step value=16px unit=css-px',
    'slot=bottombar.pane-size value=54px unit=css-px',
    'slot=bottombar.button-margin value=8px unit=css-px',
    'slot=bottombar.offset value=12px unit=css-px',
    'slot=bottombar.height value=67.328125 unit=css-px',
    'slot=color.text value=rgb(204,204,204) unit=rgb',
    'slot=color.background value=rgb(36,36,36) unit=rgb',
    'slot=color.border value=rgb(69,69,69) unit=rgb',
    'slot=safearea.bottom value=0px unit=css-px',
    'slot=home.segment-row state=absent reason=not-at-v0-1-0',
    'slot=home.count-band state=absent reason=not-at-v0-1-0'
];

function passLines(run) {
    const slotHead = MEASURE_MARKER + ' v=1 run=' + run + ' page=' + PAGE + ' ';
    const checkHead = MEASURE_MARKER + ' v=1 run=' + run + ' ';
    return [
        ...SLOT_LINES.map((line) => slotHead + line),
        checkHead + 'check=host ok=true detail=attach',
        // `check=page` is the readiness gate (host-events.md v6, ADR 0008), not "this URL is the
        // loopback page": a pass that ran at all ran with the gate open.
        checkHead + 'check=page ok=true detail=gate-open',
        checkHead + 'check=overlay ok=true detail=tree-rows',
        checkHead + 'check=safearea ok=true detail=insets'
    ];
}

test('DoD 1: one finished load writes one set of 35 lines, and the sample line is character for character', () => {
    const lines = renderMeasureLines(reportFrom(19281));
    assert.equal(lines.length, 35, '13 slots x 2 passes + 4 checks x 2 passes + 1 summary');
    assert.deepEqual(lines, [
        ...passLines(1),
        ...passLines(2),
        MEASURE_MARKER + ' v=1 run=2 page=' + PAGE + ' summary slots=13/13 absent=2 paged=0 ms=42'
    ]);
    assert.equal(lines[0],
        '[MEASURE] v=1 run=1 page=http://127.0.0.1:19281/index.html slot=tree.row-height value=48px unit=css-px',
        'the contract quotes this line verbatim as the shape to match');
});

test('DoD 1: no value= ever carries a space, and no line carries a selector', () => {
    const lines = renderMeasureLines(reportFrom(19281));
    for (const line of lines) {
        const values = line.split(' ').filter((word) => word.startsWith('value='));
        for (const value of values) {
            assert.match(value, /^value=\S*$/, 'value= is the contract\'s "there is no exception" rule');
        }
        assert.ok(!line.includes('selector='), 'a selector has spaces and would cut the k=v line in half');
    }
    const colour = lines.find((line) => line.includes('slot=color.text'));
    assert.equal(colour.includes('rgb(204, 204, 204)'), false, 'the spaces inside a colour are gone too');
});

test('DoD 2: an absent guard that matches writes state=present hits=<n> and never state=absent', () => {
    const report = reportFrom(19281, { hits: { 'body.mobile .tn-home-tabs': 2 } });
    const lines = renderMeasureLines(report);
    assert.equal(lines.length, 35, 'a hit is still one line per slot: the shape does not grow');
    const guard = lines.filter((line) => line.includes('slot=home.segment-row'));
    assert.equal(guard.length, 2, 'one guard line per pass');
    for (const line of guard) {
        assert.match(line, / slot=home\.segment-row state=present hits=2$/, 'the publisher reports the hit');
        assert.ok(!line.includes('reason='), 'a present slot carries no reason');
    }
    const summary = lines[lines.length - 1];
    assert.match(summary, /summary slots=12\/13 absent=1 paged=1 ms=42$/,
        'the summary counts the guard that came back, so the reader can see it without judging');
    assert.equal(report.runs[0].present.length, 1);
    assert.equal(report.runs[0].absent.length, 1);
});

test('DoD 2: the absent shape is exactly state=absent reason=<slug>', () => {
    const lines = renderMeasureLines(reportFrom(19281));
    const absent = lines.filter((line) => line.includes('state=absent'));
    assert.equal(absent.length, 4, 'two guards, two passes');
    for (const line of absent) {
        assert.match(line, / slot=(home\.segment-row|home\.count-band) state=absent reason=not-at-v0-1-0$/);
    }
});

test('DoD 2: an answer that carried nothing is not two green guards', () => {
    // The page script threw, or answered nothing: every slot is unanswered, and answering a guard
    // with the table's own reason would make the publisher say "measured, absent" about a page it
    // never read. The reason belongs to the measurement; without one there is no `reason=`.
    const empty = parseMeasureAnswer('', tokens);
    assert.deepEqual(empty.absent.map((slot) => slot.reason), ['', ''],
        'nothing was measured, so nothing names a reason');
    const lines = renderMeasureLines({
        page: PAGE,
        gate: { ok: true, safeAreaReady: true, bodyMobile: true, overlayRows: 1, waitedMs: 1 },
        // A real load's two passes are numbered 1 and 2; an answer that carried nothing has no
        // `run=` of its own, so the fixture numbers them the way the host does.
        runs: [{ ...empty, run: 1 }, { ...empty, run: 2 }],
        checks: [],
        elapsedMs: 1
    });
    const verdict = judge(parseLines(lines.join('\n')), tokens);
    assert.equal(verdict.findings.filter((entry) => entry.code === 'E_ABSENT_GUARD').length, 2,
        'both guards are unanswered, and only the judging side may call that a guard held');
});

test('DoD 1: a value slot whose element is missing still gets a line, with an empty value', () => {
    const page = fakePage();
    page.document.querySelector = (selector) => (selector === 'body.mobile .tn-tree-row' ? null : null);
    const script = buildMeasureScript(tokens, 1);
    const answer = new Function('document', 'getComputedStyle', 'return ' + script)(page.document, page.getComputedStyle);
    const reading = parseMeasureAnswer(answer, tokens);
    assert.equal(reading.slots.length, 11, 'the eleven value slots are reported whatever the page answers');
    const rowHeight = reading.slots.find((slot) => slot.name === 'tree.row-height');
    assert.deepEqual(rowHeight, { name: 'tree.row-height', value: '', unit: 'css-px' },
        'a missing element is an empty value, which the judge reddens - not a dropped line');
    const lines = renderMeasureLines({
        page: PAGE,
        runs: [reading, reading],
        checks: [
            { run: 1, checks: { host: true, page: true, overlay: false, safearea: true }, extraFailures: [] },
            { run: 2, checks: { host: true, page: true, overlay: false, safearea: true }, extraFailures: [] }
        ],
        elapsedMs: 7
    });
    assert.equal(lines.length, 35, 'the line count never depends on what the page could answer');
    assert.ok(lines.some((line) => line.includes('slot=tree.row-height value= unit=css-px')),
        'the empty value publishes as an empty value');
});

test('the answer survives the bridge: a JSON-quoted string is the same answer', () => {
    const answer = runScript(1);
    const quoted = JSON.stringify(answer);
    assert.deepEqual(parseMeasureAnswer(quoted, tokens), parseMeasureAnswer(answer, tokens),
        'ArkWeb hands a string back JSON-quoted; the parser unwraps it rather than failing');
});

test('the unit comes from the table, not from the page', () => {
    const answer = JSON.parse(runScript(1));
    answer.slots = answer.slots.map((slot) => ({ name: slot.name, value: slot.value, unit: 'bogus' }));
    const reading = parseMeasureAnswer(JSON.stringify(answer), tokens);
    assert.equal(reading.slots.find((slot) => slot.name === 'color.text').unit, 'rgb', 'kind decides: color -> rgb');
    assert.equal(reading.slots.find((slot) => slot.name === 'tree.row-height').unit, 'css-px', 'length -> css-px');
});

test('the via probe compares what it resolved with what the element reports', () => {
    const reading = parseMeasureAnswer(runScript(1), tokens);
    assert.equal(reading.probeFailed, false, 'both sides resolve to the same colour after the spaces go');

    const page = fakePage();
    const original = page.document.querySelector;
    page.document.querySelector = (selector) => {
        const element = original(selector);
        if (element !== null && selector === 'body.mobile') {
            element.props.color = 'rgb(1, 2, 3)';
        }
        return element;
    };
    const script = buildMeasureScript(tokens, 1);
    const answer = new Function('document', 'getComputedStyle', 'return ' + script)(page.document, page.getComputedStyle);
    const mismatch = parseMeasureAnswer(answer, tokens);
    assert.equal(mismatch.probeFailed, true, 'a colour that does not come from the theme variable is a failure');
    assert.equal(mismatch.slots.find((slot) => slot.name === 'color.text').value, 'rgb(1,2,3)',
        'the measured value is still published as it is - the judge, not the publisher, decides');
});

// ---------------------------------------------------------------------------
// self checks: `host-events.md` §Format, the four-item table
// ---------------------------------------------------------------------------

test('selfChecks: the four items are computed from the facts, not remembered', () => {
    const good = {
        attached: true,
        bodyMobile: true,
        overlayRows: 3,
        safeAreaVars: ['0px', '0px', '28px', '0px']
    };
    assert.deepEqual(selfChecks(good), { host: true, page: true, overlay: true, safearea: true });
    assert.equal(selfChecks({ ...good, attached: false }).host, false, 'no controller, no host');
    assert.equal(selfChecks({ ...good, overlayRows: 0 }).overlay, false,
        'the overlay class is the proof it was injected');
    assert.equal(selfChecks({ ...good, safeAreaVars: ['0px', '', '28px', '0px'] }).safearea, false,
        'an empty string is "not written", which is what Insets.apply() not having run looks like');
    assert.equal(selfChecks({ ...good, safeAreaVars: [] }).safearea, false, 'all four, or the check is false');
});

test('host-events.md v6: check=host is "attached and the controller is usable", nothing else', () => {
    // The contract's `host` row says exactly that; a host whose token table is unreadable is a
    // different failure, and it must not be reported as "the app never started".
    assert.deepEqual(Object.keys({ attached: true, bodyMobile: true, overlayRows: 1,
        safeAreaVars: ['0px', '0px', '0px', '0px'] }).sort(), ['attached', 'bodyMobile', 'overlayRows',
        'safeAreaVars'], 'there is no "tokens loaded" input to the four checks any more');
    assert.equal(selfChecks({ attached: true, bodyMobile: false, overlayRows: 0,
        safeAreaVars: [] }).host, true,
        'a page that never became measurable is still a host that attached');
});

// ---------------------------------------------------------------------------
// the readiness gate (host-events.md v6 §量测的就绪门, ADR 0008)
// ---------------------------------------------------------------------------

test('ADR 0008: check=page is the gate, so a page that is not ready answers page=false', () => {
    // The page ADR 0008 describes: no `body.mobile` yet and not one tree row - the state every load
    // was actually in when the measurement used to fire at `onPageEnd`.
    const booting = parseMeasureAnswer(runScript(1, { bodyClass: '', overlayRows: 0 }), tokens);
    const facts = {
        attached: true,
        bodyMobile: booting.bodyMobile,
        overlayRows: booting.overlayRows,
        safeAreaVars: booting.safeAreaVars
    };
    const checks = selfChecks(facts);
    assert.equal(checks.page, false, 'no body.mobile means the gate never opened');
    assert.equal(checks.overlay, false, 'and indeed there is no tree row to find');

    const row = checkRowFor(booting, checks);
    const lines = renderMeasureLines({
        page: PAGE,
        gate: { safeAreaReady: true, bodyMobile: false, overlayRows: 0, waitedMs: 20000 },
        runs: [booting, booting],
        checks: [row, { run: 2, checks: checks, extraFailures: [] }],
        elapsedMs: 20000
    });
    assert.ok(lines.includes('[MEASURE] v=1 run=1 check=page ok=false detail=gate-timeout'),
        'the contract pins the failing line, slug included');
    assert.equal(lines.some((line) => line.includes('detail=gate-open')), false,
        'a closed gate is never reported as open');
});

test('ADR 0008: a gate that never opens publishes one line and no slot at all', () => {
    assert.equal(GATE_BUDGET_MS, 20000, 'the contract fixes the budget at 20 seconds');
    assert.equal(renderGateTimeout(),
        '[MEASURE] v=1 run=1 check=page ok=false detail=gate-timeout',
        'exactly one line: "门没开就不量" means no slot= line and no summary');
    assert.equal(renderGateTimeout().includes('slot='), false, 'nothing was measured, so nothing claims a value');
});

// ---------------------------------------------------------------------------
// carrier 2's `gate`: host-events.md v8 §Format (the five keys, `ok` included)
// ---------------------------------------------------------------------------

test('C-01: the private report\'s gate carries five keys in the contract\'s order, ok first', () => {
    const open = gateFactsOf(parseMeasureAnswer(runScript(1), tokens), 7421);
    assert.deepEqual(Object.keys(open), ['ok', 'safeAreaReady', 'bodyMobile', 'overlayRows', 'waitedMs'],
        'host-events.md v8 writes `gate` as { ok, safeAreaReady, bodyMobile, overlayRows, waitedMs }');
    assert.deepEqual(open, {
        ok: true,
        safeAreaReady: true,
        bodyMobile: true,
        overlayRows: 3,
        waitedMs: 7421
    });
});

test('C-01: gate.ok and checks.page are one decision, open or timed out', () => {
    // Open.
    const openReading = parseMeasureAnswer(runScript(1), tokens);
    const openGate = gateFactsOf(openReading, 12);
    const openChecks = selfChecks(factsOf(openReading));
    assert.equal(openGate.ok, true);
    assert.equal(openChecks.page, true);
    assert.equal(openGate.ok, openChecks.page, 'an open gate is true on both sides');

    // Timed out: the page ADR 0008 describes - no body.mobile, no tree, insets written.
    const booting = parseMeasureAnswer(runScript(1, { bodyClass: '', overlayRows: 0 }), tokens);
    const timedOut = gateFactsOf(booting, GATE_BUDGET_MS + 43);
    const timeoutChecks = selfChecks(factsOf(booting));
    assert.deepEqual(timedOut, {
        ok: false,
        safeAreaReady: true,
        bodyMobile: false,
        overlayRows: 0,
        waitedMs: 20043
    }, 'the timeout path records which of the three conditions held');
    assert.equal(timeoutChecks.page, false);
    assert.equal(timedOut.ok, timeoutChecks.page, 'a closed gate is false on both sides');

    // And never a third opinion: `ok` is `gateOpened()`, not a second expression.
    for (const reading of [openReading, booting]) {
        assert.equal(gateFactsOf(reading, 0).ok, gateOpened({
            safeAreaReady: safeAreaReady(reading.safeAreaVars),
            bodyMobile: reading.bodyMobile,
            overlayRows: reading.overlayRows
        }), 'gate.ok comes from gateOpened()');
    }
});

test('CRD 0011: the gate-timeout diagnostic line is the shape the contract pins, and never evidence', () => {
    const facts = { ok: false, safeAreaReady: true, bodyMobile: false, overlayRows: 0, waitedMs: 20043 };
    assert.equal(renderGateTimeoutDiag(facts),
        '[MEASURE-DIAG] gate timeout safeAreaReady=true bodyMobile=false overlayRows=0 waitedMs=20043',
        'the three conditions and the wait, in the contract\'s order, so a human reads the cause');
    assert.equal(renderGateTimeoutDiag(facts).includes(MEASURE_MARKER + ' '), false,
        'it must not match the marker every reader filters the evidence on');
    assert.deepEqual(filterEvidenceLines([renderGateTimeoutDiag(facts), renderGateTimeout()]),
        [renderGateTimeout()], 'the evidence keeps the [MEASURE] line and drops the diagnostic');
});

test('ADR 0008: the gate is the three conditions together, one at a time is not enough', () => {
    const ready = { safeAreaReady: true, bodyMobile: true, overlayRows: 5 };
    assert.equal(gateOpened(ready), true, 'all three');
    assert.equal(gateOpened({ ...ready, safeAreaReady: false }), false, 'Insets.apply() not finished');
    assert.equal(gateOpened({ ...ready, bodyMobile: false }), false, 'body.mobile not on yet');
    assert.equal(gateOpened({ ...ready, overlayRows: 0 }), false, 'the tree has not rendered');
    const reading = parseMeasureAnswer(runScript(1), tokens);
    assert.equal(pageReady(reading), gateOpened({
        safeAreaReady: safeAreaReady(reading.safeAreaVars),
        bodyMobile: reading.bodyMobile,
        overlayRows: reading.overlayRows
    }), 'the reading and the published checks must be the same decision');
});

test('safeAreaReady: 0px passes, an empty string does not', () => {
    assert.equal(safeAreaReady(['0px', '0px', '0px', '0px']), true, '0px is a written value');
    assert.equal(safeAreaReady(['0px', '0px', '0px']), false, 'three of four is not four');
    assert.equal(safeAreaReady(['0px', '  ', '0px', '0px']), false, 'whitespace is not a value');
    assert.equal(safeAreaReady(null), false);
});

// The test below is a drift pin, not new behaviour: `core/page-report.ts` may not import a sibling
// `core/` file (ArkTS resolves `./insets` and Node needs `./insets.ts`, so a chain cannot be both
// compiled and tested), which left one restatement in it - pinned here against the original, so a
// later edit to either side reddens instead of drifting quietly.
//
// (`isLoopbackPage` used to sit here too, pinned against `serve-plan.ts`'s `isLoopbackUrl`. It is
// gone with the old meaning of `check=page`: host-events.md v6 made that check the readiness gate,
// and `HostRuntime.onPageEnd` only ever reaches the measurement for a loopback URL, so the loopback
// test had no reader left. Its one behaviour that mattered - one port is not another - is still
// covered by the gate cases and by `serve-plan.ts`'s own suite.)

test('pin: the four safe-area names the measurement reads are the ones Insets.apply() writes', () => {
    assert.deepEqual(SAFE_AREA_VAR_NAMES, SAFE_AREA_CSS_VARS,
        'core/insets.ts writes these four; core/page-report.ts has to read the same four');
});

test('DoD 1: a failed self check publishes ok=false with its own detail, and still one line each', () => {
    const first = parseMeasureAnswer(runScript(1), tokens);
    const second = parseMeasureAnswer(runScript(2), tokens);
    const facts = {
        attached: true,
        bodyMobile: first.bodyMobile,
        overlayRows: 0,
        safeAreaVars: first.safeAreaVars
    };
    const lines = renderMeasureLines({
        page: PAGE,
        gate: { safeAreaReady: true, bodyMobile: true, overlayRows: 0, waitedMs: 20000 },
        runs: [first, second],
        checks: [
            checkRowFor(first, selfChecks(facts)),
            checkRowFor(second, selfChecks(facts))
        ],
        elapsedMs: 3
    });
    assert.equal(lines.length, 35);
    assert.ok(lines.includes(MEASURE_MARKER + ' v=1 run=1 check=overlay ok=false detail=no-tree-rows'));
    assert.ok(lines.includes(MEASURE_MARKER + ' v=1 run=1 check=host ok=true detail=attach'),
        'the other three are still reported');
    assert.ok(lines.includes(MEASURE_MARKER + ' v=1 run=1 check=page ok=false detail=gate-timeout'),
        'no tree means the gate never opened, so `page` says so instead of claiming loopback');
});

test('a failed private-file write and a failed colour probe are the two extra lines the contract names', () => {
    const first = parseMeasureAnswer(runScript(1), tokens);
    const second = parseMeasureAnswer(runScript(2), tokens);
    const checks = {
        host: true,
        page: true,
        overlay: true,
        safearea: true
    };
    const lines = renderMeasureLines({
        page: PAGE,
        gate: { safeAreaReady: true, bodyMobile: true, overlayRows: 3, waitedMs: 12 },
        runs: [first, second],
        checks: [
            { run: 1, checks: checks, extraFailures: ['report-write'] },
            { run: 2, checks: checks, extraFailures: ['report-write', 'color-probe'] }
        ],
        elapsedMs: 5
    });
    assert.equal(lines.length, 38,
        'the green 35 plus one extra line per extra failure: one on run 1, two on run 2');
    assert.ok(lines.includes('[MEASURE] v=1 run=1 check=host ok=false detail=report-write'),
        'host-events.md §Rules: the log lines are still written when the file cannot be');
    assert.ok(lines.includes('[MEASURE] v=1 run=2 check=host ok=false detail=color-probe'),
        'tokens-spec.md: a via mismatch is a host check failure with detail=color-probe');
});

test('the two passes must be identical, and the renderer keeps them independent', () => {
    const first = parseMeasureAnswer(runScript(1), tokens);
    const second = parseMeasureAnswer(runScript(2), tokens);
    assert.deepEqual(second.slots, first.slots, 'the same document measured twice answers the same strings');
    assert.deepEqual(second.absent, first.absent);
});

test('the root is addressed the way the table spells it, not through a CSS selector', () => {
    // `safearea.bottom`'s selector is the literal `document.documentElement`, because the variable
    // it measures is written on the root. A page has no element matching that as a CSS selector, so
    // the device run was measuring nothing and publishing an empty value that only looked fine
    // because the floor is 0px. This fixture answers the root ONLY through `document`, which is what
    // a real page does.
    const page = fakePage();
    page.document.querySelector = () => null;
    const script = buildMeasureScript(tokens, 1);
    const answer = new Function('document', 'getComputedStyle', 'return ' + script)(
        page.document, page.getComputedStyle);
    const reading = parseMeasureAnswer(answer, tokens);
    const bottom = reading.slots.find((slot) => slot.name === 'safearea.bottom');
    assert.deepEqual(bottom, { name: 'safearea.bottom', value: '0px', unit: 'css-px' },
        'the root answers with what Insets.apply() wrote on it');
});

test('a pass whose colour probe failed carries detail=color-probe, and a clean one carries nothing', () => {
    const clean = parseMeasureAnswer(runScript(1), tokens);
    const green = { host: true, page: true, overlay: true, safearea: true };
    assert.deepEqual(checkRowFor(clean, green),
        { run: 1, checks: green, extraFailures: [] }, 'a clean pass adds no line');

    const failed = { ...clean, probeFailed: true };
    const row = checkRowFor(failed, green);
    assert.equal(row.run, 1, 'the row belongs to the pass it came from');
    assert.deepEqual(row.extraFailures, ['color-probe'],
        'tokens-spec.md: a via mismatch writes one extra check=host ok=false detail=color-probe');
});

// ---------------------------------------------------------------------------
// readiness: measured on the device, not assumed
// ---------------------------------------------------------------------------

test('the pass reports whether the mobile shell is up, because the table\'s selectors need it', () => {
    const ready = parseMeasureAnswer(runScript(1), tokens);
    assert.equal(ready.bodyMobile, true, 'the fixture page carries body.mobile');

    const booting = parseMeasureAnswer(runScript(1, { bodyClass: '' }), tokens);
    assert.equal(booting.bodyMobile, false, 'a page whose body has no class is a page that has not booted');
    assert.equal(booting.slots.find((slot) => slot.name === 'tree.row-height').value, '',
        'and every body.mobile selector answers nothing, which is why the reading is worthless');
});

test('pageReady: a measurement is only published once the shell has rendered AND the insets are written', () => {
    const ready = parseMeasureAnswer(runScript(1), tokens);
    assert.equal(pageReady(ready), true, 'all three gates hold');

    const booting = parseMeasureAnswer(runScript(1, { bodyClass: '' }), tokens);
    assert.equal(pageReady(booting), false,
        'upstream adds body.mobile only after its database is initialised - measured on the emulator, '
        + 'where a set taken at onPageEnd had no class and therefore no values');

    // The one that actually bit on the device: `body.mobile` was on four seconds after launch and
    // the tree was still empty, so eleven slots measured as empty strings. The tree is the signal.
    assert.equal(pageReady({ ...ready, overlayRows: 0 }), false,
        'no .tn-tree-row means the tree has not rendered yet, whatever body says');

    const noInsets = { ...ready, safeAreaVars: ['0px', '', '0px', '0px'] };
    assert.equal(pageReady(noInsets), false, 'tasks.md T-01 DoD 1: Insets.apply() must have finished first');
});

// ---------------------------------------------------------------------------
// the PC side: `compatibility/measure/judge.mjs` (`host-events.md` §Calls, the PC row)
// ---------------------------------------------------------------------------

/** The lines one finished load would leave in hilog, built by the publisher above. */
function goodLog(options) {
    return renderMeasureLines(reportFrom(19281, options)).join('\n');
}

/** A copy of the token table with one token's `value` replaced - the "changed a token" run. */
function tokensWith(name, value) {
    return tokens.map((token) => (token.name === name ? { ...token, value: value } : token));
}

/** The same log with one slot's measured value replaced in BOTH passes, whatever it measured. */
function withSlot(log, slot, value) {
    return log.replace(new RegExp('slot=' + slot.replaceAll('.', '\\.') + ' value=[^ ]+', 'g'),
        'slot=' + slot + ' value=' + value);
}

test('judge: the publisher\'s own 35 lines judge green against the table they were built from', () => {
    const readings = parseLines(goodLog());
    assert.equal(readings.count, 35, 'every line of the set is a line, and none is dropped on the way in');
    assert.equal(readings.page, PAGE, 'the page is read off the lines, not passed in');
    assert.deepEqual(readings.runs.map((run) => run.run), [1, 2], 'two passes, in the order they were written');
    assert.equal(Object.keys(readings.runs[0].slots).length, 11, '11 slots carry a value');
    assert.equal(Object.keys(readings.runs[0].absent).length, 2, '2 guards matched nothing');
    assert.equal(readings.checks.length, 8, '4 self checks per pass');
    assert.deepEqual(readings.summary,
        { run: 2, slots: 13, total: 13, absent: 2, paged: 0, ms: 42 }, 'the summary is read, not recomputed');

    const verdict = judge(readings, tokens);
    assert.equal(verdict.ok, true, 'the values match the table: ' + JSON.stringify(verdict.findings));
    assert.deepEqual(verdict.findings, []);
    assert.equal(verdict.runsIdentical, true);
    assert.equal(verdict.rows.length, 13, 'one row per slot, guards included: the reader sees all 13 judged');
    assert.deepEqual(verdict.rows[0], { slot: 'tree.row-height', expect: '48px', actual: '48px', ok: true });
    assert.deepEqual(verdict.rows[11],
        { slot: 'home.segment-row', expect: 'state=absent reason=not-at-v0-1-0',
            actual: 'state=absent reason=not-at-v0-1-0', ok: true },
        'an absent guard is judged too - "printed absent" is not what makes it green');
});

test('judge: a line arrives with hilog\'s prefix in front of it and is still read', () => {
    const prefixed = renderMeasureLines(reportFrom(19281))
        .map((line) => '11-23 23:38:22.321  1234  1234 I A03d00/com.leo50896.triliumnotes/ArkWeb: ' + line)
        .join('\n');
    const readings = parseLines(prefixed);
    assert.equal(readings.count, 35);
    assert.equal(judge(readings, tokens).ok, true, 'the marker is found, not the start of the line');
});

test('DoD 3: a token changed to 47px makes the same readings go red, naming slot, expectation and reading', () => {
    const verdict = judge(parseLines(goodLog()), tokensWith('tree.row-height', '47px'));
    assert.equal(verdict.ok, false, 'the judging side reddens; the host publishes what it measured');
    const finding = verdict.findings.find((entry) => entry.slot === 'tree.row-height');
    assert.equal(finding.code, 'E_TOKEN_MISMATCH');
    assert.equal(finding.expect, '47px', 'the expectation the table now holds');
    assert.equal(finding.actual, '48px', 'the value the device measured');
    assert.deepEqual(verdict.rows.find((row) => row.slot === 'tree.row-height'),
        { slot: 'tree.row-height', expect: '47px', actual: '48px', ok: false });
});

test('DoD 3: the normalisation order is unit first, then Number(), then round - never the other way', () => {
    const readRowHeight = (measured) => judge(parseLines(
        withSlot(goodLog(), 'tree.row-height', measured)), tokens);
    assert.equal(readRowHeight('48px').ok, true, 'the plain case');
    assert.equal(readRowHeight('48.4px').ok, true, 'rounds to 48');
    assert.equal(readRowHeight('47.6px').ok, true, 'rounds to 48 as well');
    assert.equal(readRowHeight('48.5px').ok, false, 'rounds to 49 and is a different value');
    assert.equal(readRowHeight('4.8e1px').ok, true, 'Number() is what parses it, so an exponent still reads 48');
    assert.equal(readRowHeight('48').ok, true,
        'the unit is the line\'s own field; a value that is already a bare number has nothing to strip');
    assert.equal(readRowHeight('48pt').ok, false, 'Number("48pt") is NaN, which no expectation satisfies');
});

test('DoD 3: a colour is normalised to rgb(r,g,b) on both sides before it is compared', () => {
    const swap = (measured, table) => judge(parseLines(withSlot(goodLog(), 'color.text', measured)),
        table === undefined ? tokens : table);
    assert.equal(swap('rgb(204,204,204)').ok, true, 'the same three numbers');
    assert.equal(swap('#cccccc').ok, true, 'the table\'s own spelling must compare equal to what the engine reports');
    assert.equal(swap('rgb(204,204,204)', tokensWith('color.text', 'rgb(204, 204, 204)')).ok, true,
        'spaces are not part of a colour, on either side');
    assert.equal(swap('rgb(205,204,204)').ok, false, 'one channel off is a different colour');
    const verdict = swap('rgb(205,204,204)');
    assert.equal(verdict.findings.find((entry) => entry.slot === 'color.text').code, 'E_TOKEN_MISMATCH');
});

test('DoD 3: at-least slots are a floor, and tolerancePx is what softens it', () => {
    const floor = (slot, measured) => judge(parseLines(withSlot(goodLog(), slot, measured)), tokens);
    assert.equal(floor('bottombar.offset', '12px').ok, true, 'exactly on the floor');
    assert.equal(floor('bottombar.offset', '28px').ok, true, 'a real gesture strip is above the floor');
    assert.equal(floor('bottombar.offset', '8px').ok, false, 'below the floor is below it');
    assert.equal(floor('bottombar.height', '66px').ok, true, 'tolerancePx 1: 66 is within one px of 67');
    assert.equal(floor('bottombar.height', '64px').ok, false, 'more than a px under is not within tolerance');
});

test('DoD 4: two passes that disagree on one slot are a failure, not noise', () => {
    const lines = goodLog().replace('run=2', 'run=2');
    const secondPass = lines.split('\n').map((line) =>
        (line.includes('run=2') && line.includes('slot=tree.row-height value=48px')
            ? line.replace('value=48px', 'value=49px')
            : line));
    const verdict = judge(parseLines(secondPass.join('\n')), tokens);
    assert.equal(verdict.ok, false);
    assert.equal(verdict.runsIdentical, false, 'the two readings are compared slot by slot, character for character');
    const finding = verdict.findings.find((entry) => entry.code === 'E_RUNS_DIFFER');
    assert.ok(finding !== undefined, 'E_RUNS_DIFFER is its own finding, not hidden inside a mismatch');
    assert.equal(finding.slot, 'tree.row-height');
    assert.equal(finding.expect, '48px', 'run 1');
    assert.equal(finding.actual, '49px', 'run 2');
});

test('DoD 2: a guard that matched is E_ABSENT_GUARD, and printing absent is not a green either way', () => {
    const hit = goodLog().replaceAll('slot=home.segment-row state=absent reason=not-at-v0-1-0',
        'slot=home.segment-row state=present hits=2');
    const verdict = judge(parseLines(hit), tokens);
    assert.equal(verdict.ok, false, 'a guard that came back has to be answered by a token (PRD v4 C-1)');
    const finding = verdict.findings.find((entry) => entry.slot === 'home.segment-row');
    assert.equal(finding.code, 'E_ABSENT_GUARD');
    assert.equal(finding.actual, 'state=present hits=2');
    assert.equal(finding.expect, 'state=absent reason=not-at-v0-1-0');
});

test('DoD 2: a guard that answers the wrong reason is not the absence the table asked for', () => {
    const wrong = goodLog().replaceAll('slot=home.count-band state=absent reason=not-at-v0-1-0',
        'slot=home.count-band state=absent reason=somewhere-else');
    const verdict = judge(parseLines(wrong), tokens);
    assert.equal(verdict.ok, false);
    assert.equal(verdict.findings.find((entry) => entry.slot === 'home.count-band').code, 'E_ABSENT_GUARD');
});

test('judge: an unknown slot and an unknown unit are their own findings', () => {
    const unknown = goodLog() + '\n' + '[MEASURE] v=1 run=2 page=' + PAGE +
        ' slot=tree.nonsense value=1px unit=css-px';
    const verdict = judge(parseLines(unknown), tokens);
    assert.equal(verdict.findings.some((entry) => entry.code === 'E_UNKNOWN_SLOT' &&
        entry.slot === 'tree.nonsense'), true, 'a slot the table does not know is named');

    const badUnit = goodLog().replaceAll('slot=tree.row-height value=48px unit=css-px',
        'slot=tree.row-height value=48px unit=pt');
    const unitVerdict = judge(parseLines(badUnit), tokens);
    assert.equal(unitVerdict.findings.some((entry) => entry.code === 'E_UNIT' &&
        entry.slot === 'tree.row-height'), true, 'the unit vocabulary is closed: a reader that guesses is wrong');
});

test('judge: a missing slot line is reported, not skipped', () => {
    const lines = goodLog().split('\n').filter((line) => !line.includes('slot=tree.row-height')).join('\n');
    const verdict = judge(parseLines(lines), tokens);
    assert.equal(verdict.ok, false, 'a reader that skips what is not there reports green on a short set');
    assert.equal(verdict.findings.find((entry) => entry.slot === 'tree.row-height').actual, '(no line)');
});

// ---------------------------------------------------------------------------
// the evidence lines: the closed whitelist of `host-events.md` §Rules
// ---------------------------------------------------------------------------

test('DoD 5: the evidence keeps the closed whitelist and nothing outside it', () => {
    const raw = [
        '11-23 23:38:22.100 1 1 I A0/ArkWeb: [HTTP] loopback entry port=19281 url=http://127.0.0.1:19281/index.html?mobile',
        '11-23 23:38:22.200 1 1 I A0/ArkWeb: [HTTP] loadUrl attempt=1 http://127.0.0.1:19281/index.html?mobile',
        '11-23 23:38:22.300 1 1 I A0/ArkWeb: [APP] page n=1 segment=loopback elapsedMs=412 pid=1234 uptime=1.5 page=http://127.0.0.1:19281/index.html?mobile obs=title=My secret note',
        '11-23 23:38:22.400 1 1 I A0/ArkWeb: [APP] http port=19281 requests=17',
        '11-23 23:38:22.500 1 1 I A0/ArkWeb: [HTTP] page end ignored (not the loopback page) url=https://evil.example/x',
        '11-23 23:38:22.600 1 1 I A0/ArkWeb: [PROBE] segment=loopback anything',
        '11-23 23:38:22.700 1 1 I A0/ArkWeb: [HOSTDELIVER] id=7 chars=99',
        '11-23 23:38:22.800 1 1 I A0/ArkWeb: [MEASURE] v=1 run=1 page=' + PAGE + ' slot=tree.row-height value=48px unit=css-px'
    ];
    const kept = filterEvidenceLines(raw);
    assert.deepEqual(kept, [
        '[HTTP] loopback entry port=19281',
        '[APP] page n=1 segment=loopback elapsedMs=412 pid=1234 uptime=1.5',
        '[MEASURE] v=1 run=1 page=' + PAGE + ' slot=tree.row-height value=48px unit=css-px'
    ], 'three shapes are allowed, and each one keeps only the fields the contract names');
    const joined = kept.join('\n');
    for (const forbidden of ['loadUrl', 'evil.example', 'My secret note', 'obs=', 'requests=',
        'PROBE', 'HOSTDELIVER', 'url=']) {
        assert.equal(joined.includes(forbidden), false, 'the whitelist is a closed set: ' + forbidden + ' was kept');
    }
});

test('DoD 6: nothing in a filtered set can be a URL other than the page, a note title or a search word', () => {
    const raw = [
        '11-23 23:38:22.100 1 1 I A0/ArkWeb: [HTTP] loopback entry port=19281 url=http://127.0.0.1:19281/index.html?mobile',
        '11-23 23:38:22.300 1 1 I A0/ArkWeb: [APP] page n=2 segment=loopback elapsedMs=99 pid=1234 uptime=3.5 page=http://127.0.0.1:19281/index.html?mobile#!/root/MyDiary?q=passport',
        '11-23 23:38:22.800 1 1 I A0/ArkWeb: [MEASURE] v=1 run=1 page=' + PAGE + ' slot=color.text value=rgb(204,204,204) unit=rgb'
    ];
    const joined = filterEvidenceLines(raw).join('\n');
    const urls = joined.match(/[a-z]+:\/\/[^\s]+/g) ?? [];
    assert.deepEqual(urls.map(pageOf), urls.map(() => PAGE),
        'any URL that survives has to be the page itself, query and fragment already gone');
    assert.equal(joined.includes('MyDiary'), false, 'a note title is not evidence');
    assert.equal(joined.includes('passport'), false, 'a search word is not evidence');
});

test('host-events.md v6: the PC reports E_GATE_TIMEOUT when the publisher says the gate timed out', () => {
    const timedOut = parseLines(renderGateTimeout());
    assert.equal(gateTimeoutOf(timedOut), true, 'the pinned slug is what the reader looks for');
    assert.equal(gateTimeoutOf(parseLines(goodLog())), false, 'a complete set is not a timeout');
    assert.equal(gateTimeoutOf(parseLines('')), false, 'nothing at all is E_NO_MARKER, a different error');

    // The timeout line alone is not a readable set: 13 slots have no line, so judging it as one would
    // report thirteen mismatches and hide the cause. The command reports the gate instead.
    const verdict = judge(timedOut, tokens);
    assert.equal(verdict.ok, false, 'and it is still a failure, never a green');
    assert.equal(verdict.runsIdentical, false,
        'two passes that never ran cannot have matched - ADR 0008: the timeout is a red for T-10 too');
});

test('host-events.md v8 §Rules: a dump with only the diagnostic line is E_GATE_TIMEOUT, not E_NO_MARKER', () => {
    const facts = { ok: false, safeAreaReady: true, bodyMobile: false, overlayRows: 0, waitedMs: 20043 };
    const hilog = (text) => '11-24 00:20:00.100  1234  1234 I A03d00/JSAPP: ' + text;
    const diagOnly = hilog(renderGateTimeoutDiag(facts));
    const measuredTimeout = hilog(renderGateTimeout());

    assert.equal(dumpErrorOf([diagOnly]), 'E_GATE_TIMEOUT',
        'the publisher measured nothing on purpose; "no marker" would send a reader after a dead app');
    assert.equal(dumpErrorOf([hilog('[MEASURE-DIAG] gate timeout safeAreaReady=false bodyMobile=false ' +
        'overlayRows=0 waitedMs=20043')]), 'E_GATE_TIMEOUT', 'the contract\'s own wording of that line');
    assert.equal(dumpErrorOf([measuredTimeout]), 'E_GATE_TIMEOUT',
        'the [MEASURE] timeout line answers the same thing, whichever one survived the read');
    assert.equal(dumpErrorOf([diagOnly, measuredTimeout]), 'E_GATE_TIMEOUT', 'and both together too');

    assert.equal(dumpErrorOf([]), 'E_NO_MARKER', 'nothing read at all is the marker never appearing');
    assert.equal(dumpErrorOf([hilog('[APP] page n=1 segment=loopback elapsedMs=412 pid=1 uptime=1')]),
        'E_NO_MARKER', 'other host lines are not evidence that a measurement happened');
    assert.equal(dumpErrorOf([hilog(goodLog().split('\n')[0])]), null,
        'a real set is not an error before judging - the slots decide that');
});

test('host-events.md v9: the evidence header carries a full ISO-8601 UTC instant, not just the day', () => {
    // v9 §Format: `at` is ISO-8601 UTC ending in `Z`, and the reader treats it as an opaque string.
    // The defect this pins: the command used to write `2026-11-23`, which cannot say which of the
    // day's runs a set of readings came from - and the evidence exists to answer exactly that.
    const fixed = new Date('2026-11-23T02:41:02.123Z');
    assert.equal(evidenceTimestamp(fixed), '2026-11-23T02:41:02.123Z', 'seconds, milliseconds and Z');
    assert.match(evidenceTimestamp(fixed), /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/,
        'the shape the contract shows');
    assert.notEqual(evidenceTimestamp(fixed), '2026-11-23', 'a day is not an instant');
    assert.match(evidenceTimestamp(), /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/,
        'and the clock the command actually uses answers in the same shape');
});

// ---------------------------------------------------------------------------
// the contract's named errors for a checkout that cannot be measured at all
// (host-events.md v9 §Calls: one error name, one condition)
// ---------------------------------------------------------------------------

test('v9 §Calls: E_NO_BUNDLE is the web bundle or the token table missing - and nothing else', (t) => {
    const root = mkdtempSync(join(tmpdir(), 'm0-t01-bundle-'));
    t.after(() => rmSync(root, { recursive: true, force: true }));

    // Nothing built yet: the first condition the contract names under that name.
    let problem = checkoutProblemOf(root);
    assert.equal(problem.code, 'E_NO_BUNDLE');
    assert.match(problem.message, /rawfile[\\/]standalone/, 'the message names the missing path');
    assert.match(problem.message, /build-hap\.mjs/, 'and says how to make it');

    // Bundle there, token table not: still E_NO_BUNDLE, naming the second condition.
    mkdirSync(join(root, 'entry', 'src', 'main', 'resources', 'rawfile', 'standalone'), { recursive: true });
    problem = checkoutProblemOf(root);
    assert.equal(problem.code, 'E_NO_BUNDLE');
    assert.match(problem.message, /spec[\\/]tokens\.json/);

    // Both there: no problem, and no `ENOENT` stack between the two checks.
    mkdirSync(join(root, 'compatibility', 'spec'), { recursive: true });
    writeFileSync(join(root, 'compatibility', 'spec', 'tokens.json'),
        JSON.stringify({ schema: 1, unit: 'css-px', tokens: [] }), 'utf8');
    assert.equal(checkoutProblemOf(root), null, 'a measurable checkout reports nothing');

    // A table this build cannot read is the other name the contract gives, never E_NO_BUNDLE.
    writeFileSync(join(root, 'compatibility', 'spec', 'tokens.json'), '{ not json', 'utf8');
    assert.equal(checkoutProblemOf(root).code, 'E_UNKNOWN_SCHEMA', 'not JSON is not a missing file');
    writeFileSync(join(root, 'compatibility', 'spec', 'tokens.json'),
        JSON.stringify({ schema: 2, tokens: [] }), 'utf8');
    assert.equal(checkoutProblemOf(root).code, 'E_UNKNOWN_SCHEMA');
});

test('v9 §Calls: a manifest that cannot name the bundle is not E_NO_BUNDLE', (t) => {
    const root = mkdtempSync(join(tmpdir(), 'm0-t01-manifest-'));
    t.after(() => rmSync(root, { recursive: true, force: true }));

    assert.equal(bundleNameOf(root), null, 'no AppScope/app.json5 at all - no stack, just null');
    mkdirSync(join(root, 'AppScope'), { recursive: true });
    writeFileSync(join(root, 'AppScope', 'app.json5'), '{ "app": { } }', 'utf8');
    assert.equal(bundleNameOf(root), null, 'a manifest with no bundleName in it');
    writeFileSync(join(root, 'AppScope', 'app.json5'),
        '{ "app": { "bundleName": "com.leo50896.triliumnotes", "versionName": "0.1.0" } }', 'utf8');
    assert.equal(bundleNameOf(root), 'com.leo50896.triliumnotes', 'and the real manifest answers the real name');
});

// ---------------------------------------------------------------------------
// the evidence file: `host-events.md` §Format, carrier 3, and the DoD's own key list
// ---------------------------------------------------------------------------

test('DoD 5: measure.json carries the ten things the DoD names, and nothing it does not', () => {
    const at = evidenceTimestamp(new Date('2026-11-23T02:41:02.123Z'));
    const evidence = buildEvidence({
        command: 'node compatibility/measure/measure-device.mjs --write C:/tmp/measure.json',
        at: at,
        device: '127.0.0.1:5555',
        bundle: 'com.leo50896.triliumnotes',
        hap: 'entry/build/default/outputs/default/entry-default-signed.hap',
        manifest: { sha256: 'a'.repeat(64), packedFiles: 2570, packedBytes: 110944321 },
        git: 'deadbeef',
        readings: parseLines(goodLog()),
        verdict: judge(parseLines(goodLog()), tokens),
        rawLines: filterEvidenceLines(goodLog().split('\n'))
    });
    assert.deepEqual(Object.keys(evidence).sort(), [
        'at', 'bundle', 'command', 'derived', 'device', 'git', 'hap', 'manifest', 'raw', 'runs_identical',
        'schema', 'slots'
    ], 'the DoD list plus schema and bundle, which the contract\'s carrier 3 also carries');
    assert.equal(evidence.schema, 1);
    assert.equal(evidence.at, '2026-11-23T02:41:02.123Z',
        'host-events.md v9: carried verbatim, an opaque ISO-8601 UTC string');
    assert.equal(evidence.runs_identical, true);
    assert.equal(Object.keys(evidence.slots).length, 13, 'every judged slot reaches the file');
    assert.deepEqual(evidence.slots['tree.row-height'], { value: '48px', expect: '48px', ok: true });
    assert.equal(evidence.manifest['packed-files'], 2570, 'the counts keep the manifest\'s own key names');
    assert.equal(evidence.manifest['packed-bytes'], 110944321);
    assert.match(evidence.manifest.sha256, /^[0-9a-f]{64}$/,
        'lowercase: a PowerShell Get-FileHash answer is uppercase and has to be turned down');
    assert.deepEqual(evidence.derived, { 'bottombar.button-box': '38px' },
        'pane-size - 2 x button-margin, printed and never asserted (tokens-spec.md §Data and consistency)');
    assert.equal(Array.isArray(evidence.raw), true, 'the filtered lines themselves, not a path to a second file');
    assert.ok(evidence.raw.length > 0);
    assert.equal(evidence.raw.every((line) => !line.includes('loadUrl')), true, 'the whitelist held');
});

test('DoD 5: the manifest facts are read out of the real manifest and its hash is lowercase', () => {
    const facts = readManifestFacts(resolve(repoRoot, 'compatibility', 'dist-manifest.sha256'));
    assert.match(facts.sha256, /^[0-9a-f]{64}$/, 'a sha256 in lowercase hex');
    assert.equal(facts.sha256, facts.sha256.toLowerCase());
    assert.ok(Number.isInteger(facts.packedFiles) && facts.packedFiles > 0, 'packed-files is a count');
    assert.ok(Number.isInteger(facts.packedBytes) && facts.packedBytes > 0, 'packed-bytes is a count');
});
