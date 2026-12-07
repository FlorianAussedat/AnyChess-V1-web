/**
 * Lot 07 — attach PGN comments to tree nodes without mutating sources.
 *
 * before → node at the position *before* the move
 * after  → node at the position *after* the move
 *
 * Exact path + startFen + gameIndex identity avoids multiparty / shared-prefix
 * duplicates. Complexity: O(forest lines + extracted annotations), not
 * O(annotations × nodes) linear scans.
 */
import { extractOpeningLinesFromPgn } from '../repertoire/extractOpeningLinesFromPgn.ts';
import type { StoredPgnFile } from '../repertoire/storage/types.ts';
import { openingStatsLineKey } from '../openingStats/identity.ts';
import { normalizeStartFen } from './positionIdentity.ts';
import type { OpeningTreeForest, OpeningTreeNode } from './types.ts';

export type TreeNodeComment = {
  fileId: string;
  pathId: string;
  displayName: string;
  ply: number;
  slot: 'before' | 'after';
  text: string;
  /** Start FEN of the source game (multiparty disambiguation). */
  startFen: string;
  /** 0-based game index inside the PGN file. */
  gameIndex: number;
  /** Composite identity for de-duplication. */
  compositeId: string;
};

export type TreeCommentIndex = {
  /** nodeId → comments at that position. */
  byNodeId: Map<string, TreeNodeComment[]>;
  /** lineKey → all comment texts (for search). */
  byLineKey: Map<string, string[]>;
  /** lineKey → comments with ply for precise search hits. */
  byLineKeyDetailed: Map<string, TreeNodeComment[]>;
  /** nodeIds that have at least one comment. */
  nodeIdsWithComments: Set<string>;
};

function sansKey(sans: readonly string[]): string {
  return sans.join(' ');
}

function buildForestIndexes(forest: OpeningTreeForest): {
  pathByFileSans: Map<string, { pathId: string; startFen: string; displayName: string }>;
  nodeByLinePly: Map<string, string>;
} {
  const pathByFileSans = new Map<
    string,
    { pathId: string; startFen: string; displayName: string }
  >();
  for (const line of forest.lines) {
    const key = `${line.fileId}\0${sansKey(line.pathSans)}\0${normalizeStartFen(line.startFen)}`;
    // Prefer first exact registration; later identical paths share identity.
    if (!pathByFileSans.has(key)) {
      pathByFileSans.set(key, {
        pathId: line.pathId,
        startFen: normalizeStartFen(line.startFen),
        displayName: line.displayName,
      });
    }
  }

  const nodeByLinePly = new Map<string, string>();
  for (const node of forest.nodes.values()) {
    for (const lineKey of node.lineKeysThrough) {
      nodeByLinePly.set(`${lineKey}\0${node.plyIndex}`, node.id);
    }
  }
  return { pathByFileSans, nodeByLinePly };
}

function pushUnique(
  map: Map<string, TreeNodeComment[]>,
  key: string,
  entry: TreeNodeComment,
): void {
  const list = map.get(key) ?? [];
  if (list.some((c) => c.compositeId === entry.compositeId)) return;
  list.push(entry);
  map.set(key, list);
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
  const byLineKeyDetailed = new Map<string, TreeNodeComment[]>();
  const nodeIdsWithComments = new Set<string>();
  const filesById = new Map(input.files.map((f) => [f.id, f]));
  const fileIds = new Set(input.forest.lines.map((l) => l.fileId));
  const { pathByFileSans, nodeByLinePly } = buildForestIndexes(input.forest);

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
      const startFen = normalizeStartFen(line.startFen);
      const exactKey = `${fileId}\0${sansKey(line.sans)}\0${startFen}`;
      const matched = pathByFileSans.get(exactKey);
      if (!matched) {
        // No exact forest line — skip to avoid shared-prefix duplicates.
        continue;
      }
      const pathId = matched.pathId;
      const lineKey = openingStatsLineKey(fileId, pathId);
      const displayName =
        matched.displayName || file.displayName || file.filename;
      const gameIndex = line.gameIndex ?? 0;

      for (const ann of line.plyAnnotations ?? []) {
        const ply = ann.ply ?? 0;
        const slots: { slot: 'before' | 'after'; text: string }[] = [];
        if (ann.commentBefore?.trim()) {
          slots.push({ slot: 'before', text: ann.commentBefore.trim() });
        }
        if (ann.comment?.trim()) {
          slots.push({ slot: 'after', text: ann.comment.trim() });
        }
        for (const t of slots) {
          const compositeId = `${fileId}:${pathId}:${startFen}:${gameIndex}:${ply}:${t.slot}:${t.text}`;
          const entry: TreeNodeComment = {
            fileId,
            pathId,
            displayName,
            ply,
            slot: t.slot,
            text: t.text,
            startFen,
            gameIndex,
            compositeId,
          };

          const texts = byLineKey.get(lineKey) ?? [];
          if (!texts.includes(t.text)) {
            texts.push(t.text);
            byLineKey.set(lineKey, texts);
          }
          pushUnique(byLineKeyDetailed, lineKey, entry);

          // before → position before the move (plyIndex === ply)
          // after  → position after the move  (plyIndex === ply + 1)
          const targetPly = t.slot === 'before' ? ply : ply + 1;
          const nodeId = nodeByLinePly.get(`${lineKey}\0${targetPly}`);
          if (nodeId) {
            pushUnique(byNodeId, nodeId, entry);
            nodeIdsWithComments.add(nodeId);
          }
        }
      }
    }
  }

  return { byNodeId, byLineKey, byLineKeyDetailed, nodeIdsWithComments };
}

export function commentsForNode(
  index: TreeCommentIndex | null | undefined,
  node: OpeningTreeNode,
): TreeNodeComment[] {
  if (!index) return [];
  return index.byNodeId.get(node.id) ?? [];
}
