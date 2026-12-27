import type { OpeningsSqlDatabase } from '../../openingsSqlite/OpeningsSqliteDatabase.ts';
import { SQLITE_PREVIEW_META } from '../constants.ts';
import { SqlitePreviewError } from '../errors.ts';
import { annotationEntityId, MOVE_COMMENT_KIND_PREFIX } from './annotations.ts';
import { isLocalSyncArmed, recordSyncMutation, syncMutationFault } from './outbox.ts';
import type { SyncOpKind } from './schema.ts';

export async function recordLibrarySync(
  db: OpeningsSqlDatabase,
  input: {
    ownerId: string;
    entityKind: 'folder' | 'game' | 'annotation';
    entityId: string;
    opKind: SyncOpKind;
    localRevision: number;
    payload: unknown;
    parentId?: string | null;
  },
): Promise<void> {
  if (syncMutationFault() === 'mutation') {
    throw new Error('sqlitepreview_sync_mutation_failed');
  }
  await recordSyncMutation(db, {
    ownerId: input.ownerId,
    entityKind: input.entityKind,
    entityId: input.entityId,
    opKind: input.opKind,
    localRevision: input.localRevision,
    payload: JSON.stringify(input.payload),
    parentId: input.parentId,
  });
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
  const row = await db.getFirst<{ name: string; parent_id: string | null; revision: number }>(
    'SELECT name, parent_id, revision FROM game_folders WHERE workspace_id = ? AND generation = ? AND id = ?',
    [scope.spaceId, scope.generation, id],
  );
  if (!row) return;
  const deleted = opKind === 'delete';
  await recordLibrarySync(db, {
    ownerId: scope.ownerId,
    entityKind: 'folder',
    entityId: id,
    opKind,
    localRevision: Number(row.revision) + (deleted ? 1 : 0),
    payload: deleted ? { id, deleted: true } : { id, name: row.name, parentId: row.parent_id },
    parentId: row.parent_id,
  });
}

export async function recordGameSync(db: OpeningsSqlDatabase, scope: LibrarySyncScope | null, id: string, opKind: SyncOpKind) {
  if (!scope) return;
  const row = await db.getFirst<{
    folder_id: string | null;
    display_name: string | null;
    content_fingerprint: string;
    revision: number;
  }>(
    'SELECT folder_id, display_name, content_fingerprint, revision FROM games WHERE workspace_id = ? AND generation = ? AND id = ?',
    [scope.spaceId, scope.generation, id],
  );
  if (!row) return;
  const deleted = opKind === 'delete';
  if (deleted) {
    const annotations = await db.getAll<{ kind: string; revision: number }>(
      'SELECT kind, revision FROM game_annotations WHERE workspace_id = ? AND generation = ? AND game_id = ? ORDER BY kind',
      [scope.spaceId, scope.generation, id],
    );
    for (const annotation of annotations) {
      if (!annotation.kind.startsWith(MOVE_COMMENT_KIND_PREFIX)) continue;
      const ply = Number(annotation.kind.slice(MOVE_COMMENT_KIND_PREFIX.length));
      await recordLibrarySync(db, {
        ownerId: scope.ownerId,
        entityKind: 'annotation',
        entityId: annotationEntityId(id, ply),
        opKind: 'delete',
        localRevision: Number(annotation.revision) + 1,
        payload: { gameId: id, ply, comment: '' },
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
    payload: deleted
      ? { id, deleted: true }
      : { id, folderId: row.folder_id, displayName: row.display_name, fingerprint: row.content_fingerprint },
    parentId: row.folder_id,
  });
}

export async function recordAnnotationSync(
  db: OpeningsSqlDatabase,
  scope: LibrarySyncScope | null,
  gameId: string,
  ply: number,
  comment: string,
  revision: number,
  opKind: SyncOpKind,
) {
  if (!scope) return;
  await recordLibrarySync(db, {
    ownerId: scope.ownerId,
    entityKind: 'annotation',
    entityId: annotationEntityId(gameId, ply),
    opKind,
    localRevision: revision,
    payload: { gameId, ply, comment },
    parentId: gameId,
  });
}
