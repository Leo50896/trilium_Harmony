// Unit case T-53 - the phone bar goes back to the upstream source: the calendar entry returns, the
// third entry is the jump-to dialog again, and the bar's own rules are upstream's rather than ours
// (`compatibility/overlay/standalone/57-mobile-tree.css`,
//  `compatibility/build/hooks/0002-mobile-tree.mjs`,
//  `compatibility/overlay/standalone/50-mobile-layout.css`).
//
// Why this case exists: the user asked for the top search box and the bottom bar to look like upstream
// Trilium, nothing else. Three of our own changes stood in the way, each of them silent on screen until
// somebody counts entries or measures a row:
//
//  1. T-34 hid the calendar launcher with `display: none` so the bar carried five entries instead of
//     upstream's six (five launchers plus the menu).
//  2. T-37 pointed the third entry at the note map and T-38 added a capture-phase handler in the tree
//     hook so that tap would show the map in the current tab. Upstream's third entry is the jump-to
//     dialog, and the entry itself is a hidden-subtree note: the anchor that rewrote it lives in
//     `compatibility/build/upstream.json`, not in the hook. Deleting that anchor is only half the
//     repair: the note it rewrote is already in the database of every device that ran T-37, carrying
//     the note map's `#target` relation and glyph, and `hidden_subtree.ts` only writes attributes it
//     is missing - it never removes an extra one. So the anchor that stays behind is a one-time
//     cleanup: upstream's own block again, plus `enforceAttributes: true` and the attribute list the
//     entry's template supplies, which is what makes the check delete the stale attributes and write
//     upstream's values back.
//  3. T-42 and T-50 resized the row (56 -> 48 -> 40), zeroed the button margin, flattened
//     `#launcher-container` with `display: contents` and spread the items themselves. Upstream spreads
//     the launcher slots inside that container (`body.mobile #launcher-container { justify-content:
//     space-evenly }`, `apps/client/src/stylesheets/style.css`) and sizes a button
//     `calc(size - 2 * margin)`.
//
// What each assertion pins, and why it cannot be read off a screenshot: an entry that is hidden with
// `display: none` and an entry that is missing look the same in a photo of the bar, a wrapped row and
// an unwrapped one differ by two pixels, and a capture-phase handler that does nothing looks exactly
// like one that is absent. So the sources are read, and the packed bundle - which is what the phone
// really runs - is read as well.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { applyInjections, countHits, loadInjections } from '../../compatibility/build/inject.mjs';
import { findToken, readTokens } from '../../compatibility/build/tokens.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, '..', '..');
const OVERLAY_DIR = join(repoRoot, 'compatibility', 'overlay', 'standalone');
const PACKED_DIR = join(repoRoot, 'entry', 'src', 'main', 'resources', 'rawfile', 'standalone');

/**
 * The one table the bar's two lengths live in now (`docs/design/api/tokens-spec.md` v8).
 *
 * T-04 moved `--launcher-pane-horiz-size: 54px` and `--launcher-pane-horiz-button-margin: 8px` into
 * `compatibility/spec/tokens.json` as `bottombar.pane-size` and `bottombar.button-margin`, and the
 * overlay reads them as `var(--tn-*)` (tokens-spec v8 section 4, rows 14 and 15). The two assertions
 * this case makes about that pair are T-53 DoD 3's own, so since CRD 0008 they resolve the declaration
 * through this table instead of matching a literal: the row is still 54 and the margin still 8, but a
 * literal left in the stylesheet no longer satisfies them, and neither does the wrong token.
 */
const TOKENS = readTokens(join(repoRoot, 'compatibility', 'spec', 'tokens.json'));

/** The token named `name`; a slot that is gone is a failure, not a silent skip (`E_UNKNOWN_SLOT`). */
function token(name) {
    const found = findToken(TOKENS, name);
    assert.ok(found, 'tokens.json declares no `' + name + '`, so the value this case reads has no home ' +
        '(E_UNKNOWN_SLOT, tokens-spec v8 section Rules)');
    return found;
}

/** The token's `value` as a px number (`54px` -> 54); a value that is not a length is a failure. */
function tokenPx(name) {
    const value = token(name).value;
    const number = /^(\d+(?:\.\d+)?)px$/.exec(String(value).trim());
    assert.notEqual(number, null, '`' + name + '` must be a length for the bar to be sized by it, found ' +
        JSON.stringify(value));
    return Number(number[1]);
}

/** `var(--tn-<name>)`, the exact declaration value the stylesheet has to carry. */
function varOf(name) {
    return 'var(' + token(name).cssVar + ')';
}

/**
 * A declaration value as a px number, resolved through `tokens.json`: `var(--tn-x)`,
 * `calc(var(--tn-x) * N)`, and a plain `Npx`.
 *
 * The packed copy under `rawfile/standalone/` is a build artifact, so it may still hold the literal
 * this change replaced until the next build rewrites it - both shapes mean the same length, and both are
 * required to be the table's value.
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
const TREE_CSS_PATH = join(OVERLAY_DIR, '57-mobile-tree.css');
const HOOK_PATH = join(repoRoot, 'compatibility', 'build', 'hooks', '0002-mobile-tree.mjs');
const UPSTREAM_JSON_PATH = join(repoRoot, 'compatibility', 'build', 'upstream.json');
const LAYOUT_CSS_PATH = join(OVERLAY_DIR, '50-mobile-layout.css');

/** The pinned upstream tree (ADR 0003: read-only, patched in memory only). */
const UPSTREAM_ROOT = join(repoRoot, 'Trilium-0.107.0', 'Trilium-0.107.0');
const LAUNCHER_BAR_FILE = 'packages/trilium-core/src/services/hidden_subtree_launcherbar.ts';
const LAUNCHER_BAR_PATH = join(UPSTREAM_ROOT, ...LAUNCHER_BAR_FILE.split('/'));
const HIDDEN_SUBTREE_FILE = 'packages/trilium-core/src/services/hidden_subtree.ts';
const HIDDEN_SUBTREE_PATH = join(UPSTREAM_ROOT, ...HIDDEN_SUBTREE_FILE.split('/'));

/** The calendar launcher's note id, as upstream's launcher bar defines it. */
const CALENDAR_LAUNCHER_ID = '_lbMobileCalendar';

function readTreeCss() {
    assert.ok(existsSync(TREE_CSS_PATH), 'the tree stylesheet is missing: ' + TREE_CSS_PATH);
    const text = readFileSync(TREE_CSS_PATH, 'utf8');
    assert.ok(text.trim().length > 0, 'the tree stylesheet is empty: ' + TREE_CSS_PATH);
    return text;
}

test('T-53 DoD 1: the calendar launcher is no longer hidden, so the bar carries upstream\'s entries', () => {
    const css = readTreeCss();

    // The rule T-34 added, and the id it hung on. Both go: a leftover `display: none` in a comment is a
    // reader being told the entry is still hidden, which is the same wrong answer as the rule itself.
    assert.equal(css.includes(CALENDAR_LAUNCHER_ID), false,
        'the tree stylesheet still names ' + CALENDAR_LAUNCHER_ID + ': ' +
        JSON.stringify(css.slice(Math.max(0, css.indexOf(CALENDAR_LAUNCHER_ID) - 120),
            css.indexOf(CALENDAR_LAUNCHER_ID) + 120)));

    // Nothing in this file hides a launcher slot any more. The bar's entries are upstream's, and the
    // file's remaining job is the tree screen.
    assert.doesNotMatch(css, /#launcher-pane[^{]*\{[^}]*display:\s*none/i,
        'a rule still hides something inside the launcher pane');

    // A control for the two assertions above: a file gutted down to nothing would satisfy them, and it
    // would also stop being the tree stylesheet. The tree rows have to still be there.
    assert.match(css, /body\.mobile \.tn-tree-rows\s*\{/, 'the tree stylesheet no longer styles the rows');
});

test('T-53 DoD 2b: the tree hook no longer takes the launcher tap over', async () => {
    const hook = await import(pathToFileURL(HOOK_PATH).href);

    // T-38's rule was a pure helper, so the test can ask the module itself rather than its text.
    assert.equal(hook.takesOverNoteMapTap, undefined,
        'the hook still exports takesOverNoteMapTap, so some launcher tap is still being taken over');

    const block = hook.replace.join('');
    assert.ok(block.length > 1000, 'the replacement block is implausibly short: ' + block.length);

    // A capture-phase `click` listener on the launcher pane is the shape T-38 added. With it gone,
    // every entry keeps the handler upstream gave it - including the jump-to dialog.
    assert.doesNotMatch(block, /launcher-slot/, 'the injected block still reaches into a launcher slot');
    assert.doesNotMatch(block, /_lbMobileJumpTo/, 'the injected block still names the jump-to launcher id');
    assert.doesNotMatch(block, /_globalNoteMap/, 'the injected block still opens a note by the map\'s id');
    assert.doesNotMatch(block, /addEventListener\(\s*["']click["']\s*,\s*[^,]+,\s*true\s*\)/,
        'the injected block still installs a capture-phase click listener');

    // Controls: the tree itself is untouched, so a block that lost its rows does not pass by being empty.
    assert.match(block, /className="tn-tree-rows"/, 'the injected block no longer renders the tree rows');
    assert.match(block, /openNotePath\(row\.path\)/, 'the injected block no longer opens a note from a row');
});

/**
 * The text of one definition, from the beginning of the line its opening brace sits on to its closing
 * brace, braces and brackets balanced. With the leading indentation and the trailing comma it is the
 * exact string an anchor's `find` has to carry.
 */
function definitionBlock(source, needle, what) {
    const at = source.indexOf(needle);
    assert.notEqual(at, -1, 'the definition of ' + what + ' is gone: ' + JSON.stringify(needle));
    const open = source.lastIndexOf('{', at);
    let depth = 0;
    for (let index = open; index < source.length; index++) {
        const char = source[index];
        if (char === '{' || char === '[') {
            depth++;
        } else if (char === '}' || char === ']') {
            depth--;
            if (depth === 0) {
                const after = source[index + 1] === ',' ? index + 2 : index + 1;
                return source.slice(source.lastIndexOf('\n', open) + 1, after);
            }
        }
    }
    assert.fail('the definition of ' + what + ' is not closed');
}

/** One launcher entry of the bar's own file, by the id it is defined with. */
function launcherBlock(source, id) {
    return definitionBlock(source, 'id: "' + id + '",', id);
}

/** Every anchor that reaches the bar's definitions - upstream.json is the only route to them. */
function barAnchors() {
    const manifest = JSON.parse(readFileSync(UPSTREAM_JSON_PATH, 'utf8'));
    assert.ok(Array.isArray(manifest.injections), 'upstream.json no longer lists injections');
    assert.ok(manifest.injections.length >= 2,
        'the build inputs lost their other anchors: ' + JSON.stringify(manifest.injections.map((entry) => entry.id)));
    return manifest.injections.filter((entry) => entry.file === LAUNCHER_BAR_FILE);
}

/** The bar's definitions after every enabled anchor has been applied - the build's own loader and its
 *  own applier, so the text read here is the text the bundle is made from. */
async function patchedLauncherBar() {
    const source = readFileSync(LAUNCHER_BAR_PATH, 'utf8');
    const injections = (await loadInjections(UPSTREAM_JSON_PATH))
        .filter((entry) => entry.file === LAUNCHER_BAR_FILE);
    return applyInjections(source, injections);
}

test('T-53 DoD 2a: upstream\'s jump-to entry is back in the bar, and the one anchor left is a cleanup', async () => {
    const anchors = barAnchors();
    assert.equal(anchors.length, 1,
        'exactly one anchor may reach the bar - the one-time cleanup: ' +
        JSON.stringify(anchors.map((entry) => entry.id)));

    const anchor = anchors[0];
    assert.equal(anchor.enabled, true, 'the cleanup anchor "' + anchor.id + '" is not enabled, so it never runs');
    const source = readFileSync(LAUNCHER_BAR_PATH, 'utf8');
    const upstreamBlock = launcherBlock(source, '_lbMobileJumpTo');
    const find = Array.isArray(anchor.find) ? anchor.find : [anchor.find];
    assert.deepEqual(find, [upstreamBlock],
        'the anchor must find upstream\'s jump-to block verbatim: ' + JSON.stringify(find[0]));

    // The replacement hands that same entry back: same id, same title, same command, same glyph. Only
    // the enforcement is new. A replacement that moved any of them would be T-37 again, one build later.
    const replace = Array.isArray(anchor.replace) ? anchor.replace : [anchor.replace];
    const replacement = replace[0];
    for (const kept of ['id: "_lbMobileJumpTo"', 'title: t("hidden-subtree.jump-to-note-title")',
        'type: "launcher"', 'command: "jumpToNote"', 'icon: "bx bx-plus-circle"']) {
        assert.ok(replacement.includes(kept),
            'the cleanup anchor dropped ' + JSON.stringify(kept) + ' from the entry: ' + replacement);
    }
    for (const gone of ['_globalNoteMap', 'targetNoteId', 'note-map-title', 'bxs-network-chart']) {
        assert.equal(replacement.includes(gone),
            false, 'the cleanup anchor still carries ' + JSON.stringify(gone) + ': ' + replacement);
    }
    assert.match(replacement, /enforceAttributes:\s*true/,
        'without enforceAttributes the check only fills in missing attributes, so the note-map ' +
        'attributes T-37 wrote stay on the note and the tap still does nothing');
    assert.equal(anchor.enabled === true && find.length === replace.length, true,
        'find and replace are paired by position, so their counts must match');

    // Applied in memory, the entry is still the phone's jump-to slot, exactly once, and the desktop's
    // own jump entry keeps running the same command.
    const patched = await patchedLauncherBar();
    assert.equal(countHits(patched, 'id: "_lbMobileJumpTo"'), 1,
        'the phone\'s jump-to slot must exist exactly once after the anchor runs');
    assert.equal(countHits(patched, 'command: "jumpToNote"'), 2,
        'the phone entry and the desktop\'s _lbJumpTo both run upstream\'s command');
    assert.equal(countHits(patched, 'id: "_lbJumpTo"'), 1, 'the anchor touched the desktop\'s jump entry');
    assert.equal(countHits(patched, 'enforceAttributes: true'), 1,
        'the enforcement must reach exactly the slot it cleans up');
    assert.ok(launcherBlock(patched, '_lbMobileJumpTo').includes('enforceAttributes: true'),
        'the enforcement is not inside the phone\'s jump-to block');
});

/* ---------------------------------------------------------------------------------------------
 * The cleanup anchor's attribute list: what an upgraded device needs removed, and what must stay.
 * ------------------------------------------------------------------------------------------- */

/**
 * The launcher templates `hidden_subtree.ts` defines, as id -> their own attributes, read from that
 * source: the constants at the top give the ids, and each `id: LBTPL_...,` block carries its list. The
 * anchors must satisfy these lists, so a hardcoded copy here would be a second, driftable truth.
 */
function upstreamLauncherTemplates() {
    const source = readFileSync(HIDDEN_SUBTREE_PATH, 'utf8');
    const ids = new Map();
    for (const match of source.matchAll(/export const (LBTPL_[A-Z_]+) = "([^"]+)";/g)) {
        ids.set(match[1], match[2]);
    }
    assert.ok(ids.size >= 5, 'hidden_subtree.ts no longer exports the launcher template ids');

    const starts = [...source.matchAll(/id: (LBTPL_[A-Z_]+),/g)];
    assert.ok(starts.length >= 5, 'hidden_subtree.ts defines fewer launcher templates than upstream ships');
    const resolveToken = (token) => (token.startsWith('"')
        ? token.slice(1, -1)
        : (ids.get(token) ?? assert.fail('no id exported for ' + token)));

    const templates = new Map();
    for (const [index, start] of starts.entries()) {
        const end = index + 1 < starts.length ? starts[index + 1].index : source.length;
        const block = source.slice(start.index, end);
        const listStart = block.indexOf('attributes: [');
        const attributes = [];
        if (listStart !== -1) {
            const listEnd = block.indexOf(']', listStart);
            for (const attribute of block.slice(listStart, listEnd)
                .matchAll(/\{ type: "(\w+)", name: "([^"]+)", value: (LBTPL_[A-Z_]+|"[^"]*") \}/g)) {
                attributes.push({ type: attribute[1], name: attribute[2], value: resolveToken(attribute[3]) });
            }
        }
        templates.set(resolveToken(start[1]), attributes);
    }
    return { templates, ids };
}

/** One template and everything it inherits from, the way `BNote.getAttributes()` walks a template. */
function templateChain(id, templates, seen = new Set()) {
    if (seen.has(id)) {
        return [];
    }
    seen.add(id);
    const own = templates.get(id);
    assert.ok(own, 'no launcher template definition for ' + id);
    const chain = [...own];
    for (const attribute of own) {
        if (attribute.type === 'relation' && (attribute.name === 'template' || attribute.name === 'inherit')) {
            chain.push(...templateChain(attribute.value, templates, seen));
        }
    }
    return chain;
}

/** The `_lbMobileJumpTo` item the patched bundle hands `checkHiddenSubtree()`: the block is pure data
 *  plus `t(...)`, so evaluating it is the only reading that cannot drift from the shipped one. */
async function patchedJumpEntry() {
    const block = launcherBlock(await patchedLauncherBar(), '_lbMobileJumpTo').replace(/,\s*$/, '');
    return new Function('t', 'return (' + block + ');')((key) => key);
}

test('T-53 DoD 2a (upgrade): the cleanup anchor lists every attribute the entry\'s template supplies, and nothing else', async () => {
    const item = await patchedJumpEntry();

    // The entry the bundle ships is a command launcher, so `checkHiddenSubtree()` gives it
    // `_lbTplLauncherCommand` by inheritance and the enforcement only fires because it is set here.
    assert.equal(item.id, '_lbMobileJumpTo', 'the cleanup anchor is not on the phone\'s jump-to slot');
    assert.equal(item.type, 'launcher', 'the slot is no longer a launcher');
    assert.equal(item.command, 'jumpToNote', 'the slot no longer runs upstream\'s command');
    assert.equal(item.icon, 'bx bx-plus-circle', 'the slot no longer carries upstream\'s glyph');
    assert.equal(item.enforceAttributes, true,
        'without enforceAttributes nothing is ever removed, so the note map\'s #target relation stays');

    // What the list has to cover is upstream's own answer, not ours: everything the template chain
    // supplies, except the three attributes the item definition itself writes.
    const { templates, ids } = upstreamLauncherTemplates();
    const chain = templateChain(ids.get('LBTPL_COMMAND'), templates);
    const suppliedByDefinition = new Set(['template', 'command', 'iconClass']);
    const mustList = new Map(chain
        .filter((attribute) => !suppliedByDefinition.has(attribute.name))
        .map((attribute) => [attribute.name, attribute.value]));
    assert.deepEqual([...mustList.keys()].sort(), ['docName', 'launcherType'],
        'control: the command launcher template supplies exactly these two attributes - ' +
        'launcherType (which button the bar renders) and docName (the launcher\'s help page)');

    const listed = item.attributes ?? [];
    for (const [name, value] of mustList) {
        const own = listed.find((attribute) => attribute.name === name);
        assert.ok(own, 'the cleanup anchor does not list ' + name + ': enforceAttributes deletes the copy ' +
            'the template supplies, the client reads null, and the entry renders as nothing (T-37, ' +
            'evidence/M5/T-37-note-map.md section 6)');
        assert.equal(own.value, value, 'the cleanup anchor lists ' + name + ' = ' + JSON.stringify(own.value) +
            ', but the template supplies ' + JSON.stringify(value) + ', so the enforcement would rewrite ' +
            'the template\'s own copy');
    }

    // Nothing else may be listed: a name in the list is an attribute the enforcement keeps, and every
    // name outside the template's set is one of the note map's leftovers.
    assert.deepEqual(listed.map((attribute) => attribute.name).sort(), [...mustList.keys()].sort(),
        'the list must carry the template\'s two attributes and nothing else: ' +
        JSON.stringify(listed));
    for (const leftover of ['target', 'relation:target', 'relation:hoistedNote', 'label:keyboardShortcut']) {
        assert.equal(listed.some((attribute) => attribute.name === leftover), false,
            'the list keeps ' + leftover + ', an attribute only the note-map entry had - it has to be ' +
            'left out so the enforcement deletes it from the note');
    }
});

/* ---------------------------------------------------------------------------------------------
 * The second cleanup anchor: the note launcher template the first one damaged on the way.
 * ------------------------------------------------------------------------------------------- */

/**
 * `checkHiddenSubtree()` walks the attributes a launcher inherits from its template as well, and a
 * write to one of those reaches the template's own row, not the launcher's. So the first anchor's
 * enforcement rewrote `_lbTplLauncherNote`'s `launcherType` to `command` while it was cleaning the
 * jump-to entry, and that template now says `command` on every device that ran T-37. The file writes a
 * value back only for `docName`, so nothing upstream ever repairs it: every note launcher rendered
 * from that template draws as a command button with no command, and `CommandButton` returns null - the
 * bar loses the entry silently.
 *
 * The second anchor is the repair: the same template block, plus the enforcement that makes the check
 * compare values instead of only filling in what is missing. `find` is upstream's block verbatim, so a
 * drifted upstream file reddens the build rather than the phone.
 */
const NOTE_TEMPLATE_ID = '_lbTplLauncherNote';
const NOTE_TEMPLATE_ANCHOR_ID = 'mobile-launcher-template-restore';
const HIDDEN_SUBTREE_ANCHOR_PREFIX = 'the anchor that reaches hidden_subtree.ts';

/** Every anchor that reaches the hidden-subtree definition file. */
function hiddenSubtreeAnchors() {
    const manifest = JSON.parse(readFileSync(UPSTREAM_JSON_PATH, 'utf8'));
    assert.ok(Array.isArray(manifest.injections), 'upstream.json no longer lists injections');
    return manifest.injections.filter((entry) => entry.file === HIDDEN_SUBTREE_FILE);
}

/**
 * One definition block evaluated as the data it is: the block carries `t(...)` calls and the
 * `LBTPL_*` constants, so it needs those two bindings and nothing else. This reads the shipped value
 * of every attribute instead of a second copy of it in this file.
 */
function evaluateDefinition(block, bindings) {
    const body = block.replace(/,\s*$/, '');
    const names = Object.keys(bindings);
    const factory = new Function('t', ...names, 'return (' + body + ');');
    return factory((key) => key, ...names.map((name) => bindings[name]));
}

test('T-53 DoD 2c: the note launcher template is enforced back to its own values', async () => {
    const anchors = hiddenSubtreeAnchors();
    assert.equal(anchors.length, 1,
        'exactly one anchor may reach ' + HIDDEN_SUBTREE_FILE + ': ' +
        JSON.stringify(anchors.map((entry) => entry.id)));
    const anchor = anchors[0];
    assert.equal(anchor.id, NOTE_TEMPLATE_ANCHOR_ID,
        HIDDEN_SUBTREE_ANCHOR_PREFIX + ' is not the template repair: ' + anchor.id);
    assert.equal(anchor.enabled, true,
        HIDDEN_SUBTREE_ANCHOR_PREFIX + ' "' + anchor.id + '" is not enabled, so the template stays broken');

    const source = readFileSync(HIDDEN_SUBTREE_PATH, 'utf8');
    const upstreamBlock = definitionBlock(source, 'id: LBTPL_NOTE_LAUNCHER,', NOTE_TEMPLATE_ID);
    const find = Array.isArray(anchor.find) ? anchor.find : [anchor.find];
    assert.deepEqual(find, [upstreamBlock],
        'the anchor must find upstream\'s template block verbatim: ' + JSON.stringify(find[0]));

    const replace = Array.isArray(anchor.replace) ? anchor.replace : [anchor.replace];
    assert.equal(replace.length, find.length, 'find and replace are paired by position, so their counts must match');

    // Evaluated rather than pattern-matched: the point of the anchor is the value each attribute ends
    // up with, and a list read through a regular expression cannot prove that.
    const { templates, ids } = upstreamLauncherTemplates();
    const bindings = Object.fromEntries(ids);
    const before = evaluateDefinition(find[0], bindings);
    const after = evaluateDefinition(replace[0], bindings);

    // Upstream's own block carries no enforcement - without this the anchor would be a no-op that
    // still looks like a cleanup.
    assert.equal(before.enforceAttributes, undefined,
        'the find block is no longer upstream\'s text: it already carries enforceAttributes');
    assert.equal(after.enforceAttributes, true,
        'without enforceAttributes the check only fills in missing attributes, so the template\'s ' +
        'launcherType stays "command" and every note launcher renders as nothing');

    // The same note, still a template: a replacement that moved its id, its type or its title would
    // hand the phone a different note instead of the one the launchers inherit from.
    assert.equal(after.id, NOTE_TEMPLATE_ID, 'the anchor no longer targets the note launcher template');
    assert.equal(after.type, 'doc', 'the template is no longer a doc note');
    assert.equal(after.title, 'hidden-subtree.note-launcher-title', 'the template\'s title moved');

    // The list has to be exactly what the definition supplies, in upstream's own values: a name left
    // out is an attribute the enforcement deletes from the template (and the launcher renders as
    // nothing), a value of ours is one the phone would keep.
    assert.deepEqual(after.attributes, templateChain(NOTE_TEMPLATE_ID, templates),
        'the enforcement list is not upstream\'s own set of template attributes: ' +
        JSON.stringify(after.attributes));
    assert.equal(after.attributes.find((attribute) => attribute.name === 'launcherType')?.value, 'note',
        'the template would keep a launcherType other than "note", which is the value T-37 broke');

    // Nothing of the note map may come back through this anchor: the template is the note launcher's,
    // and the map's target, title and glyph belong to the entry the first anchor cleans up. Only the
    // text the anchor actually plants is read here - `$note` is the entry's own account of the cause,
    // and it names the map to explain what went wrong. A fresh install is unaffected for the same
    // reason the list above is exact: there the template already holds these values, so the
    // enforcement has nothing to write.
    const text = [...find, ...replace].join('\n');
    for (const leftover of ['_globalNoteMap', 'targetNoteId', 'note-map-title', 'bxs-network-chart']) {
        assert.equal(text.includes(leftover), false,
            'the template anchor writes ' + JSON.stringify(leftover) + ' back: ' + text);
    }

    // Applied through the build's own loader and applier, so the text below is the text the bundle is
    // made from. The template is enforced, and nothing else in the file moved with it.
    const injections = (await loadInjections(UPSTREAM_JSON_PATH))
        .filter((entry) => entry.file === HIDDEN_SUBTREE_FILE);
    const patched = applyInjections(source, injections);
    const patchedBlock = definitionBlock(patched, 'id: LBTPL_NOTE_LAUNCHER,', NOTE_TEMPLATE_ID);
    assert.match(patchedBlock, /enforceAttributes:\s*true/,
        'the enforcement is not inside the note launcher template: ' + patchedBlock);
    assert.equal(countHits(patched, 'name: "launcherType", value: "note"'), 1,
        'the note launcher template must stay the only definition that says launcherType = note');

    // Controls: the templates the launchers inherit their other types from are untouched, so an anchor
    // that rewrote the whole file cannot pass by being thorough.
    for (const [token, value] of [
        ['LBTPL_COMMAND', 'command'],
        ['LBTPL_SCRIPT', 'script'],
        ['LBTPL_WIDGET', 'builtinWidget'],
        ['LBTPL_CUSTOM_WIDGET', 'customWidget']
    ]) {
        assert.ok(definitionBlock(patched, 'id: ' + token + ',', token)
            .includes('name: "launcherType", value: "' + value + '"'),
        'the anchor rewrote ' + token + ', so launchers of that type would render the wrong way');
    }
});

/** One definition of the packed bundle, minified by the bundler: no line breaks, no spaces around the
 *  colon, and strings in backticks. `what` names the marker the block is found by. */
function packedDefinitionBlock(text, marker) {
    const at = text.indexOf(marker);
    assert.notEqual(at, -1, 'the packed bundle no longer defines ' + marker);
    const open = text.lastIndexOf('{', at);
    let depth = 0;
    for (let index = open; index < text.length; index++) {
        const char = text[index];
        if (char === '{' || char === '[') {
            depth++;
        } else if (char === '}' || char === ']') {
            depth--;
            if (depth === 0) {
                return text.slice(open, index + 1);
            }
        }
    }
    return assert.fail('the packed definition of ' + marker + ' is not closed');
}

test('T-53 DoD 2c (packed): the bundle enforces the note launcher template', () => {
    const marker = 'id:LBTPL_NOTE_LAUNCHER';
    const carriers = packedScripts().filter((file) => readFileSync(file, 'utf8').includes(marker));
    assert.equal(carriers.length, 1,
        'the packed bundle must carry the note launcher template exactly once: ' + JSON.stringify(carriers));

    const block = packedDefinitionBlock(readFileSync(carriers[0], 'utf8'), marker);
    assert.match(block, /name:`launcherType`,value:`note`/,
        'the packed template does not say launcherType = note: ' + block);
    assert.match(block, /enforceAttributes:!0/,
        'the packed template carries no enforcement, so the phone never repairs the value: ' + block);
    assert.equal(block.includes('_globalNoteMap'), false,
        'the packed template points at the note map: ' + block);

    // Controls: the template is still the note launcher's, with all six of its attributes.
    for (const name of ['template', 'launcherType', 'relation:target', 'relation:hoistedNote',
        'label:keyboardShortcut', 'docName']) {
        assert.ok(block.includes('name:`' + name + '`'),
            'the packed template lost ' + JSON.stringify(name) + ': ' + block);
    }
});

/* ---------------------------------------------------------------------------------------------
 * The bottom bar's own stylesheet.
 * ------------------------------------------------------------------------------------------- */

/** Upstream's own pair from `theme-next/base.css` - `--launcher-pane-horiz-size: 54px` and
 *  `--launcher-pane-horiz-button-margin: 8px` - and the button box upstream's `!important`
 *  `calc(size - 2 * margin)` derives from it: `calc(54 - 2 * 8) = 38px`. T-42 cut the row to 48 and
 *  T-50 to 40 with a zero margin; this task puts the upstream pair back, and nothing in the overlay
 *  raises the box above what that pair computes (CRD 0024 moves M5 DoD 7's floor to >= 38).
 *  The two lengths are read from `tokens.json` since CRD 0008 (`bottombar.pane-size`,
 *  `bottombar.button-margin`); the 38 is the arithmetic over them, which the device read as 114
 *  physical px at density 3. */
const BAR_ROW = tokenPx('bottombar.pane-size');
const BAR_BUTTON_MARGIN = tokenPx('bottombar.button-margin');
const BAR_BUTTON = BAR_ROW - 2 * BAR_BUTTON_MARGIN;

function stripCssComments(css) {
    return css.replace(/\/\*[\s\S]*?\*\//g, ' ');
}

/** Every rule in the stylesheet as `{ selectors, body }`. `@media` is not descended into separately -
 *  the file puts no rule inside a rule, so one flat pass reads every declaration. */
function styleRules(css) {
    const code = stripCssComments(css);
    const rules = [];
    for (const match of code.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
        rules.push({
            selectors: match[1].split(',').map((selector) => selector.trim()).filter(Boolean),
            body: match[2]
        });
    }
    return rules;
}

/** `[property, value]` pairs of one rule body, `!important` stripped. */
function declarationsOf(body) {
    return body
        .split(';')
        .map((part) => part.trim())
        .filter(Boolean)
        .map((part) => {
            const colon = part.indexOf(':');
            const value = colon === -1 ? '' : part.slice(colon + 1).trim();
            return [colon === -1 ? part : part.slice(0, colon).trim(), value.replace(/\s*!important\s*$/, '')];
        });
}

/** Every declaration of every rule whose selector list has one selector matching `matches`. */
function declaredBy(rules, matches) {
    const found = [];
    for (const rule of rules) {
        if (!rule.selectors.some(matches)) {
            continue;
        }
        for (const [property, value] of declarationsOf(rule.body)) {
            found.push({ property, value, selectors: rule.selectors });
        }
    }
    return found;
}

/** The last value declared for `property` by any rule matching `matches`, or undefined. */
function lastValue(rules, matches, property) {
    const hits = declaredBy(rules, matches).filter((entry) => entry.property === property);
    return hits.length > 0 ? hits[hits.length - 1].value : undefined;
}

/** The bar's own rule (`body.mobile #mobile-bottom-bar`), not a rule that reaches into it. */
const theBarAlone = (selector) => selector.trim() === 'body.mobile #mobile-bottom-bar';

/** The pane, its container and the three item shapes inside it - what T-50 laid out by hand. */
const insideTheBar = (selector) => /#mobile-bottom-bar\b/.test(selector);

test('T-53 DoD 3: none of the bottom bar\'s T-42/T-50 layout rules are left', () => {
    assert.ok(existsSync(LAYOUT_CSS_PATH), 'the layout overlay is missing: ' + LAYOUT_CSS_PATH);
    const css = readFileSync(LAYOUT_CSS_PATH, 'utf8');
    const rules = styleRules(css);

    // T-50 flattened `#launcher-container` so the five items became the pane's own, then spread them
    // there. Upstream spreads the launcher slots inside that container instead, so the flattening and
    // everything that only worked on the flattened row have to be gone together.
    assert.equal(css.includes('display: contents'), false,
        'the overlay still flattens #launcher-container, which makes upstream\'s own spread apply to the wrong box');

    for (const property of ['justify-content', 'align-items', 'overflow-x', 'overflow-y', 'column-gap']) {
        const value = lastValue(rules, (selector) => /#launcher-pane\s*$/.test(selector), property);
        assert.equal(value, undefined,
            'the overlay still sets ' + property + ' on the launcher pane (' + value + '), which is where ' +
            'upstream decides the distribution');
    }

    // The gap variable T-50 introduced for its centred group, and the glyph size it derived from the row.
    assert.equal(css.includes('--tn-bottom-bar-item-gap'), false, 'the T-50 gap variable is still declared');
    assert.equal(lastValue(rules, theBarAlone, '--launcher-pane-horiz-icon-size'), undefined,
        'the overlay still derives the glyph size from the row, which shrinks upstream\'s 20px glyph');

    // The item margins T-50 zeroed so its `space-evenly` would stay even. Upstream's own margins are
    // what space the slots, so they come back.
    const itemMargins = declaredBy(rules, (selector) => insideTheBar(selector) &&
        /\.(launcher-button|right-dropdown-widget|global-menu)\b/.test(selector) && /#launcher-pane\b/.test(selector));
    assert.deepEqual(itemMargins.filter((entry) => entry.property === 'margin'), [],
        'the overlay still zeroes a bar item\'s margin');

    // And the menu glyph rule that only existed to undo the derived glyph size.
    assert.deepEqual(declaredBy(rules, (selector) => /\.global-menu\s+\.global-menu-button\s*$/.test(selector)), [],
        'the overlay still gives the global menu\'s glyph the launcher glyph size');

    // The row and the box inside it, read from the bar's own rule: upstream's 54 and 8, so upstream
    // computes `54 - 2 * 8 = 38` for a button. The overlay no longer floors that box - the floor T-05
    // and T-42 carried is what held it at 44 while the row shrank, and with upstream's pair back there
    // is nothing to hold up. Both lengths are tokens since T-04 (`bottombar.pane-size`,
    // `bottombar.button-margin`), so the declaration has to name its token and resolve to its value.
    const rowValue = lastValue(rules, theBarAlone, '--launcher-pane-horiz-size');
    const marginValue = lastValue(rules, theBarAlone, '--launcher-pane-horiz-button-margin');
    assert.equal(rowValue, varOf('bottombar.pane-size'),
        'the bar row must read `var(--tn-bottombar-pane-size)` (tokens-spec v8 section 4, row 14), not ' + rowValue);
    assert.equal(marginValue, varOf('bottombar.button-margin'),
        'the button margin must read `var(--tn-bottombar-button-margin)` (tokens-spec v8 section 4, row 15), ' +
        'not ' + marginValue);
    assert.equal(lengthPx(rowValue), BAR_ROW,
        'the bar row is not ' + BAR_ROW + 'px, the value `bottombar.pane-size` holds in tokens.json: ' + rowValue);
    assert.equal(lengthPx(marginValue), BAR_BUTTON_MARGIN,
        'the button margin is not ' + BAR_BUTTON_MARGIN + 'px, the value `bottombar.button-margin` holds in ' +
        'tokens.json: ' + marginValue);
    assert.equal(BAR_BUTTON, 38,
        'the arithmetic this case pins, against the device reading: ' + BAR_ROW + ' - 2 * ' +
        BAR_BUTTON_MARGIN + ' = 38 (a 114 physical px button at density 3)');

    // No floor of our own on the bar's buttons: upstream's `width`/`height` carry `!important`, so a
    // minimum here could only lift the box away from the pair above and paint a plate outside the row.
    for (const property of ['min-width', 'min-height']) {
        const value = lastValue(rules, (selector) => insideTheBar(selector) &&
            /\.(launcher-button|global-menu)\b/.test(selector), property);
        assert.equal(value, undefined,
            'the overlay still floors a bar button with ' + property + ': ' + value);
    }

    // Controls: the file still does its other jobs, so a file emptied of rules cannot pass.
    assert.match(css, /--mobile-bottom-offset/, 'the gesture-strip reserve is gone from the overlay');
    assert.match(css, /body\.mobile #detail-container \.title-row/, 'the note screen\'s title bar is gone');
});

/* ---------------------------------------------------------------------------------------------
 * The packed bundle - what the phone actually loads.
 * ------------------------------------------------------------------------------------------- */

/** Upstream's phone bar, in upstream's order: five launcher slots
 *  (`hidden_subtree_launcherbar.ts`, `mobileVisibleLaunchers`) and the global menu, which the pane
 *  renders beside the container (`global_menu.tsx`, `className="global-menu"`). Six entries. */
const UPSTREAM_MOBILE_LAUNCHERS = [
    '_lbMobileBackInHistory',
    '_lbMobileForwardInHistory',
    '_lbMobileJumpTo',
    '_lbMobileCalendar',
    '_lbMobileTabSwitcher'
];
const GLOBAL_MENU = 'global-menu';

/** Every packed `.js` under the bundle, so the list can be found wherever the build put it. */
function packedScripts() {
    const files = [];
    const walk = (dir) => {
        for (const entry of readdirSync(dir, { withFileTypes: true })) {
            const full = join(dir, entry.name);
            if (entry.isDirectory()) {
                walk(full);
            } else if (entry.name.endsWith('.js') || entry.name.endsWith('.mjs')) {
                files.push(full);
            }
        }
    };
    assert.ok(existsSync(PACKED_DIR), 'the packed bundle is missing: ' + PACKED_DIR + ' (run the build)');
    walk(PACKED_DIR);
    assert.ok(files.length > 0, 'the packed bundle holds no scripts');
    return files;
}

/** The launcher ids of the packed bar, in the order the bundle lists them, from the one chunk that
 *  carries `mobileVisibleLaunchers`. */
function packedBarEntries() {
    const marker = 'mobileVisibleLaunchers';
    const carriers = packedScripts().filter((file) => readFileSync(file, 'utf8').includes(marker));
    assert.ok(carriers.length > 0, 'no packed script defines ' + marker + ' - the bundle does not carry the bar');

    const found = [];
    for (const file of carriers) {
        const text = readFileSync(file, 'utf8');
        for (let at = text.indexOf(marker); at !== -1; at = text.indexOf(marker, at + 1)) {
            const open = text.indexOf('[', at);
            assert.notEqual(open, -1, 'the packed bar list has no array: ' + file);
            let depth = 0;
            let close = -1;
            for (let index = open; index < text.length; index++) {
                const char = text[index];
                if (char === '[' || char === '{') depth++;
                else if (char === ']' || char === '}') {
                    depth--;
                    if (depth === 0) {
                        close = index;
                        break;
                    }
                }
            }
            assert.notEqual(close, -1, 'the packed bar list is not closed: ' + file);
            const slice = text.slice(open, close + 1);
            found.push({ file, slice, ids: [ ...slice.matchAll(/id:`([^`]+)`/g) ].map((match) => match[1]) });
        }
    }
    assert.ok(found.length >= 1, 'the packed bar list could not be read');
    return found;
}

test('T-53 DoD 4: the packed bar carries upstream\'s six entries, in upstream\'s order', () => {
    const lists = packedBarEntries();
    const list = lists[0];
    assert.ok(list.ids.length > 0, 'the packed bar list names no launcher: ' + list.slice.slice(0, 200));

    assert.deepEqual(list.ids, UPSTREAM_MOBILE_LAUNCHERS,
        'the packed bar is not upstream\'s five launcher slots in upstream\'s order (' + list.file + ')');

    // The sixth entry: the global menu the pane renders beside the container, so "six" is not a guess
    // about how many launchers upstream happens to list.
    const pane = packedScripts().find((file) => readFileSync(file, 'utf8').includes(GLOBAL_MENU));
    assert.ok(pane, 'the packed bundle renders no ' + GLOBAL_MENU + ', so the bar has five entries, not six');

    // The CSS the phone runs, straight out of the pack: the two files this task edited.
    const packedTreeCss = readFileSync(join(PACKED_DIR, 'overlay', '57-mobile-tree.css'), 'utf8');
    assert.equal(packedTreeCss.includes(CALENDAR_LAUNCHER_ID), false,
        'the packed tree stylesheet still names ' + CALENDAR_LAUNCHER_ID);
    const packedLayoutCss = readFileSync(join(PACKED_DIR, 'overlay', '50-mobile-layout.css'), 'utf8');
    // What the phone really ships. The packed copy is a build artifact: until the next build rewrites
    // it, it still holds the literal T-04 replaced, and after that build it holds the `var()` - both
    // mean the same length, and both must be the value `tokens.json` declares, so the length is resolved
    // rather than matched as text.
    const packedRow = /--launcher-pane-horiz-size:\s*([^;}]+)/.exec(packedLayoutCss)?.[1];
    const packedMargin = /--launcher-pane-horiz-button-margin:\s*([^;}]+)/.exec(packedLayoutCss)?.[1];
    assert.equal(lengthPx(packedRow), BAR_ROW,
        'the packed layout stylesheet does not carry the ' + BAR_ROW + 'px row (`bottombar.pane-size`); ' +
        'it says ' + packedRow);
    assert.equal(lengthPx(packedMargin), BAR_BUTTON_MARGIN,
        'the packed layout stylesheet does not carry the ' + BAR_BUTTON_MARGIN + 'px button margin ' +
        '(`bottombar.button-margin`); it says ' + packedMargin);
    assert.equal(packedLayoutCss.includes('display: contents'), false,
        'the packed layout stylesheet still flattens the launcher container');
});

test('T-53 DoD 2a (packed): the third entry in the bundle is the jump-to dialog, not the note map', () => {
    const list = packedBarEntries()[0];
    const jumpEntry = list.slice.slice(list.slice.indexOf(UPSTREAM_MOBILE_LAUNCHERS[2]),
        list.slice.indexOf(UPSTREAM_MOBILE_LAUNCHERS[3]));
    assert.ok(jumpEntry.length > 0, 'the packed bar has no ' + UPSTREAM_MOBILE_LAUNCHERS[2] + ' entry');

    assert.match(jumpEntry, /command:`jumpToNote`/,
        'the packed jump-to entry no longer runs upstream\'s command: ' + jumpEntry.slice(0, 200));
    assert.equal(jumpEntry.includes('_globalNoteMap'), false,
        'the packed jump-to entry still points at the note map: ' + jumpEntry.slice(0, 200));
});
