// T-02 DoD 1 — the palette decoder's four rules, and the colour that must not bleed out of a
// transparent index, on PNG fixtures this case builds itself from a hand-written pixel table.
//
// Traceability: task T-02, DoD item 1 (docs home `docs/tasks/tasks.md` v17), the case the M2 plan
// numbers `M2-06`, file `qa/store-ready/T-02/case-02-palette-transparent-index.test.mjs`.
//
// Why the fixtures are made here rather than read from the repository:
//
//   - upstream's `1024x1024.png` - the palette PNG item 1 names, with its 256 entries, `tRNS(184)`
//     and four IDAT chunks - lives under `Trilium-0.107.0/`, which `.gitignore` keeps out of the
//     repository. A case that decodes only that file is silently absent on a clean checkout, and a
//     check that disappears with a source tree is not a check;
//   - a fixture produced by `encodePng` - the encoder under test - proves only that the two halves
//     agree with each other, which is exactly the shape of bug this item is about: the encoder only
//     ever writes filter type 0, so a decoder with the wrong `bpp` still round-trips it perfectly;
//   - a pixel table written out by hand is an oracle neither implementation can bend. So this file
//     writes the bytes (its own CRC table, chunk writer and row filter), states the expected RGBA as
//     literals, and then requires three things to agree with those literals: this file's own reader,
//     `decodePng` from `compatibility/build/build-icons.mjs`, and - for the composition half -
//     `flatten` over two different background colours.
//
// What is asserted:
//
//   rule 1 - `PLTE` holds `len / 3` entries and a pixel byte is an index into them;
//   rule 2 - `tRNS` of length N gives alpha to the first N entries and 255 to every entry after it;
//   rule 3 - the row filter's `bpp` is 1 on a palette image: it walks the index stream, not RGB
//            triples. The fixture therefore runs every filtering mode that consults a left neighbour
//            (Sub, Average, Paeth), and the case also shows that the same bytes read with a distance
//            of 3 do NOT give the hand-written table - so the fixture can tell the two rules apart;
//   rule 4 - every `IDAT` is concatenated before inflating. The fixture is written as three chunks
//            and each chunk on its own is shown to be short, so a decoder that inflates only the
//            first one cannot pass;
//   plus   - one palette entry is transparent by `tRNS` AND carries magenta `[255,0,255]`: the
//            decoded alpha there is 0, and `flatten` with any background puts THAT background there,
//            never the magenta. Two different backgrounds are used, so "the background shows" and
//            "a fixed colour shows" cannot be confused;
//   plus   - `encodePng` round-trips this fixture's RGBA unchanged, including the RGB stored behind
//            alpha 0: an encoder that premultiplied would lose it, and the icon set's audit trail is
//            the sha256 of exactly these bytes.
//
// What this case deliberately does not prove: `deriveForeground`'s premultiplied resampling and the
// 768-px geometry (the engineer's `case-01`, and the plan's `M2-07`), the refusal set for 16-bit,
// interlaced and colour types 0/4 (`M2-10`), and the four device screenshots (DoD items 7 and 8,
// which are evidence files). It reads no committed PNG and no file under `Trilium-0.107.0/`, so it
// runs identically on a clean checkout.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { deflateSync, inflateSync } from 'node:zlib';

import * as icons from '../../../compatibility/build/build-icons.mjs';

// ---------------------------------------------------------------------------
// this case's own PNG writer: signature, chunks, CRC, row filters
// ---------------------------------------------------------------------------

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

/** Bytes per pixel by colour type, which is also the `bpp` distance the row filters use. */
const CHANNELS = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 };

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

function pngChunk(type, data) {
    const length = Buffer.alloc(4);
    length.writeUInt32BE(data.length, 0);
    const body = Buffer.concat([Buffer.from(type, 'latin1'), data]);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(body), 0);
    return Buffer.concat([length, body, crc]);
}

/** Paeth's predictor, PNG specification 9.4 - needed when the fixture asks for filter type 4. */
function paeth(a, b, c) {
    const estimate = a + b - c;
    const toLeft = Math.abs(estimate - a);
    const toUp = Math.abs(estimate - b);
    const toUpLeft = Math.abs(estimate - c);
    if (toLeft <= toUp && toLeft <= toUpLeft) return a;
    return toUp <= toUpLeft ? b : c;
}

/**
 * Applies one PNG row filter, forward direction.
 *
 * `distance` is the left-neighbour distance: 1 for a palette image (the index stream), 3 or 4 for
 * RGB/RGBA. Getting it wrong is the bug rule 3 is about, and `readPng` below is what shows the
 * difference on this very fixture.
 */
function filterRow(type, row, previous, distance) {
    const out = Buffer.alloc(row.length);
    for (let i = 0; i < row.length; i += 1) {
        const left = i >= distance ? row[i - distance] : 0;
        const up = previous === null ? 0 : previous[i];
        const upLeft = previous !== null && i >= distance ? previous[i - distance] : 0;
        let predictor;
        if (type === 0) predictor = 0;
        else if (type === 1) predictor = left;
        else if (type === 2) predictor = up;
        else if (type === 3) predictor = (left + up) >> 1;
        else if (type === 4) predictor = paeth(left, up, upLeft);
        else throw new Error('fixture writer: unknown row filter ' + type);
        out[i] = (row[i] - predictor) & 0xff;
    }
    return out;
}

/**
 * Builds a PNG from a pixel grid.
 *
 * `rows` holds the raw samples per scanline - palette indices when `colorType` is 3 - without a
 * filter byte. `filters[y]` is that row's filter type. `idatParts` splits the deflate stream across
 * several `IDAT` chunks, which is how the real upstream file is written and what rule 4 is about.
 */
function buildPng({ width, height, colorType, rows, filters, palette, transparency, idatParts = 1 }) {
    assert.equal(rows.length, height, 'fixture: ' + rows.length + ' rows for a height of ' + height);
    assert.equal(filters.length, height, 'fixture: a filter type per row');

    const channels = CHANNELS[colorType];
    assert.ok(channels !== undefined, 'fixture: colour type ' + colorType + ' has no channel count');
    const stride = width * channels;

    const raw = [];
    for (let y = 0; y < height; y += 1) {
        const row = Buffer.from(rows[y]);
        assert.equal(row.length, stride,
            'fixture: row ' + y + ' holds ' + row.length + ' bytes, expected ' + stride);
        raw.push(Buffer.from([filters[y]]));
        raw.push(filterRow(filters[y], row, y === 0 ? null : Buffer.from(rows[y - 1]), channels));
    }

    const deflated = deflateSync(Buffer.concat(raw), { level: 9 });
    const size = Math.max(1, Math.floor(deflated.length / idatParts));
    const pieces = [];
    for (let at = 0; at < deflated.length; at += size) {
        pieces.push(deflated.subarray(at, Math.min(at + size, deflated.length)));
    }

    const ihdr = Buffer.alloc(13);
    ihdr.writeUInt32BE(width, 0);
    ihdr.writeUInt32BE(height, 4);
    ihdr[8] = 8;
    ihdr[9] = colorType;
    ihdr[10] = 0;
    ihdr[11] = 0;
    ihdr[12] = 0;

    const chunks = [PNG_SIGNATURE, pngChunk('IHDR', ihdr)];
    if (palette !== undefined) chunks.push(pngChunk('PLTE', Buffer.from(palette.flat())));
    if (transparency !== undefined) chunks.push(pngChunk('tRNS', Buffer.from(transparency)));
    for (const piece of pieces) chunks.push(pngChunk('IDAT', piece));
    chunks.push(pngChunk('IEND', Buffer.alloc(0)));
    return Buffer.concat(chunks);
}

/**
 * This case's own PNG reader - the second opinion the fixtures are checked against.
 *
 * It exists so that "the bytes on disk really do encode the pixel table written below" is answered by
 * code that shares no line with the module under test. It also reports the chunk layout, which is how
 * the fixture is shown to have the shape the four rules need.
 *
 * `leftDistance` overrides only the filter's left-neighbour distance, not the stride. That is the one
 * knob rule 3 needs: the same bytes, read with distance 3 instead of 1, must NOT give the expected
 * table, or the fixture could not tell the two apart.
 */
function readPng(bytes, { leftDistance } = {}) {
    if (!Buffer.isBuffer(bytes) || bytes.length < PNG_SIGNATURE.length) {
        throw new Error('not a PNG: ' + (Buffer.isBuffer(bytes) ? bytes.length + ' bytes' : typeof bytes));
    }
    for (let i = 0; i < PNG_SIGNATURE.length; i += 1) {
        if (bytes[i] !== PNG_SIGNATURE[i]) {
            throw new Error('not a PNG: signature byte ' + i + ' is ' + bytes[i]);
        }
    }

    let offset = 8;
    let header = null;
    let palette = null;
    let transparency = null;
    const idat = [];
    while (offset + 12 <= bytes.length) {
        const length = bytes.readUInt32BE(offset);
        const type = bytes.toString('latin1', offset + 4, offset + 8);
        const start = offset + 8;
        const data = Buffer.from(bytes.subarray(start, start + length));
        const recorded = bytes.readUInt32BE(start + length);
        const actual = crc32(bytes.subarray(offset + 4, start + length));
        if (recorded !== actual) {
            throw new Error('the ' + type + ' chunk has CRC ' + recorded.toString(16)
                + ' but its bytes hash to ' + actual.toString(16));
        }
        if (type === 'IHDR') {
            header = {
                width: data.readUInt32BE(0),
                height: data.readUInt32BE(4),
                bitDepth: data[8],
                colorType: data[9],
                interlace: data[12],
            };
        } else if (type === 'PLTE') {
            palette = data;
        } else if (type === 'tRNS') {
            transparency = data;
        } else if (type === 'IDAT') {
            idat.push(data);
        } else if (type === 'IEND') {
            break;
        }
        offset += 12 + length;
    }

    if (header === null) throw new Error('the file has no IHDR');
    if (idat.length === 0) throw new Error('the file has no IDAT');

    const channels = CHANNELS[header.colorType];
    const stride = header.width * channels;
    const expected = (stride + 1) * header.height;
    const inflated = inflateSync(Buffer.concat(idat));
    if (inflated.length !== expected) {
        throw new Error('the image data is ' + inflated.length + ' bytes after inflating, expected '
            + expected);
    }

    const distance = leftDistance === undefined ? channels : leftDistance;
    const filterTypes = [];
    const pixels = Buffer.alloc(stride * header.height);
    for (let y = 0; y < header.height; y += 1) {
        const filter = inflated[y * (stride + 1)];
        filterTypes.push(filter);
        const from = y * (stride + 1) + 1;
        const to = y * stride;
        const up = to - stride;
        for (let i = 0; i < stride; i += 1) {
            const left = i >= distance ? pixels[to + i - distance] : 0;
            const above = y > 0 ? pixels[up + i] : 0;
            const upLeft = y > 0 && i >= distance ? pixels[up + i - distance] : 0;
            const sample = inflated[from + i];
            let value;
            if (filter === 0) value = sample;
            else if (filter === 1) value = sample + left;
            else if (filter === 2) value = sample + above;
            else if (filter === 3) value = sample + ((left + above) >> 1);
            else if (filter === 4) value = sample + paeth(left, above, upLeft);
            else throw new Error('row ' + y + ' declares filter ' + filter);
            pixels[to + i] = value & 0xff;
        }
    }

    const count = header.width * header.height;
    const rgba = Buffer.alloc(count * 4);
    if (header.colorType === 6) {
        pixels.copy(rgba);
    } else if (header.colorType === 2) {
        for (let i = 0; i < count; i += 1) {
            rgba[i * 4] = pixels[i * 3];
            rgba[i * 4 + 1] = pixels[i * 3 + 1];
            rgba[i * 4 + 2] = pixels[i * 3 + 2];
            rgba[i * 4 + 3] = 255;
        }
    } else {
        const entries = palette === null ? 0 : palette.length / 3;
        for (let i = 0; i < count; i += 1) {
            const index = pixels[i];
            if (index >= entries) {
                throw new Error('pixel ' + i + ' is index ' + index + ' and PLTE holds only ' + entries
                    + ' entries');
            }
            rgba[i * 4] = palette[index * 3];
            rgba[i * 4 + 1] = palette[index * 3 + 1];
            rgba[i * 4 + 2] = palette[index * 3 + 2];
            rgba[i * 4 + 3] = transparency !== null && index < transparency.length
                ? transparency[index]
                : 255;
        }
    }

    return { header, rgba, filterTypes, palette, transparency, idat };
}

// ---------------------------------------------------------------------------
// the fixtures, and the pixel table that is their oracle
// ---------------------------------------------------------------------------

/**
 * The four palette entries. Entry 0 is the one rule 2 and the no-bleed sentence are about: `tRNS`
 * gives it alpha 0, and its RGB is magenta - a colour that must never reach a composed picture.
 */
const PALETTE = [
    [255, 0, 255],
    [0, 0, 0],
    [10, 20, 30],
    [200, 100, 50],
];

/** `tRNS` of length 2: entries 0 and 1 take these alphas, entries 2 and 3 are 255. */
const TRANSPARENCY = [0, 128];

/** Four scanlines of palette indices, four pixels wide. */
const INDEX_GRID = [
    [0, 0, 1, 2],
    [1, 2, 3, 0],
    [2, 3, 0, 1],
    [3, 0, 1, 2],
];

/**
 * The same picture as RGBA, written out by hand from `PALETTE`, `TRANSPARENCY` and `INDEX_GRID`:
 *
 *   index 0 -> [255, 0, 255, 0]     (`tRNS[0]` is 0)
 *   index 1 -> [0, 0, 0, 128]       (`tRNS[1]` is 128)
 *   index 2 -> [10, 20, 30, 255]    (past the end of `tRNS`, so opaque)
 *   index 3 -> [200, 100, 50, 255]  (past the end of `tRNS` too)
 *
 * Read row by row, left to right. This table is the oracle: no decoder in this process produced it.
 */
const PALETTE_EXPECTED = [
    [255, 0, 255, 0], [255, 0, 255, 0], [0, 0, 0, 128], [10, 20, 30, 255],
    [0, 0, 0, 128], [10, 20, 30, 255], [200, 100, 50, 255], [255, 0, 255, 0],
    [10, 20, 30, 255], [200, 100, 50, 255], [255, 0, 255, 0], [0, 0, 0, 128],
    [200, 100, 50, 255], [255, 0, 255, 0], [0, 0, 0, 128], [10, 20, 30, 255],
];

/**
 * Every filter mode that consults a left neighbour: Sub (1), Average (3) and Paeth (4). Filter 2 (Up)
 * is in the second row only because a row scanner has to handle all five. Rule 3 can only be
 * exercised at all when a row is filtered, which is why the fixture is not all filter type 0.
 */
const PALETTE_FILTERS = [1, 2, 3, 4];

const PALETTE_FIXTURE = {
    width: 4,
    height: 4,
    colorType: 3,
    rows: INDEX_GRID,
    filters: PALETTE_FILTERS,
    palette: PALETTE,
    transparency: TRANSPARENCY,
    idatParts: 3,
};

/**
 * A 2x2 RGBA image used to check this case's reader before it is trusted on anything else: a 4-byte
 * pixel is where a wrong stride or a wrong filter distance shows up immediately.
 */
const SELF_CHECK_FIXTURE = {
    width: 2,
    height: 2,
    colorType: 6,
    rows: [
        [255, 0, 0, 255, 0, 255, 0, 128],
        [0, 0, 255, 0, 17, 34, 51, 7],
    ],
    filters: [0, 2],
};

const SELF_CHECK_EXPECTED = [
    [255, 0, 0, 255], [0, 255, 0, 128],
    [0, 0, 255, 0], [17, 34, 51, 7],
];

/** Three palette entries - nine bytes of `PLTE`, not 256 entries - addressed by index 0..2. */
const SHORT_PALETTE = [[1, 2, 3], [4, 5, 6], [7, 8, 9]];

let workDir;
let fixturePaths;

before(() => {
    workDir = mkdtempSync(join(tmpdir(), 'crew-M2-06-palette-'));
    const write = (name, bytes) => {
        const path = join(workDir, name);
        writeFileSync(path, bytes);
        return path;
    };
    fixturePaths = {
        selfCheck: write('self-check-2x2.png', buildPng(SELF_CHECK_FIXTURE)),
        palette: write('palette-4x4.png', buildPng(PALETTE_FIXTURE)),
        shortPalette: write('palette-3-entries.png', buildPng({
            width: 3, height: 1, colorType: 3, rows: [[0, 1, 2]], filters: [0], palette: SHORT_PALETTE,
        })),
        pastEnd: write('palette-index-past-end.png', buildPng({
            width: 2, height: 1, colorType: 3, rows: [[2, 3]], filters: [1], palette: SHORT_PALETTE,
        })),
    };
});

after(() => {
    if (workDir !== undefined) {
        rmSync(workDir, { recursive: true, force: true });
    }
});

/**
 * Compares an image against a pixel table, one pixel at a time so the failure message names the
 * pixel instead of a 64-number diff.
 */
function assertPixels(image, expected, label) {
    assert.ok(image !== null && image !== undefined, label + ' decoded to nothing');
    assert.ok(Buffer.isBuffer(image.rgba), label + ' decoded to no `rgba` buffer');
    // `decodePng` returns `{width, height, rgba}`; this case's own reader keeps the two numbers in
    // `header`, because it also reports the chunk layout. Both shapes are accepted here.
    const { width, height } = image.header ?? image;
    const count = width * height;
    assert.equal(image.rgba.length, count * 4,
        label + ' decoded to ' + image.rgba.length + ' bytes, expected 4 per pixel for '
        + width + 'x' + height);
    assert.equal(count, expected.length,
        label + ' is ' + width + 'x' + height + ' = ' + count + ' pixels, the table holds '
        + expected.length);
    for (let i = 0; i < count; i += 1) {
        const at = i * 4;
        const got = [image.rgba[at], image.rgba[at + 1], image.rgba[at + 2], image.rgba[at + 3]];
        assert.deepEqual(got, expected[i],
            label + ': pixel ' + i + ' (x=' + (i % width) + ', y=' + Math.floor(i / width)
            + ') is [' + got.join(',') + '], the hand-written table says [' + expected[i].join(',')
            + ']');
    }
}

function pixelAt(image, x, y) {
    // Same two shapes as `assertPixels`: `decodePng` gives `width`, this case's own reader gives
    // `header.width`.
    const { width } = image.header ?? image;
    const at = (y * width + x) * 4;
    return [image.rgba[at], image.rgba[at + 1], image.rgba[at + 2], image.rgba[at + 3]];
}

/** Position of every pixel whose expected alpha is 0 in `PALETTE_EXPECTED`. */
const TRANSPARENT = PALETTE_EXPECTED
    .map((entry, index) => (entry[3] === 0 ? index : -1))
    .filter((index) => index >= 0);

// ---------------------------------------------------------------------------
// 1. self-check: the reader this case trusts is checked before it is used
// ---------------------------------------------------------------------------

test('T-02 DoD 1: this case\'s own PNG reader is checked on a 2x2 image whose pixels are written out below', () => {
    // R4 of the M2 plan: a QA-written reader can repeat the product's mistake. The mitigation is not
    // "compare the two readers" - it is a pixel table that came from neither of them. So the reader
    // is checked first, on a file whose four pixels are known by construction, with a filter type
    // that forces it to walk the left neighbour at a distance of 4 bytes.
    const bytes = readFileSync(fixturePaths.selfCheck);
    const mine = readPng(bytes);

    assert.equal(mine.header.colorType, 6, 'the self-check fixture is an RGBA image');
    assert.equal(mine.header.bitDepth, 8, 'and 8-bit');
    assert.deepEqual(mine.filterTypes, [0, 2],
        'the self-check fixture must really carry filter types 0 and 2; a reader that only ever met '
        + 'filter 0 would be checked against nothing');
    assertPixels(mine, SELF_CHECK_EXPECTED, 'this case\'s reader on the self-check fixture');

    // And the module under test reads the same bytes the same way, so the two implementations agree
    // on a picture neither of them produced.
    assertPixels(icons.decodePng(bytes), SELF_CHECK_EXPECTED,
        'decodePng on the self-check fixture');
});

// ---------------------------------------------------------------------------
// 2. the fixture has the shape the four rules need
// ---------------------------------------------------------------------------

test('T-02 DoD 1: the palette fixture is 8-bit, 4 entries, tRNS(2), three IDATs, filters 1/2/3/4', () => {
    // Without this test the three below could pass while proving less than they claim: a fixture that
    // silently degraded to one IDAT, or to filter type 0 everywhere, still decodes to the right
    // picture - and rules 3 and 4 would have nothing to bite on.
    const bytes = readFileSync(fixturePaths.palette);
    const mine = readPng(bytes);

    assert.equal(mine.header.width, 4, 'fixture width');
    assert.equal(mine.header.height, 4, 'fixture height');
    assert.equal(mine.header.bitDepth, 8, 'rule 1 needs 8-bit samples so one byte is one index');
    assert.equal(mine.header.colorType, 3, 'fixture colour type 3 = palette');
    assert.equal(mine.header.interlace, 0, 'fixture is non-interlaced (interlaced is not decoded at all)');

    // Rule 1's arithmetic: the entry count is the chunk length divided by three, so a 12-byte chunk
    // is four entries and NOT the 256 the upstream file happens to have.
    assert.equal(mine.palette.length, 12, 'the fixture PLTE chunk holds 12 bytes');
    assert.equal(mine.palette.length / 3, 4, 'and therefore 4 entries');
    assert.deepEqual([...mine.palette.subarray(0, 3)], PALETTE[0],
        'PLTE entry 0 must be the magenta this case is about');

    // Rule 2's shape: a tRNS shorter than the palette, so "the first N entries" and "every entry
    // after them" are different answers.
    assert.deepEqual([...mine.transparency], TRANSPARENCY,
        'the fixture tRNS must be exactly two bytes: [0, 128]');
    assert.ok(mine.transparency.length < mine.palette.length / 3,
        'the fixture tRNS covers fewer entries than PLTE holds, which is the only shape in which '
        + 'rule 2 can be observed');

    // Rule 3's shape.
    assert.deepEqual(mine.filterTypes, PALETTE_FILTERS,
        'every scanline must carry the filter type this fixture asked for; a writer that quietly '
        + 'emitted filter 0 everywhere would leave rule 3 untested');

    // Rule 4's shape: three chunks, and no single one of them is the whole image.
    assert.equal(mine.idat.length, 3,
        'the fixture must carry three IDAT chunks, got ' + mine.idat.length);
    const whole = (4 + 1) * 4;
    for (let i = 0; i < mine.idat.length; i += 1) {
        let length = -1;
        try {
            length = inflateSync(mine.idat[i]).length;
        } catch (error) {
            length = -1;
        }
        assert.ok(length < whole,
            'IDAT chunk ' + i + ' on its own yields ' + (length < 0
                ? 'nothing (a truncated zlib stream)' : length + ' of the ' + whole + ' image bytes')
            + '. That is the point: only the concatenation is the image, so a decoder that inflates '
            + 'the first chunk alone cannot pass');
    }
});

// ---------------------------------------------------------------------------
// 3. the four rules, on the hand-written table
// ---------------------------------------------------------------------------

test('T-02 DoD 1: decodePng expands PLTE, applies tRNS to the first N entries, filters at bpp 1 and joins the IDATs', () => {
    const bytes = readFileSync(fixturePaths.palette);
    const decoded = icons.decodePng(bytes);

    // The whole table at once. It is only reachable if all four rules hold on this file:
    //   rule 1 - a pixel byte is an index into the four entries this 12-byte PLTE declares (read as
    //            an RGB triple it is a different picture altogether);
    //   rule 2 - index 0 and 1 take alpha 0 and 128, index 2 and 3 take 255;
    //   rule 3 - the rows are filtered with Sub, Average and Paeth, so reconstruction has to walk the
    //            index bytes one apart (see the control below);
    //   rule 4 - the three IDAT chunks were joined before inflating (a single chunk is short, as the
    //            test above shows).
    assertPixels(decoded, PALETTE_EXPECTED, 'decodePng on the palette fixture');

    // The same statement rule by rule, so a future failure says which of the four broke.
    assert.equal(pixelAt(decoded, 0, 0)[3], 0,
        'rule 2: index 0 is inside the first 2 entries of tRNS, so its alpha must be 0 (tRNS[0])');
    assert.equal(pixelAt(decoded, 2, 0)[3], 128,
        'rule 2: index 1 must take alpha 128 (tRNS[1]), it is ' + pixelAt(decoded, 2, 0)[3]);
    assert.equal(pixelAt(decoded, 3, 0)[3], 255,
        'rule 2: index 2 is past the end of tRNS, so it is fully opaque, not transparent and not '
        + '"whatever byte happened to follow"; it is ' + pixelAt(decoded, 3, 0)[3]);
    assert.deepEqual(pixelAt(decoded, 1, 1), [10, 20, 30, 255],
        'rule 1: index 2 must resolve to PLTE entry [10,20,30] - the RGB comes from the table, not '
        + 'from the index byte');
    assert.deepEqual(pixelAt(decoded, 2, 1), [200, 100, 50, 255],
        'rule 1: index 3 must resolve to PLTE entry [200,100,50]');
    // Rule 3's own spot check. Row 0 is Sub-filtered, so every pixel after the first is rebuilt from
    // the previous INDEX byte - one byte back, not three. The control after this block is what shows
    // that reading these bytes three apart is not the same picture.
    assert.deepEqual(
        [0, 1, 2, 3].map((x) => pixelAt(decoded, x, 0)),
        PALETTE_EXPECTED.slice(0, 4),
        'row 0 must decode to the first four entries of the table, in order; a row filter that walked '
        + 'a 3-byte stride would not reproduce them');
    assert.deepEqual(pixelAt(decoded, 2, 2), [255, 0, 255, 0],
        'rule 3: row 2 is Average-filtered; pixel (2,2) must be index 0 - the transparent magenta - '
        + 'got [' + pixelAt(decoded, 2, 2).join(',') + ']');
    assert.deepEqual(pixelAt(decoded, 3, 3), [10, 20, 30, 255],
        'rule 4: the last pixel of the picture lives in the tail of the third IDAT chunk, so it is '
        + 'only readable once every chunk was joined before inflating - it is ['
        + pixelAt(decoded, 3, 3).join(',') + ']');

    // Rule 3's control, inside this case rather than in somebody's shell: the same bytes, read with
    // the left-neighbour distance a 3-byte pixel would need, must NOT produce the table above. If
    // this ever stopped differing, the fixture would have lost its power to tell bpp 1 from bpp 3.
    let wrongDistance = null;
    let wrongError = null;
    try {
        wrongDistance = readPng(bytes, { leftDistance: 3 });
    } catch (error) {
        wrongError = error;
    }
    if (wrongError !== null) {
        assert.ok(wrongError instanceof Error,
            'the bpp-3 control failed for a reason that is not an error: ' + String(wrongError));
    } else {
        assert.notDeepEqual([...wrongDistance.rgba], PALETTE_EXPECTED.flat(),
            'reading this fixture with a left-neighbour distance of 3 must give a different picture, '
            + 'or the fixture cannot tell the bpp=1 rule from the bpp=3 mistake');
    }
});

// ---------------------------------------------------------------------------
// 4. rule 1's teeth: the entry count comes from the chunk length
// ---------------------------------------------------------------------------

test('T-02 DoD 1: a palette of three entries is read by its own length, and an index past it is refused', () => {
    // A nine-byte PLTE is three entries. Every index here is inside those three, so this half pins
    // the addressing arithmetic (index * 3 into the declared chunk) rather than a 256-entry layout.
    const short = icons.decodePng(readFileSync(fixturePaths.shortPalette));
    assertPixels(short, [
        [1, 2, 3, 255], [4, 5, 6, 255], [7, 8, 9, 255],
    ], 'decodePng on the three-entry palette');

    // And the entry count is `len / 3`, not "256, always": with three entries, index 3 has no entry
    // to resolve. The alternative - reading bytes that are not in the chunk - is how a corrupt file
    // becomes a wrong-coloured icon instead of a line that names the file.
    assert.throws(() => icons.decodePng(readFileSync(fixturePaths.pastEnd)),
        (error) => {
            const text = String(error?.message ?? error);
            assert.match(text, /palette|PLTE/i,
                'the refusal for an index past the end of PLTE must name the palette; it says '
                + JSON.stringify(text));
            assert.match(text, /\b3\b/,
                'and it must name the index or the entry count it read out of the chunk; it says '
                + JSON.stringify(text));
            return true;
        },
        'a pixel whose index is past the end of PLTE must be refused: the file says "three entries" '
        + 'and the pixel says "index 3", so there is no colour to draw');
});

// ---------------------------------------------------------------------------
// 5. the colour behind a transparent index must not reach the composite
// ---------------------------------------------------------------------------

test('T-02 DoD 1: the magenta behind the transparent index never reaches flatten() with either background', () => {
    const decoded = icons.decodePng(readFileSync(fixturePaths.palette));

    // DoD item 1's last sentence, first half: that area IS transparent after decoding.
    assert.ok(TRANSPARENT.length >= 4,
        'the fixture must have several transparent pixels, it has ' + TRANSPARENT.length);
    for (const index of TRANSPARENT) {
        const [r, g, b, a] = PALETTE_EXPECTED[index];
        assert.deepEqual(pixelAt(decoded, index % 4, Math.floor(index / 4)), [r, g, b, a],
            'pixel ' + index + ' is behind alpha 0 in the file, so the decoded alpha must be 0');
    }

    // Second half, in the form that cannot be satisfied by a coincidence: the SAME foreground is
    // composed over two different backgrounds, so whatever appears at a transparent pixel has to be
    // the background this call was given. Magenta behind alpha 0 could satisfy one background by
    // accident; it cannot satisfy both.
    const backgrounds = [
        { hex: '#FFFFFF', rgb: [255, 255, 255] },
        { hex: '#000000', rgb: [0, 0, 0] },
    ];

    for (const background of backgrounds) {
        const composed = icons.flatten(decoded, background.hex);
        assert.equal(composed.width, decoded.width, 'flatten() keeps the width');
        assert.equal(composed.height, decoded.height, 'flatten() keeps the height');

        for (const index of TRANSPARENT) {
            const got = pixelAt(composed, index % 4, Math.floor(index / 4));
            assert.deepEqual(got, [...background.rgb, 255],
                'flatten(foreground, \'' + background.hex + '\'): the foreground stores magenta '
                + '[255,0,255] behind alpha 0, and the composed pixel ' + index + ' must be the '
                + 'background itself - NOT the magenta and NOT a blend towards it. It is ['
                + got.join(',') + ']');
        }

        // The alpha ladder, with the arithmetic written where a reader can check it. 255 is opaque,
        // so the foreground wins outright; 128 is halfway, so black over white is 127 and black over
        // black is 0.
        for (let index = 0; index < PALETTE_EXPECTED.length; index += 1) {
            const alpha = PALETTE_EXPECTED[index][3];
            const got = pixelAt(composed, index % 4, Math.floor(index / 4));
            assert.equal(got[3], 255, 'flatten() must return an opaque image, pixel ' + index
                + ' has alpha ' + got[3]);
            if (alpha === 255) {
                assert.deepEqual(got, [...PALETTE_EXPECTED[index].slice(0, 3), 255],
                    'pixel ' + index + ' is opaque in the foreground, so the composite is the '
                    + 'foreground colour');
            }
        }
        const halfway = PALETTE_EXPECTED
            .map((entry, index) => (entry[3] === 128 ? index : -1))
            .filter((index) => index >= 0);
        assert.ok(halfway.length >= 3, 'the fixture needs several half-transparent pixels');
        const expectedHalfway = background.hex === '#FFFFFF' ? 127 : 0;
        for (const index of halfway) {
            const got = pixelAt(composed, index % 4, Math.floor(index / 4));
            assert.deepEqual(got.slice(0, 3), [expectedHalfway, expectedHalfway, expectedHalfway],
                'pixel ' + index + ' is black at alpha 128 over \'' + background.hex + '\': each '
                + 'channel is round((0 * 128 + channel * 127) / 255) = ' + expectedHalfway + ', got ['
                + got.slice(0, 3).join(',') + ']');
        }

        // And the whole composed picture, scanned: nothing may look like the magenta that was behind
        // the transparent index. This is the sentence a reviewer reads, not the arithmetic above.
        for (let index = 0; index < PALETTE_EXPECTED.length; index += 1) {
            const [r, g, b] = pixelAt(composed, index % 4, Math.floor(index / 4));
            assert.equal(r > 150 && g < 60 && b > 150, false,
                'the transparent entry\'s magenta [255,0,255] must not survive the composition: '
                + 'pixel ' + index + ' of flatten(foreground, \'' + background.hex + '\') is ['
                + [r, g, b].join(',') + ']');
        }
    }
});

// ---------------------------------------------------------------------------
// 6. the encoder round-trips this fixture's RGBA
// ---------------------------------------------------------------------------

test('T-02 DoD 1: encodePng round-trips the fixture\'s RGBA, including the RGB stored behind alpha 0', () => {
    const decoded = icons.decodePng(readFileSync(fixturePaths.palette));
    const encoded = icons.encodePng({
        width: decoded.width,
        height: decoded.height,
        rgba: decoded.rgba,
    });
    assert.ok(Buffer.isBuffer(encoded), 'encodePng() must return a Buffer of PNG bytes');
    assert.deepEqual([...encoded.subarray(0, 8)], [...PNG_SIGNATURE],
        'encodePng() must write the PNG signature');

    // Read back with THIS case's reader, not with the decoder under test: an encoder and a decoder
    // that share a channel-swap or a premultiplication agree with each other and with nobody else.
    const mine = readPng(encoded);
    assert.equal(mine.header.colorType, 6, 'the encoder writes colour type 6 (RGBA), got '
        + mine.header.colorType);
    assert.equal(mine.header.bitDepth, 8, 'the encoder writes 8-bit samples, got ' + mine.header.bitDepth);
    assert.equal(mine.header.interlace, 0, 'the encoder writes non-interlaced files');
    assertPixels(mine, PALETTE_EXPECTED, 'this case\'s reader on the encoder\'s output');

    // The same file through the module's own decoder, so the pair is shown to agree on a picture
    // that neither of them chose the pixels of.
    assertPixels(icons.decodePng(encoded), PALETTE_EXPECTED,
        'decodePng(encodePng(fixture))');

    // The part a premultiplying encoder would quietly lose: the RGB stored behind alpha 0 is part of
    // this picture, it is what makes the "no bleed" rule worth testing, and the icon set's audit
    // trail is the sha256 of exactly these bytes.
    for (const index of TRANSPARENT) {
        const got = pixelAt(mine, index % 4, Math.floor(index / 4));
        assert.deepEqual(got, PALETTE_EXPECTED[index],
            'pixel ' + index + ' is transparent and its RGB is part of the file: encodePng must write '
            + 'it back unchanged, got [' + got.join(',') + ']');
    }
});
