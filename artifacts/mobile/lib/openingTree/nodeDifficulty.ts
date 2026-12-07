/**
 * Lot 07 — move/position difficulty from ledger events for a tree node.
 * Reuses the frequent-error threshold (≥3 distinct presentations with a miss).
 */
import { openingStatsLineKey } from '../openingStats/identity.ts';
import type { OpeningMoveAttemptEvent } from '../openingStats/types.ts';
import { isTechnicalOutcome } from '../openingStats/rates.ts';
import type { OpeningTreeNode } from './types.ts';
import { TREE_FREQUENT_ERROR_MIN_PRESENTATIONS } from './readingMode.ts';

export type NodeMovePerformance = {
  /** Distinct sessions that presented this ply on a line through the node. */
  presentations: number;
  presentationsWithError: number;
  firstTryCorrect: number;
  firstTryDenominator: number;
  lastActivityAtIso: string | null;
  hintsUsed: number;
  /** True when ≥3 distinct presentations contained an error. */
  isFrequentError: boolean;
};

function isMiss(e: OpeningMoveAttemptEvent): boolean {
  return (
    e.outcome === 'wrong-legal' ||
    e.revealed ||
    e.outcome === 'revealed' ||
    e.outcome === 'correct-after-reveal'
  );
}

/**
 * Aggregate performance for the move that *arrived* at `node` (plyIndex-1 events
 * on lines through the node). Root has no played move → empty performance.
 */
export function buildNodeMovePerformance(input: {
  node: OpeningTreeNode;
  events: readonly OpeningMoveAttemptEvent[];
}): NodeMovePerformance {
  if (input.node.plyIndex <= 0 || !input.node.san) {
    return {
      presentations: 0,
      presentationsWithError: 0,
      firstTryCorrect: 0,
      firstTryDenominator: 0,
      lastActivityAtIso: null,
      hintsUsed: 0,
      isFrequentError: false,
    };
  }
  const ply = input.node.plyIndex - 1;
  const lineKeys = new Set(input.node.lineKeysThrough);
  type Sess = {
    hadMiss: boolean;
    firstTryOk: boolean;
    evaluated: boolean;
    hints: number;
    atIso: string;
  };
  const bySession = new Map<string, Sess>();
  let firstTryCorrect = 0;
  let firstTryDenominator = 0;
  let hintsUsed = 0;
  let lastActivityAtIso: string | null = null;

  for (const e of input.events) {
    if (isTechnicalOutcome(e.outcome)) continue;
    if (e.plyIndex !== ply) continue;
    const key = openingStatsLineKey(e.line.fileId, e.line.pathId);
    if (!lineKeys.has(key)) continue;
    let row = bySession.get(e.sessionId);
    if (!row) {
      row = {
        hadMiss: false,
        firstTryOk: false,
        evaluated: false,
        hints: 0,
        atIso: e.atIso,
      };
      bySession.set(e.sessionId, row);
    }
    if (e.atIso > row.atIso) row.atIso = e.atIso;
    if (isMiss(e)) row.hadMiss = true;
    if (e.hintUsed || e.assisted) row.hints += 1;
    if (
      e.outcome === 'correct-first-try' ||
      e.outcome === 'correct-after-error' ||
      e.outcome === 'correct-assisted' ||
      e.outcome === 'correct-after-reveal' ||
      e.outcome === 'wrong-legal' ||
      e.outcome === 'revealed'
    ) {
      row.evaluated = true;
      firstTryDenominator += 1;
      if (e.firstTrySuccess || e.outcome === 'correct-first-try') {
        firstTryCorrect += 1;
        row.firstTryOk = true;
      }
    }
  }

  for (const row of bySession.values()) {
    hintsUsed += row.hints;
    if (!lastActivityAtIso || row.atIso > lastActivityAtIso) {
      lastActivityAtIso = row.atIso;
    }
  }
  const presentations = bySession.size;
  const presentationsWithError = [...bySession.values()].filter((s) => s.hadMiss)
    .length;

  return {
    presentations,
    presentationsWithError,
    firstTryCorrect,
    firstTryDenominator,
    lastActivityAtIso,
    hintsUsed,
    isFrequentError:
      presentationsWithError >= TREE_FREQUENT_ERROR_MIN_PRESENTATIONS,
  };
}

/** Precompute difficulty for every node (single event pass per forest). */
export function buildForestMovePerformance(input: {
  nodes: ReadonlyMap<string, OpeningTreeNode>;
  events: readonly OpeningMoveAttemptEvent[];
}): Map<string, NodeMovePerformance> {
  const out = new Map<string, NodeMovePerformance>();
  for (const node of input.nodes.values()) {
    out.set(node.id, buildNodeMovePerformance({ node, events: input.events }));
  }
  return out;
}
