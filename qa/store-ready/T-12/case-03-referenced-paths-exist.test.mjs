// T-12 DoD 4 — every repository path the M3 material names resolves on disk.
//
// Traceability. Task T-12's DoD section, item 4 ("the material's cross-references are free of
// contradiction"), read as the one face `case-01` cannot reach: `case-01` judges the four VALUES
// (app name zh/en, version, bundle name, AGPL address) for "one definition, referenced everywhere
// else"; this case judges the POINTERS — whether a document that says "see `docs/store/signing.md`"
// points at a file anybody can open. A dead reference is the cheapest contradiction there is, it is
// invisible in a read-through, and it is exactly what a reader follows before deciding the checklist
// can be trusted. PRD M3 DoD 5 is the requirement behind it; the M3 case list files this as M3-08.
//
// What is scanned: this milestone's material — every `*.md` / `*.html` under `docs/store/` — plus
// `README.md`, `README-zh.md` and `CHANGELOG.md`, which T-11 rewrote in this same milestone
// (M3 plan, M3-08 scope).
//
// What counts as a reference: (a) a backticked span that is *entirely* a path, (b) a relative
// Markdown link target, (c) a relative `href`/`src` in the published HTML, and (d) a plain-text
// mention that starts with a top-level entry of this repository — `listing.md` writes "这一栏与
// docs/store/privacy-policy.html 是同一份说法" without backticks, and a reader follows that too. Rules,
// each of them a choice:
//
//  * A span containing whitespace is a command line (`node compatibility/build/build-app.mjs`,
//    `hdc install -r …`, `keytool -list …`). The span itself is prose, but a word in it can still be a
//    repository path, so the line is split into tokens and each token is judged on its own. A token is
//    only judged when it looks like a path, which keeps flags (`--frozen-lockfile`), `key=value`
//    arguments (`product=default`), hex dumps and the `×`/`÷` arithmetic out.
//  * A span containing `<`, `>`, `*` or `…` is a placeholder or a glob (`<DevEco>/tools/…`,
//    `qa/**/*.test.mjs`, `<job folder>/evidence/T-09-shots.md`) and is reported, not resolved.
//  * A URL (`https://…`, `mailto:…`) and an absolute path outside this repository
//    (`D:/trilium_key/…`, `/bin/sh: …`) are foreign: the document points at something the repository
//    does not own.
//  * A bare word with no slash and no known file extension (`versionName`, `bundleName`, `1.0.0`,
//    `com.leo50896.triliumnotes`, `code:9568320`) is a key or a value, not a path. This is also why
//    `node_modules` is not resolved here: it is absent on a clean checkout by design, and every
//    sentence that names it says "install it first". A span that is *only* an extension (`.app`,
//    `.hap`, `.cer`) is an extension mention — unless the repository really has a file of that name
//    (`.gitignore`), which is why existence is tried before that rule fires.
//  * A path containing `/` resolves if it lands on something from the repository root, or from one of
//    the directories the material is written from (`docs/`, `docs/store/`, `qa/`, `compatibility/`,
//    `compatibility/build/`, `compatibility/spec/`, `compatibility/overlay/standalone/`, `entry/`).
//    A hit in any documented home counts: the README's "`compatibility/` — the overlay: anchors
//    (`build/upstream.json`), hooks (`build/hooks/`)" sentence is working inside `compatibility/`,
//    and demanding that it be re-rooted would redden a tree that is right.
//  * A path with no extension is matched as a prefix too (`qa/M0/case-01` names
//    `qa/M0/case-01-build-clean-checkout.test.mjs`), and a directory reference counts as itself.
//  * A bare filename (`listing.md`, `run-all.ps1`, `measure.json`) resolves if a file of that name
//    exists anywhere in the repository outside the installed-dependency and build-output trees. That
//    is deliberately the weaker half: where it lives is the sentence's job, that it exists is this
//    case's.
//  * `{a,b}` shorthand is expanded (`AppScope/resources/{base,zh_CN}/element/string.json`,
//    `docs/store/screenshots/{01-tree,02-note,03-about}.png`), and a `:NN-NN` line-range suffix is
//    stripped (`compatibility/overlay/standalone/57-mobile-tree.css:49-62`), because both name real
//    files.
//
// The allowlist below is the only way a reference may fail to resolve, it holds one entry per
// distinct reason, and every entry carries the reason. Two kinds of entry: a path the doc itself says
// is absent (the README names `docs/evidence/M5/` as "not in this repository" and `package.json` as
// one the root does not have), and something produced on the reader's machine or by the build
// (`build/outputs/…app`, `entry-default-signed.hap`, the fetched `Trilium-0.107.0/` tree,
// `compat-tmp/`, `trilium_release.csr`, the phone-side `x.jpeg`). Assertion 4 keeps the list honest:
// an entry with no reason, a duplicate, or an entry that would swallow the whole check (`docs/`,
// `docs/store/`, …) is itself a failure.
//
// The reverse direction is asserted too (M3 plan, M3-08): every file under `docs/store/` must be
// named by at least one of those documents — a material nobody links is a material nobody reads.
//
// Independence: no other case in this milestone scans for dead references.
//
// No build, no device, no network (qa/gaps.md G1/G6). Nothing is written; every read is a read.
//
// The red run this case can be shown with: build a scratch tree (a `mktemp -d` folder) that holds the
// material (`docs/store/**`, both READMEs, `CHANGELOG.md`) plus whatever those documents point at —
// `compatibility/`, `AppScope/`, the root `build-profile.json5`, a few `qa/` files, empty directories
// for the `entry/` paths — copy this case into it at `qa/store-ready/T-12/`, and run the copy. It is
// green there, which is what proves the scratch tree is complete. Then append one line to the copy's
// `docs/store/listing.md` that names `docs/store/ghost.md`, run the copy again, and assertion 2 goes
// red naming `docs/store/listing.md`, `docs/store/ghost.md` and the homes it tried. There is no
// environment override in this case on purpose: it judges the tree it is standing in, so nobody can
// point it at a quieter one.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, extname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '..', '..', '..');

const STORE = 'docs/store';
const READER_FILES = ['README.md', 'README-zh.md', 'CHANGELOG.md'];

/** Directories a reference may be written from, besides the repository root. */
const HOMES = [
  '',
  'docs',
  'docs/store',
  'qa',
  'compatibility',
  'compatibility/build',
  'compatibility/spec',
  'compatibility/overlay/standalone',
  'entry',
];

/** Top-level entries that are real but may be absent on a clean checkout (fetched or built). */
const OPTIONAL_TOP = ['build', 'node_modules', 'Trilium-0.107.0'];

const EXTENSIONS = new Set([
  '.md', '.markdown', '.html', '.htm', '.json', '.json5', '.mjs', '.cjs', '.js', '.ts', '.css',
  '.png', '.jpg', '.jpeg', '.webp', '.svg', '.ps1', '.psm1', '.sh', '.hap', '.app', '.cer', '.p7b',
  '.p12', '.csr', '.sha256', '.txt', '.log', '.toml', '.yml', '.yaml', '.lock', '.gz', '.zip',
]);

/** Never walked when a bare filename is looked up: installed dependencies, VCS data, editor state. */
const SKIP_DIR_NAMES = new Set([
  'node_modules', 'oh_modules', '.git', '.hg', '.svn', '.hvigor', '.idea', '.dsh-crew', 'dist', 'coverage',
]);

/**
 * Never walked either, by path: build output and the fetched upstream tree. Excluding `build` by NAME
 * would also drop `compatibility/build/`, which holds the very scripts the material names, so these
 * are named by path.
 */
const SKIP_RELATIVE = ['build', 'entry/build', 'Trilium-0.107.0'];

/**
 * The only paths allowed to be missing, each with the reason. `path` is repository-relative; a
 * trailing `/` means "this path and everything under it". Matching normalises `\` to `/` and drops a
 * trailing slash, so the Windows spelling of the same build output (`build\outputs\default\`) is
 * covered by one entry rather than two.
 */
const ALLOWED = [
  {
    path: 'build/outputs/default/',
    reason: 'the release APP, written by hvigor during a build; `/build/` is gitignored, so a clean checkout has no outputs and the sentences say "you only have it after step ④"',
  },
  {
    path: 'entry/build/default/outputs/',
    reason: 'the module\'s HAP output directory (release HAP, device-test HAP); gitignored, written by a build',
  },
  {
    path: 'entry-default-signed.hap',
    reason: 'the same build output named bare in `signing.md`, where the sentence is about what a build prints',
  },
  {
    path: 'entry-default.hap',
    reason: 'the unsigned HAP the packaging step writes; also a build output, also never committed',
  },
  {
    path: 'Trilium_Harmony_web-default-signed.app',
    reason: 'the APP named bare in `signing.md`\'s "what a build prints" paragraph; the same build output as the entry above',
  },
  {
    path: 'trilium_release.csr',
    reason: 'the CSR `keytool` writes on the reader\'s own machine (`D:/trilium_key/`), which no checkout can contain',
  },
  {
    path: 'Trilium-0.107.0/',
    reason: 'the upstream tree `build-hap.mjs` fetches and verifies; gitignored, absent until a build runs',
  },
  {
    path: 'docs/evidence/M5/',
    reason: 'the previous job\'s sealed M5 record; README.md states in that same sentence that it is not in this repository',
  },
  {
    path: 'package.json',
    reason: 'named only to say the repository root does not have one; upstream\'s client suite is what the sentence points at',
  },
  {
    path: 'compat-tmp/',
    reason: 'scratch directory the screenshot instructions tell the reader to create and then delete; it is a step, not a tracked file',
  },
  {
    path: 'x.jpeg',
    reason: 'the example file name in `snapshot_display -f x.jpeg`, which names a file on the phone, not in this repository',
  },
];

const toPosix = (p) => p.split('\\').join('/').replace(/\/+$/, '');

/** `{a,b}` shorthand → one reference per member, recursively. */
function expandBraces(ref) {
  const m = /\{([^{}]*)\}/.exec(ref);
  if (!m) return [ref];
  return m[1]
    .split(',')
    .flatMap((member) => expandBraces(ref.slice(0, m.index) + member.trim() + ref.slice(m.index + m[0].length)));
}

function walkFiles(absDir, out = []) {
  let entries;
  try {
    entries = readdirSync(absDir, { withFileTypes: true });
  } catch {
    return out;
  }
  for (const e of entries.sort((a, b) => (a.name < b.name ? -1 : 1))) {
    const p = join(absDir, e.name);
    if (e.isDirectory()) walkFiles(p, out);
    else if (e.isFile()) out.push(p);
  }
  return out;
}

function allowedBy(ref) {
  const want = toPosix(ref);
  return ALLOWED.find((entry) => {
    const have = toPosix(entry.path);
    return want === have || want.startsWith(`${have}/`);
  });
}

// ---------------------------------------------------------------------------------------------
// The scanned documents and the references they carry
// ---------------------------------------------------------------------------------------------

const sources = [
  ...walkFiles(join(root, STORE)).map((p) => toPosix(p.slice(root.length + 1))),
  ...READER_FILES,
].sort();

const docFiles = sources.filter((p) => /\.(md|markdown)$/i.test(p) || /\.html?$/i.test(p));

const BACKTICK = /`([^`\n]+)`/g;
const MD_LINK = /\[[^\]]*\]\(([^()\s]+)(?:\s+"[^"]*")?\)/g;
/** `href="…"` in the one HTML the material publishes; a dead relative href there matters just as much. */
const HTML_HREF = /\b(?:href|src)\s*=\s*"([^"]+)"/g;

/** The top-level entries of this tree: a plain-text mention has to start with one of them to count. */
const topLevel = new Set([...readdirSync(root), ...OPTIONAL_TOP]);
const escapeName = (name) => name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const PLAIN_PREFIXES = [...topLevel].filter((name) => /^[A-Za-z_]/.test(name)).map(escapeName).join('|');
// The alternation is grouped on purpose: without `(?:…)` the `/…` tail would bind to the last name only.
const PLAIN_PATH = new RegExp(`(?:^|[^\\w./-])((?:${PLAIN_PREFIXES})(?:/[A-Za-z0-9._/-]*))`, 'g');

/**
 * Every reference, with where it was written. A span holding whitespace is a command line: its whole
 * body is prose, but a word in it can still be a repository path (`node compatibility/build/build-app.mjs`),
 * so it is split into tokens and each token is judged on its own. A token is judged only when it
 * looks like a path — that keeps `-p product=default`, `--frozen-lockfile` and the hex dumps out.
 */
const refs = [];
for (const doc of docFiles) {
  const text = readFileSync(join(root, doc), 'utf8');
  const lines = text.split(/\r?\n/);
  const isHtml = /\.html?$/i.test(doc);
  lines.forEach((line, i) => {
    for (const m of line.matchAll(BACKTICK)) {
      const body = m[1].trim();
      if (/\s/.test(body)) {
        for (const token of body.split(/\s+/)) {
          const cleaned = token.replace(/^[("'[{]+/, '').replace(/[)"'\]},;.]+$/, '');
          if (cleaned) refs.push({ doc, line: i + 1, raw: cleaned, kind: 'token' });
        }
        refs.push({ doc, line: i + 1, raw: body, kind: 'span' });
      } else {
        refs.push({ doc, line: i + 1, raw: body, kind: 'span' });
      }
    }
    for (const m of line.matchAll(MD_LINK)) refs.push({ doc, line: i + 1, raw: m[1].trim(), kind: 'link' });
    if (isHtml) for (const m of line.matchAll(HTML_HREF)) refs.push({ doc, line: i + 1, raw: m[1].trim(), kind: 'link' });
    // A path written without backticks is still a path the reader will follow: `listing.md` says
    // "这一栏与 docs/store/privacy-policy.html 是同一份说法" in plain prose. Only a mention that starts
    // with a top-level entry of this repository counts, and the boundary class keeps URLs out (a `/`
    // or `.` before the mention disqualifies it, so `https://example.com/docs/x` cannot match).
    for (const m of line.matchAll(PLAIN_PATH)) refs.push({ doc, line: i + 1, raw: m[1], kind: 'plain' });
  });
}

// A plain-text mention that the same line already carries inside backticks is the same reference, not
// a second one: keep the backticked reading (it is the one the sentence marks as a path).
const explicitRefs = new Set(refs.filter((r) => r.kind !== 'plain').map((r) => `${r.doc}|${r.line}|${r.raw}`));
const uniqueRefs = refs.filter((r) => r.kind !== 'plain' || !explicitRefs.has(`${r.doc}|${r.line}|${r.raw}`));

/** Why a reference is not a repository path — or `null` when it may be one. */
function notAPath(ref) {
  const s = ref.raw;
  if (s === '') return 'empty';
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(s) || /^mailto:/i.test(s) || /^www\./i.test(s)) return 'URL';
  if (/^[A-Za-z]:[\\/]/.test(s) || s.startsWith('/') || s.startsWith('~')) return 'absolute path outside this repository';
  if (/[<>*…⋯]/.test(s)) return 'placeholder or glob';
  if (/\s/.test(s)) return ref.kind === 'link' ? 'link target with a title' : 'command line (prose; its words are judged one by one)';
  if (ref.kind === 'token' && /[:=@%$]/.test(s)) return 'command argument, not a path';
  // `28/1136` and `56/1136` are the crop arithmetic `screenshots.md` shows; digits and slashes only.
  if (/^\d+(\/\d+)+$/.test(s)) return 'arithmetic, not a path';
  return null;
}

// ---------------------------------------------------------------------------------------------
// Resolution
// ---------------------------------------------------------------------------------------------

const bareNameIndex = new Map();
function indexBareNames() {
  const stack = [root];
  while (stack.length) {
    const dir = stack.pop();
    let entries;
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const e of entries) {
      const p = join(dir, e.name);
      const childRel = toPosix(p.slice(root.length + 1));
      if (e.isDirectory()) {
        if (!SKIP_DIR_NAMES.has(e.name) && !SKIP_RELATIVE.includes(childRel)) stack.push(p);
      } else if (e.isFile()) {
        if (!bareNameIndex.has(e.name)) bareNameIndex.set(e.name, []);
        bareNameIndex.get(e.name).push(p);
      }
    }
  }
}

/** A path that exists, or (for a name with no extension) a sibling whose name starts with it. */
function existsWithPrefix(abs) {
  if (existsSync(abs)) return true;
  if (extname(abs)) return false;
  const parent = dirname(abs);
  const stem = abs.slice(parent.length + 1);
  if (!existsSync(parent)) return false;
  try {
    return readdirSync(parent).some((name) => name.startsWith(stem));
  } catch {
    return false;
  }
}

/**
 * Resolve one reference. Returns `{ ok: true, hits: [abs…] }`, or `{ ok: false }` with the homes that
 * were tried, so the failure message can say where it looked.
 */
function resolveRef(ref) {
  const normalised = ref.raw.split('\\').join('/').replace(/:\d+(-\d+)?$/, '');
  const tried = [];

  if (ref.kind === 'link') {
    // A Markdown link is relative to the document that carries it; many writers root it instead.
    const candidates = [resolve(root, dirname(ref.doc), normalised), resolve(root, normalised)];
    for (const candidate of candidates) {
      tried.push(candidate);
      if (existsWithPrefix(candidate)) return { ok: true, hits: [candidate] };
    }
    return { ok: false, tried };
  }

  if (!normalised.includes('/')) {
    const atRoot = join(root, normalised);
    tried.push(atRoot);
    if (existsWithPrefix(atRoot)) return { ok: true, hits: [atRoot] };
    // A span that is only an extension is an extension mention (`.app`, `.hap`), not a reference.
    if (/^\.[A-Za-z0-9]+$/.test(normalised)) return { ok: false, extensionMention: true, tried };
    if (!EXTENSIONS.has(extname(normalised).toLowerCase())) return { ok: false, notAFile: true, tried };
    if (bareNameIndex.size === 0) indexBareNames();
    const hits = bareNameIndex.get(normalised);
    if (hits && hits.length) return { ok: true, hits };
    return { ok: false, tried };
  }

  const first = normalised.split('/')[0];
  const homes = topLevel.has(first) ? HOMES : HOMES.filter((home) => home !== '');
  for (const home of homes) {
    const candidate = home ? join(root, home, normalised) : join(root, normalised);
    tried.push(candidate);
    if (existsWithPrefix(candidate)) return { ok: true, hits: [candidate] };
  }
  return { ok: false, tried };
}

// Classify every reference once, so all four assertions read the same judgement.
const classified = [];
for (const ref of uniqueRefs) {
  const skipped = notAPath(ref);
  if (skipped) {
    classified.push({ ...ref, status: 'skipped', why: skipped });
    continue;
  }
  for (const expanded of expandBraces(ref.raw)) {
    const one = { ...ref, raw: expanded };
    const resolved = resolveRef(one);
    if (resolved.ok) classified.push({ ...one, status: 'resolved', hits: resolved.hits });
    else if (resolved.extensionMention) classified.push({ ...one, status: 'skipped', why: 'file extension mention' });
    else if (resolved.notAFile) classified.push({ ...one, status: 'skipped', why: 'bare word, not a path' });
    else {
      const allowed = allowedBy(expanded);
      if (allowed) classified.push({ ...one, status: 'allowed', why: allowed.reason, entry: allowed.path });
      else classified.push({ ...one, status: 'dead', tried: resolved.tried });
    }
  }
}

const resolved = classified.filter((r) => r.status === 'resolved');
const dead = classified.filter((r) => r.status === 'dead');

/** Every file under `docs/store/`, as repository-relative posix paths. */
const storeFiles = walkFiles(join(root, STORE)).map((p) => toPosix(p.slice(root.length + 1))).sort();

/** Files the documents point at by name (directory references are not counted here). */
const pointedAtFiles = new Set();
for (const r of resolved) {
  for (const hit of r.hits) {
    const abs = toPosix(hit);
    if (existsSync(abs) && /\./.test(abs.slice(Math.max(abs.lastIndexOf('/'), abs.lastIndexOf('\\')) + 1))) {
      pointedAtFiles.add(toPosix(abs.slice(root.length + 1)));
    }
  }
}

function report(text) {
  // Kept as plain prints: the counts are the case's evidence, and a red run must show them too.
  console.log(text);
}

test('the scan really reaches the material: every document is read and carries references', () => {
  assert.ok(docFiles.length >= 6, `expected the material to be readable, scanned only: ${docFiles.join(', ')}`);
  for (const doc of docFiles) {
    assert.ok(
      existsSync(join(root, doc)) && readFileSync(join(root, doc), 'utf8').length > 0,
      `${doc} is empty or missing — the scan would pass over nothing`,
    );
  }
  report(
    [
      '',
      `scanned ${docFiles.length} documents (${STORE}/**, ${READER_FILES.join(', ')}), references per document:`,
      ...docFiles.map((doc) => {
        const own = classified.filter((r) => r.doc === doc);
        return `  ${doc} ${own.filter((r) => r.status === 'resolved').length}/${own.length}`;
      }),
      `references seen: ${uniqueRefs.length}  →  resolved ${resolved.length}, ` +
        `allowed-missing ${classified.filter((r) => r.status === 'allowed').length}, ` +
        `skipped ${classified.filter((r) => r.status === 'skipped').length}, dead ${dead.length}`,
      'allowed-missing, a reason each:',
      ...classified
        .filter((r) => r.status === 'allowed')
        .map((r) => `  ${r.doc}:${r.line} \`${r.raw}\` -> allowlist \`${r.entry}\``),
      'not judged, and why (count, then up to three examples):',
      ...[...new Set(classified.filter((r) => r.status === 'skipped').map((r) => r.why))].map((why) => {
        const group = classified.filter((r) => r.status === 'skipped' && r.why === why);
        return `  ${group.length}x ${why}: ${group.slice(0, 3).map((r) => `\`${r.raw}\``).join(', ')}`;
      }),
    ].join('\n'),
  );

  // Without this, a broken extractor would make every later assertion pass over an empty set.
  assert.ok(
    resolved.length >= 40,
    `only ${resolved.length} references resolved — the extractor is not reaching the material`,
  );

  // A document that yields nothing at all is the other way the scan can go quiet: either the file is
  // not what this case thinks it is, or the extractor no longer understands it. Only the Markdown
  // documents are held to this: `privacy-policy.html` is a self-contained page whose body is prose
  // (T-06 case-02 asserts it carries no external reference), so it may legitimately yield nothing.
  const silent = docFiles.filter((doc) => /\.md$/i.test(doc) && !classified.some((r) => r.doc === doc));
  assert.deepEqual(silent, [], `these documents yielded no reference at all: ${silent.join(', ')}`);
});

test('every repository path the M3 material names resolves on disk', () => {
  if (dead.length) {
    report(
      [
        '',
        'dead references (a document points at something that is not there):',
        ...dead.map((r) => `  ${r.doc}:${r.line}  \`${r.raw}\`\n      tried: ${r.tried.map((t) => t.slice(root.length + 1)).join(' | ')}`),
      ].join('\n'),
    );
  }
  assert.deepEqual(
    dead.map((r) => `${r.doc}:${r.line} ${r.raw}`),
    [],
    'the M3 material names repository paths that do not exist',
  );
});

test('no file under docs/store is orphaned: every material file is named by a document', () => {
  const orphans = storeFiles.filter((file) => !pointedAtFiles.has(file));
  report(`\nmaterial files under ${STORE}/: ${storeFiles.length}, named by a document: ${storeFiles.length - orphans.length}`);
  // A `docs/store/` that had been emptied would make the orphan list empty for the wrong reason.
  assert.ok(storeFiles.length >= 5, `only ${storeFiles.length} files under ${STORE}/ — the material is not there to check`);
  assert.deepEqual(
    orphans,
    [],
    `these material files are read by the checklist's audience but named by none of the scanned documents: ${orphans.join(', ')}`,
  );
});

test('the allowlist stays explicit: every entry has a reason, none is a duplicate, none swallows the check', () => {
  const seen = new Set();
  for (const entry of ALLOWED) {
    assert.ok(typeof entry.reason === 'string' && entry.reason.trim().length >= 20, `allowlist entry \`${entry.path}\` has no usable reason`);
    const key = toPosix(entry.path);
    assert.ok(!seen.has(key), `allowlist entry \`${entry.path}\` appears twice`);
    seen.add(key);
    assert.ok(
      ![...HOMES.filter(Boolean), 'docs', 'AppScope'].includes(key),
      `allowlist entry \`${entry.path}\` would excuse a whole source tree, not one documented absence`,
    );
    assert.ok(key !== '' && key !== '.', `allowlist entry \`${entry.path}\` would excuse the repository itself`);
  }

  // Informational: an entry no document uses any more is stale, which is worth printing but is not a
  // failure — documents change, and a red here would say nothing about the material being wrong.
  const used = new Set(classified.filter((r) => r.status === 'allowed').map((r) => toPosix(r.entry)));
  const stale = ALLOWED.map((e) => toPosix(e.path)).filter((p) => !used.has(p));
  if (stale.length) report(`\nallowlist entries this run did not need (stale, not a failure): ${stale.join(', ')}`);
});
