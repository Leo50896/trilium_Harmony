/**
 * The PC's half of `docs/design/api/host-events.md`: read the `[MEASURE]` lines off a device and
 * judge them against `compatibility/spec/tokens.json`.
 *
 * Two jobs, and they are separate on purpose:
 *
 *  - `parseLines()` turns the text a device produced into readings. It never compares anything, so
 *    a parsing bug can be seen on its own instead of hiding inside a verdict.
 *  - `judge()` compares readings with the table. This is the ONLY place a measurement is normalised
 *    or rounded (`tokens-spec.md` §Format): the publisher writes the raw `getComputedStyle` string
 *    and the normalisation order is unit first, then `Number()`, then `Math.round`. Reversed, every
 *    length reads as `NaN` - `Number('48px')` - and every geometry slot goes red for the wrong
 *    reason.
 *
 * `filterEvidenceLines()` is the closed whitelist of `host-events.md` §Rules. It exists because the
 * device log carries the page's URL, note titles and search words: evidence that keeps whole lines
 * is evidence that leaks them, and the whitelist is a closed set - a line that is not one of the
 * three shapes is not kept "as it is", it is not kept at all.
 *
 * No device, no build and no network in here: `qa/T-01/page-report.test.mjs` drives every branch.
 */

/** The marker the publisher writes and every reader filters on (`host-events.md` §Format). */
const MARKER = '[MEASURE] ';

/** The two units v1 defines. `kind` decides which one a token uses, never the line itself. */
const UNIT_CSS_PX = 'css-px';
const UNIT_RGB = 'rgb';

/**
 * Splits one `k=v` line into fields.
 *
 * The contract's own rule: split on whitespace, then each token at its FIRST `=` only, because a
 * value may contain `=` and may not contain a space (`host-events.md` §Ease of use). A line is not
 * JSON and must never be `JSON.parse`d.
 *
 * A token with no `=` at all is kept as a bare field with an empty value: the summary line says
 * `summary slots=<ok>/<total> …`, where `summary` is the word that marks the line and the counts
 * follow it.
 */
function fieldsOf(text) {
    const fields = {};
    for (const token of text.split(/\s+/)) {
        if (token.length === 0) {
            continue;
        }
        const at = token.indexOf('=');
        if (at < 0) {
            fields[token] = '';
            continue;
        }
        if (at > 0) {
            fields[token.substring(0, at)] = token.substring(at + 1);
        }
    }
    return fields;
}

/** The `[MEASURE] …` part of a hilog line, or `null` when the line is not ours. */
function measurePart(line) {
    const at = line.indexOf(MARKER);
    if (at < 0) {
        return null;
    }
    return line.substring(at);
}

/**
 * Reads `[MEASURE]` lines into readings.
 *
 * Returns `{ page, runs, checks, summary, count }`:
 *  - `runs` is one entry per `run=` value, ascending, each with `slots` (value lines),
 *    `absent` (guard matched nothing) and `present` (guard matched something) keyed by slot name;
 *  - `checks` is every `check=` line, in the order it arrived;
 *  - `summary` is the one `summary=` line, or `null` when the set is incomplete;
 *  - `count` is how many `[MEASURE]` lines were seen, so a caller can tell 35 from 20.
 *
 * A slot that arrives twice keeps the last one for the same `run` (`host-events.md` §Delivery: the
 * highest `run` wins, and within one `run` the last line wins); duplicates are counted by the
 * caller, not silently merged away here.
 */
export function parseLines(text) {
    const runs = new Map();
    const checks = [];
    let summary = null;
    let page = '';
    let count = 0;

    const runFor = (number) => {
        if (!runs.has(number)) {
            runs.set(number, { run: number, slots: {}, absent: {}, present: {} });
        }
        return runs.get(number);
    };

    for (const line of String(text === undefined || text === null ? '' : text).split(/\r?\n/)) {
        const part = measurePart(line);
        if (part === null) {
            continue;
        }
        const fields = fieldsOf(part);
        const number = Number(fields.run);
        if (!Number.isFinite(number)) {
            continue;
        }
        count++;
        if (typeof fields.page === 'string' && page === '') {
            page = fields.page;
        }
        const run = runFor(number);
        if (typeof fields.slot === 'string') {
            const name = fields.slot;
            if (typeof fields.value === 'string') {
                run.slots[name] = { value: fields.value, unit: fields.unit === undefined ? '' : fields.unit };
            } else if (fields.state === 'present') {
                delete run.absent[name];
                run.present[name] = { hits: Number(fields.hits) };
            } else if (fields.state === 'absent') {
                delete run.present[name];
                run.absent[name] = { reason: fields.reason === undefined ? '' : fields.reason };
            }
        } else if (typeof fields.check === 'string') {
            checks.push({
                run: number,
                item: fields.check,
                ok: fields.ok === 'true',
                detail: fields.detail === undefined ? '' : fields.detail
            });
        } else if (Object.hasOwn(fields, 'summary')) {
            const parts = String(fields.slots === undefined ? '' : fields.slots).split('/');
            summary = {
                run: number,
                slots: Number(parts[0]),
                total: Number(parts[1]),
                absent: Number(fields.absent),
                paged: Number(fields.paged),
                ms: Number(fields.ms)
            };
        }
    }

    return {
        page: page,
        runs: [...runs.values()].sort((left, right) => left.run - right.run),
        checks: checks,
        summary: summary,
        count: count
    };
}

/** `#rrggbb`, `rgb(r, g, b)` and `rgba(...)` all come out as `rgb(r,g,b)`; spaces go. */
function rgbOf(raw) {
    const text = String(raw === undefined || raw === null ? '' : raw).replace(/\s+/g, '');
    const hex = /^#([0-9a-f]{6})$/i.exec(text);
    if (hex !== null) {
        const value = Number.parseInt(hex[1], 16);
        return 'rgb(' + ((value >> 16) & 0xff) + ',' + ((value >> 8) & 0xff) + ',' + (value & 0xff) + ')';
    }
    const fn = /^rgba?\(([^)]*)\)$/i.exec(text);
    if (fn !== null) {
        const parts = fn[1].split(',');
        if (parts.length >= 3) {
            // The alpha channel is dropped: the contract's normalised shape is `rgb(r,g,b)`, and none
            // of the three v1 colour slots measures a translucent surface.
            return 'rgb(' + parts[0] + ',' + parts[1] + ',' + parts[2] + ')';
        }
    }
    return text;
}

/**
 * One measurement, normalised the way `tokens-spec.md` §Format fixes the order: by unit first,
 * then `Number()`, then `Math.round` to one px. A colour is compared as its `rgb(r,g,b)` string -
 * `Number()` on a colour is `NaN`, and that is why the two units do not share a representation.
 */
function measureValue(unit, raw) {
    const text = String(raw === undefined || raw === null ? '' : raw);
    if (unit === UNIT_CSS_PX) {
        const withoutUnit = text.endsWith('px') ? text.substring(0, text.length - 2) : text;
        const number = Number(withoutUnit);
        return { kind: UNIT_CSS_PX, number: number, text: text };
    }
    if (unit === UNIT_RGB) {
        return { kind: UNIT_RGB, number: Number.NaN, text: rgbOf(text) };
    }
    return null;
}

/** Whether a measured value satisfies a token's expectation. */
function satisfies(spec, measured, expected, tolerance) {
    if (measured.kind === UNIT_RGB) {
        return measured.text === expected.text;
    }
    if (!Number.isFinite(measured.number) || !Number.isFinite(expected.number)) {
        return false;
    }
    const actual = Math.round(measured.number);
    const wanted = Math.round(expected.number);
    if (spec === 'at-least') {
        return actual >= wanted - tolerance;
    }
    return Math.abs(actual - wanted) <= tolerance;
}

/**
 * Compares readings with the table.
 *
 * Returns `{ ok, runsIdentical, findings, rows }`. A finding names the slot and carries
 * `{ code, slot, expect, actual, message }`, which is exactly what a terminal row needs to say
 * "this slot, this expectation, this reading" - the three facts the DoD asks a red run to print.
 */
export function judge(readings, tokens) {
    const findings = [];
    const rows = [];
    const runs = readings.runs === undefined ? [] : readings.runs;
    const first = runs.length > 0 ? runs[0] : { slots: {}, absent: {}, present: {} };
    const last = runs.length > 0 ? runs[runs.length - 1] : first;

    const known = new Map();
    for (const token of tokens) {
        known.set(token.name, token);
    }

    // Every slot the device published has to exist in the table; a name nobody defined is a typo
    // in one of the two, and neither side may guess which.
    for (const run of runs) {
        for (const name of Object.keys(run.slots)) {
            if (!known.has(name)) {
                findings.push({ code: 'E_UNKNOWN_SLOT', slot: name, expect: '(any token)', actual: 'slot=' + name,
                    message: 'the table has no token named ' + name });
            }
        }
    }

    for (const token of tokens) {
        const measure = token.measure === undefined ? {} : token.measure;
        const expect = measure.expect === undefined ? 'equals' : measure.expect;
        const tolerance = measure.tolerancePx === undefined ? 0 : measure.tolerancePx;
        const slot = last.slots === undefined ? undefined : last.slots[token.name];
        const absent = last.absent === undefined ? undefined : last.absent[token.name];
        const present = last.present === undefined ? undefined : last.present[token.name];

        if (expect === 'absent') {
            const wanted = 'state=absent reason=' + (measure.reason === undefined ? '' : measure.reason);
            if (present !== undefined) {
                // "Printing absent is not a green" cuts both ways (PRD v4 C-1): a guard that came
                // BACK is a red, because the element it guards has arrived and nobody gave it a
                // token.
                findings.push({ code: 'E_ABSENT_GUARD', slot: token.name, expect: wanted,
                    actual: 'state=present hits=' + present.hits,
                    message: 'the element ' + token.name + ' guards is on the page again; give it a token' });
                rows.push({ slot: token.name, expect: wanted, actual: 'state=present hits=' + present.hits, ok: false });
                continue;
            }
            if (absent === undefined) {
                findings.push({ code: 'E_TOKEN_MISMATCH', slot: token.name, expect: wanted, actual: '(no line)',
                    message: 'no line for the guard ' + token.name });
                rows.push({ slot: token.name, expect: wanted, actual: '(no line)', ok: false });
                continue;
            }
            const actualText = 'state=absent reason=' + absent.reason;
            if (absent.reason !== (measure.reason === undefined ? '' : measure.reason)) {
                findings.push({ code: 'E_ABSENT_GUARD', slot: token.name, expect: wanted, actual: actualText,
                    message: 'the guard is absent for a reason the table does not name' });
                rows.push({ slot: token.name, expect: wanted, actual: actualText, ok: false });
                continue;
            }
            rows.push({ slot: token.name, expect: wanted, actual: actualText, ok: true });
            continue;
        }

        const expectedUnit = token.kind === 'color' ? UNIT_RGB : UNIT_CSS_PX;
        const expected = measureValue(expectedUnit, token.value);
        if (slot === undefined) {
            findings.push({ code: 'E_TOKEN_MISMATCH', slot: token.name, expect: token.value, actual: '(no line)',
                message: 'no line for the slot ' + token.name });
            rows.push({ slot: token.name, expect: token.value, actual: '(no line)', ok: false });
            continue;
        }
        const measured = measureValue(slot.unit, slot.value);
        if (measured === null || slot.unit !== expectedUnit) {
            findings.push({ code: 'E_UNIT', slot: token.name, expect: expectedUnit,
                actual: slot.unit === '' ? '(no unit)' : slot.unit,
                message: 'the unit of ' + token.name + ' is not one this table can compare' });
            rows.push({ slot: token.name, expect: token.value, actual: slot.value, ok: false });
            continue;
        }
        const ok = satisfies(expect, measured, expected, tolerance);
        const actualText = slot.unit === UNIT_RGB ? measured.text : slot.value;
        rows.push({ slot: token.name, expect: token.value, actual: actualText, ok: ok });
        if (!ok) {
            findings.push({ code: 'E_TOKEN_MISMATCH', slot: token.name, expect: token.value, actual: actualText,
                message: expect === 'at-least'
                    ? token.name + ' is below its floor of ' + token.value
                    : token.name + ' is not ' + token.value });
        }
    }

    // R1's second half: one load measured twice has to answer the same strings. A difference means
    // the page moved between the passes (an animation, a lazy font), which is a failure and not
    // noise (`host-events.md` §Data and consistency). Fewer than two passes proves nothing at all -
    // a gate that timed out measured nothing, and "no passes differ" is not "they matched".
    let runsIdentical = runs.length >= 2;
    if (first !== last) {
        const names = new Set([...Object.keys(first.slots), ...Object.keys(last.slots),
            ...Object.keys(first.absent), ...Object.keys(last.absent),
            ...Object.keys(first.present), ...Object.keys(last.present)]);
        for (const name of names) {
            const before = first.slots[name] === undefined
                ? (first.absent[name] === undefined
                    ? (first.present[name] === undefined ? '(no line)' : 'state=present hits=' + first.present[name].hits)
                    : 'state=absent reason=' + first.absent[name].reason)
                : first.slots[name].value;
            const after = last.slots[name] === undefined
                ? (last.absent[name] === undefined
                    ? (last.present[name] === undefined ? '(no line)' : 'state=present hits=' + last.present[name].hits)
                    : 'state=absent reason=' + last.absent[name].reason)
                : last.slots[name].value;
            if (before !== after) {
                runsIdentical = false;
                findings.push({ code: 'E_RUNS_DIFFER', slot: name, expect: before, actual: after,
                    message: 'run 1 and run 2 disagree on ' + name + '; the page moved between the passes' });
            }
        }
    }

    return { ok: findings.length === 0, runsIdentical: runsIdentical, findings: findings, rows: rows };
}

/** The fields `host-events.md` §Rules allows out of an `[APP] page` line, in the order it lists them. */
const APP_PAGE_FIELDS = ['n', 'segment', 'elapsedMs', 'pid', 'uptime'];

/**
 * The closed whitelist of `host-events.md` §Rules.
 *
 * Three shapes survive, and each one keeps only the fields the contract names:
 *  - `[MEASURE]` lines, as they are - they carry one URL, already cut at the path;
 *  - `[APP] page` lines, reduced to `n`, `segment`, `elapsedMs`, `pid`, `uptime` (`page=` and
 *    `obs=` are dropped: the first is a URL, the second is whatever the page was showing);
 *  - `[HTTP] loopback entry` lines, reduced to `port=`.
 *
 * Everything else is dropped, with no "kept as it is" exception: `[HTTP] loadUrl attempt=<n> <url>`
 * and `[HTTP] page end ignored … url=` carry a URL, `[APP] http` and `[PROBE]`/`[HOSTDELIVER]` carry
 * request detail. A whitelist with an exception is not a whitelist.
 */
export function filterEvidenceLines(lines) {
    const kept = [];
    for (const line of Array.isArray(lines) ? lines : []) {
        const text = String(line === undefined || line === null ? '' : line);
        const measurement = measurePart(text);
        if (measurement !== null) {
            kept.push(measurement);
            continue;
        }
        const appAt = text.indexOf('[APP] page ');
        if (appAt >= 0) {
            const fields = fieldsOf(text.substring(appAt + '[APP] page '.length));
            const parts = [];
            for (const name of APP_PAGE_FIELDS) {
                if (typeof fields[name] === 'string') {
                    parts.push(name + '=' + fields[name]);
                }
            }
            kept.push('[APP] page ' + parts.join(' '));
            continue;
        }
        const loopbackAt = text.indexOf('[HTTP] loopback entry');
        if (loopbackAt >= 0) {
            const fields = fieldsOf(text.substring(loopbackAt + '[HTTP] loopback entry'.length));
            if (typeof fields.port === 'string') {
                kept.push('[HTTP] loopback entry port=' + fields.port);
            }
            continue;
        }
    }
    return kept;
}
