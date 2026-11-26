// Task: T-54 (job boot-segments) — DoD item 4 ("a segment nothing reached is not invented"): when the
// table is collected there is exactly one line per declared segment, a segment the run never reached
// says `state=absent reason=not-reached` and carries no `ms=`, nothing is ever written as `0`, and the
// four bad records — a name twice, a name outside the map, a moment that is not a number, and a
// `state=absent` that also carries a moment — are each refused with that segment's name in the refusal.
//
// What this case proves: the page's collector, driven through the real `install()` wiring over a full
// nine-status sequence on a fake page, writes the whole table and nothing but the table — one line per
// name, in the map's own order, with an honest absence where this run never arrived, and it refuses
// every bad record instead of letting it into the table.
//
// What it cannot prove: that these lines were ever printed by a phone (the DoD 6 cases read
// `docs/evidence/boot-segments/` for that), or that the nine status strings are upstream's own text
// (`qa/T-54/case-01-segments.test.mjs` pins the map on the packed artifact).
//
// The fake page fakes the browser, never the module under test: `install()` runs unmodified, exactly as
// the packed page loads it, and the record refusals are judged on the table this run really wrote.
//
// `QA_T54_OVERLAY` / `QA_T54_PARSER` point this case at copies of the two files it reads. That is how
// the red run recorded in the job folder's `red-15.md` breaks one behaviour at a time inside a
// throwaway folder under `%TEMP%`, instead of editing this repository: a red is only worth something if
// it was seen, and the copy is where a red is allowed to exist.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, '..', '..');

/** The page-side half: the recorder and the one observer the nine segments are read through. */
const OVERLAY = process.env.QA_T54_OVERLAY ||
    join(repoRoot, 'compatibility', 'overlay', 'standalone', '95-page-phases.js');

/** The host-side half: the place a record that says `state=absent` can exist at all, and is read. */
const PARSER = process.env.QA_T54_PARSER ||
    join(repoRoot, 'entry', 'src', 'main', 'ets', 'core', 'page-phases.ts');

/** The page the loopback server answers; the same value every `[MEASURE]` line of one load carries. */
const PAGE = 'http://127.0.0.1:19281/index.html';

/**
 * The segment this run never reaches, and the reason it is that one.
 *
 * Upstream writes "Setting up offline support…" only while the page is not yet controlled by the
 * service worker, so on every start after the first installation that status is never written and the
 * segment genuinely has no moment. The case skips exactly this one and nothing else: a run that reached
 * everything would leave criterion 2 with nothing to read.
 */
const NEVER_REACHED = 'splash-service-worker';

/**
 * The page clock at which upstream writes each status, for the eight segments this run does reach.
 *
 * Deliberately not the injected `performance.now()` default and not evenly spaced: a recorder that
 * wrote `now()` at render time, or that spaced the moments by a counter, answers something else here.
 * The values are the shape the real capture carries (one decimal), and they are all above 0, so a `0`
 * anywhere in the answer is a written value and not a boundary of this fixture.
 */
const MOMENT_OF = {
    'splash-worker-modules': 620.0,
    'splash-sqlite': 700.2,
    'splash-database': 760.5,
    'splash-core': 905.0,
    'splash-becca': 1020.4,
    'splash-application': 1130.3,
    'splash-interface': 1300.6,
    'splash-notes': 1500.2
};

/** One fresh module instance per case, so no case depends on the order another one ran in. */
async function loadPage(tag) {
    assert.equal(existsSync(OVERLAY), true,
        'the page side is missing: ' + OVERLAY + '. Without it no segment is observed and there is no ' +
        'table to collect');
    return import(pathToFileURL(OVERLAY).href + '?case=' + tag);
}

/** The collector that reads a table back: where a record that says `state=absent` can exist. */
async function loadParser() {
    assert.equal(existsSync(PARSER), true,
        'the host-side collector is missing: ' + PARSER + '. The segment table is read here, and a ' +
        'record that says `state=absent` has no other form in this module');
    return import(pathToFileURL(PARSER).href);
}

/** The fields of one `k=v` line, as an object. */
function fieldsOf(line) {
    const out = {};
    for (const token of line.split(' ')) {
        const at = token.indexOf('=');
        if (at > 0) {
            out[token.substring(0, at)] = token.substring(at + 1);
        }
    }
    return out;
}

/** The `[MEASURE-SEGMENT]` lines of one answer: the table this DoD is about. */
function segmentLinesOf(lines) {
    return lines.filter((line) => line.startsWith('[MEASURE-SEGMENT] '));
}

/** One millisecond written the way the page writes it: one decimal, no exponent. */
function msText(value) {
    return (Math.round(value * 10) / 10).toFixed(1);
}

/**
 * A page whose `#splash-status` exists, with a fake `MutationObserver`, `performance` and `console`.
 *
 * The four fakes are the four things the module reaches for. `console` is on the fake window because a
 * page script that printed its table would print it there - and a print is a second copy of the line
 * in hilog, which is what `mustBeExactlyNine` below counts.
 */
function makePage() {
    let clock = 100;
    let text = '';
    const observers = [];
    const printed = [];

    const status = {};
    Object.defineProperty(status, 'textContent', {
        get: () => text,
        set: (value) => {
            text = String(value);
        }
    });

    function classListOf(node) {
        return {
            contains: (name) => String(node.className === undefined ? '' : node.className).split(' ')
                .includes(name)
        };
    }

    const splash = { className: 'splash' };
    splash.classList = classListOf(splash);
    const body = { className: 'body' };
    body.classList = classListOf(body);
    const root = {
        matches: () => false,
        querySelector: () => null
    };

    const document = {
        readyState: 'interactive',
        body,
        documentElement: root,
        getElementById: (id) => {
            if (id === 'splash-status') {
                return status;
            }
            return id === 'splash' ? splash : null;
        },
        addEventListener: () => {},
        querySelector: () => null
    };

    class FakeObserver {
        constructor(callback) {
            this.callback = callback;
            this.disconnected = false;
            this.target = null;
            observers.push(this);
        }

        observe(target, options) {
            this.target = target;
            this.options = options;
        }

        disconnect() {
            this.disconnected = true;
        }

        fire(records) {
            if (this.disconnected) {
                return;
            }
            this.callback(records);
        }
    }

    const record = (level) => (...args) => {
        printed.push(level + ' ' + args.map((value) => String(value)).join(' '));
    };

    const window = {
        document,
        MutationObserver: FakeObserver,
        performance: {
            now: () => clock,
            getEntriesByType: (kind) => {
                if (kind === 'paint') {
                    return [
                        { name: 'first-paint', startTime: 300.0 },
                        { name: 'first-contentful-paint', startTime: 320.5 }
                    ];
                }
                if (kind === 'navigation') {
                    return [{ loadEventEnd: 315.1 }];
                }
                return [];
            }
        },
        console: {
            log: record('log'),
            info: record('info'),
            warn: record('warn'),
            error: record('error'),
            debug: record('debug')
        }
    };

    return {
        window,
        document,
        status,
        now: () => clock,
        setClock(value) {
            clock = value;
        },
        /** Upstream's own write, straight to the text. */
        setStatus(value) {
            text = value;
        },
        printed: () => printed.slice(),
        /** The mutation callback runs once per batch of records, as the browser's does. */
        flushStatus() {
            for (const observer of observers) {
                if (observer.target === status) {
                    observer.fire([{ type: 'childList', target: status }]);
                }
            }
        }
    };
}

/**
 * One cold start: install the page side, then walk the whole status sequence upstream writes.
 *
 * Every declared segment but `NEVER_REACHED` gets its status written at its own moment; the one that is
 * skipped is skipped because upstream really does skip it, not to make the case easier.
 */
async function withRun(tag, body) {
    const page = await loadPage(tag);
    const fake = makePage();
    const view = page.install({
        window: fake.window,
        document: fake.document,
        now: () => fake.now()
    });

    try {
        const table = page.SEGMENT_TABLE;
        assert.equal(Array.isArray(table), true,
            'the page side must declare SEGMENT_TABLE: a run whose table cannot be read cannot say one ' +
            'line per declared segment either');
        const declared = table.map((entry) => entry.name);
        assert.equal(declared.includes(NEVER_REACHED), true,
            'this case leaves ' + NEVER_REACHED + ' un-reached, because a start after the first ' +
            'installation never gets that status written. The map no longer declares it, so the absent ' +
            'line has no name to appear under: ' + declared.join(', '));
        for (const entry of table) {
            if (entry.name === NEVER_REACHED) {
                continue;
            }
            assert.equal(Number.isFinite(MOMENT_OF[entry.name]), true,
                'the fixture has no moment for ' + entry.name + '. Every declared segment but ' +
                NEVER_REACHED + ' has to be reached by this case, or the table it collects is not the ' +
                'table a real start writes');
            fake.setClock(MOMENT_OF[entry.name]);
            fake.setStatus(entry.status);
            fake.flushStatus();
        }

        const answer = JSON.parse(fake.window[page.PAGE_PHASES_GLOBAL].report(PAGE));
        assert.equal(Array.isArray(answer.lines), true,
            'the host pulls the table through window.' + page.PAGE_PHASES_GLOBAL + '.report(page), and ' +
            'that answer carries the lines');

        return await body({ page, fake, view, answer, declared, printed: fake.printed() });
    } finally {
        view.destroy();
    }
}

// ---------------------------------------------------------------------------------------------------
// 1. The table: nine lines, one per declared name, in the map's order. Criterion 1.
// ---------------------------------------------------------------------------------------------------

test('DoD 4 (1): the collected table is exactly nine `[MEASURE-SEGMENT]` lines, one per declared name, in the map order', async () => {
    await withRun('nine-lines', ({ answer, declared, printed }) => {
        const lines = segmentLinesOf(answer.lines);
        const onConsole = segmentLinesOf(printed);

        assert.equal(lines.length + onConsole.length, 9,
            'one load writes exactly nine `[MEASURE-SEGMENT]` lines: one per declared segment, whatever ' +
            'this run reached. Found ' + lines.length + ' in the answer' +
            (onConsole.length === 0 ? '' : ' and ' + onConsole.length + ' more on the page console') +
            '. A missing line makes "not reached" and "not declared" look the same in hilog; a printed ' +
            'copy is a second line for the same segment, because the host logs the answer\'s lines');

        const names = lines.map((line) => fieldsOf(line).name);
        assert.deepEqual(names, declared,
            'the lines come in the map\'s own order, one per name: ' + declared.join(', '));

        assert.equal(new Set(names).size, names.length,
            'a name appears more than once in the table, so the line set no longer says which moment is ' +
            'the segment\'s: ' + names.join(', '));

        for (const line of lines) {
            const fields = fieldsOf(line);
            assert.equal(fields.v, '1',
                'a segment line carries its own v=1, so the table can be read against the shape that ' +
                'wrote it: ' + line);
            assert.equal(fields.page, PAGE,
                'every line names the page the rest of this load names: ' + line);
        }

        const withMoment = lines.filter((line) => fieldsOf(line).ms !== undefined);
        const absent = lines.filter((line) => fieldsOf(line).state === 'absent');
        assert.equal(withMoment.length, declared.length - 1,
            'the eight segments this run reached carry a moment, and no other line does');
        assert.equal(absent.length, 1,
            'exactly one segment was not reached by this run, so exactly one line is an absence: ' +
            absent.join(' | '));
    });
});

// ---------------------------------------------------------------------------------------------------
// 2. The absence: no borrowed signal, no number. Criterion 2.
// ---------------------------------------------------------------------------------------------------

test('DoD 4 (2): the segment nothing reached says `state=absent reason=not-reached` and carries no `ms=`', async () => {
    await withRun('absent-line', ({ answer, declared }) => {
        const lines = segmentLinesOf(answer.lines);
        const unreached = lines.filter((line) => fieldsOf(line).name === NEVER_REACHED);
        assert.equal(unreached.length, 1,
            'the run never wrote the status of ' + NEVER_REACHED + ', so its one line has to be there');

        const line = unreached[0];
        assert.equal(line,
            '[MEASURE-SEGMENT] v=1 page=' + PAGE + ' name=' + NEVER_REACHED +
            ' state=absent reason=not-reached',
            'the line of a segment this run never reached is the pinned absence and nothing else: the ' +
            'reason is the slug `not-reached` (T-54 Outputs), and no moment is borrowed from the step ' +
            'before it or after it');

        assert.equal(line.includes('ms='), false,
            'an absent segment carries no `ms=` at all. A number here - 0, or the moment of the nearest ' +
            'step that did happen - reads as a measurement in the report and nobody looks at it twice: ' +
            line);

        for (const observed of lines) {
            const fields = fieldsOf(observed);
            if (fields.name === NEVER_REACHED) {
                continue;
            }
            assert.equal(fields.ms !== undefined, true,
                'a segment this run reached must carry its moment: ' + observed);
            assert.equal(fields.state, undefined,
                'a reached segment is measured, not absent; the two shapes cannot both be on one line: ' +
                observed);
        }
        assert.equal(lines.length, declared.length,
            'and the table is still whole: one line per declared segment, ' + declared.length + ' in all');
    });
});

// ---------------------------------------------------------------------------------------------------
// 3. Never a zero: `0` is a plausible duration, and nothing here may say it. Criterion 3.
// ---------------------------------------------------------------------------------------------------

test('DoD 4 (3): no line of the answer writes `ms=0`', async () => {
    await withRun('no-zero', ({ answer, printed }) => {
        const zero = /(^|\s)ms=0(\.0*)?(\s|$)/;
        for (const line of answer.lines) {
            assert.equal(zero.test(line), false,
                'no line may write `ms=0`: 0 is a plausible duration, it travels into a report as a ' +
                'measurement, and nobody looks at it twice: ' + line);
        }
        for (const line of printed) {
            assert.equal(zero.test(line), false,
                'the page printed a `ms=0` line to its console: ' + line);
        }
        for (const line of segmentLinesOf(answer.lines)) {
            const value = fieldsOf(line).ms;
            if (value === undefined) {
                continue;
            }
            assert.notEqual(Number(value), 0,
                'a segment line carries a real moment or an absence, never a 0 standing in for silence: ' +
                line);
        }
    });
});

// ---------------------------------------------------------------------------------------------------
// 4. The four bad records: each refused, each refusal naming the segment. Criterion 4.
//
// A record that says `state=absent` has no page-side form at all: the recorder's admission function
// takes a name and a moment, and a segment that was not reached is absent because nothing was written,
// never because a record said so. So the three line-shaped refusals are judged where such a record can
// exist - the collector that reads the table back - and each one is fed the REAL table this run wrote,
// not a capture built by hand for the purpose.
// ---------------------------------------------------------------------------------------------------

/** The lines of one load, exactly as the host logs them: the capture the collector reads. */
function captureOf(answer) {
    return answer.lines.slice();
}

/** Replace the one line `pick` finds, and refuse to go on when the mutation changed nothing. */
function withOneLineChanged(capture, pick, mutate) {
    const at = capture.findIndex(pick);
    assert.notEqual(at, -1, 'the table this run wrote has no line for the record being broken');
    const changed = mutate(capture[at]);
    assert.notEqual(changed, capture[at],
        'the mutation did not change the line, so the refusal below would be tested against an ' +
        'untouched table and could pass for the wrong reason');
    const copy = capture.slice();
    copy.splice(at, 1, changed);
    return copy;
}

test('DoD 4 (4-i): a name that appears twice is refused, and the refusal names it', async () => {
    const parser = await loadParser();
    await withRun('dup-name', ({ answer }) => {
        const capture = captureOf(answer);
        assert.doesNotThrow(() => parser.parsePageTimeline(capture),
            'the table this run wrote must be readable first; without that a refusal below could be a ' +
            'refusal of the whole capture rather than of one bad record');

        const at = capture.findIndex((line) => line.startsWith('[MEASURE-SEGMENT] ') &&
            line.includes(' name=splash-sqlite '));
        assert.notEqual(at, -1, 'the table must hold one line for splash-sqlite');
        const twice = capture.slice();
        twice.splice(at, 0, twice[at]);

        assert.throws(() => parser.parsePageTimeline(twice), (error) => {
            assert.equal(error.message.includes('splash-sqlite'), true,
                'the refusal must name the segment that appears twice, or a reader cannot find it: ' +
                error.message);
            assert.match(error.message, /twice|two/i,
                'and say that the table holds two lines for it');
            return true;
        }, 'a name twice is two page loads in one buffer, not a longer boot: adopting either line ' +
            'would answer a table nobody ran');
    });
});

test('DoD 4 (4-ii): a name outside the map is refused, and the refusal names it', async () => {
    const parser = await loadParser();
    await withRun('unknown-name', ({ answer }) => {
        const capture = captureOf(answer);
        assert.doesNotThrow(() => parser.parsePageTimeline(capture));

        const broken = withOneLineChanged(capture,
            (line) => line.startsWith('[MEASURE-SEGMENT] ') && line.includes(' name=splash-core '),
            (line) => line.replace(' name=splash-core', ' name=splash-koer'));
        assert.equal(broken.some((line) => line.includes(' name=splash-koer ')), true,
            'the bad record has to be in the capture under test');

        assert.throws(() => parser.parsePageTimeline(broken), (error) => {
            assert.equal(error.message.includes('splash-koer'), true,
                'the refusal must name the segment the record claims, so a typo cannot be adopted as a ' +
                'tenth segment: ' + error.message);
            return true;
        }, 'a name nobody declared has no line to belong to, and adopting it would put a step into the ' +
            'table that no reader can count');
    });
});

test('DoD 4 (4-iii): a moment that is not a number is refused, and the refusal names the segment', async () => {
    const parser = await loadParser();
    await withRun('bad-moment', ({ answer }) => {
        const capture = captureOf(answer);
        assert.doesNotThrow(() => parser.parsePageTimeline(capture));

        const broken = withOneLineChanged(capture,
            (line) => line.startsWith('[MEASURE-SEGMENT] ') && line.includes(' name=splash-core '),
            (line) => line.replace(/ ms=[0-9.]+$/, ' ms=90x5'));

        assert.throws(() => parser.parsePageTimeline(broken), (error) => {
            assert.equal(error.message.includes('splash-core'), true,
                'the refusal must name the segment whose moment does not parse: ' + error.message);
            assert.equal(error.message.includes('90x5'), true,
                'and quote the token, so a reader can find the line in the dump: ' + error.message);
            return true;
        }, 'a moment that does not parse stops the table here rather than becoming 0 or NaN further ' +
            'down, where both look like a measurement');
    });
});

test('DoD 4 (4-iv): a record that says absent and still carries a moment is refused, and the refusal names the segment', async () => {
    const parser = await loadParser();
    await withRun('absent-with-moment', ({ answer }) => {
        const capture = captureOf(answer);
        assert.doesNotThrow(() => parser.parsePageTimeline(capture));

        // The one absent line of this run, with a moment appended: the record shape the DoD names, and
        // the shape only a capture can carry - the page side has no way to say "absent" about a segment.
        const broken = withOneLineChanged(capture,
            (line) => line.startsWith('[MEASURE-SEGMENT] ') &&
                line.includes(' name=' + NEVER_REACHED + ' '),
            (line) => line + ' ms=' + msText(MOMENT_OF['splash-worker-modules']));

        assert.throws(() => parser.parsePageTimeline(broken), (error) => {
            assert.equal(error.message.includes(NEVER_REACHED), true,
                'the refusal must name the segment the record is about: ' + error.message);
            assert.equal(error.message.includes('state=absent'), true,
                'and say which half contradicts the other: ' + error.message);
            assert.equal(error.message.includes('ms='), true,
                'a refusal about a moment has to name it: ' + error.message);
            return true;
        }, 'a record that says absent and carries a moment cannot be resolved by guessing: either ' +
            'answer makes the other half of the record a lie');
    });
});

// ---------------------------------------------------------------------------------------------------
// 5. The same refusals at the page's own admission function, where a record first becomes a line.
//
// This is where criterion 4's "no record seam" question is answered: a bad record CAN be handed to the
// page-side collector (`recorder.segment(name, moment)`), it is refused, and it never reaches the table.
// The naming half exists for a name outside the map and, for the two line-shaped records above, in the
// collector that reads the table back - the page side writes lines, it does not name bad calls.
// ---------------------------------------------------------------------------------------------------

test('DoD 4: a second moment and a moment that is not a number are refused at the page\'s admission function', async () => {
    await withRun('admission', ({ page, view }) => {
        const before = segmentLinesOf(JSON.parse(view.report(PAGE)).lines);
        const sqliteBefore = before.find((line) => fieldsOf(line).name === 'splash-sqlite');
        assert.equal(fieldsOf(sqliteBefore).ms, msText(MOMENT_OF['splash-sqlite']),
            'the moment this run recorded for splash-sqlite is the one the status was written at');

        assert.equal(view.recorder.segment('splash-sqlite', 999), false,
            'a second moment for one segment is refused: upstream never repeats a status string in one ' +
            'start, so a repeat is the collector about to overwrite a real moment with a later one');

        assert.equal(view.recorder.segment(NEVER_REACHED, 'not-a-moment'), false,
            'a moment that is not a number is refused, so it never becomes a measurement. `ms=` is the ' +
            'only field a moment can travel in, and NaN there reads like a number that went missing');

        assert.throws(() => view.recorder.segment('splash-worker-module', 5), (error) => {
            assert.equal(error.message.includes('splash-worker-module'), true,
                'a name outside the map is refused by name at the point where it is still known which ' +
                'call wrote it: ' + error.message);
            return true;
        }, 'a name the map does not declare has no line to belong to');

        const after = segmentLinesOf(JSON.parse(view.report(PAGE)).lines);
        assert.equal(after.length, before.length,
            'a refused record must not lengthen the line set: the table still holds one line per ' +
            'declared segment');
        assert.deepEqual(after, before,
            'and it must not move any line either: a refused moment never becomes a written one');
        assert.equal(after.some((line) => fieldsOf(line).name === 'splash-worker-module'), false,
            'and the refused name appears nowhere in the table');
        assert.equal(fieldsOf(after.find((line) => fieldsOf(line).name === NEVER_REACHED)).ms, undefined,
            'the segment that was not reached is still an absence, not a moment: a bad record handed to ' +
            'the collector may not turn silence into a number');
        void page;
    });
});
