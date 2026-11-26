// Case T-02 - the icon set: one decoder, one derivation, three files, four wires.
//
// Why this case exists, after CRD 0004. PRD M2 DoD 4 asks that the app stop showing the placeholder
// blue square. ADR 0018 v6 first answered with "foreground = upstream's bytes, start icon = that over
// white", the user looked at the four device screenshots and rejected two things - the leaves were too
// big and off-centre, and the dark start window showed a white square ("像是个图片，感觉怪怪的") - and
// CRD 0004 changed what is computed:
//
//   1. `foreground.png` is a **deterministic derivation** of upstream's palette PNG: alpha bounding box
//      → bilinear scale so the longest side is 75% of the canvas (768 of 1024) → centred on a
//      **transparent** canvas. The audit is no longer "same bytes as upstream" but "recomputable from
//      upstream plus bbox, scale, content size and offsets", so this case checks the geometry from the
//      **pixels** and the arithmetic from the **recorded numbers**, and never trusts one for the other.
//   2. `startIcon.png` is that same padded foreground with nothing behind it - byte for byte the same
//      file as `foreground.png` - so the dark start window draws leaves on `#0D131C`, not a white square.
//   3. `docs/store/icon-1024.png` is `flatten(foreground, '#FFFFFF')`: AGC shows the icon on a page of
//      its own, so the store copy stays opaque.
//
// What is asserted here, and what is deliberately somebody else's:
//
//   - the decoder subset ADR 0018 pins: 8-bit, non-interlaced, colour types 2/3/6, with the four
//     palette rules (PLTE is 3 bytes per entry, tRNS is per-entry alpha for the first N entries only,
//     the row filter's bpp is 1 for a palette image, and every IDAT is concatenated before inflating).
//     The upstream logo really is a palette image (`colorType 3`, 256 entries, `tRNS(184)`, four IDATs),
//     so a decoder that only knows RGB/RGBA fails on the very input the DoD names;
//   - **premultiplied** resampling: a transparent palette entry may carry any RGB (tRNS says nothing
//     about colour), and straight-alpha interpolation drags that colour into the leaf edges. The
//     fixture puts magenta behind alpha 0 and the case asserts no magenta survives with alpha > 0;
//   - the four wires, plus "the rest of the two manifests is word for word what T-03 delivered". Two
//     tasks share `app.json5` and `module.json5`, and the only way "I touched three fields" is
//     checkable is to pin everything else;
//   - `--check` refuses a PNG it cannot decode, prints the four IHDR fields it read, leaves no
//     half-written picture behind, and - the other half - **can go red**.
//
// What this case deliberately does NOT prove: that the launcher, the start window (light and dark) and
// the application-info page really show this picture. Those are device readings (the row's DoD items 7
// and 8, four screenshots, recorded in the evidence file); a Node case can only prove the bytes that
// make them possible. Nor does it run a build or install anything - qa/gaps.md G6 keeps builds,
// installs and `hdc` out of the shared suite, and this checkout has one build tree under one token.
//
// Why the module is imported as a namespace rather than by name: a named import of an export that does
// not exist yet is a link-time error, so the first run would fail on the loader instead of on the
// missing behaviour. Binding the namespace keeps the red where it belongs - in the assertion that
// names the function that has to exist.
//
// The PNG fixtures below are built by this file, with its own CRC and chunk writer, on purpose: a
// fixture produced by the encoder under test proves only that the encoder and decoder agree with each
// other, which is exactly the shape of bug ADR 0018 warns about (a wrong `bpp` "decodes" a picture).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { deflateSync } from 'node:zlib';

import * as icons from '../../../compatibility/build/build-icons.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, '..', '..', '..');

const mediaDir = join(repoRoot, 'AppScope', 'resources', 'base', 'media');
const foregroundPath = join(mediaDir, 'foreground.png');
const backgroundPath = join(mediaDir, 'background.png');
const startIconPath = join(mediaDir, 'startIcon.png');
const layeredImagePath = join(mediaDir, 'layered_image.json');
const marketIconPath = join(repoRoot, 'docs', 'store', 'icon-1024.png');
const appJsonPath = join(repoRoot, 'AppScope', 'app.json5');
const moduleJsonPath = join(repoRoot, 'entry', 'src', 'main', 'module.json5');
const upstreamIconPath = join(repoRoot, 'Trilium-0.107.0', 'Trilium-0.107.0', 'apps', 'desktop',
    'electron-forge', 'app-icon', 'png', '1024x1024.png');

/**
 * Upstream's `1024x1024.png` as it was measured when this task started: 32420 bytes, 8-bit palette,
 * 256 entries, 184 of them carrying alpha, four IDAT chunks. The digest is pinned so "the foreground is
 * derived **from this file**" is checkable on a machine that has no `Trilium-0.107.0/` at all - that
 * tree is git-ignored (`gitignore:3`), so a clean checkout does not have it, and a check that silently
 * disappears with the source tree is not a check.
 */
const UPSTREAM_1024_SHA256 = 'a81352cf65ffb51b41fe4400f40f9c25cbdddbd7bc3aa237cf6b194986e3b3b1';
const UPSTREAM_1024_BYTES = 32420;

/** The row's DoD item 3: the content box's longest side is 75% of the 1024 canvas. */
const CANVAS = 1024;
const CONTENT_SIDE = 768;

const MARKET_ICON_MAX_BYTES = 3 * 1024 * 1024;

// ---------------------------------------------------------------------------
// fixtures: PNG files this case writes itself
// ---------------------------------------------------------------------------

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

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

/**
 * A PNG file from explicit scanline bytes.
 *
 * `rows` is one array of byte values per scanline, already in the pixel layout the colour type and bit
 * depth imply, with NO filter byte: the writer prefixes every row with filter type 0 (None), which is
 * all a fixture needs. `palette` is a list of `[r, g, b]` triples and `transparency` the `tRNS` bytes
 * (per-entry alpha for a palette image).
 */
function pngFixture({ width, height, bitDepth = 8, colorType, interlace = 0, rows, palette, transparency }) {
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

    if (palette !== undefined) {
        chunks.push(pngChunk('PLTE', Buffer.from(palette.flat())));
    }
    if (transparency !== undefined) {
        chunks.push(pngChunk('tRNS', Buffer.from(transparency)));
    }

    const raw = [];
    for (let y = 0; y < height; y += 1) {
        raw.push(0);
        const row = rows[y];
        assert.ok(Array.isArray(row), 'fixture row ' + y + ' is missing');
        raw.push(...row);
    }
    // Two IDAT chunks, split on an odd boundary on purpose: the "concatenate every IDAT before
    // inflating" rule only has teeth when there is more than one, and the real upstream file has four.
    const deflated = deflateSync(Buffer.from(raw));
    const cut = Math.max(1, Math.floor(deflated.length / 2));
    chunks.push(pngChunk('IDAT', deflated.subarray(0, cut)));
    chunks.push(pngChunk('IDAT', deflated.subarray(cut)));
    chunks.push(pngChunk('IEND', Buffer.alloc(0)));
    return Buffer.concat(chunks);
}

/**
 * The fixture the derivation is checked on: an 8x8 canvas, a 4x2 opaque block at (1,1)-(4,2), and one
 * **transparent magenta** index inside that block.
 *
 * The block is asymmetric on purpose (4 wide, 2 high, off-centre), so crop, aspect-preserving scale and
 * the two offsets each get a different number; the magenta pixel is there because CRD 0004 §2 and the
 * row's item 1 both say a transparent index may carry any RGB and that colour must not survive.
 */
const DERIVATION_FIXTURE = {
    width: 8,
    height: 8,
    colorType: 3,
    palette: [[255, 0, 255], [10, 20, 30]],
    transparency: [0],
    rows: [
        [0, 0, 0, 0, 0, 0, 0, 0],
        [0, 1, 1, 1, 1, 0, 0, 0],
        [0, 1, 1, 0, 1, 0, 0, 0],
        [0, 0, 0, 0, 0, 0, 0, 0],
        [0, 0, 0, 0, 0, 0, 0, 0],
        [0, 0, 0, 0, 0, 0, 0, 0],
        [0, 0, 0, 0, 0, 0, 0, 0],
        [0, 0, 0, 0, 0, 0, 0, 0],
    ],
};

/** The bytes of one RGBA pixel, as a 4-tuple - the shape every pixel assertion below reads. */
function pixel(image, x, y) {
    const at = (y * image.width + x) * 4;
    return [image.rgba[at], image.rgba[at + 1], image.rgba[at + 2], image.rgba[at + 3]];
}

function decode(description, buffer) {
    const image = icons.decodePng(buffer);
    assert.ok(image !== undefined && image !== null, description + ' decoded to nothing');
    assert.ok(Buffer.isBuffer(image.rgba),
        description + ' decoded to no `rgba` buffer - the decoded image is {width, height, rgba}');
    assert.equal(image.rgba.length, image.width * image.height * 4,
        description + ' decoded to ' + image.rgba.length + ' bytes, expected 4 per pixel for a '
        + image.width + 'x' + image.height + ' image');
    return image;
}

/**
 * The alpha bounding box of an image, computed here in the case.
 *
 * This is the whole point of DoD item 3's last sentence: the geometry is measured from the **pixels**,
 * so a script that reports whatever it likes about its own transform cannot make this pass.
 */
function pixelBoundingBox(image, label) {
    let x0 = image.width;
    let y0 = image.height;
    let right = -1;
    let bottom = -1;
    for (let y = 0; y < image.height; y += 1) {
        for (let x = 0; x < image.width; x += 1) {
            if (image.rgba[(y * image.width + x) * 4 + 3] === 0) {
                continue;
            }
            if (x < x0) x0 = x;
            if (x > right) right = x;
            if (y < y0) y0 = y;
            if (y > bottom) bottom = y;
        }
    }
    assert.ok(right >= 0, label + ' is fully transparent, so it has no content box');
    return { x0, y0, w: right - x0 + 1, h: bottom - y0 + 1 };
}

function sha256(buffer) {
    return createHash('sha256').update(buffer).digest('hex');
}

function readJson5(path, what) {
    const raw = readFileSync(path, 'utf8').replace(/^\uFEFF/, '');
    try {
        return JSON.parse(stripJson5(raw, what));
    } catch (error) {
        assert.fail(what + ' could not be parsed after removing JSON5 comments and trailing commas: '
            + error.message);
    }
}

/**
 * JSON5 -> JSON for the subset these manifests use: `//` comments, block comments and trailing commas
 * go, everything else is already JSON. Walked character by character, because a regex cannot tell a
 * comment from a `//` inside a string - and `module.json5` quotes error codes and paths in the comment
 * block this task must not lose.
 */
function stripJson5(text, label) {
    let out = '';
    let inString = false;
    let i = 0;
    while (i < text.length) {
        const ch = text[i];
        if (inString) {
            out += ch;
            if (ch === '\\') {
                out += text[i + 1] ?? '';
                i += 2;
                continue;
            }
            if (ch === '"') inString = false;
            i += 1;
            continue;
        }
        if (ch === '"') {
            inString = true;
            out += ch;
            i += 1;
            continue;
        }
        if (ch === '/' && text[i + 1] === '/') {
            const newline = text.indexOf('\n', i);
            i = newline < 0 ? text.length : newline;
            continue;
        }
        if (ch === '/' && text[i + 1] === '*') {
            const end = text.indexOf('*/', i + 2);
            i = end < 0 ? text.length : end + 2;
            continue;
        }
        if (ch === ',') {
            let j = i + 1;
            while (j < text.length && /\s/.test(text[j])) j += 1;
            if (text[j] === '}' || text[j] === ']') {
                i += 1;
                continue;
            }
        }
        out += ch;
        i += 1;
    }
    assert.equal(inString, false, label + ' ends inside a string literal - it cannot be read');
    return out;
}

// ---------------------------------------------------------------------------
// 1. the module exists and exports what the task row names
// ---------------------------------------------------------------------------

test('T-02: build-icons.mjs exports the pipeline this task is about', () => {
    for (const name of ['readPngHeader', 'decodePng', 'encodePng', 'flatten', 'deriveForeground',
        'deriveIconSet']) {
        assert.equal(typeof icons[name], 'function',
            'compatibility/build/build-icons.mjs exports no `' + name + '(...)`. The task row names it '
            + 'in `Outputs`, and the whole icon derivation stays in functions over buffers so CRD '
            + '0004\'s arithmetic can be checked without a build and without a device');
    }
    assert.equal(typeof icons.main, 'function',
        'compatibility/build/build-icons.mjs exports no `main(...)`. The `--check` half of DoD item 10 '
        + '(exit 0 on the committed set, exit 1 on a PNG it cannot decode) is a return value of that '
        + 'function, so a failing run is something a case can look at instead of a dead process');
});

// ---------------------------------------------------------------------------
// 2. encode/decode round trip - the two halves agree on one 8-bit RGBA picture
// ---------------------------------------------------------------------------

test('T-02 DoD 2: encodePng and decodePng round-trip an 8-bit RGBA picture unchanged', () => {
    // Four pixels that exercise the ends of the alpha range and three primary-ish colours, so a
    // channel swap or a premultiplication in either half shows up as a wrong 4-tuple.
    const source = Buffer.from([
        255, 0, 0, 255,
        0, 255, 0, 128,
        0, 0, 255, 0,
        17, 34, 51, 7,
    ]);
    const encoded = icons.encodePng({ width: 2, height: 2, rgba: source });
    assert.ok(Buffer.isBuffer(encoded), 'encodePng() must return a Buffer of PNG bytes');
    assert.deepEqual([...encoded.subarray(0, 8)], [...PNG_SIGNATURE],
        'encodePng() did not write the PNG signature');

    const decoded = decode('the round-trip image', encoded);
    assert.equal(decoded.width, 2, 'round-trip width');
    assert.equal(decoded.height, 2, 'round-trip height');
    assert.deepEqual([...decoded.rgba], [...source],
        'decodePng(encodePng(image)) must be the same pixels. It is ' + JSON.stringify([...decoded.rgba])
        + ' for an input of ' + JSON.stringify([...source]));

    const header = icons.readPngHeader(encoded);
    assert.equal(header.bitDepth, 8, 'the encoder must write 8 bits per channel, got ' + header.bitDepth);
    assert.equal(header.colorType, 6, 'the encoder must write colour type 6 (RGBA), got ' + header.colorType);
    assert.equal(header.interlace, 0, 'the encoder must write a non-interlaced file, got ' + header.interlace);
});

// ---------------------------------------------------------------------------
// 3. readPngHeader: the accepted shapes, and the whole refusal set
// ---------------------------------------------------------------------------

test('T-02 DoD 10: readPngHeader reads palette, RGB and RGBA, and refuses 16-bit, interlaced and colour types 0/4', () => {
    // The three shapes that must be accepted. The palette one is not hypothetical: it is what upstream
    // ships, and ADR 0018 v6 widened the subset to 2/3/6 for exactly that reason.
    const expected = [
        {
            name: 'palette',
            buffer: pngFixture({
                width: 2, height: 1, colorType: 3, rows: [[0, 1]],
                palette: [[10, 20, 30], [40, 50, 60]], transparency: [0, 255],
            }),
            width: 2, height: 1, bitDepth: 8, colorType: 3,
        },
        {
            name: 'RGB',
            buffer: pngFixture({ width: 2, height: 1, colorType: 2, rows: [[1, 2, 3, 4, 5, 6]] }),
            width: 2, height: 1, bitDepth: 8, colorType: 2,
        },
        {
            name: 'RGBA',
            buffer: pngFixture({ width: 1, height: 1, colorType: 6, rows: [[7, 8, 9, 10]] }),
            width: 1, height: 1, bitDepth: 8, colorType: 6,
        },
    ];
    for (const entry of expected) {
        assert.deepEqual(icons.readPngHeader(entry.buffer), {
            width: entry.width,
            height: entry.height,
            bitDepth: entry.bitDepth,
            colorType: entry.colorType,
            interlace: 0,
        }, 'readPngHeader() on the ' + entry.name + ' fixture');
    }

    // 16-bit: the four IHDR fields must be readable from the refusal, because "unsupported" without
    // "what I saw" is a message nobody can act on - the next reader has to hexdump the file again.
    const sixteenBit = pngFixture({
        width: 2, height: 1, bitDepth: 16, colorType: 2,
        rows: [[0, 0, 0, 0, 0, 0, 255, 255, 255, 255, 255, 255]],
    });
    assert.throws(() => icons.readPngHeader(sixteenBit),
        (error) => {
            const text = String(error?.message ?? error);
            for (const field of [/width\D{0,3}2\b/, /height\D{0,3}1\b/, /bitDepth\D{0,3}16\b/,
                /colorType\D{0,3}2\b/]) {
                assert.match(text, field,
                    'the refusal for a 16-bit PNG must print the fields it read; it says ' + JSON.stringify(text));
            }
            return true;
        },
        'readPngHeader() must refuse a 16-bit PNG: the pipeline only writes 8-bit output, and decoding '
        + '16-bit samples as 8-bit bytes produces a picture with the right shape and the wrong colours');

    // Interlaced: Adam7 re-orders the pixels into seven passes; a reader that ignores `interlace`
    // reads pass 1 as if it were the whole image. Refuse it instead of drawing a quarter of a logo.
    const interlaced = pngFixture({
        width: 2, height: 1, colorType: 6, interlace: 1, rows: [[1, 2, 3, 4, 5, 6, 7, 8]],
    });
    assert.throws(() => icons.readPngHeader(interlaced),
        (error) => {
            const text = String(error?.message ?? error);
            assert.match(text, /interlace\D{0,3}1\b/,
                'the refusal for an interlaced PNG must print `interlace=1`; it says ' + JSON.stringify(text));
            return true;
        },
        'readPngHeader() must refuse an interlaced PNG (ADR 0018 "拒绝")');

    // Colour types outside 2/3/6: greyscale (0) and greyscale+alpha (4). They are perfectly ordinary
    // PNGs and a decoder that "handles everything" would happily read them - but nothing in this
    // pipeline produces or expects one, and a silently accepted shape is how the next input change
    // becomes a wrong-coloured icon instead of a refusal that names the file.
    for (const colorType of [0, 4]) {
        const channels = colorType === 0 ? 1 : 2;
        const grey = pngFixture({
            width: 2, height: 1, colorType, rows: [new Array(2 * channels).fill(128)],
        });
        assert.throws(() => icons.readPngHeader(grey),
            (error) => {
                const text = String(error?.message ?? error);
                assert.match(text, new RegExp('colorType\\D{0,3}' + colorType + '\\b'),
                    'the refusal for colour type ' + colorType + ' must print `colorType=' + colorType
                    + '`; it says ' + JSON.stringify(text));
                assert.match(text, /width\D{0,3}2\b/,
                    'and it must still print the other fields it read; it says ' + JSON.stringify(text));
                return true;
            },
            'readPngHeader() must refuse colour type ' + colorType + ': the subset is 2/3/6');
    }

    // A file that is not a PNG at all is a different failure with a different repair, so it must not
    // be reported as "unsupported colour type".
    assert.throws(() => icons.readPngHeader(Buffer.from('not a png at all, not even close!', 'utf8')),
        /PNG|png/, 'readPngHeader() must name the signature problem for a file that is not a PNG');
});

// ---------------------------------------------------------------------------
// 4. the palette rules, and the colour behind a transparent entry
// ---------------------------------------------------------------------------

test('T-02 DoD 1: decodePng expands a palette image through PLTE and applies tRNS to the first N entries', () => {
    // Four indices, a two-entry tRNS: indices 0 and 1 get the alpha the file gives them, indices 2 and
    // 3 are past its end and are therefore opaque (ADR 0018 rule 2 - "第 N 个之后的条目 alpha = 255").
    // Getting that rule wrong is invisible on an image whose last entries are transparent anyway, so
    // the fixture puts the opaque ones last, where the real logo has them too.
    const buffer = pngFixture({
        width: 4, height: 1, colorType: 3, rows: [[0, 1, 2, 3]],
        palette: [[10, 20, 30], [40, 50, 60], [70, 80, 90], [100, 110, 120]],
        transparency: [0, 128],
    });

    const image = decode('the 4x1 palette fixture', buffer);
    assert.deepEqual(pixel(image, 0, 0), [10, 20, 30, 0],
        'index 0 is palette entry [10,20,30] with alpha 0 from tRNS. The RGB is kept: tRNS carries no '
        + 'colour, so a decoder must not "clean up" the RGB behind a transparent index');
    assert.deepEqual(pixel(image, 1, 0), [40, 50, 60, 128], 'index 1 has alpha 128 from tRNS');
    assert.deepEqual(pixel(image, 2, 0), [70, 80, 90, 255],
        'index 2 is past the end of tRNS, so it is fully opaque (ADR 0018 rule 2)');
    assert.deepEqual(pixel(image, 3, 0), [100, 110, 120, 255], 'index 3 is past the end of tRNS too');

    // A palette image with no tRNS is opaque throughout - the file the pipeline would meet tomorrow
    // if upstream re-exported the logo without transparency.
    const opaque = decode('the 4x1 palette fixture without tRNS', pngFixture({
        width: 4, height: 1, colorType: 3, rows: [[0, 1, 2, 3]],
        palette: [[10, 20, 30], [40, 50, 60], [70, 80, 90], [100, 110, 120]],
    }));
    for (let x = 0; x < 4; x += 1) {
        assert.equal(pixel(opaque, x, 0)[3], 255,
            'without tRNS every palette entry is opaque; pixel ' + x + ' has alpha ' + pixel(opaque, x, 0)[3]);
    }

    // And an RGB image expands with alpha 255 everywhere, which is the third accepted colour type.
    const rgb = decode('the 2x1 RGB fixture',
        pngFixture({ width: 2, height: 1, colorType: 2, rows: [[1, 2, 3, 4, 5, 6]] }));
    assert.deepEqual(pixel(rgb, 0, 0), [1, 2, 3, 255], 'RGB pixel 0');
    assert.deepEqual(pixel(rgb, 1, 0), [4, 5, 6, 255], 'RGB pixel 1');
});

test('T-02 DoD 1: flatten blends by alpha alone, so a transparent entry colour never reaches the output', () => {
    // Four pixels over one scanline:
    //   0: fully transparent, and its RGB is magenta - a colour nobody must ever see;
    //   1: half transparent black - must land exactly halfway to white;
    //   2: opaque black - stays black;
    //   3: opaque colour - unchanged.
    const foreground = {
        width: 4,
        height: 1,
        rgba: Buffer.from([
            255, 0, 255, 0,
            0, 0, 0, 128,
            0, 0, 0, 255,
            12, 34, 56, 255,
        ]),
    };

    // Item 5 names `flatten(derived foreground, '#FFFFFF')`, so the hex form is the one that matters;
    // the colour object is accepted too because that is what makes a four-pixel fixture readable.
    const asHex = icons.flatten(foreground, '#FFFFFF');
    const asColour = icons.flatten(foreground, { red: 255, green: 255, blue: 255 });

    assert.equal(asHex.width, 4, 'flatten() must keep the foreground width');
    assert.equal(asHex.height, 1, 'flatten() must keep the foreground height');
    assert.equal(asHex.rgba.length, 16, 'flatten() must return 4 bytes per pixel');

    for (const [label, composed] of [['hex', asHex], ['colour', asColour]]) {
        assert.deepEqual(pixel(composed, 0, 0), [255, 255, 255, 255],
            'flatten() with a ' + label + ' background: an alpha-0 pixel must be pure background. The '
            + 'foreground stores magenta behind alpha 0 and ADR 0018 records why that colour is a lie - '
            + 'tRNS gives alpha and says nothing about the RGB at that index');
        assert.deepEqual(pixel(composed, 1, 0), [127, 127, 127, 255],
            'flatten() with a ' + label + ' background: alpha 128 black over white is 127 ('
            + '(0*128 + 255*127) / 255 = 127 exactly)');
        assert.deepEqual(pixel(composed, 2, 0), [0, 0, 0, 255],
            'flatten() with a ' + label + ' background: an opaque foreground pixel wins outright');
        assert.deepEqual(pixel(composed, 3, 0), [12, 34, 56, 255],
            'flatten() with a ' + label + ' background: an opaque coloured pixel is unchanged');
        assert.equal(pixel(composed, 3, 0)[3], 255, 'flatten() must return an OPAQUE image');
    }

    // The same statement in the other direction: a decoded image is an acceptable background too, and
    // it is what lets a future caller use `background.png` itself. The fixture background is a plain
    // white image, not the composite above - compositing over a composite would answer a different
    // question.
    const white = { width: 4, height: 1, rgba: Buffer.alloc(16, 0xff) };
    const fromImage = icons.flatten(foreground, white);
    assert.deepEqual([...fromImage.rgba], [...asHex.rgba],
        'flatten() over a decoded background image must agree with flatten() over the same colour');
});

// ---------------------------------------------------------------------------
// 5. deriveForeground: crop to the alpha box, scale to 75%, centre on transparency
// ---------------------------------------------------------------------------

test('T-02 DoD 2/3: deriveForeground crops to the alpha bbox, scales to 75% and centres on transparency', () => {
    const sourcePng = pngFixture(DERIVATION_FIXTURE);
    const derived = icons.deriveForeground(sourcePng);

    // The fixture's visible content is a 4x2 block at (1,1), so crop, scale and both offsets each get a
    // different number. The arithmetic the row's item 2 pins:
    //   bbox {x0:1, y0:1, w:4, h:2} -> target = round(8 * 0.75) = 6
    //   scale = 6 / max(4,2) = 1.5 -> content 6x3 -> offsets floor((8-6)/2)=1, floor((8-3)/2)=2
    assert.deepEqual(derived.bbox, { x0: 1, y0: 1, w: 4, h: 2 },
        'deriveForeground() must report the alpha bounding box of the SOURCE picture, in the '
        + '{x0, y0, w, h} shape the task row names; it reports ' + JSON.stringify(derived.bbox));
    assert.equal(derived.scale, 1.5,
        'scale must be target / max(bbox.w, bbox.h) = 6 / 4; it is ' + derived.scale);
    assert.equal(derived.contentWidth, 6, 'content width, got ' + derived.contentWidth);
    assert.equal(derived.contentHeight, 3, 'content height, got ' + derived.contentHeight);
    assert.equal(derived.offsetX, 1, 'offsetX = floor((8 - 6) / 2), got ' + derived.offsetX);
    assert.equal(derived.offsetY, 2,
        'offsetY = floor((8 - 3) / 2) = 2 - the floor side leaves the extra pixel at the BOTTOM, got '
        + derived.offsetY);
    assert.equal(derived.width, 8, 'the canvas keeps the source size, got ' + derived.width);
    assert.equal(derived.height, 8, 'the canvas keeps the source size, got ' + derived.height);

    // Measured from the pixels, not from those numbers.
    const box = pixelBoundingBox(derived, 'the derived fixture foreground');
    assert.deepEqual(box, { x0: 1, y0: 2, w: 6, h: 3 },
        'the content box measured from the pixels must be the one the transform claims; it is '
        + JSON.stringify(box));
    assert.equal(Math.max(box.w, box.h), 6, 'the longest side is the 75% target, got ' + Math.max(box.w, box.h));
    assert.ok(Math.abs((8 - box.x0 - box.w) - box.x0) <= 1,
        'the left and right margins differ by at most 1 px; left ' + box.x0 + ', right '
        + (8 - box.x0 - box.w));
    assert.ok(Math.abs((8 - box.y0 - box.h) - box.y0) <= 1,
        'the top and bottom margins differ by at most 1 px; top ' + box.y0 + ', bottom '
        + (8 - box.y0 - box.h));

    // The canvas really is transparent: all four corners of the padded picture have alpha 0.
    for (const [x, y] of [[0, 0], [7, 0], [0, 7], [7, 7]]) {
        assert.equal(pixel(derived, x, y)[3], 0,
            'corner (' + x + ',' + y + ') of the derived foreground must be transparent (the canvas is '
            + 'empty out there), it is ' + JSON.stringify(pixel(derived, x, y)));
    }

    // DoD item 1's last sentence, in its strongest form: the colour stored behind a transparent index
    // must not reach the output AT ALL. The control is the same fixture with that entry recoloured
    // black - same alpha everywhere, same shape - and the two derivations must be byte-identical. A
    // resampler that interpolates RGBA without premultiplying alpha fails this outright, and it fails
    // it by a colour, not by a threshold somebody had to choose.
    const recoloured = icons.deriveForeground(pngFixture({
        ...DERIVATION_FIXTURE,
        palette: [[0, 0, 0], [10, 20, 30]],
    }));
    assert.deepEqual([...recoloured.rgba], [...derived.rgba],
        'the RGB behind an alpha-0 palette entry must have no effect on the derived picture: magenta '
        + 'and black behind the same transparent index must give the same bytes. Premultiplying alpha '
        + 'before resampling is what makes that true (CRD 0004 §2), and straight-alpha interpolation is '
        + 'what pulls the colour into the leaf edges');

    // And the same statement read the other way, as a pair of eyes would: nothing in the output may
    // look like the magenta that was behind the transparent index.
    for (let y = 0; y < 8; y += 1) {
        for (let x = 0; x < 8; x += 1) {
            const [r, g, b, a] = pixel(derived, x, y);
            assert.equal(a > 0 && r >= 150 && g <= 60 && b >= 150, false,
                'the transparent palette entry\'s magenta [255,0,255] must not survive the resampling: '
                + 'pixel (' + x + ',' + y + ') is [' + [r, g, b, a].join(',') + ']');
        }
    }
});

// ---------------------------------------------------------------------------
// 6. deriveIconSet: one derivation, three files
// ---------------------------------------------------------------------------

test('T-02 DoD 2/4/5: deriveIconSet derives the foreground, repeats it as the start icon, and flattens a white store icon', () => {
    const sourcePng = pngFixture(DERIVATION_FIXTURE);
    const set = icons.deriveIconSet({ sourcePng, background: '#FFFFFF' });

    assert.equal(set.sourceSha256, sha256(sourcePng),
        'deriveIconSet() must report the SOURCE digest - it is one of the five numbers DoD item 2 '
        + 'requires the evidence to carry');
    assert.equal(Buffer.isBuffer(set.foregroundPng), true, 'deriveIconSet() must produce foreground.png bytes');
    assert.notEqual(sha256(set.foregroundPng), set.sourceSha256,
        '`foreground.png` is a DERIVATION, not a copy (CRD 0004 §1). If its bytes equal the source\'s, '
        + 'nothing was cropped, scaled or centred');

    const foreground = decode('the derived foreground', set.foregroundPng);
    const startIcon = decode('the derived start icon', set.startIconPng);
    assert.deepEqual([...startIcon.rgba], [...foreground.rgba],
        'startIcon.png must be the same pixels as foreground.png - it is the padded foreground with '
        + 'nothing behind it (CRD 0004 §3)');
    assert.equal(sha256(set.startIconPng), sha256(set.foregroundPng),
        'and the same bytes: one derivation, one encode, two file names (DoD item 4)');
    for (const [x, y] of [[0, 0], [7, 0], [0, 7], [7, 7]]) {
        assert.equal(pixel(startIcon, x, y)[3], 0,
            'the start icon must be transparent at (' + x + ',' + y + '): an opaque start icon is the '
            + 'white square the user rejected, and DoD item 4 forbids it');
    }

    const background = decode('the derived background', set.backgroundPng);
    for (let y = 0; y < 8; y += 1) {
        for (let x = 0; x < 8; x += 1) {
            assert.deepEqual(pixel(background, x, y), [255, 255, 255, 255],
                'background.png must be opaque #FFFFFF everywhere, pixel (' + x + ',' + y + ') is '
                + JSON.stringify(pixel(background, x, y)));
        }
    }

    // Item 5: the store icon's pixels are `flatten(derived foreground, '#FFFFFF')`, and the same
    // encoder on the same pixels is the same file.
    const recomposed = icons.flatten(set.foreground, '#FFFFFF');
    const market = decode('the derived store icon', set.marketIconPng);
    assert.deepEqual([...market.rgba], [...recomposed.rgba],
        'the store icon must be the white composite of the derived foreground');
    assert.equal(sha256(set.marketIconPng), sha256(icons.encodePng(recomposed)),
        'and encoding that composite again must give the store icon\'s bytes - the record in the '
        + 'evidence is a sha256 a reviewer can recompute');
    assert.equal(pixel(market, 0, 0)[3], 255, 'the store icon is opaque in its corner');
    assert.deepEqual(pixel(market, 0, 0), [255, 255, 255, 255],
        'the store icon\'s empty corner is the white background, got ' + JSON.stringify(pixel(market, 0, 0)));

    // The fourth wire is a file the same function owns.
    assert.deepEqual(JSON.parse(set.layeredImage), {
        'layered-image': { background: '$media:background', foreground: '$media:foreground' },
    }, 'deriveIconSet() must produce the layered_image.json of ADR 0018 §接线 1');
});

// ---------------------------------------------------------------------------
// 7. the committed foreground: geometry, measured from the pixels
// ---------------------------------------------------------------------------

test('T-02 DoD 2/3: the committed foreground is 1024x1024 with a 768-px centred content box on transparency', (t) => {
    assert.ok(existsSync(foregroundPath),
        'AppScope/resources/base/media/foreground.png is missing (' + foregroundPath + '). It is '
        + 'produced by `node compatibility/build/build-icons.mjs` and committed with this task');

    const bytes = readFileSync(foregroundPath);
    const foreground = decode('AppScope/resources/base/media/foreground.png', bytes);

    assert.equal(foreground.width, CANVAS, 'foreground.png must be ' + CANVAS + ' wide');
    assert.equal(foreground.height, CANVAS, 'foreground.png must be ' + CANVAS + ' high');

    // Item 3, first half: the four corners are transparent, so the canvas is really a canvas.
    for (const [x, y] of [[0, 0], [CANVAS - 1, 0], [0, CANVAS - 1], [CANVAS - 1, CANVAS - 1]]) {
        assert.deepEqual(pixel(foreground, x, y), [0, 0, 0, 0],
            'corner (' + x + ',' + y + ') of foreground.png must be transparent, it is '
            + JSON.stringify(pixel(foreground, x, y)));
    }

    // Item 3, second half: the content box's longest side is 768 and it is centred. Measured here.
    const box = pixelBoundingBox(foreground, 'foreground.png');
    assert.equal(Math.max(box.w, box.h), CONTENT_SIDE,
        'the content box must fill 75% of the canvas (768 px on its longest side); it is '
        + box.w + 'x' + box.h + '. This is the number the user rejected at 1018 px (CRD 0004)');
    const leftMargin = box.x0;
    const rightMargin = CANVAS - box.x0 - box.w;
    const topMargin = box.y0;
    const bottomMargin = CANVAS - box.y0 - box.h;
    assert.ok(Math.abs(leftMargin - rightMargin) <= 1,
        'the content box must be centred: left margin ' + leftMargin + ' px, right margin '
        + rightMargin + ' px - they may differ by one pixel, not more');
    assert.ok(Math.abs(topMargin - bottomMargin) <= 1,
        'the content box must be centred: top margin ' + topMargin + ' px, bottom margin '
        + bottomMargin + ' px - they may differ by one pixel, not more');

    // Item 2's audit trail: upstream's digest is recorded, the committed file is the derivation's
    // output, and the recorded transform is the arithmetic the row describes.
    //
    // Both halves below need the upstream file, which is git-ignored (`gitignore:3`) and therefore
    // absent on a clean checkout. On such a machine the geometry above still holds - it is measured
    // from the committed pixels - and the "derived from THIS source" half is **skipped out loud**:
    // `t.skip` is what makes the run print `skipped 1` instead of a green that quietly covered 11 of
    // 12 checks (code review of T-02, finding 2).
    if (!existsSync(upstreamIconPath)) {
        t.skip('upstream Trilium-0.107.0/ is absent (git-ignored), so the derivation half of DoD item 2 '
            + '- upstream digest and the recorded bbox/scale/offsets - cannot be recomputed here. The '
            + 'geometry above was measured from the committed file and does not depend on it');
        return;
    }

    const upstreamBytes = readFileSync(upstreamIconPath);
    assert.equal(sha256(upstreamBytes), UPSTREAM_1024_SHA256,
        'the upstream file on disk is not the one this case pins');
    assert.equal(upstreamBytes.length, UPSTREAM_1024_BYTES,
        'upstream 1024x1024.png is not the size this case pins');
    const upstream = decode('upstream 1024x1024.png', upstreamBytes);

    const derivation = icons.deriveIconSet({ sourcePng: upstreamBytes, background: '#FFFFFF' });
    assert.equal(derivation.sourceSha256, UPSTREAM_1024_SHA256,
        'the foreground must be derived from upstream\'s 1024x1024.png (sha256 '
        + UPSTREAM_1024_SHA256 + '); this run read a source hashing to ' + derivation.sourceSha256);
    assert.equal(sha256(bytes), sha256(derivation.foregroundPng),
        'the committed foreground.png must be what the pipeline derives from upstream: committed '
        + sha256(bytes) + ', derived ' + sha256(derivation.foregroundPng));
    assert.notEqual(sha256(bytes), UPSTREAM_1024_SHA256,
        '`foreground.png` must NOT be upstream\'s bytes: CRD 0004 §1 turned it into a derivation, and '
        + 'a copy here means nothing was cropped, scaled or centred');

    assert.equal(derivation.header.width, 1024, 'the source is 1024 wide');
    assert.equal(derivation.header.bitDepth, 8, 'the source is 8-bit');
    assert.equal(derivation.header.colorType, 3, 'the source is a palette image (colour type 3)');
    assert.equal(derivation.header.interlace, 0, 'the source is not interlaced');

    const transform = derivation.foreground;
    assert.deepEqual(transform.bbox, pixelBoundingBox(upstream, 'upstream 1024x1024.png'),
        'the recorded bbox must be the alpha box of upstream\'s file, measured here');
    assert.equal(transform.scale, CONTENT_SIDE / Math.max(transform.bbox.w, transform.bbox.h),
        'scale must be 768 / max(bbox.w, bbox.h); the record says ' + transform.scale
        + ' for a bbox of ' + JSON.stringify(transform.bbox));
    assert.equal(transform.contentWidth, Math.round(transform.bbox.w * transform.scale),
        'contentWidth must be round(bbox.w * scale)');
    assert.equal(transform.contentHeight, Math.round(transform.bbox.h * transform.scale),
        'contentHeight must be round(bbox.h * scale)');
    assert.equal(transform.offsetX, Math.floor((CANVAS - transform.contentWidth) / 2),
        'offsetX must be floor((1024 - contentWidth) / 2)');
    assert.equal(transform.offsetY, Math.floor((CANVAS - transform.contentHeight) / 2),
        'offsetY must be floor((1024 - contentHeight) / 2)');

    // And the record and the pixels must be the same story: the box measured from the committed file
    // is the one the transform claims to have written. A pipeline that reports numbers it did not
    // produce fails here rather than in the evidence file.
    assert.deepEqual(box, {
        x0: transform.offsetX, y0: transform.offsetY, w: transform.contentWidth, h: transform.contentHeight,
    }, 'the content box in the committed file must be the transform\'s offset and content size; the '
    + 'file says ' + JSON.stringify(box) + ' and the transform says offset ('
    + transform.offsetX + ',' + transform.offsetY + ') content ' + transform.contentWidth + 'x'
    + transform.contentHeight);
});

// ---------------------------------------------------------------------------
// 8. the other three committed files
// ---------------------------------------------------------------------------

test('T-02 DoD 4/5: startIcon is the foreground byte for byte, background is white, the store icon is its composite', () => {
    for (const [what, path] of [['startIcon.png', startIconPath], ['background.png', backgroundPath],
        ['docs/store/icon-1024.png', marketIconPath]]) {
        assert.ok(existsSync(path), what + ' is missing (' + path + ') - the store package and the '
            + 'store listing are built from exactly these bytes');
    }

    const foregroundBytes = readFileSync(foregroundPath);
    const startIconBytes = readFileSync(startIconPath);
    const backgroundBytes = readFileSync(backgroundPath);
    const marketBytes = readFileSync(marketIconPath);

    // Item 4: the start icon is the same file as the foreground - transparent, corners clear.
    assert.equal(sha256(startIconBytes), sha256(foregroundBytes),
        'startIcon.png must be byte-identical to foreground.png (DoD item 4); startIcon is '
        + sha256(startIconBytes) + ', foreground is ' + sha256(foregroundBytes));
    const startIcon = decode('startIcon.png', startIconBytes);
    assert.equal(startIcon.width, CANVAS, 'startIcon.png must be 1024 wide');
    for (const [x, y] of [[0, 0], [CANVAS - 1, 0], [0, CANVAS - 1], [CANVAS - 1, CANVAS - 1]]) {
        assert.equal(pixel(startIcon, x, y)[3], 0,
            'startIcon.png corner (' + x + ',' + y + ') must be transparent, or the dark start window '
            + 'draws the white square the user rejected (DoD item 8)');
    }

    // Item 5: `background.png` is the light start-window colour and nothing else, checked against the
    // colour resource itself so "the same white" cannot drift from a comment.
    const lightBackground = readJson5(
        join(repoRoot, 'AppScope', 'resources', 'base', 'element', 'color.json'),
        'AppScope/resources/base/element/color.json').color
        .find((entry) => entry.name === 'start_window_background').value;
    assert.equal(lightBackground, '#FFFFFF',
        'the light start-window background this task composites onto, got ' + lightBackground);
    const background = decode('background.png', backgroundBytes);
    assert.equal(background.width, CANVAS, 'background.png must be 1024 wide');
    for (let y = 0; y < CANVAS; y += 97) {
        for (let x = 0; x < CANVAS; x += 97) {
            assert.deepEqual(pixel(background, x, y), [0xff, 0xff, 0xff, 0xff],
                'background.png must be opaque #FFFFFF, pixel (' + x + ',' + y + ') is '
                + JSON.stringify(pixel(background, x, y)));
        }
    }

    // Item 5: the store icon is `flatten(committed foreground, #FFFFFF)`, in pixels and in sha256.
    const foreground = decode('foreground.png', foregroundBytes);
    const recomposed = icons.flatten(foreground, lightBackground);
    const market = decode('docs/store/icon-1024.png', marketBytes);
    assert.equal(market.width, CANVAS, 'the store icon must be 1024 wide');
    assert.deepEqual([...market.rgba], [...recomposed.rgba],
        'docs/store/icon-1024.png must be flatten(foreground.png, #FFFFFF) pixel for pixel; the file '
        + 'and the composition of the committed layers have to be one picture (DoD item 5)');
    assert.equal(sha256(marketBytes), sha256(icons.encodePng(recomposed)),
        'and byte for byte: re-encoding that composition must reproduce the committed store icon');
    assert.ok(marketBytes.length <= MARKET_ICON_MAX_BYTES,
        'the store icon must be at most 3 MB (AGC upload limit), it is ' + marketBytes.length + ' bytes');
    assert.equal(pixel(market, 0, 0)[3], 255,
        'the store icon must be opaque - AGC shows it on a page of its own, so it cannot be transparent');
});

// ---------------------------------------------------------------------------
// 9. the four wires, and the two shared manifests behind them
// ---------------------------------------------------------------------------

test('T-02 DoD 6: four icon wires point at the new resources and nothing else moved', () => {
    // Wire 1: the layered image manifest itself.
    assert.ok(existsSync(layeredImagePath), 'AppScope/resources/base/media/layered_image.json is missing');
    const layeredBytes = readFileSync(layeredImagePath);
    assert.notEqual([layeredBytes[0], layeredBytes[1], layeredBytes[2]].join(','), '239,187,191',
        'layered_image.json must be UTF-8 without a BOM');
    assert.equal(layeredBytes.includes(13), false, 'layered_image.json must use LF line endings');
    assert.deepEqual(readJson5(layeredImagePath, 'layered_image.json'), {
        'layered-image': { background: '$media:background', foreground: '$media:foreground' },
    }, 'layered_image.json must name the two layers this task writes (ADR 0018 §接线 1)');

    // Wire 2, with the whole object pinned: `AppScope/app.json5` is shared with T-03, so the only form
    // of "the rest is word for word what T-03 delivered" a reader can check is the complete value.
    assert.deepEqual(readJson5(appJsonPath, 'AppScope/app.json5'), {
        app: {
            bundleName: 'com.leo50896.triliumnotes',
            vendor: 'trilium',
            versionCode: 1,
            versionName: '1.0.0',
            icon: '$media:layered_image',
            label: '$string:app_name',
        },
    }, 'AppScope/app.json5: `icon` must be "$media:layered_image" (wire 2) and every other field '
    + 'must be exactly what T-03 delivered');

    // Wires 3 and 4, again with the whole manifest pinned.
    const raw = readFileSync(moduleJsonPath, 'utf8').replace(/^\uFEFF/, '');
    assert.deepEqual(JSON.parse(stripJson5(raw, 'module.json5')), {
        module: {
            name: 'entry',
            type: 'entry',
            description: 'Trilium Notes for HarmonyOS - a local-first note-taking app',
            mainElement: 'EntryAbility',
            deviceTypes: ['phone'],
            deliveryWithInstall: true,
            installationFree: false,
            pages: '$profile:main_pages',
            requestPermissions: [{ name: 'ohos.permission.INTERNET' }],
            abilities: [{
                name: 'EntryAbility',
                srcEntry: './ets/entryability/EntryAbility.ets',
                description: 'Opens the Trilium Notes editor',
                label: '$string:app_name',
                icon: '$media:layered_image',
                startWindowIcon: '$media:startIcon',
                startWindowBackground: '$color:start_window_background',
                orientation: 'portrait',
                exported: true,
                skills: [{ entities: ['entity.system.home'], actions: ['action.system.home'] }],
            }],
        },
    }, 'entry/src/main/module.json5: `abilities[0].icon` must be "$media:layered_image" (wire 3) and '
    + '`abilities[0].startWindowIcon` must be "$media:startIcon" (wire 4) - NOT `$media:app_icon`, which '
    + 'is the 192x192 placeholder blue square. Every other value must be exactly what T-03 delivered');

    // The comment block is load-bearing: it carries the decision that this app does not read the
    // clipboard (T-28), and a JSON5 rewrite that re-emits the object drops it while still parsing.
    assert.match(raw, /WRITE-ONLY/,
        'the clipboard comment block must survive this task\'s edit to module.json5 (T-28)');
    assert.match(raw, /9568289/, 'and it still names the install error that decided it');

    // The placeholder itself is not this task's to delete: T-03 pinned it, and the packed app may still
    // resolve `$media:app_icon` from somewhere else.
    assert.ok(existsSync(join(mediaDir, 'app_icon.png')),
        'AppScope/resources/base/media/app_icon.png must stay where it is - this task changes the four '
        + 'references, not the file');
});

// ---------------------------------------------------------------------------
// 10. the CLI: refusal, and a `--check` that can fail
// ---------------------------------------------------------------------------

/** Writes `bytes` under `root` and returns the path - the fixture file a CLI test feeds in. */
function writeTemp(root, name, bytes) {
    const path = join(root, name);
    writeFileSync(path, bytes);
    return path;
}

test('T-02 DoD 10: a 16-bit or interlaced source exits 1, names the fields, and writes no half file', () => {
    const root = mkdtempSync(join(tmpdir(), 'crew-T-02-icons-'));
    try {
        const layout = {
            sourcePng: join(root, 'in.png'),
            foregroundPng: join(root, 'foreground.png'),
            backgroundPng: join(root, 'background.png'),
            startIconPng: join(root, 'startIcon.png'),
            marketIconPng: join(root, 'icon-1024.png'),
            layeredImageJson: join(root, 'layered_image.json'),
        };
        const cases = [
            {
                name: '16-bit RGB',
                buffer: pngFixture({
                    width: 8, height: 8, bitDepth: 16, colorType: 2,
                    rows: new Array(8).fill(new Array(8 * 6).fill(0)),
                }),
                fields: [/width\D{0,3}8\b/, /height\D{0,3}8\b/, /bitDepth\D{0,3}16\b/, /colorType\D{0,3}2\b/],
            },
            {
                name: 'interlaced RGBA',
                buffer: pngFixture({
                    width: 8, height: 8, colorType: 6, interlace: 1,
                    rows: new Array(8).fill(new Array(8 * 4).fill(7)),
                }),
                fields: [/interlace\D{0,3}1\b/],
            },
        ];

        for (const entry of cases) {
            for (const path of [layout.foregroundPng, layout.backgroundPng, layout.startIconPng,
                layout.marketIconPng, layout.layeredImageJson]) {
                rmSync(path, { force: true });
            }

            const lines = [];
            const code = icons.main({
                argv: ['--source', layout.sourcePng, '--check'],
                layout: { ...layout, sourcePng: writeTemp(root, 'in.png', entry.buffer) },
                log: (line) => lines.push(String(line)),
                warn: (line) => lines.push(String(line)),
            });

            assert.equal(code, 1,
                'a ' + entry.name + ' source must exit 1, not ' + code + '. It is not in the decoder '
                + 'subset, and a pipeline that answers 0 for a picture it could not decode is a green '
                + 'that proves nothing');
            const text = lines.join('\n');
            for (const field of entry.fields) {
                assert.match(text, field,
                    'the refusal for a ' + entry.name + ' source must print the IHDR fields it read; '
                    + 'the output was ' + JSON.stringify(text));
            }
            for (const [what, path] of [['foreground.png', layout.foregroundPng],
                ['background.png', layout.backgroundPng], ['startIcon.png', layout.startIconPng],
                ['docs/store/icon-1024.png', layout.marketIconPng],
                ['layered_image.json', layout.layeredImageJson]]) {
                assert.equal(existsSync(path), false,
                    'the run wrote ' + what + ' from a source it refused - a half-written icon set is '
                    + 'worse than none, because the next build cannot tell it from a good one');
            }
        }
    } finally {
        rmSync(root, { recursive: true, force: true });
    }
});

test('T-02 DoD 10: --check exits 0 on the set it wrote, and 1 once a pixel or a file differs', () => {
    // A green `--check` on the real tree proves nothing on its own: a comparison that always answers
    // "same" is the shape of check this job keeps running into (qa/gaps.md, and item 10's own warning).
    // So the whole loop runs here against a throwaway tree: derive, write, check green, damage one
    // pixel, check red.
    const root = mkdtempSync(join(tmpdir(), 'crew-T-02-check-'));
    try {
        const source = writeTemp(root, 'source.png', pngFixture(DERIVATION_FIXTURE));
        const layout = {
            sourcePng: source,
            foregroundPng: join(root, 'foreground.png'),
            backgroundPng: join(root, 'background.png'),
            startIconPng: join(root, 'startIcon.png'),
            marketIconPng: join(root, 'icon-1024.png'),
            layeredImageJson: join(root, 'layered_image.json'),
        };
        const quiet = { log: () => {}, warn: () => {} };

        assert.equal(icons.main({ argv: ['--source', source], layout, ...quiet }), 0,
            'writing the set into an empty directory must succeed');
        assert.equal(icons.main({ argv: ['--source', source, '--check'], layout, ...quiet }), 0,
            'and `--check` must accept the set it just wrote - otherwise the real tree can never be '
            + 'green either');

        // One channel of one pixel, still a valid PNG: the failure this has to catch is a picture that
        // is almost right, because that is what a wrong `bpp` or a dropped IDAT looks like.
        const startIcon = icons.decodePng(readFileSync(layout.startIconPng));
        startIcon.rgba[0] = (startIcon.rgba[0] + 1) & 0xff;
        writeFileSync(layout.startIconPng, icons.encodePng(startIcon));

        const lines = [];
        const code = icons.main({
            argv: ['--source', source, '--check'],
            layout,
            log: (line) => lines.push(String(line)),
            warn: (line) => lines.push(String(line)),
        });
        assert.equal(code, 1,
            '`--check` must exit 1 when a committed file is not the picture the source derives; it '
            + 'answered ' + code);
        assert.match(lines.join('\n'), /startIcon\.png differs at pixel \(0,0\)/,
            'and it must name the file and the first differing pixel, not just "different": '
            + JSON.stringify(lines.join('\n')));

        // A missing file is a different failure (somebody deleted an output) and must redden too.
        rmSync(layout.layeredImageJson, { force: true });
        const missing = [];
        assert.equal(icons.main({
            argv: ['--source', source, '--check'],
            layout,
            log: (line) => missing.push(String(line)),
            warn: (line) => missing.push(String(line)),
        }), 1, '`--check` must exit 1 when `layered_image.json` is gone');
        assert.match(missing.join('\n'), /layered_image\.json/,
            'and name the file that is missing: ' + JSON.stringify(missing.join('\n')));
    } finally {
        rmSync(root, { recursive: true, force: true });
    }
});
