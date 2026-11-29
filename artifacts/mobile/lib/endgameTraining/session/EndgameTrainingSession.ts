/**
 * EndgameTrainingSession — authoritative game logic for « Défends la nulle ! ».
 * UI must not decide win/loss/30-moves/persistence; this class does.
 */
import { Chess, type Move, type Square } from 'chess.js';
import type { DefenseAnalysis, DefenseAnalyzer } from '../../defendDraw/defenseTypes.ts';
import {
  createCounterState,
  registerSafePlayerMove,
  registerConfirmedLoss,
  registerOfficialDraw,
  markAbandoned,
  enterOffScore,
  crossesLossThreshold,
  buildAttemptResult,
  findFirstMajorTurn,
  progressiveDeteriorationMessage,
  type CounterState,
} from '../domain/AttemptScoring.ts';
import {
  normalizeForDefender,
  sideToMoveFromFen,
  defenderToSide,
} from '../domain/EvaluationNormalizer.ts';
import { evaluateRegulatoryEnd } from '../domain/regulatoryEnd.ts';
import {
  ENDGAME_TRAINING_CONFIG,
  type AttemptResult,
  type EndgameTrainingPosition,
  type EvaluationPoint,
} from '../domain/types.ts';
import { chooseOpponentMove } from '../engine/PracticalPressurePolicy.ts';
import { chooseStrictBestMove } from '../../engines/policies/StrictBestPolicy.ts';
import { verifyLoss, LOSS_CONFIRM_THINK_MS } from '../engine/LossVerifier.ts';
import { officialResultMessage } from '../domain/officialResultMessages.ts';
import { createDefendDrawAttemptId } from '../persistence/defendDrawReview.ts';
import { tMsg } from '../../i18n/tMsg.ts';
import {
  findDrawAlternatives,
  type DrawAlternativesResult,
} from '../domain/drawAlternatives.ts';

export type SessionPhase =
  | 'idle'
  | 'playing'
  | 'thinking'
  | 'verifying-loss'
  | 'won-draw'
  | 'won-30'
  | 'lost'
  | 'abandoned'
  | 'off-score'
  | 'finish-game'
  | 'engine-error';

export type SessionSnapshot = {
  phase: SessionPhase;
  position: EndgameTrainingPosition | null;
  fen: string;
  startFen: string | null;
  defender: 'w' | 'b';
  movesResisted: number;
  targetMoves: number;
  /** Player-POV eval for gauge. */
  evalCp: number;
  mateIn: number | null;
  lastMove: { from: string; to: string } | null;
  lastFeedback: string | null;
  scoreLocked: boolean;
  offScore: boolean;
  result: AttemptResult | null;
  timeline: EvaluationPoint[];
  moveSans: string[];
  canOfferActions: boolean;
  finishGameActive: boolean;
  officialResultMessage: string | null;
  /** Stable for this attempt. Resume reuses it; retry mints another. */
  attemptId: string;
};

export type SessionOptions = {
  analyzer?: DefenseAnalyzer | null;
};

export class EndgameTrainingSession {
  private game = new Chess();
  private position: EndgameTrainingPosition | null = null;
  private startFen: string | null = null;
  private phase: SessionPhase = 'idle';
  private counter: CounterState = createCounterState();
  private analyzer: DefenseAnalyzer | null;
  private timeline: EvaluationPoint[] = [];
  private moveSans: string[] = [];
  private lastMove: { from: string; to: string } | null = null;
  private lastFeedback: string | null = null;
  private evalCp = 0;
  private mateIn: number | null = null;
  private result: AttemptResult | null = null;
  private officialDrawReason: AttemptResult['officialDrawReason'];
  private finishGameMode = false;
  private fenBeforeLastMove: string | null = null;
  private pendingDrawAlternatives: DrawAlternativesResult | null = null;
  private attemptId = '';

  constructor(options: SessionOptions = {}) {
    this.analyzer = options.analyzer ?? null;
  }

  setAnalyzer(analyzer: DefenseAnalyzer | null): void {
    this.analyzer = analyzer;
  }

  async start(position: EndgameTrainingPosition): Promise<SessionSnapshot> {
    this.attemptId = createDefendDrawAttemptId();
    this.position = position;
    this.startFen = position.fen;
    this.game = new Chess(position.fen);
    this.phase = 'playing';
    this.counter = createCounterState();
    this.timeline = [
      {
        afterPlayerMove: 0,
        playerMoveNumber: 0,
        fen: position.fen,
        scoreCp: position.quality.initialEvaluation,
        mateIn: null,
      },
    ];
    this.moveSans = [];
    this.lastMove = null;
    this.lastFeedback = null;
    this.evalCp = position.quality.initialEvaluation;
    this.mateIn = null;
    this.result = null;
    this.officialDrawReason = undefined;
    this.finishGameMode = false;
    this.fenBeforeLastMove = null;
    this.pendingDrawAlternatives = null;
    return this.snapshot();
  }

  /**
   * Resume an active snapshot. Does not mint an attempt and does not finish one.
   * A missing attempt id on an in-progress snapshot is created once.
   */
  restore(saved: SessionSnapshot): SessionSnapshot {
    if (!saved.position || !saved.fen) return this.snapshot();
    this.position = saved.position;
    this.startFen = saved.startFen ?? saved.position.fen;
    this.game = new Chess(saved.fen);
    this.phase = saved.phase;
    this.counter = {
      movesResisted: saved.movesResisted,
      outcome: saved.result?.outcome ?? 'in-progress',
      scoreLocked: saved.scoreLocked,
      offScore: saved.offScore,
    };
    this.timeline = saved.timeline ? [...saved.timeline] : [];
    this.moveSans = saved.moveSans ? [...saved.moveSans] : [];
    this.lastMove = saved.lastMove;
    this.lastFeedback = saved.lastFeedback;
    this.evalCp = saved.evalCp;
    this.mateIn = saved.mateIn;
    this.result = saved.result;
    this.finishGameMode = saved.finishGameActive;
    this.attemptId = saved.attemptId || saved.result?.attemptId || '';
    if (!this.attemptId && saved.phase !== 'idle') {
      this.attemptId = createDefendDrawAttemptId();
    }
    return this.snapshot();
  }

  /** Show a stored attempt without starting or recording another one. */
  presentStoredReview(
    position: EndgameTrainingPosition,
    result: AttemptResult,
  ): SessionSnapshot {
    this.position = { ...position, fen: result.startFen || position.fen, defender: position.defender };
    this.startFen = result.startFen || position.fen;
    this.game = new Chess(result.endFen || this.startFen);
    this.phase =
      result.outcome === 'loss'
        ? 'lost'
        : result.outcome === 'win-30-moves'
          ? 'won-30'
          : result.outcome === 'abandoned'
            ? 'abandoned'
            : result.outcome === 'win-official-draw'
              ? 'won-draw'
              : 'playing';
    this.counter = {
      movesResisted: result.movesResisted,
      outcome: result.outcome,
      scoreLocked: result.outcome !== 'abandoned' && result.outcome !== 'in-progress',
      offScore: false,
    };
    this.timeline = result.timeline ? [...result.timeline] : [];
    this.moveSans = result.moveSans ? [...result.moveSans] : [];
    this.lastMove = null;
    this.lastFeedback = null;
    this.evalCp = this.timeline.length ? this.timeline[this.timeline.length - 1]!.scoreCp : 0;
    this.mateIn = this.timeline.length ? this.timeline[this.timeline.length - 1]!.mateIn : null;
    this.result = { ...result, attemptId: result.attemptId };
    this.finishGameMode = false;
    this.attemptId = result.attemptId ?? '';
    this.officialDrawReason = result.officialDrawReason;
    return this.snapshot();
  }

  /** Retenter — same position, fresh attempt. */
  async retry(): Promise<SessionSnapshot> {
    if (!this.position) return this.snapshot();
    return this.start(this.position);
  }

  abandon(): SessionSnapshot {
    if (this.counter.scoreLocked) return this.snapshot();
    this.counter = markAbandoned(this.counter);
    this.phase = 'abandoned';
    this.result = this.buildResult();
    return this.snapshot();
  }

  /** @deprecated use enterFinishGame */
  continueOffScore(): SessionSnapshot {
    return this.enterFinishGameSync();
  }

  /** Enter « Finir la partie » — strict-best, no scoring, from exact FEN. */
  enterFinishGameSync(): SessionSnapshot {
    if (!this.counter.scoreLocked) return this.snapshot();
    this.counter = enterOffScore(this.counter);
    this.finishGameMode = true;
    this.phase = 'finish-game';
    this.lastFeedback = null;
    return this.snapshot();
  }

  async enterFinishGame(): Promise<SessionSnapshot> {
    const snap = this.enterFinishGameSync();
    if (!this.position) return snap;
    const defender = defenderToSide(this.position.defender);
    if (this.game.turn() !== defender && !this.game.isGameOver()) {
      await this.playOpponent();
    }
    return this.snapshot();
  }

  /**
   * Resume « Finir la partie » from the exact post-score FEN (not start position).
   */
  async startFinishGameFromState(input: {
    position: EndgameTrainingPosition;
    fen: string;
    moveSans: string[];
    movesResisted: number;
    lockedOutcome: import('../domain/types.ts').AttemptOutcome;
  }): Promise<SessionSnapshot> {
    this.position = input.position;
    this.startFen = input.position.fen;
    this.game = new Chess(input.fen);
    this.moveSans = [...input.moveSans];
    this.timeline = [];
    this.lastMove = null;
    this.lastFeedback = null;
    this.evalCp = 0;
    this.mateIn = null;
    this.officialDrawReason = undefined;
    this.pendingDrawAlternatives = null;
    this.counter = {
      movesResisted: input.movesResisted,
      outcome: input.lockedOutcome,
      scoreLocked: true,
      offScore: false,
    };
    this.result = this.buildResult();
    this.finishGameMode = true;
    this.phase = 'finish-game';
    return this.enterFinishGame();
  }

  getLegalDestinations(from: string): string[] {
    if (
      this.phase !== 'playing' &&
      this.phase !== 'off-score' &&
      this.phase !== 'finish-game'
    ) {
      return [];
    }
    return this.game
      .moves({ square: from as Square, verbose: true })
      .map((m) => m.to);
  }

  async attemptMove(
    from: string,
    to: string,
    promotion: string = 'q',
  ): Promise<SessionSnapshot> {
    if (
      (this.phase !== 'playing' &&
        this.phase !== 'off-score' &&
        this.phase !== 'finish-game') ||
      !this.position
    ) {
      return this.snapshot();
    }
    const defender = defenderToSide(this.position.defender);
    if (this.game.turn() !== defender) return this.snapshot();

    this.fenBeforeLastMove = this.game.fen();

    let played: Move | null = null;
    try {
      played = this.game.move({
        from,
        to,
        promotion: promotion as 'q' | 'r' | 'b' | 'n',
      }) as Move;
    } catch {
      this.lastFeedback = tMsg('endgame.illegalMove');
      return this.snapshot();
    }
    if (!played) {
      this.lastFeedback = tMsg('endgame.illegalMove');
      return this.snapshot();
    }

    this.lastMove = { from: played.from, to: played.to };
    this.moveSans.push(played.san);

    // Regulatory end first (incl. attacker lacks mating material)
    const reg = this.evaluateRegulatory();
    if (reg) {
      return this.applyRegulatory(reg, played.san);
    }

    if (!this.analyzer) {
      this.lastFeedback = tMsg('endgame.stockfishUnavailable');
      this.phase = 'engine-error';
      return this.snapshot();
    }

    // Evaluate after player move — fast probe first (≈280 ms).
    this.phase = this.counter.offScore ? 'thinking' : 'verifying-loss';
    const thinkMs = ENDGAME_TRAINING_CONFIG.playerProbeThinkMs;
    let analysis: DefenseAnalysis;
    try {
      analysis = await this.analyzer.analyze(this.game.fen(), thinkMs);
    } catch {
      this.lastFeedback = tMsg('endgame.engineError');
      this.phase = 'engine-error';
      return this.snapshot();
    }

    const norm = normalizeForDefender(
      {
        scoreCp: analysis.scoreCp,
        mateIn: analysis.mateIn,
        sideToMove: sideToMoveFromFen(this.game.fen()),
      },
      this.position.defender,
    );
    this.evalCp = norm.scoreCp;
    this.mateIn = norm.mateIn;

    // Score / loss logic only when not already locked off-score from a prior win
    if (
      !this.counter.scoreLocked ||
      this.counter.outcome === 'in-progress'
    ) {
      if (crossesLossThreshold(norm.scoreCp) || (norm.mateIn != null && norm.mateIn < 0)) {
        this.phase = 'verifying-loss';
        // Clear losses / mates: skip the second search. Borderline −2…−3.5
        // still confirm so a fast false probe can recover.
        const clearlyLost =
          (norm.mateIn != null && norm.mateIn < 0) ||
          norm.scoreCp <= ENDGAME_TRAINING_CONFIG.lossClearSkipConfirmCp;
        let confirmation: DefenseAnalysis | null = null;
        if (!clearlyLost) {
          try {
            confirmation = await this.analyzer.analyze(
              this.game.fen(),
              LOSS_CONFIRM_THINK_MS,
            );
          } catch {
            confirmation = null;
          }
        }
        const confNorm = confirmation
          ? normalizeForDefender(
              {
                scoreCp: confirmation.scoreCp,
                mateIn: confirmation.mateIn,
                sideToMove: sideToMoveFromFen(this.game.fen()),
              },
              this.position.defender,
            )
          : null;

        const verdict = verifyLoss(
          { scoreCp: norm.scoreCp, mateIn: norm.mateIn },
          confNorm
            ? { scoreCp: confNorm.scoreCp, mateIn: confNorm.mateIn }
            : null,
        );

        if (verdict.lost) {
          const beforePoint = this.timeline[this.timeline.length - 1];
          const evalBeforeCp = beforePoint?.scoreCp;
          const evalBeforeMate = beforePoint?.mateIn ?? null;
          const afterMate = confNorm?.mateIn ?? norm.mateIn;
          this.evalCp = verdict.confirmedScoreCp;
          this.mateIn = afterMate;
          this.pushTimeline(played.san);
          this.counter = registerConfirmedLoss(this.counter);
          this.phase = 'lost';
          const lossExtra = {
            fenBeforeLoss: this.fenBeforeLastMove ?? undefined,
            losingSan: played.san,
            evalBeforeCp,
            evalBeforeMate,
            evalAfterCp: verdict.confirmedScoreCp,
            evalAfterMate: afterMate,
          };
          this.result = this.buildResult(lossExtra);
          if (this.analyzer && this.fenBeforeLastMove) {
            try {
              this.pendingDrawAlternatives = await findDrawAlternatives({
                fenBeforeLoss: this.fenBeforeLastMove,
                losingSan: played.san,
                evalBeforeCp: evalBeforeCp ?? 0,
                evalAfterCp: verdict.confirmedScoreCp,
                defender: this.position.defender,
                analyzer: this.analyzer,
              });
              this.result = this.buildResult({
                ...lossExtra,
                drawAlternatives: this.pendingDrawAlternatives,
              });
            } catch {
              /* alternatives optional */
            }
          }
          this.lastFeedback = this.result.officialResultMessage ?? tMsg('endgame.heldMoves', { count: this.counter.movesResisted });
          return this.snapshot();
        }
        // Recovered — use confirmation eval
        if (confNorm) {
          this.evalCp = confNorm.scoreCp;
          this.mateIn = confNorm.mateIn;
        }
      }

      // Safe move — count it first, then record timeline with updated count
      this.counter = registerSafePlayerMove(this.counter);
      this.timeline.push({
        afterPlayerMove: this.counter.movesResisted,
        playerMoveNumber: this.counter.movesResisted,
        fen: this.game.fen(),
        scoreCp: this.evalCp,
        mateIn: this.mateIn,
        san: played.san,
      });
      if (this.counter.outcome === 'win-30-moves') {
        this.phase = 'won-30';
        this.result = this.buildResult();
        this.lastFeedback =
          this.result.officialResultMessage ?? tMsg('endgame.defendedThirty');
        return this.snapshot();
      }
    } else {
      // Off-score play — still update timeline/eval but not score
      this.timeline.push({
        afterPlayerMove: this.counter.movesResisted,
        playerMoveNumber: this.counter.movesResisted,
        fen: this.game.fen(),
        scoreCp: this.evalCp,
        mateIn: this.mateIn,
        san: played.san,
      });
    }

    // Opponent reply
    await this.playOpponent();
    return this.snapshot();
  }

  async answerSan(san: string): Promise<SessionSnapshot> {
    if (!this.position) return this.snapshot();
    const clone = new Chess(this.game.fen());
    let move: Move | null = null;
    try {
      move = clone.move(san) as Move;
    } catch {
      this.lastFeedback = tMsg('endgame.moveNotRecognized');
      return this.snapshot();
    }
    if (!move) {
      this.lastFeedback = tMsg('endgame.moveNotRecognized');
      return this.snapshot();
    }
    return this.attemptMove(move.from, move.to, move.promotion ?? 'q');
  }

  private pushTimeline(san: string): void {
    const n = this.counter.scoreLocked
      ? this.counter.movesResisted
      : this.counter.movesResisted + (this.phase === 'lost' ? 0 : 0);
    // After safe move registration, movesResisted is already updated;
    // for loss path, movesResisted was NOT incremented — use current+0 display as next attempt number.
    const playerMoveNumber =
      this.counter.outcome === 'loss'
        ? this.counter.movesResisted + 1
        : this.counter.movesResisted;
    this.timeline.push({
      afterPlayerMove: playerMoveNumber,
      playerMoveNumber,
      fen: this.game.fen(),
      scoreCp: this.evalCp,
      mateIn: this.mateIn,
      san,
    });
  }

  /** chess.js draws + defender-mode attacker-cannot-mate. */
  private evaluateRegulatory(): ReturnType<typeof evaluateRegulatoryEnd> {
    const attacker = this.position
      ? this.position.defender === 'white'
        ? 'b'
        : 'w'
      : undefined;
    return evaluateRegulatoryEnd(
      this.game,
      attacker ? { attacker } : undefined,
    );
  }

  private applyRegulatory(
    reg: NonNullable<ReturnType<typeof evaluateRegulatoryEnd>>,
    san: string,
  ): SessionSnapshot {
    const player = this.position!.defender;
    if (reg.kind === 'checkmate') {
      const defender = defenderToSide(player);
      if (reg.winner === defender) {
        this.pushTimelinePoint(san);
        if (!this.counter.scoreLocked) {
          this.counter = registerOfficialDraw(this.counter);
        }
        this.phase = this.finishGameMode ? 'finish-game' : 'won-draw';
        this.officialDrawReason = undefined;
        this.result = this.buildResult({ checkmateWinner: reg.winner });
        this.lastFeedback =
          this.result.officialResultMessage ?? tMsg('endgame.mateDefended');
      } else {
        this.pushTimelinePoint(san);
        if (!this.finishGameMode) {
          this.counter = registerConfirmedLoss(this.counter);
          this.phase = 'lost';
        } else {
          this.phase = 'finish-game';
        }
        this.result = this.buildResult({ checkmateWinner: reg.winner });
        this.lastFeedback =
          this.result.officialResultMessage ??
          tMsg('endgame.heldMoves', { count: this.counter.movesResisted });
      }
      return this.snapshot();
    }

    // Official draw
    this.pushTimelinePoint(san);
    if (!this.finishGameMode) {
      if (!this.counter.scoreLocked || this.counter.outcome === 'in-progress') {
        this.counter = registerSafePlayerMove(this.counter);
        this.counter = registerOfficialDraw(this.counter);
      }
      this.officialDrawReason = reg.reason;
      this.phase = 'won-draw';
      this.result = this.buildResult();
      this.lastFeedback =
        this.result.officialResultMessage ?? tMsg('endgame.drawDefendedShort');
    } else {
      this.officialDrawReason = reg.reason;
      this.phase = 'finish-game';
      this.lastFeedback =
        officialResultMessage({
          outcome: 'win-official-draw',
          playerColor: player,
          officialDrawReason: reg.reason,
        }) ?? tMsg('endgame.drawDefended');
    }
    return this.snapshot();
  }

  private pushTimelinePoint(san: string): void {
    const playerMoveNumber =
      this.counter.outcome === 'loss'
        ? this.counter.movesResisted + 1
        : Math.max(1, this.counter.movesResisted);
    this.timeline.push({
      afterPlayerMove: playerMoveNumber,
      playerMoveNumber,
      fen: this.game.fen(),
      scoreCp: this.evalCp,
      mateIn: this.mateIn,
      san,
    });
  }

  private async playOpponent(): Promise<void> {
    if (!this.analyzer || !this.position) {
      this.phase = this.counter.offScore
        ? 'off-score'
        : this.counter.scoreLocked
          ? this.phase
          : 'playing';
      return;
    }
    if (this.game.isGameOver()) {
      const reg = this.evaluateRegulatory();
      if (reg) this.applyRegulatory(reg, '');
      return;
    }

    this.phase = 'thinking';
    const thinkMs = this.finishGameMode
      ? 1000
      : ENDGAME_TRAINING_CONFIG.opponentThinkMs;
    let analysis: DefenseAnalysis;
    try {
      if (this.analyzer.analyzePosition) {
        analysis = await this.analyzer.analyzePosition({
          fen: this.game.fen(),
          movetimeMs: thinkMs,
          multiPv: this.finishGameMode ? 1 : ENDGAME_TRAINING_CONFIG.multiPv,
        });
      } else {
        analysis = await this.analyzer.analyze(
          this.game.fen(),
          thinkMs,
        );
      }
    } catch {
      this.lastFeedback = tMsg('endgame.engineError');
      this.phase = 'engine-error';
      return;
    }

    const pick = this.finishGameMode
      ? chooseStrictBestMove(analysis)
      : chooseOpponentMove(this.game.fen(), analysis);
    if (!pick) {
      this.phase = this.counter.offScore ? 'off-score' : 'playing';
      return;
    }

    try {
      const played = this.game.move({
        from: pick.from,
        to: pick.to,
        promotion: pick.promotion as 'q' | 'r' | 'b' | 'n' | undefined,
      }) as Move;
      this.lastMove = { from: played.from, to: played.to };
      this.moveSans.push(played.san);
    } catch {
      this.phase = this.counter.offScore ? 'off-score' : 'playing';
      return;
    }

    const reg = this.evaluateRegulatory();
    if (reg) {
      this.applyRegulatory(reg, '');
      return;
    }

    // Light gauge refresh after opponent move (not a second full search).
    try {
      const after = await this.analyzer.analyze(
        this.game.fen(),
        ENDGAME_TRAINING_CONFIG.postOpponentEvalMs,
      );
      const norm = normalizeForDefender(
        {
          scoreCp: after.scoreCp,
          mateIn: after.mateIn,
          sideToMove: sideToMoveFromFen(this.game.fen()),
        },
        this.position.defender,
      );
      this.evalCp = norm.scoreCp;
      this.mateIn = norm.mateIn;
    } catch {
      /* keep previous */
    }

    if (this.finishGameMode) this.phase = 'finish-game';
    else if (this.counter.offScore) this.phase = 'off-score';
    else if (this.counter.outcome === 'win-30-moves') this.phase = 'won-30';
    else if (this.counter.outcome === 'win-official-draw') this.phase = 'won-draw';
    else if (this.counter.outcome === 'loss') this.phase = 'lost';
    else {
      this.phase = 'playing';
      this.lastFeedback = null;
    }
  }

  private buildResult(extra?: {
    fenBeforeLoss?: string;
    losingSan?: string;
    evalBeforeCp?: number;
    evalBeforeMate?: number | null;
    evalAfterCp?: number;
    evalAfterMate?: number | null;
    drawAlternatives?: DrawAlternativesResult | null;
    checkmateWinner?: 'w' | 'b';
  }): AttemptResult {
    const pos = this.position;
    const result = buildAttemptResult({
      state: this.counter,
      timeline: this.timeline,
      moveSans: this.moveSans,
      startFen: this.startFen ?? this.game.fen(),
      attemptId: this.attemptId,
      endFen: this.game.fen(),
      positionId: pos?.id ?? '',
      officialDrawReason: this.officialDrawReason,
      positionSnapshot: pos
        ? {
            positionId: pos.id,
            initialFen: pos.fen,
            playerColor: pos.defender,
            sourceLabel: pos.source.sourceId ?? pos.source.provider,
            datasetContentVersion: pos.datasetContentVersion ?? '',
          }
        : undefined,
    });

    result.officialResultMessage = officialResultMessage({
      outcome: result.outcome,
      playerColor: pos?.defender ?? 'white',
      officialDrawReason: result.officialDrawReason,
      checkmateWinner: extra?.checkmateWinner,
    });

    if (extra?.fenBeforeLoss) result.fenBeforeLoss = extra.fenBeforeLoss;
    if (extra?.losingSan) result.losingSan = extra.losingSan;
    if (extra?.evalBeforeCp != null) result.evalBeforeLossCp = extra.evalBeforeCp;
    if (extra?.evalAfterCp != null) result.evalAfterLossCp = extra.evalAfterCp;
    if (extra && 'evalBeforeMate' in extra) result.evalBeforeLossMate = extra.evalBeforeMate ?? null;
    if (extra && 'evalAfterMate' in extra) result.evalAfterLossMate = extra.evalAfterMate ?? null;
    if (extra?.checkmateWinner) result.checkmateWinner = extra.checkmateWinner;

    if (extra?.drawAlternatives?.reliable) {
      result.drawAlternatives = extra.drawAlternatives.alternatives.map((a) => ({
        san: a.san,
        scoreCp: a.scoreCp,
      }));
      result.drawAlternativesHasMore = extra.drawAlternatives.hasMoreAlternatives;
      result.drawAlternativesReliable = true;
    } else if (result.outcome === 'loss') {
      result.drawAlternativesReliable = false;
    }

    if (result.outcome === 'loss' && !result.firstMajorTurn) {
      result.firstMajorTurn = null;
    }
    return result;
  }

  getFirstMajorTurnMessage(): string {
    if (!this.result || this.result.outcome !== 'loss') return '';
    if (this.result.firstMajorTurn) {
      const t = this.result.firstMajorTurn;
      const before = (t.scoreBefore / 100).toFixed(2);
      const after = (t.scoreAfter / 100).toFixed(2);
      return `${t.message}\nL’évaluation est passée de ${before} à ${after}.`;
    }
    return progressiveDeteriorationMessage();
  }

  snapshot(): SessionSnapshot {
    return {
      phase: this.phase,
      position: this.position,
      fen: this.game.fen(),
      startFen: this.startFen,
      defender: this.position ? defenderToSide(this.position.defender) : 'w',
      movesResisted: this.counter.movesResisted,
      targetMoves: ENDGAME_TRAINING_CONFIG.targetPlayerMoves,
      evalCp: this.evalCp,
      mateIn: this.mateIn,
      lastMove: this.lastMove,
      lastFeedback: this.lastFeedback,
      scoreLocked: this.counter.scoreLocked,
      offScore: this.counter.offScore,
      result: this.result,
      timeline: [...this.timeline],
      moveSans: [...this.moveSans],
      canOfferActions:
        this.phase === 'lost' ||
        this.phase === 'won-30' ||
        this.phase === 'won-draw',
      finishGameActive: this.finishGameMode,
      officialResultMessage: this.result?.officialResultMessage ?? null,
      attemptId: this.attemptId,
    };
  }

  getChess(): Chess {
    return this.game;
  }
}

// re-export helpers used by UI
export { findFirstMajorTurn, progressiveDeteriorationMessage };
