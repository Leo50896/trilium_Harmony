import { beforeEach, describe, expect, it, vi } from "vitest";

// i18next is never `.init()`ed in this environment, so the real `t()` returns `undefined` and would
// erase the sentence a case asserts on. A key serializer instead, so the assertion names the KEY the
// executor picked (the same reason `services/protected_session.spec.ts` mocks this module).
vi.mock("../services/i18n.js", () => ({
    t: (key: string) => key
}));

import options from "../services/options.js";
import protectedSession from "../services/protected_session.js";
import toastService from "../services/toast.js";
import protectedSessionHolder from "../services/protected_session_holder.js";
import MainTreeExecutors from "./main_tree_executors.js";

describe("protecting and unprotecting a subtree", () => {
    let executor: MainTreeExecutors;
    let triggerCommand: ReturnType<typeof vi.spyOn>;
    let protectNote: ReturnType<typeof vi.spyOn>;
    let sessionAvailable: boolean;

    beforeEach(() => {
        vi.restoreAllMocks();
        executor = new MainTreeExecutors();
        triggerCommand = vi.spyOn(executor, "triggerCommand").mockReturnValue(undefined);
        protectNote = vi.spyOn(protectedSession, "protectNote").mockResolvedValue(undefined);
        vi.spyOn(options, "is").mockImplementation((name) => name === "isPasswordSet");
        sessionAvailable = false;
        vi.spyOn(protectedSessionHolder, "isProtectedSessionAvailable").mockImplementation(() => sessionAvailable);
    });

    it("always confirms unprotecting, even inside a protected session", () => {
        for (const available of [ false, true ]) {
            sessionAvailable = available;
            executor.unprotectSubtreeCommand({ noteId: "journal", selectedOrActiveBranchIds: [] });
        }

        expect(protectNote).not.toHaveBeenCalled();
        expect(triggerCommand).toHaveBeenCalledTimes(2);
        expect(triggerCommand).toHaveBeenNthCalledWith(1, "showProtectSubtreeDialog", { noteId: "journal", protect: false });
        expect(triggerCommand).toHaveBeenNthCalledWith(2, "showProtectSubtreeDialog", { noteId: "journal", protect: false });
    });

    it("protects at once inside a protected session, and asks for the password outside one", () => {
        executor.protectSubtreeCommand({ noteId: "drafts", selectedOrActiveBranchIds: [] });
        expect(triggerCommand).toHaveBeenCalledExactlyOnceWith("showProtectSubtreeDialog", { noteId: "drafts", protect: true });
        expect(protectNote).not.toHaveBeenCalled();

        sessionAvailable = true;
        executor.protectSubtreeCommand({ noteId: "drafts", selectedOrActiveBranchIds: [] });
        expect(protectNote).toHaveBeenCalledExactlyOnceWith("drafts", true, true);
        expect(triggerCommand).toHaveBeenCalledOnce();
    });

    it("points to setting a password when a subtree is protected and none is set", () => {
        vi.spyOn(options, "is").mockReturnValue(false);

        executor.protectSubtreeCommand({ noteId: "drafts", selectedOrActiveBranchIds: [] });

        // The protect road must say WHICH note, and that it is a subtree: the tree menu's target is the
        // row the menu was opened on, not the note on screen (T-01 DoD 3, security review item 1).
        expect(triggerCommand).toHaveBeenCalledExactlyOnceWith("showPasswordNotSet", { noteId: "drafts", subtree: true });
        expect(triggerCommand).not.toHaveBeenCalledWith("showProtectSubtreeDialog", expect.anything());
    });

    it("keeps an unprotect away from the set-a-password flow, and says why", () => {
        // Without a password nothing can be protected, so there is nothing to unprotect - and the
        // set-a-password dialog would end by PROTECTING the note, the opposite of the tap
        // (T-01 security review S6).
        vi.spyOn(options, "is").mockReturnValue(false);
        const toast = vi.spyOn(toastService, "showMessage").mockImplementation(() => {});

        executor.unprotectSubtreeCommand({ noteId: "journal", selectedOrActiveBranchIds: [] });

        expect(triggerCommand).not.toHaveBeenCalled();
        expect(toast).toHaveBeenCalledWith("protected_session.nothing_to_unprotect");
    });
});
