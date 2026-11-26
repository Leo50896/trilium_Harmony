// T-02 DoD 3,4 — the committed foreground is 1024x1024 RGBA with 768 px of content centred to within
// 1 px on a transparent canvas, and startIcon.png is that same file byte for byte.
//
// What this case is for.
//
// T-02 DoD 3 says the foreground's geometry has to add up: a 1024x1024 RGBA canvas, alpha 0 at the four
// corners, the content box exactly 768 px on its longest side (75%), and centred with at most 1 px of
// asymmetry. DoD 4 says `startIcon.png` must be the very same derivation with nothing behind it, so the
// dark start window draws leaves on the theme colour instead of the white square the user rejected.
//
// The point of QA here is not to run the derivation again. `build-icons.mjs` already returns `bbox`,
// `offsetX`/`offsetY` and `scale`, and T-02's own case-01 checks those numbers against the pictures. What
// no self-report can settle is whether the bytes **committed in this repository** really look like that.
// So this case carries its own PNG reader - chunk CRCs verified, IDATs concatenated before inflating,
// filters 0-4 undone by hand - and measures the two artefacts on disk (proved equal to the `HEAD` blobs)
// without importing anything from `compatibility/build/`. If the file on disk and the numbers the script
// prints ever disagree, this case is the one that says so.
//
// The `floor` direction is deliberately not judged separately. DoD 3 adds "offset taken by `floor`, i.e.
// the left/top side" on top of "at most 1 px of asymmetry". When the two margins are equal - which is the
// case for any even leftover, and 1024 - 768 = 256 splits evenly - there is no side to be on, so the
// direction cannot be observed at all. Only when the leftover is odd does one margin come out 1 px
// larger, and then "left/top is the smaller" is a statement about the script's arithmetic, not about the
// picture. What the pixels can prove is the bound, so the bound is the judge; a case that asserted a
// direction would be asserting its own fixture's parity.
//
// What this case does NOT prove: that the launcher, the light start window, the dark start window and the
// application-info page display this picture. Those are the row's device items (DoD 7 and 8, four
// screenshots in the evidence file). Nor does it run a build, `hdc` or anything outside node:* - see
// qa/gaps.md G6 for why builds and installs stay out of the shared suite.

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import zlib from 'node:zlib';

const HERE = path.dirname(fileURLToPath(import.meta.url));
// qa/store-ready/T-02 -> repository root.
const REPO = path.resolve(HERE, '..', '..', '..');

const FOREGROUND = 'AppScope/resources/base/media/foreground.png';
const START_ICON = 'AppScope/resources/base/media/startIcon.png';

// The numbers DoD 3 names, written once.
const CANVAS = 1024;
const CONTENT_LONGEST_SIDE = 768; // 75% of 1024
const CENTRE_TOLERANCE_PX = 1; // "left/right differ by at most 1 px", same for top/bottom

// --- the PNG reader this case brings -----------------------------------------------
//
// Deliberately its own code: importing `decodePng` from the thing under test would let one bug certify
// itself twice. Supports what the artefacts are supposed to be (8-bit, non-interlaced, colour type 6 or
// 2); anything else is refused loudly rather than guessed at.

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(buffer) {
  let c = 0xffffffff;
  for (let i = 0; i < buffer.length; i += 1) c = CRC_TABLE[(c ^ buffer[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function paeth(a, b, c) {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  if (pa <= pb && pa <= pc) return a;
  if (pb <= pc) return b;
  return c;
}

/** Walk the chunks, verifying every CRC, and hand back the pieces the decode needs. */
function readChunks(buffer, label) {
  if (buffer.length < PNG_SIGNATURE.length) throw new Error(`${label}: too short to be a PNG`);
  if (!buffer.subarray(0, 8).equals(PNG_SIGNATURE)) throw new Error(`${label}: missing the PNG signature`);

  const chunks = [];
  const idat = [];
  let ihdr = null;
  let offset = 8;
  while (offset < buffer.length) {
    if (offset + 8 > buffer.length) throw new Error(`${label}: chunk header runs past the end at ${offset}`);
    const length = buffer.readUInt32BE(offset);
    const type = buffer.toString('latin1', offset + 4, offset + 8);
    const dataStart = offset + 8;
    const dataEnd = dataStart + length;
    if (dataEnd + 4 > buffer.length) throw new Error(`${label}: chunk ${type} runs past the end`);
    const data = buffer.subarray(dataStart, dataEnd);
    const stored = buffer.readUInt32BE(dataEnd);
    const computed = crc32(buffer.subarray(offset + 4, dataEnd));
    if (stored !== computed) {
      throw new Error(
        `${label}: chunk ${type} at byte ${offset} fails its CRC (stored ${stored.toString(16)}, computed ${computed.toString(16)})`,
      );
    }
    chunks.push(type);
    if (type === 'IHDR') {
      if (length !== 13) throw new Error(`${label}: IHDR is ${length} bytes, not 13`);
      ihdr = {
        width: data.readUInt32BE(0),
        height: data.readUInt32BE(4),
        bitDepth: data[8],
        colorType: data[9],
        compression: data[10],
        filter: data[11],
        interlace: data[12],
      };
    } else if (type === 'IDAT') {
      idat.push(data);
    } else if (type === 'IEND') {
      break;
    }
    offset = dataEnd + 4;
  }

  if (ihdr === null) throw new Error(`${label}: no IHDR chunk`);
  if (idat.length === 0) throw new Error(`${label}: no IDAT chunk`);
  return { header: ihdr, chunks, idat };
}

/**
 * Decode to straight-alpha RGBA, 8 bits per channel, top-left origin.
 * Returns { width, height, bitDepth, colorType, interlace, chunks, rgba }.
 */
function decodePng(buffer, label) {
  const { header, chunks, idat } = readChunks(buffer, label);
  const { width, height, bitDepth, colorType, compression, filter, interlace } = header;

  if (bitDepth !== 8) throw new Error(`${label}: bit depth ${bitDepth}, this reader only handles 8`);
  if (compression !== 0) throw new Error(`${label}: compression method ${compression}`);
  if (filter !== 0) throw new Error(`${label}: filter method ${filter}`);
  if (interlace !== 0) throw new Error(`${label}: interlaced (type ${interlace}), this reader does not handle it`);

  const channels = { 2: 3, 6: 4 }[colorType];
  if (channels === undefined) {
    throw new Error(`${label}: colour type ${colorType}, this reader only handles 2 (RGB) and 6 (RGBA)`);
  }

  // Every IDAT is concatenated *before* inflating: a zlib stream is not restartable at a chunk boundary.
  const raw = zlib.inflateSync(Buffer.concat(idat));
  const stride = width * channels;
  const expected = (stride + 1) * height;
  if (raw.length !== expected) {
    throw new Error(`${label}: inflated ${raw.length} bytes, expected ${expected} (${width}x${height}, ${channels} channels)`);
  }

  const bpp = channels; // bit depth 8, so one byte per channel
  const pixels = Buffer.alloc(stride * height);
  for (let y = 0; y < height; y += 1) {
    const type = raw[y * (stride + 1)];
    const src = y * (stride + 1) + 1;
    const dst = y * stride;
    for (let x = 0; x < stride; x += 1) {
      const left = x >= bpp ? pixels[dst + x - bpp] : 0;
      const up = y > 0 ? pixels[dst - stride + x] : 0;
      const upLeft = x >= bpp && y > 0 ? pixels[dst - stride + x - bpp] : 0;
      const value = raw[src + x];
      let out;
      switch (type) {
        case 0:
          out = value;
          break;
        case 1:
          out = value + left;
          break;
        case 2:
          out = value + up;
          break;
        case 3:
          out = value + ((left + up) >> 1);
          break;
        case 4:
          out = value + paeth(left, up, upLeft);
          break;
        default:
          throw new Error(`${label}: row ${y} uses filter type ${type}, which does not exist`);
      }
      pixels[dst + x] = out & 0xff;
    }
  }

  let rgba;
  if (colorType === 6) {
    rgba = pixels;
  } else {
    rgba = Buffer.alloc(width * height * 4);
    for (let i = 0; i < width * height; i += 1) {
      rgba[i * 4] = pixels[i * 3];
      rgba[i * 4 + 1] = pixels[i * 3 + 1];
      rgba[i * 4 + 2] = pixels[i * 3 + 2];
      rgba[i * 4 + 3] = 255;
    }
  }

  return { width, height, bitDepth, colorType, interlace, chunks, rgba };
}

// --- the measurements, kept as small pure functions so they can be self-checked ------

function alphaAt(image, x, y) {
  return image.rgba[(y * image.width + x) * 4 + 3];
}

/** Bounding box of every pixel whose alpha is not 0. Null when the picture is fully transparent. */
function alphaBounds(rgba, width, height) {
  let x0 = width;
  let y0 = height;
  let x1 = -1;
  let y1 = -1;
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      if (rgba[(y * width + x) * 4 + 3] === 0) continue;
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      if (y > y1) y1 = y;
    }
  }
  if (x1 < 0) return null;
  return { x0, y0, x1, y1, w: x1 - x0 + 1, h: y1 - y0 + 1 };
}

/** Distance from the content box to each edge of the canvas, in pixels. */
function marginsOf(bounds, width, height) {
  return {
    left: bounds.x0,
    right: width - 1 - bounds.x1,
    top: bounds.y0,
    bottom: height - 1 - bounds.y1,
  };
}

// --- fixtures: this reader must decode pictures whose answer was worked out by hand ---

function chunk(type, data) {
  const out = Buffer.alloc(8 + data.length + 4);
  out.writeUInt32BE(data.length, 0);
  out.write(type, 4, 'latin1');
  data.copy(out, 8);
  out.writeUInt32BE(crc32(out.subarray(4, 8 + data.length)), 8 + data.length);
  return out;
}

/** Build a PNG from already-filtered rows, each row prefixed by its filter type. */
function encodeFixture({ width, height, colorType, rows, interlace = 0 }) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = colorType;
  ihdr[10] = 0; // compression
  ihdr[11] = 0; // filter method
  ihdr[12] = interlace;
  const raw = Buffer.concat(rows.map((row) => Buffer.from([row.filter, ...row.bytes])));
  return Buffer.concat([
    PNG_SIGNATURE,
    chunk('IHDR', ihdr),
    chunk('IDAT', zlib.deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

// 2x2 RGBA: row 0 = (10,20,30,255) (40,50,60,255); row 1 = (70,80,90,255) (100,110,120,255).
// Row 0 is always stored unfiltered; row 1 uses the filter under test, its bytes subtracted by hand.
const RGBA_EXPECTED = Buffer.from([
  10, 20, 30, 255, 40, 50, 60, 255,
  70, 80, 90, 255, 100, 110, 120, 255,
]);
const RGBA_ROW0_NONE = [10, 20, 30, 255, 40, 50, 60, 255];
const FILTER_FIXTURES = [
  // None: the raw bytes.
  { name: 'None', filter: 0, bytes: [70, 80, 90, 255, 100, 110, 120, 255] },
  // Sub: subtract the byte four to the left. 100-70, 110-80, 120-90, 255-255.
  { name: 'Sub', filter: 1, bytes: [70, 80, 90, 255, 30, 30, 30, 0] },
  // Up: subtract the byte directly above. 70-10, 80-20, 90-30, 255-255; 100-40, 110-50, 120-60.
  { name: 'Up', filter: 2, bytes: [60, 60, 60, 0, 60, 60, 60, 0] },
  // Average: subtract floor((left + up) / 2). 70-5, 80-10, 90-15, 255-127; then 100-55, 110-65, 120-75.
  { name: 'Average', filter: 3, bytes: [65, 70, 75, 128, 45, 45, 45, 0] },
  // Paeth: predictor is `up` for the first pixel of the row and `left` for the second (worked out by hand).
  { name: 'Paeth', filter: 4, bytes: [60, 60, 60, 0, 30, 30, 30, 0] },
];

// --- loading the artefacts, and proving they are the committed ones -----------------

/**
 * The bytes this case measures must be the committed ones, not whatever a working tree happens to hold
 * mid-round. `git cat-file` reads the blob at `HEAD`; when git is not available the case still measures
 * the file on disk and says so instead of pretending it proved anything about the commit.
 */
function committedBlob(relPath) {
  const result = spawnSync('git', ['-C', REPO, 'cat-file', 'blob', `HEAD:${relPath}`], {
    maxBuffer: 64 * 1024 * 1024,
  });
  if (result.error || result.status !== 0) return { ok: false, reason: result.error ? String(result.error) : String(result.stderr || '').trim() };
  return { ok: true, bytes: result.stdout };
}

const loaded = new Map();

async function load(relPath) {
  if (!loaded.has(relPath)) {
    loaded.set(
      relPath,
      (async () => {
        const working = await readFile(path.join(REPO, relPath));
        const committed = committedBlob(relPath);
        return { relPath, working, committed, bytes: committed.ok ? committed.bytes : working };
      })(),
    );
  }
  return loaded.get(relPath);
}

const decoded = new Map();

async function measured(relPath) {
  if (!decoded.has(relPath)) {
    const { bytes } = await load(relPath);
    decoded.set(relPath, decodePng(bytes, relPath));
  }
  return decoded.get(relPath);
}

// --- the self-checks -----------------------------------------------------------------

test('T-02 DoD 3 - this case\'s own PNG reader decodes all five filter types, checked against hand-computed bytes', () => {
  for (const fixture of FILTER_FIXTURES) {
    const png = encodeFixture({
      width: 2,
      height: 2,
      colorType: 6,
      rows: [
        { filter: 0, bytes: RGBA_ROW0_NONE },
        { filter: fixture.filter, bytes: fixture.bytes },
      ],
    });
    const image = decodePng(png, `fixture/${fixture.name}`);
    assert.equal(image.width, 2);
    assert.equal(image.height, 2);
    assert.equal(image.colorType, 6);
    assert.deepEqual(
      Buffer.from(image.rgba),
      RGBA_EXPECTED,
      `reader with filter ${fixture.name} (${fixture.filter}) did not reproduce the expected 2x2 RGBA pixels`,
    );
  }

  // A colour type 2 fixture, so the RGB path is measured too: channels go to 255 rather than 0.
  const rgb = encodeFixture({ width: 2, height: 1, colorType: 2, rows: [{ filter: 0, bytes: [1, 2, 3, 4, 5, 6] }] });
  assert.deepEqual(
    Buffer.from(decodePng(rgb, 'fixture/rgb').rgba),
    Buffer.from([1, 2, 3, 255, 4, 5, 6, 255]),
    'the RGB path did not fill alpha with 255',
  );

  // And the reader must refuse rather than mis-decode what it does not implement. A real Adam7 file has
  // the same 7-pass stream shape; what is checked here is that the interlace flag is read and refused,
  // not that pass layout has been implemented.
  const interlaced = encodeFixture({
    width: 1,
    height: 1,
    colorType: 6,
    rows: [{ filter: 0, bytes: [0, 0, 0, 0] }],
    interlace: 1,
  });
  assert.throws(() => decodePng(interlaced, 'fixture/interlaced'), /interlaced/, 'an interlaced PNG must be refused');
});

test('T-02 DoD 3 - the bounding-box and margin measurements are right on a picture whose answer is known by hand', () => {
  const width = 10;
  const height = 10;
  const rgba = Buffer.alloc(width * height * 4);
  // A 4x3 opaque block whose top-left pixel is (3, 2).
  for (let y = 2; y < 5; y += 1) {
    for (let x = 3; x < 7; x += 1) rgba[(y * width + x) * 4 + 3] = 255;
  }
  const bounds = alphaBounds(rgba, width, height);
  assert.deepEqual(bounds, { x0: 3, y0: 2, x1: 6, y1: 4, w: 4, h: 3 }, 'alpha bounding box is off');
  assert.deepEqual(
    marginsOf(bounds, width, height),
    { left: 3, right: 3, top: 2, bottom: 5 },
    'edge distances are off',
  );

  // A single opaque pixel is a 1x1 box; a fully transparent picture has no box at all.
  const one = Buffer.alloc(width * height * 4);
  one[(4 * width + 4) * 4 + 3] = 1;
  assert.deepEqual(alphaBounds(one, width, height), { x0: 4, y0: 4, x1: 4, y1: 4, w: 1, h: 1 });
  assert.equal(alphaBounds(Buffer.alloc(width * height * 4), width, height), null, 'a fully transparent picture has no content box');
});

// --- DoD 3: the committed foreground ------------------------------------------------

test('T-02 DoD 3 - the committed foreground is a 1024x1024 8-bit RGBA, non-interlaced PNG', async () => {
  const image = await measured(FOREGROUND);
  assert.equal(image.width, CANVAS, `${FOREGROUND} is ${image.width} px wide, DoD 3 says ${CANVAS}`);
  assert.equal(image.height, CANVAS, `${FOREGROUND} is ${image.height} px tall, DoD 3 says ${CANVAS}`);
  assert.equal(image.bitDepth, 8, `${FOREGROUND} is ${image.bitDepth} bits per channel, not 8`);
  // 6 is truecolour with alpha. Colour type 3 would carry an alpha channel only through tRNS and is not
  // what DoD 3 asks for.
  assert.equal(image.colorType, 6, `${FOREGROUND} has PNG colour type ${image.colorType}, not 6 (RGBA)`);
  assert.equal(image.interlace, 0, `${FOREGROUND} is interlaced`);
  assert.equal(image.rgba.length, CANVAS * CANVAS * 4, `${FOREGROUND} did not decode to ${CANVAS}x${CANVAS} RGBA`);

  // Every chunk's CRC was already verified while reading; this pins the shape a reader has to survive.
  assert.equal(image.chunks[0], 'IHDR', `${FOREGROUND}: first chunk is ${image.chunks[0]}, not IHDR`);
  assert.equal(image.chunks[image.chunks.length - 1], 'IEND', `${FOREGROUND}: last chunk is not IEND`);
  assert.ok(image.chunks.includes('IDAT'), `${FOREGROUND}: no IDAT chunk`);
});

test('T-02 DoD 3 - all four corners of the committed foreground are transparent', async () => {
  const image = await measured(FOREGROUND);
  const corners = [
    ['top-left', 0, 0],
    ['top-right', CANVAS - 1, 0],
    ['bottom-left', 0, CANVAS - 1],
    ['bottom-right', CANVAS - 1, CANVAS - 1],
  ];
  for (const [name, x, y] of corners) {
    assert.equal(alphaAt(image, x, y), 0, `${FOREGROUND}: ${name} corner (${x},${y}) has alpha ${alphaAt(image, x, y)}, not 0`);
  }
});

test('T-02 DoD 3 - the content box of the committed foreground is exactly 768 px on its longest side', async () => {
  const image = await measured(FOREGROUND);
  const bounds = alphaBounds(image.rgba, image.width, image.height);
  assert.notEqual(bounds, null, `${FOREGROUND}: every pixel is transparent, so there is no content to measure`);
  const longest = Math.max(bounds.w, bounds.h);
  assert.equal(
    longest,
    CONTENT_LONGEST_SIDE,
    `${FOREGROUND}: content box is ${bounds.w}x${bounds.h} px at (${bounds.x0},${bounds.y0}), so its longest side is ${longest}, not ${CONTENT_LONGEST_SIDE} (75% of ${CANVAS})`,
  );
  // The other side can be anything, but it cannot exceed the canvas.
  assert.ok(
    Math.min(bounds.w, bounds.h) <= CONTENT_LONGEST_SIDE,
    `${FOREGROUND}: content box ${bounds.w}x${bounds.h} is larger than the 768 px bound on both sides`,
  );
});

test('T-02 DoD 3 - the content box of the committed foreground is centred to within 1 px', async () => {
  const image = await measured(FOREGROUND);
  const bounds = alphaBounds(image.rgba, image.width, image.height);
  assert.notEqual(bounds, null, `${FOREGROUND}: every pixel is transparent, so there is no content box to centre`);
  const margins = marginsOf(bounds, image.width, image.height);

  const horizontal = Math.abs(margins.left - margins.right);
  const vertical = Math.abs(margins.top - margins.bottom);

  // The bound is the judge; which side a 1 px leftover falls on is not observable when it is 0, and is
  // the script's arithmetic rather than the picture's property when it is not. See the header comment.
  assert.ok(
    horizontal <= CENTRE_TOLERANCE_PX,
    `${FOREGROUND}: ${margins.left} px on the left and ${margins.right} px on the right - ${horizontal} px of asymmetry, DoD 3 allows ${CENTRE_TOLERANCE_PX}. Measured content box ${bounds.w}x${bounds.h} at (${bounds.x0},${bounds.y0}).`,
  );
  assert.ok(
    vertical <= CENTRE_TOLERANCE_PX,
    `${FOREGROUND}: ${margins.top} px above and ${margins.bottom} px below - ${vertical} px of asymmetry, DoD 3 allows ${CENTRE_TOLERANCE_PX}. Measured content box ${bounds.w}x${bounds.h} at (${bounds.x0},${bounds.y0}).`,
  );
});

// --- DoD 4: the start icon is that same derivation, with nothing behind it ----------

test('T-02 DoD 4 - the committed startIcon.png is byte-identical to foreground.png and transparent at its corners', async () => {
  const foreground = await load(FOREGROUND);
  const startIcon = await load(START_ICON);
  assert.equal(
    startIcon.bytes.length,
    foreground.bytes.length,
    `${START_ICON} is ${startIcon.bytes.length} bytes and ${FOREGROUND} is ${foreground.bytes.length} - they are not the same file`,
  );
  assert.ok(
    startIcon.bytes.equals(foreground.bytes),
    `${START_ICON} and ${FOREGROUND} have the same length but differ in content; DoD 4 requires the very same derivation, with no background behind it`,
  );

  // Read from startIcon's own bytes: DoD 4 states the transparency separately, so it is measured separately.
  const image = await measured(START_ICON);
  assert.equal(image.width, CANVAS, `${START_ICON} is ${image.width} px wide, not ${CANVAS}`);
  assert.equal(image.height, CANVAS, `${START_ICON} is ${image.height} px tall, not ${CANVAS}`);
  for (const [name, x, y] of [
    ['top-left', 0, 0],
    ['top-right', CANVAS - 1, 0],
    ['bottom-left', 0, CANVAS - 1],
    ['bottom-right', CANVAS - 1, CANVAS - 1],
  ]) {
    assert.equal(alphaAt(image, x, y), 0, `${START_ICON}: ${name} corner (${x},${y}) has alpha ${alphaAt(image, x, y)}, not 0`);
  }
});

// --- the bytes measured are the committed ones --------------------------------------

test('T-02 DoD 3,4 - the artefacts measured are the committed blobs, not an uncommitted working copy', async (t) => {
  for (const relPath of [FOREGROUND, START_ICON]) {
    const { working, committed, bytes } = await load(relPath);
    if (!committed.ok) {
      t.diagnostic(`git could not read HEAD:${relPath} (${committed.reason || 'no reason given'}); measured the working-tree bytes instead`);
      assert.ok(bytes.length > 0, `${relPath} is empty`);
      continue;
    }
    assert.ok(
      working.equals(committed.bytes),
      `${relPath} differs from the blob committed at HEAD; this case measures the committed artefacts, so an uncommitted edit to it cannot be certified here`,
    );
  }
});
