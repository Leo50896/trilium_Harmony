// T-02 DoD 10 — the refusal set: four PNGs outside the decoder subset, four runs that write nothing.
//
// The paragraph this case exists to make checkable, in the task row's words: `node
// compatibility/build/build-icons.mjs --check` exits 0; a 16-bit, an interlaced, a colour type 0 and a
// colour type 4 fixture are each fed to the tool once -> each exits 1, each prints the four IHDR fields
// it read, and **no half file is written**. The module's own header says why that last clause is there:
// "a half-written icon set is worse than none, because the next build cannot tell it from a good one".
//
// What this case does, and how it differs from `case-01`, on purpose:
//
//   - it runs the **shipped command line as a child process** (`node .../build-icons.mjs`, no
//     arguments, `process.execPath`), not `main()` with an injected `layout`. `main` is a function that
//     a case can call with any object it likes; the entry point at the bottom of the file - which
//     resolves `repoRoot` from its **own location** and sets `process.exitCode` - is what the DoD names
//     and what a person would run. The two are only the same thing if the wiring between them is right,
//     and nothing in `case-01` proves the wiring;
//   - all **four** refusals go through that entry point. `case-01` proves two of them (16-bit and
//     interlaced) through `main()` and rejects colour types 0/4 one layer lower, at `readPngHeader`.
//     A subset check that is only enforced in the header function is exactly the shape this case is
//     looking for: the CLI path is the one the build uses;
//   - it proves "nothing written" as **byte identity of the two output directories**, not as "the files
//     are absent". Those are different statements: the directories here are populated with the
//     repository's real committed bytes before the run, so a writer that truncates, rewrites or
//     re-encodes one of them and then fails - leaving a file that exists, is valid PNG, and is the
//     wrong picture - passes an existence check and fails this one;
//   - the fixtures are this case's own, built from the PNG spec with its own CRC/chunk writer and its
//     own IHDR reader, and the four fields printed by the refusal are compared against what that
//     reader finds in the fixture bytes. So the expected numbers are not copied from the product and
//     not copied from the fixture builder's arguments: they are read back out of the file that was fed
//     in.
//
// Each fixture is otherwise a **complete, valid PNG** - correct CRC on every chunk, a real IDAT holding
// the whole raster, an IEND - so the only thing wrong with it is the one property that must be refused.
// A truncated file would also exit 1, and this case must not be able to pass for that reason.
//
// The temp tree. `iconLayout()` derives every path from the script's own location, so a copy of the
// script at `<tmp>/compatibility/build/build-icons.mjs` reads and writes only inside `<tmp>`. Each run
// gets its own tree holding: the script, the source at the one path the CLI reads (the fixture), and
// the five files a successful run would overwrite (the repository's real committed bytes). Nothing in
// the repository is written by any of this; the trees are made with `mkdtempSync` and removed in a
// `finally`.
//
// The one piece of machinery that exists only for showing this case can go red: `QA_BUILD_ICONS_SCRIPT`
// points the case at a **patched copy** of the script, outside the repository, so the red below can be
// produced without editing the product file. It is unset in every normal run, and nothing else in the
// file reads the environment.
//
// What this case does NOT prove: that upstream's real 1024x1024 logo still decodes (case-01 and the
// `--check` half below), that the derived geometry is right (case-03), or that `--check` can fail on a
// damaged pixel (`case-01`, temp tree). Here `--check` is judged on the repository exactly as the DoD
// words it: exit 0, five files compared, nothing written.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
    copyFileSync,
    existsSync,
    mkdirSync,
    mkdtempSync,
    readFileSync,
    readdirSync,
    rmSync,
    statSync,
    writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { deflateSync } from 'node:zlib';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, '..', '..', '..');

/** Where the script lives, relative to the tree root it derives everything else from. */
const SCRIPT_RELATIVE = join('compatibility', 'build', 'build-icons.mjs');
const REPO_SCRIPT = join(repoRoot, SCRIPT_RELATIVE);
/** The repository's own script, unless a patched copy outside the tree was named for the red proof. */
const SCRIPT = process.env.QA_BUILD_ICONS_SCRIPT || REPO_SCRIPT;

/** The source the CLI reads when it is given no arguments - `iconLayout()`'s `sourcePng`. */
const UPSTREAM_RELATIVE = join('Trilium-0.107.0', 'Trilium-0.107.0', 'apps', 'desktop',
    'electron-forge', 'app-icon', 'png', '1024x1024.png');
const UPSTREAM_SOURCE = join(repoRoot, UPSTREAM_RELATIVE);

const MEDIA_RELATIVE = join('AppScope', 'resources', 'base', 'media');

/** Every file a successful run of the command writes. They are the "before" picture of the output. */
const OUTPUT_RELATIVES = [
    join(MEDIA_RELATIVE, 'foreground.png'),
    join(MEDIA_RELATIVE, 'background.png'),
    join(MEDIA_RELATIVE, 'startIcon.png'),
    join(MEDIA_RELATIVE, 'layered_image.json'),
    join('docs', 'store', 'icon-1024.png'),
];

/** The two output directories the zero-writes clause is about: together they hold all five outputs. */
const OUTPUT_DIRECTORIES = [
    { label: 'AppScope/resources/base/media', relative: MEDIA_RELATIVE },
    { label: 'docs/store', relative: join('docs', 'store') },
];

/** The five names `--check` prints one `ok` line for, in the shape its report uses. */
const CHECKED_NAMES = [
    'foreground.png',
    'background.png',
    'startIcon.png',
    'docs/store/icon-1024.png',
    'layered_image.json',
];

// ---------------------------------------------------------------------------
// fixtures: PNG bytes this case writes itself
// ---------------------------------------------------------------------------

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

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

/**
 * A complete PNG: signature, IHDR, one deflated IDAT holding every scanline with filter type 0, IEND.
 *
 * `rows` is one array of byte values per scanline, already in the pixel layout the colour type and bit
 * depth imply, with no filter byte. Two IDAT chunks are written (split on an odd boundary) because a
 * multi-IDAT file is the normal case for a real PNG, and a fixture that only ever exercises the
 * one-chunk path leaves the "concatenate before inflating" rule untested - which matters here only in
 * that a fixture which breaks two rules at once cannot say which one was refused.
 */
function pngFixture({ width, height, bitDepth, colorType, interlace, rows }) {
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

    const raw = [];
    for (let y = 0; y < height; y += 1) {
        const row = rows[y];
        assert.ok(Array.isArray(row), 'fixture row ' + y + ' is missing');
        raw.push(0, ...row);
    }
    const deflated = deflateSync(Buffer.from(raw));
    const cut = Math.max(1, Math.floor(deflated.length / 2));
    chunks.push(pngChunk('IDAT', deflated.subarray(0, cut)));
    chunks.push(pngChunk('IDAT', deflated.subarray(cut)));
    chunks.push(pngChunk('IEND', Buffer.alloc(0)));

    return Buffer.concat(chunks);
}

/** `height` fresh scanlines of `width * bytesPerPixel` bytes, each from `pixelBytes`, repeated. */
function raster(height, width, pixelBytes, value) {
    const pixel = Array.isArray(value) ? value : new Array(pixelBytes).fill(value);
    const row = [];
    for (let x = 0; x < width; x += 1) {
        row.push(...pixel);
    }
    const rows = [];
    for (let y = 0; y < height; y += 1) {
        rows.push([...row]);
    }
    return rows;
}

/**
 * The IHDR fields, read here from the raw bytes by the PNG specification's layout: 8 signature bytes,
 * then a chunk length, then the chunk type, then the 13 IHDR data bytes whose first four fields are
 * width, height, bit depth and colour type, and whose last one is the interlace method.
 *
 * Written out rather than imported from the module under test on purpose: the whole point of the
 * assertion below is that the fields the refusal prints are the fields **in the file**, and reading
 * them back through the code that is supposed to print them would make the two agree by construction.
 */
function readFixtureHeader(buffer) {
    assert.deepEqual([...buffer.subarray(0, 8)], [...PNG_SIGNATURE],
        'the fixture builder did not write a PNG signature');
    assert.equal(buffer.toString('latin1', 12, 16), 'IHDR',
        'the fixture builder did not put IHDR first');
    return {
        width: buffer.readUInt32BE(16),
        height: buffer.readUInt32BE(20),
        bitDepth: buffer[24],
        colorType: buffer[25],
        interlace: buffer[28],
    };
}

/**
 * The four shapes the pipeline must refuse, each refused for exactly one reason.
 *
 * The sizes are deliberately unalike - 8x8, 8x4, 6x5, 9x3 - so that no two fixtures share a width with
 * a height, and width differs from height in every one of them. A refusal that read width for height, or
 * that printed some other file's dimensions, therefore cannot pass by coincidence.
 *
 * The interlaced one is opaque throughout, which is what makes it the fixture that a reader with no
 * interlace check **accepts**: it decodes, it derives, and it writes a picture. That is what the red
 * proof in the report is built on.
 */
const REFUSALS = [
    {
        label: '16-bit RGBA (bitDepth 16)',
        header: { width: 8, height: 8, bitDepth: 16, colorType: 6, interlace: 0 },
        bytes: () => pngFixture({
            width: 8, height: 8, bitDepth: 16, colorType: 6, interlace: 0,
            rows: raster(8, 8, 8, 0x40),
        }),
        reason: /bitDepth\D{0,4}16\b/,
    },
    {
        label: 'interlaced RGBA (interlace 1)',
        header: { width: 8, height: 4, bitDepth: 8, colorType: 6, interlace: 1 },
        bytes: () => pngFixture({
            width: 8, height: 4, bitDepth: 8, colorType: 6, interlace: 1,
            rows: raster(4, 8, 4, [10, 20, 30, 255]),
        }),
        reason: /interlace\D{0,4}1\b/,
    },
    {
        label: 'greyscale (colorType 0)',
        header: { width: 6, height: 5, bitDepth: 8, colorType: 0, interlace: 0 },
        bytes: () => pngFixture({
            width: 6, height: 5, bitDepth: 8, colorType: 0, interlace: 0,
            rows: raster(5, 6, 1, 0x80),
        }),
        reason: /colorType\D{0,4}0\b/,
    },
    {
        label: 'greyscale + alpha (colorType 4)',
        header: { width: 9, height: 3, bitDepth: 8, colorType: 4, interlace: 0 },
        bytes: () => pngFixture({
            width: 9, height: 3, bitDepth: 8, colorType: 4, interlace: 0,
            rows: raster(3, 9, 2, [0x80, 0xff]),
        }),
        reason: /colorType\D{0,4}4\b/,
    },
];

// ---------------------------------------------------------------------------
// the temp tree, its snapshot, and the child process
// ---------------------------------------------------------------------------

function sha256(buffer) {
    return createHash('sha256').update(buffer).digest('hex');
}

/**
 * One directory's contents as a sorted list of `relative/path|file|sha256` and `relative/path|dir`.
 *
 * Directories are listed as well as files, because a run that created an empty output directory has
 * still changed the tree a later build would find. The list is compared as a whole, so a file that
 * appeared and one that disappeared are the same defect here: the directory is not what it was.
 */
function snapshotDirectory(root) {
    const entries = [];
    const walk = (directory, prefix) => {
        for (const name of readdirSync(directory).sort()) {
            const path = join(directory, name);
            const relative = prefix === '' ? name : prefix + '/' + name;
            const stats = statSync(path);
            if (stats.isDirectory()) {
                entries.push(relative + '|dir');
                walk(path, relative);
            } else {
                entries.push(relative + '|file|' + sha256(readFileSync(path)));
            }
        }
    };
    if (existsSync(root)) {
        walk(root, '');
    }
    return entries;
}

/** Both output directories, as one comparable object. */
function snapshotOutputs(tree) {
    const snapshot = {};
    for (const directory of OUTPUT_DIRECTORIES) {
        snapshot[directory.label] = snapshotDirectory(join(tree, directory.relative));
    }
    return snapshot;
}

function copyInto(tree, from, relative) {
    const to = join(tree, relative);
    mkdirSync(dirname(to), { recursive: true });
    copyFileSync(from, to);
}

/**
 * A throwaway tree the copied script will treat as its repository, returned with its one output
 * directory populated by the repository's real committed bytes.
 *
 * `mkdtempSync` makes the directory with an unguessable name; `source` is the only thing in the tree
 * that is this case's own, and it lands at the exact path `iconLayout()` reads so the command can be
 * run with no arguments at all.
 */
function buildTree(fixture) {
    const tree = mkdtempSync(join(tmpdir(), 'crew-M2-10-icons-'));
    try {
        assert.ok(existsSync(SCRIPT), 'the script this case runs is missing: ' + SCRIPT
            + (process.env.QA_BUILD_ICONS_SCRIPT
                ? ' (named by QA_BUILD_ICONS_SCRIPT, so a red run is expected to name a copy)'
                : ' - the task row owns `compatibility/build/build-icons.mjs`'));
        copyInto(tree, SCRIPT, SCRIPT_RELATIVE);
        for (const relative of OUTPUT_RELATIVES) {
            const source = join(repoRoot, relative);
            assert.ok(existsSync(source), 'the committed output this case compares against is missing: '
                + relative + ' (' + source + '). "The output directory is byte-identical" needs the real '
                + 'bytes to be there before the refused run');
            copyInto(tree, source, relative);
        }
        const sourcePath = join(tree, UPSTREAM_RELATIVE);
        mkdirSync(dirname(sourcePath), { recursive: true });
        writeFileSync(sourcePath, fixture);
        return tree;
    } catch (error) {
        rmSync(tree, { recursive: true, force: true });
        throw error;
    }
}

/** Runs the copied script as a child process, the way a person runs it, and returns what it said. */
function runCli(tree, script, argv) {
    const result = spawnSync(process.execPath, [script, ...argv], { cwd: tree, encoding: 'utf8' });
    assert.equal(result.error, undefined, 'the child process could not be started: '
        + (result.error && result.error.message));
    assert.notEqual(result.status, null, 'the child process was killed by a signal instead of exiting; '
        + 'stdout ' + JSON.stringify(result.stdout) + ', stderr ' + JSON.stringify(result.stderr));
    return {
        status: result.status,
        stdout: result.stdout ?? '',
        stderr: result.stderr ?? '',
        output: (result.stdout ?? '') + (result.stderr ?? ''),
    };
}

/**
 * The four IHDR fields the refusal must print, plus `interlace`, pulled out of that one message.
 *
 * `null` means the field is not in the output at all, which is a different failure from printing the
 * wrong number - and both are failures, so nothing here has a default.
 */
function readPrintedHeader(text) {
    const printed = {};
    for (const field of ['width', 'height', 'bitDepth', 'colorType', 'interlace']) {
        const match = new RegExp('\\b' + field + '\\s*=\\s*(\\d+)').exec(text);
        printed[field] = match === null ? null : Number(match[1]);
    }
    return printed;
}

// ---------------------------------------------------------------------------
// 1. the four refusals, through the shipped entry point
// ---------------------------------------------------------------------------

for (const entry of REFUSALS) {
    test('T-02 DoD 10: the ' + entry.label + ' source — exit 1, the IHDR it read, nothing written', () => {
        const fixture = entry.bytes();

        // Self-check of this case's own reader before it judges anyone: if these disagree, the reader
        // is wrong and every assertion below it is measuring the wrong numbers.
        assert.deepEqual(readFixtureHeader(fixture), entry.header,
            'this case\'s own IHDR reader disagrees with the fixture builder - fix the reader before '
            + 'reading anything into the result below');

        const tree = buildTree(fixture);
        try {
            const before = snapshotOutputs(tree);
            const run = runCli(tree, join(tree, SCRIPT_RELATIVE), []);
            const after = snapshotOutputs(tree);

            assert.equal(run.status, 1,
                'the ' + entry.label + ' source must be refused with exit 1: the pipeline decodes '
                + '8-bit, non-interlaced colour types 2/3/6 only, and a command that exits 0 for a '
                + 'picture it cannot decode is a green that proves nothing. It exited ' + run.status
                + ' and said: ' + JSON.stringify(run.output));

            // The four fields, compared against the bytes of the file that was fed in - not against the
            // numbers this file passed to the fixture builder.
            const expected = readFixtureHeader(fixture);
            const printed = readPrintedHeader(run.output);
            for (const field of ['width', 'height', 'bitDepth', 'colorType']) {
                assert.equal(printed[field], expected[field],
                    'the refusal for the ' + entry.label + ' source must print the ' + field + ' it '
                    + 'read: the file says ' + expected[field] + ', the output says ' + printed[field]
                    + '. "Unsupported" without "what I saw" sends the next reader back to a hexdump. '
                    + 'It said: ' + JSON.stringify(run.output));
            }
            assert.equal(printed.interlace, expected.interlace,
                'and it must print the interlace method it read (' + expected.interlace + '): it is the '
                + 'field that separates two of the four refusals. It said: ' + JSON.stringify(run.output));
            assert.match(run.output, /PNG not supported/,
                'the run must refuse the header, not fail somewhere later for another reason: '
                + JSON.stringify(run.output));
            assert.match(run.output, entry.reason,
                'the refusal must name the property that made it, not just "unsupported": '
                + JSON.stringify(run.output));

            // Not "the files are absent" but "the directories are what they were". The five committed
            // bytes were put there before the run, so a writer that rewrote one of them - even to a
            // valid PNG of the wrong picture - is caught here and by nothing else in this case.
            assert.deepEqual(after, before,
                'a refused run must not touch the output directories: a half-written icon set cannot be '
                + 'told from a good one by the next build, which is why the derivation finishes before '
                + 'the first write. The tree differed after the ' + entry.label + ' source');

            // The other reading of the same fact: the write loop never ran, so nobody can argue the
            // bytes came back the same by luck.
            assert.doesNotMatch(run.stdout, /build-icons: wrote /,
                'the run must not reach its write loop for a source it refused; stdout was '
                + JSON.stringify(run.stdout));
        } finally {
            rmSync(tree, { recursive: true, force: true });
        }
    });
}

// ---------------------------------------------------------------------------
// 2. `--check` on the repository itself
// ---------------------------------------------------------------------------

test('T-02 DoD 10: --check on the repository exits 0, compares all five files, and writes nothing', () => {
    // `--check` derives the set from the source and compares it against what is committed. The source
    // is upstream's logo, and `.gitignore:3` excludes that tree, so a checkout that never fetched it
    // cannot run this half at all. That is not a pass and not a skip: it reddens and says what to do,
    // which is the policy `qa/gaps.md` G31 already records for every check that needs an ignored input
    // (the alternative - a green with no comparison behind it - is exactly the shape this job keeps
    // finding).
    assert.ok(existsSync(UPSTREAM_SOURCE),
        '`node compatibility/build/build-icons.mjs --check` cannot be checked here: the source it '
        + 'derives from is missing (' + UPSTREAM_RELATIVE + '). That tree is git-ignored, so a checkout '
        + 'that never fetched it does not have it. Run `node compatibility/build/build-hap.mjs` once - '
        + 'it fetches upstream - and run this case again. (qa/gaps.md G31: a missing ignored input is a '
        + 'red with an instruction, not a skipped check.)');

    const before = snapshotOutputs(repoRoot);
    const run = runCli(repoRoot, REPO_SCRIPT, ['--check']);
    const after = snapshotOutputs(repoRoot);

    assert.equal(run.status, 0,
        '`node compatibility/build/build-icons.mjs --check` must exit 0 on the committed set. The DoD '
        + 'names this exact command, and it is the only check in the job that can say the five files in '
        + 'the tree are the set upstream derives. It exited ' + run.status + ' and said: '
        + JSON.stringify(run.output));

    assert.match(run.output, /build-icons: check ok/,
        'a green `--check` must say so; the report is what the evidence file quotes: '
        + JSON.stringify(run.output));
    for (const name of CHECKED_NAMES) {
        assert.match(run.output, new RegExp('build-icons: ok\\s+' + name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')),
            '`--check` must report ' + name + ' as compared. Exit 0 with fewer than five `ok` lines is a '
            + 'comparison that forgot a file, which is the shape of green this job keeps finding. It '
            + 'said: ' + JSON.stringify(run.output));
    }
    assert.doesNotMatch(run.output, /\bFAIL\b/,
        'a run that exits 0 must not also print a failure line: ' + JSON.stringify(run.output));

    assert.deepEqual(after, before,
        '`--check` compares; it must write nothing, so the two output directories must be byte-identical '
        + 'after it, exactly as after the four refusals');
});
