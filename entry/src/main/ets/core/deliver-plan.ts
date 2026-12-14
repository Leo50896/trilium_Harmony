/**
 * The pure half of chunked delivery (task T-46).
 *
 * Boundary contract: `docs/design/api/web-network.md` v10, the callee side. This file is where the
 * host decides WHAT it is going to send, and it is a file of its own for one reason: `NativeHttp.ets`
 * imports `@kit.*`, so plain Node cannot load it, and `qa/run-all.ps1` could never run a case against
 * a decision that lives inside it. Every other pure-logic file in this repository
 * (`core/serve-plan.ts`, `core/http-shape.ts`, `core/http-destination.ts`, `core/kit-shape.ts`) exists
 * for the same reason. So: no `@ohos.*`, no `enum`, no `namespace`, no default export - plain Node has
 * to be able to `import` this file and call it.
 *
 * The decision it makes is one sentence (§4.1): an answer whose body is at most one frame goes the way
 * it always went; one that is bigger is cut into frames; one that is bigger than a whole answer is
 * refused by name. Nothing here builds an answer, parses a body or touches the page: the host fills in
 * the head frame (`headAnswerText` below), `HostRuntime` injects the frames, and the page puts them back
 * together.
 *
 * Why the frame size is also the split threshold (§4.1): a split answer is then always at least two
 * body frames long, so the page never meets a "chunked" answer that is not one. And why 4 MiB at all
 * (ADR 0014): one injection is one script, `JSON.stringify` doubles a frame's worst case (quotes and
 * backslashes in a JSON body), and 4 MiB puts that worst case back inside the 8 MB this project has
 * treated as "one safe injection" since T-09.
 */

/**
 * One frame's body, in characters (contract §4.1, pinned by `qa/T-46` and by nothing else).
 *
 * Changing this number means changing the contract and both sides of the boundary: the page keeps the
 * same name and the same value (`compatibility/overlay/standalone/31-deliver-chunks.js`, T-47), and a
 * number that only moved on one side decides nothing.
 */
export const MAX_CHUNK_CHARS: number = 4 * 1024 * 1024;

/**
 * The largest body one answer may carry, in characters (contract §4.4).
 *
 * Above this the request is refused by name (`E_TOO_LARGE: deliver <chars> bytes`) and no frame is
 * sent - not truncated into a shorter answer, because a body the page parses as complete but wrong is
 * worse than an answer that says it was too big.
 *
 * In practice this ceiling is unreachable: the platform's own response-body limit is 100 MB
 * (`core/http-shape.ts`'s `MAX_RESPONSE_BYTES`), so a bigger body never reaches the host at all. It
 * exists to bound what the page is asked to allocate from a frame the host itself did not carefully
 * count - it is a backstop, not a policy.
 */
export const MAX_ANSWER_CHARS: number = 128 * 1024 * 1024;

/** The three answers `planDelivery` can give. Exported as strings, not as an `enum` (see the header). */
export const DELIVERY_SINGLE: string = 'single';
export const DELIVERY_CHUNKED: string = 'chunked';
export const DELIVERY_REFUSE: string = 'refuse';

/**
 * What the host is about to send, decided from the body's length alone (contract §B0.1).
 *
 * The five fields below are the contract's; `frames` is the host's own addition and is derived, never
 * independent - it is `1 + (bounds.length - 1)` for a split answer and 0 otherwise. It travels with the
 * plan because the one success line §4.4 asks for reports it (`frames=`), and a frame count worked out
 * twice is a frame count that can disagree with itself.
 *
 * `text` is deliberately empty for a split answer: only `NativeHttp` knows the status and the headers,
 * so it fills the head frame in. A plan that guessed them here would be a second author of §4.2's shape.
 */
export interface PreparedAnswer {
    /** `DELIVERY_SINGLE`, `DELIVERY_CHUNKED` or `DELIVERY_REFUSE`. */
    kind: string;
    /** `single`: the whole answer text (filled by the host). `chunked`: the head frame. `refuse`: `''`. */
    text: string;
    /** `chunked`: the body, exactly as it arrived. Everything else: `''`. */
    body: string;
    /** `chunked`/`refuse`: the body's total character count. `single`: 0 (the answer text is the whole thing). */
    chars: number;
    /** `chunked`: `[0, b1, ..., chars]`. Everything else: `[]`. */
    bounds: number[];
    /** `chunked`: how many injections this answer takes, head frame included. Everything else: 0. */
    frames: number;
}

/** The head frame (§4.2), written as its own interface so its three keys and their order are visible. */
interface HeadFrame {
    status: number;
    headers: Record<string, string>;
    chars: number;
}

/**
 * Decides the route for one body, and for a split answer also where the cuts are.
 *
 * `text` is the response body as text: for a `text` response the platform's own string, for an
 * `arraybuffer` response the base64 `NativeHttp.ets` produced. Either way the judgement is
 * `String.length` - characters, not bytes (§4.1) - and it is made BEFORE anything parses the body, so
 * a 60 MB answer is never held as a parsed object just to find out how big it is (§4.6).
 */
export function planDelivery(text: string): PreparedAnswer {
    const body: string = typeof text === 'string' ? text : '';
    const chars: number = body.length;
    if (chars > MAX_ANSWER_CHARS) {
        return {
            kind: DELIVERY_REFUSE,
            text: '',
            body: '',
            chars: chars,
            bounds: [],
            frames: 0
        };
    }
    if (chars <= MAX_CHUNK_CHARS) {
        // The v9 route, and it stays byte for byte the v9 route: the host builds one answer and one
        // script carries it. Every piece of evidence this project has (M3-M5) came through here.
        return {
            kind: DELIVERY_SINGLE,
            text: '',
            body: '',
            chars: 0,
            bounds: [],
            frames: 0
        };
    }
    const bounds: number[] = cutBody(body);
    return {
        kind: DELIVERY_CHUNKED,
        text: '',
        body: body,
        chars: chars,
        bounds: bounds,
        // The head frame plus one frame per segment. `bounds` has one more entry than the segment
        // count, so this is the same number as `1 + (bounds.length - 1)` - written once, here.
        frames: bounds.length
    };
}

/**
 * The head frame's JSON text (§4.2), the `seq 0` of every split answer.
 *
 * Three keys, in this order, and no fourth: the body is not here - it is in the frames after this one -
 * and that is the point. The page has to be able to say "this answer is N characters" before it
 * allocates anything for those characters.
 *
 * Header names are lowercased because the page reads this object with the same code that reads a single
 * answer's headers (B2: "keys all lower case"). A header that arrived twice-cased must not become two
 * keys here.
 */
export function headAnswerText(status: number, headers: Record<string, string>, chars: number): string {
    const given: Record<string, string> = headers === null || headers === undefined ? {} : headers;
    const lowered: Record<string, string> = {};
    for (const name of Object.keys(given)) {
        lowered[name.toLowerCase()] = given[name];
    }
    const frame: HeadFrame = {
        status: status,
        headers: lowered,
        chars: chars
    };
    return JSON.stringify(frame);
}

/**
 * Where to cut a body that is longer than one frame, as `[0, b1, ..., chars]`.
 *
 * Two rules, both from §4.2, and both about the page being able to put the pieces back:
 *
 * - **a cut never splits a surrogate pair.** If offset `end` would fall between a high surrogate and the
 *   low one that completes it, the cut moves ONE character later. The cost is that one segment carries
 *   one more character and the next one fewer; the gain is that every frame is, on its own, legal
 *   UTF-16. A frame that is not is a frame any layer in between may "repair" - and one emoji quietly
 *   becomes two question marks.
 * - **the body's last offset is its length**, so `bounds[len-1]` to `chars` is the final segment and the
 *   segments together are exactly the body, with no character counted twice and none dropped.
 *
 * A move forward that would land on the end of the body is dropped instead of pushed: there is nothing
 * left to cut, and the final offset below ends that segment at the very end anyway.
 */
function cutBody(body: string): number[] {
    const chars: number = body.length;
    const bounds: number[] = [0];
    let start: number = 0;
    while (start + MAX_CHUNK_CHARS < chars) {
        let end: number = start + MAX_CHUNK_CHARS;
        if (isHighSurrogate(body.charCodeAt(end - 1)) && isLowSurrogate(body.charCodeAt(end))) {
            end = end + 1;
        }
        if (end >= chars) {
            break;
        }
        bounds.push(end);
        start = end;
    }
    bounds.push(chars);
    return bounds;
}

function isHighSurrogate(code: number): boolean {
    return code >= 0xD800 && code <= 0xDBFF;
}

function isLowSurrogate(code: number): boolean {
    return code >= 0xDC00 && code <= 0xDFFF;
}
