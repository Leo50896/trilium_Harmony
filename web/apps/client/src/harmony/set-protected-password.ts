/**
 * The phone's "set a protected password" dialog (task T-01 of job `in-app-password`; ADR 0001 of that
 * job chose this surface). It is the answer to one tap: **protect this note** on a device where no
 * protected-session password has ever been set.
 *
 *   用户点「保护笔记」
 *     → the app cannot start a protected session, so `widgets/dialogs/password_not_set.tsx` explains
 *       the situation and offers its one button
 *     → that button raises `harmony-set-protected-password` (the name this file owns; see
 *       {@link SET_PROTECTED_PASSWORD_EVENT})
 *     → this dialog asks for the new password twice
 *     → POST password/change   (no current password exists, so it goes out empty and the server sets it)
 *     → GET  options           (`isPasswordSet` is derived per answer, so the flag only moves when the
 *                               client asks again; without this the app still believes no password is set)
 *     → POST login/protected   (the session the encryption needs)
 *     → PUT  notes/<id>/protect/1?subtree=<0|1>  (the note the user actually tapped, and its whole
 *                               subtree when the tap came from the tree menu's "protect subtree")
 *     → the dialog closes; the sentence "protecting finished" is the app's own task toast, not a
 *       second copy printed from here
 *
 * Five decisions worth knowing before reading further:
 *
 * 1. **Why a dialog of our own and not the password options page.** That page is hidden from this
 *    shell (`notInStandalone`, `hidden_subtree.ts:346`) because opening it fires three MFA requests
 *    this standalone build does not have. ADR 0001 compares the two roads.
 *
 * 2. **Why nothing of the app is imported at the top level.** `apps/standalone/src/main.ts:3` imports
 *    `harmony/boot` BEFORE `bootstrap()` runs, and `window.glob` is created later by `setupGlob()`
 *    (`apps/client/src/index.ts:110`); `components/app_context.ts` reads `window.glob.isMainWindow` as
 *    it evaluates. A static `import ... from "../services/server.js"` here would therefore turn into
 *    "Cannot read properties of undefined" on the very first page load, and the app would not start.
 *    So the app's own modules are imported the first time somebody submits the form
 *    ({@link appServices}), when the app has long been running. The same rule is why `pick-image.ts`
 *    reaches `window.glob.appContext` instead of importing it.
 *
 * 3. **Why the tap travels as an event, and why the raiser answers.** `password_not_set.tsx` must stay a
 *    one-line change and must not import this file's UI, so a DOM event carries "the user asked for
 *    it". But this layer is installed by `harmony/boot.ts`, and only the standalone bundle imports that
 *    file: on the desktop and server builds nothing listens, so the raiser answers `false` there and the
 *    dialog's button keeps its old road (`showOptions`). Without that answer the button would be dead on
 *    every build that is not this shell.
 *
 * 4. **Why the target travels on the event instead of being read off the screen.** The note on screen is
 *    not always the note the user asked about: `main_tree_executors.ts` reaches this dialog from the
 *    tree menu's "protect subtree", whose target is the row the menu was opened on. Reading the active
 *    note there protected the wrong one and said it worked (T-01 DoD 3, security review item 1). So
 *    `showPasswordNotSet` carries `{ noteId, subtree }`, `password_not_set.tsx` passes it through, and
 *    this file uses it - falling back to the active note only when nothing was named at all.
 *
 * 5. **Why the password is never held anywhere but the two fields.** It goes into `POST
 *    password/change` and `POST login/protected` and nowhere else: no console, no log, no storage, no
 *    module-level variable. Both fields are cleared as soon as the submission is over, and the note id
 *    - not the password - is what the protect step names.
 *
 * This file is loaded twice in the day of one page: `harmony/boot.ts` calls {@link install} for the
 * listener, and `password_not_set.tsx` calls {@link askForProtectedPassword} to raise it.
 */

import { h, render } from "preact";
import { useState } from "preact/hooks";

/** Type-only, so it costs no runtime import (decision 2 above). */
import type { OptionValue } from "../services/options.js";

/**
 * The event that opens the dialog. Named after the layer (`harmony`) and spelled once, here: the
 * dialog and the button that raises it both read this constant, so the two cannot drift.
 */
export const SET_PROTECTED_PASSWORD_EVENT = "harmony-set-protected-password";

/** Shortest password the dialog accepts, before a byte goes to the server (the task's DoD item 2). */
export const MIN_PASSWORD_LENGTH = 6;

/**
 * The z-index a dialog must clear to be seen on a phone: `body.mobile .dropdown-menu` is
 * `z-index: 3000 !important` (`stylesheets/menus.css:213`) and the note menu stays up behind whatever
 * the menu opened - the dialog renders, and is drawn underneath it (T-03, found on the device).
 *
 * The explanation box (`widgets/dialogs/password_not_set.tsx`) takes this value through `Modal`'s
 * `zIndex` prop; the dialog in this file takes one more, so it is above that box while it is still
 * closing. The menu's own value is not touched.
 */
export const ABOVE_MOBILE_MENU_Z_INDEX = 3001;

/**
 * The shape a note id must have before it is trusted into a URL.
 *
 * The id arrives on a DOM event, so it is input, not a fact: `noteB/../evil?y=1` would rewrite the
 * request this dialog makes. An id that does not look like an id is treated as "nothing was named" and
 * the dialog falls back to the open note (security review S5). The URL segment is percent-encoded as
 * well, so the two rules have to agree before a byte leaves.
 */
const NOTE_ID_SHAPE = /^[A-Za-z0-9_-]{1,32}$/;

/** The words the dialog itself shows. It is the layer's own surface, so it carries its own text. */
const WORDING = {
    title: "设置保护密码",
    hint: "受保护的笔记用这个密码加密。设好之后，这篇笔记会立刻受到保护。",
    password: "密码（至少 6 位）",
    repeat: "再输一次",
    submit: "确定",
    busy: "处理中…",
    cancel: "取消",
    empty: "请把两次密码都填上",
    short: `密码至少 ${MIN_PASSWORD_LENGTH} 位`,
    mismatch: "两次输入的密码不一致",
    noNote: "现在没有打开的笔记，先打开要保护的那篇再试",
    session: "密码已设置，但保护会话没有建立起来，请再试一次",
    failed: "操作失败，请再试一次"
} as const;

/**
 * What the dialog needs from the app, loaded on the first submission (decision 2 above).
 *
 * Four calls: the order they are made in, and what "no" means, is the whole contract of the flow, so
 * it is written once here rather than in the component.
 */
type AppServices = {
    changePassword(next: string): Promise<void>;
    reloadOptions(): Promise<void>;
    startSession(password: string): Promise<void>;
    protectNote(noteId: string, subtree: boolean): Promise<void>;
};

/** One promise for the whole page: the first submission pays the import, every later one reuses it. */
let services: Promise<AppServices> | null = null;

async function appServices(): Promise<AppServices> {
    if (!services) {
        services = Promise.all([
            import("../services/server.js"),
            import("../services/options.js"),
            import("../services/protected_session.js")
        ]).then(([ serverModule, optionsModule, sessionModule ]) => {
            const server = serverModule.default;
            const options = optionsModule.default;
            const protectedSession = sessionModule.default;

            return {
                async changePassword(next: string) {
                    // No password exists yet, so there is no current one to send: the route turns an
                    // empty `current_password` into `setPassword` (`routes/api/password.ts:6-11`).
                    //
                    // The route answers 200 with `{ success: false, message }` when a password is
                    // already set, so `server.post` does NOT reject in that case. Reading only the
                    // absence of an exception would report a failure as a success (security review
                    // item 2), so the body is read here, and a refusal is thrown like any other.
                    const answer = await server.post<{ success?: boolean; message?: string }>(
                        "password/change", { current_password: "", new_password: next });
                    if (!answer?.success) {
                        throw new Error(answer?.message ?? WORDING.failed);
                    }
                },
                async reloadOptions() {
                    // `isPasswordSet` is computed by the server for every /api/options answer, so the
                    // client only learns the new truth by asking again - and it must, before the
                    // protected session is started, or the app keeps believing nothing is set.
                    options.load(await server.get<Record<string, OptionValue>>("options"));
                },
                async startSession(password: string) {
                    if (!await protectedSession.setupProtectedSession(password)) {
                        throw new Error(WORDING.session);
                    }
                },
                async protectNote(noteId: string, subtree: boolean) {
                    // No toast of our own: protecting a note is a server task, and the client already
                    // shows `protected_session.protecting-finished-successfully` when that task
                    // succeeds (`routes/api/notes.ts:394-398` -> `services/protected_session.ts:98-119`).
                    // Saying it here as well printed the same sentence twice (code review, optional 4).
                    // Percent-encoded even though the shape rule above already refuses anything that
                    // would need it: two independent rules, so a future change to one cannot widen the URL.
                    await server.put(`notes/${encodeURIComponent(noteId)}/protect/1?subtree=${subtree ? 1 : 0}`);
                }
            };
        });
    }
    return services;
}

/**
 * The local rule, in the order a person reads it: both fields filled, long enough, and equal.
 *
 * Returns the sentence to show, or `''` when the two values may be sent. Nothing here talks to the
 * server - that is the point (DoD item 2): a mismatch must not cost a request.
 */
export function validatePassword(password: string, repeated: string): string {
    if (password.length === 0 || repeated.length === 0) {
        return WORDING.empty;
    }
    // The LENGTH rule counts what is left after `trim()`, because the server's `setPassword` does no
    // length check at all: this dialog is the only floor there is, and six spaces are not a password
    // (security review item 4). Only the length is measured on the trimmed text - what goes to the
    // server is exactly what was typed, whitespace included.
    if (password.trim().length < MIN_PASSWORD_LENGTH) {
        return WORDING.short;
    }
    return password === repeated ? "" : WORDING.mismatch;
}

/** How much of a failure this dialog is willing to show: a body is a sentence, not a page. */
const MAX_REASON_CHARS = 300;

/**
 * The reason the flow stopped, in words a person can read. Never the password, never a stack.
 *
 * A rejected `server.post` does NOT throw an `Error`: it rejects with the response BODY as a string
 * (`services/server.ts:456,555`), and every route's error body is a JSON envelope
 * (`browser_router.ts:350-361`, `{ "message": ... }`). Showing that string as it arrives put
 * `{"message":"Password is set already…"}` in the dialog (code review B1), so the envelope is opened
 * here and its `message` is what gets shown; text that is not an envelope falls back to itself.
 */
function reasonOf(failure: unknown): string {
    const raw = typeof failure === "string"
        ? failure
        : (failure instanceof Error ? failure.message : "");
    const text = raw.trim();
    if (text.startsWith("{")) {
        try {
            const envelope = JSON.parse(text);
            if (envelope && typeof envelope.message === "string" && envelope.message.length > 0) {
                return envelope.message.slice(0, MAX_REASON_CHARS);
            }
        } catch {
            // Not an envelope after all - the raw text below is the best there is.
        }
    }
    return text.length > 0 ? text.slice(0, MAX_REASON_CHARS) : WORDING.failed;
}

/**
 * The note to protect: the one that was open when the tap came, read from the running app.
 *
 * It is a getter rather than an import for decision 2's reason: `setupGlob()` puts the app context on
 * `window.glob` for exactly this kind of late, side-effect-free read (`glob.ts:21`).
 */
function activeNoteId(win: any): string {
    const noteId = win?.glob?.appContext?.tabManager?.getActiveContextNoteId?.();
    return typeof noteId === "string" ? noteId : "";
}

// The dialog's own styling: inline, so this file needs no stylesheet of its own and stays a single
// module of the layer (`harmony/boot.ts` is where the layer's stylesheets are listed, and a second
// list for one dialog would be a list to keep in step).
const BACKDROP: Record<string, string> = {
    position: "fixed", inset: "0", zIndex: String(ABOVE_MOBILE_MENU_Z_INDEX + 1), display: "flex",
    alignItems: "center", justifyContent: "center", padding: "16px",
    background: "rgba(0, 0, 0, 0.45)"
};

const CARD: Record<string, string> = {
    display: "flex", flexDirection: "column", gap: "10px", boxSizing: "border-box",
    width: "100%", maxWidth: "360px", padding: "18px", borderRadius: "12px",
    background: "var(--tn-card-bg, #ffffff)", color: "var(--tn-text, #1f2328)",
    boxShadow: "0 12px 32px rgba(0, 0, 0, 0.3)"
};

const TITLE: Record<string, string> = { fontSize: "17px", fontWeight: "600" };
const HINT: Record<string, string> = { margin: "0", fontSize: "13px", opacity: "0.75", lineHeight: "1.4" };

const FIELD: Record<string, string> = {
    boxSizing: "border-box", width: "100%", padding: "10px 12px", fontSize: "16px",
    border: "1px solid var(--tn-border, #c9ced6)", borderRadius: "8px", background: "transparent",
    color: "inherit"
};

const ERROR: Record<string, string> = { minHeight: "18px", fontSize: "13px", color: "#c62828" };
const ROW: Record<string, string> = { display: "flex", gap: "8px", justifyContent: "flex-end" };

const BUTTON: Record<string, string> = {
    padding: "9px 18px", fontSize: "15px", borderRadius: "8px", border: "1px solid transparent",
    cursor: "pointer"
};

const PRIMARY: Record<string, string> = { ...BUTTON, background: "var(--tn-accent, #2f6feb)", color: "#ffffff" };
const SECONDARY: Record<string, string> = { ...BUTTON, background: "transparent", borderColor: "var(--tn-border, #c9ced6)", color: "inherit" };

/**
 * What the tap was about: the note to protect, and whether the whole subtree under it.
 *
 * It arrives on the event (`showPasswordNotSet`), because the note the user asked about is not always
 * the note on screen - the tree menu's "protect subtree" names the row it was opened on (T-01 DoD 3,
 * security review item 1). `noteId` is `''` when nothing was named at all.
 */
export type ProtectedTarget = {
    noteId?: string;
    subtree?: boolean;
};

type DialogProps = {
    /** The note the tap came from; `''` when nothing was open, which the form refuses. */
    noteId: string;
    /** Protect the whole subtree under {@link noteId}, not just the note itself. */
    subtree: boolean;
    onClose(): void;
};

/**
 * The form itself: two masked fields, one sentence of explanation, one error line, two buttons.
 *
 * Everything about the flow is in `submit`: no request before the local rule passes, the four steps in
 * the order the DoD names, and no success until all four are done. A failure at any step leaves the
 * dialog where it is, puts the reason on the error line, and clears both fields (the password is not
 * kept in a closure for a retry either).
 */
function SetPasswordDialog({ noteId, subtree, onClose }: DialogProps) {
    const [ password, setPassword ] = useState("");
    const [ repeated, setRepeated ] = useState("");
    const [ error, setError ] = useState("");
    const [ busy, setBusy ] = useState(false);

    function clearFields() {
        setPassword("");
        setRepeated("");
    }

    async function submit(event: any) {
        event.preventDefault();
        if (busy) {
            return;
        }
        if (noteId === "") {
            setError(WORDING.noNote);
            return;
        }
        const complaint = validatePassword(password, repeated);
        if (complaint !== "") {
            setError(complaint);
            return;
        }

        setError("");
        setBusy(true);
        try {
            const app = await appServices();
            await app.changePassword(password);
            await app.reloadOptions();
            await app.startSession(password);
            await app.protectNote(noteId, subtree);
            clearFields();
            onClose();
        } catch (failure) {
            setError(reasonOf(failure));
            clearFields();
            setBusy(false);
        }
    }

    return h("div", { class: "tn-set-password", style: BACKDROP }, [
        h("form", { class: "tn-set-password-form", style: CARD, onSubmit: submit }, [
            h("div", { class: "tn-set-password-title", style: TITLE }, WORDING.title),
            h("p", { class: "tn-set-password-hint", style: HINT }, WORDING.hint),
            h("input", {
                class: "tn-set-password-input",
                style: FIELD,
                type: "password",
                name: "password",
                autocomplete: "new-password",
                placeholder: WORDING.password,
                value: password,
                onInput: (event: any) => setPassword(event.currentTarget.value)
            }),
            h("input", {
                class: "tn-set-password-input",
                style: FIELD,
                type: "password",
                name: "repeat",
                autocomplete: "new-password",
                placeholder: WORDING.repeat,
                value: repeated,
                onInput: (event: any) => setRepeated(event.currentTarget.value)
            }),
            h("div", { class: "tn-set-password-error", style: ERROR }, error),
            h("div", { style: ROW }, [
                h("button", { class: "tn-set-password-cancel", style: SECONDARY, type: "button", onClick: onClose }, WORDING.cancel),
                h("button", { class: "tn-set-password-submit", style: PRIMARY, type: "submit", disabled: busy },
                    busy ? WORDING.busy : WORDING.submit)
            ])
        ])
    ]);
}

/** The one open dialog, or `null`. One at a time: a second tap must not stack two of them. */
let openHost: any = null;

/**
 * Draws the dialog for one tap, and answers whether it is there.
 *
 * `false` means "no dialog" - and the caller must then treat the tap as UNCONSUMED, so the button keeps
 * its own road (`showOptions`) instead of dying silently for the rest of the page. A drawing failure is
 * the case that matters: without this, one bad `render()` left the dialog's node in the document, the
 * `openHost` marker set, and every later tap answered "already open" by a dialog nobody can see
 * (security review item 3).
 *
 * The note comes from the tap's own payload; only a tap that named nothing falls back to the note on
 * screen (DoD 3).
 */
function openDialog(win: any, deps: any, target: ProtectedTarget | undefined): boolean {
    if (openHost) {
        return true;
    }
    const declared = typeof target?.noteId === "string" ? target.noteId.trim() : "";
    const noteId = NOTE_ID_SHAPE.test(declared) ? declared : activeNoteId(win);
    const container = win.document.createElement("div");
    try {
        (deps.host ?? win.document.body).appendChild(container);
        render(h(SetPasswordDialog, { noteId, subtree: target?.subtree === true, onClose: closeDialog }), container);
    } catch (failure) {
        try {
            render(null, container);
        } catch {
            // Nothing was drawn, so there is nothing to take down.
        }
        container.remove();
        return false;
    }
    openHost = container;
    return true;
}

/** Closes the dialog, if one is open, and takes its node out of the document. */
export function closeDialog() {
    if (!openHost) {
        return;
    }
    render(null, openHost);
    openHost.remove();
    openHost = null;
}

/**
 * Starts listening for the tap, and answers it with the dialog.
 *
 * Called once by `harmony/boot.ts`, next to `installOfflineDraft()`. Nothing here touches the app -
 * only the page's own event API - so it is safe at the moment the bundle's first script is evaluated
 * (decision 2). `deps` is the seam the unit case uses; the page passes nothing.
 *
 * Returns `{ destroy }`, which removes the listener and closes an open dialog, so a case can leave the
 * page as it found it.
 */
export function install(deps: any = {}): { destroy(): void } {
    const win = "window" in deps ? deps.window : (typeof window === "undefined" ? undefined : window);
    if (!win || typeof win.addEventListener !== "function") {
        return { destroy() { } };
    }

    const answer = (event: any) => {
        // "I am the one taking this tap" - and only if the dialog really appeared. The caller reads the
        // answer back from `dispatchEvent` (`askForProtectedPassword`); cancelling changes nothing on the
        // page, the event is ours (security review item 3).
        if (openDialog(win, deps, event?.detail as ProtectedTarget | undefined)) {
            event?.preventDefault?.();
        }
    };
    win.addEventListener(SET_PROTECTED_PASSWORD_EVENT, answer);

    return {
        destroy() {
            win.removeEventListener(SET_PROTECTED_PASSWORD_EVENT, answer);
            closeDialog();
        }
    };
}

/**
 * Raises the event that opens the dialog: the one call `widgets/dialogs/password_not_set.tsx` makes
 * from its button, carrying the note that button's dialog was told about (`target`, DoD 3).
 *
 * Answers whether anything took the tap, and that answer is not decoration: only the standalone bundle
 * runs `harmony/boot.ts`, so on the desktop and server builds nothing is listening, and the button has
 * to keep the road it always had (`showOptions`). The event is cancelable for exactly this: a listener
 * cancels it, `dispatchEvent` then answers `false`, and the caller falls back.
 */
export function askForProtectedPassword(target?: ProtectedTarget): boolean {
    if (typeof window === "undefined" || typeof window.dispatchEvent !== "function") {
        return false;
    }
    const event = new CustomEvent(SET_PROTECTED_PASSWORD_EVENT, { cancelable: true, detail: target });
    return !window.dispatchEvent(event);
}
