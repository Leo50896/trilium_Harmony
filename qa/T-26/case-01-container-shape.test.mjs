// T-26 case 1 …?the shape of a Trilium backup file.
//
// DoD 1 asks for "a backup file, taken off the device with `hdc`, its size and contents checked".
// The PM's wording suggested a zip (`PK` header); the product does not write a zip. It writes the
// upstream backup-container format (`packages/trilium-backup-container/src/format.ts` in the
// upstream tree this app is built from):
//
//   offset 0     20 bytes  ASCII "Trilium Notes Backup"   (MAGIC)
//   offset 20     1 byte   format version, 1 is the only one this reads; 0 is never valid
//   offset 21     8 bytes  little-endian u64: when the backup was taken, ms since the epoch
//   offset 29     1 byte   flags: bit0 compressed, bit1 encrypted, bits 2-7 reserved (must be 0)
//   offset 30     2 bytes  little-endian u16: header length (40 plain, 84 encrypted)
//   offset 32     8 bytes  little-endian u64: plaintext size, a hint
//   header end   payload   the wrapped database (here: a whole SQLite file)
//   payload end  32 bytes  SHA-256 over the payload exactly as stored
//                8 bytes   little-endian u64: plaintext size as counted while writing
//
// So the checks this case proves are the equivalent of the ones the DoD names …?non-empty, a
// recognisable header, listable contents …?and two the zip check could not have made: the trailer
// digest must match the payload, and the payload must start with the SQLite file magic.
//
// What it proves: the validator below (shared with the evidence run through
// `qa/T-26/container.mjs`) accepts a well-formed container and REJECTS each way one can be wrong.
// A validator that cannot fail is not a check, which is why every rejection below has a case.
//
// Red first: when this file was written `container.mjs` did not exist, so the import stopped the
// run with ERR_MODULE_NOT_FOUND; that is the first red in the report.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';

import {
    HEADER_BYTES_ENCRYPTED,
    HEADER_BYTES_PLAIN,
    MAGIC,
    SQLITE_MAGIC,
    TRAILER_BYTES,
    describeContainer,
    verifyContainer
} from './container.mjs';

const ZERO = Buffer.alloc(0);

/** A 4096-byte body that starts like a SQLite database, which is what the payload always is. */
function fakeDatabase(size = 4096) {
    const body = Buffer.alloc(size);
    Buffer.from(SQLITE_MAGIC, 'latin1').copy(body, 0);
    // Page size 4096 at offset 16, big-endian, and a page count in the header the way SQLite writes it.
    body.writeUInt16BE(4096, 16);
    body[18] = 1;
    body[19] = 1;
    for (let i = 20; i < size; i++) {
        body[i] = i & 0xff;
    }
    return body;
}

/**
 * Writes a container the way upstream writes one, independently of the validator under test.
 *
 * `tamper` is applied after the digest is computed, so a test can corrupt exactly one field and
 * still hold a file whose trailer matches what the writer meant to say.
 */
function writeContainer({ payload = fakeDatabase(), encrypted = false, timestamp = 1794936398959,
    digest, plaintextSize, tamper } = {}) {
    const headerLength = encrypted ? HEADER_BYTES_ENCRYPTED : HEADER_BYTES_PLAIN;
    const header = Buffer.alloc(headerLength);
    Buffer.from(MAGIC, 'latin1').copy(header, 0);
    header[20] = 1;
    header.writeBigUInt64LE(BigInt(timestamp), 21);
    header[29] = encrypted ? 0b0000_0010 : 0;
    header.writeUInt16LE(headerLength, 30);
    header.writeBigUInt64LE(BigInt(payload.length), 32);
    if (encrypted) {
        header[40] = 1;      // KDF id: scrypt
        header[41] = 10;     // log2N
        header[42] = 1;      // r
        header[43] = 1;      // p
        for (let i = 44; i < headerLength; i++) {
            header[i] = 0xa5;
        }
    }

    const trailer = Buffer.alloc(TRAILER_BYTES);
    const hash = digest ?? createHash('sha256').update(payload).digest();
    Buffer.from(hash).copy(trailer, 0);
    trailer.writeBigUInt64LE(BigInt(plaintextSize ?? payload.length), 32);

    const file = Buffer.concat([header, payload, trailer]);
    return tamper ? tamper(file, { header, trailer, headerLength }) : file;
}

// ---------------------------------------------------------------------------
// A well-formed container is accepted, and read back field by field
// ---------------------------------------------------------------------------

test('DoD 1: a well-formed plain container reads back whole', () => {
    const payload = fakeDatabase(8192);
    const file = writeContainer({ payload, timestamp: 1794936398959 });

    const read = verifyContainer(file);

    assert.equal(file.length, HEADER_BYTES_PLAIN + payload.length + TRAILER_BYTES,
        'size is header + payload + trailer, exactly');
    assert.equal(read.version, 1);
    assert.equal(read.headerLength, HEADER_BYTES_PLAIN);
    assert.equal(read.compressed, false);
    assert.equal(read.encrypted, false);
    assert.equal(read.timestamp, 1794936398959);
    assert.equal(read.payloadBytes, payload.length);
    assert.equal(read.plaintextSize, payload.length, 'the trailer size is the authoritative one');
    assert.equal(read.sqliteHeader, true, 'the payload is a SQLite database');
    assert.match(read.digestHex, /^[0-9a-f]{64}$/);
});

test('DoD 1: an encrypted container is read too, and its digest still checked', () => {
    // The payload of an encrypted container is a sequence of authenticated frames; the trailer
    // digest covers those bytes as stored, so a reader that cannot decrypt can still catch damage.
    const payload = Buffer.alloc(64, 0x5a);
    const file = writeContainer({ payload, encrypted: true });

    const read = verifyContainer(file);

    assert.equal(read.headerLength, HEADER_BYTES_ENCRYPTED);
    assert.equal(read.encrypted, true);
    assert.equal(read.sqliteHeader, false, 'an encrypted payload is not SQLite bytes on the outside');
    assert.equal(read.payloadBytes, payload.length);
});

// ---------------------------------------------------------------------------
// Every way one can be wrong is rejected …?a check that cannot fail proves nothing
// ---------------------------------------------------------------------------

test('rejects a file that does not start with the container magic', () => {
    const file = writeContainer({ tamper: (file) => {
        // A zip is what the DoD first guessed; prove the validator says no to it.
        const bad = Buffer.from(file);
        bad.write('PK\u0003\u0004', 0, 'latin1');
        return bad;
    } });

    assert.throws(() => verifyContainer(file), /not-a-container/);
});

test('rejects a payload whose bytes were changed under the digest', () => {
    const file = writeContainer({ tamper: (file, { headerLength }) => {
        const bad = Buffer.from(file);
        bad[headerLength + 100] ^= 0xff;
        return bad;
    } });

    assert.throws(() => verifyContainer(file), /digest-mismatch/);
});

test('rejects a file truncated so short it cannot hold a header and a trailer', () => {
    const file = writeContainer({ tamper: (file, { headerLength }) => file.subarray(0, headerLength + 10) });

    assert.throws(() => verifyContainer(file), /truncated/);
});

test('rejects a file whose last bytes were cut off, which reads as a digest mismatch', () => {
    // Cutting inside the trailer leaves the reader taking 40 bytes off the end that are no longer a
    // trailer at all, so this surfaces as the digest disagreeing rather than as a short file. What
    // matters is that the file is refused: a reader that shrugged and reported "fine" here would be
    // the one failure mode a backup check may never have.
    const file = writeContainer({ tamper: (file) => file.subarray(0, file.length - 8) });

    assert.throws(() => verifyContainer(file), /digest-mismatch|truncated/);
});

test('rejects a trailer that disagrees with the payload length', () => {
    const file = writeContainer({ plaintextSize: 4096 + 1 });

    assert.throws(() => verifyContainer(file), /size-mismatch/);
});

test('rejects a header length that does not match the flags', () => {
    const file = writeContainer({ tamper: (file) => {
        const bad = Buffer.from(file);
        bad.writeUInt16LE(84, 30);   // claims an encrypted header on a plain container
        return bad;
    } });

    assert.throws(() => verifyContainer(file), /header-length/);
});

test('rejects reserved flag bits, which no valid container sets', () => {
    const file = writeContainer({ tamper: (file) => {
        const bad = Buffer.from(file);
        bad[29] = 0b0001_0000;
        return bad;
    } });

    assert.throws(() => verifyContainer(file), /flags/);
});

test('rejects version 0, and any version this reader does not know', () => {
    const zero = writeContainer({ tamper: (file) => {
        const bad = Buffer.from(file);
        bad[20] = 0;
        return bad;
    } });
    assert.throws(() => verifyContainer(zero), /version/);

    const future = writeContainer({ tamper: (file) => {
        const bad = Buffer.from(file);
        bad[20] = 2;
        return bad;
    } });
    assert.throws(() => verifyContainer(future), /version/);
});

test('rejects an empty file and a file shorter than the fixed header', () => {
    assert.throws(() => verifyContainer(ZERO), /too-short|truncated/);
    assert.throws(() => verifyContainer(Buffer.alloc(39, 0)), /too-short|truncated/);
});

test('the one-line summary a report quotes is honest about both outcomes', () => {
    const good = writeContainer({ payload: fakeDatabase(4096) });
    assert.match(describeContainer(good), /^\d+ bytes, version 1, plain, payload 4096 bytes, digest [0-9a-f]{16}…, sqlite yes$/);

    const bad = writeContainer({ tamper: (file) => {
        const broken = Buffer.from(file);
        broken[0] = 0x50;   // 'P', the first byte of a zip header
        return broken;
    } });
    assert.match(describeContainer(bad), /^not-a-container/);
});
