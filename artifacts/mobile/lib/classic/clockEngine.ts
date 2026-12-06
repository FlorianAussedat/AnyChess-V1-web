/**
 * Deadline-based dual clock. Remaining time is derived from settled balances
 * plus elapsed wall time on the active side — not from a 1 Hz decrement loop.
 */
import type { ClassicTimeControl } from './timeControls.ts';
import { classicTimeControlIsTimed } from './timeControls.ts';

export type ClockColor = 'w' | 'b';

export type ClockSnapshot = {
  remainingMs: { w: number; b: number };
  active: ClockColor | null;
  turnStartedAtMs: number | null;
  ended: boolean;
  flagColor: ClockColor | null;
  controlId: string;
  initialMs: number;
  incrementMs: number;
};

export type ClockEngineState = ClockSnapshot;

function isTimedState(state: Pick<ClockEngineState, 'initialMs'>): boolean {
  return state.initialMs > 0;
}

function other(color: ClockColor): ClockColor {
  return color === 'w' ? 'b' : 'w';
}

export function createClockState(
  control: ClassicTimeControl,
): ClockEngineState {
  const timed = classicTimeControlIsTimed(control);
  return {
    remainingMs: {
      w: timed ? control.initialMs : 0,
      b: timed ? control.initialMs : 0,
    },
    active: null,
    turnStartedAtMs: null,
    ended: false,
    flagColor: null,
    controlId: control.id,
    initialMs: control.initialMs,
    incrementMs: control.incrementMs,
  };
}

/** Settled remaining for a side at `nowMs` (does not mutate). */
export function displayedRemainingMs(
  state: ClockEngineState,
  color: ClockColor,
  nowMs: number,
): number {
  if (!isTimedState(state)) return 0;
  let ms = state.remainingMs[color];
  if (state.active === color && state.turnStartedAtMs != null && !state.ended) {
    ms -= Math.max(0, nowMs - state.turnStartedAtMs);
  }
  return Math.max(0, ms);
}

function settleActive(state: ClockEngineState, nowMs: number): ClockEngineState {
  if (state.ended || state.active == null || state.turnStartedAtMs == null) {
    return state;
  }
  const color = state.active;
  const elapsed = Math.max(0, nowMs - state.turnStartedAtMs);
  const remaining = Math.max(0, state.remainingMs[color] - elapsed);
  return {
    ...state,
    remainingMs: { ...state.remainingMs, [color]: remaining },
    turnStartedAtMs: nowMs,
  };
}

/** Start White's clock when the game is ready to play. */
export function startClocks(
  state: ClockEngineState,
  nowMs: number,
): ClockEngineState {
  if (state.initialMs <= 0 || state.ended) return state;
  if (state.active != null) return state;
  return {
    ...state,
    active: 'w',
    turnStartedAtMs: nowMs,
  };
}

/**
 * After a legal move by `mover` is committed on the board.
 * Settles the mover's clock, applies increment, switches atomically.
 */
export function onLegalMoveCommitted(
  state: ClockEngineState,
  mover: ClockColor,
  nowMs: number,
): ClockEngineState {
  if (state.initialMs <= 0 || state.ended) return state;
  let next = settleActive(state, nowMs);
  if (next.ended) return next;
  if (next.remainingMs[mover] <= 0) {
    return {
      ...next,
      active: null,
      turnStartedAtMs: null,
      ended: true,
      flagColor: mover,
    };
  }
  const withInc = {
    ...next,
    remainingMs: {
      ...next.remainingMs,
      [mover]: next.remainingMs[mover] + next.incrementMs,
    },
  };
  const nextActive = other(mover);
  return {
    ...withInc,
    active: nextActive,
    turnStartedAtMs: nowMs,
  };
}

/** Stop both clocks (mate, resign, draw, abort). */
export function stopClocks(state: ClockEngineState, nowMs: number): ClockEngineState {
  if (state.initialMs <= 0) return state;
  const settled = settleActive(state, nowMs);
  return {
    ...settled,
    active: null,
    turnStartedAtMs: null,
    ended: true,
  };
}

/**
 * Pause the active clock without ending the game (Stockfish thinking in
 * human-only classic mode — SF think time must not drain the human clock).
 */
export function pauseClocks(
  state: ClockEngineState,
  nowMs: number,
): ClockEngineState {
  if (state.initialMs <= 0 || state.ended) return state;
  const settled = settleActive(state, nowMs);
  return {
    ...settled,
    active: null,
    turnStartedAtMs: null,
  };
}

/** Resume a specific side's clock after a pause (e.g. after Stockfish moves). */
export function resumeClock(
  state: ClockEngineState,
  color: ClockColor,
  nowMs: number,
): ClockEngineState {
  if (state.initialMs <= 0 || state.ended) return state;
  return {
    ...state,
    active: color,
    turnStartedAtMs: nowMs,
  };
}

/**
 * After the human commits a move in human-only classic mode: settle + increment
 * the human, then pause (do not start Stockfish's clock).
 */
export function onHumanMoveHumanOnly(
  state: ClockEngineState,
  human: ClockColor,
  nowMs: number,
): ClockEngineState {
  if (state.initialMs <= 0 || state.ended) return state;
  let next = settleActive(state, nowMs);
  if (next.remainingMs[human] <= 0) {
    return {
      ...next,
      active: null,
      turnStartedAtMs: null,
      ended: true,
      flagColor: human,
    };
  }
  return {
    ...next,
    remainingMs: {
      ...next.remainingMs,
      [human]: next.remainingMs[human] + next.incrementMs,
    },
    active: null,
    turnStartedAtMs: null,
  };
}

/**
 * Check whether the active side has flagged at `nowMs`.
 * Returns the same state if not flagged.
 */
export function checkFlagAt(
  state: ClockEngineState,
  nowMs: number,
): ClockEngineState {
  if (state.initialMs <= 0 || state.ended || state.active == null) return state;
  const remaining = displayedRemainingMs(state, state.active, nowMs);
  if (remaining > 0) return state;
  const settled = settleActive(state, nowMs);
  return {
    ...settled,
    remainingMs: {
      ...settled.remainingMs,
      [state.active]: 0,
    },
    active: null,
    turnStartedAtMs: null,
    ended: true,
    flagColor: state.active,
  };
}

/** Restore exact balances and whose clock should run (after undo). */
export function restoreClockSnapshot(
  snapshot: ClockSnapshot,
  nowMs: number,
  resumeActive: boolean,
): ClockEngineState {
  const base: ClockEngineState = {
    ...snapshot,
    turnStartedAtMs: null,
  };
  if (!resumeActive || snapshot.ended || snapshot.active == null || snapshot.initialMs <= 0) {
    return { ...base, turnStartedAtMs: null };
  }
  return {
    ...base,
    turnStartedAtMs: nowMs,
  };
}

export function exportClockSnapshot(state: ClockEngineState, nowMs: number): ClockSnapshot {
  const settled = settleActive(state, nowMs);
  return {
    remainingMs: { ...settled.remainingMs },
    active: settled.active,
    turnStartedAtMs: null,
    ended: settled.ended,
    flagColor: settled.flagColor,
    controlId: settled.controlId,
    initialMs: settled.initialMs,
    incrementMs: settled.incrementMs,
  };
}

/** Format mm:ss or s.d when under 20s. Fixed-width friendly. */
export function formatClockMs(ms: number, opts?: { tenthsUnderMs?: number }): string {
  const tenthsUnder = opts?.tenthsUnderMs ?? 20_000;
  const clamped = Math.max(0, ms);
  if (clamped < tenthsUnder) {
    const tenths = Math.floor(clamped / 100) / 10;
    return tenths.toFixed(1);
  }
  const totalSec = Math.ceil(clamped / 1000);
  const m = Math.floor(totalSec / 60);
  const s = totalSec % 60;
  return `${m}:${s.toString().padStart(2, '0')}`;
}
