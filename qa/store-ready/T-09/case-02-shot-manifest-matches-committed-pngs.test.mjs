// T-09 DoD 2,5 — `docs/store/screenshots.md` and the three committed PNGs have to name and describe
// the same three files, and the bytes on disk have to be the 1080x1920 the document promises.
//
// DoD item 2 (the pixels step, and the check that runs after it):
//   "像素那一步只消费这五个数、不重算；产出后用 readImageSize 复核：必须是 PNG 且正好 1080×1920；
//    三张各 ≤5MB"  -> the committed artifacts must BE PNG, exactly 1080x1920, each at most 5MB.
// DoD item 5 (what the document has to carry):
//   "screenshots.md 有：每张拍哪一屏、hdc 两条原命令、缩放裁切命令、…" -> the manifest must say which
//   screen each file is, and must give the two `hdc` commands and the scale-and-crop command.
//
// WHAT THIS CASE PROVES, and it proves it by pairing the document against the committed BYTES:
//   1. `docs/store/screenshots/` holds exactly the files the document names, and the document names
//      exactly the files that are in that folder - set equality in both directions, so a renamed
//      reference, a renamed file, an extra PNG or a stray file in the folder each go red;
//   2. every one of those files is a PNG and its IHDR says 1080x1920 - read by the parser BELOW, not
//      by the product's `readImageSize()`, so a bug in the product's reader cannot hide a wrong image;
//   3. each file is at most 5MB (DoD item 2) and is a picture rather than a stub: its chunk CRCs are
//      intact, it ends in IEND, its IDAT payload inflates to exactly the byte count its own IHDR
//      implies, and it does not compress like a flat fill;
//   4. every byte size the document STATES for one of these files matches the file on disk (a stale
//      count after a recapture is the failure this is for);
//   5. the two `hdc` commands are command lines in a fenced block - not a prose mention - they carry
//      an explicit `-t <serial>`, the capture asks for PNG (`-t png`), and the `file recv` destination
//      is NOT where the store artifact goes (the phone's 1320x2232 copy must not land on
//      `docs/store/screenshots/…`; the crop step is what writes there);
//   6. there is one crop command per committed file, each one's destination is exactly that committed
//      file, and its source carries the same name - so the three commands in the document produce the
//      three artifacts in the folder, by name, and nothing else;
//   7. each committed file's row in the manifest's table says which screen it is (DoD item 5, first
//      item of its list).
//
// WHY THIS IS NOT case-01 AGAIN. `case-01-shot-geometry.test.mjs` (the engineer's own) asks two
// different questions: it recomputes the five crop numbers and drives `renderShot()`, and it reads the
// three PNGs through the product's `readImageSize()` and checks the document merely MENTIONS a set of
// strings (`snapshot_display`, `hdc file recv`, `build-screenshots.mjs`, `01-tree`, ...). This case
// asks whether the document and the committed artifacts are the same three things: it parses the IHDR
// itself, it parses the fenced command blocks as commands and binds their arguments to the committed
// file names, and it cross-checks any byte count the document states. A document that mentions every
// string and still points at a file nobody committed passes case-01 and fails this one - which is the
// whole reason both exist.
//
// WHAT IT DELIBERATELY DOES NOT PROVE:
//   - that the pixels are a picture of THIS phone's tree screen, or that the demo notebook is not
//     personal content. Those are facts about the capture session; they live in
//     `<job folder>/evidence/T-09-shots.md`, which is git-ignored, so a suite that repeated them would
//     turn permanently red the day the job folder goes (`qa/gaps.md` G4/G23). This case reads the
//     bytes that are IN the repository and nothing outside it;
//   - that three screenshots are enough for AGC's own form. That specification is not in this
//     repository (`qa/gaps.md` G42), so the count check below is "at least three, and the document and
//     the folder agree", never "enough to ship";
//   - that the three file names are the three the task row lists. The names are deliberately NOT
//     written into this file: they are read from the document and from the directory, and the two have
//     to agree. A consistent rename of all three in one commit would keep this case green, which is
//     correct for a pairing check (`qa/gaps.md` G25: a literal copied into a case is a second copy that
//     goes stale) - `case-01` is where the three literal names are pinned.
//
// THE ONE INPUT THIS FILE TAKES FROM THE ENVIRONMENT: `QA_T09_CASE_ROOT`. Unset (the way both
// runners call it) means this repository. It exists so the red proof can be run against a throwaway
// copy - see the last test, which builds those copies itself under the system temp directory, breaks
// one thing at a time, and checks that this audit really answers with a problem. No test in this file
// writes inside the repository, and none of them needs the network or a device.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { deflateSync, inflateSync } from 'node:zlib';

// ---------------------------------------------------------------------------
// 0. the three facts the DoD states, and the paths this case reads
// ---------------------------------------------------------------------------

// `qa/store-ready/T-09/<this file>` -> three levels up is the repository root.
const DEFAULT_ROOT = fileURLToPath(new URL('../../../', import.meta.url));
const ROOT = process.env.QA_T09_CASE_ROOT ? resolve(process.env.QA_T09_CASE_ROOT) : DEFAULT_ROOT;

const DOC_REL = 'docs/store/screenshots.md';
const SHOTS_REL = 'docs/store/screenshots';
const BUILD_SCRIPT_REL = 'compatibility/build/build-screenshots.mjs';

// DoD item 2 names these two numbers and this limit; they are the standard, not a reading of the files.
const STORE_WIDTH = 1080;
const STORE_HEIGHT = 1920;
const MAX_SHOT_BYTES = 5 * 1024 * 1024;

// A blank image is the failure the "not a stub" checks below are for, so their threshold is not a
// number somebody picked: it is measured here, on a flat fill of the same pixel shape, and multiplied.
const STUB_RATIO = 4;
const MIN_DISTINCT_BYTES = 16;

// ---------------------------------------------------------------------------
// 1. this case's own PNG reader - signature, chunk walk, CRC, IHDR, IDAT
// ---------------------------------------------------------------------------

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

const CRC_TABLE = (() => {
    const table = new Uint32Array(256);
    for (let n = 0; n < 256; n += 1) {
        let c = n;
        for (let k = 0; k < 8; k += 1) c = (c & 1) === 1 ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
        table[n] = c >>> 0;
    }
    return table;
})();

function crc32(buffer) {
    let crc = 0xffffffff;
    for (let i = 0; i < buffer.length; i += 1) crc = CRC_TABLE[(crc ^ buffer[i]) & 0xff] ^ (crc >>> 8);
    return (crc ^ 0xffffffff) >>> 0;
}

function hex8(bytes) {
    return Array.from(bytes.subarray(0, 8), (b) => b.toString(16).padStart(2, '0')).join(' ');
}

/** PNG channels per colour type, from the PNG specification's IHDR table. */
const CHANNELS_BY_COLOUR_TYPE = new Map([[0, 1], [2, 3], [3, 1], [4, 2], [6, 4]]);

/**
 * Walk a PNG by hand: signature, every chunk's length/type/CRC, the IHDR fields, the concatenated
 * IDAT payload, and whether IEND closes the file. Nothing here consults the product's reader.
 */
function parsePng(bytes) {
    const problems = [];
    const result = {
        problems,
        chunks: [],
        width: null,
        height: null,
        bitDepth: null,
        colourType: null,
        compression: null,
        filter: null,
        interlace: null,
        idat: null,
        closedByIend: false
    };

    if (bytes.length < 8 || !bytes.subarray(0, 8).equals(PNG_SIGNATURE)) {
        problems.push({ code: 'not-png', detail: 'first 8 bytes are ' + hex8(bytes) + ', not the PNG signature 89 50 4e 47 0d 0a 1a 0a' });
        return result;
    }

    const chunks = [];
    let offset = 8;
    while (offset + 12 <= bytes.length) {
        const length = bytes.readUInt32BE(offset);
        const type = bytes.toString('latin1', offset + 4, offset + 8);
        const dataStart = offset + 8;
        const crcStart = dataStart + length;
        if (crcStart + 4 > bytes.length) {
            problems.push({
                code: 'truncated-chunk',
                detail: 'chunk ' + JSON.stringify(type) + ' at byte ' + offset + ' claims ' + length + ' bytes of data but the file ends at ' + bytes.length
            });
            break;
        }
        const storedCrc = bytes.readUInt32BE(crcStart);
        const computedCrc = crc32(bytes.subarray(offset + 4, crcStart));
        chunks.push({
            type,
            data: bytes.subarray(dataStart, crcStart),
            crcOk: storedCrc === computedCrc,
            storedCrc,
            computedCrc,
            offset
        });
        offset = crcStart + 4;
        if (type === 'IEND') break;
    }
    result.chunks = chunks;

    for (const chunk of chunks) {
        if (!chunk.crcOk) {
            problems.push({
                code: 'bad-crc',
                detail: 'chunk ' + JSON.stringify(chunk.type) + ' at byte ' + chunk.offset + ' has CRC 0x'
                    + chunk.storedCrc.toString(16).padStart(8, '0') + ' but its bytes hash to 0x'
                    + chunk.computedCrc.toString(16).padStart(8, '0')
                    + ' - the file was edited after it was written, so its header is not trustworthy'
            });
        }
    }

    const ihdr = chunks[0];
    if (!ihdr || ihdr.type !== 'IHDR' || ihdr.data.length !== 13) {
        problems.push({
            code: 'no-ihdr',
            detail: chunks.length === 0
                ? 'the file holds no chunks after the signature'
                : 'the first chunk is ' + JSON.stringify(chunks[0].type) + ' with ' + chunks[0].data.length
                    + ' bytes, but a PNG has to open with a 13 byte IHDR'
        });
        return result;
    }

    result.width = ihdr.data.readUInt32BE(0);
    result.height = ihdr.data.readUInt32BE(4);
    result.bitDepth = ihdr.data[8];
    result.colourType = ihdr.data[9];
    result.compression = ihdr.data[10];
    result.filter = ihdr.data[11];
    result.interlace = ihdr.data[12];

    const idatChunks = chunks.filter((chunk) => chunk.type === 'IDAT');
    if (idatChunks.length === 0) {
        problems.push({ code: 'no-idat', detail: 'the file has an IHDR but no IDAT, so it carries no pixels at all' });
    } else {
        result.idat = Buffer.concat(idatChunks.map((chunk) => chunk.data));
    }

    const iend = chunks[chunks.length - 1];
    if (iend && iend.type === 'IEND' && iend.data.length === 0) {
        result.closedByIend = true;
    } else {
        problems.push({
            code: 'no-iend',
            detail: 'the last chunk is ' + (iend ? JSON.stringify(iend.type) : 'missing')
                + ', not a zero length IEND - the file stops early, which is what a half written capture looks like'
        });
    }

    return result;
}

/**
 * The number of bytes a non-interlaced PNG of this header inflates to: one filter byte per scanline
 * plus the packed pixel bytes. Null when this case cannot derive it (interlaced, or unknown colour
 * type), in which case the caller says so instead of guessing.
 */
function expectedRawLength(width, height, bitDepth, colourType, interlace) {
    if (interlace !== 0) return null;
    const channels = CHANNELS_BY_COLOUR_TYPE.get(colourType);
    if (!channels) return null;
    const bitsPerPixel = channels * bitDepth;
    const bytesPerRow = bitsPerPixel >= 8 ? width * (bitsPerPixel / 8) : Math.ceil((width * bitsPerPixel) / 8);
    if (!Number.isInteger(bytesPerRow)) return null;
    return height * (1 + bytesPerRow);
}

const flatFillCache = new Map();

/** How small zlib can squeeze a flat fill of `rawLength` bytes - the size of a blank picture. */
function flatFillCompressedLength(rawLength) {
    if (!flatFillCache.has(rawLength)) flatFillCache.set(rawLength, deflateSync(Buffer.alloc(rawLength, 0)).length);
    return flatFillCache.get(rawLength);
}

function distinctByteValues(buffer) {
    const seen = new Uint8Array(256);
    let count = 0;
    for (let i = 0; i < buffer.length; i += 1) {
        const value = buffer[i];
        if (seen[value] === 0) {
            seen[value] = 1;
            count += 1;
        }
    }
    return count;
}

// ---------------------------------------------------------------------------
// 2. the document, read as the manifest it claims to be
// ---------------------------------------------------------------------------

const SHOT_NAME = /[A-Za-z0-9][A-Za-z0-9._-]*\.png/g;

/** Split a document into lines, and say for each one whether it sits inside a ``` fenced block. */
function readLines(text) {
    const lines = [];
    let inFence = false;
    text.split('\n').forEach((raw, index) => {
        const trimmed = raw.trim();
        if (trimmed.startsWith('```')) {
            lines.push({ text: raw, trimmed, no: index + 1, inFence, isFenceMarker: true });
            inFence = !inFence;
            return;
        }
        lines.push({ text: raw, trimmed, no: index + 1, inFence, isFenceMarker: false });
    });
    return lines;
}

/** `{01-tree,02-note,03-about}.png` is three files, not one. */
function expandBraceGroups(text) {
    return text.replace(/\{([^{}]*)\}/g, (whole, inner) => {
        const parts = inner.split(',').map((part) => part.trim()).filter((part) => part.length > 0);
        if (parts.length === 0) return whole;
        return parts.map((part) => (part.endsWith('.png') ? part : part + '.png')).join(' ');
    });
}

/**
 * Everything the document says about the three files:
 *   references    - file names it points at inside `docs/store/screenshots/` (paths, brace groups,
 *                   table rows, crop-command destinations);
 *   tableRows     - file name -> its cells, for the rows that describe a shot;
 *   statedSizes   - { name, count } for byte counts the document states for one of these files,
 *                   paired only within one line so a "first 8 bytes" hex remark is never mistaken
 *                   for a file size;
 *   hdcCommands   - lines that are an `hdc` command (not a mention of one inside prose);
 *   cropCommands  - the `node …/build-screenshots.mjs <source> <destination>` command lines.
 */
function readManifest(text) {
    const lines = readLines(text);
    const references = new Set();
    const tableRows = new Map();
    const statedSizes = [];
    const hdcCommands = [];
    const cropCommands = [];
    const planCommands = [];

    for (const line of lines) {
        const expanded = expandBraceGroups(line.text);

        // (a) paths into the screenshots folder, with or without a brace group
        for (const match of expanded.matchAll(new RegExp('docs/store/screenshots/([A-Za-z0-9][A-Za-z0-9._-]*\\.png)', 'g'))) {
            references.add(match[1]);
        }

        // (b) the manifest's table rows: the first cell names the file
        if (line.trimmed.startsWith('|')) {
            const cells = line.trimmed.replace(/^\|/, '').replace(/\|$/, '').split('|').map((cell) => cell.trim());
            const first = (cells[0] || '').replace(/`/g, '').trim();
            SHOT_NAME.lastIndex = 0;
            if (SHOT_NAME.test(first) && first.endsWith('.png')) {
                references.add(first);
                if (!tableRows.has(first)) tableRows.set(first, cells);
            }
        }

        // (c) commands: `hdc …` and the crop step, only when the line STARTS with the command
        if (/^hdc\s/.test(line.trimmed)) {
            hdcCommands.push({ no: line.no, inFence: line.inFence, tokens: line.trimmed.split(/\s+/), text: line.trimmed });
        }
        const crop = line.trimmed.match(/^node\s+compatibility\/build\/build-screenshots\.mjs\s+(\S+)\s+(\S+)\s*$/);
        if (crop) {
            const destination = crop[2].replace(/\\/g, '/');
            cropCommands.push({ no: line.no, inFence: line.inFence, source: crop[1].replace(/\\/g, '/'), destination });
            const named = destination.match(/docs\/store\/screenshots\/([A-Za-z0-9][A-Za-z0-9._-]*\.png)$/);
            if (named) references.add(named[1]);
        }
        if (/^node\s+compatibility\/build\/build-screenshots\.mjs\s+--plan\s*$/.test(line.trimmed)) {
            planCommands.push({ no: line.no, inFence: line.inFence });
        }

        // (d) byte counts the document states for one of these files, paired inside one line
        const namesOnLine = [];
        SHOT_NAME.lastIndex = 0;
        for (const match of line.text.matchAll(SHOT_NAME)) namesOnLine.push({ name: match[0], index: match.index });
        if (namesOnLine.length === 0) continue;
        for (const match of line.text.matchAll(/([0-9][0-9,]*)[ \t]*(bytes|byte|B|字节)/g)) {
            const count = Number(match[1].replace(/,/g, ''));
            if (!Number.isFinite(count) || count === 0) continue;
            let nearest = null;
            for (const candidate of namesOnLine) if (candidate.index < match.index) nearest = candidate;
            if (!nearest) continue;
            statedSizes.push({ name: nearest.name, count, line: line.trimmed });
        }
    }

    return { references, tableRows, statedSizes, hdcCommands, cropCommands, planCommands };
}

// ---------------------------------------------------------------------------
// 3. the audit: one function, so the tests below and the red proof read the same answer
// ---------------------------------------------------------------------------

function auditTree(root) {
    const problems = [];
    const add = (code, detail) => problems.push({ code, detail });
    const facts = {
        root,
        docPath: join(root, DOC_REL),
        shotsDir: join(root, SHOTS_REL),
        docText: null,
        manifest: null,
        entries: [],
        diskNames: [],
        files: new Map(),
        missingFromDisk: [],
        unlistedOnDisk: [],
        unexpectedEntries: [],
        statedSizes: [],
        hdcCommands: [],
        cropCommands: [],
        buildScriptExists: existsSync(resolve(root, BUILD_SCRIPT_REL))
    };

    try {
        facts.docText = readFileSync(facts.docPath, 'utf8');
    } catch (error) {
        add('no-doc', DOC_REL + ' cannot be read (' + error.message + '), so nothing pairs the manifest with the folder');
    }

    try {
        const entries = readdirSync(facts.shotsDir, { withFileTypes: true });
        facts.entries = entries.map((entry) => ({ name: entry.name, isFile: entry.isFile() }));
        facts.diskNames = facts.entries.filter((entry) => entry.isFile && entry.name.toLowerCase().endsWith('.png')).map((entry) => entry.name).sort();
    } catch (error) {
        add('no-folder', SHOTS_REL + '/ cannot be read (' + error.message + '), so there is no artifact to pair the manifest with');
    }

    if (facts.docText !== null) {
        facts.manifest = readManifest(facts.docText);
        facts.statedSizes = facts.manifest.statedSizes;
        facts.hdcCommands = facts.manifest.hdcCommands;
        facts.cropCommands = facts.manifest.cropCommands;
    }

    const references = facts.manifest ? facts.manifest.references : new Set();
    const diskSet = new Set(facts.diskNames);

    // every file the document names has to be in the folder ...
    for (const name of references) {
        if (!diskSet.has(name)) {
            facts.missingFromDisk.push(name);
            add('missing-shot', DOC_REL + ' names `' + name + '` but ' + SHOTS_REL + '/' + name + ' does not exist'
                + ' - the manifest and the committed artifacts are not the same set of files');
        }
    }
    // ... and everything in the folder has to be named by the document, including non-PNG strays
    for (const name of diskSet) {
        if (!references.has(name)) {
            facts.unlistedOnDisk.push(name);
            add('unlisted-shot', SHOTS_REL + '/' + name + ' is committed but ' + DOC_REL + ' never names it'
                + ' - nobody reading the manifest would know what that file is or how to retake it');
        }
    }
    for (const entry of facts.entries) {
        if (!references.has(entry.name)) {
            facts.unexpectedEntries.push(entry.name);
            add('unexpected-entry', SHOTS_REL + '/' + entry.name + ' is not one of the ' + facts.diskNames.length
                + ' artifacts ' + DOC_REL + ' names. The store folder holds the finished 1080x1920 uploads and nothing else'
                + ' - an uncropped capture or a scratch file landing here is exactly how the wrong bytes get uploaded');
        }
    }

    // per file: the header, the pixel stream, the size, the stub question
    for (const name of facts.diskNames) {
        const path = join(facts.shotsDir, name);
        const factsForFile = { name, path, size: null, stat: null, png: null, expectedRaw: null, inflatedLength: null, distinctBytes: null, flatFill: null };
        let bytes;
        try {
            bytes = readFileSync(path);
            factsForFile.size = bytes.length;
            factsForFile.stat = statSync(path).size;
        } catch (error) {
            add('unreadable', SHOTS_REL + '/' + name + ' cannot be read (' + error.message + ')');
            facts.files.set(name, factsForFile);
            continue;
        }

        if (factsForFile.stat !== factsForFile.size) {
            add('size-changed', SHOTS_REL + '/' + name + ' is ' + factsForFile.stat + ' bytes by statSync but ' + factsForFile.size
                + ' bytes by readFileSync, so the file changed while this case was reading it');
        }

        factsForFile.png = parsePng(bytes);
        for (const problem of factsForFile.png.problems) {
            add(problem.code, SHOTS_REL + '/' + name + ': ' + problem.detail);
        }

        if (factsForFile.png.width !== null) {
            if (factsForFile.png.width !== STORE_WIDTH || factsForFile.png.height !== STORE_HEIGHT) {
                add('wrong-dimensions', SHOTS_REL + '/' + name + ' has an IHDR of ' + factsForFile.png.width + 'x'
                    + factsForFile.png.height + ', but DoD item 2 says the pixels step has to come out exactly '
                    + STORE_WIDTH + 'x' + STORE_HEIGHT);
            }
            if (factsForFile.png.compression !== 0 || factsForFile.png.filter !== 0) {
                add('bad-header', SHOTS_REL + '/' + name + ' declares compression ' + factsForFile.png.compression
                    + ' and filter ' + factsForFile.png.filter + ', but PNG defines only 0 for both');
            }
            if (factsForFile.png.bitDepth !== 8) {
                add('bad-header', SHOTS_REL + '/' + name + ' declares bit depth ' + factsForFile.png.bitDepth
                    + '. The crop writes 8 bit channels; a different depth means this file did not come out of that step');
            }
            factsForFile.expectedRaw = expectedRawLength(
                factsForFile.png.width,
                factsForFile.png.height,
                factsForFile.png.bitDepth,
                factsForFile.png.colourType,
                factsForFile.png.interlace
            );
        }

        if (factsForFile.png.idat) {
            if (factsForFile.expectedRaw === null) {
                add('undecodable-header', SHOTS_REL + '/' + name + ' is interlace=' + factsForFile.png.interlace
                    + ' colourType=' + factsForFile.png.colourType + ', which this case cannot size. The store artifacts are'
                    + ' non-interlaced 8 bit RGBA; a file this case cannot decode is a file nobody checked');
            } else {
                let raw = null;
                try {
                    raw = inflateSync(factsForFile.png.idat);
                    factsForFile.inflatedLength = raw.length;
                } catch (error) {
                    add('bad-idat', SHOTS_REL + '/' + name + ' has an IDAT stream that does not inflate (' + error.message + ')');
                }
                if (raw) {
                    factsForFile.distinctBytes = distinctByteValues(raw);
                    factsForFile.flatFill = flatFillCompressedLength(factsForFile.expectedRaw);
                    if (raw.length !== factsForFile.expectedRaw) {
                        add('incomplete-pixels', SHOTS_REL + '/' + name + ' inflates to ' + raw.length
                            + ' bytes, but its own IHDR of ' + factsForFile.png.width + 'x' + factsForFile.png.height
                            + ' implies exactly ' + factsForFile.expectedRaw + ' - the pixel data and the header disagree,'
                            + ' which is what a truncated or hand edited file looks like');
                    }
                }
            }
        }

        if (factsForFile.size > MAX_SHOT_BYTES) {
            add('over-limit', SHOTS_REL + '/' + name + ' is ' + factsForFile.size + ' bytes, over the '
                + MAX_SHOT_BYTES + ' the store accepts (DoD item 2: each at most 5MB)');
        }

        facts.files.set(name, factsForFile);
    }

    // byte counts the document states for one of these files
    for (const stated of facts.statedSizes) {
        const actual = facts.files.get(stated.name);
        if (!actual || actual.size === null) continue;
        if (stated.count !== actual.size) {
            add('stated-size-mismatch', DOC_REL + ' says `' + stated.name + '` is ' + stated.count + ' bytes, but the committed file is '
                + actual.size + ' bytes - a stated size that does not match the artifact is a recapture nobody wrote down');
        }
    }

    // the commands: the two hdc lines, and one crop per artifact
    if (facts.manifest) auditCommands(facts, add);

    if (!facts.buildScriptExists) {
        add('missing-script', DOC_REL + ' tells the reader to run ' + BUILD_SCRIPT_REL + ', which does not exist in this repository');
    }

    return { problems, facts };
}

function auditCommands(facts, add) {
    const { hdcCommands, cropCommands } = facts.manifest;
    const diskSet = new Set(facts.diskNames);

    if (hdcCommands.length !== 2) {
        add('hdc-command-count', DOC_REL + ' holds ' + hdcCommands.length + ' lines that are an `hdc` command, not the two the DoD asks for'
            + (hdcCommands.length === 0 ? ' - a sentence about hdc is not the command' : '')
            + '. The reader has to be able to paste both');
    }
    for (const command of hdcCommands) {
        if (!command.inFence) add('hdc-not-in-block', 'line ' + command.no + ' of ' + DOC_REL + ' is an `hdc` command outside a fenced block: ' + command.text);
    }

    const capture = hdcCommands.filter((command) => command.tokens.includes('shell') && command.tokens.includes('snapshot_display'));
    const pull = hdcCommands.filter((command) => command.tokens.includes('file') && command.tokens.includes('recv'));
    if (capture.length !== 1) add('hdc-capture', 'there is no single `hdc … shell snapshot_display` command line in ' + DOC_REL + ' (found ' + capture.length + ')');
    if (pull.length !== 1) add('hdc-pull', 'there is no single `hdc … file recv` command line in ' + DOC_REL + ' (found ' + pull.length + ')');

    const serials = new Set();
    for (const command of hdcCommands) {
        const tokens = command.tokens;
        if (tokens[1] !== '-t' || !tokens[2] || tokens[2].startsWith('-')) {
            add('hdc-no-device', 'the `hdc` command on line ' + command.no + ' does not start with `hdc -t <serial>`, so it aims at whichever device happens to be attached: ' + command.text);
            continue;
        }
        if (!/^[A-Za-z0-9][A-Za-z0-9._:-]{5,}$/.test(tokens[2])) {
            add('hdc-placeholder-device', 'the `hdc` command on line ' + command.no + ' carries ' + JSON.stringify(tokens[2])
                + ' where the device serial goes - that is a placeholder, not a serial');
            continue;
        }
        serials.add(tokens[2]);
    }
    if (serials.size > 1) {
        add('hdc-two-devices', 'the two `hdc` commands name different devices (' + [...serials].join(', ')
            + '), so the file pulled back is not the one this phone captured');
    }

    if (capture.length === 1) {
        const tokens = capture[0].tokens;
        const shellAt = tokens.indexOf('shell');
        const afterShell = tokens.slice(shellAt + 1);
        if (!afterShell.includes('-t') || afterShell[afterShell.indexOf('-t') + 1] !== 'png') {
            add('hdc-not-png', 'the capture command on line ' + capture[0].no + ' does not ask for PNG (`-t png`). `snapshot_display` writes'
                + ' JPEG by default, and the artifacts in ' + SHOTS_REL + '/ are PNG - the written command would not produce them');
        }
        const fileAt = afterShell.indexOf('-f');
        if (fileAt === -1 || !afterShell[fileAt + 1]) {
            add('hdc-no-file', 'the capture command on line ' + capture[0].no + ' has no `-f <path>`, so nothing is written on the phone: ' + capture[0].text);
        }
    }

    if (pull.length === 1) {
        const tokens = pull[0].tokens;
        const recvAt = tokens.indexOf('recv');
        const remaining = tokens.slice(recvAt + 1);
        if (remaining.length < 2) {
            add('hdc-recv-arguments', 'the pull command on line ' + pull[0].no + ' does not carry both a source and a destination: ' + pull[0].text);
        } else {
            const from = remaining[0].replace(/\\/g, '/');
            const to = remaining[1].replace(/\\/g, '/');
            const stem = (from.match(/([0-9]{2}-[a-z0-9-]+)\.png$/i) || [])[1];
            const matching = stem ? facts.diskNames.filter((name) => name.includes(stem)) : [];
            if (!stem || matching.length === 0) {
                add('hdc-name-mismatch', 'the file the pull command names (' + from + ') matches none of the artifacts in '
                    + SHOTS_REL + '/ (' + facts.diskNames.join(', ') + ')');
            }
            for (const shotName of diskSet) {
                const artifactPath = SHOTS_REL + '/' + shotName;
                if (to === artifactPath || to.endsWith('/' + artifactPath)) {
                    add('hdc-targets-artifact', 'the pull command on line ' + pull[0].no + ' receives the phone copy straight into '
                        + to + ', which is where the 1080x1920 artifact has to live. That file is the raw '
                        + 'capture; receiving it over the artifact would put the wrong bytes in the store folder');
                }
            }
        }
    }

    const cropDestinations = new Map();
    for (const command of cropCommands) {
        if (!command.inFence) add('crop-not-in-block', 'line ' + command.no + ' of ' + DOC_REL + ' is a crop command outside a fenced block: ' + command.text);
        const named = command.destination.match(/docs\/store\/screenshots\/([A-Za-z0-9][A-Za-z0-9._-]*\.png)$/);
        if (!named) {
            add('crop-not-an-artifact', 'the crop command on line ' + command.no + ' writes to ' + command.destination
                + ', which is not an artifact path under ' + SHOTS_REL + '/');
            continue;
        }
        if (cropDestinations.has(named[1])) {
            add('crop-duplicate', 'the crop command on line ' + command.no + ' writes `' + named[1] + '`, which line '
                + cropDestinations.get(named[1]) + ' already writes - one artifact is produced twice and another never');
        }
        cropDestinations.set(named[1], command.no);
        const stem = named[1].replace(/\.png$/i, '');
        if (!command.source.includes(stem)) {
            add('crop-source-mismatch', 'the crop command on line ' + command.no + ' reads ' + command.source
                + ' but writes `' + named[1] + '`. The source and the artifact have to be the same shot: the file name on the'
                + ' phone carries which screen it is, and nothing else in the pipeline does');
        }
    }
    for (const name of diskSet) {
        if (!cropDestinations.has(name)) {
            add('crop-missing', 'no crop command in ' + DOC_REL + ' writes ' + SHOTS_REL + '/' + name
                + ', so the manifest does not say how that committed artifact was produced');
        }
    }
}

// ---------------------------------------------------------------------------
// 4. the audit of this tree, computed once
// ---------------------------------------------------------------------------

let cached = null;

function audit() {
    if (cached === null) cached = auditTree(ROOT);
    return cached;
}

function describe(problems) {
    return problems.map((problem) => '  [' + problem.code + '] ' + problem.detail).join('\n');
}

function withCode(problems, code) {
    return problems.filter((problem) => problem.code === code);
}

// ---------------------------------------------------------------------------
// 5. the tests
// ---------------------------------------------------------------------------

test('T-09 DoD 2: the store folder holds only the artifacts the manifest names, and the manifest names only files that exist', () => {
    const { problems, facts } = audit();

    assert.deepEqual(facts.unexpectedEntries, [],
        SHOTS_REL + '/ holds entries the manifest never names: ' + facts.unexpectedEntries.join(', ')
        + '. The folder is the set of files that gets uploaded, so every entry in it has to be one of the shots '
        + DOC_REL + ' describes\n' + describe(problems));

    assert.deepEqual(facts.unlistedOnDisk, [],
        'these files are committed in ' + SHOTS_REL + '/ but never named in ' + DOC_REL + ': ' + facts.unlistedOnDisk.join(', ')
        + '. A file nobody can look up is a file nobody can retake or check\n' + describe(problems));

    assert.deepEqual(facts.missingFromDisk, [],
        DOC_REL + ' names files that are not in ' + SHOTS_REL + '/: ' + facts.missingFromDisk.join(', ')
        + '. The manifest points at artifacts the repository does not have\n' + describe(problems));

    assert.ok(facts.diskNames.length >= 3,
        SHOTS_REL + '/ holds ' + facts.diskNames.length + ' PNG(s) (' + facts.diskNames.join(', ')
        + '), but the store listing needs at least three screens. This case does not judge whether three is ENOUGH '
        + 'for AGC - that specification is not in this repository (qa/gaps.md G42) - only that the manifest and the '
        + 'folder agree and that there are at least the three the PRD asks for');
});

test('T-09 DoD 2: each committed PNG is a PNG whose IHDR declares 1080x1920, read by this case\'s own parser', () => {
    const { facts } = audit();

    assert.ok(facts.diskNames.length > 0, SHOTS_REL + '/ holds no PNG at all, so there is nothing for the store to upload');

    for (const name of facts.diskNames) {
        const file = facts.files.get(name);
        assert.ok(file, SHOTS_REL + '/' + name + ' was listed in the folder but could not be read');

        assert.ok(file.png, SHOTS_REL + '/' + name + ' was not parsed at all');

        assert.equal(withCode(file.png.problems, 'not-png').length, 0,
            SHOTS_REL + '/' + name + ' is not a PNG: '
            + describe(file.png.problems) + '. A file named .png that is something else is uploaded as-is and rejected by the store');

        assert.equal(file.png.width, STORE_WIDTH,
            SHOTS_REL + '/' + name + ' has an IHDR width of ' + file.png.width + ', not ' + STORE_WIDTH
            + ' (DoD item 2: the pixels step has to produce exactly 1080x1920)');
        assert.equal(file.png.height, STORE_HEIGHT,
            SHOTS_REL + '/' + name + ' has an IHDR height of ' + file.png.height + ', not ' + STORE_HEIGHT
            + ' (DoD item 2: the pixels step has to produce exactly 1080x1920)');

        assert.equal(file.png.bitDepth, 8,
            SHOTS_REL + '/' + name + ' declares bit depth ' + file.png.bitDepth
            + '. The crop writes 8 bit channels, so a different depth means these bytes are not that step\'s output');
        assert.equal(file.png.compression, 0,
            SHOTS_REL + '/' + name + ' declares compression method ' + file.png.compression + '; PNG defines only 0');
        assert.equal(file.png.filter, 0,
            SHOTS_REL + '/' + name + ' declares filter method ' + file.png.filter + '; PNG defines only 0');
    }
});

test('T-09 DoD 2: each PNG is complete - chunk CRCs intact, closed by IEND, pixel data the size its own header promises', () => {
    const { facts } = audit();

    for (const name of facts.diskNames) {
        const file = facts.files.get(name);
        if (!file || !file.png) continue;

        assert.deepEqual(withCode(file.png.problems, 'bad-crc'), [],
            SHOTS_REL + '/' + name + ' has a chunk whose CRC does not match its bytes: '
            + describe(file.png.problems) + '. A PNG edited after it was written (a doctored width is the classic case) '
            + 'no longer describes itself, so every check that trusts its IHDR is worthless');
        assert.deepEqual(withCode(file.png.problems, 'truncated-chunk'), [],
            SHOTS_REL + '/' + name + ' claims a chunk longer than the file: ' + describe(file.png.problems));
        assert.deepEqual(withCode(file.png.problems, 'no-ihdr'), [],
            SHOTS_REL + '/' + name + ' does not open with a 13 byte IHDR: ' + describe(file.png.problems));
        assert.deepEqual(withCode(file.png.problems, 'no-idat'), [],
            SHOTS_REL + '/' + name + ' has no IDAT: ' + describe(file.png.problems));

        assert.equal(file.png.closedByIend, true,
            SHOTS_REL + '/' + name + ' is not closed by a zero length IEND (last chunk '
            + (file.png.chunks.length ? JSON.stringify(file.png.chunks[file.png.chunks.length - 1].type) : 'none')
            + '). A file without IEND is a capture that was cut off mid-write');

        assert.equal(file.stat, file.size,
            SHOTS_REL + '/' + name + ' is ' + file.stat + ' bytes by statSync and ' + file.size
            + ' by readFileSync - it changed while this case was reading it');

        if (file.expectedRaw === null) {
            assert.fail(SHOTS_REL + '/' + name + ' is interlace=' + file.png.interlace + ' colourType=' + file.png.colourType
                + ', which this case cannot size, so nobody checked that its pixel data is complete');
        }
        assert.equal(file.inflatedLength, file.expectedRaw,
            SHOTS_REL + '/' + name + ' inflates to ' + file.inflatedLength + ' bytes, but its own IHDR of '
            + file.png.width + 'x' + file.png.height + ' (bit depth ' + file.png.bitDepth + ', colour type '
            + file.png.colourType + ') implies exactly ' + file.expectedRaw
            + '. The pixel stream and the header disagree, so this file is truncated or was built by hand');
    }
});

test('T-09 DoD 2: each PNG is under 5MB and carries a picture, not a flat stub', () => {
    const { facts } = audit();

    for (const name of facts.diskNames) {
        const file = facts.files.get(name);
        if (!file || file.size === null) continue;

        assert.ok(file.size <= MAX_SHOT_BYTES,
            SHOTS_REL + '/' + name + ' is ' + file.size + ' bytes, over the ' + MAX_SHOT_BYTES
            + ' the store accepts (DoD item 2: each at most 5MB)');

        // A blank 1080x1920 fill compresses to a few kilobytes. The threshold is that measured size times
        // STUB_RATIO, so it is the shape of a blank picture and not a number somebody liked.
        assert.ok(file.flatFill !== null, SHOTS_REL + '/' + name + ' could not be measured for the stub check');
        assert.ok(file.png.idat.length >= STUB_RATIO * file.flatFill,
            SHOTS_REL + '/' + name + ' compresses its pixels into ' + file.png.idat.length + ' bytes; a flat fill of the same '
            + file.png.width + 'x' + file.png.height + ' shape squeezes into ' + file.flatFill + ' bytes, so this file is at most '
            + (file.png.idat.length / file.flatFill).toFixed(1) + 'x a blank screen. That is a fill or a placeholder, not a picture of a screen');

        assert.ok(file.distinctBytes >= MIN_DISTINCT_BYTES,
            SHOTS_REL + '/' + name + ' holds only ' + file.distinctBytes + ' distinct byte values across all of its inflated pixel data'
            + ' (a blank or single-colour frame holds a handful). The store would show a solid rectangle');
    }
});

test('T-09 DoD 2,5: every byte size the manifest states for a shot matches the committed file', (t) => {
    const { problems, facts } = audit();

    t.diagnostic(DOC_REL + ' states a byte size for ' + facts.statedSizes.length + ' shot(s)');
    for (const stated of facts.statedSizes) {
        const file = facts.files.get(stated.name);
        t.diagnostic('  stated `' + stated.name + '` = ' + stated.count + ' bytes; on disk ' + (file ? file.size : 'missing'));
    }

    // The check is conditional on purpose: DoD item 5 does not require the manifest to repeat the sizes
    // (they are recorded in the evidence file). What it does require is that a size, once written down,
    // is the size of the artifact it describes - a stale count after a recapture is the failure.
    assert.deepEqual(withCode(problems, 'stated-size-mismatch'), [],
        'the manifest states byte sizes that the committed files do not have:\n'
        + describe(withCode(problems, 'stated-size-mismatch'))
        + '\nA stated size that disagrees with the artifact means either the shot was recaptured and the document was not '
        + 'updated, or the document describes a file nobody committed');
});

test('T-09 DoD 5: the manifest gives both hdc commands and one crop command per artifact, and they address those artifacts', () => {
    const { facts, problems } = audit();

    assert.ok(facts.manifest, DOC_REL + ' could not be read, so none of its commands could be checked');

    const commandCodes = ['hdc-command-count', 'hdc-not-in-block', 'hdc-capture', 'hdc-pull', 'hdc-no-device',
        'hdc-placeholder-device', 'hdc-two-devices', 'hdc-not-png', 'hdc-no-file', 'hdc-recv-arguments',
        'hdc-name-mismatch', 'hdc-targets-artifact', 'crop-not-in-block', 'crop-not-an-artifact', 'crop-duplicate',
        'crop-source-mismatch', 'crop-missing', 'missing-script'];
    const commandProblems = problems.filter((problem) => commandCodes.includes(problem.code));

    assert.deepEqual(commandProblems, [],
        'the commands the manifest gives do not line up with the committed artifacts:\n' + describe(commandProblems)
        + '\nDoD item 5 asks for the two `hdc` original commands and the scale-and-crop command. This case additionally ties '
        + 'them to the three files in ' + SHOTS_REL + '/: a command whose destination is not one of those artifacts, or a '
        + 'capture that does not ask for PNG, produces a different file from the one that is committed');

    assert.equal(facts.cropCommands.length, facts.diskNames.length,
        DOC_REL + ' holds ' + facts.cropCommands.length + ' crop command(s) for ' + facts.diskNames.length
        + ' committed artifact(s) (' + facts.diskNames.join(', ') + '). Each shot is cropped once with its own command');
});

test('T-09 DoD 5: each shot\'s row in the manifest says which screen it is', () => {
    const { facts } = audit();

    assert.ok(facts.manifest, DOC_REL + ' could not be read, so there is no table to check');

    for (const name of facts.diskNames) {
        const cells = facts.manifest.tableRows.get(name);
        assert.ok(cells,
            DOC_REL + ' has no table row naming `' + name + '`, yet the file is committed in ' + SHOTS_REL + '/. '
            + 'DoD item 5 asks the manifest to say which screen each shot is; without that row nobody can tell whether a '
            + 'file is the tree, a note or the About page');

        const screen = (cells[1] || '').replace(/`/g, '').trim();
        assert.ok(screen.length >= 2 && !/^[-–—?]+$/.test(screen),
            'the row for `' + name + '` in ' + DOC_REL + ' has ' + JSON.stringify(screen)
            + ' where the screen goes. A dash or a question mark is not a screen: DoD item 5 asks which screen each shot is, '
            + 'so the reviewer can tell the three uploads apart');
    }
});

test('T-09 DoD 2,5: this audit goes red - a renamed reference, a stale byte count and a doctored IHDR each produce a problem', () => {
    const base = audit();
    assert.ok(base.facts.diskNames.length >= 1,
        'there is no committed PNG to copy into the throwaway trees, so the red proof cannot run');
    const name = base.facts.diskNames[0];

    // Every copy below holds exactly the five files this case reads: the manifest, the committed PNGs
    // (by name), and the build script the manifest names. Nothing else is copied, nothing is written
    // back into the repository, and each tree is removed in the finally block.
    const temporaryTree = (mutate) => {
        const dir = mkdtempSync(join(tmpdir(), 'qa-t09-case02-'));
        try {
            mkdirSync(join(dir, SHOTS_REL), { recursive: true });
            mkdirSync(join(dir, dirname(BUILD_SCRIPT_REL)), { recursive: true });
            copyFileSync(join(ROOT, DOC_REL), join(dir, DOC_REL));
            for (const shot of base.facts.diskNames) copyFileSync(join(ROOT, SHOTS_REL, shot), join(dir, SHOTS_REL, shot));
            copyFileSync(join(ROOT, BUILD_SCRIPT_REL), join(dir, BUILD_SCRIPT_REL));
            if (mutate) mutate(dir);
            return dir;
        } catch (error) {
            rmSync(dir, { recursive: true, force: true });
            throw error;
        }
    };
    const rewriteDoc = (dir, transform) => {
        const path = join(dir, DOC_REL);
        writeFileSync(path, transform(readFileSync(path, 'utf8')), 'utf8');
    };

    // control: an untouched copy is green, so the reds below cannot be blamed on copying
    let dir = temporaryTree(null);
    try {
        const control = auditTree(dir);
        assert.deepEqual(control.problems, [],
            'the untouched copy of the manifest and the three PNGs is not clean, so nothing below would prove anything:\n'
            + describe(control.problems));
    } finally {
        rmSync(dir, { recursive: true, force: true });
    }

    // 1. rename one reference in the manifest: the document now points at a file nobody committed
    const renamed = name.replace(/\.png$/i, '-renamed.png');
    dir = temporaryTree((tree) => rewriteDoc(tree, (text) => text.split('`' + name + '`').join('`' + renamed + '`')));
    try {
        const renamedAudit = auditTree(dir);
        const hit = renamedAudit.problems.filter((problem) => problem.code === 'missing-shot' && problem.detail.includes(renamed));
        assert.equal(hit.length, 1,
            'renaming the manifest reference `' + name + '` to `' + renamed + '` did not produce a missing-shot problem, so this '
            + 'case cannot catch a manifest that points at a file nobody committed. It answered:\n' + describe(renamedAudit.problems));
    } finally {
        rmSync(dir, { recursive: true, force: true });
    }

    // 2. a stated byte count: the true size is accepted, the true size plus one is refused
    const actual = base.facts.files.get(name).size;
    dir = temporaryTree((tree) => rewriteDoc(tree, (text) => text + '\n\n- `' + name + '`: ' + actual + ' bytes\n'));
    try {
        const trueAudit = auditTree(dir);
        assert.equal(trueAudit.facts.statedSizes.filter((stated) => stated.name === name && stated.count === actual).length, 1,
            'a line stating the true size of `' + name + '` (' + actual + ' bytes) was not read as a stated size at all, so the '
            + 'stale-count check below would be vacuous');
        assert.deepEqual(withCode(trueAudit.problems, 'stated-size-mismatch'), [],
            'a line stating the true size of `' + name + '` was reported as a mismatch:\n' + describe(trueAudit.problems));
    } finally {
        rmSync(dir, { recursive: true, force: true });
    }

    dir = temporaryTree((tree) => rewriteDoc(tree, (text) => text + '\n\n- `' + name + '`: ' + (actual + 1) + ' bytes\n'));
    try {
        const staleAudit = auditTree(dir);
        const hit = staleAudit.problems.filter((problem) => problem.code === 'stated-size-mismatch'
            && problem.detail.includes(String(actual + 1)));
        assert.equal(hit.length, 1,
            'stating ' + (actual + 1) + ' bytes for a file that is ' + actual + ' bytes did not produce a stated-size-mismatch, '
            + 'so a document gone stale after a recapture would pass. It answered:\n' + describe(staleAudit.problems));
    } finally {
        rmSync(dir, { recursive: true, force: true });
    }

    // 3. the header itself: change the IHDR width without fixing the CRC (the CRC catch), then with it
    //    fixed (the dimension catch). Together they prove the width really is read from IHDR and that a
    //    hand-edited header cannot pass as the committed artifact.
    dir = temporaryTree((tree) => {
        const path = join(tree, SHOTS_REL, name);
        const bytes = readFileSync(path);
        bytes.writeUInt32BE(STORE_WIDTH + 1, 16);
        writeFileSync(path, bytes);
    });
    try {
        const doctored = auditTree(dir);
        assert.ok(doctored.problems.some((problem) => problem.code === 'bad-crc'),
            'flipping the IHDR width without recomputing the chunk CRC produced no bad-crc problem, so a doctored header '
            + 'would be trusted. It answered:\n' + describe(doctored.problems));
    } finally {
        rmSync(dir, { recursive: true, force: true });
    }

    dir = temporaryTree((tree) => {
        const path = join(tree, SHOTS_REL, name);
        const bytes = readFileSync(path);
        bytes.writeUInt32BE(STORE_WIDTH + 1, 16);
        bytes.writeUInt32BE(crc32(bytes.subarray(12, 29)), 29);
        writeFileSync(path, bytes);
    });
    try {
        const widened = auditTree(dir);
        const hit = widened.problems.filter((problem) => problem.code === 'wrong-dimensions');
        assert.equal(hit.length, 1,
            'a PNG whose IHDR says ' + (STORE_WIDTH + 1) + ' px wide, with a valid CRC, produced no wrong-dimensions problem, '
            + 'so this case is not reading the width from the header. It answered:\n' + describe(widened.problems));
    } finally {
        rmSync(dir, { recursive: true, force: true });
    }
});
