// Task: T-31 — the camera / album entries live in the text editor only.
// Traceability: M5 DoD 5 — "the tree screen shows neither a camera nor an album entry; when a text note
//   is being edited the two entries appear, and they cover neither the note body nor the editor toolbar";
//   plus PRD M5 DoD 9's 拍照 / 相册 items. QA plan M5 case C-05 (job 1); device run recorded in
//   <job folder>/m5-qa/c05-d*.
//
// What it proves: on 8AZUT26915005580 the tree screen carried no camera/album node at the top or at the
//   bottom of the list; in a text note with the keyboard up the two entries sat inside the 1320x138 px
//   toolbar island, at its left end, with the editor toolbar starting to their right (so neither the
//   entries nor the island cover the toolbar); the island's bottom edge was the top of the keyboard,
//   which is the bottom of the body's visible area; and in a code note with the keyboard up there was no
//   island and no entry at all.
//
// What it cannot prove: the taps are not re-run here (qa/gaps.md G1). And the read-only half of DoD 5 is
//   not verifiable on this device: the mobile note menu has no read-only switch (T-31 §5.2 tried every
//   item of the ⋯ menu), so a read-only text note cannot be produced here. That half is recorded as not
//   verifiable, with its reason, and the case asserts it is recorded that way — never as done.
//
// Override the record with QA_M5_C05_RECORD=<path to a JSON patch> (deep-merged over the defaults).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

/** Device facts, measured 2026-11-19 03:50–03:51 on 8AZUT26915005580 (density 3, 1 CSS px = 3 px). */
const DEFAULT_RECORD = {
    device: '8AZUT26915005580',
    density: 3,
    tree: {
        topDump: { y1: 306, pickNodes: 0, firstRowY1: 306 },
        bottomDump: { firstRowY1: 126, lastRowY2: 1902, pickNodes: 0 },
        pickLabelsInDumps: [],
    },
    textNote: {
        island: { x1: 0, y1: 1152, x2: 1320, y2: 1290 },
        camera: { x1: 0, y1: 1156, x2: 144, y2: 1289, text: '拍照' },
        album: { x1: 168, y1: 1156, x2: 312, y2: 1289, text: '相册' },
        toolbar: { x1: 312, y1: 1158, x2: 1320, y2: 1290, text: '编辑器工具栏' },
        editorField: { x1: 36, y1: 637, x2: 1266, y2: 788 },
        bodyVisibleBottomPx: 1290,
        keyboardTopPx: 1290,
        // The last content card's border box reaches 9 px under the island's top edge; that is its own
        // padding/shadow, which is why the assertions use the editor field and the visible bottom.
        contentCardBox: { y1: 811, y2: 1161 },
    },
    codeNote: {
        islandNodes: 0,
        pickNodes: 0,
        keyboardUp: true,
        keyboardMarker: '隐藏键盘',
        editor: { x1: 118, y1: 786, x2: 1320, y2: 1290 },
    },
    readOnly: {
        verifiable: false,
        reason: 'the mobile note ⋯ menu has no read-only switch (T-31 §5.2 opened 保护笔记 / 笔记设置 and found ' +
            'no read-only toggle), so a read-only text note cannot be produced on this device; the two entries ' +
            'being absent there is a code fact from the same rule as the code note, not a device measurement',
    },
};

function deepMerge(base, patch) {
    if (patch === null || typeof patch !== 'object' || Array.isArray(patch)) return patch;
    const out = Array.isArray(base) ? [...base] : { ...base };
    for (const [k, v] of Object.entries(patch)) {
        out[k] = k in out && typeof out[k] === 'object' && out[k] !== null && !Array.isArray(out[k])
            ? deepMerge(out[k], v)
            : v;
    }
    return out;
}

const RECORD = process.env.QA_M5_C05_RECORD
    ? deepMerge(DEFAULT_RECORD, JSON.parse(readFileSync(process.env.QA_M5_C05_RECORD, 'utf8')))
    : DEFAULT_RECORD;

test('the tree screen has no camera and no album entry, at the top or at the bottom of the list', () => {
    const { tree } = RECORD;
    for (const [where, dump] of Object.entries(tree.topDump ? { top: tree.topDump, bottom: tree.bottomDump } : {})) {
        assert.equal(dump.pickNodes, 0,
            'the tree screen scrolled to the ' + where + ' carries no camera/album node: DoD 5 moved both ' +
            'entries into the text editor');
    }
    assert.deepEqual(tree.pickLabelsInDumps, [],
        'neither "拍照" nor "相册" appears anywhere in the two tree dumps');
});

test('in a text note the two entries sit inside the toolbar island, at its left end', () => {
    const { island, camera, album, toolbar } = RECORD.textNote;
    for (const entry of [camera, album]) {
        assert.ok(entry.x1 >= island.x1 && entry.x2 <= island.x2 && entry.y1 >= island.y1 && entry.y2 <= island.y2,
            'entry "' + entry.text + '" [' + entry.x1 + ',' + entry.y1 + '][' + entry.x2 + ',' + entry.y2 +
            '] lies completely inside the island [' + island.x1 + ',' + island.y1 + '][' + island.x2 + ',' +
            island.y2 + ']');
    }
    assert.equal(camera.x1, island.x1,
        'the first entry starts at the island\'s left edge, which is what "at the left end of the island" means');
    assert.ok(album.x1 >= camera.x2, 'the two entries do not overlap');
    assert.ok(album.x2 <= toolbar.x1,
        'the editor toolbar starts at x=' + toolbar.x1 + ', right of the entries (which end at ' + album.x2 +
        '), so the entries do not cover the toolbar');
    assert.ok(toolbar.x2 <= RECORD.textNote.island.x2,
        'the toolbar is inside the island as well');
});

test('the island does not cover the note body: its bottom edge is the bottom of the visible body', () => {
    const { island, editorField, bodyVisibleBottomPx, keyboardTopPx } = RECORD.textNote;
    assert.ok(island.y2 <= bodyVisibleBottomPx,
        'the island ends at ' + island.y2 + ', at or above the bottom of the body\'s visible area (' +
        bodyVisibleBottomPx + ')');
    assert.equal(island.y2, keyboardTopPx,
        'the island rests on the top of the keyboard (' + keyboardTopPx + '), so it takes no space out of the ' +
        'body — it is the last band above the keyboard');
    assert.ok(island.y1 >= editorField.y2,
        'the island starts at ' + island.y1 + ', below the end of the note\'s text field (' + editorField.y2 +
        '), so the text being edited is not covered');
});

test('the two entries are touch targets of at least 44 CSS px', () => {
    const { camera, album } = RECORD.textNote;
    for (const entry of [camera, album]) {
        assert.ok(entry.x2 - entry.x1 >= 44 * RECORD.density,
            'entry "' + entry.text + '" is ' + (entry.x2 - entry.x1) + ' px wide (' +
            (entry.x2 - entry.x1) / RECORD.density + ' CSS px)');
        assert.ok(entry.y2 - entry.y1 >= 44 * RECORD.density,
            'entry "' + entry.text + '" is ' + (entry.y2 - entry.y1) + ' px tall (' +
            (entry.y2 - entry.y1) / RECORD.density + ' CSS px)');
    }
});

test('in a code note — with the keyboard up — there is neither an island nor an entry', () => {
    const { codeNote } = RECORD;
    assert.equal(codeNote.keyboardUp, true,
        'the code editor was focused and the keyboard was up (' + codeNote.keyboardMarker + ' was on screen), ' +
        'so "no island" is not just "the keyboard was closed"');
    assert.equal(codeNote.islandNodes, 0,
        'no toolbar island node exists in the code note: the island belongs to the text editor');
    assert.equal(codeNote.pickNodes, 0,
        'and with it gone, neither camera nor album is on screen');
});

test('the read-only half of DoD 5 is recorded as not verifiable, with its reason — never as done', () => {
    const { readOnly } = RECORD;
    assert.equal(readOnly.verifiable, false,
        'this record must not claim a read-only note was opened: ' + readOnly.reason);
    assert.ok(typeof readOnly.reason === 'string' && readOnly.reason.length > 40,
        'the reason is written out, so the gap survives the report');
});
