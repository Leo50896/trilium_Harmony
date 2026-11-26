/**
 * Page-side chunked delivery, load order 31 (task T-47) - channel B's caller side, the assembling half.
 *
 * Boundary contract: `docs/design/api/web-network.md`, §4.2 (frame format), §4.3 (the state machine),
 * §4.4 (the two timers and the page's ceilings), §4.5 (the dispatch, which lives in the other file) and
 * Rules 19-24 (cited by rule, never by document version).
 *
 * Why this is a file of its own rather than more code in `30-bridge-http.js`: that file's identity is
 * "the one thing that creates `window.__triliumHostApi` and `window.__triliumHostDeliver`", and
 * `qa/T-09` and `qa/T-03b` pin it by that identity. Assembly - slots, `seq` bookkeeping, two timers - is
 * a different job. The direction of the call is one way: this file imports the other one's
 * `settleChunked()`, and that file does not know this one exists.
 *
 * The load order is the file-name prefix (`compatibility/README.md`): 31 is injected right after 30, and
 * before the upstream entry script, so the host's very first frame always finds the entry point here.
 *
 * Nothing at the top level touches `window`: the module is also imported by
 * `qa/T-47/chunk-assembly.test.mjs` under Node, where a bare touch of `window` is a ReferenceError.
 * Everything that needs the page runs inside `install()`.
 */

import { settleChunked } from './30-bridge-http.js';

/** The ids this file serves; anything else belongs to another channel (§B0.2, Rules 19). */
const KIND_HTTP = 'http';

/** §4.2: `seq === 0` is the head frame, `seq >= 1` carries the body. */
const HEAD_SEQ = 0;

/** §4.4: `total` is the frame count INCLUDING the head, so a chunked answer is never one frame. */
const MIN_FRAMES = 2;
const MAX_FRAMES = 1024;

/**
 * §4.4/Rules 24: the answer ceiling, the same number as `core/deliver-plan.ts`'s `MAX_ANSWER_CHARS`.
 *
 * The page checks it on the head frame, before a single body frame has been stored: a node that only
 * found out at the end would have held the whole body first.
 */
const MAX_ANSWER_CHARS = 128 * 1024 * 1024;

/**
 * §4.1/Rules 24: the host's frame size, the same number as `core/deliver-plan.ts`'s `MAX_CHUNK_CHARS`.
 *
 * Declared here so the two numbers move together, and NOT enforced: a cut that would split a surrogate
 * pair moves one character later (§4.2), so a legal segment is `MAX_CHUNK_CHARS` or one character more
 * - a check against this number would refuse exactly the frame that protects an emoji.
 */
const MAX_CHUNK_CHARS = 4 * 1024 * 1024;

/** §4.4: the two timers. One of them alone is a different bug, which is why there are two. */
const CHUNK_GAP_MS = 30000;
const CHUNK_TOTAL_MS = 300000;

/** The three names §4.4/Rules 23 let this side speak. */
const E_CHUNK_BAD = 'E_CHUNK_BAD';
const E_CHUNK_INCOMPLETE = 'E_CHUNK_INCOMPLETE';
const E_TOO_LARGE = 'E_TOO_LARGE';

/**
 * One entry per answer being assembled, keyed by the id the request was given (§4.3).
 *
 * A Map and not "the current one": the engine's pull loop prefetches the next chunk while the current
 * one is applied (`packages/trilium-core/src/services/sync.ts`), so two large answers really are in the
 * air at once and their frames interleave (contract §Delivery). One shared slot would mix them into an
 * answer that parses and is wrong.
 */
const slots = new Map();

/** The ids this file is currently assembling - a diagnostic, and what the cases read. */
export function openSlotIds() {
    return [...slots.keys()];
}

/**
 * A named failure as a head frame: `{"error": "E_CHUNK_BAD: …"}`.
 *
 * Every failure of this machinery leaves through `settleChunked()`, which is what rejects the pending
 * request, so the name reaches the engine untouched (Rules 23) and there is one rejecting path, not two.
 */
function failureHead(message) {
    return JSON.stringify({ error: message });
}

/** Hands the request behind `id` its named failure, and drops its slot's memory first. */
function rejectSlot(id, slot, message) {
    if (slot !== undefined) {
        forget(id, slot);
    }
    settleChunked(id, failureHead(message), '');
}

/** Drops one slot: its timers, its stored segments, and the reference from this module. */
function forget(id, slot) {
    if (slot.gapTimer !== null) {
        clock.clearTimeout(slot.gapTimer);
        slot.gapTimer = null;
    }
    if (slot.totalTimer !== null) {
        clock.clearTimeout(slot.totalTimer);
        slot.totalTimer = null;
    }
    // The assembled pieces are the largest thing this module holds; on a failure they are thrown away
    // with the slot rather than left for a console.log to keep alive (§4.3, and the §4.7 budget).
    slot.pieces.clear();
    slot.headText = '';
    if (slots.get(id) === slot) {
        slots.delete(id);
    }
}

/**
 * §4.4: one of the two timers ran out - the answer is not coming, and it is named that way.
 *
 * Both timers call this, and both are cleared by `forget()` on the way out, so the two can never settle
 * one request twice: whichever fires first drops the slot, and the second one finds nothing to do.
 */
function expire(id, slot) {
    if (slots.get(id) !== slot) {
        return;
    }
    const arrived = slot.arrived;
    const total = slot.total;
    rejectSlot(id, slot, E_CHUNK_INCOMPLETE + ': deliver ' + arrived + '/' + total);
}

/** §4.4: the gap timer restarts on every frame, so "one late frame" and "no more frames" differ. */
function armGapTimer(id, slot) {
    if (slot.gapTimer !== null) {
        clock.clearTimeout(slot.gapTimer);
    }
    slot.gapTimer = clock.setTimeout(() => expire(id, slot), CHUNK_GAP_MS);
}

/**
 * The page's timers, behind one indirection.
 *
 * Not a test hook for its own sake: §4.4's two timers are 30 s and 300 s, and a case that had to wait
 * for either one would take five minutes to prove the other. `setClock()` swaps this object for a
 * clock the case drives, so the same code path runs and time is what moves.
 */
const pageClock = {
    setTimeout: (callback, ms) => setTimeout(callback, ms),
    clearTimeout: (handle) => clearTimeout(handle)
};

let clock = pageClock;

/**
 * Swaps the clock this module arms its timers on; `null` puts the page's own back.
 *
 * Only for the cases (`qa/T-47/chunk-assembly.test.mjs`). Nothing in the page calls it: the two timers
 * are §4.4's, and the interval between them is what tells "a frame is late" from "the answer is not
 * coming".
 */
export function setClock(replacement) {
    clock = replacement === null || replacement === undefined ? pageClock : replacement;
    return clock;
}

/** One frame, as the host injects it: `window.__triliumHostDeliverChunk(id, seq, total, text)`. */
export function deliverChunk(id, seq, total, text) {
    const name = String(id);
    const dash = name.indexOf('-');
    const prefix = dash > 0 ? name.substring(0, dash) : '';
    if (prefix !== KIND_HTTP) {
        // Not a second delivery point (§B0.2 rule 2): an id of another channel is named once and
        // dropped, because `kit-`/`download-` answers have their own handlers.
        console.info('[HOSTDELIVER] chunk for a foreign id ' + name);
        return;
    }
    const frameSeq = Number(seq);
    const frameTotal = Number(total);
    const frameText = typeof text === 'string' ? text : '';
    if (frameSeq === HEAD_SEQ) {
        headFrame(name, frameTotal, frameText);
        return;
    }
    bodyFrame(name, frameSeq, frameText);
}

/**
 * §4.3: `seq === 0` opens the slot - it is the only frame that carries the status, headers and length.
 *
 * Everything the head claims is checked BEFORE a slot exists, so a forged or broken head costs no
 * memory: `total` decides how big a table this would open (§4.4: 2..1024) and `chars` decides how big
 * an answer may become (0..128 MiB).
 */
function headFrame(id, total, text) {
    if (slots.has(id)) {
        // One answer has one head (§4.3). The first head's slot is dropped with the failure, because
        // "which of the two heads is the answer" has no right answer.
        rejectSlot(id, slots.get(id), E_CHUNK_BAD + ': a second head frame for one answer');
        return;
    }
    if (!Number.isInteger(total) || total < MIN_FRAMES || total > MAX_FRAMES) {
        rejectSlot(id, undefined, E_CHUNK_BAD + ': total ' + total);
        return;
    }
    let head;
    try {
        head = JSON.parse(text);
    } catch (error) {
        rejectSlot(id, undefined, E_CHUNK_BAD + ': the head frame is not JSON');
        return;
    }
    const chars = head !== null && typeof head === 'object' ? head.chars : undefined;
    if (!Number.isInteger(chars) || chars < 0) {
        rejectSlot(id, undefined, E_CHUNK_BAD + ': chars ' + chars);
        return;
    }
    if (chars > MAX_ANSWER_CHARS) {
        rejectSlot(id, undefined, E_TOO_LARGE + ': deliver ' + chars + ' bytes');
        return;
    }
    slots.set(id, {
        id: id,
        total: total,
        chars: chars,
        headText: text,
        // `seq` -> the segment that arrived first for it. Keyed by `seq` because arrival order among the
        // body frames is not promised and the pieces may come backwards (§4.3 "顺序"); the head frame
        // itself is the one frame that must come first, and DoD 4 measures that separately.
        pieces: new Map(),
        arrived: 0,
        gapTimer: null,
        totalTimer: null
    });
    const slot = slots.get(id);
    // Both timers start here, on the head frame (§4.4). One of them alone is a different bug: the gap
    // alone cannot end a trickle that never finishes, and the total alone makes a stall at frame 3 look
    // like a five-minute wait.
    armGapTimer(id, slot);
    slot.totalTimer = clock.setTimeout(() => expire(id, slot), CHUNK_TOTAL_MS);
}

/** §4.3: `seq >= 1` stores one segment; the last one assembles and settles the answer. */
function bodyFrame(id, seq, text) {
    const slot = slots.get(id);
    if (slot === undefined) {
        // Either the head has not arrived yet (illegal: the head is the frame that opens an answer) or
        // this id was never a request of this page. `settleChunked()` sorts the two apart: a real
        // request is rejected by name, an unknown id is one log line and nothing else (Rules 3).
        rejectSlot(id, undefined, E_CHUNK_BAD + ': a body frame arrived before the head frame');
        return;
    }
    if (!Number.isInteger(seq) || seq < 1 || seq >= slot.total) {
        // A frame number outside 1..total-1 is not a frame of THIS answer, and it can do real damage:
        // counting it would fill `arrived` early, and the join reads `pieces.get(seq)` for every seq in
        // range - so the missing place would be spliced in as `undefined`, giving text that is the right
        // length and wrong content. Refused by name instead of stored (§4.4 lets `E_CHUNK_BAD` cover a
        // frame that is not a frame).
        rejectSlot(id, slot, E_CHUNK_BAD + ': seq ' + seq);
        return;
    }
    if (slot.pieces.has(seq)) {
        // A repeated frame is normal delivery, not corruption (§4.3): the copy that arrived first holds
        // the place and the second one is dropped with a line, because turning "repeated" into "failed"
        // would fail an answer that is entirely intact.
        console.info('[HOSTDELIVER] duplicate frame id=' + id + ' seq=' + seq);
        return;
    }
    slot.pieces.set(seq, text);
    slot.arrived += 1;
    if (slot.arrived === slot.total - 1) {
        complete(id, slot);
        return;
    }
    armGapTimer(id, slot);
}

/**
 * §4.3: all body frames in - join them in `seq` order, check the length, settle.
 *
 * `assembled = assembled + segment` in ascending `seq`, never `segments.join('')`: V8's string append is
 * a rope, while `join` copies the whole answer once more at the exact moment every piece is still in
 * memory (§4.7 rule 2, Rules 21).
 */
function complete(id, slot) {
    const headText = slot.headText;
    const total = slot.total;
    const chars = slot.chars;
    let assembled = '';
    for (let seq = 1; seq < total; seq++) {
        assembled = assembled + slot.pieces.get(seq);
    }
    forget(id, slot);
    if (assembled.length !== chars) {
        // The one check that separates "every frame arrived" from "every frame arrived in the right
        // place": a repeated-plus-missing pair can otherwise join into text that parses and is wrong.
        settleChunked(id, failureHead(E_CHUNK_BAD + ': assembled ' + assembled.length + ' of ' + chars), '');
        return;
    }
    settleChunked(id, headText, assembled);
}

/**
 * Installs the entry point on the page.
 *
 * Created once and never reassigned (§B0.2 rule 1, Rules 19): the host may be in the middle of a
 * 26-frame answer when a second `install()` runs, and replacing the entry would strand it. The
 * `typeof window` guard is what keeps the module importable under Node.
 */
export function install() {
    if (typeof window === 'undefined') {
        return null;
    }
    if (window.__triliumHostDeliverChunk === undefined || window.__triliumHostDeliverChunk === null) {
        window.__triliumHostDeliverChunk = deliverChunk;
    }
    return window.__triliumHostDeliverChunk;
}

// The start-up call: this runs when the module is evaluated in the page, after 30-bridge-http.js has
// installed the entry, and before upstream's entry script. Under Node it runs nothing at all.
if (typeof window !== 'undefined') {
    install();
}
