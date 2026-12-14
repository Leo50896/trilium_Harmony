import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import type { EntityChange, EntityChangeRecord, EntityRow, RevisionRow } from "@triliumnext/commons";
import { t } from "i18next";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import becca from "../becca/becca.js";
import BAttachment from "../becca/entities/battachment.js";
import BNote from "../becca/entities/bnote.js";
import * as cls from "./context.js";
import { getCrypto } from "./encryption/crypto.js";
import events from "./events.js";
import { getLog } from "./log.js";
import notes from "./notes.js";
import optionService from "./options.js";
import protectedSessionService from "./protected_session.js";
import { getSql } from "./sql/index.js";
import syncUpdateService from "./sync_update.js";
import { decodeBase64, encodeBase64 } from "./utils/binary.js";
import dateUtils from "./utils/date.js";
import ws from "./ws.js";

const FUTURE = "2099-01-01 00:00:00.000Z";
const PAST = "2000-01-01 00:00:00.000Z";

let counter = 0;
function createNote(title = "sync-update"): string {
    counter++;
    return cls.init(() => notes.createNewNote({
        parentNoteId: "root",
        title: `${title}-${counter}`,
        content: "<p>x</p>",
        type: "text"
    }).note.noteId);
}

function noteRow(noteId: string): EntityRow {
    const row = getSql().getRowOrNull<EntityRow>("SELECT * FROM notes WHERE noteId = ?", [noteId]);
    if (!row) throw new Error(`no note row ${noteId}`);
    return row;
}

/**
 * The `title` column of a note's row. `EntityRow` is the permissive transport shape (it names the
 * columns every synced entity shares), so the column this suite reads is named here rather than by
 * widening that shared type for the sake of six assertions.
 */
function noteTitle(noteId: string): string {
    return (noteRow(noteId) as EntityRow & { title?: string }).title ?? "";
}

/** A note row with a few columns overridden, cast to the permissive EntityRow shape. */
function rowWith(noteId: string, extra: Record<string, unknown>): EntityRow {
    return { ...noteRow(noteId), ...extra } as unknown as EntityRow;
}

function localHash(entityName: string, entityId: string): string {
    return getSql().getValue<string>("SELECT hash FROM entity_changes WHERE entityName = ? AND entityId = ?", [entityName, entityId]) ?? "";
}

function buildEC(overrides: Partial<EntityChange>): EntityChange {
    return {
        entityName: "notes",
        entityId: "x",
        hash: "remote-hash",
        isErased: false,
        isSynced: true,
        utcDateChanged: FUTURE,
        ...overrides
    } as EntityChange;
}

function apply(records: EntityChangeRecord[], instanceId = "remoteInst") {
    return cls.init(() => syncUpdateService.updateEntities(records, instanceId));
}

describe("sync_update service (real DB)", () => {
    afterEach(() => vi.restoreAllMocks());

    it("returns immediately for an empty change set without signalling a pull", () => {
        const pullSpy = vi.spyOn(ws, "syncPullInProgress");
        apply([]);
        expect(pullSpy).not.toHaveBeenCalled();
    });

    it("skips changes whose changeId has already been applied", () => {
        const pullSpy = vi.spyOn(ws, "syncPullInProgress");
        const noteId = createNote();
        const changeId = localChangeId("notes", noteId);

        apply([{ entityChange: buildEC({ entityId: noteId, changeId }), entity: noteRow(noteId) }]);
        // Already-applied change -> no pull signalled.
        expect(pullSpy).not.toHaveBeenCalled();
    });

    it("applies a newer remote note, signals a pull and emits ENTITY_CHANGE_SYNCED", () => {
        const pullSpy = vi.spyOn(ws, "syncPullInProgress");
        const emitSpy = vi.spyOn(events, "emit");
        const noteId = createNote();
        const row = rowWith(noteId, { title: "updated-by-sync" });

        apply([{ entityChange: buildEC({ entityId: noteId, hash: "changed" }), entity: row }], "remoteInstA");

        expect(pullSpy).toHaveBeenCalledOnce();
        expect(getSql().getValue("SELECT title FROM notes WHERE noteId = ?", [noteId])).toBe("updated-by-sync");
        expect(getSql().getValue("SELECT instanceId FROM entity_changes WHERE entityName='notes' AND entityId=?", [noteId])).toBe("remoteInstA");
        expect(emitSpy).toHaveBeenCalledWith(events.ENTITY_CHANGE_SYNCED, expect.objectContaining({ entityName: "notes" }));
    });

    it("emits ENTITY_DELETE_SYNCED when the synced row is marked deleted", () => {
        const emitSpy = vi.spyOn(events, "emit");
        const noteId = createNote();
        const row = rowWith(noteId, { isDeleted: 1 });

        apply([{ entityChange: buildEC({ entityId: noteId, hash: "changed" }), entity: row }]);

        expect(emitSpy).toHaveBeenCalledWith(events.ENTITY_DELETE_SYNCED, expect.objectContaining({ entityName: "notes", entityId: noteId }));
    });

    it("erases a note when the remote change is erased and was not erased locally", () => {
        const noteId = createNote();
        apply([{ entityChange: buildEC({ entityId: noteId, isErased: true }), entity: undefined }]);
        expect(getSql().getRowOrNull("SELECT 1 FROM notes WHERE noteId = ?", [noteId])).toBeNull();
    });

    it("re-erases a note that was already erased locally", () => {
        const noteId = createNote();
        cls.init(() => getSql().execute("UPDATE entity_changes SET isErased = 1 WHERE entityName='notes' AND entityId=?", [noteId]));

        apply([{ entityChange: buildEC({ entityId: noteId, isErased: true }), entity: undefined }]);
        expect(getSql().getRowOrNull("SELECT 1 FROM notes WHERE noteId = ?", [noteId])).toBeNull();
    });

    it("requeues the change for other instances when the local copy is newer (conflict)", () => {
        const emitSpy = vi.spyOn(events, "emit");
        const noteId = createNote();
        const before = getSql().getValue("SELECT title FROM notes WHERE noteId = ?", [noteId]);

        apply([{ entityChange: buildEC({ entityId: noteId, hash: "different", utcDateChanged: PAST }), entity: rowWith(noteId, { title: "should-not-apply" }) }]);

        // Older remote change is rejected, local row untouched.
        expect(getSql().getValue("SELECT title FROM notes WHERE noteId = ?", [noteId])).toBe(before);
        expect(emitSpy).not.toHaveBeenCalledWith(events.ENTITY_CHANGE_SYNCED, expect.anything());
    });

    it("requeues the local blob with a newer note whose blob the remote does not reference", () => {
        const noteId = createNote();
        const localBlobId = String(noteRow(noteId).blobId);
        const maxIdBefore = maxEntityChangeId();

        apply([{ entityChange: buildEC({ entityId: noteId, hash: "different", utcDateChanged: PAST }), entity: rowWith(noteId, { blobId: "su_remote_blob" }) }]);

        expect(noteRow(noteId).blobId).toBe(localBlobId);
        expect(requeuedSince(maxIdBefore, "notes", noteId)).toBe(true);
        expect(requeuedSince(maxIdBefore, "blobs", localBlobId)).toBe(true);
    });

    it("does not requeue the blob when a newer local note shares it with the remote row", () => {
        const noteId = createNote();
        const localBlobId = String(noteRow(noteId).blobId);
        const maxIdBefore = maxEntityChangeId();

        apply([{ entityChange: buildEC({ entityId: noteId, hash: "different", utcDateChanged: PAST }), entity: rowWith(noteId, { title: "remote-title" }) }]);

        expect(requeuedSince(maxIdBefore, "notes", noteId)).toBe(true);
        expect(requeuedSince(maxIdBefore, "blobs", localBlobId)).toBe(false);
    });

    it("does not requeue a sync stub with a newer note, so the remote keeps the full content", () => {
        const noteId = createNote();
        const stubBlobId = "suStubbedBlob";
        cls.init(() => {
            const sql = getSql();
            const now = dateUtils.utcNowDateTime();
            sql.execute("INSERT INTO blobs (blobId, content, dateModified, utcDateModified) VALUES (?, '', ?, ?)", [stubBlobId, now, now]);
            sql.execute("UPDATE notes SET blobId = ? WHERE noteId = ?", [stubBlobId, noteId]);
        });
        const maxIdBefore = maxEntityChangeId();

        apply([{ entityChange: buildEC({ entityId: noteId, hash: "different", utcDateChanged: PAST }), entity: rowWith(noteId, { blobId: "su_remote_blob" }) }]);

        expect(requeuedSince(maxIdBefore, "notes", noteId)).toBe(true);
        expect(requeuedSince(maxIdBefore, "blobs", stubBlobId)).toBe(false);
    });

    it("lets a remote change win against a local change dated in the future", () => {
        const noteId = createNote();
        const clockAhead = dateUtils.utcDateTimeStr(new Date(Date.now() + 3600 * 1000));
        cls.init(() => getSql().execute("UPDATE entity_changes SET utcDateChanged = ? WHERE entityName = 'notes' AND entityId = ?", [clockAhead, noteId]));

        apply([{ entityChange: buildEC({ entityId: noteId, hash: "different", utcDateChanged: dateUtils.utcNowDateTime() }), entity: rowWith(noteId, { title: "remote-edit" }) }]);

        expect(getSql().getValue("SELECT title FROM notes WHERE noteId = ?", [noteId])).toBe("remote-edit");
    });

    it("stores a remote change dated in the future at the current time", () => {
        const noteId = createNote();

        apply([{ entityChange: buildEC({ entityId: noteId, hash: "different", utcDateChanged: FUTURE }), entity: rowWith(noteId, { title: "remote-edit" }) }]);

        expect(getSql().getValue("SELECT title FROM notes WHERE noteId = ?", [noteId])).toBe("remote-edit");
        expect(localDateChanged("notes", noteId) <= dateUtils.utcNowDateTime()).toBe(true);
    });

    it("is a no-op when local and remote are identical but remote is older", () => {
        const noteId = createNote();
        const sameHash = localHash("notes", noteId);

        // hash equal + isErased equal (stored as integer 0) + remote older -> falls
        // through to the final `return false` without re-queuing or applying anything.
        apply([{ entityChange: buildEC({ entityId: noteId, hash: sameHash, isErased: 0 as unknown as boolean, utcDateChanged: PAST }), entity: noteRow(noteId) }]);
        expect(getSql().getRowOrNull("SELECT 1 FROM notes WHERE noteId = ?", [noteId])).not.toBeNull();
    });

    it("applies a note reordering by updating branch positions", () => {
        const parentNoteId = createNote("reorder-parent");
        const childBranchId = cls.init(() =>
            notes.createNewNote({ parentNoteId, title: "child", content: "<p/>", type: "text" }).branch.branchId
        );
        if (!childBranchId) throw new Error("child branch missing");

        apply([{ entityChange: buildEC({ entityName: "note_reordering", entityId: parentNoteId }), entity: { [childBranchId]: 77 } as unknown as EntityRow }]);

        expect(getSql().getValue("SELECT notePosition FROM branches WHERE branchId = ?", [childBranchId])).toBe(77);
    });

    it("decodes base64 blob content (including the empty-buffer special case)", () => {
        apply([
            { entityChange: buildEC({ entityName: "blobs", entityId: "su_blob_full" }), entity: blobRow("su_blob_full", encodeBase64("hello")) },
            { entityChange: buildEC({ entityName: "blobs", entityId: "su_blob_empty" }), entity: blobRow("su_blob_empty", "") }
        ]);

        const full = getSql().getValue<Buffer | Uint8Array>("SELECT content FROM blobs WHERE blobId = ?", ["su_blob_full"]);
        expect(Buffer.from(full ?? []).toString()).toBe("hello");
        const empty = getSql().getValue("SELECT content FROM blobs WHERE blobId = ?", ["su_blob_empty"]);
        expect(empty === "" || (empty && Buffer.from(empty as Uint8Array).length === 0)).toBeTruthy();
    });

    it("keeps the content of a blob that a sync stub of it would replace, but not one NULL content replaces", () => {
        const blobId = "su_blob_kept";
        const nulledBlobId = "su_blob_nulled";
        cls.init(() => {
            const now = dateUtils.utcNowDateTime();
            for (const id of [ blobId, nulledBlobId ]) {
                getSql().execute("INSERT INTO blobs (blobId, content, dateModified, utcDateModified) VALUES (?, 'full content', ?, ?)", [ id, now, now ]);
            }
        });

        apply([
            { entityChange: buildEC({ entityName: "blobs", entityId: blobId }), entity: blobRow(blobId, "") },
            { entityChange: buildEC({ entityName: "blobs", entityId: nulledBlobId }), entity: blobRow(nulledBlobId, null) }
        ]);

        expect(String(getSql().getValue("SELECT content FROM blobs WHERE blobId = ?", [ blobId ]))).toBe("full content");
        expect(getSql().getValue("SELECT content FROM blobs WHERE blobId = ?", [ nulledBlobId ])).toBeNull();
    });

    it("stores distinct content for sequential blobs of different sizes (decode pool reuse must not cross-contaminate)", () => {
        // The decode pool reuses one scratch buffer across blobs on platforms with an in-place
        // decoder. A longer blob followed by a shorter one exercises the case where stale bytes
        // from the previous decode sit beyond the new content's end in the same buffer.
        // The Node crypto provider has no `base64DecodeInto`, so one is installed for this test.
        const longContent = "long-blob-content-".repeat(50);
        const shortContent = "tiny";
        const provider = getCrypto();
        const ownDecoder = Object.getOwnPropertyDescriptor(provider, "base64DecodeInto");
        const realDecodeInto = provider.base64DecodeInto?.bind(provider);
        const targets: Uint8Array[] = [];
        provider.base64DecodeInto = (base64, target) => {
            targets.push(target);
            if (realDecodeInto) {
                return realDecodeInto(base64, target);
            }
            const bytes = decodeBase64(base64);
            target.set(bytes);
            return bytes.length;
        };

        try {
            apply([
                { entityChange: buildEC({ entityName: "blobs", entityId: "su_blob_pool_a" }), entity: blobRow("su_blob_pool_a", encodeBase64(longContent)) },
                { entityChange: buildEC({ entityName: "blobs", entityId: "su_blob_pool_b" }), entity: blobRow("su_blob_pool_b", encodeBase64(shortContent)) }
            ]);
        } finally {
            if (ownDecoder) {
                Object.defineProperty(provider, "base64DecodeInto", ownDecoder);
            } else {
                Reflect.deleteProperty(provider, "base64DecodeInto");
            }
        }

        const a = getSql().getValue<Buffer | Uint8Array>("SELECT content FROM blobs WHERE blobId = ?", ["su_blob_pool_a"]);
        const b = getSql().getValue<Buffer | Uint8Array>("SELECT content FROM blobs WHERE blobId = ?", ["su_blob_pool_b"]);

        expect(targets).toHaveLength(2);
        expect(targets[1]).toBe(targets[0]);
        expect(Buffer.from(a ?? []).toString()).toBe(longContent);
        expect(Buffer.from(b ?? []).toString()).toBe(shortContent);
    });

    it("keeps a newer local branch without requeuing any blob for it", () => {
        const branchId = cls.init(() => notes.createNewNote({
            parentNoteId: "root", title: "su-branch", content: "<p/>", type: "text"
        }).branch.branchId) ?? "";
        const branch = getSql().getRow<EntityRow>("SELECT * FROM branches WHERE branchId = ?", [ branchId ]);
        const maxIdBefore = maxEntityChangeId();

        apply([ { entityChange: buildEC({ entityName: "branches", entityId: branchId, hash: "different", utcDateChanged: PAST }), entity: { ...branch, prefix: "remote" } as EntityRow } ]);

        expect(getSql().getValue("SELECT prefix FROM branches WHERE branchId = ?", [ branchId ])).toBeNull();
        expect(requeuedSince(maxIdBefore, "branches", branchId)).toBe(true);
        expect(getSql().getValue("SELECT COUNT(*) FROM entity_changes WHERE entityName = 'blobs' AND id > ?", [ maxIdBefore ])).toBe(0);
    });

    it("stores blob content that already arrives as bytes, and decodes blobs above the pool ceiling", () => {
        const hugeBase64 = "A".repeat(44_739_244);
        apply([
            { entityChange: buildEC({ entityName: "blobs", entityId: "su_blob_bytes" }), entity: { ...blobRow("su_blob_bytes", ""), content: Uint8Array.of(1, 2, 3) } as unknown as EntityRow },
            { entityChange: buildEC({ entityName: "blobs", entityId: "su_blob_huge" }), entity: blobRow("su_blob_huge", hugeBase64) }
        ]);

        const bytes = getSql().getValue<Uint8Array>("SELECT content FROM blobs WHERE blobId = ?", [ "su_blob_bytes" ]);
        expect(Array.from(bytes)).toEqual([ 1, 2, 3 ]);
        expect(getSql().getValue("SELECT LENGTH(content) FROM blobs WHERE blobId = ?", [ "su_blob_huge" ])).toBe(33_554_433);
        cls.init(() => getSql().execute("DELETE FROM blobs WHERE blobId = 'su_blob_huge'"));
    }, 60_000);

    it("ignores option changes that have no entity row", () => {
        // entityName 'options' + no row -> early return, no throw.
        expect(() => apply([{ entityChange: buildEC({ entityName: "options", entityId: "su_missing_option" }), entity: undefined }])).not.toThrow();
    });

    it("logs but does not crash when asked to erase an unsupported entity type", () => {
        // 'options' is not in the eraseable entity list.
        expect(() => apply([{ entityChange: buildEC({ entityName: "options", entityId: "su_unknown_erase", isErased: true }), entity: { name: "su_unknown_erase", value: "v" } as unknown as EntityRow }])).not.toThrow();
    });

    it("throws on a normal change missing its entity row", () => {
        expect(() => apply([{ entityChange: buildEC({ entityId: "su_no_row_note" }), entity: undefined }])).toThrow(/Empty entity row/);
    });

    it("throws on a note_reordering change missing its body", () => {
        expect(() => apply([{ entityChange: buildEC({ entityName: "note_reordering", entityId: "su_no_reorder" }), entity: undefined }])).toThrow(/Empty note_reordering body/);
    });

    describe("identifiers from the peer (GHSA-7cq2-8qmh-7x7c)", () => {
        const EXFIL_SELECT = "SELECT 'su_exfil', value, 1, '2026-01-01 00:00:00.000Z' FROM options WHERE name = ? /*";

        it("skips a change for a table that is not a synced entity, and applies the rest of the batch", () => {
            const noteId = createNote();

            expect(() => apply([
                { entityChange: buildEC({ entityName: "su_no_such_table", entityId: "su_probe" }), entity: { anycol: "x" } as unknown as EntityRow },
                { entityChange: buildEC({ entityId: noteId, hash: "changed" }), entity: rowWith(noteId, { title: "after-bad-table" }) }
            ])).not.toThrow();

            expect(getSql().getValue("SELECT title FROM notes WHERE noteId = ?", [noteId])).toBe("after-bad-table");
            expect(entityChangeCount("su_no_such_table")).toBe(0);
        });

        it("skips a row carrying a column the table does not have, and applies the rest of the batch", () => {
            const victimId = createNote();
            const victimTitle = getSql().getValue("SELECT title FROM notes WHERE noteId = ?", [victimId]);
            const noteId = createNote();

            expect(() => apply([
                { entityChange: buildEC({ entityId: victimId, hash: "changed" }), entity: rowWith(victimId, { title: "bad-column", su_evil_col: "x" }) },
                { entityChange: buildEC({ entityId: noteId, hash: "changed" }), entity: rowWith(noteId, { title: "after-bad-column" }) }
            ])).not.toThrow();

            expect(getSql().getValue("SELECT title FROM notes WHERE noteId = ?", [victimId])).toBe(victimTitle);
            expect(localHash("notes", victimId)).not.toBe("changed");
            expect(getSql().getValue("SELECT title FROM notes WHERE noteId = ?", [noteId])).toBe("after-bad-column");
        });

        it("does not run SQL smuggled in through the entity name", () => {
            const entityName = `options (name, value, isSynced, utcDateModified) ${EXFIL_SELECT}`;

            apply([{ entityChange: buildEC({ entityName, entityId: "su_exfil_table" }), entity: { x: "documentSecret" } as unknown as EntityRow }]);

            expect(getSql().getRowOrNull("SELECT 1 FROM options WHERE name = 'su_exfil'")).toBeNull();
            expect(entityChangeCount(entityName)).toBe(0);
        });

        it("does not run SQL smuggled in through a column name", () => {
            const column = `name, value, isSynced, utcDateModified) ${EXFIL_SELECT}`;

            apply([{ entityChange: buildEC({ entityName: "options", entityId: "su_exfil_column" }), entity: { [column]: "documentSecret" } as unknown as EntityRow }]);

            expect(getSql().getRowOrNull("SELECT 1 FROM options WHERE name = 'su_exfil'")).toBeNull();
            expect(entityChangeCount("options", "su_exfil_column")).toBe(0);
        });

        it("still applies a genuine row of every synced entity type", () => {
            const noteId = createNote("su-genuine");
            const now = dateUtils.utcNowDateTime();
            const { attributeId, attachmentId, revisionId } = cls.init(() => {
                const note = becca.getNoteOrThrow(noteId);
                const attribute = note.addLabel("suGenuine", "before");
                const attachment = note.saveAttachment({ role: "file", mime: "text/plain", title: "su-genuine.txt", content: "x" });
                const revision = note.saveRevision();
                const sql = getSql();
                sql.execute("INSERT INTO etapi_tokens (etapiTokenId, name, tokenHash, utcDateCreated, utcDateModified) VALUES ('su_token', 'before', 'h', ?, ?)", [now, now]);
                sql.execute("INSERT INTO recent_notes (noteId, notePath, utcDateCreated) VALUES (?, 'root/before', ?)", [noteId, now]);
                sql.execute("INSERT INTO options (name, value, isSynced, utcDateModified) VALUES ('suGenuineOption', 'before', 1, ?)", [now]);
                return { attributeId: attribute.attributeId, attachmentId: attachment.attachmentId, revisionId: revision.revisionId };
            });

            const cases: [entityName: string, primaryKey: string, entityId: string, column: string][] = [
                ["notes", "noteId", noteId, "title"],
                ["attributes", "attributeId", attributeId, "value"],
                ["attachments", "attachmentId", attachmentId, "title"],
                ["revisions", "revisionId", revisionId, "title"],
                ["etapi_tokens", "etapiTokenId", "su_token", "name"],
                ["recent_notes", "noteId", noteId, "notePath"],
                ["options", "name", "suGenuineOption", "value"]
            ];

            apply(cases.map(([entityName, primaryKey, entityId, column]) => {
                const row = getSql().getRow<EntityRow>(`SELECT * FROM ${entityName} WHERE ${primaryKey} = ?`, [entityId]);
                return { entityChange: buildEC({ entityName, entityId, hash: "changed" }), entity: { ...row, [column]: "after" } as EntityRow };
            }));

            for (const [entityName, primaryKey, entityId, column] of cases) {
                expect(getSql().getValue(`SELECT ${column} FROM ${entityName} WHERE ${primaryKey} = ?`, [entityId]), entityName).toBe("after");
            }
        });
    });
});

// =============================================================================
// T-02 / ADR 0002 — a pull that replaces a version of ours keeps a copy of it
// =============================================================================
// The criterion (task table `## T-02`, ADR 0002 condition 1):
//
//     lastSyncedPush < localEC.id && localEC.id <= maxIdAtPullStart
//
// `localEC` is the note's own row in `entity_changes`, `lastSyncedPush` the push cursor, and
// `maxIdAtPullStart` the `MAX(id)` a client pull reads once before its first batch. The cases below
// follow T-02's DoD items in its own order; two of them are behaviours the criterion line asks for
// that the DoD does not number. They keep the two halves of the criterion apart on purpose: DoD 1
// stores a copy, DoD 2 and DoD 3 each refuse one for a different reason, so a criterion that reads
// either bound the wrong way breaks a different case than a criterion that never runs at all.

describe("T-02: a pull keeps the local version it replaces (ADR 0002)", () => {
    /** The push cursor and the snapshot limit as the fixture has them, put back after every case. */
    let cursorBefore = "";
    let limitBefore = "";
    let ignoreNamedBefore = "";

    beforeAll(() => {
        cursorBefore = optionService.getOption("lastSyncedPush");
        limitBefore = optionService.getOption("revisionSnapshotNumberLimit");
        ignoreNamedBefore = optionService.getOption("revisionIgnoreNamedSnapshots");
    });

    afterEach(() => {
        vi.restoreAllMocks();
        cls.init(() => {
            optionService.setOption("lastSyncedPush", cursorBefore);
            optionService.setOption("revisionSnapshotNumberLimit", limitBefore);
            optionService.setOption("revisionIgnoreNamedSnapshots", ignoreNamedBefore);
        });
    });

    it("keeps the local version of a note as a revision before a pull replaces it (DoD 1)", () => {
        const block = 1_000_000;
        const localText = "<p>typed on the phone, never pushed</p>";
        const remoteText = "<p>typed on the desktop</p>";
        const noteId = createNoteWithText(localText);
        const localBlobId = String(noteRow(noteId).blobId);

        setPushCursor(block + 90); // lastSyncedPush = 90
        const pullStart = layDownWindow(block, [["notes", noteId, 100]]); // local row 100, start 150

        const remoteBlobId = "suConflictRemoteBlob";
        applyPull([
            { entityChange: buildEC({ entityName: "blobs", entityId: remoteBlobId }), entity: blobRow(remoteBlobId, encodeBase64(remoteText)) },
            { entityChange: buildEC({ entityId: noteId }), entity: rowWith(noteId, { title: "from-the-desktop", blobId: remoteBlobId }) }
        ], pullStart);

        // The remote change still wins: the note carries the other device's text and title.
        expect(noteTitle(noteId)).toBe("from-the-desktop");
        expect(noteRow(noteId).blobId).toBe(remoteBlobId);

        // ... and the version it replaced is one revision of the note, holding the phone's text -
        // the local blob, not the one that just arrived.
        const revisions = revisionsOf(noteId);
        expect(revisions).toHaveLength(1);
        expect(revisions[0].blobId).toBe(localBlobId);
        expect(textOf(String(revisions[0].blobId))).toBe(localText);
    });

    it("keeps no copy for the row this same pull wrote back (DoD 2)", () => {
        const block = 2_000_000;
        const noteId = createNoteWithText("<p>already on the server</p>");

        setPushCursor(block + 90);
        const pullStart = layDownWindow(block, [["notes", noteId, 80]]); // 80 < lastSyncedPush = 90

        // First delivery: the local row is at or below the push cursor, so nothing is kept, and the
        // pull writes its own row back one above its start (`putEntityChangeWithInstanceId`, with no
        // id of its own: 151 against a start of 150 in the task table's numbers).
        applyPull([{ entityChange: buildEC({ entityId: noteId, hash: "first" }), entity: rowWith(noteId, { title: "first-remote" }) }], pullStart);
        expect(changeIdOf("notes", noteId)).toBe(pullStart + 1);
        expect(revisionsOf(noteId)).toHaveLength(0);

        // A second change for the same note, still the same pull (same start). The local row is now
        // that write-back: above the start, so it can only be a row the pull itself wrote - even
        // though it is also above the push cursor, which is why the start is needed at all.
        applyPull([{ entityChange: buildEC({ entityId: noteId, hash: "second" }), entity: rowWith(noteId, { title: "second-remote" }) }], pullStart);

        expect(noteTitle(noteId)).toBe("second-remote");
        expect(revisionsOf(noteId)).toHaveLength(0);
    });

    it("keeps no copy for a local row that was already pushed (DoD 3)", () => {
        const block = 3_000_000;
        const noteId = createNoteWithText("<p>the server knows this text</p>");

        setPushCursor(block + 90); // lastSyncedPush = 90
        const pullStart = layDownWindow(block, [["notes", noteId, 80]]); // local row 80, already pushed

        applyPull([{ entityChange: buildEC({ entityId: noteId, hash: "remote" }), entity: rowWith(noteId, { title: "remote-title" }) }], pullStart);

        expect(noteTitle(noteId)).toBe("remote-title");
        expect(revisionsOf(noteId)).toHaveLength(0);
    });

    it("keeps nothing when the criterion is made false by data, and one with the same data intact (DoD 4)", () => {
        const block = 4_000_000;
        const reversedNoteId = createNoteWithText("<p>the note whose window is closed</p>");
        const controlNoteId = createNoteWithText("<p>the control note</p>");

        setPushCursor(block + 90);
        const pullStart = layDownWindow(block, [
            ["notes", reversedNoteId, 100],
            ["notes", controlNoteId, 110]
        ]);

        // The criterion made false by data, with no switch in the product: with a start of 0,
        // `localEC.id <= maxIdAtPullStart` can never hold, so nothing can be kept - on a note that
        // DoD 1's own numbers would have kept a copy of.
        applyPull([{ entityChange: buildEC({ entityId: reversedNoteId }), entity: rowWith(reversedNoteId, { title: "remote-reversed" }) }], 0);
        expect(noteTitle(reversedNoteId)).toBe("remote-reversed");
        expect(revisionsOf(reversedNoteId)).toHaveLength(0);

        // The control: the same pull and the same rows, the start left alone - one copy. Without it
        // the half above would pass just as well if this code never ran at all.
        applyPull([{ entityChange: buildEC({ entityId: controlNoteId }), entity: rowWith(controlNoteId, { title: "remote-control" }) }], pullStart);
        expect(revisionsOf(controlNoteId)).toHaveLength(1);
    });

    it("counts the pull's own start as inside the window, so the bound is <= and not < (ADR 0002)", () => {
        const block = 5_000_000;
        const noteId = createNoteWithText("<p>the newest local change when the pull began</p>");

        setPushCursor(block + 90);
        // The note's row *is* the pull's start: it was the newest change in the database when the
        // pull read `MAX(id)`. Written as `localEC.id < maxIdAtPullStart`, nothing is kept here -
        // which is the case the ADR's own v2 got wrong.
        pinChangeRow("notes", noteId, block + 150);
        const pullStart = maxEntityChangeId();
        expect(pullStart).toBe(block + 150);

        applyPull([{ entityChange: buildEC({ entityId: noteId }), entity: rowWith(noteId, { title: "remote" }) }], pullStart);

        expect(revisionsOf(noteId)).toHaveLength(1);
    });

    it("keeps no copy for an attribute or a branch, but does for a note in the same batch (DoD 5)", () => {
        const block = 6_000_000;
        const taggedNoteId = createNoteWithText("<p>tagged and placed</p>");
        const controlNoteId = createNoteWithText("<p>control note, same pull</p>");

        const { attributeId, branchId } = cls.init(() => {
            const note = becca.getNoteOrThrow(taggedNoteId);
            return {
                attributeId: note.addLabel("suConflictTag", "local-value").attributeId,
                branchId: getSql().getValue<string>("SELECT branchId FROM branches WHERE noteId = ? AND isDeleted = 0", [taggedNoteId])
            };
        });

        setPushCursor(block + 90);
        const pullStart = layDownWindow(block, [
            ["attributes", attributeId, 100],
            ["branches", branchId, 110],
            ["notes", controlNoteId, 120]
        ]);

        const attributeRow = getSql().getRow<EntityRow>("SELECT * FROM attributes WHERE attributeId = ?", [attributeId]);
        const branchRow = getSql().getRow<EntityRow>("SELECT * FROM branches WHERE branchId = ?", [branchId]);

        applyPull([
            { entityChange: buildEC({ entityName: "attributes", entityId: attributeId }), entity: { ...attributeRow, value: "remote-value" } as EntityRow },
            { entityChange: buildEC({ entityName: "branches", entityId: branchId }), entity: { ...branchRow, prefix: "remote-prefix" } as EntityRow },
            { entityChange: buildEC({ entityId: controlNoteId }), entity: rowWith(controlNoteId, { title: "remote-control" }) }
        ], pullStart);

        // Both changes take effect - a lost tag and a moved position are not worth a version, but
        // they are not refused either.
        expect(getSql().getValue("SELECT value FROM attributes WHERE attributeId = ?", [attributeId])).toBe("remote-value");
        expect(getSql().getValue("SELECT prefix FROM branches WHERE branchId = ?", [branchId])).toBe("remote-prefix");

        expect(revisionsOf(taggedNoteId)).toHaveLength(0);
        // The control: the same pull, same window, a `notes` row - one copy. Without it this case
        // would pass just as well if the whole feature never ran.
        expect(revisionsOf(controlNoteId)).toHaveLength(1);
    });

    it("gives the copy the conflict source and a description of its own (DoD 6, source and text)", () => {
        const block = 7_000_000;
        const noteId = createNoteWithText("<p>local</p>");

        setPushCursor(block + 90);
        const pullStart = layDownWindow(block, [["notes", noteId, 100]]);
        applyPull([{ entityChange: buildEC({ entityId: noteId }), entity: rowWith(noteId, { title: "remote" }) }], pullStart);

        const [revision] = revisionsOf(noteId);
        // `BNote.saveRevision` defaults `source` to `"auto"`, which the version history shows as an
        // automatic snapshot - the copy is not one.
        expect(revision.source).toBe("conflict");
        // `description` is the server-side key's text, not the unsaved-draft key's.
        expect(revision.description).toBe(t("revisions.conflict_description"));
        expect(revision.description).toBeTruthy();
        expect(revision.description).not.toBe(t("revisions.draft_description"));
    });

    it("names the copy in the version history, in both translation file sets (DoD 6, title)", () => {
        // The history titles an entry by `t("revisions.source_description_" + source)`
        // (`widgets/dialogs/revisions.tsx`), so the new source needs that key in the client
        // translations - and it must not resolve to the automatic snapshot's title, which is what
        // the copy would be called without it.
        const titles = revisionEntriesIn("apps/client/src/translations", "translation.json", "source_description_conflict");
        expect(Object.keys(titles)).toHaveLength(7);
        for (const [language, title] of Object.entries(titles)) {
            expect(title.trim(), language).not.toBe("");
        }

        const automaticTitles = revisionEntriesIn("apps/client/src/translations", "translation.json", "source_description_auto");
        for (const [language, title] of Object.entries(titles)) {
            expect(title, language).not.toBe(automaticTitles[language]);
        }

        // The version's own description text is the server's, in the languages that carry the
        // unsaved-draft description already (8 of them; the rest fall back).
        const descriptions = revisionEntriesIn("apps/server/src/assets/translations", "server.json", "conflict_description");
        expect(Object.keys(descriptions)).toHaveLength(8);
        for (const [language, description] of Object.entries(descriptions)) {
            expect(description.trim(), language).not.toBe("");
        }
        expect(descriptions.en).not.toBe(revisionEntriesIn("apps/server/src/assets/translations", "server.json", "draft_description").en);
    });

    it("saves one copy for a replaced note, and the copy's own rows trigger nothing (DoD 7)", () => {
        const block = 8_000_000;
        const localText = "<p>phone text</p>";
        const noteId = createNoteWithText(localText);

        setPushCursor(block + 90);
        const pullStart = layDownWindow(block, [["notes", noteId, 100]]);

        // A real pull of an edited note carries two changes for it: the new text as a `blobs` row,
        // and the note's own row. Both are whitelisted entities that point at this note, and the
        // answer is one copy, not two.
        const remoteBlobId = "suConflictRecursionBlob";
        applyPull([
            { entityChange: buildEC({ entityName: "blobs", entityId: remoteBlobId }), entity: blobRow(remoteBlobId, encodeBase64("<p>desktop text</p>")) },
            { entityChange: buildEC({ entityId: noteId }), entity: rowWith(noteId, { blobId: remoteBlobId }) }
        ], pullStart);

        const revisions = revisionsOf(noteId);
        expect(revisions).toHaveLength(1);

        // The copy is a synced entity of its own, so the next push carries it to the other device.
        expect(changeIdOf("revisions", String(revisions[0].revisionId))).toBeGreaterThan(pullStart);

        // ... and a later pull that brings that same blob back finds no note whose text it is, so
        // the copy's own `blobs` row cannot become a version of a version.
        const laterPullStart = maxEntityChangeId();
        applyPull([
            { entityChange: buildEC({ entityName: "blobs", entityId: String(revisions[0].blobId), hash: "su-copy-again" }), entity: blobRow(String(revisions[0].blobId), encodeBase64(localText)) }
        ], laterPullStart);

        expect(revisionsOf(noteId)).toHaveLength(1);
    });

    it("keeps no copy when the remote change is an erase (not in the DoD: a copy is only kept before an overwrite)", () => {
        const block = 9_000_000;
        const noteId = createNoteWithText("<p>erased on the other device</p>");

        setPushCursor(block + 90);
        const pullStart = layDownWindow(block, [["notes", noteId, 100]]);

        applyPull([{ entityChange: buildEC({ entityId: noteId, isErased: true }), entity: undefined }], pullStart);

        expect(getSql().getRowOrNull("SELECT 1 FROM notes WHERE noteId = ?", [noteId])).toBeNull();
        expect(revisionsOf(noteId)).toHaveLength(0);
    });

    it("applies the change and logs it when the copy cannot be saved (DoD 11)", () => {
        const block = 10_000_000;
        const noteId = createNoteWithText("<p>local</p>");

        setPushCursor(block + 90);
        const pullStart = layDownWindow(block, [["notes", noteId, 100]]);

        vi.spyOn(BNote.prototype, "saveRevision").mockImplementation(() => {
            throw new Error("su-disk-full");
        });
        const errorSpy = vi.spyOn(getLog(), "error").mockImplementation(() => {});

        // Saving the copy is not allowed to hold the note hostage: the overwrite still happens.
        expect(() => applyPull([
            { entityChange: buildEC({ entityId: noteId }), entity: rowWith(noteId, { title: "remote-after-failure" }) }
        ], pullStart)).not.toThrow();

        expect(noteTitle(noteId)).toBe("remote-after-failure");
        expect(changeIdOf("notes", noteId)).toBe(pullStart + 1);
        expect(revisionsOf(noteId)).toHaveLength(0);
        expect(errorSpy.mock.calls.map((call) => String(call[0])).join("\n")).toContain("su-disk-full");
    });

    it("keeps no copy when the caller passes no pull start, as the server does (not in the DoD: the caller hands no start in)", () => {
        const block = 11_000_000;
        const noteId = createNoteWithText("<p>local</p>");

        setPushCursor(block + 90);
        layDownWindow(block, [["notes", noteId, 100]]); // the same window as DoD 1

        // `updateEntities`' third argument is optional and `routes/api/sync.ts` leaves it out: the
        // server applies the changes of the other instances and keeps no history of them.
        apply([{ entityChange: buildEC({ entityId: noteId }), entity: rowWith(noteId, { title: "applied-on-the-server" }) }]);

        expect(noteTitle(noteId)).toBe("applied-on-the-server");
        expect(revisionsOf(noteId)).toHaveLength(0);
    });

    it("keeps the copies inside the note's snapshot limit once named snapshots are counted (DoD 9, setting off)", () => {
        const block = 12_000_000;
        const limit = 3;
        const noteId = createNoteWithText("<p>phone draft, before the first overwrite</p>");

        // `revisionIgnoreNamedSnapshots` off: a revision with a description counts towards the
        // number to keep and can be pushed out - the state this DoD item is about.
        cls.init(() => {
            optionService.setOption("revisionSnapshotNumberLimit", String(limit));
            optionService.setOption("revisionIgnoreNamedSnapshots", "false");
        });

        setPushCursor(block + 90);
        const pullStart = layDownWindow(block, [["notes", noteId, 100]]);
        const replaced = overwriteFromAnotherDevice(noteId, block, pullStart, limit + 3);

        const kept = revisionsOf(noteId).map((revision) => textOf(String(revision.blobId)));
        expect(kept).toHaveLength(limit);
        expect(kept).toContain(replaced[replaced.length - 1]);
        // The oldest one is the version that was squeezed out.
        expect(kept).not.toContain(replaced[0]);
    });

    it("lets the copies past the snapshot limit while named snapshots are exempt (DoD 9, the default)", () => {
        const block = 13_000_000;
        const limit = 3;
        const noteId = createNoteWithText("<p>phone draft, before the first overwrite</p>");

        // The shipped default (`revisionIgnoreNamedSnapshots = "true"`) treats every revision with a
        // description as a snapshot the user named, and leaves those alone - neither erasing them
        // nor counting them. A copy carries `revisions.conflict_description` by requirement (DoD 6),
        // so under the default configuration N+3 conflicts leave N+3 versions. That is the known
        // boundary the task table records, so this case asserts it rather than skipping it: reading
        // the number here is what tells a future change to the erasing rule that it moved.
        cls.init(() => {
            optionService.setOption("revisionSnapshotNumberLimit", String(limit));
            optionService.setOption("revisionIgnoreNamedSnapshots", "true");
        });

        setPushCursor(block + 90);
        const pullStart = layDownWindow(block, [["notes", noteId, 100]]);
        overwriteFromAnotherDevice(noteId, block, pullStart, limit + 3);

        const kept = revisionsOf(noteId);
        expect(kept).toHaveLength(limit + 3);
        // ... and it is the description that exempts them, not a missing limit.
        for (const revision of kept) {
            expect(revision.description).toBe(t("revisions.conflict_description"));
        }
    });

    // ---------------------------------------------------------------------------------------------
    // DoD 12 - 14 (v17, from the M2 security review): the two cases where a copy would be a way
    // around the passphrase, and the case where one body is shared by several notes.
    //
    // Each of the three is read twice: once as the behaviour the item asks for, and once with the
    // one input that guard looks at flipped - the copy that then appears (or the `saveRevision` call
    // that then happens) is what the guard exists to stop. That second reading is the pair the task
    // row asks for ("不存 / 去掉判断就存"); a runnable "delete the guard" half cannot be kept in this
    // file, because a spec that edits the product on every run is not a spec.
    // ---------------------------------------------------------------------------------------------

    it("keeps no copy when the change that replaces the note is the one that protects it (DoD 12)", () => {
        const block = 14_000_000;
        const noteId = createNoteWithText("<p>typed on the phone, still in the clear</p>");

        setPushCursor(block + 90); // lastSyncedPush = 90
        const pullStart = layDownWindow(block, [["notes", noteId, 100]]); // local row 100, start 150
        const infoSpy = vi.spyOn(getLog(), "info").mockImplementation(() => {});

        // The arriving row is the protect action itself: `isProtected = 1` for a note that is in the
        // clear on this device, and whose local version no push has sent yet.
        applyPull([
            { entityChange: buildEC({ entityId: noteId }), entity: rowWith(noteId, { isProtected: 1, title: "protected-by-the-other-device" }) }
        ], pullStart);

        // The overwrite still happens - the note is protected here afterwards.
        expect(isProtectedColumn(noteId)).toBe(1);
        expect(noteTitle(noteId)).toBe("protected-by-the-other-device");

        // ... and the version it replaced is NOT kept. A copy written now would be an
        // `isProtected = 0` revision whose blob holds the text in the clear, while the note it
        // belongs to ends up encrypted - and nothing would ever encrypt that copy afterwards.
        expect(revisionsOf(noteId)).toHaveLength(0);
        expect(loggedText(infoSpy)).toContain("is being protected");
    });

    it("keeps exactly that copy when the arrival does not protect anything, so the case above is not vacuous (DoD 12, the pair)", () => {
        const block = 14_100_000;
        const noteId = createNoteWithText("<p>typed on the phone, still in the clear</p>");

        setPushCursor(block + 90);
        const pullStart = layDownWindow(block, [["notes", noteId, 100]]);

        // One bit over from the case above: the same window, the same unpushed local row, and the
        // arriving row replaces the note without protecting it. The copy is kept - with
        // `isProtected = 0`, which is exactly the entry the guard in the case above suppresses.
        applyPull([
            { entityChange: buildEC({ entityId: noteId }), entity: rowWith(noteId, { isProtected: 0, title: "from-the-desktop" }) }
        ], pullStart);

        const revisions = revisionsOf(noteId);
        expect(revisions).toHaveLength(1);
        expect(Number(revisions[0].isProtected)).toBe(0);
        expect(textOf(String(revisions[0].blobId))).toBe("<p>typed on the phone, still in the clear</p>");
    });

    it("still asks for the copy when the note was protected on both sides, so protection alone is not a reason to skip (DoD 12, the other direction)", () => {
        const block = 14_200_000;
        const noteId = createNoteWithText("<p>a protected note's text</p>");
        makeProtected(noteId);

        setPushCursor(block + 90);
        const pullStart = layDownWindow(block, [["notes", noteId, 100]]);
        // The session is open in this case, so a copy would be written as ciphertext - which is why
        // dropping it here would be losing a version for nothing.
        vi.spyOn(protectedSessionService, "isProtectedSessionAvailable").mockReturnValue(true);
        const saveSpy = vi.spyOn(BNote.prototype, "saveRevision").mockImplementation(() => ({}) as never);

        applyPull([
            { entityChange: buildEC({ entityId: noteId }), entity: rowWith(noteId, { isProtected: 1, title: "replaced-while-protected" }) }
        ], pullStart);

        expect(isProtectedColumn(noteId)).toBe(1);
        // The protection did not *change* here, so it is not the protect action: the copy is asked for.
        expect(saveSpy).toHaveBeenCalledTimes(1);
        expect(saveSpy).toHaveBeenCalledWith(expect.objectContaining({ source: "conflict" }));
    });

    it("keeps one copy for the several notes that share one body, and one copy of an attachment (DoD 13)", () => {
        const block = 15_000_000;
        const shared = "<p>one paragraph, kept in two notes</p>";
        const firstNoteId = createNoteWithText(shared);
        const secondNoteId = createNoteWithText(shared);
        const sharedBlobId = blobIdOf(firstNoteId);

        // The premise, asserted so this cannot quietly become a one-note case: the two notes really
        // do point at one blob (bodies are content-addressed).
        expect(blobIdOf(secondNoteId)).toBe(sharedBlobId);
        addAttachment(firstNoteId, "shared-first.txt");
        addAttachment(secondNoteId, "shared-second.txt");
        // Each note owns one portable attachment, so "one copy" and "a copy per note" are two
        // different numbers here rather than the same one twice.
        expect(attachmentCopiesUnder(firstNoteId) + attachmentCopiesUnder(secondNoteId)).toBe(2);

        setPushCursor(block + 90);
        const pullStart = layDownWindow(block, [["blobs", sharedBlobId, 100]]);

        // One arriving change, for the body both notes are built from: two notes are about to lose
        // the text, and one copy of it is enough to keep it.
        applyPull([
            { entityChange: buildEC({ entityName: "blobs", entityId: sharedBlobId, hash: "shared-body-remote" }), entity: blobRow(sharedBlobId, encodeBase64("<p>rewritten on the desktop</p>")) }
        ], pullStart);

        const copies = [...revisionsOf(firstNoteId), ...revisionsOf(secondNoteId)];
        expect(copies).toHaveLength(1);

        // ... and the attachments are one copy of one note's, not one set per note: each note had
        // one, so a copy per note would leave two rows under two revisions.
        expect(attachmentCopiesUnder(String(copies[0].revisionId))).toBe(1);

        // The copy is content-addressed onto the very blob the arriving change replaces, so the row
        // it keeps is the row that was just overwritten: the count above holds, the text does not.
        // Only a `blobs` row for a blobId this device already holds can do that (ids are content
        // hashes, so no well-behaved peer sends it), which is why this is reported rather than
        // asserted as wanted behaviour - see the note beside this case in the phase report.
        expect(String(copies[0].blobId)).toBe(sharedBlobId);
    });

    it("skips the copy of a protected note while no protected session is open, and applies the change anyway (DoD 14)", () => {
        const block = 16_000_000;
        const noteId = createNoteWithText("<p>a protected note's text</p>");
        makeProtected(noteId);

        setPushCursor(block + 90);
        const pullStart = layDownWindow(block, [["notes", noteId, 100]]);
        const infoSpy = vi.spyOn(getLog(), "info").mockImplementation(() => {});
        const saveSpy = vi.spyOn(BNote.prototype, "saveRevision");
        // No passphrase entered on this device: reading or writing the note's text would throw -
        // and a throw here rolls back a nested transaction, which makes the whole becca reload.
        vi.spyOn(protectedSessionService, "isProtectedSessionAvailable").mockReturnValue(false);

        expect(() => applyPull([
            { entityChange: buildEC({ entityId: noteId }), entity: rowWith(noteId, { isProtected: 1, title: "replaced-while-locked" }) }
        ], pullStart)).not.toThrow();

        // Nothing went near the content, and the overwrite it was protecting still landed.
        expect(saveSpy).not.toHaveBeenCalled();
        expect(revisionsOf(noteId)).toHaveLength(0);
        expect(noteTitle(noteId)).toBe("replaced-while-locked");
        expect(isProtectedColumn(noteId)).toBe(1);
        expect(loggedText(infoSpy)).toContain("no protected session is open");
    });

    it("asks for that copy as soon as a session is open, which is what the case above declines to do (DoD 14, the pair)", () => {
        const block = 16_100_000;
        const noteId = createNoteWithText("<p>a protected note's text</p>");
        makeProtected(noteId);

        setPushCursor(block + 90);
        const pullStart = layDownWindow(block, [["notes", noteId, 100]]);
        vi.spyOn(protectedSessionService, "isProtectedSessionAvailable").mockReturnValue(true);
        const saveSpy = vi.spyOn(BNote.prototype, "saveRevision").mockImplementation(() => ({}) as never);

        applyPull([
            { entityChange: buildEC({ entityId: noteId }), entity: rowWith(noteId, { isProtected: 1, title: "replaced-while-unlocked" }) }
        ], pullStart);

        // The only thing that changed is the session: the same note, the same overwrite, and the
        // copy is asked for - so the guard above is the session, not something else.
        expect(saveSpy).toHaveBeenCalledTimes(1);
        expect(noteTitle(noteId)).toBe("replaced-while-unlocked");
    });
});

function entityChangeCount(entityName: string, entityId?: string): number {
    return entityId === undefined
        ? getSql().getValue<number>("SELECT COUNT(*) FROM entity_changes WHERE entityName = ?", [entityName]) ?? 0
        : getSql().getValue<number>("SELECT COUNT(*) FROM entity_changes WHERE entityName = ? AND entityId = ?", [entityName, entityId]) ?? 0;
}

function localChangeId(entityName: string, entityId: string): string {
    return getSql().getValue<string>("SELECT changeId FROM entity_changes WHERE entityName = ? AND entityId = ?", [entityName, entityId]) ?? "";
}

function localDateChanged(entityName: string, entityId: string): string {
    return getSql().getValue<string>("SELECT utcDateChanged FROM entity_changes WHERE entityName = ? AND entityId = ?", [entityName, entityId]) ?? "";
}

function maxEntityChangeId(): number {
    return getSql().getValue<number>("SELECT COALESCE(MAX(id), 0) FROM entity_changes") ?? 0;
}

/** Whether the entity's change was written after `id`, which is what puts it in the next push. */
function requeuedSince(id: number, entityName: string, entityId: string): boolean {
    return !!getSql().getValue("SELECT 1 FROM entity_changes WHERE entityName = ? AND entityId = ? AND id > ?", [entityName, entityId, id]);
}

function blobRow(blobId: string, content: string | null): EntityRow {
    const now = dateUtils.utcNowDateTime();
    return { blobId, content, dateModified: now, utcDateModified: now } as unknown as EntityRow;
}

// ---------------------------------------------------------------------------------------------
// T-02 / ADR 0002 helpers
// ---------------------------------------------------------------------------------------------

let conflictNoteCounter = 0;

/** A note carrying `content`, created the way the application creates one. */
function createNoteWithText(content: string): string {
    conflictNoteCounter++;
    return cls.init(() => notes.createNewNote({
        parentNoteId: "root",
        title: `su-conflict-${conflictNoteCounter}`,
        content,
        type: "text"
    }).note.noteId);
}

/** A pull of one batch: the client passes the `MAX(id)` it read before the batch. */
function applyPull(records: EntityChangeRecord[], maxIdAtPullStart: number, instanceId = "remoteInst") {
    return cls.init(() => syncUpdateService.updateEntities(records, instanceId, maxIdAtPullStart));
}

/** The push cursor, which is where the criterion's lower bound comes from. */
function setPushCursor(id: number) {
    cls.init(() => optionService.setOption("lastSyncedPush", String(id)));
}

/** The `id` of an entity's own row in `entity_changes` (one row per entity, replaced on every write). */
function changeIdOf(entityName: string, entityId: string): number {
    return getSql().getValue<number>("SELECT id FROM entity_changes WHERE entityName = ? AND entityId = ?", [entityName, entityId]);
}

/** Moves an entity's change row to `id`, which is how a case lays the criterion's numbers down. */
function pinChangeRow(entityName: string, entityId: string, id: number) {
    cls.init(() => getSql().execute("UPDATE entity_changes SET id = ? WHERE entityName = ? AND entityId = ?", [id, entityName, entityId]));
    expect(changeIdOf(entityName, entityId), `no entity_changes row for ${entityName}/${entityId}`).toBe(id);
}

/**
 * Lays the criterion's numbers down and returns the pull's start.
 *
 * `entity_changes.id` is a primary key and the fixture this suite loads already holds ids up to
 * 6940, so the task table's 80 / 90 / 100 / 150 / 151 cannot be written literally. Each case takes
 * a block of a million and lays the same five numbers inside it - `block + 100` is the task table's
 * `100` - and what the assertions read is the inequality, never the offset.
 *
 * The start is not a number invented here: a second note's row is pinned just above the rows given,
 * so `MAX(id)` really is the start, the way `pullChangeBatches` reads it, and the row a pull writes
 * back lands one above it - the task table's 151 against 150.
 */
function layDownWindow(block: number, rows: [entityName: string, entityId: string, offset: number][], pullStartOffset = 150): number {
    // Created first, so the rows it needs for itself (`branches`, `blobs`) stay below the block and
    // every id inside the block is free for the case that asked for it.
    const newerNoteId = createNoteWithText("<p>a note edited just after this one</p>");

    for (const [entityName, entityId, offset] of rows) {
        pinChangeRow(entityName, entityId, block + offset);
    }
    pinChangeRow("notes", newerNoteId, block + pullStartOffset);

    const pullStart = maxEntityChangeId();
    expect(pullStart).toBe(block + pullStartOffset);

    return pullStart;
}

/** The note's versions, as the version history reads them. */
function revisionsOf(noteId: string): RevisionRow[] {
    return getSql().getRows<RevisionRow>("SELECT * FROM revisions WHERE noteId = ?", [noteId]);
}

/**
 * Replaces one version of `noteId` with a remote one `rounds` times, each round starting from a
 * local text that no push has sent. Returns the texts that were replaced, oldest first.
 */
function overwriteFromAnotherDevice(noteId: string, block: number, pullStart: number, rounds: number): string[] {
    const replaced: string[] = [];

    for (let round = 0; round < rounds; round++) {
        const text = `<p>phone draft ${round}</p>`;
        replaced.push(text);
        cls.init(() => becca.getNoteOrThrow(noteId).setContent(text));
        // The row goes back to 100, the id it held before the previous round's overwrite replaced
        // it: every round has to start from a version of ours that no push has sent.
        pinChangeRow("notes", noteId, block + 100);
        applyPull([
            { entityChange: buildEC({ entityId: noteId, hash: `${noteId}-remote-${round}` }), entity: rowWith(noteId, { title: `remote-${round}` }) }
        ], pullStart);
    }

    return replaced;
}

/** The text stored in a blob, which is how a copy's content is read back. */
function textOf(blobId: string): string {
    const content = getSql().getValue<string | Uint8Array | Buffer>("SELECT content FROM blobs WHERE blobId = ?", [blobId]);

    if (typeof content === "string") {
        return content;
    }

    return content ? Buffer.from(content).toString() : "";
}

/** The `isProtected` flag of a note's own row, read by name: `EntityRow` does not carry it. */
function isProtectedColumn(noteId: string): number {
    return Number(getSql().getValue<number>("SELECT isProtected FROM notes WHERE noteId = ?", [noteId]));
}

/**
 * Makes a note *say* "protected" to the code that copies versions - its row and becca's copy of it
 * together. The text in this fixture is never actually encrypted (a passphrase is not something a
 * case can type in), which is why the cases around it pin the decision, with a spy on
 * `saveRevision`, rather than the ciphertext a real protected note would produce.
 */
function makeProtected(noteId: string) {
    cls.init(() => {
        getSql().execute("UPDATE notes SET isProtected = 1 WHERE noteId = ?", [noteId]);
        becca.getNoteOrThrow(noteId).isProtected = true;
    });
}

/** The blob a note's text is stored in - the entity a `blobs` change arrives for. */
function blobIdOf(noteId: string): string {
    return String(noteRow(noteId).blobId);
}

/** One portable attachment on a note, which a kept copy of that note then copies in turn. */
function addAttachment(noteId: string, title: string) {
    cls.init(() => {
        const attachment = new BAttachment({ ownerId: noteId, role: "file", mime: "text/plain", title, isProtected: false });
        attachment.save();
        attachment.setContent(title, { forceSave: true });
    });
}

/** The attachment copies one revision holds: one row per attachment of the note it was taken from. */
function attachmentCopiesUnder(ownerId: string): number {
    return getSql().getValue<number>("SELECT COUNT(1) FROM attachments WHERE ownerId = ?", [ownerId]) ?? 0;
}

/** Everything the log was told, as one string, so a case can look for the line it expects. */
function loggedText(spy: { mock: { calls: unknown[][] } }) {
    return spy.mock.calls.map((call) => String(call[0])).join("\n");
}

const SPEC_DIR = dirname(fileURLToPath(import.meta.url));
const WEB_ROOT = join(SPEC_DIR, "../../../..");

/**
 * The `revisions.<key>` text of every language of one translation file set, keyed by language.
 *
 * The two file sets are read from disk rather than through `t()`: the standalone test harness
 * initialises i18next with the server's `en` resources only, so the client's history titles are not
 * reachable from a spec that runs here.
 */
function revisionEntriesIn(directory: string, file: string, key: string): Record<string, string> {
    const root = join(WEB_ROOT, directory);
    const entries: Record<string, string> = {};

    for (const language of readdirSync(root)) {
        const path = join(root, language, file);
        if (!existsSync(path)) {
            continue;
        }

        const revisions = (JSON.parse(readFileSync(path, "utf-8")) as { revisions?: Record<string, string> }).revisions ?? {};
        if (revisions[key] !== undefined) {
            entries[language] = revisions[key];
        }
    }

    return entries;
}
