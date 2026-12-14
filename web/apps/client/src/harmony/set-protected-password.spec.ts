/**
 * The unit cases of `harmony/set-protected-password.ts` (task T-01 of job `in-app-password`).
 *
 * What they pin, one sentence each:
 *
 *   1. the dialog the button opens carries a title, two password fields, a submit and a cancel;
 *   2. cancel closes it and sends nothing;
 *   3. a mismatch and a password under six characters are refused LOCALLY - no request leaves;
 *   4. the success path calls `password/change`, then reloads `/api/options`, then `login/protected`,
 *      then `notes/<id>/protect/1?subtree=<0|1>`, and only then closes (the "protected" sentence is the
 *      app's own task toast, not this module's);
 *   5. a failure at any of those steps keeps the dialog open, shows the error, and claims no success;
 *   6. the password reaches no console, no log and no local storage, and the fields are cleared once
 *      the submission is over;
 *   7. the note a tap names is trusted only when it looks like a note id, and the note on screen is what
 *      is protected when it does not.
 *
 * The dialog is driven through the DOM rather than through an injected set of stubs, because what the
 * task has to prove is the wiring a tap goes through: the button's event, the form, and the endpoints
 * the module really names. Only the servers and the three services around them are stood in for, by
 * `vi.spyOn`, so `POST password/change` (the URL and its body) is visible in the assertions.
 *
 * The event is a DOM `CustomEvent` on `window`, which is what the module listens for and what
 * `password_not_set.tsx` raises through `askForProtectedPassword`. So `install()` here is the listener
 * on the real `window`, and a fake bus would prove nothing about that path. `appContext` is the real
 * singleton too, because that is where the open note id is read from (through `window.glob.appContext`,
 * exactly as the page does it).
 */
import { afterEach, beforeEach, expect, it, vi } from "vitest";

// i18next is never `.init()`ed in this environment (the same reason `services/protected_session.spec.ts`
// mocks it), so the real `t()` returns `undefined`. Nothing here asserts on a translated sentence any
// more - the module says nothing through `t()` itself - so this only keeps the graph importable and any
// future translation-key assertion readable as a KEY.
vi.mock("../services/i18n.js", () => ({
    t: (key: string) => key
}));

import { h, render } from "preact";

import appContext from "../components/app_context.js";
import ProtectSubtreeDialog from "../widgets/dialogs/protect_subtree.js";
import ProtectedSessionPasswordDialog from "../widgets/dialogs/protected_session_password.js";
import options from "../services/options.js";
import protectedSession from "../services/protected_session.js";
import server from "../services/server.js";
import toastService from "../services/toast.js";

import { ABOVE_MOBILE_MENU_Z_INDEX, askForProtectedPassword, install } from "./set-protected-password.js";

/** A password that passes the local rule (six characters or more, both fields equal). */
const PASSWORD = "s3cret-pass";

/** The note the fake tab context says is open, so the protect call has an id to name. */
const NOTE_ID = "note1";

/** What the open button of the password-not-set dialog does, in order. Filled by {@link recordCalls}. */
let order: string[] = [];

let dialog: { destroy(): void } | undefined;

/**
 * Stands in for the outside world and records every call in the order it arrives.
 *
 * One array for four different collaborators is deliberate: "the three interfaces are called in this
 * order" is an ordering between them, and three separate spies cannot state an order (each one only
 * knows where its own calls sit in its own list).
 */
function recordCalls() {
    order = [];
    vi.spyOn(server, "post").mockImplementation((async (url: string) => {
        order.push("POST " + url);
        // The real `password/change` route always answers `{ success }` (`routes/api/password.ts:6-11`
        // -> `services/encryption/password.ts`), and the module reads it: a double that answers `{}`
        // would test a contract the server does not have.
        return { success: true };
    }) as never);
    vi.spyOn(server, "get").mockImplementation((async (url: string) => {
        order.push("GET " + url);
        return {};
    }) as never);
    vi.spyOn(server, "put").mockImplementation((async (url: string) => {
        order.push("PUT " + url);
        return {};
    }) as never);
    vi.spyOn(options, "load").mockImplementation((() => {
        order.push("options.load");
    }) as never);
    vi.spyOn(protectedSession, "setupProtectedSession").mockImplementation((async () => {
        order.push("session");
        return true;
    }) as never);
    vi.spyOn(toastService, "showMessage").mockImplementation((() => {}) as never);
}

/**
 * Opens the dialog the way the app does: the button raises the `window` event, carrying the payload the
 * dialog was told about.
 *
 * `detail` is the note the tap was about, as `password_not_set.tsx` passes it through - absent means
 * "nothing was named", which is the single-note road's shape.
 */
async function openDialog(detail?: { noteId?: string; subtree?: boolean }) {
    askForProtectedPassword(detail);
    await vi.waitFor(() => expect(document.querySelector(".tn-set-password-form")).not.toBeNull());
}

/**
 * Lets preact render what the last event changed.
 *
 * A field's value lives in the dialog's state, and the component is re-rendered in a microtask, so a
 * case that typed and submitted in the same tick would submit the values of the PREVIOUS render (both
 * empty). One macrotask is later than every microtask preact schedules.
 */
async function settle() {
    await new Promise((resolve) => setTimeout(resolve, 0));
}

/** Types into one of the two fields the way a keyboard does: value first, then the `input` event. */
async function fill(name: string, value: string) {
    const input = document.querySelector<HTMLInputElement>(`input[name="${name}"]`);
    if (!input) {
        throw new Error(`no "${name}" field in the dialog`);
    }
    input.value = value;
    input.dispatchEvent(new Event("input", { bubbles: true }));
    await settle();
}

/** Submits the form, as a tap on the submit button does. */
async function submit() {
    const form = document.querySelector<HTMLFormElement>(".tn-set-password-form");
    if (!form) {
        throw new Error("the dialog has no form to submit");
    }
    form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    await settle();
}

/** The dialog is gone, which is what "closed" means here. */
function expectClosed() {
    expect(document.querySelector(".tn-set-password-form")).toBeNull();
}

/** The dialog is still there, which is what "not a success" means here. */
function expectStillOpen() {
    expect(document.querySelector(".tn-set-password-form")).not.toBeNull();
}

/** The words the dialog is currently showing as the reason it did not go through. */
function errorText() {
    return document.querySelector(".tn-set-password-error")?.textContent ?? "";
}

beforeEach(() => {
    vi.restoreAllMocks();
    document.body.innerHTML = "";
    // The app assigns `tabManager` during its own start-up; the case needs a note to be open.
    (appContext as any).tabManager = {
        getActiveContextNoteId: () => NOTE_ID
    };
    // `setupGlob()` (`apps/client/src/index.ts:110`) is what puts the context on `window.glob`, and that
    // is where the module reads the note id from - a static import there would run before `window.glob`
    // exists (see the module's decision 2).
    (window as any).glob = { ...(window as any).glob, appContext };
    recordCalls();
    dialog = install();
});

afterEach(() => {
    dialog?.destroy();
    dialog = undefined;
    vi.restoreAllMocks();
    document.body.innerHTML = "";
});

it("a page with no layer listening keeps its own road: the raiser answers false", async () => {
    // The desktop and server builds never run `harmony/boot.ts`, so nothing is listening there and the
    // password-not-set dialog's button must still be able to fall back to the options page it used to
    // open. `dispatchEvent` is what carries that answer back.
    dialog?.destroy();
    dialog = undefined;

    expect(askForProtectedPassword()).toBe(false);
    await vi.waitFor(expectClosed);
});

it("a page that has the layer: the raiser answers true, and the dialog opens", async () => {
    expect(askForProtectedPassword()).toBe(true);
    await vi.waitFor(() => expect(document.querySelector(".tn-set-password-form")).not.toBeNull());
});

it("DoD 3: a tap that came from the tree menu protects THAT note, with its subtree", async () => {
    // The tree menu's "protect subtree" is where the security review found the defect: the note it
    // names is the row the menu was opened on, not the one on screen (`note1` here).
    await openDialog({ noteId: "noteB", subtree: true });
    await fill("password", PASSWORD);
    await fill("repeat", PASSWORD);

    await submit();

    await vi.waitFor(expectClosed);
    expect(order).toContain("PUT notes/noteB/protect/1?subtree=1");
    expect(order.some((call) => call.includes(NOTE_ID))).toBe(false);
});

it("a note id that is not a plain id is never trusted into the URL - it falls back to the open note", async () => {
    // The id arrives on a DOM event, so its shape is checked before it is ever put in a URL
    // (security review S5). `noteB/../x?y=1` is the kind of value that would rewrite the request.
    await openDialog({ noteId: "noteB/../evil?y=1", subtree: true });
    await fill("password", PASSWORD);
    await fill("repeat", PASSWORD);

    await submit();

    await vi.waitFor(expectClosed);
    // The scope the tap asked for is kept; only the untrusted id is replaced by the open note.
    expect(order).toContain(`PUT notes/${NOTE_ID}/protect/1?subtree=1`);
    expect(order.some((call) => call.includes("evil"))).toBe(false);
});

it("DoD 3: a tap with no payload falls back to the note on screen, as a single note", async () => {
    await openDialog();
    await fill("password", PASSWORD);
    await fill("repeat", PASSWORD);

    await submit();

    await vi.waitFor(expectClosed);
    expect(order).toContain(`PUT notes/${NOTE_ID}/protect/1?subtree=0`);
});

it("DoD 4: an HTTP 200 with success:false is a failure, and the server's own message is what is shown", async () => {
    // `password/change` answers 200 with `{ success: false, message }` when a password already exists,
    // so `server.post` does NOT reject - reading only the absence of an exception would call this a
    // success and then report "the password may not have taken effect", which is the opposite of true.
    vi.mocked(server.post).mockImplementation((async (url: string) => {
        order.push("POST " + url);
        return { success: false, message: "Password is already set" };
    }) as never);
    await openDialog();
    await fill("password", PASSWORD);
    await fill("repeat", PASSWORD);

    await submit();

    await vi.waitFor(() => expect(errorText()).toContain("Password is already set"));
    expectStillOpen();
    expect(order).toEqual([ "POST password/change" ]);
    expect(protectedSession.setupProtectedSession).not.toHaveBeenCalled();
    expect(toastService.showMessage).not.toHaveBeenCalled();
});

it("DoD 2: a password of six spaces is not a password - the length rule counts what is left after trim", async () => {
    // The server's `setPassword` does no length check at all, so this dialog is the only floor there is.
    await openDialog();
    await fill("password", "      ");
    await fill("repeat", "      ");

    await submit();

    await vi.waitFor(() => expect(errorText().length).toBeGreaterThan(0));
    expect(order).toEqual([]);
    expectStillOpen();
});

it("a dialog that cannot be drawn does not eat the tap, and the next tap still works", async () => {
    dialog?.destroy();
    dialog = undefined;
    const brokenHost = { appendChild() { throw new Error("no room for a dialog"); } } as unknown as HTMLElement;
    dialog = install({ host: brokenHost });

    // Not consumed: the caller falls back to its own road instead of a dead button.
    expect(askForProtectedPassword()).toBe(false);
    await vi.waitFor(expectClosed);

    // And the page is not left permanently broken: a real host draws it.
    dialog.destroy();
    dialog = install();
    await openDialog();
    expectStillOpen();
});

it("DoD 2: two empty fields are refused locally, with the reason they are refused", async () => {
    await openDialog();

    await submit();

    await vi.waitFor(() => expect(errorText().length).toBeGreaterThan(0));
    expect(order).toEqual([]);
    expectStillOpen();
});

it("DoD 2: with no note open and no target on the tap, nothing is sent and the dialog says why", async () => {
    // The app's tab manager can answer "no note" (a settings screen, a closed tab). Protecting nothing is
    // not a success, so the form must refuse before it changes a password.
    (appContext as any).tabManager = { getActiveContextNoteId: () => null };
    await openDialog();

    await fill("password", PASSWORD);
    await fill("repeat", PASSWORD);
    await submit();

    await vi.waitFor(() => expect(errorText().length).toBeGreaterThan(0));
    expect(order).toEqual([]);
    expectStillOpen();
});

it("DoD 6: a failure reaches no window.logError either", async () => {
    // `server.ts` reports a failed request through `window.logError`; this module must not add its own
    // copy of anything, the password least of all (the server is mocked here, so nothing else may log).
    const logError = vi.fn();
    (window as any).logError = logError;
    vi.mocked(server.post).mockImplementationOnce((async () => {
        throw JSON.stringify({ message: "Password too short" });
    }) as never);
    await openDialog();
    await fill("password", PASSWORD);
    await fill("repeat", PASSWORD);

    await submit();

    await vi.waitFor(() => expect(errorText()).toBe("Password too short"));
    expect(logError).not.toHaveBeenCalled();
});

it("DoD 1: the dialog sits above the phone's note menu, which is 3000 !important", async () => {
    // `body.mobile .dropdown-menu` is `z-index: 3000 !important` (`stylesheets/menus.css:213`), and the
    // note menu stays up behind the modal: with a lower value the dialog is rendered and invisible,
    // which is exactly what the device showed (T-03).
    await openDialog();

    const root = document.querySelector<HTMLElement>(".tn-set-password");
    expect(Number(root?.style.zIndex)).toBeGreaterThan(3000);
    // One constant for both dialog layers: the explanation box takes it, ours sits one above.
    expect(ABOVE_MOBILE_MENU_Z_INDEX).toBeGreaterThan(3000);
});

/** Mounts one of the app's dialogs on its own and answers the z-index its `.modal` element got. */
function modalZIndexOf(component: any, moduleClass: string): number {
    const host = document.createElement("div");
    document.body.appendChild(host);
    render(h(component, {}), host);
    const modal = document.querySelector<HTMLElement>(`.${moduleClass}`);
    const zIndex = Number(modal?.style.zIndex);
    render(null, host);
    host.remove();
    return zIndex;
}

it("DoD 2: the protected-session password dialog's Modal clears the phone menu too", () => {
    // With a password already set, "protect note" opens THIS dialog (`protected_session.ts:40-47`), and
    // it shares the note menu's screen with the menu at `z-index: 3000 !important` (T-04).
    expect(modalZIndexOf(ProtectedSessionPasswordDialog, "protected-session-password-dialog")).toBeGreaterThan(3000);
});

it("DoD 2: the protect-subtree dialog's Modal clears the phone menu too", () => {
    // Same road for "protect subtree" from the tree menu when a password is already set (T-04).
    expect(modalZIndexOf(ProtectSubtreeDialog, "protect-subtree-dialog")).toBeGreaterThan(3000);
});

it("DoD 1: the dialog carries a title, two password fields, a submit and a cancel", async () => {
    await openDialog();

    const root = document.querySelector(".tn-set-password");
    expect(root).not.toBeNull();
    expect(root?.querySelector(".tn-set-password-title")?.textContent?.trim()).toBeTruthy();
    expect(root?.querySelectorAll('input[type="password"]').length).toBe(2);
    expect(root?.querySelector(".tn-set-password-submit")).not.toBeNull();
    expect(root?.querySelector(".tn-set-password-cancel")).not.toBeNull();
});

it("DoD 1: cancel closes the dialog and asks the server for nothing", async () => {
    await openDialog();

    document.querySelector<HTMLElement>(".tn-set-password-cancel")?.dispatchEvent(new MouseEvent("click", { bubbles: true }));

    await vi.waitFor(expectClosed);
    expect(order).toEqual([]);
});

it("DoD 2: two different passwords are refused locally - no request is sent", async () => {
    await openDialog();
    await fill("password", "abcdef1");
    await fill("repeat", "abcdef2");

    await submit();

    await vi.waitFor(() => expect(errorText()).toContain("不一致"));
    expect(order).toEqual([]);
    expectStillOpen();
});

it("DoD 2: a password under six characters is refused locally - no request is sent", async () => {
    await openDialog();
    await fill("password", "abc12");
    await fill("repeat", "abc12");

    await submit();

    await vi.waitFor(() => expect(errorText().length).toBeGreaterThan(0));
    expect(order).toEqual([]);
    expectStillOpen();
});

it("DoD 4: the success path is password/change, options, login/protected, protect, then closed and said", async () => {
    await openDialog();
    await fill("password", PASSWORD);
    await fill("repeat", PASSWORD);

    await submit();

    await vi.waitFor(expectClosed);
    expect(order).toEqual([
        "POST password/change",
        "GET options",
        "options.load",
        "session",
        `PUT notes/${NOTE_ID}/protect/1?subtree=0`
    ]);
    // No current password exists yet, so the field goes out empty and the server sets it.
    expect(server.post).toHaveBeenCalledWith("password/change", { current_password: "", new_password: PASSWORD });
    expect(protectedSession.setupProtectedSession).toHaveBeenCalledWith(PASSWORD);
    // No toast of ours: the app's own task toast says it (see the module's `protectNote`). What this
    // module has to be able to prove is that every step ran and the dialog closed.
    expect(toastService.showMessage).not.toHaveBeenCalled();
});

it("DoD 4: when password/change fails, the dialog stays, shows the error and protects nothing", async () => {
    // A rejected `server.post` rejects with the response BODY, and every route's error body is a JSON
    // envelope (`browser_router.ts:350-361`). A `new Error(...)` here would prove a path that never
    // happens in the browser and would let raw JSON through to the dialog (code review B2).
    vi.mocked(server.post).mockImplementationOnce((async () => {
        throw JSON.stringify({ message: "Password too short" });
    }) as never);
    await openDialog();
    await fill("password", PASSWORD);
    await fill("repeat", PASSWORD);

    await submit();

    await vi.waitFor(() => expect(errorText()).toBe("Password too short"));
    expect(errorText()).not.toContain("{");
    expectStillOpen();
    expect(order).toEqual([]);
    expect(toastService.showMessage).not.toHaveBeenCalled();
});

it("DoD 4: the session failing after the password was set says exactly that", async () => {
    vi.mocked(protectedSession.setupProtectedSession).mockImplementation((async () => {
        order.push("session");
        return false;
    }) as never);
    await openDialog();
    await fill("password", PASSWORD);
    await fill("repeat", PASSWORD);

    await submit();

    // The password DID change at this point, so the sentence may not suggest otherwise.
    await vi.waitFor(() => expect(errorText()).toContain("密码已设置，但"));
    expectStillOpen();
    expect(order).toEqual([
        "POST password/change",
        "GET options",
        "options.load",
        "session"
    ]);
    expect(toastService.showMessage).not.toHaveBeenCalled();
});

it("DoD 4: when protecting the note fails, the dialog stays and no success is claimed", async () => {
    vi.mocked(server.put).mockImplementationOnce((async () => {
        throw JSON.stringify({ message: "Note cannot be protected" });
    }) as never);
    await openDialog();
    await fill("password", PASSWORD);
    await fill("repeat", PASSWORD);

    await submit();

    await vi.waitFor(() => expect(errorText()).toBe("Note cannot be protected"));
    expect(errorText()).not.toContain("{");
    expectStillOpen();
    expect(toastService.showMessage).not.toHaveBeenCalled();
});

it("DoD 6: the password reaches no console, no log and no storage, and the fields are cleared", async () => {
    const loggers = [ "log", "info", "warn", "error", "debug" ].map((name) =>
        vi.spyOn(console, name as "log").mockImplementation(() => {}));
    const write = vi.spyOn(window.localStorage, "setItem");

    await openDialog();
    await fill("password", PASSWORD);
    await fill("repeat", PASSWORD);
    await submit();
    await vi.waitFor(expectClosed);

    for (const logger of loggers) {
        for (const args of logger.mock.calls) {
            expect(args.map((arg) => String(arg)).join(" | ")).not.toContain(PASSWORD);
        }
    }
    expect(write).not.toHaveBeenCalled();
    for (let index = 0; index < window.localStorage.length; index++) {
        const key = window.localStorage.key(index) ?? "";
        expect(key + "=" + (window.localStorage.getItem(key) ?? "")).not.toContain(PASSWORD);
    }
});

it("DoD 6: after a failed submission the two fields are empty again", async () => {
    // Same shape as above: what the browser really rejects with (code review B2).
    vi.mocked(server.post).mockImplementationOnce((async () => {
        throw JSON.stringify({ message: "Password too short" });
    }) as never);
    await openDialog();
    await fill("password", PASSWORD);
    await fill("repeat", PASSWORD);

    await submit();

    await vi.waitFor(() => expect(errorText()).toBe("Password too short"));
    expect(document.querySelector<HTMLInputElement>('input[name="password"]')?.value).toBe("");
    expect(document.querySelector<HTMLInputElement>('input[name="repeat"]')?.value).toBe("");
});
