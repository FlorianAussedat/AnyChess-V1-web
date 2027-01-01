import type { OpeningsSqlDatabase } from '../../openingsSqlite/OpeningsSqliteDatabase.ts';
import { SQLITE_PREVIEW_META } from '../constants.ts';
import { SqlitePreviewError } from '../errors.ts';
import { annotationEntityId, moveCommentKind } from './annotations.ts';
import {
  annotationOf,
  commentsOf,
  encodablePayload,
  folderPayloadOf,
  gameEntityPayload,
  readFolderRow,
  readGameRow,
  storedMoves,
} from './libraryEntities.ts';
import { writeSyncMeta } from './migrate.ts';
import { META } from './technical.ts';
import { syncPayloadDigest, isLocalSyncArmed, recordSyncMutation, syncMutationFault } from './outbox.ts';
import { encodeDeletePayload, encodeLibraryPayload } from './payload.ts';
import type { SyncOpKind } from './schema.ts';

export async function recordLibrarySync(
  db: OpeningsSqlDatabase,
  input: {
    ownerId: string;
    entityKind: 'folder' | 'game' | 'annotation';
    entityId: string;
    opKind: SyncOpKind;
    localRevision: number;
    payload: string;
    parentId?: string | null;
  },
): Promise<void> {
  if (syncMutationFault() === 'mutation') {
    throw new Error('sqlitepreview_sync_mutation_failed');
  }
  await recordSyncMutation(db, input);
}

export type LibrarySyncScope = { ownerId: string; spaceId: string; generation: number };

/** Returns null while disarmed. The session owner must be the database owner. */
export async function librarySyncScope(
  db: OpeningsSqlDatabase,
  ownerId: string,
  spaceId: string,
  generation: number,
): Promise<LibrarySyncScope | null> {
  if (syncMutationFault() === 'mutation') throw new Error('sqlitepreview_sync_mutation_failed');
  if (!(await isLocalSyncArmed(db))) return null;
  const owner = await db.getFirst<{ value: string }>('SELECT value FROM meta WHERE key = ?', [SQLITE_PREVIEW_META.owner]);
  if (owner?.value !== ownerId) throw new SqlitePreviewError('sqlitepreview_sync_owner_mismatch');
  return { ownerId, spaceId, generation };
}

/** Payloads carry the whole entity so that coalescing never drops a field. */
export async function recordFolderSync(db: OpeningsSqlDatabase, scope: LibrarySyncScope | null, id: string, opKind: SyncOpKind) {
  if (!scope) return;
  const row = await readFolderRow(db, scope.spaceId, id);
  if (!row) return;
  const deleted = opKind === 'delete';
  await recordLibrarySync(db, {
    ownerId: scope.ownerId,
    entityKind: 'folder',
    entityId: id,
    opKind,
    localRevision: Number(row.revision) + (deleted ? 1 : 0),
    payload: deleted ? encodeDeletePayload(id) : await encodablePayload(id, () => encodeLibraryPayload(folderPayloadOf(row))),
    parentId: row.parent_id,
  });
}

export async function recordGameSync(db: OpeningsSqlDatabase, scope: LibrarySyncScope | null, id: string, opKind: SyncOpKind) {
  if (!scope) return;
  const row = await readGameRow(db, scope.spaceId, id);
  if (!row) return;
  const deleted = opKind === 'delete';
  // Bind the pre-delete contents to this exact outbox operation. A later
  // rename can have the same business digest, but never the same deletion.
  const snapshot: string[] = [];
  if (deleted) {
    const revisions = new Map(
      (await db.getAll<{ kind: string; revision: number }>(
        'SELECT kind, revision FROM game_annotations WHERE workspace_id = ? AND generation = ? AND game_id = ?',
        [scope.spaceId, scope.generation, id],
      )).map((a) => [a.kind, Number(a.revision)]),
    );
    const moves = storedMoves(row.moves_json);
    for (const ply of [...commentsOf(moves).keys()].sort((a, b) => a - b)) {
      const entityId = annotationEntityId(id, ply);
      const note = await annotationOf(id, row.initial_fen, moves, ply);
      if (!note) throw new SqlitePreviewError('sqlitepreview_annotation_target_mismatch');
      snapshot.push(encodeLibraryPayload(note));
      await recordLibrarySync(db, {
        ownerId: scope.ownerId,
        entityKind: 'annotation',
        entityId,
        opKind: 'delete',
        localRevision: (revisions.get(moveCommentKind(ply)) ?? Number(row.revision)) + 1,
        payload: encodeDeletePayload(entityId),
        parentId: id,
      });
    }
  }
  await recordLibrarySync(db, {
    ownerId: scope.ownerId,
    entityKind: 'game',
    entityId: id,
    opKind,
    localRevision: Number(row.revision) + (deleted ? 1 : 0),
    payload: deleted ? encodeDeletePayload(id) : await encodablePayload(id, () => gameEntityPayload(db, scope.spaceId, row)),
    parentId: row.folder_id,
  });
  if (deleted) {
    const op = await db.getFirst<{op_id:string;local_revision:number}>(
      "SELECT op_id,local_revision FROM sync_outbox WHERE owner_id=? AND entity_kind='game' AND entity_id=? AND op_kind='delete' ORDER BY seq DESC LIMIT 1",
      [scope.ownerId,id]);
    if (!op) throw new SqlitePreviewError('sqlitepreview_sync_op_missing');
    const body = JSON.stringify([op.op_id,op.local_revision,snapshot,[]]);
    await writeSyncMeta(db,META.savedNote+id+':local',JSON.stringify({
      opId:op.op_id, parentRevision:op.local_revision, excluded:[], notes:snapshot, digest:await syncPayloadDigest(body),
    }));
  }
}

export async function recordAnnotationSync(
  db: OpeningsSqlDatabase,
  scope: LibrarySyncScope | null,
  gameId: string,
  ply: number,
  revision: number,
  opKind: SyncOpKind,
) {
  if (!scope) return;
  const entityId = annotationEntityId(gameId, ply);
  let payload: string;
  if (opKind === 'delete') payload = encodeDeletePayload(entityId);
  else {
    const row = await db.getFirst<{ moves_json: string; initial_fen: string }>(
      'SELECT moves_json, initial_fen FROM games WHERE workspace_id = ? AND generation = ? AND id = ?',
      [scope.spaceId, scope.generation, gameId],
    );
    if (!row) return;
    const moves = storedMoves(row.moves_json);
    payload = await encodablePayload(entityId, async () => encodeLibraryPayload((await annotationOf(gameId, row.initial_fen, moves, ply))!));
  }
  await recordLibrarySync(db, {
    ownerId: scope.ownerId,
    entityKind: 'annotation',
    entityId,
    opKind,
    localRevision: revision,
    payload,
    parentId: gameId,
  });
}
