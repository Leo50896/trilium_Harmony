// T-26 — the note list a restore is judged against.
//
// DoD 2 compares two note lists, one taken before the restore and one after: the titles, and the
// count. The list comes off the device's accessibility tree (`uitest dumpLayout` of the app's
// "this note" screen), which prints the parent note's children under a heading the app itself
// writes — "8 条子笔记" here, "N child notes" in the English interface.
//
// Two properties of that screen are what make a naive comparison wrong, and both are handled below:
//   - the heading states the real child count even when only some rows fit on screen, so a short
//     dump can look like a smaller database. Each list therefore carries its own `declaredCount`,
//     and a dump whose rows disagree with its heading is not usable as evidence;
//   - titles repeat ("未命名笔记" appears three times in this database), so equality is over the
//     multiset of titles, not over their set.
//
// @module

import { readFileSync } from 'node:fs';

/** The heading the app writes above the children: "8 条子笔记", "8 child notes". */
const LIST_HEADING = /^(\d+)\s*(?:条子笔记|child notes?)$/;

/**
 * Reads one `uitest dumpLayout` document into `{ declaredCount, titles }`.
 *
 * Every row is a `button` sibling after the heading; rows carry a leading space where an icon sits,
 * and the one row with a disclosure chevron trails a space, so titles are whitespace-collapsed and
 * trimmed. Throws when the dump holds no such heading, rather than returning an empty list: a
 * missing heading means the wrong screen was dumped, which is not "no notes".
 */
export function extractNoteList(layout) {
    const heading = findNode(layout, (text) => LIST_HEADING.test(text));
    if (!heading || !heading.parent) {
        throw new Error('the dump holds no child-note heading; was the "this note" screen open?');
    }

    const siblings = heading.parent.children || [];
    const rows = siblings
        .slice(siblings.indexOf(heading.node) + 1)
        .filter((node) => isButton(node) && nodeText(node) !== '')
        .map((node) => nodeText(node).replace(/\s+/g, ' ').trim());

    return {
        declaredCount: Number(LIST_HEADING.exec(nodeText(heading.node))[1]),
        titles: rows
    };
}

/** A dump on disk, as `extractNoteList()` would return it. */
export function readNoteListFile(path) {
    return JSON.parse(readFileSync(path, 'utf8'));
}

/**
 * Compares the two lists a restore is measured by.
 *
 * `equal` is true only when both dumps were complete and hold the same titles the same number of
 * times. `missing` and `extra` name what a restored database lost or invented; `declaredMismatch`
 * says one of the dumps was scrolled, which makes any comparison built on it worthless.
 */
export function compareNoteLists(before, after) {
    const countBefore = before.titles.length;
    const countAfter = after.titles.length;
    const declaredMismatch = before.declaredCount !== countBefore || after.declaredCount !== countAfter;

    const remaining = [...after.titles];
    const missing = [];
    for (const title of before.titles) {
        const at = remaining.indexOf(title);
        if (at === -1) {
            missing.push(title);
        } else {
            remaining.splice(at, 1);
        }
    }
    const extra = remaining;

    return {
        equal: !declaredMismatch && missing.length === 0 && extra.length === 0,
        countBefore,
        countAfter,
        missing,
        extra,
        declaredMismatch
    };
}

/** One line a report can quote, naming what differs. */
export function formatComparison(result) {
    const parts = [`before ${result.countBefore}, after ${result.countAfter}`];
    if (result.missing.length) {
        parts.push(`missing: ${result.missing.join(', ')}`);
    }
    if (result.extra.length) {
        parts.push(`extra: ${result.extra.join(', ')}`);
    }
    if (result.declaredMismatch) {
        parts.push('a dump disagreed with its own heading, so it was scrolled and proves nothing');
    }
    if (parts.length === 1) {
        parts.push('same titles, same counts');
    }
    return parts.join('; ');
}

function isButton(node) {
    return (node.attributes?.type ?? '') === 'button';
}

/**
 * A row's title, without the icon glyphs the accessibility text carries.
 *
 * Measured on the device: a row reads `"\uEBA1 Calendar \uEA50"` — a leading private-use glyph for
 * the note-type icon and, where the row has a disclosure chevron, a trailing one. Neither is part of
 * the title, and keeping them would make every capture differ from every other one.
 */
function nodeText(node) {
    const attributes = node.attributes ?? {};
    const raw = attributes.text ?? attributes.originalText ?? '';
    return raw
        .replace(/[\uE000-\uF8FF]/g, '')
        .replace(/[\u0000-\u001F\u007F\u200B-\u200F\uFEFF]/g, '')
        .trim();
}

/**
 * Depth-first search for the node whose text matches, returning it and its parent.
 *
 * The parent is what makes the rows readable: the screen prints them as the heading's siblings, and
 * a heading with no parent cannot be one.
 */
function findNode(node, matches, parent = null) {
    if (matches(nodeText(node))) {
        return { node, parent };
    }
    for (const child of node.children ?? []) {
        const found = findNode(child, matches, node);
        if (found) {
            return found;
        }
    }
    return null;
}
