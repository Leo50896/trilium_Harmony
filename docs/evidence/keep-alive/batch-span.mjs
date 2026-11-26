// Recomputes the layout batch's span for every capture in this folder, from the captures alone.
//
// T-62's README quotes one batch span per cold start. This is the definition it uses, written
// down so the numbers can be recomputed instead of believed:
//
//   the batch is the SAME 154 layout-chunk URLs in every run - the page bundle is byte identical
//   across the two builds (see the README's build table) and every capture holds the same 324 host
//   requests - and its URL set is the largest clump of `/src/` arrivals in `cold-base-1` whose
//   consecutive arrivals are less than 50 ms apart;
//   the span is from the first of those requests entering respond() (`[HTTP] start` epoch) to the
//   last of them reaching its write (`[HTTP] request` epoch), and the per-chunk cost is that span
//   divided by 154.
//
// Usage (from anywhere):  node docs/evidence/keep-alive/batch-span.mjs
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const DIR = dirname(fileURLToPath(import.meta.url));

function linesOf(name) {
    return readFileSync(join(DIR, name + '.txt'), 'utf8').split('\n')
        .map((line) => {
            const m = /^(\d+\.\d+) {2}\[HTTP\] (start|request) /.exec(line);
            if (m === null) {
                return null;
            }
            return { t: Number(m[1]), kind: m[2], url: / (?:url|path)=(\S+)/.exec(line)[1] };
        })
        .filter((entry) => entry !== null);
}

/** Each `[HTTP] start` with the `[HTTP] request` that follows it: one request, one answer. */
function pairsOf(name) {
    const all = linesOf(name);
    const out = [];
    for (let i = 0; i < all.length; i++) {
        if (all[i].kind !== 'start') {
            continue;
        }
        for (let j = i + 1; j < all.length; j++) {
            if (all[j].kind === 'request') {
                out.push({ start: all[i].t, end: all[j].t, url: all[i].url });
                break;
            }
        }
    }
    return out;
}

const first = linesOf('cold-base-1').filter((entry) => entry.kind === 'start' && entry.url.startsWith('/src/'));
let best = [];
let current = [first[0]];
for (let i = 1; i < first.length; i++) {
    if (first[i].t - first[i - 1].t < 0.05) {
        current.push(first[i]);
    } else {
        if (current.length > best.length) {
            best = current;
        }
        current = [first[i]];
    }
}
if (current.length > best.length) {
    best = current;
}
const batchUrls = best.map((entry) => entry.url);
console.log('batch: ' + batchUrls.length + ' requests, ' + new Set(batchUrls).size + ' distinct URLs (from cold-base-1)');
console.log('');
console.log('run              n    span ms  per chunk ms');
for (const name of ['cold-base-1', 'cold-base-2', 'cold-base-3',
    'twowrites-1', 'twowrites-2', 'twowrites-3', 'twowrites-4', 'twowrites-5',
    'coalesced-1', 'coalesced-2', 'coalesced-3', 'coalesced-4', 'coalesced-5']) {
    const pairs = pairsOf(name).filter((pair) => batchUrls.indexOf(pair.url) >= 0);
    const span = Math.round((Math.max(...pairs.map((pair) => pair.end))
        - Math.min(...pairs.map((pair) => pair.start))) * 1000);
    console.log(name.padEnd(16), String(pairs.length).padEnd(4), String(span).padEnd(8),
        (span / pairs.length).toFixed(2));
}
