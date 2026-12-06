import "./import_dialog.css";

import type { ComponentChildren } from "preact";
import { useCallback, useEffect, useState } from "preact/hooks";

import { t } from "../../../services/i18n.js";
import tree from "../../../services/tree.js";
import { isMobile } from "../../../services/utils.js";
import Button from "../../react/Button.js";
import { Card, CardSection } from "../../react/Card.js";
import { useTriliumEvent } from "../../react/hooks/events.js";
import Modal from "../../react/Modal.js";
import SelectableCard, { SelectableCardGrid } from "../../react/SelectableCard.js";
import { importProviders } from "./index.js";

/**
 * Unified import dialog. The top shows a picker of registered {@link importProviders} as selectable
 * cards: external services in a grid, with local file import grouped full-width beneath them and
 * selected by default. The chosen provider's panel renders below, driving its own flow (file
 * selection, auth, progress). Add new sources by registering them in `index.ts`.
 *
 * A phone offers the file import alone: the six third-party sources are hidden there only (user,
 * 2026-12-02), and their providers stay registered and implemented — the desktop and browser picker
 * still draws all seven.
 */
export default function ImportDialog() {
    const [parentNoteId, setParentNoteId] = useState<string>();
    const [noteTitle, setNoteTitle] = useState<string>();
    const [providerId, setProviderId] = useState<string>();
    const [footer, setFooter] = useState<ComponentChildren>(null);
    const [shown, setShown] = useState(false);
    const [showCount, setShowCount] = useState(0);

    // The phone's picker holds the local file import and nothing else. Filtering here rather than in the
    // registry keeps `importProviders` whole for every other reader, and keeps the six panels — the
    // desktop picker below shows them exactly as before.
    const availableProviders = isMobile() ? importProviders.filter((p) => p.group === "local") : importProviders;
    const serviceProviders = availableProviders.filter((p) => p.group !== "local");
    const localProviders = availableProviders.filter((p) => p.group === "local");
    const defaultProviderId = (localProviders[0] ?? availableProviders[0])?.id;

    useTriliumEvent("showImportDialog", ({ noteId }) => {
        setParentNoteId(noteId);
        setNoteTitle(undefined);
        setShowCount((count) => count + 1);
        setProviderId(defaultProviderId);
        setFooter(null);
        setShown(true);
    });

    // Resolve the target note's title so it can be shown in the dialog title ("Import into <note>").
    // Keyed on the show as well as on the note: the event above clears the title on every show, so
    // opening the dialog again for the *same* note has to ask again — `parentNoteId` alone would not
    // change, and the dialog would stay generically named from the second opening on.
    useEffect(() => {
        if (!parentNoteId) {
            return;
        }
        void tree.getNoteTitle(parentNoteId).then(setNoteTitle);
    }, [parentNoteId, showCount]);

    const provider = availableProviders.find((p) => p.id === providerId);

    // Stable so the chosen provider's panel can safely memoize on it (an inline arrow would change every
    // render, defeating the panel's useCallback/useEffect dependencies).
    const closeDialog = useCallback(() => setShown(false), []);

    return (
        <Modal
            className="import-provider-dialog"
            size="lg"
            scrollable
            title={noteTitle ? t("import.importIntoNoteNamed", { title: noteTitle }) : t("import.importIntoNote")}
            footer={<>
                <Button text={t("modal.cancel")} onClick={closeDialog} />
                {footer}
            </>}
            footerAlignment="right"
            helpPageId={provider?.helpPage}
            onHidden={() => setShown(false)}
            show={shown}
        >
            <Card heading={t("import.import_from")}>
                <CardSection>
                    {/* A phone registers no service, and an empty grid would still take its space above
                        the file import, so it is left out of the tree entirely. */}
                    {serviceProviders.length > 0 && (
                        <SelectableCardGrid>
                            {serviceProviders.map((p) => (
                                <SelectableCard key={p.id} icon={p.icon} title={p.name} description={p.description} selected={p.id === providerId} onSelect={() => setProviderId(p.id)} />
                            ))}
                        </SelectableCardGrid>
                    )}

                    {localProviders.length > 0 && (
                        <div className="import-provider-local">
                            {localProviders.map((p) => (
                                <SelectableCard key={p.id} icon={p.icon} title={p.name} description={p.description} selected={p.id === providerId} onSelect={() => setProviderId(p.id)} />
                            ))}
                        </div>
                    )}
                </CardSection>
            </Card>

            {provider && parentNoteId
                ? <provider.Panel key={provider.id} parentNoteId={parentNoteId} closeDialog={closeDialog} setFooter={setFooter} />
                : <p className="import-provider-hint">{t("import_provider.choose_provider")}</p>}
        </Modal>
    );
}
