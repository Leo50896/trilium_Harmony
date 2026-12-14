/**
 * When the shell may take its launch splash away, and what "the page is ready" means while it waits
 * (task T-01 of job `cold-start-splash-hold`).
 *
 * Why this file exists. The shell covers the screen with its own splash until the product page has its
 * first note row. Task T-19 made the page announce that moment (`first-tree-row`) and the shell listen
 * for it; task T-01 of `first-boot-splash-hang` added the 8 s bound as the second, unconditional way
 * out. The user reported on 2026-12-08 that the cover stays up about 8 s on EVERY cold start, and the
 * device says why:
 *
 *     run   load-end   body-mobile   splash-hidden   first-tree-row
 *     base1   251.5       910.5         1268.3           1372.5      (row = hidden + 104.2)
 *     base2   237.4       841.3         1161.1           1259.3      (row = hidden +  98.2)
 *     base3   235.8       859.0         1166.5           1250.1      (row = hidden +  83.6)
 *
 * (page clock, `8AZUT26915005580`, three cold starts; the captures and the six readings are in
 * `qa/cold-start-splash-hold/T-01/evidence/`.) The row is LATE, not missing: it lands 83-104 ms AFTER upstream hides its own
 * splash. The host's page-phase window (task T-19, `host/HostRuntime.ets`) stops asking at the first
 * sample that sees `splash-hidden` - `samples=10`/`samples=11` in those captures - and the row is one
 * tick past that edge, so the phase it was waiting for could never be announced. The cover then fell
 * through to the 8 s bound: `[SPLASH] fading out reason=bound` at 7866 / 7867 / 7869 ms, every time.
 *
 * So the shell now asks the page for that one fact itself, and keeps asking until it comes. This file
 * is the decision half of that watch - the half that can be decided from a desk: the shell owns the
 * timer, the controller and the fade; here is only "may the cover go, ask again, or stop".
 *
 * The two rules, and why they are written down rather than left in the page:
 *
 *   - {@link rowInDocument} - the answer to the ask. Exactly ONE token means ready. Everything else -
 *     an empty answer, an error, anything a page that could not be asked gives back - means "not yet".
 *     The failure this refuses is a splash that uncovers a blank window because a read failed, which is
 *     the one thing T-01 DoD 3 forbids.
 *   - {@link readyDecision} - what the watch does with that answer. A row ends the cover, whether or not
 *     the budget is spent. No row asks again while the budget lasts, and then STOPS: it never fades
 *     without a row, and it never grows into a second deadline of its own. The 8 s bound in
 *     `pages/Index.ets` stays the one fallback for a page that renders no row at all - the setup wizard
 *     of a fresh install is exactly that page (`qa/first-boot-splash-hang/T-01/`).
 *
 * Why the rules live in a file of their own. They are a whole launch's worth of the same claim, replayable
 * from plain Node: no phone, no timer, no `@ohos.*` - this module imports nothing and answers one boolean
 * and one of five words, so `qa/cold-start-splash-hold/T-01/case-01-ready-signal-arrives.test.mjs` can
 * drive the three measured cold starts through it, beside the retired rule (stop asking at
 * `splash-hidden`) that produced the 6.7 s wait. What this file deliberately does NOT decide: how often
 * the shell asks, which timer it clears, what it does when the controller is gone, and how the splash is
 * drawn - those stay in `pages/Index.ets`, which is the only caller.
 */

/** The ask's answer when the first note row is in the document. */
export const READY_ROW: string = 'row';

/** The ask's answer when it is not - and the answer the shell substitutes when it could not ask at all. */
export const READY_NONE: string = 'none';

/** End the cover: the row the launch was waiting for is there. */
export const READY_DISMISS: string = 'dismiss';

/** No row yet and budget left: ask again on the next tick. */
export const READY_ASK: string = 'ask';

/** Stop asking: there is no cover to end, or the watch's budget is spent. */
export const READY_STOP: string = 'stop';

/**
 * Whether one answer to the ask says "the first note row is in the document".
 *
 * One token, and nothing else. The comparison is deliberately not "contains row", not "non-empty", and
 * not "truthy": the caller substitutes {@link READY_NONE} for a failed ask, and a rule that read an
 * absent answer as ready would dismiss the cover on a page nobody managed to look at.
 *
 * One layer of quoting comes off first, and the device is why. `runJavaScript` answers with the script's
 * result JSON-encoded, so a script that returns `"row"` hands back `"row"` WITH the quotes - the shell's
 * own splash claim has always logged `[SPLASH] page marker "marked"` for exactly that reason. The first
 * build of this task compared the raw answer, read `"row"` as "not yet" on all forty asks, and the cover
 * went to the 8 s bound exactly as before (the job folder's capture `fix1`; its readings are in
 * `qa/cold-start-splash-hold/T-01/evidence/README.md`). One layer
 * and no more: the token itself can never contain a quote, so `""row""` is not the row.
 */
export function rowInDocument(answer: string): boolean {
    let text: string = answer.trim();
    if (text.length >= 2 && text.charAt(0) === '"' && text.charAt(text.length - 1) === '"') {
        text = text.substring(1, text.length - 1);
    }
    return text === READY_ROW;
}

/**
 * What the watch does after one answer.
 *
 * `splashVisible` is the shell's own field: false once the fade has finished. It is checked first
 * because it is the more final fact - with no cover on screen there is nothing to end, and a watch that
 * answered {@link READY_DISMISS} there would ask `dismissSplash` for a second fade over nothing.
 *
 * `rowPresent` is {@link rowInDocument} of the answer, so this function never parses anything itself.
 *
 * `asksLeft` is how many asks the watch has left AFTER this one. It only matters when no row came: at
 * zero the watch stops instead of asking again. Stopping is silent on purpose - the cover stays up and
 * the 8 s bound ends it, exactly as before this task, so a launch whose page never renders a row is no
 * worse off than it was.
 */
export function readyDecision(splashVisible: boolean, rowPresent: boolean, asksLeft: number): string {
    if (!splashVisible) {
        return READY_STOP;
    }
    if (rowPresent) {
        return READY_DISMISS;
    }
    if (Number(asksLeft) <= 0) {
        return READY_STOP;
    }
    return READY_ASK;
}
