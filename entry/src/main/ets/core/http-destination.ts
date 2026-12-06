/**
 * Where the native HTTP transport is allowed to send a request (task T-25).
 *
 * Boundary contract: `docs/design/api/web-network.md`, channel B, rules 6-8 (cited by rule, never by
 * document version). The transport used to accept every `http(s)` address whose authority was not
 * empty (`http-shape.ts`'s `isHttpUrl`), which is the hole the M3 security review named: a note's
 * script runs in the page's own global scope, so it could point the app at `127.0.0.1:19281`, at a
 * machine on the local network, or at a host it owns - and the sync engine would carry the session
 * cookie, `trilium-cred` and `trilium-totp` there on the very next run.
 *
 * The decision below is deliberately a pure function of two strings, so the answer does not depend
 * on the page, on the network or on the order requests happen to arrive in:
 *
 * - `allowedOrigins` is the host's OWN list (scheme + host + port), never anything the page put in
 *   the request. `host/NativeHttp.ets` asks for it from `host/HostRuntime.ets`, which keeps it in
 *   the application's private preferences - not in the page's database, which the page can write.
 * - An address is allowed when its ORIGIN is exactly one of those origins. Origin comparison is
 *   done on parsed parts, never with `startsWith`: `http://127.0.0.1:19281` is a prefix of
 *   `http://127.0.0.1:19281@evil.example/`, which is a different host entirely (the `@` makes
 *   everything before it a user name). `originOf` drops the user name, so that address parses to
 *   `http://evil.example` and is refused.
 * - A redirect hop is held to a slightly looser rule than the first request: the same HOST, any
 *   scheme and port (`isAllowedRedirect`). Following a server's own `http` -> `https` upgrade, or a
 *   hop to another port on the same machine, is the operator's business; leaving the host is not.
 *
 * Nothing here knows about `@ohos.*`, so the file loads under plain Node - which is how a unit case
 * reaches it. No `enum`, no `namespace`, no default export: the same rules the rest of `core/`
 * follows. It is a separate file from `http-shape.ts` on purpose: that module's export list is
 * pinned to exactly four names by the T-08 interface ADR, and a fifth name there would be a new
 * interface decided on one side of a paired task.
 */

/**
 * The name a request gets when its destination is not on the host's list. It joins the six names
 * `http-shape.ts`'s `toContractError` documents, and `web-network.md` B3 carries the same seven.
 */
export const E_HOST_NOT_ALLOWED: string = 'E_HOST_NOT_ALLOWED';

/** The scheme-and-authority part of a URL, taken apart once. */
interface UrlParts {
    scheme: string;
    authority: string;
}

/** Scheme, two slashes, and nothing else is accepted: `file:`, `javascript:` and `data:` are refused. */
const SCHEME_PATTERN: RegExp = /^([a-zA-Z][a-zA-Z0-9+.\-]*):\/\//;

/**
 * What an authority may contain after the user name is removed and the letters are lowercased:
 * letters, digits, dots, dashes, the port colon and the brackets of an IPv6 literal. Anything else
 * (a space, a quote, a backslash, a `<`) is not an address this app will send credentials to.
 */
const AUTHORITY_PATTERN: RegExp = /^[a-z0-9.\-:\[\]]+$/;

/**
 * The origin of `url` - `scheme://host[:port]`, lowercased, user name removed, default port dropped
 * - or `''` when the address is not one this app can reason about (another scheme, no authority,
 * an authority carrying characters no host name has, a URL with no scheme at all).
 *
 * `''` is the answer that makes every comparison fail, so "this address could not be understood"
 * and "this address is not on the list" reach the caller as the same refusal. That is on purpose:
 * the transport must never fall back to sending when it could not decide.
 */
export function originOf(url: string): string {
    const parts: UrlParts = splitUrl(url);
    if (parts.scheme === '' || parts.authority === '') {
        return '';
    }
    const authority: string = normalizeAuthority(parts.authority, parts.scheme);
    if (authority === '') {
        return '';
    }
    return parts.scheme + '://' + authority;
}

/**
 * The host of `url` without its port - `example.com`, `127.0.0.1`, `[::1]` - or `''` for an
 * address this app cannot reason about. Used for a redirect hop, where a change of scheme or port
 * on the same machine is still the operator's own server.
 */
export function hostOf(url: string): string {
    const parts: UrlParts = splitUrl(url);
    if (parts.scheme === '' || parts.authority === '') {
        return '';
    }
    const authority: string = normalizeAuthority(parts.authority, parts.scheme);
    if (authority === '') {
        return '';
    }
    return hostNameOf(authority);
}

/**
 * Whether the host may send a REQUEST (not a redirect hop) to `url`.
 *
 * The answer is yes for exactly one case: `originOf(url)` equals `originOf(entry)` for one of the
 * entries. An empty list allows nothing - the safe answer for a host that has not been told which
 * server it belongs to yet.
 */
export function isAllowedDestination(url: string, allowedOrigins: string[]): boolean {
    const target: string = originOf(url);
    if (target === '') {
        return false;
    }
    const list: string[] = allowedOrigins === null || allowedOrigins === undefined ? [] : allowedOrigins;
    for (let index: number = 0; index < list.length; index++) {
        if (originOf(list[index]) === target) {
            return true;
        }
    }
    return false;
}

/**
 * Whether a REDIRECT hop to `url` may be followed.
 *
 * Looser than `isAllowedDestination` in one respect and only one: the scheme and the port may
 * differ, the host may not. `http://192.168.1.10:8080/api` and `https://192.168.1.10/api` are the
 * same machine and the same operator, so a server's own upgrade is followed; `evil.example` is
 * refused even when the redirect came from the allowed server itself - which is the whole point,
 * because the platform follows up to thirty hops by itself and comparing the first URL only would
 * leave the door open behind a `302`.
 */
export function isAllowedRedirect(url: string, allowedOrigins: string[]): boolean {
    const target: string = hostOf(url);
    if (target === '') {
        return false;
    }
    const list: string[] = allowedOrigins === null || allowedOrigins === undefined ? [] : allowedOrigins;
    for (let index: number = 0; index < list.length; index++) {
        if (hostOf(list[index]) === target) {
            return true;
        }
    }
    return false;
}

/** Scheme and raw authority, or two empty strings when the text is not `http://` / `https://`. */
function splitUrl(url: string): UrlParts {
    const text: string = typeof url === 'string' ? url.trim() : '';
    const match: RegExpExecArray | null = SCHEME_PATTERN.exec(text);
    if (match === null) {
        return { scheme: '', authority: '' };
    }
    const scheme: string = match[1].toLowerCase();
    if (scheme !== 'http' && scheme !== 'https') {
        return { scheme: '', authority: '' };
    }
    const rest: string = text.substring(match[0].length);
    const stop: number = firstOf(rest, ['/', '?', '#']);
    const authority: string = stop < 0 ? rest : rest.substring(0, stop);
    return { scheme: scheme, authority: authority };
}

/**
 * The authority as an origin keeps it: user name gone, letters lowercased, default port dropped,
 * `''` when what is left is not a host name at all.
 *
 * Everything before the LAST `@` is a user name (`user:password@host`), and it is dropped rather
 * than rejected: the option `syncServerHost` may legitimately carry credentials upstream hands to
 * the transport, and the host they belong to is what this file compares. Dropping it is also what
 * makes `http://127.0.0.1:19281@evil.example` parse as `evil.example` instead of as the loopback
 * address that string starts with.
 */
function normalizeAuthority(authority: string, scheme: string): string {
    let hostPort: string = authority;
    const at: number = hostPort.lastIndexOf('@');
    if (at >= 0) {
        hostPort = hostPort.substring(at + 1);
    }
    hostPort = hostPort.toLowerCase();
    if (hostPort.length === 0 || !AUTHORITY_PATTERN.test(hostPort)) {
        return '';
    }
    // A default port is the same origin as no port at all, so both spellings have to compare equal.
    if (scheme === 'http' && hostPort.length > 3 && hostPort.endsWith(':80')) {
        hostPort = hostPort.substring(0, hostPort.length - 3);
    }
    if (scheme === 'https' && hostPort.length > 4 && hostPort.endsWith(':443')) {
        hostPort = hostPort.substring(0, hostPort.length - 4);
    }
    return hostPort;
}

/**
 * Whether a destination the PAGE has just reported may be adopted immediately (task T-12's first-run
 * patch; the rule itself is written down in `docs/design/api/web-network.md`).
 *
 * The case it exists for: on a first run there is no database, so the setup wizard is where the user
 * types the server address - and the wizard's very next request is `POST /api/setup/sync-seed` to that
 * address. The allowlist seeded at launch therefore cannot contain it, and the wizard was refused with
 * `E_HOST_NOT_ALLOWED` before it could do anything. So the host takes the page's report at the moment
 * of the first request, and only then.
 *
 * Why that is still a boundary and not a hole: it is allowed **only while this host holds no stored
 * sync origin** - a fresh install, before there is a database, a session or a note to steal. The
 * moment an origin is stored (read from preferences or adopted and persisted), this answers `false`
 * for everything, and channel B's `__tnSyncHost` goes back to being read-only, as T-25 built it.
 */
export function shouldAdoptReportedOrigin(storedOrigin: string, reportedOrigin: string): boolean {
    const stored: string = typeof storedOrigin === 'string' ? storedOrigin.trim() : '';
    if (stored !== '') {
        return false;
    }
    return originOf(reportedOrigin) !== '';
}

/** `host:port` -> `host`; an IPv6 literal keeps its brackets, so `[::1]:8080` gives `[::1]`. */function hostNameOf(authority: string): string {
    if (authority.startsWith('[')) {
        const close: number = authority.indexOf(']');
        return close < 0 ? authority : authority.substring(0, close + 1);
    }
    const colon: number = authority.indexOf(':');
    return colon < 0 ? authority : authority.substring(0, colon);
}

function firstOf(text: string, stops: string[]): number {
    let found: number = -1;
    for (const stop of stops) {
        const at: number = text.indexOf(stop);
        if (at >= 0 && (found < 0 || at < found)) {
            found = at;
        }
    }
    return found;
}
