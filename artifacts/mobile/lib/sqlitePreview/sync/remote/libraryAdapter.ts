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
  libraryEntityBatches,
  libraryEntityIds,
  listLibraryEntities,
  payloadTarget,
  sharedPrefix,
  storedTarget,
  readLibraryEntity,
  scanLibraryEntities,
  removeFolder,
  removeGame,
  storedMoves,
  writeComment,
  writeFolder,
  writeGame,
} from '../libraryEntities.ts';
import { entityConflictOpen } from '../conflictState.ts';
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
import type { LocalEntity, SyncLocalAdapter } from './adapter.ts';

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

  async *batches(db: OpeningsSqlDatabase): AsyncGenerator<LocalEntity[]> {
    yield* libraryEntityBatches(db, await this.space(db));
  }

  async *ids(db: OpeningsSqlDatabase): AsyncGenerator<Array<Pick<LocalEntity, 'entityKind' | 'entityId'>>> {
    yield* libraryEntityIds(db, await this.space(db));
  }

  async scan(db: OpeningsSqlDatabase, after: string | null, size: number, withPayload = true) {
    return scanLibraryEntities(db, await this.space(db), after, size, withPayload);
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
        (await entityConflictOpen(db, scope.ownerId, scope.appId, kind, id)),
    );
  }

  /** Same target comparison for blocking, durable waiting and atomic replacement. */
  private async staleComments(db: OpeningsSqlDatabase, space: string, game: GamePayload) {
    const row = await db.getFirst<{ moves_json: string; initial_fen: string }>(
      'SELECT moves_json, initial_fen FROM games WHERE workspace_id = ? AND generation = ? AND id = ?', [space, G, game.id],
    );
    if (!row) return null;
    const stale = new Map<number, string>();
    const before = storedMoves(row.moves_json);
    const local = commentsOf(before);
    if (!local.size) return stale;
    const incoming = game.moves.map(decodeMove);
    const shared = sharedPrefix(row.initial_fen, before, game.initialFen, incoming);
    for (const ply of local.keys()) {
      if (annotationPly(incoming[ply - 1]) !== ply) stale.set(ply, 'move_missing');
      else if (ply > shared) stale.set(ply, 'target_mismatch');
    }
    return stale;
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
      const row = await db.getFirst<{ moves_json: string; initial_fen: string }>('SELECT moves_json, initial_fen FROM games WHERE workspace_id = ? AND generation = ? AND id = ?', [space, G, a.gameId]);
      const target = row ? await storedTarget(row.initial_fen, storedMoves(row.moves_json), a.ply) : null;
      if (target === null) return 'move_missing';
      if (target !== a.target) return 'target_mismatch';
    }
    if (kind === 'game') {
      const stale = await this.staleComments(db, space, payload as GamePayload);
      return stale?.values().next().value ?? null;
    }
    return null;
  }

  // A split publication can leave the old target on either side. Only wait
  // if the other side has no competing local edit or existing conflict.
  async canDefer(db: OpeningsSqlDatabase, entity: RemoteEntity, reason: string): Promise<boolean> {
    if (reason !== 'move_missing' && reason !== 'target_mismatch') return false;
    if (entity.entityKind === 'annotation') {
      const id = parseAnnotationId(entity.entityId);
      return !!id && !(await this.unsettled(db, 'game', id.gameId));
    }
    if (entity.entityKind !== 'game') return false;
    const game = decodeLibraryPayload('game', entity.entityId, entity.payload) as GamePayload;
    const stale = await this.staleComments(db, await this.space(db), game);
    if (!stale?.size) return false;
    for (const ply of stale.keys()) {
      if (await this.unsettled(db, 'annotation', annotationId(game.id, ply))) return false;
    }
    return true;
  }

  async regroup(db: OpeningsSqlDatabase, parent: RemoteEntity, children: RemoteEntity[]): Promise<boolean> {
    const space = await this.space(db);
    const game = decodeLibraryPayload('game', parent.entityId, parent.payload) as GamePayload;
    const folder = libraryPayloadParent('game', game.id, game);
    if (folder && !(await this.exists(db, space, 'folder', folder.id))) return false;
    const stale = await this.staleComments(db, space, game);
    if (!stale) return false;
    const replaced = new Set<number>();
    for (const child of children) {
      const id = parseAnnotationId(child.entityId);
      if (!id) return false;
      if (!child.deleted) {
        const a = decodeLibraryPayload('annotation', child.entityId, child.payload) as AnnotationPayload;
        if ((await payloadTarget(game, a.ply)) !== a.target) return false;
      }
      replaced.add(id.ply);
    }
    for (const ply of stale.keys()) if (!replaced.has(ply)) return false;
    for (const ply of stale.keys()) await writeComment(db, space, game.id, ply, null);
    this.dirty = true;
    return true;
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
      const row = await db.getFirst<{ moves_json: string; initial_fen: string }>('SELECT moves_json, initial_fen FROM games WHERE workspace_id = ? AND generation = ? AND id = ?', [space, G, a.gameId]);
      if (!row || (await storedTarget(row.initial_fen, storedMoves(row.moves_json), a.ply)) !== a.target) {
        throw new SqlitePreviewError('sqlitepreview_annotation_target_mismatch');
      }
      await writeComment(db, space, a.gameId, a.ply, a.comment, a.clock);
    }
  }

  committed() {
    if (!this.dirty) return;
    this.dirty = false;
    notifyLibraryChanged(this.ownerId);
  }
}
