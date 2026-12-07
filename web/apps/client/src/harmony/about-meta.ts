/**
 * The 关于 page's data - app name, version, package name, licence, the address of the corresponding
 * source, and the open-source components the bundle carries (task T-07, load order 60).
 *
 * Three documents own these values and this file only copies them, because a page that invents its own
 * version is a page that lies to a store reviewer:
 *
 *   - the name and the version come from `AppScope/app.json5` (`versionName`) and
 *     `AppScope/resources/{base,zh_CN}/element/string.json` (`app_name`), the identity task T-03 wrote;
 *   - the licence identifier is the SPDX string `AGPL-3.0` (ADR 0016 §5 - not a bare "AGPL");
 *   - `agplSourceUrl` is THE ONE address of the corresponding source of THIS modified build. It is not
 *     upstream's repository: upstream's `github.com/TriliumNext/Trilium` is the unmodified project, and
 *     what AGPL-3.0 entitles a user to is the source of the binary they are holding (ADR 0016 §5).
 *
 * **Where the address comes from.** The public place for this build's source was undecided when this page
 * was written (PRD R4, HLD X4: no made-up domain, and never upstream's address in its place). The user has
 * since decided it: this build's own public repository. `docs/store/source-offer.md` publishes the same
 * string in its first section, so the app and that document cannot drift apart; the address is still not
 * upstream's repository, for the reason in the line above.
 *
 * **The component list** is the runtime `dependencies` of the two packages whose code actually ships in
 * the bundle the build packs: `apps/standalone/package.json` (the app) and `apps/client/package.json`
 * (the UI it imports - `apps/standalone/src/desktop.ts` re-exports `../../client/src/desktop`). Each
 * entry carries the package's own name, version and licence field, read from the upstream tree at
 * `Trilium-0.107.0/` (read-only). Two rules make the reading checkable rather than guessed, and
 * `qa/store-ready/T-07/case-01-about-page.test.mjs` recomputes the whole table from that tree:
 *
 *   1. a `workspace:*` dependency is the in-repo package of that name, so its version is that
 *      package's own `version` field, not the literal string `workspace:*`;
 *   2. a package that declares no `license` field of its own is listed under the project licence its
 *      repository declares (`AGPL-3.0-or-later`, the root `package.json`) - which is the honest
 *      statement for a private in-repo package, and the page says so in one line.
 *
 * This file is an ES module the bundle loads through `boot.ts`, which reaches it before the
 * application's entry script runs, and it is imported by unit cases under Node as well. It is data: nothing at the
 * top level touches `window` or `document`, and there are no side effects.
 */

/** Everything the page prints that is not the privacy text. */
export const APP_META = {
    /** `AppScope/resources/zh_CN/element/string.json` → `app_name`. */
    appNameZh: 'Trilium 笔记',
    /**
     * `AppScope/resources/base/element/string.json` → `app_name`; what the store listing shows. CRD 0005
     * made one name for every system language, so this equals `appNameZh` on purpose: the two fields stay
     * apart because they come from two resource files, not because there are two names.
     */
    appNameEn: 'Trilium 笔记',
    /** `AppScope/app.json5` → `versionName`. */
    version: '1.0.5',
    /** `AppScope/app.json5` → `bundleName`. */
    packageName: 'com.leo50896.triliumnotes',
    /** The SPDX identifier ADR 0016 §5 pins for this line. */
    licence: 'AGPL-3.0',

    /**
     * The project this app is a modified build of. Named and versioned so a reader can find it; its own
     * repository address is deliberately not used as the source of THIS build (see `agplSourceUrl`).
     */
    upstream: {
        name: 'Trilium',
        version: '0.108.0',
        licence: 'AGPL-3.0-or-later'
    },

    /**
     * Where the corresponding source of this modified build is obtained - the one string shared with
     * `docs/store/source-offer.md`. The user decided it on 2026-11-27: this build's own public
     * repository, not upstream's (see the comment at the top of this file).
     */
    agplSourceUrl: 'https://github.com/Leo50896/trilium_Harmony',

    /**
     * The runtime dependencies of the shipped bundle, alphabetically. Regenerate from the upstream tree
     * rather than editing by hand: a version that drifts here is a false statement about a licence.
     */
    components: [
        { name: "@excalidraw/excalidraw", version: "0.18.1", licence: "MIT" },
        { name: "@floating-ui/dom", version: "1.8.0", licence: "MIT" },
        { name: "@fullcalendar/rrule", version: "7.1.5", licence: "MIT" },
        { name: "@noble/ciphers", version: "2.4.0", licence: "MIT" },
        { name: "@noble/hashes", version: "2.4.0", licence: "MIT" },
        { name: "@popperjs/core", version: "2.11.8", licence: "MIT" },
        { name: "@preact/signals", version: "2.11.4", licence: "MIT" },
        { name: "@sqlite.org/sqlite-wasm", version: "3.51.1-build2", licence: "Apache-2.0" },
        { name: "@triliumnext/backup-container", version: "1.0.0", licence: "MIT" },
        { name: "@triliumnext/ckeditor5", version: "45.0.0", licence: "AGPL-3.0-or-later" },
        { name: "@triliumnext/codemirror", version: "0.0.1", licence: "AGPL-3.0-or-later" },
        { name: "@triliumnext/commons", version: "0.108.0", licence: "AGPL-3.0-or-later" },
        { name: "@triliumnext/core", version: "0.108.0", licence: "AGPL-3.0-or-later" },
        { name: "@triliumnext/highlightjs", version: "0.0.1", licence: "AGPL-3.0-or-later" },
        { name: "@triliumnext/share-theme", version: "1.0.3", licence: "Apache-2.0" },
        { name: "@triliumnext/split.js", version: "1.6.5", licence: "MIT" },
        { name: "@univerjs/preset-sheets-conditional-formatting", version: "1.6.0", licence: "Apache-2.0" },
        { name: "@univerjs/preset-sheets-core", version: "1.6.0", licence: "Apache-2.0" },
        { name: "@univerjs/preset-sheets-data-validation", version: "1.6.0", licence: "Apache-2.0" },
        { name: "@univerjs/preset-sheets-drawing", version: "1.6.0", licence: "Apache-2.0" },
        { name: "@univerjs/preset-sheets-filter", version: "1.6.0", licence: "Apache-2.0" },
        { name: "@univerjs/preset-sheets-find-replace", version: "1.6.0", licence: "Apache-2.0" },
        { name: "@univerjs/preset-sheets-hyper-link", version: "1.6.0", licence: "Apache-2.0" },
        { name: "@univerjs/preset-sheets-note", version: "1.6.0", licence: "Apache-2.0" },
        { name: "@univerjs/preset-sheets-sort", version: "1.6.0", licence: "Apache-2.0" },
        { name: "@univerjs/presets", version: "1.6.0", licence: "Apache-2.0" },
        { name: "bootstrap", version: "5.3.9", licence: "MIT" },
        { name: "boxicons", version: "2.1.4", licence: "(CC-BY-4.0 OR OFL-1.1 OR MIT)" },
        { name: "buffer", version: "6.0.3", licence: "MIT" },
        { name: "clsx", version: "2.1.1", licence: "MIT" },
        { name: "color", version: "5.0.3", licence: "MIT" },
        { name: "d3-hierarchy", version: "3.1.3", licence: "ISC" },
        { name: "diff", version: "9.0.0", licence: "BSD-3-Clause" },
        { name: "dompurify", version: "3.4.18", licence: "(MPL-2.0 OR Apache-2.0)" },
        { name: "draggabilly", version: "3.0.0", licence: "MIT" },
        { name: "fflate", version: "0.8.3", licence: "MIT" },
        { name: "force-graph", version: "1.52.0", licence: "MIT" },
        { name: "fullcalendar", version: "7.1.5", licence: "MIT" },
        { name: "gridstack", version: "14.1.1", licence: "MIT" },
        { name: "i18next", version: "27.2.4", licence: "MIT" },
        { name: "i18next-http-backend", version: "4.1.0", licence: "MIT" },
        { name: "jquery", version: "4.1.0", licence: "MIT" },
        { name: "jquery.fancytree", version: "2.38.5", licence: "MIT" },
        { name: "katex", version: "0.19.1", licence: "MIT" },
        { name: "maplibre-gl", version: "6.19.0", licence: "BSD-3-Clause" },
        { name: "marked", version: "18.2.1", licence: "MIT" },
        { name: "mermaid", version: "12.3.0", licence: "MIT" },
        { name: "mind-elixir", version: "6.0.3", licence: "MIT" },
        { name: "perfect-freehand", version: "1.2.0", licence: "MIT" },
        { name: "preact", version: "11.2.0", licence: "MIT" },
        { name: "qrcode-generator", version: "2.0.4", licence: "MIT" },
        { name: "react-i18next", version: "18.0.3", licence: "MIT" },
        { name: "react-window", version: "2.5.4", licence: "MIT" },
        { name: "react-zoom-pan-pinch", version: "4.4.0", licence: "MIT" },
        { name: "reveal.js", version: "6.0.2", licence: "MIT" },
        { name: "rrule", version: "2.8.1", licence: "BSD-3-Clause" },
        { name: "tabulator-tables", version: "6.7.1", licence: "MIT" },
        { name: "temporal-polyfill", version: "1.0.8", licence: "MIT" },
        { name: "terra-draw", version: "1.40.0", licence: "MIT" },
        { name: "terra-draw-maplibre-gl-adapter", version: "1.5.0", licence: "MIT" }

    ]
};
