import { useRef, useState } from "preact/hooks";
import { t } from "../../services/i18n";
import Button from "../react/Button";
import FormTextBox from "../react/FormTextBox";
import Modal from "../react/Modal";
import protected_session from "../../services/protected_session";
import { useTriliumEvent } from "../react/hooks/events";
import { ABOVE_MOBILE_MENU_Z_INDEX } from "../../harmony/set-protected-password";

export default function ProtectedSessionPasswordDialog() {
    const [ shown, setShown ] = useState(false);
    const [ password, setPassword ] = useState("");
    const inputRef = useRef<HTMLInputElement>(null);

    useTriliumEvent("showProtectedSessionPasswordDialog", () => setShown(true));
    useTriliumEvent("closeProtectedSessionPasswordDialog", () => setShown(false));

    return (
        <Modal
            className="protected-session-password-dialog"
            title={t("protected_session_password.modal_title")}
            size="md"
            // The phone's note menu is `z-index: 3000 !important` (`stylesheets/menus.css:213`) and stays
            // up behind what it opened, so a dialog at the default is drawn underneath it (T-04).
            zIndex={ABOVE_MOBILE_MENU_Z_INDEX}
            helpPageId="bwg0e8ewQMak"
            footer={<Button text={t("protected_session_password.start_button")} />}
            onSubmit={() => protected_session.setupProtectedSession(password)}
            onShown={() => inputRef.current?.focus()}
            onHidden={() => setShown(false)}
            show={shown}
        >
            <label htmlFor="protected-session-password" className="col-form-label">{t("protected_session_password.form_label")}</label>
            <FormTextBox
                inputRef={inputRef}
                id="protected-session-password"
                name="protected-session-password"
                type="password"
                autoComplete="current-password"
                onChange={setPassword}
            />
        </Modal>
    )
}
