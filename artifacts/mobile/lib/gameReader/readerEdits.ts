/** Edits of the reader tree that keep node identities. */
import { normalizeMoveComment } from '../gameLibrary/mainLineComments.ts';
import type { ReaderGame, ReaderNode } from './types.ts';

export function setReaderNodeComment(game: ReaderGame, nodeId: string, comment: string): ReaderGame {
  const node = game.nodesById[nodeId];
  if (!node) return game;
  const text = normalizeMoveComment(comment);
  if ((node.comment ?? '').trim() === text) return game;
  const next: ReaderNode = { ...node, comment: text || undefined };
  if (!text) delete next.comment;
  return {
    ...game,
    nodesById: { ...game.nodesById, [nodeId]: next },
    moves: game.moves.map((move) => (move.nodeId === nodeId ? { ...move, comment: next.comment } : move)),
  };
}

/** Removes a side variation and everything below it. The main line is kept. */
export function removeReaderVariation(game: ReaderGame, nodeId: string): ReaderGame {
  const node = game.nodesById[nodeId];
  if (!node) return game;
  const siblings = node.parentId ? game.nodesById[node.parentId]?.childIds ?? [] : game.rootIds;
  if (siblings.indexOf(nodeId) <= 0) return game;
  const nodesById = { ...game.nodesById };
  const stack = [nodeId];
  while (stack.length) {
    const id = stack.pop()!;
    const current = nodesById[id];
    if (!current) continue;
    stack.push(...current.childIds);
    delete nodesById[id];
  }
  const kept = siblings.filter((id) => id !== nodeId);
  kept.forEach((id, index) => {
    const sibling = nodesById[id];
    if (sibling && sibling.variationIndex !== index) nodesById[id] = { ...sibling, variationIndex: index };
  });
  let rootIds = game.rootIds;
  if (node.parentId) nodesById[node.parentId] = { ...nodesById[node.parentId]!, childIds: kept };
  else rootIds = kept;
  const hasVariations = rootIds.length > 1 || Object.values(nodesById).some((n) => n.childIds.length > 1);
  return {
    ...game,
    nodesById,
    rootIds,
    hasVariations,
    moves: game.moves.map((move) => {
      const n = move.nodeId ? nodesById[move.nodeId] : undefined;
      return n ? { ...move, hasVariations: n.childIds.length > 1 || undefined } : move;
    }),
  };
}

export function mainLineNodeIds(game: ReaderGame): string[] {
  const ids: string[] = [];
  let id: string | undefined = game.rootIds[0];
  while (id && game.nodesById[id]) {
    ids.push(id);
    id = game.nodesById[id]!.childIds[0];
  }
  return ids;
}

/** Comparable description of the tree, independent of node ids. */
export function readerTreeSignature(game: ReaderGame, options: { mainComments: boolean }): string {
  const main = new Set(mainLineNodeIds(game));
  const out: unknown[] = [game.rootIds.length];
  const stack = [...game.rootIds].reverse();
  while (stack.length) {
    const id = stack.pop()!;
    const n = game.nodesById[id];
    if (!n) {
      out.push(null);
      continue;
    }
    const comment = options.mainComments || !main.has(id) ? (n.comment ?? '').trim() : '';
    out.push([n.san, comment, (n.commentBefore ?? '').trim(), n.nags ?? [], n.childIds.length]);
    for (let i = n.childIds.length - 1; i >= 0; i--) stack.push(n.childIds[i]!);
  }
  const headers = Object.entries(game.headers).filter(([, v]) => v != null && v !== '').sort(([a], [b]) => (a < b ? -1 : 1));
  return JSON.stringify([game.initialFen, headers, game.result ?? null, out]);
}
