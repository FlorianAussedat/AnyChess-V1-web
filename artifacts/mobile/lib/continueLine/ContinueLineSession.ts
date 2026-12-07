/**
 * Session engine for « Récite la ligne » / Recite the line.
 *
 * One fixed PGN branch is followed strictly from the first half-move.
 * The user only recites THEIR side; opponent half-moves are auto-played
 * from the selected branch (no Stockfish, no free forks).
 *
 * Wrong legal moves do not advance the board; the user may retry or reveal.
 * Recognition / parse failures are never counted as memory errors.
 */
import { Chess } from 'chess.js';
import type { Move } from 'chess.js';
import { DEFAULT_FEN } from '../repertoire/repertoireTree.ts';
import type { ParsedRepertoire } from '../repertoire/types.ts';
import {
  lookupAlternateContinuations,
  remainingSansAfterHit,
  type AlternateContinuationHit,
  type AlternateMoveIndex,
} from '../repertoire/alternateContinuations.ts';
import { continuePathFromSans } from '../repertoire/pathFromSans.ts';
import {
  fenAfterSans,
  sampleRandomPath,
} from './RepertoireBranchSelector.ts';
import type {
  ContinueLineAttemptKind,
  ContinueLinePath,
  ContinueLinePhase,
  ContinueLineResult,
  ContinueLineSessionSnapshot,
} from './types.ts';
import {
  RECITE_LINE_MODE_ID,
  firstTryRatePercent,
  type ReciteAttemptEvent,
  type ReciteAttemptOutcome,
  type ReciteSessionSummary,
  type ReciteTrainingSide,
} from './reciteTelemetry.ts';
import { tMsg } from '../i18n/tMsg.ts';

export type ContinueLineAttemptResult = {
  kind: ContinueLineAttemptKind;
  snapshot: ContinueLineSessionSnapshot;
  /** Opponent SANs auto-played after a correct user move (or at session start). */
  autoPlayedSans?: string[];
  /** Lot 04 — soft banner after accepting an alternate repertoire continuation. */
  variantBanner?: string | null;
  offReviewProgramme?: boolean;
  leftTargetedScope?: boolean;
  /** Full identity of the continuation after a bifurcation (Lot 04 reliability). */
  alternateHit?: AlternateContinuationHit | null;
};

function countUserMoves(sans: readonly string[], side: ReciteTrainingSide): number {
  return sans.filter((_, index) =>
    side === 'white' ? index % 2 === 0 : index % 2 === 1,
  ).length;
}

export class ContinueLineSession {
  private rep: ParsedRepertoire | null = null;
  private path: ContinueLinePath | null = null;
  private phase: ContinueLinePhase = 'loading';
  private repertoireName = '';
  private sourceLabel: string | null = null;
  private preambleSans: string[] = [];
  private startFen = DEFAULT_FEN;
  private startPly = 0;
  private board = new Chess();
  private correctCount = 0;
  private incorrectSan: string | null = null;
  private validAlternatives: string[] = [];
  private proposedContinuation: string[] = [];
  private lineCompleted = false;
  private errorMessage: string | null = null;
  private folderId: string | undefined;
  private trainingSide: ReciteTrainingSide | undefined;
  /** Remaining SANs on the fixed branch (strict order). */
  private branchTail: string[] = [];
  private awaitingRetry = false;
  private expectedUserMoves = 0;
  private firstTryCorrect = 0;
  private totalErrors = 0;
  private revealedCount = 0;
  private hintsUsed = 0;
  private fullSolutionRequested = false;
  private lastOpponentSan: string | null = null;
  private startedAtMs: number | null = null;
  private events: ReciteAttemptEvent[] = [];
  private plyHadError = false;
  private plyHadReveal = false;
  private plyHadHint = false;
  private attemptsOnPly = 0;
  private plyStartedAtMs: number | null = null;
  private nowFn: () => number = () => Date.now();
  /** Lot 04 — position→uci index of repertoire alternatives (same camp). */
  private alternateIndex: AlternateMoveIndex | null = null;
  private preferFileId: string | null = null;
  private preferFolderId: string | null = null;
  private preferActivated = true;
  private targetFileId: string | null = null;
  private targetFolderId: string | null = null;
  private activeFileId: string | null = null;
  private activeFolderId: string | null = null;
  private lastVariantBanner: string | null = null;
  private lastOffReviewProgramme = false;
  private lastLeftTargetedScope = false;
  private lastAlternateHit: AlternateContinuationHit | null = null;

  /** Test hook for deterministic clocks. */
  setNow(now: () => number): void {
    this.nowFn = now;
  }

  setAlternateScope(input: {
    index?: AlternateMoveIndex | null;
    preferFileId?: string | null;
    preferFolderId?: string | null;
    preferActivated?: boolean;
    targetFileId?: string | null;
    targetFolderId?: string | null;
  }): void {
    this.alternateIndex = input.index ?? null;
    if (input.preferFileId !== undefined) {
      this.preferFileId = input.preferFileId;
      this.activeFileId = input.preferFileId;
    }
    if (input.preferFolderId !== undefined) {
      this.preferFolderId = input.preferFolderId;
      this.activeFolderId = input.preferFolderId;
    }
    if (input.preferActivated !== undefined) this.preferActivated = input.preferActivated;
    if (input.targetFileId !== undefined) this.targetFileId = input.targetFileId;
    if (input.targetFolderId !== undefined) this.targetFolderId = input.targetFolderId;
  }

  loadError(message: string): void {
    this.phase = 'error';
    this.errorMessage = message;
  }

  private userColor(): 'w' | 'b' {
    return this.trainingSide === 'black' ? 'b' : 'w';
  }

  private isUserToMove(): boolean {
    return this.board.turn() === this.userColor();
  }

  private currentPlyIndex(): number {
    return this.startPly + this.board.history().length;
  }

  private resetPlyTracking(): void {
    this.plyHadError = false;
    this.plyHadReveal = false;
    this.plyHadHint = false;
    this.attemptsOnPly = 0;
    this.plyStartedAtMs = this.phase === 'reciting' ? this.nowFn() : null;
  }

  private pushEvent(
    outcome: ReciteAttemptOutcome,
    extra: Partial<ReciteAttemptEvent> = {},
  ): void {
    const lineId = this.path?.id ?? '';
    const side = this.trainingSide ?? 'white';
    const expected = this.branchTail[0] ?? null;
    const now = this.nowFn();
    const responseTimeMs =
      this.plyStartedAtMs != null ? Math.max(0, now - this.plyStartedAtMs) : null;
    this.events.push({
      lineId,
      exerciseMode: RECITE_LINE_MODE_ID,
      trainingSide: side,
      plyIndex: this.currentPlyIndex(),
      expectedSan: expected,
      attemptsOnPly: this.attemptsOnPly,
      hadErrorOnPly: this.plyHadError,
      revealedOnPly: this.plyHadReveal,
      firstTrySuccess: outcome === 'correct-first-try',
      responseTimeMs,
      outcome,
      atMs: now,
      ...extra,
    });
  }

  /**
   * Play opponent moves from the fixed branch until it is the user's turn
   * or the branch is exhausted. Does not increment correctCount.
   */
  private autoPlayOpponentFromBranch(): string[] {
    const played: string[] = [];
    while (
      this.phase === 'reciting' &&
      !this.isUserToMove() &&
      this.branchTail.length > 0
    ) {
      const san = this.branchTail[0]!;
      const move = this.board.move(san);
      if (!move) break;
      this.branchTail = this.branchTail.slice(1);
      played.push(move.san);
      this.lastOpponentSan = move.san;
    }
    if (this.branchTail.length === 0 && this.phase === 'reciting') {
      this.phase = 'completed';
      this.lineCompleted = true;
      this.pushEvent('completed', {
        expectedSan: null,
        attemptsOnPly: 0,
        hadErrorOnPly: false,
        revealedOnPly: false,
        firstTrySuccess: false,
        responseTimeMs: this.startedAtMs != null
          ? Math.max(0, this.nowFn() - this.startedAtMs)
          : null,
      });
    } else if (this.isUserToMove()) {
      this.resetPlyTracking();
    }
    return played;
  }

  private applyExpectedUserSan(expected: string): Move | null {
    const probe = new Chess(this.board.fen());
    const legal = probe.move(expected);
    if (!legal) return null;
    const played = this.board.move({
      from: legal.from,
      to: legal.to,
      promotion: legal.promotion || 'q',
    });
    return played;
  }

  start(
    rep: ParsedRepertoire,
    repertoireName: string,
    options: {
      recentPathIds?: string[];
      rng?: () => number;
      sourceLabel?: string | null;
      path?: ContinueLinePath | null;
      /**
       * Ignored for Récite la ligne — always starts at ply 0.
       * Kept for call-site compatibility with older helpers.
       */
      startPly?: number;
      folderId?: string;
      trainingSide?: ReciteTrainingSide;
    } = {},
  ): ContinueLineSessionSnapshot {
    this.rep = rep;
    this.repertoireName = repertoireName;
    this.sourceLabel = options.sourceLabel ?? null;
    this.folderId = options.folderId;
    this.trainingSide = options.trainingSide;
    this.incorrectSan = null;
    this.validAlternatives = [];
    this.proposedContinuation = [];
    this.lineCompleted = false;
    this.correctCount = 0;
    this.errorMessage = null;
    this.awaitingRetry = false;
    this.firstTryCorrect = 0;
    this.totalErrors = 0;
    this.revealedCount = 0;
    this.hintsUsed = 0;
    this.fullSolutionRequested = false;
    this.lastOpponentSan = null;
    this.startedAtMs = null;
    this.events = [];
    this.resetPlyTracking();

    const path =
      options.path ??
      sampleRandomPath(rep, {
        recentPathIds: options.recentPathIds,
        rng: options.rng,
      });

    if (!path || path.sans.length === 0) {
      this.phase = 'error';
      this.errorMessage = tMsg('openings.noPlayableLine');
      this.path = null;
      this.expectedUserMoves = 0;
      return this.snapshot();
    }

    this.path = path;
    // Récite la ligne: always from the first recorded half-move.
    this.startPly = 0;
    this.preambleSans = [];
    this.branchTail = path.sans.slice();
    this.startFen = fenAfterSans(path.fensBefore[0] ?? DEFAULT_FEN, []);
    this.board = new Chess(this.startFen);
    this.expectedUserMoves = countUserMoves(
      path.sans,
      this.trainingSide ?? 'white',
    );
    this.phase = 'ready';
    return this.snapshot();
  }

  beginRecitation(): ContinueLineAttemptResult {
    if (this.phase !== 'ready' && this.phase !== 'reciting') {
      return { kind: 'correct', snapshot: this.snapshot(), autoPlayedSans: [] };
    }
    this.phase = 'reciting';
    this.startedAtMs = this.nowFn();
    if (this.branchTail.length === 0) {
      this.phase = 'completed';
      this.lineCompleted = true;
      return { kind: 'correct', snapshot: this.snapshot(), autoPlayedSans: [] };
    }
    const autoPlayedSans = this.autoPlayOpponentFromBranch();
    return { kind: 'correct', snapshot: this.snapshot(), autoPlayedSans };
  }

  /**
   * Resume a parked mid-line attempt without emitting duplicate ply events.
   * Call after `start()` while phase is `ready`. Advances along `playedSans`
   * (both sides), then restores assist counters and leaves the user to move.
   */
  restoreParkedProgress(input: {
    playedSans: readonly string[];
    hintsUsed?: number;
    revealedCount?: number;
    fullSolutionRequested?: boolean;
    totalErrors?: number;
    courseConsulted?: boolean;
  }): ContinueLineSessionSnapshot {
    if (this.phase !== 'ready' && this.phase !== 'reciting') {
      return this.snapshot();
    }
    // Reset board to the line start so we can replay the parked prefix cleanly.
    this.branchTail = this.path?.sans.slice() ?? [];
    this.board = new Chess(this.startFen);
    this.correctCount = 0;
    this.lastOpponentSan = null;
    this.phase = 'reciting';
    this.startedAtMs = this.startedAtMs ?? this.nowFn();

    const pathSans = this.path?.sans ?? [];
    const limit = Math.min(input.playedSans.length, pathSans.length);
    const userIsWhite = this.trainingSide !== 'black';
    for (let i = 0; i < limit; i += 1) {
      const want = input.playedSans[i]!;
      if (this.branchTail[0] !== want && this.branchTail[0] !== pathSans[i]) {
        break;
      }
      const expected = this.branchTail[0] ?? pathSans[i]!;
      const move = this.board.move(expected);
      if (!move) break;
      this.branchTail = this.branchTail.slice(1);
      const plyWasUser = userIsWhite ? i % 2 === 0 : i % 2 === 1;
      if (plyWasUser) {
        this.correctCount += 1;
        this.firstTryCorrect += 1;
      } else {
        this.lastOpponentSan = move.san;
      }
    }
    this.autoPlayOpponentFromBranch();
    this.hintsUsed = Math.max(0, Math.floor(input.hintsUsed ?? 0));
    this.revealedCount = Math.max(0, Math.floor(input.revealedCount ?? 0));
    this.totalErrors = Math.max(0, Math.floor(input.totalErrors ?? 0));
    // firstTryCorrect was inflated above; clamp to remaining user moves found.
    this.firstTryCorrect = Math.min(
      this.correctCount,
      Math.max(0, this.correctCount - this.totalErrors),
    );
    if (input.fullSolutionRequested || input.courseConsulted) {
      this.fullSolutionRequested = true;
    }
    this.awaitingRetry = false;
    this.incorrectSan = null;
    this.resetPlyTracking();
    return this.snapshot();
  }

  /** Mark course consultation as full-solution assistance without revealing SANs on the board. */
  markCourseConsulted(): ContinueLineSessionSnapshot {
    if (this.phase === 'reciting') {
      this.fullSolutionRequested = true;
      this.pushEvent('line-revealed', {
        expectedSan: this.branchTail[0] ?? null,
        revealedOnPly: true,
        revealed: true,
        firstTrySuccess: false,
        assisted: false,
        autonomousSuccess: false,
      });
    }
    return this.snapshot();
  }

  /**
   * Lot 04 — if `move` exists in the alternate repertoire index, rebind the
   * active path / branchTail and accept without counting an error.
   */
  private tryAcceptAlternate(move: Move): ContinueLineAttemptResult | null {
    if (!this.alternateIndex || !this.path) return null;
    const uci = `${move.from}${move.to}${move.promotion ?? ''}`;
    const historyBefore = this.board.history();
    const lookup = lookupAlternateContinuations(
      this.alternateIndex,
      this.board.fen(),
      uci,
      {
        historySans: historyBefore,
        preferFileId: this.preferFileId,
        preferFolderId: this.preferFolderId,
        preferPathId: this.path.id,
        preferActivated: this.preferActivated,
        targetFileId: this.targetFileId,
        targetFolderId: this.targetFolderId,
      },
    );
    if (lookup.kind !== 'hit') return null;

    const played = this.board.move({
      from: move.from,
      to: move.to,
      promotion: move.promotion || 'q',
    });
    if (!played) return null;

    const hit = lookup.selected;
    const newPath = continuePathFromSans({
      pathId: hit.pathId,
      sans: hit.sans,
      startFen: hit.startFen,
      sourceLabel: hit.lineName ?? hit.displayName,
    });

    this.path = newPath;
    this.sourceLabel = newPath.sourceLabel ?? this.sourceLabel;
    this.folderId = hit.folderId || this.folderId;
    this.activeFileId = hit.fileId;
    this.activeFolderId = hit.folderId;
    this.preferFileId = hit.fileId;
    this.preferFolderId = hit.folderId;
    this.branchTail = remainingSansAfterHit(hit);
    this.correctCount += 1;
    this.awaitingRetry = false;
    this.incorrectSan = null;
    this.validAlternatives = [];
    this.proposedContinuation = [];
    this.attemptsOnPly += 1;

    const label = hit.lineName?.trim() || hit.displayName.trim() || hit.san;
    this.lastOffReviewProgramme = lookup.offReviewProgramme;
    this.lastLeftTargetedScope = lookup.leftTargetedScope;
    this.lastAlternateHit = hit;
    this.lastVariantBanner = lookup.offReviewProgramme
      ? tMsg('openings.variantOffReviewProgramme', { name: label })
      : lookup.leftTargetedScope
        ? tMsg('openings.variantLeftTargetedScope', { name: label })
        : tMsg('openings.variantSwitchAccepted', { name: label });

    const firstTry = !this.plyHadError && !this.plyHadReveal && !this.plyHadHint;
    if (firstTry) this.firstTryCorrect += 1;
    // Bifurcation is correct repertoire play — never count as revealed success.
    this.pushEvent(firstTry ? 'correct-first-try' : 'correct-after-error', {
      expectedSan: hit.san,
      playedSan: move.san,
      firstTrySuccess: firstTry,
      assisted: false,
      autonomousSuccess: firstTry,
      revealed: false,
      hintedOnPly: this.plyHadHint,
    });

    const pack = (autoPlayedSans: string[]): ContinueLineAttemptResult => ({
      kind: 'correct',
      snapshot: this.snapshot(),
      autoPlayedSans,
      variantBanner: this.lastVariantBanner,
      offReviewProgramme: this.lastOffReviewProgramme,
      leftTargetedScope: this.lastLeftTargetedScope,
      alternateHit: hit,
    });

    if (this.branchTail.length === 0) {
      this.phase = 'completed';
      this.lineCompleted = true;
      return pack([]);
    }

    return pack(this.autoPlayOpponentFromBranch());
  }

  applyChessMove(move: Move): ContinueLineAttemptResult {
    if (this.phase !== 'reciting' || !this.rep) {
      return { kind: 'wrong', snapshot: this.snapshot() };
    }

    if (!this.isUserToMove()) {
      return { kind: 'wrong', snapshot: this.snapshot() };
    }

    this.lastVariantBanner = null;
    this.lastOffReviewProgramme = false;
    this.lastLeftTargetedScope = false;
    this.lastAlternateHit = null;

    const expected = this.branchTail[0] ?? null;
    if (!expected || move.san !== expected) {
      const alt = this.tryAcceptAlternate(move);
      if (alt) return alt;

      this.awaitingRetry = true;
      this.incorrectSan = move.san;
      this.validAlternatives = expected ? [expected] : [];
      this.proposedContinuation = [];
      this.totalErrors += 1;
      this.plyHadError = true;
      this.attemptsOnPly += 1;
      this.pushEvent('wrong-legal', {
        expectedSan: expected,
        playedSan: move.san,
      });
      // Board and branchTail unchanged — memory error, not position corruption.
      return { kind: 'wrong', snapshot: this.snapshot() };
    }

    const played = this.board.move({
      from: move.from,
      to: move.to,
      promotion: move.promotion || 'q',
    });
    if (!played || played.san !== expected) {
      if (played) this.board.undo();
      const alt = this.tryAcceptAlternate(move);
      if (alt) return alt;
      this.awaitingRetry = true;
      this.incorrectSan = move.san;
      this.validAlternatives = [expected];
      this.proposedContinuation = [];
      this.totalErrors += 1;
      this.plyHadError = true;
      this.attemptsOnPly += 1;
      this.pushEvent('wrong-legal', {
        expectedSan: expected,
        playedSan: move.san,
      });
      return { kind: 'wrong', snapshot: this.snapshot() };
    }

    this.branchTail = this.branchTail.slice(1);
    this.correctCount += 1;
    this.awaitingRetry = false;
    this.incorrectSan = null;
    this.validAlternatives = [];
    this.proposedContinuation = [];
    this.attemptsOnPly += 1;

    const firstTry = !this.plyHadError && !this.plyHadReveal && !this.plyHadHint;
    if (firstTry) this.firstTryCorrect += 1;
    const outcome: ReciteAttemptOutcome = firstTry
      ? 'correct-first-try'
      : this.plyHadReveal
        ? 'correct-after-reveal'
        : this.plyHadHint
          ? 'correct-assisted'
          : 'correct-after-error';
    this.pushEvent(outcome, {
      expectedSan: expected,
      firstTrySuccess: firstTry,
      assisted: this.plyHadHint && !this.plyHadReveal,
      autonomousSuccess: firstTry,
      revealed: this.plyHadReveal,
      hintedOnPly: this.plyHadHint,
    });

    if (this.branchTail.length === 0) {
      this.phase = 'completed';
      this.lineCompleted = true;
      this.pushEvent('completed', {
        expectedSan: null,
        attemptsOnPly: 0,
        hadErrorOnPly: false,
        revealedOnPly: false,
        firstTrySuccess: false,
        responseTimeMs:
          this.startedAtMs != null
            ? Math.max(0, this.nowFn() - this.startedAtMs)
            : null,
      });
      return { kind: 'correct', snapshot: this.snapshot(), autoPlayedSans: [] };
    }

    const autoPlayedSans = this.autoPlayOpponentFromBranch();
    return { kind: 'correct', snapshot: this.snapshot(), autoPlayedSans };
  }

  /**
   * Partial hint before or after an error — never advances the board.
   * Available while reciting and it is the user's turn (no prior-error gate).
   */
  hintExpectedMove(): ContinueLineAttemptResult & {
    expectedSan: string | null;
    cue: string | null;
  } {
    if (this.phase !== 'reciting' || !this.isUserToMove()) {
      return {
        kind: 'wrong',
        snapshot: this.snapshot(),
        expectedSan: null,
        cue: null,
      };
    }
    const expected = this.branchTail[0] ?? null;
    if (!expected) {
      return {
        kind: 'wrong',
        snapshot: this.snapshot(),
        expectedSan: null,
        cue: null,
      };
    }
    this.hintsUsed += 1;
    this.plyHadHint = true;
    this.attemptsOnPly += 1;
    // Lot 04 level 1: localised piece sentence (no destination).
    const pieceLetter = /^[KQRBN]/.test(expected) ? expected[0]! : 'P';
    const pieceKey =
      pieceLetter === 'K'
        ? 'openings.assistPieceKing'
        : pieceLetter === 'Q'
          ? 'openings.assistPieceQueen'
          : pieceLetter === 'R'
            ? 'openings.assistPieceRook'
            : pieceLetter === 'B'
              ? 'openings.assistPieceBishop'
              : pieceLetter === 'N'
                ? 'openings.assistPieceKnight'
                : 'openings.assistPiecePawn';
    const cue = tMsg(pieceKey);
    this.pushEvent('hinted', {
      expectedSan: expected,
      hintedOnPly: true,
      firstTrySuccess: false,
      assisted: true,
      autonomousSuccess: false,
      revealed: false,
    });
    this.validAlternatives = [expected];
    return {
      kind: 'hinted',
      snapshot: this.snapshot(),
      expectedSan: expected,
      cue,
    };
  }

  /**
   * Reveal the expected user move (before or after an error — never auto).
   * Applies it to the board, records the help, then continues normally.
   */
  revealExpectedMove(): ContinueLineAttemptResult {
    if (this.phase !== 'reciting' || !this.isUserToMove()) {
      return { kind: 'wrong', snapshot: this.snapshot() };
    }
    const expected = this.branchTail[0] ?? null;
    if (!expected) {
      this.phase = 'completed';
      this.lineCompleted = true;
      return { kind: 'revealed', snapshot: this.snapshot(), autoPlayedSans: [] };
    }

    const played = this.applyExpectedUserSan(expected);
    if (!played) {
      return { kind: 'wrong', snapshot: this.snapshot() };
    }

    this.branchTail = this.branchTail.slice(1);
    this.correctCount += 1;
    this.revealedCount += 1;
    this.plyHadReveal = true;
    this.attemptsOnPly += 1;
    this.awaitingRetry = false;
    this.incorrectSan = null;
    this.validAlternatives = [];
    this.proposedContinuation = [];
    this.pushEvent('revealed', {
      expectedSan: expected,
      revealedOnPly: true,
      revealed: true,
      firstTrySuccess: false,
      assisted: false,
      autonomousSuccess: false,
    });

    if (this.branchTail.length === 0) {
      this.phase = 'completed';
      this.lineCompleted = true;
      this.pushEvent('completed', {
        expectedSan: null,
        attemptsOnPly: 0,
        hadErrorOnPly: false,
        revealedOnPly: false,
        firstTrySuccess: false,
        responseTimeMs:
          this.startedAtMs != null
            ? Math.max(0, this.nowFn() - this.startedAtMs)
            : null,
      });
      return { kind: 'revealed', snapshot: this.snapshot(), autoPlayedSans: [] };
    }

    const autoPlayedSans = this.autoPlayOpponentFromBranch();
    return { kind: 'revealed', snapshot: this.snapshot(), autoPlayedSans };
  }

  /**
   * Reveal the remaining continuation without auto-playing every move.
   * Marks fullSolutionRequested; the next expected SAN stays at branchTail[0]
   * so UI can highlight it in PGN. Does not invent moves past the leaf.
   */
  revealRestOfLine(): ContinueLineAttemptResult & {
    remainingSans: string[];
  } {
    if (this.phase !== 'reciting') {
      return { kind: 'wrong', snapshot: this.snapshot(), remainingSans: [] };
    }
    const remainingSans = this.branchTail.slice();
    this.fullSolutionRequested = true;
    if (remainingSans[0]) {
      this.validAlternatives = [remainingSans[0]];
      this.proposedContinuation = remainingSans.slice(1);
    }
    this.pushEvent('line-revealed', {
      expectedSan: remainingSans[0] ?? null,
      revealedOnPly: true,
      revealed: true,
      firstTrySuccess: false,
      assisted: false,
      autonomousSuccess: false,
    });
    return {
      kind: 'line-revealed',
      snapshot: this.snapshot(),
      remainingSans,
    };
  }

  recordRecognitionFailure(): ContinueLineSessionSnapshot {
    if (this.phase === 'reciting' && this.isUserToMove()) {
      this.pushEvent('invalid-input', {
        firstTrySuccess: false,
        responseTimeMs:
          this.plyStartedAtMs != null
            ? Math.max(0, this.nowFn() - this.plyStartedAtMs)
            : null,
      });
    }
    return this.snapshot();
  }

  markAbandoned(): ReciteSessionSummary {
    this.pushEvent('abandoned', {
      expectedSan: this.branchTail[0] ?? null,
      firstTrySuccess: false,
      responseTimeMs:
        this.startedAtMs != null
          ? Math.max(0, this.nowFn() - this.startedAtMs)
          : null,
    });
    return this.getSummary({ abandoned: true });
  }

  getResult(): ContinueLineResult | null {
    if (this.phase !== 'completed' && this.phase !== 'failed') return null;
    const summary = this.getSummary({ abandoned: false });
    return {
      repertoireName: this.repertoireName,
      sourceLabel: this.sourceLabel,
      trainingSide: this.trainingSide,
      lineId: this.path?.id ?? null,
      exerciseMode: RECITE_LINE_MODE_ID,
      correctHalfMoves: this.correctCount,
      incorrectSan: this.incorrectSan,
      validAlternatives: this.validAlternatives,
      proposedContinuation: this.proposedContinuation,
      lineCompleted: this.lineCompleted,
      preambleSans: this.preambleSans,
      expectedUserMoves: this.expectedUserMoves,
      firstTryCorrect: this.firstTryCorrect,
      totalErrors: this.totalErrors,
      revealedCount: this.revealedCount,
      hintsUsed: this.hintsUsed,
      fullSolutionRequested: this.fullSolutionRequested,
      firstTryRatePercent: summary.firstTryRatePercent,
      elapsedMs: summary.elapsedMs,
      events: summary.events,
    };
  }

  getSummary(options: { abandoned?: boolean } = {}): ReciteSessionSummary {
    const elapsedMs =
      this.startedAtMs != null
        ? Math.max(0, this.nowFn() - this.startedAtMs)
        : 0;
    return {
      lineId: this.path?.id ?? null,
      exerciseMode: RECITE_LINE_MODE_ID,
      trainingSide: this.trainingSide,
      repertoireName: this.repertoireName,
      sourceLabel: this.sourceLabel,
      expectedUserMoves: this.expectedUserMoves,
      firstTryCorrect: this.firstTryCorrect,
      totalErrors: this.totalErrors,
      revealedCount: this.revealedCount,
      hintsUsed: this.hintsUsed,
      fullSolutionRequested: this.fullSolutionRequested,
      firstTryRatePercent: firstTryRatePercent(
        this.firstTryCorrect,
        this.expectedUserMoves,
      ),
      elapsedMs,
      lineCompleted: this.lineCompleted,
      abandoned: options.abandoned === true,
      events: [...this.events],
    };
  }

  snapshot(): ContinueLineSessionSnapshot {
    const fen = this.board.fen();
    const expected =
      this.phase === 'reciting' && this.isUserToMove()
        ? (this.branchTail[0] ?? null)
        : null;
    const progressHalfMoves = this.board.history().length;
    const totalHalfMoves = this.path?.sans.length ?? 0;
    const plyIndex = this.currentPlyIndex();
    const expectedFullMoveNumber = Math.floor(plyIndex / 2) + 1;
    const nextUserMoveIndex = Math.min(
      this.expectedUserMoves,
      this.correctCount + (this.phase === 'reciting' && this.isUserToMove() ? 1 : 0),
    );
    const elapsedMs =
      this.startedAtMs != null
        ? Math.max(0, this.nowFn() - this.startedAtMs)
        : 0;

    return {
      phase: this.phase,
      repertoireName: this.repertoireName,
      sourceLabel: this.sourceLabel,
      preambleSans: this.preambleSans,
      startFen: this.startFen,
      startPly: this.startPly,
      currentFen: fen,
      correctCount: this.correctCount,
      recitedSans: this.board.history(),
      availableSans: expected ? [expected] : [],
      incorrectSan: this.incorrectSan,
      validAlternatives: this.validAlternatives,
      proposedContinuation: this.proposedContinuation,
      lineCompleted: this.lineCompleted,
      errorMessage: this.errorMessage,
      folderId: this.folderId,
      trainingSide: this.trainingSide,
      exerciseMode: RECITE_LINE_MODE_ID,
      lineId: this.path?.id ?? null,
      awaitingRetry: this.awaitingRetry,
      expectedUserMoves: this.expectedUserMoves,
      firstTryCorrect: this.firstTryCorrect,
      totalErrors: this.totalErrors,
      revealedCount: this.revealedCount,
      hintsUsed: this.hintsUsed,
      fullSolutionRequested: this.fullSolutionRequested,
      lastOpponentSan: this.lastOpponentSan,
      expectedFullMoveNumber,
      nextUserMoveIndex,
      progressHalfMoves,
      totalHalfMoves,
      startedAtMs: this.startedAtMs,
      elapsedMs,
    };
  }

  getPathId(): string | null {
    return this.path?.id ?? null;
  }

  getPath(): ContinueLinePath | null {
    return this.path;
  }

  getStartPly(): number {
    return this.startPly;
  }
}
