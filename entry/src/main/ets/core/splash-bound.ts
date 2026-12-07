/**
 * What the shell's 8 s bound is allowed to do, and when (task T-01 of job `first-boot-splash-hang`).
 *
 * Why this file exists. `pages/Index.ets` covers the window with its own splash until the product page
 * reports its first note row, and a page that never reports one must not be able to leave that cover up
 * for the whole session - so task T-19 armed a one-shot 8 s bound (`SPLASH_BOUND_MS`) as the second,
 * unconditional way out. The privacy gate (ADR 0038) then put a second screen above the same cover: for
 * a fresh install the page is not even navigated to until the user presses 「同意并继续」, and fading
 * while the gate is up would uncover a blank document.
 *
 * The two rules met badly. `dismissSplash` refused to fade while the gate was up - correctly - but the
 * bound CALLED it, and a `setTimeout` fires once: the launch's only unconditional way out was spent on a
 * refusal. If the user then read the policy for longer than those 8 s, the page started afterwards with
 * no trigger left at all, because the first-boot path (the setup wizard) renders no `.tn-tree-row`, so
 * `first-tree-row` never arrives either. Measured three times on `8AZUT26915005580`, the only variable
 * being how long the reader spent on the gate: 4 s reached the wizard, 15 s and 40 s+ never did.
 *
 * So the refusal and the spending are now two separate facts, and they are the two functions here:
 *
 *   - {@link boundDecision} - what a bound that has just come due does. `wait` means "the gate is still
 *     the screen": do not fade, and do not treat the bound as delivered either;
 *   - {@link rearmBoundAfterGate} - whether closing the gate owes the launch a new bound of the same
 *     length. It does exactly when the cover is still up and no bound is counting down, i.e. when the
 *     one that came due was refused. On the fast path - the user agreed inside those 8 s - the original
 *     timer is still running and must NOT be restarted, or a launch that today ends at 8 s would end at
 *     8 s after the tap.
 *
 * Together they give one guarantee that does not depend on how long the gate stays up: after the gate
 * closes, the cover leaves within `SPLASH_BOUND_MS`, which is what `pages/Index.ets` has always promised
 * a page that reports nothing.
 *
 * Why the rules live in a file of their own. They are the half of this behaviour that can be decided
 * from a desk: no phone, no timer, no `@ohos.*` - this module imports nothing and answers booleans and
 * two words, so `qa/first-boot-splash-hang/T-01/case-01-bound-survives-the-gate.test.mjs` drives a
 * whole launch through it from plain Node, and does so beside the retired rule (wait, arm nothing) that
 * hangs. What this file deliberately does NOT decide: which timer to clear, when the page is released,
 * and how the splash is drawn - those stay in `pages/Index.ets`, which is the only caller.
 */

/** The bound's answer when nothing is between the cover and the page: fade, exactly as since T-19. */
export const BOUND_DISMISS: string = 'dismiss';

/** The bound's answer while the privacy gate is the screen: leave the cover alone, and stay owed. */
export const BOUND_WAIT: string = 'wait';

/**
 * What a bound that has just come due does.
 *
 * `splashVisible` is the shell's `splashVisible` (false once the fade has finished). It comes first
 * because it is the more final fact: with no cover on screen there is nothing to hold, and the caller's
 * own `!splashVisible` guard turns this answer into a no-op either way - which is why it answers
 * {@link BOUND_DISMISS} rather than inventing a third word for it.
 *
 * `consentNeeded` is the shell's `consentNeeded`. While it is true the `Web` has not been navigated to
 * yet (`onControllerAttached` holds the navigation until the gate is answered), so the layer under the
 * cover is not a page at all: fading here would show the window's own colour, which is the defect the
 * gate's guard exists for. {@link BOUND_WAIT} says so, and says the launch still owes its deadline.
 */
export function boundDecision(splashVisible: boolean, consentNeeded: boolean): string {
    if (!splashVisible) {
        return BOUND_DISMISS;
    }
    if (consentNeeded) {
        return BOUND_WAIT;
    }
    return BOUND_DISMISS;
}

/**
 * Whether closing the gate owes the launch a new bound.
 *
 * `boundArmed` is "a bound is still counting down" - `splashBoundTimer >= 0` in the shell. Two of its
 * three combinations are the interesting ones:
 *
 *  - cover up, nothing armed: the bound that came due was refused by the gate, and the launch has no
 *    deadline any more. This is the case this file was written for, and the answer is yes;
 *  - cover up, one still armed: the user agreed before the original 8 s were up. Restarting the clock
 *    here would make the fast path slower than it has ever been (8 s plus the tap), for no gain - the
 *    bound already on its way is the deadline the launch is owed.
 *
 * With no cover there is nothing to bound, whatever the timer says.
 */
export function rearmBoundAfterGate(splashVisible: boolean, boundArmed: boolean): boolean {
    return splashVisible && !boundArmed;
}

/**
 * The least cover-time a page that has just been navigated to is owed (task T-05 of job
 * `cold-start-splash-hold`).
 *
 * The launch's 8 s bound is armed in `aboutToAppear`, i.e. BEFORE the privacy gate, and the gate keeps a
 * first install on screen for as long as the reader wants. `rearmBoundAfterGate` above arms a new bound
 * when the gate's close finds NONE counting down - which is right, and which does not cover the launch
 * whose gate is answered at 7.6 s: there the old bound is still armed, so nothing is re-armed, and it
 * fires a third of a second into the page's life. Measured three times on `8AZUT26915005580`, the gate
 * answered at 7.60-7.64 s, the cover leaving at `loadUrl + 310 / 332 / 350 ms` while the page's own word
 * (`.setup-container`) arrived at `+1 217 / 1 222 / 1 311 ms` - about a second of empty screen, and one
 * photograph of it (`qa/cold-start-splash-hold/T-05/evidence/`).
 *
 * So the bound needs a floor, measured from the gate's close: a page that is only now starting may not
 * have its cover taken away sooner than this. It is a measurement with a margin, not a taste - the longest
 * first-word time measured on either device is 2 400 ms (the emulator's wizard), and the phone needs
 * 1 100-1 600 ms for a note page or a wizard - and it is deliberately shorter than the bound itself, so
 * this can only ever delay a deadline, never create one.
 */
export const GATE_FLOOR_MS: number = 3000;

/**
 * Whether the gate's close owes the starting page a whole bound (task T-05 of job
 * `cold-start-splash-hold`).
 *
 * `splashVisible` and `boundArmed` are the same two facts {@link rearmBoundAfterGate} takes, in the same
 * order, and the answers are deliberately disjoint: this one says yes only when a bound is STILL counting
 * down (the other rule's case is "no bound armed"), so the two can never both ask for an arming and the
 * launch can never end up with two timers.
 *
 * `remainingMs` is how much of the running bound is left - `pages/Index.ets` records the arming moment for
 * exactly this question. A remainder at or above {@link GATE_FLOOR_MS} is left alone: the page has a
 * deadline in front of it and restarting the clock would delay a launch that has always ended at 8 s.
 */
export function rearmForTheStartingPage(splashVisible: boolean, boundArmed: boolean, remainingMs: number): boolean {
    if (!splashVisible) {
        return false;
    }
    if (!boundArmed) {
        return false;
    }
    return Number(remainingMs) < GATE_FLOOR_MS;
}
