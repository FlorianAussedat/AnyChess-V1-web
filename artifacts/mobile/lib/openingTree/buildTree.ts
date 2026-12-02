/**
 * Build a prefix tree from repertoire lines (PR08).
 * Shared SAN prefixes collapse; distinct start FENs stay separate forests.
 */
import { Chess } from 'chess.js';
import { openingStatsLineKey } from '../openingStats/identity.ts';
import { DEFAULT_FEN } from '../repertoire/repertoireTree.ts';
import { chessPositionKey, normalizeStartFen } from './positionIdentity.ts';
import type {
  OpeningTreeForest,
  OpeningTreeLineRef,
  OpeningTreeNode,
  OpeningTreeNodeId,
  OpeningTreeSkippedLine,
} from './types.ts';
import type { OpeningTrainingSide } from '../openingStats/types.ts';

function nodeIdFor(
  startFenKey: string,
  sans: readonly string[],
): OpeningTreeNodeId {
  return `${startFenKey}|${sans.join(' ')}`;
}

function sideFromFen(fen: string): OpeningTrainingSide {
  return fen.split(/\s+/)[1] === 'b' ? 'black' : 'white';
}

function moveNumberFromFen(fen: string): number {
  const n = Number.parseInt(fen.split(/\s+/)[5] ?? '1', 10);
  return Number.isFinite(n) && n > 0 ? n : 1;
}

/**
 * Insert one line into the forest. Illegal SAN sequences stop at the failing
 * ply; an empty insert is reported as skipped/unrepresentable.
 */
function insertLine(
  nodes: Map<OpeningTreeNodeId, OpeningTreeNode>,
  rootsByStart: Map<string, OpeningTreeNodeId>,
  line: OpeningTreeLineRef,
  skipped: OpeningTreeSkippedLine[],
): void {
  const startFen = normalizeStartFen(line.startFen);
  const lineKey = openingStatsLineKey(line.fileId, line.pathId);
  const revision = {
    fileId: line.fileId,
    pathId: line.pathId,
    contentRevision: line.contentRevision,
  };

  let chess: Chess;
  try {
    chess = startFen === DEFAULT_FEN ? new Chess() : new Chess(startFen);
  } catch {
    skipped.push({
      lineKey,
      fileId: line.fileId,
      pathId: line.pathId,
      reason: 'invalid-start-fen',
      displayName: line.displayName,
    });
    return;
  }

  const rootFen = chess.fen();
  const startKey = rootFen;
  let rootId = rootsByStart.get(startKey);
  if (!rootId) {
    rootId = nodeIdFor(startKey, []);
    rootsByStart.set(startKey, rootId);
    nodes.set(rootId, {
      id: rootId,
      san: null,
      plyIndex: 0,
      moveNumber: moveNumberFromFen(rootFen),
      playedBy: null,
      sideToMove: sideFromFen(rootFen),
      fen: rootFen,
      positionKey: chessPositionKey(rootFen),
      parentId: null,
      childIds: [],
      lineKeysThrough: [],
      lineKeysEnding: [],
      lineRevisions: [],
      transpositionNodeIds: [],
    });
  }

  const touch = (id: OpeningTreeNodeId, ending: boolean) => {
    const node = nodes.get(id)!;
    if (!node.lineKeysThrough.includes(lineKey)) {
      node.lineKeysThrough.push(lineKey);
      node.lineRevisions.push(revision);
    }
    if (ending && !node.lineKeysEnding.includes(lineKey)) {
      node.lineKeysEnding.push(lineKey);
    }
  };

  touch(rootId, line.pathSans.length === 0);

  let parentId = rootId;
  const prefix: string[] = [];
  let playedCount = 0;
  let beforeFen = rootFen;
  for (let i = 0; i < line.pathSans.length; i += 1) {
    const san = line.pathSans[i]!;
    let played;
    try {
      played = chess.move(san);
    } catch {
      played = null;
    }
    if (!played) {
      skipped.push({
        lineKey,
        fileId: line.fileId,
        pathId: line.pathId,
        reason: 'illegal-san',
        displayName: line.displayName,
        failedSan: san,
        failedAtPly: i + 1,
      });
      break;
    }
    playedCount += 1;
    prefix.push(played.san);
    const afterFen = chess.fen();
    const id = nodeIdFor(startKey, prefix);
    let node = nodes.get(id);
    if (!node) {
      node = {
        id,
        san: played.san,
        plyIndex: i + 1,
        moveNumber: moveNumberFromFen(beforeFen),
        playedBy: sideFromFen(beforeFen),
        sideToMove: sideFromFen(afterFen),
        fen: afterFen,
        positionKey: chessPositionKey(afterFen),
        parentId,
        childIds: [],
        lineKeysThrough: [],
        lineKeysEnding: [],
        lineRevisions: [],
        transpositionNodeIds: [],
      };
      nodes.set(id, node);
      const parent = nodes.get(parentId)!;
      if (!parent.childIds.includes(id)) parent.childIds.push(id);
    }
    touch(id, i === line.pathSans.length - 1);
    parentId = id;
    beforeFen = afterFen;
  }

  if (line.pathSans.length > 0 && playedCount === 0) {
    // Already recorded as illegal-san / invalid — ensure root is not left
    // claiming a through-line that never advanced when path was non-empty.
    const root = nodes.get(rootId)!;
    root.lineKeysThrough = root.lineKeysThrough.filter((k) => k !== lineKey);
    root.lineKeysEnding = root.lineKeysEnding.filter((k) => k !== lineKey);
    root.lineRevisions = root.lineRevisions.filter(
      (r) => openingStatsLineKey(r.fileId, r.pathId) !== lineKey,
    );
  }
}

function linkTranspositions(
  nodes: Map<OpeningTreeNodeId, OpeningTreeNode>,
): void {
  const byPos = new Map<string, OpeningTreeNodeId[]>();
  for (const node of nodes.values()) {
    const list = byPos.get(node.positionKey) ?? [];
    list.push(node.id);
    byPos.set(node.positionKey, list);
  }
  for (const ids of byPos.values()) {
    if (ids.length < 2) continue;
    for (const id of ids) {
      const node = nodes.get(id)!;
      // Link only — never reparent. Keeps the tree acyclic.
      node.transpositionNodeIds = ids.filter((other) => other !== id);
    }
  }
}

export function buildOpeningTree(input: {
  lines: readonly OpeningTreeLineRef[];
  nowMs?: number;
}): OpeningTreeForest {
  const t0 = Date.now();
  const nodes = new Map<OpeningTreeNodeId, OpeningTreeNode>();
  const rootsByStart = new Map<string, OpeningTreeNodeId>();
  const skipped: OpeningTreeSkippedLine[] = [];

  for (const line of input.lines) {
    insertLine(nodes, rootsByStart, line, skipped);
  }
  const transposeStart = performance.now();
  linkTranspositions(nodes);
  const transposeMs = performance.now() - transposeStart;

  for (const node of nodes.values()) {
    node.childIds.sort((a, b) => {
      const sa = nodes.get(a)?.san ?? '';
      const sb = nodes.get(b)?.san ?? '';
      return sa.localeCompare(sb);
    });
  }

  // Drop empty roots that lost all lines after illegal inserts
  const roots = [...rootsByStart.values()]
    .filter((id) => {
      const n = nodes.get(id);
      return n && (n.lineKeysThrough.length > 0 || n.childIds.length > 0);
    })
    .sort();

  const nowMs = input.nowMs ?? Date.now();
  return {
    roots,
    nodes,
    lines: [...input.lines],
    skippedLines: skipped,
    builtAtIso: new Date(nowMs).toISOString(),
    durationMs: Date.now() - t0,
    nodeCount: nodes.size,
    transposeMs,
  };
}

export function getOpeningTreeNode(
  forest: OpeningTreeForest,
  id: OpeningTreeNodeId,
): OpeningTreeNode | null {
  return forest.nodes.get(id) ?? null;
}

export function openingTreePathToRoot(
  forest: OpeningTreeForest,
  id: OpeningTreeNodeId,
): OpeningTreeNode[] {
  const out: OpeningTreeNode[] = [];
  let cur = forest.nodes.get(id);
  while (cur) {
    out.push(cur);
    cur = cur.parentId ? forest.nodes.get(cur.parentId) : undefined;
  }
  return out.reverse();
}

export function openingTreeSansToNode(
  forest: OpeningTreeForest,
  id: OpeningTreeNodeId,
): string[] {
  return openingTreePathToRoot(forest, id)
    .map((n) => n.san)
    .filter((s): s is string => Boolean(s));
}
