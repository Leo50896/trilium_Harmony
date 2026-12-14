import Modal from "../react/Modal";
import { t } from "../../services/i18n";
import Button from "../react/Button";
import appContext from "../../components/app_context";
import { useState } from "preact/hooks";
import { useTriliumEvent } from "../react/hooks/events";
import { ABOVE_MOBILE_MENU_Z_INDEX, askForProtectedPassword, type ProtectedTarget } from "../../harmony/set-protected-password";

export default function PasswordNotSetDialog() {
    const [ shown, setShown ] = useState(false);
    // The event carries which note to protect and whether its subtree: for the tree menu's "protect
    // subtree" that is the row the menu was opened on, not the note on screen. It is passed on unchanged
    // so the dialog protects what the user pointed at (T-01 DoD 3, security review item 1).
    const [ target, setTarget ] = useState<ProtectedTarget>({});
    useTriliumEvent("showPasswordNotSet", (data) => {
        setTarget(data ?? {});
        setShown(true);
    });

    return (
        <Modal
            size="md" className="password-not-set-dialog"
            // The phone's note menu is `z-index: 3000 !important` (`stylesheets/menus.css:213`) and it
            // stays up behind what it opened, so a dialog at the default 1101 is drawn underneath it and
            // looks like nothing happened (T-03, found on the device).
            zIndex={ABOVE_MOBILE_MENU_Z_INDEX}
            title={t("password_not_set.title")}
            footer={<Button icon="bx bx-lock" text={t("password_not_set.go_to_password_options")} onClick={() => {
                setShown(false);
                // The shell this dialog runs on has no password options page (ADR 0001 of job
                // `in-app-password`), so the layer's own "set a password" dialog takes the tap. Only the
                // standalone bundle installs that layer: when it answers no, this button keeps the road
                // it always had.
                if (!askForProtectedPassword(target)) {
                    appContext.triggerCommand("showOptions", { section: "_optionsPassword" });
                }
            }} />}
            onHidden={() => setShown(false)}
            show={shown}
        >
            <p>{t("password_not_set.body1")}</p>
            <p>{t("password_not_set.body2")}</p>
        </Modal>
    );
}

