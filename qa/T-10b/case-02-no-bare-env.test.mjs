// QA case T-10b-02 (M3 round, independent of the engineer's `qa/T-10/sync-css-contract.test.mjs`).
// Traceability: **T-10 DoD item 1, second half** — "**无裸 `env(`**（机器可查）"; contract basis
//   `web-host.md` C2: the host writes the four `--safe-area-inset-*` variables from
//   `entry/src/main/ets/core/insets.ts`, and an `env(...)` read on its own ignores that injected value.
//
// What this proves, in one line: no declaration in `55-mobile-sync.css` reads the CSS environment
// function by itself — every `env(` sits inside a `var(--safe-area-inset-…)` *fallback*, so the value the
// host injects always wins and the environment function is only what is left when it does not exist.
//
// Why the fallback form and not "no env( at all": the two halves of this crew's own history disagree in
// a useful way. `71-sync-status.css` uses no `env(` at all (the bottom bar already reserves the strip);
// `55-mobile-sync.css` needs one, because the settings dialog is not inside that bar. The rule both obey
// is the same one: read the variable, and let `env()` be its fallback — never the other way round. The
// bug this prevents is a strip of padding that is 0 on a device with a gesture bar and 34px on a
// device with a home indicator, with nothing in the logs either way.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, '..', '..');
const OVERLAY_DIR = join(repoRoot, 'compatibility', 'overlay', 'standalone');

function stripComments(css) {
    return css.replace(/\/\*[\s\S]*?\*\//g, ' ');
}

/** `[property, value]` pairs per declaration in the whole file, comments already gone. */
function declarationValues(css) {
    const text = stripComments(css);
    const out = [];
    for (const chunk of text.split(';')) {
        const colon = chunk.indexOf(':');
        if (colon < 0) {
            continue;
        }
        const property = chunk.slice(chunk.lastIndexOf('}', colon) + 1, colon).trim();
        const value = chunk.slice(colon + 1).replace(/[{}]/g, ' ').trim();
        if (value.length > 0) {
            out.push({ property, value });
        }
    }
    return out;
}

function read(name) {
    const path = join(OVERLAY_DIR, name);
    assert.ok(existsSync(path), 'the overlay file is missing: ' + path);
    return readFileSync(path, 'utf8');
}

test('T-10 DoD 1: every `env(` in the sync skin is the fallback of a safe-area variable', () => {
    const declared = declarationValues(read('55-mobile-sync.css'));
    const withEnv = declared.filter((entry) => entry.value.includes('env('));
    assert.ok(withEnv.length > 0,
        'this file is expected to read the bottom safe-area inset (its scroll container reserves the ' +
        'gesture strip). Zero reads means either the padding moved somewhere unchecked or this case is ' +
        'asserting nothing');

    const offenders = [];
    for (const entry of withEnv) {
        // The only accepted shape: `var(--safe-area-inset-<side>, env(safe-area-inset-<side>))`, possibly
        // inside a `max()`/`calc()`. Checked structurally: the whole `var(` that contains this `env(`
        // must name a `--safe-area-inset-*` variable as its first argument.
        const shape = /var\(\s*--safe-area-inset-[a-z]+\s*,\s*env\(\s*safe-area-inset-[a-z]+\s*\)\s*\)/g;
        const guarded = (entry.value.match(shape) || []).length;
        const total = (entry.value.match(/env\(/g) || []).length;
        if (guarded < total) {
            offenders.push(entry.property + ': ' + entry.value);
        }
    }
    assert.deepEqual(offenders, [],
        'a bare `env(safe-area-inset-…)` ignores the value the host injects as --safe-area-inset-* ' +
        '(web-host.md C2), so the padding is right only on the device whose environment function ' +
        'happens to agree with it: ' + offenders.join(' | '));
});

test('T-10 DoD 1: the safe-area variable is read with the right side, and the side is not switched', () => {
    const withEnv = declarationValues(read('55-mobile-sync.css')).filter((entry) => entry.value.includes('env('));
    for (const entry of withEnv) {
        const pairs = [...entry.value.matchAll(
            /var\(\s*--safe-area-inset-([a-z]+)\s*,\s*env\(\s*safe-area-inset-([a-z]+)\s*\)\s*\)/g)];
        for (const [, variableSide, envSide] of pairs) {
            assert.equal(variableSide, envSide,
                'the variable and its fallback have to be the same side, or the value silently changes ' +
                'on a device that has one and not the other: ' + entry.value);
        }
    }
    const sides = withEnv.flatMap((entry) =>
        [...entry.value.matchAll(/--safe-area-inset-([a-z]+)/g)].map((match) => match[1]));
    assert.deepEqual([...new Set(sides)], ['bottom'],
        'the sync page is a scrolled dialog: it reserves the bottom strip and nothing else. A top/left/' +
        'right inset here would be this file answering a question web-host.md C2 answers once, in the ' +
        'layout overlay: ' + JSON.stringify(sides));
});

test('T-10 DoD 1: no `env(` anywhere else in the file, including comments removed', () => {
    // The DoD says "无裸 `env(`". This is the literal reading of it, applied to the whole text rather
    // than to declarations only, so a bare `env(` inside a `@supports` prelude or a `calc()` that no
    // declaration-level parse reached cannot hide.
    const bare = stripComments(read('55-mobile-sync.css')).match(/(?<!var\(--safe-area-inset-[a-z]+,\s*)env\(/g);
    assert.equal(bare, null,
        'every `env(` has to be a fallback inside its `var(--safe-area-inset-*, …)`; found ' +
        (bare ? bare.length : 0) + ' that are not');
});

test('T-10 DoD 1: the skin reads no safe-area value of its own that the host does not inject', () => {
    // The complement: whatever `--safe-area-inset-*` names the file reads, the host has to inject them.
    // `core/insets.ts` is the single writer (T-06 DoD 1: exactly four variables).
    const insetsPath = join(repoRoot, 'entry', 'src', 'main', 'ets', 'core', 'insets.ts');
    assert.ok(existsSync(insetsPath), 'the host-side inset writer is missing: ' + insetsPath);
    const injected = new Set([...readFileSync(insetsPath, 'utf8').matchAll(/--safe-area-inset-([a-z]+)/g)]
        .map((match) => match[1]));
    assert.deepEqual([...injected].sort(), ['bottom', 'left', 'right', 'top'],
        'the host injects exactly four insets (T-06 DoD 1); the skin may only read those: ' +
        JSON.stringify([...injected]));

    const readSides = [...new Set([...stripComments(read('55-mobile-sync.css')).matchAll(/--safe-area-inset-([a-z]+)/g)]
        .map((match) => match[1]))];
    for (const side of readSides) {
        assert.equal(injected.has(side), true,
            'the skin reads --safe-area-inset-' + side + ', which `insets.ts` never writes: it would ' +
            'always take its fallback and look correct on exactly one device');
    }
});
