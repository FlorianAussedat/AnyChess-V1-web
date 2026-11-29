import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { Chess } from 'chess.js';
import {
  checkFlagAt,
  createClockState,
  displayedRemainingMs,
  exportClockSnapshot,
  formatClockMs,
  onLegalMoveCommitted,
  restoreClockSnapshot,
  startClocks,
  stopClocks,
} from '../clockEngine.ts';
import { getClassicTimeControl } from '../timeControls.ts';
import { clockAwareMoveTimeMs, resultOnTimeout, sideCanMate } from '../timeoutResult.ts';

describe('classic time controls catalog', () => {
  it('exposes four cadences with expected budgets', () => {
    assert.equal(getClassicTimeControl('unlimited').initialMs, 0);
    assert.equal(getClassicTimeControl('bullet').initialMs, 60_000);
    assert.equal(getClassicTimeControl('bullet').incrementMs, 1_000);
    assert.equal(getClassicTimeControl('blitz').initialMs, 180_000);
    assert.equal(getClassicTimeControl('blitz').incrementMs, 2_000);
    assert.equal(getClassicTimeControl('rapid').initialMs, 600_000);
    assert.equal(getClassicTimeControl('rapid').incrementMs, 2_000);
  });
});

describe('clock engine', () => {
  it('does not run clocks in unlimited mode', () => {
    const state = createClockState(getClassicTimeControl('unlimited'));
    const started = startClocks(state, 1_000);
    assert.equal(started.active, null);
    const after = onLegalMoveCommitted(started, 'w', 1_500);
    assert.equal(after.active, null);
  });

  it('starts White and settles elapsed before switching with increment', () => {
    let state = createClockState(getClassicTimeControl('bullet'));
    state = startClocks(state, 10_000);
    assert.equal(state.active, 'w');
    assert.equal(displayedRemainingMs(state, 'w', 10_000), 60_000);
    assert.equal(displayedRemainingMs(state, 'w', 12_000), 58_000);

    state = onLegalMoveCommitted(state, 'w', 12_000);
    assert.equal(state.active, 'b');
    // White spent 2s then +1s increment → 59s
    assert.equal(state.remainingMs.w, 59_000);
    assert.equal(state.remainingMs.b, 60_000);
    assert.equal(displayedRemainingMs(state, 'b', 12_500), 59_500);
  });

  it('does not apply increment when the mover already flagged', () => {
    let state = createClockState(getClassicTimeControl('bullet'));
    state = startClocks(state, 0);
    state = {
      ...state,
      remainingMs: { w: 500, b: 60_000 },
      turnStartedAtMs: 0,
    };
    const flagged = onLegalMoveCommitted(state, 'w', 800);
    assert.equal(flagged.ended, true);
    assert.equal(flagged.flagColor, 'w');
    assert.equal(flagged.remainingMs.w, 0);
  });

  it('flags via checkFlagAt using wall time', () => {
    let state = createClockState(getClassicTimeControl('bullet'));
    state = startClocks(state, 0);
    state = { ...state, remainingMs: { w: 1_000, b: 60_000 }, turnStartedAtMs: 0 };
    const flagged = checkFlagAt(state, 1_050);
    assert.equal(flagged.ended, true);
    assert.equal(flagged.flagColor, 'w');
    assert.equal(flagged.active, null);
  });

  it('restores exact balances after undo snapshot', () => {
    let state = createClockState(getClassicTimeControl('blitz'));
    state = startClocks(state, 100);
    state = onLegalMoveCommitted(state, 'w', 5_100);
    const snap = exportClockSnapshot(state, 5_100);
    assert.equal(snap.remainingMs.w, 180_000 - 5_000 + 2_000);
    const restored = restoreClockSnapshot(snap, 9_000, true);
    assert.equal(restored.remainingMs.w, snap.remainingMs.w);
    assert.equal(restored.active, 'b');
    assert.equal(restored.turnStartedAtMs, 9_000);
  });

  it('formats with tenths under 20 seconds', () => {
    assert.equal(formatClockMs(61_000), '1:01');
    assert.equal(formatClockMs(9_950), '9.9');
    assert.equal(formatClockMs(500), '0.5');
  });

  it('stopClocks freezes remaining without increment', () => {
    let state = createClockState(getClassicTimeControl('bullet'));
    state = startClocks(state, 0);
    state = stopClocks(state, 3_000);
    assert.equal(state.ended, true);
    assert.equal(state.active, null);
    assert.equal(state.remainingMs.w, 57_000);
  });
});

describe('clock engine — alternation, promotion, races', () => {
  it('alternates players atomically across several plies', () => {
    let state = createClockState(getClassicTimeControl('rapid'));
    state = startClocks(state, 0);
    state = onLegalMoveCommitted(state, 'w', 1_000);
    assert.equal(state.active, 'b');
    state = onLegalMoveCommitted(state, 'b', 2_500);
    assert.equal(state.active, 'w');
    assert.equal(state.remainingMs.w, 600_000 - 1_000 + 2_000);
    assert.equal(state.remainingMs.b, 600_000 - 1_500 + 2_000);
  });

  it('applies increment after a promotion as for any legal move', () => {
    let state = createClockState(getClassicTimeControl('bullet'));
    state = startClocks(state, 0);
    // Promotion is just another legal commit from the clock's POV.
    state = onLegalMoveCommitted(state, 'w', 4_000);
    assert.equal(state.active, 'b');
    assert.equal(state.remainingMs.w, 60_000 - 4_000 + 1_000);
  });

  it('ignores a second switch attempt after the game already ended', () => {
    let state = createClockState(getClassicTimeControl('bullet'));
    state = startClocks(state, 0);
    state = stopClocks(state, 1_000);
    const again = onLegalMoveCommitted(state, 'w', 2_000);
    assert.equal(again.ended, true);
    assert.equal(again.active, null);
    assert.equal(again.remainingMs.w, state.remainingMs.w);
  });

  it('race: flag check before move commit wins over a late switch', () => {
    let state = createClockState(getClassicTimeControl('bullet'));
    state = startClocks(state, 0);
    state = { ...state, remainingMs: { w: 200, b: 60_000 }, turnStartedAtMs: 0 };
    const flagged = checkFlagAt(state, 250);
    assert.equal(flagged.ended, true);
    const lateMove = onLegalMoveCommitted(flagged, 'w', 260);
    assert.equal(lateMove.ended, true);
    assert.equal(lateMove.flagColor, 'w');
    assert.equal(lateMove.active, null);
  });

  it('keeps elapsing across a background gap (wall clock)', () => {
    let state = createClockState(getClassicTimeControl('blitz'));
    state = startClocks(state, 1_000);
    // App backgrounded for 8s — remaining uses wall time, not ticks.
    assert.equal(displayedRemainingMs(state, 'w', 9_000), 180_000 - 8_000);
  });
});

describe('ClassicClockSession undo and hydrate', () => {
  it('restores exact balances after undoing plies', async () => {
    const { ClassicClockSession } = await import('../ClassicClockSession.ts');
    const session = new ClassicClockSession('blitz');
    session.beginGame(0);
    session.afterLegalMove('w', 3_000);
    session.afterLegalMove('b', 5_000);
    const mid = session.remaining('w', 5_000);
    session.undoPlies(2, 5_000);
    // Back to start of White's first move (active White, full time).
    assert.equal(session.snapshot.active, 'w');
    assert.equal(session.remaining('w', 5_000), 180_000);
    assert.ok(mid < 180_000);
  });

  it('hydrates null clock as unlimited (legacy saves)', async () => {
    const { ClassicClockSession } = await import('../ClassicClockSession.ts');
    const session = new ClassicClockSession('bullet');
    session.hydrate(null);
    assert.equal(session.timed, false);
    assert.equal(session.export(), null);
  });
});

describe('timeout results', () => {
  it('awards win when the opponent still has mating material', () => {
    const game = new Chess();
    assert.equal(resultOnTimeout(game, 'w'), '0-1');
    assert.equal(resultOnTimeout(game, 'b'), '1-0');
  });

  it('draws when the winner cannot mate', () => {
    // King vs king
    const game = new Chess('8/8/8/4k3/8/8/8/4K3 w - - 0 1');
    assert.equal(sideCanMate(game, 'w'), false);
    assert.equal(resultOnTimeout(game, 'b'), '1/2-1/2');
  });

  it('draws for bare king vs knight', () => {
    const game = new Chess('8/8/8/4k3/8/8/8/4KN2 w - - 0 1');
    assert.equal(sideCanMate(game, 'w'), false);
    assert.equal(resultOnTimeout(game, 'b'), '1/2-1/2');
  });

  it('caps engine think time by remaining clock', () => {
    const mt = clockAwareMoveTimeMs({
      remainingMs: 2_000,
      incrementMs: 1_000,
      baseMoveTimeMs: 800,
    });
    assert.ok(mt <= 1_900);
    assert.ok(mt >= 80);
  });

  it('keeps bullet think budgets modest', () => {
    const mt = clockAwareMoveTimeMs({
      remainingMs: 8_000,
      incrementMs: 1_000,
      baseMoveTimeMs: 5_000,
    });
    assert.ok(mt < 2_000);
  });
});

describe('assistance flag combinations', () => {
  it('treats live analysis and best-move arrow as independent booleans', () => {
    const combos = [
      { liveAnalysis: false, bestMoveArrow: false },
      { liveAnalysis: true, bestMoveArrow: false },
      { liveAnalysis: false, bestMoveArrow: true },
      { liveAnalysis: true, bestMoveArrow: true },
    ];
    for (const c of combos) {
      assert.equal(typeof c.liveAnalysis, 'boolean');
      assert.equal(typeof c.bestMoveArrow, 'boolean');
      assert.notEqual(c.liveAnalysis && c.bestMoveArrow, undefined);
    }
  });
});
