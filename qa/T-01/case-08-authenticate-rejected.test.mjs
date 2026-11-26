// Case C-08 - task T-01, DoD item 4 (job `remove-biometric-lock`).
//
// Proves: a page that still calls `authenticate` is refused by `parseKitCall` with the failure name
// `E_INVALID_REQUEST` - not `E_TIMEOUT`, not `E_UNAVAILABLE`, not anything else - and that the same
// refusal is what an empty payload gets too, so the refusal is about the METHOD being gone and not
// about a field the payload happens to be missing.
//
// Why this file exists at all, given `qa/T-01/biometric-removed.test.mjs` already has a DoD 4 case:
// that case was written by the engineer who did the deletion, while looking at the code. This one is
// written from the DoD sentence alone, in its own file, and it does not import or edit that one. Where
// the two overlap the assertions are deliberately taken from a different angle: this file pins the
// failure NAME against an explicit list of names it must not be, and it adds the empty-payload input
// the DoD does not spell out. Overlap here is the point, not an accident.
//
// ---------------------------------------------------------------------------------------------
// Why the empty payload `{}` is here, and why it is the assertion that actually bites
// ---------------------------------------------------------------------------------------------
// DoD 4 gives one input, `{ "title": "x" }`. On that input alone, `E_INVALID_REQUEST` does NOT prove
// the capability is gone: a still-present `authenticate` whose `title` was missing would answer with
// the very same name. So both inputs are fed, and they must fail the same way:
//
//   - if `authenticate` did not exist, the method guard fires before the payload is ever read, so
//     `{"title":"x"}` and `{}` are refused with the same name and the same detail;
//   - if `authenticate` still existed with payload validation, `{"title":"x"}` would be ACCEPTED
//     while `{}` would be refused for a missing field - two different outcomes, and the second one
//     would be green on its own. That is the failure mode this file is built to stop.
//
// `{}` alone would therefore be a weaker check than `{"title":"x"}` alone, and the other way round.
// The pair, plus the equality below, is the check.
//
// ---------------------------------------------------------------------------------------------
// Where the "error name" is read, and why not from `error.name`
// ---------------------------------------------------------------------------------------------
// `parseKitCall` throws `new Error(E_... + ': ' + detail)`; the wire form of every failure is
// `{"error": "E_...: detail"}` (kit-shape.ts header, `toKitError`), and the page branches on "the
// first word of this string". So in this product the failure NAME of a thrown refusal is the `E_...`
// token at the head of `error.message` - `error.name` is `'Error'` for all of them, by construction.
// Asserting `error.name === 'E_INVALID_REQUEST'` would be red today for a reason that is not a DoD 4
// defect at all: it would measure a spelling this product never used. `failureNameOf()` below reads
// the name where the product writes it, and it fails loudly if there is no name to read.
//
// One thing this file deliberately does NOT assert: that "no dialog pops up". DoD 4 says that half is
// guaranteed by DoD 3 (the name is not in either closed set) and DoD 5 (the panel files are gone), so
// a case here would only restate them.
import { test } from 'node:test';
import assert from 'node:assert/strict';

// Plain Node loads this `core/*.ts` file with its types stripped - the same way `qa/T-12`, `qa/T-28`
// and the engineer's own case reach it. No `@ohos.*` import and no `enum` lives in it, which is why
// this works without a build.
import { parseKitCall } from '../../entry/src/main/ets/core/kit-shape.ts';

/** `authenticate` is the method the biometric lock lived behind; the deletion withdrew this name. */
const RETIRED_METHOD = 'authenticate';

/** The one name a call to a method that does not exist may be refused with. */
const EXPECTED_NAME = 'E_INVALID_REQUEST';

/**
 * The names the refusal must NOT be. Each one is a real name in this product, which is what makes
 * this list worth writing out: `E_UNAVAILABLE` is "not built yet" (the router's fallback for a name
 * the parser let through) and `E_TIMEOUT` was `authenticate`'s own (§C5). A page that still calls
 * `authenticate` must learn "never existed", not borrow either of those two.
 */
const FORBIDDEN_NAMES = [
    'E_TIMEOUT',
    'E_UNAVAILABLE',
    'E_BUSY',
    'E_TOO_LARGE',
    'E_CANCELLED',
    'E_INTERNAL',
    'E_LOCKED_OUT',
    'E_AUTH_FAILED'
];

/**
 * The failure name of a thrown refusal: the `E_...` code the product puts at the head of the message.
 *
 * It asserts the shape instead of returning a default, so a message that carries no name is a failure
 * here rather than a comparison against an empty string somewhere below.
 */
function failureNameOf(error) {
    const message = typeof error?.message === 'string' ? error.message : String(error);
    const match = /^([A-Z][A-Z0-9_]*):\s/.exec(message);
    assert.notEqual(match, null,
        'the refusal carries no `E_...` name at the head of its message, so nothing downstream can ' +
        'branch on it: ' + JSON.stringify(message));
    return match[1];
}

/**
 * Calls `parseKitCall` with one request text and returns what came back, or the refusal it threw.
 *
 * Returning both outcomes lets a case say "it did not throw" in the words of the DoD ("it was
 * ACCEPTED") instead of letting a `type` error stand in for the finding.
 */
function attempt(requestJson) {
    try {
        const accepted = parseKitCall(RETIRED_METHOD, requestJson);
        return { threw: false, accepted, name: null, message: null };
    } catch (error) {
        return {
            threw: true,
            accepted: null,
            name: failureNameOf(error),
            message: typeof error?.message === 'string' ? error.message : String(error)
        };
    }
}

/** Asserts one input is refused by name, and refused for the right reason. */
function assertRefusedAsUnknownMethod(requestJson) {
    const result = attempt(requestJson);

    assert.equal(result.threw, true,
        'parseKitCall still ACCEPTED an `authenticate` call with ' + requestJson + ' and returned ' +
        JSON.stringify(result.accepted) + '. The capability has to leave the closed set, not merely ' +
        'stop being dispatched - otherwise the name stays honoured and a page keeps using it');

    assert.equal(result.name, EXPECTED_NAME,
        requestJson + ' was refused, but not as ' + EXPECTED_NAME + ': the failure name was ' +
        result.name + ' (' + JSON.stringify(result.message) + '). A name the channel never had is ' +
        EXPECTED_NAME + '; ' + FORBIDDEN_NAMES.join('/') + ' would all mean something else');
    for (const name of FORBIDDEN_NAMES) {
        assert.notEqual(result.name, name,
            requestJson + ' was refused as ' + name + ': that name belongs to a capability this ' +
            'channel still has, so borrowing it would tell the page the wrong story: ' +
            JSON.stringify(result.message));
    }

    // The refusal has to be about the method, not about the payload: the method guard runs before the
    // request text is parsed, so the detail names `authenticate` and asks for no field of it.
    assert.match(result.message, new RegExp(RETIRED_METHOD),
        'the refusal does not name `' + RETIRED_METHOD + '`, so it is not saying the method is ' +
        'unknown: ' + JSON.stringify(result.message));
    assert.equal(/\bis required\b/.test(result.message), false,
        'the refusal asks for a field of `' + RETIRED_METHOD + '` instead of refusing the method ' +
        'itself - that reads as "the capability exists, the payload was incomplete": ' +
        JSON.stringify(result.message));

    return result;
}

test('DoD 4: `authenticate` is refused, and the failure name is E_INVALID_REQUEST', () => {
    assertRefusedAsUnknownMethod('{"title":"x"}');
});

test('DoD 4: the empty payload is refused the same way, so the refusal is the method and not a field', () => {
    assertRefusedAsUnknownMethod('{}');
});

test('DoD 4: both inputs fail identically, which is what the method guard firing first looks like', () => {
    const withTitle = attempt('{"title":"x"}');
    const withNothing = attempt('{}');

    assert.equal(withTitle.threw, true,
        'the two inputs cannot be compared while one of them is accepted: ' +
        JSON.stringify(withTitle.accepted));
    assert.equal(withNothing.threw, true,
        'the two inputs cannot be compared while one of them is accepted: ' +
        JSON.stringify(withNothing.accepted));

    assert.equal(withTitle.name, withNothing.name,
        'the two payloads were refused with different names (' + withTitle.name + ' vs ' +
        withNothing.name + '): a refusal that depends on the payload is a refusal from a capability ' +
        'that still exists and validates its request, not from a method that is gone');
    assert.equal(withTitle.message, withNothing.message,
        'the two payloads were refused with different details:\n  {"title":"x"} -> ' +
        JSON.stringify(withTitle.message) + '\n  {}           -> ' + JSON.stringify(withNothing.message) +
        '. The method guard fires before the request text is read, so the detail cannot mention a ' +
        'payload at all');
});
