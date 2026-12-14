import { AbilityConstant, UIAbility, Want } from '@kit.AbilityKit';
import { window } from '@kit.ArkUI';
import { BusinessError } from '@kit.BasicServicesKit';

import { HostRuntime } from '../host/HostRuntime';
import { systemBarColors, SystemBarColors } from '../core/system-bars';
import { TRANSPARENT_BAR_COLOR } from '../core/insets';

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
        // No want parameter is read here any more (task T-07, ADR 0012 v3 A1): the three probes of M1, T-03
        // and T-05 were this file's only readers of one, so `aa start … --ps <anything>` is now a silent
        // no-op - the parameter arrives at a line that does not exist. Nothing replaced them: the real entry
        // is the contract's `notePath` field on the kit channel (§C7), which arrives at `PrintFile.ets`.
    }

    /**
     * A second `aa start …` on the already-running process (this ability is a singleton, so a second start
     * does not run `onCreate`: it arrives here, with its own want).
     *
     * Until task T-07 this was the scaffolding's re-arm door and nothing else - M1's five-exports-in-one-
     * process measurement and T-05's five failure cells each needed the probes armed several times without a
     * reinstall. The probes are gone (ADR 0012 v3 A1), so what is left is the one observation line the device
     * records read to know which launch a run belongs to. It takes no want argument in its body on purpose:
     * there is no parameter this app reads any more.
     */
    onNewWant(want: Want, launchParam: AbilityConstant.LaunchParam): void {
        console.info('[BOOT] EntryAbility.onNewWant');
    }

    onWindowStageCreate(windowStage: window.WindowStage): void {
        // Three steps, in this order, and the order is the whole of them (task T-23, ADR 0030 §决定).
        //
        // 1. The window takes the whole screen BEFORE the page exists. `setWindowLayoutFullScreen`
        //    applies with the next layout pass, so a request made after `loadContent` would let the
        //    first pass lay the page out inside the safe area and a second one move it - the jump the
        //    user reported, done by our own hand.
        // 2. Both bars are made transparent, with only their icon colour decided (task T-41's
        //    ordering, kept: the platform paints two white strips until something sets them).
        // 3. The page is asked for.
        //
        // The window's own background - the layer the bottom gesture strip shows through - is NOT
        // painted from here any more (task T-22 DoD 4), and since task T-23 there is no strip left to
        // paint at all: the window reserves none of the screen, both bars paint nothing, and the page
        // covers every pixel of it (`pages/Index.ets` no longer expands any edge either).
        this.enterFullScreen(windowStage).then((): void => {
            this.paintBootstrapBars(windowStage).then((): void => {
                windowStage.loadContent('pages/Index', (error: BusinessError) => {
                    if (error !== undefined && error.code !== 0) {
                        console.error('[BOOT-ERROR] loadContent code=' + error.code + ' msg=' + error.message);
                        return;
                    }
                    console.info('[BOOT] loadContent pages/Index ok');
                });
            });
        });
    }

    /**
     * Asks the window for a full-screen layout and reads the answer back (task T-23, CRD 0015 §要什么 1,
     * ADR 0030 §决定 1).
     *
     * Why the window and not a component: `expandSafeArea` cannot reach the status bar at all - the
     * SDK's own rule is that the attribute only works where a component's boundary overlaps the safe
     * area, and a component laid out INSIDE that area never touches its top edge. So the whole screen
     * can only be given to this app by the window API, and the four per-component expansions task
     * T-21 added are retired with it (`pages/Index.ets`).
     *
     * Why the read-back: the SDK documents this call as applying on the next frame and reporting
     * nothing - a window that cannot honour it answers as if it had. `getImmersiveModeEnabledState()`
     * is therefore the only evidence that the window really reserves nothing. Measured on the device
     * the answer is `true`; a `false` is logged on its own line, because that one line is what turns
     * "the bars look wrong" into a diagnosis (`evidence/T-23-device.md` asks for it by name).
     *
     * Never rejects, deliberately, and for the same reason `paintBootstrapBars` never does: the page
     * is loaded when this promise settles, so a rejection here is not a lost frame - it is an app that
     * sits on the start window for ever. A window that refuses is one logged line and the page loads
     * anyway.
     *
     * What that fallback looks like, stated plainly because it is not a good layout: the declaration
     * in `host/Insets.ets` says "the window reserves nothing" (all four edges are the page's), so on a
     * window that kept its safe area the page would reserve the 42vp and the 28vp a second time and
     * the title row would slide down 42vp again - the band task T-22 removed. That is why a `false`
     * from `getImmersiveModeEnabledState()` is an ERROR line and not an info one: it is not a setup
     * that works differently, it is the one state in which the task's own premise is false, and the
     * line is what says so. The device measured `true`; see `evidence/T-23-device.md`.
     */
    private async enterFullScreen(windowStage: window.WindowStage): Promise<void> {
        try {
            const win: window.Window = await windowStage.getMainWindow();
            await win.setWindowLayoutFullScreen(true);
            const immersive: boolean = win.getImmersiveModeEnabledState();
            if (immersive) {
                console.info('[BOOT] full screen immersive=true');
            } else {
                console.error('[BOOT-ERROR] full screen not applied immersive=false');
            }
        } catch (error) {
            const err = error as BusinessError;
            console.error('[BOOT-ERROR] full screen code=' + err.code + ' msg=' + err.message);
        }
    }

    /**
     * Paints the two system bars' icons before the page exists (task T-41; transparency since T-23).
     *
     * Why the window rather than the page: the status bar and the bottom gesture strip are drawn by
     * the system from the window's properties, and the page can never reach them. Until task T-23 this
     * paint also coloured the bars' BACKGROUNDS with the start window's colour, because the bars were
     * a surface of their own beside the page. The window is full screen now, both backgrounds are
     * `TRANSPARENT_BAR_COLOR` (the system paints no strip at all), and what is left of this paint is
     * the icon colour - which is still a decision, made by `core/system-bars.ts` from the colour the
     * start window resolved to (white on the dark start window, black on the light one).
     *
     * This is a one-shot paint. Once the page arrives, T-40's once-a-second watch in `host/Insets.ets`
     * takes the icons over and settles them on the page's own colours, so nothing here is repeated.
     *
     * Never rejects, deliberately. The page is loaded when this promise settles, so a rejection here is
     * not a lost frame: it is an app that never asks for its page and sits on the start window for ever.
     * A window that refuses the call is one logged line, and the page loads with the platform's own
     * icon colour - which is the state before this task, not a worse one.
     */
    private async paintBootstrapBars(windowStage: window.WindowStage): Promise<void> {
        try {
            // The icon colour is the tested decision (`core/system-bars.ts`), fed with the colour the
            // resource just resolved for THIS system mode - not a copy of the rule, and not a copy of
            // the value, living here. What it decides about the BACKGROUND is no longer used: that is
            // the transparent constant below, and the background input still matters because the
            // icon colour is chosen by contrast against it.
            const background: string = this.startWindowBackground();
            const colors: SystemBarColors | null = bootstrapColors(background);
            if (colors === null) {
                console.info('[BOOT] bootstrap bars left alone: not a colour ' + background);
                return;
            }
            const win: window.Window = await windowStage.getMainWindow();
            const properties: window.SystemBarProperties = {
                statusBarColor: TRANSPARENT_BAR_COLOR,
                statusBarContentColor: colors.statusBarContentColor,
                navigationBarColor: TRANSPARENT_BAR_COLOR,
                navigationBarContentColor: colors.navigationBarContentColor
            };
            await win.setWindowSystemBarProperties(properties);
            console.info('[BOOT] bootstrap bars=' + TRANSPARENT_BAR_COLOR +
                ' icons=' + colors.statusBarContentColor);
        } catch (error) {
            const err = error as BusinessError;
            console.error('[BOOT-ERROR] bootstrap bars code=' + err.code + ' msg=' + err.message);
        }
    }

    /**
     * The colour the start window and both bars are painted with on THIS device, in THIS system colour
     * mode (task T-02, ADR 0001).
     *
     * Why the ability resolves a resource at all: the system paints the start window from
     * `module.json5`'s `$color:start_window_background`, which can only be a resource, and the page
     * above paints the same name with `$r(...)`. The window call takes a colour rather than a
     * resource, so this is the one translation that keeps the three surfaces on one origin - without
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
