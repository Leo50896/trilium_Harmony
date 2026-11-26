// Task: T-03 — 注入宿主钩子.
// Traceability: M2 plan case `T-03-4` -> T-03 DoD 4 ("装机后 SW 活着、没走原生桥（`already controlling` 或
//   `[APP] page … swController:true`；不要求 `now controlling`）") + evidence §T-03-sw-branch.md §2.3/§6.
// It proves: in both cold-start log windows the page really was controlled by the service worker, and no
//   trace of an unregistration or of a missing worker appears anywhere in them.
//
// It reads the *evidence* dumps, so it is only runnable while this job's docs home exists - qa/gaps.md G4
// says so, and a missing evidence directory is a red that prints every path it tried, never a skip.
//
// Encoding: both dumps are UTF-16LE with a BOM (Windows PowerShell `>` redirection), which is what
// hilog-T04*.txt is too. Decoding them as UTF-8 finds zero matches and would turn every assertion below
// into a red for the wrong reason, so the BOM decides the decoder and the decoded text is checked for
// readability before anything is counted.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, '..', '..');

const EVIDENCE_FILES = ['hilog-T03-raw.txt', 'hilog-T03-after-ui.txt'];

/**
 * Locates `docs/evidence/M2` without depending on the working directory.
 *
 * Candidates, in order: `$QA_EVIDENCE_DIR`; `$QA_DOCS_HOME` (a docs home, with or without its `docs/`
 * child); `<repo>/docs/evidence/M2`, for a job that keeps its documents in-tree; and the job's own docs home
 * under `%TEMP%/dsh-crew/<repo>/<job>`. Same shape as qa/T-19 and qa/T-01, so there is one convention.
 */
function locateEvidenceDir() {
    const candidates = [];
    if (process.env.QA_EVIDENCE_DIR) {
        candidates.push(process.env.QA_EVIDENCE_DIR);
    }
    if (process.env.QA_DOCS_HOME) {
        candidates.push(join(process.env.QA_DOCS_HOME, 'docs', 'evidence', 'M2'));
        candidates.push(join(process.env.QA_DOCS_HOME, 'evidence', 'M2'));
    }
    candidates.push(join(repoRoot, 'docs', 'evidence', 'M2'));

    const slug = repoRoot.replace(/^[\\/]+/, '').replace(/[\\/:]+/g, '-');
    const jobsRoot = join(process.env.TEMP ?? process.env.TMP ?? '/tmp', 'dsh-crew', slug);
    if (existsSync(jobsRoot)) {
        for (const job of readdirSync(jobsRoot)) {
            candidates.push(join(jobsRoot, job, 'docs', 'evidence', 'M2'));
        }
    }
    const found = candidates.find((candidate) => existsSync(candidate));
    return { dir: found ?? '', tried: candidates };
}

const located = locateEvidenceDir();
const HELP = 'the device evidence this case is built on is not here. Looked in:\n  '
    + located.tried.join('\n  ')
    + '\nSet QA_DOCS_HOME to the job\'s docs home (it must contain docs/evidence/M2). qa/gaps.md G4 records '
    + 'that these dumps live outside the repository and that this case is red once the job folder is gone.';

/** Decodes a dump, letting the BOM pick the encoding, and refuses text that decoded to noise. */
function readDump(name) {
    const path = join(located.dir, name);
    assert.equal(existsSync(path), true, name + ' is missing. ' + HELP);
    const bytes = readFileSync(path);
    let text;
    if (bytes[0] === 0xff && bytes[1] === 0xfe) {
        text = bytes.subarray(2).toString('utf16le');
    } else if (bytes[0] === 0xfe && bytes[1] === 0xff) {
        const swapped = Buffer.from(bytes.subarray(2));
        swapped.swap16();
        text = swapped.toString('utf16le');
    } else {
        text = bytes.toString('utf8').replace(/^\uFEFF/, '');
    }
    assert.match(text, /^\d{2}-\d{2} \d{2}:\d{2}:\d{2}\.\d{3}\s/m,
        name + ' decoded to something with no hilog timestamp lines in it. A wrong decoder makes every ' +
        'count below zero, and this case would then pass while proving nothing. First bytes: ' +
        [...bytes.subarray(0, 4)].map((byte) => byte.toString(16)).join(' '));
    assert.equal(text.slice(0, 4000).includes('\uFFFD'), false,
        name + ' decoded with replacement characters in its first 4000 characters: the wrong encoding was ' +
        'assumed. First bytes: ' + [...bytes.subarray(0, 4)].map((byte) => byte.toString(16)).join(' '));
    return text;
}

function countMatches(text, needle) {
    let count = 0;
    let index = text.indexOf(needle);
    while (index !== -1) {
        count++;
        index = text.indexOf(needle, index + needle.length);
    }
    return count;
}

const dumps = new Map(EVIDENCE_FILES.map((name) => [name, readDump(name)]));

test('both windows: the page reports swController:true with a present worker', () => {
    for (const name of EVIDENCE_FILES) {
        const text = dumps.get(name);
        assert.equal(countMatches(text, '"swController":false'), 0,
            name + ' contains a cold start that was NOT controlled by the service worker');
        assert.equal(countMatches(text, '"swController":true') >= 1, true,
            name + ' contains no `"swController":true` line at all, so this item has no observation behind ' +
            'it - a missing field is red, not "not applicable"');

        const lines = text.split(/\r?\n/).filter((line) => line.includes('"swController"'));
        assert.equal(lines.length >= 1, true, name + ': no line carries swController');
        for (const line of lines) {
            assert.equal(line.includes('"swPresent":true'), true,
                name + ' reports swController without swPresent on the same line: the page is controlled by ' +
                'a worker the observation does not say exists. Line: ' + line.slice(0, 400));
            assert.equal(line.includes('"swController":true'), true,
                name + ' has a cold-start line that is not controlled: ' + line.slice(0, 400));
        }
    }
});

test('both windows: the worker was already controlling, so startup took the web branch', () => {
    // DoD 4 says in so many words that `now controlling` and `installed but not controlling yet` are NOT
    // required: a worker that is already controlling is the healthy case, and demanding the other two would
    // redden a passing install. Nothing here counts them.
    for (const name of EVIDENCE_FILES) {
        const text = dumps.get(name);
        assert.equal(countMatches(text, 'Service worker already controlling') >= 1, true,
            name + ' has no "[Bootstrap] Service worker already controlling" line: the page never reached ' +
            'the branch that attaches the service-worker bridge');
    }
});

test('both windows: no unregistration, no missing worker, no error overlay', () => {
    for (const name of EVIDENCE_FILES) {
        const text = dumps.get(name);
        assert.equal(countMatches(text, 'removeStaleServiceWorkers'), 0,
            name + ' shows removeStaleServiceWorkers running: that path belongs to the native request bridge ' +
            'and unregisters the worker that answers the local API prefix (ADR 0009)');
        assert.equal(countMatches(text, 'Removed a stale service worker'), 0,
            name + ' shows a stale service worker being removed');
        assert.equal(countMatches(text, '[HTTP] sw-missing'), 0,
            name + ' shows [HTTP] sw-missing: a request reached the host because no worker answered it, so ' +
            'channel A fell back to the host');
        assert.equal(countMatches(text, '"errorOverlayPresent":true'), 0,
            name + ' shows the upstream red error overlay on screen');

        // `unregister` as a bare word is everywhere in HarmonyOS system noise (WMS, accessibility,
        // ServiceRouter), so only page-console lines count. Deletion of a worker can only be done from the
        // page, and the page's console lines are the only place it would say so.
        const consoleUnregister = text.split(/\r?\n/)
            .filter((line) => line.includes('ARKWEB-CONSOLE'))
            .filter((line) => /unregister/i.test(line));
        assert.deepEqual(consoleUnregister.slice(0, 3), [],
            name + ' has page-console lines about unregistering: something in the page deleted a service ' +
            'worker.\n' + consoleUnregister.slice(0, 3).map((line) => '  ' + line.slice(0, 300)).join('\n'));
    }
});
