// Task: T-33 — the phone tree screen becomes one expandable touch tree.
// Traceability: ADR 0011 v5 (option A2, sub-decisions 1-8, R7) + HLD v16 §13 + PRD v12 §4 M5 (DoD 1/2/3/4/8
//   as corrected by CRD 0010) + T-33's own DoD items in docs/tasks/tasks.md, as amended by the user's
//   change of 2026-11-18: no toolbar row above the tree, and the tree's root is its first row.
// It proves, over the real upstream file and the real manifest:
//
//   * the anchor is one block of exactly the 258 upstream lines 163-420, it hits once, and the
//     replacement carries no elision;
//   * the block starts where a component body still allows hooks (no early `return`), the replacement
//     opens with its hooks, and no hook is called from inside the rendered JSX;
//   * the pure functions the tree is built from - indent, depth mark, flattening, the back stack, the
//     first-frame expansion - behave as the ADR says, imported and called directly;
//   * the rendering contract: the two upstream class names T-30 mounts against, the tree's own
//     classes, two tap targets per row, the root row first, and no toolbar row at all;
//   * the back handler collapses the last expansion first and hands back when it cannot;
//   * that state lives in the component (a ref-held Map + a counter), never on a page global;
//   * the stylesheet's contract: phone-scoped selectors, no bare env()/!important, 48px rows,
//     44px targets, and the indent in steps of 16.
//
// What this file cannot prove, and does not claim: the JSX never runs here. That a tap opens a note,
// that the handle expands without opening, that back closes one level at a time and that a tab keeps
// its expansion are device facts, covered by the task's device DoD and by T-32's regression run.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { findToken, readTokens } from '../../compatibility/build/tokens.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, '..', '..');
const buildDir = join(repoRoot, 'compatibility', 'build');
const upstreamJsonPath = join(buildDir, 'upstream.json');
const hookPath = join(buildDir, 'hooks', '0002-mobile-tree.mjs');
const cssPath = join(repoRoot, 'compatibility', 'overlay', 'standalone', '57-mobile-tree.css');

/**
 * The one table the tree's sizes live in now (`docs/design/api/tokens-spec.md` v8).
 *
 * T-04 moved the row height and the expand handle's size into `compatibility/spec/tokens.json` as
 * `tree.row-height` and `tree.toggle-size`, and turned the five indent steps into
 * `calc(var(--tn-tree-indent-step) * N)` (tokens-spec v8 section 4, rows 1-12). The stylesheet's "css"
 * case below is the T-33 DoD item that used to read the literals, so since CRD 0008 it resolves the
 * declarations through this table: the numbers it asserts are still 48 / 44 / 16, but they come from
 * `tokens.json` instead of being copied here, and the declaration also has to name the token - a
 * literal left behind, or the wrong token, is red.
 */
const TOKENS = readTokens(join(repoRoot, 'compatibility', 'spec', 'tokens.json'));

/** The token named `name`; a slot that is gone is a failure, not a silent skip (`E_UNKNOWN_SLOT`). */
function token(name) {
    const found = findToken(TOKENS, name);
    assert.ok(found, 'tokens.json declares no `' + name + '`, so the value this case reads has no home ' +
        '(E_UNKNOWN_SLOT, tokens-spec v8 section Rules)');
    return found;
}

/** The token's `value` as a px number (`48px` -> 48); a value that is not a length is a failure. */
function tokenPx(name) {
    const value = token(name).value;
    const number = /^(\d+(?:\.\d+)?)px$/.exec(String(value).trim());
    assert.notEqual(number, null, '`' + name + '` must be a length for the tree to be sized by it, found ' +
        JSON.stringify(value));
    return Number(number[1]);
}

/** `var(--tn-<name>)`, the exact declaration value the stylesheet has to carry. */
function varOf(name) {
    return 'var(' + token(name).cssVar + ')';
}

/**
 * A declaration value as a px number, resolved through `tokens.json`: `var(--tn-x)`,
 * `calc(var(--tn-x) * N)` (the indent steps), and a plain `Npx`. Anything else is `null`, which is what
 * the old `px` regex reported and what the assertions below refuse.
 */
function lengthPx(value) {
    const text = String(value ?? '').trim();
    const calc = /^calc\(\s*var\(\s*(--tn-[a-z0-9-]+)\s*\)\s*\*\s*(\d+(?:\.\d+)?)\s*\)$/.exec(text);
    if (calc) {
        const base = basePx(calc[1]);
        return base === null ? null : base * Number(calc[2]);
    }
    const single = /^var\(\s*(--tn-[a-z0-9-]+)\s*\)$/.exec(text);
    if (single) {
        return basePx(single[1]);
    }
    const plain = /^(\d+(?:\.\d+)?)px$/.exec(text);
    return plain ? Number(plain[1]) : null;
}

/** The px value behind one `--tn-*` name, or `null` when the table does not declare it. */
function basePx(cssVar) {
    const found = TOKENS.tokens.find((candidate) => candidate.cssVar === cssVar);
    if (!found) {
        return null;
    }
    const number = /^(\d+(?:\.\d+)?)px$/.exec(String(found.value).trim());
    return number ? Number(number[1]) : null;
}

const NAVIGATOR_FILE = 'apps/client/src/widgets/mobile_widgets/MobileNoteNavigator.tsx';
const ANCHOR_ID = 'mobile-navigator-tree';
/** Upstream lines 163-420 inclusive: `const scrollRef` to the component's closing brace. */
const ANCHOR_FIRST_LINE = 163;
const ANCHOR_LAST_LINE = 420;
const ANCHOR_LINE_COUNT = ANCHOR_LAST_LINE - ANCHOR_FIRST_LINE + 1;

const manifest = JSON.parse(readFileSync(upstreamJsonPath, 'utf8'));
const upstreamRoot = join(repoRoot, manifest.upstream.directory);
const upstreamSource = readFileSync(join(upstreamRoot, NAVIGATOR_FILE), 'utf8');
const upstreamLines = upstreamSource.replace(/\r\n/g, '\n').split('\n');
const anchorRange = upstreamLines.slice(ANCHOR_FIRST_LINE - 1, ANCHOR_LAST_LINE).join('\n');

const { applyInjections, countHits, loadInjections, normalizeText } =
    await import(pathToFileURL(join(buildDir, 'inject.mjs')).href);
const hook = await import(pathToFileURL(hookPath).href);
const loaded = await loadInjections(upstreamJsonPath);
const entry = loaded.find((item) => item.id === ANCHOR_ID);
const replaceText = entry?.replace?.[0] ?? '';

/** `entry` is what every case below reads; without it each one would fail for the same wrong reason. */
function requireEntry() {
    assert.notEqual(entry, undefined,
        'compatibility/build/upstream.json must carry the "' + ANCHOR_ID + '" anchor (T-33 owns it)');
    return entry;
}

// ---------------------------------------------------------------------------
// The anchor — one block, exactly the upstream range, no elision
// ---------------------------------------------------------------------------

test('anchor: find and replace are one block each, and the block hits upstream exactly once', async () => {
    requireEntry();
    const raw = manifest.injections.find((item) => item.id === ANCHOR_ID);
    assert.notEqual(raw, undefined, 'the raw manifest entry is what the build reads');
    assert.equal(raw.file, NAVIGATOR_FILE,
        'the block lives in the component it replaces, not in another file');
    assert.equal(raw.enabled, true, 'an anchor that is not enabled is not applied and proves nothing');
    assert.equal(raw.replace?.hook, 'hooks/0002-mobile-tree.mjs',
        'the replacement lives in the hook file, so a 258-line rewrite stays reviewable as code');
    assert.equal(entry.find.length, 1, 'the one-tree rewrite is a single find block, not three');
    assert.equal(entry.replace.length, 1, 'and a single replacement block');
    assert.equal(countHits(upstreamSource, entry.find[0]), 1,
        'the block must hit exactly once: zero means upstream moved and the build would silently do ' +
        'nothing, two means the wrong one might be rewritten');
});

test('anchor: the block is upstream lines 163-420, and its ends are the ones the ADR pins', () => {
    requireEntry();
    const findLines = normalizeText(entry.find[0]).split('\n');
    assert.equal(findLines.length, ANCHOR_LINE_COUNT,
        'the block is ' + ANCHOR_LINE_COUNT + ' lines (' + ANCHOR_FIRST_LINE + '-' + ANCHOR_LAST_LINE + ')');
    assert.deepEqual(findLines, normalizeText(anchorRange).split('\n'),
        'the block must be that range verbatim: a short block leaves code behind, a long one eats the ' +
        'helpers below the component');
    assert.equal(findLines[0], '    const scrollRef = useRef<HTMLDivElement>(null);',
        'the block starts on the line that is unique in the file, which is what keeps the hit at one');
    assert.deepEqual(findLines.slice(-4), ['            </div>', '        </div>', '    );', '}'],
        'and it ends on the component\'s own closing brace');
});

test('anchor: the replacement holds no elision, so nothing of the tree was left unwritten', () => {
    requireEntry();
    // A spread (`{...props}`) is real code; an elision is a line that stands for code nobody wrote.
    const placeholders = replaceText.split('\n')
        .map((line, index) => [index + 1, line.trim()])
        .filter(([, line]) => line === '...' || line === '\u2026' || /^\/\/\s*(\.\.\.|\u2026)$/.test(line)
            || /\/\*\s*(\.\.\.|\u2026)\s*\*\//.test(line));
    assert.deepEqual(placeholders, [],
        'the replacement block stands in for code with an ellipsis: the hook must carry the whole tree ' +
        'instead of an outline of it');
    for (const marker of ['\u2026', 'TODO', 'FIXME', '<omitted>']) {
        assert.equal(replaceText.includes(marker), false,
            'the replacement block contains ' + JSON.stringify(marker) + ', which means part of the ' +
            'block was left to the reader\'s imagination');
    }
});

// ---------------------------------------------------------------------------
// The block starts where hooks are still allowed
// ---------------------------------------------------------------------------

test('block: no function-level return sits before the anchor, so new hooks can open the block', () => {
    requireEntry();
    const beforeReturn = upstreamLines.slice(ANCHOR_FIRST_LINE - 1, 269).join('\n');
    const offenders = beforeReturn.split('\n').filter((line) => /^    return\b/.test(line));
    assert.deepEqual(offenders, [],
        'lines ' + ANCHOR_FIRST_LINE + '-269 must hold no function-level `return`: the replaced block is ' +
        'the start of the component body, and a return above it would make every hook below conditional');

    const head = replaceText.split('\n').slice(0, 10).join('\n');
    assert.match(head, /use(State|Ref)[<(]/,
        'the replacement must open with its own hooks: the tree\'s expansion state cannot be declared ' +
        'anywhere else. First lines:\n' + head);
});

test('block: no hook is called from inside the rendered JSX, where it would run conditionally', () => {
    requireEntry();
    const jsxStart = replaceText.indexOf('mobile-note-navigator');
    assert.ok(jsxStart > 0, 'the replacement must return the tree\'s JSX root');
    for (const match of replaceText.matchAll(/use[A-Z][A-Za-z]*\s*[<(]/g)) {
        assert.ok(match.index < jsxStart,
            'the hook call ' + JSON.stringify(match[0]) + ' sits inside the rendered JSX: a hook below ' +
            'the first element only runs on the renders that reach it, and the hook order breaks on ' +
            'the first one that does not');
    }
});

// ---------------------------------------------------------------------------
// The pure functions, imported and called
// ---------------------------------------------------------------------------

test('pure: indentPx steps 16px a level and stops at five, deepMarker marks what it cannot show', () => {
    assert.deepEqual([0, 1, 2, 3, 4, 5, 6].map(hook.indentPx), [0, 16, 32, 48, 64, 80, 80],
        'indentPx(depth) = min(depth, 5) * 16: five levels is 80px, and a sixth would leave no room for ' +
        'the title on a 360vp screen');
    assert.equal(hook.indentPx(-1), 0, 'a negative depth is clamped rather than folded to the left');
    for (const depth of [0, 1, 2, 3, 4, 5]) {
        assert.equal(hook.deepMarker(depth), '', 'depth ' + depth + ' is inside the indent, so it needs no mark');
    }
    assert.equal(hook.deepMarker(6), '\u22ef',
        'past the fifth level the indent can no longer show the depth, so the row carries the mark instead');
});

test('pure: the root is the first row, its children are one level in, and a folded node hides its own', () => {
    const graph = { root: ['a', 'b'], a: ['a1', 'a2'], a1: ['a1x'], b: [] };
    const childrenOf = (noteId) => graph[noteId] ?? [];

    const folded = hook.flatten({ rootId: 'root', childrenOf, expanded: new Set() });
    assert.deepEqual(folded.map((row) => row.noteId), ['root'],
        'a collapsed tree is still a tree with a root: the root row is what the screen shows');
    assert.equal(folded[0].depth, 0, 'the root sits at depth 0, so it carries no indent');
    assert.equal(folded[0].parentNoteId, undefined, 'the root row hangs from nothing above it');
    assert.equal(folded[0].hasChildren, true, 'and it knows it can be opened');
    assert.equal(folded[0].path, 'root', 'the root row is its own path');
    assert.equal(folded[0].childCount, 2, 'and it knows how many children a handle would open');

    const rows = hook.flatten({ rootId: 'root', childrenOf, expanded: new Set(['root']) });
    assert.deepEqual(rows.map((row) => row.noteId), ['root', 'a', 'b'],
        'an open root lists its children under it, before anything else');
    assert.deepEqual(rows.map((row) => row.depth), [0, 1, 1],
        'depth is the indent level: the root is 0, its children 1, their children 2');
    assert.deepEqual(rows.map((row) => row.path), ['root', 'root/a', 'root/b'],
        'every row carries its own note path, which is what a tap opens');
    assert.deepEqual(rows.map((row) => row.parentNoteId), [undefined, 'root', 'root'],
        'each row also carries the note it hangs from');
    assert.deepEqual(rows.map((row) => row.hasChildren), [true, true, false],
        'a row knows whether it gets an expand handle at all');

    const deep = hook.flatten({ rootId: 'root', childrenOf, expanded: new Set(['root', 'a', 'a1']) });
    assert.deepEqual(deep.map((row) => row.noteId), ['root', 'a', 'a1', 'a1x', 'a2', 'b'],
        'expansion recurses: an open child of an open note is listed in place');
    assert.deepEqual(deep.map((row) => row.depth), [0, 1, 2, 3, 2, 1]);
    assert.deepEqual(deep.map((row) => row.path), ['root', 'root/a', 'root/a/a1', 'root/a/a1/a1x', 'root/a/a2', 'root/b']);
});

test('pure: a cloned note gets one row per path, and each row opens its own copy', () => {
    // `n` is cloned under both `x` and `y`: two rows, one note id, two paths. A row keyed or opened by
    // the note id alone would make the second clone answer for the first.
    const graph = { root: ['x', 'y'], x: ['n'], y: ['n'], n: [] };
    const childrenOf = (noteId) => graph[noteId] ?? [];
    const rows = hook.flatten({ rootId: 'root', childrenOf, expanded: new Set(['root', 'x', 'y']) });

    assert.deepEqual(rows.map((row) => row.noteId), ['root', 'x', 'n', 'y', 'n']);
    assert.deepEqual(rows.map((row) => row.path), ['root', 'root/x', 'root/x/n', 'root/y', 'root/y/n'],
        'the two rows of a cloned note carry different paths, which is what keeps them apart');
    assert.deepEqual(rows.map((row) => row.parentNoteId), [undefined, 'root', 'x', 'root', 'y'],
        'and each says which copy it is, so its long-press menu and its own children are the right ones');
});

test('pure: each tab keeps its own memory, and only a new root replaces it', () => {
    // The memory is keyed by tab, but which tree a tab shows depends on that tab's own hoisted note.
    // So the root has to be part of the entry: comparing "the last root rendered" against the current
    // one compares two different tabs' states, and drops the memory of whichever tab was not rendered
    // last (T-33 DoD 12 - what a tab remembers is per tab).
    const memories = new Map();
    const remember = (tabId, rootId) => {
        const memory = hook.memoryForRoot({
            memory: memories.get(tabId),
            rootId,
            create: () => ({ rootId, expanded: new Set([ 'opened-under-' + rootId ]), order: [ 'opened-under-' + rootId ], scrollTop: 7 })
        });
        memories.set(tabId, memory);
        return memory;
    };

    const tabA = remember('A', 'Calendar');
    const tabB = remember('B', 'root');
    assert.equal(tabA.rootId, 'Calendar');
    assert.equal(tabB.rootId, 'root');

    assert.equal(remember('A', 'Calendar'), tabA,
        'switching to the other tab must not replace the first tab\'s memory: the two tabs show trees ' +
        'with different roots, and each one still remembers its own expansion and scroll');
    assert.equal(remember('B', 'root'), tabB, 'and the same holds the other way round');
    assert.equal([...remember('A', 'Calendar').expanded][0], 'opened-under-Calendar',
        'the first tab kept the expansion it had, not the other tab\'s');
    assert.equal(remember('A', 'Calendar').scrollTop, 7, 'and its scroll offset with it');

    const tabAAgain = remember('A', 'OtherSubtree');
    assert.notEqual(tabAAgain, tabA, 'hoisting inside one tab does replace that tab\'s memory');
    assert.equal(remember('B', 'root'), tabB, 'and leaves the other tab\'s alone');

    assert.deepEqual(remember('C', 'root').rootId, 'root', 'a tab seen for the first time starts on its own root');
});

test('pure: a note marked subtreeHidden lists only the child that leads to the open note', () => {
    assert.deepEqual(
        hook.listedChildren({ childNoteIds: ['a', 'b', 'c'], isSubtreeHidden: true, spotlightedNoteId: 'b' }),
        ['b'],
        'a subtreeHidden note keeps its children out of the tree, except the one on the open note\'s path: ' +
        'without it the note being read has no row to come back to');
    assert.deepEqual(
        hook.listedChildren({ childNoteIds: ['a', 'b'], isSubtreeHidden: true, spotlightedNoteId: undefined }),
        [],
        'and when the open note is not inside it, it lists nothing at all');
    assert.deepEqual(
        hook.listedChildren({ childNoteIds: ['a', 'b'], isSubtreeHidden: false, spotlightedNoteId: 'b' }),
        ['a', 'b'],
        'an ordinary note lists all of its children');
});

test('pure: collapseLast pops the note opened last, and says null when nothing is open', () => {
    const order = ['a', 'b', 'c'];
    assert.equal(hook.collapseLast(order), 'c', 'the back key takes the note opened last, not the last row');
    assert.deepEqual(order, ['a', 'b'], 'and it leaves the stack shorter: the next press takes b');
    assert.equal(hook.collapseLast(order), 'b');
    assert.equal(hook.collapseLast(order), 'a');
    assert.equal(hook.collapseLast(order), null,
        'an empty stack must be answerable: null is what tells the handler to hand the key back upstream');
    assert.equal(hook.collapseLast([]), null, 'and an already empty stack is the same answer');
});

test('pure: restoreExpansion starts a tab on the ancestors of the note it shows', () => {
    const restored = hook.restoreExpansion(['root', 'a', 'b']);
    assert.deepEqual(restored.order, ['root', 'a', 'b'],
        'the first-frame expansion is the ancestor path, in order from the root down - and the root is ' +
        'part of it, because the root is a row that can be opened and folded like any other');
    assert.deepEqual([...restored.expanded].sort(), ['a', 'b', 'root'],
        'and every one of those ancestors is open, which is what puts the active note\'s row on screen');
    assert.deepEqual(hook.restoreExpansion([]), { expanded: new Set(), order: [] },
        'a tab with no active note opens nothing');
});

test('pure: folding a note forgets everything inside it, so the back stack stays on screen', () => {
    const paths = new Map([['root', 'root'], ['a', 'root/a'], ['a1', 'root/a/a1'], ['b', 'root/b']]);
    const pathOf = (noteId) => paths.get(noteId) ?? '';
    const pruned = hook.pruneCollapsedSubtree({
        noteId: 'a',
        order: ['root', 'a', 'a1', 'b'],
        expanded: new Set(['root', 'a', 'a1', 'b']),
        pathOf
    });
    assert.deepEqual(pruned.order, ['root', 'b'],
        'folding a takes a1 with it: a note that is no longer on screen must not be the next thing a ' +
        'back press closes, or the press looks like it did nothing');
    assert.deepEqual([...pruned.expanded].sort(), ['b', 'root'],
        'and it is folded, so its subtree is closed too');
    assert.deepEqual(hook.pruneCollapsedSubtree({
        noteId: 'b', order: ['b'], expanded: new Set(['b']), pathOf
    }), { expanded: new Set(), order: [] },
        'a leaf takes only itself');

    const injected = replaceText;
    assert.equal(injected.includes('pruneCollapsedSubtree('), true,
        'both the handle and the back key have to fold through it, or one of them reopens the leak');
});

// ---------------------------------------------------------------------------
// The rendering contract
// ---------------------------------------------------------------------------

test('render: the two upstream class names survive, and the tree carries its own', () => {
    requireEntry();
    const needles = [
        ['mobile-note-navigator', 'the root class T-30 mounts inside'],
        ['mobile-navigator-scroll', 'the scroll container T-30 inserts the status row before'],
        ['tn-tree-row', 'a row of the tree: 48px, and never the upstream 52px row class'],
        ['tn-tree-root', 'the row that is the tree\'s own root'],
        ['tn-tree-toggle', 'the 44x44 expand handle'],
        ['aria-expanded', 'the screen reader hears whether the row is open'],
        ['role="button"', 'the row body is a tap target of its own'],
        ['openNotePath(', 'a tap on the row body opens the note'],
        ['froca.loadSubTree(', 'expanding a node pulls its subtree, since froca loads only the top'],
        ['buildNoteContextMenu(', 'the long-press menu is the upstream tree menu'],
        ['WorkspaceCards', 'DoD 9 keeps the workspace cards on the root screen'],
        ['BookmarkList', 'and the bookmark list beside them']
    ];
    for (const [needle, why] of needles) {
        assert.equal(replaceText.includes(needle), true,
            'the replacement never mentions ' + JSON.stringify(needle) + ': ' + why);
    }
});

test('render: there is no toolbar row, and no new-note or menu button of its own', () => {
    requireEntry();
    for (const [gone, why] of [
        ['tn-tree-toolbar', 'the toolbar row the user asked to remove'],
        ['mobile-navigator-toolbar', 'its upstream class, or a sibling assertion would still aim at it'],
        ['tn-sync-host', 'the sync host: the glyph moves to the search row in T-30'],
        ['note_create.createNote(', 'the + button: the launch bar already creates notes'],
        ['mobile_note_navigator.add_child', 'the + button\'s label'],
        ['mobile_note_navigator.more_actions', 'the ... button\'s label'],
        ['activeNotePath ?? effectiveHoistedId', 'the target expression only those two buttons needed']
    ]) {
        assert.equal(replaceText.includes(gone), false,
            'the tree still carries ' + JSON.stringify(gone) + ': ' + why);
    }
    assert.match(replaceText, /<div className="mobile-note-navigator">\s*<div\s+ref=\{scrollRef\}\s+className="mobile-navigator-scroll"/,
        'the tree screen is the navigator root and then its scroll container, with no layer in between: ' +
        'the toolbar row and everything it carried are gone');
});

test('render: the first row is the tree root, and every row is indented by its depth', () => {
    requireEntry();
    assert.match(replaceText, /tn-tree-root[\s\S]{0,160}?row\.noteId === treeRootId/,
        'the root row must be marked as the root, so the first row of the screen is recognisably the ' +
        'tree\'s own root and not an ordinary child');
    assert.match(replaceText, /flatten\(\{ rootId: treeRootId/,
        'the rows come from the flattening that starts at the root, which is what makes the root the ' +
        'first of them');
    assert.match(replaceText, /"tn-indent-" \+ indentPx\(row\.depth\)/,
        'the indent is the row\'s depth through indentPx, so a level is 16px and five levels is all ' +
        'the screen can show');
    assert.match(replaceText, /getParentStack\(activeNotePath, effectiveHoistedId\)/,
        'the first frame opens the ancestors of the note the tab shows, so its row is on screen');
});

test('render: the row body and the expand handle are two separate tap targets', () => {
    requireEntry();
    assert.match(replaceText, /className="tn-tree-toggle"[\s\S]{0,400}?aria-expanded=/,
        'the handle is an element of its own, so one gesture cannot mean two things');
    const toggleAt = replaceText.indexOf('className="tn-tree-toggle"');
    const toggleOpen = replaceText.lastIndexOf('<button', toggleAt);
    assert.ok(toggleOpen > 0, 'the handle is a real <button>: a div would not be announced as one');
    assert.ok(toggleOpen > replaceText.indexOf('role="button"'),
        'and it is not the row body, which is the element carrying role="button"');
    assert.match(replaceText, /event\.stopPropagation\(\)[\s\S]{0,200}?setExpanded/,
        'tapping the handle must not also open the note: the tap has to stop at the handle');

    // A bookmark row and a tree row both open their note on tap. One call would leave whichever row
    // lost the handler silent on the device, which is a defect no other assertion here can see -
    // the device found exactly that on the first build of this task.
    const opens = replaceText.match(/onClick=\{\(\) => void openNotePath\(/g) ?? [];
    assert.ok(opens.length >= 2,
        'a tap on a row body has to open its note: expected one tap handler for the bookmark rows and ' +
        'one for the tree rows, found ' + opens.length + '. The device is the only other place this ' +
        'shows up, and there it shows up as a row that does nothing');
});

test('render: the workspace cards and the bookmarks stay above the tree, in the root screen only', () => {
    requireEntry();
    const cardsAt = replaceText.indexOf('<WorkspaceCards');
    const bookmarksAt = replaceText.indexOf('<BookmarkList');
    const rowsAt = replaceText.indexOf('tn-tree-rows');
    assert.ok(cardsAt > 0 && bookmarksAt > 0 && rowsAt > 0, 'all three regions must be rendered');
    assert.ok(cardsAt < rowsAt && bookmarksAt < rowsAt,
        'the cards and the bookmarks come before the tree: they are the root screen\'s header');
    assert.match(replaceText, /!isHoisted/,
        'and they are gated on "root level and not hoisted", or they would appear inside every subtree');
});

test('render: hoisting resets the tab\'s expansion, so the new tree opens at its own root', () => {
    requireEntry();
    assert.match(replaceText, /function memoryForRoot\(/,
        'the per-tab rule is the spliced copy of the helper this file drives above, not a second ' +
        'implementation only the component runs');
    assert.match(replaceText, /memoryForRoot\(\{[\s\S]{0,200}?memory: treeMemoryRef\.current\.get\(treeMemoryKey\)[\s\S]{0,120}?rootId: treeRootId/,
        'the entry the tab already has is compared against that tab\'s own root - the comparison ' +
        'cannot live outside the map, or two tabs with different hoist states wipe each other');
    assert.match(replaceText, /if \(treeMemoryRef\.current\.get\(treeMemoryKey\) !== treeMemory\)[\s\S]{0,160}?treeMemoryRef\.current\.set\(treeMemoryKey, treeMemory\)/,
        'a memory that was replaced is written back under the same tab key, and one that was kept is ' +
        'left where it is');
    assert.match(replaceText, /rootId: treeRootId, expanded: initial\.expanded/,
        'the root is recorded inside the entry the tab owns, so a new root replaces this tab\'s memory ' +
        'and only this tab\'s (ADR 0011 sub-decision 3, R5)');
    assert.equal(replaceText.includes('treeRootRef'),
        false,
        'one ref for "whatever root was rendered last" belongs to no tab: two tabs whose hoist states ' +
        'differ would each wipe the other\'s memory on every switch (T-33 DoD 12)');
});

test('render: a row is keyed and opened by its path, so two clones of one note stay apart', () => {
    requireEntry();
    assert.equal(replaceText.includes('key={row.path}'), true,
        'a note cloned into two parents is two rows with one note id: keyed by the id, one row would ' +
        'stand in for both');
    assert.equal(replaceText.includes('onClick={() => void openNotePath(row.path)}'), true,
        'and a tap has to open the copy it landed on, not whichever copy was written last');
    assert.equal(replaceText.includes('pressedRowPathRef.current = row.path'), true,
        'the long-press menu resolves the note path the same way, or it opens the wrong copy\'s menu');
    assert.equal(replaceText.includes('key={row.noteId}'), false,
        'the note id is not unique among rows once a note is cloned');
});

test('render: a long press is wired through the upstream long-press binding', () => {
    requireEntry();
    assert.match(replaceText, /useLongPressContextMenu\(rowContextHandler\)/,
        'the long-press menu must come from the upstream hook, which fires on a hold and on a ' +
        'right-click alike, not from a hand-rolled timer');
    assert.match(replaceText, /const rowContextHandler = useCallback\(/,
        'one handler serves every row, and it resolves the row that is actually under the finger');
    assert.match(replaceText, /\.\.\.rowContextProps/,
        'the props have to reach the row element, or the menu never opens on the device');
    assert.match(replaceText, /buildNoteContextMenu\(notePath, parentComponent\)/,
        'and the menu itself is the upstream tree menu, built from the row\'s note path');
});

test('render: the tree repaints when a branch under a visible note changes', () => {
    requireEntry();
    assert.match(replaceText, /useTriliumEvent\("entitiesReloaded"/,
        'a new child, a rename or a move has to reach the screen: without this the tree keeps showing ' +
        'what it read when it first rendered');
    assert.match(replaceText, /getBranchRows\(\)\.some\([\s\S]{0,200}?visibleNoteIds/,
        'and only a branch under a note the tree lists may trigger the repaint: upstream reloads the ' +
        'whole database, and repainting for every unrelated note costs the scroll position and the frame');
});

test('render: a note reached from search or a link brings its ancestors on screen', () => {
    requireEntry();
    assert.match(replaceText, /getParentStack\(activeNotePath, effectiveHoistedId\)[\s\S]{0,600}?memory\.expanded\.add\(ancestorId\)/,
        'the note a tab shows can be reached from search, a bookmark or a link, so it can sit in a ' +
        'branch nobody opened: its ancestors have to be opened then too, not only on the first frame');
    assert.match(replaceText, /memory\.expanded\.add\(ancestorId\)[\s\S]{0,400}?\}, \[ activeNotePath \]\)/,
        'the reveal runs when the note the tab shows changes, and only then: running it when the tree ' +
        'comes back on screen would reopen an ancestor the user folded by hand, which is exactly the ' +
        '"unless the user folded it" half of ADR 0011 sub-decision 2');
    assert.equal(replaceText.includes('[ activeNotePath, activeScreen, effectiveHoistedId ]'), false,
        'a reveal tied to the screen change undoes a manual fold on every return to the tree');
});

// ---------------------------------------------------------------------------
// The system back key
// ---------------------------------------------------------------------------

test('back: the handler collapses the last expansion first, and hands the key back when it cannot', () => {
    requireEntry();
    const handlerAt = replaceText.indexOf('goBackOnSystemBack.current = ');
    assert.ok(handlerAt > 0, 'the tree registers its own system-back handler');
    const handler = replaceText.slice(handlerAt, replaceText.indexOf('onSystemBack(', handlerAt));
    const collapseAt = handler.indexOf('collapseLast(');
    assert.ok(collapseAt > 0,
        'the handler must start from collapseLast: back in a tree means "close what I opened last", ' +
        'not "go up a level" - the tree has no levels');
    const afterCollapse = handler.slice(collapseAt);
    assert.match(afterCollapse, /if \(![A-Za-z]+\) return false;/,
        'when nothing is left to collapse the handler must return false, so the key falls through to the ' +
        'upstream handler (T-06: at the root that sends the app to the background, it does not exit)');
    assert.match(afterCollapse, /return true;/,
        'and when it did collapse something it returns true, because it handled the key');
    assert.ok(afterCollapse.indexOf('return false;') < afterCollapse.indexOf('return true;'),
        'the fall-through comes first: the collapse is attempted, then the key is handed back');

    const injected = applyInjections(upstreamSource, [entry]);
    assert.equal((injected.match(/onSystemBack\(/g) ?? []).length, 1,
        'the file must register exactly one system-back handler: a second registration answers for the ' +
        'same key twice, and the upstream one was inside the replaced range');
});

// ---------------------------------------------------------------------------
// State in the component, never on the page
// ---------------------------------------------------------------------------

test('state: expansion, order and scroll live in a component ref, not on a page global', () => {
    requireEntry();
    assert.equal(replaceText.includes('globalThis'), false,
        'the tree may not publish itself on the page: qa/T-03b/case-03-no-page-globals refuses page ' +
        'globals, and the page has no owner for this one');
    assert.equal(/^\s*const\s+[A-Za-z_$][\w$]*\s*=\s*new Map\(/m.test(replaceText), false,
        'a module-level Map would outlive the component and be shared by every tab, which is exactly ' +
        'what "remembered per tab" is not');
    assert.equal(replaceText.includes('useRef(new Map'), true,
        'the memory is a Map held by a ref: one entry per tab, no persistence (ADR 0011 sub-decision 3)');
    assert.match(replaceText, /useState\(/,
        'and a counter state is what asks for the render after a mutation, since a ref change alone ' +
        'paints nothing');
    assert.match(replaceText, /scrollTop/,
        'the scroll position is part of what a tab remembers: coming back from a note must not jump to ' +
        'the top');
});

// ---------------------------------------------------------------------------
// The stylesheet contract
// ---------------------------------------------------------------------------

/** The stylesheet as text, so a missing file is one clear failure instead of five confusing ones. */
function readCss() {
    const text = readFileSync(cssPath, 'utf8');
    assert.ok(text.trim().length > 0, 'compatibility/overlay/standalone/57-mobile-tree.css is empty');
    return text;
}

function stripComments(css) {
    return css.replace(/\/\*[\s\S]*?\*\//g, ' ');
}

/** Every style rule of the file as `{ selectors, declarations }`; at-rules are refused, not skipped. */
function styleRules(css) {
    const code = stripComments(css);
    assert.equal(/@(media|supports|layer|container)\b/.test(code), false,
        'this file holds flat rules only, so every selector in it can be checked by machine');
    const rules = [];
    for (const match of code.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
        rules.push({
            selectors: match[1].split(',').map((selector) => selector.trim()).filter(Boolean),
            declarations: match[2]
        });
    }
    return rules;
}

/** The declarations of one rule body as `[property, value]` pairs. */
function declarations(rule) {
    return rule.declarations
        .split(';')
        .map((part) => part.trim())
        .filter(Boolean)
        .map((part) => {
            const colon = part.indexOf(':');
            return [part.slice(0, colon).trim(), part.slice(colon + 1).trim()];
        });
}

test('css: every selector is phone-scoped, and no bare env() or !important is used', () => {
    const css = readCss();
    const rules = styleRules(css);
    assert.ok(rules.length >= 6, 'expected a real stylesheet, got ' + rules.length + ' rule(s)');

    const unscoped = [];
    for (const rule of rules) {
        for (const selector of rule.selectors) {
            if (!/^body\.mobile(?![-\w])/.test(selector)) {
                unscoped.push(selector);
            }
        }
    }
    assert.deepEqual(unscoped, [],
        'these selectors would reach the desktop layout too: ' + unscoped.join(' | '));

    assert.equal(stripComments(css).includes('env('), false,
        'a bare env() reads the engine\'s inset and ignores the value the host injects; this file ' +
        'needs no inset at all, so it must read none');

    const codeLines = css.replace(/\/\*[\s\S]*?\*\//g, (comment) => comment.replace(/[^\n]/g, ' '))
        .split(/\r?\n/);
    const rawLines = css.split(/\r?\n/);
    const important = codeLines
        .map((line, index) => (line.includes('!important') ? rawLines[index].trim() : null))
        .filter((line) => line !== null);
    assert.deepEqual(important, [],
        'this file beats upstream by naming classes upstream never emits, so it needs no !important: ' +
        important.join(' | '));
});

test('css: rows are 48px, the handle clears 44px, and the indent steps by 16', () => {
    const rules = styleRules(readCss());
    const valueOf = (selector, property) => {
        const found = [];
        for (const rule of rules) {
            if (!rule.selectors.some((candidate) => candidate === selector)) continue;
            for (const [name, value] of declarations(rule)) {
                if (name === property) found.push(value);
            }
        }
        return found;
    };

    // The row height is the token `tree.row-height` (tokens-spec v8 section 4, row 1), so the
    // declaration has to be that token's `var()` and the length it resolves to has to be the table's
    // value - a literal left behind fails both halves, and so does the wrong token.
    const rowHeights = valueOf('body.mobile .tn-tree-row', 'min-height');
    assert.ok(rowHeights.length > 0, 'a tree row declares its own min-height');
    for (const value of rowHeights) {
        assert.equal(value, varOf('tree.row-height'),
            'a row reads `var(--tn-tree-row-height)` (tokens-spec v8 section 4, row 1); the stylesheet ' +
            'says ' + value);
    }
    const rowHeight = lengthPx(rowHeights[rowHeights.length - 1]);
    assert.equal(rowHeight, tokenPx('tree.row-height'),
        'a row is 48px, the value `tree.row-height` holds in tokens.json: five levels of indent plus ' +
        'the title have to fit a 360vp screen, and 48 is the smallest row that still holds a fingertip ' +
        '(ADR 0011 sub-decision 8). The stylesheet resolves to ' + rowHeight);
    // `tokens.json`'s own note calls the toggle size "the smallest fingertip target", and the row is the
    // wider of the two: it may not fall under the handle it has to contain.
    assert.ok(rowHeight >= tokenPx('tree.toggle-size'),
        'a row may not be shorter than the ' + tokenPx('tree.toggle-size') + 'px handle inside it: ' + rowHeight);

    for (const property of ['min-width', 'min-height']) {
        const values = valueOf('body.mobile .tn-tree-toggle', property);
        assert.ok(values.length > 0, 'the expand handle declares ' + property + ' of its own');
        for (const value of values) {
            assert.equal(value, varOf('tree.toggle-size'),
                'the handle reads `var(--tn-tree-toggle-size)` (tokens-spec v8 section 4, rows 2-4); the ' +
                'stylesheet says ' + value);
            const size = lengthPx(value);
            assert.notEqual(size, null, 'the handle\'s ' + property + ' resolves to a length: ' + value);
            assert.ok(size >= tokenPx('tree.toggle-size'),
                'the handle is a touch target, so ' + property + ' must be at least the 44px ' +
                '`tree.toggle-size` declares, got ' + size);
        }
    }

    // The indent: one class per step, `calc(var(--tn-tree-indent-step) * N)` with N = 0…5
    // (tokens-spec v8 section 4, rows 6-11). Each declaration is read back through `tokens.json`, so the
    // steps are still the ones the ADR asks for - 16px a level, five levels, 80 at the deepest - and a
    // leftover `16/32/48/64/80px` literal would fail the shape assertion first.
    const INDENT_STEP = tokenPx('tree.indent-step');
    const indentRules = rules.filter((rule) => rule.selectors.some((selector) => /\.tn-indent-\d+$/.test(selector)));
    const indents = indentRules
        .map((rule) => declarations(rule).find(([name]) => name === 'padding-inline-start')?.[1])
        .filter((value) => value !== undefined);
    assert.equal(indents.length >= 6, true,
        'the indent is six steps (0, 16, 32, 48, 64, 80), one rule each, so the depth is a class and ' +
        'not an inline style');
    for (const value of indents) {
        assert.match(value, /^calc\(\s*var\(\s*--tn-tree-indent-step\s*\)\s*\*\s*\d+(?:\.\d+)?\s*\)$/,
            'an indent is `calc(var(--tn-tree-indent-step) * N)`, not a length of its own: ' + value);
        const px = lengthPx(value);
        assert.notEqual(px, null, 'an indent resolves to a length through tokens.json: ' + value);
        assert.equal(px % INDENT_STEP, 0,
            'every indent is a multiple of the token\'s ' + INDENT_STEP + 'px, which is what makes the ' +
            'depth readable as levels: ' + value + ' = ' + px + 'px');
    }
    const resolvedIndents = indents.map((value) => lengthPx(value));
    assert.equal(Math.max(...resolvedIndents), 5 * INDENT_STEP,
        'and the deepest step is five levels - 5 x ' + INDENT_STEP + ' = ' + 5 * INDENT_STEP + 'px - past ' +
        'which the indent stops growing');
    assert.equal(valueOf('body.mobile .tn-tree-root', 'padding-inline-start').length, 0,
        'the root row is styled by the same indent class as every other row: it is a row, not a header');
});
