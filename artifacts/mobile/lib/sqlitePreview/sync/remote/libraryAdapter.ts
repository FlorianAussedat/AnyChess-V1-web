/**
 * SyncLocalAdapter over the product library tables.
 * Remote writes go straight to the rows inside the session transaction and
 * never record an outbox operation.
 */
import { notifyLibraryChanged } from '../../../gameLibrary/libraryChanges.ts';
import { UNFILED_GAME_FOLDER_ID } from '../../../gameLibrary/unfiledFolder.ts';
import type { OpeningsSqlDatabase } from '../../../openingsSqlite/OpeningsSqliteDatabase.ts';
import { SqlitePreviewError } from '../../errors.ts';
import {
  commentsOf,
  LIBRARY_GENERATION as G,
  librarySpaceId,
  listLibraryEntities,
  readLibraryEntity,
  removeFolder,
  removeGame,
  storedMoves,
  writeComment,
  writeFolder,
  writeGame,
} from '../libraryEntities.ts';
import { assertSyncScope } from '../outbox.ts';
import {
  annotationId,
  annotationPly,
  decodeLibraryPayload,
  decodeMove,
  LIBRARY_PAYLOAD_VERSION,
  libraryPayloadParent,
  parseAnnotationId,
  type AnnotationPayload,
  type FolderPayload,
  type GamePayload,
  type LibraryKind,
} from '../payload.ts';
import type { SyncEntityKind } from '../schema.ts';
import type { RemoteEntity } from './contract.ts';
import type { LocalEntity, SyncLocalAdapter } from './session.ts';

export class LibrarySyncAdapter implements SyncLocalAdapter {
  readonly payloadVersion = LIBRARY_PAYLOAD_VERSION;
  readonly ownerId: string;
  private dirty = false;

  constructor(ownerId: string) {
    this.ownerId = ownerId;
  }

  private async space(db: OpeningsSqlDatabase): Promise<string> {
    await assertSyncScope(db, this.ownerId);
    return librarySpaceId(db);
  }

  async list(db: OpeningsSqlDatabase): Promise<LocalEntity[]> {
    return listLibraryEntities(db, await this.space(db));
  }

  async read(db: OpeningsSqlDatabase, entityKind: SyncEntityKind, entityId: string): Promise<LocalEntity | null> {
    const payload = await readLibraryEntity(db, await this.space(db), entityKind, entityId);
    return payload === null ? null : { entityKind, entityId, payload };
  }

  private async exists(db: OpeningsSqlDatabase, space: string, kind: 'folder' | 'game', id: string) {
    const table = kind === 'folder' ? 'game_folders' : 'games';
    return Boolean(await db.getFirst<{ n: number }>(`SELECT 1 AS n FROM ${table} WHERE workspace_id = ? AND generation = ? AND id = ?`, [space, G, id]));
  }

  private async unsettled(db: OpeningsSqlDatabase, kind: LibraryKind, id: string) {
    const scope = await assertSyncScope(db, this.ownerId);
    const key = [scope.ownerId, scope.appId, kind, id];
    const where = 'owner_id = ? AND app_id = ? AND entity_kind = ? AND entity_id = ?';
    return Boolean(
      (await db.getFirst<{ n: number }>(`SELECT 1 AS n FROM sync_outbox WHERE ${where} AND status != 'acked' LIMIT 1`, key)) ||
        (await db.getFirst<{ n: number }>(`SELECT 1 AS n FROM sync_conflicts WHERE ${where} LIMIT 1`, key)),
    );
  }

  async blocked(db: OpeningsSqlDatabase, entity: RemoteEntity): Promise<string | null> {
    const space = await this.space(db);
    const kind = entity.entityKind as LibraryKind;
    const id = entity.entityId;
    if (entity.deleted) {
      if (kind === 'folder') {
        const child =
          (await db.getFirst<{ n: number }>('SELECT 1 AS n FROM game_folders WHERE workspace_id = ? AND generation = ? AND parent_id = ? LIMIT 1', [space, G, id])) ||
          (await db.getFirst<{ n: number }>('SELECT 1 AS n FROM games WHERE workspace_id = ? AND generation = ? AND folder_id = ? LIMIT 1', [space, G, id]));
        return child ? 'has_children' : null;
      }
      if (kind === 'game') {
        const row = await db.getFirst<{ moves_json: string }>('SELECT moves_json FROM games WHERE workspace_id = ? AND generation = ? AND id = ?', [space, G, id]);
        if (!row) return null;
        const scope = await assertSyncScope(db, this.ownerId);
        for (const ply of commentsOf(storedMoves(row.moves_json)).keys()) {
          const child = annotationId(id, ply);
          if (await this.unsettled(db, 'annotation', child)) return 'has_children';
          const known = await db.getFirst<{ n: number }>(
            'SELECT 1 AS n FROM sync_entity_state WHERE owner_id = ? AND app_id = ? AND entity_kind = ? AND entity_id = ? AND base_revision > 0',
            [scope.ownerId, scope.appId, 'annotation', child],
          );
          if (!known) return 'has_children';
        }
      }
      return null;
    }
    const payload = decodeLibraryPayload(kind, id, entity.payload);
    const parent = libraryPayloadParent(kind, id, payload);
    if (parent && !(await this.exists(db, space, parent.kind, parent.id))) return 'parent_missing';
    if (kind === 'folder' && parent) {
      let at: string | null = parent.id;
      for (let depth = 0; at && at !== UNFILED_GAME_FOLDER_ID && depth <= 64; depth++) {
        if (at === id) return 'reference_cycle';
        const row: { parent_id: string | null } | null = await db.getFirst<{ parent_id: string | null }>(
          'SELECT parent_id FROM game_folders WHERE workspace_id = ? AND generation = ? AND id = ?', [space, G, at],
        );
        at = row?.parent_id ?? null;
      }
    }
    if (kind === 'annotation') {
      const a = payload as AnnotationPayload;
      const row = await db.getFirst<{ moves_json: string }>('SELECT moves_json FROM games WHERE workspace_id = ? AND generation = ? AND id = ?', [space, G, a.gameId]);
      if (!row || !storedMoves(row.moves_json).some((m) => annotationPly(m) === a.ply)) return 'move_missing';
    }
    if (kind === 'game') {
      const row = await db.getFirst<{ moves_json: string }>('SELECT moves_json FROM games WHERE workspace_id = ? AND generation = ? AND id = ?', [space, G, id]);
      if (row) {
        const local = commentsOf(storedMoves(row.moves_json));
        if (local.size) {
          const plies = new Set((payload as GamePayload).moves.map((m, i) => annotationPly(decodeMove(m, i))));
          for (const ply of local.keys()) if (!plies.has(ply)) return 'move_missing';
        }
      }
    }
    return null;
  }

  async apply(db: OpeningsSqlDatabase, entity: RemoteEntity): Promise<void> {
    const space = await this.space(db);
    if (entity.payloadVersion !== LIBRARY_PAYLOAD_VERSION) throw new SqlitePreviewError('sqlitepreview_remote_sync_unsupported');
    const kind = entity.entityKind as LibraryKind;
    const id = entity.entityId;
    this.dirty = true;
    if (entity.deleted) {
      if (kind === 'folder') {
        if (await this.exists(db, space, 'folder', id)) await removeFolder(db, space, id);
      } else if (kind === 'game') {
        if (await this.exists(db, space, 'game', id)) await removeGame(db, space, id);
      } else {
        const a = parseAnnotationId(id);
        if (!a) throw new SqlitePreviewError('sqlitepreview_remote_sync_unsupported');
        const row = await db.getFirst<{ moves_json: string }>('SELECT moves_json FROM games WHERE workspace_id = ? AND generation = ? AND id = ?', [space, G, a.gameId]);
        if (row && commentsOf(storedMoves(row.moves_json)).has(a.ply)) await writeComment(db, space, a.gameId, a.ply, null);
      }
      return;
    }
    const payload = decodeLibraryPayload(kind, id, entity.payload);
    if (kind === 'folder') await writeFolder(db, space, payload as FolderPayload);
    else if (kind === 'game') await writeGame(db, space, payload as GamePayload);
    else {
      const a = payload as AnnotationPayload;
      await writeComment(db, space, a.gameId, a.ply, a.comment);
    }
  }

  committed() {
    if (!this.dirty) return;
    this.dirty = false;
    notifyLibraryChanged(this.ownerId);
  }
}
