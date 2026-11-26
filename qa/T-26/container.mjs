// T-26 — a reader for the Trilium backup container, used to check a backup file off the device.
//
// The product does not write a zip. `apps/standalone` streams the live database through
// `writeBackupContainer()` from `packages/trilium-backup-container` (upstream tree
// `Trilium-0.107.0/`), and what arrives is this:
//
//   offset 0     20 bytes  ASCII "Trilium Notes Backup"                     MAGIC
//   offset 20     1 byte   format version; 1 is the only one that reads; 0 is never valid
//   offset 21     8 bytes  u64 LE: when the backup was taken, ms since the epoch (0 = not recorded)
//   offset 29     1 byte   flags: bit0 compressed, bit1 encrypted, bits 2-7 reserved
//   offset 30     2 bytes  u16 LE: header length — 40 plain, 84 encrypted
//   offset 32     8 bytes  u64 LE: plaintext size, a hint for progress bars
//   offset 40    44 bytes  encrypted only: KDF id, scrypt log2N/r/p, salt, nonce prefix, verifier tag
//   header end   payload   the wrapped database; encrypted containers carry framed ciphertext
//   payload end  32 bytes  SHA-256 over the payload exactly as stored
//                8 bytes   u64 LE: plaintext size as counted while writing
//
// This module is deliberately independent of the product's own code: it is a measuring instrument,
// so it must not share the implementation it is measuring. It refuses seven distinct ways a file can
// be wrong, and `case-01-container-shape.test.mjs` proves each refusal.
//
// @module

import { createHash } from 'node:crypto';

/** ASCII magic that opens every container. */
export const MAGIC = 'Trilium Notes Backup';

/** Format version this reader accepts. */
export const FORMAT_VERSION = 1;

/** Bytes a reader needs before it knows how long the header is. */
export const FIXED_HEADER_BYTES = 40;

/** Header length for each flag combination; readers require equality. */
export const HEADER_BYTES_PLAIN = 40;
export const HEADER_BYTES_ENCRYPTED = 84;

/** Bytes after the payload: the digest, then the plaintext length. */
export const DIGEST_BYTES = 32;
export const TRAILER_BYTES = DIGEST_BYTES + 8;

/** First 16 bytes of any SQLite database file. */
export const SQLITE_MAGIC = 'SQLite format 3\0';

export const FLAG_COMPRESSED = 0b0000_0001;
export const FLAG_ENCRYPTED = 0b0000_0010;
export const FLAG_RESERVED = 0b1111_1100;

/** A container that is wrong in one identifiable way. The code is what the cases assert on. */
export class ContainerError extends Error {
    constructor(code, message) {
        super(`${code}: ${message}`);
        this.name = 'ContainerError';
        this.code = code;
    }
}

const u64 = (buffer, offset) => Number(buffer.readBigUInt64LE(offset));

/**
 * Reads `bytes` into the container's fields and refuses anything that is not one.
 *
 * The digest is checked over the payload as stored, so it catches bit rot and truncation in an
 * encrypted container too, where the payload is ciphertext a reader without the passphrase cannot
 * interpret.
 */
export function verifyContainer(bytes) {
    const buffer = Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes);

    if (buffer.length < FIXED_HEADER_BYTES) {
        throw new ContainerError('too-short',
            `${buffer.length} bytes is shorter than the ${FIXED_HEADER_BYTES} byte fixed header.`);
    }
    if (buffer.subarray(0, MAGIC.length).toString('latin1') !== MAGIC) {
        throw new ContainerError('not-a-container', 'File does not start with the container magic.');
    }

    const version = buffer[MAGIC.length];
    if (version === 0) {
        throw new ContainerError('version', 'Version 0 is never valid.');
    }
    if (version > FORMAT_VERSION) {
        throw new ContainerError('version',
            `Container version ${version} is newer than ${FORMAT_VERSION}.`);
    }

    const flags = buffer[29];
    if ((flags & FLAG_RESERVED) !== 0) {
        throw new ContainerError('flags', `Reserved flag bits are set: 0x${flags.toString(16)}.`);
    }
    const encrypted = (flags & FLAG_ENCRYPTED) !== 0;
    const compressed = (flags & FLAG_COMPRESSED) !== 0;

    const headerLength = buffer.readUInt16LE(30);
    const expectedHeader = encrypted ? HEADER_BYTES_ENCRYPTED : HEADER_BYTES_PLAIN;
    if (headerLength !== expectedHeader) {
        throw new ContainerError('header-length',
            `Header of ${headerLength} bytes does not match flags 0x${flags.toString(16)} `
            + `(expected ${expectedHeader}).`);
    }

    const plaintextHint = u64(buffer, 32);
    const timestamp = u64(buffer, 21);

    if (buffer.length < headerLength + TRAILER_BYTES) {
        throw new ContainerError('truncated',
            `${buffer.length} bytes cannot hold a ${headerLength} byte header and a `
            + `${TRAILER_BYTES} byte trailer.`);
    }

    const payloadEnd = buffer.length - TRAILER_BYTES;
    const payload = buffer.subarray(headerLength, payloadEnd);
    const trailer = buffer.subarray(payloadEnd);

    const digestHex = createHash('sha256').update(payload).digest('hex');
    const recordedHex = trailer.subarray(0, DIGEST_BYTES).toString('hex');
    if (digestHex !== recordedHex) {
        throw new ContainerError('digest-mismatch',
            `Payload digests to ${digestHex}, the trailer records ${recordedHex}.`);
    }

    const plaintextSize = u64(trailer, DIGEST_BYTES);
    if (encrypted) {
        if (payload.length < plaintextSize) {
            throw new ContainerError('size-mismatch',
                `Payload of ${payload.length} bytes cannot unwrap to ${plaintextSize} bytes.`);
        }
    } else if (payload.length !== plaintextSize) {
        throw new ContainerError('size-mismatch',
            `Payload is ${payload.length} bytes, the trailer records ${plaintextSize}.`);
    }

    return {
        version,
        timestamp,
        compressed,
        encrypted,
        headerLength,
        plaintextHint,
        plaintextSize,
        payloadBytes: payload.length,
        fileBytes: buffer.length,
        digestHex,
        sqliteHeader: encrypted ? false : isSqliteHeader(payload)
    };
}

/** Whether a plaintext payload really is a SQLite database, by the same rules SQLite applies. */
function isSqliteHeader(payload) {
    if (payload.length < 18) {
        return false;
    }
    if (payload.subarray(0, SQLITE_MAGIC.length).toString('latin1') !== SQLITE_MAGIC) {
        return false;
    }
    // Big-endian; the value 1 means 65536, which does not fit the field.
    const pageSize = payload.readUInt16BE(16);
    return pageSize === 1 || (pageSize >= 512 && pageSize <= 32768 && (pageSize & (pageSize - 1)) === 0);
}

/** A one-line summary for a report, or an empty string when the file is not a container. */
export function describeContainer(bytes) {
    try {
        const read = verifyContainer(bytes);
        return `${read.fileBytes} bytes, version ${read.version}, `
            + `${read.encrypted ? 'encrypted' : 'plain'}${read.compressed ? ' + compressed' : ''}, `
            + `payload ${read.payloadBytes} bytes, digest ${read.digestHex.slice(0, 16)}…, `
            + `sqlite ${read.sqliteHeader ? 'yes' : 'no'}`;
    } catch (error) {
        return error instanceof ContainerError ? error.message : String(error);
    }
}
