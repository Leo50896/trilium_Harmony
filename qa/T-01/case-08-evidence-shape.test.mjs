// QA case C-08 - task T-01, DoD items 5 and 6 ("证据：--write <path> 写出 measure.json（含
// command/at（ISO-8601 UTC）/device/hap/manifest/git/runs_identical/slots/derived/raw（行数组）/
// 无 gate 键）；raw 只来自 [MEASURE] 一族" and "raw 里除 page（只到 path）外无任何 URL、无笔记标题、
// 无搜索词、无同步服务器地址"), wording in `docs/tasks/tasks.md` T-01's DoD section.
// Proves: the sealed `docs/evidence/M0/measure.json` has the carrier-3 shape of `host-events.md` v9 -
// the documented key set, no `gate` key, `at` as an ISO-8601 UTC instant, and a `raw` array whose
// lines come from the `[MEASURE]` family alone and cannot carry a note title, a search word or any
// URL other than the page's own origin+path.
//
// Read out of the documents, not out of the code:
//  - `host-events.md` v9 §Format "载体 3": the key list, `raw` is an array of lines, no `gate` key,
//    `derived` is printed and never asserted, and `"at": "2026-11-23T02:41:02.000Z"` with the rule
//    "`at` 同样是 ISO-8601 UTC（`Z`）".
//  - `host-events.md` v9 §Rules: the evidence whitelist is a CLOSED set - `[MEASURE]` lines as they
//    are, and nothing else; `[MEASURE-DIAG]*`, `[MEASURE-TOKENS]` and `[MEASURE-ERROR]` never enter.
//  - §Format carrier 1: the five line shapes, and the field vocabulary they are made of.
//
// No device, no build, no network: the evidence file is read and judged.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, '..', '..');
const EVIDENCE_PATH = resolve(repoRoot, 'docs', 'evidence', 'M0', 'measure.json');
const evidence = JSON.parse(readFileSync(EVIDENCE_PATH, 'utf8'));

/** The keys `host-events.md` v9 §Format "载体 3" pins, in the order it shows them. */
const REQUIRED_KEYS = ['schema', 'command', 'at', 'device', 'bundle', 'hap', 'manifest', 'git',
    'runs_identical', 'slots', 'derived', 'raw', 'raw_file'];

/**
 * The field vocabulary of carrier 1: `v`, `run`, `page`, then the four line shapes' own fields.
 *
 * A closed set on purpose. A field outside it is a field nobody defined, and the ones that would
 * leak are exactly the ones that are not here: `url=`, `selector=`, `obs=`, `title=`, `server=`.
 */
const FIELD_NAMES = new Set(['v', 'run', 'page', 'slot', 'value', 'unit', 'state', 'reason', 'hits',
    'check', 'ok', 'detail', 'summary', 'slots', 'absent', 'paged', 'ms']);

/** Splits one `k=v` line the contract's way: whitespace, then each token at its FIRST `=` only. */
function fieldsOf(text) {
    const fields = {};
    for (const token of String(text).split(/\s+/)) {
        if (token.length === 0) {
            continue;
        }
        const at = token.indexOf('=');
        if (at < 0) {
            fields[token] = '';
            continue;
        }
        fields[token.substring(0, at)] = token.substring(at + 1);
    }
    return fields;
}

test('T-01 DoD 5: measure.json has the carrier-3 key set and no gate key', () => {
    assert.equal(typeof evidence, 'object', 'the evidence is one JSON object');
    const keys = Object.keys(evidence);
    for (const name of ['command', 'at', 'device', 'hap', 'manifest', 'git', 'runs_identical', 'slots', 'derived', 'raw']) {
        assert.ok(keys.includes(name), 'the evidence carries ' + name + ' (T-01 DoD 5)');
    }
    for (const name of keys) {
        assert.ok(REQUIRED_KEYS.includes(name),
            'key ' + JSON.stringify(name) + ' is not one host-events.md v9 §Format "载体 3" defines;'
            + ' the shape is a closed list, and `gate` is the one key that must never appear');
    }
    assert.equal(Object.hasOwn(evidence, 'gate'), false, 'no gate key: it lives in the private file only');
    // `raw_file` is optional (§Format: "缺省不写"), so only the presence of the rest is pinned.

    assert.match(String(evidence.git), /^[0-9a-f]{40}$/, 'git is a full commit id');
    assert.equal(evidence.runs_identical, true, 'the sealed set is one load measured twice, and the two agree');
    assert.equal(typeof evidence.hap, 'string', 'hap is the path the readings came from');
    assert.ok(evidence.hap.length > 0, 'hap is not empty');
    assert.equal(typeof evidence.device, 'string', 'device names the device that answered');
    assert.ok(evidence.device.length > 0, 'device is not empty');
    assert.ok(Array.isArray(evidence.raw), 'raw is an array of lines, not one blob');

    // `manifest` is recorded, never asserted (§Rules: 只记录、不断言 qua values).
    assert.equal(typeof evidence.manifest, 'object', 'manifest is the recorded manifest facts');
    assert.match(String(evidence.manifest.sha256), /^[0-9a-f]{64}$/, 'manifest.sha256 is a lowercase sha256');
    for (const name of ['packed-files', 'packed-bytes']) {
        assert.equal(typeof evidence.manifest[name], 'number', 'manifest carries ' + name);
    }

    // `derived` is printed, never asserted: only its presence is checked here.
    assert.equal(typeof evidence.derived, 'object', 'derived is present');

    // `slots` is the derived per-slot summary: one entry per token, each with value/expect/ok.
    const names = Object.keys(evidence.slots);
    assert.equal(names.length, 13, 'slots holds the thirteen tokens of the table, got ' + names.length);
    for (const name of names) {
        const slot = evidence.slots[name];
        for (const field of ['value', 'expect', 'ok']) {
            assert.ok(Object.hasOwn(slot, field), 'slots[' + name + '] carries ' + field);
        }
    }
});

test('T-01 DoD 5: raw comes from the [MEASURE] family alone', () => {
    const lines = evidence.raw;
    assert.equal(lines.length, 35, 'one finished load is one set of 35 lines, got ' + lines.length);

    const otherFamily = /\[MEASURE-DIAG\]|\[MEASURE-TOKENS\]|\[MEASURE-ERROR\]|\[APP\]|\[HTTP\]|\[PROBE\]|\[HOSTDELIVER\]/;
    for (const line of lines) {
        assert.equal(typeof line, 'string', 'every element of raw is a line of text');
        assert.ok(line.startsWith('[MEASURE] '),
            'a raw line starts with the marker and nothing else (host-events.md §Rules closed whitelist): ' + line);
        assert.equal(otherFamily.test(line), false,
            'no diagnostic family, no [APP]/[HTTP]/[PROBE]/[HOSTDELIVER] line enters the evidence: ' + line);
    }

    // Every field is one of the seventeen the contract defines; a field nobody defined is a leak
    // waiting to happen, and this is the closed list that keeps `selector=`/`url=`/`obs=` out.
    const kinds = { slot: 0, check: 0, summary: 0 };
    for (const line of lines) {
        const fields = fieldsOf(line.substring('[MEASURE] '.length));
        for (const name of Object.keys(fields)) {
            assert.ok(FIELD_NAMES.has(name), 'field ' + JSON.stringify(name) + ' is not in carrier 1\'s vocabulary: ' + line);
        }
        assert.equal(fields.v, '1', 'v is 1 on every line - a different value means the contract changed');
        assert.ok(fields.run === '1' || fields.run === '2', 'run is 1 or 2, got ' + JSON.stringify(fields.run));
        if (Object.hasOwn(fields, 'summary')) {
            kinds.summary++;
            continue;
        }
        if (Object.hasOwn(fields, 'check')) {
            kinds.check++;
            assert.ok(fields.ok === 'true' || fields.ok === 'false', 'a check line carries ok=true|false');
            continue;
        }
        kinds.slot++;
    }
    assert.deepEqual(kinds, { slot: 26, check: 8, summary: 1 },
        '13 slot lines x 2 passes + 4 check lines x 2 passes + 1 summary (host-events.md §Delivery)');
});

test('T-01 DoD 6: the only URL in raw is the page\'s own origin+path', () => {
    const pages = new Set();
    for (const line of evidence.raw) {
        const fields = fieldsOf(line.substring('[MEASURE] '.length));
        const urls = line.match(/[a-z]+:\/\/\S+/gi) ?? [];

        // A `check=` line carries no `page` at all (host-events.md §Format), so it has no URL either.
        if (Object.hasOwn(fields, 'check')) {
            assert.equal(urls.length, 0, 'a check line carries no URL: ' + line);
            continue;
        }
        assert.equal(typeof fields.page, 'string', 'every slot and summary line names the page it was measured on: ' + line);
        pages.add(fields.page);

        // One URL per line, and it is the `page` field's own value.
        assert.equal(urls.length, 1, 'exactly one URL per line, and none beyond the page: ' + line);
        assert.equal(urls[0], fields.page, 'the only URL is the page field itself: ' + line);

        // "page 只到 path": no query, no fragment, an origin and a path.
        assert.equal(fields.page.includes('?'), false, 'page carries no query string: ' + fields.page);
        assert.equal(fields.page.includes('#'), false, 'page carries no fragment: ' + fields.page);
        assert.match(fields.page, /^http:\/\/(127\.0\.0\.1|localhost|\[::1\]):\d+\/\S+$/,
            'page is this app\'s own loopback origin plus the path, not a sync server: ' + fields.page);

        // The fields that do carry user data in the device log are not in the evidence at all.
        for (const forbidden of ['selector=', 'url=', 'obs=', 'token=', 'launch=']) {
            assert.equal(line.includes(forbidden), false,
                'the evidence keeps no ' + forbidden.slice(0, -1) + ' field: ' + line);
        }
    }
    assert.equal(pages.size, 1, 'one page per set, got ' + pages.size);
});

test('T-01 DoD 5: at is an ISO-8601 UTC instant', () => {
    // host-events.md v9 §Format: "`at` 同样是 ISO-8601 UTC（`Z`）", and the sample is
    // "2026-11-23T02:41:02.000Z". T-01 DoD item 5 says the same in three words: at（ISO-8601 UTC）.
    //
    // The diagnosis rides in the message on purpose. There are two ways a red here could be
    // answered - change the instant, or change the rule - and one way that must never be taken:
    // hand-editing the sealed evidence so it merely *looks* like what the command wrote. So the
    // case also reads the one line that produces `at` and says whether it keeps the instant.
    const at = String(evidence.at);
    let producer = '(measure-device.mjs could not be read)';
    try {
        const source = readFileSync(resolve(repoRoot, 'compatibility', 'measure', 'measure-device.mjs'), 'utf8');
        producer = /toISOString\(\)\s*\.slice\(/.test(source)
            ? 'compatibility/measure/measure-device.mjs truncates the instant to a date (`toISOString().slice(...)`),'
                + ' so re-running the command would write the same shape again'
            : 'compatibility/measure/measure-device.mjs keeps the whole instant, so only the sealed file is behind';
    } catch (error) {
        producer = 'compatibility/measure/measure-device.mjs could not be read: ' + error.message;
    }

    assert.match(at, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,9})?Z$/,
        'at must be an ISO-8601 UTC instant ending in Z (host-events.md v9 carrier 3: "at 同样是'
        + ' ISO-8601 UTC（Z）"; T-01 DoD item 5: "at（ISO-8601 UTC）"). The sealed evidence says '
        + JSON.stringify(at) + ' - a bare calendar date, with no time and no UTC designator. '
        + 'Producer: ' + producer + '.');
    assert.ok(Number.isFinite(Date.parse(at)), 'at parses as a date-time, not as free text');
});
