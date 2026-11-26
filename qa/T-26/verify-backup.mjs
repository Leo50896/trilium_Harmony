// T-26 — checks one backup file taken off the device, field by field.
//
//   node qa/T-26/verify-backup.mjs <path-to.tnbackup>
//
// Exit code 0 means the file is a container this reader accepts: the magic, the version, the flags,
// the header length, the payload length and the trailer's SHA-256 all agree, and the payload starts
// with the SQLite file magic. Anything else is a `ContainerError` with the field that failed, and a
// non-zero exit.
//
// This is the command the evidence quotes for "核对容器魔数、大小、尾部 SHA-256"; it reads the file
// through `container.mjs`, the same reader `case-01-container-shape.test.mjs` proves can fail.
//
// @module

import { readFileSync } from 'node:fs';
import { basename } from 'node:path';

import { ContainerError, describeContainer, verifyContainer } from './container.mjs';

const path = process.argv[2];
if (!path) {
    console.error('usage: node qa/T-26/verify-backup.mjs <path-to.tnbackup>');
    process.exit(2);
}

const bytes = readFileSync(path);
const head = bytes.subarray(0, 24);

try {
    const read = verifyContainer(bytes);
    console.log('file         : ' + basename(path));
    console.log('size bytes   : ' + bytes.length);
    console.log('first 20     : ' + JSON.stringify(bytes.subarray(0, 20).toString('latin1')));
    console.log('first 24 hex : ' + [...head].map((b) => b.toString(16).padStart(2, '0')).join(' '));
    console.log('version      : ' + read.version);
    console.log('encrypted    : ' + read.encrypted + '   compressed: ' + read.compressed);
    console.log('header bytes : ' + read.headerLength);
    console.log('taken at     : ' + new Date(read.timestamp).toISOString());
    console.log('payload bytes: ' + read.payloadBytes);
    console.log('trailer size : ' + read.plaintextSize);
    console.log('digest sha256: ' + read.digestHex);
    console.log('sqlite header: ' + read.sqliteHeader);
    console.log('summary      : ' + describeContainer(bytes));
    process.exit(0);
} catch (error) {
    console.log('file         : ' + basename(path));
    console.log('size bytes   : ' + bytes.length);
    console.log('REFUSED      : ' + (error instanceof ContainerError ? error.code : 'unexpected'));
    console.log('detail       : ' + (error instanceof Error ? error.message : String(error)));
    process.exit(1);
}
