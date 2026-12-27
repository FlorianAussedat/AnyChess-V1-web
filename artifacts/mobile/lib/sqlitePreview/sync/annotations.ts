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
    const revision = existing ? existing.revision + (existing.payload_json === payload ? 0 : 1) : 1;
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
  return kept;
}

export async function annotationFingerprint(comments: ReadonlyArray<{ ply: number; comment: string }>): Promise<string> {
  if (!comments.length) return 'none';
  return comments.map((row) => `${row.ply}:${row.comment}`).join('|');
}
