/**
 * Lot 07 — repertoire search for the interactive tree.
 * Uses in-memory indexes from the already-built forest — never re-parses PGN
 * on every keystroke.
 */
import { Chess } from 'chess.js';
import { chessPositionKey, normalizeStartFen } from './positionIdentity.ts';
import type { OpeningTreeForest, OpeningTreeLineRef, OpeningTreeNode } from './types.ts';

export type TreeSearchHitKind =
  | 'opening-name'
  | 'folder-name'
  | 'san-sequence'
  | 'fen'
  | 'comment';

export type TreeSearchHit = {
  kind: TreeSearchHitKind;
  score: number;
  line: OpeningTreeLineRef;
  /** Node id to open (exact ply when known). */
  nodeId: string | null;
  /** Matched snippet for UI. */
  label: string;
};

function normalizeQuery(q: string): string {
  return q.trim().toLowerCase().replace(/\s+/g, ' ');
}

function looksLikeFen(q: string): boolean {
  return q.includes('/') && q.split(/\s+/).length >= 1 && q.split('/').length >= 6;
}

function tryPositionKey(raw: string): string | null {
  try {
    const fen = normalizeStartFen(raw.includes(' ') ? raw : `${raw} w - - 0 1`);
    new Chess(fen);
    return chessPositionKey(fen);
  } catch {
    return null;
  }
}

function nodeForLinePrefix(
  forest: OpeningTreeForest,
  line: OpeningTreeLineRef,
  plyCount: number,
): string | null {
  const startKey = normalizeStartFen(line.startFen);
  // Walk children by SAN.
  let node: OpeningTreeNode | undefined;
  for (const rootId of forest.roots) {
    const root = forest.nodes.get(rootId);
    if (!root) continue;
    if (chessPositionKey(root.fen) === chessPositionKey(startKey) || root.fen === startKey) {
      node = root;
      break;
    }
  }
  if (!node) {
    // Fallback: match by lineKeysThrough on root with matching start.
    for (const rootId of forest.roots) {
      const root = forest.nodes.get(rootId)!;
      if (root.lineKeysThrough.some((k) => k.startsWith(line.fileId))) {
        node = root;
        break;
      }
    }
  }
  if (!node) return null;
  const limit = Math.min(plyCount, line.pathSans.length);
  for (let i = 0; i < limit; i += 1) {
    const san = line.pathSans[i]!;
    let next: OpeningTreeNode | undefined;
    for (const childId of node.childIds) {
      const child = forest.nodes.get(childId);
      if (child?.san === san) {
        next = child;
        break;
      }
    }
    if (!next) return node.id;
    node = next;
  }
  return node.id;
}

/**
 * Search forest lines. Optional `commentIndex` maps lineKey → comment texts.
 */
export function searchOpeningTree(input: {
  forest: OpeningTreeForest;
  query: string;
  limit?: number;
  commentIndex?: ReadonlyMap<string, readonly string[]>;
}): TreeSearchHit[] {
  const q = normalizeQuery(input.query);
  if (!q) return [];
  const limit = input.limit ?? 40;
  const hits: TreeSearchHit[] = [];

  if (looksLikeFen(input.query.trim())) {
    const key = tryPositionKey(input.query.trim());
    if (key) {
      for (const node of input.forest.nodes.values()) {
        if (node.positionKey !== key) continue;
        for (const lineKey of node.lineKeysThrough) {
          // lineKeysThrough uses openingStatsLineKey = fileId:pathId
          const match = input.forest.lines.find(
            (l) => `${l.fileId}:${l.pathId}` === lineKey,
          );
          if (!match) continue;
          hits.push({
            kind: 'fen',
            score: 100,
            line: match,
            nodeId: node.id,
            label: match.displayName,
          });
          if (hits.length >= limit) return hits;
        }
      }
    }
  }

  const sanCompact = q.replace(/\d+\.+/g, '').replace(/\s+/g, ' ').trim();

  for (const line of input.forest.lines) {
    const name = line.displayName.toLowerCase();
    const folder = line.folderName.toLowerCase();
    const sans = line.pathSans.join(' ').toLowerCase();
    const sansJoined = line.pathSans.join('').toLowerCase();

    if (name.includes(q)) {
      hits.push({
        kind: 'opening-name',
        score: name.startsWith(q) ? 90 : 70,
        line,
        nodeId: nodeForLinePrefix(input.forest, line, 0),
        label: line.displayName,
      });
    } else if (folder.includes(q)) {
      hits.push({
        kind: 'folder-name',
        score: 60,
        line,
        nodeId: nodeForLinePrefix(input.forest, line, 0),
        label: `${line.folderName} · ${line.displayName}`,
      });
    } else if (
      sanCompact.length >= 2 &&
      (sans.includes(sanCompact) || sansJoined.includes(sanCompact.replace(/\s+/g, '')))
    ) {
      // Jump near the matched ply when possible.
      const tokens = sanCompact.split(' ').filter(Boolean);
      let ply = 0;
      for (let i = 0; i < line.pathSans.length; i += 1) {
        if (line.pathSans[i]!.toLowerCase() === tokens[0]) {
          ply = i + 1;
          break;
        }
      }
      hits.push({
        kind: 'san-sequence',
        score: 80,
        line,
        nodeId: nodeForLinePrefix(input.forest, line, ply),
        label: `${line.displayName} · ${line.pathSans.slice(0, 8).join(' ')}`,
      });
    } else if (input.commentIndex) {
      const comments = input.commentIndex.get(`${line.fileId}:${line.pathId}`);
      if (comments?.some((c) => c.toLowerCase().includes(q))) {
        hits.push({
          kind: 'comment',
          score: 50,
          line,
          nodeId: nodeForLinePrefix(input.forest, line, 0),
          label: line.displayName,
        });
      }
    }
    if (hits.length >= limit * 3) break;
  }

  hits.sort((a, b) => b.score - a.score || a.label.localeCompare(b.label));
  // Dedupe by fileId:pathId keeping best score.
  const seen = new Set<string>();
  const out: TreeSearchHit[] = [];
  for (const hit of hits) {
    const key = `${hit.line.fileId}:${hit.line.pathId}:${hit.kind}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(hit);
    if (out.length >= limit) break;
  }
  return out;
}
