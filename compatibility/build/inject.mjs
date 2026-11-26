#!/usr/bin/env node
/**
 * The anchor mechanism of the HarmonyOS build: how our changes reach a bundle
 * built from an upstream tree nobody is allowed to edit (ADR 0003).
 *
 * An anchor is a piece of upstream text plus what to put in its place. The
 * replacement happens in memory, inside the Vite `transform` hook, so the file
 * on disk stays byte-for-byte upstream's. Three rules make that safe, and all
 * three live here so that the build script and the Vite config cannot disagree
 * about them:
 *
 *   1. a `find` must hit exactly once. Zero hits means the anchor drifted and
 *      the replacement would silently do nothing; two means upstream holds two
 *      candidates and the wrong one might be rewritten. Both stop the build.
 *   2. source text and anchor are normalized the same way before comparing
 *      (`\r\n` and `\r` to `\n`, trailing whitespace dropped per line), and the
 *      normalized text is what the bundler receives.
 *   3. `enabled: false` means "not applied, not validated, not resolved" - that
 *      is how an entry can be born in `upstream.json` before the task that
 *      fills in its hook (T-03's `main-host-hook`) without breaking the builds
 *      in between.
 *
 * The overlay half is the other half of ADR 0003: our own CSS and glue are plain
 * files under `compatibility/overlay/standalone/`, copied into `dist/overlay/`
 * after the build, and the number prefix *is* the load order. `overlayTags`
 * turns a directory listing into the tags `transformIndexHtml` injects.
 *
 * Everything here is a pure function of its arguments except `loadInjections`,
 * which reads the manifest and imports a hook module. Both are unit-tested by
 * `qa/T-02/inject.test.mjs`.
 */
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

/**
 * Where our own CSS and glue live, relative to the repository root. Both the
 * Vite config (which injects the tags) and the build script (which copies the
 * files into `dist/overlay/`) resolve this one string, so the URL the page asks
 * for and the file that answers it cannot drift apart.
 */
export const OVERLAY_DIRECTORY = 'compatibility/overlay/standalone';

/**
 * Collapses the differences that are invisible in an editor but fatal to a
 * string search: a checkout with CRLF line endings, and editors that leave
 * trailing spaces behind. Applied to the source AND to the anchor.
 */
export function normalizeText(text) {
    return text
        .replace(/\r\n/g, '\n')
        .replace(/\r/g, '\n')
        .split('\n')
        .map((line) => line.replace(/[ \t]+$/, ''))
        .join('\n');
}

/** How many non-overlapping times `findText` occurs in `sourceText`, both normalized. */
export function countHits(sourceText, findText) {
    const haystack = normalizeText(sourceText);
    const needle = normalizeText(findText);
    if (needle.length === 0) {
        throw new Error('an anchor needs non-empty text to find');
    }
    let hits = 0;
    let index = haystack.indexOf(needle);
    while (index !== -1) {
        hits++;
        index = haystack.indexOf(needle, index + needle.length);
    }
    return hits;
}

/**
 * Applies every enabled anchor to `sourceText` and returns the normalized text.
 *
 * `injections` are the entries `loadInjections` returns: `find` and `replace`
 * are arrays of the same length, so one anchor id can rewrite several disjoint
 * blocks of one file without becoming several anchors.
 *
 * Throws when an enabled `find` hits zero or two or more times; the message
 * carries the anchor id and the text, because the reader of that failure is
 * someone staring at a build that used to be green.
 */
export function applyInjections(sourceText, injections) {
    let text = normalizeText(sourceText);
    for (const injection of injections) {
        if (injection.enabled !== true) {
            continue;
        }
        const finds = toTextList(injection.find, 'find', injection.id);
        const replaces = toTextList(injection.replace, 'replace', injection.id);
        if (finds.length !== replaces.length) {
            throw new Error('anchor "' + injection.id + '" has ' + finds.length + ' find block(s) but ' +
                replaces.length + ' replace block(s); they are paired by position, so the counts must match');
        }
        for (const [position, find] of finds.entries()) {
            const hits = countHits(text, find);
            if (hits !== 1) {
                throw new Error('anchor "' + injection.id + '" hits ' + hits + ' time(s) in ' + injection.file +
                    ', expected exactly 1. The upstream text it was written against is:\n' +
                    JSON.stringify(normalizeText(find)) +
                    '\nEither the upstream tree changed (re-derive the anchor) or the anchor is too short ' +
                    '(add enough context to make it unique).');
            }
            const needle = normalizeText(find);
            // A function, not a string: a replacement containing `$&` or `$1`
            // must be inserted literally.
            text = text.replace(needle, () => replaces[position]);
        }
    }
    return text;
}

/**
 * The tags `transformIndexHtml` injects for a listing of
 * `compatibility/overlay/standalone/`: every `*.css` by file name ascending,
 * then every `NN-*.js` by file name ascending, all into `<head>`.
 *
 * `<head>` is what puts them before the upstream entry script, which sits in
 * `<body>` and boots the application - a stylesheet arriving after it would
 * repaint the page, and a glue script arriving after it would run too late.
 * Anything else in the directory is copied into `dist/overlay/` but not
 * injected, which is what keeps a `.md` note or an unused draft out of the page.
 */
export function overlayTags(overlayFileNames) {
    const names = [...overlayFileNames].sort();
    const css = names.filter((name) => name.endsWith('.css'));
    const scripts = names.filter((name) => /^\d+-[^/]*\.js$/.test(name));
    const tags = [];
    for (const name of css) {
        tags.push({ tag: 'link', attrs: { rel: 'stylesheet', href: 'overlay/' + name }, injectTo: 'head-prepend' });
    }
    for (const name of scripts) {
        tags.push({ tag: 'script', attrs: { type: 'module', src: 'overlay/' + name }, injectTo: 'head-prepend' });
    }
    return tags;
}

/**
 * Reads `compatibility/build/upstream.json` and returns its `injections`
 * entries with `find` and `replace` as same-length string arrays.
 *
 * An enabled entry whose `replace` is `{ "hook": "<path>" }` imports that module
 * and reads its `replace` export, which is a string or an array of strings. The
 * hook file is how a multi-block rewrite stays reviewable as code instead of
 * becoming one long JSON string - and it belongs to the task that writes the
 * rewrite (T-03), not to this loader.
 */
export async function loadInjections(upstreamJsonPath) {
    const manifest = JSON.parse(readFileSync(upstreamJsonPath, 'utf8'));
    if (!Array.isArray(manifest.injections)) {
        throw new Error(upstreamJsonPath + ' has no "injections" array');
    }
    const baseDir = dirname(upstreamJsonPath);
    const injections = [];
    for (const entry of manifest.injections) {
        if (typeof entry.id !== 'string' || entry.id.length === 0) {
            throw new Error('an injection entry has no "id": ' + JSON.stringify(entry));
        }
        if (typeof entry.file !== 'string' || entry.file.length === 0) {
            throw new Error('anchor "' + entry.id + '" has no "file"');
        }
        const finds = toTextList(entry.find, 'find', entry.id);
        if (entry.enabled !== true) {
            // Neither validated nor resolved: the hook of a disabled anchor may
            // not exist yet, and the task that enables it owns both.
            injections.push({ id: entry.id, file: entry.file, find: finds, replace: null, enabled: false });
            continue;
        }
        const replaces = await resolveReplace(entry.replace, baseDir, entry.id);
        if (finds.length !== replaces.length) {
            throw new Error('anchor "' + entry.id + '" has ' + finds.length + ' find block(s) but ' +
                replaces.length + ' replace block(s); find and replace are paired by position');
        }
        injections.push({ id: entry.id, file: entry.file, find: finds, replace: replaces, enabled: true });
    }
    return injections;
}

/** The `replace` of an entry, resolved to a list of replacement blocks. */
async function resolveReplace(replace, baseDir, id) {
    if (typeof replace === 'string') {
        return [replace];
    }
    if (Array.isArray(replace)) {
        return toTextList(replace, 'replace', id);
    }
    if (replace !== null && typeof replace === 'object' && typeof replace.hook === 'string') {
        const hookPath = resolve(baseDir, replace.hook);
        const module = await import(pathToFileURL(hookPath).href);
        if (module.replace === undefined) {
            throw new Error('anchor "' + id + '" names the hook ' + replace.hook +
                ', which must export `replace` (a string or an array of strings)');
        }
        return toTextList(module.replace, 'replace', id);
    }
    throw new Error('anchor "' + id + '" needs a "replace": a string, an array of strings, or {"hook": "<path>"}');
}

function toTextList(value, field, id) {
    const list = Array.isArray(value) ? value : [value];
    for (const item of list) {
        if (typeof item !== 'string' || item.length === 0) {
            throw new Error('anchor "' + id + '" needs "' + field + '" to be non-empty text, got ' +
                JSON.stringify(item));
        }
    }
    return list;
}
