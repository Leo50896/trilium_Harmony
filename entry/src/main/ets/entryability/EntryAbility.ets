import { AbilityConstant, UIAbility, Want } from '@kit.AbilityKit';
import { window } from '@kit.ArkUI';
import { BusinessError } from '@kit.BasicServicesKit';

import { HostRuntime } from '../host/HostRuntime';
import { Insets } from '../host/Insets';
import { systemBarColors, SystemBarColors } from '../core/system-bars';

/**
 * The colour used when the start window's resource cannot be read at all - a fallback, no longer the
 * answer (task T-02, ADR 0001).
 *
 * Until T-02 this constant WAS the colour: one hex, so a light phone got the same dark start window
 * as a dark one. The colour now lives in `AppScope/resources/{base,dark}/element/color.json` - one
 * value per system colour mode, under one name - and `startWindowBackground()` resolves it with the
 * same resource name the page paints with. What is left here is the floor: the light (base) value, so
 * a device whose resource manager refuses the read still gets a start window instead of the
 * platform's default.
 *
 * It may be used in exactly two places: this declaration and the `return` after a failed read. A
 * third use would be a colour that ignores the system mode, which is the defect T-02 removes.
 */
const START_WINDOW_BACKGROUND: string = '#FFFFFF';

/**
 * The icon colour asked for while the page loads. It is handed to `systemBarColors` as the page's text
 * colour, which is the function's second input, and the function still decides: on a light start window
 * the white it was asked for would lose to black, because the icons are chosen by contrast and not by
 * this line.
 */
const START_WINDOW_ICON_COLOR: string = '#FFFFFF';

/**
 * How the window background - the surface the bottom gesture strip shows through - is retried, and how
 * many times.
 *
 * Measured on the device (T-41 evidence §1.2): asking for that colour before `loadContent` answers
 * `1300002 This window state is abnormal. [window][setWindowBackgroundColor]`. The window accepts it a
 * moment after its content is attached, and the retry is what catches that moment. The two numbers keep
 * the whole retry inside the loading phase this task is about (`8 x 120 ms` is under a second after the
 * content is attached), and they make it give up rather than retry for ever: after that the platform
 * colour stays until T-40's watch paints the bars at page end, which is the pre-T-41 behaviour and not a
 * worse one. The error is reported once, when the retries are spent, never once per attempt.
 */
const STRIP_RETRY_MS: number = 120;
const STRIP_RETRY_ATTEMPTS: number = 8;

/**
 * The start window's four bar properties for one already-resolved background colour, or `null` when
 * that colour cannot be understood at all.
 *
 * The colour is a parameter and not a constant since T-02: the start window follows the system colour
 * mode, so the one place allowed to decide it is `startWindowBackground()` (ADR 0001). Keeping the
 * decision in `core/system-bars.ts` and the value here is what lets a light phone get light bars.
 */
function bootstrapColors(background: string): SystemBarColors | null {
    return systemBarColors({
        background: background,
        text: START_WINDOW_ICON_COLOR
    });
}

/**
 * A colour as `resourceManager.getColorSync` answers it - one number, 0xAARRGGBB - written the way the
 * window API wants it, `#RRGGBB` (task T-02).
 *
 * Why a conversion at all: both window calls take a colour, not a `Resource`, so the ability has to
 * resolve the resource itself to keep the same name the page paints with. The alpha byte is dropped
 * rather than carried along: the two window surfaces are opaque, and an alpha left in the number is
 * read as part of the red channel - a light start window would come out almost black.
 */
function hexFromColorNumber(color: number): string {
    const rgb: number = color & 0xFFFFFF;
    let hex: string = '#';
    for (let shift: number = 16; shift >= 0; shift -= 8) {
        const channel: number = (rgb >> shift) & 0xFF;
        const digits: string = channel.toString(16).toUpperCase();
        hex += digits.length < 2 ? '0' + digits : digits;
    }
    return hex;
}

export default class EntryAbility extends UIAbility {
    onCreate(want: Want, launchParam: AbilityConstant.LaunchParam): void {
        // customizeSchemes has to run before the first Web component exists, so it
        // cannot wait for the page (web-host.md §Style).
        HostRuntime.initSchemes();
        console.info('[BOOT] EntryAbility.onCreate');
    }

    onWindowStageCreate(windowStage: window.WindowStage): void {
        // The status bar is painted first and the page is asked for afterwards. The start window is
        // painted `start_window_background` (`AppScope/resources/{base,dark}/element/color.json`: the
        // light or the dark value, chosen by the system colour mode since T-02), and until task T-40's
        // first synchronisation lands - measured here about 2.2 s after launch, because it waits for
        // the page's theme stylesheet - the platform keeps the two bars WHITE. So the loading animation
        // the user watches has two white strips on the app.
        //
        // The window's own background - the layer the bottom gesture strip shows through - is a different
        // surface and is painted from the load callback below: that is the first moment the window
        // accepts it (measured, see `paintBootstrapStrip`), and it is still well before the page's theme
        // can arrive.
        this.paintBootstrapBars(windowStage).then((): void => {
            windowStage.loadContent('pages/Index', (error: BusinessError) => {
                if (error !== undefined && error.code !== 0) {
                    console.error('[BOOT-ERROR] loadContent code=' + error.code + ' msg=' + error.message);
                    return;
                }
                console.info('[BOOT] loadContent pages/Index ok');
                this.paintBootstrapStrip(windowStage, 0);
            });
        });
    }

    /**
     * Paints the two system bars in the start window's colour, before the page exists (task T-41).
     *
     * Why the window rather than the page: the status bar and the bottom gesture strip are painted by
     * the system from the window's properties, and the `Web` component sits inside the safe area, so the
     * page can never reach them. The status bar takes its colour from here and keeps it for the whole
     * load, which is what removes the white strip at the top.
     *
     * This is a one-shot paint. Once the page arrives, T-40's once-a-second watch in `host/Insets.ets`
     * takes the bars over and settles them on the page's own colour, so nothing here is repeated.
     *
     * Never rejects, deliberately. The page is loaded when this promise settles, so a rejection here is
     * not a lost frame: it is an app that never asks for its page and sits on the start window for ever.
     * A window that refuses the call is one logged line, and the page loads with the platform's own bar
     * colours - which is the state before this task, not a worse one.
     */
    private async paintBootstrapBars(windowStage: window.WindowStage): Promise<void> {
        try {
            // The four colours are the tested decision (`core/system-bars.ts`), fed with the colour
            // the resource just resolved for THIS system mode - not a copy of the rule, and not a
            // copy of the value, living here.
            const background: string = this.startWindowBackground();
            const colors: SystemBarColors | null = bootstrapColors(background);
            if (colors === null) {
                console.info('[BOOT] bootstrap bars left alone: not a colour ' + background);
                return;
            }
            const win: window.Window = await windowStage.getMainWindow();
            const properties: window.SystemBarProperties = {
                statusBarColor: colors.statusBarColor,
                statusBarContentColor: colors.statusBarContentColor,
                navigationBarColor: colors.navigationBarColor,
                navigationBarContentColor: colors.navigationBarContentColor
            };
            await win.setWindowSystemBarProperties(properties);
            console.info('[BOOT] bootstrap bars=' + colors.statusBarColor + '/' + colors.statusBarContentColor);
        } catch (error) {
            const err = error as BusinessError;
            console.error('[BOOT-ERROR] bootstrap bars code=' + err.code + ' msg=' + err.message);
        }
    }

    /**
     * Paints the window's own background - the surface the bottom gesture strip shows through - in the
     * start window's colour (task T-41).
     *
     * Why this is a second call and not part of the first one: `setWindowBackgroundColor` answers
     * `1300002 This window state is abnormal.` when it is asked before the page is loaded (measured on
     * the device, T-41 evidence §1.2), while `setWindowSystemBarProperties` already works at that moment.
     * So the status bar is painted before the page and the strip is painted as soon as the window
     * accepts it, from the load callback - both before the page's own theme can arrive, which is the
     * whole point.
     *
     * The retry exists for the same reason: the window reports that state for a few frames after its
     * content is attached. It is bounded (see `STRIP_RETRY_MS`), and once it is spent the strip is left
     * to T-40's watch rather than retried for the life of the app - a second poller here would fight the
     * one in `host/Insets.ets` for the same two surfaces.
     *
     * The hand-over is one-way, and that is what makes the retry safe. The two writers race, and losing the
     * race in the wrong direction is permanent: a retry that lands after the page's first sync puts the
     * start window's colour back on the gesture strip, while the status bar keeps the page's - and
     * `host/Insets.ets` will not correct it, because the page's colours are still what its key records, so
     * its next tick returns early. So every attempt asks `barsTakenOver()` first and stops dead when the
     * page owns the bars. Measured: the gap between `loadContent ok` and the page's first sync was 968 ms
     * and this retry budgets 960 ms, so that race is not theoretical - it was only ever won by timing.
     */
    private paintBootstrapStrip(windowStage: window.WindowStage, attempt: number): void {
        // One-way hand-over (task T-41): the page owns the bars, so nothing here may write again.
        if (Insets.barsTakenOver()) {
            console.info('[BOOT] bootstrap strip stops: the page owns the bars');
            return;
        }
        const colors: SystemBarColors | null = bootstrapColors(this.startWindowBackground());
        if (colors === null) {
            return;
        }
        this.paintStripOnce(windowStage, colors.navigationBarColor).then((failure: string): void => {
            if (failure.length === 0) {
                console.info('[BOOT] bootstrap strip=' + colors.navigationBarColor + ' attempt=' + attempt);
                return;
            }
            if (attempt + 1 >= STRIP_RETRY_ATTEMPTS) {
                console.error('[BOOT-ERROR] bootstrap strip not painted after ' + STRIP_RETRY_ATTEMPTS +
                    ' attempts (' + failure + '); the platform colour stays until the page paints the bars');
                return;
            }
            setTimeout((): void => {
                this.paintBootstrapStrip(windowStage, attempt + 1);
            }, STRIP_RETRY_MS);
        });
    }

    /**
     * One attempt at the window background: `''` when it took, or the window's own refusal as one line of
     * text, which the caller reports only once the retries are spent.
     */
    private async paintStripOnce(windowStage: window.WindowStage, color: string): Promise<string> {
        try {
            const win: window.Window = await windowStage.getMainWindow();
            await win.setWindowBackgroundColor(color);
            return '';
        } catch (error) {
            const err = error as BusinessError;
            return 'code=' + err.code + ' msg=' + err.message;
        }
    }

    /**
     * The colour the start window and both bars are painted with on THIS device, in THIS system colour
     * mode (task T-02, ADR 0001).
     *
     * Why the ability resolves a resource at all: the system paints the start window from
     * `module.json5`'s `$color:start_window_background`, which can only be a resource, and the page
     * above paints the same name with `$r(...)`. The two window calls take colours rather than
     * resources, so this is the one translation that keeps the three surfaces on one origin - without
     * it the bars would need a hex of their own and the system bar would go back to disagreeing with
     * the window on one of the two modes.
     *
     * `getColorSync` answers in the CURRENT configuration, so the light/dark branch is the platform's:
     * there is no colour-mode comparison here, and none is wanted - a second answer to the same
     * question is how a phone switched while the app runs ends up with two colours.
     *
     * The call takes the resource ID rather than the `Resource` object: the SDK this module is built
     * against deprecates the `Resource` overload (`@ohos.resourceManager.d.ts`, "deprecated since 20,
     * useinstead getColorSync(resId: number)"), and an id is the same value that overload would have
     * read - the build prints no deprecation warning for this line.
     *
     * Never throws, deliberately, and it is the same reasoning as `paintBootstrapBars`: this colour
     * decides whether the first frames are visible at all, so an unreadable resource is one logged
     * line and the light value, not an exception. The light value is the safer floor because it is
     * also what the base (no-qualifier) resource holds.
     */
    private startWindowBackground(): string {
        try {
            return hexFromColorNumber(this.context.resourceManager.getColorSync(
                $r('app.color.start_window_background').id));
        } catch (error) {
            const err = error as BusinessError;
            console.error('[BOOT-ERROR] start window colour not readable code=' + err.code +
                ' msg=' + err.message + '; using the light fallback');
            return START_WINDOW_BACKGROUND;
        }
    }

    onWindowStageDestroy(): void {
        console.info('[BOOT] onWindowStageDestroy');
    }

    onForeground(): void {
        console.info('[BOOT] onForeground');
    }

    onBackground(): void {
        console.info('[BOOT] onBackground');
    }

    onDestroy(): void {
        // The loopback listener is the process's, and a listener nobody stops is a
        // listener that outlives its app. Stopping it here (rather than in
        // onBackground) keeps resume working: the page's own requests go to this
        // server, so tearing it down when the app is merely backgrounded would
        // break the first fetch after returning.
        HostRuntime.instance().shutdown();
        console.info('[BOOT] onDestroy');
    }
}
