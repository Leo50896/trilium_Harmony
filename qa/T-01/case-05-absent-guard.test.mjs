// QA case C-05 - task T-01, DoD item 2 ("expect: absent 的两条：命中 0 个写
// state=absent reason=not-at-v0-1-0；命中 >=1 个写 state=present hits=<n> 并由判定方红
// (E_ABSENT_GUARD)；不参与值相等比较"), wording in `docs/tasks/tasks.md` T-01's DoD section.
// Proves: the two `expect: absent` guards publish the right line for both hit counts, the judge
// reddens only the "the element came back" case with E_ABSENT_GUARD, and the token's own `value`
// takes no part in that verdict.
//
// Written from `docs/design/api/host-events.md` v9 (the line shapes) and
// `docs/design/api/tokens-spec.md` (kind -> unit), not from the code: the shapes asserted below are
// the contract's own samples.
//
// The measured page is a two-penny stand-in for `document`/`getComputedStyle`, because
// `buildMeasureScript()` is the exact JavaScript the host hands to ArkWeb: running that script text
// against a stand-in is what makes the hit count, the answer, `parseMeasureAnswer`,
// `renderMeasureLines` and `judge` one chain instead of five opinions. No device, no build, no
// network, no file written anywhere.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
    MEASURE_MARKER,
    buildMeasureScript,
    checkRowFor,
    gateFactsOf,
    pageOf,
    parseMeasureAnswer,
    renderMeasureLines,
    selfChecks
} from '../../entry/src/main/ets/core/page-report.ts';
import { judge, parseLines } from '../../compatibility/measure/judge.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, '..', '..');
const tokens = JSON.parse(readFileSync(resolve(repoRoot, 'compatibility', 'spec', 'tokens.json'), 'utf8')).tokens;

const PAGE_URL = 'http://127.0.0.1:19281/index.html?mobile';
const PAGE = pageOf(PAGE_URL);

/** The two guards of `tokens.json` whose `measure.expect` is `absent`. */
const GUARDS = [
    { name: 'home.segment-row', selector: 'body.mobile .tn-home-tabs', reason: 'not-at-v0-1-0' },
    { name: 'home.count-band', selector: 'body.mobile .tn-home-status', reason: 'not-at-v0-1-0' }
];

/** What the stand-in page answers for the eleven value slots: the readings of the dark theme. */
const RENDERED = new Map([
    ['body.mobile .tn-tree-row', { props: { 'min-height': '48px' }, rect: { height: 48 } }],
    ['body.mobile .tn-tree-toggle', { props: { 'min-width': '44px' }, rect: { height: 44 } }],
    ['body.mobile .tn-indent-16', { props: { 'padding-inline-start': '16px' }, rect: { height: 0 } }],
    ['body.mobile #mobile-bottom-bar', {
        props: {
            '--launcher-pane-horiz-size': '54px',
            '--launcher-pane-horiz-button-margin': '8px',
            'padding-bottom': '12px',
            'border-top-color': 'rgb(69,69,69)'
        },
        rect: { height: 67.328125 }
    }],
    ['body.mobile', { props: { color: 'rgb(204,204,204)', 'background-color': 'rgb(36,36,36)' }, rect: {} }],
    ['document.documentElement', { props: { '--safe-area-inset-bottom': '0px' }, rect: {} }]
]);

const VIA_COLOURS = {
    '--main-text-color': 'rgb(204,204,204)',
    '--main-background-color': 'rgb(36,36,36)',
    '--main-border-color': 'rgb(69,69,69)'
};

const SAFE_AREA_VARS = ['--safe-area-inset-top', '--safe-area-inset-right', '--safe-area-inset-bottom', '--safe-area-inset-left'];

function styleOf(element) {
    const props = element.props === undefined ? {} : element.props;
    return {
        getPropertyValue(name) {
            return props[name] === undefined ? '' : props[name];
        },
        get color() {
            return props.color === undefined ? '' : props.color;
        }
    };
}

/**
 * A page that renders the tree (three `.tn-tree-row`), carries `body.mobile`, has every value slot
 * readable, and matches each guard `hits` times.
 */
function fakePage(hits) {
    const elementFor = (selector) => {
        const known = RENDERED.get(selector);
        if (known === undefined) {
            return null;
        }
        return {
            props: known.props,
            getBoundingClientRect() {
                return known.rect;
            }
        };
    };
    const document = {
        documentElement: elementFor('document.documentElement'),
        body: { classList: { contains: (name) => name === 'mobile' } },
        querySelector(selector) {
            return elementFor(selector);
        },
        querySelectorAll(selector) {
            if (selector === '.tn-tree-row') {
                return { length: 3 };
            }
            const guard = GUARDS.find((entry) => entry.selector === selector);
            return { length: guard === undefined ? 0 : hits };
        },
        createElement() {
            const probe = { props: {} };
            Object.defineProperty(probe, 'style', {
                value: {
                    set color(written) {
                        const via = /^var\((--[a-z0-9-]+)\)$/.exec(String(written));
                        probe.props.color = via === null ? String(written) : (VIA_COLOURS[via[1]] ?? '');
                    },
                    get color() {
                        return probe.props.color ?? '';
                    }
                }
            });
            return probe;
        }
    };
    return { document: document, getComputedStyle: styleOf };
}

/** One pass of the published script, run against the stand-in page. */
function runPass(page, run) {
    const script = buildMeasureScript(tokens, run);
    assert.equal(typeof script, 'string', 'buildMeasureScript returns the script text');
    const answer = new Function('document', 'getComputedStyle', 'return ' + script)(page.document, page.getComputedStyle);
    assert.equal(typeof answer, 'string', 'the script answers one string, never an object');
    return answer;
}

/** A whole finished load whose two passes ran against the same page, as the contract describes. */
function measure(hits) {
    const page = fakePage(hits);
    const runs = [1, 2].map((run) => parseMeasureAnswer(runPass(page, run), tokens));
    const report = {
        page: PAGE,
        gate: gateFactsOf(runs[0], 0),
        runs: runs,
        checks: runs.map((reading) => checkRowFor(reading, selfChecks({
            attached: true,
            bodyMobile: reading.bodyMobile,
            overlayRows: reading.overlayRows,
            safeAreaVars: reading.safeAreaVars
        }))),
        elapsedMs: 10274
    };
    const lines = renderMeasureLines(report);
    return { runs: runs, lines: lines, readings: parseLines(lines.join('\n')) };
}

function lineFor(guard, run, body) {
    return MEASURE_MARKER + ' v=1 run=' + run + ' page=' + PAGE + ' slot=' + guard.name + ' ' + body;
}

for (const guard of GUARDS) {
    test('T-01 DoD 2: ' + guard.name + ' with zero matches publishes state=absent and judges green', () => {
        const measured = measure(0);
        for (const run of [1, 2]) {
            const expected = lineFor(guard, run, 'state=absent reason=' + guard.reason);
            assert.ok(measured.lines.includes(expected),
                'the published line is the contract sample, character for character: ' + expected
                + '\npublished: ' + measured.lines.filter((line) => line.includes('slot=' + guard.name)).join(' | '));
        }
        assert.equal(measured.lines.some((line) => line.includes('state=present')), false,
            'a guard that matched nothing must not publish state=present');

        // The guard is answered by `state=`, so no `selector=` may ride along: the contract drops it.
        assert.equal(measured.lines.some((line) => line.includes('selector=')), false,
            'no line carries selector= (host-events.md v9 §Format)');

        const verdict = judge(measured.readings, tokens);
        assert.deepEqual(verdict.findings, [], 'the set is green, so no finding names a slot');
        const row = verdict.rows.find((entry) => entry.slot === guard.name);
        assert.ok(row !== undefined, 'the verdict has a row for ' + guard.name);
        assert.equal(row.ok, true, 'zero matches is the expected state');
        assert.equal(row.expect, 'state=absent reason=' + guard.reason, 'the expectation is the absent state');
        assert.equal(row.actual, 'state=absent reason=' + guard.reason, 'the reading is the absent state');
    });

    test('T-01 DoD 2: ' + guard.name + ' with one match publishes state=present hits=1 and is reddened as E_ABSENT_GUARD', () => {
        const measured = measure(1);
        for (const run of [1, 2]) {
            const expected = lineFor(guard, run, 'state=present hits=1');
            assert.ok(measured.lines.includes(expected),
                'a guard that matched publishes state=present hits=<n>: ' + expected
                + '\npublished: ' + measured.lines.filter((line) => line.includes('slot=' + guard.name)).join(' | '));
        }

        const verdict = judge(measured.readings, tokens);
        assert.equal(verdict.ok, false, 'the element the guard protects came back, so the set is red');

        const mine = verdict.findings.filter((finding) => finding.slot === guard.name);
        assert.equal(mine.length, 1, 'exactly one finding names ' + guard.name + ', got ' + JSON.stringify(mine));
        assert.equal(mine[0].code, 'E_ABSENT_GUARD', 'the finding has its own name, not a value mismatch');
        assert.equal(mine[0].actual, 'state=present hits=1', 'the finding carries the reading');
        assert.equal(mine[0].expect, 'state=absent reason=' + guard.reason, 'the finding carries the expectation');
        assert.ok(mine[0].message.includes(guard.name), 'the message names the slot: ' + mine[0].message);
        assert.equal(verdict.findings.some((finding) => finding.slot === guard.name && finding.code === 'E_TOKEN_MISMATCH'),
            false, 'a present guard is not a value comparison, so it must not be E_TOKEN_MISMATCH');

        const row = verdict.rows.find((entry) => entry.slot === guard.name);
        assert.equal(row.ok, false, 'the row is red');
        assert.equal(row.actual, 'state=present hits=1', 'the row prints the reading');
    });
}

test('T-01 DoD 2: the token value of the two guards takes no part in the verdict', () => {
    // "不参与值相等比较": change the two `value`s to anything and the verdict must be identical.
    const arbitrary = tokens.map((token) => (GUARDS.some((guard) => guard.name === token.name)
        ? { ...token, value: '999px' }
        : token));

    for (const hits of [0, 1]) {
        const measured = measure(hits);
        const real = judge(measured.readings, tokens);
        const changed = judge(measured.readings, arbitrary);
        assert.deepEqual(changed, real,
            'hits=' + hits + ': changing the guard tokens\' value to 999px must change nothing');
        for (const guard of GUARDS) {
            const row = changed.rows.find((entry) => entry.slot === guard.name);
            assert.equal(String(row.expect).includes('999px'), false,
                'the expectation of an absent guard is the state, never the token value: ' + row.expect);
        }
    }
});
