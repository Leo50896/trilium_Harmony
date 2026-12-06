/**
 * Sync destination, load order 72 (task T-51 moved this here from `70-sync-status.js`).
 *
 * This file is the HALF of the old `70-sync-status.js` that was never UI, kept alive because three
 * tasks depend on it and only one of them is about showing anything:
 *
 *  - **T-25** - the native transport may only send to an allowlist, and the allowlist cannot be the
 *    page's request, because the request is what an attacker writes. Something has to seed the
 *    allowlist on the first run, and the user's choice exists in exactly one place: the
 *    `syncServerHost` option. The page is the only side that can read that option, so it reads it
 *    and parks the ORIGIN on `window.__tnSyncHost`; the host (`HostRuntime.refreshSyncOrigin`) picks
 *    it up once per launch, at a moment it chose, and never inside a request. Boundary contract
 *    `docs/design/api/web-network.md` §B0.2 names this file as the creator of that global.
 *  - **T-12** - on a first run there is no database, so the option above does not exist yet, and the
 *    setup wizard's own first request (`POST /api/setup/sync-seed`) went out before the host knew
 *    that address. `watchSetupDestination` publishes whatever the visible inputs currently hold, in
 *    the capture phase, so the host has the value by the time the request is judged.
 *  - **T-49** - changing the sync server replaces the allowlist within the same session, and the
 *    replacement arrives through the same report: a page that cannot report cannot switch servers.
 *
 * What the old file also carried, and what is gone with it (T-51): the 44px status button at the end of
 * the search row, the one-line status rows on the tree and the note screen, and the panel any of them
 * opened. Those were the user's reason to ask for the removal - they wanted the search field back the
 * way it was before that UI arrived - and this file draws nothing at all: no element, no class and no
 * id of any of them is named here. The only thing kept from the state machine is what the host reads.
 *
 * What is moved here and what is deliberately not: `reportSyncDestination`, `watchSetupDestination`,
 * the two origin rules they share (`pageOriginOf`, `originFromInputs` / `originOfInputValue`), and the
 * small helpers those four use. Everything that produced a glyph, a word of the status, a clock time
 * or a panel stayed behind and was deleted, because a copy of a removed surface is how a removed
 * surface comes back.
 *
 * This file is an ES module the build injects into `<head>` before the application's entry script
 * (`compatibility/README.md`), and it is also imported by unit cases under Node. Nothing at the top
 * level therefore touches `window` or `document`: the two start-up calls sit behind the `typeof`
 * guard at the bottom.
 *
 * The publish is a HINT, not an authorisation: `window.__tnSyncHost` is input to the host's rule
 * (`core/http-destination.ts`), which applies its own whole-address judgement and its own adoption
 * rules before anything reaches the allowlist. Nothing here decides who may be reached.
 */

/** Where the stored options are read from, relative to the page's API root (`glob.baseApiUrl`). */
const OPTIONS_ENDPOINT = 'options';

/** How much of a failure message the log keeps - upstream's own limit in `services/sync.ts`. */
export const MAX_REASON_CHARS = 200;

/** How long the destination publisher waits for the application to report its database. */
const STARTUP_TIMEOUT_MS = 20000;

/** How often it asks while waiting. */
const STARTUP_POLL_MS = 200;

/**
 * The same rule as the host's `safeLogText` (`entry/src/main/ets/core/serve-plan.ts`), written again
 * here because a WebView cannot import an ArkTS module: control characters become `?` and the text is
 * cut at `max` characters.
 *
 * Why the strip matters at all (T-25, review item 3): the text this file logs is the server's own
 * words, or a transport error carrying them. In `console.info` a `\n` ends the line, so everything
 * after it would look like a line this file never wrote.
 */
export function safePageText(text, max) {
    const raw = typeof text === 'string' ? text : (text === null || text === undefined ? '' : String(text));
    let out = '';
    const limit = raw.length < max ? raw.length : max;
    for (let index = 0; index < limit; index++) {
        const code = raw.charCodeAt(index);
        out += code < 0x20 || code === 0x7f ? '?' : raw.charAt(index);
    }
    return out;
}

function messageOf(error) {
    if (error instanceof Error) {
        return error.message;
    }
    return typeof error === 'string' ? error : String(error);
}

function pageWindow() {
    return typeof window === 'undefined' ? undefined : window;
}

/**
 * Runs `run` once the application has a database to hold an option.
 *
 * This module is evaluated from `<head>`, before the application's own entry script has booted, so
 * `window.glob` either does not exist yet or still says `dbInitialized: false`. Asking the options
 * endpoint before that answers 404 (or nothing at all), which is why the first version of this
 * publisher said nothing on the device and the host had no destination to allow (measured: the
 * transport refused `https://…/api/setup/status` with `allowed=1`).
 */
function whenAppReady(win, run) {
    const deadline = Date.now() + STARTUP_TIMEOUT_MS;

    const tick = () => {
        const glob = win.glob;
        if (glob && glob.dbInitialized === true) {
            run();
            return;
        }
        if (Date.now() >= deadline) {
            console.info('[sync-status] the application did not boot - no sync destination published');
            return;
        }
        setTimeout(tick, STARTUP_POLL_MS);
    };

    tick();
}

function pageOrigin(win) {
    try {
        const here = win.location;
        return here && typeof here.origin === 'string' && here.origin.length > 0 ? here.origin : 'none';
    } catch (error) {
        return 'none';
    }
}

/**
 * Publishes the configured sync server on `window.__tnSyncHost`, where the host reads it (task T-25).
 *
 * Why this exists at all: the native transport may only send to the host's own allowlist, and that
 * allowlist cannot be the page's request (the request is what an attacker writes). Something has to
 * seed it on the first run, and the user's choice exists in exactly one place - the `syncServerHost`
 * option. The page is the only side that can read that option, so it reads it and says so; the host
 * takes the answer once per launch, at a moment it chose, and never inside a request.
 *
 * What is published is an ORIGIN, not the raw option: the option may carry credentials
 * (`stripSyncCredentials` exists upstream for the same reason), and a destination is scheme, host and
 * port. `pageOriginOf` applies the host's rule (`core/http-destination.ts`, written again here because
 * the page cannot import it) - and anything that is not `http(s)://host[:port]` publishes nothing,
 * which leaves the host's list exactly as it was.
 *
 * Never throws and never rejects: it runs during start-up, and a missing option, a 404 while the
 * database is still being created, or a page that refuses `fetch` all mean "nothing to say yet".
 */
export async function reportSyncDestination(deps: any = {}) {
    const win = 'window' in deps ? deps.window : pageWindow();
    const doc = win && (deps.document ?? win.document);
    if (!win || !doc) {
        return { reported: false, origin: '' };
    }
    const log = deps.log ?? console;
    const api = deps.api ?? destinationApi(win, doc);
    if (!api) {
        return { reported: false, origin: '' };
    }
    try {
        const options = await api.read();
        const value = options && typeof options.effectiveSyncServerHost === 'string'
            ? options.effectiveSyncServerHost
            : '';
        const origin = pageOriginOf(value);
        if (origin === '') {
            win.__tnSyncHost = '';
            return { reported: false, origin: '' };
        }
        win.__tnSyncHost = origin;
        log.info('[sync-status] sync destination published ' + origin);
        return { reported: true, origin: origin };
    } catch (error) {
        log.info('[sync-status] could not read the sync destination: ' + safePageText(messageOf(error), MAX_REASON_CHARS));
        return { reported: false, origin: '' };
    }
}

/**
 * Publishes the address the user is typing in the SETUP WIZARD, before the wizard posts it
 * (task T-12's patch for the first-run ordering bug).
 *
 * `reportSyncDestination` above reads the `syncServerHost` OPTION - which does not exist yet on a first
 * run, because there is no database. So the wizard's own first request (`POST /api/setup/sync-seed`,
 * to the address the user just typed) reached the host before the host had any way to know that
 * address, and channel B refused it with `E_HOST_NOT_ALLOWED`.
 *
 * This listens in the CAPTURE phase - it runs before the app's own handlers - and republishes whatever
 * the visible inputs currently hold, so the host has the value by the time the request is judged. What
 * it publishes is still only a HINT: the host applies its own whole-address rule and its own adoption
 * rules before anything is allowed. A field that is not a server address publishes nothing, a password
 * field is never read, and a value that is not `http(s)://host[:port]` is published as `''`.
 *
 * Never throws: it runs on every keystroke on the page.
 */
export function watchSetupDestination(deps: any = {}) {
    const win = 'window' in deps ? deps.window : pageWindow();
    const doc = win && (deps.document ?? win.document);
    if (!win || !doc || typeof doc.addEventListener !== 'function') {
        return false;
    }
    if (win.__tnSetupWatchInstalled === true) {
        return true;
    }
    const log = deps.log ?? console;
    const publish = () => {
        try {
            const origin = originFromInputs(doc);
            if (origin === '') {
                return;
            }
            win.__tnSyncHost = origin;
            log.info('[sync-status] setup destination published ' + origin);
        } catch (error) {
            // A page that refuses to be read is not a reason to break the wizard.
        }
    };
    const onKeyDown = (event) => {
        if (event && (event.key === 'Enter' || event.keyCode === 13)) {
            publish();
        }
    };
    doc.addEventListener('input', publish, true);
    doc.addEventListener('change', publish, true);
    doc.addEventListener('click', publish, true);
    doc.addEventListener('keydown', onKeyDown, true);
    win.__tnSetupWatchInstalled = true;
    return true;
}

/**
 * The sync destination among the page's inputs, as an origin, or `''`.
 *
 * A bare `host[:port]` is accepted the way the app's own option accepts it (the engine assumes
 * `https:` when no scheme is given) - but only when it LOOKS like a host: a dotted name, `localhost`,
 * an IPv6 literal or an address. A search box holding `hello` is not a destination, and publishing one
 * would hand the host a value it must then judge. A password or hidden field is never looked at: the
 * option beside it is where the server lives, not the credential.
 */
export function originFromInputs(doc) {
    if (!doc || typeof doc.querySelectorAll !== 'function') {
        return '';
    }
    const inputs = doc.querySelectorAll('input');
    const list = inputs && typeof inputs.length === 'number' ? inputs : [];
    for (let index = 0; index < list.length; index++) {
        const input = list[index];
        if (!input || typeof input.value !== 'string') {
            continue;
        }
        const type = typeof input.type === 'string' ? input.type.toLowerCase() : '';
        if (type === 'password' || type === 'hidden' || type === 'checkbox' || type === 'radio') {
            continue;
        }
        const origin = originOfInputValue(input.value);
        if (origin !== '') {
            return origin;
        }
    }
    return '';
}

/** One input's text as an origin: `scheme://host[:port]`, or a bare host that really looks like one. */
export function originOfInputValue(value) {
    const text = typeof value === 'string' ? value.trim() : '';
    if (text.length === 0) {
        return '';
    }
    if (/^[a-zA-Z][a-zA-Z0-9+.\-]*:\/\//.test(text)) {
        return pageOriginOf(text);
    }
    const authority = text.split(/[/?#]/)[0];
    if (!/^[a-zA-Z0-9.\-\[\]:]+$/.test(authority)) {
        return '';
    }
    const host = authority.replace(/:\d+$/, '');
    const looksLikeHost = host === 'localhost' || host.indexOf('.') >= 0 || host.charAt(0) === '[';
    return looksLikeHost ? pageOriginOf('https://' + text) : '';
}

/** `GET /api/options`, on this page's own origin and nowhere else. */
function destinationApi(win, doc) {
    const glob = win && win.glob;
    if (!glob || !doc) {
        return undefined;
    }

    return {
        async read() {
            const url = new URL(glob.baseApiUrl + OPTIONS_ENDPOINT, doc.baseURI);
            if (!isThisPageOrigin(win, url)) {
                throw new Error('not reading from ' + url.origin + ': this page is ' + pageOrigin(win));
            }
            const init = { method: 'GET', headers: {} };
            const localFetch = win.standaloneApi ? win.standaloneApi.localFetch : undefined;
            const response = typeof localFetch === 'function'
                ? await localFetch(new Request(url.href, init))
                : await win.fetch(url.href, init);
            if (!response.ok) {
                throw new Error('GET ' + OPTIONS_ENDPOINT + ' answered ' + response.status);
            }
            return await response.json();
        }
    };
}

/**
 * The origin of a configured server address, or `''`.
 *
 * The same rule the host applies: `http(s)` only, the user name dropped (the host is what follows the
 * last `@`), lower case, and a default port spelled the same with and without it. `startsWith` is
 * never used - `http://127.0.0.1:19281@evil.example` is a different host that begins with the
 * loopback address.
 */
export function pageOriginOf(value) {
    const text = typeof value === 'string' ? value.trim() : '';
    const match = /^([a-zA-Z][a-zA-Z0-9+.\-]*):\/\/([^/?#]*)/.exec(text);
    if (!match) {
        return '';
    }
    const scheme = match[1].toLowerCase();
    if (scheme !== 'http' && scheme !== 'https') {
        return '';
    }
    let authority = match[2];
    const at = authority.lastIndexOf('@');
    if (at >= 0) {
        authority = authority.slice(at + 1);
    }
    authority = authority.toLowerCase();
    if (!/^[a-z0-9.\-:\[\]]+$/.test(authority)) {
        return '';
    }
    if (scheme === 'http' && authority.length > 3 && authority.endsWith(':80')) {
        authority = authority.slice(0, -3);
    }
    if (scheme === 'https' && authority.length > 4 && authority.endsWith(':443')) {
        authority = authority.slice(0, -4);
    }
    return authority === '' ? '' : scheme + '://' + authority;
}

function isThisPageOrigin(win, url) {
    const own = pageOrigin(win);
    return own !== 'none' && url.origin === own;
}

// The two start-up calls. Guarded by `typeof` so importing this module under Node - which is how the
// unit cases load it - runs nothing and touches no DOM.
if (typeof window !== 'undefined' && typeof document !== 'undefined') {
    // T-25: the native transport's allowlist has to be seeded with the server this app belongs to, and
    // the `syncServerHost` option is the only place that answers it. Published here, once per document,
    // and read by the host once per launch.
    whenAppReady(window, () => {
        void reportSyncDestination();
    });
    // T-12: and watch the setup wizard's own field, so the address is published before the wizard's
    // first request goes out.
    // Its own marker: this observes the setup wizard's field on evaluation, and the overlay copy is in
    // the same document during the migration. After the overlay is deleted it guards one evaluation.
    if (!window.__triliumHarmonySyncDestination) {
        window.__triliumHarmonySyncDestination = true;
        watchSetupDestination();
    }
}
