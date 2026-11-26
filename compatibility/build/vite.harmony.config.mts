/**
 * The Vite config the HarmonyOS bundle is built with (ADR 0003).
 *
 * It does not restate upstream's config: it imports upstream's
 * `apps/standalone/vite.config.mts`, resolves its factory, and returns that
 * config with two plugins added. Everything upstream needs at build time - the
 * static-copy targets, the SQLite wasm copy, the alias table, `root`, `base: ""`
 * - therefore stays upstream's, and an upstream change to it arrives here
 * without a second copy to keep in step.
 *
 * The two additions:
 *
 *   1. `trilium-harmony-anchors` (`enforce: "pre"`) rewrites the anchored files
 *      in memory, before upstream's own transforms see them. The anchor list is
 *      `compatibility/build/upstream.json`; matching is on the absolute module
 *      path, because upstream has more than one `main.ts`. It rides on
 *      `worker.plugins` as well, because `packages/trilium-core` only reaches the
 *      bundle through the Web Worker and Vite builds a worker from that list
 *      alone - an anchor on a core file would otherwise never be applied, and no
 *      check would report it (T-37).
 *   2. `trilium-harmony-overlay` injects our own CSS and glue from
 *      `compatibility/overlay/standalone/` into `<head>` - the number prefix on
 *      a file name is its load order. `<head>` is what puts them before the
 *      upstream entry script, which sits in `<body>`.
 *
 * No bare import of `vite` here on purpose: this file is loaded by Vite's config
 * loader from `compatibility/build/`, which has no `node_modules` above it, so
 * `defineConfig` could not be resolved. A plain default export is a supported
 * config shape and needs nothing imported.
 */
import { existsSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';

import upstreamConfigExport from '../../Trilium-0.107.0/Trilium-0.107.0/apps/standalone/vite.config.mts';
import { OVERLAY_DIRECTORY, applyInjections, loadInjections, overlayTags } from './inject.mjs';

const buildDir = import.meta.dirname;
const upstreamJsonPath = join(buildDir, 'upstream.json');
const repoRoot = resolve(buildDir, '..', '..');
const overlayDir = join(repoRoot, ...OVERLAY_DIRECTORY.split('/'));

/** Upstream's config is a factory; this build always asks it for the production case. */
const CONFIG_ENV = { command: 'build', mode: 'production' };

export default async function harmonyConfig() {
    const injections = await loadInjections(upstreamJsonPath);
    const byFile = new Map();
    for (const injection of injections) {
        if (injection.enabled !== true) {
            continue;
        }
        const existing = byFile.get(injection.file) ?? [];
        existing.push(injection);
        byFile.set(injection.file, existing);
    }

    const overlayFiles = existsSync(overlayDir)
        ? readdirSync(overlayDir, { withFileTypes: true }).filter((entry) => entry.isFile()).map((entry) => entry.name)
        : [];
    const tags = overlayTags(overlayFiles);

    const anchorsPlugin = {
        name: 'trilium-harmony-anchors',
        enforce: 'pre',
        transform(code, id) {
            const modulePath = id.split('\\').join('/');
            for (const [file, entries] of byFile) {
                if (modulePath.endsWith('/' + file)) {
                    return { code: applyInjections(code, entries), map: null };
                }
            }
            return null;
        }
    };

    const overlayPlugin = {
        name: 'trilium-harmony-overlay',
        transformIndexHtml() {
            return tags;
        }
    };

    const upstream = typeof upstreamConfigExport === 'function'
        ? await upstreamConfigExport(CONFIG_ENV)
        : upstreamConfigExport;

    return {
        ...upstream,
        plugins: [...(upstream.plugins ?? []), anchorsPlugin, overlayPlugin],
        // The page bundle and the worker bundle are two builds, and Vite resolves the plugins of the
        // second one from `worker.plugins` only - the array above does not reach it. Appended the same
        // way the main list appends to upstream's, so a future upstream worker plugin is kept rather
        // than replaced. The same plugin object is mounted twice on purpose: one anchor list, one
        // matching rule, one place to change.
        worker: {
            ...(upstream.worker ?? {}),
            plugins: () => [...(upstream.worker?.plugins?.() ?? []), anchorsPlugin]
        }
    };
}
