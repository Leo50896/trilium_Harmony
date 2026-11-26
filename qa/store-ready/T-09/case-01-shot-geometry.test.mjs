// Case T-09 - three store screenshots at 1080x1920 out of a 1320x2232 phone, and a crop that has to
// stay inside the tree row's 44px handle.
//
// PRD v5 MH8 ("截图清单与拍摄脚本，3-10 张，1080x1920") and M3 DoD 3 ("至少 3 张 1080x1920 截图，内容
// 真实（树屏、笔记、关于页）"). The task row splits that into five numbers, one pixel step, one refusal
// rule and three real files, and this case exists so each of those can be seen going green or red on
// its own.
//
// WHAT THE GEOMETRY IS, because every assertion below leans on it (all in SCALED coordinates - the
// device capture is 1320x2232 at density 3, the viewport is 440 CSS px wide):
//
//   scale         = 1920 / 2232                     = 0.860215   (height is what the store fixes)
//   scaledWidth   = ceil(1320 x 1920 / 2232)        = 1136
//   scaledHeight  = 1920
//   cropX         = floor((1136 - 1080) / 2)        = 28         (even split, both sides)
//   cropY         = floor((1920 - 1920) / 2)        = 0
//
// 28 output px on each side is the WHOLE reason this crop is allowed at all: those 28 px sit on the
// tree row's expand/collapse handle (`.tn-tree-toggle`, 44 CSS px square, `57-mobile-tree.css:49-62`,
// `compatibility/spec/tokens.json` `tree.toggle-size`), and the title glyphs start ~13 CSS px from the
// row's left edge. 28 / 0.860215 = 32.55 source px, / 3 = 10.85 CSS px, so 13 - 10.85 = 2.15 CSS px of
// margin stay between the crop line and the first glyph. Cross-check through the viewport:
// 440 x 28 / 1136 = 10.845 CSS px. The hard condition is the other side of the same number: if any one
// screen has text, a border or a colour block inside its leftmost 11 CSS px, that screen may not be
// cropped - 10.85 is under 11, and a crop that reached 11 would be eating something.
//
// WHAT THIS CASE PROVES, and how:
//   1. the five numbers are a formula, not a constant table: they are recomputed here from the three
//      device facts, and they have to agree with what `planShots()` answers;
//   2. the pixel step consumes those five numbers and recomputes nothing: `renderShot()` is driven with
//      an injected plan over a 4x4 fixture whose four quadrants are solid colours, so the answer that
//      comes back is checkable by hand - and a plan that says "scale 0.5" really does halve the image,
//      which would not happen if the step used 1920/2232 from a constant;
//   3. `readImageSize()` reads a PNG (IHDR) and a JPEG (SOF0) header and nothing else, and refuses a
//      WebP file and a truncated PNG with the hex of the first 8 bytes plus `expected PNG or JPEG` -
//      the CLI has to do the same AND leave no output file behind ("不写半个产物");
//   4. the three committed PNGs are what the store will receive: PNG, exactly 1080x1920, at most 5MB,
//      opaque, and not one flat colour (a blank crop would be a valid 1080x1920 PNG and a useless
//      screenshot - that is the failure this last check is for).
//
// WHAT IT DELIBERATELY DOES NOT PROVE:
//   - that the pixels are a picture of THIS device's tree screen, or that the demo notebook is not
//     personal content. Both are facts about the capture session and live in
//     `<job folder>/evidence/T-09-shots.md`, which is git-ignored - a suite that visits a phone stops
//     being a suite (`qa/gaps.md` G1: there is no on-device test module).
//   - that the crop is SAFE on the two screens it was not measured on. The 13 CSS px glyph offset is
//     measured on a depth-0 tree row; the note screen and the About page have no tree row at all, so
//     their left margin is a separately checked fact (the row's hard condition), recorded in
//     `docs/store/screenshots.md` and in the evidence, not asserted here.
//   - that a JPEG can be cropped. This pipeline decodes PNG only: `screencap` is not on this device and
//     `snapshot_display -t png` writes a real PNG (`screencap`/`snapshot_display` are named in
//     `docs/store/screenshots.md`). `readImageSize()` reads a JPEG header because the DoD asks it to
//     recognise that shape; the CLI says so out loud instead of half-writing a file.
//
// The module does not exist on the first run, so that run is `ERR_MODULE_NOT_FOUND` - the red this task
// starts from ("red: script absent"). Everything below becomes reachable once
// `compatibility/build/build-screenshots.mjs` is on disk.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { deflateSync, inflateSync } from 'node:zlib';

import { cropBox, planShots, readImageSize, renderShot } from '../../../compatibility/build/build-screenshots.mjs';

const scriptPath = fileURLToPath(new URL('../../../compatibility/build/build-screenshots.mjs', import.meta.url));
const screenshotsDirectory = fileURLToPath(new URL('../../../docs/store/screenshots/', import.meta.url));
const shotsDocPath = fileURLToPath(new URL('../../../docs/store/screenshots.md', import.meta.url));

// The three device facts the formulas are written on (the task row's Inputs line, measured on
// 8AZUT26915005580).
const DEVICE = { width: 1320, height: 2232, density: 3, viewportCssPx: 440, sideSafeAreaPx: 0 };

// The store's screenshot size.
const STORE = { width: 1080, height: 1920 };

// The store row's upload limit, in bytes ("三张各 ≤5MB").
const MAX_SHOT_BYTES = 5 * 1024 * 1024;

// Where the title glyphs start, measured from the row's left edge on a depth-0 tree row
// (`57-mobile-tree.css:29-62`, tokens `tree.toggle-size` = 44, glyph `font-size: 18px` centred in it).
const GLYPH_START_CSS_PX = 13;
// The hard condition: nothing may be cropped away inside the leftmost 11 CSS px of any screen.
const NO_CROP_BELOW_CSS_PX = 11;

// ---------------------------------------------------------------------------
// fixture writers - every fixture below is a real file of the format it claims
// ---------------------------------------------------------------------------

const CRC_TABLE = new Uint32Array(256).map((_, index) => {
    let value = index;
    for (let bit = 0; bit < 8; bit += 1) {
        value = (value & 1) === 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
    }
    return value >>> 0;
});

function crc32(buffer) {
    let crc = 0xffffffff;
    for (const byte of buffer) {
        crc = CRC_TABLE[(crc ^ byte) & 0xff] ^ (crc >>> 8);
    }
    return (crc ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
    const length = Buffer.alloc(4);
    length.writeUInt32BE(data.length, 0);
    const body = Buffer.concat([Buffer.from(type, 'latin1'), data]);
    const checksum = Buffer.alloc(4);
    checksum.writeUInt32BE(crc32(body), 0);
    return Buffer.concat([length, body, checksum]);
}

/**
 * A real 8-bit RGBA, non-interlaced PNG out of a raw RGBA buffer. Every row uses filter type 0, so the
 * fixture stays readable while `readImageSize` and `renderShot` still walk the format for real.
 */
function encodeFixturePng(width, height, rgba) {
    const stride = width * 4;
    const raw = Buffer.alloc(height * (stride + 1));
    for (let y = 0; y < height; y += 1) {
        raw[y * (stride + 1)] = 0;
        rgba.copy(raw, y * (stride + 1) + 1, y * stride, (y + 1) * stride);
    }
    const header = Buffer.alloc(13);
    header.writeUInt32BE(width, 0);
    header.writeUInt32BE(height, 4);
    header[8] = 8;   // bit depth
    header[9] = 6;   // colour type: RGBA
    header[10] = 0;  // deflate
    header[11] = 0;  // adaptive filtering
    header[12] = 0;  // not interlaced
    return Buffer.concat([
        Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
        pngChunk('IHDR', header),
        pngChunk('IDAT', deflateSync(raw, { level: 9 })),
        pngChunk('IEND', Buffer.alloc(0))
    ]);
}

/** A flat RGBA buffer of `width` x `height`, painted by `paint(x, y) -> [r, g, b, a]`. */
function paintRgba(width, height, paint) {
    const rgba = Buffer.alloc(width * height * 4);
    for (let y = 0; y < height; y += 1) {
        for (let x = 0; x < width; x += 1) {
            const [r, g, b, a] = paint(x, y);
            const offset = (y * width + x) * 4;
            rgba[offset] = r;
            rgba[offset + 1] = g;
            rgba[offset + 2] = b;
            rgba[offset + 3] = a;
        }
    }
    return rgba;
}

/**
 * The PNG filter predictors, written from the format's own definitions rather than from the module's
 * decoder: the whole point of the fixture below is that the two sides can disagree.
 */
function paethPredictor(left, up, upLeft) {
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
 * A real PNG whose scanlines use the filter types the caller asks for - one per row, in order. The
 * row bytes are written forward from the original pixels, so a decoder that undoes a filter wrongly
 * answers different pixels instead of round-tripping its own mistake.
 */
function encodeFixturePngWithFilters(width, height, rgba, filters) {
    const bpp = 4;
    const stride = width * bpp;
    const raw = Buffer.alloc(height * (stride + 1));
    for (let y = 0; y < height; y += 1) {
        const filter = filters[y];
        raw[y * (stride + 1)] = filter;
        const previous = y === 0 ? Buffer.alloc(stride) : rgba.subarray((y - 1) * stride, y * stride);
        for (let index = 0; index < stride; index += 1) {
            const left = index >= bpp ? rgba[y * stride + index - bpp] : 0;
            const up = previous[index];
            const upLeft = index >= bpp ? previous[index - bpp] : 0;
            let predicted = 0;
            if (filter === 1) {
                predicted = left;
            } else if (filter === 2) {
                predicted = up;
            } else if (filter === 3) {
                predicted = Math.floor((left + up) / 2);
            } else if (filter === 4) {
                predicted = paethPredictor(left, up, upLeft);
            }
            raw[y * (stride + 1) + 1 + index] = (rgba[y * stride + index] - predicted) & 0xff;
        }
    }
    const header = Buffer.alloc(13);
    header.writeUInt32BE(width, 0);
    header.writeUInt32BE(height, 4);
    header[8] = 8;
    header[9] = 6;
    header[10] = 0;
    header[11] = 0;
    header[12] = 0;
    const png = Buffer.concat([
        Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
        pngChunk('IHDR', header),
        pngChunk('IDAT', deflateSync(raw, { level: 9 })),
        pngChunk('IEND', Buffer.alloc(0))
    ]);
    return { png, raw };
}

/** The inflated scanlines of a PNG, filter byte included - read here, not through the module. */
function rawScanlines(pngBuffer) {
    let offset = 8;
    const parts = [];
    while (offset < pngBuffer.length) {
        const length = pngBuffer.readUInt32BE(offset);
        const type = pngBuffer.toString('latin1', offset + 4, offset + 8);
        if (type === 'IDAT') {
            parts.push(Buffer.from(pngBuffer.subarray(offset + 8, offset + 8 + length)));
        } else if (type === 'IEND') {
            break;
        }
        offset += 12 + length;
    }
    return inflatePngData(Buffer.concat(parts));
}

/** A header-shaped baseline JPEG: SOI, JFIF APP0, SOF0, EOI. Enough for a header reader, no pixels. */
function jpegHeaderFixture(width, height) {
    const app0 = Buffer.from([
        0xff, 0xe0, 0x00, 0x10,
        0x4a, 0x46, 0x49, 0x46, 0x00, // 'JFIF\0'
        0x01, 0x01,                   // version 1.1
        0x00,                         // units: none
        0x00, 0x01,                   // x density
        0x00, 0x01,                   // y density
        0x00, 0x00                    // no thumbnail
    ]);
    const sof0 = Buffer.alloc(2 + 2 + 15);
    sof0[0] = 0xff;
    sof0[1] = 0xc0;
    sof0.writeUInt16BE(17, 2);        // segment length: 8 fixed + 3 per component
    sof0[4] = 8;                      // precision
    sof0.writeUInt16BE(height, 5);
    sof0.writeUInt16BE(width, 7);
    sof0[9] = 3;                      // three components
    for (let component = 0; component < 3; component += 1) {
        sof0[10 + component * 3] = component + 1;
        sof0[11 + component * 3] = 0x22; // 2x2 sampling
        sof0[12 + component * 3] = 0;    // quantisation table
    }
    return Buffer.concat([
        Buffer.from([0xff, 0xd8]),
        app0,
        sof0,
        Buffer.from([0xff, 0xd9])
    ]);
}

const WEBP_FIXTURE = Buffer.concat([
    Buffer.from('RIFF', 'latin1'),
    Buffer.from([0x24, 0x00, 0x00, 0x00]),
    Buffer.from('WEBPVP8 ', 'latin1'),
    Buffer.alloc(24, 0x11)
]);

/** A PNG signature and nothing else: a header that exists and is cut off. */
const TRUNCATED_PNG_FIXTURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

function hexOfFirstEightBytes(buffer) {
    return [...buffer.subarray(0, 8)].map((byte) => byte.toString(16).toUpperCase().padStart(2, '0')).join(' ');
}

function withTempDirectory(run) {
    const root = mkdtempSync(join(tmpdir(), 'crew-T-09-shots-'));
    try {
        return run(root);
    } finally {
        rmSync(root, { recursive: true, force: true });
    }
}

function runCli(args) {
    const result = spawnSync(process.execPath, [scriptPath, ...args], { encoding: 'utf8' });
    return { status: result.status, output: (result.stdout ?? '') + (result.stderr ?? '') };
}

// `node:zlib` under another name, so the reader below is visibly independent of the module's own.
const inflatePngData = inflateSync;

// ---------------------------------------------------------------------------
// 1. the five numbers are a formula
// ---------------------------------------------------------------------------

test('T-09 DoD: the five numbers are the formulas, answered by planShots()', () => {
    const plan = planShots();

    // Recomputed here from the device facts, so a hard-coded table cannot pass: change 2232 and the
    // plan must move with it.
    const scale = Math.round((STORE.height / DEVICE.height) * 1e6) / 1e6;
    const scaledWidth = Math.ceil(DEVICE.width * STORE.height / DEVICE.height);
    const scaledHeight = STORE.height;
    const cropX = Math.floor((scaledWidth - STORE.width) / 2);
    const cropY = Math.floor((scaledHeight - STORE.height) / 2);

    assert.equal(plan.scale, scale,
        'planShots().scale is ' + plan.scale + ', not 1920/2232 rounded to 6 places (' + scale + '). The '
        + 'store fixes the HEIGHT at 1920, so the whole capture scales by 1920/2232 = 0.860215');
    assert.equal(plan.scale, 0.860215, 'the DoD names the value 0.860215 and planShots() answered ' + plan.scale);
    assert.equal(plan.scaledWidth, scaledWidth,
        'planShots().scaledWidth is ' + plan.scaledWidth + ', not ceil(1320 x 1920 / 2232) = ' + scaledWidth);
    assert.equal(plan.scaledWidth, 1136, 'the DoD names the value 1136 and planShots() answered ' + plan.scaledWidth);
    assert.equal(plan.scaledHeight, scaledHeight, 'planShots().scaledHeight is not the store height 1920');
    assert.equal(plan.cropX, cropX,
        'planShots().cropX is ' + plan.cropX + ', not floor((1136 - 1080) / 2) = ' + cropX
        + '. An even split is the point: 28 px are given up on EACH side, not all of them on one');
    assert.equal(plan.cropX, 28, 'the DoD names the value 28 and planShots() answered ' + plan.cropX);
    assert.equal(plan.cropY, cropY, 'planShots().cropY is not floor((1920 - 1920) / 2) = 0');
    assert.equal(plan.cropY, 0, 'the DoD names the value 0 and planShots() answered ' + plan.cropY);
    assert.equal(plan.sourceWidth, DEVICE.width, 'planShots() does not carry the capture width it was planned for');
    assert.equal(plan.sourceHeight, DEVICE.height, 'planShots() does not carry the capture height it was planned for');
    assert.equal(plan.targetWidth, STORE.width, 'planShots() does not carry the store width it was planned for');
    assert.equal(plan.targetHeight, STORE.height, 'planShots() does not carry the store height it was planned for');

    // The second input is the half a constant table cannot pass. A 1440x2560 capture (a 16:9 phone
    // shot at 3x) scales by exactly 0.75 and comes out 1080 wide, so it needs NO crop at all - the
    // same five formulas, five different numbers.
    const taller = planShots({ width: 1440, height: 2560 });
    assert.equal(taller.scale, 0.75,
        'planShots({width: 1440, height: 2560}).scale is ' + taller.scale + ', not 1920 / 2560 = 0.75. A '
        + 'plan that answers 0.860215 here is a table of constants, not the formula the DoD names');
    assert.equal(taller.scaledWidth, 1080,
        'planShots({width: 1440, height: 2560}).scaledWidth is ' + taller.scaledWidth
        + ', not ceil(1440 x 1920 / 2560) = 1080');
    assert.equal(taller.scaledHeight, 1920, 'the second plan does not scale to the store height 1920');
    assert.equal(taller.cropX, 0,
        'planShots({width: 1440, height: 2560}).cropX is ' + taller.cropX + ', not floor((1080 - 1080) / 2) = 0: '
        + 'that capture is already the store width and nothing is cropped');
    assert.equal(taller.cropY, 0, 'the second plan crops vertically: floor((1920 - 1920) / 2) = 0');
});

test('T-09 DoD: 28 output px is 32.5 source px is 10.85 CSS px, and 2.15 CSS px is left over', () => {
    const plan = planShots();
    const cropSidePx = plan.cropX;

    assert.equal(cropSidePx, plan.scaledWidth - plan.targetWidth - cropSidePx,
        'the crop is not symmetric: cropX is ' + plan.cropX + ' but the right side keeps '
        + (plan.scaledWidth - plan.targetWidth - plan.cropX) + ' scaled px. Both sides give up 28');

    // 28 scaled px -> source (device) px -> CSS px.
    const sourcePx = cropSidePx / plan.scale;
    assert.ok(Math.abs(sourcePx - 32.55) < 0.005,
        '28 scaled px come to ' + sourcePx.toFixed(3) + ' source px, not 28 / 0.860215 = 32.55');
    // The row names this figure as 32.5, which is 32.55 at one decimal place with the half dropped:
    // the exact value is 32.55, and a reader who needs the crop to be under a boundary is served by
    // the exact one. Both are written in docs/store/screenshots.md.
    assert.ok(Math.abs(sourcePx - 32.5) <= 0.06,
        'the source-pixel figure is ' + sourcePx.toFixed(3) + ', and the DoD names 32.5');

    const cssPx = sourcePx / DEVICE.density;
    assert.ok(Math.abs(cssPx - 10.85) < 0.005,
        '28 scaled px come to ' + cssPx.toFixed(4) + ' CSS px at density ' + DEVICE.density
        + ', not 32.55 / 3 = 10.85 - and 10.85 is the number the 44 px handle and the 11 px hard '
        + 'condition are written against');

    // The same number once more, through the viewport instead of through the scale: this is the
    // cross-check the row asks for, and it fails if the capture is not really 440 CSS px wide.
    const cssPxThroughViewport = DEVICE.viewportCssPx * cropSidePx / plan.scaledWidth;
    assert.ok(Math.abs(cssPxThroughViewport - cssPx) < 0.01,
        'the two routes to the crop width disagree: 28 / 0.860215 / 3 = ' + cssPx.toFixed(3)
        + ' CSS px but 440 x 28 / 1136 = ' + cssPxThroughViewport.toFixed(3) + ' CSS px');

    // 10.85 is what is taken; 11 is where the hard condition says "do not crop at all".
    const marginCssPx = GLYPH_START_CSS_PX - cssPx;
    assert.ok(Math.abs(marginCssPx - 2.15) < 0.01,
        'the glyph margin is ' + marginCssPx.toFixed(3) + ' CSS px, not 13 - 10.85 = 2.15');
    assert.ok(cssPx < NO_CROP_BELOW_CSS_PX,
        'the crop reaches ' + cssPx.toFixed(2) + ' CSS px from the left edge, and the hard condition only '
        + 'allows a crop while nothing sits inside the first ' + NO_CROP_BELOW_CSS_PX + ' CSS px');
});

test('T-09 DoD: cropBox() answers the 1080x1920 box the five numbers describe', () => {
    const plan = planShots();

    assert.deepEqual(cropBox(plan), { x: 28, y: 0, width: 1080, height: 1920 },
        'cropBox(planShots()) is not the 1080x1920 box at (28, 0) that the plan describes: '
        + JSON.stringify(cropBox(plan)));
});

// ---------------------------------------------------------------------------
// 2. the pixel step consumes the plan and recomputes nothing
// ---------------------------------------------------------------------------

test('T-09 DoD: all five PNG filter types survive the pixel step, checked against hand-computed bytes', () => {
    // Two pixels per row, five rows, one row per filter type: 0 None, 1 Sub, 2 Up, 3 Average, 4 Paeth.
    //
    // The last two rows are chosen so that the Paeth predictor really uses its three branches instead
    // of collapsing to `up` - the trap: with a near-identity fixture, a decoder whose Paeth always
    // answers `up` round-trips perfectly and proves nothing. For the second pixel of the Paeth row the
    // predictor is `left` on R (200), `up` on G (200) and `upLeft` on B (100), all worked out below.
    const pixels = [
        [[10, 20, 30, 255], [40, 50, 60, 255]],
        [[14, 24, 34, 255], [44, 54, 64, 255]],
        [[18, 28, 38, 255], [48, 58, 68, 255]],
        [[50, 50, 100, 255], [100, 200, 0, 255]],
        [[200, 100, 200, 255], [210, 190, 90, 255]]
    ];
    const rgba = paintRgba(2, 5, (x, y) => pixels[y][x]);
    const { png, raw } = encodeFixturePngWithFilters(2, 5, rgba, [0, 1, 2, 3, 4]);

    // The scanlines are pinned to values worked out BY HAND from the format definition, so the fixture
    // cannot carry the same mistake as the decoder under test. One row is 1 filter byte + 8 data bytes.
    const expectedScanlines = [
        0, 10, 20, 30, 255, 40, 50, 60, 255,                    // None
        1, 14, 24, 34, 255, 30, 30, 30, 0,                      // Sub: px1 - px0
        2, 4, 4, 4, 0, 4, 4, 4, 0,                              // Up: row2 - row1
        3, 41, 36, 81, 128, 51, 146, 172, 0,                    // Average: - floor((left + up) / 2)
        4, 150, 50, 100, 0, 10, 246, 246, 0                     // Paeth: left / up / upLeft
    ];
    assert.deepEqual([...rawScanlines(png)], expectedScanlines,
        'the fixture writer did not produce the scanlines the PNG format defines for these five filters. '
        + 'Until it does, this test cannot say anything about the decoder it feeds');

    // Identity plan: one source pixel per output pixel, so the answer must be the original pixels.
    const rendered = renderShot(png, {
        sourceWidth: 2, sourceHeight: 5,
        scale: 1, scaledWidth: 2, scaledHeight: 5,
        cropX: 0, cropY: 0,
        targetWidth: 2, targetHeight: 5
    });

    const { width, height, rgba: decoded } = decodePngForTest(rendered);
    assert.equal(width, 2, 'the identity render is not 2 px wide');
    assert.equal(height, 5, 'the identity render is not 5 px high');
    for (let y = 0; y < 5; y += 1) {
        for (let x = 0; x < 2; x += 1) {
            const offset = (y * width + x) * 4;
            assert.deepEqual([...decoded.subarray(offset, offset + 4)], pixels[y][x],
                'pixel ' + x + ',' + y + ' came back as ' + JSON.stringify([...decoded.subarray(offset, offset + 4)])
                + ' instead of ' + JSON.stringify(pixels[y][x]) + '. Every row of the fixture uses a different '
                + 'PNG filter (' + [0, 1, 2, 3, 4].join(', ') + '), so this is where a wrong Sub, Up, Average '
                + 'or Paeth shows up as shifted pixels in every screenshot');
        }
    }
});

test('T-09 DoD: a crop box that does not fit is a refusal, not a smaller PNG', () => {
    const source = encodeFixturePng(4, 4, paintRgba(4, 4, () => [90, 90, 90, 255]));

    assert.throws(() => renderShot(source, {
        sourceWidth: 4, sourceHeight: 4,
        scale: 1, scaledWidth: 4, scaledHeight: 4,
        cropX: 3, cropY: 0,
        targetWidth: 4, targetHeight: 4
    }), (error) => {
        assert.ok(error.message.includes('does not fit'),
            'the refusal does not say the box does not fit: ' + error.message);
        return true;
    }, 'renderShot() accepted a 4x4 box at x=3 on a 4 px wide image. Clamping that to 1 px would write '
        + 'a 1x4 PNG and exit 0 - a screenshot of the wrong size that nobody can tell from a real one');
});

test('T-09 DoD: the pixel step consumes the injected plan - it does not redo the arithmetic', () => {
    // Four quadrants of solid colour, so a half-scale answer is checkable without a reference image:
    //   top-left red, top-right green, bottom-left blue, bottom-right white.
    const source = encodeFixturePng(4, 4, paintRgba(4, 4, (x, y) => (
        y < 2 ? (x < 2 ? [255, 0, 0, 255] : [0, 255, 0, 255]) : (x < 2 ? [0, 0, 255, 255] : [255, 255, 255, 255])
    )));

    // Half scale gives 2x2, and keeping just the bottom-right pixel has to answer white. If the step
    // took its numbers from a constant instead of the plan, the answer would be neither 1x1 nor white.
    const quarter = renderShot(source, {
        sourceWidth: 4, sourceHeight: 4,
        scale: 0.5, scaledWidth: 2, scaledHeight: 2,
        cropX: 1, cropY: 1,
        targetWidth: 1, targetHeight: 1
    });

    const size = readImageSize(quarter);
    assert.equal(size.format, 'png', 'renderShot() did not answer a PNG');
    assert.equal(size.width, 1,
        'renderShot() with a 1x1 target answered ' + size.width + ' px wide, so the crop box is not what '
        + 'the plan says it is');
    assert.equal(size.height, 1, 'renderShot() with a 1x1 target answered ' + size.height + ' px high');

    const kept = decodePngForTest(quarter);
    assert.deepEqual([...kept.rgba.subarray(0, 4)], [255, 255, 255, 255],
        'the 1x1 render is ' + JSON.stringify([...kept.rgba.subarray(0, 4)]) + ' instead of the white '
        + 'bottom-right quadrant. The crop box is being taken from somewhere other than the plan');
});

test('T-09 DoD: a half-scale plan averages each source block, not the first pixel of it', () => {
    // One 4x4 source, and every 2x2 block is deliberately NOT uniform: its left column is 200 and its
    // right column is 100 on every channel. At scale 0.5 each output pixel covers exactly one 2x2
    // block, so an area average answers 150 - while nearest-neighbour answers 200 or 100 and goes red.
    // (Uniform quadrants would pass under nearest-neighbour as well, which is why they are not used.)
    const source = encodeFixturePng(4, 4, paintRgba(4, 4, (x) => {
        const level = x % 2 === 0 ? 200 : 100;
        return [level, level, level, 255];
    }));

    const halved = renderShot(source, {
        sourceWidth: 4, sourceHeight: 4,
        scale: 0.5, scaledWidth: 2, scaledHeight: 2,
        cropX: 0, cropY: 0,
        targetWidth: 2, targetHeight: 2
    });

    const { width, height, rgba } = decodePngForTest(halved);
    assert.equal(width, 2, 'the half-scale render is not 2 px wide');
    assert.equal(height, 2, 'the half-scale render is not 2 px high');
    for (let y = 0; y < 2; y += 1) {
        for (let x = 0; x < 2; x += 1) {
            const offset = (y * width + x) * 4;
            const got = [...rgba.subarray(offset, offset + 4)];
            // 200 and 100 are 100 apart, so one unit of slack cannot let a nearest-neighbour answer
            // through: it would be off by 50.
            for (const channel of [0, 1, 2]) {
                assert.ok(Math.abs(got[channel] - 150) <= 1,
                    'output pixel ' + x + ',' + y + ' channel ' + channel + ' is ' + got[channel]
                    + ', not the area average of its 2x2 block (200 / 100 columns -> 150). A '
                    + 'nearest-neighbour answer of 200 or 100 means the pixel step samples one source '
                    + 'pixel per output pixel instead of mixing the whole block');
            }
            assert.equal(got[3], 255, 'the half-scale render lost the alpha channel');
        }
    }
});

test('T-09 DoD: renderShot() keeps the pixels it was given when the plan is an identity', () => {
    const colours = [[10, 20, 30, 255], [200, 100, 50, 255], [1, 2, 3, 255], [250, 250, 250, 255]];
    const source = encodeFixturePng(2, 2, paintRgba(2, 2, (x, y) => colours[y * 2 + x]));

    const same = renderShot(source, {
        sourceWidth: 2, sourceHeight: 2,
        scale: 1, scaledWidth: 2, scaledHeight: 2,
        cropX: 0, cropY: 0,
        targetWidth: 2, targetHeight: 2
    });

    // Read the colours back out of the PNG this step wrote: unfilter, then compare pixel by pixel.
    const { width, height, rgba } = decodePngForTest(same);
    assert.equal(width, 2, 'the identity render changed the width');
    assert.equal(height, 2, 'the identity render changed the height');
    for (let index = 0; index < 4; index += 1) {
        const got = [...rgba.subarray(index * 4, index * 4 + 4)];
        assert.deepEqual(got, colours[index],
            'pixel ' + (index % 2) + ',' + Math.floor(index / 2) + ' came back as ' + JSON.stringify(got)
            + ' instead of ' + JSON.stringify(colours[index]) + ' - the decode/filter/encode round trip is '
            + 'not lossless, so every screenshot would be shifted');
    }
});

/**
 * A PNG reader for the assertions above: 8-bit, colour type 6, non-interlaced, filters 0-4. It is
 * written here rather than borrowed from the module, because a case that reads the module's output
 * with the module's own decoder proves only that the module agrees with itself.
 */
function decodePngForTest(buffer) {
    let offset = 8;
    let width = 0;
    let height = 0;
    const idat = [];
    while (offset < buffer.length) {
        const length = buffer.readUInt32BE(offset);
        const type = buffer.toString('latin1', offset + 4, offset + 8);
        const data = buffer.subarray(offset + 8, offset + 8 + length);
        if (type === 'IHDR') {
            width = data.readUInt32BE(0);
            height = data.readUInt32BE(4);
            assert.equal(data[8], 8, 'the written PNG is not 8 bits per channel');
            assert.equal(data[9], 6, 'the written PNG is not colour type 6 (RGBA)');
            assert.equal(data[12], 0, 'the written PNG is interlaced');
        } else if (type === 'IDAT') {
            idat.push(Buffer.from(data));
        } else if (type === 'IEND') {
            break;
        }
        offset += 12 + length;
    }
    const raw = inflatePngData(Buffer.concat(idat));
    const stride = width * 4;
    const rgba = Buffer.alloc(width * height * 4);
    for (let y = 0; y < height; y += 1) {
        const filter = raw[y * (stride + 1)];
        const row = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1));
        const previous = y === 0 ? Buffer.alloc(stride) : rgba.subarray((y - 1) * stride, y * stride);
        for (let index = 0; index < stride; index += 1) {
            const left = index >= 4 ? rgba[y * stride + index - 4] : 0;
            const up = previous[index];
            const upLeft = index >= 4 ? previous[index - 4] : 0;
            let value = row[index];
            if (filter === 1) {
                value += left;
            } else if (filter === 2) {
                value += up;
            } else if (filter === 3) {
                value += (left + up) >> 1;
            } else if (filter === 4) {
                const p = left + up - upLeft;
                const pa = Math.abs(p - left);
                const pb = Math.abs(p - up);
                const pc = Math.abs(p - upLeft);
                value += pa <= pb && pa <= pc ? left : (pb <= pc ? up : upLeft);
            }
            rgba[y * stride + index] = value & 0xff;
        }
    }
    return { width, height, rgba };
}

// ---------------------------------------------------------------------------
// 3. PNG and JPEG are recognised, anything else is refused with its own bytes
// ---------------------------------------------------------------------------

test('T-09 DoD: readImageSize() reads a PNG IHDR', () => {
    const png = encodeFixturePng(3, 2, paintRgba(3, 2, () => [0, 0, 0, 255]));

    const size = readImageSize(png);

    assert.equal(size.format, 'png', 'readImageSize() answered format ' + JSON.stringify(size.format) + ' for a PNG');
    assert.equal(size.width, 3, 'readImageSize() answered width ' + size.width + ' for a 3 px wide PNG');
    assert.equal(size.height, 2, 'readImageSize() answered height ' + size.height + ' for a 2 px tall PNG');
});

test('T-09 DoD: readImageSize() reads a JPEG SOF', () => {
    const jpeg = jpegHeaderFixture(1320, 2232);

    const size = readImageSize(jpeg);

    assert.equal(size.format, 'jpeg', 'readImageSize() answered format ' + JSON.stringify(size.format) + ' for a JPEG');
    assert.equal(size.width, 1320, 'readImageSize() answered width ' + size.width + ' for a 1320 px wide JPEG');
    assert.equal(size.height, 2232,
        'readImageSize() answered height ' + size.height + ' for a 2232 px tall JPEG. The height is the '
        + 'first of the two numbers in a SOF segment, right after the precision byte');
});

test('T-09 DoD: a WebP file is refused with the hex of its first 8 bytes', () => {
    const expectedHex = hexOfFirstEightBytes(WEBP_FIXTURE);

    assert.throws(() => readImageSize(WEBP_FIXTURE), (error) => {
        assert.ok(error.message.includes(expectedHex),
            'the refusal does not print the first 8 bytes as hex (' + expectedHex + '): ' + error.message);
        assert.ok(error.message.includes('expected PNG or JPEG'),
            'the refusal does not say `expected PNG or JPEG`: ' + error.message);
        return true;
    }, 'readImageSize() accepted a WebP file. Only the two shapes this pipeline can open - a PNG IHDR '
        + 'and a JPEG SOF - may be accepted; a WebP that slipped through would be decoded as if it were '
        + 'one of them');
});

test('T-09 DoD: a truncated PNG header is refused the same way', () => {
    const expectedHex = hexOfFirstEightBytes(TRUNCATED_PNG_FIXTURE);

    assert.throws(() => readImageSize(TRUNCATED_PNG_FIXTURE), (error) => {
        assert.ok(error.message.includes(expectedHex),
            'the refusal does not print the first 8 bytes as hex (' + expectedHex + '): ' + error.message);
        assert.ok(error.message.includes('expected PNG or JPEG'),
            'the refusal does not say `expected PNG or JPEG`: ' + error.message);
        return true;
    }, 'readImageSize() accepted a PNG that holds its signature and nothing else, so a truncated file '
        + 'would reach the pixel step and produce a broken shot');
});

test('T-09 DoD: the CLI refuses a WebP input, exits 1 and writes no half product', () => {
    withTempDirectory((root) => {
        const input = join(root, 'capture.webp');
        const output = join(root, 'out', '01-tree.png');
        writeFileSync(input, WEBP_FIXTURE);

        const run = runCli([input, output]);

        assert.equal(run.status, 1,
            'the command exited ' + run.status + ' for a WebP input. A format it cannot read is a refusal, '
            + 'not a crash and not a guess. Output:\n' + run.output);
        assert.ok(run.output.includes(hexOfFirstEightBytes(WEBP_FIXTURE)),
            'the command did not print the first 8 bytes of the refused file as hex:\n' + run.output);
        assert.ok(run.output.includes('expected PNG or JPEG'),
            'the command did not say `expected PNG or JPEG`:\n' + run.output);
        assert.equal(existsSync(output), false,
            'the command wrote ' + output + ' for a file it refused. "不写半个产物" - a half-written PNG in '
            + 'docs/store/screenshots/ is a screenshot nobody can tell from a real one');
    });
});

// ---------------------------------------------------------------------------
// 4. the real thing: the command on a capture shaped like this device's, and the three files shipped
// ---------------------------------------------------------------------------

test('T-09 DoD: the CLI turns a 1320x2232 PNG into a 1080x1920 PNG', () => {
    withTempDirectory((root) => {
        // Flat mid-grey, 1320x2232: the geometry is what this test is about, and a flat colour is what
        // makes the fixture cheap enough to build inside a suite.
        const capture = encodeFixturePng(DEVICE.width, DEVICE.height, paintRgba(DEVICE.width, DEVICE.height, () => [40, 44, 52, 255]));
        const input = join(root, 'capture.png');
        const output = join(root, 'shots', '01-tree.png');
        writeFileSync(input, capture);

        const run = runCli([input, output]);

        assert.equal(run.status, 0, 'the command exited ' + run.status + ' for a 1320x2232 PNG. Output:\n' + run.output);
        assert.equal(existsSync(output), true, 'the command exited 0 but wrote no ' + output);

        const written = readFileSync(output);
        const size = readImageSize(written);
        assert.equal(size.format, 'png', 'the command wrote something that is not a PNG');
        assert.equal(size.width, STORE.width,
            'the command wrote ' + size.width + ' px wide, not 1080 - the store wants exactly 1080x1920');
        assert.equal(size.height, STORE.height,
            'the command wrote ' + size.height + ' px high, not 1920');
        assert.ok(written.length <= MAX_SHOT_BYTES,
            'the command wrote ' + written.length + ' bytes, over the store limit of ' + MAX_SHOT_BYTES);
    });
});

test('T-09 DoD: the three shipped screenshots are PNG, exactly 1080x1920, under 5MB and not blank', () => {
    const shots = [
        { file: '01-tree.png', screen: 'the tree screen' },
        { file: '02-note.png', screen: 'a note open in the editor' },
        { file: '03-about.png', screen: 'the About page' }
    ];

    assert.equal(existsSync(shotsDocPath), true,
        'docs/store/screenshots.md does not exist, so nobody can retake these three shots');

    const digests = new Map();
    for (const shot of shots) {
        const path = join(screenshotsDirectory, shot.file);
        assert.equal(existsSync(path), true,
            'docs/store/screenshots/' + shot.file + ' (' + shot.screen + ') does not exist. PRD M3 DoD 3 '
            + 'asks for at least three real 1080x1920 screenshots: the tree screen, a note, and the About page');

        const bytes = readFileSync(path);
        const size = readImageSize(bytes);
        assert.equal(size.format, 'png', shot.file + ' is not a PNG');
        assert.equal(size.width, STORE.width, shot.file + ' is ' + size.width + ' px wide, not 1080');
        assert.equal(size.height, STORE.height, shot.file + ' is ' + size.height + ' px high, not 1920');

        const onDisk = statSync(path).size;
        assert.equal(onDisk, bytes.length, shot.file + ' changed size between two reads');
        assert.ok(onDisk <= MAX_SHOT_BYTES,
            shot.file + ' is ' + onDisk + ' bytes, over the 5MB the store accepts');
        assert.ok(onDisk > 10 * 1024,
            shot.file + ' is only ' + onDisk + ' bytes. A 1080x1920 PNG of a real screen is far bigger '
            + 'than that, so this is a stub or a flat fill, not a screenshot');

        // A flat fill would satisfy every size check above and would still be a useless screenshot, so
        // count distinct colours in a sampled grid: a real screen has text, borders and at least two
        // background shades.
        const { rgba } = decodePngForTest(bytes);
        const colours = new Set();
        for (let y = 0; y < STORE.height; y += 8) {
            for (let x = 0; x < STORE.width; x += 8) {
                const offset = (y * STORE.width + x) * 4;
                colours.add(rgba.readUInt32BE(offset));
            }
        }
        assert.ok(colours.size >= 30,
            shot.file + ' holds only ' + colours.size + ' distinct colours on an 8 px grid. That is a '
            + 'fill, not a picture of ' + shot.screen + ' - the wrong screen, or a capture taken while '
            + 'the app was still drawing');
        assert.equal(rgba[3], 255,
            shot.file + ' is not opaque at its top-left corner (alpha ' + rgba[3] + '), so the store '
            + 'would show it over its own background instead of the app');

        // The three have to be three DIFFERENT screens. Two byte-identical files would pass every check
        // above and would ship the same screen twice under two names.
        digests.set(shot.file, createHash('sha256').update(bytes).digest('hex'));
    }

    const byDigest = new Map();
    for (const [file, digest] of digests) {
        assert.equal(byDigest.has(digest), false,
            file + ' has the same sha256 as ' + byDigest.get(digest) + ' (' + digest.slice(0, 16) + '). '
            + 'The three screenshots are three different screens - the tree, an open note and the About '
            + 'page - so two identical files mean one shot was copied where another should have been taken');
        byDigest.set(digest, file);
    }
});

// ---------------------------------------------------------------------------
// 5. the document the reviewer follows has to carry the numbers it is judged on
// ---------------------------------------------------------------------------

test('T-09 DoD: screenshots.md carries the commands and every number the crop rests on', () => {
    const text = readFileSync(shotsDocPath, 'utf8');
    // Whitespace is flattened first: the Markdown wraps, and a check that cannot match a sentence
    // wrapped across two lines is a check that can never go red (the trap the row's own note names).
    const flat = text.replace(/\s+/g, ' ');

    const required = [
        ['snapshot_display', 'the capture command is not named'],
        ['hdc file recv', 'the command that pulls the file off the phone is not named'],
        ['build-screenshots.mjs', 'the scale-and-crop command is not named'],
        ['0.860215', 'scale'],
        ['1136', 'scaledWidth'],
        ['0.5914', 'the capture aspect ratio'],
        ['0.5625', 'the store aspect ratio (1080/1920)'],
        ['5.1%', 'how much wider the capture is than the store'],
        ['4.9%', 'how much of the scaled width is cropped away, both sides together'],
        ['2.46%', 'the share of one side'],
        ['32.5', 'the crop in source pixels, at one decimal place'],
        ['10.85', 'the crop in CSS pixels'],
        ['2.15', 'the margin left between the crop line and the first glyph'],
        ['11 CSS px', 'the hard condition: nothing inside the leftmost 11 CSS px may be cropped'],
        ['expected PNG or JPEG', 'the refusal rule for an unrecognised input'],
        ['01-tree', 'the first screenshot'],
        ['02-note', 'the second screenshot'],
        ['03-about', 'the third screenshot']
    ];

    for (const [needle, what] of required) {
        assert.ok(flat.includes(needle),
            'docs/store/screenshots.md never mentions `' + needle + '` (' + what + '). Every one of these '
            + 'is either a step the reader has to run or a number the crop decision is made of');
    }
});
