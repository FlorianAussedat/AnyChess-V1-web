/**
 * Compare an imported personal game against the user's repertoire.
 * Correspondence only — never Stockfish quality judgments.
 */
import { Chess } from 'chess.js';
import { positionKey } from '../repertoire/repertoireTree.ts';
import {
  lookupAlternateContinuations,
  type AlternateContinuationHit,
  type AlternateMoveIndex,
} from '../repertoire/alternateContinuations.ts';
import type { ImportedChessGame } from '../gameLibrary/types.ts';
import { knownSansAtPosition } from './buildRepertoireIndex.ts';
import type {
  AnalyzeGameInput,
  GameRepertoireExitCause,
  GameRepertoireMoveAnnotation,
  GameRepertoireMoveKind,
  GameRepertoireReport,
} from './types.ts';

function sideToMove(fen: string): 'white' | 'black' {
  const part = fen.trim().split(/\s+/)[1];
  return part === 'b' ? 'black' : 'white';
}

function uciFromMove(move: { from: string; to: string; promotion?: string | null }): string {
  return `${move.from}${move.to}${move.promotion ?? ''}`;
}

function openingLabel(game: ImportedChessGame, hits: AlternateContinuationHit[]): string | null {
  if (game.headers.opening) {
    const v = game.headers.variation
      ? `${game.headers.opening} — ${game.headers.variation}`
      : game.headers.opening;
    return v;
  }
  if (game.headers.eco) return game.headers.eco;
  const named = hits.find((h) => h.lineName || h.displayName);
  return named?.lineName || named?.displayName || null;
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
  const matchedLineKeys = new Map<
    string,
    {
      fileId: string;
      pathId: string;
      folderId: string;
      displayName: string;
      lineName: string | null;
      reviewEligible: boolean | null;
    }
  >();

  let chess: Chess;
  try {
    chess = new Chess(game.initialFen);
  } catch {
    chess = new Chess();
  }

  let inBook = true;
  let leftBook = false;
  let firstExitPly: number | null = null;
  let firstExitSan: string | null = null;
  let exitCause: GameRepertoireExitCause = 'none';
  let preparedMoveAtExit: string | null = null;
  let preparedMovesAtExit: string[] = [];
  let fenBeforeExit: string | null = null;
  let conformingPersonalMoves = 0;
  let conformingPersonalDenominator = 0;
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

    let played;
    try {
      played = chess.move(move.san);
    } catch {
      annotations.push({
        ply: move.ply,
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
    if (!played) {
      annotations.push({
        ply: move.ply,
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

    if (!leftBook) {
      if (known.sans.length === 0) {
        // No repertoire coverage at this position.
        if (inBook && historySans.length > 0) {
          // Reached a leaf of preparation — first move beyond theory.
          kind = 'end-of-preparation';
          exitCause = 'end-of-preparation';
          firstExitPly = move.ply;
          firstExitSan = played.san;
          fenBeforeExit = fenBefore;
          preparedMovesAtExit = [];
          preparedMoveAtExit = null;
          leftBook = true;
          inBook = false;
        } else if (historySans.length === 0) {
          kind = 'undetermined';
        } else {
          kind = 'out-of-book';
        }
      } else {
        const lookup = lookupAlternateContinuations(index, fenBefore, uci, {
          historySans,
          preferFileId,
          preferPathId,
          preferActivated: false, // Lot 08: all lines equal
        });

        if (lookup.kind === 'hit') {
          hit = lookup.selected;
          const lineKey = hit.lineKey;
          matchedLineKeys.set(lineKey, {
            fileId: hit.fileId,
            pathId: hit.pathId,
            folderId: hit.folderId,
            displayName: hit.displayName,
            lineName: hit.lineName ?? null,
            reviewEligible: hit.reviewEligible,
          });

          if (hit.isTransposition && activeLineKey && hit.lineKey !== activeLineKey) {
            kind = 'transposition-return';
            transpositionReturns += 1;
          } else if (activeLineKey && hit.lineKey !== activeLineKey) {
            kind = 'alternate-conforming';
          } else {
            kind = 'conforming';
          }
          activeLineKey = hit.lineKey;
          preferFileId = hit.fileId;
          preferPathId = hit.pathId;
          inBook = true;
        } else {
          // Known position but played move not in repertoire.
          if (isUserMove) {
            kind = 'personal-exit';
            exitCause = 'personal';
          } else {
            kind = 'opponent-exit';
            exitCause = 'opponent';
          }
          firstExitPly = move.ply;
          firstExitSan = played.san;
          fenBeforeExit = fenBefore;
          preparedMovesAtExit = known.sans;
          preparedMoveAtExit = known.sans[0] ?? null;
          leftBook = true;
          inBook = false;
        }
      }
    } else {
      // Already left book — check for return to a known position via transposition.
      if (known.sans.length > 0) {
        const lookup = lookupAlternateContinuations(index, fenBefore, uci, {
          historySans,
          preferActivated: false,
        });
        if (lookup.kind === 'hit') {
          hit = lookup.selected;
          kind = 'transposition-return';
          transpositionReturns += 1;
          matchedLineKeys.set(hit.lineKey, {
            fileId: hit.fileId,
            pathId: hit.pathId,
            folderId: hit.folderId,
            displayName: hit.displayName,
            lineName: hit.lineName ?? null,
            reviewEligible: hit.reviewEligible,
          });
          activeLineKey = hit.lineKey;
          // Do not reset leftBook — return is informational; stay out for exit stats.
        } else {
          kind = 'out-of-book';
        }
      } else {
        kind = 'out-of-book';
      }
    }

    if (isUserMove && !leftBook) {
      // Still counting before this move's exit classification updates leftBook.
      // For conforming moves leftBook is still false; for exit moves leftBook became true above.
    }
    if (isUserMove) {
      const countedAsInBook =
        kind === 'conforming' ||
        kind === 'alternate-conforming' ||
        kind === 'transposition-return' ||
        kind === 'personal-exit';
      // Denominator: user moves while repertoire still applied (incl. the exiting move).
      if (
        countedAsInBook ||
        (kind === 'personal-exit' && firstExitPly === move.ply)
      ) {
        conformingPersonalDenominator += 1;
      }
      // Actually for personal-exit we already set leftBook; include exit ply in denominator once.
      if (kind === 'conforming' || kind === 'alternate-conforming') {
        conformingPersonalMoves += 1;
      }
      if (kind === 'transposition-return' && !leftBook) {
        conformingPersonalMoves += 1;
      }
    }

    // Fix denominator: count user moves from start until and including first personal/opponent/end exit.
    // Simpler recount below after loop for accuracy.

    annotations.push({
      ply: move.ply,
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

  // Recount conforming stats with clear rules:
  // Denominator = user moves strictly before first exit (any cause), plus the exit move if it was the user's.
  // Numerator = user conforming + alternate-conforming before exit.
  let conf = 0;
  let denom = 0;
  for (const a of annotations) {
    if (!a.isUserMove) continue;
    if (firstExitPly != null && a.ply > firstExitPly) break;
    if (
      a.kind === 'conforming' ||
      a.kind === 'alternate-conforming' ||
      a.kind === 'transposition-return'
    ) {
      conf += 1;
      denom += 1;
    } else if (
      a.kind === 'personal-exit' ||
      a.kind === 'end-of-preparation'
    ) {
      denom += 1;
    }
  }
  // Opponent exit: do not penalize user — denom stops before opponent's exit ply (user moves only before it).
  if (exitCause === 'opponent' && firstExitPly != null) {
    conf = 0;
    denom = 0;
    for (const a of annotations) {
      if (!a.isUserMove) continue;
      if (a.ply >= firstExitPly) break;
      if (
        a.kind === 'conforming' ||
        a.kind === 'alternate-conforming' ||
        a.kind === 'transposition-return'
      ) {
        conf += 1;
      }
      denom += 1;
    }
  }
  conformingPersonalMoves = conf;
  conformingPersonalDenominator = denom;

  const matchedHits = [...matchedLineKeys.values()];
  const allHits = annotations.map((a) => a.hit).filter(Boolean) as AlternateContinuationHit[];

  return {
    gameId: game.id,
    userSide,
    sideSource: 'explicit',
    openingLabel: openingLabel(game, allHits.length ? allHits : matchedHits as never),
    matchedLines: matchedHits,
    conformingPersonalMoves,
    conformingPersonalDenominator,
    firstExitPly,
    firstExitSan,
    exitCause,
    preparedMoveAtExit,
    preparedMovesAtExit,
    fenBeforeExit,
    annotations,
    transpositionReturns,
    repertoireLineCount: index.pathCount,
    indexPlyCount: index.plyCount,
    analyzedAtIso: new Date(input.nowMs ?? Date.now()).toISOString(),
    durationMs: performance.now() - t0,
  };
}

/** Human-readable conformity rate; null when denominator is 0. */
export function conformityRate(report: GameRepertoireReport): {
  rate: number | null;
  labelKey: string;
} {
  if (report.conformingPersonalDenominator <= 0) {
    return { rate: null, labelKey: 'parties.repertoireConformityUndefined' };
  }
  return {
    rate:
      report.conformingPersonalMoves / report.conformingPersonalDenominator,
    labelKey: 'parties.repertoireConformityExplained',
  };
}
