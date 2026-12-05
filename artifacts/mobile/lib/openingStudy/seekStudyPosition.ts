/**
 * Seek the openings course reader to an exact variant + ply.
 *
 * Used by “Voir le cours” deep-links from Play / Recite so the reader does not
 * fall back to the start of the main line.
 */
import type { ReaderGame } from '../gameReader/types.ts';
import {
  createOpeningStudyState,
  selectStudyBranch,
  type OpeningStudyState,
} from './openingStudyState.ts';

export type SeekOpeningStudyInput = {
  game: ReaderGame;
  /** Prefer exact Reader node when present. */
  nodeId?: string | null;
  /** SAN path of the trained branch (nested variations supported). */
  pathSans?: readonly string[] | null;
  /**
   * 0-based half-move index along the path.
   * 0 → start position (no node selected).
   * N → node after the N-th SAN of pathSans (clamped).
   */
  ply?: number | null;
};

/**
 * Walk the PGN tree following `pathSans` (child SAN match at each ply).
 * Returns the node id after `targetPly` half-moves, or null at the root.
 */
export function resolveStudyNodeIdAlongPath(
  game: ReaderGame,
  pathSans: readonly string[],
  targetPly: number,
): string | null {
  if (targetPly <= 0 || pathSans.length === 0) return null;
  const limit = Math.min(targetPly, pathSans.length);
  let childIds = game.rootIds;
  let lastId: string | null = null;
  for (let i = 0; i < limit; i += 1) {
    const want = pathSans[i]!;
    const matchId =
      childIds.find((id) => game.nodesById[id]?.san === want) ?? null;
    if (!matchId) break;
    lastId = matchId;
    childIds = game.nodesById[matchId]?.childIds ?? [];
  }
  return lastId;
}

export function seekOpeningStudyState(
  input: SeekOpeningStudyInput,
): OpeningStudyState {
  const base = createOpeningStudyState(input.game);
  const game = input.game;

  if (input.nodeId && game.nodesById[input.nodeId]) {
    return selectStudyBranch(base, input.nodeId);
  }

  const pathSans = input.pathSans ?? [];
  const plyRaw = input.ply;
  const ply =
    plyRaw == null || !Number.isFinite(plyRaw)
      ? pathSans.length
      : Math.max(0, Math.floor(plyRaw));

  if (pathSans.length === 0) {
    // No path: walk main line only when an explicit ply is requested.
    if (ply <= 0) return base;
    let childIds = game.rootIds;
    let lastId: string | null = null;
    for (let i = 0; i < ply; i += 1) {
      const next = childIds[0];
      if (!next) break;
      lastId = next;
      childIds = game.nodesById[next]?.childIds ?? [];
    }
    return lastId ? selectStudyBranch(base, lastId) : base;
  }

  const nodeId = resolveStudyNodeIdAlongPath(game, pathSans, ply);
  return nodeId ? selectStudyBranch(base, nodeId) : base;
}
