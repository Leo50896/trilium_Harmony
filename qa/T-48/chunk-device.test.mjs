// QA case T-48
// Traceability: T-48 DoD items 1-9 (`docs/tasks/tasks.md` v66, the `## T-48` row). Boundary contract
//   `docs/design/api/web-network.md` v12 (§4.2 the frame fields, §4.4 the two sides' limits, §4.7 the
//   memory budget), design `docs/design/delivery-chunking-2026-11-19.md` §14.8 (what a synthetic run
//   has to produce and how it is measured).
//
// It proves, in two halves:
//
//   1. the synthetic server — `qa/T-48/synthetic-server.mjs` starts on a port of its own, serves a body
//      that is a run of increasing hex words (so a misplaced or missing segment is visible), answers the
//      two routes the sync engine needs before it will pull, and in multi mode walks
//      `lastEntityChangeId` forward one block per response until the announced total is spent.
//   2. the evidence record — `docs/evidence/M5/T-46-chunked.md` (sections 2-4, written by this task)
//      holds one row per tier (a)-(d), one row per response of tier (d), the three memory rows
//      (host / renderer / peak) with a before-peak-after reading each, the timing from `ms=` and the
//      wall clock, the real-device section, and the two gaps that are unit-test only.
//
// The frame-count relation `frames === 1 + ceil(chars / 4 MiB)` is asserted against every recorded
// number: it is the DoD's own arithmetic and it is also what tells a real record from an invented one.
//
// Read-only: markdown, one child process (the synthetic server) and HTTP requests to it. No device is
// reached and no `entry/` or `compatibility/` source is read, built or changed.
//
// The evidence lives in the job's docs home (outside the repository), so it is looked up through the
// same order of absolute candidates as `qa/T-01/case-3` and `qa/T-32`; when it is not found, every
// candidate tried is printed.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import assert from 'node:assert/strict';

const CASE_DIR = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(CASE_DIR, '..', '..');
const SERVER = path.join(CASE_DIR, 'synthetic-server.mjs');
const EVIDENCE_NAME = 'T-46-chunked.md';

/** The frame size the contract pins (§4.1): one injected script carries at most this many characters. */
const MAX_CHUNK_CHARS = 4 * 1024 * 1024;

/** A cell holding one of these says "not recorded yet", which is what the DoD rules out. */
const PLACEHOLDERS = new Set(['', '-', '–', '—', '?', 'tbd', 'tbc', 'n/a', 'todo', '见 3.3']);

/** The four tiers the DoD names, in its order, and the synthesis each one needs. */
const TIERS = [
    { id: '(a)', size: '12.4 MB', frames: 4, chars: 12467659 },
    { id: '(b)', size: '60 MB', frames: 16, chars: 60000000 },
    { id: '(c)', size: '60 MB', frames: 16, chars: 60000000 },
    { id: '(d)', size: '500 MB', responses: 60, total: 500000000, chunk: 8000000 }
];

// ---------------------------------------------------------------- evidence lookup and parsing

function evidenceDirCandidates() {
    const candidates = [];
    if (process.env.QA_EVIDENCE_DIR) candidates.push(process.env.QA_EVIDENCE_DIR);
    candidates.push(path.join(REPO_ROOT, 'docs', 'evidence', 'M5'));

    const crewRoot = path.join(os.tmpdir(), 'dsh-crew');
    const repoBase = path.basename(REPO_ROOT);
    try {
        for (const repoDir of fs.readdirSync(crewRoot)) {
            if (!repoDir.includes(repoBase)) continue;
            const repoPath = path.join(crewRoot, repoDir);
            for (const jobDir of fs.readdirSync(repoPath)) {
                candidates.push(path.join(repoPath, jobDir, 'docs', 'evidence', 'M5'));
            }
        }
    } catch {
        // No docs home on this machine: the assertion below reports every candidate it tried.
    }
    return candidates;
}

function stripMarkdown(text) {
    return (text ?? '').replace(/\*\*/g, '').replace(/`/g, '').trim();
}

function splitRow(line) {
    const inner = line.trim().replace(/^\|/, '').replace(/\|$/, '');
    return inner.split(/(?<!\\)\|/).map((cell) => cell.replace(/\\\|/g, '|').trim());
}

function isSeparatorRow(line) {
    const cells = splitRow(line);
    return cells.length > 0 && cells.every((cell) => /^:?-{2,}:?$/.test(cell));
}

// Groups contiguous markdown table lines into { header, rows } blocks.
function parseTables(markdown) {
    const blocks = [];
    let current = null;
    for (const line of markdown.split(/\r?\n/)) {
        if (/^\s*\|.*\|\s*$/.test(line)) {
            if (!current) {
                current = { lines: [] };
                blocks.push(current);
            }
            current.lines.push(line);
        } else {
            current = null;
        }
    }
    return blocks
        .filter((block) => block.lines.length >= 2 && isSeparatorRow(block.lines[1]))
        .map((block) => ({
            header: splitRow(block.lines[0]),
            rows: block.lines.slice(2).map(splitRow)
        }));
}

// The table whose header starts with the given cell names, in order.
function tableWithHeader(tables, wanted) {
    return tables.find((table) => wanted.every((title, index) => stripMarkdown(table.header[index] ?? '') === title));
}

function readEvidence() {
    const candidates = evidenceDirCandidates();
    const hit = candidates.map((dir) => path.join(dir, EVIDENCE_NAME)).find((file) => fs.existsSync(file));
    assert.ok(
        hit,
        `T-48's evidence file ${EVIDENCE_NAME} was not found; every path tried:\n  ` +
            candidates.map((dir) => path.join(dir, EVIDENCE_NAME)).join('\n  ') +
            '\n(QA_EVIDENCE_DIR can point at the folder holding it)'
    );

    const markdown = fs.readFileSync(hit, 'utf8');
    return { file: hit, markdown, tables: parseTables(markdown) };
}

function numberFrom(value) {
    // Thousands separators are how the memory figures are written (`1,060,495 kB`), so they are
    // stripped before the first number is read.
    const match = /-?\d+(?:\.\d+)?/.exec(String(value ?? '').replace(/,/g, ''));
    assert.ok(match, `no number in ${JSON.stringify(value ?? '')}`);
    return Number(match[0]);
}

function assertFilled(value, where) {
    const plain = stripMarkdown(value ?? '');
    assert.ok(!PLACEHOLDERS.has(plain.toLowerCase()), `${where} is empty or a placeholder: ${JSON.stringify(value ?? '')}`);
    return plain;
}

/** The frame count the contract's arithmetic gives for a body of `chars` characters. */
function framesFor(chars) {
    return 1 + Math.ceil(chars / MAX_CHUNK_CHARS);
}

// ---------------------------------------------------------------- the synthetic server under test

const HEX_ALPHABET = '0123456789abcdef';

/** The word a verifiable body holds at word index `index`: eight lowercase hex digits. */
function hexWord(index) {
    return index.toString(16).padStart(8, '0');
}

/**
 * Starts `qa/T-48/synthetic-server.mjs` and waits until its startup block has been read.
 *
 * `--port 0` lets the operating system pick a free port, so two runs of this suite (or a developer's
 * own server on 8099) never collide; the port is read back from the server's own line.
 *
 * The server writes its startup block as separate `console.log` calls (`listening …`, then `plan …`
 * in multi mode), and the child's stdout arrives in whatever chunks the pipe hands over. Waiting for
 * the `listening` line alone therefore says nothing about the lines after it: reading `output()`
 * straight afterwards is a race, and it was one — `qa/T-48` went red inside a full `run-all` because
 * the plan line had not been delivered yet. So the caller says what it needs (`until`), and this
 * function does not return before it is there. Nothing is loosened: a startup block that never
 * arrives fails the case, and the whole stdout and stderr received so far is pasted into the message.
 */
async function startServer(args, options = {}) {
    const until = options.until ?? /listening port=\d+/;
    const child = spawn(process.execPath, [SERVER, '--port', '0', ...args], { stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    child.stdout.on('data', (chunk) => {
        stdout += chunk;
    });
    child.stderr.on('data', (chunk) => {
        stderr += chunk;
    });

    const deadline = Date.now() + 10000;
    while (Date.now() < deadline) {
        const listening = /listening port=(\d+)/.exec(stdout);
        if (listening && until.test(stdout)) {
            return {
                port: Number(listening[1]),
                output: () => stdout,
                errors: () => stderr,
                stop: () => {
                    child.kill();
                }
            };
        }
        if (child.exitCode !== null) break;
        await new Promise((resolve) => setTimeout(resolve, 20));
    }

    child.kill();
    const expected = String(until);
    const received = [stdout, stderr].filter((text) => text.trim().length > 0).join('\n');
    assert.fail(
        `the synthetic server did not print ${expected} within 10 s (exit code ${child.exitCode}). ` +
            `Everything it wrote:\n${received || '(nothing at all)'}`
    );
}

async function getText(url) {
    const response = await fetch(url);
    const text = await response.text();
    return { response, text };
}

async function getJson(url) {
    const { response, text } = await getText(url);
    return { response, text, json: JSON.parse(text) };
}

// ---------------------------------------------------------------- DoD 1: the synthetic server

test('T-48 DoD 1: the server starts, and a single-mode body is a run of increasing hex words', async () => {
    const bytes = 2 * 1000 * 1000;
    const server = await startServer(['--mode', 'single', '--bytes', String(bytes), '--shape', 'json']);
    try {
        const base = `http://127.0.0.1:${server.port}`;

        // The body is the size the DoD's own command asks for, and it is JSON in the json shape.
        const { response, text, json } = await getJson(`${base}/api/sync/changed?instanceId=x&lastEntityChangeId=0`);
        assert.equal(response.status, 200, `GET /api/sync/changed answered ${response.status}`);
        assert.equal(text.length, bytes, `the body is ${text.length} characters, and --bytes said ${bytes}`);
        assert.equal(response.headers.get('x-synthetic-bytes'), String(bytes), 'the server did not stamp the body size');
        assert.equal(
            response.headers.get('x-synthetic-sha256'),
            createHash('sha256').update(text).digest('hex'),
            'the body does not hash to the value the server stamped'
        );

        // JSON, and the bulk of it is the padding — one changing character would move the hash above.
        assert.equal(typeof json, 'object', 'the json shape did not produce a JSON object');
        assert.ok(Array.isArray(json.entityChanges), 'the json body has no entityChanges array');

        // The verifiable content: eight-hex-digit words, each one the next index of the body's stream.
        const entries = json.entityChanges.map((record) => record.entity?.content ?? '');
        const body = entries.join('');
        assert.equal(typeof body, 'string', 'the bulk is not carried in entity content, where the engine\'s own batch budget sees it');
        assert.equal(
            body.length,
            Number(response.headers.get('x-synthetic-padding')),
            'the entity contents are not the padding size the server says it wrote'
        );
        const words = Math.floor(body.length / 8);
        const word0 = Number(response.headers.get('x-synthetic-word0'));
        for (const index of [0, 1, 2, Math.floor(words / 2), words - 2, words - 1]) {
            const word = body.slice(index * 8, index * 8 + 8);
            assert.equal(word, hexWord(word0 + index), `word ${index} of the body is ${JSON.stringify(word)}`);
        }
        assert.match(body, /^[0-9a-f]+$/, 'the body is not made of hex digits only');

        // A body of a size that is not a multiple of the word length still starts on the same stream.
        assert.equal(body.slice(0, 8), hexWord(word0), 'the first word is not the start of the stream');
        assert.ok(HEX_ALPHABET.includes(body.at(-1)), 'the last character is not a hex digit');
    } finally {
        server.stop();
    }
});

test('T-48 DoD 1: the two routes the engine needs before it will pull are answered', async () => {
    const server = await startServer(['--mode', 'single', '--bytes', '1000']);
    try {
        const base = `http://127.0.0.1:${server.port}`;

        // `/api/setup/status` is what `sync.login()` asks first: a different sync version stops the sync
        // with a sentence about the two versions, and `schemaExists: false` makes the client push its own
        // seed before it will pull anything.
        const status = await getJson(`${base}/api/setup/status`);
        assert.equal(status.json.syncVersion, 41, `the server advertises sync version ${status.json.syncVersion}`);
        assert.equal(status.json.schemaExists, true, 'the server says it has no schema, so the client would push its seed first');

        // `/api/login/sync` has to answer an instance id (a client refuses to sync with itself) and a
        // cookie (the engine keeps its session there).
        const login = await fetch(`${base}/api/login/sync`, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ timestamp: '2026-11-20 00:00:00.000Z', syncVersion: 41, hash: 'x' })
        });
        const loginBody = await login.json();
        assert.equal(login.status, 200, `POST /api/login/sync answered ${login.status}`);
        assert.ok(loginBody.instanceId, 'the login answer carries no instanceId');
        assert.equal(typeof loginBody.maxEntityChangeId, 'number', 'the login answer carries no maxEntityChangeId');
        assert.match(String(login.headers.get('set-cookie')), /trilium\.sid=/, 'the login answer sets no session cookie');

        // The two routes the engine posts at the end of a run, and the content check.
        for (const [method, route] of [['PUT', '/api/sync/update'], ['POST', '/api/sync/finished'], ['GET', '/api/sync/check']]) {
            const answer = await fetch(`${base}${route}`, { method, headers: { 'content-type': 'application/json' }, body: method === 'GET' ? undefined : '{}' });
            assert.ok(answer.status === 200 || answer.status === 204, `${method} ${route} answered ${answer.status}`);
        }
    } finally {
        server.stop();
    }
});

test('T-48 DoD 1: multi mode walks lastEntityChangeId forward, one block per response, until --total', async () => {
    const total = 18 * 1000 * 1000;
    const chunk = 5 * 1000 * 1000;
    const server = await startServer(['--mode', 'multi', '--total', String(total), '--chunk', String(chunk)]);
    try {
        const base = `http://127.0.0.1:${server.port}`;
        // The client's own cursor: the blocks continue the stream from wherever the client left off.
        let cursor = 0;
        let served = 0;
        let expectedWord0 = 0;
        const bodies = [];
        const lengths = [];
        for (let round = 0; round < 10; round++) {
            const { response, text, json } = await getJson(`${base}/api/sync/changed?instanceId=x&lastEntityChangeId=${cursor}`);
            if (json.entityChanges.length === 0) {
                assert.equal(served, total, `the server stopped after ${served} of ${total} bytes`);
                break;
            }

            assert.ok(json.entityChanges.length >= 1, `response ${round + 1} carries no change, so the pull loop would stop`);
            assert.ok(
                json.entityChanges.every((record) => record.entityChange.isErased === true),
                'a synthetic change is not an erase, so the apply step would write a row'
            );
            assert.equal(json.lastEntityChangeId, cursor + 1, `response ${round + 1} did not advance the cursor by one`);
            assert.equal(text.length, Math.min(chunk, total - served), `response ${round + 1} is ${text.length} characters`);

            // The response's words continue the count the previous response stopped at, and the records
            // together carry exactly the padding the server announced.
            const body = json.entityChanges.map((record) => record.entity.content).join('');
            assert.equal(body.length, Number(response.headers.get('x-synthetic-padding')), 'the padding is not where the server says it is');
            assert.equal(Number(response.headers.get('x-synthetic-word0')), expectedWord0, `response ${round + 1} does not continue the word count`);
            assert.equal(body.slice(0, 8), hexWord(expectedWord0), `response ${round + 1} does not start on its announced word`);
            const lastWordIndex = Math.floor(body.length / 8) - 1;
            assert.equal(body.slice(lastWordIndex * 8, lastWordIndex * 8 + 8), hexWord(expectedWord0 + lastWordIndex), `response ${round + 1} does not end on the expected word`);
            expectedWord0 += Math.floor(body.length / 8);

            bodies.push(body);
            lengths.push(text.length);
            served += text.length;
            cursor = json.lastEntityChangeId;
        }

        assert.equal(bodies.length, Math.ceil(total / chunk), `the run took ${bodies.length} responses, not ${Math.ceil(total / chunk)}`);
        assert.equal(served, total, 'the responses do not add up to --total');
        assert.equal(lengths.at(-1), total - chunk * (lengths.length - 1), 'the last response is not the remainder');
    } finally {
        server.stop();
    }
});

test('T-48 DoD 1: at the DoD\'s own numbers the multi plan is at least 60 responses', async () => {
    // The plan line is the second line of the startup block, so the wait names it: `listening` alone
    // does not guarantee it has been read (see `startServer`).
    const server = await startServer(
        ['--mode', 'multi', '--total', '500000000', '--chunk', '8000000'],
        { until: /plan responses=\d+ chunk=\d+ last=\d+/ }
    );
    try {
        const plan = /plan responses=(\d+) chunk=(\d+) last=(\d+)/.exec(server.output());
        assert.ok(plan, `the server printed no plan line: ${server.output() || '(nothing)'}`);
        const [, responses, chunk, last] = plan.map(Number);
        assert.equal(chunk, 8000000, `the plan serves ${chunk}-byte blocks`);
        assert.ok(responses >= 60, `the plan is ${responses} responses, and the DoD asks for at least 60`);
        assert.equal(responses * chunk - (chunk - last), 500000000, 'the plan does not add up to --total');
        assert.ok(last > 0 && last <= 8000000, `the last block is ${last} bytes`);
    } finally {
        server.stop();
    }
});

// ---------------------------------------------------------------- DoD 2-3: the device run

test('T-48 DoD 3: one row per tier, and every recorded frame count agrees with its own char count', () => {
    const { tables } = readEvidence();
    const table = tableWithHeader(tables, ['档', '合成参数', '响应数', 'frames', 'chars', '帧数自洽', '错误名', '结论']);
    assert.ok(table, 'the evidence has no tier table headed `| 档 | 合成参数 | 响应数 | frames | chars | 帧数自洽 | 错误名 | 结论 |`');
    assert.equal(table.rows.length, TIERS.length, `the tier table has ${table.rows.length} row(s), and the DoD asks for four`);

    const byId = new Map(table.rows.map((row) => [stripMarkdown(row[0]).replace(/\s+/g, ' '), row]));
    for (const tier of TIERS) {
        const row = [...byId.entries()].find(([key]) => key.startsWith(tier.id))?.[1];
        assert.ok(row, `the tier table has no ${tier.id} row`);
        const [, command, responses, frames, chars, consistent, errors, verdict] = row.map((cell) => stripMarkdown(cell));

        assert.ok(command.includes('synthetic-server.mjs'), `${tier.id}: the row does not record the command that produced it`);
        assert.equal(numberFrom(responses), tier.id === '(d)' ? numberFrom(responses) : 1, `${tier.id}: the row records ${responses} response(s)`);
        if (tier.id === '(d)') {
            assert.ok(numberFrom(responses) >= tier.responses, `${tier.id}: ${responses} response(s), and the DoD asks for at least 60`);
            // Every response of the library tier is listed on its own, and checked there.
            assert.match(frames, /^见 §?\d+\.\d+$/, `${tier.id}: the frames cell should point at the per-response table, not hold one number`);
        } else {
            assert.equal(Number(frames), tier.frames, `${tier.id}: the row records frames=${frames}, and ${tier.chars} characters is ${tier.frames} frames`);
            const recordedChars = Number(chars);
            assert.equal(recordedChars, tier.chars, `${tier.id}: the row records chars=${chars}`);
            assert.equal(
                Number(frames),
                framesFor(recordedChars),
                `${tier.id}: frames=${frames} is not 1 + ceil(${recordedChars} / ${MAX_CHUNK_CHARS})`
            );
            assert.ok(consistent.includes('='), `${tier.id}: the consistency cell holds no arithmetic: ${JSON.stringify(consistent)}`);
        }

        assert.equal(errors, '无 E_TOO_LARGE、无 E_CHUNK_*', `${tier.id}: the error cell records ${JSON.stringify(errors)}`);
        assert.equal(verdict, '达成', `${tier.id}: the verdict is ${JSON.stringify(verdict)}`);
    }

    console.log('# T-48: four tier rows, each with the frames its own char count gives');
});

test('T-48 DoD 2: the three commands that put the emulator on the synthetic server are written down', () => {
    const { markdown } = readEvidence();
    assert.match(markdown, /rport tcp:8099 tcp:8099/, 'the evidence does not record the reverse port mapping that reaches the server');
    assert.match(markdown, /aa start -a EntryAbility -b com\.leo50896\.triliumnotes/, 'the evidence does not record how the app was started');
    assert.match(markdown, /http:\/\/127\.0\.0\.1:8099/, 'the evidence does not name the sync address that was entered in the app');
    assert.match(markdown, /uninstall/, 'the evidence does not record that the library was wiped before the synthetic run');
});

test('T-48 DoD 3 + 6: tier (d) lists every response, and the responses add up to --total', () => {
    const { tables } = readEvidence();
    const summary = tableWithHeader(tables, ['档', '合成参数', '响应数', 'frames', 'chars', '帧数自洽', '错误名', '结论']);
    assert.ok(summary, 'the tier table is missing');
    const tierRow = summary.rows.find((row) => stripMarkdown(row[0]).startsWith('(d)'));
    assert.ok(tierRow, 'the tier table has no (d) row');
    const responseCount = numberFrom(tierRow[2]);

    const table = tableWithHeader(tables, ['#', 'chars', 'frames', 'ms']);
    assert.ok(table, 'the evidence has no per-response table headed `| # | chars | frames | ms |`');
    assert.equal(table.rows.length, responseCount, `the per-response table has ${table.rows.length} row(s) and the summary says ${responseCount}`);

    let chars = 0;
    let chunked = 0;
    for (const [index, row] of table.rows.entries()) {
        const [, charsCell, framesCell, msCell] = row.map((cell) => stripMarkdown(cell));
        assert.equal(numberFrom(row[0]), index + 1, `the row numbered ${row[0]} is not the ${index + 1}th response`);

        const recordedChars = Number(charsCell);
        assert.ok(recordedChars > 0, `response ${index + 1} records ${charsCell} characters`);
        chars += recordedChars;
        assert.ok(Number(numberFrom(msCell)) >= 0, `response ${index + 1} records no host duration`);

        if (framesCell === 'single') {
            // The last block of a 500 MB run is under one frame, so it takes the single route: no frames,
            // and by the contract that is characters <= 4 MiB.
            assert.ok(recordedChars <= MAX_CHUNK_CHARS, `response ${index + 1} is recorded as single with ${recordedChars} characters`);
            continue;
        }

        chunked++;
        assert.equal(
            Number(framesCell),
            framesFor(recordedChars),
            `response ${index + 1}: frames=${framesCell} is not 1 + ceil(${recordedChars} / ${MAX_CHUNK_CHARS})`
        );
        assert.ok(Number(framesCell) >= 3, `response ${index + 1}: a chunked answer carries at least two body frames, and ${framesCell} is fewer`);
    }

    assert.ok(chunked >= 60, `only ${chunked} of the ${responseCount} responses took the chunked route`);
    assert.equal(chars, 500000000, `the responses carry ${chars} characters, and --total asked for 500000000`);

    console.log(`# T-48 DoD 3: ${responseCount} responses (${chunked} chunked), ${chars} characters, all frames consistent`);
});

// ---------------------------------------------------------------- DoD 4: memory and timing

test('T-48 DoD 4: host, renderer and peak are three filled memory rows, each with before, peak and after', () => {
    const { tables } = readEvidence();
    const table = tableWithHeader(tables, ['行', '进程/项', '传输前', '传输中峰值', '结束后残留', '采样']);
    assert.ok(table, 'the evidence has no memory table headed `| 行 | 进程/项 | 传输前 | 传输中峰值 | 结束后残留 | 采样 |`');
    assert.equal(table.rows.length, 3, `the memory table has ${table.rows.length} row(s); the DoD asks for host, renderer and peak`);

    const names = table.rows.map((row) => stripMarkdown(row[1]));
    assert.match(names[0], /宿主/, `the first memory row is ${JSON.stringify(names[0])}, not the host process`);
    assert.match(names[1], /渲染/, `the second memory row is ${JSON.stringify(names[1])}, not the renderer`);
    assert.match(names[2], /峰值/, `the third memory row is ${JSON.stringify(names[2])}, not the peak`);

    for (const [index, row] of table.rows.entries()) {
        const [, name, before, peak, after, samples] = row.map((cell) => stripMarkdown(cell));
        // The two process rows have to say which process they measured; the peak row is the sum of them.
        assert.ok(name.includes('pid'), `${name} does not record which process it was`);
        assertFilled(before, `${name}: the reading before the transfer`);
        assertFilled(peak, `${name}: the peak reading`);
        assertFilled(after, `${name}: the reading left behind`);
        assert.ok(Number(numberFrom(samples)) >= 3, `${name}: only ${samples} sample(s); the DoD asks for one before, one every two seconds and one after`);
        assert.ok(
            numberFrom(peak) >= numberFrom(before),
            `${name}: the peak ${peak} is under the reading before the transfer ${before}`
        );
        assert.match(row.join(' '), /hidumper --mem/, `${name}: the row does not name the command that measured it`);
    }
});

test('T-48 DoD 4: the wall clock is recorded next to the host\'s own ms=', () => {
    const { tables } = readEvidence();
    const table = tableWithHeader(tables, ['档', '宿主 ms=', '墙钟', '说明']);
    assert.ok(table, 'the evidence has no timing table headed `| 档 | 宿主 ms= | 墙钟 | 说明 |`');
    const ids = table.rows.map((row) => stripMarkdown(row[0]));
    for (const tier of ['(c)', '(d)']) {
        assert.ok(ids.some((id) => id.startsWith(tier)), `the timing table has no row for ${tier}, which the DoD measures`);
    }

    for (const row of table.rows) {
        const [, hostMs, wall, note] = row.map((cell) => stripMarkdown(cell));
        const host = numberFrom(hostMs);
        const wallSeconds = numberFrom(wall);
        assert.ok(host >= 0, `${row[0]}: the host duration is ${hostMs}`);
        assert.ok(
            wallSeconds * 1000 >= host - 1000,
            `${row[0]}: the wall clock ${wall}s is shorter than the host's own ${host}ms plus the round trip`
        );
        assertFilled(note, `${row[0]}: what the two numbers cover`);
    }
});

// ---------------------------------------------------------------- DoD 5 + 7: what could not be measured

test('T-48 DoD 5: the real-device section says 未达成 with a reason, and never 达成', () => {
    const { markdown, tables } = readEvidence();
    // The file has an older section that says 未在真机验证 (T-46's §4); this one is the tier-5 record.
    const start = markdown.search(/^## \d+\..*真机.*500 MB/m);
    assert.ok(start >= 0, 'the evidence has no section about the real device and the user\'s 500 MB library');
    const section = markdown.slice(start);
    const end = section.slice(3).search(/^## \d+\. /m);
    const body = end >= 0 ? section.slice(0, end + 3) : section;

    assert.match(body, /未达成（环境不可测）/, 'the real-device section does not say 未达成（环境不可测）');
    assert.doesNotMatch(body.split('未达成')[0], /达成/, 'the real-device section claims 达成 before it says what was not reached');
    assert.match(body, /原因/, 'the real-device section names no reason');
    assert.match(body, /用户|真机/, 'the real-device section does not say which environment was missing');
    assert.match(body, /500 MB/, 'the real-device section does not name the library size it could not reach');
});

test('T-48 DoD 5: the real device\'s own run is recorded — install, incremental sync, three keys, first sync', () => {
    const { markdown, tables } = readEvidence();

    // 1. The device is named, and the install is the overwrite kind that keeps the data.
    assert.match(markdown, /8AZUT26915005580/, 'the evidence does not name the real device it ran on');
    assert.match(markdown, /install\s+-r\s+-d/, 'the evidence does not record the overwrite install');

    // 2. The incremental sync took the single route: a few hundred characters, no frames.
    //    (The quoted log lines keep the device's own column padding, so the fields are matched with `\s+`.)
    assert.match(markdown, /chars=949\s+delivery=single\s+frames=0/, 'the incremental sync on the real device is not recorded as the single route');

    // 3. The first sync of the real library is 12,466,745 characters in 4 frames, twice over.
    assert.match(markdown, /chars=12466745\s+delivery=chunked\s+frames=4/, 'the real 12.4 MB first sync is not recorded as frames=4');
    assert.match(markdown, /chars=12466745\s+frames=4\s+ms=\d+/, 'the real 12.4 MB delivery line is missing');
    assert.match(markdown, /chars=10521405\s+delivery=chunked\s+frames=4/, 'the second real block is not recorded as frames=4');

    // 4. Three-key navigation: the app's bottom bar must end above the system bar, by the recorded geometry.
    const bottomBar = /\[114,1974\]\[246,2106\]/.test(markdown) && /\[1170,1974\]\[1302,2106\]/.test(markdown);
    assert.ok(bottomBar, 'the three-key section does not record the app bottom bar\'s bounds');
    assert.match(markdown, /\[296,2142\]\[1023,2232\]/, 'the three-key section does not record the system bar\'s bounds');
    assert.match(markdown, /2106[\s\S]{0,80}2142|2142[\s\S]{0,80}2106/, 'the three-key section does not compare the two edges');

    // 5. Memory of that first sync: host and renderer, each rising to a peak and settling below it.
    const table = tableWithHeader(tables, ['进程', '首启后', '峰值', '结束后']);
    assert.ok(table, 'the evidence has no real-device memory table headed `| 进程 | 首启后 | 峰值 | 结束后 |`');
    assert.equal(table.rows.length, 2, `the real-device memory table has ${table.rows.length} row(s); the host and the renderer are two`);
    for (const row of table.rows) {
        const [name, first, peak, after] = row.map((cell) => stripMarkdown(cell));
        assert.ok(name.includes('pid'), `${name}: the row does not say which process it measured`);
        assert.ok(
            numberFrom(peak) > numberFrom(first),
            `${name}: the peak ${peak} is not above the reading after the fresh start ${first}, so nothing was measured`
        );
        assert.ok(numberFrom(after) <= numberFrom(peak), `${name}: the settle value ${after} is above the peak ${peak}`);
    }
    assert.ok(table.rows.some((row) => /宿主/.test(row[0])), 'the real-device memory table has no host row');
    assert.ok(table.rows.some((row) => /渲染/.test(row[0])), 'the real-device memory table has no renderer row');

    console.log('# T-48 DoD 5: real device 8AZUT26915005580 — incremental single route, first sync frames=4, three-key geometry, memory rows');
});

test('T-48 DoD 7 + 9: the two gaps are written down as unit-test only, and no product file was changed here', () => {
    const { markdown } = readEvidence();

    // The two page-side timers cannot be produced on a device: the host either injects the whole answer
    // or fails on the first frame, so there is no "stopped at frame 3" state to wait out.
    assert.match(markdown, /30\s*秒|30 s|CHUNK_GAP_MS|gap/i, 'the evidence does not name the 30-second gap timer');
    assert.match(markdown, /300\s*秒|300 s|CHUNK_TOTAL_MS|总量/, 'the evidence does not name the 300-second total timer');
    assert.match(markdown, /qa\/T-47/, 'the evidence does not say the timers are covered by qa/T-47');
    assert.match(markdown, /没有设备证据|只有单测|只在单测/, 'the evidence does not say plainly that those two have no device evidence');

    // The apply step is the upstream engine's, and this task judges the bridge.
    assert.match(markdown, /apply/, 'the evidence does not say what it did and did not verify about the apply step');

    // DoD 9: a product defect found on the device is reported, never fixed in this row.
    assert.match(markdown, /没有改|未改|不拥有/, 'the evidence does not state that entry/ and overlay/ were left alone');
});

test('T-48 DoD 6: the evidence file is found, and every path tried is named when it is not', () => {
    const candidates = evidenceDirCandidates();
    assert.ok(candidates.length >= 2, `only ${candidates.length} evidence path candidate(s) — the lookup is too narrow`);
    for (const candidate of candidates) {
        assert.ok(path.isAbsolute(candidate), `evidence candidate ${candidate} is not an absolute path`);
    }

    const { file, markdown, tables } = readEvidence();
    assert.ok(markdown.trim().length > 0, `${file} is empty`);
    assert.ok(tables.length >= 4, `${file} holds ${tables.length} table(s); the four tiers, the per-response list, the memory and the timing are all recorded in tables`);
    console.log(`# T-48 evidence: ${file} (${candidates.length} candidate path(s) tried in order, ${tables.length} table(s))`);
});
