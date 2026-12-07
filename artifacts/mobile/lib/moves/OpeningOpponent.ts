/**
 * OpeningOpponent — repertoire book replies, then optional Stockfish handoff.
 *
 * Explicit training phases (do not collapse line-complete into deviation):
 *   playingTheory → lineComplete | outOfTheory → engineContinuation
 */
import type { Chess, Move } from 'chess.js';
import type { ChessEngine } from '@/lib/engine';
import type { ParsedRepertoire } from '@/lib/repertoire';
import {
  analyzeDeviation,
  type DeviationAnalysis,
} from '@/lib/repertoire/RepertoireDeviationAnalyzer';
import {
  lookupAlternateContinuations,
  type AlternateContinuationHit,
  type AlternateMoveIndex,
} from '@/lib/repertoire/alternateContinuations';
import { movesForPosition } from '@/lib/repertoire/repertoireTree';
import { trainingPaths } from '@/lib/continueLine/RepertoireBranchSelector';
import { tMsg } from '@/lib/i18n';
import { formatNumberedSan } from './formatNumberedSan';
import { OpeningMoveProvider, StockfishMoveProvider } from './MoveProviders';

export type TheoryExitKind = 'player-deviation' | 'repertoire-end';
export { formatNumberedSan };

/** Lot 04 — player chose another repertoire continuation mid-exercise. */
export type AlternateVariantSwitch = {
  hit: AlternateContinuationHit;
  offReviewProgramme: boolean;
  previousPathId: string | null;
};

/** Explicit opening-training UI state. */
export type OpeningTrainingState =
  | 'playingTheory'
  | 'lineComplete'
  | 'outOfTheory'
  | 'engineContinuation';

export interface TheoryExit {
  kind: TheoryExitKind;
  /** 0-based half-move index of the move that triggered the exit. */
  ply: number;
  san: string;
  /** Human-readable message (app language); numbered SAN stays English for TTS. */
  message: string;
  /** Compact PGN comment body (without braces). */
  pgnComment: string;
  /** Present only for player deviations. */
  analysis?: DeviationAnalysis;
}

/** Internal opponent phase (maps 1:1 onto OpeningTrainingState). */
export type OpeningPhase =
  | 'book'
  | 'lineComplete'
  | 'outOfTheory'
  | 'engine';

function buildTheoryExit(
  kind: TheoryExitKind,
  ply: number,
  san: string,
  analysis?: DeviationAnalysis,
): TheoryExit {
  const numbered = formatNumberedSan(ply, san);
  if (kind === 'player-deviation') {
    return {
      kind,
      ply,
      san,
      message: tMsg('openings.leftTheory'),
      pgnComment: tMsg('openings.leftRepertoire', { move: numbered }),
      analysis,
    };
  }
  return {
    kind,
    ply,
    san,
    message: tMsg('openings.endOfTheoreticalLine'),
    pgnComment: tMsg('openings.endOfTheory', { move: numbered }),
  };
}

export function trainingStateFromPhase(phase: OpeningPhase): OpeningTrainingState {
  switch (phase) {
    case 'lineComplete':
      return 'lineComplete';
    case 'outOfTheory':
      return 'outOfTheory';
    case 'engine':
      return 'engineContinuation';
    case 'book':
    default:
      return 'playingTheory';
  }
}

export class OpeningOpponent {
  private phase: OpeningPhase = 'book';
  private theoryExit: TheoryExit | null = null;
  private readonly book: OpeningMoveProvider;
  private readonly engine: StockfishMoveProvider;
  private repertoire: ParsedRepertoire;
  private alternateIndex: AlternateMoveIndex | null = null;
  private lastAlternateSwitch: AlternateVariantSwitch | null = null;
  private preferFileId: string | null = null;
  private preferFolderId: string | null = null;

  constructor(repertoire: ParsedRepertoire, stockfish: ChessEngine) {
    this.repertoire = repertoire;
    this.book = new OpeningMoveProvider(repertoire);
    this.engine = new StockfishMoveProvider(stockfish);
  }

  /** Prefer a training path for opponent replies (Lot 04 sticky branch). */
  setPreferredPath(pathId: string | null): void {
    this.book.setPreferredPath(pathId);
  }

  setAlternateScope(input: {
    index?: AlternateMoveIndex | null;
    preferFileId?: string | null;
    preferFolderId?: string | null;
  }): void {
    this.alternateIndex = input.index ?? null;
    if (input.preferFileId !== undefined) this.preferFileId = input.preferFileId;
    if (input.preferFolderId !== undefined) this.preferFolderId = input.preferFolderId;
  }

  getLastAlternateSwitch(): AlternateVariantSwitch | null {
    return this.lastAlternateSwitch;
  }

  clearLastAlternateSwitch(): void {
    this.lastAlternateSwitch = null;
  }

  async init(): Promise<void> {
    await this.engine.init?.();
  }

  destroy(): void {
    this.engine.destroy?.();
  }

  cancel(): void {
    this.engine.cancel?.();
  }

  newGame(): void {
    this.phase = 'book';
    this.theoryExit = null;
    this.lastAlternateSwitch = null;
    this.book.newGame();
    this.engine.newGame?.();
  }

  /** Update Stockfish strength without destroying the native process. */
  applyStrength(options: Parameters<NonNullable<import('@/lib/engine').ChessEngine['applyStrength']>>[0]): void {
    this.engine.applyStrength?.(options);
  }

  getPhase(): OpeningPhase {
    return this.phase;
  }

  getTrainingState(): OpeningTrainingState {
    return trainingStateFromPhase(this.phase);
  }

  getTheoryExit(): TheoryExit | null {
    return this.theoryExit;
  }

  getRepertoire(): ParsedRepertoire {
    return this.repertoire;
  }

  /**
   * Book moves available at `fen` while still in theory (or after a deviation
   * that left the board on the pre-move position). Read-only — never reveals
   * automatically after an error.
   */
  peekBookMoves(fen: string): ReturnType<typeof movesForPosition> {
    return movesForPosition(this.repertoire, fen);
  }

  /**
   * User chose to keep the current board and play vs the engine.
   * Preserves position; only flips phase to engine.
   */
  continueVsEngine(): void {
    if (this.phase === 'engine') return;
    this.phase = 'engine';
  }

  /**
   * After a successful player move: detect deviation from the repertoire.
   * Lot 04: a move present in an alternate indexed continuation is accepted
   * (no error) and recorded as {@link getLastAlternateSwitch}.
   * Does NOT start engine play — caller must pause on outOfTheory.
   */
  onPlayerMove(
    beforeFen: string,
    played: Move,
    plyAfterMove: number,
    historySansBefore: readonly string[] = [],
  ): string | null {
    if (this.phase !== 'book') return null;
    this.lastAlternateSwitch = null;

    const uci = `${played.from}${played.to}${played.promotion ?? ''}`;
    if (this.book.includesMove(beforeFen, uci)) {
      this.notePathSwitchAfterBookMove(
        beforeFen,
        played,
        plyAfterMove,
        uci,
        historySansBefore,
      );
      return null;
    }

    // Cross-file / scoped repertoire move not yet in the live book index.
    if (this.alternateIndex) {
      const lookup = lookupAlternateContinuations(this.alternateIndex, beforeFen, uci, {
        historySans: historySansBefore,
        preferFileId: this.preferFileId,
        preferFolderId: this.preferFolderId,
        preferPathId: this.book.getPreferredPathId(),
      });
      if (lookup.kind === 'hit') {
        const previousPathId = this.book.getPreferredPathId();
        this.book.setPreferredPath(lookup.selected.pathId);
        this.lastAlternateSwitch = {
          hit: lookup.selected,
          offReviewProgramme: lookup.offReviewProgramme,
          previousPathId,
        };
        return null;
      }
    }

    const deviationPly = plyAfterMove - 1;
    const analysis = analyzeDeviation(
      this.repertoire,
      beforeFen,
      played,
      deviationPly,
    );
    const exit = buildTheoryExit('player-deviation', deviationPly, played.san, analysis);
    this.theoryExit = exit;
    this.phase = 'outOfTheory';
    return exit.message;
  }

  /**
   * When the live book already contains the move, detect whether the sticky
   * path must change (sibling variation / transposition).
   */
  private notePathSwitchAfterBookMove(
    beforeFen: string,
    played: Move,
    plyAfterMove: number,
    uci: string,
    historySansBefore: readonly string[],
  ): void {
    const previousPathId = this.book.getPreferredPathId();
    const historyLength = Math.max(0, plyAfterMove - 1);
    const candidates = trainingPaths(this.repertoire).filter((path) => {
      if (path.sans.length <= historyLength) return false;
      if (path.sans[historyLength] !== played.san) return false;
      const fenAt = path.fensBefore[historyLength];
      if (!fenAt) return false;
      return (
        fenAt.split(' ').slice(0, 4).join(' ') ===
        beforeFen.split(' ').slice(0, 4).join(' ')
      );
    });
    if (!candidates.length) return;

    const stillOnPreferred =
      previousPathId && candidates.some((p) => p.id === previousPathId);
    if (stillOnPreferred) return;

    let selected = candidates[0]!;
    if (this.alternateIndex) {
      const lookup = lookupAlternateContinuations(this.alternateIndex, beforeFen, uci, {
        historySans: historySansBefore,
        preferFileId: this.preferFileId,
        preferFolderId: this.preferFolderId,
        preferPathId: previousPathId,
      });
      if (lookup.kind === 'hit') {
        const match = candidates.find((c) => c.id === lookup.selected.pathId);
        if (match) selected = match;
        this.book.setPreferredPath(lookup.selected.pathId, match ?? undefined);
        this.lastAlternateSwitch = {
          hit: lookup.selected,
          offReviewProgramme: lookup.offReviewProgramme,
          previousPathId,
        };
        return;
      }
    }

    this.book.setPreferredPath(selected.id, selected);
    if (previousPathId && previousPathId !== selected.id) {
      this.lastAlternateSwitch = {
        hit: {
          pathId: selected.id,
          fileId: this.preferFileId ?? '',
          folderId: this.preferFolderId ?? '',
          sans: selected.sans,
          startFen: selected.fensBefore[0],
          displayName: selected.sourceLabel ?? '',
          lineName: selected.sourceLabel ?? null,
          reviewActivated: null,
          plyIndex: historyLength,
          uci,
          san: played.san,
          commonPrefixLength: historySansBefore.length,
        },
        offReviewProgramme: false,
        previousPathId,
      };
    }
  }

  onUndo(remainingPlyCount: number): void {
    if (
      this.theoryExit &&
      (this.phase === 'outOfTheory' || this.phase === 'engine' || this.phase === 'lineComplete') &&
      remainingPlyCount <= this.theoryExit.ply
    ) {
      this.theoryExit = null;
      this.phase = 'book';
    }
    this.engine.cancel?.();
  }

  /** Clear deviation and return to book (after undoing the off-book move). */
  returnToTheory(): void {
    this.theoryExit = null;
    this.phase = 'book';
    this.engine.cancel?.();
  }

  async pickMove(
    game: Chess,
  ): Promise<{ move: Move | null; theoryMessage: string | null }> {
    if (this.phase === 'book') {
      const bookMove = await this.book.pickMove(game);
      if (bookMove) {
        return { move: bookMove, theoryMessage: null };
      }

      // End of theoretical line at this node — pause; do not auto-play Stockfish.
      const history = game.history();
      const lastSan = history[history.length - 1] ?? '?';
      const lastPly = history.length - 1;
      const exit = buildTheoryExit('repertoire-end', Math.max(0, lastPly), lastSan);
      this.theoryExit = exit;
      this.phase = 'lineComplete';
      return { move: null, theoryMessage: exit.message };
    }

    if (this.phase === 'lineComplete' || this.phase === 'outOfTheory') {
      return { move: null, theoryMessage: this.theoryExit?.message ?? null };
    }

    if (game.isGameOver() || game.moves().length === 0) {
      return { move: null, theoryMessage: null };
    }

    await this.engine.init?.();
    let move = await this.engine.pickMove(game);
    if (!move && !game.isGameOver() && game.moves().length > 0) {
      await this.engine.init?.();
      move = await this.engine.pickMove(game);
    }
    return { move, theoryMessage: null };
  }
}

