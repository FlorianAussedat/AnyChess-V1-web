/**
 * Mutable clock session for Classic GameContext.
 * Keeps a parallel snapshot stack for undo restore.
 */
import {
  checkFlagAt,
  createClockState,
  displayedRemainingMs,
  exportClockSnapshot,
  onHumanMoveHumanOnly,
  onLegalMoveCommitted,
  pauseClocks,
  restoreClockSnapshot,
  resumeClock,
  startClocks,
  stopClocks,
  type ClockColor,
  type ClockEngineState,
  type ClockSnapshot,
} from './clockEngine.ts';
import {
  classicTimeControlIsTimed,
  getClassicTimeControl,
  type ClassicTimeControlId,
} from './timeControls.ts';
import { clockAwareMoveTimeMs, resultOnTimeout } from './timeoutResult.ts';
import type { Chess } from 'chess.js';

export class ClassicClockSession {
  private state: ClockEngineState;
  private stack: ClockSnapshot[] = [];
  private listeners = new Set<() => void>();

  constructor(controlId: ClassicTimeControlId = 'unlimited') {
    this.state = createClockState(getClassicTimeControl(controlId));
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private emit(): void {
    for (const listener of this.listeners) listener();
  }

  get timed(): boolean {
    return classicTimeControlIsTimed(getClassicTimeControl(this.state.controlId));
  }

  get snapshot(): ClockEngineState {
    return this.state;
  }

  reset(controlId: ClassicTimeControlId): void {
    this.state = createClockState(getClassicTimeControl(controlId));
    this.stack = [];
    this.emit();
  }

  beginGame(nowMs = Date.now()): void {
    this.state = startClocks(this.state, nowMs);
    this.stack = [exportClockSnapshot(this.state, nowMs)];
    this.emit();
  }

  remaining(color: ClockColor, nowMs = Date.now()): number {
    return displayedRemainingMs(this.state, color, nowMs);
  }

  afterLegalMove(mover: ClockColor, nowMs = Date.now()): ClockEngineState {
    this.state = onLegalMoveCommitted(this.state, mover, nowMs);
    this.stack.push(exportClockSnapshot(this.state, nowMs));
    this.emit();
    return this.state;
  }

  /**
   * Human-only classic timing: settle the human clock then pause while
   * Stockfish thinks (SF think time never drains the player).
   */
  afterHumanMovePause(human: ClockColor, nowMs = Date.now()): ClockEngineState {
    this.state = onHumanMoveHumanOnly(this.state, human, nowMs);
    this.stack.push(exportClockSnapshot(this.state, nowMs));
    this.emit();
    return this.state;
  }

  /** Pause without ending (before / during Stockfish search). */
  pause(nowMs = Date.now()): void {
    this.state = pauseClocks(this.state, nowMs);
    this.emit();
  }

  /** Resume the human clock after Stockfish commits a move. */
  resumeHuman(human: ClockColor, nowMs = Date.now()): void {
    this.state = resumeClock(this.state, human, nowMs);
    this.emit();
  }

  pollFlag(nowMs = Date.now()): ClockEngineState {
    const next = checkFlagAt(this.state, nowMs);
    if (next !== this.state && next.ended) {
      this.state = next;
      this.emit();
    } else {
      this.state = next;
    }
    return this.state;
  }

  stop(nowMs = Date.now()): void {
    this.state = stopClocks(this.state, nowMs);
    this.emit();
  }

  /** Undo one or two plies: drop that many clock snapshots and restore. */
  undoPlies(plyCount: number, nowMs = Date.now()): void {
    for (let i = 0; i < plyCount; i += 1) {
      if (this.stack.length > 1) this.stack.pop();
    }
    const snap = this.stack[this.stack.length - 1];
    if (!snap) {
      this.state = createClockState(getClassicTimeControl(this.state.controlId as ClassicTimeControlId));
      this.emit();
      return;
    }
    this.state = restoreClockSnapshot(snap, nowMs, !snap.ended);
    this.emit();
  }

  hydrate(snap: ClockSnapshot | null | undefined, nowMs = Date.now()): void {
    if (!snap || snap.initialMs <= 0) {
      this.state = createClockState(getClassicTimeControl('unlimited'));
      this.stack = [];
      this.emit();
      return;
    }
    this.state = restoreClockSnapshot(snap, nowMs, !snap.ended && snap.active != null);
    this.stack = [exportClockSnapshot(this.state, nowMs)];
    this.emit();
  }

  export(nowMs = Date.now()): ClockSnapshot | null {
    if (!this.timed) return null;
    return exportClockSnapshot(this.state, nowMs);
  }

  thinkBudgetMs(baseMoveTimeMs: number, nowMs = Date.now()): number | null {
    if (!this.timed || this.state.active == null) return null;
    return clockAwareMoveTimeMs({
      remainingMs: this.remaining(this.state.active, nowMs),
      incrementMs: this.state.incrementMs,
      baseMoveTimeMs,
    });
  }

  timeoutResult(game: Chess): ReturnType<typeof resultOnTimeout> | null {
    if (!this.state.flagColor) return null;
    return resultOnTimeout(game, this.state.flagColor);
  }
}
