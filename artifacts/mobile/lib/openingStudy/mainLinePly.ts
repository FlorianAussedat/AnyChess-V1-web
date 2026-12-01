import type { ReaderGame } from '../gameReader/types.ts';

/**
 * Number of half-moves from the start position to `nodeId` when that node lies
 * on the game's main line; `null` for side variations (a prefix-based variant
 * cannot represent them). `null` nodeId is the start position (0 plies).
 */
export function mainLinePlyForNode(
  game: ReaderGame,
  nodeId: string | null | undefined,
): number | null {
  if (!nodeId) return 0;
  const mainIds: string[] = [];
  if (game.moves.length > 0 && game.moves.every((m) => m.nodeId)) {
    for (const move of game.moves) mainIds.push(move.nodeId!);
  } else {
    let childIds = game.rootIds;
    while (childIds[0]) {
      const id = childIds[0];
      mainIds.push(id);
      const node = game.nodesById[id];
      if (!node) break;
      childIds = node.childIds;
    }
  }
  const index = mainIds.indexOf(nodeId);
  return index < 0 ? null : index + 1;
}
