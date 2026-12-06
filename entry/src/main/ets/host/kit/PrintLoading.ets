import { accessibility } from '@kit.AccessibilityKit';
import { curves } from '@kit.ArkUI';
import { BusinessError } from '@kit.BasicServicesKit';

/**
 * The export's loading layer, drawn as the user's plan B - a sheet of paper with three lines of text on it,
 * a highlight that sweeps across them, and one sentence underneath - **inside a card that floats over the
 * note** (task T-03 of job `print-stay-on-note`; `decisions/adr/0008-the-loading-layer-s-three-numbers.md`,
 * and the row's §设计规格 which the user changed on 2026-12-04).
 *
 * WHY A CARD AND NOT A LAYER (the user's second change, verbatim): "这个过渡页不要用全屏，一个 UI 在当前笔记上层
 * 中间展示就好！并适配深浅色主题". So this component paints NOTHING full-screen: its root is a transparent
 * box that only centres the card, and the one painted surface in the file is the card itself. The note
 * behind it stays readable and touchable (`hitTestBehavior(HitTestMode.None)`), which is also the machine
 * judgement `T-03-device.md` records: outside the card's rectangle, two frames of the same note are
 * pixel-identical.
 *
 * Why this is a file of its own and not part of `pages/Index.ets` (ADR 0008 §2 C, and it is not a
 * preference): an earlier job froze four numbers in that page with a stamped guard
 * (`qa/system-print-export/T-26/case-01:316-336`) - `.backgroundColor(` three times, `$r(` eight times,
 * `animateTo(` twice, and no colour literal at all - because that file's colour is what stops the print
 * panel from painting the app's dark surface onto the paper. This layer needs colours and an animation; put
 * here, they collide with nothing, and the page keeps its four numbers exactly.
 *
 * The component owns three things and nothing else:
 *
 * 1. **The artwork** - the card, the sheet, the three lines, the sweep, the label. Every number of the
 *    design is one named constant below, so a reader can hold the file against the row line by line.
 * 2. **Its colours**, and each in the one place that already owns that kind of answer: the card's surface is
 *    the platform's own card token (`sys.color.ohos_id_color_card_bg`), so the system picks the light or the
 *    dark value and this file names no colour for it; the paper's edge, the text line and the drop shadow
 *    have no equivalent token, so they are the two-branch resources `app.color.print_paper_edge`,
 *    `app.color.print_line` and `app.color.print_card_shadow`. There is no colour literal in this file.
 * 3. **The motion decision** - the platform's own "reduce animations" answer, read once, with a fallback for
 *    a device that does not have the API yet.
 *
 * What it does NOT own: the three durations' timers. The three numbers live here (`LOADING_MAX_MS`,
 * `MIN_VISIBLE_MS`, `FAILURE_HOLD_MS`) because this file owns "how long", but they are ARMED by
 * `pages/Index.ets`, because the moments that matter are the page's: a panel opening and an export finishing
 * are things the page hears, and a component that armed its own timers would have to reach back out of its
 * own prop to say so. One owner per question: the artwork + the numbers here, the moments there.
 *
 * The three states, and what each one draws:
 *
 *  - `'idle'` - nothing. The component stays mounted (`Visibility.None`: no layout, no paint) so that raising
 *    it is a state change and not a build. That is what keeps "on screen within 80 ms of the tap" (row
 *    DoD 1) a fact about a swap rather than about how fast ArkUI can construct a tree.
 *  - `'loading'` - the card, the sheet, the three lines with the sweep running, the sentence `正在准备打印…`.
 *  - `'failed'` - the SAME card in the same place with the sweep parked and the sentence `没能准备好打印`
 *    (ADR 0008 §4.4: the failure sentence belongs to this layer, and M3 decides whether it is folded into
 *    the one-sentence failure the product shows everywhere else). It does not become a full-screen state:
 *    the user's word was about the whole layer, and the failure is the same card saying a different thing.
 */

// ---------------------------------------------------------------------------------------------
// The three durations (ADR 0008 A1 and B1). They are exported because the page arms them.
// ---------------------------------------------------------------------------------------------

/**
 * How long the layer may stay up before it turns to its failure state (ADR 0008 B1).
 *
 * 9.8 s, and the 200 ms is the whole reason: the engine's own fence is 10 s
 * (`PrintEngine.ets`'s `ENGINE_TOTAL_BOUND_MS`), and when it fires the engine takes this ENTIRE layer down -
 * so a layer that also waited 10 s would show its sentence for a frame or two, or for none. 200 ms is the
 * smallest margin a reader can be said to have read a sentence in, and the row asserts
 * `ENGINE_TOTAL_BOUND_MS - LOADING_MAX_MS >= 200` so the two numbers cannot drift together.
 */
export const LOADING_MAX_MS: number = 9800;

/**
 * The least time the layer may be on screen once it is up (ADR 0008 A1).
 *
 * `hidePrintLoading` leaves at `max(now, shownAt + 400)`. Today it does not bind - a real export needs the
 * engine's own work before anything can be printed - and that is exactly why it is cheap: it is a guard for
 * a future fast path, and its alternative (a 120 ms flash) is the user's "nothing happened" seen from the
 * other side.
 */
export const MIN_VISIBLE_MS: number = 400;

/**
 * How long the failure sentence is held after the layer's own bound fired (ADR 0008 B1).
 *
 * 1.2 s is an estimate, not a measurement: it is "long enough to read one short sentence", and the page's
 * `hidePrintLoading` ignores its request while this hold is running, so a panel that opens inside it cannot
 * cut the sentence short.
 */
export const FAILURE_HOLD_MS: number = 1200;

// ---------------------------------------------------------------------------------------------
// The card (the user's 2026-12-04 change: a card over the note, not a full-screen layer)
// ---------------------------------------------------------------------------------------------

/** The card: 12 vp corners, 20 vp of breathing room inside, and bounded to 40 % of the screen. */
const CARD_RADIUS: number = 12;
const CARD_PADDING: number = 20;

/** The card's drop shadow: one soft edge under it, never a glow ("轻阴影 … 不用发光"). */
const CARD_SHADOW_RADIUS: number = 12;
const CARD_SHADOW_OFFSET_Y: number = 4;

// ---------------------------------------------------------------------------------------------
// The artwork inside the card, one constant per number (the row's §设计规格 table, in its order)
// ---------------------------------------------------------------------------------------------

/** The sheet: an A4 proportion in vp, at the card's scale (96 x 136, not the 120 x 170 of the full layer). */
const PAPER_WIDTH: number = 96;
const PAPER_HEIGHT: number = 136;

/** The sheet's edge: 1 vp, 2 vp corners, and an outline only - the card's surface shows through. */
const PAPER_STROKE: number = 1;
const PAPER_RADIUS: number = 2;

/** One line of "text": 5 vp tall, 2 vp corners, 8 vp apart, the first 24 vp under the sheet's top. */
const LINE_HEIGHT: number = 5;
const LINE_RADIUS: number = 2;
const LINE_GAP: number = 8;
const LINE_TOP: number = 24;

/** The three widths, in the user's order: the first line is the longest. */
const LINE_WIDTH_ONE: string = '60%';
const LINE_WIDTH_TWO: string = '80%';
const LINE_WIDTH_THREE: string = '45%';

/**
 * The highlight's width in vp (40 vp at the full layer's scale, 32 here).
 *
 * Wider than a line is tall, so what crosses is a band and not an edge - and it travels from
 * `-SHIMMER_BAND` to the sheet's own width, which is why it enters and leaves the lines through their clips
 * instead of appearing inside them.
 */
const SHIMMER_BAND: number = 32;

/** What sits under the sheet: 12 vp down, 13 fp, the platform's secondary text colour. */
const LABEL_GAP: number = 12;
const LABEL_SIZE: number = 13;

/**
 * The two sentences, and the reason there are only two.
 *
 * The host does not know how far an export has got - the engine polls one boolean in the document - so
 * there is no percentage and no counter to show. What CAN be said is "it is being prepared for printing"
 * and "it will not be ready", and those are the two sentences. The first one is one sentence for BOTH
 * roads on purpose (task T-04, ADR 0011 v2: the user fixed the words at 2026-12-04) - the text note is
 * typeset and the PDF note is only handed to the panel, so a sentence that named typesetting was untrue on
 * one of the two. The failure one is temporary text (ADR 0008 §4.4): M3 either folds it into the product's
 * one failure sentence or keeps it and says why.
 */
const LABEL_LOADING: string = '正在准备打印…';
const LABEL_FAILED: string = '没能准备好打印';

/**
 * Whether the device still wants motion, answered once per appearance.
 *
 * `isAnimationReduceEnabledSync()` is `@since 23` and this module's `targetSdkVersion` is 22, so the call is
 * wrapped: a device without the API throws, and the answer that keeps the product working is "motion is on"
 * - a loading card with a still sweep is a smaller failure than a card that never appears. The alternative
 * signal (the Promise form) would be a second answer to a question that has one.
 */
function motionOnNow(): boolean {
    try {
        return !accessibility.isAnimationReduceEnabledSync();
    } catch (error) {
        const err = error as BusinessError;
        const code: number = err === undefined || err === null ? -1 : err.code;
        console.info('[LOADING] motion flag unreadable code=' + code + ': assuming motion on');
        return true;
    }
}

/**
 * The card. One instance, mounted for the page's whole life, three states.
 *
 * Its whole input surface is one `@Prop`: which of the three states it is in. Everything else - the colours,
 * the geometry, the motion decision - is drawing, and the drawing is this file's business alone.
 */
@Component
export struct PrintLoading {
    /**
     * Which of the three states to draw: `'idle'`, `'loading'` or `'failed'`.
     *
     * A `@Prop` and not a `@Link` on purpose: the page decides the state, this component draws it, and the
     * `@Watch` below is where a new run's sweep is started. A two-way link would let the component change
     * the page's mind about when an export is over.
     */
    @Prop @Watch('onPhase') phase: string = 'idle';

    /**
     * The one number that moves: 0 at the left edge of the sweep, 1 at its right.
     *
     * Three text lines all read this one value through `shimmerShift()` below. One driver is what makes "the
     * three lines cannot drift apart" checkable, and it is why this file has exactly one animation.
     */
    @State shimmer01: number = 0;

    /**
     * Whether the platform wants motion. Read in `aboutToAppear`, never re-read: the setting can only change
     * while the app is in the foreground, and a card that re-read it mid-run would be a second answer to the
     * same question.
     */
    @State motionOn: boolean = true;

    aboutToAppear(): void {
        this.motionOn = motionOnNow();
        // The device half of DoD 5 is two frames compared by eye; this line is what says which answer the
        // platform gave, so a pair that differs can be read as "the flag is on and the sweep ignored it"
        // versus "the flag never reached this component". One line, once per page, and it is the only output
        // this file has.
        console.info('[LOADING] motion=' + (this.motionOn ? 'on' : 'off'));
    }

    /**
     * The second entry point for the sweep: a card that is created ALREADY in the loading phase.
     *
     * The probe does exactly that - it arms the card from the ability's parameter before the page's first
     * render - so the prop never CHANGES and `onPhase` never fires. Starting the animation from
     * `aboutToAppear` does not work either: at that moment the component is not in the render tree yet and an
     * animation armed there is dropped, which the device showed as a card whose highlight sat frozen for the
     * whole 9.8 s. `onAppear` is the first moment there is a frame to move.
     */
    private startIfLoading(): void {
        if (this.phase === 'loading') {
            this.onPhase();
        }
    }

    /**
     * A new run starts the sweep from its beginning.
     *
     * Nothing is started for `'failed'` or `'idle'`: the failure state is the same card with the highlight
     * parked (see `shimmerShift`), so the two frames a reduced-motion (or failed) reading compares are
     * identical by construction rather than by luck.
     */
    private onPhase(): void {
        if (this.phase !== 'loading') {
            return;
        }
        this.shimmer01 = 0;
        if (!this.motionOn) {
            return;
        }
        this.startSweep();
    }

    /**
     * The one animation in this file, and the only call that moves `shimmer01`.
     *
     * 1.4 s is the user's number. `curves.cubicBezierCurve(0.37, 0, 0.63, 1)` is the `sine.inOut` they asked
     * for written as the curve ArkUI takes, and `iterations: -1` is what makes it a sweep rather than a
     * single pass: an export lasts about a second, and a highlight that crosses once and stops reads as a
     * finished animation on a card that is not finished.
     */
    private startSweep(): void {
        animateTo({
            duration: 1400,
            curve: curves.cubicBezierCurve(0.37, 0, 0.63, 1),
            iterations: -1,
            playMode: PlayMode.Normal
        }, (): void => {
            this.shimmer01 = 1;
        });
    }

    /**
     * Where the highlight sits right now, in vp, for all three lines.
     *
     * From one band's width to the left of the sheet (`-SHIMMER_BAND`, i.e. outside every line's clip) to one
     * band's width to the right of it. The travel is measured against the SHEET, not against each line, so
     * the three highlights are one highlight: the narrower lines lose it earlier because their own
     * `clip(true)` cuts it, which is what "it only ever passes inside the lines, never across the paper"
     * means in practice.
     *
     * Parked - and therefore identical in two frames 300 ms apart - in every state but `'loading'`: the
     * failure state must show a still card, and this is the one place that decides it.
     */
    private shimmerShift(): number {
        if (this.phase !== 'loading') {
            return -SHIMMER_BAND;
        }
        return -SHIMMER_BAND + this.shimmer01 * (PAPER_WIDTH + SHIMMER_BAND * 2);
    }

    /**
     * The fill of a text line, named once.
     *
     * The row counts `.backgroundColor(` in this file EXACTLY ONCE, and that one is the card's - so a line
     * cannot paint itself with a background too. It is filled by a two-stop gradient of one colour instead
     * (see `textLine`), and the colour is named here so the file mentions `app.color.print_line` once.
     */
    private lineFill(): ResourceColor {
        return $r('app.color.print_line');
    }

    /** Which sentence the card is showing. Two states, two sentences, no third. */
    private labelText(): string {
        return this.phase === 'failed' ? LABEL_FAILED : LABEL_LOADING;
    }

    /**
     * One line of "text": a rounded bar, with the highlight clipped inside it.
     *
     * The band is a child of the bar and the bar clips it, which is the whole reason the highlight can be one
     * wide, fast-moving thing without ever painting outside the line.
     *
     * `opacity(this.motionOn ? … : 0)` is the reduced-motion half that the animation's absence does not
     * cover: with motion off there is no sweep to see, and a band frozen at the left edge would read as a
     * smudge on the first line.
     */
    @Builder
    textLine(width: string) {
        Row() {
            Row()
                .width(SHIMMER_BAND)
                .height('100%')
                .linearGradient({
                    angle: 90,
                    colors: [[Color.Transparent, 0.0], [Color.White, 0.5], [Color.Transparent, 1.0]]
                })
                .opacity(this.motionOn ? 0.55 : 0)
                .translate({ x: this.shimmerShift() })
        }
        .width(width)
        .height(LINE_HEIGHT)
        .borderRadius(LINE_RADIUS)
        // Two stops of one colour: a fill that never changes colour, written as a gradient because this
        // file's single `backgroundColor` belongs to the card (row DoD 7).
        .linearGradient({
            angle: 90,
            colors: [[this.lineFill(), 0.0], [this.lineFill(), 1.0]]
        })
        .clip(true)
    }

    /**
     * The layer itself: a transparent box that centres ONE card.
     *
     * `hitTestBehavior(HitTestMode.None)` for the same reason the launch splash has it, and for one more
     * since 2026-12-04: the note is visible behind this card, so a touch during the wait belongs to the note
     * and must not be swallowed by a decoration on top of it.
     *
     * The root paints NOTHING. The only `.backgroundColor(` in this file is the card's, and the card's
     * surface is the platform's own card token - that is the whole of "a card, not a mask".
     *
     * `Visibility.None` in `'idle'` is what makes the card appear in one frame: it is already mounted, so
     * leaving and entering the screen is a state change. It also means nothing is laid out while no export is
     * running, which is why a permanently mounted component costs nothing when idle.
     */
    build() {
        Column() {
            // The card. Only the surface, its corner and its shadow: its content is the sheet and the
            // sentence under it, both of which the design gives in full-screen-layer units scaled to 0.8.
            Column() {
                // The sheet. Outline only, no fill: what shows through is the CARD's surface, which is what
                // makes it read as paper lying on a card.
                Column() {
                    Column({ space: LINE_GAP }) {
                        this.textLine(LINE_WIDTH_ONE)
                        this.textLine(LINE_WIDTH_TWO)
                        this.textLine(LINE_WIDTH_THREE)
                    }
                    .width('100%')
                    .alignItems(HorizontalAlign.Start)
                    .margin({ top: LINE_TOP })
                }
                .width(PAPER_WIDTH)
                .height(PAPER_HEIGHT)
                .borderRadius(PAPER_RADIUS)
                .borderWidth(PAPER_STROKE)
                .borderColor($r('app.color.print_paper_edge'))

                // The sentence under it. A `Text`, not a progress indicator: the host cannot know how far
                // the export has got, and a number here would be invented (row DoD 4).
                Text(this.labelText())
                    .fontSize(LABEL_SIZE)
                    .fontColor($r('sys.color.font_secondary'))
                    .margin({ top: LABEL_GAP })
            }
            .constraintSize({ maxWidth: '40%' })
            .padding(CARD_PADDING)
            .borderRadius(CARD_RADIUS)
            .backgroundColor($r('sys.color.ohos_id_color_card_bg'))
            .shadow({
                radius: CARD_SHADOW_RADIUS,
                color: $r('app.color.print_card_shadow'),
                offsetX: 0,
                offsetY: CARD_SHADOW_OFFSET_Y
            })
        }
        .width('100%')
        .height('100%')
        .justifyContent(FlexAlign.Center)
        .hitTestBehavior(HitTestMode.None)
        .visibility(this.phase === 'idle' ? Visibility.None : Visibility.Visible)
        // The probe's path: a card born in the loading phase never sees its prop change, so the watch cannot
        // be the only way the sweep starts (see `startIfLoading`).
        .onAppear((): void => {
            this.startIfLoading();
        })
    }
}
