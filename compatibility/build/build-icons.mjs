#!/usr/bin/env node
/**
 * The icon set: one PNG decoder, one encoder, and the arithmetic CRD 0004 turns "the same picture"
 * into.
 *
 * PRD M2 DoD 4 asks that the app stop showing the placeholder blue square. ADR 0018 chose to make the
 * icon a computation rather than an opinion; CRD 0004 then changed *what* is computed, because the
 * user looked at the first result and said the three leaves were too big, off-centre, and that the
 * dark start window was showing a white square ("像是个图片，感觉怪怪的"). So:
 *
 *   1. `foreground.png` is a **deterministic derivation** of upstream's `app-icon/png/1024x1024.png`:
 *      the alpha bounding box of the decoded picture is scaled by **bilinear** until its longest side
 *      is **75% of the canvas** (768 of 1024), then centred on a **transparent** canvas. Upstream's
 *      logo fills its canvas and its visual weight is off-centre, so shipping those bytes unchanged is
 *      what produced "too big and not centred". The audit is no longer "same bytes as upstream" but
 *      "recomputable from upstream plus these numbers": the evidence records upstream's sha256, the
 *      bbox, the scale and the offsets, and this file prints all of them on every run;
 *   2. `background.png` is a solid opaque colour - `#FFFFFF`, the same value as the *light*
 *      `start_window_background` (`AppScope/resources/base/element/color.json`). It is the layered
 *      icon's background layer only;
 *   3. `startIcon.png` is **the padded foreground on transparency** - the same pixels as
 *      `foreground.png`, no white behind them. The start window's own background follows the theme
 *      (`#FFFFFF` light, `#0D131C` dark), so an opaque icon would print a white square on the dark
 *      one. CRD 0004 §3 is that sentence;
 *   4. `docs/store/icon-1024.png` is `flatten(foreground, #FFFFFF)` - AGC's detail page shows the icon
 *      on its own background, so the store copy stays opaque (CRD 0004 §4);
 *   5. `docs/store/icon-216.png` and `app_icon.png` are that same composite resampled to **216x216** - the
 *      216 half of the "图标 216/1024 规格" PRD §3 has asked for since the beginning and that this
 *      pipeline never produced. `app_icon.png` is one of DevEco's template files, and until now it was
 *      still the template's 192x192 blue `#2F6FD8` square: T-02 moved the four `$media:` references to
 *      the layered icon and left the placeholder in the package.
 *
 * ## The colour type follows the content (ADR 0021, CRD 0006)
 *
 * AppGallery sent the submission back with "提审页上传的图标存在透明背景" - the uploaded icon has a
 * transparent background. The file it points at, `docs/store/icon-1024.png`, has **every pixel opaque**:
 * the complaint is about the **container**. That file was colour type 6 (RGBA), so it carried an alpha
 * channel with nothing but 255 in it, and a checker that reads "has an alpha channel" as "has a
 * transparent background" rejects it. There is no `tRNS` in it either, but the channel alone was enough.
 *
 * So `encodePng()` picks the colour type **from the content**, with one rule and no caller deciding:
 *
 *   - every pixel's alpha is 255 -> **colour type 2** (8-bit RGB): no alpha channel, and no `tRNS`;
 *   - any pixel's alpha is below 255 -> **colour type 6** (8-bit RGBA), exactly as before.
 *
 * The rule is a property of the picture, not of the file's name, and that is what keeps the set honest
 * without a second list of exceptions: `background.png` and both store icons are opaque pictures, so they
 * come out RGB; `foreground.png` and `startIcon.png` are transparent layers (the layered icon's
 * foreground, and the start-window image the system puts on the theme's own colour), so they stay RGBA
 * and **byte-identical to what T-02 committed** (ADR 0021 §4). A rule keyed on "this file is the market
 * icon" would have needed those two exceptions written down, and the next icon would be missed by it.
 *
 * ## Resampling transparent pixels: premultiply first
 *
 * The upstream logo is a palette image whose `tRNS` gives alpha but says nothing about the RGB stored
 * behind a transparent entry (ADR 0018 §"已知的不确定"). Interpolating those RGB values directly would
 * drag that arbitrary colour into the leaves' edges - a coloured fringe that no assertion downstream
 * would catch, at exactly the boundary the user is looking at. So the resampler converts to
 * **premultiplied** RGBA, interpolates that, and unpremultiplies afterwards: the interpolation is then
 * weighted by alpha, which is the only thing the transparent pixels can honestly contribute.
 *
 * ## The decoder subset, and why it is exactly this
 *
 * 8 bits per channel, non-interlaced, colour types **2** (RGB), **3** (palette) and **6** (RGBA).
 * Colour type 3 is not a nicety: the upstream logo *is* a palette image (1024x1024, `tRNS` over 184 of
 * 256 entries, four `IDAT` chunks), so a subset of 2/6 refuses the one input the DoD names.
 *
 * The four palette rules are the four places this can go silently wrong, and each one is a line below:
 *
 *   - `PLTE` is three bytes per entry, so the table has `length / 3` entries and a pixel byte in the
 *     image data is an **index** into it, not a colour;
 *   - `tRNS` gives alpha for the **first N** entries only; entry N and later are opaque. A `tRNS`
 *     shorter than the table is the normal case, not a broken file;
 *   - the row filter's bytes-per-pixel is **1** for a palette image (the filters run over the index
 *     byte stream), not 3. Reading it as 3 "decodes" a picture that is simply wrong;
 *   - every `IDAT` is concatenated before inflating. Inflating them one at a time yields the first
 *     quarter of the image and no error.
 *
 * Anything outside the subset is refused with the four IHDR fields it read (width, height, bitDepth,
 * colorType - plus `interlace`, which is the other refusal) and a non-zero exit, **before** anything is
 * written: a half-written icon set is worse than none, because the next build cannot tell it from a
 * good one.
 *
 * ## `--check` compares pixels, not bytes
 *
 * The same picture can be encoded with different zlib settings, so `--check` decodes the committed
 * files and compares RGBA pixels against a fresh derivation (ADR 0018 §选择 4). The two byte
 * equalities it also makes are about files this one encoder wrote in the same run - `foreground.png`
 * and `startIcon.png` are one image, so they are one file twice.
 *
 * Pixels alone are not the whole claim (ADR 0022). An editor that re-saves `docs/store/icon-1024.png`
 * keeps every pixel and puts the alpha channel back, and that is the shape of the rejection AppGallery
 * sent: the picture is right, the container is not. So once the pixels agree, the colour type of the file
 * on disk is compared with the colour type of the derivation, and a difference fails the run and names
 * both values. The expected container is the derivation's own - the one `encodePng()` chose from the
 * pixels - so this stays content-driven too, with no list of file names and no exception for the market
 * icon.
 *
 * It reports **seven** lines now (ADR 0021 §3): the six images and `layered_image.json`, and every image
 * line carries the **colour type** beside the size and the digest. That is deliberate - "this file has no
 * alpha channel" is a reading a person can paste back to the reviewer, and it should come from the file
 * that was compared rather than from a sentence in a document.
 *
 * Only `node:*` is imported: this pipeline adds no dependency (PRD §"Language and stack").
 *
 * Usage, from the repository root:
 *   node compatibility/build/build-icons.mjs                 # write the seven assets
 *   node compatibility/build/build-icons.mjs --check          # re-derive, compare pixels and container
 *   node compatibility/build/build-icons.mjs --source <png>   # derive from another file (a probe)
 *
 * Exit code 0 = the set is as derived, 1 = it is not (or the source is not in the decoder subset), with
 * what to do about it printed above.
 */
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { deflateSync, inflateSync } from 'node:zlib';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, '..', '..');

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

/** The colour types the decoder accepts, and the bytes per pixel each one's image data carries. */
const BYTES_PER_PIXEL = { 2: 3, 3: 1, 6: 4 };

/**
 * The background the composition is made on: the light `start_window_background`
 * (`AppScope/resources/base/element/color.json`). `qa/store-ready/T-02/case-01-icon-set.test.mjs`
 * asserts this value against that resource file, so the two cannot drift apart unnoticed.
 */
const BACKGROUND_COLOUR = '#FFFFFF';

/** The layered-image manifest - wire 1 of the four (ADR 0018 §接线). */
const LAYERED_IMAGE_JSON = JSON.stringify({
    'layered-image': {
        background: '$media:background',
        foreground: '$media:foreground',
    },
}, null, 2) + '\n';

/**
 * The 216 half of PRD §3's "图标 216/1024 规格". One number, because the store's 216 icon and the icon in
 * the package are the same picture and must never disagree about their size.
 */
export const STORE_ICON_216 = 216;

/**
 * Every path this pipeline reads or writes, under one root.
 *
 * One object rather than a handful of literals so the case can point the whole command at a temporary
 * checkout and assert "a refused source wrote nothing" without listing the real media directories, and so
 * the `--check` half compares the same names the write half produced.
 *
 * A caller may name only some of them (the `qa/store-ready/T-02` cases build five-file throwaway trees);
 * a path this object does not name is a file that tree does not have, and `outputsOf` skips it rather than
 * treating it as a missing output.
 */
export function iconLayout(root = repoRoot) {
    // The upstream directory is `upstream.json`'s `upstream.directory`, spelled out the way
    // `build-standalone.mjs:63` spells it: one literal, in one place, next to the tree it names.
    const upstreamRoot = join(root, 'web');
    const mediaDir = join(root, 'AppScope', 'resources', 'base', 'media');
    return {
        root,
        sourcePng: join(upstreamRoot, 'apps', 'desktop', 'electron-forge', 'app-icon', 'png', '1024x1024.png'),
        foregroundPng: join(mediaDir, 'foreground.png'),
        backgroundPng: join(mediaDir, 'background.png'),
        startIconPng: join(mediaDir, 'startIcon.png'),
        appIconPng: join(mediaDir, 'app_icon.png'),
        layeredImageJson: join(mediaDir, 'layered_image.json'),
        marketIconPng: join(root, 'docs', 'store', 'icon-1024.png'),
        marketIcon216Png: join(root, 'docs', 'store', 'icon-216.png'),
    };
}

/** The four IHDR fields the refusals print, plus `interlace`, in one stable, greppable shape. */
function describeHeader(header) {
    return 'width=' + header.width
        + ' height=' + header.height
        + ' bitDepth=' + header.bitDepth
        + ' colorType=' + header.colorType
        + ' interlace=' + header.interlace;
}

/**
 * The IHDR of a PNG, refusing every shape this pipeline does not implement.
 *
 * The refusal is thrown, not returned, and it carries the four fields it read: "unsupported" without
 * "what I saw" is a message that sends the next reader back to a hexdump. The colour type is refused
 * even though a reader *could* be written for grey (0) or grey+alpha (4) - nothing here produces one,
 * and quietly accepting an unexpected shape turns the next input change into wrong-coloured icons
 * instead of a line that names the file.
 */
export function readPngHeader(buffer) {
    if (!Buffer.isBuffer(buffer)) {
        throw new Error('expected a Buffer of PNG bytes, got ' + typeof buffer);
    }
    if (buffer.length < 33) {
        throw new Error('not a PNG: ' + buffer.length + ' bytes is shorter than the 8-byte signature '
            + 'plus the 25-byte IHDR chunk');
    }
    if (!buffer.subarray(0, 8).equals(PNG_SIGNATURE)) {
        throw new Error('not a PNG: the first 8 bytes are '
            + buffer.subarray(0, 8).toString('hex') + ', expected the PNG signature '
            + PNG_SIGNATURE.toString('hex'));
    }
    const length = buffer.readUInt32BE(8);
    const type = buffer.toString('latin1', 12, 16);
    if (type !== 'IHDR') {
        throw new Error('not a PNG: the first chunk is ' + JSON.stringify(type) + ', expected "IHDR"');
    }
    if (length !== 13) {
        throw new Error('not a PNG: the IHDR chunk declares ' + length + ' data bytes, expected 13');
    }

    const header = {
        width: buffer.readUInt32BE(16),
        height: buffer.readUInt32BE(20),
        bitDepth: buffer[24],
        colorType: buffer[25],
        interlace: buffer[28],
    };
    const compression = buffer[26];
    const filterMethod = buffer[27];

    const unsupported = [];
    if (header.width === 0 || header.height === 0) {
        unsupported.push('an empty image');
    }
    if (header.bitDepth !== 8) {
        unsupported.push('bitDepth ' + header.bitDepth + ' (only 8-bit samples are decoded)');
    }
    if (BYTES_PER_PIXEL[header.colorType] === undefined) {
        unsupported.push('colorType ' + header.colorType + ' (only 2 RGB, 3 palette and 6 RGBA are decoded)');
    }
    if (header.interlace !== 0) {
        unsupported.push('interlace ' + header.interlace + ' (interlaced PNG is not decoded)');
    }
    if (compression !== 0) {
        unsupported.push('compression ' + compression + ' (only the zlib method is defined)');
    }
    if (filterMethod !== 0) {
        unsupported.push('filter method ' + filterMethod + ' (only the 5-filter method is defined)');
    }
    if (unsupported.length > 0) {
        throw new Error('PNG not supported: ' + describeHeader(header) + ' - ' + unsupported.join('; '));
    }
    return header;
}

// ---------------------------------------------------------------------------
// decoding: chunks, the five row filters, and the palette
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

/**
 * Decodes a PNG in the supported subset to 8-bit RGBA.
 *
 * Returns `{width, height, rgba}` with `rgba` holding four bytes per pixel, row by row - the shape
 * `flatten`, `deriveForeground` and `encodePng` work in, and the shape `--check` compares. The CRC of
 * every chunk is verified: this reads files that arrive from outside the repository, and a flipped byte
 * in the image data decompresses to a picture that is wrong in a way no assertion downstream can notice.
 */
export function decodePng(buffer) {
    const header = readPngHeader(buffer);
    const { width, height, colorType } = header;

    let palette = null;
    let transparency = null;
    const imageData = [];

    let offset = 8;
    while (offset + 8 <= buffer.length) {
        const length = buffer.readUInt32BE(offset);
        const type = buffer.toString('latin1', offset + 4, offset + 8);
        const start = offset + 8;
        const end = start + length;
        if (end + 4 > buffer.length) {
            throw new Error('PNG truncated inside the ' + JSON.stringify(type) + ' chunk at byte '
                + offset + ': it declares ' + length + ' data bytes, ' + Math.max(0, buffer.length - end)
                + ' remain');
        }
        const data = buffer.subarray(start, end);
        const recorded = buffer.readUInt32BE(end);
        const actual = crc32(buffer.subarray(offset + 4, end));
        if (recorded !== actual) {
            throw new Error('PNG is corrupt: the ' + JSON.stringify(type) + ' chunk at byte ' + offset
                + ' records CRC ' + recorded.toString(16) + ' and its bytes hash to ' + actual.toString(16));
        }

        if (type === 'PLTE') {
            if (length % 3 !== 0) {
                throw new Error('PNG is corrupt: PLTE holds ' + length + ' bytes, which is not a whole '
                    + 'number of 3-byte entries');
            }
            palette = data;
        } else if (type === 'tRNS') {
            transparency = data;
        } else if (type === 'IDAT') {
            // Rule 4: concatenate every IDAT before inflating - see the header comment.
            imageData.push(data);
        } else if (type === 'IEND') {
            break;
        }
        offset = end + 4;
    }

    if (imageData.length === 0) {
        throw new Error('PNG holds no IDAT chunk, so there is no image in it');
    }
    if (colorType === 3 && palette === null) {
        throw new Error('PNG is a palette image but carries no PLTE chunk, so no index can be resolved');
    }

    const bytesPerPixel = BYTES_PER_PIXEL[colorType];
    const stride = width * bytesPerPixel;
    const inflated = inflateSync(Buffer.concat(imageData));
    const expected = (stride + 1) * height;
    if (inflated.length < expected) {
        throw new Error('PNG image data is ' + inflated.length + ' bytes after inflating, '
            + expected + ' are needed for a ' + width + 'x' + height + ' image (stride ' + stride
            + ' + 1 filter byte per row)');
    }

    const pixels = Buffer.alloc(stride * height);
    for (let y = 0; y < height; y += 1) {
        const filter = inflated[y * (stride + 1)];
        const source = y * (stride + 1) + 1;
        const target = y * stride;
        const previous = target - stride;
        for (let x = 0; x < stride; x += 1) {
            const raw = inflated[source + x];
            const left = x >= bytesPerPixel ? pixels[target + x - bytesPerPixel] : 0;
            const up = y > 0 ? pixels[previous + x] : 0;
            const upLeft = y > 0 && x >= bytesPerPixel ? pixels[previous + x - bytesPerPixel] : 0;
            let value;
            switch (filter) {
                case 0: value = raw; break;
                case 1: value = raw + left; break;
                case 2: value = raw + up; break;
                case 3: value = raw + ((left + up) >> 1); break;
                case 4: value = raw + paeth(left, up, upLeft); break;
                default:
                    throw new Error('PNG is corrupt: row ' + y + ' declares filter type ' + filter
                        + ', expected 0-4');
            }
            pixels[target + x] = value & 0xff;
        }
    }

    return {
        width,
        height,
        rgba: expandToRgba({ pixels, width, height, colorType, palette, transparency }),
    };
}

/** Paeth's predictor (PNG specification, 9.4) - the one filter with arithmetic worth naming. */
function paeth(left, up, upLeft) {
    const estimate = left + up - upLeft;
    const toLeft = Math.abs(estimate - left);
    const toUp = Math.abs(estimate - up);
    const toUpLeft = Math.abs(estimate - upLeft);
    if (toLeft <= toUp && toLeft <= toUpLeft) {
        return left;
    }
    return toUp <= toUpLeft ? up : upLeft;
}

/**
 * Turns the unfiltered sample stream into RGBA.
 *
 * The palette branch is ADR 0018's rules 1 and 2 made literal: the pixel byte is an index into a table
 * of 3-byte entries, and `tRNS` supplies alpha for the first N entries only. The RGB behind a
 * transparent index is kept exactly as the file wrote it - `tRNS` says nothing about colour, and it is
 * `flatten`'s job (not this function's) to ignore it.
 */
function expandToRgba({ pixels, width, height, colorType, palette, transparency }) {
    const count = width * height;
    const rgba = Buffer.alloc(count * 4);
    if (colorType === 6) {
        pixels.copy(rgba);
        return rgba;
    }
    if (colorType === 2) {
        for (let i = 0; i < count; i += 1) {
            rgba[i * 4] = pixels[i * 3];
            rgba[i * 4 + 1] = pixels[i * 3 + 1];
            rgba[i * 4 + 2] = pixels[i * 3 + 2];
            rgba[i * 4 + 3] = 255;
        }
        return rgba;
    }
    const entries = palette.length / 3;
    const alphaLength = transparency === null ? 0 : transparency.length;
    for (let i = 0; i < count; i += 1) {
        const index = pixels[i];
        if (index >= entries) {
            throw new Error('PNG is corrupt: pixel ' + i + ' uses palette index ' + index
                + ', but PLTE holds ' + entries + ' entries');
        }
        rgba[i * 4] = palette[index * 3];
        rgba[i * 4 + 1] = palette[index * 3 + 1];
        rgba[i * 4 + 2] = palette[index * 3 + 2];
        rgba[i * 4 + 3] = index < alphaLength ? transparency[index] : 255;
    }
    return rgba;
}

// ---------------------------------------------------------------------------
// encoding: 8-bit, non-interlaced, filter type 0, and the colour type from the content
// ---------------------------------------------------------------------------

/**
 * Encodes `{width, height, rgba}` (8-bit RGBA) as a PNG.
 *
 * One writer, and since ADR 0021 **two containers**, chosen by the picture and not by the caller:
 * colour type 2 (RGB) when every pixel is opaque, colour type 6 (RGBA) otherwise. The reason is written
 * out in the file header above: a store reviewer's checker read "RGBA" as "transparent background", so
 * the pictures that get uploaded must not carry the channel at all - while the two layered-icon layers
 * must keep it. Deriving that from the pixels is what lets both happen without a list of exceptions to
 * keep in step with the file names.
 *
 * Filter type 0 on every row in both shapes: the least clever encoder that produces a file the decoder
 * above accepts - the icon set has no size problem to solve (the composed picture is a logo on a flat
 * colour), and a second, adaptive filter strategy would be code no assertion in this job can tell from a
 * broken one.
 *
 * Deflate level 9 because this runs once per icon change and the whole store submission has a size
 * limit the store icon is measured against.
 */
export function encodePng(image) {
    const { width, height, rgba } = image ?? {};
    if (!Number.isInteger(width) || !Number.isInteger(height) || width <= 0 || height <= 0) {
        throw new Error('encodePng() needs a positive integer width and height, got '
            + JSON.stringify({ width, height }));
    }
    if (!Buffer.isBuffer(rgba) || rgba.length !== width * height * 4) {
        throw new Error('encodePng() needs `rgba` to hold 4 bytes per pixel (' + (width * height * 4)
            + ' for a ' + width + 'x' + height + ' image), got '
            + (Buffer.isBuffer(rgba) ? rgba.length + ' bytes' : typeof rgba));
    }

    const opaque = isFullyOpaque(rgba);
    const colorType = opaque ? 2 : 6;
    const channels = opaque ? 3 : 4;
    const stride = width * channels;
    const raw = Buffer.alloc((stride + 1) * height);
    for (let y = 0; y < height; y += 1) {
        raw[y * (stride + 1)] = 0;
        for (let x = 0; x < width; x += 1) {
            const from = (y * width + x) * 4;
            const to = y * (stride + 1) + 1 + x * channels;
            raw[to] = rgba[from];
            raw[to + 1] = rgba[from + 1];
            raw[to + 2] = rgba[from + 2];
            if (!opaque) {
                raw[to + 3] = rgba[from + 3];
            }
        }
    }

    const ihdr = Buffer.alloc(13);
    ihdr.writeUInt32BE(width, 0);
    ihdr.writeUInt32BE(height, 4);
    ihdr[8] = 8;
    ihdr[9] = colorType;
    ihdr[10] = 0;
    ihdr[11] = 0;
    ihdr[12] = 0;

    return Buffer.concat([
        PNG_SIGNATURE,
        pngChunk('IHDR', ihdr),
        pngChunk('IDAT', deflateSync(raw, { level: 9 })),
        pngChunk('IEND', Buffer.alloc(0)),
    ]);
}

/**
 * Whether every pixel's alpha is 255 - the one test `encodePng` uses to pick the colour type.
 *
 * Stops at the first pixel that is not opaque: an antialiased edge is exactly what must keep the alpha
 * channel, and it is found on the first such pixel rather than after a full scan of a 1024x1024 canvas.
 */
function isFullyOpaque(rgba) {
    for (let i = 3; i < rgba.length; i += 4) {
        if (rgba[i] !== 255) {
            return false;
        }
    }
    return true;
}

function pngChunk(type, data) {
    const length = Buffer.alloc(4);
    length.writeUInt32BE(data.length, 0);
    const body = Buffer.concat([Buffer.from(type, 'latin1'), data]);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(body), 0);
    return Buffer.concat([length, body, crc]);
}

// ---------------------------------------------------------------------------
// the composition
// ---------------------------------------------------------------------------

/**
 * Composites a foreground image over a background, by **alpha only**.
 *
 * `background` is one of the three shapes a caller has to hand: a hex colour (`'#FFFFFF'`, the form the
 * task row names and the form `color.json` uses), a `{red, green, blue}` object, or a decoded image of
 * the same size as the foreground.
 *
 * The alpha-0 case is the one ADR 0018 dedicates a paragraph to: a transparent palette entry may carry
 * any RGB at all (upstream's `tRNS` gives alpha and says nothing about the colour behind it), so a
 * blend that interpolates towards the foreground's stored RGB paints a colour nobody asked for. At
 * `a === 0` the result is the background, outright.
 *
 * The result is always opaque: the store listing needs one picture that does not depend on what is
 * behind it (CRD 0004 §4).
 */
export function flatten(foreground, background) {
    const { width, height, rgba } = foreground ?? {};
    if (!Number.isInteger(width) || !Number.isInteger(height) || width <= 0 || height <= 0) {
        throw new Error('flatten() needs a decoded foreground with a positive width and height');
    }
    if (!Buffer.isBuffer(rgba) || rgba.length !== width * height * 4) {
        throw new Error('flatten() needs `foreground.rgba` to hold 4 bytes per pixel for a '
            + width + 'x' + height + ' image');
    }

    const solid = toSolidColour(background, width, height);
    const composed = Buffer.alloc(width * height * 4);

    if (solid.image !== null) {
        const source = solid.image.rgba;
        for (let i = 0; i < width * height; i += 1) {
            const alpha = rgba[i * 4 + 3];
            composed[i * 4] = blend(rgba[i * 4], source[i * 4], alpha);
            composed[i * 4 + 1] = blend(rgba[i * 4 + 1], source[i * 4 + 1], alpha);
            composed[i * 4 + 2] = blend(rgba[i * 4 + 2], source[i * 4 + 2], alpha);
            composed[i * 4 + 3] = 255;
        }
        return { width, height, rgba: composed };
    }

    for (let i = 0; i < width * height; i += 1) {
        const alpha = rgba[i * 4 + 3];
        composed[i * 4] = blend(rgba[i * 4], solid.red, alpha);
        composed[i * 4 + 1] = blend(rgba[i * 4 + 1], solid.green, alpha);
        composed[i * 4 + 2] = blend(rgba[i * 4 + 2], solid.blue, alpha);
        composed[i * 4 + 3] = 255;
    }
    return { width, height, rgba: composed };
}

/** `source` over `destination`, for one channel - and `destination` alone when the source is clear. */
function blend(source, destination, alpha) {
    if (alpha === 0) {
        return destination;
    }
    if (alpha === 255) {
        return source;
    }
    return Math.round((source * alpha + destination * (255 - alpha)) / 255);
}

/** One background, in the three forms `flatten` accepts: a hex colour, a colour, or a decoded image. */
function toSolidColour(background, width, height) {
    if (background === undefined || background === null) {
        throw new Error('flatten() needs a background: a "#RRGGBB" colour, {red, green, blue}, or a '
            + 'decoded image');
    }
    if (typeof background === 'string') {
        const channels = parseHexColour(background);
        return { image: null, ...channels };
    }
    if (Buffer.isBuffer(background.rgba)) {
        if (background.width !== width || background.height !== height) {
            throw new Error('flatten() needs the background image to be the foreground’s size: the '
                + 'foreground is ' + width + 'x' + height + ' and the background is '
                + background.width + 'x' + background.height);
        }
        return { image: background };
    }
    const channels = [background.red, background.green, background.blue];
    if (channels.some((value) => !Number.isInteger(value) || value < 0 || value > 255)) {
        throw new Error('flatten() needs a background colour of three 0-255 integers, got '
            + JSON.stringify(background));
    }
    return { image: null, red: background.red, green: background.green, blue: background.blue };
}

// ---------------------------------------------------------------------------
// the icon set
// ---------------------------------------------------------------------------

/** How much of the canvas the visible picture may take: 75% -> 768 of 1024 (CRD 0004 §1). */
export const CONTENT_FRACTION = 0.75;

/**
 * The box that holds every pixel with alpha > 0, or `null` for a fully transparent image.
 *
 * `right` and `bottom` are **inclusive**, so `width = right - left + 1`. Alpha > 0 rather than
 * alpha === 255 on purpose: the upstream logo's edges are antialiased through `tRNS`, and clipping them
 * off would put a hard step on the leaves exactly where a reviewer looks.
 */
export function alphaBoundingBox(image) {
    const { width, height, rgba } = image ?? {};
    if (!Number.isInteger(width) || !Number.isInteger(height) || !Buffer.isBuffer(rgba)) {
        throw new Error('alphaBoundingBox() needs a decoded image {width, height, rgba}');
    }
    let left = width;
    let top = height;
    let right = -1;
    let bottom = -1;
    for (let y = 0; y < height; y += 1) {
        for (let x = 0; x < width; x += 1) {
            if (rgba[(y * width + x) * 4 + 3] === 0) {
                continue;
            }
            if (x < left) left = x;
            if (x > right) right = x;
            if (y < top) top = y;
            if (y > bottom) bottom = y;
        }
    }
    if (right < 0) {
        return null;
    }
    return { x0: left, y0: top, w: right - left + 1, h: bottom - top + 1 };
}

/**
 * Upstream's logo, placed on the transparent canvas the way CRD 0004 §1 asks: crop to what is visible,
 * scale until the longest side is 75% of the canvas, centre it - all in **premultiplied** alpha.
 *
 * Takes the PNG's bytes or an already-decoded image, so a caller that has just decoded once does not
 * pay for it twice.
 *
 * The canvas is the **source's** size rather than a hard-coded 1024, so an eight-pixel fixture goes
 * through exactly the same arithmetic as the real file: the case asserts the transform on a fixture and
 * the geometry on the committed assets, and neither path is a special case.
 *
 * Offsets use `floor`, so an odd remainder leaves the extra pixel on the right/bottom: "centred" for a
 * raster means "the two margins differ by at most one pixel", and the case asserts exactly that from
 * the pixels, not from these numbers.
 */
export function deriveForeground(pngOrImage, { content = CONTENT_FRACTION } = {}) {
    const source = Buffer.isBuffer(pngOrImage) ? decodePng(pngOrImage) : pngOrImage;
    const { width, height } = source ?? {};
    if (!Number.isInteger(width) || !Number.isInteger(height) || width <= 0 || height <= 0) {
        throw new Error('deriveForeground() needs a PNG Buffer or a decoded image with a positive size');
    }
    const bbox = alphaBoundingBox(source);
    if (bbox === null) {
        throw new Error('the source picture is fully transparent, so there is nothing to place');
    }

    const longest = Math.max(bbox.w, bbox.h);
    const target = Math.max(1, Math.round(Math.max(width, height) * content));
    const scale = target / longest;
    // The longer side lands on `target` exactly; the shorter one keeps the aspect ratio.
    const contentWidth = Math.max(1, Math.round(bbox.w * scale));
    const contentHeight = Math.max(1, Math.round(bbox.h * scale));
    const offsetX = Math.floor((width - contentWidth) / 2);
    const offsetY = Math.floor((height - contentHeight) / 2);

    const cropped = {
        width: bbox.w,
        height: bbox.h,
        rgba: crop(source, bbox),
    };
    const scaled = resampleBilinear(cropped, contentWidth, contentHeight);
    const canvas = Buffer.alloc(width * height * 4);
    for (let y = 0; y < contentHeight; y += 1) {
        const to = ((offsetY + y) * width + offsetX) * 4;
        scaled.rgba.copy(canvas, to, y * contentWidth * 4, (y + 1) * contentWidth * 4);
    }

    return {
        width,
        height,
        rgba: canvas,
        bbox,
        scale,
        contentWidth,
        contentHeight,
        offsetX,
        offsetY,
    };
}

/** The sub-rectangle of an image, as its own RGBA buffer. */
function crop(image, box) {
    const rgba = Buffer.alloc(box.w * box.h * 4);
    for (let y = 0; y < box.h; y += 1) {
        image.rgba.copy(rgba, y * box.w * 4,
            ((box.y0 + y) * image.width + box.x0) * 4,
            ((box.y0 + y) * image.width + box.x0 + box.w) * 4);
    }
    return rgba;
}

/**
 * Bilinear resampling of an RGBA image, done in **premultiplied** alpha.
 *
 * Straight (non-premultiplied) interpolation is the trap CRD 0004 §2 and the architect's note name: a
 * transparent pixel's RGB is whatever the palette entry happened to carry, so averaging it with a
 * neighbour's colour drags an arbitrary colour into the leaf edges - a coloured fringe at exactly the
 * boundary a reviewer looks at. Premultiplying makes the colour's weight follow its alpha, which is the
 * only contribution a transparent pixel can honestly make; the result is unpremultiplied afterwards so
 * the output is ordinary straight RGBA again.
 */
function resampleBilinear(image, width, height) {
    const { width: sourceWidth, height: sourceHeight, rgba } = image;
    const out = Buffer.alloc(width * height * 4);
    const xRatio = sourceWidth / width;
    const yRatio = sourceHeight / height;

    const sample = (x, y) => {
        const at = (y * sourceWidth + x) * 4;
        const alpha = rgba[at + 3];
        const weight = alpha / 255;
        return [rgba[at] * weight, rgba[at + 1] * weight, rgba[at + 2] * weight, alpha];
    };

    for (let y = 0; y < height; y += 1) {
        // Half-pixel centres: sample at the middle of the destination pixel, not its corner, or the
        // whole picture shifts half a pixel up and left and the centring is off by one.
        const sy = (y + 0.5) * yRatio - 0.5;
        const y0 = Math.min(sourceHeight - 1, Math.max(0, Math.floor(sy)));
        const y1 = Math.min(sourceHeight - 1, y0 + 1);
        const wy = Math.min(1, Math.max(0, sy - y0));
        for (let x = 0; x < width; x += 1) {
            const sx = (x + 0.5) * xRatio - 0.5;
            const x0 = Math.min(sourceWidth - 1, Math.max(0, Math.floor(sx)));
            const x1 = Math.min(sourceWidth - 1, x0 + 1);
            const wx = Math.min(1, Math.max(0, sx - x0));

            const a = sample(x0, y0);
            const b = sample(x1, y0);
            const c = sample(x0, y1);
            const d = sample(x1, y1);

            const alpha = (a[3] * (1 - wx) + b[3] * wx) * (1 - wy)
                + (c[3] * (1 - wx) + d[3] * wx) * wy;
            const premultipliedR = (a[0] * (1 - wx) + b[0] * wx) * (1 - wy)
                + (c[0] * (1 - wx) + d[0] * wx) * wy;
            const premultipliedG = (a[1] * (1 - wx) + b[1] * wx) * (1 - wy)
                + (c[1] * (1 - wx) + d[1] * wx) * wy;
            const premultipliedB = (a[2] * (1 - wx) + b[2] * wx) * (1 - wy)
                + (c[2] * (1 - wx) + d[2] * wx) * wy;

            const at = (y * width + x) * 4;
            if (alpha <= 0) {
                out[at] = 0;
                out[at + 1] = 0;
                out[at + 2] = 0;
                out[at + 3] = 0;
                continue;
            }
            out[at] = clampChannel(premultipliedR * 255 / alpha);
            out[at + 1] = clampChannel(premultipliedG * 255 / alpha);
            out[at + 2] = clampChannel(premultipliedB * 255 / alpha);
            out[at + 3] = clampChannel(alpha);
        }
    }
    return { width, height, rgba: out };
}

function clampChannel(value) {
    return Math.min(255, Math.max(0, Math.round(value)));
}

/**
 * Everything the output files contain, computed in memory and written by nobody.
 *
 * Pure on purpose: `{ sourcePng, background }` in, bytes out. That is what lets the case assert the
 * DoD's equalities (the foreground is upstream plus the recorded transform; the start icon is the
 * foreground on transparency; the store icon is the foreground over white; the 216 pair is that store
 * icon scaled down) without a build, a device or a 32 KB fixture, and it is what lets `--check` derive
 * the same set and compare it against what is on disk.
 *
 * `foregroundPng` is one encode and `startIconPng` is the **same buffer**: CRD 0004 §3 / the row's DoD
 * item 4 define the start icon as the same derived foreground with nothing behind it, so the two files
 * are one picture and one file twice. The same holds for `marketIcon216Png` and `appIconPng`: the store's
 * 216 icon and the package's app icon are one picture (ADR 0021 §2, DoD 3 of T-14).
 */
export function deriveIconSet({ sourcePng, background = BACKGROUND_COLOUR } = {}) {
    if (!Buffer.isBuffer(sourcePng)) {
        throw new Error('deriveIconSet() needs `sourcePng` to be a Buffer of the source PNG’s bytes');
    }
    // Read the header first and on its own: a refusal must happen before the decode, so the four
    // fields in the message are the reason the file was not used, not a side effect of failing later.
    const header = readPngHeader(sourcePng);
    const { red, green, blue } = parseHexColour(background);

    const foreground = deriveForeground(decodePng(sourcePng));
    const backgroundImage = solidImage(header.width, header.height, { red, green, blue });
    const foregroundPng = encodePng(foreground);
    // The store icon is the foreground over the background colour, in that order - AGC shows it on a
    // page of its own, so it cannot be transparent (CRD 0004 §4).
    const marketPixels = flatten(foreground, background);
    // The 216 half of PRD §3's pair: that same opaque picture, resampled down. Resampling the composite
    // rather than the transparent foreground keeps the leaves over the same white ground, and the
    // premultiplied arithmetic in `resampleBilinear` is a no-op on an image whose alpha is 255 everywhere.
    const icon216 = resampleBilinear(marketPixels, STORE_ICON_216, STORE_ICON_216);
    const icon216Png = encodePng(icon216);

    return {
        header,
        sourceSha256: sha256(sourcePng),
        width: header.width,
        height: header.height,
        foreground,
        foregroundPng,
        backgroundPng: encodePng(backgroundImage),
        startIconPng: foregroundPng,
        marketIconPng: encodePng(marketPixels),
        marketPixels,
        icon216,
        marketIcon216Png: icon216Png,
        appIconPng: icon216Png,
        layeredImage: LAYERED_IMAGE_JSON,
    };
}

/** `#RRGGBB` -> three channels. Only the form `color.json` uses is accepted, and a wrong one throws. */
function parseHexColour(text) {
    const match = typeof text === 'string' ? /^#([0-9a-f]{6})$/i.exec(text) : null;
    if (match === null) {
        throw new Error('expected a colour as "#RRGGBB", got ' + JSON.stringify(text));
    }
    const value = Number.parseInt(match[1], 16);
    return { red: (value >> 16) & 0xff, green: (value >> 8) & 0xff, blue: value & 0xff };
}

/** An opaque image of one colour - `background.png`, before it is encoded. */
function solidImage(width, height, { red, green, blue }) {
    const rgba = Buffer.alloc(width * height * 4);
    for (let i = 0; i < width * height; i += 1) {
        rgba[i * 4] = red;
        rgba[i * 4 + 1] = green;
        rgba[i * 4 + 2] = blue;
        rgba[i * 4 + 3] = 255;
    }
    return { width, height, rgba };
}

function sha256(buffer) {
    return createHash('sha256').update(buffer).digest('hex');
}

// ---------------------------------------------------------------------------
// the command
// ---------------------------------------------------------------------------

/**
 * The six image outputs, in the order the report prints them.
 *
 * An output a given layout does not name is skipped: `qa/store-ready/T-02`'s cases drive this command
 * through five-file throwaway trees, and "this tree has no `app_icon.png`" is what those layouts say.
 * `iconLayout()` names all six, so the repository itself always gets all seven report lines.
 */
function outputsOf(set, layout) {
    return [
        { what: 'foreground.png', path: layout.foregroundPng, png: set.foregroundPng },
        { what: 'background.png', path: layout.backgroundPng, png: set.backgroundPng },
        { what: 'startIcon.png', path: layout.startIconPng, png: set.startIconPng },
        { what: 'docs/store/icon-1024.png', path: layout.marketIconPng, png: set.marketIconPng },
        { what: 'docs/store/icon-216.png', path: layout.marketIcon216Png, png: set.marketIcon216Png },
        {
            what: 'AppScope/resources/base/media/app_icon.png',
            path: layout.appIconPng,
            png: set.appIconPng,
        },
    ].filter((output) => typeof output.path === 'string');
}

/**
 * One file's reading as a single line: size, colour type, byte count, digest.
 *
 * The colour type is here because of ADR 0021: "this icon carries no alpha channel" is the answer to the
 * review that sent the app back, and it has to be a number read off the file that was compared - not a
 * sentence somebody remembers writing.
 */
function describeFile(bytes) {
    const header = readPngHeader(bytes);
    return header.width + 'x' + header.height
        + ' colorType=' + header.colorType
        + ' ' + bytes.length + ' bytes sha256 ' + sha256(bytes);
}

/**
 * The transform in one line: the five numbers the row's DoD item 2 requires the evidence to carry
 * (upstream's digest is printed beside this one by `main`). This is the record that replaces "the file
 * is upstream's bytes": from these numbers plus the decoder, the picture is reproducible.
 */
export function describeTransform(foreground) {
    const { bbox, scale, contentWidth, contentHeight, offsetX, offsetY, width, height } = foreground;
    return 'bbox={x0:' + bbox.x0 + ', y0:' + bbox.y0 + ', w:' + bbox.w + ', h:' + bbox.h + '}'
        + ' canvas=' + width + 'x' + height
        + ' scale=' + scale.toFixed(6)
        + ' content=' + contentWidth + 'x' + contentHeight
        + ' offset=(' + offsetX + ',' + offsetY + ')';
}

/**
 * The whole command, with every side effect behind a parameter, returning the exit code.
 *
 * A return value rather than `process.exit`: a failing run is then something a case can look at, and
 * the last line of a report cannot be lost to an exit in the middle of the message. The order matters
 * and is the same in both modes - **derive, then act** - so a source outside the decoder subset writes
 * no file at all, not even the four that would have been fine (the DoD's "no half picture").
 */
export function main({ argv = [], layout = iconLayout(), log = console.log, warn = console.error } = {}) {
    const check = argv.includes('--check');
    const sourceArgument = argv.indexOf('--source');
    const sourcePath = sourceArgument >= 0 ? argv[sourceArgument + 1] : layout.sourcePng;

    try {
        if (sourcePath === undefined) {
            warn('build-icons: --source needs a path');
            return 1;
        }
        if (!existsSync(sourcePath)) {
            warn('build-icons: no source PNG at ' + sourcePath);
            warn('build-icons: the icon set is derived from upstream’s 1024x1024 logo; run '
                + '`node compatibility/build/build-hap.mjs` once to fetch the upstream tree first');
            return 1;
        }

        const set = deriveIconSet({ sourcePng: readFileSync(sourcePath), background: BACKGROUND_COLOUR });
        log('build-icons: source ' + sourcePath);
        log('build-icons: source IHDR ' + describeHeader(set.header));
        log('build-icons: source sha256 ' + set.sourceSha256);
        log('build-icons: transform ' + describeTransform(set.foreground));

        return check ? checkOutputs(set, layout, log, warn) : writeOutputs(set, layout, log);
    } catch (error) {
        // Every refusal from the decoder arrives here with its four IHDR fields already in the
        // message, and no output has been touched: the derivation is finished before the first write.
        warn('build-icons: ' + (error?.message ?? String(error)));
        if (!check) {
            warn('build-icons: nothing was written - a half-written icon set cannot be told from a '
                + 'good one by the next build');
        }
        return 1;
    }
}

/**
 * Writes every output, and reports the size, colour type and digest of each - the numbers the evidence
 * needs, one line per file.
 */
function writeOutputs(set, layout, log) {
    for (const output of outputsOf(set, layout)) {
        writeFile(output.path, output.png);
        log('build-icons: wrote ' + output.what + ' ' + describeFile(output.png));
    }
    writeFile(layout.layeredImageJson, Buffer.from(set.layeredImage, 'utf8'));
    log('build-icons: wrote layered_image.json ' + Buffer.byteLength(set.layeredImage) + ' bytes sha256 '
        + sha256(Buffer.from(set.layeredImage, 'utf8')));
    log('build-icons: ok - ' + set.width + 'x' + set.height + ' foreground (derived: 75% of the canvas, '
        + 'centred on transparency), the same file as startIcon.png, its white composite as the store '
        + 'icon, and that composite scaled to ' + STORE_ICON_216 + 'x' + STORE_ICON_216 + ' as the 216 '
        + 'icon pair; the colour type of each follows its pixels (2 when every pixel is opaque, else 6)');
    return 0;
}

/**
 * Compares the committed set against a fresh derivation, and writes nothing.
 *
 * Pixels and container, not bytes (ADR 0018 §选择 4, ADR 0022): the same picture can be encoded with
 * different zlib settings, so "the file on disk is the picture we would make" is a claim about RGBA. But
 * pixels are no longer the whole claim: an editor that re-saves a product keeps every pixel and adds the
 * alpha channel back, which is the rejection this pipeline was fixed for. So after the pixels agree, the
 * colour type of the file on disk is compared with the colour type of the derivation, and a file that
 * agrees pixel for pixel and disagrees about its channel is a failure - reported with both values, because
 * which half is wrong is the first thing the reader needs.
 *
 * The one byte equality it makes is between two files this run writes itself - `foreground.png` and
 * `startIcon.png` are one image (CRD 0004 §3), so they are one file twice.
 */
function checkOutputs(set, layout, log, warn) {
    let failures = 0;
    const onDiskByName = new Map();

    for (const output of outputsOf(set, layout)) {
        const onDisk = readIfThere(output.path, warn, output.what);
        if (onDisk === null) {
            failures += 1;
            continue;
        }
        onDiskByName.set(output.what, onDisk);
        const difference = firstPixelDifference(output.what, onDisk, output.png);
        if (difference !== null) {
            warn('build-icons: FAIL ' + difference);
            failures += 1;
            continue;
        }
        // The container is what the rejection was about, and ADR 0021 is why it must be 2: an editor
        // re-saving the picture keeps every pixel and puts the alpha channel back, so the pixels are right
        // and the file is still the one the reviewer refused. The expected container is the derivation's own
        // - the one `encodePng()` chose from the pixels - so the rule stays content-driven and no file name
        // is listed here (ADR 0022 option (c) is the shape this is here to avoid).
        const onDiskColorType = readPngHeader(onDisk).colorType;
        const derivationColorType = readPngHeader(output.png).colorType;
        if (onDiskColorType !== derivationColorType) {
            warn('build-icons: FAIL ' + output.what + ' is colour type ' + onDiskColorType
                + ', the derivation is ' + derivationColorType
                + ' - the file carries the alpha channel AppGallery rejected (ADR 0021)');
            failures += 1;
            continue;
        }
        log('build-icons: ok   ' + output.what + ' ' + describeFile(onDisk));
    }

    const foregroundOnDisk = onDiskByName.get('foreground.png');
    const startIconOnDisk = onDiskByName.get('startIcon.png');
    if (foregroundOnDisk !== undefined && startIconOnDisk !== undefined
        && !foregroundOnDisk.equals(startIconOnDisk)) {
        warn('build-icons: FAIL foreground.png and startIcon.png are not byte-identical (sha256 '
            + sha256(foregroundOnDisk) + ' vs ' + sha256(startIconOnDisk) + '); the start icon is the '
            + 'padded foreground with nothing behind it (CRD 0004 §3), so they are one file');
        failures += 1;
    }

    const layeredOnDisk = readIfThere(layout.layeredImageJson, warn, 'layered_image.json');
    if (layeredOnDisk === null) {
        failures += 1;
    } else if (layeredOnDisk.toString('utf8').replace(/\r\n/g, '\n') !== set.layeredImage) {
        warn('build-icons: FAIL layered_image.json differs from the manifest ADR 0018 §接线 1 pins: '
            + JSON.stringify(layeredOnDisk.toString('utf8')));
        failures += 1;
    } else {
        log('build-icons: ok   layered_image.json ' + layeredOnDisk.length + ' bytes sha256 '
            + sha256(layeredOnDisk));
    }

    if (failures > 0) {
        warn('build-icons: check FAILED - ' + failures + ' of the outputs differ. Run '
            + '`node compatibility/build/build-icons.mjs` to rewrite them, and commit the result with '
            + 'the reason');
        return 1;
    }
    log('build-icons: check ok - the committed files are the set this source derives');
    return 0;
}

/** One decoded-pixel comparison, naming the first pixel that differs so the report is actionable. */
function firstPixelDifference(what, onDisk, derived) {
    let actual;
    let expected;
    try {
        actual = decodePng(onDisk);
        expected = decodePng(derived);
    } catch (error) {
        return what + ' could not be read as a PNG: ' + error.message;
    }
    if (actual.width !== expected.width || actual.height !== expected.height) {
        return what + ' is ' + actual.width + 'x' + actual.height + ', the derivation is '
            + expected.width + 'x' + expected.height;
    }
    for (let i = 0; i < expected.rgba.length; i += 4) {
        if (actual.rgba[i] !== expected.rgba[i] || actual.rgba[i + 1] !== expected.rgba[i + 1]
            || actual.rgba[i + 2] !== expected.rgba[i + 2] || actual.rgba[i + 3] !== expected.rgba[i + 3]) {
            const x = (i / 4) % expected.width;
            const y = Math.floor((i / 4) / expected.width);
            return what + ' differs at pixel (' + x + ',' + y + '): on disk ['
                + [actual.rgba[i], actual.rgba[i + 1], actual.rgba[i + 2], actual.rgba[i + 3]].join(',')
                + '], derived [' + [expected.rgba[i], expected.rgba[i + 1], expected.rgba[i + 2],
                expected.rgba[i + 3]].join(',') + ']';
        }
    }
    return null;
}

function readIfThere(path, warn, what) {
    if (!existsSync(path)) {
        warn('build-icons: FAIL ' + what + ' is missing (' + path + ')');
        return null;
    }
    return readFileSync(path);
}

function writeFile(path, bytes) {
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, bytes);
}

// ---------------------------------------------------------------------------
// command line
// ---------------------------------------------------------------------------

const isEntryPoint = process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isEntryPoint) {
    // `main` returns the code; setting it here rather than exiting keeps the last line of output from
    // being lost - and the last line is the report somebody is copying into the evidence file.
    process.exitCode = main({ argv: process.argv.slice(2) });
}
