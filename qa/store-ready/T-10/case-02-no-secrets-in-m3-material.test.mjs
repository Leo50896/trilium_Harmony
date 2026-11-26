// T-10 DoD 3 — no M3 store material document carries a secret: no PEM private key or certificate
// armour, no non-empty `storePassword` / `keyPassword` value, no long base64 or hex run, and not one
// of the encrypted strings this repository really carries.
//
// T-10 DoD 3 is one line: 「不含任何秘密：没有 PRIVATE KEY、没有非空 storePassword/keyPassword 值、
// 没有 base64 长块」. `qa/store-ready/T-10/case-01-signing-doc.test.mjs` reads that line for the one
// file T-10 owns, `docs/store/signing.md`. This case reads the same line for **the whole M3 material
// set**, because the leaking copy-paste does not happen in the file that is about signing — it
// happens in a file that is not about signing: somebody pastes the block into the listing, the
// checklist or the README while trying to be helpful, and a scan that only reads `signing.md` reports
// a clean tree while the secret sits one directory away. That is the observation face this case
// changes: not "is `signing.md` clean" (case-01), but "is every document M3 hands to a human clean".
//
// What the material set is, and why it is enumerated rather than listed:
//   - every text file under `docs/store/`, at any depth — `listing.md`, `screenshots.md`,
//     `signing.md`, `source-offer.md`, `submission-checklist.md`, `privacy-policy.html` today, plus
//     anything a later wave drops in that directory;
//   - the three reader-facing files at the repository root: `README.md`, `README-zh.md`,
//     `CHANGELOG.md`.
// The set is read from the directory at run time, so a secret pasted into a material that does not
// exist yet is caught the moment it does exist, without editing this file. Enumerating has a cost
// that the first test pays: a scan of an empty or half-copied tree would be green and would mean
// nothing, so test 1 pins the set — the nine documents above must be there, each non-empty, valid
// UTF-8 without a BOM (a BOM or a broken decode makes every rule below silent) — and it requires
// eight of the nine to be something other than `signing.md`, so this case cannot quietly decay back
// into case-01.
//
// The four rules, and the shape of a false positive on each:
//   1. **PEM armour** (`-----BEGIN …-----`). A keystore, a certificate and a profile are all PEM; a
//      block of one pasted in "so people can see what it looks like" is exactly the leak this item
//      exists for. Zero hits, no allowance: a document that wants the armour as an illustration can
//      describe it instead.
//   2. **`storePassword` / `keyPassword`**. The row forbids a *non-empty value*, so every value must
//      be the empty string or a placeholder that names the owner of the real value (an ellipsis, a
//      `<…>` slot, 见 DevEco / 待填 / 留空 / 示例 …). Anything else is read as a credential.
//   3. **long opaque runs**: 40+ characters of base64 alphabet with no `/` in it, or 32+ characters
//      of hex. Those are the shapes a `.p12`, a `.cer`, a signature, a DevEco encrypted string or a
//      hand-typed hexadecimal password take when they land in a `.md` file.
//      `/` is excluded from the base64 alphabet on purpose: with it, `entry/build/default/outputs/…`
//      matches, and a rule that fires on ordinary repository paths is a rule the first person who
//      sees it switches off. The plan's own number for the base64 half was 200 characters with "an
//      example string is allowed" bolted on; this file takes 40 and allows no exception, for the
//      reason the plan itself gives (its risk R9): a false red is a five-minute conversation, a
//      missed leak is pushed to a remote. There is not one run of 20 such characters in the nine
//      documents today, so the tighter number costs nothing here.
//   4. **the values this repository really carries**. `build-profile.json5` holds two DevEco
//      encrypted strings today. Whether an encrypted string counts as a secret is not something this
//      repository can check, so no document may quote one. This is the sharpest rule in the file: it
//      fails on the real value even when the value is short enough to slip under rule 3.
//
// Stated so it is not mistaken for covered: the images under `docs/store/` are not scanned. A PNG
// carries no PEM block in its text, and DoD 3 is about the documents a person reads. The exclusion is
// by extension and it is closed on both sides — a file under `docs/store/` whose extension this case
// does not know fails test 1 instead of being skipped, so a new material cannot arrive unread.
// The keystore, the certificate and the profile live outside this repository (`D:/trilium_key`), so
// this case can prove they were not pasted in, never that they exist — that belongs to T-10's
// evidence line, not to a suite case.
//
// The failure messages here never print a discovered value in full: an 8-character head, a
// 4-character tail and the length are enough to recognise the hit and are not enough to reuse it, so
// a red run does not copy the secret into a CI log, where it would outlive the red.
//
// `QA_M3_ROOT` is the one seam in this file, and it exists only so the case can be shown red: point
// it at a throwaway copy of the nine documents (see the run in the report), break one of them there,
// and the case must name that file. Unset — which is how the shared suite runs it — it reads the
// repository. Every normal run takes the repository path.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, extname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, '..', '..', '..');

/**
 * The root the nine documents are read from: the repository, unless `QA_M3_ROOT` points somewhere
 * else. The override is a support for showing this case red on a throwaway copy; it is not a way to
 * run the case somewhere smaller, because test 1 pins the set it must find.
 */
const scanRoot = process.env.QA_M3_ROOT ? resolve(process.env.QA_M3_ROOT) : repoRoot;

/** `docs/store/` — where every store material lives, this milestone's and any later one's. */
const STORE_DIR = join(scanRoot, 'docs', 'store');

/** The reader-facing files M3 edits, which are the other half of "the material set". */
const ROOT_DOCS = ['README.md', 'README-zh.md', 'CHANGELOG.md'];

/**
 * The nine documents M3 hands to a human. Required to be there, because a secret scan that reports
 * green for a document it did not read is the failure this crew keeps writing about: silence looks
 * exactly like a pass.
 */
const REQUIRED = [
    'docs/store/listing.md',
    'docs/store/screenshots.md',
    'docs/store/signing.md',
    'docs/store/source-offer.md',
    'docs/store/submission-checklist.md',
    'docs/store/privacy-policy.html',
    'README.md',
    'README-zh.md',
    'CHANGELOG.md',
];

/** Extensions a secret can survive in — so these are read and scanned. */
const TEXT_EXTENSIONS = new Set([
    '.md', '.markdown', '.html', '.htm', '.txt', '.rst', '.adoc', '.csv',
    '.json', '.json5', '.yml', '.yaml', '.xml', '.svg',
    '.js', '.mjs', '.ts', '.sh', '.ps1',
]);

/**
 * Extensions that cannot carry a readable secret: an image, an archive, a keystore, a package.
 * Anything under `docs/store/` that is in neither list fails test 1 rather than being skipped,
 * because a silent skip is how a scan narrows without anybody noticing.
 */
const BINARY_EXTENSIONS = new Set([
    '.png', '.jpg', '.jpeg', '.webp', '.gif', '.bmp', '.ico',
    '.pdf', '.zip', '.gz', '.7z', '.p7b', '.cer', '.p12', '.keystore', '.jks',
    '.hap', '.app', '.hsp', '.so', '.dll', '.bin',
    '.ttf', '.otf', '.woff', '.woff2', '.mp3', '.mp4', '.webm',
]);

// ---------------------------------------------------------------------------
// reading the material set
// ---------------------------------------------------------------------------

/** Every file under `dir`, recursively, whatever its extension. */
function allFilesUnder(dir, out = []) {
    if (!existsSync(dir)) {
        return out;
    }
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const abs = join(dir, entry.name);
        if (entry.isDirectory()) {
            allFilesUnder(abs, out);
        } else if (entry.isFile()) {
            out.push(abs);
        }
    }
    return out;
}

/** The files under `docs/store/` this case reads. */
function storeTextFiles() {
    return allFilesUnder(STORE_DIR)
        .filter((abs) => TEXT_EXTENSIONS.has(extname(abs).toLowerCase()));
}

/** The files under `docs/store/` this case cannot classify — each one is a hole in the scan. */
function unclassifiedStoreFiles() {
    return allFilesUnder(STORE_DIR)
        .filter((abs) => {
            const ext = extname(abs).toLowerCase();
            return !TEXT_EXTENSIONS.has(ext) && !BINARY_EXTENSIONS.has(ext);
        })
        .map(displayPath);
}

/** A path as a reader sees it in the docs: from the scan root, with forward slashes. */
function displayPath(abs) {
    return relative(scanRoot, abs).split(sep).join('/');
}

/**
 * One document, read as text, with the three properties that decide whether any rule below can see
 * anything at all: it is there, it is not empty, and it decodes as UTF-8 without a BOM. A BOM would
 * turn up as a stray character at the head of the file and a broken decode as `U+FFFD`; both are
 * asserted here rather than worked around, because a file this case cannot read is a file it cannot
 * clear.
 */
function readMaterial(rel) {
    const bytes = readFileSync(join(scanRoot, rel));
    assert.ok(bytes.length > 0,
        rel + ' is empty. An empty document passes every scan below for the only reason that makes a '
        + 'scan worthless — there is nothing in it to find');
    assert.equal(bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf, false,
        rel + ' starts with a UTF-8 BOM. Every text file in this repository is UTF-8 without one');
    const text = bytes.toString('utf8');
    assert.equal(text.includes('\uFFFD'), false,
        rel + ' does not decode as UTF-8. The secret rules here are text rules, so a file that '
        + 'decodes badly would be reported clean for the wrong reason');
    return text;
}

let cachedSet = null;

/**
 * The material set as `{ rel, text }`, sorted by path. The assertions in here are the ones that
 * decide whether the four scans below are about anything, so they run inside every consumer of the
 * set rather than beside it.
 */
function materials() {
    if (cachedSet !== null) {
        return cachedSet;
    }

    assert.equal(existsSync(STORE_DIR), true,
        'docs/store/ does not exist, so there is no M3 material set to scan. ' + JSON.stringify(STORE_DIR));

    const found = new Set([
        ...storeTextFiles().map(displayPath),
        ...ROOT_DOCS.map((name) => displayPath(join(scanRoot, name))),
    ]);

    for (const required of REQUIRED) {
        assert.equal(found.has(required), true,
            required + ' is not in the M3 material set (looked under ' + JSON.stringify(scanRoot) + '). '
            + 'This case clears the whole set, so a document that is missing means the set it cleared '
            + 'was smaller than the one M3 promised. If the document was meant to land and did not, '
            + 'that is a finding to report; if it was renamed, this list is what has to change');
    }

    const scanned = [...found].sort().map((rel) => ({ rel, text: readMaterial(rel) }));
    const besidesSigning = scanned.filter((file) => file.rel !== 'docs/store/signing.md');

    assert.ok(besidesSigning.length >= REQUIRED.length - 1,
        'this case read only ' + besidesSigning.length + ' document(s) besides docs/store/signing.md, '
        + 'so it is no longer the scan of the whole set that DoD 3 asks for here — it has decayed into '
        + 'the scan case-01 already does');

    cachedSet = scanned;
    return cachedSet;
}

// ---------------------------------------------------------------------------
// helpers shared by the rules
// ---------------------------------------------------------------------------

/** The 1-based line a match starts on, so a red run can be found with an editor. */
function lineOf(text, index) {
    let line = 1;
    for (let i = 0; i < index; i += 1) {
        if (text.charCodeAt(i) === 10) {
            line += 1;
        }
    }
    return line;
}

/**
 * A hit written for a report rather than for a copyist: head, tail and length. Enough to recognise
 * the string, not enough to be the string. A red that prints the secret in full hands it to every
 * log the run passes through.
 */
function excerptOf(value) {
    if (value.length <= 24) {
        return JSON.stringify(value);
    }
    return JSON.stringify(value.slice(0, 8) + '…' + value.slice(-4)) + ' (' + value.length + ' characters)';
}

/** `rel:line  detail`, one hit per line, capped so a catastrophically broken file stays readable. */
function reportHits(hits) {
    const shown = hits.slice(0, 12);
    const more = hits.length - shown.length;
    return '\n  ' + shown.join('\n  ') + (more > 0 ? '\n  … and ' + more + ' more' : '');
}

// ---------------------------------------------------------------------------
// 1. the set the scans run over
// ---------------------------------------------------------------------------

test('T-10 DoD 3: the scan covers every M3 material document, and the set is real', (t) => {
    const scanned = materials();

    t.diagnostic('scanned ' + scanned.length + ' M3 material documents:');
    for (const file of scanned) {
        t.diagnostic('  ' + file.rel + '  ' + file.text.length + ' chars');
    }

    // The other half of "nothing is skipped silently": a file under docs/store/ whose extension this
    // case does not know is a file it cannot clear, so it stops here instead of being walked past.
    const unclassified = unclassifiedStoreFiles();
    assert.deepEqual(unclassified, [],
        'docs/store/ holds files this case cannot classify, so it cannot say whether they were read:'
        + reportHits(unclassified)
        + '\nEach of them has to be added to TEXT_EXTENSIONS (it can carry text, so scan it) or to '
        + 'BINARY_EXTENSIONS (it cannot), by the person who put it there. An unknown extension is not '
        + 'an error in the file — it is a hole in this scan, and a hole that prints a green total');

    assert.ok(scanned.length >= REQUIRED.length,
        'the scan covered ' + scanned.length + ' documents, fewer than the ' + REQUIRED.length
        + ' M3 promises. A narrower scan is a scan that can be green while the material set has a hole in it');

    // The independence assertion. case-01 judges signing.md; this case exists because the leak is
    // likelier in a document nobody thought of as "the signing one". If everything but signing.md
    // disappeared, the rules below would still pass and would still mean nothing new.
    const besidesSigning = scanned.filter((file) => file.rel !== 'docs/store/signing.md');
    assert.ok(besidesSigning.length >= REQUIRED.length - 1,
        'only ' + besidesSigning.length + ' document(s) besides signing.md were scanned, so this case '
        + 'is now a second copy of case-01 rather than the whole-set scan T-10 DoD 3 gets from here');
});

// ---------------------------------------------------------------------------
// 2. no PEM armour anywhere
// ---------------------------------------------------------------------------

/**
 * Any PEM block header. `PRIVATE KEY` is the one the row names; `CERTIFICATE`, `ENCRYPTED PRIVATE
 * KEY` and `PKCS7` are here because a store certificate and a release profile are PEM too, and the
 * briefing for this case names real certificate and keystore content as forbidden as well.
 */
const ARMOUR = /-----BEGIN (?:[A-Z0-9 ]{0,40})-----/g;

test('T-10 DoD 3: no PEM armour anywhere in the M3 material set', () => {
    const hits = [];
    for (const { rel, text } of materials()) {
        for (const match of text.matchAll(ARMOUR)) {
            hits.push(rel + ':' + lineOf(text, match.index) + '  ' + match[0]);
        }
    }

    assert.deepEqual(hits, [],
        'a PEM block is pasted into the M3 material set:' + reportHits(hits)
        + '\nThe keystore, the certificate and the profile are files on one machine, and this '
        + 'repository has a remote. A document that needs to show one can name its path and say what '
        + 'it is — no reader of a store listing needs the bytes');
});

// ---------------------------------------------------------------------------
// 3. no long opaque run anywhere
// ---------------------------------------------------------------------------

/**
 * A hex run long enough to be a key, a digest body, an encrypted password or a hand-typed secret.
 * 32 is the floor: shorter than that it is an id or a colour, longer than that it is a blob.
 */
const HEX_RUN = /(?<![0-9A-Za-z])[0-9A-Fa-f]{32,}(?![0-9A-Za-z])/g;

/**
 * A base64 run with no `/` in it, 40 characters or more — the shape a `.p12`, a `.cer` or a DevEco
 * encrypted string takes in a Markdown file. `/` is left out of the alphabet on purpose; see the
 * header.
 */
const BASE64_RUN = /(?<![A-Za-z0-9+/=])[A-Za-z0-9+]{40,}={0,2}(?![A-Za-z0-9+/=])/g;

test('T-10 DoD 3: no long base64 or hex run anywhere in the M3 material set', () => {
    const hits = [];
    for (const { rel, text } of materials()) {
        for (const match of text.matchAll(HEX_RUN)) {
            hits.push(rel + ':' + lineOf(text, match.index) + '  hex ' + excerptOf(match[0]));
        }
        for (const match of text.matchAll(BASE64_RUN)) {
            hits.push(rel + ':' + lineOf(text, match.index) + '  base64 ' + excerptOf(match[0]));
        }
    }

    assert.deepEqual(hits, [],
        'the M3 material set carries long opaque runs:' + reportHits(hits)
        + '\nEvery shape in that list is what a certificate, a signature, a keystore blob, a DevEco '
        + 'encrypted string or a hand-typed hexadecimal password becomes when it is pasted into a '
        + 'document. None of them belongs in a file that is committed and pushed. If one of these is '
        + 'a legitimate digest of the package and not a secret, it belongs in the build log this '
        + 'milestone already keeps — say so when reporting, because DoD 3 as written forbids the run '
        + 'itself and this case cannot tell a digest from a password');
});

// ---------------------------------------------------------------------------
// 4. every password field is a placeholder
// ---------------------------------------------------------------------------

/** One `storePassword` / `keyPassword` field with whatever value it was given. */
const PASSWORD_FIELD = /["'`]?(storePassword|keyPassword)["'`]?\s*[:=：]\s*(?:"([^"\n]*)"|'([^'\n]*)'|([^\s,;}\n]+))/g;

/** A masked or obvious non-value: an ellipsis, a run of filler characters, the usual markers. */
const MASK = /^(?:…|\.{3,}|[-—–_*xX?]{3,}|TODO|TBD|FIXME|PLACEHOLDER|CHANGEME)$/i;

/**
 * A value that names who owns the real one instead of being it. These are the placeholder writings
 * a Chinese-language manual uses, and they are the reason the row says "no *non-empty* value": the
 * field has to be shown, and the value has to be DevEco's.
 */
const NAMES_THE_OWNER = /(?:devEco|待填|待补|占位|示例|同上|见\s*第|留空|不写|加密串|口令|你的|你自己)/i;

/** The shape a real value takes: a hex blob, or a long unbroken alphanumeric token. */
const CREDENTIAL_SHAPE = /[0-9A-Fa-f]{16,}|[A-Za-z0-9+/=]{24,}/;

/** Is this value a placeholder rather than a credential? */
function isPlaceholderValue(raw) {
    const value = raw.trim();
    if (value === '') {
        return true;
    }
    if (/^<[^<>]*>$/.test(value)) {
        return true;
    }
    if (MASK.test(value)) {
        return true;
    }
    return NAMES_THE_OWNER.test(value) && !CREDENTIAL_SHAPE.test(value);
}

test('T-10 DoD 3: every storePassword / keyPassword value is a placeholder, in every file', (t) => {
    const hits = [];
    let fields = 0;

    for (const { rel, text } of materials()) {
        for (const match of text.matchAll(PASSWORD_FIELD)) {
            const key = match[1];
            const value = match[2] ?? match[3] ?? match[4] ?? '';
            fields += 1;
            if (!isPlaceholderValue(value)) {
                hits.push(rel + ':' + lineOf(text, match.index) + '  `' + key + '` = ' + excerptOf(value));
            }
        }
    }

    t.diagnostic(fields + ' password field(s) found in the material set');

    // Without this, the rule above is about nothing and reports green: the row forbids a *non-empty
    // value*, and a set with no field at all satisfies it by having nothing to look at. The manual
    // has to show the shape of `signingConfigs`, password fields included, or it teaches nobody what
    // DevEco is about to write into the file.
    assert.ok(fields >= 1,
        'no `storePassword` / `keyPassword` field appears anywhere in the M3 material set, so the '
        + '"no non-empty value" half of DoD 3 has nothing to be about. docs/store/signing.md step 5 '
        + 'is where the real shape of `signingConfigs` is shown');

    assert.deepEqual(hits, [],
        'an M3 material document gives a password field a real-looking value:' + reportHits(hits)
        + '\nDevEco writes those two as an encrypted string, and the manual\'s own instruction is '
        + 'not to hand-copy one. The field is shown; the value stays empty until the tool writes it');
});

// ---------------------------------------------------------------------------
// 5. not the values this repository really carries
// ---------------------------------------------------------------------------

/** One lower-case key with its value, as `build-profile.json5` carries it today. */
function profileValue(key) {
    const profilePath = join(scanRoot, 'build-profile.json5');
    assert.equal(existsSync(profilePath), true,
        'build-profile.json5 is missing, so the sharpest rule in this case — that no document quotes '
        + 'the encrypted strings this repository really carries — cannot run. A rule that is skipped '
        + 'in silence is worse than one that fails, because the run still prints green');
    const text = readFileSync(profilePath, 'utf8');
    const match = new RegExp('"' + key + '"\\s*:\\s*"([^"]*)"').exec(text);
    assert.notEqual(match, null,
        'build-profile.json5 has no "' + key + '" with a string value, so the real-value rule has '
        + 'nothing to compare against. If that block moved, this case has to read it where it moved '
        + 'to; do not delete the rule');
    return match[1];
}

test('T-10 DoD 3: no document quotes the encrypted values build-profile.json5 really carries', (t) => {
    const real = {
        storePassword: profileValue('storePassword'),
        keyPassword: profileValue('keyPassword'),
    };

    const hits = [];
    for (const [key, value] of Object.entries(real)) {
        if (value === '') {
            t.diagnostic('build-profile.json5 `' + key + '` is empty today; nothing to compare for it');
            continue;
        }
        t.diagnostic('build-profile.json5 `' + key + '`: ' + excerptOf(value));
        for (const { rel, text } of materials()) {
            if (text.includes(value)) {
                hits.push(rel + '  quotes the real `' + key + '` value (' + value.length + ' characters)');
            }
        }
    }

    assert.deepEqual(hits, [],
        'an M3 material document quotes a signing value straight out of build-profile.json5:'
        + reportHits(hits)
        + '\nWhether an encrypted string is a secret is not something this repository can check, so '
        + 'no document carries one. This rule bites even when the value is short enough to sit under '
        + 'the length rule above, which is why it is here');
});
