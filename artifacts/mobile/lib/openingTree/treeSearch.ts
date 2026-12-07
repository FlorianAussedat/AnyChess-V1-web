/**
 * Lot 07 — repertoire search for the interactive tree.
 * Uses in-memory indexes from the already-built forest — never re-parses PGN
 * on every keystroke.
 */
import { Chess } from 'chess.js';
import { normalizeMoveInputToEnglish } from '../chess/notation.ts';
import { openingStatsLineKey } from '../openingStats/identity.ts';
import { chessPositionKey, normalizeStartFen } from './positionIdentity.ts';
import type { OpeningTreeForest, OpeningTreeLineRef, OpeningTreeNode } from './types.ts';
import type { TreeNodeComment } from './nodeComments.ts';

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
  /** Composite identity for multiparty / shared path disambiguation. */
  compositeId?: string;
};

export type TreeSearchResult = {
  hits: TreeSearchHit[];
  /** Total matches before the limit was applied. */
  totalMatched: number;
  /** Extra matches not shown because of the limit. */
  truncatedCount: number;
};

function normalizeQuery(q: string): string {
  return q.trim().toLowerCase().replace(/\s+/g, ' ');
}

function looksLikeFen(q: string): boolean {
  return q.includes('/') && q.split('/').length >= 6;
}

/** True when the query supplies enough FEN fields to avoid silent defaults. */
function fenFieldsComplete(raw: string): boolean {
  const parts = raw.trim().split(/\s+/);
  // Require board + side + castling at minimum; do not invent castling rights.
  return parts.length >= 3 && Boolean(parts[0]) && Boolean(parts[1]) && Boolean(parts[2]);
}

function tryPositionKeyStrict(raw: string): string | null {
  if (!fenFieldsComplete(raw)) return null;
  try {
    const parts = raw.trim().split(/\s+/);
    const fen =
      parts.length >= 6
        ? parts.slice(0, 6).join(' ')
        : parts.length >= 4
          ? `${parts.slice(0, 4).join(' ')} 0 1`
          : null;
    if (!fen) return null;
    new Chess(fen);
    return chessPositionKey(fen);
  } catch {
    return null;
  }
}

function tokenizeSanQuery(q: string): string[] {
  const stripped = q
    .replace(/\d+\.+/g, ' ')
    .replace(/[()]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!stripped) return [];
  return stripped
    .split(' ')
    .map((tok) => normalizeMoveInputToEnglish(tok).toLowerCase())
    .filter(Boolean);
}

function findSanSequenceEndPly(
  pathSans: readonly string[],
  tokens: readonly string[],
): number | null {
  if (tokens.length === 0) return null;
  const path = pathSans.map((s) => s.toLowerCase());
  for (let i = 0; i <= path.length - tokens.length; i += 1) {
    let ok = true;
    for (let j = 0; j < tokens.length; j += 1) {
      if (path[i + j] !== tokens[j]) {
        ok = false;
        break;
      }
    }
    if (ok) return i + tokens.length; // plyIndex after last matched move
  }
  return null;
}

function nodeForLinePrefix(
  forest: OpeningTreeForest,
  line: OpeningTreeLineRef,
  plyCount: number,
): string | null {
  const startKey = normalizeStartFen(line.startFen);
  let node: OpeningTreeNode | undefined;
  for (const rootId of forest.roots) {
    const root = forest.nodes.get(rootId);
    if (!root) continue;
    if (
      chessPositionKey(root.fen) === chessPositionKey(startKey) ||
      root.fen === startKey
    ) {
      // Prefer a root that actually carries this line.
      const lineKey = openingStatsLineKey(line.fileId, line.pathId);
      if (root.lineKeysThrough.includes(lineKey) || forest.roots.length === 1) {
        node = root;
        break;
      }
      if (!node) node = root;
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
 * Search forest lines. Optional `commentIndex` maps lineKey → comment texts
 * or detailed TreeNodeComment entries for precise node targeting.
 */
export function searchOpeningTree(input: {
  forest: OpeningTreeForest;
  query: string;
  limit?: number;
  commentIndex?:
    | ReadonlyMap<string, readonly string[]>
    | ReadonlyMap<string, readonly TreeNodeComment[]>;
}): TreeSearchHit[] {
  return searchOpeningTreeDetailed(input).hits;
}

export function searchOpeningTreeDetailed(input: {
  forest: OpeningTreeForest;
  query: string;
  limit?: number;
  commentIndex?:
    | ReadonlyMap<string, readonly string[]>
    | ReadonlyMap<string, readonly TreeNodeComment[]>;
}): TreeSearchResult {
  const q = normalizeQuery(input.query);
  if (!q) return { hits: [], totalMatched: 0, truncatedCount: 0 };
  const limit = input.limit ?? 40;
  const hits: TreeSearchHit[] = [];

  if (looksLikeFen(input.query.trim())) {
    const key = tryPositionKeyStrict(input.query.trim());
    if (key) {
      for (const node of input.forest.nodes.values()) {
        if (node.positionKey !== key) continue;
        for (const lineKey of node.lineKeysThrough) {
          const match = input.forest.lines.find(
            (l) => openingStatsLineKey(l.fileId, l.pathId) === lineKey,
          );
          if (!match) continue;
          hits.push({
            kind: 'fen',
            score: 100,
            line: match,
            nodeId: node.id,
            label: match.displayName,
            compositeId: `${match.fileId}:${match.pathId}:${normalizeStartFen(match.startFen)}:${node.id}`,
          });
        }
      }
    }
    // Incomplete FEN: do not invent side-to-move / castling defaults.
  }

  // Preserve original casing so French piece letters (C/F/T/D/R) convert correctly.
  const sanTokens = tokenizeSanQuery(input.query.trim());

  for (const line of input.forest.lines) {
    const name = line.displayName.toLowerCase();
    const folder = line.folderName.toLowerCase();
    const lineKey = openingStatsLineKey(line.fileId, line.pathId);
    const compositeBase = `${line.fileId}:${line.pathId}:${normalizeStartFen(line.startFen)}`;

    if (name.includes(q)) {
      hits.push({
        kind: 'opening-name',
        score: name.startsWith(q) ? 90 : 70,
        line,
        nodeId: nodeForLinePrefix(input.forest, line, 0),
        label: line.displayName,
        compositeId: `${compositeBase}:name`,
      });
    } else if (folder.includes(q)) {
      hits.push({
        kind: 'folder-name',
        score: 60,
        line,
        nodeId: nodeForLinePrefix(input.forest, line, 0),
        label: `${line.folderName} · ${line.displayName}`,
        compositeId: `${compositeBase}:folder`,
      });
    }

    if (sanTokens.length >= 1) {
      const endPly = findSanSequenceEndPly(line.pathSans, sanTokens);
      if (endPly != null) {
        hits.push({
          kind: 'san-sequence',
          score: 80 + Math.min(20, sanTokens.length),
          line,
          nodeId: nodeForLinePrefix(input.forest, line, endPly),
          label: `${line.displayName} · ${line.pathSans.slice(0, Math.max(8, endPly)).join(' ')}`,
          compositeId: `${compositeBase}:san:${endPly}`,
        });
      }
    }

    if (input.commentIndex) {
      const raw = input.commentIndex.get(lineKey);
      if (raw && raw.length > 0) {
        if (typeof raw[0] === 'string') {
          const texts = raw as readonly string[];
          if (texts.some((c) => c.toLowerCase().includes(q))) {
            hits.push({
              kind: 'comment',
              score: 50,
              line,
              nodeId: nodeForLinePrefix(input.forest, line, 0),
              label: line.displayName,
              compositeId: `${compositeBase}:comment`,
            });
          }
        } else {
          const detailed = raw as readonly TreeNodeComment[];
          for (const c of detailed) {
            if (!c.text.toLowerCase().includes(q)) continue;
            const targetPly = c.slot === 'before' ? c.ply : c.ply + 1;
            hits.push({
              kind: 'comment',
              score: 55,
              line,
              nodeId: nodeForLinePrefix(input.forest, line, targetPly),
              label: `${line.displayName} · ${c.text.slice(0, 80)}`,
              compositeId: c.compositeId,
            });
          }
        }
      }
    }
  }

  hits.sort((a, b) => b.score - a.score || a.label.localeCompare(b.label));
  const seen = new Set<string>();
  const unique: TreeSearchHit[] = [];
  for (const hit of hits) {
    const key =
      hit.compositeId ??
      `${hit.line.fileId}:${hit.line.pathId}:${hit.kind}:${hit.nodeId ?? ''}`;
    if (seen.has(key)) continue;
    seen.add(key);
    unique.push(hit);
  }
  const totalMatched = unique.length;
  const limited = unique.slice(0, limit);
  return {
    hits: limited,
    totalMatched,
    truncatedCount: Math.max(0, totalMatched - limited.length),
  };
}

/** i18n key suffix for hit kinds (prefix with openings.treeSearchKind). */
export function treeSearchHitKindMessageKey(kind: TreeSearchHitKind): string {
  switch (kind) {
    case 'opening-name':
      return 'openings.treeSearchKindOpening';
    case 'folder-name':
      return 'openings.treeSearchKindFolder';
    case 'san-sequence':
      return 'openings.treeSearchKindSan';
    case 'fen':
      return 'openings.treeSearchKindFen';
    case 'comment':
      return 'openings.treeSearchKindComment';
    default:
      return 'openings.treeSearchKindOpening';
  }
}
