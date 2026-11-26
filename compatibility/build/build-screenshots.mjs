#!/usr/bin/env node
/**
 * The three store screenshots: a plan of five numbers, and a crop that only consumes them.
 *
 * PRD v5 MH8 asks for "截图清单与拍摄脚本（3-10 张，1080x1920）" and M3 DoD 3 for at least three real
 * screenshots - the tree screen, a note, and the About page. The phone this job has is a
 * 1320x2232 screen at density 3 with a 440 CSS px viewport, so the store's 1080x1920 is a different
 * shape: the capture has to be scaled down until its HEIGHT is 1920, and what is then left over in
 * width is cropped evenly off both sides.
 *
 * ## The five numbers
 *
 * All of them are in scaled coordinates, and every one is a formula:
 *
 *   scale        = 1920 / 2232                   = 0.860215
 *   scaledWidth  = ceil(1320 x 1920 / 2232)      = 1136
 *   scaledHeight = 1920
 *   cropX        = floor((1136 - 1080) / 2)      = 28
 *   cropY        = floor((1920 - 1920) / 2)      = 0
 *
 * `planShots()` answers them and nothing else does any arithmetic: `renderShot()` receives the plan
 * and uses `scale`, `scaledWidth`, `scaledHeight`, `cropX` and `cropY` as they are. That split is the
 * point - the five numbers are printed, pasted into `docs/store/screenshots.md` and checked by
 * `qa/store-ready/T-09/case-01-shot-geometry.test.mjs`, so a pixel step that recomputed them would be
 * a second, unreviewed copy of the same arithmetic.
 *
 * ## Why cropping 28 px off each side is allowed at all
 *
 * 28 scaled px = 28 / 0.860215 = 32.55 source px = 32.55 / 3 = 10.85 CSS px, and the same figure
 * comes out of the viewport: 440 x 28 / 1136 = 10.845 CSS px. What sits inside those 10.85 CSS px on
 * the tree screen is the expand/collapse handle - `.tn-tree-toggle`, a 44 CSS px square
 * (`57-mobile-tree.css:49-62`, `compatibility/spec/tokens.json` `tree.toggle-size`); the title glyphs
 * start about 13 CSS px from the row's left edge, so 13 - 10.85 = 2.15 CSS px of margin are left
 * between the crop line and the first glyph. The hard condition on the other side: a screen that has
 * text, a border or a colour block inside its leftmost 11 CSS px may not be cropped at all, and 10.85
 * is under 11. That condition is a rule about which screens may be shot this way, so it is written in
 * `docs/store/screenshots.md` and checked by the case, not applied by this script - the script is
 * handed a file that is already the right screen.
 *
 * ## PNG, not JPEG, and one honest limitation
 *
 * The pixel step decodes PNG only. It can, because this device writes PNG: `screencap` is not present
 * (`/bin/sh: screencap: inaccessible or not found`) while `snapshot_display -t png -f <path>` writes a
 * true PNG - IHDR 1320x2232, 8 bits, colour type 6, non-interlaced. Both device commands are in
 * `docs/store/screenshots.md`. A baseline-JPEG decoder would therefore be dead code in the shipping
 * path and could only be tested against a fixture, so it is not shipped: `readImageSize()` still
 * RECOGNISES a JPEG (the SOF segment, which the task's DoD asks for), and the command refuses a JPEG
 * out loud instead of pretending - one printed line, exit 1, no half-written file.
 *
 * ## What is refused, and why the bytes are printed
 *
 * Only two shapes are recognised: a PNG IHDR and a JPEG SOF. Anything else - a WebP, a GIF, a file
 * whose header stops in the middle - is refused with the hex of its **first 8 bytes** and the words
 * `expected PNG or JPEG`, because the person holding that file can see a `52 49 46 46` (RIFF) and
 * knows what happened, while "invalid image" would leave them guessing. Nothing is written on a
 * refusal: a half-written PNG in `docs/store/screenshots/` cannot be told from a real screenshot.
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { deflateSync, inflateSync } from 'node:zlib';

/** The device the shots are taken on (the task row's Inputs line, measured on 8AZUT26915005580). */
export const DEVICE = {
    serial: '8AZUT26915005580',
    width: 1320,
    height: 2232,
    density: 3,
    viewportCssPx: 440,
    sideSafeAreaPx: 0
};

/** The size the store accepts (AGC screenshot spec). */
export const STORE = { width: 1080, height: 1920 };

/**
 * The five numbers, planned for the capture this job has.
 *
 * `scale` is rounded to six decimal places because that is how it is quoted (0.860215); the pixel
 * step uses that value as given, and at 0.86 the rounding moves nothing by a whole pixel.
 *
 * The plan is a function of the capture size, not a table: a 1440x2560 capture scales by 0.75 and its
 * 1080-wide result needs no crop at all (`cropX = 0`). That is what makes the five numbers reviewable
 * arithmetic instead of five constants somebody could pin by accident.
 */
export function planShots(source = { width: DEVICE.width, height: DEVICE.height }, target = STORE) {
    const scale = Math.round((target.height / source.height) * 1e6) / 1e6;
    const scaledWidth = Math.ceil(source.width * target.height / source.height);
    const scaledHeight = target.height;
    const cropX = Math.floor((scaledWidth - target.width) / 2);
    const cropY = Math.floor((scaledHeight - target.height) / 2);
    return {
        sourceWidth: source.width,
        sourceHeight: source.height,
        targetWidth: target.width,
        targetHeight: target.height,
        scale,
        scaledWidth,
        scaledHeight,
        cropX,
        cropY
    };
}

/** The box taken out of the scaled image: the five numbers again, as a rectangle. */
export function cropBox(plan) {
    return {
        x: plan.cropX,
        y: plan.cropY,
        width: plan.targetWidth,
        height: plan.targetHeight
    };
}

// ---------------------------------------------------------------------------
// reading a header: PNG IHDR and JPEG SOF, and nothing else
// ---------------------------------------------------------------------------

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

/** The markers that carry a frame header: C0-C3, C5-C7, C9-CB, CD-CF (C4/DHT, C8/JPG, CC/DAC do not). */
function isStartOfFrame(marker) {
    return marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc;
}

function hexOfFirstEightBytes(buffer) {
    return [...buffer.subarray(0, 8)].map((byte) => byte.toString(16).toUpperCase().padStart(2, '0')).join(' ');
}

/**
 * The refusal every unrecognised header gets. The first eight bytes are printed because they name the
 * format to anyone who has seen one: `52 49 46 46` is RIFF (WebP here), `89 50 4E 47` is a PNG whose
 * rest is missing, `47 49 46 38` is a GIF.
 */
function refuseHeader(buffer, detail) {
    return new Error('build-screenshots: first 8 bytes ' + hexOfFirstEightBytes(buffer) + ': expected PNG '
        + 'or JPEG (' + detail + ')');
}

/**
 * Answers `{ format, width, height }` for the two shapes this pipeline recognises.
 *
 * It reads headers only - no decoding - so it is also the cheap re-check after a shot has been
 * written: "is this really a PNG, and is it really 1080x1920".
 */
export function readImageSize(buffer) {
    if (buffer.length >= PNG_SIGNATURE.length && buffer.subarray(0, PNG_SIGNATURE.length).equals(PNG_SIGNATURE)) {
        if (buffer.length < 24) {
            throw refuseHeader(buffer, 'the PNG header is ' + buffer.length + ' bytes, and width/height need 24');
        }
        const chunkType = buffer.toString('latin1', 12, 16);
        if (chunkType !== 'IHDR') {
            throw refuseHeader(buffer, 'the first PNG chunk is `' + chunkType + '`, not IHDR');
        }
        return { format: 'png', width: buffer.readUInt32BE(16), height: buffer.readUInt32BE(20) };
    }

    if (buffer.length >= 2 && buffer[0] === 0xff && buffer[1] === 0xd8) {
        let offset = 2;
        while (offset + 2 <= buffer.length) {
            if (buffer[offset] !== 0xff) {
                throw refuseHeader(buffer, 'the JPEG marker stream is broken at byte ' + offset);
            }
            const marker = buffer[offset + 1];
            offset += 2;
            if (marker === 0xff || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd8)) {
                continue; // fill byte, TEM, or a restart/start marker: no length field
            }
            if (marker === 0xd9) {
                break; // end of image, and no frame header was seen
            }
            if (offset + 2 > buffer.length) {
                throw refuseHeader(buffer, 'the JPEG segment at byte ' + offset + ' has no length field');
            }
            const length = buffer.readUInt16BE(offset);
            if (isStartOfFrame(marker)) {
                if (offset + 7 > buffer.length) {
                    throw refuseHeader(buffer, 'the JPEG frame header is truncated');
                }
                return {
                    format: 'jpeg',
                    width: buffer.readUInt16BE(offset + 5),
                    height: buffer.readUInt16BE(offset + 3)
                };
            }
            offset += length;
        }
        throw refuseHeader(buffer, 'no JPEG frame header (SOF) was found');
    }

    if (buffer.length < 8) {
        throw refuseHeader(buffer, 'only ' + buffer.length + ' bytes, too few to name a format');
    }
    throw refuseHeader(buffer, 'neither a PNG signature nor a JPEG start-of-image');
}

// ---------------------------------------------------------------------------
// PNG in, PNG out (8 bits, colour type 6 - RGBA - non-interlaced)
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
 * `{ width, height, rgba }` out of an 8-bit RGBA PNG (IHDR colour type 6) - the shape this device
 * writes. Anything else is refused by name instead of being decoded into the wrong colours: colour
 * types 2 (RGB) and 3 (palette) are not shipped here because no capture this pipeline opens carries
 * them, and `build-icons.mjs` already owns palette decoding for the upstream icon.
 */
export function decodePng(buffer) {
    const size = readImageSize(buffer);
    if (size.format !== 'png') {
        throw new Error('build-screenshots: decodePng() was given a ' + size.format + ', not a PNG');
    }

    let offset = 8;
    let width = 0;
    let height = 0;
    let sawHeader = false;
    const data = [];
    while (offset + 8 <= buffer.length) {
        const length = buffer.readUInt32BE(offset);
        const type = buffer.toString('latin1', offset + 4, offset + 8);
        const body = buffer.subarray(offset + 8, offset + 8 + length);
        if (type === 'IHDR') {
            width = body.readUInt32BE(0);
            height = body.readUInt32BE(4);
            const bitDepth = body[8];
            const colorType = body[9];
            const interlace = body[12];
            if (bitDepth !== 8 || colorType !== 6 || interlace !== 0) {
                throw new Error('build-screenshots: this PNG is bitDepth ' + bitDepth + ', colorType '
                    + colorType + ', interlace ' + interlace + '; only 8-bit type 6 (RGBA) non-interlaced '
                    + 'is decoded here, which is what the device writes');
            }
            sawHeader = true;
        } else if (type === 'IDAT') {
            data.push(Buffer.from(body));
        } else if (type === 'IEND') {
            break;
        }
        offset += 12 + length;
    }
    if (!sawHeader || width === 0 || height === 0) {
        throw new Error('build-screenshots: the PNG has no IHDR or no image data');
    }

    const channels = 4;
    const raw = inflateSync(Buffer.concat(data));
    const stride = width * channels;
    const pixels = Buffer.alloc(width * height * channels);
    for (let y = 0; y < height; y += 1) {
        const filter = raw[y * (stride + 1)];
        const row = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1));
        const previous = y === 0 ? Buffer.alloc(stride) : pixels.subarray((y - 1) * stride, y * stride);
        for (let index = 0; index < stride; index += 1) {
            const left = index >= channels ? pixels[y * stride + index - channels] : 0;
            const up = previous[index];
            const upLeft = index >= channels ? previous[index - channels] : 0;
            let value = row[index];
            if (filter === 1) {
                value += left;
            } else if (filter === 2) {
                value += up;
            } else if (filter === 3) {
                value += (left + up) >> 1;
            } else if (filter === 4) {
                const estimate = left + up - upLeft;
                const toLeft = Math.abs(estimate - left);
                const toUp = Math.abs(estimate - up);
                const toUpLeft = Math.abs(estimate - upLeft);
                value += toLeft <= toUp && toLeft <= toUpLeft ? left : (toUp <= toUpLeft ? up : upLeft);
            } else if (filter !== 0) {
                throw new Error('build-screenshots: row ' + y + ' uses filter type ' + filter + ', which is '
                    + 'not one of the five PNG filters');
            }
            pixels[y * stride + index] = value & 0xff;
        }
    }

    return { width, height, rgba: pixels };
}

/** An opaque-free RGBA PNG, filter type 0 on every row, one `IDAT`. */
export function encodePng(width, height, rgba) {
    const stride = width * 4;
    const raw = Buffer.alloc(height * (stride + 1));
    for (let y = 0; y < height; y += 1) {
        raw[y * (stride + 1)] = 0;
        rgba.copy(raw, y * (stride + 1) + 1, y * stride, (y + 1) * stride);
    }
    const header = Buffer.alloc(13);
    header.writeUInt32BE(width, 0);
    header.writeUInt32BE(height, 4);
    header[8] = 8;
    header[9] = 6;
    header[10] = 0;
    header[11] = 0;
    header[12] = 0;
    return Buffer.concat([
        PNG_SIGNATURE,
        pngChunk('IHDR', header),
        pngChunk('IDAT', deflateSync(raw, { level: 9 })),
        pngChunk('IEND', Buffer.alloc(0))
    ]);
}

/**
 * The span of source pixels one output pixel covers along one axis, with the weight each of them
 * contributes. Weights are the overlap lengths in source pixels, so a downscale by 0.86 mixes whole
 * neighbours instead of picking one of them: nearest-neighbour would make 18 px text shimmer, and
 * every second title glyph would lose a column.
 */
function axisSpans(sourceLength, scaledLength, scale) {
    const spans = [];
    for (let index = 0; index < scaledLength; index += 1) {
        const from = index / scale;
        const to = (index + 1) / scale;
        const first = Math.max(0, Math.floor(from));
        const last = Math.min(sourceLength - 1, Math.ceil(to) - 1);
        const parts = [];
        let total = 0;
        for (let source = first; source <= last; source += 1) {
            const weight = Math.min(to, source + 1) - Math.max(from, source);
            if (weight > 0) {
                parts.push([source, weight]);
                total += weight;
            }
        }
        if (parts.length === 0) {
            parts.push([Math.min(sourceLength - 1, Math.max(0, Math.floor(from))), 1]);
            total = 1;
        }
        spans.push({ parts, total });
    }
    return spans;
}

/**
 * Scale by the plan's `scale` to `scaledWidth` x `scaledHeight`, then take the plan's box out of it.
 *
 * Both numbers are READ from the plan. This function does no arithmetic of its own on the geometry:
 * no `1920 / 2232`, no `(scaledWidth - 1080) / 2`. Changing the plan changes this answer, which is
 * what makes the geometry reviewable in one place.
 */
export function renderShot(source, plan) {
    const decoded = decodePng(source);
    const { scaledWidth, scaledHeight, scale } = plan;

    const xSpans = axisSpans(decoded.width, scaledWidth, scale);
    const ySpans = axisSpans(decoded.height, scaledHeight, scale);
    const scaled = Buffer.alloc(scaledWidth * scaledHeight * 4);
    for (let y = 0; y < scaledHeight; y += 1) {
        const ySpan = ySpans[y];
        for (let x = 0; x < scaledWidth; x += 1) {
            const xSpan = xSpans[x];
            let red = 0;
            let green = 0;
            let blue = 0;
            let alpha = 0;
            for (const [sourceY, yWeight] of ySpan.parts) {
                const row = sourceY * decoded.width;
                for (const [sourceX, xWeight] of xSpan.parts) {
                    const weight = xWeight * yWeight;
                    const offset = (row + sourceX) * 4;
                    red += decoded.rgba[offset] * weight;
                    green += decoded.rgba[offset + 1] * weight;
                    blue += decoded.rgba[offset + 2] * weight;
                    alpha += decoded.rgba[offset + 3] * weight;
                }
            }
            const weight = xSpan.total * ySpan.total;
            const out = (y * scaledWidth + x) * 4;
            scaled[out] = Math.round(red / weight);
            scaled[out + 1] = Math.round(green / weight);
            scaled[out + 2] = Math.round(blue / weight);
            scaled[out + 3] = Math.round(alpha / weight);
        }
    }

    const box = cropBox(plan);
    if (box.x < 0 || box.y < 0 || box.x + box.width > scaledWidth || box.y + box.height > scaledHeight) {
        throw new Error('build-screenshots: the crop box ' + box.width + 'x' + box.height + ' at ('
            + box.x + ',' + box.y + ') does not fit the ' + scaledWidth + 'x' + scaledHeight
            + ' scaled image. A box that only partly fits means the plan and the picture disagree, and '
            + 'clamping it would write a smaller PNG that looks like a success');
    }
    const width = box.width;
    const height = box.height;
    const cropped = Buffer.alloc(width * height * 4);
    for (let y = 0; y < height; y += 1) {
        scaled.copy(cropped, y * width * 4, ((y + box.y) * scaledWidth + box.x) * 4,
            ((y + box.y) * scaledWidth + box.x + width) * 4);
    }
    return encodePng(width, height, cropped);
}

// ---------------------------------------------------------------------------
// command line
// ---------------------------------------------------------------------------

function usage(log) {
    log('build-screenshots: usage: node compatibility/build/build-screenshots.mjs <capture.png> <out.png>');
    log('build-screenshots:        node compatibility/build/build-screenshots.mjs --plan');
}

function describePlan(plan) {
    return [
        'scale=' + plan.scale,
        'scaledWidth=' + plan.scaledWidth,
        'scaledHeight=' + plan.scaledHeight,
        'cropX=' + plan.cropX,
        'cropY=' + plan.cropY
    ].join(' ');
}

/**
 * `main({ argv, log, warn })` -> exit code. One printed line per step, so the run can be pasted into
 * the evidence file; a refusal is one line and no file.
 */
export function main({ argv, log = console.log, warn = console.error } = {}) {
    if (argv.length === 1 && argv[0] === '--plan') {
        const plan = planShots();
        log('build-screenshots: ' + plan.sourceWidth + 'x' + plan.sourceHeight + ' -> '
            + plan.targetWidth + 'x' + plan.targetHeight);
        log('build-screenshots: ' + describePlan(plan));
        return 0;
    }
    if (argv.length !== 2) {
        usage(warn);
        return 1;
    }

    const [sourcePath, outputPath] = argv;
    let source;
    try {
        source = readFileSync(sourcePath);
    } catch (error) {
        warn('build-screenshots: cannot read ' + sourcePath + ': ' + error.message);
        return 1;
    }

    try {
        const size = readImageSize(source);
        log('build-screenshots: source ' + sourcePath + ' is a ' + size.format.toUpperCase() + ' '
            + size.width + 'x' + size.height);
        if (size.format !== 'png') {
            warn('build-screenshots: this pipeline decodes PNG only, and ' + sourcePath + ' is a '
                + size.format.toUpperCase() + '. The device writes a PNG with '
                + '`snapshot_display -t png -f <path>` (see docs/store/screenshots.md); '
                + 'nothing was written to ' + outputPath);
            return 1;
        }

        const plan = planShots();
        if (size.width !== plan.sourceWidth || size.height !== plan.sourceHeight) {
            warn('build-screenshots: ' + sourcePath + ' is ' + size.width + 'x' + size.height
                + ', but the plan is written for ' + plan.sourceWidth + 'x' + plan.sourceHeight
                + ' - the crop of ' + plan.cropX + ' px per side was measured on that screen');
            return 1;
        }

        const shot = renderShot(source, plan);
        // Belt and braces, before anything touches the disk: the file this command is about to write
        // has to BE the PNG the store asked for. A render that came back a different size is a defect
        // in the plan or in the pixel step, and a wrong-size screenshot on disk is one a reviewer
        // cannot tell from a good one.
        const written = readImageSize(shot);
        if (written.format !== 'png' || written.width !== plan.targetWidth
            || written.height !== plan.targetHeight) {
            warn('build-screenshots: the render came back as ' + written.format.toUpperCase() + ' '
                + written.width + 'x' + written.height + ', not PNG ' + plan.targetWidth + 'x'
                + plan.targetHeight + '; nothing was written to ' + outputPath);
            return 1;
        }
        mkdirSync(dirname(resolve(outputPath)), { recursive: true });
        writeFileSync(outputPath, shot);
        log('build-screenshots: wrote ' + outputPath + ': ' + written.format.toUpperCase() + ' '
            + written.width + 'x' + written.height + ', ' + shot.length + ' bytes');
        log('build-screenshots: ' + describePlan(plan));
        return 0;
    } catch (error) {
        warn(error.message);
        return 1;
    }
}

const isEntryPoint = process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isEntryPoint) {
    // `main` answers the code; setting it instead of exiting keeps the last line of output from being
    // lost - and the last line is the one that gets pasted into the evidence file.
    process.exitCode = main({ argv: process.argv.slice(2) });
}

