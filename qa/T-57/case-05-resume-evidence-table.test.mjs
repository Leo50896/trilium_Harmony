// Task: T-57 (job `resume-chunks`) - the resume evidence: five background -> foreground captures,
// five cold-start controls of the same build, and the table that is read out of them.
//
// Traceability: `docs/tasks/tasks.md` v5, T-57 **DoD item 5** and **DoD item 4**:
//
//   5. 真机 3-5 次后台→前台 + 3-5 次冷启动对照：表里每跑要有「是否同一进程 / resume→visible /
//      visible→first-frame / 冷启动的同位置数」；证据进 `docs/evidence/resume-chunks/`
//      (`resume-README.md` + `resume-<n>.txt`).  The task row's `Corrections` (2026-11-25) adds one
//      more column to that table: host `[BOOT] onForeground` -> page `visibleAt`.
//   4. 不把冷启动当恢复：同一进程里如果页面重新加载了，这一跑是冷启动……行里的 `navStart` 就是判据
//      (同一页面两次恢复的 `navStart` 相同；新值 = 重新加载).
//
// What this case proves, in one line: the eleven captures in `docs/evidence/resume-chunks/` carry the
// lines the two channels promise - one resume line per resume run and none in a cold run - and the
// table in `resume-README.md` is the same five runs as those captures, field for field, with the one
// column the table is allowed to derive (`visible→first-frame`) actually equal to `firstFrameAt -
// visibleAt` for every run.
//
// Where the numbers come from: EVERY number is parsed out of the capture's own line (`resume-<n>.txt`,
// `resume-cold-<n>.txt`). The README's table is compared AGAINST those, never used as the source - it
// is one of the things under test here.
//
// What this case cannot prove, on purpose (recorded as gaps for `qa/gaps.md`, not papered over here):
//   * `resume→visible` and `pid` are NOT in the captures. `resume-<n>.txt` keeps three whitelisted
//     lines, and the host's `[BOOT] onForeground` line lost its hilog epoch prefix and its pid in that
//     filter. So the only thing judgeable here is the table's OWN arithmetic (epoch = navStart +
//     visibleAt; resume→visible = visible epoch - onForeground epoch) and its internal consistency
//     (same page load => same pid). Whether 12.8 ms really elapsed on the device is not decidable from
//     this repository. The same holds for "冷启动的同位置数": the cold table next to it is a separate
//     table of the same five cold captures, and this case does not re-derive its spans (T-56's
//     `case-06-cold-five-evidence.test.mjs` owns the cold-start arithmetic).
//   * "The page write of `frame=2` means the first frame was PRESENTED" is not decidable from a log
//     either; the README says so itself.
//
// `QA_T57_EVIDENCE` points this case at a COPY of the evidence folder. That is how the red run recorded
// in the job folder's `red-T-57-05.md` shows this case failing: a `navStart` broken inside a throwaway
// copy under %TEMP%, and a segment line deleted from another copy - never by editing this repository.
// Read through that variable; never write through it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, '..', '..');

/** The folder the five resumes, the five controls and the README live in. */
const EVIDENCE_DIR = process.env.QA_T57_EVIDENCE ||
    join(repoRoot, 'docs', 'evidence', 'resume-chunks');

/** The runs. DoD 5 asks for 3-5 of each; the evidence took five, so five is what this case counts. */
const RUNS = [1, 2, 3, 4, 5];

/** The two tables hold one decimal, so two writings of one moment may differ by half of the last
 *  digit; that - and no more - is the width equality is judged at (the plan's "差 <= 0.1"). */
const MS_TOL = 0.1;

/** `navStart` is `performance.timeOrigin` written as an epoch millisecond value; a page-clock number
 *  (a few tens of thousands) would mean the epoch conversion was skipped. This is the floor below. */
const MIN_EPOCH_MS = 1e12;

const RESUME_MARKER = '[MEASURE-RESUME]';
const PHASE_MARKER = '[MEASURE-PHASE]';
const SEGMENT_MARKER = '[MEASURE-SEGMENT]';
const MARK_MARKER = '[MEASURE-MARK]';
const FOREGROUND = '[BOOT] onForeground';
const BACKGROUND = '[BOOT] onBackground';
const PROBE_PAGE_END = '[PROBE] page end';

/** The ten phase names the page writes, in the order it writes them; the eleventh line is the
 *  summary (`summary phases=9/10 absent=1`). */
const PHASE_NAMES = [
    'script-start',
    'dom-ready',
    'first-paint',
    'first-contentful-paint',
    'load-end',
    'body-mobile',
    'first-tree-row',
    'splash-hidden',
    'db-open',
    'upstream-mounted'
];

/** The nine segment names, in the order the page writes them. */
const SEGMENT_NAMES = [
    'splash-service-worker',
    'splash-worker-modules',
    'splash-sqlite',
    'splash-database',
    'splash-core',
    'splash-becca',
    'splash-application',
    'splash-interface',
    'splash-notes'
];

/** The two segments the splash never reached, in both this job and the one before it. They are written
 *  `state=absent reason=not-reached`, and must not carry an `ms=` that would read as a measurement. */
const ABSENT_SEGMENTS = ['splash-service-worker', 'splash-interface'];

/** The declared mark of this job: one line, one name. */
const MARK_NAME = 'app-chunks-fetched';

/** One decimal, the way the page writes its numbers. */
function r1(value) {
    return Math.round(value * 10) / 10;
}

/** The non-empty lines of one evidence file, CR stripped. Throws a readable message when the file is
 *  gone - a missing capture is a failed case, not a test that quietly judges an empty list. */
function readLines(name) {
    const path = join(EVIDENCE_DIR, name);
    assert.equal(existsSync(path), true, 'evidence file is missing: ' + path +
        '. Without it there is no capture to read, and every count below would be a count of nothing');
    return readFileSync(path, 'utf8')
        .split('\n')
        .map((line) => line.replace(/\r$/, ''))
        .filter((line) => line.trim() !== '');
}

function readText(name) {
    const path = join(EVIDENCE_DIR, name);
    assert.equal(existsSync(path), true, 'evidence file is missing: ' + path +
        '. The table under test lives in it');
    return readFileSync(path, 'utf8');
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

/** One capture's numbers, taken from that capture's own resume line. */
function resumeOf(run) {
    const name = 'resume-' + run + '.txt';
    const lines = readLines(name);
    const found = lines.filter((line) => line.includes(RESUME_MARKER));
    assert.equal(found.length, 1, name + ' holds ' + found.length + ' `' + RESUME_MARKER +
        '` line(s), not one: ' + found.join(' | ') + '. DoD 5 counts one resume line per ' +
        'background -> foreground cycle; two lines is one cycle counted twice and zero is a cycle ' +
        'the table below would be reporting without a capture behind it');
    const line = found[0];
    const fields = fieldsOf(line);
    return { run, name, lines, line, fields };
}

/** A field of a resume line that must be a number here (never `absent`, never `0`). */
function numberField(capture, field) {
    const raw = capture.fields[field];
    assert.notEqual(raw, undefined,
        capture.name + ': the resume line has no ' + field + '= field at all: ' + capture.line);
    assert.notEqual(raw, 'absent',
        capture.name + ': ' + field + ' is `absent`, but this capture was taken on a page that had a ' +
        'clock and frames (the other fields are numbers), so this field was observable: ' +
        capture.line);
    const value = Number(raw);
    assert.equal(Number.isFinite(value), true,
        capture.name + ': ' + field + ' is not a number (' + raw + '): ' + capture.line);
    assert.notEqual(value, 0,
        capture.name + ': ' + field + ' is 0, and the task row is explicit that a missed moment is ' +
        'written `absent` with a `reason=`, never 0 - a 0 reads back as a measurement of no time at ' +
        'all: ' + capture.line);
    return value;
}

/**
 * The resume table of `resume-README.md`, as rows of numbers.
 *
 * Columns are found by their header text, not by position: a column that moved keeps working, and a
 * column that disappeared fails with the name of the column instead of silently comparing the wrong
 * two cells.
 */
function readResumeTable() {
    const text = readText('resume-README.md');
    const lines = text.split('\n').map((line) => line.replace(/\r$/, ''));
    const headerAt = lines.findIndex((line) =>
        line.trim().startsWith('|') && line.includes('navStart') && line.includes('first-frame'));
    assert.notEqual(headerAt, -1,
        'resume-README.md no longer holds the resume table: no `|` row names both `navStart` and ' +
        '`visible→first-frame`. DoD 5 is about that table, so without it there is nothing to compare ' +
        'the captures against');

    const cells = (line) => line.trim().replace(/^\|/, '').replace(/\|$/, '').split('|')
        .map((cell) => cell.trim());
    const header = cells(lines[headerAt]);

    const column = (pattern, what) => {
        const at = header.findIndex((cell) => pattern.test(cell));
        assert.notEqual(at, -1, 'the resume table has no column for ' + what + '. Its header is: ' +
            header.join(' | ') + '. DoD 5 names that column explicitly');
        return at;
    };

    const at = {
        run: 0,
        navStart: column(/navStart/, '`navStart`'),
        pid: column(/pid/, '是否同一进程 (`pid`)'),
        onForeground: column(/onForeground/, '`[BOOT] onForeground`'),
        visibleAt: column(/visibleAt/, '`visibleAt`'),
        epoch: column(/visible \(epoch\)/, '`visible (epoch)`'),
        resumeToVisible: column(/resume→visible/, '`resume→visible`'),
        visibleToFrame: column(/visible→first-frame/, '`visible→first-frame`'),
        frame: column(/^`?frame`?$/, '`frame`'),
        pageLoad: column(/page load/, '`page load`')
    };

    /** One cell as a number: `**12.8**`, `` `2` `` and `12.8` are all that number. */
    const num = (row, which) => {
        const cell = row.cells[at[which]];
        const raw = String(cell).replace(/[*`]/g, '').trim();
        const value = Number(raw);
        assert.equal(Number.isFinite(value), true,
            'row ' + row.run + ': the ' + which + ' cell is `' + cell + '`, which is not a number. ' +
            'The table is the thing being checked, so every cell this case reads must be a reading: ' +
            row.cells.join(' | '));
        return value;
    };

    const rows = [];
    for (let cursor = headerAt + 1; cursor < lines.length; cursor += 1) {
        const line = lines[cursor];
        if (!line.trim().startsWith('|')) {
            break;
        }
        const rowCells = cells(line);
        if (rowCells.every((cell) => /^:?-{2,}:?$/.test(cell.replace(/\s/g, '')))) {
            continue;
        }
        const row = { run: rowCells[0].replace(/[*`]/g, '').trim(), cells: rowCells };
        row.pageLoad = rowCells[at.pageLoad];
        rows.push(row);
    }

    assert.equal(rows.length, RUNS.length,
        'the resume table holds ' + rows.length + ' data row(s), not ' + RUNS.length + '. DoD 5 asks ' +
        'for 3-5 background -> foreground runs and the evidence took five; a table of another size is ' +
        'not the five captures in this folder (rows: ' + rows.map((row) => row.run).join(', ') + ')');

    for (const [index, row] of rows.entries()) {
        assert.equal(row.run, String(RUNS[index]),
            'resume table row ' + (index + 1) + ' is labelled `' + row.run + '`, not `' +
            RUNS[index] + '`. Rows are matched to captures by their run number, so a shifted ' +
            'label silently compares run 2\'s reading with run 3\'s capture');
        row.navStart = num(row, 'navStart');
        row.pid = num(row, 'pid');
        row.onForeground = num(row, 'onForeground');
        row.visibleAt = num(row, 'visibleAt');
        row.epoch = num(row, 'epoch');
        row.resumeToVisible = num(row, 'resumeToVisible');
        row.visibleToFrame = num(row, 'visibleToFrame');
        row.frame = num(row, 'frame');
    }

    return { rows, text };
}

// ---------------------------------------------------------------------------------------------------
// 1. One resume line per resume capture, and it carries what DoD 2/5 promise. DoD 5.
// ---------------------------------------------------------------------------------------------------

test('DoD 5: each resume capture holds exactly one [MEASURE-RESUME] line, frame=2, firstFrameAt above visibleAt',
    async (t) => {
        for (const run of RUNS) {
            const capture = resumeOf(run);

            // The whitelist the README claims: this file is one cycle - one way down, one way up, one
            // line - and nothing else. A stray line here would mean the filter let the raw dump through
            // and the counts elsewhere in the evidence are no longer about the same thing.
            assert.equal(capture.lines.filter((line) => line.startsWith(BACKGROUND)).length, 1,
                capture.name + ' does not hold exactly one `' + BACKGROUND + '` line. A resume is a ' +
                'cycle that went down and came back; without the down half it is a start: ' +
                capture.lines.join(' | '));
            assert.equal(capture.lines.filter((line) => line.startsWith(FOREGROUND)).length, 1,
                capture.name + ' does not hold exactly one `' + FOREGROUND + '` line, which is the ' +
                'host moment `resume→visible` in the table is measured from: ' +
                capture.lines.join(' | '));
            const foreign = capture.lines.filter((line) =>
                !line.startsWith(BACKGROUND) && !line.startsWith(FOREGROUND) &&
                !line.includes(RESUME_MARKER));
            assert.equal(foreign.length, 0,
                capture.name + ' holds line(s) outside the whitelist the README claims (' +
                BACKGROUND + ', ' + FOREGROUND + ', ' + RESUME_MARKER + '): ' + foreign.join(' | ') +
                '. A resume capture that also carries phase or segment lines is a page that reloaded ' +
                'and started over - a cold start in the warm table (DoD 4)');

            assert.equal(capture.lines.length, 3,
                capture.name + ' holds ' + capture.lines.length + ' non-empty line(s), not 3: ' +
                capture.lines.join(' | '));

            const fields = capture.fields;
            assert.equal(fields.v, '1', capture.name + ': the resume line is not v=1: ' + capture.line);
            assert.notEqual(fields.page, undefined,
                capture.name + ': the resume line has no page= field: ' + capture.line);
            assert.equal(fields.page.includes('?'), false,
                capture.name + ': page= still carries the query (' + fields.page + '). The host reduces ' +
                'its own lines to origin + path, and a resume line that does not is not readable side ' +
                'by side with them');
            assert.match(fields.page, /^http:\/\/127\.0\.0\.1:\d+\/index\.html$/,
                capture.name + ': page= is `' + fields.page + '`, not an origin + /index.html path');

            const navStart = numberField(capture, 'navStart');
            const visibleAt = numberField(capture, 'visibleAt');
            const firstFrameAt = numberField(capture, 'firstFrameAt');

            assert.equal(navStart >= MIN_EPOCH_MS, true,
                capture.name + ': navStart is ' + navStart + ', which is a page-clock number, not an ' +
                'epoch. It is defined as `performance.timeOrigin` in epoch form, and the whole ' +
                'epoch arithmetic of the table rests on that: ' + capture.line);

            assert.equal(fields.frame, '2',
                capture.name + ': frame is `' + fields.frame + '`, not 2. The table\'s `frame` column ' +
                'says 2 for every run, and DoD 2 bounds the chain at two frames per resume: ' +
                capture.line);

            assert.equal(firstFrameAt > visibleAt, true,
                capture.name + ': firstFrameAt (' + firstFrameAt + ') is not after visibleAt (' +
                visibleAt + '). The first frame comes after the page is told it is visible; with these ' +
                'two in this order the `visible→first-frame` column below is a duration of no time: ' +
                capture.line);

            t.diagnostic('run ' + run + ': navStart=' + navStart + ' visibleAt=' + visibleAt +
                ' firstFrameAt=' + firstFrameAt + ' frame=' + fields.frame);
        }
    });

// ---------------------------------------------------------------------------------------------------
// 2. `navStart` says which page load each resume belongs to. DoD 4, on the real captures.
// ---------------------------------------------------------------------------------------------------

test('DoD 4: navStart groups the five captures as 1=2, 3=4, 5 alone', async (t) => {
    const navStarts = RUNS.map((run) => numberField(resumeOf(run), 'navStart'));

    const sameLoad = (a, b) => Math.abs(navStarts[a - 1] - navStarts[b - 1]) <= MS_TOL;

    // The three groups the README states, judged as three separate claims so a red names the one that
    // moved instead of "the grouping is wrong".
    assert.equal(sameLoad(1, 2), true,
        'runs 1 and 2 answer different navStart values (' + navStarts[0] + ' and ' + navStarts[1] +
        '). DoD 4 reads a changed navStart as a reloaded page, so this pair would have to move out of ' +
        'the warm table as one reload and one resume');
    assert.equal(sameLoad(3, 4), true,
        'runs 3 and 4 answer different navStart values (' + navStarts[2] + ' and ' + navStarts[3] +
        '). Same rule as above: same value = one page load resumed twice');
    for (const other of [1, 2, 3, 4]) {
        assert.equal(sameLoad(5, other), false,
            'run 5 answers the same navStart (' + navStarts[4] + ') as run ' + other + '. The README ' +
            'says run 5 is a third page load; if it answers an earlier load\'s zero, the evidence ' +
            'holds two resumes of one load and calls them two loads - the one check that keeps a ' +
            'reload out of the table is then blind');
    }

    // Five resumes, not one line copied five times: the page clock at the visible moment is a fresh
    // number every cycle, and within a group it is what tells two resumes of one load apart.
    const visible = RUNS.map((run) => numberField(resumeOf(run), 'visibleAt'));
    assert.equal(new Set(visible.map((value) => String(value))).size, RUNS.length,
        'the five captures answer only ' + new Set(visible.map(String)).size +
        ' distinct visibleAt value(s) (' + visible.join(', ') + '). Every cycle reads the page clock ' +
        'once, so five cycles answer five different moments; fewer means the same line was counted ' +
        'twice and the table below has five rows over one run');

    t.diagnostic('navStart: ' + navStarts.join(', '));
    t.diagnostic('visibleAt: ' + visible.join(', '));
});

// ---------------------------------------------------------------------------------------------------
// 3. The table in the README is the same five runs as the captures. DoD 5.
// ---------------------------------------------------------------------------------------------------

test('DoD 5: the README resume table repeats every capture field for field, and its visible→first-frame column is the difference',
    async (t) => {
        const { rows } = readResumeTable();

        for (const run of RUNS) {
            const capture = resumeOf(run);
            const navStart = numberField(capture, 'navStart');
            const visibleAt = numberField(capture, 'visibleAt');
            const firstFrameAt = numberField(capture, 'firstFrameAt');
            const row = rows[run - 1];

            assert.equal(Math.abs(row.navStart - navStart) <= MS_TOL, true,
                'row ' + run + ': the table says navStart ' + row.navStart + ', the capture says ' +
                navStart + ' (' + capture.line + '). The table is read out of the capture; a row that ' +
                'carries another run\'s navStart mixes two page loads into one table');

            assert.equal(Math.abs(row.visibleAt - visibleAt) <= MS_TOL, true,
                'row ' + run + ': the table says visibleAt ' + row.visibleAt + ', the capture says ' +
                visibleAt + ' (' + capture.line + ')');

            assert.equal(row.frame, 2,
                'row ' + run + ': the table\'s frame column says ' + row.frame + ', the capture says ' +
                'frame=' + capture.fields.frame + '. DoD 5\'s table column has to be the run\'s own ' +
                'reading, not a 2 typed into every row');

            // The one column the table is allowed to derive. Checked against THIS run's own two
            // numbers, so a table whose rows were shifted by one would fail here even if every single
            // value was a real reading of some run.
            const derived = r1(firstFrameAt - visibleAt);
            assert.equal(Math.abs(row.visibleToFrame - derived) <= MS_TOL, true,
                'row ' + run + ': the `visible→first-frame` column says ' + row.visibleToFrame +
                ' but firstFrameAt - visibleAt of that capture is ' + derived + ' (' + firstFrameAt +
                ' - ' + visibleAt + '). That column is defined as exactly this difference, and it is ' +
                'the only place the "how long after visible did the page draw" claim lives');

            t.diagnostic('run ' + run + ': table navStart=' + row.navStart + ' visibleAt=' +
                row.visibleAt + ' visible→first-frame=' + row.visibleToFrame + ' | capture ' +
                navStart + ' / ' + visibleAt + ' / ' + derived);
        }
    });

// ---------------------------------------------------------------------------------------------------
// 4. The table's own arithmetic and groupings. DoD 5 - but only what the evidence can carry.
// ---------------------------------------------------------------------------------------------------

test('DoD 5: the README table is closed under its own arithmetic and its pid groups match its navStart groups',
    async (t) => {
        const { rows, text } = readResumeTable();

        // `epoch = navStart + visibleAt`, then `resume→visible = epoch - onForeground`.
        // These two use ONLY cells of the table, because the audit trail for them (the host's epoch
        // prefix and pid) was filtered out of the captures. That is the gap this case cannot close; what
        // it CAN close is the table contradicting itself, which is how a table starts lying.
        for (const row of rows) {
            const epoch = rows.indexOf(row) + 1;
            const derivedEpoch = row.navStart + row.visibleAt;
            assert.equal(Math.abs(row.epoch - derivedEpoch) <= MS_TOL, true,
                'row ' + epoch + ': the `visible (epoch)` column says ' + row.epoch +
                ', but navStart + visibleAt is ' + derivedEpoch + '. The README defines that column ' +
                'as exactly navStart + visibleAt');

            const derivedResumeToVisible = row.epoch - row.onForeground;
            assert.equal(Math.abs(row.resumeToVisible - derivedResumeToVisible) <= MS_TOL, true,
                'row ' + epoch + ': the `resume→visible` column says ' + row.resumeToVisible +
                ', but visible(epoch) - onForeground is ' + derivedResumeToVisible + ' (' + row.epoch +
                ' - ' + row.onForeground + '). This is the number the whole job is about - "how long ' +
                'from the host hearing the app came back to the page knowing it is visible" - so it has ' +
                'to at least be what its own two cells say');

            assert.equal(row.resumeToVisible > 0, true,
                'row ' + epoch + ': resume→visible is ' + row.resumeToVisible + ', not a positive ' +
                'duration. A negative or zero gap would mean the page was told it was visible before ' +
                'the host heard the app come back');
        }

        // Groups: DoD 5's "是否同一进程". The pid itself is not in any capture, so the claim judged here
        // is the one that IS visible: the table must not put two processes under one page load, nor one
        // process under two. A single pid relabelled per run would pass this and still be the gap that
        // `qa/gaps.md` records.
        const pids = rows.map((row) => row.pid);
        assert.equal(pids[0], pids[1],
            'rows 1 and 2 belong to one page load (one navStart) but the table gives them different ' +
            'processes (' + pids[0] + ' and ' + pids[1] + '). Two processes under one page load is a ' +
            'contradiction inside the table itself');
        assert.equal(pids[2], pids[3],
            'rows 3 and 4 belong to one page load (one navStart) but the table gives them different ' +
            'processes (' + pids[2] + ' and ' + pids[3] + ')');
        for (const other of [0, 1, 2, 3]) {
            assert.notEqual(pids[4], pids[other],
                'row 5 is a third page load but the table gives it the same process as row ' +
                (other + 1) + ' (' + pids[4] + '). A page load cannot be both the second resume of one ' +
                'process and a new one');
        }
        // The column labels a load `A`, `B`, ... and annotates a repeat as `A (same as 1)`, so the
        // identity of a page load is its leading label; the annotation is prose, not a second load.
        const loadOf = (cell) => String(cell).replace(/\s*\(.*\)\s*/, '').trim();
        const pageLoads = rows.map((row) => loadOf(row.pageLoad));
        const distinctPageLoads = new Set(pageLoads);
        assert.equal(distinctPageLoads.size, 3,
            'the `page load` column names ' + distinctPageLoads.size + ' page load(s) (' +
            [...distinctPageLoads].join(' / ') + '), not 3. The table has three navStart values and ' +
            'three processes, so a fourth label would be a load with no capture behind it');
        assert.equal(pageLoads[0], pageLoads[1],
            'rows 1 and 2 share a navStart and a process, so they are one page load, but the column ' +
            'labels them `' + pageLoads[0] + '` and `' + pageLoads[1] + '`');
        assert.equal(pageLoads[2], pageLoads[3],
            'rows 3 and 4 share a navStart and a process, so they are one page load, but the column ' +
            'labels them `' + pageLoads[2] + '` and `' + pageLoads[3] + '`');
        for (const other of [0, 1, 2, 3]) {
            assert.notEqual(pageLoads[4], pageLoads[other],
                'row 5 is a third page load but the column gives it the label of row ' + (other + 1) +
                ' (`' + pageLoads[4] + '`)');
        }

        // The prose in the same file quotes ranges taken from this table. A table that moves and a prose
        // that keeps the old numbers is the drift nobody sees, because both halves look fine alone.
        const r2v = rows.map((row) => row.resumeToVisible);
        const v2f = rows.map((row) => row.visibleToFrame);
        const total = rows.map((row) => r1(row.resumeToVisible + row.visibleToFrame));
        const span = (values) => Math.min(...values).toFixed(1) + '–' + Math.max(...values).toFixed(1);

        for (const [values, quote, what] of [
            [r2v, span(r2v), '`resume→visible`'],
            [v2f, span(v2f), '`visible→first-frame`'],
            [total, span(total), 'the two added up (host onForeground → first frame)']
        ]) {
            assert.equal(text.includes(quote), true,
                'the README does not quote ' + what + ' as ' + quote + ', which is the min–max of its ' +
                'own table (' + values.join(', ') + '). Either the table moved and the prose did not, ' +
                'or the prose quotes a range this table does not hold');
        }

        t.diagnostic('pids: ' + pids.join(', ') + ' | page loads: ' + [...distinctPageLoads].join(' / '));
        t.diagnostic('resume→visible ' + span(r2v) + ', visible→first-frame ' + span(v2f) +
            ', total ' + span(total));
    });

// ---------------------------------------------------------------------------------------------------
// 5. The cold-start controls are cold, and whole. DoD 5 (the control half), DoD 4.
// ---------------------------------------------------------------------------------------------------

test('DoD 5: each cold capture holds zero [MEASURE-RESUME] lines and one whole 11 + 9 + 1 line set',
    async (t) => {
        const seen = new Set();

        for (const run of RUNS) {
            const name = 'resume-cold-' + run + '.txt';
            const lines = readLines(name);
            seen.add(lines.join('\n'));

            const count = (marker) => lines.filter((line) => line.includes(marker)).length;

            // A cold start is not a resume. This is the half of DoD 4/5 that a control can prove
            // offline: if the page ever started writing a resume line on a plain start, every cold
            // start in this folder would start feeding the warm table.
            assert.equal(count(RESUME_MARKER), 0,
                name + ' holds ' + count(RESUME_MARKER) + ' `' + RESUME_MARKER + '` line(s). No run ' +
                'here was resumed - the page was not even loaded when the app was started - so a resume ' +
                'line in a cold capture means the page writes one on a start, and the warm table then ' +
                'counts starts as resumes');

            // The three channels T-55 and T-56 built have to survive inside the control, or the table's
            // "冷启动的同位置数" column is measured against a capture that is not a whole start.
            const phaseLines = lines.filter((line) => line.startsWith(PHASE_MARKER));
            assert.equal(phaseLines.length, PHASE_NAMES.length + 1,
                name + ' holds ' + phaseLines.length + ' `' + PHASE_MARKER + '` line(s), not ' +
                (PHASE_NAMES.length + 1) + ' (the ten phase names plus the summary). DoD 5 counts this ' +
                'file whole, and the previous job\'s phase table is what the control compares against: ' +
                phaseLines.join(' | '));

            const summaries = phaseLines.filter((line) => line.includes('summary '));
            assert.equal(summaries.length, 1,
                name + ' holds ' + summaries.length + ' summary line(s) instead of exactly one: ' +
                summaries.join(' | '));

            for (const [index, phase] of PHASE_NAMES.entries()) {
                const matching = phaseLines.filter((line) => line.includes('phase=' + phase + ' '));
                assert.equal(matching.length, 1,
                    name + ': phase `' + phase + '` appears ' + matching.length + ' time(s) in the ' +
                    'phase lines, not once. The eleven lines are these ten names in this order plus the ' +
                    'summary, so a missing or repeated name means the phase table in this capture is not ' +
                    'the one the control claims');
                assert.equal(phaseLines.indexOf(matching[0]), index,
                    name + ': phase `' + phase + '` is line ' + (phaseLines.indexOf(matching[0]) + 1) +
                    ' of the phase lines, not ' + (index + 1) + '. The page writes them in one order, ' +
                    'and that order is what the previous job\'s table is read in');
            }

            const segmentLines = lines.filter((line) => line.startsWith(SEGMENT_MARKER));
            assert.equal(segmentLines.length, SEGMENT_NAMES.length,
                name + ' holds ' + segmentLines.length + ' `' + SEGMENT_MARKER + '` line(s), not ' +
                SEGMENT_NAMES.length + ': ' + segmentLines.join(' | '));

            for (const [index, segment] of SEGMENT_NAMES.entries()) {
                const matching = segmentLines.filter((line) => line.includes('name=' + segment + ' '));
                assert.equal(matching.length, 1,
                    name + ': segment `' + segment + '` appears ' + matching.length + ' time(s), not ' +
                    'once. The nine segments are the whole of the block T-56 split, so one missing name ' +
                    'throws that block off by one row');
                assert.equal(segmentLines.indexOf(matching[0]), index,
                    name + ': segment `' + segment + '` is out of the order the page writes it in');
                if (ABSENT_SEGMENTS.includes(segment)) {
                    const fields = fieldsOf(matching[0]);
                    assert.equal(fields.state, 'absent',
                        name + ': segment `' + segment + '` is one of the two the splash never reached, ' +
                        'so it must be written state=absent with a reason, not as a measurement: ' +
                        matching[0]);
                    assert.equal(typeof fields.reason === 'string' && fields.reason.length > 0, true,
                        name + ': segment `' + segment + '` is absent but carries no reason= slug: ' +
                        matching[0]);
                    assert.equal(fields.ms, undefined,
                        name + ': segment `' + segment + '` is absent AND carries ms=' + fields.ms + '. ' +
                        'An absent segment with a number in it reads as a measurement of something that ' +
                        'was never reached: ' + matching[0]);
                } else {
                    const fields = fieldsOf(matching[0]);
                    const ms = Number(fields.ms);
                    assert.equal(Number.isFinite(ms) && ms > 0, true,
                        name + ': segment `' + segment + '` reached the screen, so it must carry a ' +
                        'positive ms=, not `' + fields.ms + '`: ' + matching[0]);
                }
            }

            const markLines = lines.filter((line) => line.startsWith(MARK_MARKER));
            assert.equal(markLines.length, 1,
                name + ' holds ' + markLines.length + ' `' + MARK_MARKER + '` line(s), not one: ' +
                markLines.join(' | ') + '. T-56\'s mark is what makes the client block splittable, and ' +
                'the control is the same build');
            assert.equal(fieldsOf(markLines[0]).name, MARK_NAME,
                name + ': the mark line names `' + fieldsOf(markLines[0]).name + '`, not `' + MARK_NAME +
                '`: ' + markLines[0]);
            assert.equal(Number(fieldsOf(markLines[0]).ms) > 0, true,
                name + ': the mark line carries no positive ms=: ' + markLines[0]);

            // Nothing outside the whitelist. With the five counts above, this is what makes the file
            // exactly 23 lines - the shape the README claims for every control.
            const allowed = [FOREGROUND, PROBE_PAGE_END, PHASE_MARKER, SEGMENT_MARKER, MARK_MARKER];
            const foreign = lines.filter((line) => !allowed.some((prefix) => line.startsWith(prefix)));
            assert.equal(foreign.length, 0,
                name + ' holds line(s) outside the whitelist the README claims: ' + foreign.join(' | '));
            assert.equal(lines.filter((line) => line.startsWith(FOREGROUND)).length, 1,
                name + ' does not hold exactly one `' + FOREGROUND + '` line, which is the cold ' +
                'start\'s host moment the "onForeground→FCP" column is measured from');
            assert.equal(lines.filter((line) => line.startsWith(PROBE_PAGE_END)).length, 1,
                name + ' does not hold exactly one `' + PROBE_PAGE_END + '` line');
            assert.equal(lines.length, 23,
                name + ' holds ' + lines.length + ' non-empty line(s), not 23');

            t.diagnostic(name + ': 0 resume, ' + phaseLines.length + ' phase, ' +
                segmentLines.length + ' segment, ' + markLines.length + ' mark, ' + lines.length +
                ' lines total');
        }

        // Five cold starts, not one capture copied five times. Otherwise "five controls" is one control
        // and the table's five control rows are one run wearing five labels.
        assert.equal(seen.size, RUNS.length,
            'the five cold captures are only ' + seen.size + ' distinct file(s). DoD 5 asks for 3-5 ' +
            'cold starts; five copies of one start is one measurement printed five times');
    });
