/**
 * The Vite config the HarmonyOS bundle is built with (ADR 0003).
 *
 * It does not restate upstream's config: it imports upstream's
 * `apps/standalone/vite.config.mts`, resolves its factory, and returns that
 * config. Everything upstream needs at build time - the static-copy targets, the
 * SQLite wasm copy, the alias table, `root`, `base: ""` - therefore stays
 * upstream's, and an upstream change to it arrives here without a second copy to
 * keep in step.
 *
 * **It adds nothing (T-10a).** Two plugins used to be mounted below, and both are gone with the
 * mechanism each one served:
 *
 *   1. The anchor transform rewrote anchored files in memory. S2 turned the last anchor into source and
 *      `compatibility/build/upstream.json` carries no `injections` at all, so its file→patch map was
 *      always empty - a transform that could never fire. T-10a deleted it rather than keep a patch
 *      mechanism whose patch list is empty (Q-05, closed-loop plan v13 §4.3 #3/#4).
 *   2. The page-side transform injected our CSS and glue from a directory of numbered files into
 *      `<head>`, with the number prefix as the load order. Those files are modules in
 *      `web/apps/client/src/harmony/` now, reached through the bundle's own module graph, and
 *      `harmony/boot.ts` is the one place their order is written down.
 *
 * So this file stays for one reason only: it is the `--config` the build passes, and it is
 * the statement that the config is upstream's and nothing else. A file that merely re-exports
 * upstream would be noise; a file that quietly kept an empty plugin would be worse, because the
 * next reader would believe there is still something to maintain.
 *
 * No bare import of `vite` here on purpose: this file is loaded by Vite's config
 * loader from `compatibility/build/`, which has no `node_modules` above it, so
 * `defineConfig` could not be resolved. A plain default export is a supported
 * config shape and needs nothing imported.
 */
import upstreamConfigExport from '../../web/apps/standalone/vite.config.mts';

/** Upstream's config is a factory; this build always asks it for the production case. */
const CONFIG_ENV = { command: 'build', mode: 'production' };

export default async function harmonyConfig() {
    return typeof upstreamConfigExport === 'function'
        ? await upstreamConfigExport(CONFIG_ENV)
        : upstreamConfigExport;
}
