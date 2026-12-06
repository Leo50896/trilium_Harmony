/**
 * Page-side phase recorder, load order 95 (task T-01, job page-boot) - "把页面自己的那 1.5 秒切成
 * 有名字的几段"; extended by task T-01 of job `page-boot-2` to split the first of those halves.
 *
 * The gap this file fills: the host can see only two moments of the last stretch of a cold start -
 * `[PROBE] page end` (the entry document finished loading) and `[MEASURE-DIAG] gate open waitedMs=`
 * (the tree was usable, measured by `host/PageReport.ets`'s readiness gate). Everything between them
 * is 1554 ms on the phone and, until this file, nothing said what it was spent on. The job after that
 * one measured `load-end -> body-mobile` at 685 ms and could say nothing about what was inside it, so
 * this file now also records the page's own requests - see "What it observes about requests" below.
 *
 * What it records, and from where - the whole point of the task is that a phase which cannot be seen
 * honestly is left out rather than filled with a signal that merely looks related (code map `G-01`):
 *
 *   - `script-start` - `performance.now()` as the first thing this module does. The moment the page's
 *     own code starts running, and the only one that needs nothing observed.
 *   - `dom-ready` - the browser's `DOMContentLoaded`. Overlay modules are injected into `<head>` and
 *     defer just like upstream's entry, so the event has not fired yet when this runs; if it HAS
 *     fired the phase is reported absent (`already-fired`) rather than moved to "now".
 *   - `first-paint`, `first-contentful-paint` - the browser's own paint timings. This is the honest
 *     answer to "the splash is on screen": the splash markup is in the served HTML, so what becomes
 *     visible at first contentful paint IS the splash. It is NOT "upstream mounted" - the splash is
 *     painted before upstream's entry script even runs - and no phase below claims it is.
 *   - `load-end` - `loadEventEnd` from the navigation timing entry. This is the anchor that joins the
 *     page clock to hilog: it is the same event the host logs as `[PROBE] page end` (code map `G-02`).
 *   - `db-open` - the moment the `/bootstrap` request was ANSWERED, i.e. the moment the SQLite worker
 *     behind `window.standaloneApi.localFetch` had finished starting up, since the client's
 *     `setupGlob()` is what sends that request and the worker answers it only once it is up. This is
 *     not a byte-level "SQLite opened a file" event and it is not `body-mobile`, which upstream sets
 *     later still. See "What it observes about requests".
 *   - `body-mobile` - upstream's `setBodyAttributes()` puts the device class on `<body>`. Upstream
 *     returns early from that function until its database is initialised, and this class is the
 *     readiness gate's own second condition, so it is the first moment the shell can be measured. It
 *     is NOT the moment the database opened: that is strictly earlier, and it is `db-open` above.
 *   - `first-tree-row` - the first node carrying `.tn-tree-row` that reaches the document. The rows are
 *     emitted by `compatibility/build/hooks/0002-mobile-tree.mjs`, i.e. by the tree actually rendering.
 *   - `splash-hidden` - upstream's `hideSplash()` adds `splash-hidden` to `#splash`, then fades over
 *     0.4 s and removes the element. The moment recorded is the class, because that is when upstream
 *     decided the screen was populated (`await entry.ready` then `hideSplash()`); the fade and the
 *     removal come after, and neither is a separate moment worth a name.
 *
 * What it observes about requests (added by job `page-boot-2`):
 *
 *   - `window.standaloneApi.localFetch` is the one call the client's `setupGlob()` sends `/bootstrap`
 *     through, and the one the client's `ajax()` sends every later API call through. It is wrapped in
 *     a function that records when the call was made and when its answer arrived, and then hands the
 *     caller THE SAME PROMISE the original returned - not a `.then()` of it, because a copy is a
 *     microtask of delay on the very boot being measured. Nothing awaits, nothing reorders, nothing
 *     changes an argument, a return value or an error.
 *   - the object it hangs on does not exist yet when a `<head>` module runs: upstream's `main.ts`
 *     assigns `window.standaloneApi` during its own module evaluation and only ASSIGNS `localFetch`
 *     on it later, inside the leader election's callback. So both assignments are caught by short
 *     property definitions rather than by looking for the object on a timer - this file may not poll
 *     (PRD 不在范围内 3), and a phase that had to be waited for is a boot that was changed to be
 *     observable.
 *   - each request gets one `[MEASURE-FETCH]` line, which is deliberately not a `[MEASURE-PHASE]`
 *     line: a request is not a phase of the boot, and the phase set stays closed and countable.
 *
 * Left out on purpose, and reported as `state=absent reason=<slug>`:
 *
 *   - `db-open` when the layer above cannot be reached at all. It is no longer reported absent for
 *     the reason the previous job gave (the page used to have no honest signal); it is reported absent
 *     with the STEP THAT BROKE named - `no-standalone-api`, `no-local-fetch`, `no-bootstrap-request`,
 *     `bootstrap-pending`, `bootstrap-failed` or `no-accessor`. A request that merely looks like the
 *     bootstrap is never a substitute, and `always absent` is never the answer when the truth is
 *     "this tab never became the one that owns the database".
 *   - `upstream-mounted` - "the upstream application mounted". It publishes no event and no DOM
 *     moment; the nearest honest moments are `first-contentful-paint` (the splash the HTML carries)
 *     and `splash-hidden` (upstream's own "the screen is populated"), and each is reported under its
 *     own name instead of being renamed into this one.
 *
 * What it writes without being asked (added by task T-57 of job `resume-chunks`):
 *
 *   - `[MEASURE-RESUME]` - one line per `hidden -> visible` transition of this page, carrying the moment
 *     the page became visible, the page clock's zero in epoch form (`navStart`, which is what tells two
 *     resumes of one load from a reload), and the moment of the first frame after it. Everything else
 *     here answers the host's one question, asked at page load end; a resume happens after that question
 *     has been answered, so the page prints this line itself and it reaches hilog as page console output.
 *     It is the one place this file waits for anything: a single chain of at most `RESUME_MAX_FRAMES`
 *     frame callbacks, armed once per resume, because the first frame after a resume has not happened
 *     yet when the page learns it is visible. See `observeResume`.
 *
 *   - `[MEASURE-LONG]` - the block `splash-application` -> first tree row, cut into the pieces the page
 *     can see for itself (T-58 of job `split-600`): one line per browser long task, one line per stretch
 *     of that window in which no animation frame came, and one `state=absent reason=...` line when the
 *     engine gave it nothing to measure with at all. It travels the resume line's road for the resume
 *     line's reason - the host's one question is answered at page load end, and this window is still open
 *     then - and it is the second and last place this file waits for anything: one frame chain bounded by
 *     `LONG_MAX_FRAMES`. See `observeLongTasks`.
 *
 *   - `[MEASURE-LOAF]` - the same window cut a second time, along the only lines a frame has (T-59 of the
 *     same job): one line per browser LONG ANIMATION FRAME, carrying what the frame spent before its
 *     rendering steps, what the rendering steps took, how much of that was style and layout, and which
 *     scripts ran inside it with their own durations. It exists because T-58's table answered "the block
 *     is many short tasks, not one long one" and could not say what those tasks were: a frame-gap line
 *     says a frame was owed, not what was done inside it. It shares T-58's window and T-58's observer -
 *     one `PerformanceObserver` asked for both entry types, taken off by the same call - because a second
 *     window would be a second teardown to forget. See `observeLongTasks`.
 *
 * How the moments get out: the host pulls them. `install()` publishes exactly one page global,
 * `window.__tnPagePhases`, whose `report(page)` returns a JSON answer of finished lines. That is the
 * direction `docs/design/api/` already gives the page (the answer to a host-issued script), and it
 * keeps every decision about the line shape in this file, where `qa/T-01/page-phases-page-side.test.mjs`
 * and `qa/T-01/page-boot-2-fetch-phases.test.mjs` can drive it under Node without a device.
 *
 * Nothing at the top level touches `window` or `document`: the module is imported by those cases under
 * Node, where a bare mention of either is a ReferenceError.
 */

/** The marker every reader filters hilog on. NOT `[MEASURE] `, whose 35-line set one load publishes. */
export const PHASE_MARKER = '[MEASURE-PHASE]';

/**
 * The marker one observed request is logged with.
 *
 * Separate from `PHASE_MARKER` on purpose: a request is not a phase of the boot, and a reader that
 * counts `phase=` lines must keep being able to tell a whole table from a short one. A parser reads
 * the phase lines and skips these; the phase set stays closed at `PHASE_NAMES`.
 */
export const FETCH_MARKER = '[MEASURE-FETCH]';

/** The version of the answer document. A reader that meets another version must refuse it. */
export const PHASE_ANSWER_VERSION = 1;

/** The one page global this file publishes. The host's `PageReport.ets` names the same string. */
export const PAGE_PHASES_GLOBAL = '__tnPagePhases';

/**
 * What upstream's standalone entry publishes before it starts the database worker, and the one method
 * on it that answers the client's local API requests from that worker (T-01 of job `page-boot-2`).
 *
 * `apps/standalone/src/main.ts` assigns `window.standaloneApi = {...}` while its module evaluates and
 * assigns `localFetch` on that object later, inside `claimLeadership()`'s callback; the client reads
 * `window.standaloneApi?.localFetch` on the request path (`apps/client/src/services/server.ts`,
 * `apps/client/src/index.ts`). Both strings are named once, here.
 */
export const STANDALONE_API_KEY = 'standaloneApi';
export const LOCAL_FETCH_KEY = 'localFetch';

/**
 * The path of the client's bootstrap request: `setupGlob()` asks for `./bootstrap${location.search}`,
 * and the worker answers it only after it has finished starting up. That answer is `db-open`.
 */
export const BOOTSTRAP_PATH = '/bootstrap';

/** The class the overlay puts on every tree row, and the readiness gate counts (`PageReport.ets`). */
export const TREE_ROW_SELECTOR = '.tn-tree-row';

/** The splash element upstream's `index.html` serves, and the class `hideSplash()` adds to it. */
export const SPLASH_ID = 'splash';
export const SPLASH_HIDDEN_CLASS = 'splash-hidden';

/**
 * The one line under the splash's progress bar (T-54 of job `boot-segments`), and the only thing the
 * nine segments below are observed through.
 *
 * `apps/client/src/services/splash.ts`'s `updateSplashStatus()` is the ONLY writer of this element's
 * text: `reportSplashPhase()` calls it with the status of the phase it just entered, and it never
 * moves backwards (`index <= currentPhase` returns early), so one start writes each string at most
 * once. `index.html` serves the element empty, so a page always has it before any status is written.
 */
export const SPLASH_STATUS_ID = 'splash-status';

/**
 * The nine segments of a standalone cold start, in the order they happen: the name a line reports,
 * and the upstream splash status string that marks the moment the segment STARTED.
 *
 * This table is the whole mapping, in one place: the status text is never spelled out at a call site,
 * because a second copy is a second place to forget when upstream rewords a word of it. The strings
 * are `STANDALONE_STARTUP_PHASES` in `apps/standalone/src/main.ts`, character for character -
 * `qa/T-54/case-01-segments.test.mjs` reads the PACKED entry script and goes red, naming the segment,
 * the day one of them drifts.
 *
 * The eight segments after the first are named for the step whose splash text announces them, and
 * `splash-service-worker` is the odd one: upstream writes its text only while the page is not yet
 * controlled by the service worker, so on every start after the first installation it is genuinely
 * never reached and is reported `state=absent reason=not-reached`.
 */
export const SEGMENT_TABLE = [
    { name: 'splash-service-worker', status: 'Setting up offline support…' },
    { name: 'splash-worker-modules', status: 'Starting up…' },
    { name: 'splash-sqlite', status: 'Loading the database engine…' },
    { name: 'splash-database', status: 'Opening the database…' },
    { name: 'splash-core', status: 'Loading Trilium…' },
    { name: 'splash-becca', status: 'Reading your notes…' },
    { name: 'splash-application', status: 'Loading the application…' },
    { name: 'splash-interface', status: 'Building the interface…' },
    { name: 'splash-notes', status: 'Loading the note tree…' }
];

/** The segment names, in the table's order: the closed set a line may name, derived from the table. */
export const SEGMENT_NAMES = SEGMENT_TABLE.map((entry) => entry.name);

/**
 * The marker one observed segment is logged with (T-54 of job `boot-segments`).
 *
 * Separate from `PHASE_MARKER` for the reason `FETCH_MARKER` is: a segment is not a phase of the
 * boot, and a reader that counts `phase=` lines must keep being able to tell a whole phase set from a
 * short one. A parser reads the segment lines beside the phases and the phase set stays closed.
 */
export const SEGMENT_MARKER = '[MEASURE-SEGMENT]';

/**
 * The version of the segment line itself, not of the phase answer.
 *
 * Its own constant on purpose: the phase set may not move (`PAGE_PHASES_VERSION` stays 1, or the
 * captures already taken stop parsing), while the shape of a segment line is this job's to define.
 */
export const SEGMENT_ANSWER_VERSION = 1;

/**
 * The one reason a segment line may carry when the run never reached it.
 *
 * `not-reached` says the run did not reach this step, which is the only thing this recorder can know:
 * the splash status that would have marked it was never written. It is never `0 ms` and never a
 * moment borrowed from another step, because a plausible number in the table cannot be told apart
 * from a measurement later.
 */
export const SEGMENT_ABSENT_REASON = 'not-reached';

/**
 * The marker one observed MARK is logged with (T-56 of job `resume-chunks`).
 *
 * A mark is a named moment on the page clock that nothing upstream announces: `app-chunks-fetched` is
 * read out of the browser's own Resource Timing buffer. It is neither a phase nor a segment - both of
 * those sets are closed and each is held to a string upstream writes - so it gets a third channel, and
 * a reader counting `phase=` or `name=splash-…` lines keeps being able to tell a whole table from a
 * short one.
 */
export const MARK_MARKER = '[MEASURE-MARK]';

/** The version of the MARK line itself, not of the phase answer. It has its own, as the segment does. */
export const MARK_ANSWER_VERSION = 1;

/**
 * The module names `apps/client/src/index.ts`'s `importEntry()` can resolve to, one per start state:
 * the mobile layout this shell always takes, plus the setup, set-password, login, print and desktop
 * entry points it falls back to. The bundle names the chunk after the module, so the module's file is
 * `src/<name>-<hash>.js` - one of these names, a dash, then a hash the build picks.
 *
 * The entry module is the one chunk in the batch whose arrival means "the group has arrived": every
 * other chunk of the group is requested with it, so the set of requests still in flight when THIS one
 * answers is exactly that batch. Naming the six possible entry points is what lets the page find it
 * without knowing a single hash.
 */
export const ENTRY_MODULE_BASENAMES = ['mobile', 'setup', 'set_password', 'login', 'print', 'desktop'];

/**
 * The marks this file declares, and where each one's moment comes from.
 *
 * `source` is written on every observed line as `src=`, so a reading of the table does not have to
 * guess whether a moment came from the browser's timeline or from something this file wrapped.
 */
export const MARK_TABLE = [
    { name: 'app-chunks-fetched', source: 'resource-timing' }
];

/** The mark names, in the table's order: the closed set a line may name, derived from the table. */
export const MARK_NAMES = MARK_TABLE.map((entry) => entry.name);

/**
 * Why a declared mark has no moment when nothing recorded one.
 *
 * `no-resource-entries` is the one the task names: this engine's Resource Timing buffer holds no
 * module chunk at all, so the moment is not observable here and the line says so. The other two name
 * the step that broke - no `performance` API at all, or chunks without the entry module's own - and
 * every one of them is a reason rather than a `0`, because a `0` reads back as a measurement.
 */
export const MARK_ABSENT_REASONS = {
    'app-chunks-fetched': 'no-resource-entries'
};

/**
 * The marker one observed RESUME is logged with (T-57 of job `resume-chunks`).
 *
 * A resume is neither a phase, nor a segment, nor a mark, and it keeps a channel of its own for the
 * reason those three do: each of their sets is closed and countable, and a reader counting `phase=`
 * lines or `name=splash-…` lines must keep being able to tell a whole table from a short one.
 *
 * It also travels a different road. Everything else here answers a question the host asks; a resume
 * cannot, because the host asks nothing when the app comes back from the background (`PageReport` pulls
 * the phase table once, when the page has finished loading). So the page writes this line itself, at the
 * moment it happens, and it reaches hilog under the console tag (`ARKWEB-CONSOLE`) - the same road
 * upstream's own `[Bootstrap] …` lines already travel.
 */
export const RESUME_MARKER = '[MEASURE-RESUME]';

/** The one DOM event a resume is observed through: `document`'s own, which every browser delivers. */
export const VISIBILITY_EVENT = 'visibilitychange';

/** The version of the resume line itself, not of the phase answer. It has its own, as the segment does. */
export const RESUME_ANSWER_VERSION = 1;

/**
 * How many frames one resume waits for at most, and the whole bound on the frame chain.
 *
 * A frame is waited for so the line can carry the moment the page first got to draw again. The chain is
 * bounded by this number and re-arms itself only while it is below it, because this recorder may not
 * poll: a resume that kept asking for the next frame would be a page drawing for a measurement. Two,
 * because the first frame is the moment itself and the second is what says the first one was presented.
 */
export const RESUME_MAX_FRAMES = 2;

/**
 * Why a moment on a resume line is written `absent`. Never a `0`: a `0` reads back as a measurement of
 * no time at all, and there is no later chance to correct it - the line is written once.
 *
 *   - `no-time-origin` - the page clock has no epoch origin (`performance.timeOrigin`), so the value
 *     that tells "same page load resumed" from "the page was reloaded" cannot be written;
 *   - `no-page-clock` - the visibility change was seen but the page clock gave no moment for it, so
 *     `visibleAt` has nothing to carry;
 *   - `no-request-animation-frame` - this engine offers no frame callback, so there is no first frame to
 *     wait for;
 *   - `no-frame-before-hidden` - the page went to the background again before a frame came due, so the
 *     resume is real and the frame it was waiting for never happened.
 */
export const RESUME_ABSENT_REASONS = {
    navStart: 'no-time-origin',
    visibleAt: 'no-page-clock',
    firstFrameAt: 'no-request-animation-frame',
    frameLost: 'no-frame-before-hidden'
};

/**
 * The marker one observed LONG TASK is logged with (T-58 of job `split-600`).
 *
 * A long task is neither a phase, nor a segment, nor a mark, nor a resume, and it keeps a channel of its
 * own for the reason those four do: each of their sets is closed and countable, and a reader counting
 * `phase=` lines or `name=splash-...` lines must keep being able to tell a whole table from a short one.
 *
 * It travels the resume line's road rather than the phase table's. The host asks for the phase table
 * once, when the page has finished loading - and the block this channel measures, `splash-application`
 * to the first tree row, is STILL RUNNING at that moment. So the page writes these lines itself as the
 * tasks finish, and they reach hilog under the console tag (`ARKWEB-CONSOLE`).
 */
export const LONG_MARKER = '[MEASURE-LONG]';

/** The version of the long-task line itself, not of the phase answer. It has its own, as the segment does. */
export const LONG_ANSWER_VERSION = 1;

/**
 * The two things a line may report, each named once:
 *
 *   - `longtask` - one browser long task, with the entry's own start and duration;
 *   - `frame-gap` - one stretch of the window in which no animation frame came, with the stretch's
 *     start and length. The stretches partition the window, so the frame-gap lines add up to it.
 *
 * Both are taken in the same window: a window in which every task is short enough not to be reported as
 * a long task still has a shape, and the frame road is what shows it (the numbers that decided this are
 * in `docs/evidence/split-600/README.md`). On an engine whose long-task road answers, the table carries
 * both kinds; on one whose road answers nothing, it carries the frame gaps alone.
 */
export const LONG_KIND_LONG_TASK = 'longtask';
export const LONG_KIND_FRAME_GAP = 'frame-gap';

/** The entry type the observer is asked for. Named once, so this file and its case cannot disagree. */
export const LONG_TASK_ENTRY_TYPE = 'longtask';

/**
 * The one segment whose splash status opens the window this channel measures, and the phase that closes
 * it: `splash-application` is the step upstream announces before it evaluates the client's entry module,
 * and `first-tree-row` is the first row the interface renders.
 *
 * The segment is compared by NAME, never by the status text: `SEGMENT_TABLE` owns every string upstream
 * writes, and a second spelling of one here would be a second place to forget when upstream rewords it.
 */
export const LONG_WINDOW_SEGMENT = 'splash-application';
export const LONG_WINDOW_CLOSE_PHASE = 'first-tree-row';

/**
 * How many frames one window measures at most: the whole bound on the fallback's frame chain.
 *
 * The chain is armed when the window opens and re-arms itself only while it is below this number, so it
 * cannot become a loop (DoD 3, DoD 5). At 60 Hz this is two seconds - longer than the block this job
 * measures (708.9-795.7 ms over the five captures in `docs/evidence/resume-chunks/`) - so a real window
 * normally ends at the tree row; one that outlives the bound ends there, and the report says which.
 */
export const LONG_MAX_FRAMES = 120;

/**
 * How many long-task lines one window may write, and the bound on the observer itself.
 *
 * The frame chain is bounded by `LONG_MAX_FRAMES`; the observer needs a bound of its own, or an engine
 * that publishes a task every few milliseconds would leave a callback and a log line running for the
 * whole session. Reaching it disconnects the observer exactly as the tree row does (DoD 5).
 */
export const LONG_MAX_LINES = 64;

/**
 * Why a `[MEASURE-LONG]` line carries no measurement. Never a `0`: a `0` reads back as a measurement of
 * no time at all, and each of these is a different fault with a different next step.
 *
 * A window that wrote ANY line does not get one of these - it was measured, and "no long task in it" is
 * then a reading of the table (no `kind=longtask` line), not an absence. These three are the windows that
 * measured nothing:
 *
 *   - `no-longtask-no-frame` - this engine offers neither a long-task observer nor a frame callback, so
 *     the window has nothing to be measured with at all;
 *   - `no-longtask-entries` - an observer was armed for `longtask` and the window ended with **no line at
 *     all, from either road**. Reaching this slug therefore means the frame road wrote nothing either (no
 *     frame callback, or not one frame came); on its own, "the observer was armed and saw no entry" is NOT
 *     this case - that window is measured by its frame-gap lines and its absence of long tasks is a
 *     reading of the table, not an absence;
 *   - `no-window` - the window never opened: nothing wrote the splash status that starts it, so there is
 *     no stretch to measure, which is not the same thing as a stretch that measured nothing.
 */
export const LONG_ABSENT_REASONS = {
    noChannel: 'no-longtask-no-frame',
    noEntries: 'no-longtask-entries',
    noWindow: 'no-window'
};

/**
 * The marker one observed LONG ANIMATION FRAME is logged with (T-59 of job `split-600`).
 *
 * A long animation frame is not a long task: it is a whole rendering frame whose combined work passed
 * 50 ms, and it carries the frame's own internal moments, so it can say HOW the time was spent and not
 * only how much of it there was. It keeps its own marker for the reason every other channel here does -
 * the sets are closed and countable, and a reader counting `kind=longtask` lines must keep being able to
 * tell T-58's table from this one.
 */
export const LOAF_MARKER = '[MEASURE-LOAF]';

/** The version of the long-animation-frame line itself, not of the phase answer. It has its own. */
export const LOAF_ANSWER_VERSION = 1;

/** The entry type the observer is asked for. Named once, so this file and its case cannot disagree. */
export const LOAF_ENTRY_TYPE = 'long-animation-frame';

/**
 * How many long-animation-frame lines one window may write: the bound on this road, as `LONG_MAX_LINES`
 * is the bound on T-58's.
 *
 * The two roads share one observer, so this road cannot disconnect the observer on its own without
 * taking the other road down with it. The bound therefore stops the LINES rather than the observer: past
 * it the entries are dropped, and the observer still comes off at the first tree row exactly as it did
 * before. Thirty-two is eight times the frame count a 16.7 ms cadence would put inside this window, so a
 * real window is nowhere near it.
 */
export const LOAF_MAX_LINES = 32;

/**
 * Why a `[MEASURE-LOAF]` line carries no measurement. Never a `0`: a `0` reads back as a measurement of
 * no time at all, and each of these is a different fault with a different next step - which is the whole
 * reason there is a set of them rather than one word for "it did not work".
 *
 * A window whose observer was armed from end to end does not get one of these even when not one entry
 * came: that is a reading of the window (no frame in it passed 50 ms), and it is written as a count
 * instead. These five are the windows that could not be measured at all:
 *
 *   - `no-observer` - this engine publishes no `PerformanceObserver`, so there is nothing to arm;
 *   - `arm-refused` - the engine has a `PerformanceObserver` and DECLARED the entry type, and then threw
 *     when asked to observe it. Not the same fault as the one above and not the same as the one below:
 *     the first says "this engine has no such API", this one says "the API is there and would not take
 *     the entry type", and a reader who got the two under one word would look in the wrong place;
 *   - `no-supported-list` - the engine has an observer but publishes no `supportedEntryTypes`, so
 *     whether it carries the entry type is unknowable here and asking would be a guess;
 *   - `no-entry-types` - the engine declares a list and the entry type is not in it;
 *   - `no-window` - the window never opened: nothing wrote the splash status that starts it.
 */
export const LOAF_ABSENT_REASONS = {
    noObserver: 'no-observer',
    armRefused: 'arm-refused',
    noSupportedList: 'no-supported-list',
    noEntryType: 'no-entry-types',
    noWindow: 'no-window'
};

/** Upstream's device class on `<body>`; `setBodyAttributes()` adds it once the database is up. */
export const MOBILE_BODY_CLASS = 'mobile';

/**
 * The closed set of phases, in the order a cold start happens.
 *
 * Closed on purpose: a name that is not here is refused by `mark()`/`miss()`, so a typo becomes a
 * thrown error at the call site instead of a fourteenth line nobody is counting. A reader can then
 * count `phase=` lines and know whether the table it is holding is whole.
 */
export const PHASE_NAMES = [
    'script-start',
    'dom-ready',
    'first-paint',
    'first-contentful-paint',
    'load-end',
    'body-mobile',
    'first-tree-row',
    'splash-hidden',
    'db-open',
    'upstream-mounted'
];

/**
 * Why a phase is missing when nothing recorded anything about it.
 *
 * `not-observable` is the load-bearing one: it says this page has no honest signal for that moment,
 * which is a fact about the app, not a failure of the run. The other slugs all say "this run did not
 * reach it", and each names the thing that was missing.
 *
 * `db-open` is the one entry that is now only a last resort: the request observer installed by
 * `install()` explains its absence with the step that actually broke (`no-standalone-api`,
 * `no-local-fetch`, `no-bootstrap-request`, `bootstrap-pending`, `bootstrap-failed`, `no-accessor`),
 * and only a recorder driven without that observer - a unit case, for instance - falls back to this.
 */
export const ABSENT_REASONS = {
    'script-start': 'not-recorded',
    'dom-ready': 'not-recorded',
    'first-paint': 'no-paint-timing',
    'first-contentful-paint': 'no-paint-timing',
    'load-end': 'no-load-timing',
    'body-mobile': 'not-recorded',
    'first-tree-row': 'not-recorded',
    'splash-hidden': 'not-recorded',
    'db-open': 'not-observable',
    'upstream-mounted': 'not-observable'
};

/** One millisecond on a `k=v` line: one decimal, no spaces, and never a substituted value. */
function msText(value) {
    return (Math.round(value * 10) / 10).toFixed(1);
}

/** A value for a `k=v` line: everything a `[MEASURE]` line would also refuse - spaces, mostly. */
function tokenText(value) {
    return String(value === undefined || value === null ? '' : value).replace(/\s+/g, '');
}

function assertKnown(name) {
    if (!PHASE_NAMES.includes(name)) {
        throw new TypeError('page-phases: "' + name + '" is not one of ' + PHASE_NAMES.join(', ') +
            '; the set is closed so that a reader can count the lines and know the table is whole');
    }
}

/** The same closure for the segments: a name the table does not declare has no line to belong to. */
function assertDeclaredSegment(table, name) {
    const names = table.map((entry) => entry.name);
    if (!names.includes(name)) {
        throw new TypeError('page-phases: "' + name + '" is not one of the declared segments (' +
            names.join(', ') + '); a segment name outside the table would never be rendered, so the ' +
            'miss would be invisible in the line set');
    }
}

/** The same closure for the marks: a name the mark table does not declare has no line to belong to. */
function assertDeclaredMark(table, name) {
    const names = table.map((entry) => entry.name);
    if (!names.includes(name)) {
        throw new TypeError('page-phases: "' + name + '" is not one of the declared marks (' +
            names.join(', ') + '); a mark outside the table would never be rendered, so its absence ' +
            'would be invisible in the line set');
    }
}

/**
 * The recorder: a closed set, first write wins, and a line set that always covers every name.
 *
 * It answers one thing the host cannot decide for it - which phase names exist and what each one is
 * called when it has no value - so that decision stays in one file (`qa/T-01` drives it directly).
 * `now` is injected so the case can hand it a fixed clock; a real page passes `performance.now()`.
 */
// ===== record: the recorder, its segments and the answer =====
export function createRecorder(deps: any = {}) {
    const now = typeof deps.now === 'function' ? deps.now : () => defaultNow();

    const phases = Object.create(null);
    const absent = Object.create(null);
    // One request as `requestStarted` pushes it and the answer reads it.
    interface FetchRecord { n: number; url: string; startMs: number; endMs: number; status: number; outcome: string }
    const requests: FetchRecord[] = [];
    // The segments this recorder was asked to watch, and the moments it saw. A caller that hands no
    // table (the phase-only unit cases of the two earlier jobs) observes no segment and renders none:
    // nine absent lines about a page nobody watched would be a table about nothing.
    const declaredSegments = Array.isArray(deps.segments) ? deps.segments : [];
    const segments = Object.create(null);
    // The marks this recorder was asked to watch, their moments, and the reasons it has none. A caller
    // that hands no table observes no mark and renders none, which is how the phase-only callers of the
    // earlier jobs keep the line set they always had.
    const declaredMarks = Array.isArray(deps.marks) ? deps.marks : [];
    const marks = Object.create(null);
    const marksAbsent = Object.create(null);

    /** Records the moment one phase happened. `atMs` defaults to now. */
    function mark(name, atMs?) {
        assertKnown(name);
        if (Number.isFinite(phases[name])) {
            return false;
        }
        const value = atMs === undefined ? now() : Number(atMs);
        if (!Number.isFinite(value)) {
            return false;
        }
        phases[name] = value;
        return true;
    }

    /** Records why one phase cannot be reported this run. Never overwrites a measurement. */
    function miss(name, reason) {
        assertKnown(name);
        if (Number.isFinite(phases[name])) {
            return false;
        }
        const text = typeof reason === 'string' ? reason.trim() : '';
        if (text.length === 0 || /[\s]/.test(text)) {
            throw new TypeError('page-phases: the reason for "' + name + '" must be a one-word slug, got ' +
                JSON.stringify(reason) + '; a reason with a space would cut the k=v line in half');
        }
        absent[name] = text;
        return true;
    }

    /** Whether this load has a moment for one phase. Used to explain an absence only once. */
    function observed(name) {
        assertKnown(name);
        return Number.isFinite(phases[name]);
    }

    /**
     * Records the moment one mark was observed, at `atMs` or now. First write wins.
     *
     * A mark is read out of the browser's timeline rather than listened for, so the same moment can be
     * asked for again on a later `report()`: a repeat is refused, and that refusal is what makes the
     * answered number stable. It also means a measurement taken later never replaces one taken earlier,
     * which matters for `app-chunks-fetched`: the batch it is about is over before the host asks.
     */
    function markMoment(name, atMs?) {
        assertDeclaredMark(declaredMarks, name);
        if (Number.isFinite(marks[name])) {
            return false;
        }
        const value = atMs === undefined ? now() : Number(atMs);
        if (!Number.isFinite(value)) {
            return false;
        }
        marks[name] = value;
        // A moment is the better answer: the earlier absence was the buffer being empty at the time.
        delete marksAbsent[name];
        return true;
    }

    /**
     * Records why one declared mark has no moment this run. Never overwrites a moment, and keeps the
     * first reason it was given, so a repeated `report()` cannot swap one explanation for another.
     */
    function markMissing(name, reason) {
        assertDeclaredMark(declaredMarks, name);
        if (Number.isFinite(marks[name]) || marksAbsent[name] !== undefined) {
            return false;
        }
        const text = typeof reason === 'string' ? reason.trim() : '';
        if (text.length === 0 || /[\s]/.test(text)) {
            throw new TypeError('page-phases: the reason the mark "' + name + '" was not observed must be ' +
                'a one-word slug, got ' + JSON.stringify(reason) + '; a reason with a space would cut ' +
                'the k=v line in half');
        }
        marksAbsent[name] = text;
        return true;
    }

    /**
     * Records the moment one segment started, at `atMs` or now. First write wins.
     *
     * `now()` here is the page clock read INSIDE the MutationObserver callback that saw the status
     * text change, so the number is the moment upstream wrote the string, not the moment the host
     * later asked for the table. A second write for the same segment is refused: upstream's
     * `reportSplashPhase()` never repeats a status string in one start, so a repeat is this recorder
     * about to overwrite a real moment with a later one.
     */
    function segment(name, atMs?) {
        assertDeclaredSegment(declaredSegments, name);
        if (Number.isFinite(segments[name])) {
            return false;
        }
        const value = atMs === undefined ? now() : Number(atMs);
        if (!Number.isFinite(value)) {
            return false;
        }
        segments[name] = value;
        return true;
    }

    /**
     * Records that one request started, at `atMs` or now, and answers the record it will be closed
     * with. The record is the caller's handle: closing it twice cannot move its end.
     */
    function requestStarted(url, atMs?) {
        const value = atMs === undefined ? now() : Number(atMs);
        const record = {
            n: requests.length + 1,
            url: pathOf(url),
            startMs: Number.isFinite(value) ? value : NaN,
            endMs: NaN,
            status: NaN,
            outcome: 'pending'
        };
        requests.push(record);
        return record;
    }

    /**
     * Records the answer to one request: when it arrived and what it said.
     *
     * The answer to `/bootstrap` is also the `db-open` phase, because the worker behind `localFetch`
     * answers that request only once it has finished starting up. No other path marks it.
     */
    function requestAnswered(record, response) {
        if (!record || record.outcome !== 'pending') {
            return false;
        }
        record.endMs = now();
        record.status = response !== undefined && response !== null && Number.isFinite(response.status)
            ? response.status : NaN;
        record.outcome = 'ok';
        if (isBootstrapPath(record.url)) {
            mark('db-open', record.endMs);
        }
        return true;
    }

    /** Records that one request never produced an answer. Its end is when the caller learned that. */
    function requestFailed(record) {
        if (!record || record.outcome !== 'pending') {
            return false;
        }
        record.endMs = now();
        record.status = NaN;
        record.outcome = 'error';
        return true;
    }

    /** What one load observed about requests, as the answer carries it. Copies, never the records. */
    function fetches() {
        return requests.map((record) => ({
            n: record.n,
            url: record.url,
            startMs: record.startMs,
            endMs: record.endMs,
            status: record.status,
            outcome: record.outcome
        }));
    }

    /** The phase lines for one load, as the JSON answer the host logs line by line. */
    function render(page) {
        const named = tokenText(page);
        const lines: string[] = [];
        let observedCount = 0;
        for (const name of PHASE_NAMES) {
            if (Number.isFinite(phases[name])) {
                observedCount++;
                lines.push(PHASE_MARKER + ' v=' + PHASE_ANSWER_VERSION + ' page=' + named +
                    ' phase=' + name + ' ms=' + msText(phases[name]));
                continue;
            }
            const reason = absent[name] === undefined ? ABSENT_REASONS[name] : absent[name];
            lines.push(PHASE_MARKER + ' v=' + PHASE_ANSWER_VERSION + ' page=' + named +
                ' phase=' + name + ' state=absent reason=' + reason);
        }
        // One line per observed request, between the phases and the summary: the summary stays the
        // last line of the set, and the phase count above is untouched by a request.
        for (const record of requests) {
            lines.push(FETCH_MARKER + ' v=' + PHASE_ANSWER_VERSION + ' page=' + named + ' n=' + record.n +
                ' url=' + tokenText(record.url) + ' start=' + momentText(record.startMs) +
                ' end=' + momentText(record.endMs) + ' status=' + statusText(record.status) +
                ' outcome=' + record.outcome);
        }
        // One line per declared segment, whatever this load reached: a segment the run never arrived
        // at says so, so that a reader can count nine and know nothing was dropped on the way out.
        for (const entry of declaredSegments) {
            if (Number.isFinite(segments[entry.name])) {
                lines.push(SEGMENT_MARKER + ' v=' + SEGMENT_ANSWER_VERSION + ' page=' + named +
                    ' name=' + entry.name + ' ms=' + msText(segments[entry.name]));
                continue;
            }
            lines.push(SEGMENT_MARKER + ' v=' + SEGMENT_ANSWER_VERSION + ' page=' + named +
                ' name=' + entry.name + ' state=absent reason=' + SEGMENT_ABSENT_REASON);
        }
        // One line per declared mark, after the segments and before the summary, so the summary stays
        // the last line of the set. A mark this run observed nothing for says why, in the same shape a
        // segment uses - it is never a `0`, which would read back as a measurement of no time at all.
        for (const entry of declaredMarks) {
            if (Number.isFinite(marks[entry.name])) {
                lines.push(MARK_MARKER + ' v=' + MARK_ANSWER_VERSION + ' page=' + named + ' name=' +
                    entry.name + ' ms=' + msText(marks[entry.name]) + ' src=' + tokenText(entry.source));
                continue;
            }
            const reason = marksAbsent[entry.name] === undefined
                ? MARK_ABSENT_REASONS[entry.name] : marksAbsent[entry.name];
            lines.push(MARK_MARKER + ' v=' + MARK_ANSWER_VERSION + ' page=' + named + ' name=' +
                entry.name + ' state=absent reason=' + reason);
        }
        lines.push(PHASE_MARKER + ' v=' + PHASE_ANSWER_VERSION + ' page=' + named + ' summary phases=' +
            observedCount + '/' + PHASE_NAMES.length + ' absent=' + (PHASE_NAMES.length - observedCount) +
            ' sampled=' + msText(now()));
        return JSON.stringify({
            v: PHASE_ANSWER_VERSION,
            page: named,
            lines: lines,
            fetches: fetches()
        });
    }

    return { mark, miss, observed, segment, markMoment, markMissing, requestStarted, requestAnswered, requestFailed, render };
}

/**
 * Wires the recorder into a page and publishes `window.__tnPagePhases`.
 *
 * Every dependency arrives through `deps`, the shape `70-sync-status.js` and `85-download-status.js`
 * use, so the unit case can drive the wiring with a fake page. With no window at all - the Node import
 * - nothing is installed and nothing is touched.
 *
 * Nothing here waits, polls, reorders or delays: the observers are passive, and each one disconnects
 * itself as soon as it has what it came for. That is the success path only - an observer whose phase
 * never arrives this launch (a tree row that never comes, a body class upstream never sets) stays
 * installed until the page goes away, and there is no cleanup that could be added here: making one
 * phase's arrival disconnect another's observer would drop a real signal the day the order flips.
 */
// ===== publish: `window.__tnPagePhases`, the page's outward point =====
export function install(deps: any = {}) {
    const win = 'window' in deps ? deps.window : pageWindow();
    const doc = win ? ('document' in deps ? deps.document : win.document) : undefined;
    if (!win || !doc) {
        return idleInstall();
    }

    /**
     * The element the nine segments are read from (T-54 of job `boot-segments`).
     *
     * Looked up before the recorder is built, because whether this page can be watched for segments at
     * all decides whether this recorder declares any: `index.html` serves `#splash-status` inside the
     * splash, and a page without it is not the page this recorder is about. Declaring nine segments
     * there would write nine absent lines about an element nobody could have written to.
     */
    const statusElement = typeof doc.getElementById === 'function' ? doc.getElementById(SPLASH_STATUS_ID) : null;

    /**
     * The page clock, read from one place. The phase table, the marks and the resume line all measure on
     * it, and two clocks in one file is two answers to "when did this happen".
     */
    const clock = typeof deps.now === 'function' ? deps.now : () => defaultNow(win);

    const recorder = createRecorder({
        now: clock,
        segments: statusElement ? SEGMENT_TABLE : [],
        // The mark channel does not depend on the splash element: a mark is read out of the browser's
        // own timeline, so a page that cannot be watched for segments can still answer one.
        marks: MARK_TABLE
    });
    const live: any[] = [];

    /**
     * The long-task channel (T-58 of job `split-600`): the block `splash-application` -> first tree row,
     * measured by the browser's own long-task entries, or by one bounded frame chain, or not at all.
     *
     * Built before the observers below are wired, because two of them ARE its window: the splash-status
     * observer opens it and the tree-row observer closes it. It writes its own lines - the host's one
     * question has been answered long before this block is over - and it is the only thing here that
     * ever starts an observer after the boot has begun.
     */
    const longTasks = observeLongTasks(win, clock);

    /** One observer, or null when this engine has none to give. */
    function watch(target, options, callback) {
        const Engine = win.MutationObserver !== undefined ? win.MutationObserver
            : (typeof MutationObserver === 'function' ? MutationObserver : undefined);
        if (typeof Engine !== 'function' || !target) {
            return null;
        }
        const observer = new Engine(callback);
        observer.observe(target, options);
        live.push(observer);
        return observer;
    }

    // 1. script-start: the first moment this file can honestly speak for.
    recorder.mark('script-start');

    // 1b. db-open: the bootstrap answer, observed through the layer that answers it. Installed first
    //     because it has to be listening before upstream's entry script runs - see `observeLocalFetch`.
    const requestObserver = observeLocalFetch(win, recorder);

    // 1c. The resume line (T-57): the one moment this file writes without being asked, because a resume
    //     happens after the host's one question has already been answered. See `observeResume`.
    const resumeObserver = observeResume(win, doc, clock);

    // 2. dom-ready: deferred modules run before DOMContentLoaded, so the listener still has something
    //    to hear. A page that ran this file after the event says so instead of inventing a moment.
    if (doc.readyState === 'complete') {
        recorder.miss('dom-ready', 'already-fired');
    } else if (typeof doc.addEventListener === 'function') {
        doc.addEventListener('DOMContentLoaded', () => {
            recorder.mark('dom-ready');
        }, { once: true });
    } else {
        recorder.miss('dom-ready', 'no-listener');
    }

    // 3. body-mobile: upstream's device class, watched on its own attribute so a boot that renders
    //    thousands of nodes costs this observer nothing.
    const body = doc.body;
    if (!body || !body.classList || typeof body.classList.contains !== 'function') {
        recorder.miss('body-mobile', 'no-body');
    } else if (body.classList.contains(MOBILE_BODY_CLASS)) {
        recorder.mark('body-mobile');
    } else {
        const observer = watch(body, { attributes: true, attributeFilter: ['class'] }, () => {
            if (body.classList.contains(MOBILE_BODY_CLASS)) {
                recorder.mark('body-mobile');
                observer.disconnect();
            }
        });
        if (observer === null) {
            recorder.miss('body-mobile', 'no-observer');
        }
    }

    // 4. first-tree-row: rows are appended somewhere under the document, so this is the one observer
    //    that has to see structure. It scans only what was added, and disconnects on the first row.
    const root = doc.documentElement;
    if (!root) {
        recorder.miss('first-tree-row', 'no-root');
    } else {
        const observer = watch(root, { childList: true, subtree: true }, (records) => {
            for (const record of records) {
                if (addedTreeRow(record.addedNodes)) {
                    recorder.mark('first-tree-row');
                    observer.disconnect();
                    // The other end of the long-task window (T-58): the first row is what the block ends
                    // on, so the observer or the frame chain comes off here. DoD 5 refuses a channel left
                    // armed after the block it measures.
                    longTasks.close();
                    return;
                }
            }
        });
        if (observer === null) {
            recorder.miss('first-tree-row', 'no-observer');
        }
    }

    // 5. splash-hidden: upstream's own "the screen is populated" (hideSplash()).
    const splash = typeof doc.getElementById === 'function' ? doc.getElementById(SPLASH_ID) : null;
    if (!splash) {
        recorder.miss('splash-hidden', 'no-splash');
    } else if (splashHidden(splash)) {
        recorder.mark('splash-hidden');
    } else {
        const observer = watch(splash, { attributes: true, attributeFilter: ['class'] }, () => {
            if (splashHidden(splash)) {
                recorder.mark('splash-hidden');
                observer.disconnect();
            }
        });
        if (observer === null) {
            recorder.miss('splash-hidden', 'no-observer');
        }
    }

    /**
     * 6. The nine segments of the cold start (T-54 of job `boot-segments`): one read-only observer of
     *    the one element upstream writes the splash's status text into. Made to read the mutation
     *    RECORDS by T-55 of job `resume-chunks`.
     *
     * `#splash-status` is served empty by `index.html` and written only by `updateSplashStatus()` in
     * `apps/client/src/services/splash.ts`, which `reportSplashPhase()` calls as it enters each phase -
     * monotonically, so one start writes each string at most once. That sequence is the whole evidence
     * available for "step N started": this callback reads it and nothing else, and it never writes
     * back. A status that is not one of the nine (upstream's error overlay writes one) still marks no
     * segment, and there is deliberately no initial read: a status already on screen when a `<head>`
     * module runs would mean this file ran after the boot had begun, and its moment is then unknowable
     * - `now()` would be a later time wearing the label of a real one.
     *
     * It reads ONE record at a time, not the element. MutationObserver batches: every mutation one task
     * makes arrives in a SINGLE callback, and the element's `textContent` at that moment is only the
     * LAST of them. Reading it once per callback therefore dropped every earlier write of the same
     * task, and the segment those writes named rendered `state=absent reason=not-reached` - a false
     * absence no parser can tell from a step the start really never reached (`qa/gaps.md` G58,
     * `qa/T-55/case-01-batched-mutations.test.mjs`). `statusTextOfRecord` below holds the reading.
     *
     * The observer is not disconnected on the ninth segment: the last status arrives inside upstream's
     * own start, and taking the observer off at the exact count would drop a real reading the day the
     * sequence grows a step. It reads the records of one text element, so its cost is one callback per
     * batch of status writes.
     */
    if (statusElement) {
        watch(statusElement, { childList: true, characterData: true, subtree: true }, (records) => {
            for (const record of records) {
                const text = statusTextOfRecord(record);
                if (text === undefined) {
                    continue;
                }
                const entry = segmentOfStatus(text);
                if (entry !== undefined) {
                    recorder.segment(entry.name);
                    // The one segment whose status opens the long-task window (T-58): the block this job
                    // cuts starts where upstream announces "Loading the application".
                    if (entry.name === LONG_WINDOW_SEGMENT) {
                        longTasks.open();
                    }
                }
            }
        });
    }

    /**
     * The host's one call: read the timings the browser only exposes once the boot is over, then
     * answer with every line for this load. `page` is the caller's `pageOf(url)`, so the phase lines
     * and the `[MEASURE]` lines of the same load carry the same page string.
     *
     * `db-open` was not observed by the time the observers above were installed - it can only be
     * observed later, when the bootstrap is answered - so an absence is explained here, at the one
     * moment it is certain the answer never came, and with the step that broke rather than with a
     * default that hides it.
     */
    function report(page) {
        readTiming(win, recorder);
        readMarks(win, recorder);
        requestObserver.explainAbsent(recorder);
        return recorder.render(page);
    }

    win[PAGE_PHASES_GLOBAL] = { report };

    return {
        mounted: true,
        recorder,
        report,
        destroy() {
            for (const observer of live) {
                observer.disconnect();
            }
            live.length = 0;
            requestObserver.destroy();
            resumeObserver.destroy();
            longTasks.destroy();
            delete win[PAGE_PHASES_GLOBAL];
        }
    };
}

/**
 * Takes hold of `window.standaloneApi.localFetch` and records the requests made through it.
 *
 * Why a property definition and not "read it and wrap it": this module is a `<head>` script, so it
 * runs before upstream's entry script has run at all. `apps/standalone/src/main.ts` then assigns
 * `window.standaloneApi` while its own module evaluates, and assigns `localFetch` on that object
 * later still, inside `claimLeadership()`'s callback. Polling for either would be the waiting this
 * task forbids, so both are caught by short accessors instead:
 *
 *   - on `window`, until the object is assigned; the setter then replaces itself with the plain,
 *     writable, enumerable data property that `window.standaloneApi = value` would have created, so
 *     after that moment the page holds exactly what upstream wrote;
 *   - on the object, for `localFetch`, which is the one method wrapped. Reading it answers the
 *     observed function; assigning it stores the real one.
 *
 * The wrapper is timing-only. It calls the original with the same `this` and the same arguments,
 * records the moment of the call, attaches one side-effect listener to the promise the original
 * returned, and hands that same promise back - so the caller's `await`, its value and its error are
 * the original's, not a copy's. Nothing is awaited, retried, re-timed or reordered, and a rejected
 * request stays rejected for whoever asked.
 */
// ===== api wrapper: the page's localFetch, wrapped so the bootstrap answer is a phase =====
function observeLocalFetch(win, recorder) {
    const state = {
        apiSeen: false,
        localFetchSeen: false,
        bootstrapAsked: false,
        bootstrapFailed: false,
        blocked: false
    };

    let windowAccessor = false;
    let pendingApi;
    let apiObject: any = null;
    let apiOwnProperty = false;
    let realLocalFetch;

    /** The observed form of one function: same `this`, same arguments, the same promise back. */
    function observedFormOf(original) {
        return function localFetch(this: unknown) {
            const request = arguments.length > 0 ? arguments[0] : undefined;
            const record = recorder.requestStarted(urlOf(request));
            const bootstrap = isBootstrapPath(record.url);
            if (bootstrap) {
                state.bootstrapAsked = true;
            }
            const answer = original.apply(this, arguments);
            const settled = function settledAnswer(response) {
                recorder.requestAnswered(record, response);
            };
            const rejected = function rejectedAnswer() {
                recorder.requestFailed(record);
                if (bootstrap) {
                    state.bootstrapFailed = true;
                }
            };
            if (answer && typeof answer.then === 'function') {
                // One listener on the side; its own promise is dropped, so the caller's rejection is
                // still the caller's to handle and no unhandled rejection is created here.
                answer.then(settled, rejected);
            } else if (answer !== undefined) {
                settled(answer);
            } else {
                rejected();
            }
            return answer;
        };
    }

    /** Where the page asks for `localFetch`, and where upstream puts it. */
    function defineLocalFetch(api) {
        let wrapped: any = null;
        let wrappedFor: any = null;

        function observedForm() {
            if (typeof realLocalFetch !== 'function') {
                return realLocalFetch;
            }
            if (wrapped === null || wrappedFor !== realLocalFetch) {
                wrappedFor = realLocalFetch;
                wrapped = observedFormOf(realLocalFetch);
            }
            return wrapped;
        }

        try {
            Object.defineProperty(api, LOCAL_FETCH_KEY, {
                configurable: true,
                enumerable: true,
                get: observedForm,
                set(fn) {
                    realLocalFetch = fn;
                    state.localFetchSeen = typeof fn === 'function';
                }
            });
            apiOwnProperty = true;
        } catch (error) {
            // A frozen object cannot be observed. Say so rather than reporting a phase that was
            // never watchable, and fall back to wrapping what is already there so a boot that can
            // still be measured is.
            state.blocked = true;
            if (typeof realLocalFetch === 'function') {
                try {
                    api[LOCAL_FETCH_KEY] = observedFormOf(realLocalFetch);
                } catch (ignored) {
                    state.blocked = true;
                }
            }
        }
    }

    /** Wraps `localFetch` on one `standaloneApi` object, present or future. */
    function adopt(api) {
        state.apiSeen = true;
        if (!api || (typeof api !== 'object' && typeof api !== 'function')) {
            return;
        }
        apiObject = api;
        realLocalFetch = api[LOCAL_FETCH_KEY];
        state.localFetchSeen = typeof realLocalFetch === 'function';
        defineLocalFetch(api);
    }

    const existing = win[STANDALONE_API_KEY];
    if (existing !== undefined) {
        adopt(existing);
    } else {
        try {
            Object.defineProperty(win, STANDALONE_API_KEY, {
                configurable: true,
                // Not enumerable until upstream assigns it: a recorder that made the object look
                // published before it was would change what anything enumerating `window` sees.
                enumerable: false,
                get() {
                    return pendingApi;
                },
                set(value) {
                    pendingApi = value;
                    try {
                        Object.defineProperty(win, STANDALONE_API_KEY, {
                            value: value,
                            writable: true,
                            enumerable: true,
                            configurable: true
                        });
                        windowAccessor = false;
                    } catch (error) {
                        // The slot stays an accessor, and it still answers what upstream wrote.
                        state.blocked = true;
                    }
                    adopt(value);
                }
            });
            windowAccessor = true;
        } catch (error) {
            state.blocked = true;
        }
    }

    /** Which step broke, for a page whose bootstrap answer never arrived. `''` when it did. */
    function absentSlug() {
        if (state.blocked) {
            return 'no-accessor';
        }
        if (!state.apiSeen) {
            return 'no-standalone-api';
        }
        if (!state.localFetchSeen) {
            return 'no-local-fetch';
        }
        if (!state.bootstrapAsked) {
            return 'no-bootstrap-request';
        }
        return state.bootstrapFailed ? 'bootstrap-failed' : 'bootstrap-pending';
    }

    return {
        /** Explains `db-open`'s absence once, at the moment the host asks and it is certain. */
        explainAbsent(target) {
            if (target.observed('db-open')) {
                return false;
            }
            return target.miss('db-open', absentSlug());
        },
        /** Puts the page back exactly as it was: no accessor on `window`, no wrapper on the method. */
        destroy() {
            if (windowAccessor) {
                try {
                    if (pendingApi === undefined) {
                        delete win[STANDALONE_API_KEY];
                    } else {
                        Object.defineProperty(win, STANDALONE_API_KEY, {
                            value: pendingApi,
                            writable: true,
                            enumerable: true,
                            configurable: true
                        });
                    }
                } catch (error) {
                    state.blocked = true;
                }
                windowAccessor = false;
            }
            if (apiObject !== null && apiOwnProperty) {
                try {
                    if (realLocalFetch === undefined) {
                        delete apiObject[LOCAL_FETCH_KEY];
                    } else {
                        Object.defineProperty(apiObject, LOCAL_FETCH_KEY, {
                            value: realLocalFetch,
                            writable: true,
                            enumerable: true,
                            configurable: true
                        });
                    }
                } catch (error) {
                    state.blocked = true;
                }
                apiOwnProperty = false;
            }
        }
    };
}

/**
 * Watches for the one transition a cold start never has: the page going hidden, then coming back
 * (T-57 of job `resume-chunks`), and writes one `[MEASURE-RESUME]` line when it does.
 *
 * Why the page and not the host. Every other moment here answers a question the host asks, and the host
 * asks exactly once - `PageReport.ets` pulls the phase table when the page has finished loading. Coming
 * back from the background produces no page load and no second question, so a line that hung off the
 * answer could not exist at the moment it is about. The page's own `console.log` does reach hilog (tag
 * `ARKWEB-CONSOLE`), so the page writes it there, once, and nothing is asked of the host.
 *
 * Why `visibilitychange`, and what the spike said. The device was tried before this was written: one
 * build, one background->foreground, and the page printed
 * `change state=visible t=62521.1` 100 ms after the host's `[BOOT] onForeground`, followed by two frame
 * callbacks 20 ms after that. So the signal is there, it is the page's own, and no host-side fallback is
 * needed (T-57 DoD 1).
 *
 * What counts as a resume, and what does not. Only `hidden -> visible` counts: a load starts visible and
 * fires no event, and a page that reports `visible` without having gone hidden first is a start, which
 * belongs to the cold-start table and not to this one (DoD 4). The line's `navStart` is what tells two
 * resumes of one page load from a reload: it is `performance.timeOrigin`, the page clock's zero in epoch
 * form, and a reload gives it a new value.
 *
 * Nothing here waits, polls or reorders anything for the boot: the listener is passive, it reads the
 * clock, and it is taken off again by `destroy()`.
 *
 * The one wait in this file, and why it is allowed (Q-02, decided by the PM). The first frame after a
 * resume has NOT happened when the page learns it is visible, so it can only be waited for, and the
 * browser's only "next frame" is `requestAnimationFrame` - which the five source-level cases of the
 * earlier jobs outlawed for this file, because on the boot path a wait is a boot that was changed to be
 * observable. This is the other path: the chain below is bounded (`RESUME_MAX_FRAMES`), it is armed once
 * per resume, and it re-arms itself only while it is below the bound, so it cannot become a loop. It
 * touches nothing the boot draws: no DOM write, no splash, no reordering.
 */
// ===== away: the resume line, the one moment written without being asked =====
function observeResume(win, doc, now) {
    const sink = consoleOf(win);
    const request = frameRequester(win);
    let away = false;
    // The resume waiting for its frames: when it became visible, the first frame it got, and how many
    // frames have come. One object at most, and it is dropped as soon as the line is written.
    let pending: any = null;

    /** Writes the one line for one resume. */
    function write(seen) {
        if (sink) {
            sink.log(resumeText(win, seen));
        }
    }

    /**
     * Ends the resume being waited on and writes its line. `reason` is the slug for a frame that never
     * came; it is left out when a frame did come.
     */
    function finish(reason) {
        const seen = pending;
        pending = null;
        write({
            visibleAt: seen.visibleAt,
            firstFrameAt: seen.firstFrameAt,
            frames: seen.frames,
            reason: reason
        });
    }

    /**
     * One link of the chain: this frame arrived. The FIRST one is the moment the page got to draw again,
     * and the bound is checked BEFORE the next frame is asked for - that `return` is what stops the chain
     * being a loop.
     */
    function step() {
        if (pending === null) {
            return;
        }
        pending.frames += 1;
        if (pending.frames === 1) {
            pending.firstFrameAt = Number(now());
        }
        if (pending.frames >= RESUME_MAX_FRAMES) {
            finish(undefined);
            return;
        }
        request.call(win, step);
    }

    /** Starts waiting for the frames of one resume, or writes the line now if there is no frame to wait for. */
    function start(visibleAt) {
        pending = { visibleAt: visibleAt, firstFrameAt: NaN, frames: 0 };
        if (request === undefined) {
            finish(RESUME_ABSENT_REASONS.firstFrameAt);
            return;
        }
        request.call(win, step);
    }

    /** The browser's one event: the page left, or the page is back. */
    function onChange() {
        const state = doc.visibilityState;
        if (state === 'hidden') {
            away = true;
            // Left again while the frames were still coming: the resume is real, the frame it waited for
            // is not, and saying so is better than a number borrowed from the next visit.
            if (pending !== null) {
                finish(pending.frames === 0 ? RESUME_ABSENT_REASONS.frameLost : undefined);
            }
            return;
        }
        if (state !== 'visible' || !away) {
            return;
        }
        away = false;
        start(Number(now()));
    }

    if (typeof doc.addEventListener !== 'function') {
        return { destroy() {} };
    }
    doc.addEventListener(VISIBILITY_EVENT, onChange);
    return {
        destroy() {
            // A line for a page that is being torn down is a line nobody can read the page for.
            pending = null;
            if (typeof doc.removeEventListener === 'function') {
                doc.removeEventListener(VISIBILITY_EVENT, onChange);
            }
        }
    };
}

/**
 * The page's frame callback, or `undefined` when this engine has none.
 *
 * Named once, so the one call site in the chain above is the only place a frame is ever asked for: a
 * second spelling of this call would be a second chain, and nobody would see the second one when reading
 * the first.
 */
function frameRequester(win) {
    const own = win ? win.requestAnimationFrame : undefined;
    return typeof own === 'function' ? own : undefined;
}

/**
 * One resume line, in the field order the task pins:
 *
 *   `[MEASURE-RESUME] v=1 page=<url> navStart=<ms> visibleAt=<ms> firstFrameAt=<ms> frame=<n>`
 *
 * A moment that could not be taken is written `absent`, and every `absent` field is explained once, at
 * the end of the line, by `reason=`. When more than one field is missing, one slug per missing field is
 * written, in field order, joined by a comma - a token with a comma in it still cannot cut the `k=v`
 * line in half, and one reason for two different faults would hide one of them.
 */
function resumeText(win, seen) {
    const reasons: string[] = [];
    const navStart = navigationStart(win);
    if (!Number.isFinite(navStart)) {
        reasons.push(RESUME_ABSENT_REASONS.navStart);
    }
    // `visibleAt` has its own slug: the change was seen, but the clock read for it was not a moment, so
    // the field goes out as `absent` and this is the one place that says why.
    if (!Number.isFinite(seen.visibleAt)) {
        reasons.push(RESUME_ABSENT_REASONS.visibleAt);
    }
    // A frame moment and a frame count stand or fall together: one without the other would be a number
    // whose meaning the reader has to guess.
    const framed = Number.isFinite(seen.firstFrameAt) && seen.frames > 0;
    if (!framed) {
        reasons.push(seen.reason === undefined ? RESUME_ABSENT_REASONS.firstFrameAt : seen.reason);
    }
    const text = RESUME_MARKER + ' v=' + RESUME_ANSWER_VERSION +
        ' page=' + tokenText(pageOfLocation(win)) +
        ' ' + momentField('navStart', navStart) +
        ' ' + momentField('visibleAt', seen.visibleAt) +
        ' ' + momentField('firstFrameAt', framed ? seen.firstFrameAt : NaN) +
        ' frame=' + (framed ? String(seen.frames) : 'absent');
    return reasons.length === 0 ? text : text + ' reason=' + reasons.join(',');
}

/** One moment on a resume line: the number as the page writes it, or `absent` where there is none. */
function momentField(name, value) {
    return name + '=' + (Number.isFinite(value) ? msText(value) : 'absent');
}

/**
 * The page clock's zero in epoch form: `performance.timeOrigin`, the moment this document's navigation
 * started, as a Unix epoch millisecond value.
 *
 * It is the one number that is the SAME for two resumes of one page load and DIFFERENT after a reload,
 * which is what DoD 4 needs to keep a reload out of the warm table. `performance.now()` cannot do that:
 * it is relative to that origin and starts again at zero on every load.
 */
function navigationStart(win) {
    const perf = win && win.performance ? win.performance : undefined;
    const origin = perf ? Number(perf.timeOrigin) : NaN;
    return Number.isFinite(origin) && origin > 0 ? origin : NaN;
}

/**
 * The page this resume happened in: `location.href` with the query and the fragment dropped.
 *
 * The same reduction the host applies to its own lines (`pageOf()` in `core/page-report.ts`), because
 * the shell loads the page as `index.html?mobile` and a resume line whose `page=` kept the query could
 * not be read side by side with the phase lines of that same load.
 */
function pageOfLocation(win) {
    const location = win && win.location ? win.location : undefined;
    const href = location && typeof location.href === 'string' ? location.href : '';
    const queryAt = href.indexOf('?');
    const fragmentAt = href.indexOf('#');
    let cut = href.length;
    if (queryAt >= 0 && queryAt < cut) {
        cut = queryAt;
    }
    if (fragmentAt >= 0 && fragmentAt < cut) {
        cut = fragmentAt;
    }
    return href.substring(0, cut);
}

/** The page's console, or undefined: a page with none draws no line rather than throwing at a resume. */
function consoleOf(win) {
    const own = win && win.console ? win.console : undefined;
    if (own && typeof own.log === 'function') {
        return own;
    }
    return typeof console === 'undefined' || typeof console.log !== 'function' ? undefined : console;
}

/**
 * Measures the block `splash-application` -> first tree row, one line per piece of it (T-58 of job
 * `split-600`), with the two instruments the task names:
 *
 *   1. **the browser's own long tasks.** `PerformanceObserver` with `entryTypes: ['longtask']` hands over
 *      every task of 50 ms or more as it finishes, with the entry's own `startTime` and `duration`, and
 *      whatever `attribution` the engine puts on it. One line per task.
 *   2. **frame gaps.** One `requestAnimationFrame` chain, bounded by `LONG_MAX_FRAMES`, writes one line
 *      per stretch in which no frame came. The stretches partition the window, so they add back up to it.
 *      The resolution is a frame (about 16.7 ms), so every number this road gives is an upper bound on the
 *      piece it names - and the report says so rather than letting the table read as exact.
 *
 * Both run in the same window, and the measurement in `docs/evidence/split-600/README.md` is why: this
 * engine's long-task road is faithful - a task the page deliberately held for 120 ms came back with its
 * own start, duration and attribution - and across five cold starts it reported NOT ONE task in a block
 * of 700-960 ms in which the frame road sees a stretch of 100-112 ms with no frame. Which of the two roads
 * will answer is only known when the window is over, and a chain armed then would measure nothing, so the
 * cheap road is taken for its own sake and the frame road for the shape.
 *
 * When the engine gives neither (no observer, no frame callback), the window is one `state=absent
 * reason=...` line and the block stays one block. A measurement that cannot be taken is a result; a
 * made-up number is not.
 *
 * Why the page writes these lines instead of answering the host: the host asks for the phase table when
 * the page has finished loading, and this window is still open at that moment (it closes on the first
 * tree row, hundreds of milliseconds later). So the lines travel the resume line's road - the page's own
 * `console.log`, tagged `ARKWEB-CONSOLE` in hilog - and nothing is asked of the host.
 *
 * What it does NOT do, on the boot this measures: no DOM write, no listener on anything the interface
 * draws, no timer, no interval, no poll (`setTimeout` and `setInterval` are refused by five cases over
 * this file). It reads the page clock and logs. The observer and the chain are taken off again at the
 * first tree row, or at their own bound, whichever comes first.
 *
 * Why the window opens at the segment rather than at `app-chunks-fetched`: the task names the segment,
 * and the segment is the moment upstream ANNOUNCES the step. A long task that began before this moment
 * and ends inside the window is still delivered to an observer armed here - the browser queues the entry
 * when the task ends - so nothing inside the window is lost by arming at its start; only the work that
 * both began and ended before `splash-application` is outside it, which is what "the window" means.
 */
function observeLongTasks(win, now) {
    const sink = consoleOf(win);
    const request = frameRequester(win);
    const Observer = performanceObserverOf(win);
    const supported = supportedEntryTypesOf(Observer);
    const declared = declaresLongTask(supported);
    // The second road of the same window (T-59): taken only when the engine DECLARES the entry type, and
    // unlike `longtask` it gets no benefit of the doubt when there is no list at all - a road armed on a
    // guess would answer "no long frame" for a window full of them, and the verdict line below says which
    // of the two happened.
    const loafDeclared = supported !== undefined && supported.includes(LOAF_ENTRY_TYPE);

    // The two roads, each armed or not at the moment the window opens. They are not alternatives in the
    // code: the long-task road is what the task asks for first and costs almost nothing, the frame road is
    // what turns an empty long-task answer into a table - and whether the long-task road answers anything
    // is only known when the window is over, long after the point where a frame chain would have to be
    // armed. `docs/evidence/split-600/README.md` has the measurement that decided this: on ArkWeb the
    // long-task road is faithful (a task the page held for 120 ms came back with its own start, duration
    // and attribution) and still reports nothing across a 700-960 ms block whose frame table holds a
    // stretch of 100-112 ms with no frame in it. One road alone would have left that block whole.
    let observed = false;
    let framed = false;
    let observer: PerformanceObserver | null = null;
    let opened = false;
    let closed = false;
    // What this window has written, and its two bounds: the long-task lines and the frames waited for.
    let lines = 0;
    let entries = 0;
    let frames = 0;
    // The moment the current no-frame stretch began: the window's own open, then each frame.
    let lastMoment = NaN;
    // The long-animation-frame road (T-59): whether the shared observer carries it, what it has written,
    // when the window opened - the three numbers its own count line needs - and whether the engine
    // refused the observer after declaring the entry type, which is its own fault and its own slug.
    let loafArmed = false;
    let loafFrames = 0;
    let loafOpenedAt = NaN;
    let armFailed = false;

    /** Writes one line, if this page has anywhere to write it. */
    function write(text) {
        lines += 1;
        if (sink) {
            sink.log(text);
        }
    }

    /**
     * Writes one line of the long-animation-frame channel.
     *
     * Its own writer, deliberately: `lines` counts what T-58's table wrote, and that count is what decides
     * whether T-58's table has to explain itself at the end of the window. A line of this channel is a
     * different table, and it must not be able to silence that explanation.
     */
    function writeLoaf(text) {
        if (sink) {
            sink.log(text);
        }
    }

    /** Every line of this channel starts the same way: the marker, its own version, and the page. */
    function prefix() {
        return LONG_MARKER + ' v=' + LONG_ANSWER_VERSION + ' page=' + tokenText(pageOfLocation(win));
    }

    /** The same three fields for the other channel, which carries its own marker and its own version. */
    function loafPrefix() {
        return LOAF_MARKER + ' v=' + LOAF_ANSWER_VERSION + ' page=' + tokenText(pageOfLocation(win));
    }

    /** One line saying this window was not measured, and why. Never a number, never a `0`. */
    function writeAbsent(reason) {
        write(prefix() + ' state=absent reason=' + reason);
    }

    /** One long task as one line: the entry's own start and duration, and what it was attributed to. */
    function writeEntry(entry) {
        const start = entry ? Number(entry.startTime) : NaN;
        const duration = entry ? Number(entry.duration) : NaN;
        write(prefix() + ' kind=' + LONG_KIND_LONG_TASK +
            ' ' + momentField('start', start) +
            ' ' + momentField('duration', duration) +
            ' name=' + attributionText(entry ? entry.attribution : undefined));
    }

    /**
     * Writes the stretch that ended at `moment`, from the moment the window opened or from the frame
     * before this one. A stretch that rounds to 0.0 ms is not written at all: a line of no time is the
     * `0` this channel must not publish, and two frames of one clock reading are one stretch, not two.
     */
    function writeGap(moment) {
        if (!Number.isFinite(moment) || !Number.isFinite(lastMoment)) {
            return;
        }
        const duration = moment - lastMoment;
        if (msText(duration) === msText(0)) {
            return;
        }
        write(prefix() + ' kind=' + LONG_KIND_FRAME_GAP +
            ' ' + momentField('start', lastMoment) +
            ' ' + momentField('duration', duration));
    }

    /**
     * One long animation frame as one line: the frame's own moments, taken apart (T-59).
     *
     * The four moments the entry carries divide the frame into the three parts a reader wants, and each
     * field below is one of those divisions - never a number recomputed from another one:
     *
     *   - `beforeRender` = `renderStart - startTime`: what the frame spent before its rendering steps
     *     began. This is where a task that is not a render callback lands.
     *   - `render` = `startTime + duration - renderStart`: the whole rendering phase, i.e. the render
     *     callbacks plus style, layout and paint.
     *   - `styleLayout` = `startTime + duration - styleAndLayoutStart`: the style and layout part of it,
     *     which is the one number `styleAndLayoutStart` divides the frame at. It is a single field on
     *     purpose: the engine publishes a single instant, so a `style=` beside a `layout=` would be a
     *     split the browser never made.
     *
     * `scripts=` counts the script entries and `scriptMs=` sums their own durations; `scriptEach=` carries
     * each one's duration and the file it ran in, because "two scripts" without their lengths cannot say
     * which of them is worth looking at. A moment the engine did not publish is written `absent`, never a
     * `0`.
     */
    function writeLoafEntry(entry) {
        const start = entry ? Number(entry.startTime) : NaN;
        const duration = entry ? Number(entry.duration) : NaN;
        const end = start + duration;
        const renderStart = entry ? Number(entry.renderStart) : NaN;
        const styleStart = entry ? Number(entry.styleAndLayoutStart) : NaN;
        const rendered = Number.isFinite(renderStart) && renderStart > 0;
        const styled = rendered && Number.isFinite(styleStart) && styleStart > 0;
        const scripts = entry && Array.isArray(entry.scripts) ? entry.scripts : [];
        let scriptMs = 0;
        const each: string[] = [];
        for (const script of scripts) {
            const spent = script ? Number(script.duration) : NaN;
            if (Number.isFinite(spent)) {
                scriptMs += spent;
            }
            each.push((Number.isFinite(spent) ? msText(spent) : 'absent') + '@' + scriptFileOf(script));
        }
        writeLoaf(loafPrefix() +
            ' ' + momentField('start', start) +
            ' ' + momentField('duration', duration) +
            ' ' + momentField('blocking', entry ? Number(entry.blockingDuration) : NaN) +
            ' ' + momentField('beforeRender', rendered ? renderStart - start : NaN) +
            ' ' + momentField('render', rendered ? end - renderStart : NaN) +
            ' ' + momentField('styleLayout', styled ? end - styleStart : NaN) +
            ' scripts=' + scripts.length +
            ' scriptMs=' + msText(scriptMs) +
            (each.length === 0 ? '' : ' scriptEach=' + each.join(',')));
    }

    /** One line saying this window could not be measured by this channel, and why. Never a number. */
    function writeLoafAbsent(reason, extra?) {
        writeLoaf(loafPrefix() + ' state=absent reason=' + reason +
            (extra === undefined ? '' : ' ' + extra));
    }

    /**
     * Asks the engine what it publishes, and writes the answer as this channel's first line.
     *
     * DoD 1's whole point: `long-animation-frame` is only usable if the engine declares it, and an
     * observer asked for an entry type the engine does not publish answers "no long frame" for a window
     * full of them. So the verdict is a line, written at the moment the window opens - before any entry
     * could have arrived - and a run whose engine cannot answer at all says which step was missing
     * instead of writing an empty table.
     */
    function writeLoafVerdict() {
        if (Observer === undefined) {
            writeLoafAbsent(LOAF_ABSENT_REASONS.noObserver);
            return;
        }
        if (supported === undefined) {
            writeLoafAbsent(LOAF_ABSENT_REASONS.noSupportedList);
            return;
        }
        if (!loafDeclared) {
            writeLoafAbsent(LOAF_ABSENT_REASONS.noEntryType,
                'supported=' + tokenText(supported.join(',')));
            return;
        }
        if (!loafArmed) {
            // The engine declared the entry type and the observer was still not armed. That is either a
            // refusal of the entry type or no observer at all, and the two are different faults with
            // different next steps, so they do not share a slug.
            writeLoafAbsent(armFailed ? LOAF_ABSENT_REASONS.armRefused : LOAF_ABSENT_REASONS.noObserver);
            return;
        }
        writeLoaf(loafPrefix() + ' engine=' + tokenText(supported.join(',')));
    }

    /**
     * The one line a window with an armed observer and NO long animation frame in it needs.
     *
     * Silence would be indistinguishable from a channel that never ran, and DoD 2's answer is a reading
     * too: "the observer watched this window from end to end and no frame in it passed 50 ms". The
     * count is written as a number because it IS a measurement - a count of entries, not a duration
     * standing in for a measurement nobody took.
     */
    function writeLoafCount() {
        const armed = Number(now()) - loafOpenedAt;
        writeLoaf(loafPrefix() + ' frames=' + loafFrames +
            ' armedMs=' + (Number.isFinite(armed) ? msText(armed) : 'absent'));
    }

    /** Takes the observer off. Called at the tree row, at a bound, and on teardown - and it is idempotent. */
    function stop() {
        closed = true;
        if (observer !== null) {
            try {
                observer.disconnect();
            } catch (error) {
                // An engine whose observer cannot be taken off leaves it armed; there is nothing else to
                // do here, and the line it might still write is bounded by LONG_MAX_LINES.
            }
            observer = null;
        }
    }

    /**
     * Ends the window: writes what only the end can write, then takes the observer off.
     *
     * The last frame-gap stretch - from the last frame to the moment the window closed - is the stretch a
     * block with no frames in it ends on, and it is what makes the stretches a partition of the window. At
     * the frame bound the same call is made, and there the stretch is 0.0 ms, which `writeGap` drops, so
     * the table has one line per frame and none for a stretch that never existed.
     *
     * A window that ends with NO line at all is the one case that still needs a sentence: it measured
     * nothing, and the reason names what was missing. A window that wrote frame-gap lines and no
     * long-task line is not that case - it was measured, and "no long task" is then a reading of the
     * table. `no-longtask-entries` therefore means "an observer was armed, and neither road wrote a line
     * for this window"; it never means "armed, and no entry came" on its own.
     */
    function finish() {
        if (closed) {
            return;
        }
        if (framed) {
            writeGap(Number(now()));
        }
        // The other channel's own closing word (T-59): a window it watched end to end without an entry
        // is a reading, and this is the line that says so. Only when it is armed, and only when it wrote
        // no frame line - otherwise the frame lines are the table and a count would repeat it.
        if (loafArmed && loafFrames === 0) {
            writeLoafCount();
        }
        if (lines === 0) {
            writeAbsent(observed ? LONG_ABSENT_REASONS.noEntries : LONG_ABSENT_REASONS.noChannel);
        }
        stop();
    }

    /**
     * Every entry the browser reports, one line each, and each road to its own table.
     *
     * One observer carries both entry types (T-59), so the branch here is what keeps the two tables
     * apart: a `long-animation-frame` entry belongs to this file's second channel, everything else to
     * T-58's. An entry that arrives for a road this window never armed is dropped rather than written -
     * the engine was not asked for it, so it cannot be a reading of anything.
     */
    function onEntries(list) {
        if (closed) {
            return;
        }
        const batch = list && typeof list.getEntries === 'function' ? list.getEntries() : list;
        const total = batch && typeof batch.length === 'number' ? batch.length : 0;
        for (let index = 0; index < total; index++) {
            const one = batch[index];
            if (one && one.entryType === LOAF_ENTRY_TYPE) {
                // This road's bound drops entries rather than disconnecting the shared observer; see
                // `LOAF_MAX_LINES`. The observer still comes off at the first tree row.
                if (!loafArmed || loafFrames >= LOAF_MAX_LINES) {
                    continue;
                }
                loafFrames += 1;
                writeLoafEntry(one);
                continue;
            }
            if (entries >= LONG_MAX_LINES) {
                break;
            }
            entries += 1;
            writeEntry(one);
        }
        if (entries >= LONG_MAX_LINES) {
            stop();
        }
    }

    /** Asks the browser for the next frame of the chain. The one place a frame is asked for from here. */
    function arm() {
        if (closed || request === undefined) {
            return;
        }
        request.call(win, onFrame);
    }

    /**
     * One frame of the chain: the stretch that ended here, and the next frame - unless this was already
     * the bound, which is checked BEFORE the next one is asked for. That `return` is what stops the
     * chain being a loop.
     */
    function onFrame() {
        if (closed) {
            return;
        }
        frames += 1;
        const moment = Number(now());
        writeGap(moment);
        if (Number.isFinite(moment)) {
            lastMoment = moment;
        }
        if (frames >= LONG_MAX_FRAMES) {
            finish();
            return;
        }
        arm();
    }

    /**
     * Opens the window. Called once, from the moment the splash announces `splash-application`.
     *
     * Both instruments are armed here, and neither is a guess about the other:
     *
     *   - the long-task observer, when this engine declares the entry type. It is the road the task asks
     *     for first: a handful of lines, and each one names a task's own start and duration;
     *   - the frame chain, whenever the engine has a frame callback at all. It is the road that turns the
     *     window into a table even when the long-task road answers nothing - which is what this block
     *     does on the device, and what cannot be known until the window is over.
     *
     * Neither is armed for a page that never opens this window: an observer armed for the whole session
     * is the thing DoD 5 forbids.
     */
    function open() {
        if (opened || closed) {
            return false;
        }
        opened = true;
        // One observer, two entry types (T-59). Both roads live in this one window and come off together,
        // so a second observer would only be a second teardown to forget; which of the two the engine
        // declares decides what the list carries.
        const types: string[] = [];
        if (Observer !== undefined && declared) {
            types.push(LONG_TASK_ENTRY_TYPE);
        }
        if (Observer !== undefined && loafDeclared) {
            types.push(LOAF_ENTRY_TYPE);
        }
        if (types.length > 0) {
            try {
                const created = new Observer(onEntries);
                created.observe({ entryTypes: types });
                observer = created;
                observed = types.includes(LONG_TASK_ENTRY_TYPE);
                loafArmed = types.includes(LOAF_ENTRY_TYPE);
            } catch (error) {
                // The engine refused the observer after all. The frame chain below is then the only road
                // that still answers, which is better than answering "no long task" for a window that was
                // full of them - and this channel's verdict line says it lost the road it wanted. What it
                // must NOT say is `no-observer`: this engine has one, it turned the entry type down.
                observer = null;
                observed = false;
                loafArmed = false;
                armFailed = true;
            }
        }
        // This channel's verdict on the engine, before any entry could have arrived: DoD 1's answer, and
        // the reason a later empty table can be read instead of guessed at.
        loafOpenedAt = Number(now());
        writeLoafVerdict();
        if (request === undefined) {
            if (!observed) {
                writeAbsent(LONG_ABSENT_REASONS.noChannel);
                stop();
            }
            return false;
        }
        framed = true;
        lastMoment = Number(now());
        arm();
        return true;
    }

    /**
     * Closes the window: the first tree row reached the document. A window that never opened says so,
     * because a channel that writes nothing at all cannot be told apart from one that never ran.
     */
    function close() {
        if (closed) {
            return false;
        }
        if (!opened) {
            writeAbsent(LONG_ABSENT_REASONS.noWindow);
            // The other channel's window is the same window, so it has the same thing to say.
            writeLoafAbsent(LOAF_ABSENT_REASONS.noWindow);
            stop();
            return false;
        }
        finish();
        return true;
    }

    return {
        open,
        close,
        /** Puts the page back: no observer, no chain, and not one more line. Nothing is written here. */
        destroy() {
            stop();
        }
    };
}

/** The engine's own `PerformanceObserver`, or `undefined` when it publishes none. */
function performanceObserverOf(win) {
    const own = win ? win.PerformanceObserver : undefined;
    return typeof own === 'function' ? own : undefined;
}

/**
 * The engine's own `supportedEntryTypes`, or `undefined` when it publishes none.
 *
 * `undefined` is a real answer and not a stand-in for "empty": an engine that will not say what it
 * publishes cannot be asked whether it carries one entry type, and the verdict line of the channel below
 * says so instead of guessing in either direction.
 */
function supportedEntryTypesOf(Observer) {
    if (Observer === undefined) {
        return undefined;
    }
    const declared = Observer.supportedEntryTypes;
    return Array.isArray(declared) ? declared : undefined;
}

/**
 * Whether the engine DECLARES `longtask` in `PerformanceObserver.supportedEntryTypes`.
 *
 * This is the half of the spike a page can answer by itself, and it is the difference between "this
 * engine publishes no long task" and "this engine accepted the observer and will never call it": the
 * first is a real answer about the boot, the second would be a table of "none" for a window full of
 * work. An engine that publishes no such list is given the benefit of the doubt and asked - a refusal
 * there throws, and the caller falls back to the frame chain. The entry type T-59 adds gets no such
 * benefit: it is asked for only when the list names it, because a road armed on a guess answers "none"
 * for a window full of frames and nothing in the table would say the guess was made.
 */
function declaresLongTask(supported) {
    if (supported === undefined) {
        return true;
    }
    return supported.includes(LONG_TASK_ENTRY_TYPE);
}

/**
 * The file one script entry ran in, as one token-safe basename: `-` when the engine names no file.
 *
 * The basename and not the whole URL: the `page=` field already carries the origin, and the question
 * this field answers is "which chunk was executing", not where the page was served from. A URL the
 * engine reported without a path separator is written as it came.
 */
function scriptFileOf(script) {
    const url = script && typeof script.sourceURL === 'string' ? script.sourceURL : '';
    if (url === '') {
        return '-';
    }
    const slash = Math.max(url.lastIndexOf('/'), url.lastIndexOf('\\'));
    const file = slash >= 0 ? url.substring(slash + 1) : url;
    return file === '' ? '-' : tokenText(file);
}

/**
 * The attribution one long task carries, as one `name=` value: `absent` when it names nothing, otherwise
 * the attribution's own name, with its container type appended when the task ran inside one.
 *
 * The value stays short and token-safe because the API has little to say here: `TaskAttributionTiming`
 * names the SCRIPT only for a cross-origin attribution, and a task of the top window reports its name as
 * `unknown` with the container type `window`. So this field carries exactly what the engine wrote -
 * `name=unknown` is a real reading of "the engine attributed this task to nothing" - and never a word
 * invented here, which would read as an attribution of a script.
 */
function attributionText(attribution) {
    const list = Array.isArray(attribution) ? attribution : [];
    const names: string[] = [];
    for (const item of list) {
        if (!item || typeof item !== 'object') {
            continue;
        }
        const name = typeof item.name === 'string' ? tokenText(item.name) : '';
        const container = typeof item.containerType === 'string' ? tokenText(item.containerType) : '';
        const inside = container !== '' && container !== 'window';
        const text = inside ? (name === '' ? container : name + '@' + container) : name;
        if (text !== '' && !names.includes(text)) {
            names.push(text);
        }
    }
    return names.length === 0 ? 'absent' : names.join(',');
}

/**
 * Fills the three phases the browser measures itself, at the moment the host asks for the answer.
 *
 * They are read here rather than listened for because none of them has an event to listen to, and a
 * poll would be exactly the waiting this task forbids: the entries are already in the browser's
 * timeline, so reading them costs nothing and adds nothing to the boot.
 */
function readTiming(win, recorder) {
    const perf = win.performance;
    if (!perf || typeof perf.getEntriesByType !== 'function') {
        return;
    }
    const paint = perf.getEntriesByType('paint') || [];
    for (const entry of paint) {
        if (entry.name === 'first-paint' || entry.name === 'first-contentful-paint') {
            recorder.mark(entry.name, entry.startTime);
        }
    }
    const navigation = (perf.getEntriesByType('navigation') || [])[0];
    if (navigation && Number.isFinite(navigation.loadEventEnd) && navigation.loadEventEnd > 0) {
        recorder.mark('load-end', navigation.loadEventEnd);
    }
}

/**
 * Fills the marks that are read out of the browser's timeline, at the moment the host asks (T-56).
 *
 * Called from `report()` for the reason `readTiming` is: the entries are already recorded by the time
 * the boot is over, so reading them costs nothing and adds nothing to the boot. A `report()` that
 * happens again answers the same numbers - `markMoment` keeps the first, and the rule below cannot be
 * moved by a later fetch.
 */
function readMarks(win, recorder) {
    for (const entry of MARK_TABLE) {
        // The table declares where each moment comes from; this function is the reader for the one
        // source the browser publishes. A mark of another source is read by whatever installs it.
        if (entry.source !== 'resource-timing') {
            continue;
        }
        const found = appChunksFetched(win);
        if (Number.isFinite(found.ms)) {
            recorder.markMoment(entry.name, found.ms);
        } else {
            recorder.markMissing(entry.name, found.reason);
        }
    }
}

/**
 * When the entry module's own batch of chunks had finished arriving, on the page clock (T-56).
 *
 * What is measured, in the order the code decides it:
 *
 *   1. the app's own module chunks - a resource whose path is `/src/<file>.js`. That is where the
 *      bundle puts every ES module (`index.html` loads `/src/main-<hash>.js`), and the page's own
 *      origin is the only thing served from it;
 *   2. the ENTRY module among them - `src/<basename>-<hash>.js` for one of `ENTRY_MODULE_BASENAMES`,
 *      i.e. the chunk `importEntry()` resolves to. No hash is named anywhere: the build picks it;
 *   3. that module's BATCH - every app chunk whose request was already in flight when the entry
 *      module's own answer ended. Its group is requested together with it (measured spread across the
 *      group on a real cold start: under 6 ms), so "in flight when the entry arrived" is the batch,
 *      and the layout chunks requested afterwards - which is the evaluation half - are not in it;
 *   4. the moment - the largest `responseEnd` of that batch. It is `responseEnd` and not `duration`:
 *      the number wanted is a moment on the page clock, not an elapsed time.
 *
 * Why that moment can stand for the end of "fetch + compile": no module of the group can evaluate
 * before the last of them has arrived, so the entry module's evaluation - and with it the interface -
 * begins after this instant. What it cannot separate is how much parsing and compilation happened
 * inside that window; the browser publishes no per-module compile timing, so that cost stays with the
 * half that follows and the report says so instead of splitting it.
 *
 * The read is stable by construction: a chunk requested after the entry module answered is excluded by
 * the rule itself, so asking again later cannot move the number.
 */
function appChunksFetched(win) {
    const perf = win && win.performance;
    if (!perf || typeof perf.getEntriesByType !== 'function') {
        return { ms: NaN, reason: 'no-performance' };
    }
    const entries = perf.getEntriesByType('resource');
    if (!entries || typeof entries.length !== 'number' || entries.length === 0) {
        return { ms: NaN, reason: 'no-resource-entries' };
    }
    const chunks: { start: number; end: number }[] = [];
    let entryChunk: { start: number; end: number } | null = null;
    for (const entry of entries) {
        if (!entry || typeof entry.name !== 'string' || !isAppChunk(entry.name)) {
            continue;
        }
        const start = Number(entry.startTime);
        // A `responseEnd` of 0 is what a request that never answered looks like; it is not a moment,
        // and treating it as one would put the batch's end at the navigation start.
        const end = Number(entry.responseEnd);
        if (!Number.isFinite(start) || !Number.isFinite(end) || end <= 0) {
            continue;
        }
        const chunk = { start: start, end: end };
        chunks.push(chunk);
        // The earliest-starting entry module is the one `importEntry()` asked for; a second one could
        // only be a later import of another entry point, which is not this burst.
        if (entryChunk === null && isEntryModule(entry.name)) {
            entryChunk = chunk;
        }
    }
    if (chunks.length === 0) {
        return { ms: NaN, reason: 'no-resource-entries' };
    }
    if (entryChunk === null) {
        return { ms: NaN, reason: 'no-entry-chunk' };
    }
    let last = NaN;
    for (const chunk of chunks) {
        if (chunk.start > entryChunk.end) {
            continue;
        }
        if (!(chunk.end <= last)) {
            last = chunk.end;
        }
    }
    return Number.isFinite(last) && last > 0 ? { ms: last, reason: '' } : { ms: NaN, reason: 'no-entry-chunk' };
}

/** Whether one resource is one of the app's own module chunks: a `.js` file under the page's `/src/`. */
function isAppChunk(url) {
    const text = String(url);
    const at = text.indexOf('/src/');
    if (at < 0) {
        return false;
    }
    const path = text.substring(at + '/src/'.length);
    return path.length > 0 && path.indexOf('/') < 0 && path.endsWith('.js');
}

/** Whether one app chunk is the entry module: `src/<basename>-<hash>.js` for a declared basename. */
function isEntryModule(url) {
    const text = String(url);
    const at = text.indexOf('/src/');
    if (at < 0) {
        return false;
    }
    const file = text.substring(at + '/src/'.length);
    if (!file.endsWith('.js')) {
        return false;
    }
    const stem = file.substring(0, file.length - '.js'.length);
    for (const basename of ENTRY_MODULE_BASENAMES) {
        // The dash is what separates the module name from the build's hash: it keeps `mobile` from
        // matching `mobile_layout-<hash>`, which is a chunk the interface pulls in much later.
        if (stem.startsWith(basename + '-')) {
            return true;
        }
    }
    return false;
}

/** Whether one added node is a tree row, or holds one: the row may arrive inside a container. */
function addedTreeRow(addedNodes) {
    if (!addedNodes) {
        return false;
    }
    for (const node of addedNodes) {
        if (!node || typeof node !== 'object') {
            continue;
        }
        if (typeof node.matches === 'function' && node.matches(TREE_ROW_SELECTOR)) {
            return true;
        }
        if (typeof node.querySelector === 'function' && node.querySelector(TREE_ROW_SELECTOR) !== null) {
            return true;
        }
    }
    return false;
}

/** Whether upstream has already called `hideSplash()` on this element. */
function splashHidden(splash) {
    return !!(splash.classList && typeof splash.classList.contains === 'function'
        && splash.classList.contains(SPLASH_HIDDEN_CLASS));
}

/**
 * The splash status text ONE `MutationRecord` carries, or `undefined` when it carries none.
 *
 * One record, one reading: the observer's callback hands over a whole batch, and the two writer shapes
 * put the text in two different places (T-55 of job `resume-chunks`):
 *
 *   - `characterData` - a text node's own data was changed, and the new text is `record.target.data`.
 *     It is read from the RECORD, never from the live element: by the time the callback runs that node
 *     may already have been replaced, and the record still points at the value it was written with.
 *   - `childList` - children were swapped, which is what `statusEl.textContent = status` in
 *     `apps/client/src/services/splash.ts` does: the new text is a text node in `addedNodes`.
 *
 * A `childList` record whose added nodes hold no text at all falls back to the record's own target,
 * read once, in that record's turn: that keeps a writer which replaced the text with markup (or a page
 * object whose text lives only on the element) readable, and it is the last resort rather than the
 * first reading - a batch whose records do carry their text nodes never reaches it.
 *
 * The boundary this does NOT fix: `now()` is read inside the callback, so every record of one batch
 * gets almost the same moment. The two real writes are microseconds apart and the page clock is not
 * asked again between them. What T-55 fixed is the second write evicting the first; a per-write moment
 * would need a timestamp on the write itself, which no page-side API offers here.
 */
function statusTextOfRecord(record) {
    if (!record || typeof record !== 'object') {
        return undefined;
    }
    if (record.type === 'characterData') {
        const target = record.target;
        return target && typeof target.data === 'string' ? target.data : undefined;
    }
    if (record.type !== 'childList') {
        return undefined;
    }
    const added = record.addedNodes;
    if (added && typeof added.length === 'number') {
        for (let index = 0; index < added.length; index++) {
            const node = added[index];
            if (node && typeof node.data === 'string') {
                return node.data;
            }
        }
    }
    // The record's own target, read once. Written as a local so the read cannot be mistaken for the
    // assignment the read-only scans of `qa/T-54` refuse by substring: no `.textContent =` here.
    const target = record.target;
    const text = target ? target.textContent : undefined;
    return typeof text === 'string' ? text : undefined;
}

/**
 * The segment one splash status text announces, or `undefined` for a text the table does not carry.
 *
 * The lookup goes through `SEGMENT_TABLE`, so the map has exactly one spelling: a text this file does
 * not recognise marks nothing, which is the honest answer for upstream's error message.
 */
function segmentOfStatus(text) {
    const value = String(text === undefined || text === null ? '' : text);
    for (const entry of SEGMENT_TABLE) {
        if (entry.status === value) {
            return entry;
        }
    }
    return undefined;
}

/** The URL one `localFetch` call carries: a `Request`'s absolute `url`, or the string itself. */
function urlOf(request) {
    if (typeof request === 'string') {
        return request;
    }
    if (request && typeof request.url === 'string') {
        return request.url;
    }
    return '';
}

/**
 * One request URL reduced to `path?search`, so a `[MEASURE-FETCH]` line names the endpoint without
 * carrying an origin (the `page=` field already carries the page) and without any whitespace.
 */
function pathOf(url) {
    const text = String(url === undefined || url === null ? '' : url);
    const withoutOrigin = text.replace(/^[a-zA-Z][a-zA-Z0-9+.\-]*:\/\/[^/?#]*/, '');
    const withoutDot = withoutOrigin.replace(/^\.\//, '/');
    return withoutDot.charAt(0) === '/' ? withoutDot : '/' + withoutDot;
}

/** Whether one request path is the client's `/bootstrap`: that answer is the `db-open` phase. */
function isBootstrapPath(path) {
    const text = String(path === undefined || path === null ? '' : path);
    return text === BOOTSTRAP_PATH || text.startsWith(BOOTSTRAP_PATH + '?') ||
        text.startsWith(BOOTSTRAP_PATH + '#');
}

/** A moment on a `k=v` line, or `none` where there is none - never a zero standing in for silence. */
function momentText(value) {
    return Number.isFinite(value) ? msText(value) : 'none';
}

/** The status an answer carries, or `none`. */
function statusText(value) {
    return Number.isFinite(value) ? String(value) : 'none';
}

/** The page clock: `performance.now()`, whose origin is the navigation start (code map `G-02`). */
function defaultNow(win?: any) {
    const perf = win && win.performance ? win.performance : (typeof performance === 'undefined' ? undefined : performance);
    if (perf && typeof perf.now === 'function') {
        return perf.now();
    }
    return NaN;
}

function pageWindow() {
    return typeof window === 'undefined' ? undefined : window;
}

/** The answer when there is no page to record: the host logs nothing rather than a made-up table. */
function idleInstall() {
    return {
        mounted: false,
        recorder: null,
        report() {
            return '';
        },
        destroy() {
        }
    };
}

// The start-up call, guarded by `typeof` so importing this module under Node - which is how the unit
// case loads it - runs nothing and touches no DOM.
if (typeof window !== 'undefined' && typeof document !== 'undefined') {
    install();
}
