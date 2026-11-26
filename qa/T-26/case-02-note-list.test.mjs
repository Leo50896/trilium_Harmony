// T-26 case 2 — the note list, before and after a restore.
//
// DoD 2 asks for one restore, and for the note list to be compared before and after it: the titles
// and the count. This case is what "compared" means, and it is what the restore run in
// `docs/evidence/M4/T-26-backup.md` was measured against.
//
// The list is read off the device with `uitest dumpLayout` — the accessibility tree of the
// "this note" screen, which lists the parent's children under a heading the app itself writes
// ("8 条子笔记" in Chinese, "N child notes" in English). `extractNoteList()` turns that dump into
// `{ declaredCount, titles }`, and `compareNoteLists()` is the comparison:
//   - the two lists must hold the same titles, counting duplicates (this database has three notes
//     called 未命名笔记, so "the same set" is not enough);
//   - each dump's own declared count must agree with the rows it printed, or the screen was
//     scrolled and the list is short.
//
// `fixtures/notes-before.json` is the real list, captured on the device before anything in this
// task touched it, and the baseline test below pins it row for row. The restore half of the
// comparison has no "after" list to compare against yet, because no backup file could be produced
// to restore from — that result, and its evidence, is case 3's subject and Q-30's question.
//
// Red first: when this file was written `note-list.mjs` and `fixtures/notes-before.json` did not
// exist, so the run stopped at the import — that is the first red in the report.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { compareNoteLists, extractNoteList, formatComparison } from './note-list.mjs';

const here = dirname(fileURLToPath(import.meta.url));

/** A dump of the "this note" screen, cut down to what the extractor reads. */
function layout({ heading = '3 条子笔记', rows = [] }) {
    const attributes = (text, type) => ({
        attributes: { text, originalText: text, type, bounds: '[0,0][1,1]' },
        children: []
    });
    return {
        attributes: { text: '', type: '' },
        children: [
            attributes('此笔记', 'genericContainer'),
            attributes('root 添加子笔记 更多操作 打开', 'button'),
            attributes(heading, 'genericContainer'),
            ...rows.map((title) => attributes(' ' + title + ' ', 'button'))
        ]
    };
}

// ---------------------------------------------------------------------------
// The extractor reads the list the screen printed
// ---------------------------------------------------------------------------

test('DoD 2: the extractor reads the count and the titles off the note screen', () => {
    const dump = layout({ heading: '4 条子笔记', rows: ['新建笔记', 'Calendar', 'Calendar', 'M3-pull-from-server'] });

    const list = extractNoteList(dump);

    assert.equal(list.declaredCount, 4);
    assert.deepEqual(list.titles, ['新建笔记', 'Calendar', 'Calendar', 'M3-pull-from-server']);
});

test('DoD 2: a screen that printed nothing is not a list of nothing', () => {
    const dump = layout({ heading: '0 条子笔记', rows: [] });

    const list = extractNoteList(dump);

    assert.equal(list.declaredCount, 0);
    assert.deepEqual(list.titles, []);
});

test('the extractor understands the English heading too, so a language change is not a silent zero', () => {
    const dump = layout({ heading: '2 child notes', rows: ['A', 'B'] });

    const list = extractNoteList(dump);

    assert.equal(list.declaredCount, 2);
    assert.deepEqual(list.titles, ['A', 'B']);
});

test('DoD 2: the icon glyphs the row carries are not part of the title', () => {
    // The device's accessibility text for a row is "\uEBA1 Calendar \uEA50": a leading icon glyph and,
    // where the row has a disclosure chevron, a trailing one. Both are private-use characters, and a
    // comparison that kept them would make every capture unique and prove nothing. Measured on the
    // real dump this task captured (`fixtures/notes-before.json` holds the cleaned titles).
    const attributes = (text) => ({ attributes: { text, type: 'button' }, children: [] });
    const dump = {
        attributes: { text: '', type: '' },
        children: [
            attributes('2 条子笔记'),
            attributes('\uEBA1 T-14-file-import-test'),
            attributes('\uEBA0 Calendar \uEA50')
        ]
    };

    const list = extractNoteList(dump);

    assert.deepEqual(list.titles, ['T-14-file-import-test', 'Calendar']);
});

// ---------------------------------------------------------------------------
// The comparison can say "equal" — and can say "not equal", which is the half that matters
// ---------------------------------------------------------------------------

test('DoD 2: two identical dumps compare equal', () => {
    const before = extractNoteList(layout({ heading: '3 条子笔记', rows: ['a', 'b', '未命名笔记'] }));
    const after = extractNoteList(layout({ heading: '3 条子笔记', rows: ['a', 'b', '未命名笔记'] }));

    const result = compareNoteLists(before, after);

    assert.equal(result.equal, true, formatComparison(result));
    assert.equal(result.countBefore, 3);
    assert.equal(result.countAfter, 3);
});

test('DoD 2: a note that the restore lost makes the comparison fail', () => {
    const before = extractNoteList(layout({ heading: '3 条子笔记', rows: ['a', 'b', 'c'] }));
    const after = extractNoteList(layout({ heading: '2 条子笔记', rows: ['a', 'b'] }));

    const result = compareNoteLists(before, after);

    assert.equal(result.equal, false);
    assert.deepEqual(result.missing, ['c']);
    assert.match(formatComparison(result), /missing: c/);
});

test('DoD 2: a note the restore invented makes the comparison fail', () => {
    const before = extractNoteList(layout({ heading: '2 条子笔记', rows: ['a', 'b'] }));
    const after = extractNoteList(layout({ heading: '3 条子笔记', rows: ['a', 'b', 'restored-from-nowhere'] }));

    const result = compareNoteLists(before, after);

    assert.equal(result.equal, false);
    assert.deepEqual(result.extra, ['restored-from-nowhere']);
});

test('DoD 2: duplicates are counted, so losing one of three same-titled notes fails', () => {
    const before = extractNoteList(layout({
        heading: '3 条子笔记',
        rows: ['未命名笔记', '未命名笔记', '未命名笔记']
    }));
    const after = extractNoteList(layout({ heading: '2 条子笔记', rows: ['未命名笔记', '未命名笔记'] }));

    const result = compareNoteLists(before, after);

    assert.equal(result.equal, false);
    assert.deepEqual(result.missing, ['未命名笔记']);
});

test('DoD 2: a dump whose own heading disagrees with its rows is a short list, and not equal', () => {
    // What a scrolled screen looks like: the heading says 8, seven rows were printed.
    const short = extractNoteList(layout({ heading: '8 条子笔记', rows: ['a', 'b', 'c', 'd', 'e', 'f', 'g'] }));

    assert.equal(short.declaredCount, 8);
    assert.equal(short.titles.length, 7);

    const result = compareNoteLists(short, short);
    assert.equal(result.equal, false, 'a short list is not evidence of an unchanged database');
    assert.equal(result.declaredMismatch, true);
});

// ---------------------------------------------------------------------------
// The baseline this task captured on the device
// ---------------------------------------------------------------------------

test('DoD 2: the captured baseline is the real device list, and it is self-consistent', () => {
    const path = join(here, 'fixtures', 'notes-before.json');
    assert.ok(existsSync(path), 'the captured baseline is missing: ' + path);

    const baseline = JSON.parse(readFileSync(path, 'utf8'));

    assert.equal(baseline.source, 'uitest dumpLayout');
    assert.equal(baseline.parent, 'root');
    assert.equal(baseline.declaredCount, 8);
    assert.equal(baseline.titles.length, 8, 'every declared row was printed');
    assert.deepEqual(baseline.titles, [
        'T-14-file-import-test',
        'Calendar',
        '未命名笔记',
        '未命名笔记',
        '未命名笔记',
        'M3-pull-from-server',
        'M3-push-from-phone',
        'M3-T11-concurrent'
    ]);

    // The baseline compares equal to itself; that is what a restore has to reproduce.
    assert.equal(compareNoteLists(baseline, baseline).equal, true);
});

