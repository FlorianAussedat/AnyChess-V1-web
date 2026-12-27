/**
 * Annotation source of truth for the 05B prototype.
 *
 * Product storage keeps move comments inside games.moves_json, copied from the
 * imported or saved PGN into game_sources.raw_pgn. game_annotations was unused
 * by GuestGameLibraryStore. This module projects those comments into
 * game_annotations so the sync entity matches the stored game.
 *
 * moves_json remains the text the library reader displays. game_annotations is
 * the durable annotation row written in the same transaction. The two are not
 * edited independently.
 */
import type { OpeningsSqlDatabase } from '../../openingsSqlite/OpeningsSqliteDatabase.ts';
import { sha256Bytes } from '../backupDigest.ts';
import { SQLITE_PREVIEW_META } from '../constants.ts';
import type { ImportedGameMove } from '../../gameLibrary/types.ts';

export const MOVE_COMMENT_KIND_PREFIX = 'move-comment:';

export function moveCommentKind(ply: number): string {
  return `${MOVE_COMMENT_KIND_PREFIX}${ply}`;
}

export function annotationEntityId(gameId: string, ply: number): string {
  return `${gameId}:${ply}`;
}

export async function projectMoveComments(
  db: OpeningsSqlDatabase,
  spaceId: string,
  generation: number,
  gameId: string,
  moves: readonly ImportedGameMove[],
  now: number,
): Promise<Array<{ ply: number; comment: string; revision: number }>> {
  const kept: Array<{ ply: number; comment: string; revision: number }> = [];
  for (const move of moves) {
    const comment = move.comment?.trim() ?? '';
    if (!comment) continue;
    const kind = moveCommentKind(move.ply);
    const existing = await db.getFirst<{ revision: number; payload_json: string }>(
      `SELECT revision, payload_json FROM game_annotations
       WHERE workspace_id = ? AND generation = ? AND game_id = ? AND kind = ?`,
      [spaceId, generation, gameId, kind],
    );
    const payload = JSON.stringify({ ply: move.ply, comment });
    if (existing?.payload_json === payload) {
      kept.push({ ply: move.ply, comment, revision: Number(existing.revision) });
      continue;
    }
    const revision = existing ? Number(existing.revision) + 1 : await firstRevision(db, gameId, move.ply);
    await db.run(
      `INSERT INTO game_annotations
        (workspace_id, generation, game_id, kind, payload_json, updated_at, revision)
       VALUES (?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(workspace_id, generation, game_id, kind) DO UPDATE SET
         payload_json = excluded.payload_json,
         updated_at = excluded.updated_at,
         revision = excluded.revision`,
      [spaceId, generation, gameId, kind, payload, now, revision],
    );
    kept.push({ ply: move.ply, comment, revision });
  }
  const live = new Set(kept.map((row) => moveCommentKind(row.ply)));
  const rows = await db.getAll<{ kind: string }>(
    'SELECT kind FROM game_annotations WHERE workspace_id = ? AND generation = ? AND game_id = ?',
    [spaceId, generation, gameId],
  );
  for (const { kind } of rows) {
    if (kind.startsWith(MOVE_COMMENT_KIND_PREFIX) && !live.has(kind)) {
      await db.run(
        'DELETE FROM game_annotations WHERE workspace_id = ? AND generation = ? AND game_id = ? AND kind = ?',
        [spaceId, generation, gameId, kind],
      );
    }
  }
  return kept;
}

/** A recreated comment continues after the revision of its removal. */
async function firstRevision(db: OpeningsSqlDatabase, gameId: string, ply: number): Promise<number> {
  const previous = await db.getFirst<{ local_revision: number }>(
    `SELECT MAX(local_revision, revision_counter) AS local_revision FROM sync_entity_state
     WHERE owner_id = (SELECT value FROM meta WHERE key = ?)
       AND app_id = (SELECT value FROM sync_meta WHERE key = 'app_id')
       AND entity_kind = 'annotation' AND entity_id = ?`,
    [SQLITE_PREVIEW_META.owner, annotationEntityId(gameId, ply)],
  );
  return Number(previous?.local_revision ?? 0) + 1;
}

export async function annotationFingerprint(comments: ReadonlyArray<{ ply: number; comment: string }>): Promise<string> {
  if (!comments.length) return 'none';
  return sha256Bytes(new TextEncoder().encode(JSON.stringify(comments.map((row) => [row.ply, row.comment]))));
}
