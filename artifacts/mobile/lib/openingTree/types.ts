/**
 * Interactive openings tree model (0.0.8 PR08).
 * Derived from repertoire lines — not a second storage SoT.
 */
import type {
  OpeningExerciseModeId,
  OpeningTrainingSide,
} from '../openingStats/types.ts';
import type { OpeningMasteryAggregate } from '../openingRevision/aggregates.ts';

export type OpeningTreeLineRef = {
  fileId: string;
  pathId: string;
  folderId: string;
  displayName: string;
  folderName: string;
  side: OpeningTrainingSide | null;
  contentRevision: number;
  pathSans: string[];
  /** Start FEN for the line (custom setups supported). */
  startFen: string;
  favorite: boolean;
  tags: string[];
};

export type OpeningTreeNodeId = string;

export type OpeningTreeNode = {
  id: OpeningTreeNodeId;
  /** Empty for root. */
  san: string | null;
  /** Half-move index from start (0 = root). */
  plyIndex: number;
  moveNumber: number;
  /** Side that just played `san` (null at root). */
  playedBy: OpeningTrainingSide | null;
  /** Side to move in this position. */
  sideToMove: OpeningTrainingSide;
  fen: string;
  /** positionKey (FEN parts 1–4) for transposition identity. */
  positionKey: string;
  parentId: OpeningTreeNodeId | null;
  childIds: OpeningTreeNodeId[];
  /** Lines whose SAN sequence passes through this node. */
  lineKeysThrough: string[];
  /** Lines whose last ply ends exactly here. */
  lineKeysEnding: string[];
  /** fileId:pathId:contentRevision for through-lines. */
  lineRevisions: { fileId: string; pathId: string; contentRevision: number }[];
  /** Other node ids with the same positionKey (different move order). */
  transpositionNodeIds: OpeningTreeNodeId[];
};

export type OpeningTreeSkippedLine = {
  lineKey: string;
  fileId: string;
  pathId: string;
  reason: 'invalid-start-fen' | 'illegal-san';
  displayName: string;
  failedSan?: string;
  failedAtPly?: number;
};

export type OpeningTreeForest = {
  /** One root per distinct start FEN (never merge different starts). */
  roots: OpeningTreeNodeId[];
  nodes: Map<OpeningTreeNodeId, OpeningTreeNode>;
  lines: OpeningTreeLineRef[];
  /** Lines that could not be fully represented (do not block the rest). */
  skippedLines: OpeningTreeSkippedLine[];
  builtAtIso: string;
  durationMs: number;
  nodeCount: number;
  transposeMs?: number;
};

export type OpeningTreeNodeStats = OpeningMasteryAggregate & {
  lineCount: number;
  endingLineCount: number;
  continuationCount: number;
  neverEvaluated: number;
  mode: OpeningExerciseModeId;
  /** Pedagogical counts over complete descendant lines (not trunk-only). */
  pedagogy?: {
    unworked: number;
    learning: number;
    acquired: number;
    consolidate: number;
    acquiredPercent: number | null;
  };
};

export type OpeningTreeViewMode = 'graphic' | 'vertical';
