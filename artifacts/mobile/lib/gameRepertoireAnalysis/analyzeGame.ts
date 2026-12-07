/**
 * Compare an imported personal game against the user's repertoire.
 * Correspondence only — never Stockfish quality judgments.
 *
 * Conformity (single rule):
 *   numerator   = user moves that are conforming | alternate-conforming | transposition-return
 *                 while the game is still (or again) in book for the purpose of success counting
 *   denominator = numerator + personal-exit moves (user left while continuations existed)
 *   Never counted in the denominator: end-of-preparation, opponent-exit, uncovered,
 *   out-of-book, undetermined. Opponent exit ⇒ 100% if all prior user moves succeeded.
 */
import { Chess } from 'chess.js';
import { positionKey } from '../repertoire/repertoireTree.ts';
import {
  lookupAlternateContinuations,
  type AlternateContinuationHit,
  type AlternateMoveIndex,
} from '../repertoire/alternateContinuations.ts';
import type { ImportedChessGame } from '../gameLibrary/types.ts';
import { knownSansAtPosition, lineKey } from './buildRepertoireIndex.ts';
import type {
  AnalyzeGameInput,
  GameRepertoireCoverage,
  GameRepertoireExitCause,
  GameRepertoireMatchedLine,
  GameRepertoireMoveAnnotation,
  GameRepertoireMoveKind,
  GameRepertoireReport,
} from './types.ts';

function sideToMove(fen: string): 'white' | 'black' {
  const part = fen.trim().split(/\s+/)[1];
  return part === 'b' ? 'black' : 'white';
}

/** Full-move number from FEN field 6 (respects custom starts / black to move). */
export function moveNumberFromFen(fen: string): number {
  const parts = fen.trim().split(/\s+/);
  const n = Number(parts[5]);
  return Number.isFinite(n) && n >= 1 ? Math.floor(n) : 1;
}

function uciFromMove(move: { from: string; to: string; promotion?: string | null }): string {
  return `${move.from}${move.to}${move.promotion ?? ''}`;
}

function openingLabel(
  game: ImportedChessGame,
  hits: AlternateContinuationHit[],
): string | null {
  if (game.headers.opening) {
    return game.headers.variation
      ? `${game.headers.opening} — ${game.headers.variation}`
      : game.headers.opening;
  }
  if (game.headers.eco) return game.headers.eco;
  const named = hits.find((h) => h.lineName || h.displayName);
  return named?.lineName || named?.displayName || null;
}

function toMatchedLine(
  hit: AlternateContinuationHit,
  divergencePlyIndex?: number | null,
): GameRepertoireMatchedLine {
  return {
    fileId: hit.fileId,
    pathId: hit.pathId,
    folderId: hit.folderId,
    displayName: hit.displayName,
    lineName: hit.lineName ?? null,
    reviewEligible: hit.reviewEligible,
    lineKey: hit.lineKey || lineKey(hit.fileId, hit.pathId),
    divergencePlyIndex:
      divergencePlyIndex !== undefined ? divergencePlyIndex : hit.plyIndex,
  };
}

function rememberMatched(
  map: Map<string, GameRepertoireMatchedLine>,
  hit: AlternateContinuationHit,
  divergencePlyIndex?: number | null,
): void {
  const next = toMatchedLine(hit, divergencePlyIndex);
  const prev = map.get(next.lineKey);
  if (!prev) {
    map.set(next.lineKey, next);
    return;
  }
  // Keep the latest ply index seen for this line (course anchor without divergence).
  const ply =
    next.divergencePlyIndex != null &&
    (prev.divergencePlyIndex == null ||
      next.divergencePlyIndex >= prev.divergencePlyIndex)
      ? next.divergencePlyIndex
      : prev.divergencePlyIndex;
  map.set(next.lineKey, { ...prev, ...next, divergencePlyIndex: ply });
}

function linesFromHits(
  hits: AlternateContinuationHit[],
): GameRepertoireMatchedLine[] {
  const map = new Map<string, GameRepertoireMatchedLine>();
  for (const h of hits) {
    // Each variant keeps its own plyIndex at the divergence FEN.
    const m = toMatchedLine(h, h.plyIndex);
    if (!map.has(m.lineKey)) map.set(m.lineKey, m);
  }
  return [...map.values()];
}

function tryLoadFen(fen: string): Chess | null {
  try {
    return new Chess(fen);
  } catch {
    return null;
  }
}

/**
 * Walk the game main line and classify each ply against the repertoire index.
 */
export function analyzeGameAgainstRepertoire(
  input: AnalyzeGameInput,
): GameRepertoireReport {
  const t0 = performance.now();
  const { game, userSide, index } = input;
  const annotations: GameRepertoireMoveAnnotation[] = [];
  const matchedLineKeys = new Map<string, GameRepertoireMatchedLine>();

  const emptyReport = (
    coverage: GameRepertoireCoverage,
    extra?: Partial<GameRepertoireReport>,
  ): GameRepertoireReport => ({
    gameId: game.id,
    userSide,
    sideSource: 'explicit',
    coverage,
    openingLabel: openingLabel(game, []),
    matchedLines: [],
    divergenceLines: [],
    conformingPersonalMoves: 0,
    conformingPersonalDenominator: 0,
    firstExitPly: null,
    firstExitSan: null,
    exitCause: coverage === 'uncovered' || coverage === 'empty-repertoire' ? 'uncovered' : 'none',
    preparedMovesAtExit: [],
    fenBeforeExit: null,
    divergencePlyIndex: null,
    annotations: [],
    transpositionReturns: 0,
    repertoireLineCount: index.pathCount,
    indexPlyCount: index.plyCount,
    analyzedAtIso: new Date(input.nowMs ?? Date.now()).toISOString(),
    durationMs: performance.now() - t0,
    gameFingerprint: game.fingerprint,
    ...extra,
  });

  if (index.pathCount === 0) {
    return emptyReport('empty-repertoire');
  }

  const chess = tryLoadFen(game.initialFen);
  if (!chess) {
    return emptyReport('invalid-fen');
  }

  let everInBook = false;
  let inBook = false;
  let firstExitPly: number | null = null;
  let firstExitSan: string | null = null;
  let exitCause: GameRepertoireExitCause = 'none';
  let preparedMovesAtExit: string[] = [];
  let fenBeforeExit: string | null = null;
  let divergencePlyIndex: number | null = null;
  let divergenceHits: AlternateContinuationHit[] = [];
  let transpositionReturns = 0;
  let activeLineKey: string | null = null;
  let preferFileId: string | null = null;
  let preferPathId: string | null = null;
  const historySans: string[] = [];

  for (const move of game.moves) {
    const fenBefore = chess.fen();
    const playedBy = sideToMove(fenBefore);
    const isUserMove = playedBy === userSide;
    const known = knownSansAtPosition(index, fenBefore, positionKey);
    const moveNumber = moveNumberFromFen(fenBefore);

    let played;
    try {
      played = chess.move(move.san);
    } catch {
      played = null;
    }
    if (!played) {
      annotations.push({
        ply: move.ply,
        moveNumber,
        san: move.san,
        fenBefore,
        fenAfter: fenBefore,
        playedBy,
        kind: 'undetermined',
        knownSans: known.sans,
        hit: null,
        isUserMove,
      });
      break;
    }

    const fenAfter = chess.fen();
    const uci = uciFromMove(played);
    let kind: GameRepertoireMoveKind = 'out-of-book';
    let hit: AlternateContinuationHit | null = null;

    if (!inBook && !everInBook) {
      // Still seeking first repertoire contact.
      if (known.sans.length === 0) {
        kind = historySans.length === 0 ? 'uncovered' : 'uncovered';
      } else {
        const lookup = lookupAlternateContinuations(index, fenBefore, uci, {
          historySans,
          preferActivated: false,
        });
        if (lookup.kind === 'hit') {
          hit = lookup.selected;
          everInBook = true;
          inBook = true;
          // First contact is never an out→in "return" (return requires a prior exit).
          kind = 'conforming';
          rememberMatched(matchedLineKeys, hit);
          activeLineKey = hit.lineKey;
          preferFileId = hit.fileId;
          preferPathId = hit.pathId;
        } else {
          // Continuations exist but this move isn't one — still not "in book" yet
          // if we never entered; treat as uncovered until a hit, unless it's the
          // user's move with known options from a position that could be a start.
          if (isUserMove) {
            kind = 'personal-exit';
            everInBook = true; // we had coverage at this node
            inBook = false;
            if (firstExitPly == null) {
              firstExitPly = move.ply;
              firstExitSan = played.san;
              exitCause = 'personal';
              fenBeforeExit = fenBefore;
              preparedMovesAtExit = known.sans;
              divergenceHits = known.hits;
              divergencePlyIndex = known.hits[0]?.plyIndex ?? historySans.length;
            }
          } else {
            kind = 'opponent-exit';
            everInBook = true;
            inBook = false;
            if (firstExitPly == null) {
              firstExitPly = move.ply;
              firstExitSan = played.san;
              exitCause = 'opponent';
              fenBeforeExit = fenBefore;
              preparedMovesAtExit = known.sans;
              divergenceHits = known.hits;
              divergencePlyIndex = known.hits[0]?.plyIndex ?? historySans.length;
            }
          }
        }
      }
    } else if (inBook) {
      if (known.sans.length === 0) {
        // Leaf of preparation — natural end. Do not penalize conformity.
        kind = 'end-of-preparation';
        inBook = false;
        if (firstExitPly == null) {
          firstExitPly = move.ply;
          firstExitSan = played.san;
          exitCause = 'end-of-preparation';
          fenBeforeExit = fenBefore;
          preparedMovesAtExit = [];
          divergenceHits = [];
          divergencePlyIndex = historySans.length;
        }
      } else {
        const lookup = lookupAlternateContinuations(index, fenBefore, uci, {
          historySans,
          preferFileId,
          preferPathId,
          preferActivated: false,
        });
        if (lookup.kind === 'hit') {
          hit = lookup.selected;
          rememberMatched(matchedLineKeys, hit);
          const sameLine = activeLineKey != null && hit.lineKey === activeLineKey;
          // While already in book, a line change is an alternate — not a new "return".
          // True out→in transposition is counted only in the !inBook branch.
          kind = !sameLine && activeLineKey ? 'alternate-conforming' : 'conforming';
          activeLineKey = hit.lineKey;
          preferFileId = hit.fileId;
          preferPathId = hit.pathId;
        } else if (isUserMove) {
          kind = 'personal-exit';
          inBook = false;
          if (firstExitPly == null) {
            firstExitPly = move.ply;
            firstExitSan = played.san;
            exitCause = 'personal';
            fenBeforeExit = fenBefore;
            preparedMovesAtExit = known.sans;
            divergenceHits = known.hits;
            divergencePlyIndex = known.hits[0]?.plyIndex ?? historySans.length;
          }
        } else {
          kind = 'opponent-exit';
          inBook = false;
          if (firstExitPly == null) {
            firstExitPly = move.ply;
            firstExitSan = played.san;
            exitCause = 'opponent';
            fenBeforeExit = fenBefore;
            preparedMovesAtExit = known.sans;
            divergenceHits = known.hits;
            divergencePlyIndex = known.hits[0]?.plyIndex ?? historySans.length;
          }
        }
      }
    } else {
      // Out of book after having been in book — look for a single return.
      if (known.sans.length > 0) {
        const lookup = lookupAlternateContinuations(index, fenBefore, uci, {
          historySans,
          preferActivated: false,
        });
        if (lookup.kind === 'hit') {
          hit = lookup.selected;
          kind = 'transposition-return';
          transpositionReturns += 1;
          inBook = true;
          rememberMatched(matchedLineKeys, hit);
          activeLineKey = hit.lineKey;
          preferFileId = hit.fileId;
          preferPathId = hit.pathId;
        } else {
          kind = 'out-of-book';
        }
      } else {
        kind = 'out-of-book';
      }
    }

    annotations.push({
      ply: move.ply,
      moveNumber,
      san: played.san,
      fenBefore,
      fenAfter,
      playedBy,
      kind,
      knownSans: known.sans,
      hit,
      isUserMove,
    });
    historySans.push(played.san);
  }

  // Coverage: never matched any repertoire position with a hit / exit-from-known.
  let coverage: GameRepertoireCoverage = 'covered';
  if (!everInBook) {
    coverage = 'uncovered';
    exitCause = 'uncovered';
    // Rewrite early uncovered plies for clarity; keep annotations otherwise.
  }

  // Conformity — single pass, documented rule.
  let conf = 0;
  let denom = 0;
  if (coverage === 'covered') {
    for (const a of annotations) {
      if (!a.isUserMove) continue;
      if (
        a.kind === 'conforming' ||
        a.kind === 'alternate-conforming' ||
        a.kind === 'transposition-return'
      ) {
        conf += 1;
        denom += 1;
      } else if (a.kind === 'personal-exit') {
        denom += 1;
      }
      // end-of-preparation, opponent-exit, out-of-book, uncovered: ignored
    }
  }

  const divergenceLines = linesFromHits(divergenceHits);
  // Prefer lines that actually offered the prepared SANs; fall back to matched.
  const matchedLines = [...matchedLineKeys.values()];

  return {
    gameId: game.id,
    userSide,
    sideSource: 'explicit',
    coverage,
    openingLabel: openingLabel(
      game,
      annotations.map((a) => a.hit).filter(Boolean) as AlternateContinuationHit[],
    ),
    matchedLines,
    divergenceLines: divergenceLines.length > 0 ? divergenceLines : matchedLines.slice(0, 1),
    conformingPersonalMoves: conf,
    conformingPersonalDenominator: denom,
    firstExitPly,
    firstExitSan,
    exitCause: coverage === 'uncovered' ? 'uncovered' : exitCause,
    preparedMovesAtExit,
    fenBeforeExit,
    divergencePlyIndex,
    annotations,
    transpositionReturns,
    repertoireLineCount: index.pathCount,
    indexPlyCount: index.plyCount,
    analyzedAtIso: new Date(input.nowMs ?? Date.now()).toISOString(),
    durationMs: performance.now() - t0,
    gameFingerprint: game.fingerprint,
  };
}

/**
 * Human-readable conformity rate.
 * null when uncovered / empty / invalid / no countable personal moves.
 */
export function conformityRate(report: GameRepertoireReport): {
  rate: number | null;
  labelKey: string;
} {
  if (
    report.coverage === 'uncovered' ||
    report.coverage === 'empty-repertoire' ||
    report.coverage === 'invalid-fen'
  ) {
    return { rate: null, labelKey: 'parties.repertoireUncovered' };
  }
  if (report.conformingPersonalDenominator <= 0) {
    return { rate: null, labelKey: 'parties.repertoireConformityUndefined' };
  }
  return {
    rate: report.conformingPersonalMoves / report.conformingPersonalDenominator,
    labelKey: 'parties.repertoireConformityExplained',
  };
}
