// T-02 DoD 5 — docs/store/icon-1024.png is flatten(committed foreground, '#FFFFFF') pixel for pixel,
// and AppScope/resources/base/media/background.png is an opaque #FFFFFF 1024x1024.
//
// DoD item 5 says two things about two committed files: "`background.png` 不透明纯色 `#FFFFFF`；
// `docs/store/icon-1024.png` 的像素 == `flatten(派生前景, #FFFFFF)`（白底方图），≤ 3MB."
// The engineer's own case (`qa/store-ready/T-02/case-01-icon-set.test.mjs`) already asserts both, and
// this case exists because it asserts them through the product's own `decodePng`/`flatten`: if the
// decoder has the wrong colour type expansion, or `flatten` blends the wrong way, that case and the
// pipeline agree with each other and the store icon is simply wrong. Here nothing from
// `compatibility/build/build-icons.mjs` is imported at all. This file carries its own PNG reader and
// its own composite, both written from the format and from the definition of "one layer over white",
// and it compares the committed files to that - all 1048576 pixels of them, not a hash and not a
// sample.
//
// What makes this a check rather than a restatement of the code it measures:
//
//   - the reader is independent. The briefing for this case says the foreground is "the palette-derived
//     1024 RGBA file", so the reader has to handle **both** shapes: colour type 6 (RGBA, which is what
//     all three committed files are) and colour type 3 (palette through `PLTE` + `tRNS`, which is what
//     upstream's source is). It is not trusted on the strength of "it ran": the first test decodes
//     fixtures this file writes itself - five scanlines, one per PNG filter type, plus a palette image
//     with a transparent entry - and compares them to bytes written out by hand below;
//   - the composite is exact rather than a tolerance. "One layer over an opaque white background" is
//     `round((fg * alpha + 255 * (255 - alpha)) / 255)` in integers, and that rounding is not a free
//     choice: a halfway value would need `2 * numerator = 255 * (odd)`, which is an even number equal
//     to an odd one, so every byte of the composite has exactly **one** correct value. A case that
//     allowed ±1 would be measuring nothing on a 1/255 error and hiding a sign-flipped blend;
//   - "every pixel" is really every pixel. Both assertions walk all 1024x1024 of them and report how
//     many disagree plus the first few coordinates, so a single wrong byte in one leaf edge is a red
//     with a location, not a hash that merely differs.
//
// What this case deliberately does NOT prove: that AGC accepted this icon (that is an upload nobody in
// this repository can do - PRD §2 不在范围内 1), and that the layered icon draws correctly on a device
// (DoD items 7 and 8, four screenshots in the evidence file). A Node case can only prove the bytes the
// store listing is built from. It also runs no build and no `hdc` (qa/gaps.md G6, G1), so the
// artefact it reads is the committed one.
//
// Why the paths are resolved from this file rather than from the working directory: `qa/run-all.ps1`
// starts every suite as its own child process and sets no working directory of its own, and a case that
// only passes when it happens to be launched from the repository root is a case that never runs
// anywhere else. Resolving three levels up from `qa/store-ready/T-02/` also means the same file, copied
// unmodified into a throwaway tree, measures that tree - which is how the red evidence for this case was
// produced.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { deflateSync, inflateSync } from 'node:zlib';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, '..', '..', '..');

const mediaDir = join(repoRoot, 'AppScope', 'resources', 'base', 'media');
const foregroundPath = join(mediaDir, 'foreground.png');
const backgroundPath = join(mediaDir, 'background.png');
const marketIconPath = join(repoRoot, 'docs', 'store', 'icon-1024.png');

/** The canvas both layers and the store copy are painted on (DoD items 3 and 5). */
const CANVAS = 1024;

/**
 * AGC's upload limit for the store icon: 3 MB. Read as 3 MiB here - the more generous of the two
 * readings of "3MB", so the bound can only fail on a file that is too large under either reading. The
 * committed file is 64882 bytes, so the choice does not matter today; it is written down so that the
 * next reader does not have to guess which one this case meant.
 */
const MARKET_ICON_MAX_BYTES = 3 * 1024 * 1024;

// ---------------------------------------------------------------------------
// a PNG reader, written here from the format
// ---------------------------------------------------------------------------

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

/** Channels per pixel for the three colour types this pipeline is allowed to meet. */
const CHANNELS = { 2: 3, 3: 1, 6: 4 };

const CRC_TABLE = (() => {
    const table = new Int32Array(256);
    for (let n = 0; n < 256; n += 1) {
        let c = n;
        for (let k = 0; k < 8; k += 1) {
            c = (c & 1) === 1 ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
        }
        table[n] = c;
    }
    return table;
})();

function crc32(bytes) {
    let crc = -1;
    for (const byte of bytes) {
        crc = CRC_TABLE[(crc ^ byte) & 0xff] ^ (crc >>> 8);
    }
    return (crc ^ -1) >>> 0;
}

function paeth(left, up, upLeft) {
    const estimate = left + up - upLeft;
    const toLeft = Math.abs(estimate - left);
    const toUp = Math.abs(estimate - up);
    const toUpLeft = Math.abs(estimate - upLeft);
    if (toLeft <= toUp && toLeft <= toUpLeft) return left;
    if (toUp <= toUpLeft) return up;
    return upLeft;
}

/**
 * Decode a PNG into `{width, height, colorType, rgba}`.
 *
 * The subset is the one this repository can meet - 8-bit, non-interlaced, colour types 2 (RGB), 3
 * (palette) and 6 (RGBA) - and every other shape is refused with the fields it read, because a reader
 * that silently mis-handles a shape produces a picture with the right size and the wrong colour, which
 * is worse than a red. All five scanline filters are implemented: the committed files were written by
 * a real encoder and its rows use whichever filter was cheapest per row, so a reader that only knows
 * "None" decodes the first row and garbage after it.
 *
 * Chunk CRCs are verified. It costs nothing here and it separates "the file is corrupt" from "the file
 * says something we did not expect" - two failures with two different repairs.
 */
function readPng(bytes, label) {
    const fail = (why) => {
        throw new Error(label + ': ' + why);
    };

    if (!Buffer.isBuffer(bytes) || bytes.length < PNG_SIGNATURE.length) {
        fail('is not a PNG at all (it is ' + (bytes?.length ?? 0) + ' bytes long)');
    }
    if (!bytes.subarray(0, PNG_SIGNATURE.length).equals(PNG_SIGNATURE)) {
        fail('does not start with the PNG signature (first bytes are '
            + [...bytes.subarray(0, 8)].map((b) => b.toString(16).padStart(2, '0')).join(' ') + ')');
    }

    let offset = PNG_SIGNATURE.length;
    let header = null;
    let palette = null;
    let transparency = null;
    const dataChunks = [];
    let sawEnd = false;

    while (offset < bytes.length && !sawEnd) {
        if (offset + 12 > bytes.length) {
            fail('ends in the middle of a chunk header at byte ' + offset);
        }
        const length = bytes.readUInt32BE(offset);
        const type = bytes.toString('latin1', offset + 4, offset + 8);
        const bodyStart = offset + 8;
        const bodyEnd = bodyStart + length;
        if (bodyEnd + 4 > bytes.length) {
            fail('chunk ' + type + ' at byte ' + offset + ' declares ' + length + ' bytes but the file '
                + 'ends at ' + bytes.length);
        }
        const body = bytes.subarray(bodyStart, bodyEnd);
        const declared = bytes.readUInt32BE(bodyEnd);
        const computed = crc32(bytes.subarray(offset + 4, bodyEnd));
        if (declared !== computed) {
            fail('chunk ' + type + ' at byte ' + offset + ' has CRC ' + declared
                + ' but its bytes hash to ' + computed + ' - the file is corrupt');
        }

        if (header === null && type !== 'IHDR') {
            fail('the first chunk is ' + type + ', not IHDR');
        }
        if (type === 'IHDR') {
            if (header !== null) fail('has more than one IHDR');
            if (length !== 13) fail('IHDR is ' + length + ' bytes, the format says 13');
            header = {
                width: body.readUInt32BE(0),
                height: body.readUInt32BE(4),
                bitDepth: body[8],
                colorType: body[9],
                compression: body[10],
                filter: body[11],
                interlace: body[12],
            };
        } else if (type === 'PLTE') {
            palette = body;
        } else if (type === 'tRNS') {
            transparency = body;
        } else if (type === 'IDAT') {
            dataChunks.push(body);
        } else if (type === 'IEND') {
            sawEnd = true;
        }
        offset = bodyEnd + 4;
    }

    if (header === null) fail('has no IHDR chunk');
    if (dataChunks.length === 0) fail('has no IDAT chunk, so it carries no pixels');

    const shape = 'width ' + header.width + ', height ' + header.height + ', bitDepth '
        + header.bitDepth + ', colorType ' + header.colorType + ', interlace ' + header.interlace;
    if (header.bitDepth !== 8) {
        fail('is not 8-bit (' + shape + '): 16-bit samples read as 8-bit bytes give the right shape and '
            + 'the wrong colour, so this reader refuses rather than guesses');
    }
    if (header.interlace !== 0) {
        fail('is interlaced (' + shape + '): Adam7 spreads one picture over seven passes');
    }
    if (CHANNELS[header.colorType] === undefined) {
        fail('has colour type ' + header.colorType + ' (' + shape + '), which this pipeline does not '
            + 'produce or expect (the accepted set is 2, 3 and 6)');
    }
    if (header.colorType === 3 && (palette === null || palette.length === 0)) {
        fail('is a palette image with no PLTE chunk');
    }

    const { width, height, colorType } = header;
    const channels = CHANNELS[colorType];
    const bytesPerPixel = channels;
    const stride = width * bytesPerPixel;

    // Every IDAT is concatenated before the stream is inflated: a deflate stream may be cut anywhere,
    // and inflating the chunks one at a time decodes only the first slice of the picture.
    const raw = inflateSync(Buffer.concat(dataChunks));
    if (raw.length !== (stride + 1) * height) {
        fail('inflates to ' + raw.length + ' bytes, but ' + width + 'x' + height + ' at '
            + bytesPerPixel + ' bytes per pixel needs ' + ((stride + 1) * height) + ' (one filter byte '
            + 'per scanline)');
    }

    const pixels = Buffer.alloc(stride * height);
    for (let y = 0; y < height; y += 1) {
        const filter = raw[y * (stride + 1)];
        const source = y * (stride + 1) + 1;
        const target = y * stride;
        for (let x = 0; x < stride; x += 1) {
            const left = x >= bytesPerPixel ? pixels[target + x - bytesPerPixel] : 0;
            const up = y > 0 ? pixels[target - stride + x] : 0;
            const upLeft = y > 0 && x >= bytesPerPixel ? pixels[target - stride + x - bytesPerPixel] : 0;
            const value = raw[source + x];
            let restored;
            switch (filter) {
                case 0: restored = value; break;
                case 1: restored = value + left; break;
                case 2: restored = value + up; break;
                case 3: restored = value + ((left + up) >> 1); break;
                case 4: restored = value + paeth(left, up, upLeft); break;
                default: fail('scanline ' + y + ' uses filter type ' + filter + ', which does not exist');
            }
            pixels[target + x] = restored & 0xff;
        }
    }

    const rgba = Buffer.alloc(width * height * 4);
    if (colorType === 6) {
        pixels.copy(rgba);
    } else if (colorType === 2) {
        for (let i = 0; i < width * height; i += 1) {
            rgba[i * 4] = pixels[i * 3];
            rgba[i * 4 + 1] = pixels[i * 3 + 1];
            rgba[i * 4 + 2] = pixels[i * 3 + 2];
            rgba[i * 4 + 3] = 0xff;
        }
    } else {
        const entries = palette.length / 3;
        for (let i = 0; i < width * height; i += 1) {
            const index = pixels[i];
            if (index >= entries) {
                fail('pixel ' + i + ' uses palette index ' + index + ' but PLTE holds only '
                    + entries + ' entries');
            }
            rgba[i * 4] = palette[index * 3];
            rgba[i * 4 + 1] = palette[index * 3 + 1];
            rgba[i * 4 + 2] = palette[index * 3 + 2];
            // tRNS gives alpha to the first N entries and says nothing about the rest, which are opaque.
            // It says nothing about the RGB of a transparent entry either: that colour is kept, because
            // "cleaning it up" here would hide whether the compositor premultiplies (DoD item 1).
            rgba[i * 4 + 3] = transparency !== null && index < transparency.length
                ? transparency[index]
                : 0xff;
        }
    }

    return { width, height, colorType, bitDepth: 8, interlace: 0, rgba };
}

// ---------------------------------------------------------------------------
// fixtures: PNG files this case writes, so the reader above is checked before it is trusted
// ---------------------------------------------------------------------------

function pngChunk(type, data) {
    const length = Buffer.alloc(4);
    length.writeUInt32BE(data.length, 0);
    const body = Buffer.concat([Buffer.from(type, 'latin1'), data]);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(body), 0);
    return Buffer.concat([length, body, crc]);
}

/** The PNG filter, forwards: `rows` are raw scanline bytes and this returns the bytes a file carries. */
function filterRow(filter, row, previous, bytesPerPixel) {
    const out = Buffer.alloc(row.length);
    for (let x = 0; x < row.length; x += 1) {
        const left = x >= bytesPerPixel ? row[x - bytesPerPixel] : 0;
        const up = previous === null ? 0 : previous[x];
        const upLeft = previous === null || x < bytesPerPixel ? 0 : previous[x - bytesPerPixel];
        let predictor = 0;
        if (filter === 1) predictor = left;
        else if (filter === 2) predictor = up;
        else if (filter === 3) predictor = (left + up) >> 1;
        else if (filter === 4) predictor = paeth(left, up, upLeft);
        out[x] = (row[x] - predictor + 256) & 0xff;
    }
    return out;
}

/**
 * A PNG file from raw scanlines.
 *
 * `rows` are the pixels as the colour type implies, with no filter byte; `filters` picks a scanline
 * filter per row (this case's fixture uses all five, so every branch of the reader's unfilter is
 * exercised against bytes written out by hand). `palette` is a list of `[r, g, b]` triples and
 * `transparency` the `tRNS` bytes. Two IDATs, cut on an odd boundary, because "concatenate first" only
 * has teeth with more than one.
 */
function pngFixture({
    width, height, colorType, rows, filters, palette, transparency, bitDepth = 8, interlace = 0,
}) {
    const channels = CHANNELS[colorType];
    const bytesPerPixel = Math.max(1, Math.ceil((channels * bitDepth) / 8));
    const chunks = [PNG_SIGNATURE];

    const ihdr = Buffer.alloc(13);
    ihdr.writeUInt32BE(width, 0);
    ihdr.writeUInt32BE(height, 4);
    ihdr[8] = bitDepth;
    ihdr[9] = colorType;
    ihdr[10] = 0;
    ihdr[11] = 0;
    ihdr[12] = interlace;
    chunks.push(pngChunk('IHDR', ihdr));

    if (palette !== undefined) chunks.push(pngChunk('PLTE', Buffer.from(palette.flat())));
    if (transparency !== undefined) chunks.push(pngChunk('tRNS', Buffer.from(transparency)));

    const scanlines = [];
    let previous = null;
    for (let y = 0; y < height; y += 1) {
        const row = Buffer.from(rows[y]);
        const filter = filters?.[y] ?? 0;
        scanlines.push(Buffer.from([filter]), filterRow(filter, row, previous, bytesPerPixel));
        previous = row;
    }

    const deflated = deflateSync(Buffer.concat(scanlines));
    const cut = Math.max(1, Math.floor(deflated.length / 2));
    chunks.push(pngChunk('IDAT', deflated.subarray(0, cut)));
    chunks.push(pngChunk('IDAT', deflated.subarray(cut)));
    chunks.push(pngChunk('IEND', Buffer.alloc(0)));
    return Buffer.concat(chunks);
}

/**
 * The five raw scanlines of the RGBA fixture, one per PNG filter type, three pixels each. The values
 * are uneven on purpose: a filter applied with the wrong `bpp`, or an `Up` that reads the wrong row,
 * lands on a different byte than the one written here.
 */
const RGBA_FIXTURE_ROWS = [
    [0, 0, 0, 0, 10, 20, 30, 255, 200, 100, 50, 128],
    [5, 5, 5, 255, 15, 25, 35, 255, 205, 105, 55, 128],
    [9, 8, 7, 255, 19, 28, 37, 255, 209, 108, 57, 128],
    [0, 255, 128, 255, 1, 2, 3, 255, 4, 5, 6, 255],
    [255, 255, 255, 255, 128, 128, 128, 255, 0, 0, 0, 0],
];

// ---------------------------------------------------------------------------
// the composite, and the committed files
// ---------------------------------------------------------------------------

/**
 * One image over opaque white: `round((source * alpha + 255 * (255 - alpha)) / 255)` per channel, and
 * alpha 255 everywhere.
 *
 * DoD item 5 names this as `flatten(前景, '#FFFFFF')`. It is recomputed here in integers rather than
 * called, because the question is what the *committed file* holds, not what the function says it does.
 * The rounding is exact, not a tolerance, and that is not pedantry: a halfway value would need
 * `2 * numerator = 255 * (odd)`, an even number equal to an odd one, so no byte of this composite is
 * ever a coin toss and a 1/255 disagreement is a real disagreement.
 */
function compositeOverWhite(image) {
    const { width, height, rgba } = image;
    const out = Buffer.alloc(width * height * 4);
    for (let i = 0; i < width * height; i += 1) {
        const alpha = rgba[i * 4 + 3];
        for (let channel = 0; channel < 3; channel += 1) {
            const numerator = rgba[i * 4 + channel] * alpha + 0xff * (0xff - alpha);
            out[i * 4 + channel] = Math.round(numerator / 0xff);
        }
        out[i * 4 + 3] = 0xff;
    }
    return out;
}

/** Decoded copies, so the two tests that both need `foreground.png` decode it once. */
const DECODED = new Map();

function committed(path, label) {
    const cached = DECODED.get(path);
    if (cached !== undefined) return cached;
    assert.ok(existsSync(path), label + ' is missing (' + path + '). It is produced by '
        + '`node compatibility/build/build-icons.mjs` and committed with T-02; without it the store '
        + 'listing has no icon and the layered launcher icon has no background');
    const bytes = readFileSync(path);
    const entry = { bytes, image: readPng(bytes, label) };
    DECODED.set(path, entry);
    return entry;
}

/** One pixel as a 4-tuple of numbers - the shape every message below prints. */
function tupleAt(width, rgba, x, y) {
    const at = (y * width + x) * 4;
    return [rgba[at], rgba[at + 1], rgba[at + 2], rgba[at + 3]];
}

// ---------------------------------------------------------------------------
// 1. the reader this case trusts, checked against bytes this case wrote
// ---------------------------------------------------------------------------

test('T-02 DoD 5: this case\'s own PNG reader decodes all five filters and a palette image with tRNS', () => {
    // Five scanlines, one per filter type 0..4, three RGBA pixels each. If the reader's unfilter is
    // wrong for any filter, the row after it is wrong too, so the comparison below names the row.
    const rgba = readPng(pngFixture({
        width: 3,
        height: RGBA_FIXTURE_ROWS.length,
        colorType: 6,
        rows: RGBA_FIXTURE_ROWS,
        filters: [0, 1, 2, 3, 4],
    }), 'the five-filter RGBA fixture');

    assert.equal(rgba.width, 3, 'fixture width');
    assert.equal(rgba.height, 5, 'fixture height');
    for (let y = 0; y < RGBA_FIXTURE_ROWS.length; y += 1) {
        assert.deepEqual([...rgba.rgba.subarray(y * 12, (y + 1) * 12)], RGBA_FIXTURE_ROWS[y],
            'the reader must recover scanline ' + y + ' exactly; it wrote it with filter type '
            + y + '. A mismatch here means the decoded committed files below cannot be trusted either');
    }

    // The palette shape, which upstream's source really is: indices, a PLTE, and a tRNS that covers
    // the first two entries only. Index 3 is past the end of tRNS and must therefore be opaque, and the
    // RGB behind the transparent index 0 must survive decoding - tRNS carries alpha, not colour.
    const palette = readPng(pngFixture({
        width: 4,
        height: 2,
        colorType: 3,
        rows: [[0, 1, 2, 3], [3, 2, 1, 0]],
        filters: [0, 2],
        palette: [[255, 0, 255], [10, 20, 30], [40, 50, 60], [70, 80, 90]],
        transparency: [0, 128],
    }), 'the palette fixture');

    assert.deepEqual(tupleAt(palette.width, palette.rgba, 0, 0), [255, 0, 255, 0],
        'palette index 0 is [255,0,255] with alpha 0 from tRNS - the RGB is kept');
    assert.deepEqual(tupleAt(palette.width, palette.rgba, 1, 0), [10, 20, 30, 128],
        'palette index 1 carries alpha 128');
    assert.deepEqual(tupleAt(palette.width, palette.rgba, 2, 0), [40, 50, 60, 255],
        'palette index 2 is past the 2-byte tRNS, so it is opaque');
    // The second scanline was written with filter type Up, which decodes against the row above it; if
    // that branch is wrong this pixel is not the index the file holds.
    assert.deepEqual(tupleAt(palette.width, palette.rgba, 0, 1), [70, 80, 90, 255],
        'index 3 on the filter-Up scanline is [70,80,90] and past the 2-byte tRNS, so it is opaque');
    assert.deepEqual(tupleAt(palette.width, palette.rgba, 3, 1), [255, 0, 255, 0],
        'index 0 on the filter-Up scanline is the transparent entry, colour and all');

    // And the two shapes it must refuse, so that "decoded without complaint" means something. A reader
    // that accepted either of these would be reading a picture it does not understand.
    assert.throws(() => readPng(pngFixture({
        width: 2, height: 1, colorType: 6, bitDepth: 16, rows: [[0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 1, 1, 1, 1]],
    }), 'the 16-bit fixture'), /bitDepth 16/,
    'the reader must refuse a 16-bit PNG and say which field it read');

    assert.throws(() => readPng(pngFixture({
        width: 2, height: 1, colorType: 6, interlace: 1, rows: [[1, 2, 3, 4, 5, 6, 7, 8]],
    }), 'the interlaced fixture'), /interlace 1/,
    'the reader must refuse an interlaced PNG and say which field it read');
});

// ---------------------------------------------------------------------------
// 2. background.png: every pixel, opaque white
// ---------------------------------------------------------------------------

test('T-02 DoD 5: background.png is 1024x1024 and every one of its 1048576 pixels is opaque #FFFFFF', () => {
    const { image } = committed(backgroundPath,
        'AppScope/resources/base/media/background.png');

    assert.equal(image.width, CANVAS, 'background.png must be ' + CANVAS + ' wide, it is ' + image.width);
    assert.equal(image.height, CANVAS, 'background.png must be ' + CANVAS + ' high, it is ' + image.height);

    // Every pixel, not a sample: the layered launcher icon pours this file behind the leaves, and a
    // single tinted or translucent pixel is a spot on the icon on a device whose launcher crops to a
    // different shape than the one somebody looked at.
    const examples = [];
    let wrongPixels = 0;
    for (let y = 0; y < image.height; y += 1) {
        for (let x = 0; x < image.width; x += 1) {
            const [r, g, b, a] = tupleAt(image.width, image.rgba, x, y);
            if (r === 0xff && g === 0xff && b === 0xff && a === 0xff) continue;
            wrongPixels += 1;
            if (examples.length < 5) {
                examples.push('(' + x + ',' + y + ') is [' + [r, g, b, a].join(',') + ']');
            }
        }
    }

    assert.equal(wrongPixels, 0,
        'background.png must be opaque #FFFFFF in every pixel; ' + wrongPixels + ' of '
        + (image.width * image.height) + ' are not. First: ' + examples.join('; ')
        + '. The light start-window colour this file stands for is `#FFFFFF` '
        + '(AppScope/resources/base/element/color.json), so a near-white here is a second, unreviewed '
        + 'white in the icon set');
});

// ---------------------------------------------------------------------------
// 3. the store icon: the upload limit, then every pixel against the composite
// ---------------------------------------------------------------------------

test('T-02 DoD 5: docs/store/icon-1024.png is at most 3 MB and is a real 1024x1024 picture', () => {
    const { bytes, image } = committed(marketIconPath, 'docs/store/icon-1024.png');

    assert.ok(bytes.length <= MARKET_ICON_MAX_BYTES,
        'docs/store/icon-1024.png must be at most 3 MB (AGC refuses a larger upload); it is '
        + bytes.length + ' bytes = ' + (bytes.length / (1024 * 1024)).toFixed(3) + ' MiB');
    assert.equal(image.width, CANVAS, 'the store icon must be ' + CANVAS + ' wide, it is ' + image.width);
    assert.equal(image.height, CANVAS, 'the store icon must be ' + CANVAS + ' high, it is ' + image.height);
    assert.ok(bytes.length > 0, 'the store icon must not be empty');
});

test('T-02 DoD 5: every pixel of docs/store/icon-1024.png is foreground.png over #FFFFFF', () => {
    const foregroundEntry = committed(foregroundPath,
        'AppScope/resources/base/media/foreground.png');
    const marketEntry = committed(marketIconPath, 'docs/store/icon-1024.png');
    const foreground = foregroundEntry.image;
    const market = marketEntry.image;

    assert.equal(foreground.width, CANVAS, 'foreground.png must be ' + CANVAS + ' wide, it is '
        + foreground.width);
    assert.equal(foreground.height, CANVAS, 'foreground.png must be ' + CANVAS + ' high, it is '
        + foreground.height);
    assert.equal(market.width, foreground.width,
        'the store icon and the foreground must be the same width: the store copy is the foreground '
        + 'painted on white, not a resized one (' + market.width + ' vs ' + foreground.width + ')');
    assert.equal(market.height, foreground.height,
        'the store icon and the foreground must be the same height (' + market.height + ' vs '
        + foreground.height + ')');

    const expected = compositeOverWhite(foreground);

    // All 1048576 pixels, all four channels. A hash comparison would also notice a difference but
    // would not say where, and "the sha256 changed" is the kind of red that gets a file rewritten
    // until it goes green again; a coordinate and two 4-tuples is the kind that says what is wrong.
    const examples = [];
    let wrongPixels = 0;
    for (let y = 0; y < market.height; y += 1) {
        for (let x = 0; x < market.width; x += 1) {
            const at = (y * market.width + x) * 4;
            let differs = false;
            for (let channel = 0; channel < 4; channel += 1) {
                if (market.rgba[at + channel] !== expected[at + channel]) differs = true;
            }
            if (!differs) continue;
            wrongPixels += 1;
            if (examples.length < 5) {
                examples.push('(' + x + ',' + y + ') is ['
                    + tupleAt(market.width, market.rgba, x, y).join(',') + '] but the composite is ['
                    + tupleAt(market.width, expected, x, y).join(',') + ']');
            }
        }
    }

    assert.equal(wrongPixels, 0,
        'docs/store/icon-1024.png must be flatten(foreground.png, #FFFFFF) pixel for pixel (DoD item '
        + '5): ' + wrongPixels + ' of ' + (market.width * market.height) + ' pixels differ. First: '
        + examples.join('; ') + '. AGC shows this file on a page of its own, so it cannot be the '
        + 'transparent foreground, and it must not be a second composition of it with a different '
        + 'blend, a different white or a stale foreground');
});
