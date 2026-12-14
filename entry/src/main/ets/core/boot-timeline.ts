/**
 * The cold-start timeline, as a pure function of a hilog dump (task T-01).
 *
 * The question the job asks is "where does cold start spend its time, and is the entry page loaded
 * more than once", and this file is the half that can answer it without a device in front of you:
 * `parseBootTimeline(lines)` takes the lines of a `hdc shell hilog` capture and returns the four
 * durations, every navigation attempt, and how many times the entry page FINISHED loading.
 *
 * The chain it measures is the code map's (`docs/design/codemap-2026-11-25-cold-start.md`):
 *
 *   1. process start      the OS spawned the app  -> ArkUI has its page and the window's content
 *   2. the window         -> the host hands the loopback URL to the Web
 *   3. first navigation   -> `onPageEnd` on the loopback URL
 *   4. the load finished  -> the tree is usable    (a PROXY - see TREE_USABLE_PROXY)
 *
 * What this file deliberately is not: it does not run on the device, it does not import `@ohos.*`,
 * it does not read a file, an environment variable or the clock, and it holds no constants the app
 * uses. Plain Node loads it (the types are stripped), which is what lets `qa/T-01/boot-timeline.test.mjs`
 * decide the numbers instead of a person reading a log by eye.
 *
 * ## The clock
 *
 * Every moment comes from the hilog PREFIX, not from `Date.now()`, and that is not a shortcut: the
 * process start is written by the OS's own `AppKit` and `[BOOT] EntryAbility.onCreate` is written by
 * a file this task does not own, so the prefix is the only clock that covers all five moments. Two
 * formats are read - `hilog -v epoch` (`1795556506.060`, epoch seconds) and the default local format
 * (`11-25 10:21:46.060`) - and a single parse may hold one of them and not both, because a difference
 * between two different clocks is not a duration.
 *
 * The local format has no year, so its numbers are milliseconds inside one month rather than epoch
 * milliseconds: durations and percentages are exact, absolute values are not. `basis` says which of
 * the two a reader got. `[BOOT-TIME] … t=<Date.now()>` lines (`host/HostRuntime.ets`) exist to check
 * the other side of this: when the capture is epoch-based the two clocks can be subtracted, and
 * `clockSkewMs` is how far apart they were. On the 2026-11-25 device capture it was 0.
 *
 * ## What it refuses
 *
 * A fragment that does not contain one of the five markers is an ERROR that names the missing marker,
 * never a zero. A parser that answers `0` for a dump it could not read is worse than one that throws:
 * `0 ms` is a plausible number, it lands in a report, and nobody looks again.
 *
 * Two more dumps are refused by name, and both are the same defect seen from two sides: a number that
 * is silently somebody else's.
 *
 *  - **A dump holding two cold starts.** Two launches without `hilog -r` put two `[BOOT] loadContent`
 *    lines under two pids in one buffer. Picking one would give a timeline whose moments come from one
 *    launch and whose counts (`pageLoads`, the very number a report quotes) come from both. This is
 *    refused with both pids named, because clearing the buffer and launching once is a two-second fix
 *    and a mixed timeline is not.
 *
 * ## Which process the numbers belong to
 *
 * The timeline is read for ONE pid, not for the dump: `[MTHRD3510]mainthread start, pid:N` is printed
 * by every process on the device - a real capture of this phone holds our `pid:59364` AND
 * `om.huawei.hmos.aidataservice.1`'s `pid:59711` in the same buffer - so it is a marker of *a* process
 * start, not of *ours*. The anchor is `[BOOT] loadContent pages/Index ok`, a line only this app writes:
 * its pid is taken, every other process's lines are dropped, and only then are the five moments and
 * the two counts read. Without that, one system service starting before the app would silently move
 * span 1 and the total.
 */

/**
 * What the fourth moment actually is, carried in the result so a reader cannot mistake it for a paint.
 *
 * There is no host-side signal for "the tree is usable" (`codemap` G-01). The nearest thing the app
 * already publishes is the page report's readiness gate (`host/PageReport.ets`): it opens when the
 * safe-area variables are readable, `body` carries the `mobile` class and at least one `.tn-tree-row`
 * exists in the DOM, and it logs `[MEASURE-DIAG] gate open waitedMs=<n> overlayRows=<n>`. That is a
 * DOM-readiness proxy: the rows exist and are styleable, and the frame that paints them follows. It
 * is NOT the paint, and this string says so at every call site.
 */
export const TREE_USABLE_PROXY: string = '[MEASURE-DIAG] gate open: body.mobile + safe-area variables ' +
    'readable + at least one .tn-tree-row in the DOM. A DOM-readiness proxy for "the tree is usable", ' +
    'not a paint signal: the frame that draws those rows comes after this line.';

/** Bumped when the shape of the answer changes, so a stored number can be read against its parser. */
export const BOOT_TIMELINE_VERSION: number = 1;

/** One marker the timeline needs, and the text that identifies its hilog line. */
export interface BootMarker {
    /** The name this marker is reported by when it is missing. Stable; a report quotes it. */
    id: string;
    /** Substring of the hilog line, as the app actually prints it. */
    text: string;
    /** What this line means, in the timeline's own words. */
    means: string;
}

/**
 * The anchor: the one line in the chain only THIS app prints, so the timeline can be tied to one pid.
 *
 * It is the `window` marker below (`entryability/EntryAbility.ets`), and it is named here rather than
 * found by index so `appProcessId` and `BOOT_MARKERS` cannot drift apart.
 */
export const APP_ANCHOR_TEXT: string = '[BOOT] loadContent pages/Index ok';

/**
 * The five markers, in the order the timeline reads them.
 *
 * The writers, so a reader can go and check: `mainthread start` is the OS's `AppKit` announcing the
 * app's main thread (the process boundary - the first line the process itself writes about itself);
 * `[BOOT] loadContent pages/Index ok` is `entryability/EntryAbility.ets`; `[HTTP] loadUrl attempt=N`
 * and `[PROBE] page end <url>` are `host/HostRuntime.ets` and `pages/Index.ets`; `[MEASURE-DIAG] gate
 * open` is `host/PageReport.ets`.
 *
 * A marker's TEXT is not enough on its own: `mainthread start, pid:` is printed by every process on
 * the device. Which process a marker belongs to is decided once, by `appProcessId`, from the anchor.
 */
export const BOOT_MARKERS: BootMarker[] = [
    {
        id: 'process-start',
        text: 'mainthread start, pid:',
        means: 'the OS finished spawning the process and its main thread is running'
    },
    {
        id: 'window',
        text: APP_ANCHOR_TEXT,
        means: 'the window stage has its ArkUI page (the window exists, and is about to hold the Web)'
    },
    {
        id: 'first-navigation',
        text: '[HTTP] loadUrl attempt=',
        means: 'the host hands the loopback entry URL to the Web component'
    },
    {
        id: 'load-complete',
        text: '[PROBE] page end http://127.0.0.1:',
        means: '`onPageEnd` on the loopback page: the entry document finished loading'
    },
    {
        id: 'tree-usable',
        text: '[MEASURE-DIAG] gate open',
        means: 'the readiness gate opened - the proxy of TREE_USABLE_PROXY'
    }
];

/** The five moments, in the basis the capture was taken with (see the file header). */
export interface BootMoments {
    processStartMs: number;
    windowMs: number;
    firstNavigationMs: number;
    loadCompleteMs: number;
    treeUsableMs: number;
}

/** The four durations the job asks for, plus their sum. */
export interface BootDurations {
    processToWindowMs: number;
    windowToFirstNavigationMs: number;
    firstNavigationToLoadCompleteMs: number;
    loadCompleteToTreeUsableMs: number;
}

/** One navigation attempt: `[HTTP] loadUrl attempt=N`, with the moment it was made. */
export interface NavigationAttempt {
    attempt: number;
    atMs: number;
}

/**
 * One finished load of the entry page: `[APP] page n=N`.
 *
 * This is the count that answers "was the entry page loaded more than once". It counts loads that
 * COMPLETED (`observeAppPage` runs from `onPageEnd` on the loopback URL), so an attempt the initial
 * `about:blank` page took away is a navigation without a load - which is exactly the difference the
 * `host/HostRuntime.ets` comment at the retry describes.
 */
export interface FinishedLoad {
    n: number;
    atMs: number;
}

/** One finished cold start, as the dump describes it. */
export interface BootTimeline {
    parserVersion: number;
    /** `epoch` for a `-v epoch` capture, `local` for the default `MM-DD HH:MM:SS.mmm` prefix. */
    basis: string;
    moments: BootMoments;
    durationsMs: BootDurations;
    /** process start -> tree usable. The number a user feels, as far as this dump can tell. */
    totalMs: number;
    navigationAttempts: number;
    navigations: NavigationAttempt[];
    pageLoads: number;
    loads: FinishedLoad[];
    /** What `moments.treeUsableMs` means - always TREE_USABLE_PROXY. */
    treeUsableProxy: string;
    /** How far the hilog prefix and `[BOOT-TIME] t=` disagreed, in ms; `null` when not comparable. */
    clockSkewMs: number | null;
}

/** One hilog line whose prefix carried a readable time and a pid. */
interface TimedLine {
    atMs: number;
    basis: string;
    /** The process that printed the line: hilog's first number after the time (`pid tid …`). */
    pid: number;
    text: string;
}

/** `-v epoch`: `1795556506.060  34267 34267 I …` - epoch seconds, then the pid. */
const EPOCH_PATTERN: RegExp = /^(\d{9,12})\.(\d{1,9})\s+(\d+)\s/;
/** The default prefix: `11-25 10:21:46.060  34267 …` - no year. */
const LOCAL_PATTERN: RegExp = /^(\d\d)-(\d\d) (\d\d):(\d\d):(\d\d)\.(\d\d\d)\s+(\d+)\s/;
/** `-v time -v year`: `2026-11-25 10:21:46.060  34267 …`. The year is read and thrown away (below). */
const LOCAL_YEAR_PATTERN: RegExp = /^(\d{4})-(\d\d)-(\d\d) (\d\d):(\d\d):(\d\d)\.(\d\d\d)\s+(\d+)\s/;

const MS_PER_HOUR: number = 3600000;
const MS_PER_MINUTE: number = 60000;
const MS_PER_SECOND: number = 1000;

/**
 * The time and the pid a hilog line carries in its prefix, or `null` when the prefix is not one this
 * reads.
 *
 * A line with a time but no readable pid is not readable: the pid is what ties a line to one cold
 * start, so a line without one cannot be used and is skipped (`hilog -v wrap` continuations look like
 * this and carry no marker).
 *
 * The local formats are answered as milliseconds from the start of their own MONTH (`(day-1) * 24 h
 * + hh:mm:ss.mmm`), because the year is not in the default prefix and guessing one would make this
 * function read a clock it does not have. Within one run - which is all a cold start is - every
 * difference is exact.
 */
function lineTime(line: string): TimedLine | null {
    const epoch: RegExpExecArray | null = EPOCH_PATTERN.exec(line);
    if (epoch !== null) {
        // Only the first three fractional digits: hilog prints `-v epoch -v usec` with six, and a
        // timeline in microseconds would not be comparable with the millisecond figures of the rest.
        const fraction: string = (epoch[2] + '00').substring(0, 3);
        return {
            atMs: Number(epoch[1]) * 1000 + Number(fraction),
            basis: 'epoch',
            pid: Number(epoch[3]),
            text: line
        };
    }
    const year: RegExpExecArray | null = LOCAL_YEAR_PATTERN.exec(line);
    if (year !== null) {
        return {
            atMs: localMs(year[3], year[4], year[5], year[6], year[7]),
            basis: 'local',
            pid: Number(year[8]),
            text: line
        };
    }
    const local: RegExpExecArray | null = LOCAL_PATTERN.exec(line);
    if (local !== null) {
        return {
            atMs: localMs(local[2], local[3], local[4], local[5], local[6]),
            basis: 'local',
            pid: Number(local[7]),
            text: line
        };
    }
    return null;
}

/** `(day-1) * 24 h + hh:mm:ss.mmm`, in milliseconds - comparable inside one month. */
function localMs(day: string, hour: string, minute: string, second: string, millis: string): number {
    return (Number(day) - 1) * 24 * MS_PER_HOUR + Number(hour) * MS_PER_HOUR +
        Number(minute) * MS_PER_MINUTE + Number(second) * MS_PER_SECOND + Number(millis);
}

/** The digits that follow `prefix`, or -1 when the line has no such prefix. */
function numberAfter(line: string, prefix: string): number {
    const at: number = line.indexOf(prefix);
    if (at < 0) {
        return -1;
    }
    let end: number = at + prefix.length;
    while (end < line.length && line.charAt(end) >= '0' && line.charAt(end) <= '9') {
        end++;
    }
    if (end === at + prefix.length) {
        return -1;
    }
    return Number(line.substring(at + prefix.length, end));
}

/** The first line, in file order, that contains `text` and is not earlier than `floorMs`. */
function firstLineAtOrAfter(lines: TimedLine[], text: string, floorMs: number): TimedLine | null {
    for (const line of lines) {
        if (line.atMs >= floorMs && line.text.indexOf(text) >= 0) {
            return line;
        }
    }
    return null;
}

/**
 * The five moments, in order. Throws the named error the DoD asks for when one is missing.
 *
 * "In order" is enforced by time, not by position in the array: a hilog buffer is not a strictly
 * sorted file (each CPU writes its own ring), so a marker is accepted when it is not earlier than the
 * marker before it. That also keeps a dump holding two runs from building one timeline out of both.
 */
function readMoments(lines: TimedLine[]): BootMoments {
    const found: TimedLine[] = [];
    let floorMs: number = 0;
    for (const marker of BOOT_MARKERS) {
        const line: TimedLine | null = firstLineAtOrAfter(lines, marker.text, floorMs);
        if (line === null) {
            const after: string = found.length === 0
                ? 'the beginning of the dump'
                : 'the ' + BOOT_MARKERS[found.length - 1].id + ' marker (t=' + floorMs + ')';
            throw new Error('boot timeline: missing marker ' + marker.id + ' - no hilog line at or after ' +
                after + ' contains ' + '"' + marker.text + '" (' + marker.means + '). A dump without it ' +
                'cannot be timed; this parser refuses rather than answering 0.');
        }
        found.push(line);
        floorMs = line.atMs;
    }
    return {
        processStartMs: found[0].atMs,
        windowMs: found[1].atMs,
        firstNavigationMs: found[2].atMs,
        loadCompleteMs: found[3].atMs,
        treeUsableMs: found[4].atMs
    };
}

/**
 * The pid of the one app process this timeline describes.
 *
 * The anchor is `APP_ANCHOR_TEXT`, which only this app prints. Two answers are refusals, by name:
 *
 *  - no anchor at all: the `window` marker is missing (a fragment of some other part of the boot);
 *  - two or more pids holding an anchor: the dump holds two launches. See the file header - a
 *    timeline built from such a dump would mix one launch's moments with both launches' counts.
 */
function appProcessId(lines: TimedLine[]): number {
    const pids: number[] = [];
    for (const line of lines) {
        if (line.text.indexOf(APP_ANCHOR_TEXT) >= 0 && pids.indexOf(line.pid) < 0) {
            pids.push(line.pid);
        }
    }
    if (pids.length === 0) {
        throw new Error('boot timeline: missing marker window - no hilog line contains "' + APP_ANCHOR_TEXT +
            '" (the window stage has its ArkUI page). It is also the anchor this parser takes the app\'s ' +
            'pid from, so without it nothing in the dump can be tied to one process; this parser refuses ' +
            'rather than answering 0.');
    }
    if (pids.length > 1) {
        let named: string = '';
        for (const pid of pids) {
            named = named === '' ? String(pid) : named + ', ' + pid;
        }
        throw new Error('boot timeline: two app runs in one dump (pids ' + named + ') - each printed "' +
            APP_ANCHOR_TEXT + '", so this buffer holds more than one cold start. The moments of one ' +
            'launch and the load count of both cannot be told apart from such a dump; clear the buffer ' +
            '(`hilog -r`), launch once, and capture again.');
    }
    return pids[0];
}

/** Every `[HTTP] loadUrl attempt=N`, in the order the host made them. */
function readNavigations(lines: TimedLine[]): NavigationAttempt[] {
    const out: NavigationAttempt[] = [];
    for (const line of lines) {
        const attempt: number = numberAfter(line.text, '[HTTP] loadUrl attempt=');
        if (attempt >= 0) {
            out.push({ attempt: attempt, atMs: line.atMs });
        }
    }
    return out;
}

/** Every finished load of the loopback page: `[APP] page n=N`. */
function readLoads(lines: TimedLine[]): FinishedLoad[] {
    const out: FinishedLoad[] = [];
    for (const line of lines) {
        const n: number = numberAfter(line.text, '[APP] page n=');
        if (n >= 0) {
            out.push({ n: n, atMs: line.atMs });
        }
    }
    return out;
}

/**
 * How far the hilog prefix and the app's own `Date.now()` disagreed, or `null` when they cannot be
 * compared.
 *
 * `host/HostRuntime.ets` writes two `[BOOT-TIME] … t=<epoch ms>` lines per cold start, and each of
 * them sits on a hilog line whose prefix also carries a time. Subtracting the two answers "is the
 * prefix the time the event happened", which every duration in this file assumes. `null` is the
 * honest answer for a local-format capture (no year, so no epoch to compare against) and for a dump
 * that holds no `[BOOT-TIME]` line at all - it is not a claim that the clocks agree.
 */
function readClockSkew(lines: TimedLine[], basis: string): number | null {
    if (basis !== 'epoch') {
        return null;
    }
    let compared: number = 0;
    let worst: number = 0;
    for (const line of lines) {
        if (line.text.indexOf('[BOOT-TIME]') < 0) {
            continue;
        }
        const t: number = numberAfter(line.text, ' t=');
        if (t < 0) {
            continue;
        }
        const skew: number = Math.abs(line.atMs - t);
        if (skew > worst) {
            worst = skew;
        }
        compared++;
    }
    return compared === 0 ? null : worst;
}

/**
 * One cold start, from the lines of a `hdc shell hilog` dump.
 *
 * `lines` is the dump as it came off the device, one hilog line per entry; a line whose prefix this
 * file cannot read (a wrapped continuation, or a bare `[MEASURE] …` copied by hand) is skipped. The
 * result is described by `BootTimeline`.
 */
export function parseBootTimeline(lines: string[]): BootTimeline {
    if (lines === undefined || lines === null || lines.length === 0) {
        throw new Error('boot timeline: no lines were given; pass the output of `hdc shell hilog -x`');
    }

    const timed: TimedLine[] = [];
    let basis: string = '';
    for (const raw of lines) {
        if (typeof raw !== 'string') {
            continue;
        }
        const line: TimedLine | null = lineTime(raw.trim());
        if (line === null) {
            continue;
        }
        if (basis === '') {
            basis = line.basis;
        } else if (line.basis !== basis) {
            // Two clocks in one parse: their difference is not a duration, so it is refused by name.
            throw new Error('boot timeline: mixed clock basis - the capture carries both ' + basis + ' and ' +
                line.basis + ' timestamps, so no duration between them can be trusted: ' +
                line.text.substring(0, 120));
        }
        timed.push(line);
    }
    if (timed.length === 0) {
        throw new Error('boot timeline: no line carries a readable hilog timestamp (`1795556506.060` or ' +
            '`11-25 10:21:46.060`); this is not a hilog dump');
    }

    // One cold start means one process. The pid comes from the anchor (the one marker only this app
    // writes), and every other process's lines are dropped before anything is measured - including the
    // `mainthread start` line, which every process on the device prints.
    const pid: number = appProcessId(timed);
    const run: TimedLine[] = [];
    for (const line of timed) {
        if (line.pid === pid) {
            run.push(line);
        }
    }

    const moments: BootMoments = readMoments(run);
    const navigations: NavigationAttempt[] = readNavigations(run);
    const loads: FinishedLoad[] = readLoads(run);

    return {
        parserVersion: BOOT_TIMELINE_VERSION,
        basis: basis,
        moments: moments,
        durationsMs: {
            processToWindowMs: moments.windowMs - moments.processStartMs,
            windowToFirstNavigationMs: moments.firstNavigationMs - moments.windowMs,
            firstNavigationToLoadCompleteMs: moments.loadCompleteMs - moments.firstNavigationMs,
            loadCompleteToTreeUsableMs: moments.treeUsableMs - moments.loadCompleteMs
        },
        totalMs: moments.treeUsableMs - moments.processStartMs,
        navigationAttempts: navigations.length,
        navigations: navigations,
        pageLoads: loads.length,
        loads: loads,
        treeUsableProxy: TREE_USABLE_PROXY,
        clockSkewMs: readClockSkew(run, basis)
    };
}
