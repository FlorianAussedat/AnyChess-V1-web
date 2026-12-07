/**
 * Lot 07 — attach PGN comments to tree nodes without mutating sources.
 * Uses extractOpeningLinesFromPgn annotations (before/after) keyed by file+sans.
 */
import { extractOpeningLinesFromPgn } from '../repertoire/extractOpeningLinesFromPgn.ts';
import type { StoredPgnFile } from '../repertoire/storage/types.ts';
import { openingStatsLineKey } from '../openingStats/identity.ts';
import type { OpeningTreeForest, OpeningTreeNode } from './types.ts';

export type TreeNodeComment = {
  fileId: string;
  pathId: string;
  displayName: string;
  ply: number;
  slot: 'before' | 'after';
  text: string;
};

export type TreeCommentIndex = {
  /** nodeId → comments at that ply (move that arrived at the node). */
  byNodeId: Map<string, TreeNodeComment[]>;
  /** lineKey → all comment texts (for search). */
  byLineKey: Map<string, string[]>;
  /** nodeIds that have at least one comment. */
  nodeIdsWithComments: Set<string>;
};

function matchPathId(
  forest: OpeningTreeForest,
  fileId: string,
  sans: readonly string[],
): string | null {
  const target = sans.join(' ');
  for (const line of forest.lines) {
    if (line.fileId !== fileId) continue;
    if (line.pathSans.join(' ') === target) return line.pathId;
  }
  // Prefix match: longest line containing this sequence as prefix.
  let best: string | null = null;
  let bestLen = -1;
  for (const line of forest.lines) {
    if (line.fileId !== fileId) continue;
    if (line.pathSans.length < sans.length) continue;
    let ok = true;
    for (let i = 0; i < sans.length; i += 1) {
      if (line.pathSans[i] !== sans[i]) {
        ok = false;
        break;
      }
    }
    if (ok && line.pathSans.length > bestLen) {
      best = line.pathId;
      bestLen = line.pathSans.length;
    }
  }
  return best;
}

function findNodeId(
  forest: OpeningTreeForest,
  fileId: string,
  pathId: string,
  plyIndex: number,
): string | null {
  const lineKey = openingStatsLineKey(fileId, pathId);
  for (const node of forest.nodes.values()) {
    if (node.plyIndex !== plyIndex) continue;
    if (!node.lineKeysThrough.includes(lineKey)) continue;
    return node.id;
  }
  return null;
}

/**
 * Build a comment index for the forest from file PGNs.
 * Skips files whose PGN cannot be parsed — never rewrites sources.
 */
export function buildTreeCommentIndex(input: {
  forest: OpeningTreeForest;
  files: readonly StoredPgnFile[];
}): TreeCommentIndex {
  const byNodeId = new Map<string, TreeNodeComment[]>();
  const byLineKey = new Map<string, string[]>();
  const nodeIdsWithComments = new Set<string>();
  const filesById = new Map(input.files.map((f) => [f.id, f]));
  const fileIds = new Set(input.forest.lines.map((l) => l.fileId));

  for (const fileId of fileIds) {
    const file = filesById.get(fileId);
    if (!file?.pgnText?.trim()) continue;
    let extracted;
    try {
      extracted = extractOpeningLinesFromPgn(file.pgnText);
    } catch {
      continue;
    }
    for (const line of extracted.lines) {
      const pathId = matchPathId(input.forest, fileId, line.sans);
      if (!pathId) continue;
      const lineKey = openingStatsLineKey(fileId, pathId);
      const displayName =
        input.forest.lines.find((l) => l.fileId === fileId && l.pathId === pathId)
          ?.displayName ??
        file.displayName ??
        file.filename;
      for (const ann of line.plyAnnotations ?? []) {
        const texts: { slot: 'before' | 'after'; text: string }[] = [];
        if (ann.commentBefore?.trim()) {
          texts.push({ slot: 'before', text: ann.commentBefore.trim() });
        }
        if (ann.comment?.trim()) {
          texts.push({ slot: 'after', text: ann.comment.trim() });
        }
        if (texts.length === 0) continue;
        const plyIndex = (ann.ply ?? 0) + 1; // tree plyIndex after the move
        const nodeId = findNodeId(input.forest, fileId, pathId, plyIndex);
        for (const t of texts) {
          const entry: TreeNodeComment = {
            fileId,
            pathId,
            displayName,
            ply: ann.ply ?? 0,
            slot: t.slot,
            text: t.text,
          };
          const list = byLineKey.get(lineKey) ?? [];
          list.push(t.text);
          byLineKey.set(lineKey, list);
          if (nodeId) {
            const atNode = byNodeId.get(nodeId) ?? [];
            atNode.push(entry);
            byNodeId.set(nodeId, atNode);
            nodeIdsWithComments.add(nodeId);
          }
        }
      }
    }
  }

  return { byNodeId, byLineKey, nodeIdsWithComments };
}

export function commentsForNode(
  index: TreeCommentIndex | null | undefined,
  node: OpeningTreeNode,
): TreeNodeComment[] {
  if (!index) return [];
  return index.byNodeId.get(node.id) ?? [];
}
