import type { EntityChange, EntityChangeRecord, EntityRow } from "@triliumnext/commons";
import { t } from "i18next";

import blobService from "./blob.js";
import entityChangesService from "./entity_changes.js";
import { getLog } from "./log.js";
import optionService from "./options.js";
import protectedSessionService from "./protected_session.js";
import { getSql } from "./sql/index.js";
import ws from "./ws.js";
import { default as eventService } from "./events.js";
import becca from "../becca/becca.js";
import entity_constructor from "../becca/entity_constructor.js";
import { decodeBase64, decodeBase64Into } from "./utils/binary.js";
import dateUtils from "./utils/date.js";

interface UpdateContext {
    alreadyErased: number;
    erased: number;
    updated: Record<string, string[]>;
    /** What the pull applying these changes knows about itself; absent when a server applies them. */
    pull?: PullContext;
}

/**
 * The two numbers that tell a local change of ours from one that this pull itself wrote back
 * (design/adr/0002-conflict-keeps-a-copy.md, condition 1).
 */
interface PullContext {
    /** `SELECT MAX(id) FROM entity_changes` at the moment this pull started. */
    maxIdAtPullStart: number;
    /** The push cursor: a local change with an id at or below it is already on the server. */
    lastSyncedPush: number;
}

/**
 * Applies the changes a peer sent.
 *
 * `maxIdAtPullStart` is the pull's own starting point (`MAX(id) FROM entity_changes` taken once,
 * before the first batch), and only a client pull has one: the server-side caller
 * (`routes/api/sync.ts`) applies changes for the other instances and must never keep a copy of
 * them, so it leaves the argument out and that is also how the code reads "no copies from here".
 */
function updateEntities(entityChanges: EntityChangeRecord[], instanceId: string, maxIdAtPullStart?: number) {
    if (entityChanges.length === 0) {
        return;
    }

    let atLeastOnePullApplied = false;
    const updateContext = {
        updated: {},
        alreadyUpdated: 0,
        erased: 0,
        alreadyErased: 0,
        pull: maxIdAtPullStart === undefined
            ? undefined
            : {
                maxIdAtPullStart,
                lastSyncedPush: getLastSyncedPush()
            }
    };

    for (const { entityChange, entity } of entityChanges) {
        const changeAppliedAlready = entityChange.changeId && !!getSql().getValue("SELECT 1 FROM entity_changes WHERE changeId = ?", [entityChange.changeId]);

        if (changeAppliedAlready) {
            updateContext.alreadyUpdated++;

            continue;
        }

        if (!atLeastOnePullApplied) {
            // avoid spamming and send only for first
            ws.syncPullInProgress();

            atLeastOnePullApplied = true;
        }

        updateEntity(entityChange, entity, instanceId, updateContext);
    }

    logUpdateContext(updateContext);
}

function updateEntity(remoteEC: EntityChange, remoteEntityRow: EntityRow | undefined, instanceId: string, updateContext: UpdateContext) {
    if (!remoteEntityRow && remoteEC.entityName === "options") {
        return; // can be undefined for options with isSynced=false
    }

    if (remoteEC.entityName !== "note_reordering" && !entity_constructor.isEntityName(remoteEC.entityName)) {
        getLog().error(`Skipping a synced change of unknown entity '${remoteEC.entityName}'.`);
        return;
    }

    const updated = remoteEC.entityName === "note_reordering"
        ? updateNoteReordering(remoteEC, remoteEntityRow, instanceId)
        : updateNormalEntity(remoteEC, remoteEntityRow, instanceId, updateContext);

    if (updated) {
        // An erase carries no row, so becca learns of it as a deletion.
        if (remoteEC.isErased || remoteEntityRow?.isDeleted) {
            eventService.emit(eventService.ENTITY_DELETE_SYNCED, {
                entityName: remoteEC.entityName,
                entityId: remoteEC.entityId
            });
        } else {
            eventService.emit(eventService.ENTITY_CHANGE_SYNCED, {
                entityName: remoteEC.entityName,
                entityRow: remoteEntityRow
            });
        }
    }
}

function updateNormalEntity(incomingEC: EntityChange, remoteEntityRow: EntityRow | undefined, instanceId: string, updateContext: UpdateContext) {
    // A change dated later than now was written while a clock ran ahead, so its real age is
    // unknown: an incoming one is stored as now, and a local one loses the conflict.
    const now = dateUtils.utcNowDateTime();
    const remoteEC = incomingEC.utcDateChanged && incomingEC.utcDateChanged > now
        ? { ...incomingEC, utcDateChanged: now }
        : incomingEC;
    const localEC = getSql().getRow<EntityChange | undefined>(/*sql*/`SELECT * FROM entity_changes WHERE entityName = ? AND entityId = ?`, [remoteEC.entityName, remoteEC.entityId]);
    const localECIsFromTheFuture = !!localEC?.utcDateChanged && localEC.utcDateChanged > now;
    const localECIsOlderOrSameAsRemote = localEC && (localECIsFromTheFuture
        || (localEC.utcDateChanged && remoteEC.utcDateChanged && localEC.utcDateChanged <= remoteEC.utcDateChanged));

    if (!localEC || localECIsOlderOrSameAsRemote) {
        if (remoteEC.isErased) {
            if (localEC?.isErased) {
                eraseEntity(remoteEC); // make sure it's erased anyway
                updateContext.alreadyErased++;
            } else {
                eraseEntity(remoteEC);
                updateContext.erased++;
            }
        } else {
            if (!remoteEntityRow) {
                throw new Error(`Empty entity row for: ${JSON.stringify(remoteEC)}`);
            }

            const columns = getColumns(remoteEC.entityName);
            const unknownColumns = Object.keys(remoteEntityRow).filter((column) => !columns.has(column));
            if (unknownColumns.length > 0) {
                getLog().error(`Skipping a synced change of ${remoteEC.entityName} '${remoteEC.entityId}' with unknown columns ${JSON.stringify(unknownColumns)}.`);
                return false;
            }

            if (isStubOfLocalBlob(remoteEC, remoteEntityRow)) {
                getLog().info(`Keeping the content of blob '${remoteEC.entityId}', which a synced change would have emptied.`);
                return false;
            }

            preProcessContent(remoteEC, remoteEntityRow);

            // The change is going to take effect and the local row is about to be gone. If that row
            // holds text of ours that no push has sent yet, it is saved as a version of its note
            // first, so that losing the conflict is not losing the work (ADR 0002, option A).
            keepReplacedVersion(remoteEC, remoteEntityRow, localEC, updateContext);

            getSql().replace(remoteEC.entityName, remoteEntityRow);

            updateContext.updated[remoteEC.entityName] = updateContext.updated[remoteEC.entityName] || [];
            updateContext.updated[remoteEC.entityName].push(remoteEC.entityId);
        }

        entityChangesService.putEntityChangeWithInstanceId(remoteEC, instanceId);

        return true;
    } else if ((localEC.hash !== remoteEC.hash || localEC.isErased !== remoteEC.isErased) && !localECIsOlderOrSameAsRemote) {
        // the change on our side is newer than on the other side, so the other side should update
        entityChangesService.putEntityChangeForOtherInstances(localEC);
        requeueOwnBlobIfRemoteLacksIt(remoteEC, remoteEntityRow);

        return false;
    }

    return false;
}

/**
 * The entities whose conflict keeps a copy of the version it replaces (ADR 0002 condition 2): the
 * text of a note, and the `notes` row that carries its title. Labels, positions and attachment rows
 * are deliberately left out - a tag that loses a conflict is one tag less and a position is a place
 * that moved, and keeping a version for either would fill the history of every note that two
 * devices touched, which is the noise the ADR refuses.
 */
const CONFLICT_COPY_ENTITIES: ReadonlySet<string> = new Set(["notes", "blobs"]);

/**
 * Saves the local version of an entity as a revision of its note, before a change from another
 * device overwrites it (ADR 0002, option A). Nothing is saved unless all three of these hold:
 *
 *  - the change is being applied by a pull (`maxIdAtPullStart` is known) - a server applying
 *    changes for its clients keeps no history of them;
 *  - the entity is one whose loss is losing text ({@link CONFLICT_COPY_ENTITIES});
 *  - the local row is a change of ours that was never pushed ({@link isOwnUnpushedChange}), which is
 *    what tells "text that only exists here" from "the state the server already knows about".
 *
 * And nothing is saved in the two cases where a copy would be a way around the passphrase - see
 * {@link isBeingProtected} and {@link canBeReadNow}. Those skip silently (one line of log): a copy
 * that is not kept is a version lost, while a copy kept in the clear is a secret leaked.
 *
 * At most one copy per arriving change, however many notes it touches: notes can share one blob (the
 * same text in several places), and a copy per note would write the same text into the history of
 * each of them, with the attachments duplicated for every one. One copy is enough to keep the text,
 * because the text is what was about to be lost.
 *
 * A copy that cannot be saved is logged and the change is applied anyway: the note being synced
 * must not be held hostage by its own history (the same principle as the offline draft of T-01).
 */
function keepReplacedVersion(remoteEC: EntityChange, remoteEntityRow: EntityRow | undefined, localEC: EntityChange | undefined, updateContext: UpdateContext) {
    const pull = updateContext.pull;
    if (!pull || !localEC || !CONFLICT_COPY_ENTITIES.has(remoteEC.entityName)) {
        return;
    }

    if (!isOwnUnpushedChange(localEC, pull)) {
        return;
    }

    let kept = false;

    try {
        for (const noteId of noteIdsOf(remoteEC)) {
            if (kept) {
                break;
            }

            // The note is held by becca, which this same code path keeps in step with the rows; a
            // note it does not hold (an initial sync that started before becca was loaded) has no
            // content to copy, and asking for it would fail the whole pull for no gain.
            const note = becca.getNote(noteId);
            if (!note) {
                continue;
            }

            if (isBeingProtected(remoteEC, remoteEntityRow, note.isProtected)) {
                getLog().info(`The note '${noteId}' is being protected by the change that replaces it, so its local version is not kept: a copy written now would hold the text in the clear and nothing would ever encrypt it afterwards.`);
                continue;
            }

            if (!canBeReadNow(note.isProtected)) {
                getLog().info(`The protected note '${noteId}' has its version replaced while no protected session is open, so its local version is not kept: its text cannot be read or written now.`);
                continue;
            }

            note.saveRevision({
                // A source of its own, not `saveRevision`'s default `"auto"`: the version history
                // names an entry by `t("revisions.source_description_" + source)`, so a copy left as
                // `auto` would be shown to the user as an automatic snapshot - and this one is not
                // (ADR 0002 condition 3: it says "another device replaced this", not "saved on a
                // timer"). The icon stays the generic one; `REVISION_SOURCE_ICONS` has no entry.
                source: "conflict",
                description: t("revisions.conflict_description")
            });

            kept = true;
        }
    } catch (e) {
        getLog().error(`Cannot keep the version that ${remoteEC.entityName} '${remoteEC.entityId}' is replacing: ${e instanceof Error ? e.message : String(e)}`);
    }
}

/**
 * Whether this change is the one that makes the note protected, taken from the row that is about to
 * be applied and from the protection state the copy would be written with (the local one, from
 * before the change).
 *
 * Such a copy could only be written as it is unprotected now - a revision row with
 * `isProtected = 0` and a blob in the clear - while the note it belongs to ends up encrypted. The
 * protection action encrypts the revisions that exist at the moment it runs
 * (`services/notes.ts:502` -> `revisionService.protectRevisions`), and a revision that arrives
 * afterwards is never encrypted by anything: it would reach the sync server and every other device
 * readable without the passphrase. So the copy is not kept - losing one version is the price of not
 * leaking the note (the safe direction ADR 0002 condition 1 already asks for).
 *
 * The other direction is fine and is left alone: a note that is unprotected *now* arrives with an
 * encrypted copy only if it was protected before, and a copy written then is ciphertext.
 */
function isBeingProtected(remoteEC: EntityChange, remoteEntityRow: EntityRow | undefined, isNoteProtectedNow: boolean | undefined) {
    return remoteEC.entityName === "notes"
        && isProtectedRow(remoteEntityRow)
        && !isNoteProtectedNow;
}

/**
 * Whether the content of a note can be read and written right now. `_setContent` refuses to work on
 * a protected entity without a protected session (`Cannot update content of blob since protected
 * session is not available.`), and the refusal comes from inside `saveRevision`'s own transaction:
 * a rollback there makes the caller reload the whole becca (`apps/server/src/core_init.ts:62-74`),
 * which is far too much work - and far too good an amplification - for a copy nobody asked for.
 */
function canBeReadNow(isProtected: boolean | undefined) {
    return !isProtected || protectedSessionService.isProtectedSessionAvailable();
}

/**
 * Whether such a row says its entity is protected. `EntityRow` names only the columns sync reads
 * for every entity, so the flag is read through the shape this row has rather than by widening that
 * shared type from here.
 */
function isProtectedRow(entityRow: EntityRow | undefined) {
    return !!(entityRow as { isProtected?: boolean | number } | undefined)?.isProtected;
}

/**
 * Whether the local row of an entity holds a change of ours that no push has sent yet
 * (ADR 0002 condition 1): `lastSyncedPush < localEC.id && localEC.id <= maxIdAtPullStart`.
 *
 * Why `<=` and not `>`: `entity_changes` holds one row per entity - `(entityName, entityId)` is
 * unique (`schema.sql:79-82`) and the row is written with `INSERT OR REPLACE` and no id, so every
 * write gives the entity a bigger new id. The row this pull itself writes back
 * (`putEntityChangeWithInstanceId` below) is therefore always above `maxIdAtPullStart`, and a row
 * that is newer than the push cursor yet no newer than the pull's own start can only be a write
 * that was already there when the pull began.
 *
 * The cost, which is the safe direction: a save that really does happen while this pull is running
 * gets an id above `maxIdAtPullStart` too, so it is read as written by the pull and its version is
 * not kept - one copy less, never one more, for the length of one pull.
 */
function isOwnUnpushedChange(localEC: EntityChange, pull: PullContext) {
    const localId = localEC.id;
    return typeof localId === "number"
        && pull.lastSyncedPush < localId
        && localId <= pull.maxIdAtPullStart;
}

/**
 * The notes whose text the change replaces: the note itself for a `notes` row, and every note that
 * holds a `blobs` row as its content (a note's text is a blob, so the two arrive as two changes).
 * The caller keeps at most one copy out of these - they share the same text, so one copy holds what
 * all of them were about to lose.
 */
function noteIdsOf(remoteEC: EntityChange) {
    if (remoteEC.entityName === "notes") {
        return [remoteEC.entityId];
    }

    return getSql().getColumn<string>("SELECT noteId FROM notes WHERE blobId = ?", [remoteEC.entityId]);
}

/**
 * The push cursor, read without `getOption()` on purpose: a database that has never pushed has no
 * `lastSyncedPush` yet, and then every local change of ours is one that was never pushed.
 */
function getLastSyncedPush() {
    const value = optionService.getOptionOrNull("lastSyncedPush");
    const lastSyncedPush = parseInt(value ?? "");

    return Number.isFinite(lastSyncedPush) ? lastSyncedPush : 0;
}

const columnsByTable = new Map<string, Set<string>>();

/** Columns of an entity table, read from the schema so a synced row is checked against what this instance stores. */
function getColumns(entityName: string): Set<string> {
    let columns = columnsByTable.get(entityName);
    if (!columns) {
        columns = new Set(getSql().getColumn<string>("SELECT name FROM pragma_table_info(?)", [entityName]));
        columnsByTable.set(entityName, columns);
    }
    return columns;
}

const BLOB_OWNING_ENTITIES = new Set(["notes", "attachments", "revisions"]);

/**
 * Whether a synced blob is a sync stub of a blob this instance holds with content. A `blobId` other
 * than `EMPTY_BLOB_ID` never names empty content, so the stub came from a peer that has not
 * downloaded the blob, and must not replace it.
 */
function isStubOfLocalBlob(remoteEC: EntityChange, remoteEntityRow: EntityRow) {
    if (remoteEC.entityName !== "blobs") {
        return false;
    }

    const content: unknown = remoteEntityRow.content;
    const length = typeof content === "string" ? content.length : content instanceof Uint8Array ? content.byteLength : null;
    if (length !== 0 || !blobService.isSyncStub(remoteEC.entityId, length)) {
        return false;
    }

    return (getSql().getValue<number>("SELECT LENGTH(content) FROM blobs WHERE blobId = ?", [ remoteEC.entityId ]) ?? 0) > 0;
}

/**
 * Sends the local blob along with a local row that won a conflict. The remote side can have erased
 * that blob in `deleteBlobIfNotUsed()` when its own row moved to another blob, and the blob's own
 * entity change was pushed long ago, so without this the winning row arrives pointing at nothing.
 * A sync stub is never sent: its empty content would replace the full copy the remote holds.
 */
function requeueOwnBlobIfRemoteLacksIt(remoteEC: EntityChange, remoteEntityRow: EntityRow | undefined) {
    if (!BLOB_OWNING_ENTITIES.has(remoteEC.entityName)) {
        return;
    }

    const primaryKeyName = entity_constructor.getEntityFromEntityName(remoteEC.entityName).primaryKeyName;
    const localBlob = getSql().getRowOrNull<{ blobId: string; contentLength: number }>(
        /*sql*/`SELECT blobs.blobId, LENGTH(blobs.content) AS contentLength
                FROM ${remoteEC.entityName} JOIN blobs USING (blobId)
                WHERE ${remoteEC.entityName}.${primaryKeyName} = ?`,
        [remoteEC.entityId]
    );

    if (localBlob
        && localBlob.blobId !== remoteEntityRow?.blobId
        && !blobService.isSyncStub(localBlob.blobId, localBlob.contentLength)) {
        entityChangesService.putBlobEntityChange(localBlob.blobId);
    }
}

function preProcessContent(remoteEC: EntityChange, remoteEntityRow: EntityRow) {
    if (remoteEC.entityName === "blobs" && remoteEntityRow.content !== null) {
        // we always use a Buffer object which is different from normal saving - there we use a simple string type for
        // "string notes". The problem is that in general, it's not possible to detect whether a blob content
        // is string note or note (syncs can arrive out of order)
        if (typeof remoteEntityRow.content === "string") {
            remoteEntityRow.content = decodeBlobContent(remoteEntityRow.content);

            if (remoteEntityRow.content.byteLength === 0) {
                // there seems to be a bug which causes empty buffer to be stored as NULL which is then picked up as inconsistency
                // (possibly not a problem anymore with the newer better-sqlite3)
                remoteEntityRow.content = "";
            }
        }
    }
}

/**
 * Ceiling of the blob decode pool size. Covers the mobile blob cap (20 MB) with headroom;
 * blobs beyond this (only possible on uncapped platforms) fall back to a one-off allocation
 * rather than pinning an oversized pool forever.
 */
const BLOB_DECODE_POOL_MAX_BYTES = 32 * 1024 * 1024;

let blobDecodePool: Uint8Array | null = null;

/**
 * Decodes a pulled blob's base64 content, reusing one grow-only scratch buffer where the
 * platform supports in-place decode (the browser/WASM build).
 *
 * The decoded bytes only need to live until the row is INSERTed a moment later — SQLite copies
 * them synchronously — but a fresh ArrayBuffer per blob proved fatal on mobile: ArrayBuffer
 * backing stores live outside the V8 heap, so during an initial sync V8 saw no heap pressure,
 * ran major GCs too rarely, and ~200 MB of dead decoded blobs routinely sat in the WebView
 * renderer (hard-capped around ~650 MB) until it was OOM-killed. Reusing the pool removes the
 * allocation churn at the source. The returned view is only valid until the next call.
 */
function decodeBlobContent(base64: string): Uint8Array {
    // Upper bound of the decoded size: every 4 base64 chars yield at most 3 bytes.
    const maxBytes = (base64.length * 3) >> 2;

    if (maxBytes > BLOB_DECODE_POOL_MAX_BYTES) {
        return decodeBase64(base64);
    }

    if (!blobDecodePool || blobDecodePool.length < maxBytes) {
        blobDecodePool = new Uint8Array(maxBytes);
    }

    const written = decodeBase64Into(base64, blobDecodePool);
    if (written === null) {
        // No in-place decoder on this platform (native builds) — plain decode. Also keeps
        // better-sqlite3 receiving the Buffer instances it expects.
        blobDecodePool = null;
        return decodeBase64(base64);
    }

    return blobDecodePool.subarray(0, written);
}

function updateNoteReordering(remoteEC: EntityChange, remoteEntityRow: EntityRow | undefined, instanceId: string) {
    if (!remoteEntityRow) {
        throw new Error(`Empty note_reordering body for: ${JSON.stringify(remoteEC)}`);
    }

    for (const key in remoteEntityRow) {
        getSql().execute("UPDATE branches SET notePosition = ? WHERE branchId = ?", [remoteEntityRow[key as keyof EntityRow], key]);
    }

    entityChangesService.putEntityChangeWithInstanceId(remoteEC, instanceId);

    return true;
}


function eraseEntity(entityChange: EntityChange) {
    const { entityName, entityId } = entityChange;

    const entityNames = ["notes", "branches", "attributes", "revisions", "attachments", "blobs"];

    if (!entityNames.includes(entityName)) {
        getLog().error(`Cannot erase ${entityName} '${entityId}'.`);
        return;
    }

    const primaryKeyName = entity_constructor.getEntityFromEntityName(entityName).primaryKeyName;

    getSql().execute(/*sql*/`DELETE FROM ${entityName} WHERE ${primaryKeyName} = ?`, [entityId]);
}

function logUpdateContext(updateContext: UpdateContext) {
    const message = JSON.stringify(updateContext).replaceAll('"', "").replaceAll(":", ": ").replaceAll(",", ", ");

    getLog().info(message.substr(1, message.length - 2));
}

export default {
    updateEntities
};
